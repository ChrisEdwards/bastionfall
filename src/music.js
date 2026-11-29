// Procedural soundtrack: one heroic theme, many arrangements. Pure WebAudio, no samples.
//   title  - majestic horns + choir          build  - gentle flute + harp
//   battle - 3 escalating tiers (key + tempo climb), intensity-reactive layers
//   boss   - heavy, chromatic, taiko march    win / lose - fanfare / lament
// A look-ahead sequencer renders one bar at a time; mode changes are quantised to bars
// (or cut in on the next beat when urgent). Kicks sidechain-pump the harmonic layers.

const SEMI = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
export const midi = (s) => {
  const m = /^([A-G])([#b]?)(-?\d)$/.exec(s);
  return 12 * (Number(m[3]) + 1) + SEMI[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
};
export const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
const pcOf = (sym) => { const m = /^([A-G])([#b]?)/.exec(sym); return (SEMI[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + 12) % 12; };
const isMinor = (sym) => /^[A-G][#b]?m/.test(sym);
const third = (sym) => (isMinor(sym) ? 3 : 4);
const mel = (s) => (s.trim() ? s.trim().split(/\s+/).map((tok) => { const [st, nm, ln] = tok.split(':'); return [Number(st), midi(nm), Number(ln)]; }) : []);

// ---------------------------------------------------------------- composition data
const THEME_CHORDS = ['Dm', 'Dm', 'Bb', 'Bb', 'F', 'F', 'C', 'C', 'Bb', 'Bb', 'C', 'C', 'Dm', 'Dm', 'A', 'A'];
const THEME_LEAD = [
  '0:A4:6 6:D5:2 8:F5:4 12:E5:2 14:D5:2',
  '0:C5:6 6:D5:2 8:A4:8',
  '0:Bb4:6 6:C5:2 8:D5:4 12:F5:4',
  '0:D5:8 8:C5:4 12:Bb4:4',
  '0:A4:6 6:C5:2 8:F5:4 12:E5:2 14:F5:2',
  '0:G5:6 6:F5:2 8:E5:4 12:C5:4',
  '0:E5:4 4:G5:4 8:E5:4 12:D5:4',
  '0:C5:6 6:D5:2 8:E5:8',
  '0:D5:4 4:F5:4 8:Bb5:6 14:A5:2',
  '0:G5:4 4:F5:4 8:D5:8',
  '0:E5:4 4:G5:4 8:C6:6 14:Bb5:2',
  '0:A5:4 4:G5:4 8:E5:8',
  '0:F5:4 4:A5:4 8:D6:6 14:C6:2',
  '0:Bb5:4 4:A5:4 8:F5:8',
  '0:E5:4 4:A5:4 8:C#6:4 12:E6:4',
  '0:D6:2 2:C#6:2 4:A5:4 8:E5:8',
].map(mel);

const WIN_CHORDS = ['D', 'A', 'Bm', 'G', 'D', 'A', 'G', 'A'];
const WIN_LEAD = [
  '0:F#5:3 3:F#5:1 4:A5:4 8:D6:8',
  '0:C#6:4 4:B5:4 8:A5:8',
  '0:B5:4 4:D6:4 8:F#6:6 14:E6:2',
  '0:D6:4 4:B5:4 8:G5:8',
  '0:A5:4 4:D6:4 8:F#6:4 12:A6:4',
  '0:E6:6 6:D6:2 8:C#6:8',
  '0:B5:4 4:D6:4 8:G6:4 12:F#6:4',
  '0:E6:4 4:C#6:4 8:A5:8',
].map(mel);

const BOSS_CHORDS = ['Dm', 'Eb', 'Dm', 'Eb', 'Bb', 'A', 'Dm', 'A'];
const BOSS_LEAD = [
  '0:D5:3 3:D5:1 4:Eb5:4 8:D5:4 12:A4:4',
  '0:Eb5:3 3:Eb5:1 4:F5:4 8:Eb5:4 12:Bb4:4',
  '0:F5:4 4:E5:2 6:D5:2 8:A4:4 12:D5:4',
  '0:G5:4 4:F5:2 6:Eb5:2 8:Bb4:8',
  '0:D5:4 4:F5:4 8:Bb5:4 12:A5:2 14:G5:2',
  '0:A5:3 3:G5:1 4:F5:4 8:E5:4 12:C#5:4',
  '0:D5:2 2:F5:2 4:A5:4 8:D6:6 14:C6:2',
  '0:Bb5:4 4:A5:4 8:C#6:4 12:E6:4',
].map(mel);

// ---------------------------------------------------------------- the track list
// bpm, bars, key (semitones above D for sfx tuning), render fn defined below.
const BATTLE = [
  { bpm: 142, tr: 0 },   // waves 1-9   D minor
  { bpm: 150, tr: 2 },   // waves 10-19 E minor
  { bpm: 158, tr: 5 },   // waves 20+   G minor
];

export class Music {
  constructor(audio) {
    this.a = audio;
    const c = this.c = audio.ctx;
    this.noise = audio.noiseBuf;
    this.hall = audio.hallIn;
    this.I = 0;
    this.tempoScale = 1;
    this.track = null; this.rig = null; this.mode = null; this.pending = null;
    this.nextBar = 0; this.barIdx = 0; this.barStart = 0; this.sd = 0.1;
    this.beats = [];
    this.tonic = 2; // D
    this.rigs = [];

    // master chain for music: mix -> muffle lowpass -> out
    this.mix = c.createGain();
    this.lp = c.createBiquadFilter(); this.lp.type = 'lowpass'; this.lp.frequency.value = 20000; this.lp.Q.value = 0.5;
    const hpf = c.createBiquadFilter(); hpf.type = 'highpass'; hpf.frequency.value = 36; hpf.Q.value = 0.6;
    this.mix.connect(hpf); hpf.connect(this.lp);
    this.out = audio.musicIn;
    this.lp.connect(this.out);

    // tempo-synced ping-pong delay (dotted 8th) shared by lead/arp/stab sends
    this.delayIn = c.createGain();
    const dl = this.dl = c.createDelay(2), dr = this.dr = c.createDelay(2);
    dl.delayTime.value = dr.delayTime.value = 0.3;
    const fb = c.createGain(); fb.gain.value = 0.38;
    const dtone = c.createBiquadFilter(); dtone.type = 'lowpass'; dtone.frequency.value = 3200;
    const merge = c.createChannelMerger(2);
    this.delayIn.connect(dl);
    dl.connect(dtone); dtone.connect(dr); dr.connect(fb); fb.connect(dl);
    dl.connect(merge, 0, 0); dr.connect(merge, 0, 1);
    const dout = c.createGain(); dout.gain.value = 0.55;
    merge.connect(dout); dout.connect(this.mix);
  }

  // ------------------------------------------------------------ public control
  setMode(mode, { immediate = false } = {}) {
    if (mode === this.mode && !this.pending) return;
    if (this.pending && this.pending.mode === mode) { if (immediate) this.pending.immediate = true; return; }
    if (mode === this.mode) { this.pending = null; return; }
    this.pending = { mode, immediate };
  }
  setIntensity(v) { this.I = v; }
  setTempoScale(s) { this.tempoScale = s; }
  setMuffle(v, tc = 0.12) {
    const f = 380 + Math.pow(1 - Math.min(1, Math.max(0, v)), 3) * 19600;
    this.lp.frequency.setTargetAtTime(f, this.c.currentTime, tc);
  }
  pollBeat() {
    const now = this.c.currentTime;
    let hit = null;
    while (this.beats.length && this.beats[0].t <= now) hit = this.beats.shift();
    if (hit && now - hit.t > 0.25) return null; // stale (tab was throttled)
    return hit;
  }

  // ------------------------------------------------------------ sequencer
  schedule(until) {
    while (this.nextBar < until) {
      if (this.pending) this.begin(this.pending);
      if (!this.track) { this.nextBar = until + 0.05; break; }
      const T = this.track;
      const sd = this.sd = 60 / (T.bpm * this.tempoScale) / 4;
      const i = this.barIdx % T.bars;
      this.barStart = this.nextBar;
      T.bar(this, this.rig, i, this.nextBar, sd, this.I, Math.floor(this.barIdx / T.bars));
      for (let b = 0; b < 4; b++) this.beats.push({ t: this.nextBar + b * 4 * sd, strong: b === 0, bar: i, step: b * 4 });
      this.nextBar += 16 * sd;
      this.barIdx++;
    }
  }

  begin({ mode, immediate }) {
    const c = this.c;
    this.pending = null;
    const now = c.currentTime;
    let t = this.nextBar;
    if (immediate && this.track) {
      // cut in on the next beat instead of waiting out a long bar
      const beat = 4 * this.sd;
      t = this.barStart + Math.ceil((now + 0.12 - this.barStart) / beat) * beat;
      t = Math.min(t, this.nextBar);
      this.rig.out.gain.setValueAtTime(1, t);
      this.rig.out.gain.setTargetAtTime(0, t, 0.09);
      this.beats = this.beats.filter((b) => b.t < t);
    }
    if (this.rig) { const old = this.rig; setTimeout(() => { try { old.out.disconnect(); } catch (e) { /* gone */ } }, 9000); }
    const T = this.track = makeTrack(mode);
    this.mode = mode;
    this.rig = new Rig(this);
    this.nextBar = Math.max(t, now + 0.05);
    this.barIdx = 0;
    this.tonic = (2 + T.key + 12) % 12;
    this.dl.delayTime.setTargetAtTime(60 / (T.bpm * this.tempoScale) * 0.75, now, 0.05);
    this.dr.delayTime.setTargetAtTime(60 / (T.bpm * this.tempoScale) * 0.75, now, 0.05);
    this.sd = 60 / (T.bpm * this.tempoScale) / 4;
    this.barStart = this.nextBar;
    T.enter?.(this, this.rig, this.nextBar, this.sd);
  }

  // ------------------------------------------------------------ tiny node helpers
  _g(v = 1) { const g = this.c.createGain(); g.gain.value = v; return g; }
  _f(type, freq, q = 0.7) { const f = this.c.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q; return f; }
  _o(type, f, t, dur, detune = 0) {
    const o = this.c.createOscillator();
    o.type = type; o.frequency.setValueAtTime(f, t); o.detune.value = detune;
    o.start(t); o.stop(t + dur + 0.05);
    return o;
  }
  _n(t, dur) {
    const s = this.c.createBufferSource();
    s.buffer = this.noise; s.loop = true;
    s.start(t, Math.random() * 1.5); s.stop(t + dur + 0.05);
    return s;
  }
  _env(p, t, peak, a, dur, floor = 0.0001) {
    p.setValueAtTime(floor, t);
    p.exponentialRampToValueAtTime(Math.max(peak, floor * 2), t + a);
    p.exponentialRampToValueAtTime(floor, t + Math.max(dur, a + 0.01));
  }
  _vib(t, dur, oscs, rate = 5.3, depth = 12, delay = 0.25) {
    const lfo = this._o('sine', rate, t, dur + 0.4);
    const lg = this._g(0);
    lg.gain.setValueAtTime(0, t);
    lg.gain.linearRampToValueAtTime(depth, t + delay + 0.3);
    lfo.connect(lg);
    for (const o of oscs) lg.connect(o.detune);
  }
  pump(r, t, depth = 0.5) {
    const p = r.duck.gain;
    p.setValueAtTime(1, t);
    p.linearRampToValueAtTime(1 - depth, t + 0.012);
    p.linearRampToValueAtTime(1, t + 0.17);
  }

  // ------------------------------------------------------------ drums
  kick(r, t, v = 1, pump = 0.5) {
    const o = this._o('sine', 175, t, 0.5), g = this._g(0);
    o.frequency.exponentialRampToValueAtTime(54, t + 0.08);
    o.frequency.exponentialRampToValueAtTime(34, t + 0.4);
    this._env(g.gain, t, 0.7 * v, 0.004, 0.42);
    o.connect(g); g.connect(r.drums);
    const k = this._o('triangle', 1500, t, 0.04), kg = this._g(0);
    k.frequency.exponentialRampToValueAtTime(110, t + 0.025);
    this._env(kg.gain, t, 0.3 * v, 0.002, 0.03);
    k.connect(kg); kg.connect(r.drums);
    if (pump) this.pump(r, t, pump * v);
  }
  snare(r, t, v = 1) {
    const n = this._n(t, 0.22), bp = this._f('bandpass', 1900, 0.7), g = this._g(0);
    this._env(g.gain, t, 0.5 * v, 0.002, 0.2);
    n.connect(bp); bp.connect(g); g.connect(r.drums); g.connect(r.rev);
    const n2 = this._n(t, 0.1), hp = this._f('highpass', 6500, 0.5), g2 = this._g(0);
    this._env(g2.gain, t, 0.18 * v, 0.002, 0.09);
    n2.connect(hp); hp.connect(g2); g2.connect(r.drums);
    const o = this._o('triangle', 260, t, 0.14), og = this._g(0);
    o.frequency.exponentialRampToValueAtTime(150, t + 0.09);
    this._env(og.gain, t, 0.4 * v, 0.002, 0.13);
    o.connect(og); og.connect(r.drums);
  }
  clap(r, t, v = 1) {
    for (let i = 0; i < 4; i++) {
      const tt = t + i * 0.011;
      const n = this._n(tt, 0.18), bp = this._f('bandpass', 1500, 1.3), g = this._g(0);
      this._env(g.gain, tt, (i < 3 ? 0.28 : 0.4) * v, 0.001, i < 3 ? 0.03 : 0.16);
      n.connect(bp); bp.connect(g); g.connect(r.drums); if (i === 3) g.connect(r.rev);
    }
  }
  hat(r, t, v = 0.3, open = false) {
    const n = this._n(t, open ? 0.3 : 0.06), hp = this._f('highpass', 8200, 0.6), g = this._g(0);
    this._env(g.gain, t, v * 1.7, 0.001, open ? 0.26 : 0.045);
    n.connect(hp); hp.connect(g); g.connect(r.drums);
  }
  shaker(r, t, v = 0.15) {
    const n = this._n(t, 0.1), bp = this._f('bandpass', 6200, 1.2), g = this._g(0);
    this._env(g.gain, t, v, 0.012, 0.07);
    n.connect(bp); bp.connect(g); g.connect(r.drums);
  }
  rim(r, t, v = 0.3) {
    const o = this._o('sine', 1250, t, 0.06), g = this._g(0);
    o.frequency.exponentialRampToValueAtTime(820, t + 0.04);
    this._env(g.gain, t, v, 0.001, 0.05);
    o.connect(g); g.connect(r.drums);
    const n = this._n(t, 0.03), hp = this._f('highpass', 3000), ng = this._g(0);
    this._env(ng.gain, t, v * 0.5, 0.001, 0.025);
    n.connect(hp); hp.connect(ng); ng.connect(r.drums);
  }
  taiko(r, t, v = 1, f = 108) {
    const o = this._o('sine', f * 1.7, t, 0.8), g = this._g(0);
    o.frequency.exponentialRampToValueAtTime(f, t + 0.06);
    o.frequency.exponentialRampToValueAtTime(f * 0.62, t + 0.7);
    this._env(g.gain, t, 0.6 * v, 0.003, 0.7);
    o.connect(g); g.connect(r.drums); g.connect(r.rev);
    const n = this._n(t, 0.15), lp = this._f('lowpass', 900, 0.8), ng = this._g(0);
    this._env(ng.gain, t, 0.4 * v, 0.002, 0.12);
    n.connect(lp); lp.connect(ng); ng.connect(r.drums);
  }
  crash(r, t, v = 1, dur = 2.4) {
    const n = this._n(t, dur), hp = this._f('highpass', 3600, 0.5), g = this._g(0);
    this._env(g.gain, t, 0.34 * v, 0.004, dur);
    n.connect(hp); hp.connect(g); g.connect(r.fx);
    const n2 = this._n(t, dur * 0.6), bp = this._f('bandpass', 9200, 1.5), g2 = this._g(0);
    this._env(g2.gain, t, 0.25 * v, 0.004, dur * 0.6);
    n2.connect(bp); bp.connect(g2); g2.connect(r.fx);
  }
  riser(r, t, dur, v = 1) {
    const n = this._n(t, dur), bp = this._f('bandpass', 300, 3), g = this._g(0);
    bp.frequency.setValueAtTime(300, t);
    bp.frequency.exponentialRampToValueAtTime(9000, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.4 * v, t + dur * 0.97);
    g.gain.linearRampToValueAtTime(0, t + dur);
    n.connect(bp); bp.connect(g); g.connect(r.fx);
    const o = this._o('sawtooth', 120, t, dur), lp = this._f('lowpass', 800, 2), og = this._g(0);
    o.frequency.exponentialRampToValueAtTime(1400, t + dur);
    lp.frequency.setValueAtTime(400, t); lp.frequency.exponentialRampToValueAtTime(5000, t + dur);
    og.gain.setValueAtTime(0.0001, t); og.gain.exponentialRampToValueAtTime(0.08 * v, t + dur * 0.97); og.gain.linearRampToValueAtTime(0, t + dur);
    o.connect(lp); lp.connect(og); og.connect(r.fx);
  }
  boom(r, t, v = 1) {
    const o = this._o('sine', 80, t, 1.4), g = this._g(0);
    o.frequency.exponentialRampToValueAtTime(24, t + 1.2);
    this._env(g.gain, t, 0.45 * v, 0.005, 1.3);
    o.connect(g); g.connect(r.fx);
    const n = this._n(t, 0.9), lp = this._f('lowpass', 1800, 0.7), ng = this._g(0);
    lp.frequency.setValueAtTime(1800, t);
    lp.frequency.exponentialRampToValueAtTime(80, t + 0.9);
    this._env(ng.gain, t, 0.35 * v, 0.004, 0.85);
    n.connect(lp); lp.connect(ng); ng.connect(r.fx);
  }

  // ------------------------------------------------------------ melodic instruments
  bass(r, t, m, dur, v = 1, { drive = false, bright = 1 } = {}) {
    const f = hz(m);
    const g = this._g(0);
    const lp = this._f('lowpass', 800, 4);
    lp.frequency.setValueAtTime(Math.min(2600, f * 16) * bright, t);
    lp.frequency.exponentialRampToValueAtTime(Math.max(160, f * 3.2), t + 0.14);
    const a = this._o('sawtooth', f, t, dur + 0.1), b = this._o('square', f, t, dur + 0.1, -9), s = this._o('sine', f, t, dur + 0.1);
    const bg = this._g(0.45), sg = this._g(0.4);
    let head = lp;
    if (drive) {
      const ws = this.c.createWaveShaper(); ws.curve = this.a.driveCurve; ws.oversample = '2x';
      lp.connect(ws); head = ws;
    }
    a.connect(lp); b.connect(bg); bg.connect(lp); s.connect(sg); sg.connect(g);
    head.connect(g);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.6 * v, t + 0.006);
    g.gain.setValueAtTime(0.5 * v, t + Math.max(0.02, dur * 0.7));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.06);
    g.connect(r.bass);
  }
  pad(r, t, notes, dur, v = 1, bright = 1300) {
    const g = this._g(0), lp = this._f('lowpass', bright, 0.6);
    lp.frequency.setValueAtTime(bright * 0.5, t);
    lp.frequency.linearRampToValueAtTime(bright, t + Math.min(1.2, dur * 0.5));
    for (const m of notes) for (const d of [-9, 9]) {
      const o = this._o('sawtooth', hz(m), t, dur + 0.9, d);
      const og = this._g(0.25 / notes.length * 4);
      o.connect(og); og.connect(lp);
    }
    const a = Math.min(0.5, dur * 0.3);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.22 * v, t + a);
    g.gain.setValueAtTime(0.22 * v, t + Math.max(a + 0.01, dur - 0.05));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.8);
    lp.connect(g); g.connect(r.pad);
  }
  choir(r, t, notes, dur, v = 1, vowel = 'ah') {
    const F = { ah: [[780, 1150], [9, 11]], oh: [[520, 860], [9, 10]], oo: [[330, 800], [8, 9]] }[vowel];
    const g = this._g(0), mixer = this._g(1);
    const oscs = [];
    for (const m of notes) for (const d of [-8, 7]) {
      const o = this._o('sawtooth', hz(m), t, dur + 0.7, d);
      oscs.push(o);
      o.connect(mixer);
    }
    for (let k = 0; k < 2; k++) {
      const bp = this._f('bandpass', F[0][k], F[1][k]), bg = this._g(k === 0 ? 1 : 0.6);
      mixer.connect(bp); bp.connect(bg); bg.connect(g);
    }
    this._vib(t, dur, oscs, 5, 14, 0.4);
    const a = Math.min(0.7, dur * 0.4);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.5 * v, t + a);
    g.gain.setValueAtTime(0.5 * v, t + Math.max(a + 0.01, dur - 0.05));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.6);
    g.connect(r.choir);
  }
  stab(r, t, notes, dur, v = 1, bright = 1) {
    const g = this._g(0), lp = this._f('lowpass', 500, 1.5);
    lp.frequency.setValueAtTime(500, t);
    lp.frequency.exponentialRampToValueAtTime(4200 * bright, t + 0.03);
    lp.frequency.exponentialRampToValueAtTime(1100, t + Math.max(0.1, dur));
    const oscs = [];
    for (const m of notes) for (const d of [-7, 7]) {
      const o = this._o('sawtooth', hz(m), t, dur + 0.2, d);
      o.frequency.setValueAtTime(hz(m) * 0.97, t);
      o.frequency.exponentialRampToValueAtTime(hz(m), t + 0.045);
      const og = this._g(0.26);
      o.connect(og); og.connect(lp); oscs.push(o);
    }
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.8 * v, t + 0.014);
    g.gain.exponentialRampToValueAtTime(0.5 * v, t + Math.min(0.16, dur * 0.6));
    g.gain.setValueAtTime(0.5 * v, t + Math.max(0.17, dur * 0.8));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.12);
    lp.connect(g); g.connect(r.stab);
  }
  lead(r, t, m, dur, v = 1, kind = 'brass') {
    const f = hz(m);
    const g = this._g(0);
    const L = dur + 0.4;
    const oscs = [];
    let head;
    if (kind === 'flute') {
      const a = this._o('sine', f, t, L), b = this._o('triangle', f * 2, t, L), bg = this._g(0.12);
      a.connect(g); b.connect(bg); bg.connect(g); oscs.push(a, b);
      const n = this._n(t, L), bp = this._f('bandpass', f * 2.5, 2), ng = this._g(0.06);
      n.connect(bp); bp.connect(ng); ng.connect(g);
      this._vib(t, dur, oscs, 5.1, 10, 0.22);
    } else {
      const lp = this._f('lowpass', 1500, 1.4);
      lp.frequency.setValueAtTime(Math.min(f * 2.5, 2200), t);
      lp.frequency.exponentialRampToValueAtTime(Math.min(f * (kind === 'saw3' ? 9 : 7), 6500), t + 0.07);
      lp.frequency.exponentialRampToValueAtTime(Math.min(f * 4.5, 3800), t + Math.max(0.2, dur));
      const dets = kind === 'saw3' ? [-15, 0, 15] : [-6, 6];
      for (const d of dets) { const o = this._o('sawtooth', f, t, L, d); const og = this._g(kind === 'saw3' ? 0.34 : 0.45); o.connect(og); og.connect(lp); oscs.push(o); }
      const sq = this._o('square', f, t, L, 0), sg = this._g(0.16);
      sq.connect(sg); sg.connect(lp); oscs.push(sq);
      this._vib(t, dur, oscs, 5.4, kind === 'saw3' ? 9 : 13, 0.28);
      head = lp; head.connect(g);
    }
    const a = kind === 'flute' ? 0.07 : 0.03;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.5 * v, t + a);
    g.gain.exponentialRampToValueAtTime(0.4 * v, t + Math.max(a + 0.02, Math.min(0.25, dur * 0.7)));
    g.gain.setValueAtTime(0.4 * v, t + Math.max(a + 0.03, dur * 0.85));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur + 0.16);
    g.connect(r.lead);
  }
  pluck(r, t, m, v = 0.3, dec = 0.5, bright = 4200, dest = null) {
    const f = hz(m);
    const g = this._g(0), lp = this._f('lowpass', bright, 0.7);
    lp.frequency.setValueAtTime(bright, t);
    lp.frequency.exponentialRampToValueAtTime(Math.max(600, bright * 0.2), t + dec);
    const a = this._o('triangle', f, t, dec), b = this._o('sine', f * 2, t, dec * 0.6);
    const bg = this._g(0.3);
    a.connect(lp); b.connect(bg); bg.connect(lp);
    if (dec > 0.6) { const c2 = this._o('sine', f * 3, t, dec * 0.3), cg = this._g(0.12); c2.connect(cg); cg.connect(lp); }
    this._env(g.gain, t, v, 0.003, dec);
    lp.connect(g); g.connect(dest || r.arp);
  }
  bell(r, t, m, v = 0.3, dec = 2.2, dest = null) {
    const f = hz(m);
    const g = this._g(1);
    [[1, 1, 1], [2.76, 0.5, 0.55], [5.4, 0.28, 0.35], [8.93, 0.14, 0.2]].forEach(([ratio, amp, dk]) => {
      const o = this._o('sine', f * ratio, t, dec * dk), pg = this._g(0);
      this._env(pg.gain, t, v * amp, 0.002, dec * dk);
      o.connect(pg); pg.connect(g);
    });
    g.connect(dest || r.arp);
  }
}

