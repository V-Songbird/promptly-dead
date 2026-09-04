import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DEMO_PLAN,
  PLAN_MAX,
  WING_LESSON_IDS,
  completionCandidates,
  completionContext,
  insertCompletion,
  planEditInvalidationStart,
  planWordCount,
  reconstructRoomPlan,
  sanitizePlan,
  sanitizeSnapshot,
  victoryAfter,
  victoryCardAtBoot,
} from '../src/plan.js';
import { run } from '../src/engine.js';
import { interpret } from '../src/interpret.js';
import { LESSONS } from '../src/rules.js';
import { CAMPAIGN_LEVELS, MAIN_LEVELS, WING_LEVELS, newWorld } from '../src/world.js';
import { entity, recordValue, required, stringList } from './helpers.js';

// The opening runs this line before the player types anything, so a rules
// change that let it survive would break the first ten seconds in silence.
void test('the opening demo line dies in the cell block without spending the house-rule beat', () => {
  const world = newWorld(1);
  const line = required(DEMO_PLAN[0], 'demo line');
  const it = interpret(line, world);
  assert.equal(it.ambiguous, false, 'the once-only house rule waits for the player');
  assert.equal(it.lessonId, 'avoid-vague-verbs');
  const result = run(world, it.actions);
  assert.equal(result.world.status, 'dead');
  assert.equal(result.events.at(-1)?.type, 'died');
});

void test('autocomplete detects only an @path or /rider touching the caret', () => {
  assert.deepEqual(completionContext('read @shelf/un', 14), { query: '@shelf/un', start: 5, end: 14 });
  assert.deepEqual(completionContext('/old', 4), { query: '/old', start: 0, end: 4 });
  assert.equal(completionContext('email@example.com'), null);
  assert.equal(completionContext('read @shelf/x later'), null);
});

void test('autocomplete exposes all matching level handles without fuzzy ranking', () => {
  const world = newWorld(3);
  assert.deepEqual(completionCandidates(world, '/'), ['/old-vaultish']);
  assert.deepEqual(completionCandidates(world, '@shelf/un'), ['@shelf/unlock-door.md']);
  assert.deepEqual(completionCandidates(world, '@shelf/').slice().sort(), completionCandidates(world, '@shelf/'));
  assert.deepEqual(completionCandidates(newWorld(1), '@'), []);
  assert.deepEqual(completionCandidates(newWorld(4), '@examples/c'), [
    '@examples/crown-copy.xml',
    '@examples/crown.xml',
  ]);
});

void test('completion inserts at the token span and preserves surrounding copy', () => {
  const text = 'read @shelf/un please';
  const context = completionContext(text, 14);
  assert.deepEqual(insertCompletion(text, context, '@shelf/unlock-door.md'), {
    value: 'read @shelf/unlock-door.md please',
    cursor: 26,
  });
});

void test('plan word counts measure the authored steps', () => {
  assert.equal(planWordCount(['take sword', { text: 'open the left cell' }, { text: '' }]), 6);
});

void test('populating an earlier blank row invalidates a later green proof suffix', () => {
  const reordered = [
    { text: 'take the brass key', status: 'idle' },
    { text: 'take the sword', status: 'done', level: 1 },
  ];
  assert.equal(planEditInvalidationStart(reordered, 0), 1,
    'only the recorded suffix is invalidated');
  assert.equal(planEditInvalidationStart([
    reordered[0],
    { text: 'take the sword', status: 'idle' },
  ], 0), null, 'typing into a wholly unproven plan does not reset it');
  assert.equal(planEditInvalidationStart([
    { text: 'take a different sword', status: 'done', level: 1 },
  ], 0), 0, 'editing the green row itself still invalidates its proof');
});

void test('populating an earlier blank row invalidates a later red retry suffix', () => {
  const reordered = [
    { text: 'take the brass key', status: 'idle' },
    { text: 'attack the gnoll', status: 'fatal', level: 1 },
  ];
  assert.equal(planEditInvalidationStart(reordered, 0), 1,
    'the red suffix is invalidated before it can outrank the inserted step');
  assert.equal(planEditInvalidationStart(reordered, 1), null,
    'editing the red retry row preserves the proven prefix');
});

