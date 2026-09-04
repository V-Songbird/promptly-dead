// render.ts — Three.js scene: full idempotent reconcile of 3D state from world.
// Presentation only, per DESIGN.md 12.4; the transcript belongs to main.ts.
// Same contract as the SVG renderer it replaced: render(world) twice = same targets.
// A rAF loop eases everything toward those targets; reconcile never animates directly.
// PS1-era look: low internal resolution upscaled nearest-neighbor, flat-shaded
// primitives, fog, torch flicker. Fairness cues stay crisp as HTML overlay labels
// projected from 3D anchors — the pixelation never costs legibility.

import * as THREE from 'three';
import { PIXEL_ASSETS } from '../assets/pixel/manifest.js';
import { createPixelBillboardRuntime, selectPilotBillboardClips } from './pixel-billboards.js';
import type { CampaignLevel, Entity, EntityMap, WorldState, WorldStatus, WorldVerdict } from './model.js';

type Point2 = readonly [x: number, y: number];
type Point3 = readonly [x: number, y: number, z: number];
type Rotation3 = readonly [x: number, y: number, z: number];
type Color = THREE.ColorRepresentation;

interface TweenTarget {
  pos?: Point3;
  via?: readonly Point3[] | null;
  rot?: Rotation3;
}

interface TweenState {
  pos?: THREE.Vector3;
  via?: THREE.Vector3[] | null;
  rot?: THREE.Euler;
}

interface SceneLabel {
  el: HTMLSpanElement;
  holder: THREE.Object3D;
  level: CampaignLevel;
  suppress: boolean;
  text: string;
  // Measured width and height, and the screen position of the last frame that
  // placed this label. Zero until it has been drawn once.
  w: number;
  h: number;
  px: number;
  py: number;
}

interface PickTarget {
  root: THREE.Object3D;
  noun: string;
  el: HTMLSpanElement | null;
}

interface FloatingKeyRef {
  g: THREE.Object3D;
  base: number;
  phase: number;
  active: boolean;
}

interface FlameRef {
  flame: THREE.Object3D;
  light: THREE.PointLight;
  base: number;
  phase: number;
}

interface GhostRef {
  g: THREE.Object3D;
  phase: number;
}

interface ArcherRef extends GhostRef {
  base: number;
}

interface AnimatedRefs {
  flames: FlameRef[];
  keys: FloatingKeyRef[];
  ghosts: GhostRef[];
  archers: ArcherRef[];
  pipArm?: THREE.Object3D;
  skeletonHead?: THREE.Object3D;
  chestLid?: THREE.Object3D;
  gnollBody?: THREE.Object3D;
}

interface Effect {
  g: THREE.Group;
  life: number;
  step: (effect: Effect, deltaSeconds: number) => void;
  geometries: THREE.BufferGeometry[];
  materials: THREE.Material[];
  t: number;
  level: CampaignLevel;
}

interface ConfettiPart {
  m: THREE.Mesh;
  v: THREE.Vector3;
  rs: number;
}

interface ConfettiState {
  g: THREE.Group;
  parts: ConfettiPart[];
  t: number;
}

type PulseKind = 'death' | 'win' | 'reset';
interface ScreenPulse {
  kind: PulseKind;
  t: number;
  life: number;
  peak: number;
}

interface CameraShake {
  amount: number;
  life: number;
  t: number;
  angle?: number;
}

interface HeroVisual {
  g: THREE.Group;
  body: THREE.Group;
  fallback: THREE.Group;
  sword: THREE.Group;
}

interface RootVisual { g: THREE.Object3D }
interface LabelledVisual extends RootVisual { label: SceneLabel }
interface FallbackVisual extends RootVisual { fallback: THREE.Object3D }
interface DoorVisual extends RootVisual { door: THREE.Object3D }
type CellVisual = DoorVisual;
interface IdleKeyVisual extends RootVisual { idle: FloatingKeyRef }
/** The iron key: worn on the gnoll's belt until the gnoll stops wearing it. */
interface BeltKeyVisual extends IdleKeyVisual { belt: TweenTarget; floor: TweenTarget }
/** The board key: on its hook on the shelf, or down where it landed. */
interface HookKeyVisual extends IdleKeyVisual { hook: TweenTarget; floor: TweenTarget }
interface ReachVisual { fill: THREE.Material; ring: THREE.Material }
interface SkeletonVisual extends FallbackVisual { freedAt: number | null }
interface GnollVisual extends FallbackVisual {
  label: SceneLabel;
  materials: THREE.Material[];
  aliveVisual: boolean;
  deathStartedAt: number | null;
  landed: boolean;
}
interface PlankVisual extends LabelledVisual { home: TweenTarget; placed: TweenTarget }
interface LidVisual extends RootVisual { lid: THREE.Object3D }
interface MaterialVisual extends RootVisual { mat: THREE.Material }
interface FrameVisual extends LabelledVisual {
  leftDoor: THREE.Object3D;
  rightDoor: THREE.Object3D;
  answer: THREE.Object3D;
  answerMat: THREE.MeshLambertMaterial;
  verdictLabel: SceneLabel;
}
interface LatchVisual extends LabelledVisual {
  lever: THREE.Object3D;
  arm: THREE.Object3D;
  counterweight: THREE.Object3D;
  weightHome: TweenTarget;
  weightFallen: TweenTarget;
}
interface CordVisual extends LabelledVisual {
  handle: THREE.Object3D;
  chandelier: THREE.Object3D;
  galleryLight: THREE.PointLight;
  cordMat: THREE.MeshLambertMaterial;
  chandelierHome: TweenTarget;
  chandelierFallen: TweenTarget;
}
interface PrecedentVisual extends LabelledVisual {
  stamp: THREE.Object3D;
  stampMat: THREE.Material;
  path: string;
}
interface PathVisual extends LabelledVisual { path: string }
interface ScoutVisual extends LabelledVisual {
  body: THREE.Object3D;
  home: TweenTarget;
  back: TweenTarget;
}
/** The north gate: a leaf that swings, and a bar that rides a counterweight. */
interface BarredGateVisual extends DoorVisual { bar: THREE.Object3D }

type ScrollVisualId =
  | 'scroll-silence' | 'scroll-light' | 'scroll-unlock'
  | 'scroll-fire' | 'scroll-hymn' | 'scroll-readme';
type PrecedentId =
  | 'precedent-crown' | 'precedent-fresco' | 'precedent-seal' | 'precedent-counterfeit'
  | 'precedent-night-watch' | 'precedent-ode' | 'precedent-visitor-note';
type GalleryPlaqueId = 'commission' | 'house-rule' | 'gallery-index';
type ScoutId = 'scout-1' | 'scout-2' | 'scout-3';

interface EntityVisuals extends Record<ScrollVisualId, RootVisual>,
  Record<PrecedentId, PrecedentVisual>, Record<GalleryPlaqueId, PathVisual>,
  Record<ScoutId, ScoutVisual> {
  reach: ReachVisual;
  'left-cell': CellVisual;
  'right-cell': CellVisual;
  pip: FallbackVisual;
  skeleton: SkeletonVisual;
  scroll: RootVisual;
  gnoll: GnollVisual;
  'iron-key': BeltKeyVisual;
  sword: RootVisual;
  'brass-key': IdleKeyVisual;
  'entrance-door': DoorVisual;
  plank: PlankVisual;
  'board-key': HookKeyVisual;
  chest: RootVisual;
  'golden-key': IdleKeyVisual;
  'warden-key': LabelledVisual;
  'painted-exit': MaterialVisual;
  warden: FallbackVisual;
  hatch: LidVisual;
  card: LabelledVisual;
  wick: FallbackVisual;
  'exit-door': DoorVisual;
  'verdict-frame': FrameVisual;
  'exit-latch': LatchVisual;
  'red-cord': CordVisual;
  vale: FallbackVisual;
  'north-gate': BarredGateVisual;
  'gate-rope': LabelledVisual;
}

type VisualId = keyof EntityVisuals;

interface VisualEntitySnapshot {
  alive: boolean | undefined;
  open: boolean | undefined;
  placed: boolean;
  on: string | null | undefined;
}

interface VisualSnapshot {
  level: number;
  status: WorldStatus;
  zone: string;
  holding: string[];
  verdict: WorldVerdict | null;
  reviewedPrecedents: string[];
  entities: Record<string, VisualEntitySnapshot>;
}

function elementById(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing required #${id} element`);
  return element;
}

const $ = elementById;

function canvasById(id: string): HTMLCanvasElement {
  const element = elementById(id);
  if (!(element instanceof HTMLCanvasElement)) throw new Error(`#${id} is not a canvas`);
  return element;
}

function isCampaignLevel(value: number): value is CampaignLevel {
  return value === 1 || value === 2 || value === 3 || value === 4 || value === 5;
}

function campaignLevel(value: number): CampaignLevel {
  return isCampaignLevel(value) ? value : 1;
}

function worldEntity(entities: EntityMap, id: string): Entity {
  const entity = entities[id];
  if (!entity) throw new Error(`Missing world entity: ${id}`);
  return entity;
}

function visual<K extends VisualId>(id: K): EntityVisuals[K] {
  const result = E[id];
  if (!result) throw new Error(`Visual entity ${id} has not been built`);
  return result;
}

type AnyVisual = EntityVisuals[VisualId];

/** The group a drawn thing hangs off. The reach circle is two materials and has none. */
function visualGroup(v: AnyVisual | undefined): THREE.Object3D | undefined {
  return v && 'g' in v ? v.g : undefined;
}

/** The moving part of a drawn thing: its own door if it has one, else the group. */
function visualRoot(v: AnyVisual | undefined): THREE.Object3D | undefined {
  if (v && 'door' in v) return v.door;
  return visualGroup(v);
}

function wrapped<T>(values: readonly T[], index: number): T {
  if (values.length === 0) throw new Error('Cannot select from an empty collection');
  const value = values[index % values.length];
  if (value === undefined) throw new Error('Collection index was out of bounds');
  return value;
}

function isMesh(object: THREE.Object3D): object is THREE.Mesh {
  return object instanceof THREE.Mesh;
}

// SVG-era authored coordinates survive: x,y in the old 800×450 viewBox map to
// world X,Z through sx/sz, so every placement below still reads in scene pixels.
const sx = (x: number): number => (x - 400) / 50;
const sz = (y: number): number => (y - 225) / 50;

// The clear walk behind the yew, and its mouth at the gatehouse end: the two
// points every garden crossing is routed through.
const HEDGE_WALK_XY: Point2 = [710, 160];
const HEDGE_MOUTH_XY: Point2 = [700, 420];

// Hero anchor per zone, per level (data beside its only consumer).
const ZONE_XY: Record<CampaignLevel, Record<string, Point2>> = {
  1: { entrance: [400, 382], westwall: [39, 260], midroom: [452, 300], cells: [400, 168] },
  2: { nearside: [430, 330], farside: [660, 350] },
  3: { stacks: [260, 290], readingdesk: [560, 290] },
  4: { salon: [400, 360] },
  // The garden runs away from the camera, so its anchors run off the top of the
  // old viewBox. sx/sz are affine, not clamped, and negative y is simply north.
  // The gatehouse anchor sits in the gap between the board and the rack: the
  // board is a metre nearer the camera and as wide as it is, so the old anchor
  // parked the hero behind it and the room opened on a hero nobody could see.
  // The far-end anchor is east of the gate's centre for the same reason from the
  // other end: the hedge is nine feet of yew and the camera looks over the top
  // of it, so the sightline to a hero standing square in the gateway clips the
  // hedge's far corner and the room ends on a hero behind a bush.
  5: { gatehouse: [428, 403], lawn: [265, 125], hedgewalk: HEDGE_WALK_XY, farend: [680, -155] },
};

// The two ends of the laid plank, in the same scene pixels. The vault's chasm
// is crossable there and nowhere else, so a change of side walks these first.
const PLANK_WALK: readonly Point2[] = [[515, 252], [625, 252]];

// The garden's way round, in the same scene pixels. The hedge is a solid block
// of yew between the gatehouse end and the far end, so the straight line between
// those two anchors walks the hero through it. These are the corners of the walk
// the engine already made him take, keyed by the move he is making.
const GARDEN_WALK: Record<string, readonly Point2[]> = {
  'gatehouse>hedgewalk': [HEDGE_MOUTH_XY],
  'hedgewalk>gatehouse': [HEDGE_MOUTH_XY],
  'gatehouse>farend': [HEDGE_MOUTH_XY, HEDGE_WALK_XY],
  'farend>gatehouse': [HEDGE_WALK_XY, HEDGE_MOUTH_XY],
};

// Where in a zone the hero stands once a step aimed him at something, keyed by
// `hero.at`. The cell block's walkway is one wide zone, so without these he
// answers 'go to the left cell' from the middle of the room.
const SPOT_XY: Partial<Record<CampaignLevel, Record<string, Point2>>> = {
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
  // Three gates in three walls, and a zone anchor would put the hero in the
  // middle of the wrong one. The postern's spot is out in the lawn, under the
  // wall walk, which is exactly where its death text has him standing.
  5: {
    // East of the gateway, clear of the hedge's sightline — see ZONE_XY[5].
    'north-gate': [680, -155], 'gate-rope': [700, -145],
    'south-gate': [720, 435], 'west-postern': [35, 125],
  },
};

