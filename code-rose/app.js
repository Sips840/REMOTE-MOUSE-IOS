// ---------- Page state ----------
const DATA = JSON.parse($('data').textContent || '{}'), PAGE = 'SHARE_URL', WEB = !PAGE.startsWith('https://claude.ai'); // WEB: hosted as a plain page, where the note travels inside the link
let sealed = DATA.sealed || {}, now = { to: '', note: '', from: '', tint: 'pink', set: 'code', words: '' };
const wideScreen = matchMedia('(min-width:820px)');
const slug = s => (s || '').normalize('NFKD').replace(/[^\w]+/g, '-').replace(/^-|-$/g, '').toLowerCase();
const wait = ms => new Promise(r => setTimeout(r, ms));
const tidy = d => ({ to: String(d.to || '').slice(0, 60), note: String(d.note || '').slice(0, 3000), from: String(d.from || '').slice(0, 60), tint: Object.hasOwn(TINTS, d.tint) ? d.tint : 'pink', set: ['note', 'code', 'own'].includes(d.set) ? d.set : 'note', words: String(d.words || '').slice(0, 300) });
const petalText = d => d.set === 'own' ? d.words : d.set === 'note' ? [d.to, d.note, d.from].filter(Boolean).join(' ') : '';

let toastT; function toast(msg, act, fn) { const t = $('toast'), [s, b] = t.children; s.textContent = msg; b.hidden = !act; b.textContent = act || ''; b.onclick = () => { t.classList.remove('on'); fn(); }; t.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('on'), act ? 8000 : 3200); }

// ---------- Locking a note so only its link can open it ----------
const ABC = 'abcdefghjkmnpqrstuvwxyz23456789', enc = new TextEncoder();
const newCode = () => { let s = ''; while (s.length < 16) for (const b of crypto.getRandomValues(new Uint8Array(24))) if (b < 248 && s.length < 16) s += ABC[b % 31]; return s; };
const sha = async s => new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)));
const idOf = async code => [...(await sha('id:' + code)).slice(0, 8)].map(b => b.toString(16).padStart(2, '0')).join('');
const keyOf = async code => crypto.subtle.importKey('raw', await sha('key:' + code), 'AES-GCM', false, ['encrypt', 'decrypt']);
const b64 = u => btoa(Array.from(u, b => String.fromCharCode(b)).join('')), un64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
async function lock(d) { const iv = crypto.getRandomValues(new Uint8Array(12)); return { iv: b64(iv), box: b64(new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyOf(d.code), enc.encode(JSON.stringify(tidy(d)))))), at: Date.now() }; }
async function unlock(code) { const e = sealed[await idOf(code)]; if (!e) return null; return tidy(JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: un64(e.iv) }, await keyOf(code), un64(e.box))))); }
const linkOf = d => WEB ? d.url : PAGE + '#rose-' + d.code;

// ---------- On a plain web page: the note itself, packed into the link ----------
// Long notes are squeezed; short ones stay plain so older phones can open them. The last z shows the link was not cut, and + and / become characters chat apps leave alone.
const through = async (u, s) => new Uint8Array(await new Response(new Blob([u]).stream().pipeThrough(s)).arrayBuffer());
async function pack(d) { const t = tidy(d); let u = enc.encode(JSON.stringify([t.to, t.note, t.from, t.tint, t.set, t.set === 'own' ? t.words : ''])), z = 0; if (u.length > 700 && globalThis.CompressionStream) { u = await through(u, new CompressionStream('deflate-raw')); z = 1; } return `${PAGE}#note-${z}${b64(u).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '.')}z`; }
async function unpack(hash) { const m = /^#?note-([01])([\w.-]+)z$/.exec(hash); if (!m) return null; let u = un64(m[2].replace(/-/g, '+').replace(/\./g, '/')); if (m[1] === '1') u = await through(u, new DecompressionStream('deflate-raw')); const [to, note, from, tint, set, words] = JSON.parse(new TextDecoder().decode(u)); return tidy({ to, note, from, tint, set, words }); }

// ---------- The pane: code while it grows, then the note ----------
const lines = [], LH = 23;
{ let part = -1, n = 0; const hi = l => l.replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]).replace(/("""[^"]*"""|"[^"]*")|\b(def|for|in|if|yield|continue|return)\b|\b(\w+)(?=\()|\b(\d+(?:\.\d+)?)\b/g, (m, s, k, f, d) => `<span class="${s ? 's' : k ? 'k' : f ? 'f' : 'n'}">${m}</span>`);
  $('code').innerHTML = CODE.map(l => { if (l[0] === '#') { part++; const [file, state] = l.slice(2).split('|'); lines.head = { ...lines.head, [part]: { file, state, first: lines.length } }; if (!lines.length) return ''; lines.push(part); return '<div><i></i></div>'; } lines.push(part); return `<div><i>${++n}</i>${hi(l)}</div>`; }).join(''); }
