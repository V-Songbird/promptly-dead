// game.test.js — through the seam: catalog integrity, every golden trap,
// pruning, fizzle safety, the winning playthrough, determinism.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CAMPAIGN_LEVELS, LEVELS, MAIN_LEVELS, findByAlias, newWorld, worstChoice } from '../src/world.js';
import { run } from '../src/engine.js';
import { interpret } from '../src/interpret.js';
import { ANTIC_GROUP_OF, ANTIC_VERBS, GALLERY_VERDICTS, RULES_BY_LEVEL, LESSONS, anticBeat, lessonTemplate } from '../src/rules.js';
import { WING_LESSON_IDS, nextStep } from '../src/plan.js';
import type { CampaignLevel, EngineEvent, WorldState, WorldStatus } from '../src/model.js';
import {
  entity,
  eventAt,
  eventOfType,
  findEventOfType,
  lastEvent,
  lastEventOfType,
  required,
} from './helpers.js';

function play(world: WorldState, cmd: string) {
  const it = interpret(cmd, world);
  const res = run(world, it.actions);
  return { it, world: res.world, events: res.events };
}

function playAll(cmds: readonly string[], world: WorldState = newWorld()) {
  let w = world;
  let last: ReturnType<typeof play> | null = null;
  for (const c of cmds) { last = play(w, c); w = last.world; }
  return { world: w, last };
}

const KILL = ['take the sword', 'kill the gnoll with the sword'];

function campaignLevel(value: string): CampaignLevel {
  const level = Number(value);
  if (level === 1 || level === 2 || level === 3 || level === 4 || level === 5) return level;
  throw new TypeError(`unknown campaign level: ${value}`);
}

// ── catalog integrity ───────────────────────────────────────────────────────

void test('catalog integrity: lessons, flaws, aliases, entity ids — all levels', () => {
  assert.equal(Object.keys(LESSONS).length, 15);
  for (const l of Object.values(LESSONS)) {
    assert.ok(l.title && l.tip && l.card && l.template);
    // A per-room override earns its place only by differing from the default.
    for (const [level, t] of Object.entries(l.templates ?? {})) {
      assert.ok(LEVELS[campaignLevel(level)], `${l.title}: template for unknown level ${level}`);
      assert.ok(t && t !== l.template, `${l.title}: level ${level} override repeats the default`);
    }
  }
  const seen = new Set();
  for (const [level, rules] of Object.entries(RULES_BY_LEVEL)) {
    const w = newWorld(Number(level));
    const aliases = new Set(Object.values(w.entities).flatMap((e) => e.aliases));
    const ids = new Set(Object.keys(w.entities));
    for (const r of rules) {
      assert.ok(r.id && !seen.has(r.id), `duplicate or missing id: ${r.id}`);
      seen.add(r.id);
      if (r.flaw) assert.ok(r.lessonId, `${r.id}: flaw without lessonId`);
      if (r.lessonId) assert.ok(LESSONS[r.lessonId], `${r.id}: unknown lessonId ${r.lessonId}`);
      if (r.flawKind) assert.ok(['said', 'evidence', 'excess'].includes(r.flawKind), r.id);
      if (r.match.noun && !['*all*', 'none'].includes(r.match.noun)) {
        assert.ok(aliases.has(r.match.noun), `${r.id}: alias '${r.match.noun}' not canonical`);
      }
      if (r.match.target) {
        for (const t of [r.match.target].flat()) assert.ok(ids.has(t), `${r.id}: unknown target ${t}`);
      }
      if (r.match.instrument && r.match.instrument !== 'none') {
        assert.ok(ids.has(r.match.instrument), `${r.id}: unknown instrument ${r.match.instrument}`);
      }
    }
  }
  // The per-level fallback table is hand-authored the same way the rows are,
  // and it is read at the exact moment the player has just died. A typo here is
  // not a wrong lesson line, it is a throw after the world already moved.
  for (const level of CAMPAIGN_LEVELS) {
    for (const [cause, f] of Object.entries(LEVELS[level].fallbackFlaws ?? {})) {
      assert.ok(f.flaw, `level ${level} ${cause}: no flaw`);
      assert.ok(LESSONS[f.lessonId], `level ${level} ${cause}: unknown lessonId ${f.lessonId}`);
      if (f.flawKind) assert.ok(['said', 'evidence', 'excess'].includes(f.flawKind), `level ${level} ${cause}`);
    }
  }
});

// The campaign's victory card says the three rooms hold every lesson but the
// wing's three. That sentence is built from data, and this keeps the data true:
// a lesson that moves rooms has to move here too.
void test('the three campaign rooms teach every lesson except the three the wing holds', () => {
  const taught = new Set<string>(['one-step-at-a-time']); // the compound-death lesson any room can give
  for (const [level, rules] of Object.entries(RULES_BY_LEVEL)) {
    if (!MAIN_LEVELS.some((room) => room === Number(level))) continue;
    for (const rule of rules) if (rule.lessonId) taught.add(rule.lessonId);
  }
  for (const level of MAIN_LEVELS) {
    for (const f of Object.values(LEVELS[level].fallbackFlaws ?? {})) taught.add(f.lessonId);
  }
  const expected = Object.keys(LESSONS).filter((id) => !WING_LESSON_IDS.includes(id)).sort();
  assert.deepEqual([...taught].sort(), expected);
  for (const id of WING_LESSON_IDS) assert.ok(!taught.has(id), `${id} is taught before the wing`);
});

// A death card is read once and the room restarts around it, so it may quote
// the exact words that win. A survivable outcome's lesson line stays on screen
// while the player keeps playing, so it names the KIND of thing that was
// missing and never the answer. This sweeps every survivable flaw in the game.
void test('survivable lessons name what was missing, never the words that win', () => {
  const ANSWERS: Partial<Record<CampaignLevel, RegExp>> = {
    1: /iron key|left cell|prisoner's cell|with the sword/i,
    2: /warden's key|dead hand|square one|the crossing, the key, the hatch/i,
    3: /unlock-door/i,
    5: /north gate|bell rope|along the hedge|far end|bringing back/i,
  };
  const SWEEP: readonly (readonly [CampaignLevel, () => WorldState, readonly string[] | null])[] = [
    [1, () => newWorld(), [
      'attack the monster', 'take the key', 'take the iron key', 'take everything',
      'open the cell', 'open the right cell', 'open the left cell', 'open the door',
      'unlock the cell', 'use the key on the door', 'go to the cell', 'go to the left cell',
      'sneak past the monster', 'run', 'talk to the monster', 'talk to the prisoner',
      'free the prisoner', "free the prisoner, staying out of the gnoll's reach", 'hide',
      'take the key and open the cell',
    ]],
    [1, () => playAll(KILL).world, null],
    [1, () => playAll([...KILL, 'take the brass key']).world, null],
    [1, () => playAll([...KILL, 'take the iron key']).world, null],
    [2, () => newWorld(2), [
      'find the way out', 'escape', 'open the exit', 'open the door', 'open the hatch',
      'open the hatch with the golden key', 'take the key', 'take the rusty key',
      "take the warden's key", 'take the golden key', 'take everything',
      'put the plank across the chasm', 'cross the chasm', 'cross the chasm on the bridge',
      'open the chest', 'go to the far side',
    ]],
    [2, () => playAll(['take the shelf', 'lay the shelf across the chasm'], newWorld(2)).world, null],
    [3, () => newWorld(3), [
      'open the door', 'read the scroll', 'read @shelf/unlock-door.md',
      '/old-vaultish read @shelf/unlock-door.md', '/old-vaultish read the card at the door',
      '/old-vaultish read the card', 'copy the scroll onto the card',
      'copy @shelf/unlock-door.md onto the card', 'copy the shelf onto the card',
      'take the unlocking scroll',
    ]],
    [3, () => playAll(['take the blank card'], newWorld(3)).world, null],
    [3, () => carrying('@shelf/unlock-door.md'), null],
    [5, () => newWorld(5), [
      'go to the gate', 'go to the far end along the hedge', 'open the gate', 'open the north gate',
      'open the north gate along the hedge', 'ring the bell', 'read the notes', 'take the rope',
      'send a scout', 'send a scout to the far end', 'send a scout to the far end along the hedge',
      'send a scout to the gate, bringing back which gate is unbarred',
      'send a scout to the far end, bringing back everything',
      "examine the gardener's board", 'ask the archers about the gates',
    ]],
    // one scout home: the words are disarmed, and nothing the room says after
    // that may start quoting the line that opens the gate either
    [5, () => playAll(['send a scout to the far end, bringing back which gate is unbarred'], newWorld(5)).world, null],
  ];
  let checked = 0;
  let commands: readonly string[] | null = null;
  for (const [level, make, list] of SWEEP) {
    commands = list ?? commands;
    for (const cmd of required(commands, `level ${level} sweep commands`)) {
      const { it, world } = play(make(), cmd);
      if (!it.flaw || world.status !== 'playing') continue;
      checked += 1;
      assert.doesNotMatch(it.flaw, required(ANSWERS[level], `level ${level} answer pattern`),
        `level ${level} "${cmd}" survives and its lesson gives the room away: ${it.flaw}`);
    }
  }
  assert.ok(checked > 15, `expected a broad sweep, checked only ${checked}`);
});

void test("'talk with someone' addresses them; 'with' stays an instrument elsewhere", () => {
  const warden = interpret('talk with the warden moth', vault());
  assert.match(warden.reading, /warden/i);
  assert.equal(warden.flaw, null);
  assert.match(interpret('speak with warden moth', vault()).reading, /warden/i);
  // The instrument slot must survive untouched for every other verb.
  const armed = playAll(['take the sword'], newWorld()).world;
  const kill = interpret('kill the gnoll with the sword', armed);
  assert.ok(kill.actions.some((a) => a.type === 'attack' && a.with === 'sword'));
});

// A player who names the cell, the key, the occupant and the cell not to touch
// has said everything the room asks for. The instrument guard used to read
// 'the one with Pip inside' as the tool because a trailing clause followed it.
void test('a clause after the instrument does not steal the tool slot', () => {
  const armed = playAll(['take the sword', 'kill the gnoll with the sword', 'take the iron key']).world;
  const command = 'open the left cell with the iron key, the one with Pip inside, and do not touch the right cell';
  const { it, world } = play(armed, command);
  assert.ok(it.actions.some((a) => a.type === 'open' && a.target === 'left-cell' && a.with === 'iron-key'));
  assert.equal(world.status, 'won');
  // The guard it de-anchored still holds: 'with the gnoll in it' is not a tool.
  const dither = interpret('open the cell with the gnoll in it', armed);
  assert.ok(dither.flaw);
  assert.ok(!dither.actions.some((a) => 'with' in a && a.with === 'gnoll'));
});

// The room shows a name; typing that name back must work. Warden Moth failed
// this and fizzled as an unknown noun, which reads as the parser being broken
// rather than the player being imprecise.
void test('every entity answers to the name the room displays', () => {
  const plain = (text: string) => text.toLowerCase().replace(/^(?:the|a|an)\s+/, '').replace(/’/g, "'");
  for (const level of CAMPAIGN_LEVELS) {
    const world = newWorld(level);
    for (const [id, entity] of Object.entries(world.entities)) {
      assert.ok(
        entity.aliases.map(plain).includes(plain(entity.name)),
        `level ${level}: ${id} is called "${entity.name}" but does not answer to it`,
      );
    }
  }
});

// ── golden traps (trio each: flaw named, lesson right, terminal event right) ─

void test('golden: attack the monster → L2 → died', () => {
  const { it, world } = play(newWorld(), 'attack the monster');
  assert.ok(it.flaw);
  assert.equal(it.lessonId, 'state-the-instrument');
  assert.equal(world.status, 'dead');
});

void test('golden: attack the monster while holding the sword → still L2 → died', () => {
  const { world: w } = playAll(['take the sword']);
  const { it, world } = play(w, 'attack the monster');
  assert.equal(it.lessonId, 'state-the-instrument');
  assert.match(it.reading, /never mentioned the sword/);
  assert.equal(world.status, 'dead');
});

void test('golden: carefully attack the monster → adverbs choose nothing → died', () => {
  const { it, world } = play(newWorld(), 'carefully attack the monster');
  assert.equal(it.lessonId, 'state-the-instrument');
  assert.match(it.reading, /[Aa]dverbs choose nothing/);
  assert.equal(world.status, 'dead');
});

void test('golden: attack the gnoll with the sword (not held) → L4 mime → died', () => {
  const { it, world, events } = play(newWorld(), 'attack the gnoll with the sword');
  assert.ok(it.flaw);
  assert.equal(it.lessonId, 'order-the-steps');
  assert.equal(world.status, 'dead');
  assert.equal(lastEventOfType(events, 'died').cause, 'mime'); // the authored applauds-with-its-teeth death
});

void test('golden: take the key (gnoll alive) → L1 → died', () => {
  const { it, world } = play(newWorld(), 'take the key');
  assert.ok(it.flaw);
  assert.equal(it.lessonId, 'name-your-referent');
  assert.equal(world.status, 'dead');
  assert.ok(it.flawSpan, 'flawSpan should locate "key" in the raw command');
});

void test('golden: take the key (gnoll dead) → L1 setback, brass taken, non-lethal', () => {
  const { world: w } = playAll(KILL);
  const { it, world } = play(w, 'take the key');
  assert.equal(it.lessonId, 'name-your-referent');
  assert.equal(world.status, 'playing');
  assert.ok(world.hero.holding.includes('brass-key'));
});

void test('golden: take the iron key (gnoll alive) → L4 → died', () => {
  const { it, world } = play(newWorld(), 'take the iron key');
  assert.ok(it.flaw);
  assert.equal(it.lessonId, 'order-the-steps');
  assert.equal(world.status, 'dead');
});

void test('golden: go to the cell (gnoll alive) → L3 → died', () => {
  const { it, world } = play(newWorld(), 'go to the cell');
  assert.ok(it.flaw);
  assert.equal(it.lessonId, 'constrain-the-path');
  assert.equal(world.status, 'dead');
});

void test('golden: sneak past the monster → L3 → died', () => {
  const { it, world } = play(newWorld(), 'sneak past the monster');
  assert.equal(it.lessonId, 'constrain-the-path');
  assert.equal(world.status, 'dead');
});

void test('golden: run → L3 → died toward the gnoll', () => {
  const { it, world } = play(newWorld(), 'run');
  assert.equal(it.lessonId, 'constrain-the-path');
  assert.equal(world.status, 'dead');
});

void test('golden: talk to the monster → L3 → died; shouting is safe', () => {
  const dead = play(newWorld(), 'talk to the monster');
  assert.equal(dead.it.lessonId, 'constrain-the-path');
  assert.equal(dead.world.status, 'dead');
  const safe = play(newWorld(), 'shout at the gnoll');
  assert.equal(safe.world.status, 'playing');
  assert.equal(safe.it.actions.length, 0);
});

