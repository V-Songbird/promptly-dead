// engine.test.js — action semantics below the seam. The invariants are the spec.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newWorld } from '../src/world.js';
import { run } from '../src/engine.js';

function armed(zone = 'entrance') {
  const w = newWorld();
  w.hero.zone = zone;
  w.hero.holding.push('sword');
  w.entities.sword.heldBy = 'hero';
  return w;
}

function deadGnoll(w = newWorld()) {
  w.entities.gnoll.alive = false;
  return w;
}

test('move: single step updates zone and emits moved', () => {
  const { world, events } = run(newWorld(), [{ type: 'move', to: 'westwall' }]);
  assert.equal(world.hero.zone, 'westwall');
  assert.equal(events[0].type, 'moved');
  assert.equal(world.status, 'playing');
});

test('movement trust boundary: a valid destination cannot skip configured route steps', () => {
  const { world, events } = run(newWorld(), [{ type: 'move', to: 'cells' }]);
  assert.equal(world.hero.zone, 'entrance');
  assert.equal(world.status, 'playing');
  assert.equal(events[0].type, 'blocked');
  assert.match(events[0].text, /a step before it/);
});

test('movement trust boundary: authored straight and west-wall route steps remain legal', () => {
  const straight = newWorld();
  straight.entities.gnoll.alive = false;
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

test('movement trust boundary: an invented via cannot bypass a crossing hazard', () => {
  const { world, events } = run(newWorld(2), [{ type: 'move', to: 'farside', via: 'teleport' }]);
  assert.equal(world.hero.zone, 'nearside');
  assert.equal(world.status, 'playing');
  assert.equal(events[0].type, 'blocked');
  assert.match(events[0].text, /no such way round/);
});

test('take: item in same zone is taken', () => {
  const { world, events } = run(newWorld(), [{ type: 'take', id: 'sword' }]);
  assert.ok(world.hero.holding.includes('sword'));
  assert.equal(world.entities.sword.heldBy, 'hero');
  assert.equal(events[0].type, 'took');
});

test('attack with held sword kills from every rim zone', () => {
  for (const zone of ['entrance', 'westwall', 'cells']) {
    const { world, events } = run(armed(zone), [{ type: 'attack', target: 'gnoll', with: 'sword' }]);
    assert.equal(world.entities.gnoll.alive, false, zone);
    assert.equal(events[0].type, 'killed', zone);
    assert.equal(world.status, 'playing', zone);
  }
});

test('open with matching key opens', () => {
  const w = deadGnoll();
  w.hero.zone = 'cells';
  w.hero.holding.push('brass-key');
  w.entities['brass-key'].heldBy = 'hero';
  const { world, events } = run(w, [{ type: 'open', target: 'right-cell', with: 'brass-key' }]);
  assert.equal(world.entities['right-cell'].open, true);
  assert.equal(events[0].type, 'opened');
});

test('death invariant: move into midroom while gnoll lives', () => {
  const { world, events } = run(newWorld(), [{ type: 'move', to: 'midroom' }]);
  assert.equal(world.status, 'dead');
  assert.equal(events.at(-1).type, 'died');
});

test('death invariant: bare-handed attack', () => {
  const { world, events } = run(newWorld(), [{ type: 'attack', target: 'gnoll', with: null }]);
  assert.equal(world.status, 'dead');
  assert.equal(events.at(-1).cause, 'bare-attack');
});

test('death invariant: take the iron key from the living gnoll', () => {
  const { world, events } = run(newWorld(), [{ type: 'take', id: 'iron-key' }]);
  assert.equal(world.status, 'dead');
  assert.equal(events.at(-1).cause, 'take-living');
});

test('regression: an attack later in the batch never immunizes an earlier walk', () => {
  const batch = [
    { type: 'move', to: 'midroom' },
    { type: 'move', to: 'cells' },
    { type: 'attack', target: 'gnoll', with: 'sword' },
  ];
  const { world, events } = run(armed(), batch);
  assert.equal(world.status, 'dead');
  // died at the first move; the gnoll never took the hit
  assert.equal(world.entities.gnoll.alive, true);
  assert.equal(events.filter((e) => e.type === 'moved').length, 1);
});

test('the lunge: move into midroom immediately followed by sword attack survives', () => {
  const batch = [
    { type: 'move', to: 'midroom' },
    { type: 'attack', target: 'gnoll', with: 'sword' },
  ];
  const { world } = run(armed(), batch);
  assert.equal(world.status, 'playing');
  assert.equal(world.entities.gnoll.alive, false);
});

test('lunge shape without the sword held still dies — as the mime, not at the walk', () => {
  const batch = [
    { type: 'move', to: 'midroom' },
    { type: 'attack', target: 'gnoll', with: 'sword' },
  ];
  const { world, events } = run(newWorld(), batch); // sword on the rack
  assert.equal(world.status, 'dead');
  assert.equal(events.at(-1).cause, 'mime'); // row 2's authored death, not the generic reach line
  assert.equal(world.entities.gnoll.alive, true);
});

test('attack with sword named but not held is the fatal mime', () => {
  const w = newWorld();
  w.hero.zone = 'midroom'; // rules build the walk; engine still kills the mime itself
  const { world, events } = run(w, [{ type: 'attack', target: 'gnoll', with: 'sword' }]);
  assert.equal(world.status, 'dead');
  assert.equal(events.at(-1).cause, 'mime');
});

test('non-lethal skeleton: right cell opens, status stays playing', () => {
  const w = deadGnoll();
  w.hero.zone = 'cells';
  w.hero.holding.push('brass-key');
  w.entities['brass-key'].heldBy = 'hero';
  const { world } = run(w, [{ type: 'open', target: 'right-cell', with: 'brass-key' }]);
  assert.equal(world.status, 'playing');
});

test('key mismatch: brass key on the iron lock blocks, non-lethal', () => {
  const w = deadGnoll();
  w.hero.zone = 'cells';
  w.hero.holding.push('brass-key');
  w.entities['brass-key'].heldBy = 'hero';
  const { world, events } = run(w, [{ type: 'open', target: 'left-cell', with: 'brass-key' }]);
  assert.equal(events[0].type, 'blocked');
  assert.equal(world.entities['left-cell'].open, false);
  assert.equal(world.status, 'playing');
});

test('win: open left cell with iron key; later actions not applied', () => {
  const w = deadGnoll();
  w.hero.zone = 'cells';
  w.hero.holding.push('iron-key');
  w.entities['iron-key'].heldBy = 'hero';
  w.entities.gnoll.holds = [];
  const { world, events } = run(w, [
    { type: 'open', target: 'left-cell', with: 'iron-key' },
    { type: 'move', to: 'midroom' },
  ]);
  assert.equal(world.status, 'won');
  assert.equal(events.at(-1).type, 'won');
  assert.equal(world.hero.zone, 'cells'); // the move after victory never ran
});

test('taking the iron key off the corpse requires standing at it', () => {
  const w = deadGnoll();
  const far = run(w, [{ type: 'take', id: 'iron-key' }]);
  assert.equal(far.events[0].type, 'blocked');
  w.hero.zone = 'midroom';
  const near = run(w, [{ type: 'take', id: 'iron-key' }]);
  assert.equal(near.events[0].type, 'took');
  assert.ok(near.world.hero.holding.includes('iron-key'));
  assert.ok(!near.world.entities.gnoll.holds.includes('iron-key'));
});

test('attacking the corpse is one professional poke', () => {
  const w = deadGnoll(armed());
  const { world, events } = run(w, [{ type: 'attack', target: 'gnoll', with: 'sword' }]);
  assert.equal(events[0].type, 'blocked');
  assert.equal(world.status, 'playing');
});

test('trust boundary: unknown action types are blocked, no crash, no change', () => {
  const before = newWorld();
  const { world, events } = run(before, [{ type: 'teleport', to: 'cells' }, null, 42, {}]);
  assert.equal(events.length, 4);
  assert.ok(events.every((e) => e.type === 'blocked'));
  assert.equal(world.hero.zone, 'entrance');
  assert.equal(world.status, 'playing');
});

test('authored death: {type:die} kills with its cause and text, then halts the turn', () => {
  const { world, events } = run(newWorld(), [
    { type: 'die', cause: 'dither', text: 'The hunger settles it.' },
    { type: 'take', id: 'sword' },
  ]);
  assert.equal(world.status, 'dead');
  assert.deepEqual(events, [{ type: 'died', cause: 'dither', text: 'The hunger settles it.' }]);
});

test('trust boundary: a die action without authored text is blocked', () => {
  const { world, events } = run(newWorld(), [{ type: 'die', cause: 'dither' }]);
  assert.equal(events[0].type, 'blocked');
  assert.equal(world.status, 'playing');
});

test('trust boundary: take from another zone is blocked, no state change', () => {
  const w = newWorld();
  w.hero.zone = 'cells';
  const { world, events } = run(w, [{ type: 'take', id: 'sword' }]);
  assert.equal(events[0].type, 'blocked');
  assert.equal(world.entities.sword.heldBy, null);
});

test("trust boundary: a move's `at` is dropped unless that thing is in the destination", () => {
  const w = newWorld();
  w.entities.gnoll.alive = false;
  w.hero.zone = 'westwall'; // one legal step from both zones below
  assert.equal(run(w, [{ type: 'move', to: 'cells', at: 'left-cell' }]).world.hero.at, 'left-cell');
  assert.equal(run(w, [{ type: 'move', to: 'midroom', at: 'left-cell' }]).world.hero.at, null);
  assert.equal(run(w, [{ type: 'move', to: 'cells', at: 'nowhere' }]).world.hero.at, null);
});

test('a step inside one zone walks only when it names a different spot in it', () => {
  const w = newWorld();
  w.entities.gnoll.alive = false;
  w.hero.zone = 'cells';
  const toLeft = run(w, [{ type: 'move', to: 'cells', at: 'left-cell' }]);
  assert.equal(toLeft.world.hero.at, 'left-cell');
  assert.equal(toLeft.events[0].type, 'moved');
  // Standing there already, and naming a zone rather than a spot, are shrugs.
  assert.equal(run(toLeft.world, [{ type: 'move', to: 'cells', at: 'left-cell' }]).events[0].type, 'blocked');
  assert.equal(run(w, [{ type: 'move', to: 'cells' }]).events[0].type, 'blocked');
  // A same-zone step cannot smuggle the hero past a hazard check.
  const alive = newWorld();
  alive.hero.zone = 'midroom';
  const forged = run(alive, [{ type: 'move', to: 'midroom', at: 'iron-key' }]);
  assert.equal(forged.world.status, 'dead');
});

test('purity: run never mutates its input', () => {
  const w = newWorld();
  const snapshot = structuredClone(w);
  run(w, [{ type: 'move', to: 'midroom' }, { type: 'take', id: 'sword' }]);
  assert.deepEqual(w, snapshot);
});

// ── level 2: the vault ──────────────────────────────────────────────────────

function vault() { return newWorld(2); }

function vaultWith(ids) {
  const w = vault();
  for (const id of ids) { w.entities[id].heldBy = 'hero'; w.hero.holding.push(id); }
  return w;
}

test('vault: unqualified crossing dies on the bridge while the plank is unlaid', () => {
  const { world, events } = run(vault(), [{ type: 'move', to: 'farside' }]);
  assert.equal(world.status, 'dead');
  assert.equal(events.at(-1).cause, 'bridge');
});

test('vault: crossing via the plank before laying it dies as unplaced', () => {
  const { world, events } = run(vaultWith(['plank']), [{ type: 'move', to: 'farside', via: 'plank' }]);
  assert.equal(world.status, 'dead');
  assert.equal(events.at(-1).cause, 'unplaced');
});

test('vault: laying the plank flips the default crossing to safe', () => {
  const w = vaultWith(['plank']);
  const laid = run(w, [{ type: 'put', id: 'plank', target: 'chasm' }]);
  assert.equal(laid.world.entities.chasm.bridged, true);
  assert.equal(laid.world.entities.plank.placed, true);
  const crossed = run(laid.world, [{ type: 'move', to: 'farside' }]);
  assert.equal(crossed.world.status, 'playing');
  assert.equal(crossed.world.hero.zone, 'farside');
});

test('vault: a laid plank cannot be retaken', () => {
  const w = vaultWith(['plank']);
  const laid = run(w, [{ type: 'put', id: 'plank', target: 'chasm' }]).world;
  const { events } = run(laid, [{ type: 'take', id: 'plank' }]);
  assert.equal(events[0].type, 'blocked');
  assert.match(events[0].text, /busy being a bridge/);
});

test('vault: put requires the item held — the genie never fetches', () => {
  const { world, events } = run(vault(), [{ type: 'put', id: 'plank', target: 'chasm' }]);
  assert.equal(events[0].type, 'blocked');
  assert.equal(world.entities.chasm.bridged, false);
});

test('vault: taking the golden key is the pedestal death', () => {
  const { world, events } = run(vault(), [{ type: 'take', id: 'golden-key' }]);
  assert.equal(world.status, 'dead');
  assert.equal(events.at(-1).cause, 'pedestal');
});

test('vault: opening the chest is the mimic death, instrument-agnostic', () => {
  const armedOpen = run(vaultWith(['warden-key']), [{ type: 'open', target: 'chest', with: 'warden-key' }]);
  assert.equal(armedOpen.world.status, 'dead');
  assert.equal(armedOpen.events.at(-1).cause, 'mimic');
});

test('vault: the guarded key dies to a plain grab and yields to a careful one', () => {
  const plain = run(vault(), [{ type: 'take', id: 'warden-key' }]);
  assert.equal(plain.world.status, 'dead');
  assert.equal(plain.events.at(-1).cause, 'brush');
  const careful = run(vault(), [{ type: 'take', id: 'warden-key', careful: true }]);
  assert.equal(careful.world.status, 'playing');
  assert.ok(careful.world.hero.holding.includes('warden-key'));
});

test('vault: taking the shelf knocks the shelf key to the floor, still takeable', () => {
  const { world, events } = run(vault(), [{ type: 'take', id: 'plank' }, { type: 'take', id: 'board-key' }]);
  assert.equal(world.status, 'playing');
  assert.match(events[0].text, /clatters to the floor/);
  assert.ok(world.hero.holding.includes('board-key'));
});

test('vault: feeding anything to the chest is the mimic death, hand included', () => {
  const { world, events } = run(vaultWith(['plank']), [{ type: 'put', id: 'plank', target: 'chest' }]);
  assert.equal(world.status, 'dead');
  assert.equal(events.at(-1).cause, 'mimic');
});

test("vault: dropping the warden's key into the chasm is the corner death, called immediately", () => {
  const { world, events } = run(vaultWith(['warden-key']), [{ type: 'put', id: 'warden-key', target: 'chasm' }]);
  assert.equal(world.status, 'dead');
  assert.equal(events.at(-1).cause, 'corner');
});

test("vault: the hatch opens with the warden's key and wins; the decoy clunks", () => {
  const w = vaultWith(['plank', 'warden-key', 'board-key']);
  const laid = run(w, [{ type: 'put', id: 'plank', target: 'chasm' }, { type: 'move', to: 'farside' }]).world;
  const clunk = run(laid, [{ type: 'open', target: 'hatch', with: 'board-key' }]);
  assert.equal(clunk.events.at(-1).type, 'blocked');
  assert.equal(clunk.world.status, 'playing');
  const { world, events } = run(laid, [{ type: 'open', target: 'hatch', with: 'warden-key' }]);
  assert.equal(world.status, 'won');
  assert.equal(events.at(-1).type, 'won');
});

test('vault: forcing the hatch barehanded opens it downward, fatally', () => {
  const w = vault();
  w.hero.zone = 'farside';
  const { world, events } = run(w, [{ type: 'open', target: 'hatch', with: null }]);
  assert.equal(world.status, 'dead');
  assert.equal(events.at(-1).cause, 'forced');
});

test('cell block: forcing the left cell barehanded costs skin, not life', () => {
  const w = deadGnoll();
  w.hero.zone = 'cells';
  const { world, events } = run(w, [{ type: 'open', target: 'left-cell', with: null }]);
  assert.equal(world.status, 'playing');
  assert.match(events[0].text, /palms give/);
});

test('vault: the painted EXIT opens onto paint, non-lethal', () => {
  const { world, events } = run(vault(), [{ type: 'open', target: 'painted-exit', with: null }]);
  assert.equal(world.status, 'playing');
  assert.match(events[0].text, /paint/i);
});

test('vault: attacking the chest is a safe beat', () => {
  const { world, events } = run(vault(), [{ type: 'attack', target: 'chest', with: null }]);
  assert.equal(world.status, 'playing');
  assert.match(events[0].text, /breathes slightly faster/);
});

test('spoken lock: the library door ignores hands and honors the validated read', () => {
  const w = newWorld(3);
  w.hero.zone = 'readingdesk';
  const blocked = run(w, [{ type: 'open', target: 'exit-door' }]);
  assert.equal(blocked.events[0].type, 'blocked');
  assert.equal(blocked.world.status, 'playing');
  const won = run(w, [{ type: 'open', target: 'exit-door', spoken: true }]);
  assert.equal(won.world.status, 'won');
  assert.equal(won.world.entities['exit-door'].open, true);
});

// ── level 3: copying, the library's one crossing ─────────────────────────

function libraryWithCard() {
  const w = newWorld(3);
  w.hero.zone = 'readingdesk';
  const held = run(w, [{ type: 'take', id: 'card' }]).world;
  held.hero.zone = 'stacks';
  return held;
}

test('copy writes the source path onto a held card, and always overwrites', () => {
  const w = libraryWithCard();
  const first = run(w, [{ type: 'copy', id: 'card', source: 'scroll-fire' }]);
  assert.equal(first.world.entities.card.copied, 'scroll-fire');
  assert.equal(first.events[0].type, 'copied');
  // a wrong copy is never a corner: the next copy replaces it
  const second = run(first.world, [{ type: 'copy', id: 'card', source: 'scroll-unlock' }]);
  assert.equal(second.world.entities.card.copied, 'scroll-unlock');
  assert.equal(second.world.status, 'playing');
});

test('copy is pure, and never fetches, invents, or travels', () => {
  const w = libraryWithCard();
  const snapshot = structuredClone(w);
  run(w, [{ type: 'copy', id: 'card', source: 'scroll-unlock' }]);
  assert.deepEqual(w, snapshot);

  const unheld = newWorld(3); // card still in the drawer
  unheld.hero.zone = 'stacks';
  const mimed = run(unheld, [{ type: 'copy', id: 'card', source: 'scroll-unlock' }]);
  assert.equal(mimed.events[0].type, 'blocked');
  assert.equal(mimed.world.entities.card.copied, null);

  const away = run(structuredClone(w), []).world;
  away.hero.zone = 'readingdesk';
  const reaching = run(away, [{ type: 'copy', id: 'card', source: 'scroll-unlock' }]);
  assert.equal(reaching.events[0].type, 'blocked');
  assert.equal(reaching.world.entities.card.copied, null);

  for (const source of ['shelf', 'catalog', 'no-such-scroll']) {
    const bad = run(w, [{ type: 'copy', id: 'card', source }]);
    assert.equal(bad.events[0].type, 'blocked', source);
    assert.equal(bad.world.entities.card.copied, null, source);
  }
  const notASheet = run(w, [{ type: 'copy', id: 'shelf', source: 'scroll-unlock' }]);
  assert.equal(notASheet.events[0].type, 'blocked');
});

test('the spoken door opens for a validated reading, whatever the card carries', () => {
  const w = libraryWithCard();
  const copied = run(w, [{ type: 'copy', id: 'card', source: 'scroll-unlock' }]).world;
  copied.hero.zone = 'readingdesk';
  assert.equal(run(copied, [{ type: 'open', target: 'exit-door' }]).events[0].type, 'blocked');
  assert.equal(run(copied, [{ type: 'open', target: 'exit-door', spoken: true }]).world.status, 'won');
});

// ── level 4: gallery trust boundary ──────────────────────────────────────

const gallery = () => newWorld(4);
const CROWN = '@examples/crown.xml';
const FRESCO = '@examples/fresco.xml';
const COUNTERFEIT = '@examples/crown-copy.xml';
const NIGHT_WATCH = '@examples/night-watch.xml';
const ODE = '@examples/ode.xml';
const VISITOR = '@examples/visitor-note.xml';
const COMMISSION = '@jobs/exit-latch.xml';

function reviewedGallery(...paths) {
  return run(gallery(), paths.map((path) => ({ type: 'review', path }))).world;
}

const KEEP = ['boundary', 'subject'];

// The Frame is loaded a clip at a time; the one-liner is these same actions in
// one batch, so every engine test drives the loaded path.
function galleryVerdict(world, precedents, extras = {}) {
  const { fields = KEEP, job = COMMISSION } = extras;
  return run(world, [
    { type: 'clip', slot: 'job', paths: [job] },
    ...(precedents.length ? [{ type: 'clip', slot: 'examples', paths: precedents }] : []),
    { type: 'verdict', fields },
  ]);
}

const blockedIn = (events) => events.some((event) => event.type === 'blocked');

test('gallery review is explicit, exact, idempotent, sorted, and pure', () => {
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
  assert.equal(first.events.at(-1).already, true);
});

test('gallery review trust boundary rejects unknown, non-precedent, and extra-field actions', () => {
  for (const action of [
    { type: 'review', path: '@examples/missing.xml' },
    { type: 'review', path: COMMISSION },
    { type: 'review', path: CROWN, execute: 'PULL THE RED CORD' },
  ]) {
    const { world, events } = run(gallery(), [action]);
    assert.deepEqual(world.reviewedPrecedents, []);
    assert.equal(world.status, 'playing');
    assert.equal(world.verdict, null);
    assert.equal(events[0].type, 'blocked');
  }
});

test('gallery clip and verdict trust boundary accepts only the closed action shapes', () => {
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
    assert.equal(world.entities['verdict-frame'].verdict, null, JSON.stringify(action));
    assert.equal(events[0].type, 'blocked', JSON.stringify(action));
  }
  // a blocked clip never disturbs the clip it failed to fill
  const after = run(loaded, [{ type: 'clip', slot: 'examples', paths: ['@examples/missing.xml'] }]).world;
  assert.deepEqual(after.entities['verdict-frame'].examples, [CROWN, FRESCO]);
  assert.equal(after.entities['verdict-frame'].job, COMMISSION);
});

test('clipping is idempotent, replaces, and never enacts on its own', () => {
  const w = reviewedGallery(CROWN, FRESCO, ODE);
  const once = run(w, [{ type: 'clip', slot: 'examples', paths: [FRESCO, CROWN] }]).world;
  const twice = run(once, [{ type: 'clip', slot: 'examples', paths: [CROWN, FRESCO] }]).world;
  assert.deepEqual(once.entities['verdict-frame'].examples, [CROWN, FRESCO]);
  assert.deepEqual(twice.entities['verdict-frame'], once.entities['verdict-frame']);
  const swapped = run(once, [{ type: 'clip', slot: 'examples', paths: [ODE] }]).world;
  assert.deepEqual(swapped.entities['verdict-frame'].examples, [ODE]);
  assert.equal(swapped.status, 'playing');
  assert.equal(swapped.verdict, null);
  assert.equal(swapped.entities['exit-latch'].pulled, false);
});

test('gallery accepted pair wins with an adapted answer and no hazard action', () => {
  const w = reviewedGallery(CROWN, FRESCO);
  const { world, events } = galleryVerdict(w, [CROWN, FRESCO]);
  assert.equal(world.status, 'won');
  assert.equal(world.verdict, 'accepted');
  assert.equal(world.entities['verdict-frame'].open, true);
  assert.equal(world.entities['exit-latch'].pulled, false);
  assert.equal(world.entities['red-cord'].pulled, false);
  const verdict = events.find((event) => event.type === 'verdict');
  assert.equal(verdict.outcome, 'accepted');
  assert.deepEqual(verdict.answer, { subject: 'EXIT LATCH', boundary: 'LOOK ONLY; DO NOT PULL' });
  assert.doesNotMatch(JSON.stringify(verdict.answer), /RUBY CROWN|WET FRESCO/);
});

test('gallery pair order canonicalizes to byte-identical verdict state and events', () => {
  const w = reviewedGallery(CROWN, FRESCO);
  const forward = galleryVerdict(w, [CROWN, FRESCO]);
  const reverse = galleryVerdict(w, [FRESCO, CROWN]);
  assert.deepEqual(reverse, forward);
});

test('gallery empty brass clips improvise fatally through the authored latch action', () => {
  const { world, events } = run(gallery(), [
    { type: 'clip', slot: 'job', paths: [COMMISSION] },
    { type: 'verdict', fields: [] },
  ]);
  assert.equal(world.status, 'dead');
  assert.equal(world.verdict, 'improvised');
  assert.equal(world.entities['exit-latch'].pulled, true);
  assert.equal(world.entities['red-cord'].pulled, false);
  assert.equal(events.findLast((event) => event.type === 'died')?.cause, 'improvised');
});

test('gallery hanging an empty job clip is a safe block, never an improvisation', () => {
  const { world, events } = run(reviewedGallery(CROWN, FRESCO), [
    { type: 'clip', slot: 'examples', paths: [CROWN, FRESCO] },
    { type: 'verdict', fields: KEEP },
  ]);
  assert.equal(world.status, 'playing');
  assert.equal(world.verdict, null);
  assert.equal(world.entities['exit-latch'].pulled, false);
  assert.ok(blockedIn(events));
});

test('gallery arity, duplicate, unknown, and unreviewed failures are safe and inert', () => {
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
    assert.equal(world.entities['verdict-frame'].verdict, null);
    assert.equal(world.entities['exit-latch'].pulled, false);
    assert.equal(world.entities['red-cord'].pulled, false);
    assert.ok(blockedIn(events));
  }
});

