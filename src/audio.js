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
    this.master.connect(this.ctx.destination);
    this.sfx = this.ctx.createGain();
    this.sfx.gain.value = 0.9;
    this.sfx.connect(this.master);
    this.music = this.ctx.createGain();
    this.music.gain.value = 0.32;
    this.music.connect(this.master);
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

  play(name) {
    if (!this.ctx || this.muted) return;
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
    }
  }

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
    let step = 0;
    const filt = this.ctx.createBiquadFilter();
    filt.type = 'lowpass';
    filt.frequency.value = 1400;
    filt.connect(this.music);
    const bar = () => {
      if (!this.ctx) return;
      const chord = chords[step % 4];
      const t0 = this.ctx.currentTime;
      // pad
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
      // bass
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
      // pluck arpeggio
      const arp = [0, 1, 2, 1, 2, 1, 0, 2];
      for (let i = 0; i < 8; i++) {
        const o = this.ctx.createOscillator();
        const g = this.ctx.createGain();
        const t = t0 + i * 1.0 + 0.05;
        o.type = 'sine';
        o.frequency.value = hz(chord[arp[i]] + 24);
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(0.08, t + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 1.6);
        o.connect(g);
        g.connect(filt);
        o.start(t);
        o.stop(t + 1.7);
      }
      step++;
    };
    bar();
    this.musicTimer = setInterval(bar, 8000);
  }
}
