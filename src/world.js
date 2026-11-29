// The floating island: terrain, decor, lighting, sky, portal and keep.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { GRID_W, GRID_H, WAYPOINTS, PORTAL_TILE, KEEP_TILE, mulberry32 } from './config.js';
import { rasterize, tileToWorld } from './path.js';
import { geo, M, G, put } from './models.js';

const hash = (a, b) => {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return s - Math.floor(s);
};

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

function skyTexture() {
  const c = document.createElement('canvas');
  c.width = 4; c.height = 256;
  const x = c.getContext('2d');
  const g = x.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, '#2f6fcf');
  g.addColorStop(0.45, '#7db8ec');
  g.addColorStop(0.8, '#cfe6f6');
  g.addColorStop(1, '#ffe6c2');
  x.fillStyle = g;
  x.fillRect(0, 0, 4, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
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

export function createWorld(scene) {
  const rnd = mulberry32(20261128);
  const pathSet = rasterize(WAYPOINTS);
  const blocked = new Set();
  const key = (c, r) => c + ',' + r;
  const inGrid = (c, r) => c >= 0 && r >= 0 && c < GRID_W && r < GRID_H;
  const updaters = [];

  // ----- sky & lights -----
  scene.background = skyTexture();
  scene.fog = new THREE.Fog('#b9dbf2', 45, 130);

  scene.add(new THREE.HemisphereLight(0xcfe8ff, 0x6a7a4a, 1.25));
  const sun = new THREE.DirectionalLight(0xfff0d4, 3.1);
  sun.position.set(-14, 24, 10);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera;
  sc.left = -19; sc.right = 19; sc.top = 14; sc.bottom = -14; sc.near = 1; sc.far = 70;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.03;
  scene.add(sun);
  scene.add(sun.target);
  const fill = new THREE.DirectionalLight(0x9ec4ff, 0.5);
  fill.position.set(14, 8, -12);
  scene.add(fill);

  // ----- tiles -----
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
  const tileGeo = new THREE.BoxGeometry(0.97, 0.6, 0.97);
  const tileMat = new THREE.MeshStandardMaterial({ roughness: 0.92, flatShading: true });
  const tileMesh = new THREE.InstancedMesh(tileGeo, tileMat, tiles.length);
  tileMesh.receiveShadow = true;
  tileMesh.castShadow = true;
  const dummy = new THREE.Object3D();
  const col = new THREE.Color();
  tiles.forEach((t, i) => {
    let top = 0;
    if (t.isPath) {
      top = -0.05;
      col.set('#c8a468').offsetHSL((hash(t.c, t.r) - 0.5) * 0.02, 0, (hash(t.r, t.c) - 0.5) * 0.06);
    } else if (t.inner) {
      col.set('#5aa84a').offsetHSL((hash(t.c, t.r) - 0.5) * 0.03, 0, (hash(t.r, t.c) - 0.5) * 0.04 + ((t.c + t.r) & 1 ? 0.012 : 0));
    } else {
      top = (hash(t.r, t.c + 9) - 0.5) * 0.16 - 0.02;
      col.set('#4a9040').offsetHSL((hash(t.c, t.r) - 0.5) * 0.04, 0, (hash(t.r, t.c) - 0.5) * 0.06 - t.d * 0.012);
    }
    const w = tileToWorld(t.c, t.r);
    dummy.position.set(w.x, top - 0.3, w.z);
    dummy.updateMatrix();
    tileMesh.setMatrixAt(i, dummy.matrix);
    tileMesh.setColorAt(i, col);
    t.top = top;
  });
  scene.add(tileMesh);

  // soil under the tiles (hides seams) and the rocky underbelly
  const R = { x: 17, z: 13 };
  const soil = new THREE.Mesh(
    new THREE.CylinderGeometry(1, 1, 0.5, 40),
    new THREE.MeshStandardMaterial({ color: '#3e2c1f', roughness: 1, flatShading: true }),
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
    const c = new THREE.Color().set('#70533a').lerp(new THREE.Color('#4c4657'), Math.min(1, t * 2.2)).lerp(new THREE.Color('#2e2a3a'), Math.max(0, t - 0.5) * 1.6);
    const j = 0.9 + hash(i, 3) * 0.2;
    rc[i * 3] = c.r * j; rc[i * 3 + 1] = c.g * j; rc[i * 3 + 2] = c.b * j;
  }
  rockGeo.setAttribute('color', new THREE.BufferAttribute(rc, 3));
  rockGeo.computeVertexNormals();
  const rock = new THREE.Mesh(rockGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, flatShading: true, side: THREE.DoubleSide }));
  rock.castShadow = true;
  scene.add(rock);

  // glowing crystals hanging off the underside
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

  // ----- decor (instanced, merged low-poly shapes) -----
  const decorMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, flatShading: true });
  const mk = (parts, mat = decorMat, max = 160) => {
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
  ]);
  const oak = mk([
    colored(geo('cyl', 0.07, 0.1, 0.4, 5), '#6e4a2a', 0, 0.2, 0),
    colored(geo('ico', 0.34, 0), '#5fae3c', 0, 0.62, 0),
    colored(geo('ico', 0.24, 0), '#7bc04a', 0.14, 0.88, 0.05),
    colored(geo('ico', 0.2, 0), '#4f9b34', -0.17, 0.5, 0.1),
  ]);
  const rocks = mk([
    colored(geo('dode', 0.3, 0), '#8c8f98', 0, 0.16, 0, 1.2, 0.7, 1),
    colored(geo('dode', 0.17, 0), '#a0a3ac', 0.25, 0.1, 0.15, 1, 0.8, 1),
  ]);
  const bush = mk([
    colored(geo('ico', 0.2, 0), '#3f9a3a', 0, 0.14, 0, 1.2, 0.8, 1.2),
    colored(geo('ico', 0.14, 0), '#55b04a', 0.17, 0.1, 0.08),
  ], decorMat, 200);
  const crystalMat = new THREE.MeshStandardMaterial({ vertexColors: true, emissive: '#5fd0ff', emissiveIntensity: 0.9, roughness: 0.3, flatShading: true });
  const crystals = mk([
    colored(geo('cone', 0.1, 0.7, 5), '#a8ecff', 0, 0.35, 0),
    colored(geo('cone', 0.07, 0.45, 5), '#8fe0ff', 0.14, 0.22, 0.05, 1, 1, 1),
    colored(geo('cone', 0.07, 0.5, 5), '#c7f4ff', -0.1, 0.25, 0.1),
  ], crystalMat, 60);
  const flowers = mk([
    colored(geo('cyl', 0.01, 0.01, 0.1, 3), '#3c8a38', 0, 0.05, 0),
    colored(geo('ico', 0.045, 0), '#ffffff', 0, 0.12, 0),
  ], decorMat, 300);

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
    if (roll < 0.35) place(pine, w.x, 0, w.z, s, tint());
    else if (roll < 0.55) place(oak, w.x, 0, w.z, s, tint());
    else if (roll < 0.85) place(rocks, w.x, 0, w.z, s * 1.4, tint());
    else place(crystals, w.x, 0, w.z, s * 1.3, tint());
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
      place(flowers, w.x + Math.cos(a) * rr, 0, w.z + Math.sin(a) * rr, 0.8 + rnd() * 0.6, palette[Math.floor(rnd() * palette.length)]);
    }
    if (rnd() < 0.2) {
      const sx = rnd() < 0.5 ? -1 : 1, sz = rnd() < 0.5 ? -1 : 1;
      place(bush, w.x + sx * 0.4, 0, w.z + sz * 0.4, 0.55 + rnd() * 0.3, tint());
    }
  }
  for (const m of [pine, oak, rocks, bush, crystals, flowers]) {
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
  }

  // pebbles on path tiles
  const pebbles = new THREE.InstancedMesh(geo('dode', 0.07, 0), new THREE.MeshStandardMaterial({ color: '#9a8a6e', flatShading: true, roughness: 1 }), 400);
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
  const stone = M('#6c6a78'), stoneDark = M('#4d4b59');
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
  let surgeT = 0;
  const ringBase = ringMesh.material;
  updaters.push((t, dt) => {
    surgeT = Math.max(0, surgeT - dt * 0.9);
    swirl.rotation.z = t * (0.9 + surgeT * 6);
    ringMesh.rotation.z = t * 0.4 + surgeT * 3;
    const s = 1 + Math.sin(t * 3) * 0.03 + surgeT * 0.25;
    swirl.scale.setScalar(s);
    ringMesh.scale.setScalar(1 + surgeT * 0.12);
    ringBase.emissiveIntensity = 2.2 + surgeT * 4;
    portalLight.intensity = 6 + Math.sin(t * 3) * 1.5 + surgeT * 70;
  });
  const portalPos = new THREE.Vector3(pp.x + 0.2, 0.9, pp.z);

  // ----- keep -----
  const keep = new THREE.Group();
  const kp = tileToWorld(KEEP_TILE[0], KEEP_TILE[1]);
  keep.position.set(kp.x + 0.25, 0, kp.z);
  scene.add(keep);
  const keepMats = [];
  const km = (color, o = {}) => {
    const m = new THREE.MeshStandardMaterial({ color, roughness: 0.85, flatShading: true, ...o });
    keepMats.push(m);
    return m;
  };
  const wall = km('#c4bdae'), wallDark = km('#a39b8a'), roofBlue = km('#3b6fb8'), wood = km('#6b4423');
  put(keep, geo('box', 1.3, 1.25, 1.7), wall, 0.05, 0.62, 0);
  for (let i = -3; i <= 3; i++) put(keep, geo('box', 0.2, 0.22, 0.2), wallDark, 0.05, 1.36, i * 0.26);
  put(keep, geo('box', 0.7, 0.9, 0.7), wallDark, 0.25, 1.65, 0);
  put(keep, geo('cone', 0.55, 0.7, 4), roofBlue, 0.25, 2.5, 0, 0, Math.PI / 4, 0);
  for (const [dx, dz] of [[-0.5, -0.95], [-0.5, 0.95], [0.6, -0.95], [0.6, 0.95]]) {
    put(keep, geo('cyl', 0.34, 0.4, 1.7, 10), wall, dx, 0.85, dz);
    put(keep, geo('cyl', 0.42, 0.36, 0.14, 10), wallDark, dx, 1.72, dz);
    put(keep, geo('cone', 0.42, 0.7, 10), roofBlue, dx, 2.15, dz);
    put(keep, geo('cyl', 0.012, 0.012, 0.45, 4), wood, dx, 2.7, dz);
    put(keep, geo('box', 0.26, 0.15, 0.015), km('#d84343'), dx + 0.13, 2.82, dz);
  }
  put(keep, geo('box', 0.12, 0.9, 0.62), km('#2c241d'), -0.6, 0.45, 0);
  put(keep, geo('box', 0.04, 0.35, 0.3), M('#ffcf6a', { emissive: '#ffb347', emissiveIntensity: 1.8 }), -0.64, 0.6, 0);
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
  for (let i = 0; i < 34; i++) {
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
  for (let i = 0; i < 7; i++) {
    const g = new THREE.Group();
    const s = 0.7 + rnd() * 1.3;
    const top = new THREE.Mesh(geo('cyl', s, s * 0.9, 0.3, 7), new THREE.MeshStandardMaterial({ color: '#4f9a42', flatShading: true }));
    const body = new THREE.Mesh(geo('cone', s * 0.9, s * 1.8, 7), new THREE.MeshStandardMaterial({ color: '#5a4a45', flatShading: true }));
    body.rotation.x = Math.PI;
    body.position.y = -0.15 - s * 0.9;
    top.castShadow = body.castShadow = true;
    g.add(top, body);
    if (rnd() < 0.7) {
      const t = new THREE.Mesh(geo('cone', 0.25 * s, 0.8 * s, 6), new THREE.MeshStandardMaterial({ color: '#2f8a45', flatShading: true }));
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
    for (const f of floaters) f.position.y = f.userData.base + Math.sin(t * 0.5 + f.userData.ph) * 0.4;
  });

  // ----- ambient motes -----
  const N = 140;
  const mp = new Float32Array(N * 3);
  const seeds = [];
  for (let i = 0; i < N; i++) {
    seeds.push({ x: (rnd() - 0.5) * 30, y: 0.3 + rnd() * 3.5, z: (rnd() - 0.5) * 22, ph: rnd() * 6, sp: 0.2 + rnd() * 0.5 });
  }
  const motesGeo = new THREE.BufferGeometry();
  motesGeo.setAttribute('position', new THREE.BufferAttribute(mp, 3));
  const motes = new THREE.Points(motesGeo, new THREE.PointsMaterial({ size: 0.13, color: '#fff2a8', transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false }));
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

  return {
    pathSet,
    blocked,
    key,
    inGrid,
    canBuild: (c, r) => inGrid(c, r) && !pathSet.has(key(c, r)) && !blocked.has(key(c, r)),
    portalPos,
    keepPos: keepWorld,
    flashKeep: () => { keepFlash = 1; },
    surge: (k = 1) => { surgeT = Math.min(2, surgeT + k); },
    update(t, dt) { for (const u of updaters) u(t, dt); },
  };
}
