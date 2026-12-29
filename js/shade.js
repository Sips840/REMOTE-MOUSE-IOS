// Surfaces. Procedural PBR textures, the shared GLSL, and materials built on three's physical lighting.
{
const T = globalThis.T, X = THREE;
const M = T.shade = {};
M.lin = c => new X.Color(c).convertSRGBToLinear();

/* ---------- textures, made here and never downloaded ---------- */
// Four tileable layers: turf, rock, sand, and a soft one for snow, plaster and water. R tone, G and B slope, A roughness.
M.textures = async function (size = 256, tick = () => {}) {
  const S = size, out = new Uint8Array(S * S * 4 * 4), r = T.rng(77), N = 64, lat = new Float32Array(N * N); for (let i = 0; i < lat.length; i++) lat[i] = r();
  const vn = (x, y, p, o) => { // value noise that repeats every p cells
    const X0 = Math.floor(x), Y0 = Math.floor(y), u = x - X0, v = y - Y0, s = u * u * (3 - 2 * u), t = v * v * (3 - 2 * v), g = (a, b) => lat[((((b % p) + p) % p + o * 7) % N) * N + ((((a % p) + p) % p + o * 13) % N)];
    return (g(X0, Y0) * (1 - s) + g(X0 + 1, Y0) * s) * (1 - t) + (g(X0, Y0 + 1) * (1 - s) + g(X0 + 1, Y0 + 1) * s) * t;
  };
  const fbm = (x, y, p, n, o) => { let a = 0, w = .5, t = 0; for (let i = 0; i < n; i++) { a += vn(x * p, y * p, p, o + i) * w; t += w; w *= .55; p *= 2; if (p > 64) break; } return a / t; };
  const pts = Array.from({ length: 49 }, (_, i) => [(i % 7 + r()) / 7, (Math.floor(i / 7) + r()) / 7]);
  const cells = (x, y) => { let a = 9, b = 9; const cx = Math.floor(x * 7), cy = Math.floor(y * 7); for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) { const q = pts[((cy + j + 7) % 7) * 7 + (cx + i + 7) % 7]; let dx = Math.abs(q[0] - x), dy = Math.abs(q[1] - y); dx = Math.min(dx, 1 - dx); dy = Math.min(dy, 1 - dy); const d = Math.hypot(dx, dy) * 7; if (d < a) { b = a; a = d; } else if (d < b) b = d; } return b - a; };
  const F = [
    (x, y) => { const c = fbm(x, y, 8, 3, 1), f = vn(x * 64, y * 64, 64, 3); return [c * .6 + f * .4, .82 + c * .16]; },
    (x, y) => { const w = fbm(x, y, 4, 4, 5), k = Math.min(1, cells(x, y) * 2.4), s = .5 + .5 * Math.sin((y * 6 + w * 1.6) * 6.283); return [k * .5 + w * .35 + s * .15, .66 + .26 * w]; },
    (x, y) => { const w = fbm(x, y, 4, 3, 11), s = .5 + .5 * Math.sin((y * 9 + w * 3.4) * 6.283); return [s * .3 + w * .3 + vn(x * 64, y * 64, 64, 9) * .4, .88]; },
    (x, y) => { const w = fbm(x, y, 8, 3, 17); return [.55 + w * .45, .5 + w * .3]; }];
  const amp = [2.4, 4.2, 1.5, 1.1];
  for (let l = 0; l < 4; l++) {
    const h = new Float32Array(S * S), ro = new Float32Array(S * S); for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const a = F[l](x / S, y / S); h[y * S + x] = a[0]; ro[y * S + x] = a[1]; }
    for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { const i = (l * S * S + y * S + x) * 4, d = (a, b) => h[((b + S) % S) * S + (a + S) % S]; const q = v => Math.max(0, Math.min(255, Math.round(v * 255))); out[i] = q(h[y * S + x]); out[i + 1] = q(.5 + (d(x + 1, y) - d(x - 1, y)) * amp[l]); out[i + 2] = q(.5 + (d(x, y + 1) - d(x, y - 1)) * amp[l]); out[i + 3] = q(ro[y * S + x]); }
    tick((l + 1) / 4); await new Promise(r => setTimeout(r, 0));
  }
  const t = new X.DataArrayTexture(out, S, S, 4); t.format = X.RGBAFormat; t.type = X.UnsignedByteType; t.wrapS = t.wrapT = X.RepeatWrapping; t.minFilter = X.LinearMipmapLinearFilter; t.magFilter = X.LinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true; return t;
};

