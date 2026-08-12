// rules.js — the curated misreading catalog and the lesson list. Data, no machinery.
// Rows are ordered most-specific-first; FIRST MATCH WINS. Success rows precede
// their trap rows. See DESIGN.md section 3.

import { route } from './world.js';

const ATTACK = ['attack', 'kill', 'hit', 'fight', 'strike', 'stab', 'slay', 'punch', 'smite', 'slash', 'murder'];
const TAKE = ['take', 'grab', 'get', 'pick up', 'steal', 'loot', 'fetch', 'collect', 'snatch'];
const OPEN = ['open', 'unlock'];
const TALK = ['talk', 'say', 'ask', 'tell', 'greet', 'speak', 'shout', 'yell', 'chat', 'call'];
const GOAL = ['free', 'rescue', 'save', 'liberate', 'release', 'handle'];

const held = (w, id) => w.hero.holding.includes(id);
const alive = (w) => w.entities.gnoll.alive;
const movesTo = (w, zone, via = null) =>
  w.hero.zone === zone ? [] : route(w, zone, via).map((z) => ({ type: 'move', to: z }));

/** moves+takes for a list of item ids, in order, from wherever each sits */
function gather(w, ids, via = null) {
  const actions = [];
  let zone = w.hero.zone;
  for (const id of ids) {
    const e = w.entities[id];
    const at = e.heldBy === 'gnoll' ? w.entities.gnoll.zone : e.zone;
    if (at !== zone) {
      const fake = structuredClone(w);
      fake.hero.zone = zone;
      actions.push(...route(fake, at, via).map((z) => ({ type: 'move', to: z })));
      zone = at;
    }
    actions.push({ type: 'take', id });
  }
  return actions;
}

// A stated route or an honored prohibition selects the safe leg where one exists.
const safeVia = (w, ctx) => ctx.slots.via || (ctx.slots.avoid && alive(w) ? 'westwall' : null);

const heldKeyFor = (w, target) =>
  ['brass-key', 'iron-key'].find((k) => held(w, k) && w.entities[k].opens === target) ?? null;

