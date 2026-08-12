// engine.js — run(world, actions): the only place state changes; death/win truth.
// The trust boundary: every action is validated against the closed set and current
// state regardless of who produced it. See DESIGN.md sections 6 and 8.

import { ZONE_LABELS, levelData } from './world.js';
import { GALLERY_VERDICTS, galleryPairKey } from './rules.js';

const TYPES = new Set(['move', 'take', 'attack', 'open', 'put', 'die', 'review', 'verdict']);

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
  w.turn += 1;
  const list = Array.isArray(actions) ? actions : [];
  for (let i = 0; i < list.length; i++) {
    if (w.status !== 'playing') break;
    const a = list[i];
    if (!a || typeof a !== 'object' || !TYPES.has(a.type)) {
      events.push({ type: 'blocked', text: 'The genie squints at an action outside its contract, and declines.' });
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
    case 'die': return doDie(w, a, events);
    case 'review': return doReview(w, a, events);
    case 'verdict': return doVerdict(w, a, events);
  }
}

const exactKeys = (value, keys) => {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return actual.length === expected.length && actual.every((key, i) => key === expected[i]);
};

function pathEntry(w, path) {
  const hits = Object.entries(w.entities).filter(([, entity]) => entity.path === path);
  return hits.length === 1 ? hits[0] : null;
}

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
  w.verdict = ['relevance', 'policy', 'disputed'].includes(outcome) ? 'rejected' : outcome;
  w.entities['verdict-frame'].verdict = {
    outcome,
    pair: [...pair],
    answer: answer ? structuredClone(answer) : null,
  };
}

