import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';

import { PIXEL_ASSETS } from '../assets/pixel/manifest.js';
import { decodePng } from '../tools/png.mjs';
import {
  BILLBOARD_DIRECTIONS,
  compilePixelManifest,
  createPixelBillboardRuntime,
  normalizePixelAsset,
  selectBillboardDirection,
  selectPilotBillboardClips,
  spriteFrameUv,
} from '../src/pixel-billboards.js';

const ASSET_ROOT = 'https://game.test/assets/pixel/';
const PAGE_ORIGIN = 'https://game.test';

function entry(overrides = {}) {
  return {
    id: 'gnoll',
    src: 'gnoll/idle.png',
    frames: { width: 64, height: 64, columns: 2, rows: 2, count: 4, fps: 4 },
    scale: [2, 1],
    offset: [0.1, 0.2, 0.08],
    anchor: [0.5, 1],
    reviewStatus: 'approved',
    provenance: {
      tool: 'pixellab.mcp.create-character',
      jobId: 'job-42',
      characterId: 'character-7',
      seed: 'seed-7',
      prompt: 'Burgundy-outlined gnoll idle sprite.',
      styleReference: 'promptly-dead-16-bit-v1',
      generatedAt: '2026-08-12T00:00:00Z',
    },
    ...overrides,
  };
}

const options = { assetRoot: ASSET_ROOT, pageOrigin: PAGE_ORIGIN };

function statefulEntry(overrides = {}) {
  const { src: _src, frames: _frames, ...base } = entry({ id: 'hero' });
  const frames = { width: 32, height: 32, columns: 4, rows: 1, count: 4, fps: 8 };
  return {
    ...base,
    defaultClip: 'idle',
    clips: {
      idle: { src: 'hero/idle.png', frames, loop: true, safeFrame: 0 },
      walk: { src: 'hero/walk.png', frames, loop: true, safeFrame: 0 },
      attack: { src: 'hero/attack.png', frames, loop: false, safeFrame: 1 },
      death: { src: 'hero/death.png', frames, loop: false, safeFrame: 3 },
    },
    ...overrides,
  };
}

function directionalSources(folder) {
  return Object.fromEntries(BILLBOARD_DIRECTIONS.map(
    (direction) => [direction, `${folder}/${direction}.png`],
  ));
}

test('every shipped asset is accepted, unique, and reviewed with full provenance', () => {
  assert.ok(Object.isFrozen(PIXEL_ASSETS));
  assert.ok(PIXEL_ASSETS.length > 0, 'the manifest must list the reviewed art');

  const rejected = [];
  const compiled = compilePixelManifest(PIXEL_ASSETS, {
    ...options,
    onReject: (error, raw) => rejected.push(`${raw?.id}: ${error.message}`),
  });
  assert.deepEqual(rejected, []);
  assert.equal(compiled.length, PIXEL_ASSETS.length);
  assert.equal(new Set(compiled.map((asset) => asset.id)).size, compiled.length);

  for (const asset of compiled) {
    assert.equal(asset.reviewStatus, 'approved', asset.id);
    for (const field of ['tool', 'seed', 'prompt', 'styleReference', 'generatedAt']) {
      assert.ok(asset.provenance[field], `${asset.id}: provenance.${field} is empty`);
    }
    assert.ok(
      asset.provenance.jobId || asset.provenance.characterId,
      `${asset.id}: provenance names neither a job nor a character`,
    );
    assert.ok(asset.clips[asset.defaultClip], `${asset.id}: no default clip`);
  }
});

test('every declared sheet exists on disk at exactly its declared size', () => {
  for (const asset of PIXEL_ASSETS) {
    for (const [name, clip] of Object.entries(asset.clips)) {
      const { width, height, columns, rows, count } = clip.frames;
      assert.ok(count <= columns * rows, `${asset.id}/${name}: count overruns the grid`);
      for (const [direction, relative] of Object.entries(clip.directions ?? { only: clip.src })) {
        const file = new URL(relative, new URL('../assets/pixel/', import.meta.url));
        const png = decodePng(readFileSync(file));
        assert.deepEqual(
          [png.width, png.height],
          [width * columns, height * rows],
          `${asset.id}/${name}/${direction} is ${png.width}x${png.height}`,
        );
      }
    }
  }
});

