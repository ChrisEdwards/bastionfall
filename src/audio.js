// Procedural WebAudio engine: layered synth SFX (spatialised, key-tuned), ambience, and the music director.
// No audio files. Everything is built from oscillators, noise, FM and formant filters.
import { Music, hz } from './music.js';

const PENTA = [0, 3, 5, 7, 10]; // minor pentatonic, so pickups always sit inside the music's key

// per-sound throttles (ms) and priority (0 = may be dropped under load)
const GATE = {
  arrow: 40, hit: 35, die: 35, coin: 45, ding: 45, cannon: 70, frost: 110, zap: 60, snipe: 80, boom: 45, step: 120,
  hover: 40, click: 25, shatter: 60, spawn: 90, heal: 200, crit: 60, tick: 30, chill: 90, pop: 30,
};
const PRI = { arrow: 0, hit: 0, die: 0, coin: 0, ding: 0, hover: 0, tick: 0, chill: 0, pop: 0, heal: 0, spawn: 0, shatter: 0 };

export class Audio {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.last = {};
    this.load = [];
    this.pm = 1;
    this.tOff = 0;
    this.testMode = false;
    this.spatial = null; // (pos) => {pan, gain}
    this.musicMode = null;
    this.volume = 1;
    this.intensity = 0;
    this.intensityTarget = 0;
    this.paused = false;
    this.slowT = 0;
  }

  // `ctx` may be passed for offline rendering (tests)
  init(ctx = null) {
    if (this.ctx) {
      if (this.ctx.state === 'suspended' && this.ctx.resume) this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!ctx && !AC) return;
    const c = this.ctx = ctx || new AC({ latencyHint: 'interactive' });
    const sr = c.sampleRate;

    // ---- master: bus -> glue compressor -> hard-ish limiter -> out
    this.master = c.createGain();
    this.master.gain.value = this.muted ? 0 : 0.9;
    const comp = c.createDynamicsCompressor();
    comp.threshold.value = -16; comp.knee.value = 14; comp.ratio.value = 4; comp.attack.value = 0.003; comp.release.value = 0.16;
    const lim = c.createDynamicsCompressor();
    lim.threshold.value = -3; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = 0.001; lim.release.value = 0.08;
    this.master.connect(comp); comp.connect(lim); lim.connect(c.destination);

    // ---- reverbs: a tight room for sfx, a big hall for music
    const room = this.makeIR(1.5, 2.8, 0.55);
    const hall = this.makeIR(3.4, 2.2, 0.8);
    this.sfxRev = c.createGain();
    const rc = c.createConvolver(); rc.buffer = room;
    const rg = c.createGain(); rg.gain.value = 0.8;
    this.sfxRev.connect(rc); rc.connect(rg); rg.connect(this.master);
    this.hallIn = c.createGain();
    const hc = c.createConvolver(); hc.buffer = hall;
    const hg = c.createGain(); hg.gain.value = 0.7;
    this.hallIn.connect(hc); hc.connect(hg); hg.connect(this.master);

    // ---- buses
    this.sfx = c.createGain(); this.sfx.gain.value = 1.0; this.sfx.connect(this.master);
    this.musicDuck = c.createGain(); this.musicDuck.connect(this.master);
    this.musicIn = c.createGain(); this.musicIn.gain.value = 0.34; this.musicIn.connect(this.musicDuck);
    this.amb = c.createGain(); this.amb.gain.value = 0.6; this.amb.connect(this.master);

    // ---- noise sources
    const mk = (len, fn) => { const b = c.createBuffer(1, len, sr); fn(b.getChannelData(0), len); return b; };
    this.noiseBuf = mk(sr * 2, (d, n) => { for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1; });
    this.pinkBuf = mk(sr * 4, (d, n) => {
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < n; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + w * 0.0555179; b1 = 0.99332 * b1 + w * 0.0750759; b2 = 0.969 * b2 + w * 0.153852;
        b3 = 0.8665 * b3 + w * 0.3104856; b4 = 0.55 * b4 + w * 0.5329522; b5 = -0.7616 * b5 - w * 0.016898;
        d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11; b6 = w * 0.115926;
      }
    });
    this.brownBuf = mk(sr * 3, (d, n) => { let l = 0; for (let i = 0; i < n; i++) { l = (l + 0.02 * (Math.random() * 2 - 1)) / 1.02; d[i] = l * 3.5; } });
    this.crackleBuf = mk(sr * 2, (d, n) => {
      for (let i = 0; i < n; i++) d[i] = 0;
      let i = 0;
      while (i < n) { i += Math.floor(sr * (0.001 + Math.random() * 0.012)); const a = Math.random() * 2 - 1; for (let k = 0; k < 40 && i + k < n; k++) d[i + k] = a * Math.exp(-k / 6) * (k % 2 ? -1 : 1); }
    });
    this.driveCurve = new Float32Array(2048);
    for (let i = 0; i < 2048; i++) { const x = (i / 1024) - 1; this.driveCurve[i] = Math.tanh(x * 3.4) / Math.tanh(3.4); }

    this.music = new Music(this);
    if (!ctx) {
      this.startAmbience();
      this.timer = setInterval(() => this.tick(), 60);
      this.tick();
    }
  }

  makeIR(seconds, decayPow, brightness) {
    const c = this.ctx, sr = c.sampleRate, len = Math.floor(sr * seconds);
    const buf = c.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const k = i / len;
        const a = 0.08 + brightness * 0.85 * Math.pow(1 - k, 1.4);
        lp += ((Math.random() * 2 - 1) - lp) * a;
        d[i] = lp * Math.pow(1 - k, decayPow) * Math.min(1, i / (sr * 0.004));
      }
      // a few early reflections for a sense of space
      for (let r = 0; r < 7; r++) d[Math.floor(sr * (0.008 + r * 0.011 + Math.random() * 0.006))] += (Math.random() - 0.5) * 0.9 * (1 - r / 8);
    }
    return buf;
  }

  // ------------------------------------------------------------------ control
  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.setTargetAtTime(m ? 0 : 0.9, this.ctx.currentTime, 0.03);
  }

  gate(name, ms) {
    if (this.testMode) return true;
    const now = performance.now();
    if (this.last[name] && now - this.last[name] < (GATE[name] ?? ms)) return false;
    this.last[name] = now;
    return true;
  }

  // sidechain-style dip for the music so impacts punch through
  duck(amount = 0.45, release = 0.7) {
    if (!this.ctx) return;
    const g = this.musicDuck.gain, t = this.ctx.currentTime + this.tOff;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(1 - amount, t + 0.02);
    g.linearRampToValueAtTime(1, t + release);
  }

  setIntensity(v) { this.intensityTarget = v; }

  // 'title' | 'build' | 'battle0..2' | 'boss' | 'win' | 'lose'
  setMusic(mode, immediate = false) {
    if (!this.music) { this.wantMode = mode; return; }
    this.music.setMode(mode, { immediate });
  }
  setTempoScale(s) { this.music?.setTempoScale(s); }
  setPaused(p) {
    this.paused = p;
    this.updateMuffle();
    if (this.musicIn) this.musicIn.gain.setTargetAtTime(p ? 0.16 : 0.34, this.ctx.currentTime, 0.08);
  }
  // brief music lowpass during slow-mo / hit-stop moments
  slowFx(dur = 1) { this.slowT = Math.max(this.slowT, dur); this.updateMuffle(); }
  setDanger(d) { this.danger = d; }
  updateMuffle() {
    if (!this.music) return;
    const v = this.paused ? 0.92 : this.slowT > 0 ? 0.72 : (this.danger || 0) * 0.35;
    this.music.setMuffle(v, this.paused ? 0.08 : 0.15);
  }
  pollBeat() { return this.music ? this.music.pollBeat() : null; }

  // note in the current key, quantised to minor pentatonic. i may exceed 4 to climb octaves.
  noteHz(i, oct = 5) {
    const tonic = this.music ? this.music.tonic : 2;
    const o = Math.floor(i / 5), d = ((i % 5) + 5) % 5;
    return hz(12 * (oct + 1) + tonic + PENTA[d] + 12 * o);
  }

  tick() {
    if (!this.ctx) return;
    const dt = 0.06;
    this.intensity += (this.intensityTarget - this.intensity) * 0.12;
    if (this.slowT > 0) { this.slowT -= dt; if (this.slowT <= 0) this.updateMuffle(); }
    if (this.music) {
      this.music.setIntensity(this.intensity);
      if (this.wantMode) { this.music.setMode(this.wantMode); this.wantMode = null; }
      this.music.schedule(this.ctx.currentTime + 0.65);
    }
    this.gust(dt);
  }

  // ------------------------------------------------------------------ ambience
  startAmbience() {
    const c = this.ctx;
    const src = c.createBufferSource(); src.buffer = this.pinkBuf; src.loop = true;
    const bp = c.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 520; bp.Q.value = 0.55;
    this.windG = c.createGain(); this.windG.gain.value = 0.05;
    const lfo = c.createOscillator(); lfo.frequency.value = 0.07;
    const lg = c.createGain(); lg.gain.value = 260; lfo.connect(lg); lg.connect(bp.frequency);
    src.connect(bp); bp.connect(this.windG); this.windG.connect(this.amb);
    const src2 = c.createBufferSource(); src2.buffer = this.noiseBuf; src2.loop = true;
    const hp = c.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 3200;
    const g2 = c.createGain(); g2.gain.value = 0.006;
    const lfo2 = c.createOscillator(); lfo2.frequency.value = 0.13;
    const lg2 = c.createGain(); lg2.gain.value = 0.005; lfo2.connect(lg2); lg2.connect(g2.gain);
    src2.connect(hp); hp.connect(g2); g2.connect(this.amb);
    // portal hum
    const ph = c.createGain(); ph.gain.value = 0.0;
    this.portalHum = ph;
    for (const [f, ty, v] of [[55, 'sine', 0.5], [82.4, 'triangle', 0.25], [110.8, 'sine', 0.12]]) {
      const o = c.createOscillator(); o.type = ty; o.frequency.value = f;
      const og = c.createGain(); og.gain.value = v; o.connect(og); og.connect(ph); o.start();
    }
    const wob = c.createOscillator(); wob.frequency.value = 0.4; const wg = c.createGain(); wg.gain.value = 0.2;
    wob.connect(wg); wg.connect(ph.gain); wob.start();
    ph.connect(this.amb);
    src.start(); src2.start(); lfo.start(); lfo2.start();
    this.nextGust = performance.now() + 4000;
  }
  gust() {
    if (!this.windG) return;
    const now = performance.now();
    if (now < this.nextGust) return;
    this.nextGust = now + 6000 + Math.random() * 9000;
    const t = this.ctx.currentTime, g = this.windG.gain, peak = 0.09 + Math.random() * 0.08;
    g.cancelScheduledValues(t); g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(peak, t + 1.6); g.linearRampToValueAtTime(0.05, t + 4.2);
  }
  // 0..1: how loud the portal hum is (swells when a wave is summoned)
  portalLevel(v) {
    if (!this.portalHum) return;
    this.portalHum.gain.setTargetAtTime(0.012 + v * 0.1, this.ctx.currentTime, 0.4);
  }

  // ------------------------------------------------------------------ routing for one sound
  begin(o, wet = 0.15) {
    const c = this.ctx;
    const sp = o.pos && this.spatial ? this.spatial(o.pos) : null;
    const out = c.createGain();
    out.gain.value = (o.vol ?? 1) * (sp ? sp.gain : 1) * this.volume;
    let tail = out;
    if (sp && Math.abs(sp.pan) > 0.01) { const p = c.createStereoPanner(); p.pan.value = sp.pan; out.connect(p); tail = p; }
    tail.connect(this.sfx);
    if (wet > 0) { const w = c.createGain(); w.gain.value = wet; tail.connect(w); w.connect(this.sfxRev); }
    this.out = out;
  }

  _t(delay = 0) { return this.ctx.currentTime + this.tOff + delay; }

  // oscillator with pitch glide, optional filter
  tone(freq, dur, { type = 'sine', vol = 0.1, to = 0, delay = 0, attack = 0.004, detune = 0, lp = 0, hp = 0, q = 0.7, hold = 0 } = {}) {
    const c = this.ctx, t = this._t(delay);
    const o = c.createOscillator(), g = c.createGain();
    o.type = type; o.detune.value = detune;
    freq *= this.pm;
    o.frequency.setValueAtTime(freq, t);
    if (to) o.frequency.exponentialRampToValueAtTime(Math.max(18, to * this.pm), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t + attack);
    if (hold) g.gain.setValueAtTime(Math.max(0.0002, vol), t + attack + hold);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    let node = o;
    if (lp) { const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = lp; f.Q.value = q; node.connect(f); node = f; }
    if (hp) { const f = c.createBiquadFilter(); f.type = 'highpass'; f.frequency.value = hp; node.connect(f); node = f; }
    node.connect(g); g.connect(this.out);
    o.start(t); o.stop(t + dur + 0.05);
    return o;
  }

  noise(dur, { type = 'bandpass', freq = 1200, to = 0, q = 1, vol = 0.1, delay = 0, attack = 0.002, src = 'white', hold = 0 } = {}) {
    const c = this.ctx, t = this._t(delay);
    const s = c.createBufferSource();
    s.buffer = src === 'pink' ? this.pinkBuf : src === 'brown' ? this.brownBuf : src === 'crackle' ? this.crackleBuf : this.noiseBuf;
    s.loop = true;
    const f = c.createBiquadFilter(); f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(freq, t);
    if (to) f.frequency.exponentialRampToValueAtTime(Math.max(30, to), t + dur);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t + attack);
    if (hold) g.gain.setValueAtTime(Math.max(0.0002, vol), t + attack + hold);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(this.out);
    s.start(t, Math.random() * 1.2); s.stop(t + dur + 0.05);
  }

  // 2-operator FM: bells, metal, zaps, sparkles
  fm(freq, dur, { ratio = 2, index = 3, indexEnd = 0, vol = 0.08, to = 0, delay = 0, attack = 0.002, type = 'sine' } = {}) {
    const c = this.ctx, t = this._t(delay);
    freq *= this.pm;
    const car = c.createOscillator(), mod = c.createOscillator(), mg = c.createGain(), g = c.createGain();
    car.type = type; mod.type = 'sine';
    car.frequency.setValueAtTime(freq, t);
    if (to) car.frequency.exponentialRampToValueAtTime(Math.max(20, to * this.pm), t + dur);
    mod.frequency.setValueAtTime(freq * ratio, t);
    if (to) mod.frequency.exponentialRampToValueAtTime(Math.max(20, to * this.pm * ratio), t + dur);
    mg.gain.setValueAtTime(freq * index, t);
    mg.gain.exponentialRampToValueAtTime(Math.max(0.01, freq * indexEnd), t + dur);
    mod.connect(mg); mg.connect(car.frequency);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    car.connect(g); g.connect(this.out);
    car.start(t); mod.start(t); car.stop(t + dur + 0.05); mod.stop(t + dur + 0.05);
  }

  // vowel-ish voice: sawtooth through two sweeping formants (creature cries)
  voice(dur, { f0 = 200, f1 = 120, formants = [[700, 500], [1400, 1000]], vol = 0.1, delay = 0, vib = 0, type = 'sawtooth', attack = 0.01, q = 6 } = {}) {
    const c = this.ctx, t = this._t(delay);
    const o = c.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(f0 * this.pm, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(30, f1 * this.pm), t + dur);
    if (vib) { const l = c.createOscillator(), lg = c.createGain(); l.frequency.value = 6.5; lg.gain.value = vib; l.connect(lg); lg.connect(o.detune); l.start(t); l.stop(t + dur + 0.05); }
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    formants.forEach(([a, b], i) => {
      const f = c.createBiquadFilter(); f.type = 'bandpass'; f.Q.value = q;
      f.frequency.setValueAtTime(a, t); f.frequency.exponentialRampToValueAtTime(Math.max(60, b), t + dur);
      const fg = c.createGain(); fg.gain.value = i === 0 ? 1 : 0.7;
      o.connect(f); f.connect(fg); fg.connect(g);
    });
    g.connect(this.out);
    o.start(t); o.stop(t + dur + 0.05);
  }

  // war-horn / brass note
  horn(freq, dur, { vol = 0.1, delay = 0, open = 1800, attack = 0.14 } = {}) {
    const c = this.ctx, t = this._t(delay);
    const g = c.createGain(), lp = c.createBiquadFilter();
    lp.type = 'lowpass'; lp.Q.value = 1.2;
    lp.frequency.setValueAtTime(260, t);
    lp.frequency.exponentialRampToValueAtTime(open, t + attack * 1.2);
    lp.frequency.exponentialRampToValueAtTime(open * 0.5, t + dur);
    const oscs = [];
    for (const d of [-8, 8, 0]) {
      const o = c.createOscillator(); o.type = d ? 'sawtooth' : 'square'; o.detune.value = d; o.frequency.value = freq * this.pm;
      const og = c.createGain(); og.gain.value = d ? 0.5 : 0.2; o.connect(og); og.connect(lp); o.start(t); o.stop(t + dur + 0.1); oscs.push(o);
    }
    const l = c.createOscillator(), lg = c.createGain(); l.frequency.value = 5.2; lg.gain.setValueAtTime(0, t); lg.gain.linearRampToValueAtTime(12, t + 0.5);
    l.connect(lg); for (const o of oscs) lg.connect(o.detune); l.start(t); l.stop(t + dur + 0.1);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    g.gain.setValueAtTime(vol, t + Math.max(attack + 0.01, dur - 0.25));
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    lp.connect(g); g.connect(this.out);
  }

  // ------------------------------------------------------------------ the sound table
  play(name, o = {}) {
    if (!this.ctx || this.muted) return;
    const fn = SFX[name];
    if (!fn) return;
    if (!this.gate(name, 0)) return;
    if (!this.testMode) {
      const now = performance.now();
      while (this.load.length && now - this.load[0] > 110) this.load.shift();
      if (this.load.length > 20 && PRI[name] === 0) return;
      this.load.push(now);
    }
    const fixed = o.fixed || ['upgrade', 'win', 'lose', 'wave', 'boss', 'streak', 'ready', 'clear', 'meteor', 'impact', 'click', 'hover', 'coin', 'ding', 'select'].includes(name);
    this.pm = (o.pitch || 1) * (fixed ? 1 : 1 + (Math.random() - 0.5) * 0.1);
    fn.call(this, o);
  }
}

