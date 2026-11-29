import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import {
  HEX, MAX_WAVES, START_GOLD, START_LIVES, SELL_RATIO, REF_ROAD_LENGTH, REF_FLY_LENGTH,
  TOWERS, ENEMIES, hpScale, makeWave, ELEV_RANGE_BONUS,
} from './config.js';
import { vertexAngle } from './hex.js';
import { buildRoadPath, buildFlyPath, cellToWorld, worldToCell } from './path.js';
import { createWorld } from './world.js';
import { buildTower, buildEnemy, animateEnemy, renderThumbnails, geo, M, G, put } from './models.js';
import { FX } from './fx.js';
import { PostFX } from './post.js';
import { setTextureTime } from './textures.js';
import { Audio } from './audio.js';
import { UI } from './ui.js';

const TARGET_MODES = ['first', 'last', 'strong', 'close'];
const AIMERS = new Set(['archer', 'cannon', 'ballista']);
const METEOR_CD = 40;
const SPEEDS = [1, 2, 3];
const BASE_FOV = 42;
// the target sits south of the island centre so the map rides above the build bar
const HOME_POS = new THREE.Vector3(0, 17, 17.2);
const HOME_TARGET = new THREE.Vector3(0, 0, 2.2);
const COMBO_TIERS = [
  [5, 'ON FIRE'], [10, 'UNSTOPPABLE'], [20, 'RAMPAGE'], [35, 'GODLIKE'], [50, 'LEGENDARY'], [80, 'MYTHIC'],
];
const WHITE = new THREE.Color('#ffffff');
const ZAP_BLUE = new THREE.Color('#8fb4ff');
const CHAIN_HOP = 0.07;    // seconds between lightning jumps
const CHAIN_REACH = 2.0;   // max lightning jump distance (world units, a bit under two hexes)
const easeOutBack = (x) => { const c1 = 1.70158, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); };
const easeInOut = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);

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
    this.camera = new THREE.PerspectiveCamera(BASE_FOV, w / h, 0.1, 400);
    this.camera.position.copy(HOME_POS);
    this.controls = new OrbitControls(this.camera, this.canvas);
    const ct = this.controls;
    ct.target.copy(HOME_TARGET);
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
    this.post = new PostFX();
    this.composer.addPass(this.post.pass);
    this.composer.addPass(new OutputPass());
    this.bloomBase = 0.42;
    this.bloomKick = 0;
    this.fovKick = 0;
    this.slowT = 0; this.slowDur = 1; this.slowScale = 1; this.hitStopT = 0;
    this.timers = [];
    this.intro = null;

    this.world = createWorld(this.scene);
    this.fx = new FX(this.scene, this.camera, document.getElementById('floaters'));
    this.audio = new Audio();
    this.audio.spatial = (p) => {
      const v = this._sp || (this._sp = new THREE.Vector3());
      v.copy(p).project(this.camera);
      const d = p.distanceTo(this.controls.target);
      let gain = Math.max(0.5, Math.min(1.15, 1.3 - d * 0.035));
      if (Math.abs(v.x) > 1.05 || v.z > 1) gain *= 0.7;
      return { pan: Math.max(-1, Math.min(1, v.x)) * 0.85, gain };
    };
    this.beatPulse = 0;
    this.calmT = 0;
    this.groundPath = buildRoadPath();
    this.flyPath = buildFlyPath();

    this.initCursorVisuals();

    this.state = 'title';
    this.resetState();

    this.ui = new UI(this);
    this.ui.setThumbs(this.makeThumbs());
    this.warmShaders();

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
  // Compile the see-through (transparent) variants of every enemy material up front,
  // so the first electrocution doesn't hitch on shader compilation.
  warmShaders() {
    const group = new THREE.Group();
    this.warm = [];
    for (const type of Object.keys(ENEMIES)) {
      const m = buildEnemy(type);
      m.rig.traverse((o) => {
        if (!o.isMesh || o.userData.bone) return;
        o.material = o.material.clone();
        o.material.transparent = true;
        o.material.depthWrite = false;
        this.warm.push(o.material);
      });
      group.add(m.group);
    }
    this.scene.add(group);
    const prev = this.renderer.getRenderTarget();
    try {
      this.renderer.setRenderTarget(this.composer.renderTarget1);
      this.renderer.compile(this.scene, this.camera);
    } finally {
      this.renderer.setRenderTarget(prev);
      this.scene.remove(group);
    }
  }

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
    // hex highlight: translucent fill + a thick glowing rim
    this.tileHi = new THREE.Group();
    const fillMat = new THREE.MeshBasicMaterial({ color: '#46ff8a', transparent: true, opacity: 0.32, depthWrite: false, toneMapped: false });
    const edgeMat = new THREE.MeshBasicMaterial({ color: '#9affc0', transparent: true, opacity: 0.95, depthWrite: false, toneMapped: false });
    const fill = new THREE.Mesh(new THREE.CircleGeometry(HEX * 0.93, 6, Math.PI / 2).rotateX(-Math.PI / 2), fillMat);
    const edge = new THREE.Mesh(new THREE.RingGeometry(HEX * 0.86, HEX * 0.96, 6, 1, Math.PI / 2).rotateX(-Math.PI / 2), edgeMat);
    edge.position.y = 0.004;
    this.tileHi.add(fill, edge);
    this.tileHi.position.y = 0.03;
    this.tileHi.visible = false;
    this.tileHiFill = fillMat;
    this.tileHiEdge = edgeMat;
    s.add(this.tileHi);

    // faint hex outlines over every buildable cell while a tower is picked
    const buildCells = this.world.buildable();
    this.gridCells = buildCells;
    this.gridMat = new THREE.MeshBasicMaterial({ color: '#9affc0', transparent: true, opacity: 0, depthWrite: false, toneMapped: false });
    this.buildGrid = new THREE.InstancedMesh(new THREE.RingGeometry(HEX * 0.9, HEX * 0.95, 6, 1, Math.PI / 2).rotateX(-Math.PI / 2), this.gridMat, Math.max(1, buildCells.length));
    this.buildGrid.frustumCulled = false;
    this.buildGrid.visible = false;
    this.buildGrid.renderOrder = 2;
    s.add(this.buildGrid);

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

    // selection marker: a steady hex rim with a slowly turning hex inside it
    this.selMarker = new THREE.Group();
    const selMat = new THREE.MeshBasicMaterial({ color: '#ffe27a', transparent: true, opacity: 0.95, toneMapped: false, depthWrite: false });
    this.selSpin = new THREE.Mesh(new THREE.RingGeometry(HEX * 0.7, HEX * 0.77, 6, 1, Math.PI / 2).rotateX(-Math.PI / 2), selMat);
    this.selMarker.add(new THREE.Mesh(new THREE.RingGeometry(HEX * 0.88, HEX * 0.97, 6, 1, Math.PI / 2).rotateX(-Math.PI / 2), selMat), this.selSpin);
    this.selMarker.visible = false;
    this.selMarker.position.y = 0.04;
    s.add(this.selMarker);

    // meteor glow light + click ripple helpers
    this.meteorLight = new THREE.PointLight('#ff8a3a', 0, 22, 2);
    s.add(this.meteorLight);
    this.markerGeo = new THREE.RingGeometry(0.9, 1, 56).rotateX(-Math.PI / 2);
    this.fires = [];

    // health bars
    this.barChip = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.9, depthTest: false, depthWrite: false, toneMapped: false });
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
    if (this.fires) this.fires.length = 0;
    this.fx.clear();
    this.timers = [];
    this.fireworks = 0;
    this.combo = 0;
    this.comboT = 0;
    this.bestCombo = 0;
    this.numBudget = 6;
    this.heartT = 0;
    this.slowT = 0; this.hitStopT = 0;
    if (this.post) { this.post.danger = 0; this.post.setMood([1, 1, 1], 1.08); this.post.damage = 0; }
    if (this.meteorLight) this.meteorLight.intensity = 0;
    this.audio?.setIntensity?.(0);
    this.world?.setProgress(0);
    this.world?.setOverride(null);
    this.cine = null;
    document.body.classList.remove('cine');
    if (this.controls) this.controls.enabled = true;
    this.towers = [];
    this.enemies = [];
    this.projectiles = [];
    this.chains = [];
    this.dying = [];
    this.spawnQueue = [];
    this.towerAt = new Map();
    this.updateBuildGrid?.();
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
    this.audio.setMusic('build', true);
    this.state = 'playing';
    this.controls.autoRotate = false;
    this.ui.showHud(true);
    this.ui.hideOverlays();
    this.ui.refresh(true);
    this.ui.snapGold();
    this.startIntro();
    this.audio.play('whoosh');
    this.post.flash('#ffffff', 0.9, 1.6);
    this.ui.toast('Pick a tower below, then click a green hex to build.', 'hint', 5200);
    setTimeout(() => {
      if (this.state === 'playing' && this.waveNo === 0) this.ui.toast('Press SPACE (or the button) to send the first wave.', 'hint', 5200);
    }, 6000);
  }

  startIntro() {
    const from = new THREE.Spherical().setFromVector3(this.camera.position.clone().sub(this.controls.target));
    const to = new THREE.Spherical().setFromVector3(HOME_POS.clone().sub(HOME_TARGET));
    from.radius = Math.max(from.radius, 24);
    from.phi = Math.max(0.5, from.phi - 0.4);
    let dTheta = to.theta - from.theta;
    while (dTheta > Math.PI) dTheta -= Math.PI * 2;
    while (dTheta < -Math.PI) dTheta += Math.PI * 2;
    this.intro = { t: 0, dur: 2.4, from, to, dTheta, fromTarget: this.controls.target.clone() };
    this.controls.enabled = false;
    this.fovKick = -14; // starts wide, settles to normal
  }

  toTitle() {
    this.state = 'title';
    this.resetState();
    this.audio.setMusic('title', true);
    this.controls.autoRotate = true;
    this.ui.showHud(false);
    this.ui.showTitle();
    this.setBuildType(null);
  }

  continueEndless() {
    this.endless = true;
    this.state = 'playing';
    this.controls.autoRotate = false;
    this.fireworks = 0;
    this.post.setMood([1, 1, 1], 1.08);
    this.ui.showHud(true);
    this.ui.hideOverlays();
    this.ui.refresh(true);
  }

  gameOver() {
    if (this.state !== 'playing') return;
    this.state = 'over';
    this.world.setOverride('ember');
    this.audio.setMusic('lose', true);
    this.audio.play('lose');
    this.audio.setIntensity(0);
    this.post.danger = 0;
    this.setBuildType(null);
    this.selectTower(null);
    this.ui.showHud(false);
    // the keep goes down in a chain of explosions, then the end card
    this.slowmo(0.35, 2.6);
    this.post.flash('#ff5a3a', 0.8, 1.4);
    this.post.kick({ aberr: 0.02, blur: 0.12 });
    this.post.setMood([1.08, 0.82, 0.78], 0.45);
    this.fx.shake(0.9);
    const kp = this.world.keepPos;
    for (let i = 0; i < 9; i++) {
      this.later(i * 0.22, () => {
        const q = this.tmpV2.set(kp.x + (Math.random() - 0.5) * 2.2, 0.4 + Math.random() * 1.8, kp.z + (Math.random() - 0.5) * 2.2);
        this.fx.explosion(q, 0.9 + Math.random() * 1.1, i % 2 ? '#ff8a3d' : '#ff5a4a', { scorch: i < 3 });
        this.fx.gib(q, { color: '#b8b09e', count: 8, speed: 5, size: 0.16, life: 1.8 });
        this.audio.play('boom', { pos: q, size: 0.9 });
        this.fx.shake(0.4);
      });
    }
    this.later(1.2, () => { this.world.flashKeep(); this.controls.autoRotate = true; });
    this.later(2.1, () => this.ui.showEnd('lose', { wave: this.waveNo, kills: this.kills, best: this.bestCombo }));
  }

  victory() {
    if (this.state !== 'playing') return;
    this.state = 'won';
    this.world.setOverride('dawn');
    this.audio.setMusic('win', true);
    this.audio.play('win');
    this.audio.setIntensity(0.2);
    this.setBuildType(null);
    this.controls.autoRotate = true;
    this.fireworks = 14;
    this.post.flash('#ffe9a0', 0.7, 1.8);
    this.post.setMood([1.05, 1.02, 0.96], 1.25);
    this.slowmo(0.4, 1.4);
    this.ui.showHud(false);
    this.later(1.4, () => this.ui.showEnd('win', { wave: this.waveNo, kills: this.kills, lives: this.lives, best: this.bestCombo }));
  }

  // ---------- juice helpers ----------
  later(sec, fn) { this.timers.push({ t: sec, fn }); }

  hitStop(sec) { this.hitStopT = Math.max(this.hitStopT, sec); }

  slowmo(scale, dur) {
    this.slowScale = scale;
    this.slowT = this.slowDur = dur;
    this.audio.slowFx(dur * 0.8);
  }

  punch({ fov = 0, bloom = 0, aberr = 0, blur = 0, shake = 0 } = {}) {
    this.fovKick = Math.max(this.fovKick, fov);
    this.bloomKick = Math.max(this.bloomKick, bloom);
    if (aberr || blur) this.post.kick({ aberr, blur });
    if (shake) this.fx.shake(shake);
  }

  // world position -> overlay pixel coords
  toScreen(v, out = {}) {
    this.tmpV.copy(v).project(this.camera);
    out.x = (this.tmpV.x * 0.5 + 0.5) * window.innerWidth;
    out.y = (-this.tmpV.y * 0.5 + 0.5) * window.innerHeight;
    out.z = this.tmpV.z;
    return out;
  }

  registerKill(e) {
    this.combo++;
    this.comboT = 2.2;
    if (this.combo > this.bestCombo) this.bestCombo = this.combo;
    this.ui.setCombo(this.combo);
    const tier = COMBO_TIERS.findIndex((t) => t[0] === this.combo);
    if (tier >= 0) {
      this.ui.banner(COMBO_TIERS[tier][1], `${this.combo} kills in a row`, 'streak');
      this.audio.play('streak', { tier });
      this.fx.shake(0.12 + tier * 0.05);
      this.post.flash('#ffd24a', 0.12 + tier * 0.03, 5);
      this.post.kick({ aberr: 0.004 });
    }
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
      this.ui.flyCoins(this.toScreen(this.world.portalPos), 6);
    }
    const events = makeWave(this.waveNo);
    for (const ev of events) this.spawnQueue.push({ t: this.time + 0.6 + ev.t, type: ev.type, wave: this.waveNo });
    this.spawnQueue.sort((a, b) => a.t - b.t);
    this.clearPending = true;
    this.autoTimer = 0;
    const boss = events.some((e) => e.type === 'boss');
    const pp = this.world.portalPos;
    this.world.surge(boss ? 1.6 : 1);
    this.world.setProgress((this.waveNo - 1) / (MAX_WAVES - 1));
    this.world.setOverride(boss ? 'crimson' : null, 0.7);
    this.fx.ring(this.tmpV.set(pp.x, 0, pp.z), { color: '#c28bff', radius: boss ? 4.5 : 3, life: 0.8 });
    this.fx.pillar(this.tmpV.set(pp.x, 0, pp.z), { color: '#c28bff', radius: 0.9, height: 9, life: 0.9, opacity: 0.55 });
    this.fx.glow(this.tmpV.set(pp.x, 1, pp.z), { color: '#e6c8ff', color2: '#7a3cd6', count: 30, speed: 4, life: 1.0, size: 0.5, size2: 0, gravity: -0.5 });
    this.fx.flashLight(this.tmpV.set(pp.x + 0.5, 1.4, pp.z), '#b070ff', 90, 0.9, 14);
    this.audio.setMusic(boss ? 'boss' : 'battle' + (this.waveNo < 10 ? 0 : this.waveNo < 20 ? 1 : 2), true);
    this.audio.portalLevel(1);
    if (boss) {
      this.audio.play('boss');
      this.startCinematic();
      this.ui.banner(`WAVE ${this.waveNo}`, 'THE COLOSSUS AWAKENS', 'boss');
      this.fx.shake(0.55);
      this.post.flash('#ff2a3a', 0.35, 1.6);
      this.post.kick({ aberr: 0.012, blur: 0.04 });
      this.post.setMood([1.1, 0.88, 0.9], 1.12);
      this.punch({ fov: 4, bloom: 0.5 });
    } else {
      this.audio.play('wave');
      this.ui.banner(`WAVE ${this.waveNo}`, this.waveNo === 1 ? 'Hold the line' : '', 'wave');
      this.fx.shake(0.12);
      const k = Math.min(1, this.waveNo / MAX_WAVES);
      this.post.setMood([1 + 0.05 * k, 1 - 0.015 * k, 1 - 0.07 * k], 1.08 + 0.12 * k);
    }
    this.audio.play('whoosh');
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
      armor: def.armor, speed: def.speed * (1 + Math.min(0.25, wave * 0.005)) * Math.max(0.7, path.length / (flying ? REF_FLY_LENGTH : REF_ROAD_LENGTH)),
      reward: Math.round(def.reward * (1 + 0.03 * wave)),
      leak: def.leak, flying, path, dist: 0, slowT: 0, slowF: 0,
      pos: new THREE.Vector3(), vx: 0, vz: 0, yaw: Math.PI / 2, phase: Math.random() * 6,
      lateral: flying || def.boss ? 0 : (Math.random() - 0.5) * 0.3,
      pop: 0, healT: Math.random() * 0.5, group: model.group, shell: model.shell, height: model.height,
      anim: { ...model, rig: model.rig }, bar: null,
      spawnT: 0, flash: 0, lastStep: -1, iceT: 0, chip: 1, mats: [],
      zapT: 0, zapOn: false, zapFlick: 0, zapPose: new Array(12).fill(0),
    };
    // per-enemy materials so a hit can flash white without touching the shared cache
    model.rig.traverse((o) => {
      if (!o.isMesh || o.userData.bone) return;
      o.material = o.material.clone();
      e.mats.push({ m: o.material, ec: o.material.emissive.clone(), ei: o.material.emissiveIntensity });
    });
    const bar = new THREE.Group();
    const bw = 0.5 + def.hpBar * 0.13;
    const bg = new THREE.Mesh(this.barGeo, this.barBg);
    bg.scale.set(bw + 0.04, 0.1, 1);
    bg.position.x = -bw / 2 - 0.02;
    bg.renderOrder = 20;
    const chip = new THREE.Mesh(this.barGeo, this.barChip);
    chip.scale.set(bw, 0.065, 1);
    chip.position.set(-bw / 2, 0, 0.0005);
    chip.renderOrder = 20.5;
    const fg = new THREE.Mesh(this.barGeo, this.barFg.good);
    fg.scale.set(bw, 0.065, 1);
    fg.position.set(-bw / 2, 0, 0.001);
    fg.renderOrder = 21;
    bar.add(bg, chip, fg);
    bar.visible = false;
    this.scene.add(bar);
    e.bar = { group: bar, fg, chip, w: bw };
    e.path.at(0, this.tmpP);
    e.pos.set(this.tmpP.x, flying ? 1.45 : -0.05, this.tmpP.z);
    e.group.position.copy(e.pos);
    this.scene.add(e.group);
    this.enemies.push(e);
    e.group.scale.setScalar(0.01);
    // portal flash
    const sp = this.tmpV.set(this.tmpP.x, flying ? 1.4 : 0.8, this.tmpP.z);
    this.fx.burst(sp, { color: '#c28bff', count: 10, speed: 2.2, life: 0.5, size: 0.1, gravity: 0 });
    this.fx.glow(sp, { color: '#f0e0ff', color2: '#8a4cff', count: 4, speed: 1.2, life: 0.5, size: 0.7, size2: 0.1, drag: 3 });
    this.fx.ring(this.tmpV.set(this.tmpP.x, 0, this.tmpP.z), { color: '#c28bff', radius: def.boss ? 3 : 1, life: 0.45, opacity: 0.6 });
    this.audio.play('spawn', { pos: sp });
    if (def.boss) {
      this.fx.shake(0.3);
      this.audio.play('thud');
      this.punch({ bloom: 0.3 });
    }
    return e;
  }

  disposeMats(mats) {
    if (!mats) return;
    for (const r of mats) r.m.dispose();
  }

  removeEnemyVisual(e) {
    this.scene.remove(e.group);
    this.disposeMats(e.mats);
    if (e.bar) this.scene.remove(e.bar.group);
    e.bar = null;
  }

  setFlash(e, f, tint = WHITE) {
    for (const r of e.mats) {
      r.m.emissive.copy(r.ec).lerp(tint, f);
      r.m.emissiveIntensity = r.ei + f * 1.8;
    }
  }

  damageEnemy(e, amount, opts = {}) {
    if (!e.alive) return 0;
    const dmg = opts.pierce ? amount : Math.max(amount - e.armor, amount * 0.25);
    e.hp -= dmg;
    e.pop = 1;
    e.flash = 1;
    const above = this.tmpV.copy(e.pos).setY(e.pos.y + e.height + 0.25);
    if (opts.crit) {
      this.fx.text(above, Math.round(dmg) + '!', 'crit');
      this.audio.play('crit', { pos: e.pos });
      this.hitStop(0.045);
      this.fx.ring(this.bodyPoint(e, this.tmpV2).setY(0.1), { color: '#c8ff7a', radius: 1.1, life: 0.3 });
    } else if (opts.text || (this.numBudget >= 1 && dmg >= 6)) {
      if (!opts.text) this.numBudget -= 1;
      const big = dmg > 60 ? 'big' : dmg > 22 ? 'mid' : '';
      this.fx.text(above, Math.round(dmg), big + (opts.cls ? ' ' + opts.cls : ''));
    }
    // hit sparks
    const bp = this.bodyPoint(e, this.tmpV2);
    this.fx.glow(bp, { color: opts.color || '#fff0b8', color2: '#ff9a3a', count: opts.crit ? 8 : 3, speed: opts.crit ? 4.5 : 2.4, life: 0.28, size: 0.22, size2: 0, gravity: 4, drag: 2.5, alpha: 0.9 });
    if (e.hp <= 0) this.killEnemy(e, opts);
    return dmg;
  }

  killEnemy(e, opts = {}) {
    const zapped = e.zapT > 0;
    if (zapped) this.endZap(e);
    e.alive = false;
    this.kills++;
    this.addGold(e.reward);
    const boss = !!e.def.boss;
    const top = new THREE.Vector3(e.pos.x, e.pos.y + e.height * 0.6, e.pos.z);
    const col = e.def.color;
    const dir = opts.from ? new THREE.Vector3(e.pos.x - opts.from.x, 0, e.pos.z - opts.from.z).normalize() : null;
    // pop: chips + glow + chunky gibs + soul wisp
    this.fx.burst(top, { color: col, count: boss ? 60 : 14, speed: boss ? 6 : 3.2, life: 0.6, size: boss ? 0.2 : 0.12, gravity: 9 });
    this.fx.gib(top, { color: col, count: boss ? 36 : e.type === 'brute' ? 12 : 7, speed: boss ? 6 : 3.4, size: boss ? 0.24 : e.type === 'brute' ? 0.15 : 0.1, dir, life: boss ? 2.2 : 1.3 });
    this.fx.glow(top, { color: '#ffffff', color2: col, count: 1, speed: 0, life: 0.2, size: boss ? 3 : 1.2 + e.height * 0.6, size2: 0.2, alpha: 1 });
    this.fx.glow(top, { color: col, color2: '#ffffff', count: 2, speed: 0.6, life: 1.1, size: 0.34, size2: 0, gravity: -2.2, drag: 1, alpha: 0.9, up: 1 });
    this.fx.smoke(top, { color: '#8a8478', count: boss ? 8 : 3, speed: 1.0, life: 0.8, size: 0.25, size2: 0.9, alpha: 0.4 });
    const gp = this.tmpV.copy(e.pos).setY(e.pos.y + e.height + 0.35);
    this.fx.text(gp, '+' + e.reward, 'gold');
    this.ui.flyCoins(this.toScreen(top), Math.min(boss ? 14 : 4, 1 + Math.floor(e.reward / 6)));
    if (zapped || opts.zap) {
      // fried: the skeleton bursts out in a shower of bones
      this.fx.gib(top, { color: '#f1ecda', count: boss ? 16 : 8, speed: boss ? 5 : 3.6, size: boss ? 0.12 : 0.07, life: 1.2 });
      this.fx.glow(top, { color: '#ffffff', color2: '#7a9cff', count: 6, speed: 3, life: 0.35, size: 0.3, size2: 0, gravity: 1 });
    }
    if (!e.flying) this.fx.splat(this.tmpV2.set(e.pos.x, 0, e.pos.z), col, boss ? 2.2 : e.type === 'brute' ? 1.0 : 0.65);
    this.audio.play('die', { pos: e.pos, kind: e.type });
    this.audio.play('coin', { n: Math.min(7, this.combo), pos: e.pos, vol: 0.8 });
    if (e.type === 'brute') { this.hitStop(0.035); this.fx.shake(0.07); }
    this.registerKill(e);
    if (boss) {
      this.audio.play('thud');
      this.slowmo(0.22, 1.9);
      this.hitStop(0.12);
      this.punch({ fov: 6, bloom: 0.8, aberr: 0.016, blur: 0.06, shake: 0.5 });
      this.post.flash('#fff0c0', 0.6, 2.2);
      this.post.setMood([1, 1, 1], 1.08);
      this.world.setOverride(null);
    }
    const i = this.enemies.indexOf(e);
    if (i >= 0) this.enemies.splice(i, 1);
    if (e.bar) { this.scene.remove(e.bar.group); e.bar = null; }
    this.dying.push({ group: e.group, mats: e.mats, t: 0, dur: boss ? 1.0 : 0.16, boss, fall: e.flying, y0: e.group.position.y, x0: e.group.position.x, z0: e.group.position.z, top, mode: 'kill', height: e.height });
    this.setFlash(e, 1);
  }

  leakEnemy(e) {
    if (e.zapT > 0) this.endZap(e);
    e.alive = false;
    const i = this.enemies.indexOf(e);
    if (i >= 0) this.enemies.splice(i, 1);
    if (e.bar) { this.scene.remove(e.bar.group); e.bar = null; }
    this.dying.push({ group: e.group, mats: e.mats, t: 0, dur: 0.32, mode: 'suck', y0: e.group.position.y, x0: e.group.position.x, z0: e.group.position.z, height: e.height });
    this.lives -= e.leak;
    this.world.flashKeep();
    const kp = this.world.keepPos;
    this.fx.shake(0.55 + e.leak * 0.05);
    this.audio.play('leak');
    this.hitStop(0.07);
    this.slowmo(0.45, 0.45);
    this.punch({ fov: 3.5, aberr: 0.014, blur: 0.05, bloom: 0.25 });
    this.post.hurt(0.9 + e.leak * 0.1);
    this.post.flash('#ff2a2a', 0.28, 3.5);
    this.fx.burst(kp, { color: '#ff5a4a', count: 22, speed: 4, life: 0.7, size: 0.15, gravity: 6 });
    this.fx.gib(kp, { color: '#b8b09e', count: 7, speed: 3.4, size: 0.12, life: 1.4 });
    this.fx.smoke(kp, { color: '#6a5a55', count: 5, speed: 1.4, life: 1.0, size: 0.4, size2: 1.4, alpha: 0.5 });
    this.fx.ring(this.tmpV.set(kp.x, 0, kp.z), { color: '#ff5a4a', radius: 3, life: 0.6 });
    this.fx.flashLight(this.tmpV.set(kp.x, 1.2, kp.z), '#ff3a2a', 70, 0.5, 10);
    this.fx.text(this.tmpV.set(kp.x, 2.2, kp.z), '-' + e.leak, 'leak');
    this.ui.flashLives();
    this.shockAt(kp, 0.03);
    this.combo = 0; this.comboT = 0; this.ui.setCombo(0);
    if (this.lives <= 0) {
      this.lives = 0;
      this.gameOver();
    }
  }

  // Effective range: towers on high ground see further.
  rangeOf(t, stats = this.statsOf(t)) { return stats.range * (1 + ELEV_RANGE_BONUS * t.elev); }

  findTarget(t, stats, def) {
    const range = this.rangeOf(t, stats);
    const r2 = range * range;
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
  tileKey(q, r) { return q + ',' + r; }

  canPlace(q, r) {
    return this.world.canBuild(q, r) && !this.towerAt.has(this.tileKey(q, r));
  }

  // the build-mode overlay shows only the free hexes
  updateBuildGrid() {
    if (!this.buildGrid) return;
    const m = new THREE.Matrix4();
    this.gridCells.forEach((c, i) => {
      const free = !this.towerAt.has(this.tileKey(c.q, c.r));
      m.makeScale(free ? 1 : 0.0001, 1, free ? 1 : 0.0001).setPosition(c.x, c.top + 0.035, c.z);
      this.buildGrid.setMatrixAt(i, m);
    });
    this.buildGrid.count = this.gridCells.length;
    this.buildGrid.instanceMatrix.needsUpdate = true;
  }

  statsOf(t) { return TOWERS[t.type].levels[t.level - 1]; }

  placeTower(type, q, r) {
    const def = TOWERS[type];
    if (!this.canPlace(q, r)) { this.audio.play('deny'); return false; }
    if (this.gold < def.cost) {
      this.audio.play('deny');
      this.ui.toast('Not enough gold', 'warn', 1200);
      this.ui.pulseGold();
      return false;
    }
    this.gold -= def.cost;
    const w = cellToWorld(q, r);
    const elev = this.world.elevOf(q, r);
    const y = this.world.heightOf(q, r);
    const model = buildTower(type, 1);
    model.group.position.set(w.x, y + 7, w.z);
    this.scene.add(model.group);
    const t = {
      id: this.nextId++, type, level: 1, q, r, elev, pos: new THREE.Vector3(w.x, y, w.z),
      ...model, cd: 0.2 + Math.random() * 0.2, yaw: 0, mode: 'first', invested: def.cost,
      recoil: 0, headBase: model.head.position.clone(),
      landed: false, dropY: 7, dropV: 0, sq: 0, sqv: 0, armT: 0.15,
    };
    t.yaw = Math.random() * Math.PI * 2;
    model.head.rotation.y = t.yaw;
    this.towers.push(t);
    this.towerAt.set(this.tileKey(q, r), t);
    this.updateBuildGrid();
    // drop-in telegraph: a landing mark that tightens as the tower falls
    this.fx.disc(this.tmpV.set(w.x, 0, w.z), { color: def.accent, radius: 0.75, life: 0.32, opacity: 0.55, base: y });
    this.audio.play('whoosh');
    this.ui.refresh(true);
    return true;
  }

  towerLanded(t) {
    const def = TOWERS[t.type];
    t.landed = true;
    t.dropY = 0;
    t.dropV = 0;
    t.group.position.y = t.pos.y;
    t.sq = 0.5;
    t.sqv = 0;
    const p = this.tmpV.set(t.pos.x, t.pos.y + 0.1, t.pos.z);
    this.fx.burst(p, { color: '#b79b73', count: 16, speed: 2.8, life: 0.5, size: 0.12, gravity: 6 });
    this.fx.gib(p, { color: '#9a8a70', count: 5, speed: 2.6, size: 0.07, life: 0.9 });
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      this.fx.smoke({ x: t.pos.x + Math.cos(a) * 0.3, y: t.pos.y + 0.1, z: t.pos.z + Math.sin(a) * 0.3 }, { color: '#cdb98c', count: 1, speed: 1.0, life: 0.6, size: 0.2, size2: 0.65, alpha: 0.4, up: 0.1 });
    }
    this.fx.ring(this.tmpV.set(t.pos.x, t.pos.y + 0, t.pos.z), { base: t.pos.y, color: def.accent, radius: 1.5, life: 0.5 });
    this.fx.glow(this.tmpV.set(t.pos.x, t.pos.y + 0.9, t.pos.z), { color: '#ffffff', color2: def.accent, count: 8, speed: 2.2, life: 0.5, size: 0.3, size2: 0, gravity: 1 });
    this.fx.flashLight(this.tmpV.set(t.pos.x, t.pos.y + 1.2, t.pos.z), def.accent, 22, 0.3, 6);
    this.fx.shake(0.1);
    this.punch({ bloom: 0.12 });
    this.audio.play('place', { pos: t.pos });
    this.ui.refresh(true);
  }

  rebuildTowerModel(t) {
    this.scene.remove(t.group);
    const model = buildTower(t.type, t.level);
    model.group.position.copy(t.pos);
    this.scene.add(model.group);
    Object.assign(t, model);
    t.headBase = model.head.position.clone();
    t.head.rotation.y = t.yaw;
    t.sq = -0.7;
    t.sqv = 0;
    t.armT = 0.15;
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
    const p = this.tmpV.set(t.pos.x, t.pos.y + 0.9, t.pos.z);
    this.fx.burst(p, { color: '#ffe27a', count: 24, speed: 3.4, life: 0.7, size: 0.1, gravity: 2 });
    this.fx.glow(p, { color: '#ffffff', color2: '#ffd24a', count: 1, speed: 0, life: 0.25, size: 3.2, size2: 0.4 });
    for (let i = 0; i < 26; i++) {
      const a = (i / 26) * Math.PI * 4, h = (i / 26) * 2.4;
      this.fx.glow({ x: t.pos.x + Math.cos(a) * 0.55, y: t.pos.y + 0.1 + h * 0.4, z: t.pos.z + Math.sin(a) * 0.55 }, { color: '#fff3b0', color2: '#ffb020', speed: 0.6, life: 0.9, size: 0.26, size2: 0, gravity: -2, up: 1, drag: 1 });
    }
    this.fx.ring(this.tmpV.set(t.pos.x, t.pos.y + 0, t.pos.z), { base: t.pos.y, color: '#ffe27a', radius: 1.4, life: 0.5 });
    this.fx.ring(this.tmpV.set(t.pos.x, t.pos.y + 0, t.pos.z), { base: t.pos.y, color: TOWERS[t.type].accent, radius: 2.2, life: 0.7, opacity: 0.6 });
    this.fx.pillar(this.tmpV.set(t.pos.x, t.pos.y + 0, t.pos.z), { base: t.pos.y, color: '#ffe27a', radius: 0.55, height: 5, life: 0.6, opacity: 0.7 });
    this.fx.flashLight(this.tmpV.set(t.pos.x, t.pos.y + 1.4, t.pos.z), '#ffe27a', 45, 0.45, 8);
    this.fx.shake(0.08);
    this.punch({ bloom: 0.25, aberr: 0.003 });
    this.ui.flyStars(this.toScreen(this.tmpV.set(t.pos.x, t.pos.y + 1.4, t.pos.z)), t.level);
    this.audio.play('upgrade', { pos: t.pos });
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
    this.towerAt.delete(this.tileKey(t.q, t.r));
    this.updateBuildGrid();
    this.fx.text(this.tmpV.set(t.pos.x, t.pos.y + 1.2, t.pos.z), '+' + refund, 'gold');
    this.fx.burst(this.tmpV.set(t.pos.x, t.pos.y + 0.4, t.pos.z), { color: '#d8c8a0', count: 16, speed: 2.8, life: 0.5, size: 0.11, gravity: 6 });
    this.fx.gib(this.tmpV.set(t.pos.x, t.pos.y + 0.6, t.pos.z), { color: '#b0a28c', count: 10, speed: 3, size: 0.1, life: 1.1 });
    this.fx.smoke(this.tmpV.set(t.pos.x, t.pos.y + 0.5, t.pos.z), { color: '#bfae8c', count: 6, speed: 1.2, life: 0.7, size: 0.3, size2: 0.9, alpha: 0.45 });
    this.fx.ring(this.tmpV.set(t.pos.x, t.pos.y + 0, t.pos.z), { base: t.pos.y, color: '#f4c95d', radius: 1.3, life: 0.4 });
    this.ui.flyCoins(this.toScreen(this.tmpV.set(t.pos.x, t.pos.y + 0.8, t.pos.z)), 5);
    this.audio.play('sell', { pos: t.pos });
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
      this.selMarker.position.set(this.selected.pos.x, this.selected.pos.y + 0.04, this.selected.pos.z);
      this.selMarker.visible = true;
    } else this.selMarker.visible = false;
  }

  showRange(x, z, range, color, y = 0) {
    this.rangeVis.position.set(x, y + 0.05, z);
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
    this.meteorWasCooling = true;
    const R = 2.5;
    const end = new THREE.Vector3(x, 0, z);
    const start = end.clone().add(new THREE.Vector3(10, 30, -7));
    const mesh = new THREE.Group();
    const core = new THREE.Mesh(geo('ico', 0.55, 1), G('#ff8a2b', 3.2));
    const crust = new THREE.Mesh(geo('ico', 0.78, 0), M('#3a2a22', { roughness: 1 }));
    crust.scale.set(1, 0.85, 1.1);
    mesh.add(crust, core);
    mesh.position.copy(start);
    this.scene.add(mesh);
    // ground reticle: converging ring + fill + spinning ticks
    const mk = (g, o, blend = true) => new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: '#ff7a3a', transparent: true, opacity: 0, depthWrite: false, toneMapped: false, side: THREE.DoubleSide, blending: blend ? THREE.AdditiveBlending : THREE.NormalBlending, ...o }));
    const reticle = new THREE.Group();
    const outer = mk(this.markerGeo);
    const inner = mk(this.markerGeo, { color: '#ffd37a' });
    const fill = mk(this.fx.discGeo, { color: '#ff5a1a' });
    const ticks = new THREE.Group();
    for (let i = 0; i < 4; i++) {
      const tk = mk(new THREE.PlaneGeometry(0.1, 0.55).rotateX(-Math.PI / 2), { color: '#ffe0a0' });
      const a2 = (i / 4) * Math.PI * 2;
      tk.position.set(Math.cos(a2) * R * 1.12, 0, Math.sin(a2) * R * 1.12);
      tk.rotation.y = -a2;
      ticks.add(tk);
    }
    outer.scale.setScalar(R);
    fill.scale.setScalar(R);
    reticle.add(fill, outer, inner, ticks);
    reticle.position.set(x, 0.07, z);
    this.scene.add(reticle);
    this.projectiles.push({ kind: 'meteor', mesh, start, end, u: 0, T: 1.15, alive: true, reticle, parts: { outer, inner, fill, ticks }, R, prev: start.clone() });
    this.audio.play('meteor');
    this.punch({ bloom: 0.15 });
    this.ui.refresh(true);
  }

  // ---------- projectiles ----------
  fireTower(t, target, stats) {
    const def = TOWERS[t.type];
    t.group.updateMatrixWorld(true);
    const m = t.muzzle.getWorldPosition(new THREE.Vector3());
    t.recoil = 1;
    t.sqv += { cannon: 6, ballista: 4.5, archer: 1.1, tesla: 1.5, frost: 2 }[t.type] || 1;
    if (t.type !== 'frost') {
      this.fx.glow(m, { color: '#ffffff', color2: def.accent, count: 1, speed: 0, life: 0.1, size: t.type === 'archer' ? 0.5 : 1.0, size2: 0.1 });
    }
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
        this.audio.play('arrow', { pos: m });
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
        this.fx.smoke(m, { color: '#8a8580', count: 5, speed: 1.4, life: 0.9, size: 0.2, size2: 0.8, alpha: 0.5 });
        this.fx.flashLight(m, '#ff9a4a', 28, 0.18, 6);
        this.fx.glow(m, { color: '#fff0c0', color2: '#ff8a3d', count: 6, speed: 4, life: 0.25, size: 0.3, size2: 0, drag: 3 });
        this.fx.shake(0.025);
        const marker = new THREE.Mesh(this.markerGeo, new THREE.MeshBasicMaterial({ color: '#ff8a3d', transparent: true, opacity: 0.3, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending }));
        marker.position.set(ex, 0.05, ez);
        marker.scale.setScalar(stats.splash * 1.25);
        this.scene.add(marker);
        this.projectiles[this.projectiles.length - 1].marker = marker;
        this.audio.play('cannon', { pos: m });
        break;
      }
      case 'frost': {
        const range = this.rangeOf(t, stats);
        const p = this.tmpV.set(t.pos.x, 0, t.pos.z);
        this.fx.ring(p, { color: '#8fe6ff', radius: range, life: 0.55, opacity: 0.8, base: t.pos.y });
        this.fx.burst(this.tmpV.set(t.pos.x, t.pos.y + 1.2, t.pos.z), { color: '#bff3ff', count: 14, speed: 2.4, life: 0.5, size: 0.1, gravity: 1 });
        const r2 = range * range;
        let chilled = 0;
        for (const e of this.enemies.slice()) {
          const dx = e.pos.x - t.pos.x, dz = e.pos.z - t.pos.z;
          if (dx * dx + dz * dz > r2) continue;
          const s = e.def.boss ? stats.slow * 0.6 : stats.slow;
          if (e.slowT <= 0 || s >= e.slowF) e.slowF = s;
          e.slowT = stats.dur;
          if (chilled++ < 2) this.audio.play('chill', { pos: e.pos });
          this.fx.burst(this.bodyPoint(e, this.tmpV), { color: '#bff3ff', count: 4, speed: 1.4, life: 0.4, size: 0.08, gravity: 0 });
          this.fx.gib(this.bodyPoint(e, this.tmpV), { color: '#aeeaff', count: 2, speed: 1.6, size: 0.05, life: 0.7 });
          this.damageEnemy(e, stats.dmg, { color: '#bff3ff' });
        }
        // expanding frost ring of sparkles
        for (let i = 0; i < 34; i++) {
          const a = (i / 34) * Math.PI * 2;
          this.fx.glow(this.tmpV.set(t.pos.x, t.pos.y + 0.25, t.pos.z), { color: '#e6fbff', color2: '#4fc8ff', count: 1, speed: range * 3.4, life: 0.5, size: 0.24, size2: 0, drag: 3.4, dir: { x: Math.cos(a), y: 0.02, z: Math.sin(a) }, cone: 0.08 });
        }
        this.fx.disc(this.tmpV.set(t.pos.x, t.pos.y + 0, t.pos.z), { base: t.pos.y, color: '#7fe0ff', radius: range, life: 0.4, opacity: 0.28 });
        this.fx.flashLight(this.tmpV.set(t.pos.x, t.pos.y + 1.4, t.pos.z), '#6fd8ff', 22, 0.3, 7);
        this.audio.play('frost', { pos: t.pos });
        break;
      }
      case 'tesla': {
        // lightning jumps from enemy to enemy, one hop every CHAIN_HOP seconds (see updateChains)
        const c = { tower: t, air: def.air, hit: new Set([target]), nodes: [{ e: null, p: m.clone() }], left: stats.chains, dmg: stats.dmg, timer: 0, linkT: 0.1, quiet: 0 };
        this.chains.push(c);
        this.chainHit(c, target);
        this.audio.play('zap', { pos: m, chains: stats.chains });
        break;
      }
      case 'ballista': {
        const dx = target.pos.x - t.pos.x, dz = target.pos.z - t.pos.z;
        const len = Math.hypot(dx, dz) || 1;
        const ux = dx / len, uz = dz / len;
        const maxD = this.rangeOf(t, stats) + 0.6;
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
          this.fx.glow(this.bodyPoint(h.e, this.tmpV), { color: '#ffffff', color2: '#b6ff4a', count: 1, speed: 0, life: 0.2, size: crit ? 1.8 : 1.0, size2: 0.1 });
          this.damageEnemy(h.e, stats.dmg * mult * (crit ? 2.5 : 1), { pierce: true, crit, text: true, color: '#d6ff8a' });
          mult *= 0.75;
        }
        const endP = new THREE.Vector3(t.pos.x + ux * maxD, m.y, t.pos.z + uz * maxD);
        this.fx.bolt(m, endP, { color: '#d6ff8a', width: crit ? 0.085 : 0.055, jitter: 0, segs: 2, life: crit ? 0.35 : 0.26, glowWidth: 4 });
        // tracer sparks along the line
        for (let i = 0; i < 10; i++) {
          const f = Math.random() * maxD;
          this.fx.glow({ x: t.pos.x + ux * f, y: m.y, z: t.pos.z + uz * f }, { color: '#e8ffb8', count: 1, speed: 0.6, life: 0.35, size: 0.16, size2: 0, gravity: 0 });
        }
        this.fx.burst(m, { color: '#d6ff8a', count: 8, speed: 3, life: 0.25, size: 0.08, gravity: 0 });
        this.fx.smoke(m, { color: '#9a9a90', count: 3, speed: 0.8, life: 0.6, size: 0.15, size2: 0.5, alpha: 0.35 });
        this.fx.flashLight(m, '#d6ff8a', 30, 0.16, 7);
        this.fx.shake(crit ? 0.1 : 0.03);
        if (crit) this.punch({ aberr: 0.004, bloom: 0.15 });
        this.audio.play('snipe', { pos: m, crit });
        break;
      }
    }
  }

  // ---------- tesla chain lightning & electrocution ----------
  chainHit(c, e) {
    const bp = this.bodyPoint(e, new THREE.Vector3());
    const hop = c.nodes.length - 1;
    const prev = c.nodes[c.nodes.length - 1];
    const from = prev.e && prev.e.alive ? this.bodyPoint(prev.e, this.tmpV2) : prev.p;
    this.fx.bolt(from, bp, { color: hop === 0 ? '#e6efff' : '#9ab8ff', width: Math.max(0.03, 0.05 - hop * 0.004), jitter: 0.18, life: 0.2 });
    this.fx.burst(bp, { color: '#cfe0ff', count: 6, speed: 2.4, life: 0.28, size: 0.08, gravity: 2 });
    this.fx.glow(bp, { color: '#ffffff', color2: '#7a9cff', count: 1, speed: 0, life: 0.2, size: 1.0, size2: 0.2 });
    this.fx.flashLight(bp, '#9ab8ff', hop === 0 ? 26 : 14, 0.14, 5);
    if (hop === 0) this.fx.flashLight(from, '#9ab8ff', 26, 0.14, 6);
    if (hop > 0) this.fx.ring(this.tmpV2.set(bp.x, 0, bp.z), { color: '#9ab8ff', radius: 0.55, life: 0.25, opacity: 0.6 });
    c.nodes.push({ e, p: bp });
    c.left--;
    c.timer = CHAIN_HOP;
    c.quiet = 0;
    const dmg = c.dmg;
    c.dmg *= 0.85;
    this.electrocute(e);
    this.damageEnemy(e, dmg, { color: '#cfe0ff', zap: true });
  }

  updateChains(dt) {
    for (let i = this.chains.length - 1; i >= 0; i--) {
      const c = this.chains[i];
      if (c.left > 0) {
        c.timer -= dt;
        if (c.timer <= 0) {
          const last = c.nodes[c.nodes.length - 1];
          const lp = last.e && last.e.alive ? this.bodyPoint(last.e, this.tmpV) : last.p;
          let next = null, nd = CHAIN_REACH * CHAIN_REACH;
          for (const o of this.enemies) {
            if (!o.alive || c.hit.has(o) || (o.flying && !c.air)) continue;
            const dx = o.pos.x - lp.x, dz = o.pos.z - lp.z;
            const d2 = dx * dx + dz * dz;
            if (d2 < nd) { nd = d2; next = o; }
          }
          if (next) { c.hit.add(next); this.chainHit(c, next); } else c.left = 0;
        }
      } else c.quiet += dt;
      // the whole chain stays wired together with crawling arcs while its victims convulse
      c.linkT -= dt;
      if (c.linkT <= 0) {
        c.linkT = 0.09;
        for (const n of c.nodes) if (n.e && n.e.alive) this.bodyPoint(n.e, n.p);
        for (let k = 1; k < c.nodes.length; k++) {
          const a = c.nodes[k - 1], b = c.nodes[k];
          if (!(b.e && b.e.alive && b.e.zapT > 0)) continue;
          this.fx.bolt(a.p, b.p, { color: '#8fb0ff', width: 0.022, jitter: 0.1, segs: 4, life: 0.1, glowWidth: 2.6 });
        }
      }
      if (c.left <= 0 && c.quiet > 0.5) this.chains.splice(i, 1);
    }
  }

  // Shock an enemy: body turns see-through blue, the skeleton flickers inside, limbs convulse.
  electrocute(e, dur = 0.8) {
    if (!e.alive) return;
    if (e.zapT <= 0) {
      for (const r of e.mats) { r.m.transparent = true; r.m.depthWrite = false; r.m.needsUpdate = true; }
      e.zapFlick = 0;
      e.zapOn = true;
    }
    e.zapT = Math.max(e.zapT, e.def.boss ? dur * 0.6 : dur);
  }

  updateZap(e, dt) {
    e.zapT -= dt;
    if (e.zapT <= 0) { this.endZap(e); return; }
    const a = e.anim, P = e.zapPose;
    const amp = Math.min(1, e.zapT / 0.2) * (e.def.boss ? 0.4 : 1);
    e.zapFlick -= dt;
    if (e.zapFlick <= 0) {
      e.zapOn = !e.zapOn;
      e.zapFlick = e.zapOn ? 0.05 + Math.random() * 0.05 : 0.025 + Math.random() * 0.035;
      for (let i = 0; i < P.length; i++) P[i] = Math.random() * 2 - 1;
    }
    const xray = e.zapOn && e.zapT > 0.1;
    for (const b of a.skel) b.visible = xray;
    for (const r of e.mats) r.m.opacity = xray ? 0.14 : 1;
    this.setFlash(e, xray ? 0.5 : 0.3, ZAP_BLUE);
    // convulsions
    a.rig.position.x = P[0] * 0.045 * amp;
    a.rig.position.z = P[1] * 0.045 * amp;
    a.rig.rotation.y = P[2] * 0.4 * amp;
    a.rig.rotation.x = P[3] * 0.25 * amp;
    a.rig.rotation.z = P[4] * 0.22 * amp;
    e.group.position.y += Math.abs(P[5]) * 0.07 * amp;
    a.legs.forEach((l, i) => { l.rotation.x = P[(6 + i) % 12] * 1.1 * amp; });
    a.arms.forEach((m, i) => { m.rotation.x = (-1.3 + P[(8 + i) % 12] * 0.8) * amp; m.rotation.z = P[(10 + i) % 12] * 0.7 * amp; });
    if (a.wings) a.wings.forEach((w, i) => { w.rotation.z = P[(7 + i * 3) % 12] * 1.2 * amp; });
    if (a.head) a.head.rotation.x = P[9] * 0.6 * amp;
    // crackling arcs over the body
    if (Math.random() < dt * 22) {
      const h = Math.max(0.3, e.height), x = e.pos.x, y = e.flying ? e.pos.y : e.pos.y + 0.05, z = e.pos.z;
      const r = () => (Math.random() - 0.5) * 0.5;
      this.fx.bolt(this.tmpV.set(x + r(), y + Math.random() * h, z + r()), this.tmpV2.set(x + r(), y + Math.random() * h, z + r()), { color: '#9ab8ff', width: 0.014, jitter: 0.05, segs: 3, life: 0.07, glowWidth: 2.4 });
    }
    if (Math.random() < dt * 18) {
      this.fx.glow(this.bodyPoint(e, this.tmpV), { color: '#ffffff', color2: '#6f9bff', count: 1, speed: 1.8, life: 0.3, size: 0.12, size2: 0, gravity: 3, spread: 0.3 });
    }
  }

  endZap(e) {
    const a = e.anim;
    e.zapT = 0;
    e.flash = 0;
    for (const r of e.mats) { r.m.opacity = 1; r.m.transparent = false; r.m.depthWrite = true; r.m.needsUpdate = true; }
    for (const b of a.skel) b.visible = false;
    a.rig.position.x = 0; a.rig.position.z = 0;
    a.rig.rotation.set(0, 0, 0);
    for (const m of a.arms) m.rotation.z = 0;
    if (a.head) a.head.rotation.x = 0;
    this.setFlash(e, 0);
  }

  explodeBall(p) {
    const pos = p.end;
    this.fx.explosion(this.tmpV2.copy(pos).setY(0.2), p.splash);
    this.fx.gib(this.tmpV2.set(pos.x, 0.2, pos.z), { color: '#8a7a60', count: 4 + Math.round(p.splash * 3), speed: 3.5, size: 0.08, life: 1.0 });
    this.audio.play('boom', { pos: pos, size: p.splash / 1.3 });
    let any = 0;
    for (const e of this.enemies.slice()) {
      if (e.flying) continue;
      const d = Math.hypot(e.pos.x - pos.x, e.pos.z - pos.z);
      if (d > p.splash + 0.25) continue;
      const f = 1 - 0.45 * Math.min(1, d / p.splash);
      this.damageEnemy(e, p.dmg * f, { from: pos, text: true, color: '#ffb347' });
      any++;
    }
    if (any >= 3) this.hitStop(0.04);
    if (p.splash >= 1.3) this.shockAt(pos, 0.012 + p.splash * 0.006);
  }

  explodeMeteor(p) {
    const pos = p.end;
    const R = p.R;
    const ground = this.tmpV2.set(pos.x, 0.3, pos.z);
    this.fx.explosion(ground, R * 1.3, '#ff8a2b');
    this.fx.explosion(this.tmpV.set(pos.x + 0.6, 0.3, pos.z - 0.4), R * 0.7, '#ffcf6a', { scorch: false, light: false });
    this.fx.ring(this.tmpV2.set(pos.x, 0, pos.z), { color: '#ffd37a', radius: R * 1.6, life: 0.8 });
    this.fx.ring(this.tmpV2.set(pos.x, 0, pos.z), { color: '#ff7a3a', radius: R * 2.6, life: 1.0, opacity: 0.6 });
    this.fx.ring(this.tmpV2.set(pos.x, 0, pos.z), { color: '#ffffff', radius: R * 3.6, life: 0.7, opacity: 0.35 });
    this.fx.dome(this.tmpV2.set(pos.x, 0, pos.z), { color: '#ffb36a', radius: R * 2.2, life: 0.7 });
    this.fx.pillar(this.tmpV2.set(pos.x, 0, pos.z), { color: '#ffb060', radius: R * 0.55, height: 9, life: 0.8, opacity: 0.8 });
    this.fx.burst(this.tmpV2.set(pos.x, 0.3, pos.z), { color: '#ffdf8a', count: 60, speed: 8, life: 1.0, size: 0.16, gravity: 10 });
    this.fx.glow(this.tmpV2.set(pos.x, 0.5, pos.z), { color: '#fff4d0', color2: '#ff5a1a', count: 60, speed: 9, life: 1.2, size: 0.5, size2: 0, gravity: 6, drag: 1.4, up: 0.8 });
    this.fx.gib(this.tmpV2.set(pos.x, 0.4, pos.z), { color: '#6b5a4c', count: 26, speed: 7, size: 0.2, life: 2.0 });
    this.fx.scorch(this.tmpV2.set(pos.x, 0, pos.z), R * 1.25, 22);
    this.fx.flashLight(this.tmpV2.set(pos.x, 2.5, pos.z), '#ffb36a', 260, 0.9, 22);
    this.fires.push({ x: pos.x, z: pos.z, t: 0, life: 4.5, R });
    this.meteorLight.intensity = 0;
    this.hitStop(0.11);
    this.slowmo(0.28, 1.1);
    this.punch({ fov: 7, bloom: 1.0, aberr: 0.022, blur: 0.09, shake: 1 });
    this.post.flash('#fff1cc', 0.85, 2.4);
    this.audio.play('impact');
    this.audio.play('boom', { pos, size: 2.2 });
    this.shockAt(pos, 0.05);
    const dmg = 220 + 35 * Math.max(1, this.waveNo);
    for (const e of this.enemies.slice()) {
      const d = Math.hypot(e.pos.x - pos.x, e.pos.z - pos.z);
      if (d > R) continue;
      this.damageEnemy(e, dmg * (1 - 0.3 * (d / R)), { pierce: true, text: true, from: pos, color: '#ffcf7a', cls: 'big' });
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
      if (e.spawnT < 0.45) e.spawnT += dt;
      const spawnS = e.spawnT >= 0.45 ? 1 : Math.max(0.01, easeOutBack(e.spawnT / 0.45));
      const squash = e.pop * 0.12;
      e.group.scale.set(spawnS * (1 + squash), spawnS * (1 - squash * 0.8), spawnS * (1 + squash));
      e.shell.visible = e.slowT > 0;
      if (e.zapT > 0) e.flash = 0;
      else if (e.flash > 0) {
        e.flash = Math.max(0, e.flash - dt * 7);
        this.setFlash(e, e.flash * e.flash);
      }
      if (e.slowT > 0 && Math.random() < dt * 9) {
        this.fx.glow(this.bodyPoint(e, this.tmpV), { color: '#e6fbff', color2: '#4fc8ff', count: 1, speed: 0.5, life: 0.6, size: 0.14, size2: 0, gravity: 0.6, spread: 0.35, alpha: 0.9 });
      }
      if (!e.flying) {
        const si = Math.floor(e.phase / Math.PI);
        if (si !== e.lastStep) {
          e.lastStep = si;
          const heavy = e.type === 'boss' ? 2 : e.type === 'brute' ? 1 : 0;
          if (heavy || Math.random() < 0.45) {
            this.fx.smoke(this.tmpV.set(e.pos.x, 0.04, e.pos.z), { color: '#cdb98c', count: heavy ? 3 : 1, speed: 0.5, life: 0.5, size: 0.08 + heavy * 0.1, size2: 0.3 + heavy * 0.35, alpha: 0.28, up: 0.15, spread: heavy ? 0.5 : 0.12 });
          }
          if (heavy === 2) { this.fx.shake(0.07); this.audio.play('step', { pos: e.pos }); this.fx.ring(this.tmpV.set(e.pos.x, 0, e.pos.z), { color: '#c9a56a', radius: 1.6, life: 0.4, opacity: 0.35 }); }
          else if (heavy === 1 && Math.random() < 0.5) this.fx.shake(0.012);
        }
      }
      animateEnemy(e, e.phase, this.time);
      if (e.zapT > 0) this.updateZap(e, dt);
      if (e.type === 'flyer' && Math.random() < dt * 16) this.fx.glow(this.bodyPoint(e, this.tmpV), { color: '#e0b0ff', color2: '#6a2ab8', speed: 0.2, life: 0.55, size: 0.16, size2: 0, alpha: 0.7, spread: 0.1 });
      else if (e.type === 'shaman' && Math.random() < dt * 10) this.fx.glow(this.bodyPoint(e, this.tmpV), { color: '#b8ffd8', color2: '#1fa87a', speed: 0.4, life: 0.8, size: 0.13, size2: 0, gravity: -0.8, alpha: 0.8, spread: 0.35 });
      else if (e.type === 'boss' && Math.random() < dt * 30) this.fx.glow(this.tmpV.set(e.pos.x + (Math.random() - 0.5) * 1.4, e.pos.y + Math.random() * e.height, e.pos.z + (Math.random() - 0.5) * 1.2), { color: '#ffd080', color2: '#ff4a10', speed: 0.5, life: 1.1, size: 0.22, size2: 0, gravity: -2.2, alpha: 0.9, up: 1 });
      else if (e.type === 'runner' && Math.random() < dt * 9) this.fx.smoke(this.tmpV.set(e.pos.x, 0.05, e.pos.z), { color: '#cdb98c', count: 1, speed: 0.3, life: 0.5, size: 0.12, size2: 0.4, alpha: 0.22, up: 0.1 });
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
          if (healed) this.audio.play('heal', { pos: e.pos });
          if (healed) this.fx.ring(this.tmpV.set(e.pos.x, 0, e.pos.z), { color: '#7dffb8', radius: 1.7, life: 0.45, opacity: 0.5 });
        }
      }
    }

    // towers
    for (const t of this.towers) {
      const def = TOWERS[t.type];
      const stats = def.levels[t.level - 1];
      if (!t.landed) {
        t.dropV -= 46 * dt;
        t.dropY += t.dropV * dt;
        t.group.position.y = t.pos.y + Math.max(0, t.dropY);
        t.group.scale.set(0.9, 1.15, 0.9);
        if (t.dropY <= 0) { t.group.scale.set(1, 1, 1); this.towerLanded(t); }
        continue;
      }
      if (t.sq !== 0 || t.sqv !== 0) {
        t.sqv += (-t.sq * 230 - t.sqv * 11) * dt;
        t.sq += t.sqv * dt;
        if (Math.abs(t.sq) < 0.003 && Math.abs(t.sqv) < 0.03) { t.sq = 0; t.sqv = 0; }
        t.group.scale.set(1 + t.sq * 0.3, 1 - t.sq * 0.45, 1 + t.sq * 0.3);
      }
      if (t.armT > 0) t.armT -= dt;
      // idle ambience per tower type
      if (t.type === 'tesla' && Math.random() < dt * 2.5) {
        const o = t.fx.orb ? t.fx.orb.getWorldPosition(this.tmpV) : this.tmpV.set(t.pos.x, t.pos.y + 1.2, t.pos.z);
        const a = Math.random() * 6.28;
        this.fx.bolt(o, this.tmpV2.set(o.x + Math.cos(a) * 0.45, o.y - 0.15 + Math.random() * 0.3, o.z + Math.sin(a) * 0.45), { color: '#9ab8ff', width: 0.02, jitter: 0.07, life: 0.1, segs: 4, glowWidth: 2.4 });
      } else if (t.type === 'frost' && Math.random() < dt * 5) {
        this.fx.glow(this.tmpV.set(t.pos.x + (Math.random() - 0.5) * 0.7, t.pos.y + 0.4 + Math.random() * 0.8, t.pos.z + (Math.random() - 0.5) * 0.7), { color: '#e6fbff', color2: '#4fc8ff', speed: 0.25, life: 1.0, size: 0.12, size2: 0, gravity: -0.3, alpha: 0.9 });
      }
      if (t.level >= 3 && Math.random() < dt * 2) {
        this.fx.glow(this.tmpV.set(t.pos.x + (Math.random() - 0.5) * 0.5, t.pos.y + 0.9 + Math.random() * 0.8, t.pos.z + (Math.random() - 0.5) * 0.5), { color: '#fff3b0', color2: def.accent, speed: 0.2, life: 0.9, size: 0.1, size2: 0, gravity: -0.4, alpha: 0.8 });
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
      if (t.armT > 0) continue;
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

    this.updateChains(dt);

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
            this.audio.play('hit', { pos: p.last, armor: p.target.armor });
          }
          done = true;
        } else {
          dir.multiplyScalar(1 / dist);
          p.mesh.position.addScaledVector(dir, stepLen);
          p.mesh.lookAt(p.mesh.position.x + dir.x, p.mesh.position.y + dir.y, p.mesh.position.z + dir.z);
          this.fx.glow(p.mesh.position, { color: '#fff0b8', color2: '#ffb030', count: 1, speed: 0.1, life: 0.22, size: 0.11, size2: 0, alpha: 0.8 });
        }
      } else if (p.kind === 'ball') {
        p.u += dt / p.T;
        const u = Math.min(1, p.u);
        p.mesh.position.lerpVectors(p.start, p.end, u);
        p.mesh.position.y += 4 * p.arc * u * (1 - u);
        if (Math.random() < 0.7) this.fx.smoke(p.mesh.position, { color: '#8a8580', count: 1, speed: 0.2, life: 0.55, size: 0.1, size2: 0.4, alpha: 0.4, up: 0 });
        this.fx.glow(p.mesh.position, { color: '#ffd98a', color2: '#ff6a1a', count: 1, speed: 0.2, life: 0.25, size: 0.2, size2: 0, alpha: 0.9 });
        if (p.marker) {
          const sc = p.splash * (1.25 - 0.25 * u);
          p.marker.scale.setScalar(sc);
          p.marker.material.opacity = 0.18 + 0.5 * u;
          p.marker.rotation.y += dt * 2;
        }
        if (p.u >= 1) { this.explodeBall(p); done = true; }
      } else if (p.kind === 'meteor') {
        p.u += dt / p.T;
        const u = Math.min(1, p.u);
        p.prev.copy(p.mesh.position);
        p.mesh.position.lerpVectors(p.start, p.end, u * u);
        p.mesh.rotation.x += dt * 4;
        p.mesh.rotation.y += dt * 3;
        // fire + smoke ribbon filled in along the travelled segment so there are no gaps
        for (let j = 0; j < 5; j++) {
          const q = this.tmpV.lerpVectors(p.prev, p.mesh.position, j / 5);
          this.fx.glow(q, { color: '#ffd98a', color2: '#ff4a10', count: 1, speed: 0.8, life: 0.55, size: 1.5, size2: 0.1, alpha: 0.85, spread: 0.25 });
          if (j % 2 === 0) this.fx.smoke(q, { color: '#4a403c', color2: '#2a2422', count: 1, speed: 0.4, life: 1.1, size: 0.5, size2: 1.8, alpha: 0.5, spread: 0.3 });
        }
        this.fx.burst(p.mesh.position, { color: '#ff9a3a', count: 3, speed: 1.6, life: 0.5, size: 0.2, gravity: 2, up: 0, glow: false });
        this.meteorLight.position.copy(p.mesh.position);
        this.meteorLight.intensity = 140 * u * u + 20;
        const pr = p.parts;
        pr.outer.material.opacity = 0.25 + 0.5 * u + Math.sin(this.realTime * 24) * 0.08;
        pr.fill.material.opacity = 0.05 + 0.3 * u * u;
        pr.inner.material.opacity = 0.2 + 0.7 * u;
        pr.inner.scale.setScalar(p.R * (1.9 - 1.6 * u));
        for (const tk of pr.ticks.children) tk.material.opacity = 0.35 + 0.5 * u;
        p.reticle.rotation.y += dt * (1.2 + u * 5);
        if (p.u >= 1) { this.explodeMeteor(p); done = true; }
      }
      if (done) {
        this.scene.remove(p.mesh);
        if (p.marker) { this.scene.remove(p.marker); p.marker.material.dispose(); }
        if (p.reticle) {
          this.scene.remove(p.reticle);
          p.reticle.traverse((o) => { if (o.material) o.material.dispose(); });
        }
        this.projectiles.splice(i, 1);
      }
    }

    // dying: kill pops, boss death throes, leaks sucked into the keep
    for (let i = this.dying.length - 1; i >= 0; i--) {
      const d = this.dying[i];
      d.t += dt;
      const k = Math.min(1, d.t / d.dur);
      if (d.mode === 'suck') {
        const kp = this.world.keepPos;
        const e2 = k * k;
        d.group.position.set(d.x0 + (kp.x - d.x0) * e2, d.y0 + (kp.y - d.y0) * e2, d.z0 + (kp.z - d.z0) * e2);
        d.group.scale.setScalar(Math.max(0.001, 1 - k));
        d.group.rotation.y += dt * 16;
      } else if (d.boss) {
        this.setFlash(d, Math.sin(d.t * 40) > 0 ? 1 : 0.15);
        d.group.position.set(d.x0 + (Math.random() - 0.5) * 0.14 * k, d.y0, d.z0 + (Math.random() - 0.5) * 0.14 * k);
        d.group.scale.setScalar(1 + k * 0.14);
        d.nextBoom = (d.nextBoom ?? 0) - dt;
        if (d.nextBoom <= 0) {
          d.nextBoom = 0.11 - k * 0.05;
          const q = this.tmpV.set(d.x0 + (Math.random() - 0.5) * 1.1, d.y0 + 0.4 + Math.random() * d.height, d.z0 + (Math.random() - 0.5) * 1.1);
          this.fx.explosion(q, 0.45 + k * 0.7, '#ffb04a', { scorch: false, light: false });
          this.fx.shake(0.08);
          this.audio.play('boom', { pos: q, size: 0.6 });
        }
      } else {
        this.setFlash(d, 1);
        const pop = 1 + k * 0.45;
        d.group.scale.set(pop, 1 - k * 0.6, pop);
      }
      if (k >= 1) {
        if (d.boss) this.bossFinale(d);
        this.scene.remove(d.group);
        this.disposeMats(d.mats);
        this.dying.splice(i, 1);
      }
    }

    // lingering fires from meteor impacts
    for (let i = this.fires.length - 1; i >= 0; i--) {
      const f = this.fires[i];
      f.t += dt;
      if (f.t >= f.life) { this.fires.splice(i, 1); continue; }
      const k = 1 - f.t / f.life;
      if (Math.random() < dt * 60 * k) {
        const a = Math.random() * 6.28, r = Math.sqrt(Math.random()) * f.R * 0.85;
        const q = this.tmpV.set(f.x + Math.cos(a) * r, 0.08, f.z + Math.sin(a) * r);
        this.fx.glow(q, { color: '#ffe08a', color2: '#ff3a10', speed: 0.5, life: 0.7, size: 0.5 * (0.5 + k), size2: 0, gravity: -2.6, drag: 1, alpha: 0.9, up: 1 });
        if (Math.random() < 0.3) this.fx.smoke(q, { color: '#3a3430', count: 1, speed: 0.3, life: 1.3, size: 0.3, size2: 1.1, alpha: 0.35, up: 1 });
      }
    }

    if (this.meteorCd > 0) {
      this.meteorCd = Math.max(0, this.meteorCd - dt);
      if (this.meteorCd === 0) {
        this.audio.play('ready');
        this.ui.pulseMeteor();
        this.ui.toast('Meteor ready', 'hint', 1400);
      }
    }

    // combo window
    if (this.comboT > 0) {
      this.comboT -= dt;
      if (this.comboT <= 0) { this.combo = 0; this.ui.setCombo(0); }
    }
    // danger: low lives pulses the screen edge and thumps
    const danger = this.lives <= 5 && this.lives > 0 ? (6 - this.lives) / 5 : 0;
    this.post.danger = danger;
    if (danger > 0) {
      this.heartT -= dt;
      if (this.heartT <= 0) { this.heartT = 1.15 - danger * 0.4; this.audio.play('heart'); }
    }
    // music follows the fight: build <-> battle tiers <-> boss, and intensity layers
    const live = this.enemies.length + this.spawnQueue.length;
    const bossLive = this.enemies.some((q) => q.def.boss) || this.spawnQueue.some((q) => q.type === 'boss');
    this.calmT = live > 0 ? 0 : this.calmT + dt;
    let inten = 0;
    if (live > 0) {
      inten = 0.55 + 0.25 * Math.min(1, this.waveNo / MAX_WAVES) + Math.min(0.15, live * 0.01);
      if (bossLive) inten = 1;
    }
    if (this.waveNo > 0 && (live > 0 || this.calmT < 1.2)) this.audio.setMusic(bossLive ? 'boss' : 'battle' + (this.waveNo < 10 ? 0 : this.waveNo < 20 ? 1 : 2));
    else this.audio.setMusic('build');
    this.audio.setIntensity(Math.min(1, inten + danger * 0.2));
    this.audio.setDanger(danger);
    this.audio.portalLevel(live > 0 ? 0.35 : 0);

    // wave clear
    if (this.clearPending && this.enemies.length === 0 && this.spawnQueue.length === 0) {
      this.clearPending = false;
      const bonus = 20 + this.waveNo * 3;
      this.addGold(bonus);
      this.ui.toast(`Wave ${this.waveNo} cleared  +${bonus}`, 'gold', 2200);
      this.audio.play('clear');
      if (this.waveNo % 5 === 0) for (let i = 0; i < 3; i++) this.later(0.15 + i * 0.35, () => this.fireworkBurst());
      const kp = this.world.keepPos;
      this.fx.ring(this.tmpV.set(kp.x, 0, kp.z), { color: '#ffd24a', radius: 3.4, life: 0.8, opacity: 0.7 });
      this.fx.glow(this.tmpV.set(kp.x, 1.5, kp.z), { color: '#fff3b0', color2: '#ffb020', count: 36, speed: 4.5, life: 1.1, size: 0.34, size2: 0, gravity: 3 });
      this.ui.flyCoins(this.toScreen(this.tmpV.set(kp.x, 1.4, kp.z)), 8);
      this.post.setMood([1, 1, 1], 1.08);
      if (!this.endless && this.waveNo >= MAX_WAVES) { this.victory(); return; }
    }
    if (this.autoStart && !this.clearPending && this.enemies.length === 0 && this.spawnQueue.length === 0 && (this.endless || this.waveNo < MAX_WAVES)) {
      this.autoTimer += dt;
      if (this.autoTimer >= 5) this.startWave();
    }
  }

  bossFinale(d) {
    const top = new THREE.Vector3(d.x0, d.y0 + d.height * 0.6, d.z0);
    this.fx.explosion(top, 3.4, '#ffb04a');
    this.fx.dome(this.tmpV.set(d.x0, 0, d.z0), { color: '#ffd37a', radius: 8, life: 0.9 });
    this.fx.ring(this.tmpV.set(d.x0, 0, d.z0), { color: '#ffffff', radius: 9, life: 0.9, opacity: 0.5 });
    this.fx.ring(this.tmpV.set(d.x0, 0, d.z0), { color: '#ffb04a', radius: 6, life: 0.7 });
    this.fx.pillar(this.tmpV.set(d.x0, 0, d.z0), { color: '#ffd37a', radius: 1.2, height: 14, life: 1.0, opacity: 0.8 });
    this.fx.gib(top, { color: '#c9803a', count: 30, speed: 8, size: 0.24, life: 2.4 });
    this.fx.gib(top, { color: '#5a5048', count: 24, speed: 6, size: 0.2, life: 2.4 });
    this.fx.glow(top, { color: '#fff4d0', color2: '#ff6a1a', count: 90, speed: 10, life: 1.4, size: 0.6, size2: 0, gravity: 5, drag: 1.2, up: 0.8 });
    this.fx.flashLight(this.tmpV.set(d.x0, 3, d.z0), '#ffcf8a', 300, 1.1, 24);
    this.ui.flyCoins(this.toScreen(top), 22);
    this.punch({ fov: 8, bloom: 1.2, aberr: 0.026, blur: 0.1, shake: 1 });
    this.post.flash('#fff6d8', 0.95, 1.6);
    this.audio.play('impact');
    this.audio.play('clear');
    this.shockAt(top, 0.06);
  }

  // boss entrance: letterbox bars, the camera swings over to the portal, slow-mo, then returns
  startCinematic() {
    if (this.intro || this.cine) return;
    const pp = this.world.portalPos;
    this.cine = {
      t: 0, dur: 3.4,
      fromPos: this.camera.position.clone(), fromTarget: this.controls.target.clone(),
      toTarget: new THREE.Vector3(pp.x + 2.2, 1.2, pp.z),
      toPos: new THREE.Vector3(pp.x + 6.5, 4.2, pp.z + 7.5),
    };
    this.controls.enabled = false;
    document.body.classList.add('cine');
    this.slowmo(0.4, 2.4);
    this.fovKick = Math.max(this.fovKick, 3);
  }

  // screen-space shockwave centred on a world point
  shockAt(p, str = 0.04) {
    const s = this.toScreen(p, {});
    this.post.shockwave(s.x / window.innerWidth, 1 - s.y / window.innerHeight, str);
  }

  // music beat -> subtle visual pulse (stronger on the bar line)
  onBeat(bt) {
    const k = bt.strong ? 1 : 0.5;
    this.beatPulse = Math.max(this.beatPulse, k);
    const live = this.state === 'playing' && (this.enemies.length > 0 || this.spawnQueue.length > 0);
    this.bloomKick = Math.max(this.bloomKick, (live ? 0.07 : 0.03) * k);
    if (live) this.fovKick = Math.max(this.fovKick, 0.16 * k);
    this.world.beat?.(k);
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
    const wake = () => {
      if (this.audio.ctx) return;
      this.audio.init();
      if (this.state === 'title') this.audio.setMusic('title', true);
    };
    window.addEventListener('pointerdown', wake, { once: true });
    window.addEventListener('keydown', wake, { once: true });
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
      // intersect the ground, then re-intersect at the height of the hex found (hills shift the hit)
      this.plane.constant = 0;
      let hit = this.raycaster.ray.intersectPlane(this.plane, this.hoverWorld);
      for (let i = 0; hit && i < 3; i++) {
        const [q, r] = worldToCell(this.hoverWorld.x, this.hoverWorld.z);
        const y = this.world.heightOf(q, r);
        if (Math.abs(y + this.plane.constant) < 1e-4) break;
        this.plane.constant = -y;
        hit = this.raycaster.ray.intersectPlane(this.plane, this.hoverWorld) || hit;
      }
      if (hit) {
        const [q, r] = worldToCell(this.hoverWorld.x, this.hoverWorld.z);
        if (this.world.cellAt(q, r)) this.hoverTile = [q, r];
      }
      this.plane.constant = 0;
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
      const [q, r] = h;
      const w = cellToWorld(q, r);
      const existing = this.towerAt.get(this.tileKey(q, r));
      if (this.buildType) {
        const ok = this.canPlace(q, r);
        const def = TOWERS[this.buildType];
        const afford = this.gold >= def.cost;
        const hy = this.world.heightOf(q, r);
        this.tileHi.position.set(w.x, hy + 0.03, w.z);
        this.tileHi.visible = true;
        const col = ok && afford ? '#46ff8a' : ok ? '#ffcf4a' : '#ff4a4a';
        this.tileHiFill.color.set(col);
        this.tileHiEdge.color.set(col);
        if (ok) {
          const g = this.getGhost(this.buildType);
          g.position.set(w.x, hy, w.z);
          g.userData.baseY = hy;
          g.visible = true;
          this.tintGhost(g, afford);
        }
        this.showRange(w.x, w.z, def.levels[0].range * (1 + ELEV_RANGE_BONUS * this.world.elevOf(q, r)), ok ? def.accent : '#ff4a4a', hy);
        rangeShown = true;
      } else if (existing) {
        this.showRange(existing.pos.x, existing.pos.z, this.rangeOf(existing), TOWERS[existing.type].accent, existing.pos.y);
        rangeShown = true;
        this.canvas.style.cursor = 'pointer';
      }
    }
    if (!rangeShown) {
      if (this.selected) {
        this.showRange(this.selected.pos.x, this.selected.pos.z, this.rangeOf(this.selected), TOWERS[this.selected.type].accent, this.selected.pos.y);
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
    if (this.pointerValid) this.fx.ring(this.tmpV.set(this.hoverWorld.x, 0, this.hoverWorld.z), { color: '#ffffff', radius: 0.55, life: 0.3, opacity: 0.45 });
    const h = this.hoverTile;
    if (!h) { if (!this.buildType) this.selectTower(null); return; }
    const t = this.towerAt.get(this.tileKey(h[0], h[1]));
    if (this.buildType && !t) {
      this.placeTower(this.buildType, h[0], h[1]);
      if (this.gold < TOWERS[this.buildType].cost) this.ui.refresh(true);
      this.refreshCursorVisuals();
    } else if (t) {
      this.selectTower(t);
      this.audio.play('select');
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
    this.audio.setPaused(this.paused);
    this.ui.refresh(true);
    this.ui.showPause(this.paused);
  }

  cycleSpeed() {
    this.speed = SPEEDS[(SPEEDS.indexOf(this.speed) + 1) % SPEEDS.length];
    this.audio.setTempoScale([1, 1.08, 1.16][SPEEDS.indexOf(this.speed)]);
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

  // time dilation: hit-stop freezes the sim for a few frames, slow-mo eases back to full speed
  timeScale(dt) {
    if (this.hitStopT > 0) { this.hitStopT -= dt; return 0.015; }
    if (this.slowT > 0) {
      this.slowT -= dt;
      const k = Math.max(0, this.slowT / this.slowDur);
      return this.slowScale + (1 - this.slowScale) * Math.pow(1 - k, 2.2);
    }
    return 1;
  }

  fireworkBurst() {
    const x = (Math.random() - 0.5) * 16, z = (Math.random() - 0.5) * 9, y = 5 + Math.random() * 5;
    const palette = [['#ff5a7a', '#ffd0d8'], ['#ffd24a', '#fff3b0'], ['#5ad6ff', '#d0f4ff'], ['#9aff7a', '#e4ffd0'], ['#c28bff', '#eadbff']];
    const [c1, c2] = palette[Math.floor(Math.random() * palette.length)];
    const o = this.tmpV.set(x, y, z);
    this.fx.glow(o, { color: '#ffffff', color2: c1, count: 1, speed: 0, life: 0.3, size: 3.2, size2: 0.4 });
    this.fx.glow(o, { color: c2, color2: c1, count: 70, speed: 6.5, life: 1.5, size: 0.34, size2: 0, gravity: 3.2, drag: 1.4 });
    this.fx.glow(o, { color: '#ffffff', color2: c1, count: 24, speed: 3.2, life: 1.9, size: 0.2, size2: 0, gravity: 1.6, drag: 1.0 });
    this.fx.flashLight(this.tmpV2.set(x, y - 1, z), c1, 80, 0.5, 18);
    this.audio.play('boom', { pos: o, size: 0.5 });
    this.audio.play('ding', { pos: o });
    this.fx.shake(0.05);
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
    const cx = Math.max(-6, Math.min(6, t.x)), cz = Math.max(-3, Math.min(6, t.z));
    if (cx !== t.x || cz !== t.z) {
      const dx = cx - t.x, dz = cz - t.z;
      t.x = cx; t.z = cz;
      this.camera.position.x += dx; this.camera.position.z += dz;
    }

    // juice clocks run on real time; the sim runs on dilated time
    const ts = this.paused ? 1 : this.timeScale(dt);
    for (let i = this.timers.length - 1; i >= 0; i--) {
      const tm = this.timers[i];
      tm.t -= dt;
      if (tm.t <= 0) { this.timers.splice(i, 1); tm.fn(); }
    }
    this.post.update(dt);
    const bt = this.audio.pollBeat();
    if (bt && !this.paused) this.onBeat(bt);
    this.beatPulse = Math.max(0, this.beatPulse - dt * 4.5);
    this.post.beat = this.beatPulse * (this.state === 'playing' ? 1 : 0.5);
    document.documentElement.style.setProperty('--beat', this.beatPulse.toFixed(3));
    this.fovKick *= Math.exp(-dt * (this.intro ? 1.4 : 5));
    if (Math.abs(this.fovKick) < 0.01) this.fovKick = 0;
    const fov = BASE_FOV - this.fovKick;
    if (Math.abs(this.camera.fov - fov) > 0.001) { this.camera.fov = fov; this.camera.updateProjectionMatrix(); }
    this.bloomKick *= Math.exp(-dt * 3.2);
    this.bloom.strength = this.bloomBase + this.bloomKick;

    const sdt = this.state === 'playing' && !this.paused ? dt * this.speed * ts : 0;
    if (sdt > 0) {
      const n = Math.ceil(sdt / 0.04);
      for (let i = 0; i < n; i++) {
        this.step(sdt / n);
        if (this.state !== 'playing') break;
      }
    } else if (this.state === 'title' || this.state === 'over' || this.state === 'won') {
      // keep ambient scene alive: let leftover visuals settle
      this.fx.update(dt * ts, this.renderer.domElement.height, this.camera.fov);
    }
    if (sdt > 0) this.fx.update(sdt, this.renderer.domElement.height, this.camera.fov);
    setTextureTime(this.realTime);
    this.world.update(this.realTime, dt, sdt > 0 ? this.fx : null);

    if (this.fireworks > 0 && this.state === 'won') {
      this.fireworks -= dt;
      this.fwT = (this.fwT ?? 0) - dt;
      if (this.fwT <= 0) { this.fwT = 0.35 + Math.random() * 0.4; this.fireworkBurst(); }
    }

    // intro swoop
    if (this.intro) {
      const it = this.intro;
      it.t += dt;
      const k = easeInOut(Math.min(1, it.t / it.dur));
      const sp = new THREE.Spherical(
        it.from.radius + (it.to.radius - it.from.radius) * k,
        it.from.phi + (it.to.phi - it.from.phi) * k,
        it.from.theta + it.dTheta * k,
      );
      this.controls.target.lerpVectors(it.fromTarget, HOME_TARGET, k);
      this.camera.position.setFromSpherical(sp).add(this.controls.target);
      if (it.t >= it.dur) { this.intro = null; this.controls.enabled = true; }
    }

    if (this.cine) {
      const c = this.cine;
      c.t += dt;
      const k = Math.min(1, c.t / c.dur);
      const e = k < 0.3 ? easeInOut(k / 0.3) : k < 0.72 ? 1 : 1 - easeInOut((k - 0.72) / 0.28);
      this.controls.target.lerpVectors(c.fromTarget, c.toTarget, e);
      this.camera.position.lerpVectors(c.fromPos, c.toPos, e);
      if (k >= 1) { this.cine = null; this.controls.enabled = true; document.body.classList.remove('cine'); }
    }

    // portal ambient sparks
    this.portalT += dt;
    if (this.portalT > 0.12) {
      this.portalT = 0;
      this.fx.burst(this.world.portalPos, { color: '#c28bff', count: 1, speed: 1.2, life: 0.8, size: 0.07, gravity: -0.3, spread: 1.2, glow: false });
      this.fx.glow(this.world.portalPos, { color: '#e6c8ff', color2: '#8a4cff', count: 1, speed: 0.6, life: 1.2, size: 0.3, size2: 0, spread: 1.4, gravity: -0.2, alpha: 0.7 });
    }
    // keep chimney embers / glow
    if (Math.random() < dt * 3) this.fx.glow(this.tmpV.copy(this.world.keepTop), { color: '#ffe0a0', color2: '#ff8a3d', speed: 0.3, life: 1.4, size: 0.12, size2: 0, gravity: -0.4, alpha: 0.7 });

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
        e.chip = Math.max(ratio, e.chip - dt * 0.7);
        b.chip.scale.x = b.w * e.chip;
        b.fg.material = ratio > 0.55 ? this.barFg.good : ratio > 0.25 ? this.barFg.mid : this.barFg.low;
      }
    }

    // selection marker pulse + cursor breathing
    if (this.selMarker.visible) {
      const s = 1 + Math.sin(this.realTime * 4) * 0.06;
      this.selMarker.scale.set(s, 1, s);
      this.selSpin.rotation.y += dt * 0.8;
    }
    if (this.tileHi.visible) this.tileHiFill.opacity = 0.26 + Math.sin(this.realTime * 7) * 0.08;
    const gridTarget = this.buildType && this.state === 'playing' ? 0.2 + Math.sin(this.realTime * 3) * 0.05 : 0;
    this.gridMat.opacity += (gridTarget - this.gridMat.opacity) * (1 - Math.exp(-dt * 10));
    this.buildGrid.visible = this.gridMat.opacity > 0.01;
    if (this.rangeVis.visible) this.rangeMats[0].opacity = 0.75 + Math.sin(this.realTime * 3.2) * 0.15;
    for (const g of Object.values(this.ghosts)) if (g.visible) g.position.y = (g.userData.baseY || 0) + 0.06 + Math.sin(this.realTime * 4) * 0.04;

    this.camera.position.sub(this.appliedShake);
    this.controls.update();
    this.appliedShake.copy(this.fx.shakeOff);
    this.camera.position.add(this.appliedShake);
    this.camera.rotateZ(this.fx.roll);

    this.ui.tick(dt);
    this.composer.render();
  }
}
