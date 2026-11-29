// Visual effects: chips, glow/smoke point sprites, gibs, rings, domes, bolts, scorch decals,
// flash lights, floating text, trauma-based screen shake.
import * as THREE from 'three';

const MAX_P = 2600;
const MAX_GLOW = 5000;
const MAX_SMOKE = 1400;
const MAX_GIBS = 520;
const MAX_DECALS = 60;
const LIGHTS = 3;

const rnd = Math.random;
const lerp = (a, b, k) => a + (b - a) * k;

// ---------- soft point-sprite particle system (additive glow or normal-blended smoke) ----------
const POINT_VS = `
attribute float aSize; attribute vec4 aColor; varying vec4 vColor; uniform float uScale;
void main() {
  vColor = aColor;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  gl_PointSize = clamp(aSize * uScale / max(0.1, -mv.z), 0.0, 300.0);
  gl_Position = projectionMatrix * mv;
}`;
const POINT_FS = `
varying vec4 vColor; uniform float uSoft;
void main() {
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c) * 2.0;
  if (d > 1.0) discard;
  float a = pow(1.0 - d, uSoft);
  gl_FragColor = vec4(vColor.rgb, vColor.a * a);
}`;

class PointSystem {
  constructor(scene, max, additive, soft) {
    this.max = max;
    this.n = 0;
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.life = new Float32Array(max);
    this.maxLife = new Float32Array(max);
    this.s0 = new Float32Array(max);
    this.s1 = new Float32Array(max);
    this.grav = new Float32Array(max);
    this.drag = new Float32Array(max);
    this.alpha = new Float32Array(max);
    this.pw = new Float32Array(max);
    this.c0 = new Float32Array(max * 3);
    this.c1 = new Float32Array(max * 3);
    const geom = new THREE.BufferGeometry();
    this.aPos = new THREE.BufferAttribute(new Float32Array(max * 3), 3).setUsage(THREE.DynamicDrawUsage);
    this.aCol = new THREE.BufferAttribute(new Float32Array(max * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.aSize = new THREE.BufferAttribute(new Float32Array(max), 1).setUsage(THREE.DynamicDrawUsage);
    geom.setAttribute('position', this.aPos);
    geom.setAttribute('aColor', this.aCol);
    geom.setAttribute('aSize', this.aSize);
    geom.setDrawRange(0, 0);
    this.uniforms = { uScale: { value: 800 }, uSoft: { value: soft } };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms, vertexShader: POINT_VS, fragmentShader: POINT_FS,
      transparent: true, depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(geom, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 30 : 25;
    scene.add(this.points);
  }

  emit(x, y, z, vx, vy, vz, o) {
    if (this.n >= this.max) return;
    const k = this.n++;
    this.pos[k * 3] = x; this.pos[k * 3 + 1] = y; this.pos[k * 3 + 2] = z;
    this.vel[k * 3] = vx; this.vel[k * 3 + 1] = vy; this.vel[k * 3 + 2] = vz;
    this.life[k] = this.maxLife[k] = o.life;
    this.s0[k] = o.s0; this.s1[k] = o.s1;
    this.grav[k] = o.grav; this.drag[k] = o.drag;
    this.alpha[k] = o.a; this.pw[k] = o.pw;
    const a = o.c0, b = o.c1;
    this.c0[k * 3] = a.r; this.c0[k * 3 + 1] = a.g; this.c0[k * 3 + 2] = a.b;
    this.c1[k * 3] = b.r; this.c1[k * 3 + 1] = b.g; this.c1[k * 3 + 2] = b.b;
  }

  swap(i, l) {
    for (let c = 0; c < 3; c++) {
      this.pos[i * 3 + c] = this.pos[l * 3 + c];
      this.vel[i * 3 + c] = this.vel[l * 3 + c];
      this.c0[i * 3 + c] = this.c0[l * 3 + c];
      this.c1[i * 3 + c] = this.c1[l * 3 + c];
    }
    this.life[i] = this.life[l]; this.maxLife[i] = this.maxLife[l];
    this.s0[i] = this.s0[l]; this.s1[i] = this.s1[l];
    this.grav[i] = this.grav[l]; this.drag[i] = this.drag[l];
    this.alpha[i] = this.alpha[l]; this.pw[i] = this.pw[l];
  }

  update(dt, scale) {
    this.uniforms.uScale.value = scale;
    for (let i = 0; i < this.n; i++) {
      this.life[i] -= dt;
      if (this.life[i] <= 0) {
        this.swap(i, --this.n);
        i--;
        continue;
      }
      const d = Math.max(0, 1 - this.drag[i] * dt);
      this.vel[i * 3] *= d;
      this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * d - this.grav[i] * dt;
      this.vel[i * 3 + 2] *= d;
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
    }
    const P = this.aPos.array, C = this.aCol.array, S = this.aSize.array;
    for (let i = 0; i < this.n; i++) {
      const k = 1 - this.life[i] / this.maxLife[i];
      P[i * 3] = this.pos[i * 3]; P[i * 3 + 1] = this.pos[i * 3 + 1]; P[i * 3 + 2] = this.pos[i * 3 + 2];
      S[i] = lerp(this.s0[i], this.s1[i], k);
      C[i * 4] = lerp(this.c0[i * 3], this.c1[i * 3], k);
      C[i * 4 + 1] = lerp(this.c0[i * 3 + 1], this.c1[i * 3 + 1], k);
      C[i * 4 + 2] = lerp(this.c0[i * 3 + 2], this.c1[i * 3 + 2], k);
      C[i * 4 + 3] = this.alpha[i] * Math.min(1, k * 14) * Math.pow(1 - k, this.pw[i]);
    }
    this.points.geometry.setDrawRange(0, this.n);
    this.aPos.needsUpdate = this.aCol.needsUpdate = this.aSize.needsUpdate = true;
  }

  clear() { this.n = 0; this.points.geometry.setDrawRange(0, 0); }
}

const DOME_VS = `varying vec3 vN; varying vec3 vV;
void main(){ vec4 mv = modelViewMatrix * vec4(position,1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); gl_Position = projectionMatrix * mv; }`;
const DOME_FS = `varying vec3 vN; varying vec3 vV; uniform vec3 uColor; uniform float uOpacity;
void main(){ float f = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.2); gl_FragColor = vec4(uColor * (0.5 + f), (0.15 + f) * uOpacity); }`;

function scorchTexture() {
  const s = 128;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  g.addColorStop(0, 'rgba(10,6,4,0.78)');
  g.addColorStop(0.55, 'rgba(18,12,8,0.5)');
  g.addColorStop(1, 'rgba(18,12,8,0)');
  x.fillStyle = g;
  x.fillRect(0, 0, s, s);
  for (let i = 0; i < 26; i++) {
    const a = rnd() * Math.PI * 2, r = s * (0.18 + rnd() * 0.22);
    const gr = x.createRadialGradient(s / 2 + Math.cos(a) * r, s / 2 + Math.sin(a) * r, 0, s / 2 + Math.cos(a) * r, s / 2 + Math.sin(a) * r, 10 + rnd() * 12);
    gr.addColorStop(0, 'rgba(10,6,4,0.35)');
    gr.addColorStop(1, 'rgba(10,6,4,0)');
    x.fillStyle = gr;
    x.fillRect(0, 0, s, s);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

// irregular ichor splat with satellite droplets; tinted per enemy via material colour
function splatTexture() {
  const s = 128;
  const c = document.createElement('canvas');
  c.width = c.height = s;
  const x = c.getContext('2d');
  x.fillStyle = '#fff';
  x.beginPath();
  for (let i = 0; i <= 28; i++) {
    const a = (i / 28) * Math.PI * 2, r = s * (0.17 + rnd() * 0.09 + (i % 4 === 0 ? 0.1 : 0));
    const px = s / 2 + Math.cos(a) * r, py = s / 2 + Math.sin(a) * r;
    if (i === 0) x.moveTo(px, py); else x.lineTo(px, py);
  }
  x.closePath(); x.fill();
  for (let i = 0; i < 18; i++) {
    const a = rnd() * Math.PI * 2, r = s * (0.28 + rnd() * 0.18), rr = 1.5 + rnd() * 5;
    x.beginPath(); x.arc(s / 2 + Math.cos(a) * r, s / 2 + Math.sin(a) * r, rr, 0, Math.PI * 2); x.fill();
    x.lineWidth = rr * 0.7; x.strokeStyle = '#fff'; x.beginPath(); x.moveTo(s / 2 + Math.cos(a) * r * 0.55, s / 2 + Math.sin(a) * r * 0.55); x.lineTo(s / 2 + Math.cos(a) * r, s / 2 + Math.sin(a) * r); x.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class FX {
  constructor(scene, camera, domParent) {
    this.scene = scene;
    this.camera = camera;
    this.dom = domParent;
    this.time = 0;

    // chips (hard-edged confetti-like shards)
    const g = new THREE.OctahedronGeometry(0.5, 0);
    const m = new THREE.MeshBasicMaterial({ toneMapped: false });
    this.mesh = new THREE.InstancedMesh(g, m, MAX_P);
    this.mesh.frustumCulled = false;
    this.mesh.count = 0;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_P * 3), 3);
    this.mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
    scene.add(this.mesh);
    this.p = {
      n: 0,
      pos: new Float32Array(MAX_P * 3), vel: new Float32Array(MAX_P * 3),
      life: new Float32Array(MAX_P), max: new Float32Array(MAX_P), size: new Float32Array(MAX_P),
      grav: new Float32Array(MAX_P), drag: new Float32Array(MAX_P), col: new Float32Array(MAX_P * 3),
    };
    this._m = new THREE.Matrix4();
    this._c = new THREE.Color();
    this._c2 = new THREE.Color();
    this._q = new THREE.Quaternion();
    this._e = new THREE.Euler();
    this._s = new THREE.Vector3();
    this._pv = new THREE.Vector3();

    // glow + smoke sprites
    this.glowSys = new PointSystem(scene, MAX_GLOW, true, 1.6);
    this.smokeSys = new PointSystem(scene, MAX_SMOKE, false, 0.9);

    // gibs: lit chunky cubes with physics
    this.gibMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial({ flatShading: true }), MAX_GIBS);
    this.gibMesh.frustumCulled = false;
    this.gibMesh.count = 0;
    this.gibMesh.castShadow = true;
    this.gibMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.gibMesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_GIBS * 3), 3);
    scene.add(this.gibMesh);
    this.gibs = [];

    // shared geometry
    this.ringGeo = new THREE.RingGeometry(0.86, 1, 48);
    this.ringGeo.rotateX(-Math.PI / 2);
    this.discGeo = new THREE.CircleGeometry(1, 40).rotateX(-Math.PI / 2);
    this.boltGeo = new THREE.CylinderGeometry(1, 1, 1, 5, 1, true);
    this.boltGeo.translate(0, 0.5, 0);
    this.boltGeo.rotateX(Math.PI / 2);
    this.domeGeo = new THREE.SphereGeometry(1, 28, 16, 0, Math.PI * 2, 0, Math.PI / 2);
    this.pillarGeo = new THREE.CylinderGeometry(1, 1, 1, 24, 1, true).translate(0, 0.5, 0);
    this.scorchTex = scorchTexture();
    this.splatTex = splatTexture();
    this.decals = [];

    this.timed = [];
    this.texts = [];

    // pooled flash lights
    this.lights = [];
    for (let i = 0; i < LIGHTS; i++) {
      const l = new THREE.PointLight('#ffffff', 0, 14, 2);
      l.userData = { t: 0, life: 1, peak: 0 };
      scene.add(l);
      this.lights.push(l);
    }

    // screen-shake state
    this.trauma = 0;
    this.shakeOff = new THREE.Vector3();
    this.roll = 0;
    this._v = new THREE.Vector3();
  }

  // ---------- low-level emitters ----------
  glow(pos, o = {}) {
    const { color = '#ffffff', color2 = null, count = 1, speed = 1, life = 0.5, size = 0.3, size2 = 0, gravity = 0, drag = 1.5, up = 0, spread = 0, alpha = 1, pw = 1.2, dir = null, cone = 1 } = o;
    this._c.set(color);
    this._c2.set(color2 || color);
    for (let i = 0; i < count; i++) {
      let vx, vy, vz;
      if (dir) {
        vx = dir.x + (rnd() - 0.5) * cone; vy = dir.y + (rnd() - 0.5) * cone; vz = dir.z + (rnd() - 0.5) * cone;
        const l = Math.hypot(vx, vy, vz) || 1;
        const sp = speed * (0.4 + rnd() * 0.6);
        vx = vx / l * sp; vy = vy / l * sp; vz = vz / l * sp;
      } else {
        const a = rnd() * Math.PI * 2, e = rnd() * 2 - 1, r = Math.sqrt(1 - e * e);
        const sp = speed * (0.3 + rnd() * 0.7);
        vx = Math.cos(a) * r * sp; vy = e * sp + up * sp; vz = Math.sin(a) * r * sp;
      }
      this.glowSys.emit(
        pos.x + (rnd() - 0.5) * spread, pos.y + (rnd() - 0.5) * spread, pos.z + (rnd() - 0.5) * spread,
        vx, vy, vz,
        { life: life * (0.6 + rnd() * 0.8), s0: size * (0.7 + rnd() * 0.6), s1: size2, grav: gravity, drag, a: alpha, pw, c0: this._c, c1: this._c2 },
      );
    }
  }

  smoke(pos, o = {}) {
    const { color = '#6a6560', color2 = null, count = 1, speed = 0.8, life = 1.0, size = 0.3, size2 = 1.0, gravity = -0.6, drag = 1.2, spread = 0.1, alpha = 0.5, up = 0.4 } = o;
    this._c.set(color);
    this._c2.set(color2 || color);
    for (let i = 0; i < count; i++) {
      const a = rnd() * Math.PI * 2, sp = speed * (0.3 + rnd() * 0.7);
      this.smokeSys.emit(
        pos.x + (rnd() - 0.5) * spread, pos.y + (rnd() - 0.5) * spread, pos.z + (rnd() - 0.5) * spread,
        Math.cos(a) * sp, up * sp + rnd() * 0.3, Math.sin(a) * sp,
        { life: life * (0.7 + rnd() * 0.6), s0: size, s1: size2 * (0.8 + rnd() * 0.5), grav: gravity, drag, a: alpha, pw: 1.0, c0: this._c, c1: this._c2 },
      );
    }
  }

  burst(pos, { color = '#ffffff', count = 10, speed = 3, life = 0.5, size = 0.12, gravity = 8, up = 0.5, drag = 1.5, spread = 0, glow = true } = {}) {
    const p = this.p;
    this._c.set(color);
    for (let i = 0; i < count && p.n < MAX_P; i++) {
      const k = p.n++;
      const a = rnd() * Math.PI * 2;
      const e = rnd() * 2 - 1;
      const r = Math.sqrt(1 - e * e);
      const sp = speed * (0.35 + rnd() * 0.65);
      p.pos[k * 3] = pos.x + (rnd() - 0.5) * spread;
      p.pos[k * 3 + 1] = pos.y + (rnd() - 0.5) * spread;
      p.pos[k * 3 + 2] = pos.z + (rnd() - 0.5) * spread;
      p.vel[k * 3] = Math.cos(a) * r * sp;
      p.vel[k * 3 + 1] = (Math.abs(e) * 0.8 + up) * sp;
      p.vel[k * 3 + 2] = Math.sin(a) * r * sp;
      p.life[k] = p.max[k] = life * (0.6 + rnd() * 0.6);
      p.size[k] = size * (0.6 + rnd() * 0.8);
      p.grav[k] = gravity;
      p.drag[k] = drag;
      const j = 0.85 + rnd() * 0.3;
      p.col[k * 3] = this._c.r * j;
      p.col[k * 3 + 1] = this._c.g * j;
      p.col[k * 3 + 2] = this._c.b * j;
    }
    // every burst also gets a soft halo so it blooms
    if (glow && count > 2) {
      this.glow(pos, { color, count: Math.min(5, 1 + Math.floor(count / 5)), speed: speed * 0.6, life: life * 0.9, size: size * 3.2, size2: 0, gravity: gravity * 0.4, drag, alpha: 0.7, up: up * 0.5 });
    }
  }

  // ---------- timed objects (rings, domes, pillars, bolts, flashes) ----------
  addTimed(obj, life, fn, dispose) {
    this.scene.add(obj);
    this.timed.push({ obj, life, t: 0, fn, dispose });
  }

  ring(pos, { color = '#ffffff', radius = 2, life = 0.5, y = 0.06, base = 0, opacity = 0.9, thick = 1, additive = true } = {}) {
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, toneMapped: false, side: THREE.DoubleSide, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending });
    const mesh = new THREE.Mesh(this.ringGeo, mat);
    mesh.position.set(pos.x, y + base, pos.z);
    mesh.scale.setScalar(0.1);
    mesh.renderOrder = 12;
    this.addTimed(mesh, life, (k) => {
      const e = 1 - Math.pow(1 - k, 3);
      const r = Math.max(0.05, radius * e);
      mesh.scale.set(r, thick, r);
      mat.opacity = opacity * (1 - k) * (1 - k * 0.3);
    }, () => mat.dispose());
  }

