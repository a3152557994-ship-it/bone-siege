// Real-Chrome (Metal WebGL) QA runner: serves dist/, plays the game headless, captures evidence.
// usage: node tools/qa.mjs <scenario> [--portrait]
import { chromium } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const DIST = path.join(ROOT, 'dist');
const EV = path.join(ROOT, 'evidence');
fs.mkdirSync(EV, { recursive: true });
const scenario = process.argv[2] || 'smoke';
const portrait = process.argv.includes('--portrait');

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.glb': 'model/gltf-binary', '.webp': 'image/webp', '.json': 'application/json', '.png': 'image/png', '.jpg': 'image/jpeg' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p.endsWith('/')) p += 'index.html';
  const f = path.join(DIST, p);
  if (!f.startsWith(DIST) || !fs.existsSync(f)) {
    res.writeHead(404);
    return res.end('nf');
  }
  res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;

const browser = await chromium.launch({
  executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  headless: true,
  args: ['--use-gl=angle', '--use-angle=metal', '--enable-webgl', '--ignore-gpu-blocklist', `--user-data-dir=${fs.mkdtempSync(path.join(os.tmpdir(), 'bs-qa-'))}`].slice(0, 4),
});
const vp = portrait ? { width: 430, height: 860 } : { width: 1280, height: 720 };
const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: portrait ? 2 : 1, hasTouch: portrait, isMobile: portrait });
const page = await ctx.newPage();
const errors = [];
const failed = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
page.on('requestfailed', (r) => failed.push(r.url()));
await page.goto(`http://127.0.0.1:${port}/`);
await page.waitForFunction(() => window.__game && document.querySelector('#loading').classList.contains('hidden'), null, { timeout: 30000 });
const tag = portrait ? 'p' : 'l';
const shot = (n) => page.screenshot({ path: path.join(EV, `${tag}-${n}.png`) });
const state = () => page.evaluate(() => window.__game.debugState());
const sleep = (ms) => page.waitForTimeout(ms);

async function fps(ms = 2000) {
  return page.evaluate(
    (ms) =>
      new Promise((res) => {
        let n = 0;
        const t0 = performance.now();
        const f = () => {
          n++;
          if (performance.now() - t0 < ms) requestAnimationFrame(f);
          else res(Math.round((n * 1000) / (performance.now() - t0)));
        };
        requestAnimationFrame(f);
      }),
    ms,
  );
}

