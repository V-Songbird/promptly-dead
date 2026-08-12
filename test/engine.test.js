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
