import * as THREE from 'three';
import { cloneCharacter, cloneProp, findBone, weaponSegment, type Assets, type CharacterName } from './assets';
import { Animator, SimpleAnimator } from './actor';
import { BlobShadows, DamageText, Particles, RingFx, SlashTrail } from './fx';
import { buildWorld, glowTexture, WALL_Z, ARENA_X, ARENA_NORTH, type World } from './world';
import { rollChoices, UPGRADES, xpForLevel, type Levels, type UpgradeId, type RunStats } from './upgrades';
import { mulberry32, clamp, damp } from '../core/rng';
import { sfx } from '../core/audio';
import { HERO_DEFS, type HeroId, type SaveData } from '../core/save';

// ---------------------------------------------------------------- types
export interface HudState {
  hp: number; maxHp: number; gate: number; gateMax: number; xp: number; xpNext: number; level: number;
  time: number; wave: number; kills: number; ult: number; levels: Levels; boss: number | null; combo: number;
}
export interface RunResult {
  victory: boolean; kills: number; time: number; wave: number; level: number; gold: number; seed: number; daily: boolean;
  hero: HeroId; shot: string | null; bossKilled: boolean;
}
export interface UiHooks {
  hud(h: HudState): void;
  levelUp(choices: UpgradeId[], levels: Levels): void;
  down(kind: 'hero' | 'gate', canRevive: boolean): void;
  results(r: RunResult): void;
  toast(text: string, kind?: 'gold' | 'red' | 'blue'): void;
  flash(kind: 'hurt' | 'white' | 'gate'): void;
}

type EnemyKey = 'minion' | 'rogue' | 'warrior' | 'mage' | 'boss';
interface EnemyType {
  key: EnemyKey; model: CharacterName; hp: number; speed: number; dmg: number; gateDmg: number; xp: number; scale: number;
  walk: string; walkTs: number; attack: string; attackTs: number; hitNorm: number; range: number; cd: number;
  weapon?: string; offhand?: string; heavy: boolean; radius: number; ranged?: boolean; aggro: number;
}
const ENEMY: Record<EnemyKey, EnemyType> = {
  minion: { key: 'minion', model: 'Skeleton_Minion', hp: 30, speed: 1.9, dmg: 6, gateDmg: 1, xp: 1, scale: 1, walk: 'Walking_D_Skeletons', walkTs: 1.25, attack: 'Unarmed_Melee_Attack_Punch_A', attackTs: 1.2, hitNorm: 0.42, range: 1.25, cd: 0.8, heavy: false, radius: 0.42, aggro: 4.5 },
  rogue: { key: 'rogue', model: 'Skeleton_Rogue', hp: 38, speed: 3.3, dmg: 8, gateDmg: 1, xp: 1, scale: 0.95, walk: 'Running_C', walkTs: 1.0, attack: '1H_Melee_Attack_Chop', attackTs: 1.35, hitNorm: 0.45, range: 1.35, cd: 0.7, weapon: 'Skeleton_Axe', heavy: false, radius: 0.4, aggro: 5.5 },
  warrior: { key: 'warrior', model: 'Skeleton_Warrior', hp: 120, speed: 1.55, dmg: 14, gateDmg: 3, xp: 3, scale: 1.12, walk: 'Walking_D_Skeletons', walkTs: 1.05, attack: '1H_Melee_Attack_Chop', attackTs: 1.0, hitNorm: 0.45, range: 1.5, cd: 1.0, weapon: 'Skeleton_Blade', offhand: 'Skeleton_Shield_Small_A', heavy: true, radius: 0.5, aggro: 3.6 },
  mage: { key: 'mage', model: 'Skeleton_Mage', hp: 48, speed: 1.8, dmg: 10, gateDmg: 2, xp: 2, scale: 1, walk: 'Walking_D_Skeletons', walkTs: 1.2, attack: 'Spellcast_Shoot', attackTs: 1.1, hitNorm: 0.5, range: 8.5, cd: 2.4, weapon: 'Skeleton_Staff', heavy: false, radius: 0.42, ranged: true, aggro: 10 },
  boss: { key: 'boss', model: 'Skeleton_Warrior', hp: 2600, speed: 1.55, dmg: 32, gateDmg: 14, xp: 40, scale: 2.35, walk: 'Walking_D_Skeletons', walkTs: 0.85, attack: '1H_Melee_Attack_Jump_Chop', attackTs: 0.75, hitNorm: 0.55, range: 3.0, cd: 1.6, weapon: 'Skeleton_Axe', offhand: 'Skeleton_Shield_Small_A', heavy: true, radius: 1.1, aggro: 14 },
};

type EState = 'spawn' | 'walk' | 'attack' | 'hit' | 'cool' | 'dead' | 'sink' | 'off';
interface Enemy {
  t: EnemyType; root: THREE.Object3D; anim: SimpleAnimator; mats: THREE.MeshStandardMaterial[];
  hp: number; maxHp: number; state: EState; st: number; hitDone: boolean; kb: THREE.Vector2; flash: number;
  slotX: number; targetHero: boolean; yaw: number; lastShield: number; id: number; boss: boolean; summonT: number;
  telegraph: RingFx | null; deathDust: boolean;
}

interface HeroDefRuntime {
  id: HeroId; model: CharacterName; hp: number; speed: number; dmg: number; interval: number; reach: number; arc: number;
  attacks: string[]; style: 'melee' | 'spin' | 'fire' | 'knife'; trail: number; weapon: string;
}
const HERO_RT: Record<HeroId, HeroDefRuntime> = {
  knight: { id: 'knight', model: 'Knight', hp: 110, speed: 5.3, dmg: 24, interval: 0.6, reach: 2.7, arc: 2.6, attacks: ['1H_Melee_Attack_Slice_Diagonal', '1H_Melee_Attack_Slice_Horizontal', '1H_Melee_Attack_Chop'], style: 'melee', trail: 0x8fd0ff, weapon: '1H_Sword' },
  barbarian: { id: 'barbarian', model: 'Barbarian', hp: 140, speed: 5.1, dmg: 22, interval: 0.5, reach: 2.8, arc: Math.PI * 2, attacks: ['Dualwield_Melee_Attack_Slice', '2H_Melee_Attack_Spin', 'Dualwield_Melee_Attack_Chop'], style: 'spin', trail: 0xffb35c, weapon: '1H_Axe' },
  mage: { id: 'mage', model: 'Mage', hp: 85, speed: 5.0, dmg: 26, interval: 0.72, reach: 11, arc: 0, attacks: ['Spellcast_Shoot'], style: 'fire', trail: 0xff7a2f, weapon: '2H_Staff' },
  rogue: { id: 'rogue', model: 'Rogue_Hooded', hp: 95, speed: 5.7, dmg: 13, interval: 0.55, reach: 10, arc: 0, attacks: ['Throw'], style: 'knife', trail: 0xb8ffcf, weapon: 'Knife' },
};

interface Projectile {
  mesh: THREE.Object3D; pos: THREE.Vector3; vel: THREE.Vector3; dmg: number; r: number; pierce: number; hit: Set<number>;
  life: number; kind: 'wave' | 'fire' | 'knife' | 'bolt' | 'ebolt'; splash: number; alive: boolean; spin: number; target?: Enemy | null;
}
interface Gem { x: number; z: number; v: number; alive: boolean; pull: boolean; t: number }

const tmpV = new THREE.Vector3();
const tmpV2 = new THREE.Vector3();
const tmpM = new THREE.Matrix4();
const tmpQ = new THREE.Quaternion();
const COL = {
  blue: new THREE.Color(0x7cc8ff), white: new THREE.Color(0xffffff), bone: new THREE.Color(0xd9d2c2),
  dust: new THREE.Color(0x8a8070), gold: new THREE.Color(0xffd36a), fire: new THREE.Color(0xff7a2a), purple: new THREE.Color(0xb07cff),
  soul: new THREE.Color(0x5dffc8), red: new THREE.Color(0xff3b3b), spark: new THREE.Color(0xfff1b0),
};

// ---------------------------------------------------------------- Game
export class Game {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  private world!: World;
  private clock = new THREE.Clock();
  private mobile: boolean;
  phase: 'loading' | 'menu' | 'play' | 'levelup' | 'down' | 'results' = 'loading';

  // hero
  private heroDef!: HeroDefRuntime;
  private hero!: THREE.Object3D;
  private heroAnim!: Animator;
  private heroWeapon: THREE.Object3D | null = null;
  private heroSeg = { base: new THREE.Vector3(), tip: new THREE.Vector3() };
  private trail!: SlashTrail;
  private hitNorm: Record<string, number> = {};
  private hp = 100;
  private maxHp = 100;
  private invuln = 0;
  private atkCd = 0;
  private attacking = false;
  private atkClip = '';
  private atkHitDone = false;
  private atkIndex = 0;
  private atkDur = 0.5;
  private atkT = 0;
  private atkDir = new THREE.Vector2(0, -1);
  private yaw = Math.PI;
  private ulting = 0;
  private dead = false;