/* ---------- uniforms every material shares ---------- */
M.U = { uTex: { value: null }, uA: { value: null }, uB: { value: null }, uT: { value: 0 }, uSun: { value: new X.Vector3(0, 1, 0) }, uKey: { value: new X.Vector3(0, 1, 0) }, uKC: { value: new X.Color(2.5, 2.15, 1.7) }, uAC: { value: new X.Color(.36, .27, .32) }, uRefl: { value: null }, uReflOn: { value: 0 }, uRes: { value: new X.Vector2(1, 1) }, uNear: { value: 0 }, uTo: { value: new X.Vector4(0, 1, 0, 0) }, uToC: { value: new X.Color() }, uToR: { value: .2 }, uLamp: { value: 0 } };

// The world itself is two small float textures, one texel per cell. Land, sea, grass and reflections all read them.
M.CELL = `
uniform highp sampler2D uA, uB; // height wet tree scorch | normal, sign
ivec2 cel(float id){ int i=int(id+.5); return ivec2(i&127,i>>7); }
float rise(float h,float e){ return e>.12&&h<=0. ? 1.007 : 1.+(h>0.?.004+h*.17:h*.09); }
`;
M.NOISE = `
uniform highp sampler2DArray uTex;
vec4 tri(vec3 p,vec3 w,float s,float l){ return texture(uTex,vec3(p.zy*s,l))*w.x+texture(uTex,vec3(p.xz*s,l))*w.y+texture(uTex,vec3(p.xy*s,l))*w.z; }
vec3 triW(vec3 n){ vec3 w=pow(abs(n),vec3(5.)); return w/(w.x+w.y+w.z); }
// Slope of the surface in object space, gathered from the three projections.
vec3 triG(vec3 p,vec3 w,float s,float l,out vec4 c){ vec4 a=texture(uTex,vec3(p.zy*s,l)),b=texture(uTex,vec3(p.xz*s,l)),d=texture(uTex,vec3(p.xy*s,l)); c=a*w.x+b*w.y+d*w.z; vec2 x=a.gb-.5,y=b.gb-.5,z=d.gb-.5; return vec3(0.,x.y,x.x)*w.x+vec3(y.x,0.,y.y)*w.y+vec3(z.x,z.y,0.)*w.z; }
`;
const v3 = c => { const k = M.lin(c); return `vec3(${k.r.toFixed(4)},${k.g.toFixed(4)},${k.b.toFixed(4)})`; };
// What the ground is made of. n is a noise value that frays every border between biomes.
M.BIOME = `
vec3 biome(float h,float wet,float tree,float sc,float lat,float n,out vec4 k){
  float temp=1.-pow(lat,2.2), hh=h+(n-.5)*.055, w=clamp(wet+(n-.5)*.34,0.,1.);
  float sand=1.-smoothstep(.018,.046,hh), rock=smoothstep(.36,.56,hh), snow=smoothstep(0.,.13,max(.33-temp,h-.78+(1.-temp)*.38)+(n-.5)*.16);
  vec3 c=mix(${v3('#d9a04e')},${v3('#93a83a')},smoothstep(.16,.55,w)); c=mix(c,${v3('#3f7f35')},clamp(tree*.85+max(0.,w-.72)*1.6,0.,1.));
  c=mix(c,${v3('#f0d19a')},sand); c=mix(c,mix(${v3('#8d6a5c')},${v3('#c2a596')},smoothstep(.55,.85,hh)),rock); c=mix(c,${v3('#f7f3f2')},snow);
  c=mix(c,${v3('#241821')},clamp(sc*1.15,0.,.93)*(1.-snow*.5));
  k=vec4(sand*(1.-snow),rock*(1.-snow),snow,sc); return c; }
`;