// ---------------------------------------------------------------- per-track mixing rig
class Rig {
  constructor(k) {
    const c = k.c;
    this.out = c.createGain();
    this.out.connect(k.mix);
    this.duck = c.createGain();
    this.duck.connect(this.out);
    const grp = (dest, vol, rev = 0, del = 0) => {
      const g = c.createGain(); g.gain.value = vol; g.connect(dest);
      if (rev) { const s = c.createGain(); s.gain.value = rev; g.connect(s); s.connect(k.hall); }
      if (del) { const s = c.createGain(); s.gain.value = del; g.connect(s); s.connect(k.delayIn); }
      return g;
    };
    this.rev = c.createGain(); this.rev.gain.value = 0.22; this.rev.connect(k.hall);
    this.drums = grp(this.out, 0.85, 0.04);
    this.bass = grp(this.duck, 0.6);
    this.pad = grp(this.duck, 0.55, 0.35);
    this.choir = grp(this.duck, 0.5, 0.5);
    this.stab = grp(this.duck, 0.7, 0.22, 0.1);
    this.lead = grp(this.duck, 0.85, 0.3, 0.32);
    this.arp = grp(this.duck, 0.65, 0.2, 0.4);
    this.fx = grp(this.out, 0.8, 0.4);
  }
}

// ---------------------------------------------------------------- chord helpers
const bassRoot = (sym, tr = 0) => 36 + pcOf(sym) + tr;
const triad4 = (sym, tr = 0) => { const r = 60 + pcOf(sym) + tr; return [r, r + third(sym), r + 7]; };
const padVoicing = (sym, tr = 0) => { const r = 48 + pcOf(sym) + tr; return [r, r + 7, r + 12 + third(sym), r + 12]; };
const arpTones = (sym, tr = 0) => { const r = 60 + pcOf(sym) + tr; return [r, r + third(sym), r + 7, r + 12, r + 12 + third(sym), r + 19, r + 24]; };
// how many bars (from i) the same chord lasts
const chordSpan = (chords, i) => { let n = 1; while (n < chords.length && chords[(i + n) % chords.length] === chords[i] && n < chords.length - 1) n++; return n; };
const chordChanges = (chords, i) => i === 0 || chords[i] !== chords[i - 1];

