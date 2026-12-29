// The hours. One row per moment of the day; everything between is a blend of its two neighbours.
{
const T = globalThis.T, X = THREE;
//        hour  sky, from the glow outward                       light      how much  from above  from below  haze       stars  exposure
const ROWS = [
  [0,    ['#40528f', '#28336d', '#191b48', '#0d0b26'], '#a9c0ff', .62, '#5b74c4', '#2b1d4a', '#5b7bd0', 1,   1.3],
  [4.5,  ['#4a5695', '#303572', '#1f1d4d', '#110d2c'], '#a9c0ff', .56, '#5b6fbe', '#2f1d4c', '#6a7bd0', 1,   1.28],
  [5.3,  ['#d98a90', '#84578f', '#443a7c', '#211c52'], '#ff9f86', .02, '#8d78c0', '#3a2250', '#c98ab0', .45, 1.22],
  [6.3,  ['#ffd2a8', '#ff9a84', '#d4628c', '#6f4590'], '#ffa86e', 2.2, '#eeb0c0', '#4a2858', '#ff9a78', .06, 1.08],
  [8.5,  ['#fff0cf', '#ffd2a6', '#f9a889', '#e48680'], '#ffdcb0', 3,   '#ffd0b4', '#5a3060', '#ffb98a', 0,   1],
  [12,   ['#fffbea', '#d9f1e6', '#94d6d6', '#58b0c2'], '#fff0d6', 2.9, '#b9d3e4', '#5c4c50', '#8fa79c', 0,   .84],
  [15,   ['#fff0c8', '#ffd69a', '#f8a978', '#e57f67'], '#ffe6bd', 3.3, '#ffd0b0', '#5d3458', '#ffc690', 0,   1],
  [17.4, ['#ffd9a0', '#fba46c', '#f0704f', '#dc5449'], '#ffb06a', 3.1, '#ffb596', '#582a58', '#ff9f60', 0,   1.02],
  [18.7, ['#ffb070', '#f26a50', '#b63a62', '#5b2566'], '#ff8446', 2.3, '#f09aae', '#46225a', '#ff7448', .12, 1.1],
  [19.6, ['#e0708a', '#8b4286', '#452a6c', '#1f1744'], '#ff8a60', .02, '#8a70b8', '#352052', '#c070a0', .5,  1.22],
  [20.7, ['#4a5695', '#2d3470', '#1c1c4a', '#0f0c29'], '#a9c0ff', .56, '#5b74c4', '#2b1d4a', '#6080d0', 1,   1.3]].map(r => ({ h: r[0], sky: r[1].map(T.shade.lin), key: T.shade.lin(r[2]), k: r[3], up: T.shade.lin(r[4]), dn: T.shade.lin(r[5]), haze: T.shade.lin(r[6]), star: r[7], ex: r[8] }));
const C = () => new X.Color();
T.makeSky = () => {
  const s = { h: 16.4, sky: [C(), C(), C(), C()], key: C(), k: 1, up: C(), dn: C(), haze: C(), star: 0, ex: 1, sun: new X.Vector3(), light: new X.Vector3(), moon: 0 };
  s.set = h => {
    h = ((h % 24) + 24) % 24; s.h = h; let i = ROWS.length - 1; while (ROWS[i].h > h) i--; const a = ROWS[i], b = ROWS[(i + 1) % ROWS.length], span = (b.h || 24) - a.h; let t = (h - a.h) / span; t = t * t * (3 - 2 * t);
    for (let j = 0; j < 4; j++) s.sky[j].lerpColors(a.sky[j], b.sky[j], t); for (const k of ['key', 'up', 'dn', 'haze']) s[k].lerpColors(a[k], b[k], t); for (const k of ['k', 'star', 'ex']) s[k] = a[k] + (b[k] - a[k]) * t;
    // You are always at noon's end of the sky: the sun comes from your left, passes behind your shoulder, and sets behind the world.
    const w = (h - 6) / 12 * Math.PI; s.sun.set(-Math.cos(w), .42 + .16 * Math.max(0, Math.sin(w)), Math.sin(w) * .95).normalize();
    const day = h > 5.3 && h < 19.6; s.moon = day ? -1 : ((h < 12 ? h + 24 : h) - 19.6) / 9.7; if (day) s.light.copy(s.sun); else s.light.set(.75 - s.moon * 1.5, .55, .62).normalize(); return s;
  };
  return s.set(16.4);
};
T.hourName = h => h < 4.5 ? 'Dead of night' : h < 5.6 ? 'Before dawn' : h < 7.3 ? 'Dawn' : h < 11 ? 'Morning' : h < 13.5 ? 'Noon' : h < 16.3 ? 'Afternoon' : h < 18 ? 'Golden hour' : h < 19.1 ? 'Sunset' : h < 20.4 ? 'Dusk' : 'Night';
}
