// The hex island's ground: which cells exist, beveled hex-prism tiles merged into three meshes
// (grass, cobble road, mossy rim) with baked ambient occlusion, and the rocky underbelly that follows the outline.
import * as THREE from 'three';
import { HEX, ELEV_STEP, ROUTE, PORTAL_CELL, KEEP_CELL } from './config.js';
import { DIRS, EDGE_DIR, vertexAngle, cellKey, hexDist } from './hex.js';
import { cellToWorld, innerCells, isInner, routeSet, buildElevation } from './path.js';
import { tex, triMat } from './textures.js';

export const hash = (a, b) => {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return s - Math.floor(s);
};

const ROAD_TOP = -0.05;
const BOTTOM = -0.95;      // tile prisms reach down into the rock's vertical earth layer
const BEVEL = 0.05;
const R_TOP = HEX * 0.925;  // flat top face
const R_EDGE = HEX * 0.985; // outer rim (leaves a hairline groove between neighbours)

export const neighbor = (q, r, dir) => [q + DIRS[dir][0], r + DIRS[dir][1]];

// ------------------------------------------------------------------ which cells exist
export function generateCells() {
  const pathSet = routeSet();
  const elev = buildElevation(pathSet);
  const cells = new Map();
  const add = (q, r, kind, inner) => {
    const w = cellToWorld(q, r);
    const c = { q, r, x: w.x, z: w.z, kind, inner, d: 0, lv: 0, top: 0 };
    cells.set(cellKey(q, r), c);
    return c;
  };
  for (const [q, r] of innerCells()) add(q, r, pathSet.has(cellKey(q, r)) ? 'path' : 'grass', true);
  for (const [q, r] of ROUTE) if (!cells.has(cellKey(q, r))) add(q, r, 'path', false);

  // outward distance from the playable island (multi-source BFS)
  const dist = new Map();
  let frontier = [];
  for (const [k, c] of cells) if (c.inner) { dist.set(k, 0); frontier.push(c); }
  for (let d = 1; d <= 6; d++) {
    const next = [];
    for (const c of frontier) {
      for (let i = 0; i < 6; i++) {
        const [nq, nr] = neighbor(c.q, c.r, i), k = cellKey(nq, nr);
        if (dist.has(k)) continue;
        dist.set(k, d);
        next.push({ q: nq, r: nr });
      }
    }
    frontier = next;
  }
  // ragged mossy rim: 1-3 cells thick; the portal gets a rounded ledge and the road's shoulders are always kept
  const forced = (q, r) => {
    if (hexDist(q, r, PORTAL_CELL[0], PORTAL_CELL[1]) <= 2 || hexDist(q, r, KEEP_CELL[0], KEEP_CELL[1]) <= 2) return true;
    for (const [pq, pr] of ROUTE) if (!isInner(pq, pr) && hexDist(q, r, pq, pr) <= 1) return true;
    return false;
  };
  const candidates = [...dist].filter(([, d]) => d > 0).map(([k, d]) => { const [q, r] = k.split(',').map(Number); return { q, r, k, d }; });
  candidates.sort((a, b) => a.d - b.d);
  for (const { q, r, k, d } of candidates) {
    if (cells.has(k)) continue;
    const reach = 1 + Math.floor(hash(q + 3, r - 7) * 3);
    let linked = false;
    for (let i = 0; i < 6 && !linked; i++) { const [nq, nr] = neighbor(q, r, i); linked = cells.has(cellKey(nq, nr)); }
    if (forced(q, r) || (d <= reach && linked)) add(q, r, 'border', false).d = d;
  }

  // heights
  for (const c of cells.values()) {
    if (c.kind === 'path') c.top = ROAD_TOP;
    else if (c.kind === 'grass') { c.lv = elev.get(cellKey(c.q, c.r)) || 0; c.top = c.lv * ELEV_STEP; }
    else c.top = (hash(c.r, c.q + 9) - 0.5) * 0.16 - 0.02;
  }
  return { cells, pathSet };
}

