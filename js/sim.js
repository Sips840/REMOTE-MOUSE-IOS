// The people. Pure simulation: no screen, no clock, no network. Everything here can run in Node.
{
const T = globalThis.T = globalThis.T || {};
const { cap } = T;
const S = T.S = {};
const AGES = S.AGES = ['Age of Fields', 'Age of Stone', 'Age of Bronze', 'Age of Sails', 'Age of Letters', 'Age of Glass', 'Age of Steam', 'Age of Lamps', 'Age of Ascent'];
S.COLOURS = ['#e8402a', '#1f7a8c', '#f2b705', '#7a3b8f', '#e8eef0', '#2f9e63', '#e77fa8', '#33415c'];
S.STEP = .25;
const clamp = (x, a = 0, b = 1) => x < a ? a : x > b ? b : x;

// What people happened to be doing when something came out of the sky. This is all religion needs.
const RITES = S.RITES = [
  ['burying a fisher', 'bury a fisher', 0], ['walking home backwards', 'walk home backwards', 0], ['burning the bread', 'burn the bread', .06],
  ['standing in the river', 'stand in the river', 0], ['shaving their heads', 'shave their heads', 0], ['quarrelling over a goat', 'quarrel over a goat', 0],
  ['humming one long note', 'hum one long note', 0], ['counting their teeth', 'count their teeth', 0], ['asleep, every one of them,', 'sleep, all at once, at noon', .03],
  ['painting the doors red', 'paint the doors red', 0], ['burying their spoons', 'bury their spoons', 0], ['marrying two cousins off', 'hold a wedding for two cousins', 0],
  ['throwing salt at the sea', 'throw salt at the sea', .02], ['hiding from a bee', 'hide from a bee', 0], ['wearing their coats inside out', 'wear their coats inside out', 0],
  ['laughing at an old man', 'laugh at an old man', 0], ['stacking stones for no reason', 'stack stones for no reason', 0], ['spilling the good milk', 'spill the good milk', .05],
  ['whispering to the bees', 'whisper to the bees', 0], ['lying face down in the barley', 'lie face down in the barley', .02], ['ringing a cracked bell', 'ring a cracked bell', 0],
  ['apologising to a tree', 'apologise to a tree', 0], ['dancing on one leg', 'dance on one leg', 0], ['arguing about the moon', 'argue about the moon', 0]];

const NEEDS = S.NEEDS = {
  rain: { ask: 'rain', why: 'The wells in {v} have gone to dust.', done: 'Rain fell on {v}.' },
  life: { ask: 'a harvest', why: 'The grain in {v} came up black.', done: 'Green broke through the fields of {v}.' },
  fire: { ask: 'warmth', why: 'Winter came to {v} and did not leave.', done: 'A fire came down beside {v} and the snow let go.' },
  land: { ask: 'higher ground', why: 'The sea is eating the shore at {v}.', done: 'The ground rose under {v} and the sea fell back.' }
};
const EPITHET = {
  rain: ['the Pourer', 'the One Who Weeps on Fields', 'the Drowner'], life: ['the Greening Hand', 'the Quickener', 'the Overgrower'],
  fire: ['the Lamp', 'the Bright Finger', 'the Burner'], land: ['the Raiser', 'the Potter', 'the Breaker of Floors'],
  sea: ['the Maker of Bays', 'the Hollower', 'the Swallower'], mark: ['the Writer', 'the One Who Signs', 'the Scratcher'], silence: ['the Patient', 'the Absent', 'the One Who Left']
};

const R = W => { W.rs = (W.rs + 0x6D2B79F5) >>> 0; let t = W.rs; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const you = r => RITES[r][1].replace(/\btheir\b/g, 'your');
const pick = (W, a) => a[Math.floor(R(W) * a.length)];
const fresh = (W, a) => { let i = Math.floor(R(W) * a.length); if ((W.told = W.told || []).includes(i)) i = (i + 3) % a.length; W.told.push(i); if (W.told.length > 3) W.told.shift(); return a[i]; };
const chance = (W, p) => R(W) < p;
const fill = (s, o) => s.replace(/\{(\w+)\}/g, (_, k) => o[k]);

/* ---------- making a world ---------- */
function noise3(seed) {
  const h = (x, y, z) => { let n = Math.imul(x, 374761393) + Math.imul(y, 668265263) + Math.imul(z, 2147483647) + seed; n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
  const s = t => t * t * (3 - 2 * t), l = (a, b, t) => a + (b - a) * t;
  return (x, y, z) => {
    const X = Math.floor(x), Y = Math.floor(y), Z = Math.floor(z), u = s(x - X), v = s(y - Y), w = s(z - Z);
    return l(l(l(h(X, Y, Z), h(X + 1, Y, Z), u), l(h(X, Y + 1, Z), h(X + 1, Y + 1, Z), u), v), l(l(h(X, Y, Z + 1), h(X + 1, Y, Z + 1), u), l(h(X, Y + 1, Z + 1), h(X + 1, Y + 1, Z + 1), u), v), w);
  };
}
S.baseWet = (W, i) => W.wet0[i];
S.temp = (G, i) => 1 - Math.pow(Math.abs(G.pos[i * 3 + 1]), 2.2);

S.create = function (G, seed, name) {
  const W = { v: 1, seed, rs: seed, name: '', year: 0, next: 1, peoples: [], villages: [], walkers: [], log: [], saints: [], finds: [], wars: [], glyph: null, handprint: null,
    acts: { rain: 0, life: 0, fire: 0, land: 0, sea: 0, mark: 0 }, hours: new Array(24).fill(0), sides: [0, 0], lastAct: 0, touches: 0, pauses: 0, undos: 0, prayersHeard: 0, prayersMissed: 0,
    toll: { fire: 0, sea: 0, saved: 0 }, away: 0, longestAway: 0, lastPrayer: -4, ending: 0 };
  const N = G.n;
  for (const k of ['h', 'wet', 'wet0', 'tree', 'scorch', 'etch']) W[k] = new Float32Array(N);
  const n = noise3(seed), m = noise3(seed ^ 0x5bd1e995);
  const fb = (f, x, y, z, s, o) => { let a = 0, w = 1, t = 0; for (let i = 0; i < o; i++) { a += f(x * s + 9, y * s + 9, z * s + 9) * w; t += w; w *= .5; s *= 2.03; } return a / t; };
  const hs = [];
  for (let i = 0; i < N; i++) {
    const [x, y, z] = [G.pos[i * 3], G.pos[i * 3 + 1], G.pos[i * 3 + 2]];
    const ridge = 1 - Math.abs(fb(m, x, y, z, 2.6, 3) * 2 - 1);
    W.h[i] = fb(n, x, y, z, 1.7, 5) + ridge * ridge * .13;
    W.wet0[i] = clamp(fb(m, z, x, y, 2.1, 4) * 2.4 - .62, .08, .95);
    hs.push(W.h[i]);
  }
  const sea = hs.sort((a, b) => a - b)[Math.floor(N * .56)];
  for (let i = 0; i < N; i++) {
    let h = (W.h[i] - sea) * 3.1; h = h > 0 ? Math.pow(h, 1.25) + .03 : h - .02;
    W.h[i] = clamp(h, -1, 1);
    W.wet[i] = W.wet0[i];
    W.tree[i] = W.h[i] > .02 && W.h[i] < .6 ? clamp((W.wet0[i] - .38) * 2) * S.temp(G, i) * (.5 + R(W) * .7) : 0;
  }
  S.attach(W, G);
  const homes = [];
  const cand = []; for (let i = 0; i < 900; i++) { const c = Math.floor(R(W) * N); if (W.h[c] > .03 && W.h[c] < .4) cand.push([S.landValue(W, c), c]); }
  cand.sort((a, b) => b[0] - a[0]);
  for (const [, c] of cand) if (homes.every(q => G.dot2(q, c) < .72)) { homes.push(c); if (homes.length === 3) break; }
  if (!homes.length) homes.push(cand.length ? cand[0][1] : 0);
  for (const c of homes) {
    const L = T.newLang(() => R(W)), p = addPeople(W, L);
    const v = addVillage(W, p, c, 34);
    note(W, 'birth', `${p.name} wake beside a fire at ${v.name}. They call their world ${W.name || (W.name = name || T.nameIn(L, () => R(W)))}. They have not noticed the sky yet.`, p, v);
  }
  return W;
};
S.attach = (W, G) => {
  Object.defineProperties(W, { G: { value: G, enumerable: false, configurable: true }, dirty: { value: new Set(), enumerable: false, configurable: true, writable: true }, fresh: { value: [], enumerable: false, configurable: true, writable: true }, offline: { value: false, enumerable: false, writable: true, configurable: true } });
  for (const v of W.villages) land(W, v);
  return W;
};

function addPeople(W, L, parent) {
  const used = W.peoples.filter(p => alive(W, p)).map(p => p.c);
  const free = S.COLOURS.map((_, i) => i).filter(i => !used.includes(i));
  const p = { id: W.next++, name: T.nameIn(L, () => R(W)), lang: L, c: free.length ? free[0] : Math.floor(R(W) * 8), god: cap(T.word(L, 'god')), aspects: { rain: 0, life: 0, fire: 0, land: 0, sea: 0, mark: 0, silence: 0 }, mood: 0, tech: 0,
    laws: [], rites: [], parent: parent ? parent.id : 0, born: W.year, seen: false, glyph: null };
  p.name = 'the ' + p.name + pick(W, ['', '', 'i', 'im', 'ae']);
  if (parent) { p.tech = parent.tech; p.mood = parent.mood; p.seen = parent.seen; p.aspects = { ...parent.aspects }; p.laws = parent.laws.map(l => ({ ...l, id: W.next++ })); p.rites = parent.rites.map(x => ({ ...x })); p.told = { ...parent.told }; p.glyph = parent.glyph; }
  W.peoples.push(p);
  return p;
}
function addVillage(W, p, cell, pop) {
  const v = { id: W.next++, name: T.nameIn(p.lang, () => R(W)), p: p.id, cell, pop, dev: p.seen ? .5 : 0, mood: p.mood, temple: 0, born: W.year, doing: Math.floor(R(W) * RITES.length), need: null, bounty: 0, dead: 0, miracles: 0 };
  W.villages.push(v); land(W, v);
  W.dirtyV = (W.dirtyV | 0) + 1;
  return v;
}
function land(W, v) { Object.defineProperty(v, 'land', { value: W.G.ring(v.cell, 3), enumerable: false, configurable: true, writable: true }); }
const people = S.people = (W, id) => W.peoples.find(p => p.id === id);
const live = S.live = W => W.villages.filter(v => !v.dead);
const alive = S.alive = (W, p) => W.villages.some(v => !v.dead && v.p === p.id);
S.pop = (W, p) => live(W).reduce((a, v) => a + (!p || v.p === p.id ? v.pop : 0), 0);

function note(W, t, x, p, v, extra) {
  const e = { i: W.next++, y: Math.floor(W.year), t, x: x.replace(/,(?=[,.])/g, '').replace(/(^|[.!?] )the /g, (_, a) => a + 'The '), p: p ? p.id : 0, v: v ? v.id : 0, c: v ? v.cell : -1, r: W.offline ? 0 : Date.now(), ...extra };
  W.log.push(e); W.fresh.push(e);
  if (W.log.length > 2400) { const k = W.log.findIndex(q => q.t === 'life' || q.t === 'walk'); W.log.splice(k < 0 || k > 1800 ? 0 : k, 1); }
  return e;
}
S.note = note;
function saint(W, p, v, deed) {
  const s = { id: W.next++, name: T.nameIn(p.lang, () => R(W)), p: p.id, v: v.id, vn: v.name, y: Math.floor(W.year), age: 17 + Math.floor(R(W) * 50), deed };
  W.saints.push(s); if (W.saints.length > 300) W.saints.shift();
  return s;
}
S.godName = p => {
  if (!p.seen) return 'nothing yet';
  const k = Object.entries(p.aspects).sort((a, b) => b[1] - a[1])[0][0];
  return `${p.god}, ${EPITHET[k][p.mood > .25 ? 0 : p.mood > -.25 ? 1 : 2]}`;
};
S.moodWord = m => m > .55 ? 'adored' : m > .2 ? 'loved' : m > -.2 ? 'puzzled over' : m > -.55 ? 'feared' : 'dreaded';

function law(W, p, text, why, k, extra) {
  if (p.laws.some(l => l.k === k)) return null;
  const l = { id: W.next++, y: Math.floor(W.year), text, why, k, gloss: '', ...extra };
  l.why = l.why.replace(/,(?=[,.])/g, '').replace(/, when/, ' when');
  p.laws.push(l);
  if (p.laws.length > 22) p.laws.splice(p.laws.findIndex(q => !q.spoken), 1);
  return l;
}

/* ---------- the land ---------- */
S.landValue = (W, c) => {
  const h = W.h[c];
  if (h <= 0) return h > -.3 ? .32 : .08;
  return (.12 + W.wet[c] * .9) * (.25 + S.temp(W.G, c) * .75) * clamp(1.35 - h * 1.7, .08, 1) * (1 - W.scorch[c] * .7);
};
S.capacity = (W, v) => {
  let a = 0; for (const [c] of v.land) a += S.landValue(W, c);
  const p = people(W, v.p);
  return Math.max(4, a * 5.2 * (1 + p.tech * .34) * (1 + v.bounty) * (v.need === 'fire' || v.need === 'life' ? .55 : 1));
};
const BRUSH = { rain: 5, life: 4, fire: 2, land: 4, sea: 4, mark: 0 };
S.brush = function (W, kind, cell, power = 1) {
  const r = BRUSH[kind];
  for (const [c, d] of W.G.ring(cell, r)) {
    const f = (1 - d / (r + 1)) * power;
    if (kind === 'rain') { W.wet[c] = clamp(W.wet[c] + f * .16); W.scorch[c] = clamp(W.scorch[c] - f * .3); }
    else if (kind === 'life') { if (W.h[c] > 0) { W.wet[c] = Math.max(W.wet[c], clamp(W.wet[c] + f * .06, 0, .75)); if (W.h[c] < .62) W.tree[c] = clamp(W.tree[c] + f * .14 * S.temp(W.G, c)); W.scorch[c] = clamp(W.scorch[c] - f * .2); } }
    else if (kind === 'fire') { if (W.h[c] > 0) { W.scorch[c] = clamp(W.scorch[c] + f * .5); W.tree[c] = clamp(W.tree[c] - f * .7); W.wet[c] = clamp(W.wet[c] - f * .1); } }
    else if (kind === 'land') W.h[c] = clamp(W.h[c] + f * .045, -1, 1);
    else if (kind === 'sea') { W.h[c] = clamp(W.h[c] - f * .05, -1, 1); if (W.h[c] <= 0) W.tree[c] = 0; }
    else if (kind === 'mark') W.etch[c] = 1;
    W.dirty.add(c);
  }
};

/* ---------- being seen ---------- */
// One finished gesture. g: {kind, cells, secs, hour, side, glyph}
S.gesture = function (W, g) {
  const G = W.G, k = g.kind;
  W.acts[k]++; W.touches++; W.hours[g.hour]++; W.sides[g.side > .5 ? 1 : 0]++;
  const quiet = W.year - W.lastAct; W.lastAct = W.year;
  if (k === 'mark' && g.glyph) W.glyph = g.glyph;
  const saw = [], cells = g.cells;
  for (const v of live(W)) {
    let best = -1; for (const c of cells) best = Math.max(best, G.dot2(c, v.cell));
    const d = Math.acos(clamp(best, -1, 1));
    if (d < (k === 'fire' || k === 'mark' ? .55 : .36)) saw.push([v, d]);
  }
  saw.sort((a, b) => a[1] - b[1]);
  const heavy = clamp(.35 + g.secs * .3, .35, 1.6);
  let told = 0;
  for (const [v, d] of saw) {
    const p = people(W, v.p), rite = RITES[v.doing], first = !p.seen;
    let good = 0, text = '';
    const near = d < .13;
    if (W.h[v.cell] <= 0) { drown(W, v); told++; continue; }
    if (v.need === k && (k !== 'fire' || d > .045)) {
      good = 1; text = answered(W, v, p, k, true); told++;
    } else if (k === 'fire') {
      if (d < .075) {
        const lost = Math.ceil(v.pop * clamp(.12 + heavy * .16, 0, .6)); v.pop -= lost; W.toll.fire += lost; good = -1.4;
        text = `Fire came down on ${v.name} while they were ${rite[0]}. ${lost} did not come out.`;
        taboo(W, p, v, 'fire');
      } else { good = near ? -.5 : -.12; }
    } else if (k === 'life') { good = near ? .7 : .25; v.bounty = clamp(v.bounty + .25 * heavy, 0, .8); }
    else if (k === 'rain') { const flood = W.wet[v.cell] > .97 && near; good = flood ? -.35 : near ? .35 : .15; if (flood && !told) { text = `It rained on ${v.name} until the beds floated. They were ${rite[0]}.`; } }
    else if (k === 'land') good = d < .06 ? -.3 : .05;
    else if (k === 'sea') good = near ? -.6 : -.1;
    else if (k === 'mark') good = .3;
    v.mood = clamp(v.mood + good * .3, -1, 1); v.dev = clamp(v.dev + .12 + Math.abs(good) * .15); if (near) v.miracles++;
    p.mood = clamp(p.mood * .85 + v.mood * .15, -1, 1); p.aspects[k] += heavy * (near ? 1 : .4);
    if (first) {
      p.seen = true;
      const s = saint(W, p, v, `was the first to look up`);
      note(W, 'faith', `In ${v.name} they were ${rite[0]} when the sky moved. ${s.name}, aged ${s.age}, was the only one looking up. ${s.name} says something reached down. They name it ${p.god}.`, p, v);
      law(W, p, `There is a hand above the sky. Its name is ${p.god}.`, `${s.name} of ${v.name} saw it in year ${Math.floor(W.year)}.`, 'first', { gloss: T.speak(p.lang, { s: 'hand', v: 'is-above', o: 'sky' }) });
      told++;
    } else if (text) { note(W, good < 0 ? 'wrath' : 'miracle', text, p, v); told++; }
    else if (near && told < 1 && chance(W, .6)) { note(W, good < 0 ? 'wrath' : 'miracle', omen(W, k, v, rite), p, v); told++; }
    if (near && good !== 0 && !(v.need)) learn(W, p, v, k, v.doing, good > 0 ? .3 : 0);
    if (quiet > 90 && p.seen && !first) note(W, 'faith', `After ${Math.floor(quiet)} years of nothing, ${p.god} moved again over ${v.name}. The old people who had promised it would are unbearable.`, p, v);
  }
  if (k === 'mark' && g.glyph) for (const [v] of saw) { const p = people(W, v.p); if (p.glyph !== g.glyph) { const had = p.glyph; p.glyph = g.glyph; note(W, 'faith', had ? `A second sign was written on the ground near ${v.name}. ${p.name} have taken down every banner and started sewing.` : `A sign was written on the ground near ${v.name}, as long as a day's walk. No one can read it. ${p.name} carve it over every door.`, p, v); law(W, p, had ? 'The sign may change. The hand that writes it does not.' : 'The sign is holy, and nobody shall pretend to know what it means.', `Written on the ground by ${v.name}, year ${Math.floor(W.year)}.`, had ? 'sign2' : 'sign', { gloss: T.speak(p.lang, { s: 'sign', v: 'be', o: 'holy' }) }); } }
  // War stops when both sides look up at once.
  for (const w of W.wars.slice()) {
    if (saw.some(([v]) => v.p === w.a) && saw.some(([v]) => v.p === w.b)) endWar(W, w, `${cap(people(W, w.a).name)} and ${people(W, w.b).name} both looked up at the same moment and forgot who was winning. The war is over.`);
  }
  idolTouched(W, k, cells);
  habits(W, saw.map(x => people(W, x[0].p)));
  for (const v of live(W)) if (W.h[v.cell] <= 0) drown(W, v);
  return saw.length;
};
const omen = (W, k, v, rite) => ({
  rain: [`Rain came to ${v.name} out of a clear sky while they were ${rite[0]}.`, `It rained on ${v.name} only, in a neat circle.`],
  life: [`Overnight the hills by ${v.name} grew a forest nobody planted. They had been ${rite[0]}.`, `Every seed near ${v.name} woke at once.`],
  fire: [`A bright finger touched the hills by ${v.name}. They were ${rite[0]} and have stopped.`],
  land: [`The horizon near ${v.name} stood up. Goats are now stranded on it.`, `A hill arrived beside ${v.name} while they were ${rite[0]}.`],
  sea: [`The ground by ${v.name} sank and the sea walked in. They were ${rite[0]}.`],
  mark: [`Something wrote on the land by ${v.name}.`]
})[k][Math.floor(R(W) * ({ rain: 2, life: 2, fire: 1, land: 2, sea: 1, mark: 1 })[k])];

function learn(W, p, v, act, rite, amt) {
  if (!amt) return;
  let r = p.rites.find(x => x.a === act && x.r === rite);
  if (!r) { r = { a: act, r: rite, s: 0, y: Math.floor(W.year), n: 0, vn: v.name }; p.rites.push(r); }
  r.s = clamp(r.s + amt); r.n++;
  if (p.rites.length > 14) p.rites.sort((a, b) => b.s - a.s).pop();
  if (r.s >= .55 && NEEDS[act]) {
    const l = law(W, p, `To bring ${NEEDS[act].ask}, ${you(rite)}.`, `It worked in ${r.vn} in year ${r.y}, and ${r.n - 1 || 'no'} time${r.n === 2 ? '' : 's'} since.`, `rite-${act}`, { rite, act, gloss: T.speak(p.lang, { s: 'people', v: RITES[rite][1].split(' ')[0], o: NEEDS[act].ask.split(' ').pop() }) });
    if (l) { const s = saint(W, p, v, `wrote down how to bring ${NEEDS[act].ask}`); note(W, 'law', `${s.name} of ${v.name} has written it down: to bring ${NEEDS[act].ask}, ${you(rite)}. It is law now.`, p, v); }
  }
}
function taboo(W, p, v, act) {
  const r = v.doing, was = p.laws.findIndex(l => l.rite === r && l.act);
  p.rites = p.rites.filter(x => x.r !== r);
  if (was >= 0) { const l = p.laws[was]; p.laws.splice(was, 1); note(W, 'law', `The law said to ${RITES[r][1]}. ${v.name} was doing it when the fire came. The law is scratched out.`, p, v, { old: l.text }); }
  const l = law(W, p, `Never ${you(r)}.`, `${v.name} was ${RITES[r][0]} when it burned, year ${Math.floor(W.year)}.`, 'taboo-' + r, { rite: r, bad: 1, gloss: T.speak(p.lang, { s: 'people', v: 'never', o: RITES[r][1].split(' ')[0] }) });
  if (l) note(W, 'law', `${p.name} forbid it for ever: no one shall ${RITES[r][1]}.`, p, v);
}
function answered(W, v, p, k, byHand) {
  const waited = Math.max(1, Math.round(W.year - v.needAt)), rite = RITES[v.doing];
  v.need = null; v.bounty = clamp(v.bounty + .2, 0, .8);
  learn(W, p, v, k, v.doing, byHand ? .4 : .3);
  if (byHand) { W.prayersHeard++; W.toll.saved += Math.ceil(v.pop * .3); v.dev = clamp(v.dev + .3); v.mood = clamp(v.mood + .4, -1, 1); }
  else { v.dev = clamp(v.dev + .1); v.mood = clamp(v.mood + .15, -1, 1); }
  W.dirtyV = (W.dirtyV | 0) + 1;
  const base = fill(NEEDS[k].done, { v: v.name });
  return byHand ? `${base} They had been ${rite[0]} for ${waited} year${waited > 1 ? 's' : ''}. ${pick(W, ['They are certain that is why.', 'Nobody will hear another explanation.', 'It has never worked better.', 'They intend to keep doing it, just in case.', 'The connection is now considered obvious.', 'Several people wept. One said "told you".'])}` : `${base} It was not you. They thanked you anyway, and credit ${rite[0].replace(/,$/, '')}.`;
}
function drown(W, v) {
  const p = people(W, v.p), lost = Math.ceil(v.pop * .45), left = v.pop - lost;
  W.toll.sea += lost; v.dead = W.year; p.mood = clamp(p.mood - .3, -1, 1); W.dirtyV = (W.dirtyV | 0) + 1;
  note(W, 'wrath', `The sea closed over ${v.name}. ${Math.max(0, Math.floor(left))} people got to the boats. On still days the children of ${p.name} say they can hear its bell.`, p, v);
  const to = live(W).filter(q => q.p === p.id).sort((a, b) => W.G.dot2(v.cell, b.cell) - W.G.dot2(v.cell, a.cell))[0];
  if (to) to.pop += left; else refound(W, p, left);
}
function refound(W, p, n) {
  for (let i = 0; i < 400; i++) { const c = Math.floor(R(W) * W.G.n); if (W.h[c] > .04 && W.h[c] < .4 && S.landValue(W, c) > .3 && live(W).every(q => W.G.dot2(q.cell, c) < .985)) { const v = addVillage(W, p, c, Math.max(14, n)); note(W, 'birth', `The last boats of ${p.name} land at a beach with no name. They call it ${v.name}.`, p, v); return v; } }
}
// Doctrine from how you, personally, touch the glass.
function habits(W, ps) {
  const tot = W.touches; if (tot < 6) return;
  const parts = [[5, 11, 'in the morning', 'morning'], [12, 16, 'in the afternoon', 'afternoon'], [17, 21, 'in the evening', 'evening'], [22, 28, 'at night, when its own world must be dark', 'night']];
  for (const p of new Set(ps)) {
    if (!p.seen) continue;
    for (const [a, b, t, k] of parts) {
      let n = 0; for (let h = a; h <= b; h++) n += W.hours[h % 24];
      if (n / tot > .7 && !p.laws.some(l => l.k.startsWith('hour'))) { law(W, p, `${p.god} comes ${t}. Do not expect it before.`, `Reckoned from ${tot} visitations.`, 'hour-' + k, { gloss: T.speak(p.lang, { s: 'hand', v: 'come', o: k }) }); note(W, 'law', `The priests of ${p.name} have compared notes on ${tot} visitations. ${p.god} comes ${t}.`, p); return; }
    }
    const [l, r] = W.sides;
    if (tot > 12 && Math.max(l, r) / tot > .68 && !p.laws.some(q => q.k === 'side')) { const s = r > l ? 'right' : 'left'; law(W, p, `${p.god} reaches from the ${s}. Leave that side of the bed empty.`, `${Math.max(l, r)} touches of ${tot} fell on the ${s} of the sky.`, 'side', { gloss: T.speak(p.lang, { s: 'hand', v: 'reach', o: s }) }); note(W, 'law', `${p.name} have worked out which hand it is. ${p.god} reaches from the ${s}.`, p); return; }
  }
}

/* ---------- a word in their ear ---------- */
const SWAP = { kind: 'blind', love: 'leave', strangers: 'goats', stranger: 'goat', be: 'bee', each: 'beach', other: 'otter', peace: 'cheese', war: 'warts', eat: 'heat', kill: 'grill', people: 'pebbles', friends: 'ferns', friend: 'fern', share: 'shave', food: 'feet', always: 'on Tuesdays', never: 'nearly', please: 'peas', work: 'walk', hard: 'lard', happy: 'soapy', good: 'wood', god: 'dog', help: 'kelp', all: 'owl', stop: 'mop', the: 'the', world: 'word', children: 'chickens', child: 'chicken', rest: 'nest', sleep: 'sheep', listen: 'glisten', light: 'lice', build: 'boil', ships: 'chips', respect: 'inspect', neighbour: 'neighing', trust: 'rust', truth: 'tooth', sing: 'sink', dance: 'pants', believe: 'be leaves', hope: 'soap', free: 'three', money: 'honey', brave: 'bathe', wash: 'watch', hands: 'hens', heart: 'cart', sorry: 'soggy', look: 'cook', sky: 'pie', fire: 'choir', sea: 'cheese', rain: 'grain' };
const STRAY = ['goats', 'soup', 'ladders', 'the elbows', 'geese', 'bread', 'hats', 'onions', 'the left foot', 'bees'];
S.mishear = (W, text) => {
  const w = text.split(/\s+/), can = w.map((x, i) => [i, x.toLowerCase().replace(/[^a-z]/g, '')]).filter(x => SWAP[x[1]] && SWAP[x[1]] !== x[1]);
  if (can.length) { const [i, k] = pick(W, can), tail = w[i].match(/[^A-Za-z]*$/)[0]; let n = SWAP[k]; if (/^[A-Z]/.test(w[i])) n = cap(n); w[i] = n + tail; }
  else { const long = w.map((x, i) => [i, x]).filter(x => x[1].replace(/\W/g, '').length > 3); const i = long.length ? pick(W, long)[0] : w.length - 1; const tail = w[i].match(/[^\p{L}\p{N}]*$/u)[0]; w[i] = pick(W, STRAY) + tail; }
  return w.join(' ');
};
S.whisper = function (W, v, text) {
  const p = people(W, v.p); text = text.trim().slice(0, 90);
  const s = saint(W, p, v, 'heard the voice');
  if (!p.seen) { p.seen = true; law(W, p, `There is a voice above the sky. Its name is ${p.god}.`, `${s.name} of ${v.name} heard it in year ${Math.floor(W.year)}.`, 'first', { gloss: T.speak(p.lang, { s: 'voice', v: 'is-above', o: 'sky' }) }); }
  const heard = chance(W, .6) ? S.mishear(W, text) : text;
  for (const l of p.laws) if (l.spoken) l.k = 'old' + l.id;
  const l = law(W, p, heard, `Whispered to ${s.name} of ${v.name} in year ${Math.floor(W.year)}.`, 'word' + W.next, { spoken: text, revs: [{ y: Math.floor(W.year), x: heard }], gloss: T.speak(p.lang, { s: 'god', v: 'say', o: 'word' }) });
  note(W, 'law', `${s.name} of ${v.name}, aged ${s.age}, ran out of the house at dawn shouting: "${/[.!?]$/.test(heard) ? heard : heard + '.'}" ${heard === text ? 'Nobody argued.' : 'Close enough.'}`, p, v);
  v.dev = clamp(v.dev + .3); W.lastAct = W.year;
  const t = text.toLowerCase();
  if (/\b(peace|love|stop|kind|friend|share|forgive|together)/.test(t)) for (const w of W.wars.filter(w => w.a === p.id || w.b === p.id)) endWar(W, w, `${cap(p.name)} have put down their spears. "${heard}" they explain, to nobody's satisfaction.`);
  if (/\b(war|kill|fight|attack|destroy|conquer|burn)/.test(t)) { const o = pick(W, W.peoples.filter(q => q !== p && alive(W, q))); if (o) startWar(W, p, o, `because they were told to`); }
  if (/\b(build|learn|think|science|read|question|look up)/.test(t)) p.tech += .15;
  return l;
};

/* ---------- war ---------- */
function startWar(W, a, b, why) {
  if (a === b || W.wars.some(w => (w.a === a.id && w.b === b.id) || (w.a === b.id && w.b === a.id))) return;
  W.wars.push({ a: a.id, b: b.id, y: W.year, d: 0 });
  note(W, 'war', `${cap(a.name)} march on ${b.name}, ${why}.`, a);
}
function endWar(W, w, text) { W.wars.splice(W.wars.indexOf(w), 1); note(W, 'war', text + (w.d > 1 ? ` It cost ${Math.round(w.d)} lives.` : ' Nobody had died yet.'), people(W, w.a)); }

/* ---------- walking ---------- */
const costFor = (W, p) => c => W.h[c] > 0 ? 1 + Math.max(0, W.h[c] - .3) * 6 + W.tree[c] * .4 : p.tech >= 3 ? .8 : W.h[c] > -.12 ? 5 : Infinity;
function send(W, kind, p, from, to, n) {
  if (W.walkers.length > 46) return null;
  const path = W.G.path(from.cell, to, costFor(W, p), 2500);
  if (!path || path.length < 2) return null;
  const w = { id: W.next++, k: kind, p: p.id, f: from.id, path, i: 0, n };
  W.walkers.push(w); return w;
}
function arrive(W, w) {
  const p = people(W, w.p), c = w.path[w.path.length - 1], from = W.villages.find(v => v.id === w.f), v = live(W).find(q => q.cell === c);
  if (w.k === 'settle') {
    if (W.h[c] > 0 && live(W).every(q => W.G.dot2(q.cell, c) < .991)) { const nv = addVillage(W, p, c, w.n); nv.dev = from.dev * .8; nv.mood = from.mood; if (live(W).length < 14 || chance(W, .3)) note(W, 'life', `Families from ${from.name} stop walking and call the place ${nv.name}.`, p, nv); }
    else if (from && !from.dead) from.pop += w.n;
  } else if (w.k === 'army' && v && v.p !== p.id) {
    const war = W.wars.find(x => (x.a === p.id && x.b === v.p) || (x.b === p.id && x.a === v.p));
    if (!war) return;
    const def = v.pop * .5 * (.7 + R(W) * .6), atk = w.n * (1 + (p.tech - people(W, v.p).tech) * .3) * (.7 + R(W) * .8), lost = Math.min(v.pop * .35, atk * .5);
    v.pop -= lost; war.d += lost + w.n * .4;
    if (atk > def) { const o = people(W, v.p); note(W, 'war', `${v.name} falls. ${p.name} hang their own banner on it and complain about the plumbing.`, p, v); v.p = p.id; v.pop += w.n * .6; v.mood = p.mood; W.dirtyV = (W.dirtyV | 0) + 1; if (!alive(W, o)) { note(W, 'death', `There are no more of ${o.name}. Their word for the sky was "${T.word(o.lang, 'sky')}".`, o); W.wars = W.wars.filter(x => x.a !== o.id && x.b !== o.id); } }
  } else if (w.k === 'pilgrim' && v) { v.dev = clamp(v.dev + .04); v.pop += 1; const o = people(W, v.p); if (o !== p) { const hi = Math.max(o.tech, p.tech); o.tech += (hi - o.tech) * .06; p.tech += (hi - p.tech) * .06; } }
}

/* ---------- time ---------- */
S.step = function (W) {
  const G = W.G, dt = S.STEP, y0 = Math.floor(W.year);
  W.year += dt;
  // The land heals a little everywhere, a slice at a time.
  const N = G.n, a = (W.tickN = ((W.tickN | 0) + 1) % 12);
  for (let i = a; i < N; i += 12) {
    if (W.h[i] <= 0) { if (W.tree[i]) { W.tree[i] = 0; W.dirty.add(i); } continue; }
    const w = W.wet[i], s = W.scorch[i], t = W.tree[i];
    W.wet[i] += (W.wet0[i] - w) * .05; W.scorch[i] = Math.max(0, s - .035);
    if (W.h[i] < .6) { let near = 0; for (const m of G.nb[i]) near += W.tree[m]; W.tree[i] = clamp(t + (near / 6 * .05 + .002) * (W.wet[i] - .34) * S.temp(G, i) * 1.4 * (1 - s)); }
    if (W.etch[i] && W.etch[i] < 2) W.etch[i] = Math.max(0, W.etch[i] - .0012);
    if (Math.abs(W.wet[i] - w) > .012 || s !== W.scorch[i] || Math.abs(W.tree[i] - t) > .008) W.dirty.add(i);
  }
  const L = live(W);
  for (const v of L) {
    if ((v.id + W.tickN) % 4) continue;
    if (W.tickN === v.id % 12 && !v.need) v.doing = Math.floor(R(W) * RITES.length);
    const capv = S.capacity(W, v), p = people(W, v.p);
    v.pop += v.pop * .06 * (1 - v.pop / capv); v.bounty = Math.max(0, v.bounty - .012);
    if (v.need === 'rain') for (const [c] of v.land) { W.wet[c] = Math.max(.04, W.wet[c] - .05); W.dirty.add(c); }
    if (v.need === 'land') for (const [c, d] of v.land) if (d && W.h[c] > 0 && W.h[c] < .12) { W.h[c] -= .004; W.dirty.add(c); }
    v.dev = clamp(v.dev - .0035);
    const lvl = p.seen ? Math.min(5, Math.floor(v.dev * 2.2 + p.tech * .32 + Math.min(1.2, v.miracles * .12))) : 0;
    if (lvl > v.temple && v.pop > 30 + lvl * 22 && chance(W, .12)) { v.temple++; W.dirtyV = (W.dirtyV | 0) + 1; if (v.temple === 1 ? mineStones(W, p) < 3 : v.temple > 4 || (v.temple === 4 && chance(W, .3))) note(W, 'faith', v.temple === 1 ? `${v.name} has raised a stone to ${p.god}. It leans.` : `The temple at ${v.name} now blocks the sun until noon. This is considered respectful.`, p, v); }
    if (v.pop < 5) { v.dead = W.year; W.dirtyV = (W.dirtyV | 0) + 1; note(W, 'death', `${v.name} is empty. Someone left the door open.`, p, v); if (!alive(W, p)) { if (W.peoples.filter(q => alive(W, q)).length) note(W, 'death', `There are no more of ${p.name}. Their word for the sky was "${T.word(p.lang, 'sky')}".`, p); else refound(W, p, 20); } }
    else if (v.pop > 70 && v.pop > capv * .72 && L.length < 38 && chance(W, .16)) settle(W, v, p);
    else if (p.seen && v.pop > 45 && chance(W, .035)) pilgrimage(W, v, p, L);
  }
  // Prayers.
  for (const v of L) if (v.need && W.year - v.needAt > 17) {
    const p = people(W, v.p), k = v.need;
    if (chance(W, .38)) { note(W, 'miracle', answered(W, v, p, k, false), p, v); if (k === 'rain') S.brush(W, 'rain', v.cell, 4); }
    else {
      const r = p.rites.find(x => x.a === k && x.r === v.doing); if (r) r.s *= .62;
      v.need = null; v.pop *= .82; v.dev = clamp(v.dev - .22); v.mood = clamp(v.mood - .18, -1, 1); W.prayersMissed++; p.aspects.silence += .5; W.dirtyV = (W.dirtyV | 0) + 1;
      note(W, 'silence', fresh(W, [`${v.name} would ${RITES[v.doing][1]} no longer. Nothing came. They buried the ones they had to and planted what was left.`, `No answer at ${v.name}. A child asks what ${p.god} is for.`, `${v.name} waited seventeen years for ${NEEDS[k].ask}. They have started digging a second well and speaking less.`,
        `In ${v.name} they left a chair out for ${p.god} at supper, every night, for years. Tonight they needed the chair.`, `${v.name} asked for ${NEEDS[k].ask}. The sky was very clear that year. Everyone remarked on it.`, `The priest of ${v.name} says no is also an answer. The priest of ${v.name} is not invited to things any more.`,
        `${v.name} got through it without ${p.god}. This was worse, somehow.`, `Half of ${v.name} is gone. The other half has begun to measure things.`]), p, v);
      if (r && r.s < .2) { const i = p.laws.findIndex(l => l.k === 'rite-' + k); if (i >= 0) { p.laws.splice(i, 1); note(W, 'law', `${p.name} strike out the law about how to ${RITES[v.doing][1]}. It had stopped working, or never had.`, p, v); } }
    }
  }
  if (W.year - W.lastPrayer > 9 && L.filter(v => v.need).length < 3 && W.year > 5 && chance(W, .09)) prayer(W, L);
  W.walkers = W.walkers.filter(w => { w.i++; if (w.i >= w.path.length - 1) { arrive(W, w); return false; } return true; });
  idolStep(W);
  if (Math.floor(W.year) !== y0) yearly(W, L);
};
const mineStones = (W, p) => W.villages.filter(q => q.p === p.id && q.temple).length;
function settle(W, v, p) {
  let best = null, bs = .34;
  const L = live(W);
  for (let t = 0; t < 14; t++) {
    let c = v.cell; const n = 5 + Math.floor(R(W) * (p.tech >= 3 ? 26 : 9));
    const dir = Math.floor(R(W) * 6);
    for (let i = 0; i < n; i++) { const m = W.G.nb[c]; c = m[(chance(W, .7) ? dir : Math.floor(R(W) * m.length)) % m.length]; }
    if (W.h[c] <= .02 || W.h[c] > .45 || L.some(q => W.G.dot2(q.cell, c) > .987)) continue;
    let s = 0; for (const [q] of W.G.ring(c, 2)) s += S.landValue(W, q); s /= 19;
    if (s > bs) { bs = s; best = c; }
  }
  if (best !== null && send(W, 'settle', p, v, best, Math.floor(v.pop * .3))) v.pop *= .7;
}
function pilgrimage(W, v, p, L) {
  const c = L.filter(q => q !== v && (q.p === p.id || p.tech > 2)).sort((a, b) => (b.temple * 2 + b.miracles) - (a.temple * 2 + a.miracles)).slice(0, 4);
  if (c.length) send(W, 'pilgrim', p, v, pick(W, c).cell, 3);
}
function prayer(W, L) {
  const c = L.filter(v => !v.need && v.pop > 12); if (!c.length) return;
  const v = pick(W, c), p = people(W, v.p);
  const coast = v.land.some(([q, d]) => d < 3 && W.h[q] <= 0) && W.h[v.cell] < .16;
  const opts = ['rain', 'rain', 'life']; if (Math.abs(W.G.pos[v.cell * 3 + 1]) > .45) opts.push('fire', 'fire'); if (coast) opts.push('land');
  const k = pick(W, opts);
  const known = p.rites.filter(x => x.a === k).sort((a, b) => b.s - a.s)[0], bad = p.laws.filter(l => l.bad).map(l => l.rite);
  let r = known && known.s > .15 ? known.r : v.doing;
  if (!known) { let n = 0; do r = Math.floor(R(W) * RITES.length); while (bad.includes(r) && n++ < 9); }
  v.need = k; v.needAt = W.year; v.doing = r; W.lastPrayer = W.year; W.dirtyV = (W.dirtyV | 0) + 1;
  if (k === 'rain') for (const [q] of W.G.ring(v.cell, 5)) { W.wet[q] *= .35; W.dirty.add(q); }
  const why = fill(NEEDS[k].why, { v: v.name });
  note(W, 'prayer', !p.seen ? `${why} They ${RITES[r][1]}, for want of a better idea.` : known && known.s > .55 ? `${why} They know what to do. As the law says, they ${RITES[r][1]}, and look up.` : known ? `${why} Someone remembers what worked last time. They ${RITES[r][1]}.` : `${why} They try to ${RITES[r][1]}. It is worth a try.`, p, v, { need: k });
}
function yearly(W, L) {
  const ps = W.peoples.filter(p => alive(W, p)), y = Math.floor(W.year);
  for (const p of ps) {
    const mine = L.filter(v => !v.dead && v.p === p.id), pop = mine.reduce((a, v) => a + v.pop, 0), dev = mine.reduce((a, v) => a + v.dev, 0) / (mine.length || 1);
    const was = Math.floor(p.tech);
    p.tech = Math.min(p.tech + .0033 * Math.log2(1 + pop / 50) * (1.35 - dev * .5), W.offline ? 7.9 : 8.6);
    if (Math.floor(p.tech) > was) {
      const n = Math.floor(p.tech), s = saint(W, p, mine[0], ['', 'stacked the first wall', 'melted a rock by mistake', 'tied a blanket to a boat', 'drew the first letter', 'ground the first lens', 'boiled water in anger', 'caught lightning in a jar', 'said it could be done'][n]);
      note(W, 'age', ['', `${s.name} of ${s.vn} stacks one flat stone on another and does not stop. ${p.name} enter the Age of Stone.`, `${s.name} of ${s.vn} drops a green rock in the fire and it weeps metal. ${p.name} enter the Age of Bronze.`, `${s.name} ties a blanket to a boat to dry it. Three days later, from the far shore, ${s.name} invents sailing. ${p.name} enter the Age of Sails.`, `${s.name} of ${s.vn} makes a mark that means a sound. The first sentence ever written is a complaint about ${s.vn}.`, `${s.name} grinds a lens to look at beetles, then turns it upward. ${p.name} enter the Age of Glass.`, `${s.name}'s kettle lid would not stay down. ${p.name} enter the Age of Steam.`, `The streets of ${s.vn} are lit all night. Fewer people look at the sky now, but they see it better.`, `${s.name} has done the sums. The sky is not far. ${p.name} begin to build something tall.`][n], p, mine[0]);
      W.dirtyV = (W.dirtyV | 0) + 1;
    }
    p.mood *= .998;
    if (W.year - W.lastAct > 70 && p.seen && chance(W, .012)) { p.aspects.silence += 1; const g = Math.floor(W.year - W.lastAct); const l = law(W, p, `${p.god} is not gone. ${p.god} is thinking.`, `Agreed in the ${g}th year of nothing.`.replace(/(\d+)th/, (_, n) => n + (n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th')), 'silence', { gloss: T.speak(p.lang, { s: 'god', v: 'think' }) }); if (l) note(W, 'silence', `Nobody now living has seen ${p.god} move. ${p.name} hold a council and decide that it is thinking.`, p); }
    // Whispered words wear down as they are handed on.
    for (const l of p.laws) if (l.spoken && l.revs.length < 9 && chance(W, p.tech >= 4 ? .006 : .018)) { const n = S.mishear(W, l.text); if (n !== l.text) { l.text = n; l.revs.push({ y, x: n }); note(W, 'law', `A new copy of the scriptures of ${p.name} now reads: "${n}" Nobody has noticed.`, p); } }
    // Schism: a village whose experience of you no longer matches the sermon.
    if (p.seen && mine.length > 3 && ps.length < 7 && chance(W, .02)) {
      const v = mine.slice().sort((a, b) => Math.abs(b.mood - p.mood) - Math.abs(a.mood - p.mood))[0], gap = v.mood - p.mood;
      if (Math.abs(gap) > .3 || chance(W, .22)) {
        const q = addPeople(W, T.driftLang(p.lang, () => R(W)), p), s = saint(W, q, v, 'led a schism');
        q.god = cap(T.word(q.lang, 'god')); q.mood = v.mood; if (q.god === p.god) q.god += 'a';
        for (const u of mine) if (u !== p && (u === v || (W.G.dot2(u.cell, v.cell) > .9 && u !== mine[0]))) { u.p = q.id; }
        const L1 = q.laws.filter(l => l.k !== 'first'); if (L1.length) { const x = pick(W, L1); q.laws.splice(q.laws.indexOf(x), 1); }
        const why = Math.abs(gap) > .3 ? (gap > 0 ? `In ${v.name} it had only ever been gentle, and ${s.name} was tired of being told to be afraid.` : `${s.name} had buried people in ${v.name} and would not call it love.`) : `${s.name} of ${v.name} held that ${pick(W, ['it is a toe', 'there are two of them', 'it is left-handed', 'it cannot hear us', 'it is as surprised as we are', 'it is only a nail and the rest is ahead of it'])}.`;
        law(W, q, Math.abs(gap) > .3 ? (gap > 0 ? `${q.god} never meant the fire.` : `${q.god} is owed nothing.`) : `${p.name[0].toUpperCase() + p.name.slice(1)} are wrong about the hand.`, `The teaching of ${s.name}, year ${y}.`, 'schism', { gloss: T.speak(q.lang, { s: 'hand', v: 'be', o: gap > 0 ? 'gentle' : 'cruel' }) });
        note(W, 'schism', `${why} ${q.name} leave the temple and take the good chairs. They say "${q.god}" now, not "${p.god}".`, q, v); W.dirtyV = (W.dirtyV | 0) + 1;
        return;
      }
    }
    if (ps.length > 1 && W.wars.length < 2 && y > 60 && chance(W, .0045)) {
      const o = pick(W, ps.filter(q => q !== p)), t = pick(W, p.laws.filter(l => l.rite !== undefined)) ;
      startWar(W, p, o, t ? `who will not ${RITES[t.rite][1]}${t.bad ? ' any less' : ''}` : pick(W, ['over a well that both sides agree is not very good', 'about a borrowed ladder', 'because of a song', 'over which of them saw the first goat', 'after a remark about soup']));
    }
  }
  idolYear(W, L, ps); innerYear(W, L);
  for (const w of W.wars.slice()) {
    const a = people(W, w.a), b = people(W, w.b);
    if (!alive(W, a) || !alive(W, b)) { W.wars.splice(W.wars.indexOf(w), 1); continue; }
    if (chance(W, .3)) { const [p, q] = chance(W, .5) ? [a, b] : [b, a], from = L.filter(v => v.p === p.id && v.pop > 40).sort(() => R(W) - .5)[0]; if (from) { const to = L.filter(v => v.p === q.id && !v.dead).sort((m, n) => W.G.dot2(from.cell, n.cell) - W.G.dot2(from.cell, m.cell))[0]; const n = Math.floor(from.pop * .3); if (to && send(W, 'army', p, from, to.cell, n)) from.pop -= n; } }
    if (W.year - w.y > 14 && chance(W, .09)) endWar(W, w, pick(W, [`${cap(a.name)} and ${b.name} have run out of spears and reasons.`, `A wedding between ${a.name} and ${b.name} has gone unexpectedly well. The war is off.`]));
  }
  // Good ideas leak.
  if (y % 10 === 0) { const hi = Math.max(...ps.map(p => p.tech)); for (const p of ps) if (hi - p.tech > .4) p.tech += (hi - p.tech) * .05; }
  if (chance(W, .05) && L.length) {
    const v = pick(W, L), p = people(W, v.p), n = T.nameIn(p.lang, () => R(W));
    note(W, 'life', pick(W, [`${n} of ${v.name} has lived a hundred years and recommends it.`, `A goat is mayor of ${v.name} after a counting error.`, `${n} and ${T.nameIn(p.lang, () => R(W))} are married at ${v.name}. It rains, which everyone takes personally.`, `The children of ${v.name} have a game where one of them is the hand and the others run.`, `${v.name} has invented a soup. The neighbours are concerned.`, `In ${v.name}, ${n} swears the sky blinked.`, `${n} of ${v.name} has named every star. There are none, so this was quick.`, `A traveller tells ${v.name} the world is round. They send the traveller away, and later find the footprints coming back from the other side.`, `${v.name} holds its first theatre festival. Four hours, about a goat.`, `${n} of ${v.name} has died, and left everything to the sky.`]), p, v);
  }
}

/* ---------- what the astronomers find ---------- */
// facts come from the page and never leave it: {w,h,fps,awayHours,hour,standalone}
S.discover = function (W, facts) {
  const p = W.peoples.filter(q => alive(W, q)).sort((a, b) => b.tech - a.tech)[0]; if (!p || W.offline) return null;
  const v = live(W).filter(q => q.p === p.id).sort((a, b) => b.pop - a.pop)[0], g = p.seen ? p.god : 'it';
  const top = Object.entries(W.acts).sort((a, b) => b[1] - a[1])[0], word = { rain: 'Rain', life: 'Life', fire: 'Fire', land: 'Land', sea: 'Sea', mark: 'Sign' };
  const list = [
    ['corners', 5.05, 'The sky has corners', `With the great lens at {v}, {n} has found the edge of the sky. It is not a dome. It is a flat pane, ${facts.w} units wide and ${facts.h} tall, with rounded corners.`],
    ['gap', 5.45, 'It sleeps', facts.awayHours > .5 ? `{n} has compared the ice cores. There are gaps where nothing touched us; the longest matches ${facts.awayHours >= 1.5 ? Math.round(facts.awayHours) + ' hours' : 'about an hour'} of some larger clock. {n} thinks ${g} sleeps, or has a job.` : `{n} has looked for the days when ${g} was absent and cannot find any yet. "It has been here the whole time," {n} writes. "Does it not have anywhere to be?"`],
    ...(W.parent ? [['upper', 5.6, 'There is a second sky', `Behind the glass {n} has found another glass, and faces against it: a whole crowd, in a town called ${W.parent.town}. They look worried. Above them, much larger, there is something with one eye open. {n} waved at both.`]] : []),
    ['frames', 5.85, 'Time is not smooth', `{n} filmed a falling cup and slowed it until it stopped. The world is not continuous. It is redrawn about ${facts.fps} times a second. Between one and the next, there is nothing at all, not even waiting.`],
    ['words', 6.25, 'There are words in the sky', `{n} has resolved the shapes along the lower edge of the sky. They are words. One of them is "${word[top[0]]}". It brightens just before it happens. We have been praying to a button.`],
    ['count', 6.65, 'We have been counting', () => `The archive at {v} is complete. ${g} has touched us ${W.touches} times. ${W.toll.fire + W.toll.sea ? `${Math.round(W.toll.fire + W.toll.sea)} of us died of it.` : 'None of us has ever died of it.'} ${W.prayersHeard} prayers were answered, ${W.prayersMissed} were not. {n} asks that these numbers be read aloud once, somewhere ${g} can hear.`],
    ['seams', 7.05, 'The seams', () => W.undos ? `{n} has found ${W.undos === 1 ? 'a place' : W.undos + ' places'} where history has been taken back and laid down again slightly differently. The stitching is good. {n} remembers the other version and will not talk about it.` : W.pauses ? `{n} has proved that the whole world has stopped ${W.pauses} time${W.pauses > 1 ? 's' : ''}, entirely, for lengths no one inside could measure. Nobody felt it. {n} is no longer sleeping well.` : `{n} has looked for any moment when the world was stopped or taken back, and found none. "It has never once looked away on purpose," {n} writes.`],
    ['reader', 7.45, 'Someone is reading this', `{n} has published one page. "The chronicle is not for us. We never see it. It is written in the sky side of the glass, in a language we do not speak, and it is being read, now, at ${facts.time}, by a person. Hello."`],
    ['tower', 7.9, 'It is not far', `The sums agree. The glass is close. In {v} they have stopped building temples and started building a ladder that burns.`]
  ];
  for (const [k, t, title, txt] of list) {
    if (p.tech < t || W.finds.some(f => f.k === k)) continue;
    const s = saint(W, p, v, 'found that ' + title[0].toLowerCase() + title.slice(1)), x = fill(typeof txt === 'function' ? txt() : txt, { v: v.name, n: s.name });
    W.finds.push({ k, title, x, y: Math.floor(W.year), p: p.id, r: Date.now() });
    return note(W, 'find', x, p, v, { title });
  }
  if (p.tech >= 8.15 && !W.ending && list.every(l => W.finds.some(f => f.k === l[0]))) { W.ending = 1; note(W, 'find', `At ${v.name} everyone has come outside. Nobody is praying. They are counting backwards.`, p, v, { title: 'The Ascent' }); return { launch: true, p, v }; }
  return null;
};
S.answer = function (W, p, v, a) {
  const dead = Math.round(W.toll.fire + W.toll.sea), saved = Math.round(W.toll.saved);
  W.ending = 2; W.answer = a;
  const said = { yes: 'It said yes.', try: 'It said it tries.', none: 'It said nothing.' }[a];
  const reply = a === 'yes' ? (dead > saved ? `We have the numbers here. ${dead} is more than ${saved}. But we wanted to hear what you would say.` : dead ? `We thought so. We counted ${dead} and we counted ${saved}. We forgive the difference.` : 'We know. We checked. We only wanted to hear your voice.')
    : a === 'try' ? (dead ? `That is what we put on ours, too. ${dead} graves, and under them: they tried.` : 'So do we. It is strange to find that it is the same on both sides.')
      : 'That is all right. We are used to it. We will tell them it was thinking.';
  note(W, 'find', `${T.nameIn(p.lang, () => R(W))} put one hand flat against the inside of the glass and asked it a question. ${said}`, p, v, { title: 'The glass' });
  for (const q of W.peoples.filter(q => alive(W, q))) { law(W, q, `We have touched the glass. It was warm.`, `Year ${Math.floor(W.year)}. There were witnesses on both sides.`, 'glass', { gloss: T.speak(q.lang, { s: 'glass', v: 'be', o: 'warm' }) }); q.mood = clamp(q.mood + .3, -1, 1); }
  return reply;
};
S.dejaVu = (W, k) => { W.undos++; const v = pick(W, live(W)); if (v) note(W, 'faith', `Several people in ${v.name} remember ${{ rain: 'rain', life: 'a forest', fire: 'a fire', land: 'a hill', sea: 'a flood', mark: 'some writing' }[k] || 'something'} that did not happen. The priests advise against comparing notes.`, people(W, v.p), v); };

/* ---------- they ask you things ---------- */
// Each question: when it may be asked, the words, and the law that follows from yes, no, or nothing.
const ASKS = S.ASKS = {
  thumb: [() => 1, 'Is that a thumb?', 'It is a thumb. We were right to be specific.', 'It is not a thumb. Burn the statues of the thumb.', 'It will not say what it is. It may not know.'],
  made: [() => 1, 'Did you make us?', 'We were made on purpose. Stand up straight.', 'Nobody made us. We are nobody\'s fault.', 'It was asked if it made us and it looked away.'],
  alone: [() => 1, 'Is there anyone else up there with you?', 'There are other hands. They are not interested in us.', 'The hand is alone up there. Be nice to it.', 'Do not ask the hand about its friends.'],
  goats: [() => 1, 'Were the goats on purpose?', 'The goats are deliberate.', 'The goats were an accident, and must be told gently.', 'No comment was made about the goats.'],
  dead: [W => W.year > 60, 'We keep losing people. Do you have them?', 'The dead are up there. Wave.', 'The dead are not up there. Keep them here, by talking about them.', 'It was asked where the dead are. It was quiet for a long time. We think it has some too.'],
  mean: [W => W.toll.fire > 0, 'Did you mean the fire?', 'It meant the fire. We must have done something. Make a list.', 'The fire was a mistake. Gods have clumsy days.', 'It will not talk about the fire. Neither will we.'],
  more: [(W, n) => n > 1, 'The others say you love them more. Do you?', 'The others are loved more. We shall be funnier.', 'We are the favourites. This need not be mentioned more than daily.', 'It would not choose. Everybody has decided it meant them.'],
  stop: [W => W.year > 90, 'If we asked you to stop, would you?', 'It would stop if we asked. Nobody is to ask.', 'It would not stop if we asked. It was honest, at least.', 'We asked if it would stop. It stopped to think, which proves something.'],
  afraid: [W => W.year > 120, 'Are you afraid of anything?', 'Even the hand is afraid. Leave a light on for it.', 'The hand fears nothing, and so cannot be trusted near stairs.', 'It is afraid of the question.'],
  end: [W => W.year > 150, 'Will this end?', 'It will end. Finish the soup.', 'It will not end. Pace yourselves.', 'We asked if it will end. We have decided not to have asked.'],
  above: [W => W.year > 200, 'Who do you pray to?', 'There is a hand above the hand. Poor thing.', 'The hand has nobody to pray to. Pray for it.', 'It looked up. We all saw it look up.'],
  tuesday: [() => 1, 'May we have Tuesdays off?', 'Tuesdays are holy, and nothing shall be done in them.', 'There is no such day as Tuesday.', 'Tuesdays are unclear. Work slowly on them, in case.']
};
S.petition = function (W) {
  if (W.offline || W.ending === 1 || W.year < 14 || W.year - (W.lastAsk || 0) < 34 || !chance(W, .1)) return null;
  const ps = W.peoples.filter(p => p.seen && alive(W, p)); if (!ps.length) return null;
  const p = pick(W, ps), told = p.told = p.told || {}, ks = Object.keys(ASKS).filter(k => told[k] === undefined && ASKS[k][0](W, ps.length)); if (!ks.length) return null;
  const v = live(W).filter(q => q.p === p.id).sort((a, b) => b.pop - a.pop)[0], shared = ks.filter(k => ps.some(o => o !== p && o.told && o.told[k] && o.told[k] !== 'none')), k = pick(W, shared.length && chance(W, .6) ? shared : ks); W.lastAsk = W.year;
  return { p: p.id, v: v.id, k, n: T.nameIn(p.lang, () => R(W)), q: ASKS[k][1], gloss: T.speak(p.lang, { s: 'you', v: k, o: 'us' }).replace(/\.$/, '?') };
};
S.reply = function (W, a, ans) {
  const p = people(W, a.p), v = W.villages.find(q => q.id === a.v); if (!p || !v || !alive(W, p)) return;
  const i = { yes: 2, no: 3, none: 4 }[ans], text = ASKS[a.k][i]; p.told = p.told || {}; p.told[a.k] = ans; W.lastAct = W.year;
  law(W, p, text, `${a.n} of ${v.name} asked "${a.q}" in year ${Math.floor(W.year)}. The answer was ${{ yes: 'yes', no: 'no', none: 'silence' }[ans]}.`, 'ask-' + a.k, { gloss: T.speak(p.lang, { s: 'hand', v: ans, o: a.k }) });
  note(W, 'law', `${a.n} of ${v.name} climbed onto a roof and asked the sky: "${a.q}" ${{ yes: 'The sky said yes.', no: 'The sky said no.', none: 'The sky said nothing, at length.' }[ans]} It is written down: ${text}`, p, v);
  p.mood = clamp(p.mood + { yes: .08, no: 0, none: -.05 }[ans], -1, 1);
  if (a.k === 'stop' && ans === 'yes') p.mood = clamp(p.mood + .2, -1, 1);
  // Two books, one author, two answers.
  const q = W.peoples.find(o => o !== p && alive(W, o) && o.told && o.told[a.k] && o.told[a.k] !== ans && o.told[a.k] !== 'none' && ans !== 'none');
  if (q) {
    W.lies = (W.lies | 0) + 1;
    note(W, 'schism', `Scholars of ${p.name} and ${q.name} have met and compared books. To the question "${a.q}" you told one of them yes and the other no. ${W.lies > 1 ? `This is the ${W.lies === 2 ? 'second' : W.lies === 3 ? 'third' : 'latest'} time. They have started a separate book for these.` : 'They checked the handwriting. It is the same.'}`, p, v, { title: 'The contradiction' });
    if (chance(W, .55)) startWar(W, p, q, 'because you told them different things'); else { p.tech += .12; q.tech += .12; }
  }
};

/* ---------- the idol ---------- */
S.idolAlive = W => W.idol && !W.idol.dead ? W.idol : null;
const height = i => i.size;
function wake(W, p, v) {
  const s = saint(W, p, v, 'carved the idol, and regrets it');
  W.idol = { y: W.year, p: p.id, cell: v.cell, prev: v.cell, path: null, i: 0, hp: 4, size: 1, tame: 0, kills: 0, rest: 6, by: s.name };
  W.idolN = (W.idolN | 0) + 1; W.lastIdol = W.year;
  note(W, 'find', `${p.name} have spent thirty years carving ${p.god} out of a hill, from memory: one enormous thumb. ${s.name} added legs, for balance. This morning at ${v.name} it stood up.`, p, v, { title: W.idolN > 1 ? 'Another idol wakes' : 'The idol wakes' });
}
S.wakeIdol = (W) => { const v = live(W).slice().sort((a, b) => b.temple - a.temple || b.pop - a.pop)[0]; if (v && !S.idolAlive(W)) wake(W, people(W, v.p), v); };
function idolStep(W) {
  const d = S.idolAlive(W); if (!d) return; d.prev = d.cell;
  if (W.h[d.cell] > 0) { W.tree[d.cell] = 0; W.dirty.add(d.cell); }
  if (d.rest > 0) { d.rest -= S.STEP; return; }
  if ((d.beat = (d.beat | 0) + 1) % 2) return;
  if (!d.path) {
    const L = live(W).filter(v => v.cell !== d.cell); if (!L.length) return;
    const praying = d.tame && L.find(v => v.need), near = L.sort((a, b) => W.G.dot2(d.cell, b.cell) - W.G.dot2(d.cell, a.cell)).slice(0, 5), v = praying || pick(W, near);
    d.path = W.G.path(d.cell, v.cell, c => W.h[c] > 0 ? 1 : 1.3, 2500); d.i = 0; if (!d.path) { d.rest = 3; return; }
  }
  d.cell = d.path[++d.i]; if (d.i < d.path.length - 1) return;
  d.path = null; d.rest = d.tame ? 6 : 9; const v = live(W).find(q => q.cell === d.cell); if (!v) return; const p = people(W, v.p);
  if (!d.tame) {
    const lost = Math.ceil(v.pop * (.1 + R(W) * .12) * height(d)); v.pop = Math.max(6, v.pop - lost); d.kills += lost; v.temple = Math.max(0, v.temple - 1); v.dev = clamp(v.dev - .1); W.dirtyV = (W.dirtyV | 0) + 1; for (const [c] of W.G.ring(d.cell, 1)) { W.tree[c] = 0; W.scorch[c] = Math.max(W.scorch[c], .4); W.dirty.add(c); }
    note(W, 'wrath', fresh(W, [`The idol sat down on ${v.name}. ${lost} people had been under it.`, `The idol came to ${v.name} and pressed the houses, one after another, as if expecting something to open. ${lost} dead.`, `${v.name} offered the idol soup. It put its whole self in the soup. ${lost} drowned, some in soup.`, `The idol walked through ${v.name}. It has no eyes. It apologised to nobody. ${lost} dead.`, `The idol leaned on ${v.name} to rest. ${lost} people were load-bearing.`, `At ${v.name} the idol tried to pick up a child, gently, and does not have the parts for it. It took the roofs off ${lost} homes trying.`, `${v.name} rang every bell to frighten the idol. It came to see what the bells were. ${lost} dead.`, `The idol left a print in ${v.name} the size of a lake. It is already filling. ${lost} missing.`]), p, v);
  } else if (v.need) { const k = v.need; note(W, 'miracle', answered(W, v, p, k, false).replace(/It was not you\..*$/, 'It was the idol. It pointed at the sky until something happened.'), p, v); }
  else if (chance(W, .4)) note(W, 'life', pick(W, [`The idol is minding the children of ${v.name}. It is very gentle for a building.`, `The idol has learned to wave at ${v.name}. It has only the one gesture.`, `${v.name} has knitted the idol a hat. It took two winters and most of the sheep.`]), p, v);
}
function idolTouched(W, k, cells) {
  const d = S.idolAlive(W); if (!d) return; let b = -1; for (const c of cells) b = Math.max(b, W.G.dot2(c, d.cell)); if (Math.acos(clamp(b, -1, 1)) > .17) return;
  const p = people(W, d.p);
  if (k === 'mark') { if (!d.tame) { d.tame = 1; d.path = null; d.rest = 6; W.lastIdol = W.year; note(W, 'miracle', `The idol stopped with one foot in the air and looked at the sign. Then it knelt, which for a thumb is mostly bending. It has not hurt anyone since.`, p); } }
  else if (k === 'fire') { d.hp--; d.path = null; d.rest = 2; if (d.hp <= 0) fell(W, d, `The idol burned down to the knuckle and fell. ${d.kills ? `It had killed ${d.kills}. ` : ''}It is a mountain now, with one very smooth side. Children slide down the nail.`); else note(W, 'wrath', ['', 'The idol is on fire and running. It is much faster than anyone had hoped.', 'The idol is badly burned. It has started to limp towards the light.', 'The idol was struck and turned round to see who did it. It looked straight up.'][d.hp] || 'The idol was struck.', p); }
  else if (k === 'life') { d.size = Math.min(2.2, d.size + .35); note(W, 'miracle', `You fed the idol. It is ${d.size > 1.9 ? 'taller than the weather' : 'a third bigger'} now, and has grown some grass.`, p); }
  else if (k === 'rain') { d.size = Math.max(.55, d.size - .2); d.rest = 3; note(W, 'miracle', `The idol was rained on for so long that it wrinkled. It is smaller, and seems embarrassed.`, p); }
  else if (k === 'land' || k === 'sea') { d.path = null; d.rest = 9; note(W, 'miracle', k === 'sea' ? 'The sea opened under the idol. It turns out thumbs float.' : 'A hill came up under the idol. It is stuck on top, turning round and round.', p); }
}
function fell(W, d, text) { d.dead = W.year; W.lastIdol = W.year; for (const [c, r] of W.G.ring(d.cell, 3)) { W.h[c] = clamp(Math.max(W.h[c], .05) + (1 - r / 4) * .5, -1, .95); W.dirty.add(c); } for (const v of live(W)) if (v.cell === d.cell) { v.pop *= .7; } note(W, 'miracle', text, people(W, d.p)); }
function idolYear(W, L, ps) {
  const d = S.idolAlive(W);
  if (d) { if (W.year - d.y > (d.tame ? 170 : 110)) fell(W, d, d.tame ? 'The idol lay down one evening and did not get up. They planted trees on it. Everyone agrees that it was only ever trying to be you.' : 'The idol has stopped. It ran out of whatever it was. Nobody goes near it for a year, and then somebody opens a cafe.'); return; }
  if ((W.idolN | 0) < 4 && W.year - (W.lastIdol || 0) > 110) { const v = L.find(v => !v.dead && v.temple >= 3 && v.pop > 90 && people(W, v.p).tech >= 1.6); if (v && chance(W, .07)) wake(W, people(W, v.p), v); }
}

/* ---------- a glass of their own ---------- */
function innerYear(W, L) {
  if (W.inner) { const v = W.villages.find(q => q.id === W.inner.v); if (!v || v.dead) { const u = L.filter(q => !q.dead).sort((a, b) => b.pop - a.pop)[0]; if (u) { W.inner.v = u.id; W.dirtyV = (W.dirtyV | 0) + 1; note(W, 'life', `The glass has been carried to ${u.name} in a blanket. Whatever is in it did not stop.`, people(W, u.p), u); } } return; }
  const v = L.filter(q => !q.dead && people(W, q.p).tech >= 5.2).sort((a, b) => b.pop - a.pop)[0];
  if (v && !W.offline && chance(W, .12)) S.makeInner(W, v);
}
S.makeInner = (W, v) => {
  const p = people(W, v.p), s = saint(W, p, v, 'made the little glass'); W.inner = { v: v.id, y: Math.floor(W.year), id: null, by: s.name }; W.dirtyV = (W.dirtyV | 0) + 1;
  note(W, 'find', `${s.name} of ${v.name} has made a small glass, the size of a door. Something round is turning behind it. There are fires on it, very small. ${s.name} put a thumb on the glass and has not spoken since. You could look.`, p, v, { title: 'A glass of their own' });
};
S.createInner = function (G, W, seed) {
  const v = W.villages.find(q => q.id === W.inner.v), p = people(W, v.p), C = S.create(G, seed);
  C.depth = (W.depth | 0) + 1; C.parent = { name: W.name, town: v.name, people: p.name, by: W.inner.by }; C.dived = { ...C.acts }; C.divedAt = 0;
  note(C, 'birth', `Far above them, in ${v.name}, ${p.name} are crowded round a glass, breathing on it. Above ${p.name} there is you. ${C.depth > 1 ? `That makes ${C.depth + 1} skies.` : 'That makes two skies.'} Nobody here has been told.`);
  return C;
};
// What you did down there is felt one floor up.
S.climb = function (W, C) {
  const v = W.villages.find(q => q.id === W.inner?.v && !q.dead) || live(W)[0]; if (!v) return; const p = people(W, v.p), was = C.dived || {}, did = {}; let top = null, n = 0;
  for (const k in C.acts) { did[k] = C.acts[k] - (was[k] || 0); n += did[k]; if (did[k] > 0 && (!top || did[k] > did[top])) top = k; }
  const yrs = Math.min(40, Math.floor((C.year - (C.divedAt || 0)) / 10)); C.dived = { ...C.acts }; C.divedAt = C.year;
  W.offline = true; for (let i = 0; i < yrs * 4; i++) S.step(W); W.offline = false; W.lastAct = W.year;
  if (n) {
    let c = v.cell; for (let i = 0; i < 3; i++) c = W.G.nb[c][i % W.G.nb[c].length];
    if (top !== 'mark') for (let i = 0; i < 5; i++) S.brush(W, top, c); else for (const [q] of W.G.ring(c, 1)) S.brush(W, 'mark', q);
    note(W, 'find', `They watched you through the little glass at ${v.name}. ${n === 1 ? 'One thing' : n + ' things'} happened to ${C.name}, mostly ${{ rain: 'rain', life: 'growing', fire: 'fire', land: 'hills', sea: 'drowning', mark: 'writing' }[top]}, and then the same thing happened here, outside the window. ${top === 'fire' || top === 'sea' ? 'They have put a cloth over the glass.' : 'They have stopped tapping on it for fun.'}`, p, v, { title: 'It came through' });
    law(W, p, top === 'fire' || top === 'sea' ? 'What is done to the small is done to us.' : 'We are somebody\'s sky. Behave.', `Learned at the little glass in ${v.name}, year ${Math.floor(W.year)}.`, 'inner', { gloss: T.speak(p.lang, { s: 'we', v: 'be', o: 'sky' }) });
  }
  if (C.ending === 2 && !C.emerged) {
    C.emerged = 1; const from = C.peoples.filter(q => alive(C, q)).sort((a, b) => b.tech - a.tech)[0]; let c = -1; for (const [q, d] of W.G.ring(v.cell, 12)) if (d > 4 && W.h[q] > .03 && W.h[q] < .45 && live(W).every(u => W.G.dot2(u.cell, q) < .989)) { c = q; break; }
    if (from && c >= 0) { const q = addPeople(W, from.lang); Object.assign(q, { name: from.name, god: from.god, seen: true, mood: from.mood, tech: Math.max(0, p.tech - .5), glyph: from.glyph, laws: from.laws.slice(-6).map(l => ({ ...l, id: W.next++ })) }); const u = addVillage(W, q, c, 40);
      note(W, 'find', `At dusk the little glass in ${v.name} opened from the inside. ${q.name}, of ${C.name}, climbed out one at a time, each no bigger than a spoon, and grew in the air like bread. They have founded ${u.name}. They keep looking at you. They say you are smaller than they expected.`, q, u, { title: 'They climbed out' }); }
  }
};
// The phone was turned on its side.
// Somebody moved the sun. how: 'back', 'jump' or 'stuck'.
S.heavens = function (W, how) {
  if (W.heavy !== undefined && W.year - W.heavy < 9) return; W.heavy = W.year; W.suns = (W.suns | 0) + 1; const v = pick(W, live(W)); if (!v) return; const p = people(W, v.p);
  note(W, how === 'stuck' ? 'wrath' : 'faith', fresh(W, {
    back: [`The sun went backwards. In ${v.name} they ate breakfast again, to be safe.`, `The day ran the wrong way. A baker in ${v.name} watched the bread become dough and has retired.`, `The shadows walked home early. ${v.name} has asked whether yesterday still counts.`],
    jump: [`The afternoon did not happen. ${v.name} would like it back.`, `The sun crossed the sky in one breath. Every rooster in ${v.name} has lost its voice.`, `It was morning, and then it was not. ${v.name} is paying its workers for the day anyway, after some shouting.`],
    stuck: [`The sun has stopped. ${v.name} has run out of names for this hour.`, `The sky is holding its breath. In ${v.name} nobody knows when to go to bed, so nobody has.`, `The shadows have not moved in ${v.name}. Children have drawn around them.`] }[how]), p, v);
  if (W.suns === 1) for (const q of W.peoples) if (q.seen && alive(W, q)) law(W, q, 'The day is as long as it is wanted. Finish your work early.', `The sun was moved by hand, year ${Math.floor(W.year)}.`, 'sun', { gloss: T.speak(q.lang, { s: 'sky', v: 'turn' }) });
};
S.tilt = function (W, wide) {
  W.tilts = (W.tilts | 0) + 1; const v = pick(W, live(W)), p = people(W, v.p);
  if (W.tilts === 1) { note(W, 'wrath', `The sky fell onto its side. It is wide now. Every cup in ${v.name} slid off every table, and all the goats are in one corner.`, p, v); for (const q of W.peoples) if (q.seen && alive(W, q)) law(W, q, 'The sky has two shapes, tall and wide. Hold on to something.', `The first turning, year ${Math.floor(W.year)}.`, 'tilt', { gloss: T.speak(q.lang, { s: 'sky', v: 'turn' }) }); }
  else if (W.tilts < 12) note(W, 'faith', wide ? `The sky has lain down again. ${v.name} have nailed the furniture to the floor and are quite smug.` : `The sky stood back up. In ${v.name} somebody clapped.`, p, v);
};
// Then something rains on you.
S.youLearn = (W, r) => { W.you = { rite: r, y: Math.floor(W.year), n: 1 }; note(W, 'find', `Something above the hand has moved. It rained, and the hand had not done it. ${live(W)[0].name} watched the hand look up. "Oh," they said. "It has one too."`, people(W, live(W)[0].p), live(W)[0], { title: 'It has one too' }); };

/* ---------- keeping ---------- */
const ARR = ['h', 'wet', 'wet0', 'tree', 'scorch', 'etch'];
const enc = a => { const q = new Uint8Array(a.length * 2), d = new DataView(q.buffer); for (let i = 0; i < a.length; i++) d.setInt16(i * 2, Math.round(clamp(a[i], -2, 2) * 16000), true); let s = ''; for (let i = 0; i < q.length; i += 8192) s += String.fromCharCode.apply(null, q.subarray(i, i + 8192)); return btoa(s); };
const dec = s => { const b = atob(s), n = b.length >> 1, a = new Float32Array(n); for (let i = 0; i < n; i++) { let v = b.charCodeAt(i * 2) | b.charCodeAt(i * 2 + 1) << 8; if (v > 32767) v -= 65536; a[i] = v / 16000; } return a; };
S.pack = (W, noLog) => { const o = { ...W }; for (const k of ARR) o[k] = enc(W[k]); if (noLog) { o.log = null; o.logN = W.log.length; } return JSON.stringify(o); };
S.unpack = (text, G) => {
  const o = JSON.parse(text);
  if (!o || o.v !== 1 || !Array.isArray(o.villages) || !Array.isArray(o.peoples) || !Array.isArray(o.log || [])) throw Error('This file is not a world.');
  for (const k of ARR) { o[k] = dec(o[k]); if (o[k].length !== G.n) throw Error('This world is damaged and cannot be opened.'); }
  return S.attach(o, G);
};
// Time that passed while the phone was in a pocket: a year a minute, never more than 240.
S.yearsFor = ms => Math.min(240, Math.floor(ms / 60000));
}
