/* socket-events.js — manejadores de los mensajes del cliente. El servidor NO se fía del navegador:
   cada campo se valida (tipo, rango, lista blanca) y los permisos del anfitrión se comprueban aquí. */
'use strict';
const PM = require('./player-manager.js'), { Room, rooms, MAX_PLAYERS, MAX_ROOMS } = require('./room-manager.js'), GM = require('./game-manager.js');
const send = (p, o) => p.send(JSON.stringify(o));
const err = (p, code, m) => send(p, { t: 'err', code, m });
const MAXPLAYERS = MAX_PLAYERS;

function applyProfile(p, m) {
  if (m.name !== undefined && PM.isStr(m.name, 40)) p.name = PM.cleanName(m.name, p.name === 'Jugador' ? 'Jugador' + p.id.slice(0, 2) : p.name);
  if (PM.isStr(m.hat, 20) && GM.HATS.includes(m.hat)) p.hat = m.hat;
  if (PM.isStr(m.charId, 20) && GM.SURV.includes(m.charId)) p.charId = m.charId;
}
const uniqueName = (room, p) => { if (room.list.some((q) => q !== p && q.name.toLowerCase() === p.name.toLowerCase())) p.name = p.name.slice(0, 12) + '-' + p.id.slice(0, 2); };

const H = {
  ping(p, m) { send(p, { t: 'pong', c: typeof m.c === 'number' ? m.c : 0 }); },
  create(p, m) {
    if (p.room) return err(p, 'in_room', 'Ya estás en una sala');
    if (rooms.size >= MAX_ROOMS) return err(p, 'busy', 'El servidor está lleno, inténtalo más tarde');
    applyProfile(p, m);
    const room = new Room(p, { mapId: GM.MAPS[0], maps: GM.MAPS, chars: GM.SURV }); if (!room.code) { rooms.delete(room.code); return err(p, 'busy', 'No hay códigos libres'); }
    room.add(p); GM.log('sala creada', room.code, p.name); room.sendInfo();
  },
  join(p, m) {
    if (p.room) return err(p, 'in_room', 'Ya estás en una sala');
    const wait = PM.joinBlocked(p.ip); if (wait) return err(p, 'blocked', 'Demasiados intentos fallidos. Espera ' + wait + ' s.');
    const code = PM.isStr(m.code, 8) ? m.code.trim() : '';
    if (!/^\d{4}$/.test(code)) { PM.joinFail(p.ip); return err(p, 'bad_code', 'Código incorrecto: deben ser exactamente 4 dígitos.'); }
    const room = rooms.get(code);
    if (!room) { PM.joinFail(p.ip); return err(p, 'no_room', 'Sala inexistente.'); }
    if (room.state !== 'lobby') return err(p, 'started', 'La partida ya ha comenzado.');
    if (room.full) return err(p, 'full', 'Sala llena (' + MAXPLAYERS + '/' + MAXPLAYERS + ').');
    PM.joinOk(p.ip); applyProfile(p, m); uniqueName(room, p); room.add(p);
    GM.log(p.name, 'entra en', room.code, room.players.size + '/' + MAXPLAYERS); room.notice(p.name + ' se ha unido', 'info'); room.sendInfo();
  },
  leave(p) { if (p.room) p.room.remove(p, 'leave'); },
  set(p, m) {
    const R = p.room; if (!R || R.state !== 'lobby') return;
    const oldC = p.charId; applyProfile(p, m);
    if (p.charId !== oldC && p.id !== R.hunterId && R.list.some((q) => q !== p && q.id !== R.hunterId && q.charId === p.charId)) { p.charId = oldC; err(p, 'char_taken', 'Ese personaje ya lo usa otro jugador'); }
    if (typeof m.ready === 'boolean') p.ready = m.ready;
    if (PM.isStr(m.name, 40)) uniqueName(R, p);
    R.sendInfo();
  },
  cfg(p, m) {
    const R = p.room; if (!R || R.state !== 'lobby') return;
    if (R.hostId !== p.id) return err(p, 'not_host', 'Solo el anfitrión puede cambiar la configuración');
    if (PM.isStr(m.mapId, 20) && GM.MAPS.includes(m.mapId)) R.mapId = m.mapId;
    if (typeof m.duration === 'number') R.duration = Math.round(PM.num(m.duration, 120, 420) / 30) * 30;
    R.sendInfo();
  },
  kick(p, m) {
    const R = p.room; if (!R || R.state !== 'lobby') return;
    if (R.hostId !== p.id) return err(p, 'not_host', 'Solo el anfitrión puede expulsar jugadores');
    const t = PM.isStr(m.id, 16) ? R.players.get(m.id) : null; if (!t || t === p) return;
    send(t, { t: 'kicked', m: 'El anfitrión te ha expulsado de la sala' }); R.remove(t, 'kick');
  },
  hunter(p, m) {
    const R = p.room; if (!R || R.state !== 'lobby') return;
    if (R.hostId !== p.id) return err(p, 'not_host', 'Solo el anfitrión puede elegir al cazador');
    if (m.id === null || m.id === 'bot') R.hunterId = null;
    else if (m.id === 'random') { const l = R.list; R.hunterId = l[Math.floor(Math.random() * l.length)].id; }
    else if (PM.isStr(m.id, 16) && R.players.has(m.id)) R.hunterId = R.hunterId === m.id ? null : m.id;
    else return;
    for (const q of R.list) R.fixChar(q);
    R.sendInfo();
  },
  start(p) {
    const R = p.room; if (!R) return;
    if (R.hostId !== p.id) return err(p, 'not_host', 'Solo el anfitrión puede iniciar la partida');
    const e = GM.start(R); if (e) err(p, 'cant_start', e);
  },
  in(p, m) {
    const R = p.room; if (!R || !R.round || p.q.length > 20) return;
    p.q.push({ s: m.s | 0, mx: PM.num(m.mx, -1, 1), my: PM.num(m.my, -1, 1), sp: m.sp ? 1 : 0, pp: m.pp ? 1 : 0, sc: m.sc ? 1 : 0, ip: m.ip ? 1 : 0, cp: m.cp ? 1 : 0 });
  },
  mg(p, m) { const R = p.room; if (!R || !R.round) return; const a = R.round.humans.find((h) => h.netId === p.id); if (a) R.round.mgDone(a, !!m.ok, !!m.cancel); },
  dbg(p, m) { // solo pruebas automáticas (LK_DEBUG=1)
    const R = p.room; if (!process.env.LK_DEBUG || !R || !R.round) return;
    const a = R.round.humans.find((h) => h.netId === p.id), who = m.who ? R.round.humans.find((h) => h.netId === m.who) : a;
    if (m.a === 'tp' && who) { who.x = m.x; who.y = m.y; who.vx = who.vy = 0; }
    if (m.a === 'time') R.round.timeLeft = m.v;
    if (m.a === 'info') send(p, { t: 'dbg', mech: R.round.objectives.map((q) => [q.x, q.y, q.progress, q.done]), you: a && [a.x, a.y, a.hp], humans: R.round.humans.map((h) => [h.netId, h.x, h.y, h.hp, h.team]) });
  },
};
function handle(p, m) { const f = Object.prototype.hasOwnProperty.call(H, m.t) ? H[m.t] : null; if (f) f(p, m); else if (++p.bad > 30) p.ws.terminate(); }
module.exports = { handle, applyProfile };
