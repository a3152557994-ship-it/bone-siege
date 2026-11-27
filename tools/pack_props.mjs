// Packs selected CC0 KayKit environment props + skeleton weapons into one Props.glb.
// Each prop becomes a top-level node named after the asset so the game can clone by name.
import { NodeIO, Document } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { mergeDocuments, prune, dedup, quantize, flatten, join, weld } from '@gltf-transform/functions';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const V = path.join(ROOT, 'art/vendor');
const OUT = path.join(ROOT, 'public/models/Props.glb');

const HALLOWEEN = path.join(V, 'halloween/addons/kaykit_halloween_bits/Assets/gltf');
const DUNGEON = path.join(V, 'dungeon/addons/kaykit_dungeon_remastered/Assets/gltf');
const SKEL = path.join(V, 'skeletons/addons/kaykit_character_pack_skeletons/Assets/gltf');

function findFile(dir, base) {
  for (const cand of [`${base}.gltf.glb`, `${base}.glb`, `${base}.gltf`]) {
    const p = path.join(dir, cand);
    if (fs.existsSync(p)) return p;
  }
  // search recursively (packs nest by category)
  const stack = [dir];
  while (stack.length) {
    const d = stack.pop();
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) stack.push(p);
      else if ([`${base}.gltf.glb`, `${base}.glb`, `${base}.gltf`].includes(e.name)) return p;
    }
  }
  throw new Error(`missing ${base} in ${dir}`);
}

const LIST = {
  [DUNGEON]: ['wall', 'wall_gated', 'wall_corner', 'wall_pillar', 'wall_broken', 'torch_mounted', 'torch_lit',
    'banner_red', 'banner_shield_red', 'barrier', 'rubble_large', 'rubble_half', 'pillar_decorated', 'barrel_large', 'crates_stacked'],
  [HALLOWEEN]: ['grave_A', 'grave_B', 'gravestone', 'gravemarker_A', 'gravemarker_B', 'grave_A_destroyed', 'crypt',
    'fence', 'fence_broken', 'fence_pillar', 'tree_dead_large', 'tree_dead_medium', 'tree_dead_small', 'tree_pine_orange_large',
    'tree_pine_orange_medium', 'lantern_standing', 'post_lantern', 'skull', 'bone_A', 'bone_B', 'ribcage',
    'pumpkin_orange_jackolantern', 'arch_gate', 'coffin', 'floor_dirt_grave', 'candle_triple', 'shrine_candles', 'post_skull'],
  [SKEL]: ['Skeleton_Blade', 'Skeleton_Axe', 'Skeleton_Staff', 'Skeleton_Shield_Small_A'],
  [path.join(V, 'adventurers/addons/kaykit_character_pack_adventures/Assets/gltf')]: ['crossbow_2handed', 'shield_badge_color', 'arrow'],
};

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
const target = new Document();
target.createBuffer();
const scene = target.createScene('Props');
let n = 0;
for (const [dir, names] of Object.entries(LIST)) {
  for (const name of names) {
    const src = await io.read(findFile(dir, name));
    const map = mergeDocuments(target, src);
    const holder = target.createNode(name);
    scene.addChild(holder);
    for (const s of src.getRoot().listScenes()) {
      const ts = map.get(s);
      for (const child of ts.listChildren()) holder.addChild(child);
      ts.dispose();
    }
    n++;
  }
}
// collapse to one buffer
const buf = target.getRoot().listBuffers()[0];
for (const b of target.getRoot().listBuffers().slice(1)) {
  for (const a of target.getRoot().listAccessors()) if (a.getBuffer() === b) a.setBuffer(buf);
  b.dispose();
}
await target.transform(dedup(), prune(), weld(), quantize());
await io.write(OUT, target);
console.log(`Props.glb ${n} props ${(fs.statSync(OUT).size / 1024).toFixed(0)} KB, textures=${target.getRoot().listTextures().length}`);