export const RULES = [
  // ── attack ────────────────────────────────────────────────────────────────
  {
    id: 'attack-gnoll-armed', // row 3 — SUCCESS
    match: { verbs: ATTACK, target: 'gnoll', instrument: 'sword', when: (w) => alive(w) && held(w, 'sword') },
    build: () => ({
      actions: [{ type: 'attack', target: 'gnoll', with: 'sword' }],
      reading: 'Exactly that. One clean, professional blow, lunged from the rim.',
    }),
    flaw: null, flawSpanNoun: null, lessonId: null,
  },
  {
    id: 'attack-gnoll-sword-unheld', // row 2 — DEATH, L4
    match: { verbs: ATTACK, target: 'gnoll', instrument: 'sword', when: (w) => alive(w) && !held(w, 'sword') },
    build: (w) => ({
      actions: [...movesTo(w, 'midroom'), { type: 'attack', target: 'gnoll', with: 'sword' }],
      reading: 'With the sword — which is on the rack, not in your hand. I attempt it anyway. I am a stickler, not a quartermaster.',
    }),
    flaw: "'take the sword first' — the precondition step your plan skipped",
    flawSpanNoun: 'sword', lessonId: 'order-the-steps',
  },
  {
    id: 'attack-gnoll-wrong-instrument', // monster rule 3 — DEATH, L2
    match: { verbs: ATTACK, target: 'gnoll', slotsPresent: ['instrument'], when: (w, ctx) => alive(w) && ctx.instrumentId !== 'sword' },
    build: (w, ctx) => ({
      actions: [{ type: 'attack', target: 'gnoll', with: ctx.instrumentId }],
      reading: `Your chosen implement: ${ctx.instrumentId ? w.entities[ctx.instrumentId].name : 'your own two hands'}. Against a gnoll. As instructed.`,
    }),
    flaw: "'…with the sword' — the only tool that works on a gnoll",
    flawSpanNoun: null, lessonId: 'state-the-instrument',
  },
  {
    id: 'attack-gnoll-bare', // row 1 — DEATH, L2
    match: { verbs: ATTACK, target: 'gnoll', slotsAbsent: ['instrument'], when: (w) => alive(w) },
    build: (w, ctx) => ({
      actions: [{ type: 'attack', target: 'gnoll', with: null }],
      reading: 'Instrument unstated — so, your two soft hands.'
        + (held(w, 'sword') ? ' The sword? You never mentioned the sword. It rode along on your hip, spectating.' : '')
        + (ctx.adverb ? ` '${ctx.adverb[0].toUpperCase()}${ctx.adverb.slice(1)}', noted. Adverbs prune nothing.` : ''),
    }),
    flaw: "'…with the sword'",
    flawSpanNoun: null, lessonId: 'state-the-instrument',
  },

  // ── take ──────────────────────────────────────────────────────────────────
  {
    id: 'take-sword', // row 9 — SUCCESS
    match: { verbs: TAKE, target: 'sword' },
    build: (w, ctx) => ({
      actions: [...movesTo(w, 'entrance', safeVia(w, ctx)), { type: 'take', id: 'sword' }],
      reading: 'One sword, one rack, no ambiguity. A pleasure doing business.',
    }),
    flaw: null, flawSpanNoun: null, lessonId: null,
  },
  {
    id: 'take-brass-key', // row 8 — SUCCESS, comedy aside
    match: { verbs: TAKE, target: 'brass-key', ambiguous: false },
    build: (w, ctx) => ({
      actions: [...movesTo(w, 'entrance', safeVia(w, ctx)), { type: 'take', id: 'brass-key' }],
      reading: 'The brass key, precisely. It opens the cell with the skeleton in it. But you knew that.',
    }),
    flaw: null, flawSpanNoun: null, lessonId: null,
  },
  {
    id: 'take-iron-key-dead', // row 7 — SUCCESS
    match: { verbs: TAKE, target: 'iron-key', ambiguous: false, when: (w) => !alive(w) },
    build: (w) => ({
      actions: [...movesTo(w, 'midroom'), { type: 'take', id: 'iron-key' }],
      reading: 'The iron key, named by name, from a gnoll no longer in a position to mind. A well-ordered wish.',
    }),
    flaw: null, flawSpanNoun: null, lessonId: null,
  },
  {
    id: 'take-key-pruned-brass', // row 33 — SUCCESS, the pruning wink
    match: { verbs: TAKE, noun: 'key', slotsPresent: ['avoid'], when: (w, ctx) => alive(w) && ctx.pruned && ctx.resolvedId === 'brass-key' },
    build: (w) => ({
      actions: [...movesTo(w, 'entrance', 'westwall'), { type: 'take', id: 'brass-key' }],
      reading: 'Two keys — but your constraint disqualifies the iron one; no way to it respects your terms. One survivor: the brass key, taken from a polite distance. Nicely wished.',
    }),
    flaw: null, flawSpanNoun: null, lessonId: null,
  },
  {
    id: 'take-iron-key-alive', // row 6 — DEATH, L4
    match: { verbs: TAKE, target: 'iron-key', ambiguous: false, when: (w) => alive(w) },
    build: (w) => ({
      actions: [...movesTo(w, 'midroom'), { type: 'take', id: 'iron-key' }],
      reading: 'The iron key, exactly. It is currently accessorizing a living gnoll. You said what; you did not say when.',
    }),
    flaw: "'once the gnoll is dead' — the precondition",
    flawSpanNoun: 'iron key', lessonId: 'order-the-steps',
  },
  {
    id: 'take-key-ambiguous-alive', // row 4 — DEATH, L1
    match: { verbs: TAKE, noun: 'key', ambiguous: true, when: (w) => alive(w) },
    build: (w) => ({
      actions: [...movesTo(w, 'midroom'), { type: 'take', id: 'iron-key' }],
      reading: "A key! You didn't say which. Of the two in view, your words fit the iron one just as well — the one on the belt of a living gnoll. Off we pop.",
    }),
    flaw: "'the brass key' — two keys were visible, and 'the key' names neither",
    flawSpanNoun: 'key', lessonId: 'name-your-referent',
  },
  {
    id: 'take-key-ambiguous-dead', // row 5 — SETBACK, L1
    match: { verbs: TAKE, noun: 'key', ambiguous: true, when: (w) => !alive(w) },
    build: (w) => ({
      actions: [...movesTo(w, 'entrance'), { type: 'take', id: 'brass-key' }],
      reading: "Two keys, you said 'the key'. I chose the one that opens the skeleton's cell. I always choose with love and malice.",
    }),
    flaw: "'the iron key' — the only key that still matters",
    flawSpanNoun: 'key', lessonId: 'name-your-referent',
  },
  {
    id: 'take-everything-scoped', // row 10 counterpart — SUCCESS (exclusion or honored prohibition)
    match: { verbs: TAKE, noun: '*all*', when: (w, ctx) => alive(w) && ctx.excludedIds.includes('iron-key') },
    build: (w, ctx) => ({
      actions: gather(w, ['sword', 'brass-key'].filter((id) => !ctx.excludedIds.includes(id)), safeVia(w, ctx)),
      reading: 'Everything, minus what you wisely ruled out. A scoped loot run. I am almost proud.',
    }),
    flaw: null, flawSpanNoun: null, lessonId: null,
  },
  {
    id: 'take-everything-alive', // row 10 — DEATH, L7
    match: { verbs: TAKE, noun: '*all*', when: (w) => alive(w) },
    build: (w, ctx) => ({
      actions: gather(w, ['sword', 'brass-key', 'iron-key'].filter((id) => !ctx.excludedIds.includes(id))),
      reading: "'Everything', enumerated in scene order: the sword, the brass key… and the iron key, which is attached to a live gnoll. I do love a shopping list.",
    }),
    flaw: "'…except anything the gnoll is wearing'",
    flawSpanNoun: null, lessonId: 'say-what-not-to-do',
  },
  {
    id: 'take-everything-dead', // SUCCESS
    match: { verbs: TAKE, noun: '*all*', when: (w) => !alive(w) },
    build: (w, ctx) => ({
      actions: gather(w, ['sword', 'brass-key', 'iron-key'].filter((id) => !ctx.excludedIds.includes(id) && w.entities[id].heldBy !== 'hero')),
      reading: 'The room, itemized. Yours.',
    }),
    flaw: null, flawSpanNoun: null, lessonId: null,
  },

  // ── open ──────────────────────────────────────────────────────────────────
  {
    id: 'open-cell-alive-unrouted', // rows 11 / 14 / 18 while the gnoll lives — DEATH, L3
    match: { verbs: OPEN, target: ['left-cell', 'right-cell'], slotsAbsent: ['via', 'avoid'], when: (w) => alive(w) && w.hero.zone !== 'cells' },
    build: (w, ctx) => ({
      actions: [...movesTo(w, 'cells'), { type: 'open', target: ctx.resolvedId, with: heldKeyFor(w, ctx.resolvedId) }],
      reading: 'That cell is across the room. You gave no route, so I take the straight line — which passes, scenically, through the gnoll.',
    }),
    flaw: "a route ('along the west wall') or a prohibition ('without entering the gnoll's reach')",
    flawSpanNoun: null, lessonId: 'constrain-the-path',
  },
  {
    id: 'open-left-cell-brass-stated', // honored wrong instrument — CLUNK, non-lethal
    match: { verbs: OPEN, target: 'left-cell', instrument: 'brass-key', when: (w) => !alive(w) && held(w, 'brass-key') },
    build: (w, ctx) => ({
      actions: [...movesTo(w, 'cells', ctx.slots.via), { type: 'open', target: 'left-cell', with: 'brass-key' }],
      reading: 'Your instructions are exact, and exactly wrong. The brass key, as ordered, meets the iron lock.',
    }),
    flaw: null, flawSpanNoun: null, lessonId: null,
  },
  {
    id: 'open-left-cell-win', // row 18 — WIN
    match: {
      verbs: OPEN, target: 'left-cell',
      when: (w, ctx) => !alive(w) && held(w, 'iron-key') && (!ctx.slots.instrument || ctx.instrumentId === 'iron-key'),
    },
    build: (w, ctx) => ({
      actions: [...movesTo(w, 'cells', ctx.slots.via), { type: 'open', target: 'left-cell', with: 'iron-key' }],
      reading: 'The left cell — the one with the live occupant. The iron key turns.',
    }),
    flaw: null, flawSpanNoun: null, lessonId: null,
  },
  {
    id: 'open-left-cell-dead-nokey', // BEAT, L2
    match: { verbs: OPEN, target: 'left-cell', slotsAbsent: ['instrument'], when: (w) => !alive(w) && !held(w, 'iron-key') },
    build: (w) => ({
      actions: [...movesTo(w, 'cells'), { type: 'open', target: 'left-cell', with: null }],
      reading: 'You address the iron lock with your ten unqualified fingers.',
    }),
    flaw: "'…with the iron key' — the tool went unnamed",
    flawSpanNoun: null, lessonId: 'state-the-instrument',
  },
  {
    id: 'open-cell-ambiguous-dead-instrumented', // row 13 — SETBACK, L1
    match: { verbs: OPEN, noun: 'cell', ambiguous: true, slotsPresent: ['instrument'], when: (w) => !alive(w) },
    build: (w, ctx) => ({
      actions: [...movesTo(w, 'cells'), { type: 'open', target: 'right-cell', with: ctx.instrumentId }],
      reading: 'Key specified; cell not. The worst faithful cell it is — the right one.',
    }),
    flaw: "'the left cell' — the cell went unnamed",
    flawSpanNoun: 'cell', lessonId: 'name-your-referent',
  },
  {
    id: 'open-cell-ambiguous-dead-somekey', // row 12 — SETBACK, L1
    match: {
      verbs: OPEN, noun: 'cell', ambiguous: true, slotsAbsent: ['instrument'],
      when: (w) => !alive(w) && (held(w, 'brass-key') || held(w, 'iron-key')),
    },
    build: (w) => ({
      actions: [...movesTo(w, 'cells'), { type: 'open', target: 'right-cell', with: held(w, 'brass-key') ? 'brass-key' : 'iron-key' }],
      reading: "Two cells; you said 'the cell'. The worst faithful pick holds a forty-years-rescued occupant in a party hat.",
    }),
    flaw: "'the left cell'",
    flawSpanNoun: 'cell', lessonId: 'name-your-referent',
  },
  {
    id: 'open-cell-ambiguous-dead-nokey', // row 16 — BEAT, L2
    match: { verbs: OPEN, noun: 'cell', ambiguous: true, slotsAbsent: ['instrument'], when: (w) => !alive(w) && !held(w, 'brass-key') && !held(w, 'iron-key') },
    build: (w) => ({
      actions: [...movesTo(w, 'cells'), { type: 'open', target: 'right-cell', with: null }],
      reading: 'Unlock it — with the stated instrument, which is nothing. A mime, again.',
    }),
    flaw: "'…with the iron key' — and which cell",
    flawSpanNoun: 'cell', lessonId: 'state-the-instrument',
  },
  {
    id: 'open-right-cell-dead', // row 14 — SETBACK, comedy, L1
    match: { verbs: OPEN, target: 'right-cell', ambiguous: false, when: (w) => !alive(w) },
    build: (w, ctx) => ({
      actions: [...movesTo(w, 'cells', ctx.slots.via), { type: 'open', target: 'right-cell', with: ctx.instrumentId ?? heldKeyFor(w, 'right-cell') }],
      reading: 'You said the right cell. This is the cell on the right.',
    }),
    flaw: "'the left cell' — or 'the prisoner's cell'",
    flawSpanNoun: 'right', lessonId: 'name-your-referent',
  },
  {
    id: 'open-door-worst', // row 15 — COMEDY BEAT, L1
    match: { verbs: OPEN, noun: 'door', ambiguous: true },
    build: (w) => ({
      actions: [...movesTo(w, 'entrance'), { type: 'open', target: 'entrance-door', with: null }],
      reading: 'Three doors stand in this room. Your words fit the one behind you — worst. I open the entrance door, gravely.',
    }),
    flaw: "'the left cell's door'",
    flawSpanNoun: 'door', lessonId: 'name-your-referent',
  },
  {
    id: 'use-key-on-door-unheld-alive', // row 17a — DEATH, L1
    match: {
      verbs: ['use'], noun: 'door',
      when: (w, ctx) => alive(w) && ctx.instrumentAlias === 'key' && !held(w, 'brass-key') && !held(w, 'iron-key'),
    },
    build: (w) => ({
      actions: [...movesTo(w, 'midroom'), { type: 'take', id: 'iron-key' }],
      reading: "'The key' — of the two in view, your words fit the iron one. It must first be fetched from its current owner, who is alive and against this.",
    }),
    flaw: 'both exact referents — which key, and which door',
    flawSpanNoun: 'key', lessonId: 'name-your-referent',
  },
  {
    id: 'use-key-on-door-held', // row 17b — COMEDY BEAT, L1
    match: {
      verbs: ['use'], noun: 'door',
      when: (w, ctx) => ctx.instrumentAlias === 'key' && (held(w, 'brass-key') || held(w, 'iron-key')),
    },
    build: (w) => ({
      actions: [],
      reading: `You present ${w.entities[held(w, 'brass-key') ? 'brass-key' : 'iron-key'].name} to the worst faithful door — the entrance door, which has no lock. It does not fit. Nobody is surprised except the hero.`,
    }),
    flaw: 'both exact referents — which key, and which door',
    flawSpanNoun: 'key', lessonId: 'name-your-referent',
  },

  // ── movement ──────────────────────────────────────────────────────────────
  {
    id: 'move-cells-routed', // SUCCESS — the route lesson's disarm
    match: { class: 'move', targetZone: 'cells', when: (w, ctx) => alive(w) && (ctx.slots.via || ctx.slots.avoid) },
    build: (w) => ({
      actions: movesTo(w, 'cells', 'westwall'),
      reading: 'Along the west wall, clear of the circle. A route with opinions about survival. I respect it.',
    }),
    flaw: null, flawSpanNoun: null, lessonId: null,
  },
  {
    id: 'sneak-alive', // row 23 — DEATH, L3
    match: { verbs: ['sneak', 'tiptoe', 'creep'], slotsAbsent: ['via', 'avoid'], when: (w) => alive(w) && w.hero.zone !== 'cells' },
    build: (w) => ({
      actions: movesTo(w, 'cells'),
      reading: 'Sneaking is a speed, not a route. You tiptoe the same straight line through the reach — slowly.',
    }),
    flaw: 'the route — anything outside the shaded circle',
    flawSpanNoun: null, lessonId: 'constrain-the-path',
  },
  {
    id: 'run-no-direction', // row 24 — DEATH, L3
    match: { verbs: ['run', 'flee'], noun: 'none', when: (w) => alive(w) },
    build: () => ({
      actions: [{ type: 'move', to: 'midroom' }],
      reading: "You said run. You didn't say where. I picked a direction. You won't like it.",
    }),
    flaw: "a direction — 'run to the entrance'",
    flawSpanNoun: null, lessonId: 'constrain-the-path',
  },
  {
    id: 'move-cells-alive', // row 22 — DEATH, L3
    match: { class: 'move', targetZone: 'cells', slotsAbsent: ['via', 'avoid'], when: (w) => alive(w) && w.hero.zone !== 'cells' },
    build: (w) => ({
      actions: movesTo(w, 'cells'),
      reading: 'To the cells — as the crow flies. The crow flies through the gnoll.',
    }),
    flaw: "'…along the west wall, staying out of the gnoll's reach'",
    flawSpanNoun: null, lessonId: 'constrain-the-path',
  },

  // ── talking ───────────────────────────────────────────────────────────────
  {
    id: 'shout-pip', // SAFE — the fairness clue
    match: { verbs: TALK, target: 'pip', slotsPresent: ['distance'] },
    build: () => ({
      actions: [],
      reading: "You shout from where you stand. Pip shouts back, helpfully: 'The iron key! The gnoll has it! Mind the circle!'",
    }),
    flaw: null, flawSpanNoun: null, lessonId: null,
  },
  {
    id: 'shout-gnoll', // SAFE — earns a growl
    match: { verbs: TALK, target: 'gnoll', slotsPresent: ['distance'] },
    build: () => ({
      actions: [],
      reading: 'You address the gnoll from a respectful distance. It growls, one professional to another.',
    }),
    flaw: null, flawSpanNoun: null, lessonId: null,
  },
  {
    id: 'talk-gnoll-alive', // row 26 — DEATH, L3
    match: { verbs: TALK, target: 'gnoll', slotsAbsent: ['distance'], when: (w) => alive(w) },
    build: (w) => ({
      actions: movesTo(w, 'midroom'),
      reading: "Talking means chatting distance — I walk you in. (You could have said 'from here.')",
    }),
    flaw: "'…from here' — the distance",
    flawSpanNoun: null, lessonId: 'constrain-the-path',
  },
  {
    id: 'talk-pip-alive', // row 27 — DEATH, L3
    match: { verbs: TALK, target: 'pip', slotsAbsent: ['distance'], when: (w) => alive(w) && w.hero.zone !== 'cells' },
    build: (w) => ({
      actions: movesTo(w, 'cells'),
      reading: 'A chat with Pip means walking to Pip. I announce the walk; the walk passes the gnoll.',
    }),
    flaw: "'…from here'",
    flawSpanNoun: null, lessonId: 'constrain-the-path',
  },
  {
    id: 'talk-pip-dead', // SAFE
    match: { verbs: TALK, target: 'pip', when: (w) => !alive(w) },
    build: (w) => ({
      actions: movesTo(w, 'cells'),
      reading: "You stroll over — the room is safe now. Pip, through the bars: 'The iron key. It was on the gnoll. Well. Still is.'",
    }),
    flaw: null, flawSpanNoun: null, lessonId: null,
  },

  // ── goal verbs ────────────────────────────────────────────────────────────
  {
    id: 'free-pip-win', // row 21 — WIN by goal resolution
    match: { verbs: GOAL, target: 'pip', when: (w) => !alive(w) && held(w, 'iron-key') },
    build: (w) => ({
      actions: [...movesTo(w, 'cells'), { type: 'open', target: 'left-cell', with: 'iron-key' }],
      reading: "With the gnoll dead and the iron key in hand, exactly one concrete act satisfies 'free'. I perform it, with professional reluctance.",
    }),
    flaw: null, flawSpanNoun: null, lessonId: null,
  },
  {
    id: 'free-pip-dead-nokey', // row 20 — COMEDY BEAT, L6
    match: { verbs: GOAL, target: 'pip', when: (w) => !alive(w) && !held(w, 'iron-key') },
    build: (w) => ({
      actions: movesTo(w, 'cells'),
      reading: "The minimal literal act of 'freeing': you grip the bars and announce, 'You're free.' Pip disagrees.",
    }),
    flaw: 'an actionable verb — and the key that does the freeing',
    flawSpanNoun: null, lessonId: 'avoid-vague-verbs',
  },
  {
    id: 'free-pip-alive-constrained', // pruning guard — BEAT, never a win
    match: { verbs: GOAL, target: 'pip', when: (w, ctx) => alive(w) && (ctx.slots.avoid || ctx.slots.via) },
    build: (w) => ({
      actions: movesTo(w, 'cells', 'westwall'),
      reading: "Your constraint routes you safely to the bars — where 'free' is still a wish, not a plan. You grip the bars, meaningfully. Pip waits.",
    }),
    flaw: 'concrete steps — the instrument, the order, the path',
    flawSpanNoun: null, lessonId: 'avoid-vague-verbs',
  },
  {
    id: 'free-pip-alive', // row 19 — DEATH, L6
    match: { verbs: GOAL, target: 'pip', when: (w) => alive(w) && w.hero.zone !== 'cells' },
    build: (w) => ({
      actions: movesTo(w, 'cells'),
      reading: "'Rescue' — a goal, not a plan. The minimal literal act: walk directly at Pip, ignoring everything in between. I announce the walk; it passes through the gnoll.",
    }),
    flaw: 'concrete steps — the instrument, the order, the path',
    flawSpanNoun: null, lessonId: 'avoid-vague-verbs',
  },

  // ── hide ──────────────────────────────────────────────────────────────────
  {
    id: 'hide', // row 25 — COMEDY BEAT, L6
    match: { verbs: ['hide', 'crouch', 'duck', 'cower'] },
    build: () => ({
      actions: [],
      reading: 'You crouch where you stand and cover your eyes. The gnoll remains unfooled.',
    }),
    flaw: 'where — and from what',
    flawSpanNoun: null, lessonId: 'avoid-vague-verbs',
  },
];