test('a manifest the loader cannot fetch leaves the fallback geometry standing', () => {
  let loads = 0;
  const runtime = createPixelBillboardRuntime({
    manifest: PIXEL_ASSETS,
    ...options,
    loadTexture: async () => { loads += 1; throw new Error('offline'); },
  });
  const root = new THREE.Group();
  const fallback = new THREE.Group();
  root.add(fallback);
  runtime.mountTargets({ gnoll: { g: root, fallback } });
  assert.ok(loads > 0, 'the gnoll should have asked for its sheets');
  assert.equal(fallback.visible, true);
  runtime.dispose();
  assert.equal(fallback.visible, true);
});

test('asset metadata is explicit, bounded, frozen, and same-origin', () => {
  const normalized = normalizePixelAsset(entry(), options);
  assert.equal(normalized.url, 'https://game.test/assets/pixel/gnoll/idle.png');
  assert.deepEqual(normalized.frames, {
    width: 64, height: 64, columns: 2, rows: 2, count: 4, fps: 4,
  });
  assert.deepEqual(normalized.scale, [2, 1]);
  assert.deepEqual(normalized.offset, [0.1, 0.2, 0.08]);
  assert.deepEqual(normalized.anchor, [0.5, 1]);
  assert.equal(normalized.reviewStatus, 'approved');
  assert.equal(normalized.castShadow, true);
  assert.deepEqual(normalized.provenance, entry().provenance);
  assert.ok(Object.isFrozen(normalized));
  assert.ok(Object.isFrozen(normalized.frames));
  assert.ok(Object.isFrozen(normalized.provenance));

  for (const src of [
    'https://pixel.example/gnoll.png',
    '../outside.png',
    'gnoll/idle.jpg',
    'gnoll/idle.png?revision=1',
    'data:image/png;base64,AAAA',
  ]) {
    assert.throws(() => normalizePixelAsset(entry({ src }), options), /same-origin PNG|plain PNG/);
  }
  assert.throws(() => normalizePixelAsset(entry({ scale: undefined }), options), /scale/);
  assert.throws(() => normalizePixelAsset(entry({ frames: { ...entry().frames, count: 5 } }), options), /grid/);
  assert.throws(() => normalizePixelAsset(entry({ reviewStatus: 'candidate' }), options), /approved/);
  assert.throws(() => normalizePixelAsset(entry({ castShadow: 'yes' }), options), /castShadow/);
  assert.throws(() => normalizePixelAsset(entry({ provenance: undefined }), options), /provenance/);
  const characterOnly = normalizePixelAsset(entry({
    provenance: { ...entry().provenance, jobId: null },
  }), options);
  assert.equal(characterOnly.provenance.jobId, null);
  assert.equal(characterOnly.provenance.characterId, 'character-7');
});

test('stateful entries normalize named clips with explicit loop and safe-frame policy', () => {
  const normalized = normalizePixelAsset(statefulEntry(), options);
  assert.equal(normalized.defaultClip, 'idle');
  assert.deepEqual(Object.keys(normalized.clips), ['idle', 'walk', 'attack', 'death']);
  assert.equal(normalized.clips.walk.url, 'https://game.test/assets/pixel/hero/walk.png');
  assert.equal(normalized.clips.attack.loop, false);
  assert.equal(normalized.clips.attack.safeFrame, 1);
  assert.equal(normalized.clips.death.safeFrame, 3);
  assert.strictEqual(normalized.frames, normalized.clips.idle.frames);
  assert.equal(normalized.url, normalized.clips.idle.url);
  assert.ok(Object.isFrozen(normalized.clips));
  assert.ok(Object.isFrozen(normalized.clips.death));

  assert.throws(
    () => normalizePixelAsset(statefulEntry({ defaultClip: 'missing' }), options),
    /defaultClip/,
  );
  assert.throws(() => normalizePixelAsset(statefulEntry({
    clips: { idle: { ...statefulEntry().clips.idle, safeFrame: 4 } },
  }), options), /safeFrame/);
  assert.throws(() => normalizePixelAsset(statefulEntry({
    clips: { idle: { ...statefulEntry().clips.idle, loop: 'yes' } },
  }), options), /loop/);
  assert.throws(() => normalizePixelAsset({
    ...statefulEntry(), src: 'hero/idle.png', frames: statefulEntry().clips.idle.frames,
  }, options), /either clips/);
});

