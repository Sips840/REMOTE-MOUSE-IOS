// Everything between the glass and the person.
{
const T = globalThis.T, { S, store, audio, exporter: E } = T, $ = i => document.getElementById(i);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const cap = T.cap, num = n => Math.round(n).toLocaleString('en');
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const ico = d => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const I = { pause: ico('<path d="M8 5v14M16 5v14" stroke-width="3"/>'), play: ico('<path d="M8 5l11 7-11 7z" fill="currentColor"/>'), book: ico('<path d="M12 6c-2-2-5-2-8-2v14c3 0 6 0 8 2 2-2 5-2 8-2V4c-3 0-6 0-8 2zM12 6v14"/>'), x: ico('<path d="M6 6l12 12M18 6L6 18"/>') };
const TOOLS = [['look', 'Look', '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'], ['rain', 'Rain', '<path d="M7 14a4 4 0 010-8 5.500 5.500 0 0110 1 3.500 3.500 0 010 7zM8 17l-1 3M12.500 17l-1 3M17 17l-1 3"/>'], ['life', 'Life', '<path d="M12 21v-9M12 14C6 14 4 10 4 5c5 0 8 3 8 9zM12 12c0-4 3-7 8-7 0 5-3 8-8 8"/>'],
  ['fire', 'Fire', '<path d="M12 3c1 4 6 6 6 11a6 6 0 01-12 0c0-3 2-4 2-7 2 1 3 2 3 4 1-2 1-5 1-8z"/>'], ['land', 'Land', '<path d="M2 20l7-13 4 7 2-3 7 9z"/>'], ['sea', 'Sea', '<path d="M2 8c3-3 5 3 10 0s7 0 10 0M2 13c3-3 5 3 10 0s7 0 10 0M2 18c3-3 5 3 10 0s7 0 10 0"/>'], ['mark', 'Sign', '<path d="M4 20c0-6 5-3 5-8s-4-4-4-1 6 5 9 2 1-8 5-9"/>']];
const KINDS = { all: 'Everything', law: 'Laws', miracle: 'Miracles', wrath: 'Disasters', prayer: 'Prayers', silence: 'Silences', faith: 'Faith', schism: 'Schisms', war: 'Wars', age: 'Ages', find: 'Discoveries', life: 'Daily life', birth: 'Beginnings', death: 'Endings' };

let G, P, W = null, meta = null, tool = 'look', speed = 1, paused = false, running = false, acc = 0, last = 0, sheet = null, undoData = null, undoT = 0, fps = 60, saving = null, dirtySave = false, simN = 0, hiddenAt = 0, busy = false, cinema = false;
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

/* ---------- small feedback ---------- */
function toast(text, act, fn, ms = 4200) {
  const d = document.createElement('div'); d.append(text); let done = false;
  if (act) { const b = document.createElement('button'); b.textContent = act; b.onclick = () => { done = true; d.remove(); fn(); }; d.append(b); }
  $('toasts').append(d); while ($('toasts').children.length > 3) $('toasts').firstChild.remove();
  return new Promise(r => setTimeout(() => { d.remove(); r(done); }, act ? Math.max(ms, 6500) : ms));
}
const fail = (what, e) => { console.error(e); toast(`${what} ${e?.message && /^[A-Z].*\.$/.test(e.message) ? e.message : 'Please try again.'}`); };
function progress(k, text) { $('load').hidden = $('loadText').hidden = false; $('load').firstElementChild.style.width = Math.round(k * 100) + '%'; $('loadText').textContent = text; }
const breath = () => new Promise(r => setTimeout(r, 0));

/* ---------- saving ---------- */
async function save(loud) {
  if (!W || !meta || busy) return;
  if (saving) { dirtySave = true; return saving; }
  const m = { ...meta, name: W.name, year: Math.floor(W.year), pop: Math.round(S.pop(W)), updated: Date.now(), finds: W.finds.length };
  saving = store.put(m, S.pack(W)).then(() => { if (meta?.id === m.id) meta = m; store.pref('last', m.id); keepDay(); if (loud) toast('World saved.'); }, e => { fail('This world could not be saved. Keep a backup file from the worlds list.', e); }).finally(() => { saving = null; if (dirtySave) { dirtySave = false; save(); } });
  return saving;
}
setInterval(() => running && !paused && save(), 5000);

/* ---------- opening a world ---------- */
async function create(name, seed) {
  busy = true; progress(.15, 'Folding mountains'); await breath();
  const w = S.create(G, seed ?? Math.floor(Math.random() * 4294967295), name || undefined);
  progress(.7, 'Lighting three small fires'); await breath();
  meta = { id: uid(), created: Date.now() }; adopt(w); busy = false; await save();
}
async function openWorld(id) {
  progress(.2, 'Finding the world'); const list = await store.list(), m = list.find(x => x.id === id), text = await store.get(id);
  if (!text) throw Error('That world is missing.');
  await breath(); const w = S.unpack(text, G); meta = m; adopt(w); progress(1, 'Awake');
}
function adopt(w) { W = w; asking = null; $('ask').hidden = true; shadowIn = againIn = -1; W.fresh.length = 0; P.setWorld(W); undoData = null; $('undo').hidden = true; crack(W.ending === 2); hud(); }

// Live through the time that passed while nobody was looking.
async function catchUp(ms) {
  const years = S.yearsFor(ms); W.away++; W.longestAway = Math.max(W.longestAway, ms);
  if (years < 2 || W.ending === 1) return;
  const from = Math.floor(W.year), mark = W.next; busy = true; W.offline = true;
  $('introText').textContent = `You were gone ${ms > 5400000 ? Math.round(ms / 3600000) + ' hours' : Math.round(ms / 60000) + ' minutes'}. It was longer for them.`; $('begin').hidden = $('other').hidden = true; $('intro').hidden = false;
  for (let i = 0; i < years * 4; i++) { S.step(W); if (i % 24 === 0) { progress(i / years / 4, `Year ${Math.floor(W.year)}`); await breath(); } }
  W.offline = false; W.fresh.length = 0; W.dirtyV = (W.dirtyV | 0) + 1; busy = false; progress(1, `Year ${Math.floor(W.year)}`); save();
  return { from, years, ev: W.log.filter(e => e.i >= mark) };
}
function gone(r) {
  const rank = { schism: 6, death: 5, age: 5, war: 4, silence: 3, law: 3, faith: 2, birth: 1 }, top = r.ev.filter(e => rank[e.t]).sort((a, b) => rank[b.t] - rank[a.t]).slice(0, 6).sort((a, b) => a.i - b.i);
  open('While you were gone', `<p style="margin-top:0">${r.years} years passed. ${num(S.pop(W))} people are alive, and few of them were when you left.</p>${top.map(evRow).join('') || '<p class="empty">They ploughed, they ate, they looked up now and then. Nothing was written down.</p>'}<div class="row"><button class="btn main" data-do="close">Look at them</button><button class="btn" data-do="book">Read all of it</button></div>`, '', true);
}

/* ---------- the hud ---------- */
function hud() { if (!W) return; const p = Math.max(...W.peoples.filter(p => S.alive(W, p)).map(p => p.tech), 0); $('wName').textContent = W.name; $('wYear').textContent = `Year ${Math.floor(W.year)}, ${S.AGES[Math.min(8, Math.floor(p))]}`; $('up').hidden = !W.parent || !!asking || !$('sky').hidden || !$('find').hidden; if (W.parent) $('up').textContent = `Climb out to ${W.parent.name}`; }
function say(html) { $('ticker').innerHTML = `<span>${html}</span>`; }
const HINTS = ['Drag to turn the world. Pinch to come closer.', 'Choose Rain, then hold your thumb on the land.', 'Tap a village to meet them. You can whisper to them too.'];
function hint() { const h = W.hint | 0; if (h < HINTS.length) { say(HINTS[h]); } }
const flow = { t: 0, q: [] };
const WEIGHT = { find: 9, schism: 7, wrath: 7, age: 6, law: 6, war: 6, death: 6, miracle: 5, faith: 5, silence: 4, prayer: 4, birth: 3, life: 1 };
function news(dt) {
  if (W.fresh.length) { for (const e of W.fresh) { if (e.t === 'find') banner(e); else flow.q.push(e); } W.fresh.length = 0; flow.q.sort((a, b) => (WEIGHT[b.t] - WEIGHT[a.t]) || a.i - b.i); flow.q.length = Math.min(flow.q.length, 4); }
  flow.t -= dt; if (flow.t > 0 || !flow.q.length) return;
  const e = flow.q.shift(); say(`<i>${e.y}.</i>&nbsp;`.replace('&nbsp;', ' ') + esc(e.x)); $('ticker').dataset.c = e.c; flow.t = Math.min(6.5, 2 + e.x.length / 34); audio.event(e.t, e.t === 'prayer' && e.p ? hymn(S.people(W, e.p), 1) : null);
}
/* ---------- the hour ---------- */
// mode: 'turn' (a day passes in about four minutes), 'still', or 'clock' (whatever time it is where you are).
let day = { mode: 'turn', h: 16.4 }, dayT = 0, dragFrom = null, stillT = 0, wasNight = false, crick = 0, skyIcon = '';
const clockNow = () => { const d = new Date(); return d.getHours() + d.getMinutes() / 60 + d.getSeconds() / 3600; }, isNight = h => h > 19.8 || h < 5.4;
const SUN = ico('<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6L7 7M17 17l1.4 1.4M18.4 5.6L17 7M7 17l-1.4 1.4"/>'), MOON = ico('<path d="M19 14.5A7.5 7.5 0 019.5 5 7.5 7.5 0 1019 14.5z"/>');
function keepDay() { store.pref('day', day); }
function showDay() {
  const h = day.h, ic = isNight(h) ? 'm' : 's'; if (ic !== skyIcon) { skyIcon = ic; $('skyBtn').innerHTML = ic === 'm' ? MOON : SUN; } if ($('sky').hidden) return;
  $('skyName').textContent = T.hourName(h); $('skyTime').textContent = `${String(Math.floor(h)).padStart(2, '0')}:${String(Math.floor(h % 1 * 60)).padStart(2, '0')}`; if (dragFrom === null) $('hour').value = h; $('hour').setAttribute('aria-valuetext', T.hourName(h)); for (const b of $('sky').querySelectorAll('button')) b.setAttribute('aria-pressed', b.dataset.m === day.mode);
}
function passDay(dt) {
  if (day.mode === 'clock') day.h = clockNow(); else if (day.mode === 'turn' && running && !paused && !cinema && !busy && dragFrom === null) day.h = (day.h + dt * (isNight(day.h) ? .13 : .092)) % 24;
  P.hour = day.h; P.sky.moonless = !running; document.body.classList.toggle('night', isNight(day.h) || day.h > 19); if ((dayT += dt) > .25) { dayT = 0; showDay(); }
  if (!running || paused || cinema || sheet !== null) return; const n = isNight(day.h);
  if (n !== wasNight) { wasNight = n; if ((W.nights | 0) < 4 && dragFrom === null) { W.nights = (W.nights | 0) + 1; say(n ? `Night over ${esc(W.name)}. They are lighting lamps so that you can still find them.` : `Morning. ${esc(W.name)} counts itself. Everyone is still here.`); flow.t = 5; } }
  if (n && P.zoom > 2 && (crick -= dt) <= 0) { crick = 2 + Math.random() * 5; audio.crickets(); }
  if (day.mode === 'still' && dragFrom === null && (stillT += dt) > 60) { stillT = -1e9; S.heavens(W, 'stuck'); }
}
function closeSky() { $('sky').hidden = true; $('skyBtn').setAttribute('aria-expanded', 'false'); }
$('skyBtn').onclick = () => { audio.start(); if (!$('sky').hidden) return closeSky(); if (asking) return; $('find').hidden = true; $('sky').hidden = false; $('skyBtn').setAttribute('aria-expanded', 'true'); showDay(); };
$('hour').oninput = e => { if (dragFrom === null) dragFrom = day.h; day.h = +e.target.value % 24; day.mode = 'still'; stillT = 0; P.hour = day.h; showDay(); };
$('hour').onchange = () => { if (dragFrom === null) return; const d = day.h - dragFrom; dragFrom = null; keepDay(); showDay(); if (Math.abs(d) > 2.5) { S.heavens(W, d < 0 ? 'back' : 'jump'); flow.t = 0; save(); } };
$('sky').onclick = e => { const m = e.target.dataset.m; if (!m) return; day.mode = m; stillT = 0; if (m === 'clock') day.h = clockNow(); keepDay(); showDay(); toast({ turn: 'A day takes about four minutes.', still: `It will stay ${T.hourName(day.h).toLowerCase()} until you say otherwise.`, clock: 'It is now the same time there as it is where you are.' }[m]); };
const picture = () => 'Picture: ' + { auto: 'automatic', 3: 'everything', 0: 'light' }[P.quality];
/* ---------- song ---------- */
function hymn(p, lines = 3) { const g = p.laws.map(l => l.gloss).filter(Boolean), n = Math.min(lines, g.length), w = n ? Array.from({ length: n }, (_, i) => g[Math.floor(i * g.length / n)]).join(' ') : ['hand', 'sky', 'rain'].map(x => T.word(p.lang, x)).join(' '); return { text: w, words: w.replace(/[.?]/g, ''), notes: audio.tune(p.glyph, lines > 1 ? 16 : 6) }; }
T.yourLaw = w => `To bring rain, ${w.you.rite}.`;
T.yourProof = w => `It worked in year ${w.you.y}, and ${w.you.n > 1 ? `${w.you.n - 1} time${w.you.n > 2 ? 's' : ''}` : 'not once'} since.`;
/* ---------- questions from below ---------- */
let asking = null, askT = 0, askAt = 0; const ASKFOR = 34;
function ask(a) { closeSky(); asking = a; askT = ASKFOR; const v = W.villages.find(v => v.id === a.v); $('askWho').textContent = `${a.n}, on a roof in ${v.name}, wants to know`; $('askQ').textContent = a.q; $('askG').textContent = a.gloss; $('ask').hidden = false; $('praying').hidden = true; audio.sing(a.gloss.replace('?', ''), [3, 5, 7, 12], .05, .6); P.look(v.cell, Math.max(1.6, P.zoom)); hud(); }
function reply(r) { if (!asking) return; const a = asking; asking = null; $('ask').hidden = true; S.reply(W, a, r); flow.t = 0; flow.q.length = 0; save(); hud(); }
$('ask').onclick = e => { const r = e.target.dataset.r; if (r) reply(r); };
const quiet = () => !cinema && !busy && sheet === null && !act && $('find').hidden && $('ask').hidden && $('sky').hidden && !ptr.size;
let findT = 0;
function banner(e) { $('find').firstElementChild.textContent = e.title || 'A discovery'; $('find').lastElementChild.textContent = e.x; $('find').hidden = false; $('find').dataset.c = e.c; clearTimeout(findT); findT = setTimeout(() => $('find').hidden = true, 6000 + e.x.length * 42); audio.event('find'); save(); }
$('find').onclick = () => { $('find').hidden = true; clearTimeout(findT); };

/* names and prayers that float over the globe */
const pinEls = new Map();
function pins() {
  const want = []; if (!cinema) for (const v of W.villages) { if (v.dead) continue; const need = v.need; if (!need && P.zoom < 1.9) continue; const s = P.screen(v.cell, need ? 1.11 : 1.05); if (s.vis < (need ? .3 : .55)) continue; want.push([v, s, need]); }
  want.sort((a, b) => !!b[2] - !!a[2] || b[1].vis - a[1].vis); const seen = new Set(), used = [], H = innerHeight;
  if (!cinema && sheet === null) { const extra = [], d = S.idolAlive(W), iv = W.inner && W.villages.find(v => v.id === W.inner.v && !v.dead); if (d) extra.push([{ id: 'idol', name: d.tame ? 'The idol, tamed' : d.hp < 4 ? 'The idol, burning' : 'The idol', go: idolTip }, P.screen(d.cell, 1.13), 0, 'idol']); if (iv) extra.push([{ id: 'glass', name: 'Look into their glass', go: () => village(iv.id) }, P.screen(iv.cell, 1.17), 0, 'glass']); want.unshift(...extra.filter(x => x[1].vis > .35)); }
  for (const [v, s, need, cls] of want) {
    if (seen.size > 9) break; if (s.y < (s.x < 230 ? 150 : 90) || s.y > H - 170 || s.x < 10 || s.x > innerWidth - 20) continue;
    if (used.some(([x, y]) => Math.abs(x - s.x) < 110 && Math.abs(y - s.y) < 30)) continue; used.push([s.x, s.y]); seen.add(v.id);
    let b = pinEls.get(v.id); if (!b) { b = document.createElement('button'); b.onclick = v.go || (() => village(v.id)); $('pins').append(b); pinEls.set(v.id, b); }
    const t = need ? `${v.name} asks for ${S.NEEDS[need].ask}` : v.name; if (b.textContent !== t) { b.textContent = t; b.className = cls || (need ? '' : 'name'); b._w = 0; }
    b._w = b._w || b.offsetWidth; b.style.transform = `translate(${Math.round(Math.min(innerWidth - b._w - 8, Math.max(8, need || cls ? s.x : s.x - b._w / 2)))}px,${Math.round(s.y - 34)}px)`;
  }
  for (const [id, b] of pinEls) if (!seen.has(id)) { b.remove(); pinEls.delete(id); }
  const pr = W.villages.filter(v => !v.dead && v.need), off = pr.filter(v => !seen.has(v.id)), q = $('praying'); q.hidden = !off.length || !$('find').hidden || !!asking || cinema; if (off.length) { const t = off.length === 1 ? `${off[0].name} is praying` : `${off.length} towns are praying`; if (q.textContent !== t) q.textContent = t; q.dataset.id = off[0].id; }
}
$('praying').onclick = () => { const v = W.villages.find(v => v.id === +$('praying').dataset.id); if (v) P.look(v.cell, Math.max(1.5, P.zoom)); };

/* ---------- hands ---------- */
const ptr = new Map(); let act = null, pinch = null, tap = null, lastDown = 0;
const cv = $('globe');
// Safari sometimes forgets to say that a finger has left. Left alone, that ghost turns every later touch into a pinch and no power works again.
function exorcise() { ptr.clear(); if (act) { act.begun ? finish() : act = null; } P.held = false; pinch = tap = null; }
function down(e) {
  if (!running || busy || cinema) return; if (e.isPrimary && ptr.size) exorcise(); audio.start(); try { cv.setPointerCapture(e.pointerId); } catch { /* synthetic pointers cannot be captured */ } ptr.set(e.pointerId, { x: e.clientX, y: e.clientY }); lastDown = performance.now();
  if (ptr.size === 1) {
    const c = P.pick(e.clientX, e.clientY); tap = { x: e.clientX, y: e.clientY, t: performance.now(), c };
    if (tool !== 'look' && c >= 0) act = { kind: tool, c, cells: new Set(), pts: [], t0: performance.now(), n: 0, next: performance.now() + 110, side: e.clientX / innerWidth, begun: false };
    else P.held = true;
    if (act) P.touch(act.kind, c);
  } else { if (act && !act.begun) act = null; else if (act) finish(); tap = null; P.held = true; pinch = null; }
}
function move(e) {
  const p = ptr.get(e.pointerId); if (!p) return; const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY;
  if (tap && Math.hypot(p.x - tap.x, p.y - tap.y) > 9) tap = null;
  if (ptr.size >= 2) { const [a, b] = [...ptr.values()], d = Math.hypot(a.x - b.x, a.y - b.y); if (pinch) P.zoom = P.zoom * d / pinch; pinch = d; P.drag(dx / 2, dy / 2); hinted(0); return; }
  if (act) { const c = P.pick(p.x, p.y, act.c); if (c >= 0) { if (act.kind === 'mark') { act.pts.push([p.x, p.y]); stroke(act.c, c); } act.c = c; } return; }
  P.drag(dx, dy); hinted(0);
}
function upp(e) {
  if (!ptr.delete(e.pointerId)) return; pinch = null;
  if (act && !ptr.size) { if (!act.begun) begin(); while (act.n < 4) brush(); finish(); }
  else if (tap && tool === 'look' && performance.now() - tap.t < 400 && tap.c >= 0) { const v = S.live(W).map(v => [G.dot2(v.cell, tap.c), v]).sort((a, b) => b[0] - a[0])[0]; if (v && Math.acos(Math.min(1, v[0])) < .1) village(v[1].id); }
  if (!ptr.size) P.held = false; tap = null;
}
cv.addEventListener('pointerdown', down); cv.addEventListener('pointermove', move); cv.addEventListener('pointerup', upp);
// A cancelled touch that was already a press still counts; a lost capture is a lift nobody mentioned.
cv.addEventListener('pointercancel', e => { if (act && ptr.size === 1 && performance.now() - act.t0 > 90) return upp(e); ptr.delete(e.pointerId); if (act) { act.begun ? finish() : act = null; } if (!ptr.size) P.held = false; pinch = tap = null; });
cv.addEventListener('lostpointercapture', e => { if (ptr.has(e.pointerId)) upp(e); });
// The phone's own count of fingers is the truth.
for (const t of ['touchend', 'touchcancel']) document.addEventListener(t, e => { if (!e.touches.length && ptr.size) setTimeout(() => { if (ptr.size && performance.now() - lastDown > 60) { const [k] = ptr.keys(); if (ptr.size === 1) upp({ pointerId: k }); else exorcise(); } }, 40); }, { passive: true });
cv.addEventListener('touchstart', e => { if (e.touches.length === 1 && ptr.size > 1) { const t = e.touches[0]; exorcise(); down({ pointerId: t.identifier, clientX: t.clientX, clientY: t.clientY, isPrimary: true }); } }, { passive: true });
cv.addEventListener('wheel', e => { e.preventDefault(); if (running) P.zoom *= Math.exp(-e.deltaY * .0016); }, { passive: false });
for (const t of ['gesturestart', 'gesturechange', 'dblclick', 'contextmenu']) document.addEventListener(t, e => { if (!e.target.closest?.('#sheetBody')) e.preventDefault(); }, { passive: false });
function hinted(n) { if ((W.hint | 0) === n) { W.hint = n + 1; setTimeout(() => W && running && hint(), 900); } }

function idolTip() { const d = S.idolAlive(W); if (!d) return; P.look(d.cell, Math.max(3, P.zoom)); say(esc(d.tame ? 'It kneels when you look at it. It will help whoever is praying, as best a thumb can.' : `It has killed ${d.kills}. Fire hurts it. Rain shrinks it. Life feeds it. It was carved to look like you, so it might respect your Sign.`)); flow.t = 9; }
function begin() { act.begun = true; act.snap = { text: S.pack(W, true), log: W.log.slice(), kind: act.kind }; if (act.kind === 'mark') act.pts.push([tap?.x ?? 0, tap?.y ?? 0]); }
function brush() { act.n++; act.cells.add(act.c); S.brush(W, act.kind, act.c, act.kind === 'fire' ? 1 : 1.1); P.fx(act.kind, act.c); P.touch(act.kind, act.c); audio.act(act.kind); if (W.ending === 0) W.touched = 1; }
function stroke(a, b) { if (!act.begun) begin(); let c = a, g = 60; while (c !== b && g--) { let m = c, d = G.dot2(c, b); for (const n of G.nb[c]) if (G.dot2(n, b) > d) { d = G.dot2(n, b); m = n; } if (m === c) break; c = m; act.cells.add(c); S.brush(W, 'mark', c); P.fx('mark', c); P.touch('mark', c); } act.n++; }
function hold(now) { if (act && now > act.next && ptr.size === 1) { if (!act.begun) begin(); act.next = now + (act.kind === 'fire' ? 230 : 85); brush(); } }
function finish() {
  const a = act; act = null; let glyph = null;
  if (a.kind === 'mark' && a.pts.length > 4) { const xs = a.pts.map(p => p[0]), ys = a.pts.map(p => p[1]), x0 = Math.min(...xs), y0 = Math.min(...ys), s = Math.max(Math.max(...xs) - x0, Math.max(...ys) - y0, 1), ox = (s - (Math.max(...xs) - x0)) / 2, oy = (s - (Math.max(...ys) - y0)) / 2; if (s > 24) { const k = Math.max(1, a.pts.length / 44); glyph = []; for (let i = 0; i < a.pts.length; i += k) { const q = a.pts[Math.floor(i)]; glyph.push([+((q[0] - x0 + ox) / s).toFixed(3), +((q[1] - y0 + oy) / s).toFixed(3)]); } const q = a.pts[a.pts.length - 1]; glyph.push([+((q[0] - x0 + ox) / s).toFixed(3), +((q[1] - y0 + oy) / s).toFixed(3)]); } }
  const n = S.gesture(W, { kind: a.kind, cells: [...a.cells], secs: (performance.now() - a.t0) / 1000, hour: new Date().getHours(), side: a.side, glyph });
  undoData = a.snap; undoT = 11; $('undo').hidden = false; flow.t = 0; hinted(1);
  if (!n && !W.fresh.length) say(['No one was near enough to see.', 'It happened far from anyone.', 'A goat saw it. The goat will say nothing.'][Math.floor(Math.random() * 3)]);
  save();
}
$('undo').onclick = () => {
  if (!undoData) return; const u = undoData; undoData = null; $('undo').hidden = true;
  try { const o = JSON.parse(u.text); o.log = u.log; const keep = W.undos; const w = S.unpack(JSON.stringify(o), G); w.undos = keep; w.hint = W.hint; flow.q.length = 0; W = w; asking = null; $('ask').hidden = true; P.setWorld(W); S.dejaVu(W, u.kind); flow.t = 0; hud(); save(); toast('Taken back. Mostly.'); } catch (e) { fail('That could not be undone.', e); }
};

/* ---------- sheets ---------- */
let sheetOff = null, lastFocus = null;
function open(title, html, top = '', short = false, off) { if (sheet === null) { lastFocus = document.activeElement; if (running) save(); } sheet = title; sheetOff = off || null; $('sheetTitle').textContent = title; $('sheetTop').innerHTML = top; $('sheetBody').innerHTML = html; $('sheetBody').scrollTop = 0; $('sheet').className = short ? 'short' : ''; $('sheet').hidden = $('shade').hidden = false; $('close').focus({ preventScroll: true }); }
function close() { if (sheet === null) return; sheet = null; $('sheet').hidden = $('shade').hidden = true; sheetOff?.(); sheetOff = null; lastFocus?.focus?.({ preventScroll: true }); }
$('close').innerHTML = I.x; $('close').onclick = $('shade').onclick = close;
addEventListener('keydown', e => { if (e.key === 'Escape') close(); if (e.key === 'Tab' && sheet !== null) { const f = [...$('sheet').querySelectorAll('button,input,select,summary')].filter(x => x.offsetParent && !x.disabled); if (!f.length) return; if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); } } });
{ let y0 = null; const h = $('sheet'); h.addEventListener('touchstart', e => { y0 = e.target.closest('#sheetBody,button,input,select') ? null : e.touches[0].clientY; }, { passive: true }); h.addEventListener('touchend', e => { if (y0 !== null && e.changedTouches[0].clientY - y0 > 60) close(); y0 = null; }, { passive: true }); }

