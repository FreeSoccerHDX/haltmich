// Bewegung: lebende Kachelflächen (WebGL), Blicke, Funken und kleine Szenen.
// Alles steht still, wenn das Gerät weniger Bewegung will.
import { COLORS, avatar, calm, icon, svg } from "./art.js";

const OUT = "cubic-bezier(.16,1,.3,1)", IN = "cubic-bezier(.6,0,.9,.4)";
const PALETTE = COLORS.map(c => [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16) / 255));

// ---------- Kachelflächen ----------
// H: Flüssigkeit, die leer läuft. A: Glut, die aufbricht. L: zwei Lichter, die sich verlieren. T: Energie, die ausgeht. S: Fäden, die sich verheddern.
// Es wird immer nur aufgehellt, damit die dunkle Schrift lesbar bleibt.
const VERT = "attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}";
const FRAG = `
precision highp float;
uniform vec2 res, focus, poke;
uniform float kind, phase, time, from, to, wave, hit;
uniform vec3 cFrom, cTo;

float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p){
  vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p){ return noise(p) * .55 + noise(p * 2.1 + 7.) * .3 + noise(p * 4.3 + 19.) * .15; }

vec3 hunger(vec2 p, float l, vec3 c){
  float growl = smoothstep(2., 4., l) * pow(max(0., sin(time * 1.7)), 12.);
  float fill = mix(.9, .2, l / 4.);
  float a = fill + sin(p.x * 5. + phase * 1.6) * .03 + sin(p.x * 9. - phase * 2.1) * .012 + growl * sin(p.x * 46. + time * 34.) * .016;
  float b = fill + .07 + sin(p.x * 4. - phase * 1.2 + 2.) * .035;
  float px = 1.5 / res.y;
  c = mix(c, vec3(1), .16 * (1. - smoothstep(-px, px, p.y - b)));
  c = mix(c, vec3(1), .22 * (1. - smoothstep(-px, px, p.y - a)));
  c = mix(c, vec3(1), .5 * (1. - smoothstep(0., .012, abs(p.y - a))));
  for (float i = 0.; i < 6.; i++) {
    float s = hash(vec2(i, 3.)), y = fract(phase * (.07 + s * .1) + s * 7.);
    vec2 o = vec2(s * 1.3 + sin(phase + i * 2.) * .03, y * fill);
    float r = .012 + .022 * hash(vec2(i, 9.)), d = length(p - o);
    c = mix(c, vec3(1), .4 * (1. - smoothstep(0., px * 2., abs(d - r))) * step(p.y, a) * (1. - smoothstep(.8, 1., y)));
  }
  return c;
}
vec3 anger(vec2 p, float l, vec3 c){
  float heat = l / 4.;
  vec2 q = p * mix(1.5, 2.6, heat);
  vec2 w = vec2(fbm(q + phase * .35), fbm(q + 5.2 - phase * .28));
  float n = fbm(q + w * mix(.8, 2.4, heat) + vec2(0., -phase * .5));
  c = mix(c, vec3(1), .34 * smoothstep(.4, .75, n) * (1. - heat * .6));
  float crack = pow(1. - smoothstep(0., .11, abs(n - .5)), 2.);
  c = mix(c, vec3(1., .86, .46), crack * smoothstep(.3, 1., heat) * .9);
  for (float i = 0.; i < 9.; i++) {
    float s = hash(vec2(i, 1.)), y = fract(time * (.16 + s * .25) + s * 5.);
    vec2 o = vec2(hash(vec2(i, 4.)) * 1.35 + sin(time * 2. + i) * .04, y * 1.1);
    c = mix(c, vec3(1., .95, .7), (1. - smoothstep(.004, .016, length(p - o))) * (1. - y) * smoothstep(.6, 1., heat));
  }
  return c;
}
vec3 lonely(vec2 p, float l, vec3 c){
  float far = l / 4., asp = res.x / res.y;
  vec2 mid = vec2(asp * .5, .5);
  float ang = phase * .5 * (1. - far * .7) + .7;
  vec2 arm = vec2(cos(ang) * asp * .42, sin(ang) * .4) * mix(.32, 1., far);
  vec2 a = mid + arm, b = mid - arm;
  float ra = mix(.27, .13, far) * (1. + .05 * sin(time * 1.8)), rb = mix(.23, .08, far) * (1. + .05 * sin(time * 1.8 + far * 3.));
  float f = ra * ra / max(dot(p - a, p - a), .0001) + rb * rb / max(dot(p - b, p - b), .0001);
  c = mix(c, vec3(1), .16 * smoothstep(.25, 1., f));
  c = mix(c, vec3(1), .34 * smoothstep(.96, 1.04, f));
  float call = fract(time * .32), d = length(p - b);
  return mix(c, vec3(1), .6 * far * (1. - smoothstep(0., .018, abs(d - rb - call * .7))) * (1. - call));
}
vec3 tired(vec2 p, float l, vec3 c){
  for (float i = 0.; i < 6.; i++) {
    float on = clamp(5.6 - l * 1.2 - i, 0., 1.);
    float y = .12 + i * .155 + sin(p.x * (2.6 + i * .4) + phase * (1.3 + i * .17) + i * 1.7) * .06 + sin(p.x * 6. - phase * 1.9 + i) * .016;
    float d = abs(p.y - y), run = .55 + .45 * sin(p.x * 5. - phase * 4. + i * 2.4);
    c = mix(c, vec3(1), on * (.62 * (1. - smoothstep(0., .014, d)) * run + .16 * (1. - smoothstep(0., .11, d))));
  }
  return c;
}
vec3 stressed(vec2 p, float l, vec3 c){
  float mess = l / 4., m2 = mess * mess;
  vec2 q = p + m2 * .16 * vec2(sin(p.y * 9. + phase * 1.3), sin(p.x * 7. - phase));
  q += m2 * .1 * vec2(sin(q.y * 15. - phase * 1.7), cos(q.x * 13. + phase * 1.1));
  q.y += m2 * m2 * .008 * sin(time * 38. + p.x * 20.);
  for (float i = 0.; i < 6.; i++) {
    float y = .5 + (i - 2.5) * .16 * (1. - mess * .3) + sin(q.x * (1.4 + i * mess * 1.1) + phase * .6 + i * (.35 + mess * 2.)) * mix(.035, .2, mess);
    float d = abs(q.y - y);
    c = mix(c, vec3(1), .5 * (1. - smoothstep(.002, .016, d)) + .1 * (1. - smoothstep(0., .07, d)));
  }
  return c;
}
vec3 skin(vec2 p, float l, vec3 c){
  if (kind < .5) return hunger(p, l, c);
  if (kind < 1.5) return anger(p, l, c);
  if (kind < 2.5) return lonely(p, l, c);
  if (kind < 3.5) return tired(p, l, c);
  return stressed(p, l, c);
}
void main(){
  vec2 p = gl_FragCoord.xy / res.y;
  float light = 0.;
  if (hit < 1.) {
    vec2 v = p - poke; float d = length(v), e = d - hit * 1.5, s = exp(-e * e * 130.) * (1. - hit);
    p -= v / max(d, .001) * s * .09 * sin(e * 34.); light += s * .3;
  }
  vec3 c;
  if (wave < 1.) {
    vec2 v = p - focus; float d = length(v), e = d - wave * 1.9, s = exp(-e * e * 70.) * (1. - wave * .6);
    vec2 q = p - v / max(d, .001) * s * .16;
    if (e < 0.) c = skin(q, to, cTo); else c = skin(q, from, cFrom);
    light += s * .75;
  } else c = skin(p, to, cTo);
  c = mix(c, vec3(1), light);
  gl_FragColor = vec4(c + (hash(gl_FragCoord.xy) - .5) / 90., 1.);
}`;