let onLine = -1, onPart = -1, noteAt = Infinity, noteOn = false, typed = -1, glyphs = 0;
function pane(t) {
  let p = 0; while (p < PARTS.length - 2 && t >= PARTS[p + 1]) p++;
  const first = lines.head[p].first, end = lines.head[p + 1]?.first ?? lines.length, ln = Math.min(lines.length - 1, first + Math.floor((end - first) * Math.min(1, (t - PARTS[p]) / (PARTS[p + 1] - PARTS[p]))));
  if (ln !== onLine) { const k = $('code').children; if (ln < onLine) for (const d of k) d.className = ''; for (let i = Math.max(0, onLine); i < ln; i++) k[i].className = 'was'; k[ln].className = 'now'; onLine = ln; $('code').style.transform = `translateY(${Math.round($('pBody').clientHeight * .5 - ln * LH - LH / 2)}px)`; }
  const has = !!(now.note || now.to || now.from);
  if (has && t >= noteAt && !noteOn) showNote();
  if (!noteOn && p !== onPart) { onPart = p; $('pFile').textContent = lines.head[p].file; $('pState').textContent = lines.head[p].state; }
  const done = Math.min(1, t / END), w = wideScreen.matches ? 20 : 12, k = Math.round(done * w), bar = `[${'#'.repeat(k)}${'-'.repeat(w - k)}]`;
  if ($('pBar').textContent !== bar) $('pBar').textContent = bar;
  const g = Math.floor((rose?.count() ?? 0) * Math.min(1, (t / 7.4) ** 2)); if (g !== glyphs) { glyphs = g; $('pCount').textContent = g.toLocaleString('en-US') + ' letters'; }
  if (noteOn && typed >= 0) type(t);
}
const cut = (el, s, n, tip) => { el.textContent = ''; el.append(s.slice(0, n)); if (tip) el.append(document.createElement('b')); if (n < s.length) { const e = document.createElement('em'); e.textContent = s.slice(n); el.append(e); } };
let typeFrom = 0, typeSpeed = 30;
function type(t, all) {
  const T3 = [now.to ? `For ${now.to}` : '', now.note, now.from ? `- ${now.from}` : ''], total = T3.join('').length, n = all ? total : Math.min(total, Math.max(0, Math.floor((t - typeFrom) * typeSpeed)));
  if (n === typed) return; let left = n;['nTo', 'nBody', 'nFrom'].forEach((id, i) => { const c = Math.min(left, T3[i].length); cut($(id), T3[i], c, n < total && left >= 0 && left <= T3[i].length && (left > 0 || i === 0) && c === left); left -= c; $(id).hidden = !T3[i]; });
  const box = $('note'), tip = box.querySelector('b'); if (tip) { const y = tip.getBoundingClientRect().bottom - box.getBoundingClientRect().bottom; if (y > -28) box.scrollTop += y + 60; }
  typed = n >= total ? -1 : n; if (n >= total) $('pState').textContent = 'delivered';
}
function showNote(all) {
  noteOn = true; typed = -2; typeFrom = rose ? rose.time() : 0; typeSpeed = Math.max(26, (now.note.length + 40) / 14);
  $('code').hidden = true; $('note').hidden = false; $('note').scrollTop = 0; $('pane').classList.add('told'); $('pFile').textContent = `${slug(now.to) ? 'for-' + slug(now.to) : 'note'}.txt`; $('pState').textContent = 'writing'; typed = 0; if (all || rose?.still || !rose) type(0, true); seat();
}
function hideNote() { noteOn = false; typed = -1; onPart = onLine = -1; for (const d of $('code').children) d.className = ''; $('code').hidden = false; $('note').hidden = true; $('pane').classList.remove('told'); }

