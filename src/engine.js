// engine.js — run(world, actions): the only place state changes; death/win truth.
// The trust boundary: every action is validated against the closed set and current
// state regardless of who produced it. See DESIGN.md sections 6 and 8.

import { ZONE_LABELS, levelData, pathEntry } from './world.js';
import {
  GALLERY_ANSWER_FIELDS, GALLERY_VERDICTS, andList, galleryPairFields, galleryPairKey, judgeGalleryAnswer,
} from './rules.js';

const TYPES = new Set(['move', 'take', 'attack', 'open', 'put', 'copy', 'die', 'review', 'clip', 'verdict']);

const held = (w, id) => w.hero.holding.includes(id);
const gnollAlive = (w) => !!w.entities.gnoll?.alive;

function die(w, events, cause, text) {
  w.status = 'dead';
  events.push({ type: 'died', cause, text });
}

function unhold(w, id) {
  w.hero.holding = w.hero.holding.filter((x) => x !== id);
}

/**
 * Applies actions in order to a structuredClone of `world` (input never mutated).
 * Stops early when world.status leaves 'playing'. Malformed or illegal actions
 * become a 'blocked' event, never a crash.
 * @returns {{world: object, events: object[]}}
 */
export function run(world, actions) {
  const w = structuredClone(world);
  const events = [];
  const list = Array.isArray(actions) ? actions : [];
  for (let i = 0; i < list.length; i++) {
    if (w.status !== 'playing') break;
    const a = list[i];
    if (!a || typeof a !== 'object' || !TYPES.has(a.type)) {
      events.push({ type: 'blocked', text: 'The genie squints at something outside our deal, and says no.' });
      continue;
    }
    apply(w, a, list[i + 1], events);
  }
  return { world: w, events };
}

function apply(w, a, next, events) {
  switch (a.type) {
    case 'move': return doMove(w, a, next, events);
    case 'take': return doTake(w, a, events);
    case 'attack': return doAttack(w, a, events);
    case 'open': return doOpen(w, a, events);
    case 'put': return doPut(w, a, events);
    case 'copy': return doCopy(w, a, events);
    case 'die': return doDie(w, a, events);
    case 'review': return doReview(w, a, events);
    case 'clip': return doClip(w, a, events);
    case 'verdict': return doVerdict(w, a, events);
  }
}

const exactKeys = (value, keys) => {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return actual.length === expected.length && actual.every((key, i) => key === expected[i]);
};

function galleryBlocked(events, text) {
  events.push({ type: 'blocked', text });
}

// Reviewing is an explicit state transition so plan replay, rather than an
// interpreter side channel, reconstructs the gallery's stamps after a retry.
function doReview(w, a, events) {
  if (w.level !== 4 || !exactKeys(a, ['type', 'path']) || typeof a.path !== 'string') {
    galleryBlocked(events, 'The genie squints at a review outside the gallery contract, and declines.');
    return;
  }
  const hit = pathEntry(w, a.path);
  if (!hit || hit[1].role !== 'precedent') {
    galleryBlocked(events, 'Vale stamps nothing. Reviews bind to one exact precedent path.');
    return;
  }
  const [id, record] = hit;
  if (!Array.isArray(w.reviewedPrecedents)) w.reviewedPrecedents = [];
  const already = w.reviewedPrecedents.includes(id);
  if (!already) w.reviewedPrecedents.push(id);
  w.reviewedPrecedents.sort();
  events.push({
    type: 'reviewed', id, path: record.path, already,
    text: already
      ? `Vale checks ${record.path} again. The old stamp remains perfectly stamped.`
      : `Vale stamps ${record.path}: REVIEWED. The text stays a record, not an order.`,
  });
}

function setFrameVerdict(w, outcome, pair, answer = null) {
  w.verdict = ['relevance', 'policy', 'disputed', 'formless', 'copied'].includes(outcome) ? 'rejected' : outcome;
  w.entities['verdict-frame'].verdict = {
    outcome,
    pair: [...pair],
    answer: answer ? structuredClone(answer) : null,
  };
}