let gl, sheet, U;
function setup() {
  const make = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
  const prog = gl.createProgram();
  gl.attachShader(prog, make(gl.VERTEX_SHADER, VERT));
  gl.attachShader(prog, make(gl.FRAGMENT_SHADER, FRAG));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    if (!gl.isContextLost()) console.warn("Kachelflächen ohne WebGL", gl.getProgramInfoLog(prog));
    return false;
  }
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const a = gl.getAttribLocation(prog, "a");
  gl.enableVertexAttribArray(a);
  gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
  U = {};
  for (const n of ["res", "focus", "poke", "kind", "phase", "time", "from", "to", "wave", "hit", "cFrom", "cTo"]) U[n] = gl.getUniformLocation(prog, n);
  return true;
}
/** Ein gemeinsamer WebGL-Kontext malt alle Kacheln, Browser erlauben nur wenige davon. */
function ready() {
  if (gl !== undefined) return !!gl;
  sheet = document.createElement("canvas");
  gl = sheet.getContext("webgl", { antialias: false, depth: false, alpha: false, powerPreference: "low-power" });
  if (!gl || !setup()) { gl = null; return false; }
  // Fällt WebGL aus, bleibt die einfarbige Kachel darunter sichtbar
  sheet.addEventListener("webglcontextlost", e => { e.preventDefault(); for (const s of seen) s.el.style.visibility = "hidden"; });
  sheet.addEventListener("webglcontextrestored", () => { setup(); for (const s of seen) s.draw(); run(); });
  return true;
}

