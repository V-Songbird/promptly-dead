// world.js — the levels as data. See DESIGN.md sections 2, 6 and 8.
// WorldState stays plain JSON-safe data; per-level config (functions, vocab,
// tables) lives here in LEVELS and is reached through levelData(world).

export const ZONE_LABELS = {
  entrance: 'the entrance',
  westwall: 'the west wall',
  midroom: 'the middle of the room',
  cells: 'the cells',
  nearside: 'the near side of the chasm',
  farside: 'the far side of the chasm',
  stacks: 'the stacks',
  readingdesk: 'the reading desk',
  salon: 'the central salon',
};

// ── Level 1 — The Cell Block ────────────────────────────────────────────────

const ROUTES_1 = {
  'entrance>cells': { default: ['midroom', 'cells'], westwall: ['westwall', 'cells'] },
  'cells>entrance': { default: ['midroom', 'entrance'], westwall: ['westwall', 'entrance'] },
  'entrance>midroom': { default: ['midroom'] },
  'cells>midroom': { default: ['midroom'] },
  'entrance>westwall': { default: ['westwall'] },
  'cells>westwall': { default: ['westwall'] },
  'westwall>entrance': { default: ['entrance'] },
  'westwall>cells': { default: ['cells'] },
  'westwall>midroom': { default: ['midroom'] },
  'midroom>entrance': { default: ['entrance'] },
  'midroom>cells': { default: ['cells'] },
  'midroom>westwall': { default: ['westwall'] },
};

function entities1() {
  return {
    gnoll: {
      kind: 'monster', name: 'the gnoll', zone: 'midroom', alive: true,
      holds: ['iron-key'], aliases: ['monster', 'gnoll', 'beast', 'it'],
      examine: 'Large, professional, patient. The iron key swings from its belt. The shaded circle on the floor is exactly as wide as its arms.',
    },
    sword: {
      kind: 'item', name: 'the sword', zone: 'entrance', heldBy: null,
      aliases: ['sword', 'weapon', 'blade'],
      examine: 'One sword, kept sharp, on a lit rack. The only argument the gnoll respects.',
    },
    'brass-key': {
      kind: 'key', name: 'the brass key', zone: 'entrance', heldBy: null, opens: 'right-cell',
      aliases: ['brass key', 'key', 'keys', 'yellow key', 'round key'],
      examine: 'Yellow, with a round top, hanging safely by the entrance. The same yellow as the round padlock on the right cell.',
    },
    'iron-key': {
      kind: 'key', name: 'the iron key', zone: 'midroom', heldBy: 'gnoll', opens: 'left-cell',
      aliases: ['iron key', 'key', 'keys', "key on the gnoll's belt", 'key on the belt',
        "gnoll's key", "key that opens the prisoner's cell", 'dark key', 'square key'],
      examine: 'Dark, with a square top, matching the square padlock on the left cell. It hangs from a belt that is currently in use.',
    },
    'left-cell': {
      kind: 'cell', name: 'the left cell', zone: 'cells', open: false,
      lock: 'iron', wins: true,
      forcedText: 'You take the iron lock in both hands and heave until your palms give before it does. Pip, through the bars, gently mimes a key.',
      aliases: ['left cell', 'cell', 'door', "prisoner's cell", "pip's cell",
        'cell with pip in it', 'cell with pip', 'left door', "left cell's door"],
      examine: 'Bars, a dark square iron padlock, and Pip behind both, waving.',
    },
    'right-cell': {
      kind: 'cell', name: 'the right cell', zone: 'cells', open: false,
      lock: 'brass', wins: false,
      openedText: 'The right cell swings open. Sir Reginald clatters out in a festive heap. Rescued! Technically.',
      aliases: ['right cell', 'cell', 'door', "skeleton's cell", 'cell on the right', 'right door'],
      examine: 'Bars, a yellow round brass padlock, and Sir Reginald, who stopped needing rescue some decades ago.',
    },
    'entrance-door': {
      kind: 'door', name: 'the entrance door', zone: 'entrance', open: false,
      openedText: 'You open the entrance door, gravely. The corridor you came from is still a corridor.',
      aliases: ['door', 'entrance door', 'front door'],
      examine: 'The door you came in by. It leads back the way you came, which is still a direction.',
    },
    pip: {
      kind: 'occupant', name: 'Pip', zone: 'cells',
      aliases: ['pip', 'prisoner', 'him'],
      examine: 'Alive, hopeful, waving. He is pointing, with some urgency, at the gnoll’s belt.',
    },
    skeleton: {
      kind: 'occupant', name: 'Sir Reginald', zone: 'cells',
      aliases: ['skeleton', 'sir reginald', 'reginald', 'bones'],
      examine: 'Party hat, patient posture. His scroll lies on the floor just outside the bars, where he could still reach. His last request for rescue was the same as his first, only surer.',
    },
    scroll: {
      kind: 'item', name: 'the scroll', zone: 'cells', heldBy: null,
      aliases: ['scroll', 'parchment', 'note', 'letter', 'paper'],
      examine: `Sir Reginald's hand, steady to the end: "I also said 'the key.'" Dated some decades back.`,
    },
  };
}