/* ---------- physical materials with a little of our own code inside ---------- */
let env = null; const all = [];
M.setEnv = t => { const first = !env; env = t; for (const m of all) { m.envMap = t; if (first) m.needsUpdate = true; } };
M.std = function (key, o = {}, inj = {}) {
  const m = new X.MeshStandardMaterial({ roughness: .8, metalness: 0, envMapIntensity: .62, ...o }); m.envMap = env; all.push(m);
  m.customProgramCacheKey = () => key;
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, M.U);
    s.vertexShader = `uniform float uT;\nvarying vec3 vP,vNo,vW;varying float vSy,vId;\n${inj.vPars || ''}\n` + s.vertexShader
      .replace('#include <beginnormal_vertex>', inj.vNormal || '#include <beginnormal_vertex>')
      .replace('#include <begin_vertex>', `${inj.vPos || '#include <begin_vertex>'}
vP=transformed; vNo=objectNormal; vSy=1.; vId=0.;
#ifdef USE_INSTANCING
vSy=length(instanceMatrix[1].xyz); vId=fract(instanceMatrix[3].x*317.7+instanceMatrix[3].y*941.3); vW=(modelMatrix*instanceMatrix*vec4(transformed,1.)).xyz;
#else
vW=(modelMatrix*vec4(transformed,1.)).xyz;
#endif
${inj.vEnd || ''}`);
    s.fragmentShader = `uniform float uT,uNear,uLamp,uToR;uniform vec4 uTo;uniform vec3 uToC;uniform vec3 uSun,uKey,uKC;uniform mat3 normalMatrix;\nvarying vec3 vP,vNo,vW;varying float vSy,vId;\n${M.NOISE}\nvec3 thumb(vec3 p){ if(uTo.w<.004) return vec3(0.); float d=distance(normalize(p),uTo.xyz)/uToR, r=.92+.05*sin(uT*7.); return uToC*uTo.w*(smoothstep(.11,0.,abs(d-r))*1.5+smoothstep(1.,0.,d)*.22+smoothstep(.07,0.,abs(d-fract(uT*1.3)*r))*.35); }
float night(){ return max(uLamp,smoothstep(.16,-.14,dot(normalize(vW),uSun))); }\n${inj.fPars || ''}\n` + s.fragmentShader
      .replace('#include <map_fragment>', inj.fColor || '')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n' + (inj.fRough || ''))
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + (inj.fNormal || ''))
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n' + (inj.fGlow || ''))
      .replace('#include <output_fragment>', (inj.fEnd || '') + '\n#include <output_fragment>');
  };
  return m;
};

