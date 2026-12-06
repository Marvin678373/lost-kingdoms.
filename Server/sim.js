/* Simulación compartida (unión de módulos) */
/* engine.js — núcleo: utilidades, eventos, entrada y bucle principal.
   Todo el juego cuelga del espacio de nombres global LK (scripts clásicos,
   así el proyecto funciona abriendo index.html directamente, sin servidor). */
(function () {
  'use strict';
  const LK = (window.LK = window.LK || {});
  const PI2 = Math.PI * 2;
  LK.VERSION = '0.1.0';
  LK.errors = [];

  /* ------------------------------------------------------------------ utilidades */
  const colorCache = new Map();
  const U = (LK.U = {
    PI2,
    clamp: (v, a, b) => (v < a ? a : v > b ? b : v),
    lerp: (a, b, t) => a + (b - a) * t,
    rand: (a = 1, b) => (b === undefined ? Math.random() * a : a + Math.random() * (b - a)),
    randi: (a, b) => Math.floor(a + Math.random() * (b - a + 1)),
    pick: (arr, rnd) => arr[Math.floor((rnd ? rnd() : Math.random()) * arr.length)],
    dist: (ax, ay, bx, by) => Math.hypot(bx - ax, by - ay),
    angleDiff(a, b) {
      let d = (b - a) % PI2;
      if (d > Math.PI) d -= PI2; else if (d < -Math.PI) d += PI2;
      return d;
    },
    lerpAngle(a, b, t) { return a + U.angleDiff(a, b) * t; },
    damp(cur, target, rate, dt) { return target + (cur - target) * Math.exp(-rate * dt); },
    rng(seed) {
      let s = seed >>> 0;
      return function () {
        s = (s + 0x6D2B79F5) >>> 0;
        let t = s;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
    },
    hash(x, y, s = 0) {
      let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(s | 0, 1274126177)) | 0;
      h = Math.imul(h ^ (h >>> 13), 1274126177);
      return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
    },
    shuffle(a, rnd = Math.random) {
      for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
      return a;
    },
    fmtTime(s) { s = Math.max(0, Math.ceil(s)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); },
    /** 0=E 1=SE 2=S 3=SW 4=W 5=NW 6=N 7=NE (eje Y hacia abajo) */
    dirFromAngle(a) { return ((Math.round(a / (Math.PI / 4)) % 8) + 8) % 8; },
    easeOut: (t) => 1 - Math.pow(1 - t, 3),
    easeInOut: (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2),
    hexToRgb(hex) {
      if (hex[0] !== '#') return [128, 128, 128];
      let h = hex.slice(1);
      if (h.length === 3) h = h.split('').map((c) => c + c).join('');
      const n = parseInt(h, 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    },
    /** amt > 0 mezcla con blanco, amt < 0 con negro */
    shade(hex, amt) {
      const key = hex + amt;
      let r = colorCache.get(key);
      if (r) return r;
      const c = U.hexToRgb(hex);
      const t = amt < 0 ? 0 : 255, p = Math.abs(amt);
      const f = (v) => Math.round(v + (t - v) * p);
      r = 'rgb(' + f(c[0]) + ',' + f(c[1]) + ',' + f(c[2]) + ')';
      colorCache.set(key, r);
      return r;
    },
    rgba(hex, a) { const c = U.hexToRgb(hex); return 'rgba(' + c[0] + ',' + c[1] + ',' + c[2] + ',' + a + ')'; },
    mix(h1, h2, t) {
      const a = U.hexToRgb(h1), b = U.hexToRgb(h2);
      return 'rgb(' + Math.round(a[0] + (b[0] - a[0]) * t) + ',' + Math.round(a[1] + (b[1] - a[1]) * t) + ',' + Math.round(a[2] + (b[2] - a[2]) * t) + ')';
    },
    $: (sel, root) => (root || document).querySelector(sel),
    $$: (sel, root) => Array.from((root || document).querySelectorAll(sel)),
    el(tag, cls, html) { const e = document.createElement(tag); if (cls) e.className = cls; if (html !== undefined) e.innerHTML = html; return e; },
  });

  /* ------------------------------------------------------------------ eventos */
  LK.Events = {
    _h: {},
    on(ev, fn) { (this._h[ev] = this._h[ev] || []).push(fn); return () => this.off(ev, fn); },
    off(ev, fn) { const l = this._h[ev]; if (l) { const i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); } },
    emit(ev, ...a) { const l = this._h[ev]; if (l) for (const f of l.slice()) { try { f(...a); } catch (e) { LK.logError(e); } } },
  };
  LK.logError = function (e) {
    LK.errors.push(String(e && e.stack ? e.stack : e));
    if (LK.errors.length < 8) console.error(e);
  };

  /* ------------------------------------------------------------------ entrada */
  const KEYMAP = {
    left: ['KeyA', 'ArrowLeft'], right: ['KeyD', 'ArrowRight'], up: ['KeyW', 'ArrowUp'], down: ['KeyS', 'ArrowDown'],
    sprint: ['ShiftLeft', 'ShiftRight'], interact: ['KeyE'], primary: ['Space'], secondary: ['KeyQ'], context: ['KeyF'],
    pause: ['Escape', 'KeyP'],
  };
  const Input = (LK.Input = {
    keys: {}, down: {}, virtual: { mx: 0, my: 0, sprint: false, primary: false, secondary: false, interact: false, context: false },
    state: { mx: 0, my: 0, sprint: false, primary: false, secondary: false, interact: false, context: false,
      primaryP: false, secondaryP: false, interactP: false, contextP: false, pauseP: false },
    _prevHeld: {}, _vPrev: {}, _pausePressed: false, enabled: true, touchMode: false,
    init() {
      window.addEventListener('keydown', (e) => {
        if (e.target && /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
        if (!Input.keys[e.code]) Input.down[e.code] = true;
        Input.keys[e.code] = true;
        if (Input.enabled && (e.code === 'Space' || e.code.startsWith('Arrow') || e.code === 'Tab')) e.preventDefault();
        if (e.code === 'Escape' || e.code === 'KeyP') Input._pausePressed = true;
      });
      window.addEventListener('keyup', (e) => { Input.keys[e.code] = false; });
      window.addEventListener('blur', () => { Input.keys = {}; });
      window.addEventListener('touchstart', () => { Input.touchMode = true; }, { passive: true, once: true });
    },
    held(action) { const k = KEYMAP[action]; for (let i = 0; i < k.length; i++) if (this.keys[k[i]]) return true; return !!this.virtual[action]; },
    /** Se llama una vez por fotograma antes de actualizar la escena. */
    poll() {
      const s = this.state, v = this.virtual;
      if (performance.now() < (this.suppressUntil || 0)) { this.down = {}; this._pausePressed = false; }
      const kd = (n) => KEYMAP[n].some((c) => this.keys[c]);
      let mx = (kd('right') ? 1 : 0) - (kd('left') ? 1 : 0);
      let my = (kd('down') ? 1 : 0) - (kd('up') ? 1 : 0);
      const l = Math.hypot(mx, my);
      if (l > 1) { mx /= l; my /= l; } // diagonales normalizadas
      if (Math.hypot(v.mx, v.my) > 0.08) { mx = v.mx; my = v.my; } // joystick analógico (360°)
      s.mx = this.enabled ? mx : 0; s.my = this.enabled ? my : 0;
      const names = ['sprint', 'primary', 'secondary', 'interact', 'context'];
      for (const n of names) {
        const h = this.enabled && this.held(n);
        const keyDown = KEYMAP[n].some((c) => this.down[c]);
        const virtEdge = v[n] && !this._vPrev[n];
        s[n] = h;
        s[n + 'P'] = this.enabled && (keyDown || virtEdge);
        this._vPrev[n] = v[n];
      }
      s.pauseP = this._pausePressed || !!v.pausePressed;
      this._pausePressed = false; v.pausePressed = false;
      this.down = {};
    },
    clear() { this.keys = {}; this.down = {}; this.virtual.mx = this.virtual.my = 0; for (const k of ['sprint', 'primary', 'secondary', 'interact', 'context']) this.virtual[k] = false; },
  });

  /* ------------------------------------------------------------------ motor */
  const Engine = (LK.Engine = {
    canvas: null, ctx: null, w: 800, h: 600, dpr: 1, scene: null, time: 0, fps: 60, frame: 0,
    paused: false, last: 0, running: false, perf: { update: 0, render: 0 },
    init(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d', { alpha: false });
      Input.init();
      this.resize();
      window.addEventListener('resize', () => this.resize());
      window.addEventListener('orientationchange', () => setTimeout(() => this.resize(), 200));
      document.addEventListener('visibilitychange', () => { this.last = performance.now(); });
      this.running = true;
      this.last = performance.now();
      requestAnimationFrame((t) => this.loop(t));
    },
    resize() {
      const dprCap = LK.Save && LK.Save.data ? (LK.Save.data.options.quality === 'low' ? 1 : 2) : 2;
      this.dpr = Math.min(window.devicePixelRatio || 1, dprCap);
      this.w = window.innerWidth; this.h = window.innerHeight;
      this.canvas.width = Math.floor(this.w * this.dpr);
      this.canvas.height = Math.floor(this.h * this.dpr);
      this.canvas.style.width = this.w + 'px';
      this.canvas.style.height = this.h + 'px';
      if (this.scene && this.scene.resize) this.scene.resize(this.w, this.h);
      LK.Events.emit('resize', this.w, this.h);
    },
    setScene(s) {
      if (this.scene && this.scene.exit) { try { this.scene.exit(); } catch (e) { LK.logError(e); } }
      this.scene = s;
      this.paused = false;
      if (s && s.enter) { try { s.enter(); } catch (e) { LK.logError(e); } }
      if (s && s.resize) s.resize(this.w, this.h);
    },
    loop(t) {
      const raw = (t - this.last) / 1000;
      this.last = t;
      const dt = Math.min(0.05, Math.max(0.0001, raw || 0.016));
      this.time += dt; this.frame++;
      this.fps = this.fps * 0.95 + (1 / Math.max(raw, 0.001)) * 0.05;
      const sc = this.scene;
      if (sc) {
        Input.poll();
        const t0 = performance.now();
        if (!this.paused && sc.update) { try { sc.update(dt); } catch (e) { LK.logError(e); } }
        else if (this.paused && sc.pausedUpdate) { try { sc.pausedUpdate(dt); } catch (e) { LK.logError(e); } }
        const t1 = performance.now();
        this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
        if (sc.render) { try { sc.render(this.ctx, this.w, this.h, dt); } catch (e) { LK.logError(e); } }
        const t2 = performance.now();
        this.perf.update = this.perf.update * 0.9 + (t1 - t0) * 0.1;
        this.perf.render = this.perf.render * 0.9 + (t2 - t1) * 0.1;
      }
      requestAnimationFrame((tt) => this.loop(tt));
    },
  });
})();

;
/* collision.js — colisiones precisas (círculo contra rectángulo/círculo/segmento),
   línea de visión y rejilla de navegación con A* para la IA. */
(function () {
  'use strict';
  const LK = window.LK;

  /* Un colisionador es {t:0 rect | 1 círculo | 2 segmento grueso, solid, opaque, active}.
     Los actores son círculos. Se usa un hash espacial de celdas de 128 px. */
  class CollisionWorld {
    constructor(w, h, cell = 128) {
      this.w = w; this.h = h; this.cs = cell;
      this.cols = Math.ceil(w / cell); this.rows = Math.ceil(h / cell);
      this.grid = new Array(this.cols * this.rows);
      this.list = []; this.dyn = []; this.stamp = 1;
    }
    _bounds(c) {
      if (c.t === 0) return [c.x, c.y, c.x + c.w, c.y + c.h];
      if (c.t === 1) return [c.x - c.r, c.y - c.r, c.x + c.r, c.y + c.r];
      return [Math.min(c.x, c.x2) - c.hw, Math.min(c.y, c.y2) - c.hw, Math.max(c.x, c.x2) + c.hw, Math.max(c.y, c.y2) + c.hw];
    }
    add(c) {
      if (c.solid === undefined) c.solid = true;
      c.active = c.active !== false; c._q = 0;
      this.list.push(c);
      if (c.dynamic) { this.dyn.push(c); return c; }
      const b = this._bounds(c), cs = this.cs;
      const x0 = Math.max(0, Math.floor(b[0] / cs)), x1 = Math.min(this.cols - 1, Math.floor(b[2] / cs));
      const y0 = Math.max(0, Math.floor(b[1] / cs)), y1 = Math.min(this.rows - 1, Math.floor(b[3] / cs));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const i = y * this.cols + x;
        (this.grid[i] || (this.grid[i] = [])).push(c);
      }
      return c;
    }
    rect(x, y, w, h, o) { return this.add(Object.assign({ t: 0, x, y, w, h }, o)); }
    circle(x, y, r, o) { return this.add(Object.assign({ t: 1, x, y, r }, o)); }
    seg(x, y, x2, y2, hw, o) { return this.add(Object.assign({ t: 2, x, y, x2, y2, hw }, o)); }

    /** Itera los colisionadores únicos que tocan el área indicada. */
    each(minx, miny, maxx, maxy, fn) {
      const cs = this.cs, st = ++this.stamp;
      const x0 = Math.max(0, Math.floor(minx / cs)), x1 = Math.min(this.cols - 1, Math.floor(maxx / cs));
      const y0 = Math.max(0, Math.floor(miny / cs)), y1 = Math.min(this.rows - 1, Math.floor(maxy / cs));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const l = this.grid[y * this.cols + x];
        if (!l) continue;
        for (let i = 0; i < l.length; i++) {
          const c = l[i];
          if (c._q === st || !c.active) continue;
          c._q = st;
          if (fn(c) === true) return true;
        }
      }
      const d = this.dyn;
      for (let i = 0; i < d.length; i++) if (d[i].active && fn(d[i]) === true) return true;
      return false;
    }

    static push(c, x, y, r) {
      if (c.t === 0) {
        const cx = x < c.x ? c.x : x > c.x + c.w ? c.x + c.w : x;
        const cy = y < c.y ? c.y : y > c.y + c.h ? c.y + c.h : y;
        const dx = x - cx, dy = y - cy, d2 = dx * dx + dy * dy;
        if (d2 >= r * r) return null;
        if (d2 > 1e-6) { const d = Math.sqrt(d2), k = (r - d) / d; return [dx * k, dy * k]; }
        const l = x - c.x, rr = c.x + c.w - x, t = y - c.y, b = c.y + c.h - y, m = Math.min(l, rr, t, b);
        if (m === l) return [-(l + r), 0];
        if (m === rr) return [rr + r, 0];
        if (m === t) return [0, -(t + r)];
        return [0, b + r];
      }
      let px, py, rr;
      if (c.t === 1) { px = c.x; py = c.y; rr = r + c.r; }
      else {
        const vx = c.x2 - c.x, vy = c.y2 - c.y, L = vx * vx + vy * vy;
        let t = L > 0 ? ((x - c.x) * vx + (y - c.y) * vy) / L : 0;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        px = c.x + vx * t; py = c.y + vy * t; rr = r + c.hw;
      }
      const dx = x - px, dy = y - py, d2 = dx * dx + dy * dy;
      if (d2 >= rr * rr) return null;
      if (d2 < 1e-6) return [rr, 0];
      const d = Math.sqrt(d2), k = (rr - d) / d;
      return [dx * k, dy * k];
    }

    /** Expulsa al actor (círculo) de cualquier colisionador sólido. */
    resolve(a) {
      let hit = false;
      for (let it = 0; it < 3; it++) {
        let moved = false;
        this.each(a.x - a.r, a.y - a.r, a.x + a.r, a.y + a.r, (c) => {
          if (!c.solid) return false;
          if (c.ignore && c.ignore(a)) return false;
          const p = CollisionWorld.push(c, a.x, a.y, a.r);
          if (p) { a.x += p[0]; a.y += p[1]; moved = true; hit = true; }
          return false;
        });
        if (!moved) break;
      }
      if (a.x < a.r) { a.x = a.r; hit = true; } else if (a.x > this.w - a.r) { a.x = this.w - a.r; hit = true; }
      if (a.y < a.r) { a.y = a.r; hit = true; } else if (a.y > this.h - a.r) { a.y = this.h - a.r; hit = true; }
      return hit;
    }
    /** Mueve en subpasos para evitar atravesar obstáculos finos. */
    move(a, dx, dy) {
      const n = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 5));
      let hit = false;
      for (let i = 0; i < n; i++) {
        a.x += dx / n; a.y += dy / n;
        if (this.resolve(a)) hit = true;
      }
      return hit;
    }
    circleHits(x, y, r) {
      const o = { x, y, r };
      return this.each(x - r, y - r, x + r, y + r, (c) => c.solid && !c.nonav && CollisionWorld.push(c, x, y, r) !== null);
    }
    pointOpaque(x, y) {
      return this.each(x - 1, y - 1, x + 1, y + 1, (c) => {
        if (!c.opaque) return false;
        if (c.t === 0) return x >= c.x && x <= c.x + c.w && y >= c.y && y <= c.y + c.h;
        if (c.t === 1) return (x - c.x) ** 2 + (y - c.y) ** 2 <= c.r * c.r;
        return false;
      });
    }
    hasLOS(x1, y1, x2, y2) {
      const d = Math.hypot(x2 - x1, y2 - y1), n = Math.ceil(d / 14);
      for (let i = 1; i < n; i++) {
        const t = i / n;
        if (this.pointOpaque(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t)) return false;
      }
      return true;
    }
  }
  LK.CollisionWorld = CollisionWorld;

  /* ------------------------------------------------------------------ navegación (A*) */
  class Nav {
    constructor(world, cell = 24, radius = 15) {
      this.world = world; this.cs = cell; this.cols = Math.ceil(world.w / cell); this.rows = Math.ceil(world.h / cell);
      const n = this.cols * this.rows;
      this.blocked = new Uint8Array(n);
      for (let y = 0; y < this.rows; y++) for (let x = 0; x < this.cols; x++) {
        this.blocked[y * this.cols + x] = world.circleHits((x + 0.5) * cell, (y + 0.5) * cell, radius) ? 1 : 0;
      }
      this.g = new Float32Array(n); this.stamp = new Uint32Array(n); this.parent = new Int32Array(n);
      this.closed = new Uint32Array(n); this.cur = 0; this.heap = []; this.hf = new Float32Array(n);
    }
    idx(x, y) { return Math.floor(y / this.cs) * this.cols + Math.floor(x / this.cs); }
    free(cx, cy) { return cx >= 0 && cy >= 0 && cx < this.cols && cy < this.rows && !this.blocked[cy * this.cols + cx]; }
    nearestFree(x, y, maxR = 8) {
      let cx = Math.floor(x / this.cs), cy = Math.floor(y / this.cs);
      cx = Math.min(this.cols - 1, Math.max(0, cx)); cy = Math.min(this.rows - 1, Math.max(0, cy));
      if (this.free(cx, cy)) return [cx, cy];
      for (let r = 1; r <= maxR; r++) {
        let best = null, bd = 1e9;
        for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
          if (this.free(cx + dx, cy + dy)) { const d = dx * dx + dy * dy; if (d < bd) { bd = d; best = [cx + dx, cy + dy]; } }
        }
        if (best) return best;
      }
      return null;
    }
    /** ¿Hay paso libre en línea recta (según la rejilla)? */
    walkable(x1, y1, x2, y2) {
      const d = Math.hypot(x2 - x1, y2 - y1), n = Math.ceil(d / (this.cs * 0.5));
      for (let i = 0; i <= n; i++) {
        const t = n ? i / n : 0;
        const cx = Math.floor((x1 + (x2 - x1) * t) / this.cs), cy = Math.floor((y1 + (y2 - y1) * t) / this.cs);
        if (!this.free(cx, cy)) return false;
      }
      return true;
    }
    _push(i, f) {
      const h = this.heap, hf = this.hf; this._pf = this._pf || {};
      h.push(i); hf[i] = f; let k = h.length - 1;
      while (k > 0) { const p = (k - 1) >> 1; if (hf[h[p]] <= f) break; h[k] = h[p]; k = p; }
      h[k] = i;
    }
    _pop() {
      const h = this.heap, hf = this.hf, top = h[0], last = h.pop();
      if (h.length) {
        let k = 0; const n = h.length, f = hf[last];
        for (;;) {
          let c = 2 * k + 1; if (c >= n) break;
          if (c + 1 < n && hf[h[c + 1]] < hf[h[c]]) c++;
          if (hf[h[c]] >= f) break;
          h[k] = h[c]; k = c;
        }
        h[k] = last;
      }
      return top;
    }
    /** Devuelve una lista de puntos {x,y} del mundo (suavizada) o null. */
    findPath(sx, sy, tx, ty, maxNodes = 9000) {
      const s = this.nearestFree(sx, sy), t = this.nearestFree(tx, ty);
      if (!s || !t) return null;
      const cols = this.cols, cur = ++this.cur, si = s[1] * cols + s[0], ti = t[1] * cols + t[0];
      if (si === ti) return [{ x: tx, y: ty }];
      this.heap.length = 0;
      this.g[si] = 0; this.stamp[si] = cur; this.parent[si] = -1;
      this._push(si, 0);
      const SQ = Math.SQRT2; let found = false, visited = 0;
      while (this.heap.length && visited < maxNodes) {
        const i = this._pop();
        if (this.closed[i] === cur) continue;
        this.closed[i] = cur; visited++;
        if (i === ti) { found = true; break; }
        const cx = i % cols, cy = (i / cols) | 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          if (!dx && !dy) continue;
          const nx = cx + dx, ny = cy + dy;
          if (!this.free(nx, ny)) continue;
          if (dx && dy && (!this.free(cx + dx, cy) || !this.free(cx, cy + dy))) continue;
          const ni = ny * cols + nx;
          if (this.closed[ni] === cur) continue;
          const g = this.g[i] + (dx && dy ? SQ : 1);
          if (this.stamp[ni] !== cur || g < this.g[ni]) {
            this.stamp[ni] = cur; this.g[ni] = g; this.parent[ni] = i;
            const ex = Math.abs(tx / this.cs - nx), ey = Math.abs(ty / this.cs - ny);
            this._push(ni, g + (ex + ey) + (SQ - 2) * Math.min(ex, ey));
          }
        }
      }
      if (!found) return null;
      const pts = [];
      for (let i = ti; i !== -1; i = this.parent[i]) pts.push({ x: ((i % cols) + 0.5) * this.cs, y: (((i / cols) | 0) + 0.5) * this.cs });
      pts.reverse();
      // suavizado: salta a los puntos más lejanos con paso libre
      const out = []; let a = { x: sx, y: sy }, k = 0;
      while (k < pts.length) {
        let far = k;
        for (let j = pts.length - 1; j > k; j--) if (this.walkable(a.x, a.y, pts[j].x, pts[j].y)) { far = j; break; }
        out.push(pts[far]); a = pts[far]; k = far + 1;
      }
      out[out.length - 1] = { x: tx, y: ty };
      return out;
    }
    /** Punto libre aleatorio cerca de (x,y) */
    randomFree(x, y, rad) {
      for (let i = 0; i < 20; i++) {
        const a = Math.random() * Math.PI * 2, d = Math.sqrt(Math.random()) * rad;
        const px = x + Math.cos(a) * d, py = y + Math.sin(a) * d;
        if (px > 30 && py > 30 && px < this.world.w - 30 && py < this.world.h - 30 && this.free(Math.floor(px / this.cs), Math.floor(py / this.cs))) return { x: px, y: py };
      }
      return { x, y };
    }
  }
  LK.Nav = Nav;
})();

;
/* renderer.js — utilidades de dibujo, partículas, iluminación ambiental y viñetas. */
(function () {
  'use strict';
  const LK = window.LK, U = LK.U, PI2 = Math.PI * 2;

  /* ------------------------------------------------------------------ dibujo */
  const Draw = (LK.Draw = {
    /** esfera con sombreado de dibujo animado */
    ball(ctx, x, y, r, color, o) {
      o = o || {};
      ctx.save(); ctx.translate(x, y);
      if (o.sx || o.sy) ctx.scale(o.sx || 1, o.sy || 1);
      if (o.alpha !== undefined) ctx.globalAlpha *= o.alpha;
      const g = ctx.createRadialGradient(-r * 0.35, -r * 0.4, r * 0.08, 0, 0, r * 1.02);
      g.addColorStop(0, U.shade(color, 0.4)); g.addColorStop(0.5, color); g.addColorStop(1, U.shade(color, -0.32));
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, r, 0, PI2); ctx.fill();
      if (o.ol !== false && r > 1.6) { ctx.lineWidth = o.lw || Math.max(1, r * 0.15); ctx.strokeStyle = o.olc || U.shade(color, -0.58); ctx.stroke(); }
      ctx.restore();
    },
    ellipse(ctx, x, y, rx, ry, fill, stroke, lw) {
      ctx.beginPath(); ctx.ellipse(x, y, rx, ry, 0, 0, PI2);
      if (fill) { ctx.fillStyle = fill; ctx.fill(); }
      if (stroke) { ctx.lineWidth = lw || 1; ctx.strokeStyle = stroke; ctx.stroke(); }
    },
    rrect(ctx, x, y, w, h, r) {
      r = Math.min(r, w / 2, h / 2);
      ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
      ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
    },
    shadow(ctx, x, y, rx, ry, a) {
      ctx.save(); ctx.translate(x, y); ctx.scale(1, ry / rx);
      const g = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
      g.addColorStop(0, 'rgba(10,8,25,' + (a * 1.0) + ')'); g.addColorStop(0.7, 'rgba(10,8,25,' + (a * 0.55) + ')'); g.addColorStop(1, 'rgba(10,8,25,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, rx, 0, PI2); ctx.fill(); ctx.restore();
    },
    text(ctx, str, x, y, size, fill, stroke, align) {
      ctx.font = '800 ' + size + 'px Fredoka, Nunito, "Trebuchet MS", system-ui, sans-serif';
      ctx.textAlign = align || 'center'; ctx.textBaseline = 'middle';
      ctx.lineWidth = Math.max(2, size * 0.28); ctx.lineJoin = 'round'; ctx.strokeStyle = stroke || 'rgba(20,10,30,.85)';
      ctx.strokeText(str, x, y); ctx.fillStyle = fill || '#fff'; ctx.fillText(str, x, y);
    },
    glow(ctx, x, y, r, color, a) {
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, U.rgba(color, a)); g.addColorStop(1, U.rgba(color, 0));
      ctx.fillStyle = g; ctx.fillRect(x - r, y - r, r * 2, r * 2);
    },
    newCanvas(w, h) { const c = document.createElement('canvas'); c.width = Math.max(1, Math.ceil(w)); c.height = Math.max(1, Math.ceil(h)); return c; },
    _vig: {},
    vignette(ctx, w, h, rgb, strength) {
      const key = w + 'x' + h + rgb;
      let c = this._vig[key];
      if (!c) {
        c = Draw.newCanvas(w / 4, h / 4);
        const x = c.getContext('2d');
        const g = x.createRadialGradient(c.width / 2, c.height / 2, Math.min(c.width, c.height) * 0.3, c.width / 2, c.height / 2, Math.hypot(c.width, c.height) * 0.55);
        g.addColorStop(0, 'rgba(' + rgb + ',0)'); g.addColorStop(1, 'rgba(' + rgb + ',1)');
        x.fillStyle = g; x.fillRect(0, 0, c.width, c.height);
        this._vig = {}; this._vig[key] = c;
      }
      ctx.save(); ctx.globalAlpha = strength; ctx.drawImage(c, 0, 0, w, h); ctx.restore();
    },
  });

  /* ------------------------------------------------------------------ partículas */
  const Particles = (LK.Particles = {
    list: [], max: 900, quality: 1,
    clear() { this.list.length = 0; },
    add(p) {
      if (this.quality < 1 && Math.random() > this.quality) return;
      if (this.list.length >= this.max) this.list.shift();
      p.max = p.life; p.z = p.z || 0; p.vz = p.vz || 0; p.vx = p.vx || 0; p.vy = p.vy || 0; p.g = p.g || 0; p.drag = p.drag || 0;
      p.size = p.size || 2; p.rot = p.rot || 0; p.vr = p.vr || 0;
      this.list.push(p);
    },
    burst(x, y, n, o) {
      for (let i = 0; i < n; i++) {
        const a = Math.random() * PI2, s = U.rand(o.speed0 || 20, o.speed1 || 80);
        this.add({ kind: o.kind || 'dot', x: x + U.rand(-(o.spread || 0), o.spread || 0), y: y + U.rand(-(o.spread || 0), o.spread || 0), z: o.z || 0,
          vx: Math.cos(a) * s, vy: Math.sin(a) * s * (o.flat === undefined ? 0.7 : o.flat), vz: U.rand(o.vz0 || 20, o.vz1 || 70),
          g: o.g === undefined ? 220 : o.g, drag: o.drag || 1.2, life: U.rand(o.l0 || 0.4, o.l1 || 0.9), size: U.rand(o.s0 || 1.5, o.s1 || 3.5),
          color: Array.isArray(o.color) ? U.pick(o.color) : o.color || '#fff', vr: U.rand(-6, 6), additive: !!o.additive });
      }
    },
    dust(x, y, color) {
      this.add({ kind: 'dot', x: x + U.rand(-3, 3), y: y + 2, z: 1, vx: U.rand(-14, 14), vy: U.rand(-8, 4), vz: U.rand(8, 20), g: 30, drag: 3, life: U.rand(0.3, 0.5), size: U.rand(2, 3.6), color: color || 'rgba(214,190,140,0.6)', soft: true });
    },
    text(x, y, str, color, size) {
      this.add({ kind: 'text', x, y, z: 38, vz: 34, g: 0, drag: 0.6, life: 1.1, text: str, color: color || '#fff', size: size || 15 });
    },
    ring(x, y, r, color, life, o) {
      this.add({ kind: 'ring', x, y, life: life || 0.7, size: r, color, fill: o && o.fill, w: (o && o.w) || 3 });
    },
    update(dt) {
      const L = this.list;
      for (let i = L.length - 1; i >= 0; i--) {
        const p = L[i];
        p.life -= dt;
        if (p.life <= 0) { L[i] = L[L.length - 1]; L.pop(); continue; }
        const dr = Math.exp(-p.drag * dt);
        p.vx *= dr; p.vy *= dr; p.vz -= p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
        if (p.z < 0 && p.kind !== 'text') { p.z = 0; p.vz *= -0.3; p.vx *= 0.7; p.vy *= 0.7; }
        p.rot += p.vr * dt;
      }
    },
    draw(ctx, view) {
      const L = this.list;
      for (let i = 0; i < L.length; i++) {
        const p = L[i];
        if (p.x < view.x0 - 40 || p.x > view.x1 + 40 || p.y < view.y0 - 40 || p.y > view.y1 + 40) continue;
        const t = p.life / p.max, y = p.y - p.z * 0.75;
        if (p.kind === 'ring') {
          const k = 1 - t, r = p.size * U.easeOut(k);
          ctx.globalAlpha = t * 0.9; ctx.strokeStyle = p.color; ctx.lineWidth = p.w * t + 0.5;
          ctx.beginPath(); ctx.ellipse(p.x, p.y, r, r * 0.62, 0, 0, PI2); ctx.stroke();
          if (p.fill) { ctx.globalAlpha = t * 0.18; ctx.fillStyle = p.color; ctx.fill(); }
          ctx.globalAlpha = 1; continue;
        }
        if (p.kind === 'text') {
          ctx.globalAlpha = Math.min(1, t * 2.2); Draw.text(ctx, p.text, p.x, y, p.size, p.color); ctx.globalAlpha = 1; continue;
        }
        ctx.globalAlpha = Math.min(1, t * 1.8) * (p.soft ? 0.7 : 1);
        if (p.additive) ctx.globalCompositeOperation = 'lighter';
        ctx.fillStyle = p.color;
        if (p.kind === 'leaf') {
          ctx.save(); ctx.translate(p.x, y); ctx.rotate(p.rot); ctx.beginPath(); ctx.ellipse(0, 0, p.size * 1.6, p.size * 0.8, 0, 0, PI2); ctx.fill(); ctx.restore();
        } else if (p.kind === 'spark') {
          ctx.beginPath(); ctx.arc(p.x, y, p.size * (0.5 + t * 0.7), 0, PI2); ctx.fill();
        } else if (p.kind === 'star') {
          ctx.save(); ctx.translate(p.x, y); ctx.rotate(p.rot);
          ctx.fillRect(-p.size, -0.6, p.size * 2, 1.2); ctx.fillRect(-0.6, -p.size, 1.2, p.size * 2); ctx.restore();
        } else { ctx.beginPath(); ctx.arc(p.x, y, p.size * (p.soft ? 1.4 - t * 0.4 : 1), 0, PI2); ctx.fill(); }
        if (p.additive) ctx.globalCompositeOperation = 'source-over';
      }
      ctx.globalAlpha = 1;
    },
  });

  /* ------------------------------------------------------------------ iluminación */
  const Lighting = (LK.Lighting = {
    cv: null, cx: null, scale: 4,
    /** ambient: {r,g,b,a}; lights: [{x,y,r,color,a,flicker}] en coordenadas del mundo */
    render(ctx, cam, w, h, dpr, ambient, lights, t) {
      if (!ambient || ambient.a <= 0.01) return;
      const sc = this.scale, lw = Math.ceil(w / sc), lh = Math.ceil(h / sc);
      if (!this.cv || this.cv.width !== lw || this.cv.height !== lh) { this.cv = Draw.newCanvas(lw, lh); this.cx = this.cv.getContext('2d'); }
      const c = this.cx;
      c.globalCompositeOperation = 'source-over';
      c.clearRect(0, 0, lw, lh);
      c.fillStyle = 'rgba(' + ambient.r + ',' + ambient.g + ',' + ambient.b + ',' + ambient.a + ')';
      c.fillRect(0, 0, lw, lh);
      c.globalCompositeOperation = 'destination-out';
      const z = cam.zoom;
      const vis = [];
      for (let i = 0; i < lights.length; i++) {
        const l = lights[i];
        const s = cam.worldToScreen(l.x, l.y);
        const fl = l.flicker ? 1 + Math.sin(t * 9 + l.x) * 0.05 + Math.sin(t * 23 + l.y) * 0.03 : 1;
        const r = l.r * z * fl;
        if (s.x < -r || s.y < -r || s.x > w + r || s.y > h + r) continue;
        const g = c.createRadialGradient(s.x / sc, s.y / sc, r * 0.12 / sc, s.x / sc, s.y / sc, r / sc);
        const a = Math.min(1, (l.a === undefined ? 1 : l.a));
        g.addColorStop(0, 'rgba(0,0,0,' + a + ')'); g.addColorStop(0.55, 'rgba(0,0,0,' + a * 0.55 + ')'); g.addColorStop(1, 'rgba(0,0,0,0)');
        c.fillStyle = g; c.beginPath(); c.arc(s.x / sc, s.y / sc, r / sc, 0, PI2); c.fill();
        if (l.color) vis.push([s.x, s.y, r, l.color, (l.glow === undefined ? 0.2 : l.glow) * a]);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(this.cv, 0, 0, lw * sc, lh * sc);
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < vis.length; i++) {
        const v = vis[i], g = ctx.createRadialGradient(v[0], v[1], 0, v[0], v[1], v[2]);
        g.addColorStop(0, U.rgba(v[3], v[4])); g.addColorStop(1, U.rgba(v[3], 0));
        ctx.fillStyle = g; ctx.fillRect(v[0] - v[2], v[1] - v[2], v[2] * 2, v[2] * 2);
      }
      ctx.globalCompositeOperation = 'source-over';
    },
  });
})();

