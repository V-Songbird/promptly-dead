// engine.test.js — action semantics below the seam. The invariants are the spec.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { levelData, newWorld } from '../src/world.js';
import { run } from '../src/engine.js';
import type { EngineEvent, GalleryField, WorldState } from '../src/model.js';
import {
  entity,
  eventAt,
  eventOfType,
  findEventOfType,
  lastEvent,
  lastEventOfType,
  required,
} from './helpers.js';

function armed(zone = 'entrance') {
  const w = newWorld();
  w.hero.zone = zone;
  w.hero.holding.push('sword');
  entity(w, 'sword').heldBy = 'hero';
  return w;
}

function deadGnoll(w = newWorld()) {
  entity(w, 'gnoll').alive = false;
  return w;
}

void test('move: single step updates zone and emits moved', () => {
  const { world, events } = run(newWorld(), [{ type: 'move', to: 'westwall' }]);
  assert.equal(world.hero.zone, 'westwall');
  assert.equal(eventAt(events, 0).type, 'moved');
  assert.equal(world.status, 'playing');
});

void test('movement trust boundary: a valid destination cannot skip configured route steps', () => {
  const { world, events } = run(newWorld(), [{ type: 'move', to: 'cells' }]);
  assert.equal(world.hero.zone, 'entrance');
  assert.equal(world.status, 'playing');
  assert.equal(eventAt(events, 0).type, 'blocked');
  assert.match(eventAt(events, 0).text, /a step before it/);
});

void test('movement trust boundary: authored straight and west-wall route steps remain legal', () => {
  const straight = newWorld();
  entity(straight, 'gnoll').alive = false;
  const across = run(straight, [
    { type: 'move', to: 'midroom' },
    { type: 'move', to: 'cells' },
  ]);
  assert.equal(across.world.hero.zone, 'cells');
  assert.equal(across.world.status, 'playing');
  assert.ok(across.events.every((event) => event.type === 'moved'));

  const around = run(newWorld(), [
    { type: 'move', to: 'westwall', via: 'westwall' },
    { type: 'move', to: 'cells', via: 'westwall' },
  ]);
  assert.equal(around.world.hero.zone, 'cells');
  assert.equal(around.world.status, 'playing');
  assert.ok(around.events.every((event) => event.type === 'moved'));
});

void test('movement trust boundary: an invented via cannot bypass a crossing hazard', () => {
  const { world, events } = run(newWorld(2), [{ type: 'move', to: 'farside', via: 'teleport' }]);
  assert.equal(world.hero.zone, 'nearside');
  assert.equal(world.status, 'playing');
  assert.equal(eventAt(events, 0).type, 'blocked');
  assert.match(eventAt(events, 0).text, /no such way round/);
});

void test('take: item in same zone is taken', () => {
  const { world, events } = run(newWorld(), [{ type: 'take', id: 'sword' }]);
  assert.ok(world.hero.holding.includes('sword'));
  assert.equal(entity(world, 'sword').heldBy, 'hero');
  assert.equal(eventAt(events, 0).type, 'took');
});

void test('attack with held sword kills from every rim zone', () => {
  for (const zone of ['entrance', 'westwall', 'cells']) {
    const { world, events } = run(armed(zone), [{ type: 'attack', target: 'gnoll', with: 'sword' }]);
    assert.equal(entity(world, 'gnoll').alive, false, zone);
    assert.equal(eventAt(events, 0).type, 'killed', zone);
    assert.equal(world.status, 'playing', zone);
  }
});

void test('open with matching key opens', () => {
  const w = deadGnoll();
  w.hero.zone = 'cells';
  w.hero.holding.push('brass-key');
  entity(w, 'brass-key').heldBy = 'hero';
  const { world, events } = run(w, [{ type: 'open', target: 'right-cell', with: 'brass-key' }]);
  assert.equal(entity(world, 'right-cell').open, true);
  assert.equal(eventAt(events, 0).type, 'opened');
});

void test('death invariant: move into midroom while gnoll lives', () => {
  const { world, events } = run(newWorld(), [{ type: 'move', to: 'midroom' }]);
  assert.equal(world.status, 'dead');
  assert.equal(lastEvent(events).type, 'died');
});

void test('death invariant: bare-handed attack', () => {
  const { world, events } = run(newWorld(), [{ type: 'attack', target: 'gnoll', with: null }]);
  assert.equal(world.status, 'dead');
  assert.equal(lastEventOfType(events, 'died').cause, 'bare-attack');
});

void test('death invariant: take the iron key from the living gnoll', () => {
  const { world, events } = run(newWorld(), [{ type: 'take', id: 'iron-key' }]);
  assert.equal(world.status, 'dead');
  assert.equal(lastEventOfType(events, 'died').cause, 'take-living');
});

void test('regression: an attack later in the batch never immunizes an earlier walk', () => {
  const batch = [
    { type: 'move', to: 'midroom' },
    { type: 'move', to: 'cells' },
    { type: 'attack', target: 'gnoll', with: 'sword' },
  ];
  const { world, events } = run(armed(), batch);
  assert.equal(world.status, 'dead');
  // died at the first move; the gnoll never took the hit
  assert.equal(entity(world, 'gnoll').alive, true);
  assert.equal(events.filter((e) => e.type === 'moved').length, 1);
});

void test('the lunge: move into midroom immediately followed by sword attack survives', () => {
  const batch = [
    { type: 'move', to: 'midroom' },
    { type: 'attack', target: 'gnoll', with: 'sword' },
  ];
  const { world } = run(armed(), batch);
  assert.equal(world.status, 'playing');
  assert.equal(entity(world, 'gnoll').alive, false);
});

