// The camera. HDR frame, volumetric light through the shadow map, bloom, then the grade.
{
const T = globalThis.T, X = THREE;
const VS = 'varying vec2 u; void main(){ u=position.xy*.5+.5; gl_Position=vec4(position.xy,0.,1.); }';
T.makePost = function (gl) {
  const sc = new X.Scene(), cm = new X.OrthographicCamera(-1, 1, 1, -1, 0, 1), g = new X.BufferGeometry(); g.setAttribute('position', new X.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3)); const quad = new X.Mesh(g); quad.frustumCulled = false; sc.add(quad);
  const mat = (fs, un, o = {}) => new X.ShaderMaterial({ vertexShader: VS, fragmentShader: 'varying vec2 u;\n' + fs, uniforms: un, depthTest: false, depthWrite: false, ...o });
  const rt = (w, h, o = {}) => { const t = new X.WebGLRenderTarget(Math.max(1, w | 0), Math.max(1, h | 0), { type: X.HalfFloatType, format: X.RGBAFormat, minFilter: X.LinearFilter, magFilter: X.LinearFilter, depthBuffer: false, ...o }); t.texture.generateMipmaps = false; return t; };
  const deep = (w, h, o) => { const d = new X.DepthTexture(Math.max(1, w | 0), Math.max(1, h | 0), X.UnsignedIntType); d.minFilter = d.magFilter = X.NearestFilter; return rt(w, h, { depthBuffer: true, depthTexture: d, ...o }); };
  const draw = (m, to) => { quad.material = m; gl.setRenderTarget(to); gl.render(sc, cm); };
  // First squeeze also picks out what is brighter than paper; karis weights stop single pixels from sparkling.
  const pre = mat('uniform sampler2D t; uniform vec2 px; vec3 q(vec2 o){ vec3 c=min(texture2D(t,u+o*px).rgb,vec3(24.)); float b=max(c.r,max(c.g,c.b)); return c*(max(b-1.05,0.)/max(b,.001)); } void main(){ vec3 a=vec3(0.); float w=0.; for(int i=0;i<4;i++){ vec3 c=q(vec2(i<2?-1.:1.,(i&1)==0?-1.:1.)); float k=1./(1.+dot(c,vec3(.3,.5,.2))); a+=c*k; w+=k; } gl_FragColor=vec4(a/w,1.); }', { t: { value: null }, px: { value: new X.Vector2() } });
  const down = mat('uniform sampler2D t; uniform vec2 px; void main(){ vec3 a=texture2D(t,u).rgb*4.; a+=texture2D(t,u+px).rgb+texture2D(t,u-px).rgb+texture2D(t,u+vec2(px.x,-px.y)).rgb+texture2D(t,u+vec2(-px.x,px.y)).rgb; gl_FragColor=vec4(a/8.,1.); }', { t: { value: null }, px: { value: new X.Vector2() } });
  const upm = mat('uniform sampler2D t; uniform vec2 px; uniform float k; void main(){ vec3 a=(texture2D(t,u+vec2(px.x,0.)).rgb+texture2D(t,u-vec2(px.x,0.)).rgb+texture2D(t,u+vec2(0.,px.y)).rgb+texture2D(t,u-vec2(0.,px.y)).rgb)*2.; a+=texture2D(t,u+px).rgb+texture2D(t,u-px).rgb+texture2D(t,u+vec2(px.x,-px.y)).rgb+texture2D(t,u+vec2(-px.x,px.y)).rgb; gl_FragColor=vec4(a/12.*k,1.); }', { t: { value: null }, px: { value: new X.Vector2() }, k: { value: 1 } }, { blending: X.AdditiveBlending, transparent: true });
  // March each ray through the air and ask the shadow map, at every step, whether the sun gets there.
  const volU = { inv: { value: new X.Matrix4() }, cam: { value: new X.Vector3() }, sun: { value: new X.Vector3() }, sm: { value: null }, dp: { value: null }, smx: { value: new X.Matrix4() }, fr: { value: 0 }, thick: { value: 1 } };
  const vol = mat(`#include <packing>
uniform mat4 inv,smx; uniform vec3 cam,sun; uniform sampler2D sm; uniform highp sampler2D dp; uniform float fr,thick;
vec2 hit(vec3 o,vec3 d,float r){ float b=dot(o,d),c=dot(o,o)-r*r,q=b*b-c; if(q<0.) return vec2(1e5,-1e5); q=sqrt(q); return vec2(-b-q,-b+q); }
void main(){ vec4 f=inv*vec4(u*2.-1.,1.,1.); vec3 d=normalize(f.xyz/f.w-cam); vec2 a=hit(cam,d,1.3),b=hit(cam,d,1.004); if(a.y<=0.||a.x>a.y){ gl_FragColor=vec4(0.); return; }
  float t0=max(0.,a.x),t1=b.x<b.y&&b.x>0.?b.x:a.y; float dz=texture2D(dp,u).r; if(dz<1.){ vec4 h=inv*vec4(vec3(u,dz)*2.-1.,1.); t1=min(t1,distance(h.xyz/h.w,cam)); } t1=max(t1,t0); float st=(t1-t0)/float(STEPS); float dt=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))+fr*.618); float L=0.;
  for(int i=0;i<STEPS;i++){ vec3 p=cam+d*(t0+(float(i)+dt)*st); float r=length(p); float den=exp(-max(0.,r-1.)*11.5); vec4 s=smx*vec4(p,1.); s.xyz/=s.w; float v=1.; if(all(greaterThan(s.xy,vec2(.002)))&&all(lessThan(s.xy,vec2(.998)))&&s.z<1.) v=step(s.z-.0015,unpackRGBAToDepth(texture2D(sm,s.xy))); else { float k=dot(p,sun); v=k>0.||length(p-sun*k)>1.?1.:0.; } L+=v*den*st; }
  float mu=dot(d,sun), ph=.42+.9*pow(clamp(mu*.5+.5,0.,1.),3.); gl_FragColor=vec4(vec3(pow(L,1.25)*ph*thick*1.5),1.); }`, volU, { defines: { STEPS: 12 } });
  const cU = { t: { value: null }, bl: { value: null }, vo: { value: null }, vp: { value: new X.Vector2() }, hasB: { value: 0 }, hasV: { value: 0 }, asp: { value: 1 }, cut: { value: 0 }, time: { value: 0 }, war: { value: 0 }, love: { value: 0 }, lo: { value: 1 }, sk: { value: null }, hz: { value: null }, ex: { value: 1 }, star: { value: 0 }, moon: { value: -1 }, sp: { value: new X.Vector3() }, px: { value: 1 } };
  const comp = mat(`uniform sampler2D t,bl,vo; uniform vec2 vp; uniform float cut,hasB,hasV,asp,time,war,love,lo,ex,star,moon,px; uniform vec3 sk[4],hz,sp;
float h2(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }
vec3 sky(vec2 p){ vec2 q=(vec2(p.x,1.-p.y)-vec2(.34,.26))/vec2(.66,.74); float r=length(q)/1.4142; vec3 c=mix(sk[0],sk[1],smoothstep(0.,.36,r)); c=mix(c,sk[2],smoothstep(.3,.74,r)); c=mix(c,sk[3],smoothstep(.68,1.05,r));
  vec2 a=vec2(asp,1.); float g=exp(-length((p-sp.xy)*a)*3.6)*sp.z; c+=hz*g*.9;
  if(star>.01){ for(int k=0;k<2;k++){ float z=(k==0?15.:31.)*px; vec2 f=gl_FragCoord.xy/z+float(k)*37., i=floor(f); float n=h2(i); vec2 o=vec2(h2(i+3.1),h2(i+7.7))*.7+.15; float d=length(f-i-o)*z/px; float on=step(k==0?.93:.86,n); c+=mix(vec3(.75,.85,1.),vec3(1.,.86,.7),h2(i+1.3))*on*smoothstep(1.5,.1,d)*(.35+.65*h2(i+9.))*(.7+.3*sin(time*.05+n*90.))*star; }
    if(moon>=0.){ vec2 m=vec2(mix(.93,.07,moon),.8+.055*sin(moon*3.14)), q=(p-m)*a/.034; float d=length(q), e=length(q-vec2(.42,.2)); float cr=smoothstep(1.04,.96,d)*smoothstep(.86,.98,e); c+=vec3(1.,.95,.82)*cr*(.86+.14*h2(floor(q*5.)))*star*1.1+vec3(.35,.42,.75)*exp(-d*.75)*.3*star; } }
  return c; }
vec3 aces(vec3 x){ x*=.72*ex; return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),0.,1.); }
void main(){ vec4 s=texture2D(t,u); vec3 c=s.rgb;
  if(hasV>.5){ float v=(texture2D(vo,u).r*2.+texture2D(vo,u+vec2(vp.x,vp.y)).r+texture2D(vo,u-vec2(vp.x,vp.y)).r+texture2D(vo,u+vec2(vp.x,-vp.y)).r+texture2D(vo,u-vec2(vp.x,-vp.y)).r)/6.; c+=hz*v*mix(.4,.8,s.a); }
  if(hasB>.5) c+=texture2D(bl,u).rgb*.16;
  c=aces(c); float ca=clamp(s.a+max(c.r,c.g)*.7,0.,1.); c+=sky(u)*(1.-s.a)*(1.-cut);
  // The grade: plum in the shadows, honey in the lights, a soft shoulder, and the mood of the people on top.
  float l=dot(c,vec3(.2126,.7152,.0722)); vec3 sh=vec3(.055,.012,.06)*pow(1.-clamp(l,0.,1.),4.)*.45; c=c+sh*(.35+.65*s.a); c*=mix(vec3(.98,.98,1.05),vec3(1.05,1.005,.94),smoothstep(.04,.7,l));
  c=mix(vec3(l),c,1.1+love*.07-war*.36); c*=mix(vec3(1.),vec3(.93,.94,1.08),war*.8); c=mix(c,c*c*(3.-2.*c),.2+war*.16);
  vec2 q=(u-.5)*vec2(min(asp*1.5,1.),1.); c*=1.-dot(q,q)*(.42+war*.35);
  c=pow(max(c,0.),vec3(1./2.2)); float n=fract(sin(dot(gl_FragCoord.xy+mod(time,7.)*61.,vec2(12.9898,78.233)))*43758.5453)-.5; gl_FragColor=vec4(c+n*(1.6/255.+.012*(1.-l)*lo),1.); if(cut>.5) gl_FragColor=vec4(min(gl_FragColor.rgb,vec3(ca)),ca); }`, cU);

  let main = null, mips = [], volT = null, Q = null, W = 1, H = 1, frame = 0, msaa = 0;
  const free = () => { main?.depthTexture?.dispose(); main?.dispose(); volT?.dispose(); mips.forEach(m => m.dispose()); main = volT = null; mips = []; };
  // Not every phone can draw into every kind of buffer, so ask before trusting one.
  const works = t => { try { gl.setRenderTarget(t); const c = gl.getContext(), ok = c.checkFramebufferStatus(c.FRAMEBUFFER) === c.FRAMEBUFFER_COMPLETE; gl.setRenderTarget(null); return ok; } catch { return false; } };
  return {
    size(w, h, q) {
      free(); W = w; H = h; Q = q; main = deep(w, h, { samples: q.msaa }); msaa = q.msaa; if (!works(main)) { main.dispose(); msaa = 0; main = deep(w, h); } if (!works(main)) { main.dispose(); main = deep(w, h, { type: X.UnsignedByteType }); }
      if (q.bloom) { let a = w, b = h; for (let i = 0; i < q.bloom; i++) { a = Math.ceil(a / 2); b = Math.ceil(b / 2); if (b < 6 || a < 6) break; mips.push(rt(a, b)); } }
      if (q.vol) { volT = rt(w / q.vol, h / q.vol); if (vol.defines.STEPS !== q.steps) { vol.defines.STEPS = q.steps; vol.needsUpdate = true; } }
    },
    get target() { return main; },
    finish(cam, sun, look, dt) {
      frame++; cU.t.value = main.texture; cU.asp.value = W / H; cU.px.value = Math.max(.8, W / 393); cU.sk.value = look.sky.sky; cU.hz.value = look.sky.haze; cU.ex.value = look.sky.ex; cU.star.value = look.sky.star; cU.moon.value = look.sky.moonless ? -1 : look.sky.moon; cU.sp.value.copy(look.glow); cU.cut.value = look.cutout ? 1 : 0; cU.time.value = frame % 997; cU.war.value += (look.war - cU.war.value) * Math.min(1, dt * .6); cU.love.value += (look.love - cU.love.value) * Math.min(1, dt * .6);
      cU.hasV.value = 0; if (volT && sun.shadow.map) { volU.inv.value.multiplyMatrices(cam.matrixWorld, cam.projectionMatrixInverse); volU.cam.value.copy(cam.position); volU.sun.value.copy(look.sky.light); volU.sm.value = sun.shadow.map.texture; volU.smx.value.copy(sun.shadow.matrix); volU.fr.value = frame % 8; volU.thick.value = look.thick; volU.dp.value = main.depthTexture; draw(vol, volT); cU.vo.value = volT.texture; cU.vp.value.set(.75 / volT.width, .75 / volT.height); cU.hasV.value = 1; }
      cU.hasB.value = 0; if (mips.length) {
        pre.uniforms.t.value = main.texture; pre.uniforms.px.value.set(1 / W, 1 / H); draw(pre, mips[0]);
        for (let i = 1; i < mips.length; i++) { down.uniforms.t.value = mips[i - 1].texture; down.uniforms.px.value.set(1 / mips[i - 1].width, 1 / mips[i - 1].height); draw(down, mips[i]); }
        const ac = gl.autoClear; gl.autoClear = false; for (let i = mips.length - 1; i > 0; i--) { upm.uniforms.t.value = mips[i].texture; upm.uniforms.px.value.set(1 / mips[i].width, 1 / mips[i].height); upm.uniforms.k.value = 1.05; draw(upm, mips[i - 1]); } gl.autoClear = ac;
        cU.bl.value = mips[0].texture; cU.hasB.value = 1;
      }
      draw(comp, null);
    }
  };
};
}
