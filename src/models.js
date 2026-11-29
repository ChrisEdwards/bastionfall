// Procedural low-poly 3D models for towers, enemies and thumbnails.
import * as THREE from 'three';

// ---------- caches & helpers ----------
const geoCache = new Map();
export function geo(kind, ...a) {
  const key = kind + ':' + a.join(',');
  let g = geoCache.get(key);
  if (g) return g;
  switch (kind) {
    case 'box': g = new THREE.BoxGeometry(...a); break;
    case 'cyl': g = new THREE.CylinderGeometry(a[0], a[1], a[2], a[3] ?? 8); break;
    case 'sph': g = new THREE.SphereGeometry(a[0], a[1] ?? 10, a[2] ?? 8); break;
    case 'cone': g = new THREE.ConeGeometry(a[0], a[1], a[2] ?? 8); break;
    case 'ico': g = new THREE.IcosahedronGeometry(a[0], a[1] ?? 0); break;
    case 'oct': g = new THREE.OctahedronGeometry(a[0], 0); break;
    case 'dode': g = new THREE.DodecahedronGeometry(a[0], 0); break;
    case 'torus': g = new THREE.TorusGeometry(a[0], a[1], 6, a[2] ?? 18); break;
    case 'plane': g = new THREE.PlaneGeometry(a[0], a[1]); break;
    default: throw new Error('unknown geo ' + kind);
  }
  geoCache.set(key, g);
  return g;
}

const matCache = new Map();
export function M(color, o = {}) {
  const key = color + JSON.stringify(o);
  let m = matCache.get(key);
  if (!m) {
    m = new THREE.MeshStandardMaterial({ color, roughness: 0.8, metalness: 0, flatShading: true, ...o });
    matCache.set(key, m);
  }
  return m;
}
export function G(color, intensity = 1.6, o = {}) {
  return M(color, { emissive: color, emissiveIntensity: intensity, roughness: 0.4, ...o });
}
const metal = (c) => M(c, { metalness: 0.65, roughness: 0.35 });

export function put(parent, g, mt, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) {
  const m = new THREE.Mesh(g, mt);
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, rz);
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}
function pivot(parent, x, y, z) {
  const p = new THREE.Group();
  p.position.set(x, y, z);
  parent.add(p);
  return p;
}

// ---------- towers ----------
function plinth(g, L, tint = '#8a8d98') {
  put(g, geo('cyl', 0.5, 0.57, 0.2, 10), M(tint), 0, 0.1, 0);
  put(g, geo('cyl', 0.47, 0.5, 0.05, 10), L >= 2 ? metal('#e0b84c') : M('#6b6e78'), 0, 0.225, 0);
}
function bling(g, L, topY, color, fx) {
  if (L >= 2) put(g, geo('torus', 0.5, 0.03, 20), metal('#f0c85a'), 0, 0.2, 0, Math.PI / 2);
  if (L >= 3) {
    const gem = put(g, geo('oct', 0.11), G(color, 2.2), 0, topY, 0);
    gem.scale.y = 1.5;
    fx.gem = { obj: gem, base: topY };
  }
}

