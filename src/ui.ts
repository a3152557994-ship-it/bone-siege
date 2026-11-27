import type { HudState, RunResult, UiHooks } from './game/game';
import { UPGRADES, SIGNATURE, type Levels, type UpgradeId } from './game/upgrades';
import { HERO_DEFS, META_DEFS, metaCost, type HeroId, type MetaKey, type SaveData } from './core/save';

const $ = <T extends HTMLElement = HTMLElement>(root: ParentNode, sel: string) => root.querySelector(sel) as T;

export interface UiActions {
  start(daily: boolean): void;
  pickUpgrade(id: UpgradeId): void;
  revive(): void;
  giveUp(): void;
  doubleGold(): Promise<boolean>;
  claim(gold: number): void;
  again(): void;
  menu(): void;
  ult(): void;
  joy(x: number, y: number): void;
  selectHero(id: HeroId): void;
  buyHero(id: HeroId): boolean;
  buyMeta(k: MetaKey): boolean;
  toggleSound(): boolean;
}

export class UI implements UiHooks {
  root: HTMLElement;
  private hudEl!: HTMLElement;
  private menuEl!: HTMLElement;
  private modal!: HTMLElement;
  private toasts!: HTMLElement;
  private flashes: Record<string, HTMLElement> = {};
  private last: Partial<HudState> = {};
  dmgHost!: HTMLElement;
  private tipShown = false;

  constructor(root: HTMLElement, private save: SaveData, private act: UiActions) {
    this.root = root;
    root.innerHTML = `
      <div class="layer" id="dmg"></div>
      <div class="layer hidden" id="hud">
        <div class="xp"><i></i></div>
        <div class="top">
          <div>
            <div class="bars">
              <div class="bar2 gate"><i></i><span>🏰 城门</span></div>
              <div class="bar2 hp"><i></i><span>❤ 生命</span></div>
            </div>
            <div class="skills"></div>
          </div>
          <div class="mid"><div class="timer">0:00</div><div class="wave">第 1 波</div></div>
          <div class="right"><div class="kills">💀 0</div><div class="lv">Lv.1</div></div>
        </div>
        <div class="boss hidden"><div class="name">☠ 骷髅巨将</div><div class="bar2"><i></i></div></div>
        <div class="combo hidden"></div>
        <div id="joy"><i></i></div>
        <button id="ult">镇魂斩<span class="k">空格</span><svg class="ring" viewBox="0 0 100 100"><circle cx="50" cy="50" r="47" fill="none" stroke="rgba(255,255,255,.12)" stroke-width="6"/><circle class="arc" cx="50" cy="50" r="47" fill="none" stroke="#8fd8ff" stroke-width="6" stroke-linecap="round" stroke-dasharray="295" stroke-dashoffset="295" transform="rotate(-90 50 50)"/></svg></button>
        <div id="tip">🕹 拖动/WASD 移动 · 自动挥砍 · 攒满点【镇魂斩】清屏</div>
      </div>
      <div class="layer hidden" id="menu"></div>
      <div class="layer" id="toasts"></div>
      <div class="flash hurt"></div><div class="flash gate"></div><div class="flash white"></div>
      <div class="layer hidden" id="modalwrap"></div>
      <div class="layer" id="loading"><div class="t">骨潮：一人守城</div><div class="bar"><i></i></div><div style="opacity:.6;font-size:13px">正在唤醒墓园……</div></div>
    `;
    this.hudEl = $(root, '#hud');
    this.menuEl = $(root, '#menu');
    this.modal = $(root, '#modalwrap');
    this.toasts = $(root, '#toasts');
    this.dmgHost = $(root, '#dmg');
    for (const k of ['hurt', 'gate', 'white']) this.flashes[k] = $(root, `.flash.${k}`);
    $(root, '#ult').addEventListener('pointerdown', (e) => {
      e.stopPropagation();
      this.act.ult();
    });
    this.bindJoystick();
  }

  // ---------- loading / menu
  progress(p: number) {
    $(this.root, '#loading .bar i').style.width = `${Math.round(p * 100)}%`;
  }
  ready() {
    $(this.root, '#loading').classList.add('hidden');
    this.showMenu();
  }