// Plays a melody bar. `o` = octave shift, kind = timbre.
function playLead(k, r, bars, i, t, sd, v, kind, o = 0, tr = 0, lenMul = 1) {
  for (const [st, m, ln] of bars[i]) k.lead(r, t + st * sd, m + o + tr, Math.max(0.1, ln * sd * 0.94 * lenMul), v, kind);
}

// ---------------------------------------------------------------- track factories
function makeTrack(mode) {
  if (mode === 'title') return TITLE;
  if (mode === 'build') return BUILD;
  if (mode === 'boss') return BOSS;
  if (mode === 'win') return WIN;
  if (mode === 'lose') return LOSE;
  return battleTrack(Number(mode.replace('battle', '')) || 0);
}

// ---- title: stately theme, choir and horns
const TITLE = {
  bpm: 76, bars: 16, key: 0,
  enter(k, r, t) { k.crash(r, t, 0.8); k.taiko(r, t, 1, 90); k.boom(r, t, 0.4); },
  bar(k, r, i, t, sd, I, loop) {
    const sym = THEME_CHORDS[i];
    const span = chordSpan(THEME_CHORDS, i);
    const bd = 16 * sd;
    if (chordChanges(THEME_CHORDS, i)) {
      k.pad(r, t, padVoicing(sym), bd * span, 1, 1500);
      k.choir(r, t, [60 + pcOf(sym), 60 + pcOf(sym) + 7, 72 + pcOf(sym)], bd * span, 0.7, i < 8 ? 'oh' : 'ah');
    }
    k.bass(r, t, bassRoot(sym), bd * 0.95, 0.9, { bright: 0.6 });
    // timpani march
    k.taiko(r, t, i % 8 === 0 ? 1 : 0.7, 82);
    k.taiko(r, t + 8 * sd, 0.55, 90);
    if (i >= 8) { k.taiko(r, t + 6 * sd, 0.35, 100); k.taiko(r, t + 14 * sd, 0.4, 110); }
    if (i % 8 === 0) k.crash(r, t, 0.6);
    // harp arpeggio, 8ths
    const tones = arpTones(sym);
    const pat = [0, 1, 2, 3, 4, 3, 2, 1];
    for (let s = 0; s < 16; s += 2) k.pluck(r, t + s * sd, tones[pat[(s / 2) % 8]], 0.28, 1.1, 3800);
    // melody: horns, flute double an octave up
    playLead(k, r, THEME_LEAD, i, t, sd, 0.85, 'brass', -12);
    playLead(k, r, THEME_LEAD, i, t, sd, 0.4, 'flute', 0);
    if (i >= 8) playLead(k, r, THEME_LEAD, i, t, sd, 0.25, 'saw3', 0);
    // glockenspiel sparkle on chord changes
    if (chordChanges(THEME_CHORDS, i)) k.bell(r, t + 2 * sd, 72 + pcOf(sym), 0.1, 2.4, r.fx);
  },
};

