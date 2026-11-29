// DOM user interface: HUD, build bar, inspector, wave preview, overlays.
import { TOWERS, ENEMIES, MAX_WAVES, SELL_RATIO, ELEV_RANGE_BONUS, waveSummary } from './config.js';

const $ = (id) => document.getElementById(id);
const MODE_LABEL = { first: 'First', last: 'Last', strong: 'Strongest', close: 'Closest' };

function statRows(type, lvl, elev = 0) {
  const s = TOWERS[type].levels[lvl];
  const rows = [
    ['Damage', Math.round(s.dmg), 'dmg'],
    ['Fire rate', s.rate.toFixed(2) + '/s', 'rate'],
    ['Range', (s.range * (1 + ELEV_RANGE_BONUS * elev)).toFixed(1) + (elev ? ` <em class="hi">▲ +${Math.round(ELEV_RANGE_BONUS * elev * 100)}%</em>` : ''), 'range'],
  ];
  const dps = s.dmg * s.rate * (s.shots || 1);
  rows.push(['DPS', Math.round(dps), 'dps']);
  switch (type) {
    case 'archer': if (s.shots > 1) rows.push(['Special', 'Twin bows']); break;
    case 'cannon': rows.push(['Splash', (s.splash / 1.21).toFixed(1) + ' hexes']); break;
    case 'frost': rows.push(['Slow', Math.round(s.slow * 100) + '% for ' + s.dur + 's']); break;
    case 'tesla': rows.push(['Chains', s.chains + ' targets']); break;
    case 'ballista': rows.push(['Crit', Math.round(s.crit * 100) + '% (×2.5)']); rows.push(['Special', 'Pierces armor & lines']); break;
  }
  return rows;
}

export class UI {
  constructor(game) {
    this.g = game;
    this.cache = {};
    this.thumbs = {};
    this.lastWaveShown = -1;
    this.goldShown = 0;
    this.coinsInFlight = 0;
    this.lastArrive = 0;
    this.prevPoor = {};

    this.hud = $('hud');
    this.btnWave = $('btn-wave');
    this.btnMeteor = $('btn-meteor');

    $('btn-play').onclick = () => game.start();
    $('btn-speed').onclick = () => game.cycleSpeed();
    $('btn-pause').onclick = () => game.togglePause();
    $('btn-auto').onclick = () => game.toggleAuto();
    $('btn-sound').onclick = () => game.toggleMute();
    this.btnWave.onclick = () => game.startWave();
    this.btnMeteor.onclick = () => game.armMeteor();
    $('btn-resume').onclick = () => game.togglePause();
    $('btn-again').onclick = () => game.start();
    $('btn-title').onclick = () => game.toTitle();
    $('btn-endless').onclick = () => game.continueEndless();
    // UI sound: hover ticks on anything clickable, soft press feedback
    document.addEventListener('pointerover', (e) => {
      const b = e.target.closest && e.target.closest('button');
      if (b && !b.disabled && b !== this.lastHover) { this.lastHover = b; game.audio.play('hover'); }
    });
    this.startEmbers();
    document.addEventListener('pointerout', (e) => { if (e.target === this.lastHover) this.lastHover = null; });
    document.addEventListener('pointerdown', (e) => {
      const b = e.target.closest && e.target.closest('button');
      if (b) this.ripple(b, e);
    });
  }