  showMenu() {
    this.hudEl.classList.add('hidden');
    this.closeModal();
    const s = this.save;
    const today = new Date();
    const doneToday = s.daily.seed === today.getFullYear() * 10000 + (today.getMonth() + 1) * 100 + today.getDate();
    this.menuEl.innerHTML = `
      <div class="logo"><h1>骨潮</h1><div class="sub">一 人 守 城</div><div class="en">BONE SIEGE</div></div>
      <div class="bottom">
        <div class="stats"><span>💰 <b>${s.gold}</b></span><span>最佳斩杀 <b>${s.best.kills}</b></span><span>守城成功 <b>${s.best.wins}</b> 次</span></div>
        <button class="btn play" data-a="start">⚔️ 开始守城</button>
        <button class="btn blue daily" data-a="daily">📅 今日挑战（全服同一张图）${doneToday ? ` · 今日最佳 ${s.daily.kills} 斩` : ''}</button>
        <div class="row">
          <button class="btn ghost small" data-a="heroes">🛡 ${HERO_DEFS[s.hero].name}</button>
          <button class="btn ghost small" data-a="meta">⚒ 永久强化</button>
          <button class="btn ghost small" data-a="sound">${s.sound ? '🔊' : '🔇'}</button>
        </div>
      </div>`;
    this.menuEl.classList.remove('hidden');
    this.menuEl.querySelectorAll('button').forEach((b) =>
      b.addEventListener('click', () => {
        const a = (b as HTMLElement).dataset.a;
        if (a === 'start') this.act.start(false);
        if (a === 'daily') this.act.start(true);
        if (a === 'heroes') this.showHeroes();
        if (a === 'meta') this.showMeta();
        if (a === 'sound') {
          this.act.toggleSound();
          this.showMenu();
        }
      }),
    );
  }

  enterRun() {
    this.menuEl.classList.add('hidden');
    this.closeModal();
    this.hudEl.classList.remove('hidden');
    this.last = {};
    const tip = $(this.root, '#tip');
    tip.style.opacity = '1';
    tip.classList.remove('hidden');
    setTimeout(() => (tip.style.opacity = '0'), this.tipShown ? 2500 : 5000);
    this.tipShown = true;
  }

  // ---------- hud
  hud(h: HudState) {
    const r = this.root;
    if (this.last.gate !== h.gate || this.last.gateMax !== h.gateMax) $(r, '.bar2.gate i').style.transform = `scaleX(${Math.max(0, h.gate / h.gateMax)})`;
    if (this.last.hp !== h.hp || this.last.maxHp !== h.maxHp) $(r, '.bar2.hp i').style.transform = `scaleX(${Math.max(0, h.hp / h.maxHp)})`;
    $(r, '.xp i').style.width = `${Math.min(100, (h.xp / h.xpNext) * 100)}%`;
    const m = Math.floor(h.time / 60);
    const s = Math.floor(h.time % 60);
    $(r, '.timer').textContent = `${m}:${s.toString().padStart(2, '0')}`;
    $(r, '.wave').textContent = h.time >= 268 ? '☠ 巨将来袭' : `第 ${h.wave} 波 · 4:30 巨将来袭`;
    $(r, '.kills').textContent = `💀 ${h.kills}`;
    $(r, '.lv').textContent = `Lv.${h.level}`;
    const ult = $(r, '#ult');
    ult.classList.toggle('ready', h.ult >= 1);
    (r.querySelector('#ult .arc') as SVGCircleElement).setAttribute('stroke-dashoffset', String(295 * (1 - h.ult)));
    const key = JSON.stringify(h.levels);
    if (key !== JSON.stringify(this.last.levels)) {
      $(r, '.skills').innerHTML = (Object.keys(h.levels) as UpgradeId[])
        .filter((id) => UPGRADES[id].kind === 'skill')
        .map((id) => `<div>${UPGRADES[id].icon}<sub>${h.levels[id]}</sub></div>`)
        .join('');
    }
    const boss = $(r, '.boss');
    boss.classList.toggle('hidden', h.boss === null);
    if (h.boss !== null) $(r, '.boss .bar2 i').style.transform = `scaleX(${h.boss})`;
    const combo = $(r, '.combo');
    if (h.combo >= 8) {
      combo.classList.remove('hidden');
      if (this.last.combo !== h.combo) {
        combo.innerHTML = `${h.combo}<small>连斩</small>`;
        combo.style.transform = 'scale(1.25)';
        setTimeout(() => (combo.style.transform = 'scale(1)'), 70);
      }
    } else combo.classList.add('hidden');
    this.last = { ...h, levels: { ...h.levels } };
  }

