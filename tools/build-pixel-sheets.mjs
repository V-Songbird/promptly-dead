// Turns downloaded PixelLab character bundles into the sprite sheets the game
// loads, and writes assets/pixel/manifest.js from the same pass.
//
//   node tools/build-pixel-sheets.mjs <bundle-root> [--only id,id] [--no-manifest]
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

import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { composeRow, decodePng, encodePng, opaqueBounds } from './png.mjs';

export const DIRECTIONS = ['south', 'south-east', 'east', 'north-east',
  'north', 'north-west', 'west', 'south-west'];

const OUT_ROOT = 'assets/pixel';
const MANIFEST = join(OUT_ROOT, 'manifest.js');
// Every actor was generated against the clean unarmed hero so the campaign
// shares one palette, outline weight and level of detail.
const STYLE_ANCHOR = '4b2e27fc-6992-488a-9dd5-128fa11b41a2 (Promptly Dead Hero, Unarmed Clean)';

// worldHeight is how tall the actor stands in metres of game space; the
// fallback geometry in src/render.js is the reference for each one. opacity
// stays a runtime concern, which is how ghosts keep unbaked translucency.
export const PLAN = [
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

function readMetadata(root) {
  const meta = JSON.parse(readFileSync(join(root, 'metadata.json'), 'utf8'));
  const byState = new Map();
  for (const state of meta.states) byState.set(state.folder, state);
  return { meta, byState };
}

function clipFiles(root, state, clip) {
  if (clip.rotations) {
    return new Map(DIRECTIONS.map((d) => [d, [join(root, state.frames.rotations[d])]]));
  }
  const group = state.frames.animations?.[clip.animation];
  if (!group) {
    const known = Object.keys(state.frames.animations ?? {}).join(', ') || 'none';
    throw new Error(`animation "${clip.animation}" missing from ${state.folder}; have: ${known}`);
  }
  return new Map(DIRECTIONS.map((d) => {
    const files = group[d];
    if (!files?.length) throw new Error(`animation "${clip.animation}" has no ${d} direction`);
    return [d, files.map((relative) => join(root, relative))];
  }));
}

function crop(frame, box) {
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
function feetAnchor(frame) {
  const { width, height, data } = frame;
  for (let y = height - 1; y >= 0; y -= 1) {
    let min = -1;
    let max = -1;
    for (let x = 0; x < width; x += 1) {
      if (data[(y * width + x) * 4 + 3] <= 51) continue;
      if (min < 0) min = x;
      max = x;
    }
    if (max >= 0) return [(min + max + 1) / 2 / width, (y + 1) / height];
  }
  return [0.5, 1];
}

function unionBox(clips) {
  let box = null;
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

export function build(bundleRoot, only = null) {
  const entries = [];
  for (const asset of PLAN) {
    if (only && !only.includes(asset.id)) continue;
    const root = join(bundleRoot, asset.character);
    const { byState } = readMetadata(root);

    const clips = new Map();
    for (const [name, clip] of Object.entries(asset.clips)) {
      const state = byState.get(clip.state);
      if (!state) throw new Error(`${asset.id}: no state folder "${clip.state}"`);
      const frames = new Map();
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
    const anchor = feetAnchor(crop(clips.get(defaultClip).frames.get('south')[0], box));
    // worldHeight measures the standing actor, but the union box also holds
    // whatever a fall or a swing reaches past the feet. Size the plane so the
    // part above the anchor measures worldHeight.
    const planeHeight = asset.worldHeight / anchor[1];

    const assetDir = join(OUT_ROOT, asset.id);
    rmSync(assetDir, { recursive: true, force: true });
    const entry = {
      id: asset.id,
      defaultClip,
      clips: {},
      scale: [round(planeHeight * (width / height)), round(planeHeight)],
      offset: [0, 0, asset.offsetZ ?? 0.06],
      anchor: [round(anchor[0], 4), round(anchor[1], 4)],
      alphaTest: 0.35,
      opacity: asset.opacity ?? 1,
      castShadow: asset.castShadow !== false,
      reviewStatus: 'approved',
      provenance: null,
      _bytes: 0,
      _states: new Set(),
    };

    for (const [name, { clip, state, frames }] of clips) {
      const counts = new Set();
      const directions = {};
      for (const [direction, list] of frames) {
        counts.add(list.length);
        const sheet = composeRow(list.map((frame) => crop(frame, box)));
        const relative = `${asset.id}/${name}/${direction}.png`;
        const file = join(OUT_ROOT, relative);
        mkdirSync(dirname(file), { recursive: true });
        const png = encodePng(sheet);
        writeFileSync(file, png);
        entry._bytes += png.length;
        directions[direction] = relative;
      }
      if (counts.size !== 1) throw new Error(`${asset.id}/${name}: uneven frame counts per direction`);
      const count = [...counts][0];
      entry.clips[name] = {
        directions,
        frames: { width, height, columns: count, rows: 1, count, fps: clip.fps },
        loop: clip.loop !== false,
        safeFrame: clip.safeFrame === 'last' ? count - 1 : (clip.safeFrame ?? 0),
      };
      entry._states.add(state);
    }

    const states = [...entry._states];
    const primary = states[0].character;
    entry.provenance = {
      tool: states.some((s) => Object.keys(s.frames.animations ?? {}).length)
        ? 'pixellab.mcp.create_character + animate_character'
        : 'pixellab.mcp.create_character',
      characterId: states.map((s) => `${s.character.id} (${s.character.name})`).join(' + '),
      seed: 'unseeded',
      prompt: states.map((s) => `[${s.character.name}] ${s.character.prompt}`).join('\n\n'),
      styleReference: asset.styleReference ?? STYLE_ANCHOR,
      generatedAt: primary.created_at,
    };
    entries.push(entry);
    console.log(`${asset.id}: frame ${width}x${height} anchor ${entry.anchor.join(',')} `
      + `plane ${entry.scale.join('x')} clips ${Object.keys(entry.clips).length} `
      + `${(entry._bytes / 1024).toFixed(0)}KB`);
  }
  return entries;
}

function round(value, digits = 3) {
  return Number(value.toFixed(digits));
}

const HEADER = `// GENERATED by tools/build-pixel-sheets.mjs — do not edit by hand.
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
`;

function serialize(entries) {
  const clean = entries.map(({ _bytes, _states, ...entry }) => entry);
  const body = JSON.stringify(clean, null, 2)
    .replace(/^/gm, '  ')
    .trimStart();
  return `${HEADER}\nexport const PIXEL_ASSETS = Object.freeze(${body});\n`;
}

const [, , bundleRoot, ...rest] = process.argv;
if (bundleRoot) {
  const onlyAt = rest.indexOf('--only');
  const entries = build(bundleRoot, onlyAt >= 0 ? rest[onlyAt + 1].split(',') : null);
  if (!rest.includes('--no-manifest')) {
    if (onlyAt >= 0) console.log('WARNING: --only, so the manifest now lists just this subset');
    writeFileSync(MANIFEST, serialize(entries));
    const total = entries.reduce((sum, entry) => sum + entry._bytes, 0);
    console.log(`manifest: ${entries.length} assets, ${(total / 1024).toFixed(0)}KB of sheets`);
  }
}
