// api/_lib/security.js
// Shared security, origin verification, HMAC token signing, and HTTP helpers.

const crypto = require('crypto');

function applySecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
}

function getRequestHost(req) {
  const rawHost = req.headers['x-forwarded-host'] || req.headers.host || '';
  const host = String(rawHost).split(',')[0].trim();
  if (!host || !/^[a-z0-9.-]+(?::\d{1,5})?$/i.test(host)) {
    return null;
  }
  return host;
}

function isSameOriginRequest(req) {
  const host = getRequestHost(req);
  if (!host) return false;

  const originHeader = req.headers.origin;
  if (!originHeader) {
    // Same-origin non-browser or standard request without Origin header
    return true;
  }

  try {
    const parsedOrigin = new URL(originHeader);
    return parsedOrigin.host.toLowerCase() === host.toLowerCase();
  } catch (_) {
    return false;
  }
}

function resolveSafeBaseUrl(req) {
  const host = getRequestHost(req);
  if (host) {
    const isLocal = /^localhost(?::\d+)?$/i.test(host) || /^127\.0\.0\.1(?::\d+)?$/i.test(host);
    const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
    const proto = isLocal ? 'http' : (forwardedProto === 'http' ? 'http' : 'https');
    return `${proto}://${host}`;
  }

  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) {
    return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
  }
  if (process.env.VERCEL_URL) {
    return `https://${process.env.VERCEL_URL}`;
  }
  return 'https://edupy-online.vercel.app';
}

async function parseJsonBody(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
    return req.body;
  }
  if (typeof req.body === 'string') {
    return req.body ? JSON.parse(req.body) : {};
  }
  if (Buffer.isBuffer(req.body)) {
    const str = req.body.toString('utf8');
    return str ? JSON.parse(str) : {};
  }

  // Fallback for Node http.IncomingMessage when testing outside Vercel dev
  return new Promise((resolve, reject) => {
    let raw = '';
    let size = 0;
    const MAX_BYTES = 32 * 1024;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BYTES) {
        reject(new Error('Request body too large'));
        req.destroy();
        return;
      }
      raw += chunk.toString('utf8');
    });
    req.on('end', () => {
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch (err) {
        reject(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', reject);
  });
}

function isValidEmail(email) {
  if (typeof email !== 'string') return false;
  const trimmed = email.trim();
  if (trimmed.length < 3 || trimmed.length > 254) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed);
}

function maskEmail(email) {
  const [local = '', domain = ''] = String(email).split('@');
  if (!domain) return email;
  if (local.length <= 2) {
    return `${local.charAt(0)}***@${domain}`;
  }
  return `${local.slice(0, 2)}***@${domain}`;
}

function getHmacSecret() {
  if (process.env.OTP_SECRET && process.env.OTP_SECRET.trim().length >= 16) {
    return crypto.createHash('sha256').update(process.env.OTP_SECRET.trim()).digest();
  }
  const seed = [
    process.env.GMAIL_APP_PASSWORD || '',
    process.env.FIREBASE_PRIVATE_KEY || '',
    process.env.FIREBASE_SERVICE_ACCOUNT || '',
    process.env.FIREBASE_API_KEY || '',
    'edupy-auth-hmac-v1'
  ].join('|');
  return crypto.createHash('sha256').update(seed).digest();
}

function signPayload(payload) {
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getHmacSecret()).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifySignedPayload(token) {
  if (typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;

  const expectedSig = crypto.createHmac('sha256', getHmacSecret()).update(encoded).digest('base64url');
  const sigBuf = Buffer.from(sig, 'utf8');
  const expBuf = Buffer.from(expectedSig, 'utf8');
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    return JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch (_) {
    return null;
  }
}

function hashOtp(challengeId, otp) {
  return crypto
    .createHmac('sha256', getHmacSecret())
    .update(`${challengeId}:${otp}`)
    .digest('hex');
}

function verifyOtpHash(challengeId, otp, expectedHex) {
  if (typeof expectedHex !== 'string' || !/^[0-9a-f]{64}$/i.test(expectedHex)) {
    return false;
  }
  const actualHex = hashOtp(challengeId, otp);
  const actualBuf = Buffer.from(actualHex, 'hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  return actualBuf.length === expectedBuf.length && crypto.timingSafeEqual(actualBuf, expectedBuf);
}

function parseCookies(req) {
  const header = req.headers.cookie || '';
  const result = {};
  header.split(';').forEach((part) => {
    const idx = part.indexOf('=');
    if (idx === -1) return;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) result[key] = decodeURIComponent(val);
  });
  return result;
}

function appendSetCookie(res, cookieStr) {
  const existing = res.getHeader('Set-Cookie');
  if (!existing) {
    res.setHeader('Set-Cookie', [cookieStr]);
  } else if (Array.isArray(existing)) {
    res.setHeader('Set-Cookie', [...existing, cookieStr]);
  } else {
    res.setHeader('Set-Cookie', [existing, cookieStr]);
  }
}

function setSignedCookie(res, req, name, payload, maxAgeSeconds) {
  const value = encodeURIComponent(signPayload(payload));
  const host = getRequestHost(req) || '';
  const isLocal = /^localhost(?::\d+)?$/i.test(host) || /^127\.0\.0\.1(?::\d+)?$/i.test(host);
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  const isHttps = forwardedProto === 'https' || (!isLocal && process.env.VERCEL === '1');

  const attrs = [
    `${name}=${value}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`
  ];
  if (isHttps) {
    attrs.push('Secure');
  }
  appendSetCookie(res, attrs.join('; '));
}

module.exports = {
  applySecurityHeaders,
  getRequestHost,
  isSameOriginRequest,
  resolveSafeBaseUrl,
  parseJsonBody,
  isValidEmail,
  maskEmail,
  signPayload,
  verifySignedPayload,
  hashOtp,
  verifyOtpHash,
  parseCookies,
  setSignedCookie
};
