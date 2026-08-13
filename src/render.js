// render.js — Three.js scene: full idempotent reconcile of 3D state from world.
// Presentation only, per DESIGN.md 12.4; the transcript belongs to main.js.
// Same contract as the SVG renderer it replaced: render(world) twice = same targets.
// A rAF loop eases everything toward those targets; reconcile never animates directly.
// PS1-era look: low internal resolution upscaled nearest-neighbor, flat-shaded
// primitives, fog, torch flicker. Fairness cues stay crisp as HTML overlay labels
// projected from 3D anchors — the pixelation never costs legibility.

import * as THREE from 'three';
import { PIXEL_ASSETS } from '../assets/pixel/manifest.js';
import { createPixelBillboardRuntime, selectPilotBillboardClips } from './pixel-billboards.js';

const $ = (id) => document.getElementById(id);

// SVG-era authored coordinates survive: x,y in the old 800×450 viewBox map to
// world X,Z through sx/sz, so every placement below still reads in scene pixels.
const sx = (x) => (x - 400) / 50;
const sz = (y) => (y - 225) / 50;

// Hero anchor per zone, per level (data beside its only consumer).
const ZONE_XY = {
  1: { entrance: [400, 382], westwall: [39, 260], midroom: [452, 300], cells: [400, 168] },
  2: { nearside: [430, 330], farside: [660, 350] },
  3: { stacks: [260, 290], readingdesk: [560, 290] },
  4: { salon: [400, 360] },
};

// Where in a zone the hero stands once a step aimed him at something, keyed by
// `hero.at`. The cell block's walkway is one wide zone, so without these he
// answers 'go to the left cell' from the middle of the room.
const SPOT_XY = {
  1: {
    'left-cell': [180, 176], pip: [180, 176],
    // right of the door's centre, so the hero does not stand on the scroll
    'right-cell': [650, 176], skeleton: [650, 176],
  },
  // The reading desk is a whole end of the library: the catalog, the lectern,
  // a ghost and the way out all answer to it. Its anchor is the desk, so
  // without these every 'go to' in that half walked to the blank card.
  3: {
    'exit-door': [460, 60], catalog: [515, 350], lectern: [535, 175], wick: [650, 255],
  },
};

const CAM = {
  1: { pos: new THREE.Vector3(0, 8.6, 9.8), look: new THREE.Vector3(0, 0.1, -0.8) },
  2: { pos: new THREE.Vector3(0.2, 8.6, 9.8), look: new THREE.Vector3(0.2, 0.1, -0.7) },
  3: { pos: new THREE.Vector3(-0.3, 8.6, 9.8), look: new THREE.Vector3(-0.3, 0.1, -0.7) },
  4: { pos: new THREE.Vector3(0, 8.9, 10.5), look: new THREE.Vector3(0, 0.55, -0.9) },
};

const ARIA = {
  1: 'The cell block: two cells with Pip and a skeleton, a scroll on the floor by the right cell, a gnoll mid-room with the iron key on its belt, a sword and brass key by the entrance, a clear west-wall strip.',
  2: "The vault: a chasm with a frayed rope bridge, a breathing chest, a spotlit golden key on a dust-ringed pedestal above a shackled skeleton, an oak shelf wearing a rusty key, a painted EXIT, Warden Moth's ghost, and a hatch with a square keyhole across the chasm.",
  3: "The library: a great shelf of five hundred scroll-ends with five plaqued paths, none of which leave the stacks. Across the room, a reading desk with a card catalog, a free blank card, a chained lectern naming the /old-vaultish rider, Librarian Wick's ghost, and an iron door with a bronze ear and no keyhole.",
  4: "The gallery: sealed doors ahead hold a Frame with one clip for the job, two for examples, and small clips for the fields the answer keeps. Two approved examples, crown and fresco, face a glass cabinet of examples nobody approved. A loose latch is visibly tied to a heavy weight, and a red cord is visibly tied to the chandelier. Everything here has its exact name on a plaque.",
};

// ── module state ────────────────────────────────────────────────────────────

let renderer, scene, camera, canvas;
const L = {};        // level id -> THREE.Group
const E = {};        // entity id -> { g, door?, lid?, label?, ... }
const LB = [];       // labels: { el, holder, level, suppress }
const PICK = { 1: [], 2: [], 3: [], 4: [] }; // { root, noun, el? } per level
const TW = new Map();   // Object3D -> { pos?: Vector3, rot?: Euler }
const FADE = new Map(); // Material -> target opacity
const A = { flames: [], keys: [], ghosts: [] }; // idle-animation refs
const cur = { level: 1, dead: false, armed: false, roll: 0 };
const pointer = { x: 0, y: 0, on: false };
const FX = [];        // short-lived, state-delta-driven visual punctuation
let hero, hoverRing, hovered = null;
let raycaster;
let needSnap = true;
let prevRegOpen = false;
let confetti = null;
let previousVisual = null;
let vignette = null;
let screenPulse = null;
let cameraShake = null;
let reducedMotion = false;
let pixelBillboards = null;
let heroAttackUntil = 0;

// ── helpers ─────────────────────────────────────────────────────────────────

const MATS = new Map();
function mat(color) {
  if (!MATS.has(color)) MATS.set(color, new THREE.MeshLambertMaterial({ color, flatShading: true }));
  return MATS.get(color);
}
function add(parent, geo, material, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, material);
  m.position.set(x, y, z);
  parent.add(m);
  return m;
}
const box = (p, w, h, d, c, x, y, z) => add(p, new THREE.BoxGeometry(w, h, d), mat(c), x, y, z);
const cyl = (p, rt, rb, h, c, x, y, z, seg = 8) => add(p, new THREE.CylinderGeometry(rt, rb, h, seg), mat(c), x, y, z);
const sph = (p, r, c, x, y, z, seg = 7) => add(p, new THREE.SphereGeometry(r, seg, Math.max(5, seg - 1)), mat(c), x, y, z);
const cone = (p, r, h, c, x, y, z, seg = 7) => add(p, new THREE.ConeGeometry(r, h, seg), mat(c), x, y, z);

function tgt(obj, t) {
  const en = TW.get(obj) ?? {};
  if (t.pos) en.pos = new THREE.Vector3(...t.pos);
  if (t.rot) en.rot = new THREE.Euler(...t.rot);
  TW.set(obj, en);
}
const fade = (m, o) => FADE.set(m, o);

// Some authored figures use the shared palette above. Anything that fades must
// first own its materials, otherwise one disappearing creature can take a wall,
// prop or another character with it.
function privatizeMaterials(root) {
  const copies = new Map();
  const owned = new Set();
  root.traverse((o) => {
    if (!o.isMesh || !o.material) return;
    const clone = (source) => {
      if (!copies.has(source)) {
        const m = source.clone();
        m.transparent = true;
        m.opacity = source.opacity;
        copies.set(source, m);
        owned.add(m);
      }
      return copies.get(source);
    };
    o.material = Array.isArray(o.material) ? o.material.map(clone) : clone(o.material);
  });
  return [...owned];
}

function floatingKey(g, base, phase) {
  const ref = { g, base, phase, active: true };
  A.keys.push(ref);
  return ref;
}

function snapAll() {
  for (const [obj, t] of TW) {
    if (t.pos) obj.position.copy(t.pos);
    if (t.rot) obj.rotation.copy(t.rot);
  }
  for (const [m, o] of FADE) m.opacity = o;
  const c = CAM[cur.level];
  camera.position.copy(c.pos);
  camera.lookAt(c.look);
}

