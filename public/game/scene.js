import { STATIONS, INGREDIENTS, COOK_TIME, BURN_TIME, nearestStation } from './simulation.js';

const hex = value => {
  const n = parseInt(value.replace('#', ''), 16);
  return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255];
};
const identity = () => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
const normalize = a => { const n = Math.hypot(...a); return a.map(v => v / n); };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a.reduce((n, x, i) => n + x * b[i], 0);
function multiply(a, b) {
  const out = new Float32Array(16);
  for (let col = 0; col < 4; col++) for (let row = 0; row < 4; row++) {
    for (let k = 0; k < 4; k++) out[col * 4 + row] += a[k * 4 + row] * b[col * 4 + k];
  }
  return out;
}
function transform(x, y, z, sx, sy, sz, angle = 0) {
  const c = Math.cos(angle), s = Math.sin(angle);
  return new Float32Array([c * sx, 0, -s * sx, 0, 0, sy, 0, 0, s * sz, 0, c * sz, 0, x, y, z, 1]);
}
function normalMatrix(sx, sy, sz, angle = 0) {
  const c = Math.cos(angle), s = Math.sin(angle);
  return new Float32Array([c / sx, 0, -s / sx, 0, 1 / sy, 0, s / sz, 0, c / sz]);
}
function cube() {
  const out = [];
  const faces = [
    [[0, 1, 0], [-.5, .5, -.5], [-.5, .5, .5], [.5, .5, .5], [.5, .5, -.5]],
    [[0, -1, 0], [-.5, -.5, .5], [-.5, -.5, -.5], [.5, -.5, -.5], [.5, -.5, .5]],
    [[0, 0, 1], [-.5, -.5, .5], [.5, -.5, .5], [.5, .5, .5], [-.5, .5, .5]],
    [[0, 0, -1], [.5, -.5, -.5], [-.5, -.5, -.5], [-.5, .5, -.5], [.5, .5, -.5]],
    [[1, 0, 0], [.5, -.5, .5], [.5, -.5, -.5], [.5, .5, -.5], [.5, .5, .5]],
    [[-1, 0, 0], [-.5, -.5, -.5], [-.5, -.5, .5], [-.5, .5, .5], [-.5, .5, -.5]],
  ];
  for (const [n, ...v] of faces) for (const i of [0, 1, 2, 0, 2, 3]) out.push(...v[i], ...n, 1, 1, 1);
  return out;
}
function sphere() {
  const out = [], rings = 10, slices = 16;
  const point = (i, j) => {
    const a = i / rings * Math.PI, b = j / slices * Math.PI * 2;
    return [Math.sin(a) * Math.cos(b), Math.cos(a), Math.sin(a) * Math.sin(b)];
  };
  for (let i = 0; i < rings; i++) for (let j = 0; j < slices; j++) {
    const p = [point(i, j), point(i + 1, j), point(i + 1, j + 1), point(i, j + 1)];
    for (const k of [0, 1, 2, 0, 2, 3]) out.push(...p[k], ...p[k], 1, 1, 1);
  }
  return out;
}
function cylinder() {
  const out = [], n = 20;
  for (let i = 0; i < n; i++) {
    const a = i / n * Math.PI * 2, b = (i + 1) / n * Math.PI * 2;
    const va = [Math.cos(a), Math.sin(a)], vb = [Math.cos(b), Math.sin(b)];
    const points = [[va[0], -.5, va[1]], [vb[0], -.5, vb[1]], [vb[0], .5, vb[1]], [va[0], .5, va[1]]];
    for (const k of [0, 1, 2, 0, 2, 3]) {
      const p = points[k]; out.push(...p, p[0], 0, p[2], 1, 1, 1);
    }
    for (const top of [-.5, .5]) {
      for (const p of [[0, top, 0], [va[0], top, va[1]], [vb[0], top, vb[1]]]) out.push(...p, 0, Math.sign(top), 0, 1, 1, 1);
    }
  }
  return out;
}
const VERTEX = `
attribute vec3 aPosition; attribute vec3 aNormal; attribute vec3 aColor;
uniform mat4 uVP; uniform mat4 uModel; uniform mat3 uNormal; uniform vec3 uTint;
varying vec3 vColor;
void main() {
  vec3 n = normalize(uNormal * aNormal);
  float light = 0.64 + max(dot(n, normalize(vec3(-0.5, 1.0, 0.7))), 0.0) * 0.36;
  vColor = aColor * uTint * light;
  gl_Position = uVP * uModel * vec4(aPosition, 1.0);
}`;
const FRAGMENT = `precision mediump float; varying vec3 vColor; void main() { gl_FragColor = vec4(vColor, 1.0); }`;

