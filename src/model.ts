// Shared domain model. This module is type-only at runtime: game data and
// behavior continue to live in world.ts, rules.ts, interpret.ts, and engine.ts.

export type CampaignLevel = 1 | 2 | 3 | 4 | 5;
export type WorldStatus = 'playing' | 'dead' | 'won';
export type EntityHolder = 'hero' | 'gnoll' | 'gone' | null;

export type EntityKind =
  | 'cell'
  | 'chest'
  | 'door'
  | 'frame'
  | 'gap'
  | 'ghost'
  | 'item'
  | 'key'
  | 'mechanism'
  | 'monster'
  | 'occupant'
  | 'record'
  | 'scenery'
  | 'scout';

export type EntityRole =
  | 'commission'
  | 'curator'
  | 'hazard'
  | 'house-rule'
  | 'mechanism'
  | 'precedent'
  | 'registry';

export type GalleryField = 'subject' | 'boundary' | 'after';
export type GalleryAnswer = Partial<Record<GalleryField, string>>;
export interface GalleryRequest {
  subject: string;
  boundary: string;
}

export type GalleryPairOutcome = 'usable' | 'relevance' | 'policy' | 'disputed';
export type GalleryJudgmentOutcome =
  | 'accepted'
  | 'contradiction'
  | 'formless'
  | 'improvised'
  | 'leak'
  | 'overfit'
  | 'unbounded';
export type GalleryOutcome = GalleryPairOutcome | GalleryJudgmentOutcome;
export type WorldVerdict = GalleryJudgmentOutcome | 'rejected';

export interface FrameVerdict {
  outcome: GalleryOutcome;
  pair: string[];
  answer: GalleryAnswer | null;
}

interface EntityBase {
  kind: EntityKind;
  name: string;
  zone: string;
  aliases: string[];
  examine?: string;
  role?: EntityRole;
  path?: string;
  script?: string;
  body?: string;
  request?: GalleryRequest | string;
  answer?: GalleryAnswer | string;
  domain?: string;
  provenance?: string;
  trust?: 'trusted' | 'untrusted';
  heldBy?: EntityHolder;
  on?: string | null;
  placed?: boolean;
  copied?: string | null;
  guarded?: string | boolean;
  trapped?: boolean;
  open?: boolean;
  openedText?: string;
  forcedText?: string;
  // A counterweight bar answers a hauling hand differently from a shoulder: it
  // does come up, and it comes straight back down, and that is the whole room.
  hauledText?: string;
  wonText?: string;
  wins?: boolean;
  forceFatal?: boolean;
  opener?: string;
  lock?: string;
  alive?: boolean;
  holds?: string[];
  bridged?: boolean;
  mimic?: boolean;
  bricked?: boolean;
  pulled?: boolean;
  sent?: boolean;
  lost?: boolean;
  landed?: string | null;
  holding?: boolean;
  verdict?: FrameVerdict | null;
  job?: string | null;
  examples?: string[];
}

export interface MonsterEntity extends EntityBase {
  kind: 'monster';
  alive: boolean;
  holds?: string[];
}

export interface ItemEntity extends EntityBase {
  kind: 'item';
  heldBy: EntityHolder;
}

export interface KeyEntity extends EntityBase {
  kind: 'key';
  heldBy: EntityHolder;
  opens: string | null;
}

export interface CellEntity extends EntityBase {
  kind: 'cell';
  open: boolean;
  lock: string;
  wins: boolean;
}

export interface DoorEntity extends EntityBase {
  kind: 'door';
  open: boolean;
}

export interface ChestEntity extends EntityBase {
  kind: 'chest';
  open: boolean;
  mimic: boolean;
}

export interface GapEntity extends EntityBase {
  kind: 'gap';
  bridged: boolean;
}

export interface FrameEntity extends EntityBase {
  kind: 'frame';
  open: boolean;
  verdict: FrameVerdict | null;
  job: string | null;
  examples: string[];
}

export interface RecordEntity extends EntityBase {
  kind: 'record';
}

export interface ScoutEntity extends EntityBase {
  kind: 'scout';
  sent: boolean;
  lost: boolean;
  // Where it ended up, so the room can draw it there. `holding` is the one
  // errand that ends with the scout still working; every other `lost` scout is
  // lying wherever `landed` says.
  landed: string | null;
  holding: boolean;
}

export interface MechanismEntity extends EntityBase {
  kind: 'mechanism';
  pulled: boolean;
}

export interface SceneryEntity extends EntityBase {
  kind: 'scenery';
}

