// Static game data: map, towers, enemies, waves.
import { traceRoute } from './hex.js';

export const MAX_WAVES = 30;
export const START_GOLD = 240;
export const START_LIVES = 20;
export const SELL_RATIO = 0.7;

// Hex island (pointy-top hexes, axial coords q,r). HEX is the circumradius in world units.
// The playable island is every cell within MAP_RADIUS rings of the keep, clipped to MAP_ROWS rows above/below it.
export const HEX = 0.7;
export const MAP_RADIUS = 7;
export const MAP_ROWS = 6;

// Terrain elevation: grass hexes can be raised up to MAX_ELEV steps. Towers on high ground see further.
export const MAX_ELEV = 2;
export const ELEV_STEP = 0.4;           // world height of one step
export const ELEV_RANGE_BONUS = 0.15;   // +15% tower range per step

// The ground road is a winding river: flat out of the portal ledge on the west, four sweeping bends across the
// island, then flat again into the keep on the east edge. It is a damped sine traced onto the hex grid.
const X_PORTAL = -10.9, X_KEEP = 8.2;
const wave = (amp, period, lead, step) => {
  const pts = [];
  for (let x = X_PORTAL; x <= X_KEEP + 1e-6; x += step) {
    const u = x - X_PORTAL;
    const env = Math.min(1, Math.max(0, (u - lead) / 2.6), (X_KEEP - x) / 3.2);
    pts.push([x, amp * env * Math.sin((2 * Math.PI * u) / period)]);
  }
  return pts;
};
export const KEEP_CELL = [7, 0];
export const ROUTE = traceRoute(wave(-5.6, 8.8, 2.2, 0.05), HEX).filter(([q, r]) => q !== KEEP_CELL[0] || r !== KEEP_CELL[1]);
export const PORTAL_CELL = ROUTE[0];
// Enemy speed is scaled by road length against these reference lengths (the original map's), so a shorter
// road does not mean a harder game.
export const REF_ROAD_LENGTH = 49;
export const REF_FLY_LENGTH = 25;
// Flyers ignore the road and swoop over the island on a lazier, shallower wave (world x,z).
export const FLY_POINTS = wave(3.6, 11, 1.5, 2.4);

export const TOWERS = {
  archer: {
    name: 'Archer Tower',
    blurb: 'Quick, reliable fire. Hits ground and air.',
    cost: 50, key: '1', air: true, accent: '#e8b04a',
    levels: [
      { dmg: 9, rate: 1.7, range: 3.7, shots: 1 },
      { dmg: 15, rate: 2.1, range: 4.0, shots: 1, cost: 45 },
      { dmg: 22, rate: 2.7, range: 4.4, shots: 2, cost: 95 },
    ],
  },
  cannon: {
    name: 'Mortar',
    blurb: 'Heavy shells with splash damage. Ground only.',
    cost: 100, key: '2', air: false, accent: '#ff8a3d',
    levels: [
      { dmg: 32, rate: 0.55, range: 3.5, splash: 1.1 },
      { dmg: 52, rate: 0.62, range: 3.8, splash: 1.3, cost: 85 },
      { dmg: 88, rate: 0.7, range: 4.1, splash: 1.65, cost: 160 },
    ],
  },
  frost: {
    name: 'Frost Spire',
    blurb: 'Pulses slow every enemy in range. Hits air too.',
    cost: 80, key: '3', air: true, accent: '#6fd8ff',
    levels: [
      { dmg: 3, rate: 0.8, range: 2.7, slow: 0.4, dur: 2.0 },
      { dmg: 7, rate: 0.9, range: 3.0, slow: 0.52, dur: 2.4, cost: 65 },
      { dmg: 14, rate: 1.0, range: 3.3, slow: 0.64, dur: 3.0, cost: 115 },
    ],
  },
  tesla: {
    name: 'Tesla Coil',
    blurb: 'Chain lightning leaps between enemies.',
    cost: 130, key: '4', air: true, accent: '#9ab8ff',
    levels: [
      { dmg: 16, rate: 1.0, range: 3.0, chains: 3 },
      { dmg: 27, rate: 1.1, range: 3.3, chains: 4, cost: 105 },
      { dmg: 42, rate: 1.3, range: 3.6, chains: 6, cost: 190 },
    ],
  },
  ballista: {
    name: 'Ballista',
    blurb: 'Huge range. Armor-piercing bolts skewer whole lines.',
    cost: 160, key: '5', air: true, accent: '#c8ff7a',
    levels: [
      { dmg: 70, rate: 0.45, range: 6.5, crit: 0.15 },
      { dmg: 120, rate: 0.5, range: 7.3, crit: 0.25, cost: 135 },
      { dmg: 210, rate: 0.55, range: 8.2, crit: 0.35, cost: 250 },
    ],
  },
};

export const ENEMIES = {
  grunt: { name: 'Goblin', hp: 40, speed: 1.1, armor: 0, reward: 5, leak: 1, flying: false, color: '#6fae3f', hpBar: 0.95 },
  runner: { name: 'Dire Wolf', hp: 28, speed: 2.0, armor: 0, reward: 5, leak: 1, flying: false, color: '#6a6f93', hpBar: 0.8 },
  brute: { name: 'Orc Brute', hp: 230, speed: 0.78, armor: 3, reward: 15, leak: 2, flying: false, color: '#b5593a', hpBar: 1.5 },
  flyer: { name: 'Gloom Bat', hp: 62, speed: 1.5, armor: 0, reward: 9, leak: 1, flying: true, color: '#9a5ad6', hpBar: 1.9 },
  shaman: { name: 'Shaman', hp: 95, speed: 0.95, armor: 0, reward: 13, leak: 1, flying: false, color: '#3ec28f', hpBar: 1.3, heals: true },
  boss: { name: 'Stone Colossus', hp: 1500, speed: 0.5, armor: 6, reward: 160, leak: 10, flying: false, color: '#c9803a', hpBar: 2.9, boss: true },
};

export function hpScale(n) {
  const w = n - 1;
  return 1 + 0.22 * w + 0.026 * w * w;
}

// Returns an ordered list of spawn events [{t, type}] for wave n (1-based), t in seconds from wave start.
export function makeWave(n) {
  const groups = [];
  groups.push({ type: 'grunt', count: 5 + Math.floor(n * 1.4), gap: Math.max(0.35, 0.95 - n * 0.025), delay: 0 });
  if (n >= 3 && n % 2 === 1) groups.push({ type: 'runner', count: 3 + Math.floor(n * 0.9), gap: 0.4, delay: 2.5 });
  if (n >= 5) groups.push({ type: 'brute', count: Math.floor((n - 2) / 3) + (n % 2 === 0 ? 1 : 0), gap: 1.7, delay: 3 });
  if (n >= 7 && n % 2 === 0) groups.push({ type: 'flyer', count: 3 + Math.floor(n / 2), gap: 0.75, delay: 2 });
  if (n >= 9 && n % 3 === 0) groups.push({ type: 'shaman', count: 1 + Math.floor((n - 9) / 5), gap: 2.0, delay: 2 });
  if (n % 10 === 0) groups.push({ type: 'boss', count: n / 10, gap: 8, delay: 4 });
  const events = [];
  let cursor = 0;
  for (const g of groups) {
    cursor += g.delay;
    for (let i = 0; i < g.count; i++) {
      events.push({ t: cursor, type: g.type });
      cursor += g.gap;
    }
  }
  events.sort((a, b) => a.t - b.t);
  return events;
}

export function waveSummary(n) {
  const counts = {};
  for (const e of makeWave(n)) counts[e.type] = (counts[e.type] || 0) + 1;
  return counts;
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
