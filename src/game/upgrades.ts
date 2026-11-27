export type SkillId = 'wave' | 'shields' | 'ballista' | 'lightning' | 'fire';
export type StatId = 'dmg' | 'haste' | 'reach' | 'vigor' | 'swift' | 'magnet' | 'wall' | 'crit';
export type UpgradeId = SkillId | StatId;

export interface RunStats {
  dmg: number; // multiplier
  haste: number; // attack speed multiplier
  reach: number; // melee radius multiplier
  maxHp: number;
  speed: number;
  magnet: number;
  crit: number;
  gateMax: number;
}

export interface UpgradeDef {
  id: UpgradeId;
  icon: string;
  name: string;
  kind: 'skill' | 'stat';
  max: number;
  desc: (nextLv: number) => string;
}

export const UPGRADES: Record<UpgradeId, UpgradeDef> = {
  wave: { id: 'wave', icon: '🌙', name: '月牙剑气', kind: 'skill', max: 5, desc: (l) => (l === 1 ? '每次挥砍射出一道穿透剑气' : `剑气 +1 道，伤害 +25%（Lv${l}）`) },
  shields: { id: 'shields', icon: '🛡️', name: '环绕圣盾', kind: 'skill', max: 5, desc: (l) => (l === 1 ? '2 面圣盾绕身旋转撞飞骷髅' : `圣盾 +1 面，转速 +15%（Lv${l}）`) },
  ballista: { id: 'ballista', icon: '🏹', name: '城头弩塔', kind: 'skill', max: 5, desc: (l) => (l === 1 ? '城墙上架起弩塔自动射击' : `弩塔 +1 座，射速 +15%（Lv${l}）`) },
  lightning: { id: 'lightning', icon: '⚡', name: '天雷链', kind: 'skill', max: 5, desc: (l) => (l === 1 ? '每 2.6 秒落雷，连锁 3 只' : `连锁 +2，冷却 -12%（Lv${l}）`) },
  fire: { id: 'fire', icon: '🔥', name: '圣火环', kind: 'skill', max: 5, desc: (l) => (l === 1 ? '每 3 秒脚下爆发圣火' : `范围 +18%，伤害 +30%（Lv${l}）`) },
  dmg: { id: 'dmg', icon: '⚔️', name: '锋刃', kind: 'stat', max: 8, desc: () => '全部伤害 +18%' },
  haste: { id: 'haste', icon: '💨', name: '疾斩', kind: 'stat', max: 6, desc: () => '攻击速度 +14%' },
  reach: { id: 'reach', icon: '🌀', name: '横扫', kind: 'stat', max: 5, desc: () => '挥砍范围 +15%' },
  vigor: { id: 'vigor', icon: '❤️', name: '坚甲', kind: 'stat', max: 6, desc: () => '最大生命 +20%，立即回满' },
  swift: { id: 'swift', icon: '🥾', name: '疾行', kind: 'stat', max: 5, desc: () => '移动速度 +10%' },
  magnet: { id: 'magnet', icon: '🧲', name: '摄魂', kind: 'stat', max: 4, desc: () => '魂石拾取范围 +45%' },
  wall: { id: 'wall', icon: '🏰', name: '城门加固', kind: 'stat', max: 6, desc: () => '城门耐久 +25%，立即修复 40%' },
  crit: { id: 'crit', icon: '💥', name: '会心', kind: 'stat', max: 5, desc: () => '暴击率 +8%（暴击 2 倍伤害）' },
};

export const SIGNATURE: UpgradeId[] = ['wave', 'shields', 'ballista'];

export type Levels = Partial<Record<UpgradeId, number>>;

// First level-up must offer 3 game-changing skills; later: weighted mix, skills favored early.
export function rollChoices(levels: Levels, rng: () => number, playerLevel: number): UpgradeId[] {
  const lv = (id: UpgradeId) => levels[id] ?? 0;
  if (playerLevel <= 2) {
    const sig = SIGNATURE.filter((id) => lv(id) < UPGRADES[id].max);
    if (sig.length >= 3 && Object.keys(levels).length === 0) return [...sig];
  }
  const pool = (Object.keys(UPGRADES) as UpgradeId[]).filter((id) => lv(id) < UPGRADES[id].max);
  const ownedSkills = (Object.keys(levels) as UpgradeId[]).filter((id) => UPGRADES[id].kind === 'skill' && lv(id) > 0).length;
  const weights = pool.map((id) => {
    const d = UPGRADES[id];
    if (d.kind === 'skill') {
      if (lv(id) > 0) return 3.2; // upgrade owned skills
      return ownedSkills >= 4 ? 0.2 : 2.2;
    }
    return 1.4;
  });
  const out: UpgradeId[] = [];
  const w = [...weights];
  const p = [...pool];
  while (out.length < 3 && p.length) {
    const total = w.reduce((a, b) => a + b, 0);
    let r = rng() * total;
    let i = 0;
    for (; i < w.length - 1; i++) {
      r -= w[i];
      if (r <= 0) break;
    }
    out.push(p[i]);
    p.splice(i, 1);
    w.splice(i, 1);
  }
  return out;
}

export function xpForLevel(level: number) {
  // level 1->2 needs 4 souls; ramps smoothly
  return Math.round(4 + (level - 1) * 3.2 + Math.pow(level - 1, 1.55) * 1.2);
}