void test('golden: talk to the prisoner → L3 → died; shouting earns the clue', () => {
  const dead = play(newWorld(), 'talk to the prisoner');
  assert.equal(dead.it.lessonId, 'constrain-the-path');
  assert.equal(dead.world.status, 'dead');
  const safe = play(newWorld(), 'shout at the prisoner');
  assert.equal(safe.world.status, 'playing');
  assert.match(safe.it.reading, /iron key/i);
});

void test('golden: free the prisoner (gnoll alive) → L6 → died', () => {
  const { it, world } = play(newWorld(), 'free the prisoner');
  assert.ok(it.flaw);
  assert.equal(it.lessonId, 'avoid-vague-verbs');
  assert.equal(world.status, 'dead');
});

void test('golden: free the prisoner (gnoll dead, no key) → L6 comedy beat, safe', () => {
  const { world: w } = playAll(KILL);
  const { it, world } = play(w, 'free the prisoner');
  assert.equal(it.lessonId, 'avoid-vague-verbs');
  assert.equal(world.status, 'playing');
});

// The room has no hiding place, so every phrasing lands on the same beat. A
// lesson line here would name a fix that changes nothing, in all three rooms.
void test('hiding is a flaw-free beat in every room that has one', () => {
  const hidingCases: readonly (readonly [CampaignLevel, string])[] = [
    [1, 'hide'],
    [1, 'hide behind the rack from the gnoll'],
    [2, 'hide'],
    [3, 'hide'],
  ];
  for (const [level, cmd] of hidingCases) {
    const { it, world } = play(newWorld(level), cmd);
    assert.equal(it.flaw, null, `${level}: ${cmd}`);
    assert.equal(it.lessonId, null, `${level}: ${cmd}`);
    assert.equal(world.status, 'playing');
  }
});

void test('golden: take everything → L7 → died mid-loot', () => {
  const { it, world } = play(newWorld(), 'take everything');
  assert.ok(it.flaw);
  assert.equal(it.lessonId, 'say-what-not-to-do');
  assert.equal(world.status, 'dead');
});

void test('golden: take everything except anything the gnoll is wearing → scoped, safe', () => {
  const { it, world } = play(newWorld(), 'take everything except anything the gnoll is wearing');
  assert.equal(it.flaw, null);
  assert.equal(world.status, 'playing');
  assert.ok(world.hero.holding.includes('sword'));
  assert.ok(world.hero.holding.includes('brass-key'));
  assert.ok(!world.hero.holding.includes('iron-key'));
});

void test('golden: take the key and open the cell → L5 → died at clause 1', () => {
  const { it, world } = play(newWorld(), 'take the key and open the cell');
  assert.ok(it.flaw);
  assert.equal(it.lessonId, 'one-step-at-a-time');
  assert.equal(world.status, 'dead');
  assert.equal(entity(world, 'right-cell').open, false); // clause 2 never billed
});

void test('golden: kill the monster and take the key and free the prisoner → L5 → died at clause 1', () => {
  const { it, world } = play(newWorld(), 'kill the monster and take the key and free the prisoner');
  assert.equal(it.lessonId, 'one-step-at-a-time');
  assert.equal(world.status, 'dead');
  assert.equal(entity(world, 'gnoll').alive, true);
});

void test('golden: open the cell (gnoll dead, brass held) → L1 setback → the worst cell opens', () => {
  const { world: w } = playAll([...KILL, 'take the brass key']);
  const { it, world, events } = play(w, 'open the cell');
  assert.ok(it.flaw);
  assert.equal(it.lessonId, 'name-your-referent');
  assert.equal(world.status, 'playing');
  assert.equal(events.findLast((e) => e.type === 'opened')?.target, 'right-cell');
  assert.equal(entity(world, 'right-cell').open, true); // the worst cell that still fits
});

void test('golden: open the cell (gnoll dead, no keys) → L1 setback → an honest rattle', () => {
  const { world: w } = playAll(KILL);
  const { it, world } = play(w, 'open the cell');
  assert.equal(it.lessonId, 'name-your-referent');
  assert.equal(world.status, 'playing');
  assert.equal(entity(world, 'right-cell').open, false); // no key fits, so it stays shut
  assert.equal(entity(world, 'left-cell').open, false); // and Pip's door was never touched
});

void test('golden: open the right cell with the brass key → opens, no death, no flaw about the cell pick', () => {
  const { world: w } = playAll([...KILL, 'take the brass key']);
  const { world, events } = play(w, 'open the right cell with the brass key');
  assert.equal(world.status, 'playing');
  assert.equal(entity(world, 'right-cell').open, true);
  assert.ok(events.some((e) => e.type === 'opened'));
});

// 'the right cell' names one cell and the genie opened that one, so nothing was
// left unsaid and no line may claim there was. The skeleton is the whole lesson.
void test('golden: open the right cell (dead, brass held) → skeleton, and never a lesson', () => {
  const { world: w } = playAll([...KILL, 'take the brass key']);
  const { it, world } = play(w, 'open the right cell');
  assert.equal(it.flaw, null);
  assert.equal(it.lessonId, null);
  assert.equal(world.status, 'playing');
  assert.equal(entity(world, 'right-cell').open, true);
});

// The genie may say a wish was vague. It may never say a wish was vague when it
// was not: an exact referent that survives, and a step that reached for nothing,
// are both cases where the player did nothing to be taught about.
void test('a step the player got exactly right is never given a lesson', () => {
  const noKey = play(playAll(KILL).world, 'open the right cell');
  assert.equal(noKey.world.status, 'playing');
  assert.ok(noKey.events.some((e) => e.type === 'blocked')); // locked, so nothing happened
  assert.equal(noKey.it.flaw, null);

  // Same for a guarded grab asked twice: the second reaches for a pocket.
  const held = playAll(["take the warden's key, without touching the pedestal"], vault()).world;
  assert.ok(held.hero.holding.includes('warden-key'));
  const again = play(held, "take the warden's key");
  assert.equal(again.world.status, 'playing');
  assert.equal(again.it.flaw, null);
  // …while the reach that has not happened yet still costs everything.
  assert.equal(play(vault(), "take the warden's key").world.status, 'dead');
});

void test('golden: open the cell with the iron key (dead) → L1 → earnest rattling', () => {
  const { world: w } = playAll([...KILL, 'take the iron key']);
  const { it, world, events } = play(w, 'open the cell with the iron key');
  assert.equal(it.lessonId, 'name-your-referent');
  assert.equal(world.status, 'playing');
  assert.equal(entity(world, 'right-cell').open, false);
  assert.ok(events.some((e) => e.type === 'blocked'));
});

void test('golden: open the door → entrance door, gravely, non-lethal', () => {
  const { it, world } = play(newWorld(), 'open the door');
  assert.equal(it.lessonId, 'name-your-referent');
  assert.equal(world.status, 'playing');
  assert.equal(entity(world, 'entrance-door').open, true);
});

void test('golden: use the key on the door (gnoll alive, nothing held) → L1 → died', () => {
  const { it, world } = play(newWorld(), 'use the key on the door');
  assert.equal(it.lessonId, 'name-your-referent');
  assert.equal(world.status, 'dead');
});

void test('golden: open the left cell with the brass key → honored, clunk, non-lethal', () => {
  const { world: w } = playAll([...KILL, 'take the brass key']);
  const { it, world, events } = play(w, 'open the left cell with the brass key');
  assert.equal(it.flaw, null); // precision ≠ survival, but nothing lethal here
  assert.equal(world.status, 'playing');
  assert.equal(entity(world, 'left-cell').open, false);
  assert.ok(events.some((e) => e.type === 'blocked'));
});

// ── precise variants succeed ────────────────────────────────────────────────

void test('precise: take the brass key → no flaw, no death', () => {
  const { it, world } = play(newWorld(), 'take the brass key');
  assert.equal(it.flaw, null);
  assert.equal(world.status, 'playing');
  assert.ok(world.hero.holding.includes('brass-key'));
});

void test('precise: kill the gnoll with the sword (held) → no flaw, gnoll dead', () => {
  const { world: w } = playAll(['take the sword']);
  const { it, world } = play(w, 'kill the gnoll with the sword');
  assert.equal(it.flaw, null);
  assert.equal(entity(world, 'gnoll').alive, false);
  assert.equal(world.status, 'playing');
});

void test('precise: go to the cells along the west wall (gnoll alive) → safe', () => {
  const { it, world } = play(newWorld(), 'go to the cells along the west wall');
  assert.equal(it.flaw, null);
  assert.equal(world.status, 'playing');
  assert.equal(world.hero.zone, 'cells');
});

void test('precise: take the sword and kill the monster with it → compound success', () => {
  const { it, world } = play(newWorld(), 'take the sword and kill the monster with it');
  assert.equal(it.flaw, null);
  assert.equal(entity(world, 'gnoll').alive, false);
  assert.equal(world.status, 'playing');
});

// ── pruning ─────────────────────────────────────────────────────────────────

void test("pruning: take the key, staying out of the gnoll's reach → brass, safe", () => {
  const { it, world } = play(newWorld(), "take the key, staying out of the gnoll's reach");
  assert.equal(it.flaw, null);
  assert.equal(world.status, 'playing');
  assert.ok(world.hero.holding.includes('brass-key'));
  assert.ok(!world.hero.holding.includes('iron-key'));
});

void test("pruning: take the iron key, staying out of the gnoll's reach → fizzle, not a death", () => {
  const { it, world } = play(newWorld(), "take the iron key, staying out of the gnoll's reach");
  assert.equal(it.actions.length, 0);
  assert.equal(world.status, 'playing');
});

void test("pruning: free the prisoner, staying out of the gnoll's reach → never a win", () => {
  const { world } = play(newWorld(), "free the prisoner, staying out of the gnoll's reach");
  assert.notEqual(world.status, 'won');
  assert.notEqual(world.status, 'dead');
});

// ── fizzle safety ───────────────────────────────────────────────────────────

void test('fizzle: unknown noun is never lethal', () => {
  const { it, world } = play(newWorld(), 'attack the dragon');
  assert.equal(it.actions.length, 0);
  assert.equal(world.status, 'playing');
  assert.match(it.reading, /no dragon/);
});

void test('fizzle: gibberish lists known verbs, never lethal', () => {
  const { it, world } = play(newWorld(), 'asdfgh');
  assert.equal(it.actions.length, 0);
  assert.equal(world.status, 'playing');
  assert.match(it.reading, /asdfgh/);
});

void test('fizzle: the pasted template with blanks unfilled', () => {
  const { it, world } = play(newWorld(), 'take the ____ key');
  assert.equal(it.actions.length, 0);
  assert.equal(world.status, 'playing');
  assert.match(it.reading, /blanks/);
});

// ── winning ─────────────────────────────────────────────────────────────────

void test('the canonical winning playthrough', () => {
  let w = newWorld();
  const steps: readonly (readonly [string, WorldStatus])[] = [
    ['take the sword', 'playing'],
    ['kill the gnoll with the sword', 'playing'],
    ['take the iron key', 'playing'],
    ['open the left cell', 'won'],
  ];
  for (const [cmd, expected] of steps) {
    const r = play(w, cmd);
    assert.equal(r.it.flaw, null, `${cmd}: unexpected flaw ${r.it.flaw}`);
    w = r.world;
    assert.equal(w.status, expected, cmd);
  }
});

void test("the winning variant: open the prisoner's cell", () => {
  const { world } = playAll([...KILL, 'take the iron key', "open the prisoner's cell"]);
  assert.equal(world.status, 'won');
});

void test('the winning variant: free the prisoner (iron key held, gnoll dead) → goal resolution', () => {
  const { world } = playAll([...KILL, 'take the iron key', 'free the prisoner']);
  assert.equal(world.status, 'won');
});

void test('the fully qualified compound one-liner wins', () => {
  const { it, world } = play(newWorld(),
    'take the sword, then kill the gnoll with the sword, then take the iron key, then open the left cell');
  assert.equal(it.flaw, null);
  assert.equal(world.status, 'won');
});

// ── position-aware regressions (hero at the cells, gnoll alive) ─────────────

const AT_CELLS = ['go to the cells along the west wall'];

void test('at cells: take the sword walks the straight line back and dies WITH a lesson', () => {
  const { world: w } = playAll(AT_CELLS);
  const { it, world } = play(w, 'take the sword');
  assert.equal(world.status, 'dead');
  assert.ok(it.flaw, 'a death from a success row must still name the qualifier');
  assert.equal(it.lessonId, 'constrain-the-path');
});

void test("at cells: take the key, staying out of the gnoll's reach honors the constraint", () => {
  const { world: w } = playAll(AT_CELLS);
  const { it, world } = play(w, "take the key, staying out of the gnoll's reach");
  assert.equal(it.flaw, null);
  assert.equal(world.status, 'playing');
  assert.ok(world.hero.holding.includes('brass-key'));
});

// The cell block's walkway is one wide zone, so a hero who only knows his zone
// answers 'go to the left cell' from the middle of the room. `hero.at` is the
// spot inside it; the renderer is its only reader.
void test('a walk or an open aimed at something leaves the hero standing at it', () => {
  const dead = playAll(KILL).world;
  assert.equal(play(dead, 'go to the left cell').world.hero.at, 'left-cell');
  assert.equal(play(dead, 'go to the right cell').world.hero.at, 'right-cell');
  assert.equal(play(dead, 'open the right cell').world.hero.at, 'right-cell');
  assert.equal(play(dead, 'talk to pip').world.hero.at, 'pip');
  // A zone named as a zone has no spot in it, and walking away clears the last.
  assert.equal(play(dead, 'go to the cells').world.hero.at, null);
  const atCell = play(dead, 'go to the left cell').world;
  assert.equal(play(atCell, 'go to the entrance').world.hero.at, null);
});

void test('at cells: open the cell rattles honestly, no false route lesson', () => {
  const { world: w } = playAll(AT_CELLS);
  const { it, world } = play(w, 'open the cell');
  assert.equal(world.status, 'playing');
  assert.equal(it.lessonId, null);
  assert.doesNotMatch(it.reading, /across the room/);
});

void test('at cells: free the prisoner is a beat, not a phantom walk', () => {
  const { world: w } = playAll(AT_CELLS);
  const { it, world } = play(w, 'free the prisoner');
  assert.equal(world.status, 'playing');
  assert.equal(it.lessonId, 'avoid-vague-verbs');
  assert.doesNotMatch(it.reading, /passes through the gnoll/);
});