// ====================================================================== SFX
// Each entry sets up routing with this.begin(o, wet) then layers voices. Layers: transient / body / tail / air.
const SFX = {
  // ------------------------------------------------------------ towers
  arrow(o) {
    this.begin(o, 0.1);
    this.noise(0.11, { type: 'bandpass', freq: 1500, to: 5400, q: 1.3, vol: 0.05 });            // fwip
    this.tone(540, 0.1, { type: 'triangle', to: 200, vol: 0.075 });                              // string twang
    this.tone(1080, 0.06, { type: 'sine', to: 400, vol: 0.025 });
    this.noise(0.03, { type: 'lowpass', freq: 1100, vol: 0.09 });                                // thock
  },
  hit(o) {
    this.begin(o, 0.08);
    this.noise(0.05, { type: 'bandpass', freq: 1500, q: 2, vol: 0.1 });
    this.tone(250, 0.09, { type: 'sine', to: 85, vol: 0.14 });
    if (o.armor) this.fm(1900, 0.14, { ratio: 1.41, index: 2.5, vol: 0.04 });
    else this.noise(0.04, { type: 'lowpass', freq: 600, vol: 0.06, delay: 0.01 });
  },
  cannon(o) {
    this.begin(o, 0.3);
    this.tone(125, 0.38, { type: 'sine', to: 36, vol: 0.5 });
    this.noise(0.3, { type: 'lowpass', freq: 2000, to: 160, vol: 0.4, src: 'brown' });
    this.noise(0.04, { type: 'highpass', freq: 2800, vol: 0.2 });
    this.tone(95, 0.2, { type: 'sawtooth', to: 50, vol: 0.1, lp: 500 });
    this.fm(310, 0.18, { ratio: 2.76, index: 2, vol: 0.05, delay: 0.015 });                      // iron clank
    this.tone(1300, 0.55, { type: 'sine', to: 600, vol: 0.02, delay: 0.1, attack: 0.08 });       // shell whistle
    this.duck(0.12, 0.25);
  },
  boom(o) {
    const s = o.size || 1;
    this.begin(o, 0.45);
    this.tone(95, 0.8 * s, { type: 'sine', to: 24, vol: 0.55 * Math.min(1.3, s) });
    this.noise(0.9 * s, { type: 'lowpass', freq: 2600, to: 90, vol: 0.5, src: 'brown' });
    this.noise(0.07, { type: 'highpass', freq: 2500, vol: 0.28 });
    this.noise(0.8 * s, { type: 'bandpass', freq: 2600, to: 800, q: 0.8, vol: 0.14, src: 'crackle', delay: 0.04 });   // flying debris
    this.noise(1.3 * s, { type: 'lowpass', freq: 220, vol: 0.28, src: 'brown', delay: 0.08, attack: 0.1 });         // rumble tail
    this.duck(0.4, 0.7);
  },
  frost(o) {
    this.begin(o, 0.4);
    [0, 4, 7, 12].forEach((s, i) => this.fm(this.noteHz(s, 7), 0.55, { ratio: 3.01, index: 1.6, indexEnd: 0, vol: 0.045, delay: i * 0.035 }));
    this.noise(0.28, { type: 'highpass', freq: 5000, vol: 0.06, src: 'crackle' });
    this.tone(420, 0.3, { type: 'sine', to: 170, vol: 0.09, lp: 900 });
    this.noise(0.35, { type: 'bandpass', freq: 3000, to: 8000, q: 1, vol: 0.04, attack: 0.1 });
  },
  zap(o) {
    this.begin(o, 0.18);
    this.noise(0.09, { type: 'highpass', freq: 2500, vol: 0.28 });
    this.fm(1900, 0.16, { ratio: 5.3, index: 7, indexEnd: 0.2, to: 220, vol: 0.07, type: 'sawtooth' });
    this.tone(98, 0.2, { type: 'sawtooth', to: 70, vol: 0.09, lp: 2400 });
    this.noise(0.28, { type: 'bandpass', freq: 4500, q: 1.2, vol: 0.18, src: 'crackle' });
    for (let i = 1; i < (o.chains || 1); i++) {
      const d = 0.07 * i; // matches the visual chain hop delay
      this.noise(0.06, { type: 'highpass', freq: 3000, vol: 0.16 / (1 + i * 0.3), delay: d });
      this.fm(1400 + i * 260, 0.08, { ratio: 3.7, index: 4, vol: 0.04 / (1 + i * 0.2), delay: d });
    }
  },
  snipe(o) {
    this.begin(o, 0.25);
    this.tone(150, 0.3, { type: 'sine', to: 46, vol: 0.5 });                                     // thwunk
    this.tone(330, 0.2, { type: 'sawtooth', to: 70, vol: 0.13, lp: 1300 });
    this.noise(0.08, { type: 'highpass', freq: 1400, vol: 0.24 });                               // string slap
    this.tone(112, 0.45, { type: 'triangle', vol: 0.09, to: 108, delay: 0.01 });                 // string ring
    this.noise(0.3, { type: 'bandpass', freq: 2800, to: 1100, q: 3, vol: 0.06, delay: 0.03 });   // bolt whistle
    if (o.crit) {
      this.fm(this.noteHz(10, 6), 0.7, { ratio: 3.5, index: 2, vol: 0.07, delay: 0.04 });
      this.fm(this.noteHz(12, 6), 0.8, { ratio: 3.5, index: 2, vol: 0.05, delay: 0.09 });
    }
    this.duck(0.15, 0.3);
  },
  crit(o) {
    this.begin(o, 0.3);
    this.fm(this.noteHz(10, 7), 0.6, { ratio: 3.5, index: 3, vol: 0.07 });
    this.fm(this.noteHz(12, 7), 0.9, { ratio: 3.5, index: 2.5, vol: 0.06, delay: 0.06 });
    this.noise(0.1, { type: 'highpass', freq: 6000, vol: 0.1 });
  },
  chill(o) { // enemy gets frozen
    this.begin(o, 0.2);
    this.noise(0.08, { type: 'highpass', freq: 4500, vol: 0.07, src: 'crackle' });
    this.fm(this.noteHz(7, 7), 0.25, { ratio: 3.01, index: 1.2, vol: 0.03 });
  },

  // ------------------------------------------------------------ creatures
  die(o) {
    const t = o.kind || 'grunt';
    this.begin(o, 0.18);
    this.noise(0.12, { type: 'bandpass', freq: 800, to: 300, q: 1.5, vol: 0.09 });             // splat
    if (t === 'grunt') this.voice(0.22, { f0: 560, f1: 250, formants: [[900, 500], [2100, 1500]], vol: 0.08, q: 5 });
    else if (t === 'runner') this.voice(0.26, { f0: 760, f1: 330, formants: [[650, 450], [1500, 1100]], vol: 0.08, vib: 40, type: 'triangle' });
    else if (t === 'brute') { this.voice(0.45, { f0: 130, f1: 62, formants: [[480, 380], [900, 650]], vol: 0.18, q: 4 }); this.tone(80, 0.3, { to: 38, vol: 0.3 }); }
    else if (t === 'flyer') this.voice(0.3, { f0: 2400, f1: 1500, formants: [[3000, 2000], [4200, 3500]], vol: 0.05, vib: 220, type: 'square', q: 4 });
    else if (t === 'shaman') { this.voice(0.55, { f0: 330, f1: 190, formants: [[500, 330], [900, 700]], vol: 0.08, vib: 30, type: 'triangle' }); this.fm(this.noteHz(7, 6), 0.6, { ratio: 2, index: 1, vol: 0.04, delay: 0.1 }); }
    else this.tone(200, 0.2, { to: 80, vol: 0.15 });
  },
  pop(o) { // chunky gib thump
    this.begin(o, 0.05);
    this.noise(0.05, { type: 'lowpass', freq: 700, vol: 0.07 });
  },
  spawn(o) {
    this.begin(o, 0.5);
    this.fm(520, 0.3, { ratio: 2, index: 3, indexEnd: 0.2, to: 1300, vol: 0.05 });
    this.noise(0.25, { type: 'bandpass', freq: 600, to: 3000, q: 2, vol: 0.05 });
    this.tone(75, 0.3, { to: 45, vol: 0.12 });
  },
  heal(o) {
    this.begin(o, 0.4);
    [0, 2, 4].forEach((s, i) => this.fm(this.noteHz(s + 5, 6), 0.3, { ratio: 2, index: 0.8, vol: 0.03, delay: i * 0.05 }));
  },
  step(o) { // boss footfall
    this.begin(o, 0.35);
    this.tone(62, 0.4, { to: 28, vol: 0.55 });
    this.noise(0.28, { type: 'lowpass', freq: 500, to: 120, vol: 0.3, src: 'brown' });
    this.noise(0.18, { type: 'bandpass', freq: 1800, q: 0.8, vol: 0.1, src: 'crackle', delay: 0.04 });
    this.duck(0.15, 0.3);
  },
  thud(o) {
    this.begin(o, 0.3);
    this.tone(75, 0.35, { to: 32, vol: 0.5 });
    this.noise(0.22, { type: 'lowpass', freq: 520, to: 140, vol: 0.28, src: 'brown' });
  },

  // ------------------------------------------------------------ building
  place(o) { // tower lands
    this.begin(o, 0.28);
    this.tone(90, 0.3, { to: 38, vol: 0.55 });
    this.noise(0.25, { type: 'lowpass', freq: 800, to: 150, vol: 0.32, src: 'brown' });
    this.noise(0.12, { type: 'bandpass', freq: 2200, q: 1, vol: 0.12, src: 'crackle' });         // gravel
    this.tone(210, 0.05, { type: 'square', to: 120, vol: 0.05 });                                // stone clack
    this.fm(this.noteHz(7, 5), 0.5, { ratio: 2, index: 1.5, vol: 0.06, delay: 0.06 });
    this.fm(this.noteHz(10, 5), 0.6, { ratio: 2, index: 1.5, vol: 0.05, delay: 0.12 });
    this.duck(0.2, 0.35);
  },
  upgrade(o) {
    this.begin(o, 0.5);
    [0, 2, 4, 5, 7].forEach((s, i) => this.fm(this.noteHz(s, 5), 0.5, { ratio: 2, index: 2.2, indexEnd: 0, vol: 0.07, delay: i * 0.065 }));
    this.tone(110, 0.55, { type: 'sawtooth', to: 330, vol: 0.06, lp: 1200, attack: 0.3 });
    this.noise(0.5, { type: 'highpass', freq: 3500, to: 9000, vol: 0.05, attack: 0.25 });
    [0, 4, 7, 12].forEach((s) => this.fm(this.noteHz(s, 6), 1.1, { ratio: 3, index: 1, vol: 0.04, delay: 0.38 }));
    this.tone(55, 0.7, { to: 36, vol: 0.3, delay: 0.3 });
    this.duck(0.3, 0.8);
  },
  sell(o) {
    this.begin(o, 0.25);
    this.fm(2093, 0.12, { ratio: 2, index: 1.2, vol: 0.06 });
    this.fm(2637, 0.4, { ratio: 2, index: 1, vol: 0.06, delay: 0.08 });
    for (let i = 0; i < 6; i++) this.fm(2800 + Math.random() * 2200, 0.1, { ratio: 1.5, index: 2, vol: 0.025, delay: 0.14 + i * 0.045 });
    this.noise(0.05, { type: 'highpass', freq: 5000, vol: 0.06 });
  },
  deny(o) {
    this.begin(o, 0.05);
    this.tone(120, 0.12, { type: 'square', to: 95, vol: 0.08, lp: 700 });
    this.tone(120, 0.14, { type: 'square', to: 85, vol: 0.08, lp: 700, delay: 0.12 });
  },
  select(o) {
    this.begin(o, 0.05);
    this.tone(this.noteHz(7, 5), 0.07, { type: 'triangle', vol: 0.05 });
    this.tone(this.noteHz(12, 5), 0.09, { type: 'triangle', vol: 0.04, delay: 0.04 });
  },

  // ------------------------------------------------------------ economy
  coin(o) {
    const n = o.n ?? 0;
    this.begin(o, 0.3);
    const a = this.noteHz(n + 7, 5), b = this.noteHz(n + 9, 5);
    this.fm(a, 0.14, { ratio: 2, index: 1.3, vol: 0.055 });
    this.fm(b, 0.34, { ratio: 2, index: 1.0, vol: 0.06, delay: 0.065 });
    this.noise(0.03, { type: 'highpass', freq: 6000, vol: 0.05 });
  },
  ding(o) {
    this.begin(o, 0.3);
    this.fm(this.noteHz(((o.n ?? Math.floor(Math.random() * 5)) % 5) + 10, 6), 0.26, { ratio: 3, index: 1, vol: 0.045 });
  },
  clear(o) { // wave cleared: bright brass + bell
    this.begin(o, 0.4);
    const tonic = this.music ? this.music.tonic : 2;
    [0, 4, 7, 12].forEach((s, i) => this.horn(hz(60 + tonic + s), 0.55, { vol: 0.045, delay: i * 0.08, open: 2600, attack: 0.03 }));
    [0, 4, 7, 12].forEach((s, i) => this.fm(hz(84 + tonic + s), 0.9, { ratio: 3.5, index: 1.5, vol: 0.03, delay: 0.3 + i * 0.05 }));
    this.noise(0.8, { type: 'highpass', freq: 4000, vol: 0.06, attack: 0.02 });
  },

  // ------------------------------------------------------------ waves & drama
  wave(o) {
    this.begin(o, 0.5);
    this.horn(73.4, 1.7, { vol: 0.12, open: 1500 });
    this.horn(110, 1.7, { vol: 0.09, open: 1500, delay: 0.02 });
    this.horn(146.8, 1.5, { vol: 0.06, open: 1700, delay: 0.55, attack: 0.1 });
    [0, 0.4, 0.8].forEach((d, i) => { this.tone(95, 0.5, { to: 45, vol: 0.4 - i * 0.05, delay: d }); this.noise(0.12, { type: 'lowpass', freq: 800, vol: 0.12, delay: d }); });
    this.noise(1.0, { type: 'lowpass', freq: 200, to: 2400, vol: 0.14, src: 'pink', attack: 0.6 });
    this.tone(50, 1.0, { to: 110, vol: 0.2, attack: 0.5, lp: 300 });
    this.duck(0.35, 1.3);
  },
  boss(o) {
    this.begin(o, 0.65);
    this.tone(36.7, 3.2, { type: 'sine', vol: 0.4, attack: 0.9, to: 33 });
    this.tone(73.4, 3, { type: 'sawtooth', vol: 0.12, attack: 0.9, lp: 260, to: 66 });
    this.voice(1.5, { f0: 92, f1: 44, formants: [[420, 900], [820, 450]], vol: 0.3, vib: 18, q: 4, attack: 0.2, delay: 0.25 });
    this.noise(1.6, { type: 'bandpass', freq: 280, to: 120, q: 1.5, vol: 0.18, src: 'brown', delay: 0.25 });
    this.fm(69.3, 4, { ratio: 1.47, index: 4, indexEnd: 0.4, vol: 0.12, delay: 0.1 });         // dark gong
    [0, 0.5, 1.0, 1.5].forEach((d) => this.tone(70, 0.5, { to: 32, vol: 0.5, delay: d }));
    this.horn(73.4, 2.2, { vol: 0.14, open: 1300, delay: 0.4, attack: 0.3 });
    this.horn(77.8, 2.2, { vol: 0.12, open: 1300, delay: 0.4, attack: 0.3 });
    this.duck(0.6, 2.6);
  },
  leak(o) {
    this.begin({ ...o, pos: null }, 0.45);
    for (let i = 0; i < 4; i++) { this.tone(i % 2 ? 660 : 880, 0.11, { type: 'square', vol: 0.05, lp: 2200, delay: i * 0.12 }); }
    this.tone(70, 0.7, { to: 28, vol: 0.55 });
    this.noise(0.5, { type: 'lowpass', freq: 1800, to: 120, vol: 0.35, src: 'brown' });
    this.noise(0.4, { type: 'highpass', freq: 3500, vol: 0.14, src: 'crackle', delay: 0.03 });   // shattering stone
    this.tone(300, 0.5, { type: 'sawtooth', to: 70, vol: 0.12, lp: 900 });
    this.duck(0.55, 1.0);
  },
  meteor(o) { // cast: incoming whistle + rumble that lands exactly when the rock does (1.15s)
    this.begin(o, 0.3);
    this.noise(1.15, { type: 'lowpass', freq: 120, to: 1400, vol: 0.34, src: 'brown', attack: 0.7 });
    this.noise(1.1, { type: 'bandpass', freq: 400, to: 3600, q: 1.2, vol: 0.12, src: 'pink', attack: 0.8 });
    this.tone(2600, 1.1, { to: 340, vol: 0.05, attack: 0.5 });
    this.tone(60, 1.15, { to: 150, vol: 0.2, attack: 0.9, lp: 400 });
  },
  impact(o) {
    this.begin({ ...o, pos: null }, 0.7);
    this.tone(62, 1.6, { to: 18, vol: 0.8 });
    this.noise(1.5, { type: 'lowpass', freq: 3200, to: 60, vol: 0.55, src: 'brown' });
    this.noise(0.15, { type: 'highpass', freq: 2200, vol: 0.4 });
    this.noise(1.2, { type: 'bandpass', freq: 3000, to: 700, q: 0.6, vol: 0.2, src: 'crackle', delay: 0.05 });
    this.fm(55, 3.2, { ratio: 1.5, index: 3, indexEnd: 0.2, vol: 0.14, delay: 0.05 });
    this.duck(0.8, 1.5);
  },
  win(o) {
    this.begin({ ...o, pos: null }, 0.55);
    [0, 4, 7, 12, 16].forEach((s, i) => this.horn(hz(62 + s), 0.9, { vol: 0.06, delay: i * 0.12, open: 2800, attack: 0.04 }));
    this.noise(2.5, { type: 'highpass', freq: 3500, vol: 0.18 });
    this.tone(70, 1.2, { to: 36, vol: 0.5 });
    [0, 4, 7, 12].forEach((s) => this.fm(hz(86 + s), 2.2, { ratio: 3.5, index: 1.4, vol: 0.04, delay: 0.5 }));
  },
  lose(o) {
    this.begin({ ...o, pos: null }, 0.7);
    this.tone(260, 1.8, { type: 'sawtooth', to: 40, vol: 0.14, lp: 700 });
    this.tone(196, 1.8, { type: 'sawtooth', to: 33, vol: 0.1, lp: 600, delay: 0.1 });
    this.tone(48, 1.5, { to: 20, vol: 0.5 });
    this.noise(1.2, { type: 'lowpass', freq: 1600, to: 70, vol: 0.3, src: 'brown' });
  },
  streak(o) {
    const tier = o.tier || 0;
    this.begin({ ...o, pos: null }, 0.45);
    const tonic = this.music ? this.music.tonic : 2;
    const chord = [0, 3, 7, 12, 15, 19].slice(0, 3 + Math.min(3, tier));
    chord.forEach((s, i) => this.horn(hz(60 + tonic + s + tier), 0.45 + tier * 0.08, { vol: 0.045, delay: i * 0.05, open: 2400 + tier * 400, attack: 0.025 }));
    this.noise(0.5, { type: 'highpass', freq: 4500, vol: 0.05 + tier * 0.012, attack: 0.15 });
    if (tier >= 1) this.tone(80, 0.4, { to: 40, vol: 0.28 });
    if (tier >= 3) this.fm(hz(96 + tonic), 1.2, { ratio: 3.5, index: 2, vol: 0.05 });
  },
  ready(o) {
    this.begin({ ...o, pos: null }, 0.45);
    [0, 4].forEach((s, i) => this.fm(this.noteHz(s + 10, 6), 0.5, { ratio: 3, index: 1.5, vol: 0.06, delay: i * 0.1 }));
    this.noise(0.2, { type: 'highpass', freq: 6000, vol: 0.04 });
  },
  heart(o) {
    this.begin({ ...o, pos: null }, 0.1);
    this.tone(64, 0.2, { to: 36, vol: 0.5 });
    this.tone(58, 0.2, { to: 33, vol: 0.36, delay: 0.17 });
  },
  whoosh(o) {
    this.begin(o, 0.3);
    this.noise(0.7, { type: 'bandpass', freq: 300, to: 3200, q: 0.9, vol: 0.14, src: 'pink', attack: 0.3 });
    this.noise(0.35, { type: 'highpass', freq: 2000, to: 7000, vol: 0.04, delay: 0.25, attack: 0.1 });
  },
  shatter(o) {
    this.begin(o, 0.3);
    this.noise(0.25, { type: 'highpass', freq: 6000, vol: 0.12, src: 'crackle' });
    this.fm(2800, 0.25, { ratio: 3.01, index: 2, vol: 0.035, to: 1400 });
  },

  // ------------------------------------------------------------ UI
  click(o) {
    this.begin(o, 0.04);
    this.tone(1250, 0.045, { type: 'triangle', to: 780, vol: 0.045 });
    this.noise(0.015, { type: 'highpass', freq: 4000, vol: 0.03 });
  },
  hover(o) {
    this.begin(o, 0.03);
    this.tone(1900, 0.03, { type: 'sine', vol: 0.016 });
  },
  tick(o) {
    this.begin(o, 0.02);
    this.noise(0.012, { type: 'highpass', freq: 3500, vol: 0.04 });
  },
};

Audio.SFX = SFX;
