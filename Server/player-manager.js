/* player-manager.js — sesiones de jugador, validación de datos y límite de intentos.
   Cada navegador tiene un `cid` secreto (identidad de sesión, sirve para reconectar y evitar duplicados)
   y el servidor reparte un `id` público distinto que ven los demás jugadores. */
'use strict';
const crypto = require('crypto');
const GRACE_MS = +process.env.GRACE_MS || 30000; // tiempo para volver tras una desconexión
const sessions = new Map();                      // cid -> jugador
const attempts = new Map();                      // ip -> intentos fallidos de código

const cleanName = (s, fallback) => String(s == null ? '' : s).replace(/[^\p{L}\p{N} ._\-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 16) || fallback;
const validCid = (c) => typeof c === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(c);
const isStr = (v, max) => typeof v === 'string' && v.length <= max;
const num = (v, a, b) => (typeof v === 'number' && isFinite(v) ? Math.max(a, Math.min(b, v)) : 0);

function create(cid, ws, ip) {
  const p = { id: crypto.randomBytes(4).toString('hex'), cid, ws, ip, connected: true, dcAt: 0, room: null, name: 'Jugador', charId: 'bram', hat: 'none', ready: false,
    q: [], last: null, tokens: 200, tAt: Date.now(), bad: 0,
    send(s) { if (p.connected && p.ws) p.ws.send(s); } };
  sessions.set(cid, p); return p;
}
/** Límite de intentos de unión: 5 fallos por minuto y dirección IP => bloqueo de 60 s. */
function joinBlocked(ip) { const a = attempts.get(ip); return a && a.until > Date.now() ? Math.ceil((a.until - Date.now()) / 1000) : 0; }
function joinFail(ip) { const now = Date.now(); let a = attempts.get(ip); if (!a || now - a.t0 > 60000) a = { n: 0, t0: now, until: 0 }; if (++a.n >= 5) { a.until = now + 60000; a.n = 0; a.t0 = now; } attempts.set(ip, a); }
function joinOk(ip) { attempts.delete(ip); }
/** Limitador de mensajes por conexión (cubo de fichas). */
function allow(p) { const now = Date.now(); p.tokens = Math.min(200, p.tokens + (now - p.tAt) * 0.12); p.tAt = now; return --p.tokens >= 0; }
setInterval(() => { const now = Date.now(); for (const [ip, a] of attempts) if (a.until < now && now - a.t0 > 120000) attempts.delete(ip); }, 60000).unref();

module.exports = { sessions, GRACE_MS, cleanName, validCid, isStr, num, create, joinBlocked, joinFail, joinOk, allow };