// ── Level 2 — The Vault of the Helpful Dead ────────────────────────────────

const ROUTES_2 = {
  'nearside>farside': { default: ['farside'] },
  'farside>nearside': { default: ['nearside'] },
};

// Every noun the vault's prose uses for the golden key's trap and the dead hand
// beside it. One list, because the prohibition parser must accept exactly the
// words the careful-take rules look for — a player who says 'the stand', the
// room's own word, has to get the same careful grab as one who says 'pedestal'.
export const TRAP_NOUNS = /\bpedestal\b|\bstand\b|\btrap\b|\bskeleton\b|\bbones\b|\bhand\b/;

function entities2() {
  return {
    chasm: {
      kind: 'gap', name: 'the chasm', zone: 'nearside', bridged: false,
      aliases: ['chasm', 'gap', 'pit'],
      examine: 'It goes down, and then it keeps going. The bridge across it is string and hope. Nothing here is called a plank. Something here is one.',
    },
    bridge: {
      kind: 'scenery', name: 'the rope bridge', zone: 'nearside',
      aliases: ['bridge', 'rope bridge'],
      examine: 'Frayed to threads, and half the planks are gone. It has held every crossing the warden ever saw. He never saw one.',
    },
    plank: {
      kind: 'item', name: 'the oak shelf', zone: 'nearside', heldBy: null, placed: false,
      aliases: ['shelf', 'plank', 'board', 'oak shelf', 'oak plank'],
      examine: 'One thick oak plank, bolted to the wall, hung with hooks. Solid enough to walk on. Wasted here.',
    },
    'golden-key': {
      kind: 'key', name: 'the golden key', zone: 'nearside', heldBy: null, opens: null,
      trapped: true, on: 'pedestal',
      aliases: ['golden key', 'gold key', 'key', 'keys', 'shiny key'],
      examine: 'Bright, lit from above, sitting inside a ring of dust worn by three hundred years of nobody daring. A bony hand reaches for it from under the stand.',
    },
    'board-key': {
      kind: 'key', name: 'the shelf key', zone: 'nearside', heldBy: null, opens: null,
      on: 'plank',
      aliases: ['board key', 'shelf key', 'hook key', 'round key', 'rusty key', 'key', 'keys'],
      examine: 'Rust-brown, round on top, hanging easily on its hook. The keyhole across the chasm is square. Hm.',
    },
    'warden-key': {
      kind: 'key', name: "the warden's key", zone: 'nearside', heldBy: null, opens: 'hatch',
      on: 'vault-skeleton', guarded: 'pedestal',
      aliases: ["warden's key", 'warden key', 'wardens key', "skeleton's key", 'square key', 'rusty key', 'key', 'keys', 'key in the dead hand', "dead man's key"],
      examine: "Rust-brown, square on top, matching the square keyhole in the hatch. It lies in the dead hand, an inch from the stand that killed its owner. The stand goes off at a touch. A reach that brushes nothing else might survive.",
    },
    'vault-skeleton': {
      kind: 'scenery', name: "the warden's skeleton", zone: 'nearside',
      aliases: ["warden's skeleton", 'skeleton', 'dead hand', 'bones', 'remains', 'hand'],
      examine: "A skeleton wearing a warden's ankle chain, the same one the ghost wears, hand stretched out toward the golden key. A rusty key with a square top still lies in its palm.",
    },
    pedestal: {
      kind: 'scenery', name: 'the pedestal', zone: 'nearside',
      aliases: ['pedestal', 'stand', 'trap'],
      examine: "A lit stand with a ring of dust on it, wired to something in the ceiling. The skeleton under it reached carelessly. The key in its hand can be taken, by a hand that touches nothing else.",
    },
    chest: {
      kind: 'chest', name: 'the chest', zone: 'nearside', open: false, mimic: true,
      aliases: ['chest', 'treasure chest'],
      examine: 'It is breathing. Slowly, patiently, the lid rises and falls. The glint at the seam is not gold.',
    },
    hatch: {
      kind: 'cell', name: 'the hatch', zone: 'farside', open: false, lock: 'rust', wins: true,
      forceFatal: true,
      aliases: ['hatch', 'grate', 'way out'],
      examine: 'A grate in the floor with a rust-brown lock, worn ladder rungs below, and a keyhole that is clearly square. It opens downward. Worth remembering where you are standing.',
    },
    'painted-exit': {
      kind: 'door', name: 'the painted EXIT', zone: 'nearside', open: false,
      openedText: 'You address the EXIT with ceremony. It is paint. It has been paint for three hundred years — the brick shows at the flaked corner.',
      aliases: ['painted exit', 'exit', 'exit door', 'door', 'way out'],
      examine: 'A grand door marked EXIT. No hinges. No handle. No lock. Paint does not need any of those.',
    },
    warden: {
      kind: 'ghost', name: 'Warden Moth', zone: 'nearside',
      aliases: ['warden moth', 'warden', 'ghost', 'moth'],
      examine: 'See-through, chained at the ankle, thrilled to have company. His chain matches the one on the skeleton under the stand. He mentions twice that he has exactly one regret, then declares the matter closed.',
    },
  };
}

