// backend/controllers/register-otp.js
// One-time Gmail 6-digit OTP verification during new account sign-up.

const crypto = require('crypto');
const { getAdminServices } = require('../config/firebase-admin');
const { getMissingMailerEnv, isMailerConfigured } = require('../services/mailer');
const { checkOtpCooldown, createAndSendOtpChallenge, verifyOtpChallenge } = require('../services/otp-store');
const {
  applySecurityHeaders,
  isSameOriginRequest,
  parseJsonBody,
  isValidEmail,
  setSignedCookie
} = require('../utils/security');

async function handleSendRegisterOtp(req, res, body) {
  const fullName = String(body.fullName || '').trim();
  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');

  if (!fullName || fullName.length > 50) {
    res.status(400).json({
      ok: false,
      code: 'auth/invalid-name',
      error: 'Please enter your full name (max 50 characters).'
    });
    return;
  }

  if (!isValidEmail(email)) {
    res.status(400).json({
      ok: false,
      code: 'auth/invalid-email',
      error: 'Please enter a valid email address.'
    });
    return;
  }

  if (password.length < 6) {
    res.status(400).json({
      ok: false,
      code: 'auth/weak-password',
      error: 'Password must be at least 6 characters long.'
    });
    return;
  }

  if (!isMailerConfigured()) {
    res.status(503).json({
      ok: false,
      code: 'config/mailer-missing',
      missingEnv: getMissingMailerEnv(),
      error: 'Gmail OTP delivery is not configured on the server yet.'
    });
    return;
  }

  const adminServices = getAdminServices();
  if (!adminServices.configured) {
    res.status(503).json({
      ok: false,
      code: 'config/admin-missing',
      missingEnv: adminServices.missingEnv,
      error: 'Firebase Admin SDK is not configured on the server yet.'
    });
    return;
  }

  try {
    await adminServices.auth.getUserByEmail(email);
    // Email already exists
    res.status(409).json({
      ok: false,
      code: 'auth/email-already-in-use',
      error: 'This email address is already registered. Please sign in instead.'
    });
    return;
  } catch (lookupErr) {
    if (lookupErr.code !== 'auth/user-not-found') {
      console.error('Register getUserByEmail error:', lookupErr);
      res.status(500).json({
        ok: false,
        error: 'Unable to check email availability right now. Please try again.'
      });
      return;
    }
  }

  const emailHash = crypto.createHash('sha256').update(email).digest('hex');
  const rateKey = `reg_${emailHash}`;
  const cooldown = await checkOtpCooldown({
    req,
    adminServices,
    rateKey,
    rateCookieName: 'edupy_reg_rl',
    identifier: email
  });

  if (cooldown.limited) {
    res.status(429).json({
      ok: false,
      code: 'otp/rate-limited',
      retryAfterSeconds: cooldown.retryAfterSeconds,
      error: `Please wait ${cooldown.retryAfterSeconds}s before requesting a new verification code.`
    });
    return;
  }

  try {
    const challenge = await createAndSendOtpChallenge({
      req,
      res,
      adminServices,
      purpose: 'register',
      uid: null,
      email,
      displayName: fullName,
      extraData: { fullName },
      rateKey,
      rateCookieName: 'edupy_reg_rl',
      metaCookieName: 'edupy_reg_meta',
      rateIdentifier: email
    });

    res.status(200).json({
      ok: true,
      ...challenge
    });
  } catch (mailErr) {
    console.error('sendRegisterOtpMail error:', mailErr);
    res.status(502).json({
      ok: false,
      code: 'mailer/send-failed',
      error: 'Failed to send verification code to your Gmail. Please check server Gmail SMTP settings.'
    });
  }
}

async function handleVerifyRegisterOtp(req, res, body) {
  const challengeToken = String(body.challengeToken || '');
  const otp = String(body.otp || '').replace(/\s+/g, '');
  const password = String(body.password || '');

  if (password.length < 6) {
    res.status(400).json({
      ok: false,
      code: 'auth/weak-password',
      error: 'Password must be at least 6 characters long. Please restart registration.'
    });
    return;
  }

  const adminServices = getAdminServices();
  if (!adminServices.configured) {
    res.status(503).json({
      ok: false,
      code: 'config/admin-missing',
      error: 'Firebase Admin SDK is not configured on the server yet.'
    });
    return;
  }

  const verified = await verifyOtpChallenge({
    req,
    res,
    adminServices,
    expectedPurpose: 'register',
    challengeToken,
    otp,
    metaCookieName: 'edupy_reg_meta'
  });

  if (!verified.ok) {
    res.status(verified.status).json({
      ok: false,
      code: verified.code,
      error: verified.error
    });
    return;
  }

  const fullName = String(verified.extraData?.fullName || body.fullName || verified.email.split('@')[0]).trim();

  let userRecord;
  try {
    userRecord = await adminServices.auth.createUser({
      email: verified.email,
      password,
      displayName: fullName,
      emailVerified: true
    });
  } catch (createErr) {
    if (createErr.code === 'auth/email-already-exists') {
      res.status(409).json({
        ok: false,
        code: 'auth/email-already-in-use',
        error: 'This email address is already registered. Please sign in instead.'
      });
      return;
    }
    if (createErr.code === 'auth/invalid-password') {
      res.status(400).json({
        ok: false,
        code: 'auth/weak-password',
        error: 'Password is too weak. Please choose a stronger password.'
      });
      return;
    }
    console.error('createUser error:', createErr);
    res.status(500).json({
      ok: false,
      error: 'Could not create your account after verification. Please try again.'
    });
    return;
  }

  try {
    await adminServices.db.collection('users').doc(userRecord.uid).set({
      name: fullName,
      email: verified.email,
      level: 1,
      scores: {},
      badges: [],
      streak: 1,
      lastLogin: adminServices.admin.firestore.FieldValue.serverTimestamp(),
      role: 'student',
      emailVerified: true,
      lastOtpVerifiedAt: adminServices.admin.firestore.FieldValue.serverTimestamp()
    });
  } catch (docErr) {
    console.warn('Initial Firestore user doc creation warning:', docErr.message);
  }

  let customToken = null;
  try {
    customToken = await adminServices.auth.createCustomToken(userRecord.uid);
  } catch (tokenErr) {
    console.warn('createCustomToken warning during register:', tokenErr.message);
  }

  setSignedCookie(
    res,
    req,
    'edupy_otp_verified',
    { uid: userRecord.uid, email: verified.email, verifiedAt: Date.now() },
    12 * 60 * 60
  );

  res.status(200).json({
    ok: true,
    verified: true,
    uid: userRecord.uid,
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
    await handleSendRegisterOtp(req, res, body);
  } else if (action === 'verify') {
    await handleVerifyRegisterOtp(req, res, body);
  } else {
    res.status(400).json({ ok: false, error: 'Invalid registration OTP action.' });
  }
};