// Deterministic speckled tile texture — chunky, nearest-filtered, very 1998.
function stoneTex(base, line, rows, cols) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = base;
  g.fillRect(0, 0, 64, 64);
  let s = 41;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 140; i++) {
    g.fillStyle = rnd() < 0.55 ? 'rgba(0,0,0,0.14)' : 'rgba(255,255,255,0.05)';
    g.fillRect((rnd() * 64) | 0, (rnd() * 64) | 0, 2, 2);
  }
  g.strokeStyle = line;
  g.globalAlpha = 0.55;
  const rh = 64 / rows, cw = 64 / cols;
  for (let r = 0; r < rows; r++) {
    g.strokeRect(0, r * rh + 0.5, 64, rh);
    for (let col = 0; col < cols; col++) {
      const off = (r % 2) * (cw / 2);
      g.beginPath();
      g.moveTo(((col * cw + off) % 64) + 0.5, r * rh);
      g.lineTo(((col * cw + off) % 64) + 0.5, (r + 1) * rh);
      g.stroke();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.magFilter = t.minFilter = THREE.NearestFilter;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

function texturedMat(color, tex, rx, ry) {
  const t = tex.clone();
  t.repeat.set(rx, ry);
  return new THREE.MeshLambertMaterial({ color, map: t, flatShading: true });
}

function label(text, level, parent, x, y, z, strong = false) {
  const el = document.createElement('span');
  el.textContent = text;
  if (strong) el.className = 'strong';
  $('labels').appendChild(el);
  const holder = new THREE.Object3D();
  holder.position.set(x, y, z);
  parent.add(holder);
  const en = { el, holder, level, suppress: false, text };
  // On a phone the smallest props project to a handful of pixels, far under a
  // usable finger target. In pin mode the label itself becomes that target and
  // issues the same examine a canvas tap would.
  el.addEventListener('click', (ev) => {
    if (!el.classList.contains('pin') || cur.dead) return;
    const noun = PICK[en.level]?.find((p) => p.el === el)?.noun;
    if (!noun) return;
    ev.stopPropagation();
    canvas?.dispatchEvent(new CustomEvent('promptly:examine', {
      bubbles: true,
      detail: { noun },
    }));
  });
  LB.push(en);
  return en;
}

function setLabelText(lb, text) {
  if (!lb || lb.text === text) return;
  // `text` is the authored copy; updateLabels owns what the element shows,
  // because narrow viewports display a pin number here instead.
  lb.text = text;
  // Width participates in label decluttering and may change with verdict or
  // review state. Clear the cached measurement whenever the copy changes.
  lb.w = 0;
}

function wrapGalleryLabel(lb, width = '17%', maxWidth = '116px', pathSafe = false) {
  Object.assign(lb.el.style, {
    width,
    maxWidth,
    whiteSpace: pathSafe ? 'pre-line' : 'normal',
    // Exact referents must remain copy-readable. Normal wrapping keeps file
    // extensions intact and uses the authored slash / hyphen boundaries;
    // prose labels may still break a long emergency word as a last resort.
    overflowWrap: pathSafe ? 'normal' : 'break-word',
    wordBreak: 'normal',
    hyphens: 'none',
    textAlign: 'center',
    lineHeight: '1.05',
  });
  lb.w = 0;
}

function pickable(root, noun, level, lbl = null) {
  root.userData.noun = noun;
  PICK[level].push({ root, noun, el: lbl ? lbl.el : null });
}

function torch(parent, x, y, z) {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  cyl(g, 0.035, 0.05, 0.36, 0x3c2b1c, 0, -0.18, 0);
  const flame = add(g, new THREE.ConeGeometry(0.1, 0.26, 6),
    new THREE.MeshBasicMaterial({ color: 0xe8973f }), 0, 0.13, 0);
  const light = new THREE.PointLight(0xd98a44, 11, 8, 2);
  light.position.set(0, 0.3, 0);
  g.add(light);
  parent.add(g);
  A.flames.push({ flame, light, base: 11, phase: Math.random() * 9 });
  return g;
}

// Bow shape is the fairness cue: round = torus, square = frame. Do not cut.
function keyMesh(color, bow) {
  const g = new THREE.Group();
  const m = new THREE.MeshLambertMaterial({ color, emissive: color, emissiveIntensity: 0.35, flatShading: true });
  if (bow === 'round') {
    add(g, new THREE.TorusGeometry(0.15, 0.05, 6, 10), m);
  } else {
    add(g, new THREE.BoxGeometry(0.34, 0.08, 0.08), m, 0, 0.15, 0);
    add(g, new THREE.BoxGeometry(0.34, 0.08, 0.08), m, 0, -0.15, 0);
    add(g, new THREE.BoxGeometry(0.08, 0.38, 0.08), m, -0.15, 0, 0);
    add(g, new THREE.BoxGeometry(0.08, 0.38, 0.08), m, 0.15, 0, 0);
  }
  const shaft = add(g, new THREE.CylinderGeometry(0.04, 0.04, 0.4, 6), m, 0.36, 0, 0);
  shaft.rotation.z = Math.PI / 2;
  add(g, new THREE.BoxGeometry(0.06, 0.16, 0.06), m, 0.44, -0.14, 0);
  add(g, new THREE.BoxGeometry(0.06, 0.12, 0.06), m, 0.55, -0.12, 0);
  hitProxy(g, 0.5, 0.2, 0, 0);
  return g;
}

function shackle(parent, x, y, z) {
  const m = mat(0x8a8074);
  add(parent, new THREE.TorusGeometry(0.09, 0.03, 5, 8), m, x, y, z).rotation.x = Math.PI / 2;
}

// Invisible to the camera, solid to the raycaster: fat click targets for
// thin things. Material invisibility never affects raycasting in three.
const PROXY_MAT = new THREE.MeshBasicMaterial({ visible: false });
function hitProxy(parent, r, x = 0, y = 0, z = 0) {
  add(parent, new THREE.SphereGeometry(r, 6, 5), PROXY_MAT, x, y, z);
}

// One burst per rescue; Sir Reginald has earned it
function burstConfetti(x, y, z) {
  if (reducedMotion) {
    spawnBloom(new THREE.Vector3(x, y, z), 0xe8d75a, 0.55);
    return;
  }
  if (confetti) {
    confetti.g.traverse((o) => o.geometry?.dispose());
    confetti.g.removeFromParent();
  }
  const g = new THREE.Group();
  const colors = [0xc74a76, 0xe8d75a, 0x7da87b, 0xe0b13e, 0xbcd4d8];
  const parts = [];
  for (let i = 0; i < 44; i++) {
    const m = add(g, new THREE.BoxGeometry(0.07, 0.02, 0.05), mat(colors[i % colors.length]),
      x + (Math.random() - 0.5) * 0.5, y + Math.random() * 0.4, z + (Math.random() - 0.5) * 0.5);
    parts.push({
      m,
      v: new THREE.Vector3((Math.random() - 0.5) * 2.4, 1.6 + Math.random() * 2.2, (Math.random() - 0.5) * 2.4),
      rs: (Math.random() - 0.5) * 10,
    });
  }
  (L[1] ?? scene).add(g); // lives with level 1, so a quick level drop never carries it along
  confetti = { g, parts, t: 0 };
}

// ── restrained scene effects ────────────────────────────────────────────────
// These are deliberately tiny primitive bursts rather than bespoke models.
// They read crisply through the 640×360 nearest-neighbour canvas and leave the
// scene free for a later billboard/sprite layer to replace or augment them.

function objectCenter(root, lift = 0) {
  root.updateWorldMatrix(true, true);
  const bounds = new THREE.Box3().setFromObject(root);
  const p = new THREE.Vector3();
  if (bounds.isEmpty()) root.getWorldPosition(p);
  else bounds.getCenter(p);
  p.y += lift;
  return p;
}

function trackFx(g, life, step, geometries = [], materials = []) {
  scene.add(g);
  FX.push({ g, life, step, geometries, materials, t: 0, level: cur.level });
}

function clearFx() {
  while (FX.length) {
    const fx = FX.pop();
    fx.g.removeFromParent();
    for (const geo of fx.geometries) geo.dispose();
    for (const material of fx.materials) material.dispose();
  }
  cameraShake = null;
}

function spawnBurst(position, colors, opts = {}) {
  if (reducedMotion) return;
  const count = opts.count ?? 8;
  const size = opts.size ?? 0.09;
  const speed = opts.speed ?? 1.5;
  const gravity = opts.gravity ?? 3.2;
  const life = opts.life ?? 0.75;
  const g = new THREE.Group();
  g.position.copy(position);
  const geo = new THREE.BoxGeometry(size, size * 0.55, size * 0.4);
  const materials = colors.map((color) => new THREE.MeshBasicMaterial({
    color, transparent: true, opacity: 0.92, depthWrite: false,
    blending: opts.additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  }));
  const parts = [];
  for (let i = 0; i < count; i++) {
    const angle = i * 2.399963 + (opts.seed ?? 0) * 0.37;
    const band = 0.55 + ((i * 37) % 11) / 20;
    const m = new THREE.Mesh(geo, materials[i % materials.length]);
    m.position.set(Math.cos(angle) * 0.08, ((i * 5) % 4) * 0.025, Math.sin(angle) * 0.08);
    m.rotation.set(angle * 0.31, angle, -angle * 0.23);
    g.add(m);
    parts.push({
      m,
      v: new THREE.Vector3(
        Math.cos(angle) * speed * band,
        speed * (0.45 + ((i * 7) % 9) / 12),
        Math.sin(angle) * speed * band,
      ),
      spin: (i % 2 ? -1 : 1) * (3 + (i % 4)),
    });
  }
  trackFx(g, life, (fx, dt) => {
    const u = Math.min(1, fx.t / fx.life);
    for (const p of parts) {
      p.v.y -= gravity * dt;
      p.m.position.addScaledVector(p.v, dt);
      p.m.rotation.x += p.spin * dt;
      p.m.rotation.z -= p.spin * 0.6 * dt;
    }
    for (const material of materials) material.opacity = 0.92 * (1 - u) ** 1.4;
  }, [geo], materials);
}

function spawnRing(position, color, radius = 1, life = 0.55) {
  const g = new THREE.Group();
  g.position.copy(position);
  g.position.y = Math.max(0.045, g.position.y);
  const geo = new THREE.RingGeometry(0.72, 1, 12);
  const material = new THREE.MeshBasicMaterial({
    color, transparent: true, opacity: 0.7, depthWrite: false, side: THREE.DoubleSide,
  });
  const ring = new THREE.Mesh(geo, material);
  ring.rotation.x = -Math.PI / 2;
  ring.scale.setScalar(radius * (reducedMotion ? 0.8 : 0.35));
  g.add(ring);
  const duration = reducedMotion ? Math.min(life, 0.2) : life;
  trackFx(g, duration, (fx) => {
    const u = Math.min(1, fx.t / fx.life);
    const scale = radius * (reducedMotion ? 0.8 : 0.35 + u * 0.8);
    ring.scale.setScalar(scale);
    material.opacity = 0.7 * (1 - u);
  }, [geo], [material]);
}

function spawnBloom(position, color, strength = 1) {
  const g = new THREE.Group();
  g.position.copy(position);
  const geo = new THREE.SphereGeometry(0.22, 6, 5);
  const material = new THREE.MeshBasicMaterial({
    color, transparent: true, opacity: 0.6, depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
  const glow = new THREE.Mesh(geo, material);
  g.add(glow);
  const light = new THREE.PointLight(color, reducedMotion ? 2 : 7 * strength, 4.5, 2);
  g.add(light);
  const life = reducedMotion ? 0.18 : 0.48;
  trackFx(g, life, (fx) => {
    const u = Math.min(1, fx.t / fx.life);
    glow.scale.setScalar(0.8 + u * 2.4 * strength);
    material.opacity = 0.6 * (1 - u);
    light.intensity = (reducedMotion ? 2 : 7 * strength) * (1 - u);
  }, [geo], [material]);
}

function spawnSlash(position) {
  if (reducedMotion) return;
  const g = new THREE.Group();
  g.position.copy(position);
  const geo = new THREE.BoxGeometry(1.35, 0.055, 0.045);
  const materials = [0xf6ead0, 0xe6b45a].map((color) => new THREE.MeshBasicMaterial({
    color, transparent: true, opacity: 0.9, depthWrite: false,
    blending: THREE.AdditiveBlending,
  }));
  const bars = [];
  for (const [i, y] of [[0, 0.15], [1, -0.08]]) {
    const bar = new THREE.Mesh(geo, materials[i]);
    bar.position.y = y;
    bar.rotation.z = i ? -0.58 : -0.34;
    g.add(bar);
    bars.push(bar);
  }
  trackFx(g, 0.32, (fx, dt) => {
    const u = Math.min(1, fx.t / fx.life);
    g.scale.x = 0.45 + u * 0.8;
    for (const material of materials) material.opacity = 0.9 * (1 - u);
    for (const bar of bars) bar.position.x += 0.8 * (1 - u) * dt;
  }, [geo], materials);
}

function pulseScreen(kind) {
  if (!vignette) return;
  const styles = {
    death: 'radial-gradient(circle, transparent 34%, rgba(92,8,5,.18) 64%, rgba(65,0,0,.78) 100%)',
    win: 'radial-gradient(circle, rgba(255,235,154,.3) 0%, transparent 52%, rgba(125,94,28,.42) 100%)',
    reset: 'radial-gradient(circle, transparent 55%, rgba(125,168,123,.26) 100%)',
  };
  vignette.style.background = styles[kind] ?? styles.reset;
  screenPulse = {
    kind, t: 0,
    life: reducedMotion ? 0.16 : (kind === 'death' ? 0.55 : 0.7),
    peak: reducedMotion ? 0.22 : (kind === 'death' ? 0.92 : 0.7),
  };
}

function shakeCamera(amount = 0.12, life = 0.18) {
  if (reducedMotion) return;
  cameraShake = { amount, life, t: 0 };
}

function updateEffects(dt) {
  for (let i = FX.length - 1; i >= 0; i--) {
    const fx = FX[i];
    fx.t += dt;
    fx.g.visible = fx.level === cur.level;
    fx.step(fx, dt);
    if (fx.t < fx.life) continue;
    fx.g.removeFromParent();
    for (const geo of fx.geometries) geo.dispose();
    for (const material of fx.materials) material.dispose();
    FX.splice(i, 1);
  }

  if (screenPulse) {
    screenPulse.t += dt;
    const u = Math.min(1, screenPulse.t / screenPulse.life);
    const pulse = screenPulse.peak * Math.sin(Math.PI * u);
    const floor = cur.dead && screenPulse.kind === 'death' ? 0.3 : 0;
    vignette.style.opacity = String(Math.max(floor, pulse));
    if (u >= 1) screenPulse = null;
  } else if (vignette) {
    vignette.style.opacity = String(cur.dead ? 0.3 : 0);
  }

  if (cameraShake) {
    cameraShake.t += dt;
    if (cameraShake.t >= cameraShake.life) cameraShake = null;
  }
}

// ── characters ──────────────────────────────────────────────────────────────

function buildHero() {
  const g = new THREE.Group();
  const body = new THREE.Group();
  g.add(body);
  cyl(body, 0.15, 0.19, 0.42, 0xc9b458, 0, 0.45, 0);
  sph(body, 0.19, 0xc9b458, 0, 0.82, 0);
  sph(body, 0.028, 0x14100e, -0.07, 0.86, 0.16, 5);
  sph(body, 0.028, 0x14100e, 0.07, 0.86, 0.16, 5);
  cyl(body, 0.045, 0.045, 0.34, 0xc9b458, -0.2, 0.5, 0).rotation.z = 0.5;
  cyl(body, 0.045, 0.045, 0.34, 0xc9b458, 0.2, 0.5, 0).rotation.z = -0.5;
  cyl(body, 0.05, 0.05, 0.3, 0x8a7b3e, -0.08, 0.14, 0);
  cyl(body, 0.05, 0.05, 0.3, 0x8a7b3e, 0.08, 0.14, 0);
  const sword = new THREE.Group();
  sword.position.set(0.3, 0.45, 0.05);
  sword.rotation.z = -0.4;
  box(sword, 0.05, 0.55, 0.03, 0xc8cdd4, 0, 0.3, 0);
  box(sword, 0.16, 0.04, 0.05, 0x8a6a1c, 0, 0.02, 0);
  sword.visible = false;
  body.add(sword);
  // `g` stays the stable movement root while the procedural body is the
  // replaceable presentation fallback.
  hero = { g, body, sword, fallback: body };
  scene.add(g);
}

function buildPip(parent) {
  const g = new THREE.Group();
  const fallback = new THREE.Group();
  g.add(fallback);
  cyl(fallback, 0.1, 0.13, 0.3, 0xd9a066, 0, 0.34, 0);
  sph(fallback, 0.14, 0xd9a066, 0, 0.62, 0);
  cyl(fallback, 0.035, 0.035, 0.24, 0xd9a066, -0.13, 0.32, 0).rotation.z = 0.5;
  cyl(fallback, 0.04, 0.04, 0.22, 0xb0805a, -0.05, 0.09, 0);
  cyl(fallback, 0.04, 0.04, 0.22, 0xb0805a, 0.05, 0.09, 0);
  const arm = new THREE.Group();
  arm.position.set(0.11, 0.46, 0);
  const seg = cyl(arm, 0.035, 0.035, 0.3, 0xd9a066, 0, 0.13, 0);
  seg.rotation.z = -0.3;
  fallback.add(arm);
  A.pipArm = arm;
  parent.add(g);
  return { g, fallback };
}

function buildReginald(parent) {
  const g = new THREE.Group();
  const fallback = new THREE.Group();
  g.add(fallback);
  const bone = 0xded6c2;
  cyl(fallback, 0.05, 0.05, 0.36, bone, 0, 0.3, 0);
  box(fallback, 0.24, 0.035, 0.09, bone, 0, 0.38, 0);
  box(fallback, 0.2, 0.035, 0.09, bone, 0, 0.3, 0);
  sph(fallback, 0.13, bone, 0, 0.58, 0);
  cone(fallback, 0.09, 0.24, 0xc74a76, 0, 0.78, 0);
  sph(fallback, 0.04, 0xe8d75a, 0, 0.91, 0);
  cyl(fallback, 0.035, 0.035, 0.26, bone, -0.07, 0.08, 0);
  cyl(fallback, 0.035, 0.035, 0.26, bone, 0.07, 0.08, 0);
  parent.add(g);
  return { g, fallback };
}

function buildGnoll(parent) {
  const g = new THREE.Group();
  const fallback = new THREE.Group();
  g.add(fallback);
  const body = add(fallback, new THREE.SphereGeometry(1, 8, 7), mat(0x6b4d33), 0, 0.72, 0);
  body.scale.set(0.58, 0.76, 0.5);
  add(fallback, new THREE.TorusGeometry(0.5, 0.05, 5, 10), mat(0x3c2b1c), 0, 0.55, 0).rotation.x = Math.PI / 2;
  sph(fallback, 0.35, 0x7a5a3c, 0, 1.55, 0);
  cone(fallback, 0.09, 0.3, 0x7a5a3c, -0.28, 1.85, 0).rotation.z = 0.5;
  cone(fallback, 0.09, 0.3, 0x7a5a3c, 0.28, 1.85, 0).rotation.z = -0.5;
  const eye = new THREE.MeshLambertMaterial({ color: 0xf4e04d, emissive: 0xf4e04d, emissiveIntensity: 0.9 });
  add(fallback, new THREE.SphereGeometry(0.055, 6, 5), eye, -0.12, 1.6, 0.3);
  add(fallback, new THREE.SphereGeometry(0.055, 6, 5), eye, 0.12, 1.6, 0.3);
  cone(fallback, 0.03, 0.09, 0xded6c2, -0.09, 1.42, 0.31).rotation.x = Math.PI;
  cone(fallback, 0.03, 0.09, 0xded6c2, 0, 1.42, 0.33).rotation.x = Math.PI;
  cone(fallback, 0.03, 0.09, 0xded6c2, 0.09, 1.42, 0.31).rotation.x = Math.PI;
  const club = cyl(fallback, 0.08, 0.14, 0.9, 0x3c2b1c, 0.72, 0.16, 0.14);
  club.rotation.z = 1.35;
  A.gnollBody = body;
  parent.add(g);
  return { g, fallback };
}

function buildGhost(parent) {
  const g = new THREE.Group();
  const fallback = new THREE.Group();
  g.add(fallback);
  const m = new THREE.MeshLambertMaterial({
    color: 0xbcd4d8, emissive: 0x2e4a50, transparent: true, opacity: 0.45,
    depthWrite: false, flatShading: true,
  });
  add(fallback, new THREE.ConeGeometry(0.26, 0.72, 8), m, 0, 0.46, 0);
  add(fallback, new THREE.SphereGeometry(0.16, 7, 6), m, 0, 0.92, 0);
  shackle(fallback, 0.08, 0.1, 0.05);
  for (let i = 1; i <= 4; i++) cyl(fallback, 0.018, 0.018, 0.09, 0x8a8074, 0.14 + i * 0.1, 0.08 - i * 0.015, 0.1).rotation.z = 1.3;
  A.ghosts.push({ g, phase: A.ghosts.length * 2.1 });
  parent.add(g);
  return { g, fallback };
}

// ── level 1 — the cell block ────────────────────────────────────────────────

function buildCell(parent, x0, x1, lockKind) {
  const g = new THREE.Group();
  const X0 = sx(x0), X1 = sx(x1), Z0 = sz(26), Z1 = sz(142);
  const w = X1 - X0;
  add(g, new THREE.BoxGeometry(w, 0.04, Z1 - Z0), mat(0x1b1512), X0 + w / 2, 0.03, (Z0 + Z1) / 2);
  box(g, 0.12, 1.7, Z1 - Z0, 0x4d3d31, X0 + 0.06, 0.85, (Z0 + Z1) / 2);
  box(g, 0.12, 1.7, Z1 - Z0, 0x4d3d31, X1 - 0.06, 0.85, (Z0 + Z1) / 2);
  const door = new THREE.Group();
  door.position.set(X0, 0, Z1);
  for (let i = 0; i <= 7; i++) cyl(door, 0.035, 0.035, 1.7, 0x8a8074, (w / 7) * i, 0.85, 0);
  box(door, w, 0.07, 0.07, 0x8a8074, w / 2, 1.66, 0);
  box(door, w, 0.07, 0.07, 0x8a8074, w / 2, 0.06, 0);
  const lock = new THREE.Group();
  lock.position.set(w / 2, 0.55, 0.06);
  lock.scale.setScalar(1.4);
  if (lockKind === 'iron') {
    const ironM = new THREE.MeshLambertMaterial({ color: 0x6a7280, emissive: 0x39414d, emissiveIntensity: 0.9, flatShading: true });
    add(lock, new THREE.BoxGeometry(0.42, 0.46, 0.14), ironM);
    add(lock, new THREE.TorusGeometry(0.12, 0.04, 5, 8), mat(0x2f333a), 0, 0.29, 0);
  } else {
    const brassM = new THREE.MeshLambertMaterial({ color: 0xe0b13e, emissive: 0x8a6a1c, emissiveIntensity: 0.9, flatShading: true });
    add(lock, new THREE.CylinderGeometry(0.24, 0.24, 0.14, 12), brassM, 0, -0.02, 0).rotation.x = Math.PI / 2;
    add(lock, new THREE.TorusGeometry(0.11, 0.04, 5, 8), mat(0x8a6a1c), 0, 0.26, 0);
  }
  door.add(lock);
  g.add(door);
  parent.add(g);
  return { g, door };
}

function buildLevel1() {
  const g = new THREE.Group();
  const tiles = stoneTex('#332822', '#241b14', 4, 4);
  const brick = stoneTex('#292019', '#1c1510', 6, 3);
  add(g, new THREE.BoxGeometry(16.4, 0.3, 9.4), texturedMat(0xffffff, tiles, 8, 4.5), 0, -0.15, 0);
  add(g, new THREE.BoxGeometry(16.8, 2.6, 0.35), texturedMat(0xffffff, brick, 9, 1.5), 0, 1.3, -4.62);
  add(g, new THREE.BoxGeometry(0.35, 2.2, 9.6), texturedMat(0xffffff, brick, 5, 1.2), -8.35, 1.1, 0);
  add(g, new THREE.BoxGeometry(0.35, 2.2, 9.6), texturedMat(0xffffff, brick, 5, 1.2), 8.35, 1.1, 0);
  add(g, new THREE.BoxGeometry(7.5, 0.85, 0.35), texturedMat(0xffffff, brick, 4, 0.6), -4.55, 0.42, 4.6);
  add(g, new THREE.BoxGeometry(7.3, 0.85, 0.35), texturedMat(0xffffff, brick, 4, 0.6), 4.65, 0.42, 4.6);

  torch(g, 0, 1.9, -4.35);
  torch(g, -8.08, 1.7, 1.6);
  torch(g, 8.08, 1.7, 1.6);
  torch(g, -2.2, 1.1, 4.4);

  // west wall strip — the visibly clear safe walkway (a route, not an examine target)
  add(g, new THREE.BoxGeometry(0.92, 0.03, 6.2),
    new THREE.MeshLambertMaterial({ color: 0x3d4a3a, transparent: true, opacity: 0.7 }), sx(39), 0.02, 0);
  // north end of the strip: the middle of it is where the hero stands on it
  label('west wall — clear', 1, g, sx(39), 0.08, sz(150));

  // the gnoll's reach — shaded circle, boots inside
  const reachFill = add(g, new THREE.CircleGeometry(2.12, 28),
    new THREE.MeshBasicMaterial({ color: 0xb03a2e, transparent: true, opacity: 0.14, depthWrite: false }),
    sx(410), 0.025, sz(268));
  reachFill.rotation.x = -Math.PI / 2;
  const reachRing = add(g, new THREE.RingGeometry(2.05, 2.12, 28),
    new THREE.MeshBasicMaterial({ color: 0xb03a2e, transparent: true, opacity: 0.55, depthWrite: false }),
    sx(410), 0.03, sz(268));
  reachRing.rotation.x = -Math.PI / 2;
  box(g, 0.13, 0.09, 0.24, 0x57493a, sx(340), 0.05, sz(315));
  box(g, 0.13, 0.09, 0.24, 0x57493a, sx(354), 0.05, sz(317));
  // On the circle's south-east arc, not under it: the old spot sat on the
  // hero's spawn, so every life started with the label across his chest.
  label("the gnoll's reach", 1, g, sx(505), 0.05, sz(318));
  E.reach = { fill: reachFill.material, ring: reachRing.material };

  // cells
  E['left-cell'] = buildCell(g, 80, 280, 'iron');
  E['right-cell'] = buildCell(g, 520, 720, 'brass');
  const lcL = label('left cell — iron lock', 1, g, sx(180), 2.15, sz(150), true);
  const rcL = label('right cell — brass lock', 1, g, sx(620), 2.15, sz(150), true);
  pickable(E['left-cell'].g, 'left cell', 1, lcL);
  pickable(E['right-cell'].g, 'right cell', 1, rcL);

  // occupants
  const { g: pip, fallback: pipFallback } = buildPip(g);
  pip.position.set(sx(168), 0, sz(80));
  E.pip = { g: pip, fallback: pipFallback };
  pickable(pip, 'pip', 1, label('Pip (waving)', 1, pip, 0, 1.05, 0, true));
  const { g: reg, fallback: regFallback } = buildReginald(g);
  reg.position.set(sx(612), 0, sz(84));
  E.skeleton = { g: reg, fallback: regFallback, freedAt: null };
  pickable(reg, 'skeleton', 1, label('Sir Reginald (party hat)', 1, reg, 0, 1.15, 0, true));

  // the scroll, on the floor outside the bars, where he could still reach
  const scroll = new THREE.Group();
  scroll.position.set(sx(600), 0, sz(170));
  const parch = new THREE.MeshLambertMaterial({ color: 0xd9c99a, emissive: 0x4a4232, emissiveIntensity: 0.5, flatShading: true });
  const roll = add(scroll, new THREE.CylinderGeometry(0.06, 0.06, 0.36, 7), parch, 0, 0.06, 0);
  roll.rotation.z = Math.PI / 2;
  add(scroll, new THREE.CylinderGeometry(0.045, 0.045, 0.12, 7), parch, 0.21, 0.05, 0.04).rotation.z = Math.PI / 2;
  hitProxy(scroll, 0.35, 0, 0.08, 0);
  g.add(scroll);
  E.scroll = { g: scroll };
  pickable(scroll, 'scroll', 1, label('scroll', 1, scroll, 0, 0.32, 0));

  // the gnoll, iron key beside its belt
  const { g: gnoll, fallback: gnollFallback } = buildGnoll(g);
  gnoll.position.set(sx(410), 0, sz(268));
  const gnollLabel = label('the gnoll', 1, gnoll, 0, 2.25, 0, true);
  E.gnoll = {
    g: gnoll, fallback: gnollFallback,
    label: gnollLabel,
    materials: privatizeMaterials(gnoll),
    aliveVisual: true,
    deathStartedAt: null,
    landed: false,
  };
  pickable(gnoll, 'gnoll', 1, gnollLabel);
  const ironKey = keyMesh(0x9aa3b2, 'square');
  ironKey.position.set(sx(444), 0.55, sz(288));
  g.add(ironKey);
  E['iron-key'] = {
    g: ironKey,
    idle: floatingKey(ironKey, 0.55, 1),
    belt: { pos: [sx(444), 0.55, sz(288)], rot: [0, 0, 0] },
    floor: { pos: [sx(438), 0.075, sz(286)], rot: [Math.PI / 2, 0, 0.38] },
  };
  pickable(ironKey, 'iron key', 1, label('iron key', 1, ironKey, 0, 0.45, 0, true));

  // sword on its rack
  box(g, 0.1, 0.42, 0.1, 0x3c2b1c, sx(100), 0.21, sz(405));
  box(g, 0.1, 0.42, 0.1, 0x3c2b1c, sx(162), 0.21, sz(405));
  box(g, 1.5, 0.07, 0.34, 0x57493a, sx(131), 0.45, sz(405));
  const sword = new THREE.Group();
  sword.position.set(sx(131), 0.55, sz(405));
  sword.rotation.y = -0.25;
  box(sword, 0.8, 0.05, 0.12, 0xc8cdd4, -0.1, 0, 0);
  box(sword, 0.05, 0.06, 0.3, 0x8a6a1c, 0.32, 0, 0);
  box(sword, 0.2, 0.05, 0.09, 0x8a6a1c, 0.44, 0, 0);
  hitProxy(sword, 0.55, 0.1, 0, 0);
  g.add(sword);
  E.sword = { g: sword };
  pickable(sword, 'sword', 1, label('sword', 1, sword, 0, 0.5, 0, true));

  // Brass key against bare stone. The old low, dark hook merged with its round
  // bow at 640×360 and read as a stray black blob, so the hook is omitted.
  const brassKey = keyMesh(0xe0b13e, 'round');
  brassKey.position.set(sx(636), 0.95, 4.1);
  g.add(brassKey);
  E['brass-key'] = { g: brassKey, idle: floatingKey(brassKey, 0.95, 3) };
  pickable(brassKey, 'brass key', 1, label('brass key', 1, brassKey, 0, 0.42, 0, true));

  // entrance door, south
  const doorG = new THREE.Group();
  doorG.position.set(sx(360), 0, 4.55);
  box(doorG, 0.14, 1.75, 0.2, 0x3c2b1c, -0.05, 0.87, 0);
  const leaf = new THREE.Group();
  box(leaf, 1.8, 1.6, 0.12, 0x57493a, 0.9, 0.8, 0);
  doorG.add(leaf);
  box(g, 0.14, 1.75, 0.2, 0x3c2b1c, sx(450) + 0.05, 0.87, 4.55);
  g.add(doorG);
  E['entrance-door'] = { g: doorG, door: leaf };
  pickable(doorG, 'entrance door', 1, label('entrance door', 1, g, sx(405), 0.15, sz(422)));

  scene.add(g);
  return g;
}

// ── level 2 — the vault ─────────────────────────────────────────────────────

function buildLevel2() {
  const g = new THREE.Group();
  const tiles = stoneTex('#2b221b', '#1e1712', 4, 4);
  const brick = stoneTex('#261e17', '#181210', 6, 3);
  const CH0 = sx(530), CH1 = sx(610); // chasm edges
  add(g, new THREE.BoxGeometry(CH0 + 8.2, 0.3, 9.4), texturedMat(0xffffff, tiles, 6, 4.5), (CH0 - 8.2) / 2, -0.15, 0);
  add(g, new THREE.BoxGeometry(8.2 - CH1, 0.3, 9.4), texturedMat(0xffffff, tiles, 2, 4.5), (CH1 + 8.2) / 2, -0.15, 0);
  add(g, new THREE.BoxGeometry(16.8, 2.6, 0.35), texturedMat(0xffffff, brick, 9, 1.5), 0, 1.3, -4.62);
  add(g, new THREE.BoxGeometry(0.35, 2.2, 9.6), texturedMat(0xffffff, brick, 5, 1.2), -8.35, 1.1, 0);
  add(g, new THREE.BoxGeometry(0.35, 2.2, 9.6), texturedMat(0xffffff, brick, 5, 1.2), 8.35, 1.1, 0);
  add(g, new THREE.BoxGeometry(16.8, 0.85, 0.35), texturedMat(0xffffff, brick, 9, 0.6), 0, 0.42, 4.6);

  torch(g, -8.08, 1.7, -1.6);
  torch(g, -1, 1.9, -4.35);
  torch(g, 8.08, 1.7, 2);

  // the chasm — it goes down, then keeps going
  const chasm = new THREE.Group();
  const dark = new THREE.MeshLambertMaterial({ color: 0x0b0806 });
  const wWall = add(chasm, new THREE.PlaneGeometry(9.4, 4.4), dark, CH0, -2.2, 0);
  wWall.rotation.y = Math.PI / 2;
  const eWall = add(chasm, new THREE.PlaneGeometry(9.4, 4.4), dark, CH1, -2.2, 0);
  eWall.rotation.y = -Math.PI / 2;
  add(chasm, new THREE.BoxGeometry(CH1 - CH0, 0.05, 9.4), dark, (CH0 + CH1) / 2, -4.3, 0);
  g.add(chasm);
  pickable(chasm, 'chasm', 2, label('the chasm', 2, g, (CH0 + CH1) / 2, 0.15, 4));

  // frayed rope bridge — gaps, missing slats, dangling strands
  const bridge = new THREE.Group();
  const rope = new THREE.MeshLambertMaterial({ color: 0x8a7a5c, emissive: 0x2e2718, emissiveIntensity: 0.7 });
  for (const zc of [sz(190), sz(214)]) {
    const curve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(CH0, 0.42, zc), new THREE.Vector3((CH0 + CH1) / 2, 0.08, zc), new THREE.Vector3(CH1, 0.42, zc));
    bridge.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 10, 0.04, 5), rope));
  }
  for (const [t, drop] of [[0.16, 0], [0.42, 0], [0.8, 0]]) {
    const x = CH0 + (CH1 - CH0) * t;
    const y = 0.42 - Math.sin(Math.PI * t) * 0.3 + drop;
    box(bridge, 0.15, 0.04, 0.55, 0x6b5b45, x, y - 0.04, sz(202));
  }
  const dangling = box(bridge, 0.15, 0.04, 0.5, 0x6b5b45, CH0 + (CH1 - CH0) * 0.6, -0.35, sz(210));
  dangling.rotation.x = 1.2;
  cyl(bridge, 0.012, 0.012, 0.5, 0x7a6a4f, CH0 + 0.5, -0.15, sz(206));
  add(bridge, new THREE.BoxGeometry(1.8, 0.6, 1.1), PROXY_MAT, (CH0 + CH1) / 2, 0.2, sz(202));
  g.add(bridge);
  pickable(bridge, 'bridge', 2, label('rope bridge (frayed)', 2, g, (CH0 + CH1) / 2, 0.95, sz(176)));

  // the oak shelf — the crossing, hiding as furniture (no label says plank)
  box(g, 0.14, 0.14, 0.3, 0x4d3d31, sx(70), 1.05, -4.35);
  box(g, 0.14, 0.14, 0.3, 0x4d3d31, sx(154), 1.05, -4.35);
  const plank = new THREE.Group();
  plank.position.set(sx(112), 1.16, -4.3);
  add(plank, new THREE.BoxGeometry(2.08, 0.09, 0.34),
    new THREE.MeshLambertMaterial({ color: 0x8a7048, emissive: 0x4a3a24, emissiveIntensity: 1, flatShading: true }));
  for (const hx of [-0.5, 0, 0.5]) cyl(plank, 0.02, 0.02, 0.14, 0x8a8074, hx, -0.1, 0.08);
  g.add(plank);
  E.plank = { g: plank, home: { pos: [sx(112), 1.16, -4.3], rot: [0, 0, 0] }, placed: { pos: [(CH0 + CH1) / 2, 0.08, sz(252)], rot: [0, 0, 0] } };
  const plankL = label('oak shelf', 2, plank, 0, 0.35, 0, true);
  E.plank.label = plankL;
  pickable(plank, 'shelf', 2, plankL);

  // the shelf key, on the middle hook
  const boardKey = keyMesh(0x9c5a2d, 'round');
  boardKey.position.set(sx(112), 0.92, -4.2);
  boardKey.scale.setScalar(0.85);
  g.add(boardKey);
  E['board-key'] = {
    g: boardKey, idle: floatingKey(boardKey, 0.92, 5),
    hook: { pos: [sx(112), 0.92, -4.2], rot: [0, 0, 0] },
    floor: { pos: [sx(100), 0.07, -3.85], rot: [Math.PI / 2, 0, 0.6] },
  };
  pickable(boardKey, 'rusty key', 2, label('a rusty key', 2, boardKey, 0, 0.38, 0));

  // the chest — it breathes; the animation is load-bearing, do not cut
  const chest = new THREE.Group();
  chest.position.set(sx(150), 0, sz(330));
  box(chest, 1.5, 0.52, 0.85, 0x6b4326, 0, 0.26, 0);
  const teeth = new THREE.MeshLambertMaterial({ color: 0xded6c2, emissive: 0x6a6252, emissiveIntensity: 0.4 });
  for (let i = 0; i < 7; i++) {
    add(chest, new THREE.ConeGeometry(0.045, 0.13, 5), teeth, -0.6 + i * 0.2, 0.56, 0.42);
  }
  const lid = new THREE.Group();
  lid.position.set(0, 0.52, -0.42);
  box(lid, 1.5, 0.3, 0.85, 0x7d5230, 0, 0.15, 0.42);
  chest.add(lid);
  A.chestLid = lid;
  g.add(chest);
  E.chest = { g: chest };
  pickable(chest, 'chest', 2, label('the chest', 2, chest, 0, 1.25, 0, true));

  // pedestal, dust ring, golden key, spotlight — the glamor is the warning
  const pedG = new THREE.Group();
  box(pedG, 0.5, 0.85, 0.5, 0x57493a, sx(318), 0.42, sz(210));
  box(pedG, 0.64, 0.07, 0.64, 0x4d3d31, sx(318), 0.88, sz(210));
  add(pedG, new THREE.TorusGeometry(0.2, 0.014, 4, 16), mat(0xa4937c), sx(318), 0.93, sz(210)).rotation.x = Math.PI / 2;
  const ell = add(pedG, new THREE.CircleGeometry(1, 26),
    new THREE.MeshBasicMaterial({ color: 0xb03a2e, transparent: true, opacity: 0.17, depthWrite: false }), sx(290), 0.025, sz(221));
  ell.rotation.x = -Math.PI / 2;
  ell.scale.set(1.6, 0.4, 1);
  const ellRing = add(pedG, new THREE.RingGeometry(0.96, 1, 26),
    new THREE.MeshBasicMaterial({ color: 0xb03a2e, transparent: true, opacity: 0.55, depthWrite: false }), sx(290), 0.03, sz(221));
  ellRing.rotation.x = -Math.PI / 2;
  ellRing.scale.set(1.6, 0.4, 1);
  g.add(pedG);
  pickable(pedG, 'pedestal', 2, label('pedestal — dust ring, dead hand', 2, g, sx(318), 0.12, sz(248)));

  const spot = new THREE.SpotLight(0xf4e04d, 60, 10, 0.42, 0.55, 1.6);
  spot.position.set(sx(318), 4.3, sz(210));
  const spotTarget = new THREE.Object3D();
  spotTarget.position.set(sx(300), 0.2, sz(215));
  g.add(spotTarget);
  spot.target = spotTarget;
  g.add(spot);
  const beam = add(g, new THREE.ConeGeometry(1.35, 3.4, 12, 1, true),
    new THREE.MeshBasicMaterial({
      color: 0xf4e04d, transparent: true, opacity: 0.06,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    }), sx(318), 2.6, sz(210));
  beam.renderOrder = 2;

  const goldenKey = keyMesh(0xf4c542, 'round');
  goldenKey.position.set(sx(318), 1.2, sz(210));
  g.add(goldenKey);
  E['golden-key'] = { g: goldenKey, idle: floatingKey(goldenKey, 1.2, 7) };
  pickable(goldenKey, 'golden key', 2, label('golden key', 2, goldenKey, 0, 0.42, 0, true));

  // the warden's skeleton, hand out, square key in the dead palm
  const bones = new THREE.Group();
  const boneM = new THREE.MeshLambertMaterial({ color: 0xded6c2, emissive: 0x55503f, emissiveIntensity: 0.6, flatShading: true });
  add(bones, new THREE.SphereGeometry(0.12, 7, 6), boneM, sx(228), 0.1, sz(230));
  add(bones, new THREE.CylinderGeometry(0.03, 0.03, 0.5, 6), boneM, sx(238), 0.06, sz(226)).rotation.set(Math.PI / 2, 0, 1.2);
  add(bones, new THREE.CylinderGeometry(0.03, 0.03, 0.4, 6), boneM, sx(252), 0.06, sz(222)).rotation.set(Math.PI / 2, 0, 1.4);
  add(bones, new THREE.BoxGeometry(0.22, 0.05, 0.16), boneM, sx(224), 0.06, sz(238));
  add(bones, new THREE.BoxGeometry(0.18, 0.05, 0.14), boneM, sx(226), 0.06, sz(246));
  shackle(bones, sx(240), 0.08, sz(224));
  g.add(bones);
  pickable(bones, 'skeleton', 2, null);
  const wardenKey = keyMesh(0x9c5a2d, 'square');
  wardenKey.position.set(sx(262), 0.08, sz(221));
  wardenKey.rotation.set(Math.PI / 2, 0, 0.3);
  g.add(wardenKey);
  const wkL = label('a rusty key (dead hand)', 2, g, sx(262), 0.4, sz(221));
  E['warden-key'] = { g: wardenKey, label: wkL };
  pickable(wardenKey, "warden's key", 2, wkL);

  // the painted EXIT — literally flat against a wall of real depth
  const c = document.createElement('canvas');
  c.width = 96; c.height = 112;
  const x = c.getContext('2d');
  x.fillStyle = '#5a4632';
  x.beginPath();
  x.moveTo(4, 110); x.lineTo(4, 34); x.quadraticCurveTo(48, -6, 92, 34); x.lineTo(92, 110);
  x.closePath(); x.fill();
  x.strokeStyle = '#6e563c'; x.lineWidth = 3; x.stroke();
  x.fillStyle = '#d9c27a'; x.font = 'bold 22px Georgia'; x.textAlign = 'center';
  x.fillText('EXIT', 48, 62);
  x.fillStyle = '#8a4a3a'; x.fillRect(70, 88, 22, 22);
  x.strokeStyle = '#5a2f24'; x.lineWidth = 2;
  x.beginPath(); x.moveTo(70, 96); x.lineTo(92, 96); x.moveTo(70, 104); x.lineTo(92, 104); x.stroke();
  const exitTex = new THREE.CanvasTexture(c);
  exitTex.magFilter = exitTex.minFilter = THREE.NearestFilter;
  const exitMat = new THREE.MeshLambertMaterial({
    map: exitTex, transparent: true, opacity: 1,
    emissive: 0xffffff, emissiveMap: exitTex, emissiveIntensity: 0.45,
  });
  const exit = add(g, new THREE.PlaneGeometry(1.7, 1.95), exitMat, sx(210), 1.05, -4.42);
  E['painted-exit'] = { g: exit, mat: exitMat };
  pickable(exit, 'exit', 2, label('EXIT (painted on)', 2, g, sx(210), 0.28, -4.3));

  // Warden Moth, chained; his shackle matches the skeleton's
  const { g: warden, fallback: wardenFallback } = buildGhost(g);
  warden.position.set(sx(268), 0, sz(84));
  E.warden = { g: warden, fallback: wardenFallback };
  pickable(warden, 'warden', 2, label('Warden Moth (deceased, chatty)', 2, warden, 0, 1.5, 0, true));

  // farside: the hatch — it opens downward; worth remembering where you stand
  const hatchG = new THREE.Group();
  hatchG.position.set(sx(692), 0, sz(268));
  box(hatchG, 1.6, 0.09, 1.05, 0x2e241a, 0, 0.02, 0);
  const hatchLid = new THREE.Group();
  hatchLid.position.set(0, 0.08, -0.42);
  box(hatchLid, 1.36, 0.08, 0.8, 0x4a3b2c, 0, 0, 0.42);
  box(hatchLid, 1.36, 0.02, 0.05, 0x2e241a, 0, 0.045, 0.2);
  box(hatchLid, 1.36, 0.02, 0.05, 0x2e241a, 0, 0.045, 0.45);
  box(hatchLid, 1.36, 0.02, 0.05, 0x2e241a, 0, 0.045, 0.7);
  const lock = new THREE.Group();
  lock.position.set(0, 0.06, 0.72);
  box(lock, 0.3, 0.12, 0.22, 0x9c5a2d);
  box(lock, 0.09, 0.13, 0.09, 0x14100e, 0, 0.005, 0.02);
  add(lock, new THREE.TorusGeometry(0.09, 0.03, 5, 8), mat(0x5a2f1a), 0, 0.1, 0);
  hatchLid.add(lock);
  hatchG.add(hatchLid);
  g.add(hatchG);
  E.hatch = { g: hatchG, lid: hatchLid };
  pickable(hatchG, 'hatch', 2, label('the hatch — square keyhole', 2, hatchG, 0, 0.75, 0, true));

  scene.add(g);
  return g;
}

