// Pure-logic tests (run: pnpm test) — upgrade rolls, XP curve, seeded RNG determinism.
import { rollChoices, xpForLevel, SIGNATURE, UPGRADES } from '../src/game/upgrades.ts';
import { mulberry32, dailySeed } from '../src/core/rng.ts';

let fail = 0;
const ok = (c: boolean, msg: string) => {
  if (!c) {
    fail++;
    console.error('FAIL', msg);
  } else console.log('ok  ', msg);
};

// 1. first level-up always offers the 3 game-changing skills
for (let s = 1; s < 50; s++) {
  const c = rollChoices({}, mulberry32(s), 2);
  if (c.join() !== SIGNATURE.join()) ok(false, `first roll seed ${s} -> ${c}`);
}
ok(true, 'first level-up = 月牙剑气 / 环绕圣盾 / 城头弩塔 for 49 seeds');

// 2. later rolls: 3 distinct, never maxed-out entries
const maxed = { wave: UPGRADES.wave.max, dmg: UPGRADES.dmg.max } as const;
let distinct = true;
let noMaxed = true;
for (let s = 1; s < 500; s++) {
  const c = rollChoices({ ...maxed, shields: 1 }, mulberry32(s), 5);
  if (new Set(c).size !== 3) distinct = false;
  if (c.includes('wave') || c.includes('dmg')) noMaxed = false;
}
ok(distinct, 'later rolls always give 3 distinct choices');
ok(noMaxed, 'maxed upgrades never offered again');

// 3. XP curve monotonic & quick early levels
let mono = true;
for (let l = 1; l < 40; l++) if (xpForLevel(l + 1) <= xpForLevel(l)) mono = false;
ok(mono, 'xp curve strictly increasing');
ok(xpForLevel(1) <= 5, `level 2 needs only ${xpForLevel(1)} souls (fast first upgrade)`);

// 4. deterministic seeds (daily challenge = same map for everyone)
const a = mulberry32(dailySeed(new Date(2026, 10, 28)));
const b = mulberry32(dailySeed(new Date(2026, 10, 28)));
let same = true;
for (let i = 0; i < 100; i++) if (a() !== b()) same = false;
ok(same, 'same daily seed -> identical RNG stream');
ok(dailySeed(new Date(2026, 10, 28)) === 20261128, 'daily seed format YYYYMMDD');

if (fail) {
  console.error(`${fail} test(s) failed`);
  process.exit(1);
}
console.log('ALL TESTS PASSED');
