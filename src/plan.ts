// plan.ts — pure helpers for the room-scoped prompt editor.

import { run } from './engine.js';
import { interpret } from './interpret.js';
import { CAMPAIGN_LEVELS, MAIN_LEVELS, levelData, newWorld } from './world.js';
import type {
  CampaignLevel,
  EngineEvent,
  Interpretation,
  WorldState,
} from './model.js';

type PlanStatus = 'idle' | 'done' | 'fatal';

export interface PlanStep {
  text: string;
  status: PlanStatus;
  level: CampaignLevel | null;
  checkpoint: boolean;
}

export interface CompletionContext {
  query: string;
  start: number;
  end: number;
}

export interface ReplayedStep {
  command: string;
  interpretation: Interpretation;
  events: EngineEvent[];
}

export interface SavedLedgerEntry {
  n: number;
  cmd: string;
  lessonId: string | null;
  /** The room it happened in, so a later room can remember it. Null on old saves. */
  level: CampaignLevel | null;
}

export interface SessionSnapshot {
  level: CampaignLevel;
  deaths: number;
  commands: number;
  lessons: string[];
  ledger: SavedLedgerEntry[];
  attempt: number;
  plan: PlanStep[];
  completedPlans: Record<CampaignLevel, string[]>;
  pendingLevel: CampaignLevel | null;
  victory: boolean;
  /** The two "house rule, said once" notes: once per save, not once per reload. */
  worstAnnounced: boolean;
  anticAnnounced: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function arrayValues(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

function scalarText(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean'
    || typeof value === 'bigint' || typeof value === 'symbol') return String(value);
  return '';
}

function campaignLevel(value: unknown): CampaignLevel | null {
  const number = Number(value);
  switch (number) {
    case 1:
    case 2:
    case 3:
    case 4:
    case 5:
      return number;
    default:
      return null;
  }
}

export const PLAN_MAX = 10;
export const SYSTEM_LINE = 'You are a professional dungeon hero. Do this room’s steps in order. Respect any limits they set. Stop when the goal is done, or when a step fails.';
/**
 * The opening demo: the goal, typed as if it were a step. A true first visit
 * runs this line before the player has written anything, and the death it earns
 * is not billed. It is ROOM_GOALS[1] verbatim; it is not ambiguous, so the
 * once-only house-rule line waits for the player's own first choice; and its
 * lesson is the opening's thesis, that a goal is not a plan.
 */
export const DEMO_PLAN: readonly string[] = Object.freeze(['free Pip']);

export type VictoryKind = 'main' | 'wing';

/** The victory a cleared room ends: the campaign after its last room, the wing after its, or none. */
export function victoryAfter(level: CampaignLevel): VictoryKind | null {
  if (level === MAIN_LEVELS.at(-1)) return 'main';
  if (level === CAMPAIGN_LEVELS.at(-1)) return 'wing';
  return null;
}

/**
 * The victory card a restored session should reopen, if it was standing on one.
 * A saved `victory` means the campaign is cleared and stays true all through
 * the wing, so the card comes back only on the room it belongs to, and only
 * when no next room is pending behind an interstitial.
 */
export function victoryCardAtBoot(snapshot: SessionSnapshot): VictoryKind | null {
  if (!snapshot.victory || snapshot.pendingLevel) return null;
  const archived = (rooms: readonly CampaignLevel[]): boolean =>
    rooms.every((room) => snapshot.completedPlans[room].length > 0);
  if (snapshot.level === CAMPAIGN_LEVELS.at(-1) && archived(CAMPAIGN_LEVELS)) return 'wing';
  if (snapshot.level === MAIN_LEVELS.at(-1) && archived(MAIN_LEVELS)) return 'main';
  return null;
}

/** The lessons only the wing teaches. The campaign's victory card names them. */
export const WING_LESSON_IDS: readonly string[] = Object.freeze([
  'show-pattern', 'curate-precedents', 'brief-the-blind',
]);
export const REFERENCE_PLANS: Readonly<Record<CampaignLevel, readonly string[]>> = Object.freeze({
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
  5: Object.freeze([
    "examine the gardener's board",
    'send the first scout to the north gate along the hedge to hang on the gate rope and hold the bar up',
    'go to the north gate along the hedge',
    'open the north gate',
  ]),
});
/**
 * The mercy rung: one safe next command from wherever the room stands. It lives
 * beside the reference plans so the suite can drive the ladder the game really
 * dictates — the test used to hand-copy this and had already drifted.
 */
export function nextStep(w: WorldState): string {
  // The garden's mercy has to spend a scout, because the garden has no path out
  // that does not. Nothing holds the north gate's bar up but weight left hanging
  // on its rope, and a hero cannot be that weight and walk under the bar too. At
  // the mercy rung the room has already been paid for twelve times over.
  if (w.level === 5) {
    const holding = w.report?.hold === 'north-gate';
    // Standing out past the end of the hedge with the bar down: the wall walk is
    // already drawn, and the only safe thing left is the walk back into cover.
    if (!holding && w.hero.zone === 'farend') return 'go to the hedge walk';
    // The rack stands at the gatehouse and a brief is handed over by hand, so
    // the errand can only ever be given from there.
    if (!holding && w.hero.zone !== 'gatehouse') return 'go to the gatehouse along the hedge';
    // Unnamed on purpose: the next figure still in the rack, whichever that is.
    if (!holding) return 'send a scout to the north gate along the hedge to hang on the gate rope and hold it';
    if (w.hero.zone !== 'farend') return 'go to the north gate along the hedge';
    return 'open the north gate';
  }
  if (w.level === 4) {
    const reviewed = new Set(w.reviewedPrecedents ?? []);
    const frame = w.entities['verdict-frame'];
    if (!reviewed.has('precedent-crown')) return 'examine @examples/crown.xml';
    if (!reviewed.has('precedent-fresco')) return 'examine @examples/fresco.xml';
    if (frame?.job !== '@jobs/exit-latch.xml') return 'clip @jobs/exit-latch.xml';
    if ((frame.examples ?? []).join('|') !== '@examples/crown.xml|@examples/fresco.xml') {
      return 'clip @examples/crown.xml and @examples/fresco.xml';
    }
    return 'hang the answer keeping subject and boundary';
  }
  if (w.level === 3) {
    if (!w.hero.holding.includes('card')) return 'take the blank card';
    if (w.entities.card?.copied !== 'scroll-unlock') return 'copy @shelf/unlock-door.md onto the card';
    return '/old-vaultish read the card at the door';
  }
  if (w.level === 2) {
    const hasKey = w.hero.holding.includes('warden-key');
    if (!hasKey && w.hero.zone !== 'nearside') return 'cross the chasm';
    if (!hasKey) return "take the warden's key without touching the pedestal";
    if (!w.entities.chasm?.bridged && !w.hero.holding.includes('plank')) return 'take the shelf';
    if (!w.entities.chasm?.bridged) return 'lay the shelf across the chasm';
    if (w.hero.zone !== 'farside') return 'cross the chasm';
    return "open the hatch with the warden's key";
  }
  if (w.entities.gnoll?.alive && !w.hero.holding.includes('sword')) {
    return w.hero.zone === 'cells' ? 'go to the entrance along the west wall' : 'take the sword';
  }
  if (w.entities.gnoll?.alive) return 'kill the gnoll with the sword';
  if (!w.hero.holding.includes('iron-key')) return 'take the iron key';
  return 'open the left cell with the iron key';
}

const TOKEN_AT_CURSOR = /(?:^|\s)([@/][a-z0-9/_.-]*)$/i;

/** The exact @path or /rider fragment immediately before the caret. */
export function completionContext(
  text: string | null | undefined,
  cursor: unknown = scalarText(text).length,
): CompletionContext | null {
  const value = scalarText(text);
  const caret = Math.max(0, Math.min(Number(cursor) || 0, value.length));
  const before = value.slice(0, caret);
  const match = before.match(TOKEN_AT_CURSOR);
  if (!match) return null;
  const query = match[1];
  if (!query) return null;
  return { query, start: caret - query.length, end: caret };
}

/** Exact, level-visible handles only. Sorting is lexical, never a relevance hint. */
export function completionCandidates(world: WorldState, query: string | null | undefined): string[] {
  const needle = scalarText(query).toLowerCase();
  let candidates: string[] = [];
  if (needle.startsWith('@')) {
    candidates = Object.values(world.entities)
      .map((entity) => entity.path)
      .filter((path): path is string => typeof path === 'string' && path.length > 0);
  } else if (needle.startsWith('/')) {
    candidates = Object.keys(levelData(world).skills ?? {}).map((name) => `/${name}`);
  }
  return [...new Set(candidates)]
    .filter((candidate) => candidate.toLowerCase().startsWith(needle))
    .sort((a, b) => a.localeCompare(b));
}

export function insertCompletion(
  text: string | null | undefined,
  context: CompletionContext | null | undefined,
  candidate: string | null | undefined,
): { value: string; cursor: number } {
  const value = scalarText(text);
  if (!context || !candidate) return { value, cursor: value.length };
  const next = `${value.slice(0, context.start)}${candidate}${value.slice(context.end)}`;
  const cursor = context.start + candidate.length;
  return { value: next, cursor };
}

export function wordCount(text: string | null | undefined): number {
  const trimmed = scalarText(text).trim();
  return trimmed ? trimmed.split(/\s+/u).length : 0;
}

export function planWordCount(steps: readonly unknown[] | null | undefined): number {
  return (steps ?? []).reduce<number>((total, step) => (
    total + wordCount(typeof step === 'string'
      ? step
      : (isRecord(step) ? scalarText(step.text) : undefined))
  ), 0);
}

/**
 * Return the first row whose recorded execution state an edit invalidates, or
 * null when no reset is needed. A changed green row resets the whole proof. A
 * newly populated idle row resets only the later green/red suffix whose result
 * depended on the old ordering.
 */
export function planEditInvalidationStart(steps: unknown, editedIndex: unknown): number | null {
  if (!Array.isArray(steps) || !Number.isInteger(editedIndex)) return null;
  const values: readonly unknown[] = steps;
  const index = Number(editedIndex);
  const edited = values[index];
  if (!isRecord(edited)) return null;
  if (edited.status === 'done') return 0;
  if (!scalarText(edited.text).trim()) return null;
  const hasRecordedSuffix = values.slice(index + 1).some((step) => (
    isRecord(step) && (step.status === 'done' || step.status === 'fatal')
  ));
  return hasRecordedSuffix ? index + 1 : null;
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
export function reconstructRoomPlan(
  level: CampaignLevel,
  steps: readonly unknown[],
  stopIndex: unknown = steps.length,
): {
  ok: boolean;
  world: WorldState;
  failedIndex: number | null;
  replayed: ReplayedStep[];
} {
  const world = newWorld(level);
  let current = world;
  const replayed: ReplayedStep[] = [];
  const limit = Math.max(0, Math.min(Number(stopIndex) || 0, steps.length));
  for (let index = 0; index < limit; index += 1) {
    const step = steps[index];
    if (!isRecord(step)) continue;
    if (step.status !== 'done' || Number(step.level) !== level) continue;
    const command = scalarText(step.text).trim();
    if (!command) return { ok: false, world, failedIndex: index, replayed };
    const interpretation: Interpretation = interpret(command, current);
    const result = run(current, interpretation.actions);
    if (result.world.status !== 'playing') return { ok: false, world, failedIndex: index, replayed };
    current = result.world;
    replayed.push({ command, interpretation, events: result.events });
  }
  return { ok: true, world: current, failedIndex: null, replayed };
}

const VALID_LEVELS = new Set(CAMPAIGN_LEVELS);

function isPlanStatus(value: unknown): value is PlanStatus {
  return value === 'idle' || value === 'done' || value === 'fatal';
}

/** Treat localStorage as untrusted input and retain only the editor schema. */
export function sanitizePlan(value: unknown): PlanStep[] {
  if (!Array.isArray(value)) return [];
  const entries: readonly unknown[] = value;
  return entries.slice(0, PLAN_MAX).map((entry): PlanStep => {
    const raw: Record<string, unknown> = typeof entry === 'string'
      ? { text: entry }
      : (isRecord(entry) ? entry : {});
    const text = scalarText(raw.text).slice(0, 1000);
    const status: PlanStatus = isPlanStatus(raw.status) ? raw.status : 'idle';
    const level = campaignLevel(raw.level);
    const checkpoint = raw.checkpoint === true && status === 'done';
    return { text, status, level: status === 'idle' ? null : level, checkpoint };
  });
}

const count = (value: unknown): number => {
  const number = Number(value);
  return Number.isSafeInteger(number) && number >= 0 ? Math.min(number, 1_000_000) : 0;
};

export function sanitizeSnapshot(
  value: unknown,
  knownLessonIds: readonly string[] = [],
): SessionSnapshot {
  const raw = isRecord(value) ? value : {};
  const known = new Set(knownLessonIds);
  const level = campaignLevel(raw.level) ?? 1;
  const lessons = Array.isArray(raw.lessons)
    ? [...new Set(raw.lessons.filter((id): id is string => typeof id === 'string' && known.has(id)))]
    : [];
  const ledger: SavedLedgerEntry[] = Array.isArray(raw.ledger)
    ? arrayValues(raw.ledger).slice(0, 1000).map((entry, index) => {
      const saved = isRecord(entry) ? entry : {};
      return {
        n: count(saved.n) || index + 1,
        cmd: scalarText(saved.cmd).slice(0, 1000),
        lessonId: typeof saved.lessonId === 'string' && known.has(saved.lessonId)
          ? saved.lessonId
          : null,
        level: campaignLevel(saved.level),
      };
    })
    : [];
  const completedPlans: Record<CampaignLevel, string[]> = {
    1: [], 2: [], 3: [], 4: [], 5: [],
  };
  const rawCompletedPlans = isRecord(raw.completedPlans) ? raw.completedPlans : {};
  for (const levelNumber of VALID_LEVELS) {
    const stored = rawCompletedPlans[levelNumber];
    completedPlans[levelNumber] = Array.isArray(stored)
      ? arrayValues(stored).slice(0, PLAN_MAX)
        .map((step) => scalarText(step).slice(0, 1000)).filter(Boolean)
      : [];
  }
  const candidatePendingLevel = campaignLevel(raw.pendingLevel);
  const pendingLevel = candidatePendingLevel !== null && candidatePendingLevel === level + 1
    ? candidatePendingLevel
    : null;
  const planLevel = campaignLevel(raw.planLevel);
  const plan = planLevel === level
    ? sanitizePlan(raw.plan).map((entry): PlanStep => (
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
    // A saved victory is the campaign cleared: the three rooms, not the wing.
    victory: raw.victory === true && MAIN_LEVELS.every((room) => completedPlans[room].length > 0),
    worstAnnounced: raw.worstAnnounced === true,
    anticAnnounced: raw.anticAnnounced === true,
  };
}
