// world.js — the level as data. See DESIGN.md sections 2 and 6.

export const ZONES = ['entrance', 'westwall', 'midroom', 'cells'];

export const ZONE_LABELS = {
  entrance: 'the entrance',
  westwall: 'the west wall',
  midroom: 'the middle of the room',
  cells: 'the cells',
};

// Straight lines cross the room through `midroom`; `westwall` is the safe skirt.
// A tiny data table, not pathfinding.
export const ROUTES = {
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

/** @returns fresh initial state, plain JSON-safe data */
export function newWorld() {
  return {
    turn: 0,
    status: 'playing', // 'playing' | 'dead' | 'won'
    hero: { zone: 'entrance', holding: [] },
    entities: {
      gnoll: {
        kind: 'monster', name: 'the gnoll', zone: 'midroom', alive: true,
        holds: ['iron-key'], aliases: ['monster', 'gnoll', 'beast', 'it'],
      },
      sword: {
        kind: 'item', name: 'the sword', zone: 'entrance', heldBy: null,
        aliases: ['sword', 'weapon', 'blade'],
      },
      'brass-key': {
        kind: 'key', name: 'the brass key', zone: 'entrance', heldBy: null, opens: 'right-cell',
        aliases: ['brass key', 'key', 'yellow key', 'round key'],
      },
      'iron-key': {
        kind: 'key', name: 'the iron key', zone: 'midroom', heldBy: 'gnoll', opens: 'left-cell',
        aliases: ['iron key', 'key', "key on the gnoll's belt", 'key on the belt',
          "gnoll's key", "key that opens the prisoner's cell", 'dark key', 'square key'],
      },
      'left-cell': {
        kind: 'cell', name: 'the left cell', zone: 'cells', open: false, contains: 'pip', lock: 'iron',
        aliases: ['left cell', 'cell', 'door', "prisoner's cell", "pip's cell",
          'cell with pip in it', 'cell with pip', 'left door', "left cell's door"],
      },
      'right-cell': {
        kind: 'cell', name: 'the right cell', zone: 'cells', open: false, contains: 'skeleton', lock: 'brass',
        aliases: ['right cell', 'cell', 'door', "skeleton's cell", 'cell on the right', 'right door'],
      },
      'entrance-door': {
        kind: 'door', name: 'the entrance door', zone: 'entrance', open: false,
        aliases: ['door', 'entrance door', 'front door'],
      },
      pip: {
        kind: 'occupant', name: 'Pip', zone: 'cells', in: 'left-cell',
        aliases: ['pip', 'prisoner', 'him'],
      },
      skeleton: {
        kind: 'occupant', name: 'Sir Reginald', zone: 'cells', in: 'right-cell',
        aliases: ['skeleton', 'sir reginald', 'reginald', 'bones'],
      },
    },
  };
}

/**
 * Zones the hero crosses to reach `to`, in order, excluding current, including `to`.
 * Default = straight line (through 'midroom' when crossing the room);
 * via='westwall' selects the safe path.
 */
export function route(world, to, via = null) {
  const from = world.hero.zone;
  if (from === to) return [];
  const paths = ROUTES[`${from}>${to}`];
  if (!paths) return [to];
  return (via && paths[via]) || paths.default;
}

/** Every entity id whose alias list contains `noun`. ≥2 hits = the ambiguity rules feed on. */
export function findByAlias(world, noun) {
  const n = String(noun).toLowerCase().trim();
  return Object.keys(world.entities).filter((id) => world.entities[id].aliases.includes(n));
}

// Hand-authored worst-faithful choices, state-dependent. Data, not distance.
export const WORST = [
  { among: ['brass-key', 'iron-key'], pick: (w) => (w.entities.gnoll.alive ? 'iron-key' : 'brass-key') },
  { among: ['entrance-door', 'left-cell', 'right-cell'], pick: () => 'entrance-door' },
  { among: ['left-cell', 'right-cell'], pick: () => 'right-cell' },
];

/** Worst-faithful choice among ≥2 candidate ids; deterministic fallback = first sorted. */
export function worstChoice(world, candidateIds) {
  const key = [...candidateIds].sort().join(',');
  const row = WORST.find((r) => [...r.among].sort().join(',') === key);
  return row ? row.pick(world) : [...candidateIds].sort()[0];
}
