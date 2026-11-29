import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import {
  GRID_W, GRID_H, MAX_WAVES, START_GOLD, START_LIVES, SELL_RATIO, WAYPOINTS, FLY_WAYPOINTS,
  TOWERS, ENEMIES, hpScale, makeWave,
} from './config.js';
import { Path, tileToWorld, worldToTile } from './path.js';
import { createWorld } from './world.js';
import { buildTower, buildEnemy, animateEnemy, renderThumbnails, geo, M, G, put } from './models.js';
import { FX } from './fx.js';
import { Audio } from './audio.js';
import { UI } from './ui.js';

const TARGET_MODES = ['first', 'last', 'strong', 'close'];
const AIMERS = new Set(['archer', 'cannon', 'ballista']);
const METEOR_CD = 40;
const SPEEDS = [1, 2, 3];

const lerpAngle = (a, b, k) => {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * k;
};
const angDiff = (a, b) => {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return Math.abs(d);
};

export class Game {
  constructor(root) {
    this.root = root;
    const w = window.innerWidth, h = window.innerHeight;
    const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
    this.pr = Math.min(window.devicePixelRatio || 1, 2);
    renderer.setPixelRatio(this.pr);
    renderer.setSize(w, h);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    root.appendChild(renderer.domElement);
    this.renderer = renderer;
    this.canvas = renderer.domElement;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(42, w / h, 0.1, 400);
    this.camera.position.set(0, 17, 15);
    this.controls = new OrbitControls(this.camera, this.canvas);
    const ct = this.controls;
    ct.target.set(0, 0, 0.3);
    ct.enableDamping = true;
    ct.dampingFactor = 0.09;
    ct.minDistance = 8;
    ct.maxDistance = 36;
    ct.minPolarAngle = 0.25;
    ct.maxPolarAngle = 1.28;
    ct.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    ct.screenSpacePanning = false;
    ct.autoRotate = true;
    ct.autoRotateSpeed = 0.7;
    ct.update();

    // post-processing: MSAA'd HDR target + bloom
    const rt = new THREE.WebGLRenderTarget(w * this.pr, h * this.pr, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(renderer, rt);
    this.composer.setPixelRatio(this.pr);
    this.composer.setSize(w, h);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.bloom = new UnrealBloomPass(new THREE.Vector2(w, h), 0.42, 0.55, 0.88);
    this.composer.addPass(this.bloom);
    this.composer.addPass(new OutputPass());

    this.world = createWorld(this.scene);
    this.fx = new FX(this.scene, this.camera, document.getElementById('floaters'));
    this.audio = new Audio();
    this.groundPath = new Path(WAYPOINTS);
    this.flyPath = new Path(FLY_WAYPOINTS);

    this.initCursorVisuals();

    this.state = 'title';
    this.resetState();

    this.ui = new UI(this);
    this.ui.setThumbs(this.makeThumbs());

    this.keys = new Set();
    this.appliedShake = new THREE.Vector3();
    this.realTime = 0;
    this.raycaster = new THREE.Raycaster();
    this.plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this.mouse = new THREE.Vector2();
    this.hoverTile = null;
    this.hoverWorld = new THREE.Vector3();
    this.tmpV = new THREE.Vector3();
    this.tmpV2 = new THREE.Vector3();
    this.tmpP = {};
    this.bindEvents();
    this.lastT = performance.now();
    this.frame = this.frame.bind(this);
    requestAnimationFrame(this.frame);
  }

  // ---------- setup helpers ----------
  makeThumbs() {
    const items = [];
    const index = [];
    for (const type of Object.keys(TOWERS)) {
      for (let L = 1; L <= 3; L++) {
        const t = buildTower(type, L);
        items.push({ object: t.group, cam: [1.5, 1.7, 2.3], target: [0, 0.75, 0] });
        index.push(`tower:${type}:${L}`);
      }
    }
    for (const type of Object.keys(ENEMIES)) {
      const e = buildEnemy(type);
      e.group.rotation.y = 0.5;
      const h = e.height;
      if (type === 'flyer') e.group.position.y = 0.4;
      items.push({ object: e.group, cam: [h * 1.4 + 0.6, h * 0.9 + 0.5, h * 1.7 + 1.0], target: [0, type === 'flyer' ? 0.4 : h * 0.5, 0] });
      index.push(`enemy:${type}`);
    }
    const urls = renderThumbnails(items, 192);
    const out = {};
    index.forEach((k, i) => (out[k] = urls[i]));
    return out;
  }

  initCursorVisuals() {
    const s = this.scene;
    // tile highlight
    this.tileHi = new THREE.Group();
    const fillMat = new THREE.MeshBasicMaterial({ color: '#46ff8a', transparent: true, opacity: 0.32, depthWrite: false, toneMapped: false });
    const fill = new THREE.Mesh(new THREE.PlaneGeometry(0.96, 0.96).rotateX(-Math.PI / 2), fillMat);
    const edgeMat = new THREE.LineBasicMaterial({ color: '#9affc0', toneMapped: false });
    const edge = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.PlaneGeometry(0.96, 0.96).rotateX(-Math.PI / 2)), edgeMat);
    this.tileHi.add(fill, edge);
    this.tileHi.position.y = 0.03;
    this.tileHi.visible = false;
    this.tileHiFill = fillMat;
    this.tileHiEdge = edgeMat;
    s.add(this.tileHi);

