/* static-fallback.js — servidor de archivos mínimo, solo si Express no está instalado (desarrollo sin npm). */
'use strict';
const fs = require('fs'), path = require('path');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.wav': 'audio/wav', '.json': 'application/json', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };
function handler(publicDir, health) {
  return (req, res) => {
    let u; try { u = decodeURIComponent((req.url || '/').split('?')[0]); } catch (e) { res.writeHead(400); return res.end(); }
    if (u === '/health') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(health())); }
    if (u === '/') u = '/index.html';
    if (u.includes('..') || u.includes('\0')) { res.writeHead(404); return res.end('No encontrado'); }
    const f = path.join(publicDir, u); if (!f.startsWith(publicDir)) { res.writeHead(403); return res.end(); }
    fs.readFile(f, (e, d) => { if (e) { res.writeHead(404); return res.end('No encontrado'); } res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'no-cache' }); res.end(d); });
  };
}
module.exports = { handler };