;
/* characters.js — personajes jugables, cazadores, NPC y cosméticos (datos).
   Todos los personajes son originales. Los modelos se generan por código
   (renderer.js) y pueden sustituirse por spritesheets en assets/characters/. */
(function () {
  'use strict';
  const LK = window.LK;

  const CLASSES = {
    explorer: { name: 'Explorador', icon: 'compass', desc: 'Veloz y observador. Ideal para abrir camino y escapar.' },
    medic: { name: 'Médico', icon: 'heart', desc: 'Cura a sus compañeros y mantiene al equipo en pie.' },
    engineer: { name: 'Ingeniero', icon: 'wrench', desc: 'Repara mecanismos más rápido y coloca trampas de miel.' },
    guard: { name: 'Protector', icon: 'shield', desc: 'Resistente. Se interpone y protege a los demás.' },
    tracker: { name: 'Rastreador', icon: 'eye', desc: 'Detecta al cazador y esquiva con saltos ágiles.' },
    specialist: { name: 'Especialista', icon: 'star', desc: 'Engaña al cazador con señuelos y camuflaje.' },
  };

  /* stats: speed (multiplicador de velocidad), stamina (resistencia), hp (vida), recovery (tiempo de recuperación, s) */
  const CHARS = [
    { id: 'bram', name: 'Bram', species: 'bear', cls: 'explorer', team: 'survivor', unlock: 0,
      stats: { speed: 1.05, stamina: 100, hp: 100, recovery: 1.0 }, abilities: ['burst', 'silent'],
      pal: { fur: '#a9693a', belly: '#ecd0a2', inner: '#d99b7c', accent: '#d9433a' }, kit: 'pack',
      bio: 'Un oso curioso con mapa y mochila. Siempre dispuesto a investigar lo que otros prefieren ignorar.' },
    { id: 'zumi', name: 'Zumi', species: 'bee', cls: 'medic', team: 'survivor', unlock: 0,
      stats: { speed: 1.0, stamina: 90, hp: 90, recovery: 0.8 }, abilities: ['heal', 'regen'],
      pal: { fur: '#f6c935', belly: '#fde58a', dark: '#3a2a1a', wing: '#d6efff', accent: '#ff7fa8' }, kit: 'cross',
      bio: 'Abeja sanadora de la colmena vieja. Su néctar cierra heridas y levanta ánimos.' },
    { id: 'tobi', name: 'Tobi', species: 'turtle', cls: 'engineer', team: 'survivor', unlock: 0,
      stats: { speed: 0.92, stamina: 110, hp: 115, recovery: 1.1 }, abilities: ['turbo', 'honeytrap'],
      pal: { fur: '#6cb65b', belly: '#eadca4', shell: '#8b6a3c', accent: '#f2a33b' }, kit: 'goggles',
      bio: 'Tortuga manitas con un cinturón lleno de herramientas. Si algo se rompe, él lo arregla.' },
    { id: 'rodolfo', name: 'Rodolfo', species: 'croc', cls: 'guard', team: 'survivor', unlock: 0,
      stats: { speed: 0.9, stamina: 105, hp: 135, recovery: 1.2 }, abilities: ['shield', 'taunt'],
      pal: { fur: '#4f9b57', belly: '#dbe6a6', accent: '#4a70d6' }, kit: 'pads',
      bio: 'Cocodrilo robusto de la guardia del río. Gruñón por fuera, leal por dentro.' },
    { id: 'trebol', name: 'Trébol', species: 'rabbit', cls: 'tracker', team: 'survivor', unlock: 0,
      stats: { speed: 1.1, stamina: 85, hp: 85, recovery: 0.95 }, abilities: ['leap', 'radar'],
      pal: { fur: '#e9e3d6', belly: '#fffaf0', inner: '#f5a8bb', accent: '#34a67a' }, kit: 'band',
      bio: 'Conejo rastreador de orejas enormes. Oye pasos que nadie más percibe.' },
    { id: 'pipo', name: 'Pipo', species: 'penguin', cls: 'specialist', team: 'survivor', unlock: 0,
      stats: { speed: 0.98, stamina: 100, hp: 95, recovery: 1.0 }, abilities: ['decoy', 'camo'],
      pal: { fur: '#2b3652', belly: '#f4f2ea', beak: '#f59a23', accent: '#3bb6d6' }, kit: 'cape',
      bio: 'Pingüino viajero y embaucador. Sabe desaparecer justo cuando más hace falta.' },
    { id: 'duna', name: 'Duna', species: 'fennec', cls: 'tracker', team: 'survivor', unlock: 400,
      stats: { speed: 1.13, stamina: 80, hp: 80, recovery: 0.9 }, abilities: ['leap', 'silent'],
      pal: { fur: '#e9c28b', belly: '#fff0d4', inner: '#f2a6a0', accent: '#8a4fd1' }, kit: 'band',
      bio: 'Fenec del desierto, rápido como un suspiro. Odia el frío y las preguntas.' },
    { id: 'rudo', name: 'Rudo', species: 'reindeer', cls: 'guard', team: 'survivor', unlock: 500,
      stats: { speed: 0.96, stamina: 110, hp: 125, recovery: 1.1 }, abilities: ['shield', 'burst'],
      pal: { fur: '#a97c54', belly: '#eadbbf', antler: '#6c4b2f', nose: '#d6382f', accent: '#2f8f5b' }, kit: 'pads',
      bio: 'Reno del valle nevado. Carga con lo que haga falta y no se queja (mucho).' },
    { id: 'queso', name: 'Queso', species: 'mouse', cls: 'specialist', team: 'survivor', unlock: 350,
      stats: { speed: 1.08, stamina: 95, hp: 80, recovery: 0.9 }, abilities: ['camo', 'decoy'],
      pal: { fur: '#bcc0cc', belly: '#eeeff4', inner: '#f4a7b9', accent: '#e8a838' }, kit: 'cape',
      bio: 'Ratón diminuto con ideas gigantes. Cabe en sitios donde nadie lo busca.' },
    /* cazador de prueba */
    { id: 'vigia', name: 'El Vigía Ámbar', species: 'watcher', cls: 'hunter', team: 'hunter', unlock: 0, scale: 1.3,
      stats: { speed: 1.24, stamina: 0, hp: 9999, recovery: 0.7 }, abilities: ['claw', 'pulse'],
      pal: { fur: '#43295e', belly: '#5d3a7e', dark: '#1d1030', amber: '#ffb21f', horn: '#e9d9bf' },
      bio: 'Un guardián roto que ronda los ecos de ámbar. Oye el trabajo de los mecanismos y huele el miedo.' },
  ];

  /* habitantes de la aldea (aventura) */
  const NPCS = [
    { id: 'mielina', name: 'Abuela Mielina', species: 'bear', pal: { fur: '#8d6a55', belly: '#e9d8c0', inner: '#d8a99a', accent: '#b95fa0' }, hat: 'none', kit: 'shawl' },
    { id: 'cascaron', name: 'Cascarón', species: 'turtle', pal: { fur: '#7bb35d', belly: '#ead9a2', shell: '#7a5a34', accent: '#c9502b' }, hat: 'cap', kit: 'goggles' },
    { id: 'chispa', name: 'Chispa', species: 'mouse', pal: { fur: '#c9a98a', belly: '#f3e6d3', inner: '#f4a7b9', accent: '#4aa3d8' }, hat: 'none', kit: 'cape' },
    { id: 'colmillo', name: 'Sargento Colmillo', species: 'croc', pal: { fur: '#5a8a4c', belly: '#d8dfa0', accent: '#b8412f' }, hat: 'none', kit: 'pads' },
    { id: 'lia', name: 'Lía', species: 'rabbit', pal: { fur: '#d9b9a0', belly: '#fff3e6', inner: '#f5a8bb', accent: '#e0a030' }, hat: 'straw', kit: 'band' },
    { id: 'pipa', name: 'Pipa', species: 'penguin', pal: { fur: '#35456b', belly: '#f4f2ea', beak: '#f59a23', accent: '#e9486a' }, hat: 'none', kit: 'cape' },
    { id: 'aurelio', name: 'Aurelio', species: 'reindeer', pal: { fur: '#9b8061', belly: '#e8dcc6', antler: '#5e432b', nose: '#d6382f', accent: '#3a6fbf' }, hat: 'none', kit: 'shawl' },
    { id: 'kasim', name: 'Kasim', species: 'fennec', pal: { fur: '#dcae72', belly: '#fff0d4', inner: '#f2a6a0', accent: '#6b4fd1' }, hat: 'straw', kit: 'shawl' },
    { id: 'osito1', name: 'Osezno', species: 'bear', pal: { fur: '#c08a52', belly: '#efd7ae', inner: '#dba08a', accent: '#3aa0d0' }, hat: 'none', kit: 'none', scale: 0.82 },
    { id: 'osita2', name: 'Vecina', species: 'bear', pal: { fur: '#6f4a35', belly: '#d9bf9b', inner: '#c98f7f', accent: '#e0b030' }, hat: 'party', kit: 'none' },
    { id: 'abeja1', name: 'Abeja obrera', species: 'bee', pal: { fur: '#f2c230', belly: '#fbe08a', dark: '#3a2a1a', wing: '#d6efff', accent: '#6bc2a0' }, hat: 'none', kit: 'none' },
  ];

  const COSMETICS = {
    hats: [
      { id: 'none', name: 'Sin sombrero', price: 0 },
      { id: 'straw', name: 'Sombrero de paja', price: 120 },
      { id: 'cap', name: 'Gorra aventurera', price: 150 },
      { id: 'party', name: 'Gorro de fiesta', price: 200 },
      { id: 'crown', name: 'Corona de miel', price: 650 },
    ],
    titles: [
      { id: 'novato', name: 'Recién llegado', price: 0 },
      { id: 'explorador', name: 'Explorador de la Aldea', price: 0, need: 'Completa el capítulo 1 de la aventura' },
      { id: 'superviviente', name: 'Superviviente', price: 100 },
      { id: 'sombra', name: 'Cazador de Sombras', price: 250 },
      { id: 'amigo', name: 'Amigo de la Miel', price: 300 },
      { id: 'leyenda', name: 'Leyenda del Reino', price: 900 },
    ],
    effects: [
      { id: 'none', name: 'Sin efecto', price: 0 },
      { id: 'sparkle', name: 'Estela de chispas', price: 350 },
      { id: 'leaves', name: 'Hojas al viento', price: 300 },
      { id: 'honey', name: 'Gotas de miel', price: 450 },
    ],
  };

  const Characters = (LK.Characters = {
    classes: CLASSES, list: CHARS, npcs: NPCS, cosmetics: COSMETICS,
    get(id) { return CHARS.find((c) => c.id === id) || NPCS.find((c) => c.id === id) || null; },
    survivors() { return CHARS.filter((c) => c.team === 'survivor'); },
    hunters() { return CHARS.filter((c) => c.team === 'hunter'); },
    classOf(ch) { return CLASSES[ch.cls] || { name: 'Cazador', icon: 'paw', desc: '' }; },
  });

  /* ------------------------------------------------------------------ progresión */
  LK.Prog = {
    xpFor(level) { return Math.round(90 * Math.pow(level, 1.4)); },
    /** devuelve {level, into, need} a partir de xp total */
    level(xp) {
      let l = 1, left = xp;
      while (left >= LK.Prog.xpFor(l) && l < 60) { left -= LK.Prog.xpFor(l); l++; }
      return { level: l, into: left, need: LK.Prog.xpFor(l) };
    },
  };

  /* nombres para jugadores controlados por IA */
  LK.BotNames = ['Pelusa', 'Nube', 'Tuerca', 'Copo', 'Bellota', 'Canela', 'Mora', 'Pícaro', 'Brisa', 'Trufa', 'Sombra', 'Rayo', 'Fresa', 'Moho', 'Zarza'];
})();

;
/* sprites.js — generador de sprites en 8 direcciones.
   Cada personaje es un pequeño modelo 3D de esferas que se proyecta con una cámara
   oblicua y se pinta por profundidad. Se pre-renderiza en un atlas por personaje:
     filas  = 8 direcciones (0=E 1=SE 2=S 3=SW 4=W 5=NW 6=N 7=NE)
     columnas = 10 fotogramas (0-1 reposo, 2-7 caminar, 8-9 acción)
   Si existe assets/characters/<id>.png con ese mismo formato, sustituye al generado. */
(function () {
  'use strict';
  const LK = window.LK, U = LK.U, Draw = LK.Draw, PI2 = Math.PI * 2;
  const TILT = (48 * Math.PI) / 180, COS = Math.cos(TILT), SIN = Math.sin(TILT);
  const S = 1.5; // píxeles de sprite por unidad de modelo
  const COLS = 10, ROWS = 8;

  const CFG = {
    bear: { torsoR: 8.6, headR: 9.7, torsoZ: 12, headZ: 25.5, headF: 1.5, legR: 4.3, armR: 3.5, armLat: 8.8, legLat: 4.8, armZ: 13.5, step: 5 },
    bee: { torsoR: 8.0, headR: 9.0, torsoZ: 12.5, headZ: 25, headF: 1.2, legR: 3.6, armR: 3.1, armLat: 8.2, legLat: 4.4, armZ: 13.5, step: 4.6 },
    turtle: { torsoR: 8.3, headR: 8.8, torsoZ: 11, headZ: 23.5, headF: 2.5, legR: 4.3, armR: 3.5, armLat: 8.8, legLat: 5, armZ: 12.5, step: 4.2 },
    croc: { torsoR: 9.0, headR: 9.2, torsoZ: 12.5, headZ: 25.5, headF: 1.5, legR: 4.6, armR: 3.7, armLat: 9.4, legLat: 5.2, armZ: 13.5, step: 5 },
    rabbit: { torsoR: 7.9, headR: 9.3, torsoZ: 11.5, headZ: 24.5, headF: 1.2, legR: 4.2, armR: 3.2, armLat: 8.0, legLat: 4.6, armZ: 12.5, step: 5.4 },
    penguin: { torsoR: 9.4, headR: 8.8, torsoZ: 12.5, headZ: 25.5, headF: 1.2, legR: 4.2, armR: 3.9, armLat: 9.8, legLat: 4.6, armZ: 13.5, step: 4.2 },
    fennec: { torsoR: 7.6, headR: 9.0, torsoZ: 11.5, headZ: 24.5, headF: 1.3, legR: 3.9, armR: 3.1, armLat: 7.8, legLat: 4.4, armZ: 12.5, step: 5.6 },
    reindeer: { torsoR: 8.9, headR: 9.2, torsoZ: 12.5, headZ: 25.5, headF: 1.5, legR: 4.3, armR: 3.5, armLat: 9.0, legLat: 5, armZ: 13.5, step: 5.2 },
    mouse: { torsoR: 7.4, headR: 8.8, torsoZ: 11, headZ: 23.5, headF: 1.3, legR: 3.7, armR: 2.9, armLat: 7.4, legLat: 4.2, armZ: 12, step: 5 },
    watcher: { torsoR: 9.6, headR: 8.6, torsoZ: 14, headZ: 27.5, headF: 3.5, legR: 5.2, armR: 4.2, armLat: 11, legLat: 5.4, armZ: 16, step: 5.6, hunch: 2.2 },
  };

  /* ------------------------------------------------------------------ construcción del modelo */
  function build(spec, ph) {
    const pal = spec.pal, sp = spec.species, sc = spec.scale || 1, cfg = CFG[sp];
    const a = ph.heading, fx = Math.cos(a), fy = Math.sin(a), lx = -fy, ly = fx;
    const parts = [];
    const P = (f, l, z, r, c, o) => {
      const p = { x: (fx * f + lx * l) * sc, y: (fy * f + ly * l) * sc, z: z * sc, r: r * sc, c };
      if (o) Object.assign(p, o);
      parts.push(p); return p;
    };
    const walk = ph.walk, s = walk ? Math.sin(ph.ph) : 0, c = walk ? Math.cos(ph.ph) : 0;
    const bob = walk ? Math.abs(s) * 1.2 : Math.sin(ph.t) * 0.45;
    const stepF = s * cfg.step, act = ph.act || 0;
    const lean = act * 2.6 + (cfg.hunch || 0);
    const tz = cfg.torsoZ + bob, hz = cfg.headZ + bob + (walk ? 0 : Math.sin(ph.t + 1) * 0.25), hf = cfg.headF + lean;
    const HR = cfg.headR;
    const H = (yaw, pitch, k) => { const cp = Math.cos(pitch); k = k === undefined ? 1 : k; return [hf + cp * Math.cos(yaw) * HR * k, cp * Math.sin(yaw) * HR * k, hz + Math.sin(pitch) * HR * k]; };
    const PH = (yaw, pitch, k, r, col, o) => { const q = H(yaw, pitch, k); return P(q[0], q[1], q[2], r, col, o); };
    const dark = (col, v) => U.shade(col, v === undefined ? -0.4 : v);
    const legCol = pal.legs || (sp === 'penguin' ? pal.beak : sp === 'watcher' ? pal.dark : pal.fur);

    // piernas
    P(stepF, -cfg.legLat, 3 + Math.max(0, c) * 2.4, cfg.legR, legCol, { sy: 0.82 });
    P(-stepF, cfg.legLat, 3 + Math.max(0, -c) * 2.4, cfg.legR, legCol, { sy: 0.82 });
    // cuerpo
    P(lean, 0, tz, cfg.torsoR, pal.fur, { sy: 1.04 });
    if (sp !== 'bee' && sp !== 'watcher') P(lean + cfg.torsoR * 0.52, 0, tz - 0.6, cfg.torsoR * (sp === 'penguin' ? 0.86 : 0.7), pal.belly);
    // brazos
    const armF = act > 0 ? U.lerp(-3, 11, act) : -stepF * 0.9;
    const armCol = sp === 'penguin' ? pal.fur : sp === 'watcher' ? pal.fur : pal.fur;
    if (sp === 'watcher') {
      for (const sg of [-1, 1]) {
        const sw = (sg > 0 ? -1 : 1) * stepF * 0.8, ex = act > 0 ? U.lerp(-1, 8, act) : sw * 0.5, hx = act > 0 ? U.lerp(1, 15, act) : sw;
        P(lean * 0.6, sg * cfg.armLat, cfg.armZ + bob, 4.4, pal.fur);
        P(ex + 1.5, sg * (cfg.armLat + 1.4), cfg.armZ - 5 + bob * 0.5 + (act > 0 ? 3 : 0), 3.8, pal.fur);
        P(hx + 3, sg * (cfg.armLat + 1.8), cfg.armZ - 10 + (act > 0 ? 6 : 0), 4.2, pal.belly);
        for (let k = -1; k <= 1; k++) P(hx + 7, sg * (cfg.armLat + 1.8) + k * 2, cfg.armZ - 10.5 + (act > 0 ? 6 : 0), 1.3, pal.horn);
      }
    } else {
      P(armF, -cfg.armLat, cfg.armZ + bob * 0.8, cfg.armR, armCol);
      P(-armF, cfg.armLat, cfg.armZ + bob * 0.8, cfg.armR, armCol);
    }
    // cabeza
    P(hf, 0, hz, HR, pal.fur);

    // ojos
    const eyes = (yaw, pitch, size, pup) => {
      for (const sg of [-1, 1]) {
        PH(sg * yaw, pitch, 0.93, size, '#ffffff');
        PH(sg * (yaw - 0.06), pitch, 1.07, pup, '#20140f', { ol: false });
        PH(sg * (yaw - 0.2), pitch + 0.28, 1.15, size * 0.24, '#ffffff', { ol: false });
      }
    };

    switch (sp) {
      case 'bear':
        for (const sg of [-1, 1]) { PH(sg * 1.1, 0.95, 1.0, 3.8, pal.fur); PH(sg * 1.1, 0.95, 1.12, 2.3, pal.inner, { ol: false }); }
        PH(0, -0.2, 0.98, 4.7, pal.belly); PH(0, -0.12, 1.43, 1.9, '#2a1a14');
        P(-9.8, 0, 9.5 + bob * 0.5, 3.3, pal.fur);
        eyes(0.5, 0.12, 2.5, 1.5); break;
      case 'turtle': {
        PH(0, -0.2, 0.96, 3.6, U.shade(pal.fur, 0.18)); PH(0, -0.1, 1.38, 1.1, '#2a3a1c');
        const sx = -2.8 + lean * 0.3, sz = tz + 3;
        P(sx, 0, sz, 10.8, pal.shell, { sy: 1.0 });
        const sh = U.shade(pal.shell, 0.28);
        const SP = [[0, 1.4, 0.98], [0.8, 0.7, 0.9], [-0.8, 0.7, 0.9], [2.4, 0.6, 0.9], [-2.4, 0.6, 0.9], [Math.PI, 0.55, 0.92]];
        for (const q of SP) { const cp = Math.cos(q[1]); P(sx + cp * Math.cos(q[0]) * 10.8 * q[2], cp * Math.sin(q[0]) * 10.8 * q[2], sz + Math.sin(q[1]) * 10.8 * q[2], 3.1, sh, { ol: false }); }
        P(-12, 0, 6.5, 2.6, pal.fur);
        eyes(0.48, 0.1, 2.5, 1.5); break;
      }
      case 'rabbit':
        for (const sg of [-1, 1]) {
          const b = H(sg * 0.5, 1.15, 0.95);
          for (let i = 0; i < 3; i++) {
            P(b[0] - i * 0.6, b[1] + sg * i * 1.1, b[2] + i * 5.4, [3.5, 3.9, 3.3][i], pal.fur);
          }
          for (let i = 0; i < 3; i++) P(b[0] + 0.9 - i * 0.6, b[1] + sg * i * 1.1, b[2] + 0.4 + i * 5.4, [2, 2.2, 1.8][i], pal.inner, { ol: false });
        }
        PH(0, -0.2, 0.98, 3.7, pal.belly); PH(0, -0.12, 1.38, 1.4, '#e58aa3');
        P(-9.6, 0, 9, 3.8, '#ffffff'); eyes(0.5, 0.12, 2.5, 1.5); break;
      case 'penguin':
        PH(0, -0.12, 1.0, 3.0, pal.beak); PH(0, -0.2, 1.34, 2.3, pal.beak);
        PH(0, 0.0, 0.78, 6.4, pal.belly, { ol: false });
        P(-8.5, 0, 8, 3.3, pal.fur);
        eyes(0.45, 0.14, 2.4, 1.5); break;
      case 'reindeer':
        for (const sg of [-1, 1]) {
          PH(sg * 1.35, 0.15, 1.0, 3.3, pal.fur); PH(sg * 1.35, 0.15, 1.1, 1.9, pal.belly, { ol: false });
          const b = H(sg * 0.7, 1.05, 0.98);
          for (let i = 0; i < 4; i++) P(b[0] - i * 0.6, b[1] + sg * i * 1.9, b[2] + i * 4.6, 1.9 - i * 0.2, pal.antler);
          P(b[0] + 3.4, b[1] + sg * 4.6, b[2] + 9.2, 1.5, pal.antler); P(b[0] + 1.2, b[1] + sg * 7.6, b[2] + 15, 1.3, pal.antler);
        }
        PH(0, -0.2, 0.98, 4.5, pal.belly); PH(0, -0.12, 1.44, 2.3, pal.nose);
        P(-9, 0, 9.5, 2.6, '#ffffff'); eyes(0.5, 0.14, 2.5, 1.5); break;
      case 'fennec':
        for (const sg of [-1, 1]) {
          const b = H(sg * 0.95, 0.95, 0.95);
          for (let i = 0; i < 3; i++) P(b[0] - i * 0.9, b[1] + sg * i * 2.1, b[2] + i * 5.6, [3.6, 4.4, 3.4][i], pal.fur);
          for (let i = 0; i < 3; i++) P(b[0] + 1 - i * 0.9, b[1] + sg * i * 2.1, b[2] + 0.5 + i * 5.6, [2.0, 2.6, 1.8][i], pal.inner, { ol: false });
        }
        PH(0, -0.2, 0.98, 3.7, pal.belly); PH(0, -0.12, 1.36, 1.5, '#2a1a14');
        P(-9.8, 0, 9, 4.3, pal.fur); P(-13.5, 0, 8, 3.4, pal.belly);
        eyes(0.5, 0.12, 2.6, 1.5); break;
      case 'croc': {
        for (let i = 0; i < 3; i++) {
          P(hf + HR * 0.85 + i * 3.8, 0, hz - 3.2 - i * 0.2, [4.8, 4.3, 3.8][i], pal.fur);
          P(hf + HR * 0.85 + i * 3.8, 0, hz - 5.6 - i * 0.2, [3.9, 3.6, 3.2][i], pal.belly);
        }
        for (const sg of [-1, 1]) {
          for (let i = 0; i < 3; i++) P(hf + HR * 0.95 + i * 3.4, sg * (3.6 - i * 0.4), hz - 4.4, 0.9, '#ffffff', { ol: false });
          PH(sg * 0.5, 0.92, 0.95, 3.1, pal.fur);
          PH(sg * 0.5, 0.95, 1.12, 2.2, '#f2e9a0'); PH(sg * 0.46, 0.95, 1.22, 1.3, '#20140f', { ol: false });
        }
        const dk = U.shade(pal.fur, -0.3);
        for (let i = 0; i < 4; i++) P(-1.5 - i * 2.8 + lean, 0, tz + 7.4 - i * 1.9, 2.3, dk);
        P(-9.5, 0, 8.4, 4.3, pal.fur); P(-14.5, 0, 6.8, 3.4, pal.fur); P(-19, 0, 5.8, 2.6, pal.fur);
        break;
      }
      case 'mouse':
        for (const sg of [-1, 1]) { PH(sg * 1.0, 0.7, 1.0, 6.0, pal.fur); PH(sg * 1.0, 0.7, 1.1, 4.2, pal.inner, { ol: false }); }
        PH(0, -0.15, 0.98, 3.3, pal.belly); PH(0, -0.1, 1.36, 1.5, '#e58aa3');
        for (let i = 0; i < 6; i++) P(-8.5 - i * 2.3, Math.sin(i * 0.9 + ph.t * 0.6 + (walk ? ph.ph : 0)) * 1.8, 4.4 + i * 0.5, 1.3, pal.inner);
        eyes(0.5, 0.12, 2.5, 1.5); break;
      case 'bee':
        P(-8.6, 0, 9.5, 2.4, pal.dark);
        P(lean, 0, tz, cfg.torsoR, pal.fur, { sy: 1.04 });
        parts.push({ kind: 'arc', x: fx * lean * sc, y: fy * lean * sc, z: (tz - 2.6) * sc, r: (cfg.torsoR - 0.2) * sc, c: pal.dark, w: 2.8 * sc });
        parts.push({ kind: 'arc', x: fx * lean * sc, y: fy * lean * sc, z: (tz + 2.6) * sc, r: (cfg.torsoR - 0.5) * sc, c: pal.dark, w: 2.6 * sc });
        for (const sg of [-1, 1]) {
          P(-4.5, sg * 8.5, 22 + bob + Math.sin(ph.t * 7) * 0.8, 6, pal.wing, { alpha: 0.72, ol: false, sx: 0.8 });
          P(-7.5, sg * 6, 18 + bob, 4.2, pal.wing, { alpha: 0.65, ol: false });
          const b = H(sg * 0.3, 1.3, 0.97);
          parts.push({ kind: 'line', x: b[0] * 0, y: 0, z: 0, p1: [b[0], b[1], b[2]], p2: [b[0] + 2.5, b[1] + sg * 4.5, b[2] + 9], w: 1.1, c: pal.dark, sc, fx, fy, lx, ly });
          P(b[0] + 2.5, b[1] + sg * 4.5, b[2] + 9, 1.7, pal.dark);
        }
        eyes(0.52, 0.1, 2.8, 1.9); break;
      case 'watcher': {
        // cuernos y cristales de ámbar
        for (const sg of [-1, 1]) {
          const b = H(sg * 0.75, 1.0, 0.98);
          for (let i = 0; i < 4; i++) P(b[0] + i * 1.3, b[1] + sg * (i * 1.8 + (i > 1 ? 1.5 : 0)), b[2] + i * 3.9, 2.9 - i * 0.5, pal.horn);
        }
        for (let i = 0; i < 4; i++) P(-3 - i * 1.9 + lean, i % 2 ? 2 : -2, tz + 7.5 + i * 3.4 - i * 0.6, 3.2 - i * 0.45, pal.amber, { glow: pal.amber });
        for (let i = 0; i < 3; i++) P(-9.5 - i * 4, 0, 8 - i * 0.8, 3.4 - i * 0.7, pal.amber, { glow: pal.amber });
        for (let i = 0; i < 3; i++) P(lean + cfg.torsoR * 0.85, (i - 1) * 3.4, tz + 1 - Math.abs(i - 1) * 1.2, 1.4, pal.amber, { glow: pal.amber, ol: false });
        PH(0, -0.25, 0.98, 4.4, pal.dark); PH(0, -0.35, 1.2, 2.2, pal.belly, { ol: false });
        for (const sg of [-1, 1]) { PH(sg * 0.46, 0.12, 0.98, 2.6, pal.amber, { glow: pal.amber, ol: false }); PH(sg * 0.42, 0.12, 1.1, 1.1, '#fff4c8', { ol: false }); }
        break;
      }
    }

    // pañuelo / accesorio de rol
    if (pal.accent && sp !== 'watcher' && spec.kit !== 'none') {
      if (spec.kit === 'shawl') parts.push({ kind: 'disc', x: fx * lean * sc, y: fy * lean * sc, z: (tz + 6.6) * sc, r: (cfg.torsoR + 2) * sc, c: pal.accent, w: 2 });
      else {
        parts.push({ kind: 'disc', x: fx * lean * sc, y: fy * lean * sc, z: (tz + 6) * sc, r: (cfg.torsoR - 0.8) * sc, c: pal.accent, w: 2 });
        P(lean + 5.2, 3.6, tz + 4.6, 2.5, pal.accent);
      }
    }
    switch (spec.kit) {
      case 'pack': P(-9, 0, tz + 1.5, 5.2, '#8a5a2b'); P(-10, 0, tz + 5.6, 3, '#a87a43'); break;
      case 'cross': parts.push({ kind: 'decal', type: 'cross', x: (fx * (lean + cfg.torsoR * 0.88)) * sc, y: (fy * (lean + cfg.torsoR * 0.88)) * sc, z: (tz - 0.5) * sc, r: 3.6 * sc, fx, fy }); break;
      case 'goggles':
        for (const sg of [-1, 1]) PH(sg * 0.38, 0.62, 1.0, 3.1, '#bfe9ff');
        parts.push({ kind: 'arc', x: fx * hf * sc, y: fy * hf * sc, z: (hz + 3.8) * sc, r: HR * 0.97 * sc, c: '#3a3a44', w: 1.8 * sc }); break;
      case 'pads': for (const sg of [-1, 1]) P(lean * 0.5, sg * (cfg.armLat + 0.5), cfg.armZ + 4.5 + bob, 4.3, '#8f98a8'); break;
      case 'band': parts.push({ kind: 'arc', x: fx * hf * sc, y: fy * hf * sc, z: (hz + 3.4) * sc, r: HR * 0.99 * sc, c: pal.accent, w: 2.4 * sc }); P(hf - HR * 0.95, 0, hz + 3.4, 2.1, pal.accent); break;
      case 'cape': P(-7.8, 0, tz + 3, 6.4, pal.accent); P(-8.4, 0, tz - 2.5, 5.2, U.shade(pal.accent, -0.2)); break;
    }

    // sombrero
    const hat = spec.hat;
    if (hat && hat !== 'none') {
      const ht = hz + HR * 0.82;
      const D = (z, r, col, w) => parts.push({ kind: 'disc', x: fx * hf * sc, y: fy * hf * sc, z: z * sc, r: r * sc, c: col, w: w || 2 });
      if (hat === 'straw') { D(ht - 1.6, 14, '#e8c86e'); P(hf, 0, ht + 2.2, 7.2, '#ecd283'); parts.push({ kind: 'arc', x: fx * hf * sc, y: fy * hf * sc, z: (ht + 1) * sc, r: 7.6 * sc, c: '#c0392b', w: 2 * sc }); }
      else if (hat === 'cap') { P(hf, 0, ht - 0.6, HR * 1.03, '#d8453b', { sy: 1.0 }); P(hf + HR * 0.55, 0, ht - 1.6, 5, '#b8352c', { sy: 0.5 }); P(hf, 0, ht + HR * 0.9, 1.6, '#f1d27a'); }
      else if (hat === 'party') { for (let i = 0; i < 5; i++) P(hf, 0, ht + i * 3.8, 6.4 - i * 1.2, i % 2 ? '#ffd23f' : '#ee5fa7'); P(hf, 0, ht + 19.5, 1.8, '#ffffff'); }
      else if (hat === 'crown') {
        D(ht - 0.8, 8.6, '#f4c430', 3);
        for (let i = 0; i < 5; i++) { const an = (i / 5) * PI2 + a; P(hf + Math.cos(an - a) * 7.4, Math.sin(an - a) * 7.4, ht + 3.2, 2.2, '#f9d65a'); }
        P(hf, 0, ht + 2, 2, '#e0384e');
      }
    }
    return parts;
  }

  /* ------------------------------------------------------------------ pintado de un fotograma */
  function paint(ctx, parts, cx, cy) {
    for (const p of parts) {
      if (p.kind === 'line') { p.depth = (p.p1[1] * 0) + 99 * 0; }
      p.d = p.kind === 'line' ? 5 : p.y * SIN + p.z * COS;
    }
    // el modelo está en coordenadas del mundo (x,y,z); orden por profundidad
    parts.sort((a, b) => a.d - b.d);
    for (const p of parts) {
      const sx = cx + p.x * S, sy = cy + (p.y * COS - p.z * SIN) * S;
      if (p.glow) { const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, p.r * S * 2.6); g.addColorStop(0, U.rgba(p.glow, 0.5)); g.addColorStop(1, U.rgba(p.glow, 0)); ctx.fillStyle = g; ctx.fillRect(sx - p.r * S * 3, sy - p.r * S * 3, p.r * S * 6, p.r * S * 6); }
      switch (p.kind) {
        case 'disc': {
          const rx = p.r * S, ry = p.r * S * COS;
          ctx.save(); ctx.translate(sx, sy);
          const g = ctx.createLinearGradient(0, -ry, 0, ry); g.addColorStop(0, U.shade(p.c, 0.25)); g.addColorStop(1, U.shade(p.c, -0.2));
          ctx.fillStyle = g; ctx.beginPath(); ctx.ellipse(0, 0, rx, ry, 0, 0, PI2); ctx.fill();
          ctx.lineWidth = 1.3; ctx.strokeStyle = U.shade(p.c, -0.55); ctx.stroke(); ctx.restore(); break;
        }
        case 'arc': {
          ctx.save(); ctx.translate(sx, sy); ctx.lineCap = 'round';
          ctx.strokeStyle = p.c; ctx.lineWidth = p.w * S; ctx.beginPath(); ctx.ellipse(0, 0, p.r * S, p.r * S * COS, 0, 0.12, Math.PI - 0.12); ctx.stroke();
          ctx.restore(); break;
        }
        case 'line': {
          const f = (q) => [cx + ((p.fx * q[0] + p.lx * q[1]) * p.sc) * S, cy + (((p.fy * q[0] + p.ly * q[1]) * p.sc) * COS - q[2] * p.sc * SIN) * S];
          const a1 = f(p.p1), a2 = f(p.p2);
          ctx.strokeStyle = p.c; ctx.lineWidth = p.w * S; ctx.lineCap = 'round'; ctx.beginPath(); ctx.moveTo(a1[0], a1[1]); ctx.lineTo(a2[0], a2[1]); ctx.stroke(); break;
        }
        case 'decal': {
          const vis = p.fy * SIN; // la cara frontal mira a cámara si fy>0
          if (vis < 0.2) break;
          ctx.save(); ctx.translate(sx, sy); ctx.scale(Math.max(0.35, Math.abs(p.fx) < 0.5 ? 1 : 0.55), 1);
          const r = p.r * S; ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(0, 0, r, 0, PI2); ctx.fill(); ctx.strokeStyle = '#7a8a9a'; ctx.lineWidth = 1; ctx.stroke();
          ctx.fillStyle = '#e0384e'; ctx.fillRect(-r * 0.62, -r * 0.2, r * 1.24, r * 0.4); ctx.fillRect(-r * 0.2, -r * 0.62, r * 0.4, r * 1.24); ctx.restore(); break;
        }
        default: Draw.ball(ctx, sx, sy, p.r * S, p.c, { sx: p.sx, sy: p.sy, alpha: p.alpha, ol: p.ol });
      }
    }
  }

  /* ------------------------------------------------------------------ atlas */
  const atlases = {};
  const Sprites = (LK.Sprites = {
    COLS, ROWS,
    key(spec) { return (spec.id || spec.species) + '|' + (spec.hat || 'none'); },
    /** spec = {id, species, pal, kit, hat, scale} */
    atlas(spec) {
      const k = this.key(spec);
      let at = atlases[k];
      if (at) return at;
      const big = (spec.scale || 1) > 1.05;
      const cell = big ? 128 : 96, ay = big ? 100 : 74;
      const cv = Draw.newCanvas(cell * COLS, cell * ROWS), ctx = cv.getContext('2d');
      for (let d = 0; d < ROWS; d++) {
        const heading = d * Math.PI / 4;
        for (let f = 0; f < COLS; f++) {
          const ph = { heading, walk: f >= 2 && f <= 7, ph: ((f - 2) / 6) * PI2, t: f * 2.2, act: f === 8 ? -0.001 : f === 9 ? 1 : 0 };
          if (f === 8) { ph.act = 0.35; }
          paint(ctx, build(spec, ph), f * cell + cell / 2, d * cell + ay);
        }
      }
      at = atlases[k] = { canvas: cv, cell, ax: cell / 2, ay, wcell: big ? 96 : 72, custom: false, id: spec.id };
      this.tryCustom(spec, at);
      return at;
    },
    /** busca assets/characters/<id>.png (10 columnas × 8 filas) para sustituir al sprite generado */
    tryCustom(spec, at) {
      if (!spec.id || location.protocol === 'about:') return;
      const img = new Image();
      img.onload = () => { if (img.width >= COLS * 16 && img.height >= ROWS * 16) { at.canvas = img; at.cell = img.width / COLS; at.ax = at.cell / 2; at.ay = at.cell * 0.77; at.custom = true; } };
      img.onerror = () => {};
      img.src = 'assets/characters/' + spec.id + '.png';
    },
    /** frame: 0-1 reposo, 2-7 caminar, 8-9 acción */
    draw(ctx, at, x, y, dir, frame, o) {
      o = o || {};
      const sc = (at.wcell / at.cell) * (o.scale || 1), c = at.cell;
      if (o.alpha !== undefined) ctx.globalAlpha = o.alpha;
      ctx.drawImage(at.canvas, frame * c, dir * c, c, c, x - at.ax * sc, y - at.ay * sc, c * sc, c * sc);
      if (o.alpha !== undefined) ctx.globalAlpha = 1;
    },
    frameFor(a) {
      if (a.actFrame !== undefined && a.actFrame >= 0) return 8 + a.actFrame;
      if (a.moving) return 2 + (Math.floor(a.animT) % 6 + 6) % 6;
      return Math.floor(a.animT * 0.5) % 2;
    },
    /** pre-genera en trozos para evitar tirones durante la partida */
    warm(specs) { for (const s of specs) this.atlas(s); },
  });
})();