    // range indicator
    this.rangeVis = new THREE.Group();
    const ringMat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.85, depthWrite: false, toneMapped: false });
    const discMat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.1, depthWrite: false, toneMapped: false });
    this.rangeVis.add(
      new THREE.Mesh(new THREE.RingGeometry(0.975, 1, 80).rotateX(-Math.PI / 2), ringMat),
      new THREE.Mesh(new THREE.CircleGeometry(1, 56).rotateX(-Math.PI / 2), discMat),
    );
    this.rangeVis.position.y = 0.05;
    this.rangeVis.visible = false;
    this.rangeMats = [ringMat, discMat];
    s.add(this.rangeVis);

    this.ghosts = {};
    this.ghost = null;

    // selection marker
    this.selMarker = new THREE.Mesh(
      new THREE.RingGeometry(0.5, 0.58, 4, 1).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: '#ffe27a', transparent: true, opacity: 0.95, toneMapped: false, depthWrite: false }),
    );
    this.selMarker.rotation.y = Math.PI / 4;
    this.selMarker.visible = false;
    this.selMarker.position.y = 0.04;
    s.add(this.selMarker);

    // health bars
    this.barGeo = new THREE.PlaneGeometry(1, 1).translate(0.5, 0, 0);
    this.barBg = new THREE.MeshBasicMaterial({ color: '#1a1020', transparent: true, opacity: 0.85, depthTest: false, depthWrite: false, toneMapped: false });
    this.barFg = {
      good: new THREE.MeshBasicMaterial({ color: '#5be06a', depthTest: false, depthWrite: false, toneMapped: false }),
      mid: new THREE.MeshBasicMaterial({ color: '#f1c232', depthTest: false, depthWrite: false, toneMapped: false }),
      low: new THREE.MeshBasicMaterial({ color: '#ef4a3a', depthTest: false, depthWrite: false, toneMapped: false }),
    };
  }

  getGhost(type) {
    if (!this.ghosts[type]) {
      const { group } = buildTower(type, 1);
      group.traverse((o) => {
        if (o.isMesh) {
          o.material = o.material.clone();
          o.material.transparent = true;
          o.material.opacity = 0.62;
          o.material.depthWrite = false;
          o.castShadow = false;
          o.receiveShadow = false;
        }
      });
      group.visible = false;
      this.scene.add(group);
      this.ghosts[type] = group;
    }
    return this.ghosts[type];
  }

  tintGhost(group, ok) {
    group.traverse((o) => {
      if (o.isMesh) {
        o.material.emissive.set(ok ? '#1aff6a' : '#ff2a2a');
        o.material.emissiveIntensity = ok ? 0.22 : 0.55;
      }
    });
  }

  // ---------- state ----------
  resetState() {
    if (this.towers) for (const t of this.towers) this.scene.remove(t.group);
    if (this.enemies) for (const e of this.enemies) this.removeEnemyVisual(e);
    if (this.projectiles) for (const p of this.projectiles) this.scene.remove(p.mesh);
    if (this.dying) for (const d of this.dying) this.scene.remove(d.group);
    this.fx.clear();
    this.towers = [];
    this.enemies = [];
    this.projectiles = [];
    this.dying = [];
    this.spawnQueue = [];
    this.towerAt = new Map();
    this.gold = START_GOLD;
    this.lives = START_LIVES;
    this.waveNo = 0;
    this.time = 0;
    this.speed = 1;
    this.paused = false;
    this.autoStart = false;
    this.autoTimer = 0;
    this.meteorCd = 0;
    this.meteorArmed = false;
    this.clearPending = false;
    this.kills = 0;
    this.endless = false;
    this.nextId = 1;
    this.selected = null;
    this.buildType = null;
    this.portalT = 0;
    this.ui?.onReset?.();
  }

  start() {
    this.audio.init();
    this.resetState();
    this.state = 'playing';
    this.controls.autoRotate = false;
    this.ui.showHud(true);
    this.ui.hideOverlays();
    this.ui.refresh(true);
    this.ui.toast('Pick a tower below, then click a green tile to build.', 'hint', 5200);
    setTimeout(() => {
      if (this.state === 'playing' && this.waveNo === 0) this.ui.toast('Press SPACE (or the button) to send the first wave.', 'hint', 5200);
    }, 6000);
  }

  toTitle() {
    this.state = 'title';
    this.resetState();
    this.controls.autoRotate = true;
    this.ui.showHud(false);
    this.ui.showTitle();
    this.setBuildType(null);
  }

  continueEndless() {
    this.endless = true;
    this.state = 'playing';
    this.controls.autoRotate = false;
    this.ui.hideOverlays();
    this.ui.refresh(true);
  }

  gameOver() {
    if (this.state !== 'playing') return;
    this.state = 'over';
    this.audio.play('lose');
    this.controls.autoRotate = true;
    this.setBuildType(null);
    this.selectTower(null);
    this.ui.showEnd('lose', { wave: this.waveNo, kills: this.kills });
  }

  victory() {
    if (this.state !== 'playing') return;
    this.state = 'won';
    this.audio.play('win');
    this.controls.autoRotate = true;
    this.setBuildType(null);
    this.ui.showEnd('win', { wave: this.waveNo, kills: this.kills, lives: this.lives });
  }

  addGold(n) {
    this.gold += n;
  }

  // ---------- waves & enemies ----------
  startWave() {
    if (this.state !== 'playing') return;
    if (!this.endless && this.waveNo >= MAX_WAVES) return;
    this.audio.init();
    const active = this.enemies.length > 0 || this.spawnQueue.length > 0;
    this.waveNo++;
    if (active && this.waveNo > 1) {
      const bonus = 10 + this.waveNo * 2;
      this.addGold(bonus);
      this.ui.toast(`Early call bonus +${bonus}`, 'gold', 1800);
    }
    const events = makeWave(this.waveNo);
    for (const ev of events) this.spawnQueue.push({ t: this.time + 0.6 + ev.t, type: ev.type, wave: this.waveNo });
    this.spawnQueue.sort((a, b) => a.t - b.t);
    this.clearPending = true;
    this.autoTimer = 0;
    const boss = events.some((e) => e.type === 'boss');
    if (boss) {
      this.audio.play('boss');
      this.ui.toast(`WAVE ${this.waveNo} — BOSS INCOMING`, 'boss', 3200);
      this.fx.shake(0.25);
    } else {
      this.audio.play('wave');
      this.ui.toast(`Wave ${this.waveNo}`, 'wave', 1800);
    }
    this.ui.refresh(true);
  }

  spawnEnemy(type, wave) {
    const def = ENEMIES[type];
    const model = buildEnemy(type);
    const flying = def.flying;
    const path = flying ? this.flyPath : this.groundPath;
    const scale = hpScale(wave);
    const e = {
      id: this.nextId++, type, def, alive: true, wave,
      hp: def.hp * scale, maxHp: def.hp * scale,
      armor: def.armor, speed: def.speed * (1 + Math.min(0.25, wave * 0.005)),
      reward: Math.round(def.reward * (1 + 0.03 * wave)),
      leak: def.leak, flying, path, dist: 0, slowT: 0, slowF: 0,
      pos: new THREE.Vector3(), vx: 0, vz: 0, yaw: Math.PI / 2, phase: Math.random() * 6,
      lateral: flying || def.boss ? 0 : (Math.random() - 0.5) * 0.3,
      pop: 0, healT: Math.random() * 0.5, group: model.group, shell: model.shell, height: model.height,
      anim: { ...model, rig: model.rig }, bar: null,
    };
    const bar = new THREE.Group();
    const bw = 0.5 + def.hpBar * 0.13;
    const bg = new THREE.Mesh(this.barGeo, this.barBg);
    bg.scale.set(bw + 0.04, 0.1, 1);
    bg.position.x = -bw / 2 - 0.02;
    bg.renderOrder = 20;
    const fg = new THREE.Mesh(this.barGeo, this.barFg.good);
    fg.scale.set(bw, 0.065, 1);
    fg.position.set(-bw / 2, 0, 0.001);
    fg.renderOrder = 21;
    bar.add(bg, fg);
    bar.visible = false;
    this.scene.add(bar);
    e.bar = { group: bar, fg, w: bw };
    e.path.at(0, this.tmpP);
    e.pos.set(this.tmpP.x, flying ? 1.45 : -0.05, this.tmpP.z);
    e.group.position.copy(e.pos);
    this.scene.add(e.group);
    this.enemies.push(e);
    // portal flash
    this.fx.burst(this.tmpV.set(this.tmpP.x, 0.8, this.tmpP.z), { color: '#c28bff', count: 10, speed: 2.2, life: 0.5, size: 0.1, gravity: 0 });
    return e;
  }

  removeEnemyVisual(e) {
    this.scene.remove(e.group);
    if (e.bar) this.scene.remove(e.bar.group);
    e.bar = null;
  }

  damageEnemy(e, amount, opts = {}) {
    if (!e.alive) return 0;
    let dmg = opts.pierce ? amount : Math.max(amount - e.armor, amount * 0.25);
    e.hp -= dmg;
    e.pop = 1;
    if (opts.crit) this.fx.text(this.tmpV.copy(e.pos).setY(e.pos.y + e.height + 0.3), Math.round(dmg) + '!', 'crit');
    else if (opts.text) this.fx.text(this.tmpV.copy(e.pos).setY(e.pos.y + e.height + 0.2), Math.round(dmg), '');
    if (e.hp <= 0) this.killEnemy(e);
    return dmg;
  }

  killEnemy(e) {
    e.alive = false;
    this.kills++;
    this.addGold(e.reward);
    const top = new THREE.Vector3(e.pos.x, e.pos.y + e.height * 0.6, e.pos.z);
    this.fx.burst(top, { color: e.def.color, count: e.def.boss ? 60 : 14, speed: e.def.boss ? 6 : 3.2, life: 0.6, size: e.def.boss ? 0.2 : 0.12, gravity: 9 });
    this.fx.text(this.tmpV.copy(e.pos).setY(e.pos.y + e.height + 0.35), '+' + e.reward, 'gold');
    this.audio.play('die');
    this.audio.play('coin');
    if (e.def.boss) {
      this.fx.explosion(top, 2, '#ffb04a');
      this.audio.play('boom');
    }
    const i = this.enemies.indexOf(e);
    if (i >= 0) this.enemies.splice(i, 1);
    if (e.bar) { this.scene.remove(e.bar.group); e.bar = null; }
    this.dying.push({ group: e.group, t: 0, fall: e.flying, y0: e.group.position.y });
  }

  leakEnemy(e) {
    e.alive = false;
    const i = this.enemies.indexOf(e);
    if (i >= 0) this.enemies.splice(i, 1);
    this.removeEnemyVisual(e);
    this.lives -= e.leak;
    this.world.flashKeep();
    this.fx.shake(0.28);
    this.audio.play('leak');
    this.fx.burst(this.world.keepPos, { color: '#ff5a4a', count: 14, speed: 3, life: 0.6, size: 0.14, gravity: 6 });
    this.ui.flashLives();
    if (this.lives <= 0) {
      this.lives = 0;
      this.gameOver();
    }
  }

  findTarget(t, stats, def) {
    const r2 = stats.range * stats.range;
    const px = t.pos.x, pz = t.pos.z;
    let best = null, bv = -Infinity;
    for (const e of this.enemies) {
      if (!e.alive) continue;
      if (e.flying && !def.air) continue;
      const dx = e.pos.x - px, dz = e.pos.z - pz;
      const d2 = dx * dx + dz * dz;
      if (d2 > r2) continue;
      let v;
      switch (t.mode) {
        case 'last': v = -e.dist / e.path.length; break;
        case 'strong': v = e.hp; break;
        case 'close': v = -d2; break;
        default: v = e.dist / e.path.length;
      }
      if (v > bv) { bv = v; best = e; }
    }
    return best;
  }

  bodyPoint(e, out) {
    return out.set(e.pos.x, e.pos.y + (e.flying ? 0.05 : e.height * 0.55), e.pos.z);
  }

  // ---------- towers ----------
  tileKey(c, r) { return c + ',' + r; }

  canPlace(c, r) {
    return this.world.canBuild(c, r) && !this.towerAt.has(this.tileKey(c, r));
  }

  statsOf(t) { return TOWERS[t.type].levels[t.level - 1]; }

  placeTower(type, c, r) {
    const def = TOWERS[type];
    if (!this.canPlace(c, r)) { this.audio.play('deny'); return false; }
    if (this.gold < def.cost) {
      this.audio.play('deny');
      this.ui.toast('Not enough gold', 'warn', 1200);
      this.ui.pulseGold();
      return false;
    }
    this.gold -= def.cost;
    const w = tileToWorld(c, r);
    const model = buildTower(type, 1);
    model.group.position.set(w.x, 0, w.z);
    this.scene.add(model.group);
    const t = {
      id: this.nextId++, type, level: 1, c, r, pos: new THREE.Vector3(w.x, 0, w.z),
      ...model, cd: 0.2 + Math.random() * 0.2, yaw: 0, mode: 'first', invested: def.cost,
      recoil: 0, build: 0, headBase: model.head.position.clone(),
    };
    t.yaw = Math.random() * Math.PI * 2;
    model.head.rotation.y = t.yaw;
    model.group.scale.set(1, 0.01, 1);
    this.towers.push(t);
    this.towerAt.set(this.tileKey(c, r), t);
    this.fx.burst(this.tmpV.set(w.x, 0.1, w.z), { color: '#b79b73', count: 14, speed: 2.4, life: 0.5, size: 0.12, gravity: 5 });
    this.fx.ring(this.tmpV.set(w.x, 0, w.z), { color: def.accent, radius: 1.1, life: 0.45 });
    this.audio.play('place');
    this.ui.refresh(true);
    return true;
  }

  rebuildTowerModel(t) {
    this.scene.remove(t.group);
    const model = buildTower(t.type, t.level);
    model.group.position.copy(t.pos);
    this.scene.add(model.group);
    Object.assign(t, model);
    t.headBase = model.head.position.clone();
    t.head.rotation.y = t.yaw;
    t.build = 0.55;
  }

  upgradeCost(t) {
    if (t.level >= 3) return null;
    return TOWERS[t.type].levels[t.level].cost;
  }

  upgradeTower(t) {
    t = t || this.selected;
    if (!t) return;
    const cost = this.upgradeCost(t);
    if (cost == null) return;
    if (this.gold < cost) {
      this.audio.play('deny');
      this.ui.toast('Not enough gold', 'warn', 1200);
      this.ui.pulseGold();
      return;
    }
    this.gold -= cost;
    t.invested += cost;
    t.level++;
    this.rebuildTowerModel(t);
    const p = this.tmpV.set(t.pos.x, 0.9, t.pos.z);
    this.fx.burst(p, { color: '#ffe27a', count: 24, speed: 3.4, life: 0.7, size: 0.1, gravity: 2 });
    this.fx.ring(this.tmpV.set(t.pos.x, 0, t.pos.z), { color: '#ffe27a', radius: 1.4, life: 0.5 });
    this.audio.play('upgrade');
    this.ui.refresh(true);
    this.ui.showInspector(t);
    this.updateRangeForSelection();
  }

  sellTower(t) {
    t = t || this.selected;
    if (!t) return;
    const refund = Math.floor(t.invested * SELL_RATIO);
    this.addGold(refund);
    this.scene.remove(t.group);
    this.towers.splice(this.towers.indexOf(t), 1);
    this.towerAt.delete(this.tileKey(t.c, t.r));
    this.fx.text(this.tmpV.set(t.pos.x, 1.2, t.pos.z), '+' + refund, 'gold');
    this.fx.burst(this.tmpV.set(t.pos.x, 0.4, t.pos.z), { color: '#d8c8a0', count: 16, speed: 2.8, life: 0.5, size: 0.11, gravity: 6 });
    this.audio.play('sell');
    this.selectTower(null);
    this.ui.refresh(true);
  }

  cycleTargetMode(t) {
    t = t || this.selected;
    if (!t) return;
    t.mode = TARGET_MODES[(TARGET_MODES.indexOf(t.mode) + 1) % TARGET_MODES.length];
    this.audio.play('click');
    this.ui.showInspector(t);
  }

  selectTower(t) {
    this.selected = t;
    if (t) this.setBuildType(null);
    this.ui.showInspector(t);
    this.updateRangeForSelection();
  }

  setBuildType(type) {
    if (type === this.buildType) type = null;
    if (type && this.state !== 'playing') return;
    this.buildType = type;
    if (type) { this.selected = null; this.ui.showInspector(null); this.meteorArmed = false; }
    for (const g of Object.values(this.ghosts)) g.visible = false;
    this.ui.refresh(true);
    this.audio.play('click');
    this.updateHover();
  }

  updateRangeForSelection() {
    if (this.selected) {
      this.selMarker.position.set(this.selected.pos.x, 0.04, this.selected.pos.z);
      this.selMarker.visible = true;
    } else this.selMarker.visible = false;
  }

  showRange(x, z, range, color) {
    this.rangeVis.position.set(x, 0.05, z);
    this.rangeVis.scale.set(range, 1, range);
    for (const m of this.rangeMats) m.color.set(color);
    this.rangeVis.visible = true;
  }

  // ---------- abilities ----------
  armMeteor() {
    if (this.state !== 'playing') return;
    if (this.meteorCd > 0) { this.audio.play('deny'); return; }
    this.meteorArmed = !this.meteorArmed;
    if (this.meteorArmed) { this.setBuildType(null); this.selectTower(null); this.ui.toast('Click the battlefield to call the meteor', 'hint', 2200); }
    this.ui.refresh(true);
    this.updateHover();
  }

  castMeteor(x, z) {
    this.meteorArmed = false;
    this.meteorCd = METEOR_CD;
    const end = new THREE.Vector3(x, 0, z);
    const start = end.clone().add(new THREE.Vector3(8, 26, -6));
    const mesh = new THREE.Group();
    const core = new THREE.Mesh(geo('ico', 0.55, 1), G('#ff8a2b', 2.6));
    mesh.add(core, new THREE.Mesh(geo('ico', 0.75, 0), M('#3a2a22', { transparent: true, opacity: 0.0 })));
    mesh.position.copy(start);
    this.scene.add(mesh);
    this.projectiles.push({ kind: 'meteor', mesh, start, end, u: 0, T: 1.0, alive: true });
    this.audio.play('meteor');
    this.ui.refresh(true);
  }

  // ---------- projectiles ----------
  fireTower(t, target, stats) {
    const def = TOWERS[t.type];
    t.group.updateMatrixWorld(true);
    const m = t.muzzle.getWorldPosition(new THREE.Vector3());
    t.recoil = 1;
    switch (t.type) {
      case 'archer': {
        const shots = stats.shots || 1;
        const rx = Math.cos(t.yaw), rz = -Math.sin(t.yaw);
        for (let i = 0; i < shots; i++) {
          const off = shots > 1 ? (i === 0 ? -0.16 : 0.16) : 0;
          const mesh = new THREE.Group();
          put(mesh, geo('box', 0.025, 0.025, 0.36), M('#d9d0b8'));
          put(mesh, geo('cone', 0.05, 0.14, 4), M('#c9ced6', { metalness: 0.6 }), 0, 0, 0.24, Math.PI / 2);
          put(mesh, geo('box', 0.07, 0.01, 0.1), M('#c4392d'), 0, 0, -0.16);
          mesh.position.set(m.x + rx * off, m.y, m.z + rz * off);
          this.scene.add(mesh);
          this.projectiles.push({ kind: 'arrow', mesh, target, speed: 18, dmg: stats.dmg, last: this.bodyPoint(target, new THREE.Vector3()), alive: true });
        }
        this.audio.play('arrow');
        break;
      }
      case 'cannon': {
        const dist0 = Math.hypot(target.pos.x - m.x, target.pos.z - m.z);
        let T = Math.max(0.5, dist0 / 6.5);
        let ex = target.pos.x + target.vx * T, ez = target.pos.z + target.vz * T;
        T = Math.max(0.5, Math.hypot(ex - m.x, ez - m.z) / 6.5);
        ex = target.pos.x + target.vx * T; ez = target.pos.z + target.vz * T;
        const mesh = new THREE.Mesh(geo('sph', 0.13, 10, 8), M('#2b2d33', { metalness: 0.6, roughness: 0.4 }));
        mesh.castShadow = true;
        mesh.position.copy(m);
        this.scene.add(mesh);
        this.projectiles.push({
          kind: 'ball', mesh, start: m.clone(), end: new THREE.Vector3(ex, 0.05, ez), u: 0, T,
          arc: 0.9 + Math.hypot(ex - m.x, ez - m.z) * 0.22, dmg: stats.dmg, splash: stats.splash, alive: true,
        });
        this.fx.burst(m, { color: '#ffb347', count: 10, speed: 2.6, life: 0.3, size: 0.13, gravity: 0 });
        this.fx.burst(m, { color: '#6a6560', count: 6, speed: 1.2, life: 0.7, size: 0.16, gravity: -1.2 });
        this.audio.play('cannon');
        break;
      }
      case 'frost': {
        const p = this.tmpV.set(t.pos.x, 0, t.pos.z);
        this.fx.ring(p, { color: '#8fe6ff', radius: stats.range, life: 0.55, opacity: 0.8 });
        this.fx.burst(this.tmpV.set(t.pos.x, 1.2, t.pos.z), { color: '#bff3ff', count: 14, speed: 2.4, life: 0.5, size: 0.1, gravity: 1 });
        const r2 = stats.range * stats.range;
        for (const e of this.enemies.slice()) {
          const dx = e.pos.x - t.pos.x, dz = e.pos.z - t.pos.z;
          if (dx * dx + dz * dz > r2) continue;
          const s = e.def.boss ? stats.slow * 0.6 : stats.slow;
          if (e.slowT <= 0 || s >= e.slowF) e.slowF = s;
          e.slowT = stats.dur;
          this.fx.burst(this.bodyPoint(e, this.tmpV), { color: '#bff3ff', count: 4, speed: 1.4, life: 0.4, size: 0.08, gravity: 0 });
          this.damageEnemy(e, stats.dmg);
        }
        this.audio.play('frost');
        break;
      }
      case 'tesla': {
        const hit = new Set([target]);
        let prev = m;
        let cur = target;
        let dmg = stats.dmg;
        for (let i = 0; i < stats.chains && cur; i++) {
          const bp = this.bodyPoint(cur, new THREE.Vector3());
          this.fx.bolt(prev, bp, { color: i === 0 ? '#e6efff' : '#9ab8ff', width: 0.04, jitter: 0.13, life: 0.2 });
          this.fx.burst(bp, { color: '#cfe0ff', count: 5, speed: 2.2, life: 0.25, size: 0.08, gravity: 2 });
          this.damageEnemy(cur, dmg);
          dmg *= 0.85;
          prev = bp;
          // next link
          let next = null, nd = 2.0 * 2.0;
          for (const o of this.enemies) {
            if (!o.alive || hit.has(o) || (o.flying && !def.air)) continue;
            const dx = o.pos.x - bp.x, dz = o.pos.z - bp.z;
            const d2 = dx * dx + dz * dz;
            if (d2 < nd) { nd = d2; next = o; }
          }
          if (next) hit.add(next);
          cur = next;
        }
        this.audio.play('zap');
        break;
      }
      case 'ballista': {
        const dx = target.pos.x - t.pos.x, dz = target.pos.z - t.pos.z;
        const len = Math.hypot(dx, dz) || 1;
        const ux = dx / len, uz = dz / len;
        const maxD = stats.range + 0.6;
        const crit = Math.random() < stats.crit;
        const hits = [];
        for (const e of this.enemies) {
          if (!e.alive) continue;
          const ex = e.pos.x - t.pos.x, ez = e.pos.z - t.pos.z;
          const along = ex * ux + ez * uz;
          if (along < 0 || along > maxD) continue;
          const perp = Math.abs(ex * -uz + ez * ux);
          if (perp < 0.4) hits.push({ e, along });
        }
        hits.sort((a, b) => a.along - b.along);
        let mult = 1;
        for (const h of hits) {
          this.fx.burst(this.bodyPoint(h.e, this.tmpV), { color: '#d6ff8a', count: 7, speed: 3, life: 0.35, size: 0.09, gravity: 4 });
          this.damageEnemy(h.e, stats.dmg * mult * (crit ? 2.5 : 1), { pierce: true, crit, text: true });
          mult *= 0.75;
        }
        const endP = new THREE.Vector3(t.pos.x + ux * maxD, m.y, t.pos.z + uz * maxD);
        this.fx.bolt(m, endP, { color: '#d6ff8a', width: crit ? 0.07 : 0.045, jitter: 0, segs: 2, life: 0.25 });
        this.fx.burst(m, { color: '#d6ff8a', count: 8, speed: 3, life: 0.25, size: 0.08, gravity: 0 });
        this.audio.play('snipe');
        if (crit) this.fx.shake(0.04);
        break;
      }
    }
  }

  explodeBall(p) {
    const pos = p.end;
    this.fx.explosion(this.tmpV2.copy(pos).setY(0.2), p.splash);
    this.audio.play('boom');
    for (const e of this.enemies.slice()) {
      if (e.flying) continue;
      const d = Math.hypot(e.pos.x - pos.x, e.pos.z - pos.z);
      if (d > p.splash + 0.25) continue;
      const f = 1 - 0.45 * Math.min(1, d / p.splash);
      this.damageEnemy(e, p.dmg * f);
    }
  }

  explodeMeteor(p) {
    const pos = p.end;
    const R = 2.5;
    this.fx.explosion(this.tmpV2.copy(pos).setY(0.3), R * 1.3, '#ff8a2b');
    this.fx.ring(this.tmpV2.set(pos.x, 0, pos.z), { color: '#ffd37a', radius: R * 1.6, life: 0.8 });
    this.fx.burst(this.tmpV2.set(pos.x, 0.3, pos.z), { color: '#ffdf8a', count: 60, speed: 8, life: 1.0, size: 0.16, gravity: 10 });
    this.fx.shake(0.55);
    this.audio.play('boom');
    this.audio.play('cannon');
    const dmg = 220 + 35 * Math.max(1, this.waveNo);
    for (const e of this.enemies.slice()) {
      const d = Math.hypot(e.pos.x - pos.x, e.pos.z - pos.z);
      if (d > R) continue;
      this.damageEnemy(e, dmg * (1 - 0.3 * (d / R)), { pierce: true, text: true });
    }
  }

  // ---------- simulation ----------
  step(dt) {
    this.time += dt;

    while (this.spawnQueue.length && this.spawnQueue[0].t <= this.time) {
      const s = this.spawnQueue.shift();
      this.spawnEnemy(s.type, s.wave);
    }

    // enemies
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      if (!e.alive) continue;
      if (e.slowT > 0) e.slowT -= dt;
      const slow = e.slowT > 0 ? e.slowF : 0;
      const sp = e.speed * (1 - slow);
      e.dist += sp * dt;
      if (e.dist >= e.path.length) { this.leakEnemy(e); continue; }
      const p = e.path.at(e.dist, this.tmpP);
      e.pos.set(
        p.x + -p.dz * e.lateral,
        e.flying ? 1.45 + Math.sin(this.time * 2 + e.id) * 0.1 : -0.05,
        p.z + p.dx * e.lateral,
      );
      e.vx = p.dx * sp;
      e.vz = p.dz * sp;
      e.yaw = lerpAngle(e.yaw, Math.atan2(p.dx, p.dz), 1 - Math.exp(-dt * 9));
      e.phase += dt * sp * 5.5;
      e.pop = Math.max(0, e.pop - dt * 6);
      e.group.position.copy(e.pos);
      e.group.rotation.y = e.yaw;
      e.group.scale.setScalar(1 + e.pop * 0.1);
      e.shell.visible = e.slowT > 0;
      animateEnemy(e, e.phase, this.time);
      if (e.def.heals) {
        e.healT -= dt;
        if (e.healT <= 0) {
          e.healT = 0.5;
          let healed = false;
          for (const o of this.enemies) {
            if (o === e || o.def.boss || o.hp >= o.maxHp) continue;
            if (Math.hypot(o.pos.x - e.pos.x, o.pos.z - e.pos.z) > 1.7) continue;
            o.hp = Math.min(o.maxHp, o.hp + o.maxHp * 0.05);
            healed = true;
            this.fx.burst(this.bodyPoint(o, this.tmpV), { color: '#7dffb8', count: 3, speed: 1.2, life: 0.5, size: 0.07, gravity: -1 });
          }
          if (healed) this.fx.ring(this.tmpV.set(e.pos.x, 0, e.pos.z), { color: '#7dffb8', radius: 1.7, life: 0.45, opacity: 0.5 });
        }
      }
    }

    // towers
    for (const t of this.towers) {
      const def = TOWERS[t.type];
      const stats = def.levels[t.level - 1];
      if (t.build < 1) {
        t.build = Math.min(1, t.build + dt * 3.2);
        const k = t.build;
        const s = 1 - Math.pow(1 - k, 3);
        t.group.scale.set(1, Math.max(0.01, s * (1 + Math.sin(k * Math.PI) * 0.12)), 1);
      }
      t.cd -= dt;
      if (t.fx.spin) t.fx.spin.rotation.y += dt * (t.type === 'frost' ? 1.3 : 2.4);
      if (t.fx.gem) {
        const g = t.fx.gem;
        g.obj.rotation.y += dt * 2;
        if (!t.fx.gemLocal) g.obj.position.y = g.base + Math.sin(this.time * 2.2 + t.id) * 0.05;
      }
      if (t.fx.orb) t.fx.orb.scale.setScalar(1 + Math.sin(this.time * 9 + t.id) * 0.1);
      if (t.recoil > 0) {
        t.recoil = Math.max(0, t.recoil - dt * 6);
        if (AIMERS.has(t.type)) {
          const k = t.recoil * (t.type === 'cannon' ? 0.14 : 0.07);
          t.head.position.set(t.headBase.x - Math.sin(t.yaw) * k, t.headBase.y, t.headBase.z - Math.cos(t.yaw) * k);
        }
      }
      if (t.build < 0.9) continue;
      const target = this.findTarget(t, stats, def);
      let ready = true;
      if (target && AIMERS.has(t.type)) {
        const want = Math.atan2(target.pos.x - t.pos.x, target.pos.z - t.pos.z);
        t.yaw = lerpAngle(t.yaw, want, 1 - Math.exp(-dt * 16));
        t.head.rotation.y = t.yaw;
        ready = angDiff(t.yaw, want) < 0.3;
      }
      if (target && ready && t.cd <= 0) {
        this.fireTower(t, target, stats);
        t.cd = 1 / stats.rate;
      }
    }

    // projectiles
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      let done = false;
      if (p.kind === 'arrow') {
        if (p.target.alive) this.bodyPoint(p.target, p.last);
        const dir = this.tmpV.copy(p.last).sub(p.mesh.position);
        const dist = dir.length();
        const stepLen = p.speed * dt;
        if (dist <= stepLen + 0.12) {
          if (p.target.alive) {
            this.fx.burst(p.last, { color: '#ffe9a8', count: 4, speed: 2, life: 0.2, size: 0.07, gravity: 4 });
            this.damageEnemy(p.target, p.dmg);
            this.audio.play('hit');
          }
          done = true;
        } else {
          dir.multiplyScalar(1 / dist);
          p.mesh.position.addScaledVector(dir, stepLen);
          p.mesh.lookAt(p.mesh.position.x + dir.x, p.mesh.position.y + dir.y, p.mesh.position.z + dir.z);
        }
      } else if (p.kind === 'ball') {
        p.u += dt / p.T;
        const u = Math.min(1, p.u);
        p.mesh.position.lerpVectors(p.start, p.end, u);
        p.mesh.position.y += 4 * p.arc * u * (1 - u);
        if (Math.random() < 0.6) this.fx.burst(p.mesh.position, { color: '#8a8580', count: 1, speed: 0.3, life: 0.4, size: 0.1, gravity: -0.5, up: 0 });
        if (p.u >= 1) { this.explodeBall(p); done = true; }
      } else if (p.kind === 'meteor') {
        p.u += dt / p.T;
        const u = Math.min(1, p.u);
        p.mesh.position.lerpVectors(p.start, p.end, u * u);
        p.mesh.rotation.x += dt * 4;
        p.mesh.rotation.y += dt * 3;
        this.fx.burst(p.mesh.position, { color: '#ff9a3a', count: 4, speed: 1.2, life: 0.5, size: 0.28, gravity: 0, up: 0 });
        this.fx.burst(p.mesh.position, { color: '#5a4a44', count: 2, speed: 0.6, life: 0.8, size: 0.3, gravity: -0.5, up: 0 });
        if (p.u >= 1) { this.explodeMeteor(p); done = true; }
      }
      if (done) {
        this.scene.remove(p.mesh);
        this.projectiles.splice(i, 1);
      }
    }

    // dying
    for (let i = this.dying.length - 1; i >= 0; i--) {
      const d = this.dying[i];
      d.t += dt;
      const k = d.t / 0.45;
      d.group.scale.setScalar(Math.max(0.001, 1 - k));
      d.group.rotation.y += dt * 8;
      d.group.position.y = d.y0 + (d.fall ? -k * 1.4 : k * 0.15);
      if (k >= 1) { this.scene.remove(d.group); this.dying.splice(i, 1); }
    }

    if (this.meteorCd > 0) this.meteorCd = Math.max(0, this.meteorCd - dt);

    // wave clear
    if (this.clearPending && this.enemies.length === 0 && this.spawnQueue.length === 0) {
      this.clearPending = false;
      const bonus = 20 + this.waveNo * 3;
      this.addGold(bonus);
      this.ui.toast(`Wave ${this.waveNo} cleared  +${bonus}`, 'gold', 2200);
      this.audio.play('coin');
      if (!this.endless && this.waveNo >= MAX_WAVES) { this.victory(); return; }
    }
    if (this.autoStart && !this.clearPending && this.enemies.length === 0 && this.spawnQueue.length === 0 && (this.endless || this.waveNo < MAX_WAVES)) {
      this.autoTimer += dt;
      if (this.autoTimer >= 5) this.startWave();
    }
  }

  // ---------- input ----------
  bindEvents() {
    const c = this.canvas;
    c.addEventListener('contextmenu', (e) => e.preventDefault());
    let down = null;
    c.addEventListener('pointerdown', (e) => {
      down = { x: e.clientX, y: e.clientY, b: e.button };
      this.setPointer(e);
    });
    c.addEventListener('pointermove', (e) => {
      this.setPointer(e);
      this.updateHover();
    });
    c.addEventListener('pointerleave', () => {
      this.hoverTile = null;
      this.updateHover();
    });
    c.addEventListener('pointerup', (e) => {
      if (!down) return;
      const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
      const b = down.b;
      down = null;
      if (moved > 6) return;
      this.setPointer(e);
      this.updateHover();
      if (b === 0) this.onClick();
      else if (b === 2) this.onRightClick();
    });
    window.addEventListener('resize', () => this.resize());
    window.addEventListener('keydown', (e) => this.onKey(e, true));
    window.addEventListener('keyup', (e) => this.onKey(e, false));
    window.addEventListener('blur', () => this.keys.clear());
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.state === 'playing' && !this.paused) this.togglePause();
    });
  }

  setPointer(e) {
    const r = this.canvas.getBoundingClientRect();
    this.mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.pointerValid = true;
  }

  updateHover() {
    this.hoverTile = null;
    if (this.pointerValid) {
      this.raycaster.setFromCamera(this.mouse, this.camera);
      const hit = this.raycaster.ray.intersectPlane(this.plane, this.hoverWorld);
      if (hit) {
        const [c, r] = worldToTile(this.hoverWorld.x, this.hoverWorld.z);
        if (c >= -2 && r >= -2 && c < GRID_W + 2 && r < GRID_H + 2) this.hoverTile = [c, r];
      }
    }
    this.refreshCursorVisuals();
  }

  refreshCursorVisuals() {
    const h = this.hoverTile;
    this.tileHi.visible = false;
    for (const g of Object.values(this.ghosts)) g.visible = false;
    let rangeShown = false;
    if (this.state !== 'playing') { this.rangeVis.visible = false; return; }

    if (this.meteorArmed && this.pointerValid) {
      this.showRange(this.hoverWorld.x, this.hoverWorld.z, 2.5, '#ff7a3a');
      this.canvas.style.cursor = 'crosshair';
      return;
    }
    this.canvas.style.cursor = this.buildType ? 'copy' : 'default';

    if (h && this.world.inGrid(h[0], h[1])) {
      const [c, r] = h;
      const w = tileToWorld(c, r);
      const existing = this.towerAt.get(this.tileKey(c, r));
      if (this.buildType) {
        const ok = this.canPlace(c, r);
        const def = TOWERS[this.buildType];
        const afford = this.gold >= def.cost;
        this.tileHi.position.set(w.x, 0.03, w.z);
        this.tileHi.visible = true;
        const col = ok && afford ? '#46ff8a' : ok ? '#ffcf4a' : '#ff4a4a';
        this.tileHiFill.color.set(col);
        this.tileHiEdge.color.set(col);
        if (ok) {
          const g = this.getGhost(this.buildType);
          g.position.set(w.x, 0, w.z);
          g.visible = true;
          this.tintGhost(g, afford);
        }
        this.showRange(w.x, w.z, def.levels[0].range, ok ? def.accent : '#ff4a4a');
        rangeShown = true;
      } else if (existing) {
        this.showRange(existing.pos.x, existing.pos.z, this.statsOf(existing).range, TOWERS[existing.type].accent);
        rangeShown = true;
        this.canvas.style.cursor = 'pointer';
      }
    }
    if (!rangeShown) {
      if (this.selected) {
        this.showRange(this.selected.pos.x, this.selected.pos.z, this.statsOf(this.selected).range, TOWERS[this.selected.type].accent);
      } else this.rangeVis.visible = false;
    }
  }

  onClick() {
    if (this.state !== 'playing') return;
    this.audio.init();
    if (this.meteorArmed) {
      if (this.pointerValid && this.hoverTile) this.castMeteor(this.hoverWorld.x, this.hoverWorld.z);
      return;
    }
    const h = this.hoverTile;
    if (!h) { if (!this.buildType) this.selectTower(null); return; }
    const t = this.towerAt.get(this.tileKey(h[0], h[1]));
    if (this.buildType && !t) {
      this.placeTower(this.buildType, h[0], h[1]);
      if (this.gold < TOWERS[this.buildType].cost) this.ui.refresh(true);
      this.refreshCursorVisuals();
    } else if (t) {
      this.selectTower(t);
      this.audio.play('click');
    } else {
      this.selectTower(null);
    }
  }

  onRightClick() {
    if (this.meteorArmed) { this.meteorArmed = false; this.ui.refresh(true); this.refreshCursorVisuals(); return; }
    if (this.buildType) this.setBuildType(null);
    else this.selectTower(null);
  }

  onKey(e, isDown) {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
    const k = e.key.toLowerCase();
    if (!isDown) { this.keys.delete(k); return; }
    this.keys.add(k);
    if (e.repeat) return;
    if (this.state === 'title') {
      if (k === 'enter' || k === ' ') { e.preventDefault(); this.start(); }
      return;
    }
    if (this.state !== 'playing') return;
    if (k >= '1' && k <= '5') {
      const type = Object.keys(TOWERS)[Number(k) - 1];
      this.setBuildType(type);
    } else if (k === ' ') { e.preventDefault(); this.startWave(); }
    else if (k === 'escape') {
      if (this.meteorArmed) { this.meteorArmed = false; this.ui.refresh(true); }
      else if (this.buildType) this.setBuildType(null);
      else this.selectTower(null);
      this.refreshCursorVisuals();
    } else if (k === 'p') this.togglePause();
    else if (k === 'f') this.cycleSpeed();
    else if (k === 'u') this.upgradeTower();
    else if (k === 'x' || k === 'delete' || k === 'backspace') this.sellTower();
    else if (k === 't') this.cycleTargetMode();
    else if (k === 'm') this.armMeteor();
    else if (k === 'n') this.toggleAuto();
  }

  togglePause() {
    if (this.state !== 'playing') return;
    this.paused = !this.paused;
    this.ui.refresh(true);
    this.ui.showPause(this.paused);
  }

  cycleSpeed() {
    this.speed = SPEEDS[(SPEEDS.indexOf(this.speed) + 1) % SPEEDS.length];
    this.audio.play('click');
    this.ui.refresh(true);
  }

  toggleAuto() {
    this.autoStart = !this.autoStart;
    this.autoTimer = 0;
    this.audio.play('click');
    this.ui.refresh(true);
  }

  toggleMute() {
    this.audio.init();
    this.audio.setMuted(!this.audio.muted);
    this.ui.refresh(true);
  }

  resize() {
    const w = window.innerWidth, h = window.innerHeight;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.composer.setSize(w, h);
    this.bloom.resolution.set(w, h);
  }

  // ---------- frame ----------
  frame(now) {
    requestAnimationFrame(this.frame);
    const dt = Math.min(0.1, (now - this.lastT) / 1000);
    this.lastT = now;
    this.realTime += dt;

    // camera keys
    const rot = (this.keys.has('q') ? 1 : 0) - (this.keys.has('e') ? 1 : 0);
    if (rot && this.state === 'playing') {
      const off = this.tmpV.copy(this.camera.position).sub(this.controls.target);
      off.applyAxisAngle(new THREE.Vector3(0, 1, 0), rot * dt * 1.6);
      this.camera.position.copy(this.controls.target).add(off);
    }
    const pz = (this.keys.has('s') || this.keys.has('arrowdown') ? 1 : 0) - (this.keys.has('w') || this.keys.has('arrowup') ? 1 : 0);
    const px = (this.keys.has('d') || this.keys.has('arrowright') ? 1 : 0) - (this.keys.has('a') || this.keys.has('arrowleft') ? 1 : 0);
    if ((px || pz) && this.state === 'playing') {
      const fwd = this.tmpV.copy(this.controls.target).sub(this.camera.position).setY(0).normalize();
      const right = this.tmpV2.set(-fwd.z, 0, fwd.x);
      const mv = new THREE.Vector3().addScaledVector(fwd, -pz * dt * 9).addScaledVector(right, px * dt * 9);
      this.controls.target.add(mv);
      this.camera.position.add(mv);
    }
    // clamp pan
    const t = this.controls.target;
    const cx = Math.max(-7, Math.min(7, t.x)), cz = Math.max(-5, Math.min(5, t.z));
    if (cx !== t.x || cz !== t.z) {
      const dx = cx - t.x, dz = cz - t.z;
      t.x = cx; t.z = cz;
      this.camera.position.x += dx; this.camera.position.z += dz;
    }

    const sdt = this.state === 'playing' && !this.paused ? dt * this.speed : 0;
    if (sdt > 0) {
      const n = Math.ceil(sdt / 0.04);
      for (let i = 0; i < n; i++) {
        this.step(sdt / n);
        if (this.state !== 'playing') break;
      }
    } else if (this.state === 'title' || this.state === 'over' || this.state === 'won') {
      // keep ambient scene alive: let leftover visuals settle
      this.fx.update(dt);
    }
    if (sdt > 0) this.fx.update(sdt);
    this.world.update(this.realTime, dt);

    // portal ambient sparks
    this.portalT += dt;
    if (this.portalT > 0.12) {
      this.portalT = 0;
      this.fx.burst(this.world.portalPos, { color: '#c28bff', count: 1, speed: 1.2, life: 0.8, size: 0.07, gravity: -0.3, spread: 1.2 });
    }

    // health bars & billboarding
    const q = this.camera.quaternion;
    for (const e of this.enemies) {
      const b = e.bar;
      if (!b) continue;
      const ratio = Math.max(0, e.hp / e.maxHp);
      b.group.visible = ratio < 0.999;
      if (b.group.visible) {
        b.group.position.set(e.pos.x, e.pos.y + e.height + 0.3, e.pos.z);
        b.group.quaternion.copy(q);
        b.fg.scale.x = b.w * ratio;
        b.fg.material = ratio > 0.55 ? this.barFg.good : ratio > 0.25 ? this.barFg.mid : this.barFg.low;
      }
    }

    // selection marker pulse
    if (this.selMarker.visible) {
      const s = 1 + Math.sin(this.realTime * 4) * 0.06;
      this.selMarker.scale.set(s, 1, s);
    }

    this.camera.position.sub(this.appliedShake);
    this.controls.update();
    this.appliedShake.copy(this.fx.shakeOff);
    this.camera.position.add(this.appliedShake);

    this.ui.tick(dt);
    this.composer.render();
  }
}