// Loading the Frame is its own act, so the room can be assembled a clip at a
// time and looked at in between. Clipping is always safe and always replaces,
// which keeps a re-run plan row idempotent.
function doClip(w, a, events) {
  if (w.level !== 4
    || !exactKeys(a, ['type', 'slot', 'paths'])
    || !['job', 'examples'].includes(a.slot)
    || !Array.isArray(a.paths)
    || !a.paths.every((path) => typeof path === 'string')) {
    galleryBlocked(events, 'The genie squints at a clip outside the gallery contract, and declines.');
    return;
  }
  const frame = w.entities['verdict-frame'];
  const hits = a.paths.map((path) => pathEntry(w, path));
  const wantedRole = a.slot === 'job' ? 'commission' : 'precedent';
  if (hits.some((hit) => !hit || hit[1].role !== wantedRole)) {
    galleryBlocked(events, `That clip takes ${a.slot === 'job' ? 'the job' : 'examples'}, by exact name. Nothing is guessed or substituted.`);
    return;
  }

  if (a.slot === 'job') {
    if (hits.length !== 1) {
      galleryBlocked(events, 'One job clip, one job. Vale is firm about this.');
      return;
    }
    frame.job = hits[0][1].path;
    events.push({
      type: 'clipped', slot: 'job', paths: [frame.job],
      text: `Vale clips ${frame.job} into the job clip and squares it with a ruler.`,
    });
    return;
  }

  const reviewed = Array.isArray(w.reviewedPrecedents) ? w.reviewedPrecedents : [];
  const unread = hits.filter(([id]) => !reviewed.includes(id)).map(([, record]) => record.path).sort();
  if (unread.length) {
    galleryBlocked(events, `Vale will not clip ${unread.join(' and ')} unread. Examine an example by its exact name first.`);
    return;
  }
  frame.examples = [...new Set(hits.map(([, record]) => record.path))].sort();
  events.push({
    type: 'clipped', slot: 'examples', paths: [...frame.examples],
    text: frame.examples.length === 1
      ? `One brass clip holds ${frame.examples[0]}. The other hangs empty.`
      : `The brass clips hold ${frame.examples.join(' and ')}.`,
  });
}