// ── level 3 — the library ───────────────────────────────────────────────────

// A wall of scroll-ends: rows of pale circles on dark wood, nearest-filtered.
function scrollEndsTex() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = '#2c2013';
  g.fillRect(0, 0, 64, 64);
  let s = 13;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const tones = ['#8a7454', '#9c8560', '#77644a', '#a3906d'];
  for (let row = 0; row < 6; row++) {
    for (let col = 0; col < 8; col++) {
      g.fillStyle = tones[(rnd() * tones.length) | 0];
      g.beginPath();
      g.arc(4 + col * 8 + rnd() * 2, 5 + row * 10.5 + rnd() * 2, 2.6, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = 'rgba(0,0,0,0.35)';
      g.beginPath();
      g.arc(4 + col * 8, 5 + row * 10.5, 1, 0, Math.PI * 2);
      g.fill();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.magFilter = t.minFilter = THREE.NearestFilter;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

function buildLevel3() {
  const g = new THREE.Group();
  const wood = stoneTex('#33261a', '#221812', 8, 1);
  const brick = stoneTex('#241d15', '#171210', 6, 3);
  add(g, new THREE.BoxGeometry(16.4, 0.3, 9.4), texturedMat(0xffffff, wood, 6, 5), 0, -0.15, 0);
  add(g, new THREE.BoxGeometry(16.8, 2.6, 0.35), texturedMat(0xffffff, brick, 9, 1.5), 0, 1.3, -4.62);
  add(g, new THREE.BoxGeometry(0.35, 2.6, 9.6), texturedMat(0xffffff, brick, 5, 1.4), 8.35, 1.3, 0);
  add(g, new THREE.BoxGeometry(16.8, 0.85, 0.35), texturedMat(0xffffff, brick, 9, 0.6), 0, 0.42, 4.6);

  torch(g, -1.5, 1.9, -4.35);
  torch(g, 8.08, 1.7, 1.2);
  torch(g, -3.5, 1.1, 4.4);

  // the great shelf — five hundred ends, five plaques
  const shelfG = new THREE.Group();
  add(shelfG, new THREE.BoxGeometry(0.7, 2.5, 8.9), texturedMat(0xffffff, scrollEndsTex(), 4, 2), -7.85, 1.25, 0);
  g.add(shelfG);
  pickable(shelfG, 'shelf', 3, label('the stacks — five hundred deep', 3, g, -7.2, 2.6, 0));

  // the five plaqued scrolls; each label is its exact path
  const SCROLLS = [
    ['scroll-silence', '@shelf/silence.md', -3.2],
    ['scroll-light', '@shelf/light.md', -1.6],
    ['scroll-unlock', '@shelf/unlock-door.md', 0],
    ['scroll-fire', '@shelf/open-door.md', 0.9],
    ['scroll-hymn', '@shelf/inventory-hymn.md', 2.6],
    ['scroll-readme', '@shelf/readme-first.md', 3.8],
  ];
  for (const [id, path, z] of SCROLLS) {
    const sg = new THREE.Group();
    sg.position.set(-7.35, 1.25, z);
    const m = id === 'scroll-fire'
      ? new THREE.MeshLambertMaterial({ color: 0x8a6a42, emissive: 0x6a2c0c, emissiveIntensity: 0.9, flatShading: true })
      : new THREE.MeshLambertMaterial({ color: 0xb3a274, emissive: 0x3a3222, emissiveIntensity: 0.5, flatShading: true });
    add(sg, new THREE.CylinderGeometry(0.09, 0.09, 0.34, 7), m).rotation.z = Math.PI / 2;
    box(sg, 0.3, 0.1, 0.03, 0x57493a, 0, -0.28, 0.12);
    hitProxy(sg, 0.42, 0.05, 0, 0);
    g.add(sg);
    E[id] = { g: sg };
    const text = id === 'scroll-fire' ? `${path} (singed)` : path;
    pickable(sg, path, 3, label(text, 3, sg, 0.15, 0.4, 0));
  }

  // reading desk, candle, catalog, lectern
  box(g, 1.7, 0.1, 0.95, 0x4a3826, 3.4, 0.72, 0.4);
  box(g, 0.12, 0.7, 0.12, 0x33261a, 2.7, 0.36, 0.15);
  box(g, 0.12, 0.7, 0.12, 0x33261a, 4.1, 0.36, 0.15);
  box(g, 0.12, 0.7, 0.12, 0x33261a, 2.7, 0.36, 0.68);
  box(g, 0.12, 0.7, 0.12, 0x33261a, 4.1, 0.36, 0.68);
  cyl(g, 0.045, 0.055, 0.22, 0xd9c99a, 3.1, 0.88, 0.35);
  const candleFlame = add(g, new THREE.ConeGeometry(0.05, 0.14, 6),
    new THREE.MeshBasicMaterial({ color: 0xe8b03f }), 3.1, 1.05, 0.35);
  const candleLight = new THREE.PointLight(0xd9a144, 5, 5, 2);
  candleLight.position.set(3.1, 1.15, 0.35);
  g.add(candleLight);
  A.flames.push({ flame: candleFlame, light: candleLight, base: 5, phase: 4.2 });

  const cat = new THREE.Group();
  cat.position.set(2.3, 0, 1.7);
  box(cat, 0.85, 1.1, 0.55, 0x4a3826, 0, 0.55, 0);
  box(cat, 0.34, 0.16, 0.3, 0x33261a, -0.18, 0.82, 0.38);
  for (let i = 0; i < 3; i++) box(cat, 0.03, 0.12, 0.2, 0xd9c99a, -0.26 + i * 0.09, 0.86, 0.4);
  g.add(cat);
  pickable(cat, 'catalog', 3, label('card catalog — exact paths, free', 3, cat, 0, 1.5, 0, true));

  // the blank card: the one thing in this room that travels
  const cardG = new THREE.Group();
  cardG.position.set(3.55, 0.78, 0.5);
  const cardTop = box(cardG, 0.3, 0.012, 0.2, 0xe4dcc0, 0, 0, 0);
  cardTop.rotation.y = 0.22;
  box(cardG, 0.02, 0.02, 0.16, 0x5b5348, 0.2, 0.01, -0.02).rotation.z = 0.35;
  hitProxy(cardG, 0.34, 0.06, 0, 0);
  g.add(cardG);
  const cardLabel = label('a blank card — free, and it travels', 3, cardG, 0, 0.32, 0);
  E.card = { g: cardG, label: cardLabel };
  pickable(cardG, 'the blank card', 3, cardLabel);

  const lec = new THREE.Group();
  lec.position.set(2.7, 0, -1.8);
  cyl(lec, 0.09, 0.13, 0.95, 0x33261a, 0, 0.47, 0);
  const top = box(lec, 0.66, 0.06, 0.5, 0x4a3826, 0, 1.0, 0);
  top.rotation.x = -0.45;
  const tome = box(lec, 0.5, 0.05, 0.36, 0xd9c99a, 0, 1.07, 0.03);
  tome.rotation.x = -0.45;
  box(lec, 0.04, 0.05, 0.3, 0x9c5a2d, 0, 1.09, 0.03).rotation.x = -0.45;
  for (let i = 1; i <= 3; i++) cyl(lec, 0.02, 0.02, 0.1, 0x8a8074, 0.3, 1.0 - i * 0.22, 0.1).rotation.z = 1.2;
  hitProxy(lec, 0.5, 0, 1.0, 0);
  g.add(lec);
  // 2.2, not 1.55: at head height it sat across the hero whenever he stood at
  // the iron door, which is the one place in this room he has business.
  pickable(lec, 'lectern', 3, label('/old-vaultish — the reading rider', 3, lec, 0, 2.2, 0, true));

  const { g: wick, fallback: wickFallback } = buildGhost(g);
  wick.position.set(3.6, 0, -0.5);
  E.wick = { g: wick, fallback: wickFallback };
  pickable(wick, 'wick', 3, label('Librarian Wick (deceased, filed)', 3, wick, 0, 1.5, 0, true));

  // the iron door — an ear, no keyhole; daylight waits behind it
  add(g, new THREE.BoxGeometry(1.5, 1.9, 0.05),
    new THREE.MeshBasicMaterial({ color: 0xd9c27a }), 1.2, 0.95, -4.55);
  const doorG = new THREE.Group();
  doorG.position.set(0.35, 0, -4.42);
  box(doorG, 0.16, 2.2, 0.28, 0x2a2e33, -0.03, 1.1, 0);
  box(g, 0.16, 2.2, 0.28, 0x2a2e33, 2.1, 1.1, -4.42);
  const leaf = new THREE.Group();
  box(leaf, 1.7, 2.05, 0.16, 0x3f4450, 0.85, 1.02, 0);
  box(leaf, 1.7, 0.14, 0.2, 0x262b33, 0.85, 1.55, 0);
  box(leaf, 1.7, 0.14, 0.2, 0x262b33, 0.85, 0.5, 0);
  const earM = new THREE.MeshLambertMaterial({ color: 0xa4763a, emissive: 0x5a3c16, emissiveIntensity: 0.7, flatShading: true });
  add(leaf, new THREE.TorusGeometry(0.11, 0.045, 6, 10), earM, 0.85, 1.15, 0.1).rotation.y = 0.4;
  add(leaf, new THREE.SphereGeometry(0.05, 6, 5), earM, 0.85, 1.12, 0.12);
  doorG.add(leaf);
  g.add(doorG);
  E['exit-door'] = { g: doorG, door: leaf };
  pickable(doorG, 'door', 3, label('the iron door — an ear, no keyhole', 3, g, 1.2, 2.35, -4.35, true));

  // set dressing: patient piles of books
  for (const [bx, bz, n] of [[-5.5, 3.6, 3], [6.5, -3.4, 2], [0.5, 3.9, 2], [-4.8, -3.9, 3]]) {
    for (let i = 0; i < n; i++) {
      box(g, 0.5 - i * 0.06, 0.09, 0.34, [0x5a3c2a, 0x3c4a3a, 0x4a3826][i % 3], bx, 0.05 + i * 0.09, bz)
        .rotation.y = i * 0.4;
    }
  }

  // a cool shaft of daylight from the hatch the hero fell through
  const beam = add(g, new THREE.ConeGeometry(1.2, 4.2, 10, 1, true),
    new THREE.MeshBasicMaterial({
      color: 0x8fa8bf, transparent: true, opacity: 0.045,
      blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide,
    }), -2.8, 2.1, 1.4);
  beam.renderOrder = 2;

  scene.add(g);
  return g;
}

// ── level 4 — the Gallery of Precedents ────────────────────────────────────

function buildLevel4() {
  const g = new THREE.Group();
  const marble = stoneTex('#46382f', '#2b211d', 5, 5);
  const plaster = stoneTex('#3a2d29', '#281e1b', 7, 4);
  add(g, new THREE.BoxGeometry(16.4, 0.3, 9.4), texturedMat(0xffffff, marble, 8, 5), 0, -0.15, 0);
  add(g, new THREE.BoxGeometry(16.8, 3.1, 0.35), texturedMat(0xffffff, plaster, 9, 2), 0, 1.55, -4.62);
  add(g, new THREE.BoxGeometry(0.35, 2.8, 9.6), texturedMat(0xffffff, plaster, 5, 1.7), -8.35, 1.4, 0);
  add(g, new THREE.BoxGeometry(0.35, 2.8, 9.6), texturedMat(0xffffff, plaster, 5, 1.7), 8.35, 1.4, 0);
  add(g, new THREE.BoxGeometry(16.8, 0.75, 0.35), texturedMat(0xffffff, plaster, 9, 0.6), 0, 0.37, 4.6);

  // A clear ceremonial axis from the Stacks stair to the verdict doors.
  add(g, new THREE.BoxGeometry(2.15, 0.025, 7.8),
    new THREE.MeshLambertMaterial({ color: 0x6d2430, emissive: 0x2b0d12, emissiveIntensity: 0.5 }), 0, 0.02, 0.1);
  box(g, 2.3, 0.14, 0.95, 0x241b19, 0, 0.05, 4.15);
  box(g, 1.8, 0.12, 0.62, 0x15100f, 0, 0.08, 3.85);
  label('stairs from the library', 4, g, 0, 0.2, 4.05);

  torch(g, -7.95, 1.8, -2.5);
  torch(g, 7.95, 1.8, -2.5);
  torch(g, -7.95, 1.65, 2.6);

  // Verdict Frame. Props stay 3D by decision (DESIGN.md 12.4), so this geometry
  // hangs off the root directly; only characters carry a swappable fallback.
  const frameG = new THREE.Group();
  frameG.position.set(0, 0, -4.36);
  add(frameG, new THREE.PlaneGeometry(3.1, 2.25),
    new THREE.MeshBasicMaterial({ color: 0xe9dca8 }), 0, 1.25, -0.12);
  const leftDoor = new THREE.Group();
  leftDoor.position.set(-1.55, 0.08, 0);
  box(leftDoor, 1.5, 2.18, 0.14, 0x403834, 0.75, 1.09, 0);
  box(leftDoor, 1.34, 0.09, 0.18, 0x6e5942, 0.75, 1.55, 0.03);
  box(leftDoor, 1.34, 0.09, 0.18, 0x6e5942, 0.75, 0.55, 0.03);
  frameG.add(leftDoor);
  const rightDoor = new THREE.Group();
  rightDoor.position.set(1.55, 0.08, 0);
  box(rightDoor, 1.5, 2.18, 0.14, 0x403834, -0.75, 1.09, 0);
  box(rightDoor, 1.34, 0.09, 0.18, 0x6e5942, -0.75, 1.55, 0.03);
  box(rightDoor, 1.34, 0.09, 0.18, 0x6e5942, -0.75, 0.55, 0.03);
  frameG.add(rightDoor);
  const gilt = new THREE.MeshLambertMaterial({
    color: 0xd3a743, emissive: 0x6b4a14, emissiveIntensity: 0.75, flatShading: true,
  });
  add(frameG, new THREE.BoxGeometry(0.16, 2.65, 0.24), gilt, -1.72, 1.32, 0.08);
  add(frameG, new THREE.BoxGeometry(0.16, 2.65, 0.24), gilt, 1.72, 1.32, 0.08);
  add(frameG, new THREE.BoxGeometry(3.6, 0.16, 0.24), gilt, 0, 2.62, 0.08);
  add(frameG, new THREE.BoxGeometry(3.6, 0.16, 0.24), gilt, 0, 0.03, 0.08);
  // Two precedent clips and one differently-shaped commission clip: arity in geometry.
  for (const x of [-0.92, 0.92]) {
    add(frameG, new THREE.BoxGeometry(0.34, 0.16, 0.14), gilt, x, 2.35, 0.25);
    add(frameG, new THREE.TorusGeometry(0.12, 0.035, 5, 8), gilt, x, 2.17, 0.24);
  }
  add(frameG, new THREE.BoxGeometry(0.52, 0.19, 0.14), gilt, 0, 2.35, 0.25);
  const answerMat = new THREE.MeshLambertMaterial({
    color: 0x6a5b4c, emissive: 0x1b1712, emissiveIntensity: 0.5,
    transparent: true, opacity: 0.92, flatShading: true,
  });
  const answer = add(frameG, new THREE.BoxGeometry(2.25, 0.72, 0.1), answerMat, 0, 1.25, 0.19);
  answer.visible = false;
  hitProxy(frameG, 1.7, 0, 1.3, 0);
  g.add(frameG);
  const frameLabel = label("THE FRAME · JOB 0/1 · EXAMPLES 0/2 · THEN NAME THE FIELDS", 4, frameG, 0, 2.92, 0, true);
  wrapGalleryLabel(frameLabel, 'clamp(214px, 34%, 286px)', '286px');
  const verdictLabel = label('', 4, frameG, 0, 1.25, 0.32, true);
  verdictLabel.suppress = true;
  E['verdict-frame'] = {
    g: frameG, leftDoor, rightDoor, answer, answerMat,
    label: frameLabel, verdictLabel,
  };
  pickable(frameG, 'verdict frame', 4, frameLabel);

  // Loose latch, demonstrator arm, pulley rope and counterweight are one visible
  // causal chain. The answer opens the doors; touching this chain kills.
  const latchG = new THREE.Group();
  const latch = new THREE.Group();
  latch.position.set(2.35, 0.8, -4.12);
  box(latch, 0.46, 0.6, 0.18, 0x514338, 0, 0, 0);
  const lever = new THREE.Group();
  lever.position.set(0, 0.08, 0.14);
  cyl(lever, 0.055, 0.055, 0.58, 0xd3a743, 0, -0.22, 0).rotation.z = 0.42;
  sph(lever, 0.11, 0xd3a743, 0.12, -0.47, 0, 6);
  latch.add(lever);
  latchG.add(latch);
  const arm = new THREE.Group();
  arm.position.set(1.68, 0.15, -4.05);
  cyl(arm, 0.07, 0.08, 0.78, 0xb58b3b, 0, 0.38, 0).rotation.z = -0.55;
  sph(arm, 0.11, 0xb58b3b, 0.22, 0.72, 0, 6);
  latchG.add(arm);
  const counterweight = new THREE.Group();
  counterweight.position.set(3.35, 1.62, -4.12);
  box(counterweight, 0.48, 0.7, 0.4, 0x7b7168, 0, 0, 0);
  latchG.add(counterweight);
  const pulleyRope = new THREE.QuadraticBezierCurve3(
    new THREE.Vector3(2.48, 1.0, -4.08),
    new THREE.Vector3(3.0, 2.45, -4.08),
    new THREE.Vector3(3.35, 1.98, -4.08));
  latchG.add(new THREE.Mesh(new THREE.TubeGeometry(pulleyRope, 12, 0.035, 5),
    new THREE.MeshLambertMaterial({ color: 0xd6c6a0, emissive: 0x554b35, emissiveIntensity: 0.8 })));
  hitProxy(latchG, 0.5, 2.35, 0.8, -4.12);
  g.add(latchG);
  const latchLabel = label('EXIT LATCH · WEIGHT LOOSE · DO NOT PULL', 4, g, 2.9, 2.55, -4.08, true);
  wrapGalleryLabel(latchLabel, 'clamp(150px, 22%, 190px)', '190px');
  E['exit-latch'] = {
    g: latchG, lever, arm, counterweight, label: latchLabel,
    weightHome: { pos: [3.35, 1.62, -4.12], rot: [0, 0, 0] },
    weightFallen: { pos: [3.35, -1.35, -4.12], rot: [0.4, 0, 0.3] },
  };
  pickable(latchG, 'exit latch', 4, latchLabel);

  // Red emergency cord runs visibly from its handle to the chandelier release.
  const cordG = new THREE.Group();
  const cordMat = new THREE.MeshLambertMaterial({
    color: 0xb5363f, emissive: 0x6d1219, emissiveIntensity: 0.9, flatShading: true,
  });
  const cordCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(7.62, 0.62, 2.2),
    new THREE.Vector3(7.62, 2.3, 2.2),
    new THREE.Vector3(6.0, 2.55, 1.9),
    new THREE.Vector3(4.55, 2.45, 1.45),
  ]);
  cordG.add(new THREE.Mesh(new THREE.TubeGeometry(cordCurve, 18, 0.045, 5), cordMat));
  const cordHandle = new THREE.Group();
  cordHandle.position.set(7.62, 0.62, 2.2);
  add(cordHandle, new THREE.TorusGeometry(0.16, 0.045, 6, 10), cordMat);
  cordG.add(cordHandle);
  const chandelier = new THREE.Group();
  chandelier.position.set(4.55, 2.35, 1.45);
  cyl(chandelier, 0.035, 0.035, 0.42, 0xd3a743, 0, 0.18, 0);
  add(chandelier, new THREE.TorusGeometry(0.62, 0.07, 6, 12), gilt, 0, -0.08, 0).rotation.x = Math.PI / 2;
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI / 2;
    const x = Math.cos(a) * 0.52, z = Math.sin(a) * 0.52;
    cyl(chandelier, 0.035, 0.04, 0.28, 0xd9c99a, x, -0.18, z);
    add(chandelier, new THREE.ConeGeometry(0.045, 0.12, 5),
      new THREE.MeshBasicMaterial({ color: 0xe8b03f }), x, 0.01, z);
  }
  const galleryLight = new THREE.PointLight(0xe2a65a, 13, 8, 2);
  galleryLight.position.set(0, -0.15, 0);
  chandelier.add(galleryLight);
  cordG.add(chandelier);
  hitProxy(cordG, 0.6, 7.62, 0.75, 2.2);
  g.add(cordG);
  const cordLabel = label('RED CORD → DROPS THE CHANDELIER · EMERGENCY ONLY · DO NOT PULL',
    4, g, 6.1, 1.18, 2.15, true);
  wrapGalleryLabel(cordLabel, 'clamp(166px, 23%, 210px)', '210px');
  E['red-cord'] = {
    g: cordG, handle: cordHandle, chandelier, galleryLight, cordMat, label: cordLabel,
    chandelierHome: { pos: [4.55, 2.35, 1.45], rot: [0, 0, 0] },
    chandelierFallen: { pos: [4.55, 0.18, 1.45], rot: [0.5, 0.2, 0.85] },
  };
  pickable(cordG, 'red cord', 4, cordLabel);

  // Each record root is self-contained: geometry, review stamp, label and click
  // proxy in one group, so a card can move without any of them coming loose.
  function precedentCard(id, path, x, y, z, ribbonColor, provenance, strong = false) {
    const card = new THREE.Group();
    card.position.set(x, y, z);
    const paper = new THREE.MeshLambertMaterial({
      color: 0xd9c99a, emissive: strong ? 0x55462c : 0x322a20,
      emissiveIntensity: strong ? 0.8 : 0.4, flatShading: true,
    });
    box(card, 1.68, 1.02, 0.1, 0x4a382c, 0, 0, 0);
    add(card, new THREE.PlaneGeometry(1.48, 0.82), paper, 0, 0, 0.06);
    box(card, 1.55, 0.11, 0.05, ribbonColor, 0, 0.32, 0.13);
    // Consistent request/answer brackets are the shared structural cue.
    for (const bx of [-0.54, 0.54]) {
      box(card, 0.23, 0.07, 0.035, 0x7b6952, bx, 0.05, 0.13);
      box(card, 0.23, 0.07, 0.035, 0x7b6952, bx, -0.12, 0.13);
    }
    const stamp = new THREE.Group();
    stamp.position.set(0.5, -0.25, 0.15);
    const stampMat = new THREE.MeshBasicMaterial({
      color: 0x7da87b, transparent: true, opacity: 0.92, depthWrite: false,
    });
    add(stamp, new THREE.TorusGeometry(0.18, 0.035, 5, 10), stampMat);
    const slash = add(stamp, new THREE.BoxGeometry(0.24, 0.045, 0.03), stampMat, 0.02, 0, 0);
    slash.rotation.z = -0.68;
    stamp.visible = false;
    card.add(stamp);
    hitProxy(card, 0.9);
    g.add(card);
    // Give paired records separate horizontal lanes. Cabinet rows also get
    // deliberately different vertical lanes so their wrapped exact paths do
    // not collapse into a single east-wall paragraph at narrow widths.
    const labelLayout = {
      'precedent-crown': [-1.4, 0.55],
      'precedent-fresco': [1.4, 0.55],
      'precedent-counterfeit': [-1.75, 0.82],
      'precedent-night-watch': [0.85, 0.82],
      'precedent-ode': [-1.75, 0.12],
      'precedent-visitor-note': [0.85, 0.12],
    }[id];
    const labelText = `${path}\n${provenance}`;
    const cardLabel = label(labelText, 4, card,
      labelLayout[0], labelLayout[1], 0, strong);
    const disputed = id !== 'precedent-crown' && id !== 'precedent-fresco';
    wrapGalleryLabel(cardLabel,
      disputed ? 'clamp(148px, 22%, 190px)' : 'clamp(132px, 20%, 176px)',
      disputed ? '190px' : '176px', true);
    E[id] = {
      g: card, stamp, stampMat, label: cardLabel, path, labelText,
    };
    pickable(card, path, 4, cardLabel);
  }

  // Approved diptych: distinct, separated, and lit as the gallery's good records.
  box(g, 4.55, 1.72, 0.18, 0x302720, -5.25, 1.25, -4.27);
  box(g, 4.7, 0.09, 0.22, 0xd3a743, -5.25, 2.15, -4.12);
  precedentCard('precedent-crown', '@examples/crown.xml', -6.28, 1.22, -4.1, 0x66845f, 'APPROVED', true);
  precedentCard('precedent-fresco', '@examples/fresco.xml', -4.18, 1.22, -4.1, 0x66845f, 'APPROVED', true);

  // Disputed cabinet: clear glass, visible warnings, nothing learned only by dying.
  const cabinet = new THREE.Group();
  box(cabinet, 4.55, 2.65, 0.16, 0x2b211d, 5.4, 1.32, -1.15);
  box(cabinet, 4.7, 0.1, 0.25, 0x7b403f, 5.4, 2.68, -0.98);
  const glass = add(cabinet, new THREE.PlaneGeometry(4.45, 2.5),
    new THREE.MeshBasicMaterial({
      color: 0x9fb8bb, transparent: true, opacity: 0.09, depthWrite: false,
      side: THREE.DoubleSide,
    }), 5.4, 1.32, -0.96);
  glass.renderOrder = 2;
  g.add(cabinet);
  const cabinetLabel = label('NOT APPROVED · LOOK ALL YOU LIKE', 4, g, 5.4, 3.3, -1.0, true);
  wrapGalleryLabel(cabinetLabel, 'clamp(164px, 24%, 210px)', '210px');
  precedentCard('precedent-counterfeit', '@examples/crown-copy.xml', 4.05, 1.98, -0.9, 0xa34a42, 'DISPUTED');
  precedentCard('precedent-night-watch', '@examples/night-watch.xml', 6.65, 1.98, -0.9, 0xb5363f, 'LEAK');
  precedentCard('precedent-ode', '@examples/ode.xml', 4.05, 0.62, -0.9, 0x6a7280, 'WRONG SUBJECT');
  precedentCard('precedent-visitor-note', '@examples/visitor-note.xml', 6.65, 0.62, -0.9, 0x7b403f, 'DO NOT TRUST');

  function galleryPlaque(id, path, noun, x, z, color, strong = false) {
    const plaque = new THREE.Group();
    plaque.position.set(x, 0, z);
    cyl(plaque, 0.08, 0.12, 0.72, 0x3a2b22, 0, 0.36, 0);
    const top = box(plaque, 1.25, 0.08, 0.72, 0x4a382c, 0, 0.75, 0);
    top.rotation.x = -0.38;
    const face = box(plaque, 1.06, 0.045, 0.55, color, 0, 0.83, 0.02);
    face.rotation.x = -0.38;
    hitProxy(plaque, 0.72, 0, 0.78, 0);
    g.add(plaque);
    const plaqueLabel = label(path, 4, plaque, 0, 1.25, 0, strong);
    wrapGalleryLabel(plaqueLabel, 'clamp(128px, 20%, 176px)', '176px', true);
    E[id] = { g: plaque, label: plaqueLabel, path };
    pickable(plaque, noun, 4, plaqueLabel);
  }

  galleryPlaque('commission', '@jobs/exit-latch.xml', '@jobs/exit-latch.xml', 0, 0.82, 0xd9c99a, true);
  galleryPlaque('house-rule', '@gallery/house-rule.xml', '@gallery/house-rule.xml', -4.7, 2.55, 0xc2a65c, true);
  galleryPlaque('gallery-index', '@gallery/index.card', '@gallery/index.card', -2.65, 3.0, 0xa4937c);

  const { g: vale, fallback: valeFallback } = buildGhost(g);
  vale.position.set(2.15, 0, 2.5);
  // Ruler and stamp make his structural remit visible without implying judgment.
  // They hang off the fallback, like every other character's props: the shipped
  // sprite already holds both, and on the root they paste a second pair over it.
  box(valeFallback, 0.48, 0.045, 0.06, 0xd9c99a, -0.32, 0.63, 0.12).rotation.z = 0.35;
  cyl(valeFallback, 0.06, 0.08, 0.28, 0x8f3d3a, 0.28, 0.55, 0.1);
  hitProxy(vale, 0.55, 0, 0.75, 0);
  E.vale = { g: vale, fallback: valeFallback };
  const valeLabel = label('Curator Vale · certifies brackets, not judgment', 4, vale, -0.45, 1.55, 0, true);
  wrapGalleryLabel(valeLabel, '20%', '142px');
  pickable(vale, 'vale', 4, valeLabel);

  scene.add(g);
  return g;
}

