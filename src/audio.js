// Procedural WebAudio: sound effects and a gentle generative music loop. No audio files.
export class Audio {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.last = {};
    this.musicOn = false;
  }

  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    this.ctx = new AC();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.55;
    const comp = this.ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.knee.value = 12; comp.ratio.value = 5; comp.attack.value = 0.004; comp.release.value = 0.2;
    this.master.connect(comp);
    comp.connect(this.ctx.destination);
    // short generated reverb shared by sfx + music
    this.reverb = this.ctx.createConvolver();
    const rl = Math.floor(this.ctx.sampleRate * 1.9);
    const ir = this.ctx.createBuffer(2, rl, this.ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = ir.getChannelData(c);
      for (let i = 0; i < rl; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / rl, 2.6);
    }
    this.reverb.buffer = ir;
    this.wet = this.ctx.createGain();
    this.wet.gain.value = 0.2;
    this.reverb.connect(this.wet);
    this.wet.connect(this.master);
    this.sfx = this.ctx.createGain();
    this.sfx.gain.value = 0.9;
    this.sfx.connect(this.master);
    this.sfx.connect(this.reverb);
    this.musicDuck = this.ctx.createGain();
    this.musicDuck.connect(this.master);
    this.musicDuck.connect(this.reverb);
    this.music = this.ctx.createGain();
    this.music.gain.value = 0.32;
    this.music.connect(this.musicDuck);
    this.pm = 1;
    this.intensity = 0;
    this.intensityTarget = 0;
    const len = this.ctx.sampleRate;
    this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = this.noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.startMusic();
  }

  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.value = m ? 0 : 0.55;
  }

  gate(name, ms) {
    const now = performance.now();
    if (this.last[name] && now - this.last[name] < ms) return false;
    this.last[name] = now;
    return true;
  }

  tone(freq, dur, { type = 'sine', vol = 0.1, slide = 0, delay = 0, dest = null, attack = 0.005 } = {}) {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime + delay;
    const o = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    o.type = type;
    freq *= this.pm;
    slide *= this.pm;
    o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq + slide), t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g);
    g.connect(dest || this.sfx);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  noise(dur, { vol = 0.1, freq = 1200, q = 1, type = 'bandpass', slide = 0, delay = 0 } = {}) {
    if (!this.ctx || this.muted) return;
    const t = this.ctx.currentTime + delay;
    const s = this.ctx.createBufferSource();
    s.buffer = this.noiseBuf;
    const f = this.ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, t);
    if (slide) f.frequency.exponentialRampToValueAtTime(Math.max(40, freq + slide), t + dur);
    f.Q.value = q;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f);
    f.connect(g);
    g.connect(this.sfx);
    s.start(t, Math.random() * 0.5);
    s.stop(t + dur + 0.05);
  }

  // Briefly dip the music so impacts punch through.
  duck(amount = 0.45, release = 0.7) {
    if (!this.ctx) return;
    const g = this.musicDuck.gain, t = this.ctx.currentTime;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(1 - amount, t + 0.02);
    g.linearRampToValueAtTime(1, t + release);
  }

  setIntensity(v) { this.intensityTarget = v; }

  play(name, opts = {}) {
    if (!this.ctx || this.muted) return;
    const fixed = ['upgrade', 'win', 'lose', 'wave', 'boss', 'streak', 'ready'].includes(name);
    this.pm = (opts.pitch || 1) * (fixed ? 1 : 1 + (Math.random() - 0.5) * 0.09);
    switch (name) {
      case 'arrow':
        if (!this.gate(name, 45)) return;
        this.noise(0.09, { vol: 0.07, freq: 2600, q: 2, slide: -1800 });
        this.tone(420, 0.07, { type: 'triangle', vol: 0.05, slide: -200 });
        break;
      case 'cannon':
        if (!this.gate(name, 80)) return;
        this.tone(130, 0.25, { type: 'sine', vol: 0.3, slide: -90 });
        this.noise(0.22, { vol: 0.25, freq: 700, type: 'lowpass', slide: -500 });
        break;
      case 'boom':
        if (!this.gate(name, 50)) return;
        this.noise(0.5, { vol: 0.3, freq: 900, type: 'lowpass', slide: -750 });
        this.tone(80, 0.4, { type: 'sine', vol: 0.3, slide: -55 });
        this.duck(0.35, 0.6);
        break;
      case 'frost':
        if (!this.gate(name, 120)) return;
        this.tone(1320, 0.35, { type: 'sine', vol: 0.06, slide: -500 });
        this.tone(1760, 0.3, { type: 'triangle', vol: 0.035, slide: -600, delay: 0.04 });
        break;
      case 'zap':
        if (!this.gate(name, 70)) return;
        this.tone(900, 0.16, { type: 'sawtooth', vol: 0.07, slide: -700 });
        this.noise(0.14, { vol: 0.12, freq: 3500, q: 0.7, type: 'highpass' });
        break;
      case 'snipe':
        if (!this.gate(name, 90)) return;
        this.tone(240, 0.28, { type: 'sawtooth', vol: 0.12, slide: -190 });
        this.noise(0.18, { vol: 0.16, freq: 4000, q: 0.8, type: 'highpass', slide: -3000 });
        break;
      case 'hit':
        if (!this.gate(name, 40)) return;
        this.noise(0.04, { vol: 0.05, freq: 1800, q: 3 });
        break;
      case 'die':
        if (!this.gate(name, 40)) return;
        this.tone(320, 0.14, { type: 'square', vol: 0.045, slide: -220 });
        break;
      case 'coin':
        if (!this.gate(name, 55)) return;
        this.tone(1175, 0.08, { type: 'square', vol: 0.035 });
        this.tone(1568, 0.14, { type: 'square', vol: 0.035, delay: 0.07 });
        break;
      case 'place':
        this.tone(160, 0.15, { type: 'sine', vol: 0.25, slide: -80 });
        this.noise(0.1, { vol: 0.14, freq: 600, type: 'lowpass' });
        this.tone(660, 0.2, { type: 'triangle', vol: 0.07, delay: 0.06 });
        break;
      case 'upgrade':
        [523, 659, 784, 1047].forEach((f, i) => this.tone(f, 0.22, { type: 'triangle', vol: 0.08, delay: i * 0.07 }));
        break;
      case 'sell':
        this.tone(880, 0.12, { type: 'square', vol: 0.05, slide: -400 });
        this.tone(1175, 0.1, { type: 'square', vol: 0.04, delay: 0.07 });
        break;
      case 'deny':
        this.tone(140, 0.18, { type: 'square', vol: 0.07, slide: -40 });
        break;
      case 'wave':
        this.tone(110, 0.9, { type: 'sawtooth', vol: 0.12, slide: 40, attack: 0.15 });
        this.tone(165, 0.9, { type: 'sawtooth', vol: 0.08, slide: 60, attack: 0.15 });
        break;
      case 'boss':
        this.tone(70, 1.6, { type: 'sawtooth', vol: 0.2, slide: -20, attack: 0.3 });
        this.tone(74, 1.6, { type: 'sawtooth', vol: 0.2, slide: -20, attack: 0.3 });
        this.noise(1.4, { vol: 0.15, freq: 200, type: 'lowpass' });
        break;
      case 'leak':
        this.tone(300, 0.5, { type: 'sawtooth', vol: 0.15, slide: -230 });
        this.noise(0.3, { vol: 0.15, freq: 500, type: 'lowpass' });
        this.tone(55, 0.6, { type: 'sine', vol: 0.4, slide: -25 });
        this.duck(0.5, 0.9);
        break;
      case 'meteor':
        this.noise(1.0, { vol: 0.22, freq: 3000, q: 0.5, type: 'bandpass', slide: -2400 });
        this.tone(900, 1.0, { type: 'sine', vol: 0.08, slide: -750 });
        break;
      case 'win':
        [523, 659, 784, 1047, 1319].forEach((f, i) => this.tone(f, 0.5, { type: 'triangle', vol: 0.12, delay: i * 0.13 }));
        break;
      case 'lose':
        [392, 330, 262, 196].forEach((f, i) => this.tone(f, 0.6, { type: 'sawtooth', vol: 0.1, delay: i * 0.25, slide: -20 }));
        break;
      case 'click':
        if (!this.gate(name, 30)) return;
        this.tone(700, 0.04, { type: 'square', vol: 0.03 });
        break;
      case 'hover':
        if (!this.gate(name, 50)) return;
        this.tone(1100, 0.03, { type: 'sine', vol: 0.02 });
        break;
      case 'thud':
        this.tone(70, 0.3, { type: 'sine', vol: 0.4, slide: -40 });
        this.noise(0.18, { vol: 0.22, freq: 400, type: 'lowpass', slide: -250 });
        break;
      case 'step':
        if (!this.gate(name, 120)) return;
        this.tone(55, 0.22, { type: 'sine', vol: 0.3, slide: -20 });
        this.noise(0.1, { vol: 0.1, freq: 300, type: 'lowpass' });
        break;
      case 'ding':
        if (!this.gate(name, 40)) return;
        this.tone(1760, 0.18, { type: 'sine', vol: 0.045 });
        this.tone(2637, 0.22, { type: 'sine', vol: 0.025, delay: 0.03 });
        break;
      case 'crit':
        this.tone(1568, 0.12, { type: 'triangle', vol: 0.06 });
        this.tone(2093, 0.24, { type: 'triangle', vol: 0.05, delay: 0.06 });
        break;
      case 'shatter':
        if (!this.gate(name, 60)) return;
        this.noise(0.22, { vol: 0.12, freq: 6000, q: 0.6, type: 'highpass' });
        this.tone(2400, 0.2, { type: 'triangle', vol: 0.03, slide: -1500 });
        break;
      case 'whoosh':
        this.noise(0.7, { vol: 0.14, freq: 400, q: 0.8, type: 'bandpass', slide: 2200 });
        break;
      case 'impact':
        this.tone(60, 0.9, { type: 'sine', vol: 0.5, slide: -35 });
        this.noise(0.8, { vol: 0.4, freq: 1400, type: 'lowpass', slide: -1200 });
        this.noise(0.12, { vol: 0.3, freq: 5000, type: 'highpass' });
        this.duck(0.7, 1.2);
        break;
      case 'heart':
        this.tone(62, 0.16, { type: 'sine', vol: 0.45, slide: -20 });
        this.tone(58, 0.16, { type: 'sine', vol: 0.35, slide: -18, delay: 0.17 });
        break;
      case 'ready':
        [880, 1319].forEach((f, i) => this.tone(f, 0.25, { type: 'sine', vol: 0.06, delay: i * 0.1 }));
        break;
      case 'streak': {
        const base = opts.tier || 0;
        [392, 523, 659, 784, 1047].slice(0, 3 + Math.min(2, base)).forEach((f, i) => {
          this.tone(f * (1 + base * 0.06), 0.28, { type: 'sawtooth', vol: 0.05, delay: i * 0.06 });
          this.tone(f * (1 + base * 0.06) * 2, 0.3, { type: 'triangle', vol: 0.04, delay: i * 0.06 });
        });
        break;
      }
    }
  }

  // Lookahead scheduler: ambient pad/arp always on; a taiko + hat + bass-pulse layer fades in with intensity.
  startMusic() {
    if (this.musicOn || !this.ctx) return;
    this.musicOn = true;
    const chords = [
      [57, 60, 64], // Am
      [53, 57, 60], // F
      [48, 52, 55], // C
      [55, 59, 62], // G
    ];
    const hz = (n) => 440 * Math.pow(2, (n - 69) / 12);
    const filt = this.ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.frequency.value = 1400;
    filt.connect(this.music);
    this.musicFilter = filt;
    const drums = this.ctx.createGain();
    drums.gain.value = 0;
    drums.connect(this.music);
    this.drumBus = drums;
    const STEP = 0.25; // 16 steps per 4s bar, 2 bars per chord
    let step = 0;
    let next = this.ctx.currentTime + 0.1;

    const pad = (t0, chord) => {
      for (const n of chord) {
        for (const det of [-6, 6]) {
          const o = this.ctx.createOscillator();
          const g = this.ctx.createGain();
          o.type = 'triangle';
          o.frequency.value = hz(n);
          o.detune.value = det;
          g.gain.setValueAtTime(0.0001, t0);
          g.gain.linearRampToValueAtTime(0.07, t0 + 1.6);
          g.gain.linearRampToValueAtTime(0.0001, t0 + 7.8);
          o.connect(g);
          g.connect(filt);
          o.start(t0);
          o.stop(t0 + 8);
        }
      }
      const b = this.ctx.createOscillator();
      const bg = this.ctx.createGain();
      b.type = 'sine';
      b.frequency.value = hz(chord[0] - 12);
      bg.gain.setValueAtTime(0.0001, t0);
      bg.gain.linearRampToValueAtTime(0.16, t0 + 0.4);
      bg.gain.linearRampToValueAtTime(0.0001, t0 + 7.8);
      b.connect(bg);
      bg.connect(this.music);
      b.start(t0);
      b.stop(t0 + 8);
    };
    const pluck = (t, note, vol = 0.08) => {
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = 'sine';
      o.frequency.value = hz(note);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(vol, t + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 1.6);
      o.connect(g);
      g.connect(filt);
      o.start(t);
      o.stop(t + 1.7);
    };
    const taiko = (t, vol) => {
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = 'sine';
      o.frequency.setValueAtTime(130, t);
      o.frequency.exponentialRampToValueAtTime(48, t + 0.22);
      g.gain.setValueAtTime(vol, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.45);
      o.connect(g);
      g.connect(drums);
      o.start(t);
      o.stop(t + 0.5);
      const s = this.ctx.createBufferSource();
      s.buffer = this.noiseBuf;
      const f = this.ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 500;
      const ng = this.ctx.createGain();
      ng.gain.setValueAtTime(vol * 0.5, t);
      ng.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
      s.connect(f); f.connect(ng); ng.connect(drums);
      s.start(t, Math.random() * 0.5);
      s.stop(t + 0.15);
    };
    const hat = (t, vol) => {
      const s = this.ctx.createBufferSource();
      s.buffer = this.noiseBuf;
      const f = this.ctx.createBiquadFilter();
      f.type = 'highpass';
      f.frequency.value = 7000;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(vol, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
      s.connect(f); f.connect(g); g.connect(drums);
      s.start(t, Math.random() * 0.5);
      s.stop(t + 0.08);
    };
    const bassPulse = (t, note, vol) => {
      const o = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      o.type = 'sawtooth';
      o.frequency.value = hz(note);
      const f = this.ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = 380;
      g.gain.setValueAtTime(vol, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
      o.connect(f); f.connect(g); g.connect(drums);
      o.start(t);
      o.stop(t + 0.25);
    };

    const arp = [0, 1, 2, 1, 2, 1, 0, 2];
    const tick = () => {
      if (!this.ctx) return;
      // ease intensity + open the filter with it
      this.intensity += (this.intensityTarget - this.intensity) * 0.08;
      const I = this.intensity;
      const now = this.ctx.currentTime;
      this.drumBus.gain.setTargetAtTime(Math.min(1, I * 1.4), now, 0.3);
      filt.frequency.setTargetAtTime(1100 + I * 2600, now, 0.4);
      while (next < now + 0.35) {
        const chord = chords[Math.floor(step / 32) % 4];
        const sIn = step % 32;
        if (sIn === 0) pad(next, chord);
        if (sIn % 4 === 0) pluck(next + 0.05, chord[arp[(sIn / 4) % 8]] + 24);
        // pad+arp arpeggio doubles up an octave when it gets hot
        if (I > 0.55 && sIn % 4 === 2) pluck(next, chord[arp[((sIn - 2) / 4 + 3) % 8]] + 36, 0.035);
        if (I > 0.08) {
          const b = sIn % 16;
          if (b === 0 || b === 8 || (I > 0.6 && b === 10)) taiko(next, 0.34 + I * 0.2);
          if (I > 0.35 && (b === 4 || b === 12)) taiko(next, 0.18);
          if (I > 0.25 && sIn % 2 === 0) hat(next, 0.035 + (sIn % 4 === 2 ? 0.02 : 0));
          if (I > 0.7) hat(next + STEP / 2, 0.025);
          if (I > 0.45 && sIn % 2 === 0) bassPulse(next, chord[0] - 12 + (sIn % 8 === 6 ? 7 : 0), 0.1);
        }
        next += STEP;
        step++;
      }
    };
    tick();
    this.musicTimer = setInterval(tick, 60);
  }
}