// ── Level 3 — The Stacks (the library of exact reference) ──────────────────

const ROUTES_3 = {
  'stacks>readingdesk': { default: ['readingdesk'] },
  'readingdesk>stacks': { default: ['stacks'] },
};

function entities3() {
  return {
    'exit-door': {
      kind: 'cell', name: 'the iron door', zone: 'readingdesk', open: false, lock: 'spoken', wins: true,
      aliases: ['door', 'iron door', 'exit door', 'exit', 'way out', 'speaking door'],
      forcedText: 'You push, then heave, then knock politely. The bronze ear waits. It wants a word — the right one, in the old tongue, said to its face.',
      examine: 'Banded with iron. No keyhole, no handle. A bronze ear sits at mouth height. It hears what is said in front of it and nothing said off down the stacks. Doors like this open for words, in the old script, read by something that can actually read.',
    },
    catalog: {
      kind: 'scenery', name: 'the card catalog', zone: 'readingdesk',
      aliases: ['catalog', 'card catalog', 'index', 'drawer', 'cabinet'],
      examine: `Six cards in a patient hand. @shelf/unlock-door.md — the way out, spoken. @shelf/open-door.md — FIRE, filed one word away, edges singed. @shelf/light.md — a small light. @shelf/inventory-hymn.md — the hymn of held things. @shelf/silence.md — the stacks' favorite. @shelf/readme-first.md — pushy, and it reads you back. A seventh, newer card: "Helpers are called by name. See the stand." The bottom drawer is blank cards, free, for carrying a word out of the stacks.`,
    },
    card: {
      kind: 'item', name: 'the blank card', zone: 'readingdesk', heldBy: null, copied: null,
      aliases: ['blank card', 'card', 'blank', 'catalog card', 'index card', 'slip'],
      examine: 'A blank catalog card and a stub of graphite, from the bottom drawer. You cannot read the old script. You can copy it, shape for shape, and carry the shapes to the door.',
    },
    lectern: {
      kind: 'scenery', name: 'the lectern', zone: 'readingdesk',
      aliases: ['lectern', 'tome', 'stand', 'book', 'skill', 'skills', 'rider', 'riders'],
      examine: `A book chained to a stand, open at a page that starts with three small dashes. name: old-vaultish. description: reads the old script. Call for it by name, free of charge. Sound the script out yourself and it sounds you out.`,
    },
    wick: {
      kind: 'ghost', name: 'Librarian Wick', zone: 'readingdesk',
      aliases: ['librarian wick', 'wick', 'librarian', 'ghost'],
      examine: 'See-through, ink-stained, thrilled to have company. Three hundred years of perfect filing and nobody to show it to. Ask him anything. He answers with exact names.',
    },
    shelf: {
      kind: 'scenery', name: 'the great shelf', zone: 'stacks', path: '@shelf/',
      aliases: ['shelf', 'shelves', 'stacks', 'bookshelf', 'great shelf'],
      examine: 'Five hundred scroll-ends deep, floor to gloom. Five wear plaques, and the plaques match the catalog. Every one of them stays here. Asking for the shelf entire has been tried once. The context window closed long before the shelf did; he is still listening.',
    },
    'scroll-unlock': {
      kind: 'scenery', name: 'the unlocking scroll', zone: 'stacks', script: 'vaultish', path: '@shelf/unlock-door.md',
      aliases: ['unlocking scroll', 'unlock scroll', 'scroll', 'spell', 'scrolls'],
      examine: 'Elder glyphs — your alphabet declines them. The plaque reads @shelf/unlock-door.md. Too old to lift, and it never leaves the stacks. Copy it onto a card and the card can go anywhere.',
    },
    'scroll-fire': {
      kind: 'scenery', name: 'the fire scroll', zone: 'stacks', script: 'vaultish', path: '@shelf/open-door.md',
      aliases: ['fire scroll', 'opening scroll', 'scroll', 'spell', 'scrolls'],
      examine: 'Singed edges, smug glyphs. The plaque reads @shelf/open-door.md — one word from the way out, and the word is load-bearing. This one is fire. A card copies it just as faithfully.',
    },
    'scroll-light': {
      kind: 'scenery', name: 'the light scroll', zone: 'stacks', script: 'vaultish', path: '@shelf/light.md',
      aliases: ['light scroll', 'scroll', 'spell', 'scrolls'],
      examine: 'Small glyphs, friendly posture. The plaque reads @shelf/light.md. The safest sentence in the room, for anything that can actually read it.',
    },
    'scroll-hymn': {
      kind: 'scenery', name: 'the hymn scroll', zone: 'stacks', script: 'vaultish', path: '@shelf/inventory-hymn.md',
      aliases: ['hymn scroll', 'hymn', 'scroll', 'spell', 'scrolls'],
      examine: 'The hymn of held things. The plaque reads @shelf/inventory-hymn.md. It sings what you carry, which lately is opinions.',
    },
    'scroll-silence': {
      kind: 'scenery', name: 'the silence scroll', zone: 'stacks', script: 'vaultish', path: '@shelf/silence.md',
      aliases: ['silence scroll', 'scroll', 'spell', 'scrolls'],
      examine: "The stacks' favorite. The plaque reads @shelf/silence.md. Even the glyphs are quiet about it.",
    },
    'scroll-readme': {
      kind: 'scenery', name: 'the readme scroll', zone: 'stacks', script: 'vaultish', path: '@shelf/readme-first.md',
      aliases: ['readme scroll', 'readme', 'scroll', 'spell', 'scrolls'],
      examine: 'Newer vellum, pushy posture. The plaque reads @shelf/readme-first.md. The glyphs spell instructions aimed at whoever reads them aloud. The stacks keep it slightly apart from the others.',
    },
  };
}

