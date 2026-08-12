// render.js — Three.js scene: full idempotent reconcile of 3D state from world, plus log().
// Same contract as the SVG renderer it replaced: render(world) twice = same targets.
// A rAF loop eases everything toward those targets; reconcile never animates directly.
// PS1-era look: low internal resolution upscaled nearest-neighbor, flat-shaded
// primitives, fog, torch flicker. Fairness cues stay crisp as HTML overlay labels
// projected from 3D anchors — the pixelation never costs legibility.

import * as THREE from 'three';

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
};

const CAM = {
  1: { pos: new THREE.Vector3(0, 8.6, 9.8), look: new THREE.Vector3(0, 0.1, -0.8) },
  2: { pos: new THREE.Vector3(0.2, 8.6, 9.8), look: new THREE.Vector3(0.2, 0.1, -0.7) },
  3: { pos: new THREE.Vector3(-0.3, 8.6, 9.8), look: new THREE.Vector3(-0.3, 0.1, -0.7) },
};

const ARIA = {
  1: 'The cell block: two cells with Pip and a skeleton, a scroll on the floor by the right cell, a gnoll mid-room with the iron key on its belt, a sword and brass key by the entrance, a clear west-wall strip.',
  2: "The vault: a chasm with a frayed rope bridge, a breathing chest, a spotlit golden key on a dust-ringed pedestal above a shackled skeleton, an oak shelf wearing a rusty key, a painted EXIT, Warden Moth's ghost, and a hatch with a square keyhole across the chasm.",
  3: "The library: a great shelf of five hundred scroll-ends with five plaqued paths, a card catalog, a chained lectern naming the /old-vaultish rider, Librarian Wick's ghost, and an iron door with a bronze ear and no keyhole.",
};

// ── module state ────────────────────────────────────────────────────────────

let renderer, scene, camera, canvas;
const L = {};        // level id -> THREE.Group
const E = {};        // entity id -> { g, door?, lid?, label?, ... }
const LB = [];       // labels: { el, holder, level, suppress }
const PICK = { 1: [], 2: [], 3: [] }; // { root, noun, el? } per level
const TW = new Map();   // Object3D -> { pos?: Vector3, rot?: Euler }
const FADE = new Map(); // Material -> target opacity
const A = { flames: [], keys: [], ghosts: [] }; // idle-animation refs
const cur = { level: 1, dead: false, roll: 0 };
const pointer = { x: 0, y: 0, on: false };
let hero, hoverRing, hovered = null;
let raycaster;
let needSnap = true;
let prevRegOpen = false;
let confetti = null;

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
  const en = { el, holder, level, suppress: false };
  LB.push(en);
  return en;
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
  if (confetti) scene.remove(confetti.g);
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
  hero = { g, body, sword };
  scene.add(g);
}

function buildPip(parent) {
  const g = new THREE.Group();
  cyl(g, 0.1, 0.13, 0.3, 0xd9a066, 0, 0.34, 0);
  sph(g, 0.14, 0xd9a066, 0, 0.62, 0);
  cyl(g, 0.035, 0.035, 0.24, 0xd9a066, -0.13, 0.32, 0).rotation.z = 0.5;
  cyl(g, 0.04, 0.04, 0.22, 0xb0805a, -0.05, 0.09, 0);
  cyl(g, 0.04, 0.04, 0.22, 0xb0805a, 0.05, 0.09, 0);
  const arm = new THREE.Group();
  arm.position.set(0.11, 0.46, 0);
  const seg = cyl(arm, 0.035, 0.035, 0.3, 0xd9a066, 0, 0.13, 0);
  seg.rotation.z = -0.3;
  g.add(arm);
  A.pipArm = arm;
  parent.add(g);
  return g;
}

