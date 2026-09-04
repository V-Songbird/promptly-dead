// engine.ts — run(world, actions): the only place state changes; death/win truth.
// The trust boundary: every action is validated against the closed set and current
// state regardless of who produced it. See DESIGN.md sections 6 and 8.

import { ZONE_LABELS, findByAlias, levelData, pathEntry, worstChoice } from './world.js';
import {
  GALLERY_VERDICTS, galleryPairFields, galleryPairKey, judgeGalleryAnswer,
} from './rules.js';
import type {
  ActionEnvelope,
  ActionType,
  ClipAction,
  EngineEvent,
  EntityRole,
  FrameEntity,
  GalleryAnswer,
  GalleryField,
  GalleryJudgmentOutcome,
  GalleryOutcome,
  GalleryPairOutcome,
  GalleryRequest,
  LevelConfig,
  PathEntry,
  RunResult,
  SendAction,
  VerdictAction,
  WorldState,
} from './model.js';

const TYPES: ReadonlySet<string> = new Set([
  'move', 'take', 'attack', 'open', 'put', 'copy', 'die', 'review', 'clip', 'verdict', 'send',
]);

// Every event type run() can emit. Written out as a Record so TypeScript refuses
// a new EngineEvent variant that is not listed, and exported so a table keyed by
// event type — the audio cues — is checked against the engine rather than
// against a list somebody copied by hand and then stopped updating.
const EVENT_TYPE_KEYS: Record<EngineEvent['type'], true> = {
  blocked: true, clipped: true, copied: true, died: true, killed: true,
  lost: true, moved: true, opened: true, put: true, reported: true,
  reviewed: true, spotted: true, took: true, verdict: true, won: true,
};
export const ENGINE_EVENT_TYPES: readonly EngineEvent['type'][] =
  Object.keys(EVENT_TYPE_KEYS) as EngineEvent['type'][];

const held = (w: WorldState, id: string): boolean => w.hero.holding.includes(id);
const gnollAlive = (w: WorldState): boolean => w.entities.gnoll?.alive === true;
const cap = (name: string): string => `${name.charAt(0).toUpperCase()}${name.slice(1)}`;

function die(w: WorldState, events: EngineEvent[], cause: string, text: string): void {
  w.status = 'dead';
  events.push({ type: 'died', cause, text });
}

// A setback, not a death. Losing a scout flips that scout's own state and says
// so; it must never call die(), because die() halts the rest of the turn and
// would silently truncate the compound command the errand was one clause of.
function lose(
  w: WorldState,
  events: EngineEvent[],
  id: string,
  reason: string,
  text: string,
  landed: string,
): void {
  const scout = w.entities[id];
  if (!scout || scout.kind !== 'scout') return;
  scout.sent = true;
  scout.lost = true;
  // Where it stopped. A lost scout is not cleared off the board any more: the
  // room draws it lying where the brief sent it, which is the only honest
  // picture of what a bad brief costs.
  scout.landed = landed;
  events.push({ type: 'lost', id, reason, text });
}

function unhold(w: WorldState, id: string): void {
  w.hero.holding = w.hero.holding.filter((x) => x !== id);
}

/**
 * Applies actions in order to a structuredClone of `world` (input never mutated).
 * Stops early when world.status leaves 'playing'. Malformed or illegal actions
 * become a 'blocked' event, never a crash.
 * @returns {{world: object, events: object[]}}
 */
export function run(world: WorldState, actions: unknown): RunResult {
  const w = structuredClone(world);
  const events: EngineEvent[] = [];
  const list: unknown[] = Array.isArray(actions) ? actions : [];
  for (let i = 0; i < list.length; i++) {
    if (w.status !== 'playing') break;
    const a = list[i];
    if (!isActionEnvelope(a)) {
      events.push({ type: 'blocked', text: 'The genie squints at something outside our deal, and says no.' });
      continue;
    }
    apply(w, a, list[i + 1], events);
    exposure(w, events);
  }
  return { world: w, events };
}

/**
 * The one zone in the campaign that is watched while the hero stands in it.
 * Arriving is free and warned; the very next action he takes there is his last,
 * whatever it was. Leaving counts as that action, so retreat is always open.
 * The zone, the warning and the death are all config data: this owns the rule,
 * never the room.
 */