/* land: built entirely on the GPU from the cell textures */
const LANDV = `${M.CELL} attribute vec2 par; varying vec4 vD; varying float vE;`;
const LANDN = 'vec4 a0=texelFetch(uA,cel(par.x),0),a1=texelFetch(uA,cel(par.y),0),b0=texelFetch(uB,cel(par.x),0),b1=texelFetch(uB,cel(par.y),0); vec3 objectNormal=normalize(b0.xyz+b1.xyz);';
const LANDP = 'float mid=par.x==par.y?0.:1.; float bump=mid*(fract(sin(dot(position,vec3(127.1,311.7,74.7)))*43758.5)-.5)*(.004+.022*max(0.,min(a0.x,a1.x)-.25)); vD=(a0+a1)*.5; vE=max(b0.w,b1.w); vec3 transformed=position*((rise(a0.x,b0.w)+rise(a1.x,b1.w))*.5+bump);';
M.land = () => M.std('land', { roughness: 1 }, {
  vPars: LANDV, vNormal: LANDN, vPos: LANDP,
  fPars: `varying vec4 vD; varying float vE; ${M.BIOME} vec4 kd; vec3 gr; vec4 gt; float cav;`,
  fColor: `vec3 on=normalize(vNo), tw=triW(on); float lo=tri(vP,tw,3.1,0.).r, lo2=tri(vP,tw,1.3,3.).r; float nz=clamp((lo-.5)*1.5+(lo2-.77)*2.2+.5,0.,1.);
    vec3 gc=biome(vD.x,vD.y,vD.z,vD.w,abs(normalize(vP).y),nz,kd); float ly=kd.z>.5?3.:kd.x>.5?2.:0.;
    float sc=17.; vec4 t2; gr=triG(vP,tw,sc,ly,gt); vec3 g2=triG(vP,tw,sc*.62,1.,t2); gr=mix(gr,g2*1.35,kd.y); gt=mix(gt,t2,kd.y); cav=mix(.8,gt.r,.35+.65*uNear);
    gc*=.52+cav*.78; if(vD.x<=0.){ float ca=pow(1.-abs(tri(vP+vec3(uT*.006,0.,uT*.004),tw,9.,3.).r*2.-1.55),7.); gc=gc*exp(vD.x*vec3(16.,5.,5.5))*vec3(.6,.86,.84)+vec3(.5,.9,.7)*ca*.5*exp(vD.x*14.); }
    float eg=smoothstep(.1,.5,vE*(.7+lo*.6)); diffuseColor.rgb=mix(gc,${v3('#ff2f6e')},eg*.9);`,
  fRough: 'roughnessFactor=mix(gt.a,.45,kd.z*.4); if(vD.x<.02&&vD.x>-.05) roughnessFactor=mix(roughnessFactor,.28,smoothstep(.02,.0,vD.x));',
  fNormal: 'normal=normalize(normalMatrix*normalize(on-gr*(.55+.75*uNear)*(vD.x<0.?.3:1.)));',
  fGlow: `totalEmissiveRadiance+=thumb(vP); totalEmissiveRadiance+=${v3('#ff2f6e')}*eg*(.75+.5*sin(uT*1.6+vP.y*20.))*1.5; float em=smoothstep(.45,.95,vD.w)*smoothstep(.62,.35,gt.r); totalEmissiveRadiance+=vec3(5.,1.15,.12)*em*(.55+.45*sin(uT*7.+lo*40.));`
});
M.landDepth = () => { const m = new X.MeshDepthMaterial({ depthPacking: X.RGBADepthPacking }); m.customProgramCacheKey = () => 'landDepth'; m.onBeforeCompile = s => { Object.assign(s.uniforms, M.U); s.vertexShader = LANDV + '\n' + s.vertexShader.replace('#include <begin_vertex>', LANDN + LANDP); }; return m; };