;
/* props.js — escenografía pre-renderizada (árboles, casas, rocas, objetos...).
   Cada sprite se dibuja una vez a doble resolución y se ordena por Y en el mundo.
   Origen de dibujo = punto de apoyo en el suelo; y negativa = hacia arriba. */
(function () {
  'use strict';
  const LK = window.LK, U = LK.U, Draw = LK.Draw, PI2 = Math.PI * 2;
  const PS = 2;
  const cache = {};

  function mk(w, h, ax, ay, fn) {
    const c = Draw.newCanvas(w * PS, h * PS), x = c.getContext('2d');
    x.scale(PS, PS); x.translate(ax, ay);
    fn(x);
    return { c, ax, ay, w, h };
  }
  const B = (x, px, py, r, col, o) => Draw.ball(x, px, py, r, col, o);
  const shadow = (x, rx, ry, a, ox) => Draw.shadow(x, ox || 0, 0, rx, ry, a === undefined ? 0.32 : a);

  function tree(v, kind) {
    const rnd = U.rng(v * 77 + kind.length);
    if (kind === 'oak') return mk(120, 140, 60, 118, (x) => {
      shadow(x, 38, 12, 0.34, 8);
      x.fillStyle = '#6b4526'; Draw.rrect(x, -6, -36, 12, 38, 4); x.fill(); x.fillStyle = '#4f3219'; x.fillRect(1, -34, 5, 34);
      const g = ['#5fae45', '#6bbc4c', '#58a43f', '#74c455'];
      const sp = [[0, -66, 30], [-24, -52, 23], [24, -52, 23], [-12, -84, 22], [14, -80, 23], [0, -52, 26]];
      for (const s of sp) B(x, s[0] + (rnd() - 0.5) * 5, s[1] + (rnd() - 0.5) * 4, s[2], g[Math.floor(rnd() * 4)], { olc: '#2d5a22' });
      for (let i = 0; i < 6; i++) B(x, -30 + rnd() * 60, -90 + rnd() * 50, 4 + rnd() * 3, '#8bd466', { ol: false, alpha: 0.7 });
    });
    if (kind === 'pine') return mk(100, 150, 50, 128, (x) => {
      shadow(x, 30, 10, 0.34, 6);
      x.fillStyle = '#5a3a20'; x.fillRect(-4, -26, 8, 28);
      const cols = ['#2f7a4a', '#37895a', '#2a6f43', '#3f9663'];
      for (let i = 0; i < 4; i++) {
        const y = -22 - i * 24, w = 40 - i * 8;
        const gr = x.createLinearGradient(-w, y - 30, w, y); gr.addColorStop(0, U.shade(cols[i], 0.2)); gr.addColorStop(1, U.shade(cols[i], -0.25));
        x.fillStyle = gr; x.strokeStyle = '#1d4d31'; x.lineWidth = 1.6; x.beginPath(); x.moveTo(0, y - 38); x.quadraticCurveTo(w * 0.5, y - 14, w, y); x.quadraticCurveTo(0, y + 7, -w, y); x.quadraticCurveTo(-w * 0.5, y - 14, 0, y - 38); x.closePath(); x.fill(); x.stroke();
      }
    });
    if (kind === 'birch') return mk(100, 130, 50, 110, (x) => {
      shadow(x, 28, 10, 0.3, 6);
      x.fillStyle = '#efe9dc'; Draw.rrect(x, -4.5, -48, 9, 50, 3); x.fill();
      x.fillStyle = '#3a342c'; for (let i = 0; i < 6; i++) x.fillRect(-4.5, -44 + i * 8, 4 + rnd() * 4, 2);
      const g = ['#9fcf4e', '#8cc443', '#aadb5a'];
      for (const s of [[0, -68, 24], [-18, -56, 18], [18, -58, 18], [0, -84, 18]]) B(x, s[0], s[1], s[2], g[Math.floor(rnd() * 3)], { olc: '#4d7f23' });
    });
    if (kind === 'dead') return mk(90, 120, 45, 100, (x) => {
      shadow(x, 22, 8, 0.28, 4);
      x.strokeStyle = '#4a3a30'; x.lineCap = 'round'; x.lineWidth = 8; x.beginPath(); x.moveTo(0, 0); x.lineTo(0, -60); x.stroke();
      x.lineWidth = 4; for (const b of [[-26, -66, -52], [24, -72, -56], [-14, -90, -78], [10, -92, -74]]) { x.beginPath(); x.moveTo(0, b[2]); x.lineTo(b[0], b[1]); x.stroke(); }
    });
  }
  function bush(v, berries) {
    const rnd = U.rng(v * 31 + 5);
    return mk(80, 64, 40, 50, (x) => {
      shadow(x, 28, 9, 0.3, 3);
      const g = ['#4f9d3c', '#5cae45', '#468f36'];
      for (const s of [[-14, -14, 15], [14, -14, 15], [0, -22, 17], [0, -8, 15]]) B(x, s[0], s[1], s[2], g[Math.floor(rnd() * 3)], { olc: '#2a5a20' });
      if (berries) for (let i = 0; i < 9; i++) B(x, -22 + rnd() * 44, -30 + rnd() * 28, 2.4, berries, { ol: false });
    });
  }
  function rock(v, size) {
    const rnd = U.rng(v * 13 + 9);
    const w = 40 * size, h = 34 * size;
    return mk(w * 2 + 20, h * 2 + 20, w + 10, h + 8, (x) => {
      shadow(x, w * 0.95, h * 0.32, 0.34, 3);
      const n = 9, pts = [];
      for (let i = 0; i < n; i++) { const a = (i / n) * PI2; pts.push([Math.cos(a) * w * (0.8 + rnd() * 0.2), -h * 0.55 + Math.sin(a) * h * 0.62 * (0.85 + rnd() * 0.15)]); }
      const g = x.createLinearGradient(-w, -h * 1.2, w * 0.6, 0); g.addColorStop(0, '#c4c7cf'); g.addColorStop(0.5, '#9ba0ab'); g.addColorStop(1, '#6c717e');
      x.fillStyle = g; x.strokeStyle = '#3f434d'; x.lineWidth = 2; x.beginPath();
      pts.forEach((p, i) => (i ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1]))); x.closePath(); x.fill(); x.stroke();
      x.fillStyle = 'rgba(255,255,255,.28)'; x.beginPath(); x.ellipse(-w * 0.28, -h * 0.85, w * 0.34, h * 0.16, -0.4, 0, PI2); x.fill();
      x.fillStyle = 'rgba(70,130,60,.7)'; x.beginPath(); x.ellipse(w * 0.2, -h * 0.05, w * 0.3, h * 0.08, 0, 0, PI2); x.fill();
    });
  }

  function house(spec) {
    const W = spec.w || 168, WH = spec.wh || 56, RH = spec.rh || 72;
    const cw = W + 70, ch = WH + RH + 50;
    return mk(cw, ch, cw / 2, ch - 24, (x) => {
      shadow(x, W * 0.62, 22, 0.34, 10);
      // muro
      const wall = spec.wall || '#d9b58a';
      const gw = x.createLinearGradient(0, -WH, 0, 0); gw.addColorStop(0, U.shade(wall, 0.12)); gw.addColorStop(1, U.shade(wall, -0.18));
      x.fillStyle = gw; x.strokeStyle = U.shade(wall, -0.62); x.lineWidth = 2.2; x.fillRect(-W / 2, -WH, W, WH); x.strokeRect(-W / 2, -WH, W, WH);
      x.strokeStyle = U.shade(wall, -0.3); x.lineWidth = 1;
      for (let i = 1; i < 7; i++) { x.beginPath(); x.moveTo(-W / 2, -WH + (i * WH) / 7); x.lineTo(W / 2, -WH + (i * WH) / 7); x.stroke(); }
      x.fillStyle = '#8b8d93'; x.fillRect(-W / 2, -9, W, 9); x.strokeStyle = '#4a4d55'; x.strokeRect(-W / 2, -9, W, 9);
      for (let i = 0; i < W / 16; i++) { x.beginPath(); x.moveTo(-W / 2 + i * 16, -9); x.lineTo(-W / 2 + i * 16, 0); x.stroke(); }
      // puerta
      x.fillStyle = spec.door || '#7a4a2a'; Draw.rrect(x, -15, -42, 30, 42, 10); x.fill(); x.strokeStyle = '#3a2210'; x.lineWidth = 2; x.stroke();
      x.fillStyle = '#e8c15a'; x.beginPath(); x.arc(8, -20, 2.2, 0, PI2); x.fill();
      x.fillStyle = '#b79a6a'; x.fillRect(-20, 0, 40, 5);
      // ventanas
      for (const sx of [-W * 0.3, W * 0.3]) {
        x.fillStyle = '#ffe6a0'; x.fillRect(sx - 14, -42, 28, 24); x.strokeStyle = '#4a2f18'; x.lineWidth = 2.4; x.strokeRect(sx - 14, -42, 28, 24);
        x.beginPath(); x.moveTo(sx, -42); x.lineTo(sx, -18); x.moveTo(sx - 14, -30); x.lineTo(sx + 14, -30); x.stroke();
        x.fillStyle = '#7a4a2a'; x.fillRect(sx - 17, -17, 34, 7);
        for (let i = 0; i < 4; i++) B(x, sx - 12 + i * 8, -19, 3.2, ['#ff6f91', '#ffd23f', '#ff9a5a', '#e56bd0'][(i + (spec.seed || 0)) % 4], { ol: false });
      }
      // tejado
      const rc = spec.roof || '#b5452f';
      const top = -WH - RH, ov = 14;
      const gr = x.createLinearGradient(0, top, 0, -WH); gr.addColorStop(0, U.shade(rc, 0.22)); gr.addColorStop(1, U.shade(rc, -0.16));
      x.fillStyle = gr; x.strokeStyle = U.shade(rc, -0.65); x.lineWidth = 2.4;
      x.beginPath(); x.moveTo(-W / 2 - ov, -WH + 10); x.lineTo(-W / 2 + 18, top); x.lineTo(W / 2 - 18, top); x.lineTo(W / 2 + ov, -WH + 10); x.closePath(); x.fill(); x.stroke();
      x.strokeStyle = U.shade(rc, -0.38); x.lineWidth = 1.2;
      const rows = 6;
      for (let i = 1; i <= rows; i++) {
        const t = i / (rows + 1), y = top + (RH + 10) * t, ins = 18 - (18 + ov) * t;
        x.beginPath(); x.moveTo(-W / 2 - ins, y); x.lineTo(W / 2 + ins, y); x.stroke();
        for (let k = 0; k < W / 22 + 1; k++) { const px = -W / 2 + ((k + (i % 2) * 0.5) * 22); if (px > -W / 2 - ins && px < W / 2 + ins) { x.beginPath(); x.moveTo(px, y); x.lineTo(px, y + (RH + 10) / (rows + 1)); x.stroke(); } }
      }
      x.fillStyle = U.shade(rc, 0.4); x.fillRect(-W / 2 + 20, top - 3, W - 40, 7); x.strokeStyle = U.shade(rc, -0.5); x.lineWidth = 1.4; x.strokeRect(-W / 2 + 20, top - 3, W - 40, 7);
      x.fillStyle = 'rgba(30,15,20,.3)'; x.fillRect(-W / 2 - ov + 2, -WH + 8, W + ov * 2 - 4, 5);
      if (spec.chimney !== false) {
        const cx = W * 0.27; x.fillStyle = '#9a8f86'; x.strokeStyle = '#4a433d'; x.lineWidth = 2; x.fillRect(cx - 9, top - 22, 18, 34); x.strokeRect(cx - 9, top - 22, 18, 34);
        x.fillStyle = '#5a524b'; x.fillRect(cx - 11, top - 26, 22, 6);
      }
      if (spec.sign) { x.fillStyle = '#7a4a2a'; x.fillRect(W / 2 - 8, -48, 3, 30); x.fillStyle = '#e9c98a'; Draw.rrect(x, W / 2 - 34, -56, 36, 18, 3); x.fill(); x.strokeStyle = '#4a2f18'; x.lineWidth = 1.6; x.stroke(); x.fillStyle = '#4a2f18'; x.font = '800 9px sans-serif'; x.textAlign = 'center'; x.fillText(spec.sign, W / 2 - 16, -43); }
      if (spec.awning) {
        for (let i = 0; i < 8; i++) { x.fillStyle = i % 2 ? '#f5efe2' : spec.awning; x.beginPath(); x.moveTo(-W / 2 + (i * W) / 8, -WH + 2); x.lineTo(-W / 2 + ((i + 1) * W) / 8, -WH + 2); x.lineTo(-W / 2 + ((i + 1) * W) / 8 + 3, -WH + 22); x.lineTo(-W / 2 + (i * W) / 8 - 3, -WH + 22); x.fill(); }
      }
    });
  }

  const makers = {
    tree_oak: (v) => tree(v, 'oak'), tree_pine: (v) => tree(v, 'pine'), tree_birch: (v) => tree(v, 'birch'), tree_dead: (v) => tree(v, 'dead'),
    bush: (v) => bush(v, null), bush_berry: (v) => bush(v, '#e0384e'), bush_flower: (v) => bush(v, '#ffd23f'),
    rock_s: (v) => rock(v, 0.55), rock_m: (v) => rock(v, 0.9), rock_l: (v) => rock(v, 1.5),
    house_a: () => house({ roof: '#b5452f', wall: '#dcb88c', seed: 0 }),
    house_b: () => house({ roof: '#3f7fb5', wall: '#e2cfa8', seed: 1, w: 176 }),
    house_c: () => house({ roof: '#7a9a3a', wall: '#cfa27a', seed: 2, w: 160, door: '#5a3a24' }),
    house_d: () => house({ roof: '#8a4fb0', wall: '#e0c4a0', seed: 3, w: 150, wh: 52 }),
    townhall: () => house({ roof: '#c4562b', wall: '#e8d2a8', w: 250, wh: 64, rh: 84, sign: 'Aldea', seed: 1 }),
    shop: () => house({ roof: '#c93a4a', wall: '#e6c99a', w: 210, awning: '#d94a5a', sign: 'Miel', seed: 2, chimney: false }),
    shed: () => house({ roof: '#6a6f7a', wall: '#a98a66', w: 150, wh: 50, rh: 56, door: '#4a3220', seed: 3 }),
    well: () => mk(90, 100, 45, 78, (x) => {
      shadow(x, 34, 11, 0.32, 4);
      x.fillStyle = '#9a9ea8'; x.strokeStyle = '#464a55'; x.lineWidth = 2; Draw.rrect(x, -26, -26, 52, 28, 12); x.fill(); x.stroke();
      x.fillStyle = '#1f4f7a'; x.beginPath(); x.ellipse(0, -26, 22, 8, 0, 0, PI2); x.fill(); x.stroke();
      x.fillStyle = '#7a4a2a'; x.fillRect(-26, -62, 5, 38); x.fillRect(21, -62, 5, 38);
      x.fillStyle = '#b5452f'; x.beginPath(); x.moveTo(-34, -60); x.lineTo(0, -80); x.lineTo(34, -60); x.closePath(); x.fill(); x.strokeStyle = '#5a1f12'; x.stroke();
    }),
    fountain: () => mk(190, 170, 95, 120, (x) => {
      shadow(x, 74, 24, 0.3, 4);
      x.fillStyle = '#b9bcc6'; x.strokeStyle = '#4a4e5a'; x.lineWidth = 2.6; x.beginPath(); x.ellipse(0, -14, 66, 36, 0, 0, PI2); x.fill(); x.stroke();
      x.fillStyle = '#8cc6e8'; x.beginPath(); x.ellipse(0, -20, 54, 28, 0, 0, PI2); x.fill();
      x.fillStyle = '#d4d7df'; x.beginPath(); x.ellipse(0, -30, 22, 12, 0, 0, PI2); x.fill(); x.stroke();
      x.fillStyle = '#c4c7cf'; Draw.rrect(x, -10, -74, 20, 48, 6); x.fill(); x.stroke();
      B(x, 0, -84, 15, '#a9693a', { olc: '#4a2a14' }); B(x, -9, -96, 5.5, '#a9693a'); B(x, 9, -96, 5.5, '#a9693a'); B(x, 0, -80, 7.5, '#ecd0a2');
    }),
    stall: () => mk(130, 110, 65, 86, (x) => {
      shadow(x, 54, 14, 0.3, 4);
      x.fillStyle = '#8a5a30'; x.strokeStyle = '#3a2210'; x.lineWidth = 2; x.fillRect(-48, -30, 96, 30); x.strokeRect(-48, -30, 96, 30);
      x.fillRect(-50, -66, 5, 40); x.fillRect(45, -66, 5, 40);
      for (let i = 0; i < 8; i++) { x.fillStyle = i % 2 ? '#f5efe2' : '#3f8fd0'; x.beginPath(); x.moveTo(-56 + i * 14, -78); x.lineTo(-42 + i * 14, -78); x.lineTo(-40 + i * 14, -60); x.lineTo(-58 + i * 14, -60); x.fill(); }
      for (let i = 0; i < 6; i++) B(x, -34 + i * 14, -34, 6, ['#e0384e', '#ffb21f', '#7bc043'][i % 3]);
    }),
    lamp: () => mk(40, 100, 20, 88, (x) => {
      shadow(x, 12, 4, 0.3, 2);
      x.fillStyle = '#3a3640'; x.fillRect(-2.5, -70, 5, 70); Draw.rrect(x, -9, -86, 18, 20, 4); x.fill();
      x.fillStyle = '#ffd77a'; x.fillRect(-6, -83, 12, 14); x.fillStyle = '#3a3640'; x.fillRect(-11, -90, 22, 5);
    }),
    barrel: () => mk(40, 48, 20, 40, (x) => {
      shadow(x, 15, 5, 0.3, 2);
      const g = x.createLinearGradient(-14, 0, 14, 0); g.addColorStop(0, '#a9703c'); g.addColorStop(0.5, '#c48a50'); g.addColorStop(1, '#7a4c24');
      x.fillStyle = g; x.strokeStyle = '#3a2210'; x.lineWidth = 1.8; x.beginPath(); x.moveTo(-12, -28); x.quadraticCurveTo(-17, -14, -12, 0); x.lineTo(12, 0); x.quadraticCurveTo(17, -14, 12, -28); x.closePath(); x.fill(); x.stroke();
      x.fillStyle = '#d2a068'; x.beginPath(); x.ellipse(0, -28, 12, 5, 0, 0, PI2); x.fill(); x.stroke();
      x.strokeStyle = '#4a4a52'; x.lineWidth = 2; for (const y of [-20, -8]) { x.beginPath(); x.moveTo(-14, y); x.lineTo(14, y); x.stroke(); }
    }),
    crate: () => mk(48, 52, 24, 44, (x) => {
      shadow(x, 19, 6, 0.3, 2);
      x.fillStyle = '#b98a50'; x.strokeStyle = '#4a2f14'; x.lineWidth = 2; x.fillRect(-16, -30, 32, 30); x.strokeRect(-16, -30, 32, 30);
      x.fillStyle = '#d6a96a'; x.fillRect(-16, -34, 32, 6); x.strokeRect(-16, -34, 32, 6);
      x.beginPath(); x.moveTo(-16, -30); x.lineTo(16, 0); x.moveTo(16, -30); x.lineTo(-16, 0); x.stroke();
    }),
    hay: () => mk(60, 50, 30, 42, (x) => {
      shadow(x, 24, 7, 0.28, 2);
      x.fillStyle = '#e0bd58'; x.strokeStyle = '#7a5a1a'; x.lineWidth = 2; Draw.rrect(x, -22, -28, 44, 30, 10); x.fill(); x.stroke();
      x.strokeStyle = '#b08a30'; x.lineWidth = 1; for (let i = 0; i < 6; i++) { x.beginPath(); x.moveTo(-18 + i * 7, -24); x.lineTo(-16 + i * 7, -2); x.stroke(); }
    }),
    bench: () => mk(70, 40, 35, 32, (x) => {
      shadow(x, 28, 6, 0.28, 2);
      x.fillStyle = '#9a6a38'; x.strokeStyle = '#3a2210'; x.lineWidth = 1.8; x.fillRect(-26, -16, 52, 7); x.strokeRect(-26, -16, 52, 7);
      x.fillRect(-26, -26, 52, 6); x.strokeRect(-26, -26, 52, 6); x.fillRect(-22, -9, 5, 9); x.fillRect(17, -9, 5, 9);
    }),
    sign: () => mk(50, 70, 25, 58, (x) => {
      shadow(x, 14, 4, 0.28, 2);
      x.fillStyle = '#6a4220'; x.fillRect(-2.5, -34, 5, 34); x.fillStyle = '#d9b36e'; Draw.rrect(x, -20, -50, 40, 22, 4); x.fill(); x.strokeStyle = '#3a2210'; x.lineWidth = 1.8; x.stroke();
      x.fillStyle = '#4a2f18'; x.fillRect(-13, -43, 26, 2.5); x.fillRect(-13, -37, 18, 2.5);
    }),
    fence_h: () => mk(56, 46, 28, 40, (x) => {
      x.fillStyle = '#b48a56'; x.strokeStyle = '#4a3016'; x.lineWidth = 1.6;
      x.fillRect(-28, -26, 56, 5); x.strokeRect(-28, -26, 56, 5); x.fillRect(-28, -14, 56, 5); x.strokeRect(-28, -14, 56, 5);
      for (const px of [-24, 0, 24]) { x.fillStyle = '#9a6e3a'; Draw.rrect(x, px - 3.5, -34, 7, 36, 2); x.fill(); x.stroke(); }
    }),
    log: () => mk(70, 40, 35, 32, (x) => {
      shadow(x, 28, 6, 0.28, 2);
      x.fillStyle = '#8a5a30'; x.strokeStyle = '#3a2210'; x.lineWidth = 1.8; Draw.rrect(x, -26, -18, 52, 16, 8); x.fill(); x.stroke();
      x.fillStyle = '#d9b27a'; x.beginPath(); x.ellipse(26, -10, 4, 8, 0, 0, PI2); x.fill(); x.stroke();
    }),
    campfire: () => mk(60, 40, 30, 28, (x) => {
      shadow(x, 22, 7, 0.3, 2);
      x.fillStyle = '#6a4220'; x.strokeStyle = '#2a1608'; x.lineWidth = 1.6;
      for (const a of [-0.5, 0.5]) { x.save(); x.rotate(a); Draw.rrect(x, -20, -9, 40, 8, 3); x.fill(); x.stroke(); x.restore(); }
      for (let i = 0; i < 6; i++) B(x, -16 + i * 6.4, 2, 3.8, '#8a8f9a', { sy: 0.7 });
    }),
    cave: () => mk(260, 190, 130, 160, (x) => {
      shadow(x, 120, 22, 0.36, 4);
      const g = x.createLinearGradient(0, -170, 0, 0); g.addColorStop(0, '#9a9ea8'); g.addColorStop(1, '#5e6370');
      x.fillStyle = g; x.strokeStyle = '#2f323c'; x.lineWidth = 3;
      x.beginPath(); x.moveTo(-124, 0); x.quadraticCurveTo(-134, -90, -70, -140); x.quadraticCurveTo(0, -190, 70, -140); x.quadraticCurveTo(134, -90, 124, 0); x.closePath(); x.fill(); x.stroke();
      const g2 = x.createRadialGradient(0, -36, 6, 0, -36, 52); g2.addColorStop(0, '#05030a'); g2.addColorStop(1, '#171220');
      x.fillStyle = g2; x.beginPath(); x.moveTo(-44, 0); x.quadraticCurveTo(-48, -70, 0, -80); x.quadraticCurveTo(48, -70, 44, 0); x.closePath(); x.fill(); x.stroke();
      x.fillStyle = 'rgba(255,255,255,.22)'; x.beginPath(); x.ellipse(-50, -118, 30, 10, -0.5, 0, PI2); x.fill();
      for (const s of [[-62, -20, 14], [62, -18, 15], [-90, -50, 12], [86, -56, 12]]) B(x, s[0], s[1], s[2], '#8f94a0', { olc: '#2f323c' });
      for (const p of [[-24, -64], [18, -70], [-4, -56]]) B(x, p[0], p[1], 3, '#ffb21f', { ol: false });
    }),
    pillar: (v) => mk(60, 120, 30, 100, (x) => {
      shadow(x, 22, 7, 0.3, 2);
      const h = 70 + (v % 3) * 12;
      x.fillStyle = '#c9c3b0'; x.strokeStyle = '#4f4a3a'; x.lineWidth = 2; x.fillRect(-14, -h, 28, h); x.strokeRect(-14, -h, 28, h);
      x.fillStyle = '#a8a28e'; x.fillRect(-14, -h, 9, h);
      for (let i = 1; i < 4; i++) { x.beginPath(); x.moveTo(-14, -h * i / 4); x.lineTo(14, -h * i / 4 + 3); x.stroke(); }
      x.fillStyle = '#d9d3c0'; x.fillRect(-19, -h - 6, 38, 8); x.strokeRect(-19, -h - 6, 38, 8); x.fillRect(-19, -6, 38, 7); x.strokeRect(-19, -6, 38, 7);
      x.fillStyle = 'rgba(80,140,70,.8)'; x.beginPath(); x.ellipse(8, -h * 0.4, 6, 14, 0, 0, PI2); x.fill();
    }),
    ruinwall: () => mk(130, 80, 65, 66, (x) => {
      shadow(x, 54, 9, 0.3, 2);
      x.fillStyle = '#b9b3a0'; x.strokeStyle = '#4f4a3a'; x.lineWidth = 2;
      x.beginPath(); x.moveTo(-56, 0); x.lineTo(-56, -34); x.lineTo(-30, -40); x.lineTo(-18, -26); x.lineTo(4, -44); x.lineTo(28, -30); x.lineTo(56, -38); x.lineTo(56, 0); x.closePath(); x.fill(); x.stroke();
      x.strokeStyle = '#7a7460'; x.lineWidth = 1; for (let i = 0; i < 4; i++) { x.beginPath(); x.moveTo(-56, -8 - i * 9); x.lineTo(56, -8 - i * 9); x.stroke(); }
      x.fillStyle = 'rgba(80,140,70,.85)'; x.beginPath(); x.ellipse(-22, -30, 12, 6, 0, 0, PI2); x.fill();
    }),
    stone: () => mk(70, 120, 35, 100, (x) => {
      shadow(x, 26, 8, 0.32, 2);
      x.fillStyle = '#7a7f8c'; x.strokeStyle = '#2f323c'; x.lineWidth = 2.2;
      x.beginPath(); x.moveTo(-22, 0); x.lineTo(-18, -80); x.lineTo(0, -92); x.lineTo(20, -76); x.lineTo(24, 0); x.closePath(); x.fill(); x.stroke();
      x.strokeStyle = '#ffb21f'; x.lineWidth = 2.6; x.lineCap = 'round'; x.beginPath(); x.moveTo(-6, -64); x.lineTo(6, -52); x.lineTo(-4, -40); x.lineTo(6, -26); x.stroke();
    }),
    statue: () => mk(60, 100, 30, 82, (x) => {
      shadow(x, 22, 7, 0.3, 2);
      x.fillStyle = '#b9bcc6'; x.strokeStyle = '#4a4e5a'; x.lineWidth = 2; x.fillRect(-18, -22, 36, 22); x.strokeRect(-18, -22, 36, 22);
      B(x, 0, -42, 13, '#a9adb8', { olc: '#4a4e5a' }); B(x, 0, -62, 10, '#a9adb8', { olc: '#4a4e5a' }); B(x, -7, -72, 4, '#a9adb8'); B(x, 7, -72, 4, '#a9adb8');
    }),
    generator: () => mk(100, 110, 50, 88, (x) => {
      shadow(x, 38, 11, 0.34, 3);
      const g = x.createLinearGradient(0, -50, 0, 0); g.addColorStop(0, '#8e95a5'); g.addColorStop(1, '#4e5463');
      x.fillStyle = g; x.strokeStyle = '#23262e'; x.lineWidth = 2.2; Draw.rrect(x, -34, -46, 68, 46, 6); x.fill(); x.stroke();
      x.fillStyle = '#3a3f4c'; x.fillRect(-28, -14, 56, 8); for (let i = 0; i < 6; i++) { x.fillStyle = '#23262e'; x.fillRect(-26 + i * 9, -13, 4, 6); }
      x.fillStyle = 'rgba(255,200,80,.9)'; x.strokeStyle = '#5a3a10'; Draw.rrect(x, -16, -80, 32, 36, 10); x.fill(); x.stroke();
      x.fillStyle = 'rgba(255,255,255,.4)'; x.fillRect(-11, -74, 5, 24);
      x.fillStyle = '#5a6070'; x.fillRect(22, -70, 6, 26); x.fillRect(-28, -62, 6, 18);
      x.fillStyle = '#23262e'; x.beginPath(); x.arc(0, -26, 9, 0, PI2); x.fill(); x.strokeStyle = '#8e95a5'; x.lineWidth = 2; x.stroke();
    }),
    gate_closed: () => gate(false), gate_open: () => gate(true),
    chest_c: () => chest(false), chest_o: () => chest(true),
    cocoon: () => mk(60, 90, 30, 72, (x) => {
      shadow(x, 22, 7, 0.3, 2);
      B(x, 0, -30, 22, '#ffb21f', { olc: '#7a4a08', sy: 1.3, alpha: 0.92 }); B(x, -6, -42, 7, '#ffe49a', { ol: false, alpha: 0.7 });
    }),
    windmill: () => mk(190, 230, 95, 90, (x) => {
      shadow(x, 62, 18, 0.34, 6);
      const g = x.createLinearGradient(-50, 0, 50, 0); g.addColorStop(0, '#d9cdb0'); g.addColorStop(0.6, '#c9b995'); g.addColorStop(1, '#a8967a');
      x.fillStyle = g; x.strokeStyle = '#4a3f2a'; x.lineWidth = 2.4;
      x.beginPath(); x.moveTo(-54, 0); x.lineTo(-36, -120); x.lineTo(36, -120); x.lineTo(54, 0); x.closePath(); x.fill(); x.stroke();
      x.strokeStyle = '#8f7f60'; x.lineWidth = 1; for (let i = 1; i < 8; i++) { const y = -i * 15, w = 54 - (i * 18) / 8 * 1.0; x.beginPath(); x.moveTo(-w, y); x.lineTo(w, y); x.stroke(); }
      x.fillStyle = '#7a4a2a'; Draw.rrect(x, -14, -44, 28, 44, 12); x.fill(); x.strokeStyle = '#3a2210'; x.lineWidth = 2; x.stroke();
      x.fillStyle = '#ffe6a0'; Draw.rrect(x, -9, -92, 18, 22, 8); x.fill(); x.stroke();
      x.fillStyle = '#b5452f'; x.strokeStyle = '#5a1f12'; x.beginPath(); x.moveTo(-46, -118); x.lineTo(0, -178); x.lineTo(46, -118); x.quadraticCurveTo(0, -102, -46, -118); x.fill(); x.stroke();
    }),
    reed: () => mk(36, 50, 18, 44, (x) => { x.strokeStyle = '#4f8a3a'; x.lineWidth = 2; for (let i = -2; i <= 2; i++) { x.beginPath(); x.moveTo(i * 4, 0); x.quadraticCurveTo(i * 5, -20, i * 7, -34 - (i % 2) * 6); x.stroke(); } x.fillStyle = '#7a4a2a'; for (const i of [-1, 1]) Draw.rrect(x, i * 6 - 2, -42, 4, 10, 2), x.fill(); }),
  };

  function gate(open) {
    return mk(300, 190, 150, 150, (x) => {
      shadow(x, 130, 20, 0.34, 4);
      for (const sx of [-1, 1]) {
        const cx = sx * 98, g = x.createLinearGradient(cx - 34, 0, cx + 34, 0); g.addColorStop(0, '#b9bcc6'); g.addColorStop(1, '#868a96');
        x.fillStyle = g; x.strokeStyle = '#33363f'; x.lineWidth = 2.6; x.fillRect(cx - 36, -118, 72, 118); x.strokeRect(cx - 36, -118, 72, 118);
        x.strokeStyle = '#6a6e7a'; x.lineWidth = 1; for (let i = 1; i < 8; i++) { x.beginPath(); x.moveTo(cx - 36, -i * 15); x.lineTo(cx + 36, -i * 15); x.stroke(); }
        x.fillStyle = '#c93a4a'; x.strokeStyle = '#33363f'; x.lineWidth = 2.4; x.beginPath(); x.moveTo(cx - 44, -118); x.lineTo(cx + 44, -118); x.lineTo(cx, -160); x.closePath(); x.fill(); x.stroke();
        x.fillStyle = '#ffe6a0'; x.fillRect(cx - 7, -88, 14, 20);
      }
      x.fillStyle = '#4a2e18'; x.fillRect(-64, -110, 128, 12); x.strokeStyle = '#33363f'; x.lineWidth = 2; x.strokeRect(-64, -110, 128, 12);
      if (!open) {
        for (let i = 0; i < 6; i++) { x.fillStyle = i % 2 ? '#8a5a30' : '#7a4a26'; x.fillRect(-62 + i * 21, -98, 20, 98); x.strokeRect(-62 + i * 21, -98, 20, 98); }
        x.fillStyle = '#3a3f4c'; x.fillRect(-62, -70, 124, 8); x.fillRect(-62, -26, 124, 8);
      } else {
        x.fillStyle = '#10201a'; x.fillRect(-62, -98, 124, 98); x.fillStyle = 'rgba(120,255,160,.22)'; x.fillRect(-62, -98, 124, 98);
        x.fillStyle = '#8a5a30'; x.fillRect(-66, -98, 8, 98); x.fillRect(58, -98, 8, 98);
      }
    });
  }
  function chest(open) {
    return mk(56, 56, 28, 46, (x) => {
      shadow(x, 20, 6, 0.3, 2);
      x.fillStyle = '#8f5a2a'; x.strokeStyle = '#3a2210'; x.lineWidth = 2; Draw.rrect(x, -18, -22, 36, 22, 3); x.fill(); x.stroke();
      if (!open) { x.fillStyle = '#a56a32'; x.beginPath(); x.moveTo(-18, -22); x.quadraticCurveTo(0, -42, 18, -22); x.closePath(); x.fill(); x.stroke(); }
      else { x.fillStyle = '#ffd23f'; x.beginPath(); x.ellipse(0, -22, 15, 5, 0, 0, PI2); x.fill(); x.fillStyle = '#a56a32'; x.beginPath(); x.moveTo(-18, -24); x.lineTo(-14, -42); x.lineTo(14, -42); x.lineTo(18, -24); x.closePath(); x.fill(); x.stroke(); }
      x.fillStyle = '#e8c15a'; x.fillRect(-3, -26, 6, 9); x.strokeRect(-3, -26, 6, 9);
    });
  }

  LK.Props = {
    /** sprite por clave y variante (v) */
    get(key, v) {
      const k = key + ':' + (v || 0);
      return cache[k] || (cache[k] = makers[key](v || 0));
    },
    has(key) { return !!makers[key]; },
    draw(ctx, sp, x, y, o) {
      o = o || {};
      if (o.alpha !== undefined) ctx.globalAlpha = o.alpha;
      ctx.drawImage(sp.c, x - sp.ax, y - sp.ay, sp.w, sp.h);
      if (o.alpha !== undefined) ctx.globalAlpha = 1;
    },
  };
})();