  toast(text: string, kind: 'gold' | 'red' | 'blue' = 'gold') {
    const el = document.createElement('div');
    el.className = `toast ${kind}`;
    el.textContent = text;
    this.toasts.appendChild(el);
    while (this.toasts.children.length > 3) this.toasts.firstChild?.remove();
    setTimeout(() => el.remove(), 2300);
  }

  flash(kind: 'hurt' | 'white' | 'gate') {
    const el = this.flashes[kind];
    el.style.transition = 'none';
    el.style.opacity = '1';
    requestAnimationFrame(() => {
      el.style.transition = `opacity ${kind === 'white' ? 0.5 : 0.35}s`;
      el.style.opacity = '0';
    });
  }

  // ---------- modals
  private openModal(html: string) {
    this.modal.innerHTML = `<div class="modal"><div class="panel">${html}</div></div>`;
    this.modal.classList.remove('hidden');
    return this.modal;
  }
  closeModal() {
    this.modal.classList.add('hidden');
    this.modal.innerHTML = '';
  }

  levelUp(choices: UpgradeId[], levels: Levels) {
    const html = `<h2>⬆ 升级！选一个强化</h2><div class="cards">${choices
      .map((id) => {
        const d = UPGRADES[id];
        const next = (levels[id] ?? 0) + 1;
        const sig = SIGNATURE.includes(id) && next === 1;
        return `<button class="card ${sig ? 'sig' : ''}" data-id="${id}"><div class="ic">${d.icon}</div><div><div class="nm">${d.name}<em>${next === 1 ? (d.kind === 'skill' ? '新技能' : '') : `Lv${next}`}</em></div><div class="ds">${d.desc(next)}</div></div></button>`;
      })
      .join('')}</div>`;
    const m = this.openModal(html);
    let picked = false;
    m.querySelectorAll('.card').forEach((b) =>
      b.addEventListener('click', () => {
        if (picked) return;
        picked = true;
        this.closeModal();
        this.act.pickUpgrade((b as HTMLElement).dataset.id as UpgradeId);
      }),
    );
  }

  down(kind: 'hero' | 'gate', canRevive: boolean) {
    const m = this.openModal(`
      <h2>${kind === 'gate' ? '🏰 城门被攻破了！' : '💀 你倒下了！'}</h2>
      <p style="opacity:.85;margin:0 0 14px">${canRevive ? '还差一点！复活后城门修复一半、周围骷髅全部震碎。' : '本局已复活过一次。'}</p>
      <div class="col">
        ${canRevive ? '<button class="btn" data-a="revive"><span class="ad-tag">▶ 广告</span>原地复活再战</button>' : ''}
        <button class="btn ghost" data-a="give">结算本局</button>
      </div>`);
    m.querySelectorAll('button').forEach((b) =>
      b.addEventListener('click', () => {
        const a = (b as HTMLElement).dataset.a;
        this.closeModal();
        if (a === 'revive') this.act.revive();
        else this.act.giveUp();
      }),
    );
  }