const evRow = e => `<button class="ev ${e.t}" data-c="${e.c}"><time>${e.y}</time><span>${esc(e.x)}</span></button>`;
function flags(root) { for (const c of root.querySelectorAll('canvas[data-p]')) { const p = S.people(W, +c.dataset.p); c.width = 144; c.height = 104; const x = c.getContext('2d'); x.fillStyle = S.COLOURS[p.c % 8]; x.fillRect(0, 0, 144, 104); T.drawGlyph(x, p.glyph || [[.5, 0], [.5, 1]], 32, 12, 80, ['#f2b705', '#e8eef0', '#e77fa8'].includes(S.COLOURS[p.c % 8]) ? '#3b1838' : '#fff6ea', 11); } }
const people = p => `<div class="folk"><canvas data-p="${p.id}" role="img" aria-label="Their banner"></canvas><div><h3>${esc(cap(p.name))}</h3><p>${p.seen ? `They speak of ${esc(S.godName(p))}. It is ${S.moodWord(p.mood)}.` : 'They have not noticed the sky.'}</p></div></div>${p.seen && S.alive(W, p) ? `<div class="row" style="margin:0 0 6px"><button class="btn" data-do="hymn" data-p="${p.id}">Hear their hymn</button></div>` : ''}`;

let whisperTo = null;
function village(id, prefill = '') {
  const v = W.villages.find(x => x.id === id); if (!v) return; const p = S.people(W, v.p), hist = W.log.filter(e => e.v === id).slice(-40).reverse(), draft = prefill || store.pref('draft') || ''; whisperTo = id;
  P.look(v.cell, Math.max(1.6, P.zoom)); P.lift = .18;
  const temple = ['No temple', 'A leaning stone', 'A small shrine', 'A stepped temple', 'A great temple', 'A temple that blocks the sun'][v.temple];
  open(v.name, `${v.dead ? '<p class="empty">Nobody lives here now.</p>' : `<div class="facts"><div><b>${num(v.pop)}</b>souls</div><div><b>${Math.floor(W.year - v.born)}</b>years old</div></div><p style="margin:0 0 4px">They are ${esc(S.RITES[v.doing][0].replace(/,$/, ''))}. ${temple}.</p>
    ${W.inner?.v === v.id ? `<h4>The glass of ${esc(W.inner.by)}</h4><p style="margin:0">${W.inner.name ? `Behind it is ${esc(W.inner.name)}, which you have visited.` : 'It is about the size of a door. Something round is turning behind it. There are fires on it, very small.'}</p><div class="row"><button class="btn hot" data-do="dive">${W.inner.name ? 'Go back in' : 'Press your thumb to it'}</button></div>` : ''}
    ${v.need ? `<p><b>They are asking for ${S.NEEDS[v.need].ask}.</b> They have waited ${Math.max(1, Math.round(W.year - v.needAt))} year${W.year - v.needAt < 1.5 ? '' : 's'}.</p><div class="row"><button class="btn hot" data-do="answer" data-k="${v.need}">Answer with ${cap(TOOLS.find(t => t[0] === v.need)[1])}</button></div>` : ''}
    <h4>Whisper to them</h4><div class="row"><input id="whisper" maxlength="90" placeholder="Be kind to strangers" value="${esc(draft)}" aria-label="Your words" autocomplete="off" enterkeyhint="send"><button class="btn main" data-do="whisper">Whisper</button></div><p class="note">Someone will hear you, more or less. It becomes law, and it will not survive the centuries unchanged.</p>`}
    ${people(p)}<h4>What they remember</h4>${hist.map(evRow).join('') || '<p class="empty">Nothing has happened to them yet.</p>'}`, '', false, () => { P.lift = 0; });
  flags($('sheetBody'));
}
$('sheetBody').addEventListener('input', e => { if (e.target.id === 'whisper') store.pref('draft', e.target.value); });
$('sheetBody').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.id === 'whisper') { e.preventDefault(); $('sheetBody').querySelector('[data-do=whisper]').click(); } if (e.key === 'Enter' && e.target.id === 'newName') { e.preventDefault(); $('sheetBody').querySelector('[data-do=new]').click(); } });