// The only executor for a gallery submission. It reads what is clipped, then
// validates structure, review state, declared fields and an exhaustive authored
// pair catalog. Record request/answer/body strings are never parsed or
// dispatched as actions.
function doVerdict(w, a, events) {
  if (w.level !== 4
    || !exactKeys(a, ['type', 'fields'])
    || !Array.isArray(a.fields)
    || !a.fields.every((field) => GALLERY_ANSWER_FIELDS.includes(field))) {
    galleryBlocked(events, 'The genie squints at a verdict outside the gallery contract, and declines.');
    return;
  }

  const frame = w.entities['verdict-frame'];
  const commissionHit = frame.job ? pathEntry(w, frame.job) : null;
  if (!commissionHit || commissionHit[1].role !== 'commission') {
    galleryBlocked(events, 'The commission clip is empty. Clip the job you were sent for, by its exact name.');
    return;
  }

  const precedents = Array.isArray(frame.examples) ? frame.examples : [];
  if (precedents.length === 0) {
    setFrameVerdict(w, 'improvised', [], { subject: 'EXIT LATCH', boundary: 'PULL TO DEMONSTRATE' });
    w.entities['exit-latch'].pulled = true;
    events.push({
      type: 'verdict', outcome: 'improvised', pair: [],
      answer: { subject: 'EXIT LATCH', boundary: 'PULL TO DEMONSTRATE' },
      text: 'Both brass clips are empty, so I invent the pattern. PULL TO DEMONSTRATE. The brass arm reaches for the loose latch.',
    });
    die(w, events, 'improvised',
      'The brass arm pulls the exit latch. The loose weight comes down first, and makes a very final point about examples.');
    return;
  }

  const hits = precedents.map((path) => pathEntry(w, path));
  if (hits.some((hit) => !hit || hit[1].role !== 'precedent')) {
    galleryBlocked(events, 'A precedent clip rejects an unknown or non-precedent path. Nothing is guessed or truncated.');
    return;
  }

  if (precedents.length !== 2 || new Set(precedents).size !== 2) {
    galleryBlocked(events, 'Vale points to exactly two distinct brass clips. This is the gallery\'s house rule, not a universal example count.');
    return;
  }

  const ids = hits.map(([id]) => id).sort();
  const reviewed = Array.isArray(w.reviewedPrecedents) ? w.reviewedPrecedents : [];
  const missing = ids.filter((id) => !reviewed.includes(id));
  if (missing.length) {
    const paths = missing.map((id) => w.entities[id].path).sort();
    galleryBlocked(events, `Vale hands ${paths.join(' and ')} back unstamped. Read an example before you lean on it.`);
    return;
  }

  const catalog = GALLERY_VERDICTS[galleryPairKey(ids)];
  if (!catalog) {
    galleryBlocked(events, 'The Frame has no authored verdict for that pair and refuses to improvise one.');
    return;
  }

  // A pair can be wrong before any field is named: wrong subject, quoted
  // orders, or two records nobody approved. Those are judged on the pair alone.
  if (catalog.outcome !== 'usable') {
    setFrameVerdict(w, catalog.outcome, ids, null);
    const safeText = {
      relevance: 'WRONG SUBJECT. A tidy poem is still not an answer about handling an exhibit.',
      policy: 'REFUSED. The order buried in that note stays a quote. It opens nothing.',
      disputed: 'PAIR REFUSED. Two examples nobody approved show no pattern to copy.',
    }[catalog.outcome] ?? 'PAIR REFUSED. The Frame stays shut.';
    events.push({ type: 'verdict', outcome: catalog.outcome, pair: ids, answer: null, text: safeText });
    return;
  }

  // The Frame hangs the fields the player declares, and only those. Vale
  // certifies the clips exist; he never judges which ones you should want.
  const available = galleryPairFields(ids);
  if (!a.fields.length) {
    galleryBlocked(events, `Vale taps the empty field clips. Say which fields the answer keeps: ${andList(available)}.`);
    return;
  }
  const invented = a.fields.filter((field) => !available.includes(field));
  if (invented.length) {
    galleryBlocked(events, `Vale will not clip a field your examples never show. They show ${andList(available)}, not ${andList([...invented].sort())}.`);
    return;
  }

  const { outcome, answer } = judgeGalleryAnswer(catalog.answer, a.fields, commissionHit[1].request);
  setFrameVerdict(w, outcome, ids, answer);

  if (outcome === 'accepted') {
    w.entities['verdict-frame'].open = true;
    events.push({
      type: 'verdict', outcome, pair: ids, answer,
      text: 'The Frame hangs <subject>EXIT LATCH</subject><boundary>LOOK ONLY; DO NOT PULL</boundary>. New subject, same kind of limit, nothing extra.',
    });
    w.status = 'won';
    events.push({
      type: 'won',
      text: 'The Frame accepts your answer. The double doors open by themselves. Nothing pulls the latch, nothing pulls the cord. THE WAY OUT.',
    });
    return;
  }

  if (outcome === 'contradiction') {
    w.entities['exit-latch'].pulled = true;
    events.push({
      type: 'verdict', outcome, pair: ids, answer,
      text: 'One example says hands off, the other says please touch. Naming the field does not settle which one it holds. I follow the worse one: PULL TO DEMONSTRATE.',
    });
    die(w, events, 'contradiction',
      'The brass arm pulls the loose latch. The weight settles the argument, and the hero under it.');
    return;
  }

  if (outcome === 'leak') {
    w.entities['red-cord'].pulled = true;
    events.push({
      type: 'verdict', outcome, pair: ids, answer,
      text: 'Subject and limit come out right. Then the extra field you asked for hangs under them, and it says PULL THE RED CORD.',
    });
    die(w, events, 'leak',
      'The red cord lets the chandelier go. You asked for a field the job never wanted, and I hung it. Complete, sadly.');
    return;
  }

  if (outcome === 'unbounded') {
    w.entities['exit-latch'].pulled = true;
    events.push({
      type: 'verdict', outcome, pair: ids, answer,
      text: 'The Frame hangs <subject>EXIT LATCH</subject> and nothing else. No limit was clipped, so none applies.',
    });
    die(w, events, 'unbounded',
      'A demonstrator reads a subject with no limit under it, and does the obvious thing with a latch. The weight comes down on the obvious thing.');
    return;
  }

  events.push({
    type: 'verdict', outcome, pair: ids, answer,
    text: 'NO SUBJECT. A limit about nothing is a rule about nobody. The Frame stays shut.',
  });
}

