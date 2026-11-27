import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { cloneProp, type Assets } from './assets';
import { mulberry32 } from '../core/rng';

export const WALL_Z = 9; // castle wall line (near camera)
export const ARENA_X = 15;
export const ARENA_NORTH = -30;

export interface World {
  wall: THREE.Group;
  wallPieces: { obj: THREE.Object3D; x: number; broken: boolean }[];
  torches: { light: THREE.PointLight; base: number; flame: THREE.Object3D }[];
  turretMounts: THREE.Vector3[];
  moon: THREE.DirectionalLight;
  obstacles: { x: number; z: number; r: number }[];
  breakWallPiece: () => void;
}

export function buildWorld(scene: THREE.Scene, renderer: THREE.WebGLRenderer, assets: Assets, mobile: boolean): World {
  // --- atmosphere ---
  scene.background = new THREE.Color(0x120f22);
  scene.fog = new THREE.FogExp2(0x1a1630, 0.021);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = 0.22;

  const hemi = new THREE.HemisphereLight(0x8d93d6, 0x3a2a20, 1.35);
  scene.add(hemi);
  const moon = new THREE.DirectionalLight(0xc9d2ff, 2.1);
  moon.position.set(-9, 22, -6);
  moon.castShadow = true;
  moon.shadow.mapSize.set(mobile ? 1024 : 2048, mobile ? 1024 : 2048);
  const sc = moon.shadow.camera;
  sc.left = -18;
  sc.right = 18;
  sc.top = 18;
  sc.bottom = -18;
  sc.near = 1;
  sc.far = 60;
  moon.shadow.bias = -0.0006;
  moon.shadow.normalBias = 0.03;
  scene.add(moon, moon.target);
  // cool rim light from the crypt side so silhouettes pop against the dark ground
  const rim = new THREE.DirectionalLight(0x8fa8ff, 1.3);
  rim.position.set(4, 9, -20);
  scene.add(rim);

  // --- ground (Poly Haven forest ground PBR) ---
  const groundMat = new THREE.MeshStandardMaterial({
    map: assets.ground.diff,
    normalMap: assets.ground.nor,
    roughnessMap: assets.ground.arm,
    aoMap: assets.ground.arm,
    color: 0x9a90a0,
    roughness: 1,
    metalness: 0,
    normalScale: new THREE.Vector2(1.2, 1.2),
  });
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(90, 90), groundMat);
  ground.geometry.setAttribute('uv1', ground.geometry.attributes.uv);
  ground.rotation.x = -Math.PI / 2;
  ground.position.z = -8;
  ground.receiveShadow = true;
  scene.add(ground);

  // road from crypt to gate (stony dirt path)
  const pathMat = new THREE.MeshStandardMaterial({
    map: assets.path.diff,
    normalMap: assets.path.nor,
    roughnessMap: assets.path.arm,
    color: 0xb0a49a,
    roughness: 1,
    transparent: true,
    alphaMap: makePathAlpha(),
  });
  const road = new THREE.Mesh(new THREE.PlaneGeometry(9, 44), pathMat);
  road.rotation.x = -Math.PI / 2;
  road.position.set(0, 0.012, -13);
  road.receiveShadow = true;
  scene.add(road);

  // --- castle wall with central gate ---
  const wall = new THREE.Group();
  wall.position.z = WALL_Z + 0.5;
  const wallPieces: World['wallPieces'] = [];
  for (let i = -5; i <= 5; i++) {
    const name = i === 0 ? 'wall_gated' : 'wall';
    const piece = cloneProp(assets, name);
    piece.position.set(i * 4, 0, 0);
    wall.add(piece);
    wallPieces.push({ obj: piece, x: i * 4, broken: false });
  }
  // pillars flanking the gate + banners
  for (const s of [-1, 1]) {
    const pil = cloneProp(assets, 'pillar_decorated');
    pil.position.set(s * 2.1, 0, -0.35);
    wall.add(pil);
    const ban = cloneProp(assets, 'banner_shield_red');
    ban.position.set(s * 6, 0.1, -1.25);
    ban.rotation.y = Math.PI;
    wall.add(ban);
    const bar = cloneProp(assets, 'barrier');
    bar.position.set(s * 9.5, 0, -2.2);
    wall.add(bar);
  }
  scene.add(wall);

  // torches on the wall front (warm key lights)
  const torches: World['torches'] = [];
  const torchXs = mobile ? [-4.2, 4.2] : [-10, -4.2, 4.2, 10];
  for (const x of torchXs) {
    const t = cloneProp(assets, 'torch_mounted');
    t.position.set(x, 2.6, WALL_Z - 0.05);
    t.rotation.y = Math.PI;
    scene.add(t);
    const light = new THREE.PointLight(0xff8c3a, 38, 15, 1.8);
    light.position.set(x, 3.3, WALL_Z - 0.9);
    scene.add(light);
    const flame = makeFlameSprite();
    flame.position.set(x, 3.25, WALL_Z - 0.35);
    scene.add(flame);
    torches.push({ light, base: 38, flame });
  }

  // --- graveyard decor (seeded so every run looks the same) ---
  const rng = mulberry32(1337);
  const obstacles: World['obstacles'] = [];
  const place = (name: string, x: number, z: number, rot = rng() * Math.PI * 2, s = 1, solid = 0) => {
    const o = cloneProp(assets, name);
    o.position.set(x, 0, z);
    o.rotation.y = rot;
    o.scale.setScalar(s);
    scene.add(o);
    if (solid > 0) obstacles.push({ x, z, r: solid * s });
    return o;
  };
  const graves = ['grave_A', 'grave_B', 'gravestone', 'gravemarker_A', 'gravemarker_B', 'grave_A_destroyed'];
  for (let i = 0; i < (mobile ? 26 : 40); i++) {
    const side = rng() < 0.5 ? -1 : 1;
    const x = side * (5.5 + rng() * 9.5);
    const z = -26 + rng() * 26;
    place(graves[(rng() * graves.length) | 0], x, z, (rng() - 0.5) * 0.6, 0.9 + rng() * 0.25, 0.55);
  }
  for (let i = 0; i < 14; i++) {
    const x = (rng() - 0.5) * 26;
    const z = -28 + rng() * 32;
    place(rng() < 0.5 ? 'bone_A' : rng() < 0.5 ? 'bone_B' : 'skull', x, z, undefined, 0.8);
  }
  place('ribcage', -3.5, -6, 0.4);
  place('ribcage', 4.2, -15, 1.4);
  // big landmarks
  place('crypt', 0, -36, 0, 1.1);
  place('arch_gate', 0, -29.5, 0, 1.3);
  for (const s of [-1, 1]) {
    place('post_skull', s * 4.2, -29.4, 0, 1);
    place('tree_dead_large', s * 17.5, -4 + rng() * 3, undefined, 1.6);
    place('tree_dead_large', s * 18.5, -20 + rng() * 3, undefined, 1.7);
    place('tree_pine_orange_large', s * 21, -12, undefined, 1.3);
    place('tree_dead_medium', s * 16.5, -27, undefined, 1.5);
    place('post_lantern', s * 4.8, -2, s > 0 ? Math.PI : 0, 1, 0.4);
    place('post_lantern', s * 4.8, -16, s > 0 ? Math.PI : 0, 1, 0.4);
    place('pumpkin_orange_jackolantern', s * 6.5, 6.2, rng() * 6, 0.8, 0.5);
    place('candle_triple', s * 3.4, 6.8, 0, 1.3);
    place('barrel_large', s * 12.5, 7.0, rng(), 0.8, 0.6);
    place('crates_stacked', s * 14.2, 6.6, rng(), 0.8, 0.8);
    for (let k = 0; k < 7; k++) {
      const f = place(k % 3 === 2 ? 'fence_broken' : 'fence', s * 15.8, 5 - k * 4.2, Math.PI / 2, 1);
      f.position.x += (rng() - 0.5) * 0.3;
    }
  }
  // lantern glows (cheap emissive sprites instead of real lights)
  for (const [x, z] of [[-4.8, -2], [4.8, -2], [-4.8, -16], [4.8, -16]] as const) {
    const g = makeFlameSprite(0xffc070, 1.6);
    g.position.set(x + (x > 0 ? -0.9 : 0.9), 2.95, z);
    scene.add(g);
  }
  // eerie crypt light
  const cryptLight = new THREE.PointLight(0x7a5cff, 60, 26, 1.6);
  cryptLight.position.set(0, 4, -30);
  scene.add(cryptLight);

  // turret mounts on the wall top
  const turretMounts = [-2.9, 2.9, -7, 7, 0].map((x) => new THREE.Vector3(x, 4.05, WALL_Z + 0.3));

  const breakWallPiece = () => {
    const cand = wallPieces.filter((p) => !p.broken && p.x !== 0).sort((a, b) => Math.abs(a.x) - Math.abs(b.x));
    const p = cand[0];
    if (!p) return;
    p.broken = true;
    const b = cloneProp(assets, 'wall_broken');
    b.position.copy(p.obj.position);
    wall.add(b);
    p.obj.removeFromParent();
    p.obj = b;
    const r = cloneProp(assets, 'rubble_half');
    r.position.set(p.x - 2, 0, WALL_Z - 1.1);
    r.scale.setScalar(0.45);
    scene.add(r);
  };

  return { wall, wallPieces, torches, turretMounts, moon, obstacles, breakWallPiece };
}

function makePathAlpha() {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 256;
  const g = c.getContext('2d')!;
  const grd = g.createLinearGradient(0, 0, 64, 0);
  grd.addColorStop(0, 'rgba(0,0,0,1)');
  grd.addColorStop(0.22, 'rgba(255,255,255,1)');
  grd.addColorStop(0.78, 'rgba(255,255,255,1)');
  grd.addColorStop(1, 'rgba(0,0,0,1)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 256);
  const t = new THREE.CanvasTexture(c);
  return t;
}

let flameTex: THREE.Texture | null = null;
export function glowTexture() {
  if (flameTex) return flameTex;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  grd.addColorStop(0, 'rgba(255,255,255,1)');
  grd.addColorStop(0.25, 'rgba(255,255,255,0.65)');
  grd.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grd;
  g.fillRect(0, 0, 64, 64);
  flameTex = new THREE.CanvasTexture(c);
  return flameTex;
}

export function makeFlameSprite(color = 0xff9a3c, size = 1.3) {
  const m = new THREE.SpriteMaterial({ map: glowTexture(), color, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
  const s = new THREE.Sprite(m);
  s.scale.setScalar(size);
  return s;
}