// ---- build: calm, light, hopeful
const BUILD = {
  bpm: 102, bars: 16, key: 0,
  enter(k, r, t) { k.bell(r, t, 86, 0.12, 2.8, r.fx); },
  bar(k, r, i, t, sd, I, loop) {
    const sym = THEME_CHORDS[i];
    const span = chordSpan(THEME_CHORDS, i);
    const bd = 16 * sd;
    if (chordChanges(THEME_CHORDS, i)) k.pad(r, t, padVoicing(sym), bd * span, 0.8, 1100);
    // plucky bass: root, fifth, octave
    const root = bassRoot(sym);
    for (const [s, off, ln, vv] of [[0, 0, 3, 0.8], [6, 7, 2, 0.5], [8, 0, 3, 0.7], [11, 12, 2, 0.45], [14, 7, 2, 0.5]]) k.bass(r, t + s * sd, root + off, ln * sd * 0.9, vv, { bright: 0.55 });
    // gentle percussion: soft kick, shaker, rim
    k.kick(r, t, 0.5, 0.25); k.kick(r, t + 8 * sd, 0.4, 0.25);
    for (let s = 0; s < 16; s += 2) k.shaker(r, t + s * sd, s % 4 === 0 ? 0.1 : 0.16);
    k.rim(r, t + 4 * sd, 0.18); k.rim(r, t + 12 * sd, 0.16);
    // marimba/harp arpeggio
    const tones = arpTones(sym);
    const pat = [0, 2, 1, 3, 2, 4, 3, 2];
    for (let s = 0; s < 16; s += 2) k.pluck(r, t + s * sd, tones[pat[(s / 2) % 8]], 0.26, 0.9, 3600);
    // flute melody
    playLead(k, r, THEME_LEAD, i, t, sd, 0.75, 'flute', 0);
  },
};