// ---------- Playing a rose ----------
function seat() {
  if (!rose) return; const desk = $('desk').classList.contains('on'), W = innerWidth, H = innerHeight;
  if (wideScreen.matches) { const side = Math.min(640, W * .44), w = 1 - side / W; rose.seat([w / 2, .5, w, .94]); }
  else { const top = 60 / H, bottom = desk ? .62 : $('pane').classList.contains('told') ? .5 : .34; rose.seat([.5, (top * .4 + 1 - bottom) / 2, 1, 1 - bottom - top * .4]); }
}
function play(d, from = 0, atOnce) {
  now = tidy(d); hideNote(); noteAt = NOTE_AT; rose?.look(now.tint, petalText(now)); rose?.play(from); if (atOnce && (now.note || now.to)) showNote(true); if (!rose) { if (now.note || now.to) showNote(true); else pane(END); } seat();
}
const hint = m => { $('hint').hidden = !m; $('hint').textContent = m || ''; };

// ---------- Soft music, made here note by note ----------
let ac, tune, bus; const NOTES = [[220, 330, 440, 554, 659], [185, 277, 370, 554, 659], [147, 294, 440, 554, 740], [165, 330, 415, 494, 659]];
function music(on) {
  $('sound').setAttribute('aria-pressed', on); $('sound').setAttribute('aria-label', on ? 'Stop music' : 'Play music');
  $('sound').innerHTML = `<svg class="i" viewBox="0 0 24 24"><path d="M4 10v4h4l5 4V6l-5 4z"/>${on ? '<path d="M16 9a4 4 0 0 1 0 6M18.500 6.500a8 8 0 0 1 0 11"/>' : '<path d="M17 10l4 4M21 10l-4 4"/>'}</svg>`;
  clearInterval(tune); if (!on) { bus?.gain.linearRampToValueAtTime(0, ac.currentTime + .4); return; }
  ac ||= new AudioContext(); ac.resume(); bus = ac.createGain(); bus.gain.value = .5; const echo = ac.createDelay(1), fb = ac.createGain(); echo.delayTime.value = .42; fb.gain.value = .38; bus.connect(ac.destination); bus.connect(echo); echo.connect(fb); fb.connect(echo); fb.connect(ac.destination);
  const ping = (f, at, v, d) => { const o = ac.createOscillator(), g = ac.createGain(); o.type = 'triangle'; o.frequency.value = f; g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(v, at + .03); g.gain.exponentialRampToValueAtTime(.0006, at + d); o.connect(g); g.connect(bus); o.start(at); o.stop(at + d + .1); };
  let i = 0, at = ac.currentTime + .1; const run = () => { while (at < ac.currentTime + 1.2) { const c = NOTES[Math.floor(i / 8) % 4], k = [0, 2, 3, 4, 3, 2, 1, 2][i % 8]; if (i % 8 === 0) ping(c[0] / 2, at, .16, 3.6); ping(c[k], at, .09 + .03 * Math.random(), 2.2); at += .44; i++; } }; run(); tune = setInterval(run, 400);
}

// ---------- Keeping what you write: this device at once, your account when it can ----------
const KEY = 'code-rose-v1'; let box = {}, coll = null, ready = false, trouble = false, deviceOk = true;
try { box = JSON.parse(localStorage.getItem(KEY)) || {}; } catch { }
const keep = () => { try { localStorage.setItem(KEY, JSON.stringify(box)); deviceOk = true; } catch { deviceOk = false; } };
const busy = {}, again = {};
async function push(id) {
  if (!coll) return; if (busy[id]) { again[id] = true; return; } busy[id] = true;
  try { const d = box[id]; if (d?.wait) { const { wait: _, ...body } = d; if (d.gone) { await coll.doc(id).delete(); if (box[id]?.gone) delete box[id]; } else { await coll.doc(id).set(body); if (box[id]?.at === d.at) box[id].wait = false; } keep(); trouble = false; } }
  catch (e) { trouble = true; if (e?.code === 'unavailable' && !again['r' + id]) { again['r' + id] = true; setTimeout(() => { again['r' + id] = false; push(id); }, 4000 + Math.random() * 2000); } }
  busy[id] = false; if (again[id]) { again[id] = false; push(id); } status();
}
function status() { const d = box[cur]; $('saved').textContent = !d ? 'Saves as you type' : !d.wait && coll ? 'Saved to your account' : coll && !trouble ? 'Saving' : deviceOk ? 'Saved on this device' : 'Could not save here. Copy your note before you leave.'; }
const all = () => Object.entries(box).filter(([, d]) => !d.gone).sort((a, b) => b[1].at - a[1].at);
const sentAt = id => WEB ? box[id]?.sent : sealed[id]?.at, live = id => !!sentAt(id), stale = (id, d) => live(id) && d.at > sentAt(id);