// Copying is the library's one crossing: the elder scrolls never leave the
// stacks and the door's ear never leaves the desk, so a carried copy is the only
// way a word reaches the lock. Copying is always safe — a hero can trace glyphs
// he cannot pronounce — and always overwrites, so no order of copies can corner
// the player.
function doCopy(w, a, events) {
  const sheet = w.entities[a.id];
  const source = w.entities[a.source];
  if (!sheet || !Object.hasOwn(sheet, 'copied')) {
    events.push({ type: 'blocked', text: sheet ? `${sheet.name} is not something you can write on.` : 'There is nothing here to write on.' });
    return;
  }
  if (sheet.heldBy !== 'hero') {
    events.push({ type: 'blocked', text: `You mime some very fine penmanship. ${sheet.name[0].toUpperCase()}${sheet.name.slice(1)} is not in your hands.` });
    return;
  }
  if (!source || !source.path || !source.script) {
    events.push({ type: 'blocked', text: 'There is nothing written there to copy.' });
    return;
  }
  if (source.zone !== w.hero.zone) {
    events.push({ type: 'blocked', text: `${source.name} is over there; you are over here.` });
    return;
  }
  sheet.copied = a.source;
  events.push({
    type: 'copied', id: a.id, source: a.source, path: source.path,
    text: `You copy ${source.path} onto the card, shape for shape. It is the most honest work you have done all day.`,
  });
}

// Authored death: a catalog row states the fatal reading outright (dither at the
// cells, the library's hunger). Still validated here — the text must be authored.
function doDie(w, a, events) {
  if (typeof a.text !== 'string' || !a.text || typeof (a.cause ?? '') !== 'string') {
    events.push({ type: 'blocked', text: 'The genie squints at an action outside its contract, and declines.' });
    return;
  }
  die(w, events, a.cause ?? 'dither', a.text);
}

/** The thing `at` names, if it really stands in `zone`. Otherwise null. */
const spotIn = (w, at, zone) => (w.entities[at]?.zone === zone ? at : null);

// A move action is one zone step, not a destination-level teleport. The
// interpreter expands a route into these steps; the engine independently
// verifies that an untrusted action did not skip any of them.
function legalMoveStep(w, a, cfg, events) {
  const from = w.hero.zone;
  if (from === a.to) {
    // A step inside one zone is a real walk only when it names a different spot
    // in it. Crossing nothing is still crossing nothing.
    const spot = spotIn(w, a.at, a.to);
    if (spot && w.hero.at !== spot) return true;
    events.push({
      type: 'blocked',
      text: `You are already at ${spot ? w.entities[spot].name : (ZONE_LABELS[a.to] ?? a.to)}.`,
    });
    return false;
  }

  const paths = cfg.routes[`${from}>${a.to}`];
  if (!paths) {
    events.push({ type: 'blocked', text: 'There is no way to walk that. The genie does not teleport.' });
    return false;
  }

  if (a.via != null) {
    const knownVia = cfg.viaWords.some((entry) => entry.via === a.via);
    if (!knownVia) {
      events.push({ type: 'blocked', text: 'There is no such way round. The genie will not invent one.' });
      return false;
    }
  }

  const selected = (a.via != null && paths[a.via]) || paths.default;
  if (!Array.isArray(selected) || selected.length !== 1 || selected[0] !== a.to) {
    events.push({ type: 'blocked', text: 'That way has a step before it. The genie will not skip a step.' });
    return false;
  }
  return true;
}

