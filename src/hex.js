// Hex-grid math (pointy-top hexes, axial coordinates q,r; world x = right, z = toward the camera).
// Everything here is pure (no three.js) so config.js can use it to describe the map.

export const SQ3 = Math.sqrt(3);

// The six neighbours, in turtle order: E, NE, NW, W, SW, SE. Index +1 is a 60° left (counter-clockwise on screen) turn.
export const DIRS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];

// Vertex k of a pointy-top hex sits at angle 60k-90° (vertex 0 points at -z, "up" on the map).
// Edge k runs from vertex k to k+1 and faces neighbour EDGE_DIR[k].
export const EDGE_DIR = [1, 0, 5, 4, 3, 2];
export const vertexAngle = (k) => ((60 * k - 90) * Math.PI) / 180;

export const cellKey = (q, r) => q + ',' + r;
export const hexDist = (aq, ar, bq, br) => {
  const dq = aq - bq, dr = ar - br;
  return Math.max(Math.abs(dq), Math.abs(dr), Math.abs(dq + dr));
};
// Distance from the origin in rings (the cell (0,0) is ring 0).
export const ringOf = (q, r) => hexDist(q, r, 0, 0);

export function axialToWorld(q, r, size, out = { x: 0, y: 0, z: 0 }) {
  out.x = size * SQ3 * (q + r / 2);
  out.y = 0;
  out.z = size * 1.5 * r;
  return out;
}

// Nearest cell to a world point (cube rounding).
export function worldToAxial(x, z, size) {
  const fq = ((SQ3 / 3) * x - z / 3) / size;
  const fr = ((2 / 3) * z) / size;
  let q = Math.round(fq), r = Math.round(fr), s = Math.round(-fq - fr);
  const dq = Math.abs(q - fq), dr = Math.abs(r - fr), ds = Math.abs(s + fq + fr);
  if (dq > dr && dq > ds) q = -r - s;
  else if (dr > ds) r = -q - s;
  return [q, r];
}

// Point inside a pointy-top hexagon of circumradius s centred on the origin?
export function inHex(x, z, s) {
  const ax = Math.abs(x), az = Math.abs(z);
  return ax <= (SQ3 / 2) * s && az <= s - ax / SQ3;
}

// Cells under a dense world-space polyline, as a clean chain: neighbours only, gaps bridged with hex lines,
// and a cell dropped when its two neighbours already touch (so the road never doubles back on itself).
export function traceRoute(points, size) {
  const cells = [];
  const last = () => cells[cells.length - 1];
  for (const [x, z] of points) {
    const c = worldToAxial(x, z, size) .map((v) => v + 0);
    if (!cells.length) { cells.push(c); continue; }
    const n = hexDist(last()[0], last()[1], c[0], c[1]);
    if (n === 0) continue;
    const [aq, ar] = last();
    for (let i = 1; i <= n; i++) {
      const t = i / n, fq = aq + (c[0] - aq) * t, fr = ar + (c[1] - ar) * t, fs = -fq - fr;
      let q = Math.round(fq), r = Math.round(fr);
      const s = Math.round(fs), dq = Math.abs(q - fq), dr = Math.abs(r - fr), ds = Math.abs(s - fs);
      if (dq > dr && dq > ds) q = -r - s; else if (dr > ds) r = -q - s;
      cells.push([q + 0, r + 0]);
    }
  }
  for (let again = true; again;) {
    again = false;
    for (let i = 1; i < cells.length - 1; i++) {
      if (hexDist(cells[i - 1][0], cells[i - 1][1], cells[i + 1][0], cells[i + 1][1]) <= 1) { cells.splice(i, 1); again = true; break; }
    }
  }
  return cells;
}

// Turtle walk over cells: "F3" moves 3 cells forward, "L"/"L2" turns left 60°/120°, "R" turns right.
// Returns every visited cell (start included) as [q, r].
export function turtle(start, dir, program) {
  let [q, r] = start;
  let d = dir;
  const cells = [[q, r]];
  for (const tok of program.trim().split(/\s+/)) {
    const n = parseInt(tok.slice(1) || '1', 10);
    if (tok[0] === 'F') {
      for (let i = 0; i < n; i++) { q += DIRS[d][0]; r += DIRS[d][1]; cells.push([q, r]); }
    } else if (tok[0] === 'L') d = (d + n) % 6;
    else if (tok[0] === 'R') d = (d - n + 60) % 6;
    else throw new Error('bad turtle token ' + tok);
  }
  return cells;
}
