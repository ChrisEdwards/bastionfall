// Procedural textures: tileable noise-built albedo (RGB) + height (alpha) maps, and a triplanar
// material that wraps them onto any geometry (no UVs needed) with bump, roughness variation and glowing cracks.
import * as THREE from 'three';

// ------------------------------------------------------------------ noise
function hash2(x, y, s) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(s | 0, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const mod = (a, n) => ((a % n) + n) % n;
function vnoise(x, y, px, py, s) {
  const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
  const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const x0 = mod(xi, px), x1 = mod(xi + 1, px), y0 = mod(yi, py), y1 = mod(yi + 1, py);
  const a = hash2(x0, y0, s), b = hash2(x1, y0, s), c = hash2(x0, y1, s), d = hash2(x1, y1, s);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(u, v, per, oct, s) {
  let a = 0, amp = 0.5, p = per, tot = 0;
  for (let o = 0; o < oct; o++) { a += amp * vnoise(u * p, v * p, p, p, s + o * 17); tot += amp; amp *= 0.5; p *= 2; }
  return a / tot;
}
const _w = { d1: 0, d2: 0, id: 0 };
function worley(u, v, cells, s) {
  const x = u * cells, y = v * cells, xi = Math.floor(x), yi = Math.floor(y);
  let d1 = 9, d2 = 9, id = 0;
  for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
    const cx = xi + i, cy = yi + j, wx = mod(cx, cells), wy = mod(cy, cells);
    const px = cx + hash2(wx, wy, s), py = cy + hash2(wx, wy, s + 101);
    const d = Math.hypot(px - x, py - y);
    if (d < d1) { d2 = d1; d1 = d; id = hash2(wx, wy, s + 7); } else if (d < d2) d2 = d;
  }
  _w.d1 = d1 / 1; _w.d2 = d2; _w.id = id;
  return _w;
}
const sstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;
const rgb = (hex) => [parseInt(hex.slice(1, 3), 16) / 255, parseInt(hex.slice(3, 5), 16) / 255, parseInt(hex.slice(5, 7), 16) / 255];

// ------------------------------------------------------------------ recipes: (u, v, out) -> out = [r, g, b, h]
const GR_D = rgb('#2f5e1c'), GR_L = rgb('#6cae3a'), GR_Y = rgb('#8dbb45');
const SAND = rgb('#b8976a'), GROUT = rgb('#4a3a28');

function seed(k) { let h = 7; for (const c of k) h = Math.imul(h ^ c.charCodeAt(0), 16777619); return h >>> 0; }

const RECIPES = {
  grass: { size: 512, srgb: true, fn(u, v, o) {
    const n = fbm(u, v, 5, 4, 11), m = fbm(u, v, 22, 3, 5), b = fbm(u, v, 60, 2, 9);
    const t = sstep(0.25, 0.8, n);
    const k = 0.88 + 0.28 * m;
    o[0] = mix(GR_D[0], GR_L[0], t) * k + (b - 0.5) * 0.05;
    o[1] = mix(GR_D[1], GR_L[1], t) * k + (b - 0.5) * 0.08;
    o[2] = mix(GR_D[2], GR_L[2], t) * k;
    const y = sstep(0.62, 0.8, fbm(u, v, 9, 3, 33)); // sun-bleached patches
    o[0] = mix(o[0], GR_Y[0] * k, y * 0.45); o[1] = mix(o[1], GR_Y[1] * k, y * 0.45); o[2] = mix(o[2], GR_Y[2] * k, y * 0.45);
    o[3] = 0.4 + 0.4 * m + (b - 0.5) * 0.3;
  }, post(px, S) {
    // blades and a few tiny flowers
    const rnd = (() => { let a = 99; return () => { a = (Math.imul(a, 1664525) + 1013904223) >>> 0; return a / 4294967296; }; })();
    const flowers = [[1, 1, 1], [1, 0.85, 0.3], [1, 0.5, 0.6], [0.7, 0.55, 1]];
    for (let k = 0; k < 7000; k++) {
      let x = rnd() * S, y = rnd() * S;
      const len = 6 + rnd() * 12, ang = -Math.PI / 2 + (rnd() - 0.5) * 1.1, bright = rnd() < 0.5;
      const c = bright ? [0.55 + rnd() * 0.2, 0.82 + rnd() * 0.15, 0.3 + rnd() * 0.15] : [0.1 + rnd() * 0.08, 0.28 + rnd() * 0.1, 0.08];
      for (let i = 0; i < len; i++) {
        const xi = mod(Math.floor(x), S), yi = mod(Math.floor(y), S), p = (yi * S + xi) * 4, a = (1 - i / len) * 0.8;
        px[p] += (c[0] - px[p]) * a; px[p + 1] += (c[1] - px[p + 1]) * a; px[p + 2] += (c[2] - px[p + 2]) * a; px[p + 3] += (bright ? 0.25 : -0.15) * a;
        x += Math.cos(ang) * 1.0 + (rnd() - 0.5) * 0.4; y += Math.sin(ang) * 1.0;
      }
    }
    for (let k = 0; k < 46; k++) {
      const x = Math.floor(rnd() * S), y = Math.floor(rnd() * S), c = flowers[Math.floor(rnd() * 4)];
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        if (dx * dx + dy * dy > 2) continue;
        const p = (mod(y + dy, S) * S + mod(x + dx, S)) * 4;
        px[p] = c[0]; px[p + 1] = c[1]; px[p + 2] = c[2]; px[p + 3] = 0.85;
      }
    }
  } },

  cobble: { size: 512, srgb: true, fn(u, v, o) {
    const w = worley(u, v, 7, 4), edge = w.d2 - w.d1;
    const fine = fbm(u, v, 40, 3, 2), mid = fbm(u, v, 12, 3, 8);
    const st = sstep(0.025, 0.1, edge);
    const tint = 0.82 + w.id * 0.36;
    const warm = w.id > 0.6 ? 1 : 0.9;
    const k = tint * (0.88 + 0.22 * fine);
    o[0] = mix(GROUT[0] * (0.8 + mid * 0.5), SAND[0] * k * warm, st);
    o[1] = mix(GROUT[1] * (0.8 + mid * 0.5), SAND[1] * k, st);
    o[2] = mix(GROUT[2] * (0.8 + mid * 0.5), SAND[2] * k * (w.id > 0.8 ? 1.1 : 0.95), st);
    o[3] = sstep(0.0, 0.32, edge) * (0.6 + 0.4 * fine);
  } },

  dirtside: { size: 256, srgb: true, fn(u, v, o) {
    const n = fbm(u, v, 8, 4, 3), f = fbm(u, v, 48, 2, 4);
    const edge = 0.74 + 0.09 * Math.sin(u * Math.PI * 14) * vnoise(u * 9, 0.5, 9, 1, 2) + (vnoise(u * 26, 3.3, 26, 1, 5) - 0.5) * 0.08;
    if (v > edge) { // grass fringe
      const t = fbm(u, v, 30, 2, 6);
      o[0] = mix(GR_D[0], GR_L[0], t); o[1] = mix(GR_D[1], GR_L[1], t); o[2] = mix(GR_D[2], GR_L[2], t); o[3] = 0.7;
    } else {
      const dark = 0.62 + 0.4 * n + (f - 0.5) * 0.25;
      const peb = worley(u, v, 9, 21);
      const stone = peb.d1 < 0.16 ? 0.15 : 0;
      const shade = sstep(0.0, 0.7, v) * 0.45 + 0.55;
      o[0] = (0.42 + stone) * dark * shade; o[1] = (0.29 + stone) * dark * shade; o[2] = (0.19 + stone * 0.9) * dark * shade;
      o[3] = 0.3 + 0.5 * f + stone * 2;
    }
  } },

  brick: { size: 256, srgb: true, fn(u, v, o) {
    const rows = 8, cols = 4, ry = v * rows, row = Math.floor(ry);
    const rx = u * cols + (row % 2) * 0.5, col = Math.floor(rx);
    const fx = rx - col, fy = ry - row;
    const id = hash2(mod(col, cols), row, 4);
    const bx = Math.min(sstep(0, 0.07, fx), sstep(0, 0.07, 1 - fx)), by = Math.min(sstep(0, 0.1, fy), sstep(0, 0.1, 1 - fy));
    const b = bx * by, n = fbm(u, v, 24, 3, 3);
    const val = (0.72 + 0.2 * (id - 0.5) * 2 * 0.8 + 0.12 * n) * (0.9 + 0.1 * Math.sin(fy * 3));
    const k = mix(0.4, val, b);
    o[0] = k * 1.03; o[1] = k; o[2] = k * 0.96;
    o[3] = b * (0.65 + 0.3 * n);
  } },

  wood: { size: 256, srgb: true, fn(u, v, o) {
    const planks = 4, pc = Math.floor(u * planks), pf = u * planks - pc, id = hash2(pc, 1, 6);
    const grain = vnoise(u * 48, v * 3 + id * 10, 48, 3, 12), fine = vnoise(u * 160, v * 6, 160, 6, 13);
    const ring = 0.5 + 0.5 * Math.sin((grain * 7 + id * 6) * 2);
    const seam = Math.min(sstep(0, 0.045, pf), sstep(0, 0.045, 1 - pf));
    const k = (0.62 + 0.18 * id + 0.14 * ring + 0.08 * fine) * mix(0.35, 1, seam);
    o[0] = k * 1.04; o[1] = k * 0.98; o[2] = k * 0.9;
    o[3] = seam * (0.5 + 0.35 * ring);
  } },

  metal: { size: 256, srgb: true, fn(u, v, o) {
    const brush = vnoise(u * 3, v * 220, 3, 220, 5), n = fbm(u, v, 6, 3, 9);
    const sx = Math.abs(u - 0.5), sy = Math.abs(v - 0.5);
    const seam = Math.min(1, Math.min(sstep(0, 0.012, Math.abs(sx - 0.5 + 0.5) * 0 + sx), 1) * 1);
    const line = Math.min(sstep(0.0, 0.016, Math.abs(u - 0.5)), sstep(0.0, 0.016, Math.abs(v - 0.5)));
    let rivet = 0;
    for (const [cx, cy] of [[0.12, 0.12], [0.88, 0.12], [0.12, 0.88], [0.88, 0.88], [0.38, 0.38], [0.62, 0.38], [0.38, 0.62], [0.62, 0.62]]) {
      const d = Math.hypot(mod(u - cx + 0.5, 1) - 0.5, mod(v - cy + 0.5, 1) - 0.5);
      rivet = Math.max(rivet, 1 - sstep(0.012, 0.03, d));
    }
    void seam; void sy;
    const k = (0.7 + 0.2 * brush + 0.1 * n) * mix(0.45, 1, line) + rivet * 0.25;
    o[0] = k; o[1] = k; o[2] = k * 1.03;
    o[3] = line * 0.5 + rivet * 0.5 + 0.1 * brush;
  } },

  rock: { size: 256, srgb: true, fn(u, v, o) {
    const warp = fbm(u, v, 4, 3, 2);
    const band = 0.5 + 0.5 * Math.sin((v + warp * 0.35) * Math.PI * 2 * 4);
    const n = fbm(u, v, 14, 4, 8), w = worley(u, v, 6, 3), edge = w.d2 - w.d1;
    const crack = 1 - sstep(0, 0.06, edge);
    const k = (0.5 + 0.26 * n + 0.16 * band + 0.1 * w.id) * (1 - crack * 0.5);
    o[0] = k * 1.02; o[1] = k * 0.97; o[2] = k * 0.95;
    o[3] = (0.5 * n + 0.3 * band + 0.2 * sstep(0, 0.2, edge)) * (1 - crack * 0.8);
  } },

  leaf: { size: 256, srgb: true, fn(u, v, o) {
    const n = fbm(u, v, 9, 4, 3), w = worley(u, v, 18, 5);
    const spot = 1 - sstep(0.05, 0.22, w.d1);
    const k = 0.58 + 0.4 * n + spot * 0.12 * (w.id > 0.5 ? 1 : -1);
    o[0] = k * 0.98; o[1] = k * 1.04; o[2] = k * 0.92;
    o[3] = 0.4 + 0.4 * n + spot * 0.3;
  } },

  skin: { size: 256, srgb: true, fn(u, v, o) {
    const n = fbm(u, v, 10, 3, 2), w = worley(u, v, 13, 3), edge = w.d2 - w.d1;
    const line = 1 - sstep(0.0, 0.09, edge);
    const k = (0.74 + 0.28 * n) * (1 - line * 0.35) * (0.95 + 0.1 * w.id);
    o[0] = k; o[1] = k; o[2] = k;
    o[3] = sstep(0, 0.3, edge) * 0.7 + 0.3 * n;
  } },

  fur: { size: 256, srgb: true, fn(u, v, o) {
    const s1 = vnoise(u * 90, v * 7, 90, 7, 2), s2 = vnoise(u * 200, v * 14, 200, 14, 5), n = fbm(u, v, 6, 3, 4);
    const k = 0.6 + 0.26 * s1 + 0.14 * s2 + 0.12 * (n - 0.5);
    o[0] = k; o[1] = k; o[2] = k * 1.04;
    o[3] = 0.3 + 0.5 * s1 + 0.2 * s2;
  } },

  cloth: { size: 256, srgb: true, fn(u, v, o) {
    const a = 0.5 + 0.5 * Math.sin(u * Math.PI * 2 * 40) * Math.sin(v * Math.PI * 2 * 40);
    const b = 0.5 + 0.5 * Math.sin(u * Math.PI * 2 * 40 + 1.57) * Math.sin(v * Math.PI * 2 * 40 + 1.57);
    const n = fbm(u, v, 8, 3, 6);
    const k = 0.72 + 0.14 * Math.max(a, b) + 0.16 * (n - 0.5);
    o[0] = k; o[1] = k; o[2] = k;
    o[3] = 0.4 + 0.4 * Math.max(a, b);
  } },

  shingle: { size: 256, srgb: true, fn(u, v, o) {
    const rows = 6, cols = 5, ry = v * rows, row = Math.floor(ry), rx = u * cols + (row % 2) * 0.5, col = Math.floor(rx);
    const fx = rx - col, fy = ry - row, id = hash2(mod(col, cols), row, 12);
    const round = Math.hypot(fx - 0.5, Math.max(0, 0.5 - fy) * 1.1) ; // soft rounded bottoms
    const edge = sstep(0.0, 0.1, Math.min(fx, 1 - fx)) * sstep(0.0, 0.12, fy) * (1 - sstep(0.42, 0.62, round) * 0.0);
    const k = (0.62 + 0.3 * id) * mix(0.35, 1, edge) * (0.7 + 0.3 * fy);
    o[0] = k; o[1] = k; o[2] = k;
    o[3] = edge * (0.3 + 0.7 * fy);
  } },

  ice: { size: 256, srgb: true, fn(u, v, o) {
    const w = worley(u, v, 6, 8), edge = w.d2 - w.d1, n = fbm(u, v, 12, 3, 4);
    const crack = 1 - sstep(0, 0.07, edge);
    const k = 0.86 + 0.14 * n;
    o[0] = k * (1 - crack * 0.25); o[1] = k * (1 - crack * 0.12); o[2] = k;
    o[3] = (1 - crack) * (0.6 + 0.4 * n);
  } },

  magma: { size: 256, srgb: true, fn(u, v, o) {
    const w = worley(u, v, 5, 14), edge = w.d2 - w.d1, n = fbm(u, v, 12, 4, 2), f = fbm(u, v, 40, 2, 9);
    const k = 0.45 + 0.32 * n + 0.1 * f + 0.1 * w.id;
    const crack = 1 - sstep(0, 0.07, edge);
    o[0] = k * (1 - crack * 0.7); o[1] = k * (1 - crack * 0.7); o[2] = k * (1 - crack * 0.7);
    o[3] = Math.max(0, sstep(0, 0.12, edge) * (0.55 + 0.45 * n) - 0.02);
  } },

  macro: { size: 128, srgb: false, fn(u, v, o) {
    const n = fbm(u, v, 3, 4, 77);
    o[0] = o[1] = o[2] = n; o[3] = n;
  } },
};