export interface GhostEntity extends EntityBase {
  kind: 'ghost';
}

export interface OccupantEntity extends EntityBase {
  kind: 'occupant';
}

export type Entity =
  | CellEntity
  | ChestEntity
  | DoorEntity
  | FrameEntity
  | GapEntity
  | GhostEntity
  | ItemEntity
  | KeyEntity
  | MechanismEntity
  | MonsterEntity
  | OccupantEntity
  | RecordEntity
  | SceneryEntity
  | ScoutEntity;

export type EntityMap = Record<string, Entity>;
export type PathEntry = [id: string, entity: Entity];

export interface HeroState {
  zone: string;
  at: string | null;
  holding: string[];
}

export interface WorldState {
  // Kept as number to preserve newWorld's historical behavior for an invalid
  // numeric level: config falls back to room 1 while the supplied value remains.
  level: number;
  status: WorldStatus;
  hero: HeroState;
  entities: EntityMap;
  reviewedPrecedents?: string[];
  verdict?: WorldVerdict | null;
  report?: Record<string, string> | null;
  // The garden's far end is watched while you stand in it: true once the wall
  // walk has seen the hero arrive, and false again the moment he is out of it.
  // A flag, not a count — 14.9 still holds, and the room carries no tally.
  spotted?: boolean;
}

export interface MoveAction {
  type: 'move';
  to: string;
  via?: string | null;
  at?: string | null;
}

export interface TakeAction {
  type: 'take';
  id: string;
  careful?: boolean;
}

export interface AttackAction {
  type: 'attack';
  target: string;
  with: string | null;
}

export interface OpenAction {
  type: 'open';
  target: string;
  with?: string | null;
  spoken?: boolean;
}

export interface PutAction {
  type: 'put';
  id: string;
  target: string;
}

export interface CopyAction {
  type: 'copy';
  id: string;
  source: string;
}

export interface DieAction {
  type: 'die';
  cause?: string;
  text: string;
}

export interface ReviewAction {
  type: 'review';
  path: string;
}

export interface ClipAction {
  type: 'clip';
  slot: 'job' | 'examples';
  paths: string[];
}

export interface VerdictAction {
  type: 'verdict';
  fields: GalleryField[];
}

export interface SendAction {
  type: 'send';
  id: string;
  to: string | null;
  bring: string[];
  // The route, in the same slot word the hero's own steps use. A scout walks the
  // garden the way the hero walks it, so a brief that leaves the way out of it
  // sends a clay figure across the open turf.
  via: string | null;
}

export type EngineAction =
  | AttackAction
  | ClipAction
  | CopyAction
  | DieAction
  | MoveAction
  | OpenAction
  | PutAction
  | ReviewAction
  | SendAction
  | TakeAction
  | VerdictAction;

export type ActionType = EngineAction['type'];
export type ActionEnvelope = { type: ActionType } & Record<string, unknown>;

export interface Hazard {
  when?: 'crossing';
  cause: string;
  text: string;
}

export interface RouteChoices {
  default: string[];
  [via: string]: string[];
}

export type RouteTable = Record<string, RouteChoices>;

export interface ViaWord {
  re: RegExp;
  via: string;
}

export interface FallbackFlaw {
  flaw: string;
  lessonId: string;
  flawKind?: 'said' | 'evidence' | 'excess';
}

export interface ScoutFindingValue {
  value: string;
  line: string;
  // The errand is a job, not a question: the scout is still doing it, so it is
  // off the rack for good. Not a failure — `lost` here means 'not coming back'.
  stays?: boolean;
}

export interface ScoutFinding {
  found?: Record<string, ScoutFindingValue>;
  lost?: string;
  // The route word the brief has to carry to reach this destination alive, and
  // what happens when it does not. Authored per destination, like everything
  // else here: the engine never works a walk out for itself.
  via?: string;
  strayed?: string;
}

export interface LevelConfig {
  zones: string[];
  routes: RouteTable;
  entities: () => EntityMap;
  zoneNouns: Record<string, string>;
  hazardTail: RegExp;
  viaWords: ViaWord[];
  lootOrder: string[];
  worstDirection: string;
  attackDefault: string;
  crossing: string[] | null;
  entryHazard?: (
    world: WorldState,
    action: ActionEnvelope,
    next: ActionEnvelope | undefined,
  ) => Hazard | null;
  // One zone that is watched while the hero stands in it. Arriving is free and
  // warned; the next action he takes there is his last. Data, so the engine
  // still owns the kill and no zone name is written into it.
  exposed?: { zone: string; cause: string; warning: string; text: string };
  look: (world: WorldState) => string;
  noSuchNoun: (noun: string) => string;
  fallbackFlaws?: Record<string, FallbackFlaw>;
  skills?: Record<string, string>;
  scoutFields?: string[];
  scoutFindings?: Record<string, ScoutFinding>;
}

