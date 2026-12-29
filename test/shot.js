// node test/shot.js <outdir> [play|book|away|glass|wild|sky|hands|look] : drives the real page in a phone-sized browser and takes pictures.
const { chromium, devices } = require('playwright'), http = require('http'), fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..'), out = process.argv[2] || '.', part = process.argv[3] || 'all', on = k => part === 'all' || part === k, mime = { html: 'text/html', js: 'text/javascript', css: 'text/css', woff2: 'font/woff2', png: 'image/png', webmanifest: 'application/json' };
const srv = http.createServer((q, r) => { const f = path.join(root, q.url === '/' ? 'index.html' : decodeURIComponent(q.url.split('?')[0])); fs.readFile(f, (e, d) => { r.writeHead(e ? 404 : 200, { 'content-type': mime[f.split('.').pop()] || 'text/plain' }); r.end(e ? '' : d); }); }).listen(0, async () => {
  const b = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist'] }), cx = await b.newContext({ ...devices['iPhone 15'], acceptDownloads: true }), p = await cx.newPage(), errs = [];
  p.on('pageerror', e => { errs.push(e.stack); console.log(e.stack); }); p.on('console', m => m.type() === 'error' && !/404/.test(m.text()) && (errs.push(m.text()), console.log(m.text().slice(0, 1500))));
  if (process.env.TRACE) setInterval(() => p.evaluate(() => { const { P, W } = T.debug; const n = P.sw - (globalThis._s || 0); globalThis._s = P.sw; return [n, !!P.tick2, W.ending, P.tier, document.getElementById('glass').hidden, document.getElementById('introText').textContent.slice(0, 40)].join(' '); }).then(x => console.log(Math.round(performance.now() / 1000), 'frames in 4s', x), () => {}), 4000).unref();
  const shot = n => p.screenshot({ path: path.join(out, n + '.png') }), wait = ms => p.waitForTimeout(ms);
  if (part !== 'look') await p.addInitScript(() => { if (!localStorage.getItem('thumb.picture')) localStorage.setItem('thumb.picture', '0'); });
  // The same pipeline over fewer pixels, for computers with no graphics chip. The look part draws at full size.
  const small = () => p.evaluate(() => { const { P } = T.debug; P.tiers[0].dpr = .4; P.tiers[0].shadow = 512; P.quality = 0; });
  await p.goto(`http://localhost:${srv.address().port}/`); await p.waitForSelector('#begin:not([hidden])', { timeout: 60000 }); if (part !== 'look') await small(); await wait(1500); await shot('1-intro');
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
  const y = await p.evaluate(() => Math.floor(T.debug.W.year)); await p.reload(); await p.waitForSelector('#begin:not([hidden])', { timeout: 60000 }); await small(); const y2 = await p.evaluate(() => Math.floor(T.debug.W.year)); console.log('survives reload', y, y2); /* autosave runs every five seconds, about four years */ if (y2 < y - 4) errs.push('lost years on reload');
  }
  if (on('away')) {
  if (part === 'away') { await wait(1500); await p.tap('#pause'); await wait(1500); await p.reload(); await p.waitForSelector('#begin:not([hidden])', { timeout: 60000 }); await small(); }
  // Pretend two hours went by.
  await p.tap('#begin'); await wait(300); await p.evaluate(async () => { const l = await T.store.list(); const t = await T.store.get(l[0].id); l[0].updated -= 72e5; await T.store.put(l[0], t); T.store.put = async () => {}; }); await p.reload(); await p.waitForSelector('#begin:not([hidden])', { timeout: 90000 }); await p.tap('#begin'); await wait(900); await shot('15-away'); await p.tap('[data-do=close]');
  }
  if (on('glass')) {
  // Run to the glass.
  await p.evaluate(() => { const { W } = T.debug; for (const q of W.peoples) q.tech = Math.max(q.tech, 5.1); T.debug.setSpeed(8); });
  for (let i = 0; i < 90; i++) { await p.evaluate(() => { const { W } = T.debug; for (const q of W.peoples) q.tech += .12; document.getElementById('find').hidden = true; }); await wait(450); if (i === 1) await shot('16-find'); if (await p.evaluate(() => T.debug.W.ending)) break; }
  await wait(4500); await shot('17-launch'); await p.waitForSelector('#glass:not([hidden])', { timeout: 60000 }); await wait(900); await shot('18-glass'); await p.tap('[data-a=try]'); await wait(500); await shot('19-reply'); await p.tap('[data-a=end]'); await wait(6000); await shot('20-after');
  }
  if (on('hands')) {
  // Every power must land, at every zoom, by day and night, and after the browser misbehaves.
  const acts = () => p.evaluate(() => ({ ...T.debug.W.acts })), calmDown = () => p.evaluate(() => { document.getElementById('find').hidden = true; document.querySelector('#ask:not([hidden]) [data-r=none]')?.click(); });
  const press = async (name, k) => { await calmDown(); const a = (await acts())[k], q = await pos(id); await hold(q.x, q.y, 500); await wait(250); const b = (await acts())[k]; console.log(name, k, a, '->', b); if (b !== a + 1) errs.push(`${name}: ${k} did nothing`); };
  const near = z => p.evaluate(([id, z]) => { const { W, P } = T.debug; P.look(W.villages.find(v => v.id === id).cell, z); for (let i = 0; i < 4; i++) P.frame(.5, 0); }, [id, z]);
  if (!process.argv[4]) { await p.tap('[data-t=rain]'); for (const z of [1, 3, 6]) { await near(z); await press('zoom ' + z, 'rain'); }
  await near(1.6); await touch('touchStart', [{ x: 196, y: 380 }]); await wait(2600); await shot('70-raining'); await touch('touchEnd', []); await wait(400); for (const k of ['life', 'land', 'sea', 'fire']) { await p.tap(`[data-t=${k}]`); await press('power', k); } await p.tap('[data-t=rain]');
  await p.evaluate(() => { const v = T.debug.W.villages.find(v => !v.dead); v.need = 'rain'; v.needT = 0; }); await press('praying', 'rain');
  await p.tap('#skyBtn'); await p.tap('[data-m=still]'); await p.tap('#skyBtn'); await press('after the sun panel', 'rain');
  } else await p.tap('[data-t=rain]');
  // A finger whose lift was never reported.
  await p.evaluate(() => document.getElementById('globe').dispatchEvent(new PointerEvent('pointerdown', { pointerId: 77, pointerType: 'touch', isPrimary: true, clientX: 60, clientY: 500, bubbles: true }))); await hold(200, 480, 300); await wait(200); await press('after a lost finger', 'rain'); await press('and again', 'rain');
  }
  if (on('sky')) {
  const need = (c, m) => { if (!c) errs.push(m); }, hour = () => p.evaluate(() => T.debug.P.hour); await p.evaluate(() => { document.getElementById('find').hidden = true; });
  const h0 = await hour(); await wait(2500); need(await hour() > h0, 'time does not pass'); await p.tap('#skyBtn'); await wait(500); await shot('60-sky'); const b = await p.locator('#hour').boundingBox();
  const drag = async (a, z) => { await touch('touchStart', [{ x: b.x + b.width * a, y: b.y + 22 }]); for (let i = 1; i <= 6; i++) await touch('touchMove', [{ x: b.x + b.width * (a + (z - a) * i / 6), y: b.y + 22 }]); await touch('touchEnd', []); await wait(600); };
  await drag((await hour()) / 24, .88); console.log('slider', await p.evaluate(() => [document.getElementById('hour').value, T.debug.P.hour]), b); const h1 = await hour(); need(h1 > 20.5 && h1 < 23, 'slider went to ' + h1); need(await p.evaluate(() => T.debug.W.suns === 1), 'nobody noticed the sun move'); await wait(700); await shot('61-night');
  await wait(1500); need(await hour() === h1, 'the hour was not held'); await p.reload(); await p.waitForSelector('#begin:not([hidden])', { timeout: 60000 }); await small(); need(Math.abs(await hour() - h1) < .01, 'the hour was forgotten'); await wait(500); await shot('62-intro-night'); await p.tap('#begin'); await p.evaluate(() => { document.getElementById('find').hidden = true; });
  await p.tap('#skyBtn'); await p.tap('[data-m=clock]'); await wait(300); const d = await p.evaluate(() => { const n = new Date(); return Math.abs(T.debug.P.hour - n.getHours() - n.getMinutes() / 60); }); need(d < .1, 'clock is off by ' + d); await p.tap('[data-m=turn]'); await p.tap('#skyBtn'); need(await p.locator('#sky').isHidden(), 'panel stays open');
  }
  if (on('look')) {
  // Every effect on, one still frame each, so a slow computer can still judge the picture.
  const only = process.argv[4], still = async (n, f) => { if (only && !only.split(',').some(k => n.startsWith(k))) return; await p.evaluate(f); const t = Date.now(), u = await p.evaluate(() => { const { P } = T.debug; for (let i = 0; i < 3; i++) P.frame(.5, 0); P.quality = 3; P.frame(.016, 0); P.frame(.016, 0); const s = P.gl.domElement, c = document.createElement('canvas'); c.width = s.width; c.height = s.height; c.getContext('2d').drawImage(s, 0, 0); const u = c.toDataURL('image/png'); P.quality = 0; return u; }); fs.writeFileSync(path.join(out, n + '.png'), Buffer.from(u.split(',')[1], 'base64')); console.log(n, Date.now() - t, 'ms'); };
  await p.evaluate(() => { const { W } = T.debug, S = T.S; for (let i = 0; i < 1000; i++) { S.step(W); if (i % 30 === 0) { const v = S.live(W).find(v => v.need); if (v) { const k = v.need; S.brush(W, k, k === 'fire' ? T.debug.G.nb[v.cell][0] : v.cell); S.gesture(W, { kind: k, cells: [v.cell], secs: 1, hour: 21, side: .8, glyph: null }); } } } W.fresh.length = 0; document.getElementById('find').hidden = true; S.wakeIdol(W); }); await p.tap('#pause');
  await still('40-globe', () => { T.debug.P.zoom = 1; });
  const big = () => { const { W, P } = T.debug, v = T.S.live(W).sort((a, b) => b.pop - a.pop)[0]; P.look(v.cell, 6.5); };
  await still('41-town', big);
  await still('42-coast', () => { const { W, P, G } = T.debug; let best = 0, bs = -1; for (let c = 0; c < G.n; c++) if (W.h[c] < 0 && W.h[c] > -.1) { const s = G.ring(c, 3).reduce((a, [m]) => a + Math.max(0, W.h[m]), 0); if (s > bs) { bs = s; best = c; } } P.look(best, 5); });
  await still('46-rain', () => { const { W, P } = T.debug, v = T.S.live(W)[0]; P.look(v.cell, 1.8); for (let i = 0; i < 3; i++) P.frame(.5, 0); const f = P.frame; let n = 0; P.frame = (d, q, c) => { if (n++ < 9) P.touch('rain', v.cell); else P.frame = f; f(Math.min(d, .1), q, c); }; });
  await still('43-mountain', () => { const { W, P } = T.debug; let b = 0; W.h.forEach((h, i) => { if (h > W.h[b]) b = i; }); P.look(b, 4); });
  await still('44-idol', () => { const { W, P } = T.debug; P.look(W.idol.cell, 5); });
for (const [n, h] of [['50', 6.5], ['51', 12], ['52', 18.6], ['53', 23]]) { await still(n + '-globe', `T.debug.setHour(${h}); T.debug.P.zoom = 1;`); await still(n + '-town', `T.debug.setHour(${h}); { const v = T.S.live(T.debug.W).sort((a, b) => b.pop - a.pop)[0]; T.debug.P.look(v.cell, 4.6); }`); }
  if (!only || only.includes('44')) { // Take each effect away and make sure the picture notices.
    const d = await p.evaluate(() => { const { P, W } = T.debug, t = P.tiers[3], r = {}; t.dpr = 1; P.look(W.idol.cell, 4); for (let i = 0; i < 3; i++) P.frame(.5, 0); const s = P.gl.domElement, snap = () => { P.quality = 3; P.frame(0, 0); P.frame(0, 0); const c = document.createElement('canvas'); c.width = 200; c.height = 340; const x = c.getContext('2d'); x.drawImage(s, 0, 0, 200, 340); return x.getImageData(0, 0, 200, 340).data; }, full = snap(); for (const k of ['bloom', 'vol', 'refl', 'blades']) { const o = t[k]; t[k] = 0; const n = snap(); t[k] = o; let e = 0; for (let i = 0; i < n.length; i++) e += Math.abs(n[i] - full[i]); r[k] = +(e / n.length).toFixed(2); } P.quality = 0; return r; }); console.log('change when removed', d); for (const k in d) if (d[k] < .05) errs.push(k + ' does nothing');
  }
  const bad = await p.evaluate(() => { const g = T.debug.P.gl; return [g.getContext().getError(), g.info.render.triangles, g.info.programs.length]; }); console.log('gl error, triangles, programs', bad); if (bad[0]) errs.push('gl error ' + bad[0]);
  }
  if (on('wild')) {
  const need = (c, m) => { if (!c) errs.push(m); }, hush = () => p.evaluate(() => { document.getElementById('find').hidden = true; document.querySelector('#ask:not([hidden]) [data-r=no]')?.click(); });
  const settled = f => p.waitForFunction(f, null, { timeout: 40000 });
  await p.evaluate(() => { const { W } = T.debug, S = T.S; for (let i = 0; i < 900; i++) { S.step(W); if (i % 30 === 0) { const v = S.live(W).find(v => v.need) || S.live(W)[0], k = v.need || 'life'; S.brush(W, k, v.cell); S.gesture(W, { kind: k, cells: [v.cell], secs: 1, hour: 21, side: .8, glyph: null }); } } W.fresh.length = 0; W.lastAsk = W.year; W.idol = null; S.wakeIdol(W); if (!W.inner) S.makeInner(W, S.live(W)[0]); });
  await wait(1200); await shot('21-find'); await p.evaluate(() => { const { W, P } = T.debug; P.look(W.idol.cell, 5); }); await wait(2600); await hush(); await wait(400); await shot('22-idol');
  await p.evaluate(() => { const { W } = T.debug; T.S.gesture(W, { kind: 'mark', cells: [W.idol.cell], secs: 1, hour: 21, side: .8, glyph: [[.1, .9], [.5, .1], [.9, .9]] }); }); need(await p.evaluate(() => T.debug.W.idol.tame), 'idol not tamed'); await hush();
  await p.evaluate(() => { const { W } = T.debug; let a = null; for (let i = 0; i < 400 && !a; i++) { W.lastAsk = -99; a = T.S.petition(W); } T.debug.ask(a); }); await wait(800); await shot('23-ask'); await p.tap('[data-r=yes]'); need(await p.evaluate(() => T.debug.W.log.some(e => /The sky said yes/.test(e.x))), 'answer lost');
  await p.evaluate(() => { const { W, village } = T.debug; village(W.inner.v); }); await wait(900); await shot('24-glass-sheet'); const upper = await p.evaluate(() => T.debug.W.name); await p.tap('[data-do=hymn]'); await wait(300); await p.tap('[data-do=dive]'); await wait(700); await shot('25-dive');
  await settled(() => T.debug.W.depth === 1 && !document.getElementById('foot').hidden && document.getElementById('dive').hidden); await wait(800); await shot('26-inside');
  await p.reload(); await p.waitForSelector('#begin:not([hidden])', { timeout: 60000 }); await small(); await p.tap('#begin'); await wait(600); need(await p.evaluate(() => T.debug.W.depth === 1), 'inner world not kept');
  await p.evaluate(() => { const { W, G } = T.debug, S = T.S, c = G.nb[S.live(W)[0].cell][0]; for (let i = 0; i < 5; i++) S.brush(W, 'fire', c); S.gesture(W, { kind: 'fire', cells: [c], secs: 1, hour: 21, side: .8 }); W.ending = 2; }); await hush(); await p.waitForSelector('#up:not([hidden])', { timeout: 20000 }); await p.tap('#up');
  await settled(() => !T.debug.W.depth && !document.getElementById('foot').hidden && document.getElementById('dive').hidden); await wait(900); await shot('27-out'); need(await p.evaluate(u => T.debug.W.name === u && ['It came through', 'They climbed out'].every(t => T.debug.W.log.some(e => e.title === t)), upper), 'nothing came through');
  await hush(); await p.evaluate(() => T.debug.shadow()); for (let i = 0; i < 20 && await p.evaluate(() => document.getElementById('above').hidden); i++) { await hush(); await wait(400); }
  await wait(4300); await shot('28-above'); await p.waitForSelector('#glass:not([hidden])', { timeout: 30000 }); await shot('29-you'); await p.tap('[data-y^=avoid]'); await wait(300); await p.tap('[data-y=end]'); await wait(300); await hush(); await p.evaluate(() => T.debug.book('law')); await wait(500); await shot('30-your-law');
  await p.tap('#close'); await p.tap('#worldBtn'); await wait(600); await shot('31-worlds'); need(await p.evaluate(() => /Inside a glass in/.test(document.getElementById('wl').textContent)), 'list does not show nesting');
  await p.setViewportSize({ width: 852, height: 393 }); await p.tap('#close'); await p.setViewportSize({ width: 393, height: 800 }); await wait(900); await p.setViewportSize({ width: 852, height: 393 }); await wait(900); need(await p.evaluate(() => T.debug.W.tilts > 0), 'turning the phone did nothing');
  }
  console.log(errs.length ? 'ERRORS\n' + errs.join('\n') : 'no page errors'); await b.close(); srv.close(); process.exit(errs.length ? 1 : 0);
});
