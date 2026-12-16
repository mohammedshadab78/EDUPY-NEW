// api/login-otp.js
// Email/Password login helper: OTP is only required during registration;
// all logins proceed directly without sending OTP challenges.

const { getAdminServices } = require('./_lib/firebase-admin');
const { verifyOtpChallenge } = require('./_lib/otp-store');
const {
  applySecurityHeaders,
  isSameOriginRequest,
  parseJsonBody,
  isValidEmail,
  setSignedCookie
} = require('./_lib/security');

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
    email: String(data.email || email).toLowerCase()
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

  const { uid, email: verifiedEmail } = authCheck;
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
    } catch (dbErr) {
      console.warn('Firestore/Admin pre-login check warning:', dbErr.message);
    }
  }

  // OTP is only required at registration — all logins proceed directly without sending OTP
  let customToken = null;
  if (adminServices.configured) {
    try {
      customToken = await adminServices.auth.createCustomToken(uid);
    } catch (tokenErr) {
      console.warn('createCustomToken warning (falling back to credential sign-in):', tokenErr.message);
    }
  }

  res.status(200).json({
    ok: true,
    otpRequired: false,
    uid,
    email: verifiedEmail,
    customToken
  });
}

async function handleVerifyOtp(req, res, body) {
  const challengeToken = String(body.challengeToken || '');
  const otp = String(body.otp || '').replace(/\s+/g, '');
  const adminServices = getAdminServices();

  const verified = await verifyOtpChallenge({
    req,
    res,
    adminServices,
    expectedPurpose: 'login',
    challengeToken,
    otp,
    metaCookieName: 'edupy_otp_meta'
  });

  if (!verified.ok) {
    res.status(verified.status).json({
      ok: false,
      code: verified.code,
      error: verified.error
    });
    return;
  }

  let customToken = null;
  if (adminServices.configured && verified.uid) {
    try {
      await adminServices.auth.updateUser(verified.uid, { emailVerified: true });
    } catch (updateErr) {
      console.warn('Could not mark Firebase emailVerified:', updateErr.message);
    }

    try {
      await adminServices.db.collection('users').doc(verified.uid).set(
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
      customToken = await adminServices.auth.createCustomToken(verified.uid);
    } catch (tokenErr) {
      console.warn('createCustomToken warning (falling back to credential sign-in):', tokenErr.message);
      customToken = null;
    }
  }

  setSignedCookie(
    res,
    req,
    'edupy_otp_verified',
    { uid: verified.uid, email: verified.email, verifiedAt: Date.now() },
    12 * 60 * 60
  );

  res.status(200).json({
    ok: true,
    verified: true,
    uid: verified.uid,
    email: verified.email,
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
