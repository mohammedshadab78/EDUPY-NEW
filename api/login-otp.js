// api/login-otp.js
// Two-step Email/Password authentication with Gmail 6-digit OTP verification.

const crypto = require('crypto');
const { getAdminServices } = require('./_lib/firebase-admin');
const { getMissingMailerEnv, isMailerConfigured, sendLoginOtpMail } = require('./_lib/mailer');
const {
  applySecurityHeaders,
  isSameOriginRequest,
  parseJsonBody,
  isValidEmail,
  maskEmail,
  signPayload,
  verifySignedPayload,
  hashOtp,
  verifyOtpHash,
  parseCookies,
  setSignedCookie
} = require('./_lib/security');

const OTP_TTL_MS = 5 * 60 * 1000;
const RESEND_COOLDOWN_MS = 30 * 1000;
const MAX_OTP_ATTEMPTS = 5;

async function verifyPasswordWithFirebaseRest(email, password, apiKey) {
  const endpoint = `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(apiKey)}`;
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email,
      password,
      returnSecureToken: true
    })
  });

  const data = await response.json();
  if (!response.ok) {
    const rawMsg = String(data?.error?.message || 'AUTHENTICATION_FAILED');
    if (
      rawMsg.startsWith('INVALID_LOGIN_CREDENTIALS') ||
      rawMsg.startsWith('INVALID_PASSWORD') ||
      rawMsg.startsWith('EMAIL_NOT_FOUND')
    ) {
      return {
        ok: false,
        status: 401,
        code: 'auth/invalid-credential',
        error: 'Incorrect email or password. Please try again.'
      };
    }
    if (rawMsg.startsWith('USER_DISABLED')) {
      return {
        ok: false,
        status: 403,
        code: 'auth/user-disabled',
        error: 'This account has been disabled. Contact support.'
      };
    }
    if (rawMsg.startsWith('TOO_MANY_ATTEMPTS_TRY_LATER')) {
      return {
        ok: false,
        status: 429,
        code: 'auth/too-many-requests',
        error: 'Too many login attempts. Please try again later.'
      };
    }
    return {
      ok: false,
      status: 401,
      code: 'auth/login-failed',
      error: 'Unable to verify email and password. Please try again.'
    };
  }

  return {
    ok: true,
    uid: data.localId,
    email: String(data.email || email).toLowerCase(),
    displayName: data.displayName || ''
  };
}

