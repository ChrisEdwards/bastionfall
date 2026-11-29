// DOM user interface: HUD, build bar, inspector, wave preview, overlays.
import { TOWERS, ENEMIES, MAX_WAVES, SELL_RATIO, waveSummary } from './config.js';

const $ = (id) => document.getElementById(id);
const MODE_LABEL = { first: 'First', last: 'Last', strong: 'Strongest', close: 'Closest' };

function statRows(type, lvl) {
  const s = TOWERS[type].levels[lvl];
  const rows = [
    ['Damage', Math.round(s.dmg), 'dmg'],
    ['Fire rate', s.rate.toFixed(2) + '/s', 'rate'],
    ['Range', s.range.toFixed(1), 'range'],
  ];
  const dps = s.dmg * s.rate * (s.shots || 1);
  rows.push(['DPS', Math.round(dps), 'dps']);
  switch (type) {
    case 'archer': if (s.shots > 1) rows.push(['Special', 'Twin bows']); break;
    case 'cannon': rows.push(['Splash', s.splash.toFixed(2) + ' tiles']); break;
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
      <p class="sm">${def.air ? 'Targets ground + air' : 'Ground targets only'} · 3 upgrade levels</p>`;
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
    $('end-stats').innerHTML = `<div><b>${s.wave}</b><span>Waves</span></div><div><b>${s.kills}</b><span>Enemies slain</span></div>`;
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
  pulseGold() { this.bump($('stat-gold')); }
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
    this.setText('v-gold', Math.floor(g.gold));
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
    this.setText('btn-wave-label', done ? 'Final wave underway' : g.waveNo === 0 ? 'Start First Wave' : 'Send Next Wave');
    if (this.cards) {
      for (const [type, c] of Object.entries(this.cards)) {
        c.classList.toggle('sel', g.buildType === type);
        c.classList.toggle('poor', g.gold < TOWERS[type].cost);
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

  tick() {
    const now = performance.now();
    if (now - (this.lastTick || 0) < 90) return;
    this.lastTick = now;
    this.refresh();
  }

  showInspector(t) {
    const box = $('inspector');
    this.inspUp = null;
    if (!t) { box.classList.add('hidden'); return; }
    const def = TOWERS[t.type];
    const cur = statRows(t.type, t.level - 1);
    const next = t.level < 3 ? statRows(t.type, t.level) : null;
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