  disc(pos, { color = '#ffffff', radius = 1, life = 0.3, y = 0.07, base = 0, opacity = 0.8 } = {}) {
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, toneMapped: false, blending: THREE.AdditiveBlending });
    const mesh = new THREE.Mesh(this.discGeo, mat);
    mesh.position.set(pos.x, y + base, pos.z);
    mesh.renderOrder = 11;
    this.addTimed(mesh, life, (k) => {
      const e = 1 - Math.pow(1 - k, 2);
      mesh.scale.setScalar(radius * (0.25 + e * 0.75));
      mat.opacity = opacity * (1 - k);
    }, () => mat.dispose());
  }

  dome(pos, { color = '#ffb36a', radius = 3, life = 0.5, opacity = 1 } = {}) {
    const mat = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: new THREE.Color(color) }, uOpacity: { value: opacity } },
      vertexShader: DOME_VS, fragmentShader: DOME_FS, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    });
    const mesh = new THREE.Mesh(this.domeGeo, mat);
    mesh.position.set(pos.x, 0, pos.z);
    mesh.renderOrder = 13;
    this.addTimed(mesh, life, (k) => {
      const e = 1 - Math.pow(1 - k, 3);
      mesh.scale.set(radius * e + 0.05, radius * e * 0.7 + 0.05, radius * e + 0.05);
      mat.uniforms.uOpacity.value = opacity * (1 - k);
    }, () => mat.dispose());
  }

  pillar(pos, { color = '#ffe27a', radius = 0.5, height = 6, life = 0.6, base = 0, opacity = 0.8 } = {}) {
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, toneMapped: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
    const mesh = new THREE.Mesh(this.pillarGeo, mat);
    mesh.position.set(pos.x, base, pos.z);
    mesh.renderOrder = 14;
    this.addTimed(mesh, life, (k) => {
      const w = radius * (1 - k * 0.8);
      mesh.scale.set(w, height * (0.3 + 0.7 * Math.min(1, k * 3)), w);
      mat.opacity = opacity * (1 - k) * (1 - k);
    }, () => mat.dispose());
  }

  // Jagged lightning / tracer between points, rendered as a hot core + wide glow sheath.
  bolt(a, b, { color = '#bcd4ff', life = 0.18, width = 0.035, jitter = 0.14, segs = 6, glowWidth = 3.2 } = {}) {
    const pts = [a.clone()];
    for (let i = 1; i < segs; i++) {
      const t = i / segs;
      pts.push(new THREE.Vector3(
        a.x + (b.x - a.x) * t + (rnd() - 0.5) * jitter * 2,
        a.y + (b.y - a.y) * t + (rnd() - 0.5) * jitter * 2,
        a.z + (b.z - a.z) * t + (rnd() - 0.5) * jitter * 2,
      ));
    }
    pts.push(b.clone());
    const coreMat = new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
    const glowMat = new THREE.MeshBasicMaterial({ color, toneMapped: false, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false });
    const grp = new THREE.Group();
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[i], p1 = pts[i + 1];
      const len = p0.distanceTo(p1);
      for (const [mat, w] of [[coreMat, width * 0.5], [glowMat, width * glowWidth]]) {
        const s = new THREE.Mesh(this.boltGeo, mat);
        s.position.copy(p0);
        s.lookAt(p1);
        s.scale.set(w, w, len);
        grp.add(s);
      }
    }
    this.addTimed(grp, life, (k) => {
      coreMat.opacity = 1 - k;
      glowMat.opacity = 0.6 * (1 - k) * (0.6 + 0.4 * Math.sin(k * 60));
    }, () => { coreMat.dispose(); glowMat.dispose(); });
  }

  flashLight(pos, color = '#ffb36a', intensity = 80, life = 0.35, dist = 12) {
    let best = this.lights[0];
    for (const l of this.lights) {
      if (l.userData.t >= l.userData.life) { best = l; break; }
      if (l.userData.t / l.userData.life > best.userData.t / best.userData.life) best = l;
    }
    best.color.set(color);
    best.position.copy(pos);
    best.distance = dist;
    best.userData.t = 0;
    best.userData.life = life;
    best.userData.peak = intensity;
    best.intensity = intensity;
  }

  scorch(pos, radius = 1.2, life = 14) {
    const mat = new THREE.MeshBasicMaterial({ map: this.scorchTex, transparent: true, depthWrite: false, opacity: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    const mesh = new THREE.Mesh(this.discGeo, mat);
    mesh.position.set(pos.x, 0.018 + this.decals.length * 0.0003, pos.z);
    mesh.rotation.y = rnd() * 6;
    mesh.scale.setScalar(radius);
    mesh.renderOrder = 3;
    this.scene.add(mesh);
    this.decals.push({ mesh, mat, t: 0, life, max: 0.55 });
    while (this.decals.length > MAX_DECALS) this.killDecal(0);
  }

  // coloured ichor splat on the ground where something died
  splat(pos, color = '#6fae3f', radius = 0.7, life = 12) {
    const mat = new THREE.MeshBasicMaterial({ map: this.splatTex, color, transparent: true, depthWrite: false, opacity: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, fog: false });
    const mesh = new THREE.Mesh(this.discGeo, mat);
    mesh.position.set(pos.x, 0.012 + this.decals.length * 0.0002, pos.z);
    mesh.rotation.y = rnd() * 6;
    mesh.scale.setScalar(radius);
    mesh.renderOrder = 2;
    this.scene.add(mesh);
    this.decals.push({ mesh, mat, t: 0, life, max: 0.78 });
    while (this.decals.length > MAX_DECALS) this.killDecal(0);
  }

  killDecal(i) {
    const d = this.decals[i];
    this.scene.remove(d.mesh);
    d.mat.dispose();
    this.decals.splice(i, 1);
  }

  // chunky physical debris
  gib(pos, { color = '#888888', count = 6, speed = 4, size = 0.12, dir = null, up = 1, life = 1.4 } = {}) {
    this._c.set(color);
    for (let i = 0; i < count && this.gibs.length < MAX_GIBS; i++) {
      const a = rnd() * Math.PI * 2, sp = speed * (0.4 + rnd() * 0.7);
      let vx = Math.cos(a) * sp, vz = Math.sin(a) * sp;
      if (dir) { vx += dir.x * speed * 0.8; vz += dir.z * speed * 0.8; }
      const j = 0.7 + rnd() * 0.5;
      this.gibs.push({
        x: pos.x + (rnd() - 0.5) * 0.2, y: pos.y + (rnd() - 0.5) * 0.2, z: pos.z + (rnd() - 0.5) * 0.2,
        vx, vy: (2.2 + rnd() * 3.2) * up * (speed / 4 + 0.4), vz,
        rx: rnd() * 6, ry: rnd() * 6, rz: rnd() * 6,
        wx: (rnd() - 0.5) * 20, wy: (rnd() - 0.5) * 20, wz: (rnd() - 0.5) * 20,
        s: size * (0.55 + rnd() * 0.9), life: life * (0.7 + rnd() * 0.6), t: 0, bounced: 0,
        r: this._c.r * j, g: this._c.g * j, b: this._c.b * j,
      });
    }
  }

  text(worldPos, str, cls = '') {
    this._v.copy(worldPos).project(this.camera);
    if (this._v.z > 1) return;
    const x = (this._v.x * 0.5 + 0.5) * window.innerWidth;
    const y = (-this._v.y * 0.5 + 0.5) * window.innerHeight;
    if (this.texts.length > 46) return;
    const el = document.createElement('div');
    el.className = 'float ' + cls;
    el.textContent = str;
    el.style.left = x + 'px';
    el.style.top = y + 'px';
    el.style.setProperty('--dx', ((rnd() - 0.5) * 70).toFixed(0) + 'px');
    el.style.setProperty('--rot', ((rnd() - 0.5) * 18).toFixed(1) + 'deg');
    this.dom.appendChild(el);
    this.texts.push({ el, t: 0 });
  }

  // Layered explosion: white-hot core, fire, smoke, sparks, debris dust, ring + shock dome, light + scorch.
  explosion(pos, radius = 1.2, color = '#ffb347', { scorch = true, light = true } = {}) {
    const p = this._pv.copy(pos);
    this.glow(p, { color: '#fff6d0', color2: color, count: 3, speed: 0.4, life: 0.32, size: 1.5 * radius + 0.8, size2: 2.6 * radius + 1.4, drag: 4, alpha: 1, pw: 1.5 });
    this.burst(p, { color: '#fff3c4', count: 8, speed: 3.2 * radius, life: 0.28, size: 0.2, gravity: 0, drag: 3 });
    this.burst(p, { color, count: Math.round(16 + radius * 14), speed: 4.2 * radius, life: 0.6, size: 0.17, gravity: 5, drag: 2 });
    this.glow(p, { color: '#ffd98a', color2: '#ff5a1a', count: Math.round(10 + radius * 10), speed: 3.4 * radius, life: 0.8, size: 0.55 * (0.6 + radius * 0.5), size2: 0.05, gravity: -1.2, drag: 2.2, up: 0.6, alpha: 0.9 });
    this.smoke(p, { color: '#4a4540', color2: '#2a2622', count: Math.round(6 + radius * 5), speed: 2 * radius, life: 1.3, size: 0.4 * radius + 0.2, size2: 1.4 * radius + 0.6, gravity: -0.8, drag: 2.0, up: 0.9, alpha: 0.55 });
    // ground dust ring
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2 + rnd() * 0.3;
      if (this.smokeSys.n >= this.smokeSys.max) break;
      this.smoke({ x: p.x, y: 0.12, z: p.z }, { color: '#a8977a', count: 1, speed: 0, life: 0.8, size: 0.25, size2: 0.9 * radius + 0.4, alpha: 0.4, up: 0 });
      const last = this.smokeSys.n - 1;
      { this.smokeSys.vel[last * 3] = Math.cos(a) * 2.4 * radius; this.smokeSys.vel[last * 3 + 2] = Math.sin(a) * 2.4 * radius; this.smokeSys.vel[last * 3 + 1] = 0.2; }
    }
    this.ring(p, { color, radius: radius * 1.35, life: 0.45, y: 0.07 });
    this.disc(p, { color: '#fff2c0', radius: radius * 1.1, life: 0.22 });
    if (radius >= 1.6) this.dome(p, { color, radius: radius * 1.6, life: 0.5, opacity: 0.9 });
    if (light) this.flashLight(this._v.set(p.x, 1.2, p.z), color, 40 + radius * 40, 0.4, 8 + radius * 4);
    if (scorch) this.scorch(p, radius * 0.9 + 0.3);
    this.shake(0.12 + radius * 0.1);
  }

  // Trauma-style shake (additive, decays, squared for punchiness).
  shake(a) {
    this.trauma = Math.min(1, this.trauma + a);
  }

  update(dt, viewH = 800, fov = 42) {
    this.time += dt;
    const scale = viewH / (2 * Math.tan((fov * Math.PI) / 360));
    this.glowSys.update(dt, scale);
    this.smokeSys.update(dt, scale);

    const p = this.p;
    const m = this._m;
    for (let i = 0; i < p.n; i++) {
      p.life[i] -= dt;
      if (p.life[i] <= 0) {
        const l = --p.n;
        if (i !== l) {
          for (let c = 0; c < 3; c++) {
            p.pos[i * 3 + c] = p.pos[l * 3 + c];
            p.vel[i * 3 + c] = p.vel[l * 3 + c];
            p.col[i * 3 + c] = p.col[l * 3 + c];
          }
          p.life[i] = p.life[l]; p.max[i] = p.max[l]; p.size[i] = p.size[l]; p.grav[i] = p.grav[l]; p.drag[i] = p.drag[l];
        }
        i--;
        continue;
      }
      const d = Math.max(0, 1 - p.drag[i] * dt);
      p.vel[i * 3] *= d;
      p.vel[i * 3 + 1] = p.vel[i * 3 + 1] * d - p.grav[i] * dt;
      p.vel[i * 3 + 2] *= d;
      p.pos[i * 3] += p.vel[i * 3] * dt;
      p.pos[i * 3 + 1] += p.vel[i * 3 + 1] * dt;
      p.pos[i * 3 + 2] += p.vel[i * 3 + 2] * dt;
      if (p.pos[i * 3 + 1] < 0.02 && p.grav[i] > 0) { p.pos[i * 3 + 1] = 0.02; p.vel[i * 3 + 1] *= -0.3; }
    }
    for (let i = 0; i < p.n; i++) {
      const s = p.size[i] * Math.sqrt(p.life[i] / p.max[i]);
      m.makeScale(s, s, s);
      m.setPosition(p.pos[i * 3], p.pos[i * 3 + 1], p.pos[i * 3 + 2]);
      this.mesh.setMatrixAt(i, m);
      this.mesh.instanceColor.setXYZ(i, p.col[i * 3], p.col[i * 3 + 1], p.col[i * 3 + 2]);
    }
    this.mesh.count = p.n;
    this.mesh.instanceMatrix.needsUpdate = true;
    this.mesh.instanceColor.needsUpdate = true;

    // gibs
    const g = this.gibs;
    for (let i = g.length - 1; i >= 0; i--) {
      const b = g[i];
      b.t += dt;
      if (b.t >= b.life) { g[i] = g[g.length - 1]; g.pop(); continue; }
      b.vy -= 17 * dt;
      b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
      b.rx += b.wx * dt; b.ry += b.wy * dt; b.rz += b.wz * dt;
      if (b.y < b.s * 0.5 && b.vy < 0) {
        b.y = b.s * 0.5;
        if (Math.abs(b.vy) > 1.5 && b.bounced < 2) {
          this.smoke({ x: b.x, y: 0.08, z: b.z }, { color: '#b5a688', count: 1, size: 0.12, size2: 0.35, life: 0.45, speed: 0.4, alpha: 0.35, up: 0.2 });
        }
        b.bounced++;
        b.vy *= -0.38; b.vx *= 0.62; b.vz *= 0.62; b.wx *= 0.55; b.wy *= 0.55; b.wz *= 0.55;
      }
    }
    for (let i = 0; i < g.length; i++) {
      const b = g[i];
      const sc = b.s * Math.min(1, (b.life - b.t) / 0.35);
      this._e.set(b.rx, b.ry, b.rz);
      this._q.setFromEuler(this._e);
      this._s.set(sc, sc, sc);
      m.compose(this._pv.set(b.x, b.y, b.z), this._q, this._s);
      this.gibMesh.setMatrixAt(i, m);
      this.gibMesh.instanceColor.setXYZ(i, b.r, b.g, b.b);
    }
    this.gibMesh.count = g.length;
    this.gibMesh.instanceMatrix.needsUpdate = true;
    this.gibMesh.instanceColor.needsUpdate = true;

    for (let i = this.timed.length - 1; i >= 0; i--) {
      const o = this.timed[i];
      o.t += dt;
      const k = o.t / o.life;
      if (k >= 1) {
        this.scene.remove(o.obj);
        o.dispose?.();
        this.timed.splice(i, 1);
        continue;
      }
      o.fn(k);
    }
    for (let i = this.decals.length - 1; i >= 0; i--) {
      const d = this.decals[i];
      d.t += dt;
      d.mat.opacity = Math.min(1, d.t * 6) * Math.min(1, (d.life - d.t) / 4) * (d.max ?? 0.55);
      if (d.t >= d.life) this.killDecal(i);
    }
    for (const l of this.lights) {
      const u = l.userData;
      if (u.t < u.life) {
        u.t += dt;
        const k = Math.min(1, u.t / u.life);
        l.intensity = u.peak * (1 - k) * (1 - k);
        if (k >= 1) l.intensity = 0;
      }
    }
    for (let i = this.texts.length - 1; i >= 0; i--) {
      const t = this.texts[i];
      t.t += dt;
      if (t.t > 1.1) {
        t.el.remove();
        this.texts.splice(i, 1);
      }
    }

    // trauma shake: smooth-noise offsets + roll
    this.trauma = Math.max(0, this.trauma - dt * 1.5);
    const s = this.trauma * this.trauma;
    const tt = this.time;
    this.shakeOff.set(
      (Math.sin(tt * 61.3) + Math.sin(tt * 37.1 + 1.3)) * 0.5 * s * 0.55,
      (Math.sin(tt * 53.7 + 2.1) + Math.sin(tt * 41.9)) * 0.5 * s * 0.4,
      (Math.sin(tt * 47.9 + 4.2) + Math.sin(tt * 29.3 + 0.4)) * 0.5 * s * 0.55,
    );
    this.roll = Math.sin(tt * 43.1) * s * 0.035;
  }

  clear() {
    this.p.n = 0;
    this.glowSys.clear();
    this.smokeSys.clear();
    this.gibs.length = 0;
    this.gibMesh.count = 0;
    for (const o of this.timed) { this.scene.remove(o.obj); o.dispose?.(); }
    this.timed = [];
    for (let i = this.decals.length - 1; i >= 0; i--) this.killDecal(i);
    for (const l of this.lights) { l.intensity = 0; l.userData.t = l.userData.life; }
    for (const t of this.texts) t.el.remove();
    this.texts = [];
    this.trauma = 0;
  }
}