/* sea */
M.sea = () => M.std('sea', { roughness: .13, transparent: true, envMapIntensity: .8 }, {
  vPars: LANDV, vNormal: 'vec3 objectNormal=normalize(position);', vPos: 'vec4 a0=texelFetch(uA,cel(par.x),0),a1=texelFetch(uA,cel(par.y),0); vD=(a0+a1)*.5; vE=0.; vec3 transformed=position*(1.+.0013*sin(position.x*31.+uT*1.1)*cos(position.z*27.-uT*.9));',
  fPars: 'varying vec4 vD; varying float vE; uniform sampler2D uRefl; uniform float uReflOn; uniform vec2 uRes; float fo; vec3 wg;',
  fColor: `vec3 on=normalize(vP), tw=triW(on); vec4 q1,q2; vec3 dr=vec3(uT*.0065,uT*.004,-uT*.005); wg=triG(vP+dr,tw,7.,3.,q1)+triG(vP.zxy-dr*1.4,tw.zxy,15.,0.,q2).yzx*.42;
    float dp=clamp(-vD.x*3.4,0.,1.), sh=1.-smoothstep(0.,.055,-vD.x+(q1.r-.75)*.03);
    fo=smoothstep(.5,.95,sin((-vD.x*150.)+uT*1.3+q1.r*9.)*.5+.5)*sh*.75+smoothstep(.02,.004,-vD.x)*.8; fo*=step(vD.x,.02);
    diffuseColor.rgb=mix(${v3('#1fb5ac')},${v3('#04405f')},pow(dp,.55)); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.95,.98,.96),fo); diffuseColor.a=mix(.58,.97,pow(dp,.4)); diffuseColor.a=max(diffuseColor.a,fo);`,
  fRough: 'roughnessFactor=mix(.2,.1,uNear)+fo*.6;', fGlow: 'vec3 th=thumb(vP); totalEmissiveRadiance+=th; diffuseColor.a=max(diffuseColor.a,min(.9,max(th.r,max(th.g,th.b))));',
  fNormal: 'normal=normalize(normalMatrix*normalize(on-wg*mix(.1,.34,uNear)));',
  fEnd: `float fr=.05+.95*pow(1.-clamp(dot(normal,normalize(vViewPosition)),0.,1.),4.); vec3 pn=normal-normalize(normalMatrix*on);
    vec4 rf=texture2D(uRefl,gl_FragCoord.xy/uRes+pn.xy*vec2(.05,.09)); float ra=rf.a*clamp(fr*1.6+.2,0.,.85)*uReflOn*(1.-fo); outgoingLight=mix(outgoingLight,rf.rgb/max(rf.a,.001),ra); diffuseColor.a=clamp(max(diffuseColor.a,max(ra,fr*.8)),0.,1.);`
});

/* things people build and things that grow */
M.tree = () => M.std('tree', { roughness: .92, color: 0xffffff }, {
  vPos: '#include <begin_vertex>\n#ifdef USE_INSTANCING\nfloat sw=max(0.,position.y-.006)*.075; transformed.x+=sin(uT*1.9+instanceMatrix[3].x*31.+instanceMatrix[3].y*23.)*sw; transformed.z+=cos(uT*1.4+instanceMatrix[3].z*29.)*sw;\n#endif',
  fColor: `float lf=texture(uTex,vec3(vP.xy*38.+vP.z*17.+vId,0.)).r; if(vP.y<.0075) diffuseColor.rgb=${v3('#4a2c20')}*2.; else diffuseColor.rgb*=.42+lf*.95+vP.y*7.;`,
  fRough: 'roughnessFactor=.95;', fGlow: 'totalEmissiveRadiance+=vec3(0.); if(vP.y>=.0075) totalEmissiveRadiance+=diffuseColor.rgb*.16*pow(clamp(dot(normalize(vW-cameraPosition),uKey)*.5+.5,0.,1.),2.)*uKC.g*.5;'
});
M.wall = () => M.std('wall', { roughness: .86 }, {
  fColor: `vec3 an=abs(vNo); float hu=(an.x>an.z?vP.z:vP.x)/.0125, hv=vP.y*vSy/.0062; vec4 pl=texture(uTex,vec3(vec2(hu,hv)*.35+vId*3.,3.)); diffuseColor.rgb*=.62+pl.r*.5;
    float bm=max(step(.43,abs(hu)),1.-step(.09,fract(hv+.04))); diffuseColor.rgb=mix(diffuseColor.rgb,${v3('#4b2a22')},bm*.85*step(an.y,.5)); vec2 wq=abs(vec2(fract(hu*2.)-.5,fract(hv)-.52)); float win=step(wq.x,.17)*step(wq.y,.23)*step(an.y,.5)*step(abs(hu),.46); diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.035,.03,.05),win);`,
  fRough: 'roughnessFactor=mix(.88,.12,win);', fGlow: 'float lit=step(.28,fract(vId*7.3+floor(hu*2.+4.)*.37+floor(hv)*.61+an.x*.5)); totalEmissiveRadiance+=vec3(11.,4.7,1.1)*win*lit*night()*(.86+.14*sin(uT*5.+vId*60.));'
});
M.roof = () => M.std('roof', { roughness: .7 }, { fColor: 'float ty=fract(vP.y*vSy*820.), tx=fract((abs(vNo.x)>abs(vNo.z)?vP.z:vP.x)*520.+floor(vP.y*vSy*820.)*.5); float tl=smoothstep(0.,.3,ty)*smoothstep(0.,.14,tx); diffuseColor.rgb*=.5+.62*tl+fract(sin(floor(vP.y*820.)*7.+floor(vP.x*520.)*3.)*91.)*.12;', fRough: 'roughnessFactor=.62+.25*(1.-tl);' });
M.stone = (key, o) => M.std(key, o, { fColor: 'vec4 st=tri(vP*vec3(1.,vSy*.6,1.),triW(vNo),1.7,1.); diffuseColor.rgb*=.5+st.r*.75;', fRough: 'roughnessFactor*=.7+st.a*.4;' });
M.cloud = () => M.std('cloud', { roughness: 1, color: 0xffffff, envMapIntensity: 1.1 }, { fColor: 'float cl=tri(vP*.35+vId,triW(vNo),1.,3.).r; diffuseColor.rgb*=.78+cl*.26;', fGlow: 'totalEmissiveRadiance+=uKC*vec3(.075,.05,.05);' });
M.skin = () => M.std('skin', { color: M.lin('#e08a62'), roughness: .5 }, {
  fColor: 'float rg=sin((length(vec2(vP.x*1.15,(vP.y-.118)*.8))*1500.)+tri(vP*18.,triW(vNo),1.,3.).r*3.)*.5+.5; float pad=smoothstep(.0,-.02,vP.z)*smoothstep(.05,.09,vP.y); diffuseColor.rgb*=.86+.14*rg*pad+.1*tri(vP*30.,triW(vNo),1.,0.).r;',
  fRough: 'roughnessFactor=.42+.25*rg*pad;', fGlow: 'float rim=pow(1.-clamp(dot(normalize(vViewPosition),normalize(vNormal)),0.,1.),2.5); totalEmissiveRadiance+=vec3(.55,.12,.05)*rim+diffuseColor.rgb*.14;'
});

