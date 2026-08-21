// Turns downloaded PixelLab character bundles into the sprite sheets the game
// loads, and writes assets/pixel/manifest.ts from the same pass.
//
//   tsx tools/build-pixel-sheets.mts <bundle-root> [--only id,id] [--no-manifest]
//
// <bundle-root> holds one folder per character, each extracted from
// https://api.pixellab.ai/mcp/characters/<id>/download. No credential is read
// or written here; downloading is a separate, manual step, and the bearer
// token never belongs in this repository.
//
// Provenance is copied out of each bundle's metadata.json rather than retyped,
// so the manifest's prompt, character id and generation date cannot drift from
// the art they describe.
//
// Every frame of one actor is cropped to the same union box. Limbs that reach
// further in one clip therefore cannot shift the actor between clips, and the
// empty canvas PixelLab pads around a sprite never reaches the GPU.

import { Buffer } from 'node:buffer';
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  composeRow,
  decodePng,
  encodePng,
  opaqueBounds,
  type PixelBounds,
  type PngImage,
} from './png.mjs';

export type Direction = 'south' | 'south-east' | 'east' | 'north-east'
  | 'north' | 'north-west' | 'west' | 'south-west';

export const DIRECTIONS: readonly Direction[] = ['south', 'south-east', 'east', 'north-east',
  'north', 'north-west', 'west', 'south-west'];

const OUT_ROOT = 'assets/pixel';
const MANIFEST = join(OUT_ROOT, 'manifest.ts');
// Every actor was generated against the clean unarmed hero so the campaign
// shares one palette, outline weight and level of detail.
const STYLE_ANCHOR = '4b2e27fc-6992-488a-9dd5-128fa11b41a2 (Promptly Dead Hero, Unarmed Clean)';

interface ClipPlan {
  readonly state: string;
  readonly rotations?: boolean;
  readonly animation?: string;
  readonly fps: number;
  readonly loop?: boolean;
  readonly safeFrame?: number | 'last';
}

interface AssetPlan {
  readonly id: string;
  readonly character: string;
  readonly worldHeight: number;
  readonly defaultClip?: string;
  readonly styleReference?: string;
  readonly opacity?: number;
  readonly castShadow?: boolean;
  readonly offsetZ?: number;
  readonly clips: Readonly<Record<string, ClipPlan>>;
}

interface MetadataCharacter {
  readonly id: string;
  readonly name: string;
  readonly prompt: string;
  readonly createdAt: string;
}

interface MetadataState {
  readonly folder: string;
  readonly character: MetadataCharacter;
  readonly rotations: ReadonlyMap<Direction, string>;
  readonly animations: ReadonlyMap<string, ReadonlyMap<Direction, readonly string[]>>;
}

interface PreparedClip {
  readonly clip: ClipPlan;
  readonly state: MetadataState;
  readonly frames: ReadonlyMap<Direction, readonly PngImage[]>;
}

interface PixelFrameGrid {
  readonly width: number;
  readonly height: number;
  readonly columns: number;
  readonly rows: number;
  readonly count: number;
  readonly fps: number;
}

interface PixelAssetClip {
  readonly directions: Readonly<Record<Direction, string>>;
  readonly frames: PixelFrameGrid;
  readonly loop: boolean;
  readonly safeFrame: number;
}

interface PixelAssetProvenance {
  readonly tool: string;
  readonly characterId: string;
  readonly seed: string;
  readonly prompt: string;
  readonly styleReference: string;
  readonly generatedAt: string;
}

interface PixelAssetManifestEntry {
  readonly id: string;
  readonly defaultClip: string;
  readonly clips: Readonly<Record<string, PixelAssetClip>>;
  readonly scale: readonly [number, number];
  readonly offset: readonly [number, number, number];
  readonly anchor: readonly [number, number];
  readonly alphaTest: number;
  readonly opacity: number;
  readonly castShadow: boolean;
  readonly reviewStatus: 'approved';
  readonly provenance: PixelAssetProvenance;
}

interface BuiltAsset extends PixelAssetManifestEntry {
  readonly _bytes: number;
}

