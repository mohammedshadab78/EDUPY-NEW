// backend/config/firebase-admin.js
// Singleton Firebase Admin SDK initializer supporting flexible Vercel env vars.

const admin = require('firebase-admin');

function parseServiceAccountFromEnv() {
  const rawJson = (process.env.FIREBASE_SERVICE_ACCOUNT || '').trim();
  if (rawJson) {
    let parsed = null;
    try {
      parsed = JSON.parse(rawJson);
    } catch (_) {
      try {
        const decoded = Buffer.from(rawJson, 'base64').toString('utf8');
        parsed = JSON.parse(decoded);
      } catch (decodeErr) {
        console.error('Failed to parse FIREBASE_SERVICE_ACCOUNT env var:', decodeErr.message);
        return null;
      }
    }

    if (parsed && parsed.project_id && parsed.client_email && parsed.private_key) {
      return {
        projectId: parsed.project_id,
        clientEmail: parsed.client_email,
        privateKey: String(parsed.private_key).replace(/\\n/g, '\n')
      };
    }
  }

  const projectId = (process.env.FIREBASE_PROJECT_ID || '').trim();
  const clientEmail = (process.env.FIREBASE_CLIENT_EMAIL || '').trim();
  let privateKey = (process.env.FIREBASE_PRIVATE_KEY || '').trim();

  if (
    (privateKey.startsWith('"') && privateKey.endsWith('"')) ||
    (privateKey.startsWith("'") && privateKey.endsWith("'"))
  ) {
    privateKey = privateKey.slice(1, -1);
  }
  privateKey = privateKey.replace(/\\n/g, '\n');

  if (projectId && clientEmail && privateKey) {
    return { projectId, clientEmail, privateKey };
  }

  return null;
}

function getAdminServices() {
  if (admin.apps.length > 0) {
    const app = admin.app();
    return {
      configured: true,
      admin,
      auth: app.auth(),
      db: app.firestore(),
      missingEnv: []
    };
  }

  const serviceAccount = parseServiceAccountFromEnv();
  if (!serviceAccount) {
    const missingEnv = [];
    if (!process.env.FIREBASE_SERVICE_ACCOUNT) {
      if (!process.env.FIREBASE_PROJECT_ID) missingEnv.push('FIREBASE_PROJECT_ID');
      if (!process.env.FIREBASE_CLIENT_EMAIL) missingEnv.push('FIREBASE_CLIENT_EMAIL');
      if (!process.env.FIREBASE_PRIVATE_KEY) missingEnv.push('FIREBASE_PRIVATE_KEY');
    }
    return {
      configured: false,
      admin: null,
      auth: null,
      db: null,
      missingEnv
    };
  }

  try {
    const app = admin.initializeApp({
      credential: admin.credential.cert(serviceAccount)
    });
    return {
      configured: true,
      admin,
      auth: app.auth(),
      db: app.firestore(),
      missingEnv: []
    };
  } catch (err) {
    console.error('Firebase Admin initialization error:', err.message);
    return {
      configured: false,
      admin: null,
      auth: null,
      db: null,
      missingEnv: ['FIREBASE_SERVICE_ACCOUNT']
    };
  }
}

module.exports = {
  getAdminServices
};