// ------------------------------------------------------------------ texture factory
const cache = new Map();
export function tex(kind) {
  if (cache.has(kind)) return cache.get(kind);
  const R = RECIPES[kind];
  if (!R) throw new Error('unknown texture ' + kind);
  const S = R.size;
  const f = new Float32Array(S * S * 4), o = [0, 0, 0, 0];
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    R.fn((x + 0.5) / S, (y + 0.5) / S, o);
    const p = (y * S + x) * 4;
    f[p] = o[0]; f[p + 1] = o[1]; f[p + 2] = o[2]; f[p + 3] = o[3];
  }
  R.post?.(f, S);
  const px = new Uint8Array(S * S * 4);
  for (let i = 0; i < px.length; i++) px[i] = Math.max(0, Math.min(255, Math.round(f[i] * 255)));
  const t = new THREE.DataTexture(px, S, S, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.colorSpace = R.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.needsUpdate = true;
  cache.set(kind, t);
  return t;
}

// ------------------------------------------------------------------ triplanar material
export const TP_TIME = { value: 0 };
export const setTextureTime = (t) => { TP_TIME.value = t; };

function installTp(mat, cfg) {
  mat.userData.tp = cfg;
  mat.customProgramCacheKey = () => 'tp' + (cfg.glow ? 'g' : '') + (cfg.macro ? 'm' : '');
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.tpTex = { value: tex(cfg.kind) };
    shader.uniforms.tpScale = { value: cfg.scale };
    shader.uniforms.tpBump = { value: cfg.bump };
    shader.uniforms.tpGain = { value: cfg.gain };
    shader.uniforms.tpWorld = { value: cfg.world ? 1 : 0 };
    shader.uniforms.tpGlow = { value: new THREE.Color(cfg.glow || '#000000') };
    shader.uniforms.tpTime = TP_TIME;
    if (cfg.macro) shader.uniforms.tpMacro = { value: tex('macro') };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vTpPos; varying vec3 vTpNrm; uniform float tpWorld;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vec4 tpP = vec4( transformed, 1.0 ); vec3 tpN = objectNormal;
        if ( tpWorld > 0.5 ) {
          #ifdef USE_INSTANCING
            tpP = instanceMatrix * tpP; tpN = mat3( instanceMatrix ) * tpN;
          #endif
          tpP = modelMatrix * tpP; tpN = mat3( modelMatrix ) * tpN;
        }
        vTpPos = tpP.xyz; vTpNrm = tpN;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying vec3 vTpPos; varying vec3 vTpNrm;
        uniform sampler2D tpTex; uniform float tpScale, tpBump, tpGain; uniform vec3 tpGlow; uniform float tpTime;
        ${cfg.macro ? 'uniform sampler2D tpMacro;' : ''}
        vec4 triSample( vec3 p, vec3 n ) {
          vec3 w = pow( abs( n ), vec3( 4.0 ) ); w /= ( w.x + w.y + w.z + 1e-5 );
          vec4 cx = texture2D( tpTex, p.zy * tpScale ); vec4 cy = texture2D( tpTex, p.xz * tpScale ); vec4 cz = texture2D( tpTex, p.xy * tpScale );
          return cx * w.x + cy * w.y + cz * w.z;
        }`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        vec4 tpS = triSample( vTpPos, normalize( vTpNrm ) );
        diffuseColor.rgb *= tpS.rgb * tpGain;
        ${cfg.macro ? 'diffuseColor.rgb *= mix( 0.8, 1.2, texture2D( tpMacro, vTpPos.xz * 0.05 ).r );' : ''}`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = clamp( roughnessFactor * ( 0.8 + 0.4 * tpS.a ), 0.04, 1.0 );`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        {
          vec2 dH = vec2( dFdx( tpS.a ), dFdy( tpS.a ) ) * tpBump;
          vec3 sx = normalize( dFdx( - vViewPosition ) ), sy = normalize( dFdy( - vViewPosition ) );
          vec3 R1 = cross( sy, normal ), R2 = cross( normal, sx );
          float fDet = dot( sx, R1 ) * faceDirection;
          normal = normalize( abs( fDet ) * normal - sign( fDet ) * ( dH.x * R1 + dH.y * R2 ) );
        }`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        ${cfg.glow ? 'totalEmissiveRadiance += tpGlow * smoothstep( 0.3, 0.0, tpS.a ) * ( 0.75 + 0.25 * sin( tpTime * 2.4 + vTpPos.y * 4.0 ) );' : ''}`);
  };
  mat.clone = function () {
    const c = THREE.MeshStandardMaterial.prototype.clone.call(this);
    installTp(c, this.userData.tp);
    return c;
  };
  mat.needsUpdate = true;
  return mat;
}

const matCache = new Map();
// kind: texture name. Extra opts are MeshStandardMaterial props. scale = texture repeats per world/object unit.
export function triMat(kind, color = '#ffffff', { scale = 1, bump = 6, gain = 1.3, world = false, glow = null, macro = false, ...rest } = {}) {
  const key = kind + color + JSON.stringify({ scale, bump, gain, world, glow, macro, ...rest });
  if (matCache.has(key)) return matCache.get(key);
  const m = new THREE.MeshStandardMaterial({ color, roughness: 0.85, flatShading: true, ...rest });
  installTp(m, { kind, scale, bump, gain, world, glow, macro });
  matCache.set(key, m);
  return m;
}