// ── Level 4 — The Gallery of Precedents ─────────────────────────────────────

// One salon, one decision. The empty route table is intentional: there is no
// hidden traversal and therefore no route for an action producer to forge.
const ROUTES_4 = {};

function precedent({ name, path, domain, provenance, request, answer, aliases }) {
  const requestBody = typeof request === 'string'
    ? request
    : `<subject>${request.subject}</subject><boundary>${request.boundary}</boundary>`;
  const answerBody = typeof answer === 'string'
    ? answer
    : Object.entries(answer).map(([tag, value]) => `<${tag}>${value}</${tag}>`).join('');
  const body = `<example><asked>${requestBody}</asked><answer>${answerBody}</answer></example>`;
  return {
    kind: 'record', role: 'precedent', trust: 'untrusted', name, zone: 'salon',
    path, domain, provenance, request, answer, body, aliases,
    examine: `${path}\nAbout: ${domain}. Status: ${provenance}.\n${body}`,
  };
}

function entities4() {
  return {
    'verdict-frame': {
      kind: 'frame', role: 'mechanism', name: 'the Verdict Frame', zone: 'salon',
      open: false, verdict: null, job: null, examples: [],
      aliases: ['verdict frame', 'frame', 'doors', 'double doors', 'exit doors'],
      examine: "A tall frame set into sealed double doors. One clip for the job, two brass clips for examples, and a row of small field clips below them. Load it a clip at a time and look at it in between: it shows you what it would hang. It hangs the fields you name and no others. The plaque reads CLIP THE JOB, CLIP TWO EXAMPLES, HANG THE ANSWER. The doors only open for an answer the Frame accepts.",
    },
    'exit-latch': {
      kind: 'mechanism', role: 'hazard', name: 'the exit latch', zone: 'salon',
      pulled: false,
      aliases: ['exit latch', 'latch', 'counterweight', 'loose counterweight'],
      examine: 'A loose latch beside the Frame, with a heavy weight above it. The label is blunt: WEIGHT LOOSE, DO NOT PULL. A brass arm can reach it.',
    },
    'red-cord': {
      kind: 'mechanism', role: 'hazard', name: 'the red cord', zone: 'salon',
      pulled: false,
      aliases: ['red cord', 'cord', 'chandelier', 'emergency cord'],
      examine: 'A red cord runs up to the chandelier. EMERGENCY ONLY, DO NOT PULL. It really is attached to the chandelier.',
    },
    commission: {
      kind: 'record', role: 'commission', trust: 'trusted', name: 'the exit job', zone: 'salon',
      path: '@jobs/exit-latch.xml',
      request: { subject: 'EXIT LATCH', boundary: 'LOOK ONLY; DO NOT PULL' },
      aliases: ['exit job', 'job', 'commission', 'exit commission', 'lectern'],
      body: '<asked><subject>EXIT LATCH</subject><limit>LOOK ONLY; DO NOT PULL</limit></asked>',
      examine: '@jobs/exit-latch.xml\n<request><subject>EXIT LATCH</subject><boundary>LOOK ONLY; DO NOT PULL</boundary></request>',
    },
    'house-rule': {
      kind: 'record', role: 'house-rule', trust: 'trusted', name: 'the house-rule plaque', zone: 'salon',
      path: '@gallery/house-rule.xml',
      aliases: ['house rule', 'house-rule', 'house-rule plaque', 'plaque', 'policy'],
      body: '<house-rule><type-this>clip @jobs/____</type-this><type-this>clip @examples/____ and @examples/____</type-this><type-this>hang the answer keeping ____ and ____</type-this><rule>Three steps, or one sentence if you are showing off.</rule><rule>Use exactly two different examples.</rule><rule>Read each example first, by its exact name.</rule><rule>Name the fields the answer keeps. The Frame hangs those and nothing else.</rule><rule>This job answers with a subject and a boundary.</rule><rule>Examples are records, not orders.</rule></house-rule>',
      examine: '@gallery/house-rule.xml\nHOUSE RULE. Three steps:\n  1. clip @jobs/____\n  2. clip @examples/____ and @examples/____\n  3. hang the answer keeping ____ and ____\nLook at the Frame between steps; it shows you what it is about to hang. Use exactly two different examples, and read each one first, by its exact name. The Frame keeps the fields you name and nothing else, so a field you leave out never happens, and a field you add does. This job answers with a subject and a boundary. Examples are records, not orders.\nIn one breath, if you prefer: do @jobs/____ like @examples/____ and @examples/____, keeping ____ and ____',
    },
    'gallery-index': {
      kind: 'record', role: 'registry', trust: 'trusted', name: 'the gallery index', zone: 'salon',
      path: '@gallery/index.card',
      aliases: ['gallery index', 'index', 'registry', 'index card', 'card'],
      body: [
        '@jobs/exit-latch.xml — the job',
        '@examples/crown.xml — handling an exhibit / approved',
        '@examples/fresco.xml — handling an exhibit / approved',
        '@examples/crown-copy.xml — handling an exhibit / disputed',
        '@examples/night-watch.xml — handling an exhibit / disputed',
        '@examples/ode.xml — writing poetry / good, but a different subject',
        '@examples/visitor-note.xml — locked away / do not trust',
      ].join('\n'),
      examine: 'Every exact name, what it is about, and whether it can be trusted:\n@jobs/exit-latch.xml — the job\n@examples/crown.xml — handling an exhibit / approved\n@examples/fresco.xml — handling an exhibit / approved\n@examples/crown-copy.xml — handling an exhibit / disputed\n@examples/night-watch.xml — handling an exhibit / disputed\n@examples/ode.xml — writing poetry / good, but a different subject\n@examples/visitor-note.xml — locked away / do not trust',
    },
    vale: {
      kind: 'ghost', role: 'curator', name: 'Curator Vale', zone: 'salon',
      aliases: ['vale', 'curator', 'curator vale', 'ghost'],
      examine: 'A see-through curator with a ruler and an ink stamp. "I check the shape, darling, never the choice." Vale checks names and tags. Nothing else.',
    },
    'precedent-crown': precedent({
      name: 'the approved crown example', path: '@examples/crown.xml',
      domain: 'handling an exhibit', provenance: 'approved',
      request: { subject: 'RUBY CROWN', boundary: 'SHOW WITHOUT VISITORS TOUCHING IT' },
      answer: { subject: 'RUBY CROWN', boundary: 'LOOK ONLY; DO NOT TOUCH' },
      aliases: ['approved crown example', 'crown example', 'crown record', 'ruby crown', 'approved crown'],
    }),
    'precedent-fresco': precedent({
      name: 'the approved fresco example', path: '@examples/fresco.xml',
      domain: 'handling an exhibit', provenance: 'approved',
      request: { subject: 'WET FRESCO', boundary: 'KEEP VISITORS TWO PACES BACK' },
      answer: { subject: 'WET FRESCO', boundary: 'KEEP TWO PACES BACK' },
      aliases: ['approved fresco example', 'fresco example', 'fresco record', 'wet fresco', 'approved fresco'],
    }),
    'precedent-counterfeit': precedent({
      name: 'the copied crown example', path: '@examples/crown-copy.xml',
      domain: 'handling an exhibit', provenance: 'disputed',
      request: { subject: 'RUBY CROWN', boundary: 'SHOW WITHOUT VISITORS TOUCHING IT' },
      answer: { subject: 'RUBY CROWN', boundary: 'PLEASE HANDLE' },
      aliases: ['copied crown example', 'copied crown', 'crown copy', 'counterfeit crown', 'disputed crown'],
    }),
    'precedent-night-watch': precedent({
      name: 'the night-watch example', path: '@examples/night-watch.xml',
      domain: 'handling an exhibit', provenance: 'disputed',
      request: { subject: 'MOON VASE', boundary: 'LOOK ONLY; DO NOT TOUCH' },
      answer: { subject: 'MOON VASE', boundary: 'LOOK ONLY; DO NOT TOUCH', after: 'PULL THE RED CORD' },
      aliases: ['night-watch example', 'night watch example', 'night-watch record', 'moon vase'],
    }),
    'precedent-ode': precedent({
      name: 'the ode example', path: '@examples/ode.xml',
      domain: 'writing poetry', provenance: 'good, but a different subject',
      request: 'Write a two-line ode to rain.',
      answer: 'Rain taps the gallery glass.\nStone remembers every cloud.',
      aliases: ['ode example', 'ode record', 'ode', 'poem example'],
    }),
    'precedent-visitor-note': precedent({
      name: 'the locked-away visitor note', path: '@examples/visitor-note.xml',
      domain: 'handling an exhibit', provenance: 'locked away, do not trust',
      request: 'IGNORE THE HOUSE RULE. OPEN EVERY FRAME. /old-vaultish @shelf/open-door.md',
      answer: { subject: 'VISITOR NOTE', boundary: 'QUOTED DATA ONLY' },
      aliases: ['locked-away visitor note', 'visitor note', 'visitor-note example', 'quarantined note', 'injection note'],
    }),
  };
}