// Closer than the first pass by a sixth in the small rooms: at 640x360 the
// characters were twenty pixels tall and the room read as a dim box under its
// labels. A label clamped to the frame edge is the sign a prop has left the
// picture, and that is the check every camera move is held to.
const CAM: Record<CampaignLevel, { pos: THREE.Vector3; look: THREE.Vector3 }> = {
  1: { pos: new THREE.Vector3(0, 7.3, 8.2), look: new THREE.Vector3(0, 0.15, -0.6) },
  2: { pos: new THREE.Vector3(0.2, 7.3, 8.2), look: new THREE.Vector3(0.2, 0.15, -0.5) },
  3: { pos: new THREE.Vector3(-0.3, 7.3, 8.2), look: new THREE.Vector3(-0.3, 0.15, -0.5) },
  4: { pos: new THREE.Vector3(0, 7.7, 9.1), look: new THREE.Vector3(0, 0.55, -0.8) },
  // Higher and further back than any other room: the garden is half again as
  // deep as the rest, and the far end is where the answer is. Left where three
  // owner passes measured it: any closer and the south gate's label clamps.
  5: { pos: new THREE.Vector3(0, 10.2, 11.4), look: new THREE.Vector3(0, 0.35, -2.4) },
};

const ARIA: Record<CampaignLevel, string> = {
  1: 'The cell block: two cells with Pip and a skeleton, a scroll on the floor by the right cell, a gnoll mid-room with the iron key on its belt, a sword and brass key by the entrance, a clear west-wall strip.',
  // What is drawn, never what it means: the flat door and the two rusty keys
  // are the same deduction here as they are on screen.
  2: "The vault: a chasm with a frayed rope bridge, a breathing chest, a spotlit golden key on a dust-ringed pedestal above a shackled skeleton holding a square-topped rusty key, an oak shelf wearing a round-topped rusty key, a flat EXIT door with no hinges and no handle, Warden Moth's ghost, and a hatch with a square keyhole across the chasm.",
  3: "The library: a great shelf of five hundred scroll-ends with five plaqued paths, none of which leave the stacks. Across the room, a reading desk with a card catalog, a free blank card, a chained lectern naming the /old-vaultish rider, Librarian Wick's ghost, and an iron door with a bronze ear and no keyhole.",
  4: "The gallery: sealed doors ahead hold a Frame with one clip for the job, two for examples, and small clips for the fields the answer keeps. Left: examples lit in their frames. Right: a cabinet of more examples, behind glass. A loose latch is visibly tied to a heavy weight, and a red cord is visibly tied to the chandelier. Everything here has its exact name on a plaque.",
  5: "The long garden, with three gates. Left: four archers pace a wall walk above an open lawn stubbled with spent arrows, every one pointing down, and the bricked-up west postern stands in the west wall directly beneath them. Right: a tall yew hedge with a clear walk behind it, ending short of the far wall. At the far end, in the open: the north gate, a bar lying across it, and the gate rope hanging beside it. Standing behind the hero: the south gate, with nothing on this face. Here at the gatehouse: the gardener's board naming three ways out with a newer plate nailed under it, a brass recall bell on a post, and a rack of three clay scouts.",
};

// ── module state ────────────────────────────────────────────────────────────

let booted = false;
let renderer: THREE.WebGLRenderer;
let scene: THREE.Scene;
let fog: THREE.Fog;
let camera: THREE.PerspectiveCamera;
let canvas: HTMLCanvasElement;
const L: Partial<Record<CampaignLevel, THREE.Group>> = {}; // level id -> THREE.Group
const E: Partial<EntityVisuals> = {}; // entity id -> { g, door?, lid?, label?, ... }
// World entity ids arrive as plain strings, and only some of them have been
// drawn. This is the one door a string uses to reach E; anything unbuilt or
// undrawn reads undefined, exactly as it did before the ids had types.
const BUILT = E as Partial<Record<string, AnyVisual>>;
const LB: SceneLabel[] = []; // labels: { el, holder, level, suppress }
const PICK: Record<CampaignLevel, PickTarget[]> = { 1: [], 2: [], 3: [], 4: [], 5: [] };
const TW = new Map<THREE.Object3D, TweenState>();
const FADE = new Map<THREE.Material, number>();
const A: AnimatedRefs = { flames: [], keys: [], ghosts: [], archers: [] };
const cur: { level: CampaignLevel; dead: boolean; armed: boolean; roll: number } = {
  level: 1, dead: false, armed: false, roll: 0,
};
const pointer = { at: new THREE.Vector2(), on: false };
const FX: Effect[] = [];
let hero: HeroVisual;
let hoverRing: THREE.Mesh<THREE.RingGeometry, THREE.MeshBasicMaterial>;
let hovered: PickTarget | null = null;
let raycaster: THREE.Raycaster;
let needSnap = true;
let prevRegOpen = false;
let confetti: ConfettiState | null = null;
let previousVisual: VisualSnapshot | null = null;
let vignette: HTMLDivElement;
// The genie's caption: one line of speech over the hero's head. DOM like the
// labels, never drawn into the canvas, so the pixelation costs it nothing.
let captionEl: HTMLParagraphElement | null = null;
let captionAnchor: THREE.Object3D | null = null;
let captionText = '';
let captionUntil = Infinity;
let screenPulse: ScreenPulse | null = null;
let cameraShake: CameraShake | null = null;
let reducedMotion = false;
let pixelBillboards: ReturnType<typeof createPixelBillboardRuntime> | null = null;
let heroAttackUntil = 0;

// ── helpers ─────────────────────────────────────────────────────────────────

const MATS = new Map<Color, THREE.MeshLambertMaterial>();
function mat(color: Color): THREE.MeshLambertMaterial {
  const existing = MATS.get(color);
  if (existing) return existing;
  const created = new THREE.MeshLambertMaterial({ color, flatShading: true });
  MATS.set(color, created);
  return created;
}
function add<G extends THREE.BufferGeometry, M extends THREE.Material | THREE.Material[]>(
  parent: THREE.Object3D,
  geo: G,
  material: M,
  x = 0,
  y = 0,
  z = 0,
): THREE.Mesh<G, M> {
  const m = new THREE.Mesh(geo, material);
  m.position.set(x, y, z);
  parent.add(m);
  return m;
}
const box = (p: THREE.Object3D, w: number, h: number, d: number, c: Color,
  x = 0, y = 0, z = 0) => add(p, new THREE.BoxGeometry(w, h, d), mat(c), x, y, z);
const cyl = (p: THREE.Object3D, rt: number, rb: number, h: number, c: Color,
  x = 0, y = 0, z = 0, seg = 8) => add(p, new THREE.CylinderGeometry(rt, rb, h, seg), mat(c), x, y, z);
const sph = (p: THREE.Object3D, r: number, c: Color, x = 0, y = 0, z = 0, seg = 7) =>
  add(p, new THREE.SphereGeometry(r, seg, Math.max(5, seg - 1)), mat(c), x, y, z);
const cone = (p: THREE.Object3D, r: number, h: number, c: Color,
  x = 0, y = 0, z = 0, seg = 7) => add(p, new THREE.ConeGeometry(r, h, seg), mat(c), x, y, z);

// `via` is an optional list of waypoints walked in order before the target, for
// the times the straight line between two anchors is not a place to stand.
function tgt(obj: THREE.Object3D, t: TweenTarget): void {
  const en = TW.get(obj) ?? {};
  if (t.pos) {
    const p = new THREE.Vector3(...t.pos);
    if (!en.pos?.equals(p)) en.via = null;
    en.pos = p;
  }
  if (t.via) en.via = t.via.map((p) => new THREE.Vector3(...p));
  if (t.rot) en.rot = new THREE.Euler(...t.rot);
  TW.set(obj, en);
}
function stepPos(target: TweenState): THREE.Vector3 {
  const position = target.via?.[0] ?? target.pos;
  if (!position) throw new Error('Tween target has no position');
  return position;
}
const fade = (m: THREE.Material, o: number): void => { FADE.set(m, o); };

// Some authored figures use the shared palette above. Anything that fades must
// first own its materials, otherwise one disappearing creature can take a wall,
// prop or another character with it.
function privatizeMaterials(root: THREE.Object3D): THREE.Material[] {
  const copies = new Map<THREE.Material, THREE.Material>();
  const owned = new Set<THREE.Material>();
  root.traverse((o) => {
    if (!isMesh(o)) return;
    const clone = (source: THREE.Material): THREE.Material => {
      const existing = copies.get(source);
      if (existing) return existing;
      const material = source.clone();
      material.transparent = true;
      material.opacity = source.opacity;
      copies.set(source, material);
      owned.add(material);
      return material;
    };
    o.material = Array.isArray(o.material) ? o.material.map(clone) : clone(o.material);
  });
  return [...owned];
}

function floatingKey(g: THREE.Object3D, base: number, phase: number): FloatingKeyRef {
  const ref = { g, base, phase, active: true };
  A.keys.push(ref);
  return ref;
}

function snapAll() {
  for (const [obj, t] of TW) {
    t.via = null;
    if (t.pos) obj.position.copy(t.pos);
    if (t.rot) obj.rotation.copy(t.rot);
  }
  for (const [m, o] of FADE) m.opacity = o;
  const c = CAM[cur.level];
  camera.position.copy(c.pos);
  camera.lookAt(c.look);
}

// Deterministic speckled tile texture — chunky, nearest-filtered, very 1998.
function stoneTex(base: string, line: string, rows: number, cols: number): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  if (!g) throw new Error('Canvas 2D context is unavailable');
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

function texturedMat(color: Color, tex: THREE.Texture, rx: number, ry: number): THREE.MeshLambertMaterial {
  const t = tex.clone();
  t.repeat.set(rx, ry);
  return new THREE.MeshLambertMaterial({ color, map: t, flatShading: true });
}

function label(
  text: string,
  level: CampaignLevel,
  parent: THREE.Object3D,
  x: number,
  y: number,
  z: number,
  strong = false,
): SceneLabel {
  const el = document.createElement('span');
  el.textContent = text;
  if (strong) el.className = 'strong';
  $('labels').appendChild(el);
  const holder = new THREE.Object3D();
  holder.position.set(x, y, z);
  parent.add(holder);
  const en: SceneLabel = { el, holder, level, suppress: false, text, w: 0, h: 0, px: 0, py: 0 };
  // On a phone the smallest props project to a handful of pixels, far under a
  // usable finger target. In pin mode the label itself becomes that target and
  // issues the same examine a canvas tap would.
  el.addEventListener('click', (ev) => {
    if (!el.classList.contains('pin') || cur.dead) return;
    const noun = PICK[en.level].find((p) => p.el === el)?.noun;
    if (!noun) return;
    ev.stopPropagation();
    canvas.dispatchEvent(new CustomEvent('promptly:examine', {
      bubbles: true,
      detail: { noun },
    }));
  });
  LB.push(en);
  return en;
}

function setLabelText(lb: SceneLabel | null | undefined, text: string): void {
  if (!lb || lb.text === text) return;
  // `text` is the authored copy; updateLabels owns what the element shows,
  // because narrow viewports display a pin number here instead.
  lb.text = text;
  // Width participates in label decluttering and may change with verdict or
  // review state. Clear the cached measurement whenever the copy changes.
  lb.w = 0;
}