  // run state
  private rng = mulberry32(1);
  seed = 1;
  daily = false;
  private time = 0;
  private kills = 0;
  private level = 1;
  private xp = 0;
  private levels: Levels = {};
  private stats!: RunStats;
  private gate = 100;
  private ult = 0.7;
  private ultFirst = true;
  private revived = false;
  private spawnAcc = 0;
  private bursts = new Set<number>();
  private bossSpawned = false;
  private bossKilled = false;
  private boss: Enemy | null = null;
  private combo = 0;
  private comboT = 0;
  private pendingLevels = 0;
  private victoryT = -1;
  private nextId = 1;
  private recentDeaths: { x: number; z: number; t: number }[] = [];
  private wallBreaks = 0;

  // systems
  private enemies: Enemy[] = [];
  private pool: Record<string, Enemy[]> = {};
  private projectiles: Projectile[] = [];
  private gems: Gem[] = [];
  private gemMesh!: THREE.InstancedMesh;
  private sparks = new Particles(1400, true);
  private dust = new Particles(900, false);
  private rings: RingFx[] = [];
  private shadows = new BlobShadows(160);
  private dmgText: DamageText;
  private shields: THREE.Object3D[] = [];
  private shieldAngle = 0;
  private turrets: { obj: THREE.Object3D; cd: number }[] = [];
  private skillT: Record<string, number> = {};
  private waveMeshPool: THREE.Mesh[] = [];

  // feel
  private freeze = 0;
  private slow = 0;
  private shake = 0;
  private camTarget = new THREE.Vector3(0, 0, 2);
  private camPos = new THREE.Vector3();
  private menuOrbit = 0;

  // input
  private keys = new Set<string>();
  joy = new THREE.Vector2();
  private hudAcc = 0;

