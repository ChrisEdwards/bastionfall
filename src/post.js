// Screen-space juice: chromatic aberration, radial blur, vignette, flash, damage pulse, mood grade, film grain.
import * as THREE from 'three';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

const SHADER = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uAberr: { value: 0 },
    uBlur: { value: 0 },
    uVig: { value: 0.32 },
    uDamage: { value: 0 },
    uFlash: { value: new THREE.Vector4(1, 1, 1, 0) },
    uTint: { value: new THREE.Vector3(1, 1, 1) },
    uSat: { value: 1.08 },
    uGrain: { value: 0.025 },
    uCenter: { value: new THREE.Vector2(0.5, 0.5) },
    uTilt: { value: 0.7 },
    uRipple: { value: new THREE.Vector4(0.5, 0.5, 0, 0) },
    uAspect: { value: 1.6 },
    uBeat: { value: 0 },
  },
  vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
  fragmentShader: `
    uniform sampler2D tDiffuse; uniform float uTime, uAberr, uBlur, uVig, uDamage, uSat, uGrain, uTilt, uAspect, uBeat;
    uniform vec4 uRipple;
    uniform vec4 uFlash; uniform vec3 uTint; uniform vec2 uCenter;
    varying vec2 vUv;
    float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898,78.233))) * 43758.5453); }
    void main(){
      vec2 uv0 = vUv;
      // shockwave ripple: a refracting ring that expands from the impact
      if (uRipple.w > 0.0005) {
        vec2 rd = (vUv - uRipple.xy) * vec2(uAspect, 1.0);
        float rr = length(rd);
        float ring = exp(-pow((rr - uRipple.z) / 0.06, 2.0));
        uv0 += normalize(rd + 1e-5) * ring * uRipple.w * vec2(1.0 / uAspect, 1.0);
      }
      vec2 d = uv0 - uCenter;
      float r2 = dot(d, d);
      // chromatic aberration grows toward the edges
      vec2 ab = d * (uAberr * (0.4 + r2 * 3.0));
      vec3 col;
      if (uBlur > 0.001) {
        vec3 acc = vec3(0.0);
        for (int i = 0; i < 7; i++) {
          float s = 1.0 - uBlur * (float(i) / 6.0);
          vec2 uv = uCenter + d * s;
          acc += vec3(texture2D(tDiffuse, uv + ab).r, texture2D(tDiffuse, uv).g, texture2D(tDiffuse, uv - ab).b);
        }
        col = acc / 7.0;
      } else {
        col = vec3(texture2D(tDiffuse, uv0 + ab).r, texture2D(tDiffuse, uv0).g, texture2D(tDiffuse, uv0 - ab).b);
      }
      // tilt-shift: blur toward the top and bottom edges for a miniature-diorama look
      float tb = smoothstep(0.2, 0.55, abs(vUv.y - 0.5)) * uTilt;
      if (tb > 0.01) {
        vec3 acc = col; float rad = tb * 0.0075;
        for (int i = 0; i < 8; i++) {
          float a = float(i) * 2.39996; float r = sqrt((float(i) + 0.5) / 8.0) * rad;
          acc += texture2D(tDiffuse, uv0 + vec2(cos(a) / uAspect, sin(a)) * r).rgb;
        }
        col = acc / 9.0;
      }
      col *= 1.0 + uBeat * 0.05;
      col *= uTint;
      float l = dot(col, vec3(0.299, 0.587, 0.114));
      col = mix(vec3(l), col, uSat);
      float v = smoothstep(0.18, 0.95, length(d) * 1.35);
      col *= 1.0 - v * uVig;
      col = mix(col, vec3(1.0, 0.08, 0.06) * (0.6 + 0.8 * l), clamp(v * uDamage, 0.0, 0.85));
      col = mix(col, uFlash.rgb, uFlash.a);
      col += (hash(vUv * 900.0 + uTime) - 0.5) * uGrain;
      gl_FragColor = vec4(max(col, 0.0), 1.0);
    }`,
};

export class PostFX {
  constructor() {
    this.pass = new ShaderPass(SHADER);
    this.u = this.pass.uniforms;
    this.aberr = 0;
    this.blur = 0;
    this.flashA = 0;
    this.flashDecay = 3;
    this.damage = 0;
    this.baseVig = 0.32;
    this.tint = new THREE.Vector3(1, 1, 1);
    this.tintTarget = new THREE.Vector3(1, 1, 1);
    this.sat = 1.08;
    this.satTarget = 1.08;
    this.danger = 0; // 0..1 persistent low-health pulse
    this.t = 0;
    this.rip = { x: 0.5, y: 0.5, t: 99, str: 0 };
    this.beat = 0;
  }

  // expanding refraction ring from a screen-space point (uv 0..1)
  shockwave(x = 0.5, y = 0.5, str = 0.03) {
    this.rip.x = x; this.rip.y = y; this.rip.t = 0; this.rip.str = str;
  }

  kick({ aberr = 0, blur = 0, center = null } = {}) {
    this.aberr = Math.max(this.aberr, aberr);
    this.blur = Math.max(this.blur, blur);
    if (center) this.u.uCenter.value.copy(center);
  }

  flash(color = '#ffffff', amount = 0.8, decay = 3) {
    const c = new THREE.Color(color);
    this.u.uFlash.value.set(c.r, c.g, c.b, 0);
    this.flashA = Math.max(this.flashA, amount);
    this.flashDecay = decay;
  }

  hurt(a = 1) { this.damage = Math.min(1.4, this.damage + a); }

  setMood(tint, sat) {
    this.tintTarget.set(tint[0], tint[1], tint[2]);
    this.satTarget = sat;
  }

  update(dt) {
    this.t += dt;
    const k = 1 - Math.exp(-dt * 4);
    this.aberr = Math.max(0, this.aberr - dt * 0.012);
    this.blur = Math.max(0, this.blur - dt * 0.9);
    this.flashA = Math.max(0, this.flashA - dt * this.flashDecay);
    this.damage = Math.max(0, this.damage - dt * 1.3);
    this.tint.lerp(this.tintTarget, k);
    this.sat += (this.satTarget - this.sat) * k;
    const pulse = this.danger > 0 ? this.danger * (0.5 + 0.5 * Math.pow(Math.sin(this.t * 4.2) * 0.5 + 0.5, 3)) * 0.55 : 0;
    const u = this.u;
    u.uTime.value = this.t % 100;
    u.uAberr.value = this.aberr + 0.0008;
    u.uBlur.value = this.blur;
    u.uDamage.value = Math.max(this.damage, pulse);
    u.uVig.value = this.baseVig + Math.max(this.damage, pulse) * 0.5;
    u.uFlash.value.w = this.flashA;
    u.uTint.value.copy(this.tint);
    u.uSat.value = this.sat;
    this.rip.t += dt;
    const rk = Math.min(1, this.rip.t / 1.1);
    u.uRipple.value.set(this.rip.x, this.rip.y, this.rip.t * 0.9, this.rip.str * (1 - rk) * (1 - rk));
    u.uAspect.value = window.innerWidth / window.innerHeight;
    u.uBeat.value = this.beat;
  }
}
