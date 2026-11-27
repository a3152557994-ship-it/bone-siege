import * as THREE from 'three';

// ---------- Particle system (pooled THREE.Points with per-particle color/size/life) ----------
const PVERT = /* glsl */ `
attribute float aSize;
attribute float aAlpha;
attribute vec3 aColor;
varying float vAlpha;
varying vec3 vColor;
uniform float uScale;
void main(){
  vAlpha = aAlpha; vColor = aColor;
  vec4 mv = modelViewMatrix * vec4(position,1.0);
  gl_PointSize = aSize * uScale / -mv.z;
  gl_Position = projectionMatrix * mv;
}`;
const PFRAG = /* glsl */ `
varying float vAlpha; varying vec3 vColor;
void main(){
  vec2 c = gl_PointCoord - 0.5; float d = length(c);
  if(d>0.5) discard;
  float a = smoothstep(0.5,0.0,d);
  gl_FragColor = vec4(vColor, a*vAlpha);
}`;

export class Particles {
  readonly points: THREE.Points;
  private n: number;
  private pos: Float32Array;
  private vel: Float32Array;
  private col: Float32Array;
  private size: Float32Array;
  private size0: Float32Array;
  private alpha: Float32Array;
  private life: Float32Array;
  private maxLife: Float32Array;
  private grav: Float32Array;
  private drag: Float32Array;
  private cursor = 0;
  private geo: THREE.BufferGeometry;

  constructor(count: number, additive: boolean) {
    this.n = count;
    this.pos = new Float32Array(count * 3);
    this.vel = new Float32Array(count * 3);
    this.col = new Float32Array(count * 3);
    this.size = new Float32Array(count);
    this.size0 = new Float32Array(count);
    this.alpha = new Float32Array(count);
    this.life = new Float32Array(count);
    this.maxLife = new Float32Array(count);
    this.grav = new Float32Array(count);
    this.drag = new Float32Array(count);
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aColor', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('aAlpha', new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage));
    const mat = new THREE.ShaderMaterial({
      vertexShader: PVERT,
      fragmentShader: PFRAG,
      uniforms: { uScale: { value: 400 } },
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(this.geo, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
  }

  setScale(px: number) {
    (this.points.material as THREE.ShaderMaterial).uniforms.uScale.value = px;
  }

  emit(
    x: number, y: number, z: number,
    count: number,
    opts: { color: THREE.Color; speed: number; up?: number; size: number; life: number; gravity?: number; drag?: number; spread?: number; jitter?: number },
  ) {
    for (let k = 0; k < count; k++) {
      const i = this.cursor;
      this.cursor = (this.cursor + 1) % this.n;
      const a = Math.random() * Math.PI * 2;
      const s = opts.speed * (0.35 + Math.random() * 0.65);
      const sp = opts.spread ?? 1;
      const j = opts.jitter ?? 0;
      this.pos[i * 3] = x + (Math.random() - 0.5) * j;
      this.pos[i * 3 + 1] = y + (Math.random() - 0.5) * j * 0.5;
      this.pos[i * 3 + 2] = z + (Math.random() - 0.5) * j;
      this.vel[i * 3] = Math.cos(a) * s * sp;
      this.vel[i * 3 + 1] = (opts.up ?? 0) * (0.5 + Math.random());
      this.vel[i * 3 + 2] = Math.sin(a) * s * sp;
      const c = opts.color;
      const v = 0.85 + Math.random() * 0.3;
      this.col[i * 3] = c.r * v;
      this.col[i * 3 + 1] = c.g * v;
      this.col[i * 3 + 2] = c.b * v;
      this.size0[i] = opts.size * (0.6 + Math.random() * 0.8);
      this.life[i] = 0;
      this.maxLife[i] = opts.life * (0.6 + Math.random() * 0.6);
      this.grav[i] = opts.gravity ?? 0;
      this.drag[i] = opts.drag ?? 2;
      this.alpha[i] = 1;
    }
  }

  update(dt: number) {
    for (let i = 0; i < this.n; i++) {
      if (this.maxLife[i] <= 0) continue;
      this.life[i] += dt;
      const t = this.life[i] / this.maxLife[i];
      if (t >= 1) {
        this.maxLife[i] = 0;
        this.alpha[i] = 0;
        this.size[i] = 0;
        continue;
      }
      const dr = Math.exp(-this.drag[i] * dt);
      this.vel[i * 3] *= dr;
      this.vel[i * 3 + 2] *= dr;
      this.vel[i * 3 + 1] = this.vel[i * 3 + 1] * dr - this.grav[i] * dt;
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] = Math.max(0.03, this.pos[i * 3 + 1] + this.vel[i * 3 + 1] * dt);
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      this.alpha[i] = 1 - t * t;
      this.size[i] = this.size0[i] * (1 - t * 0.5);
    }
    (this.geo.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.geo.attributes.aColor as THREE.BufferAttribute).needsUpdate = true;
    (this.geo.attributes.aSize as THREE.BufferAttribute).needsUpdate = true;
    (this.geo.attributes.aAlpha as THREE.BufferAttribute).needsUpdate = true;
  }
}

// ---------- Weapon slash trail: ribbon sampled from the REAL weapon hilt/tip bones each frame ----------
export class SlashTrail {
  readonly mesh: THREE.Mesh;
  private segs: number;
  private base: THREE.Vector3[] = [];
  private tip: THREE.Vector3[] = [];
  private ages: number[] = [];
  private posAttr: THREE.BufferAttribute;
  private alphaAttr: THREE.BufferAttribute;
  private active = false;
  private maxAge: number;

  constructor(color: THREE.Color, segs = 14, maxAge = 0.16) {
    this.segs = segs;
    this.maxAge = maxAge;
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array(segs * 2 * 3);
    const alpha = new Float32Array(segs * 2);
    const uv = new Float32Array(segs * 2 * 2);
    const idx: number[] = [];
    for (let i = 0; i < segs - 1; i++) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    for (let i = 0; i < segs; i++) {
      uv[i * 4] = i / (segs - 1);
      uv[i * 4 + 1] = 0;
      uv[i * 4 + 2] = i / (segs - 1);
      uv[i * 4 + 3] = 1;
    }
    g.setIndex(idx);
    this.posAttr = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.alphaAttr = new THREE.BufferAttribute(alpha, 1).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('position', this.posAttr);
    g.setAttribute('aAlpha', this.alphaAttr);
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    const mat = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: color } },
      vertexShader: `attribute float aAlpha; varying float vA; varying vec2 vUv; void main(){vA=aAlpha; vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`,
      fragmentShader: `uniform vec3 uColor; varying float vA; varying vec2 vUv; void main(){ float edge = smoothstep(0.0,0.35,vUv.y); float core = smoothstep(0.55,1.0,vUv.y); vec3 c = mix(uColor, vec3(1.0), core*0.85); gl_FragColor=vec4(c, vA*edge); }`,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    for (let i = 0; i < segs; i++) {
      this.base.push(new THREE.Vector3());
      this.tip.push(new THREE.Vector3());
      this.ages.push(99);
    }
  }

