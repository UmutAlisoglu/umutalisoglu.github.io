// The finished board as a real 3D object: two faces, a milled edge and drilled holes, lit like a
// product photo. Plain WebGL 2, no library. It draws only while something moves.

export const BOARD_THICKNESS = 1.6; // mm, the standard thickness board makers use
const FOV = 20 * Math.PI / 180;
const REST = { yaw: -0.42, pitch: -0.27 };
const PITCH_LIMIT = 1.35, ZOOM = [0.6, 4];
const TURN = Math.PI * 2;

const vertexSource = `#version 300 es
layout(location=0) in vec3 position; // mm, from the centre of the board
layout(location=1) in vec3 normal;
uniform mat4 projection; uniform mat3 turn; uniform float distance_;
out vec3 board, world, surface;
void main() {
  board = position; world = turn * position; surface = turn * normal;
  gl_Position = projection * vec4(world.xy, world.z - distance_, 1.);
}`;

const fragmentSource = `#version 300 es
precision highp float;
in vec3 board, world, surface;
uniform mat3 turn; uniform float distance_;
uniform int part; // 0 front, 1 back, 2 outline, 3 inside of a hole
uniform sampler2D art; uniform vec2 artSize; // mm covered by the texture
uniform vec2 size; uniform float thickness;
uniform vec3 substrate, copper, metal, silk;
out vec4 color;

const vec3 KEY = normalize(vec3(-.9, .72, .42)), STRIP = normalize(vec3(.95, .12, .55));
const vec3 FR4 = vec3(.55, .43, .21);

float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
// A soft rectangular light seen in direction d; rough surfaces blur its edges.
float softbox(vec3 d, vec3 light, vec2 half_, float blur) {
  float facing = dot(d, light); if (facing <= .01) return 0.;
  vec3 side = normalize(cross(vec3(0, 1, 0), light)), up = cross(light, side);
  vec2 p = abs(vec2(dot(d, side), dot(d, up)) / facing), e = vec2(.04 + blur);
  vec2 inside = 1. - smoothstep(half_ - e, half_ + e, p);
  return inside.x * inside.y;
}
vec3 studio(vec3 d, float rough) {
  vec3 room = mix(vec3(.3, .31, .34), vec3(.8, .83, .9), smoothstep(-.8 - rough, .7 + rough, d.y));
  room += vec3(1.55, 1.5, 1.42) * softbox(d, KEY, vec2(.3, .46), rough);
  room += vec3(1., 1.08, 1.2) * softbox(d, STRIP, vec2(.13, 1.1), rough);
  return room;
}
// Texture edges stay one screen pixel wide however close the board is.
vec4 crisp(vec4 s, float texels) { return clamp((s - .5) / clamp(texels, .2, 1.) + .5, 0., 1.); }
float relief(vec2 uv) { vec4 s = texture(art, uv); return s.r * .7 + (1. - max(s.g, s.a)) * .5 + s.b * .15; }

void main() {
  vec3 n = normalize(surface), eye = normalize(vec3(0, 0, distance_) - world);
  vec3 base = FR4; float rough = .55, shine = .35, metallic = 0.;
  if (part < 2) {
    float flip = part == 0 ? 1. : -1.;
    // Both sides are drawn as they look after turning the board over, so the back runs right to left.
    vec2 mm = vec2(flip * board.x + size.x * .5, size.y * .5 - board.y), uv = mm / artSize;
    vec2 texels = fwidth(uv) * vec2(textureSize(art, 0));
    vec4 s = crisp(texture(art, uv), max(texels.x, texels.y));
    float fine = 1. - smoothstep(.06, .22, max(fwidth(mm.x), fwidth(mm.y)));
    // Copper, lacquer and print have a little height, so their edges catch the light.
    vec2 step_ = vec2(.07) / artSize;
    vec2 slope = vec2(relief(uv + vec2(step_.x, 0)) - relief(uv - vec2(step_.x, 0)), relief(uv - vec2(0, step_.y)) - relief(uv + vec2(0, step_.y)));
    float weave = sin(mm.x * 6.98) * sin(mm.y * 6.98) * fine, grain = hash(floor(mm * 45.)) - .5;
    base = mix(substrate * (1. + .07 * weave), copper, s.r);
    rough = .1; shine = 1.;
    vec2 bump = -slope * .34 + weave * .006;
    base = mix(base, FR4 * (1. + .16 * weave), s.a); rough = mix(rough, .6, s.a); shine = mix(shine, .3, s.a);
    base = mix(base, metal, s.g); metallic = s.g; rough = mix(rough, .17, s.g);
    bump += s.g * grain * .012 * fine;
    base = mix(base, silk, s.b); rough = mix(rough, .7, s.b); shine = mix(shine, .25, s.b); metallic *= 1. - s.b;
    n = normalize(n + turn * vec3(bump.x * flip, bump.y, 0.));
  } else {
    // The cut edge: pressed glass layers between two thin coats of lacquer.
    float depth = thickness * .5 - abs(board.z), px = fwidth(board.z);
    float layers = sin(board.z * 31.) * (1. - smoothstep(.05, .16, px));
    base *= .92 + .1 * layers + .06 * (hash(floor(board.xy * 7.)) - .5);
    float coat = part == 2 ? 1. - smoothstep(.06 - px * .5, .06 + px * .5, depth) : 0.;
    base = mix(base, substrate, coat);
    if (part == 3) base *= .45 + .55 * smoothstep(0., .8, 1. - depth / thickness);
  }
  vec3 bounce = reflect(-eye, n);
  float facing = clamp(dot(n, eye), 0., 1.), rim = pow(1. - facing, 5.);
  float light = .5 + .2 * n.y + .62 * max(dot(n, KEY), 0.) + .16 * max(dot(n, STRIP), 0.);
  vec3 reflection = studio(bounce, rough);
  vec3 matte = base * light * (1. - metallic);
  vec3 gloss = reflection * (.024 + .5 * rim) * shine;
  vec3 plated = reflection * mix(base, vec3(1), rim) * .88;
  vec3 lit = matte + mix(gloss, plated, metallic);
  lit = mix(lit, .7 + (lit - .7) / (1. + (lit - .7) * 2.2), step(.7, lit)); // soft shoulder for the highlights
  color = vec4(pow(clamp(lit, 0., 1.), vec3(1. / 2.2)), 1.);
}`;

