/* server.js — punto de entrada de LOST KINGDOMS (Render: «Web Service», comando de inicio `npm start`).
   · Express sirve el juego (carpeta public/) y /health.
   · Socket.IO gestiona las conexiones en tiempo real (WebSocket, con respaldo de polling).
   · Escucha en process.env.PORT (Render lo asigna) y en 0.0.0.0.
   · Si Express/Socket.IO no están instalados (desarrollo sin npm) arranca un modo de respaldo con WebSocket propio.
   Variables opcionales: PORT, GRACE_MS (30000), MAX_ROOMS (40), TRUST_PROXY (1 en Render), ALLOWED_ORIGINS. */
'use strict';
const http = require('http'), path = require('path'), fs = require('fs'), os = require('os'), { execFileSync } = require('child_process');
const PORT = +process.env.PORT || 8080, HOST = process.env.HOST || '0.0.0.0', MAX_CONN = 500;
const TRUST_PROXY = !!process.env.TRUST_PROXY && process.env.TRUST_PROXY !== '0';
const ORIGINS = (process.env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
const PUBLIC = path.join(__dirname, 'public');
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

/* El audio original se genera al arrancar si no existe (así no hay que subir 35 archivos .wav). */
function ensureAudio() {
  const marker = path.join(PUBLIC, 'assets', 'sounds', 'step1.wav');
  if (fs.existsSync(marker)) return;
  try { execFileSync(process.execPath, [path.join(__dirname, 'server', 'make-audio.js')], { env: Object.assign({}, process.env, { AUDIO_OUT: path.join(PUBLIC, 'assets') }), stdio: 'ignore' }); log('audio generado'); }
  catch (e) { log('No se pudo generar el audio (el juego usará sonidos sintetizados):', e.message); }
}
ensureAudio();

let express = null, SocketServer = null;
try { express = require('express'); SocketServer = require('socket.io').Server; } catch (e) { log('Express/Socket.IO no están instalados → modo de respaldo (WebSocket propio).'); express = SocketServer = null; }

const RM = require('./server/room-manager.js'), GM = require('./server/game-manager.js'), CN = require('./server/connections.js');
const health = () => ({ ok: true, rooms: RM.rooms.size, conns: CN.count, tickMs: GM.tickMs, v: CN.VERSION, transport: SocketServer ? 'socket.io' : 'websocket' });

let server;
if (express) {
  const app = express();
  app.disable('x-powered-by');
  if (TRUST_PROXY) app.set('trust proxy', true);
  app.get('/health', (req, res) => res.json(health()));
  app.use(express.static(PUBLIC, { maxAge: 0, etag: true }));
  server = http.createServer(app);
} else {
  server = http.createServer(require('./server/static-fallback.js').handler(PUBLIC, health));
}

if (SocketServer) {
  const T = require('./server/transport-socketio.js');
  const io = new SocketServer(server, {
    transports: ['websocket', 'polling'], maxHttpBufferSize: 16 * 1024, pingInterval: 10000, pingTimeout: 20000,
    allowRequest: (req, cb) => cb(null, !ORIGINS.length || !req.headers.origin || ORIGINS.includes(req.headers.origin)),
  });
  io.on('connection', (socket) => {
    if (CN.count >= MAX_CONN) { socket.disconnect(true); return; }
    CN.onConnection(T.wrap(socket), T.clientIp(socket, TRUST_PROXY));
  });
} else {
  const { handleUpgrade } = require('./server/ws.js');
  server.on('upgrade', (req, sock) => {
    if (req.url.split('?')[0] !== '/ws' || CN.count >= MAX_CONN) { sock.end('HTTP/1.1 503 Service Unavailable\r\n\r\n'); return; }
    handleUpgrade(req, sock, (ws) => {
      const x = req.headers['x-forwarded-for'], ip = TRUST_PROXY && x ? String(x).split(',')[0].trim() : req.socket.remoteAddress || '?';
      const hb = setInterval(() => { if (Date.now() - ws.lastRx > 30000) ws.terminate(); else ws.ping(); }, 10000);
      ws.on('close', () => clearInterval(hb)); CN.onConnection(ws, ip);
    }, (o) => !ORIGINS.length || !o || ORIGINS.includes(o));
  });
}

GM.loop();
server.listen(PORT, HOST, () => {
  log('LOST KINGDOMS · servidor en el puerto', PORT, '· transporte:', SocketServer ? 'Socket.IO' : 'WebSocket (respaldo)');
  for (const l of Object.values(os.networkInterfaces()).flat()) if (l && l.family === 'IPv4' && !l.internal) log('  → http://' + l.address + ':' + PORT);
});
module.exports = { server };