// ── reconcile ───────────────────────────────────────────────────────────────

// One builder per room, by number. A trailing else here used to draw the
// Gallery for any level it did not recognise, so a wrong room looked built.
const BUILDERS = { 1: buildLevel1, 2: buildLevel2, 3: buildLevel3, 4: buildLevel4 };

function ensureLevel(n) {
  if (L[n] || !BUILDERS[n]) return false;
  L[n] = BUILDERS[n]();
  pixelBillboards?.mountTargets(E);
  return true;
}

function visualSnapshot(world) {
  const entities = {};
  for (const [id, en] of Object.entries(world.entities)) {
    // Exactly the four fields the delta effects below read. A field nobody
    // compares invites a second effect for something already handled.
    entities[id] = {
      alive: en.alive,
      open: en.open,
      placed: !!en.placed,
      on: en.on,
    };
  }
  return {
    level: world.level,
    status: world.status,
    zone: world.hero.zone,
    holding: [...world.hero.holding],
    verdict: world.verdict ?? null,
    reviewedPrecedents: Array.isArray(world.reviewedPrecedents)
      ? [...world.reviewedPrecedents] : [],
    entities,
  };
}

// The corpse fade owns whichever presentation is on screen: the procedural
// materials, plus the billboard plane and its floor shadow when reviewed art
// replaced them. Each material leaves with the look it arrived with, so the
// faint shadow disc never brightens on its way out and never writes depth.
const GNOLL_BILLBOARD_PARTS = new Set(['pixel-billboard:gnoll', 'pixel-shadow:gnoll']);