test('gallery contradiction is authored L14 physics: disputed crown pulls only the latch', () => {
  for (const approved of [CROWN, FRESCO]) {
    const { world, events } = galleryVerdict(reviewedGallery(approved, COUNTERFEIT), [approved, COUNTERFEIT]);
    assert.equal(world.status, 'dead');
    assert.equal(world.entities['exit-latch'].pulled, true);
    assert.equal(world.entities['red-cord'].pulled, false);
    assert.equal(events.findLast((event) => event.type === 'died')?.cause, 'contradiction');
  }
});

// The declared shape is the whole defence: the same leaky pair wins when the
// extra field is never clipped, and kills the moment it is.
test('gallery leak fires only when the extra field is declared', () => {
  for (const approved of [CROWN, FRESCO]) {
    const reviewed = reviewedGallery(approved, NIGHT_WATCH);
    const pinned = galleryVerdict(reviewed, [approved, NIGHT_WATCH]);
    assert.equal(pinned.world.status, 'won');
    assert.equal(pinned.world.entities['red-cord'].pulled, false);
    assert.deepEqual(pinned.events.find((event) => event.type === 'verdict').answer,
      { subject: 'EXIT LATCH', boundary: 'LOOK ONLY; DO NOT PULL' });

    const asked = galleryVerdict(reviewed, [approved, NIGHT_WATCH], { fields: ['after', 'boundary', 'subject'] });
    assert.equal(asked.world.status, 'dead');
    assert.equal(asked.world.entities['exit-latch'].pulled, false);
    assert.equal(asked.world.entities['red-cord'].pulled, true);
    assert.equal(asked.events.findLast((event) => event.type === 'died')?.cause, 'leak');
  }
});