// worldHeight is how tall the actor stands in metres of game space; the
// fallback geometry in src/render.ts is the reference for each one. opacity
// stays a runtime concern, which is how ghosts keep unbaked translucency.
export const PLAN: readonly AssetPlan[] = [
  {
    id: 'hero',
    character: 'hero',
    worldHeight: 0.92,
    defaultClip: 'idle',
    styleReference: 'origin identity for the campaign palette',
    clips: {
      idle: { state: 'Unarmed_Clean', rotations: true, fps: 0 },
      walk: { state: 'Unarmed_Clean', animation: 'hero-unarmed-walk', fps: 10 },
      attack: { state: 'Unarmed_Clean', animation: 'pd-unarmed-attack', fps: 12, loop: false },
      death: { state: 'Unarmed_Clean', animation: 'pd-unarmed-death', fps: 9, loop: false, safeFrame: 'last' },
      'armed-idle': { state: 'Sword_Ready', rotations: true, fps: 0 },
      'armed-walk': { state: 'Sword_Ready', animation: 'pd-armed-walk', fps: 10 },
      'armed-attack': { state: 'Sword_Ready', animation: 'pd-armed-attack', fps: 12, loop: false },
      'armed-death': { state: 'Sword_Ready', animation: 'pd-armed-death', fps: 9, loop: false, safeFrame: 'last' },
    },
  },
  {
    id: 'gnoll',
    character: 'gnoll',
    worldHeight: 2.05,
    defaultClip: 'idle',
    clips: {
      idle: { state: 'Idle', animation: 'gnoll-idle', fps: 5 },
      // gnoll-death-v3, not gnoll-death: the template skeleton redrew the gnoll
      // as a different creature, so the fall is generated from this character's
      // own rotations instead.
      death: { state: 'Idle', animation: 'gnoll-death-v3', fps: 9, loop: false, safeFrame: 'last' },
    },
  },
  {
    id: 'pip',
    character: 'pip',
    worldHeight: 0.82,
    clips: { idle: { state: 'Idle', rotations: true, fps: 0 } },
  },
  {
    id: 'skeleton',
    character: 'reginald',
    worldHeight: 0.9,
    clips: { idle: { state: 'Idle', rotations: true, fps: 0 } },
  },
  {
    id: 'warden',
    character: 'warden',
    worldHeight: 1.15,
    opacity: 0.62,
    castShadow: false,
    clips: { idle: { state: 'Idle', rotations: true, fps: 0 } },
  },
  {
    id: 'wick',
    character: 'wick',
    worldHeight: 1.15,
    opacity: 0.62,
    castShadow: false,
    clips: { idle: { state: 'Idle', rotations: true, fps: 0 } },
  },
  {
    id: 'vale',
    character: 'vale',
    worldHeight: 1.2,
    opacity: 0.62,
    castShadow: false,
    clips: { idle: { state: 'Idle', rotations: true, fps: 0 } },
  },
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readRecord(value: unknown, context: string): Record<string, unknown> {
  if (!isRecord(value)) throw new TypeError(`${context} must be an object`);
  return value;
}

function readString(value: unknown, context: string): string {
  if (typeof value !== 'string') throw new TypeError(`${context} must be a string`);
  return value;
}

function readStringList(value: unknown, context: string): readonly string[] {
  if (!Array.isArray(value)) throw new TypeError(`${context} must be an array`);
  return value.map((item, index) => readString(item, `${context}[${String(index)}]`));
}

function readDirections<T>(
  value: unknown,
  context: string,
  readValue: (item: unknown, itemContext: string) => T,
): ReadonlyMap<Direction, T> {
  const record = readRecord(value, context);
  const result = new Map<Direction, T>();
  for (const direction of DIRECTIONS) {
    result.set(direction, readValue(record[direction], `${context}.${direction}`));
  }
  return result;
}

function parseMetadataState(value: unknown, index: number): MetadataState {
  const context = `metadata.states[${String(index)}]`;
  const state = readRecord(value, context);
  const characterValue = readRecord(state.character, `${context}.character`);
  const frames = readRecord(state.frames, `${context}.frames`);
  const rawAnimations = frames.animations === undefined
    ? {}
    : readRecord(frames.animations, `${context}.frames.animations`);
  const animations = new Map<string, ReadonlyMap<Direction, readonly string[]>>();
  for (const [name, animation] of Object.entries(rawAnimations)) {
    animations.set(name, readDirections(
      animation,
      `${context}.frames.animations.${name}`,
      readStringList,
    ));
  }
  return {
    folder: readString(state.folder, `${context}.folder`),
    character: {
      id: readString(characterValue.id, `${context}.character.id`),
      name: readString(characterValue.name, `${context}.character.name`),
      prompt: readString(characterValue.prompt, `${context}.character.prompt`),
      createdAt: readString(characterValue.created_at, `${context}.character.created_at`),
    },
    rotations: readDirections(frames.rotations, `${context}.frames.rotations`, readString),
    animations,
  };
}

function readMetadata(root: string): ReadonlyMap<string, MetadataState> {
  const parsed: unknown = JSON.parse(readFileSync(join(root, 'metadata.json'), 'utf8'));
  const metadata = readRecord(parsed, 'metadata');
  if (!Array.isArray(metadata.states)) throw new TypeError('metadata.states must be an array');
  const byState = new Map<string, MetadataState>();
  metadata.states.forEach((value, index) => {
    const state = parseMetadataState(value, index);
    byState.set(state.folder, state);
  });
  return byState;
}

function directionValue<T>(
  values: ReadonlyMap<Direction, T>,
  direction: Direction,
  context: string,
): T {
  const value = values.get(direction);
  if (value === undefined) throw new Error(`${context} has no ${direction} direction`);
  return value;
}

function directionRecord<T>(
  values: ReadonlyMap<Direction, T>,
  context: string,
): Record<Direction, T> {
  return {
    south: directionValue(values, 'south', context),
    'south-east': directionValue(values, 'south-east', context),
    east: directionValue(values, 'east', context),
    'north-east': directionValue(values, 'north-east', context),
    north: directionValue(values, 'north', context),
    'north-west': directionValue(values, 'north-west', context),
    west: directionValue(values, 'west', context),
    'south-west': directionValue(values, 'south-west', context),
  };
}

function clipFiles(
  root: string,
  state: MetadataState,
  clip: ClipPlan,
): ReadonlyMap<Direction, readonly string[]> {
  const result = new Map<Direction, readonly string[]>();
  if (clip.rotations) {
    for (const direction of DIRECTIONS) {
      result.set(direction, [join(root, directionValue(
        state.rotations,
        direction,
        `${state.folder} rotations`,
      ))]);
    }
    return result;
  }
  const animation = clip.animation;
  const animationLabel = animation ?? 'undefined';
  const group = animation === undefined ? undefined : state.animations.get(animation);
  if (group === undefined) {
    const known = [...state.animations.keys()].join(', ') || 'none';
    throw new Error(`animation "${animationLabel}" missing from ${state.folder}; have: ${known}`);
  }
  for (const direction of DIRECTIONS) {
    const files = directionValue(group, direction, `animation "${animationLabel}"`);
    if (files.length === 0) {
      throw new Error(`animation "${animationLabel}" has no ${direction} direction`);
    }
    result.set(direction, files.map((relative) => join(root, relative)));
  }
  return result;
}

function crop(frame: PngImage, box: PixelBounds): PngImage {
  const width = box.maxX - box.minX + 1;
  const height = box.maxY - box.minY + 1;
  const data = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    frame.data.copy(
      data,
      y * width * 4,
      ((y + box.minY) * frame.width + box.minX) * 4,
      ((y + box.minY) * frame.width + box.minX + width) * 4,
    );
  }
  return { width, height, data };
}

