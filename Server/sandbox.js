/* sandbox.js — carga los módulos de simulación del juego (js/*.js) dentro de un contexto `vm`
   con un DOM/canvas "nulo". Así el servidor ejecuta EXACTAMENTE el mismo código de reglas
   (movimiento, colisiones, IA, habilidades, objetivos, rondas) que el cliente, sin duplicarlo. */
'use strict';
const vm = require('vm'), fs = require('fs'), path = require('path');
const JS = path.join(__dirname, '..', 'public', 'js'), SIM = path.join(__dirname, 'sim.js');
// Módulos de simulación compartidos con el cliente (en el paquete de Render vienen ya unidos en server/sim.js).
const MODULES = ['engine', 'collision', 'renderer', 'characters', 'sprites', 'props', 'movement', 'camera', 'maps', 'save', 'audio', 'player',
  'abilities', 'objectives', 'survivors', 'hunter', 'enemies', 'rounds'];

function nullCtx() {
  const fn = function () {};
  const grad = { addColorStop() {} };
  const target = {};
  const p = new Proxy(fn, {
    get(_, k) {
      if (k === 'measureText') return () => ({ width: 8 });
      if (k === 'createLinearGradient' || k === 'createRadialGradient' || k === 'createPattern') return () => grad;
      if (k === 'getImageData' || k === 'createImageData') return (x, y, w, h) => ({ data: new Uint8ClampedArray(Math.max(4, (w || 1) * (h || 1) * 4)), width: w || 1, height: h || 1 });
      if (k === 'canvas') return target.canvas;
      if (k === Symbol.toPrimitive) return () => 0;
      if (k in target) return target[k];
      return p;
    },
    set(_, k, v) { target[k] = v; return true; },
    apply() { return p; },
  });
  return p;
}
function fakeCanvas() {
  const c = { width: 1, height: 1, style: {}, getContext() { return ctx; }, toDataURL() { return ''; }, addEventListener() {} };
  const ctx = nullCtx(); ctx.canvas = c; return c;
}

/** Crea un contexto independiente con LK cargado. */
function createSandbox() {
  const el = () => ({ classList: { add() {}, remove() {}, toggle() {} }, style: {}, appendChild() {}, prepend() {}, append() {}, addEventListener() {}, set innerHTML(v) {}, get innerHTML() { return ''; }, querySelector() { return el(); } });
  const sb = {
    console, setTimeout, clearTimeout, setInterval, clearInterval, performance, Math, JSON, Date, Map, Set, WeakMap, Promise,
    Float32Array, Float64Array, Uint8Array, Uint8ClampedArray, Int32Array, Uint32Array, Uint16Array, Int16Array, ArrayBuffer, Symbol, Proxy, Reflect,
    document: { createElement: (t) => (t === 'canvas' ? fakeCanvas() : el()), getElementById: () => el(), addEventListener() {}, body: el(), querySelector: () => el(), querySelectorAll: () => [], hidden: false },
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    navigator: { userAgent: 'node-server' }, innerWidth: 1280, innerHeight: 720, devicePixelRatio: 1,
    addEventListener() {}, removeEventListener() {}, matchMedia: () => ({ matches: false }),
    Image: class { set src(v) { setTimeout(() => this.onerror && this.onerror(), 0); } },
    Audio: class { constructor() { this.volume = 1; this.paused = true; } play() { return Promise.resolve(); } pause() {} },
    requestAnimationFrame() { return 0; },
  };
  sb.window = sb; sb.self = sb; sb.globalThis = sb;
  const ctx = vm.createContext(sb);
  if (fs.existsSync(SIM)) vm.runInContext(fs.readFileSync(SIM, 'utf8'), ctx, { filename: 'server/sim.js' });
  else {
    for (const m of MODULES) vm.runInContext(fs.readFileSync(path.join(JS, m + '.js'), 'utf8'), ctx, { filename: 'public/js/' + m + '.js' });
    vm.runInContext(fs.readFileSync(path.join(__dirname, 'netsync.js'), 'utf8'), ctx, { filename: 'server/netsync.js' });
  }
  const LK = sb.LK;
  // En el servidor no hay interfaz, audio ni minijuegos locales: todo eso se anula.
  LK.Minigames.close = function () {}; LK.Minigames.update = function () {};
  LK.Audio.sfx = function () {}; LK.Audio.playMusic = function () {}; LK.Audio.setListener = function () {};
  LK.Sprites.atlas = function () { return null; };           // el servidor no dibuja
  LK.Particles.update = function () {}; LK.Particles.clear = function () {};
  return LK;
}
module.exports = { createSandbox };