function buildReginald(parent) {
  const g = new THREE.Group();
  const bone = 0xded6c2;
  cyl(g, 0.05, 0.05, 0.36, bone, 0, 0.3, 0);
  box(g, 0.24, 0.035, 0.09, bone, 0, 0.38, 0);
  box(g, 0.2, 0.035, 0.09, bone, 0, 0.3, 0);
  sph(g, 0.13, bone, 0, 0.58, 0);
  cone(g, 0.09, 0.24, 0xc74a76, 0, 0.78, 0);
  sph(g, 0.04, 0xe8d75a, 0, 0.91, 0);
  cyl(g, 0.035, 0.035, 0.26, bone, -0.07, 0.08, 0);
  cyl(g, 0.035, 0.035, 0.26, bone, 0.07, 0.08, 0);
  parent.add(g);
  return g;
}

function buildGnoll(parent) {
  const g = new THREE.Group();
  const body = add(g, new THREE.SphereGeometry(1, 8, 7), mat(0x6b4d33), 0, 0.72, 0);
  body.scale.set(0.58, 0.76, 0.5);
  add(g, new THREE.TorusGeometry(0.5, 0.05, 5, 10), mat(0x3c2b1c), 0, 0.55, 0).rotation.x = Math.PI / 2;
  sph(g, 0.35, 0x7a5a3c, 0, 1.55, 0);
  cone(g, 0.09, 0.3, 0x7a5a3c, -0.28, 1.85, 0).rotation.z = 0.5;
  cone(g, 0.09, 0.3, 0x7a5a3c, 0.28, 1.85, 0).rotation.z = -0.5;
  const eye = new THREE.MeshLambertMaterial({ color: 0xf4e04d, emissive: 0xf4e04d, emissiveIntensity: 0.9 });
  add(g, new THREE.SphereGeometry(0.055, 6, 5), eye, -0.12, 1.6, 0.3);
  add(g, new THREE.SphereGeometry(0.055, 6, 5), eye, 0.12, 1.6, 0.3);
  cone(g, 0.03, 0.09, 0xded6c2, -0.09, 1.42, 0.31).rotation.x = Math.PI;
  cone(g, 0.03, 0.09, 0xded6c2, 0, 1.42, 0.33).rotation.x = Math.PI;
  cone(g, 0.03, 0.09, 0xded6c2, 0.09, 1.42, 0.31).rotation.x = Math.PI;
  const club = cyl(g, 0.08, 0.14, 0.9, 0x3c2b1c, 0.72, 0.16, 0.14);
  club.rotation.z = 1.35;
  A.gnollBody = body;
  parent.add(g);
  return g;
}