test('directional clips require and freeze the canonical eight same-origin sources', () => {
  const frames = statefulEntry().clips.idle.frames;
  const raw = statefulEntry({
    clips: {
      idle: { directions: directionalSources('hero/idle'), frames, loop: true, safeFrame: 0 },
    },
  });
  const normalized = normalizePixelAsset(raw, options);
  assert.deepEqual(Object.keys(normalized.clips.idle.directions), BILLBOARD_DIRECTIONS);
  assert.equal(
    normalized.clips.idle.directions['north-west'],
    'https://game.test/assets/pixel/hero/idle/north-west.png',
  );
  assert.equal(normalized.clips.idle.url, normalized.clips.idle.directions.south);
  assert.ok(Object.isFrozen(normalized.clips.idle.directions));

  const incomplete = directionalSources('hero/idle');
  delete incomplete['south-west'];
  assert.throws(() => normalizePixelAsset(statefulEntry({
    clips: { idle: { directions: incomplete, frames } },
  }), options), /all eight/);
  assert.throws(() => normalizePixelAsset(statefulEntry({
    clips: {
      idle: {
        src: 'hero/idle.png', directions: directionalSources('hero/idle'), frames,
      },
    },
  }), options), /either src or directions/);
});

test('pilot clip selection has deterministic terminal and action precedence', () => {
  assert.deepEqual(selectPilotBillboardClips(), { hero: 'idle', gnoll: 'idle' });
  assert.deepEqual(selectPilotBillboardClips({
    hero: { walking: true }, gnoll: { alive: false },
  }), { hero: 'walk', gnoll: 'death' });
  assert.deepEqual(selectPilotBillboardClips({
    hero: { walking: true, attacking: true },
  }), { hero: 'attack', gnoll: 'idle' });
  assert.deepEqual(selectPilotBillboardClips({
    hero: { walking: true, attacking: true, dead: true },
  }), { hero: 'death', gnoll: 'idle' });
  assert.deepEqual(selectPilotBillboardClips({
    hero: { armed: true },
  }), { hero: 'armed-idle', gnoll: 'idle' });
  assert.deepEqual(selectPilotBillboardClips({
    hero: { armed: true, walking: true, attacking: true },
  }), { hero: 'armed-attack', gnoll: 'idle' });
  assert.deepEqual(selectPilotBillboardClips({
    hero: { armed: true, walking: true, attacking: true, dead: true },
  }), { hero: 'armed-death', gnoll: 'idle' });
});

test('stable-root facing maps deterministically to the camera compass', () => {
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(0, 4, 8);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);
  const root = new THREE.Group();
  const cases = [
    [0, 'south'],
    [Math.PI / 4, 'south-east'],
    [Math.PI / 2, 'east'],
    [3 * Math.PI / 4, 'north-east'],
    [Math.PI, 'north'],
    [-3 * Math.PI / 4, 'north-west'],
    [-Math.PI / 2, 'west'],
    [-Math.PI / 4, 'south-west'],
  ];
  for (const [rotation, expected] of cases) {
    root.rotation.y = rotation;
    root.updateMatrixWorld(true);
    assert.equal(selectBillboardDirection(root, camera), expected);
  }
});

test('manifest compilation rejects one bad or duplicate entry without poisoning good assets', () => {
  const rejected = [];
  const manifest = compilePixelManifest([
    entry(),
    entry({ id: 'bad-path', src: '../bad.png' }),
    entry({ src: 'gnoll/second.png' }),
  ], { ...options, onReject: (error) => rejected.push(error.message) });
  assert.equal(manifest.length, 1);
  assert.equal(manifest[0].id, 'gnoll');
  assert.equal(rejected.length, 2);
  assert.match(rejected[1], /duplicate/);
});

test('sprite-sheet UVs select deterministic top-left frames', () => {
  const frames = entry().frames;
  assert.deepEqual(spriteFrameUv(0, frames), { repeat: [0.5, 0.5], offset: [0, 0.5] });
  assert.deepEqual(spriteFrameUv(1, frames), { repeat: [0.5, 0.5], offset: [0.5, 0.5] });
  assert.deepEqual(spriteFrameUv(2, frames), { repeat: [0.5, 0.5], offset: [0, 0] });
  assert.deepEqual(spriteFrameUv(99, frames), { repeat: [0.5, 0.5], offset: [0.5, 0] });
});