let tab = 'chronicle', q = '', kind = 'all', page = 90;
function book(t = tab) {
  tab = t; const tabs = [['chronicle', 'Chronicle'], ['law', 'Laws'], ['people', 'People'], ['finds', 'Sky']];
  const top = `<div class="tabs" role="tablist">${tabs.map(([k, n]) => `<button role="tab" aria-selected="${k === tab}" data-tab="${k}">${n}</button>`).join('')}</div>${tab === 'chronicle' ? `<div class="row" style="margin-top:0"><input id="q" type="search" placeholder="Search, or a year" value="${esc(q)}" aria-label="Search the chronicle"><select id="kind" aria-label="Kind of event">${Object.entries(KINDS).map(([k, n]) => `<option value="${k}"${k === kind ? ' selected' : ''}>${n}</option>`).join('')}</select></div>` : ''}`;
  open(`The book of ${W.name}`, '<div id="page"></div>', top); fillBook();
}
function fillBook() {
  const el = $('page'); if (!el) return; const ps = W.peoples.slice().sort((a, b) => S.alive(W, b) - S.alive(W, a)), exp = `<h4>Take the book with you</h4><div class="row">${[['pdf', 'PDF'], ['docx', 'Word'], ['txt', 'Text'], ['csv', 'Spreadsheet']].map(([k, n]) => `<button class="btn" data-ex="${k}">${n}</button>`).join('')}<button class="btn" data-ex="copy">Copy</button><button class="btn" data-ex="png">Picture</button></div>`;
  if (tab === 'chronicle') {
    const s = q.trim().toLowerCase(), y = /^\d+$/.test(s) ? +s : -1, names = new Map([...W.peoples, ...W.villages].map(x => [x.id, x.name.toLowerCase()]));
    const all = W.log.filter(e => (kind === 'all' || e.t === kind) && (!s || (y >= 0 ? Math.abs(e.y - y) <= 10 : (e.x + ' ' + (e.title || '')).toLowerCase().includes(s) || names.get(e.p)?.includes(s) || names.get(e.v)?.includes(s)))).reverse();
    let c = null, h = ''; for (const e of all.slice(0, page)) { const k = Math.floor(e.y / 100); if (k !== c) { c = k; h += `<div class="century">${k ? `Years ${k * 100} to ${k * 100 + 99}` : 'The first hundred years'}</div>`; } h += evRow(e); }
    el.innerHTML = (h || `<p class="empty">Nothing in the chronicle matches. ${s ? 'Try a name, a word like goat, or a year.' : 'Give them something to write about.'}</p>`) + (all.length > page ? `<div class="row"><button class="btn" data-do="more">Show older (${all.length - page})</button></div>` : '') + exp;
  } else if (tab === 'law') {
    el.innerHTML = (W.you ? `<div class="folk"><div><h3>You</h3><p>You speak of something above. It has not given its name.</p></div></div><div class="law"><b>${esc(T.yourLaw(W))}</b><small>${T.yourProof(W)}</small></div>` : '') + ps.filter(p => p.laws.length).map(p => people(p) + p.laws.map(l => `<div class="law"><b>${esc(l.text)}</b><em lang="x-made-up">${esc(l.gloss)}</em><small>${esc(l.why)}</small>${l.spoken ? `<details><summary>What you actually said</summary><p style="margin:0 0 6px">${esc(l.spoken)}</p><ol>${l.revs.map(r => `<li>${esc(r.x)} (year ${r.y})</li>`).join('')}</ol>${S.live(W).some(v => v.p === p.id) ? `<button class="btn" data-do="correct" data-p="${p.id}" data-l="${l.id}">Correct them</button>` : ''}</details>` : ''}</div>`).join('')).join('') || '<p class="empty">No laws yet. They need something to misunderstand first.</p>';
    if (W.log.length) el.innerHTML += exp;
  } else if (tab === 'people') {
    el.innerHTML = `<div class="facts"><div><b>${num(S.pop(W))}</b>alive now</div><div><b>${W.prayersHeard} of ${W.prayersHeard + W.prayersMissed}</b>prayers answered</div><div><b>${num(W.toll.saved)}</b>saved by you</div><div><b>${num(W.toll.fire + W.toll.sea)}</b>lost to you</div></div>` + ps.map(p => { const vs = S.live(W).filter(v => v.p === p.id).sort((a, b) => b.pop - a.pop); return people(p) + `<p style="margin:0 0 6px">${vs.length ? `${num(S.pop(W, p))} people. ${S.AGES[Math.min(8, Math.floor(p.tech))]}.` : 'All gone.'}${p.parent ? ` Split from ${esc(S.people(W, p.parent).name)} in year ${Math.floor(p.born)}.` : ''}</p><div class="row">${vs.slice(0, 12).map(v => `<button class="btn" data-v="${v.id}">${esc(v.name)}</button>`).join('')}</div>`; }).join('') + (W.saints.length ? '<h4>Remembered by name</h4>' + W.saints.slice(-60).reverse().map(s => `<div class="ev"><time>${s.y}</time><span>${esc(s.name)} of ${esc(s.vn)} ${esc(s.deed)}, aged ${s.age}.</span></div>`).join('') : '');
  } else el.innerHTML = W.finds.length ? W.finds.slice().reverse().map(f => `<div class="law"><b>${esc(f.title)}</b><p style="margin:4px 0 0">${esc(f.x)}</p><small>Year ${f.y}</small></div>`).join('') : '<p class="empty">Nobody has built a lens yet. When they do, they will point it at you.</p>';
  flags(el);
}
$('sheetTop').addEventListener('click', e => { const b = e.target.closest('[data-tab]'); if (b) { page = 90; book(b.dataset.tab); } });
$('sheetTop').addEventListener('input', e => { if (e.target.id === 'q') { q = e.target.value; page = 90; fillBook(); } if (e.target.id === 'kind') { kind = e.target.value; page = 90; fillBook(); } if (e.target.id === 'wq') worldsList(e.target.value); });

