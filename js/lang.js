// Every people speaks a real, consistent little language. When a people splits, the sounds shift.
{
const T = globalThis.T = globalThis.T || {};

T.hash = s => { let h = 2166136261; for (const c of String(s)) { h ^= c.codePointAt(0); h = Math.imul(h, 16777619); } return h >>> 0; };
T.rng = seed => { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
const pick = (r, a) => a[Math.floor(r() * a.length)];

const ONSETS = [
  ['m', 'n', 'l', 'v', 'r', 'th', 's', 'h', 'y'], ['k', 't', 'g', 'd', 'kr', 'z', 'r', 'b', 'sk'],
  ['p', 't', 'k', 'm', 'n', 'w', 'l', 'h'], ['sh', 'ch', 'j', 'l', 'n', 'm', 'ts', 'y'], ['b', 'd', 'g', 'mb', 'nd', 'l', 's', 'w', 'f']];
const VOWELS = [['a', 'e', 'i', 'o', 'u'], ['a', 'i', 'u'], ['a', 'e', 'o', 'ai'], ['o', 'u', 'e', 'ei'], ['i', 'a', 'ae', 'o']];
const CODAS = [['', '', 'n', 'l', 'r'], ['', 'k', 'r', 'z', 'n', 'th'], ['', '', '', ''], ['', 'ng', 'n', ''], ['', '', 'm', 'sh', 's']];
const SHIFTS = [['p', 'f'], ['t(?!h|s)', 'd'], ['k(?!h)', 'g'], ['(?<![sctz])h', ''], ['s(?!h|k)', 'sh'], ['b', 'v'], ['d', 'z'], ['r', 'l'], ['l', 'r'], ['a(?!i|e)', 'o'], ['e(?!i)', 'i'], ['o', 'u'], ['u', 'o'], ['th', 'f'], ['v', 'w'], ['g', 'h']];

T.newLang = r => ({ s: Math.floor(r() * 1e9), o: Math.floor(r() * 5), v: Math.floor(r() * 5), c: Math.floor(r() * 5), w: pick(r, ['SOV', 'SVO', 'VSO', 'OSV']), sh: [] });
T.driftLang = (L, r) => {
  const all = SHIFTS.map((_, i) => i).filter(i => !L.sh.includes(i));
  return { ...L, sh: [...L.sh, pick(r, all), pick(r, all)].slice(-6), w: r() < .25 ? pick(r, ['SOV', 'SVO', 'VSO', 'OSV']) : L.w };
};
const raw = (L, r, syl) => {
  let s = '';
  for (let i = 0; i < syl; i++) s += (i || r() < .8 ? pick(r, ONSETS[L.o]) : '') + pick(r, VOWELS[L.v]) + (i === syl - 1 ? pick(r, CODAS[L.c]) : '');
  return s;
};
const shift = (L, w) => {
  for (const i of L.sh) w = w.replace(new RegExp(SHIFTS[i][0], 'g'), SHIFTS[i][1]);
  return w.replace(/(.)\1\1+/g, '$1$1') || 'a';
};
const cap = s => s[0].toUpperCase() + s.slice(1);
T.word = (L, meaning) => { const r = T.rng(T.hash(meaning) ^ L.s); r(); return shift(L, raw(L, r, r() < .35 ? 1 : 2)); };
T.nameIn = (L, r) => cap(shift(L, raw(L, r, r() < .7 ? 2 : 3)));
T.speak = (L, { s, v, o }) => {
  const w = { S: s, V: v, O: o };
  const out = [...L.w].map(k => w[k]).filter(Boolean).flatMap(x => x.split(' ')).map(x => T.word(L, x)).join(' ');
  return cap(out) + '.';
};
T.cap = cap;
}
