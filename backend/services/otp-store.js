// backend/services/otp-store.js
// Shared 6-digit OTP challenge creation, rate-limiting, and atomic verification.

const crypto = require('crypto');
const { sendOtpMail } = require('./mailer');
const {
  maskEmail,
  signPayload,
  verifySignedPayload,
  hashOtp,
  verifyOtpHash,
  parseCookies,
  setSignedCookie
} = require('../utils/security');

const OTP_TTL_MS = 5 * 60 * 1000;
const RESEND_COOLDOWN_MS = 30 * 1000;
const MAX_OTP_ATTEMPTS = 5;

async function checkOtpCooldown({ req, adminServices, rateKey, rateCookieName, identifier }) {
  if (adminServices.configured) {
    try {
      const rateSnap = await adminServices.db.collection('otp_rate_limits').doc(rateKey).get();
      if (rateSnap.exists) {
        const elapsed = Date.now() - (rateSnap.data().lastSentAt || 0);
        if (elapsed < RESEND_COOLDOWN_MS) {
          return {
            limited: true,
            retryAfterSeconds: Math.ceil((RESEND_COOLDOWN_MS - elapsed) / 1000)
          };
        }
      }
      return { limited: false };
    } catch (err) {
      console.warn('OTP cooldown check warning:', err.message);
    }
  }

  const cookies = parseCookies(req);
  const rl = verifySignedPayload(cookies[rateCookieName]);
  if (rl && rl.id === identifier && rl.lastSentAt) {
    const elapsed = Date.now() - rl.lastSentAt;
    if (elapsed < RESEND_COOLDOWN_MS) {
      return {
        limited: true,
        retryAfterSeconds: Math.ceil((RESEND_COOLDOWN_MS - elapsed) / 1000)
      };
    }
  }
  return { limited: false };
}

async function createAndSendOtpChallenge({
  req,
  res,
  adminServices,
  purpose,
  uid = null,
  email,
  displayName = '',
  extraData = null,
  rateKey,
  rateCookieName,
  metaCookieName,
  rateIdentifier
}) {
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
        purpose,
        uid: uid || null,
        email,
        extraData: extraData || null,
        otpHash,
        expiresAt,
        createdAt: now,
        attempts: 0,
        maxAttempts: MAX_OTP_ATTEMPTS,
        used: false
      });
      await adminServices.db.collection('otp_rate_limits').doc(rateKey).set({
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
    await sendOtpMail({
      to: email,
      otp,
      userName: displayName,
      purpose,
      expiresMinutes: 5
    });
  } catch (mailErr) {
    if (challengeRef) {
      try {
        await challengeRef.delete();
        await adminServices.db.collection('otp_rate_limits').doc(rateKey).delete();
      } catch (_) {}
    }
    throw mailErr;
  }

  const tokenPayload = useDbMode
    ? { cid: challengeId, purpose, uid: uid || null, email, exp: expiresAt, mode: 'db' }
    : { cid: challengeId, purpose, uid: uid || null, email, extraData, otpHash, exp: expiresAt, mode: 'stateless' };

  const challengeToken = signPayload(tokenPayload);

  setSignedCookie(
    res,
    req,
    rateCookieName,
    { id: rateIdentifier || uid || email, lastSentAt: now },
    Math.ceil(RESEND_COOLDOWN_MS / 1000)
  );

  if (!useDbMode) {
    setSignedCookie(
      res,
      req,
      metaCookieName,
      { cid: challengeId, attempts: 0, used: false, exp: expiresAt },
      Math.ceil(OTP_TTL_MS / 1000)
    );
  }

  return {
    challengeToken,
    maskedEmail: maskEmail(email),
    expiresInSeconds: Math.floor(OTP_TTL_MS / 1000),
    resendAfterSeconds: Math.floor(RESEND_COOLDOWN_MS / 1000)
  };
}