const TOWER_BUILDERS = {
  archer(g, head, muzzle, L, fx) {
    plinth(g, L);
    const h = 0.5 + L * 0.12;
    put(g, geo('cyl', 0.27, 0.34, h, 8), M('#b0a28c'), 0, 0.25 + h / 2, 0);
    put(g, geo('cyl', 0.35, 0.35, 0.04, 8), M('#7a6a52'), 0, 0.25 + h * 0.5, 0);
    const top = 0.25 + h;
    put(g, geo('cyl', 0.44, 0.36, 0.12, 8), M('#7a5230'), 0, top + 0.06, 0);
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2 + Math.PI / 4;
      put(g, geo('box', 0.08, 0.2, 0.08), M('#5e3f22'), Math.cos(a) * 0.38, top + 0.2, Math.sin(a) * 0.38);
    }
    if (L >= 2) {
      // red banner
      put(g, geo('box', 0.03, 0.5, 0.03), M('#4a3320'), -0.3, 0.55, -0.3);
      put(g, geo('box', 0.2, 0.14, 0.02), M('#c4392d'), -0.2, 0.74, -0.3);
    }
    head.position.set(0, top + 0.2, 0);
    const bows = L >= 3 ? [-0.16, 0.16] : [0];
    for (const bx of bows) {
      const b = pivot(head, bx, 0, 0);
      put(b, geo('box', 0.07, 0.08, 0.55), M('#8a5a2b'), 0, 0, 0.1);
      put(b, geo('box', 0.3, 0.05, 0.06), M('#5c3b1c'), -0.14, 0, 0.36, 0, 0.45, 0);
      put(b, geo('box', 0.3, 0.05, 0.06), M('#5c3b1c'), 0.14, 0, 0.36, 0, -0.45, 0);
      put(b, geo('box', 0.4, 0.015, 0.015), M('#eee6d0'), 0, 0.01, 0.26);
      put(b, geo('box', 0.025, 0.025, 0.5), M('#d9d0b8'), 0, 0.06, 0.25);
      put(b, geo('cone', 0.04, 0.12, 4), metal('#c9ced6'), 0, 0.06, 0.55, Math.PI / 2);
    }
    muzzle.position.set(0, 0.05, 0.55);
    bling(g, L, top + 0.85, '#ffd34a', fx);
  },

  cannon(g, head, muzzle, L, fx) {
    plinth(g, L, '#7b7468');
    put(g, geo('cyl', 0.38, 0.46, 0.45, 10), M('#6b6f78'), 0, 0.43, 0);
    put(g, geo('cyl', 0.42, 0.42, 0.05, 10), M('#3a3d45'), 0, 0.5, 0);
    put(g, geo('cyl', 0.44, 0.44, 0.05, 10), M('#3a3d45'), 0, 0.3, 0);
    head.position.set(0, 0.8, 0);
    put(head, geo('box', 0.62, 0.22, 0.36), M('#4a3a2a'), 0, -0.06, -0.04);
    const r = 0.15 + L * 0.02;
    const barrels = L >= 3 ? [-0.15, 0.15] : [0];
    for (const bx of barrels) {
      put(head, geo('cyl', r, r + 0.04, 0.82, 10), metal('#2f3238'), bx, 0.04, 0.2, Math.PI / 2);
      put(head, geo('cyl', r + 0.04, r + 0.04, 0.08, 10), metal(L >= 2 ? '#d6a437' : '#555a63'), bx, 0.04, 0.6, Math.PI / 2);
      if (L >= 3) put(head, geo('cyl', r - 0.03, r - 0.03, 0.04, 10), G('#ff7a2b', 2.4), bx, 0.04, 0.63, Math.PI / 2);
    }
    put(head, geo('cyl', 0.1, 0.1, 0.5, 8), M('#3a3d45'), 0.31, -0.06, 0, 0, 0, Math.PI / 2);
    muzzle.position.set(0, 0.04, 0.68);
    bling(g, L, 1.35, '#ff9a3a', fx);
  },

  frost(g, head, muzzle, L, fx) {
    plinth(g, L, '#7b8da3');
    const ice = G('#8fe6ff', 0.8, { transparent: true, opacity: 0.92, roughness: 0.15 });
    const ice2 = G('#c9f4ff', 1.1, { transparent: true, opacity: 0.95, roughness: 0.15 });
    put(g, geo('cyl', 0.3, 0.38, 0.28, 7), M('#5d6f86'), 0, 0.34, 0);
    const c = put(g, geo('oct', 0.3), ice, 0, 0.9 + L * 0.06, 0);
    c.scale.set(0.8, 2.0 + L * 0.3, 0.8);
    for (let i = 0; i < 4 + L; i++) {
      const a = (i / (4 + L)) * Math.PI * 2 + 0.3;
      const s = put(g, geo('oct', 0.14), ice2, Math.cos(a) * 0.3, 0.5, Math.sin(a) * 0.3, 0.3 * Math.cos(a), 0, 0.3 * Math.sin(a));
      s.scale.set(0.7, 1.9 + (i % 2) * 0.5, 0.7);
    }
    head.position.set(0, 1.0 + L * 0.05, 0);
    for (let i = 0; i < 3 + L; i++) {
      const a = (i / (3 + L)) * Math.PI * 2;
      const s = put(head, geo('oct', 0.09), ice2, Math.cos(a) * 0.46, Math.sin(i * 2) * 0.12, Math.sin(a) * 0.46);
      s.scale.y = 1.7;
    }
    if (L >= 3) {
      const orb = put(head, geo('sph', 0.13, 10, 8), G('#ffffff', 2.4), 0, 0.5, 0);
      fx.gem = { obj: orb, base: 1.55 };
      orb.position.y = 0.5;
      fx.gemLocal = true;
    }
    fx.spin = head;
    muzzle.position.set(0, 0, 0);
    if (L >= 2) put(g, geo('torus', 0.5, 0.03, 20), metal('#f0c85a'), 0, 0.2, 0, Math.PI / 2);
  },

  tesla(g, head, muzzle, L, fx) {
    plinth(g, L, '#6a6f7c');
    put(g, geo('cyl', 0.2, 0.3, 0.38, 8), metal('#3c4252'), 0, 0.42, 0);
    const poleH = 0.8 + L * 0.12;
    put(g, geo('cyl', 0.07, 0.09, poleH, 6), metal('#9aa3b5'), 0, 0.5 + poleH / 2, 0);
    const copper = metal('#c7762d');
    for (let i = 0; i < 3 + L; i++) {
      const y = 0.62 + i * (poleH - 0.2) / (3 + L);
      put(g, geo('torus', 0.2 - i * 0.012, 0.035, 14), copper, 0, y, 0, Math.PI / 2);
    }
    const topY = 0.5 + poleH + 0.1;
    head.position.set(0, topY, 0);
    const orb = put(head, geo('sph', 0.15 + L * 0.03, 12, 10), G('#bcd4ff', 1.5), 0, 0.08, 0);
    fx.orb = orb;
    if (L >= 2) {
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI * 2;
        put(head, geo('cyl', 0.02, 0.02, 0.4, 5), metal('#9aa3b5'), Math.cos(a) * 0.22, -0.08, Math.sin(a) * 0.22, Math.sin(a) * 0.7, 0, -Math.cos(a) * 0.7);
        put(head, geo('sph', 0.05, 6, 5), G('#7fa8ff', 2.2), Math.cos(a) * 0.4, 0.09, Math.sin(a) * 0.4);
      }
    }
    fx.spin = head;
    muzzle.position.set(0, 0.08, 0);
    if (L >= 3) put(g, geo('torus', 0.5, 0.03, 20), metal('#f0c85a'), 0, 0.2, 0, Math.PI / 2);
  },

  ballista(g, head, muzzle, L, fx) {
    plinth(g, L, '#7d7f88');
    put(g, geo('cyl', 0.25, 0.33, 0.45, 8), M('#8f6a43'), 0, 0.45, 0);
    put(g, geo('cyl', 0.36, 0.3, 0.1, 8), M('#5c4026'), 0, 0.72, 0);
    head.position.set(0, 0.88, 0);
    const wood = L >= 3 ? metal('#d9b24a') : M('#7a4f27');
    put(head, geo('box', 0.12, 0.13, 1.05), wood, 0, 0, 0.12);
    put(head, geo('box', 0.55, 0.08, 0.1), wood, -0.34, 0, 0.5, 0, -0.38, 0);
    put(head, geo('box', 0.55, 0.08, 0.1), wood, 0.34, 0, 0.5, 0, 0.38, 0);
    put(head, geo('box', 0.95, 0.015, 0.015), M('#eee6d0'), 0, 0.02, 0.36);
    put(head, geo('cyl', 0.03, 0.03, 0.95, 6), M('#cfd3da'), 0, 0.1, 0.32, Math.PI / 2);
    put(head, geo('cone', 0.07, 0.2, 5), metal('#dfe4ec'), 0, 0.1, 0.9, Math.PI / 2);
    put(head, geo('sph', 0.04, 6, 5), G('#c8ff7a', 2.2), 0, 0.17, 0.2);
    put(head, geo('box', 0.2, 0.22, 0.18), M('#4a3a2a'), 0, -0.1, -0.2);
    muzzle.position.set(0, 0.1, 0.95);
    bling(g, L, 1.5, '#c8ff7a', fx);
  },
};