async function handleSendOtp(req, res, body) {
  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');

  if (!isValidEmail(email)) {
    res.status(400).json({
      ok: false,
      code: 'auth/invalid-email',
      error: 'Please enter a valid email address.'
    });
    return;
  }

  if (!password) {
    res.status(400).json({
      ok: false,
      code: 'auth/missing-password',
      error: 'Please enter your password.'
    });
    return;
  }

  if (!isMailerConfigured()) {
    res.status(503).json({
      ok: false,
      code: 'config/mailer-missing',
      missingEnv: getMissingMailerEnv(),
      error: 'Gmail OTP delivery is not configured on the server yet (missing GMAIL_USER or GMAIL_APP_PASSWORD).'
    });
    return;
  }

  const apiKey = (process.env.FIREBASE_API_KEY || '').trim();
  if (!apiKey) {
    res.status(503).json({
      ok: false,
      code: 'config/firebase-api-key-missing',
      error: 'FIREBASE_API_KEY is missing on the server.'
    });
    return;
  }

  const authCheck = await verifyPasswordWithFirebaseRest(email, password, apiKey);
  if (!authCheck.ok) {
    res.status(authCheck.status).json({
      ok: false,
      code: authCheck.code,
      error: authCheck.error
    });
    return;
  }

  const { uid, email: verifiedEmail, displayName } = authCheck;
  const adminServices = getAdminServices();

  if (adminServices.configured) {
    try {
      const userSnap = await adminServices.db.collection('users').doc(uid).get();
      if (userSnap.exists && userSnap.data().banned === true) {
        res.status(403).json({
          ok: false,
          code: 'auth/user-banned',
          error: 'Your account has been suspended by an Administrator.'
        });
        return;
      }

      const rateSnap = await adminServices.db.collection('otp_rate_limits').doc(`login_${uid}`).get();
      if (rateSnap.exists) {
        const elapsed = Date.now() - (rateSnap.data().lastSentAt || 0);
        if (elapsed < RESEND_COOLDOWN_MS) {
          const retryAfterSeconds = Math.ceil((RESEND_COOLDOWN_MS - elapsed) / 1000);
          res.status(429).json({
            ok: false,
            code: 'otp/rate-limited',
            retryAfterSeconds,
            error: `Please wait ${retryAfterSeconds}s before requesting a new verification code.`
          });
          return;
        }
      }
    } catch (dbErr) {
      console.warn('Firestore pre-OTP check warning:', dbErr.message);
    }
  } else {
    const cookies = parseCookies(req);
    const rl = verifySignedPayload(cookies.edupy_otp_rl);
    if (rl && rl.uid === uid && rl.lastSentAt) {
      const elapsed = Date.now() - rl.lastSentAt;
      if (elapsed < RESEND_COOLDOWN_MS) {
        const retryAfterSeconds = Math.ceil((RESEND_COOLDOWN_MS - elapsed) / 1000);
        res.status(429).json({
          ok: false,
          code: 'otp/rate-limited',
          retryAfterSeconds,
          error: `Please wait ${retryAfterSeconds}s before requesting a new verification code.`
        });
        return;
      }
    }
  }

  const otp = crypto.randomInt(100000, 1000000).toString();
  const challengeId = crypto.randomBytes(16).toString('hex');
  const now = Date.now();
  const expiresAt = now + OTP_TTL_MS;
  const otpHash = hashOtp(challengeId, otp);

  let challengeRef = null;
  let useDbMode = false;

  if (adminServices.configured) {
    try {
      challengeRef = adminServices.db.collection('otp_challenges').doc(challengeId);
      await challengeRef.set({
        uid,
        email: verifiedEmail,
        otpHash,
        expiresAt,
        createdAt: now,
        attempts: 0,
        maxAttempts: MAX_OTP_ATTEMPTS,
        used: false
      });
      await adminServices.db.collection('otp_rate_limits').doc(`login_${uid}`).set({
        lastSentAt: now
      });
      useDbMode = true;
    } catch (writeErr) {
      console.error('Failed to store OTP challenge in Firestore:', writeErr.message);
      challengeRef = null;
      useDbMode = false;
    }
  }

  try {
    await sendLoginOtpMail({
      to: verifiedEmail,
      otp,
      userName: displayName,
      expiresMinutes: 5
    });
  } catch (mailErr) {
    console.error('sendLoginOtpMail error:', mailErr);
    if (challengeRef) {
      try {
        await challengeRef.delete();
        await adminServices.db.collection('otp_rate_limits').doc(`login_${uid}`).delete();
      } catch (_) {}
    }
    res.status(502).json({
      ok: false,
      code: 'mailer/send-failed',
      error: 'Failed to send verification code to your Gmail. Please check server Gmail SMTP settings.'
    });
    return;
  }

  const tokenPayload = useDbMode
    ? { cid: challengeId, uid, email: verifiedEmail, exp: expiresAt, mode: 'db' }
    : { cid: challengeId, uid, email: verifiedEmail, otpHash, exp: expiresAt, mode: 'stateless' };

  const challengeToken = signPayload(tokenPayload);

  setSignedCookie(res, req, 'edupy_otp_rl', { uid, lastSentAt: now }, Math.ceil(RESEND_COOLDOWN_MS / 1000));
  if (!useDbMode) {
    setSignedCookie(
      res,
      req,
      'edupy_otp_meta',
      { cid: challengeId, attempts: 0, used: false, exp: expiresAt },
      Math.ceil(OTP_TTL_MS / 1000)
    );
  }

  res.status(200).json({
    ok: true,
    challengeToken,
    maskedEmail: maskEmail(verifiedEmail),
    expiresInSeconds: Math.floor(OTP_TTL_MS / 1000),
    resendAfterSeconds: Math.floor(RESEND_COOLDOWN_MS / 1000)
  });
}