const linear = rgb => rgb.map(value => (value / 255) ** 2.2);

/** The outline as points in mm, anticlockwise from the front, with outward normals. */
export function outlinePoints({ width: w, height: h, shape, radius }) {
  if (shape === 'circle') return Array.from({ length: 160 }, (_, i) => {
    const a = i / 160 * TURN, x = Math.cos(a), y = Math.sin(a);
    return { x: x * w / 2, y: y * w / 2, nx: x, ny: y };
  });
  const r = shape === 'rounded' ? radius : 0, steps = r ? 14 : 0, points = [];
  [[1, 1], [-1, 1], [-1, -1], [1, -1]].forEach(([sx, sy], corner) => {
    const cx = sx * (w / 2 - r), cy = sy * (h / 2 - r);
    // A square corner is one place with two normals, one for each edge.
    for (const t of steps ? Array.from({ length: steps + 1 }, (_, i) => i / steps) : [0, 1]) {
      const a = (corner + t) * Math.PI / 2, nx = Math.cos(a), ny = Math.sin(a);
      points.push({ x: cx + r * nx, y: cy + r * ny, nx, ny });
    }
  });
  return points;
}

/** Triangles for each part of the board: position and normal per corner. */
export function boardMesh(geometry, thickness = BOARD_THICKNESS) {
  const z = thickness / 2, outline = outlinePoints(geometry), data = [], parts = {};
  const corner = (x, y, depth, nx, ny, nz) => data.push(x, y, depth, nx, ny, nz);
  const part = (name, build) => { const first = data.length / 6; build(); parts[name] = [first, data.length / 6 - first]; };
  const fan = (points, side, cx = 0, cy = 0) => points.forEach((a, i) => {
    const b = points[(i + 1) % points.length], [p, q] = side > 0 ? [a, b] : [b, a];
    corner(cx, cy, side * z, 0, 0, side); corner(p.x, p.y, side * z, 0, 0, side); corner(q.x, q.y, side * z, 0, 0, side);
  });
  // `inward` turns the wall around, for the inside of a hole.
  const wall = (points, inward) => points.forEach((start, i) => {
    const next = points[(i + 1) % points.length], [a, b] = inward ? [next, start] : [start, next], s = inward ? -1 : 1;
    for (const [p, depth] of [[a, -z], [b, -z], [b, z], [a, -z], [b, z], [a, z]]) corner(p.x, p.y, depth, p.nx * s, p.ny * s, 0);
  });
  const holes = geometry.holes.map(hole => ({
    x: hole.x - geometry.width / 2, y: hole.y - geometry.height / 2,
    points: Array.from({ length: 48 }, (_, i) => {
      const a = i / 48 * TURN, nx = Math.cos(a), ny = Math.sin(a);
      return { x: hole.x - geometry.width / 2 + nx * hole.d / 2, y: hole.y - geometry.height / 2 + ny * hole.d / 2, nx, ny };
    }),
  }));
  part('front', () => fan(outline, 1));
  part('back', () => fan(outline, -1));
  part('edge', () => wall(outline, false));
  part('barrels', () => holes.forEach(hole => wall(hole.points, true)));
  part('openings', () => holes.forEach(hole => { fan(hole.points, 1, hole.x, hole.y); fan(hole.points, -1, hole.x, hole.y); }));
  return { data: new Float32Array(data), parts };
}