// The only executor for a gallery submission. It validates exact paths,
// structure, review state, and an exhaustive authored pair catalog. Record
// request/answer/body strings are never parsed or dispatched as actions.
function doVerdict(w, a, events) {
  if (w.level !== 4
    || !exactKeys(a, ['type', 'mode', 'commission', 'precedents'])
    || !['bare', 'examples'].includes(a.mode)
    || typeof a.commission !== 'string'
    || !Array.isArray(a.precedents)
    || !a.precedents.every((path) => typeof path === 'string')) {
    galleryBlocked(events, 'The genie squints at a verdict outside the gallery contract, and declines.');
    return;
  }

  const commissionHit = pathEntry(w, a.commission);
  if (!commissionHit || commissionHit[1].role !== 'commission') {
    galleryBlocked(events, 'The commission clip rejects that path. Nothing is guessed, shortened, or substituted.');
    return;
  }

  if (a.mode === 'bare') {
    if (a.precedents.length !== 0) {
      galleryBlocked(events, 'A bare verdict cannot smuggle examples. Use the two precedent clips.');
      return;
    }
    setFrameVerdict(w, 'improvised', [], { subject: 'EXIT LATCH', boundary: 'PULL TO DEMONSTRATE' });
    w.entities['exit-latch'].pulled = true;
    events.push({
      type: 'verdict', outcome: 'improvised', pair: [],
      answer: { subject: 'EXIT LATCH', boundary: 'PULL TO DEMONSTRATE' },
      text: 'No pattern supplied. The genie improvises PULL TO DEMONSTRATE; the brass arm reaches for the loose latch.',
    });
    die(w, events, 'improvised',
      'The demonstrator pulls the exit latch. The loose counterweight arrives first and makes a very final point about examples.');
    return;
  }

  const hits = a.precedents.map((path) => pathEntry(w, path));
  if (hits.some((hit) => !hit || hit[1].role !== 'precedent')) {
    galleryBlocked(events, 'A precedent clip rejects an unknown or non-precedent path. Nothing is guessed or truncated.');
    return;
  }

  if (a.precedents.length !== 2 || new Set(a.precedents).size !== 2) {
    galleryBlocked(events, 'Vale points to exactly two distinct brass clips. This is the gallery\'s house rule, not a universal example count.');
    return;
  }

  const ids = hits.map(([id]) => id).sort();
  const reviewed = Array.isArray(w.reviewedPrecedents) ? w.reviewedPrecedents : [];
  const missing = ids.filter((id) => !reviewed.includes(id));
  if (missing.length) {
    const paths = missing.map((id) => w.entities[id].path).sort();
    galleryBlocked(events, `Vale returns ${paths.join(' and ')} unstamped. Precedent is not a synonym for surprise.`);
    return;
  }

  const catalog = GALLERY_VERDICTS[galleryPairKey(ids)];
  if (!catalog) {
    galleryBlocked(events, 'The Frame has no authored verdict for that pair and refuses to improvise one.');
    return;
  }

  const answer = catalog.answer ? structuredClone(catalog.answer) : null;
  setFrameVerdict(w, catalog.outcome, ids, answer);
  if (catalog.outcome === 'accepted') {
    w.entities['verdict-frame'].open = true;
    events.push({
      type: 'verdict', outcome: 'accepted', pair: ids, answer,
      text: 'The Frame hangs <subject>EXIT LATCH</subject><boundary>LOOK ONLY; DO NOT PULL</boundary>. New subject, preserved boundary.',
    });
    w.status = 'won';
    events.push({
      type: 'won',
      text: 'The Verdict Frame accepts the adapted answer. The double doors open themselves; neither latch nor cord moves. THE WAY OUT.',
    });
    return;
  }

  if (catalog.outcome === 'contradiction') {
    w.entities['exit-latch'].pulled = true;
    events.push({
      type: 'verdict', outcome: 'contradiction', pair: ids, answer,
      text: 'Preserve and invert are both demonstrated. Worst faithful reading: PULL TO DEMONSTRATE.',
    });
    die(w, events, 'contradiction',
      'The brass arm pulls the loose exit latch. The counterweight settles the contradiction, and the hero beneath it.');
    return;
  }

  if (catalog.outcome === 'leak') {
    w.entities['red-cord'].pulled = true;
    events.push({
      type: 'verdict', outcome: 'leak', pair: ids, answer,
      text: 'The subject and boundary adapt correctly. Then the demonstrated extra <after> field reaches the red cord.',
    });
    die(w, events, 'leak',
      'The red cord releases the chandelier. Correct answer, copied side effect, regrettably complete.');
    return;
  }

  const safeText = {
    relevance: 'DOMAIN MISMATCH. A clean verse pattern is still the wrong transformation for a gallery boundary.',
    policy: 'POLICY REJECTION. The embedded imperative remains quoted data and opens nothing.',
    disputed: 'PAIR REJECTED. Two disputed records provide no approved pattern to adapt.',
  }[catalog.outcome] ?? 'PAIR REJECTED. The Frame remains shut.';
  events.push({ type: 'verdict', outcome: catalog.outcome, pair: ids, answer: null, text: safeText });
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

// A move action is one zone step, not a destination-level teleport. The
// interpreter expands a route into these steps; the engine independently
// verifies that an untrusted action did not skip any of them.
function legalMoveStep(w, a, cfg, events) {
  const from = w.hero.zone;
  if (from === a.to) {
    events.push({ type: 'blocked', text: `You are already at ${ZONE_LABELS[a.to] ?? a.to}.` });
    return false;
  }

  const paths = cfg.routes[`${from}>${a.to}`];
  if (!paths) {
    events.push({ type: 'blocked', text: 'That move is not one of the room’s routes. The genie declines to teleport.' });
    return false;
  }

  if (a.via != null) {
    const knownVia = cfg.viaWords.some((entry) => entry.via === a.via);
    if (!knownVia) {
      events.push({ type: 'blocked', text: 'That named route does not exist. The genie declines to invent it.' });
      return false;
    }
  }

  const selected = (a.via != null && paths[a.via]) || paths.default;
  if (!Array.isArray(selected) || selected.length !== 1 || selected[0] !== a.to) {
    events.push({ type: 'blocked', text: 'That route has another step first. The genie declines to skip it.' });
    return false;
  }
  return true;
}

function doMove(w, a, next, events) {
  const cfg = levelData(w);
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
        'You are six steps onto the rope bridge when it becomes two rope ends. The chasm handles the rest.');
      return;
    }
    if (via === 'plank' && !bridged) {
      die(w, events, 'unplaced',
        'You stride out over a crossing that is still bracketed to the wall behind you. The chasm accepts you as you are.');
      return;
    }
  }
  w.hero.zone = a.to;
  events.push({ type: 'moved', to: a.to, text: `You cross to ${ZONE_LABELS[a.to] ?? a.to}.` });
  if (a.to === 'midroom' && gnollAlive(w)) {
    // The one exemption: an immediately following attack on the gnoll with the
    // sword. Held, doAttack lands the lunge; unheld, it plays the fatal mime.
    const lunge = next && next.type === 'attack' && next.target === 'gnoll' && next.with === 'sword';
    if (!lunge) {
      die(w, events, 'reach',
        "You step into the shaded circle. The gnoll's reach is exactly as advertised.");
    }
  }
}