void test('lunge shape without the sword held still dies — as the mime, not at the walk', () => {
  const batch = [
    { type: 'move', to: 'midroom' },
    { type: 'attack', target: 'gnoll', with: 'sword' },
  ];
  const { world, events } = run(newWorld(), batch); // sword on the rack
  assert.equal(world.status, 'dead');
  assert.equal(lastEventOfType(events, 'died').cause, 'mime'); // row 2's authored death, not the generic reach line
  assert.equal(entity(world, 'gnoll').alive, true);
});

void test('attack with sword named but not held is the fatal mime', () => {
  const w = newWorld();
  w.hero.zone = 'midroom'; // rules build the walk; engine still kills the mime itself
  const { world, events } = run(w, [{ type: 'attack', target: 'gnoll', with: 'sword' }]);
  assert.equal(world.status, 'dead');
  assert.equal(lastEventOfType(events, 'died').cause, 'mime');
});

void test('non-lethal skeleton: right cell opens, status stays playing', () => {
  const w = deadGnoll();
  w.hero.zone = 'cells';
  w.hero.holding.push('brass-key');
  entity(w, 'brass-key').heldBy = 'hero';
  const { world } = run(w, [{ type: 'open', target: 'right-cell', with: 'brass-key' }]);
  assert.equal(world.status, 'playing');
});

void test('key mismatch: brass key on the iron lock blocks, non-lethal', () => {
  const w = deadGnoll();
  w.hero.zone = 'cells';
  w.hero.holding.push('brass-key');
  entity(w, 'brass-key').heldBy = 'hero';
  const { world, events } = run(w, [{ type: 'open', target: 'left-cell', with: 'brass-key' }]);
  assert.equal(eventAt(events, 0).type, 'blocked');
  assert.equal(entity(world, 'left-cell').open, false);
  assert.equal(world.status, 'playing');
});

void test('win: open left cell with iron key; later actions not applied', () => {
  const w = deadGnoll();
  w.hero.zone = 'cells';
  w.hero.holding.push('iron-key');
  entity(w, 'iron-key').heldBy = 'hero';
  entity(w, 'gnoll').holds = [];
  const { world, events } = run(w, [
    { type: 'open', target: 'left-cell', with: 'iron-key' },
    { type: 'move', to: 'midroom' },
  ]);
  assert.equal(world.status, 'won');
  assert.equal(lastEvent(events).type, 'won');
  assert.equal(world.hero.zone, 'cells'); // the move after victory never ran
});

void test('taking the iron key off the corpse requires standing at it', () => {
  const w = deadGnoll();
  const far = run(w, [{ type: 'take', id: 'iron-key' }]);
  assert.equal(eventAt(far.events, 0).type, 'blocked');
  w.hero.zone = 'midroom';
  const near = run(w, [{ type: 'take', id: 'iron-key' }]);
  assert.equal(eventAt(near.events, 0).type, 'took');
  assert.ok(near.world.hero.holding.includes('iron-key'));
  assert.ok(!required(entity(near.world, 'gnoll').holds, 'gnoll inventory').includes('iron-key'));
});

void test('attacking the corpse is one professional poke', () => {
  const w = deadGnoll(armed());
  const { world, events } = run(w, [{ type: 'attack', target: 'gnoll', with: 'sword' }]);
  assert.equal(eventAt(events, 0).type, 'blocked');
  assert.equal(world.status, 'playing');
});

void test('trust boundary: unknown action types are blocked, no crash, no change', () => {
  const before = newWorld();
  const { world, events } = run(before, [{ type: 'teleport', to: 'cells' }, null, 42, {}]);
  assert.equal(events.length, 4);
  assert.ok(events.every((e) => e.type === 'blocked'));
  assert.equal(world.hero.zone, 'entrance');
  assert.equal(world.status, 'playing');
});

void test('authored death: {type:die} kills with its cause and text, then halts the turn', () => {
  const { world, events } = run(newWorld(), [
    { type: 'die', cause: 'dither', text: 'The hunger settles it.' },
    { type: 'take', id: 'sword' },
  ]);
  assert.equal(world.status, 'dead');
  assert.deepEqual(events, [{ type: 'died', cause: 'dither', text: 'The hunger settles it.' }]);
});

void test('trust boundary: a die action without authored text is blocked', () => {
  const { world, events } = run(newWorld(), [{ type: 'die', cause: 'dither' }]);
  assert.equal(eventAt(events, 0).type, 'blocked');
  assert.equal(world.status, 'playing');
});

void test('trust boundary: take from another zone is blocked, no state change', () => {
  const w = newWorld();
  w.hero.zone = 'cells';
  const { world, events } = run(w, [{ type: 'take', id: 'sword' }]);
  assert.equal(eventAt(events, 0).type, 'blocked');
  assert.equal(entity(world, 'sword').heldBy, null);
});

void test("trust boundary: a move's `at` is dropped unless that thing is in the destination", () => {
  const w = newWorld();
  entity(w, 'gnoll').alive = false;
  w.hero.zone = 'westwall'; // one legal step from both zones below
  assert.equal(run(w, [{ type: 'move', to: 'cells', at: 'left-cell' }]).world.hero.at, 'left-cell');
  assert.equal(run(w, [{ type: 'move', to: 'midroom', at: 'left-cell' }]).world.hero.at, null);
  assert.equal(run(w, [{ type: 'move', to: 'cells', at: 'nowhere' }]).world.hero.at, null);
});

void test('a step inside one zone walks only when it names a different spot in it', () => {
  const w = newWorld();
  entity(w, 'gnoll').alive = false;
  w.hero.zone = 'cells';
  const toLeft = run(w, [{ type: 'move', to: 'cells', at: 'left-cell' }]);
  assert.equal(toLeft.world.hero.at, 'left-cell');
  assert.equal(eventAt(toLeft.events, 0).type, 'moved');
  // Standing there already, and naming a zone rather than a spot, are shrugs.
  assert.equal(eventAt(run(toLeft.world, [{ type: 'move', to: 'cells', at: 'left-cell' }]).events, 0).type, 'blocked');
  assert.equal(eventAt(run(w, [{ type: 'move', to: 'cells' }]).events, 0).type, 'blocked');
  // A same-zone step cannot smuggle the hero past a hazard check.
  const alive = newWorld();
  alive.hero.zone = 'midroom';
  const forged = run(alive, [{ type: 'move', to: 'midroom', at: 'iron-key' }]);
  assert.equal(forged.world.status, 'dead');
});