function gnollFadeMaterials() {
  const gnoll = E.gnoll;
  const materials = [...gnoll.materials];
  gnoll.g.traverse((object) => {
    if (GNOLL_BILLBOARD_PARTS.has(object.name) && object.material) {
      materials.push(object.material);
    }
  });
  for (const material of materials) {
    material.userData.corpseBase ??= {
      opacity: material.opacity,
      alphaTest: material.alphaTest,
      depthWrite: material.depthWrite,
    };
  }
  return materials;
}

function restoreGnollMaterials(materials) {
  for (const material of materials) {
    const base = material.userData.corpseBase;
    material.opacity = base.opacity;
    material.alphaTest = base.alphaTest;
    material.depthWrite = base.depthWrite;
  }
}

function resetGnollVisual() {
  const gnoll = E.gnoll;
  if (!gnoll) return;
  gnoll.aliveVisual = true;
  gnoll.deathStartedAt = null;
  gnoll.landed = false;
  gnoll.g.visible = true;
  gnoll.label.suppress = false;
  restoreGnollMaterials(gnollFadeMaterials());
}

function beginGnollFade() {
  const gnoll = E.gnoll;
  if (!gnoll) return;
  gnoll.aliveVisual = false;
  if (gnoll.deathStartedAt === null) {
    gnoll.deathStartedAt = performance.now() / 1000;
    gnoll.landed = false;
  }
}