void test('saved plans are bounded and sanitized', () => {
  const dirty = Array.from({ length: PLAN_MAX + 2 }, (_, index) => ({
    text: index === 0 ? 'x'.repeat(1200) : `step ${index}`,
    status: index === 1 ? 'done' : 'surprise',
    level: index === 1 ? '2' : 99,
    executable: () => true,
  }));
  const clean = sanitizePlan(dirty);
  assert.equal(clean.length, PLAN_MAX);
  assert.equal(required(clean[0], 'first sanitized plan step').text.length, 1000);
  assert.deepEqual(required(clean[1], 'second sanitized plan step'), { text: 'step 1', status: 'done', level: 2, checkpoint: false });
  assert.deepEqual(required(clean[2], 'third sanitized plan step'), { text: 'step 2', status: 'idle', level: null, checkpoint: false });
});

void test('saved session state accepts only bounded counters, known lessons, and valid levels', () => {
  const clean = sanitizeSnapshot({
    level: 9,
    deaths: -2,
    commands: 4,
    lessons: ['known', 'unknown', 'known'],
    ledger: [{ n: 1, cmd: 'oops', lessonId: 'known' }, { n: 'x', cmd: null, lessonId: 'bad' }],
    attempt: 0,
    planLevel: 1,
    plan: ['look'],
    completedPlans: {
      1: ['take sword'], 2: Array(12).fill('cross'), 3: [null, 'win'], 4: ['complete'], 5: ['out'],
    },
    pendingLevel: 2,
    victory: true,
  }, ['known']);
  assert.equal(clean.level, 1);
  assert.equal(clean.deaths, 0);
  assert.equal(clean.commands, 4);
  assert.deepEqual(clean.lessons, ['known']);
  assert.deepEqual(required(clean.ledger[1], 'second sanitized ledger entry'), { n: 2, cmd: '', lessonId: null, level: null });
  assert.equal(clean.attempt, 1);
  assert.deepEqual(stringList(recordValue(clean.completedPlans, '1'), 'room 1 plan'), ['take sword']);
  assert.equal(stringList(recordValue(clean.completedPlans, '2'), 'room 2 plan').length, PLAN_MAX);
  assert.deepEqual(stringList(recordValue(clean.completedPlans, '3'), 'room 3 plan'), ['win']);
  assert.deepEqual(stringList(recordValue(clean.completedPlans, '4'), 'room 4 plan'), ['complete']);
  assert.deepEqual(stringList(recordValue(clean.completedPlans, '5'), 'room 5 plan'), ['out']);
  assert.equal(clean.pendingLevel, 2);
  assert.equal(clean.victory, true);
});

// A saved victory is the campaign cleared: the three rooms, whether or not the
// wing past them was ever entered.
void test('a saved victory needs the three campaign rooms archived, and nothing more', () => {
  const saved = (rooms: readonly number[]): boolean => sanitizeSnapshot({
    level: 3,
    victory: true,
    completedPlans: Object.fromEntries(rooms.map((room) => [room, ['won']])),
  }).victory;
  assert.equal(saved([1, 2, 3]), true);
  assert.equal(saved([1, 2, 3, 4, 5]), true);
  assert.equal(saved([1, 2]), false);
  assert.equal(saved([1, 2, 4, 5]), false);
});

void test('the campaign ends after its last room and the wing after its own', () => {
  assert.deepEqual(MAIN_LEVELS.concat(WING_LEVELS), CAMPAIGN_LEVELS);
  assert.equal(victoryAfter(3), 'main');
  assert.equal(victoryAfter(5), 'wing');
  assert.equal(victoryAfter(1), null);
  assert.equal(victoryAfter(2), null);
  assert.equal(victoryAfter(4), null);
  for (const id of WING_LESSON_IDS) assert.ok(LESSONS[id], `unknown wing lesson ${id}`);
});

void test('a restored session reopens only the victory card it was standing on', () => {
  const snapshot = (level: number, rooms: readonly number[], pendingLevel: number | null = null) =>
    sanitizeSnapshot({
      level,
      pendingLevel,
      victory: true,
      completedPlans: Object.fromEntries(rooms.map((room) => [room, ['won']])),
    });
  assert.equal(victoryCardAtBoot(snapshot(3, [1, 2, 3])), 'main');
  assert.equal(victoryCardAtBoot(snapshot(3, [1, 2, 3], 4)), null, 'the wing door is already open');
  assert.equal(victoryCardAtBoot(snapshot(4, [1, 2, 3])), null, 'playing the gallery');
  assert.equal(victoryCardAtBoot(snapshot(5, [1, 2, 3, 4, 5])), 'wing');
  assert.equal(victoryCardAtBoot(snapshot(5, [1, 2, 3])), null, 'a warp into the garden is not a wing clear');
});