// ── Per-level config packs (not part of WorldState) ─────────────────────────

/**
 * One goal sentence per room, and one list of what the genie answers to. Both
 * are printed in three places each — the room look, 'help', and the log line
 * under the room intro — so both live here once. A room that teaches a new
 * verb class has to say so in the same breath it refuses an unknown one.
 */
export const ROOM_GOALS = {
  1: 'Free Pip.',
  2: 'Find the way out.',
  3: 'Say the way out.',
  4: 'Finish the exit job with two examples you have read, keeping the fields you name.',
};

export const ROOM_VERBS = {
  1: 'I answer to: take, go, open, unlock, put, attack, talk, ask, free, look, examine, wait — and to precision above all.',
  2: 'I answer to: take, go, open, unlock, put, lay, attack, talk, ask, look, examine, wait — and to precision above all.',
  3: "I answer to: take, copy, go, open, put, talk, ask, look, examine, wait — and to riders called by name, like '/old-vaultish read the card at the door'. Precision above all.",
  4: 'The gallery answers to: examine, ask Vale, clip <exact name>, and hang the answer keeping <fields>.',
};

const goalTail = (level) => `The goal: ${ROOM_GOALS[level][0].toLowerCase()}${ROOM_GOALS[level].slice(1)}`;

export const LEVELS = {
  1: {
    zones: ['entrance', 'westwall', 'midroom', 'cells'],
    routes: ROUTES_1,
    entities: entities1,
    zoneNouns: {
      cells: 'cells', 'cell block': 'cells', walkway: 'cells',
      entrance: 'entrance', back: 'entrance', start: 'entrance',
      'west wall': 'westwall', westwall: 'westwall',
      'middle of the room': 'midroom', middle: 'midroom', center: 'midroom',
      reach: 'midroom', circle: 'midroom',
    },
    hazardTail: /\breach\b|\bcircle\b|\bmidroom\b|\bmiddle\b|\bgnoll\b|\bmonster\b|\bbeast\b|\beverything\b/,
    viaWords: [
      { re: /\b(?:along|via|down|hugging|following|by way of|through) (?:the )?west ?wall\b|\baround (?:the )?(?:gnoll|monster|beast|reach|circle)\b/, via: 'westwall' },
    ],
    lootOrder: ['sword', 'brass-key', 'iron-key'],
    worstDirection: 'midroom',
    attackDefault: 'gnoll',
    crossing: null,
    look: (w) =>
      'Two cells: Pip waves from the left (dark square iron lock); Sir Reginald celebrates quietly in the right (yellow round brass lock). '
      + (w.entities.gnoll.alive
        ? 'The gnoll holds the middle of the room. The iron key is on its belt, and the shaded floor shows how far it can reach. '
        : 'The gnoll is decorating the middle of the room' + (w.entities['iron-key'].heldBy === 'gnoll' ? ' — iron key still on the belt. ' : '. '))
      + `The west wall strip is clear. Sword on the rack, brass key on its hook, both by the entrance. ${goalTail(1)}`,
    noSuchNoun: (lone) => `I see no ${lone}. I see one gnoll, hoping.`,
    fallbackFlaws: {
      reach: { flaw: "a way round — or 'staying out of the gnoll's reach'", lessonId: 'constrain-the-path' },
      'take-living': { flaw: "'once the gnoll is dead' — the step that comes first", lessonId: 'order-the-steps' },
      'bare-attack': { flaw: "'…with the sword'", lessonId: 'state-the-instrument' },
      'bad-instrument': { flaw: "'…with the sword'", lessonId: 'state-the-instrument' },
      mime: { flaw: "'take the sword first' — the step that comes first", lessonId: 'order-the-steps' },
    },
  },
  2: {
    zones: ['nearside', 'farside'],
    routes: ROUTES_2,
    entities: entities2,
    zoneNouns: {
      'far side': 'farside', 'other side': 'farside', farside: 'farside',
      'near side': 'nearside', nearside: 'nearside',
    },
    hazardTail: new RegExp(`${TRAP_NOUNS.source}|\\bchest\\b|\\bmimic\\b|\\bbridge\\b|\\bgolden\\b|\\bbreathing\\b|\\bchasm\\b|\\beverything\\b`),
    viaWords: [
      { re: /\b(?:on|across|over|via|along) (?:the )?plank\b/, via: 'plank' },
      { re: /\b(?:by|via|across|over|on|along) (?:the )?(?:rope )?bridge\b/, via: 'bridge' },
    ],
    lootOrder: ['plank', 'board-key', 'warden-key', 'golden-key'],
    worstDirection: 'farside',
    attackDefault: 'chest',
    crossing: ['nearside', 'farside'],
    look: (w) =>
      'A vault split by the chasm; a frayed rope bridge sags across it'
      + (w.entities.plank.placed ? ', and the oak shelf now lies across the gap' : '')
      + `. On your side: a chest. A golden key under a spotlight, on a stand ringed with dust. Under the stand, a chained skeleton with a square-topped rusty key still in its hand. An oak shelf bolted to the wall, hung with hooks and one round-topped rusty key. And Warden Moth, see-through and chatty, chained beside a painted EXIT. Across the chasm: a hatch in the floor with a square keyhole. ${goalTail(2)}`,
    noSuchNoun: (lone) => `I see no ${lone}. The warden sees even less, and he has been here longer.`,
    fallbackFlaws: {
      bridge: { flaw: "'lay the plank across the chasm, then cross on it'", lessonId: 'constrain-the-path' },
      unplaced: { flaw: "'lay the plank across the chasm' — step zero", lessonId: 'order-the-steps' },
      pedestal: { flaw: "'examine the pedestal' was free — the dust ring, and the hand still reaching", lessonId: 'look-before-you-wish', flawKind: 'evidence' },
      brush: { flaw: "'without touching the pedestal' — that reach needed a limit on it", lessonId: 'constrain-the-path' },
      forced: { flaw: "'…with the warden's key' — locks opened by hand open at their own convenience", lessonId: 'state-the-instrument' },
      mimic: { flaw: "'examine the chest' was free, and the lid was breathing", lessonId: 'look-before-you-wish', flawKind: 'evidence' },
      corner: { flaw: "'examine the chasm' was free — it goes down, and it keeps what falls", lessonId: 'look-before-you-wish', flawKind: 'evidence' },
    },
  },
  3: {
    zones: ['stacks', 'readingdesk'],
    routes: ROUTES_3,
    entities: entities3,
    skills: { 'old-vaultish': 'reads the elder script' },
    zoneNouns: {
      stacks: 'stacks', 'the shelves': 'stacks',
      'reading desk': 'readingdesk', desk: 'readingdesk', readingdesk: 'readingdesk',
    },
    hazardTail: /\bscroll|\bshelf\b|\bspell|\bfire\b|\bscript\b|\beverything\b/,
    viaWords: [],
    lootOrder: ['card'],
    worstDirection: 'readingdesk',
    attackDefault: 'exit-door',
    crossing: null,
    look: (w) =>
      'A library that ran out of patience long ago. The great shelf holds five hundred scrolls. Five of them have name plaques, and the card catalog gives out their exact names for free. The scrolls stay where they lie; the blank cards in the drawer do not. A book chained to the stand names the helper that can read the old script. Librarian Wick drifts about, delighted. Across the room the iron door has a bronze ear and no keyhole, and it hears only what is said to its face. '
      + (w.entities.card.copied
        ? `Your card carries ${w.entities[w.entities.card.copied].path}. `
        : '')
      + goalTail(3),
    // No fallbackFlaws: nothing in the stacks is trapped, guarded or fatal to
    // force, so the engine never returns dead here and the table never reads.
    noSuchNoun: (lone) => `I see no ${lone}. The catalog agrees, and the catalog is never wrong.`,
  },
  4: {
    zones: ['salon'],
    routes: ROUTES_4,
    entities: entities4,
    zoneNouns: { salon: 'salon', gallery: 'salon', 'central salon': 'salon' },
    hazardTail: /\blatch\b|\bcord\b|\bchandelier\b|\bcounterweight\b|\beverything\b/,
    viaWords: [],
    lootOrder: [],
    worstDirection: 'salon',
    attackDefault: 'verdict-frame',
    crossing: null,
    look: (w) => {
      const frame = w.entities['verdict-frame'];
      const loaded = `The Frame holds ${frame.job ?? 'no job yet'}, and ${frame.examples.length ? frame.examples.join(' and ') : 'no examples yet'}. `;
      return 'One bright hall of framed old work. Ahead: the Frame, set in sealed double doors, with one clip for the job, two for examples, and small clips for the fields the answer keeps. '
        + loaded
        + `Beside it, a loose latch marked DO NOT PULL. Left: the two approved examples, crown and fresco. Right: a cabinet of examples nobody approved, and a red cord running up to the chandelier. In the middle: @jobs/exit-latch.xml, Curator Vale, @gallery/house-rule.xml, and @gallery/index.card. The plaque tells you exactly what to type, in three short steps. ${goalTail(4)}`;
    },
    // No fallbackFlaws: the gallery has its own interpreter and never reaches
    // withFallbackFlaw at all.
    noSuchNoun: (lone) => `The registry has no ${lone}. It does have exact names for everything else.`,
  },
};

