// Optimizes KayKit CC0 rigged characters for the web build.
// - character GLBs: strip all animations + unused weapon meshes, keep skin
// - one shared animation library GLB (all KayKit rigs share the same bone names)
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { prune, dedup, resample, quantize, weld } from '@gltf-transform/functions';
import fs from 'node:fs';

function killAnimation(a) {
  for (const c of a.listChannels()) c.dispose();
  for (const s of a.listSamplers()) {
    s.dispose();
  }
  a.dispose();
}
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const ADV = path.join(ROOT, 'art/vendor/adventurers/addons/kaykit_character_pack_adventures/Characters/gltf');
const SKE = path.join(ROOT, 'art/vendor/skeletons/addons/kaykit_character_pack_skeletons/Characters/gltf');
const OUT = path.join(ROOT, 'public/models');
fs.mkdirSync(OUT, { recursive: true });

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);

// Mesh nodes to DROP per character (unused props)
const CHARACTERS = {
  Knight: { dir: ADV, drop: ['1H_Sword_Offhand', 'Rectangle_Shield', 'Round_Shield', 'Spike_Shield', '2H_Sword'] },
  Barbarian: { dir: ADV, drop: ['Barbarian_Round_Shield', '2H_Axe', 'Mug'] },
  Mage: { dir: ADV, drop: ['Spellbook', 'Spellbook_open', '1H_Wand'] },
  Rogue_Hooded: { dir: ADV, drop: ['1H_Crossbow', '2H_Crossbow', 'Throwable'] },
  Skeleton_Minion: { dir: SKE, drop: [] },
  Skeleton_Warrior: { dir: SKE, drop: [] },
  Skeleton_Rogue: { dir: SKE, drop: [] },
  Skeleton_Mage: { dir: SKE, drop: [] },
};

const KEEP_CLIPS = [
  'Idle', 'Idle_Combat', 'Running_A', 'Running_B', 'Walking_A', 'Walking_D_Skeletons', 'Running_C',
  '1H_Melee_Attack_Slice_Diagonal', '1H_Melee_Attack_Slice_Horizontal', '1H_Melee_Attack_Chop',
  '1H_Melee_Attack_Jump_Chop', '1H_Melee_Attack_Stab',
  '2H_Melee_Attack_Spin', '2H_Melee_Attack_Spinning', '2H_Melee_Attack_Chop',
  'Dualwield_Melee_Attack_Slice', 'Dualwield_Melee_Attack_Chop', 'Dualwield_Melee_Attack_Stab',
  'Spellcast_Shoot', 'Spellcast_Raise', 'Spellcast_Summon', 'Throw', 'Unarmed_Melee_Attack_Punch_A',
  'Hit_A', 'Hit_B', 'Death_A', 'Death_B', 'Death_C_Skeletons', 'Spawn_Ground_Skeletons',
  'Cheer', 'Taunt', 'Dodge_Forward',
];

async function buildCharacter(name, cfg) {
  const doc = await io.read(path.join(cfg.dir, `${name}.glb`));
  const root = doc.getRoot();
  for (const a of root.listAnimations()) killAnimation(a);
  for (const n of root.listNodes()) {
    if (cfg.drop.includes(n.getName())) n.dispose();
  }
  await doc.transform(prune(), dedup(), weld());
  const out = path.join(OUT, `${name}.glb`);
  await io.write(out, doc);
  return { name, bytes: fs.statSync(out).size, bones: root.listSkins()[0]?.listJoints().map((j) => j.getName()) };
}

async function buildAnimLibrary() {
  const doc = await io.read(path.join(SKE, 'Skeleton_Warrior.glb'));
  const root = doc.getRoot();
  const kept = [];
  for (const a of root.listAnimations()) {
    if (KEEP_CLIPS.includes(a.getName())) kept.push(a.getName());
    else killAnimation(a);
  }
  // drop meshes, keep only the joint hierarchy the clips target
  for (const n of root.listNodes()) if (n.getMesh()) n.setMesh(null).setSkin(null);
  for (const m of root.listMeshes()) m.dispose();
  await doc.transform(resample({ tolerance: 1e-4 }), prune({ keepLeaves: true }), dedup());
  const out = path.join(OUT, 'Anims.glb');
  await io.write(out, doc);
  return { kept, bytes: fs.statSync(out).size };
}

const results = [];
for (const [name, cfg] of Object.entries(CHARACTERS)) results.push(await buildCharacter(name, cfg));
const lib = await buildAnimLibrary();

const ref = results[0].bones.join(',');
for (const r of results) {
  console.log(`${r.name.padEnd(18)} ${(r.bytes / 1024).toFixed(0)} KB  bones=${r.bones.length} sameRig=${r.bones.join(',') === ref}`);
}
console.log(`Anims.glb ${(lib.bytes / 1024).toFixed(0)} KB clips=${lib.kept.length}: ${lib.kept.join(' ')}`);
const missing = KEEP_CLIPS.filter((c) => !lib.kept.includes(c));
if (missing.length) console.log('MISSING CLIPS:', missing.join(' '));
