import * as THREE from 'three';
import { HEX, MAP_RADIUS, MAP_ROWS, ROUTE, KEEP_CELL, FLY_POINTS, MAX_ELEV, mulberry32 } from './config.js';
import { axialToWorld, worldToAxial, cellKey, hexDist, ringOf } from './hex.js';

export const cellToWorld = (q, r, out) => axialToWorld(q, r, HEX, out);
export const worldToCell = (x, z) => worldToAxial(x, z, HEX);

// The playable island: a hexagon of MAP_RADIUS rings with its top and bottom corner rows trimmed.
export const isInner = (q, r) => ringOf(q, r) <= MAP_RADIUS && Math.abs(r) <= MAP_ROWS;
export function innerCells() {
  const out = [];
  for (let r = -MAP_ROWS; r <= MAP_ROWS; r++) for (let q = -MAP_RADIUS - MAP_ROWS; q <= MAP_RADIUS + MAP_ROWS; q++) if (isInner(q, r)) out.push([q, r]);
  return out;
}

// Polyline in world space with distance lookup (binary search, so hundreds of enemies stay cheap).
export class Path {
  constructor(points) {
    this.pts = points;
    this.cum = [0];
    for (let i = 1; i < this.pts.length; i++) {
      const a = this.pts[i - 1], b = this.pts[i];
      this.cum.push(this.cum[i - 1] + Math.hypot(b.x - a.x, b.z - a.z));
    }
    this.length = this.cum[this.cum.length - 1];
  }

  at(d, out = {}) {
    d = Math.max(0, Math.min(this.length, d));
    let lo = 1, hi = this.cum.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.cum[mid] < d) lo = mid + 1; else hi = mid;
    }
    const a = this.pts[lo - 1], b = this.pts[lo];
    const segLen = this.cum[lo] - this.cum[lo - 1] || 1;
    const t = (d - this.cum[lo - 1]) / segLen;
    out.x = a.x + (b.x - a.x) * t;
    out.z = a.z + (b.z - a.z) * t;
    out.dx = (b.x - a.x) / segLen;
    out.dz = (b.z - a.z) / segLen;
    return out;
  }
}

// The road as a smooth ribbon: each cell is crossed from the midpoint of the edge it enters through to the
// midpoint of the edge it leaves through, bending around the cell centre (a quadratic Bezier, which can never
// leave the hexagon). Ends at the keep's doorstep.
export function buildRoadPoints(samples = 9) {
  const cells = [...ROUTE, KEEP_CELL];
  const w = cells.map(([q, r]) => cellToWorld(q, r));
  const mid = (a, b) => ({ x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 });
  const pts = [{ x: w[0].x, z: w[0].z }];
  for (let i = 1; i < cells.length - 1; i++) {
    const a = mid(w[i - 1], w[i]), c = w[i], b = mid(w[i], w[i + 1]);
    for (let k = i === 1 ? 0 : 1; k <= samples; k++) {
      const t = k / samples, u = 1 - t;
      pts.push({ x: u * u * a.x + 2 * u * t * c.x + t * t * b.x, z: u * u * a.z + 2 * u * t * c.z + t * t * b.z });
    }
  }
  return pts;
}

export function buildRoadPath() { return new Path(buildRoadPoints()); }

// Flyers: a centripetal Catmull-Rom through the fly points.
export function buildFlyPath() {
  const curve = new THREE.CatmullRomCurve3(FLY_POINTS.map(([x, z]) => new THREE.Vector3(x, 0, z)), false, 'centripetal');
  return new Path(curve.getPoints(200).map((p) => ({ x: p.x, z: p.z })));
}

export const routeSet = () => new Set(ROUTE.map(([q, r]) => cellKey(q, r)));

// Elevation level (0..MAX_ELEV) per island cell: seeded hills; flat on the road and around the portal and keep.
export function buildElevation(pathSet) {
  const rnd = mulberry32(5150);
  const hills = [];
  for (let i = 0; i < 9; i++) {
    const a = rnd() * Math.PI * 2, d = 2 + rnd() * 6.5;
    hills.push({ x: Math.cos(a) * d * 1.2, z: Math.sin(a) * d * 0.85, rad: 2 + rnd() * 1.8, p: rnd() < 0.5 ? 3.2 : 1.7 });
  }
  const out = new Map();
  for (const [q, r] of innerCells()) {
    const k = cellKey(q, r);
    if (pathSet.has(k)) continue;
    if (hexDist(q, r, KEEP_CELL[0], KEEP_CELL[1]) <= 2) continue;
    if (ROUTE.some(([pq, pr]) => hexDist(q, r, pq, pr) <= 1)) continue; // keep the road in plain sight
    if (hexDist(q, r, ROUTE[0][0], ROUTE[0][1]) <= 3) continue;
    const w = cellToWorld(q, r);
    let f = 0;
    for (const h of hills) f = Math.max(f, h.p * (1 - Math.hypot(w.x - h.x, w.z - h.z) / h.rad));
    const lv = Math.min(MAX_ELEV, Math.floor(f));
    if (lv > 0) out.set(k, lv);
  }
  return out;
}