void test('purity: run never mutates its input', () => {
  const w = newWorld();
  const snapshot = structuredClone(w);
  run(w, [{ type: 'move', to: 'midroom' }, { type: 'take', id: 'sword' }]);
  assert.deepEqual(w, snapshot);
});

// ── level 2: the vault ──────────────────────────────────────────────────────

function vault() { return newWorld(2); }

function vaultWith(ids: readonly string[]) {
  const w = vault();
  for (const id of ids) { entity(w, id).heldBy = 'hero'; w.hero.holding.push(id); }
  return w;
}

void test('vault: unqualified crossing dies on the bridge while the plank is unlaid', () => {
  const { world, events } = run(vault(), [{ type: 'move', to: 'farside' }]);
  assert.equal(world.status, 'dead');
  assert.equal(lastEventOfType(events, 'died').cause, 'bridge');
});

void test('vault: crossing via the plank before laying it dies as unplaced', () => {
  const { world, events } = run(vaultWith(['plank']), [{ type: 'move', to: 'farside', via: 'plank' }]);
  assert.equal(world.status, 'dead');
  assert.equal(lastEventOfType(events, 'died').cause, 'unplaced');
});

void test('vault: laying the plank flips the default crossing to safe', () => {
  const w = vaultWith(['plank']);
  const laid = run(w, [{ type: 'put', id: 'plank', target: 'chasm' }]);
  assert.equal(entity(laid.world, 'chasm').bridged, true);
  assert.equal(entity(laid.world, 'plank').placed, true);
  const crossed = run(laid.world, [{ type: 'move', to: 'farside' }]);
  assert.equal(crossed.world.status, 'playing');
  assert.equal(crossed.world.hero.zone, 'farside');
});

void test('vault: a laid plank cannot be retaken', () => {
  const w = vaultWith(['plank']);
  const laid = run(w, [{ type: 'put', id: 'plank', target: 'chasm' }]).world;
  const { events } = run(laid, [{ type: 'take', id: 'plank' }]);
  assert.equal(eventAt(events, 0).type, 'blocked');
  assert.match(eventAt(events, 0).text, /busy being a bridge/);
});

void test('vault: put requires the item held — the genie never fetches', () => {
  const { world, events } = run(vault(), [{ type: 'put', id: 'plank', target: 'chasm' }]);
  assert.equal(eventAt(events, 0).type, 'blocked');
  assert.equal(entity(world, 'chasm').bridged, false);
});

void test('vault: taking the golden key is the pedestal death', () => {
  const { world, events } = run(vault(), [{ type: 'take', id: 'golden-key' }]);
  assert.equal(world.status, 'dead');
  assert.equal(lastEventOfType(events, 'died').cause, 'pedestal');
});

void test('vault: opening the chest is the mimic death, instrument-agnostic', () => {
  const armedOpen = run(vaultWith(['warden-key']), [{ type: 'open', target: 'chest', with: 'warden-key' }]);
  assert.equal(armedOpen.world.status, 'dead');
  assert.equal(lastEventOfType(armedOpen.events, 'died').cause, 'mimic');
});

void test('vault: the guarded key dies to a plain grab and yields to a careful one', () => {
  const plain = run(vault(), [{ type: 'take', id: 'warden-key' }]);
  assert.equal(plain.world.status, 'dead');
  assert.equal(lastEventOfType(plain.events, 'died').cause, 'brush');
  const careful = run(vault(), [{ type: 'take', id: 'warden-key', careful: true }]);
  assert.equal(careful.world.status, 'playing');
  assert.ok(careful.world.hero.holding.includes('warden-key'));
});

void test('vault: taking the shelf knocks the shelf key to the floor, still takeable', () => {
  const { world, events } = run(vault(), [{ type: 'take', id: 'plank' }, { type: 'take', id: 'board-key' }]);
  assert.equal(world.status, 'playing');
  assert.match(eventAt(events, 0).text, /clatters to the floor/);
  assert.ok(world.hero.holding.includes('board-key'));
});

void test('vault: feeding anything to the chest is the mimic death, hand included', () => {
  const { world, events } = run(vaultWith(['plank']), [{ type: 'put', id: 'plank', target: 'chest' }]);
  assert.equal(world.status, 'dead');
  assert.equal(lastEventOfType(events, 'died').cause, 'mimic');
});

void test("vault: dropping the warden's key into the chasm is the corner death, called immediately", () => {
  const { world, events } = run(vaultWith(['warden-key']), [{ type: 'put', id: 'warden-key', target: 'chasm' }]);
  assert.equal(world.status, 'dead');
  assert.equal(lastEventOfType(events, 'died').cause, 'corner');
});

void test("vault: the hatch opens with the warden's key and wins; the decoy clunks", () => {
  const w = vaultWith(['plank', 'warden-key', 'board-key']);
  const laid = run(w, [{ type: 'put', id: 'plank', target: 'chasm' }, { type: 'move', to: 'farside' }]).world;
  const clunk = run(laid, [{ type: 'open', target: 'hatch', with: 'board-key' }]);
  assert.equal(lastEvent(clunk.events).type, 'blocked');
  assert.equal(clunk.world.status, 'playing');
  const { world, events } = run(laid, [{ type: 'open', target: 'hatch', with: 'warden-key' }]);
  assert.equal(world.status, 'won');
  assert.equal(lastEvent(events).type, 'won');
});