function buildGhost(parent) {
  const g = new THREE.Group();
  const m = new THREE.MeshLambertMaterial({
    color: 0xbcd4d8, emissive: 0x2e4a50, transparent: true, opacity: 0.45,
    depthWrite: false, flatShading: true,
  });
  add(g, new THREE.ConeGeometry(0.26, 0.72, 8), m, 0, 0.46, 0);
  add(g, new THREE.SphereGeometry(0.16, 7, 6), m, 0, 0.92, 0);
  shackle(g, 0.08, 0.1, 0.05);
  for (let i = 1; i <= 4; i++) cyl(g, 0.018, 0.018, 0.09, 0x8a8074, 0.14 + i * 0.1, 0.08 - i * 0.015, 0.1).rotation.z = 1.3;
  A.ghosts.push({ g, phase: A.ghosts.length * 2.1 });
  parent.add(g);
  return g;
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
  label('west wall — clear', 1, g, sx(39), 0.08, 0);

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
  label("the gnoll's reach", 1, g, sx(410), 0.05, sz(362));
  E.reach = { fill: reachFill.material, ring: reachRing.material };

  // cells
  E['left-cell'] = buildCell(g, 80, 280, 'iron');
  E['right-cell'] = buildCell(g, 520, 720, 'brass');
  const lcL = label('left cell — iron lock', 1, g, sx(180), 2.15, sz(150), true);
  const rcL = label('right cell — brass lock', 1, g, sx(620), 2.15, sz(150), true);
  pickable(E['left-cell'].g, 'left cell', 1, lcL);
  pickable(E['right-cell'].g, 'right cell', 1, rcL);

  // occupants
  const pip = buildPip(g);
  pip.position.set(sx(168), 0, sz(80));
  E.pip = { g: pip };
  pickable(pip, 'pip', 1, label('Pip (waving)', 1, pip, 0, 1.05, 0, true));
  const reg = buildReginald(g);
  reg.position.set(sx(612), 0, sz(84));
  E.skeleton = { g: reg };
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
  const gnoll = buildGnoll(g);
  gnoll.position.set(sx(410), 0, sz(268));
  E.gnoll = { g: gnoll };
  pickable(gnoll, 'gnoll', 1, label('the gnoll', 1, gnoll, 0, 2.25, 0, true));
  const ironKey = keyMesh(0x9aa3b2, 'square');
  ironKey.position.set(sx(444), 0.55, sz(288));
  g.add(ironKey);
  A.keys.push({ g: ironKey, base: 0.55, phase: 1 });
  E['iron-key'] = { g: ironKey };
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

  // brass key on a wall hook by the entrance
  box(g, 0.08, 0.2, 0.12, 0x3c2b1c, sx(636), 1.16, 4.35);
  const brassKey = keyMesh(0xe0b13e, 'round');
  brassKey.position.set(sx(636), 0.95, 4.1);
  g.add(brassKey);
  A.keys.push({ g: brassKey, base: 0.95, phase: 3 });
  E['brass-key'] = { g: brassKey };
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
  E.chasm = { g: chasm };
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
  E.bridge = { g: bridge };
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
  A.keys.push({ g: boardKey, base: 0.92, phase: 5 });
  E['board-key'] = {
    g: boardKey, hook: { pos: [sx(112), 0.92, -4.2], rot: [0, 0, 0] },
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
  E.pedestal = { g: pedG };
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
  A.keys.push({ g: goldenKey, base: 1.2, phase: 7 });
  E['golden-key'] = { g: goldenKey };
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
  E['vault-skeleton'] = { g: bones };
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
  const warden = buildGhost(g);
  warden.position.set(sx(268), 0, sz(84));
  E.warden = { g: warden };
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
  E.shelf = { g: shelfG };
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
  E.catalog = { g: cat };
  pickable(cat, 'catalog', 3, label('card catalog — exact paths, free', 3, cat, 0, 1.5, 0, true));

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
  E.lectern = { g: lec };
  pickable(lec, 'lectern', 3, label('/old-vaultish — the reading rider', 3, lec, 0, 1.55, 0, true));

  const wick = buildGhost(g);
  wick.position.set(3.6, 0, -0.5);
  E.wick = { g: wick };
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

// ── reconcile ───────────────────────────────────────────────────────────────

function ensureLevel(n) {
  if (L[n]) return false;
  L[n] = n === 1 ? buildLevel1() : n === 2 ? buildLevel2() : buildLevel3();
  return true;
}

export function render(world) {
  const built = init() | ensureLevel(world.level);
  cur.level = world.level;
  cur.dead = world.status === 'dead';
  for (const [n, grp] of Object.entries(L)) grp.visible = Number(n) === world.level;
  canvas.setAttribute('aria-label', ARIA[world.level]);

  const FOGS = { 1: [0x14100e, 11, 30], 2: [0x0d0a08, 9, 24], 3: [0x0f0c08, 10, 27] };
  const [fc, fn, ff] = FOGS[world.level] ?? FOGS[1];
  scene.fog.color.set(fc);
  scene.fog.near = fn;
  scene.fog.far = ff;
  scene.background = scene.fog.color;

  const [zx, zy] = ZONE_XY[world.level][world.hero.zone];
  tgt(hero.g, { pos: [sx(zx), 0, sz(zy)] });
  tgt(hero.body, { rot: cur.dead ? [0, 0, 1.45] : [0, 0, 0] });
  $('stage').classList.toggle('dead', cur.dead);

  const e = world.entities;
  if (world.level === 1) {
    tgt(E.gnoll.g, { rot: e.gnoll.alive ? [0, 0, 0] : [0.2, 0, -1.42] });
    fade(E.reach.fill, e.gnoll.alive ? 0.14 : 0.03);
    fade(E.reach.ring, e.gnoll.alive ? 0.55 : 0.12);
    for (const id of ['sword', 'brass-key', 'iron-key', 'scroll']) {
      E[id].g.visible = e[id].heldBy !== 'hero';
    }
    if (e['right-cell'].open && !prevRegOpen) {
      burstConfetti(sx(592), 1.2, sz(178));
      setTimeout(() => log('Sir Reginald pumps a bony fist. He has waited decades for this specific exit.', 'event'), 450);
    }
    prevRegOpen = e['right-cell'].open;
    hero.sword.visible = world.hero.holding.includes('sword');
    tgt(E['left-cell'].door, { rot: [0, e['left-cell'].open ? -1.15 : 0, 0] });
    tgt(E['right-cell'].door, { rot: [0, e['right-cell'].open ? -1.15 : 0, 0] });
    tgt(E['entrance-door'].door, { rot: [0, e['entrance-door'].open ? -1.0 : 0, 0] });
    tgt(E.pip.g, e['left-cell'].open
      ? { pos: [sx(134), 0, sz(170)], rot: [0, 0.4, 0] }
      : { pos: [sx(168), 0, sz(80)], rot: [0, 0, 0] });
    tgt(E.skeleton.g, e['right-cell'].open
      ? { pos: [sx(592), 0, sz(178)], rot: [0, 0, 1.38] }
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
    tgt(E['board-key'].g, bk.on === null && bk.heldBy === null ? E['board-key'].floor : E['board-key'].hook);
    tgt(E.hatch.lid, { rot: [e.hatch.open ? -1.9 : 0, 0, 0] });
    fade(E['painted-exit'].mat, e['painted-exit'].open ? 0.55 : 1);
  } else {
    hero.sword.visible = false;
    tgt(E['exit-door'].door, { rot: [0, e['exit-door'].open ? -1.7 : 0, 0] });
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
}

// ── init, input, frame loop ─────────────────────────────────────────────────

function init() {
  if (renderer) return false;
  canvas = $('scene');
  renderer = new THREE.WebGLRenderer({ canvas, antialias: false });
  renderer.setSize(640, 360, false);
  camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 60);
  scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x14100e, 11, 30);
  scene.background = scene.fog.color;
  scene.add(new THREE.AmbientLight(0x594a3c, 1.25));
  scene.add(new THREE.HemisphereLight(0x4a4036, 0x191008, 0.8));
  raycaster = new THREE.Raycaster();
  buildHero();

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
  // a click is an examine, word for word — the same command, typed by the mouse
  canvas.addEventListener('click', (ev) => {
    setPointer(ev);
    updateHover();
    if (!hovered) return;
    const inp = $('command');
    inp.value = `examine ${hovered.noun}`;
    $('cmd').requestSubmit();
    inp.focus(); // typing continues in the prompt, not the void
  });

  requestAnimationFrame(frame);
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

const V = new THREE.Vector3();
function updateLabels() {
  const boxEl = $('labels');
  const W = boxEl.clientWidth, H = boxEl.clientHeight;
  const vis = [];
  for (const lb of LB) {
    if (lb.level !== cur.level || lb.suppress) { lb.el.style.display = 'none'; continue; }
    let o = lb.holder, ok = true;
    while (o) { if (o.visible === false) { ok = false; break; } o = o.parent; }
    if (!ok) { lb.el.style.display = 'none'; continue; }
    lb.holder.getWorldPosition(V).project(camera);
    if (V.z > 1) { lb.el.style.display = 'none'; continue; }
    lb.el.style.display = '';
    lb.px = (V.x * 0.5 + 0.5) * W;
    lb.py = (-V.y * 0.5 + 0.5) * H;
    if (!lb.w) lb.w = lb.el.offsetWidth || 40;
    vis.push(lb);
  }
  // declutter: top-down greedy pass, colliding labels slide down a row
  vis.sort((a, b) => a.py - b.py);
  const placed = [];
  for (const lb of vis) {
    let y = lb.py;
    for (let pass = 0; pass < 2; pass++) {
      for (const p of placed) {
        if (Math.abs(lb.px - p.x) * 2 < lb.w + p.w + 8 && Math.abs(y - p.y) < 14) y = p.y + 14;
      }
    }
    placed.push({ x: lb.px, y, w: lb.w });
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
  const k = 1 - Math.exp(-7 * dt);

  for (const [obj, tg] of TW) {
    if (tg.pos) obj.position.lerp(tg.pos, k);
    if (tg.rot) {
      obj.rotation.x += (tg.rot.x - obj.rotation.x) * k;
      obj.rotation.y += (tg.rot.y - obj.rotation.y) * k;
      obj.rotation.z += (tg.rot.z - obj.rotation.z) * k;
    }
  }
  for (const [m, o] of FADE) m.opacity += (o - m.opacity) * k;

  // hero: face the walk, bob while moving
  const ht = TW.get(hero.g);
  if (ht?.pos && !cur.dead) {
    const dx = ht.pos.x - hero.g.position.x, dz = ht.pos.z - hero.g.position.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 0.12) {
      const want = Math.atan2(dx, dz);
      hero.g.rotation.y += (want - hero.g.rotation.y) * k;
      hero.body.position.y = Math.abs(Math.sin(t * 14)) * 0.05;
    } else {
      hero.g.rotation.y += (0 - hero.g.rotation.y) * k;
      hero.body.position.y += (0 - hero.body.position.y) * k;
    }
  }

  // idle life
  if (A.pipArm) A.pipArm.rotation.z = -0.5 + Math.sin(t * 3.6) * 0.6;
  if (A.chestLid) A.chestLid.rotation.x = -0.045 - Math.sin(t * 2.4) * 0.045;
  if (A.gnollBody) A.gnollBody.scale.y = 0.76 + Math.sin(t * 2.1) * 0.018;
  for (const gh of A.ghosts) gh.g.position.y = Math.sin(t * 1.7 + gh.phase) * 0.07 + 0.06;
  for (const kf of A.keys) {
    if (!kf.g.visible) continue;
    kf.g.position.y = kf.base + Math.sin(t * 2.2 + kf.phase) * 0.05;
    kf.g.rotation.y = t * 0.9 + kf.phase;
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

  // camera: parallax sway, a dutch drop when dead
  const c = CAM[cur.level];
  V.copy(c.pos);
  if (pointer.on) V.add(new THREE.Vector3(pointer.x * 0.65, -pointer.y * 0.3, 0));
  if (cur.dead) V.y -= 1.1;
  camera.position.lerp(V, k);
  camera.lookAt(c.look);
  cur.roll += ((cur.dead ? 0.055 : 0) - cur.roll) * k;
  camera.rotateZ(cur.roll);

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

// ── log ─────────────────────────────────────────────────────────────────────

/** Appends one entry to the #log list and scrolls the log box (never the page).
 *  cls ∈ 'genie' | 'event' | 'lesson' | 'meta' | 'you' | 'divider' */
export function log(text, cls = 'event') {
  const ol = $('log');
  const li = document.createElement('li');
  li.className = cls;
  li.textContent = text;
  ol.appendChild(li);
  while (ol.children.length > 80) ol.removeChild(ol.firstChild);
  ol.scrollTop = ol.scrollHeight; // scroll the log box only, never the page
}