export function buildTower(type, level) {
  const group = new THREE.Group();
  const head = new THREE.Group();
  const muzzle = new THREE.Object3D();
  group.add(head);
  head.add(muzzle);
  const fx = {};
  TOWER_BUILDERS[type](group, head, muzzle, level, fx);
  return { group, head, muzzle, fx };
}

// ---------- enemies ----------
const wingGeo = (() => {
  const v = new Float32Array([
    0, 0, 0.12, 0, 0, -0.15, 0.6, 0.14, 0.14,
    0, 0, -0.15, 0.68, 0.06, -0.06, 0.6, 0.14, 0.14,
    0, 0, -0.15, 0.46, -0.02, -0.26, 0.68, 0.06, -0.06,
  ]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(v, 3));
  g.computeVertexNormals();
  return g;
})();

const ENEMY_BUILDERS = {
  grunt(rig) {
    const skin = M('#6fae3f'), dark = M('#4f8a2b'), cloth = M('#7a4b25');
    const legs = [], arms = [];
    for (const s of [-1, 1]) {
      const p = pivot(rig, s * 0.09, 0.22, 0);
      put(p, geo('box', 0.1, 0.22, 0.12), dark, 0, -0.11, 0.01);
      legs.push(p);
    }
    put(rig, geo('cyl', 0.15, 0.18, 0.3, 7), skin, 0, 0.38, 0);
    put(rig, geo('cyl', 0.19, 0.2, 0.1, 7), cloth, 0, 0.26, 0);
    put(rig, geo('sph', 0.15, 8, 6), skin, 0, 0.64, 0.03);
    put(rig, geo('cone', 0.05, 0.17, 4), skin, -0.18, 0.67, 0.0, 0, 0, Math.PI / 2 + 0.2);
    put(rig, geo('cone', 0.05, 0.17, 4), skin, 0.18, 0.67, 0.0, 0, 0, -Math.PI / 2 - 0.2);
    for (const s of [-1, 1]) put(rig, geo('sph', 0.03, 6, 4), G('#ffe14a', 1.6), s * 0.06, 0.67, 0.165);
    put(rig, geo('cone', 0.03, 0.06, 4), dark, 0, 0.62, 0.17, Math.PI / 2);
    for (const s of [-1, 1]) {
      const a = pivot(rig, s * 0.2, 0.5, 0);
      put(a, geo('box', 0.07, 0.24, 0.08), dark, 0, -0.1, 0);
      arms.push(a);
      if (s === 1) {
        put(a, geo('cyl', 0.03, 0.05, 0.3, 5), M('#6b4423'), 0, -0.22, 0.12, Math.PI / 2.6);
        put(a, geo('sph', 0.075, 6, 5), M('#5a3a1c'), 0, -0.3, 0.24);
      }
    }
    return { legs, arms, height: 0.85 };
  },

  runner(rig) {
    const fur = M('#6a6f93'), belly = M('#9498b8'), dark = M('#44486a');
    put(rig, geo('box', 0.26, 0.24, 0.62), fur, 0, 0.36, 0);
    put(rig, geo('box', 0.2, 0.08, 0.5), belly, 0, 0.26, 0);
    const head = pivot(rig, 0, 0.44, 0.38);
    put(head, geo('box', 0.2, 0.2, 0.22), fur, 0, 0, 0);
    put(head, geo('box', 0.12, 0.1, 0.18), belly, 0, -0.04, 0.17);
    put(head, geo('box', 0.05, 0.04, 0.04), M('#16161e'), 0, -0.01, 0.27);
    put(head, geo('cone', 0.05, 0.12, 4), dark, -0.07, 0.14, -0.03);
    put(head, geo('cone', 0.05, 0.12, 4), dark, 0.07, 0.14, -0.03);
    for (const s of [-1, 1]) put(head, geo('sph', 0.025, 6, 4), G('#ff3b3b', 2.2), s * 0.07, 0.03, 0.11);
    put(rig, geo('cone', 0.06, 0.32, 5), fur, 0, 0.44, -0.42, -Math.PI / 2 + 0.6);
    const legs = [];
    for (const [x, z] of [[-0.1, 0.22], [0.1, 0.22], [-0.1, -0.2], [0.1, -0.2]]) {
      const p = pivot(rig, x, 0.27, z);
      put(p, geo('box', 0.07, 0.27, 0.08), dark, 0, -0.13, 0);
      legs.push(p);
    }
    return { legs, arms: [], head, height: 0.65 };
  },

  brute(rig) {
    const skin = M('#9c4a30'), steel = metal('#8a93a3'), dark = M('#6e3622'), cloth = M('#3b3b46');
    const legs = [], arms = [];
    for (const s of [-1, 1]) {
      const p = pivot(rig, s * 0.12, 0.28, 0);
      put(p, geo('box', 0.15, 0.28, 0.17), dark, 0, -0.14, 0.01);
      put(p, geo('box', 0.17, 0.07, 0.24), cloth, 0, -0.27, 0.04);
      legs.push(p);
    }
    put(rig, geo('box', 0.5, 0.4, 0.3), skin, 0, 0.5, 0);
    put(rig, geo('box', 0.52, 0.1, 0.32), cloth, 0, 0.3, 0);
    put(rig, geo('box', 0.4, 0.28, 0.06), steel, 0, 0.55, 0.16);
    put(rig, geo('sph', 0.2, 8, 6), skin, 0, 0.83, 0.02);
    put(rig, geo('cyl', 0.16, 0.2, 0.14, 8), steel, 0, 0.93, 0.02);
    put(rig, geo('cone', 0.05, 0.24, 5), M('#e8e0c8'), -0.2, 1.0, 0.0, 0, 0, 0.8);
    put(rig, geo('cone', 0.05, 0.24, 5), M('#e8e0c8'), 0.2, 1.0, 0.0, 0, 0, -0.8);
    for (const s of [-1, 1]) {
      put(rig, geo('sph', 0.03, 6, 4), G('#ff7a3a', 1.8), s * 0.07, 0.84, 0.2);
      put(rig, geo('cone', 0.025, 0.1, 4), M('#f0e8d0'), s * 0.09, 0.74, 0.19, Math.PI);
      put(rig, geo('sph', 0.11, 7, 5), steel, s * 0.3, 0.7, 0);
      const a = pivot(rig, s * 0.32, 0.66, 0);
      put(a, geo('box', 0.12, 0.34, 0.13), skin, 0, -0.15, 0);
      arms.push(a);
      if (s === -1) put(a, geo('cyl', 0.2, 0.2, 0.04, 10), steel, -0.1, -0.2, 0.08, 0, 0, Math.PI / 2);
      else {
        put(a, geo('box', 0.04, 0.5, 0.04), M('#4a3320'), 0, -0.25, 0.12, Math.PI / 3);
        put(a, geo('box', 0.22, 0.14, 0.03), steel, 0, -0.5, 0.3, Math.PI / 3);
      }
    }
    return { legs, arms, height: 1.05, scale: 1.2 };
  },

  flyer(rig) {
    const body = M('#6a3a98'), light = M('#9a5ad6'), wingM = M('#4a2870', { side: THREE.DoubleSide });
    const b = put(rig, geo('sph', 0.18, 8, 6), body, 0, 0, 0);
    b.scale.set(1, 0.9, 1.3);
    put(rig, geo('sph', 0.12, 8, 6), light, 0, 0.05, 0.25);
    put(rig, geo('cone', 0.04, 0.14, 4), body, -0.07, 0.17, 0.25);
    put(rig, geo('cone', 0.04, 0.14, 4), body, 0.07, 0.17, 0.25);
    for (const s of [-1, 1]) put(rig, geo('sph', 0.03, 6, 4), G('#ff4d6a', 2.4), s * 0.05, 0.08, 0.35);
    put(rig, geo('cone', 0.05, 0.25, 4), body, 0, -0.03, -0.3, -Math.PI / 2 - 0.4);
    const wings = [];
    for (const s of [-1, 1]) {
      const p = pivot(rig, s * 0.12, 0.05, 0);
      const w = new THREE.Mesh(wingGeo, wingM);
      w.scale.x = s;
      w.castShadow = true;
      p.add(w);
      wings.push(p);
    }
    return { legs: [], arms: [], wings, height: 0.35, fly: true };
  },

  shaman(rig) {
    const robe = M('#1f7a5c'), trim = M('#e8d58a'), mask = M('#eee8d8');
    put(rig, geo('cone', 0.26, 0.62, 8), robe, 0, 0.32, 0);
    put(rig, geo('cyl', 0.2, 0.22, 0.05, 8), trim, 0, 0.12, 0);
    put(rig, geo('sph', 0.13, 8, 6), M('#2a9674'), 0, 0.68, 0);
    put(rig, geo('cone', 0.15, 0.22, 7), robe, 0, 0.8, -0.02);
    put(rig, geo('box', 0.12, 0.13, 0.04), mask, 0, 0.67, 0.12);
    for (const s of [-1, 1]) put(rig, geo('sph', 0.02, 5, 4), G('#7dffb8', 2.6), s * 0.03, 0.69, 0.145);
    const staff = pivot(rig, 0.26, 0.0, 0.12);
    put(staff, geo('cyl', 0.02, 0.025, 0.95, 5), M('#5a3a1c'), 0, 0.47, 0);
    const orb = put(staff, geo('sph', 0.08, 8, 6), G('#7dffb8', 2.4), 0, 1.0, 0);
    put(staff, geo('torus', 0.09, 0.015, 10), metal('#d6b24a'), 0, 0.95, 0, Math.PI / 2);
    return { legs: [], arms: [], orb, height: 0.95, float: true };
  },

  boss(rig) {
    const stone = M('#7f7566'), dark = M('#5d554a'), moss = M('#5f7d3a');
    const legs = [], arms = [];
    for (const s of [-1, 1]) {
      const p = pivot(rig, s * 0.22, 0.5, 0);
      put(p, geo('box', 0.26, 0.5, 0.3), dark, 0, -0.25, 0);
      put(p, geo('box', 0.3, 0.1, 0.38), stone, 0, -0.47, 0.04);
      legs.push(p);
    }
    put(rig, geo('box', 0.78, 0.56, 0.5), stone, 0, 0.85, 0);
    put(rig, geo('box', 0.5, 0.1, 0.4), moss, 0.1, 1.15, -0.02);
    put(rig, geo('box', 0.3, 0.06, 0.2), moss, -0.2, 0.7, 0.2);
    put(rig, geo('sph', 0.14, 10, 8), G('#ff9a3a', 2.8), 0, 0.88, 0.27);
    put(rig, geo('torus', 0.16, 0.025, 12), metal('#3a342c'), 0, 0.88, 0.26);
    put(rig, geo('box', 0.34, 0.28, 0.32), dark, 0, 1.38, 0.04);
    put(rig, geo('box', 0.07, 0.04, 0.03), G('#ff9a3a', 3), -0.08, 1.4, 0.21);
    put(rig, geo('box', 0.07, 0.04, 0.03), G('#ff9a3a', 3), 0.08, 1.4, 0.21);
    for (const [x, z, h] of [[-0.25, -0.2, 0.5], [0.2, -0.22, 0.38], [0.0, -0.26, 0.6]]) {
      put(rig, geo('cone', 0.08, h, 5), G('#ffb04a', 1.8), x, 1.25 + h / 2 - 0.1, z, -0.25, 0, 0);
    }
    for (const s of [-1, 1]) {
      put(rig, geo('ico', 0.2), stone, s * 0.52, 1.1, 0);
      put(rig, geo('cone', 0.06, 0.28, 5), G('#ffb04a', 1.8), s * 0.55, 1.34, 0);
      const a = pivot(rig, s * 0.54, 1.02, 0);
      put(a, geo('box', 0.22, 0.62, 0.24), dark, 0, -0.3, 0);
      put(a, geo('ico', 0.2), stone, 0, -0.68, 0.02);
      arms.push(a);
    }
    return { legs, arms, height: 1.65, scale: 1.25 };
  },
};

