// backend/controllers/forgot-password.js
// Generates a Firebase password reset link via Firebase Admin SDK and sends it via Gmail SMTP.

const crypto = require('crypto');
const { getAdminServices } = require('../config/firebase-admin');
const { getMissingMailerEnv, isMailerConfigured, sendPasswordResetMail } = require('../services/mailer');
const {
  applySecurityHeaders,
  isSameOriginRequest,
  resolveSafeBaseUrl,
  parseJsonBody,
  isValidEmail,
  maskEmail
} = require('../utils/security');

const RESET_COOLDOWN_MS = 45 * 1000;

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

  const email = String(body.email || '').trim().toLowerCase();
  if (!isValidEmail(email)) {
    res.status(400).json({
      ok: false,
      code: 'auth/invalid-email',
      error: 'Please enter a valid email address.'
    });
    return;
  }

  const mailerOk = isMailerConfigured();
  const adminServices = getAdminServices();

  if (!mailerOk || !adminServices.configured) {
    res.status(503).json({
      ok: false,
      fallbackToClient: true,
      missingEnv: [...getMissingMailerEnv(), ...adminServices.missingEnv],
      error: 'Server Gmail SMTP or Firebase Admin credentials are not configured yet.'
    });
    return;
  }

  const emailHash = crypto.createHash('sha256').update(email).digest('hex');
  const rateLimitRef = adminServices.db.collection('otp_rate_limits').doc(`reset_${emailHash}`);

  try {
    const rateSnap = await rateLimitRef.get();
    if (rateSnap.exists) {
      const lastSentAt = rateSnap.data().lastSentAt || 0;
      const elapsed = Date.now() - lastSentAt;
      if (elapsed < RESET_COOLDOWN_MS) {
        const retryAfterSeconds = Math.ceil((RESET_COOLDOWN_MS - elapsed) / 1000);
        res.status(429).json({
          ok: false,
          code: 'auth/too-many-requests',
          retryAfterSeconds,
          error: `Please wait ${retryAfterSeconds}s before requesting another reset link.`
        });
        return;
      }
    }
  } catch (rateErr) {
    console.warn('Reset rate-limit check warning:', rateErr.message);
  }

  let userRecord;
  try {
    userRecord = await adminServices.auth.getUserByEmail(email);
  } catch (err) {
    if (err.code === 'auth/user-not-found') {
      res.status(404).json({
        ok: false,
        code: 'auth/user-not-found',
        error: 'No account exists with this email address.'
      });
      return;
    }
    console.error('getUserByEmail error:', err);
    res.status(500).json({
      ok: false,
      error: 'Unable to look up account right now. Please try again.'
    });
    return;
  }

  if (userRecord.disabled) {
    res.status(403).json({
      ok: false,
      code: 'auth/user-disabled',
      error: 'This account has been disabled. Contact support.'
    });
    return;
  }

  const baseUrl = resolveSafeBaseUrl(req);
  let firebaseResetLink;

  try {
    firebaseResetLink = await adminServices.auth.generatePasswordResetLink(email, {
      url: `${baseUrl}/login.html?reset=success`,
      handleCodeInApp: false
    });
  } catch (linkErr) {
    if (linkErr.code === 'auth/unauthorized-continue-uri' || linkErr.code === 'auth/invalid-continue-uri') {
      firebaseResetLink = await adminServices.auth.generatePasswordResetLink(email);
    } else {
      console.error('generatePasswordResetLink error:', linkErr);
      res.status(500).json({
        ok: false,
        error: 'Failed to generate password reset link. Please try again.'
      });
      return;
    }
  }

  let resetLink = firebaseResetLink;
  try {
    const parsedUrl = new URL(firebaseResetLink);
    const oobCode = parsedUrl.searchParams.get('oobCode');
    if (oobCode) {
      resetLink = `${baseUrl}/reset-password.html?oobCode=${encodeURIComponent(oobCode)}`;
    }
  } catch (_) {
    // Keep Firebase's generated link if URL parsing fails
  }

  try {
    await sendPasswordResetMail({
      to: email,
      resetLink,
      userName: userRecord.displayName
    });
  } catch (mailErr) {
    console.error('sendPasswordResetMail error:', mailErr);
    res.status(502).json({
      ok: false,
      code: 'mailer/send-failed',
      error: 'Could not send reset email via Gmail SMTP. Check GMAIL_USER and GMAIL_APP_PASSWORD.'
    });
    return;
  }

  try {
    await rateLimitRef.set({ lastSentAt: Date.now() });
  } catch (saveRateErr) {
    console.warn('Reset rate-limit save warning:', saveRateErr.message);
  }

  const providers = (userRecord.providerData || []).map((p) => p.providerId);
  const googleLinkedNotice = providers.includes('google.com') && !providers.includes('password');

  res.status(200).json({
    ok: true,
    maskedEmail: maskEmail(email),
    googleLinkedNotice,
    message: googleLinkedNotice
      ? 'Reset link sent to your Gmail! (Note: this account currently uses Google Sign-In; opening the link lets you add a password too.)'
      : 'Reset link sent directly to your Gmail! Please check your Inbox and Spam folder.'
  });
};