export class KitchenScene {
  constructor(canvas, labels) {
    this.canvas = canvas; this.labels = labels; this.home = true; this.reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const gl = canvas.getContext('webgl', { antialias: true, alpha: true, powerPreference: 'high-performance', preserveDrawingBuffer: false });
    if (!gl) throw new Error('This kitchen needs WebGL. Enable hardware acceleration in your browser and reload.');
    this.gl = gl;
    const shader = (type, source) => {
      const s = gl.createShader(type); gl.shaderSource(s, source); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    };
    const program = gl.createProgram();
    gl.attachShader(program, shader(gl.VERTEX_SHADER, VERTEX)); gl.attachShader(program, shader(gl.FRAGMENT_SHADER, FRAGMENT)); gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('Could not initialize the kitchen renderer.');
    gl.useProgram(program); this.program = program;
    this.attrib = Object.fromEntries(['aPosition', 'aNormal', 'aColor'].map(n => [n, gl.getAttribLocation(program, n)]));
    this.uniform = Object.fromEntries(['uVP', 'uModel', 'uNormal', 'uTint'].map(n => [n, gl.getUniformLocation(program, n)]));
    this.raw = { cube: cube(), sphere: sphere(), cylinder: cylinder() };
    this.meshes = Object.fromEntries(Object.entries(this.raw).map(([k, v]) => [k, this.buffer(v)]));
    this.staticVertices = []; this.buildKitchen(); this.staticMesh = this.buffer(this.staticVertices); this.staticVertices = null;
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.clearColor(0, 0, 0, 0);
    this.stationElements = new Map(); this.playerElements = new Map();
    const symbols = { prep: '🔪', grill: '♨', plates: '◉', sink: '✧', trash: '♻', serve: '↗', counter: '+' };
    for (const s of STATIONS) {
      const el = document.createElement('button'); el.className = 'station-label ' + s.type; el.dataset.station = s.id;
      el.setAttribute('aria-label', s.label); el.title = s.label;
      const icon = document.createElement('span'); icon.className = 'station-symbol'; icon.textContent = s.ingredient ? INGREDIENTS[s.ingredient].icon : symbols[s.type];
      const text = document.createElement('span'); text.className = 'station-word'; text.textContent = s.label;
      const bar = document.createElement('span'); bar.className = 'station-progress';
      const fill = document.createElement('span'); bar.append(fill);
      el.append(icon, text, bar); labels.append(el); this.stationElements.set(s.id, { el, fill });
    }
    const sign = document.createElement('div'); sign.className = 'kitchen-sign'; sign.innerHTML = '<span>THE DAILY</span><strong>BURGER CLUB</strong><i>GOOD FOOD. GREAT COMPANY.</i>';
    labels.append(sign); this.sign = sign;
    this.resizeObserver = new ResizeObserver(() => this.resize()); this.resizeObserver.observe(canvas);
    canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); canvas.dispatchEvent(new CustomEvent('renderer-lost')); });
    canvas.addEventListener('webglcontextrestored', () => location.reload());
    this.resize();
  }
  buffer(vertices) {
    const gl = this.gl, data = new Float32Array(vertices), buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    return { buffer, count: data.length / 9 };
  }
  bake(mesh, x, y, z, sx, sy, sz, color, angle = 0) {
    const data = this.raw[mesh], m = transform(x, y, z, sx, sy, sz, angle), n = normalMatrix(sx, sy, sz, angle), rgb = hex(color);
    for (let i = 0; i < data.length; i += 9) {
      const a = data[i], b = data[i + 1], c = data[i + 2], nx = data[i + 3], ny = data[i + 4], nz = data[i + 5];
      const normal = normalize([n[0] * nx + n[3] * ny + n[6] * nz, n[1] * nx + n[4] * ny + n[7] * nz, n[2] * nx + n[5] * ny + n[8] * nz]);
      this.staticVertices.push(m[0] * a + m[4] * b + m[8] * c + x, m[1] * a + m[5] * b + m[9] * c + y, m[2] * a + m[6] * b + m[10] * c + z, ...normal, ...rgb);
    }
  }
  buildKitchen() {
    const b = (...args) => this.bake('cube', ...args), cyl = (...args) => this.bake('cylinder', ...args), ball = (...args) => this.bake('sphere', ...args);
    // Floating diorama, tile floor, and deep green edge trim.
    b(0, -.54, .1, 14.6, .35, 11.6, '#b7accd');
    b(0, -.28, 0, 14.25, .5, 11.25, '#477c79');
    for (let x = -7; x < 7; x++) for (let z = -5; z < 5; z++) b(x + .5, -.005, z + .5, .985, .11, .985, (x + z) % 2 ? '#e9ead7' : '#d8e4d3');
    b(0, .8, -5.12, 14, 1.65, .25, '#f7f2e2');
    for (let x = -7; x < 7; x++) for (let row = 0; row < 3; row++) b(x + .5 + (row % 2 ? .2 : 0), .25 + row * .42, -4.975, .97, .015, .015, '#cdd7c8');
    b(0, 1.65, -5.12, 14.3, .18, .45, '#6b9d89');
    b(-7, .45, -.1, .18, .95, 9.9, '#f6f1df');
    b(-7, .95, -.1, .28, .13, 10.1, '#6b9d89');
    // Chalkboard, wall shelves and potted herbs.
    b(0, 2.55, -5.14, 5.1, 1.65, .18, '#d7a97a'); b(0, 2.55, -5, 4.85, 1.42, .12, '#244d46');
    for (const x of [-5.5, 5.5]) {
      b(x, 2.05, -5, 1.65, .12, .6, '#cc986b');
      for (const dx of [-.45, .1, .55]) {
        cyl(x + dx, 2.26, -4.98, .18, .35, .18, '#f3c393');
        ball(x + dx, 2.57, -4.98, .28, .3, .23, dx < 0 ? '#639958' : '#92b86f');
      }
    }
    for (const s of STATIONS) {
      const { x, z } = s;
      if (s.type === 'trash') {
        cyl(x, .45, z, .62, .9, .62, '#638484'); cyl(x, .96, z, .69, .13, .69, '#476565');
        cyl(x, 1.035, z, .37, .02, .37, '#233f42'); continue;
      }
      const serving = s.type === 'serve', cabinet = s.type === 'counter' ? '#d8a67c' : '#75a99b';
      b(x, .46, z, serving ? 2.9 : 1.8, .85, 1.8, cabinet);
      b(x, .075, z, serving ? 2.78 : 1.68, .14, 1.68, '#547e73');
      b(x, .95, z, serving ? 3.05 : 1.91, .2, 1.91, '#fff7e5');
      if (s.type !== 'counter') {
        b(x, .5, z + .906, .025, .65, .02, '#558d81');
        for (const side of [-1, 1]) b(x + side * .17, .66, z + .938, .17, .05, .045, '#e3c78a');
      } else {
        b(x, .5, z + .91, 1.52, .55, .035, '#c38a62'); b(x, .75, z + .94, .48, .05, .06, '#f2d6a4');
      }
      if (s.type === 'source') {
        b(x, 1.08, z, 1.55, .16, 1.48, '#d4a16e'); b(x, 1.17, z, 1.3, .12, 1.18, '#b57a51');
        for (const dx of [-.37, .32]) for (const dz of [-.3, .28]) this.food(s.ingredient, 'raw', x + dx, 1.28, z + dz, .68, true);
      } else if (s.type === 'grill') {
        b(x, 1.08, z, 1.65, .1, 1.6, '#3f4b4c');
        for (let i = -3; i <= 3; i++) b(x + i * .2, 1.15, z, .045, .07, 1.4, '#909d96');
        for (const dx of [-.42, .42]) cyl(x + dx, .82, z + .98, .07, .06, .07, '#e1a66e');
      } else if (s.type === 'prep') {
        b(x, 1.08, z, 1.45, .08, 1.18, '#e4bc7b');
        b(x - .52, 1.145, z - .28, .055, .045, .55, '#c0cbc9', .25); b(x - .58, 1.15, z + .06, .08, .06, .25, '#6a6862', .25);
      } else if (s.type === 'sink') {
        b(x, 1.06, z, 1.5, .07, 1.45, '#b3c8c4'); b(x, 1.1, z, 1.15, .05, 1.05, '#698d91');
        b(x, 1.16, z, .95, .05, .84, '#9bd1d5');
        cyl(x + .56, 1.4, z - .55, .065, .65, .065, '#c9d5d1'); b(x + .38, 1.72, z - .55, .44, .09, .1, '#c9d5d1');
      } else if (s.type === 'serve') {
        b(x, 1.1, z, 2.65, .08, 1.35, '#e9bd78');
        for (const side of [-1, 1]) {
          cyl(x + side * 1.3, 1.6, z + .65, .04, 1.1, .04, '#d9a569');
        }
        b(x, 2.17, z + .65, 3.15, .15, .85, '#f28a78');
        for (let i = -3; i <= 3; i++) b(x + i * .43, 2.16, z + .65, .22, .18, .88, '#fff0cf');
      }
    }
    // Tiny front-of-house garden and stools make the kitchen feel inhabited.
    for (const x of [-5, 5]) {
      cyl(x, .27, 4.15, .48, .55, .48, '#d2a078');
      ball(x, .9, 4.15, .65, .7, .6, '#80b582');
      ball(x - .25, 1.15, 4.2, .4, .45, .38, '#a7c97f');
    }
    for (const x of [-3, 3]) { cyl(x, .28, 4.6, .045, .65, .045, '#7b877a'); cyl(x, .65, 4.6, .4, .12, .4, '#efa99a'); }
  }
  drawMesh(mesh, x, y, z, sx, sy, sz, color = '#ffffff', angle = 0) {
    const gl = this.gl, u = this.uniform;
    this.bind(this.meshes[mesh]);
    gl.uniformMatrix4fv(u.uModel, false, transform(x, y, z, sx, sy, sz, angle));
    gl.uniformMatrix3fv(u.uNormal, false, normalMatrix(sx, sy, sz, angle));
    gl.uniform3fv(u.uTint, hex(color)); gl.drawArrays(gl.TRIANGLES, 0, this.meshes[mesh].count);
  }
  bind(mesh) {
    const gl = this.gl;
    if (this.bound === mesh.buffer) return;
    this.bound = mesh.buffer; gl.bindBuffer(gl.ARRAY_BUFFER, mesh.buffer);
    for (const [key, offset] of [['aPosition', 0], ['aNormal', 12], ['aColor', 24]]) {
      const index = this.attrib[key]; gl.enableVertexAttribArray(index); gl.vertexAttribPointer(index, 3, gl.FLOAT, false, 36, offset);
    }
  }
  food(type, stage, x, y, z, size = 1, bake = false) {
    const draw = (mesh, dx, dy, dz, sx, sy, sz, color, angle = 0) => {
      const fn = bake ? this.bake.bind(this) : this.drawMesh.bind(this);
      fn(mesh, x + dx * size, y + dy * size, z + dz * size, sx * size, sy * size, sz * size, color, angle);
    };
    if (type === 'bun') {
      draw('sphere', 0, .08, 0, .34, .17, .32, '#eab36b');
      for (const [dx, dz] of [[-.13, -.04], [.08, .12], [.14, -.1]]) draw('sphere', dx, .23, dz, .035, .013, .018, '#fff1bd');
    } else if (type === 'beef') {
      draw('cylinder', 0, .035, 0, .33, .12, .3, stage === 'burnt' ? '#3d3637' : stage === 'cooked' ? '#82503c' : '#c47771');
      if (stage === 'cooked') for (const dx of [-.12, .12]) draw('cube', dx, .1, 0, .035, .015, .41, '#593a2e', .25);
    } else if (type === 'lettuce') {
      for (const [dx, dz, dy] of [[-.15, 0, 0], [.14, .02, .01], [0, -.14, .05], [0, .12, .04]]) draw('sphere', dx, dy, dz, .22, stage === 'chopped' ? .055 : .2, .22, dx < 0 ? '#91c859' : '#68ac57');
    } else if (type === 'tomato') {
      if (stage === 'chopped') { for (const dx of [-.15, .15]) draw('cylinder', dx, .02, 0, .2, .07, .2, '#f27864'); }
      else { draw('sphere', 0, .12, 0, .29, .25, .28, '#ef7461'); draw('cube', 0, .36, 0, .2, .045, .08, '#62945b', .4); }
    } else if (type === 'cheese') {
      draw('cube', 0, .04, 0, .51, .09, .46, '#ffd36e', .15);
      draw('cylinder', .12, .09, .08, .045, .006, .045, '#d8a74b');
    }
  }
  item(item, x, y, z, size = 1) {
    if (item.type !== 'plate') { this.food(item.type, item.stage, x, y, z, size); return; }
    this.drawMesh('cylinder', x, y, z, .55 * size, .055 * size, .55 * size, '#fdf9eb');
    this.drawMesh('cylinder', x, y + .032 * size, z, .46 * size, .015 * size, .46 * size, '#dce9e5');
    let height = y + .05;
    const burger = item.ingredients.includes('bun');
    for (const type of ['bun', 'beef', 'cheese', 'lettuce', 'tomato']) {
      if (!item.ingredients.includes(type)) continue;
      const stage = ['lettuce', 'tomato'].includes(type) ? 'chopped' : 'cooked';
      this.food(type, stage, x, height, z, size * .9); height += (type === 'bun' ? .17 : .1) * size;
    }
    if (burger && item.ingredients.length > 1) this.food('bun', 'raw', x, height, z, size * .9);
  }
  chef(p, time, mine = false, customer = false) {
    const angle = p.facing, c = Math.cos(angle), s = Math.sin(angle), moving = p.distance || 0;
    const stride = this.reducedMotion ? 0 : Math.sin(moving * 8) * .12;
    const bounce = this.reducedMotion ? 0 : Math.abs(Math.sin(moving * 8)) * .035;
    const draw = (mesh, dx, dy, dz, sx, sy, sz, color, yaw = 0) => this.drawMesh(mesh,
      p.x + dx * c + dz * s, dy + bounce, p.z - dx * s + dz * c, sx, sy, sz, color, angle + yaw);
    this.drawMesh('cylinder', p.x, .06, p.z, .5, .018, .42, '#b5baa7');
    if (mine) { this.drawMesh('cylinder', p.x, .075, p.z, .48, .018, .45, p.color); this.drawMesh('cylinder', p.x, .09, p.z, .36, .018, .34, '#e5e6ce'); }
    draw('sphere', -.15, .16, stride, .14, .12, .2, '#344f53'); draw('sphere', .15, .16, -stride, .14, .12, .2, '#344f53');
    draw('cylinder', 0, .64, 0, .34, .7, .28, customer ? p.color : '#fff7ea');
    draw('cube', 0, .56, .25, .44, .47, .08, p.color);
    draw('sphere', -.37, .75, stride * .8, .13, .25, .13, '#fff5e6'); draw('sphere', .37, .75, -stride * .8, .13, .25, .13, '#fff5e6');
    draw('sphere', -.37, .53, stride * .8, .105, .1, .1, '#e8b892'); draw('sphere', .37, .53, -stride * .8, .105, .1, .1, '#e8b892');
    draw('sphere', 0, 1.2, 0, .35, .33, .31, '#efc19a');
    for (const dx of [-.12, .12]) { draw('sphere', dx, 1.24, .285, .034, .045, .025, '#384c4b'); draw('sphere', dx * 1.55, 1.14, .25, .065, .035, .025, '#e6a28e'); }
    draw('sphere', 0, 1.12, .305, .04, .018, .02, '#995c4f');
    if (!customer) {
      draw('cylinder', 0, 1.49, 0, .34, .2, .31, '#f9f5e8');
      for (const [dx, dy] of [[-.22, 1.67], [.02, 1.75], [.23, 1.66]]) draw('sphere', dx, dy, 0, .23, .22, .25, '#fffaf0');
    } else {
      draw('sphere', 0, 1.45, -.06, .36, .18, .3, p.color);
      for (const dx of [-.22, .22]) draw('sphere', dx, 1.64, -.03, .12, .2, .13, p.color);
    }
    if (p.holding) this.item(p.holding, p.x + s * .62, .9 + bounce, p.z + c * .62, .9);
    if (p.dash > 0 && !this.reducedMotion) for (let i = 1; i < 4; i++) this.drawMesh('sphere', p.x - s * i * .2, .2, p.z - c * i * .2, .08, .07, .08, '#f8f4df');
  }
  resize() {
    const rect = this.canvas.getBoundingClientRect(); this.width = rect.width; this.height = rect.height;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.75);
    this.canvas.width = Math.max(1, Math.round(rect.width * dpr)); this.canvas.height = Math.max(1, Math.round(rect.height * dpr));
    this.gl.viewport(0, 0, this.canvas.width, this.canvas.height); this.updateCamera();
  }
  updateCamera() {
    const eye = [10, 19, 23], z = normalize(eye), x = normalize(cross([0, 1, 0], z)), y = cross(z, x);
    this.right = x; this.up = y;
    const view = new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, eye), -dot(y, eye), -dot(z, eye), 1]);
    const aspect = this.width / Math.max(1, this.height);
    this.halfHeight = this.home ? Math.max(7.7, 10 / aspect) : Math.max(7.7, 9.8 / aspect);
    this.halfWidth = this.halfHeight * aspect;
    this.offsetX = this.home && aspect > 1.1 ? .31 : 0;
    this.offsetY = this.home && aspect < 1.1 ? .35 : -.12;
    const projection = new Float32Array([1 / this.halfWidth, 0, 0, 0, 0, 1 / this.halfHeight, 0, 0, 0, 0, -2 / 100, 0, this.offsetX, this.offsetY, -1.002, 1]);
    this.vp = multiply(projection, view);
  }
  setHome(value) { if (this.home !== value) { this.home = value; this.updateCamera(); } }
  project(x, y, z) {
    const m = this.vp;
    return { x: (m[0] * x + m[4] * y + m[8] * z + m[12] + 1) * .5 * this.width,
      y: (1 - m[1] * x - m[5] * y - m[9] * z - m[13]) * .5 * this.height };
  }
  groundPoint(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const a = (((clientX - rect.left) / rect.width * 2 - 1) - this.offsetX) * this.halfWidth;
    const b = ((1 - (clientY - rect.top) / rect.height * 2) - this.offsetY) * this.halfHeight;
    const det = this.right[0] * this.up[2] - this.right[2] * this.up[0];
    return { x: (a * this.up[2] - this.right[2] * b) / det, z: (this.right[0] * b - a * this.up[0]) / det };
  }
  screenDirection(x, z) { return { x: this.right[0] * x - this.right[2] * z, z: this.right[2] * x + this.right[0] * z }; }
  render(game, { playerId, secondId, time = 0 } = {}) {
    const gl = this.gl, u = this.uniform;
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT); gl.useProgram(this.program); gl.uniformMatrix4fv(u.uVP, false, this.vp);
    this.bind(this.staticMesh); gl.uniformMatrix4fv(u.uModel, false, identity()); gl.uniformMatrix3fv(u.uNormal, false, new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]));
    gl.uniform3fv(u.uTint, [1, 1, 1]); gl.drawArrays(gl.TRIANGLES, 0, this.staticMesh.count);
    const me = game.players.find(p => p.id === playerId), nearest = me && nearestStation(game, me);
    for (const s of game.stations) {
      if (s.item) this.item(s.item, s.x, s.type === 'grill' ? 1.21 : 1.17, s.z);
      if (s.type === 'plates') for (let i = 0; i < game.plates; i++) this.drawMesh('cylinder', s.x, 1.1 + i * .06, s.z, .5, .05, .5, i % 2 ? '#e1eae5' : '#fff7e8');
      if (s.type === 'sink' && game.dirty) for (let i = 0; i < Math.min(game.dirty, 5); i++) this.drawMesh('cylinder', s.x + .16, 1.2 + i * .065, s.z, .4, .05, .4, '#c0bfa5');
      if (s.type === 'grill' && s.item) {
        const ready = s.item.stage === 'cooked', burnt = s.item.stage === 'burnt';
        this.drawMesh('cylinder', s.x, 1.158, s.z, .56, .02, .56, burnt ? '#8b6e6c' : ready ? '#b8da83' : '#f7b564');
        if (!this.reducedMotion) for (let i = 0; i < 3; i++) {
          const t = (time * .45 + i / 3) % 1;
          this.drawMesh('sphere', s.x + Math.sin(i * 2 + t * 5) * .2, 1.4 + t * 1.1, s.z, .04 + t * .12, .09 + t * .1, .05 + t * .1, burnt ? '#a39b98' : '#fff8e9');
        }
      }
      if (s.task?.kind === 'chop' && !this.reducedMotion) this.drawMesh('cube', s.x + .1, 1.52 + Math.abs(Math.sin(time * 13)) * .2, s.z, .5, .18, .045, '#d9e5de', -.3);
      const { el, fill } = this.stationElements.get(s.id), point = this.project(s.x, 1.7, s.z);
      el.style.transform = `translate3d(${point.x}px, ${point.y}px, 0) translate(-50%, -50%)`;
      el.classList.toggle('near', nearest?.id === s.id && !this.home);
      el.classList.toggle('busy', Boolean(s.task || (s.type === 'grill' && s.item)));
      el.classList.toggle('ready', s.type === 'grill' && s.item?.stage === 'cooked');
      el.classList.toggle('burnt', s.type === 'grill' && s.item?.stage === 'burnt');
      const progress = s.task ? 1 - s.task.remaining / s.task.total : s.item && s.type === 'grill' ? s.heat < COOK_TIME ? s.heat / COOK_TIME : 1 - (s.heat - COOK_TIME) / (BURN_TIME - COOK_TIME) : 0;
      fill.style.width = `${Math.max(0, Math.min(1, progress)) * 100}%`;
    }
    for (const p of game.players) {
      this.chef(p, time, p.id === playerId || p.id === secondId);
      let el = this.playerElements.get(p.id);
      if (!el) { el = document.createElement('div'); el.className = 'chef-label'; this.labels.append(el); this.playerElements.set(p.id, el); }
      el.textContent = p.name + (p.id === playerId ? ' · YOU' : p.id === secondId ? ' · P2' : ''); el.style.setProperty('--chef-color', p.color);
      const point = this.project(p.x, 2.15, p.z);
      el.style.transform = `translate3d(${point.x}px, ${point.y}px, 0) translate(-50%, -50%)`;
    }
    for (const [id, el] of this.playerElements) if (!game.players.some(p => p.id === id)) { el.remove(); this.playerElements.delete(id); }
    const people = ['#dca4bb', '#b5b2e4', '#e4bd77'];
    for (let i = 0; i < Math.min(game.orders.length || (this.home ? 3 : 0), 3); i++) {
      this.chef({ x: -2 + i * 2, z: 5.5, facing: Math.PI, color: people[i], distance: 0 }, time, false, true);
    }
    const sign = this.project(0, 2.65, -4.85); this.sign.style.transform = `translate3d(${sign.x}px, ${sign.y}px, 0) translate(-50%, -50%) rotate(15deg) scale(${this.width < 700 ? .55 : 1})`;
    this.labels.classList.toggle('home-scene', this.home);
  }
}