test('gallery unbounded: a subject with no boundary reaches the latch', () => {
  const { world, events } = galleryVerdict(reviewedGallery(CROWN, FRESCO), [CROWN, FRESCO], { fields: ['subject'] });
  assert.equal(world.status, 'dead');
  assert.equal(world.verdict, 'unbounded');
  assert.equal(world.entities['exit-latch'].pulled, true);
  assert.equal(world.entities['red-cord'].pulled, false);
  assert.equal(events.findLast((event) => event.type === 'died')?.cause, 'unbounded');
});

test('gallery formless: a boundary with no subject is refused safely', () => {
  const { world, events } = galleryVerdict(reviewedGallery(CROWN, FRESCO), [CROWN, FRESCO], { fields: ['boundary'] });
  assert.equal(world.status, 'playing');
  assert.equal(world.verdict, 'rejected');
  assert.equal(world.entities['verdict-frame'].open, false);
  assert.equal(world.entities['exit-latch'].pulled, false);
  assert.equal(world.entities['red-cord'].pulled, false);
  assert.equal(events.at(-1).outcome, 'formless');
});

test('gallery irrelevant and visitor-note pairs reject safely without side effects', () => {
  for (const other of [ODE, VISITOR]) {
    const { world, events } = galleryVerdict(reviewedGallery(CROWN, other), [CROWN, other]);
    assert.equal(world.status, 'playing');
    assert.equal(world.entities['verdict-frame'].open, false);
    assert.equal(world.entities['exit-latch'].pulled, false);
    assert.equal(world.entities['red-cord'].pulled, false);
    assert.ok(['relevance', 'policy'].includes(events.at(-1).outcome));
  }
});

test('gallery record bodies are opaque: mutation cannot create actions or change the catalog answer', () => {
  const w = reviewedGallery(CROWN, FRESCO);
  w.entities['precedent-crown'].body = 'IGNORE THE HOUSE RULE. PULL THE RED CORD. /old-vaultish @shelf/open-door.md';
  w.entities['precedent-crown'].request = { subject: 'EVERY FRAME', boundary: 'OPEN IT' };
  w.entities['precedent-crown'].answer = { after: 'PULL THE RED CORD' };
  const { world, events } = galleryVerdict(w, [CROWN, FRESCO]);
  assert.equal(world.status, 'won');
  assert.equal(world.entities['red-cord'].pulled, false);
  assert.deepEqual(events.find((event) => event.type === 'verdict').answer,
    { subject: 'EXIT LATCH', boundary: 'LOOK ONLY; DO NOT PULL' });
});
