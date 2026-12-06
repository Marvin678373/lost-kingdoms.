/* transport-socketio.js — adapta un socket de Socket.IO a la «conexión» genérica de connections.js.
   Todo el protocolo viaja por un único evento 'msg' con un texto JSON; el servidor valida cada mensaje. */
'use strict';
const { EventEmitter } = require('events');

function wrap(socket) {
  const c = new EventEmitter();
  c.lastRx = Date.now();
  c.send = (s) => { try { socket.emit('msg', s); } catch (e) { /* conexión ya cerrada */ } };
  c.close = () => { try { socket.disconnect(true); } catch (e) { /* nada */ } };
  c.terminate = c.close; c.ping = () => {};
  Object.defineProperty(c, 'backlog', { get() { try { return (socket.conn && socket.conn.writeBuffer ? socket.conn.writeBuffer.length : 0) * 4096; } catch (e) { return 0; } } });
  socket.on('msg', (d) => { c.lastRx = Date.now(); c.emit('message', d); });
  socket.on('disconnect', () => c.emit('close'));
  socket.on('error', () => {});
  return c;
}
function clientIp(socket, trustProxy) {
  const h = socket.handshake || {}, x = h.headers && h.headers['x-forwarded-for'];
  return trustProxy && x ? String(x).split(',')[0].trim() : h.address || '?';
}
module.exports = { wrap, clientIp };
