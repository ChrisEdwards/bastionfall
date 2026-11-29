import { GRID_W, GRID_H, MAX_ELEV, PORTAL_TILE, KEEP_TILE, mulberry32 } from './config.js';

export function tileToWorld(col, row, out = { x: 0, y: 0, z: 0 }) {
  out.x = col - GRID_W / 2 + 0.5;
  out.y = 0;
  out.z = row - GRID_H / 2 + 0.5;
  return out;
}

export function worldToTile(x, z) {
  return [Math.floor(x + GRID_W / 2), Math.floor(z + GRID_H / 2)];
}

// Polyline in world space with distance lookup.
export class Path {
  constructor(tilePoints) {
    this.pts = tilePoints.map(([c, r]) => tileToWorld(c, r));
    this.cum = [0];
    for (let i = 1; i < this.pts.length; i++) {
      const a = this.pts[i - 1], b = this.pts[i];
      this.cum.push(this.cum[i - 1] + Math.hypot(b.x - a.x, b.z - a.z));
    }
    this.length = this.cum[this.cum.length - 1];
  }

  at(d, out = {}) {
    d = Math.max(0, Math.min(this.length, d));
    let i = 1;
    while (i < this.cum.length - 1 && this.cum[i] < d) i++;
    const a = this.pts[i - 1], b = this.pts[i];
    const segLen = this.cum[i] - this.cum[i - 1] || 1;
    const t = (d - this.cum[i - 1]) / segLen;
    out.x = a.x + (b.x - a.x) * t;
    out.z = a.z + (b.z - a.z) * t;
    out.dx = (b.x - a.x) / segLen;
    out.dz = (b.z - a.z) / segLen;
    return out;
  }
}

// Integer tiles covered by an axis-aligned waypoint route.
export function rasterize(tilePoints) {
  const set = new Set();
  for (let i = 1; i < tilePoints.length; i++) {
    let [c0, r0] = tilePoints[i - 1];
    const [c1, r1] = tilePoints[i];
    const dc = Math.sign(c1 - c0), dr = Math.sign(r1 - r0);
    set.add(c0 + ',' + r0);
    while (c0 !== c1 || r0 !== r1) {
      if (c0 !== c1) c0 += dc;
      if (r0 !== r1) r0 += dr;
      set.add(c0 + ',' + r0);
    }
  }
  return set;
}

// Elevation level (0..MAX_ELEV) per grid tile: seeded hills, flat on the path and around portal/keep.
export function buildElevation(pathSet) {
  const rnd = mulberry32(5150);
  const hills = [];
  for (let i = 0; i < 9; i++) hills.push({ c: 1 + rnd() * (GRID_W - 2), r: rnd() * GRID_H, rad: 2.4 + rnd() * 2.0, p: rnd() < 0.5 ? 3.2 : 1.7 });
  const out = new Map();
  for (let r = 0; r < GRID_H; r++) {
    for (let c = 0; c < GRID_W; c++) {
      if (pathSet.has(c + ',' + r)) continue;
      if (Math.hypot(c - PORTAL_TILE[0], r - PORTAL_TILE[1]) < 3.5 || Math.hypot(c - KEEP_TILE[0], r - KEEP_TILE[1]) < 3.5) continue;
      let f = 0;
      for (const h of hills) f = Math.max(f, h.p * (1 - Math.hypot(c + 0.5 - h.c, r + 0.5 - h.r) / h.rad));
      const lv = Math.min(MAX_ELEV, Math.floor(f));
      if (lv > 0) out.set(c + ',' + r, lv);
    }
  }
  return out;
}