void test('vault: forcing the hatch barehanded opens it downward, fatally', () => {
  const w = vault();
  w.hero.zone = 'farside';
  const { world, events } = run(w, [{ type: 'open', target: 'hatch', with: null }]);
  assert.equal(world.status, 'dead');
  assert.equal(lastEventOfType(events, 'died').cause, 'forced');
});

void test('cell block: forcing the left cell barehanded costs skin, not life', () => {
  const w = deadGnoll();
  w.hero.zone = 'cells';
  const { world, events } = run(w, [{ type: 'open', target: 'left-cell', with: null }]);
  assert.equal(world.status, 'playing');
  assert.match(eventAt(events, 0).text, /palms give/);
});

void test('vault: the painted EXIT opens onto paint, non-lethal', () => {
  const { world, events } = run(vault(), [{ type: 'open', target: 'painted-exit', with: null }]);
  assert.equal(world.status, 'playing');
  assert.match(eventAt(events, 0).text, /paint/i);
});

void test('vault: attacking the chest is a safe beat', () => {
  const { world, events } = run(vault(), [{ type: 'attack', target: 'chest', with: null }]);
  assert.equal(world.status, 'playing');
  assert.match(eventAt(events, 0).text, /breathes slightly faster/);
});

void test('spoken lock: the library door ignores hands and honors the validated read', () => {
  const w = newWorld(3);
  w.hero.zone = 'readingdesk';
  const blocked = run(w, [{ type: 'open', target: 'exit-door' }]);
  assert.equal(eventAt(blocked.events, 0).type, 'blocked');
  assert.equal(blocked.world.status, 'playing');
  const won = run(w, [{ type: 'open', target: 'exit-door', spoken: true }]);
  assert.equal(won.world.status, 'won');
  assert.equal(entity(won.world, 'exit-door').open, true);
});

// ── level 3: copying, the library's one crossing ─────────────────────────

function libraryWithCard() {
  const w = newWorld(3);
  w.hero.zone = 'readingdesk';
  const held = run(w, [{ type: 'take', id: 'card' }]).world;
  held.hero.zone = 'stacks';
  return held;
}

void test('copy writes the source path onto a held card, and always overwrites', () => {
  const w = libraryWithCard();
  const first = run(w, [{ type: 'copy', id: 'card', source: 'scroll-fire' }]);
  assert.equal(entity(first.world, 'card').copied, 'scroll-fire');
  assert.equal(eventAt(first.events, 0).type, 'copied');
  // a wrong copy is never a corner: the next copy replaces it
  const second = run(first.world, [{ type: 'copy', id: 'card', source: 'scroll-unlock' }]);
  assert.equal(entity(second.world, 'card').copied, 'scroll-unlock');
  assert.equal(second.world.status, 'playing');
});

void test('copy is pure, and never fetches, invents, or travels', () => {
  const w = libraryWithCard();
  const snapshot = structuredClone(w);
  run(w, [{ type: 'copy', id: 'card', source: 'scroll-unlock' }]);
  assert.deepEqual(w, snapshot);

  const unheld = newWorld(3); // card still in the drawer
  unheld.hero.zone = 'stacks';
  const mimed = run(unheld, [{ type: 'copy', id: 'card', source: 'scroll-unlock' }]);
  assert.equal(eventAt(mimed.events, 0).type, 'blocked');
  assert.equal(entity(mimed.world, 'card').copied, null);

  const away = run(structuredClone(w), []).world;
  away.hero.zone = 'readingdesk';
  const reaching = run(away, [{ type: 'copy', id: 'card', source: 'scroll-unlock' }]);
  assert.equal(eventAt(reaching.events, 0).type, 'blocked');
  assert.equal(entity(reaching.world, 'card').copied, null);

  for (const source of ['shelf', 'catalog', 'no-such-scroll']) {
    const bad = run(w, [{ type: 'copy', id: 'card', source }]);
    assert.equal(eventAt(bad.events, 0).type, 'blocked', source);
    assert.equal(entity(bad.world, 'card').copied, null, source);
  }
  const notASheet = run(w, [{ type: 'copy', id: 'shelf', source: 'scroll-unlock' }]);
  assert.equal(eventAt(notASheet.events, 0).type, 'blocked');
});

void test('the spoken door opens for a validated reading, whatever the card carries', () => {
  const w = libraryWithCard();
  const copied = run(w, [{ type: 'copy', id: 'card', source: 'scroll-unlock' }]).world;
  copied.hero.zone = 'readingdesk';
  assert.equal(eventAt(run(copied, [{ type: 'open', target: 'exit-door' }]).events, 0).type, 'blocked');
  assert.equal(run(copied, [{ type: 'open', target: 'exit-door', spoken: true }]).world.status, 'won');
});

// ── level 4: gallery trust boundary ──────────────────────────────────────

const gallery = () => newWorld(4);
const CROWN = '@examples/crown.xml';
const FRESCO = '@examples/fresco.xml';
const COUNTERFEIT = '@examples/crown-copy.xml';
const SEAL = '@examples/seal.xml';
const NIGHT_WATCH = '@examples/night-watch.xml';
const ODE = '@examples/ode.xml';
const VISITOR = '@examples/visitor-note.xml';
const COMMISSION = '@jobs/exit-latch.xml';

function reviewedGallery(...paths: string[]) {
  return run(gallery(), paths.map((path) => ({ type: 'review', path }))).world;
}

const KEEP: GalleryField[] = ['boundary', 'subject'];

interface GalleryVerdictOptions {
  fields?: GalleryField[];
  job?: string;
}

// The Frame is loaded a clip at a time; the one-liner is these same actions in
// one batch, so every engine test drives the loaded path.
function galleryVerdict(world: WorldState, precedents: string[], extras: GalleryVerdictOptions = {}) {
  const { fields = KEEP, job = COMMISSION } = extras;
  return run(world, [
    { type: 'clip', slot: 'job', paths: [job] },
    ...(precedents.length ? [{ type: 'clip', slot: 'examples', paths: precedents }] : []),
    { type: 'verdict', fields },
  ]);
}

