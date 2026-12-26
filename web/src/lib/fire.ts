/**
 * Fire in Inklein's colors, drawn by the graphics chip (WebGL). `heat` from 0 to 1 sets how high it burns, and it
 * eases there, so the flames rise and fall between screens. Drawn at a reduced size and stopped while out of view.
 */
const VERT = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}';
const FRAG = `precision highp float;
uniform vec2 r;uniform float t,h;
float hash(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float noise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(hash(i),hash(i+vec2(1,0)),f.x),mix(hash(i+vec2(0,1)),hash(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float v=0.,a=.5;for(int i=0;i<5;i++){v+=a*noise(p);p=mat2(1.6,1.2,-1.2,1.6)*p;a*=.5;}return v;}
void main(){
  vec2 u=gl_FragCoord.xy/r;float s=r.x/r.y;vec2 p=vec2(u.x*max(s,.62)*2.6,u.y*2.6);
  float up=t*(.75+h*.55);
  vec2 q=vec2(fbm(p*1.1+vec2(0.,-up*.7)),fbm(p*1.1+vec2(5.2,-up*.8)));
  float n=fbm(vec2(p.x*1.5+(q.x-.5)*1.5,p.y*.8-up*1.25)+q*.6);
  float tongue=.72+.56*noise(vec2(p.x*1.05+t*.12,t*.32));
  float top=mix(.2,.66,h)*tongue;
  float v=(n-.18)*1.75*smoothstep(1.25,0.,u.y/top)+max(0.,.34-u.y/top*.55)*(.55+.45*h);
  vec3 c=vec3(0.);
  c=mix(c,vec3(.20,.015,.05),smoothstep(.10,.30,v));
  c=mix(c,vec3(.62,.086,.19),smoothstep(.26,.48,v));
  c=mix(c,vec3(1.,.26,.12),smoothstep(.46,.68,v));
  c=mix(c,vec3(1.,.66,.25),smoothstep(.66,.88,v));
  c=mix(c,vec3(1.,.95,.78),smoothstep(.90,1.12,v));
  c+=vec3(.30,.03,.06)*h*pow(max(0.,1.-u.y),3.)*.55;
  for(int k=0;k<3;k++){float fk=float(k);vec2 g=vec2(u.x*s*(7.+fk*4.)+sin(t*.7+u.y*7.+fk*2.)*.35,u.y*(7.+fk*4.)-t*(1.1+fk*.35));
    vec2 id=floor(g),f=fract(g)-.5;float e=hash(id+fk*17.);
    vec2 o=vec2(hash(id+3.1)-.5,hash(id+7.7)-.5)*.6;
    float d=smoothstep(.09,.0,length(f-o))*step(.93-h*.07,e)*(.5+.5*sin(t*9.+e*50.));
    c+=d*vec3(1.,.5,.2)*smoothstep(1.,.25,u.y)*(.4+h);}
  gl_FragColor=vec4(c,1.);}`;

export interface Fire { heat(v: number): void; stop(): void; /** Draw one exact moment (pictures and tests). */ draw(t: number, h?: number): void }

/** Null when the device can't draw it; the page then keeps its painted glow. `still`: one frame, no motion. */
export function lightFire(cv: HTMLCanvasElement, opts: { heat?: number; still?: boolean } = {}): Fire | null {
  const gl = cv.getContext('webgl', { alpha: false, antialias: false, depth: false, powerPreference: 'low-power', preserveDrawingBuffer: !!opts.still });
  if (!gl) return null;
  const sh = (type: number, src: string) => { const s = gl.createShader(type)!; gl.shaderSource(s, src); gl.compileShader(s); return s; };
  const pr = gl.createProgram()!;
  gl.attachShader(pr, sh(gl.VERTEX_SHADER, VERT)); gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, FRAG)); gl.linkProgram(pr);
  if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) return null;
  gl.useProgram(pr);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const at = gl.getAttribLocation(pr, 'p'); gl.enableVertexAttribArray(at); gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
  const R = gl.getUniformLocation(pr, 'r'), T = gl.getUniformLocation(pr, 't'), H = gl.getUniformLocation(pr, 'h');
  let want = opts.heat ?? .5, h = opts.still ? want : 0, time = 20, last = 0, raf = 0, on = true;
  const draw = (t: number, heat = h) => { gl.viewport(0, 0, cv.width, cv.height); gl.uniform2f(R, cv.width, cv.height); gl.uniform1f(T, t); gl.uniform1f(H, heat); gl.drawArrays(gl.TRIANGLES, 0, 3); };
  // Soft shapes don't need every pixel: at most about 300,000 of them.
  const fit = () => { const w = cv.clientWidth || 1, k = cv.clientHeight || 1, s = Math.min(1, Math.sqrt(300_000 / (w * k))); cv.width = Math.max(1, Math.round(w * s)); cv.height = Math.max(1, Math.round(k * s)); if (opts.still) draw(time); };
  const ro = new ResizeObserver(fit); ro.observe(cv); fit();
  const tick = (now: number) => {
    if (!on) return;
    const dt = Math.min(.05, (now - last) / 1000 || 0); last = now; time += dt;
    h += (want - h) * Math.min(1, dt * 1.8);
    draw(time); raf = requestAnimationFrame(tick);
  };
  const seen = () => { cancelAnimationFrame(raf); if (on && !opts.still && document.visibilityState === 'visible') { last = performance.now(); raf = requestAnimationFrame(tick); } };
  document.addEventListener('visibilitychange', seen); seen();
  return {
    heat(v) { want = v; if (opts.still) { h = v; draw(time); } },
    stop() { on = false; cancelAnimationFrame(raf); ro.disconnect(); document.removeEventListener('visibilitychange', seen); gl.getExtension('WEBGL_lose_context')?.loseContext(); },
    draw,
  };
}