  // rising embers behind the title card
  startEmbers() {
    const cv = $('embers'), cx = cv.getContext('2d');
    const spr = document.createElement('canvas'); spr.width = spr.height = 32;
    const sg = spr.getContext('2d'), gr = sg.createRadialGradient(16, 16, 0, 16, 16, 16);
    gr.addColorStop(0, 'rgba(255,240,190,1)'); gr.addColorStop(0.3, 'rgba(255,170,60,.7)'); gr.addColorStop(1, 'rgba(255,90,20,0)');
    sg.fillStyle = gr; sg.fillRect(0, 0, 32, 32);
    const mk = (init) => ({ x: Math.random(), y: init ? Math.random() : 1.05, s: 4 + Math.random() * 14, v: 0.03 + Math.random() * 0.07, ph: Math.random() * 6, a: 0.3 + Math.random() * 0.7 });
    const ps = Array.from({ length: 70 }, () => mk(true));
    let last = performance.now();
    const loop = (now) => {
      requestAnimationFrame(loop);
      if ($('title').classList.contains('hidden')) return;
      const dt = Math.min(0.05, (now - last) / 1000); last = now;
      if (cv.width !== innerWidth || cv.height !== innerHeight) { cv.width = innerWidth; cv.height = innerHeight; }
      cx.clearRect(0, 0, cv.width, cv.height);
      cx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < ps.length; i++) {
        const p = ps[i];
        p.y -= p.v * dt; p.x += Math.sin(now / 900 + p.ph) * 0.02 * dt;
        if (p.y < -0.05) ps[i] = mk(false);
        const fl = 0.6 + 0.4 * Math.sin(now / 160 + p.ph * 9);
        cx.globalAlpha = p.a * fl * Math.min(1, p.y * 3 + 0.2);
        const sz = p.s * (0.7 + 0.3 * fl);
        cx.drawImage(spr, p.x * cv.width - sz, p.y * cv.height - sz, sz * 2, sz * 2);
      }
    };
    requestAnimationFrame(loop);
  }

  ripple(btn, e) {
    const r = btn.getBoundingClientRect();
    const d = document.createElement('span');
    d.className = 'ripple';
    const size = Math.max(r.width, r.height) * 1.6;
    d.style.cssText = `width:${size}px;height:${size}px;left:${e.clientX - r.left - size / 2}px;top:${e.clientY - r.top - size / 2}px`;
    if (getComputedStyle(btn).position === 'static') btn.style.position = 'relative';
    btn.style.overflow = 'hidden';
    btn.appendChild(d);
    setTimeout(() => d.remove(), 600);
  }

  snapGold() { this.goldShown = this.g.gold; }

  // ----- juicy HUD pieces -----
  banner(text, sub = '', cls = '') {
    const box = $(cls === 'streak' ? 'banner2' : 'banner');
    box.innerHTML = '';
    const el = document.createElement('div');
    el.className = 'bn ' + cls;
    el.innerHTML = `<div class="bn-main">${text}</div>${sub ? `<div class="bn-sub">${sub}</div>` : ''}<i class="bn-line"></i>`;
    box.appendChild(el);
    setTimeout(() => el.classList.add('out'), cls === 'boss' ? 2600 : 1500);
    setTimeout(() => el.remove(), cls === 'boss' ? 3200 : 2000);
  }

  setCombo(n) {
    const el = $('combo');
    $('heat').style.opacity = n >= 5 ? Math.min(1, 0.25 + n / 45) : 0;
    if (n < 2) { el.classList.remove('show'); this.comboN = 0; return; }
    $('combo-n').textContent = n;
    el.style.setProperty('--heat', Math.min(1, n / 40));
    el.classList.add('show');
    el.classList.remove('pop');
    void el.offsetWidth;
    el.classList.add('pop');
    const bar = $('combo-bar');
    bar.style.animation = 'none';
    void bar.offsetWidth;
    bar.style.animation = '';
    this.comboN = n;
  }

  // gold coins that burst out of a world point and fly into the gold counter
  flyCoins(pt, n = 3) {
    if (!pt || pt.z > 1) return;
    const layer = $('coinlayer');
    const target = $('stat-gold').getBoundingClientRect();
    const tx = target.left + 26, ty = target.top + target.height / 2;
    for (let i = 0; i < n && this.coinsInFlight < 60; i++) {
      const el = document.createElement('i');
      el.className = 'coinfly';
      layer.appendChild(el);
      this.coinsInFlight++;
      const ang = Math.random() * Math.PI * 2, r = 20 + Math.random() * 60;
      const bx = pt.x + Math.cos(ang) * r, by = pt.y + Math.sin(ang) * r - 40 - Math.random() * 40;
      const delay = i * 45 + Math.random() * 60;
      const a = el.animate([
        { transform: `translate(${pt.x}px,${pt.y}px) scale(0.2)`, opacity: 0, offset: 0 },
        { transform: `translate(${bx}px,${by}px) scale(1.2)`, opacity: 1, offset: 0.28, easing: 'cubic-bezier(.5,0,.9,.4)' },
        { transform: `translate(${tx}px,${ty}px) scale(0.55)`, opacity: 1, offset: 1 },
      ], { duration: 780 + Math.random() * 240, delay, fill: 'both' });
      a.onfinish = () => {
        el.remove();
        this.coinsInFlight--;
        const now = performance.now();
        this.pulseGold(true);
        if (now - this.lastArrive > 60) { this.lastArrive = now; this.g.audio.play('ding'); }
      };
    }
  }

  flyStars(pt, level) {
    if (!pt || pt.z > 1) return;
    const el = document.createElement('div');
    el.className = 'lvlup';
    el.style.left = pt.x + 'px';
    el.style.top = pt.y + 'px';
    el.innerHTML = `LEVEL ${level}<br><span>${'★'.repeat(level)}</span>`;
    $('coinlayer').appendChild(el);
    setTimeout(() => el.remove(), 1400);
  }

  pulseMeteor() {
    this.btnMeteor.classList.remove('ready');
    void this.btnMeteor.offsetWidth;
    this.btnMeteor.classList.add('ready');
  }

  countUp(el, to, ms = 900, delay = 0) {
    const t0 = performance.now() + delay;
    const step = (now) => {
      const k = Math.min(1, Math.max(0, (now - t0) / ms));
      el.textContent = Math.round(to * (1 - Math.pow(1 - k, 3)));
      if (k < 1) requestAnimationFrame(step);
    };
    el.textContent = 0;
    requestAnimationFrame(step);
  }

  confetti(ms = 5000) {
    const cv = $('confetti');
    cv.classList.remove('hidden');
    cv.width = window.innerWidth; cv.height = window.innerHeight;
    const cx = cv.getContext('2d');
    const cols = ['#ffd24a', '#ff5a7a', '#5ad6ff', '#9aff7a', '#c28bff', '#ffffff'];
    const ps = Array.from({ length: 220 }, () => ({
      x: Math.random() * cv.width, y: -20 - Math.random() * cv.height * 0.8,
      vx: (Math.random() - 0.5) * 120, vy: 120 + Math.random() * 220, w: 6 + Math.random() * 8, h: 3 + Math.random() * 6,
      r: Math.random() * 6, vr: (Math.random() - 0.5) * 12, c: cols[Math.floor(Math.random() * cols.length)], ph: Math.random() * 6,
    }));
    const t0 = performance.now();
    let last = t0;
    const loop = (now) => {
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      cx.clearRect(0, 0, cv.width, cv.height);
      for (const p of ps) {
        p.x += (p.vx + Math.sin(now / 400 + p.ph) * 60) * dt;
        p.y += p.vy * dt;
        p.r += p.vr * dt;
        if (p.y > cv.height + 20 && now - t0 < ms * 0.6) p.y = -20;
        cx.save();
        cx.translate(p.x, p.y);
        cx.rotate(p.r);
        cx.scale(1, Math.abs(Math.sin(p.r * 1.7)) + 0.15);
        cx.fillStyle = p.c;
        cx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        cx.restore();
      }
      if (now - t0 < ms && this.g.state === 'won') requestAnimationFrame(loop);
      else { cx.clearRect(0, 0, cv.width, cv.height); cv.classList.add('hidden'); }
    };
    requestAnimationFrame(loop);
  }

  setThumbs(t) {
    this.thumbs = t;
    this.buildTowerBar();
    this.buildTitleStrip();
    this.refresh(true);
  }

  buildTitleStrip() {
    const el = $('title-strip');
    el.innerHTML = '';
    for (const type of Object.keys(TOWERS)) {
      const d = document.createElement('div');
      d.className = 'strip-item';
      d.innerHTML = `<img src="${this.thumbs[`tower:${type}:3`]}" alt=""><span>${TOWERS[type].name}</span>`;
      el.appendChild(d);
    }
    for (const type of ['brute', 'flyer', 'boss']) {
      const d = document.createElement('div');
      d.className = 'strip-item foe';
      d.innerHTML = `<img src="${this.thumbs[`enemy:${type}`]}" alt=""><span>${ENEMIES[type].name}</span>`;
      el.appendChild(d);
    }
  }

  buildTowerBar() {
    const bar = $('towerbar');
    bar.innerHTML = '';
    this.cards = {};
    for (const [type, def] of Object.entries(TOWERS)) {
      const c = document.createElement('button');
      c.className = 'card';
      c.style.setProperty('--accent', def.accent);
      c.innerHTML = `
        <span class="key">${def.key}</span>
        <img src="${this.thumbs[`tower:${type}:1`]}" alt="${def.name}">
        <span class="nm">${def.name}</span>
        <span class="cost"><i class="coin"></i>${def.cost}</span>`;
      c.onclick = () => this.g.setBuildType(type);
      c.onmouseenter = () => this.showTip(type, c);
      c.onmouseleave = () => $('tooltip').classList.add('hidden');
      bar.appendChild(c);
      this.cards[type] = c;
    }
  }

  showTip(type, anchor) {
    const def = TOWERS[type];
    const tip = $('tooltip');
    const rows = statRows(type, 0).map(([k, v]) => `<div class="r"><span>${k}</span><b>${v}</b></div>`).join('');
    tip.innerHTML = `<h4 style="color:${def.accent}">${def.name}</h4><p>${def.blurb}</p>${rows}
      <p class="sm">${def.air ? 'Targets ground + air' : 'Ground targets only'} · 3 upgrade levels</p>
      <p class="sm hi">▲ High ground: +${Math.round(ELEV_RANGE_BONUS * 100)}% range per height step</p>`;
    tip.classList.remove('hidden');
    const r = anchor.getBoundingClientRect();
    tip.style.left = Math.max(8, Math.min(window.innerWidth - 270, r.left + r.width / 2 - 130)) + 'px';
    tip.style.bottom = window.innerHeight - r.top + 10 + 'px';
  }

  showHud(v) { this.hud.classList.toggle('hidden', !v); }

  hideOverlays() {
    $('title').classList.add('hidden');
    $('end').classList.add('hidden');
    $('pause').classList.add('hidden');
  }

  showTitle() {
    this.hideOverlays();
    $('title').classList.remove('hidden');
  }

  showPause(v) { $('pause').classList.toggle('hidden', !v); }

  showEnd(kind, s) {
    const win = kind === 'win';
    $('end').className = 'overlay ' + (win ? 'win' : 'lose');
    $('end-title').textContent = win ? 'VICTORY' : 'THE KEEP HAS FALLEN';
    $('end-sub').textContent = win
      ? `All ${MAX_WAVES} waves repelled with ${s.lives} lives to spare.`
      : `You held out until wave ${s.wave}.`;
    $('end-stats').innerHTML = `<div><b data-n="${s.wave}">0</b><span>Waves</span></div><div><b data-n="${s.kills}">0</b><span>Enemies slain</span></div><div><b data-n="${s.best || 0}">0</b><span>Best combo</span></div>`;
    $('end-stats').querySelectorAll('b').forEach((b, i) => this.countUp(b, Number(b.dataset.n), 1100, 500 + i * 250));
    if (win) this.confetti();
    $('btn-endless').classList.toggle('hidden', !win);
    this.hud.classList.add('dim');
    setTimeout(() => this.hud.classList.remove('dim'), 0);
    this.showHud(false);
  }

  toast(msg, cls = '', ms = 2200) {
    const box = $('toasts');
    while (box.children.length > 3) box.removeChild(box.firstChild);
    const el = document.createElement('div');
    el.className = 'toast ' + cls;
    el.textContent = msg;
    box.appendChild(el);
    setTimeout(() => el.classList.add('out'), ms);
    setTimeout(() => el.remove(), ms + 500);
  }

  flashLives() { this.bump($('stat-lives')); }
  pulseGold(good = false) {
    const el = $('stat-gold');
    el.classList.remove('gain', 'bump');
    void el.offsetWidth;
    el.classList.add(good ? 'gain' : 'bump');
  }
  bump(el) {
    el.classList.remove('bump');
    void el.offsetWidth;
    el.classList.add('bump');
  }

  setText(id, v) {
    if (this.cache[id] !== v) {
      this.cache[id] = v;
      $(id).textContent = v;
    }
  }

  buildWavePreview() {
    const g = this.g;
    const n = g.waveNo + 1;
    const over = !g.endless && n > MAX_WAVES;
    $('wb-num').textContent = over ? '—' : n;
    const box = $('wb-icons');
    box.innerHTML = '';
    if (over) return;
    const sum = waveSummary(n);
    for (const type of Object.keys(ENEMIES)) {
      if (!sum[type]) continue;
      const d = document.createElement('div');
      d.className = 'eicon' + (type === 'boss' ? ' boss' : '') + (ENEMIES[type].flying ? ' air' : '');
      d.title = ENEMIES[type].name + (ENEMIES[type].flying ? ' (flying)' : '');
      d.innerHTML = `<img src="${this.thumbs[`enemy:${type}`]}" alt="${ENEMIES[type].name}"><b>×${sum[type]}</b>`;
      box.appendChild(d);
    }
  }

  refresh() {
    const g = this.g;
    this.setText('v-lives', g.lives);
    this.setText('v-wave', g.endless ? `${g.waveNo} ∞` : `${g.waveNo}/${MAX_WAVES}`);
    this.setText('btn-speed', g.speed + '×');
    this.setText('btn-pause', g.paused ? '▶' : '❚❚');
    this.setText('btn-sound', g.audio.muted ? '🔇' : '🔊');
    $('btn-auto').classList.toggle('on', g.autoStart);
    $('btn-speed').classList.toggle('on', g.speed > 1);
    if (this.lastWaveShown !== g.waveNo || this.lastEndless !== g.endless) {
      this.lastWaveShown = g.waveNo;
      this.lastEndless = g.endless;
      this.buildWavePreview();
    }
    const done = !g.endless && g.waveNo >= MAX_WAVES;
    this.btnWave.disabled = done || g.state !== 'playing';
    this.btnWave.classList.toggle('idle', !this.btnWave.disabled && g.enemies.length === 0 && g.spawnQueue.length === 0);
    this.setText('btn-wave-label', done ? 'Final wave underway' : g.waveNo === 0 ? 'Start First Wave' : 'Send Next Wave');
    if (this.cards) {
      for (const [type, c] of Object.entries(this.cards)) {
        c.classList.toggle('sel', g.buildType === type);
        const poor = g.gold < TOWERS[type].cost;
        if (this.prevPoor[type] && !poor) {
          c.classList.remove('afford');
          void c.offsetWidth;
          c.classList.add('afford');
        }
        this.prevPoor[type] = poor;
        c.classList.toggle('poor', poor);
      }
    }
    this.btnMeteor.classList.toggle('armed', g.meteorArmed);
    const cd = g.meteorCd;
    this.btnMeteor.classList.toggle('cooling', cd > 0);
    this.setText('meteor-cd', cd > 0 ? Math.ceil(cd) + 's' : '');
    this.btnMeteor.style.setProperty('--p', cd > 0 ? (1 - cd / 40) * 360 + 'deg' : '360deg');
    const auto = g.autoStart && !g.clearPending && g.enemies.length === 0 && g.spawnQueue.length === 0 && g.waveNo > 0 && g.waveNo < MAX_WAVES;
    this.setText('btn-auto', auto ? 'Auto ' + Math.max(0, Math.ceil(5 - g.autoTimer)) : 'Auto');
    if (this.inspUp) {
      const t = g.selected;
      if (t) {
        const c = g.upgradeCost(t);
        this.inspUp.classList.toggle('poor', c != null && g.gold < c);
      }
    }
  }

  tick(dt = 0.016) {
    // rolling gold counter
    const g = this.g;
    if (Math.abs(this.goldShown - g.gold) > 0.4) {
      this.goldShown += (g.gold - this.goldShown) * Math.min(1, dt * 9) + Math.sign(g.gold - this.goldShown) * 0.2;
    } else this.goldShown = g.gold;
    this.setText('v-gold', Math.round(this.goldShown));
    const now = performance.now();
    if (!this.hintGone && g.audio.ctx) { this.hintGone = true; $('soundhint').classList.add('gone'); }
    if (now - (this.lastTick || 0) < 90) return;
    this.lastTick = now;
    this.refresh();
  }

  showInspector(t) {
    const box = $('inspector');
    this.inspUp = null;
    if (!t) { box.classList.add('hidden'); return; }
    const def = TOWERS[t.type];
    const cur = statRows(t.type, t.level - 1, t.elev);
    const next = t.level < 3 ? statRows(t.type, t.level, t.elev) : null;
    const rows = cur.map(([k, v], i) => {
      const nv = next && next[i] && next[i][1] !== v ? next[i][1] : null;
      return `<div class="r"><span>${k}</span><b>${v}${nv != null ? ` <em>→ ${nv}</em>` : ''}</b></div>`;
    }).join('');
    const cost = this.g.upgradeCost(t);
    const stars = '★'.repeat(t.level) + '☆'.repeat(3 - t.level);
    box.style.setProperty('--accent', def.accent);
    box.innerHTML = `
      <div class="ins-head">
        <img src="${this.thumbs[`tower:${t.type}:${t.level}`]}" alt="">
        <div><h3>${def.name}</h3><div class="stars">${stars}</div></div>
        <button class="x" id="ins-close" title="Close">✕</button>
      </div>
      <div class="rows">${rows}</div>
      <div class="btns">
        <button id="ins-up" class="btn up" ${cost == null ? 'disabled' : ''}>${cost == null ? 'Max level' : `Upgrade <i class="coin"></i>${cost} <kbd>U</kbd>`}</button>
        <button id="ins-mode" class="btn mode" ${def.levels ? '' : 'disabled'}>Target: <b>${MODE_LABEL[t.mode]}</b> <kbd>T</kbd></button>
        <button id="ins-sell" class="btn sell">Sell +<i class="coin"></i>${Math.floor(t.invested * SELL_RATIO)} <kbd>X</kbd></button>
      </div>`;
    box.classList.remove('hidden');
    this.inspUp = $('ins-up');
    $('ins-close').onclick = () => this.g.selectTower(null);
    this.inspUp.onclick = () => this.g.upgradeTower(t);
    $('ins-mode').onclick = () => this.g.cycleTargetMode(t);
    $('ins-sell').onclick = () => this.g.sellTower(t);
    if (['frost'].includes(t.type)) $('ins-mode').classList.add('hidden');
    else $('ins-mode').classList.remove('hidden');
  }
}