const seen = new Set(), owner = new WeakMap();
const sight = new IntersectionObserver(list => {
  for (const { target, isIntersecting } of list) {
    const s = owner.get(target);
    if (isIntersecting) { seen.add(s); s.measure(); s.draw(); } else seen.delete(s);
  }
  run();
});
let loop = 0, before = 0;
function run() { if (!loop && seen.size && !calm.matches) { before = performance.now(); loop = requestAnimationFrame(frame); } }
function frame(now) {
  if (!seen.size || calm.matches) { loop = 0; return; }
  loop = requestAnimationFrame(frame);
  const dt = now - before, busy = [...seen].some(s => s.wave < 1 || s.hit < 1);
  if (dt < (busy ? 12 : 30) || document.querySelector("dialog[open]")) return; // in Ruhe reichen 30 Bilder pro Sekunde
  before = now;
  for (const s of seen) s.step(Math.min(dt / 1000, 0.1));
}

const SPEED = [[1, 1.1], [0.35, 1.5], [0.9, 0.5], [1.5, 0.16], [0.5, 2]]; // Tempo bei Stufe 0 und 4
class Skin {
  constructor(kind) {
    this.kind = kind;
    this.el = document.createElement("canvas");
    this.ctx = this.el.getContext("2d", { alpha: false });
    this.from = this.to = 0; this.wave = this.hit = 1;
    this.phase = this.time = 10 + kind * 3;
    this.poke = [0, 0];
    owner.set(this.el, this);
    sight.observe(this.el);
  }
  measure() {
    const f = Math.min(devicePixelRatio || 1, 2) * 0.8;
    const w = Math.round(this.el.clientWidth * f), h = Math.round(this.el.clientHeight * f);
    if (w && h && (w !== this.el.width || h !== this.el.height)) { this.el.width = w; this.el.height = h; }
  }
  /** Neue Stufe. live: eine Welle aus dem Gesicht heraus löst die alte Fläche ab. */
  set(level, live) {
    this.from = this.to; this.to = level;
    this.wave = live && !calm.matches ? 0 : 1;
    if (seen.has(this)) { if (this.wave === 1) this.draw(); run(); }
  }
  touch(x, y) {
    if (calm.matches || this.frozen) return;
    this.poke = [x / this.el.clientHeight, 1 - y / this.el.clientHeight]; this.hit = 0;
  }
  step(dt) {
    if (this.frozen && this.wave === 1) return;
    const [a, b] = SPEED[this.kind];
    this.time += dt; this.phase += dt * (a + (b - a) * this.to / 4);
    this.wave = Math.min(1, this.wave + dt / 1.25);
    this.hit = Math.min(1, this.hit + dt / 1.1);
    this.draw();
  }
  draw() {
    const { width: w, height: h } = this.el;
    if (!this.el.clientWidth || gl.isContextLost()) return;
    this.el.style.visibility = "";
    if (sheet.width < w || sheet.height < h) { sheet.width = Math.max(w, sheet.width); sheet.height = Math.max(h, sheet.height); }
    gl.viewport(0, 0, w, h);
    gl.uniform2f(U.res, w, h);
    const rem = h / this.el.clientHeight * parseFloat(getComputedStyle(document.documentElement).fontSize);
    gl.uniform2f(U.focus, (w - 2.85 * rem) / h, 1 - 2.75 * rem / h); // Mitte des Gesichts
    gl.uniform2fv(U.poke, this.poke);
    gl.uniform1f(U.kind, this.kind);
    gl.uniform1f(U.phase, this.phase);
    gl.uniform1f(U.time, this.time);
    gl.uniform1f(U.from, this.from);
    gl.uniform1f(U.to, this.to);
    gl.uniform1f(U.wave, this.wave < 1 ? (1 - (1 - this.wave) ** 2.2) * 0.999 : 1);
    gl.uniform1f(U.hit, this.hit);
    gl.uniform3fv(U.cFrom, PALETTE[this.from]);
    gl.uniform3fv(U.cTo, PALETTE[this.to]);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    this.ctx.drawImage(sheet, 0, sheet.height - h, w, h, 0, 0, w, h);
  }
}
export const skin = key => ready() ? new Skin("HALTS".indexOf(key)) : null;
addEventListener("resize", () => { for (const s of seen) { s.measure(); s.draw(); } });