async function exportAs(k, b) {
  const was = b.textContent; b.disabled = true; b.textContent = 'Preparing'; await breath();
  try {
    if (k === 'copy') { await navigator.clipboard.writeText(E.txt(W)); toast('The whole book is on your clipboard.'); return; }
    let data; if (k === 'png') data = await postcard(); else data = E[k](W);
    if (await E.save(E.name(W, k === 'csv' ? 'chronicle' : k === 'png' ? 'postcard' : 'scriptures', k), data)) toast('Saved.');
  } catch (e) { fail(k === 'copy' ? 'Copying was refused.' : 'The file could not be made.', e); } finally { b.disabled = false; b.textContent = was; }
}
function postcard() {
  const src = P.photo(), c = document.createElement('canvas'), s = Math.min(src.width, src.height * .62) * 1.02; c.width = 1080; c.height = 1350; const x = c.getContext('2d'), g = x.createRadialGradient(370, 380, 0, 540, 675, 1000); sk = P.sky.sky.map(c => '#' + c.clone().convertLinearToSRGB().getHexString()), ink = isNight(day.h) || day.h > 18.2 ? '#fff1dc' : '#2a0f29'; g.addColorStop(0, sk[0]); g.addColorStop(.36, sk[1]); g.addColorStop(.74, sk[2]); g.addColorStop(1, sk[3]); x.fillStyle = g; x.fillRect(0, 0, 1080, 1350);
  x.drawImage(src, (src.width - s) / 2, src.height * .455 - s / 2, s, s, 30, 190, 1020, 1020); x.fillStyle = ink; x.textAlign = 'center'; x.font = '600 118px Grenze, Georgia, serif'; x.fillText(W.name, 540, 150); x.font = '400 40px Alegreya, sans-serif'; x.fillText(`Year ${Math.floor(W.year)}. ${num(S.pop(W))} people. ${W.touches} visitations.`, 540, 1290);
  return new Promise((ok, no) => c.toBlob(b => b ? ok(b) : no(Error('The picture could not be drawn.')), 'image/png'));
}