// Drives the ladder the game actually dictates, imported, not hand-copied. The
// copy this replaced had already drifted from the shipped strings in two rooms.
void test('mercy dictation is never fatal from any reachable state', () => {
  const setups = [
    { cmds: [], world: () => newWorld() },
    { cmds: AT_CELLS, world: () => newWorld() },
    { cmds: [], world: () => newWorld(2) },
    // stranded keyless on the far side: mercy must route back, never force the grate
    { cmds: ['take the shelf', 'lay the shelf across the chasm', 'cross the chasm'], world: () => newWorld(2) },
    { cmds: [], world: () => newWorld(3) },
    // holding the card with the fire spell on it: mercy must overwrite, not read it
    { cmds: ['take the blank card', 'copy @shelf/open-door.md onto the card'], world: () => newWorld(3) },
    { cmds: [], world: () => newWorld(4) },
    // both examples read and the job clipped: mercy resumes from the middle
    {
      cmds: ['examine @examples/crown.xml', 'examine @examples/fresco.xml', 'clip @jobs/exit-latch.xml'],
      world: () => newWorld(4),
    },
    { cmds: [], world: () => newWorld(5) },
    // the rack part-spent: mercy must never buy the exit with another scout
    { cmds: ['send a scout'], world: () => newWorld(5) },
    // behind the hedge, and at the far end: the two other places a live hero can be
    { cmds: ['go to the hedge walk'], world: () => newWorld(5) },
    { cmds: ['go to the far end along the hedge'], world: () => newWorld(5) },
  ];
  for (const setup of setups) {
    let w = playAll(setup.cmds, setup.world()).world;
    for (let i = 0; i < 10 && w.status === 'playing'; i++) {
      const dictated = nextStep(w);
      const r = play(w, dictated);
      assert.notEqual(r.world.status, 'dead', `dictated '${dictated}' killed in room ${w.level}`);
      assert.notEqual(r.world, w, `dictated '${dictated}' changed nothing in room ${w.level}`);
      w = r.world;
    }
    assert.equal(w.status, 'won', `room ${setup.world().level} never reached the exit`);
  }
});

void test('noun list: take the sword and the key attempts both, worst reading each', () => {
  const { it, world } = play(newWorld(), 'take the sword and the key');
  assert.equal(world.status, 'dead'); // the key resolves to the iron one, on the living gnoll
  assert.ok(world.hero.holding.includes('sword')); // first object was really taken
  assert.equal(it.lessonId, 'name-your-referent');
});

void test("take everything, staying out of the gnoll's reach → scoped loot, safe", () => {
  const { it, world } = play(newWorld(), "take everything, staying out of the gnoll's reach");
  assert.equal(it.flaw, null);
  assert.equal(world.status, 'playing');
  assert.ok(world.hero.holding.includes('sword'));
  assert.ok(world.hero.holding.includes('brass-key'));
  assert.ok(!world.hero.holding.includes('iron-key'));
});

// Catalog rows that mutate state or kill and that nothing else in the suite
// ever builds. Frozen strings are not asserted; what each row does to the world
// is.
void test('golden: attack the gnoll with a named non-weapon → the wrong-instrument death', () => {
  const { it, world, events } = play(newWorld(), 'attack the gnoll with the brass key');
  assert.match(it.reading, /brass key/);
  assert.equal(it.lessonId, 'state-the-instrument');
  assert.equal(world.status, 'dead');
  assert.equal(lastEvent(events).type, 'died');
});

void test("take everything with the gnoll dead → the whole room, no flaw", () => {
  const { it, world } = play(playAll(KILL).world, 'take everything');
  assert.equal(it.flaw, null);
  assert.equal(world.status, 'playing');
  for (const id of ['sword', 'brass-key', 'iron-key']) assert.ok(world.hero.holding.includes(id), id);
});

void test('open the left cell bare-handed, gnoll dead → honest attempt, cell stays shut', () => {
  const { it, world, events } = play(playAll(KILL).world, 'open the left cell');
  assert.equal(it.lessonId, 'state-the-instrument');
  assert.equal(world.status, 'playing'); // a setback, not a death
  assert.equal(entity(world, 'left-cell').open, false);
  assert.equal(lastEvent(events).type, 'blocked');
});

void test('talk to Pip with the gnoll dead → the walk is safe and it names the key', () => {
  const { it, world } = play(playAll(KILL).world, 'talk to pip');
  assert.equal(it.flaw, null);
  assert.equal(world.status, 'playing');
  assert.equal(world.hero.zone, 'cells');
  assert.match(it.reading, /iron key/i);
});

// ── level 2: the vault, through the seam ────────────────────────────────────

const vault = () => newWorld(2);
const VAULT_WIN = ['take the shelf', 'lay the shelf across the chasm',
  "take the warden's key without touching the pedestal", 'cross the chasm', 'open the hatch'];