test('a loaded billboard replaces only fallback geometry and disposes cleanly', async () => {
  const root = new THREE.Group();
  root.rotation.y = 0.3;
  const fallback = new THREE.Group();
  fallback.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1)));
  const labelAnchor = new THREE.Object3D();
  labelAnchor.name = 'required-label-anchor';
  const hitProxy = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5));
  hitProxy.name = 'existing-hit-proxy';
  root.add(fallback, labelAnchor, hitProxy);

  const texture = new THREE.Texture();
  let imageCloses = 0;
  texture.image = { width: 128, height: 128, close: () => { imageCloses++; } };
  let textureDisposals = 0;
  texture.dispose = () => { textureDisposals++; };
  const runtime = createPixelBillboardRuntime({
    manifest: [entry()],
    ...options,
    maxTextureSize: 128,
    loadTexture: async () => texture,
  });
  runtime.mountTargets({ gnoll: { g: root, fallback } });
  await runtime.whenSettled();

  const billboard = root.getObjectByName('pixel-billboard:gnoll');
  const shadow = root.getObjectByName('pixel-shadow:gnoll');
  assert.ok(billboard?.isMesh);
  assert.ok(shadow?.isMesh);
  assert.equal(fallback.visible, false);
  assert.equal(shadow.visible, true);
  assert.equal(labelAnchor.visible, true);
  assert.equal(hitProxy.visible, true);
  assert.equal(texture.magFilter, THREE.NearestFilter);
  assert.equal(texture.minFilter, THREE.NearestFilter);
  assert.equal(texture.generateMipmaps, false);
  billboard.geometry.computeBoundingBox();
  assert.equal(billboard.geometry.boundingBox.min.y, 0, 'bottom anchor remains at the stable root');
  assert.equal(billboard.geometry.boundingBox.max.y, 1);
  assert.deepEqual(billboard.position.toArray(), [0.1, 0.2, 0.08]);

  const camera = new THREE.PerspectiveCamera();
  camera.position.set(0, 4, 8);
  camera.lookAt(0, 0, 0);
  runtime.update(0.3, false, camera);
  assert.deepEqual(texture.repeat.toArray(), [0.5, 0.5]);
  assert.deepEqual(texture.offset.toArray(), [0.5, 0.5]);
  runtime.update(99, true, camera);
  assert.deepEqual(texture.offset.toArray(), [0, 0.5], 'reduced motion pins the reviewed first frame');

  runtime.dispose();
  assert.equal(root.getObjectByName('pixel-billboard:gnoll'), undefined);
  assert.equal(root.getObjectByName('pixel-shadow:gnoll'), undefined);
  assert.equal(fallback.visible, true);
  assert.equal(labelAnchor.visible, true);
  assert.equal(hitProxy.visible, true);
  assert.equal(textureDisposals, 1);
  assert.equal(imageCloses, 1);
});

test('stateful clips switch sheets, clamp one-shots, pin safe frames, and restore fallback', async () => {
  const root = new THREE.Group();
  const fallback = new THREE.Group();
  const labelAnchor = new THREE.Object3D();
  const hitProxy = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5));
  root.add(fallback, labelAnchor, hitProxy);

  const textures = new Map();
  const runtime = createPixelBillboardRuntime({
    manifest: [statefulEntry()],
    ...options,
    loadTexture: async (url) => {
      const texture = new THREE.Texture();
      texture.image = { width: 128, height: 32 };
      textures.set(url.split('/').at(-1), texture);
      return texture;
    },
  });
  runtime.mountTargets({ hero: { g: root, fallback } });
  await runtime.whenSettled();

  const billboard = root.getObjectByName('pixel-billboard:hero');
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(0, 3, 8);
  camera.lookAt(0, 0, 0);
  assert.strictEqual(billboard.material.map, textures.get('idle.png'));
  assert.equal(fallback.visible, false);

  runtime.update(1, false, camera, { hero: 'walk' });
  assert.strictEqual(billboard.material.map, textures.get('walk.png'));
  runtime.update(1.2, false, camera, { hero: 'walk' });
  assert.deepEqual(textures.get('walk.png').offset.toArray(), [0.25, 0]);

  runtime.update(2, false, camera, { hero: 'attack' });
  runtime.update(20, false, camera, { hero: 'attack' });
  assert.strictEqual(billboard.material.map, textures.get('attack.png'));
  assert.deepEqual(textures.get('attack.png').offset.toArray(), [0.75, 0], 'one-shot holds its last frame');
  runtime.update(21, true, camera, { hero: 'attack' });
  assert.deepEqual(textures.get('attack.png').offset.toArray(), [0.25, 0], 'reduced motion pins the reviewed safe frame');

  runtime.update(22, false, camera, { hero: 'idle-armed' });
  assert.equal(billboard.visible, false);
  assert.equal(fallback.visible, true, 'an absent requested clip restores procedural geometry');
  assert.equal(labelAnchor.visible, true);
  assert.equal(hitProxy.visible, true);

  runtime.update(23, true, camera, { hero: 'death' });
  assert.equal(billboard.visible, true);
  assert.equal(fallback.visible, false);
  assert.strictEqual(billboard.material.map, textures.get('death.png'));
  assert.deepEqual(textures.get('death.png').offset.toArray(), [0.75, 0]);
  assert.equal(labelAnchor.visible, true);
  assert.equal(hitProxy.visible, true);
  runtime.dispose();
});