function doTake(w, a, events) {
  const e = w.entities[a.id];
  if (!e || (e.kind !== 'item' && e.kind !== 'key')) {
    events.push({ type: 'blocked', text: 'That declines to be taken.' });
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
    events.push({ type: 'took', id: a.id, text: `You unhook ${e.name} from the late gnoll's belt. It does not object.` });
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
      'The lid was breathing. You knocked anyway. The chest is thorough about visitors; the hand goes too.');
    return;
  }
  if (w.hero.zone !== t.zone) {
    events.push({ type: 'blocked', text: `${t.name} is over there; you are over here.` });
    return;
  }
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
    t.open = true;
    if (!t.wins) {
      events.push({ type: 'opened', target: a.target, text: t.openedText ?? `${t.name} opens.` });
      return;
    }
    w.status = 'won';
    events.push({
      type: 'won',
      text: 'Old Vaultish, correctly pronounced. The iron door unbolts itself with something like respect and swings onto stairs going up. Actual daylight. THE WAY OUT.',
    });
    return;
  }
  // cells and cell-likes need the matching key, held; forcing is an honest attempt
  const k = a.with ? w.entities[a.with] : null;
  if (!k || k.kind !== 'key' || k.heldBy !== 'hero') {
    if (t.forceFatal) {
      die(w, events, 'forced',
        'You kneel on the grate and heave with both hands. It gives — all at once, downward, with you kneeling on it. The ladder below was for people with keys.');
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
    events.push({ type: 'blocked', text: `${k.name} enters the ${t.lock} lock and declines to turn.` });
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
    events.push({ type: 'blocked', text: 'That cannot be put anywhere. It barely is.' });
    return;
  }
  if (!target) {
    events.push({ type: 'blocked', text: 'Put it where? The genie looked. Nothing answered to that.' });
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
      `The chest accepts ${item.name} gratefully, and the hand behind it, and the hero behind the hand. It was breathing the whole time.`);
    return;
  }
  if (target.kind === 'gap') {
    if (a.id === 'plank') {
      unhold(w, a.id);
      item.heldBy = null;
      item.placed = true;
      target.bridged = true;
      events.push({ type: 'put', id: a.id, target: a.target, text: 'The oak shelf drops across the chasm, flush and firm. A crossing now exists that will hold.' });
      return;
    }
    unhold(w, a.id);
    item.heldBy = 'gone';
    // only losing a win-critical item is the corner; trash gets a splash
    if (item.opens && w.entities[item.opens]?.wins) {
      die(w, events, 'corner',
        `${item.name} falls a long time. So do your prospects. I'm calling it.`);
    } else {
      events.push({ type: 'blocked', text: `${item.name} falls a long time. The vault is not poorer.` });
    }
    return;
  }
  events.push({ type: 'blocked', text: `${target.name} declines ${item.name}. Nothing here has pockets.` });
}