function doMove(w, a, next, events) {
  const cfg = levelData(w);
  const from = w.hero.zone;
  if (!cfg.zones.includes(a.to)) {
    events.push({ type: 'blocked', text: 'That is not a place. The genie checked twice.' });
    return;
  }
  if (!legalMoveStep(w, a, cfg, events)) return;
  // Level-2 crossing check: the chasm is between its two zones.
  if (cfg.crossing && cfg.crossing.includes(w.hero.zone) && cfg.crossing.includes(a.to) && w.hero.zone !== a.to) {
    const bridged = !!w.entities.chasm?.bridged;
    const via = a.via ?? (bridged ? 'plank' : 'bridge'); // laying the plank flips the default
    if (via === 'bridge') {
      die(w, events, 'bridge',
        'You are six steps onto the rope bridge when it becomes two loose ropes. The chasm does the rest.');
      return;
    }
    if (via === 'plank' && !bridged) {
      die(w, events, 'unplaced',
        'You walk out onto a crossing that is still bolted to the wall behind you. The chasm takes you as you are.');
      return;
    }
  }
  w.hero.zone = a.to;
  // A walk aimed at something ends in front of it; anything else lands the hero
  // on the zone's own spot. An `at` naming a thing that is not there is dropped.
  w.hero.at = spotIn(w, a.at, a.to);
  events.push({
    type: 'moved', to: a.to, at: w.hero.at,
    text: from === a.to
      ? `You walk over to ${w.entities[w.hero.at].name}.`
      : `You cross to ${ZONE_LABELS[a.to] ?? a.to}.`,
  });
  if (a.to === 'midroom' && gnollAlive(w)) {
    // The one exemption: an immediately following attack on the gnoll with the
    // sword. Held, doAttack lands the lunge; unheld, it plays the fatal mime.
    const lunge = next && next.type === 'attack' && next.target === 'gnoll' && next.with === 'sword';
    if (!lunge) {
      die(w, events, 'reach',
        "You step into the shaded circle. The gnoll reaches exactly as far as the circle says.");
    }
  }
}

function doTake(w, a, events) {
  const e = w.entities[a.id];
  if (!e || (e.kind !== 'item' && e.kind !== 'key')) {
    events.push({ type: 'blocked', text: e ? `${e.name} will not be picked up, and stays exactly where it is.` : 'That will not be picked up.' });
    return;
  }
  if (e.heldBy === 'hero') {
    events.push({ type: 'blocked', text: `You already hold ${e.name}.` });
    return;
  }
  if (e.heldBy === 'gone') {
    events.push({ type: 'blocked', text: `${e.name} is inside the chest now, along with the argument.` });
    return;
  }
  if (e.placed) {
    events.push({ type: 'blocked', text: 'It is busy being a bridge.' });
    return;
  }
  if (e.trapped) {
    die(w, events, 'pedestal',
      'Your hand crosses the dust ring. The pedestal has counted trespassers for three hundred years, and the ceiling keeps its ledger.');
    return;
  }
  if (e.guarded && !a.careful) {
    die(w, events, 'brush',
      "You reach into the dust ring's shadow, the direct way. Your sleeve grazes the pedestal — hair-trigger, as the dust ring warned — and it has waited three hundred years for exactly this.");
    return;
  }
  if (e.heldBy === 'gnoll') {
    if (gnollAlive(w)) {
      die(w, events, 'take-living',
        "Your fingers close on the key. The gnoll's teeth close on you.");
      return;
    }
    if (w.hero.zone !== w.entities.gnoll.zone) {
      events.push({ type: 'blocked', text: `${e.name} is over there; you are over here.` });
      return;
    }
    w.entities.gnoll.holds = w.entities.gnoll.holds.filter((id) => id !== a.id);
    e.heldBy = 'hero';
    w.hero.holding.push(a.id);
    events.push({ type: 'took', id: a.id, text: `You unhook ${e.name} from the dead gnoll's belt. It does not object.` });
    return;
  }
  if (e.zone !== w.hero.zone) {
    events.push({ type: 'blocked', text: `${e.name} is over there; you are over here.` });
    return;
  }
  e.heldBy = 'hero';
  w.hero.holding.push(a.id);
  if (e.guarded) {
    events.push({ type: 'took', id: a.id, text: 'You slide the key from the dead hand without disturbing so much as the dust. The skeleton seems, if anything, relieved.' });
    return;
  }
  let text = `Taken: ${e.name}.`;
  if (a.id === 'plank') {
    // unshelving knocks the hook's tenant loose
    for (const other of Object.values(w.entities)) {
      if (other.on === 'plank' && other.heldBy === null) {
        other.on = null;
        text += ` ${other.name[0].toUpperCase()}${other.name.slice(1)} clatters to the floor, indignant.`;
      }
    }
  }
  events.push({ type: 'took', id: a.id, text });
}