/** Midpoint of the lowest opaque row: where the actor actually meets the floor. */
function feetAnchor(frame: PngImage): readonly [number, number] {
  const { width, height, data } = frame;
  for (let y = height - 1; y >= 0; y -= 1) {
    let min = -1;
    let max = -1;
    for (let x = 0; x < width; x += 1) {
      if (data.readUInt8((y * width + x) * 4 + 3) <= 51) continue;
      if (min < 0) min = x;
      max = x;
    }
    if (max >= 0) return [(min + max + 1) / 2 / width, (y + 1) / height];
  }
  return [0.5, 1];
}

function unionBox(clips: ReadonlyMap<string, PreparedClip>): PixelBounds | null {
  let box: PixelBounds | null = null;
  for (const { frames } of clips.values()) {
    for (const list of frames.values()) {
      for (const frame of list) {
        const b = opaqueBounds(frame);
        if (!b) continue;
        box = box ? {
          minX: Math.min(box.minX, b.minX),
          minY: Math.min(box.minY, b.minY),
          maxX: Math.max(box.maxX, b.maxX),
          maxY: Math.max(box.maxY, b.maxY),
        } : b;
      }
    }
  }
  return box;
}

export function build(bundleRoot: string, only: readonly string[] | null = null): readonly BuiltAsset[] {
  const entries: BuiltAsset[] = [];
  for (const asset of PLAN) {
    if (only && !only.includes(asset.id)) continue;
    const root = join(bundleRoot, asset.character);
    const byState = readMetadata(root);

    const clips = new Map<string, PreparedClip>();
    for (const [name, clip] of Object.entries(asset.clips)) {
      const state = byState.get(clip.state);
      if (!state) throw new Error(`${asset.id}: no state folder "${clip.state}"`);
      const frames = new Map<Direction, readonly PngImage[]>();
      for (const [direction, files] of clipFiles(root, state, clip)) {
        frames.set(direction, files.map((file) => decodePng(readFileSync(file))));
      }
      clips.set(name, { clip, state, frames });
    }

    const box = unionBox(clips);
    if (!box) throw new Error(`${asset.id}: every source frame is empty`);
    const width = box.maxX - box.minX + 1;
    const height = box.maxY - box.minY + 1;
    const defaultClip = asset.defaultClip ?? 'idle';
    const preparedDefault = clips.get(defaultClip);
    if (preparedDefault === undefined) {
      throw new Error(`${asset.id}: no default clip "${defaultClip}"`);
    }
    const defaultFrames = preparedDefault.frames.get('south');
    const defaultFrame = defaultFrames?.[0];
    if (defaultFrame === undefined) {
      throw new Error(`${asset.id}/${defaultClip}: no south frame`);
    }
    const anchor = feetAnchor(crop(defaultFrame, box));
    // worldHeight measures the standing actor, but the union box also holds
    // whatever a fall or a swing reaches past the feet. Size the plane so the
    // part above the anchor measures worldHeight.
    const planeHeight = asset.worldHeight / anchor[1];

    const assetDir = join(OUT_ROOT, asset.id);
    rmSync(assetDir, { recursive: true, force: true });
    const manifestClips: Record<string, PixelAssetClip> = {};
    const states = new Set<MetadataState>();
    let bytes = 0;
    for (const [name, { clip, state, frames }] of clips) {
      const counts = new Set<number>();
      const directions = new Map<Direction, string>();
      for (const [direction, list] of frames) {
        counts.add(list.length);
        const sheet = composeRow(list.map((frame) => crop(frame, box)));
        const relative = `${asset.id}/${name}/${direction}.png`;
        const file = join(OUT_ROOT, relative);
        mkdirSync(dirname(file), { recursive: true });
        const png = encodePng(sheet);
        writeFileSync(file, png);
        bytes += png.length;
        directions.set(direction, relative);
      }
      if (counts.size !== 1) throw new Error(`${asset.id}/${name}: uneven frame counts per direction`);
      const firstCount = counts.values().next();
      if (firstCount.done) throw new Error(`${asset.id}/${name}: clip has no frames`);
      const count = firstCount.value;
      manifestClips[name] = {
        directions: directionRecord(directions, `${asset.id}/${name}`),
        frames: { width, height, columns: count, rows: 1, count, fps: clip.fps },
        loop: clip.loop !== false,
        safeFrame: clip.safeFrame === 'last' ? count - 1 : (clip.safeFrame ?? 0),
      };
      states.add(state);
    }

    const stateList = [...states];
    const primary = stateList[0];
    if (primary === undefined) throw new Error(`${asset.id}: no metadata states were used`);
    const entry: BuiltAsset = {
      id: asset.id,
      defaultClip,
      clips: manifestClips,
      scale: [round(planeHeight * (width / height)), round(planeHeight)],
      offset: [0, 0, asset.offsetZ ?? 0.06],
      anchor: [round(anchor[0], 4), round(anchor[1], 4)],
      alphaTest: 0.35,
      opacity: asset.opacity ?? 1,
      castShadow: asset.castShadow !== false,
      reviewStatus: 'approved',
      provenance: {
        tool: stateList.some((state) => state.animations.size > 0)
        ? 'pixellab.mcp.create_character + animate_character'
        : 'pixellab.mcp.create_character',
        characterId: stateList.map((state) => (
          `${state.character.id} (${state.character.name})`
        )).join(' + '),
        seed: 'unseeded',
        prompt: stateList.map((state) => (
          `[${state.character.name}] ${state.character.prompt}`
        )).join('\n\n'),
        styleReference: asset.styleReference ?? STYLE_ANCHOR,
        generatedAt: primary.character.createdAt,
      },
      _bytes: bytes,
    };
    entries.push(entry);
    console.log(`${asset.id}: frame ${String(width)}x${String(height)} anchor ${entry.anchor.join(',')} `
      + `plane ${entry.scale.join('x')} clips ${String(Object.keys(entry.clips).length)} `
      + `${(entry._bytes / 1024).toFixed(0)}KB`);
  }
  return entries;
}

