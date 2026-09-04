import type {
  CellEntity,
  ChestEntity,
  DoorEntity,
  EngineEvent,
  Entity,
  EntityKind,
  FrameEntity,
  GapEntity,
  GhostEntity,
  ItemEntity,
  KeyEntity,
  MechanismEntity,
  MonsterEntity,
  OccupantEntity,
  RecordEntity,
  SceneryEntity,
  ScoutEntity,
  WorldState,
} from '../src/model.js';

export function required<T>(value: T | null | undefined, context: string): T {
  if (value === null || value === undefined) throw new Error(`${context} is missing`);
  return value;
}

type MonsterId = 'archers' | 'gnoll';
type ItemId = 'card' | 'plank' | 'scroll' | 'sword';
type KeyId = 'board-key' | 'brass-key' | 'golden-key' | 'iron-key' | 'warden-key';
type CellId = 'exit-door' | 'hatch' | 'left-cell' | 'north-gate' | 'right-cell' | 'south-gate';
type DoorId = 'entrance-door' | 'painted-exit' | 'west-postern';
type ChestId = 'chest';
type GapId = 'chasm';
type FrameId = 'verdict-frame';
type GhostId = 'vale' | 'warden' | 'wick';
type MechanismId = 'exit-latch' | 'red-cord';
type OccupantId = 'pip' | 'skeleton';
type RecordId = 'commission' | 'gallery-index' | 'house-rule'
  | 'precedent-counterfeit' | 'precedent-crown' | 'precedent-fresco' | 'precedent-seal'
  | 'precedent-night-watch' | 'precedent-ode' | 'precedent-visitor-note';
type ScoutId = 'scout-1' | 'scout-2' | 'scout-3';
type SceneryId = 'bell-post' | 'board' | 'bridge' | 'catalog' | 'gate-rope'
  | 'hedge' | 'lectern' | 'pedestal' | 'rack'
  | 'scroll-fire' | 'scroll-hymn' | 'scroll-light' | 'scroll-readme'
  | 'scroll-silence' | 'scroll-unlock' | 'shelf' | 'turf' | 'vault-skeleton';

const EXPECTED_KIND: Readonly<Record<string, EntityKind>> = {
  archers: 'monster',
  gnoll: 'monster',
  card: 'item',
  plank: 'item',
  scroll: 'item',
  sword: 'item',
  'board-key': 'key',
  'brass-key': 'key',
  'golden-key': 'key',
  'iron-key': 'key',
  'warden-key': 'key',
  'exit-door': 'cell',
  hatch: 'cell',
  'left-cell': 'cell',
  'north-gate': 'cell',
  'right-cell': 'cell',
  'south-gate': 'cell',
  'entrance-door': 'door',
  'painted-exit': 'door',
  'west-postern': 'door',
  chest: 'chest',
  chasm: 'gap',
  'verdict-frame': 'frame',
  vale: 'ghost',
  warden: 'ghost',
  wick: 'ghost',
  'exit-latch': 'mechanism',
  'red-cord': 'mechanism',
  pip: 'occupant',
  skeleton: 'occupant',
  commission: 'record',
  'gallery-index': 'record',
  'house-rule': 'record',
  'precedent-counterfeit': 'record',
  'precedent-crown': 'record',
  'precedent-fresco': 'record',
  'precedent-seal': 'record',
  'precedent-night-watch': 'record',
  'precedent-ode': 'record',
  'precedent-visitor-note': 'record',
  'scout-1': 'scout',
  'scout-2': 'scout',
  'scout-3': 'scout',
  'bell-post': 'scenery',
  'gate-rope': 'scenery',
  board: 'scenery',
  bridge: 'scenery',
  catalog: 'scenery',
  hedge: 'scenery',
  lectern: 'scenery',
  pedestal: 'scenery',
  rack: 'scenery',
  'scroll-fire': 'scenery',
  'scroll-hymn': 'scenery',
  'scroll-light': 'scenery',
  'scroll-readme': 'scenery',
  'scroll-silence': 'scenery',
  'scroll-unlock': 'scenery',
  shelf: 'scenery',
  turf: 'scenery',
  'vault-skeleton': 'scenery',
};

export function entity(world: WorldState, id: MonsterId): MonsterEntity;
export function entity(world: WorldState, id: ItemId): ItemEntity;
export function entity(world: WorldState, id: KeyId): KeyEntity;
export function entity(world: WorldState, id: CellId): CellEntity;
export function entity(world: WorldState, id: DoorId): DoorEntity;
export function entity(world: WorldState, id: ChestId): ChestEntity;
export function entity(world: WorldState, id: GapId): GapEntity;
export function entity(world: WorldState, id: FrameId): FrameEntity;
export function entity(world: WorldState, id: GhostId): GhostEntity;
export function entity(world: WorldState, id: MechanismId): MechanismEntity;
export function entity(world: WorldState, id: OccupantId): OccupantEntity;
export function entity(world: WorldState, id: RecordId): RecordEntity;
export function entity(world: WorldState, id: ScoutId): ScoutEntity;
export function entity(world: WorldState, id: SceneryId): SceneryEntity;
export function entity(world: WorldState, id: string): Entity;
export function entity(world: WorldState, id: string): Entity {
  const value = required(world.entities[id], `entity ${id}`);
  const expected = EXPECTED_KIND[id];
  if (expected !== undefined && value.kind !== expected) {
    throw new TypeError(`entity ${id} should be ${expected}, received ${value.kind}`);
  }
  return value;
}

export function eventAt(events: readonly EngineEvent[], index: number): EngineEvent {
  return required(events[index], `event ${String(index)}`);
}

export function lastEvent(events: readonly EngineEvent[]): EngineEvent {
  return eventAt(events, events.length - 1);
}

function hasEventType<T extends EngineEvent['type']>(
  event: EngineEvent,
  type: T,
): event is Extract<EngineEvent, { type: T }> {
  return event.type === type;
}

export function eventOfType<T extends EngineEvent['type']>(
  events: readonly EngineEvent[],
  index: number,
  type: T,
): Extract<EngineEvent, { type: T }> {
  const event = eventAt(events, index);
  if (!hasEventType(event, type)) {
    throw new TypeError(`event ${String(index)} should be ${type}, received ${event.type}`);
  }
  return event;
}

export function lastEventOfType<T extends EngineEvent['type']>(
  events: readonly EngineEvent[],
  type: T,
): Extract<EngineEvent, { type: T }> {
  return eventOfType(events, events.length - 1, type);
}

export function findEventOfType<T extends EngineEvent['type']>(
  events: readonly EngineEvent[],
  type: T,
): Extract<EngineEvent, { type: T }> {
  return required(events.find((event) => hasEventType(event, type)), `${type} event`);
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function recordValue(value: unknown, key: string): unknown {
  if (!isRecord(value)) throw new TypeError('fixture value must be an object');
  return value[key];
}

export function stringList(value: unknown, context: string): readonly string[] {
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string')) {
    throw new TypeError(`${context} must be a string array`);
  }
  return value;
}
