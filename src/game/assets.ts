import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

export const CHARACTER_FILES = [
  'Knight', 'Barbarian', 'Mage', 'Rogue_Hooded',
  'Skeleton_Minion', 'Skeleton_Warrior', 'Skeleton_Rogue', 'Skeleton_Mage',
] as const;
export type CharacterName = (typeof CHARACTER_FILES)[number];

const UPPER_BONES = new Set([
  'spine', 'chest', 'head',
  'upperarm.l', 'lowerarm.l', 'wrist.l', 'hand.l', 'handslot.l', 'elbowIK.l', 'handIK.l',
  'upperarm.r', 'lowerarm.r', 'wrist.r', 'hand.r', 'handslot.r', 'elbowIK.r', 'handIK.r',
]);

export interface Assets {
  templates: Record<CharacterName, THREE.Object3D>;
  clips: Record<string, THREE.AnimationClip>;
  upper: Record<string, THREE.AnimationClip>;
  lower: Record<string, THREE.AnimationClip>;
  props: Record<string, THREE.Object3D>;
  ground: { diff: THREE.Texture; nor: THREE.Texture; arm: THREE.Texture };
  path: { diff: THREE.Texture; nor: THREE.Texture; arm: THREE.Texture };
}

function boneOfTrack(name: string) {
  return name.split('.').slice(0, -1).join('.');
}

function splitClip(clip: THREE.AnimationClip, upper: boolean) {
  const tracks = clip.tracks.filter((t) => {
    const b = boneOfTrack(t.name);
    return upper ? UPPER_BONES.has(b) : !UPPER_BONES.has(b);
  });
  return new THREE.AnimationClip(`${clip.name}_${upper ? 'U' : 'L'}`, clip.duration, tracks);
}

// Merge skinned body parts that share skeleton + bind matrix + material into one SkinnedMesh (fewer draw calls).
function mergeSkinnedParts(root: THREE.Object3D) {
  const parts: THREE.SkinnedMesh[] = [];
  root.traverse((o) => {
    if ((o as THREE.SkinnedMesh).isSkinnedMesh) parts.push(o as THREE.SkinnedMesh);
  });
  const groups = new Map<THREE.Material, THREE.SkinnedMesh[]>();
  for (const p of parts) {
    const m = p.material as THREE.Material;
    if (!groups.has(m)) groups.set(m, []);
    groups.get(m)!.push(p);
  }
  for (const [mat, list] of groups) {
    if (list.length < 2) continue;
    const skeleton = list[0].skeleton;
    const bind = list[0].bindMatrix;
    if (!list.every((p) => p.skeleton === skeleton && p.bindMatrix.equals(bind) && p.parent === list[0].parent)) continue;
    const keys = ['position', 'normal', 'uv', 'skinIndex', 'skinWeight'];
    const geos = list.map((p) => {
      const g = p.geometry.clone();
      for (const k of Object.keys(g.attributes)) if (!keys.includes(k)) g.deleteAttribute(k);
      for (const k of keys) {
        const a = g.getAttribute(k) as THREE.BufferAttribute | undefined;
        if (a && (a as any).isInterleavedBufferAttribute) g.setAttribute(k, (a as any).clone());
      }
      return g;
    });
    const merged = mergeGeometries(geos, false);
    if (!merged) continue;
    const mesh = new THREE.SkinnedMesh(merged, mat);
    mesh.name = `Body_${list.length}`;
    list[0].parent!.add(mesh);
    mesh.position.copy(list[0].position);
    mesh.quaternion.copy(list[0].quaternion);
    mesh.scale.copy(list[0].scale);
    mesh.bind(skeleton, bind);
    for (const p of list) p.removeFromParent();
  }
}

function prepTexture(t: THREE.Texture, srgb: boolean, repeat: number) {
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(repeat, repeat);
  t.anisotropy = 8;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  return t;
}