/** One texture channel per material: raised copper, exposed metal, print and bare board. */
export function materialMap({ finish }, finishIds) {
  const channels = finishIds.map(id => ({ maskCopper: [255, 0, 0, 0], gold: [255, 255, 0, 0], silk: [0, 0, 255, 0], bare: [0, 0, 0, 255] }[id] ?? [0, 0, 0, 0]));
  const out = new Uint8Array(finish.length * 4);
  for (let i = 0; i < finish.length; i++) {
    const channel = channels[finish[i]]; if (!channel) continue;
    out[i * 4] = channel[0]; out[i * 4 + 1] = channel[1]; out[i * 4 + 2] = channel[2]; out[i * 4 + 3] = channel[3];
  }
  return out;
}

/**
 * Shows a board on `canvas`, or returns null when WebGL 2 is missing. `onFace` hears which side
 * faces the viewer, `onSpin` whether the board keeps turning by itself.
 */
export function createBoard3D(canvas, { finishIds, reducedMotion = () => false, onFace = () => {}, onSpin = () => {}, onLost = () => {} }) {
  const gl = canvas.getContext('webgl2', { alpha: true, antialias: true, stencil: true });
  if (!gl) return null;
  let program, uniforms, buffer, vao, textures, parts = null, board = null, uploaded = {};
  let yaw = REST.yaw, pitch = REST.pitch, zoom = 1, goal = null, momentum = 0, spinning = false;
  let active = false, visible = true, frame = 0, last = 0, face = 'front', width = 1, height = 1;

  function setup() {
    const compile = (type, source) => { const shader = gl.createShader(type); gl.shaderSource(shader, source); gl.compileShader(shader); return shader; };
    program = gl.createProgram();
    const shaders = [compile(gl.VERTEX_SHADER, vertexSource), compile(gl.FRAGMENT_SHADER, fragmentSource)];
    for (const shader of shaders) gl.attachShader(program, shader);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      if (gl.isContextLost()) return false;
      throw new Error(`3D board: ${shaders.map(shader => gl.getShaderInfoLog(shader)).join(' ') || gl.getProgramInfoLog(program)}`);
    }
    uniforms = Object.fromEntries(['projection', 'turn', 'distance_', 'part', 'art', 'artSize', 'size', 'thickness', 'substrate', 'copper', 'metal', 'silk'].map(name => [name, gl.getUniformLocation(program, name)]));
    vao = gl.createVertexArray(); buffer = gl.createBuffer();
    gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    for (const index of [0, 1]) { gl.enableVertexAttribArray(index); gl.vertexAttribPointer(index, 3, gl.FLOAT, false, 24, index * 12); }
    textures = { front: gl.createTexture(), back: gl.createTexture() };
    uploaded = {}; parts = null;
    gl.enable(gl.DEPTH_TEST); gl.enable(gl.CULL_FACE);
    return true;
  }

  function upload() {
    if (!board || gl.isContextLost()) return;
    const shape = JSON.stringify(board.geometry);
    if (uploaded.shape !== shape) {
      const mesh = boardMesh(board.geometry); parts = mesh.parts;
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer); gl.bufferData(gl.ARRAY_BUFFER, mesh.data, gl.STATIC_DRAW);
      uploaded.shape = shape;
    }
    const sharp = gl.getExtension('EXT_texture_filter_anisotropic');
    for (const id of ['front', 'back']) {
      const { layers } = board[id]; if (uploaded[id] === layers) continue;
      gl.bindTexture(gl.TEXTURE_2D, textures[id]);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, layers.width, layers.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, materialMap(layers, finishIds));
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      if (sharp) gl.texParameterf(gl.TEXTURE_2D, sharp.TEXTURE_MAX_ANISOTROPY_EXT, Math.min(8, gl.getParameter(sharp.MAX_TEXTURE_MAX_ANISOTROPY_EXT)));
      uploaded[id] = layers;
    }
  }

  function render() {
    if (!board || !parts || gl.isContextLost()) return;
    const { geometry } = board, aspect = canvas.width / canvas.height, tan = Math.tan(FOV / 2);
    const distance = (Math.max(geometry.height + geometry.width * 0.14, geometry.width / aspect) / 2 / tan * 1.08 + Math.min(geometry.width, geometry.height) * 0.2) / zoom;
    const near = Math.max(0.5, distance - 230), far = distance + 230, f = 1 / tan;
    const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
    const turn = [cy, sp * sy, -cp * sy, 0, cp, sp, sy, -sp * cy, cp * cy]; // columns of Rx(pitch) · Ry(yaw)
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
    gl.useProgram(program); gl.bindVertexArray(vao);
    gl.uniformMatrix4fv(uniforms.projection, false, [f / aspect, 0, 0, 0, 0, f, 0, 0, 0, 0, (far + near) / (near - far), -1, 0, 0, 2 * far * near / (near - far), 0]);
    gl.uniformMatrix3fv(uniforms.turn, false, turn);
    gl.uniform1f(uniforms.distance_, distance); gl.uniform1f(uniforms.thickness, BOARD_THICKNESS);
    gl.uniform2f(uniforms.size, geometry.width, geometry.height); gl.uniform1i(uniforms.art, 0);
    for (const name of ['substrate', 'copper', 'silk']) gl.uniform3fv(uniforms[name], linear(board.mask[name]));
    gl.uniform3fv(uniforms.metal, linear(board.metal));
    const drawPart = (name, index) => { gl.uniform1i(uniforms.part, index); gl.drawArrays(gl.TRIANGLES, ...parts[name]); };
    // Holes: mark where they open on the visible side, then leave the face out there.
    gl.enable(gl.STENCIL_TEST); gl.colorMask(false, false, false, false); gl.depthMask(false);
    gl.stencilFunc(gl.ALWAYS, 1, 1); gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
    gl.bindTexture(gl.TEXTURE_2D, textures.front);
    if (parts.openings[1]) drawPart('openings', 3);
    gl.colorMask(true, true, true, true); gl.depthMask(true);
    gl.stencilFunc(gl.EQUAL, 0, 1); gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
    ['front', 'back'].forEach((id, index) => {
      const { layers, pixel } = board[id];
      gl.bindTexture(gl.TEXTURE_2D, textures[id]);
      gl.uniform2f(uniforms.artSize, layers.width * pixel, layers.height * pixel);
      drawPart(id, index);
    });
    gl.disable(gl.STENCIL_TEST);
    drawPart('edge', 2);
    if (parts.barrels[1]) drawPart('barrels', 3);
  }

  const towards = Math.cos;
  function tick(now) {
    frame = 0;
    const seconds = Math.min(0.05, last ? (now - last) / 1000 : 1 / 60); last = now;
    let moving = false;
    if (goal) {
      const ease = 1 - Math.exp(-seconds * 7);
      yaw += (goal.yaw - yaw) * ease; pitch += (goal.pitch - pitch) * ease; zoom += (goal.zoom - zoom) * ease;
      if (Math.abs(goal.yaw - yaw) + Math.abs(goal.pitch - pitch) + Math.abs(goal.zoom - zoom) < 0.002) { ({ yaw, pitch, zoom } = goal); goal = null; }
      else moving = true;
    } else if (pointers.size === 0) {
      if (spinning) { yaw += seconds * 0.7; moving = true; }
      if (Math.abs(momentum) > 0.02) { yaw += momentum * seconds; momentum *= Math.exp(-seconds * 3.2); moving = true; } else momentum = 0;
    }
    render(); reportFace();
    if (moving) request(); else last = 0;
  }
  function request() { if (!frame && active && visible) frame = requestAnimationFrame(tick); }
  function reportFace() {
    const next = towards(goal ? goal.yaw : yaw) >= 0 ? 'front' : 'back';
    if (next !== face) { face = next; onFace(face); }
  }
  function setSpin(next) { if (next === spinning) return; spinning = next; onSpin(spinning); request(); }
  function glide(next) {
    momentum = 0; goal = { yaw, pitch, zoom, ...goal, ...next };
    if (reducedMotion()) { ({ yaw, pitch, zoom } = goal); goal = null; }
    request();
  }
  /** The nearest turn that shows a side at the resting angle. */
  function restingYaw(side) { const base = REST.yaw + (side === 'back' ? Math.PI : 0); return base + Math.round((yaw - base) / TURN) * TURN; }
  const setZoom = value => Math.max(ZOOM[0], Math.min(ZOOM[1], value));

  // ---- Pointer and keyboard ----
  const pointers = new Map(); let pinch = 0, moved = 0;
  canvas.addEventListener('pointerdown', event => {
    if (event.button !== 0) return;
    canvas.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    goal = null; momentum = 0; setSpin(false);
    if (pointers.size === 2) { const [a, b] = [...pointers.values()]; pinch = Math.hypot(a.x - b.x, a.y - b.y); }
  });
  canvas.addEventListener('pointermove', event => {
    const from = pointers.get(event.pointerId); if (!from) return;
    const dx = event.clientX - from.x, dy = event.clientY - from.y;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()], distance = Math.hypot(a.x - b.x, a.y - b.y);
      zoom = setZoom(zoom * distance / (pinch || distance)); pinch = distance; momentum = 0;
    } else {
      const turn = dx * 0.009;
      yaw += turn; pitch = Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, pitch + dy * 0.009));
      momentum = reducedMotion() ? 0 : momentum * 0.6 + turn * 60 * 0.4; moved = event.timeStamp;
    }
    request();
  });
  const release = event => {
    if (!pointers.delete(event.pointerId)) return;
    if (event.type === 'pointercancel' || event.timeStamp - moved > 80) momentum = 0;
    request();
  };
  canvas.addEventListener('pointerup', release); canvas.addEventListener('pointercancel', release);
  // A plain scroll keeps scrolling the page; pinching on a trackpad arrives as Ctrl + wheel.
  canvas.addEventListener('wheel', event => {
    if (!event.ctrlKey) return;
    event.preventDefault(); goal = null; zoom = setZoom(zoom * Math.exp(-event.deltaY * 0.01)); request();
  }, { passive: false });
  canvas.addEventListener('keydown', event => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const now = goal ?? { yaw, pitch, zoom }, step = 0.26;
    const moves = {
      ArrowLeft: { yaw: now.yaw - step }, ArrowRight: { yaw: now.yaw + step },
      ArrowUp: { pitch: Math.max(-PITCH_LIMIT, now.pitch - step) }, ArrowDown: { pitch: Math.min(PITCH_LIMIT, now.pitch + step) },
      '+': { zoom: setZoom(now.zoom * 1.2) }, '=': { zoom: setZoom(now.zoom * 1.2) }, '-': { zoom: setZoom(now.zoom / 1.2) },
    };
    if (!moves[event.key]) return;
    event.preventDefault(); setSpin(false); glide(moves[event.key]);
  });
  canvas.addEventListener('webglcontextlost', event => { event.preventDefault(); cancelAnimationFrame(frame); frame = 0; onLost(); });
  canvas.addEventListener('webglcontextrestored', () => { if (setup()) { upload(); request(); } });
  new IntersectionObserver(entries => { visible = entries.at(-1).isIntersecting; last = 0; request(); }).observe(canvas);

  if (!setup()) return null;
  return {
    setBoard(next) { board = next; upload(); request(); },
    resize(cssWidth, cssHeight) {
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.max(1, Math.round(cssWidth * ratio)), h = Math.max(1, Math.round(cssHeight * ratio));
      canvas.style.width = `${cssWidth}px`; canvas.style.height = `${cssHeight}px`;
      if (w === width && h === height) return;
      canvas.width = width = w; canvas.height = height = h;
      render(); // Resizing clears the canvas, so draw again before the next paint.
    },
    /** Starts drawing; the board swings into place showing `side`. */
    open(side) {
      active = true; last = 0; goal = null; momentum = 0; face = side; zoom = 1;
      yaw = REST.yaw + (side === 'back' ? Math.PI : 0); pitch = REST.pitch;
      if (!reducedMotion()) { const settled = yaw; yaw -= 1.1; pitch = -0.05; glide({ yaw: settled, pitch: REST.pitch }); face = side; }
      request();
    },
    close() { active = false; setSpin(false); cancelAnimationFrame(frame); frame = 0; pointers.clear(); },
    show(side) { setSpin(false); face = side; glide({ yaw: restingYaw(side), pitch: REST.pitch }); },
    reset() { setSpin(false); glide({ yaw: restingYaw(face), pitch: REST.pitch, zoom: 1 }); },
    zoomBy(factor) { glide({ zoom: setZoom((goal ?? { zoom }).zoom * factor) }); },
    toggleSpin() { goal = null; setSpin(!spinning); },
    /** A picture of the current view on a transparent background, `longest` pixels wide or tall. */
    picture(longest = 2400) {
      const scale = longest / Math.max(width, height);
      canvas.width = Math.round(width * scale); canvas.height = Math.round(height * scale);
      render();
      const copy = document.createElement('canvas'); copy.width = canvas.width; copy.height = canvas.height;
      copy.getContext('2d').drawImage(canvas, 0, 0);
      canvas.width = width; canvas.height = height; render();
      return copy;
    },
  };
}