// ---- battle: the theme at full tilt
function battleTrack(tierIdx) {
  const cfg = BATTLE[Math.min(2, Math.max(0, tierIdx))];
  const T = cfg.tr;
  return {
    bpm: cfg.bpm, bars: 16, key: T,
    enter(k, r, t, sd) { k.crash(r, t, 0.9); k.taiko(r, t, 1, 100); k.boom(r, t, 0.35); k.riser(r, Math.max(k.c.currentTime, t - 8 * sd), 8 * sd, 0.5); },
    bar(k, r, i, t, sd, I, loop) {
      const sym = THEME_CHORDS[i];
      const bd = 16 * sd;
      const tier = BATTLE.indexOf(cfg);
      // --- harmony
      if (chordChanges(THEME_CHORDS, i)) k.pad(r, t, padVoicing(sym, T), bd * chordSpan(THEME_CHORDS, i), 1, 1700 + I * 1500);
      if (I > 0.7 && chordChanges(THEME_CHORDS, i)) k.choir(r, t, [60 + pcOf(sym) + T, 67 + pcOf(sym) + T, 72 + pcOf(sym) + T], bd * chordSpan(THEME_CHORDS, i), 0.6, 'ah');
      // --- drums: four on the floor, backbeat, hats, taiko
      for (const s of [0, 4, 8, 12]) k.kick(r, t + s * sd, s === 0 ? 1 : 0.85, 0.55);
      if (i % 2 === 1) k.kick(r, t + 14 * sd, 0.6, 0.3);
      if (I > 0.6 && i % 4 === 3) k.kick(r, t + 10 * sd, 0.65, 0.3);
      k.snare(r, t + 4 * sd, 1); k.snare(r, t + 12 * sd, 1);
      k.clap(r, t + 4 * sd, 0.7); k.clap(r, t + 12 * sd, 0.7);
      if (I > 0.3) for (let s = 0; s < 16; s += 2) k.hat(r, t + s * sd, s % 4 === 2 ? 0.34 : 0.2, s === 14 && i % 2 === 1);
      if (I > 0.6 || tier > 0) for (let s = 1; s < 16; s += 2) k.hat(r, t + s * sd, 0.1);
      if (I > 0.4) { k.taiko(r, t, 0.8, 96); k.taiko(r, t + 8 * sd, 0.6, 110); }
      if (I > 0.7) { k.taiko(r, t + 6 * sd, 0.45, 124); k.taiko(r, t + 11 * sd, 0.5, 100); }
      // --- fills, crashes, risers
      if (i % 8 === 0) k.crash(r, t, 0.7);
      if (i % 8 === 7) {
        for (let s = 12; s < 16; s++) k.snare(r, t + s * sd, 0.45 + (s - 12) * 0.13);
        if (I > 0.5) for (let s = 8; s < 12; s += 2) k.taiko(r, t + s * sd, 0.5, 140 - (s - 8) * 8);
      }
      if (i % 8 === 6 && I > 0.5) k.riser(r, t, 2 * bd, 0.5);
      // --- bass gallop (root pedal with octave pops)
      if (I > 0.25) {
        const root = bassRoot(sym, T);
        const pat = { 0: 0, 2: 0, 3: 0, 4: 0, 6: 0, 7: 12, 8: 0, 10: 0, 11: 0, 12: 0, 14: 7, 15: 0 };
        for (const s of Object.keys(pat).map(Number)) {
          const ln = pat[s + 1] === undefined ? 2 : 1;
          k.bass(r, t + s * sd, root + pat[s], ln * sd * 0.92, s % 4 === 0 ? 1 : 0.75, { drive: tier >= 1 });
        }
      }
      // --- brass stabs
      if (I > 0.45) {
        const ch = triad4(sym, T);
        k.stab(r, t, ch, 5 * sd, 1, 1 + tier * 0.1);
        k.stab(r, t + 6 * sd, ch, 2 * sd, 0.75);
        k.stab(r, t + 10 * sd, ch, 2 * sd, 0.75);
        if (i >= 8 || tier > 0) k.stab(r, t + 14 * sd, ch, 2 * sd, 0.6);
      }
      // --- 16th-note arpeggio
      if (I > 0.3) {
        const tones = arpTones(sym, T);
        const idx = [0, 2, 1, 3, 2, 4, 3, 5];
        for (let s = 0; s < 16; s++) k.pluck(r, t + s * sd, tones[idx[s % 8] % tones.length] + (tier === 2 && s % 8 > 3 ? 0 : 0), 0.15, 0.32, 5000);
      }
      // --- the theme itself
      if (I > 0.52) {
        playLead(k, r, THEME_LEAD, i, t, sd, 1, tier === 0 ? 'brass' : 'saw3', 0, T);
        if (loop % 2 === 1 || tier > 0) playLead(k, r, THEME_LEAD, i, t, sd, 0.45, 'brass', 12, T);
        if (I > 0.85) playLead(k, r, THEME_LEAD, i, t, sd, 0.35, 'brass', -12, T);
      }
    },
  };
}

