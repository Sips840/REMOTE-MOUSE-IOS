// node test/sim.test.js : plays whole histories without a screen and checks they hold together.
require('../js/geo.js'); require('../js/lang.js'); require('../js/sim.js');
const assert = require('assert'), { S } = T, G = T.makeGeo(5);
assert.equal(G.n, 10242);
assert.equal(G.nearest(...[7, 8, 9].map((_, k) => G.pos[4321 * 3 + k])), 4321);
const verbose = process.argv.includes('-v');
const facts = { w: 393, h: 852, fps: 60, awayHours: 9, time: '21:14' };
let endings = 0;
for (const mode of ['kind', 'cruel', 'absent', 'kind', 'mixed']) for (const seed of [11, 2024, 777]) {
  let W = S.create(G, seed + mode.length), t0 = Date.now(), end = 0, r = T.rng(seed);
  for (let i = 0; i < 1400 * 4 && !end; i++) {
    S.step(W);
    if (mode !== 'absent' && i % 40 === 0) {
      const L = S.live(W), pr = L.find(v => v.need), v = pr && mode !== 'cruel' ? pr : L[Math.floor(r() * L.length)];
      const kind = mode === 'cruel' ? (r() < .7 ? 'fire' : 'sea') : pr ? pr.need : ['rain', 'life', 'mark', 'land', mode === 'mixed' ? 'fire' : 'life'][Math.floor(r() * 5)];
      let c = v.cell; if (kind === 'fire' && mode !== 'cruel') for (let k = 0; k < 3; k++) c = G.nb[c][0];
      if (kind === 'sea') for (let k = 0; k < 4; k++) c = G.nb[c][1];
      for (let k = 0; k < 6; k++) S.brush(W, kind, c);
      S.gesture(W, { kind, cells: [c], secs: 1, hour: 21, side: .8, glyph: kind === 'mark' ? [[0, 0], [1, 1]] : null });
    }
    if (i % 400 === 0) S.whisper(W, S.live(W)[0], 'Be kind to strangers and share your food');
    if (i % 8 === 0) { const d = S.discover(W, facts); if (d && d.launch) { end = Math.floor(W.year); S.answer(W, d.p, d.v, 'yes'); endings++; } }
    if (i % 1000 === 0) { const s = S.pack(W); W = S.unpack(s, G); assert.equal(S.pack(W), s, 'save must round trip'); }
    assert(S.live(W).length > 0, 'the world must never be empty');
    for (const v of S.live(W)) assert(isFinite(v.pop) && v.pop >= 0);
  }
  for (const e of W.log) { assert(!/undefined|NaN|\{\w\}|,\.|\u2014/.test(e.x), e.x); }
  for (const p of W.peoples) for (const l of p.laws) assert(!/undefined|NaN|\u2014/.test(l.text + l.why + l.gloss), JSON.stringify(l));
  console.log(mode.padEnd(7), 'seed', seed, 'end', end, 'pop', Math.round(S.pop(W)), 'villages', S.live(W).length, 'peoples', W.peoples.filter(p => S.alive(W, p)).length + '/' + W.peoples.length, 'log', W.log.length, 'heard', W.prayersHeard, 'missed', W.prayersMissed, 'KB', Math.round(S.pack(W).length / 1024), (Date.now() - t0) + 'ms');
  if (verbose && seed === 11) { for (const e of W.log.slice(0, 70)) console.log('  ', e.y, e.t, e.x); for (const p of W.peoples.filter(p => S.alive(W, p))) console.log(p.name, S.godName(p), p.mood.toFixed(2), p.laws.map(l => '\n     ' + l.text + ' [' + l.gloss + ']').join('')); }
}
assert(endings >= 9, 'most watched worlds should reach the glass, got ' + endings);
console.log('all histories hold together');
