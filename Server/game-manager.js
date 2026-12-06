/* game-manager.js — arranque, bucle de simulación (30 Hz) y envío de estado de las partidas.
   La simulación es la MISMA que usa el cliente (js/*.js) cargada en un contexto vm sin DOM. */
'use strict';
const { createSandbox } = require('./sandbox.js');
const { rooms } = require('./room-manager.js');
const TICK = 30, DT = 1 / TICK;
const LK = createSandbox();
const SURV = LK.Characters.survivors().map((c) => c.id);
const MAPS = LK.Maps.defs.filter((m) => m.ready).map((m) => m.id);
const HATS = LK.Characters.cosmetics ? LK.Characters.cosmetics.hats.map((h) => h.id) : ['none'];
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);
let tickMs = 0;

function initMsg(room, p) { return JSON.stringify({ t: 'init', mapId: room.mapId, duration: room.duration, you: p.id, roster: room.roster, goal: room.round.opts.escapeGoal, tick: TICK }); }

/** Valida la sala, asigna equipos y puntos de aparición (los hace Round.enter) y envía el estado inicial. */
function start(room) {
  const err = room.startError(); if (err) return err;
  const ps = room.list;
  if (!room.hunterId && ps.length > 6) { const h = ps[Math.floor(Math.random() * ps.length)]; room.hunterId = h.id; room.notice(h.name + ' ha sido elegido cazador al azar', 'info'); }
  for (const p of ps) room.fixChar(p);
  const humans = ps.map((p) => { const h = p.id === room.hunterId; return { id: p.id, name: p.name, charId: h ? 'vigia' : p.charId, hat: h ? 'none' : p.hat, role: h ? 'hunter' : 'survivor' }; });
  room.round = new LK.ServerRound({ mapId: room.mapId, duration: room.duration, humans });
  room.round.enter(); room.state = 'play'; room.startedAt = Date.now();
  room.roster = room.round.actors.map((a) => ({ n: a.nid, name: a.name, charId: a.charId, team: a.team, hat: a.hat, color: a.color, id: a.netId || null }));
  for (const p of ps) { p.q = []; p.last = null; p.send(initMsg(room, p)); }
  room.sendInfo(); log('partida', room.code, room.mapId, ps.length, 'humanos');
  return null;
}

function stepRoom(room) {
  const R = room.round; if (!R) return;
  for (const a of R.humans) {
    const p = room.players.get(a.netId); if (!p) continue;
    if (!p.connected) { R.feed(a, null); continue; } // desconectado: su personaje deja de moverse
    let q = p.q;
    if (q.length > 6) { const keep = q.splice(q.length - 3); const m = { pp: 0, sc: 0, ip: 0, cp: 0 }; for (const d of q) { m.pp |= d.pp; m.sc |= d.sc; m.ip |= d.ip; m.cp |= d.cp; } if (keep[0]) { keep[0].pp |= m.pp; keep[0].sc |= m.sc; keep[0].ip |= m.ip; keep[0].cp |= m.cp; } p.q = q = keep; }
    let inp = q.shift();
    if (!inp) inp = p.last ? Object.assign({}, p.last, { pp: 0, sc: 0, ip: 0, cp: 0 }) : null; else p.last = Object.assign({}, inp);
    R.feed(a, inp);
  }
  try { R.step(DT); } catch (e) { log('ERROR de simulación', room.code, e && e.stack); room.broadcast({ t: 'err', code: 'server', m: 'Error en el servidor; partida cancelada.' }); room.endRound(); room.sendInfo(); return; }
  for (const a of R.humans) {
    const p = room.players.get(a.netId); if (!p || !p.connected) continue;
    if (p.ws.backlog > 512 * 1024) continue; // cliente lento: se omiten snapshots
    const snap = R.snapshotFor(a), ev = R.eventsFor(a); if (ev.length) snap.ev = ev;
    p.send(JSON.stringify(snap));
  }
  R.out = [];
  if (R.state === 'results') { const res = R.resultPayload(); if (res) room.broadcast(res); log('fin', room.code, res && res.winner, res && res.why); room.endRound(); room.sendInfo(); }
  else if (Date.now() - room.startedAt > 15 * 60 * 1000) { room.endRound(); room.sendInfo(); }
}

let next = Date.now();
function loop() {
  const t0 = Date.now();
  for (const r of rooms.values()) if (r.round) stepRoom(r);
  tickMs = Math.round((tickMs * 0.9 + (Date.now() - t0) * 0.1) * 100) / 100;
  next += 1000 / TICK; const now = Date.now(); if (next < now - 250) next = now;
  setTimeout(loop, Math.max(0, next - now));
}
module.exports = { LK, SURV, MAPS, HATS, TICK, start, loop, initMsg, log, get tickMs() { return tickMs; } };