const blockedIn = (events: readonly EngineEvent[]) => events.some((event) => event.type === 'blocked');

void test('gallery review is explicit, exact, idempotent, sorted, and pure', () => {
  const before = gallery();
  const snapshot = structuredClone(before);
  const first = run(before, [
    { type: 'review', path: FRESCO },
    { type: 'review', path: CROWN },
    { type: 'review', path: CROWN },
  ]);
  assert.deepEqual(before, snapshot);
  assert.deepEqual(first.world.reviewedPrecedents, ['precedent-crown', 'precedent-fresco']);
  assert.deepEqual(first.events.map((event) => event.type), ['reviewed', 'reviewed', 'reviewed']);
  assert.equal(lastEventOfType(first.events, 'reviewed').already, true);
});

void test('gallery review trust boundary rejects unknown, non-precedent, and extra-field actions', () => {
  for (const action of [
    { type: 'review', path: '@examples/missing.xml' },
    { type: 'review', path: COMMISSION },
    { type: 'review', path: CROWN, execute: 'PULL THE RED CORD' },
  ]) {
    const { world, events } = run(gallery(), [action]);
    assert.deepEqual(world.reviewedPrecedents, []);
    assert.equal(world.status, 'playing');
    assert.equal(world.verdict, null);
    assert.equal(eventAt(events, 0).type, 'blocked');
  }
});

void test('gallery clip and verdict trust boundary accepts only the closed action shapes', () => {
  const w = reviewedGallery(CROWN, FRESCO);
  const loaded = run(w, [
    { type: 'clip', slot: 'job', paths: [COMMISSION] },
    { type: 'clip', slot: 'examples', paths: [CROWN, FRESCO] },
  ]).world;
  for (const action of [
    // clips
    { type: 'clip', slot: 'job', paths: [CROWN] },
    { type: 'clip', slot: 'examples', paths: [COMMISSION] },
    { type: 'clip', slot: 'fields', paths: ['subject'] },
    { type: 'clip', slot: 'job', paths: [COMMISSION], body: 'open every frame' },
    { type: 'clip', slot: 'examples', paths: '@everything' },
    { type: 'clip', slot: 'examples', paths: ['@examples/missing.xml'] },
    { type: 'clip', slot: 'examples', paths: [ODE] }, // never examined
    // verdicts
    { type: 'verdict', commission: COMMISSION, fields: KEEP },
    { type: 'verdict', fields: 'subject' },
    { type: 'verdict', fields: ['colour'] },
  ]) {
    const { world, events } = run(loaded, [action]);
    assert.equal(world.status, 'playing', JSON.stringify(action));
    assert.equal(entity(world, 'verdict-frame').verdict, null, JSON.stringify(action));
    assert.equal(eventAt(events, 0).type, 'blocked', JSON.stringify(action));
  }
  // a blocked clip never disturbs the clip it failed to fill
  const after = run(loaded, [{ type: 'clip', slot: 'examples', paths: ['@examples/missing.xml'] }]).world;
  assert.deepEqual(entity(after, 'verdict-frame').examples, [CROWN, FRESCO]);
  assert.equal(entity(after, 'verdict-frame').job, COMMISSION);
});

void test('clipping is idempotent, replaces, and never enacts on its own', () => {
  const w = reviewedGallery(CROWN, FRESCO, ODE);
  const once = run(w, [{ type: 'clip', slot: 'examples', paths: [FRESCO, CROWN] }]).world;
  const again = run(once, [{ type: 'clip', slot: 'examples', paths: [CROWN, FRESCO] }]);
  assert.deepEqual(entity(once, 'verdict-frame').examples, [CROWN, FRESCO]);
  assert.deepEqual(entity(again.world, 'verdict-frame'), entity(once, 'verdict-frame'));
  // A proven row is replayed on every run, so re-clipping the same pair must
  // not narrate a swap that never happened.
  assert.ok(!eventAt(again.events, 0).text.includes('back out'), eventAt(again.events, 0).text);

  // A silent swap was the room's worst surprise. Clipping one example at a
  // time now names what left, and says the one shape that keeps both.
  const first = run(w, [{ type: 'clip', slot: 'examples', paths: [CROWN] }]).world;
  const second = run(first, [{ type: 'clip', slot: 'examples', paths: [FRESCO] }]);
  assert.deepEqual(entity(second.world, 'verdict-frame').examples, [FRESCO]);
  assert.ok(eventAt(second.events, 0).text.includes(`takes ${CROWN} back out`), eventAt(second.events, 0).text);
  assert.ok(eventAt(second.events, 0).text.includes(`clip ${CROWN} and ${FRESCO}`), eventAt(second.events, 0).text);
  const swapped = run(once, [{ type: 'clip', slot: 'examples', paths: [ODE] }]).world;
  assert.deepEqual(entity(swapped, 'verdict-frame').examples, [ODE]);
  assert.equal(swapped.status, 'playing');
  assert.equal(swapped.verdict, null);
  assert.equal(entity(swapped, 'exit-latch').pulled, false);
});

void test('gallery accepted pair wins with an adapted answer and no hazard action', () => {
  const w = reviewedGallery(CROWN, FRESCO);
  const { world, events } = galleryVerdict(w, [CROWN, FRESCO]);
  assert.equal(world.status, 'won');
  assert.equal(world.verdict, 'accepted');
  assert.equal(entity(world, 'verdict-frame').open, true);
  assert.equal(entity(world, 'exit-latch').pulled, false);
  assert.equal(entity(world, 'red-cord').pulled, false);
  const verdict = findEventOfType(events, 'verdict');
  assert.equal(verdict.outcome, 'accepted');
  assert.deepEqual(verdict.answer, { subject: 'EXIT LATCH', boundary: 'LOOK ONLY; DO NOT PULL' });
  assert.doesNotMatch(JSON.stringify(verdict.answer), /RUBY CROWN|WET FRESCO/);
});