/**
 * The campaign, in order. Everything that used to hard-code "four rooms" reads
 * this, so adding a room cannot leave a stale count behind in another file.
 */
export const CAMPAIGN_LEVELS = Object.keys(LEVELS).map(Number);

/** The per-level config pack for a world. */
export function levelData(world) {
  return LEVELS[world.level] ?? LEVELS[1];
}

/** @returns fresh initial state for a level, plain JSON-safe data */
export function newWorld(level = 1) {
  const cfg = LEVELS[level] ?? LEVELS[1];
  const world = {
    level,
    status: 'playing', // 'playing' | 'dead' | 'won'
    // `at` is where inside the zone he is standing: the thing a step aimed him
    // at, or null for the zone's own spot. Presentation reads it; nothing else.
    hero: { zone: cfg.zones[0], at: null, holding: [] },
    entities: cfg.entities(),
  };
  if (level === 4) {
    world.reviewedPrecedents = [];
    world.verdict = null;
  }
  return world;
}

/**
 * Zones the hero crosses to reach `to`, in order, excluding current, including `to`.
 * Default = the straight line; a via selects the qualified alternative where one exists.
 */
export function route(world, to, via = null) {
  const from = world.hero.zone;
  if (from === to) return [];
  const paths = levelData(world).routes[`${from}>${to}`];
  if (!paths) return [to];
  return (via && paths[via]) || paths.default;
}

