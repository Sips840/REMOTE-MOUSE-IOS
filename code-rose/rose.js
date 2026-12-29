// ---------- The listing that types itself while the rose grows ----------
const CODE = `# rose.py > grow_stem()|growing the stem
def grow_stem(t):
    """One bent tube. Letters climb it from the ground up."""
    y = np.linspace(-2.10, 0.0, 95)
    bend = 0.13 * np.sin(1.2 * y + 0.3)
    flare = 0.05 * np.exp(9 * y)
    ring = np.linspace(0, 2 * np.pi, 11)
    return tube(bend, y, radius=0.045 + flare, around=ring)
# rose.py > grow_leaves()|growing leaves
def grow_leaves(t):
    """Three blades that rise, tire, and fall over."""
    for height, heading in LEAVES:
        tilt = 0.50 + 2.10 * v
        saw = 0.92 + 0.16 * np.abs(np.modf(v * 12)[0] - 0.5)
        width = 0.20 * np.sin(np.pi * v ** 0.8) * saw
        yield blade(height, heading, tilt, width)
# rose.py > grow_petals()|forming petals
PETALS = 42
GOLDEN = np.pi * (3 - np.sqrt(5))
def grow_petals(bloom, t):
    """Petals on a golden-angle spiral, from bud to bloom."""
    k = np.arange(PETALS) / PETALS
    turn = np.arange(PETALS) * GOLDEN
    length = lerp(0.98, 1.22, k)
    lean = lerp(0.03, 1.72, k ** 0.74)
    cup = -lerp(0.05, 0.95, k)
    lip = lerp(1.10, 2.70, k)
    ruffle = 0.03 * np.sin(6 * u + 31 * k)
    return wrap(turn, lean, cup, lip, length) + ruffle
# letters.py > lay_text()|setting the type
def lay_text(sheet, text):
    """Set your words on a curved page, one letter at a time."""
    rows = int(sheet.length / LEADING)
    for row in range(rows):
        room = sheet.width(row) / ADVANCE
        for column in range(int(room)):
            letter = next(text)
            if letter.isspace():
                continue
            yield letter, sheet.at(column, row), sheet.normal
# rose.py > open()|blooming
def open(t):
    """Outer petals let go first. The heart goes last."""
    late = 2.6 * (1 - k)
    bloom = smooth(6.1 + late, 10.1 + late, t)
    sway = 0.030 * np.sin(0.9 * t)
    parts = {
        "petals": grow_petals(bloom, t),
        "stem": grow_stem(t),
        "leaves": grow_leaves(t),
    }
    return lean_with(sway, parts)
# drift.py > release()|letting letters go
def release(age, home, normal):
    """A few letters peel off, rise, and are gone."""
    push = normal * (0.22 * age + 0.05 * age ** 2)
    rise = np.array([0, 0.14, 0]) * age ** 1.5
    wind = 0.10 * age * curl(home * 1.6)
    return home + push + rise + wind`.split('\n');
const CODE_TEXT = CODE.filter(l => l[0] !== '#').join(' ').replace(/\s+/g, ' ');
// when each part of the listing is on screen, in seconds
const PARTS = [0, 1.7, 3.1, 5.6, 7.4, 10.6, 13];

// ---------- The rose: tens of thousands of letters, each a small quad laid on a petal ----------
// deep, middle and light of each flower
const TINTS = { pink: ['Pink', '#96083a', '#f0327c', '#ff8fc4'], red: ['Red', '#5e0212', '#d5142f', '#ff8a7a'], white: ['White', '#8f6f78', '#eadad8', '#fffaf4'], yellow: ['Yellow', '#a04c04', '#f5ae1f', '#ffeb9c'], violet: ['Violet', '#3d1b86', '#9560ea', '#dfc6ff'], blue: ['Blue', '#0f3290', '#4a86ee', '#c0dcff'] };
const END = 15, NOTE_AT = 11.6;