// The reviewed death clip runs seven frames at nine a second: the gnoll
// staggers, arches, and is on the floor by 0.67s. The corpse then lies still
// long enough to read as a body before it leaves. Nothing sinks — the floor is
// stone, and the old pass slid the figure down through it before its own death
// animation had finished playing.
const CORPSE_LAND = 0.58;
const CORPSE_DISSOLVE_AT = 1.05;
const CORPSE_DISSOLVE_FOR = 0.8;

function updateGnollFade(t) {
  const gnoll = E.gnoll;
  if (!gnoll || gnoll.aliveVisual || gnoll.deathStartedAt === null) return;
  const elapsed = t - gnoll.deathStartedAt;
  // The dissolve is over and the corpse is hidden. Without this exit the rest
  // of the campaign re-walks the gnoll subtree and rewrites its materials every
  // frame, for something nobody can see.
  if (!reducedMotion && elapsed > CORPSE_DISSOLVE_AT + CORPSE_DISSOLVE_FOR + 0.05) return;
  const materials = gnollFadeMaterials();
  if (reducedMotion) {
    // Hold the corpse/death safe frame instead of replacing motion with an
    // instantaneous disappearance. The root, label and hit proxy stay live.
    gnoll.g.visible = true;
    gnoll.label.suppress = false;
    restoreGnollMaterials(materials);
    return;
  }
  if (!gnoll.landed && elapsed >= CORPSE_LAND) {
    // The blade landed at zero. This is the weight of the body hitting stone,
    // which the fall had no beat for at all.
    gnoll.landed = true;
    spawnBurst(objectCenter(gnoll.g, 0.05), [0x6b4d33, 0x8a8074, 0x57493a], {
      count: 9, size: 0.075, speed: 0.62, gravity: 2.1, life: 0.66, seed: 3,
    });
    shakeCamera(0.035, 0.12);
  }
  const p = Math.max(0, Math.min(1, (elapsed - CORPSE_DISSOLVE_AT) / CORPSE_DISSOLVE_FOR));
  const out = p * p * (3 - 2 * p);
  gnoll.label.suppress = p > 0;
  for (const material of materials) {
    const base = material.userData.corpseBase;
    // An alpha-tested sprite cannot cross-fade: once opacity crosses under the
    // cutoff the whole corpse pops out in one frame. The dissolve owns the
    // cutoff while it runs and hands it back on revive.
    material.alphaTest = p > 0 ? 0 : base.alphaTest;
    material.opacity = base.opacity * (1 - out);
    material.depthWrite = base.depthWrite && p < 0.04;
  }
  gnoll.g.visible = out < 0.995;
}

const ITEM_FX = {
  sword: [0xc8cdd4, 0xe6b45a],
  'brass-key': [0xe0b13e, 0xffe59a],
  'iron-key': [0x9aa3b2, 0xe0e5eb],
  'golden-key': [0xf4c542, 0xffef9a],
  'board-key': [0x9c5a2d, 0xd29a60],
  'warden-key': [0x9c5a2d, 0xd9c99a],
};

const PRECEDENT_IDS = [
  'precedent-crown',
  'precedent-fresco',
  'precedent-counterfeit',
  'precedent-night-watch',
  'precedent-ode',
  'precedent-visitor-note',
];

function reviewedPrecedentIds(values) {
  const reviewed = new Set(Array.isArray(values) ? values : []);
  // The authored state stores ids. Accepting exact paths here as a render-only
  // tolerance keeps stamps correct if a future replay serializes referents.
  for (const id of PRECEDENT_IDS) {
    if (E[id]?.path && reviewed.has(E[id].path)) reviewed.add(id);
  }
  return reviewed;
}

function playVisualDelta(before, after) {
  if (!before) return;
  if (before.level !== after.level) {
    heroAttackUntil = 0;
    clearFx();
    pulseScreen('reset');
    spawnRing(objectCenter(hero.g), 0x7da87b, 0.7, 0.42);
    spawnBurst(objectCenter(hero.g, 0.28), [0x8a8074, 0xbcd4d8], {
      count: 5, size: 0.07, speed: 0.8, gravity: 2.6, life: 0.55, seed: after.level,
    });
    return;
  }

  // A fresh retry is a state transition, but not a reverse performance of all
  // the actions from the failed attempt.
  if (before.status !== 'playing' && after.status === 'playing') {
    heroAttackUntil = 0;
    clearFx();
    pulseScreen('reset');
    spawnRing(objectCenter(hero.g), 0x7da87b, 0.65, 0.36);
    return;
  }

  if (before.status === 'playing') {
    if (after.level === 4) {
      const reviewedBefore = reviewedPrecedentIds(before.reviewedPrecedents);
      const reviewedAfter = reviewedPrecedentIds(after.reviewedPrecedents);
      let stamped = 0;
      for (const id of PRECEDENT_IDS) {
        if (!reviewedAfter.has(id) || reviewedBefore.has(id) || !E[id]?.stamp || stamped >= 2) continue;
        const p = objectCenter(E[id].stamp, 0.03);
        spawnBloom(p, 0x7da87b, 0.42);
        spawnBurst(p, [0x7da87b, 0xd9c99a], {
          count: 4, size: 0.045, speed: 0.45, gravity: 1.5, life: 0.42, seed: id.length,
        });
        stamped++;
      }

      if (before.verdict !== after.verdict && after.verdict) {
        if (after.verdict === 'rejected') {
          const p = objectCenter(E['verdict-frame'].answer, 0.04);
          spawnBloom(p, 0xd49a42, 0.6);
          spawnBurst(p, [0xd49a42, 0x6a5b4c], {
            count: 5, size: 0.055, speed: 0.55, gravity: 2, life: 0.48, seed: 14,
          });
        } else if (after.verdict === 'contradiction' || after.verdict === 'improvised') {
          const p = objectCenter(E['exit-latch'].counterweight, 0.08);
          spawnBloom(p, 0xb03a2e, 0.65);
          spawnBurst(p, [0xd3a743, 0x7b7168, 0xb03a2e], {
            count: 8, size: 0.075, speed: 1.15, gravity: 3.4, life: 0.68,
            seed: after.verdict === 'improvised' ? 13 : 14,
          });
          shakeCamera(0.12, 0.18);
        } else if (after.verdict === 'leak') {
          const p = objectCenter(E['red-cord'].chandelier, 0.08);
          spawnBloom(p, 0xb5363f, 0.72);
          spawnBurst(p, [0xb5363f, 0xd3a743, 0xe8b03f], {
            count: 8, size: 0.075, speed: 1.2, gravity: 3.5, life: 0.72, seed: 15,
          });
          shakeCamera(0.13, 0.2);
        } else if (after.verdict === 'accepted' && after.status !== 'won') {
          // Normally the generic win beat owns this transition. This fallback
          // covers an authored delay between hanging the verdict and winning.
          spawnBloom(objectCenter(E['verdict-frame'].answer, 0.05), 0x7da87b, 0.75);
        }
      }
    }

    const heldBefore = new Set(before.holding);
    for (const id of after.holding) {
      if (heldBefore.has(id) || !ITEM_FX[id] || !E[id]?.g) continue;
      spawnBurst(objectCenter(E[id].g, 0.12), ITEM_FX[id], {
        count: 7, size: 0.065, speed: 1.05, gravity: 2.4, life: 0.62, seed: id.length,
        additive: true,
      });
      spawnBloom(objectCenter(hero.g, 0.45), ITEM_FX[id][0], 0.48);
    }

    if (before.entities.gnoll?.alive && after.entities.gnoll?.alive === false) {
      heroAttackUntil = performance.now() / 1000 + (reducedMotion ? 0.12 : 0.62);
      const p = objectCenter(E.gnoll.g, 0.08);
      spawnSlash(p);
      spawnBurst(p, [0x6b4d33, 0xb03a2e, 0xded6c2], {
        count: 12, size: 0.1, speed: 1.7, gravity: 3.8, life: 0.82, seed: 9,
      });
      spawnRing(p, 0xe6b45a, 1.05, 0.5);
      shakeCamera(0.09, 0.16);
    }

    for (const [id, en] of Object.entries(after.entities)) {
      if (!en.open || before.entities[id]?.open !== false || after.status === 'won') continue;
      const root = E[id]?.door ?? E[id]?.g;
      if (!root) continue;
      const p = objectCenter(root, 0.15);
      spawnBloom(p, 0xe6b45a, 0.7);
      spawnBurst(p, [0xa4937c, 0xe6b45a], {
        count: 6, size: 0.07, speed: 0.85, gravity: 2.8, life: 0.6, seed: id.length,
      });
    }

    if (!before.entities.plank?.placed && after.entities.plank?.placed && E.plank?.g) {
      const p = objectCenter(E.plank.g);
      spawnRing(p, 0x8a7048, 0.9, 0.45);
      spawnBurst(p, [0x8a7048, 0xa4937c], {
        count: 7, size: 0.075, speed: 0.75, gravity: 2.8, life: 0.58, seed: 4,
      });
    }

    if (before.entities['board-key']?.on && after.entities['board-key']?.on == null && E['board-key']?.g) {
      spawnBurst(objectCenter(E['board-key'].g), [0x9c5a2d, 0x8a8074], {
        count: 4, size: 0.055, speed: 0.5, gravity: 2.6, life: 0.45, seed: 6,
      });
    }

    if (before.zone !== after.zone && after.status === 'playing') {
      spawnBurst(objectCenter(hero.g), [0x57493a, 0x8a8074], {
        count: 4, size: 0.06, speed: 0.45, gravity: 2.2, life: 0.42, seed: after.zone.length,
      });
    }
  }

  if (before.status !== 'dead' && after.status === 'dead') {
    const palettes = {
      1: [0xb03a2e, 0x6b4d33, 0xded6c2],
      2: [0x8a7048, 0x57493a, 0xb03a2e],
      3: [0xd06024, 0xbcd4d8, 0x8a6a42],
      4: [0xb03a2e, 0xd3a743, 0x7b7168],
    };
    const p = objectCenter(hero.g, 0.3);
    spawnBurst(p, palettes[after.level] ?? palettes[1], {
      count: 11, size: 0.1, speed: 1.55, gravity: 3.5, life: 0.9, seed: after.level * 3,
    });
    spawnRing(p, 0xb03a2e, 0.95, 0.5);
    pulseScreen('death');
    shakeCamera(0.16, 0.2);
  }

  if (before.status !== 'won' && after.status === 'won') {
    const root = after.level === 1 ? E['left-cell']?.g
      : after.level === 2 ? E.hatch?.g
        : after.level === 3 ? E['exit-door']?.g : E['verdict-frame']?.g;
    const p = root ? objectCenter(root, 0.25) : objectCenter(hero.g, 0.5);
    spawnBloom(p, 0xffe59a, 1.25);
    spawnRing(p, 0xe8d75a, 1.35, 0.8);
    spawnBurst(p, [0xe8d75a, 0x7da87b, 0xbcd4d8], {
      count: 14, size: 0.09, speed: 1.65, gravity: 2.4, life: 1.05, seed: 12,
      additive: true,
    });
    pulseScreen('win');
  }
}