  results(r: RunResult) {
    const mm = Math.floor(r.time / 60);
    const ss = Math.floor(r.time % 60).toString().padStart(2, '0');
    const m = this.openModal(`
      <h2>${r.victory ? '🏆 城门守住了！' : '⚔ 守城结束'}</h2>
      ${r.daily ? `<div style="font-size:13px;color:#a6e0ff;margin-top:-6px;margin-bottom:8px">今日挑战 · 种子 #${r.seed}</div>` : ''}
      <div class="grid">
        <div><b>${r.kills}</b><span>斩杀骷髅</span></div>
        <div><b>${mm}:${ss}</b><span>坚守时间</span></div>
        <div><b>第 ${r.wave} 波</b><span>最远波次</span></div>
        <div><b>Lv.${r.level}</b><span>英雄等级</span></div>
      </div>
      <div class="gold-line">💰 +<span class="g">${r.gold}</span> 金币</div>
      <div class="col">
        <button class="btn" data-a="double"><span class="ad-tag">▶ 广告</span>金币翻倍领取</button>
        <div class="row" style="display:flex;gap:10px">
          <button class="btn ghost small" style="flex:1" data-a="card">📸 生成战绩图</button>
          <button class="btn ghost small" style="flex:1" data-a="claim">直接领取</button>
        </div>
      </div>`);
    let claimed = false;
    const claim = (g: number) => {
      if (claimed) return;
      claimed = true;
      this.act.claim(g);
      this.afterResults(r);
    };
    m.querySelectorAll('button').forEach((b) =>
      b.addEventListener('click', async () => {
        const a = (b as HTMLElement).dataset.a;
        if (a === 'double') {
          const ok = await this.act.doubleGold();
          claim(ok ? r.gold * 2 : r.gold);
        } else if (a === 'claim') claim(r.gold);
        else if (a === 'card') this.shareCard(r);
      }),
    );
  }

  private afterResults(r: RunResult) {
    const m = this.openModal(`
      <h2>${r.victory ? '🏆 胜利' : '再来一局？'}</h2>
      <p style="opacity:.85;margin:0 0 14px">💰 当前金币 ${this.save.gold} · 去【永久强化】让骑士更强</p>
      <div class="col">
        <button class="btn play" data-a="again">⚔️ 再守一局</button>
        <button class="btn ghost" data-a="card">📸 生成战绩图 · 发给好友挑战</button>
        <button class="btn ghost" data-a="menu">返回主城</button>
      </div>`);
    m.querySelectorAll('button').forEach((b) =>
      b.addEventListener('click', () => {
        const a = (b as HTMLElement).dataset.a;
        if (a === 'again') this.act.again();
        if (a === 'menu') this.act.menu();
        if (a === 'card') this.shareCard(r);
      }),
    );
  }

  private shareCard(r: RunResult) {
    const c = document.createElement('canvas');
    c.width = 1080;
    c.height = 1350;
    const g = c.getContext('2d')!;
    const finish = () => {
      const grd = g.createLinearGradient(0, 520, 0, 1350);
      grd.addColorStop(0, 'rgba(11,10,20,0)');
      grd.addColorStop(0.35, 'rgba(11,10,20,.9)');
      grd.addColorStop(1, 'rgba(11,10,20,1)');
      g.fillStyle = grd;
      g.fillRect(0, 0, 1080, 1350);
      g.textAlign = 'center';
      g.fillStyle = '#fff3d0';
      g.font = '900 120px "PingFang SC", sans-serif';
      g.shadowColor = 'rgba(255,120,60,.7)';
      g.shadowBlur = 30;
      g.fillText(r.victory ? '守住了！' : `斩杀 ${r.kills}`, 540, 860);
      g.shadowBlur = 0;
      g.font = '700 46px "PingFang SC", sans-serif';
      g.fillStyle = '#ffd36a';
      const mm = Math.floor(r.time / 60);
      const ss = Math.floor(r.time % 60).toString().padStart(2, '0');
      g.fillText(`💀 ${r.kills} 只骷髅 · ⏱ ${mm}:${ss} · 第 ${r.wave} 波`, 540, 960);
      g.font = '600 38px "PingFang SC", sans-serif';
      g.fillStyle = '#d8c9ff';
      g.fillText(`${HERO_DEFS[r.hero].name} · ${r.daily ? `今日挑战 #${r.seed}` : `关卡种子 #${r.seed}`}`, 540, 1030);
      g.font = '900 64px "PingFang SC", sans-serif';
      g.fillStyle = '#fff';
      g.fillText('骨潮：一人守城', 540, 1180);
      g.font = '500 32px "PingFang SC", sans-serif';
      g.fillStyle = 'rgba(255,255,255,.65)';
      g.fillText('同一张图，你能斩几只？来挑战我', 540, 1240);
      const url = c.toDataURL('image/jpeg', 0.9);
      const m = this.openModal(`<h2>📸 战绩图</h2><img class="shot" src="${url}" alt="战绩图"/><p style="font-size:13px;opacity:.75;margin:0 0 10px">手机长按图片保存，发给好友比一比</p><div class="col"><a class="btn" download="bone-siege-${r.kills}.jpg" href="${url}" style="text-decoration:none;pointer-events:auto">⬇ 保存图片</a><button class="btn ghost" data-a="back">返回</button></div>`);
      $(m, '[data-a="back"]').addEventListener('click', () => this.afterResults(r));
    };
    g.fillStyle = '#0b0a14';
    g.fillRect(0, 0, 1080, 1350);
    if (r.shot) {
      const img = new Image();
      img.onload = () => {
        const s = Math.max(1080 / img.width, 1350 / img.height);
        g.drawImage(img, (1080 - img.width * s) / 2, (1350 - img.height * s) / 2 - 120, img.width * s, img.height * s);
        finish();
      };
      img.onerror = finish;
      img.src = r.shot;
    } else finish();
  }

  showHeroes() {
    const s = this.save;
    const html = `<h2>🛡 选择英雄</h2><div style="margin-bottom:10px"><span class="gold-chip">💰 ${s.gold}</span></div><div class="list">${(Object.keys(HERO_DEFS) as HeroId[])
      .map((id) => {
        const d = HERO_DEFS[id];
        const owned = s.heroes.includes(id);
        const cur = s.hero === id;
        return `<div class="item"><div class="meta"><b>${d.name}</b> <span style="font-size:12px;opacity:.7">${d.title}</span><div>${d.desc}</div></div>${
          cur ? '<span class="lvl">出战中</span>' : owned ? `<button class="btn small blue" data-sel="${id}">出战</button>` : `<button class="btn small" data-buy="${id}">💰${d.price}</button>`
        }</div>`;
      })
      .join('')}</div><button class="btn ghost" data-a="close">返回</button>`;
    const m = this.openModal(html);
    m.querySelectorAll('[data-sel]').forEach((b) => b.addEventListener('click', () => {
      this.act.selectHero((b as HTMLElement).dataset.sel as HeroId);
      this.showHeroes();
    }));
    m.querySelectorAll('[data-buy]').forEach((b) => b.addEventListener('click', () => {
      const id = (b as HTMLElement).dataset.buy as HeroId;
      if (this.act.buyHero(id)) this.toast(`解锁 ${HERO_DEFS[id].name}！`, 'gold');
      else this.toast('金币不足，多守几局吧', 'red');
      this.showHeroes();
    }));
    $(m, '[data-a="close"]').addEventListener('click', () => this.showMenu());
  }

  showMeta() {
    const s = this.save;
    const html = `<h2>⚒ 永久强化</h2><div style="margin-bottom:10px"><span class="gold-chip">💰 ${s.gold}</span></div><div class="list">${(Object.keys(META_DEFS) as MetaKey[])
      .map((k) => {
        const d = META_DEFS[k];
        const lv = s.meta[k];
        const max = lv >= d.max;
        return `<div class="item"><div class="meta"><b>${d.name}</b> <span class="lvl">Lv${lv}/${d.max}</span><div>${d.desc}</div></div>${max ? '<span class="lvl">已满</span>' : `<button class="btn small" data-k="${k}">💰${metaCost(k, lv)}</button>`}</div>`;
      })
      .join('')}</div><button class="btn ghost" data-a="close">返回</button>`;
    const m = this.openModal(html);
    m.querySelectorAll('[data-k]').forEach((b) => b.addEventListener('click', () => {
      if (!this.act.buyMeta((b as HTMLElement).dataset.k as MetaKey)) this.toast('金币不足', 'red');
      this.showMeta();
    }));
    $(m, '[data-a="close"]').addEventListener('click', () => this.showMenu());
  }

  // ---------- touch joystick (drag anywhere on the left 2/3 / anywhere not on a button)
  private bindJoystick() {
    const joy = $(this.root, '#joy');
    const knob = joy.querySelector('i') as HTMLElement;
    let id: number | null = null;
    let ox = 0;
    let oy = 0;
    const R = 55;
    const canvas = document.getElementById('game')!;
    canvas.addEventListener('pointerdown', (e) => {
      if (this.hudEl.classList.contains('hidden') || id !== null) return;
      id = e.pointerId;
      ox = e.clientX;
      oy = e.clientY;
      joy.style.left = `${ox}px`;
      joy.style.top = `${oy}px`;
      joy.style.display = 'block';
      knob.style.transform = 'translate(0,0)';
      canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
      if (e.pointerId !== id) return;
      let dx = e.clientX - ox;
      let dy = e.clientY - oy;
      const d = Math.hypot(dx, dy);
      if (d > R) {
        dx = (dx / d) * R;
        dy = (dy / d) * R;
      }
      knob.style.transform = `translate(${dx}px,${dy}px)`;
      this.act.joy(dx / R, dy / R);
    });
    const end = (e: PointerEvent) => {
      if (e.pointerId !== id) return;
      id = null;
      joy.style.display = 'none';
      this.act.joy(0, 0);
    };
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
  }
}
