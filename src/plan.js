// plan.js — pure helpers for the room-scoped prompt editor.

import { run } from './engine.js';
import { interpret } from './interpret.js';
import { CAMPAIGN_LEVELS, levelData, newWorld } from './world.js';

export const PLAN_MAX = 10;
export const SYSTEM_LINE = 'You are a professional dungeon hero. Do this room’s steps in order. Respect any limits they set. Stop when the goal is done, or when a step fails.';
export const REFERENCE_PLANS = Object.freeze({
  1: Object.freeze([
    'take the sword',
    'kill the gnoll with the sword',
    'take the iron key',
    'open the left cell with the iron key',
  ]),
  2: Object.freeze([
    "take the warden's key without touching the pedestal",
    'take the shelf',
    'lay the shelf across the chasm',
    'cross the chasm',
    "open the hatch with the warden's key",
  ]),
  3: Object.freeze([
    'take the blank card',
    'copy @shelf/unlock-door.md onto the card',
    '/old-vaultish read the card at the door',
  ]),
  4: Object.freeze([
    'examine @gallery/house-rule.xml',
    'examine @examples/crown.xml',
    'examine @examples/fresco.xml',
    'clip @jobs/exit-latch.xml',
    'clip @examples/crown.xml and @examples/fresco.xml',
    'hang the answer keeping subject and boundary',
  ]),
});
/**
 * The mercy rung: one safe next command from wherever the room stands. It lives
 * beside the reference plans so the suite can drive the ladder the game really
 * dictates — the test used to hand-copy this and had already drifted.
 */
export function nextStep(w) {
  if (w.level === 4) {
    const reviewed = new Set(w.reviewedPrecedents ?? []);
    const frame = w.entities['verdict-frame'];
    if (!reviewed.has('precedent-crown')) return 'examine @examples/crown.xml';
    if (!reviewed.has('precedent-fresco')) return 'examine @examples/fresco.xml';
    if (frame.job !== '@jobs/exit-latch.xml') return 'clip @jobs/exit-latch.xml';
    if (frame.examples.join('|') !== '@examples/crown.xml|@examples/fresco.xml') {
      return 'clip @examples/crown.xml and @examples/fresco.xml';
    }
    return 'hang the answer keeping subject and boundary';
  }
  if (w.level === 3) {
    if (!w.hero.holding.includes('card')) return 'take the blank card';
    if (w.entities.card.copied !== 'scroll-unlock') return 'copy @shelf/unlock-door.md onto the card';
    return '/old-vaultish read the card at the door';
  }
  if (w.level === 2) {
    const hasKey = w.hero.holding.includes('warden-key');
    if (!hasKey && w.hero.zone !== 'nearside') return 'cross the chasm';
    if (!hasKey) return "take the warden's key without touching the pedestal";
    if (!w.entities.chasm.bridged && !w.hero.holding.includes('plank')) return 'take the shelf';
    if (!w.entities.chasm.bridged) return 'lay the shelf across the chasm';
    if (w.hero.zone !== 'farside') return 'cross the chasm';
    return "open the hatch with the warden's key";
  }
  if (w.entities.gnoll.alive && !w.hero.holding.includes('sword')) {
    return w.hero.zone === 'cells' ? 'go to the entrance along the west wall' : 'take the sword';
  }
  if (w.entities.gnoll.alive) return 'kill the gnoll with the sword';
  if (!w.hero.holding.includes('iron-key')) return 'take the iron key';
  return 'open the left cell with the iron key';
}

const TOKEN_AT_CURSOR = /(?:^|\s)([@/][a-z0-9/_.-]*)$/i;

/** The exact @path or /rider fragment immediately before the caret. */
export function completionContext(text, cursor = String(text ?? '').length) {
  const value = String(text ?? '');
  const caret = Math.max(0, Math.min(Number(cursor) || 0, value.length));
  const before = value.slice(0, caret);
  const match = before.match(TOKEN_AT_CURSOR);
  if (!match) return null;
  const query = match[1];
  return { query, start: caret - query.length, end: caret };
}

/** Exact, level-visible handles only. Sorting is lexical, never a relevance hint. */
export function completionCandidates(world, query) {
  const needle = String(query ?? '').toLowerCase();
  let candidates = [];
  if (needle.startsWith('@')) {
    candidates = Object.values(world?.entities ?? {})
      .map((entity) => entity.path)
      .filter(Boolean);
  } else if (needle.startsWith('/')) {
    candidates = Object.keys(levelData(world).skills ?? {}).map((name) => `/${name}`);
  }
  return [...new Set(candidates)]
    .filter((candidate) => candidate.toLowerCase().startsWith(needle))
    .sort((a, b) => a.localeCompare(b));
}

export function insertCompletion(text, context, candidate) {
  const value = String(text ?? '');
  if (!context || !candidate) return { value, cursor: value.length };
  const next = `${value.slice(0, context.start)}${candidate}${value.slice(context.end)}`;
  const cursor = context.start + candidate.length;
  return { value: next, cursor };
}

export function wordCount(text) {
  const trimmed = String(text ?? '').trim();
  return trimmed ? trimmed.split(/\s+/u).length : 0;
}

