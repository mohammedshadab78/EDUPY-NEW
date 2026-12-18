// backend/services/mailer.js
// Gmail SMTP email sender using Nodemailer.

const nodemailer = require('nodemailer');

let cachedTransporter = null;
let cachedCredKey = '';

function getGmailCredentials() {
  const user = (process.env.GMAIL_USER || '').trim();
  // Google displays 16-char App Passwords in groups of 4 with spaces; strip whitespace safely.
  const pass = (process.env.GMAIL_APP_PASSWORD || '').replace(/\s+/g, '').trim();
  const fromName = (process.env.GMAIL_FROM_NAME || 'EduPy').trim();
  return { user, pass, fromName };
}

function getMissingMailerEnv() {
  const { user, pass } = getGmailCredentials();
  const missing = [];
  if (!user) missing.push('GMAIL_USER');
  if (!pass) missing.push('GMAIL_APP_PASSWORD');
  return missing;
}

function isMailerConfigured() {
  return getMissingMailerEnv().length === 0;
}

function getTransporter() {
  const { user, pass } = getGmailCredentials();
  if (!user || !pass) {
    throw new Error('Gmail SMTP credentials (GMAIL_USER / GMAIL_APP_PASSWORD) are missing.');
  }

  const credKey = `${user}:${pass.length}`;
  if (cachedTransporter && cachedCredKey === credKey) {
    return cachedTransporter;
  }

  cachedTransporter = nodemailer.createTransport({
    host: 'smtp.gmail.com',
    port: 465,
    secure: true,
    auth: {
      user,
      pass
    }
  });
  cachedCredKey = credKey;
  return cachedTransporter;
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatFromHeader() {
  const { user, fromName } = getGmailCredentials();
  const safeName = fromName.replace(/["\r\n]/g, '').trim() || 'EduPy';
  return `"${safeName}" <${user}>`;
}

async function sendPasswordResetMail({ to, resetLink, userName }) {
  const transporter = getTransporter();
  const safeName = escapeHtml(userName || to.split('@')[0] || 'Learner');
  const safeUrl = escapeHtml(resetLink);

  const html = `
<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"></head>
<body style="margin:0;padding:0;background:#F4F7FD;font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#1E1B4B;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;background:#FFFFFF;border-radius:20px;border:1px solid rgba(108,99,255,0.18);overflow:hidden;box-shadow:0 12px 30px rgba(30,27,75,0.06);">
          <tr>
            <td style="height:6px;background:linear-gradient(90deg,#6C63FF,#FF6B6B);"></td>
          </tr>
          <tr>
            <td style="padding:32px 28px;">
              <div style="font-size:20px;font-weight:800;color:#1E1B4B;margin-bottom:20px;">
                <span style="display:inline-block;background:#6C63FF;color:#FFFFFF;padding:4px 10px;border-radius:8px;font-size:14px;margin-right:8px;">Py</span>EduPy
              </div>
              <h1 style="margin:0 0 12px;font-size:22px;font-weight:800;color:#1E1B4B;">Reset Your Password</h1>
              <p style="margin:0 0 18px;font-size:15px;line-height:1.6;color:#5B5B7A;">
                Hi ${safeName}, we received a request to reset the password for your EduPy account. Click the button below to choose a new password:
              </p>
              <table role="presentation" cellspacing="0" cellpadding="0" style="margin:24px 0;">
                <tr>
                  <td align="center" style="border-radius:14px;background:#6C63FF;">
                    <a href="${safeUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:14px 28px;font-size:15px;font-weight:700;color:#FFFFFF;text-decoration:none;border-radius:14px;">
                      Reset Password
                    </a>
                  </td>
                </tr>
              </table>
              <p style="margin:0 0 10px;font-size:13px;line-height:1.5;color:#5B5B7A;">
                If the button doesn't work, copy and paste this link into your browser:
              </p>
              <p style="margin:0 0 20px;font-size:12px;line-height:1.5;word-break:break-all;background:#F8FAFC;padding:10px 12px;border-radius:10px;border:1px solid #E2E8F0;color:#4B44CC;">
                ${safeUrl}
              </p>
              <p style="margin:0;font-size:12px;line-height:1.5;color:#7C7C9A;border-top:1px solid #EEF2FF;padding-top:16px;">
                This link expires automatically. If you didn't request a password reset, you can safely ignore this email.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`.trim();

  const text = [
    `Hi ${userName || to.split('@')[0] || 'Learner'},`,
    '',
    'We received a request to reset your EduPy password.',
    'Open the link below to choose a new password:',
    resetLink,
    '',
    'If you did not request a password reset, you can safely ignore this email.'
  ].join('\n');

  await transporter.sendMail({
    from: formatFromHeader(),
    to,
    subject: 'Reset your EduPy password',
    text,
    html
  });
}

async function sendOtpMail({ to, otp, userName, purpose = 'register', expiresMinutes = 5 }) {
  const transporter = getTransporter();
  const safeName = escapeHtml(userName || to.split('@')[0] || 'Learner');
  const safeOtp = escapeHtml(otp);
  const isSignup = purpose === 'register';

  const heading = isSignup ? 'Verify Your Email Address' : 'One-Time Account Verification';
  const introText = isSignup
    ? 'Welcome to EduPy! Enter this 6-digit verification code to confirm your email address and finish creating your account:'
    : 'Enter this 6-digit verification code to verify your email address once for your EduPy account:';
  const subject = isSignup
    ? `${otp} is your EduPy sign-up verification code`
    : `${otp} is your EduPy email verification code`;
  const footerNote = isSignup
    ? 'If you did not try to create an EduPy account, you can safely ignore this email.'
    : 'If you did not attempt to sign in, please reset your password immediately.';

  const html = `
<!DOCTYPE html>
<html lang="en">
<head><meta charset="UTF-8"></head>
<body style="margin:0;padding:0;background:#F4F7FD;font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#1E1B4B;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:520px;background:#FFFFFF;border-radius:20px;border:1px solid rgba(108,99,255,0.18);overflow:hidden;box-shadow:0 12px 30px rgba(30,27,75,0.06);">
          <tr>
            <td style="height:6px;background:linear-gradient(90deg,#6C63FF,#FF6B6B);"></td>
          </tr>
          <tr>
            <td style="padding:32px 28px;">
              <div style="font-size:20px;font-weight:800;color:#1E1B4B;margin-bottom:20px;">
                <span style="display:inline-block;background:#6C63FF;color:#FFFFFF;padding:4px 10px;border-radius:8px;font-size:14px;margin-right:8px;">Py</span>EduPy
              </div>
              <h1 style="margin:0 0 12px;font-size:22px;font-weight:800;color:#1E1B4B;">${heading}</h1>
              <p style="margin:0 0 20px;font-size:15px;line-height:1.6;color:#5B5B7A;">
                Hi ${safeName}, ${introText}
              </p>
              <div style="text-align:center;margin:24px 0;padding:18px 16px;background:#F4F7FD;border:2px dashed rgba(108,99,255,0.35);border-radius:16px;">
                <span style="font-family:'Courier New',Courier,monospace;font-size:34px;font-weight:800;letter-spacing:10px;color:#4B44CC;">${safeOtp}</span>
              </div>
              <p style="margin:0 0 18px;font-size:13px;line-height:1.5;color:#5B5B7A;">
                This code expires in <strong>${expiresMinutes} minutes</strong> and is only needed once to verify your email. Do not share this code with anyone.
              </p>
              <p style="margin:0;font-size:12px;line-height:1.5;color:#7C7C9A;border-top:1px solid #EEF2FF;padding-top:16px;">
                ${footerNote}
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`.trim();

  const text = [
    `Hi ${userName || to.split('@')[0] || 'Learner'},`,
    '',
    `Your EduPy verification code is: ${otp}`,
    `This code expires in ${expiresMinutes} minutes and is only needed once to verify your email.`,
    '',
    footerNote
  ].join('\n');

  await transporter.sendMail({
    from: formatFromHeader(),
    to,
    subject,
    text,
    html
  });
}

async function sendLoginOtpMail(opts) {
  return sendOtpMail({ ...opts, purpose: 'login' });
}

module.exports = {
  getMissingMailerEnv,
  isMailerConfigured,
  sendPasswordResetMail,
  sendOtpMail,
  sendLoginOtpMail
};
