// Draws the world. Reads the simulation, never changes it.
{
const T = globalThis.T, { S } = T, X = THREE;
const PLUM = 0x3b1838, SH = T.shade, lin = SH.lin;
// Four ways to be beautiful. The phone starts near the top and steps down only if it struggles.
const TIERS = [
  { dpr: 1, msaa: 0, bloom: 4, vol: 0, steps: 8, shadow: 1024, every: 2, refl: 0, blades: 0 },
  { dpr: 1.3, msaa: 2, bloom: 5, vol: 4, steps: 8, shadow: 1024, every: 2, refl: .34, blades: 9000 },
  { dpr: 1.7, msaa: 4, bloom: 5, vol: 4, steps: 11, shadow: 1536, every: 1, refl: .42, blades: 20000 },
  { dpr: 2, msaa: 4, bloom: 6, vol: 3, steps: 16, shadow: 2048, every: 1, refl: .5, blades: 38000 }];

T.makePlanet = function (canvas, G) {
  const gl = new X.WebGLRenderer({ canvas, antialias: false, alpha: true, powerPreference: 'high-performance' });
  if (!gl.capabilities.isWebGL2) throw new Error('WebGL 2 is not available');
  gl.setClearColor(0, 0); gl.shadowMap.enabled = true; gl.shadowMap.type = X.PCFShadowMap; gl.shadowMap.autoUpdate = false;
  const scene = new X.Scene(), cam = new X.PerspectiveCamera(32, 1, .1, 60), globe = new X.Group(), post = T.makePost(gl);
  scene.add(globe);
  const under = new X.Scene(), underGlobe = new X.Group(); under.add(underGlobe); // everything again, seen in the water
  const sky = T.makeSky(), sunDir = sky.sun, SU = SH.U; SU.uSun.value = sunDir; SU.uKey.value = sky.light;
  const sun = new X.DirectionalLight(lin('#ffe3bf'), 3.1); sun.castShadow = true; sun.shadow.bias = -.0006; sun.shadow.radius = 1.6; scene.add(sun, sun.target);
  const amb = new X.HemisphereLight(0xffffff, 0xffffff, .5); scene.add(amb);
  /* the evening that lights everything, and that everything shiny shows back */
  const plainMats = [], envS = new X.Scene(), envM = new X.ShaderMaterial({ side: X.BackSide, uniforms: { s: { value: sky.light }, up: { value: new X.Color() }, hz: { value: new X.Color() }, dn: { value: new X.Color() }, su: { value: new X.Color() } }, vertexShader: 'varying vec3 d;void main(){d=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: 'varying vec3 d;uniform vec3 s,up,hz,dn,su;void main(){vec3 n=normalize(d);float u=n.y;vec3 c=mix(hz,up,smoothstep(-.05,.85,u));c=mix(c,dn,smoothstep(.05,-.7,u));float k=max(0.,dot(n,s));c+=su*(.42*pow(k,5.)+4.6*smoothstep(.972,.99,k));gl_FragColor=vec4(c,1.);}' });
  envS.add(new X.Mesh(new X.SphereGeometry(10, 32, 24), envM)); let pmrem = null, envRT = null, envH = -9;
  function weather(force) { // called every frame; only the shiny part is redone, and only when the hour has moved enough to show
    sun.color.copy(sky.key); sun.intensity = sky.k; amb.color.copy(sky.up); amb.groundColor.copy(sky.dn); SU.uKC.value.copy(sky.key).multiplyScalar(sky.k * .8); SU.uAC.value.copy(sky.up).lerp(sky.dn, .5).multiplyScalar(.62);
    air.material.uniforms.a.value.copy(sky.haze).multiplyScalar(.35 + .2 * sky.star); air.material.uniforms.b.value.copy(sky.key).lerp(sky.haze, .35).multiplyScalar(.35 + sky.k * .36);
    const d = Math.abs(sky.h - envH); if (!force && Math.min(d, 24 - d) < (tier0 ? .22 : .7)) return; envH = sky.h;
    const u = envM.uniforms; u.up.value.copy(sky.up).multiplyScalar(.62); u.hz.value.copy(sky.sky[2]).lerp(sky.haze, .35).multiplyScalar(.95); u.dn.value.copy(sky.dn).multiplyScalar(.9); u.su.value.copy(sky.key).multiplyScalar(sky.k * 1.15);
    pmrem = pmrem || new X.PMREMGenerator(gl); const old = envRT, t = (envRT = pmrem.fromScene(envS, .02)).texture; envT = t; SH.setEnv(t); for (const q of plainMats) q.envMap = t; old?.dispose();
  }
  const flat = o => SH.std('plain', { flatShading: true, ...o, color: lin(o.color), emissive: lin(o.emissive || 0) });

  /* land and sea: one mesh, bent on the graphics chip by what is in these two small textures */
  const TW = 128, TH = Math.ceil(G.n / TW), dA = new Float32Array(TW * TH * 4), dB = new Float32Array(TW * TH * 4), dD = new Float32Array(TW * TH * 4), dF = new Float32Array(32 * 32 * 4);
  const ftex = (d, w, h) => { const t = new X.DataTexture(d, w, h, X.RGBAFormat, X.FloatType); t.needsUpdate = true; return t; };
  const tA = ftex(dA, TW, TH), tB = ftex(dB, TW, TH), tD = ftex(dD, TW, TH), tF = ftex(dF, 32, 32); SU.uA.value = tA; SU.uB.value = tB; for (let i = 0; i < G.n; i++) for (let k = 0; k < 3; k++) dD[i * 4 + k] = G.pos[i * 3 + k];
  const lg = new X.BufferGeometry(), patches = [], PATCH = 256 * 3; let lgAll, lgIx; // 320 patches, so the far side of the world can be left out
  {
    const p = Array.from(G.pos), par = [], ix = [], mid = new Map(); for (let i = 0; i < G.n; i++) par.push(i, i);
    const m = (a, b) => { const k = a < b ? a * 1e6 + b : b * 1e6 + a; let i = mid.get(k); if (i === undefined) { const x = G.pos[a * 3] + G.pos[b * 3], y = G.pos[a * 3 + 1] + G.pos[b * 3 + 1], z = G.pos[a * 3 + 2] + G.pos[b * 3 + 2], l = Math.hypot(x, y, z); i = par.length / 2; p.push(x / l, y / l, z / l); par.push(a, b); mid.set(k, i); } return i; };
    for (const [a, b, c] of G.faces) { const ab = m(a, b), bc = m(b, c), ca = m(c, a); ix.push(a, ab, ca, b, bc, ab, c, ca, bc, ab, bc, ca); }
    lg.setAttribute('position', new X.BufferAttribute(new Float32Array(p), 3)); lg.setAttribute('par', new X.BufferAttribute(new Float32Array(par), 2)); lgAll = new Uint32Array(ix); lgIx = new X.BufferAttribute(new Uint32Array(ix), 1).setUsage(X.DynamicDrawUsage); lg.setIndex(lgIx);
    for (let i = 0; i < 320; i++) { const v = new X.Vector3(); for (let k = 0; k < PATCH; k += 3) { const a = lgAll[i * PATCH + k] * 3; v.x += p[a]; v.y += p[a + 1]; v.z += p[a + 2]; } patches.push(v.normalize()); } lg.boundingSphere = new X.Sphere(new X.Vector3(), 1.4);
  }
  const land = new X.Mesh(lg, SH.land()); land.castShadow = land.receiveShadow = true; land.customDepthMaterial = SH.landDepth(); globe.add(land);
  const core = new X.Mesh(new X.IcosahedronGeometry(.985, 14), new X.MeshBasicMaterial({ colorWrite: false, depthWrite: false })); core.castShadow = true; globe.add(core); // keeps sunlight from shining through where land was left out
  const landU = new X.Mesh(lg, SH.landMirror()); landU.frustumCulled = false; underGlobe.add(landU);
  const sea = new X.Mesh(lg, SH.sea()); sea.receiveShadow = true; sea.renderOrder = 1; globe.add(sea);
  /* rim of air */
  const air = new X.Mesh(new X.SphereGeometry(1.17, 48, 32), new X.ShaderMaterial({ transparent: true, side: X.BackSide, depthWrite: false, uniforms: { s: { value: sky.light }, a: { value: new X.Color() }, b: { value: new X.Color() } },
    vertexShader: 'varying vec3 n;varying vec3 p;void main(){n=normalize(normalMatrix*normal);vec4 q=modelViewMatrix*vec4(position,1.);p=normalize(q.xyz);gl_Position=projectionMatrix*q;}',
    fragmentShader: 'varying vec3 n;varying vec3 p;uniform vec3 s,a,b;void main(){float e=clamp(dot(n,p),0.,1.);float f=smoothstep(0.,.52,e);float l=.3+.7*smoothstep(-.6,.8,dot(-n,-s));gl_FragColor=vec4(mix(a,b,l),f*f*.55*l);}' }));
  air.renderOrder = 2; scene.add(air);

  const elev = h => 1 + (h > 0 ? .004 + h * .17 : h * .09);
  const tmp = new X.Color(), cA = new X.Color(), rad = c => dB[c * 4 + 3] > .12 && W.h[c] <= 0 ? 1.007 : elev(W.h[c]); // a sign drawn on water rises as a reef
  function survey(cs) {
    const near = new Set(); for (const c of cs) { const o = c * 4; dA[o] = W.h[c]; dA[o + 1] = W.wet[c]; dA[o + 2] = W.tree[c]; dA[o + 3] = W.scorch[c]; dB[o + 3] = Math.min(1, W.etch[c]); near.add(c); for (const m of G.nb[c]) near.add(m); }
    for (const c of near) {
      let nx = 0, ny = 0, nz = 0; for (const fi of G.cf[c]) { const [a, b, d] = G.faces[fi], ra = rad(a), rb = rad(b), rd = rad(d), P = G.pos, ax = P[a * 3] * ra, ay = P[a * 3 + 1] * ra, az = P[a * 3 + 2] * ra, ux = P[b * 3] * rb - ax, uy = P[b * 3 + 1] * rb - ay, uz = P[b * 3 + 2] * rb - az, vx = P[d * 3] * rd - ax, vy = P[d * 3 + 1] * rd - ay, vz = P[d * 3 + 2] * rd - az; nx += uy * vz - uz * vy; ny += uz * vx - ux * vz; nz += ux * vy - uy * vx; }
      const l = Math.hypot(nx, ny, nz) || 1; dB[c * 4] = nx / l; dB[c * 4 + 1] = ny / l; dB[c * 4 + 2] = nz / l;
    }
    tA.needsUpdate = tB.needsUpdate = true;
  }

  /* things that stand on the land */
  const M = new X.Matrix4(), Q = new X.Quaternion(), Q2 = new X.Quaternion(), V = new X.Vector3(), U = new X.Vector3(0, 1, 0), N = new X.Vector3(), Sc = new X.Vector3();
  const place = (mesh, i, dir, r, sc, spin = 0, sy = sc) => { N.set(dir[0], dir[1], dir[2]).normalize(); Q.setFromUnitVectors(U, N); if (spin) Q.multiply(Q2.setFromAxisAngle(U, spin)); mesh.setMatrixAt(i, M.compose(V.copy(N).multiplyScalar(r), Q, Sc.set(sc, sy, sc))); };
  const twins = [], inst = (geo, mat, n, mirror = 1, glow = 0) => {
    const m = new X.InstancedMesh(geo, mat, n); m.count = 0; m.frustumCulled = false; m.castShadow = m.receiveShadow = true; m.instanceMatrix.setUsage(X.DynamicDrawUsage); m.instanceColor = new X.InstancedBufferAttribute(new Float32Array(n * 3).fill(1), 3); globe.add(m);
    if (mirror) { const t = new X.InstancedMesh(geo, SH.mirror(mat.color.clone(), glow), n); t.instanceMatrix = m.instanceMatrix; t.instanceColor = m.instanceColor; t.frustumCulled = false; t.count = 0; underGlobe.add(t); twins.push([m, t]); }
    return m;
  };
  const join = (...gs) => { const p = [], n = []; for (let g of gs) { g = g.index ? g.toNonIndexed() : g; p.push(...g.attributes.position.array); n.push(...g.attributes.normal.array); } const o = new X.BufferGeometry(); o.setAttribute('position', new X.BufferAttribute(new Float32Array(p), 3)); o.setAttribute('normal', new X.BufferAttribute(new Float32Array(n), 3)); return o; };
  const up = (g, y) => (g.translate(0, y, 0), g);
  const trunk = () => up(new X.CylinderGeometry(.0011, .0016, .009, 5, 1, true), .004), cone = (r, h, y) => up(new X.ConeGeometry(r, h, 7, 1, true), y);
  const trees = inst(join(trunk(), cone(.0125, .0165, .0155), cone(.0098, .0145, .0245), cone(.0066, .0125, .0325)), SH.tree(), 5200);
  const lump = (r, x, y, z, d = 0) => { const g = new X.IcosahedronGeometry(r, d), a = g.attributes.position; for (let i = 0; i < a.count; i++) { const k = 1 + .16 * Math.sin(a.getX(i) * 900 + y * 700) * Math.cos(a.getZ(i) * 800 + a.getY(i) * 600); a.setXYZ(i, a.getX(i) * k + x, a.getY(i) * k * .86 + y, a.getZ(i) * k + z); } g.computeVertexNormals(); const n = g.attributes.normal; for (let i = 0; i < a.count; i++) { V.set(a.getX(i) - x, a.getY(i) - y, a.getZ(i) - z).normalize(); n.setXYZ(i, n.getX(i) * .4 + V.x * .6, n.getY(i) * .4 + V.y * .6, n.getZ(i) * .4 + V.z * .6); } return g; };
  const leafy = inst(join(trunk(), lump(.0098, 0, .019, 0, 1), lump(.0068, .0062, .0155, .003), lump(.0062, -.0055, .0165, -.0035)), SH.tree(), 2600);
  // Every tree there is; only those this side of the horizon are handed to the graphics chip.
  const wood = n => ({ m: new Float32Array(n * 16), c: new Float32Array(n * 3), n: 0, setMatrixAt(i, M) { M.toArray(this.m, i * 16); }, setColorAt(i, c) { c.toArray(this.c, i * 3); } }), firs = wood(5200), oaks = wood(2600), eye = new X.Vector3(), eyeWas = new X.Vector3(9, 9, 9);
  function horizon(force) {
    eye.copy(cam.position).applyQuaternion(Q.copy(globe.quaternion).invert()); if (!force && eye.distanceTo(eyeWas) < .05 * Math.min(1.6, eye.length() - .9)) return; eyeWas.copy(eye);
    const l = eye.length(), a = Math.acos(Math.min(1, 1 / l)), cut = Math.cos(Math.min(3, a + .42)), far = Math.cos(Math.min(3, a + .5)); let k = 0;
    for (let i = 0; i < 320; i++) if (patches[i].dot(eye) / l > far) { lgIx.array.set(lgAll.subarray(i * PATCH, (i + 1) * PATCH), k); k += PATCH; } lg.setDrawRange(0, k); lgIx.needsUpdate = true;
    for (const [w, t] of [[firs, trees], [oaks, leafy]]) { let n = 0; const A = t.instanceMatrix.array, B = t.instanceColor.array; for (let i = 0; i < w.n; i++) { const o = i * 16, x = w.m[o + 12], y = w.m[o + 13], z = w.m[o + 14]; if ((x * eye.x + y * eye.y + z * eye.z) / l / Math.hypot(x, y, z) < cut) continue; for (let j = 0; j < 16; j++) A[n * 16 + j] = w.m[o + j]; for (let j = 0; j < 3; j++) B[n * 3 + j] = w.c[i * 3 + j]; n++; } t.count = n; t.instanceMatrix.needsUpdate = t.instanceColor.needsUpdate = true; }
  }
  const walls = inst(up(new X.BoxGeometry(.0125, .012, .0125), .006), SH.wall(), 1100);
  const roofs = inst(join(up(new X.ConeGeometry(.0116, .0095, 4, 1).rotateY(Math.PI / 4), .0167), up(new X.BoxGeometry(.0022, .007, .0022), .0175).translate(.0034, 0, .001)), SH.roof(), 1100);
  const steps = inst(up(new X.CylinderGeometry(.62, 1, .8, 4, 1).rotateY(Math.PI / 4), .4), SH.stone('step', { color: lin('#f3dcb6'), roughness: .8, flatShading: true }), 240);
  const poles = inst(up(new X.CylinderGeometry(.0009, .0009, .05, 4), .025), flat({ color: PLUM }), 60);
  const folk = inst(up(new X.ConeGeometry(.0042, .0125, 5), .006), flat({ color: 0xffffff }), 320);
  const boats = inst(up(new X.OctahedronGeometry(.009).scale(.55, .5, 1.3), .003), flat({ color: 0x5a2d22 }), 48);
  const sails = inst(up(new X.ConeGeometry(.007, .02, 3), .014), flat({ color: 0xffffff }), 48);
  const towers = inst(up(new X.CylinderGeometry(.35, 1, 1, 8), .5), SH.stone('tower', { color: lin('#e9dccb'), roughness: .4, metalness: .35 }), 40);
  const clouds = inst(new X.IcosahedronGeometry(1, 3), SH.cloud(), 120, 0);
  /* weather you bring yourself: a dark cloud and long drops */
  const storm = inst(new X.IcosahedronGeometry(1, 3), SH.std('plain', { color: lin('#8fa3cf'), emissive: lin('#33456f'), roughness: 1, transparent: true, opacity: .62 }), 14, 0), drops = inst(new X.BoxGeometry(.0011, .034, .0011), new X.MeshBasicMaterial({ color: new X.Color(1.5, 2.1, 2.5), transparent: true, opacity: .8, depthWrite: false }), 90, 0); drops.castShadow = drops.receiveShadow = false; drops.renderOrder = 4; storm.renderOrder = 3;
  const TOUCH = { rain: ['#8fe8ff', .2, 1.5], life: ['#b6ff5a', .17, 1.3], fire: ['#ff7a1f', .13, 3], land: ['#ffc46a', .15, 1.6], sea: ['#4ff0e0', .15, 1.5], mark: ['#ff2f6e', .07, 1.8] }, hand = { d: new X.Vector3(0, 1, 0), t: 9, k: '', w: 0, rain: 0 };
  const flags = new Map();
  const colour = i => S.COLOURS[i % 8], hue = i => tmp.set(colour(i)).convertSRGBToLinear();

  /* lamps, only visible on the dark side */
  const LN = 1100, lp = new Float32Array(LN * 3), lampG = new X.BufferGeometry(); lampG.setAttribute('position', new X.BufferAttribute(lp, 3)); lampG.setDrawRange(0, 0);
  const lampM = new X.ShaderMaterial({ transparent: true, depthWrite: false, uniforms: { s: { value: sunDir }, z: { value: 6 }, all: { value: 0 } },
    vertexShader: 'uniform vec3 s;uniform float z;uniform float all;varying float a;void main(){vec3 n=normalize(normalMatrix*normalize(position));a=max(all,smoothstep(.16,-.14,dot(n,s)));gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);gl_PointSize=z*(.6+.4*a);}',
    fragmentShader: 'varying float a;void main(){float d=length(gl_PointCoord-.5);gl_FragColor=vec4(5.,2.5,.75,a*.8*smoothstep(.5,.05,d));}' });
  const lamps = new X.Points(lampG, lampM); lamps.frustumCulled = false; globe.add(lamps);

  /* everything that falls, rises or burns */
  const PN = 900, pp = new Float32Array(PN * 3).fill(9), pc = new Float32Array(PN * 3), ps = new Float32Array(PN), parts = Array.from({ length: PN }, () => null), pg = new X.BufferGeometry(); let pi = 0;
  pg.setAttribute('position', new X.BufferAttribute(pp, 3)); pg.setAttribute('color', new X.BufferAttribute(pc, 3)); pg.setAttribute('sz', new X.BufferAttribute(ps, 1));
  const pm = new X.ShaderMaterial({ transparent: true, depthWrite: false, vertexColors: true, uniforms: { z: { value: 1 } }, vertexShader: 'attribute float sz;uniform float z;varying vec3 c;void main(){c=color;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);gl_PointSize=sz*z;}', fragmentShader: 'varying vec3 c;void main(){float d=length(gl_PointCoord-.5);gl_FragColor=vec4(c,smoothstep(.5,.38,d));}' });
  const points = new X.Points(pg, pm); points.frustumCulled = false; globe.add(points);
  const HOT = { '#fff1a8': 9, '#ff2f6e': 4, '#ffd23f': 7, '#ff5a1f': 6, '#ffb23f': 8, '#fff6ea': 1.8, '#e9fbff': 2.6, '#ff8fb0': 1.8, '#d8f06a': 1.8, '#e9b45f': 1.5, '#d8fbf6': 1.8 }; // things that shine
  const emit = (dir, r, vr, life, c, size, spread = .06, side = 0) => { const p = parts[pi] = { d: [dir[0] + (Math.random() - .5) * spread, dir[1] + (Math.random() - .5) * spread, dir[2] + (Math.random() - .5) * spread], r, vr, t: life, T: life, s: size, w: [(Math.random() - .5) * side, (Math.random() - .5) * side, (Math.random() - .5) * side] }; const l = Math.hypot(...p.d); p.d = p.d.map(x => x / l); cA.set(c).convertSRGBToLinear().multiplyScalar(HOT[c] || 1); pc.set([cA.r, cA.g, cA.b], pi * 3); pg.attributes.color.needsUpdate = true; pi = (pi + 1) % PN; };
  const cellDir = c => [G.pos[c * 3], G.pos[c * 3 + 1], G.pos[c * 3 + 2]];

  /* praying rings */
  const ringG = new X.RingGeometry(.9, 1, 40), rings = Array.from({ length: 6 }, () => { const m = new X.Mesh(ringG, new X.MeshBasicMaterial({ color: 0xffffff, transparent: true, side: X.DoubleSide, depthWrite: false })); m.visible = false; m.renderOrder = 3; globe.add(m); return m; });
  const rocket = new X.Group(); rocket.visible = false; scene.add(rocket);
  { const b = new X.Mesh(up(new X.CylinderGeometry(.016, .02, .08, 8), .04), flat({ color: 0xfff6ea })), n = new X.Mesh(up(new X.ConeGeometry(.016, .035, 8), .097), flat({ color: 0xff2f6e })), f = new X.Mesh(up(new X.ConeGeometry(.034, .03, 3), .012), flat({ color: 0xff2f6e })); rocket.add(b, n, f); }

  /* the idol: a thumb the size of a mountain, with legs */
  const idol = new X.Group(), idolIn = new X.Group(), legs = []; idol.visible = false; globe.add(idol); idol.add(idolIn);
  {
    const prof = [[.0, .0], [.03, .001], [.046, .005], [.0505, .02], [.0505, .045], [.0495, .068], [.051, .09], [.0525, .11], [.05, .13], [.042, .148], [.027, .161], [.012, .166], [.0, .167]].map(p => new X.Vector2(...p)), g = new X.LatheGeometry(new X.SplineCurve(prof).getPoints(26).map(q => (q.x = Math.max(0, q.x), q)), 30), a = g.attributes.position;
    for (let i = 0; i < a.count; i++) { const y = a.getY(i); a.setZ(i, a.getZ(i) * .84 - Math.pow(y / .167, 2) * .022); } g.computeVertexNormals(); // it leans back, as thumbs do
    const skin = SH.skin(), body = new X.Mesh(g, skin), nail = new X.Mesh(new X.SphereGeometry(.034, 24, 18), SH.std('plain', { color: lin('#f6cdb8'), roughness: .16 })); body.position.y = .034; nail.scale.set(.92, 1.25, .34); nail.position.set(0, .156, .026); nail.rotation.x = -.2; idolIn.add(body, nail);
    for (const y of [.082, .09, .118]) { const c = new X.Mesh(new X.TorusGeometry(.0515, .0016, 4, 18, 2.4), flat({ color: 0xc46a50 })); c.rotation.set(Math.PI / 2, 0, .37); c.scale.y = .84; c.position.set(0, y, -.002); idolIn.add(c); }
    for (const s of [-1, 1]) { const l = new X.Group(), t = new X.Mesh(up(new X.CylinderGeometry(.011, .009, .042, 7), -.021), skin), f = new X.Mesh(new X.BoxGeometry(.02, .01, .034), flat({ color: PLUM })); f.position.set(0, -.042, .007); l.add(t, f); l.position.set(s * .024, .044, 0); idolIn.add(l); legs.push(l); }
  }
  const sash = new X.Mesh(new X.CylinderGeometry(.0535, .0545, .012, 14, 1, true), flat({ color: 0xffffff, side: X.DoubleSide })); sash.scale.z = .86; sash.position.y = .062; idolIn.add(sash);
  const head = new X.Vector3(0, 0, 1);
  /* the glass they made: a black slab with a world turning in it */
  const slab = new X.Group(), pea = new X.Mesh(new X.IcosahedronGeometry(.0125, 2), flat({ color: 0x24b3b8, emissive: 0x1c8a90, roughness: .2 })), halo = new X.Mesh(new X.PlaneGeometry(.034, .062), new X.MeshBasicMaterial({ color: lin('#ff9a55').multiplyScalar(2.6) })); slab.visible = false; globe.add(slab);
  { const s = new X.Mesh(new X.BoxGeometry(.041, .072, .005), flat({ color: 0x0c060d, roughness: .08 })), b = halo.clone(); halo.position.z = .0028; b.position.z = -.0028; b.rotation.y = Math.PI; const l = new X.Mesh(new X.IcosahedronGeometry(.0126, 1), flat({ color: 0xa8bf4a })); l.scale.set(.9, 1.02, .7); pea.add(l); slab.add(s, halo, b, pea); slab.scale.setScalar(1.25); }

  let W = null, zoom = 1, aim = 1, dpr = 1, w = 1, h = 1, gone = 0, war = 0, love = 0, treeDirty = true, treeAt = 0, vSeen = -1, spin = new X.Vector3(0, .02, 0), held = false, focus = null, cloudSeeds = [], time = 0, lift = 0;
  const glow = new X.Vector3();
  let refl = null, crawl = 0, tier0 = 2, pinned = false, ms = 0, cool = 150, was = 0, settled = false, grassAt = -1, grassN = 0;
  // Phones in Low Power Mode are held at 30 frames a second whatever we draw, so if stepping down buys nothing, step back up and stop asking.
  function govern(dt) {
    // Very long frames are clamped before they get here. One is a hiccup; six in a row is a phone in trouble.
    if (dt > .09) { if (++crawl > 5 && tier0 > 0) { crawl = 0; tier0--; settled = false; was = 0; cool = 20; ms = 0; P.resize(w, h); } return; } crawl = 0; ms = ms ? ms + (dt * 1000 - ms) * .03 : dt * 1000; if (cool-- > 0 || settled) return;
    if (was) { const w0 = was; was = 0; if (ms > w0 * .88 && ms < 40) { tier0++; settled = true; P.resize(w, h); return; } }
    if (ms > 24 && tier0 > 0) { was = ms; tier0--; ms = 0; cool = 110; P.resize(w, h); }
    else if (ms < 17.6 && tier0 < 3 && !P.tried) { P.tried = true; tier0++; ms = 0; cool = 150; P.resize(w, h); }
  }
  const cloth = map => { const m = new X.MeshStandardMaterial({ map, side: X.DoubleSide, roughness: .9, envMap: envT, envMapIntensity: .7, emissive: 0xffffff, emissiveMap: map, emissiveIntensity: .22 }); plainMats.push(m); return m; };
  /* grass */
  const grassM = SH.grass(tF), grassG = new X.InstancedBufferGeometry(); grassM.uniforms.uD.value = tD; grassG.setAttribute('position', new X.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, -.7, .5, 0, .7, .5, 0, 0, 1, 0]), 3)); grassG.setIndex([0, 1, 2, 2, 1, 3, 2, 3, 4]); grassG.instanceCount = 0;
  const grass = new X.Mesh(grassG, grassM); grass.frustumCulled = false; grass.visible = false; globe.add(grass);
  /* the idol, in the water */
  const idolU = new X.Mesh(idolIn.children[0].geometry, SH.mirror(lin('#e08a62'))); idolU.frustumCulled = false; underGlobe.add(idolU);
  for (const g of [idol, slab, rocket]) g.traverse(o => { if (o.isMesh && o !== halo) o.castShadow = o.receiveShadow = true; });
  let envT = null; weather(true);

  const P = {
    gl, globe, cam, sky,
    get hour() { return sky.h; }, set hour(x) { sky.set(x); },
    setWorld(world) {
      W = world; survey(Array.from({ length: G.n }, (_, i) => i)); W.dirty.clear(); treeDirty = true; treeAt = 0; vSeen = -1;
      grassAt = -1; for (const f of flags.values()) globe.remove(f.h); flags.clear();
      const r = T.rng(W.seed); cloudSeeds = Array.from({ length: 13 }, () => ({ a: r() * 6.28, y: r() * 1.5 - .75, s: .012 + r() * .014, n: 4 + Math.floor(r() * 5), k: r() * 99 }));
      lampM.uniforms.all.value = SU.uLamp.value = W.ending ? .55 : 0; rocket.visible = false;
    },
    resize(W2, H2) { w = W2; h = H2; const q = TIERS[tier0]; dpr = Math.min(globalThis.devicePixelRatio || 1, q.dpr); gl.setPixelRatio(dpr); gl.setSize(w, h, false); const c = gl.domElement; post.size(c.width, c.height, q); SU.uRes.value.set(c.width, c.height); refl?.dispose(); refl = q.refl ? new X.WebGLRenderTarget(Math.ceil(c.width * q.refl), Math.ceil(c.height * q.refl), { type: X.HalfFloatType }) : null; SU.uRefl.value = refl?.texture || null; SU.uReflOn.value = refl ? 1 : 0; if (sun.shadow.mapSize.x !== q.shadow) { sun.shadow.mapSize.set(q.shadow, q.shadow); sun.shadow.map?.dispose(); sun.shadow.map = null; } gone = 0; cam.aspect = w / h; cam.updateProjectionMatrix(); },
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
    // Called for as long as a thumb is pressing, so whatever it does is plain to see even where the land is slow to change.
    touch(kind, c) { if (c < 0) return; const n = V.set(...cellDir(c)); if (hand.t > .6) hand.d.copy(n); hand.to = n.clone(); hand.t = 0; hand.k = kind; const [col, r, b] = TOUCH[kind]; SU.uToC.value.copy(lin(col)).multiplyScalar(b); SU.uToR.value = r / Math.min(2.2, Math.max(1, zoom * .55)); },
    weatherOf(dt) {
      hand.t += dt; const on = hand.t < .32; hand.w += ((on ? 1 : 0) - hand.w) * Math.min(1, dt * (on ? 14 : 3.5)); if (hand.w < .004) hand.w = 0; if (hand.to) hand.d.lerp(hand.to, Math.min(1, dt * 12)).normalize(); SU.uTo.value.set(hand.d.x, hand.d.y, hand.d.z, hand.w);
      hand.rain += ((on && hand.k === 'rain' ? 1 : 0) - hand.rain) * Math.min(1, dt * (on ? 7 : 1.8)); const g = hand.rain; storm.count = drops.count = 0; if (g < .02) return;
      const sz = 1 / Math.min(2, Math.max(1, zoom * .5)), d = hand.d, a = new X.Vector3(d.y, d.z, d.x).cross(d).normalize(), b = d.clone().cross(a), at = (x, y) => [d.x + a.x * x + b.x * y, d.y + a.y * x + b.y * y, d.z + a.z * x + b.z * y], top = zoom > 2.5 ? 1.16 : 1.21;
      for (let i = 0; i < 14; i++) { const q = i * 2.4 + time * .15, r = .029 * Math.sqrt(i) * sz; place(storm, i, at(Math.cos(q) * r, Math.sin(q) * r), top + .006 * Math.sin(i * 3 + time * 2), (.056 - i * .0017) * sz * g, 0, .034 * sz * g); } storm.count = 14; storm.instanceMatrix.needsUpdate = true;
      for (let i = 0; i < 90; i++) { const q = i * 2.39996, r = .0185 * Math.sqrt(i) * sz, f = (time * 2.3 + i * .618) % 1; place(drops, i, at(Math.cos(q) * r, Math.sin(q) * r), top - .01 - f * (top - 1.015), (g > .3 ? 1 : 0) * Math.max(.7, sz)); } drops.count = 90; drops.instanceMatrix.needsUpdate = true;
    },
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
      const from = new X.Vector3(...cellDir(v.cell)); P.look(v.cell, 1); lampM.uniforms.all.value = SU.uLamp.value = .8;
      let t = -2.6; P.tick2 = dt => {
        t += dt; if (t < 0) return;
        rocket.visible = true; const a = from.clone().applyQuaternion(globe.quaternion).normalize(), b = cam.position.clone().multiplyScalar(.93).add(V.set(0, cam.position.z * .008, 0)), k = Math.min(1, t / 4.2), e = k * k * k;
        const p = a.clone().multiplyScalar(1.03).lerp(b, e), q = a.clone().multiplyScalar(1.03).lerp(b, Math.min(1, e + .02)); rocket.position.copy(p); rocket.quaternion.setFromUnitVectors(U, q.sub(p).lengthSq() > 1e-9 ? q.normalize() : a); rocket.scale.setScalar(1 + e * .6);
        if (e < .3) { const l = p.clone().applyQuaternion(globe.quaternion.clone().invert()), r = l.length(); for (let i = 0; i < 3; i++) emit([l.x / r, l.y / r, l.z / r], r, -.05, 1.6, i ? '#fff6ea' : '#ffb23f', 6, .015, .02); }
        if (k >= 1) { rocket.visible = false; P.tick2 = null; done(); }
      };
    },
    // One frame. f is how far we are into the next step of the simulation, for smooth walking.
    frame(dt, f, cutout = false) {
      if (!W) return; time += dt; zoom += (aim - zoom) * Math.min(1, dt * 7);
      if (focus) { focus.t += dt; V.set(...cellDir(focus.c)).applyQuaternion(globe.quaternion); N.set(0, aim < 2.2 ? .1 : .02, 1).normalize(); Q.setFromUnitVectors(V, N); Q2.identity().slerp(Q, Math.min(1, dt * 4)); globe.quaternion.premultiply(Q2).normalize(); spin.set(0, 0, 0); if (focus.t > 1.6) focus = null; }
      else if (!held) { spin.multiplyScalar(Math.pow(.04, dt)); if (spin.length() < .0004) spin.set(0, zoom < 1.6 ? .045 * dt : 0, 0); P.turn(); }
      const D = P.dist(), z = 1.02 + (D - 1.02) / zoom; const lean = Math.min(1, Math.max(0, (zoom - 1.7) / 4.5)) * .95, far = z - 1; // Closer in, lean over so houses have walls.
      cam.position.set(0, -Math.sin(lean) * far, 1 + Math.cos(lean) * far); cam.lookAt(0, 0, 1);
      cam.setViewOffset(w, h, 0, h * (.045 + lift), w, h);
      pm.uniforms.z.value = dpr * Math.min(3.4, 1.15 + zoom * .45); lampM.uniforms.z.value = dpr * (2.2 + zoom * 1.1) * Math.max(.0, 1 - (zoom - 2.2) * .5);
      if (W.dirty.size) {
        const fs = new Set(); let n = 0; for (const c of W.dirty) { fs.add(c); W.dirty.delete(c); if (++n > 1600) break; }
        survey(fs); treeDirty = true;
      }
      treeAt -= dt; if (treeDirty && treeAt <= 0) { treeDirty = false; treeAt = .5; P.trees(); }
      if (vSeen !== W.dirtyV) { vSeen = W.dirtyV; P.towns(); } else if ((P.tw = (P.tw || 0) + dt) > 3) { P.tw = 0; P.towns(); }
      P.sw = (P.sw | 0) + 1; SU.uT.value = time % 1000; SU.uNear.value = Math.min(1, Math.max(0, (zoom - 1.2) / 2.4));
      P.weatherOf(dt);
      /* clouds */
      let n = 0; for (const c of cloudSeeds) { const an = c.a + time * c.s; for (let i = 0; i < c.n; i++) { const u = (i - (c.n - 1) / 2), y = c.y + Math.sin(i * 1.9 + c.k) * .012, r = Math.sqrt(Math.max(.05, 1 - y * y)), q = an + u * .034 / r, s = (.03 + .022 * Math.abs(Math.sin(i * 2.1 + c.k))) * (1 - Math.abs(u) / c.n * .7) * (zoom > 2 ? Math.max(0, 1 - (zoom - 2) * .7) : 1); place(clouds, n++, [Math.cos(q) * r, y, Math.sin(q) * r], 1.225, s, 0, s * .55); } } clouds.count = n; clouds.instanceMatrix.needsUpdate = true;
      /* travellers */
      let m = 0, bn = 0; for (const k of W.walkers) {
        const A = k.path[k.i], B = k.path[Math.min(k.i + 1, k.path.length - 1)], d = [0, 1, 2].map(i => G.pos[A * 3 + i] * (1 - f) + G.pos[B * 3 + i] * f), hh = W.h[A] * (1 - f) + W.h[B] * f, p = S.people(W, k.p); cA.copy(hue(p.c));
        if (hh <= .005) { if (bn < 48) { N.set(...d).normalize(); Q.setFromUnitVectors(U, N); V.set(G.pos[B * 3] - G.pos[A * 3], G.pos[B * 3 + 1] - G.pos[A * 3 + 1], G.pos[B * 3 + 2] - G.pos[A * 3 + 2]).applyQuaternion(Q2.copy(Q).invert()); const an = Math.atan2(V.x, V.z); place(boats, bn, d, 1.003, 1.5, an); place(sails, bn, d, 1.003, 1.5, an); sails.setColorAt(bn++, cA); } continue; }
        const cnt = k.k === 'army' ? 9 : k.k === 'settle' ? 5 : 3;
        for (let i = 0; i < cnt && m < 320; i++) { const o = .006 * Math.sqrt(i), g = i * 2.4 + k.id, e = [d[0] + Math.cos(g) * o, d[1] + Math.sin(g) * o, d[2] + Math.sin(g * 1.7) * o]; place(folk, m, e, elev(hh) + .0005 + Math.abs(Math.sin(time * 9 + i)) * .002, 1.25); folk.setColorAt(m++, cA); }
      }
      /* people outside, praying */
      let rn = 0; for (const v of W.villages) if (!v.dead && v.need && rn < 6) {
        const d = cellDir(v.cell), q = rings[rn++], t = (time * .55 + v.id) % 1; q.visible = true; N.set(...d); q.position.copy(N).multiplyScalar(elev(W.h[v.cell]) + .02); q.quaternion.setFromUnitVectors(V.set(0, 0, 1), N); q.scale.setScalar(.03 + t * .11); q.material.opacity = 1 - t; cA.copy(hue(S.people(W, v.p).c)); q.material.color.setRGB(2.2, 1.9, 1.4);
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
        const p = S.people(W, d.p); if (p) sash.material.color.copy(hue(p.c));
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
      P.draw(dt, cutout);
    },
    draw(dt, cutout) {
      weather(); horizon(); const q = TIERS[tier0], near = Math.min(1, Math.max(0, (zoom - 1) / 1.6)), half = Math.max(.36, 1.34 / (1 + (zoom - 1) * .75)); gone++;
      if (gone < 4 || gone % q.every === 0) { const c = sun.shadow.camera; sun.target.position.set(0, near * .12, near * .98); sun.position.copy(sky.light).multiplyScalar(3.2).add(sun.target.position); c.left = c.bottom = -half; c.right = c.top = half; c.near = .4; c.far = 6; c.updateProjectionMatrix(); sun.shadow.normalBias = half * .0035; gl.shadowMap.needsUpdate = true; }
      /* grass, only around what you are looking at */
      const g = q.blades ? Math.min(1, Math.max(0, (zoom - 2.2) / 1.6)) : 0; grass.visible = g > 0; if (g > 0) {
        V.set(0, .1, 1).applyQuaternion(Q.copy(globe.quaternion).invert()).normalize(); const c = G.nearest(V.x, V.y, V.z, grassAt < 0 ? 0 : grassAt), most = zoom > 5 ? 420 : zoom > 3.4 ? 720 : 1024; grassM.uniforms.uC.value.copy(V);
        if (c !== grassAt || most !== grassN) { grassAt = c; grassN = most; const fs = new Set(); for (const [a] of G.ring(c, Math.ceil(Math.sqrt(most / 6)))) for (const fi of G.cf[a]) if (fs.size < most) fs.add(fi); let i = 0; for (const fi of fs) { const t = G.faces[fi]; dF[i++] = t[0]; dF[i++] = t[1]; dF[i++] = t[2]; dF[i++] = (fi % 9973) / 9973 * 61; } tF.needsUpdate = true; const per = Math.floor(q.blades / fs.size); grassM.uniforms.uPer.value = per; grassM.uniforms.uR.value = Math.sqrt(most / 6) * .034; grassG.instanceCount = per * fs.size; }
        grassM.uniforms.uGo.value = g;
      }
      if (refl) { underGlobe.quaternion.copy(globe.quaternion); for (const [a, b] of twins) b.count = a.count; idolU.visible = idol.visible; if (idol.visible) { idolU.position.copy(idol.position); idolU.quaternion.copy(idol.quaternion); idolU.scale.copy(idol.scale); } gl.setRenderTarget(refl); gl.render(under, cam); }
      gl.setRenderTarget(post.target); gl.render(scene, cam);
      if (P.sw % 30 === 0) { war = Math.min(1, W.wars.length); love = W.ending ? 1 : W.peoples.some(p => p.seen) ? .6 : 0; }
      post.finish(cam, sun, { sky, glow: glow.copy(sunDir).multiplyScalar(1.75).project(cam).addScalar(1).multiplyScalar(.5).setZ(Math.min(1, Math.max(0, .75 - sunDir.z * 1.1)) * (1 - sky.star)), war, love, thick: (1.25 + Math.min(5, zoom - 1) * .42) * (1 + war * .4), cutout }, dt);
      if (!pinned && dt > 0) govern(dt);
    },
    trees() {
      let n = 0, b = 0; const busy = new Set(); for (const v of W.villages) if (!v.dead) { for (const [m] of G.ring(v.cell, v.pop > 70 ? 2 : 1)) busy.add(m); }
      for (let c = 0; c < G.n && n < 5199; c++) {
        const t = W.tree[c]; if (t < .3 || W.h[c] <= .012 || busy.has(c)) continue;
        const j = T.hash(c), k = t > .62 ? 2 : 1;
        for (let i = 0; i < k; i++) { const a = ((j >> (i * 5)) & 255) / 40, o = i ? .013 : .005, d = [G.pos[c * 3] + Math.cos(a) * o, G.pos[c * 3 + 1] + Math.sin(a) * o, G.pos[c * 3 + 2] + Math.cos(a * 2.1) * o]; const lf = (j + i) % 3 === 0 && b < 2599 && Math.abs(d[1]) < .72, au = (j + i) % 5 === 0; cA.set(lf ? au ? '#d9772b' : '#6d9c3a' : au ? '#5c8a3e' : (j + i) % 2 ? '#2a6b45' : '#3a7f42').convertSRGBToLinear(); const mt = lf ? oaks : firs, at = lf ? b++ : n++; if (lf) place(mt, at, d, elev(W.h[c]) - .002, .5 + t * .5 + (j % 17) / 60, a); mt.setColorAt(at, cA); if (!lf) place(mt, at, d, elev(W.h[c]) - .002, .42 + t * .46 + (j % 17) / 60, a); }
      }
      firs.n = n; oaks.n = b; horizon(true);
    },
    towns() {
      let n = 0, s = 0, t = 0, l = 0, pn = 0; const keep = new Set();
      for (const v of W.villages) {
        if (v.dead) continue; const p = S.people(W, v.p), base = cellDir(v.cell), k = Math.min(30, 3 + Math.floor(v.pop / 13)); N.set(...base); V.set(base[1], base[2], base[0]).cross(N).normalize(); const bx = V.toArray(), by = N.clone().cross(V).toArray();
        cA.copy(hue(p.c));
        for (let i = 0; i < k && n < 1099; i++) {
          const a = i * 2.39996 + v.id, o = .026 + .0135 * Math.sqrt(i), d = [0, 1, 2].map(j => base[j] + (bx[j] * Math.cos(a) + by[j] * Math.sin(a)) * o), ln = Math.hypot(...d), c = G.nearest(d[0] / ln, d[1] / ln, d[2] / ln, v.cell); if (W.h[c] <= .004) continue;
          const r = elev(W.h[c]) - .001, tall = p.tech > 5 ? 1 + ((i * 7 + v.id) % 5) * .42 : 1, z = 1.22 + ((i * 13) % 7) * .06;
          place(walls, n, d, r, z, a, z * tall); walls.setColorAt(n, tmp.set(p.tech > 1 ? '#f4e2c6' : '#b87a4a').convertSRGBToLinear()); place(roofs, n, d, r + .012 * z * (tall - 1), z * 1.05, a); roofs.setColorAt(n, cA); n++;
          if (l < LN - 1) { for (let j = 0; j < 3; j++) lp[l * 3 + j] = d[j] / ln * (r + .008 * tall); l++; }
        }
        const R0 = elev(Math.max(0, W.h[v.cell]));
        for (let i = 0; i < v.temple && s < 240; i++) { const z = .0165 * (1 - i * .17) * (1 + v.temple * .07); place(steps, s++, base, R0 - .002 + i * .0125, z, 0, .0165); }
        if (p.tech >= 7.9 && t < 40 && v.temple > 1) place(towers, t++, base, R0 + v.temple * .0125, .007, 0, .05 + (p.tech - 7.9) * .09);
        if (p.seen && pn < 60 && v.temple) {
          const top = R0 + v.temple * .0125 - .004; place(poles, pn++, base, top, 1);
          keep.add(v.id); let g = flags.get(v.id); const sig = p.c + ':' + (p.glyph ? T.hash(JSON.stringify(p.glyph)) : 0);
          if (!g || g.sig !== sig) { if (g) globe.remove(g.h); const m = new X.Mesh(new X.PlaneGeometry(.036, .026).translate(.018, 0, 0), cloth(P.flagTex(colour(p.c), p.glyph, sig))), H = new X.Group(); m.castShadow = true; H.add(m); globe.add(H); g = { m, h: H, sig, k: v.id }; flags.set(v.id, g); }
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
      const t = new X.CanvasTexture(k); t.anisotropy = 4; t.encoding = X.sRGBEncoding; P.texs.set(sig, t); return t;
    },
    photo() { const z = zoom, a = aim; zoom = aim = 1; P.frame(0, 0, true); const c = document.createElement('canvas'); c.width = gl.domElement.width; c.height = gl.domElement.height; c.getContext('2d').drawImage(gl.domElement, 0, 0); zoom = z; aim = a; return c; },
    // auto lets the phone decide; otherwise a tier is pinned.
    get quality() { return pinned ? tier0 : 'auto'; }, set quality(q) { pinned = q !== 'auto'; tier0 = pinned ? Math.max(0, Math.min(3, q)) : 2; ms = 0; settled = false; cool = 90; P.resize(w, h); },
    get tier() { return tier0; },
    restore() { gone = 0; pmrem = envRT = null; weather(true); for (const t of [tA, tB, tD, tF, SU.uTex.value]) if (t) t.needsUpdate = true; P.resize(w, h); }
  };
  P.tiers = TIERS; return P;
};
T.drawGlyph = (x, g, ox, oy, s, c, lw) => { x.strokeStyle = c; x.lineWidth = lw; x.lineCap = x.lineJoin = 'round'; x.beginPath(); g.forEach(([a, b], i) => i ? x.lineTo(ox + a * s, oy + b * s) : x.moveTo(ox + a * s, oy + b * s)); if (g.length === 1) x.lineTo(ox + g[0][0] * s + .1, oy + g[0][1] * s); x.stroke(); };
}