;
/* movement.js — movimiento libre en 8 direcciones con aceleración, correr y resistencia. */
(function () {
  'use strict';
  const LK = window.LK, U = LK.U;

  LK.Movement = {
    /** Intención del actor: a.intent = {mx,my,sprint}. Las diagonales llegan normalizadas desde la entrada
     *  y aquí se vuelven a limitar a longitud 1 para que nadie corra más en diagonal. */
    update(a, dt, world) {
      const it = a.intent;
      let mx = it.mx, my = it.my;
      let len = Math.hypot(mx, my);
      if (len > 1) { mx /= len; my /= len; len = 1; }
      const moving = len > 0.08 && a.canMove !== false;
      if (!moving) { mx = 0; my = 0; len = 0; }

      // resistencia y carrera
      const wantSprint = it.sprint && moving && a.maxStamina > 0;
      if (a.exhausted && a.stamina > a.maxStamina * 0.28) a.exhausted = false;
      let running = wantSprint && !a.exhausted && a.stamina > 0;
      if (running) {
        a.stamina -= a.staminaDrain * dt; a.staminaDelay = 0.9;
        if (a.stamina <= 0) { a.stamina = 0; a.exhausted = true; running = false; }
      } else {
        a.staminaDelay = Math.max(0, a.staminaDelay - dt);
        if (a.staminaDelay <= 0 && a.stamina < a.maxStamina) a.stamina = Math.min(a.maxStamina, a.stamina + a.staminaRegen * dt);
      }
      a.running = running;

      let speed = a.walkSpeed * (running ? a.runMul : 1) * a.speedMul();
      if (a.lockMove) speed = 0;
      const tvx = mx * speed * (len < 1 ? Math.max(len, 0.35) : 1), tvy = my * speed * (len < 1 ? Math.max(len, 0.35) : 1);
      const k = 1 - Math.exp(-(moving ? 16 : 22) * dt);
      a.vx += (tvx - a.vx) * k; a.vy += (tvy - a.vy) * k;
      if (a.forceVel) { a.vx = a.forceVel.x; a.vy = a.forceVel.y; }

      const px = a.x, py = a.y;
      if (Math.abs(a.vx) > 0.5 || Math.abs(a.vy) > 0.5) {
        a.blocked = world.move(a, a.vx * dt, a.vy * dt);
      } else a.blocked = false;
      const moved = Math.hypot(a.x - px, a.y - py);
      a.speedNow = moved / Math.max(dt, 1e-4);
      if (a.blocked && moved < 0.2 * dt * speed) { a.vx *= 0.5; a.vy *= 0.5; }

      // orientación: mira hacia donde se mueve (o hacia donde apunta la acción)
      if (a.faceOverride !== undefined && a.faceOverride !== null) a.angle = U.lerpAngle(a.angle, a.faceOverride, 1 - Math.exp(-30 * dt));
      else if (moving) a.angle = U.lerpAngle(a.angle, Math.atan2(my, mx), 1 - Math.exp(-18 * dt));
      a.dir = U.dirFromAngle(a.angle);

      // animación y pasos
      const sp = a.speedNow;
      if (sp > 12) {
        a.animT += dt * (sp / 38);
        a.stepDist += moved;
        const stepLen = running ? 38 : 30;
        if (a.stepDist > stepLen) { a.stepDist = 0; LK.Events.emit('step', a); }
      } else { a.animT += dt * 2.1; a.stepDist = 0; }
      a.moving = sp > 12;
    },
  };
})();

;
/* camera.js — cámara suave con zoom adaptable, vista previa de movimiento y sacudida. */
(function () {
  'use strict';
  const LK = window.LK, U = LK.U;

  class Camera {
    constructor() {
      this.x = 0; this.y = 0; this.zoom = 1; this.baseZoom = 1; this.userZoom = 1; this.zoomMul = 1;
      this.w = 800; this.h = 600; this.shake = 0; this.shakeT = 0; this.world = null; this.ox = 0; this.oy = 0;
    }
    resize(w, h) {
      this.w = w; this.h = h;
      // cantidad de mundo visible: ~ 640 px de alto o 900 px de ancho
      this.baseZoom = U.clamp(Math.min(h / 640, w / 900), 0.5, 1.5);
    }
    snap(x, y) { this.x = x; this.y = y; }
    follow(tx, ty, dt, vx = 0, vy = 0) {
      const lx = tx + vx * 0.22, ly = ty + vy * 0.22; // adelanta un poco la cámara
      this.x = U.damp(this.x, lx, 7, dt); this.y = U.damp(this.y, ly, 7, dt);
      this.zoom = U.damp(this.zoom, this.baseZoom * this.userZoom * this.zoomMul, 4, dt);
      this.shakeT += dt;
      this.shake = Math.max(0, this.shake - dt * 14);
      this.clampToWorld();
    }
    clampToWorld() {
      const w = this.world; if (!w) return;
      const hw = this.w / this.zoom / 2, hh = this.h / this.zoom / 2;
      this.x = hw * 2 >= w.w ? w.w / 2 : U.clamp(this.x, hw, w.w - hw);
      this.y = hh * 2 >= w.h ? w.h / 2 : U.clamp(this.y, hh, w.h - hh);
    }
    addShake(a) { this.shake = Math.min(14, this.shake + a); }
    /** Aplica la transformación mundo → pantalla (con el DPR del motor). */
    apply(ctx, dpr) {
      const z = this.zoom;
      let sx = 0, sy = 0;
      if (this.shake > 0.05) { sx = Math.sin(this.shakeT * 61) * this.shake; sy = Math.cos(this.shakeT * 53) * this.shake; }
      this.ox = Math.round((this.w / 2 - this.x * z + sx) * dpr) / dpr;
      this.oy = Math.round((this.h / 2 - this.y * z + sy) * dpr) / dpr;
      ctx.setTransform(dpr * z, 0, 0, dpr * z, this.ox * dpr, this.oy * dpr);
    }
    view(margin = 0) {
      const hw = this.w / this.zoom / 2 + margin, hh = this.h / this.zoom / 2 + margin;
      return { x0: this.x - hw, y0: this.y - hh, x1: this.x + hw, y1: this.y + hh };
    }
    worldToScreen(x, y) { return { x: (x - this.x) * this.zoom + this.w / 2, y: (y - this.y) * this.zoom + this.h / 2 }; }
    screenToWorld(x, y) { return { x: (x - this.w / 2) / this.zoom + this.x, y: (y - this.h / 2) / this.zoom + this.y }; }
  }
  LK.Camera = Camera;
})();

;
/* maps.js — mapas jugables. Aquí: Aldea Oso (completa). Los demás quedan registrados
   como "próximamente" (etapa 6) para que el selector de mapas ya esté preparado. */