// ---------- The writing desk ----------
let cur = null, saveT, shown = 'vList';
const F = { fTo: 'to', fNote: 'note', fFrom: 'from', fSet: 'set', fWords: 'words' };
$('tints').innerHTML = Object.entries(TINTS).map(([k, [n, , a, b]]) => `<label><input type="radio" name="tint" id="tint-${k}" value="${k}"><span style="--a:${a};--b:${b}">${n}</span></label>`).join('');
const day = t => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const nameOf = d => d.to || d.note.trim().split('\n')[0].slice(0, 40) || 'Untitled';
function desk(v, title) { shown = v; for (const x of ['vList', 'vEdit', 'vSent']) $(x).hidden = x !== v; $('back').hidden = v === 'vList'; $('dTitle').textContent = title; $('desk').classList.add('on'); $('write').hidden = true; hint(''); stash(); seat(); if (v === 'vList') list(); }
function shut() { $('desk').classList.remove('on'); stash(); seat(); if (owner) $('write').hidden = !!(now.note || now.to); $('flower').focus({ preventScroll: true }); }
const stash = () => { try { sessionStorage.setItem(KEY, JSON.stringify({ v: $('desk').classList.contains('on') ? shown : '', cur })); } catch { } };
function list() {
  const q = $('find').value.trim().toLowerCase(), a = all(), hit = a.filter(([, d]) => !q || [d.to, d.note, d.from, d.words, day(d.at)].join(' ').toLowerCase().includes(q));
  $('lState').textContent = !a.length ? (ready ? 'Nothing here yet. Start a new rose and it is kept here.' : 'Loading your roses') : !hit.length ? 'Nothing matches that search.' : ''; $('csv').disabled = !a.length;
  $('list').textContent = ''; for (const [id, d] of hit) {
    const li = document.createElement('li'), o = document.createElement('button'), n = document.createElement('b'), s = document.createElement('small'), x = document.createElement('button');
    o.className = 'open'; n.textContent = nameOf(d); s.textContent = `${stale(id, d) ? 'Edited since you made the link' : live(id) ? 'Link ready' : 'Draft'}, ${day(d.at)}`; o.append(n, s); o.onclick = () => live(id) && !stale(id, d) ? sent(id) : edit(id);
    x.className = 'sq quiet'; x.setAttribute('aria-label', `Delete ${nameOf(d)}`); x.innerHTML = '<svg class="i" viewBox="0 0 24 24"><path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/></svg>';
    x.onclick = () => { if (!WEB && live(id) && !x.dataset.sure) { x.dataset.sure = 1; x.className = ''; x.textContent = 'Delete, and close the link'; setTimeout(() => { if (x.isConnected) list(); }, 5000); return; } remove(id, x); };
    li.append(o, x); $('list').append(li);
  }
}
async function remove(id, btn) {
  const old = { ...box[id] }, bring = () => { box[id] = WEB ? old : { ...old, at: Date.now(), wait: true, gone: false }; keep(); push(id); list(); toast(WEB ? 'Your rose is back' : 'Your rose is back. Get the link again to reopen it.'); };
  if (WEB) { delete box[id]; keep(); list(); toast(old.sent ? 'Deleted here. A link you already sent still opens.' : `Deleted ${nameOf(old)}`, 'Undo', bring); return; }
  if (live(id)) { btn.disabled = true; btn.className = 'wait'; btn.textContent = 'Closing the link'; const next = { ...sealed }; delete next[id]; try { sessionStorage.setItem(KEY + '-back', JSON.stringify({ id, old })); } catch { } box[id] = { ...old, gone: true, wait: true, at: Date.now() }; keep(); push(id); if (!await publish(next)) { box[id] = { ...old, wait: true }; keep(); push(id); try { sessionStorage.removeItem(KEY + '-back'); } catch { } list(); return; } list(); toast('Deleted. The link no longer opens the note.', 'Undo', bring); return; }
  box[id] = { ...old, gone: true, wait: true, at: Date.now() }; keep(); push(id); list(); toast(`Deleted ${nameOf(old)}`, 'Undo', bring);
}
async function edit(id) {
  if (!id) { const code = newCode(); id = await idOf(code); cur = id; draft = { code, to: '', note: '', from: all()[0]?.[1].from || '', tint: 'pink', set: 'note', words: '', made: Date.now() }; } else { cur = id; draft = { ...box[id] }; }
  for (const [f, k] of Object.entries(F)) $(f).value = draft[k]; ($('tint-' + draft.tint) || $('tint-pink')).checked = true; $('ownBox').hidden = draft.set !== 'own'; $('err').hidden = true; count(); desk('vEdit', live(id) ? 'Edit the note' : 'Write a note'); status(); $('seal').textContent = live(id) ? WEB ? 'Get the new link' : 'Update the link' : 'Get the link'; play(draft, END + 1); hideNote(); noteAt = Infinity;
  if (wideScreen.matches) $('fTo').focus();
}
let draft = null; const count = () => { $('count').textContent = `${$('fNote').value.length} of 3000`; };
function save() { clearTimeout(saveT); saveT = 0; if (!draft || !cur) return; const v = JSON.stringify(tidy(draft)); if (box[cur] && JSON.stringify(tidy(box[cur])) === v) return; if (!box[cur] && !draft.note.trim() && !draft.to.trim()) return; box[cur] = { ...draft, at: Date.now(), wait: true }; keep(); push(cur); status(); }
$('vEdit').addEventListener('input', e => {
  const k = F[e.target.id]; if (k) draft[k] = e.target.value; else if (e.target.name === 'tint') draft.tint = e.target.value; $('ownBox').hidden = draft.set !== 'own'; count(); $('err').hidden = true; $('saved').textContent = 'Saving'; clearTimeout(saveT); saveT = setTimeout(() => { save(); status(); now = tidy(draft); rose?.look(now.tint, petalText(now)); }, 500);
});
for (const ev of ['pagehide', 'visibilitychange']) addEventListener(ev, () => { if (saveT) save(); }, true);
const fail = m => { $('err').textContent = m; $('err').hidden = false; $('err').scrollIntoView({ block: 'nearest' }); };