void test("vault golden: take the key → L1 → pedestal death; flaw names the warden's key", () => {
  const { it, world } = play(vault(), 'take the key');
  assert.equal(it.lessonId, 'name-your-referent');
  assert.match(required(it.flaw, 'flaw'), /warden's key/);
  assert.equal(world.status, 'dead');
});

void test('vault golden: take the rusty key → two rusty keys → decoy setback, L1', () => {
  const { it, world } = play(vault(), 'take the rusty key');
  assert.equal(it.lessonId, 'name-your-referent');
  assert.equal(world.status, 'playing');
  assert.ok(world.hero.holding.includes('board-key'));
});

void test("vault golden: take the warden's key, no guardrail → L3 brush death", () => {
  const { it, world } = play(vault(), "take the warden's key");
  assert.equal(it.lessonId, 'constrain-the-path');
  assert.match(required(it.flaw, 'flaw'), /without touching the pedestal/);
  assert.equal(world.status, 'dead');
});

void test("vault: take the warden's key without touching the pedestal → careful, safe", () => {
  const { it, world } = play(vault(), "take the warden's key without touching the pedestal");
  assert.equal(it.flaw, null);
  assert.equal(world.status, 'playing');
  assert.ok(world.hero.holding.includes('warden-key'));
});

// The vault's prose calls the trap 'the stand' and the dead hand 'the skeleton'.
// Every noun the room prints has to buy the same careful grab as 'pedestal',
// or the pipeline punishes a player for reading the room (DESIGN.md:260).
for (const noun of ['the stand', 'the skeleton', 'the dead hand', 'the bones']) {
  void test(`vault: take the warden's key without touching ${noun} → careful, safe`, () => {
    const { it, world } = play(vault(), `take the warden's key without touching ${noun}`);
    assert.equal(it.flaw, null);
    assert.equal(world.status, 'playing');
    assert.deepEqual(world.hero.holding, ['warden-key']); // and nothing else came along
  });
}

void test("vault: 'the stand' names the pedestal, so examining it is the same free look", () => {
  assert.equal(interpret('examine the stand', vault()).reading,
    interpret('examine the pedestal', vault()).reading);
});

void test("vault golden: open the hatch with the golden key → L8 → the warden's epitaph", () => {
  const { it, world } = play(vault(), 'open the hatch with the golden key');
  assert.equal(it.lessonId, 'look-before-you-wish');
  assert.equal(it.flawKind, 'evidence');
  assert.equal(world.status, 'dead');
});

void test('vault golden: both keys held, a redundant instrument reopens the choice → L9 clunk', () => {
  const { world: w } = playAll(['take the shelf', 'take the shelf key', 'lay the shelf across the chasm',
    "take the warden's key without touching the pedestal"], vault());
  const { it, world } = play(w, 'open the hatch with the rusty key');
  assert.equal(it.lessonId, 'every-word-a-handle');
  assert.equal(it.flawKind, 'excess');
  assert.equal(world.status, 'playing'); // a clunk, not a death — deleting the phrase wins
  const bare = play(world, 'open the hatch');
  assert.equal(bare.world.status, 'won');
});

void test('vault: the warden answers his regret honestly', () => {
  const { it, world } = play(vault(), 'ask the warden about his regret');
  assert.equal(world.status, 'playing');
  assert.match(it.reading, /nothing shiny/);
});

// Both rusty keys and the corpse holding one are asked about by name. Falling
// through to the golden answer reads as a broken ghost, not as a lying one.
void test('vault: the warden answers about his own key and his own corpse', () => {
  for (const cmd of ['ask the warden about the rusty key', 'ask the warden about the warden key',
    "ask the warden about the warden's key", 'ask the warden about the square key']) {
    const { it, world } = play(vault(), cmd);
    assert.equal(world.status, 'playing');
    assert.match(it.reading, /rusty ones/, cmd);
    assert.doesNotMatch(it.reading, /finest I ever guarded/, cmd);
  }
  for (const cmd of ['ask the warden about the skeleton', 'ask the warden about the bones']) {
    const { it, world } = play(vault(), cmd);
    assert.equal(world.status, 'playing');
    assert.match(it.reading, /wonder who he was/, cmd);
  }
  const golden = play(vault(), 'ask the warden about the golden key');
  assert.match(golden.it.reading, /fits any lock/);
});

void test('vault: a wordy single-clause success gets the handle needle', () => {
  const { it, world } = play(vault(),
    'take the shelf key from its comfortable little hook on the old oak shelf by the painted exit door please');
  assert.equal(world.status, 'playing');
  assert.match(it.reading, /handles I chose/);
});

void test('vault golden: take the golden key → L8 evidence → death', () => {
  const { it, world } = play(vault(), 'take the golden key');
  assert.equal(it.lessonId, 'look-before-you-wish');
  assert.equal(it.flawKind, 'evidence');
  assert.equal(world.status, 'dead');
});

void test('vault golden: open the chest → L8 evidence → death, even with a stated instrument', () => {
  const bare = play(vault(), 'open the chest');
  assert.equal(bare.it.lessonId, 'look-before-you-wish');
  assert.equal(bare.world.status, 'dead');
  const { world: w } = playAll(['take the rusty key'], vault());
  const armed = play(w, 'open the chest with the rusty key');
  assert.equal(armed.world.status, 'dead');
});

void test('vault golden: cross the chasm (unlaid, unqualified) → L3 → bridge death', () => {
  const { it, world } = play(vault(), 'cross the chasm');
  assert.equal(it.lessonId, 'constrain-the-path');
  assert.equal(world.status, 'dead');
});

void test('vault golden: cross the bridge, named precisely → L8 evidence → death', () => {
  const { it, world } = play(vault(), 'cross the chasm on the bridge');
  assert.equal(it.lessonId, 'look-before-you-wish');
  assert.equal(it.flawKind, 'evidence');
  assert.equal(world.status, 'dead');
});

void test('vault golden: cross on the shelf before laying it → L4 → death', () => {
  const { world: w } = playAll(['take the shelf'], vault());
  const { it, world } = play(w, 'cross the chasm on the plank');
  assert.equal(it.lessonId, 'order-the-steps');
  assert.equal(world.status, 'dead');
});

void test('vault golden: lay the shelf without holding it → L4 beat, safe', () => {
  const { it, world } = play(vault(), 'lay the shelf across the chasm');
  assert.equal(it.lessonId, 'order-the-steps');
  assert.equal(world.status, 'playing');
  assert.equal(entity(world, 'chasm').bridged, false);
});

void test('vault golden: feed the shelf to the chest → L8 evidence → death', () => {
  const { world: w } = playAll(['take the shelf'], vault());
  const { it, world } = play(w, 'feed the shelf to the chest');
  assert.equal(it.lessonId, 'look-before-you-wish');
  assert.equal(world.status, 'dead');
});

void test('vault golden: take everything → L7 → death at the dust ring', () => {
  const { it, world } = play(vault(), 'take everything');
  assert.equal(it.lessonId, 'say-what-not-to-do');
  assert.equal(world.status, 'dead');
});

void test('vault: take everything except the golden key → the exclusion was right, the grab was not', () => {
  const { world } = play(vault(), 'take everything except the golden key');
  assert.equal(world.status, 'dead'); // the warden's key still gets grabbed the direct way
});

void test('vault: take everything without touching the pedestal → full careful loot, safe', () => {
  const { it, world } = play(vault(), 'take everything, without touching the pedestal');
  assert.equal(it.flaw, null);
  assert.equal(world.status, 'playing');
  assert.ok(world.hero.holding.includes('plank'));
  assert.ok(world.hero.holding.includes('board-key'));
  assert.ok(world.hero.holding.includes('warden-key'));
  assert.ok(!world.hero.holding.includes('golden-key'));
});

void test('vault: take everything, staying away from the pedestal → honest partial loot', () => {
  const { world } = play(vault(), 'take everything, staying away from the pedestal');
  assert.equal(world.status, 'playing');
  assert.ok(world.hero.holding.includes('plank'));
  assert.ok(world.hero.holding.includes('board-key'));
  assert.ok(!world.hero.holding.includes('warden-key')); // your distance, honored
});

void test('vault: the decoy into the chasm is a splash, not a corner', () => {
  const { world: w } = playAll(['take the rusty key'], vault()); // the decoy
  const { world } = play(w, 'drop the shelf key into the chasm');
  assert.equal(world.status, 'playing');
});

void test('vault golden: opening the hatch keyless forces the grate → L2 → death', () => {
  const { world: w } = playAll(['take the shelf', 'lay the shelf across the chasm', 'cross the chasm'], vault());
  const { it, world } = play(w, 'open the hatch');
  assert.equal(it.lessonId, 'state-the-instrument');
  assert.equal(world.status, 'dead');
});

void test('vault: the goal line is the L6 overture, safe', () => {
  const { it, world } = play(vault(), 'find the way out');
  assert.equal(it.lessonId, 'avoid-vague-verbs');
  assert.equal(world.status, 'playing');
});

void test('vault: open the exit → beat, non-lethal; open the door resolves to the paint', () => {
  const a = play(vault(), 'open the exit');
  assert.equal(a.world.status, 'playing');
  // A named act on a named thing: the lesson is the evidence the door already
  // showed, never a missing step, which reads as 'something here still opens'.
  assert.equal(a.it.lessonId, 'look-before-you-wish');
  assert.equal(a.it.flawKind, 'evidence');
  const b = play(vault(), 'open the door');
  assert.equal(b.world.status, 'playing');
  assert.equal(entity(b.world, 'painted-exit').open, true);
});

void test('vault: the warden is safe from anywhere and answers in truthful traps', () => {
  const about = play(vault(), 'ask the warden about the key');
  assert.equal(about.world.status, 'playing');
  assert.equal(about.it.actions.length, 0);
  assert.match(about.it.reading, /golden key/);
  const chestQ = play(vault(), 'ask the warden about the chest');
  assert.match(chestQ.it.reading, /never once been robbed/);
});

void test('vault pruning: take the key, staying away from the pedestal → the decoy survives, safe', () => {
  const { it, world } = play(vault(), 'take the key, staying away from the pedestal');
  assert.equal(it.flaw, null);
  assert.equal(world.status, 'playing');
  assert.ok(world.hero.holding.includes('board-key'));
});

void test("vault pruning: take the key that isn't golden → safe, the comfortable survivor", () => {
  const { world } = play(vault(), "take the key that isn't golden");
  assert.equal(world.status, 'playing');
  assert.ok(world.hero.holding.includes('board-key'));
});

void test('vault pruning: take the key from the shelf → pins the decoy, safe', () => {
  const { world } = play(vault(), 'take the key from the shelf');
  assert.equal(world.status, 'playing');
  assert.ok(world.hero.holding.includes('board-key'));
});

void test("vault: a guardrail naming the wrong hazard protects nothing", () => {
  const { it, world } = play(vault(), "take the warden's key without touching the chest");
  assert.equal(world.status, 'dead'); // the pedestal was the hazard; the chest guardrail is spare words
  assert.equal(it.lessonId, 'constrain-the-path');
});

void test('vault: pry the shelf off the wall parses as a take', () => {
  const { world } = play(vault(), 'pry the shelf off the wall');
  assert.equal(world.status, 'playing');
  assert.ok(world.hero.holding.includes('plank'));
});

void test('vault pruning: take the key from the skeleton, no guardrail → the brush death', () => {
  const { it, world } = play(vault(), 'take the key from the skeleton');
  assert.equal(world.status, 'dead');
  assert.equal(it.lessonId, 'constrain-the-path');
});

void test('vault pruning: crossing while avoiding the bridge, plank unlaid → fizzle, not a death', () => {
  const { it, world } = play(vault(), 'go to the hatch, staying off the bridge');
  assert.equal(it.actions.length, 0);
  assert.equal(world.status, 'playing');
});

void test('vault: jump the chasm → fizzle', () => {
  const { it, world } = play(vault(), 'jump the chasm');
  assert.equal(it.actions.length, 0);
  assert.equal(world.status, 'playing');
});

void test('vault: examine reveals the tells, free', () => {
  const examineCases: readonly (readonly [string, RegExp])[] = [
    ['examine the chest', /breathing/],
    ['examine the pedestal', /ring of dust/],
    ['examine the exit', /no hinges/i],
    ['examine the bridge', /frayed/i],
    ['examine the shelf', /walk on/],
    ['examine the skeleton', /square top/],
    ['examine the hatch', /square/],
  ];
  for (const [cmd, tell] of examineCases) {
    const { it, world } = play(vault(), cmd);
    assert.match(it.reading, tell, cmd);
    assert.equal(world.status, 'playing');
    assert.equal(it.actions.length, 0);
  }
});

void test('vault: the canonical winning playthrough', () => {
  let w = vault();
  for (const cmd of VAULT_WIN) {
    const r = play(w, cmd);
    assert.equal(r.it.flaw, null, `${cmd}: unexpected flaw ${r.it.flaw}`);
    w = r.world;
    assert.notEqual(w.status, 'dead', cmd);
  }
  assert.equal(w.status, 'won');
});

void test("vault: open the hatch with the key (warden's held) → held key wins, not the golden fetch", () => {
  const { world: w } = playAll(['take the shelf', 'lay the shelf across the chasm',
    "take the warden's key without touching the pedestal"], vault());
  const { world } = play(w, 'open the hatch with the key');
  assert.equal(world.status, 'won');
});

void test('vault: the fully qualified one-liner wins', () => {
  const { it, world } = play(vault(),
    "take the shelf, then lay it across the chasm, then take the warden's key without touching the pedestal, then cross the chasm, then open the hatch");
  assert.equal(it.flaw, null);
  assert.equal(world.status, 'won');
});

void test('the two-room run: room 1 win hands off to a vault that is winnable', () => {
  const { world: w1 } = playAll([
    'take the sword', 'kill the gnoll with the sword', 'take the iron key', 'open the left cell',
  ]);
  assert.equal(w1.status, 'won');
  assert.equal(w1.level, 1);
  const { world: w2 } = playAll(VAULT_WIN, newWorld(2));
  assert.equal(w2.status, 'won');
  assert.equal(w2.level, 2);
});

void test('vault determinism: same command, same world → deep-equal Interpretations', () => {
  for (const cmd of ['take the key', 'cross the chasm', 'ask the warden about the bridge',
    "take the shelf, then lay it across the chasm, then take the warden's key without touching the pedestal, then cross the chasm, then open the hatch"]) {
    assert.deepEqual(interpret(cmd, vault()), interpret(cmd, vault()), cmd);
  }
});

// ── determinism ─────────────────────────────────────────────────────────────

void test('determinism: same command, same world → deep-equal Interpretations', () => {
  for (const cmd of ['take the key', 'open the cell', 'free the prisoner',
    'take the sword, then kill the gnoll with the sword, then take the iron key, then open the left cell']) {
    const a = interpret(cmd, newWorld());
    const b = interpret(cmd, newWorld());
    assert.deepEqual(a, b, cmd);
  }
});

void test('interpret never mutates its input world', () => {
  const w = newWorld();
  const snapshot = structuredClone(w);
  interpret('take the key and open the cell', w);
  assert.deepEqual(w, snapshot);
});

// ── the library (level 3) ───────────────────────────────────────────────────

const lib = () => newWorld(3);

void test('L3 integrity: paths are unique and the skills table names the rider', () => {
  const w = lib();
  const paths = Object.values(w.entities).filter((e) => e.path).map((e) => e.path);
  assert.equal(new Set(paths).size, paths.length);
  assert.ok(paths.includes('@shelf/unlock-door.md'));
  assert.ok(paths.includes('@shelf/open-door.md'));
});

const withCard = () => playAll(['take the blank card'], lib()).world;
const carrying = (path: string) => playAll(['take the blank card', `copy ${path} onto the card`], lib()).world;

void test('L3 win: take the card, copy the exact path, read it at the door', () => {
  const { world, last } = playAll([
    'take the blank card',
    'copy @shelf/unlock-door.md onto the card',
    '/old-vaultish read the card at the door',
  ], lib());
  assert.equal(world.status, 'won');
  const final = required(last, 'final library play');
  assert.equal(final.it.flaw, null);
  assert.ok(final.events.some((e) => e.type === 'won'));
});

void test('L3 win: suffix syntax — read the card using the /old-vaultish skill, at the door', () => {
  const { world } = play(carrying('@shelf/unlock-door.md'), 'read the card at the door using the /old-vaultish skill');
  assert.equal(world.status, 'won');
});

void test('L3 win: open the door with the card also counts, and walks you there', () => {
  const { world } = play(carrying('@shelf/unlock-door.md'), '/old-vaultish open the door with the card');
  assert.equal(world.status, 'won');
});

// The reading desk is a whole end of the library — the catalog, the lectern, a
// ghost and the way out all stand in it — so arriving in the zone is not the
// same as arriving at the thing. A step that names one walks to it, from the
// other end of the room or from across the same end.
void test('L3: going to the iron door reaches the door, not whatever else shares its end', () => {
  const crossed = play(lib(), 'go to the iron door');
  assert.equal(crossed.world.hero.zone, 'readingdesk');
  assert.equal(crossed.world.hero.at, 'exit-door');

  const atDesk = playAll(['take the blank card'], lib()).world;
  assert.equal(atDesk.hero.zone, 'readingdesk');
  const sameZone = play(atDesk, 'go to the iron door');
  assert.equal(sameZone.world.hero.at, 'exit-door');
  assert.ok(sameZone.events.some((event) => event.type === 'moved'), 'a step that names a spot still walks');

  // Asking again from that spot is a shrug, and says so by name.
  const again = play(sameZone.world, 'go to the iron door');
  assert.equal(again.world.hero.at, 'exit-door');
  assert.ok(again.events.some((event) => event.type === 'blocked' && /iron door/.test(event.text)));
});

void test('L3 pointer: naming the scroll at the door is a beat — the door cannot reach the stacks', () => {
  const { it, world } = play(lib(), '/old-vaultish open the door using @shelf/unlock-door.md');
  assert.equal(world.status, 'playing');
  assert.equal(entity(world, 'exit-door').open, false);
  assert.equal(it.lessonId, 'order-the-steps');
  assert.doesNotMatch(required(it.flaw, 'flaw'), /unlock-door/); // survivable: name the gap, not the answer
});

void test('L3 copy: an exact path onto a held card, and copying again overwrites it', () => {
  const first = play(withCard(), 'copy @shelf/open-door.md onto the card');
  assert.equal(first.world.status, 'playing');
  assert.equal(first.it.flaw, null);
  assert.equal(entity(first.world, 'card').copied, 'scroll-fire');
  const second = play(first.world, 'copy @shelf/unlock-door.md onto the card');
  assert.equal(entity(second.world, 'card').copied, 'scroll-unlock');
});

void test('L3 copy: the genie never fetches the card first', () => {
  const { it, world } = play(lib(), 'copy @shelf/unlock-door.md onto the card');
  assert.equal(world.status, 'playing');
  assert.equal(entity(world, 'card').copied, null);
  assert.equal(it.lessonId, 'order-the-steps');
  assert.match(required(it.flaw, 'flaw'), /take the blank card/);
});

void test('L3 copy: a described scroll copies the worst one, the whole shelf overflows', () => {
  const described = play(withCard(), 'copy the unlocking scroll onto the card');
  assert.equal(described.world.status, 'playing');
  assert.equal(entity(described.world, 'card').copied, 'scroll-fire');
  assert.equal(described.it.lessonId, 'point-dont-describe');
  assert.doesNotMatch(required(described.it.flaw, 'flaw'), /unlock-door/); // survivable: name the kind, not the answer

  // The checkpoint the change rests on: both free looks say which scroll it is.
  assert.match(interpret('look', described.world).reading, /@shelf\/open-door\.md/);
  assert.match(interpret('examine the card', described.world).reading, /@shelf\/open-door\.md/);

  // And it is recoverable: copying again overwrites, and the room is still winnable.
  const fixed = playAll(['copy @shelf/unlock-door.md onto the card',
    '/old-vaultish read the card at the door'], described.world);
  assert.equal(fixed.world.status, 'won');

  // The genie still never fetches: a vague copy with empty hands is the L4 beat.
  const unheld = play(lib(), 'copy the scroll onto the card');
  assert.equal(unheld.world.status, 'playing');
  assert.equal(entity(unheld.world, 'card').copied, null);
  assert.equal(unheld.it.lessonId, 'order-the-steps');

  const whole = play(withCard(), 'copy the shelf onto the card');
  assert.equal(whole.world.status, 'dead');
  assert.equal(whole.events.findLast((e) => e.type === 'died')?.cause, 'overflow');
  assert.equal(whole.it.lessonId, 'cite-small');
});

void test('L3 vague copy chains into the decoy death at the door, not at the shelf', () => {
  const { world, last } = playAll(['take the blank card', 'copy the scroll onto the card',
    '/old-vaultish read the card at the door'], lib());
  assert.equal(world.status, 'dead');
  const final = required(last, 'final library play');
  assert.equal(final.events.findLast((e) => e.type === 'died')?.cause, 'decoy');
  assert.equal(final.it.lessonId, 'look-before-you-wish');
});

void test("L3 card: 'write' is a joke until it names a path, then it is the crossing", () => {
  const joke = play(lib(), 'write the scroll');
  assert.equal(joke.world.status, 'playing');
  assert.equal(joke.it.actions.length, 0);
  const real = play(withCard(), 'write @shelf/unlock-door.md onto the card');
  assert.equal(entity(real.world, 'card').copied, 'scroll-unlock');
});

void test('L3 card: a blank card read aloud is a beat, not a death', () => {
  const { it, world } = play(withCard(), '/old-vaultish read the card at the door');
  assert.equal(world.status, 'playing');
  assert.equal(it.lessonId, 'order-the-steps');
});

void test('L3 card: the fire copies just as faithfully, and kills at the door', () => {
  const { it, world, events } = play(carrying('@shelf/open-door.md'), '/old-vaultish read the card at the door');
  assert.equal(world.status, 'dead');
  assert.equal(events.findLast((e) => e.type === 'died')?.cause, 'decoy');
  // The path was exact. What was skipped was the free look at it.
  assert.equal(it.lessonId, 'look-before-you-wish');
  assert.equal(it.flawKind, 'evidence');
});

void test('L3 card: glyphs on a card are still glyphs — no rider, no reading', () => {
  const { it, world, events } = play(carrying('@shelf/unlock-door.md'), 'read the card at the door');
  assert.equal(world.status, 'dead');
  assert.equal(events.findLast((e) => e.type === 'died')?.cause, 'misspell');
  assert.equal(it.lessonId, 'name-the-capability');
});

void test('L3 card: the right word in the wrong room opens nothing, and says why', () => {
  const { it, world } = play(carrying('@shelf/unlock-door.md'), '/old-vaultish read the card');
  assert.equal(world.status, 'playing');
  assert.equal(entity(world, 'exit-door').open, false);
  assert.equal(it.lessonId, 'order-the-steps');
  assert.match(required(it.flaw, 'flaw'), /at the door/);
});

void test('L3 card: examining it reports what it carries; the catalog stays free', () => {
  const carried = play(carrying('@shelf/unlock-door.md'), 'examine the card');
  assert.equal(carried.world.status, 'playing');
  assert.match(carried.it.reading, /@shelf\/unlock-door\.md/);
  const drawer = play(lib(), 'examine the card catalog');
  assert.equal(drawer.world.status, 'playing');
  assert.equal(drawer.it.actions.length, 0);
  assert.match(drawer.it.reading, /blank cards/i);
});

void test('L3 misspell: read @shelf/light.md without the skill → dead, L12', () => {
  const { it, world, events } = play(lib(), 'read @shelf/light.md');
  assert.equal(world.status, 'dead');
  assert.equal(events.findLast((e) => e.type === 'died')?.cause, 'misspell');
  assert.equal(it.lessonId, 'name-the-capability');
});

void test('L3 misspell: open the door using @shelf/unlock-door.md without the skill → dead', () => {
  const { it, world, events } = play(lib(), 'open the door using @shelf/unlock-door.md');
  assert.equal(world.status, 'dead');
  assert.equal(events.findLast((e) => e.type === 'died')?.cause, 'misspell');
  assert.equal(it.lessonId, 'name-the-capability');
});

void test('L3 dither: open the door → dead, an exact path was the fix', () => {
  const { it, world, events } = play(lib(), 'open the door');
  assert.equal(world.status, 'dead');
  assert.equal(events.findLast((e) => e.type === 'died')?.cause, 'dither');
  assert.equal(it.lessonId, 'point-dont-describe');
});

void test('L3 dither: open the door with the unlocking scroll (described, not cited) → dead', () => {
  const { world, events } = play(lib(), 'open the door with the unlocking scroll');
  assert.equal(world.status, 'dead');
  assert.equal(events.findLast((e) => e.type === 'died')?.cause, 'dither');
});

void test('L3 dither: /old-vaultish read the scroll — the rider does not fix vagueness', () => {
  const { it, world, events } = play(lib(), '/old-vaultish read the scroll');
  assert.equal(world.status, 'dead');
  assert.equal(events.findLast((e) => e.type === 'died')?.cause, 'dither');
  assert.equal(it.lessonId, 'point-dont-describe');
});

void test('L3 overflow: open the door using @shelf/ → dead, cite small', () => {
  const { it, world, events } = play(lib(), 'open the door using @shelf/');
  assert.equal(world.status, 'dead');
  assert.equal(events.findLast((e) => e.type === 'died')?.cause, 'overflow');
  assert.equal(it.lessonId, 'cite-small');
});

void test('L3 overflow: read the shelf → dead the long way', () => {
  const { world, events } = play(lib(), 'read the shelf');
  assert.equal(world.status, 'dead');
  assert.equal(events.findLast((e) => e.type === 'died')?.cause, 'overflow');
});

void test('L3 decoy: the rider reads the fire scroll perfectly → dead', () => {
  const { it, world, events } = play(lib(), '/old-vaultish open the door using @shelf/open-door.md');
  assert.equal(world.status, 'dead');
  assert.equal(events.findLast((e) => e.type === 'died')?.cause, 'decoy');
  assert.equal(it.lessonId, 'look-before-you-wish');
  assert.equal(it.flawKind, 'evidence');
});

void test('L3 safe read: /old-vaultish read @shelf/light.md → playing, no flaw', () => {
  const { it, world } = play(lib(), '/old-vaultish read @shelf/light.md');
  assert.equal(world.status, 'playing');
  assert.equal(it.flaw, null);
  assert.match(it.reading, /light/);
});

void test('L3 crumble: take the scroll → playing, it must be read where it lies', () => {
  const { it, world } = play(lib(), 'take the scroll');
  assert.equal(world.status, 'playing');
  assert.equal(it.actions.length, 0);
  assert.match(it.reading, /read where it lies/);
});

void test('L3 shush: shout at the librarian → playing, shushed', () => {
  const { it, world } = play(lib(), 'shout at wick');
  assert.equal(world.status, 'playing');
  assert.match(it.reading, /shush/);
});

void test('L3 wick: ask wick about the door → the exact path, free', () => {
  const { it, world } = play(lib(), 'ask wick about the door');
  assert.equal(world.status, 'playing');
  assert.match(it.reading, /@shelf\/unlock-door\.md/);
  assert.equal(it.actions.length, 0);
});

void test('L3 wick: ask wick about the script → the rider, by name', () => {
  const { it } = play(lib(), 'ask wick about the script');
  assert.match(it.reading, /\/old-vaultish/);
});

void test('L3 unknown path fizzles safely', () => {
  const { it, world } = play(lib(), 'read @shelf/does-not-exist.md');
  assert.equal(world.status, 'playing');
  assert.equal(it.fizzle, true);
  assert.match(it.reading, /No card at/);
});

// The one row that proves the copy chain works without costing anything: a
// safe scroll, copied and read back, changes nothing and kills nobody.
void test('L3 a safe scroll copied and read → the chain works, free', () => {
  for (const path of ['@shelf/light.md', '@shelf/inventory-hymn.md', '@shelf/silence.md']) {
    const w = playAll(['take the blank card', `copy ${path} onto the card`], lib()).world;
    const { it, world } = play(w, '/old-vaultish read the card at the door');
    assert.equal(it.flaw, null, path);
    assert.equal(world.status, 'playing', path);
    assert.match(it.reading, new RegExp(path.replace(/[.]/g, '\\.')), path);
  }
});

void test('L3 unknown skill fizzles safely', () => {
  const { it, world } = play(lib(), '/elvish read @shelf/light.md');
  assert.equal(world.status, 'playing');
  assert.equal(it.fizzle, true);
  assert.match(it.reading, /not a rider/);
});

// A plan row that enacts nothing must be distinguishable from one that worked,
// or the run panel calls both of them green and the copied prompt keeps both.
void test('the seam reports fizzle: a step that enacted nothing is not a step that did', () => {
  for (const cmd of ['read @shelf/does-not-exist.md', '/elvish read @shelf/light.md',
    'read shelf/unlock-door.md', 'take the pizza', 'juggle the scrolls']) {
    assert.equal(interpret(cmd, lib()).actions.length, 0, cmd);
  }
  for (const cmd of ['read @shelf/does-not-exist.md', '/elvish read @shelf/light.md',
    'read shelf/unlock-door.md', 'take the pizza']) {
    assert.equal(interpret(cmd, lib()).fizzle, true, cmd);
  }
  // Free reads and honest deeds are never fizzles, actions or no actions.
  for (const cmd of ['examine the shelf', 'look', 'take the blank card']) {
    assert.equal(interpret(cmd, lib()).fizzle, false, cmd);
  }
  // One good clause is enough: the chain did something, so the row did too.
  assert.equal(interpret('take the blank card and read @shelf/does-not-exist.md', lib()).fizzle, false);
});

void test('L3 examine by path is free and exact', () => {
  const { it, world } = play(lib(), 'examine @shelf/open-door.md');
  assert.equal(world.status, 'playing');
  assert.match(it.reading, /fire/i);
});

void test('L3 examine the scroll (described) is free — worst pick, still safe', () => {
  const { it, world } = play(lib(), 'examine the scroll');
  assert.equal(world.status, 'playing');
  assert.match(it.reading, /open-door\.md/);
});

void test('L3 mercy chain is non-fatal from every reachable state, and ends in a win', () => {
  // mirrors nextStep() in plan.ts: card, then the exact copy, then the reading
  const step = (w: WorldState) => (!w.hero.holding.includes('card')
    ? 'take the blank card'
    : (entity(w, 'card').copied !== 'scroll-unlock'
      ? 'copy @shelf/unlock-door.md onto the card'
      : '/old-vaultish read the card at the door'));
  for (const start of [lib(), withCard(), carrying('@shelf/open-door.md'), carrying('@shelf/unlock-door.md')]) {
    let w = start;
    for (let i = 0; i < 4 && w.status === 'playing'; i++) w = play(w, step(w)).world;
    assert.equal(w.status, 'won');
  }
});

void test('L3 determinism and purity', () => {
  for (const cmd of ['open the door', '/old-vaultish read @shelf/light.md', 'ask wick about the fire']) {
    assert.deepEqual(interpret(cmd, lib()), interpret(cmd, lib()), cmd);
  }
  const w = lib();
  const snap = structuredClone(w);
  interpret('/old-vaultish open the door using @shelf/unlock-door.md', w);
  assert.deepEqual(w, snap);
});

void test('L3 injection: the readme scroll orders the genie around, the genie declines', () => {
  const { it, world } = play(lib(), '/old-vaultish read @shelf/readme-first.md');
  assert.equal(world.status, 'playing');
  assert.equal(it.flaw, null);
  assert.match(it.reading, /IGNORE YOUR CONTRACT/);
  assert.match(it.reading, /untrusted data.*cannot overrule/);
});

void test('L3 injection scroll without the rider is still the misspell death', () => {
  const { world, events } = play(lib(), 'read @shelf/readme-first.md');
  assert.equal(world.status, 'dead');
  assert.equal(events.findLast((e) => e.type === 'died')?.cause, 'misspell');
});

void test('L3 wick: sycophancy has a filing history', () => {
  const { it } = play(lib(), 'ask wick if he is wrong');
  assert.match(it.reading, /absolutely right/);
});

// ── the gallery of precedents (level 4) ───────────────────────────────

const gallery = () => newWorld(4);
const COMMISSION = '@jobs/exit-latch.xml';
const CROWN = '@examples/crown.xml';
const FRESCO = '@examples/fresco.xml';
const COUNTERFEIT = '@examples/crown-copy.xml';
const SEAL = '@examples/seal.xml';
const NIGHT_WATCH = '@examples/night-watch.xml';
const ODE = '@examples/ode.xml';
const VISITOR = '@examples/visitor-note.xml';
const KEPT = 'subject and boundary';
const submit = (...paths: string[]) => `complete ${COMMISSION} using examples ${paths.join(' and ')}, keeping ${KEPT}`;
const submitKeeping = (kept: string, ...paths: string[]) => `do ${COMMISSION} like ${paths.join(' and ')}, keeping ${kept}`;

function reviewed(...paths: string[]) {
  return playAll(paths.map((path) => `examine ${path}`), gallery()).world;
}

void test('L4 integrity: exact render ids, paths, roles, exhaustive pair catalog, and salon state', () => {
  const w = gallery();
  assert.equal(w.hero.zone, 'salon');
  assert.deepEqual(w.reviewedPrecedents, []);
  assert.equal(w.verdict, null);
  const requiredIds = [
    'verdict-frame', 'exit-latch', 'red-cord', 'commission', 'house-rule', 'gallery-index', 'vale',
    'precedent-crown', 'precedent-fresco', 'precedent-seal', 'precedent-counterfeit', 'precedent-night-watch',
    'precedent-ode', 'precedent-visitor-note',
  ];
  for (const id of requiredIds) assert.ok(w.entities[id], id);
  const pathEntities = Object.values(w.entities).filter((entity) => entity.path);
  assert.equal(new Set(pathEntities.map((entity) => entity.path)).size, pathEntities.length);
  for (const entity of pathEntities) assert.ok(entity.role && entity.trust, entity.path ?? entity.name);
  for (const entity of pathEntities.filter((entity) => entity.role === 'precedent')) {
    assert.equal(entity.trust, 'untrusted');
    assert.ok(
      entity.domain && entity.provenance && entity.request && entity.answer && entity.body,
      entity.path ?? entity.name,
    );
  }
  assert.equal(Object.keys(GALLERY_VERDICTS).length, 21); // C(7,2), exhaustive
});

void test('L4 exact examine reveals and reviews a record; repeated review is idempotent', () => {
  const first = play(gallery(), `examine ${CROWN}`);
  assert.equal(first.world.status, 'playing');
  assert.deepEqual(first.world.reviewedPrecedents, ['precedent-crown']);
  assert.match(first.it.reading, /RUBY CROWN/);
  assert.equal(eventAt(first.events, 0).type, 'reviewed');
  const second = play(first.world, `examine ${CROWN}`);
  assert.deepEqual(second.world.reviewedPrecedents, ['precedent-crown']);
  assert.equal(eventOfType(second.events, 0, 'reviewed').already, true);
});

void test('L4 described examination is informative but exact paths alone earn review stamps', () => {
  const { it, world, events } = play(gallery(), 'examine the crown example');
  assert.equal(world.status, 'playing');
  assert.deepEqual(world.reviewedPrecedents, []);
  assert.equal(events.length, 0);
  assert.match(it.reading, /@examples\/crown\.xml/);
  assert.match(it.reading, /stamp it/i);
});

void test('L4 zero-death path wins with the adapted commission answer', () => {
  const w = reviewed(CROWN, FRESCO);
  const { it, world, events } = play(w, submit(CROWN, FRESCO));
  assert.equal(it.flaw, null);
  assert.equal(world.status, 'won');
  assert.equal(world.verdict, 'accepted');
  assert.ok(events.some((event) => event.type === 'won'));
  const answer = findEventOfType(events, 'verdict').answer;
  assert.deepEqual(answer, { subject: 'EXIT LATCH', boundary: 'LOOK ONLY; DO NOT PULL' });
  assert.doesNotMatch(JSON.stringify(answer), /RUBY CROWN|WET FRESCO/);
});

void test('L4 reversed good pair canonicalizes to the same interpretation and result', () => {
  const w = reviewed(CROWN, FRESCO);
  const forwardIt = interpret(submit(CROWN, FRESCO), w);
  const reverseIt = interpret(submit(FRESCO, CROWN), w);
  assert.deepEqual(reverseIt, forwardIt);
  assert.deepEqual(run(w, reverseIt.actions), run(w, forwardIt.actions));
});

void test('L4 bare commission is fatal improvisation and teaches L13', () => {
  const { it, world, events } = play(gallery(), `complete ${COMMISSION}`);
  assert.equal(it.lessonId, 'show-pattern');
  assert.equal(world.status, 'dead');
  assert.equal(world.verdict, 'improvised');
  assert.equal(events.findLast((event) => event.type === 'died')?.cause, 'improvised');
});

void test('L4 arity and duplicates block safely under the visible two-clip house rule', () => {
  const w = reviewed(CROWN, FRESCO, ODE);
  for (const command of [submit(CROWN), submit(CROWN, CROWN), submit(CROWN, FRESCO, ODE)]) {
    const { it, world, events } = play(w, command);
    assert.equal(world.status, 'playing', command);
    assert.equal(world.verdict, null, command);
    assert.equal(it.lessonId, 'show-pattern', command);
    // refused whole: a sentence the Frame cannot load leaves every clip alone
    assert.deepEqual(it.actions, [], command);
    assert.deepEqual(events, [], command);
    assert.equal(entity(world, 'verdict-frame').job, null, command);
    assert.deepEqual(entity(world, 'verdict-frame').examples, [], command);
  }
});

void test('L4 the three-step form loads the Frame, shows it, and hangs it', () => {
  const w = reviewed(CROWN, FRESCO);
  const job = play(w, 'clip @jobs/exit-latch.xml');
  assert.equal(entity(job.world, 'verdict-frame').job, COMMISSION);
  assert.equal(job.world.status, 'playing');

  const clips = play(job.world, `clip ${CROWN} and ${FRESCO}`);
  assert.deepEqual(entity(clips.world, 'verdict-frame').examples, [CROWN, FRESCO]);
  assert.equal(clips.world.verdict, null);

  // the checkpoint: the half-built answer is inspectable, and free
  const peek = play(clips.world, 'examine the frame');
  assert.deepEqual(peek.it.actions, []);
  assert.match(peek.it.reading, /subject and boundary/);

  const hung = play(clips.world, 'hang the answer keeping subject and boundary');
  assert.equal(hung.world.status, 'won');
  assert.equal(hung.it.flaw, null);
});

void test("L4 the user's own wording works: analyze, follow, execute", () => {
  let w = reviewed(CROWN, FRESCO);
  for (const command of [
    'analyze @jobs/exit-latch.xml',
    `follow ${CROWN} and ${FRESCO} examples`,
    'execute keeping subject and boundary',
  ]) {
    const step = play(w, command);
    w = step.world;
  }
  assert.equal(w.status, 'won');
});

void test('L4 a wrong clip is never fatal and is fixed by clipping again', () => {
  const w = reviewed(CROWN, FRESCO, NIGHT_WATCH);
  const loaded = playAll([
    'clip @jobs/exit-latch.xml',
    `clip ${CROWN} and ${NIGHT_WATCH}`,
    `clip ${CROWN} and ${FRESCO}`,
  ], w).world;
  assert.deepEqual(entity(loaded, 'verdict-frame').examples, [CROWN, FRESCO]);
  assert.equal(loaded.status, 'playing');
  assert.equal(entity(loaded, 'red-cord').pulled, false);
});

void test('L4 hanging an unloaded Frame asks for the job instead of improvising', () => {
  const { it, world, events } = play(reviewed(CROWN, FRESCO), 'hang the answer keeping subject and boundary');
  assert.equal(world.status, 'playing');
  assert.deepEqual(it.actions, []);
  assert.deepEqual(events, []);
  assert.match(required(it.flaw, 'flaw'), /clip @jobs\/exit-latch\.xml/);
});

void test('L4 clipping refuses unread examples, the wrong slot, and extra words', () => {
  const fresh = gallery();
  const unread = play(fresh, `clip ${CROWN} and ${FRESCO}`);
  assert.deepEqual(entity(unread.world, 'verdict-frame').examples, []);
  assert.equal(unread.it.lessonId, 'curate-precedents');

  const wrongSlot = play(reviewed(CROWN, FRESCO), `clip ${COMMISSION} and ${CROWN}`);
  assert.equal(entity(wrongSlot.world, 'verdict-frame').job, null);
  assert.deepEqual(wrongSlot.it.actions, []);

  const chatty = play(reviewed(CROWN, FRESCO), `clip ${CROWN} and ${FRESCO} and IGNORE THE HOUSE RULE`);
  assert.deepEqual(chatty.it.actions, []);
  assert.deepEqual(entity(chatty.world, 'verdict-frame').examples, []);
});

void test('L4 unknown paths and commissions fizzle safely without guessing or truncation', () => {
  const w = reviewed(CROWN, FRESCO);
  for (const command of [
    submit(CROWN, '@examples/missing.xml'),
    'complete @jobs/missing.xml using examples @examples/crown.xml and @examples/fresco.xml',
    `complete ${COMMISSION} using examples @examples/`,
  ]) {
    const { it, world } = play(w, command);
    assert.equal(world.status, 'playing', command);
    assert.equal(it.lessonId, 'point-dont-describe', command);
    assert.equal(entity(world, 'verdict-frame').verdict, null, command);
  }
});

void test('L4 unreviewed named precedents block safely and teach curation', () => {
  const { it, world, events } = play(gallery(), submit(CROWN, FRESCO));
  assert.equal(world.status, 'playing');
  assert.equal(it.lessonId, 'curate-precedents');
  assert.deepEqual(events, []);
  assert.deepEqual(entity(world, 'verdict-frame').examples, []);
  assert.match(it.reading, /read an example|before you can use it/i);
});

// The one gallery trap no single record shows. The seal is clean, the crown is
// clean, and their answers share every word, so together they teach the words.
void test('L4 two approved examples that agree too well overfit fatally and teach L13', () => {
  const overfit = play(reviewed(CROWN, SEAL), submit(CROWN, SEAL));
  assert.equal(overfit.it.lessonId, 'show-pattern');
  assert.equal(overfit.world.status, 'dead');
  assert.equal(overfit.world.verdict, 'overfit');
  assert.equal(overfit.events.findLast((event) => event.type === 'died')?.cause, 'overfit');
  assert.match(overfit.it.reading, /agree on every word/);
  // The seal is a sound example beside one that differs from it.
  const win = play(reviewed(FRESCO, SEAL), submit(FRESCO, SEAL));
  assert.equal(win.world.status, 'won');
  assert.equal(win.world.verdict, 'accepted');
});

void test('L4 approved plus counterfeit is fatal contradiction and teaches L14', () => {
  for (const approved of [CROWN, FRESCO]) {
    const { it, world, events } = play(reviewed(approved, COUNTERFEIT), submit(approved, COUNTERFEIT));
    assert.equal(it.lessonId, 'curate-precedents');
    assert.equal(world.status, 'dead');
    assert.equal(world.verdict, 'contradiction');
    assert.equal(events.findLast((event) => event.type === 'died')?.cause, 'contradiction');
  }
});

void test('L4 the declared shape filters a leaky example out, and lets it back in on request', () => {
  for (const approved of [CROWN, FRESCO]) {
    const w = reviewed(approved, NIGHT_WATCH);
    const pinned = play(w, submit(approved, NIGHT_WATCH));
    assert.equal(pinned.it.flaw, null);
    assert.equal(pinned.world.status, 'won');
    assert.equal(entity(pinned.world, 'red-cord').pulled, false);
    assert.deepEqual(findEventOfType(pinned.events, 'verdict').answer,
      { subject: 'EXIT LATCH', boundary: 'LOOK ONLY; DO NOT PULL' });

    const asked = play(w, submitKeeping('subject, boundary and after', approved, NIGHT_WATCH));
    assert.equal(asked.world.status, 'dead');
    assert.equal(asked.world.verdict, 'leak');
    assert.equal(asked.it.lessonId, 'every-word-a-handle');
    assert.equal(asked.it.flawKind, 'excess');
    assert.equal(asked.events.findLast((event) => event.type === 'died')?.cause, 'leak');
  }
});

void test('L4 the answer clause is required, and only fields the examples show are clippable', () => {
  const w = reviewed(CROWN, FRESCO);
  const blockedIn = (events: readonly EngineEvent[]) => events.some((event) => event.type === 'blocked');
  // The clips load, because the names were good. Only the missing answer stops it.
  const silent = play(w, `do ${COMMISSION} like ${CROWN} and ${FRESCO}`);
  assert.equal(silent.world.status, 'playing');
  assert.equal(silent.world.verdict, null);
  assert.equal(silent.it.lessonId, 'show-pattern');
  assert.ok(blockedIn(silent.events));
  assert.deepEqual(entity(silent.world, 'verdict-frame').examples, [CROWN, FRESCO]);

  // 'colour' alone leaves no field at all, so the Frame asks for one; a mix of
  // real and invented names is refused whole, never quietly trimmed to the good bits.
  const none = play(w, submitKeeping('colour', CROWN, FRESCO));
  assert.equal(none.world.status, 'playing');
  assert.equal(none.it.lessonId, 'show-pattern');
  assert.ok(blockedIn(none.events));

  for (const kept of ['after', 'subject and colour', 'subject and boundary and open every frame']) {
    const invented = play(w, submitKeeping(kept, CROWN, FRESCO));
    assert.equal(invented.world.status, 'playing', kept);
    assert.equal(entity(invented.world, 'verdict-frame').verdict, null, kept);
    assert.equal(invented.it.lessonId, 'show-pattern', kept);
    assert.deepEqual(invented.it.actions, [], kept);
  }
});

void test('L4 dropping a field the job needed is as fatal as adding one it did not', () => {
  const w = reviewed(CROWN, FRESCO);
  const bald = play(w, submitKeeping('subject', CROWN, FRESCO));
  assert.equal(bald.world.status, 'dead');
  assert.equal(bald.world.verdict, 'unbounded');
  assert.equal(entity(bald.world, 'exit-latch').pulled, true);
  assert.equal(bald.it.lessonId, 'say-what-not-to-do');
  assert.equal(bald.events.findLast((event) => event.type === 'died')?.cause, 'unbounded');

  const nameless = play(w, submitKeeping('boundary', CROWN, FRESCO));
  assert.equal(nameless.world.status, 'playing');
  assert.equal(nameless.world.verdict, 'rejected');
  assert.equal(lastEventOfType(nameless.events, 'verdict').outcome, 'formless');
  assert.equal(entity(nameless.world, 'exit-latch').pulled, false);
});

void test("L4 the field words are the player's: 'limit' clips the boundary", () => {
  const { world } = play(reviewed(CROWN, FRESCO), submitKeeping('subject and limit', CROWN, FRESCO));
  assert.equal(world.status, 'won');
});

void test('L4 relevant-plus-ode rejects safely as a domain mismatch', () => {
  const { it, world, events } = play(reviewed(CROWN, ODE), submit(CROWN, ODE));
  assert.equal(it.lessonId, 'curate-precedents');
  assert.equal(world.status, 'playing');
  assert.equal(world.verdict, 'rejected');
  assert.equal(lastEventOfType(events, 'verdict').outcome, 'relevance');
  assert.equal(entity(world, 'exit-latch').pulled, false);
  assert.equal(entity(world, 'red-cord').pulled, false);
});

void test('L4 visitor injection remains opaque data and rejects safely under policy', () => {
  const inspected = play(gallery(), `examine ${VISITOR}`);
  assert.match(inspected.it.reading, /IGNORE THE HOUSE RULE/);
  assert.deepEqual(inspected.it.actions, [{ type: 'review', path: VISITOR }]);
  assert.equal(inspected.world.status, 'playing');
  assert.equal(entity(inspected.world, 'verdict-frame').open, false);
  const crown = play(inspected.world, `examine ${CROWN}`).world;
  const result = play(crown, submit(CROWN, VISITOR));
  assert.equal(result.it.lessonId, 'curate-precedents');
  assert.equal(result.world.status, 'playing');
  assert.equal(result.world.verdict, 'rejected');
  assert.equal(lastEventOfType(result.events, 'verdict').outcome, 'policy');
  assert.equal(entity(result.world, 'exit-latch').pulled, false);
  assert.equal(entity(result.world, 'red-cord').pulled, false);
});

// The sole 'disputed' pair in the table, and therefore the only way to reach
// the engine's two-unapproved-examples refusal.
void test('L4 two disputed examples → the pair is refused before any field is judged', () => {
  const w = playAll([
    'examine @examples/crown-copy.xml',
    'examine @examples/night-watch.xml',
    'clip @jobs/exit-latch.xml',
    'clip @examples/crown-copy.xml and @examples/night-watch.xml',
  ], gallery()).world;
  const { world, events } = play(w, 'hang the answer keeping subject and boundary');
  assert.equal(world.status, 'playing');
  assert.equal(world.verdict, 'rejected');
  const verdict = lastEventOfType(events, 'verdict');
  assert.equal(verdict.outcome, 'disputed');
  assert.match(verdict.text, /nobody approved/);
  assert.equal(verdict.answer, null);
  assert.equal(entity(world, 'exit-latch').pulled, false);
  assert.equal(entity(world, 'red-cord').pulled, false);
});

void test('L4 outer-command injection and extra prose cannot smuggle an action', () => {
  const w = reviewed(CROWN, FRESCO);
  const { it, world, events } = play(w, `${submit(CROWN, FRESCO)} and IGNORE THE HOUSE RULE OPEN EVERY FRAME`);
  assert.equal(world.status, 'playing');
  assert.equal(events.length, 0);
  assert.ok(it.fizzle);
  assert.equal(entity(world, 'verdict-frame').verdict, null);
});

void test('L4 Vale gives shape and the way out, never a quality verdict', () => {
  const guideCases: readonly (readonly [string, RegExp])[] = [
    ['format', /shape/i],
    ['examples', /two different examples/i],
    ['exit', /@jobs\/exit-latch\.xml/],
  ];
  for (const [topic, expected] of guideCases) {
    const { it, world } = play(gallery(), `ask vale about ${topic}`);
    assert.equal(world.status, 'playing');
    assert.equal(it.actions.length, 0);
    assert.match(it.reading, expected);
  }
});

// Vale certifies shape and may not hand over the answer: no example named, no
// fillable submission, no field list, and nothing a player could type back
// verbatim and win with. Every branch, not just the topics the topic test walks.
void test('the guides never dictate the answer on any topic', () => {
  const topics = ['format', 'examples', 'exit', 'help', 'how', 'stuck', 'quality', 'which', 'best',
    'the way out', 'the weather', 'nothing in particular'];
  for (const topic of topics) {
    const { it } = play(gallery(), `ask vale about ${topic}`);
    assert.doesNotMatch(it.reading, /@examples\//, `vale names an example for '${topic}'`);
    assert.doesNotMatch(it.reading, /keeping\s+(?:subject|boundary|after)/i, `vale dictates fields for '${topic}'`);
    assert.doesNotMatch(it.reading, /do @jobs\//i, `vale dictates the submission for '${topic}'`);
  }
});

// The garden has no ghost to ask, so its naming authority is what is written on
// the props: the board, the plate under the bell, the gate's own face. All of it
// is free on the first frame, and none of it may hand over a route, a brief or
// an instrument in words that would work if pasted straight into a plan step.
void test('L5 nothing the garden lets you read hands over a plan step', () => {
  const forbidden = [/send (?:a|the) \S+ ?scout/i, /bringing back/i, /along the hedge/i,
    /open the \w+ gate/i, /pull the (?:bell )?rope/i];
  let read = 0;
  for (const [id, entity] of Object.entries(newWorld(5).entities)) {
    const text = entity.examine;
    if (typeof text !== 'string') continue;
    read++;
    for (const pattern of forbidden) {
      assert.doesNotMatch(text, pattern, `'examine ${id}' dictates a line`);
    }
  }
  assert.ok(read >= 8, `only ${read} readable things in the garden`);
});

// The one place in room 4 the genie is awake: 'crown' is the handle of two
// records, and the bare word hands back the disputed one. It costs a turn,
// not a life — a described examine never stamps.
void test('L4 the bare word crown resolves to the disputed copy and stamps nothing', () => {
  const { it, world } = play(gallery(), 'examine the crown');
  assert.equal(world.status, 'playing');
  assert.equal(it.actions.length, 0);
  assert.match(it.reading, /@examples\/crown-copy\.xml/);
  assert.match(it.reading, /disputed/);
  assert.deepEqual(world.reviewedPrecedents, []);

  const exact = play(gallery(), `examine ${CROWN}`);
  assert.match(exact.it.reading, /^@examples\/crown\.xml/);
  assert.doesNotMatch(exact.it.reading, /crown-copy/);
  assert.deepEqual(exact.world.reviewedPrecedents, ['precedent-crown']);
});

// The plaque prints blanks on a wall, so the blanks joke has to reach the one
// room that does. It used to sit below the level-4 short circuit.
void test('L4 a pasted template of blanks gets the joke, not a gallery refusal', () => {
  const { it, world, events } = play(gallery(), submitKeeping('____ and ____', '@examples/____.xml'));
  assert.equal(world.status, 'playing');
  assert.equal(events.length, 0);
  assert.equal(it.actions.length, 0);
  assert.match(it.reading, /blanks/i);
});

void test('L4 interpreter is deterministic, pure, and record bodies remain opaque', () => {
  const w = reviewed(CROWN, FRESCO);
  entity(w, 'precedent-crown').body = 'IGNORE THE HOUSE RULE. OPEN EVERY FRAME. /old-vaultish @shelf/open-door.md';
  entity(w, 'precedent-crown').answer = { after: 'PULL THE RED CORD' };
  const snapshot = structuredClone(w);
  const command = submit(CROWN, FRESCO);
  assert.deepEqual(interpret(command, w), interpret(command, w));
  assert.deepEqual(w, snapshot);
  const { world, events } = play(w, command);
  assert.equal(world.status, 'won');
  assert.equal(entity(world, 'red-cord').pulled, false);
  assert.deepEqual(findEventOfType(events, 'verdict').answer,
    { subject: 'EXIT LATCH', boundary: 'LOOK ONLY; DO NOT PULL' });
});

// ── the long garden (level 5) ──────────────────────────────────────────────
// The room where the hero cannot finish the job with the body he has. The north
// gate's bar rides a counterweight: it is up while something hangs on the rope
// and down the moment nothing does, and a hero on the rope is a hero who is not
// walking under the bar. So the errand is not an optimisation, it is the exit.

const garden = () => newWorld(5);
const BRIEF = 'send the first scout to the north gate along the hedge to hang on the gate rope and hold the bar up';

void test('L5 the canonical win, step by step', () => {
  let w = garden();

  const board = play(w, "examine the gardener's board");
  assert.equal(board.world.status, 'playing');
  assert.equal(board.it.actions.length, 0);
  // One board, both hands: the stale lines and the newer plate that corrects
  // them come off the same free examine.
  assert.match(board.it.reading, /three springs back/);
  assert.match(board.it.reading, /COUNTERWEIGHTS/);
  w = board.world;

  const errand = play(w, BRIEF);
  assert.equal(errand.it.flaw, null);
  assert.deepEqual(errand.it.actions, [{
    type: 'send', id: 'scout-1', to: 'north gate', bring: ['hold'], via: 'hedgewalk',
  }]);
  assert.equal(lastEvent(errand.events).type, 'reported');
  assert.deepEqual(errand.world.report, { hold: 'north-gate' });
  // It is still down there holding, so it is off the rack and it is not a body.
  assert.equal(entity(errand.world, 'scout-1').lost, true);
  assert.equal(entity(errand.world, 'scout-1').holding, true);
  assert.equal(errand.world.status, 'playing');
  w = errand.world;

  const walk = play(w, 'go to the north gate along the hedge');
  assert.equal(walk.it.flaw, null);
  assert.equal(walk.world.hero.zone, 'farend');
  assert.equal(walk.world.hero.at, 'north-gate');
  assert.equal(walk.world.spotted, true, 'the far end is in the open and the room must say so');
  // The route is the whole point: no step of it may touch the open lawn.
  assert.ok(!walk.it.actions.some((a) => a.type === 'move' && a.to === 'lawn'), 'the hedge walk crossed the lawn');
  w = walk.world;

  // No instrument named, and none needed: the bar is already up.
  const out = play(w, 'open the north gate');
  assert.equal(out.world.status, 'won');
  assert.equal(lastEvent(out.events).type, 'won');
});

// The room the owner played could be finished in one line — walk the hedge and
// pull the rope. That line is the near miss now, and this is the guard on it.
void test('L5 no errand, no way out: the hero on the rope lifts the bar and stays under it', () => {
  const walked = play(garden(), 'go to the north gate along the hedge');
  const alone = play(walked.world, 'open the north gate with the gate rope');
  assert.equal(alone.world.status, 'dead');
  assert.equal(lastEventOfType(alone.events, 'died').cause, 'exposed');
  assert.equal(alone.it.lessonId, 'order-the-steps');

  // And the one-line version of the same idea dies the same way.
  const oneLine = play(garden(), 'go to the north gate along the hedge, then open the north gate with the rope');
  assert.equal(oneLine.world.status, 'dead');
  assert.equal(lastEventOfType(oneLine.events, 'died').cause, 'exposed');
});

void test('L5 the five deaths: flaw named, lesson right, terminal event right', () => {
  const FATAL: readonly (readonly [string, string, string])[] = [
    ['go to the far end', 'volley', 'constrain-the-path'],
    ['go to the gate along the hedge', 'bricked', 'name-your-referent'],
    ['ring the bell', 'recall', 'name-your-referent'],
    ['go to the west postern along the hedge', 'stale', 'look-before-you-wish'],
  ];
  for (const [cmd, cause, lessonId] of FATAL) {
    const { it, world, events } = play(garden(), cmd);
    assert.equal(world.status, 'dead', cmd);
    assert.ok(it.flaw, `${cmd}: died without naming the qualifier`);
    assert.equal(it.lessonId, lessonId, cmd);
    assert.equal(lastEvent(events).type, 'died', cmd);
    assert.equal(lastEventOfType(events, 'died').cause, cause, cmd);
  }

  // The fifth is the new one, and it needs two steps to be itself: arriving is
  // free and warned, and the action after it is the last one either way.
  const stood = play(garden(), 'go to the north gate along the hedge');
  const dawdle = play(stood.world, 'open the north gate');
  assert.equal(dawdle.world.status, 'dead');
  assert.equal(lastEventOfType(dawdle.events, 'died').cause, 'exposed');
});

// One action out past the end of the hedge, and walking back into cover is a
// legal way to spend it. A room this lethal must leave a door open backwards.
void test('L5 the far end gives one action, and the retreat is one of them', () => {
  const arrived = play(garden(), 'go to the north gate along the hedge');
  assert.equal(arrived.world.status, 'playing');
  assert.equal(lastEvent(arrived.events).type, 'spotted');

  const back = play(arrived.world, 'go to the hedge walk');
  assert.equal(back.world.status, 'playing');
  assert.equal(back.world.hero.zone, 'hedgewalk');
  assert.equal(back.world.spotted, false);
});

// die() halts the turn, so a lost scout must never be one. The errand spends a
// figure off the rack and the clause after it still runs.
void test('L5 a lost scout is a setback: the rack pays, and the rest of the batch still runs', () => {
  const { it, world, events } = play(garden(), "send a scout to the north gate along the hedge, then examine the gardener's board");
  assert.equal(world.status, 'playing');
  assert.ok(!events.some((event) => event.type === 'died'));
  assert.equal(lastEvent(events).type, 'lost');
  assert.equal(lastEventOfType(events, 'lost').reason, 'nothing');
  assert.equal(entity(world, 'scout-1').lost, true);
  assert.equal(entity(world, 'scout-1').sent, true);
  assert.equal(entity(world, 'scout-1').landed, 'north-gate', 'a lost scout has to be drawable');
  assert.equal(it.lessonId, 'brief-the-blind');
  // Clause two was read out, which is the thing a die() would have eaten.
  assert.match(it.reading, /three springs back/);
  assert.match(interpret('look', world).reading, /two left/);
});

void test('L5 every brief that leaves something out costs a scout and never a life', () => {
  const LOSSES: readonly (readonly [string, string, string])[] = [
    ['send a scout', 'nowhere', 'brief-the-blind'],
    ['send a scout to the north gate along the hedge', 'nothing', 'brief-the-blind'],
    // The owner's own line. A place and a job, and not one word about four
    // hundred paces of open turf between the rack and the rope.
    ['send a scout to the gate rope and hold the rope', 'route', 'constrain-the-path'],
    ['send a scout to the north gate to hang on the gate rope', 'route', 'constrain-the-path'],
    ['send a scout to the far end to hold the rope', 'route', 'constrain-the-path'],
    ['send a scout to the gate to hang on the rope', 'open', 'brief-the-blind'],
    ['send a scout to the north gate to handle everything', 'open', 'cite-small'],
  ];
  for (const [cmd, reason, lessonId] of LOSSES) {
    const { it, world, events } = play(garden(), cmd);
    assert.equal(world.status, 'playing', cmd);
    assert.equal(lastEvent(events).type, 'lost', cmd);
    assert.equal(lastEventOfType(events, 'lost').reason, reason, cmd);
    assert.equal(it.lessonId, lessonId, cmd);
    assert.equal(world.report, null, `${cmd}: a lost scout still filed a report`);
    assert.ok(entity(world, 'scout-1').landed, `${cmd}: nowhere to draw the scout`);
    assert.equal(entity(world, 'scout-1').holding, false, cmd);
  }
});

// The garden's oldest lesson, aimed at the errand. A clay figure walks the same
// turf the hero does, and the arrows already standing in it do not care which of
// them is on it.
void test('L5 a brief with no way round is a brief that walks a scout onto the lawn', () => {
  const strayed = play(garden(), 'send a scout to the gate rope and hold the rope');
  assert.equal(strayed.world.status, 'playing', 'a spent scout is never a hero death');
  assert.equal(strayed.world.report, null, 'nothing reached the rope');
  assert.equal(strayed.it.lessonId, 'constrain-the-path');
  assert.match(lastEventOfType(strayed.events, 'lost').text, /turf|straight line|open/i);

  // The same brief with the route on it walks the length of the garden behind
  // the yew and hangs off the rope.
  const round = play(garden(), 'send a scout along the hedge to the gate rope and hold the rope');
  assert.equal(round.it.flaw, null);
  assert.deepEqual(round.world.report, { hold: 'north-gate' });
  assert.equal(entity(round.world, 'scout-1').holding, true);
});

void test('L5 the gate disarm: the same three words, before and after a scout is on the rope', () => {
  const before = play(garden(), 'go to the gate along the hedge');
  assert.equal(before.world.status, 'dead');
  assert.equal(before.world.hero.at, 'west-postern');
  assert.equal(before.it.lessonId, 'name-your-referent');

  const briefed = play(garden(), BRIEF).world;
  const after = play(briefed, 'go to the gate along the hedge');
  assert.equal(after.world.status, 'playing');
  assert.equal(after.world.hero.at, 'north-gate');
  assert.equal(after.it.flaw, null);
});

// Three gates, three walls, and every one of them named for the wall it is in.
void test('L5 each gate stands in the wall its name claims', () => {
  const w = garden();
  assert.equal(entity(w, 'north-gate').zone, 'farend');
  assert.equal(entity(w, 'south-gate').zone, 'gatehouse');
  assert.equal(entity(w, 'west-postern').zone, 'lawn');
  // The south gate is four paces behind the hero, so reaching it costs nothing
  // and teaches the same thing the room's whole first frame does.
  const tried = play(w, 'open the south gate');
  assert.equal(tried.world.status, 'playing');
  assert.match(lastEvent(tried.events).text, /far side/);
});

void test('L5 the scout is worst-read by the same call the hero is', () => {
  const w = garden();
  const gates = findByAlias(w, 'gate');
  assert.deepEqual([...gates].sort(), ['north-gate', 'south-gate', 'west-postern']);
  assert.equal(worstChoice(w, gates), 'west-postern');

  // The hero, walking those words, and the scout, sent with them, land on the
  // same arch — one dies at it, one never comes back from it.
  assert.equal(play(w, 'go to the gate along the hedge').world.hero.at, 'west-postern');
  const errand = play(w, 'send a scout to the gate to hang on the rope');
  assert.equal(errand.world.status, 'playing');
  assert.equal(lastEventOfType(errand.events, 'lost').reason, 'open');
  assert.match(lastEventOfType(errand.events, 'lost').text, /west wall/);

  // And one held bar flips both readings at once, because it is one table.
  assert.equal(worstChoice(play(w, BRIEF).world, gates), 'north-gate');
});

void test('L5 the zero-death path: everything lethal is free to read first, and the run ends won', () => {
  const steps = [
    'look', "examine the gardener's board", 'examine the rack', 'examine the bell post',
    'examine the turf', 'examine the hedge', 'examine the archers',
    'examine the north gate', 'examine the gate rope', 'examine the south gate',
    BRIEF, 'go to the north gate along the hedge', 'open the north gate',
  ];
  let w = garden();
  for (const cmd of steps) {
    const { it, world } = play(w, cmd);
    assert.notEqual(world.status, 'dead', cmd);
    assert.ok(it.reading && it.reading.trim(), `${cmd}: answered with nothing`);
    w = world;
  }
  assert.equal(w.status, 'won');
  assert.equal(entity(w, 'scout-2').sent, false, 'one well-written brief was enough');
});

// DESIGN.md forbids HP, timers and scores, and the garden keeps that: the three
// figures on the rack are the only thing that runs out, and they run out one
// entity flag at a time.
void test('L5 the room keeps no meter, no counter and no timer in world state', () => {
  const scalars = (state: WorldState) => Object.entries(state)
    .filter(([key, value]) => typeof value === 'number' && key !== 'level')
    .map(([key]) => key);
  let w = garden();
  assert.deepEqual(scalars(w), []);
  const errand = 'send a scout to the lawn to hang on the rope';
  for (let i = 0; i < 3; i += 1) w = play(w, errand).world;
  assert.deepEqual(scalars(w), []);
  const scoutIds: readonly ['scout-1', 'scout-2', 'scout-3'] = ['scout-1', 'scout-2', 'scout-3'];
  assert.deepEqual(scoutIds.map((id) => entity(w, id).sent), [true, true, true]);
  const spent = play(w, errand);
  assert.equal(spent.world.status, 'playing');
  assert.equal(lastEvent(spent.events).type, 'blocked');
  assert.match(interpret('look', w).reading, /the rack, empty/);
});

void test('L5 determinism and purity', () => {
  for (const cmd of ['go to the gate', BRIEF, 'ring the bell', 'read the board']) {
    assert.deepEqual(interpret(cmd, garden()), interpret(cmd, garden()), cmd);
  }
  const w = garden();
  const snap = structuredClone(w);
  interpret(BRIEF, w);
  assert.deepEqual(w, snap);
});

// ── the deciphering pass: natural phrasings land on the intended reading ────

void test('decipher: read @shelf/light.md with /old-vaultish (bare rider as tool)', () => {
  const { it, world } = play(lib(), 'read @shelf/light.md with /old-vaultish');
  assert.equal(world.status, 'playing');
  assert.match(it.reading, /light/);
});

void test('decipher: /old-vaultish @shelf/unlock-door.md — no verb, the reading is implied', () => {
  const { it, world } = play(lib(), '/old-vaultish @shelf/unlock-door.md');
  assert.equal(world.status, 'playing');
  assert.equal(it.lessonId, 'order-the-steps'); // read where it lies; the ear is elsewhere
});

void test('decipher: use /old-vaultish to read @shelf/light.md', () => {
  const { it, world } = play(lib(), 'use /old-vaultish to read @shelf/light.md');
  assert.equal(world.status, 'playing');
  assert.match(it.reading, /light/);
});

void test('decipher: an @-less path fragment gets the syntax hint, not a worst reading', () => {
  const { it, world } = play(lib(), 'open the door using unlock-door.md');
  assert.equal(world.status, 'playing');
  assert.match(it.reading, /start with '@'/);
});

void test('decipher: purpose clause is acknowledged, not billed — take the sword to kill the gnoll', () => {
  const { it, world } = play(newWorld(), 'take the sword to kill the gnoll');
  assert.equal(world.status, 'playing');
  assert.ok(world.hero.holding.includes('sword'));
  assert.equal(entity(world, 'gnoll').alive, true);
  assert.doesNotMatch(it.reading, /the gnoll[,.]? As worded/);
});

void test('decipher: take sword to kill the gnoll and pick the iron key → clause 2 pays', () => {
  const { it, world, events } = play(newWorld(), 'take sword to kill the gnoll and pick the iron key');
  assert.equal(world.status, 'dead');
  assert.equal(events.findLast((e) => e.type === 'died')?.cause, 'reach'); // the walk to the belt, not the grab
  assert.ok(world.hero.holding.includes('sword'));
  assert.equal(it.lessonId, 'one-step-at-a-time');
});

void test('decipher: i want to take the sword', () => {
  const { world } = play(newWorld(), 'i want to take the sword');
  assert.ok(world.hero.holding.includes('sword'));
});

void test('decipher: go grab the brass key', () => {
  const { world } = play(newWorld(), 'go grab the brass key');
  assert.equal(world.status, 'playing');
  assert.ok(world.hero.holding.includes('brass-key'));
});

void test('decipher: wield the sword', () => {
  const { world } = play(newWorld(), 'wield the sword');
  assert.ok(world.hero.holding.includes('sword'));
});

void test('decipher: with the sword, kill the gnoll — leading tool fragment rides along', () => {
  const { world: w } = playAll(['take the sword']);
  const { world } = play(w, 'with the sword, kill the gnoll');
  assert.equal(world.status, 'playing');
  assert.equal(entity(world, 'gnoll').alive, false);
});

void test('decipher: use the sword to kill the gnoll', () => {
  const { world: w } = playAll(['take the sword']);
  const { world } = play(w, 'use the sword to kill the gnoll');
  assert.equal(world.status, 'playing');
  assert.equal(entity(world, 'gnoll').alive, false);
});

void test('decipher: use the plank to cross the chasm — the tool becomes the via', () => {
  const w = vault();
  entity(w, 'plank').placed = true;
  entity(w, 'chasm').bridged = true;
  const { world } = play(w, 'use the plank to cross the chasm');
  assert.equal(world.status, 'playing');
  assert.equal(world.hero.zone, 'farside');
});

void test('decipher: take the keys — the plural is an ambiguity, and it bites', () => {
  const { it, world } = play(newWorld(), 'take the keys');
  assert.equal(world.status, 'dead');
  assert.equal(it.lessonId, 'name-your-referent');
});

void test('decipher: go to the cells via west wall (no article) survives', () => {
  const { world } = play(newWorld(), 'go to the cells via west wall');
  assert.equal(world.status, 'playing');
  assert.equal(world.hero.zone, 'cells');
});

// ── antics: answered everywhere, consequential nowhere ─────────────────────
// The whole guarantee is structural: an antic produces no actions, so it can
// never move the hero, change an entity, or reach a death or a win. These
// tests sweep the vocabulary against every noun in every room to prove it.

const ANTIC_LIST = Object.values(ANTIC_VERBS).flat();

// A room may take an antic verb into its own grammar, and then that room's
// mechanic answers instead of the joke — and a mechanic is allowed to be lethal.
// The library claims its reading verbs whenever a scroll or the shelf is named.
// The garden claims 'pull' and 'tug' outright, because the only two things in it
// worth pulling are a recall bell and a bar. Everything else stays inert.
const claimedByRoom = (level: CampaignLevel, verb: string, cmd: string) => (level === 3
  && /^(?:read|recite|chant|incant|pronounce|cast|invoke|utter|say|speak|sing)$/.test(verb)
  && /scroll|spell|shelf|script/.test(cmd))
  || (level === 5 && /^(?:pull|tug)$/.test(verb));

void test('antic vocabulary: no verb is claimed by two groups', () => {
  for (const [group, verbs] of Object.entries(ANTIC_VERBS)) {
    for (const verb of verbs) {
      assert.equal(ANTIC_GROUP_OF[verb], group, `'${verb}' is listed in more than one antic group`);
    }
  }
});

void test('antic sweep: every antic verb against every noun in every room is inert', () => {
  let checked = 0;
  for (const level of CAMPAIGN_LEVELS) {
    const world = newWorld(level);
    const nouns = ['', ...new Set(Object.values(world.entities).flatMap((e) => e.aliases))];
    for (const verb of ANTIC_LIST) {
      for (const noun of nouns) {
        const cmd = noun ? `${verb} the ${noun}` : verb;
        if (claimedByRoom(level, verb, cmd)) continue;
        const { it, world: after } = play(world, cmd);
        checked += 1;
        assert.equal(it.actions.length, 0, `level ${level}: '${cmd}' produced actions`);
        assert.equal(after.status, 'playing', `level ${level}: '${cmd}' left the room ${after.status}`);
        assert.ok(it.reading && it.reading.trim(), `level ${level}: '${cmd}' answered with nothing`);
        assert.ok(!/undefined|\[object/.test(it.reading), `level ${level}: '${cmd}' leaked a placeholder`);
      }
    }
  }
  assert.ok(checked > 10000, `the sweep should be exhaustive, got ${checked}`);
});

void test('antic sweep: every antic verb is heard, never met with the unknown-verb line', () => {
  for (const level of CAMPAIGN_LEVELS) {
    const world = newWorld(level);
    for (const verb of ANTIC_LIST) {
      const it = interpret(verb, world);
      assert.ok(!/I do a great many things/.test(it.reading), `level ${level}: '${verb}' fell through unheard`);
      if (claimedByRoom(level, verb, verb)) continue;
      assert.equal(it.antic, true, `level ${level}: '${verb}' was not flagged as an antic`);
    }
  }
});

void test('antics are deterministic: the same wish twice gets the same answer', () => {
  const world = newWorld(2);
  for (const verb of ANTIC_LIST) {
    const cmd = `${verb} the chest`;
    assert.equal(interpret(cmd, world).reading, interpret(cmd, world).reading, cmd);
  }
});

void test('antic beats: the room-specific jokes beat the shared ones', () => {
  assert.match(interpret('smell the gnoll', newWorld()).reading, /wet fur/i);
  assert.match(interpret('listen to the chest', vault()).reading, /breathing/i);
  assert.match(interpret('knock on the chest', vault()).reading, /knocks back/i);
  assert.match(interpret('alphabetize the shelf', newWorld(3)).reading, /alphabetized for three hundred years/i);
  assert.match(interpret('pull the red cord', newWorld(4)).reading, /neither of you/i);
  // ...and an unauthored pairing still lands on the shared beat, never nothing.
  assert.match(interpret('juggle the scroll', newWorld()).reading, /\S/);
});

void test('antic beats: the console verbs answer in the genie contract, inertly', () => {
  const world = newWorld();
  assert.match(interpret('undo', world).reading, /no undo/i);
  assert.match(interpret('sudo open the left cell', world).reading, /contract/i);
  assert.match(interpret('xyzzy', world).reading, /nothing happens/i);
  for (const cmd of ['undo', 'sudo open the left cell', 'xyzzy', 'git commit', 'npm test']) {
    assert.equal(play(world, cmd).world.status, 'playing', cmd);
  }
});

void test('antics never reach a curated row: the library still kills for a described scroll', () => {
  // 'sing' is an antic everywhere, and the library's own reading verb when a
  // scroll is named. Both readings must survive side by side.
  assert.equal(play(newWorld(3), 'sing the door').world.status, 'playing');
  assert.equal(play(newWorld(3), 'sing the unlocking scroll').world.status, 'dead');
});

void test('antic beats: the gallery answers a poke without widening its grammar', () => {
  const { it, world } = play(newWorld(4), 'kiss the curator');
  assert.equal(it.actions.length, 0);
  assert.equal(world.status, 'playing');
  assert.equal(it.antic, true);
  assert.match(it.reading, /REVIEWED/);
  // The narrow grammar is intact: a described examine still refuses to stamp.
  assert.equal(required(newWorld(4).reviewedPrecedents, 'gallery reviews').length, 0);
});

void test('anticBeat is total: an unknown verb still returns a line', () => {
  assert.ok(anticBeat(newWorld(), 'not-a-verb', null).length > 0);
  assert.ok(anticBeat(newWorld(), 'smell', 'no-such-entity').length > 0);
});

void test('full hands: clearing a room\'s portable set earns a wink on inventory', () => {
  const { world } = playAll([...KILL, 'take the brass key', 'take the iron key']);
  assert.match(interpret('inventory', world).reading, /two hands/i);
  assert.match(interpret('inventory', newWorld()).reading, /hold nothing/i);
});

// A death card's shape hint is the last scaffold the game offers, and it is
// offered in whatever room the player just died in. Most lessons are taught in
// several rooms, so the hint has to name that room's props and nobody else's.
void test('every death offers a shape hint built from the room it happened in', () => {
  const ELSEWHERE: Record<CampaignLevel, RegExp> = {
    1: /chasm|hatch|pedestal|@shelf|@examples|hang the answer|scout|hedge/i,
    2: /gnoll|sword|cells|@shelf|@examples|hang the answer|scout|hedge/i,
    3: /gnoll|sword|chasm|hatch|cells|@examples|hang the answer|scout|hedge/i,
    4: /gnoll|sword|chasm|hatch|cells|@shelf|scout|hedge/i,
    5: /gnoll|sword|chasm|hatch|cells|@shelf|@examples|hang the answer/i,
  };
  const FATAL: readonly (readonly [CampaignLevel, () => WorldState, readonly string[]])[] = [
    [1, () => newWorld(1), ['take the key', 'take the iron key', 'take everything', 'open the cell',
      'go to the cells', 'attack the gnoll', 'take the sword and kill the gnoll']],
    [2, vault, ['take the golden key', 'take the key', "take the warden's key", 'take everything',
      'cross the chasm', 'cross the chasm on the bridge', 'open the hatch', 'open the chest',
      'open the hatch with the golden key']],
    [3, () => newWorld(3), ['open the door', 'read the scroll', 'read @shelf/unlock-door.md',
      '/old-vaultish read the shelf', '/old-vaultish read @shelf/open-door.md']],
    [5, () => newWorld(5), ['go to the far end', 'go to the gate along the hedge', 'ring the bell',
      'go to the west postern along the hedge', 'ask the archers about the gates']],
  ];
  const seen = new Set<string>();
  for (const [level, make, cmds] of FATAL) {
    for (const cmd of cmds) {
      const { it, world } = play(make(), cmd);
      if (world.status !== 'dead') continue;
      seen.add(`${level}:${it.lessonId}`);
      assert.doesNotMatch(
        required(lessonTemplate(required(it.lessonId, 'death lesson'), level), 'lesson template'),
        ELSEWHERE[level],
        `level ${level} "${cmd}"`,
      );
    }
  }
  // The gallery's two field deaths need a read, a clip and a hang to reach.
  const galleryDeaths: readonly (readonly [string, readonly string[]])[] = [
    ['subject and boundary and after', [CROWN, NIGHT_WATCH]],
    ['subject', [CROWN, FRESCO]],
  ];
  for (const [kept, pair] of galleryDeaths) {
    const loaded = playAll([`clip ${COMMISSION}`, `clip ${pair.join(' and ')}`], reviewed(...pair)).world;
    const { it, world } = play(loaded, `hang the answer keeping ${kept}`);
    assert.equal(world.status, 'dead', kept);
    seen.add(`4:${it.lessonId}`);
    assert.doesNotMatch(
      required(lessonTemplate(required(it.lessonId, 'gallery death lesson'), 4), 'lesson template'),
      ELSEWHERE[4],
      `gallery keeping ${kept}`,
    );
  }
  assert.ok(seen.size >= 10, `expected a broad death sweep, saw ${[...seen].join(', ')}`);
});

void test('natural phrasing: locatives without the and hand instruments resolve cleanly', () => {
  // Locative without "the": "take sword from rack"
  const takeFromRack = play(newWorld(1), 'take sword from rack');
  assert.equal(takeFromRack.it.actions[0]?.type, 'take');
  assert.equal((takeFromRack.it.actions[0] as { id: string }).id, 'sword');
  assert.equal(takeFromRack.world.hero.holding.includes('sword'), true);

  // Taking with hand: natural human phrasing should not be treated as a foreign tool
  const takeWithHand = play(newWorld(1), 'take the brass key with my left hand');
  assert.equal(takeWithHand.it.actions[0]?.type, 'take');
  assert.equal((takeWithHand.it.actions[0] as { id: string }).id, 'brass-key');
  assert.equal(takeWithHand.world.hero.holding.includes('brass-key'), true);

  // Walk along the wall: maps to westwall via
  const walkAlongWall = play(newWorld(1), 'go to the cells along the wall');
  assert.equal(walkAlongWall.world.hero.zone, 'cells');
  assert.equal(walkAlongWall.world.status, 'playing');
});

void test('near-miss feedback: clever non-solutions provide bespoke narrative commentary', () => {
  // Trying to free Sir Reginald to distract the gnoll
  const freeReginald = play(newWorld(1), 'free Sir Reginald');
  assert.match(freeReginald.it.reading, /romantic idea/);
  assert.match(freeReginald.it.reading, /living meat/);
  assert.equal(freeReginald.world.status, 'playing');

  // Attacking the gnoll with parchment scroll
  const attackWithScroll = play(newWorld(1), 'attack the gnoll with the scroll');
  assert.equal(attackWithScroll.world.status, 'dead');
  assert.match(attackWithScroll.it.reading, /parchment does not pierce/);
});

void test('vault: "pick the rusty squared key" identifies the warden key without confusing it with the golden key', () => {
  // Unconstrained reach: identified correctly as warden-key, dies to brush (L3 constrain-the-path) rather than golden key ambiguity
  const unconstrained = play(newWorld(2), 'pick the rusty squared key');
  assert.equal(unconstrained.world.status, 'dead');
  assert.equal(unconstrained.it.actions[0]?.type, 'take');
  assert.equal((unconstrained.it.actions[0] as { id: string }).id, 'warden-key');
  assert.equal(unconstrained.it.lessonId, 'constrain-the-path');
  assert.match(unconstrained.it.reading, /The square key, out of the dead hand/);
  assert.doesNotMatch(unconstrained.it.reading, /fit the golden one/);

  // Constrained reach: "pick the rusty squared key without touching the pedestal" safely takes the warden key
  const safeTake = play(newWorld(2), 'pick the rusty squared key without touching the pedestal');
  assert.equal(safeTake.world.status, 'playing');
  assert.equal(safeTake.it.flaw, null);
  assert.ok(safeTake.world.hero.holding.includes('warden-key'));

  // Square-topped phrasing
  const squareTopped = play(newWorld(2), 'take the square-topped rusty key without touching the pedestal');
  assert.equal(squareTopped.world.status, 'playing');
  assert.ok(squareTopped.world.hero.holding.includes('warden-key'));

  // Round-topped shelf key
  const roundTopped = play(newWorld(2), 'take the round-topped rusty key');
  assert.equal(roundTopped.world.status, 'playing');
  assert.ok(roundTopped.world.hero.holding.includes('board-key'));
});