async function handleVerifyOtp(req, res, body) {
  const challengeToken = String(body.challengeToken || '');
  const otp = String(body.otp || '').replace(/\s+/g, '');

  if (!/^\d{6}$/.test(otp)) {
    res.status(400).json({
      ok: false,
      code: 'otp/invalid-format',
      error: 'Please enter a valid 6-digit numeric verification code.'
    });
    return;
  }

  const payload = verifySignedPayload(challengeToken);
  if (!payload || !payload.cid || !payload.uid || !payload.exp) {
    res.status(401).json({
      ok: false,
      code: 'otp/invalid-token',
      error: 'Verification session is invalid. Please sign in again.'
    });
    return;
  }

  if (Date.now() > payload.exp) {
    res.status(401).json({
      ok: false,
      code: 'otp/expired',
      error: 'Verification code has expired. Please request a new code.'
    });
    return;
  }

  const adminServices = getAdminServices();
  let customToken = null;

  if (payload.mode === 'db') {
    if (!adminServices.configured) {
      res.status(503).json({
        ok: false,
        error: 'Verification service temporarily unavailable. Please try again.'
      });
      return;
    }

    const challengeRef = adminServices.db.collection('otp_challenges').doc(payload.cid);
    const txResult = await adminServices.db.runTransaction(async (tx) => {
      const snap = await tx.get(challengeRef);
      if (!snap.exists) {
        return { ok: false, status: 401, code: 'otp/invalid-token', error: 'Verification session expired. Please sign in again.' };
      }

      const data = snap.data();
      if (data.uid !== payload.uid) {
        return { ok: false, status: 401, code: 'otp/invalid-token', error: 'Verification session mismatch.' };
      }
      if (data.used) {
        return { ok: false, status: 401, code: 'otp/already-used', error: 'This code has already been used. Please request a new code.' };
      }
      if (Date.now() > data.expiresAt) {
        return { ok: false, status: 401, code: 'otp/expired', error: 'Verification code has expired. Please request a new code.' };
      }
      if (data.attempts >= (data.maxAttempts || MAX_OTP_ATTEMPTS)) {
        return { ok: false, status: 429, code: 'otp/max-attempts', error: 'Too many wrong attempts. Please request a new verification code.' };
      }

      if (!verifyOtpHash(payload.cid, otp, data.otpHash)) {
        const nextAttempts = (data.attempts || 0) + 1;
        const maxAttempts = data.maxAttempts || MAX_OTP_ATTEMPTS;
        tx.update(challengeRef, { attempts: nextAttempts });
        const remaining = Math.max(0, maxAttempts - nextAttempts);
        return {
          ok: false,
          status: remaining === 0 ? 429 : 401,
          code: remaining === 0 ? 'otp/max-attempts' : 'otp/wrong-code',
          error:
            remaining === 0
              ? 'Too many incorrect attempts. Please request a new verification code.'
              : `Incorrect code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`
        };
      }

      tx.update(challengeRef, {
        used: true,
        verifiedAt: Date.now()
      });
      return { ok: true };
    });

    if (!txResult.ok) {
      res.status(txResult.status).json({
        ok: false,
        code: txResult.code,
        error: txResult.error
      });
      return;
    }

    try {
      await adminServices.auth.updateUser(payload.uid, { emailVerified: true });
    } catch (updateErr) {
      console.warn('Could not mark Firebase emailVerified:', updateErr.message);
    }

    try {
      await adminServices.db.collection('users').doc(payload.uid).set(
        {
          emailVerified: true,
          lastOtpVerifiedAt: adminServices.admin.firestore.FieldValue.serverTimestamp()
        },
        { merge: true }
      );
    } catch (docErr) {
      console.warn('Could not record lastOtpVerifiedAt in Firestore:', docErr.message);
    }

    try {
      customToken = await adminServices.auth.createCustomToken(payload.uid);
    } catch (tokenErr) {
      console.warn('createCustomToken warning (falling back to credential sign-in):', tokenErr.message);
      customToken = null;
    }
  } else {
    const cookies = parseCookies(req);
    const meta = verifySignedPayload(cookies.edupy_otp_meta);
    const sameChallenge = meta && meta.cid === payload.cid;
    const currentAttempts = sameChallenge ? (meta.attempts || 0) : 0;

    if (sameChallenge && meta.used) {
      res.status(401).json({
        ok: false,
        code: 'otp/already-used',
        error: 'This code has already been used. Please request a new code.'
      });
      return;
    }

    if (currentAttempts >= MAX_OTP_ATTEMPTS) {
      res.status(429).json({
        ok: false,
        code: 'otp/max-attempts',
        error: 'Too many wrong attempts. Please request a new verification code.'
      });
      return;
    }

    if (!verifyOtpHash(payload.cid, otp, payload.otpHash)) {
      const nextAttempts = currentAttempts + 1;
      const remaining = Math.max(0, MAX_OTP_ATTEMPTS - nextAttempts);
      setSignedCookie(
        res,
        req,
        'edupy_otp_meta',
        { cid: payload.cid, attempts: nextAttempts, used: false, exp: payload.exp },
        Math.max(1, Math.ceil((payload.exp - Date.now()) / 1000))
      );
      res.status(remaining === 0 ? 429 : 401).json({
        ok: false,
        code: remaining === 0 ? 'otp/max-attempts' : 'otp/wrong-code',
        error:
          remaining === 0
            ? 'Too many incorrect attempts. Please request a new verification code.'
            : `Incorrect code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`
      });
      return;
    }

    setSignedCookie(
      res,
      req,
      'edupy_otp_meta',
      { cid: payload.cid, attempts: currentAttempts, used: true, exp: payload.exp },
      Math.max(1, Math.ceil((payload.exp - Date.now()) / 1000))
    );
  }

  setSignedCookie(
    res,
    req,
    'edupy_otp_verified',
    { uid: payload.uid, email: payload.email, verifiedAt: Date.now() },
    12 * 60 * 60
  );

  res.status(200).json({
    ok: true,
    verified: true,
    uid: payload.uid,
    email: payload.email,
    customToken
  });
}

module.exports = async (req, res) => {
  applySecurityHeaders(res);

  if (req.method !== 'POST') {
    res.status(405).json({ ok: false, error: 'Method not allowed.' });
    return;
  }

  if (!isSameOriginRequest(req)) {
    res.status(403).json({ ok: false, error: 'Cross-origin request rejected.' });
    return;
  }

  let body;
  try {
    body = await parseJsonBody(req);
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message || 'Invalid JSON body.' });
    return;
  }

  const action = String(body.action || '').trim();
  if (action === 'send') {
    await handleSendOtp(req, res, body);
  } else if (action === 'verify') {
    await handleVerifyOtp(req, res, body);
  } else {
    res.status(400).json({ ok: false, error: 'Invalid OTP action.' });
  }
};