// ---------- Blicke ----------
// Gesichter schauen dem Finger nach und sonst ab und zu woandershin.
const eyes = new Set();
let gazeLoop = 0, gazeLast = 0, lookAway, finger = null;
export function watch(face, idle = false) { eyes.add({ face, idle, x: 0, y: 0, tx: 0, ty: 0 }); return face; }
export const forget = () => eyes.clear();
function gaze(now) {
  const k = 1 - Math.exp(-Math.min((now - gazeLast) / 1000, 0.05) * 11);
  gazeLast = now;
  let moving = false;
  for (const e of eyes) {
    if (Math.abs(e.tx - e.x) + Math.abs(e.ty - e.y) < 0.004) continue;
    e.x += (e.tx - e.x) * k; e.y += (e.ty - e.y) * k;
    e.face.look(e.x, e.y); moving = true;
  }
  gazeLoop = moving ? requestAnimationFrame(gaze) : 0;
}
function startGaze() { if (!gazeLoop && !calm.matches) { gazeLast = performance.now(); gazeLoop = requestAnimationFrame(gaze); } }
function straight() { for (const e of eyes) e.tx = e.ty = 0; startGaze(); }
function follow() {
  const { x, y } = finger; finger = null;
  for (const e of eyes) {
    const r = e.face.getBoundingClientRect();
    if (!r.width || r.bottom < 0 || r.top > innerHeight) continue;
    const dx = x - r.left - r.width / 2, dy = y - r.top - r.height / 2, d = Math.hypot(dx, dy) || 1, f = Math.min(1, d / 60);
    e.tx = dx / d * f; e.ty = dy / d * f;
  }
  startGaze();
  clearTimeout(lookAway);
  lookAway = setTimeout(straight, 1100);
}
for (const type of ["pointerdown", "pointermove"]) addEventListener(type, e => {
  if (calm.matches || document.querySelector("dialog[open]")) return;
  if (!finger) requestAnimationFrame(follow);
  finger = { x: e.clientX, y: e.clientY };
}, { passive: true });
setInterval(() => {
  if (document.hidden || calm.matches) return;
  const idle = [...eyes].filter(e => e.idle && e.face.isConnected);
  const e = idle[Math.floor(Math.random() * idle.length)];
  if (!e || e.tx || e.ty) return;
  const a = Math.random() * 6.28;
  e.tx = Math.cos(a); e.ty = Math.sin(a) * 0.6; startGaze();
  setTimeout(() => { e.tx = e.ty = 0; startGaze(); }, 700 + Math.random() * 900);
}, 1300);

