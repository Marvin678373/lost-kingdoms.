/* connections.js — vida de una conexión, independiente del transporte (Socket.IO o WebSocket).
   Una «conexión» es cualquier objeto con: on('message', str), on('close'), send(str), close(), terminate(), lastRx, backlog.
   Aquí se identifica la sesión (hello), se evitan duplicados, se gestionan desconexiones y reconexiones. */
'use strict';
const PM = require('./player-manager.js'), GM = require('./game-manager.js'), EV = require('./socket-events.js');
const VERSION = 3;
let count = 0;

const reply = (c, o) => c.send(JSON.stringify(o));

function onConnection(conn, ip) {
  count++; let p = null;
  const dropTimer = setTimeout(() => { if (!p) conn.terminate(); }, 5000); // hay que saludar (hello) en 5 s
  conn.on('message', (s) => {
    if (typeof s !== 'string' || s.length > 16384) return;
    let m; try { m = JSON.parse(s); } catch (e) { return; }
    if (!m || typeof m !== 'object' || typeof m.t !== 'string') return;
    if (!p) { if (m.t === 'hello') p = hello(conn, m, ip); if (p) clearTimeout(dropTimer); return; }
    if (p.ws !== conn || !PM.allow(p)) return;
    EV.handle(p, m);
  });
  conn.on('close', () => { count--; clearTimeout(dropTimer); if (p && p.ws === conn) disconnect(p); });
}

/** Primer mensaje de cada conexión: identifica la sesión, evita duplicados y permite reconectar. */
function hello(conn, m, ip) {
  if (!PM.validCid(m.cid)) { reply(conn, { t: 'err', code: 'bad_hello', m: 'Sesión no válida' }); conn.close(); return null; }
  let p = PM.sessions.get(m.cid), resumed = false;
  if (p && p.connected && p.ws) {
    if (Date.now() - p.ws.lastRx < 12000) { reply(conn, { t: 'err', code: 'duplicate', m: 'Ya tienes esta partida abierta en otra pestaña o dispositivo.' }); conn.close(); return null; }
    p.ws.terminate(); p.connected = false; // la conexión anterior estaba muerta
  }
  if (p) { resumed = true; p.ws = conn; p.connected = true; p.dcAt = 0; p.ip = ip; } else p = PM.create(m.cid, conn, ip);
  if (!resumed || !p.room) EV.applyProfile(p, m);
  reply(conn, { t: 'welcome', id: p.id, v: VERSION, resumed, tick: GM.TICK, maps: GM.MAPS, chars: GM.SURV });
  const R = p.room;
  if (resumed && R) {
    GM.log(p.name, 'vuelve a', R.code); R.notice(p.name + ' ha vuelto a conectarse', 'good'); R.sendInfo();
    if (R.state === 'play' && R.round && R.roster) conn.send(GM.initMsg(R, p));
  }
  return p;
}
function disconnect(p) {
  p.connected = false; p.ws = null; p.dcAt = Date.now(); p.q = []; p.last = null;
  const R = p.room; if (!R) { PM.sessions.delete(p.cid); return; }
  GM.log(p.name, 'pierde la conexión en', R.code);
  if (R.hostId === p.id) R.transferHost();
  R.notice(p.name + ' perdió la conexión', 'warn'); R.sendInfo();
}
/** Quita a quien no vuelve dentro del periodo de gracia. */
setInterval(() => { const now = Date.now(); for (const p of PM.sessions.values()) if (!p.connected && now - p.dcAt > PM.GRACE_MS) { PM.sessions.delete(p.cid); if (p.room) p.room.remove(p, 'timeout'); } }, 1000).unref();

module.exports = { onConnection, VERSION, get count() { return count; } };
