// scripts/dev-server.js
// Lightweight local HTTP server reproducing Vercel's static rewrites and `/api/*` handlers.

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const PORT = process.env.PORT !== undefined ? Number(process.env.PORT) : 3000;

// Load `.env` locally when Node >= 20.12 provides `loadEnvFile`
const envPath = path.join(ROOT, '.env');
if (typeof process.loadEnvFile === 'function' && fs.existsSync(envPath)) {
  try {
    process.loadEnvFile(envPath);
  } catch (_) {
    // Ignore optional local env load errors
  }
}

const vercelConfig = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8'));
const rewriteMap = new Map(
  (vercelConfig.rewrites || []).map((rule) => [rule.source, rule.destination])
);

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8'
};

function enhanceResponse(res) {
  res.status = (code) => {
    res.statusCode = code;
    return res;
  };
  res.json = (data) => {
    if (!res.getHeader('Content-Type')) {
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
    }
    res.end(JSON.stringify(data));
    return res;
  };
  return res;
}

function isAllowedPublicStatic(relPath) {
  return (
    relPath === 'index.html' ||
    relPath === 'home.html' ||
    relPath === 'robots.txt' ||
    relPath === 'sitemap.xml' ||
    relPath.startsWith('frontend/')
  );
}

const server = http.createServer(async (req, res) => {
  const hostPort = server.address() && typeof server.address() === 'object' ? server.address().port : PORT;
  const urlObj = new URL(req.url || '/', `http://127.0.0.1:${hostPort}`);
  let reqPath;
  try {
    reqPath = decodeURIComponent(urlObj.pathname);
  } catch (_) {
    res.statusCode = 400;
    res.end('Bad Request');
    return;
  }

  // Route `/api/*` endpoints
  if (reqPath.startsWith('/api/')) {
    const fnName = reqPath.slice('/api/'.length).replace(/\.js$/, '');
    const fnPath = path.resolve(ROOT, 'api', `${fnName}.js`);
    const apiRoot = path.resolve(ROOT, 'api') + path.sep;
    if (fnPath.startsWith(apiRoot) && fs.existsSync(fnPath) && !fnName.includes('/')) {
      try {
        const handler = require(fnPath);
        await handler(req, enhanceResponse(res));
      } catch (err) {
        console.error('API Error:', err);
        res.statusCode = 500;
        res.end(JSON.stringify({ ok: false, error: 'Internal Server Error' }));
      }
      return;
    }
    res.statusCode = 404;
    res.end('API Route Not Found');
    return;
  }

  if (reqPath === '/') reqPath = '/index.html';
  else if (rewriteMap.has(reqPath)) reqPath = rewriteMap.get(reqPath);

  const relPath = path.posix.normalize(reqPath).replace(/^\/+/, '');
  if (!isAllowedPublicStatic(relPath)) {
    res.statusCode = 404;
    res.end('Not Found');
    return;
  }

  const filePath = path.resolve(ROOT, relPath);
  if (!filePath.startsWith(ROOT + path.sep) || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    res.statusCode = 404;
    res.end('Not Found');
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
  fs.createReadStream(filePath).pipe(res);
});

server.listen(PORT, '127.0.0.1', () => {
  const addr = server.address();
  const actualPort = addr && typeof addr === 'object' ? addr.port : PORT;
  console.log(`EduPy local server running at http://127.0.0.1:${actualPort}`);
});