function round(value: number, digits = 3): number {
  return Number(value.toFixed(digits));
}

const HEADER = `// GENERATED by tools/build-pixel-sheets.mts — do not edit by hand.
//
// Reviewed runtime assets only. Raw PixelLab candidates never appear here.
// Every entry carries the prompt, character id and generation date copied
// straight out of the bundle that produced its sheets, so the art and its
// provenance cannot drift apart. Sizes, anchors and frame counts are measured
// from the pixels, not declared.
//
// The renderer treats all of this as presentation metadata. Exact paths, entity
// ids, collision, review state, victory and deaths come from the deterministic
// world and engine, and a missing or rejected entry only restores the
// procedural fallback geometry.

export type PixelDirection = 'south' | 'south-east' | 'east' | 'north-east'
  | 'north' | 'north-west' | 'west' | 'south-west';

export interface PixelFrameGrid {
  readonly width: number;
  readonly height: number;
  readonly columns: number;
  readonly rows: number;
  readonly count: number;
  readonly fps: number;
}

export interface PixelAssetClip {
  readonly directions: Readonly<Record<PixelDirection, string>>;
  readonly frames: PixelFrameGrid;
  readonly loop: boolean;
  readonly safeFrame: number;
}

export interface PixelAssetProvenance {
  readonly tool: string;
  readonly characterId: string;
  readonly seed: string;
  readonly prompt: string;
  readonly styleReference: string;
  readonly generatedAt: string;
}

export interface PixelAssetManifestEntry {
  readonly id: string;
  readonly defaultClip: string;
  readonly clips: Readonly<Record<string, PixelAssetClip>>;
  readonly scale: readonly [number, number];
  readonly offset: readonly [number, number, number];
  readonly anchor: readonly [number, number];
  readonly alphaTest: number;
  readonly opacity: number;
  readonly castShadow: boolean;
  readonly reviewStatus: 'approved';
  readonly provenance: PixelAssetProvenance;
}
`;