(function () {
  'use strict';
  const LK = window.LK, U = LK.U, Draw = LK.Draw, PI2 = Math.PI * 2;
  const CH = 512;

  function distSeg(px, py, ax, ay, bx, by) {
    const vx = bx - ax, vy = by - ay, L = vx * vx + vy * vy;
    let t = L ? ((px - ax) * vx + (py - ay) * vy) / L : 0; t = t < 0 ? 0 : t > 1 ? 1 : t;
    return Math.hypot(px - (ax + vx * t), py - (ay + vy * t));
  }
  function distPoly(pts, x, y) { let d = 1e9; for (let i = 0; i < pts.length - 1; i++) d = Math.min(d, distSeg(x, y, pts[i].x, pts[i].y, pts[i + 1].x, pts[i + 1].y)); return d; }
  function spline(ctrl, step) {
    const out = [];
    for (let i = 0; i < ctrl.length - 1; i++) {
      const p0 = ctrl[Math.max(0, i - 1)], p1 = ctrl[i], p2 = ctrl[i + 1], p3 = ctrl[Math.min(ctrl.length - 1, i + 2)];
      const n = Math.max(2, Math.ceil(Math.hypot(p2.x - p1.x, p2.y - p1.y) / step));
      for (let k = 0; k < n; k++) {
        const t = k / n, t2 = t * t, t3 = t2 * t;
        const f = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
        out.push({ x: f(p0.x, p1.x, p2.x, p3.x), y: f(p0.y, p1.y, p2.y, p3.y) });
      }
    }
    out.push(ctrl[ctrl.length - 1]);
    return out;
  }
  const P = (x, y) => ({ x, y });

  class MapWorld {
    constructor(def) {
      this.id = def.id; this.name = def.name; this.w = def.w; this.h = def.h;
      this.col = new LK.CollisionWorld(this.w, this.h);
      this.props = []; this.pgrid = {}; this.lights = []; this.ops = []; this.chunks = {};
      this.spawns = { survivors: [], hunter: P(0, 0), adventure: P(0, 0) };
      this.mech = []; this.gate = null; this.hiding = []; this.chests = []; this.docs = []; this.jars = []; this.npcSpots = [];
      this.paths = []; this.river = []; this.riverW = 120; this.ponds = []; this.houses = []; this.clear = []; this.pois = [];
      this.anim = []; this.nav = null; this.minimap = null; this.ambient = { r: 18, g: 10, b: 48, a: 0.52 };
    }
    cell(x, y) { return Math.floor(x / 256) + ',' + Math.floor(y / 256); }
    addProp(key, v, x, y, o) {
      o = o || {};
      const sp = LK.Props.get(key, v);
      const p = { key, v, x, y, sp, sortY: y + (o.sortOff || 0), hide: !!o.hide, draw: o.draw, alpha: o.alpha, solid: o.solid };
      this.props.push(p);
      const k = this.cell(x, y); (this.pgrid[k] || (this.pgrid[k] = [])).push(p);
      return p;
    }
    visibleProps(view, out) {
      out.length = 0;
      const x0 = Math.floor((view.x0 - 160) / 256), x1 = Math.floor((view.x1 + 160) / 256), y0 = Math.floor((view.y0 - 120) / 256), y1 = Math.floor((view.y1 + 260) / 256);
      for (let cy = y0; cy <= y1; cy++) for (let cx = x0; cx <= x1; cx++) { const l = this.pgrid[cx + ',' + cy]; if (l) for (let i = 0; i < l.length; i++) out.push(l[i]); }
      return out;
    }
    /* ---------------- suelo horneado en trozos ---------------- */
    chunk(cx, cy) {
      const k = cx + ',' + cy;
      let c = this.chunks[k];
      if (c) return c;
      c = Draw.newCanvas(CH, CH);
      const x = c.getContext('2d'), ox = cx * CH, oy = cy * CH;
      x.translate(-ox, -oy);
      this.paintGround(x, ox, oy, CH, CH);
      return (this.chunks[k] = c);
    }
    forest(x, y) {
      const cxn = (x - this.w / 2) / this.w, cyn = (y - this.h / 2) / this.h;
      const d = Math.hypot(cxn * 1.0, cyn * 1.15);
      return U.clamp((d - 0.28) * 2.2 + Math.sin(x * 0.006) * 0.12 + Math.cos(y * 0.007) * 0.12, 0, 1);
    }
    paintGround(x, ox, oy, W, H) {
      x.fillStyle = '#7ec45a'; x.fillRect(ox, oy, W, H);
      // manchas suaves de hierba
      const c0x = Math.floor(ox / 128) - 1, c1x = Math.floor((ox + W) / 128) + 1, c0y = Math.floor(oy / 128) - 1, c1y = Math.floor((oy + H) / 128) + 1;
      for (let cy = c0y; cy <= c1y; cy++) for (let cx = c0x; cx <= c1x; cx++) {
        for (let k = 0; k < 2; k++) {
          const px = (cx + U.hash(cx, cy, k * 3 + 1)) * 128, py = (cy + U.hash(cx, cy, k * 3 + 2)) * 128, r = 50 + U.hash(cx, cy, k * 3 + 3) * 90;
          const f = this.forest(px, py), dark = U.hash(cx, cy, k * 7 + 9) < 0.5 + f * 0.3;
          const col = dark ? '#58a043' : '#9bd96a';
          const g = x.createRadialGradient(px, py, 0, px, py, r); g.addColorStop(0, U.rgba(col, 0.38 + f * 0.1)); g.addColorStop(1, U.rgba(col, 0));
          x.fillStyle = g; x.fillRect(px - r, py - r, r * 2, r * 2);
        }
      }
      // detalles de hierba, flores y piedrecitas
      const s = 34, g0x = Math.floor(ox / s), g1x = Math.floor((ox + W) / s), g0y = Math.floor(oy / s), g1y = Math.floor((oy + H) / s);
      for (let gy = g0y; gy <= g1y; gy++) for (let gx = g0x; gx <= g1x; gx++) {
        const h = U.hash(gx, gy, 5), px = (gx + U.hash(gx, gy, 6)) * s, py = (gy + U.hash(gx, gy, 7)) * s;
        if (h < 0.5) {
          x.strokeStyle = h < 0.25 ? '#4f9a3c' : '#a6e07a'; x.lineWidth = 1.6; x.lineCap = 'round';
          for (let i = -1; i <= 1; i++) { x.beginPath(); x.moveTo(px + i * 3, py); x.quadraticCurveTo(px + i * 4, py - 5, px + i * 6, py - 8 - (i === 0 ? 3 : 0)); x.stroke(); }
        } else if (h < 0.58) {
          const col = ['#ffffff', '#ffd23f', '#ff8fb3', '#c28bff'][Math.floor(U.hash(gx, gy, 8) * 4)];
          x.fillStyle = '#4f9a3c'; x.fillRect(px - 0.6, py - 2, 1.2, 5);
          for (let i = 0; i < 5; i++) { x.fillStyle = col; x.beginPath(); x.arc(px + Math.cos(i * 1.256) * 2.4, py - 3 + Math.sin(i * 1.256) * 2.4, 1.7, 0, PI2); x.fill(); }
          x.fillStyle = '#ffb21f'; x.beginPath(); x.arc(px, py - 3, 1.3, 0, PI2); x.fill();
        } else if (h < 0.62) {
          x.fillStyle = '#9ba0ab'; x.beginPath(); x.ellipse(px, py, 3.6, 2.4, 0, 0, PI2); x.fill(); x.fillStyle = 'rgba(255,255,255,.4)'; x.fillRect(px - 2, py - 1.4, 2, 1);
        }
      }
      for (const op of this.ops) {
        const b = op.bbox; if (b[2] < ox || b[0] > ox + W || b[3] < oy || b[1] > oy + H) continue;
        x.save(); op.fn(x); x.restore();
      }
    }
    /* ---------------- minimapa ---------------- */
    buildMinimap() {
      const sc = 1 / 14, c = Draw.newCanvas(this.w * sc, this.h * sc), x = c.getContext('2d');
      x.scale(sc, sc);
      x.fillStyle = '#4f8f3c'; x.fillRect(0, 0, this.w, this.h);
      x.lineCap = 'round'; x.lineJoin = 'round';
      for (const p of this.paths) { x.strokeStyle = '#c9a46b'; x.lineWidth = p.w * 1.3; x.beginPath(); p.pts.forEach((q, i) => (i ? x.lineTo(q.x, q.y) : x.moveTo(q.x, q.y))); x.stroke(); }
      x.fillStyle = '#b8b2a4'; x.beginPath(); x.arc(this.plaza.x, this.plaza.y, this.plaza.r, 0, PI2); x.fill();
      x.strokeStyle = '#3f9ccc'; x.lineWidth = this.riverW; x.beginPath(); this.river.forEach((q, i) => (i ? x.lineTo(q.x, q.y) : x.moveTo(q.x, q.y))); x.stroke();
      for (const b of this.bridges) { x.fillStyle = '#9a6a38'; x.fillRect(b.x - 80, b.y - 44, 160, 88); }
      for (const p of this.ponds) { x.fillStyle = '#3f9ccc'; x.beginPath(); x.arc(p.x, p.y, p.r, 0, PI2); x.fill(); }
      x.fillStyle = '#2f6a2f'; for (const t of this.trees) { x.beginPath(); x.arc(t.x, t.y, 20, 0, PI2); x.fill(); }
      for (const h of this.houses) { x.fillStyle = '#c4562b'; x.fillRect(h.x - h.w / 2, h.y - 90, h.w, 90); }
      this.minimap = c; this.minimapScale = sc;
    }
    /* ---------------- consultas útiles ---------------- */
    hasLOS(a, b, c, d) { return this.col.hasLOS(a, b, c, d); }
    free(x, y, r) { return !this.col.circleHits(x, y, r || 14); }
    snap(p) { const c = this.nav.nearestFree(p.x, p.y, 10); return c ? { x: (c[0] + 0.5) * this.nav.cs, y: (c[1] + 0.5) * this.nav.cs } : p; }
    openGate() { if (this.gate && !this.gate.open) { this.gate.open = true; this.gate.door.active = false; } }
    reset() { if (this.gate) { this.gate.open = false; this.gate.door.active = true; } for (const c of this.chests) c.open = false; }
  }

  /* ================================================================== ALDEA OSO */
  function buildBear(progress) {
    const W = 3200, H = 2400;
    const m = new MapWorld({ id: 'bear', name: 'Aldea Oso', w: W, h: H });
    const rnd = U.rng(20241204);
    const step = (f, t) => { if (progress) progress(f, t); };
    const add = (fn, bbox) => m.ops.push({ fn, bbox });
    m.plaza = { x: 1500, y: 1150, r: 190 };

    /* --- río y puentes --- */
    const rc = [P(2360, -80), P(2330, 250), P(2390, 560), P(2390, 720), P(2390, 860), P(2310, 1180), P(2330, 1380), P(2330, 1500), P(2330, 1620), P(2280, 1900), P(2320, 2200), P(2300, 2480)];
    m.river = spline(rc, 28);
    m.bridges = [P(2390, 790), P(2330, 1500)];
    const RW = m.riverW;
    for (let i = 0; i < m.river.length - 1; i++) {
      const a = m.river[i], b = m.river[i + 1], mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      if (m.bridges.some((br) => Math.abs(my - br.y) < 130 && Math.abs(mx - br.x) < 80)) continue;
      m.col.seg(a.x, a.y, b.x, b.y, RW / 2 - 6, { opaque: false, water: true });
    }
    for (const br of m.bridges) {
      for (const sg of [-1, 1]) m.col.rect(br.x - RW / 2 + 2, sg < 0 ? br.y - 130 : br.y + 44, RW - 4, 86, { water: true });
    }
    add((x) => {
      const R = m.river; x.lineCap = 'round'; x.lineJoin = 'round';
      const stroke = (w, col) => { x.strokeStyle = col; x.lineWidth = w; x.beginPath(); R.forEach((q, i) => (i ? x.lineTo(q.x, q.y) : x.moveTo(q.x, q.y))); x.stroke(); };
      stroke(RW + 34, 'rgba(120,90,50,.35)'); stroke(RW + 18, '#c9b27a'); stroke(RW + 4, '#e8f4f0'); stroke(RW - 6, '#6fc4da'); stroke(RW - 30, '#46a6d4'); stroke(RW - 66, '#3487bb');
      x.strokeStyle = 'rgba(255,255,255,.38)'; x.lineWidth = 2;
      for (let i = 0; i < R.length; i += 2) { const q = R[i], h = U.hash(i, 3); x.beginPath(); x.moveTo(q.x - 30 + h * 40, q.y); x.quadraticCurveTo(q.x - 20 + h * 40, q.y + 6, q.x - 8 + h * 40, q.y + 2); x.stroke(); }
    }, [1900, -100, 2800, H + 100]);
    add((x) => {
      for (const br of m.bridges) {
        const bx = br.x - 86, by = br.y - 46;
        x.fillStyle = 'rgba(0,0,0,.25)'; x.fillRect(bx + 4, by + 8, 172, 96);
        for (let i = 0; i < 9; i++) { x.fillStyle = i % 2 ? '#a9763e' : '#b8844a'; x.fillRect(bx + i * 19.2, by, 19.2, 92); x.strokeStyle = '#4a2f14'; x.lineWidth = 1.5; x.strokeRect(bx + i * 19.2, by, 19.2, 92); }
        for (const ry of [by - 6, by + 88]) { x.fillStyle = '#7a4a24'; x.fillRect(bx - 4, ry, 180, 10); x.strokeStyle = '#3a2210'; x.lineWidth = 2; x.strokeRect(bx - 4, ry, 180, 10); for (let i = 0; i < 5; i++) { x.fillStyle = '#6a3e1c'; x.fillRect(bx + i * 44, ry - 8, 8, 24); x.strokeRect(bx + i * 44, ry - 8, 8, 24); } }
      }
    }, [2200, 600, 2600, 1700]);

    /* --- estanque --- */
    m.ponds.push({ x: 850, y: 1960, r: 74 });
    m.col.circle(850, 1960, 68, { water: true });
    add((x) => {
      const p = m.ponds[0];
      x.fillStyle = 'rgba(120,90,50,.4)'; x.beginPath(); x.ellipse(p.x, p.y + 4, p.r + 22, p.r * 0.8 + 20, 0, 0, PI2); x.fill();
      x.fillStyle = '#c9b27a'; x.beginPath(); x.ellipse(p.x, p.y, p.r + 14, p.r * 0.8 + 12, 0, 0, PI2); x.fill();
      const g = x.createRadialGradient(p.x, p.y, 8, p.x, p.y, p.r + 6); g.addColorStop(0, '#3487bb'); g.addColorStop(1, '#6fc4da');
      x.fillStyle = g; x.beginPath(); x.ellipse(p.x, p.y, p.r + 4, p.r * 0.8 + 2, 0, 0, PI2); x.fill();
      for (const l of [[-28, 6, 9], [14, -14, 8], [30, 16, 7], [-6, 22, 6]]) { x.fillStyle = '#5fb04a'; x.strokeStyle = '#2f6a2f'; x.lineWidth = 1.2; x.beginPath(); x.ellipse(p.x + l[0], p.y + l[1], l[2], l[2] * 0.7, 0, 0.3, PI2 - 0.3); x.lineTo(p.x + l[0], p.y + l[1]); x.fill(); x.stroke(); }
      x.fillStyle = '#ff9fc2'; for (const l of [[-28, 3], [30, 14]]) { x.beginPath(); x.arc(p.x + l[0], p.y + l[1], 3, 0, PI2); x.fill(); }
    }, [740, 1860, 970, 2060]);

    /* --- plaza --- */
    m.col.circle(1500, 1175, 54, { opaque: false });
    add((x) => {
      const p = m.plaza;
      x.fillStyle = 'rgba(60,50,40,.3)'; x.beginPath(); x.arc(p.x + 4, p.y + 8, p.r + 8, 0, PI2); x.fill();
      x.fillStyle = '#8d877a'; x.beginPath(); x.arc(p.x, p.y, p.r + 6, 0, PI2); x.fill();
      x.fillStyle = '#c4beaf'; x.beginPath(); x.arc(p.x, p.y, p.r, 0, PI2); x.fill();
      for (let ring = 0; ring < 7; ring++) {
        const r = 34 + ring * 22, n = Math.floor((PI2 * r) / 26);
        for (let i = 0; i < n; i++) {
          const a = (i / n) * PI2 + ring * 0.2, h = U.hash(i, ring, 4);
          x.save(); x.translate(p.x + Math.cos(a) * r, p.y + Math.sin(a) * r); x.rotate(a);
          x.fillStyle = h < 0.33 ? '#cdc7b8' : h < 0.66 ? '#b9b3a3' : '#d6d0c2'; x.strokeStyle = '#8d877a'; x.lineWidth = 1.2; Draw.rrect(x, -11, -9, 22, 18, 4); x.fill(); x.stroke(); x.restore();
        }
      }
      x.strokeStyle = '#d9a23a'; x.lineWidth = 4; x.beginPath(); x.arc(p.x, p.y, p.r - 12, 0, PI2); x.stroke();
    }, [1290, 940, 1710, 1360]);

    /* --- caminos de tierra --- */
    const path = (pts, w, smooth) => {
      const sp = smooth === false ? pts : spline(pts, 30);
      m.paths.push({ pts: sp, w });
      let minx = 1e9, miny = 1e9, maxx = -1e9, maxy = -1e9; for (const q of sp) { minx = Math.min(minx, q.x); miny = Math.min(miny, q.y); maxx = Math.max(maxx, q.x); maxy = Math.max(maxy, q.y); }
      add((x) => {
        x.lineCap = 'round'; x.lineJoin = 'round';
        const st = (ww, col) => { x.strokeStyle = col; x.lineWidth = ww; x.beginPath(); sp.forEach((q, i) => (i ? x.lineTo(q.x, q.y) : x.moveTo(q.x, q.y))); x.stroke(); };
        st(w + 16, 'rgba(110,150,70,.55)'); st(w + 8, '#a98650'); st(w, '#c9a46b'); st(w * 0.55, 'rgba(235,210,160,.5)');
        for (let i = 0; i < sp.length; i++) { const q = sp[i]; for (let k = 0; k < 3; k++) { const h = U.hash(i, k, 21); x.fillStyle = h < 0.5 ? '#a98650' : '#e4cb98'; x.beginPath(); x.ellipse(q.x + (U.hash(i, k, 22) - 0.5) * w * 0.8, q.y + (U.hash(i, k, 23) - 0.5) * w * 0.8, 2.4, 1.6, 0, 0, PI2); x.fill(); } }
      }, [minx - w, miny - w, maxx + w, maxy + w]);
    };
    path([P(1500, 2400), P(1500, 2200), P(1500, 1760), P(1340, 1640), P(1330, 1450), P(1380, 1300)], 70);
    path([P(1500, 1760), P(1660, 1640), P(1680, 1450), P(1640, 1300)], 54);
    path([P(1500, 960), P(1500, 800)], 60, false);
    path([P(1500, 700), P(1500, 520), P(1500, 330)], 64);
    path([P(1320, 1150), P(1100, 1160), P(900, 1120), P(700, 1040), P(640, 1030)], 60);
    path([P(900, 1120), P(800, 900), P(640, 760), P(520, 690)], 52);
    path([P(1690, 1120), P(1900, 1100), P(2120, 960), P(2200, 840), P(2390, 790), P(2600, 860), P(2780, 1010)], 62);
    path([P(2200, 840), P(2100, 700), P(2040, 580)], 52);
    path([P(1660, 1260), P(1900, 1440), P(2120, 1500), P(2330, 1500), P(2560, 1540), P(2700, 1220)], 58);
    path([P(1500, 2060), P(1360, 2080), P(1240, 2070)], 56);
    path([P(860, 1990), P(980, 2040), P(1130, 2070), P(1200, 2070)], 24);
    path([P(380, 1700), P(300, 1830), P(250, 1960)], 22);
    path([P(1500, 330), P(1500, 270)], 60, false);

    /* --- casas --- */
    const house = (key, ax, ay, w, o) => {
      o = o || {};
      m.addProp(key, 0, ax, ay);
      m.col.rect(ax - w / 2 + 6, ay - 92, w - 12, 86, { opaque: true });
      m.houses.push({ x: ax, y: ay, w });
      path([P(ax, ay + 6), P(ax, ay + 40), P(ax + (o.dx || 0), ay + 90)], 34, false);
      m.lights.push({ x: ax, y: ay - 24, r: 120, color: '#ffbe5a', a: 0.7, glow: 0.18 });
      m.clear.push({ x: ax, y: ay - 48, r: w * 0.7 + 30 });
    };
    house('house_a', 1160, 940, 168, { dx: 60 }); house('house_b', 1840, 950, 176, { dx: -60 });
    house('house_c', 1010, 1290, 160, { dx: 80 }); house('house_d', 2000, 1330, 150, { dx: -80 });
    house('house_a', 1170, 1650, 168, { dx: 100 }); house('house_b', 1860, 1670, 176, { dx: -90 });
    house('house_c', 640, 1040, 160); house('house_d', 700, 1580, 150, { dx: 150 }); house('house_a', 480, 1330, 168, { dx: 160 });
    house('townhall', 1500, 800, 250); house('shop', 1500, 1580, 210);
    house('shed', 2030, 590, 150, { dx: 0 });
    // molino
    m.addProp('windmill', 0, 480, 700);
    m.col.rect(430, 640, 100, 56, { opaque: true }); m.clear.push({ x: 480, y: 640, r: 150 });
    m.windmill = { x: 480, y: 700 };
    m.lights.push({ x: 480, y: 610, r: 150, color: '#ffbe5a', a: 0.6, glow: 0.16 });

    /* --- plaza: fuente, lámparas, bancos, puestos --- */
    m.addProp('fountain', 0, 1500, 1190, { sortOff: -20 }); m.fountain = { x: 1500, y: 1168 };
    for (let i = 0; i < 8; i++) { const a = (i / 8) * PI2 + 0.2, lx = 1500 + Math.cos(a) * 205, ly = 1150 + Math.sin(a) * 205; m.addProp('lamp', 0, lx, ly); m.col.circle(lx, ly, 5); m.lights.push({ x: lx, y: ly - 70, r: 190, color: '#ffd27a', a: 0.95, glow: 0.22, flicker: true }); }
    for (const b of [[1360, 1020], [1640, 1020], [1330, 1290], [1670, 1290]]) { m.addProp('bench', 0, b[0], b[1]); m.col.rect(b[0] - 26, b[1] - 12, 52, 12); }
    for (const s of [[1320, 1400], [1700, 1400]]) { m.addProp('stall', 0, s[0], s[1]); m.col.rect(s[0] - 48, s[1] - 28, 96, 26, { opaque: true }); m.lights.push({ x: s[0], y: s[1] - 40, r: 110, color: '#ffbe5a', a: 0.6, glow: 0.14 }); }
    m.addProp('well', 0, 1010, 1130); m.col.circle(1010, 1124, 26);
    m.addProp('campfire', 0, 1260, 1560, { draw: 'fire' }); m.lights.push({ x: 1260, y: 1545, r: 200, color: '#ff9a3a', a: 1, glow: 0.3, flicker: true }); m.anim.push({ type: 'fire', x: 1260, y: 1552 });
    for (const l of [[1500, 1900], [1500, 2100], [1500, 1700], [1500, 450], [1500, 640], [1920, 1100], [2150, 920], [900, 1090], [740, 1000]]) {
      m.addProp('lamp', 0, l[0] + 56, l[1]); m.col.circle(l[0] + 56, l[1], 5); m.lights.push({ x: l[0] + 56, y: l[1] - 70, r: 180, color: '#ffd27a', a: 0.9, glow: 0.2, flicker: true });
    }
    // jardines y vallas
    add((x) => { for (let r = 0; r < 4; r++) { x.fillStyle = '#6b4a2e'; x.fillRect(790, 1200 + r * 24, 120, 14); for (let i = 0; i < 8; i++) { x.fillStyle = r % 2 ? '#5fb04a' : '#e08a3a'; x.beginPath(); x.arc(798 + i * 15, 1204 + r * 24, 5, 0, PI2); x.fill(); } } }, [780, 1190, 920, 1310]);
    for (let i = 0; i < 3; i++) { m.addProp('fence_h', 0, 802 + i * 52, 1186); m.addProp('fence_h', 0, 802 + i * 52, 1306); }
    m.col.rect(780, 1176, 140, 12); m.col.rect(780, 1296, 140, 12);
    for (const c of [[1620, 1690], [1180, 1740], [2090, 1360], [1320, 960], [1670, 940]]) { m.addProp('barrel', 0, c[0], c[1]); m.col.circle(c[0], c[1] - 6, 11); }
    for (const c of [[1700, 1700], [1190, 1790], [2110, 1380]]) { m.addProp('crate', 0, c[0], c[1]); m.col.rect(c[0] - 16, c[1] - 28, 32, 28); }
    for (const c of [[780, 1450], [2150, 1280]]) { m.addProp('hay', 0, c[0], c[1]); m.col.rect(c[0] - 22, c[1] - 24, 44, 24); }
    for (const c of [[1380, 700, 'Aldea Oso →'], [1620, 2150], [2320, 800], [1560, 330]]) { m.addProp('sign', 0, c[0], c[1]); }

    /* --- puntos de interés --- */
    m.cave = P(2810, 1050);
    m.addProp('cave', 0, 2810, 1090); m.col.rect(2690, 920, 240, 150, { opaque: true });
    add((x) => { x.fillStyle = 'rgba(40,36,50,.5)'; x.beginPath(); x.ellipse(2810, 1100, 190, 90, 0, 0, PI2); x.fill(); }, [2600, 1000, 3030, 1200]);
    m.lights.push({ x: 2810, y: 1060, r: 130, color: '#ffb21f', a: 0.55, glow: 0.18, flicker: true });
    // ruinas
    m.ruins = P(1260, 2090);
    add((x) => {
      x.fillStyle = '#a9a28c'; x.beginPath(); x.ellipse(1260, 2090, 170, 105, 0, 0, PI2); x.fill();
      x.strokeStyle = '#6f6a58'; x.lineWidth = 2; for (let i = 0; i < 40; i++) { const px = 1260 + (U.hash(i, 1, 9) - 0.5) * 300, py = 2090 + (U.hash(i, 2, 9) - 0.5) * 180; x.strokeRect(px, py, 22 + U.hash(i, 3, 9) * 16, 16 + U.hash(i, 4, 9) * 12); }
      x.fillStyle = 'rgba(90,150,70,.5)'; for (let i = 0; i < 18; i++) { x.beginPath(); x.ellipse(1260 + (U.hash(i, 5, 9) - 0.5) * 320, 2090 + (U.hash(i, 6, 9) - 0.5) * 190, 16, 8, 0, 0, PI2); x.fill(); }
    }, [1060, 1960, 1470, 2230]);
    for (const p of [[1150, 2040, 0], [1370, 2030, 1], [1330, 2160, 2], [1180, 2150, 1]]) { m.addProp('pillar', p[2], p[0], p[1]); m.col.circle(p[0], p[1] - 4, 16, { opaque: true }); }
    m.addProp('ruinwall', 0, 1260, 2000); m.col.rect(1200, 1980, 120, 22, { opaque: true });
    m.addProp('stone', 0, 1260, 2170); m.col.circle(1260, 2166, 20);
    m.lights.push({ x: 1260, y: 2100, r: 170, color: '#7affb0', a: 0.5, glow: 0.12 });
    // guarida del cazador (claro oscuro al norte)
    m.lair = P(1500, 250);
    add((x) => {
      const g = x.createRadialGradient(1500, 250, 20, 1500, 250, 190); g.addColorStop(0, 'rgba(60,30,90,.85)'); g.addColorStop(1, 'rgba(60,30,90,0)');
      x.fillStyle = g; x.fillRect(1300, 50, 400, 400);
      x.strokeStyle = 'rgba(255,178,31,.75)'; x.lineWidth = 3; x.setLineDash([10, 8]); x.beginPath(); x.arc(1500, 250, 110, 0, PI2); x.stroke(); x.setLineDash([]);
      x.beginPath(); x.arc(1500, 250, 70, 0, PI2); x.stroke();
      for (let i = 0; i < 6; i++) { const a = (i / 6) * PI2; x.beginPath(); x.moveTo(1500 + Math.cos(a) * 70, 250 + Math.sin(a) * 70); x.lineTo(1500 + Math.cos(a + 1.05) * 110, 250 + Math.sin(a + 1.05) * 110); x.stroke(); }
    }, [1280, 40, 1720, 460]);
    for (let i = 0; i < 6; i++) { const a = (i / 6) * PI2, px = 1500 + Math.cos(a) * 150, py = 255 + Math.sin(a) * 100; m.addProp('stone', 0, px, py); m.col.circle(px, py - 4, 18, { opaque: true }); m.lights.push({ x: px, y: py - 40, r: 90, color: '#ffb21f', a: 0.4, glow: 0.2, flicker: true }); }
    // secreto: claro oculto al oeste
    m.secret = P(250, 1990);
    add((x) => { x.fillStyle = 'rgba(30,60,30,.35)'; x.beginPath(); x.ellipse(250, 1990, 120, 80, 0, 0, PI2); x.fill(); }, [120, 1900, 380, 2080]);
    m.addProp('stone', 0, 250, 1960); m.col.circle(250, 1956, 20);
    m.lights.push({ x: 250, y: 1930, r: 140, color: '#ffd27a', a: 0.4, glow: 0.14 });
    // compuerta de salida
    {
      const gx = 1500, gy = 2330;
      m.addProp('gate_closed', 0, gx, gy, { draw: 'gate' }); m.gateProp = m.props[m.props.length - 1];
      m.col.rect(gx - 134, gy - 44, 72, 44, { opaque: true }); m.col.rect(gx + 62, gy - 44, 72, 44, { opaque: true });
      const door = m.col.add({ t: 0, x: gx - 62, y: gy - 16, w: 124, h: 16, dynamic: true, opaque: true });
      m.gate = { x: gx, y: gy, door, open: false, zone: { x: gx - 62, y: gy + 6, w: 124, h: 80 } };
      m.lights.push({ x: gx - 98, y: gy - 70, r: 120, color: '#ffbe5a', a: 0.6, glow: 0.16 }, { x: gx + 98, y: gy - 70, r: 120, color: '#ffbe5a', a: 0.6, glow: 0.16 });
    }
    // zonas libres de árboles
    m.clear.push({ x: 1500, y: 1150, r: 240 }, { x: 1500, y: 250, r: 190 }, { x: 1260, y: 2090, r: 200 }, { x: 2810, y: 1090, r: 190 }, { x: 1500, y: 2290, r: 180 },
      { x: 250, y: 1990, r: 100 }, { x: 850, y: 1960, r: 120 }, { x: 600, y: 730, r: 120 }, { x: 2150, y: 650, r: 120 });

    /* --- generadores (objetivos) --- */
    m.mech = [
      { id: 'molino', name: 'Molino de Miel', x: 590, y: 770, type: 'timing' },
      { id: 'cueva', name: 'Eco de la Cueva', x: 2650, y: 1090, type: 'wires' },
      { id: 'ruinas', name: 'Ruinas Antiguas', x: 1260, y: 2020, type: 'memory' },
      { id: 'taller', name: 'Taller del Puente', x: 2160, y: 700, type: 'timing' },
    ];
    for (const g of m.mech) {
      m.addProp('generator', 0, g.x, g.y); m.col.rect(g.x - 30, g.y - 36, 60, 34, { opaque: false });
      m.lights.push({ x: g.x, y: g.y - 40, r: 130, color: '#ffbe5a', a: 0.55, glow: 0.12, gen: g });
    }

    /* --- árboles (bosque) --- */
    step(0.3, 'Plantando bosque...');
    const trees = m.trees = [], tg = {};
    const near = (x, y, rad) => { const cx = Math.floor(x / 64), cy = Math.floor(y / 64), n = Math.ceil(rad / 64); for (let j = -n; j <= n; j++) for (let i = -n; i <= n; i++) { const l = tg[(cx + i) + ',' + (cy + j)]; if (l) for (const t of l) if (Math.hypot(t.x - x, t.y - y) < rad) return true; } return false; };
    const blockedFor = (x, y) => {
      for (const c of m.clear) if (Math.hypot(x - c.x, y - c.y) < c.r) return true;
      for (const p of m.paths) if (distPoly(p.pts, x, y) < p.w / 2 + 26) return true;
      if (distPoly(m.river, x, y) < RW / 2 + 36) return true;
      for (const b of m.bridges) if (Math.abs(y - b.y) < 90 && Math.abs(x - b.x) < 150) return true;
      return false;
    };
    for (let i = 0; i < 16000; i++) {
      const x = rnd() * W, y = rnd() * H;
      const edge = Math.min(x, y, W - x, H - y), f = m.forest(x, y);
      let dens = U.clamp(f * 0.9 + (edge < 220 ? 0.6 : 0), 0, 1);
      if (edge < 90) dens = 1;
      const spacing = U.lerp(170, 42, dens);
      if (rnd() > 0.15 + dens) continue;
      if (blockedFor(x, y) || near(x, y, spacing)) continue;
      const cold = x < 900 || y < 520 || y > 2150;
      const r = rnd();
      const kind = r < (cold ? 0.55 : 0.2) ? 'tree_pine' : r < (cold ? 0.7 : 0.45) ? 'tree_birch' : 'tree_oak';
      const t = { x, y, kind, v: Math.floor(rnd() * 3) };
      trees.push(t); (tg[Math.floor(x / 64) + ',' + Math.floor(y / 64)] = tg[Math.floor(x / 64) + ',' + Math.floor(y / 64)] || []).push(t);
    }
    for (const t of trees) {
      m.addProp(t.kind, t.v, t.x, t.y);
      m.col.circle(t.x, t.y - 2, 9, { opaque: false }); m.col.circle(t.x, t.y - 18, 20, { solid: false, opaque: true });
    }
    // árboles secos alrededor de la guarida
    for (let i = 0; i < 9; i++) { const a = rnd() * PI2, d = 210 + rnd() * 60, x = 1500 + Math.cos(a) * d, y = 250 + Math.sin(a) * d * 0.7; if (y > 40 && !blockedFor(x, y) || (y > 40 && Math.hypot(x - 1500, y - 250) > 200)) { m.addProp('tree_dead', i % 2, x, y); m.col.circle(x, y - 2, 9); } }

    /* --- arbustos, rocas, cañas --- */
    step(0.6, 'Decorando...');
    let placed = 0;
    for (let i = 0; i < 4000 && placed < 120; i++) {
      const x = rnd() * W, y = rnd() * H;
      if (blockedFor(x, y) || near(x, y, 38) || m.col.circleHits(x, y, 26)) continue;
      const r = rnd();
      if (r < 0.5) m.addProp(rnd() < 0.5 ? 'bush_berry' : 'bush', Math.floor(rnd() * 3), x, y), m.col.circle(x, y - 6, 14, { solid: true });
      else if (r < 0.85) { const k = rnd() < 0.6 ? 'rock_s' : 'rock_m'; m.addProp(k, Math.floor(rnd() * 3), x, y); m.col.circle(x, y - 8, k === 'rock_s' ? 14 : 22); }
      else { m.addProp('rock_l', Math.floor(rnd() * 3), x, y); m.col.circle(x, y - 14, 38, { opaque: true }); }
      placed++;
    }
    for (let i = 0; i < 60; i++) { const q = m.river[Math.floor(rnd() * m.river.length)], sg = rnd() < 0.5 ? -1 : 1; const x = q.x + sg * (RW / 2 + 10 + rnd() * 10), y = q.y + rnd() * 20; if (!m.bridges.some((b) => Math.abs(y - b.y) < 110)) m.addProp('reed', 0, x, y); }
    // troncos y bosque secreto
    for (const l of [[900, 560], [2500, 1700], [600, 1820]]) { m.addProp('log', 0, l[0], l[1]); m.col.rect(l[0] - 26, l[1] - 16, 52, 14); }

    /* --- escondites (arbustos y barriles marcados) --- */
    const hides = [[1080, 1010], [1260, 1090], [1760, 1090], [1950, 1010], [1050, 1420], [1620, 1500], [1230, 1750], [1800, 1760], [740, 1180], [920, 1760], [2140, 1040], [1380, 2010], [570, 880], [2560, 1380], [1640, 2060], [2700, 1400], [1360, 560], [1640, 560]];
    m._hidePending = hides;

    /* --- colisiones listas → navegación --- */
    step(0.75, 'Calculando rutas...');
    m.gate.door.active = false;
    m.nav = new LK.Nav(m.col, 24, 15);
    m.gate.door.active = true;
    for (const h of hides) {
      const s = m.snap({ x: h[0], y: h[1] });
      m.addProp('bush_flower', 0, s.x, s.y, { hide: true });
      m.hiding.push({ x: s.x, y: s.y, occupant: null, r: 54 });
    }
    m.addProp('barrel', 0, 1100, 1700); m.hiding.push({ x: 1100, y: 1700, occupant: null, r: 54 });
    m.spawns.survivors = [P(1200, 1130), P(1830, 1230), P(1500, 1430), P(780, 1250), P(1700, 880), P(1250, 1600), P(1100, 1500)].map((p) => m.snap(p));
    m.spawns.hunter = m.snap(P(1500, 300));
    m.spawns.adventure = m.snap(P(1500, 1270));
    for (const g of m.mech) { const s = m.snap({ x: g.x, y: g.y + 56 }); g.sx = s.x; g.sy = s.y; }
    m.npcSpots = [
      ['mielina', 1420, 1280], ['chispa', 1640, 1290], ['colmillo', 1400, 2250], ['lia', 1320, 1440], ['pipa', 950, 1890], ['aurelio', 1250, 1010],
      ['kasim', 1700, 1440], ['cascaron', 1950, 650], ['osito1', 1560, 1260], ['osita2', 1160, 1010], ['abeja1', 1500, 1700],
    ].map((n) => { const s = m.snap({ x: n[1], y: n[2] }); return { id: n[0], x: s.x, y: s.y }; });
    m.chests = [[430, 780], [1650, 1650], [1350, 2150], [2700, 1190], [800, 520], [250, 2040]].map((c, i) => { const s = m.snap({ x: c[0], y: c[1] }); m.addProp('chest_c', 0, s.x, s.y, { draw: 'chest' }); return { x: s.x, y: s.y, open: false, coins: 40 + i * 12, prop: m.props[m.props.length - 1] }; });
    m.docs = [{ id: 'pagina1', x: 600, y: 640 }, { id: 'pagina2', x: 2100, y: 640 }, { id: 'pagina3', x: 1180, y: 2130 }].map((d) => Object.assign(d, m.snap(d)));
    // frascos de miel
    const jr = U.rng(777);
    for (let i = 0; i < 300 && m.jars.length < 16; i++) {
      const x = 300 + jr() * 2600, y = 300 + jr() * 1800;
      if (m.nav.free(Math.floor(x / 24), Math.floor(y / 24)) && distPoly(m.river, x, y) > 100) m.jars.push({ x, y, got: false });
    }
    { const bi = m.ops.findIndex((o) => o.bbox[0] === 2200 && o.bbox[1] === 600); m.ops.push(m.ops.splice(bi, 1)[0]); }
    step(0.9, 'Pintando el suelo...');
    m.buildMinimap();
    return m;
  }

  /* ================================================================== registro */
  LK.Maps = {
    defs: [
      { id: 'bear', name: 'Aldea Oso', desc: 'Casas, plaza, puentes, bosques y cuevas.', build: buildBear, ready: true },
      { id: 'turtle', name: 'Aldea Tortuga', desc: 'Playas, palmeras, ríos y templos.', ready: false },
      { id: 'snow', name: 'Valle Nevado', desc: 'Cabañas, montañas y cuevas congeladas.', ready: false },
      { id: 'desert', name: 'Desierto Antiguo', desc: 'Ruinas, pirámides y oasis.', ready: false },
      { id: 'hive', name: 'La Colmena', desc: 'Panales, túneles y cámaras de miel.', ready: false },
    ],
    cache: {},
    build(id, progress) {
      if (this.cache[id]) { this.cache[id].reset(); return this.cache[id]; }
      const d = this.defs.find((q) => q.id === id);
      if (!d || !d.build) throw new Error('Mapa no disponible: ' + id);
      return (this.cache[id] = d.build(progress));
    },
  };
  LK.MapWorld = MapWorld;
})();