/* ---------- the shelf of worlds ---------- */
let shelf = [];
async function worlds() {
  await save(); try { shelf = await store.list(); } catch (e) { return fail('The list of worlds could not be read.', e); }
  open('Your worlds', '<div id="wl"></div>', `<div class="row" style="margin-top:0"><input id="wq" type="search" placeholder="Search by name or date" aria-label="Search worlds"></div>`); worldsList('');
}
const when = t => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
function worldsList(s) {
  s = s.trim().toLowerCase(); const a = shelf.filter(m => !s || (m.name + ' ' + when(m.created) + ' ' + when(m.updated)).toLowerCase().includes(s));
  $('wl').innerHTML = (a.map(m => `<div class="world"><h3>${esc(m.name)}</h3><p>${m.within ? `Inside a glass in ${esc(m.within)}. ` : ''}Year ${m.year}, ${num(m.pop || 0)} people. Last watched ${when(m.updated)}.</p><div class="row">${m.id === meta?.id ? '<button class="btn main" data-do="close">Keep watching</button>' : `<button class="btn main" data-w="open" data-id="${m.id}">Open</button>`}<button class="btn" data-w="rename" data-id="${m.id}">Rename</button><button class="btn" data-w="backup" data-id="${m.id}">Backup file</button><button class="btn bad" data-w="del" data-id="${m.id}">Delete</button></div></div>`).join('') || '<p class="empty">No world by that name.</p>') +
    `<h4>Begin another</h4><div class="row"><input id="newName" maxlength="24" placeholder="Name it, or let them" aria-label="Name for a new world" autocomplete="off"><button class="btn main" data-do="new">New world</button></div><div class="row"><button class="btn" data-do="restore">Restore from a backup</button><button class="btn" data-do="sound">${audio.on ? 'Turn sound off' : 'Turn sound on'}</button><button class="btn" data-do="picture">${picture()}</button></div><p class="note">${store.durable ? 'Worlds are kept on this device only and saved as you go. A backup file moves one to another phone.' : 'This browser is refusing to keep data, so worlds will vanish when you close the page. Make a backup file first.'}</p>`;
}
async function swap(f, name) { close(); running = false; $('top').hidden = $('foot').hidden = true; $('begin').hidden = $('other').hidden = true; $('introText').textContent = ''; $('intro').hidden = false; $('find').hidden = true; flow.q.length = 0; try { await f(); enter(); } catch (e) { fail('That world could not be opened.', e); busy = false; if (W) enter(); else ready(); } }
$('sheetBody').addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
  if (d.ex) return exportAs(d.ex, b);
  if (d.v) return village(+d.v);
  if (d.c !== undefined) { if (+d.c >= 0) { close(); P.look(+d.c, Math.max(1.7, P.zoom)); } return; }
  if (d.do === 'hymn') { audio.start(); if (!audio.on) return toast('Sound is off. Turn it on from the list of worlds.'); const h = hymn(S.people(W, +d.p)), s = audio.sing(h.words, h.notes); b.disabled = true; b.textContent = 'Singing'; toast(h.text, null, null, Math.max(3500, s * 1000)); setTimeout(() => { if (b.isConnected) { b.disabled = false; b.textContent = 'Hear their hymn'; } }, Math.max(1200, s * 1000)); return; }
  if (d.do === 'dive') return dive();
  if (d.do === 'close') close();
  if (d.do === 'book') book('chronicle');
  if (d.do === 'more') { page += 120; fillBook(); }
  if (d.do === 'answer') { setTool(d.k); close(); say(d.k === 'fire' ? 'Fire warms from beside. Touch near them, not on them.' : 'Hold your thumb on the village.'); flow.t = 4; }
  if (d.do === 'whisper') { const t = $('whisper').value.trim(), v = W.villages.find(v => v.id === whisperTo); if (!t) { $('whisper').focus(); return toast('Say something first.'); } if (v.dead) return close(); S.whisper(W, v, t); store.pref('draft', ''); close(); flow.t = 0; hinted(2); save(); }
  if (d.do === 'correct') { const p = S.people(W, +d.p), l = p.laws.find(l => l.id === +d.l), v = S.live(W).filter(v => v.p === p.id).sort((a, b) => b.pop - a.pop)[0]; if (v) village(v.id, l.spoken); }
  if (d.do === 'picture') { const n = { auto: 3, 3: 0, 0: 'auto' }[P.quality]; P.quality = n; store.pref('picture', n); b.textContent = picture(); toast({ auto: 'The phone will choose, and keep things smooth.', 3: 'Everything is on. Your battery has been told.', 0: 'Lighter picture. The world is the same underneath.' }[n]); return; }
  if (d.do === 'sound') { audio.on = !audio.on; store.pref('mute', !audio.on); b.textContent = audio.on ? 'Turn sound off' : 'Turn sound on'; }
  if (d.do === 'new') { const n = $('newName').value.trim(); return swap(() => create(n)); }
  if (d.do === 'restore') { const f = document.createElement('input'); f.type = 'file'; f.accept = '.json,application/json'; f.onchange = async () => { const file = f.files[0]; if (!file) return; if (file.size > 12e6) return toast('That file is too big to be a world.'); let t, w; try { t = await file.text(); w = S.unpack(t, G); } catch (e) { return fail('That backup could not be read.', Error('This file is not a world.')); } swap(async () => { meta = { id: uid(), created: Date.now() }; adopt(w); await save(); toast(`${w.name} is back.`); }); }; f.click(); }
  if (d.w === 'open') return swap(async () => { await openWorld(d.id); const m = shelf.find(m => m.id === d.id), r = await catchUp(Date.now() - m.updated); if (r) setTimeout(() => gone(r), 700); });
  if (d.w === 'backup') { try { const m = shelf.find(m => m.id === d.id), t = d.id === meta?.id ? S.pack(W) : await store.get(d.id); if (await E.save(E.name(m, 'backup', 'json'), t)) toast('Backup saved.'); } catch (e) { fail('The backup could not be made.', e); } }
  if (d.w === 'rename') { const box = b.closest('.world'), m = shelf.find(m => m.id === d.id); box.innerHTML = `<div class="row"><input id="rn" maxlength="24" value="${esc(m.name)}" aria-label="New name"><button class="btn main" id="rnGo">Save name</button></div>`; $('rn').focus(); const go = async () => { const n = $('rn').value.trim(); if (!n) return toast('A world needs a name.'); try { m.name = n; if (m.id === meta?.id) { W.name = n; hud(); await save(); } else { const o = JSON.parse(await store.get(m.id)); o.name = n; await store.put(m, JSON.stringify(o)); } toast('Renamed. They will not be told.'); } catch (e) { fail('The name could not be saved.', e); } worldsList($('wq').value); }; $('rnGo').onclick = ev => { ev.stopPropagation(); go(); }; $('rn').onkeydown = ev => { if (ev.key === 'Enter') go(); }; }
  if (d.w === 'del') {
    const m = shelf.find(m => m.id === d.id), mine = m.id === meta?.id;
    try { const text = mine ? S.pack(W) : await store.get(m.id); if (mine) { if (saving) await saving; running = false; meta = null; } await store.del(m.id); shelf = shelf.filter(x => x !== m); worldsList($('wq')?.value || '');
      toast(`${m.name} is gone.`, 'Bring it back', async () => { try { await store.put(m, text); if (mine && !meta) { meta = m; running = true; } shelf = await store.list(); if ($('wl')) worldsList(''); toast(`${m.name} never noticed.`); } catch (e) { fail('It could not be brought back.', e); } }).then(back => { if (mine && !back && !meta) swap(() => shelf.length ? openWorld(shelf[0].id) : create()); });
    } catch (e) { fail('That world could not be deleted.', e); }
  }
});