// ---------- Funken und Lichtspuren ----------
let fx, pen, bits = [], fxLoop = 0, fxLast = 0;
/** Über alles legen, auch über offene Dialoge. */
export function onTop(el) {
  document.body.append(el);
  if (el.showPopover) { el.popover = "manual"; el.showPopover(); }
}
function clearSparks() { cancelAnimationFrame(fxLoop); fxLoop = 0; bits = []; fx?.remove(); fx = null; }
function spark(...add) {
  if (calm.matches || document.hidden) return;
  if (!fx) {
    fx = document.createElement("canvas"); fx.className = "fx"; fx.setAttribute("aria-hidden", "true");
    const f = Math.min(devicePixelRatio || 1, 2);
    fx.width = innerWidth * f; fx.height = innerHeight * f;
    pen = fx.getContext("2d"); pen.scale(f, f); pen.lineCap = "round";
    onTop(fx);
  }
  bits.push(...add);
  if (!fxLoop) { fxLast = performance.now(); fxLoop = requestAnimationFrame(sparks); }
}
function drawComet(b, t) {
  const e = t * t * (3 - 2 * t), [p, q, r] = b.path;
  for (let i = 0; i < 16; i++) {
    const u = e - i * 0.018, w = 1 - u;
    if (u < 0) break;
    const [x, y] = [0, 1].map(k => w * w * p[k] + 2 * w * u * q[k] + u * u * r[k]);
    pen.globalAlpha = (1 - i / 16) * (i ? 0.7 : 1);
    pen.beginPath(); pen.arc(x, y, 7 * (1 - i / 17), 0, 6.3); pen.fill();
  }
}
function sparks(now) {
  const dt = Math.min((now - fxLast) / 1000, 0.04);
  fxLast = now;
  pen.clearRect(0, 0, innerWidth, innerHeight);
  bits = bits.filter(b => (b.age += dt) < b.life);
  for (const b of bits) {
    if (b.age < 0) continue;
    const t = b.age / b.life;
    pen.fillStyle = pen.strokeStyle = b.color;
    pen.globalAlpha = 1;
    if (b.path) drawComet(b, t);
    else if (b.ring) {
      const e = 1 - (1 - t) ** 3;
      pen.globalAlpha = 1 - t; pen.lineWidth = 1 + b.width * (1 - e);
      pen.beginPath(); pen.arc(b.x, b.y, b.r + b.ring * e, 0, 6.3); pen.stroke();
    } else {
      b.vy += b.g * dt; b.vx *= 1 - 2.4 * dt; b.vy *= 1 - 2.4 * dt;
      b.x += b.vx * dt; b.y += b.vy * dt;
      pen.lineWidth = b.size * (1 - t);
      pen.beginPath(); pen.moveTo(b.x, b.y); pen.lineTo(b.x - b.vx * 0.03, b.y - b.vy * 0.03); pen.stroke();
    }
  }
  if (bits.length) fxLoop = requestAnimationFrame(sparks); else clearSparks();
}
export function burst(x, y, colors, n = 14, force = 260, g = 500) {
  spark(...Array.from({ length: n }, (_, i) => {
    const a = (i + Math.random() * 0.8) / n * 6.283, f = force * (0.45 + Math.random() * 0.75);
    return { x, y, vx: Math.cos(a) * f, vy: Math.sin(a) * f, g, size: 4 + Math.random() * 5, color: colors[i % colors.length], age: 0, life: 0.5 + Math.random() * 0.45 };
  }));
}
export const ring = (x, y, color, size = 90, r = 20, delay = 0, width = 7) => spark({ x, y, color, ring: size, r, width, age: -delay, life: 0.75 });
const centre = el => { const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2, r]; };