// ---- boss: dread, chromatic, taiko march
const BOSS = {
  bpm: 136, bars: 8, key: 0,
  enter(k, r, t, sd) { k.boom(r, t, 1); k.crash(r, t, 1, 3); k.taiko(r, t, 1, 70); k.riser(r, Math.max(k.c.currentTime, t - 8 * sd), 8 * sd, 0.7); },
  bar(k, r, i, t, sd, I, loop) {
    const sym = BOSS_CHORDS[i];
    const bd = 16 * sd;
    const pc = pcOf(sym);
    // drone + dark strings + chanting choir
    k.pad(r, t, [38 + pc - 2, 50 + pc - 2, 57 + pc - 2, 62 + pc - 2].map((m) => m + (pc > 7 ? -12 : 0)), bd, 1.1, 900);
    const pa = pc > 7 ? pc - 12 : pc;
    k.choir(r, t, [48 + pa, 55 + pa], bd * 0.9, 0.8, i % 2 ? 'oo' : 'oh');
    // sub pulse (distorted 8ths)
    const root = bassRoot(sym) + (pc > 7 ? -12 : 0);
    for (let s = 0; s < 16; s += 2) k.bass(r, t + s * sd, root + (s % 8 === 6 ? 1 : 0), sd * 1.7, s % 8 === 0 ? 1 : 0.7, { drive: true, bright: 0.8 });
    // drums: heavy syncopated kick + taiko + backbeat
    for (const s of [0, 3, 8, 11]) k.kick(r, t + s * sd, s === 0 ? 1 : 0.8, 0.5);
    k.snare(r, t + 4 * sd, 1); k.snare(r, t + 12 * sd, 1); k.clap(r, t + 12 * sd, 0.8);
    for (const s of [0, 4, 8, 12]) k.taiko(r, t + s * sd, s === 0 ? 1 : 0.7, 64 + (s === 8 ? 8 : 0));
    if (I > 0.6) for (const s of [6, 10, 14, 15]) k.taiko(r, t + s * sd, 0.5, 92 - (s - 6) * 3);
    for (let s = 0; s < 16; s += 2) k.hat(r, t + s * sd, s % 4 === 2 ? 0.3 : 0.18, s === 14);
    if (i % 4 === 0) k.crash(r, t, 0.8, 2.8);
    if (i % 4 === 3) { for (let s = 12; s < 16; s++) k.snare(r, t + s * sd, 0.4 + (s - 12) * 0.15); k.riser(r, t + 4 * sd, 12 * sd, 0.6); }
    // brass BRAAM on bar line + stabs
    const ch = triad4(sym, 0).map((m) => m - 12);
    k.stab(r, t, ch, 7 * sd, 1.2, 0.8);
    k.stab(r, t + 8 * sd, ch, 3 * sd, 0.8);
    if (i >= 4) k.stab(r, t + 11 * sd, ch, 2 * sd, 0.7);
    // violin ostinato (root, b2, root, leading tone)
    if (I > 0.35) {
      const base = 72 + pa;
      const seq = [0, 1, 0, -1, 0, 1, 0, -1];
      for (let s = 0; s < 16; s += 2) k.lead(r, t + s * sd, base + seq[(s / 2) % 8], sd * 1.5, 0.28, 'saw3');
    }
    // the boss motif
    playLead(k, r, BOSS_LEAD, i, t, sd, 0.95, 'brass', 0);
    playLead(k, r, BOSS_LEAD, i, t, sd, 0.5, 'saw3', -12);
  },
};