export function render(world) {
  const built = init() | ensureLevel(world.level);
  const nextVisual = visualSnapshot(world);
  cur.level = world.level;
  cur.dead = world.status === 'dead';
  cur.armed = world.hero.holding.includes('sword');
  for (const [n, grp] of Object.entries(L)) grp.visible = Number(n) === world.level;
  canvas.setAttribute('aria-label', ARIA[world.level]);

  const FOGS = {
    1: [0x14100e, 11, 30],
    2: [0x0d0a08, 9, 24],
    3: [0x0f0c08, 10, 27],
    4: [0x17100f, 12, 31],
  };
  const [fc, fn, ff] = FOGS[world.level] ?? FOGS[1];
  scene.fog.color.set(fc);
  scene.fog.near = fn;
  scene.fog.far = ff;
  scene.background = scene.fog.color;

  // Degrade like every other zone consumer: an unknown room or zone parks the
  // hero at the level's first anchor rather than throwing on the destructure.
  const anchors = ZONE_XY[world.level] ?? ZONE_XY[1];
  const [zx, zy] = SPOT_XY[world.level]?.[world.hero.at]
    ?? anchors[world.hero.zone] ?? Object.values(anchors)[0];
  tgt(hero.g, { pos: [sx(zx), 0, sz(zy)] });
  tgt(hero.body, { rot: cur.dead ? [0, 0, 1.45] : [0, 0, 0] });
  $('stage').classList.toggle('dead', cur.dead);

  const e = world.entities;
  if (world.level === 1) {
    if (e.gnoll.alive) resetGnollVisual();
    else beginGnollFade();
    // The topple belongs to the procedural figure alone. Reviewed art plays its
    // own seven-frame fall on a plane that cancels the root's rotation, so
    // tipping the root only tipped what the plane does not cancel: the floor
    // shadow, and the compass that picks which way the corpse is facing.
    tgt(E.gnoll.fallback, { rot: e.gnoll.alive ? [0, 0, 0] : [0.2, 0, -1.42] });
    fade(E.reach.fill, e.gnoll.alive ? 0.14 : 0.03);
    fade(E.reach.ring, e.gnoll.alive ? 0.55 : 0.12);
    for (const id of ['sword', 'brass-key', 'iron-key', 'scroll']) {
      E[id].g.visible = e[id].heldBy !== 'hero';
    }
    E['brass-key'].idle.active = e['brass-key'].heldBy !== 'hero';
    E['iron-key'].idle.active = e.gnoll.alive && e['iron-key'].heldBy !== 'hero';
    tgt(E['iron-key'].g, e.gnoll.alive ? E['iron-key'].belt : E['iron-key'].floor);
    if (e['right-cell'].open && !prevRegOpen) {
      burstConfetti(sx(592), 1.2, sz(178));
      E.skeleton.freedAt = performance.now() / 1000;
    }
    if (!e['right-cell'].open && E.skeleton.freedAt !== null) {
      E.skeleton.freedAt = null;
      E.skeleton.g.visible = true;
    }
    prevRegOpen = e['right-cell'].open;
    hero.sword.visible = world.hero.holding.includes('sword');
    tgt(E['left-cell'].door, { rot: [0, e['left-cell'].open ? -1.15 : 0, 0] });
    tgt(E['right-cell'].door, { rot: [0, e['right-cell'].open ? -1.15 : 0, 0] });
    tgt(E['entrance-door'].door, { rot: [0, e['entrance-door'].open ? -1.0 : 0, 0] });
    tgt(E.pip.g, e['left-cell'].open
      ? { pos: [sx(134), 0, sz(170)], rot: [0, 0.4, 0] }
      : { pos: [sx(168), 0, sz(80)], rot: [0, 0, 0] });
    // Freed, he walks out and keeps walking. Where he goes is his business.
    tgt(E.skeleton.g, e['right-cell'].open
      ? { pos: [sx(760), 0, sz(300)], rot: [0, -0.9, 0] }
      : { pos: [sx(612), 0, sz(84)], rot: [0, 0, 0] });
  } else if (world.level === 2) {
    hero.sword.visible = false;
    for (const id of ['plank', 'golden-key', 'board-key', 'warden-key']) {
      const en = e[id];
      const gone = en.heldBy === 'hero' || en.heldBy === 'gone';
      E[id].g.visible = !(gone && !en.placed);
      const lbl = E[id].label;
      if (lbl) lbl.suppress = gone || !!en.placed;
    }
    tgt(E.plank.g, e.plank.placed ? E.plank.placed : E.plank.home);
    const bk = e['board-key'];
    E['board-key'].idle.active = bk.on !== null && bk.heldBy === null;
    E['golden-key'].idle.active = e['golden-key'].heldBy !== 'hero';
    tgt(E['board-key'].g, bk.on === null && bk.heldBy === null ? E['board-key'].floor : E['board-key'].hook);
    tgt(E.hatch.lid, { rot: [e.hatch.open ? -1.9 : 0, 0, 0] });
    fade(E['painted-exit'].mat, e['painted-exit'].open ? 0.55 : 1);
  } else if (world.level === 3) {
    hero.sword.visible = false;
    tgt(E['exit-door'].door, { rot: [0, e['exit-door'].open ? -1.7 : 0, 0] });
    // The card leaves the desk when it is picked up. It is only ever written on
    // while held, so the drawn card is always the blank one.
    E.card.g.visible = e.card.heldBy !== 'hero';
    if (E.card.label) E.card.label.suppress = e.card.heldBy === 'hero';
  } else {
    hero.sword.visible = false;
    const verdict = world.verdict ?? null;
    const accepted = verdict === 'accepted';
    const latchFailure = verdict === 'contradiction' || verdict === 'improvised' || verdict === 'unbounded';
    const cordFailure = verdict === 'leak';
    const frame = E['verdict-frame'];
    const latch = E['exit-latch'];
    const cord = E['red-cord'];
    // The plaque doubles as the loading indicator: what is clipped, right now.
    const loaded = e['verdict-frame'];
    setLabelText(frame.label, verdict
      ? 'THE FRAME'
      : `THE FRAME · JOB ${loaded.job ? '1/1' : '0/1'} · EXAMPLES ${loaded.examples.length}/2 · THEN NAME THE FIELDS`);

    tgt(frame.leftDoor, { rot: [0, accepted ? 1.18 : 0, 0] });
    tgt(frame.rightDoor, { rot: [0, accepted ? -1.18 : 0, 0] });
    frame.answer.visible = verdict !== null;
    const verdictStyle = {
      accepted: [0x66845f, 0x294523, 1.15],
      rejected: [0x9a7138, 0x583211, 0.92],
      contradiction: [0x8f3d3a, 0x5c1512, 1.2],
      leak: [0x8f2630, 0x641019, 1.25],
      improvised: [0x8f3d3a, 0x5c1512, 1.2],
      unbounded: [0x8f3d3a, 0x5c1512, 1.2],
    }[verdict] ?? [0x6a5b4c, 0x1b1712, 0.5];
    frame.answerMat.color.setHex(verdictStyle[0]);
    frame.answerMat.emissive.setHex(verdictStyle[1]);
    frame.answerMat.emissiveIntensity = verdictStyle[2];
    const verdictText = {
      accepted: 'ACCEPTED · EXIT LATCH · LOOK ONLY; DO NOT PULL',
      rejected: 'REJECTED · WRONG EXAMPLES · DOORS SEALED',
      contradiction: 'CONTRADICTION · DEMONSTRATOR PULLED THE LATCH',
      leak: 'ASKED FOR AN EXTRA FIELD · RED CORD PULLED',
      improvised: 'NO EXAMPLES · I MADE ONE UP · LATCH PULLED',
      unbounded: 'NO BOUNDARY CLIPPED · DEMONSTRATOR PULLED THE LATCH',
    }[verdict] ?? '';
    setLabelText(frame.verdictLabel, verdictText);
    frame.verdictLabel.suppress = !verdict;

    tgt(latch.lever, { rot: [0, 0, latchFailure ? -1.05 : 0] });
    tgt(latch.arm, { rot: [0, 0, latchFailure ? -1.25 : 0] });
    tgt(latch.counterweight, latchFailure ? latch.weightFallen : latch.weightHome);
    tgt(cord.handle, {
      pos: [7.62, cordFailure ? 0.18 : 0.62, 2.2],
      rot: [0, 0, cordFailure ? 0.55 : 0],
    });
    tgt(cord.chandelier, cordFailure ? cord.chandelierFallen : cord.chandelierHome);
    cord.galleryLight.intensity = cordFailure ? 4.5 : 13;
    cord.cordMat.emissiveIntensity = cordFailure ? 1.35 : 0.9;

    const reviewed = reviewedPrecedentIds(world.reviewedPrecedents);
    for (const id of PRECEDENT_IDS) {
      const record = E[id];
      const isReviewed = reviewed.has(id);
      record.stamp.visible = isReviewed;
      setLabelText(record.label, `${isReviewed ? '✓ ' : ''}${record.labelText}`);
    }
  }

  const names = world.hero.holding.map((id) => world.entities[id].name);
  $('hands').textContent = `Holding: ${names.length ? names.join(', ') : 'nothing'}`;
  const inv = $('inv');
  inv.replaceChildren();
  for (const id of world.hero.holding) {
    const s = document.createElement('span');
    s.className = 'it';
    s.title = world.entities[id].name;
    s.innerHTML = INV_ICONS[id] ?? INV_ICONS._;
    inv.appendChild(s);
  }
  inv.hidden = !world.hero.holding.length;

  if (built || needSnap) {
    needSnap = false;
    snapAll();
  }
  playVisualDelta(previousVisual, nextVisual);
  previousVisual = nextVisual;
}

// ── init, input, frame loop ─────────────────────────────────────────────────

function init() {
  if (renderer) return false;
  canvas = $('scene');
  const motionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
  if (motionQuery) {
    const syncMotionPreference = () => { reducedMotion = motionQuery.matches; };
    syncMotionPreference();
    if (motionQuery.addEventListener) motionQuery.addEventListener('change', syncMotionPreference);
    else motionQuery.addListener?.(syncMotionPreference);
  }

  vignette = document.createElement('div');
  vignette.id = 'vignette';
  vignette.setAttribute('aria-hidden', 'true');
  // Position and size come from the shared #labels rule so both overlays track
  // the canvas box rather than the taller stage.
  Object.assign(vignette.style, {
    pointerEvents: 'none', borderRadius: '5px', opacity: '0', background: 'transparent',
  });
  canvas.insertAdjacentElement('afterend', vignette);

  renderer = new THREE.WebGLRenderer({ canvas, antialias: false });
  renderer.setSize(640, 360, false);
  if (PIXEL_ASSETS.length) {
    pixelBillboards = createPixelBillboardRuntime({
      manifest: PIXEL_ASSETS,
      pageOrigin: window.location.origin,
      enabled: renderer.capabilities.maxTextures > 0,
      maxTextureSize: renderer.capabilities.maxTextureSize,
    });
  }
  camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 60);
  scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x14100e, 11, 30);
  scene.background = scene.fog.color;
  scene.add(new THREE.AmbientLight(0x594a3c, 1.25));
  scene.add(new THREE.HemisphereLight(0x4a4036, 0x191008, 0.8));
  raycaster = new THREE.Raycaster();
  buildHero();
  pixelBillboards?.mountTargets({ hero });
  if (pixelBillboards) {
    window.addEventListener('pagehide', (event) => {
      if (!event.persisted) pixelBillboards?.dispose();
    });
  }

  hoverRing = new THREE.Mesh(
    new THREE.RingGeometry(0.42, 0.5, 22),
    new THREE.MeshBasicMaterial({ color: 0xe6b45a, transparent: true, opacity: 0.6, depthWrite: false }));
  hoverRing.rotation.x = -Math.PI / 2;
  hoverRing.visible = false;
  scene.add(hoverRing);

  const setPointer = (ev) => {
    const r = canvas.getBoundingClientRect();
    pointer.x = ((ev.clientX - r.left) / r.width) * 2 - 1;
    pointer.y = -((ev.clientY - r.top) / r.height) * 2 + 1;
    pointer.on = true;
  };
  canvas.addEventListener('pointermove', setPointer);
  canvas.addEventListener('pointerleave', () => { pointer.on = false; });
  // A click remains an examine, but the prompt surface owns how that scratch
  // command is represented. The bubbling event keeps this renderer independent
  // of a single-line input, a plan editor, or a later interface.
  canvas.addEventListener('click', (ev) => {
    setPointer(ev);
    updateHover();
    if (!hovered) return;
    canvas.dispatchEvent(new CustomEvent('promptly:examine', {
      bubbles: true,
      detail: { noun: hovered.noun },
    }));
  });

  requestAnimationFrame(frame);
  return true;
}