;
/* save.js — datos del jugador en localStorage (con migración y protección ante fallos). */
(function () {
  'use strict';
  const LK = window.LK;
  const KEY = 'lostkingdoms_save_v1';

  const defaults = () => ({
    v: 1, name: 'Jugador', coins: 150, selected: 'bram', hunterSel: 'vigia',
    xp: {}, unlocked: ['bram', 'zumi', 'tobi', 'rodolfo', 'trebol', 'pipo'],
    hats: {}, ownedHats: ['none'], ownedTitles: ['novato'], title: 'novato', ownedEffects: ['none'], effect: 'none',
    stats: { matches: 0, wins: 0, escapes: 0, captures: 0, hits: 0, playtime: 0 },
    adv: { stage: 0, talked: [], docs: [], jars: [], chests: [], done: false, seenIntro: false },
    options: { master: 0.8, music: 0.55, sfx: 0.8, fps: false, touch: 'auto', quality: 'high', zoom: 1, duration: 240, role: 'survivor' },
  });

  const Save = (LK.Save = {
    data: defaults(),
    load() {
      try {
        const raw = localStorage.getItem(KEY);
        if (raw) {
          const d = JSON.parse(raw), def = defaults();
          this.data = Object.assign(def, d);
          this.data.options = Object.assign(def.options, d.options || {});
          this.data.stats = Object.assign(def.stats, d.stats || {});
          this.data.adv = Object.assign(def.adv, d.adv || {});
        }
      } catch (e) { this.data = defaults(); }
      return this.data;
    },
    save() { try { localStorage.setItem(KEY, JSON.stringify(this.data)); } catch (e) { /* almacenamiento no disponible */ } },
    reset() { this.data = defaults(); this.save(); },
    addCoins(n) { this.data.coins = Math.max(0, this.data.coins + Math.round(n)); },
    /** devuelve true si el personaje sube de nivel */
    addXp(id, n) {
      const before = LK.Prog.level(this.data.xp[id] || 0).level;
      this.data.xp[id] = (this.data.xp[id] || 0) + Math.round(n);
      return LK.Prog.level(this.data.xp[id]).level > before;
    },
    level(id) { return LK.Prog.level(this.data.xp[id] || 0); },
    hasChar(id) { const c = LK.Characters.get(id); return !!c && (c.unlock === 0 || this.data.unlocked.includes(id)); },
    hatFor(id) { return this.data.hats[id] || 'none'; },
    buy(kind, id, price) {
      const list = kind === 'hat' ? this.data.ownedHats : kind === 'title' ? this.data.ownedTitles : kind === 'effect' ? this.data.ownedEffects : this.data.unlocked;
      if (list.includes(id)) return true;
      if (this.data.coins < price) return false;
      this.data.coins -= price; list.push(id); this.save(); return true;
    },
  });
})();

;
/* audio.js — música y efectos desde archivos externos (assets/music, assets/sounds).
   Usa elementos <audio>, que funcionan también al abrir index.html desde el disco.
   Para reemplazar un sonido basta con sustituir el archivo (o editar MANIFEST). Si un
   archivo falta, se usa un pequeño sintetizador de respaldo. */
(function () {
  'use strict';
  const LK = window.LK, U = LK.U;

  const MANIFEST = {
    sfx: {
      step: ['assets/sounds/step1.wav', 'assets/sounds/step2.wav', 'assets/sounds/step3.wav'],
      interact: ['assets/sounds/interact.wav'], pickup: ['assets/sounds/pickup.wav'], hit: ['assets/sounds/hit.wav'], swing: ['assets/sounds/swing.wav'],
      dash: ['assets/sounds/dash.wav'], pulse: ['assets/sounds/pulse.wav'], ability: ['assets/sounds/ability.wav'], heal: ['assets/sounds/heal.wav'],
      shield: ['assets/sounds/shield.wav'], gen_done: ['assets/sounds/gen_done.wav'], gate_open: ['assets/sounds/gate_open.wav'], capture: ['assets/sounds/capture.wav'],
      ui_click: ['assets/sounds/ui_click.wav'], ui_hover: ['assets/sounds/ui_hover.wav'], mg_ok: ['assets/sounds/mg_ok.wav'], mg_fail: ['assets/sounds/mg_fail.wav'],
      heartbeat: ['assets/sounds/heartbeat.wav'], escape: ['assets/sounds/escape.wav'], hide: ['assets/sounds/hide.wav'], dialog: ['assets/sounds/dialog.wav'],
    },
    music: { menu: 'assets/music/menu.wav', bear: 'assets/music/bear_village.wav', chase: 'assets/music/chase.wav', victory: 'assets/music/victory.wav', defeat: 'assets/music/defeat.wav' },
    ambient: { wind: 'assets/sounds/ambient_wind.wav' },
  };

  const pools = {}, tracks = {}, broken = {};
  let unlocked = false, pending = null, cur = null, curName = '', fade = [], ambient = null, ctxA = null;
  const A = (LK.Audio = {
    master: 0.8, music: 0.55, sfxVol: 0.8, lx: 0, ly: 0, manifest: MANIFEST, enabled: true,
    setVolumes(m, mu, s) { this.master = m; this.music = mu; this.sfxVol = s; applyMusicVol(); },
    setListener(x, y) { this.lx = x; this.ly = y; },
    unlock() {
      if (unlocked) return; unlocked = true;
      if (pending) { const p = pending; pending = null; this.playMusic(p.name, p.opts); }
    },
    /** efecto de sonido; o = {x,y,vol,rate} (x,y activan atenuación por distancia) */
    sfx(name, o) {
      if (!unlocked || !this.enabled) return;
      let vol = (o && o.vol !== undefined ? o.vol : 1) * this.sfxVol * this.master;
      if (o && typeof o.x === 'number' && o.noDist !== true) { const d = Math.hypot(o.x - this.lx, o.y - this.ly); vol *= U.clamp(1 - d / 760, 0, 1) ** 1.3; }
      if (vol < 0.015) return;
      const files = MANIFEST.sfx[name]; if (!files) return;
      const idx = Math.floor(Math.random() * files.length), src = files[idx];
      if (broken[src]) return synth(name, vol);
      const pool = pools[src] || (pools[src] = []);
      let a = pool.find((e) => e.ended || e.paused);
      if (!a && pool.length < 4) { a = new Audio(src); a.preload = 'auto'; a.onerror = () => { broken[src] = true; }; pool.push(a); }
      if (!a) return;
      try { a.volume = Math.min(1, vol); a.playbackRate = (o && o.rate) || (0.94 + Math.random() * 0.12); a.currentTime = 0; const pr = a.play(); if (pr && pr.catch) pr.catch(() => {}); } catch (e) { /* ignorar */ }
    },
    playMusic(name, opts) {
      opts = opts || {};
      if (!unlocked) { pending = { name, opts }; return; }
      if (name === curName) return;
      const src = MANIFEST.music[name];
      if (cur) fade.push({ a: cur, v: volTarget() > 0 ? cur.volume / volTarget() : 1, to: 0, kill: true, speed: 0.9 });
      curName = name; cur = null;
      if (!src) return;
      let a = tracks[name];
      if (!a) { a = tracks[name] = new Audio(src); a.preload = 'auto'; a.onerror = () => { broken[src] = true; }; }
      a.loop = !opts.once; a.currentTime = 0; a.volume = 0;
      const pr = a.play(); if (pr && pr.catch) pr.catch(() => {});
      cur = a; fade = fade.filter((f) => f.a !== a); fade.push({ a, v: 0, to: 1, speed: opts.fast ? 2 : 0.7 });
    },
    stopMusic() { this.playMusic(null); },
    update(dt) {
      for (let i = fade.length - 1; i >= 0; i--) {
        const f = fade[i], d = f.to - f.v, st = f.speed * dt;
        f.v = Math.abs(d) <= st ? f.to : f.v + Math.sign(d) * st;
        f.a.volume = U.clamp(f.v * volTarget(), 0, 1);
        if (f.v === f.to) { if (f.kill) f.a.pause(); fade.splice(i, 1); }
      }
    },
    setMusicDuck(m) { /* reducir música (p. ej. en pausa) */ if (cur) cur.volume = U.clamp(volTarget() * m, 0, 1); },
  });
  function volTarget() { return A.music * A.master; }
  function applyMusicVol() { if (cur) cur.volume = U.clamp(volTarget(), 0, 1); }

  /* respaldo: pequeños pitidos sintetizados */
  function synth(name, vol) {
    try {
      ctxA = ctxA || new (window.AudioContext || window.webkitAudioContext)();
      const o = ctxA.createOscillator(), g = ctxA.createGain(), f = { hit: 120, swing: 300, pulse: 90, step: 160 }[name] || 520;
      o.type = 'triangle'; o.frequency.value = f; g.gain.value = vol * 0.25;
      g.gain.exponentialRampToValueAtTime(0.0001, ctxA.currentTime + 0.18); o.connect(g); g.connect(ctxA.destination); o.start(); o.stop(ctxA.currentTime + 0.2);
    } catch (e) { /* sin audio */ }
  }

  ['pointerdown', 'keydown', 'touchstart'].forEach((ev) => window.addEventListener(ev, () => A.unlock(), { passive: true }));
  LK.Events.on('step', (a) => { if (a.team === 'npc') return; A.sfx('step', { x: a.x, y: a.y, vol: a.team === 'hunter' ? 0.9 : a.status && a.status.silent > 0 ? 0.05 : a.running ? 0.55 : 0.32 }); });
})();

;
/* player.js — actor genérico (jugador, IA, cazador, NPC) y controlador del jugador local.
   Todos comparten el mismo modelo: un controlador rellena `intent` y el actor ejecuta. */
(function () {
  'use strict';
  const LK = window.LK, U = LK.U, Draw = LK.Draw;
  let uid = 1;

  const BASE_WALK = 140, RUN_MUL = 1.48;

  class Actor {
    constructor(o) {
      this.id = uid++;
      this.def = LK.Characters.get(o.charId);
      this.charId = o.charId;
      this.name = o.name || this.def.name;
      this.team = o.team || this.def.team || 'npc'; // 'survivor' | 'hunter' | 'npc'
      this.x = o.x || 0; this.y = o.y || 0; this.r = this.team === 'hunter' ? 13 : 11;
      this.vx = 0; this.vy = 0; this.angle = Math.PI / 2; this.dir = 2; this.animT = Math.random() * 5; this.stepDist = 0;
      this.hat = o.hat || 'none';
      const st = this.def.stats || { speed: 0.9, stamina: 60, hp: 50, recovery: 1 };
      this.walkSpeed = BASE_WALK * st.speed; this.runMul = this.team === 'hunter' ? 1 : RUN_MUL;
      this.maxStamina = st.stamina; this.stamina = st.stamina; this.staminaDrain = 22; this.staminaRegen = 15 / st.recovery; this.staminaDelay = 0; this.exhausted = false;
      this.maxHp = st.hp; this.hp = st.hp; this.recovery = st.recovery;
      this.status = {}; this.cd = { primary: 0, secondary: 0 }; this.cdMax = { primary: 1, secondary: 1 };
      this.intent = { mx: 0, my: 0, sprint: false, primaryP: false, secondaryP: false, interactP: false, contextP: false, interact: false };
      this.state = 'alive'; // alive | captured | escaped
      this.hideSpot = null; this.isPlayer = !!o.isPlayer; this.ctrl = o.ctrl || null; this.isBot = !!o.isBot;
      this.score = { repair: 0, heal: 0, hits: 0, captures: 0, sabotage: 0, reveals: 0, escape: 0, survive: 0, total: 0 };
      this.act = null; this.actFrame = -1; this.lockMove = false; this.forceVel = null; this.canMove = true;
      const sc = this.def.scale || 1;
      this.spec = { id: this.def.id, species: this.def.species, pal: this.def.pal, kit: this.def.kit, hat: this.hat, scale: sc };
      this.atlas = LK.Sprites.atlas(this.spec);
      this.color = o.color || '#ffffff';
      this.moving = false; this.running = false; this.speedNow = 0; this.blocked = false;
      this.glowT = 0;
    }
    get abilities() { return this.def.abilities || []; }
    get alive() { return this.state === 'alive'; }
    speedMul() {
      const s = this.status; let m = 1;
      if (s.haste > 0) m *= 1.55;
      if (s.hitboost > 0) m *= 1.3;
      if (s.slow > 0) m *= 0.55;
      if (s.recover > 0) m *= 0.62;
      if (s.ally > 0) m *= 1.2;
      if (s.working > 0) m *= 0.0;
      if (this.hideSpot) m *= 0;
      return m;
    }
    hasStatus(n) { return this.status[n] > 0; }
    setStatus(n, t) { this.status[n] = Math.max(this.status[n] || 0, t); }
    /** ¿el espectador puede verlo ahora mismo? */
    visibleTo(viewer, world) {
      if (!viewer || viewer === this) return true;
      if (this.status.revealed > 0) return true;
      const d = Math.hypot(this.x - viewer.x, this.y - viewer.y);
      let rad = viewer.sight || 380;
      if (this.hideSpot) rad = 50; else if (this.status.camo > 0) rad = 90; else if (this.status.silent > 0) rad = Math.min(rad, 210);
      if (d > rad) return false;
      return d < 60 || world.hasLOS(viewer.x, viewer.y, this.x, this.y);
    }
    update(dt, game) {
      const it = this.intent;
      if (this.ctrl) this.ctrl.think(this, game, dt);
      // temporizadores
      for (const k in this.status) { if (this.status[k] > 0) { this.status[k] -= dt; if (this.status[k] <= 0) this.status[k] = 0; } }
      this.cd.primary = Math.max(0, this.cd.primary - dt); this.cd.secondary = Math.max(0, this.cd.secondary - dt);
      if (this.state !== 'alive') { this.intent.mx = this.intent.my = 0; return; }
      if (this.status.regen > 0) this.hp = Math.min(this.maxHp, this.hp + 6 * dt);
      // habilidades
      if (it.primaryP) LK.Abilities.tryUse(this, 0, game);
      if (it.secondaryP) LK.Abilities.tryUse(this, 1, game);
      // acciones con duración (ataque)
      this.faceOverride = null;
      if (this.act) {
        this.act.t += dt;
        if (this.act.update) this.act.update(this, game, dt);
        const f = this.act.t / this.act.dur;
        this.actFrame = f < 0.45 ? 0 : 1;
        if (this.act.t >= this.act.dur) { this.act = null; this.actFrame = -1; }
      }
      if (this.forceVel && (this.forceVel.t -= dt) <= 0) this.forceVel = null;
      this.canMove = !this.hideSpot && !(this.act && this.act.root);
      if (this.hideSpot) { it.mx = it.my = 0; }
      LK.Movement.update(this, dt, game.world.col);
    }
    draw(ctx, game, o) {
      o = o || {};
      if (this.state === 'captured' || this.state === 'escaped') return;
      if (this.hideSpot) return;
      const alpha = o.alpha !== undefined ? o.alpha : (this.status.camo > 0 ? 0.38 : this.status.ghost > 0 ? 0.55 : 1);
      Draw.shadow(ctx, this.x, this.y + 2, 17 * (this.def.scale || 1), 7 * (this.def.scale || 1), 0.4 * alpha);
      if (this.status.shield > 0) { ctx.strokeStyle = 'rgba(120,220,255,.8)'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.ellipse(this.x, this.y - 18, 22, 28, 0, 0, U.PI2); ctx.stroke(); ctx.fillStyle = 'rgba(120,220,255,.14)'; ctx.fill(); }
      if (this.status.taunt > 0) { Draw.glow(ctx, this.x, this.y - 16, 46, '#ff6a3a', 0.35); }
      if (this.status.regen > 0 || this.status.turbo > 0) Draw.glow(ctx, this.x, this.y - 16, 34, this.status.regen > 0 ? '#7affb0' : '#ffd23f', 0.3);
      const bob = this.status.working > 0 ? Math.sin(game.time * 12) * 1 : 0;
      LK.Sprites.draw(ctx, this.atlas, this.x, this.y + bob, this.dir, LK.Sprites.frameFor(this), { alpha });
      if (this.hasStatus('hitflash')) { ctx.globalAlpha = 0.5 * Math.min(1, this.status.hitflash * 4); ctx.fillStyle = '#ff4040'; ctx.beginPath(); ctx.arc(this.x, this.y - 20, 18, 0, U.PI2); ctx.fill(); ctx.globalAlpha = 1; }
    }
  }

  /* controlador del jugador local: traduce la entrada en intención */
  const PlayerController = {
    think(a, game) {
      const s = LK.Input.state, it = a.intent;
      const lock = game.inputLocked && game.inputLocked();
      it.mx = lock ? 0 : s.mx; it.my = lock ? 0 : s.my; it.sprint = lock ? false : s.sprint;
      it.primaryP = !lock && s.primaryP; it.secondaryP = !lock && s.secondaryP;
      it.interactP = !lock && s.interactP; it.contextP = !lock && s.contextP; it.interact = !lock && s.interact;
    },
  };

  LK.Actor = Actor;
  LK.PlayerController = PlayerController;
})();

;
/* abilities.js — habilidades de supervivientes y cazadores.
   `game` debe ofrecer: actors, world, time, hurt(), heal(), traps, decoys, radarUntil, sfx(). */
(function () {
  'use strict';
  const LK = window.LK, U = LK.U, Particles = LK.Particles;

  const near = (game, a, rad, pred) => game.actors.filter((o) => o !== a && o.alive && !o.hideSpot && Math.hypot(o.x - a.x, o.y - a.y) < rad && (!pred || pred(o)));

  const defs = {
    /* ---------- supervivientes ---------- */
    burst: { name: 'Impulso', icon: 'bolt', cd: 18, desc: 'Gran aceleración durante 2,6 s.',
      use(a, g) { a.setStatus('haste', 2.6); a.stamina = a.maxStamina; Particles.burst(a.x, a.y, 14, { color: ['#ffd23f', '#fff1a8'], kind: 'spark', additive: true, vz0: 10, vz1: 40 }); g.sfx('ability', a); } },
    silent: { name: 'Pisada silenciosa', icon: 'foot', cd: 24, desc: 'Durante 5 s el cazador solo te ve muy de cerca.',
      use(a, g) { a.setStatus('silent', 5); Particles.ring(a.x, a.y, 40, '#bdb2ff', 0.6); g.sfx('ability', a); } },
    heal: { name: 'Cura dulce', icon: 'heart', cd: 20, desc: 'Cura 40 de vida al aliado herido más cercano (o a ti).',
      use(a, g) {
        const allies = near(g, a, 150, (o) => o.team === 'survivor' && o.hp < o.maxHp);
        allies.sort((p, q) => p.hp / p.maxHp - q.hp / q.maxHp);
        const t = allies[0] || (a.hp < a.maxHp ? a : null);
        if (!t) return false;
        g.heal(t, 40, a); Particles.ring(t.x, t.y, 36, '#7affb0', 0.7, { fill: true }); g.sfx('heal', a);
      } },
    regen: { name: 'Néctar de recuperación', icon: 'drop', cd: 32, desc: 'Aura que regenera vida a los aliados cercanos durante 8 s.',
      use(a, g) {
        a.setStatus('regen', 8);
        for (const o of near(g, a, 230, (o) => o.team === 'survivor')) o.setStatus('regen', 8);
        Particles.ring(a.x, a.y, 230, '#ffd23f', 0.9, { fill: true }); g.sfx('heal', a);
      } },
    turbo: { name: 'Turbo', icon: 'wrench', cd: 30, desc: 'Repara el doble de rápido durante 8 s.',
      use(a, g) { a.setStatus('turbo', 8); Particles.burst(a.x, a.y, 12, { color: ['#ffd23f', '#ff9a3a'], kind: 'spark', additive: true }); g.sfx('ability', a); } },
    honeytrap: { name: 'Trampa de miel', icon: 'trap', cd: 22, desc: 'Deja una charca pegajosa que ralentiza y delata al cazador.',
      use(a, g) {
        const mine = g.traps.filter((t) => t.owner === a);
        if (mine.length >= 2) { const o = mine[0]; g.traps.splice(g.traps.indexOf(o), 1); }
        g.traps.push({ x: a.x, y: a.y, r: 36, life: 45, owner: a, t: 0 });
        Particles.burst(a.x, a.y, 10, { color: ['#ffb21f', '#ffd25a'], vz0: 20, vz1: 60 }); g.sfx('ability', a);
      } },
    shield: { name: 'Escudo', icon: 'shield', cd: 26, desc: 'Bloquea el próximo golpe (hasta 5 s).',
      use(a, g) { a.setStatus('shield', 5); Particles.ring(a.x, a.y, 34, '#8fe0ff', 0.6, { fill: true }); g.sfx('ability', a); } },
    taunt: { name: 'Grito guardián', icon: 'horn', cd: 34, desc: 'Atrae al cazador y acelera a los aliados cercanos.',
      use(a, g) {
        a.setStatus('taunt', 4);
        for (const o of near(g, a, 320, (o) => o.team === 'survivor')) o.setStatus('ally', 4);
        Particles.ring(a.x, a.y, 320, '#ff7a3a', 0.8); g.camera && g.camera.addShake(3); g.sfx('ability', a);
      } },
    leap: { name: 'Salto ágil', icon: 'leap', cd: 14, desc: 'Salto veloz hacia delante. Eres intocable mientras dura.',
      use(a, g) {
        const sp = 400; a.forceVel = { x: Math.cos(a.angle) * sp, y: Math.sin(a.angle) * sp, t: 0.27 }; a.setStatus('ghost', 0.34);
        Particles.burst(a.x, a.y, 10, { color: 'rgba(230,220,200,.7)', soft: true, vz0: 5, vz1: 25, g: 40 }); g.sfx('dash', a);
      } },
    radar: { name: 'Radar de orejas', icon: 'eye', cd: 30, desc: 'Todo el equipo ve la posición del cazador durante 6 s.',
      use(a, g) { g.radarUntil = g.time + 6; Particles.ring(a.x, a.y, 120, '#7ad4ff', 0.9); g.sfx('pulse', a); g.toast && g.toast('📡 ' + a.name + ' detecta al cazador', undefined, 'survivor'); } },
    decoy: { name: 'Señuelo', icon: 'decoy', cd: 28, desc: 'Deja un muñeco ruidoso que distrae al cazador 6 s.',
      use(a, g) { g.decoys.push({ x: a.x + Math.cos(a.angle) * 30, y: a.y + Math.sin(a.angle) * 30, life: 6, owner: a, spec: a.spec }); Particles.burst(a.x, a.y, 8, { color: '#ffe9a8', kind: 'star', additive: true }); g.sfx('ability', a); } },
    camo: { name: 'Camuflaje', icon: 'leaf', cd: 26, desc: 'Casi invisible durante 3,5 s.',
      use(a, g) { a.setStatus('camo', 3.5); Particles.burst(a.x, a.y, 10, { color: ['#7bc043', '#4f9a3c'], kind: 'leaf', vz0: 10, vz1: 40 }); g.sfx('ability', a); } },

    /* ---------- cazador ---------- */
    claw: { name: 'Zarpazo', icon: 'claw', cd: 1.15, hunter: true, desc: 'Ataque con embestida corta. 3 golpes capturan a un superviviente.',
      use(a, g) {
        a.act = { t: 0, dur: 0.42, root: false, hit: false, update(self, game) {
          if (!this.hit && this.t >= 0.15) {
            this.hit = true; LK.Abilities.clawHit(self, game);
          }
        } };
        a.forceVel = { x: Math.cos(a.angle) * 300, y: Math.sin(a.angle) * 300, t: 0.2 };
        g.sfx('swing', a);
      } },
    pulse: { name: 'Pulso ámbar', icon: 'pulse', cd: 22, hunter: true, desc: 'Revela a los supervivientes cercanos (también a los escondidos) durante 3 s.',
      use(a, g) {
        let n = 0;
        for (const o of g.actors) {
          if (o.team !== 'survivor' || !o.alive) continue;
          const d = Math.hypot(o.x - a.x, o.y - a.y);
          if (d < (o.hideSpot ? 260 : 470)) { o.setStatus('revealed', 3.2); n++; }
        }
        a.score.reveals += n; if (n) g.addScore(a, 'reveals', n * 10);
        Particles.ring(a.x, a.y, 470, '#ffb21f', 1.0, { w: 5, fill: true }); Particles.ring(a.x, a.y, 330, '#ffd25a', 0.8);
        g.sfx('pulse', a); g.camera && g.camera.addShake(2);
        g.pulses.push({ x: a.x, y: a.y, t: 0 });
      } },
    /* ---------- aventura ---------- */
    swipe: { name: 'Zarpazo', icon: 'claw', cd: 0.55, desc: 'Ataque cuerpo a cuerpo.',
      use(a, g) { a.act = { t: 0, dur: 0.3, update(self, game) { if (!this.hit && this.t > 0.1) { this.hit = true; game.playerSwipe && game.playerSwipe(self); } } }; g.sfx('swing', a); } },
  };

  LK.Abilities = {
    defs,
    tryUse(a, slot, game) {
      const ids = a.abilityIds || a.abilities, id = ids[slot];
      const def = defs[id]; if (!def) return false;
      const key = slot === 0 ? 'primary' : 'secondary';
      if (a.cd[key] > 0 || !a.alive || a.hideSpot || (a.act && slot === 0) || a.status.stun > 0 || (a.busy && a.busy())) return false;
      if (def.use(a, game) === false) return false;
      const cd = def.hunter ? def.cd : def.cd * a.recovery;
      a.cd[key] = a.cdMax[key] = cd;
      return true;
    },
    /** golpe del cazador: cono frontal; el escudo y el salto lo anulan */
    clawHit(h, game) {
      let hitAny = false;
      for (const o of game.actors) {
        if (o.team !== 'survivor' || !o.alive || o.hideSpot) continue;
        const dx = o.x - h.x, dy = o.y - h.y, d = Math.hypot(dx, dy);
        if (d > 70 + o.r) continue;
        if (Math.abs(U.angleDiff(h.angle, Math.atan2(dy, dx))) > 1.0 && d > 24) continue;
        if (o.status.ghost > 0) continue;
        if (o.status.shield > 0) { o.status.shield = 0; Particles.ring(o.x, o.y, 40, '#8fe0ff', 0.5, { fill: true }); game.sfx('shield', o); h.setStatus('recover', 0.5); h.cd.primary = 1.6; hitAny = true; continue; }
        game.hurt(o, 34, h); hitAny = true;
      }
      if (hitAny) { h.cd.primary = Math.max(h.cd.primary, 1.7); h.setStatus('recover', 0.55); }
      else { h.setStatus('recover', 0.18); }
    },
  };
})();