const out = { scenario, portrait };
if (scenario === 'smoke') {
  await sleep(800);
  await shot('menu');
  await page.click('[data-a="start"]');
  await sleep(2500);
  await shot('start');
  // walk toward graveyard while auto-attacking
  await page.keyboard.down('KeyW');
  await sleep(1500);
  await page.keyboard.up('KeyW');
  await sleep(9000);
  await shot('horde');
  out.horde = await state();
  out.fps = await fps();
  // pick upgrades as they come
  for (let i = 0; i < 6; i++) {
    const card = await page.$('.card');
    if (card) {
      await card.click();
      await sleep(300);
    }
  }
  await page.evaluate(() => window.__game.debugGrantUlt());
  await sleep(200);
  await page.keyboard.press('Space');
  await sleep(330);
  await shot('ult');
  await sleep(1500);
  await shot('after-ult');
  out.afterUlt = await state();
} else if (scenario === 'combat') {
  // frame-by-frame melee verification at 1/12 speed
  await page.click('[data-a="start"]');
  await sleep(1200);
  await page.evaluate(() => (window.__game.qaScale = 1));
  await page.keyboard.down('KeyW');
  await sleep(1200);
  await page.keyboard.up('KeyW');
  await page.waitForFunction(() => window.__game.debugState().attacking === false, null, { timeout: 15000 });
  await page.waitForFunction(() => window.__game.debugState().attacking === true, null, { timeout: 15000 });
  await page.evaluate(() => (window.__game.qaScale = 1 / 12));
  for (let i = 0; i < 10; i++) {
    await shot(`combat-${String(i).padStart(2, '0')}`);
    await sleep(60);
  }
  await page.evaluate(() => (window.__game.qaScale = 1));
  out.combat = await state();
  // death watch: track one enemy dying -> must sink & disappear, never stand back up
  for (let i = 0; i < 12; i++) {
    const card = await page.$('.card');
    if (card) await card.click();
    await sleep(500);
  }
  await page.waitForFunction(() => window.__game.debugState().states.dead > 0 && window.__game.phase === 'play', null, { timeout: 20000 }).catch(() => {});
  await page.evaluate(() => (window.__game.qaScale = 1 / 6));
  for (let i = 0; i < 8; i++) {
    await shot(`death-${String(i).padStart(2, '0')}`);
    await sleep(120);
  }
  await page.evaluate(() => (window.__game.qaScale = 1));
  out.after = await state();
} else if (scenario === 'pose') {
  out.pose = await page.evaluate(() => {
    const g = window.__game;
    g.renderer.setAnimationLoop(null);
    const info = {};
    for (const [k, t] of Object.entries(g.assets.templates)) {
      let sk = 0, mesh = 0;
      t.traverse((o) => { if (o.isSkinnedMesh) sk++; else if (o.isMesh) mesh++; });
      info[k] = { sk, mesh };
    }
    g.hero.rotation.y = 0;
    g.hero.position.set(0, 0, 5);
    g.camera.position.set(0, 1.6, 9.5);
    g.camera.lookAt(0, 1.1, 5);
    g.renderer.render(g.scene, g.camera);
    return info;
  });
  await shot('pose-rot0-cam+z');
} else if (scenario === 'bot') {
  // autoplay bot: kites, collects souls, picks upgrades, ults, revives -> full run balance check
  const hero = process.argv.find((a) => a.startsWith('--hero='))?.slice(7) || 'knight';
  await page.evaluate((h) => { window.__game.setHero(h); }, hero);
  await page.click('[data-a="start"]');
  await page.evaluate(() => {
    const g = window.__game;
    g.qaScale = 2.5;
    window.__log = [];
    let lastLog = 0;
    setInterval(() => {
      const card = document.querySelector('.card');
      if (card) card.click();
      const rv = document.querySelector('[data-a="revive"]');
      if (rv) { window.__log.push({ t: g.time, ev: 'revive' }); rv.click(); }
      const gv = document.querySelector('[data-a="give"]');
      if (gv && !rv) gv.click();
      if (g.phase !== 'play') return;
      const h = g.hero.position;
      let ax = 0, az = 0, near = 0;
      for (const e of g.enemies) {
        if (e.state === 'dead' || e.state === 'sink' || e.state === 'off') continue;
        const dx = h.x - e.root.position.x, dz = h.z - e.root.position.z;
        const d = Math.hypot(dx, dz);
        if (d < 4.5) { ax += dx / (d * d + 0.1); az += dz / (d * d + 0.1); near++; }
      }
      let gx = 0, gz = 0, bd = 1e9;
      for (const gm of g.gems) { const d = Math.hypot(gm.x - h.x, gm.z - h.z); if (d < bd) { bd = d; gx = gm.x - h.x; gz = gm.z - h.z; } }
      let vx = ax * 3, vz = az * 3;
      if (bd < 9 && near < 6) { vx += gx / bd; vz += gz / bd; }
      vz += (1 - h.z) * 0.08; vx += -h.x * 0.04;
      const l = Math.hypot(vx, vz);
      g.joy.set(l > 0.15 ? vx / Math.max(1, l) : 0, l > 0.15 ? vz / Math.max(1, l) : 0);
      if (g.ult >= 1) g.useUltimate();
      if (g.time - lastLog > 15) { lastLog = g.time; window.__log.push({ t: Math.round(g.time), k: g.kills, lv: g.level, hp: Math.round(g.hp), gate: Math.round(g.gate), n: g.enemies.length, fps: 0 }); }
    }, 60);
  });
  const t0 = Date.now();
  const maxMs = Number(process.argv.find((a) => a.startsWith('--ms='))?.slice(5) || 240000);
  while (Date.now() - t0 < maxMs) {
    await sleep(3000);
    const st = await state();
    if (st.time > Math.min(140, maxMs / 2500 * 0.8) && !out.mid) { out.mid = true; await shot(`bot-${hero}-mid`); }
    if (st.phase === 'results' && !(await page.$('[data-a="give"]'))) break;
  }
  await sleep(600);
  await shot(`bot-${hero}-end`);
  out.log = await page.evaluate(() => window.__log);
  out.final = await state();
  out.resultsText = await page.evaluate(() => document.querySelector('.panel')?.innerText?.slice(0, 200));
} else if (scenario === 'boss') {
  await page.click('[data-a="start"]');
  await sleep(800);
  await page.evaluate(() => window.__game.debugSetTime(266));
  await sleep(6000);
  for (let i = 0; i < 8; i++) {
    const card = await page.$('.card');
    if (card) await card.click();
    await sleep(200);
  }
  await shot('boss');
  out.boss = await state();
}
out.errors = errors;
out.failed = failed;
console.log(JSON.stringify(out, null, 1));
await browser.close();
server.close();