function cleanAsset(entry: BuiltAsset): PixelAssetManifestEntry {
  return {
    id: entry.id,
    defaultClip: entry.defaultClip,
    clips: entry.clips,
    scale: entry.scale,
    offset: entry.offset,
    anchor: entry.anchor,
    alphaTest: entry.alphaTest,
    opacity: entry.opacity,
    castShadow: entry.castShadow,
    reviewStatus: entry.reviewStatus,
    provenance: entry.provenance,
  };
}

function serialize(entries: readonly BuiltAsset[]): string {
  const json = JSON.stringify(entries.map(cleanAsset), null, 2);
  const body = json
    .replace(/^/gm, '  ')
    .trimStart();
  return `${HEADER}\nexport const PIXEL_ASSETS: readonly PixelAssetManifestEntry[] = Object.freeze(${body});\n`;
}

const [, , bundleRoot, ...rest] = process.argv;
if (bundleRoot) {
  const onlyAt = rest.indexOf('--only');
  const onlyValue = onlyAt >= 0 ? rest[onlyAt + 1] : undefined;
  if (onlyAt >= 0 && onlyValue === undefined) throw new Error('--only requires an id list');
  const entries = build(bundleRoot, onlyValue === undefined ? null : onlyValue.split(','));
  if (!rest.includes('--no-manifest')) {
    if (onlyAt >= 0) console.log('WARNING: --only, so the manifest now lists just this subset');
    writeFileSync(MANIFEST, serialize(entries));
    const total = entries.reduce((sum, entry) => sum + entry._bytes, 0);
    console.log(`manifest: ${String(entries.length)} assets, ${(total / 1024).toFixed(0)}KB of sheets`);
  }
}