/* ---------- the upside down world: same objects, turned inside out through the sea ---------- */
const MIR = `gl_Position=projectionMatrix*viewMatrix*vec4(vW*(2.-length(vW))/length(vW),1.);`;
const MIRF = `if(length(vW)<.9985||dot(vW,cameraPosition-vW)<0.) discard; float nl=max(0.,dot(normalize(vN),uKey)); float dy=smoothstep(-.12,.2,dot(normalize(vW),uKey)); gl_FragColor=vec4(c*(uAC+uKC*nl*dy)+glow,1.);`;
M.mirror = (color, glow = 0) => new X.ShaderMaterial({ side: X.BackSide, uniforms: { col: { value: color }, uKey: M.U.uKey, uKC: M.U.uKC, uAC: M.U.uAC, gw: { value: glow } },
  vertexShader: `uniform vec3 col; varying vec3 vW,vN,vC; void main(){ vec4 p=vec4(position,1.); vec3 n=normal; vC=col;
#ifdef USE_INSTANCING
p=instanceMatrix*p; n=mat3(instanceMatrix)*n;
#endif
#ifdef USE_INSTANCING_COLOR
vC*=instanceColor;
#endif
vW=(modelMatrix*p).xyz; vN=mat3(modelMatrix)*n; ${MIR} }`, fragmentShader: `uniform vec3 uKey,uKC,uAC; uniform float gw; varying vec3 vW,vN,vC; void main(){ vec3 c=vC,glow=vC*gw; ${MIRF} }` });
M.landMirror = () => new X.ShaderMaterial({ side: X.BackSide, uniforms: M.U, vertexShader: `${LANDV} ${M.BIOME} varying vec3 vW,vN,vC; void main(){ ${LANDN} ${LANDP} vec4 k; vC=biome(vD.x,vD.y,vD.z,vD.w,abs(position.y),.5,k); vW=(modelMatrix*vec4(transformed,1.)).xyz; vN=mat3(modelMatrix)*objectNormal; ${MIR} }`, fragmentShader: `uniform vec3 uKey,uKC,uAC; varying vec3 vW,vN,vC; void main(){ vec3 c=vC,glow=vec3(0.); ${MIRF} }` });