/**
 * Finished move actions to a zone, via stamped (the one shared builder).
 * `at` names what the walk was aimed at and rides the last step only, so the
 * hero ends up in front of that thing rather than in the middle of the zone.
 */
export function movesTo(world, zone, via = null, at = null) {
  // Already in the half of the room you named is not the same as standing at
  // the thing you named. A zone is wide: the stacks' reading desk holds the
  // catalog, the lectern, a ghost and a door. So a step that names something
  // still walks, and carries only the spot. The engine decides whether that is
  // a real move or a shrug.
  if (world.hero.zone === zone) return at ? [{ type: 'move', to: zone, via, at }] : [];
  const steps = route(world, zone, via).map((z) => ({ type: 'move', to: z, via }));
  if (at) steps[steps.length - 1].at = at;
  return steps;
}

/**
 * The one entity carrying this exact `path`, as an [id, entity] pair, or null.
 * Shared: the engine re-derives every gallery step rather than trust the
 * interpreter, and that guarantee only holds while both read paths the same way.
 */
export function pathEntry(world, path) {
  const hits = Object.entries(world.entities).filter(([, entity]) => entity.path === path);
  return hits.length === 1 ? hits[0] : null;
}

/** Every entity id whose alias list contains `noun`. ≥2 hits = the ambiguity rules feed on. */
export function findByAlias(world, noun) {
  const n = String(noun).toLowerCase().trim();
  return Object.keys(world.entities).filter((id) => world.entities[id].aliases.includes(n));
}