;
/* objectives.js — mecanismos (generadores de miel), progreso compartido y minijuegos. */
(function () {
  'use strict';
  const LK = window.LK, U = LK.U, Particles = LK.Particles, Draw = LK.Draw;
  const AI_RATE = 100 / 68; // % por segundo de un superviviente IA trabajando

  class Mechanism {
    constructor(def) {
      Object.assign(this, def);
      this.progress = 0; this.done = false; this.sabotaged = 0; this.workers = 0; this.alert = 0; this.lastWork = -99; this.parts = 0;
    }
    add(amount, actor, game) {
      if (this.done) return;
      const before = this.progress;
      this.progress = Math.min(100, this.progress + amount);
      if (actor) { actor.score.repair += this.progress - before; }
      this.lastWork = game.time;
      if (this.progress >= 100) { this.done = true; game.onMechanismDone(this, actor); }
    }
    /** trabajo continuo de un superviviente (IA) */
    work(actor, dt, game) {
      let rate = AI_RATE * (actor.def.cls === 'engineer' ? 1.35 : 1) * (actor.status.turbo > 0 ? 2 : 1);
      this.add(rate * dt, actor, game);
      this.workers++;
      if (Math.random() < dt * 6) Particles.add({ kind: 'spark', x: this.x + U.rand(-16, 16), y: this.y - 20, z: 20, vx: U.rand(-30, 30), vy: U.rand(-10, 10), vz: U.rand(30, 70), g: 200, life: 0.5, size: 2, color: '#ffd25a', additive: true });
    }
    sabotage(game, hunter) {
      if (this.done) return false;
      this.progress = Math.max(0, this.progress - 30);
      this.alert = 3;
      Particles.burst(this.x, this.y - 20, 18, { color: ['#ff5a3a', '#ffb21f'], kind: 'spark', additive: true, vz0: 40, vz1: 110 });
      game.sfx('hit', this); game.camera && game.camera.addShake(4);
      return true;
    }
    drawOverlay(ctx, game) {
      const x = this.x, y = this.y;
      const col = this.done ? '#7affb0' : this.alert > 0 ? '#ff5a3a' : '#ffd23f';
      if (this.done) Draw.glow(ctx, x, y - 50, 60, '#7affb0', 0.35 + Math.sin(game.time * 3) * 0.08);
      else if (this.progress > 0) Draw.glow(ctx, x, y - 50, 40, col, 0.18 + Math.sin(game.time * 6) * 0.05);
      // barra
      const w = 54, bx = x - w / 2, by = y - 100;
      ctx.fillStyle = 'rgba(15,10,25,.75)'; Draw.rrect(ctx, bx - 2, by - 2, w + 4, 9, 4); ctx.fill();
      ctx.fillStyle = col; Draw.rrect(ctx, bx, by, Math.max(2, (w * this.progress) / 100), 5, 3); ctx.fill();
      if (this.alert > 0 && Math.floor(game.time * 6) % 2) Draw.text(ctx, '!', x, by - 12, 18, '#ff5a3a');
      if (this.done) Draw.text(ctx, '✓', x, by - 11, 16, '#7affb0');
    }
  }

  /* ------------------------------------------------------------------ minijuegos (DOM) */
  const Minigames = {
    active: null,
    get isOpen() { return !!this.active; },
    open(type, opts) {
      if (this.active) return;
      const root = document.getElementById('minigame-root');
      if (!root) return;
      const panel = U.el('div', 'mg-panel');
      root.innerHTML = ''; root.appendChild(panel); root.classList.add('show');
      const mg = (MAKERS[type] || MAKERS.timing)(panel, (ok) => this.close(ok, false), opts);
      mg.opts = opts; this.active = mg;
      const head = U.el('div', 'mg-head', '<b>' + (opts.title || 'Mecanismo') + '</b><span class="mg-sub">' + mg.sub + '</span>');
      panel.prepend(head);
      const x = U.el('button', 'mg-close', 'Cancelar (Esc)'); x.onclick = () => this.close(false, true); panel.appendChild(x);
      LK.Audio.sfx('ui_click');
    },
    close(ok, cancelled) {
      const mg = this.active; if (!mg) return;
      this.active = null;
      const root = document.getElementById('minigame-root'); root.classList.remove('show'); root.innerHTML = '';
      if (mg.destroy) mg.destroy();
      if (mg.opts && mg.opts.onDone) mg.opts.onDone(ok, cancelled);
    },
    update(dt) { if (this.active && this.active.update) this.active.update(dt); },
    key(e) {
      if (!this.active) return;
      if (e.code === 'Escape') { this.close(false, true); e.preventDefault(); e.stopPropagation(); return; }
      if (this.active.key) { if (this.active.key(e)) { e.preventDefault(); e.stopPropagation(); } }
    },
  };
  window.addEventListener('keydown', (e) => Minigames.key(e), true);

  const MAKERS = {
    /* aguja que hay que detener en la zona verde */
    timing(panel, finish) {
      const track = U.el('div', 'mg-track'), zone = U.el('div', 'mg-zone'), needle = U.el('div', 'mg-needle');
      track.append(zone, needle);
      const info = U.el('div', 'mg-info'), btn = U.el('button', 'mg-big', '¡AHORA! <small>(E / Espacio)</small>');
      panel.append(track, info, btn);
      let p = 0, dir = 1, hits = 0, fails = 0, speed = 0.85, zc = 0.5, zw = 0.18, lock = 0;
      const newZone = () => { zc = U.rand(0.22, 0.78); zw = Math.max(0.1, 0.19 - hits * 0.03); zone.style.left = (zc - zw / 2) * 100 + '%'; zone.style.width = zw * 100 + '%'; };
      const upd = () => { info.innerHTML = 'Aciertos <b>' + hits + '/3</b> · Fallos <b>' + fails + '/3</b>'; };
      const press = () => {
        if (lock > 0) return;
        if (Math.abs(p - zc) <= zw / 2) { hits++; speed += 0.3; track.classList.add('ok'); LK.Audio.sfx('mg_ok'); } else { fails++; track.classList.add('bad'); LK.Audio.sfx('mg_fail'); }
        lock = 0.35; setTimeout(() => track.classList.remove('ok', 'bad'), 250); upd(); newZone();
        if (hits >= 3) setTimeout(() => finish(true), 220); else if (fails >= 3) setTimeout(() => finish(false), 220);
      };
      btn.onpointerdown = (e) => { e.preventDefault(); press(); };
      newZone(); upd();
      return { sub: 'Calibra el motor: detén la aguja en la zona verde', update(dt) { lock = Math.max(0, lock - dt); p += dir * speed * dt; if (p > 1) { p = 1; dir = -1; } if (p < 0) { p = 0; dir = 1; } needle.style.left = p * 100 + '%'; },
        key(e) { if (e.code === 'KeyE' || e.code === 'Space') { press(); return true; } } };
    },
    /* unir cables del mismo color */
    wires(panel, finish) {
      const cols = ['#e0384e', '#3f8fd0', '#ffd23f', '#5fb04a'];
      const right = U.shuffle(cols.slice());
      const wrap = U.el('div', 'mg-wires'), L = U.el('div', 'mg-col'), R = U.el('div', 'mg-col'), info = U.el('div', 'mg-info');
      wrap.append(L, R); panel.append(wrap, info);
      let sel = null, done = 0, fails = 0;
      const mkb = (c, side) => { const b = U.el('button', 'mg-wire'); b.style.setProperty('--c', c); b.dataset.c = c; b.innerHTML = '<i></i>'; (side ? R : L).appendChild(b); return b; };
      cols.forEach((c) => { const b = mkb(c, 0); b.onclick = () => { if (b.classList.contains('done')) return; L.querySelectorAll('.sel').forEach((n) => n.classList.remove('sel')); sel = b; b.classList.add('sel'); LK.Audio.sfx('ui_hover'); }; });
      right.forEach((c) => { const b = mkb(c, 1); b.onclick = () => {
        if (!sel || b.classList.contains('done')) return;
        if (sel.dataset.c === c) { sel.classList.remove('sel'); sel.classList.add('done'); b.classList.add('done'); sel = null; done++; LK.Audio.sfx('mg_ok'); if (done >= 4) setTimeout(() => finish(true), 300); }
        else { fails++; sel.classList.remove('sel'); sel = null; b.classList.add('bad'); setTimeout(() => b.classList.remove('bad'), 300); LK.Audio.sfx('mg_fail'); if (fails >= 3) setTimeout(() => finish(false), 300); }
        info.innerHTML = 'Conectados <b>' + done + '/4</b> · Fallos <b>' + fails + '/3</b>';
      }; });
      info.innerHTML = 'Conectados <b>0/4</b> · Fallos <b>0/3</b>';
      return { sub: 'Une cada cable de la izquierda con su color', key() { return false; } };
    },
    /* repetir una secuencia */
    memory(panel, finish) {
      const SYM = [['✦', '#ffd23f'], ['❖', '#3f8fd0'], ['●', '#e0384e'], ['▲', '#5fb04a']];
      const grid = U.el('div', 'mg-mem'), info = U.el('div', 'mg-info');
      panel.append(grid, info);
      const btns = SYM.map((s, i) => { const b = U.el('button', 'mg-mbtn', s[0] + '<small>' + (i + 1) + '</small>'); b.style.setProperty('--c', s[1]); b.onclick = () => press(i); grid.appendChild(b); return b; });
      const seq = []; for (let i = 0; i < 4; i++) seq.push(U.randi(0, 3));
      let idx = 0, showing = true, fails = 0, st = 0.6, si = 0, over = false;
      const flash = (i) => { btns[i].classList.add('lit'); setTimeout(() => btns[i].classList.remove('lit'), 260); LK.Audio.sfx('ui_hover'); };
      const upd = () => { info.innerHTML = showing ? 'Memoriza la secuencia…' : 'Repite: <b>' + idx + '/' + seq.length + '</b> · Fallos <b>' + fails + '/2</b>'; };
      const press = (i) => {
        if (showing) return;
        flash(i);
        if (seq[idx] === i) { idx++; if (idx >= seq.length) { LK.Audio.sfx('mg_ok'); over = true; setTimeout(() => finish(true), 300); } }
        else { fails++; LK.Audio.sfx('mg_fail'); grid.classList.add('bad'); setTimeout(() => grid.classList.remove('bad'), 300); if (fails >= 2) { over = true; setTimeout(() => finish(false), 300); } else { idx = 0; showing = true; si = 0; st = 0.8; } }
        upd();
      };
      upd();
      return { sub: 'Repite la secuencia de símbolos (clic o teclas 1-4)', update(dt) {
        if (!showing || over) return;
        st -= dt; if (st > 0) return;
        if (si < seq.length) { flash(seq[si]); si++; st = 0.55; } else { showing = false; idx = 0; upd(); }
      }, key(e) { const m = /^Digit([1-4])$/.exec(e.code); if (m) { press(+m[1] - 1); return true; } } };
    },
  };

  LK.Mechanism = Mechanism;
  LK.Minigames = Minigames;
})();

;
/* survivors.js — navegación compartida por la IA y comportamiento de los supervivientes controlados por IA. */
(function () {
  'use strict';
  const LK = window.LK, U = LK.U;

  /* ---------------- seguimiento de rutas ---------------- */
  class PathFollower {
    constructor() { this.path = null; this.i = 0; this.repath = 0; this.tx = -1; this.ty = -1; this.stuck = 0; this.failT = 0; }
    reset() { this.path = null; this.repath = 0; }
    steer(a, game, dt, tx, ty, arriveR) {
      arriveR = arriveR || 18;
      const out = { mx: 0, my: 0, arrived: false, fail: false };
      const d = Math.hypot(tx - a.x, ty - a.y);
      if (d < arriveR) { this.path = null; out.arrived = true; return out; }
      const nav = game.world.nav;
      this.repath -= dt;
      let gx = tx, gy = ty;
      if (d < 360 && nav.walkable(a.x, a.y, tx, ty)) { this.path = null; }
      else {
        if (!this.path || this.repath <= 0 || Math.hypot(tx - this.tx, ty - this.ty) > 90) {
          this.path = nav.findPath(a.x, a.y, tx, ty); this.i = 0; this.repath = 0.9 + Math.random() * 0.5; this.tx = tx; this.ty = ty;
          if (!this.path) { out.fail = true; return out; }
        }
        while (this.i < this.path.length - 1 && Math.hypot(this.path[this.i].x - a.x, this.path[this.i].y - a.y) < 24) this.i++;
        gx = this.path[this.i].x; gy = this.path[this.i].y;
      }
      let dx = gx - a.x, dy = gy - a.y; const L = Math.hypot(dx, dy) || 1;
      out.mx = dx / L; out.my = dy / L;
      // atasco
      if (a.blocked && a.speedNow < 25) { this.stuck += dt; if (this.stuck > 0.5) { this.path = null; this.repath = 0; this.stuck = 0; const j = Math.random() * 6.28; out.mx = Math.cos(j); out.my = Math.sin(j); } } else this.stuck = 0;
      return out;
    }
  }
  LK.AI = { PathFollower };

  /* ---------------- superviviente IA ---------------- */
  const ESCAPE = { burst: 1, leap: 1, shield: 1, camo: 1, silent: 1, decoy: 1, taunt: 0, honeytrap: 1 };

  class SurvivorAI {
    constructor() {
      this.pf = new PathFollower(); this.mech = null; this.assignT = 0; this.fleeT = 0; this.fleeTo = null; this.hideT = 0;
      this.lastSeen = -99; this.lastHit = -99; this.wander = null; this.wanderT = 0; this.mode = 'idle'; this.skillT = 0; this.abilityDelay = Math.random();
    }
    think(a, game, dt) {
      const it = a.intent, w = game.world, h = game.hunter;
      it.mx = it.my = 0; it.sprint = false; it.primaryP = it.secondaryP = it.interactP = it.contextP = false;
      a.sight = 360;
      if (!a.alive) return;
      const hd = h && h.alive ? Math.hypot(h.x - a.x, h.y - a.y) : 1e9;
      const sees = h && hd < 400 && h.visibleTo(a, w) !== false && (hd < 70 || w.hasLOS(a.x, a.y, h.x, h.y));
      if (sees) this.lastSeen = game.time;
      const recentHit = game.time - (a.lastHurt || -99) < 2.5;
      const threat = (sees && hd < 340) || hd < 140 || recentHit && hd < 450;
      this.abilityDelay -= dt;

      if (a.hideSpot) {
        this.hideT += dt;
        if (this.hideT > 2.2 && (hd > 300 || game.time - this.lastSeen > 4) && hd > 150) game.unhide(a);
        if (hd < 90 && this.hideT > 0.6) game.unhide(a);
        return;
      }
      // habilidades de apoyo y de escape
      if (this.abilityDelay <= 0) {
        for (let s = 0; s < 2; s++) {
          const id = a.abilities[s], key = s ? 'secondaryP' : 'primaryP', ck = s ? 'secondary' : 'primary';
          if (a.cd[ck] > 0) continue;
          let use = false;
          if (id === 'heal') use = game.actors.some((o) => o.team === 'survivor' && o.alive && o.hp < o.maxHp * 0.65 && Math.hypot(o.x - a.x, o.y - a.y) < 130) || (a.hp < a.maxHp * 0.6);
          else if (id === 'regen') use = game.actors.filter((o) => o.team === 'survivor' && o.alive && o.hp < o.maxHp * 0.75 && Math.hypot(o.x - a.x, o.y - a.y) < 200).length >= 2;
          else if (id === 'turbo') use = this.mode === 'work' && this.mech && !this.mech.done && this.mech.progress < 55;
          else if (id === 'radar') use = !sees && game.time - this.lastSeen > 14 && Math.random() < 0.02;
          else if (id === 'taunt') use = threat && game.actors.some((o) => o !== a && o.team === 'survivor' && o.alive && o.hp < o.maxHp && Math.hypot(o.x - a.x, o.y - a.y) < 250) && hd < 260;
          else if (ESCAPE[id]) use = threat && hd < (id === 'honeytrap' ? 240 : 190);
          if (use) { it[key] = true; this.abilityDelay = 0.4; break; }
        }
      }
      if (threat) {
        this.mode = 'flee';
        // intento de escondite
        const spot = game.nearestHide(a, 110);
        if (spot && hd > 170 && !recentHit && Math.random() < dt * 0.9 && !spot.occupant) { game.hide(a, spot); this.hideT = 0; return; }
        this.fleeT -= dt;
        if (this.fleeT <= 0 || !this.fleeTo) {
          this.fleeT = 0.9; let best = null, bs = -1e9;
          for (let i = 0; i < 12; i++) {
            const p = w.nav.randomFree(a.x, a.y, 650);
            let sc = Math.hypot(p.x - h.x, p.y - h.y) - 0.35 * Math.hypot(p.x - a.x, p.y - a.y);
            const ax = a.x - h.x, ay = a.y - h.y, bx = p.x - a.x, by = p.y - a.y;
            sc += ((ax * bx + ay * by) / ((Math.hypot(ax, ay) * Math.hypot(bx, by)) || 1)) * 260;
            if (w.gate.open) sc -= Math.hypot(p.x - w.gate.x, p.y - w.gate.y) * 0.2;
            if (sc > bs) { bs = sc; best = p; }
          }
          this.fleeTo = best; this.pf.reset();
        }
        const s = this.pf.steer(a, game, dt, this.fleeTo.x, this.fleeTo.y, 30);
        it.mx = s.mx; it.my = s.my; it.sprint = hd < 300 && a.stamina > 6;
        if (s.arrived || s.fail) this.fleeTo = null;
        return;
      }
      this.fleeTo = null;
      // salida abierta
      if (w.gate.open) {
        this.mode = 'gate';
        const s = this.pf.steer(a, game, dt, w.gate.x, w.gate.y + 40, 14);
        it.mx = s.mx; it.my = s.my; it.sprint = a.stamina > a.maxStamina * 0.5 && hd < 700;
        return;
      }
      // mecanismos
      this.assignT -= dt;
      if (!this.mech || this.mech.done || this.assignT <= 0) {
        this.assignT = 2.5; let best = null, bs = 1e9;
        for (const m of game.objectives) {
          if (m.done) continue;
          const sc = Math.hypot(m.sx - a.x, m.sy - a.y) + (game.aiWorkers(m, a) * 700) + (m.alert > 0 ? 400 : 0);
          if (sc < bs) { bs = sc; best = m; }
        }
        this.mech = best;
      }
      const m = this.mech;
      if (m) {
        const d = Math.hypot(m.sx - a.x, m.sy - a.y);
        if (d < 36) {
          this.mode = 'work'; m.work(a, dt, game); a.workingOn = m; a.faceOverride = Math.atan2(m.y - a.y, m.x - a.x);
          a.setStatus('working', 0.15);
          this.skillT += dt;
          if (this.skillT > 1) { this.skillT = 0; if (Math.random() < 0.05) game.skillFail(a, m); }
          return;
        }
        this.mode = 'goto';
        const s = this.pf.steer(a, game, dt, m.sx, m.sy, 24);
        it.mx = s.mx; it.my = s.my; it.sprint = a.stamina > a.maxStamina * 0.7 && d > 500;
        return;
      }
      // sin tareas: merodear
      this.mode = 'idle'; this.wanderT -= dt;
      if (!this.wander || this.wanderT <= 0) { this.wander = w.nav.randomFree(a.x, a.y, 300); this.wanderT = 3 + Math.random() * 3; }
      const s = this.pf.steer(a, game, dt, this.wander.x, this.wander.y, 24);
      it.mx = s.mx * 0.6; it.my = s.my * 0.6;
    }
  }
  LK.SurvivorAI = SurvivorAI;
})();

;
/* hunter.js — IA del cazador (cuando lo controla el ordenador) y utilidades del rol. */
(function () {
  'use strict';
  const LK = window.LK, U = LK.U;

  class HunterAI {
    constructor() {
      this.pf = new LK.AI.PathFollower(); this.target = null; this.lastPos = null; this.lastT = -99; this.patrol = null; this.patrolT = 0;
      this.retarget = 0; this.noTarget = 0; this.wander = null; this.hold = 0; this.skill = 0.78;
    }
    think(a, game, dt) {
      const it = a.intent, w = game.world;
      it.mx = it.my = 0; it.sprint = false; it.primaryP = it.secondaryP = it.interactP = it.contextP = false;
      a.sight = 330;
      if (a.act) return; // en pleno ataque / sabotaje
      this.retarget -= dt;
      if (this.retarget <= 0) {
        this.retarget = 0.25;
        let best = null, bs = 1e9;
        for (const s of game.actors) {
          if (s.team !== 'survivor' || !s.alive) continue;
          if (!s.visibleTo(a, w)) continue;
          const d = Math.hypot(s.x - a.x, s.y - a.y);
          let sc = d - (s.status.taunt > 0 ? 160 : 0) + (s.hp / s.maxHp) * 60 - (s.status.revealed > 0 ? 40 : 0);
          if (s === this.target) sc -= 90; // persistencia
          if (sc < bs) { bs = sc; best = s; }
        }
        this.target = best;
        if (best) { this.lastPos = { x: best.x, y: best.y }; this.lastT = game.time; this.noTarget = 0; }
      }
      const t = this.target && this.target.alive && !this.target.hideSpot ? this.target : null;
      if (t) {
        const d = Math.hypot(t.x - a.x, t.y - a.y);
        a.chasing = true;
        const s = this.pf.steer(a, game, dt, t.x, t.y, 10);
        it.mx = s.mx; it.my = s.my;
        if (d < 76) { a.faceOverride = Math.atan2(t.y - a.y, t.x - a.x); if (a.cd.primary <= 0 && Math.random() < this.skill + 0.2) it.primaryP = true; it.mx = Math.cos(a.faceOverride); it.my = Math.sin(a.faceOverride); }
        return;
      }
      a.chasing = false;
      this.noTarget += dt;
      // señuelos
      for (const d of game.decoys) { if (Math.hypot(d.x - a.x, d.y - a.y) < 420) { const s = this.pf.steer(a, game, dt, d.x, d.y, 30); it.mx = s.mx; it.my = s.my; if (s.arrived) a.faceOverride = null; return; } }
      // pulso cuando lleva tiempo sin ver a nadie
      if (a.cd.secondary <= 0 && this.noTarget > 5 && Math.random() < dt * 0.5) it.secondaryP = true;
      // buscar donde vio por última vez
      if (this.lastPos && game.time - this.lastT < 7) {
        const s = this.pf.steer(a, game, dt, this.lastPos.x, this.lastPos.y, 40);
        it.mx = s.mx; it.my = s.my; if (s.arrived) this.lastPos = null;
        const hs = game.nearestHide(a, 80, true); if (hs && hs.occupant) it.contextP = true;
        return;
      }
      // sabotear mecanismos con progreso
      this.patrolT -= dt;
      if (!this.patrol || this.patrolT <= 0) {
        this.patrolT = 6 + Math.random() * 5;
        const cand = game.objectives.filter((m) => !m.done);
        let pick = null, ps = -1;
        for (const m of cand) { const sc = m.progress + (game.time - m.lastWork < 8 ? 40 : 0) + Math.random() * 35 - Math.hypot(m.x - a.x, m.y - a.y) * 0.02; if (sc > ps) { ps = sc; pick = m; } }
        if (w.gate.open && Math.random() < 0.7) this.patrol = { x: w.gate.x + U.rand(-120, 120), y: w.gate.y - U.rand(120, 300), gate: true };
        else if (pick) this.patrol = { x: pick.sx, y: pick.sy, mech: pick };
        else this.patrol = w.nav.randomFree(a.x, a.y, 800);
        this.pf.reset();
      }
      const p = this.patrol;
      const s = this.pf.steer(a, game, dt, p.x, p.y, 36);
      it.mx = s.mx; it.my = s.my;
      if (s.arrived || s.fail) {
        if (p.mech && !p.mech.done && p.mech.progress > 8 && Math.hypot(p.mech.x - a.x, p.mech.y - a.y) < 90) it.contextP = true;
        else this.patrolT = Math.min(this.patrolT, 0.4);
      }
    }
  }

  LK.HunterAI = HunterAI;
})();

;
/* enemies.js — criaturas hostiles del modo aventura (Luciérnagas de Ámbar). */
(function () {
  'use strict';
  const LK = window.LK, U = LK.U, Draw = LK.Draw, PI2 = Math.PI * 2;

  class Wisp {
    constructor(x, y) {
      this.x = x; this.y = y; this.hx = x; this.hy = y; this.hp = 2; this.r = 10; this.t = Math.random() * 10; this.alive = true;
      this.state = 'idle'; this.atk = 0; this.flash = 0; this.vx = 0; this.vy = 0; this.wa = Math.random() * PI2;
    }
    update(dt, g) {
      this.t += dt; this.atk = Math.max(0, this.atk - dt); this.flash = Math.max(0, this.flash - dt);
      const p = g.player, d = Math.hypot(p.x - this.x, p.y - this.y);
      let tx, ty, sp;
      if (p.alive && d < 260) { this.state = 'chase'; tx = p.x; ty = p.y; sp = 92; }
      else { this.state = 'idle'; this.wa += (Math.random() - 0.5) * dt * 3; tx = this.hx + Math.cos(this.wa) * 60; ty = this.hy + Math.sin(this.wa) * 60; sp = 34; }
      const dx = tx - this.x, dy = ty - this.y, L = Math.hypot(dx, dy) || 1;
      this.vx = U.damp(this.vx, (dx / L) * sp, 6, dt); this.vy = U.damp(this.vy, (dy / L) * sp, 6, dt);
      this.x += this.vx * dt; this.y += this.vy * dt;
      if (this.state === 'chase' && d < 24 && this.atk <= 0 && p.alive) { this.atk = 1.1; g.hurtPlayer(11, this); }
    }
    hit(g, from) {
      this.hp--; this.flash = 0.2;
      const a = Math.atan2(this.y - from.y, this.x - from.x); this.vx = Math.cos(a) * 220; this.vy = Math.sin(a) * 220;
      LK.Particles.burst(this.x, this.y - 14, 8, { color: ['#ffd25a', '#fff'], kind: 'spark', additive: true });
      if (this.hp <= 0) {
        this.alive = false; LK.Particles.burst(this.x, this.y - 14, 18, { color: ['#ffb21f', '#ffd25a', '#fff1a8'], kind: 'spark', additive: true, vz0: 30, vz1: 110 });
        g.onWispKilled(this);
      }
    }
    draw(ctx, t) {
      const bob = Math.sin(this.t * 3) * 4, y = this.y - 26 + bob;
      Draw.shadow(ctx, this.x, this.y, 10, 4, 0.3);
      Draw.glow(ctx, this.x, y, 38, '#ffb21f', 0.5);
      Draw.ball(ctx, this.x, y, 9, this.flash > 0 ? '#ffffff' : '#ffc43a', { olc: '#7a4a08' });
      ctx.fillStyle = '#3a1f08'; ctx.beginPath(); ctx.arc(this.x - 3, y - 1, 1.5, 0, PI2); ctx.arc(this.x + 3, y - 1, 1.5, 0, PI2); ctx.fill();
      ctx.fillStyle = 'rgba(255,230,160,.8)'; for (let i = 0; i < 2; i++) { ctx.beginPath(); ctx.ellipse(this.x + (i ? 11 : -11), y - 3 + Math.sin(this.t * 14 + i) * 2, 6, 3, i ? 0.5 : -0.5, 0, PI2); ctx.fill(); }
    }
  }
  LK.Wisp = Wisp;
})();

;
/* rounds.js — partida asimétrica: 1 cazador contra 6 supervivientes.
   Flujo: preparación → intro → partida → final → resultados.
   Victoria de los supervivientes: escapan `escapeGoal` (3) por la compuerta tras restaurar todos los generadores.
   Victoria del cazador: no queda margen para que escapen 3 (capturas) o se agota el tiempo. */