/* ---------- grass and flowers: no positions are stored anywhere, each blade works out where it is ---------- */
M.grass = faces => new X.ShaderMaterial({ side: X.DoubleSide, uniforms: { ...M.U, uF: { value: faces }, uD: { value: null }, uPer: { value: 1 }, uGo: { value: 0 }, uC: { value: new X.Vector3(0, 0, 1) }, uR: { value: .4 } },
  vertexShader: `${M.CELL} ${M.BIOME} uniform highp sampler2D uF,uD; uniform float uPer,uGo,uT,uR; uniform vec3 uC; varying vec3 vC,vW; varying float vH;
float h1(float n){ return fract(sin(n*12.9898)*43758.5453); }
void main(){
  int id=gl_InstanceID, fi=id/int(uPer); vec4 f=texelFetch(uF,ivec2(fi&31,fi>>5),0); float s=f.w+float(id%int(uPer))*3.17; float u=h1(s),v=h1(s+1.7); if(u+v>1.){u=1.-u;v=1.-v;} vec3 bc=vec3(u,v,1.-u-v);
  vec4 a=texelFetch(uA,cel(f.x),0),b=texelFetch(uA,cel(f.y),0),c=texelFetch(uA,cel(f.z),0),na=texelFetch(uB,cel(f.x),0),nb=texelFetch(uB,cel(f.y),0),nc=texelFetch(uB,cel(f.z),0);
  vec4 d=a*bc.x+b*bc.y+c*bc.z; vec3 g=texelFetch(uD,cel(f.x),0).xyz*rise(a.x,na.w)*bc.x+texelFetch(uD,cel(f.y),0).xyz*rise(b.x,nb.w)*bc.y+texelFetch(uD,cel(f.z),0).xyz*rise(c.x,nc.w)*bc.z;
  vec4 k; vec3 col=biome(d.x,d.y,d.z,d.w,abs(normalize(g).y),h1(s+4.),k); vec3 n=normalize(na.xyz*bc.x+nb.xyz*bc.y+nc.xyz*bc.z);
  float ok=step(.035,d.x)*step(k.x+k.y+k.z,.55)*step(d.w,.3)*step(.24,d.y)*step(h1(s+9.),.25+d.y); float fl=step(.965,h1(s+6.));
  float sz=ok*uGo*smoothstep(uR,uR*.7,distance(normalize(g),uC))*(.55+.75*h1(s+3.))*(1.+fl*.45); vec3 t=normalize(cross(n,vec3(h1(s+5.)-.5,h1(s+7.)-.5,h1(s+8.)-.5)+.01)); float w=position.y*position.y*(sin(uT*2.1+g.x*42.+g.y*31.)*.5+.35)*.0036;
  vec3 p=g+t*position.x*.0011*sz*(1.+fl*1.4*position.y)+n*position.y*.0072*sz+cross(n,t)*w*sz; vH=position.y; vec3 pet=h1(s+2.)<.4?vec3(1.,.93,.8):h1(s+2.)<.7?vec3(1.,.16,.34):vec3(1.,.62,.1); vC=mix(col*(.55+.95*vH)*(.8+.5*h1(s+10.)),pet,fl*step(.6,position.y)); vW=(modelMatrix*vec4(p,1.)).xyz; gl_Position=projectionMatrix*viewMatrix*vec4(vW,1.); }`,
  fragmentShader: `uniform vec3 uKey,uKC,uAC; varying vec3 vC,vW; varying float vH; void main(){ vec3 n=normalize(vW); float d=smoothstep(-.12,.45,dot(n,uKey)); float th=pow(clamp(dot(normalize(vW-cameraPosition),uKey)*.5+.5,0.,1.),3.)*vH; gl_FragColor=vec4(vC*(uAC+uKC*.88*d*(.62+.7*th)),1.); }` });
}
