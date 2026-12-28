// The shape of the world: a subdivided icosahedron whose vertices are the cells people live on.
{
const T = globalThis.T = globalThis.T || {};

T.makeGeo = function (levels = 5) {
  const p = (1 + Math.sqrt(5)) / 2;
  const v = [];
  const add = (x, y, z) => { const l = Math.hypot(x, y, z); v.push([x / l, y / l, z / l]); return v.length - 1; };
  [[-1, p, 0], [1, p, 0], [-1, -p, 0], [1, -p, 0], [0, -1, p], [0, 1, p], [0, -1, -p], [0, 1, -p], [p, 0, -1], [p, 0, 1], [-p, 0, -1], [-p, 0, 1]].forEach(a => add(...a));
  let f = [[0, 11, 5], [0, 5, 1], [0, 1, 7], [0, 7, 10], [0, 10, 11], [1, 5, 9], [5, 11, 4], [11, 10, 2], [10, 7, 6], [7, 1, 8], [3, 9, 4], [3, 4, 2], [3, 2, 6], [3, 6, 8], [3, 8, 9], [4, 9, 5], [2, 4, 11], [6, 2, 10], [8, 6, 7], [9, 8, 1]];
  for (let i = 0; i < levels; i++) {
    const mids = new Map(), out = [];
    const mid = (a, b) => {
      const k = a < b ? a * 1e6 + b : b * 1e6 + a;
      if (!mids.has(k)) mids.set(k, add(v[a][0] + v[b][0], v[a][1] + v[b][1], v[a][2] + v[b][2]));
      return mids.get(k);
    };
    for (const [a, b, c] of f) {
      const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
      out.push([a, ab, ca], [b, bc, ab], [c, ca, bc], [ab, bc, ca]);
    }
    f = out;
  }
  const n = v.length, pos = new Float32Array(n * 3), nb = Array.from({ length: n }, () => []), cf = Array.from({ length: n }, () => []);
  v.forEach((a, i) => pos.set(a, i * 3));
  f.forEach((t, fi) => t.forEach((a, k) => {
    cf[a].push(fi);
    const b = t[(k + 1) % 3];
    if (!nb[a].includes(b)) nb[a].push(b);
    if (!nb[b].includes(a)) nb[b].push(a);
  }));
  const dot = (i, x, y, z) => pos[i * 3] * x + pos[i * 3 + 1] * y + pos[i * 3 + 2] * z;
  const G = {
    n, pos, nb, cf, faces: f,
    dot2: (a, b) => dot(a, pos[b * 3], pos[b * 3 + 1], pos[b * 3 + 2]),
    // Walk downhill over neighbours to the closest cell; the mesh is convex so this never gets stuck.
    nearest(x, y, z, from = 0) {
      let c = from, d = dot(c, x, y, z);
      for (;;) {
        let best = c;
        for (const m of nb[c]) { const e = dot(m, x, y, z); if (e > d) { d = e; best = m; } }
        if (best === c) return c;
        c = best;
      }
    },
    ring(c, r) {
      const seen = new Map([[c, 0]]);
      let front = [c];
      for (let d = 1; d <= r; d++) {
        const next = [];
        for (const a of front) for (const m of nb[a]) if (!seen.has(m)) { seen.set(m, d); next.push(m); }
        front = next;
      }
      return [...seen];
    },
    // A* with a caller supplied cost per cell (Infinity means impassable).
    path(a, b, cost, limit = 4000) {
      const g = new Map([[a, 0]]), from = new Map(), heap = [[0, a]];
      const hx = c => Math.acos(Math.min(1, G.dot2(c, b))) * 26;
      const push = x => { heap.push(x); let i = heap.length - 1; while (i && heap[(i - 1) >> 1][0] > heap[i][0]) { const j = (i - 1) >> 1; [heap[i], heap[j]] = [heap[j], heap[i]]; i = j; } };
      const pop = () => {
        const top = heap[0], e = heap.pop();
        if (heap.length) {
          heap[0] = e; let i = 0;
          for (;;) { let l = 2 * i + 1, m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (++l < heap.length && heap[l][0] < heap[m][0]) m = l; if (m === i) break; [heap[i], heap[m]] = [heap[m], heap[i]]; i = m; }
        }
        return top;
      };
      const done = new Set();
      while (heap.length && limit--) {
        const c = pop()[1];
        if (c === b) { const out = [c]; let k = c; while (from.has(k)) out.push(k = from.get(k)); return out.reverse(); }
        if (done.has(c)) continue;
        done.add(c);
        for (const m of nb[c]) {
          const w = m === b ? 1 : cost(m);
          if (w === Infinity) continue;
          const d = g.get(c) + w;
          if (d < (g.get(m) ?? Infinity)) { g.set(m, d); from.set(m, c); push([d + hx(m), m]); }
        }
      }
      return null;
    }
  };
  return G;
};
}