test('directional sheets follow stable-root facing while the mesh stays camera-facing', async () => {
  const root = new THREE.Group();
  const fallback = new THREE.Group();
  const labelAnchor = new THREE.Object3D();
  const hitProxy = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.5, 0.5));
  root.add(fallback, labelAnchor, hitProxy);
  const frames = statefulEntry().clips.idle.frames;
  const manifest = [statefulEntry({
    clips: {
      idle: { directions: directionalSources('hero/idle'), frames, loop: true, safeFrame: 0 },
    },
  })];
  const textures = new Map();
  const runtime = createPixelBillboardRuntime({
    manifest, ...options,
    loadTexture: async (url) => {
      const texture = new THREE.Texture();
      texture.image = { width: 128, height: 32 };
      textures.set(url.split('/').at(-1), texture);
      return texture;
    },
  });
  runtime.mountTargets({ hero: { g: root, fallback } });
  await runtime.whenSettled();
  const billboard = root.getObjectByName('pixel-billboard:hero');
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(0, 4, 8);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld(true);

  runtime.update(0, false, camera, { hero: 'idle' });
  assert.strictEqual(billboard.material.map, textures.get('south.png'));
  root.rotation.y = Math.PI / 2;
  runtime.update(0.2, false, camera, { hero: 'idle' });
  assert.strictEqual(billboard.material.map, textures.get('east.png'));
  const billboardWorld = new THREE.Quaternion();
  const cameraWorld = new THREE.Quaternion();
  billboard.getWorldQuaternion(billboardWorld);
  camera.getWorldQuaternion(cameraWorld);
  assert.ok(billboardWorld.angleTo(cameraWorld) < 1e-7, 'plane remains camera-facing');
  assert.equal(fallback.visible, false);
  assert.equal(labelAnchor.visible, true);
  assert.equal(hitProxy.visible, true);
  runtime.dispose();
});

test('load failures and reduced texture capability retain deterministic geometry', async () => {
  const makeTarget = () => {
    const g = new THREE.Group();
    const fallback = new THREE.Group();
    g.add(fallback);
    return { g, fallback };
  };

  const failed = makeTarget();
  const errors = [];
  const wrongSize = new THREE.Texture();
  wrongSize.image = { width: 64, height: 64 };
  let wrongSizeDisposed = 0;
  wrongSize.dispose = () => { wrongSizeDisposed++; };
  const failureRuntime = createPixelBillboardRuntime({
    manifest: [entry()], ...options,
    loadTexture: async () => wrongSize,
    onError: (error) => errors.push(error.message),
  });
  failureRuntime.mountTargets({ gnoll: failed });
  await failureRuntime.whenSettled();
  assert.equal(failed.fallback.visible, true);
  assert.equal(failed.g.getObjectByName('pixel-billboard:gnoll'), undefined);
  assert.equal(wrongSizeDisposed, 1);
  assert.match(errors[0], /expected 128x128/);

  const limited = makeTarget();
  let loads = 0;
  const limitedRuntime = createPixelBillboardRuntime({
    manifest: [entry()], ...options, maxTextureSize: 64,
    loadTexture: async () => { loads++; return new THREE.Texture(); },
  });
  limitedRuntime.mountTargets({ gnoll: limited });
  await limitedRuntime.whenSettled();
  assert.equal(loads, 0);
  assert.equal(limited.fallback.visible, true);
});

test('a rejected in-flight decode cannot mutate fallback visibility after disposal', async () => {
  let rejectLoad;
  const runtime = createPixelBillboardRuntime({
    manifest: [entry()],
    assetRoot: 'https://game.test/assets/pixel/',
    pageOrigin: 'https://game.test',
    loadTexture: () => new Promise((resolve, reject) => { rejectLoad = reject; }),
  });
  const root = new THREE.Group();
  const fallback = new THREE.Group();
  root.add(fallback);
  runtime.mountTargets({ gnoll: { g: root, fallback } });

  runtime.dispose();
  // A future owner is allowed to reuse the stable target after this runtime
  // has relinquished it. The old asynchronous rejection must stay inert.
  fallback.visible = false;
  rejectLoad(new Error('late decode failure'));
  await runtime.whenSettled();
  assert.equal(fallback.visible, false);
});