// The page saves itself with the locked note inside, so the person who opens it needs no account.
const SRC = { head: [...document.querySelectorAll('[data-k]')].map(e => e.outerHTML).join('\n'), css: $('css').textContent, ui: HTML0, app: $('app').textContent };
const page = data => `<!doctype html>\n<html lang="en"><head><meta charset="utf-8">\n<title>A rose for you</title>\n${SRC.head}\n<style id="css">${SRC.css}</style>\n</head><body>\n<div id="ui">${SRC.ui}</div>\n<script type="application/json" id="data">${JSON.stringify(data).replace(/</g, '\\u003c')}</` + `script>\n<script id="app">${SRC.app}</` + `script>\n</body></html>\n`;
async function publish(next) {
  const a = await Promise.race([use('artifact'), wait(9000)]); if (!a) { toast('Links can only be made on claude.ai. Open this page there and try again.'); return false; }
  try { await a.publish(page({ sealed: next })); sealed = next; return true; }
  catch (e) { const m = { conflict: 'This page changed somewhere else. It is reloading; your note is safe, so try again.', not_writer: 'Only the owner of this page can make links.', not_granted: 'Only the owner of this page can make links.', rate_limited: 'That was a lot of saves. Wait a minute and try again.', too_large: 'This page is full. Delete an old rose and try again.' }[e?.code] || 'The link could not be saved. Check your connection and try again.'; toast(m); return false; }
}
$('seal').onclick = async () => {
  save(); if (!draft.note.trim()) { fail('Write a note first, even one line.'); $('fNote').focus(); return; } if (draft.set === 'own' && !draft.words.trim()) { fail('Add the words you want in the petals, or pick another option.'); $('fWords').focus(); return; }
  const b = $('seal'), was = b.textContent, id = cur; b.disabled = true; b.classList.add('wait'); b.textContent = 'Making the link'; let e; try { e = WEB ? await pack(box[id]) : await lock(box[id]); } catch { fail('This browser cannot lock notes. Try Safari or Chrome.'); }
  if (e && WEB) { box[id] = { ...box[id], url: e, sent: Date.now() }; keep(); sent(id); toast('Your link is ready'); }
  else if (e) { shown = 'vSent'; stash(); if (await publish({ ...sealed, [id]: e })) { sent(id); toast('Your link is ready'); } else { shown = 'vEdit'; stash(); } }
  b.disabled = false; b.classList.remove('wait'); b.textContent = was;
};
$('watch').onclick = () => { save(); peek = 'vEdit'; $('desk').classList.remove('on'); play(draft); $('mine').lastElementChild.textContent = 'Back to writing'; };
let peek = null;

