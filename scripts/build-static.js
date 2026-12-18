// scripts/build-static.js
// Builds the public static output directory (`dist/`) for Vercel deployment
// so only public frontend files are served statically and `backend/` stays private.

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');

function copyRecursive(src, dest) {
  const stat = fs.statSync(src);
  if (stat.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const entry of fs.readdirSync(src)) {
      copyRecursive(path.join(src, entry), path.join(dest, entry));
    }
    return;
  }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.copyFileSync(src, dest);
}

fs.rmSync(DIST, { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true });

for (const rootFile of ['index.html', 'home.html', 'robots.txt', 'sitemap.xml']) {
  const srcPath = path.join(ROOT, rootFile);
  if (fs.existsSync(srcPath)) {
    fs.copyFileSync(srcPath, path.join(DIST, rootFile));
  }
}

copyRecursive(path.join(ROOT, 'frontend'), path.join(DIST, 'frontend'));
console.log('Built static output into dist/');
