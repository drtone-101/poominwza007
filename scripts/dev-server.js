// Local dev server that mimics Vercel: static files + /api/* -> api/index.js
// Usage: DATABASE_URL=... NK_USE_PG=1 node scripts/dev-server.js [port]
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const handler = require('../api/index.js');
const ROOT = path.join(__dirname, '..');
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.woff2': 'font/woff2', '.png': 'image/png', '.json': 'application/json' };
const port = Number(process.argv[2] || 8787);
http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname.startsWith('/api/')) {
    req.url = '/api/index?path=' + encodeURIComponent(u.pathname.slice(5));
    return handler(req, res);
  }
  let p = path.normalize(path.join(ROOT, u.pathname === '/' ? 'index.html' : u.pathname));
  if (!p.startsWith(ROOT) || /node_modules|server|db|tests/.test(path.relative(ROOT, p))) { res.statusCode = 404; return res.end(); }
  fs.readFile(p, (err, buf) => {
    if (err) { res.statusCode = 404; return res.end('not found'); }
    res.setHeader('Content-Type', TYPES[path.extname(p)] || 'application/octet-stream');
    res.end(buf);
  });
}).listen(port, '127.0.0.1', () => console.log('dev server on http://127.0.0.1:' + port));