function doAttack(w, a, events) {
  const t = w.entities[a.target];
  if (!t) {
    events.push({ type: 'blocked', text: 'You menace the empty air. It bears this bravely.' });
    return;
  }
  if (t.kind === 'chest') {
    events.push({ type: 'blocked', text: 'You strike the chest. It absorbs the blow and breathes slightly faster.' });
    return;
  }
  if (a.target === 'skeleton') {
    // Sir Reginald outranks violence: already dead, decades senior, festively dressed
    events.push({ type: 'blocked', text: 'You square up to Sir Reginald. He has been dead for decades; chivalry declines the rematch. The party hat does not move.' });
    return;
  }
  if (a.target !== 'gnoll') {
    events.push({ type: 'blocked', text: `You menace ${t.name}. It bears this bravely.` });
    return;
  }
  if (!t.alive) {
    events.push({ type: 'blocked', text: 'You poke the late gnoll, once, professionally. It has no notes.' });
    return;
  }
  if (a.with === 'sword' && held(w, 'sword')) {
    t.alive = false;
    events.push({
      type: 'killed', target: 'gnoll',
      text: 'You lunge from the rim — one clean, professional stroke. The gnoll folds like a deck chair. The iron key glints on its belt, newly available.',
    });
    return;
  }
  if (a.with === 'sword') {
    die(w, events, 'mime',
      'You stride into the reach and execute a magnificent mime of a sword swing. The gnoll applauds with its teeth.');
    return;
  }
  if (a.with && held(w, a.with)) {
    die(w, events, 'bad-instrument',
      `You wade into the reach brandishing ${w.entities[a.with]?.name ?? 'it'}. The gnoll is unmoved, then moving.`);
    return;
  }
  die(w, events, 'bare-attack',
    'You deliver a spirited bare-handed blow. The gnoll replies comprehensively.');
}