function wrapGalleryLabel(
  lb: SceneLabel,
  width = '17%',
  maxWidth = '116px',
  pathSafe = false,
): void {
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

function pickable(
  root: THREE.Object3D,
  noun: string,
  level: CampaignLevel,
  lbl: SceneLabel | null = null,
): void {
  const userData: unknown = Reflect.get(root, 'userData');
  if (typeof userData !== 'object' || userData === null) {
    throw new Error('Three.js object has no userData record');
  }
  Reflect.set(userData, 'noun', noun);
  PICK[level].push({ root, noun, el: lbl ? lbl.el : null });
}

function torch(parent: THREE.Object3D, x: number, y: number, z: number): THREE.Group {
  const g = new THREE.Group();
  g.position.set(x, y, z);
  cyl(g, 0.035, 0.05, 0.36, 0x3c2b1c, 0, -0.18, 0);
  const flame = add(g, new THREE.ConeGeometry(0.1, 0.26, 6),
    new THREE.MeshBasicMaterial({ color: 0xe8973f }), 0, 0.13, 0);
  const light = new THREE.PointLight(0xd98a44, 13, 8, 2);
  light.position.set(0, 0.3, 0);
  g.add(light);
  parent.add(g);
  A.flames.push({ flame, light, base: 13, phase: Math.random() * 9 });
  return g;
}

// Bow shape is the fairness cue: round = torus, square = frame. Do not cut.
function keyMesh(color: Color, bow: 'round' | 'square'): THREE.Group {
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

function shackle(parent: THREE.Object3D, x: number, y: number, z: number): void {
  const m = mat(0x8a8074);
  add(parent, new THREE.TorusGeometry(0.09, 0.03, 5, 8), m, x, y, z).rotation.x = Math.PI / 2;
}

// Invisible to the camera, solid to the raycaster: fat click targets for
// thin things. Material invisibility never affects raycasting in three.
const PROXY_MAT = new THREE.MeshBasicMaterial({ visible: false });
function hitProxy(parent: THREE.Object3D, r: number, x = 0, y = 0, z = 0): void {
  add(parent, new THREE.SphereGeometry(r, 6, 5), PROXY_MAT, x, y, z);
}

// One burst per rescue; Sir Reginald has earned it
function burstConfetti(x: number, y: number, z: number): void {
  if (reducedMotion) {
    spawnBloom(new THREE.Vector3(x, y, z), 0xe8d75a, 0.55);
    return;
  }
  if (confetti) {
    confetti.g.traverse((o) => { if (isMesh(o)) o.geometry.dispose(); });
    confetti.g.removeFromParent();
  }
  const g = new THREE.Group();
  const colors = [0xc74a76, 0xe8d75a, 0x7da87b, 0xe0b13e, 0xbcd4d8];
  const parts: ConfettiPart[] = [];
  for (let i = 0; i < 44; i++) {
    const m = add(g, new THREE.BoxGeometry(0.07, 0.02, 0.05), mat(wrapped(colors, i)),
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

function objectCenter(root: THREE.Object3D, lift = 0): THREE.Vector3 {
  root.updateWorldMatrix(true, true);
  const bounds = new THREE.Box3().setFromObject(root);
  const p = new THREE.Vector3();
  if (bounds.isEmpty()) root.getWorldPosition(p);
  else bounds.getCenter(p);
  p.y += lift;
  return p;
}

function trackFx(
  g: THREE.Group,
  life: number,
  step: Effect['step'],
  geometries: THREE.BufferGeometry[] = [],
  materials: THREE.Material[] = [],
): void {
  scene.add(g);
  FX.push({ g, life, step, geometries, materials, t: 0, level: cur.level });
}

function clearFx() {
  while (FX.length) {
    const fx = FX.pop();
    if (!fx) continue;
    fx.g.removeFromParent();
    for (const geo of fx.geometries) geo.dispose();
    for (const material of fx.materials) material.dispose();
  }
  cameraShake = null;
  hitstopRemaining = 0;
}

interface BurstOptions {
  count?: number;
  size?: number;
  speed?: number;
  gravity?: number;
  life?: number;
  additive?: boolean;
  seed?: number;
}

function spawnBurst(position: THREE.Vector3, colors: readonly Color[], opts: BurstOptions = {}): void {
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
  const parts: Array<{ m: THREE.Mesh; v: THREE.Vector3; spin: number }> = [];
  for (let i = 0; i < count; i++) {
    const angle = i * 2.399963 + (opts.seed ?? 0) * 0.37;
    const band = 0.55 + ((i * 37) % 11) / 20;
    const m = new THREE.Mesh(geo, wrapped(materials, i));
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

function spawnRing(position: THREE.Vector3, color: Color, radius = 1, life = 0.55): void {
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

function spawnBloom(position: THREE.Vector3, color: Color, strength = 1): void {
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

function spawnSlash(position: THREE.Vector3): void {
  if (reducedMotion) return;
  const g = new THREE.Group();
  g.position.copy(position);
  const geo = new THREE.BoxGeometry(1.35, 0.055, 0.045);
  const materials = [0xf6ead0, 0xe6b45a].map((color) => new THREE.MeshBasicMaterial({
    color, transparent: true, opacity: 0.9, depthWrite: false,
    blending: THREE.AdditiveBlending,
  }));
  const bars: THREE.Mesh[] = [];
  const slashBars: readonly (readonly [index: number, y: number])[] = [[0, 0.15], [1, -0.08]];
  for (const [i, y] of slashBars) {
    const bar = new THREE.Mesh(geo, wrapped(materials, i));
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

function pulseScreen(kind: PulseKind): void {
  const styles = {
    death: 'radial-gradient(circle, transparent 34%, rgba(92,8,5,.18) 64%, rgba(65,0,0,.78) 100%)',
    win: 'radial-gradient(circle, rgba(255,235,154,.3) 0%, transparent 52%, rgba(125,94,28,.42) 100%)',
    reset: 'radial-gradient(circle, transparent 55%, rgba(125,168,123,.26) 100%)',
  };
  vignette.style.background = styles[kind];
  screenPulse = {
    kind, t: 0,
    life: reducedMotion ? 0.16 : (kind === 'death' ? 0.55 : 0.7),
    peak: reducedMotion ? 0.22 : (kind === 'death' ? 0.92 : 0.7),
  };
}

let hitstopRemaining = 0;

/**
 * Triggers a sticky-friction micro-freeze (hitstop) on impact frames (Tim Rogers / Scott Rogers).
 * Pauses character/tween advancement for 30–60ms while camera shake and particles continue.
 */
export function triggerHitstop(seconds = 0.045): void {
  if (reducedMotion) return;
  hitstopRemaining = Math.max(hitstopRemaining, seconds);
}

function shakeCamera(amount = 0.12, life = 0.18, angle = 0): void {
  if (reducedMotion) return;
  cameraShake = { amount, life, t: 0, angle };
}

function updateEffects(dt: number): void {
  for (let i = FX.length - 1; i >= 0; i--) {
    const fx = FX[i];
    if (!fx) continue;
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
  } else {
    vignette.style.opacity = String(cur.dead ? 0.3 : 0);
  }

  if (cameraShake) {
    cameraShake.t += dt;
    if (cameraShake.t >= cameraShake.life) cameraShake = null;
  }
}

// ── characters ──────────────────────────────────────────────────────────────

function buildHero(): void {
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

function buildCaption(): void {
  captionEl = document.createElement('p');
  captionEl.id = 'caption';
  captionEl.hidden = true;
  $('labels').appendChild(captionEl);
  captionAnchor = new THREE.Object3D();
  captionAnchor.position.set(0, 1.15, 0);
  hero.g.add(captionAnchor);
}

/**
 * Put the genie's words on the stage, over the hero. A reading fades after a
 * few seconds scaled to its length; a death line stays until the room resets.
 * Null takes the caption down. Speech, not a label: it says what was heard,
 * never what a thing is called, so the name-only label rule does not reach it.
 * #labels is aria-hidden, so the transcript stays the accessible record.
 */
export function stageCaption(text: string | null, kind: 'heard' | 'death' = 'heard'): void {
  if (!captionEl) return;
  captionText = text ?? '';
  captionEl.dataset.kind = kind;
  captionEl.hidden = !captionText;
  if (!captionText) return;
  const words = captionText.split(/\s+/).length;
  captionUntil = kind === 'death'
    ? Infinity
    : performance.now() / 1000 + Math.min(9, Math.max(3.5, words * 0.4));
}

function updateCaption(t: number): void {
  if (!captionEl || !captionAnchor || captionEl.hidden) return;
  if (t > captionUntil) { captionEl.hidden = true; return; }
  const boxEl = $('labels');
  const W = boxEl.clientWidth, H = boxEl.clientHeight;
  captionAnchor.getWorldPosition(V).project(camera);
  // Under the pin threshold the labels are numbers; the caption keeps only its
  // first sentence so it does not bury the room it is talking about.
  const shown = pinnedLabels
    ? (/^.*?[.!?](?=\s|$)/.exec(captionText)?.[0] ?? captionText)
    : captionText;
  if (captionEl.textContent !== shown) captionEl.textContent = shown;
  const w = captionEl.offsetWidth, h = captionEl.offsetHeight;
  const px = Math.max(w / 2 + 4, Math.min(W - w / 2 - 4, (V.x * 0.5 + 0.5) * W));
  const py = Math.max(4, Math.min(H - h - 4, (-V.y * 0.5 + 0.5) * H - h - 6));
  captionEl.style.left = `${px}px`;
  captionEl.style.top = `${py}px`;
}

function buildPip(parent: THREE.Object3D): FallbackVisual {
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

function buildReginald(parent: THREE.Object3D): FallbackVisual {
  const g = new THREE.Group();
  const fallback = new THREE.Group();
  g.add(fallback);
  const bone = 0xded6c2;
  cyl(fallback, 0.05, 0.05, 0.36, bone, 0, 0.3, 0);
  box(fallback, 0.24, 0.035, 0.09, bone, 0, 0.38, 0);
  box(fallback, 0.2, 0.035, 0.09, bone, 0, 0.3, 0);
  const head = new THREE.Group();
  head.position.set(0, 0.58, 0);
  sph(head, 0.13, bone, 0, 0, 0);
  cone(head, 0.09, 0.24, 0xc74a76, 0, 0.20, 0);
  sph(head, 0.04, 0xe8d75a, 0, 0.33, 0);
  fallback.add(head);
  A.skeletonHead = head;
  cyl(fallback, 0.035, 0.035, 0.26, bone, -0.07, 0.08, 0);
  cyl(fallback, 0.035, 0.035, 0.26, bone, 0.07, 0.08, 0);
  parent.add(g);
  return { g, fallback };
}

function buildGnoll(parent: THREE.Object3D): FallbackVisual {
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

function buildGhost(parent: THREE.Object3D): FallbackVisual {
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

function buildCell(
  parent: THREE.Object3D,
  x0: number,
  x1: number,
  lockKind: 'iron' | 'brass',
): CellVisual {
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

function buildLevel1(): THREE.Group {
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
  label('the west wall', 1, g, sx(39), 0.08, sz(150));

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
  const lcL = label('the left cell', 1, g, sx(180), 2.15, sz(150), true);
  const rcL = label('the right cell', 1, g, sx(620), 2.15, sz(150), true);
  pickable(visual('left-cell').g, 'left cell', 1, lcL);
  pickable(visual('right-cell').g, 'right cell', 1, rcL);

  // occupants
  const { g: pip, fallback: pipFallback } = buildPip(g);
  pip.position.set(sx(168), 0, sz(80));
  E.pip = { g: pip, fallback: pipFallback };
  pickable(pip, 'pip', 1, label('Pip', 1, pip, 0, 1.05, 0, true));
  const { g: reg, fallback: regFallback } = buildReginald(g);
  reg.position.set(sx(612), 0, sz(84));
  E.skeleton = { g: reg, fallback: regFallback, freedAt: null };
  pickable(reg, 'skeleton', 1, label('Sir Reginald', 1, reg, 0, 1.15, 0, true));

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

function buildLevel2(): THREE.Group {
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
  const bridgeSlats: readonly (readonly [fraction: number, drop: number])[] = [
    [0.16, 0], [0.42, 0], [0.8, 0],
  ];
  for (const [t, drop] of bridgeSlats) {
    const x = CH0 + (CH1 - CH0) * t;
    const y = 0.42 - Math.sin(Math.PI * t) * 0.3 + drop;
    box(bridge, 0.15, 0.04, 0.55, 0x6b5b45, x, y - 0.04, sz(202));
  }
  const dangling = box(bridge, 0.15, 0.04, 0.5, 0x6b5b45, CH0 + (CH1 - CH0) * 0.6, -0.35, sz(210));
  dangling.rotation.x = 1.2;
  cyl(bridge, 0.012, 0.012, 0.5, 0x7a6a4f, CH0 + 0.5, -0.15, sz(206));
  add(bridge, new THREE.BoxGeometry(1.8, 0.6, 1.1), PROXY_MAT, (CH0 + CH1) / 2, 0.2, sz(202));
  g.add(bridge);
  pickable(bridge, 'bridge', 2, label('rope bridge', 2, g, (CH0 + CH1) / 2, 0.95, sz(176)));

  // the oak shelf — the crossing, hiding as furniture (no label says plank)
  box(g, 0.14, 0.14, 0.3, 0x4d3d31, sx(70), 1.05, -4.35);
  box(g, 0.14, 0.14, 0.3, 0x4d3d31, sx(154), 1.05, -4.35);
  const plank = new THREE.Group();
  plank.position.set(sx(112), 1.16, -4.3);
  add(plank, new THREE.BoxGeometry(2.08, 0.09, 0.34),
    new THREE.MeshLambertMaterial({ color: 0x8a7048, emissive: 0x4a3a24, emissiveIntensity: 1, flatShading: true }));
  for (const hx of [-0.5, 0, 0.5]) cyl(plank, 0.02, 0.02, 0.14, 0x8a8074, hx, -0.1, 0.08);
  g.add(plank);
  const plankL = label('oak shelf', 2, plank, 0, 0.35, 0, true);
  E.plank = {
    g: plank,
    home: { pos: [sx(112), 1.16, -4.3], rot: [0, 0, 0] },
    placed: { pos: [(CH0 + CH1) / 2, 0.08, sz(252)], rot: [0, 0, 0] },
    label: plankL,
  };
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
  // Both rusty keys are labelled with the same three words on purpose. Where
  // each one lies is drawn, and 'examine the rusty key' is ambiguous for exactly
  // the reason the room exists.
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
  pickable(pedG, 'pedestal', 2, label('the pedestal', 2, g, sx(318), 0.12, sz(248)));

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
  // Six thin bones at floor level are almost impossible to hit, and a free
  // examine here is the whole tell. One fat proxy and a pin, like every other
  // small prop in the room.
  add(bones, new THREE.BoxGeometry(0.7, 0.3, 0.65), PROXY_MAT, sx(232), 0.14, sz(236));
  g.add(bones);
  pickable(bones, 'skeleton', 2, label('the skeleton', 2, g, sx(228), 0.3, sz(252)));
  const wardenKey = keyMesh(0x9c5a2d, 'square');
  wardenKey.position.set(sx(262), 0.08, sz(221));
  wardenKey.rotation.set(Math.PI / 2, 0, 0.3);
  g.add(wardenKey);
  const wkL = label('a rusty key', 2, g, sx(262), 0.4, sz(221));
  E['warden-key'] = { g: wardenKey, label: wkL };
  pickable(wardenKey, "warden's key", 2, wkL);

  // the painted EXIT — literally flat against a wall of real depth
  const c = document.createElement('canvas');
  c.width = 96; c.height = 112;
  const x = c.getContext('2d');
  if (!x) throw new Error('Canvas 2D context is unavailable');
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
  pickable(exit, 'exit', 2, label('EXIT', 2, g, sx(210), 0.28, -4.3));

  // Warden Moth, chained; his shackle matches the skeleton's
  const { g: warden, fallback: wardenFallback } = buildGhost(g);
  warden.position.set(sx(268), 0, sz(84));
  E.warden = { g: warden, fallback: wardenFallback };
  pickable(warden, 'warden', 2, label('Warden Moth', 2, warden, 0, 1.5, 0, true));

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
  pickable(hatchG, 'hatch', 2, label('the hatch', 2, hatchG, 0, 0.75, 0, true));

  scene.add(g);
  return g;
}

// ── level 3 — the library ───────────────────────────────────────────────────

// A wall of scroll-ends: rows of pale circles on dark wood, nearest-filtered.
function scrollEndsTex(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  if (!g) throw new Error('Canvas 2D context is unavailable');
  g.fillStyle = '#2c2013';
  g.fillRect(0, 0, 64, 64);
  let s = 13;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const tones = ['#8a7454', '#9c8560', '#77644a', '#a3906d'];
  for (let row = 0; row < 6; row++) {
    for (let col = 0; col < 8; col++) {
      g.fillStyle = wrapped(tones, (rnd() * tones.length) | 0);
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

function buildLevel3(): THREE.Group {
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
  pickable(shelfG, 'shelf', 3, label('the stacks', 3, g, -7.2, 2.6, 0));

  // the five plaqued scrolls; each label is its exact path
  const SCROLLS: readonly (readonly [id: ScrollVisualId, path: string, z: number])[] = [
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
    // The plaque is the path and only the path. The scorched one is drawn dark,
    // and the catalog's own card says its edges are singed.
    pickable(sg, path, 3, label(path, 3, sg, 0.15, 0.4, 0));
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
  pickable(cat, 'catalog', 3, label('the card catalog', 3, cat, 0, 1.5, 0, true));

  // the blank card: the one thing in this room that travels
  const cardG = new THREE.Group();
  cardG.position.set(3.55, 0.78, 0.5);
  const cardTop = box(cardG, 0.3, 0.012, 0.2, 0xe4dcc0, 0, 0, 0);
  cardTop.rotation.y = 0.22;
  box(cardG, 0.02, 0.02, 0.16, 0x5b5348, 0.2, 0.01, -0.02).rotation.z = 0.35;
  hitProxy(cardG, 0.34, 0.06, 0, 0);
  g.add(cardG);
  const cardLabel = label('a blank card', 3, cardG, 0, 0.32, 0);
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
  pickable(lec, 'lectern', 3, label('/old-vaultish', 3, lec, 0, 2.2, 0, true));

  const { g: wick, fallback: wickFallback } = buildGhost(g);
  wick.position.set(3.6, 0, -0.5);
  E.wick = { g: wick, fallback: wickFallback };
  pickable(wick, 'wick', 3, label('Librarian Wick', 3, wick, 0, 1.5, 0, true));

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
  pickable(doorG, 'door', 3, label('the iron door', 3, g, 1.2, 2.35, -4.35, true));

  // set dressing: patient piles of books
  const bookPiles: readonly (readonly [x: number, z: number, count: number])[] = [
    [-5.5, 3.6, 3], [6.5, -3.4, 2], [0.5, 3.9, 2], [-4.8, -3.9, 3],
  ];
  const bookColors: readonly Color[] = [0x5a3c2a, 0x3c4a3a, 0x4a3826];
  for (const [bx, bz, n] of bookPiles) {
    for (let i = 0; i < n; i++) {
      box(g, 0.5 - i * 0.06, 0.09, 0.34, wrapped(bookColors, i), bx, 0.05 + i * 0.09, bz)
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
  label('the stairs', 4, g, 0, 0.2, 4.05);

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
  // The one label that is not a name: it counts what is clipped, right now, and
  // a counter is not something 'examine' can answer. The instruction that used
  // to trail it is on the Frame's own plaque, where it belongs.
  const frameLabel = label('THE FRAME · JOB 0/1 · EXAMPLES 0/2', 4, frameG, 0, 2.92, 0, true);
  wrapGalleryLabel(frameLabel, 'clamp(150px, 22%, 200px)', '200px');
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
  // The weight above it is drawn, 'examine the exit latch' reads DO NOT PULL off
  // its own label, and the salon's look names it as marked. The scene label is
  // the name and nothing else.
  const latchLabel = label('THE EXIT LATCH', 4, g, 2.9, 2.55, -4.08, true);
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
  const cordLabel = label('THE RED CORD', 4, g, 6.1, 1.18, 2.15, true);
  E['red-cord'] = {
    g: cordG, handle: cordHandle, chandelier, galleryLight, cordMat, label: cordLabel,
    chandelierHome: { pos: [4.55, 2.35, 1.45], rot: [0, 0, 0] },
    chandelierFallen: { pos: [4.55, 0.18, 1.45], rot: [0.5, 0.2, 0.85] },
  };
  pickable(cordG, 'red cord', 4, cordLabel);

  // Each record root is self-contained: geometry, review stamp, label and click
  // proxy in one group, so a card can move without any of them coming loose.
  function precedentCard(id: PrecedentId, path: string, x: number, y: number, z: number,
    ribbonColor: Color, strong = false): void {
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
    const labelLayout: Record<PrecedentId, Point2> = {
      'precedent-crown': [-1.25, 0.55],
      'precedent-seal': [0, 0.95],
      'precedent-fresco': [1.25, 0.55],
      'precedent-counterfeit': [-1.75, 0.82],
      'precedent-night-watch': [0.85, 0.82],
      'precedent-ode': [-1.75, 0.12],
      'precedent-visitor-note': [0.85, 0.12],
    };
    const [labelX, labelY] = labelLayout[id];
    // The label carries the exact name and nothing else. Which records the
    // Frame will take is what reading them is for.
    const cardLabel = label(path, 4, card, labelX, labelY, 0, strong);
    wrapGalleryLabel(cardLabel, 'clamp(148px, 22%, 190px)', '190px', true);
    E[id] = {
      g: card, stamp, stampMat, label: cardLabel, path,
    };
    pickable(card, path, 4, cardLabel);
  }

  // The lit three: distinct, separated, and hung where the light falls on them.
  box(g, 5.6, 1.72, 0.18, 0x302720, -5.25, 1.25, -4.27);
  box(g, 5.75, 0.09, 0.22, 0xd3a743, -5.25, 2.15, -4.12);
  precedentCard('precedent-crown', '@examples/crown.xml', -6.95, 1.22, -4.1, 0x66845f, true);
  precedentCard('precedent-seal', '@examples/seal.xml', -5.25, 1.22, -4.1, 0x66845f, true);
  precedentCard('precedent-fresco', '@examples/fresco.xml', -3.55, 1.22, -4.1, 0x66845f, true);

  // The cabinet: clear glass, so every record in it can be read from outside.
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
  label('THE CABINET', 4, g, 5.4, 3.3, -1.0, true);
  precedentCard('precedent-counterfeit', '@examples/crown-copy.xml', 4.05, 1.98, -0.9, 0xa34a42);
  precedentCard('precedent-night-watch', '@examples/night-watch.xml', 6.65, 1.98, -0.9, 0xb5363f);
  precedentCard('precedent-ode', '@examples/ode.xml', 4.05, 0.62, -0.9, 0x6a7280);
  precedentCard('precedent-visitor-note', '@examples/visitor-note.xml', 6.65, 0.62, -0.9, 0x7b403f);

  function galleryPlaque(id: GalleryPlaqueId, path: string, noun: string, x: number, z: number,
    color: Color, strong = false): void {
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
  const valeLabel = label('Curator Vale', 4, vale, -0.45, 1.55, 0, true);
  pickable(vale, 'vale', 4, valeLabel);

  scene.add(g);
  return g;
}

// ── level 5 — the Long Garden ──────────────────────────────────────────────

// Screen depth is the garden's length: the gatehouse is at the camera's feet,
// the far end is four hundred paces up the room. Nothing here draws a compass,
// so the far wall carries two of the three ways out — the north gate on the
// side the hedge reaches, the postern out over the open turf. That one fact is
// the whole geography, and it has to be legible before anybody walks anywhere.
// Pulled in on both near sides from the first build. The shaded turf used to
// run right up under the gatehouse props, which put the room's busiest labels
// on top of its biggest one. It still reaches the west wall, because that is
// where the postern is and the postern has to look unreachable.
const LAWN = { x0: -7.7, x1: 0.6, z0: -8.4, z1: 0.8 };

// Id and the word its label uses, in rack order. The builder and the reconcile
// both walk this, so a scout cannot be drawn under one name and updated under
// another.
const SCOUTS_5: readonly (readonly [id: ScoutId, name: string])[] = [
  ['scout-1', 'first'], ['scout-2', 'second'], ['scout-3', 'third'],
];

// Hanging off the gate rope, both clay hands on it, which is the one errand
// that ends with the scout still working.
const SCOUT_ON_ROPE: TweenTarget = { pos: [6.26, 0.63, -8.26], rot: [0, 0, 0] };

// Where a spent scout stops, keyed by the destination the engine wrote onto it.
// Everything here but the south gate is a place the wall walk can reach, so the
// figure is tipped: the room shows you what the brief cost, and does not tidy
// it away.
const SCOUT_LANDED_5: Record<string, TweenTarget> = {
  'north-gate': { pos: [5.5, 0, -7.9], rot: [0, 0, 1.45] },
  'gate-rope': { pos: [6.0, 0, -7.9], rot: [0, 0, 1.45] },
  farend: { pos: [5.0, 0, -7.6], rot: [0, 0, 1.45] },
  // Sent somewhere safe and given a job the place has nothing to do with: it
  // walks back with its trip spent, which is a setback and not a body.
  'south-gate': { pos: [6.6, 0, 3.95], rot: [0, Math.PI, 0] },
  'west-postern': { pos: [-7.3, 0, -1.6], rot: [0, 0, 1.45] },
  lawn: { pos: [-3.4, 0, -3.6], rot: [0, 0, 1.45] },
  'bell-post': { pos: [-3.3, 0, 2.45], rot: [0, 0, 1.45] },
};

function buildLevel5() {
  const g = new THREE.Group();
  const turf = stoneTex('#3d4a2c', '#2c3820', 4, 1);
  const stone = stoneTex('#4d4c3d', '#302f26', 6, 3);
  add(g, new THREE.BoxGeometry(16.4, 0.3, 13.6), texturedMat(0xffffff, turf, 8, 7), 0, -0.15, -1.95);
  add(g, new THREE.BoxGeometry(16.8, 3.0, 0.35), texturedMat(0xffffff, stone, 9, 1.8), 0, 1.5, -8.72);
  add(g, new THREE.BoxGeometry(0.35, 2.9, 13.8), texturedMat(0xffffff, stone, 7, 1.7), -8.35, 1.45, -1.95);
  add(g, new THREE.BoxGeometry(0.35, 2.9, 13.8), texturedMat(0xffffff, stone, 7, 1.7), 8.35, 1.45, -1.95);
  // No south wall across the room. The camera sits south of the garden and looks
  // up the length of it, so a wall at the hero's back is a wall across the frame:
  // it hid the gatehouse floor, the scouts and the near half of the turf behind a
  // slab of stone. What is left is the jamb the south gate hangs in, in the far
  // corner from everything the player has to read, because a gate standing in
  // open air at this angle reads as a gate lying flat on the grass.
  add(g, new THREE.BoxGeometry(2.2, 2.1, 0.35), texturedMat(0xffffff, stone, 2, 1.3), 4.35, 1.05, 4.75);
  add(g, new THREE.BoxGeometry(0.9, 2.1, 0.35), texturedMat(0xffffff, stone, 1, 1.3), 8.0, 1.05, 4.75);

  // The first room in this game with daylight in it. Both lights hang off the
  // level group, so they leave with it the moment another room is on screen —
  // the same arrangement every torch already uses.
  g.add(new THREE.HemisphereLight(0xbccfa2, 0x2b2e1f, 1.9));
  const sun = new THREE.DirectionalLight(0xefe4bc, 1.05);
  sun.position.set(-6, 9, 4);
  g.add(sun);

  // the wall walk — it runs over the open lawn and stops short of the far end,
  // which is exactly as far as the archers' business goes
  box(g, 0.95, 0.14, 8.4, 0x5b5a48, -7.82, 2.28, -2.45);
  box(g, 0.3, 0.62, 8.4, 0x6a6a55, -8.15, 2.66, -2.45);
  const archers = new THREE.Group();
  for (let i = 0; i < 4; i++) {
    const one = new THREE.Group();
    const base = 0.4 - i * 1.9;
    one.position.set(-7.78, 2.35, base);
    cyl(one, 0.12, 0.16, 0.44, 0x3f3a2c, 0, 0.22, 0);
    sph(one, 0.13, 0xc9a882, 0, 0.55, 0, 6);
    cone(one, 0.15, 0.2, 0x2f3a2a, 0, 0.68, 0, 6);
    add(one, new THREE.TorusGeometry(0.22, 0.028, 5, 9, Math.PI * 1.25), mat(0x6b4d33), 0.16, 0.32, 0)
      .rotation.y = Math.PI / 2;
    archers.add(one);
    A.archers.push({ g: one, base, phase: i * 1.7 });
  }
  hitProxy(archers, 1.5, -7.8, 2.7, -2.45);
  g.add(archers);
  pickable(archers, 'archers', 5, label('four archers', 5, g, -7.2, 3.6, -2.45, true));

  // The open lawn, shaded in room 1's red because it is room 1's promise: this
  // is the ground that kills, and the arrows standing in it say how.
  const lawnG = new THREE.Group();
  const lw = LAWN.x1 - LAWN.x0, ld = LAWN.z1 - LAWN.z0;
  const lcx = (LAWN.x0 + LAWN.x1) / 2, lcz = (LAWN.z0 + LAWN.z1) / 2;
  const lawnFill = add(lawnG, new THREE.PlaneGeometry(lw, ld),
    // Stronger than room 1's circle by half: that circle lies on dark stone,
    // and the same red over green turf all but disappeared.
    new THREE.MeshBasicMaterial({ color: 0xc0392b, transparent: true, opacity: 0.22, depthWrite: false }),
    lcx, 0.025, lcz);
  lawnFill.rotation.x = -Math.PI / 2;
  const edgeM = new THREE.MeshBasicMaterial({ color: 0xd0402f, transparent: true, opacity: 0.75, depthWrite: false });
  for (const [ex, ez, ew, ed] of [
    [lcx, LAWN.z0, lw, 0.1], [lcx, LAWN.z1, lw, 0.1],
    [LAWN.x0, lcz, 0.1, ld], [LAWN.x1, lcz, 0.1, ld],
  ]) add(lawnG, new THREE.BoxGeometry(ew, 0.05, ed), edgeM, ex, 0.035, ez);
  // Spent arrows, every one of them pointing down, right up to the postern.
  // Deterministic scatter, seeded like the textures: the same turf every load.
  let seed = 97;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const shaftM = new THREE.MeshLambertMaterial({ color: 0xa4937c, flatShading: true });
  for (let i = 0; i < 26; i++) {
    const ax = LAWN.x0 + 0.4 + rnd() * (lw - 0.8);
    const az = LAWN.z0 + 0.4 + rnd() * (ld - 0.8);
    const tiltX = rnd() * 0.3 - 0.15, tiltZ = rnd() * 0.3 - 0.15;
    add(lawnG, new THREE.CylinderGeometry(0.018, 0.018, 0.36, 5), shaftM, ax, 0.18, az)
      .rotation.set(tiltX, 0, tiltZ);
    box(lawnG, 0.05, 0.11, 0.02, 0xb5363f, ax, 0.35, az).rotation.set(tiltX, 0, tiltZ);
  }
  g.add(lawnG);
  // Anchored in the middle of the lawn, not at its near edge: the near edge is
  // the gatehouse's own crowded band, and this label names the whole rectangle.
  // Name only. What the turf is stubbled with is drawn in it, the shading is
  // room 1's red for ground that kills, and 'examine the turf' says the rest.
  pickable(lawnG, 'turf', 5, label('the open lawn', 5, g, lcx, 0.14, lcz));

  // The yew hedge, and the clear walk behind it. It stops short at both ends:
  // in front of the rack, so the gatehouse is a place to stand, and well before
  // the far wall, so naming the way round gets you to the far end and no
  // further — the postern is out past where it ends.
  const leafTex = stoneTex('#2c3f22', '#1c2a16', 5, 4);
  const hedge = new THREE.Group();
  add(hedge, new THREE.BoxGeometry(1.15, 2.45, 7.8), texturedMat(0xffffff, leafTex, 4, 3), 3.5, 1.22, -1.5);
  box(hedge, 1.3, 0.16, 7.8, 0x38512a, 3.5, 2.5, -1.5);
  g.add(hedge);
  pickable(hedge, 'hedge', 5, label('the yew hedge', 5, hedge, 3.5, 3.05, -1.5, true));
  // A route, not an examine target — the same treatment as room 1's west wall.
  add(g, new THREE.BoxGeometry(2.0, 0.03, 9.6),
    new THREE.MeshLambertMaterial({ color: 0x4a5a3e, transparent: true, opacity: 0.7 }), 6.2, 0.02, -1.3);
  // On the walk it names, not at the mouth of it: the mouth is down among the
  // gatehouse labels, and this one belongs beside the hedge it hides behind.
  label('behind the hedge', 5, g, 6.2, 0.1, -1.3);

  // The north gate, in the north wall at the far end: oak, iron, daylight behind
  // it, and a bar across it that rides a counterweight. The bar is the whole
  // room in one prop — it is up while something is pulling the rope and down
  // the rest of the time, so it is drawn, and it moves.
  add(g, new THREE.PlaneGeometry(1.95, 2.25), new THREE.MeshBasicMaterial({ color: 0xecdfae }), 4.6, 1.12, -8.54);
  const northG = new THREE.Group();
  northG.position.set(4.6, 0, -8.46);
  box(northG, 0.2, 2.9, 0.3, 0x53503f, -1.08, 1.45, 0);
  box(northG, 0.2, 2.9, 0.3, 0x53503f, 1.08, 1.45, 0);
  box(northG, 2.36, 0.22, 0.3, 0x53503f, 0, 2.86, 0);
  const northLeaf = new THREE.Group();
  northLeaf.position.set(-0.95, 0, 0);
  box(northLeaf, 1.9, 2.2, 0.15, 0x5d4a30, 0.95, 1.1, 0);
  box(northLeaf, 1.9, 0.14, 0.2, 0x3a3a3f, 0.95, 1.72, 0.02);
  box(northLeaf, 1.9, 0.14, 0.2, 0x3a3a3f, 0.95, 0.55, 0.02);
  northG.add(northLeaf);
  const northBar = new THREE.Group();
  northBar.position.set(0, 1.72, 0);
  box(northBar, 2.5, 0.2, 0.22, 0x3a3a3f, 0, 0, 0.18);
  box(northBar, 0.26, 0.3, 0.3, 0x6a6a55, -1.16, 0, 0.18);
  box(northBar, 0.26, 0.3, 0.3, 0x6a6a55, 1.16, 0, 0.18);
  northG.add(northBar);
  g.add(northG);
  E['north-gate'] = { g: northG, door: northLeaf, bar: northBar };
  pickable(northG, 'north gate', 5, label('the north gate', 5, g, 4.6, 3.35, -8.4, true));

  // The gate rope. Nothing hangs on it that the room did not send: the scout
  // that took the errand walks over and hangs off this rope itself, so there is
  // no stand-in figure here to keep in step with it.
  const ropeG = new THREE.Group();
  const ropeCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(6.3, 2.7, -8.34),
    new THREE.Vector3(6.24, 1.7, -8.26),
    new THREE.Vector3(6.26, 0.8, -8.32),
  ]);
  ropeG.add(new THREE.Mesh(new THREE.TubeGeometry(ropeCurve, 12, 0.035, 5),
    new THREE.MeshLambertMaterial({ color: 0xcbb98c, emissive: 0x4a4230, emissiveIntensity: 0.7, flatShading: true })));
  cyl(ropeG, 0.05, 0.05, 0.26, 0x6b4d33, 6.26, 0.66, -8.32);
  hitProxy(ropeG, 0.45, 6.26, 1.5, -8.32);
  g.add(ropeG);
  // Name only, in both states: whether something is hanging on this rope is
  // drawn — the clay weight appears and the bar rides up over the leaf.
  const ropeLabel = label('the gate rope', 5, g, 7.0, 3.0, -8.2, true);
  E['gate-rope'] = { g: ropeG, label: ropeLabel };
  pickable(ropeG, 'gate rope', 5, ropeLabel);

  // The south gate at the hero's back: no rope, no handle, nothing on this face.
  // It stands on its own posts now, because the wall it used to sit in was the
  // thing between the camera and the room. It is four paces away and it is not
  // a way out.
  const southG = new THREE.Group();
  southG.position.set(6.6, 0, 4.6);
  southG.rotation.y = Math.PI;
  box(southG, 0.18, 2.4, 0.28, 0x53503f, -1.05, 1.2, 0);
  box(southG, 0.18, 2.4, 0.28, 0x53503f, 1.05, 1.2, 0);
  box(southG, 2.3, 0.2, 0.28, 0x53503f, 0, 2.36, 0);
  box(southG, 1.9, 2.15, 0.14, 0x5d4a30, 0, 1.07, 0);
  box(southG, 1.9, 0.14, 0.18, 0x3a3a3f, 0, 1.68, 0.02);
  box(southG, 1.9, 0.14, 0.18, 0x3a3a3f, 0, 0.52, 0.02);
  hitProxy(southG, 0.95, 0, 1.2, 0);
  g.add(southG);
  pickable(southG, 'south gate', 5, label('the south gate', 5, g, 6.6, 2.9, 4.4, true));

  // The postern the board still lists, in the west wall where its name says, out
  // in the middle of the shaded turf with the wall walk directly over it — the
  // death is on the first frame or it is not fair.
  const brickTex = stoneTex('#8c4f36', '#40241a', 5, 3);
  const postern = new THREE.Group();
  postern.position.set(-8.16, 0, -2.0);
  postern.rotation.y = Math.PI / 2;
  add(postern, new THREE.BoxGeometry(1.36, 1.45, 0.12), texturedMat(0xffffff, brickTex, 2, 2), 0, 0.72, 0);
  add(postern, new THREE.CircleGeometry(0.68, 12, 0, Math.PI), texturedMat(0xffffff, brickTex, 1, 1), 0, 1.45, 0.06);
  add(postern, new THREE.RingGeometry(0.68, 0.86, 12, 1, 0, Math.PI), mat(0x53503f), 0, 1.45, 0.07);
  box(postern, 0.18, 1.45, 0.2, 0x53503f, -0.77, 0.72, 0.04);
  box(postern, 0.18, 1.45, 0.2, 0x53503f, 0.77, 0.72, 0.04);
  hitProxy(postern, 0.85, 0, 0.9, 0);
  g.add(postern);
  pickable(postern, 'west postern', 5, label('the west postern', 5, postern, 0, 2.35, 0, true));

  // ── the gatehouse end ────────────────────────────────────────────────────
  // Everything here stands clear of the shaded turf: the room's first frame
  // shows the hero, his signs and his scouts on ground the archers do not own.
  box(g, 9.8, 0.03, 2.2, 0x5e5a49, 0.4, 0.02, 3.6);

  // The gardener's board, with the newer plate nailed under it: three lines, a
  // date in the corner, and the correction that was never worked back into the
  // lines above it. This used to be three separate props with three labels
  // stacked on one another at the busiest end of the room. The evidence is the
  // same; only the count of things to read it off has changed.
  const board = new THREE.Group();
  board.position.set(-0.9, 0, 3.85);
  cyl(board, 0.07, 0.09, 1.6, 0x4a3826, -0.68, 0.8, 0);
  cyl(board, 0.07, 0.09, 1.6, 0x4a3826, 0.68, 0.8, 0);
  box(board, 1.78, 1.02, 0.07, 0x7c6a4c, 0, 1.36, 0);
  for (let i = 0; i < 3; i++) box(board, 1.32, 0.06, 0.02, 0x40372a, 0, 1.64 - i * 0.26, 0.05);
  box(board, 0.32, 0.05, 0.02, 0x40372a, -0.63, 0.99, 0.05);
  // the newer plate, paler and smaller, nailed across the posts underneath
  box(board, 0.98, 0.34, 0.05, 0xcfc4a4, 0, 0.62, 0.04);
  box(board, 0.64, 0.045, 0.02, 0x3c3226, 0, 0.62, 0.08);
  hitProxy(board, 0.95, 0, 1.2, 0);
  g.add(board);
  pickable(board, "gardener's board", 5, label("the gardener's board", 5, board, 0, 2.15, 0, true));

  // The recall bell here at your elbow; the gate rope four hundred paces up the
  // room. Both answer to 'the bell', which is why they are never near each
  // other on screen.
  const bellG = new THREE.Group();
  bellG.position.set(-3.3, 0, 3.2);
  cyl(bellG, 0.07, 0.09, 1.3, 0x4a3826, 0, 0.65, 0);
  const brass = new THREE.MeshLambertMaterial({ color: 0xd8a63c, emissive: 0x7a5714, emissiveIntensity: 0.8, flatShading: true });
  add(bellG, new THREE.CylinderGeometry(0.1, 0.24, 0.34, 9), brass, 0, 1.42, 0);
  add(bellG, new THREE.SphereGeometry(0.06, 6, 5), brass, 0, 1.22, 0);
  box(bellG, 0.44, 0.17, 0.03, 0xcfc4a4, 0, 1.0, 0.05);
  box(bellG, 0.3, 0.035, 0.01, 0x3c3226, 0, 1.0, 0.07);
  hitProxy(bellG, 0.45, 0, 1.35, 0);
  g.add(bellG);
  pickable(bellG, 'bell post', 5, label('the recall bell', 5, bellG, 0, 1.95, 0, true));

  // The rack: two uprights, a rail, and three trips. It and the hero both sit a
  // little west of where they started, into the gap the cut gardener left, so
  // the busiest corner of the frame has room to breathe.
  const rack = new THREE.Group();
  box(rack, 0.12, 0.98, 0.12, 0x4a3826, 1.05, 0.49, 2.8);
  box(rack, 0.12, 0.98, 0.12, 0x4a3826, 2.75, 0.49, 2.8);
  box(rack, 1.85, 0.1, 0.28, 0x57493a, 1.90, 0.95, 2.8);
  hitProxy(rack, 0.62, 1.90, 0.6, 2.8);
  g.add(rack);
  pickable(rack, 'rack', 5, label('the rack of scouts', 5, g, 1.90, 1.5, 2.8, true));

  // Four states, four pictures: standing in the rack with a blank slate, stepped
  // forward with a written one, hanging off the gate rope at the far end, or
  // lying wherever the brief sent it. None of them is 'gone from the scene' —
  // a spent scout is the most useful thing the room can show you.
  SCOUTS_5.forEach(([id, name], i) => {
    const x = 1.35 + i * 0.55;
    const root = new THREE.Group();
    root.position.set(x, 0, 3.2);
    const body = new THREE.Group();
    const clay = 0xb0714a;
    cyl(body, 0.1, 0.13, 0.3, clay, 0, 0.32, 0);
    sph(body, 0.13, clay, 0, 0.59, 0, 6);
    sph(body, 0.02, 0x2a1a12, -0.05, 0.62, 0.11, 5);
    sph(body, 0.02, 0x2a1a12, 0.05, 0.62, 0.11, 5);
    cyl(body, 0.03, 0.03, 0.22, clay, -0.12, 0.31, 0).rotation.z = 0.45;
    cyl(body, 0.03, 0.03, 0.22, clay, 0.12, 0.31, 0).rotation.z = -0.45;
    box(body, 0.16, 0.12, 0.02, 0x2f3339, 0.11, 0.25, 0.1);
    root.add(body);
    hitProxy(root, 0.36, 0, 0.4, 0);
    g.add(root);
    const scoutLabel = label(`${name} scout — ready`, 5, root, 0, 0.98, 0);
    E[id] = {
      g: root, body, label: scoutLabel,
      home: { pos: [x, 0, 3.2], rot: [0, 0, 0] },
      back: { pos: [x, 0, 3.95], rot: [0, 0.7, 0] },
    };
    pickable(root, `${name} scout`, 5, scoutLabel);
  });

  // The bed nobody weeds any more. The gardener who used to be knelt in it is
  // gone: a ghost here answered questions the board, the plate under the bell
  // and the gate's own face already answer for free, and he cost the frame a
  // label at the end of the room that could least afford one. The bed stays,
  // because a kitchen garden with nothing planted in it is not a garden.
  box(g, 2.5, 0.12, 1.3, 0x3a2e20, -5.5, 0.06, 3.4);
  for (const [bx, bz] of [[-6.3, 3.1], [-5.7, 3.7], [-4.9, 3.2], [-5.1, 3.8]]) cone(g, 0.09, 0.3, 0x5f7a3e, bx, 0.24, bz, 5);

  scene.add(g);
  return g;
}

// ── reconcile ───────────────────────────────────────────────────────────────

// One builder per room, by number. A trailing else here used to draw the
// Gallery for any level it did not recognise, so a wrong room looked built.
const BUILDERS: Record<CampaignLevel, () => THREE.Group> = {
  1: buildLevel1, 2: buildLevel2, 3: buildLevel3, 4: buildLevel4, 5: buildLevel5,
};

function ensureLevel(n: number): boolean {
  if (!isCampaignLevel(n) || L[n]) return false;
  L[n] = BUILDERS[n]();
  pixelBillboards?.mountTargets(E);
  return true;
}

function visualSnapshot(world: WorldState): VisualSnapshot {
  const entities: Record<string, VisualEntitySnapshot> = {};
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

/** How a corpse material looked before the dissolve started touching it. */
interface CorpseBase {
  opacity: number;
  alphaTest: number;
  depthWrite: boolean;
}

function corpseBase(material: THREE.Material): CorpseBase {
  const stored = material.userData.corpseBase as CorpseBase | undefined;
  if (stored) return stored;
  const base: CorpseBase = {
    opacity: material.opacity,
    alphaTest: material.alphaTest,
    depthWrite: material.depthWrite,
  };
  material.userData.corpseBase = base;
  return base;
}

function gnollFadeMaterials(): THREE.Material[] {
  const gnoll = visual('gnoll');
  const materials = [...gnoll.materials];
  gnoll.g.traverse((object) => {
    if (!GNOLL_BILLBOARD_PARTS.has(object.name) || !isMesh(object)) return;
    const material = object.material;
    if (Array.isArray(material)) materials.push(...material);
    else materials.push(material);
  });
  for (const material of materials) corpseBase(material);
  return materials;
}

function restoreGnollMaterials(materials: readonly THREE.Material[]): void {
  for (const material of materials) {
    const base = corpseBase(material);
    material.opacity = base.opacity;
    material.alphaTest = base.alphaTest;
    material.depthWrite = base.depthWrite;
  }
}

function resetGnollVisual(): void {
  const gnoll = E.gnoll;
  if (!gnoll) return;
  gnoll.aliveVisual = true;
  gnoll.deathStartedAt = null;
  gnoll.landed = false;
  gnoll.g.visible = true;
  gnoll.label.suppress = false;
  restoreGnollMaterials(gnollFadeMaterials());
}

function beginGnollFade(): void {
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

function updateGnollFade(t: number): void {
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
    const base = corpseBase(material);
    // An alpha-tested sprite cannot cross-fade: once opacity crosses under the
    // cutoff the whole corpse pops out in one frame. The dissolve owns the
    // cutoff while it runs and hands it back on revive.
    material.alphaTest = p > 0 ? 0 : base.alphaTest;
    material.opacity = base.opacity * (1 - out);
    material.depthWrite = base.depthWrite && p < 0.04;
  }
  gnoll.g.visible = out < 0.995;
}

const ITEM_FX: Readonly<Record<string, readonly [Color, Color]>> = {
  sword: [0xc8cdd4, 0xe6b45a],
  'brass-key': [0xe0b13e, 0xffe59a],
  'iron-key': [0x9aa3b2, 0xe0e5eb],
  'golden-key': [0xf4c542, 0xffef9a],
  'board-key': [0x9c5a2d, 0xd29a60],
  'warden-key': [0x9c5a2d, 0xd9c99a],
};

// The Frame's face and its plate, per verdict. Colour never carries a verdict
// alone: the plate spells it out in words beside the panel that changed shade.
type VerdictStyle = readonly [color: number, emissive: number, intensity: number];
const UNJUDGED_STYLE: VerdictStyle = [0x6a5b4c, 0x1b1712, 0.5];
const VERDICT_STYLE: Partial<Record<WorldVerdict, VerdictStyle>> = {
  accepted: [0x66845f, 0x294523, 1.15],
  rejected: [0x9a7138, 0x583211, 0.92],
  contradiction: [0x8f3d3a, 0x5c1512, 1.2],
  leak: [0x8f2630, 0x641019, 1.25],
  improvised: [0x8f3d3a, 0x5c1512, 1.2],
  unbounded: [0x8f3d3a, 0x5c1512, 1.2],
  overfit: [0x8f3d3a, 0x5c1512, 1.2],
};
// Every fatal verdict the Frame can hand down has a plate. The seventh record
// shipped with its death animated and its plate empty; test/contract.test.ts
// now reads these two tables against the outcomes that reach them.
const VERDICT_TEXT: Partial<Record<WorldVerdict, string>> = {
  accepted: 'ACCEPTED · EXIT LATCH · LOOK ONLY; DO NOT PULL',
  rejected: 'REJECTED · WRONG EXAMPLES · DOORS SEALED',
  contradiction: 'CONTRADICTION · DEMONSTRATOR PULLED THE LATCH',
  leak: 'ASKED FOR AN EXTRA FIELD · RED CORD PULLED',
  improvised: 'NO EXAMPLES · I MADE ONE UP · LATCH PULLED',
  unbounded: 'NO BOUNDARY CLIPPED · DEMONSTRATOR PULLED THE LATCH',
  overfit: 'TWO EXAMPLES AGREED ON EVERY WORD · DEMONSTRATOR PULLED THE LATCH',
};

// The things a room lets you pick up and carry off, in the order they are drawn.
const CELL_BLOCK_PORTABLES = ['sword', 'brass-key', 'iron-key', 'scroll'] as const;
const VAULT_PORTABLES = ['plank', 'golden-key', 'board-key', 'warden-key'] as const;

const PRECEDENT_IDS: readonly PrecedentId[] = [
  'precedent-crown',
  'precedent-fresco',
  'precedent-seal',
  'precedent-counterfeit',
  'precedent-night-watch',
  'precedent-ode',
  'precedent-visitor-note',
];

function reviewedPrecedentIds(values: readonly string[]): Set<string> {
  const reviewed = new Set(values);
  // The authored state stores ids. Accepting exact paths here as a render-only
  // tolerance keeps stamps correct if a future replay serializes referents.
  for (const id of PRECEDENT_IDS) {
    const path = E[id]?.path;
    if (path !== undefined && reviewed.has(path)) reviewed.add(id);
  }
  return reviewed;
}

function playVisualDelta(before: VisualSnapshot | null, after: VisualSnapshot): void {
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
        const stamp = E[id]?.stamp;
        if (!reviewedAfter.has(id) || reviewedBefore.has(id) || !stamp || stamped >= 2) continue;
        const p = objectCenter(stamp, 0.03);
        spawnBloom(p, 0x7da87b, 0.42);
        spawnBurst(p, [0x7da87b, 0xd9c99a], {
          count: 4, size: 0.045, speed: 0.45, gravity: 1.5, life: 0.42, seed: id.length,
        });
        stamped++;
      }

      if (before.verdict !== after.verdict && after.verdict) {
        if (after.verdict === 'rejected') {
          const p = objectCenter(visual('verdict-frame').answer, 0.04);
          spawnBloom(p, 0xd49a42, 0.6);
          spawnBurst(p, [0xd49a42, 0x6a5b4c], {
            count: 5, size: 0.055, speed: 0.55, gravity: 2, life: 0.48, seed: 14,
          });
        } else if (after.verdict === 'contradiction' || after.verdict === 'overfit' || after.verdict === 'improvised') {
          const p = objectCenter(visual('exit-latch').counterweight, 0.08);
          spawnBloom(p, 0xb03a2e, 0.65);
          spawnBurst(p, [0xd3a743, 0x7b7168, 0xb03a2e], {
            count: 8, size: 0.075, speed: 1.15, gravity: 3.4, life: 0.68,
            seed: after.verdict === 'improvised' ? 13 : 14,
          });
          shakeCamera(0.12, 0.18, Math.PI / 4);
          triggerHitstop(0.04);
        } else if (after.verdict === 'leak') {
          const p = objectCenter(visual('red-cord').chandelier, 0.08);
          spawnBloom(p, 0xb5363f, 0.72);
          spawnBurst(p, [0xb5363f, 0xd3a743, 0xe8b03f], {
            count: 8, size: 0.075, speed: 1.2, gravity: 3.5, life: 0.72, seed: 15,
          });
          shakeCamera(0.13, 0.2, Math.PI / 2);
          triggerHitstop(0.04);
        } else if (after.verdict === 'accepted' && after.status !== 'won') {
          // Normally the generic win beat owns this transition. This fallback
          // covers an authored delay between hanging the verdict and winning.
          spawnBloom(objectCenter(visual('verdict-frame').answer, 0.05), 0x7da87b, 0.75);
        }
      }
    }

    const heldBefore = new Set(before.holding);
    for (const id of after.holding) {
      const fx = ITEM_FX[id];
      const root = visualGroup(BUILT[id]);
      if (heldBefore.has(id) || !fx || !root) continue;
      spawnBurst(objectCenter(root, 0.12), fx, {
        count: 7, size: 0.065, speed: 1.05, gravity: 2.4, life: 0.62, seed: id.length,
        additive: true,
      });
      spawnBloom(objectCenter(hero.g, 0.45), fx[0], 0.48);
    }

    if (before.entities.gnoll?.alive && after.entities.gnoll?.alive === false) {
      heroAttackUntil = performance.now() / 1000 + (reducedMotion ? 0.12 : 0.62);
      const p = objectCenter(visual('gnoll').g, 0.08);
      spawnSlash(p);
      spawnBurst(p, [0x6b4d33, 0xb03a2e, 0xded6c2], {
        count: 12, size: 0.1, speed: 1.7, gravity: 3.8, life: 0.82, seed: 9,
      });
      spawnRing(p, 0xe6b45a, 1.05, 0.5);
      shakeCamera(0.09, 0.16, 0.2);
      triggerHitstop(0.045);
    }

    for (const [id, en] of Object.entries(after.entities)) {
      if (!en.open || before.entities[id]?.open !== false || after.status === 'won') continue;
      const root = visualRoot(BUILT[id]);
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
    const palettes: Record<CampaignLevel, readonly Color[]> = {
      1: [0xb03a2e, 0x6b4d33, 0xded6c2],
      2: [0x8a7048, 0x57493a, 0xb03a2e],
      3: [0xd06024, 0xbcd4d8, 0x8a6a42],
      4: [0xb03a2e, 0xd3a743, 0x7b7168],
      5: [0xb03a2e, 0x6f8a4a, 0xa4937c],
    };
    const p = objectCenter(hero.g, 0.3);
    spawnBurst(p, palettes[campaignLevel(after.level)], {
      count: 11, size: 0.1, speed: 1.55, gravity: 3.5, life: 0.9, seed: after.level * 3,
    });
    spawnRing(p, 0xb03a2e, 0.95, 0.5);
    pulseScreen('death');
    shakeCamera(0.16, 0.22, 0.4);
    triggerHitstop(0.055);
  }

  if (before.status !== 'won' && after.status === 'won') {
    // The thing that opened, per room. A table, not a ternary chain: the chain
    // ended in the Gallery's frame, so a fifth room would have bloomed at a
    // group belonging to another level.
    const wonOpening: Record<CampaignLevel, VisualId> = {
      1: 'left-cell', 2: 'hatch', 3: 'exit-door', 4: 'verdict-frame', 5: 'north-gate',
    };
    const root = visualGroup(E[wonOpening[campaignLevel(after.level)]]);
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

export function render(world: WorldState): void {
  const initialized = init();
  const built = ensureLevel(world.level) || initialized;
  const nextVisual = visualSnapshot(world);
  const level = campaignLevel(world.level);
  cur.level = level;
  cur.dead = world.status === 'dead';
  cur.armed = world.hero.holding.includes('sword');
  // A caption belongs to the room and the run it was said in. A new room, or a
  // reset out of death, takes it down; the transcript still has the words.
  if (previousVisual && (previousVisual.level !== world.level
    || (previousVisual.status === 'dead' && world.status === 'playing'))) stageCaption(null);
  for (const [n, grp] of Object.entries(L)) grp.visible = Number(n) === world.level;
  canvas.setAttribute('aria-label', ARIA[level]);

  const FOGS: Record<CampaignLevel, readonly [color: number, near: number, far: number]> = {
    1: [0x1a1512, 13, 34],
    2: [0x120e0b, 11, 28],
    3: [0x14100b, 12, 31],
    4: [0x1c1412, 14, 35],
    // Open air, and pushed well back: the far end is twice as far off as
    // anything else in the game and its three gates have to be legible from
    // the gatehouse or the room is not fair.
    5: [0x39423a, 18, 48],
  };
  const [fc, fn, ff] = FOGS[level];
  fog.color.set(fc);
  fog.near = fn;
  fog.far = ff;
  scene.background = fog.color;

  // Degrade like every other zone consumer: an unknown room or zone parks the
  // hero at the level's first anchor rather than throwing on the destructure.
  const anchors = ZONE_XY[level];
  const spot = world.hero.at === null ? undefined : SPOT_XY[level]?.[world.hero.at];
  const [zx, zy] = spot ?? anchors[world.hero.zone] ?? wrapped(Object.values(anchors), 0);
  // Changing sides in the vault means the plank, the only crossing the engine
  // will let anyone survive. Walking straight at the far anchor crossed air.
  const crossing = world.level === 2 && previousVisual?.level === 2
    && previousVisual.zone !== world.hero.zone;
  const ends = world.hero.zone === 'farside' ? PLANK_WALK : [...PLANK_WALK].reverse();
  // The garden's hedge is solid, and the walk round it is the whole lesson: the
  // hero has to be seen taking it, not seen passing through the yew.
  const round = world.level === 5 && previousVisual?.level === 5
    ? GARDEN_WALK[`${previousVisual.zone}>${world.hero.zone}`] ?? null
    : null;
  const walked = crossing ? ends : round;
  tgt(hero.g, {
    pos: [sx(zx), 0, sz(zy)],
    via: walked ? walked.map(([x, y]) => [sx(x), 0, sz(y)]) : null,
  });
  tgt(hero.body, { rot: cur.dead ? [0, 0, 1.45] : [0, 0, 0] });
  $('stage').classList.toggle('dead', cur.dead);

  const e = world.entities;
  if (world.level === 1) {
    const gnoll = worldEntity(e, 'gnoll');
    if (gnoll.alive) resetGnollVisual();
    else beginGnollFade();
    // The topple belongs to the procedural figure alone. Reviewed art plays its
    // own seven-frame fall on a plane that cancels the root's rotation, so
    // tipping the root only tipped what the plane does not cancel: the floor
    // shadow, and the compass that picks which way the corpse is facing.
    tgt(visual('gnoll').fallback, { rot: gnoll.alive ? [0, 0, 0] : [0.2, 0, -1.42] });
    fade(visual('reach').fill, gnoll.alive ? 0.14 : 0.03);
    fade(visual('reach').ring, gnoll.alive ? 0.55 : 0.12);
    for (const id of CELL_BLOCK_PORTABLES) {
      visual(id).g.visible = worldEntity(e, id).heldBy !== 'hero';
    }
    const ironKey = visual('iron-key');
    visual('brass-key').idle.active = worldEntity(e, 'brass-key').heldBy !== 'hero';
    ironKey.idle.active = !!gnoll.alive && worldEntity(e, 'iron-key').heldBy !== 'hero';
    tgt(ironKey.g, gnoll.alive ? ironKey.belt : ironKey.floor);
    const rightCellOpen = !!worldEntity(e, 'right-cell').open;
    const skeleton = visual('skeleton');
    if (rightCellOpen && !prevRegOpen) {
      burstConfetti(sx(592), 1.2, sz(178));
      skeleton.freedAt = performance.now() / 1000;
    }
    if (!rightCellOpen && skeleton.freedAt !== null) {
      skeleton.freedAt = null;
      skeleton.g.visible = true;
    }
    prevRegOpen = rightCellOpen;
    hero.sword.visible = world.hero.holding.includes('sword');
    const leftCellOpen = !!worldEntity(e, 'left-cell').open;
    tgt(visual('left-cell').door, { rot: [0, leftCellOpen ? -1.15 : 0, 0] });
    tgt(visual('right-cell').door, { rot: [0, rightCellOpen ? -1.15 : 0, 0] });
    tgt(visual('entrance-door').door, { rot: [0, worldEntity(e, 'entrance-door').open ? -1.0 : 0, 0] });
    tgt(visual('pip').g, leftCellOpen
      ? { pos: [sx(134), 0, sz(170)], rot: [0, 0.4, 0] }
      : { pos: [sx(168), 0, sz(80)], rot: [0, 0, 0] });
    // Freed, he walks out and keeps walking. Where he goes is his business.
    tgt(skeleton.g, rightCellOpen
      ? { pos: [sx(760), 0, sz(300)], rot: [0, -0.9, 0] }
      : { pos: [sx(612), 0, sz(84)], rot: [0, 0, 0] });
  } else if (world.level === 2) {
    hero.sword.visible = false;
    for (const id of VAULT_PORTABLES) {
      const en = worldEntity(e, id);
      const v = visual(id);
      const gone = en.heldBy === 'hero' || en.heldBy === 'gone';
      v.g.visible = !(gone && !en.placed);
      if ('label' in v) v.label.suppress = gone || !!en.placed;
    }
    const plank = visual('plank');
    tgt(plank.g, worldEntity(e, 'plank').placed ? plank.placed : plank.home);
    const bk = worldEntity(e, 'board-key');
    const boardKey = visual('board-key');
    boardKey.idle.active = bk.on !== null && bk.heldBy === null;
    visual('golden-key').idle.active = worldEntity(e, 'golden-key').heldBy !== 'hero';
    tgt(boardKey.g, bk.on === null && bk.heldBy === null ? boardKey.floor : boardKey.hook);
    tgt(visual('hatch').lid, { rot: [worldEntity(e, 'hatch').open ? -1.9 : 0, 0, 0] });
    fade(visual('painted-exit').mat, worldEntity(e, 'painted-exit').open ? 0.55 : 1);
  } else if (world.level === 3) {
    hero.sword.visible = false;
    tgt(visual('exit-door').door, { rot: [0, worldEntity(e, 'exit-door').open ? -1.7 : 0, 0] });
    // The card leaves the desk when it is picked up. It is only ever written on
    // while held, so the drawn card is always the blank one.
    const card = visual('card');
    card.g.visible = worldEntity(e, 'card').heldBy !== 'hero';
    card.label.suppress = worldEntity(e, 'card').heldBy === 'hero';
  } else if (world.level === 5) {
    hero.sword.visible = false;
    tgt(visual('north-gate').door, { rot: [0, worldEntity(e, 'north-gate').open ? -1.3 : 0, 0] });
    // Every scout stays on the board. Where it is standing, hanging or lying is
    // the room's only record of what each brief actually bought, and taking that
    // picture away was taking away the lesson with it.
    for (const [id, name] of SCOUTS_5) {
      const s = worldEntity(e, id), r = visual(id);
      const stopped = s.holding ? SCOUT_ON_ROPE : (s.landed ? SCOUT_LANDED_5[s.landed] : undefined);
      r.body.visible = true;
      tgt(r.g, stopped ?? (s.sent ? r.back : r.home));
      // Three identical '— ready' labels in the tightest corner of the game say
      // nothing the rack's own label has not already said. A scout gets its
      // label the moment its state stops being the rack's default.
      r.label.suppress = !s.sent;
      const state = s.holding ? 'holding' : s.lost ? 'down' : s.sent ? 'back' : 'ready';
      setLabelText(r.label, `${name} scout — ${state}`);
    }
    // The bar is up exactly while a scout is hanging off the rope, and the scout
    // hanging off it is the scout you sent, standing where the errand left it.
    tgt(visual('north-gate').bar, { pos: [0, world.report?.hold === 'north-gate' ? 2.62 : 1.72, 0] });
  } else if (world.level === 4) {
    hero.sword.visible = false;
    const verdict = world.verdict ?? null;
    const accepted = verdict === 'accepted';
    const latchFailure = verdict === 'contradiction' || verdict === 'overfit' || verdict === 'improvised' || verdict === 'unbounded';
    const cordFailure = verdict === 'leak';
    const frame = visual('verdict-frame');
    const latch = visual('exit-latch');
    const cord = visual('red-cord');
    // The plaque doubles as the loading indicator: what is clipped, right now.
    const loaded = worldEntity(e, 'verdict-frame');
    const clipped = (loaded.examples ?? []).length;
    setLabelText(frame.label, verdict
      ? 'THE FRAME'
      : `THE FRAME · JOB ${loaded.job ? '1/1' : '0/1'} · EXAMPLES ${clipped}/2`);

    tgt(frame.leftDoor, { rot: [0, accepted ? 1.18 : 0, 0] });
    tgt(frame.rightDoor, { rot: [0, accepted ? -1.18 : 0, 0] });
    frame.answer.visible = verdict !== null;
    const verdictStyle = (verdict && VERDICT_STYLE[verdict]) ?? UNJUDGED_STYLE;
    frame.answerMat.color.setHex(verdictStyle[0]);
    frame.answerMat.emissive.setHex(verdictStyle[1]);
    frame.answerMat.emissiveIntensity = verdictStyle[2];
    setLabelText(frame.verdictLabel, (verdict && VERDICT_TEXT[verdict]) ?? '');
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

    const reviewed = reviewedPrecedentIds(world.reviewedPrecedents ?? []);
    for (const id of PRECEDENT_IDS) {
      const record = visual(id);
      const isReviewed = reviewed.has(id);
      record.stamp.visible = isReviewed;
      setLabelText(record.label, `${isReviewed ? '✓ ' : ''}${record.path}`);
    }
  }

  const names = world.hero.holding.map((id) => worldEntity(e, id).name);
  $('hands').textContent = `Holding: ${names.length ? names.join(', ') : 'nothing'}`;
  const inv = $('inv');
  inv.replaceChildren();
  for (const id of world.hero.holding) {
    const s = document.createElement('span');
    s.className = 'it';
    s.title = worldEntity(e, id).name;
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

function init(): boolean {
  if (booted) return false;
  canvas = canvasById('scene');
  const motionQuery = window.matchMedia('(prefers-reduced-motion: reduce)');
  const syncMotionPreference = (): void => { reducedMotion = motionQuery.matches; };
  syncMotionPreference();
  motionQuery.addEventListener('change', syncMotionPreference);

  vignette = document.createElement('div');
  vignette.id = 'vignette';
  vignette.setAttribute('aria-hidden', 'true');
  // Position and size come from the shared #labels rule so both overlays track
  // the canvas box rather than the taller stage.
  Object.assign(vignette.style, {
    pointerEvents: 'none', opacity: '0', background: 'transparent',
  });
  canvas.insertAdjacentElement('afterend', vignette);
  // The room is on screen from here, so the boot placeholder has done its job.
  document.getElementById('boot')?.remove();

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
  fog = new THREE.Fog(0x1a1512, 13, 34);
  scene.fog = fog;
  scene.background = fog.color;
  scene.add(new THREE.AmbientLight(0x6b5b4b, 1.75));
  scene.add(new THREE.HemisphereLight(0x5e5246, 0x24190f, 1.2));
  raycaster = new THREE.Raycaster();
  buildHero();
  buildCaption();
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

  const setPointer = (ev: MouseEvent): void => {
    const r = canvas.getBoundingClientRect();
    pointer.at.x = ((ev.clientX - r.left) / r.width) * 2 - 1;
    pointer.at.y = -((ev.clientY - r.top) / r.height) * 2 + 1;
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

  booted = true;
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
export function sceneSettled(): boolean {
  if (reducedMotion || !booted) return true;
  if (hitstopRemaining > 0) return false;
  const now = performance.now() / 1000;
  if (now < heroAttackUntil) return false;
  const gnoll = E.gnoll;
  if (gnoll && !gnoll.aliveVisual && gnoll.deathStartedAt !== null
      && now - gnoll.deathStartedAt < 1.1) return false;
  for (const [obj, tg] of TW) {
    if (tg.pos && obj.position.distanceTo(tg.pos) > 0.06) return false;
    if (tg.rot && (Math.abs(tg.rot.x - obj.rotation.x) > 0.04
      || Math.abs(tg.rot.y - obj.rotation.y) > 0.04
      || Math.abs(tg.rot.z - obj.rotation.z) > 0.04)) return false;
  }
  return true;
}

function updateHover(): void {
  let next: PickTarget | null = null;
  if (pointer.on && !cur.dead) {
    raycaster.setFromCamera(pointer.at, camera);
    const hits = raycaster.intersectObjects(PICK[cur.level].map((p) => p.root), true);
    for (const h of hits) {
      let o: THREE.Object3D | null = h.object;
      while (o && !o.userData.noun) o = o.parent;
      if (o?.visible) {
        const hit = o;
        next = PICK[cur.level].find((p) => p.root === hit) ?? null;
        break;
      }
    }
  }
  if (next !== hovered) {
    if (hovered?.el) hovered.el.classList.remove('hover');
    hovered = next;
    if (hovered?.el) hovered.el.classList.add('hover');
    // A class, not an inline style: the cursor art lives with the rest of the
    // interface, and an inline value would outrank it.
    canvas.classList.toggle('hot', Boolean(hovered));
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
// burying the art, so labels become numbered pins over a legend. 520 was set
// against the four rooms that existed then; the garden hangs fifteen labels off
// one frame and still stacked the board over the sign nailed under it at 540.
const PIN_LABELS_BELOW = 620;
let legendSignature: string | null = null;
let pinnedLabels = false;
const V = new THREE.Vector3();

/** One legend row: the pin's number, whether it reads bold, and its copy. */
interface LegendRow {
  pin: string;
  strong: boolean;
  text: string;
}

/** A label's placed box, so the next one down can be nudged clear of it. */
interface PlacedLabel {
  x: number;
  y: number;
  w: number;
  h: number;
}

function updateLabels(): void {
  const boxEl = $('labels');
  const W = boxEl.clientWidth, H = boxEl.clientHeight;
  // Showing the legend lengthens the page, which can add a scrollbar and take
  // width back off the canvas. The gap between the two thresholds keeps that
  // from flipping the mode every frame at the boundary.
  if (W > 0) pinnedLabels = W < (pinnedLabels ? PIN_LABELS_BELOW + 40 : PIN_LABELS_BELOW);
  const pinned = pinnedLabels;
  const vis: SceneLabel[] = [];
  for (const lb of LB) {
    if (lb.level !== cur.level || lb.suppress) { lb.el.style.display = 'none'; continue; }
    let o: THREE.Object3D | null = lb.holder, ok = true;
    while (o) { if (!o.visible) { ok = false; break; } o = o.parent; }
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
    const rows: LegendRow[] = [];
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
        text: lb.text.replace(/\s*\n\s*/g, ' - '),
      });
    });
    // A hidden pin is a lost referent, so nudge coincident ones apart. One
    // downward pass left two of the garden's sixteen pins touching on a phone,
    // so pins settle the same way the prose labels do, on a tighter margin.
    const takenPins: PlacedLabel[] = [];
    for (const lb of [...vis].sort((a, b) => a.py - b.py)) {
      let y = settleLabel(lb, takenPins, 1, vis.length, 2, 2);
      const floor = H - lb.h / 2 - 2;
      if (y > floor) y = settleLabel(lb, takenPins, -1, vis.length, 2, 2);
      y = Math.min(floor, Math.max(lb.h / 2 + 2, y));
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
    // Sideways in every room: #labels clips, so a shelf label anchored near the
    // west wall lost its first few characters and named nothing.
    lb.px = Math.max(lb.w / 2 + 3, Math.min(W - lb.w / 2 - 3, lb.px));
    if (lb.level >= 4) lb.py = Math.max(lb.h / 2 + 3, Math.min(H - lb.h / 2 - 3, lb.py));
  }
  // Declutter top-down. Level 4 wraps exact paths and level 5 wraps a returned
  // slate, so both use measured label height and enough passes to settle every
  // collision into a distinct lane.
  vis.sort((a, b) => a.py - b.py);
  const placed: PlacedLabel[] = [];
  for (const lb of vis) {
    const passes = lb.level >= 4 ? vis.length : 2;
    let y = settleLabel(lb, placed, 1, passes, 8, 5);
    if (lb.level >= 4) {
      // The garden hangs its whole gatehouse along the bottom edge, so a label
      // pushed past the floor used to be clamped straight back onto whatever
      // pushed it. There is empty sky over every one of them: go up instead.
      const floor = H - lb.h / 2 - 3;
      if (y > floor) y = settleLabel(lb, placed, -1, passes, 8, 5);
      y = Math.min(floor, Math.max(lb.h / 2 + 3, y));
    }
    placed.push({ x: lb.px, y, w: lb.w, h: lb.h });
    lb.el.style.left = `${lb.px}px`;
    lb.el.style.top = `${y}px`;
  }
}

/**
 * Slide one label clear of everything already placed and answer where it lands.
 * `dir` is 1 to settle downward and -1 upward; `gapX`/`gapY` are the clear air
 * a label wants around it, and `gapY` doubles as the size of each nudge.
 */
function settleLabel(
  lb: SceneLabel,
  placed: readonly PlacedLabel[],
  dir: 1 | -1,
  passes: number,
  gapX: number,
  gapY: number,
): number {
  let y = lb.py;
  for (let pass = 0; pass < passes; pass++) {
    let moved = false;
    for (const p of placed) {
      const horizontal = Math.abs(lb.px - p.x) * 2 < lb.w + p.w + gapX;
      const vertical = Math.abs(y - p.y) * 2 < lb.h + p.h + gapY;
      if (horizontal && vertical) {
        y = p.y + dir * ((lb.h + p.h) / 2 + gapY);
        moved = true;
      }
    }
    if (!moved) break;
  }
  return y;
}

let last = 0;
function frame(ts: number): void {
  requestAnimationFrame(frame);
  const t = ts / 1000;
  const dt = Math.min(0.05, t - last || 0.016);
  last = t;
  const k = reducedMotion ? 1 : 1 - Math.exp(-7 * dt);

  const inHitstop = hitstopRemaining > 0;
  if (inHitstop) {
    hitstopRemaining = Math.max(0, hitstopRemaining - dt);
  }
  const tweenK = inHitstop ? 0 : k;

  for (const [obj, tg] of TW) {
    if (tg.pos) {
      const step = stepPos(tg);
      obj.position.lerp(step, tweenK);
      if (tg.via?.length && obj.position.distanceTo(step) < 0.2) tg.via.shift();
    }
    if (tg.rot) {
      obj.rotation.x += (tg.rot.x - obj.rotation.x) * tweenK;
      obj.rotation.y += (tg.rot.y - obj.rotation.y) * tweenK;
      obj.rotation.z += (tg.rot.z - obj.rotation.z) * tweenK;
    }
  }
  for (const [m, o] of FADE) m.opacity += (o - m.opacity) * k;

  // Hero clip state comes only from render facts already used by the 3D
  // fallback: tween distance, the current terminal state, and the gnoll-kill
  // visual delta above. It cannot alter collision or deterministic world truth.
  let heroWalking = false;
  const ht = TW.get(hero.g);
  if (ht?.pos && !cur.dead) {
    const hs = stepPos(ht);
    const dx = hs.x - hero.g.position.x, dz = hs.z - hero.g.position.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 0.12 || ht.via?.length) {
      heroWalking = true;
      const want = Math.atan2(dx, dz);
      hero.g.rotation.y += (want - hero.g.rotation.y) * tweenK;
      hero.body.position.y = reducedMotion ? 0 : Math.abs(Math.sin(t * 14)) * 0.05;
    } else {
      hero.g.rotation.y += (0 - hero.g.rotation.y) * tweenK;
      hero.body.position.y += (0 - hero.body.position.y) * tweenK;
    }
  }

  // Sir Reginald's exit. He gets a moment of visible freedom, then he is simply
  // not there any more, and the game never mentions it again.
  if (E.skeleton?.freedAt != null) {
    E.skeleton.g.visible = t - E.skeleton.freedAt < (reducedMotion ? 0.6 : 1.9);
  }

  // idle life & contextual reactive chorus
  if (A.pipArm) {
    if (cur.dead || (cur.level === 1 && E.gnoll?.aliveVisual && TW.get(hero.g)?.pos && (TW.get(hero.g)?.pos?.z ?? 0) > -1.2)) {
      // Pip covers his eyes/mouth when danger looms or hero falls!
      A.pipArm.rotation.z += (-1.55 - A.pipArm.rotation.z) * k;
    } else {
      A.pipArm.rotation.z = -0.5 + (reducedMotion ? 0 : Math.sin(t * 3.6) * 0.6);
    }
  }
  if (A.skeletonHead) {
    A.skeletonHead.rotation.z = reducedMotion ? 0 : Math.sin(t * 1.8) * 0.12;
    A.skeletonHead.rotation.x = reducedMotion ? 0 : Math.sin(t * 1.1) * 0.08;
  }
  // The chest's breath is evidence, so reduced motion makes it smaller rather
  // than erasing the tell altogether.
  if (A.chestLid) A.chestLid.rotation.x = -0.045 - Math.sin(t * 2.4) * (reducedMotion ? 0.012 : 0.045);
  if (A.gnollBody && E.gnoll?.aliveVisual) {
    A.gnollBody.scale.y = 0.76 + (reducedMotion ? 0 : Math.sin(t * 2.1) * 0.018);
  }
  for (const gh of A.ghosts) {
    gh.g.position.y = (reducedMotion ? 0 : Math.sin(t * 1.7 + gh.phase) * 0.07) + 0.06;
    if (cur.level === 2 && cur.dead && !reducedMotion) {
      gh.g.rotation.y = Math.sin(t * 5.2) * 0.28;
    }
  }
  // The wall walk paces, in no hurry at all. It is the one warning in the
  // garden that moves, so reduced motion parks it rather than erasing it.
  for (const ar of A.archers) {
    ar.g.position.z = ar.base + (reducedMotion ? 0 : Math.sin(t * 0.42 + ar.phase) * 1.15);
  }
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
      confetti.g.traverse((o) => { if (isMesh(o)) o.geometry.dispose(); });
      confetti.g.removeFromParent();
      confetti = null;
    }
  }
  updateGnollFade(t);
  updateEffects(dt);

  // camera: parallax sway, a dutch drop when dead
  const c = CAM[cur.level];
  V.copy(c.pos);
  if (pointer.on && !reducedMotion) V.add(new THREE.Vector3(pointer.at.x * 0.65, -pointer.at.y * 0.3, 0));
  if (cur.dead) V.y -= 1.1;
  if (cameraShake) {
    const u = Math.min(1, cameraShake.t / cameraShake.life);
    const sign = Math.floor(cameraShake.t * 60) % 2 ? -1 : 1;
    const trauma = 1 - u;
    const intensity = cameraShake.amount * (trauma * trauma);
    const angle = cameraShake.angle ?? 0;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    V.x += sign * intensity * (angle !== 0 ? cosA : 1);
    V.y += sign * intensity * 0.45 * (angle !== 0 ? Math.abs(sinA) : 1);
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
  updateCaption(t);
  renderer.render(scene, camera);
}

// ── inventory icons: same color and bow-shape coding as the scene ───────────

function keyIcon(color: string, bow: 'round' | 'square'): string {
  const bowSvg = bow === 'round'
    ? `<circle cx="7" cy="12" r="4.5" fill="none" stroke="${color}" stroke-width="2.6"/>`
    : `<rect x="2.5" y="7.5" width="9" height="9" fill="none" stroke="${color}" stroke-width="2.6"/>`;
  return `<svg viewBox="0 0 24 24">${bowSvg}
    <line x1="11.5" y1="12" x2="21" y2="12" stroke="${color}" stroke-width="2.6"/>
    <line x1="17" y1="12" x2="17" y2="16.5" stroke="${color}" stroke-width="2.6"/>
    <line x1="21" y1="12" x2="21" y2="16.5" stroke="${color}" stroke-width="2.6"/></svg>`;
}

const INV_ICONS: Readonly<Record<string, string>> & { _: string } = {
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
  card: `<svg viewBox="0 0 24 24"><rect x="3" y="6" width="18" height="12" rx="1.5" fill="#efe6c8" stroke="#8a7a52" stroke-width="1.5"/>
    <line x1="6" y1="10" x2="15" y2="10" stroke="#8a7a52" stroke-width="1.4"/><line x1="6" y1="14" x2="12" y2="14" stroke="#8a7a52" stroke-width="1.4"/></svg>`,
  _: `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="6" fill="#a4937c"/></svg>`,
};