// ------------------------------------------------------------------ hex prism geometry
const EDGE_NEIGHBOR = (c, k) => neighbor(c.q, c.r, EDGE_DIR[k]);

// Tile colour (a tint multiplied over the triplanar texture) per cell.
function tileTint(c, out) {
  const h1 = hash(c.q, c.r), h2 = hash(c.r, c.q);
  if (c.kind === 'path') return out.setRGB(1, 1, 1).multiplyScalar(0.9 + h2 * 0.2);
  if (c.kind === 'grass') {
    const v = 0.95 + (h2 - 0.5) * 0.1 + c.lv * 0.04;
    return out.setRGB(v * (1 + (h1 - 0.5) * 0.03), v, v * (1 - c.lv * 0.02));
  }
  const v = (0.9 + (h2 - 0.5) * 0.1) * (1 - c.d * 0.05);
  return out.setRGB(v * 0.96, v, v * 0.96);
}

function buildTileGeometry(list, byKey) {
  const topP = [], topC = [], sideP = [], sideC = [], sideU = [];
  const col = new THREE.Color();
  const vtx = (arr, x, y, z) => arr.push(x, y, z);
  const rgb = (arr, c, f) => arr.push(c.r * f, c.g * f, c.b * f);

  for (const c of list) {
    tileTint(c, col);
    // edge ambient occlusion: taller neighbours darken the near edge, lower ones leave it lit
    const ao = [];
    for (let k = 0; k < 6; k++) {
      const [nq, nr] = EDGE_NEIGHBOR(c, k), n = byKey.get(cellKey(nq, nr));
      const diff = n ? n.top - c.top : 0;
      ao.push(diff > 0.04 ? 1 - Math.min(0.4, 0.18 + diff * 0.35) : diff < -0.04 ? 1.05 : 1);
    }
    const f = (k) => (ao[(k + 5) % 6] + ao[k]) / 2; // vertex k sits between edges k-1 and k
    const centre = c.kind === 'path' ? 1.05 : 1;
    const ring = (rad, y, k) => {
      const a = vertexAngle(k % 6);
      return [c.x + Math.cos(a) * rad, y, c.z + Math.sin(a) * rad];
    };
    // top face + bevel
    for (let k = 0; k < 6; k++) {
      const k1 = (k + 1) % 6;
      const in0 = ring(R_TOP, c.top, k), in1 = ring(R_TOP, c.top, k1);
      vtx(topP, c.x, c.top, c.z); rgb(topC, col, centre);
      vtx(topP, ...in1); rgb(topC, col, f(k1));
      vtx(topP, ...in0); rgb(topC, col, f(k));
      const o0 = ring(R_EDGE, c.top - BEVEL, k), o1 = ring(R_EDGE, c.top - BEVEL, k1);
      const bf0 = f(k) * 0.88, bf1 = f(k1) * 0.88;
      // A=in0 B=in1 C=o1 D=o0 -> (A,B,D) (B,C,D)
      vtx(topP, ...in0); rgb(topC, col, f(k) * 1.04);
      vtx(topP, ...in1); rgb(topC, col, f(k1) * 1.04);
      vtx(topP, ...o0); rgb(topC, col, bf0);
      vtx(topP, ...in1); rgb(topC, col, f(k1) * 1.04);
      vtx(topP, ...o1); rgb(topC, col, bf1);
      vtx(topP, ...o0); rgb(topC, col, bf0);
    }
    // walls: an earthy upper band carrying the grass fringe, then plain dirt down to the bottom
    const y1 = c.top - BEVEL, y2 = Math.max(y1 - 0.6, BOTTOM);
    const wallShade = c.kind === 'path' ? 0.85 : 1;
    const v2 = 1 - (y1 - y2) / 0.6;
    for (let k = 0; k < 6; k++) {
      const k1 = (k + 1) % 6;
      const u0 = hash(c.q * 7 + k, c.r) * 4, u1 = u0 + 0.85;
      const quad = (ya, yb, va, vb, fa, fb) => {
        const A = ring(R_EDGE, ya, k), B = ring(R_EDGE, ya, k1), C = ring(R_EDGE, yb, k1), D = ring(R_EDGE, yb, k);
        const push = (p, u, v, fct) => { vtx(sideP, ...p); sideU.push(u, v); rgb(sideC, col, fct * wallShade); };
        push(A, u0, va, fa); push(B, u1, va, fa); push(D, u0, vb, fb);
        push(B, u1, va, fa); push(C, u1, vb, fb); push(D, u0, vb, fb);
      };
      quad(y1, y2, 1, v2, 0.8 * f(k), 0.55);
      if (y2 > BOTTOM) quad(y2, BOTTOM, 0.12, 0.02, 0.55, 0.22);
    }
  }
  const g = new THREE.BufferGeometry();
  const pos = new Float32Array(topP.length + sideP.length);
  pos.set(topP, 0); pos.set(sideP, topP.length);
  const colr = new Float32Array(topC.length + sideC.length);
  colr.set(topC, 0); colr.set(sideC, topC.length);
  const uv = new Float32Array((topP.length + sideP.length) / 3 * 2);
  uv.set(sideU, (topP.length / 3) * 2);
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(colr, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.addGroup(0, topP.length / 3, 0);
  g.addGroup(topP.length / 3, sideP.length / 3, 1);
  g.computeVertexNormals();
  return g;
}

// ------------------------------------------------------------------ build everything
export function buildTerrain(scene) {
  const { cells, pathSet } = generateCells();
  const list = [...cells.values()];

  const sideMat = new THREE.MeshStandardMaterial({ map: tex('dirtside'), roughness: 1, flatShading: true, vertexColors: true });
  const common = { scale: 0.5, bump: 7, gain: 1.0, world: true, macro: true, vertexColors: true };
  const tops = {
    grass: triMat('grass', '#ffffff', { ...common, roughness: 0.95 }),
    path: triMat('cobble', '#ffffff', { ...common, bump: 10, roughness: 0.9 }),
    border: triMat('grass', '#ffffff', { ...common, roughness: 0.95, name: 'border' }),
  };
  const meshes = [];
  for (const kind of ['grass', 'path', 'border']) {
    const sub = list.filter((c) => c.kind === kind);
    if (!sub.length) continue;
    const mesh = new THREE.Mesh(buildTileGeometry(sub, cells), [tops[kind], sideMat]);
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    scene.add(mesh);
    meshes.push(mesh);
  }

  // outline radius by angle (max tile-vertex distance per bin, dilated and softened) drives the rock underbelly
  const NB = 180;
  let R = new Float32Array(NB);
  for (const c of list) {
    for (let k = 0; k < 6; k++) {
      const a = vertexAngle(k), vx = c.x + Math.cos(a) * HEX, vz = c.z + Math.sin(a) * HEX;
      const bin = Math.floor(((Math.atan2(vz, vx) + Math.PI) / (Math.PI * 2)) * NB) % NB;
      R[bin] = Math.max(R[bin], Math.hypot(vx, vz));
    }
  }
  const dilated = new Float32Array(NB);
  for (let i = 0; i < NB; i++) { let m = 0; for (let j = -2; j <= 2; j++) m = Math.max(m, R[(i + j + NB) % NB]); dilated[i] = m; }
  R = dilated;
  for (let pass = 0; pass < 3; pass++) {
    const s = new Float32Array(NB);
    for (let i = 0; i < NB; i++) s[i] = (R[(i + NB - 1) % NB] + 2 * R[i] + R[(i + 1) % NB]) / 4;
    for (let i = 0; i < NB; i++) R[i] = Math.max(R[i], s[i]);
    R = Float32Array.from(R);
  }
  const outlineR = (angle) => {
    const f = ((angle + Math.PI) / (Math.PI * 2)) * NB;
    const i = Math.floor(f), t = f - i;
    return R[((i % NB) + NB) % NB] * (1 - t) + R[(((i + 1) % NB) + NB) % NB] * t + 0.08;
  };

  // earth ledge capping the rock where the ragged rim leaves gaps
  const pts = [];
  for (let i = 0; i < 120; i++) { const a = (i / 120) * Math.PI * 2; const r = outlineR(a); pts.push(new THREE.Vector2(Math.cos(a) * r, -Math.sin(a) * r)); }
  const cap = new THREE.Mesh(
    new THREE.ShapeGeometry(new THREE.Shape(pts)).rotateX(-Math.PI / 2),
    triMat('rock', '#6b563f', { scale: 0.3, bump: 6, gain: 1.0, world: true, roughness: 1, side: THREE.DoubleSide }),
  );
  cap.position.y = -0.3;
  cap.receiveShadow = true;
  scene.add(cap);

  // rock underbelly: a short vertical earth layer, then a jagged taper to a point
  const NA = 144, NR = 14, DEPTH = 12, Y0 = -0.28, Y1 = -1.15;
  const posA = new Float32Array((NR + 1) * NA * 3), colA = new Float32Array((NR + 1) * NA * 3);
  const cTop = new THREE.Color('#8a6a4c'), cMid = new THREE.Color('#5c5670'), cLow = new THREE.Color('#3a3450'), tmp = new THREE.Color();
  const taper = (t) => Math.pow(Math.max(0, 1 - t), 0.72);
  for (let j = 0; j <= NR; j++) {
    const t = j <= 1 ? 0 : (j - 1) / (NR - 1);
    for (let i = 0; i < NA; i++) {
      const ang = (i / NA) * Math.PI * 2;
      const n = Math.sin(ang * 5 + t * 9) * 0.5 + Math.sin(ang * 11 - t * 5) * 0.3 + hash(i, j * 3) * 0.4;
      const scale = j === 0 ? 1 : j === 1 ? 0.996 : taper(t) * (1 + n * 0.16 * Math.min(1, t * 3));
      const rad = outlineR(ang) * scale;
      const y = j === 0 ? Y0 : j === 1 ? Y1 : Y1 - t * DEPTH + (t > 0.01 && t < 0.99 ? n * 0.5 : 0);
      const p = (j * NA + i) * 3;
      posA[p] = Math.cos(ang) * rad; posA[p + 1] = y; posA[p + 2] = Math.sin(ang) * rad;
      tmp.copy(cTop).lerp(cMid, Math.min(1, t * 2.2)).lerp(cLow, Math.max(0, t - 0.5) * 1.6);
      const jit = 0.9 + hash(i, j) * 0.2;
      colA[p] = tmp.r * jit; colA[p + 1] = tmp.g * jit; colA[p + 2] = tmp.b * jit;
    }
  }
  const idx = [];
  for (let j = 0; j < NR; j++) for (let i = 0; i < NA; i++) {
    const a = j * NA + i, b = j * NA + ((i + 1) % NA), c = (j + 1) * NA + i, d = (j + 1) * NA + ((i + 1) % NA);
    idx.push(a, c, b, b, c, d);
  }
  const rockGeo = new THREE.BufferGeometry();
  rockGeo.setAttribute('position', new THREE.BufferAttribute(posA, 3));
  rockGeo.setAttribute('color', new THREE.BufferAttribute(colA, 3));
  rockGeo.setIndex(idx);
  rockGeo.computeVertexNormals();
  const rock = new THREE.Mesh(rockGeo, triMat('rock', '#ffffff', { vertexColors: true, scale: 0.26, bump: 11, gain: 1.45, world: true, roughness: 1, side: THREE.DoubleSide }));
  rock.castShadow = true;
  scene.add(rock);

  // a point on the rock's surface at angle `ang`, `t` (0..1) of the way down the taper
  const rockPoint = (ang, t, out = new THREE.Vector3()) => {
    const rad = outlineR(ang) * taper(t) * 0.97;
    return out.set(Math.cos(ang) * rad, Y1 - t * DEPTH, Math.sin(ang) * rad);
  };

  return { cells, list, pathSet, meshes, outlineR, rockPoint };
}