function exposure(w: WorldState, events: EngineEvent[]): void {
  const ex = levelData(w).exposed;
  if (!ex) return;
  if (w.hero.zone !== ex.zone) {
    w.spotted = false;
    return;
  }
  if (w.status !== 'playing') return;
  if (w.spotted) {
    die(w, events, ex.cause, ex.text);
    return;
  }
  w.spotted = true;
  events.push({ type: 'spotted', text: ex.warning });
}

function apply(
  w: WorldState,
  a: ActionEnvelope,
  nextValue: unknown,
  events: EngineEvent[],
): void {
  const next = isActionEnvelope(nextValue) ? nextValue : undefined;
  switch (a.type) {
    case 'move': doMove(w, a, next, events); return;
    case 'take': doTake(w, a, events); return;
    case 'attack': doAttack(w, a, events); return;
    case 'open': doOpen(w, a, events); return;
    case 'put': doPut(w, a, events); return;
    case 'copy': doCopy(w, a, events); return;
    case 'die': doDie(w, a, events); return;
    case 'review': doReview(w, a, events); return;
    case 'clip': doClip(w, a, events); return;
    case 'verdict': doVerdict(w, a, events); return;
    case 'send': doSend(w, a, events); return;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isActionType(value: unknown): value is ActionType {
  return typeof value === 'string' && TYPES.has(value);
}

function isActionEnvelope(value: unknown): value is ActionEnvelope {
  return isRecord(value) && isActionType(value.type);
}

const exactKeys = (value: Record<string, unknown>, keys: readonly string[]): boolean => {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return actual.length === expected.length && actual.every((key, i) => key === expected[i]);
};

function galleryBlocked(events: EngineEvent[], text: string): void {
  events.push({ type: 'blocked', text });
}

function andList(items: readonly string[]): string {
  return items.length < 3
    ? items.join(' and ')
    : `${items.slice(0, -1).join(', ')} and ${items.at(-1) ?? ''}`;
}

function frameEntity(w: WorldState): FrameEntity | null {
  const frame = w.entities['verdict-frame'];
  return frame?.kind === 'frame' ? frame : null;
}

function pullMechanism(w: WorldState, id: string): void {
  const mechanism = w.entities[id];
  if (mechanism?.kind === 'mechanism') mechanism.pulled = true;
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isClipAction(a: ActionEnvelope): a is ActionEnvelope & ClipAction {
  return exactKeys(a, ['type', 'slot', 'paths'])
    && (a.slot === 'job' || a.slot === 'examples')
    && isStringArray(a.paths);
}

function isGalleryField(value: unknown): value is GalleryField {
  return value === 'subject' || value === 'boundary' || value === 'after';
}

function isGalleryPairOutcome(value: unknown): value is GalleryPairOutcome {
  return value === 'usable' || value === 'relevance' || value === 'policy' || value === 'disputed';
}

function isGalleryJudgmentOutcome(value: unknown): value is GalleryJudgmentOutcome {
  return value === 'accepted'
    || value === 'contradiction'
    || value === 'formless'
    || value === 'improvised'
    || value === 'leak'
    || value === 'overfit'
    || value === 'unbounded';
}

function isGalleryAnswer(value: unknown): value is GalleryAnswer {
  if (!isRecord(value)) return false;
  return Object.entries(value).every(([field, answer]) => isGalleryField(field) && typeof answer === 'string');
}

function isGalleryRequest(value: unknown): value is GalleryRequest {
  return isRecord(value) && typeof value.subject === 'string' && typeof value.boundary === 'string';
}

function isVerdictAction(a: ActionEnvelope): a is ActionEnvelope & VerdictAction {
  return exactKeys(a, ['type', 'fields'])
    && Array.isArray(a.fields)
    && a.fields.every(isGalleryField);
}

function arePathEntriesForRole(
  entries: Array<PathEntry | null>,
  role: EntityRole,
): entries is PathEntry[] {
  return entries.every((entry) => entry !== null && entry[1].role === role);
}

// Reviewing is an explicit state transition so plan replay, rather than an
// interpreter side channel, reconstructs the gallery's stamps after a retry.
function doReview(w: WorldState, a: ActionEnvelope, events: EngineEvent[]): void {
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
  const path = record.path;
  if (typeof path !== 'string') {
    galleryBlocked(events, 'Vale stamps nothing. Reviews bind to one exact precedent path.');
    return;
  }
  if (!Array.isArray(w.reviewedPrecedents)) w.reviewedPrecedents = [];
  const already = w.reviewedPrecedents.includes(id);
  if (!already) w.reviewedPrecedents.push(id);
  w.reviewedPrecedents.sort();
  events.push({
    type: 'reviewed', id, path, already,
    text: already
      ? `Vale checks ${path} again. The old stamp remains perfectly stamped.`
      : `Vale stamps ${path}: REVIEWED. The text stays a record, not an order.`,
  });
}

function setFrameVerdict(
  w: WorldState,
  outcome: GalleryOutcome,
  pair: readonly string[],
  answer: GalleryAnswer | null = null,
): void {
  w.verdict = outcome === 'relevance'
    || outcome === 'policy'
    || outcome === 'disputed'
    || outcome === 'formless'
    || outcome === 'usable'
    ? 'rejected'
    : outcome;
  const frame = frameEntity(w);
  if (!frame) return;
  frame.verdict = {
    outcome,
    pair: [...pair],
    answer: answer ? structuredClone(answer) : null,
  };
}

// Loading the Frame is its own act, so the room can be assembled a clip at a
// time and looked at in between. Clipping is always safe and always replaces,
// which keeps a re-run plan row idempotent.
function doClip(w: WorldState, a: ActionEnvelope, events: EngineEvent[]): void {
  if (w.level !== 4 || !isClipAction(a)) {
    galleryBlocked(events, 'The genie squints at a clip outside the gallery contract, and declines.');
    return;
  }
  const frame = frameEntity(w);
  if (!frame) {
    galleryBlocked(events, 'The genie squints at a clip outside the gallery contract, and declines.');
    return;
  }
  const hits = a.paths.map((path) => pathEntry(w, path));
  const wantedRole = a.slot === 'job' ? 'commission' : 'precedent';
  if (!arePathEntriesForRole(hits, wantedRole)) {
    galleryBlocked(events, `That clip takes ${a.slot === 'job' ? 'the job' : 'examples'}, by exact name. Nothing is guessed or substituted.`);
    return;
  }

  if (a.slot === 'job') {
    if (hits.length !== 1) {
      galleryBlocked(events, 'One job clip, one job. Vale is firm about this.');
      return;
    }
    const jobPath = hits[0]?.[1].path;
    if (typeof jobPath !== 'string') {
      galleryBlocked(events, 'That clip takes the job, by exact name. Nothing is guessed or substituted.');
      return;
    }
    frame.job = jobPath;
    events.push({
      type: 'clipped', slot: 'job', paths: [frame.job],
      text: `Vale clips ${frame.job} into the job clip and squares it with a ruler.`,
    });
    return;
  }

  const reviewed = Array.isArray(w.reviewedPrecedents) ? w.reviewedPrecedents : [];
  const unread = hits
    .filter(([id]) => !reviewed.includes(id))
    .flatMap(([, record]) => typeof record.path === 'string' ? [record.path] : [])
    .sort();
  if (unread.length) {
    galleryBlocked(events, `Vale will not clip ${unread.join(' and ')} unread. Examine an example by its exact name first.`);
    return;
  }
  const before = Array.isArray(frame.examples) ? frame.examples : [];
  frame.examples = [...new Set(hits.flatMap(([, record]) => (
    typeof record.path === 'string' ? [record.path] : []
  )))].sort();
  // A clip names the whole set again, so a second one swaps the first out. That
  // was the room's cruellest silence: the plaque still read EXAMPLES 1/2 and
  // nothing said which name had left. It says so now, and when a player has
  // plainly meant both it says the one shape that keeps both.
  const dropped = before.filter((path) => !frame.examples.includes(path));
  const swap = dropped.length ? `Vale takes ${andList(dropped)} back out to make room. ` : '';
  const droppedFirst = dropped[0] ?? '';
  const exampleFirst = frame.examples[0] ?? '';
  const together = dropped.length === 1 && frame.examples.length === 1
    ? ` One step names both: clip ${droppedFirst} and ${exampleFirst}.`
    : '';
  events.push({
    type: 'clipped', slot: 'examples', paths: [...frame.examples],
    text: swap + (frame.examples.length === 1
      ? `One brass clip holds ${exampleFirst}. The other hangs empty.`
      : `The brass clips hold ${frame.examples.join(' and ')}.`) + together,
  });
}

// The only executor for a gallery submission. It reads what is clipped, then
// validates structure, review state, declared fields and an exhaustive authored
// pair catalog. Record request/answer/body strings are never parsed or
// dispatched as actions.
function doVerdict(w: WorldState, a: ActionEnvelope, events: EngineEvent[]): void {
  if (w.level !== 4 || !isVerdictAction(a)) {
    galleryBlocked(events, 'The genie squints at a verdict outside the gallery contract, and declines.');
    return;
  }

  const frame = frameEntity(w);
  if (!frame) {
    galleryBlocked(events, 'The genie squints at a verdict outside the gallery contract, and declines.');
    return;
  }
  const commissionHit = frame.job ? pathEntry(w, frame.job) : null;
  if (!commissionHit || commissionHit[1].role !== 'commission') {
    galleryBlocked(events, 'The commission clip is empty. Clip the job you were sent for, by its exact name.');
    return;
  }

  const precedents = Array.isArray(frame.examples) ? frame.examples : [];
  if (precedents.length === 0) {
    setFrameVerdict(w, 'improvised', [], { subject: 'EXIT LATCH', boundary: 'PULL TO DEMONSTRATE' });
    pullMechanism(w, 'exit-latch');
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
  if (!arePathEntriesForRole(hits, 'precedent')) {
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
    const paths = missing.flatMap((id) => {
      const path = w.entities[id]?.path;
      return typeof path === 'string' ? [path] : [];
    }).sort();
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
  if (!isGalleryPairOutcome(catalog.outcome)) {
    galleryBlocked(events, 'The Frame has no authored verdict for that pair and refuses to improvise one.');
    return;
  }
  if (catalog.outcome !== 'usable') {
    setFrameVerdict(w, catalog.outcome, ids, null);
    const safeText = {
      relevance: 'WRONG SUBJECT. A tidy poem is still not an answer about handling an exhibit.',
      policy: 'REFUSED. The order buried in that note stays a quote. It opens nothing.',
      disputed: 'PAIR REFUSED. Two examples nobody approved show no pattern to copy.',
    }[catalog.outcome];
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

  const request = commissionHit[1].request;
  if (!isGalleryRequest(request)) {
    galleryBlocked(events, 'The commission clip is empty. Clip the job you were sent for, by its exact name.');
    return;
  }
  const judgment = judgeGalleryAnswer(catalog.answer, a.fields, request, catalog.overfit === true);
  if (!isGalleryJudgmentOutcome(judgment.outcome)
    || (judgment.answer !== null && !isGalleryAnswer(judgment.answer))) {
    galleryBlocked(events, 'The Frame has no authored verdict for that pair and refuses to improvise one.');
    return;
  }
  const { outcome, answer } = judgment;
  setFrameVerdict(w, outcome, ids, answer);

  if (outcome === 'accepted') {
    frame.open = true;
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
    pullMechanism(w, 'exit-latch');
    events.push({
      type: 'verdict', outcome, pair: ids, answer,
      text: 'One example says hands off, the other says please touch. Naming the field does not settle which one it holds. I follow the worse one: PULL TO DEMONSTRATE.',
    });
    die(w, events, 'contradiction',
      'The brass arm pulls the loose latch. The weight settles the argument, and the hero under it.');
    return;
  }

  if (outcome === 'overfit') {
    pullMechanism(w, 'exit-latch');
    events.push({
      type: 'verdict', outcome, pair: ids, answer,
      text: 'Two examples that agree on every word teach me that the words never change. The Frame hangs <subject>EXIT LATCH</subject><boundary>LOOK ONLY; DO NOT TOUCH</boundary>. Nobody said do not pull.',
    });
    die(w, events, 'overfit',
      'The brass arm takes DO NOT TOUCH to heart, and pulls the latch with a hook. The weight comes down on the one thing the two examples never disagreed about: you.');
    return;
  }

  if (outcome === 'leak') {
    pullMechanism(w, 'red-cord');
    events.push({
      type: 'verdict', outcome, pair: ids, answer,
      text: 'Subject and limit come out right. Then the extra field you asked for hangs under them, and it says PULL THE RED CORD.',
    });
    die(w, events, 'leak',
      'The red cord lets the chandelier go. You asked for a field the job never wanted, and I hung it. Complete, sadly.');
    return;
  }

  if (outcome === 'unbounded') {
    pullMechanism(w, 'exit-latch');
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

// The only executor for an errand. A scout carries the slate and nothing else,
// so the brief is validated here and the result is read out of the level's
// authored catalog: what a scout finds is written down in advance, never worked
// out from the words on the slate. Its destination goes through the same
// worst-faithful reading the hero's own steps get, because it is the same genie.
function doSend(w: WorldState, a: ActionEnvelope, events: EngineEvent[]): void {
  const cfg = levelData(w);
  if (!cfg.scoutFindings || !isSendAction(a, cfg)) {
    events.push({ type: 'blocked', text: 'The genie squints at an errand outside the garden contract, and declines.' });
    return;
  }

  const scout = w.entities[a.id];
  if (!scout || scout.kind !== 'scout') {
    events.push({ type: 'blocked', text: 'Nothing here runs errands but the clay scouts, and that is not one of them.' });
    return;
  }
  if (scout.sent) {
    events.push({ type: 'blocked', text: `${cap(scout.name)} has had its trip. Each of them goes once.` });
    return;
  }
  if (scout.zone !== w.hero.zone) {
    events.push({ type: 'blocked', text: `${cap(scout.name)} is over there; you are over here.` });
    return;
  }

  // The three halves of the brief, in the order the scout reads them off. None
  // of them is a hero death: the scout spends its own trip and the turn carries
  // on. `worstDirection` is where a slate that says nowhere sends it.
  if (a.to === null) {
    lose(w, events, a.id, 'nowhere',
      `${cap(scout.name)} waits for the rest of the sentence, then goes anyway. Nothing on its slate says where, so it walks straight out over the open turf. The wall walk has all afternoon. Nothing comes back.`,
      cfg.worstDirection);
    return;
  }

  // A destination is a thing by name or a place by name, in that order, and a
  // thing named loosely is picked the worst way — 'the gate' sends it to the
  // postern for exactly as long as no slate says otherwise.
  const hits = findByAlias(w, a.to);
  const target = hits.length ? worstChoice(w, hits) : (cfg.zoneNouns[a.to.toLowerCase().trim()] ?? null);
  const finding = target ? cfg.scoutFindings[target] : null;
  if (!target || !finding) {
    events.push({ type: 'blocked', text: 'There is nowhere by that name to send it, and the genie will not pick one for you.' });
    return;
  }
  if (finding.lost) {
    lose(w, events, a.id, 'open', finding.lost, target);
    return;
  }
  // The walk is part of the brief. A scout crosses the same ground the hero
  // does, and the ground does not care which of them is on it.
  if (finding.via && a.via !== finding.via) {
    lose(w, events, a.id, 'route', finding.strayed ?? finding.lost ?? '', cfg.worstDirection);
    return;
  }
  if (!a.bring.length) {
    lose(w, events, a.id, 'nothing',
      `${cap(scout.name)} gets there and stops. Nothing on its slate says what to do once it arrives, so it stands in the open and waits to be told. It is told, from the wall walk. Nothing comes back.`,
      target);
    return;
  }

  // Only what the brief asked for crosses back; the slate is the whole channel.
  // Field order is canonical, not the order the player happened to say them in,
  // so a replayed plan rebuilds the same slate byte for byte.
  const kept: Record<string, string> = {};
  const lines: string[] = [];
  let stays = false;
  for (const field of [...new Set(a.bring)].sort()) {
    const row = finding.found?.[field];
    if (!row) continue;
    kept[field] = row.value;
    lines.push(row.line);
    // An errand that is a job rather than a question ends with the scout still
    // doing it. It is off the rack for good, and it is not a failure.
    stays ||= row.stays === true;
  }
  w.report = { ...w.report, ...kept };
  scout.sent = true; // the rack is the depleting thing; a returned scout is spent too
  scout.lost ||= stays;
  scout.holding ||= stays;
  scout.landed = stays ? target : null;
  events.push({
    type: 'reported', id: a.id, target, fields: Object.keys(kept),
    text: lines.length
      ? `${cap(scout.name)} reads its slate through once, the way clay does, and goes. ${lines.join(' ')}`
      : `${cap(scout.name)} goes where you said and looks for what you named. It is not there, and its slate does not say what to do about that. It comes back with its trip spent and nothing else.`,
  });
}

function isSendAction(a: ActionEnvelope, cfg: LevelConfig): a is ActionEnvelope & SendAction {
  return exactKeys(a, ['type', 'id', 'to', 'bring', 'via'])
    && typeof a.id === 'string'
    && (a.to === null || typeof a.to === 'string')
    && (a.via === null || typeof a.via === 'string')
    && Array.isArray(a.bring)
    && a.bring.every((field) => typeof field === 'string' && cfg.scoutFields?.includes(field));
}

// Copying is the library's one crossing: the elder scrolls never leave the
// stacks and the door's ear never leaves the desk, so a carried copy is the only
// way a word reaches the lock. Copying is always safe — a hero can trace glyphs
// he cannot pronounce — and always overwrites, so no order of copies can corner
// the player.
function doCopy(w: WorldState, a: ActionEnvelope, events: EngineEvent[]): void {
  const id = typeof a.id === 'string' ? a.id : null;
  const sourceId = typeof a.source === 'string' ? a.source : null;
  const sheet = id ? w.entities[id] : undefined;
  const source = sourceId ? w.entities[sourceId] : undefined;
  if (!sheet || !Object.hasOwn(sheet, 'copied')) {
    events.push({ type: 'blocked', text: sheet ? `${sheet.name} is not something you can write on.` : 'There is nothing here to write on.' });
    return;
  }
  if (sheet.heldBy !== 'hero') {
    events.push({ type: 'blocked', text: `You mime some very fine penmanship. ${cap(sheet.name)} is not in your hands.` });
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
  if (!id || !sourceId) return;
  sheet.copied = sourceId;
  events.push({
    type: 'copied', id, source: sourceId, path: source.path,
    text: `You copy ${source.path} onto the card, shape for shape. It is the most honest work you have done all day.`,
  });
}

// Authored death: a catalog row states the fatal reading outright (dither at the
// cells, the library's hunger). Still validated here — the text must be authored.
function doDie(w: WorldState, a: ActionEnvelope, events: EngineEvent[]): void {
  const cause = a.cause;
  if (typeof a.text !== 'string' || !a.text || (cause != null && typeof cause !== 'string')) {
    events.push({ type: 'blocked', text: 'The genie squints at an action outside its contract, and declines.' });
    return;
  }
  die(w, events, typeof cause === 'string' ? cause : 'dither', a.text);
}

/** The thing `at` names, if it really stands in `zone`. Otherwise null. */
const spotIn = (w: WorldState, at: unknown, zone: unknown): string | null => (
  typeof at === 'string' && typeof zone === 'string' && w.entities[at]?.zone === zone ? at : null
);

// A move action is one zone step, not a destination-level teleport. The
// interpreter expands a route into these steps; the engine independently
// verifies that an untrusted action did not skip any of them.
function legalMoveStep(
  w: WorldState,
  a: ActionEnvelope,
  cfg: LevelConfig,
  events: EngineEvent[],
): boolean {
  if (typeof a.to !== 'string') {
    events.push({ type: 'blocked', text: 'That is not a place. The genie checked twice.' });
    return false;
  }
  const from = w.hero.zone;
  if (from === a.to) {
    // A step inside one zone is a real walk only when it names a different spot
    // in it. Crossing nothing is still crossing nothing.
    const spot = spotIn(w, a.at, a.to);
    if (spot && w.hero.at !== spot) return true;
    events.push({
      type: 'blocked',
      text: `You are already at ${spot ? w.entities[spot]?.name ?? spot : (ZONE_LABELS[a.to] ?? a.to)}.`,
    });
    return false;
  }

  const paths = cfg.routes[`${from}>${a.to}`];
  if (!paths) {
    events.push({ type: 'blocked', text: 'There is no way to walk that. The genie does not teleport.' });
    return false;
  }

  if (a.via != null) {
    if (typeof a.via !== 'string') {
      events.push({ type: 'blocked', text: 'There is no such way round. The genie will not invent one.' });
      return false;
    }
    const knownVia = cfg.viaWords.some((entry) => entry.via === a.via);
    if (!knownVia) {
      events.push({ type: 'blocked', text: 'There is no such way round. The genie will not invent one.' });
      return false;
    }
  }

  const selected = typeof a.via === 'string' ? (paths[a.via] || paths.default) : paths.default;
  if (!Array.isArray(selected) || selected.length !== 1 || selected[0] !== a.to) {
    events.push({ type: 'blocked', text: 'That way has a step before it. The genie will not skip a step.' });
    return false;
  }
  return true;
}

function doMove(
  w: WorldState,
  a: ActionEnvelope,
  next: ActionEnvelope | undefined,
  events: EngineEvent[],
): void {
  const cfg = levelData(w);
  const from = w.hero.zone;
  if (typeof a.to !== 'string' || !cfg.zones.includes(a.to)) {
    events.push({ type: 'blocked', text: 'That is not a place. The genie checked twice.' });
    return;
  }
  if (!legalMoveStep(w, a, cfg, events)) return;
  // The one entry-hazard seam: every room that kills a step authors it in
  // cfg.entryHazard, so nothing here knows a gnoll or a chasm by name. A
  // 'crossing' hazard kills on the way and the step never lands; anything else
  // lets the hero arrive first and collects him standing there. It reads `next`
  // so a room can excuse the step that is about to pay for itself.
  const hazard = cfg.entryHazard?.(w, a, next) ?? null;
  if (hazard?.when === 'crossing') {
    die(w, events, hazard.cause, hazard.text);
    return;
  }
  w.hero.zone = a.to;
  // A walk aimed at something ends in front of it; anything else lands the hero
  // on the zone's own spot. An `at` naming a thing that is not there is dropped.
  const arrivalAt = spotIn(w, a.at, a.to);
  w.hero.at = arrivalAt;
  events.push({
    type: 'moved', to: a.to, at: w.hero.at,
    text: from === a.to
      ? `You walk over to ${arrivalAt ? w.entities[arrivalAt]?.name ?? a.to : a.to}.`
      : `You cross to ${ZONE_LABELS[a.to] ?? a.to}.`,
  });
  if (hazard) die(w, events, hazard.cause, hazard.text);
}

function doTake(w: WorldState, a: ActionEnvelope, events: EngineEvent[]): void {
  if (typeof a.id !== 'string') {
    events.push({ type: 'blocked', text: 'That will not be picked up.' });
    return;
  }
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
    const gnoll = w.entities.gnoll;
    if (!gnoll || gnoll.kind !== 'monster') {
      events.push({ type: 'blocked', text: `${e.name} has lost track of what was holding it.` });
      return;
    }
    if (w.hero.zone !== gnoll.zone) {
      events.push({ type: 'blocked', text: `${e.name} is over there; you are over here.` });
      return;
    }
    gnoll.holds = (gnoll.holds ?? []).filter((id) => id !== a.id);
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
        text += ` ${cap(other.name)} clatters to the floor, indignant.`;
      }
    }
  }
  events.push({ type: 'took', id: a.id, text });
}

function doAttack(w: WorldState, a: ActionEnvelope, events: EngineEvent[]): void {
  if (typeof a.target !== 'string') {
    events.push({ type: 'blocked', text: 'You menace the empty air. It bears this bravely.' });
    return;
  }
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
  if (typeof a.with === 'string' && held(w, a.with)) {
    die(w, events, 'bad-instrument',
      `You wade into the reach brandishing ${w.entities[a.with]?.name ?? 'it'}. The gnoll is unmoved, then moving.`);
    return;
  }
  die(w, events, 'bare-attack',
    'You deliver a spirited bare-handed blow. The gnoll replies comprehensively.');
}

function doOpen(w: WorldState, a: ActionEnvelope, events: EngineEvent[]): void {
  if (typeof a.target !== 'string') {
    events.push({ type: 'blocked', text: 'That does not open. It barely closes.' });
    return;
  }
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
  // cells and cell-likes need the matching key, held; forcing is an honest attempt.
  // The one exception is a bar, which has no lock and no key. The garden's bar
  // rides a counterweight: `opener` names the rope that lifts it, and the bar is
  // up only while something is hanging on that rope. One pair of hands can haul
  // it or walk under it, never both, so the way through is a scout on the rope
  // and `report.hold` is the engine's whole record of one being there.
  const opener = !!t.opener && w.report?.hold === a.target;
  const k = typeof a.with === 'string' ? w.entities[a.with] : null;
  if (!opener) {
    if (!k || k.kind !== 'key' || k.heldBy !== 'hero') {
      if (t.forceFatal) {
        die(w, events, 'forced',
          'You kneel on the grate and heave with both hands. It gives all at once, downward, with you still on it. The ladder below was for people with keys.');
        return;
      }
      // Hauling the named rope yourself is not the same as forcing a door, and
      // it is the near miss this room is built to print.
      const hauled = !!t.opener && a.with === t.opener && w.entities[t.opener]?.zone === t.zone;
      events.push({
        type: 'blocked',
        text: (hauled ? t.hauledText : undefined)
          ?? t.forcedText
          ?? 'You take the lock in both hands and heave until your palms give before it does. The door files no complaint.',
      });
      return;
    }
    if (k.opens !== a.target) {
      events.push({ type: 'blocked', text: `${k.name} goes into the ${t.lock} lock and will not turn.` });
      return;
    }
  }
  t.open = true;
  if (!t.wins) {
    events.push({ type: 'opened', target: a.target, text: t.openedText ?? `${t.name} opens.` });
    return;
  }
  w.status = 'won';
  events.push({
    type: 'won',
    text: t.wonText ?? (a.target === 'hatch'
      ? 'The rusty key turns like it has been waiting. The hatch swings up onto cool air and a ladder worn smooth. THE WAY OUT.'
      : 'The iron key turns. The left cell opens. Pip steps out, dusts himself off, and shakes your hand at length. PIP IS FREE.'),
  });
}

function doPut(w: WorldState, a: ActionEnvelope, events: EngineEvent[]): void {
  const id = typeof a.id === 'string' ? a.id : null;
  const targetId = typeof a.target === 'string' ? a.target : null;
  const item = id ? w.entities[id] : undefined;
  const target = targetId ? w.entities[targetId] : undefined;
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
  if (!id || !targetId) return;
  if (target.kind === 'chest') {
    unhold(w, id);
    item.heldBy = 'gone';
    die(w, events, 'mimic',
      `The chest takes ${item.name} gladly, then the hand behind it, then the hero behind the hand. It was breathing the whole time.`);
    return;
  }
  if (target.kind === 'gap') {
    if (id === 'plank') {
      unhold(w, id);
      item.heldBy = null;
      item.placed = true;
      target.bridged = true;
      events.push({ type: 'put', id, target: targetId, text: 'The oak shelf drops across the chasm, flat and firm. There is a crossing now, and it will hold.' });
      return;
    }
    unhold(w, id);
    item.heldBy = 'gone';
    // only losing a win-critical item is the corner; trash gets a splash
    if (item.kind === 'key' && item.opens && w.entities[item.opens]?.wins) {
      die(w, events, 'corner',
        `${item.name} falls for a long time. So do your chances. I am calling it.`);
    } else {
      events.push({ type: 'blocked', text: `${item.name} falls for a long time. The vault is no poorer.` });
    }
    return;
  }
  events.push({ type: 'blocked', text: `${target.name} will not take ${item.name}. Nothing here has pockets.` });
}