// ---------- Sending ----------
let share = null, shareS = null;
function access() { if (WEB) { $('access').className = 'ok'; $('share').hidden = !navigator.share; $('aText').textContent = $('url').value.length > 1800 ? 'This is a long note, so the link is long too. Send it to yourself first to check that your chat app keeps it whole, or send the offline page below.' : 'Anyone with the link can open it, with no account.'; return; }
  const s = shareS?.access, ok = s === 'public', el = $('access'); el.className = ok ? 'ok' : ''; $('share').hidden = !shareS || shareS.action !== 'share'; $('share').textContent = shareS?.label || 'Share';
  $('aText').textContent = ok ? 'Anyone with the link can open it, with no account.' : s === 'org' ? 'Right now only people in your organization can open it. For anyone else, press Share and allow anyone with the link.' : s ? 'Right now only you, or people you invited, can open it. Press Share and allow anyone with the link before you send it. You only do this once.' : 'Before you send the first one, use Share on this page and allow anyone with the link. You only do this once.'; }
function sent(id) { cur = id; draft = { ...box[id] }; desk('vSent', `For ${nameOf(draft)}`.slice(0, 60)); const u = linkOf(draft); $('url').value = u; $('wa').href = 'https://wa.me/?text=' + encodeURIComponent(`${draft.to ? draft.to + ', this' : 'This'} is for you: ${u}`); access(); play(draft, END + 1); hideNote(); noteAt = Infinity; }
$('copy').onclick = async () => { try { await navigator.clipboard.writeText($('url').value); toast('Link copied'); } catch { $('url').focus(); $('url').select(); toast('Press and hold the link to copy it'); } };
$('url').onfocus = () => $('url').select();
$('edit').onclick = () => edit(cur);
$('see').onclick = () => { peek = 'vSent'; $('desk').classList.remove('on'); play(draft); $('mine').lastElementChild.textContent = 'Back'; };

// ---------- Copies to keep ----------
const stampName = (d, x) => { const t = new Date(), z = n => String(n).padStart(2, '0'); return `rose-for-${slug(d.to) || 'you'}-${t.getFullYear()}${z(t.getMonth() + 1)}${z(t.getDate())}.${x}`; };
async function card(d) {
  if (!rose) throw Error('no picture'); await document.fonts?.ready; rose.look(d.tint, petalText(d)); const W = 1200, pic = rose.picture(1200, 1300), c = document.createElement('canvas'), x = c.getContext('2d'), M = 100, f = '"JetBrains Mono",ui-monospace,Menlo,monospace', out = []; let fs = d.note.length > 1200 ? 24 : 32; x.font = `400 ${fs}px ${f}`;
  for (const p of d.note.split('\n')) { let l = ''; for (let w of p.split(' ')) { while (x.measureText(w).width > W - 2 * M) { let n = w.length; while (x.measureText(w.slice(0, n)).width > W - 2 * M) n--; if (l) out.push(l); l = ''; out.push(w.slice(0, n)); w = w.slice(n); } const t = l ? l + ' ' + w : w; if (x.measureText(t).width > W - 2 * M) { out.push(l); l = w; } else l = t; } out.push(l); }
  c.width = W; c.height = Math.ceil(1300 + 130 + out.length * fs * 1.6 + (d.from ? 90 : 0) + 90); x.fillStyle = '#000003'; x.fillRect(0, 0, W, c.height); x.drawImage(pic, 0, 0); let y = 1390; x.fillStyle = '#ff9ccb'; x.font = `700 56px ${f}`; x.fillText(d.to ? `For ${d.to}` : 'For you', M, y, W - 2 * M); y += 40; x.font = `400 ${fs}px ${f}`; x.fillStyle = '#eef4f2'; for (const l of out) { y += fs * 1.6; x.fillText(l, M, y); } if (d.from) { x.fillStyle = '#5fe0a0'; x.fillText(`- ${d.from}`, M, y + 80, W - 2 * M); } return c;
}
const blobOf = (c, t, q) => new Promise((r, j) => c.toBlob(b => b ? r(b) : j(Error('no picture')), t, q));
async function pdf(d) { const c = await card(d), j = new Uint8Array(await (await blobOf(c, 'image/jpeg', .92)).arrayBuffer()), w = 595, h = (595 * c.height / c.width).toFixed(1), draw = `q ${w} 0 0 ${h} 0 0 cm /I Do Q`, parts = [], at = []; let n = 0; const add = p => { const u = typeof p === 'string' ? enc.encode(p) : p; parts.push(u); n += u.length; }; add('%PDF-1.4\n');
  [['<</Type/Catalog/Pages 2 0 R>>'], ['<</Type/Pages/Kids[3 0 R]/Count 1>>'], [`<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${w} ${h}]/Resources<</XObject<</I 5 0 R>>>>/Contents 4 0 R>>`], [`<</Length ${draw.length}>>\nstream\n${draw}\nendstream`], [`<</Type/XObject/Subtype/Image/Width ${c.width}/Height ${c.height}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${j.length}>>\nstream\n`, j, '\nendstream']].forEach((o, i) => { at.push(n); add(`${i + 1} 0 obj\n`); o.forEach(add); add('\nendobj\n'); });
  const x = n; add(`xref\n0 6\n0000000000 65535 f \n${at.map(a => String(a).padStart(10, '0') + ' 00000 n \n').join('')}trailer\n<</Size 6/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`); return new Blob(parts, { type: 'application/pdf' }); }