  setActive(on: boolean) {
    this.active = on;
  }

  push(base: THREE.Vector3, tip: THREE.Vector3, dt: number) {
    for (let i = 0; i < this.segs; i++) this.ages[i] += dt;
    if (this.active) {
      // shift
      for (let i = this.segs - 1; i > 0; i--) {
        this.base[i].copy(this.base[i - 1]);
        this.tip[i].copy(this.tip[i - 1]);
        this.ages[i] = this.ages[i - 1];
      }
      this.base[0].copy(base);
      this.tip[0].copy(tip);
      this.ages[0] = 0;
    }
    const p = this.posAttr.array as Float32Array;
    const al = this.alphaAttr.array as Float32Array;
    for (let i = 0; i < this.segs; i++) {
      const a = Math.max(0, 1 - this.ages[i] / this.maxAge) * (1 - i / this.segs);
      p.set([this.base[i].x, this.base[i].y, this.base[i].z], i * 6);
      p.set([this.tip[i].x, this.tip[i].y, this.tip[i].z], i * 6 + 3);
      al[i * 2] = a * 0.5;
      al[i * 2 + 1] = a;
    }
    this.posAttr.needsUpdate = true;
    this.alphaAttr.needsUpdate = true;
  }
}

// ---------- Expanding ground ring (shockwave / AoE telegraph) ----------
export class RingFx {
  readonly mesh: THREE.Mesh;
  private t = 0;
  private dur = 0;
  private r0 = 0;
  private r1 = 0;
  alive = false;
  constructor(color: THREE.Color) {
    const mat = new THREE.ShaderMaterial({
      uniforms: { uColor: { value: color.clone() }, uA: { value: 1 }, uW: { value: 0.12 } },
      vertexShader: `varying vec2 vUv; void main(){vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`,
      fragmentShader: `uniform vec3 uColor; uniform float uA; uniform float uW; varying vec2 vUv; void main(){ float d=length(vUv-0.5)*2.0; float ring = smoothstep(1.0-uW,1.0-uW*0.4,d)*smoothstep(1.0,1.0-uW*0.3,d); float fill = smoothstep(1.0,0.0,d)*0.18; gl_FragColor=vec4(uColor*(1.4), (ring+fill)*uA); }`,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
    this.mesh.rotation.x = -Math.PI / 2;
    this.mesh.visible = false;
    this.mesh.renderOrder = 4;
  }
  play(x: number, z: number, r0: number, r1: number, dur: number, color?: THREE.Color, width = 0.12) {
    this.mesh.position.set(x, 0.06, z);
    this.r0 = r0;
    this.r1 = r1;
    this.dur = dur;
    this.t = 0;
    this.alive = true;
    this.mesh.visible = true;
    const u = (this.mesh.material as THREE.ShaderMaterial).uniforms;
    if (color) u.uColor.value.copy(color);
    u.uW.value = width;
  }
  update(dt: number) {
    if (!this.alive) return;
    this.t += dt;
    const k = Math.min(1, this.t / this.dur);
    const e = 1 - Math.pow(1 - k, 3);
    const r = this.r0 + (this.r1 - this.r0) * e;
    this.mesh.scale.set(r, r, 1);
    (this.mesh.material as THREE.ShaderMaterial).uniforms.uA.value = 1 - k;
    if (k >= 1) {
      this.alive = false;
      this.mesh.visible = false;
    }
  }
}

// ---------- DOM floating damage numbers ----------
export class DamageText {
  private pool: HTMLDivElement[] = [];
  private live: { el: HTMLDivElement; p: THREE.Vector3; t: number; vx: number }[] = [];
  private v = new THREE.Vector3();
  constructor(private host: HTMLElement) {
    for (let i = 0; i < 48; i++) {
      const el = document.createElement('div');
      el.className = 'dmg';
      el.style.display = 'none';
      host.appendChild(el);
      this.pool.push(el);
    }
  }
  spawn(p: THREE.Vector3, text: string, kind: 'n' | 'c' | 'h' | 'g' = 'n') {
    const el = this.pool.pop() ?? this.live.shift()?.el;
    if (!el) return;
    el.textContent = text;
    el.className = `dmg dmg-${kind}`;
    el.style.display = 'block';
    this.live.push({ el, p: p.clone(), t: 0, vx: (Math.random() - 0.5) * 0.8 });
  }
  update(dt: number, cam: THREE.Camera, w: number, h: number) {
    for (let i = this.live.length - 1; i >= 0; i--) {
      const d = this.live[i];
      d.t += dt;
      d.p.y += dt * (1.6 - d.t * 1.5);
      d.p.x += d.vx * dt;
      if (d.t > 0.8) {
        d.el.style.display = 'none';
        this.pool.push(d.el);
        this.live.splice(i, 1);
        continue;
      }
      this.v.copy(d.p).project(cam);
      const x = (this.v.x * 0.5 + 0.5) * w;
      const y = (-this.v.y * 0.5 + 0.5) * h;
      const pop = d.t < 0.08 ? 0.6 + d.t * 8 : 1.24 - Math.min(0.24, (d.t - 0.08) * 0.6);
      d.el.style.transform = `translate(${x}px,${y}px) translate(-50%,-50%) scale(${pop})`;
      d.el.style.opacity = String(d.t > 0.55 ? 1 - (d.t - 0.55) / 0.25 : 1);
    }
  }
}

// ---------- Instanced blob shadows ----------
export class BlobShadows {
  readonly mesh: THREE.InstancedMesh;
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, 0, 0));
  private s = new THREE.Vector3();
  private p = new THREE.Vector3();
  private count = 0;
  constructor(max: number) {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const g = c.getContext('2d')!;
    const grd = g.createRadialGradient(32, 32, 2, 32, 32, 32);
    grd.addColorStop(0, 'rgba(0,0,0,0.75)');
    grd.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 64, 64);
    const tex = new THREE.CanvasTexture(c);
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false });
    this.mesh = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), mat, max);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;
    this.mesh.count = 0;
  }
  begin() {
    this.count = 0;
  }
  add(x: number, z: number, r: number) {
    if (this.count >= this.mesh.instanceMatrix.count) return;
    this.p.set(x, 0.035, z);
    this.s.set(r * 2, r * 2, 1);
    this.m.compose(this.p, this.q, this.s);
    this.mesh.setMatrixAt(this.count++, this.m);
  }
  end() {
    this.mesh.count = this.count;
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}
