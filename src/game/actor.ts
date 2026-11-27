import * as THREE from 'three';
import type { Assets } from './assets';

type Layer = 'U' | 'L';
interface PlayOpts {
  loop?: boolean;
  fade?: number;
  ts?: number;
  restart?: boolean;
}

// Layered animator: lower body (hips/legs) and upper body (spine/arms/head) can run different clips,
// e.g. run with legs while swinging a sword with arms. Full-body = same clip on both layers in sync.
export class Animator {
  readonly mixer: THREE.AnimationMixer;
  private cache = new Map<string, THREE.AnimationAction>();
  private cur: Record<Layer, THREE.AnimationAction | null> = { U: null, L: null };
  curName: Record<Layer, string> = { U: '', L: '' };

  constructor(root: THREE.Object3D, private assets: Assets) {
    this.mixer = new THREE.AnimationMixer(root);
  }

  private action(name: string, layer: Layer) {
    const key = `${name}|${layer}`;
    let a = this.cache.get(key);
    if (!a) {
      const clip = layer === 'U' ? this.assets.upper[name] : this.assets.lower[name];
      if (!clip) throw new Error(`clip ${name} missing`);
      a = this.mixer.clipAction(clip);
      this.cache.set(key, a);
    }
    return a;
  }

  duration(name: string) {
    return this.assets.clips[name]?.duration ?? 1;
  }

  play(layer: Layer, name: string, o: PlayOpts = {}) {
    const loop = o.loop ?? true;
    const fade = o.fade ?? 0.15;
    const prev = this.cur[layer];
    const a = this.action(name, layer);
    a.timeScale = o.ts ?? 1;
    if (prev === a && !o.restart) return a;
    a.enabled = true;
    a.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1);
    a.clampWhenFinished = !loop;
    a.reset();
    a.setEffectiveWeight(1);
    a.play();
    if (prev && prev !== a) {
      prev.crossFadeTo(a, fade, false);
    } else if (fade > 0) {
      a.fadeIn(fade);
    }
    this.cur[layer] = a;
    this.curName[layer] = name;
    return a;
  }

  playFull(name: string, o: PlayOpts = {}) {
    const l = this.play('L', name, o);
    const u = this.play('U', name, o);
    u.time = l.time;
    return u;
  }

  setTimeScale(layer: Layer, ts: number) {
    const a = this.cur[layer];
    if (a) a.timeScale = ts;
  }

  progress(layer: Layer) {
    const a = this.cur[layer];
    if (!a) return 0;
    return a.time / a.getClip().duration;
  }

  isDone(layer: Layer) {
    const a = this.cur[layer];
    if (!a) return true;
    return a.loop === THREE.LoopOnce && (!a.isRunning() || a.time >= a.getClip().duration - 1e-3);
  }

  update(dt: number) {
    this.mixer.update(dt);
  }
}

// Single-layer animator for enemies (cheaper: one action active per state).
export class SimpleAnimator {
  readonly mixer: THREE.AnimationMixer;
  private cache = new Map<string, THREE.AnimationAction>();
  cur: THREE.AnimationAction | null = null;
  curName = '';
  constructor(root: THREE.Object3D, private clips: Record<string, THREE.AnimationClip>) {
    this.mixer = new THREE.AnimationMixer(root);
  }
  play(name: string, loop = true, fade = 0.15, ts = 1, restart = false) {
    let a = this.cache.get(name);
    if (!a) {
      a = this.mixer.clipAction(this.clips[name]);
      this.cache.set(name, a);
    }
    a.timeScale = ts;
    if (this.cur === a && !restart) return a;
    a.enabled = true;
    a.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1);
    a.clampWhenFinished = !loop;
    a.reset();
    a.setEffectiveWeight(1);
    a.play();
    if (this.cur && this.cur !== a) this.cur.crossFadeTo(a, fade, false);
    this.cur = a;
    this.curName = name;
    return a;
  }
  progress() {
    if (!this.cur) return 0;
    return this.cur.time / this.cur.getClip().duration;
  }
  done() {
    const a = this.cur;
    return !!a && a.loop === THREE.LoopOnce && a.time >= a.getClip().duration - 1e-3;
  }
  stopAll() {
    this.mixer.stopAllAction();
    this.cur = null;
    this.curName = '';
  }
}
