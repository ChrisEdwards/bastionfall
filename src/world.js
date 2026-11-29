// The floating island: textured terrain, living decor, shader sky with a day-to-night mood system,
// cloud sea, swaying grass, birds, petals, waterfall, portal and keep.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GRID_W, GRID_H, WAYPOINTS, PORTAL_TILE, KEEP_TILE, ELEV_STEP, mulberry32 } from './config.js';
import { rasterize, tileToWorld, buildElevation } from './path.js';
import { geo, M, G, put } from './models.js';
import { tex, triMat } from './textures.js';

const hash = (a, b) => {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return s - Math.floor(s);
};
const lerp = (a, b, k) => a + (b - a) * k;

function colored(g, color, tx = 0, ty = 0, tz = 0, sx = 1, sy = 1, sz = 1) {
  const out = g.index ? g.toNonIndexed() : g.clone();
  out.scale(sx, sy, sz);
  out.translate(tx, ty, tz);
  const c = new THREE.Color(color);
  const n = out.attributes.position.count;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = c.r; arr[i * 3 + 1] = c.g; arr[i * 3 + 2] = c.b; }
  out.setAttribute('color', new THREE.BufferAttribute(arr, 3));
  return out;
}

function swirlTexture() {
  const s = 256;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const x = c.getContext('2d');
  x.translate(s / 2, s / 2);
  for (let i = 0; i < 70; i++) {
    const a0 = Math.random() * Math.PI * 2;
    x.beginPath();
    for (let k = 0; k <= 30; k++) {
      const r = (k / 30) * s * 0.48;
      const a = a0 + k * 0.12 + r * 0.025;
      x.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    x.strokeStyle = `rgba(${180 + Math.random() * 75},${100 + Math.random() * 80},255,${0.25 + Math.random() * 0.5})`;
    x.lineWidth = 2 + Math.random() * 6;
    x.stroke();
  }
  const g = x.createRadialGradient(0, 0, 0, 0, 0, s / 2);
  g.addColorStop(0, 'rgba(255,255,255,0.95)');
  g.addColorStop(0.25, 'rgba(190,120,255,0.55)');
  g.addColorStop(1, 'rgba(60,0,120,0)');
  x.fillStyle = g;
  x.beginPath();
  x.arc(0, 0, s / 2, 0, Math.PI * 2);
  x.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function dotTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.8)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g;
  x.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

// ------------------------------------------------------------------ sky / mood
const MOODS = {
  day: { top: '#2f6fcf', mid: '#7db8ec', hor: '#d9ecf8', fog: '#b9dbf2', sunCol: '#fff0d4', sunI: 3.1, sunEl: 58, sunAz: -35, hemiSky: '#cfe8ff', hemiGnd: '#6a7a4a', hemiI: 1.25, stars: 0, aurora: 0, cloud: 0.5, cloudLit: '#ffffff', cloudDark: '#a9bcd6', night: 0 },
  golden: { top: '#3a62b4', mid: '#e8a276', hor: '#ffd9a8', fog: '#f2c796', sunCol: '#ffb774', sunI: 3.0, sunEl: 26, sunAz: -55, hemiSky: '#ffe0bc', hemiGnd: '#7a5a3a', hemiI: 1.1, stars: 0, aurora: 0, cloud: 0.55, cloudLit: '#ffe2c4', cloudDark: '#b07a8a', night: 0 },
  dusk: { top: '#232a6e', mid: '#8a4f9a', hor: '#ff8a6a', fog: '#a8688a', sunCol: '#ff7a4a', sunI: 2.2, sunEl: 15, sunAz: -70, hemiSky: '#a89ad0', hemiGnd: '#4a3a5a', hemiI: 0.95, stars: 0.4, aurora: 0, cloud: 0.55, cloudLit: '#ffb09a', cloudDark: '#5a3a7a', night: 0.35 },
  night: { top: '#04071a', mid: '#0f1a46', hor: '#26367a', fog: '#18214c', sunCol: '#9ab8ff', sunI: 1.7, sunEl: 42, sunAz: 50, hemiSky: '#4a60a8', hemiGnd: '#1e2a4a', hemiI: 0.95, stars: 1, aurora: 1, cloud: 0.4, cloudLit: '#6a7ab8', cloudDark: '#1a2250', night: 1 },
  crimson: { top: '#3a0710', mid: '#7a1a22', hor: '#d0502a', fog: '#6a2024', sunCol: '#ff4a2a', sunI: 2.6, sunEl: 16, sunAz: -50, hemiSky: '#d08070', hemiGnd: '#4a2018', hemiI: 0.95, stars: 0.2, aurora: 0, cloud: 0.62, cloudLit: '#ff8a6a', cloudDark: '#3a0f18', night: 0.4 },
  ember: { top: '#150508', mid: '#40121a', hor: '#a03418', fog: '#2a0e12', sunCol: '#ff5a2a', sunI: 1.5, sunEl: 12, sunAz: -60, hemiSky: '#9a5a4a', hemiGnd: '#2a1210', hemiI: 0.8, stars: 0, aurora: 0, cloud: 0.6, cloudLit: '#c05a3a', cloudDark: '#1a0808', night: 0.5 },
  dawn: { top: '#4a7fd8', mid: '#f8b890', hor: '#ffe2a8', fog: '#ffd8b0', sunCol: '#ffd08a', sunI: 3.4, sunEl: 17, sunAz: -60, hemiSky: '#ffeccc', hemiGnd: '#8a7a4a', hemiI: 1.3, stars: 0, aurora: 0, cloud: 0.5, cloudLit: '#fff0d8', cloudDark: '#c8909a', night: 0 },
};
const COLOR_KEYS = ['top', 'mid', 'hor', 'fog', 'sunCol', 'hemiSky', 'hemiGnd', 'cloudLit', 'cloudDark'];
const NUM_KEYS = ['sunI', 'sunEl', 'sunAz', 'hemiI', 'stars', 'aurora', 'cloud', 'night'];
const PROGRESS = [[0, 'day'], [0.16, 'day'], [0.4, 'golden'], [0.68, 'dusk'], [0.96, 'night']];

function moodObj(name) {
  const m = MOODS[name], o = {};
  for (const k of COLOR_KEYS) o[k] = new THREE.Color(m[k]);
  for (const k of NUM_KEYS) o[k] = m[k];
  return o;
}
const MOOD_CACHE = {};
const mood = (n) => MOOD_CACHE[n] || (MOOD_CACHE[n] = moodObj(n));
function blendMood(out, a, b, k) {
  for (const key of COLOR_KEYS) out[key].copy(a[key]).lerp(b[key], k);
  for (const key of NUM_KEYS) out[key] = lerp(a[key], b[key], k);
  return out;
}
const newMood = () => moodObj('day');

const SKY_VS = `varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;
const NOISE_GLSL = `
float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h21(i), h21(i + vec2(1,0)), f.x), mix(h21(i + vec2(0,1)), h21(i + vec2(1,1)), f.x), f.y); }
float fbm(vec2 p){ float a = 0.0, s = 0.5; for (int i = 0; i < 5; i++) { a += s * vn(p); p = p * 2.03 + 11.7; s *= 0.5; } return a; }`;
const SKY_FS = `
uniform vec3 uTop, uMid, uHor, uSunDir, uSunCol, uCloudLit, uCloudDark; uniform float uStars, uTime, uCloud, uAurora;
varying vec3 vDir;
${NOISE_GLSL}
void main(){
  vec3 d = normalize(vDir); float h = d.y;
  vec3 col = mix(uHor, uMid, smoothstep(0.0, 0.3, h));
  col = mix(col, uTop, smoothstep(0.2, 0.9, h));
  col = mix(col, uHor * 0.8, smoothstep(0.0, -0.3, h));
  float sd = max(dot(d, uSunDir), 0.0);
  col += uSunCol * (pow(sd, 1200.0) * 8.0 + pow(sd, 60.0) * 0.45 + pow(sd, 7.0) * 0.22);
  if (uStars > 0.01 && h > 0.0) {
    vec3 q = d * 260.0; vec3 id = floor(q);
    float r = fract(sin(dot(id, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
    float tw = 0.55 + 0.45 * sin(uTime * 2.2 + r * 60.0);
    col += vec3(0.85, 0.92, 1.0) * step(0.9972, r) * tw * uStars * smoothstep(0.02, 0.25, h) * 1.6;
  }
  if (h > -0.02) {
    vec2 uv = d.xz / (h + 0.34) * 1.5 + vec2(uTime * 0.005, 0.0);
    float c = fbm(uv * 1.3);
    float cov = smoothstep(1.0 - uCloud, 1.0 - uCloud + 0.3, c);
    float c2 = fbm(uv * 1.3 + uSunDir.xz * 0.15);
    float shade = clamp((c - c2) * 3.5 + 0.55, 0.0, 1.0);
    vec3 cc = mix(uCloudDark, uCloudLit, shade);
    col = mix(col, cc, cov * smoothstep(0.0, 0.14, h) * 0.92);
  }
  if (uAurora > 0.01 && h > 0.05) {
    float band = sin(d.x * 7.0 + fbm(d.xz * 3.0 + uTime * 0.04) * 6.0 + uTime * 0.18);
    float a = smoothstep(0.5, 1.0, band) * smoothstep(0.08, 0.3, h) * smoothstep(0.85, 0.4, h);
    col += mix(vec3(0.1, 1.0, 0.55), vec3(0.55, 0.3, 1.0), clamp(h * 1.6, 0.0, 1.0)) * a * uAurora * 0.42 * (0.55 + 0.45 * fbm(d.xz * 9.0 + uTime * 0.08));
  }
  gl_FragColor = vec4(col, 1.0);
}`;

const SEA_VS = `varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`;
const SEA_FS = `
uniform vec3 uLit, uShade, uHor, uSunCol; uniform float uTime;
varying vec3 vW;
${NOISE_GLSL}
void main(){
  vec2 uv = vW.xz * 0.03;
  float n = fbm(uv + vec2(uTime * 0.006, 0.0));
  float n2 = fbm(uv * 2.4 - vec2(uTime * 0.01, 3.0));
  float d = smoothstep(0.32, 0.78, n * 0.65 + n2 * 0.35);
  float ridge = smoothstep(0.0, 0.5, fbm(uv * 4.0 + 9.0) - n2 * 0.6);
  vec3 col = mix(uShade, uLit, d);
  col += uSunCol * ridge * d * 0.12;
  float dist = length(vW.xz);
  col = mix(col, uHor, smoothstep(70.0, 260.0, dist));
  gl_FragColor = vec4(col, 1.0);
}`;

export function createWorld(scene) {
  const rnd = mulberry32(20261128);
  const pathSet = rasterize(WAYPOINTS);
  const blocked = new Set();
  const key = (c, r) => c + ',' + r;
  const elev = buildElevation(pathSet);
  const elevOf = (c, r) => elev.get(key(c, r)) || 0;
  const inGrid = (c, r) => c >= 0 && r >= 0 && c < GRID_W && r < GRID_H;
  const updaters = [];
  const dummy = new THREE.Object3D();
  const col = new THREE.Color();
  const dot = dotTexture();
  const uTime = { value: 0 };

  // ----- sky dome & lights (driven by the mood system below) -----
  scene.fog = new THREE.Fog('#b9dbf2', 45, 130);
  const skyMat = new THREE.ShaderMaterial({
    uniforms: {
      uTop: { value: new THREE.Color() }, uMid: { value: new THREE.Color() }, uHor: { value: new THREE.Color() },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uSunCol: { value: new THREE.Color() },
      uCloudLit: { value: new THREE.Color() }, uCloudDark: { value: new THREE.Color() },
      uStars: { value: 0 }, uTime, uCloud: { value: 0.5 }, uAurora: { value: 0 },
    },
    vertexShader: SKY_VS, fragmentShader: SKY_FS, side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(300, 32, 20), skyMat);
  sky.renderOrder = -100;
  sky.frustumCulled = false;
  scene.add(sky);
  scene.background = null;

  const hemi = new THREE.HemisphereLight(0xcfe8ff, 0x6a7a4a, 1.25);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff0d4, 3.1);
  sun.position.set(-14, 24, 10);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera;
  sc.left = -22; sc.right = 22; sc.top = 16; sc.bottom = -16; sc.near = 1; sc.far = 90;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  scene.add(sun);
  scene.add(sun.target);
  const fill = new THREE.DirectionalLight(0x9ec4ff, 0.5);
  fill.position.set(14, 8, -12);
  scene.add(fill);

  // ----- cloud sea far below -----
  const seaMat = new THREE.ShaderMaterial({
    uniforms: { uLit: { value: new THREE.Color() }, uShade: { value: new THREE.Color() }, uHor: { value: new THREE.Color() }, uSunCol: { value: new THREE.Color() }, uTime },
    vertexShader: SEA_VS, fragmentShader: SEA_FS, fog: false,
  });
  const sea = new THREE.Mesh(new THREE.PlaneGeometry(700, 700).rotateX(-Math.PI / 2), seaMat);
  sea.position.y = -30;
  scene.add(sea);

  // ----- tiles (three textured instanced meshes: grass, cobble path, mossy border) -----
  const tiles = [];
  const forced = new Set();
  for (let c = -5; c <= -2; c++) for (let r = 0; r <= 4; r++) forced.add(key(c, r));
  for (let c = 20; c <= 24; c++) for (let r = 3; r <= 7; r++) forced.add(key(c, r));
  for (let r = -7; r <= GRID_H + 6; r++) {
    for (let c = -7; c <= GRID_W + 6; c++) {
      const inner = inGrid(c, r);
      const dx = Math.max(-c, 0, c - (GRID_W - 1));
      const dy = Math.max(-r, 0, r - (GRID_H - 1));
      const d = Math.hypot(dx, dy);
      const isPath = pathSet.has(key(c, r));
      if (inner || isPath || forced.has(key(c, r)) || d < 2.2 + hash(c, r) * 1.7) {
        tiles.push({ c, r, inner, isPath, d });
      }
    }
  }
  const sideTex = tex('dirtside');
  const sideMat = new THREE.MeshStandardMaterial({ map: sideTex, roughness: 1, flatShading: true });
  const grassTop = triMat('grass', '#ffffff', { scale: 0.5, bump: 7, gain: 1.0, world: true, macro: true, roughness: 0.95 });
  const pathTop = triMat('cobble', '#ffffff', { scale: 0.5, bump: 10, gain: 1.0, world: true, macro: true, roughness: 0.9 });
  const borderTop = triMat('grass', '#ffffff', { scale: 0.5, bump: 7, gain: 1.0, world: true, macro: true, roughness: 0.95, name: 'border' });
  const tileGeo = new THREE.BoxGeometry(0.996, 0.6, 0.996);
  const kinds = { grass: [], path: [], border: [] };
  for (const t of tiles) kinds[t.isPath ? 'path' : t.inner ? 'grass' : 'border'].push(t);
  const tileMeshes = [];
  for (const [kind, top] of [['grass', grassTop], ['path', pathTop], ['border', borderTop]]) {
    const list = kinds[kind];
    const mesh = new THREE.InstancedMesh(tileGeo, [sideMat, sideMat, top, sideMat, sideMat, sideMat], Math.max(1, list.length));
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    list.forEach((t, i) => {
      let topY = 0;
      const lv = kind === 'grass' ? elevOf(t.c, t.r) : 0;
      if (kind === 'path') {
        topY = -0.05;
        col.setRGB(1, 1, 1).multiplyScalar(0.92 + hash(t.r, t.c) * 0.16);
      } else if (kind === 'grass') {
        col.setRGB(1, 1, 1).offsetHSL((hash(t.c, t.r) - 0.5) * 0.02 + lv * 0.004, 0, (hash(t.r, t.c) - 0.5) * 0.05 + ((t.c + t.r) & 1 ? 0.012 : 0) + lv * 0.03);
      } else {
        topY = (hash(t.r, t.c + 9) - 0.5) * 0.16 - 0.02;
        col.setRGB(0.9, 0.95, 0.9).offsetHSL((hash(t.c, t.r) - 0.5) * 0.03, 0, (hash(t.r, t.c) - 0.5) * 0.05 - t.d * 0.03);
      }
      const w = tileToWorld(t.c, t.r);
      const lift = lv * ELEV_STEP;
      dummy.position.set(w.x, topY - 0.3 + lift / 2, w.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1 + lift / 0.6, 1);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
      mesh.setColorAt(i, col);
      t.top = topY + lift;
    });
    mesh.count = list.length;
    scene.add(mesh);
    tileMeshes.push(mesh);
  }

  // soil under the tiles (hides seams) and the rocky underbelly
  const R = { x: 17, z: 13 };
  const soil = new THREE.Mesh(
    new THREE.CylinderGeometry(1, 1, 0.5, 40),
    triMat('rock', '#4a3424', { scale: 0.3, bump: 6, gain: 1.0, world: true, roughness: 1 }),
  );
  soil.scale.set(R.x * 0.86, 1, R.z * 0.84);
  soil.position.y = -0.4;
  scene.add(soil);

  const rockGeo = new THREE.CylinderGeometry(1, 0.0, 1, 36, 10, true);
  const rp = rockGeo.attributes.position;
  const rc = new Float32Array(rp.count * 3);
  const rockDepth = 12;
  const profile = (t) => Math.pow(Math.max(0, 1 - t), 0.72);
  for (let i = 0; i < rp.count; i++) {
    const x = rp.getX(i), y = rp.getY(i), z = rp.getZ(i);
    const t = 0.5 - y; // 0 top .. 1 tip
    const ang = Math.atan2(z, x);
    const n = Math.sin(ang * 5 + t * 9) * 0.5 + Math.sin(ang * 11 - t * 5) * 0.3 + hash(Math.round(ang * 30), Math.round(t * 10)) * 0.4;
    const rad = profile(t) * (1 + n * 0.16 * Math.min(1, t * 3));
    rp.setXYZ(i, Math.cos(ang) * rad * R.x * 0.99, -0.3 - t * rockDepth + (t > 0.01 && t < 0.99 ? n * 0.5 : 0), Math.sin(ang) * rad * R.z * 0.99);
    const c = new THREE.Color().set('#8a6a4c').lerp(new THREE.Color('#5c5670'), Math.min(1, t * 2.2)).lerp(new THREE.Color('#3a3450'), Math.max(0, t - 0.5) * 1.6);
    const j = 0.9 + hash(i, 3) * 0.2;
    rc[i * 3] = c.r * j; rc[i * 3 + 1] = c.g * j; rc[i * 3 + 2] = c.b * j;
  }
  rockGeo.setAttribute('color', new THREE.BufferAttribute(rc, 3));
  rockGeo.computeVertexNormals();
  const rock = new THREE.Mesh(rockGeo, triMat('rock', '#ffffff', { vertexColors: true, scale: 0.26, bump: 11, gain: 1.45, world: true, roughness: 1, side: THREE.DoubleSide }));
  rock.castShadow = true;
  scene.add(rock);

  // glowing crystals hanging off the underside (they pulse with the music)
  const gemMat = new THREE.MeshStandardMaterial({ color: '#7fe0ff', emissive: '#4fc8ff', emissiveIntensity: 1.8, flatShading: true });
  const gemMat2 = new THREE.MeshStandardMaterial({ color: '#d09bff', emissive: '#b060ff', emissiveIntensity: 1.8, flatShading: true });
  for (let i = 0; i < 26; i++) {
    const t = 0.1 + rnd() * 0.5;
    const ang = rnd() * Math.PI * 2;
    const rad = profile(t) * 0.97;
    const m = new THREE.Mesh(geo('cone', 0.22, 1.2 + rnd() * 1.6, 5), i % 3 ? gemMat : gemMat2);
    m.position.set(Math.cos(ang) * rad * R.x, -0.3 - t * rockDepth, Math.sin(ang) * rad * R.z);
    m.rotation.set(Math.PI + (rnd() - 0.5) * 0.7, rnd() * 6, (rnd() - 0.5) * 0.7);
    scene.add(m);
  }

  // ----- decor (instanced, merged low-poly shapes, textured) -----
  const plainMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, flatShading: true });
  const leafMat = triMat('leaf', '#ffffff', { vertexColors: true, scale: 2.4, bump: 4, gain: 1.4, roughness: 0.9 });
  const rockMat = triMat('rock', '#ffffff', { vertexColors: true, scale: 2.2, bump: 8, gain: 1.5, roughness: 0.95 });
  const mk = (parts, mat = plainMat, max = 160) => {
    const g = mergeGeometries(parts, false);
    const m = new THREE.InstancedMesh(g, mat, max);
    m.castShadow = true;
    m.receiveShadow = true;
    m.count = 0;
    m.userData.max = max;
    scene.add(m);
    return m;
  };
  const pine = mk([
    colored(geo('cyl', 0.06, 0.08, 0.3, 5), '#6b4a2b', 0, 0.15, 0),
    colored(geo('cone', 0.34, 0.55, 7), '#2e7a3e', 0, 0.5, 0),
    colored(geo('cone', 0.26, 0.5, 7), '#37894a', 0, 0.82, 0),
    colored(geo('cone', 0.17, 0.42, 7), '#43a058', 0, 1.1, 0),
  ], leafMat);
  const oak = mk([
    colored(geo('cyl', 0.07, 0.1, 0.4, 5), '#6e4a2a', 0, 0.2, 0),
    colored(geo('ico', 0.34, 0), '#5fae3c', 0, 0.62, 0),
    colored(geo('ico', 0.24, 0), '#7bc04a', 0.14, 0.88, 0.05),
    colored(geo('ico', 0.2, 0), '#4f9b34', -0.17, 0.5, 0.1),
  ], leafMat);
  const rocks = mk([
    colored(geo('dode', 0.3, 0), '#9c9fa8', 0, 0.16, 0, 1.2, 0.7, 1),
    colored(geo('dode', 0.17, 0), '#b0b3bc', 0.25, 0.1, 0.15, 1, 0.8, 1),
  ], rockMat);
  const bush = mk([
    colored(geo('ico', 0.2, 0), '#3f9a3a', 0, 0.14, 0, 1.2, 0.8, 1.2),
    colored(geo('ico', 0.14, 0), '#55b04a', 0.17, 0.1, 0.08),
  ], leafMat, 200);
  const crystalMat = new THREE.MeshStandardMaterial({ vertexColors: true, emissive: '#5fd0ff', emissiveIntensity: 0.9, roughness: 0.3, flatShading: true });
  const crystals = mk([
    colored(geo('cone', 0.1, 0.7, 5), '#a8ecff', 0, 0.35, 0),
    colored(geo('cone', 0.07, 0.45, 5), '#8fe0ff', 0.14, 0.22, 0.05, 1, 1, 1),
    colored(geo('cone', 0.07, 0.5, 5), '#c7f4ff', -0.1, 0.25, 0.1),
  ], crystalMat, 60);
  const flowers = mk([
    colored(geo('cyl', 0.01, 0.01, 0.1, 3), '#3c8a38', 0, 0.05, 0),
    colored(geo('ico', 0.045, 0), '#ffffff', 0, 0.12, 0),
  ], plainMat, 300);

  const place = (mesh, x, y, z, scale, tint) => {
    if (mesh.count >= mesh.userData.max) return;
    dummy.position.set(x, y, z);
    dummy.rotation.set(0, rnd() * Math.PI * 2, 0);
    dummy.scale.setScalar(scale);
    dummy.updateMatrix();
    mesh.setMatrixAt(mesh.count, dummy.matrix);
    if (tint) mesh.setColorAt(mesh.count, tint);
    mesh.count++;
  };
  const tint = () => col.setScalar(0.85 + rnd() * 0.3);

  // blocked tiles inside the grid
  const nearSpecial = (c, r) => Math.hypot(c - PORTAL_TILE[0], r - PORTAL_TILE[1]) < 3 || Math.hypot(c - KEEP_TILE[0], r - KEEP_TILE[1]) < 3;
  let guard = 0;
  while (blocked.size < 16 && guard++ < 500) {
    const c = Math.floor(rnd() * GRID_W), r = Math.floor(rnd() * GRID_H);
    if (pathSet.has(key(c, r)) || blocked.has(key(c, r)) || nearSpecial(c, r)) continue;
    blocked.add(key(c, r));
  }
  for (const k of blocked) {
    const [c, r] = k.split(',').map(Number);
    const w = tileToWorld(c, r);
    const roll = rnd();
    const s = 0.95 + rnd() * 0.45;
    const y = elevOf(c, r) * ELEV_STEP;
    if (roll < 0.35) place(pine, w.x, y, w.z, s, tint());
    else if (roll < 0.55) place(oak, w.x, y, w.z, s, tint());
    else if (roll < 0.85) place(rocks, w.x, y, w.z, s * 1.4, tint());
    else place(crystals, w.x, y, w.z, s * 1.3, tint());
  }
  // border foliage
  for (const t of tiles) {
    if (t.inner || t.isPath || forced.has(key(t.c, t.r))) continue;
    const w = tileToWorld(t.c, t.r);
    const roll = rnd();
    const ox = (rnd() - 0.5) * 0.4, oz = (rnd() - 0.5) * 0.4;
    const s = 0.9 + rnd() * 0.7;
    if (roll < 0.34) place(pine, w.x + ox, t.top, w.z + oz, s * 1.2, tint());
    else if (roll < 0.52) place(oak, w.x + ox, t.top, w.z + oz, s * 1.2, tint());
    else if (roll < 0.64) place(rocks, w.x + ox, t.top, w.z + oz, s * 1.3, tint());
    else if (roll < 0.8) place(bush, w.x + ox, t.top, w.z + oz, s * 1.4, tint());
    else if (roll < 0.86) place(crystals, w.x + ox, t.top, w.z + oz, s * 1.2, tint());
  }
  // bushes in the grid corners of blocked-free tiles + flowers on grass
  const palette = ['#ff6b8a', '#ffd84a', '#ffffff', '#b58cff', '#ff9a4a'].map((c) => new THREE.Color(c));
  for (const t of tiles) {
    if (!t.inner || t.isPath || blocked.has(key(t.c, t.r))) continue;
    const w = tileToWorld(t.c, t.r);
    if (rnd() < 0.55) {
      const a = rnd() * Math.PI * 2;
      const rr = 0.38 + rnd() * 0.08;
      place(flowers, w.x + Math.cos(a) * rr, t.top, w.z + Math.sin(a) * rr, 0.8 + rnd() * 0.6, palette[Math.floor(rnd() * palette.length)]);
    }
    if (rnd() < 0.2) {
      const sx = rnd() < 0.5 ? -1 : 1, sz = rnd() < 0.5 ? -1 : 1;
      place(bush, w.x + sx * 0.4, t.top, w.z + sz * 0.4, 0.55 + rnd() * 0.3, tint());
    }
  }
  for (const m of [pine, oak, rocks, bush, crystals, flowers]) {
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }

  // ----- swaying grass blades (instanced, wind in the vertex shader) -----
  {
    const bladeV = new Float32Array([
      -0.5, 0, 0, 0.5, 0, 0, -0.38, 0.5, 0, 0.38, 0.5, 0, 0, 1, 0,
    ]);
    const bg = new THREE.BufferGeometry();
    bg.setAttribute('position', new THREE.BufferAttribute(bladeV, 3));
    bg.setAttribute('color', new THREE.BufferAttribute(new Float32Array([0.3, 0.45, 0.2, 0.3, 0.45, 0.2, 0.55, 0.8, 0.32, 0.55, 0.8, 0.32, 0.75, 1.0, 0.42]), 3));
    bg.setIndex([0, 1, 2, 1, 3, 2, 2, 3, 4]);
    bg.computeVertexNormals();
    const bm = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
    bm.onBeforeCompile = (sh) => {
      sh.uniforms.uTime = uTime;
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nuniform float uTime;')
        .replace('#include <project_vertex>', `
          vec4 mvPosition = vec4( transformed, 1.0 );
          #ifdef USE_INSTANCING
            mvPosition = instanceMatrix * mvPosition;
          #endif
          float hh = position.y;
          float gust = sin( mvPosition.x * 0.35 + mvPosition.z * 0.2 + uTime * 1.6 ) * 0.6 + sin( mvPosition.x * 1.7 - uTime * 3.1 + mvPosition.z * 1.3 ) * 0.4;
          mvPosition.x += gust * 0.16 * hh * hh;
          mvPosition.z += sin( mvPosition.z * 0.8 + uTime * 2.2 + mvPosition.x ) * 0.07 * hh * hh;
          mvPosition = modelViewMatrix * mvPosition;
          gl_Position = projectionMatrix * mvPosition;`);
    };
    const spots = tiles.filter((t) => !t.isPath && !blocked.has(key(t.c, t.r)));
    const MAXB = 9000;
    const blades = new THREE.InstancedMesh(bg, bm, MAXB);
    blades.receiveShadow = true;
    let n = 0;
    for (const t of spots) {
      const w = tileToWorld(t.c, t.r);
      const per = t.inner ? 9 : 7;
      for (let i = 0; i < per && n < MAXB; i++) {
        let ox = (rnd() - 0.5) * 0.96, oz = (rnd() - 0.5) * 0.96;
        if (t.inner && Math.hypot(ox, oz) < 0.3) { const k = 0.3 / Math.max(0.01, Math.hypot(ox, oz)); ox *= k; oz *= k; }
        const h = (t.inner ? 0.08 : 0.12) + rnd() * 0.1;
        dummy.position.set(w.x + ox, t.top ?? 0, w.z + oz);
        dummy.rotation.set(0, rnd() * Math.PI, (rnd() - 0.5) * 0.3);
        dummy.scale.set(0.035 + rnd() * 0.025, h, 1);
        dummy.updateMatrix();
        blades.setMatrixAt(n, dummy.matrix);
        col.setRGB(0.8 + rnd() * 0.35, 0.85 + rnd() * 0.3, 0.7 + rnd() * 0.3);
        blades.setColorAt(n, col);
        n++;
      }
    }
    blades.count = n;
    blades.instanceMatrix.needsUpdate = true;
    blades.instanceColor.needsUpdate = true;
    scene.add(blades);
  }

  // pebbles on path tiles
  const pebbles = new THREE.InstancedMesh(geo('dode', 0.07, 0), triMat('rock', '#9a8a6e', { scale: 6, bump: 5, gain: 1.3, roughness: 1 }), 400);
  pebbles.castShadow = true;
  pebbles.receiveShadow = true;
  pebbles.count = 0;
  for (const t of tiles) {
    if (!t.isPath) continue;
    const w = tileToWorld(t.c, t.r);
    for (let i = 0; i < 2; i++) {
      if (pebbles.count >= 400) break;
      dummy.position.set(w.x + (rnd() - 0.5) * 0.8, -0.05, w.z + (rnd() - 0.5) * 0.8);
      dummy.rotation.set(rnd() * 3, rnd() * 3, rnd() * 3);
      dummy.scale.set(0.6 + rnd() * 0.9, 0.5, 0.6 + rnd() * 0.9);
      dummy.updateMatrix();
      pebbles.setMatrixAt(pebbles.count++, dummy.matrix);
    }
  }
  scene.add(pebbles);

  // ----- portal -----
  const portal = new THREE.Group();
  const pp = tileToWorld(PORTAL_TILE[0], PORTAL_TILE[1]);
  portal.position.set(pp.x - 0.25, -0.05, pp.z);
  scene.add(portal);
  const stone = M('#7c7a8a', { tex: 'brick', ts: 1.2, bump: 8 }), stoneDark = M('#55535f', { tex: 'rock', ts: 1.6, bump: 8 });
  for (const s of [-1, 1]) {
    put(portal, geo('box', 0.4, 1.9, 0.38), stone, 0, 0.95, s * 1.0);
    put(portal, geo('box', 0.5, 0.2, 0.5), stoneDark, 0, 0.1, s * 1.0);
    put(portal, geo('cone', 0.16, 0.4, 5), G('#b070ff', 2), 0, 2.1, s * 1.0);
  }
  put(portal, geo('box', 0.42, 0.3, 2.4), stone, 0, 1.95, 0);
  const ringMesh = put(portal, geo('torus', 0.88, 0.07, 28), G('#c28bff', 2.2), 0, 0.98, 0, 0, Math.PI / 2, 0);
  const swirl = new THREE.Mesh(
    new THREE.CircleGeometry(0.88, 32),
    new THREE.MeshBasicMaterial({ map: swirlTexture(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, side: THREE.DoubleSide }),
  );
  swirl.position.set(0, 0.98, 0);
  swirl.rotation.y = Math.PI / 2;
  portal.add(swirl);
  const portalLight = new THREE.PointLight('#a860ff', 0, 9, 2);
  portalLight.position.set(pp.x + 0.4, 1.1, pp.z);
  scene.add(portalLight);
  let surgeT = 0, beatK = 0;
  const ringBase = ringMesh.material;
  updaters.push((t, dt) => {
    surgeT = Math.max(0, surgeT - dt * 0.9);
    beatK = Math.max(0, beatK - dt * 5);
    swirl.rotation.z = t * (0.9 + surgeT * 6);
    ringMesh.rotation.z = t * 0.4 + surgeT * 3;
    const s = 1 + Math.sin(t * 3) * 0.03 + surgeT * 0.25 + beatK * 0.04;
    swirl.scale.setScalar(s);
    ringMesh.scale.setScalar(1 + surgeT * 0.12 + beatK * 0.03);
    ringBase.emissiveIntensity = 2.2 + surgeT * 4 + beatK * 1.2;
    portalLight.intensity = 6 + Math.sin(t * 3) * 1.5 + surgeT * 70 + beatK * 6;
    gemMat.emissiveIntensity = 1.8 + beatK * 1.6;
    gemMat2.emissiveIntensity = 1.8 + beatK * 1.6;
    crystalMat.emissiveIntensity = 0.9 + beatK * 0.9;
  });
  const portalPos = new THREE.Vector3(pp.x + 0.2, 0.9, pp.z);

  // ----- keep -----
  const keep = new THREE.Group();
  const kp = tileToWorld(KEEP_TILE[0], KEEP_TILE[1]);
  keep.position.set(kp.x + 0.25, 0, kp.z);
  scene.add(keep);
  const keepMats = [];
  const km = (color, o = {}) => {
    const m = M(color, { roughness: 0.85, ...o });
    keepMats.push(m);
    return m;
  };
  const wall = km('#c4bdae', { tex: 'brick', ts: 1.6, bump: 8 }), wallDark = km('#a39b8a', { tex: 'brick', ts: 1.6, bump: 8 });
  const roofBlue = km('#3b6fb8', { tex: 'shingle', ts: 2.4, bump: 7 }), wood = km('#6b4423', { tex: 'wood', ts: 4 });
  put(keep, geo('box', 1.3, 1.25, 1.7), wall, 0.05, 0.62, 0);
  for (let i = -3; i <= 3; i++) put(keep, geo('box', 0.2, 0.22, 0.2), wallDark, 0.05, 1.36, i * 0.26);
  put(keep, geo('box', 0.7, 0.9, 0.7), wallDark, 0.25, 1.65, 0);
  put(keep, geo('cone', 0.55, 0.7, 4), roofBlue, 0.25, 2.5, 0, 0, Math.PI / 4, 0);
  const flagMat = km('#d84343', { tex: 'cloth', ts: 6 });
  const flags = [];
  for (const [dx, dz] of [[-0.5, -0.95], [-0.5, 0.95], [0.6, -0.95], [0.6, 0.95]]) {
    put(keep, geo('cyl', 0.34, 0.4, 1.7, 10), wall, dx, 0.85, dz);
    put(keep, geo('cyl', 0.42, 0.36, 0.14, 10), wallDark, dx, 1.72, dz);
    put(keep, geo('cone', 0.42, 0.7, 10), roofBlue, dx, 2.15, dz);
    put(keep, geo('cyl', 0.012, 0.012, 0.45, 4), wood, dx, 2.7, dz);
    flags.push(put(keep, geo('box', 0.26, 0.15, 0.015), flagMat, dx + 0.13, 2.82, dz));
  }
  updaters.push((t) => { flags.forEach((f, i) => { f.rotation.y = Math.sin(t * 5 + i) * 0.35; f.rotation.z = Math.sin(t * 7 + i * 2) * 0.1; }); });
  put(keep, geo('box', 0.12, 0.9, 0.62), km('#2c241d', { tex: 'wood', ts: 3 }), -0.6, 0.45, 0);
  const winMat = M('#ffcf6a', { emissive: '#ffb347', emissiveIntensity: 1.8 });
  put(keep, geo('box', 0.04, 0.35, 0.3), winMat, -0.64, 0.6, 0);
  for (const dz of [-0.55, 0.55]) put(keep, geo('box', 0.04, 0.3, 0.18), M('#ffcf6a', { emissive: '#ffb347', emissiveIntensity: 1.6 }), -0.61, 1.0, dz);
  let keepFlash = 0;
  const keepWorld = new THREE.Vector3(kp.x - 0.3, 0.8, kp.z);
  updaters.push((t, dt) => {
    if (keepFlash > 0) keepFlash = Math.max(0, keepFlash - dt * 2.2);
    for (const m of keepMats) m.emissiveIntensity = keepFlash * 1.5;
  });
  for (const m of keepMats) m.emissive.set('#ff1a1a');

  // ----- clouds -----
  const cloudMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 1, flatShading: true, emissive: '#cfe0f0', emissiveIntensity: 0.35 });
  const clouds = [];
  for (let i = 0; i < 30; i++) {
    const g = new THREE.Group();
    const n = 4 + Math.floor(rnd() * 4);
    for (let k = 0; k < n; k++) {
      const m = new THREE.Mesh(geo('ico', 1, 1), cloudMat);
      const s = 1.4 + rnd() * 2.0;
      m.scale.set(s * 1.3, s * 0.75, s);
      m.position.set((k - n / 2) * 1.8 + (rnd() - 0.5), (rnd() - 0.5) * 0.6, (rnd() - 0.5) * 1.6);
      g.add(m);
    }
    const ang = rnd() * Math.PI * 2;
    const dist = 26 + rnd() * 50;
    const high = i < 6;
    g.position.set(Math.cos(ang) * dist * 1.3, high ? 6 + rnd() * 8 : -18 + rnd() * 10, Math.sin(ang) * dist);
    g.userData.speed = 0.25 + rnd() * 0.4;
    g.scale.setScalar(1 + rnd() * 0.8);
    scene.add(g);
    clouds.push(g);
  }
  updaters.push((t, dt) => {
    for (const c of clouds) {
      c.position.x += c.userData.speed * dt;
      if (c.position.x > 95) c.position.x = -95;
    }
  });

  // ----- floating rocks -----
  const floaters = [];
  const fTop = triMat('grass', '#ffffff', { scale: 0.5, bump: 5, gain: 1.0, world: true, roughness: 1 });
  for (let i = 0; i < 7; i++) {
    const g = new THREE.Group();
    const s = 0.7 + rnd() * 1.3;
    const top = new THREE.Mesh(geo('cyl', s, s * 0.9, 0.3, 7), fTop);
    const body = new THREE.Mesh(geo('cone', s * 0.9, s * 1.8, 7), triMat('rock', '#7a6a65', { scale: 0.6, bump: 8, gain: 1.4, roughness: 1 }));
    body.rotation.x = Math.PI;
    body.position.y = -0.15 - s * 0.9;
    top.castShadow = body.castShadow = true;
    g.add(top, body);
    if (rnd() < 0.7) {
      const t = new THREE.Mesh(geo('cone', 0.25 * s, 0.8 * s, 6), triMat('leaf', '#4a9a55', { scale: 2, bump: 4, roughness: 1 }));
      t.position.y = 0.55 * s;
      t.castShadow = true;
      g.add(t);
    }
    const ang = (i / 7) * Math.PI * 2 + rnd();
    const dist = 22 + rnd() * 9;
    g.position.set(Math.cos(ang) * dist * 1.25, -2 + rnd() * 6, Math.sin(ang) * dist * 0.9);
    g.userData = { base: g.position.y, ph: rnd() * 6 };
    scene.add(g);
    floaters.push(g);
  }
  updaters.push((t) => {
    for (const f of floaters) { f.position.y = f.userData.base + Math.sin(t * 0.5 + f.userData.ph) * 0.4; f.rotation.y = Math.sin(t * 0.2 + f.userData.ph) * 0.15; }
  });

  // ----- ambient motes (fireflies at night) + drifting petals -----
  const N = 140;
  const mp = new Float32Array(N * 3);
  const seeds = [];
  for (let i = 0; i < N; i++) seeds.push({ x: (rnd() - 0.5) * 30, y: 0.3 + rnd() * 3.5, z: (rnd() - 0.5) * 22, ph: rnd() * 6, sp: 0.2 + rnd() * 0.5 });
  const motesGeo = new THREE.BufferGeometry();
  motesGeo.setAttribute('position', new THREE.BufferAttribute(mp, 3));
  const motesMat = new THREE.PointsMaterial({ size: 0.2, map: dot, color: '#fff2a8', transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  const motes = new THREE.Points(motesGeo, motesMat);
  motes.frustumCulled = false;
  scene.add(motes);
  updaters.push((t) => {
    for (let i = 0; i < N; i++) {
      const s = seeds[i];
      mp[i * 3] = s.x + Math.sin(t * s.sp + s.ph) * 1.2;
      mp[i * 3 + 1] = s.y + Math.sin(t * s.sp * 1.3 + s.ph) * 0.4;
      mp[i * 3 + 2] = s.z + Math.cos(t * s.sp + s.ph) * 1.2;
    }
    motesGeo.attributes.position.needsUpdate = true;
  });
  const PN = 110;
  const pg = new THREE.BufferGeometry();
  const ppos = new Float32Array(PN * 3);
  const pseed = Array.from({ length: PN }, () => ({ x: (rnd() - 0.5) * 44, y: rnd() * 9, z: (rnd() - 0.5) * 30, ph: rnd() * 6, sp: 0.5 + rnd() * 0.6 }));
  pg.setAttribute('position', new THREE.BufferAttribute(ppos, 3));
  const petalMat = new THREE.PointsMaterial({ size: 0.16, map: dot, color: '#ffc4d8', transparent: true, opacity: 0.9, depthWrite: false });
  const petals = new THREE.Points(pg, petalMat);
  petals.frustumCulled = false;
  scene.add(petals);
  updaters.push((t, dt) => {
    for (let i = 0; i < PN; i++) {
      const s = pseed[i];
      s.y -= dt * 0.35 * s.sp; s.x += dt * 0.7 * s.sp;
      if (s.y < -0.2) { s.y = 8 + rnd() * 2; s.x = (rnd() - 0.5) * 44 - 6; s.z = (rnd() - 0.5) * 30; }
      if (s.x > 24) s.x = -24;
      ppos[i * 3] = s.x + Math.sin(t * 1.3 + s.ph) * 0.5;
      ppos[i * 3 + 1] = s.y;
      ppos[i * 3 + 2] = s.z + Math.cos(t * 1.1 + s.ph) * 0.5;
    }
    pg.attributes.position.needsUpdate = true;
  });

  // ----- birds circling high above -----
  const birds = [];
  const birdMat = new THREE.MeshBasicMaterial({ color: '#2b3040', side: THREE.DoubleSide });
  const wingG = new THREE.BufferGeometry();
  wingG.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0.12, 0, 0, -0.1, 0.55, 0.05, -0.02]), 3));
  for (let i = 0; i < 9; i++) {
    const g = new THREE.Group();
    const body = new THREE.Mesh(geo('cone', 0.05, 0.3, 4), birdMat);
    body.rotation.x = Math.PI / 2;
    g.add(body);
    const wl = new THREE.Group(), wr = new THREE.Group();
    const a = new THREE.Mesh(wingG, birdMat), b = new THREE.Mesh(wingG, birdMat);
    b.scale.x = -1;
    wl.add(a); wr.add(b);
    g.add(wl, wr);
    g.scale.setScalar(1.6);
    g.userData = { wl, wr, R: 20 + (i % 3) * 5 + rnd() * 3, y: 9 + rnd() * 6, ph: rnd() * 6.28, sp: 0.07 + rnd() * 0.04, flap: 7 + rnd() * 3 };
    scene.add(g);
    birds.push(g);
  }
  updaters.push((t) => {
    for (const b of birds) {
      const u = b.userData, a = t * u.sp + u.ph;
      b.position.set(Math.cos(a) * u.R * 1.2, u.y + Math.sin(t * 0.4 + u.ph) * 0.8, Math.sin(a) * u.R * 0.8);
      b.rotation.y = -a - Math.PI / 2 * 0 + Math.PI;
      const f = Math.sin(t * u.flap + u.ph) * 0.7 + (Math.sin(t * 0.3 + u.ph) > 0.6 ? 0 : 0.2);
      u.wl.rotation.z = f; u.wr.rotation.z = -f;
      b.visible = nightNow < 0.7;
    }
  });

  // ----- waterfall off the front rim -----
  let wfPos = null;
  {
    let best = null;
    for (const t of tiles) if (t.c >= 2 && t.c <= 6 && (!best || tileToWorld(t.c, t.r).z > tileToWorld(best.c, best.r).z)) best = t;
    const w = tileToWorld(best.c, best.r);
    wfPos = new THREE.Vector3(w.x, -0.15, w.z + 0.35);
    const fallMat = new THREE.ShaderMaterial({
      uniforms: { uTime },
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false,
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `uniform float uTime; varying vec2 vUv;
        ${NOISE_GLSL}
        void main(){
          float x = vUv.x, y = vUv.y;
          float streak = vn(vec2(x * 9.0, y * 3.0 + uTime * 2.2)) * 0.6 + vn(vec2(x * 21.0, y * 6.0 + uTime * 3.4)) * 0.4;
          float edge = smoothstep(0.0, 0.25, x) * smoothstep(1.0, 0.75, x);
          float a = edge * smoothstep(0.0, 0.05, y) * smoothstep(1.0, 0.6, y) * (0.25 + streak * 0.75);
          gl_FragColor = vec4(vec3(0.62, 0.85, 1.0) * (0.7 + streak * 0.6), a * 0.7);
        }`,
    });
    const fall = new THREE.Mesh(new THREE.PlaneGeometry(0.8, 22, 1, 1).translate(0, -11, 0), fallMat);
    fall.position.copy(wfPos);
    fall.renderOrder = 8;
    scene.add(fall);
    const rim = new THREE.Mesh(new THREE.BoxGeometry(1.0, 0.12, 0.3), triMat('rock', '#7a6a58', { scale: 2, bump: 6, roughness: 1 }));
    rim.position.set(wfPos.x, wfPos.y - 0.05, wfPos.z - 0.05);
    scene.add(rim);
  }

  // ----- mood system: target look driven by wave progress, with overrides for boss / win / lose -----
  const curMood = newMood(), tgtMood = newMood(), tmpMood = newMood();
  let progress = 0, override = null, overrideAmt = 0, nightNow = 0, moodReady = false;
  const sunDir = new THREE.Vector3();
  function progressMood(out) {
    let i = 0;
    while (i < PROGRESS.length - 2 && progress > PROGRESS[i + 1][0]) i++;
    const [p0, n0] = PROGRESS[i], [p1, n1] = PROGRESS[i + 1];
    const k = Math.min(1, Math.max(0, (progress - p0) / (p1 - p0)));
    return blendMood(out, mood(n0), mood(n1), k * k * (3 - 2 * k));
  }
  function applyMood(m) {
    const u = skyMat.uniforms;
    u.uTop.value.copy(m.top); u.uMid.value.copy(m.mid); u.uHor.value.copy(m.hor);
    u.uSunCol.value.copy(m.sunCol); u.uCloudLit.value.copy(m.cloudLit); u.uCloudDark.value.copy(m.cloudDark);
    u.uStars.value = m.stars; u.uCloud.value = m.cloud; u.uAurora.value = m.aurora;
    const el = THREE.MathUtils.degToRad(m.sunEl), az = THREE.MathUtils.degToRad(m.sunAz);
    sunDir.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el));
    u.uSunDir.value.copy(sunDir);
    sun.position.copy(sunDir).multiplyScalar(34);
    sun.color.copy(m.sunCol); sun.intensity = m.sunI;
    hemi.color.copy(m.hemiSky); hemi.groundColor.copy(m.hemiGnd); hemi.intensity = m.hemiI;
    scene.fog.color.copy(m.fog);
    seaMat.uniforms.uLit.value.copy(m.cloudLit).lerp(m.hor, 0.35);
    seaMat.uniforms.uShade.value.copy(m.cloudDark).lerp(m.mid, 0.3);
    seaMat.uniforms.uHor.value.copy(m.hor);
    seaMat.uniforms.uSunCol.value.copy(m.sunCol);
    cloudMat.color.copy(m.cloudLit); cloudMat.emissive.copy(m.cloudDark); cloudMat.emissiveIntensity = 0.35 + (1 - m.night) * 0.05;
    nightNow = m.night;
    motesMat.opacity = 0.7 + m.night * 0.3; motesMat.size = 0.18 + m.night * 0.16;
    motesMat.color.set('#fff2a8').lerp(new THREE.Color('#9dffc8'), m.night);
    fill.intensity = 0.5 * (1 - m.night * 0.6);
  }
  function retarget() {
    progressMood(tgtMood);
    if (override) blendMood(tgtMood, tgtMood, mood(override), overrideAmt);
  }
  retarget(); applyMood(tgtMood); blendMood(curMood, tgtMood, tgtMood, 0);
  updaters.push((t, dt) => {
    blendMood(curMood, curMood, tgtMood, 1 - Math.exp(-dt * (moodReady ? 0.9 : 8)));
    moodReady = true;
    applyMood(curMood);
  });

  // fireflies + waterfall spray need the fx system
  let fxAcc = 0;
  const tmpP = new THREE.Vector3();
  function emit(t, dt, fx) {
    if (!fx) return;
    fxAcc += dt;
    while (fxAcc > 0.045) {
      fxAcc -= 0.045;
      tmpP.set(wfPos.x + (Math.random() - 0.5) * 0.6, wfPos.y, wfPos.z + 0.05);
      fx.glow(tmpP, { color: '#e8f6ff', color2: '#7ac0ff', count: 1, speed: 0.2, life: 2.2, size: 0.14, size2: 0.03, gravity: 7, drag: 0.15, alpha: 0.7 });
      if (Math.random() < 0.3) fx.glow(tmpP.set(wfPos.x + (Math.random() - 0.5) * 0.9, wfPos.y + 0.05, wfPos.z + 0.2), { color: '#ffffff', color2: '#a8d8ff', count: 1, speed: 0.8, life: 0.7, size: 0.2, size2: 0.02, gravity: 2.5, alpha: 0.7, up: 0.8 });
    }
  }

  return {
    pathSet,
    blocked,
    key,
    inGrid,
    elevOf,
    heightOf: (c, r) => elevOf(c, r) * ELEV_STEP,
    canBuild: (c, r) => inGrid(c, r) && !pathSet.has(key(c, r)) && !blocked.has(key(c, r)),
    portalPos,
    keepPos: keepWorld,
    flashKeep: () => { keepFlash = 1; },
    surge: (k = 1) => { surgeT = Math.min(2, surgeT + k); },
    beat: (k = 1) => { beatK = Math.max(beatK, k); },
    // 0 (bright noon) .. 1 (starry night)
    setProgress(p) { progress = Math.min(1, Math.max(0, p)); retarget(); },
    // named override: 'crimson' (boss), 'dawn' (win), 'ember' (lose); null clears it
    setOverride(name, amt = 1) { override = name; overrideAmt = name ? amt : 0; retarget(); },
    get night() { return nightNow; },
    update(t, dt, fx) {
      uTime.value = t;
      for (const u of updaters) u(t, dt);
      emit(t, dt, fx);
    },
  };
}
