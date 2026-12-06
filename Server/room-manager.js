/* room-manager.js — salas privadas: código de 4 dígitos, capacidad, anfitrión y estado del lobby. */
'use strict';
const crypto = require('crypto');
const MAX_PLAYERS = 7;
const rooms = new Map(); // código -> sala
const MAX_ROOMS = +process.env.MAX_ROOMS || 40;

/** Código aleatorio de 4 dígitos (con ceros a la izquierda) que no esté en uso por otra sala activa. */
function newCode() {
  if (rooms.size >= 10000) return null;
  for (let i = 0; i < 200; i++) { const c = String(crypto.randomInt(0, 10000)).padStart(4, '0'); if (!rooms.has(c)) return c; }
  for (let n = 0; n < 10000; n++) { const c = String(n).padStart(4, '0'); if (!rooms.has(c)) return c; }
  return null;
}

class Room {
  constructor(host, defaults) {
    this.code = newCode(); this.players = new Map(); this.hostId = host.id; this.hunterId = null; this.mapId = defaults.mapId; this.duration = 240;
    this.state = 'lobby'; this.round = null; this.roster = null; this.created = Date.now(); this.maps = defaults.maps; this.chars = defaults.chars;
    rooms.set(this.code, this);
  }
  get list() { return [...this.players.values()]; }
  get full() { return this.players.size >= MAX_PLAYERS; }
  add(p) { this.players.set(p.id, p); p.room = this; p.ready = false; p.q = []; p.last = null; this.fixChar(p); }
  /** El personaje debe ser único entre los jugadores humanos que no son el cazador. */
  fixChar(p) {
    const used = new Set(this.list.filter((q) => q !== p && q.id !== this.hunterId).map((q) => q.charId));
    if (used.has(p.charId) || !this.chars.includes(p.charId)) p.charId = this.chars.find((c) => !used.has(c)) || 'bram';
  }
  info() {
    return { t: 'room', code: this.code, host: this.hostId, hunter: this.hunterId, mapId: this.mapId, duration: this.duration, state: this.state, max: MAX_PLAYERS,
      players: this.list.map((p) => ({ id: p.id, name: p.name, charId: p.charId, hat: p.hat, ready: p.id === this.hostId ? true : p.ready, host: p.id === this.hostId, hunter: p.id === this.hunterId, connected: p.connected })) };
  }
  broadcast(obj) { const s = JSON.stringify(obj); for (const p of this.list) p.send(s); }
  sendInfo() { this.broadcast(this.info()); }
  notice(m, kind) { this.broadcast({ t: 'notice', m, kind: kind || 'info' }); }
  /** Motivo por el que NO se puede empezar, o null. */
  startError() {
    if (this.state !== 'lobby') return 'La partida ya está en curso';
    const ps = this.list; if (!ps.length) return 'La sala está vacía';
    const off = ps.filter((p) => !p.connected); if (off.length) return 'Hay jugadores desconectados: ' + off.map((p) => p.name).join(', ');
    const wait = ps.filter((p) => p.id !== this.hostId && !p.ready); if (wait.length) return 'Faltan por estar listos: ' + wait.map((p) => p.name).join(', ');
    return null;
  }
  transferHost() {
    const next = this.list.find((p) => p.connected) || this.list[0]; if (!next) return;
    this.hostId = next.id; this.notice(next.name + ' es ahora el anfitrión', 'info');
  }
  /** Saca a un jugador (abandono, expulsión o fin del tiempo de reconexión). */
  remove(p, why) {
    if (!this.players.delete(p.id)) return;
    p.room = null; p.ready = false; p.q = [];
    if (this.hunterId === p.id) this.hunterId = null;
    if (this.round) { const a = this.round.humans.find((h) => h.netId === p.id); if (a) this.round.toBot(a); if (!this.round.humans.length) this.endRound(); }
    if (!this.players.size) { this.endRound(); rooms.delete(this.code); return; }
    if (this.hostId === p.id) this.transferHost();
    this.notice(p.name + (why === 'kick' ? ' fue expulsado' : why === 'timeout' ? ' no volvió a conectarse' : ' salió de la sala'), why === 'kick' || why === 'timeout' ? 'warn' : 'info');
    this.sendInfo();
  }
  endRound() { this.round = null; this.roster = null; this.state = 'lobby'; for (const p of this.list) { p.ready = false; p.q = []; p.last = null; } }
}
module.exports = { Room, rooms, MAX_PLAYERS, MAX_ROOMS };