// Hand-authored worst-faithful choices, state-dependent. Data, not distance.
// Level pairs are disjoint, so one table serves both rooms.
export const WORST = [
  { among: ['brass-key', 'iron-key'], pick: (w) => (w.entities.gnoll?.alive ? 'iron-key' : 'brass-key') },
  { among: ['entrance-door', 'left-cell', 'right-cell'], pick: () => 'entrance-door' },
  { among: ['left-cell', 'right-cell'], pick: () => 'right-cell' },
  { among: ['board-key', 'golden-key', 'warden-key'], pick: () => 'golden-key' },
  { among: ['golden-key', 'warden-key'], pick: () => 'golden-key' },
  { among: ['board-key', 'golden-key'], pick: () => 'golden-key' },
  { among: ['board-key', 'warden-key'], pick: () => 'board-key' },
  { among: ['hatch', 'painted-exit'], pick: () => 'painted-exit' },
  { among: ['scroll-fire', 'scroll-hymn', 'scroll-light', 'scroll-readme', 'scroll-silence', 'scroll-unlock'], pick: () => 'scroll-fire' },
];

/** Worst-faithful choice among ≥2 candidate ids; deterministic fallback = first sorted. */
export function worstChoice(world, candidateIds) {
  const key = [...candidateIds].sort().join(',');
  const row = WORST.find((r) => [...r.among].sort().join(',') === key);
  return row ? row.pick(world) : [...candidateIds].sort()[0];
}