// ---- victory
const WIN = {
  bpm: 126, bars: 8, key: 0,
  enter(k, r, t, sd) {
    k.crash(r, t, 1, 3.5); k.boom(r, t, 0.5);
    for (let s = 0; s < 8; s++) k.taiko(r, t + s * sd * 0.5, 0.3 + s * 0.08, 110);
    k.bell(r, t, 98, 0.15, 3, r.fx);
  },
  bar(k, r, i, t, sd, I, loop) {
    const sym = WIN_CHORDS[i];
    const bd = 16 * sd;
    k.pad(r, t, padVoicing(sym, 0), bd, 1, 2200);
    k.choir(r, t, [60 + pcOf(sym), 67 + pcOf(sym), 72 + pcOf(sym)], bd * 0.95, 0.7, 'ah');
    const root = bassRoot(sym);
    for (let s = 0; s < 16; s += 2) k.bass(r, t + s * sd, root + (s % 4 === 2 ? 12 : 0), sd * 1.7, 0.85, { bright: 0.9 });
    for (const s of [0, 4, 8, 12]) k.kick(r, t + s * sd, 0.8, 0.45);
    k.clap(r, t + 4 * sd, 0.8); k.clap(r, t + 12 * sd, 0.8);
    for (let s = 0; s < 16; s += 2) k.hat(r, t + s * sd, s % 4 === 2 ? 0.3 : 0.17, s === 14);
    k.taiko(r, t, 0.8, 100); k.taiko(r, t + 8 * sd, 0.55, 110);
    if (i === 0) k.crash(r, t, 0.8);
    if (i === 7) for (let s = 12; s < 16; s++) k.snare(r, t + s * sd, 0.4 + (s - 12) * 0.14);
    const ch = triad4(sym);
    k.stab(r, t, ch, 4 * sd, 0.9); k.stab(r, t + 6 * sd, ch, 2 * sd, 0.7); k.stab(r, t + 10 * sd, ch, 2 * sd, 0.7);
    const tones = arpTones(sym);
    for (let s = 0; s < 16; s++) k.pluck(r, t + s * sd, tones[[0, 2, 1, 3, 2, 4, 3, 5][s % 8]], 0.14, 0.3, 5200);
    playLead(k, r, WIN_LEAD, i, t, sd, 1, 'brass', 0);
    playLead(k, r, WIN_LEAD, i, t, sd, 0.4, 'saw3', 12);
    for (const [st, m] of WIN_LEAD[i]) k.bell(r, t + st * sd, m + 12, 0.1, 1.6, r.lead);
  },
};