/* ---------- the glass ---------- */
const HAND = 'M196 214c-4-3-7-8-9-12-1-2 1-4 3-3l5 4-3-15c0-3 4-3 4 0l3 11v-15c0-3 4-3 4 0l1 15 3-13c1-3 5-2 4 1l-2 14 4-8c1-2 5-1 4 2l-4 13c-1 5-4 8-8 8-4 0-7-1-9-2z';
function crack(old) {
  const s = $('crack'); if (!old) { s.setAttribute('hidden', ''); s.innerHTML = ''; return; }
  s.innerHTML = `<g transform="translate(200 204) scale(.42) translate(-201 -204)"><path class="h" d="${HAND}"/></g>`; s.removeAttribute('hidden'); s.setAttribute('class', 'old');
}
function shatter() {
  const r = T.rng(W.seed ^ 77); let c = ''; const arms = [];
  for (let i = 0; i < 13; i++) { let a = i / 13 * 6.283 + r() * .3, d = 3, x = 200, y = 204, p = `M${x} ${y}`; const pts = []; while (d < 170) { d += 6 + r() * 18; a += (r() - .5) * .22; x = 200 + Math.cos(a) * d; y = 204 + Math.sin(a) * d; pts.push([x, y]); p += `L${x.toFixed(1)} ${y.toFixed(1)}`; if (d > 40 && r() < .2) break; } arms.push(pts); c += `<path class="d" transform="translate(.5 .6)" d="${p}"/><path class="c" d="${p}"/>`; }
  for (let k = 0; k < 3; k++) for (let i = 0; i < 13; i++) { const a = arms[i][k], b = arms[(i + 1) % 13][k]; if (a && b && r() < .75) c += `<path class="c" d="M${a.map(n => n.toFixed(1))}L${b.map(n => n.toFixed(1))}"/>`; }
  const s = $('crack'); s.innerHTML = c + `<g transform="translate(200 204) scale(.42) translate(-201 -204)"><path class="h" style="opacity:0" d="${HAND}"/></g>`; s.setAttribute('class', ''); s.removeAttribute('hidden');
}
function ascent(p, v) {
  close(); closeSky(); $('up').hidden = $('ask').hidden = true; asking = null; cinema = true; $('top').hidden = $('foot').hidden = true; clearTimeout(findT); findT = setTimeout(() => $('find').hidden = true, 5200); act = null; P.held = false;
  P.launch(v, async () => {
    shatter(); audio.impact(); if (!calm) { document.body.classList.add('shake'); setTimeout(() => document.body.classList.remove('shake'), 600); }
    await wait(2.4); $('crack').querySelector('.h').style.opacity = 1; audio.tone(12, 0, 3, .1); await wait(2.8);
    $('gSay').textContent = T.speak(p.lang, { s: 'you', v: 'be', o: 'kind' }).replace(/\.$/, '?'); $('gMean').textContent = 'Someone very small has put a hand against the inside of the glass. They ask: are you kind?';
    $('gBtns').innerHTML = [['yes', 'Yes'], ['try', 'I try to be'], ['none', 'Say nothing']].map(([k, t]) => `<button data-a="${k}">${t}</button>`).join(''); $('glass').hidden = false;
    $('gBtns').onclick = e => {
      const a = e.target.dataset.a; if (!a) return;
      if (a === 'end') { $('glass').hidden = true; cinema = false; $('top').hidden = $('foot').hidden = false; $('crack').setAttribute('class', 'old'); W.fresh.length = 0; W.dirtyV++; say('They have left you something on the land. Come closer, if you like.'); flow.t = 7; P.look(v.cell, 1.5); save(); return; }
      const reply = S.answer(W, p, v, a); gift(v); audio.event('find'); $('gSay').textContent = T.speak(p.lang, { s: 'we', v: 'know', o: 'you' }); $('gMean').textContent = reply; $('gBtns').innerHTML = '<button data-a="end">Go on watching</button>'; save();
    };
  });
}
// They write back: your own sign, or a hand if you never made one, cut into the land and lit for good.
function gift(v) {
  const g = W.glyph || [[.5, 1], [.3, .75], [.12, .5], [.28, .6], [.25, .12], [.4, .5], [.45, 0], [.55, .5], [.68, .08], [.7, .55], [.9, .3], [.78, .75], [.5, 1]], n = [0, 1, 2].map(i => G.pos[v.cell * 3 + i]), l = Math.hypot(n[2], n[0]) || 1, r = [n[2] / l, 0, -n[0] / l], u = [n[1] * r[2] - n[2] * r[1], n[2] * r[0] - n[0] * r[2], n[0] * r[1] - n[1] * r[0]]; let c = v.cell;
  for (let i = 0; i < g.length - 1; i++) for (let t = 0; t <= 1; t += .04) { const a = (g[i][0] + (g[i + 1][0] - g[i][0]) * t - .5) * .8, b = (.5 - g[i][1] - (g[i + 1][1] - g[i][1]) * t) * .8, q = [0, 1, 2].map(k => n[k] + r[k] * a + u[k] * b), m = Math.hypot(...q); c = G.nearest(q[0] / m, q[1] / m, q[2] / m, c); W.etch[c] = 2; W.dirty.add(c); }
}