const rose = (() => {
  const cv = $('flower'), gl = cv.getContext('webgl2', { antialias: false, alpha: false, powerPreference: 'high-performance' });
  if (!gl) return null;
  const SHAPE = `
uniform float T; uniform vec3 X, Y, Z, E, c0, c1, c2; uniform vec4 P;
float ease(float x){ x = clamp(x, 0., 1.); return x*x*(3. - 2.*x); }
vec2 arc(float A, float B, float L, float v){ if (abs(B) < .02) B = .02; float e = A + B*v; return L/B*vec2(cos(A) - cos(e), sin(e) - sin(A)); }
const float LIP = .62;
float plen(float l){ return mix(.98, 1.22, l); }
float pwid(float l, float v){ float t = max(v - .55, 0.)/.45; return mix(.26, .86, l)*pow(max(v, .0001), .55)*(1. - .36*t*t); }
float lwid(float v){ return .20*pow(max(sin(3.1416*pow(clamp(v*.985 + .012, 0., 1.), .8)), 0.), .85)*(.92 + .16*abs(fract(v*12.) - .5)); }
float openAt(float l, float sd){ return .06*ease((T - 3.)/3.) + .94*ease((T - 6.1 - (1. - l)*2.6 - sd*.5)/4.) + .012*sin(1.6*T + sd*6.); }
vec3 stemAt(float y){ return vec3(.13*sin(1.2*y + .3) - .038, y, .04*sin(y*1.7)); }
vec3 sway(vec3 p){ float k = (p.y + 2.1); return p + vec3(sin(T*.9), 0., .7*cos(T*.63))*k*k*.0085; }
// k: heading, layer (0 heart, 1 outside), seed, kind (0 petal, 1 stem, 2 leaf, 3 sepal). u runs across, v from base to tip
vec3 place(vec4 k, float h, float u, float v){
  float l = k.y, sd = k.z, kind = k.w, au = abs(u);
  if (kind > .5 && kind < 1.5) {
    float y = -2.1*(1. - v), g = .045 + .055*exp(y*9.);
    return sway(stemAt(y) + vec3(cos(u*3.1416), 0., sin(u*3.1416))*g);
  }
  vec2 p; float e, w, R, o = 1.;
  if (kind < .5) {
    o = openAt(l, sd);
    v *= 1. - .20*pow(au, 2.4) + .012*sin(u*9. + sd*40.);
    float L = plen(l)*(.95 + .1*sd);
    float A = mix(mix(.18, .84, l), mix(.03, 1.72, pow(l, .74)) + .13*(sd - .5), o);
    float B = mix(-mix(.30, 1.95, l), -mix(.05, .95, l), o), C = mix(-.9, mix(1.1, 2.7, l), o);
    float e1 = A + B*LIP;
    if (v < LIP) { p = arc(A, B, L, v); e = A + B*v; } else { p = arc(A, B, L, LIP) + arc(e1, C, L, v - LIP); e = e1 + C*(v - LIP); }
    w = pwid(l, v); p.x += .015 + .05*l;
    R = mix(max(p.x, .10), mix(.17, 1.15, l), o);
  } else if (kind < 2.5) {
    float grown = ease((T - 1.8)/3.);
    p = arc(.50, 2.1*grown + .1, 1.02 - .22*l, v); e = .50 + (2.1*grown + .1)*v; w = lwid(v)*(1. - .12*l); R = .22; p.x += .04;
  } else {
    float A = mix(1.15, 1.75, ease((T - 6.)/4.));
    p = arc(A, .5, .44, v); e = A + .5*v; w = .15*pow(max(sin(3.1416*(v*.9 + .08)), 0.), .8); R = .3; p.x += .05;
  }
  R = max(R, w/1.5);
  float th = u*w/R, lat = R*sin(th), into = R*(1. - cos(th));
  if (kind < .5) into -= o*l*.16*au*au*au*v;                       // the sides roll back a little
  if (kind < .5) into += o*.03*v*sin(u*6. + sd*31.)*smoothstep(.3, 1., v);
  p += vec2(-cos(e), sin(e))*into;
  float cp = cos(k.x), sp = sin(k.x);
  vec3 q = vec3(cp*p.x - sp*lat, p.y, sp*p.x + cp*lat);
  if (kind < .5) { float t = .10*o; q = vec3(q.x, q.y*cos(t) - q.z*sin(t), q.y*sin(t) + q.z*cos(t)); q.y += .02; }
  if (kind > 1.5 && kind < 2.5) q += stemAt(h);
  return sway(q);
}
const vec3 LAMP = vec3(-.36, .84, .41);
// how a petal or leaf takes the light at a point; f is the side we see
vec3 paint(vec4 k, float u, float v, vec3 n, float r, vec3 at){
  float d = dot(n, LAMP), lit = .30 + .70*pow(clamp(d*.5 + .5, 0., 1.), 1.5), rim = smoothstep(.80, .99, v + .05*u*u);
  if (k.w < .5) {
    float o = clamp(openAt(k.y, k.z), 0., 1.), deep = smoothstep(mix(.10, .34, o), mix(.80, .98, o), v + .06*u*u);
    float g = clamp(deep*.42 + rim*.46*mix(.6, 1., lit) + (r - .5)*.18, 0., 1.);
    vec3 c = g < .5 ? mix(c0, c1, g*2.) : mix(c1, c2, g*2. - 1.);
    return c*lit*mix(.13, 1.15, deep)*mix(1., .86 + .2*k.y, o);
  }
  vec3 c = mix(vec3(.03, .30, .18), vec3(.22, .88, .56), clamp(r*.55 + lit*.5, 0., 1.));
  float shade = k.w > 2.5 ? .8 : 1. - .55*ease((T - 7.)/4.)*smoothstep(-1.1, -.1, at.y);
  return c*lit*1.1*shade;
}
vec4 project(vec3 p){ vec3 d = p - E; float z = dot(d, Z); return vec4(dot(d, X)*P.x - P.z*z, dot(d, Y)*P.y - P.w*z, -z*1.0067 - .2007, -z); }
`;
  const VS = `#version 300 es
precision highp float;
in vec2 q; in vec4 a, k, c, r; in float h;
out vec2 uv; out vec4 col;
${SHAPE}
void main(){
  float kind = k.w, s = a.w, show = 1., go; vec2 m = q - .5;
  float drift = kind > 3.5 ? 1. : 0.; vec4 K = drift > .5 ? vec4(k.xyz, 0.) : k;
  float L = K.w < .5 ? plen(k.y) : K.w < 1.5 ? 2.1 : K.w < 2.5 ? 1. : .44;
  float W = K.w < .5 ? pwid(k.y, max(a.y, .03)) : K.w < 1.5 ? .15 : K.w < 2.5 ? max(lwid(a.y), .03) : .11;
  vec3 at = place(K, h, a.x, a.y), tu = place(K, h, a.x + .02, a.y) - at, tv = place(K, h, a.x, a.y + .015) - at;
  vec3 n = normalize(cross(tu, tv) + 1e-7); float f = dot(n, E - at) < 0. ? -1. : 1.;
  vec3 tint = paint(K, a.x, a.y, n*f, c.x, at), pos;
  if (drift > .5) {                                                 // a letter that has let go
    float age = mod(T - 11.4 + c.w*40., 6.5)*(.7 + .5*c.x), born = T - 11.4 - age;
    vec3 wind = vec3(sin(at.y*5. + c.y*9.), .5*sin(at.x*4. + c.z*9.), cos(at.x*5. + c.x*9.));
    vec3 p = at + n*f*(.22*age + .03*age*age)*.7 + vec3(0., .14, 0.)*pow(age, 1.4)*.6 + wind*.07*age;
    float sp = age*(c.y - .5)*2.; vec2 z = mat2(cos(sp), sin(sp), -sin(sp), cos(sp))*m*s;
    show = ease(age*2.)*(1. - ease((age - 3.)/2.))*step(0., T - 11.4 - age*.0)*ease((T - 11.4)/2.);
    pos = p + X*z.x + Y*z.y; tint = mix(c1, c2, c.z*c.z*.6)*.8; go = 1.;
  } else {
    vec2 d = a.z > .5 ? vec2(-m.y, m.x) : vec2(m.x*f, m.y);          // along the stem, or across the petal
    vec3 on = place(K, h, a.x + d.x*s/W, a.y + d.y*s/L), from; float late, dur;
    if (kind < .5) {                                                 // petals stream up the stem
      late = 2.9 + c.w*2.7 + k.y*1.4; dur = 2.1; float x = c.y*6.283, rr = .75 + 1.35*c.z;
      from = vec3(cos(x)*rr, -1.5 + 2.6*c.x*c.x, sin(x)*rr);
    } else if (kind < 1.5) { late = .2 + a.y*1.9 + c.w*.5; dur = .7; from = at + vec3((c.x - .5)*.35, .28*c.y, (c.z - .5)*.35); }
    else if (kind < 2.5) { late = 1.8 + a.y*1.1 + c.w*.9; dur = 1.2; from = at + vec3((c.x - .5)*.7, -.5*c.y - .1, (c.z - .5)*.7); }
    else { late = 2.8 + a.y*.6 + c.w*.6; dur = .9; from = at + vec3((c.x - .5)*.5, -.35*c.y, (c.z - .5)*.5); }
    float t = clamp((T - late)/dur, 0., 1.); go = ease(t); show = step(.0001, t)*min(1., t*5.);
    vec3 mid = mix(from, on, go); float whirl = (1. - go)*go*1.1*(c.y - .5);
    if (kind < .5) { float g = (1. - go)*(1. - go)*2.6, x = cos(g), y = sin(g); mid.xz = mat2(x, y, -y, x)*mid.xz; mid.y += whirl*.5; }
    vec3 loose = X*m.x*s*.8 + Y*m.y*s*.8;
    pos = mid + loose*(1. - go);
    tint = mix(kind < .5 ? mix(c0, c1, .55)*(.6 + .6*c.x) : tint*.7, tint*(.82 + .36*c.y), go);
  }
  col = vec4(tint, show); uv = r.xy + vec2(q.x, 1. - q.y)*r.zw;
  gl_Position = show < .01 ? vec4(2., 2., 2., 1.) : project(pos);
}`;
  const FS = `#version 300 es
precision mediump float; in vec2 uv; in vec4 col; uniform sampler2D tx; out vec4 f;
void main(){ float t = clamp(texture(tx, uv).r*1.9 - .1, 0., 1.)*col.a; if (t < .1) discard; f = vec4(col.rgb*1.22, t); }`;
  // a dark page under the letters, so the back of the flower does not show through the front
  const VP = `#version 300 es
precision highp float; in vec2 q; in vec4 k; in float h; out vec4 col;
${SHAPE}
void main(){
  vec3 at = place(k, h, q.x, q.y), n = normalize(cross(place(k, h, q.x + .02, q.y) - at, place(k, h, q.x, q.y + .015) - at) + 1e-7);
  if (dot(n, E - at) < 0.) n = -n;
  float in_ = k.w < .5 ? ease((T - 5.4 - k.y*1.1)/2.4) : k.w < 1.5 ? ease((T - 1. - q.y*1.9)*1.5) : ease((T - 3.6)/1.2);
  col = vec4(paint(k, q.x, q.y, n, .5, at)*(k.w < .5 ? .17 : .15), in_); gl_Position = project(at);
}`;
  const FP = `#version 300 es
precision mediump float; in vec4 col; out vec4 f; void main(){ if (col.a < .1) discard; f = col; }`;
  const VQ = `#version 300 es
in vec2 q; out vec2 uv; void main(){ uv = q; gl_Position = vec4(q*2. - 1., 0., 1.); }`;
  const FB = `#version 300 es
precision mediump float; in vec2 uv; uniform sampler2D tx; uniform vec2 d; out vec4 f;
void main(){ vec3 s = texture(tx, uv).rgb*.2; for (int i = 1; i < 5; i++) { float w = i == 1 ? .165 : i == 2 ? .12 : i == 3 ? .075 : .04; vec2 o = d*float(i)*1.5; s += (texture(tx, uv + o).rgb + texture(tx, uv - o).rgb)*w; } f = vec4(s, 1.); }`;
  const FC = `#version 300 es
precision mediump float; in vec2 uv; uniform sampler2D tx, g1, g2; out vec4 f;
void main(){ vec3 c = texture(tx, uv).rgb + texture(g1, uv).rgb*.42 + texture(g2, uv).rgb*.55; f = vec4(c + vec3(.012, .008, .014), 1.); }`;

  const make = (v, fr) => {
    const p = gl.createProgram();
    for (const [t, src] of [[gl.VERTEX_SHADER, v], [gl.FRAGMENT_SHADER, fr]]) { const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw Error(gl.getShaderInfoLog(s)); gl.attachShader(p, s); }
    gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(p));
    const u = {}; for (let i = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i--;) { const n = gl.getActiveUniform(p, i).name; u[n] = gl.getUniformLocation(p, n); }
    return { p, u, at: n => gl.getAttribLocation(p, n) };
  };
  let G, S, B, C; try { G = make(VS, FS); S = make(VP, FP); B = make(VQ, FB); C = make(VQ, FC); } catch (e) { console.error(e); return null; }
  const buf = (d, t = gl.ARRAY_BUFFER) => { const b = gl.createBuffer(); gl.bindBuffer(t, b); if (d) gl.bufferData(t, d, gl.STATIC_DRAW); return b; };
  const attr = (pr, n, size, stride, off, div) => { const l = pr.at(n); if (l < 0) return; gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, size, gl.FLOAT, false, stride, off); gl.vertexAttribDivisor(l, div); };
  const four = new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]);

  const small = Math.min(screen.width, screen.height) < 700;
  const golden = Math.PI * (3 - Math.sqrt(5)), N = 42, mix = (p, q, t) => p + (q - p) * t;
  const seeded = sd => () => { sd = (sd + 0x6d2b79f5) | 0; let t = Math.imul(sd ^ (sd >>> 15), 1 | sd); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const parts = []; { const r = seeded(11); for (let i = 0; i < N; i++) parts.push([i * golden, (i + .5) / N, r(), 0, 0]); parts.push([0, 0, 0, 1, 0]); [[3.0, 0, -1.02], [-.35, .1, -.62], [.75, 1, -1.5]].forEach(([p, l, y]) => parts.push([p, l, r(), 2, y])); for (let i = 0; i < 5; i++) parts.push([i * 1.2566 + .5, 0, r(), 3, 0]); }

  // letters
  const gVao = gl.createVertexArray(); gl.bindVertexArray(gVao); buf(four); attr(G, 'q', 2, 0, 0, 0);
  const inst = buf(); ['a', 'k', 'c', 'r'].forEach((n, i) => attr(G, n, 4, 68, i * 16, 1)); attr(G, 'h', 1, 68, 64, 1);
  // pages
  const sVao = gl.createVertexArray(), NU = 14, NV = 18; gl.bindVertexArray(sVao);
  { const g = [], ix = []; for (let j = 0; j <= NV; j++) for (let i = 0; i <= NU; i++) g.push(i / NU * 2 - 1, .01 + .985 * j / NV); for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) { const o = j * (NU + 1) + i; ix.push(o, o + 1, o + NU + 1, o + 1, o + NU + 2, o + NU + 1); }
    buf(new Float32Array(g)); attr(S, 'q', 2, 0, 0, 0); buf(new Float32Array(parts.flat())); attr(S, 'k', 4, 20, 0, 1); attr(S, 'h', 1, 20, 16, 1); buf(new Uint16Array(ix), gl.ELEMENT_ARRAY_BUFFER); }
  const qVao = gl.createVertexArray(); gl.bindVertexArray(qVao); buf(four); gl.enableVertexAttribArray(0); gl.bindAttribLocation(B.p, 0, 'q'); gl.linkProgram(B.p); gl.bindAttribLocation(C.p, 0, 'q'); gl.linkProgram(C.p);
  for (const pr of [B, C]) for (const n in pr.u) pr.u[n] = gl.getUniformLocation(pr.p, n);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const tex = gl.createTexture();

  let count = 0, tint = 'pink', key = null;
  const letters = s => globalThis.Intl?.Segmenter ? [...new Intl.Segmenter().segment(s)].map(x => x.segment) : Array.from(s);
  // Set a text on the flower. The same text always gives the same flower.
  function setText(text) {
    text = (text || '').replace(/\s+/g, ' ').trim() || CODE_TEXT; if (text === key) return; key = text;
    const seq = letters(text + ' '), set = [...new Set(seq.filter(c => c !== ' '))].slice(0, 256), CELL = 128, S0 = 2048;
    const c = document.createElement('canvas'); c.width = c.height = S0; const x = c.getContext('2d'); x.fillStyle = '#000'; x.fillRect(0, 0, S0, S0); x.fillStyle = '#fff'; x.textAlign = 'center'; x.textBaseline = 'middle';
    x.font = '700 92px "JetBrains Mono",ui-monospace,Menlo,Consolas,monospace';
    const wide = {}; set.forEach((g, i) => { const w = x.measureText(g).width; wide[g] = [i, Math.min(1.35, Math.max(.6, w / 92))]; x.fillText(g, (i % 16 + .5) * CELL, (Math.floor(i / 16) + .53) * CELL, CELL - 6); });
    gl.bindTexture(gl.TEXTURE_2D, tex); gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, gl.RED, gl.UNSIGNED_BYTE, c); gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAX_LOD, 4);
    const rnd = seeded(7), em = small ? .044 : .036, out = []; let n = 0;
    const put = (u, v, along, s, k, g) => { const i = wide[g]?.[0]; if (i === undefined) return; out.push([u, v, along, s * CELL / 92, k[0], k[1], k[2], k[3], rnd(), rnd(), rnd(), rnd(), (i % 16) / 16, Math.floor(i / 16) / 16, 1 / 16, 1 / 16, k[4]]); };
    const next = () => seq[n++ % seq.length], adv = g => g === ' ' ? .45 : wide[g]?.[1] ?? .6;
    for (const k of parts) {
      const l = k[1];
      if (k[3] === 0 || k[3] === 3) {            // rows across a petal
        const L = k[3] ? .44 : mix(.98, 1.22, l), W = v => k[3] ? .15 * Math.sin(Math.PI * (v * .9 + .08)) ** .8 : mix(.26, .86, l) * v ** .55 * (1 - .36 * (Math.max(v - .55, 0) / .45) ** 2), s = em * (k[3] ? .9 : mix(.88, 1.04, l));
        const rows = Math.round(L * .97 / (s * .98)); for (let j = 0; j < rows; j++) { const v = .035 + .955 * (j + .5) / rows, w = W(v); if (v < .3 && !k[3] && j % 2) continue; let p = -w; while (p < w) { const g = next(), d = adv(g) * s; if (p + d > w) break; put((p + d / 2) / w, v, 0, s, k, g); p += d; } }
      } else {                                   // lines along the stem and the leaves
        const leaf = k[3] === 2, L = leaf ? 1.02 - .22 * l : 2.1, s = em * .86, W = leaf ? .19 : .15, cols = Math.round(2 * W / (s * .95));
        for (let j = 0; j < cols; j++) { let p = rnd() * s; while (p < L * .99) { const g = next(), v = p / L, d = adv(g) * s; const w = leaf ? .2 * Math.max(0, Math.sin(Math.PI * v ** .8)) ** .85 : 1; if (rnd() < (leaf ? Math.min(1, w / W * 1.15) : 1)) put(-1 + 2 * (j + .5) / cols, v, 1, s, k, g); p += d; } }
      }
    }
    for (let i = 0; i < (small ? 300 : 480); i++) { const p = parts[Math.floor(N * Math.sqrt(rnd()))]; let g = next(); if (g === ' ') g = next(); put(rnd() * 1.8 - .9, .5 + rnd() * .48, 0, em * 1.05, [p[0], p[1], p[2], 4, 0], g); }
    for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
    const f = new Float32Array(out.length * 17); out.forEach((o, i) => f.set(o, i * 17));
    gl.bindBuffer(gl.ARRAY_BUFFER, inst); gl.bufferData(gl.ARRAY_BUFFER, f, gl.STATIC_DRAW); count = out.length;
  }

  // pictures drawn off screen: the scene, and two sizes of glow
  const target = () => ({ f: gl.createFramebuffer(), t: gl.createTexture() }), ms = { f: gl.createFramebuffer(), c: gl.createRenderbuffer(), d: gl.createRenderbuffer() }, full = target(), g1 = target(), h1 = target(), g2 = target(), h2 = target(); let FW = 0, FH = 0;
  function sizeTo(w, h) {
    if (w === FW && h === FH) return; FW = w; FH = h; const n = Math.min(4, gl.getParameter(gl.MAX_SAMPLES));
    gl.bindFramebuffer(gl.FRAMEBUFFER, ms.f);
    gl.bindRenderbuffer(gl.RENDERBUFFER, ms.c); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, n, gl.RGBA8, w, h); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, ms.c);
    gl.bindRenderbuffer(gl.RENDERBUFFER, ms.d); gl.renderbufferStorageMultisample(gl.RENDERBUFFER, n, gl.DEPTH_COMPONENT24, w, h); gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, ms.d);
    for (const [o, k] of [[full, 1], [g1, 4], [h1, 4], [g2, 12], [h2, 12]]) { o.w = Math.max(1, Math.round(w / k)); o.h = Math.max(1, Math.round(h / k)); gl.bindTexture(gl.TEXTURE_2D, o.t); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, o.w, o.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null); for (const [p, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, p, v); gl.bindFramebuffer(gl.FRAMEBUFFER, o.f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, o.t, 0); }
  }
  const rgb = h => [1, 3, 5].map(i => (parseInt(h.slice(i, i + 2), 16) / 255) ** 1.25), { cos, sin } = Math;

  let T = 0, turn = 0, tilt = .30, zoom = 1, vy = 0, last = 0, part = 1, dpr = Math.min(devicePixelRatio || 1, 2), slow = 0, seen = 0, hold = 0;
  // the part of the screen the rose should sit in: centre x, centre y, width, height
  let box = [.5, .5, 1, 1], want = box;
  function draw(w, h, t, bx, y, p, zm) {
    sizeTo(w, h); const f = 3.4, asp = w / h, tight = Math.min(1, bx[2] * asp / bx[3] / .9), room = bx[3] < .62 ? 2.75 : 3.45;
    const D = Math.max(room * f / 2 / bx[3], 2.62 * f / 2 / (bx[2] * asp)) / zm + .4, cy = room < 3 ? -.32 : -.60;
    const zv = [cos(p) * sin(y), sin(p), cos(p) * cos(y)], look = [(sin(t * .2) * .02), cy + (zm > 1 ? (1 - 1 / zm) * (.75) : 0), 0], c = TINTS[tint] || TINTS.pink;
    const set = pr => { gl.useProgram(pr.p); gl.uniform3f(pr.u.X, cos(y), 0, -sin(y)); gl.uniform3f(pr.u.Y, -sin(p) * sin(y), cos(p), -sin(p) * cos(y)); gl.uniform3fv(pr.u.Z, zv); gl.uniform3f(pr.u.E, zv[0] * D + look[0], zv[1] * D + look[1], zv[2] * D); gl.uniform4f(pr.u.P, f / asp, f, bx[0] * 2 - 1, 1 - bx[1] * 2); gl.uniform1f(pr.u.T, t);[1, 2, 3].forEach(i => gl.uniform3fv(pr.u['c' + (i - 1)], rgb(c[i]))); };
    gl.bindFramebuffer(gl.FRAMEBUFFER, ms.f); gl.viewport(0, 0, w, h); gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.enable(gl.DEPTH_TEST); gl.enable(gl.SAMPLE_ALPHA_TO_COVERAGE);
    set(S); gl.bindVertexArray(sVao); gl.enable(gl.POLYGON_OFFSET_FILL); gl.polygonOffset(2, 6); gl.drawElementsInstanced(gl.TRIANGLES, NU * NV * 6, gl.UNSIGNED_SHORT, 0, parts.length); gl.disable(gl.POLYGON_OFFSET_FILL);
    set(G); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); gl.bindVertexArray(gVao); gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, Math.floor(count * part));
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.SAMPLE_ALPHA_TO_COVERAGE);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, ms.f); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, full.f); gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.useProgram(B.p); gl.bindVertexArray(qVao); const pass = (from, to, dx, dy) => { gl.bindFramebuffer(gl.FRAMEBUFFER, to.f); gl.viewport(0, 0, to.w, to.h); gl.bindTexture(gl.TEXTURE_2D, from.t); gl.uniform2f(B.u.d, dx / to.w, dy / to.h); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); };
    pass(full, h1, 1, 0); pass(h1, g1, 0, 1); pass(g1, h2, 1, 0); pass(h2, g2, 0, 1); pass(g2, h2, 1.6, 0); pass(h2, g2, 0, 1.6);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, w, h); gl.useProgram(C.p);[full, g1, g2].forEach((o, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, o.t); }); gl.uniform1i(C.u.tx, 0); gl.uniform1i(C.u.g1, 1); gl.uniform1i(C.u.g2, 2); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); gl.activeTexture(gl.TEXTURE0);
  }
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches, api = { still, onTime: null };
  function size() { const w = Math.round(innerWidth * dpr), h = Math.round(innerHeight * dpr); if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; } }
  const angle = () => turn + .10 + .30 * sin(T * .22) * (still ? 0 : 1);
  function frame(now) {
    requestAnimationFrame(frame); if (document.hidden) { last = now; return; }
    const real = now - last, dt = Math.min(.05, real / 1000 || 0); last = now; if (!still) T += dt;
    // a slow phone gets fewer pixels first, then fewer letters
    if (seen++ > 30 && real < 500) { slow = Math.max(0, slow + (real > 32 ? 1 : -.7)); if (slow > 24) { slow = 0; if (dpr > 1.2) dpr = Math.max(1.1, dpr * .75); else if (part > .5) part -= .15; } }
    turn += vy; vy *= .93; hold = Math.max(0, hold - dt);
    box = box.map((b, i) => still ? want[i] : b + (want[i] - b) * Math.min(1, dt * 2.4));
    size(); draw(cv.width, cv.height, T, box, angle(), tilt, zoom); api.onTime?.(T);
  }
  // turning it
  const pts = new Map(), clampTilt = v => Math.min(1.45, Math.max(-.35, v)), clampZoom = v => Math.min(5, Math.max(.7, v)); let gap = 0, moved = 0;
  cv.addEventListener('pointerdown', e => { cv.setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]); if (pts.size === 1) moved = 0; gap = 0; });
  cv.addEventListener('pointermove', e => {
    const p = pts.get(e.pointerId); if (!p) return; const dx = e.clientX - p[0], dy = e.clientY - p[1]; pts.set(e.pointerId, [e.clientX, e.clientY]); moved += Math.abs(dx) + Math.abs(dy);
    if (pts.size === 2) { const [m, n] = [...pts.values()], g = Math.hypot(m[0] - n[0], m[1] - n[1]); if (gap) zoom = clampZoom(zoom * g / gap); gap = g; return; }
    vy = -dx * .0018; turn -= dx * .006; tilt = clampTilt(tilt + dy * .005);
  });
  const up = e => { if (pts.delete(e.pointerId) && moved < 8 && e.type === 'pointerup') api.onTap?.(); gap = 0; };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  cv.addEventListener('wheel', e => { e.preventDefault(); zoom = clampZoom(zoom * Math.exp(-e.deltaY * .0012)); }, { passive: false });
  cv.addEventListener('keydown', e => { const k = { ArrowLeft: [-.15, 0], ArrowRight: [.15, 0], ArrowUp: [0, .12], ArrowDown: [0, -.12] }[e.key]; if (k) { e.preventDefault(); turn += k[0]; tilt = clampTilt(tilt + k[1]); } else if (e.key === '+' || e.key === '=') zoom = clampZoom(zoom * 1.2); else if (e.key === '-') zoom = clampZoom(zoom / 1.2); });
  cv.addEventListener('webglcontextlost', e => { e.preventDefault(); toast('The rose lost its picture. Reload the page to see it again.'); });

  return Object.assign(api, {
    look(t, text) { tint = t; setText(text); },
    again() { key = null; },
    play(from = 0) { T = still ? END + 1 : from; zoom = 1; tilt = .30; turn = 0; },
    seat(b) { want = b; }, time: () => T, count: () => Math.floor(count * part),
    start() { box = want; requestAnimationFrame(frame); },
    // one finished frame, for pictures and PDFs
    picture(w, h) { const p = part; part = 1; cv.width = w; cv.height = h; draw(w, h, END + 1, [.5, .5, 1, 1], .1, .30, 1); const c = document.createElement('canvas'); c.width = w; c.height = h; c.getContext('2d').drawImage(cv, 0, 0); part = p; size(); return c; }
  });
})();