export async function loadAssets(onProgress: (p: number) => void): Promise<Assets> {
  const manager = new THREE.LoadingManager();
  manager.onProgress = (_u, loaded, total) => onProgress(loaded / total);
  const gltfLoader = new GLTFLoader(manager);
  const texLoader = new THREE.TextureLoader(manager);
  const base = import.meta.env.BASE_URL;
  const load = (f: string) => gltfLoader.loadAsync(`${base}models/${f}.glb`);
  const tex = (f: string) => texLoader.loadAsync(`${base}tex/${f}.webp`);

  const [chars, anims, props, gd, gn, ga, pd, pn, pa] = await Promise.all([
    Promise.all(CHARACTER_FILES.map((f) => load(f))),
    load('Anims'),
    load('Props'),
    tex('forest_ground_06_diff'), tex('forest_ground_06_nor_gl'), tex('forest_ground_06_arm'),
    tex('stony_dirt_path_diff'), tex('stony_dirt_path_nor_gl'), tex('stony_dirt_path_arm'),
  ]);

  const templates = {} as Record<CharacterName, THREE.Object3D>;
  chars.forEach((g: GLTF, i) => {
    const root = g.scene;
    mergeSkinnedParts(root);
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.castShadow = true;
        m.receiveShadow = false;
        m.frustumCulled = false;
        const mat = m.material as THREE.MeshStandardMaterial;
        if (mat && mat.isMeshStandardMaterial) {
          mat.roughness = Math.max(0.55, mat.roughness);
          mat.metalness = Math.min(0.25, mat.metalness);
          if (mat.map) mat.map.anisotropy = 4;
        }
      }
    });
    templates[CHARACTER_FILES[i]] = root;
  });

  const clips: Record<string, THREE.AnimationClip> = {};
  const upper: Record<string, THREE.AnimationClip> = {};
  const lower: Record<string, THREE.AnimationClip> = {};
  for (const c of anims.animations) {
    // drop scale tracks (KayKit rigs are unscaled) for cheaper mixing
    c.tracks = c.tracks.filter((t) => !t.name.endsWith('.scale'));
    clips[c.name] = c;
    upper[c.name] = splitClip(c, true);
    lower[c.name] = splitClip(c, false);
  }

  const propMap: Record<string, THREE.Object3D> = {};
  for (const child of props.scene.children) {
    child.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.castShadow = true;
        m.receiveShadow = true;
      }
    });
    propMap[child.name] = child;
  }

  return {
    templates,
    clips,
    upper,
    lower,
    props: propMap,
    ground: { diff: prepTexture(gd, true, 9), nor: prepTexture(gn, false, 9), arm: prepTexture(ga, false, 9) },
    path: { diff: prepTexture(pd, true, 3), nor: prepTexture(pn, false, 3), arm: prepTexture(pa, false, 3) },
  };
}

export function cloneCharacter(assets: Assets, name: CharacterName) {
  const obj = SkeletonUtils.clone(assets.templates[name]);
  return obj;
}

export function cloneProp(assets: Assets, name: string) {
  const src = assets.props[name];
  if (!src) throw new Error(`prop ${name} missing`);
  return src.clone(true);
}

export function findBone(root: THREE.Object3D, name: string) {
  let found: THREE.Object3D | null = null;
  root.traverse((o) => {
    if (!found && o.name === name) found = o;
  });
  return found as THREE.Object3D | null;
}

// Local-space segment (hilt->tip) of a weapon mesh along its longest bbox axis.
export function weaponSegment(weapon: THREE.Object3D) {
  const box = new THREE.Box3();
  weapon.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(weapon.matrixWorld).invert();
  weapon.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) {
      m.geometry.computeBoundingBox();
      const b = m.geometry.boundingBox!.clone().applyMatrix4(new THREE.Matrix4().multiplyMatrices(inv, m.matrixWorld));
      box.union(b);
    }
  });
  const size = box.getSize(new THREE.Vector3());
  const axis = size.x > size.y ? (size.x > size.z ? 'x' : 'z') : size.y > size.z ? 'y' : 'z';
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = box.getCenter(new THREE.Vector3());
  a.copy(c);
  b.copy(c);
  // tip = the end farther from the grip origin (0,0,0)
  const lo = box.min[axis];
  const hi = box.max[axis];
  if (Math.abs(hi) >= Math.abs(lo)) {
    a[axis] = lo + (hi - lo) * 0.28;
    b[axis] = hi;
  } else {
    a[axis] = hi - (hi - lo) * 0.28;
    b[axis] = lo;
  }
  return { base: a, tip: b };
}
