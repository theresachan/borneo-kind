// The living backdrop. 1,000 replanted trees on a burnt hillside, driven by one number:
// story 0 = old forest, 1 = fire, 2 = seedlings, 3 = care, 4 = forest again.
// Trees, clouds, flames and smoke are pre-rendered from 3D simulations (see the image files beside this one).

export const TREES = 1000;
function rng(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const ss = (a, b, v) => { v = clamp((v - a) / (b - a)); return v * v * (3 - 2 * v); };
const lerp = (a, b, t) => a + (b - a) * t;

const hill = (x, z) => {
  const t = clamp((-z - 2) / 150);
  return t * t * 30 + t * 14 + Math.sin(x * .055 + z * .03) * 5.2 * t + Math.sin(x * .021 - z * .05) * 1.6 - 1.2;
};

const NOISE = `
float h21(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float vn(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h21(i),h21(i+vec2(1,0)),f.x),mix(h21(i+vec2(0,1)),h21(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<4;i++){s+=a*vn(p);p=p*2.03+7.1;a*=.5;}return s;}
float burnAt(float x,float r,float fire){return fire*1.65-.30-clamp((x+45.)/90.,0.,1.)*.95-r*.28;}`;

// One mood per chapter: which sky (0 day, 1 dawn), its tint, the mist colour, the light on trees, the ground.
const MOOD = [
  { sky: 0, tint: [1.06, 1.06, 1.06], hor: [.80, .83, .80], light: [1.24, 1.17, 1.02], ash: 0, mist: .0052, ember: .05, flame: 0 },
  { sky: .6, tint: [.50, .33, .25], hor: [.56, .27, .13], light: [.86, .60, .45], ash: .7, mist: .0098, ember: 1.5, flame: 1 },
  { sky: 1, tint: [1, .95, .90], hor: [.78, .67, .55], light: [1.30, 1.15, .95], ash: 1, mist: .0056, ember: .12, flame: .06 },
  { sky: 1, tint: [1, .99, .97], hor: [.82, .73, .61], light: [1.30, 1.18, .98], ash: .6, mist: .0058, ember: .10, flame: 0 },
  { sky: 0, tint: [1.10, 1.09, 1.07], hor: [.82, .86, .81], light: [1.24, 1.18, 1.04], ash: 0, mist: .0050, ember: .12, flame: 0 },
];
const SHOT = [ // camera position, look-at
  [[0, 8, 25], [0, 20, -50]],
  [[-5, 9, 19], [2, 16, -50]],
  [[4, 18, 13], [0, 11, -46]],
  [[3, 3.4, 6], [-1, 8.4, -30]],
  [[0, 17, 26], [0, 24, -50]],
];

export async function startForest(canvas, getStory) {
  const T = await import('./three.module.min.js');
  const calm = matchMedia('(prefers-reduced-motion:reduce)').matches;
  const gl = new T.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  gl.outputColorSpace = T.LinearSRGBColorSpace;
  const small = Math.min(innerWidth, innerHeight) < 600;
  gl.setPixelRatio(Math.min(devicePixelRatio, small ? 1.4 : 1.5));
  const scene = new T.Scene(), cam = new T.PerspectiveCamera(50, 1, .1, 600), L = new T.TextureLoader;
  const load = async (f, o = {}) => { const t = await L.loadAsync('./' + f); t.colorSpace = T.NoColorSpace; Object.assign(t, o); t.needsUpdate = true; return t; };
  const cut = { premultiplyAlpha: true, anisotropy: 4 };
  const [trees, under, fire, day, dawn, soil] = await Promise.all([load('trees.webp', cut), load('understory.webp', cut),
    load('fire.jpg', { generateMipmaps: false, minFilter: T.LinearFilter }), load('sky-day.jpg', { generateMipmaps: false, minFilter: T.LinearFilter }),
    load('sky-dawn.jpg', { generateMipmaps: false, minFilter: T.LinearFilter }), load('soil.jpg', { wrapS: T.RepeatWrapping, wrapT: T.RepeatWrapping, anisotropy: 8 })]);

  const vec = () => ({ value: new T.Vector3 });
  const U = {
    t: { value: 0 }, trees: { value: trees }, under: { value: under }, sheet: { value: fire }, day: { value: day }, dawn: { value: dawn }, soil: { value: soil },
    tint: vec(), hor: vec(), light: vec(), sky: { value: 0 }, ash: { value: 0 }, mist: { value: .01 }, fire: { value: 0 }, flame: { value: 0 },
    clear: { value: 0 }, plant: { value: 0 }, grow: { value: 0 }, ember: { value: 0 }, px: { value: 1 }, R: vec(), P: vec(), Q: vec(),
  };

  // Sky: volumetric clouds that drift slowly
  const sky = new T.Mesh(new T.PlaneGeometry(2, 2), new T.ShaderMaterial({
    depthTest: false, depthWrite: false, uniforms: U,
    vertexShader: 'varying vec2 v;void main(){v=position.xy;gl_Position=vec4(position.xy,1.,1.);}',
    fragmentShader: `varying vec2 v;uniform sampler2D day,dawn;uniform vec3 tint,hor,R,P,Q;uniform float t,sky,flame;${NOISE}
    vec3 both(vec2 u){return mix(texture2D(day,u).rgb,texture2D(dawn,u).rgb,sky);}
    void main(){vec3 d=normalize(Q+R*v.x+P*v.y);float az=degrees(atan(d.x,-d.z)),el=degrees(asin(d.y));vec2 u=vec2((az+60.)/120.,(el+6.)/60.);
      u.x+=sin(t*.016)*.05;u+=(vec2(vn(u*14.+t*.05),vn(u*14.+40.-t*.04))-.5)*.0045;vec3 c=both(clamp(u,.002,.998));c=mix(vec3(dot(c,vec3(.3,.5,.2))),c,1.22);
      c*=tint;c=mix(hor,c,smoothstep(.10,.34,u.y)*.75+.25*smoothstep(.0,.6,u.y));
      vec2 q=vec2(az*.035+t*.012,el*.05-t*.035);float s=fbm(q+fbm(q*1.7+t*.02)*.9);
      vec3 sm=mix(vec3(.95,.40,.13),vec3(.20,.135,.11),smoothstep(4.,36.,el+s*14.-7.));c=mix(c,sm*(.45+s*1.15),clamp(flame*1.15*smoothstep(.22,.62,s+.18*(1.-el/45.)),0.,.96));
      gl_FragColor=vec4(c,1.);}`,
  }));
  sky.frustumCulled = false; sky.renderOrder = -10; scene.add(sky);

  // Hillside: real soil, ash, charcoal and regrowth
  const geo = new T.PlaneGeometry(340, 210, 100, 80); geo.rotateX(-Math.PI / 2); geo.translate(0, 0, -72);
  const G = geo.attributes.position; for (let i = 0; i < G.count; i++) G.setY(i, hill(G.getX(i), G.getZ(i))); geo.computeVertexNormals();
  scene.add(new T.Mesh(geo, new T.ShaderMaterial({
    uniforms: U, vertexShader: 'varying vec3 w,n;varying float d;void main(){w=position;n=normal;vec4 m=modelViewMatrix*vec4(position,1.);d=-m.z;gl_Position=projectionMatrix*m;}',
    fragmentShader: `varying vec3 w,n;varying float d;uniform sampler2D soil;uniform vec3 hor,light;uniform float mist,flame,t,grow,ash,fire;${NOISE}
    float H(vec2 p){return dot(texture2D(soil,p*.16).rgb,vec3(.6))+dot(texture2D(soil,p.yx*.043+.3).rgb,vec3(1.1))+fbm(p*.55)*.9+fbm(p*.17)*1.5;}
    void main(){vec2 p=w.xz;float e=.10+d*.006,h=H(p);vec3 nn=normalize(n+vec3(h-H(p+vec2(e,0.)),.0,h-H(p+vec2(0.,e)))*vec3(.9,0.,.9)/(.6+e*2.));
      float li=.34+1.05*max(0.,dot(nn,normalize(vec3(.80,.52,-.22))));
      vec3 s=texture2D(soil,p*.16).rgb*.55+texture2D(soil,p.yx*.043+.3).rgb*.6;float g=dot(s,vec3(.333)),b=fbm(p*.16),c=fbm(p*.9);
      vec3 live=s*mix(vec3(.75,.80,.42),vec3(.95,.82,.60),smoothstep(.35,.7,c));
      vec3 char_=mix(vec3(g)*vec3(.62,.55,.50),vec3(.34,.32,.30)*(g*2.2+.35),smoothstep(.50,.72,b*.6+c*.42));char_=mix(char_,s*vec3(1.22,.90,.68),smoothstep(.52,.70,fbm(p*.11+9.))*.75);
      vec3 col=mix(live,char_,ash)*li*light*1.25;
      float k=burnAt(w.x,c,fire);float em=smoothstep(.56,.74,fbm(p*.8+vec2(0.,t*.02)))*smoothstep(.0,.25,k)*flame;col+=vec3(1.,.30,.04)*em*(.55+.45*sin(t*2.+w.x*3.))*1.1;
      float q=1.-exp(-d*mist);gl_FragColor=vec4(mix(col,hor,q),1.);}`,
  })));

  // Everything that stands on the hill, sorted far to near and drawn in bands so fire burns between the trees
  const BANDS = 5, NEAR = -5, FAR = -117;
  const bandOf = z => clamp(Math.floor((z - FAR) / (NEAR - FAR) * BANDS), 0, BANDS - 1);
  const VERT = `attribute vec3 at;attribute vec4 da;varying vec2 q;varying float d,up,rnd,kind,g,gone,bx;uniform float t,plant,grow,clear,fire,flame;${NOISE}`;
  const FRAG = `varying vec2 q;varying float d,up,rnd,kind,g,gone,bx;uniform sampler2D trees,under,sheet;uniform vec3 hor,light;uniform float mist,fire,t,flame,grow,ash;${NOISE}
    vec4 tree(){vec2 u=clamp(q,vec2(.004),vec2(.996));float k=floor(kind+.5),r=floor(k/4.);return texture2D(trees,vec2((mod(k,4.)+u.x)/4.,1.-(r+1.-u.y)/2.));}
    vec4 low(float row,float col){vec2 u=clamp(q,vec2(.006),vec2(.994));return texture2D(under,vec2((col+u.x)/4.,1.-(row+1.-u.y)*768./2646.));}
    vec3 fog(vec3 c,float a){float f=1.-exp(-d*mist);f=clamp(f+pow(1.-up,2.)*smoothstep(20.,95.,d)*.45*(1.-ash*.85),0.,1.);return mix(c,hor*a,f);}`;
  const COMMON = { uniforms: U, transparent: true, depthWrite: false, blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneMinusSrcAlphaFactor };
  const MAT = {
    old: new T.ShaderMaterial({ ...COMMON,
      vertexShader: VERT + `void main(){rnd=da.z;kind=da.y;bx=at.x;g=1.;float h=da.x;gone=rnd>.90?1.-smoothstep(.95,1.,clear):1.-smoothstep(rnd*.7,rnd*.7+.3,clear);up=uv.y;q=uv;
        float s=sin(t*.8+at.x*.35+at.z*.2)*.007*uv.y*uv.y;vec4 m=modelViewMatrix*vec4(at+vec3((position.x+s)*h*.6667*da.w,position.y*h,0.),1.);d=-m.z;gl_Position=projectionMatrix*m;if(gone<.003)gl_Position=vec4(2.,2.,2.,1.);}`,
      fragmentShader: FRAG + `void main(){vec4 a=tree(),k=low(floor(floor(kind+.5)/4.),mod(floor(kind+.5),4.));float n=vn(q*vec2(120.,180.)+rnd*40.)*.22+vn(q*vec2(34.,51.)+rnd*9.)*.30+vn(q*vec2(9.,14.)+rnd*5.)*.48;
        float e=burnAt(bx,rnd,fire)*1.5-n*.62+(1.-up)*.10;float gone2=smoothstep(.0,.22,e),sc=smoothstep(-.45,-.02,e);
        vec3 leaf=mix(a.rgb,vec3(dot(a.rgb,vec3(.4,.4,.2)))*vec3(1.05,.62,.34),sc*.85);leaf+=vec3(1.15,.44,.08)*(a.r+a.g)*1.7*smoothstep(-.16,.10,e)*step(.001,fire);
        vec4 c=mix(vec4(leaf,a.a),k,gone2);c*=gone;if(c.a<.012)discard;
        vec3 li=light*mix(.42,1.06,smoothstep(0.,.75,up));float near=smoothstep(-.35,.15,e)*(1.-smoothstep(.45,1.0,e))*flame;
        li+=vec3(1.35,.48,.10)*near*(1.15-up*.75)*(.8+.2*sin(t*7.+rnd*40.));vec3 em=vec3(1.,.28,.03)*k.a*gone2*flame*smoothstep(.40,.0,up)*smoothstep(.45,.8,n)*(.5+.5*sin(t*3.+rnd*30.+q.y*30.));
        gl_FragColor=vec4(fog(c.rgb*li+em*gone,c.a),c.a);}` }),
    fresh: new T.ShaderMaterial({ ...COMMON,
      vertexShader: VERT + `void main(){rnd=da.z;kind=da.y;bx=at.x;float born=smoothstep(rnd*.8,rnd*.8+.2,plant);g=smoothstep(0.,1.,clamp(grow*1.25-rnd*.25,0.,1.));
        float care=(2.0+rnd*1.2+smoothstep(0.,.12,grow)*1.5)*1.22;float h=mix(care,da.x,g)*born;gone=born;up=uv.y;q=uv;
        float s=sin(t*1.1+at.x*.8+at.z*.5)*mix(.022,.007,g)*uv.y*uv.y;vec4 m=modelViewMatrix*vec4(at+vec3((position.x+s)*h*.6667*mix(1.,da.w,g),position.y*h,0.),1.);d=-m.z;gl_Position=projectionMatrix*m;if(gone<.003)gl_Position=vec4(2.,2.,2.,1.);}`,
      fragmentShader: FRAG + `void main(){float f=smoothstep(.04,.34,g);vec4 c=f<.999?mix(low(2.,mod(floor(kind+.5),4.))*(1.-f*.3),tree(),f):tree();if(c.a<.012)discard;
        vec3 li=light*mix(1.42,mix(.42,1.06,smoothstep(0.,.75,up)),f);gl_FragColor=vec4(fog(c.rgb*li,c.a),c.a);}` }),
    shrub: new T.ShaderMaterial({ ...COMMON,
      vertexShader: VERT + `void main(){rnd=da.z;kind=da.y;bx=at.x;g=1.;float b=1.-smoothstep(.02,.22,burnAt(at.x,rnd,fire)+.1);float back=smoothstep(rnd*.75,rnd*.75+.25,smoothstep(.02,.55,grow));gone=max(b,back);float h=da.x*(.4+.6*gone);up=uv.y*.4;q=uv;
        float s=sin(t*1.2+at.x)*.02*uv.y;vec4 m=modelViewMatrix*vec4(at+vec3((position.x+s)*h*1.497*da.w,position.y*h,0.),1.);d=-m.z;gl_Position=projectionMatrix*m;if(gone<.003)gl_Position=vec4(2.,2.,2.,1.);}`,
      fragmentShader: FRAG + `void main(){vec2 u=clamp(q,vec2(.01),vec2(.99));vec4 c=texture2D(under,vec2((floor(kind+.5)+u.x)/4.,u.y*342./2646.))*gone;if(c.a<.012)discard;gl_FragColor=vec4(fog(c.rgb*light*mix(.40,.92,smoothstep(0.,.5,q.y)),c.a),c.a);}` }),
    flame: new T.ShaderMaterial({ ...COMMON, // da: size, start frame, random, 1 = flame / 2 = smoke plume
      vertexShader: VERT + `void main(){rnd=da.z;kind=da.y;bx=at.x;g=da.w;float e=burnAt(at.x,rnd,fire)*1.5;gone=g<1.5?smoothstep(-.18,.12,e)*(1.-smoothstep(.55,1.15,e)):smoothstep(-.1,.3,e)*(1.-smoothstep(1.3,2.2,e));gone*=smoothstep(0.,.3,flame);
        up=uv.y;q=vec2(fract(rnd*7.)>.5?uv.x:1.-uv.x,uv.y);float h=da.x*(g<1.5?.45+.55*gone:1.);vec4 m=modelViewMatrix*vec4(at+vec3(position.x*h*.686+(g<1.5?uv.y*uv.y*h*.10:uv.y*h*.38),position.y*h,0.),1.);d=-m.z;gl_Position=projectionMatrix*m;if(gone<.003)gl_Position=vec4(2.,2.,2.,1.);}`,
      fragmentShader: FRAG + `vec2 cel(float i){vec2 u=clamp(q,vec2(.01),vec2(.99));return texture2D(sheet,vec2((mod(i,8.)+u.x)/8.,1.-(floor(i/8.)+1.-u.y)/8.)).rg;}
        void main(){float f=mod(t*(g<1.5?22.:8.)+kind,64.),i=floor(f);vec2 s=mix(cel(i),cel(mod(i+1.,64.)),f-i);s*=smoothstep(0.,g<1.1?.10:.30,q.y-.06*vn(vec2(q.x*9.+rnd*20.,t*2.)));float fo=exp(-d*mist*.75);
        if(g<1.5){float e=s.r*s.r*5.4;vec3 x=vec3(e*1.9,e*.58*min(1.,pow(e,.55)),e*.11*min(1.5,e));x=(1.-exp(-x*1.5))*gone;x=pow(x,vec3(.82));float a=clamp(e*.55,0.,.85)*gone+s.g*.20*gone;vec3 sm=vec3(.10,.07,.055)*s.g*.20*gone;gl_FragColor=vec4((x+sm)*fo+hor*a*(1.-fo)*.5,a*(.35+.65*fo));}
        else{float a=clamp(s.g*2.4,0.,1.)*gone*.80*smoothstep(0.,.12,q.y);vec3 c=mix(vec3(.85,.36,.12),vec3(.20,.155,.13),smoothstep(.02,.50,q.y+s.g*.15));c*=.65+s.g*.8;gl_FragColor=vec4(mix(hor,c,fo*.85+.1)*a,a);}}` }),
  };
  const quad = new T.PlaneGeometry(1, 1); quad.translate(0, .5, 0);
  const meshes = { old: [], fresh: [], shrub: [], flame: [] };
  function plant(list, type, order) {
    for (let b = 0; b < BANDS; b++) {
      const l = list.filter(o => bandOf(o.z) === b).sort((p, q) => p.z - q.z), n = l.length; if (!n) continue;
      const q = new T.InstancedBufferGeometry(); q.index = quad.index; q.setAttribute('position', quad.attributes.position); q.setAttribute('uv', quad.attributes.uv); q.instanceCount = n;
      const a = new Float32Array(n * 3), d = new Float32Array(n * 4);
      l.forEach((o, i) => { a.set([o.x, o.y ?? hill(o.x, o.z) - (o.sink ?? .25), o.z], i * 3); d.set([o.h, o.k, o.r, o.f], i * 4); });
      q.setAttribute('at', new T.InstancedBufferAttribute(a, 3)); q.setAttribute('da', new T.InstancedBufferAttribute(d, 4));
      const m = new T.Mesh(q, MAT[type]); m.frustumCulled = false; m.renderOrder = b * 10 + order; scene.add(m); meshes[type].push(m);
    }
  }
  function stand(n, seed) {
    const r = rng(seed);
    return Array.from({ length: n }, () => {
      const z = NEAR - Math.pow(r(), .85) * 112, x = (r() * 2 - 1) * (22 - z * .74), k = Math.floor(r() * 8), tall = [1.12, 1.02, 1, 1.12, .86, .78, 1, .74][k];
      return { x, z, k, h: (15.5 + r() * 8) * tall * (r() < .07 ? 1.22 : 1), r: r(), f: .88 + r() * .3 };
    });
  }
  const old = stand(small ? 720 : 950, 5); plant(old, 'old', 1); plant(stand(TREES, 91), 'fresh', 2);
  { const r = rng(44); plant(Array.from({ length: small ? 420 : 760 }, () => { const z = 4 - Math.pow(r(), 1.3) * 100; return { x: (r() * 2 - 1) * (20 - z * .74), z: Math.min(z, 5), k: Math.floor(r() * 4), h: 2.6 + r() * 3, r: r(), f: .8 + r() * .5, sink: .5 }; }), 'shrub', 3); }
  { const r = rng(17), l = [], step = small ? 2 : 1.5;
    old.forEach((o, i) => { if (i % 3 && step > 1.6 && i % 2 || step < 1.6 && i % 3 === 1) return; l.push({ ...o, z: o.z + .2, h: o.h * (.7 + r() * .9), k: r() * 64, f: 1, sink: .6 }); if (r() < .45) l.push({ ...o, z: o.z + .25, y: hill(o.x, o.z) + o.h * (.42 + r() * .2), h: o.h * (.7 + r() * .6), k: r() * 64, f: 1.3 }); });
    for (let i = 0; i < (small ? 22 : 40); i++) { const z = -25 - r() * 90; l.push({ x: (r() * 2 - 1) * (22 - z * .7), z, h: 42 + r() * 34, k: r() * 64, r: r(), f: 2, sink: -4 }); }
    plant(l, 'flame', 4); }

  // Embers that later become drifting pollen
  const EN = small ? 260 : 520, ep = new Float32Array(EN * 3), er = rng(8);
  for (let i = 0; i < EN; i++) ep.set([(er() - .5) * 90, er(), 8 - er() * 75], i * 3);
  const eg = new T.BufferGeometry(); eg.setAttribute('position', new T.BufferAttribute(ep, 3));
  const em = new T.Points(eg, new T.ShaderMaterial({
    uniforms: U, transparent: true, depthWrite: false, depthTest: false, blending: T.AdditiveBlending,
    vertexShader: `uniform float t,ember,flame,px;varying float a;void main(){vec3 p=position;float s=fract(p.x*7.31),y=fract(p.y+t*(.012+.07*s*(.15+flame)));
      p.x+=sin(t*.5+p.y*40.)*2.5+flame*y*12.;p.z+=cos(t*.4+s*30.)*2.;p.y=y*36.-1.;vec4 m=modelViewMatrix*vec4(p,1.);
      a=ember*sin(y*3.1416)*(.45+.55*sin(t*(2.+s*5.)+s*60.));gl_Position=projectionMatrix*m;gl_PointSize=px*(9.+20.*s*s)/max(1.,-m.z*.32);}`,
    fragmentShader: 'varying float a;uniform float flame;void main(){float r=length(gl_PointCoord-.5)*2.;float k=exp(-r*r*6.)-.003;gl_FragColor=vec4(mix(vec3(1.,.95,.75),vec3(1.4,.50,.10),flame)*max(0.,k*a),1.);}',
  }));
  em.frustumCulled = false; em.renderOrder = 90; scene.add(em);

  let W = 0, H = 0;
  const size = () => { const w = canvas.clientWidth, h = canvas.clientHeight; if (w === W && h === H) return; W = w; H = h; gl.setSize(w, h, false); cam.aspect = w / h; cam.fov = w < h ? 62 : 48; cam.updateProjectionMatrix(); U.px.value = gl.getPixelRatio() * h / 800; };
  const pos = new T.Vector3, look = new T.Vector3, A = new T.Vector3, B = new T.Vector3, set = (u, a, b, f) => u.value.set(lerp(a[0], b[0], f), lerp(a[1], b[1], f), lerp(a[2], b[2], f));
  let s = getStory(), mx = 0, my = 0, tx = 0, ty = 0, t = 20, last = 0;
  if (matchMedia('(hover:hover)').matches) addEventListener('pointermove', e => { tx = e.clientX / innerWidth - .5; ty = e.clientY / innerHeight - .5; }, { passive: true });

  function frame(story) {
    size();
    const i = Math.min(3, Math.floor(story)), f = ss(.12, .88, story - i), a = MOOD[i], b = MOOD[i + 1];
    set(U.tint, a.tint, b.tint, f); set(U.hor, a.hor, b.hor, f); set(U.light, a.light, b.light, f);
    for (const k of ['sky', 'ash', 'mist', 'ember', 'flame']) U[k].value = lerp(a[k], b[k], f);
    U.fire.value = story <= 1 ? clamp((story - .1) / .9) * .70 : .70 + (story - 1) * 2.2; U.clear.value = ss(1.25, 1.85, story) * .94 + ss(2.4, 2.9, story) * .06;
    U.plant.value = ss(1.45, 2, story); U.grow.value = ss(2.45, 3, story) * .06 + ss(3.15, 3.95, story) * .94; U.t.value = t;
    const on = (k, v) => meshes[k].forEach(m => m.visible = v);
    on('old', U.clear.value < .9999); on('fresh', U.plant.value > 0); on('flame', story > .05 && story < 1.95); on('shrub', story < 1.6 || story > 2.4);
    A.fromArray(SHOT[i][0]); B.fromArray(SHOT[i + 1][0]); pos.lerpVectors(A, B, f);
    A.fromArray(SHOT[i][1]); B.fromArray(SHOT[i + 1][1]); look.lerpVectors(A, B, f);
    cam.position.set(pos.x + mx * 5 + (calm ? 0 : Math.sin(t * .09) * 1.4), pos.y - my * 2, pos.z); cam.lookAt(look.x + mx * 2, look.y, look.z); cam.updateMatrixWorld();
    const e = cam.matrixWorld.elements, k = Math.tan(cam.fov * Math.PI / 360); U.R.value.set(e[0], e[1], e[2]).multiplyScalar(k * cam.aspect); U.P.value.set(e[4], e[5], e[6]).multiplyScalar(k); U.Q.value.set(-e[8], -e[9], -e[10]);
    gl.render(scene, cam);
  }
  let live = true, raf = 0, seen = 0, slow = 18;
  const loop = now => {
    raf = 0; const gap = now - last, dt = Math.min(.05, gap / 1000 || 0); last = now;
    if (gap < 400 && ++seen > 20) { slow = slow * .95 + gap * .05; if (slow > 30 && gl.getPixelRatio() > .8) { gl.setPixelRatio(gl.getPixelRatio() * .8); W = 0; slow = 18; seen = 0; } } // ease off on slower phones
    if (!calm) t += dt;
    s += (getStory() - s) * (calm ? 1 : 1 - Math.exp(-dt * 5)); mx += (tx - mx) * .04; my += (ty - my) * .04;
    frame(s); if (live) raf = requestAnimationFrame(loop);
  };
  new IntersectionObserver(e => { live = e[0].isIntersecting; if (live && !raf) raf = requestAnimationFrame(loop); }).observe(canvas);
  frame(s); raf = requestAnimationFrame(loop);
  return { shot(v) { live = false; cancelAnimationFrame(raf); raf = 0; s = v; frame(v); } };
}
