// game.test.js — through the seam: catalog integrity, every golden trap,
// pruning, fizzle safety, the winning playthrough, determinism.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newWorld } from '../src/world.js';
import { run } from '../src/engine.js';
import { interpret } from '../src/interpret.js';
import { RULES_BY_LEVEL, LESSONS } from '../src/rules.js';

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
  assert.equal(Object.keys(LESSONS).length, 12);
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

test('golden: carefully attack the monster → adverbs prune nothing → died', () => {
  const { it, world } = play(newWorld(), 'carefully attack the monster');
  assert.equal(it.lessonId, 'state-the-instrument');
  assert.match(it.reading, /[Aa]dverbs prune nothing/);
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

test('golden: open the right cell (dead, brass held) → L1 → non-lethal comedy', () => {
  const { world: w } = playAll([...KILL, 'take the brass key']);
  const { it, world } = play(w, 'open the right cell');
  assert.equal(it.lessonId, 'name-your-referent');
  assert.equal(world.status, 'playing');
  assert.equal(world.entities['right-cell'].open, true);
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

test('mercy dictation is never fatal from any reachable state', () => {
  // mirror main.js nextStep and verify each dictated command survives
  const nextStep = (w) => {
    if (w.level === 2) {
      const hasKey = w.hero.holding.includes('warden-key');
      if (!hasKey && w.hero.zone !== 'nearside') return 'cross the chasm';
      if (!hasKey) return "take the warden's key without touching the pedestal";
      if (!w.entities.chasm.bridged && !w.hero.holding.includes('plank')) return 'take the shelf';
      if (!w.entities.chasm.bridged) return 'lay the shelf across the chasm';
      if (w.hero.zone !== 'farside') return 'cross the chasm';
      return 'open the hatch';
    }
    if (w.entities.gnoll.alive && !w.hero.holding.includes('sword')) {
      return w.hero.zone === 'cells' ? 'go to the entrance along the west wall' : 'take the sword';
    }
    if (w.entities.gnoll.alive) return 'kill the gnoll with the sword';
    if (!w.hero.holding.includes('iron-key')) return 'take the iron key';
    return 'open the left cell';
  };
  const setups = [
    { cmds: [], world: () => newWorld() },
    { cmds: AT_CELLS, world: () => newWorld() },
    { cmds: [], world: () => newWorld(2) },
    // stranded keyless on the far side: mercy must route back, never force the grate
    { cmds: ['take the shelf', 'lay the shelf across the chasm', 'cross the chasm'], world: () => newWorld(2) },
  ];
  for (const setup of setups) {
    let w = playAll(setup.cmds, setup.world()).world;
    for (let i = 0; i < 10 && w.status === 'playing'; i++) {
      const r = play(w, nextStep(w));
      assert.notEqual(r.world.status, 'dead', `dictated '${nextStep(w)}' killed from ${w.hero.zone}`);
      w = r.world;
    }
    assert.equal(w.status, 'won');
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
  assert.match(it.reading, /nothing pretty/);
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
    ['examine the pedestal', /dust ring/],
    ['examine the exit', /no hinges/i],
    ['examine the bridge', /frayed/i],
    ['examine the shelf', /walk on/],
    ['examine the skeleton', /square-bowed/],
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

test('L3 win: /old-vaultish open the door using @shelf/unlock-door.md', () => {
  const { it, world, events } = play(lib(), '/old-vaultish open the door using @shelf/unlock-door.md');
  assert.equal(world.status, 'won');
  assert.equal(it.flaw, null);
  assert.ok(events.some((e) => e.type === 'won'));
});

test('L3 win: suffix syntax — read @shelf/unlock-door.md using the /old-vaultish skill', () => {
  const { world } = play(lib(), 'read @shelf/unlock-door.md using the /old-vaultish skill');
  assert.equal(world.status, 'won');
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
  assert.ok(it.fizzle || it.actions.length === 0);
  assert.match(it.reading, /No card at/);
});

test('L3 unknown skill fizzles safely', () => {
  const { it, world } = play(lib(), '/elvish read @shelf/light.md');
  assert.equal(world.status, 'playing');
  assert.match(it.reading, /not a rider/);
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

test('L3 mercy line is a complete, winning wish', () => {
  const { world } = play(lib(), '/old-vaultish open the door using @shelf/unlock-door.md');
  assert.equal(world.status, 'won');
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
  assert.match(it.reading, /instructions come from you/);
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

// ── the deciphering pass: natural phrasings land on the intended reading ────

test('decipher: read @shelf/light.md with /old-vaultish (bare rider as tool)', () => {
  const { it, world } = play(lib(), 'read @shelf/light.md with /old-vaultish');
  assert.equal(world.status, 'playing');
  assert.match(it.reading, /light/);
});

test('decipher: /old-vaultish @shelf/unlock-door.md — no verb, the reading is implied', () => {
  const { world } = play(lib(), '/old-vaultish @shelf/unlock-door.md');
  assert.equal(world.status, 'won');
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
