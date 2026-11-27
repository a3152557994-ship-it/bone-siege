import './style.css';
import { loadAssets } from './game/assets';
import { Game } from './game/game';
import { UI } from './ui';
import { loadSave, writeSave, HERO_DEFS, metaCost, META_DEFS } from './core/save';
import { dailySeed, randomSeed } from './core/rng';
import { sfx } from './core/audio';
import { showRewarded } from './platform/ads';

const save = loadSave();
sfx.setEnabled(save.sound);
let game: Game | null = null;
let lastDaily = false;

const ui = new UI(document.getElementById('ui')!, save, {
  start(daily) {
    sfx.unlock();
    lastDaily = daily;
    ui.enterRun();
    game!.startRun({ seed: daily ? dailySeed() : randomSeed(), daily });
  },
  pickUpgrade(id) {
    game!.chooseUpgrade(id);
  },
  async revive() {
    const ok = await showRewarded('revive');
    if (ok) game!.revive();
    else game!.giveUp();
  },
  giveUp() {
    game!.giveUp();
  },
  doubleGold() {
    return showRewarded('double_gold');
  },
  claim(gold) {
    save.gold += gold;
    save.runs++;
    const st = game!.debugState();
    save.best.kills = Math.max(save.best.kills, st.kills);
    save.best.time = Math.max(save.best.time, st.time);
    if (game!.daily) {
      const s = dailySeed();
      if (save.daily.seed !== s) save.daily = { seed: s, kills: 0, wave: 0 };
      save.daily.kills = Math.max(save.daily.kills, st.kills);
    }
    writeSave(save);
  },
  again() {
    ui.enterRun();
    game!.startRun({ seed: lastDaily ? dailySeed() : randomSeed(), daily: lastDaily });
  },
  menu() {
    game!.toMenu();
    ui.showMenu();
  },
  ult() {
    game?.useUltimate();
  },
  joy(x, y) {
    if (game) game.joy.set(x, y);
  },
  selectHero(id) {
    save.hero = id;
    writeSave(save);
    game!.setHero(id);
  },
  buyHero(id) {
    const p = HERO_DEFS[id].price;
    if (save.gold < p || save.heroes.includes(id)) return false;
    save.gold -= p;
    save.heroes.push(id);
    save.hero = id;
    writeSave(save);
    game!.setHero(id);
    return true;
  },
  buyMeta(k) {
    const lv = save.meta[k];
    if (lv >= META_DEFS[k].max) return false;
    const c = metaCost(k, lv);
    if (save.gold < c) return false;
    save.gold -= c;
    save.meta[k] = lv + 1;
    writeSave(save);
    return true;
  },
  toggleSound() {
    save.sound = !save.sound;
    sfx.setEnabled(save.sound);
    writeSave(save);
    return save.sound;
  },
});

// track wins via results hook
const origResults = ui.results.bind(ui);
ui.results = (r) => {
  if (r.victory) {
    save.best.wins++;
    writeSave(save);
  }
  origResults(r);
};

document.addEventListener('visibilitychange', () => {
  if (document.hidden) sfx.ctx?.suspend();
  else if (save.sound) sfx.ctx?.resume();
});
addEventListener('pointerdown', () => sfx.unlock(), { once: true });

loadAssets((p) => ui.progress(p))
  .then((assets) => {
    game = new Game(document.getElementById('game') as HTMLCanvasElement, ui, assets, save, ui.dmgHost);
    (window as any).__game = game;
    ui.ready();
  })
  .catch((err) => {
    console.error(err);
    document.querySelector('#loading .t')!.textContent = '加载失败，请刷新重试';
  });