const text = d => `${d.to ? `For ${d.to}\n\n` : ''}${d.note}${d.from ? `\n\n- ${d.from}` : ''}\n`;
async function give(filename, data) { if (WEB) { const a = document.createElement('a'), u = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type: { html: 'text/html', csv: 'text/csv', txt: 'text/plain' }[filename.split('.').pop()] })); a.href = u; a.download = filename; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000); toast(`Saved ${filename}`); return; }
  const s = await Promise.race([use('downloads'), wait(6000)]); if (!s) throw Error('Saving files is not available in this view.'); await s.save({ filename, data }); toast(`Saved ${filename}`); }
const giveSafe = async (b, name, fn) => { const was = b.textContent; b.disabled = true; b.classList.add('wait'); try { await give(name, await fn()); } catch (e) { if (e?.code !== 'declined') toast(e?.code === 'rate_limited' ? 'Finish the save that is already open first.' : 'The file could not be saved here. Try again, or open this page in a browser.'); } b.textContent = was; b.disabled = false; b.classList.remove('wait'); };
for (const b of document.querySelectorAll('[data-x]')) b.onclick = () => { const d = tidy(draft), x = b.dataset.x; giveSafe(b, stampName(d, x), async () => x === 'png' ? blobOf(await card(d), 'image/png') : x === 'pdf' ? pdf(d) : x === 'html' ? page({ sealed: {}, gift: d }) : text(d)); };
$('csv').onclick = () => giveSafe($('csv'), stampName({ to: 'everyone' }, 'csv'), () => { const q = s => { s = String(s ?? ''); if (/^[=+\-@\t]/.test(s)) s = "'" + s; return `"${s.replace(/"/g, '""')}"`; }; return '\ufeff' + [['For', 'Note', 'Signed', 'Colour', 'Last change', 'Status', 'Link'], ...all().map(([id, d]) => [d.to, d.note, d.from, d.tint, new Date(d.at).toISOString(), stale(id, d) ? 'Edited since link' : live(id) ? 'Link ready' : 'Draft', live(id) ? linkOf(d) : ''])].map(r => r.map(q).join(',')).join('\r\n'); });

// ---------- Buttons ----------
let owner = false;
$('write').onclick = () => all().length ? desk('vList', 'My roses') : edit();
$('mine').onclick = () => { $('mine').lastElementChild.textContent = 'My roses'; if (peek) { const v = peek; peek = null; v === 'vSent' ? sent(cur) : edit(cur); return; } desk('vList', 'My roses'); };
$('back').onclick = () => { save(); desk('vList', 'My roses'); }; $('shut').onclick = () => { save(); shut(); };
$('fresh').onclick = () => edit(); $('find').oninput = list; $('replay').onclick = () => play(now);
$('sound').onclick = () => { try { music($('sound').getAttribute('aria-pressed') !== 'true'); } catch { toast('Music is not available here'); } };
addEventListener('keydown', e => { if (e.key === 'Escape' && $('desk').classList.contains('on')) { save(); shut(); } });
addEventListener('resize', () => { onLine = -1; seat(); });
$('note').addEventListener('click', () => { if (typed >= 0) type(0, true); });
if (rose) { rose.onTime = pane; rose.onTap = () => { if (typed >= 0) type(0, true); }; }

