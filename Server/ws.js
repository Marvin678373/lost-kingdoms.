/* ws.js — implementación mínima de WebSocket (RFC 6455) sin dependencias externas.
   Soporta texto, fragmentación, ping/pong y cierre. Suficiente para el protocolo del juego. */
'use strict';
const crypto = require('crypto'), { EventEmitter } = require('events');
const GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_PAYLOAD = 16 * 1024;

class Socket extends EventEmitter {
  constructor(sock) {
    super(); this.sock = sock; this.buf = Buffer.alloc(0); this.frag = null; this.closed = false; this.alive = true; this.lastRx = Date.now();
    sock.setNoDelay(true); sock.setTimeout(0);
    sock.on('data', (d) => this._data(d));
    sock.on('close', () => this._end()); sock.on('error', () => this._end()); sock.on('end', () => this._end());
  }
  _end() { if (this.closed) return; this.closed = true; this.emit('close'); }
  _data(d) {
    this.lastRx = Date.now();
    this.buf = this.buf.length ? Buffer.concat([this.buf, d]) : d;
    if (this.buf.length > MAX_PAYLOAD * 4) return this.terminate();
    for (;;) {
      const b = this.buf; if (b.length < 2) return;
      const fin = !!(b[0] & 0x80), op = b[0] & 0x0f, masked = !!(b[1] & 0x80); let len = b[1] & 0x7f, off = 2;
      if (!masked) return this.terminate(); // los clientes siempre enmascaran
      if (len === 126) { if (b.length < 4) return; len = b.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (b.length < 10) return; const hi = b.readUInt32BE(2); if (hi) return this.terminate(); len = b.readUInt32BE(6); off = 10; }
      if (len > MAX_PAYLOAD) return this.terminate();
      if (b.length < off + 4 + len) return;
      const mask = b.subarray(off, off + 4), data = Buffer.from(b.subarray(off + 4, off + 4 + len));
      for (let i = 0; i < len; i++) data[i] ^= mask[i & 3];
      this.buf = b.subarray(off + 4 + len);
      if (op === 0x8) { this._write(0x8, Buffer.alloc(0)); return this.terminate(); }
      if (op === 0x9) { this._write(0xA, data); continue; }
      if (op === 0xA) continue;
      if (op === 0x1 || op === 0x0) {
        if (op === 0x1) this.frag = [];
        if (!this.frag) return this.terminate();
        this.frag.push(data);
        if (fin) { const s = Buffer.concat(this.frag).toString('utf8'); this.frag = null; this.emit('message', s); }
      }
    }
  }
  _write(op, payload) {
    if (this.closed || !this.sock.writable) return false;
    const n = payload.length; let h;
    if (n < 126) { h = Buffer.alloc(2); h[1] = n; } else if (n < 65536) { h = Buffer.alloc(4); h[1] = 126; h.writeUInt16BE(n, 2); } else { h = Buffer.alloc(10); h[1] = 127; h.writeUInt32BE(n, 6); }
    h[0] = 0x80 | op; this.sock.write(Buffer.concat([h, payload])); return true;
  }
  send(str) { return this._write(0x1, Buffer.from(str)); }
  ping() { this._write(0x9, Buffer.alloc(0)); }
  get backlog() { return this.sock.writableLength; }
  close() { this._write(0x8, Buffer.alloc(0)); setTimeout(() => this.terminate(), 200); }
  terminate() { try { this.sock.destroy(); } catch (e) { /* ya cerrado */ } this._end(); }
}

/** Atiende el evento 'upgrade' de http.Server. */
function handleUpgrade(req, sock, onConnection, verifyOrigin) {
  const key = req.headers['sec-websocket-key'];
  if (!key || (req.headers.upgrade || '').toLowerCase() !== 'websocket' || (verifyOrigin && !verifyOrigin(req.headers.origin))) { sock.end('HTTP/1.1 400 Bad Request\r\n\r\n'); return; }
  const acc = crypto.createHash('sha1').update(key + GUID).digest('base64');
  sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + acc + '\r\n\r\n');
  onConnection(new Socket(sock), req);
}
module.exports = { handleUpgrade, Socket };