export function buildEnemy(type) {
  const group = new THREE.Group();
  const rig = new THREE.Group();
  group.add(rig);
  const data = ENEMY_BUILDERS[type](rig);
  if (data.scale) rig.scale.setScalar(data.scale);
  const height = data.height * (data.scale || 1);
  const shell = new THREE.Mesh(
    geo('ico', 1, 1),
    M('#bfefff', { transparent: true, opacity: 0.38, emissive: '#6fd8ff', emissiveIntensity: 0.6, depthWrite: false }),
  );
  shell.scale.set(height * 0.55, height * 0.6, height * 0.55);
  shell.position.y = height * 0.5;
  shell.visible = false;
  group.add(shell);
  return { group, rig, shell, height, ...data };
}

export function animateEnemy(e, phase, t) {
  const a = e.anim;
  const s = Math.sin(phase);
  if (e.type === 'runner') {
    a.legs[0].rotation.x = s * 0.9;
    a.legs[1].rotation.x = Math.sin(phase + 0.5) * 0.9;
    a.legs[2].rotation.x = -s * 0.9;
    a.legs[3].rotation.x = -Math.sin(phase + 0.5) * 0.9;
    a.rig.position.y = Math.abs(Math.sin(phase * 0.5)) * 0.05;
    a.rig.rotation.x = Math.sin(phase * 0.5) * 0.06;
  } else if (e.type === 'flyer') {
    const f = Math.sin(t * 14 + e.id) * 0.8;
    a.wings[0].rotation.z = f;
    a.wings[1].rotation.z = -f;
    a.rig.position.y = Math.sin(t * 3 + e.id) * 0.06;
    a.rig.rotation.x = 0.15;
  } else if (e.type === 'shaman') {
    a.rig.position.y = 0.06 + Math.sin(t * 3 + e.id) * 0.05;
    a.rig.rotation.z = Math.sin(phase * 0.5) * 0.05;
    a.orb.scale.setScalar(1 + Math.sin(t * 6 + e.id) * 0.12);
  } else {
    a.legs[0].rotation.x = s * 0.7;
    a.legs[1].rotation.x = -s * 0.7;
    a.arms[0].rotation.x = -s * 0.6;
    a.arms[1].rotation.x = s * 0.6;
    const k = e.type === 'boss' ? 0.04 : 0.03;
    a.rig.position.y = Math.abs(s) * k;
    a.rig.rotation.z = s * (e.type === 'boss' ? 0.04 : 0.06);
  }
}

// ---------- thumbnails (offscreen 3D renders used as UI icons) ----------
export function renderThumbnails(items, size = 192) {
  const canvas = document.createElement('canvas');
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(size, size, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xcfe6ff, 0x6a5a3a, 1.5));
  const sun = new THREE.DirectionalLight(0xfff0d8, 2.8);
  sun.position.set(2.5, 4, 3);
  scene.add(sun);
  const rim = new THREE.DirectionalLight(0x88b8ff, 1.2);
  rim.position.set(-3, 2, -3);
  scene.add(rim);
  const cam = new THREE.PerspectiveCamera(30, 1, 0.1, 50);
  const out = [];
  for (const it of items) {
    scene.add(it.object);
    const [cx, cy, cz] = it.cam || [1.7, 1.5, 2.1];
    const [tx, ty, tz] = it.target || [0, 0.55, 0];
    cam.position.set(cx, cy, cz);
    cam.lookAt(tx, ty, tz);
    renderer.render(scene, cam);
    out.push(canvas.toDataURL('image/png'));
    scene.remove(it.object);
  }
  renderer.dispose();
  renderer.forceContextLoss();
  return out;
}