// ---------- Opening ----------
async function route(atOnce) {
  const m = /^#?rose-([a-z2-9]{16})$/.exec(location.hash); hint('');
  if (DATA.gift) return play(DATA.gift);
  if (WEB && /^#(note|rose)-/.test(location.hash)) { let d = null; try { d = await unpack(location.hash); } catch { } $('write').hidden = true; if (d) return play(d); play({ set: 'code' }); return hint('This link did not arrive whole. Ask whoever sent it to copy the full link and send it again.'); }
  if (WEB && owner && !$('desk').classList.contains('on')) $('write').hidden = false;
  if (m) { let d = null; try { d = await unlock(m[1]); } catch { } if (d) { $('write').hidden = true; return play(d); } play({ set: 'code' }); return hint('This note is no longer here. Ask whoever sent it for a new link.'); }
  play({ set: 'code' }, atOnce ? END + 1 : 0);
  if (!owner && Object.keys(sealed).length) setTimeout(() => { if (!owner && !location.hash) hint('Were you sent a note? Open the full link you were given.'); }, 9000);
}
addEventListener('hashchange', () => { if (!$('desk').classList.contains('on')) route(); });
music(false); let past = {}; try { past = JSON.parse(sessionStorage.getItem(KEY)) || {}; } catch { }
route(!!past.v); rose?.start(); document.fonts?.load('700 40px "JetBrains Mono"').then(() => { rose?.again(); rose?.look(now.tint, petalText(now)); }).catch(() => { });

(async () => {
  if (DATA.gift) return;
  if (WEB) {
    const visit = /^#(note|rose)-/.test(location.hash); owner = ready = true; $('mine').hidden = visit && !all().length; $('write').hidden = visit;
    $('about').textContent = 'The note travels inside the link, so anyone who has the link can read it. A link you have sent cannot be changed or taken back; if you edit the note, send the new link.';
    $('share').textContent = 'Send with another app'; $('share').onclick = () => navigator.share({ title: 'A rose for you', url: $('url').value }).catch(e => { if (e.name !== 'AbortError') toast('Could not open the share menu. Copy the link instead.'); });
    navigator.storage?.persist?.().catch(() => { });
    if (!visit) { if (past.v === 'vList') desk('vList', 'My roses'); else if (past.v && box[past.cur]) past.v === 'vSent' && live(past.cur) ? sent(past.cur) : edit(past.cur); }
    return;
  }
  const user = await use('user'); if (!(await user?.canEdit())) return;
  owner = true; hint(''); $('mine').hidden = false; const mine = /^#?rose-/.test(location.hash); $('write').hidden = mine;
  if (past.v === 'vList') desk('vList', 'My roses'); else if (past.v && box[past.cur]) past.v === 'vSent' && live(past.cur) ? (sent(past.cur), toast('Your link is ready')) : edit(past.cur);
  try { const b = JSON.parse(sessionStorage.getItem(KEY + '-back')); sessionStorage.removeItem(KEY + '-back'); if (b && !live(b.id)) toast('Deleted. The link no longer opens the note.', 'Undo', () => { box[b.id] = { ...b.old, at: Date.now(), wait: true }; keep(); push(b.id); list(); toast('Your rose is back. Get the link again to reopen it.'); }); } catch { }
  use('ui').then(async ui => { if (ui) share = await ui.share({ at: $('share'), change(s) { shareS = s; access(); } }); }).catch(() => { }); $('share').onclick = () => share?.set({ open: !shareS?.open });
  const slowT = setTimeout(() => { if (!ready) { ready = true; if (shown === 'vList') list(); } }, 10000), done = () => { clearTimeout(slowT); ready = true; if (shown === 'vList') list(); status(); };
  const [db, id] = await Promise.all([use('db'), user.id()]); if (!db || !id) return done();
  coll = db.collection('data/users/' + id);
  coll.onSnapshot(s => { const got = new Set(); for (const x of s.docs) { got.add(x.id); const d = x.data(), mineD = box[x.id]; if (typeof d?.code === 'string' && (!mineD || (!mineD.wait && d.at >= mineD.at) || (!mineD.gone && d.at > mineD.at))) box[x.id] = { ...tidy(d), code: d.code, at: +d.at || 0, made: +d.made || 0, wait: false }; }
    if (!s.metadata.fromCache) { for (const k in box) if (!got.has(k) && !box[k].wait) delete box[k]; keep(); done(); for (const k in box) if (box[k].wait) push(k); } }, () => { coll = null; trouble = true; done(); });
})();
}
