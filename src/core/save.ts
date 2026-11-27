export type HeroId = 'knight' | 'barbarian' | 'mage' | 'rogue';
export type MetaKey = 'atk' | 'hp' | 'speed' | 'magnet' | 'gate';

export interface SaveData {
  v: 1;
  gold: number;
  meta: Record<MetaKey, number>;
  heroes: HeroId[];
  hero: HeroId;
  best: { kills: number; wave: number; time: number; wins: number };
  daily: { seed: number; kills: number; wave: number };
  runs: number;
  sound: boolean;
}

const KEY = 'bone-siege-save-v1';

const fresh = (): SaveData => ({
  v: 1,
  gold: 0,
  meta: { atk: 0, hp: 0, speed: 0, magnet: 0, gate: 0 },
  heroes: ['knight'],
  hero: 'knight',
  best: { kills: 0, wave: 0, time: 0, wins: 0 },
  daily: { seed: 0, kills: 0, wave: 0 },
  runs: 0,
  sound: true,
});

export function loadSave(): SaveData {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return fresh();
    const d = JSON.parse(raw) as Partial<SaveData>;
    const f = fresh();
    return {
      ...f,
      ...d,
      meta: { ...f.meta, ...(d.meta || {}) },
      best: { ...f.best, ...(d.best || {}) },
      daily: { ...f.daily, ...(d.daily || {}) },
      heroes: Array.isArray(d.heroes) && d.heroes.length ? d.heroes : f.heroes,
    } as SaveData;
  } catch {
    return fresh();
  }
}

export function writeSave(d: SaveData) {
  try {
    localStorage.setItem(KEY, JSON.stringify(d));
  } catch {
    /* storage may be unavailable in some webviews */
  }
}

export const META_DEFS: Record<MetaKey, { name: string; desc: string; max: number; base: number; step: number }> = {
  atk: { name: '锋刃淬炼', desc: '基础伤害 +8%/级', max: 10, base: 60, step: 45 },
  hp: { name: '骑士体魄', desc: '最大生命 +10%/级', max: 10, base: 50, step: 40 },
  speed: { name: '轻甲步法', desc: '移动速度 +4%/级', max: 8, base: 60, step: 50 },
  magnet: { name: '摄魂护符', desc: '拾取范围 +12%/级', max: 8, base: 40, step: 35 },
  gate: { name: '城门铁箍', desc: '城门耐久 +12%/级', max: 10, base: 50, step: 40 },
};

export const metaCost = (k: MetaKey, lv: number) => META_DEFS[k].base + META_DEFS[k].step * lv;

export const HERO_DEFS: Record<HeroId, { name: string; title: string; price: number; desc: string; model: string }> = {
  knight: { name: '骑士', title: '城门守将', price: 0, desc: '单手剑连斩，扇形范围大', model: 'Knight' },
  barbarian: { name: '蛮王', title: '双斧狂战', price: 400, desc: '双斧旋风斩，贴脸群伤', model: 'Barbarian' },
  mage: { name: '法师', title: '烈焰术士', price: 800, desc: '远程火球，命中爆炸溅射', model: 'Mage' },
  rogue: { name: '游侠', title: '暗影飞刀', price: 1200, desc: '扇形连发飞刀，可穿透', model: 'Rogue_Hooded' },
};
