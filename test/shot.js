// node test/shot.js <outdir> [play|book|glass] : drives the real page in a phone-sized browser and takes pictures.
const { chromium, devices } = require('playwright'), http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..'), out = process.argv[2] || '.', part = process.argv[3] || 'all', on = k => part === 'all' || part === k, mime = { html: 'text/html', js: 'text/javascript', css: 'text/css', woff2: 'font/woff2', png: 'image/png', webmanifest: 'application/json' };
const srv = http.createServer((q, r) => { const f = path.join(root, q.url === '/' ? 'index.html' : decodeURIComponent(q.url.split('?')[0])); fs.readFile(f, (e, d) => { r.writeHead(e ? 404 : 200, { 'content-type': mime[f.split('.').pop()] || 'text/plain' }); r.end(e ? '' : d); }); }).listen(0, async () => {
  const b = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'] }), cx = await b.newContext({ ...devices['iPhone 15'], acceptDownloads: true }), p = await cx.newPage(), errs = [];
  p.on('pageerror', e => errs.push(e.stack)); p.on('console', m => m.type() === 'error' && !/404/.test(m.text()) && errs.push(m.text()));
  const shot = n => p.screenshot({ path: path.join(out, n + '.png') }), wait = ms => p.waitForTimeout(ms);
  await p.goto(`http://localhost:${srv.address().port}/`); await p.waitForSelector('#begin:not([hidden])', { timeout: 60000 }); await wait(1500); await shot('1-intro');
  await p.tap('#begin'); await wait(1500); await shot('2-play');
  const at = () => p.evaluate(() => { const { W, P } = T.debug, v = T.S.live(W)[0]; P.look(v.cell, 1.8); return v.id; }), pos = id => p.evaluate(id => { const { W, P } = T.debug; return P.screen(W.villages.find(v => v.id === id).cell, 1.02); }, id);
  const id = await at(); await wait(2500); let s = await pos(id);
  const cdp = await cx.newCDPSession(p), touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
  const hold = async (x, y, ms) => { await touch('touchStart', [{ x, y }]); await wait(ms); await touch('touchEnd', []); };
  if (on('play')) {
  await p.tap('[data-t=rain]'); await touch('touchStart', [{ x: s.x + 14, y: s.y }]); await wait(900); await shot('3-rain'); await touch('touchEnd', []); await wait(1200); await shot('4-first');
  await p.tap('[data-t=life]'); s = await pos(id); await hold(s.x + 30, s.y + 10, 800); await wait(500);
  await p.tap('[data-t=mark]'); s = await pos(id); await touch('touchStart', [{ x: s.x - 70, y: s.y + 60 }]); for (let i = 0; i <= 40; i++) { const a = i / 40 * 6.28 * 1.5; await touch('touchMove', [{ x: s.x + Math.cos(a) * (70 - i), y: s.y + 60 + Math.sin(a) * (70 - i) }]); } await touch('touchEnd', []); await wait(900); await shot('5-sign');
  await p.tap('[data-t=fire]'); s = await pos(id); await hold(s.x, s.y, 700); await shot('6-fire'); await p.tap('#undo'); await wait(1200); await shot('7-undo');
  }
  if (on('book')) {
  // Fast forward most of a history, then look around.
  await p.evaluate(() => { const { W } = T.debug, S = T.S; W.lastAct = W.year; for (let i = 0; i < 1100; i++) { S.step(W); if (i % 30 === 0) { const v = S.live(W).find(v => v.need); if (v) { let c = v.cell; if (v.need === 'fire') for (let k = 0; k < 3; k++) c = T.debug.G.nb[c][0]; const k = v.need; for (let j = 0; j < 5; j++) S.brush(W, k, c); S.gesture(W, { kind: k, cells: [c], secs: 1, hour: 21, side: .8 }); } } if (i === 300) S.whisper(W, S.live(W)[0], 'Be kind to <b>strangers</b> and share your food'); } W.fresh.length = 0; T.debug.P.zoom = 1; });
  await wait(3500); await shot('8-later'); await p.evaluate(() => { const { W, P } = T.debug, v = T.S.live(W).sort((a, b) => b.temple - a.temple)[0]; P.look(v.cell, 6.5); }); await wait(3000); await shot('9-close');
  await p.evaluate(() => T.debug.village(T.S.live(T.debug.W).sort((a, b) => b.temple - a.temple)[0].id)); await wait(900); await shot('10-village'); await p.fill('#whisper', 'Never fight each other'); await p.tap('[data-do=whisper]'); await wait(900);
  await p.tap('#bookBtn'); await wait(500); await shot('11-chronicle'); await p.fill('#q', 'goat'); await wait(200); await p.tap('[data-tab=law]'); await wait(300); await shot('12-law'); await p.tap('[data-tab=people]'); await wait(200); await shot('13-people');
  await p.tap('[data-tab=chronicle]'); await p.fill('#q', '');
  for (const k of ['pdf', 'docx', 'txt', 'csv', 'png']) { const [d] = await Promise.all([p.waitForEvent('download', { timeout: 15000 }), p.evaluate(k => { Object.defineProperty(navigator, 'canShare', { value: () => false, configurable: true }); document.querySelector(`[data-ex=${k}]`).click(); }, k)]); await d.saveAs(path.join(out, 'ex.' + k)); console.log(d.suggestedFilename()); await wait(300); }
  await p.tap('#close'); await p.tap('#worldBtn'); await wait(700); await shot('14-worlds');
  const y = await p.evaluate(() => Math.floor(T.debug.W.year)); await p.reload(); await p.waitForSelector('#begin:not([hidden])', { timeout: 60000 }); const y2 = await p.evaluate(() => Math.floor(T.debug.W.year)); console.log('survives reload', y, y2); /* autosave runs every five seconds, about four years */ if (y2 < y - 4) errs.push('lost years on reload');
  }
  if (on('glass')) {
  if (part === 'glass') { await wait(1500); await p.tap('#pause'); await wait(1500); await p.reload(); await p.waitForSelector('#begin:not([hidden])', { timeout: 60000 }); }
  // Pretend two hours went by.
  await p.tap('#begin'); await wait(300); await p.evaluate(async () => { const l = await T.store.list(); const t = await T.store.get(l[0].id); l[0].updated -= 72e5; await T.store.put(l[0], t); T.store.put = async () => {}; }); await p.reload(); await p.waitForSelector('#begin:not([hidden])', { timeout: 90000 }); await p.tap('#begin'); await wait(900); await shot('15-away'); await p.tap('[data-do=close]');
  // Run to the glass.
  await p.evaluate(() => { const { W } = T.debug; for (const q of W.peoples) q.tech = Math.max(q.tech, 5.1); T.debug.setSpeed(8); });
  for (let i = 0; i < 90; i++) { await p.evaluate(() => { const { W } = T.debug; for (const q of W.peoples) q.tech += .12; document.getElementById('find').hidden = true; }); await wait(450); if (i === 1) await shot('16-find'); if (await p.evaluate(() => T.debug.W.ending)) break; }
  await wait(4500); await shot('17-launch'); await p.waitForSelector('#glass:not([hidden])', { timeout: 60000 }); await wait(900); await shot('18-glass'); await p.tap('[data-a=try]'); await wait(500); await shot('19-reply'); await p.tap('[data-a=end]'); await wait(6000); await shot('20-after');
  }
  console.log(errs.length ? 'ERRORS\n' + errs.join('\n') : 'no page errors'); await b.close(); srv.close(); process.exit(errs.length ? 1 : 0);
});