// ---- defeat: the theme as a lament
const LOSE = {
  bpm: 58, bars: 8, key: 0,
  enter(k, r, t) { k.boom(r, t, 0.8); k.bell(r, t, 62, 0.25, 5, r.fx); },
  bar(k, r, i, t, sd, I, loop) {
    const sym = THEME_CHORDS[i];
    const bd = 16 * sd;
    if (chordChanges(THEME_CHORDS.slice(0, 8), i)) k.pad(r, t, padVoicing(sym, -12), bd * chordSpan(THEME_CHORDS.slice(0, 8), i), 1, 650);
    if (i % 2 === 0) k.choir(r, t, [48 + pcOf(sym), 55 + pcOf(sym)], bd * 2 * 0.95, 0.55, 'oo');
    k.taiko(r, t, 0.9, 62); k.taiko(r, t + 3 * sd, 0.45, 62);
    if (i === 0 || i === 4) k.boom(r, t, 0.35);
    for (const [st, m, ln] of THEME_LEAD[i]) k.bell(r, t + st * sd, m - 12, 0.2, Math.max(1.4, ln * sd * 1.3), r.lead);
    for (const [st, m] of THEME_LEAD[i]) k.pluck(r, t + st * sd + 0.01, m - 24, 0.12, 1.8, 1200, r.pad);
  },
};