/** Schickt einen Lichtpunkt von Element zu Element. Das Ziel hüpft, wenn er ankommt. */
export function comet(from, to, color) {
  const [ax, ay, a] = centre(from), [bx, by, b] = centre(to);
  if (calm.matches || document.querySelector("dialog[open], .scene") || a.bottom < 0 || a.top > innerHeight || !b.width || b.bottom < 0) return;
  const life = 0.62, side = bx < ax ? 70 : -70;
  spark({ path: [[ax, ay], [(ax + bx) / 2 + side, (ay + by) / 2], [bx, by]], color, age: 0, life });
  setTimeout(() => { if (to.isConnected) { hop(to); const [x, y] = centre(to); ring(x, y, color, 34, 22); } }, life * 1000 - 40);
}
export const hop = el => calm.matches || el.animate([
  { transform: "none" }, { transform: "scale(1.16,.84)", offset: 0.16 }, { transform: "translateY(-32%) scale(.92,1.1)", offset: 0.45 },
  { transform: "scale(1.13,.87)", offset: 0.72 }, { transform: "scale(.97,1.03)", offset: 0.87 }, { transform: "none" }], { duration: 620, easing: "ease-out" });
export const jolt = el => calm.matches || el.animate(
  [0, -7, 6, -5, 4, -2, 0].map((x, i) => ({ transform: `translateX(${x}px) rotate(${x * (i % 2 ? 0.08 : 0.14)}deg)` })), { duration: 420 });

// ---------- Text ----------
/** Tauscht Text aus, Buchstabe für Buchstabe. Danach steht wieder normaler Text da. */
export function say(el, text, live = true) {
  if (el.dataset.say === text) return;
  el.dataset.say = text;
  if (!live || calm.matches || !el.isConnected) { el.textContent = text; return; }
  let n = 0, last;
  el.replaceChildren(...text.split(/(\s+)/).map(word => {
    if (!word.trim()) return word;
    const w = document.createElement("span");
    w.className = "word";
    w.append(...[...word].map(c => {
      const s = document.createElement("span");
      s.textContent = c;
      last = s.animate([{ transform: "translateY(.75em) rotate(14deg) scale(.6)", opacity: 0, filter: "blur(3px)" }, { transform: "none", opacity: 1, filter: "none" }],
        { duration: 420, delay: n++ * 16, easing: OUT, fill: "backwards" });
      return s;
    }));
    return w;
  }));
  last?.finished.then(() => { if (el.dataset.say === text) el.textContent = text; }, () => {});
}

// ---------- Szenen ----------
const L = 4.6; // Ruheabstand von der Mitte in rem
const at = (x, y = 0, more = "") => `translate(${x}rem,${y}rem) ${more}`;
const move = (el, frames, o = {}) => el.animate(frames, { duration: 1000, easing: OUT, fill: "both", ...o });
const enterFrom = (el, side) => move(el, [{ transform: at(side * (L + 9)) }, { transform: at(side * L) }], { duration: 500 });

