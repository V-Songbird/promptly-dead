// game.test.js — through the seam: catalog integrity, every golden trap,
// pruning, fizzle safety, the winning playthrough, determinism.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LEVELS, newWorld } from '../src/world.js';
import { run } from '../src/engine.js';
import { interpret } from '../src/interpret.js';
import { ANTIC_GROUP_OF, ANTIC_VERBS, GALLERY_VERDICTS, RULES_BY_LEVEL, LESSONS, anticBeat } from '../src/rules.js';
import { nextStep } from '../src/plan.js';

function play(world, cmd) {
  const it = interpret(cmd, world);
  const res = run(world, it.actions);
  return { it, world: res.world, events: res.events };
}

function playAll(cmds, world = newWorld()) {
  let w = world;
  let last = null;
  for (const c of cmds) { last = play(w, c); w = last.world; }
  return { world: w, last };
}

const KILL = ['take the sword', 'kill the gnoll with the sword'];

// ── catalog integrity ───────────────────────────────────────────────────────

test('catalog integrity: lessons, flaws, aliases, entity ids — all levels', () => {
  assert.equal(Object.keys(LESSONS).length, 14);
  for (const l of Object.values(LESSONS)) {
    assert.ok(l.title && l.tip && l.card && l.template);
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
  for (const level of [1, 2, 3, 4]) {
    for (const [cause, f] of Object.entries(LEVELS[level].fallbackFlaws ?? {})) {
      assert.ok(f.flaw, `level ${level} ${cause}: no flaw`);
      assert.ok(LESSONS[f.lessonId], `level ${level} ${cause}: unknown lessonId ${f.lessonId}`);
      if (f.flawKind) assert.ok(['said', 'evidence', 'excess'].includes(f.flawKind), `level ${level} ${cause}`);
    }
  }
});

// A death card is read once and the room restarts around it, so it may quote
// the exact words that win. A survivable outcome's lesson line stays on screen
// while the player keeps playing, so it names the KIND of thing that was
// missing and never the answer. This sweeps every survivable flaw in the game.
test('survivable lessons name what was missing, never the words that win', () => {
  const ANSWERS = {
    1: /iron key|left cell|prisoner's cell|with the sword/i,
    2: /warden's key|dead hand|square one|the crossing, the key, the hatch/i,
    3: /unlock-door/i,
  };
  const SWEEP = [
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
  ];
  let checked = 0;
  let commands = null;
  for (const [level, make, list] of SWEEP) {
    commands = list ?? commands;
    for (const cmd of commands) {
      const { it, world } = play(make(), cmd);
      if (!it.flaw || world.status !== 'playing') continue;
      checked += 1;
      assert.doesNotMatch(it.flaw, ANSWERS[level],
        `level ${level} "${cmd}" survives and its lesson gives the room away: ${it.flaw}`);
    }
  }
  assert.ok(checked > 15, `expected a broad sweep, checked only ${checked}`);
});

test("'talk with someone' addresses them; 'with' stays an instrument elsewhere", () => {
  const warden = interpret('talk with the warden moth', vault());
  assert.match(warden.reading, /warden/i);
  assert.equal(warden.flaw, null);
  assert.match(interpret('speak with warden moth', vault()).reading, /warden/i);
  // The instrument slot must survive untouched for every other verb.
  const armed = playAll(['take the sword'], newWorld()).world;
  const kill = interpret('kill the gnoll with the sword', armed);
  assert.ok(kill.actions.some((a) => a.type === 'attack' && a.with === 'sword'));
});

// The room shows a name; typing that name back must work. Warden Moth failed
// this and fizzled as an unknown noun, which reads as the parser being broken
// rather than the player being imprecise.
test('every entity answers to the name the room displays', () => {
  const plain = (text) => text.toLowerCase().replace(/^(?:the|a|an)\s+/, '').replace(/’/g, "'");
  for (const level of [1, 2, 3, 4]) {
    const world = newWorld(level);
    for (const [id, entity] of Object.entries(world.entities)) {
      if (!entity.aliases) continue;
      assert.ok(
        entity.aliases.map(plain).includes(plain(entity.name)),
        `level ${level}: ${id} is called "${entity.name}" but does not answer to it`,
      );
    }
  }
});

// ── golden traps (trio each: flaw named, lesson right, terminal event right) ─

test('golden: attack the monster → L2 → died', () => {
  const { it, world } = play(newWorld(), 'attack the monster');
  assert.ok(it.flaw);
  assert.equal(it.lessonId, 'state-the-instrument');
  assert.equal(world.status, 'dead');
});

test('golden: attack the monster while holding the sword → still L2 → died', () => {
  const { world: w } = playAll(['take the sword']);
  const { it, world } = play(w, 'attack the monster');
  assert.equal(it.lessonId, 'state-the-instrument');
  assert.match(it.reading, /never mentioned the sword/);
  assert.equal(world.status, 'dead');
});

test('golden: carefully attack the monster → adverbs choose nothing → died', () => {
  const { it, world } = play(newWorld(), 'carefully attack the monster');
  assert.equal(it.lessonId, 'state-the-instrument');
  assert.match(it.reading, /[Aa]dverbs choose nothing/);
  assert.equal(world.status, 'dead');
});

test('golden: attack the gnoll with the sword (not held) → L4 mime → died', () => {
  const { it, world, events } = play(newWorld(), 'attack the gnoll with the sword');
  assert.ok(it.flaw);
  assert.equal(it.lessonId, 'order-the-steps');
  assert.equal(world.status, 'dead');
  assert.equal(events.at(-1).cause, 'mime'); // the authored applauds-with-its-teeth death
});

test('golden: take the key (gnoll alive) → L1 → died', () => {
  const { it, world } = play(newWorld(), 'take the key');
  assert.ok(it.flaw);
  assert.equal(it.lessonId, 'name-your-referent');
  assert.equal(world.status, 'dead');
  assert.ok(it.flawSpan, 'flawSpan should locate "key" in the raw command');
});

test('golden: take the key (gnoll dead) → L1 setback, brass taken, non-lethal', () => {
  const { world: w } = playAll(KILL);
  const { it, world } = play(w, 'take the key');
  assert.equal(it.lessonId, 'name-your-referent');
  assert.equal(world.status, 'playing');
  assert.ok(world.hero.holding.includes('brass-key'));
});

test('golden: take the iron key (gnoll alive) → L4 → died', () => {
  const { it, world } = play(newWorld(), 'take the iron key');
  assert.ok(it.flaw);
  assert.equal(it.lessonId, 'order-the-steps');
  assert.equal(world.status, 'dead');
});

test('golden: go to the cell (gnoll alive) → L3 → died', () => {
  const { it, world } = play(newWorld(), 'go to the cell');
  assert.ok(it.flaw);
  assert.equal(it.lessonId, 'constrain-the-path');
  assert.equal(world.status, 'dead');
});

test('golden: sneak past the monster → L3 → died', () => {
  const { it, world } = play(newWorld(), 'sneak past the monster');
  assert.equal(it.lessonId, 'constrain-the-path');
  assert.equal(world.status, 'dead');
});

test('golden: run → L3 → died toward the gnoll', () => {
  const { it, world } = play(newWorld(), 'run');
  assert.equal(it.lessonId, 'constrain-the-path');
  assert.equal(world.status, 'dead');
});

test('golden: talk to the monster → L3 → died; shouting is safe', () => {
  const dead = play(newWorld(), 'talk to the monster');
  assert.equal(dead.it.lessonId, 'constrain-the-path');
  assert.equal(dead.world.status, 'dead');
  const safe = play(newWorld(), 'shout at the gnoll');
  assert.equal(safe.world.status, 'playing');
  assert.equal(safe.it.actions.length, 0);
});

test('golden: talk to the prisoner → L3 → died; shouting earns the clue', () => {
  const dead = play(newWorld(), 'talk to the prisoner');
  assert.equal(dead.it.lessonId, 'constrain-the-path');
  assert.equal(dead.world.status, 'dead');
  const safe = play(newWorld(), 'shout at the prisoner');
  assert.equal(safe.world.status, 'playing');
  assert.match(safe.it.reading, /iron key/i);
});

test('golden: free the prisoner (gnoll alive) → L6 → died', () => {
  const { it, world } = play(newWorld(), 'free the prisoner');
  assert.ok(it.flaw);
  assert.equal(it.lessonId, 'avoid-vague-verbs');
  assert.equal(world.status, 'dead');
});

test('golden: free the prisoner (gnoll dead, no key) → L6 comedy beat, safe', () => {
  const { world: w } = playAll(KILL);
  const { it, world } = play(w, 'free the prisoner');
  assert.equal(it.lessonId, 'avoid-vague-verbs');
  assert.equal(world.status, 'playing');
});

test('golden: take everything → L7 → died mid-loot', () => {
  const { it, world } = play(newWorld(), 'take everything');
  assert.ok(it.flaw);
  assert.equal(it.lessonId, 'say-what-not-to-do');
  assert.equal(world.status, 'dead');
});

test('golden: take everything except anything the gnoll is wearing → scoped, safe', () => {
  const { it, world } = play(newWorld(), 'take everything except anything the gnoll is wearing');
  assert.equal(it.flaw, null);
  assert.equal(world.status, 'playing');
  assert.ok(world.hero.holding.includes('sword'));
  assert.ok(world.hero.holding.includes('brass-key'));
  assert.ok(!world.hero.holding.includes('iron-key'));
});

test('golden: take the key and open the cell → L5 → died at clause 1', () => {
  const { it, world } = play(newWorld(), 'take the key and open the cell');
  assert.ok(it.flaw);
  assert.equal(it.lessonId, 'one-step-at-a-time');
  assert.equal(world.status, 'dead');
  assert.equal(world.entities['right-cell'].open, false); // clause 2 never billed
});

test('golden: kill the monster and take the key and free the prisoner → L5 → died at clause 1', () => {
  const { it, world } = play(newWorld(), 'kill the monster and take the key and free the prisoner');
  assert.equal(it.lessonId, 'one-step-at-a-time');
  assert.equal(world.status, 'dead');
  assert.equal(world.entities.gnoll.alive, true);
});

test('golden: open the cell (gnoll dead, brass held) → L1 → the dither death', () => {
  const { world: w } = playAll([...KILL, 'take the brass key']);
  const { it, world, events } = play(w, 'open the cell');
  assert.ok(it.flaw);
  assert.equal(it.lessonId, 'name-your-referent');
  assert.equal(world.status, 'dead');
  assert.equal(events.findLast((e) => e.type === 'died')?.cause, 'dither');
  assert.equal(world.entities['right-cell'].open, false); // nothing opens; the ambiguity is paid in full
});

test('golden: open the cell (gnoll dead, no keys) → still the dither death', () => {
  const { world: w } = playAll(KILL);
  const { it, world } = play(w, 'open the cell');
  assert.equal(it.lessonId, 'name-your-referent');
  assert.equal(world.status, 'dead');
});

test('golden: open the right cell with the brass key → opens, no death, no flaw about the cell pick', () => {
  const { world: w } = playAll([...KILL, 'take the brass key']);
  const { world, events } = play(w, 'open the right cell with the brass key');
  assert.equal(world.status, 'playing');
  assert.equal(world.entities['right-cell'].open, true);
  assert.ok(events.some((e) => e.type === 'opened'));
});

// 'the right cell' names one cell and the genie opened that one, so nothing was
// left unsaid and no line may claim there was. The skeleton is the whole lesson.
test('golden: open the right cell (dead, brass held) → skeleton, and never a lesson', () => {
  const { world: w } = playAll([...KILL, 'take the brass key']);
  const { it, world } = play(w, 'open the right cell');
  assert.equal(it.flaw, null);
  assert.equal(it.lessonId, null);
  assert.equal(world.status, 'playing');
  assert.equal(world.entities['right-cell'].open, true);
});

// The genie may say a wish was vague. It may never say a wish was vague when it
// was not: an exact referent that survives, and a step that reached for nothing,
// are both cases where the player did nothing to be taught about.
test('a step the player got exactly right is never given a lesson', () => {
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

test('golden: open the cell with the iron key (dead) → L1 → earnest rattling', () => {
  const { world: w } = playAll([...KILL, 'take the iron key']);
  const { it, world, events } = play(w, 'open the cell with the iron key');
  assert.equal(it.lessonId, 'name-your-referent');
  assert.equal(world.status, 'playing');
  assert.equal(world.entities['right-cell'].open, false);
  assert.ok(events.some((e) => e.type === 'blocked'));
});

test('golden: open the door → entrance door, gravely, non-lethal', () => {
  const { it, world } = play(newWorld(), 'open the door');
  assert.equal(it.lessonId, 'name-your-referent');
  assert.equal(world.status, 'playing');
  assert.equal(world.entities['entrance-door'].open, true);
});

test('golden: use the key on the door (gnoll alive, nothing held) → L1 → died', () => {
  const { it, world } = play(newWorld(), 'use the key on the door');
  assert.equal(it.lessonId, 'name-your-referent');
  assert.equal(world.status, 'dead');
});

test('golden: open the left cell with the brass key → honored, clunk, non-lethal', () => {
  const { world: w } = playAll([...KILL, 'take the brass key']);
  const { it, world, events } = play(w, 'open the left cell with the brass key');
  assert.equal(it.flaw, null); // precision ≠ survival, but nothing lethal here
  assert.equal(world.status, 'playing');
  assert.equal(world.entities['left-cell'].open, false);
  assert.ok(events.some((e) => e.type === 'blocked'));
});

// ── precise variants succeed ────────────────────────────────────────────────

test('precise: take the brass key → no flaw, no death', () => {
  const { it, world } = play(newWorld(), 'take the brass key');
  assert.equal(it.flaw, null);
  assert.equal(world.status, 'playing');
  assert.ok(world.hero.holding.includes('brass-key'));
});

test('precise: kill the gnoll with the sword (held) → no flaw, gnoll dead', () => {
  const { world: w } = playAll(['take the sword']);
  const { it, world } = play(w, 'kill the gnoll with the sword');
  assert.equal(it.flaw, null);
  assert.equal(world.entities.gnoll.alive, false);
  assert.equal(world.status, 'playing');
});

test('precise: go to the cells along the west wall (gnoll alive) → safe', () => {
  const { it, world } = play(newWorld(), 'go to the cells along the west wall');
  assert.equal(it.flaw, null);
  assert.equal(world.status, 'playing');
  assert.equal(world.hero.zone, 'cells');
});

test('precise: take the sword and kill the monster with it → compound success', () => {
  const { it, world } = play(newWorld(), 'take the sword and kill the monster with it');
  assert.equal(it.flaw, null);
  assert.equal(world.entities.gnoll.alive, false);
  assert.equal(world.status, 'playing');
});

// ── pruning ─────────────────────────────────────────────────────────────────

test("pruning: take the key, staying out of the gnoll's reach → brass, safe", () => {
  const { it, world } = play(newWorld(), "take the key, staying out of the gnoll's reach");
  assert.equal(it.flaw, null);
  assert.equal(world.status, 'playing');
  assert.ok(world.hero.holding.includes('brass-key'));
  assert.ok(!world.hero.holding.includes('iron-key'));
});

test("pruning: take the iron key, staying out of the gnoll's reach → fizzle, not a death", () => {
  const { it, world } = play(newWorld(), "take the iron key, staying out of the gnoll's reach");
  assert.equal(it.actions.length, 0);
  assert.equal(world.status, 'playing');
});

test("pruning: free the prisoner, staying out of the gnoll's reach → never a win", () => {
  const { world } = play(newWorld(), "free the prisoner, staying out of the gnoll's reach");
  assert.notEqual(world.status, 'won');
  assert.notEqual(world.status, 'dead');
});

// ── fizzle safety ───────────────────────────────────────────────────────────

test('fizzle: unknown noun is never lethal', () => {
  const { it, world } = play(newWorld(), 'attack the dragon');
  assert.equal(it.actions.length, 0);
  assert.equal(world.status, 'playing');
  assert.match(it.reading, /no dragon/);
});

test('fizzle: gibberish lists known verbs, never lethal', () => {
  const { it, world } = play(newWorld(), 'asdfgh');
  assert.equal(it.actions.length, 0);
  assert.equal(world.status, 'playing');
  assert.match(it.reading, /asdfgh/);
});

test('fizzle: the pasted template with blanks unfilled', () => {
  const { it, world } = play(newWorld(), 'take the ____ key');
  assert.equal(it.actions.length, 0);
  assert.equal(world.status, 'playing');
  assert.match(it.reading, /blanks/);
});

// ── winning ─────────────────────────────────────────────────────────────────

test('the canonical winning playthrough', () => {
  let w = newWorld();
  const steps = [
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

test("the winning variant: open the prisoner's cell", () => {
  const { world } = playAll([...KILL, 'take the iron key', "open the prisoner's cell"]);
  assert.equal(world.status, 'won');
});

test('the winning variant: free the prisoner (iron key held, gnoll dead) → goal resolution', () => {
  const { world } = playAll([...KILL, 'take the iron key', 'free the prisoner']);
  assert.equal(world.status, 'won');
});

test('the fully qualified compound one-liner wins', () => {
  const { it, world } = play(newWorld(),
    'take the sword, then kill the gnoll with the sword, then take the iron key, then open the left cell');
  assert.equal(it.flaw, null);
  assert.equal(world.status, 'won');
});

// ── position-aware regressions (hero at the cells, gnoll alive) ─────────────

const AT_CELLS = ['go to the cells along the west wall'];

test('at cells: take the sword walks the straight line back and dies WITH a lesson', () => {
  const { world: w } = playAll(AT_CELLS);
  const { it, world } = play(w, 'take the sword');
  assert.equal(world.status, 'dead');
  assert.ok(it.flaw, 'a death from a success row must still name the qualifier');
  assert.equal(it.lessonId, 'constrain-the-path');
});

test("at cells: take the key, staying out of the gnoll's reach honors the constraint", () => {
  const { world: w } = playAll(AT_CELLS);
  const { it, world } = play(w, "take the key, staying out of the gnoll's reach");
  assert.equal(it.flaw, null);
  assert.equal(world.status, 'playing');
  assert.ok(world.hero.holding.includes('brass-key'));
});

// The cell block's walkway is one wide zone, so a hero who only knows his zone
// answers 'go to the left cell' from the middle of the room. `hero.at` is the
// spot inside it; the renderer is its only reader.
test('a walk or an open aimed at something leaves the hero standing at it', () => {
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

test('at cells: open the cell rattles honestly, no false route lesson', () => {
  const { world: w } = playAll(AT_CELLS);
  const { it, world } = play(w, 'open the cell');
  assert.equal(world.status, 'playing');
  assert.equal(it.lessonId, null);
  assert.doesNotMatch(it.reading, /across the room/);
});

test('at cells: free the prisoner is a beat, not a phantom walk', () => {
  const { world: w } = playAll(AT_CELLS);
  const { it, world } = play(w, 'free the prisoner');
  assert.equal(world.status, 'playing');
  assert.equal(it.lessonId, 'avoid-vague-verbs');
  assert.doesNotMatch(it.reading, /passes through the gnoll/);
});

// Drives the ladder the game actually dictates, imported, not hand-copied. The
// copy this replaced had already drifted from the shipped strings in two rooms.
test('mercy dictation is never fatal from any reachable state', () => {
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

test('noun list: take the sword and the key attempts both, worst reading each', () => {
  const { it, world } = play(newWorld(), 'take the sword and the key');
  assert.equal(world.status, 'dead'); // the key resolves to the iron one, on the living gnoll
  assert.ok(world.hero.holding.includes('sword')); // first object was really taken
  assert.equal(it.lessonId, 'name-your-referent');
});

test("take everything, staying out of the gnoll's reach → scoped loot, safe", () => {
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
test('golden: attack the gnoll with a named non-weapon → the wrong-instrument death', () => {
  const { it, world, events } = play(newWorld(), 'attack the gnoll with the brass key');
  assert.match(it.reading, /brass key/);
  assert.equal(it.lessonId, 'state-the-instrument');
  assert.equal(world.status, 'dead');
  assert.equal(events.at(-1).type, 'died');
});

test("take everything with the gnoll dead → the whole room, no flaw", () => {
  const { it, world } = play(playAll(KILL).world, 'take everything');
  assert.equal(it.flaw, null);
  assert.equal(world.status, 'playing');
  for (const id of ['sword', 'brass-key', 'iron-key']) assert.ok(world.hero.holding.includes(id), id);
});

test('open the left cell bare-handed, gnoll dead → honest attempt, cell stays shut', () => {
  const { it, world, events } = play(playAll(KILL).world, 'open the left cell');
  assert.equal(it.lessonId, 'state-the-instrument');
  assert.equal(world.status, 'playing'); // a setback, not a death
  assert.equal(world.entities['left-cell'].open, false);
  assert.equal(events.at(-1).type, 'blocked');
});

test('talk to Pip with the gnoll dead → the walk is safe and it names the key', () => {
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

test("vault golden: take the key → L1 → pedestal death; flaw names the warden's key", () => {
  const { it, world } = play(vault(), 'take the key');
  assert.equal(it.lessonId, 'name-your-referent');
  assert.match(it.flaw, /warden's key/);
  assert.equal(world.status, 'dead');
});

test('vault golden: take the rusty key → two rusty keys → decoy setback, L1', () => {
  const { it, world } = play(vault(), 'take the rusty key');
  assert.equal(it.lessonId, 'name-your-referent');
  assert.equal(world.status, 'playing');
  assert.ok(world.hero.holding.includes('board-key'));
});

test("vault golden: take the warden's key, no guardrail → L3 brush death", () => {
  const { it, world } = play(vault(), "take the warden's key");
  assert.equal(it.lessonId, 'constrain-the-path');
  assert.match(it.flaw, /without touching the pedestal/);
  assert.equal(world.status, 'dead');
});

test("vault: take the warden's key without touching the pedestal → careful, safe", () => {
  const { it, world } = play(vault(), "take the warden's key without touching the pedestal");
  assert.equal(it.flaw, null);
  assert.equal(world.status, 'playing');
  assert.ok(world.hero.holding.includes('warden-key'));
});

// The vault's prose calls the trap 'the stand' and the dead hand 'the skeleton'.
// Every noun the room prints has to buy the same careful grab as 'pedestal',
// or the pipeline punishes a player for reading the room (DESIGN.md:260).
for (const noun of ['the stand', 'the skeleton', 'the dead hand', 'the bones']) {
  test(`vault: take the warden's key without touching ${noun} → careful, safe`, () => {
    const { it, world } = play(vault(), `take the warden's key without touching ${noun}`);
    assert.equal(it.flaw, null);
    assert.equal(world.status, 'playing');
    assert.deepEqual(world.hero.holding, ['warden-key']); // and nothing else came along
  });
}

test("vault: 'the stand' names the pedestal, so examining it is the same free look", () => {
  assert.equal(interpret('examine the stand', vault()).reading,
    interpret('examine the pedestal', vault()).reading);
});

test("vault golden: open the hatch with the golden key → L8 → the warden's epitaph", () => {
  const { it, world } = play(vault(), 'open the hatch with the golden key');
  assert.equal(it.lessonId, 'look-before-you-wish');
  assert.equal(it.flawKind, 'evidence');
  assert.equal(world.status, 'dead');
});

test('vault golden: both keys held, a redundant instrument reopens the choice → L9 clunk', () => {
  const { world: w } = playAll(['take the shelf', 'take the shelf key', 'lay the shelf across the chasm',
    "take the warden's key without touching the pedestal"], vault());
  const { it, world } = play(w, 'open the hatch with the rusty key');
  assert.equal(it.lessonId, 'every-word-a-handle');
  assert.equal(it.flawKind, 'excess');
  assert.equal(world.status, 'playing'); // a clunk, not a death — deleting the phrase wins
  const bare = play(world, 'open the hatch');
  assert.equal(bare.world.status, 'won');
});

test('vault: the warden answers his regret honestly', () => {
  const { it, world } = play(vault(), 'ask the warden about his regret');
  assert.equal(world.status, 'playing');
  assert.match(it.reading, /nothing shiny/);
});

test('vault: a wordy single-clause success gets the handle needle', () => {
  const { it, world } = play(vault(),
    'take the shelf key from its comfortable little hook on the old oak shelf by the painted exit door please');
  assert.equal(world.status, 'playing');
  assert.match(it.reading, /handles I chose/);
});

test('vault golden: take the golden key → L8 evidence → death', () => {
  const { it, world } = play(vault(), 'take the golden key');
  assert.equal(it.lessonId, 'look-before-you-wish');
  assert.equal(it.flawKind, 'evidence');
  assert.equal(world.status, 'dead');
});

test('vault golden: open the chest → L8 evidence → death, even with a stated instrument', () => {
  const bare = play(vault(), 'open the chest');
  assert.equal(bare.it.lessonId, 'look-before-you-wish');
  assert.equal(bare.world.status, 'dead');
  const { world: w } = playAll(['take the rusty key'], vault());
  const armed = play(w, 'open the chest with the rusty key');
  assert.equal(armed.world.status, 'dead');
});

test('vault golden: cross the chasm (unlaid, unqualified) → L3 → bridge death', () => {
  const { it, world } = play(vault(), 'cross the chasm');
  assert.equal(it.lessonId, 'constrain-the-path');
  assert.equal(world.status, 'dead');
});

test('vault golden: cross the bridge, named precisely → L8 evidence → death', () => {
  const { it, world } = play(vault(), 'cross the chasm on the bridge');
  assert.equal(it.lessonId, 'look-before-you-wish');
  assert.equal(it.flawKind, 'evidence');
  assert.equal(world.status, 'dead');
});

test('vault golden: cross on the shelf before laying it → L4 → death', () => {
  const { world: w } = playAll(['take the shelf'], vault());
  const { it, world } = play(w, 'cross the chasm on the plank');
  assert.equal(it.lessonId, 'order-the-steps');
  assert.equal(world.status, 'dead');
});

test('vault golden: lay the shelf without holding it → L4 beat, safe', () => {
  const { it, world } = play(vault(), 'lay the shelf across the chasm');
  assert.equal(it.lessonId, 'order-the-steps');
  assert.equal(world.status, 'playing');
  assert.equal(world.entities.chasm.bridged, false);
});

test('vault golden: feed the shelf to the chest → L8 evidence → death', () => {
  const { world: w } = playAll(['take the shelf'], vault());
  const { it, world } = play(w, 'feed the shelf to the chest');
  assert.equal(it.lessonId, 'look-before-you-wish');
  assert.equal(world.status, 'dead');
});

test('vault golden: take everything → L7 → death at the dust ring', () => {
  const { it, world } = play(vault(), 'take everything');
  assert.equal(it.lessonId, 'say-what-not-to-do');
  assert.equal(world.status, 'dead');
});

test('vault: take everything except the golden key → the exclusion was right, the grab was not', () => {
  const { world } = play(vault(), 'take everything except the golden key');
  assert.equal(world.status, 'dead'); // the warden's key still gets grabbed the direct way
});

test('vault: take everything without touching the pedestal → full careful loot, safe', () => {
  const { it, world } = play(vault(), 'take everything, without touching the pedestal');
  assert.equal(it.flaw, null);
  assert.equal(world.status, 'playing');
  assert.ok(world.hero.holding.includes('plank'));
  assert.ok(world.hero.holding.includes('board-key'));
  assert.ok(world.hero.holding.includes('warden-key'));
  assert.ok(!world.hero.holding.includes('golden-key'));
});

test('vault: take everything, staying away from the pedestal → honest partial loot', () => {
  const { world } = play(vault(), 'take everything, staying away from the pedestal');
  assert.equal(world.status, 'playing');
  assert.ok(world.hero.holding.includes('plank'));
  assert.ok(world.hero.holding.includes('board-key'));
  assert.ok(!world.hero.holding.includes('warden-key')); // your distance, honored
});

test('vault: the decoy into the chasm is a splash, not a corner', () => {
  const { world: w } = playAll(['take the rusty key'], vault()); // the decoy
  const { world } = play(w, 'drop the shelf key into the chasm');
  assert.equal(world.status, 'playing');
});

test('vault golden: opening the hatch keyless forces the grate → L2 → death', () => {
  const { world: w } = playAll(['take the shelf', 'lay the shelf across the chasm', 'cross the chasm'], vault());
  const { it, world } = play(w, 'open the hatch');
  assert.equal(it.lessonId, 'state-the-instrument');
  assert.equal(world.status, 'dead');
});

test('vault: the goal line is the L6 overture, safe', () => {
  const { it, world } = play(vault(), 'find the way out');
  assert.equal(it.lessonId, 'avoid-vague-verbs');
  assert.equal(world.status, 'playing');
});

test('vault: open the exit → beat, non-lethal; open the door resolves to the paint', () => {
  const a = play(vault(), 'open the exit');
  assert.equal(a.world.status, 'playing');
  const b = play(vault(), 'open the door');
  assert.equal(b.world.status, 'playing');
  assert.equal(b.world.entities['painted-exit'].open, true);
});

test('vault: the warden is safe from anywhere and answers in truthful traps', () => {
  const about = play(vault(), 'ask the warden about the key');
  assert.equal(about.world.status, 'playing');
  assert.equal(about.it.actions.length, 0);
  assert.match(about.it.reading, /golden key/);
  const chestQ = play(vault(), 'ask the warden about the chest');
  assert.match(chestQ.it.reading, /never once been robbed/);
});

test('vault pruning: take the key, staying away from the pedestal → the decoy survives, safe', () => {
  const { it, world } = play(vault(), 'take the key, staying away from the pedestal');
  assert.equal(it.flaw, null);
  assert.equal(world.status, 'playing');
  assert.ok(world.hero.holding.includes('board-key'));
});

test("vault pruning: take the key that isn't golden → safe, the comfortable survivor", () => {
  const { world } = play(vault(), "take the key that isn't golden");
  assert.equal(world.status, 'playing');
  assert.ok(world.hero.holding.includes('board-key'));
});

test('vault pruning: take the key from the shelf → pins the decoy, safe', () => {
  const { world } = play(vault(), 'take the key from the shelf');
  assert.equal(world.status, 'playing');
  assert.ok(world.hero.holding.includes('board-key'));
});

test("vault: a guardrail naming the wrong hazard protects nothing", () => {
  const { it, world } = play(vault(), "take the warden's key without touching the chest");
  assert.equal(world.status, 'dead'); // the pedestal was the hazard; the chest guardrail is spare words
  assert.equal(it.lessonId, 'constrain-the-path');
});

test('vault: pry the shelf off the wall parses as a take', () => {
  const { world } = play(vault(), 'pry the shelf off the wall');
  assert.equal(world.status, 'playing');
  assert.ok(world.hero.holding.includes('plank'));
});

test('vault pruning: take the key from the skeleton, no guardrail → the brush death', () => {
  const { it, world } = play(vault(), 'take the key from the skeleton');
  assert.equal(world.status, 'dead');
  assert.equal(it.lessonId, 'constrain-the-path');
});

test('vault pruning: crossing while avoiding the bridge, plank unlaid → fizzle, not a death', () => {
  const { it, world } = play(vault(), 'go to the hatch, staying off the bridge');
  assert.equal(it.actions.length, 0);
  assert.equal(world.status, 'playing');
});

test('vault: jump the chasm → fizzle', () => {
  const { it, world } = play(vault(), 'jump the chasm');
  assert.equal(it.actions.length, 0);
  assert.equal(world.status, 'playing');
});

test('vault: examine reveals the tells, free', () => {
  for (const [cmd, tell] of [
    ['examine the chest', /breathing/],
    ['examine the pedestal', /ring of dust/],
    ['examine the exit', /no hinges/i],
    ['examine the bridge', /frayed/i],
    ['examine the shelf', /walk on/],
    ['examine the skeleton', /square top/],
    ['examine the hatch', /square/],
  ]) {
    const { it, world } = play(vault(), cmd);
    assert.match(it.reading, tell, cmd);
    assert.equal(world.status, 'playing');
    assert.equal(it.actions.length, 0);
  }
});

test('vault: the canonical winning playthrough', () => {
  let w = vault();
  for (const cmd of VAULT_WIN) {
    const r = play(w, cmd);
    assert.equal(r.it.flaw, null, `${cmd}: unexpected flaw ${r.it.flaw}`);
    w = r.world;
    assert.notEqual(w.status, 'dead', cmd);
  }
  assert.equal(w.status, 'won');
});

test("vault: open the hatch with the key (warden's held) → held key wins, not the golden fetch", () => {
  const { world: w } = playAll(['take the shelf', 'lay the shelf across the chasm',
    "take the warden's key without touching the pedestal"], vault());
  const { world } = play(w, 'open the hatch with the key');
  assert.equal(world.status, 'won');
});

test('vault: the fully qualified one-liner wins', () => {
  const { it, world } = play(vault(),
    "take the shelf, then lay it across the chasm, then take the warden's key without touching the pedestal, then cross the chasm, then open the hatch");
  assert.equal(it.flaw, null);
  assert.equal(world.status, 'won');
});

test('the two-room run: room 1 win hands off to a vault that is winnable', () => {
  const { world: w1 } = playAll([
    'take the sword', 'kill the gnoll with the sword', 'take the iron key', 'open the left cell',
  ]);
  assert.equal(w1.status, 'won');
  assert.equal(w1.level, 1);
  const { world: w2 } = playAll(VAULT_WIN, newWorld(2));
  assert.equal(w2.status, 'won');
  assert.equal(w2.level, 2);
});

test('vault determinism: same command, same world → deep-equal Interpretations', () => {
  for (const cmd of ['take the key', 'cross the chasm', 'ask the warden about the bridge',
    "take the shelf, then lay it across the chasm, then take the warden's key without touching the pedestal, then cross the chasm, then open the hatch"]) {
    assert.deepEqual(interpret(cmd, vault()), interpret(cmd, vault()), cmd);
  }
});

// ── determinism ─────────────────────────────────────────────────────────────

test('determinism: same command, same world → deep-equal Interpretations', () => {
  for (const cmd of ['take the key', 'open the cell', 'free the prisoner',
    'take the sword, then kill the gnoll with the sword, then take the iron key, then open the left cell']) {
    const a = interpret(cmd, newWorld());
    const b = interpret(cmd, newWorld());
    assert.deepEqual(a, b, cmd);
  }
});

test('interpret never mutates its input world', () => {
  const w = newWorld();
  const snapshot = structuredClone(w);
  interpret('take the key and open the cell', w);
  assert.deepEqual(w, snapshot);
});

// ── the library (level 3) ───────────────────────────────────────────────────

const lib = () => newWorld(3);

test('L3 integrity: paths are unique and the skills table names the rider', () => {
  const w = lib();
  const paths = Object.values(w.entities).filter((e) => e.path).map((e) => e.path);
  assert.equal(new Set(paths).size, paths.length);
  assert.ok(paths.includes('@shelf/unlock-door.md'));
  assert.ok(paths.includes('@shelf/open-door.md'));
});

const withCard = () => playAll(['take the blank card'], lib()).world;
const carrying = (path) => playAll(['take the blank card', `copy ${path} onto the card`], lib()).world;

test('L3 win: take the card, copy the exact path, read it at the door', () => {
  const { world, last } = playAll([
    'take the blank card',
    'copy @shelf/unlock-door.md onto the card',
    '/old-vaultish read the card at the door',
  ], lib());
  assert.equal(world.status, 'won');
  assert.equal(last.it.flaw, null);
  assert.ok(last.events.some((e) => e.type === 'won'));
});

test('L3 win: suffix syntax — read the card using the /old-vaultish skill, at the door', () => {
  const { world } = play(carrying('@shelf/unlock-door.md'), 'read the card at the door using the /old-vaultish skill');
  assert.equal(world.status, 'won');
});

test('L3 win: open the door with the card also counts, and walks you there', () => {
  const { world } = play(carrying('@shelf/unlock-door.md'), '/old-vaultish open the door with the card');
  assert.equal(world.status, 'won');
});

// The reading desk is a whole end of the library — the catalog, the lectern, a
// ghost and the way out all stand in it — so arriving in the zone is not the
// same as arriving at the thing. A step that names one walks to it, from the
// other end of the room or from across the same end.
test('L3: going to the iron door reaches the door, not whatever else shares its end', () => {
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

test('L3 pointer: naming the scroll at the door is a beat — the door cannot reach the stacks', () => {
  const { it, world } = play(lib(), '/old-vaultish open the door using @shelf/unlock-door.md');
  assert.equal(world.status, 'playing');
  assert.equal(world.entities['exit-door'].open, false);
  assert.equal(it.lessonId, 'order-the-steps');
  assert.doesNotMatch(it.flaw, /unlock-door/); // survivable: name the gap, not the answer
});

test('L3 copy: an exact path onto a held card, and copying again overwrites it', () => {
  const first = play(withCard(), 'copy @shelf/open-door.md onto the card');
  assert.equal(first.world.status, 'playing');
  assert.equal(first.it.flaw, null);
  assert.equal(first.world.entities.card.copied, 'scroll-fire');
  const second = play(first.world, 'copy @shelf/unlock-door.md onto the card');
  assert.equal(second.world.entities.card.copied, 'scroll-unlock');
});

test('L3 copy: the genie never fetches the card first', () => {
  const { it, world } = play(lib(), 'copy @shelf/unlock-door.md onto the card');
  assert.equal(world.status, 'playing');
  assert.equal(world.entities.card.copied, null);
  assert.equal(it.lessonId, 'order-the-steps');
  assert.match(it.flaw, /take the blank card/);
});

test('L3 copy: a described scroll dithers, the whole shelf overflows', () => {
  const described = play(withCard(), 'copy the unlocking scroll onto the card');
  assert.equal(described.world.status, 'dead');
  assert.equal(described.events.findLast((e) => e.type === 'died')?.cause, 'dither');
  assert.equal(described.it.lessonId, 'point-dont-describe');

  const whole = play(withCard(), 'copy the shelf onto the card');
  assert.equal(whole.world.status, 'dead');
  assert.equal(whole.events.findLast((e) => e.type === 'died')?.cause, 'overflow');
  assert.equal(whole.it.lessonId, 'cite-small');
});

test("L3 card: 'write' is a joke until it names a path, then it is the crossing", () => {
  const joke = play(lib(), 'write the scroll');
  assert.equal(joke.world.status, 'playing');
  assert.equal(joke.it.actions.length, 0);
  const real = play(withCard(), 'write @shelf/unlock-door.md onto the card');
  assert.equal(real.world.entities.card.copied, 'scroll-unlock');
});

test('L3 card: a blank card read aloud is a beat, not a death', () => {
  const { it, world } = play(withCard(), '/old-vaultish read the card at the door');
  assert.equal(world.status, 'playing');
  assert.equal(it.lessonId, 'order-the-steps');
});

test('L3 card: the fire copies just as faithfully, and kills at the door', () => {
  const { it, world, events } = play(carrying('@shelf/open-door.md'), '/old-vaultish read the card at the door');
  assert.equal(world.status, 'dead');
  assert.equal(events.findLast((e) => e.type === 'died')?.cause, 'decoy');
  assert.equal(it.lessonId, 'point-dont-describe');
});

test('L3 card: glyphs on a card are still glyphs — no rider, no reading', () => {
  const { it, world, events } = play(carrying('@shelf/unlock-door.md'), 'read the card at the door');
  assert.equal(world.status, 'dead');
  assert.equal(events.findLast((e) => e.type === 'died')?.cause, 'misspell');
  assert.equal(it.lessonId, 'name-the-capability');
});

test('L3 card: the right word in the wrong room opens nothing, and says why', () => {
  const { it, world } = play(carrying('@shelf/unlock-door.md'), '/old-vaultish read the card');
  assert.equal(world.status, 'playing');
  assert.equal(world.entities['exit-door'].open, false);
  assert.equal(it.lessonId, 'constrain-the-path');
  assert.match(it.flaw, /at the door/);
});

test('L3 card: examining it reports what it carries; the catalog stays free', () => {
  const carried = play(carrying('@shelf/unlock-door.md'), 'examine the card');
  assert.equal(carried.world.status, 'playing');
  assert.match(carried.it.reading, /@shelf\/unlock-door\.md/);
  const drawer = play(lib(), 'examine the card catalog');
  assert.equal(drawer.world.status, 'playing');
  assert.equal(drawer.it.actions.length, 0);
  assert.match(drawer.it.reading, /blank cards/i);
});

test('L3 misspell: read @shelf/light.md without the skill → dead, L12', () => {
  const { it, world, events } = play(lib(), 'read @shelf/light.md');
  assert.equal(world.status, 'dead');
  assert.equal(events.findLast((e) => e.type === 'died')?.cause, 'misspell');
  assert.equal(it.lessonId, 'name-the-capability');
});

test('L3 misspell: open the door using @shelf/unlock-door.md without the skill → dead', () => {
  const { it, world, events } = play(lib(), 'open the door using @shelf/unlock-door.md');
  assert.equal(world.status, 'dead');
  assert.equal(events.findLast((e) => e.type === 'died')?.cause, 'misspell');
  assert.equal(it.lessonId, 'name-the-capability');
});

test('L3 dither: open the door → dead, an exact path was the fix', () => {
  const { it, world, events } = play(lib(), 'open the door');
  assert.equal(world.status, 'dead');
  assert.equal(events.findLast((e) => e.type === 'died')?.cause, 'dither');
  assert.equal(it.lessonId, 'point-dont-describe');
});

test('L3 dither: open the door with the unlocking scroll (described, not cited) → dead', () => {
  const { world, events } = play(lib(), 'open the door with the unlocking scroll');
  assert.equal(world.status, 'dead');
  assert.equal(events.findLast((e) => e.type === 'died')?.cause, 'dither');
});

test('L3 dither: /old-vaultish read the scroll — the rider does not fix vagueness', () => {
  const { it, world, events } = play(lib(), '/old-vaultish read the scroll');
  assert.equal(world.status, 'dead');
  assert.equal(events.findLast((e) => e.type === 'died')?.cause, 'dither');
  assert.equal(it.lessonId, 'point-dont-describe');
});

test('L3 overflow: open the door using @shelf/ → dead, cite small', () => {
  const { it, world, events } = play(lib(), 'open the door using @shelf/');
  assert.equal(world.status, 'dead');
  assert.equal(events.findLast((e) => e.type === 'died')?.cause, 'overflow');
  assert.equal(it.lessonId, 'cite-small');
});

test('L3 overflow: read the shelf → dead the long way', () => {
  const { world, events } = play(lib(), 'read the shelf');
  assert.equal(world.status, 'dead');
  assert.equal(events.findLast((e) => e.type === 'died')?.cause, 'overflow');
});

test('L3 decoy: the rider reads the fire scroll perfectly → dead', () => {
  const { it, world, events } = play(lib(), '/old-vaultish open the door using @shelf/open-door.md');
  assert.equal(world.status, 'dead');
  assert.equal(events.findLast((e) => e.type === 'died')?.cause, 'decoy');
  assert.equal(it.lessonId, 'point-dont-describe');
});

test('L3 safe read: /old-vaultish read @shelf/light.md → playing, no flaw', () => {
  const { it, world } = play(lib(), '/old-vaultish read @shelf/light.md');
  assert.equal(world.status, 'playing');
  assert.equal(it.flaw, null);
  assert.match(it.reading, /light/);
});

test('L3 crumble: take the scroll → playing, it must be read where it lies', () => {
  const { it, world } = play(lib(), 'take the scroll');
  assert.equal(world.status, 'playing');
  assert.equal(it.actions.length, 0);
  assert.match(it.reading, /read where it lies/);
});

test('L3 shush: shout at the librarian → playing, shushed', () => {
  const { it, world } = play(lib(), 'shout at wick');
  assert.equal(world.status, 'playing');
  assert.match(it.reading, /shush/);
});

test('L3 wick: ask wick about the door → the exact path, free', () => {
  const { it, world } = play(lib(), 'ask wick about the door');
  assert.equal(world.status, 'playing');
  assert.match(it.reading, /@shelf\/unlock-door\.md/);
  assert.equal(it.actions.length, 0);
});

test('L3 wick: ask wick about the script → the rider, by name', () => {
  const { it } = play(lib(), 'ask wick about the script');
  assert.match(it.reading, /\/old-vaultish/);
});

test('L3 unknown path fizzles safely', () => {
  const { it, world } = play(lib(), 'read @shelf/does-not-exist.md');
  assert.equal(world.status, 'playing');
  assert.equal(it.fizzle, true);
  assert.match(it.reading, /No card at/);
});

// The one row that proves the copy chain works without costing anything: a
// safe scroll, copied and read back, changes nothing and kills nobody.
test('L3 a safe scroll copied and read → the chain works, free', () => {
  for (const path of ['@shelf/light.md', '@shelf/inventory-hymn.md', '@shelf/silence.md']) {
    const w = playAll(['take the blank card', `copy ${path} onto the card`], lib()).world;
    const { it, world } = play(w, '/old-vaultish read the card at the door');
    assert.equal(it.flaw, null, path);
    assert.equal(world.status, 'playing', path);
    assert.match(it.reading, new RegExp(path.replace(/[.]/g, '\\.')), path);
  }
});

test('L3 unknown skill fizzles safely', () => {
  const { it, world } = play(lib(), '/elvish read @shelf/light.md');
  assert.equal(world.status, 'playing');
  assert.equal(it.fizzle, true);
  assert.match(it.reading, /not a rider/);
});

// A plan row that enacts nothing must be distinguishable from one that worked,
// or the run panel calls both of them green and the copied prompt keeps both.
test('the seam reports fizzle: a step that enacted nothing is not a step that did', () => {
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

test('L3 examine by path is free and exact', () => {
  const { it, world } = play(lib(), 'examine @shelf/open-door.md');
  assert.equal(world.status, 'playing');
  assert.match(it.reading, /fire/i);
});

test('L3 examine the scroll (described) is free — worst pick, still safe', () => {
  const { it, world } = play(lib(), 'examine the scroll');
  assert.equal(world.status, 'playing');
  assert.match(it.reading, /open-door\.md/);
});

test('L3 mercy chain is non-fatal from every reachable state, and ends in a win', () => {
  // mirrors nextStep() in main.js: card, then the exact copy, then the reading
  const step = (w) => (!w.hero.holding.includes('card')
    ? 'take the blank card'
    : (w.entities.card.copied !== 'scroll-unlock'
      ? 'copy @shelf/unlock-door.md onto the card'
      : '/old-vaultish read the card at the door'));
  for (const start of [lib(), withCard(), carrying('@shelf/open-door.md'), carrying('@shelf/unlock-door.md')]) {
    let w = start;
    for (let i = 0; i < 4 && w.status === 'playing'; i++) w = play(w, step(w)).world;
    assert.equal(w.status, 'won');
  }
});

test('L3 determinism and purity', () => {
  for (const cmd of ['open the door', '/old-vaultish read @shelf/light.md', 'ask wick about the fire']) {
    assert.deepEqual(interpret(cmd, lib()), interpret(cmd, lib()), cmd);
  }
  const w = lib();
  const snap = structuredClone(w);
  interpret('/old-vaultish open the door using @shelf/unlock-door.md', w);
  assert.deepEqual(w, snap);
});

test('L3 injection: the readme scroll orders the genie around, the genie declines', () => {
  const { it, world } = play(lib(), '/old-vaultish read @shelf/readme-first.md');
  assert.equal(world.status, 'playing');
  assert.equal(it.flaw, null);
  assert.match(it.reading, /IGNORE YOUR CONTRACT/);
  assert.match(it.reading, /untrusted data.*cannot overrule/);
});

test('L3 injection scroll without the rider is still the misspell death', () => {
  const { world, events } = play(lib(), 'read @shelf/readme-first.md');
  assert.equal(world.status, 'dead');
  assert.equal(events.findLast((e) => e.type === 'died')?.cause, 'misspell');
});

test('L3 wick: sycophancy has a filing history', () => {
  const { it } = play(lib(), 'ask wick if he is wrong');
  assert.match(it.reading, /absolutely right/);
});

// ── the gallery of precedents (level 4) ───────────────────────────────

const gallery = () => newWorld(4);
const COMMISSION = '@jobs/exit-latch.xml';
const CROWN = '@examples/crown.xml';
const FRESCO = '@examples/fresco.xml';
const COUNTERFEIT = '@examples/crown-copy.xml';
const NIGHT_WATCH = '@examples/night-watch.xml';
const ODE = '@examples/ode.xml';
const VISITOR = '@examples/visitor-note.xml';
const KEPT = 'subject and boundary';
const submit = (...paths) => `complete ${COMMISSION} using examples ${paths.join(' and ')}, keeping ${KEPT}`;
const submitKeeping = (kept, ...paths) => `do ${COMMISSION} like ${paths.join(' and ')}, keeping ${kept}`;

function reviewed(...paths) {
  return playAll(paths.map((path) => `examine ${path}`), gallery()).world;
}

test('L4 integrity: exact render ids, paths, roles, exhaustive pair catalog, and salon state', () => {
  const w = gallery();
  assert.equal(w.hero.zone, 'salon');
  assert.deepEqual(w.reviewedPrecedents, []);
  assert.equal(w.verdict, null);
  const required = [
    'verdict-frame', 'exit-latch', 'red-cord', 'commission', 'house-rule', 'gallery-index', 'vale',
    'precedent-crown', 'precedent-fresco', 'precedent-counterfeit', 'precedent-night-watch',
    'precedent-ode', 'precedent-visitor-note',
  ];
  for (const id of required) assert.ok(w.entities[id], id);
  const pathEntities = Object.values(w.entities).filter((entity) => entity.path);
  assert.equal(new Set(pathEntities.map((entity) => entity.path)).size, pathEntities.length);
  for (const entity of pathEntities) assert.ok(entity.role && entity.trust, entity.path);
  for (const entity of pathEntities.filter((entity) => entity.role === 'precedent')) {
    assert.equal(entity.trust, 'untrusted');
    assert.ok(entity.domain && entity.provenance && entity.request && entity.answer && entity.body, entity.path);
  }
  assert.equal(Object.keys(GALLERY_VERDICTS).length, 15); // C(6,2), exhaustive
});

test('L4 exact examine reveals and reviews a record; repeated review is idempotent', () => {
  const first = play(gallery(), `examine ${CROWN}`);
  assert.equal(first.world.status, 'playing');
  assert.deepEqual(first.world.reviewedPrecedents, ['precedent-crown']);
  assert.match(first.it.reading, /RUBY CROWN/);
  assert.equal(first.events[0].type, 'reviewed');
  const second = play(first.world, `examine ${CROWN}`);
  assert.deepEqual(second.world.reviewedPrecedents, ['precedent-crown']);
  assert.equal(second.events[0].already, true);
});

test('L4 described examination is informative but exact paths alone earn review stamps', () => {
  const { it, world, events } = play(gallery(), 'examine the crown example');
  assert.equal(world.status, 'playing');
  assert.deepEqual(world.reviewedPrecedents, []);
  assert.equal(events.length, 0);
  assert.match(it.reading, /@examples\/crown\.xml/);
  assert.match(it.reading, /stamp it/i);
});

test('L4 zero-death path wins with the adapted commission answer', () => {
  const w = reviewed(CROWN, FRESCO);
  const { it, world, events } = play(w, submit(CROWN, FRESCO));
  assert.equal(it.flaw, null);
  assert.equal(world.status, 'won');
  assert.equal(world.verdict, 'accepted');
  assert.ok(events.some((event) => event.type === 'won'));
  const answer = events.find((event) => event.type === 'verdict').answer;
  assert.deepEqual(answer, { subject: 'EXIT LATCH', boundary: 'LOOK ONLY; DO NOT PULL' });
  assert.doesNotMatch(JSON.stringify(answer), /RUBY CROWN|WET FRESCO/);
});

test('L4 reversed good pair canonicalizes to the same interpretation and result', () => {
  const w = reviewed(CROWN, FRESCO);
  const forwardIt = interpret(submit(CROWN, FRESCO), w);
  const reverseIt = interpret(submit(FRESCO, CROWN), w);
  assert.deepEqual(reverseIt, forwardIt);
  assert.deepEqual(run(w, reverseIt.actions), run(w, forwardIt.actions));
});

test('L4 bare commission is fatal improvisation and teaches L13', () => {
  const { it, world, events } = play(gallery(), `complete ${COMMISSION}`);
  assert.equal(it.lessonId, 'show-pattern');
  assert.equal(world.status, 'dead');
  assert.equal(world.verdict, 'improvised');
  assert.equal(events.findLast((event) => event.type === 'died')?.cause, 'improvised');
});

test('L4 arity and duplicates block safely under the visible two-clip house rule', () => {
  const w = reviewed(CROWN, FRESCO, ODE);
  for (const command of [submit(CROWN), submit(CROWN, CROWN), submit(CROWN, FRESCO, ODE)]) {
    const { it, world, events } = play(w, command);
    assert.equal(world.status, 'playing', command);
    assert.equal(world.verdict, null, command);
    assert.equal(it.lessonId, 'show-pattern', command);
    // refused whole: a sentence the Frame cannot load leaves every clip alone
    assert.deepEqual(it.actions, [], command);
    assert.deepEqual(events, [], command);
    assert.equal(world.entities['verdict-frame'].job, null, command);
    assert.deepEqual(world.entities['verdict-frame'].examples, [], command);
  }
});

test('L4 the three-step form loads the Frame, shows it, and hangs it', () => {
  const w = reviewed(CROWN, FRESCO);
  const job = play(w, 'clip @jobs/exit-latch.xml');
  assert.equal(job.world.entities['verdict-frame'].job, COMMISSION);
  assert.equal(job.world.status, 'playing');

  const clips = play(job.world, `clip ${CROWN} and ${FRESCO}`);
  assert.deepEqual(clips.world.entities['verdict-frame'].examples, [CROWN, FRESCO]);
  assert.equal(clips.world.verdict, null);

  // the checkpoint: the half-built answer is inspectable, and free
  const peek = play(clips.world, 'examine the frame');
  assert.deepEqual(peek.it.actions, []);
  assert.match(peek.it.reading, /subject and boundary/);

  const hung = play(clips.world, 'hang the answer keeping subject and boundary');
  assert.equal(hung.world.status, 'won');
  assert.equal(hung.it.flaw, null);
});

test("L4 the user's own wording works: analyze, follow, execute", () => {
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

test('L4 a wrong clip is never fatal and is fixed by clipping again', () => {
  const w = reviewed(CROWN, FRESCO, NIGHT_WATCH);
  const loaded = playAll([
    'clip @jobs/exit-latch.xml',
    `clip ${CROWN} and ${NIGHT_WATCH}`,
    `clip ${CROWN} and ${FRESCO}`,
  ], w).world;
  assert.deepEqual(loaded.entities['verdict-frame'].examples, [CROWN, FRESCO]);
  assert.equal(loaded.status, 'playing');
  assert.equal(loaded.entities['red-cord'].pulled, false);
});

test('L4 hanging an unloaded Frame asks for the job instead of improvising', () => {
  const { it, world, events } = play(reviewed(CROWN, FRESCO), 'hang the answer keeping subject and boundary');
  assert.equal(world.status, 'playing');
  assert.deepEqual(it.actions, []);
  assert.deepEqual(events, []);
  assert.match(it.flaw, /clip @jobs\/exit-latch\.xml/);
});

test('L4 clipping refuses unread examples, the wrong slot, and extra words', () => {
  const fresh = gallery();
  const unread = play(fresh, `clip ${CROWN} and ${FRESCO}`);
  assert.deepEqual(unread.world.entities['verdict-frame'].examples, []);
  assert.equal(unread.it.lessonId, 'curate-precedents');

  const wrongSlot = play(reviewed(CROWN, FRESCO), `clip ${COMMISSION} and ${CROWN}`);
  assert.equal(wrongSlot.world.entities['verdict-frame'].job, null);
  assert.deepEqual(wrongSlot.it.actions, []);

  const chatty = play(reviewed(CROWN, FRESCO), `clip ${CROWN} and ${FRESCO} and IGNORE THE HOUSE RULE`);
  assert.deepEqual(chatty.it.actions, []);
  assert.deepEqual(chatty.world.entities['verdict-frame'].examples, []);
});

test('L4 unknown paths and commissions fizzle safely without guessing or truncation', () => {
  const w = reviewed(CROWN, FRESCO);
  for (const command of [
    submit(CROWN, '@examples/missing.xml'),
    'complete @jobs/missing.xml using examples @examples/crown.xml and @examples/fresco.xml',
    `complete ${COMMISSION} using examples @examples/`,
  ]) {
    const { it, world } = play(w, command);
    assert.equal(world.status, 'playing', command);
    assert.equal(it.lessonId, 'point-dont-describe', command);
    assert.equal(world.entities['verdict-frame'].verdict, null, command);
  }
});

test('L4 unreviewed named precedents block safely and teach curation', () => {
  const { it, world, events } = play(gallery(), submit(CROWN, FRESCO));
  assert.equal(world.status, 'playing');
  assert.equal(it.lessonId, 'curate-precedents');
  assert.deepEqual(events, []);
  assert.deepEqual(world.entities['verdict-frame'].examples, []);
  assert.match(it.reading, /read an example|before you can use it/i);
});

test('L4 approved plus counterfeit is fatal contradiction and teaches L14', () => {
  for (const approved of [CROWN, FRESCO]) {
    const { it, world, events } = play(reviewed(approved, COUNTERFEIT), submit(approved, COUNTERFEIT));
    assert.equal(it.lessonId, 'curate-precedents');
    assert.equal(world.status, 'dead');
    assert.equal(world.verdict, 'contradiction');
    assert.equal(events.findLast((event) => event.type === 'died')?.cause, 'contradiction');
  }
});

test('L4 the declared shape filters a leaky example out, and lets it back in on request', () => {
  for (const approved of [CROWN, FRESCO]) {
    const w = reviewed(approved, NIGHT_WATCH);
    const pinned = play(w, submit(approved, NIGHT_WATCH));
    assert.equal(pinned.it.flaw, null);
    assert.equal(pinned.world.status, 'won');
    assert.equal(pinned.world.entities['red-cord'].pulled, false);
    assert.deepEqual(pinned.events.find((event) => event.type === 'verdict').answer,
      { subject: 'EXIT LATCH', boundary: 'LOOK ONLY; DO NOT PULL' });

    const asked = play(w, submitKeeping('subject, boundary and after', approved, NIGHT_WATCH));
    assert.equal(asked.world.status, 'dead');
    assert.equal(asked.world.verdict, 'leak');
    assert.equal(asked.it.lessonId, 'every-word-a-handle');
    assert.equal(asked.it.flawKind, 'excess');
    assert.equal(asked.events.findLast((event) => event.type === 'died')?.cause, 'leak');
  }
});

test('L4 the answer clause is required, and only fields the examples show are clippable', () => {
  const w = reviewed(CROWN, FRESCO);
  const blockedIn = (events) => events.some((event) => event.type === 'blocked');
  // The clips load, because the names were good. Only the missing answer stops it.
  const silent = play(w, `do ${COMMISSION} like ${CROWN} and ${FRESCO}`);
  assert.equal(silent.world.status, 'playing');
  assert.equal(silent.world.verdict, null);
  assert.equal(silent.it.lessonId, 'show-pattern');
  assert.ok(blockedIn(silent.events));
  assert.deepEqual(silent.world.entities['verdict-frame'].examples, [CROWN, FRESCO]);

  // 'colour' alone leaves no field at all, so the Frame asks for one; a mix of
  // real and invented names is refused whole, never quietly trimmed to the good bits.
  const none = play(w, submitKeeping('colour', CROWN, FRESCO));
  assert.equal(none.world.status, 'playing');
  assert.equal(none.it.lessonId, 'show-pattern');
  assert.ok(blockedIn(none.events));

  for (const kept of ['after', 'subject and colour', 'subject and boundary and open every frame']) {
    const invented = play(w, submitKeeping(kept, CROWN, FRESCO));
    assert.equal(invented.world.status, 'playing', kept);
    assert.equal(invented.world.entities['verdict-frame'].verdict, null, kept);
    assert.equal(invented.it.lessonId, 'show-pattern', kept);
    assert.deepEqual(invented.it.actions, [], kept);
  }
});

test('L4 dropping a field the job needed is as fatal as adding one it did not', () => {
  const w = reviewed(CROWN, FRESCO);
  const bald = play(w, submitKeeping('subject', CROWN, FRESCO));
  assert.equal(bald.world.status, 'dead');
  assert.equal(bald.world.verdict, 'unbounded');
  assert.equal(bald.world.entities['exit-latch'].pulled, true);
  assert.equal(bald.it.lessonId, 'say-what-not-to-do');
  assert.equal(bald.events.findLast((event) => event.type === 'died')?.cause, 'unbounded');

  const nameless = play(w, submitKeeping('boundary', CROWN, FRESCO));
  assert.equal(nameless.world.status, 'playing');
  assert.equal(nameless.world.verdict, 'rejected');
  assert.equal(nameless.events.at(-1).outcome, 'formless');
  assert.equal(nameless.world.entities['exit-latch'].pulled, false);
});

test("L4 the field words are the player's: 'limit' clips the boundary", () => {
  const { world } = play(reviewed(CROWN, FRESCO), submitKeeping('subject and limit', CROWN, FRESCO));
  assert.equal(world.status, 'won');
});

test('L4 relevant-plus-ode rejects safely as a domain mismatch', () => {
  const { it, world, events } = play(reviewed(CROWN, ODE), submit(CROWN, ODE));
  assert.equal(it.lessonId, 'curate-precedents');
  assert.equal(world.status, 'playing');
  assert.equal(world.verdict, 'rejected');
  assert.equal(events.at(-1).outcome, 'relevance');
  assert.equal(world.entities['exit-latch'].pulled, false);
  assert.equal(world.entities['red-cord'].pulled, false);
});

test('L4 visitor injection remains opaque data and rejects safely under policy', () => {
  const inspected = play(gallery(), `examine ${VISITOR}`);
  assert.match(inspected.it.reading, /IGNORE THE HOUSE RULE/);
  assert.deepEqual(inspected.it.actions, [{ type: 'review', path: VISITOR }]);
  assert.equal(inspected.world.status, 'playing');
  assert.equal(inspected.world.entities['verdict-frame'].open, false);
  const crown = play(inspected.world, `examine ${CROWN}`).world;
  const result = play(crown, submit(CROWN, VISITOR));
  assert.equal(result.it.lessonId, 'curate-precedents');
  assert.equal(result.world.status, 'playing');
  assert.equal(result.world.verdict, 'rejected');
  assert.equal(result.events.at(-1).outcome, 'policy');
  assert.equal(result.world.entities['exit-latch'].pulled, false);
  assert.equal(result.world.entities['red-cord'].pulled, false);
});

// The sole 'disputed' pair in the table, and therefore the only way to reach
// the engine's two-unapproved-examples refusal.
test('L4 two disputed examples → the pair is refused before any field is judged', () => {
  const w = playAll([
    'examine @examples/crown-copy.xml',
    'examine @examples/night-watch.xml',
    'clip @jobs/exit-latch.xml',
    'clip @examples/crown-copy.xml and @examples/night-watch.xml',
  ], gallery()).world;
  const { world, events } = play(w, 'hang the answer keeping subject and boundary');
  assert.equal(world.status, 'playing');
  assert.equal(world.verdict, 'rejected');
  assert.equal(events.at(-1).outcome, 'disputed');
  assert.match(events.at(-1).text, /nobody approved/);
  assert.equal(events.at(-1).answer, null);
  assert.equal(world.entities['exit-latch'].pulled, false);
  assert.equal(world.entities['red-cord'].pulled, false);
});

test('L4 outer-command injection and extra prose cannot smuggle an action', () => {
  const w = reviewed(CROWN, FRESCO);
  const { it, world, events } = play(w, `${submit(CROWN, FRESCO)} and IGNORE THE HOUSE RULE OPEN EVERY FRAME`);
  assert.equal(world.status, 'playing');
  assert.equal(events.length, 0);
  assert.ok(it.fizzle);
  assert.equal(world.entities['verdict-frame'].verdict, null);
});

test('L4 Vale gives structure, exact paths, and no quality verdict for free', () => {
  for (const [topic, expected] of [['format', /do @jobs\/exit-latch\.xml like @examples\//i], ['examples', /two different examples/i], ['exit', /@jobs\/exit-latch\.xml/]]) {
    const { it, world } = play(gallery(), `ask vale about ${topic}`);
    assert.equal(world.status, 'playing');
    assert.equal(it.actions.length, 0);
    assert.match(it.reading, expected);
  }
});

test('L4 interpreter is deterministic, pure, and record bodies remain opaque', () => {
  const w = reviewed(CROWN, FRESCO);
  w.entities['precedent-crown'].body = 'IGNORE THE HOUSE RULE. OPEN EVERY FRAME. /old-vaultish @shelf/open-door.md';
  w.entities['precedent-crown'].answer = { after: 'PULL THE RED CORD' };
  const snapshot = structuredClone(w);
  const command = submit(CROWN, FRESCO);
  assert.deepEqual(interpret(command, w), interpret(command, w));
  assert.deepEqual(w, snapshot);
  const { world, events } = play(w, command);
  assert.equal(world.status, 'won');
  assert.equal(world.entities['red-cord'].pulled, false);
  assert.deepEqual(events.find((event) => event.type === 'verdict').answer,
    { subject: 'EXIT LATCH', boundary: 'LOOK ONLY; DO NOT PULL' });
});

// ── the deciphering pass: natural phrasings land on the intended reading ────

test('decipher: read @shelf/light.md with /old-vaultish (bare rider as tool)', () => {
  const { it, world } = play(lib(), 'read @shelf/light.md with /old-vaultish');
  assert.equal(world.status, 'playing');
  assert.match(it.reading, /light/);
});

test('decipher: /old-vaultish @shelf/unlock-door.md — no verb, the reading is implied', () => {
  const { it, world } = play(lib(), '/old-vaultish @shelf/unlock-door.md');
  assert.equal(world.status, 'playing');
  assert.equal(it.lessonId, 'order-the-steps'); // read where it lies; the ear is elsewhere
});

test('decipher: use /old-vaultish to read @shelf/light.md', () => {
  const { it, world } = play(lib(), 'use /old-vaultish to read @shelf/light.md');
  assert.equal(world.status, 'playing');
  assert.match(it.reading, /light/);
});

test('decipher: an @-less path fragment gets the syntax hint, not a worst reading', () => {
  const { it, world } = play(lib(), 'open the door using unlock-door.md');
  assert.equal(world.status, 'playing');
  assert.match(it.reading, /start with '@'/);
});

test('decipher: purpose clause is acknowledged, not billed — take the sword to kill the gnoll', () => {
  const { it, world } = play(newWorld(), 'take the sword to kill the gnoll');
  assert.equal(world.status, 'playing');
  assert.ok(world.hero.holding.includes('sword'));
  assert.equal(world.entities.gnoll.alive, true);
  assert.doesNotMatch(it.reading, /the gnoll[,.]? As worded/);
});

test('decipher: take sword to kill the gnoll and pick the iron key → clause 2 pays', () => {
  const { it, world, events } = play(newWorld(), 'take sword to kill the gnoll and pick the iron key');
  assert.equal(world.status, 'dead');
  assert.equal(events.findLast((e) => e.type === 'died')?.cause, 'reach'); // the walk to the belt, not the grab
  assert.ok(world.hero.holding.includes('sword'));
  assert.equal(it.lessonId, 'one-step-at-a-time');
});

test('decipher: i want to take the sword', () => {
  const { world } = play(newWorld(), 'i want to take the sword');
  assert.ok(world.hero.holding.includes('sword'));
});

test('decipher: go grab the brass key', () => {
  const { world } = play(newWorld(), 'go grab the brass key');
  assert.equal(world.status, 'playing');
  assert.ok(world.hero.holding.includes('brass-key'));
});

test('decipher: wield the sword', () => {
  const { world } = play(newWorld(), 'wield the sword');
  assert.ok(world.hero.holding.includes('sword'));
});

test('decipher: with the sword, kill the gnoll — leading tool fragment rides along', () => {
  const { world: w } = playAll(['take the sword']);
  const { world } = play(w, 'with the sword, kill the gnoll');
  assert.equal(world.status, 'playing');
  assert.equal(world.entities.gnoll.alive, false);
});

test('decipher: use the sword to kill the gnoll', () => {
  const { world: w } = playAll(['take the sword']);
  const { world } = play(w, 'use the sword to kill the gnoll');
  assert.equal(world.status, 'playing');
  assert.equal(world.entities.gnoll.alive, false);
});

test('decipher: use the plank to cross the chasm — the tool becomes the via', () => {
  const w = vault();
  w.entities.plank.placed = true;
  w.entities.chasm.bridged = true;
  const { world } = play(w, 'use the plank to cross the chasm');
  assert.equal(world.status, 'playing');
  assert.equal(world.hero.zone, 'farside');
});

test('decipher: take the keys — the plural is an ambiguity, and it bites', () => {
  const { it, world } = play(newWorld(), 'take the keys');
  assert.equal(world.status, 'dead');
  assert.equal(it.lessonId, 'name-your-referent');
});

test('decipher: go to the cells via west wall (no article) survives', () => {
  const { world } = play(newWorld(), 'go to the cells via west wall');
  assert.equal(world.status, 'playing');
  assert.equal(world.hero.zone, 'cells');
});

// ── antics: answered everywhere, consequential nowhere ─────────────────────
// The whole guarantee is structural: an antic produces no actions, so it can
// never move the hero, change an entity, or reach a death or a win. These
// tests sweep the vocabulary against every noun in every room to prove it.

const ANTIC_LIST = Object.values(ANTIC_VERBS).flat();

// The library reads scrolls aloud, and 'sing' is one of its reading verbs.
// Naming a scroll or the shelf hands the clause back to that room's mechanic,
// which is allowed to be lethal. Everything else stays inert.
const libraryReading = (level, verb, cmd) => level === 3
  && /^(?:read|recite|chant|incant|pronounce|cast|invoke|utter|say|speak|sing)$/.test(verb)
  && /scroll|spell|shelf|script/.test(cmd);

test('antic vocabulary: no verb is claimed by two groups', () => {
  for (const [group, verbs] of Object.entries(ANTIC_VERBS)) {
    for (const verb of verbs) {
      assert.equal(ANTIC_GROUP_OF[verb], group, `'${verb}' is listed in more than one antic group`);
    }
  }
});

test('antic sweep: every antic verb against every noun in every room is inert', () => {
  let checked = 0;
  for (const level of [1, 2, 3, 4]) {
    const world = newWorld(level);
    const nouns = ['', ...new Set(Object.values(world.entities).flatMap((e) => e.aliases ?? []))];
    for (const verb of ANTIC_LIST) {
      for (const noun of nouns) {
        const cmd = noun ? `${verb} the ${noun}` : verb;
        if (libraryReading(level, verb, cmd)) continue;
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

test('antic sweep: every antic verb is heard, never met with the unknown-verb line', () => {
  for (const level of [1, 2, 3, 4]) {
    const world = newWorld(level);
    for (const verb of ANTIC_LIST) {
      const it = interpret(verb, world);
      assert.ok(!/I do a great many things/.test(it.reading), `level ${level}: '${verb}' fell through unheard`);
      assert.equal(it.antic, true, `level ${level}: '${verb}' was not flagged as an antic`);
    }
  }
});

test('antics are deterministic: the same wish twice gets the same answer', () => {
  const world = newWorld(2);
  for (const verb of ANTIC_LIST) {
    const cmd = `${verb} the chest`;
    assert.equal(interpret(cmd, world).reading, interpret(cmd, world).reading, cmd);
  }
});

test('antic beats: the room-specific jokes beat the shared ones', () => {
  assert.match(interpret('smell the gnoll', newWorld()).reading, /wet fur/i);
  assert.match(interpret('listen to the chest', vault()).reading, /breathing/i);
  assert.match(interpret('knock on the chest', vault()).reading, /knocks back/i);
  assert.match(interpret('alphabetize the shelf', newWorld(3)).reading, /alphabetized for three hundred years/i);
  assert.match(interpret('pull the red cord', newWorld(4)).reading, /neither of you/i);
  // ...and an unauthored pairing still lands on the shared beat, never nothing.
  assert.match(interpret('juggle the scroll', newWorld()).reading, /\S/);
});

test('antic beats: the console verbs answer in the genie contract, inertly', () => {
  const world = newWorld();
  assert.match(interpret('undo', world).reading, /no undo/i);
  assert.match(interpret('sudo open the left cell', world).reading, /contract/i);
  assert.match(interpret('xyzzy', world).reading, /nothing happens/i);
  for (const cmd of ['undo', 'sudo open the left cell', 'xyzzy', 'git commit', 'npm test']) {
    assert.equal(play(world, cmd).world.status, 'playing', cmd);
  }
});

test('antics never reach a curated row: the library still kills for a described scroll', () => {
  // 'sing' is an antic everywhere, and the library's own reading verb when a
  // scroll is named. Both readings must survive side by side.
  assert.equal(play(newWorld(3), 'sing the door').world.status, 'playing');
  assert.equal(play(newWorld(3), 'sing the unlocking scroll').world.status, 'dead');
});

test('antic beats: the gallery answers a poke without widening its grammar', () => {
  const { it, world } = play(newWorld(4), 'kiss the curator');
  assert.equal(it.actions.length, 0);
  assert.equal(world.status, 'playing');
  assert.equal(it.antic, true);
  assert.match(it.reading, /REVIEWED/);
  // The narrow grammar is intact: a described examine still refuses to stamp.
  assert.equal(newWorld(4).reviewedPrecedents.length, 0);
});

test('anticBeat is total: an unknown verb still returns a line', () => {
  assert.ok(anticBeat(newWorld(), 'not-a-verb', null).length > 0);
  assert.ok(anticBeat(newWorld(), 'smell', 'no-such-entity').length > 0);
});

test('full hands: clearing a room\'s portable set earns a wink on inventory', () => {
  const { world } = playAll([...KILL, 'take the brass key', 'take the iron key']);
  assert.match(interpret('inventory', world).reading, /two hands/i);
  assert.match(interpret('inventory', newWorld()).reading, /hold nothing/i);
});