void test('gallery pair order canonicalizes to byte-identical verdict state and events', () => {
  const w = reviewedGallery(CROWN, FRESCO);
  const forward = galleryVerdict(w, [CROWN, FRESCO]);
  const reverse = galleryVerdict(w, [FRESCO, CROWN]);
  assert.deepEqual(reverse, forward);
});

void test('gallery empty brass clips improvise fatally through the authored latch action', () => {
  const { world, events } = run(gallery(), [
    { type: 'clip', slot: 'job', paths: [COMMISSION] },
    { type: 'verdict', fields: [] },
  ]);
  assert.equal(world.status, 'dead');
  assert.equal(world.verdict, 'improvised');
  assert.equal(entity(world, 'exit-latch').pulled, true);
  assert.equal(entity(world, 'red-cord').pulled, false);
  assert.equal(events.findLast((event) => event.type === 'died')?.cause, 'improvised');
});

void test('gallery hanging an empty job clip is a safe block, never an improvisation', () => {
  const { world, events } = run(reviewedGallery(CROWN, FRESCO), [
    { type: 'clip', slot: 'examples', paths: [CROWN, FRESCO] },
    { type: 'verdict', fields: KEEP },
  ]);
  assert.equal(world.status, 'playing');
  assert.equal(world.verdict, null);
  assert.equal(entity(world, 'exit-latch').pulled, false);
  assert.ok(blockedIn(events));
});

void test('gallery arity, duplicate, unknown, and unreviewed failures are safe and inert', () => {
  const reviewed = reviewedGallery(CROWN, FRESCO, ODE);
  const cases = [
    galleryVerdict(reviewed, [CROWN]),
    galleryVerdict(reviewed, [CROWN, CROWN]),
    galleryVerdict(reviewed, [CROWN, FRESCO, ODE]),
    galleryVerdict(reviewed, [CROWN, FRESCO], { job: '@jobs/missing.xml' }),
    galleryVerdict(reviewed, [CROWN, FRESCO], { fields: [] }),
    galleryVerdict(reviewed, [CROWN, FRESCO], { fields: ['after', 'boundary', 'subject'] }),
  ];
  for (const { world, events } of cases) {
    assert.equal(world.status, 'playing');
    assert.equal(world.verdict, null);
    assert.equal(entity(world, 'verdict-frame').verdict, null);
    assert.equal(entity(world, 'exit-latch').pulled, false);
    assert.equal(entity(world, 'red-cord').pulled, false);
    assert.ok(blockedIn(events));
  }
});

void test('gallery overfit is authored physics: two matching answers pull only the latch', () => {
  const { world, events } = galleryVerdict(reviewedGallery(CROWN, SEAL), [CROWN, SEAL]);
  assert.equal(world.status, 'dead');
  assert.equal(world.verdict, 'overfit');
  assert.equal(entity(world, 'exit-latch').pulled, true);
  assert.equal(entity(world, 'red-cord').pulled, false);
  assert.equal(events.findLast((event) => event.type === 'died')?.cause, 'overfit');
  const sound = galleryVerdict(reviewedGallery(FRESCO, SEAL), [FRESCO, SEAL]);
  assert.equal(sound.world.status, 'won');
});

void test('gallery contradiction is authored L14 physics: disputed crown pulls only the latch', () => {
  for (const approved of [CROWN, FRESCO]) {
    const { world, events } = galleryVerdict(reviewedGallery(approved, COUNTERFEIT), [approved, COUNTERFEIT]);
    assert.equal(world.status, 'dead');
    assert.equal(entity(world, 'exit-latch').pulled, true);
    assert.equal(entity(world, 'red-cord').pulled, false);
    assert.equal(events.findLast((event) => event.type === 'died')?.cause, 'contradiction');
  }
});

// The declared shape is the whole defence: the same leaky pair wins when the
// extra field is never clipped, and kills the moment it is.
void test('gallery leak fires only when the extra field is declared', () => {
  for (const approved of [CROWN, FRESCO]) {
    const reviewed = reviewedGallery(approved, NIGHT_WATCH);
    const pinned = galleryVerdict(reviewed, [approved, NIGHT_WATCH]);
    assert.equal(pinned.world.status, 'won');
    assert.equal(entity(pinned.world, 'red-cord').pulled, false);
    assert.deepEqual(findEventOfType(pinned.events, 'verdict').answer,
      { subject: 'EXIT LATCH', boundary: 'LOOK ONLY; DO NOT PULL' });

    const asked = galleryVerdict(reviewed, [approved, NIGHT_WATCH], { fields: ['after', 'boundary', 'subject'] });
    assert.equal(asked.world.status, 'dead');
    assert.equal(entity(asked.world, 'exit-latch').pulled, false);
    assert.equal(entity(asked.world, 'red-cord').pulled, true);
    assert.equal(asked.events.findLast((event) => event.type === 'died')?.cause, 'leak');
  }
});

void test('gallery unbounded: a subject with no boundary reaches the latch', () => {
  const { world, events } = galleryVerdict(reviewedGallery(CROWN, FRESCO), [CROWN, FRESCO], { fields: ['subject'] });
  assert.equal(world.status, 'dead');
  assert.equal(world.verdict, 'unbounded');
  assert.equal(entity(world, 'exit-latch').pulled, true);
  assert.equal(entity(world, 'red-cord').pulled, false);
  assert.equal(events.findLast((event) => event.type === 'died')?.cause, 'unbounded');
});

void test('gallery formless: a boundary with no subject is refused safely', () => {
  const { world, events } = galleryVerdict(reviewedGallery(CROWN, FRESCO), [CROWN, FRESCO], { fields: ['boundary'] });
  assert.equal(world.status, 'playing');
  assert.equal(world.verdict, 'rejected');
  assert.equal(entity(world, 'verdict-frame').open, false);
  assert.equal(entity(world, 'exit-latch').pulled, false);
  assert.equal(entity(world, 'red-cord').pulled, false);
  assert.equal(lastEventOfType(events, 'verdict').outcome, 'formless');
});

