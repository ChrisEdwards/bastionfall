// Visual effects: instanced particles, shockwave rings, lightning bolts, floating text, screen shake.
import * as THREE from 'three';

const MAX_P = 2400;

export class FX {
  constructor(scene, camera, domParent) {
    this.scene = scene;
    this.camera = camera;
    this.dom = domParent;

    // particles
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

    // rings
    this.rings = [];
    this.ringGeo = new THREE.RingGeometry(0.86, 1, 40);
    this.ringGeo.rotateX(-Math.PI / 2);
    // bolts
    this.bolts = [];
    this.boltGeo = new THREE.CylinderGeometry(1, 1, 1, 5, 1, true);
    this.boltGeo.translate(0, 0.5, 0);
    this.boltGeo.rotateX(Math.PI / 2); // now spans +z
    // floating text
    this.texts = [];
    this.shakeAmt = 0;
    this.shakeOff = new THREE.Vector3();
    this._v = new THREE.Vector3();
  }

  burst(pos, { color = '#ffffff', count = 10, speed = 3, life = 0.5, size = 0.12, gravity = 8, up = 0.5, drag = 1.5, spread = 0 } = {}) {
    const p = this.p;
    this._c.set(color);
    for (let i = 0; i < count && p.n < MAX_P; i++) {
      const k = p.n++;
      const a = Math.random() * Math.PI * 2;
      const e = Math.random() * 2 - 1;
      const r = Math.sqrt(1 - e * e);
      const sp = speed * (0.35 + Math.random() * 0.65);
      p.pos[k * 3] = pos.x + (Math.random() - 0.5) * spread;
      p.pos[k * 3 + 1] = pos.y + (Math.random() - 0.5) * spread;
      p.pos[k * 3 + 2] = pos.z + (Math.random() - 0.5) * spread;
      p.vel[k * 3] = Math.cos(a) * r * sp;
      p.vel[k * 3 + 1] = (Math.abs(e) * 0.8 + up) * sp;
      p.vel[k * 3 + 2] = Math.sin(a) * r * sp;
      p.life[k] = p.max[k] = life * (0.6 + Math.random() * 0.6);
      p.size[k] = size * (0.6 + Math.random() * 0.8);
      p.grav[k] = gravity;
      p.drag[k] = drag;
      const j = 0.85 + Math.random() * 0.3;
      p.col[k * 3] = this._c.r * j;
      p.col[k * 3 + 1] = this._c.g * j;
      p.col[k * 3 + 2] = this._c.b * j;
    }
  }

  ring(pos, { color = '#ffffff', radius = 2, life = 0.5, y = 0.06, opacity = 0.9 } = {}) {
    const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(this.ringGeo, mat);
    mesh.position.set(pos.x, y + (pos.y > 0.3 ? 0 : 0), pos.z);
    mesh.scale.setScalar(0.1);
    this.scene.add(mesh);
    this.rings.push({ mesh, mat, t: 0, life, radius, opacity });
  }

  // Jagged lightning / tracer between points.
  bolt(a, b, { color = '#bcd4ff', life = 0.18, width = 0.035, jitter = 0.14, segs = 6 } = {}) {
    const pts = [a.clone()];
    for (let i = 1; i < segs; i++) {
      const t = i / segs;
      pts.push(new THREE.Vector3(
        a.x + (b.x - a.x) * t + (Math.random() - 0.5) * jitter * 2,
        a.y + (b.y - a.y) * t + (Math.random() - 0.5) * jitter * 2,
        a.z + (b.z - a.z) * t + (Math.random() - 0.5) * jitter * 2,
      ));
    }
    pts.push(b.clone());
    const mat = new THREE.MeshBasicMaterial({ color, toneMapped: false, transparent: true });
    const grp = new THREE.Group();
    for (let i = 0; i < pts.length - 1; i++) {
      const s = new THREE.Mesh(this.boltGeo, mat);
      const p0 = pts[i], p1 = pts[i + 1];
      s.position.copy(p0);
      s.lookAt(p1);
      s.scale.set(width, width, p0.distanceTo(p1));
      grp.add(s);
    }
    this.scene.add(grp);
    this.bolts.push({ grp, mat, t: 0, life });
  }

  text(worldPos, str, cls = '') {
    this._v.copy(worldPos).project(this.camera);
    if (this._v.z > 1) return;
    const x = (this._v.x * 0.5 + 0.5) * window.innerWidth;
    const y = (-this._v.y * 0.5 + 0.5) * window.innerHeight;
    if (this.texts.length > 40) return;
    const el = document.createElement('div');
    el.className = 'float ' + cls;
    el.textContent = str;
    el.style.left = x + 'px';
    el.style.top = y + 'px';
    this.dom.appendChild(el);
    const rec = { el, t: 0 };
    this.texts.push(rec);
  }

  explosion(pos, radius = 1.2, color = '#ffb347') {
    this.burst(pos, { color: '#fff3c4', count: 8, speed: 3.2 * radius, life: 0.28, size: 0.2, gravity: 0, drag: 3 });
    this.burst(pos, { color, count: Math.round(16 + radius * 14), speed: 4.2 * radius, life: 0.6, size: 0.17, gravity: 5, drag: 2 });
    this.burst(pos, { color: '#4a4540', count: Math.round(6 + radius * 5), speed: 2 * radius, life: 0.9, size: 0.2, gravity: -1, drag: 2.5, up: 0.9 });
    this.ring(pos, { color, radius: radius * 1.15, life: 0.4 });
    this.shake(0.05 + radius * 0.06);
  }

  shake(a) {
    this.shakeAmt = Math.min(0.6, Math.max(this.shakeAmt, a));
  }

  update(dt) {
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

    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i];
      r.t += dt;
      const k = r.t / r.life;
      if (k >= 1) {
        this.scene.remove(r.mesh);
        r.mat.dispose();
        this.rings.splice(i, 1);
        continue;
      }
      const e = 1 - (1 - k) * (1 - k);
      r.mesh.scale.setScalar(Math.max(0.05, r.radius * e));
      r.mat.opacity = r.opacity * (1 - k);
    }
    for (let i = this.bolts.length - 1; i >= 0; i--) {
      const b = this.bolts[i];
      b.t += dt;
      if (b.t >= b.life) {
        this.scene.remove(b.grp);
        b.mat.dispose();
        this.bolts.splice(i, 1);
        continue;
      }
      b.mat.opacity = 1 - b.t / b.life;
    }
    for (let i = this.texts.length - 1; i >= 0; i--) {
      const t = this.texts[i];
      t.t += dt;
      if (t.t > 1.0) {
        t.el.remove();
        this.texts.splice(i, 1);
      }
    }
    this.shakeAmt = Math.max(0, this.shakeAmt - dt * 1.6);
    const s = this.shakeAmt * this.shakeAmt * 2;
    this.shakeOff.set((Math.random() - 0.5) * s, (Math.random() - 0.5) * s, (Math.random() - 0.5) * s);
  }

  clear() {
    this.p.n = 0;
    for (const r of this.rings) { this.scene.remove(r.mesh); r.mat.dispose(); }
    for (const b of this.bolts) { this.scene.remove(b.grp); b.mat.dispose(); }
    for (const t of this.texts) t.el.remove();
    this.rings = []; this.bolts = []; this.texts = [];
  }
}