// a schickt, b bekommt, thing ist das Symbol dazwischen
const SCENES = {
  meet({ a, b, thing, set, later }, near, lift, tilt, colors) {
    for (const [el, s] of [[a, -1], [b, 1]]) move(el, [
      { transform: at(s * 15, 0, `rotate(${s * 30}deg)`), easing: IN },
      { transform: at(s * 2.6, 0, "rotate(0deg) scale(.68,1.26)"), offset: 0.3, easing: "ease-out" },
      { transform: at(s * (near + 0.6), -0.6, `rotate(${-s * tilt}deg) scale(1.05,.96)`), offset: 0.45, easing: "ease-in-out" },
      { transform: at(s * near, 0, `rotate(${-s * tilt * 1.3}deg) scale(.9,1.07)`), offset: 0.62, easing: "ease-in-out" },
      { transform: at(s * near, 0, `rotate(${-s * tilt * 0.5}deg) scale(1,1)`), offset: 0.8, easing: "ease-in-out" },
      { transform: at(s * near, 0, `rotate(${-s * tilt}deg) scale(1,1)`) }], { duration: 1700, easing: "linear" });
    move(thing, [{ transform: at(0, 0, "scale(0)") }, { transform: at(0, lift - 0.4, "scale(1.25)"), offset: 0.5 }, { transform: at(0, lift, "scale(1)") }], { delay: 520, duration: 900 });
    later(510, () => {
      const [x, y] = centre(set);
      ring(x, y, "#fff0d9", 190, 30); ring(x, y, colors[0], 130, 20, 0.09); burst(x, y, colors, 34, 540, 500);
    });
  },
  umarmung: s => SCENES.meet(s, 2.3, -5.2, 10, ["#f29ac2", "#e96b68", "#fff0d9"]),
  verbunden: s => SCENES.meet(s, 4, -4.6, 0, COLORS),
  unterwegs({ a, b, thing, later }) {
    enterFrom(b, 1);
    move(a, [{ transform: at(-22, 0, "skewX(-24deg) scale(1.25,.8)"), easing: "cubic-bezier(.2,.6,.3,1)" },
      { transform: at(-L + 2, 0, "skewX(-16deg) scale(1.1,.92)"), offset: 0.55, easing: "ease-out" },
      { transform: at(-L + 2.4, 0, "skewX(15deg) scale(.85,1.12)"), offset: 0.7, easing: "ease-in-out" },
      { transform: at(-L + 0.8, 0, "skewX(0deg) scale(1,1)") }], { delay: 250, duration: 1150, easing: "linear" });
    for (let i = 0; i < 9; i++) later(300 + i * 55, () => {
      const [x, y, r] = centre(a);
      burst(x - r.width * 0.5, y + (Math.random() - 0.5) * r.height, ["#fff0d9", "#7cc4f0"], 3, 90, 0);
    });
    move(thing, [{ transform: at(L, -20), easing: "ease-in" }, { transform: at(L, -5, "scale(1.15,.85)"), offset: 0.5, easing: "ease-out" },
      { transform: at(L, -6.2, "scale(1,1)"), offset: 0.72, easing: "ease-in" }, { transform: at(L, -5.3, "scale(1,1)") }], { delay: 150, duration: 800, easing: "linear" });
    later(1050, () => { hop(b.firstChild); const [x, y] = centre(b); ring(x, y, "#7cc4f0", 120, 30); });
  },
  snack({ a, b, thing, later }) {
    move(a, [{ transform: at(-L - 9) }, { transform: at(-L), offset: 0.35 }, { transform: at(-L - 0.8, 0.2, "rotate(-16deg)"), offset: 0.55 },
      { transform: at(-L + 0.7, 0, "rotate(14deg)"), offset: 0.7 }, { transform: at(-L, 0, "rotate(0deg)") }], { duration: 950 });
    enterFrom(b, 1);
    move(thing, [{ transform: at(-L, -1, "rotate(0deg) scale(0)"), easing: "ease-out" }, { transform: at(-2.2, -5.6, "rotate(170deg) scale(1.2)"), offset: 0.35 },
      { transform: at(2.2, -5.2, "rotate(400deg) scale(1.2)"), offset: 0.65, easing: "ease-in" }, { transform: at(L, 0.4, "rotate(600deg) scale(.25)") }], { delay: 560, duration: 780, easing: "linear" });
    later(1310, () => {
      thing.style.visibility = "hidden";
      const [x, y] = centre(b);
      burst(x, y, ["#e96b68", "#83c987", "#fff0d9"], 24, 400, 800); ring(x, y, "#83c987", 120, 30);
      b.firstChild.animate([1, 1.3, 0.9, 1.14, 0.95, 1.06, 1].map(s => ({ transform: `scale(${s},${2 - s})` })), { duration: 720 });
    });
  },
  entlasten({ a, b, thing, later }) { // die Last wandert von b nach a
    enterFrom(a, -1);
    move(b, [{ transform: at(L + 9, 0.9, "scale(1.16,.78)") }, { transform: at(L, 0.9, "scale(1.16,.78)"), offset: 0.3 }, { transform: at(L - 0.2, 0.9, "scale(1.19,.75)"), offset: 0.42 },
      { transform: at(L, 0.9, "scale(1.16,.78)"), offset: 0.54, easing: "ease-out" }, { transform: at(L, -1.6, "scale(.9,1.16)"), offset: 0.7, easing: "ease-in" },
      { transform: at(L, 0.2, "scale(1.08,.94)"), offset: 0.86 }, { transform: at(L, 0, "scale(1,1)") }], { duration: 1700, easing: "linear" });
    move(thing, [{ transform: at(L + 9, -3.6, "scale(1.25)") }, { transform: at(L, -3.6, "scale(1.25)"), offset: 0.3 }, { transform: at(L - 0.2, -3.4, "scale(1.25)"), offset: 0.42 },
      { transform: at(L, -3.6, "scale(1.25)"), offset: 0.54, easing: "ease-out" }, { transform: at(0, -7.4, "rotate(-180deg) scale(1.1)"), offset: 0.7, easing: "ease-in" },
      { transform: at(-L, -4.9, "rotate(-360deg) scale(1)"), offset: 0.88 }, { transform: at(-L, -5.1, "rotate(-360deg) scale(1)") }], { duration: 1700, easing: "linear" });
    later(1490, () => { a.firstChild.animate([1, 0.84, 1.07, 1].map(s => ({ transform: `scale(${2 - s},${s})` })), { duration: 420 }); const [x, y] = centre(a); ring(x, y, "#f7b267", 90, 40); });
    later(1250, () => { const [x, y] = centre(b); burst(x, y, ["#83c987", "#fff0d9", "#7cc4f0"], 22, 380, 200); ring(x, y, "#83c987", 110, 30); });
  },
  anruf({ a, b, thing, later }) {
    enterFrom(a, -1); enterFrom(b, 1);
    move(thing, [{ transform: at(-L, -1, "scale(0)") }, { transform: at(-L, -5.3, "scale(1)") }], { delay: 250, duration: 500 });
    for (const t of [500, 1150]) later(t, () => {
      thing.firstChild.animate([0, -18, 18, -18, 18, -10, 0].map(d => ({ transform: `rotate(${d}deg)` })), { duration: 420 });
      const [x, y] = centre(a), [bx, by] = centre(b);
      for (let i = 0; i < 4; i++) ring(x, y, i % 2 ? "#6fd3b5" : "#fff0d9", bx - x + 60, 40, i * 0.1, 5);
      later(330, () => { jolt(b.firstChild); ring(bx, by, "#6fd3b5", 60, 40); });
    });
  },
};