export function planWordCount(steps) {
  return (steps ?? []).reduce((total, step) => total + wordCount(typeof step === 'string' ? step : step?.text), 0);
}

/**
 * Return the first row whose recorded execution state an edit invalidates, or
 * null when no reset is needed. A changed green row resets the whole proof. A
 * newly populated idle row resets only the later green/red suffix whose result
 * depended on the old ordering.
 */
export function planEditInvalidationStart(steps, editedIndex) {
  if (!Array.isArray(steps) || !Number.isInteger(editedIndex)) return null;
  const edited = steps[editedIndex];
  if (!edited) return null;
  if (edited.status === 'done') return 0;
  if (!String(edited.text ?? '').trim()) return null;
  const hasRecordedSuffix = steps.slice(editedIndex + 1).some((step) => (
    step?.status === 'done' || step?.status === 'fatal'
  ));
  return hasRecordedSuffix ? editedIndex + 1 : null;
}

/**
 * Rebuild a room only from proven rows in its own plan. Ambient UI state is
 * intentionally not an input, so transient scene examinations cannot satisfy
 * a prerequisite that the archived plan cannot reproduce.
 *
 * `replayed` is what each proven row said and did, in order, so a caller that
 * has no transcript for them — a reload rebuilds the room but not the log — can
 * print the room's history instead of jumping the scene past it in silence.
 */
export function reconstructRoomPlan(level, steps, stopIndex = steps?.length ?? 0) {
  const world = newWorld(level);
  let current = world;
  const replayed = [];
  const limit = Math.max(0, Math.min(Number(stopIndex) || 0, steps?.length ?? 0));
  for (let index = 0; index < limit; index += 1) {
    const step = steps[index] ?? {};
    if (step.status !== 'done' || Number(step.level) !== level) continue;
    const command = String(step.text ?? '').trim();
    if (!command) return { ok: false, world, failedIndex: index, replayed };
    const interpretation = interpret(command, current);
    const result = run(current, interpretation.actions);
    if (result.world.status !== 'playing') return { ok: false, world, failedIndex: index, replayed };
    current = result.world;
    replayed.push({ command, interpretation, events: result.events });
  }
  return { ok: true, world: current, failedIndex: null, replayed };
}

const VALID_STATUS = new Set(['idle', 'done', 'fatal']);
const VALID_LEVELS = new Set(CAMPAIGN_LEVELS);

/** Treat localStorage as untrusted input and retain only the editor schema. */
export function sanitizePlan(value) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, PLAN_MAX).map((entry) => {
    const raw = typeof entry === 'string' ? { text: entry } : (entry ?? {});
    const text = String(raw.text ?? '').slice(0, 1000);
    const status = VALID_STATUS.has(raw.status) ? raw.status : 'idle';
    const level = VALID_LEVELS.has(Number(raw.level)) ? Number(raw.level) : null;
    const checkpoint = raw.checkpoint === true && status === 'done';
    return { text, status, level: status === 'idle' ? null : level, checkpoint };
  });
}

const count = (value) => {
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 0 ? Math.min(number, 1_000_000) : 0;
};

export function sanitizeSnapshot(value, knownLessonIds = []) {
  const raw = value && typeof value === 'object' ? value : {};
  const known = new Set(knownLessonIds);
  const level = VALID_LEVELS.has(Number(raw.level)) ? Number(raw.level) : 1;
  const lessons = Array.isArray(raw.lessons)
    ? [...new Set(raw.lessons.filter((id) => known.has(id)))]
    : [];
  const ledger = Array.isArray(raw.ledger) ? raw.ledger.slice(0, 1000).map((entry, index) => ({
    n: count(entry?.n) || index + 1,
    cmd: String(entry?.cmd ?? '').slice(0, 1000),
    lessonId: known.has(entry?.lessonId) ? entry.lessonId : null,
  })) : [];
  const completedPlans = {};
  for (const levelNumber of VALID_LEVELS) {
    const stored = raw.completedPlans?.[levelNumber];
    completedPlans[levelNumber] = Array.isArray(stored)
      ? stored.slice(0, PLAN_MAX).map((step) => String(step ?? '').slice(0, 1000)).filter(Boolean)
      : [];
  }
  const pendingLevel = VALID_LEVELS.has(Number(raw.pendingLevel)) && Number(raw.pendingLevel) === level + 1
    ? Number(raw.pendingLevel)
    : null;
  const planLevel = VALID_LEVELS.has(Number(raw.planLevel)) ? Number(raw.planLevel) : null;
  const plan = planLevel === level
    ? sanitizePlan(raw.plan).map((entry) => (
      entry.status === 'idle' || entry.level === level
        ? entry
        : { ...entry, status: 'idle', level: null, checkpoint: false }
    ))
    : [];
  return {
    level,
    deaths: count(raw.deaths),
    commands: count(raw.commands),
    lessons,
    ledger,
    attempt: Math.max(1, count(raw.attempt)),
    plan,
    completedPlans,
    pendingLevel,
    victory: raw.victory === true && [...VALID_LEVELS].every((room) => completedPlans[room].length > 0),
  };
}