(function () {
  'use strict';
  const LK = window.LK, U = LK.U, Draw = LK.Draw, Particles = LK.Particles, PI2 = Math.PI * 2;
  const COLORS = ['#ff7a7a', '#7ad4ff', '#9bff7a', '#ffd23f', '#d79bff', '#ffa45a', '#7affd4'];
  const HATS = ['none', 'none', 'straw', 'cap', 'party', 'none'];

  class Round {
    constructor(opts) {
      this.opts = Object.assign({ mapId: 'bear', duration: 240, role: 'survivor', charId: 'bram', escapeGoal: 3, noPlayer: false, headless: false }, opts || {});
      this.isRound = true;
    }
    /* ---------------------------------------------------------------- preparación */
    enter() {
      const o = this.opts, E = LK.Engine;
      this.world = LK.Maps.build(o.mapId);
      this.world.reset();
      for (const h of this.world.hiding) h.occupant = null;
      this.camera = new LK.Camera(); this.camera.world = this.world; this.camera.resize(E.w, E.h);
      this.camera.userZoom = (LK.Save.data.options.zoom) || 1;
      this.time = 0; this.timeLeft = o.duration; this.state = 'intro'; this.introT = o.introTime !== undefined ? o.introTime : (o.headless ? 0 : 4); this.endT = 0;
      this.traps = []; this.decoys = []; this.pulses = []; this.cocoons = []; this.radarUntil = -1; this.events = []; this.drawables = []; this._lights = [];
      this.chaseT = 0; this.chasing = false; this.prompt = null; this.escaped = 0; this.result = null; this.hbT = 0; this.lastCount = 4;
      Particles.clear();
      this.objectives = this.world.mech.map((d) => new LK.Mechanism(d));
      this.actors = []; this.player = null; this.hunter = null;
      const W = this.world, chars = LK.Characters.survivors();
      const names = U.shuffle(LK.BotNames.slice());
      const spawns = U.shuffle(W.spawns.survivors.slice());
      const playerHunter = o.role === 'hunter' && !o.noPlayer;
      const playerSurv = o.role === 'survivor' && !o.noPlayer;
      // supervivientes
      const humans = o.humans || [], hHuman = humans.find((h) => h.role === 'hunter'), sHumans = humans.filter((h) => h.role !== 'hunter');
      const pool = U.shuffle(chars.filter((c) => c.id !== o.charId && !humans.some((h) => h.charId === c.id)));
      let ci = 0;
      for (let i = 0; i < 6; i++) {
        const isP = playerSurv && i === 0, hum = sHumans[i];
        const ch = hum ? LK.Characters.get(hum.charId) : isP ? LK.Characters.get(o.charId) : pool[ci++ % pool.length];
        const sp = spawns[i % spawns.length];
        const a = new LK.Actor({ charId: ch.id, x: sp.x + (i >= spawns.length ? 30 : 0), y: sp.y, team: 'survivor', isPlayer: isP, isBot: !isP && !hum,
          name: hum ? hum.name : isP ? (LK.Save.data.name || ch.name) : names[i], hat: hum ? hum.hat : isP ? LK.Save.hatFor(ch.id) : U.pick(HATS), color: COLORS[i % COLORS.length] });
        a.ctrl = hum ? LK.NetController : isP ? LK.PlayerController : new LK.SurvivorAI();
        if (hum) { a.isHuman = true; a.netId = hum.id; }
        a.sight = 360; this.actors.push(a); if (isP) this.player = a;
      }
      // cazador
      const hch = LK.Characters.get(LK.Save.data.hunterSel) || LK.Characters.get('vigia');
      const hs = W.spawns.hunter;
      const h = new LK.Actor({ charId: hch.id, x: hs.x, y: hs.y, team: 'hunter', isPlayer: playerHunter, isBot: !playerHunter && !hHuman, name: hHuman ? hHuman.name : hch.name, color: '#ffb21f' });
      h.ctrl = hHuman ? LK.NetController : playerHunter ? LK.PlayerController : new LK.HunterAI(); h.sight = 400; h.angle = Math.PI / 2;
      if (hHuman) { h.isHuman = true; h.netId = hHuman.id; }
      this.actors.push(h); this.hunter = h; if (playerHunter) this.player = h;
      this.actors.forEach((a, i) => { a.nid = i; }); this.humans = this.actors.filter((a) => a.isHuman);
      this.survivors = this.actors.filter((a) => a.team === 'survivor');
      this.viewer = this.player || h;
      const f = this.viewer; this.camera.snap(f.x, f.y);
      this.camera.zoomMul = 1.25; // la intro empieza con un poco de zoom
      LK.Audio.playMusic('bear');
      if (LK.UI && !o.headless) { LK.UI.startRoundHud(this); LK.UI.banner(playerHunter ? 'Eres el Cazador' : 'Eres un Superviviente', playerHunter ? 'Impide que restauren los generadores y escapen' : 'Restaura 4 generadores y huye por la compuerta sur', 3600); }
    }
    exit() { LK.Minigames.close(false, true); LK.Particles.clear(); if (LK.UI) LK.UI.endRoundHud(); LK.Input.clear(); }
    resize(w, h) { if (this.camera) this.camera.resize(w, h); }

    /* ---------------------------------------------------------------- API para habilidades e IA */
    sfx(name, src) { LK.Audio.sfx(name, src ? { x: src.x, y: src.y } : undefined); }
    toast(m, k, team) { if (LK.UI && !this.opts.headless) LK.UI.toast(m, k); }
    /** aviso solo para un equipo (en el servidor se envía a ese equipo) */
    teamToast(team, m, k) { if (this.netServer) this.toast(m, k, team); else if (this.viewer && this.viewer.team === team) this.toast(m, k); }
    inputLocked() { return LK.Minigames.isOpen || this.state !== 'play'; }
    canSee(o) {
      const v = this.viewer; if (!v || o === v || this.opts.headless && !this.player) return true;
      if (o.team === v.team) return true;
      if (o.team === 'hunter' && v.team === 'survivor' && this.radarUntil > this.time) return true;
      return o.visibleTo(v, this.world);
    }
    addScore(a, key, pts) { a.score.total += pts; }
    aiWorkers(m, except) { return this.actors.filter((o) => o !== except && o.team === 'survivor' && o.alive && o.ctrl && o.ctrl.mech === m && o.ctrl.mode !== 'flee').length; }
    nearestHide(a, rad, any) {
      let best = null, bd = rad;
      for (const s of this.world.hiding) { if (!any && s.occupant) continue; const d = Math.hypot(s.x - a.x, s.y - a.y); if (d < bd) { bd = d; best = s; } }
      return best;
    }
    hide(a, spot) {
      if (spot.occupant || a.hideSpot || (a.hideCd || 0) > this.time) return;
      spot.occupant = a; a.hideSpot = spot; a.x = spot.x; a.y = spot.y; a.vx = a.vy = 0;
      this.sfx('hide', a); Particles.burst(a.x, a.y, 8, { color: ['#4f9d3c', '#5cae45'], kind: 'leaf', vz0: 15, vz1: 40 });
    }
    unhide(a) {
      const s = a.hideSpot; if (!s) return;
      s.occupant = null; a.hideSpot = null; a.hideCd = this.time + 1.0;
      a.y += 26; this.world.col.resolve(a); this.sfx('hide', a);
    }
    hurt(t, dmg, src) {
      if (!t.alive || t.status.ghost > 0) return;
      if (t.hideSpot) this.unhide(t);
      t.hp -= dmg; t.lastHurt = this.time; t.setStatus('hitboost', 1.6); t.setStatus('hitflash', 0.3);
      Particles.burst(t.x, t.y - 18, 12, { color: ['#ff5a5a', '#ffd0d0'], vz0: 30, vz1: 90 }); Particles.text(t.x, t.y - 30, '-' + dmg, '#ff7a7a', 16);
      this.sfx('hit', t); if (t === this.viewer) this.camera.addShake(8);
      if (src) { src.score.hits++; this.addScore(src, 'hits', 50); LK.Save.data.stats.hits += src === this.player ? 1 : 0; }
      if (t === this.player) LK.Minigames.close(false, true);
      if (t.hp <= 0) this.capture(t, src);
    }
    heal(t, amt, src) {
      const before = t.hp; t.hp = Math.min(t.maxHp, t.hp + amt);
      Particles.text(t.x, t.y - 34, '+' + Math.round(t.hp - before), '#7affb0', 15);
      if (src && src !== t) { src.score.heal += t.hp - before; this.addScore(src, 'heal', (t.hp - before) * 0.6); }
    }
    capture(t, h) {
      t.state = 'captured'; t.hp = 0;
      this.cocoons.push({ x: t.x, y: t.y, name: t.name });
      this.sfx('capture', t); this.camera.addShake(10);
      Particles.burst(t.x, t.y - 16, 26, { color: ['#ffb21f', '#ffd25a', '#fff1a8'], kind: 'spark', additive: true, vz0: 30, vz1: 130 });
      this.toast('🍯 ' + t.name + ' ha sido capturado', 'bad');
      if (h) { h.score.captures++; this.addScore(h, 'captures', 200); }
      this.checkEnd();
    }
    skillFail(a, m) {
      m.alert = 3; a.setStatus('revealed', 2.5); this.sfx('mg_fail', m);
      Particles.burst(m.x, m.y - 30, 14, { color: ['#ff5a3a', '#ffb21f'], kind: 'spark', additive: true });
      this.teamToast('hunter', '⚠ Chispazo en ' + m.name, 'warn');
    }
    onMechanismDone(m, actor) {
      this.sfx('gen_done', m); this.camera.addShake(3);
      Particles.burst(m.x, m.y - 40, 30, { color: ['#7affb0', '#d8ffe8', '#ffd23f'], kind: 'spark', additive: true, vz0: 40, vz1: 130 });
      const n = this.objectives.filter((q) => q.done).length;
      this.toast('⚙ ' + m.name + ' restaurado (' + n + '/' + this.objectives.length + ')', 'good');
      if (actor) this.addScore(actor, 'repair', 120);
      if (n >= this.objectives.length) {
        this.world.openGate(); this.sfx('gate_open', { x: this.world.gate.x, y: this.world.gate.y, noDist: true, vol: 1 });
        this.toast('🚪 ¡La compuerta sur está abierta! Escapad', 'good'); this.camera.addShake(8);
        this.gateOpenTime = this.time;
      }
    }
    escape(a) {
      a.state = 'escaped'; this.escaped++; a.score.escape = 1; this.addScore(a, 'escape', 250);
      this.sfx('escape', a); Particles.burst(a.x, a.y - 16, 22, { color: ['#7affb0', '#fff'], kind: 'star', additive: true, vz0: 40, vz1: 120 });
      this.toast('✅ ' + a.name + ' ha escapado', 'good');
      this.checkEnd();
    }
    checkEnd() {
      if (this.state !== 'play') return;
      const alive = this.survivors.filter((s) => s.alive).length, goal = this.opts.escapeGoal;
      if (this.escaped >= goal) this.end('survivors', 'escape');
      else if (this.escaped + alive < goal) this.end('hunter', alive === 0 ? 'captured' : 'captured');
    }
    end(winner, why) {
      if (this.state === 'ending' || this.state === 'results') return;
      this.state = 'ending'; this.endT = 2.6; this.winner = winner; this.why = why;
      LK.Minigames.close(false, true);
      if (LK.UI && !this.opts.headless) LK.UI.banner(winner === 'survivors' ? '¡Victoria de los Supervivientes!' : '¡Victoria del Cazador!', why === 'time' ? 'Se agotó el tiempo' : why === 'escape' ? 'Han escapado suficientes supervivientes' : 'Demasiadas capturas', 2400);
    }
    /* ---------------------------------------------------------------- interacciones */
    processContext(a) {
      if (!a.intent.contextP || !a.alive || a.act) return;
      if (a.team === 'survivor') {
        if (a.hideSpot) this.unhide(a);
        else { const s = this.nearestHide(a, 62); if (s) this.hide(a, s); }
      } else if (a.team === 'hunter') {
        let m = null, md = 95;
        for (const q of this.objectives) { if (q.done) continue; const d = Math.hypot(q.x - a.x, q.y + 20 - a.y); if (d < md) { md = d; m = q; } }
        if (m) {
          a.faceOverride = Math.atan2(m.y - a.y, m.x - a.x);
          a.act = { t: 0, dur: 1.5, root: true, done: false, update(self, g) { self.faceOverride = Math.atan2(m.y - self.y, m.x - self.x); if (!this.done && this.t >= 1.35) { this.done = true; if (m.sabotage(g, self)) { self.score.sabotage++; g.addScore(self, 'sabotage', 40); } } } };
          return;
        }
        const s = this.nearestHide(a, 80, true);
        if (s && s.occupant) {
          const o = s.occupant; this.unhide(o); o.setStatus('revealed', 3); o.setStatus('slow', 1.2); this.sfx('hit', o); this.addScore(a, 'reveals', 25);
          a.act = { t: 0, dur: 0.5, root: true };
        }
      }
    }
    updatePlayer() {
      const p = this.player; this.prompt = null;
      if (!p || !p.alive || this.state !== 'play') return;
      if (LK.Minigames.isOpen) { p.setStatus('working', 0.2); return; }
      p.sight = p.team === 'hunter' ? 400 : 360;
      if (p.team === 'survivor') {
        if (p.hideSpot) { this.prompt = { key: 'F', text: 'Salir del escondite' }; return; }
        let m = null, md = 88;
        for (const q of this.objectives) { if (q.done) continue; const d = Math.hypot(q.x - p.x, q.y + 24 - p.y); if (d < md) { md = d; m = q; } }
        if (m) {
          this.prompt = { key: 'E', text: 'Reparar ' + m.name };
          if (p.intent.interactP) {
            p.vx = p.vy = 0; p.faceOverride = null;
            LK.Minigames.open(m.type, { title: m.name, onDone: (ok, cancelled) => {
              if (ok) { m.add(50, p, this); Particles.burst(m.x, m.y - 30, 14, { color: ['#ffd23f', '#fff1a8'], kind: 'spark', additive: true }); this.sfx('interact', m); }
              else if (!cancelled) this.skillFail(p, m);
            } });
          }
          return;
        }
        const s = this.nearestHide(p, 62);
        if (s && !s.occupant) this.prompt = { key: 'F', text: 'Esconderte' };
      } else {
        let m = null, md = 95;
        for (const q of this.objectives) { if (q.done) continue; const d = Math.hypot(q.x - p.x, q.y + 20 - p.y); if (d < md) { md = d; m = q; } }
        if (m) { this.prompt = { key: 'F', text: 'Sabotear ' + m.name }; return; }
        const s = this.nearestHide(p, 80, true);
        if (s && s.occupant) this.prompt = { key: 'F', text: 'Registrar escondite' };
      }
    }
    /* ---------------------------------------------------------------- bucle */
    update(dt) {
      const real = dt;
      if (this.state === 'ending') dt *= 0.4;
      if (!this.opts.headless && LK.Input.state.pauseP && !LK.Minigames.isOpen && this.state !== 'results') { LK.UI.togglePause(true); return; }
      this.time += dt;
      Particles.update(dt); LK.Minigames.update(dt);
      const v = this.viewer;
      if (this.state === 'intro') {
        this.introT -= dt; this.camera.zoomMul = U.damp(this.camera.zoomMul, 1, 1.6, dt);
        this.camera.follow(v.x, v.y - 20, dt);
        for (const a of this.actors) { a.anim = 0; a.animT += dt * 2; }
        const n = Math.ceil(this.introT);
        if (n <= 3 && n >= 1 && n !== this.lastCount && LK.UI) { this.lastCount = n; LK.UI.countdown(n); LK.Audio.sfx('ui_hover', { vol: 1 }); }
        if (this.introT <= 0) { this.state = 'play'; this.camera.zoomMul = 1; if (LK.UI) LK.UI.countdown('¡YA!'); }
        return;
      }
      if (this.state === 'results') return;
      if (this.state === 'play') this.timeLeft -= dt;
      for (const m of this.objectives) { m.workers = 0; if (m.alert > 0) m.alert -= dt; }
      for (const a of this.actors) { a.workingOn = null; a.update(dt, this); }
      for (const a of this.actors) { if (a.alive) this.processContext(a); }
      if (this.updateHumans) this.updateHumans(dt);
      this.updatePlayer();
      // trampas y señuelos
      for (let i = this.traps.length - 1; i >= 0; i--) {
        const t = this.traps[i]; t.life -= dt; t.t += dt;
        const h = this.hunter;
        if (h.alive && Math.hypot(h.x - t.x, h.y - t.y) < t.r + 6) { h.setStatus('slow', 3); h.setStatus('revealed', 3); this.sfx('pulse', t); t.life = 0; if (t.owner) this.addScore(t.owner, 'trap', 60); Particles.burst(t.x, t.y, 14, { color: ['#ffb21f', '#ffd25a'], vz0: 20, vz1: 70 }); this.teamToast('survivor', '🍯 ¡El cazador ha pisado una trampa!', 'good'); }
        if (t.life <= 0) this.traps.splice(i, 1);
      }
      for (let i = this.decoys.length - 1; i >= 0; i--) { const d = this.decoys[i]; d.life -= dt; if (d.life <= 0) this.decoys.splice(i, 1); }
      // compuerta de salida
      const W = this.world, g = W.gate;
      if (g.open && this.state === 'play') for (const s of this.survivors) { if (s.alive && s.x > g.zone.x && s.x < g.zone.x + g.zone.w && s.y > g.zone.y - 6) this.escape(s); }
      for (const s of this.survivors) if (s.alive) s.score.survive += dt;
      if (this.state === 'play' && this.timeLeft <= 0) { this.timeLeft = 0; this.end('hunter', 'time'); }
      // persecución y música
      let near = false; const h = this.hunter;
      for (const s of this.survivors) { if (!s.alive || s.hideSpot) continue; const d = Math.hypot(s.x - h.x, s.y - h.y); if (d < 290 && W.hasLOS(s.x, s.y, h.x, h.y)) { near = true; break; } }
      if (near) this.chaseT = 3; else this.chaseT = Math.max(0, this.chaseT - dt);
      const was = this.chasing; this.chasing = this.chaseT > 0;
      if (this.chasing !== was && this.state === 'play' && !this.opts.headless) LK.Audio.playMusic(this.chasing ? 'chase' : 'bear', { fast: true });
      if (this.player && this.player.team === 'survivor' && this.chasing && this.player.alive) { this.hbT -= dt; if (this.hbT <= 0) { this.hbT = 0.75; LK.Audio.sfx('heartbeat', { vol: 0.8 }); } }
      // cámara y audio
      let f = this.player && this.player.alive ? this.player : null;
      if (!f) { f = this.survivors.find((s) => s.alive) || this.hunter; }
      this.viewer = f;
      this.camera.follow(f.x, f.y - 18, dt, f.vx, f.vy);
      LK.Audio.setListener(f.x, f.y);
      if (this.state === 'ending') { this.endT -= real; this.camera.zoomMul = U.damp(this.camera.zoomMul, 1.18, 2, real); if (this.endT <= 0) this.finish(); }
      if (LK.UI && !this.opts.headless) LK.UI.updateRoundHud(this, dt);
    }
    pausedUpdate() { if (LK.Input.state.pauseP && LK.UI) LK.UI.togglePause(false); }

    /* ---------------------------------------------------------------- resultados */
    finish() {
      this.state = 'results';
      const win = this.winner;
      const rows = this.actors.map((a) => {
        const s = a.score; let total = Math.round(s.total + s.repair * 1.2 + (a.team === 'survivor' ? s.survive * 0.5 : 0));
        const mine = a.team === (win === 'survivors' ? 'survivor' : 'hunter');
        if (mine) total += 150;
        let status = a.team === 'hunter' ? (win === 'hunter' ? 'Victoria' : 'Derrota') : a.state === 'escaped' ? 'Escapó' : a.state === 'captured' ? 'Capturado' : 'Sobrevivió';
        return { actor: a, name: a.name, charId: a.charId, cls: LK.Characters.classOf(a.def).name, team: a.team, total, status, score: s, isPlayer: a === this.player };
      });
      rows.sort((a, b) => (a.team === 'hunter' ? -1 : b.team === 'hunter' ? 1 : b.total - a.total));
      const me = rows.find((r) => r.isPlayer);
      const res = { winner: win, why: this.why, rows, escaped: this.escaped, time: this.opts.duration - this.timeLeft, objectives: this.objectives.filter((m) => m.done).length, me: null, playerWon: false };
      if (me) {
        const pw = me.actor.team === (win === 'survivors' ? 'survivor' : 'hunter');
        const coins = Math.round(me.total / 9) + (pw ? 40 : 10), xp = Math.round(me.total / 2.5) + (pw ? 60 : 20);
        const D = LK.Save.data;
        const lvl = LK.Save.addXp(me.charId, xp); LK.Save.addCoins(coins);
        D.stats.matches++; if (pw) D.stats.wins++; if (me.actor.state === 'escaped') D.stats.escapes++; D.stats.captures += me.score.captures;
        LK.Save.save();
        res.me = { coins, xp, levelUp: lvl, level: LK.Save.level(me.charId).level, charId: me.charId }; res.playerWon = pw;
      }
      this.result = res;
      LK.Audio.playMusic(res.playerWon || !res.me ? 'victory' : 'defeat', { once: true, fast: true });
      if (LK.UI && !this.opts.headless) LK.UI.showResults(res, this);
    }
    skipToResults() {
      let n = 0;
      while (this.state !== 'results' && n++ < 9000) { this.update(1 / 20); }
      if (this.state !== 'results') this.finish();
    }

    /* ---------------------------------------------------------------- dibujo */
    render(ctx, w, h) {
      const E = LK.Engine, W = this.world, t = this.time, cam = this.camera, v = this.viewer;
      const dr = this.drawables; dr.length = 0;
      const self = this;
      // generadores
      for (const m of this.objectives) dr.push({ y: m.y + 1, fn: (c) => m.drawOverlay(c, self) });
      // capullos
      for (const c of this.cocoons) { const sp = LK.Props.get('cocoon'); dr.push({ y: c.y, fn: (cx) => { cx.drawImage(sp.c, c.x - sp.ax, c.y - sp.ay + Math.sin(t * 2 + c.x) * 1.5, sp.w, sp.h); } }); }
      // señuelos
      for (const d of this.decoys) dr.push({ y: d.y, fn: (c) => { const at = LK.Sprites.atlas(d.spec); Draw.shadow(c, d.x, d.y + 2, 16, 6, 0.4); LK.Sprites.draw(c, at, d.x, d.y, 2, Math.floor(t * 6) % 2, { alpha: 0.85 }); if (Math.floor(t * 4) % 2) Draw.text(c, '♪', d.x, d.y - 62, 14, '#ffe9a8'); } });
      // actores
      for (const a of this.actors) {
        if (!a.alive || a.hideSpot) continue;
        if (!this.canSee(a)) continue;
        dr.push({ y: a.y, fn: (c) => {
          a.draw(c, self);
          if (a.team === 'survivor' && v && v.team === 'survivor' && a !== v) Draw.text(c, a.name, a.x, a.y - 62, 11, a.color);
          if (a.status.revealed > 0) { c.strokeStyle = 'rgba(255,178,31,' + (0.5 + 0.4 * Math.sin(t * 10)) + ')'; c.lineWidth = 2.5; c.beginPath(); c.ellipse(a.x, a.y, 24, 11, 0, 0, PI2); c.stroke(); }
          if (a.team === 'hunter' && this.radarUntil > t) { c.strokeStyle = '#7ad4ff'; c.lineWidth = 2; c.beginPath(); c.ellipse(a.x, a.y, 28, 13, 0, 0, PI2); c.stroke(); }
        } });
      }
      // luces
      const L = this._lights; L.length = 0;
      for (const l of W.lights) L.push(l);
      for (const a of this.actors) {
        if (!a.alive || a.hideSpot || !this.canSee(a)) continue;
        if (a.team === 'hunter') L.push({ x: a.x, y: a.y - 14, r: 190, color: '#ffb21f', a: 0.9, glow: 0.2 });
        else L.push({ x: a.x, y: a.y - 14, r: a === v ? 230 : 120, a: a === v ? 1 : 0.7 });
      }
      for (const c of this.cocoons) L.push({ x: c.x, y: c.y - 24, r: 90, color: '#ffb21f', a: 0.5, glow: 0.2 });
      for (const m of this.objectives) if (m.done) L.push({ x: m.x, y: m.y - 40, r: 150, color: '#7affb0', a: 0.6, glow: 0.14 });
      if (W.gate.open) L.push({ x: W.gate.x, y: W.gate.y + 30, r: 240, color: '#7affb0', a: 0.9, glow: 0.22 });
      const amb = W.ambient;
      LK.WorldView.render(ctx, this, w, h, E.dpr, {
        drawables: dr, focus: v, ambient: amb, lights: L,
        groundFx: (c) => {
          for (const tr of this.traps) { const k = Math.min(1, tr.t * 3); c.fillStyle = 'rgba(255,178,31,' + 0.55 * k + ')'; c.strokeStyle = 'rgba(180,100,10,.7)'; c.lineWidth = 2; c.beginPath(); c.ellipse(tr.x, tr.y, tr.r * k, tr.r * k * 0.6, 0, 0, PI2); c.fill(); c.stroke(); }
          for (const m of this.objectives) { if (m.done) continue; c.strokeStyle = 'rgba(255,210,63,' + (0.3 + 0.2 * Math.sin(t * 3)) + ')'; c.lineWidth = 2; c.setLineDash([6, 6]); c.beginPath(); c.ellipse(m.x, m.y + 8, 52, 24, 0, 0, PI2); c.stroke(); c.setLineDash([]); }
          if (W.gate.open) { c.fillStyle = 'rgba(122,255,176,' + (0.15 + 0.08 * Math.sin(t * 4)) + ')'; c.fillRect(W.gate.zone.x, W.gate.zone.y - 20, W.gate.zone.w, W.gate.zone.h + 20); }
        },
      });
      // pantalla
      ctx.setTransform(E.dpr, 0, 0, E.dpr, 0, 0);
      Draw.vignette(ctx, w, h, '10,5,25', 0.55);
      if (this.chasing && v && v.team === 'survivor') Draw.vignette(ctx, w, h, '200,20,30', 0.28 + Math.sin(t * 7) * 0.08);
      this.drawIndicators(ctx, w, h);
    }
    /** flechas en el borde de la pantalla: compañeros, generadores, compuerta, cazador detectado */
    drawIndicators(ctx, w, h) {
      const v = this.viewer, cam = this.camera; if (!v) return;
      const m = 34;
      const arrow = (x, y, col, label, size) => {
        const s = cam.worldToScreen(x, y);
        if (s.x > m && s.x < w - m && s.y > m && s.y < h - m) return;
        const cx = w / 2, cy = h / 2, a = Math.atan2(s.y - cy, s.x - cx);
        const k = Math.min((w / 2 - m) / Math.abs(Math.cos(a) || 1e-6), (h / 2 - m) / Math.abs(Math.sin(a) || 1e-6));
        const px = cx + Math.cos(a) * k, py = cy + Math.sin(a) * k;
        ctx.save(); ctx.translate(px, py); ctx.rotate(a); ctx.fillStyle = col; ctx.strokeStyle = 'rgba(10,5,25,.8)'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(size, 0); ctx.lineTo(-size * 0.6, -size * 0.8); ctx.lineTo(-size * 0.2, 0); ctx.lineTo(-size * 0.6, size * 0.8); ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.restore();
        if (label) Draw.text(ctx, label, px - Math.cos(a) * 20, py - Math.sin(a) * 20, 11, col);
      };
      if (v.team === 'survivor') {
        for (const s of this.survivors) if (s.alive && s !== v) arrow(s.x, s.y, s.color, s.name, 9);
        for (const q of this.objectives) if (!q.done) arrow(q.x, q.y, '#ffd23f', '⚙', 8);
        if (this.world.gate.open) arrow(this.world.gate.x, this.world.gate.y, '#7affb0', 'SALIDA', 11);
        if (this.radarUntil > this.time) arrow(this.hunter.x, this.hunter.y, '#ff5a5a', 'CAZADOR', 11);
      } else {
        for (const s of this.survivors) if (s.alive && s.status.revealed > 0) arrow(s.x, s.y, '#ff9a5a', s.name, 9);
        for (const q of this.objectives) if (!q.done && q.alert > 0) arrow(q.x, q.y, '#ff5a3a', '!', 10);
        if (this.world.gate.open) arrow(this.world.gate.x, this.world.gate.y, '#7affb0', 'SALIDA', 11);
      }
    }
  }
  LK.Round = Round;
})();

;
/* netsync.js — SOLO SERVIDOR. Ronda autoritativa para varios jugadores humanos.
   Extiende LK.Round (la misma simulación que el modo local) y añade:
     · NetController: aplica al actor las intenciones recibidas por red (nunca posiciones).
     · minijuegos validados por el servidor (sesión + tiempo mínimo + distancia).
     · captura de eventos (sonidos, partículas, avisos) para reenviarlos a los clientes.
     · snapshotFor(): estado visible para UN jugador (niebla de guerra; no se envía lo que no ve). */
(function () {
  'use strict';
  const LK = window.LK, r1 = (v) => Math.round(v * 10) / 10;
  const NS = (LK.NetSync = { cur: null });

  LK.NetController = {
    think(a, game) {
      const it = a.intent, i = a.netCur;
      const lock = !i || game.state !== 'play' || !!a.mgS;
      it.mx = lock ? 0 : i.mx; it.my = lock ? 0 : i.my; it.sprint = lock ? false : !!i.sp;
      it.primaryP = !lock && !!i.pp; it.secondaryP = !lock && !!i.sc; it.interactP = !lock && !!i.ip; it.contextP = !lock && !!i.cp; it.interact = false;
      if (i) i.pp = i.sc = i.ip = i.cp = 0; // los pulsos se consumen una sola vez
    },
  };

  // Captura de efectos visuales para reenviarlos (las partículas no se simulan en el servidor).
  const P = LK.Particles;
  P.burst = function (x, y, n, o) { if (NS.cur) NS.cur.out.push({ e: 'fx', k: 'burst', a: [r1(x), r1(y), n, o] }); };
  P.ring = function (x, y, r, c, l, o) { if (NS.cur) NS.cur.out.push({ e: 'fx', k: 'ring', a: [r1(x), r1(y), r, c, l, o] }); };
  P.text = function (x, y, s, c, z) { if (NS.cur) NS.cur.out.push({ e: 'fx', k: 'text', a: [r1(x), r1(y), s, c, z] }); };
  P.add = function () {};

  class ServerRound extends LK.Round {
    constructor(opts) {
      super(Object.assign({ noPlayer: true, headless: true, introTime: 4 }, opts));
      this.netServer = true; this.out = []; this.tick = 0;
    }
    enter() { delete LK.Maps.cache[this.opts.mapId]; super.enter(); this.out = []; }
    toast(m, k, team) { this.out.push({ e: 'toast', m, k, team }); }
    sfx(name, src) { this.out.push({ e: 'sfx', n: name, x: src ? r1(src.x) : undefined, y: src ? r1(src.y) : undefined }); }
    /** Un tick fijo de simulación. */
    step(dt) { NS.cur = this; this.update(dt); this.tick++; NS.cur = null; }

    /* ---------------------------------------------------------------- humanos */
    feed(a, inp) { a.netCur = inp; if (inp) a.ack = inp.s; }
    toBot(a) {
      if (!a.isHuman) return;
      this.closeMg(a, false); a.isHuman = false; a.isBot = true; a.netCur = null;
      a.ctrl = a.team === 'hunter' ? new LK.HunterAI() : new LK.SurvivorAI(); a.name += ' (IA)';
      this.humans = this.actors.filter((x) => x.isHuman);
    }
    closeMg(a, notify) { if (a.mgS) { a.mgS = null; if (notify) this.out.push({ e: 'mgx', to: a.netId }); } }
    hurt(t, dmg, src) {
      if (t.isHuman && t.alive) { this.closeMg(t, true); this.out.push({ e: 'shake', to: t.netId, a: 8 }); }
      super.hurt(t, dmg, src);
    }
    nearMech(a, rad) {
      let m = null, md = rad;
      for (const q of this.objectives) { if (q.done) continue; const d = Math.hypot(q.x - a.x, q.y + 24 - a.y); if (d < md) { md = d; m = q; } }
      return m;
    }
    updateHumans() {
      for (const a of this.humans) {
        if (!a.alive) { a.mgS = null; continue; }
        if (a.mgS) {
          const m = a.mgS.m;
          if (m.done || a.hideSpot || Math.hypot(m.x - a.x, m.y + 24 - a.y) > 140 || this.state !== 'play') this.closeMg(a, true);
          else a.setStatus('working', 0.2);
        }
        if (!a.mgS && a.team === 'survivor' && a.intent.interactP && this.state === 'play' && !a.hideSpot && !a.act) {
          const m = this.nearMech(a, 88);
          if (m) { a.mgS = { m, t0: this.time }; a.vx = a.vy = 0; this.out.push({ e: 'mg', to: a.netId, i: this.objectives.indexOf(m), type: m.type, title: m.name }); }
        }
      }
    }
    /** Resultado de un minijuego jugado en el cliente. El servidor decide si es creíble. */
    mgDone(a, ok, cancel) {
      const s = a.mgS; if (!s) return; a.mgS = null;
      if (!a.alive || cancel) return;
      const m = s.m, el = this.time - s.t0;
      if (m.done || Math.hypot(m.x - a.x, m.y + 24 - a.y) > 150) return;
      if (ok) {
        if (el < 0.9) return; // demasiado rápido para ser humano
        m.add(50, a, this); this.sfx('interact', m);
        this.out.push({ e: 'fx', k: 'burst', a: [r1(m.x), r1(m.y - 30), 14, { color: ['#ffd23f', '#fff1a8'], kind: 'spark', additive: true }] });
      } else this.skillFail(a, m);
    }
    promptFor(p) {
      if (!p.alive || this.state !== 'play' || p.mgS) return null;
      if (p.team === 'survivor') {
        if (p.hideSpot) return { key: 'F', text: 'Salir del escondite' };
        const m = this.nearMech(p, 88); if (m) return { key: 'E', text: 'Reparar ' + m.name };
        const s = this.nearestHide(p, 62); if (s && !s.occupant) return { key: 'F', text: 'Esconderte' };
      } else {
        let m = null, md = 95;
        for (const q of this.objectives) { if (q.done) continue; const d = Math.hypot(q.x - p.x, q.y + 20 - p.y); if (d < md) { md = d; m = q; } }
        if (m) return { key: 'F', text: 'Sabotear ' + m.name };
        const s = this.nearestHide(p, 80, true); if (s && s.occupant) return { key: 'F', text: 'Registrar escondite' };
      }
      return null;
    }

    /* ---------------------------------------------------------------- visibilidad y snapshots */
    canSeeFor(v, o) {
      if (o === v || o.team === v.team || !v.alive) return true;
      if (o.team === 'hunter' && v.team === 'survivor' && this.radarUntil > this.time) return true;
      return o.visibleTo(v, this.world);
    }
    canPredict(a) { return a.alive && !a.act && !a.forceVel && !a.hideSpot && !(a.status.working > 0) && this.state === 'play'; }
    entry(o, self) {
      const st = {}; let any = false;
      for (const k in o.status) if (o.status[k] > 0) { st[k] = r1(o.status[k]); any = true; }
      const fl = (o.moving ? 1 : 0) | (o.running ? 2 : 0) | (o.hideSpot ? 4 : 0) | (o.exhausted ? 8 : 0) | (self && this.canPredict(o) ? 16 : 0);
      return [o.nid, r1(o.x), r1(o.y), r1(o.vx), r1(o.vy), o.dir, fl, Math.round(o.hp), o.state === 'alive' ? 0 : o.state === 'captured' ? 1 : 2, o.actFrame, any ? st : 0, Math.round(o.angle * 100) / 100];
    }
    snapshotFor(v) {
      const A = [];
      for (const o of this.actors) { if (o !== v && !this.canSeeFor(v, o)) continue; A.push(this.entry(o, o === v)); }
      const me = { ack: v.ack || 0, st: r1(v.stamina), mst: v.maxStamina, mhp: v.maxHp, c1: r1(v.cd.primary), m1: r1(v.cdMax.primary), c2: r1(v.cd.secondary), m2: r1(v.cdMax.secondary), pr: this.promptFor(v) };
      return {
        t: 'snap', k: this.tick, s: this.state, tl: r1(this.timeLeft), it: r1(Math.max(0, this.introT)), esc: this.escaped, g: this.world.gate.open ? 1 : 0, ch: this.chasing ? 1 : 0,
        w: this.state === 'ending' || this.state === 'results' ? this.winner : 0, y: this.why || 0, rd: this.radarUntil > this.time ? r1(this.radarUntil - this.time) : 0, A, me,
        M: this.objectives.map((m) => [r1(m.progress), m.done ? 1 : 0, r1(Math.max(0, m.alert))]),
        C: this.cocoons.map((c) => [r1(c.x), r1(c.y), c.name]), T: this.traps.map((q) => [r1(q.x), r1(q.y), q.r, r1(q.t)]),
        D: this.decoys.map((d) => [r1(d.x), r1(d.y), d.owner ? d.owner.nid : 0]),
      };
    }
    /** Eventos que debe recibir este jugador (por equipo, por destinatario o por cercanía). */
    eventsFor(v) {
      const res = [];
      for (const e of this.out) {
        if (e.to !== undefined && e.to !== v.netId) continue;
        if (e.team && e.team !== v.team && v.alive) continue;
        if (e.e === 'fx' || (e.e === 'sfx' && e.x !== undefined)) { const x = e.e === 'fx' ? e.a[0] : e.x, y = e.e === 'fx' ? e.a[1] : e.y; if (v.alive && Math.hypot(x - v.x, y - v.y) > 900) continue; }
        res.push(e);
      }
      return res;
    }
    resultPayload() {
      const r = this.result; if (!r) return null;
      return { t: 'result', winner: r.winner, why: r.why, escaped: r.escaped, time: Math.round(r.time), objectives: r.objectives,
        rows: r.rows.map((x) => ({ id: x.actor.nid, name: x.name, charId: x.charId, cls: x.cls, team: x.team, total: x.total, status: x.status, score: { hits: x.score.hits, captures: x.score.captures, repair: x.score.repair, heal: x.score.heal } })) };
    }
  }
  LK.ServerRound = ServerRound;
})();