async function verifyOtpChallenge({
  req,
  res,
  adminServices,
  expectedPurpose,
  challengeToken,
  otp,
  metaCookieName
}) {
  if (!/^\d{6}$/.test(otp)) {
    return {
      ok: false,
      status: 400,
      code: 'otp/invalid-format',
      error: 'Please enter a valid 6-digit numeric verification code.'
    };
  }

  const payload = verifySignedPayload(challengeToken);
  if (!payload || !payload.cid || !payload.email || !payload.exp || payload.purpose !== expectedPurpose) {
    return {
      ok: false,
      status: 401,
      code: 'otp/invalid-token',
      error: 'Verification session is invalid. Please start again.'
    };
  }

  if (Date.now() > payload.exp) {
    return {
      ok: false,
      status: 401,
      code: 'otp/expired',
      error: 'Verification code has expired. Please request a new code.'
    };
  }

  if (payload.mode === 'db') {
    if (!adminServices.configured) {
      return {
        ok: false,
        status: 503,
        code: 'config/admin-unavailable',
        error: 'Verification service temporarily unavailable. Please try again.'
      };
    }

    const challengeRef = adminServices.db.collection('otp_challenges').doc(payload.cid);
    return adminServices.db.runTransaction(async (tx) => {
      const snap = await tx.get(challengeRef);
      if (!snap.exists) {
        return {
          ok: false,
          status: 401,
          code: 'otp/invalid-token',
          error: 'Verification session expired. Please start again.'
        };
      }

      const data = snap.data();
      const storedPurpose = data.purpose || 'login';
      if (storedPurpose !== expectedPurpose || data.email !== payload.email || (payload.uid && data.uid !== payload.uid)) {
        return {
          ok: false,
          status: 401,
          code: 'otp/invalid-token',
          error: 'Verification session mismatch.'
        };
      }

      if (data.used) {
        return {
          ok: false,
          status: 401,
          code: 'otp/already-used',
          error: 'This code has already been used. Please request a new code.'
        };
      }

      if (Date.now() > data.expiresAt) {
        return {
          ok: false,
          status: 401,
          code: 'otp/expired',
          error: 'Verification code has expired. Please request a new code.'
        };
      }

      const maxAttempts = data.maxAttempts || MAX_OTP_ATTEMPTS;
      if (data.attempts >= maxAttempts) {
        return {
          ok: false,
          status: 429,
          code: 'otp/max-attempts',
          error: 'Too many wrong attempts. Please request a new verification code.'
        };
      }

      if (!verifyOtpHash(payload.cid, otp, data.otpHash)) {
        const nextAttempts = (data.attempts || 0) + 1;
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

      return {
        ok: true,
        uid: data.uid || null,
        email: data.email,
        extraData: data.extraData || null
      };
    });
  }

  // Stateless fallback mode
  const cookies = parseCookies(req);
  const meta = verifySignedPayload(cookies[metaCookieName]);
  const sameChallenge = meta && meta.cid === payload.cid;
  const currentAttempts = sameChallenge ? (meta.attempts || 0) : 0;

  if (sameChallenge && meta.used) {
    return {
      ok: false,
      status: 401,
      code: 'otp/already-used',
      error: 'This code has already been used. Please request a new code.'
    };
  }

  if (currentAttempts >= MAX_OTP_ATTEMPTS) {
    return {
      ok: false,
      status: 429,
      code: 'otp/max-attempts',
      error: 'Too many wrong attempts. Please request a new verification code.'
    };
  }

  if (!verifyOtpHash(payload.cid, otp, payload.otpHash)) {
    const nextAttempts = currentAttempts + 1;
    const remaining = Math.max(0, MAX_OTP_ATTEMPTS - nextAttempts);
    setSignedCookie(
      res,
      req,
      metaCookieName,
      { cid: payload.cid, attempts: nextAttempts, used: false, exp: payload.exp },
      Math.max(1, Math.ceil((payload.exp - Date.now()) / 1000))
    );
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

  setSignedCookie(
    res,
    req,
    metaCookieName,
    { cid: payload.cid, attempts: currentAttempts, used: true, exp: payload.exp },
    Math.max(1, Math.ceil((payload.exp - Date.now()) / 1000))
  );

  return {
    ok: true,
    uid: payload.uid || null,
    email: payload.email,
    extraData: payload.extraData || null
  };
}

module.exports = {
  checkOtpCooldown,
  createAndSendOtpChallenge,
  verifyOtpChallenge
};