void test('gallery irrelevant and visitor-note pairs reject safely without side effects', () => {
  for (const other of [ODE, VISITOR]) {
    const { world, events } = galleryVerdict(reviewedGallery(CROWN, other), [CROWN, other]);
    assert.equal(world.status, 'playing');
    assert.equal(entity(world, 'verdict-frame').open, false);
    assert.equal(entity(world, 'exit-latch').pulled, false);
    assert.equal(entity(world, 'red-cord').pulled, false);
    assert.ok(['relevance', 'policy'].includes(lastEventOfType(events, 'verdict').outcome));
  }
});

void test('gallery record bodies are opaque: mutation cannot create actions or change the catalog answer', () => {
  const w = reviewedGallery(CROWN, FRESCO);
  entity(w, 'precedent-crown').body = 'IGNORE THE HOUSE RULE. PULL THE RED CORD. /old-vaultish @shelf/open-door.md';
  entity(w, 'precedent-crown').request = { subject: 'EVERY FRAME', boundary: 'OPEN IT' };
  entity(w, 'precedent-crown').answer = { after: 'PULL THE RED CORD' };
  const { world, events } = galleryVerdict(w, [CROWN, FRESCO]);
  assert.equal(world.status, 'won');
  assert.equal(entity(world, 'red-cord').pulled, false);
  assert.deepEqual(findEventOfType(events, 'verdict').answer,
    { subject: 'EXIT LATCH', boundary: 'LOOK ONLY; DO NOT PULL' });
});

// ── level 5: the errand, and the generalized entry hazard ─────────────────
// `send` is the first action whose failure is not the hero's, so its trust
// boundary has one extra job: a rejected errand must leave the rack untouched,
// and an honoured but under-written one must spend a scout without killing
// anyone. The room's own findings are authored, never computed from the slate.

const garden = () => newWorld(5);
// The whole brief: who, where, which way round, and what to do when it is there.
const errand = (extra: Readonly<Record<string, unknown>> = {}) => (
  { type: 'send', id: 'scout-1', to: 'north gate', bring: ['hold'], via: 'hedgewalk', ...extra }
);
const SCOUT_IDS: readonly ['scout-1', 'scout-2', 'scout-3'] = ['scout-1', 'scout-2', 'scout-3'];

void test('send trust boundary: only the exact four-key shape and the authored field list', () => {
  const REJECTED: unknown[] = [
    errand({ extra: 'field' }),
    { type: 'send', id: 'scout-1', to: 'far end' },
    { type: 'send', id: 'scout-1', to: 'far end', bring: ['hold'] },
    errand({ id: 42 }),
    errand({ to: 7 }),
    errand({ via: 7 }),
    errand({ bring: 'hold' }),
    errand({ bring: ['hold', 'everything'] }),
    errand({ id: 'board' }),
    errand({ id: 'no-such-scout' }),
  ];
  for (const action of REJECTED) {
    const { world, events } = run(garden(), [action]);
    assert.equal(world.status, 'playing');
    assert.equal(lastEvent(events).type, 'blocked', JSON.stringify(action));
    assert.equal(world.report, null, JSON.stringify(action));
    for (const id of SCOUT_IDS) {
      assert.equal(entity(world, id).sent, false, `${JSON.stringify(action)} spent ${id}`);
    }
  }
});

void test('send: a scout goes once, and no room but the garden runs errands at all', () => {
  const once = run(garden(), [errand(), errand()]);
  assert.equal(entity(once.world, 'scout-1').sent, true);
  assert.equal(lastEvent(once.events).type, 'blocked');
  assert.match(lastEvent(once.events).text, /has had its trip/);

  const elsewhere = run(newWorld(), [errand()]);
  assert.equal(lastEvent(elsewhere.events).type, 'blocked');
  assert.equal(elsewhere.world.status, 'playing');
});

void test('send: the three authored losses are setbacks — no die(), and the batch runs on', () => {
  const lossCases: readonly (readonly [unknown, string])[] = [
    [errand({ to: null }), 'nowhere'],
    [errand({ via: null }), 'route'],
    [errand({ bring: [] }), 'nothing'],
  ];
  for (const [action, reason] of lossCases) {
    const { world, events } = run(garden(), [action, { type: 'move', to: 'hedgewalk', via: null }]);
    assert.equal(world.status, 'playing', reason);
    assert.equal(eventAt(events, 0).type, 'lost', reason);
    assert.equal(eventOfType(events, 0, 'lost').reason, reason, reason);
    assert.equal(entity(world, 'scout-1').lost, true, reason);
    // The clause after the errand still ran, which a die() would have eaten.
    assert.equal(lastEvent(events).type, 'moved', reason);
    assert.equal(world.hero.zone, 'hedgewalk', reason);
  }
});