let stop;
/** Zeigt kurz, was zwischen zwei Leuten passiert. Tippen beendet die Szene. */
export function scene(kind, from, to, title, sub) {
  if (calm.matches || document.hidden) return;
  stop?.();
  const el = (cls, ...kids) => { const d = document.createElement("div"); d.className = cls; d.append(...kids); return d; };
  const a = el("", avatar(from)), b = el("", avatar(to)), thing = el("thing", icon(kind === "verbunden" ? "connect" : kind));
  const set = el("set", a, b, thing), head = el("title"), small = el("sub", sub), root = el("scene", set, head, small);
  root.setAttribute("aria-hidden", "true"); // steht auch als Text in der App
  onTop(root);
  clearSparks(); // neue Funken liegen dann über der Szene
  const timers = [], later = (ms, fn) => timers.push(setTimeout(fn, ms));
  const end = () => {
    if (stop !== end) return;
    stop = null; timers.forEach(clearTimeout); root.style.pointerEvents = "none";
    root.animate({ opacity: [1, 0] }, { duration: 260, fill: "forwards" });
    setTimeout(() => root.remove(), 260);
  };
  stop = end;
  root.addEventListener("click", end);
  root.animate({ opacity: [0, 1] }, { duration: 180 });
  SCENES[kind]({ a, b, thing, set, later });
  say(head, title);
  small.animate({ opacity: [0, 1], transform: ["translateY(.6rem)", "none"] }, { duration: 500, delay: 260, easing: OUT, fill: "backwards" });
  later(2300, end);
}

// ---------- QR-Code ----------
/** Setzt den QR-Code von der Mitte her aus Ringen zusammen. */
export function grow(rings) {
  const parts = rings.filter(Boolean).map(d => svg("path", { d, fill: "#20262e", style: "transform-origin:center" }));
  if (!calm.matches) parts.forEach((p, i) => p.animate(
    [{ opacity: 0, transform: `scale(1.4) rotate(${i % 2 ? 24 : -24}deg)` }, { opacity: 1, transform: "none" }],
    { duration: 620, delay: i * 26, easing: OUT, fill: "backwards" }));
  return parts;
}
