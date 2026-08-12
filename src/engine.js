// engine.js — run(world, actions): the only place state changes; death/win truth.
// The trust boundary: every action is validated against the closed set and current
// state regardless of who produced it. See DESIGN.md section 6, "Engine truths".

import { ZONES, ZONE_LABELS } from './world.js';

const TYPES = new Set(['move', 'take', 'attack', 'open']);

const held = (w, id) => w.hero.holding.includes(id);

function die(w, events, cause, text) {
  w.status = 'dead';
  events.push({ type: 'died', cause, text });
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
  }
}

function doMove(w, a, next, events) {
  if (!ZONES.includes(a.to)) {
    events.push({ type: 'blocked', text: 'That is not a place. The genie checked twice.' });
    return;
  }
  w.hero.zone = a.to;
  events.push({ type: 'moved', to: a.to, text: `You cross to ${ZONE_LABELS[a.to]}.` });
  if (a.to === 'midroom' && w.entities.gnoll.alive) {
    // The one exemption: an immediately following attack on the gnoll with the
    // sword. Held, doAttack lands the lunge; unheld, it plays the fatal mime.
    const lunge = next && next.type === 'attack' && next.target === 'gnoll'
      && next.with === 'sword';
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
  if (e.heldBy === 'gnoll') {
    if (w.entities.gnoll.alive) {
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
  events.push({ type: 'took', id: a.id, text: `Taken: ${e.name}.` });
}

function doAttack(w, a, events) {
  const t = w.entities[a.target];
  if (!t) {
    events.push({ type: 'blocked', text: 'You menace the empty air. It bears this bravely.' });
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
  if (!t || (t.kind !== 'cell' && t.kind !== 'door')) {
    events.push({ type: 'blocked', text: 'That does not open. It barely closes.' });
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
    events.push({ type: 'opened', target: a.target, text: 'You open the entrance door, gravely. The corridor you came from is still a corridor.' });
    return;
  }
  const k = a.with ? w.entities[a.with] : null;
  if (!k || k.kind !== 'key' || k.heldBy !== 'hero') {
    events.push({ type: 'blocked', text: 'You unlock it with nothing. Nothing happens, at length.' });
    return;
  }
  if (k.opens !== a.target) {
    events.push({ type: 'blocked', text: `${k.name} enters the ${t.lock} lock and declines to turn.` });
    return;
  }
  t.open = true;
  if (a.target === 'right-cell') {
    events.push({ type: 'opened', target: a.target, text: 'The right cell swings open. Sir Reginald clatters out in a festive heap. Rescued! Technically.' });
    return;
  }
  w.status = 'won';
  events.push({ type: 'won', text: 'The iron key turns. The left cell opens. Pip steps out, dusts himself off, and shakes your hand at length. PIP IS FREE.' });
}
