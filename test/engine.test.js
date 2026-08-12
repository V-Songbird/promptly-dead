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
