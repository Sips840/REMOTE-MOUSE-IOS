// Draws the world. Reads the simulation, never changes it.
{
const T = globalThis.T, { S } = T, X = THREE;
const PAL = { deep: '#0b4f66', shelf: '#2a9d9d', sand: '#f6d9a0', dry: '#e9b45f', grass: '#a8bf4a', lush: '#4f9a4a', rock: '#a98272', high: '#cdb3a6', snow: '#fff6ea', ash: '#3a2630', mark: '#ff2f6e' };
for (const k in PAL) PAL[k] = new X.Color(PAL[k]);
const PLUM = 0x3b1838;

T.makePlanet = function (canvas, G) {
  const gl = new X.WebGLRenderer({ canvas, antialias: true, alpha: true, preserveDrawingBuffer: false, powerPreference: 'high-performance' });
  gl.setClearColor(0, 0);
  const scene = new X.Scene(), cam = new X.PerspectiveCamera(32, 1, .1, 60), globe = new X.Group();
  scene.add(globe);
  const sunDir = new X.Vector3(-.62, .6, .62).normalize();
  const sun = new X.DirectionalLight(0xfff0d8, 1.0); sun.position.copy(sunDir).multiplyScalar(10); scene.add(sun);
  scene.add(new X.HemisphereLight(0xffd2b4, 0x6a3560, .66));
  const F = G.faces, nF = F.length;

  /* land */
  const pos = new Float32Array(nF * 9), col = new Float32Array(nF * 9);
  const lg = new X.BufferGeometry();
  lg.setAttribute('position', new X.BufferAttribute(pos, 3)); lg.setAttribute('color', new X.BufferAttribute(col, 3));
  const flat = o => new X.MeshLambertMaterial({ flatShading: true, ...o });
  globe.add(new X.Mesh(lg, flat({ vertexColors: true })));
  /* sea */
  const og = new X.IcosahedronGeometry(1, 22), seaM = new X.MeshPhongMaterial({ color: 0x1b98a2, transparent: true, opacity: .74, shininess: 240, specular: 0x2c241d, flatShading: true }), sea = new X.Mesh(og, seaM), swell = { value: 0 };
  seaM.onBeforeCompile = s => { s.uniforms.swell = swell; s.vertexShader = 'uniform float swell;\n' + s.vertexShader.replace('#include <begin_vertex>', 'vec3 transformed = position * (1. + .0022 * sin(position.x * 19. + swell) * cos(position.z * 17. - swell * .8));'); };
  globe.add(sea);
  /* rim of air */
  const air = new X.Mesh(new X.SphereGeometry(1.17, 48, 32), new X.ShaderMaterial({ transparent: true, side: X.BackSide, depthWrite: false, uniforms: { s: { value: sunDir } },
    vertexShader: 'varying vec3 n;varying vec3 p;void main(){n=normalize(normalMatrix*normal);vec4 q=modelViewMatrix*vec4(position,1.);p=normalize(q.xyz);gl_Position=projectionMatrix*q;}',
    fragmentShader: 'varying vec3 n;varying vec3 p;uniform vec3 s;void main(){float e=clamp(dot(n,p),0.,1.);float a=smoothstep(0.,.52,e);float l=.35+.65*smoothstep(-.6,.8,dot(-n,-s));gl_FragColor=vec4(mix(vec3(1.,.72,.5),vec3(1.,.95,.8),l),a*a*.75*l);}' }));
  scene.add(air);

  const elev = h => 1 + (h > 0 ? .004 + h * .17 : h * .09);
  const tmp = new X.Color(), cA = new X.Color();
  function paint(W, fi) {
    const f = F[fi]; let h = 0, w = 0, t = 0, s = 0, e = 0, y = 0;
    for (const c of f) { h += W.h[c]; w += W.wet[c]; t += W.tree[c]; s += W.scorch[c]; e = Math.max(e, Math.min(1, W.etch[c])); y += G.pos[c * 3 + 1]; }
    h /= 3; w /= 3; t /= 3; s /= 3; y = Math.abs(y / 3);
    const o = fi * 9, j = ((fi * 7919) % 97) / 97 - .5;
    if (h <= 0) tmp.copy(PAL.shelf).lerp(PAL.deep, Math.min(1, -h * 3.2));
    else {
      const temp = 1 - Math.pow(y, 2.2);
      if (h < .028) tmp.copy(PAL.sand);
      else { tmp.copy(PAL.dry).lerp(PAL.grass, Math.min(1, Math.max(0, w * 2 - .3))); tmp.lerp(PAL.lush, Math.min(1, t * .9 + Math.max(0, w - .75))); }
      if (h > .42) tmp.lerp(PAL.rock, Math.min(1, (h - .42) * 5)); if (h > .62) tmp.lerp(PAL.high, Math.min(1, (h - .62) * 5));
      const sn = Math.max((.34 - temp) * 5, (h - .8 + (1 - temp) * .35) * 5); if (sn > 0) tmp.lerp(PAL.snow, Math.min(1, sn));
      if (s > 0) tmp.lerp(PAL.ash, Math.min(.9, s));
      tmp.offsetHSL(0, 0, j * .035);
    }
    if (e > 0) tmp.lerp(PAL.mark, Math.min(.95, e * 1.2));
    for (let k = 0; k < 3; k++) { const c = f[k], r = W.etch[c] > .12 && W.h[c] <= 0 ? 1.007 : elev(W.h[c]); /* a sign drawn on water rises as a reef */ pos[o + k * 3] = G.pos[c * 3] * r; pos[o + k * 3 + 1] = G.pos[c * 3 + 1] * r; pos[o + k * 3 + 2] = G.pos[c * 3 + 2] * r; col[o + k * 3] = tmp.r; col[o + k * 3 + 1] = tmp.g; col[o + k * 3 + 2] = tmp.b; }
  }

  /* things that stand on the land */
  const M = new X.Matrix4(), Q = new X.Quaternion(), Q2 = new X.Quaternion(), V = new X.Vector3(), U = new X.Vector3(0, 1, 0), N = new X.Vector3(), Sc = new X.Vector3();
  const place = (mesh, i, dir, r, sc, spin = 0, sy = sc) => { N.set(dir[0], dir[1], dir[2]).normalize(); Q.setFromUnitVectors(U, N); if (spin) Q.multiply(Q2.setFromAxisAngle(U, spin)); mesh.setMatrixAt(i, M.compose(V.copy(N).multiplyScalar(r), Q, Sc.set(sc, sy, sc))); };
  const inst = (geo, mat, n) => { const m = new X.InstancedMesh(geo, mat, n); m.count = 0; m.frustumCulled = false; m.instanceMatrix.setUsage(X.DynamicDrawUsage); globe.add(m); return m; };
  const up = (g, y) => (g.translate(0, y, 0), g);
  const trees = inst(up(new X.ConeGeometry(.0125, .034, 5), .017), flat({ color: 0xffffff }), 5200);
  const walls = inst(up(new X.BoxGeometry(.0125, .012, .0125), .006), flat({ color: 0xffffff }), 1100);
  const roofs = inst(up(new X.ConeGeometry(.0115, .009, 4, 1).rotateY(Math.PI / 4), .0165), flat({ color: 0xffffff }), 1100);
  const steps = inst(up(new X.CylinderGeometry(.62, 1, .8, 4, 1).rotateY(Math.PI / 4), .4), flat({ color: 0xfff1d8 }), 240);
  const poles = inst(up(new X.CylinderGeometry(.0009, .0009, .05, 4), .025), flat({ color: PLUM }), 60);
  const folk = inst(up(new X.ConeGeometry(.0042, .0125, 5), .006), flat({ color: 0xffffff }), 320);
  const boats = inst(up(new X.OctahedronGeometry(.009).scale(.55, .5, 1.3), .003), flat({ color: 0x5a2d22 }), 48);
  const sails = inst(up(new X.ConeGeometry(.007, .02, 3), .014), flat({ color: 0xffffff }), 48);
  const towers = inst(up(new X.CylinderGeometry(.35, 1, 1, 6), .5), flat({ color: 0xf6e7d2 }), 40);
  const clouds = inst(new X.IcosahedronGeometry(1, 1), new X.MeshLambertMaterial({ color: 0xffffff, transparent: true, opacity: .93, flatShading: true }), 120);
  const flags = new Map();
  const colour = i => S.COLOURS[i % 8];

  /* lamps, only visible on the dark side */
  const LN = 1100, lp = new Float32Array(LN * 3), lampG = new X.BufferGeometry(); lampG.setAttribute('position', new X.BufferAttribute(lp, 3)); lampG.setDrawRange(0, 0);
  const lampM = new X.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { s: { value: sunDir }, z: { value: 6 }, all: { value: 0 } },
    vertexShader: 'uniform vec3 s;uniform float z;uniform float all;varying float a;void main(){vec3 n=normalize(normalMatrix*normalize(position));a=max(all,smoothstep(.12,-.15,dot(n,s)));gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);gl_PointSize=z*(.6+.4*a);}',
    fragmentShader: 'varying float a;void main(){float d=length(gl_PointCoord-.5);gl_FragColor=vec4(1.,.86,.45,a*smoothstep(.5,.05,d));}' });
  const lamps = new X.Points(lampG, lampM); lamps.frustumCulled = false; globe.add(lamps);

  /* everything that falls, rises or burns */
  const PN = 900, pp = new Float32Array(PN * 3).fill(9), pc = new Float32Array(PN * 3), ps = new Float32Array(PN), parts = Array.from({ length: PN }, () => null), pg = new X.BufferGeometry(); let pi = 0;
  pg.setAttribute('position', new X.BufferAttribute(pp, 3)); pg.setAttribute('color', new X.BufferAttribute(pc, 3)); pg.setAttribute('sz', new X.BufferAttribute(ps, 1));
  const pm = new X.ShaderMaterial({ transparent: true, depthWrite: false, vertexColors: true, uniforms: { z: { value: 1 } }, vertexShader: 'attribute float sz;uniform float z;varying vec3 c;void main(){c=color;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);gl_PointSize=sz*z;}', fragmentShader: 'varying vec3 c;void main(){float d=length(gl_PointCoord-.5);gl_FragColor=vec4(c,smoothstep(.5,.38,d));}' });
  const points = new X.Points(pg, pm); points.frustumCulled = false; globe.add(points);
  const emit = (dir, r, vr, life, c, size, spread = .06, side = 0) => { const p = parts[pi] = { d: [dir[0] + (Math.random() - .5) * spread, dir[1] + (Math.random() - .5) * spread, dir[2] + (Math.random() - .5) * spread], r, vr, t: life, T: life, s: size, w: [(Math.random() - .5) * side, (Math.random() - .5) * side, (Math.random() - .5) * side] }; const l = Math.hypot(...p.d); p.d = p.d.map(x => x / l); cA.set(c); pc.set([cA.r, cA.g, cA.b], pi * 3); pg.attributes.color.needsUpdate = true; pi = (pi + 1) % PN; };
  const cellDir = c => [G.pos[c * 3], G.pos[c * 3 + 1], G.pos[c * 3 + 2]];

  /* praying rings */
  const ringG = new X.RingGeometry(.9, 1, 40), rings = Array.from({ length: 6 }, () => { const m = new X.Mesh(ringG, new X.MeshBasicMaterial({ color: 0xffffff, transparent: true, side: X.DoubleSide, depthWrite: false })); m.visible = false; globe.add(m); return m; });
  const rocket = new X.Group(); rocket.visible = false; scene.add(rocket);
  { const b = new X.Mesh(up(new X.CylinderGeometry(.016, .02, .08, 8), .04), flat({ color: 0xfff6ea })), n = new X.Mesh(up(new X.ConeGeometry(.016, .035, 8), .097), flat({ color: 0xff2f6e })), f = new X.Mesh(up(new X.ConeGeometry(.034, .03, 3), .012), flat({ color: 0xff2f6e })); rocket.add(b, n, f); }

  /* the idol: a thumb the size of a mountain, with legs */
  const idol = new X.Group(), idolIn = new X.Group(), legs = []; idol.visible = false; globe.add(idol); idol.add(idolIn);
  {
    const prof = [[.0, .0], [.046, .004], [.054, .03], [.05, .06], [.052, .085], [.056, .112], [.05, .138], [.034, .156], [.014, .165], [.0, .167]].map(p => new X.Vector2(...p)), g = new X.LatheGeometry(prof, 14), a = g.attributes.position;
    for (let i = 0; i < a.count; i++) { const y = a.getY(i); a.setZ(i, a.getZ(i) * .84 - Math.pow(y / .167, 2) * .022); } // it leans back, as thumbs do
    const skin = flat({ color: 0xf0a37c, emissive: 0x74402c }), body = new X.Mesh(g, skin), nail = new X.Mesh(new X.SphereGeometry(.034, 10, 8), flat({ color: 0xffeeda, emissive: 0x7a6656 })); body.position.y = .034; nail.scale.set(.92, 1.25, .34); nail.position.set(0, .156, .026); nail.rotation.x = -.2; idolIn.add(body, nail);
    for (const y of [.082, .09, .118]) { const c = new X.Mesh(new X.TorusGeometry(.0515, .0016, 4, 18, 2.4), flat({ color: 0xc46a50 })); c.rotation.set(Math.PI / 2, 0, .37); c.scale.y = .84; c.position.set(0, y, -.002); idolIn.add(c); }
    for (const s of [-1, 1]) { const l = new X.Group(), t = new X.Mesh(up(new X.CylinderGeometry(.011, .009, .042, 7), -.021), skin), f = new X.Mesh(new X.BoxGeometry(.02, .01, .034), flat({ color: PLUM })); f.position.set(0, -.042, .007); l.add(t, f); l.position.set(s * .024, .044, 0); idolIn.add(l); legs.push(l); }
  }
  const sash = new X.Mesh(new X.CylinderGeometry(.0535, .0545, .012, 14, 1, true), flat({ color: 0xffffff, side: X.DoubleSide })); sash.scale.z = .86; sash.position.y = .062; idolIn.add(sash);
  const head = new X.Vector3(0, 0, 1);
  /* the glass they made: a black slab with a world turning in it */
  const slab = new X.Group(), pea = new X.Mesh(new X.IcosahedronGeometry(.0125, 2), flat({ color: 0x24b3b8, emissive: 0x0c5a60 })), halo = new X.Mesh(new X.PlaneGeometry(.034, .062), new X.MeshBasicMaterial({ color: 0xffb27a })); slab.visible = false; globe.add(slab);
  { const s = new X.Mesh(new X.BoxGeometry(.041, .072, .005), flat({ color: 0x180a1a })), b = halo.clone(); halo.position.z = .0028; b.position.z = -.0028; b.rotation.y = Math.PI; const l = new X.Mesh(new X.IcosahedronGeometry(.0126, 1), flat({ color: 0xa8bf4a })); l.scale.set(.9, 1.02, .7); pea.add(l); slab.add(s, halo, b, pea); slab.scale.setScalar(1.25); }

  let W = null, zoom = 1, aim = 1, dpr = 1, w = 1, h = 1, treeDirty = true, treeAt = 0, vSeen = -1, spin = new X.Vector3(0, .02, 0), held = false, focus = null, cloudSeeds = [], time = 0, lift = 0;
  const treeCells = [];

  const P = {
    gl, globe, cam, sunDir,
    setWorld(world) {
      W = world; for (let i = 0; i < nF; i++) paint(W, i); lg.attributes.position.needsUpdate = lg.attributes.color.needsUpdate = true; W.dirty.clear(); treeDirty = true; treeAt = 0; vSeen = -1;
      lg.computeBoundingSphere(); for (const f of flags.values()) globe.remove(f.h); flags.clear();
      const r = T.rng(W.seed); cloudSeeds = Array.from({ length: 13 }, () => ({ a: r() * 6.28, y: r() * 1.5 - .75, s: .012 + r() * .014, n: 4 + Math.floor(r() * 5), k: r() * 99 }));
      lampM.uniforms.all.value = W.ending ? .55 : 0; rocket.visible = false;
    },
    resize(W2, H2) { w = W2; h = H2; dpr = Math.min(globalThis.devicePixelRatio || 1, 2); gl.setPixelRatio(dpr); gl.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); },
    get zoom() { return aim; }, set zoom(z) { aim = Math.max(1, Math.min(8, z)); },
    set held(x) { held = x; if (x) { spin.set(0, 0, 0); focus = null; } }, set lift(x) { lift = x; },
    drag(dx, dy) { const k = 2.3 / (Math.min(w, h * .62) * .5) / zoom * .62; spin.set(dy * k, dx * k, 0); P.turn(); },
    turn() { const l = spin.length(); if (l > 1e-5) { Q.setFromAxisAngle(V.copy(spin).divideScalar(l), l); globe.quaternion.premultiply(Q).normalize(); } },
    dist() { const half = Math.tan(cam.fov * Math.PI / 360), fit = Math.min(w / h * .5 * .97, .5 * .72); return 1.17 / (half * 2 * fit); },
    // Which cell is under this point of the glass, or -1 for empty sky.
    pick(x, y, last = 0) {
      const o = cam.position, d = V.set(x / w * 2 - 1, 1 - y / h * 2, .5).unproject(cam).sub(o).normalize();
      const b = o.dot(d), c = o.dot(o) - 1.03 * 1.03, q = b * b - c; if (q < 0) return -1;
      d.multiplyScalar(-b - Math.sqrt(q)).add(o).applyQuaternion(Q.copy(globe.quaternion).invert()).normalize();
      return G.nearest(d.x, d.y, d.z, last < 0 ? 0 : last);
    },
    screen(c, r = 1.06) { V.set(...cellDir(c)).applyQuaternion(globe.quaternion); const vis = V.dot(N.copy(cam.position).normalize()); V.multiplyScalar(r).project(cam); return { x: (V.x + 1) * w / 2, y: (1 - V.y) * h / 2, vis }; },
    look(c, z) { focus = { c, t: 0 }; if (z) P.zoom = z; },
    fx(kind, c) {
      const d = cellDir(c), r = elev(Math.max(0, W.h[c]));
      if (kind === 'rain') for (let i = 0; i < 5; i++) emit(d, 1.27 + Math.random() * .04, -.42, .55, i % 3 ? '#e9fbff' : '#0b4f66', 3.2, .24);
      if (kind === 'life') for (let i = 0; i < 4; i++) emit(d, r + .01, .09, 1.3, ['#ff8fb0', '#fff6ea', '#d8f06a'][i % 3], 5, .18, .05);
      if (kind === 'fire') { for (let i = 0; i < 6; i++) emit(d, 1.35 - i * .05, -.9 + i * .1, .4, i % 2 ? '#fff1a8' : '#ff2f6e', 8, .012); for (let i = 0; i < 4; i++) emit(d, r + .01, .14, 1.1, ['#ffd23f', '#ff5a1f', '#3a2630'][i % 3], 7, .07, .04); }
      if (kind === 'land') for (let i = 0; i < 4; i++) emit(d, r, .06, .7, '#e9b45f', 4.5, .16, .12);
      if (kind === 'sea') for (let i = 0; i < 4; i++) emit(d, 1.01, .08, .7, '#d8fbf6', 4.5, .16, .12);
      if (kind === 'mark') for (let i = 0; i < 3; i++) emit(d, r + .01, .05, .7, '#ff2f6e', 5, .03, .06);
    },
    launch(v, done) {
      const from = new X.Vector3(...cellDir(v.cell)); P.look(v.cell, 1); lampM.uniforms.all.value = .8;
      let t = -2.6; P.tick2 = dt => {
        t += dt; if (t < 0) return;
        rocket.visible = true; const a = from.clone().applyQuaternion(globe.quaternion).normalize(), b = cam.position.clone().multiplyScalar(.93).add(V.set(0, cam.position.z * .008, 0)), k = Math.min(1, t / 4.2), e = k * k * k;
        const p = a.clone().multiplyScalar(1.03).lerp(b, e), q = a.clone().multiplyScalar(1.03).lerp(b, Math.min(1, e + .02)); rocket.position.copy(p); rocket.quaternion.setFromUnitVectors(U, q.sub(p).lengthSq() > 1e-9 ? q.normalize() : a); rocket.scale.setScalar(1 + e * .6);
        if (e < .3) { const l = p.clone().applyQuaternion(globe.quaternion.clone().invert()), r = l.length(); for (let i = 0; i < 3; i++) emit([l.x / r, l.y / r, l.z / r], r, -.05, 1.6, i ? '#fff6ea' : '#ffb23f', 6, .015, .02); }
        if (k >= 1) { rocket.visible = false; P.tick2 = null; done(); }
      };
    },
    // One frame. f is how far we are into the next step of the simulation, for smooth walking.
    frame(dt, f) {
      if (!W) return; time += dt; zoom += (aim - zoom) * Math.min(1, dt * 7);
      if (focus) { focus.t += dt; V.set(...cellDir(focus.c)).applyQuaternion(globe.quaternion); N.set(0, aim < 2.2 ? .1 : .02, 1).normalize(); Q.setFromUnitVectors(V, N); Q2.identity().slerp(Q, Math.min(1, dt * 4)); globe.quaternion.premultiply(Q2).normalize(); spin.set(0, 0, 0); if (focus.t > 1.6) focus = null; }
      else if (!held) { spin.multiplyScalar(Math.pow(.04, dt)); if (spin.length() < .0004) spin.set(0, zoom < 1.6 ? .045 * dt : 0, 0); P.turn(); }
      const D = P.dist(), z = 1.02 + (D - 1.02) / zoom; const lean = Math.min(1, Math.max(0, (zoom - 1.7) / 4.5)) * .95, far = z - 1; // Closer in, lean over so houses have walls.
      cam.position.set(0, -Math.sin(lean) * far, 1 + Math.cos(lean) * far); cam.lookAt(0, 0, 1);
      cam.setViewOffset(w, h, 0, h * (.045 + lift), w, h);
      pm.uniforms.z.value = dpr * Math.min(2.6, .75 + zoom * .35); lampM.uniforms.z.value = dpr * (2.2 + zoom * 2.1);
      if (W.dirty.size) {
        const fs = new Set(); let n = 0; for (const c of W.dirty) { for (const q of G.cf[c]) fs.add(q); W.dirty.delete(c); if (++n > 1600) break; }
        for (const q of fs) paint(W, q); lg.attributes.position.needsUpdate = lg.attributes.color.needsUpdate = true; treeDirty = true;
      }
      treeAt -= dt; if (treeDirty && treeAt <= 0) { treeDirty = false; treeAt = .5; P.trees(); }
      if (vSeen !== W.dirtyV) { vSeen = W.dirtyV; P.towns(); } else if ((P.tw = (P.tw || 0) + dt) > 3) { P.tw = 0; P.towns(); }
      P.sw = (P.sw | 0) + 1; swell.value = time;
      /* clouds */
      let n = 0; for (const c of cloudSeeds) { const an = c.a + time * c.s; for (let i = 0; i < c.n; i++) { const u = (i - (c.n - 1) / 2), y = c.y + Math.sin(i * 1.9 + c.k) * .012, r = Math.sqrt(Math.max(.05, 1 - y * y)), q = an + u * .034 / r, s = (.03 + .022 * Math.abs(Math.sin(i * 2.1 + c.k))) * (1 - Math.abs(u) / c.n * .7) * (zoom > 2 ? Math.max(0, 1 - (zoom - 2) * .7) : 1); place(clouds, n++, [Math.cos(q) * r, y, Math.sin(q) * r], 1.225, s, 0, s * .55); } } clouds.count = n; clouds.instanceMatrix.needsUpdate = true;
      /* travellers */
      let m = 0, bn = 0; for (const k of W.walkers) {
        const A = k.path[k.i], B = k.path[Math.min(k.i + 1, k.path.length - 1)], d = [0, 1, 2].map(i => G.pos[A * 3 + i] * (1 - f) + G.pos[B * 3 + i] * f), hh = W.h[A] * (1 - f) + W.h[B] * f, p = S.people(W, k.p); cA.set(colour(p.c));
        if (hh <= .005) { if (bn < 48) { N.set(...d).normalize(); Q.setFromUnitVectors(U, N); V.set(G.pos[B * 3] - G.pos[A * 3], G.pos[B * 3 + 1] - G.pos[A * 3 + 1], G.pos[B * 3 + 2] - G.pos[A * 3 + 2]).applyQuaternion(Q2.copy(Q).invert()); const an = Math.atan2(V.x, V.z); place(boats, bn, d, 1.003, 1.5, an); place(sails, bn, d, 1.003, 1.5, an); sails.setColorAt(bn++, cA); } continue; }
        const cnt = k.k === 'army' ? 9 : k.k === 'settle' ? 5 : 3;
        for (let i = 0; i < cnt && m < 320; i++) { const o = .006 * Math.sqrt(i), g = i * 2.4 + k.id, e = [d[0] + Math.cos(g) * o, d[1] + Math.sin(g) * o, d[2] + Math.sin(g * 1.7) * o]; place(folk, m, e, elev(hh) + Math.abs(Math.sin(time * 9 + i)) * .002, 1.25); folk.setColorAt(m++, cA); }
      }
      /* people outside, praying */
      let rn = 0; for (const v of W.villages) if (!v.dead && v.need && rn < 6) {
        const d = cellDir(v.cell), q = rings[rn++], t = (time * .55 + v.id) % 1; q.visible = true; N.set(...d); q.position.copy(N).multiplyScalar(elev(W.h[v.cell]) + .02); q.quaternion.setFromUnitVectors(V.set(0, 0, 1), N); q.scale.setScalar(.03 + t * .11); q.material.opacity = 1 - t; cA.set(colour(S.people(W, v.p).c));
        V.set(d[1], d[2], d[0]).cross(N).normalize(); const bx = V.clone(), by = N.clone().cross(bx);
        for (let i = 0; i < 12 && m < 320; i++) { const an = i / 12 * 6.283 + time * .5, e = [0, 1, 2].map(j => d[j] + (bx.getComponent(j) * Math.cos(an) + by.getComponent(j) * Math.sin(an)) * .046); place(folk, m, e, elev(W.h[v.cell]) + Math.max(0, Math.sin(time * 6 + i * 1.3)) * .007, 1.35); folk.setColorAt(m++, cA); }
      }
      for (; rn < 6; rn++) rings[rn].visible = false;
      const d = S.idolAlive(W); idol.visible = !!d;
      if (d) {
        const go = d.prev !== d.cell, A = cellDir(d.prev), B = cellDir(d.cell), q = [0, 1, 2].map(i => A[i] * (1 - f) + B[i] * f), hh = Math.max(-.14, W.h[d.prev] * (1 - f) + W.h[d.cell] * f); N.set(...q).normalize();
        if (go) { V.set(B[0] - A[0], B[1] - A[1], B[2] - A[2]); head.lerp(V.normalize(), Math.min(1, dt * 4)); }
        head.addScaledVector(N, -head.dot(N)).normalize(); if (!(head.lengthSq() > .5)) head.set(N.y, N.z, N.x).cross(N).normalize();
        V.copy(N).cross(head); M.makeBasis(V, N, head); idol.quaternion.setFromRotationMatrix(M); idol.position.copy(N).multiplyScalar((hh > 0 ? elev(hh) : 1 + hh * .3) - .002); idol.scale.setScalar(d.size * 1.15);
        const st = time * (d.hp < 3 ? 9 : 5), k = go || d.rest <= 0 ? 1 : .12; legs[0].rotation.x = Math.sin(st) * .7 * k; legs[1].rotation.x = -Math.sin(st) * .7 * k; idolIn.position.y = Math.abs(Math.cos(st)) * .006 * k; idolIn.rotation.z = Math.sin(st) * .07 * k; idolIn.rotation.x = d.tame && !go ? .28 + Math.sin(time * 1.4) * .05 : 0;
        const p = S.people(W, d.p); if (p) sash.material.color.set(colour(p.c));
        if (d.hp < 4 && P.sw % 5 === 0) emit(N.toArray(), 1.1 + Math.random() * .1, .1, 1, Math.random() < .5 ? '#ff5a1f' : '#3a2630', 7, .06, .03);
        if (go && P.sw % 7 === 0) emit(N.toArray(), elev(Math.max(0, hh)), .03, .7, hh > 0 ? '#e9b45f' : '#d8fbf6', 6, .06, .1);
      }
      const iv = W.inner && W.villages.find(v => v.id === W.inner.v && !v.dead); slab.visible = !!iv;
      if (iv) { N.set(...cellDir(iv.cell)); slab.position.copy(N).multiplyScalar(elev(Math.max(0, W.h[iv.cell])) + iv.temple * .0125 + .09 + Math.sin(time * 1.3) * .004); slab.quaternion.setFromUnitVectors(U, N).multiply(Q2.setFromAxisAngle(U, time * .5)); pea.rotation.y = time * 1.7; }
      folk.count = m; boats.count = sails.count = bn; for (const q of [folk, sails, boats]) { q.instanceMatrix.needsUpdate = true; if (q.instanceColor) q.instanceColor.needsUpdate = true; }
      /* smouldering */
      if (P.sw % 4 === 0) { const c = Math.floor(Math.random() * G.n); for (let i = 0; i < 260; i++) { const q = (c + i * 37) % G.n; if (W.scorch[q] > .55 && W.h[q] > 0) { emit(cellDir(q), elev(W.h[q]), .05, 1.4, Math.random() < .5 ? '#ff5a1f' : '#6b4a52', 5, .03, .03); break; } } }
      for (let i = 0; i < PN; i++) { const p = parts[i]; if (!p) continue; p.t -= dt; if (p.t <= 0) { parts[i] = null; pp[i * 3] = 9; ps[i] = 0; continue; } p.r += p.vr * dt; for (let k = 0; k < 3; k++) { p.d[k] += p.w[k] * dt; pp[i * 3 + k] = p.d[k] * Math.max(1, p.r); } ps[i] = p.s * Math.min(1, p.t / p.T * 2); }
      pg.attributes.position.needsUpdate = pg.attributes.sz.needsUpdate = true;
      for (const g of flags.values()) g.m.rotation.y = Math.sin(time * 1.8 + g.k) * .28;
      if (P.tick2) P.tick2(dt);
      gl.render(scene, cam);
    },
    trees() {
      let n = 0; const busy = new Set(); for (const v of W.villages) if (!v.dead) { for (const [m] of G.ring(v.cell, v.pop > 70 ? 2 : 1)) busy.add(m); }
      for (let c = 0; c < G.n && n < 5199; c++) {
        const t = W.tree[c]; if (t < .3 || W.h[c] <= .012 || busy.has(c)) continue;
        const j = T.hash(c), k = t > .62 ? 2 : 1;
        for (let i = 0; i < k; i++) { const a = ((j >> (i * 5)) & 255) / 40, o = i ? .013 : .005, d = [G.pos[c * 3] + Math.cos(a) * o, G.pos[c * 3 + 1] + Math.sin(a) * o, G.pos[c * 3 + 2] + Math.cos(a * 2.1) * o]; place(trees, n, d, elev(W.h[c]) - .002, .42 + t * .46 + (j % 17) / 60, a); cA.set((j + i) % 5 === 0 ? '#e58a3c' : (j + i) % 3 ? '#2f7d52' : '#4c9a45'); trees.setColorAt(n++, cA); }
      }
      trees.count = n; trees.instanceMatrix.needsUpdate = true; if (trees.instanceColor) trees.instanceColor.needsUpdate = true;
    },
    towns() {
      let n = 0, s = 0, t = 0, l = 0, pn = 0; const keep = new Set();
      for (const v of W.villages) {
        if (v.dead) continue; const p = S.people(W, v.p), base = cellDir(v.cell), k = Math.min(30, 3 + Math.floor(v.pop / 13)); N.set(...base); V.set(base[1], base[2], base[0]).cross(N).normalize(); const bx = V.toArray(), by = N.clone().cross(V).toArray();
        cA.set(colour(p.c));
        for (let i = 0; i < k && n < 1099; i++) {
          const a = i * 2.39996 + v.id, o = .026 + .0135 * Math.sqrt(i), d = [0, 1, 2].map(j => base[j] + (bx[j] * Math.cos(a) + by[j] * Math.sin(a)) * o), ln = Math.hypot(...d), c = G.nearest(d[0] / ln, d[1] / ln, d[2] / ln, v.cell); if (W.h[c] <= .004) continue;
          const r = elev(W.h[c]) - .001, tall = p.tech > 5 ? 1 + ((i * 7 + v.id) % 5) * .42 : 1, z = 1.22 + ((i * 13) % 7) * .06;
          place(walls, n, d, r, z, a, z * tall); walls.setColorAt(n, tmp.set(p.tech > 1 ? '#fff1dc' : '#c98d5c')); place(roofs, n, d, r + .012 * z * (tall - 1), z * 1.05, a); roofs.setColorAt(n, cA); n++;
          if (l < LN - 1) { for (let j = 0; j < 3; j++) lp[l * 3 + j] = d[j] / ln * (r + .008 * tall); l++; }
        }
        const R0 = elev(Math.max(0, W.h[v.cell]));
        for (let i = 0; i < v.temple && s < 240; i++) { const z = .0165 * (1 - i * .17) * (1 + v.temple * .07); place(steps, s++, base, R0 - .002 + i * .0125, z, 0, .0165); }
        if (p.tech >= 7.9 && t < 40 && v.temple > 1) place(towers, t++, base, R0 + v.temple * .0125, .007, 0, .05 + (p.tech - 7.9) * .09);
        if (p.seen && pn < 60 && v.temple) {
          const top = R0 + v.temple * .0125 - .004; place(poles, pn++, base, top, 1);
          keep.add(v.id); let g = flags.get(v.id); const sig = p.c + ':' + (p.glyph ? T.hash(JSON.stringify(p.glyph)) : 0);
          if (!g || g.sig !== sig) { if (g) globe.remove(g.h); const m = new X.Mesh(new X.PlaneGeometry(.036, .026).translate(.018, 0, 0), new X.MeshBasicMaterial({ map: P.flagTex(colour(p.c), p.glyph, sig), side: X.DoubleSide })), H = new X.Group(); H.add(m); globe.add(H); g = { m, h: H, sig, k: v.id }; flags.set(v.id, g); }
          g.h.position.copy(N.set(...base)).multiplyScalar(top + .037); g.h.quaternion.setFromUnitVectors(U, N);
        }
      }
      for (const [id, g] of flags) if (!keep.has(id)) { globe.remove(g.h); flags.delete(id); }
      walls.count = roofs.count = n; steps.count = s; towers.count = t; poles.count = pn; lampG.setDrawRange(0, l); lampG.attributes.position.needsUpdate = true;
      for (const q of [walls, roofs, steps, towers, poles]) { q.instanceMatrix.needsUpdate = true; if (q.instanceColor) q.instanceColor.needsUpdate = true; }
    },
    texs: new Map(),
    flagTex(c, glyph, sig) {
      if (P.texs.has(sig)) return P.texs.get(sig);
      const k = document.createElement('canvas'); k.width = 144; k.height = 104; const x = k.getContext('2d'); x.fillStyle = c; x.fillRect(0, 0, 144, 104);
      const light = ['#f2b705', '#e8eef0', '#e77fa8'].includes(c); T.drawGlyph(x, glyph || [[.5, 0], [.5, 1]], 32, 12, 80, light ? '#3b1838' : '#fff6ea', 11);
      const t = new X.CanvasTexture(k); t.anisotropy = 4; P.texs.set(sig, t); return t;
    },
    photo() { const z = zoom, a = aim; zoom = aim = 1; P.frame(0, 0); const c = document.createElement('canvas'); c.width = gl.domElement.width; c.height = gl.domElement.height; c.getContext('2d').drawImage(gl.domElement, 0, 0); zoom = z; aim = a; return c; }
  };
  return P;
};
T.drawGlyph = (x, g, ox, oy, s, c, lw) => { x.strokeStyle = c; x.lineWidth = lw; x.lineCap = x.lineJoin = 'round'; x.beginPath(); g.forEach(([a, b], i) => i ? x.lineTo(ox + a * s, oy + b * s) : x.moveTo(ox + a * s, oy + b * s)); if (g.length === 1) x.lineTo(ox + g[0][0] * s + .1, oy + g[0][1] * s); x.stroke(); };
}