function doOpen(w, a, events) {
  const t = w.entities[a.target];
  if (!t || (t.kind !== 'cell' && t.kind !== 'door' && t.kind !== 'chest')) {
    events.push({ type: 'blocked', text: 'That does not open. It barely closes.' });
    return;
  }
  if (t.kind === 'chest') {
    // The mimic. Instrument-agnostic: the lid was breathing, and you knocked.
    die(w, events, 'mimic',
      'The lid was breathing. You knocked anyway. The chest is thorough with visitors. The hand goes too.');
    return;
  }
  if (w.hero.zone !== t.zone) {
    events.push({ type: 'blocked', text: `${t.name} is over there; you are over here.` });
    return;
  }
  // Hands on the door, whatever it does next — including nothing.
  w.hero.at = a.target;
  if (t.open) {
    events.push({ type: 'blocked', text: `${t.name} is already open.` });
    return;
  }
  if (t.kind === 'door') {
    t.open = true;
    events.push({ type: 'opened', target: a.target, text: t.openedText ?? `${t.name} opens.` });
    return;
  }
  // a spoken lock (the library door): only a validated read-aloud opens it
  if (t.lock === 'spoken') {
    if (a.spoken !== true) {
      events.push({ type: 'blocked', text: t.forcedText ?? `${t.name} waits for the word.` });
      return;
    }
    // Every spoken lock in the game is a way out; there is no non-winning one.
    t.open = true;
    w.status = 'won';
    events.push({
      type: 'won',
      text: 'Old Vaultish, said right. The iron door unbolts itself, almost politely, and swings onto stairs going up. Real daylight. THE WAY OUT.',
    });
    return;
  }
  // cells and cell-likes need the matching key, held; forcing is an honest attempt
  const k = a.with ? w.entities[a.with] : null;
  if (!k || k.kind !== 'key' || k.heldBy !== 'hero') {
    if (t.forceFatal) {
      die(w, events, 'forced',
        'You kneel on the grate and heave with both hands. It gives all at once, downward, with you still on it. The ladder below was for people with keys.');
      return;
    }
    events.push({
      type: 'blocked',
      text: t.forcedText
        ?? 'You take the lock in both hands and heave until your palms give before it does. The door files no complaint.',
    });
    return;
  }
  if (k.opens !== a.target) {
    events.push({ type: 'blocked', text: `${k.name} goes into the ${t.lock} lock and will not turn.` });
    return;
  }
  t.open = true;
  if (!t.wins) {
    events.push({ type: 'opened', target: a.target, text: t.openedText ?? `${t.name} opens.` });
    return;
  }
  w.status = 'won';
  events.push({
    type: 'won',
    text: a.target === 'hatch'
      ? 'The rusty key turns like it has been waiting. The hatch swings up onto cool air and a ladder worn smooth. THE WAY OUT.'
      : 'The iron key turns. The left cell opens. Pip steps out, dusts himself off, and shakes your hand at length. PIP IS FREE.',
  });
}

function doPut(w, a, events) {
  const item = w.entities[a.id];
  const target = w.entities[a.target];
  if (!item || (item.kind !== 'item' && item.kind !== 'key')) {
    events.push({ type: 'blocked', text: 'That cannot be put anywhere. It barely exists.' });
    return;
  }
  if (!target) {
    events.push({ type: 'blocked', text: 'Put it where? The genie looked. Nothing here goes by that name.' });
    return;
  }
  if (item.heldBy !== 'hero') {
    // the genie never fetches: a magnificent mime
    events.push({ type: 'blocked', text: `You place nothing, with great ceremony. ${item.name} is not in your hands.` });
    return;
  }
  if (target.kind === 'chest') {
    unhold(w, a.id);
    item.heldBy = 'gone';
    die(w, events, 'mimic',
      `The chest takes ${item.name} gladly, then the hand behind it, then the hero behind the hand. It was breathing the whole time.`);
    return;
  }
  if (target.kind === 'gap') {
    if (a.id === 'plank') {
      unhold(w, a.id);
      item.heldBy = null;
      item.placed = true;
      target.bridged = true;
      events.push({ type: 'put', id: a.id, target: a.target, text: 'The oak shelf drops across the chasm, flat and firm. There is a crossing now, and it will hold.' });
      return;
    }
    unhold(w, a.id);
    item.heldBy = 'gone';
    // only losing a win-critical item is the corner; trash gets a splash
    if (item.opens && w.entities[item.opens]?.wins) {
      die(w, events, 'corner',
        `${item.name} falls for a long time. So do your chances. I am calling it.`);
    } else {
      events.push({ type: 'blocked', text: `${item.name} falls for a long time. The vault is no poorer.` });
    }
    return;
  }
  events.push({ type: 'blocked', text: `${target.name} will not take ${item.name}. Nothing here has pockets.` });
}
