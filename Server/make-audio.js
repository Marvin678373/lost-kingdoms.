// make-audio.js — genera los WAV originales (síntesis simple). Uso: node server/make-audio.js  (AUDIO_OUT=carpeta para elegir destino)
const fs = require('fs'), path = require('path');
const SR = 22050, root = process.env.AUDIO_OUT || path.join(__dirname, '..', 'public', 'assets');
let seed = 12345; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
function wav(file, data) {
  const n = data.length, b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  let pk = 0; for (let i = 0; i < n; i++) pk = Math.max(pk, Math.abs(data[i]));
  const g = pk > 0.95 ? 0.95 / pk : 1;
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, data[i] * g)) * 32767), 44 + i * 2);
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, b);
}
const buf = (s) => new Float32Array(Math.floor(s * SR));
const env = (t, a, d) => Math.min(1, t / a) * Math.exp(-t / d);
function tone(s, f0, f1, a, d, wave = 'sin', vol = 1) {
  const o = buf(s); let ph = 0;
  for (let i = 0; i < o.length; i++) { const t = i / SR, f = f0 + (f1 - f0) * (t / s); ph += 2 * Math.PI * f / SR;
    const v = wave === 'sq' ? (Math.sin(ph) > 0 ? 1 : -1) * 0.5 : wave === 'tri' ? Math.asin(Math.sin(ph)) * 2 / Math.PI : Math.sin(ph);
    o[i] = v * env(t, a, d) * vol; }
  return o;
}
function noise(s, a, d, lp = 0.3, vol = 1) { const o = buf(s); let y = 0; for (let i = 0; i < o.length; i++) { y += (rnd() * 2 - 1 - y) * lp; o[i] = y * env(i / SR, a, d) * vol; } return o; }
function mix(...l) { const n = Math.max(...l.map((x) => x.length)), o = new Float32Array(n); for (const x of l) for (let i = 0; i < x.length; i++) o[i] += x[i]; return o; }
function seq(notes) { const len = notes.reduce((m, n) => Math.max(m, n.t + n.d), 0); const o = buf(len + 0.3); for (const n of notes) { const w = tone(n.d + 0.2, n.f, n.f, 0.01, n.d * 0.5, n.w || 'tri', n.v || 0.5); const k = Math.floor(n.t * SR); for (let i = 0; i < w.length && k + i < o.length; i++) o[k + i] += w[i]; } return o; }
const S = (n) => path.join(root, 'sounds', n + '.wav'), M = (n) => path.join(root, 'music', n + '.wav');
for (let i = 1; i <= 3; i++) wav(S('step' + i), mix(noise(0.09, 0.002, 0.03, 0.12 + i * 0.05, 0.8), tone(0.08, 90 + i * 12, 60, 0.002, 0.03, 'sin', 0.5)));
wav(S('interact'), mix(tone(0.12, 520, 780, 0.005, 0.05, 'tri', 0.6)));
wav(S('pickup'), seq([{ t: 0, d: 0.07, f: 660 }, { t: 0.07, d: 0.12, f: 990 }]));
wav(S('hit'), mix(noise(0.25, 0.002, 0.07, 0.25, 1), tone(0.25, 160, 50, 0.002, 0.08, 'sin', 1)));
wav(S('swing'), noise(0.2, 0.03, 0.07, 0.5, 0.7));
wav(S('dash'), noise(0.3, 0.05, 0.1, 0.6, 0.6));
wav(S('pulse'), mix(tone(0.8, 140, 40, 0.005, 0.25, 'sin', 1), noise(0.5, 0.005, 0.1, 0.1, 0.4)));
wav(S('ability'), tone(0.3, 300, 900, 0.01, 0.12, 'tri', 0.7));
wav(S('heal'), seq([{ t: 0, d: 0.1, f: 523 }, { t: 0.1, d: 0.1, f: 659 }, { t: 0.2, d: 0.2, f: 784 }]));
wav(S('shield'), mix(tone(0.4, 400, 800, 0.02, 0.2, 'sin', 0.6), tone(0.4, 405, 805, 0.02, 0.2, 'sin', 0.6)));
wav(S('gen_done'), seq([{ t: 0, d: 0.12, f: 392 }, { t: 0.12, d: 0.12, f: 523 }, { t: 0.24, d: 0.12, f: 659 }, { t: 0.36, d: 0.3, f: 784 }]));
wav(S('gate_open'), mix(tone(1.2, 70, 110, 0.1, 0.8, 'sq', 0.5), noise(1.2, 0.1, 0.5, 0.05, 0.8)));
wav(S('capture'), mix(tone(0.6, 220, 80, 0.005, 0.2, 'sq', 0.6), noise(0.3, 0.002, 0.06, 0.3, 0.7)));
wav(S('ui_click'), tone(0.07, 700, 500, 0.002, 0.025, 'tri', 0.7));
wav(S('ui_hover'), tone(0.05, 900, 900, 0.002, 0.02, 'sin', 0.3));
wav(S('mg_ok'), seq([{ t: 0, d: 0.08, f: 700 }, { t: 0.08, d: 0.14, f: 1050 }]));
wav(S('mg_fail'), tone(0.3, 220, 110, 0.005, 0.12, 'sq', 0.6));
wav(S('heartbeat'), mix(tone(0.15, 60, 45, 0.005, 0.05, 'sin', 1), (() => { const o = buf(0.5); const t = tone(0.15, 55, 40, 0.005, 0.05, 'sin', 0.8); o.set(t, Math.floor(0.2 * SR)); return o; })()));
wav(S('escape'), seq([{ t: 0, d: 0.15, f: 523 }, { t: 0.15, d: 0.15, f: 659 }, { t: 0.3, d: 0.15, f: 784 }, { t: 0.45, d: 0.4, f: 1047 }]));
wav(S('hide'), noise(0.25, 0.04, 0.08, 0.2, 0.6));
wav(S('dialog'), tone(0.06, 380, 420, 0.003, 0.02, 'tri', 0.5));
{ const o = buf(4); let y = 0; for (let i = 0; i < o.length; i++) { y += (rnd() * 2 - 1 - y) * 0.02; o[i] = y * (0.6 + 0.4 * Math.sin(i / SR * 1.2)) * 3; } for (let i = 0; i < 2000; i++) o[i] *= i / 2000, o[o.length - 1 - i] *= i / 2000; wav(S('ambient_wind'), o); }
// música: bucles cortos con bajo + melodía
function song(bpm, bars, chords, mel, wave, bassW, drums) {
  const beat = 60 / bpm, total = bars * 4 * beat, n = [];
  for (let b = 0; b < bars; b++) { const c = chords[b % chords.length]; for (let k = 0; k < 4; k++) { n.push({ t: (b * 4 + k) * beat, d: beat * 0.9, f: c[0] / 2, w: bassW, v: 0.5 }); } }
  mel.forEach((m, i) => { if (m) n.push({ t: i * beat / 2, d: beat * 0.45, f: m, w: wave, v: 0.35 }); });
  const o = seq(n), L = Math.floor(total * SR), out = new Float32Array(L);
  for (let i = 0; i < L; i++) out[i] = o[i] || 0;
  if (drums) for (let k = 0; k < bars * 4; k++) { const t = noise(0.08, 0.001, 0.02, 0.5, 0.4), kk = Math.floor(k * beat * SR); for (let i = 0; i < t.length && kk + i < L; i++) out[kk + i] += t[i] * (k % 2 ? 1 : 0.4); if (drums > 1) { const h = Math.floor((k + 0.5) * beat * SR); for (let i = 0; i < 700 && h + i < L; i++) out[h + i] += (rnd() - 0.5) * 0.25 * (1 - i / 700); } }
  return out;
}
const C = { C: [261.6], G: [196], Am: [220], F: [174.6], Em: [164.8], Dm: [146.8] };
const nt = { c4: 261.6, d4: 293.7, e4: 329.6, f4: 349.2, g4: 392, a4: 440, b4: 493.9, c5: 523.3, d5: 587.3, e5: 659.3, g5: 784, a3: 220, g3: 196, e3: 164.8 };
const n = nt;
wav(M('menu'), song(92, 8, [C.C, C.Am, C.F, C.G], [n.e4, 0, n.g4, 0, n.c5, 0, n.g4, 0, n.a3 * 2, 0, n.c5, 0, n.e4 * 1.5, 0, n.c5, 0, n.f4, 0, n.a4, 0, n.c5, 0, n.a4, 0, n.g4, 0, n.b4, 0, n.d5, 0, n.g4, 0], 'tri', 'sin', 0));
wav(M('bear_village'), song(100, 8, [C.C, C.G, C.Am, C.F], [n.g4, n.e4, n.g4, n.c5, 0, n.g4, n.e4, 0, n.d4, n.g4, n.b4, n.g4, 0, n.d5, n.b4, 0, n.e4, n.a4, n.c5, n.a4, 0, n.e5, n.c5, 0, n.f4, n.a4, n.c5, n.a4, n.g4, 0, n.e4, 0], 'sin', 'tri', 1));
wav(M('chase'), song(150, 8, [C.Am, C.Am, C.F, C.Em], [n.a4, n.a4, 0, n.c5, n.a4, 0, n.e5, 0, n.a4, n.a4, 0, n.c5, n.b4, 0, n.g4, 0, n.a4, n.c5, n.f4 * 2, n.c5, n.a4, 0, n.f4, 0, n.e4, n.g4, n.b4, n.g4, n.e5, 0, n.b4, 0], 'sq', 'sq', 2));
wav(M('victory'), seq([{ t: 0, d: .2, f: 523 }, { t: .2, d: .2, f: 659 }, { t: .4, d: .2, f: 784 }, { t: .6, d: .5, f: 1047 }, { t: 1.2, d: .2, f: 784 }, { t: 1.4, d: .7, f: 1047 }].map((x) => ({ ...x, v: .6 }))));
wav(M('defeat'), seq([{ t: 0, d: .4, f: 392 }, { t: .4, d: .4, f: 349 }, { t: .8, d: .4, f: 311 }, { t: 1.2, d: 1, f: 262 }].map((x) => ({ ...x, v: .6 }))));
console.log('audio listo');