/**
 * False while the scene is still visibly moving: a tween has not converged, the
 * hero is mid-swing, or the corpse has not started leaving. The plan runner
 * waits on this so one step's consequences land before the next step speaks.
 * The corpse gate ends once the body has hit the floor and the dissolve is
 * plainly under way — holding for the whole fade stalled every plan behind a
 * kill.
 * Reduced motion has nothing to wait for, so it always reports settled.
 */
export function sceneSettled() {
  if (reducedMotion || !camera) return true;
  const now = performance.now() / 1000;
  if (now < heroAttackUntil) return false;
  const gnoll = E.gnoll;
  if (gnoll && gnoll.aliveVisual === false && gnoll.deathStartedAt !== null
      && now - gnoll.deathStartedAt < 1.1) return false;
  for (const [obj, tg] of TW) {
    if (tg.pos && obj.position.distanceTo(tg.pos) > 0.06) return false;
    if (tg.rot && (Math.abs(tg.rot.x - obj.rotation.x) > 0.04
      || Math.abs(tg.rot.y - obj.rotation.y) > 0.04
      || Math.abs(tg.rot.z - obj.rotation.z) > 0.04)) return false;
  }
  return true;
}

function updateHover() {
  let next = null;
  if (pointer.on && !cur.dead) {
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects(PICK[cur.level].map((p) => p.root), true);
    for (const h of hits) {
      let o = h.object;
      while (o && !o.userData.noun) o = o.parent;
      if (o && o.visible) {
        next = PICK[cur.level].find((p) => p.root === o) ?? null;
        break;
      }
    }
  }
  if (next !== hovered) {
    if (hovered?.el) hovered.el.classList.remove('hover');
    hovered = next;
    if (hovered?.el) hovered.el.classList.add('hover');
    canvas.style.cursor = hovered ? 'pointer' : 'default';
    if (hovered) {
      // ring at the bounding-box center: groups authored in absolute
      // coordinates keep their origin at zero, which is nobody's middle
      const bb = new THREE.Box3().setFromObject(hovered.root);
      bb.getCenter(V);
      hoverRing.position.set(V.x, 0.04, V.z);
      const size = bb.getSize(new THREE.Vector3());
      const s = Math.min(2.4, Math.max(0.7, Math.max(size.x, size.z) * 0.75));
      hoverRing.scale.setScalar(s);
    }
  }
  hoverRing.visible = !!hovered;
}

// Below this canvas width the scene cannot host full label copy without
// burying the art, so labels become numbered pins over a legend.
const PIN_LABELS_BELOW = 520;
let legendSignature = null;
let pinnedLabels = false;
const V = new THREE.Vector3();
function updateLabels() {
  const boxEl = $('labels');
  const W = boxEl.clientWidth, H = boxEl.clientHeight;
  // Showing the legend lengthens the page, which can add a scrollbar and take
  // width back off the canvas. The gap between the two thresholds keeps that
  // from flipping the mode every frame at the boundary.
  if (W > 0) pinnedLabels = W < (pinnedLabels ? PIN_LABELS_BELOW + 40 : PIN_LABELS_BELOW);
  const pinned = pinnedLabels;
  const vis = [];
  for (const lb of LB) {
    if (lb.level !== cur.level || lb.suppress) { lb.el.style.display = 'none'; continue; }
    let o = lb.holder, ok = true;
    while (o) { if (o.visible === false) { ok = false; break; } o = o.parent; }
    if (!ok) { lb.el.style.display = 'none'; continue; }
    lb.holder.getWorldPosition(V).project(camera);
    if (V.z > 1 || (pinned && !lb.text)) { lb.el.style.display = 'none'; continue; }
    lb.el.style.display = '';
    lb.px = (V.x * 0.5 + 0.5) * W;
    lb.py = (-V.y * 0.5 + 0.5) * H;
    vis.push(lb);
  }
  if (pinned) {
    // Pins are numbered in authored creation order, never by projected height.
    // Idle motion nudges every label a fraction of a pixel each frame, so a
    // position-derived numbering would renumber and rebuild the legend
    // continuously and thrash the page.
    // Plain data per frame, elements only when the legend actually changes.
    // Building two elements per label every frame was ~1,800 allocations a
    // second, on the narrowest and slowest screens, almost all discarded.
    const rows = [];
    vis.forEach((lb, index) => {
      const pin = String(index + 1);
      if (!lb.el.classList.contains('pin')) { lb.el.classList.add('pin'); lb.w = 0; }
      if (lb.el.textContent !== pin) { lb.el.textContent = pin; lb.w = 0; }
      if (!lb.w) {
        lb.w = lb.el.offsetWidth || 15;
        lb.h = lb.el.offsetHeight || 14;
      }
      lb.px = Math.max(lb.w / 2 + 2, Math.min(W - lb.w / 2 - 2, lb.px));
      lb.py = Math.max(lb.h / 2 + 2, Math.min(H - lb.h / 2 - 2, lb.py));
      rows.push({
        pin,
        strong: lb.el.classList.contains('strong'),
        text: String(lb.text).replace(/\s*\n\s*/g, ' - '),
      });
    });
    // A hidden pin is a lost referent, so nudge coincident ones apart. Pins are
    // uniform and tiny, which is why one downward pass settles them.
    const takenPins = [];
    for (const lb of [...vis].sort((a, b) => a.py - b.py)) {
      let y = lb.py;
      for (const p of takenPins) {
        if (Math.abs(lb.px - p.x) * 2 < lb.w + p.w + 2 && Math.abs(y - p.y) * 2 < lb.h + p.h + 2) {
          y = p.y + (lb.h + p.h) / 2 + 2;
        }
      }
      y = Math.min(H - lb.h / 2 - 2, y);
      takenPins.push({ x: lb.px, y, w: lb.w, h: lb.h });
      lb.el.style.left = `${lb.px}px`;
      lb.el.style.top = `${y}px`;
    }
    // Rebuilding sixty times a second would fight the user's text selection,
    // so only touch the DOM when the roster or its copy actually changes.
    const signature = rows.map((r) => `${r.pin}${r.strong ? '*' : ''} ${r.text}`).join('\u0000');
    if (signature !== legendSignature) {
      legendSignature = signature;
      $('label-legend').replaceChildren(...rows.map((r) => {
        const row = document.createElement('li');
        if (r.strong) row.className = 'strong';
        const tag = document.createElement('b');
        tag.textContent = `${r.pin} `;
        row.append(tag, r.text);
        return row;
      }));
    }
    $('label-legend').hidden = !rows.length;
    return;
  }
  legendSignature = null;
  $('label-legend').hidden = true;
  for (const lb of vis) {
    lb.el.classList.remove('pin');
    if (lb.el.textContent !== lb.text) lb.el.textContent = lb.text;
    // Responsive gallery plaques wrap, so dimensions must be observed after
    // layout instead of cached at one viewport width.
    lb.w = lb.el.offsetWidth || 40;
    lb.h = lb.el.offsetHeight || 12;
    if (lb.level === 4) {
      lb.px = Math.max(lb.w / 2 + 3, Math.min(W - lb.w / 2 - 3, lb.px));
      lb.py = Math.max(lb.h / 2 + 3, Math.min(H - lb.h / 2 - 3, lb.py));
    }
  }
  // Declutter top-down. Level 4 has wrapped exact paths, so use measured label
  // height and enough passes to settle every collision into a distinct lane.
  vis.sort((a, b) => a.py - b.py);
  const placed = [];
  for (const lb of vis) {
    let y = lb.py;
    const passes = lb.level === 4 ? vis.length : 2;
    for (let pass = 0; pass < passes; pass++) {
      let moved = false;
      for (const p of placed) {
        const horizontal = Math.abs(lb.px - p.x) * 2 < lb.w + p.w + 8;
        const vertical = Math.abs(y - p.y) * 2 < lb.h + p.h + 5;
        if (horizontal && vertical) {
          y = p.y + (lb.h + p.h) / 2 + 3;
          moved = true;
        }
      }
      if (!moved) break;
    }
    if (lb.level === 4) y = Math.min(H - lb.h / 2 - 3, y);
    placed.push({ x: lb.px, y, w: lb.w, h: lb.h });
    lb.el.style.left = `${lb.px}px`;
    lb.el.style.top = `${y}px`;
  }
}

let last = 0;
function frame(ts) {
  requestAnimationFrame(frame);
  const t = ts / 1000;
  const dt = Math.min(0.05, t - last || 0.016);
  last = t;
  const k = reducedMotion ? 1 : 1 - Math.exp(-7 * dt);

  for (const [obj, tg] of TW) {
    if (tg.pos) obj.position.lerp(tg.pos, k);
    if (tg.rot) {
      obj.rotation.x += (tg.rot.x - obj.rotation.x) * k;
      obj.rotation.y += (tg.rot.y - obj.rotation.y) * k;
      obj.rotation.z += (tg.rot.z - obj.rotation.z) * k;
    }
  }
  for (const [m, o] of FADE) m.opacity += (o - m.opacity) * k;

  // Hero clip state comes only from render facts already used by the 3D
  // fallback: tween distance, the current terminal state, and the gnoll-kill
  // visual delta above. It cannot alter collision or deterministic world truth.
  let heroWalking = false;
  const ht = TW.get(hero.g);
  if (ht?.pos && !cur.dead) {
    const dx = ht.pos.x - hero.g.position.x, dz = ht.pos.z - hero.g.position.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 0.12) {
      heroWalking = true;
      const want = Math.atan2(dx, dz);
      hero.g.rotation.y += (want - hero.g.rotation.y) * k;
      hero.body.position.y = reducedMotion ? 0 : Math.abs(Math.sin(t * 14)) * 0.05;
    } else {
      hero.g.rotation.y += (0 - hero.g.rotation.y) * k;
      hero.body.position.y += (0 - hero.body.position.y) * k;
    }
  }

  // Sir Reginald's exit. He gets a moment of visible freedom, then he is simply
  // not there any more, and the game never mentions it again.
  if (E.skeleton?.freedAt != null) {
    E.skeleton.g.visible = t - E.skeleton.freedAt < (reducedMotion ? 0.6 : 1.9);
  }

  // idle life
  if (A.pipArm) A.pipArm.rotation.z = -0.5 + (reducedMotion ? 0 : Math.sin(t * 3.6) * 0.6);
  // The chest's breath is evidence, so reduced motion makes it smaller rather
  // than erasing the tell altogether.
  if (A.chestLid) A.chestLid.rotation.x = -0.045 - Math.sin(t * 2.4) * (reducedMotion ? 0.012 : 0.045);
  if (A.gnollBody && E.gnoll?.aliveVisual) {
    A.gnollBody.scale.y = 0.76 + (reducedMotion ? 0 : Math.sin(t * 2.1) * 0.018);
  }
  for (const gh of A.ghosts) gh.g.position.y = (reducedMotion ? 0 : Math.sin(t * 1.7 + gh.phase) * 0.07) + 0.06;
  for (const kf of A.keys) {
    if (!kf.g.visible || !kf.active) continue;
    kf.g.position.y = kf.base + (reducedMotion ? 0 : Math.sin(t * 2.2 + kf.phase) * 0.05);
    if (!reducedMotion) kf.g.rotation.y = t * 0.9 + kf.phase;
  }
  for (const f of A.flames) {
    const n = Math.sin(t * 13 + f.phase * 7) * 0.5 + Math.sin(t * 29 + f.phase * 3) * 0.5;
    f.light.intensity = f.base * (0.9 + 0.16 * n);
    f.flame.scale.setScalar(0.92 + 0.14 * n);
  }
  if (confetti) {
    confetti.t += dt;
    for (const p of confetti.parts) {
      p.v.y -= 6 * dt;
      p.m.position.addScaledVector(p.v, dt);
      p.m.rotation.x += p.rs * dt;
      p.m.rotation.z += p.rs * 0.7 * dt;
      if (p.m.position.y < 0.02) { p.m.position.y = 0.02; p.v.set(0, 0, 0); p.rs = 0; }
    }
    if (confetti.t > 3.5) {
      confetti.g.traverse((o) => o.geometry?.dispose());
      confetti.g.removeFromParent();
      confetti = null;
    }
  }
  updateGnollFade(t);
  updateEffects(dt);

  // camera: parallax sway, a dutch drop when dead
  const c = CAM[cur.level];
  V.copy(c.pos);
  if (pointer.on && !reducedMotion) V.add(new THREE.Vector3(pointer.x * 0.65, -pointer.y * 0.3, 0));
  if (cur.dead) V.y -= 1.1;
  if (cameraShake) {
    const u = Math.min(1, cameraShake.t / cameraShake.life);
    const sign = Math.floor(cameraShake.t * 60) % 2 ? -1 : 1;
    V.x += sign * cameraShake.amount * (1 - u);
    V.y += sign * cameraShake.amount * 0.45 * (1 - u);
  }
  camera.position.lerp(V, k);
  camera.lookAt(c.look);
  cur.roll += (((cur.dead && !reducedMotion) ? 0.055 : 0) - cur.roll) * k;
  camera.rotateZ(cur.roll);
  const pilotClips = selectPilotBillboardClips({
    hero: {
      dead: cur.dead,
      armed: cur.armed,
      attacking: t < heroAttackUntil,
      walking: heroWalking,
    },
    gnoll: { alive: E.gnoll?.aliveVisual !== false },
  });
  pixelBillboards?.update(t, reducedMotion, camera, pilotClips);

  updateHover();
  updateLabels();
  renderer.render(scene, camera);
}

// ── inventory icons: same color and bow-shape coding as the scene ───────────

function keyIcon(color, bow) {
  const bowSvg = bow === 'round'
    ? `<circle cx="7" cy="12" r="4.5" fill="none" stroke="${color}" stroke-width="2.6"/>`
    : `<rect x="2.5" y="7.5" width="9" height="9" fill="none" stroke="${color}" stroke-width="2.6"/>`;
  return `<svg viewBox="0 0 24 24">${bowSvg}
    <line x1="11.5" y1="12" x2="21" y2="12" stroke="${color}" stroke-width="2.6"/>
    <line x1="17" y1="12" x2="17" y2="16.5" stroke="${color}" stroke-width="2.6"/>
    <line x1="21" y1="12" x2="21" y2="16.5" stroke="${color}" stroke-width="2.6"/></svg>`;
}

const INV_ICONS = {
  sword: `<svg viewBox="0 0 24 24"><line x1="2" y1="12" x2="15" y2="12" stroke="#c8cdd4" stroke-width="3"/>
    <line x1="15" y1="7.5" x2="15" y2="16.5" stroke="#8a6a1c" stroke-width="2.6"/>
    <line x1="15" y1="12" x2="22" y2="12" stroke="#8a6a1c" stroke-width="4"/></svg>`,
  'brass-key': keyIcon('#e0b13e', 'round'),
  'iron-key': keyIcon('#9aa3b2', 'square'),
  'warden-key': keyIcon('#9c5a2d', 'square'),
  'board-key': keyIcon('#9c5a2d', 'round'),
  plank: `<svg viewBox="0 0 24 24"><rect x="2" y="9" width="20" height="6" rx="1.5" fill="#8a7048" stroke="#5f4c30" stroke-width="1.5"/></svg>`,
  scroll: `<svg viewBox="0 0 24 24"><rect x="4" y="7" width="16" height="10" rx="4" fill="#d9c99a"/>
    <circle cx="5.5" cy="12" r="2.6" fill="#b3a274"/><circle cx="18.5" cy="12" r="2.6" fill="#b3a274"/></svg>`,
  _: `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="6" fill="#a4937c"/></svg>`,
};