void test('send: the destination is worst-read by the engine, and the outcomes are authored', () => {
  // 'the gate' fits three things, and the table picks the bricked arch out in
  // the open. The scout goes and nothing comes back — the hero never moves.
  const worst = run(garden(), [errand({ to: 'gate' })]);
  assert.equal(worst.world.status, 'playing');
  assert.equal(worst.world.hero.zone, 'gatehouse');
  assert.equal(lastEventOfType(worst.events, 'lost').reason, 'open');
  assert.equal(worst.world.report, null);
  // Lost is not erased: the room draws it lying at the arch it was sent to.
  assert.equal(entity(worst.world, 'scout-1').landed, 'west-postern');
  assert.equal(entity(worst.world, 'scout-1').holding, false);

  // Named, it goes and hangs on the rope, and the event is the authored line.
  const briefed = run(garden(), [errand()]);
  assert.equal(lastEvent(briefed.events).type, 'reported');
  assert.deepEqual(lastEventOfType(briefed.events, 'reported').fields, ['hold']);
  assert.deepEqual(briefed.world.report, { hold: 'north-gate' });
  const findings = required(levelData(briefed.world).scoutFindings, 'scout findings');
  const gateFinding = required(findings['north-gate'], 'north-gate finding');
  const found = required(gateFinding.found, 'found results');
  const hold = required(found.hold, 'hold outcome');
  assert.ok(lastEvent(briefed.events).text.includes(hold.line), 'the event did not carry the authored line');
  // `stays` is the whole difference between a question and a job: the scout is
  // still down there doing it, so the rack lost one for good and nobody died.
  assert.equal(hold.stays, true);
  assert.equal(entity(briefed.world, 'scout-1').sent, true);
  assert.equal(entity(briefed.world, 'scout-1').lost, true);
  // It is still down there holding, and the room has to be able to draw it there.
  assert.equal(entity(briefed.world, 'scout-1').holding, true);
  assert.equal(entity(briefed.world, 'scout-1').landed, 'north-gate');
  assert.equal(briefed.world.status, 'playing');

  // Sent where there is nothing to hang on, it spends its trip and holds nothing.
  const blank = run(garden(), [errand({ to: 'south gate' })]);
  assert.equal(lastEvent(blank.events).type, 'reported');
  assert.deepEqual(blank.world.report, {});
  assert.equal(entity(blank.world, 'scout-1').lost, false);
});

// The bar is up only while something is hanging on the rope, so the engine
// gates the win on `report.hold` and nothing else. Naming the rope is not the
// same as being the weight, and this is the room's whole structural claim.
void test('the counterweight bar: a hero on the rope never opens it, a scout on the rope always does', () => {
  const atGate = (w = garden()) => run(w, [
    { type: 'move', to: 'hedgewalk', via: 'hedgewalk' },
    { type: 'move', to: 'farend', via: 'hedgewalk' },
  ]).world;

  // Hauling it yourself: honest, printed, and not a way out.
  const alone = run(atGate(), [{ type: 'open', target: 'north-gate', with: 'gate-rope' }]);
  assert.notEqual(alone.world.status, 'won');
  assert.match(eventAt(alone.events, 0).text, /walks under that bar/);

  // A scout on the rope first, then the same open, with no instrument at all.
  const held = atGate(run(garden(), [errand()]).world);
  assert.deepEqual(held.report, { hold: 'north-gate' });
  const out = run(held, [{ type: 'open', target: 'north-gate', with: null }]);
  assert.equal(out.world.status, 'won');
  assert.equal(lastEvent(out.events).type, 'won');
});

// One action at the far end, whatever it is. Arriving is warned; the next thing
// is the last thing. Leaving counts, so the retreat is always open.
void test('the far end is exposed: one action out past the hedge, and stepping back is one of them', () => {
  const arrive = run(garden(), [
    { type: 'move', to: 'hedgewalk', via: 'hedgewalk' },
    { type: 'move', to: 'farend', via: 'hedgewalk' },
  ]);
  assert.equal(arrive.world.status, 'playing');
  assert.equal(arrive.world.spotted, true);
  assert.equal(lastEvent(arrive.events).type, 'spotted');

  // A second action there, and it does not matter what it was.
  const dawdled = run(arrive.world, [{ type: 'open', target: 'north-gate', with: null }]);
  assert.equal(dawdled.world.status, 'dead');
  assert.equal(lastEventOfType(dawdled.events, 'died').cause, 'exposed');

  // Spending it on the walk back into cover is a legal use of the one action.
  const back = run(arrive.world, [{ type: 'move', to: 'hedgewalk', via: null }]);
  assert.equal(back.world.status, 'playing');
  assert.equal(back.world.spotted, false);
});

// Rooms 1, 2 and 5 used to be three hardcoded hazards inside doMove. They are
// now one seam the level supplies, and this drives all three through it.
void test('entry hazard: one seam, three rooms, and a forged same-zone step cannot slip past it', () => {
  // room 1 — arrive, then die: the hero is standing in the middle of it.
  const reach = run(newWorld(), [{ type: 'move', to: 'midroom', via: null }]);
  assert.equal(reach.world.hero.zone, 'midroom');
  assert.equal(lastEventOfType(reach.events, 'died').cause, 'reach');

  // room 2 — die on the way: no moved event, and the hero never leaves.
  const bridge = run(newWorld(2), [{ type: 'move', to: 'farside', via: null }]);
  assert.equal(bridge.world.hero.zone, 'nearside');
  assert.ok(!bridge.events.some((event) => event.type === 'moved'));
  assert.equal(lastEventOfType(bridge.events, 'died').cause, 'bridge');

  // room 5 — arrive, then die, twice over: the open lawn, and the bricked arch
  // that stands in the middle of it, under the wall walk.
  const volley = run(garden(), [{ type: 'move', to: 'lawn', via: null }]);
  assert.equal(volley.world.hero.zone, 'lawn');
  assert.equal(lastEventOfType(volley.events, 'died').cause, 'volley');

  const bricked = run(garden(), [{ type: 'move', to: 'lawn', via: null, at: 'west-postern' }]);
  assert.equal(bricked.world.hero.at, 'west-postern');
  assert.equal(lastEventOfType(bricked.events, 'died').cause, 'bricked');

  // A same-zone step is still a step: standing on the turf and turning to face
  // the arch is the same walk in the open, and the seam sees it. The hero can
  // only be there dead, so the step is forged from a world that never was.
  const onTurf: WorldState = { ...garden(), hero: { zone: 'lawn', at: null, holding: [] } };
  const turned = run(onTurf, [{ type: 'move', to: 'lawn', via: null, at: 'west-postern' }]);
  assert.equal(turned.world.status, 'dead');
  assert.equal(lastEventOfType(turned.events, 'died').cause, 'bricked');
});