  constructor(private canvas: HTMLCanvasElement, private ui: UiHooks, private assets: Assets, private save: SaveData, dmgHost: HTMLElement) {
    this.mobile = matchMedia('(pointer: coarse)').matches || Math.min(innerWidth, innerHeight) < 600;
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: !this.mobile, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, this.mobile ? 1.6 : 1.75));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.camera = new THREE.PerspectiveCamera(50, 1, 0.5, 120);
    this.dmgText = new DamageText(dmgHost);
    this.world = buildWorld(this.scene, this.renderer, assets, this.mobile);
    this.scene.add(this.sparks.points, this.dust.points, this.shadows.mesh);
    for (let i = 0; i < 10; i++) {
      const r = new RingFx(COL.blue);
      this.rings.push(r);
      this.scene.add(r.mesh);
    }
    // soul gems
    const gemGeo = new THREE.OctahedronGeometry(0.17, 0);
    const gemMat = new THREE.MeshBasicMaterial({ color: 0x7dffd6, toneMapped: false });
    this.gemMesh = new THREE.InstancedMesh(gemGeo, gemMat, 400);
    this.gemMesh.count = 0;
    this.gemMesh.frustumCulled = false;
    this.scene.add(this.gemMesh);
    this.bindInput();
    this.resize();
    addEventListener('resize', () => this.resize());
    this.setHero(save.hero);
    this.phase = 'menu';
    this.renderer.setAnimationLoop(() => this.frame());
  }

  // ------------------------------------------------------------ setup
  resize() {
    const w = this.canvas.clientWidth || innerWidth;
    const h = this.canvas.clientHeight || innerHeight;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.fov = w / h < 0.8 ? 58 : 46;
    this.camera.updateProjectionMatrix();
    const px = h * this.renderer.getPixelRatio() * 0.55;
    this.sparks.setScale(px);
    this.dust.setScale(px);
  }

  setHero(id: HeroId) {
    if (this.hero) {
      this.hero.removeFromParent();
      this.trail?.mesh.removeFromParent();
    }
    this.heroDef = HERO_RT[id];
    this.hero = cloneCharacter(this.assets, this.heroDef.model);
    this.hero.position.set(0, 0, 5);
    this.hero.rotation.y = Math.PI;
    this.scene.add(this.hero);
    this.heroAnim = new Animator(this.hero, this.assets);
    this.heroAnim.playFull('Idle');
    this.heroWeapon = findBone(this.hero, this.heroDef.weapon);
    if (this.heroWeapon) {
      const seg = weaponSegment(this.heroWeapon);
      this.heroSeg.base.copy(seg.base);
      this.heroSeg.tip.copy(seg.tip).sub(seg.base).multiplyScalar(1.45).add(seg.base);
    }
    this.trail = new SlashTrail(new THREE.Color(this.heroDef.trail), 18, 0.2);
    this.scene.add(this.trail.mesh);
    // measure the real swing peak of every attack clip -> exact hit frame
    for (const c of [...this.heroDef.attacks, '2H_Melee_Attack_Spin']) this.hitNorm[c] = this.measureHitTime(c);
  }

  private measureHitTime(clipName: string) {
    if (!this.heroWeapon) return 0.45;
    const clip = this.assets.clips[clipName];
    const mixer = new THREE.AnimationMixer(this.hero);
    const a = mixer.clipAction(clip);
    a.play();
    let best = 0.45;
    let bestSpeed = 0;
    const prev = new THREE.Vector3();
    const cur = new THREE.Vector3();
    const steps = 48;
    for (let i = 0; i <= steps; i++) {
      const t = (i / steps) * clip.duration;
      mixer.setTime(t);
      this.hero.updateMatrixWorld(true);
      cur.copy(this.heroSeg.tip).applyMatrix4(this.heroWeapon.matrixWorld);
      if (i > 0) {
        const n = i / steps;
        const sp = cur.distanceTo(prev);
        if (n > 0.15 && n < 0.8 && sp > bestSpeed) {
          bestSpeed = sp;
          best = n;
        }
      }
      prev.copy(cur);
    }
    a.stop();
    mixer.uncacheRoot(this.hero);
    return best;
  }

  private bindInput() {
    addEventListener('keydown', (e) => {
      this.keys.add(e.code);
      if (e.code === 'Space' && this.phase === 'play') {
        e.preventDefault();
        this.useUltimate();
      }
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    addEventListener('blur', () => this.keys.clear());
  }

  // ------------------------------------------------------------ run lifecycle
  startRun(opts: { seed: number; daily: boolean }) {
    this.clearRun();
    this.seed = opts.seed;
    this.daily = opts.daily;
    this.rng = mulberry32(opts.seed);
    const m = this.save.meta;
    this.stats = {
      dmg: 1 + m.atk * 0.08,
      haste: 1,
      reach: 1,
      maxHp: this.heroDef.hp * (1 + m.hp * 0.1),
      speed: this.heroDef.speed * (1 + m.speed * 0.04),
      magnet: 2.4 * (1 + m.magnet * 0.12),
      crit: 0.06,
      gateMax: 400 * (1 + m.gate * 0.12),
    };
    this.maxHp = this.stats.maxHp;
    this.hp = this.maxHp;
    this.gate = this.stats.gateMax;
    this.hero.position.set(0, 0, 3.5);
    this.yaw = Math.PI;
    this.heroAnim.playFull('Idle', { fade: 0.05 });
    this.phase = 'play';
    this.ui.toast('骷髅潮来袭！守住城门！', 'gold');
    sfx.startMusic();
    // first enemies already shambling in within the first second
    for (let i = 0; i < 6; i++) this.spawnEnemy('minion', 'edge');
  }

  private clearRun() {
    for (const e of this.enemies) this.recycle(e);
    this.enemies = [];
    for (const p of this.projectiles) p.mesh.removeFromParent();
    this.projectiles = [];
    this.gems = [];
    for (const s of this.shields) s.removeFromParent();
    this.shields = [];
    for (const t of this.turrets) t.obj.removeFromParent();
    this.turrets = [];
    this.levels = {};
    this.skillT = {};
    this.time = 0;
    this.kills = 0;
    this.level = 1;
    this.xp = 0;
    this.ult = 0.7;
    this.ultFirst = true;
    this.revived = false;
    this.spawnAcc = 0;
    this.bursts.clear();
    this.bossSpawned = false;
    this.bossKilled = false;
    this.boss = null;
    this.combo = 0;
    this.pendingLevels = 0;
    this.victoryT = -1;
    this.dead = false;
    this.ulting = 0;
    this.attacking = false;
    this.atkCd = 0.2;
    this.invuln = 0;
    this.freeze = 0;
    this.slow = 0;
    this.wallBreaks = 0;
    this.recentDeaths = [];
  }

  toMenu() {
    this.clearRun();
    this.phase = 'menu';
    this.hero.position.set(0, 0, 5);
    this.hero.rotation.y = Math.PI;
    this.heroAnim.playFull('Idle');
    sfx.stopMusic();
  }

  chooseUpgrade(id: UpgradeId) {
    const lv = (this.levels[id] ?? 0) + 1;
    this.levels[id] = lv;
    const s = this.stats;
    switch (id) {
      case 'dmg': s.dmg *= 1.18; break;
      case 'haste': s.haste *= 1.14; break;
      case 'reach': s.reach *= 1.15; break;
      case 'vigor': this.maxHp *= 1.2; this.hp = this.maxHp; break;
      case 'swift': s.speed *= 1.1; break;
      case 'magnet': s.magnet *= 1.45; break;
      case 'wall': s.gateMax *= 1.25; this.gate = Math.min(s.gateMax, this.gate + s.gateMax * 0.4); break;
      case 'crit': s.crit += 0.08; break;
      case 'shields': this.rebuildShields(); break;
      case 'ballista': this.rebuildTurrets(); break;
      default: break;
    }
    this.hp = Math.min(this.maxHp, this.hp + this.maxHp * 0.12);
    this.pendingLevels--;
    if (this.pendingLevels > 0) {
      this.ui.levelUp(rollChoices(this.levels, this.rng, this.level), this.levels);
    } else {
      this.phase = 'play';
    }
  }

  revive() {
    this.revived = true;
    this.dead = false;
    this.hp = this.maxHp * 0.7;
    this.gate = Math.max(this.gate, this.stats.gateMax * 0.5);
    this.invuln = 2.5;
    this.heroAnim.playFull('Idle', { fade: 0.1 });
    this.phase = 'play';
    this.shockwave(this.hero.position.x, this.hero.position.z, 9, false);
    for (const e of this.enemies) if (!e.boss && e.root.position.z > WALL_Z - 5 && e.state !== 'dead' && e.state !== 'sink') this.damageEnemy(e, 9999, false, false);
    this.ui.toast('满血归来！', 'gold');
  }

  giveUp() {
    this.finish(false);
  }

  // ------------------------------------------------------------ main loop
  qaScale = 1;
  private frame() {
    const real = Math.min(this.clock.getDelta(), 1 / 20) * this.qaScale;
    let dt = real;
    if (this.freeze > 0) {
      this.freeze -= real;
      dt *= 0.04;
    } else if (this.slow > 0) {
      this.slow -= real;
      dt *= 0.3;
    }
    if (this.phase === 'play') this.update(dt, real);
    else if (this.phase === 'menu') this.updateMenu(real);
    else if (this.phase === 'down' || this.phase === 'results') {
      this.heroAnim.update(real);
      for (const e of this.enemies) e.anim.mixer.update(real * 0.5);
    }
    this.sparks.update(dt);
    this.dust.update(dt);
    for (const r of this.rings) r.update(dt);
    this.updateTorches();
    this.updateCamera(real);
    this.dmgText.update(real, this.camera, this.canvas.clientWidth, this.canvas.clientHeight);
    this.renderer.render(this.scene, this.camera);
  }

  private updateMenu(dt: number) {
    this.menuOrbit += dt * 0.15;
    this.heroAnim.update(dt);
    this.hero.rotation.y = damp(this.hero.rotation.y, Math.PI + Math.sin(this.menuOrbit) * 0.5, 2, dt);
  }

  private updateTorches() {
    const t = performance.now() * 0.001;
    for (const [i, tc] of this.world.torches.entries()) {
      const f = Math.sin(t * 13 + i * 2.1) * 0.08 + Math.sin(t * 7.3 + i) * 0.1 + Math.sin(t * 23 + i * 5) * 0.05;
      tc.light.intensity = tc.base * (1 + f);
      tc.flame.scale.setScalar(1.25 + f * 1.4);
    }
  }

  private update(dt: number, real: number) {
    this.time += dt;
    this.comboT -= dt;
    if (this.comboT <= 0) this.combo = 0;
    this.updateHero(dt);
    this.director(dt);
    this.updateEnemies(dt);
    this.updateProjectiles(dt);
    this.updateSkills(dt);
    this.updateGems(dt);
    this.updateShadows();
    this.gate = Math.min(this.stats.gateMax, this.gate + dt * 1.2);
    if (this.victoryT > 0) {
      this.victoryT -= real;
      if (this.victoryT <= 0) this.finish(true);
    }
    this.hudAcc += real;
    if (this.hudAcc > 0.066) {
      this.hudAcc = 0;
      this.ui.hud({
        hp: this.hp, maxHp: this.maxHp, gate: this.gate, gateMax: this.stats.gateMax, xp: this.xp, xpNext: xpForLevel(this.level),
        level: this.level, time: this.time, wave: this.wave(), kills: this.kills, ult: this.ult, levels: this.levels,
        boss: this.boss && this.boss.state !== 'dead' && this.boss.state !== 'sink' ? this.boss.hp / this.boss.maxHp : null, combo: this.combo,
      });
    }
  }

  wave() {
    return 1 + Math.floor(this.time / 30);
  }

  // ------------------------------------------------------------ hero
  private updateHero(dt: number) {
    const h = this.hero.position;
    const anim = this.heroAnim;
    if (this.dead) {
      anim.update(dt);
      return;
    }
    // input
    let ix = 0;
    let iz = 0;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) ix -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) ix += 1;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) iz -= 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) iz += 1;
    ix += this.joy.x;
    iz += this.joy.y;
    const len = Math.hypot(ix, iz);
    if (len > 1) {
      ix /= len;
      iz /= len;
    }
    const moving = len > 0.12 && this.ulting <= 0;
    const speed = this.stats.speed * (this.attacking ? 0.82 : 1);
    if (moving) {
      h.x += ix * speed * dt;
      h.z += iz * speed * dt;
    }
    h.x = clamp(h.x, -ARENA_X, ARENA_X);
    h.z = clamp(h.z, ARENA_NORTH + 2, WALL_Z - 3.6);
    for (const o of this.world.obstacles) {
      const dx = h.x - o.x;
      const dz = h.z - o.z;
      const d = Math.hypot(dx, dz);
      const min = o.r + 0.45;
      if (d < min && d > 1e-4) {
        h.x = o.x + (dx / d) * min;
        h.z = o.z + (dz / d) * min;
      }
    }
    this.invuln = Math.max(0, this.invuln - dt);

    // target selection & auto attack
    this.atkCd -= dt * this.stats.haste;
    const target = this.nearestEnemy(h.x, h.z, this.heroDef.style === 'melee' || this.heroDef.style === 'spin' ? this.heroDef.reach * this.stats.reach + 1.4 : this.heroDef.reach);
    if (this.ulting > 0) {
      this.ulting -= dt;
      if (!this.atkHitDone && anim.progress('U') >= (this.hitNorm['2H_Melee_Attack_Spin'] ?? 0.4)) {
        this.atkHitDone = true;
        this.ultBlast();
      }
      if (this.ulting <= 0) this.attacking = false;
    } else if (!this.attacking && this.atkCd <= 0 && target) {
      this.beginAttack(target);
    }

    if (this.attacking && this.ulting <= 0) {
      this.atkT += dt;
      const p = anim.progress('U');
      const hn = this.hitNorm[this.atkClip] ?? 0.45;
      if (!this.atkHitDone && p >= hn) {
        this.atkHitDone = true;
        this.resolveAttack();
      }
      if (anim.isDone('U') || this.atkT > this.atkDur + 0.05) {
        this.attacking = false;
      }
    }

    // facing: attack direction while attacking, else movement direction
    let wantYaw = this.yaw;
    if (this.attacking || this.ulting > 0) wantYaw = Math.atan2(this.atkDir.x, this.atkDir.y);
    else if (moving) wantYaw = Math.atan2(ix, iz);
    let dy = wantYaw - this.yaw;
    while (dy > Math.PI) dy -= Math.PI * 2;
    while (dy < -Math.PI) dy += Math.PI * 2;
    this.yaw += dy * Math.min(1, dt * (this.attacking ? 22 : 14));
    this.hero.rotation.y = this.yaw;

    // locomotion layers (run cycle playback rate matched to ground speed -> no foot sliding)
    if (this.ulting <= 0) {
      if (moving) {
        anim.play('L', 'Running_A', { fade: 0.12, ts: (speed / 5.3) * 1.0 });
        if (!this.attacking) anim.play('U', 'Running_A', { fade: 0.12, ts: (speed / 5.3) * 1.0 });
      } else {
        anim.play('L', this.attacking ? this.atkClip : 'Idle', { fade: 0.15 });
        if (!this.attacking) anim.play('U', 'Idle', { fade: 0.18 });
      }
    }
    anim.update(dt);

    // weapon trail from real weapon geometry (hilt->tip in world space)
    if (this.heroWeapon) {
      this.hero.updateMatrixWorld(true);
      tmpV.copy(this.heroSeg.base).applyMatrix4(this.heroWeapon.matrixWorld);
      tmpV2.copy(this.heroSeg.tip).applyMatrix4(this.heroWeapon.matrixWorld);
      const hn = this.hitNorm[this.atkClip] ?? 0.45;
      const p = anim.progress('U');
      const melee = this.heroDef.style === 'melee' || this.heroDef.style === 'spin';
      this.trail.setActive((melee && this.attacking && p > hn - 0.28 && p < hn + 0.22) || this.ulting > 0);
      this.trail.push(tmpV, tmpV2, dt);
    }
  }

  private nearestEnemy(x: number, z: number, maxD: number) {
    let best: Enemy | null = null;
    let bd = maxD * maxD;
    for (const e of this.enemies) {
      if (e.state === 'dead' || e.state === 'sink' || e.state === 'off') continue;
      const dx = e.root.position.x - x;
      const dz = e.root.position.z - z;
      const d = dx * dx + dz * dz - e.t.radius * e.t.radius;
      if (d < bd) {
        bd = d;
        best = e;
      }
    }
    return best;
  }

  private beginAttack(target: Enemy) {
    const def = this.heroDef;
    const clip = def.attacks[this.atkIndex % def.attacks.length];
    this.atkIndex++;
    this.atkClip = clip;
    this.attacking = true;
    this.atkHitDone = false;
    this.atkT = 0;
    const dur = this.assets.clips[clip].duration;
    const want = def.interval * 1.05 / this.stats.haste;
    const ts = clamp(dur / want, 1.0, 3.2);
    this.atkDur = dur / ts;
    this.atkCd = def.interval;
    this.atkDir.set(target.root.position.x - this.hero.position.x, target.root.position.z - this.hero.position.z).normalize();
    const moving = this.heroAnim.curName.L === 'Running_A';
    this.heroAnim.play('U', clip, { loop: false, fade: 0.06, ts, restart: true });
    if (!moving) this.heroAnim.play('L', clip, { loop: false, fade: 0.06, ts, restart: true });
    if (def.style === 'melee' || def.style === 'spin') sfx.swing();
  }

  private resolveAttack() {
    const def = this.heroDef;
    const h = this.hero.position;
    const dmg = def.dmg * this.stats.dmg;
    if (def.style === 'melee' || def.style === 'spin') {
      const reach = def.reach * this.stats.reach;
      const spin = def.style === 'spin' || this.atkClip.includes('Spin');
      const arc = spin ? Math.PI * 2 : def.arc;
      let hits = 0;
      let kills = 0;
      for (const e of this.enemies) {
        if (e.state === 'dead' || e.state === 'sink' || e.state === 'off') continue;
        const dx = e.root.position.x - h.x;
        const dz = e.root.position.z - h.z;
        const d = Math.hypot(dx, dz) - e.t.radius;
        if (d > reach) continue;
        if (arc < Math.PI * 2) {
          const ang = Math.acos(clamp((dx * this.atkDir.x + dz * this.atkDir.y) / Math.max(1e-4, Math.hypot(dx, dz)), -1, 1));
          if (ang > arc / 2 && d > 0.6) continue;
        }
        const crit = this.rng() < this.stats.crit;
        const killed = this.damageEnemy(e, dmg * (crit ? 2 : 1), crit, true);
        hits++;
        if (killed) kills++;
      }
      if (hits > 0) {
        sfx.hit(kills > 0);
        // hit-stop scales with impact: tiny on single chip hits, heavier when killing
        this.freeze = Math.max(this.freeze, kills > 0 ? 0.075 : 0.045);
        this.shake = Math.max(this.shake, kills > 1 ? 0.32 : 0.18);
      }
      if (this.levels.wave) this.fireWaves(dmg);
    } else if (def.style === 'fire') {
      this.fireProjectile('fire', dmg, 0);
      sfx.fire();
    } else {
      const n = 3;
      for (let i = 0; i < n; i++) this.fireProjectile('knife', dmg, (i - (n - 1) / 2) * 0.22);
      sfx.swing();
    }
  }

  private fireWaves(dmg: number) {
    const lv = this.levels.wave ?? 0;
    const n = lv;
    for (let i = 0; i < n; i++) {
      const off = (i - (n - 1) / 2) * 0.32;
      this.fireProjectile('wave', dmg * 0.65 * (1 + 0.25 * (lv - 1)), off);
    }
  }

  private fireProjectile(kind: Projectile['kind'], dmg: number, angleOff: number, from?: THREE.Vector3, dir?: THREE.Vector2, target?: Enemy) {
    const h = from ?? this.hero.position;
    const d = (dir ?? this.atkDir).clone();
    const c = Math.cos(angleOff);
    const s = Math.sin(angleOff);
    d.set(d.x * c - d.y * s, d.x * s + d.y * c);
    let mesh: THREE.Object3D;
    let speed = 14;
    let r = 0.5;
    let pierce = 1;
    let life = 1.2;
    let splash = 0;
    if (kind === 'wave') {
      mesh = this.makeWaveMesh();
      speed = 15;
      r = 0.9;
      pierce = 99;
      life = 0.62;
    } else if (kind === 'fire') {
      mesh = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: 0xff8a3a, blending: THREE.AdditiveBlending, depthWrite: false }));
      mesh.scale.setScalar(1.1);
      speed = 12;
      r = 0.55;
      splash = 1.9;
      life = 1.1;
    } else if (kind === 'knife') {
      mesh = cloneProp(this.assets, 'arrow');
      mesh.scale.setScalar(1.2);
      speed = 17;
      r = 0.45;
      pierce = 2;
      life = 0.7;
    } else if (kind === 'bolt') {
      mesh = cloneProp(this.assets, 'arrow');
      mesh.scale.setScalar(1.6);
      speed = 22;
      r = 0.5;
      life = 1.4;
    } else {
      mesh = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: 0xb36bff, blending: THREE.AdditiveBlending, depthWrite: false }));
      mesh.scale.setScalar(0.9);
      speed = 7.5;
      r = 0.5;
      life = 2.2;
    }
    const pos = new THREE.Vector3(h.x + d.x * 0.8, kind === 'bolt' ? (from ? from.y : 1.1) : 1.1, h.z + d.y * 0.8);
    mesh.position.copy(pos);
    this.scene.add(mesh);
    const vel = new THREE.Vector3(d.x * speed, 0, d.y * speed);
    if (kind === 'bolt' && target) {
      const t = target.root.position;
      vel.set(t.x - pos.x, 0.9 - pos.y, t.z - pos.z).normalize().multiplyScalar(speed);
    }
    this.projectiles.push({ mesh, pos, vel, dmg, r, pierce, hit: new Set(), life, kind, splash, alive: true, spin: 0, target: target ?? null });
  }

  private makeWaveMesh() {
    let m = this.waveMeshPool.pop();
    if (!m) {
      const geo = new THREE.RingGeometry(0.75, 1.15, 24, 1, -Math.PI * 0.42, Math.PI * 0.84);
      const mat = new THREE.MeshBasicMaterial({ color: 0x9fdcff, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
      m = new THREE.Mesh(geo, mat);
      m.rotation.order = 'YXZ';
    }
    return m;
  }

  // ------------------------------------------------------------ ultimate
  useUltimate() {
    if (this.phase !== 'play' || this.ult < 1 || this.dead || this.ulting > 0) return;
    this.ult = 0;
    this.ultFirst = false;
    this.ulting = 0.95;
    this.attacking = true;
    this.atkHitDone = false;
    this.atkClip = '2H_Melee_Attack_Spin';
    this.invuln = Math.max(this.invuln, 1.2);
    const dur = this.assets.clips['2H_Melee_Attack_Spin'].duration;
    this.heroAnim.playFull('2H_Melee_Attack_Spin', { loop: false, fade: 0.05, ts: dur / 0.9, restart: true });
    this.slow = 0.25;
    sfx.ultimate();
  }

  private ultBlast() {
    const h = this.hero.position;
    this.shockwave(h.x, h.z, 15, true);
    this.ui.flash('white');
    this.shake = 0.9;
    this.freeze = 0.12;
    let n = 0;
    for (const e of this.enemies) {
      if (e.state === 'dead' || e.state === 'sink' || e.state === 'off') continue;
      const d = Math.hypot(e.root.position.x - h.x, e.root.position.z - h.z);
      if (d > 15) continue;
      if (e.boss) this.damageEnemy(e, e.maxHp * 0.1, true, false);
      else {
        this.damageEnemy(e, 99999, false, false, true);
        n++;
      }
    }
    if (n > 0) this.ui.toast(`镇魂斩！一击超度 ${n} 具骷髅`, 'blue');
  }

  private shockwave(x: number, z: number, r: number, big: boolean) {
    const ring = this.rings.find((q) => !q.alive);
    ring?.play(x, z, 0.5, r, big ? 0.6 : 0.45, big ? COL.blue : COL.gold, big ? 0.08 : 0.12);
    const ring2 = this.rings.find((q) => !q.alive);
    ring2?.play(x, z, 0.3, r * 0.6, big ? 0.45 : 0.3, COL.white, 0.2);
    this.sparks.emit(x, 0.6, z, big ? 160 : 60, { color: big ? COL.blue : COL.gold, speed: big ? 16 : 9, up: 3, size: 0.55, life: 0.6, gravity: 6, drag: 2.5 });
  }

  // ------------------------------------------------------------ enemies
  private director(dt: number) {
    const t = this.time;
    const alive = this.enemies.filter((e) => e.state !== 'dead' && e.state !== 'sink' && e.state !== 'off').length;
    const cap = this.mobile ? 55 : 72;
    // timed hordes: graveyard erupts (screen full within ~10s, first ultimate clears it)
    const hordes: [number, number, EnemyKey][] = [[9, 20, 'minion'], [55, 26, 'minion'], [95, 14, 'rogue'], [125, 34, 'minion'], [170, 10, 'warrior'], [205, 36, 'minion'], [240, 16, 'rogue']];
    for (const [at, n, k] of hordes) {
      if (t >= at && !this.bursts.has(at)) {
        this.bursts.add(at);
        const count = Math.min(n, cap + 12 - alive);
        for (let i = 0; i < count; i++) this.spawnEnemy(k, 'grave');
        this.ui.toast(at === 9 ? '墓园在躁动……骷髅潮爬出来了！' : '骷髅潮来袭！', 'red');
        this.shake = Math.max(this.shake, 0.25);
      }
    }
    if (t >= 268 && !this.bossSpawned) {
      this.bossSpawned = true;
      this.boss = this.spawnEnemy('boss', 'crypt');
      sfx.bossRoar();
      this.ui.toast('⚠️ 骷髅巨将 破墓而出！', 'red');
      this.shake = 0.6;
    }
    if (alive >= cap) return;
    const rate = 0.9 + t * 0.03 + (t > 150 ? (t - 150) * 0.02 : 0);
    this.spawnAcc += rate * dt;
    while (this.spawnAcc >= 1) {
      this.spawnAcc -= 1;
      const r = this.rng();
      let k: EnemyKey = 'minion';
      if (t > 40 && r < 0.22) k = 'rogue';
      if (t > 75 && r > 0.82) k = 'warrior';
      if (t > 110 && r > 0.7 && r <= 0.82) k = 'mage';
      this.spawnEnemy(k, 'edge');
    }
  }

  private makeEnemy(t: EnemyType): Enemy {
    const root = cloneCharacter(this.assets, t.model);
    const mats: THREE.MeshStandardMaterial[] = [];
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.castShadow = t.key === 'boss';
        const mat = (m.material as THREE.MeshStandardMaterial).clone();
        mat.emissive = new THREE.Color(0xffffff);
        mat.emissiveIntensity = 0;
        mat.color.multiplyScalar(0.78);
        mat.roughness = 0.85;
        m.material = mat;
        mats.push(mat);
      }
    });
    const attach = (bone: string, prop: string) => {
      const b = findBone(root, bone);
      if (!b) return;
      const w = cloneProp(this.assets, prop);
      w.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) {
          m.castShadow = false;
          const mat = (m.material as THREE.MeshStandardMaterial).clone();
          mat.emissive = new THREE.Color(0xffffff);
          mat.emissiveIntensity = 0;
          m.material = mat;
          mats.push(mat);
        }
      });
      b.add(w);
    };
    if (t.weapon) attach('handslot.r', t.weapon);
    if (t.offhand) attach('handslot.l', t.offhand);
    root.scale.setScalar(t.scale);
    if (t.key === 'boss') {
      for (const m of mats) m.color.multiplyScalar(0.8).add(new THREE.Color(0.25, 0.02, 0.02));
    }
    const e: Enemy = {
      t, root, anim: new SimpleAnimator(root, this.assets.clips), mats, hp: t.hp, maxHp: t.hp, state: 'off', st: 0, hitDone: false,
      kb: new THREE.Vector2(), flash: 0, slotX: 0, targetHero: false, yaw: 0, lastShield: 0, id: this.nextId++, boss: t.key === 'boss',
      summonT: 8, telegraph: null, deathDust: false,
    };
    return e;
  }

  private spawnEnemy(k: EnemyKey, where: 'edge' | 'grave' | 'crypt' | 'near', near?: THREE.Vector3): Enemy {
    const t = ENEMY[k];
    const list = (this.pool[k] ||= []);
    const e = list.pop() ?? this.makeEnemy(t);
    const hpMul = 1 + this.time / 110 + (this.time > 200 ? (this.time - 200) / 80 : 0);
    e.maxHp = t.hp * (k === 'boss' ? 1 + this.save.meta.atk * 0.08 : hpMul);
    e.hp = e.maxHp;
    e.kb.set(0, 0);
    e.flash = 0;
    e.lastShield = 0;
    e.deathDust = false;
    e.summonT = 7;
    e.targetHero = false;
    e.slotX = clamp((this.rng() - 0.5) * 20, -14, 14);
    const p = e.root.position;
    const h = this.hero.position;
    if (where === 'edge') {
      const r = this.rng();
      if (r < 0.7) p.set((this.rng() - 0.5) * 28, 0, ARENA_NORTH - 2 - this.rng() * 4);
      else p.set((this.rng() < 0.5 ? -1 : 1) * (ARENA_X + 3), 0, ARENA_NORTH + this.rng() * 22);
    } else if (where === 'grave') {
      // rise from the graveyard: never near the hero and never on a fresh corpse (no "zombie revive" illusion)
      let okSpot = false;
      for (let i = 0; i < 10 && !okSpot; i++) {
        p.set((this.rng() - 0.5) * 26, 0, -24 + this.rng() * 16);
        okSpot = Math.hypot(p.x - h.x, p.z - h.z) > 8 && !this.recentDeaths.some((d) => this.time - d.t < 3 && Math.hypot(p.x - d.x, p.z - d.z) < 3.5);
      }
      if (!okSpot) {
        where = 'edge';
        p.set((this.rng() - 0.5) * 28, 0, ARENA_NORTH - 2 - this.rng() * 4);
      }
    } else if (where === 'crypt') {
      p.set(0, 0, ARENA_NORTH + 1);
    } else if (near) {
      const a = this.rng() * Math.PI * 2;
      p.set(near.x + Math.cos(a) * 3, 0, near.z + Math.sin(a) * 3);
    }
    p.y = 0;
    e.root.rotation.set(0, 0, 0);
    e.yaw = 0;
    e.root.rotation.y = 0;
    for (const m of e.mats) {
      m.emissiveIntensity = 0;
      m.transparent = false;
      m.opacity = 1;
    }
    e.anim.stopAll();
    if (where === 'grave' || where === 'crypt' || where === 'near') {
      e.state = 'spawn';
      e.anim.play('Spawn_Ground_Skeletons', false, 0, k === 'boss' ? 0.8 : 1.4, true);
      this.dust.emit(p.x, 0.2, p.z, 14, { color: COL.dust, speed: 2, up: 2.5, size: 0.9, life: 0.9, gravity: 3, jitter: 0.8 });
    } else {
      e.state = 'walk';
      e.anim.play(t.walk, true, 0, t.walkTs * (t.speed / 1.9), true);
    }
    e.st = 0;
    this.scene.add(e.root);
    this.enemies.push(e);
    return e;
  }

  private recycle(e: Enemy) {
    e.root.removeFromParent();
    e.state = 'off';
    e.anim.stopAll();
    e.telegraph = null;
    (this.pool[e.t.key] ||= []).push(e);
  }

  /** returns true if the hit killed the enemy */
  private damageEnemy(e: Enemy, dmg: number, crit: boolean, fromHero: boolean, silent = false) {
    if (e.state === 'dead' || e.state === 'sink' || e.state === 'off') return false;
    e.hp -= dmg;
    e.flash = 1;
    const p = e.root.position;
    const h = this.hero.position;
    if (!silent) {
      tmpV.set(p.x, 1.5 * e.t.scale + 0.4, p.z);
      this.dmgText.spawn(tmpV, String(Math.round(dmg)), crit ? 'c' : 'n');
      this.sparks.emit(p.x, 1.0 * e.t.scale, p.z, crit ? 16 : 9, { color: crit ? COL.gold : COL.spark, speed: 7, up: 2.5, size: 0.32, life: 0.28, gravity: 5, drag: 4 });
    }
    if (!e.t.heavy || crit) {
      const dx = p.x - h.x;
      const dz = p.z - h.z;
      const d = Math.max(0.3, Math.hypot(dx, dz));
      const f = (fromHero ? 6.5 : 3.5) * (e.t.heavy ? 0.4 : 1);
      e.kb.set((dx / d) * f, (dz / d) * f);
    }
    if (e.hp <= 0) {
      this.killEnemy(e);
      return true;
    }
    if (!e.t.heavy && e.state !== 'spawn' && e.state !== 'attack') {
      e.state = 'hit';
      e.st = 0;
      e.anim.play(this.rng() < 0.5 ? 'Hit_A' : 'Hit_B', false, 0.05, 1.7, true);
    }
    return false;
  }

  private killEnemy(e: Enemy) {
    e.state = 'dead';
    e.st = 0;
    e.anim.play(this.rng() < 0.5 ? 'Death_A' : 'Death_B', false, 0.08, e.boss ? 0.7 : 1.3, true);
    this.kills++;
    this.recentDeaths.push({ x: e.root.position.x, z: e.root.position.z, t: this.time });
    if (this.recentDeaths.length > 120) this.recentDeaths.splice(0, this.recentDeaths.length - 120);
    this.combo++;
    this.comboT = 2.2;
    const p = e.root.position;
    this.dust.emit(p.x, 1.0 * e.t.scale, p.z, e.boss ? 60 : 10, { color: COL.bone, speed: 4.5, up: 3.5, size: 0.45, life: 0.7, gravity: 9, drag: 2 });
    sfx.bone();
    const val = e.t.xp;
    const gems = e.boss ? 14 : 1;
    for (let i = 0; i < gems; i++) this.gems.push({ x: p.x + (gems > 1 ? (this.rng() - 0.5) * 3 : 0), z: p.z + (gems > 1 ? (this.rng() - 0.5) * 3 : 0), v: gems > 1 ? 3 : val, alive: true, pull: false, t: 0 });
    this.ult = Math.min(1, this.ult + (this.ultFirst ? 0.045 : 0.0105) * (e.t.xp > 1 ? 2 : 1));
    if (e.telegraph) {
      e.telegraph.alive = false;
      e.telegraph.mesh.visible = false;
      e.telegraph = null;
    }
    if (e.boss) {
      this.bossKilled = true;
      this.slow = 1.2;
      this.shake = 1;
      this.ui.toast('骷髅巨将 被斩杀！城门守住了！', 'gold');
      this.victoryT = 3.2;
      // remaining horde collapses
      for (const o of this.enemies) if (o !== e && o.state !== 'dead' && o.state !== 'sink' && o.state !== 'off') this.damageEnemy(o, 99999, false, false, true);
      this.heroAnim.playFull('Cheer', { fade: 0.2 });
    }
  }

  private updateEnemies(dt: number) {
    const h = this.hero.position;
    // spatial hash for separation
    const cell = 1.6;
    const grid = new Map<number, Enemy[]>();
    const key = (x: number, z: number) => (Math.floor(x / cell) + 512) * 2048 + (Math.floor(z / cell) + 512);
    for (const e of this.enemies) {
      if (e.state === 'dead' || e.state === 'sink' || e.state === 'off') continue;
      const k = key(e.root.position.x, e.root.position.z);
      let arr = grid.get(k);
      if (!arr) grid.set(k, (arr = []));
      arr.push(e);
    }
    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      const t = e.t;
      const p = e.root.position;
      e.st += dt;
      // flash decay
      if (e.flash > 0) {
        e.flash = Math.max(0, e.flash - dt * 9);
        for (const m of e.mats) m.emissiveIntensity = e.flash * 0.9;
      }
      if (e.state === 'dead') {
        e.anim.mixer.update(dt);
        p.x += e.kb.x * dt;
        p.z += e.kb.y * dt;
        e.kb.multiplyScalar(Math.exp(-6 * dt));
        if (e.anim.done() && e.st > 0.5) {
          e.state = 'sink';
          e.st = 0;
        }
        continue;
      }
      if (e.state === 'sink') {
        // corpse crumbles to bone dust and sinks into the earth (never stands back up)
        if (!e.deathDust) {
          e.deathDust = true;
          this.dust.emit(p.x, 0.3, p.z, e.boss ? 40 : 8, { color: COL.dust, speed: 1.6, up: 1.2, size: 0.8, life: 0.9, gravity: 0.5, jitter: 0.9 * t.scale });
        }
        p.y -= dt * (e.boss ? 1.2 : 1.1);
        if (e.st > 0.85) {
          this.recycle(e);
          this.enemies.splice(i, 1);
        }
        continue;
      }
      // knockback
      if (e.kb.lengthSq() > 0.01) {
        p.x += e.kb.x * dt;
        p.z += e.kb.y * dt;
        e.kb.multiplyScalar(Math.exp(-9 * dt));
      }
      const dxh = h.x - p.x;
      const dzh = h.z - p.z;
      const dHero = Math.hypot(dxh, dzh);
      e.targetHero = !this.dead && (dHero < t.aggro || (e.boss && dHero < 12));
      let tx: number;
      let tz: number;
      if (e.targetHero) {
        tx = h.x;
        tz = h.z;
      } else {
        tx = e.slotX;
        tz = WALL_Z - 1.0 - t.radius;
      }
      const dx = tx - p.x;
      const dz = tz - p.z;
      const dist = Math.hypot(dx, dz);
      const atGate = !e.targetHero && p.z >= WALL_Z - 1.25 - t.radius;
      const inRange = e.targetHero ? dHero < t.range * (t.ranged ? 1 : t.scale) + 0.35 : t.ranged ? Math.abs(p.z - tz) < t.range : atGate;

      switch (e.state) {
        case 'spawn':
          if (e.anim.done() || e.st > 2.5) {
            e.state = 'walk';
            e.anim.play(t.walk, true, 0.2, t.walkTs * (t.speed / 1.9));
          }
          break;
        case 'hit':
          if (e.st > 0.32) {
            e.state = 'walk';
            e.anim.play(t.walk, true, 0.12, t.walkTs * (t.speed / 1.9));
          }
          break;
        case 'cool':
          if (e.st > t.cd * 0.5) {
            e.state = 'walk';
            e.anim.play(t.walk, true, 0.15, t.walkTs * (t.speed / 1.9));
          }
          break;
        case 'walk': {
          if (inRange) {
            e.state = 'attack';
            e.st = 0;
            e.hitDone = false;
            e.anim.play(t.attack, false, 0.1, t.attackTs, true);
            if (e.boss) {
              const ring = this.rings.find((q) => !q.alive);
              const tp = e.targetHero ? h : p;
              if (ring) {
                ring.play(tp.x, tp.z, 3.4, 3.6, 1.0 / t.attackTs, COL.red, 0.25);
                e.telegraph = ring;
              }
            }
            break;
          }
          const sp = t.speed * (e.boss ? 1 : 1);
          if (dist > 0.05) {
            p.x += (dx / dist) * sp * dt;
            p.z += (dz / dist) * sp * dt;
          }
          // boss summons
          if (e.boss) {
            e.summonT -= dt;
            if (e.summonT <= 0) {
              e.summonT = 11;
              e.anim.play('Spellcast_Summon', false, 0.1, 1.2, true);
              e.state = 'cool';
              e.st = -0.6;
              for (let s = 0; s < 6; s++) this.spawnEnemy('minion', 'near', p);
              this.ui.toast('巨将召唤亡灵！', 'red');
            }
          }
          break;
        }
        case 'attack': {
          if (!e.hitDone && e.anim.progress() >= t.hitNorm) {
            e.hitDone = true;
            this.enemyStrike(e, dHero);
          }
          if (e.anim.done()) {
            e.state = 'cool';
            e.st = e.targetHero ? 0 : -1.2; // gate bashing is slower than duelling the hero
            e.anim.play('Idle_Combat', true, 0.15, 1);
          }
          break;
        }
      }
      // face movement / target
      const fx = e.state === 'walk' ? dx : e.targetHero ? dxh : 0;
      const fz = e.state === 'walk' ? dz : e.targetHero ? dzh : 1;
      if (Math.abs(fx) + Math.abs(fz) > 0.01) {
        const want = Math.atan2(fx, fz);
        let d = want - e.yaw;
        while (d > Math.PI) d -= Math.PI * 2;
        while (d < -Math.PI) d += Math.PI * 2;
        e.yaw += d * Math.min(1, dt * 8);
        e.root.rotation.y = e.yaw;
      }
      // separation
      const k0x = Math.floor(p.x / cell);
      const k0z = Math.floor(p.z / cell);
      for (let gx = -1; gx <= 1; gx++) {
        for (let gz = -1; gz <= 1; gz++) {
          const arr = grid.get((k0x + gx + 512) * 2048 + (k0z + gz + 512));
          if (!arr) continue;
          for (const o of arr) {
            if (o === e) continue;
            const ox = p.x - o.root.position.x;
            const oz = p.z - o.root.position.z;
            const d = Math.hypot(ox, oz);
            const min = t.radius + o.t.radius;
            if (d < min && d > 1e-4) {
              const push = (min - d) * (e.boss ? 0.1 : o.boss ? 0.9 : 0.5);
              p.x += (ox / d) * push;
              p.z += (oz / d) * push;
            }
          }
        }
      }
      // hero body blocking
      if (!this.dead) {
        const min = t.radius + 0.45;
        if (dHero < min && dHero > 1e-4) {
          const push = (min - dHero) * 0.6;
          p.x -= (dxh / dHero) * push;
          p.z -= (dzh / dHero) * push;
          h.x += (dxh / dHero) * push * 0.4;
          h.z += (dzh / dHero) * push * 0.4;
        }
      }
      p.z = Math.min(p.z, WALL_Z - 0.9 - t.radius);
      p.x = clamp(p.x, -ARENA_X - 4, ARENA_X + 4);
      // animation LOD: far enemies update at half rate
      e.anim.mixer.update(dt);
    }
  }

  private enemyStrike(e: Enemy, dHero: number) {
    const t = e.t;
    const p = e.root.position;
    if (e.telegraph) {
      e.telegraph = null;
    }
    if (t.ranged) {
      const target = e.targetHero ? this.hero.position : new THREE.Vector3(p.x, 0, WALL_Z);
      const dir = new THREE.Vector2(target.x - p.x, target.z - p.z).normalize();
      const from = new THREE.Vector3(p.x, 1.4, p.z);
      this.fireProjectile('ebolt', t.dmg, 0, from, dir);
      return;
    }
    if (e.boss) {
      const h = this.hero.position;
      const tp = e.targetHero ? h : p;
      this.shockwave(tp.x, tp.z, 3.6, false);
      this.shake = Math.max(this.shake, 0.7);
      sfx.boom();
      if (Math.hypot(h.x - tp.x, h.z - tp.z) < 3.6) this.hurtHero(t.dmg);
      if (!e.targetHero || p.z > WALL_Z - 4) this.hurtGate(t.gateDmg);
      return;
    }
    if (e.targetHero) {
      if (dHero < t.range * t.scale + 0.6) this.hurtHero(t.dmg);
    } else {
      this.hurtGate(t.gateDmg);
      this.dust.emit(p.x, 1.4, WALL_Z - 0.6, 3, { color: COL.dust, speed: 2, up: 1, size: 0.5, life: 0.5, gravity: 4 });
    }
  }

  private hurtHero(dmg: number) {
    if (this.invuln > 0 || this.dead) return;
    this.hp -= dmg;
    this.invuln = 0.45;
    this.ui.flash('hurt');
    sfx.hurt();
    this.shake = Math.max(this.shake, 0.25);
    const h = this.hero.position;
    tmpV.set(h.x, 2.6, h.z);
    this.dmgText.spawn(tmpV, `-${Math.round(dmg)}`, 'h');
    if (!this.attacking) this.heroAnim.play('U', 'Hit_A', { loop: false, fade: 0.05, ts: 1.6, restart: true });
    if (this.hp <= 0) {
      this.hp = 0;
      this.dead = true;
      this.heroAnim.playFull('Death_A', { loop: false, fade: 0.1 });
      setTimeout(() => this.goDown('hero'), 1300);
    }
  }

  private hurtGate(dmg: number) {
    if (this.phase !== 'play') return;
    this.gate -= dmg;
    sfx.gateHit();
    const k = this.gate / this.stats.gateMax;
    if (this.wallBreaks === 0 && k < 0.6) {
      this.wallBreaks = 1;
      this.world.breakWallPiece();
      this.ui.toast('城墙裂开了！', 'red');
    } else if (this.wallBreaks === 1 && k < 0.3) {
      this.wallBreaks = 2;
      this.world.breakWallPiece();
      this.ui.toast('城门快撑不住了！', 'red');
    }
    this.ui.flash('gate');
    if (this.gate <= 0) {
      this.gate = 0;
      this.goDown('gate');
    }
  }

  private goDown(kind: 'hero' | 'gate') {
    if (this.phase !== 'play') return;
    this.phase = 'down';
    sfx.stopMusic();
    this.ui.down(kind, !this.revived);
  }

  // ------------------------------------------------------------ projectiles
  private updateProjectiles(dt: number) {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const pr = this.projectiles[i];
      pr.life -= dt;
      if (pr.kind === 'bolt' && pr.target && pr.target.state !== 'dead' && pr.target.state !== 'sink' && pr.target.state !== 'off') {
        const t = pr.target.root.position;
        tmpV.set(t.x - pr.pos.x, 0.9 - pr.pos.y, t.z - pr.pos.z).normalize().multiplyScalar(22);
        pr.vel.lerp(tmpV, Math.min(1, dt * 8));
      }
      pr.pos.addScaledVector(pr.vel, dt);
      pr.mesh.position.copy(pr.pos);
      const yaw = Math.atan2(pr.vel.x, pr.vel.z);
      if (pr.kind === 'wave') {
        pr.mesh.rotation.set(-Math.PI / 2, 0, 0);
        pr.mesh.rotation.order = 'YXZ';
        pr.mesh.rotation.y = yaw;
        pr.mesh.rotation.x = -Math.PI / 2;
        pr.mesh.rotation.z = Math.PI / 2;
        ((pr.mesh as THREE.Mesh).material as THREE.MeshBasicMaterial).opacity = Math.min(0.9, pr.life * 3);
      } else if (pr.kind === 'knife' || pr.kind === 'bolt') {
        pr.mesh.rotation.set(Math.PI / 2, 0, -yaw, 'YXZ');
        pr.mesh.rotation.y = yaw;
        pr.mesh.rotation.x = Math.PI / 2;
      } else {
        this.sparks.emit(pr.pos.x, pr.pos.y, pr.pos.z, 1, { color: pr.kind === 'fire' ? COL.fire : COL.purple, speed: 0.6, size: 0.5, life: 0.3, drag: 1 });
      }
      let dead = pr.life <= 0;
      if (pr.kind === 'ebolt') {
        const h = this.hero.position;
        if (Math.hypot(pr.pos.x - h.x, pr.pos.z - h.z) < 0.7) {
          this.hurtHero(pr.dmg);
          dead = true;
        } else if (pr.pos.z > WALL_Z - 1) {
          this.hurtGate(pr.dmg * 0.5);
          dead = true;
        }
      } else {
        for (const e of this.enemies) {
          if (e.state === 'dead' || e.state === 'sink' || e.state === 'off' || pr.hit.has(e.id)) continue;
          const d = Math.hypot(e.root.position.x - pr.pos.x, e.root.position.z - pr.pos.z);
          if (d > pr.r + e.t.radius) continue;
          pr.hit.add(e.id);
          const crit = this.rng() < this.stats.crit;
          this.damageEnemy(e, pr.dmg * (crit ? 2 : 1), crit, pr.kind !== 'bolt');
          if (pr.splash > 0) {
            this.explode(pr.pos.x, pr.pos.z, pr.splash, pr.dmg * 0.6, e.id);
            dead = true;
            break;
          }
          pr.pierce--;
          if (pr.pierce <= 0) {
            dead = true;
            break;
          }
        }
      }
      if (dead) {
        pr.mesh.removeFromParent();
        if (pr.kind === 'wave') this.waveMeshPool.push(pr.mesh as THREE.Mesh);
        this.projectiles.splice(i, 1);
      }
    }
  }

  private explode(x: number, z: number, r: number, dmg: number, skipId = -1) {
    this.sparks.emit(x, 0.8, z, 26, { color: COL.fire, speed: 6, up: 3, size: 0.6, life: 0.45, gravity: 4 });
    const ring = this.rings.find((q) => !q.alive);
    ring?.play(x, z, 0.3, r, 0.3, COL.fire, 0.3);
    sfx.boom();
    for (const e of this.enemies) {
      if (e.id === skipId || e.state === 'dead' || e.state === 'sink' || e.state === 'off') continue;
      if (Math.hypot(e.root.position.x - x, e.root.position.z - z) < r + e.t.radius) this.damageEnemy(e, dmg, false, false);
    }
  }

  // ------------------------------------------------------------ skills
  private rebuildShields() {
    for (const s of this.shields) s.removeFromParent();
    this.shields = [];
    const n = (this.levels.shields ?? 0) + 1;
    for (let i = 0; i < n; i++) {
      const g = new THREE.Group();
      const sh = cloneProp(this.assets, 'shield_badge_color');
      sh.scale.setScalar(1.25);
      g.add(sh);
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTexture(), color: 0xffd36a, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.55 }));
      glow.scale.setScalar(1.6);
      g.add(glow);
      this.scene.add(g);
      this.shields.push(g);
    }
  }

  private rebuildTurrets() {
    for (const t of this.turrets) t.obj.removeFromParent();
    this.turrets = [];
    const n = this.levels.ballista ?? 0;
    for (let i = 0; i < n; i++) {
      const m = this.world.turretMounts[i];
      const cb = cloneProp(this.assets, 'crossbow_2handed');
      cb.scale.setScalar(1.05);
      cb.position.copy(m);
      this.scene.add(cb);
      this.turrets.push({ obj: cb, cd: 0.3 * i });
    }
  }

  private updateSkills(dt: number) {
    const h = this.hero.position;
    const dmg = this.heroDef.dmg * this.stats.dmg;
    // orbit shields
    if (this.shields.length) {
      const lv = this.levels.shields ?? 1;
      this.shieldAngle += dt * 2.7 * (1 + 0.15 * (lv - 1));
      const n = this.shields.length;
      const R = 2.3;
      this.shields.forEach((s, i) => {
        const a = this.shieldAngle + (i / n) * Math.PI * 2;
        s.position.set(h.x + Math.cos(a) * R, 1.1, h.z + Math.sin(a) * R);
        s.rotation.y = -a + Math.PI / 2;
        for (const e of this.enemies) {
          if (e.state === 'dead' || e.state === 'sink' || e.state === 'off') continue;
          if (this.time - e.lastShield < 0.45) continue;
          if (Math.hypot(e.root.position.x - s.position.x, e.root.position.z - s.position.z) < 0.85 + e.t.radius) {
            e.lastShield = this.time;
            this.damageEnemy(e, dmg * 0.55, false, true);
          }
        }
      });
    }
    // turrets
    const blv = this.levels.ballista ?? 0;
    for (const t of this.turrets) {
      t.cd -= dt;
      const target = this.nearestEnemy(t.obj.position.x, t.obj.position.z - 6, 16);
      if (target) {
        const yaw = Math.atan2(target.root.position.x - t.obj.position.x, target.root.position.z - t.obj.position.z);
        t.obj.rotation.y = damp(t.obj.rotation.y, yaw, 12, dt);
        if (t.cd <= 0) {
          t.cd = 1.05 / (1 + 0.15 * (blv - 1));
          const from = t.obj.position.clone();
          const dir = new THREE.Vector2(target.root.position.x - from.x, target.root.position.z - from.z).normalize();
          this.fireProjectile('bolt', dmg * 0.75, 0, from, dir, target);
        }
      }
    }
    // chain lightning
    const llv = this.levels.lightning ?? 0;
    if (llv) {
      this.skillT.l = (this.skillT.l ?? 0.5) - dt;
      if (this.skillT.l <= 0) {
        this.skillT.l = 2.6 * Math.pow(0.88, llv - 1);
        let cur = this.nearestEnemy(h.x, h.z, 11);
        const hit = new Set<number>();
        let from = new THREE.Vector3(cur ? cur.root.position.x : h.x, 9, cur ? cur.root.position.z : h.z);
        let n = 3 + (llv - 1) * 2;
        while (cur && n-- > 0) {
          hit.add(cur.id);
          const to = new THREE.Vector3(cur.root.position.x, 1, cur.root.position.z);
          this.boltFx(from, to);
          this.damageEnemy(cur, dmg * 0.95, false, false);
          from = to;
          let next: Enemy | null = null;
          let bd = 16;
          for (const e of this.enemies) {
            if (hit.has(e.id) || e.state === 'dead' || e.state === 'sink' || e.state === 'off') continue;
            const d = (e.root.position.x - to.x) ** 2 + (e.root.position.z - to.z) ** 2;
            if (d < bd) {
              bd = d;
              next = e;
            }
          }
          cur = next;
        }
        if (hit.size) sfx.hit(true);
      }
    }
    // holy fire ring
    const flv = this.levels.fire ?? 0;
    if (flv) {
      this.skillT.f = (this.skillT.f ?? 1) - dt;
      if (this.skillT.f <= 0) {
        this.skillT.f = 3;
        const r = 2.8 * (1 + 0.18 * (flv - 1));
        const ring = this.rings.find((q) => !q.alive);
        ring?.play(h.x, h.z, 0.4, r, 0.4, COL.fire, 0.35);
        for (let k = 0; k < 28; k++) {
          const a = (k / 28) * Math.PI * 2;
          this.sparks.emit(h.x + Math.cos(a) * r * 0.8, 0.3, h.z + Math.sin(a) * r * 0.8, 1, { color: COL.fire, speed: 1, up: 4, size: 0.7, life: 0.5, gravity: -1 });
        }
        sfx.fire();
        for (const e of this.enemies) {
          if (e.state === 'dead' || e.state === 'sink' || e.state === 'off') continue;
          if (Math.hypot(e.root.position.x - h.x, e.root.position.z - h.z) < r + e.t.radius) this.damageEnemy(e, dmg * 1.1 * (1 + 0.3 * (flv - 1)), false, true);
        }
      }
    }
  }

  private boltFx(a: THREE.Vector3, b: THREE.Vector3) {
    const steps = Math.max(6, Math.round(a.distanceTo(b) / 0.3));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const j = Math.sin(t * Math.PI) * 0.45;
      this.sparks.emit(a.x + (b.x - a.x) * t + (Math.random() - 0.5) * j, a.y + (b.y - a.y) * t, a.z + (b.z - a.z) * t + (Math.random() - 0.5) * j, 1, { color: COL.blue, speed: 0.3, size: 0.42, life: 0.16, drag: 1 });
    }
    this.sparks.emit(b.x, 0.5, b.z, 10, { color: COL.white, speed: 5, up: 2, size: 0.3, life: 0.25, gravity: 4 });
  }

  // ------------------------------------------------------------ gems / xp
  private updateGems(dt: number) {
    const h = this.hero.position;
    const mag = this.stats.magnet;
    let n = 0;
    for (let i = this.gems.length - 1; i >= 0; i--) {
      const g = this.gems[i];
      g.t += dt;
      const dx = h.x - g.x;
      const dz = h.z - g.z;
      const d = Math.hypot(dx, dz);
      if (d < mag || g.pull || g.t > 9) {
        g.pull = true;
        const sp = 7 + g.t * 4;
        g.x += (dx / Math.max(d, 1e-3)) * Math.min(d, sp * dt);
        g.z += (dz / Math.max(d, 1e-3)) * Math.min(d, sp * dt);
      }
      if (d < 0.6) {
        this.gems.splice(i, 1);
        this.gainXp(g.v);
        sfx.gem();
        continue;
      }
      if (n < this.gemMesh.instanceMatrix.count) {
        const y = 0.45 + Math.sin(g.t * 5 + i) * 0.1;
        tmpQ.setFromEuler(new THREE.Euler(0, g.t * 3, 0));
        const s = g.v > 1 ? 1.5 : 1;
        tmpM.compose(tmpV.set(g.x, y, g.z), tmpQ, tmpV2.set(s, s * 1.3, s));
        this.gemMesh.setMatrixAt(n++, tmpM);
      }
    }
    this.gemMesh.count = n;
    this.gemMesh.instanceMatrix.needsUpdate = true;
  }

  private gainXp(v: number) {
    this.xp += v;
    let need = xpForLevel(this.level);
    while (this.xp >= need) {
      this.xp -= need;
      this.level++;
      this.pendingLevels++;
      need = xpForLevel(this.level);
    }
    if (this.pendingLevels > 0 && this.phase === 'play' && !this.dead && this.victoryT < 0) {
      this.phase = 'levelup';
      sfx.levelUp();
      const h = this.hero.position;
      this.sparks.emit(h.x, 1, h.z, 40, { color: COL.soul, speed: 4, up: 5, size: 0.4, life: 0.8, gravity: 2 });
      this.ui.levelUp(rollChoices(this.levels, this.rng, this.level), this.levels);
    }
  }

  private updateShadows() {
    this.shadows.begin();
    for (const e of this.enemies) {
      if (e.state === 'off' || e.state === 'sink') continue;
      this.shadows.add(e.root.position.x, e.root.position.z, 0.62 * e.t.scale);
    }
    this.shadows.end();
  }

  // ------------------------------------------------------------ camera
  private updateCamera(dt: number) {
    const h = this.hero.position;
    const portrait = this.camera.aspect < 0.8;
    if (this.phase === 'menu' || this.phase === 'loading') {
      const a = this.menuOrbit;
      this.camTarget.set(0, 1.4, 4.5);
      this.camPos.set(Math.sin(a) * 5.5, 3.2, 4.5 - Math.cos(a) * 5.5 - 0.5);
      this.camPos.set(Math.sin(a * 0.8) * 2.2, 2.6, 4.5 - 6.2);
      this.camera.position.lerp(this.camPos, 1 - Math.exp(-3 * dt));
      this.camera.lookAt(this.camTarget);
      return;
    }
    const tz = clamp(h.z - (portrait ? 2.6 : 1.6), ARENA_NORTH + 6, WALL_Z - (portrait ? 7.4 : 6.4));
    const tx = clamp(h.x, -ARENA_X + (portrait ? 4 : 7), ARENA_X - (portrait ? 4 : 7));
    this.camTarget.x = damp(this.camTarget.x, tx, 6, dt);
    this.camTarget.z = damp(this.camTarget.z, tz, 6, dt);
    this.camTarget.y = 0.8;
    const off = portrait ? new THREE.Vector3(0, 15.5, 11.5) : new THREE.Vector3(0, 11.5, 10);
    this.camera.position.copy(this.camTarget).add(off);
    if (this.shake > 0.001) {
      const s = this.shake * this.shake * 0.55;
      this.camera.position.x += (Math.random() - 0.5) * s;
      this.camera.position.y += (Math.random() - 0.5) * s;
      this.camera.position.z += (Math.random() - 0.5) * s;
      this.shake *= Math.exp(-7 * dt);
    }
    this.camera.lookAt(this.camTarget);
    // keep the moon shadow frustum centred on the action
    this.world.moon.position.set(this.camTarget.x - 9, 22, this.camTarget.z - 6);
    this.world.moon.target.position.copy(this.camTarget);
  }

  // ------------------------------------------------------------ results
  private finish(victory: boolean) {
    if (this.phase === 'results') return;
    this.phase = 'results';
    sfx.stopMusic();
    if (victory) sfx.victory();
    else sfx.defeat();
    let shot: string | null = null;
    try {
      this.renderer.render(this.scene, this.camera);
      shot = this.renderer.domElement.toDataURL('image/jpeg', 0.82);
    } catch {
      shot = null;
    }
    const gold = Math.round(this.kills * 0.35 + Math.floor(this.time / 10) * 2 + (victory ? 150 : 0) + (this.bossKilled ? 50 : 0));
    this.ui.results({
      victory, kills: this.kills, time: this.time, wave: this.wave(), level: this.level, gold, seed: this.seed, daily: this.daily,
      hero: this.heroDef.id, shot, bossKilled: this.bossKilled,
    });
  }

  // debug / automated QA hooks
  debugState() {
    return {
      phase: this.phase, time: this.time, kills: this.kills, hp: this.hp, gate: this.gate, level: this.level, ult: this.ult,
      enemies: this.enemies.length,
      states: this.enemies.reduce((m, e) => ((m[e.state] = (m[e.state] || 0) + 1), m), {} as Record<string, number>),
      attacking: this.attacking, clip: this.atkClip, hitNorm: this.hitNorm, heroY: this.hero.position.y,
      calls: this.renderer.info.render.calls,
    };
  }
  debugSetTime(t: number) {
    this.time = t;
  }
  debugGrantUlt() {
    this.ult = 1;
  }
}

export { HERO_DEFS };