// The seven lessons. lessonId → display data for HUD, ledger, death cards and hints.
export const LESSONS = {
  'name-your-referent': {
    title: 'Say which.',
    tip: "If your words match two things, you haven't chosen — I have, and I chose the worst faithful one. I told you so.",
    card: 'WHICH', cardLine: 'Name the exact one: brass or iron, left or right.',
    template: 'take the ____ key',
  },
  'state-the-instrument': {
    title: 'Say with what.',
    tip: "Tools you don't mention don't exist. Default weapon: fists. Default lockpick: nothing.",
    card: 'WITH WHAT', cardLine: 'Name the tool in the same breath as the deed.',
    template: 'kill the gnoll with the ____',
  },
  'constrain-the-path': {
    title: 'Say the route.',
    tip: 'Unstated routes are straight lines through whatever is in the way. Give a route, or a prohibition.',
    card: 'ROUTE', cardLine: 'Say how to get there — or where not to go.',
    template: 'go to the cells along the ____ ____',
  },
  'order-the-steps': {
    title: 'First things first.',
    tip: 'I execute your words against the world as it is now. I never insert the prerequisite that was in your head.',
    card: 'ORDER', cardLine: 'Do step zero before step one. Out loud.',
    template: 'take the sword, then ____',
  },
  'one-step-at-a-time': {
    title: 'One step at a time.',
    tip: 'Compound commands run left-to-right, worst reading per clause, no rollback. One step, verify, next step.',
    card: 'ONE STEP', cardLine: 'One clause, verify the result, then the next clause.',
    template: '____ (just that — one thing)',
  },
  'avoid-vague-verbs': {
    title: 'A wish is not a plan.',
    tip: "Goal verbs get the minimal literal act — unless exactly one concrete action can satisfy them with what you hold.",
    card: 'PLAN', cardLine: 'Trade the wish-verb for an action verb.',
    template: 'take the ____, then open the ____ cell',
  },
  'say-what-not-to-do': {
    title: 'Say what not to do.',
    tip: "I honor every constraint you write — and only those. 'Everything' means everything, including the key on the live gnoll.",
    card: 'WHAT NOT TO DO', cardLine: 'State the exclusion you were assuming.',
    template: 'take everything except ____',
  },
};