export interface GalleryVerdict {
  outcome: GalleryPairOutcome;
  answer: Readonly<GalleryAnswer> | null;
  /**
   * The two examples agree on every word of the answer, so the Frame learns
   * the words as a constant instead of the shape. Set only on the pairs the
   * catalog authors that way; the engine never infers it from record prose.
   */
  overfit?: true;
}

export type EngineEvent =
  | { type: 'blocked'; text: string }
  | { type: 'clipped'; slot: 'job' | 'examples'; paths: string[]; text: string }
  | { type: 'copied'; id: string; source: string; path: string; text: string }
  | { type: 'died'; cause: string; text: string }
  | { type: 'killed'; target: string; text: string }
  | { type: 'lost'; id: string; reason: string; text: string }
  | { type: 'moved'; to: string; at: string | null; text: string }
  | { type: 'opened'; target: string; text: string }
  | { type: 'put'; id: string; target: string; text: string }
  | { type: 'reported'; id: string; target: string; fields: string[]; text: string }
  | { type: 'reviewed'; id: string; path: string; already: boolean; text: string }
  | { type: 'spotted'; text: string }
  | { type: 'took'; id: string; text: string }
  | { type: 'verdict'; outcome: GalleryOutcome; pair: string[]; answer: GalleryAnswer | null; text: string }
  | { type: 'won'; text: string };

export interface RunResult {
  world: WorldState;
  events: EngineEvent[];
}

export interface Interpretation {
  actions: EngineAction[];
  reading: string;
  flaw: string | null;
  lessonId: string | null;
  flawKind: 'said' | 'evidence' | 'excess' | null;
  flawSpan: [number, number] | null;
  ambiguous: boolean;
  antic: boolean;
  fizzle: boolean;
}

export type FlawKind = 'said' | 'evidence' | 'excess';

export interface QualifierSlots {
  instrument: string | null;
  via: string | null;
  avoid: boolean;
  avoidMode: 'touch' | 'distance' | null;
  avoidNouns: string | null;
  distance: 'here' | null;
  exclusion: string | null;
  locative: string | null;
  requireDead: boolean;
}

export type VerbClass =
  | 'antic'
  | 'attack'
  | 'copy'
  | 'goal'
  | 'hide'
  | 'invoke'
  | 'meta'
  | 'move'
  | 'open'
  | 'put'
  | 'send'
  | 'take'
  | 'talk'
  | 'wait';

interface NounMatchBase {
  alias: string;
  index: number;
}

export interface EntityNounMatch extends NounMatchBase {
  kind: 'entity';
  ids: string[];
  zone: null;
}

export interface ZoneNounMatch extends NounMatchBase {
  kind: 'zone';
  ids: string[];
  zone: string;
}

export interface AllNounMatch extends NounMatchBase {
  kind: 'all';
  ids: string[];
  zone: null;
}

export type NounMatch = EntityNounMatch | ZoneNounMatch | AllNounMatch;

export interface RuleContext {
  verb: string;
  cls: VerbClass;
  alias: string | null;
  preCount: number;
  resolvedId: string | null;
  targetZone: string | null;
  instrumentId: string | null;
  instrumentAlias: string | null;
  slots: QualifierSlots;
  pruned: boolean;
  excludedIds: string[];
  nouns: NounMatch[];
  putId: string | null;
  putTargetId: string | null;
  copySourceId: string | null;
  skill: string | null;
  pathId: string | null;
  adverb: string | null;
  clause: string;
}

export interface RuleMatch {
  verbs?: readonly string[];
  class?: VerbClass;
  noun?: string;
  target?: string | readonly string[];
  targetZone?: string;
  ambiguous?: boolean;
  instrument?: string;
  slotsPresent?: readonly (keyof QualifierSlots)[];
  slotsAbsent?: readonly (keyof QualifierSlots)[];
  when?: (world: WorldState, context: RuleContext) => unknown;
}

export interface RuleBuildResult {
  actions: EngineAction[];
  reading: string;
}

export interface CuratedRule {
  id: string;
  match: RuleMatch;
  build: (world: WorldState, context: RuleContext) => RuleBuildResult;
  flaw: string | null;
  flawSpanNoun: string | null;
  lessonId: string | null;
  flawKind?: FlawKind;
}