/* ---------- down into the glass, and up again ---------- */
const wait = s => new Promise(r => setTimeout(r, s * 1000));
async function curtain(down) { const d = $('dive'); d.hidden = false; void d.offsetWidth; audio.dive(down); if (!calm) { d.classList.add('full'); await wait(.95); } }
async function lift() { const d = $('dive'); d.classList.remove('full'); await wait(calm ? 0 : .9); d.hidden = true; }
async function dive() {
  const v = W.villages.find(v => v.id === W.inner?.v); if (!v || cinema) return;
  close(); cinema = true; P.look(v.cell, 8); await wait(calm ? .2 : 1.1); await curtain(true);
  const up = W; let made = null;
  await swap(async () => {
    $('introText').textContent = 'Leaning closer'; await save(); const upMeta = meta; let ok = false;
    if (up.inner.id) { try { await openWorld(up.inner.id); ok = true; } catch { up.inner.id = null; } }
    if (!ok) {
      busy = true; progress(.3, 'Something is turning behind the glass'); await breath(); made = S.createInner(G, up, Math.floor(Math.random() * 4294967295)); made.hint = 3; up.inner.id = uid(); up.inner.name = made.name;
      await store.put({ ...upMeta, updated: Date.now() }, S.pack(up)); meta = { id: up.inner.id, created: Date.now(), parent: upMeta.id, within: up.name }; adopt(made); busy = false;
    }
    W.parent.id = upMeta.id;
  });
  busy = false; cinema = false; P.zoom = 1; await save(); lift();
  if (W !== up) { say(esc(made ? `This is ${W.name}. It is inside ${W.parent.name}. They can all see you.` : `${W.name} again. The faces above it shuffle back to make room for you.`)); flow.t = 6; }
}
$('up').onclick = async () => {
  if (cinema || busy || !W.parent) return; cinema = true; const C = W, id = C.parent.id, list = await store.list().catch(() => []);
  if (!list.some(m => m.id === id)) { cinema = false; C.parent = null; hud(); save(); return toast('The world above this one is gone. This one has not been told.'); }
  close(); await curtain(false);
  await swap(async () => { $('introText').textContent = 'Climbing out'; await save(); const cm = meta; await openWorld(id); progress(.6, 'Wiping the glass'); await breath(); S.climb(W, C); W.dirtyV = (W.dirtyV | 0) + 1; await store.put({ ...cm, name: C.name, year: Math.floor(C.year), pop: Math.round(S.pop(C)), updated: Date.now() }, S.pack(C)); });
  cinema = false; busy = false; const v = W.villages.find(v => v.id === W.inner?.v); P.zoom = 1; if (v && W !== C) P.look(v.cell, 1.7); await save(); lift(); if (!W.you && W !== C) shadowIn = 26;
};
/* ---------- it has one too ---------- */
let shadowIn = -1, againIn = -1;
{ let g = ''; for (let i = 1; i < 11; i++) g += `<path d="M${200 - i * 17} 640V${500 - i * 9}a${i * 17} ${i * 19} 0 01${i * 34} 0V640"/>`; $('whorl').innerHTML = g; }
async function shadow() {
  cinema = true; closeSky(); $('top').hidden = $('foot').hidden = $('up').hidden = true; P.held = false; const a = $('above'); a.hidden = false; void a.offsetWidth; audio.dread(); await wait(.3); a.classList.add('down'); await wait(calm ? 1.5 : 3.6);
  const c = P.pick(innerWidth / 2, innerHeight * .45); if (!calm) document.body.classList.add('shake'); for (let i = 0; i < 26; i++) { if (c >= 0) { S.brush(W, 'rain', c, .7); P.fx('rain', c); P.touch('rain', c); } audio.act('rain'); await wait(.09); } document.body.classList.remove('shake');
  a.classList.remove('down'); await wait(calm ? .3 : 3); a.hidden = true;
  $('gSay').textContent = 'That was not you.'; $('gMean').textContent = 'Something very large has just rained on your world. What were you doing when it happened?';
  $('gBtns').innerHTML = [['sit down', 'Sitting'], ['lie on your side with your phone', 'Lying down'], ['avoid something important', 'Avoiding something'], ['do absolutely nothing', 'Nothing']].map(([k, t]) => `<button data-y="${k}">${t}</button>`).join(''); $('glass').hidden = false;
  $('gBtns').onclick = e => {
    const y = e.target.dataset.y; if (!y) return;
    if (y === 'end') { $('glass').hidden = true; cinema = false; $('top').hidden = $('foot').hidden = false; againIn = 55; flow.t = 0; hud(); save(); return; }
    S.youLearn(W, y); $('gSay').textContent = 'Interesting.'; $('gMean').textContent = `To bring rain, ${y}. It has been written down. It is probably nothing. Try it again, in case.`; $('gBtns').innerHTML = '<button data-y="end">Yes, all right</button>'; save();
  };
}
const STILL = { 'sit down': 'you were sitting', 'lie on your side with your phone': 'you were lying down', 'avoid something important': 'you are still avoiding it', 'do absolutely nothing': 'you did nothing' };
function again() {
  const c = P.pick(innerWidth / 2, innerHeight * .45), w = W; if (c < 0 || !W.you) return; let i = 0; const t = setInterval(() => { if (i++ > 14 || W !== w) return clearInterval(t); S.brush(W, 'rain', c, .6); P.fx('rain', c); P.touch('rain', c); audio.act('rain'); }, 90);
  W.you.n++; say(`It rained again, and that was not you either. It is ${W.you.n > 2 ? 'definitely' : 'probably'} because ${STILL[W.you.rite] || 'you did it right'}.`); flow.t = 8; againIn = W.you.n < 5 ? 140 : -1; save();
}