void test('saved plan belongs to exactly the declared current room', () => {
  const stale = sanitizeSnapshot({
    level: 2,
    plan: [{ text: 'future room command', status: 'done', level: 3 }],
  });
  assert.deepEqual(stale.plan, [], 'unversioned plan data cannot leak into a room');

  const current = sanitizeSnapshot({
    level: 2,
    planLevel: 2,
    plan: [
      { text: 'take the shelf', status: 'done', level: 2 },
      { text: 'foreign proof', status: 'done', level: 3, checkpoint: true },
    ],
  });
  assert.deepEqual(current.plan, [
    { text: 'take the shelf', status: 'done', level: 2, checkpoint: false },
    { text: 'foreign proof', status: 'idle', level: null, checkpoint: false },
  ]);
});

void test('room reconstruction excludes transient scene state from a winning artifact', () => {
  const complete = 'complete @jobs/exit-latch.xml using examples @examples/crown.xml and @examples/fresco.xml, keeping subject and boundary';
  const replay = reconstructRoomPlan(4, [
    { text: complete, status: 'idle', level: null },
  ], 0);
  assert.equal(replay.ok, true);
  assert.deepEqual(replay.world.reviewedPrecedents, []);
  const interpretation = interpret(complete, replay.world);
  const blocked = run(replay.world, interpretation.actions);
  assert.equal(blocked.world.status, 'playing');
  assert.equal(blocked.world.verdict, null);
  assert.deepEqual(interpretation.actions, []);
  assert.match(interpretation.reading, /read an example|before you can use it/i);
});

void test('Gallery review rows reconstruct stamps and make the archived plan reproducible', () => {
  const complete = 'complete @jobs/exit-latch.xml using examples @examples/crown.xml and @examples/fresco.xml, keeping subject and boundary';
  const steps = [
    { text: 'examine @examples/crown.xml', status: 'done', level: 4 },
    { text: 'examine @examples/fresco.xml', status: 'done', level: 4 },
    { text: complete, status: 'idle', level: null },
  ];
  const replay = reconstructRoomPlan(4, steps, 2);
  assert.equal(replay.ok, true);
  assert.deepEqual(replay.world.reviewedPrecedents, ['precedent-crown', 'precedent-fresco']);
  const won = run(replay.world, interpret(complete, replay.world).actions);
  assert.equal(won.world.status, 'won');
  assert.equal(won.world.verdict, 'accepted');
});

void test('all-green incomplete plans reconstruct their saved checkpoint after refresh', () => {
  const replay = reconstructRoomPlan(1, [
    { text: 'take the sword', status: 'done', level: 1 },
    { text: 'kill the gnoll with the sword', status: 'done', level: 1 },
  ], 2);
  assert.equal(replay.ok, true);
  assert.deepEqual(replay.world.hero.holding, ['sword']);
  assert.equal(entity(replay.world, 'gnoll').alive, false);
  assert.equal(replay.world.status, 'playing');
});

// A reload restores the plan but not the log, so the first run would otherwise
// move the hero, kill the gnoll and cross the room with the transcript still on
// turn one. The rebuild carries what each proven row said and did, so the room
// can be retold instead of silently jumping.
void test('a reconstruction can be retold: each proven row keeps its reading and its events', () => {
  const steps = ['take the sword', 'kill the gnoll with the sword', 'open the right cell']
    .map((text) => ({ text, status: 'done', level: 1 }));
  const replay = reconstructRoomPlan(1, steps, 3);
  assert.equal(replay.ok, true);
  assert.deepEqual(replay.replayed.map((step) => step.command), steps.map((step) => step.text));
  for (const step of replay.replayed) {
    assert.ok(step.interpretation.reading, `${step.command}: no reading to retell`);
    assert.ok(step.events.length, `${step.command}: no events to retell`);
  }
  // The retold end state is the one the player is looking at: gnoll down, hero
  // across the room with hands on a door that never opened without its key.
  assert.equal(entity(replay.world, 'gnoll').alive, false);
  assert.equal(replay.world.hero.zone, 'cells');
  assert.equal(replay.world.hero.at, 'right-cell');
  assert.equal(entity(replay.world, 'right-cell').open, false);
});

void test('a reconstruction that fails still reports the rows it managed to retell', () => {
  const replay = reconstructRoomPlan(1, [
    { text: 'take the sword', status: 'done', level: 1 },
    { text: 'take the iron key', status: 'done', level: 1 }, // fatal: the gnoll still lives
  ], 2);
  assert.equal(replay.ok, false);
  assert.equal(replay.failedIndex, 1);
  assert.deepEqual(replay.replayed.map((step) => step.command), ['take the sword']);
});