/* ---------- time ---------- */
const YEAR = 1.45;
function loop(now) {
  requestAnimationFrame(loop); const dt = Math.min(.1, (now - last) / 1000 || 0); last = now; if (dt > 0 && dt < .1) fps += (1 / dt - fps) * .02;
  if (!W || document.hidden) return;
  if (running && !busy) {
    hold(now);
    if (!paused && !cinema && sheet === null) {
      acc += dt * speed / YEAR / S.STEP; let n = 0;
      while (acc >= 1 && n++ < 5) { acc--; S.step(W); simN++; }
      if (simN >= 6) { simN = 0; hud(); const F = [60, 90, 120].reduce((a, b) => Math.abs(b - fps) < Math.abs(a - fps) ? b : a), d = $('find').hidden ? S.discover(W, { w: innerWidth, h: innerHeight, fps: fps < 45 ? Math.max(1, Math.round(fps)) : F, awayHours: W.longestAway / 3600000, time: new Date().toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) }) : null; if (d?.launch) { news(0); ascent(d.p, d.v); } }
    }
    if (!cinema && sheet === null && !paused) {
      if (asking) { askT -= dt; $('askT').style.width = Math.max(0, askT / ASKFOR * 100) + '%'; if (askT <= 0) reply('none'); }
      askAt += dt; if (askAt > 2) { askAt = 0; if (quiet()) { const a = S.petition(W); if (a) ask(a); } }
      const d = S.idolAlive(W); if (d && d.cell !== stepped) { stepped = d.cell; if (P.zoom > 1.4 && P.screen(d.cell).vis > .2) audio.step(d.size); }
      if (W.ending === 2 && !W.you && shadowIn < 0) shadowIn = 75;
      if (shadowIn > 0 && !W.you) { shadowIn -= dt; if (shadowIn <= 0) { if (quiet()) shadow(); else shadowIn = 2; } }
      if (againIn > 0) { againIn -= dt; if (againIn <= 0) { if (quiet()) again(); else againIn = 2; } }
    }
    if (!cinema) news(dt); if (undoT > 0 && (undoT -= dt) <= 0) { $('undo').hidden = true; undoData = null; }
  }
  passDay(dt); P.frame(dt, Math.min(1, acc)); if (running) pins();
}
function setTool(t) { tool = t; $('pins').classList.toggle('through', t !== 'look'); for (const b of $('tools').children) b.setAttribute('aria-pressed', b.dataset.t === t); }
$('tools').innerHTML = TOOLS.map(([k, n, d]) => `<button data-t="${k}" aria-pressed="${k === 'look'}">${ico(d)}${n}</button>`).join('');
$('tools').onclick = e => { const b = e.target.closest('button'); if (b) { setTool(b.dataset.t); audio.start(); if (b.dataset.t === 'mark') { say('Draw something on the land. They will spend centuries on it.'); flow.t = 3.5; } if (b.dataset.t !== 'look' && !(W.hint | 0)) W.hint = 1; } };
$('pause').innerHTML = I.pause; $('bookBtn').innerHTML = I.book;
$('pause').onclick = () => { paused = !paused; $('pause').innerHTML = paused ? I.play : I.pause; $('pause').setAttribute('aria-label', paused ? 'Play' : 'Pause'); if (paused) { W.pauses++; save(); say('Everything has stopped. They will not feel it.'); } };
$('speed').onclick = () => { speed = speed === 1 ? 3 : speed === 3 ? 8 : 1; $('speed').textContent = speed + 'x'; };
$('bookBtn').onclick = () => book(); $('worldBtn').onclick = worlds;
$('ticker').onclick = () => { const c = +$('ticker').dataset.c; if (c >= 0 && c === c) P.look(c, Math.max(1.6, P.zoom)); };

let wide = innerWidth > innerHeight, tiltT = 0, stepped = -1;
// Turning the phone on its side is an event of some importance to anyone living in it.
function tilted() { const w = innerWidth > innerHeight; if (w === wide) return; wide = w; if (!running || busy || cinema || paused || !navigator.maxTouchPoints || document.activeElement?.tagName === 'INPUT') return; S.tilt(W, w); flow.t = 0; audio.act('land'); if (!calm) { document.body.classList.add('shake'); setTimeout(() => document.body.classList.remove('shake'), 600); } }
function resize() { P.resize(innerWidth, innerHeight); clearTimeout(tiltT); tiltT = setTimeout(tilted, 500); }
addEventListener('resize', resize);
async function leave() { hiddenAt = Date.now(); audio.sleep(); if (running) await save(); }
document.addEventListener('visibilitychange', async () => {
  if (document.hidden) return leave(); last = performance.now(); if (running) audio.start(); if (!running || !hiddenAt || busy || cinema || paused) return;
  const ms = Date.now() - hiddenAt; hiddenAt = 0; if (S.yearsFor(ms) < 2) return; $('top').hidden = $('foot').hidden = true; close(); try { const r = await catchUp(ms); $('intro').hidden = true; $('top').hidden = $('foot').hidden = false; if (r) gone(r); } catch (e) { busy = false; W.offline = false; $('intro').hidden = true; $('top').hidden = $('foot').hidden = false; fail('Some of the time away was lost.', e); }
});
addEventListener('pagehide', leave);

function enter() { $('intro').hidden = true; $('top').hidden = $('foot').hidden = false; running = true; paused = false; $('pause').innerHTML = I.pause; last = performance.now(); hud(); if ((W.hint | 0) < HINTS.length) hint(); else say(`${esc(W.name)}, year ${Math.floor(W.year)}.`); if (W.ending === 1) { W.ending = 0; W.finds.length = Math.min(W.finds.length, 8); } }
let away = null;
function ready() { $('load').hidden = $('loadText').hidden = true; $('begin').hidden = false; $('begin').textContent = W ? (W.touches || W.year > 3 ? `Return to ${W.name}` : 'Touch their world') : 'Make a world'; if (shelf.length > 1) $('other').hidden = false; }
$('begin').onclick = async () => { audio.start(); if (!W) return swap(() => create()); enter(); if (away) { const r = away; away = null; gone(r); } };
$('other').onclick = () => { enter(); worlds(); };

async function boot() {
  try {
    progress(.05, 'Rounding the world'); await breath(); G = T.makeGeo(5); T.shade.U.uTex.value = await T.shade.textures(256, k => progress(.06 + k * .05, 'Grinding the rock and the sand')); progress(.12, 'Opening the sky'); await breath();
    try { P = T.makePlanet(cv, G); } catch (e) { console.error(e); $('load').hidden = true; $('introText').textContent = 'This device would not draw in 3D, so the world cannot be shown. Close other tabs, or turn off Low Power Mode, and try again.'; $('loadText').textContent = ''; $('begin').hidden = false; $('begin').textContent = 'Try again'; $('begin').onclick = () => location.reload(); return; }
    cv.addEventListener('webglcontextlost', e => { e.preventDefault(); save(); toast('The picture was lost for a moment. The world is safe.'); }); cv.addEventListener('webglcontextrestored', () => { P.restore(); if (W) P.setWorld(W); });
    { const q = store.pref('picture'); if (q === 3 || q === 0) P.quality = q; const d = store.pref('day'); if (d && isFinite(d.h) && ['turn', 'still', 'clock'].includes(d.mode)) day = d; wasNight = isNight(day.h); } resize(); audio.on = !store.pref('mute'); await store.open(); try { shelf = await store.list(); } catch { shelf = []; }
    const id = store.pref('last'), m = shelf.find(x => x.id === id) || shelf[0];
    requestAnimationFrame(loop);
    if (m) { try { await openWorld(m.id); $('introText').textContent = `${W.name}, year ${Math.floor(W.year)}.`; away = await catchUp(Date.now() - m.updated); } catch (e) { fail('Your last world could not be opened. The others are safe.', e); busy = false; await create(); } }
    else await create();
    if (!store.durable) toast('This browser will not keep data. Make a backup file before you leave.', null, null, 7000);
    shelf = await store.list().catch(() => []); ready();
  } catch (e) { console.error(e); $('loadText').textContent = 'The world did not wake. Reload the page to try again.'; $('begin').hidden = false; $('begin').textContent = 'Reload'; $('begin').onclick = () => location.reload(); }
}
T.debug = { ask, setHour: h => { day = { mode: 'still', h }; stillT = 0; P.hour = h; }, shadow: () => { shadowIn = .1; }, get W() { return W; }, get P() { return P; }, get G() { return G; }, village, book, setSpeed: s => speed = s };
boot();
if ('serviceWorker' in navigator && self === top && location.protocol === 'https:' && !globalThis.claude) navigator.serviceWorker.register('sw.js').catch(() => {});
}
