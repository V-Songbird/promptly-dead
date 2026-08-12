import * as THREE from 'three';

const ID = /^[a-z0-9][a-z0-9-]*$/;
const ENCODED_SEPARATOR = /%2f|%5c/i;
const DEFAULT_ASSET_ROOT = new URL('../assets/pixel/', import.meta.url);
export const BILLBOARD_DIRECTIONS = Object.freeze([
  'south', 'south-east', 'east', 'north-east',
  'north', 'north-west', 'west', 'south-west',
]);

function boundedNumber(value, name, min, max, integer = false) {
  if (!Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
    throw new TypeError(`${name} must be ${integer ? 'an integer' : 'a number'} from ${min} to ${max}`);
  }
  return value;
}

function tuple(value, name, length, min, max) {
  if (!Array.isArray(value) || value.length !== length) {
    throw new TypeError(`${name} must contain exactly ${length} numbers`);
  }
  return Object.freeze(value.map((part, index) => boundedNumber(part, `${name}[${index}]`, min, max)));
}

function requiredText(value, name, maxLength = 4096) {
  if (typeof value !== 'string' || !value.trim() || value.length > maxLength) {
    throw new TypeError(`${name} must be a non-empty string no longer than ${maxLength} characters`);
  }
  return value;
}

function optionalText(value, name, maxLength = 256) {
  if (value == null || value === '') return null;
  return requiredText(value, name, maxLength);
}

function provenance(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new TypeError('provenance metadata is required');
  }
  const generatedAt = requiredText(raw.generatedAt, 'provenance.generatedAt', 64);
  if (Number.isNaN(Date.parse(generatedAt))) {
    throw new TypeError('provenance.generatedAt must be an ISO date or timestamp');
  }
  const jobId = optionalText(raw.jobId, 'provenance.jobId');
  const characterId = optionalText(raw.characterId, 'provenance.characterId');
  if (!jobId && !characterId) {
    throw new TypeError('provenance requires a PixelLab jobId or characterId');
  }
  return Object.freeze({
    tool: requiredText(raw.tool, 'provenance.tool', 128),
    jobId,
    characterId,
    seed: requiredText(String(raw.seed ?? ''), 'provenance.seed', 256),
    prompt: requiredText(raw.prompt, 'provenance.prompt'),
    styleReference: requiredText(raw.styleReference, 'provenance.styleReference', 512),
    generatedAt,
  });
}

function assetUrl(src, assetRoot, pageOrigin) {
  if (typeof src !== 'string' || !src || src.length > 512 || ENCODED_SEPARATOR.test(src)) {
    throw new TypeError('src must be a plain PNG path');
  }
  const root = new URL(assetRoot);
  const url = new URL(src, root);
  const allowedOrigin = pageOrigin ?? root.origin;
  const rootPath = decodeURIComponent(root.pathname.endsWith('/') ? root.pathname : `${root.pathname}/`);
  const path = decodeURIComponent(url.pathname);
  if ((url.protocol !== 'http:' && url.protocol !== 'https:')
      || root.origin !== allowedOrigin || url.origin !== allowedOrigin
      || url.username || url.password || url.search || url.hash
      || !path.startsWith(rootPath) || path.includes('\\') || !/\.png$/i.test(path)) {
    throw new TypeError('src must resolve to a same-origin PNG below the pixel asset root');
  }
  return url.href;
}

function normalizeFrames(frames, name) {
  if (!frames || typeof frames !== 'object' || Array.isArray(frames)) {
    throw new TypeError(`${name} metadata is required`);
  }
  const normalized = Object.freeze({
    width: boundedNumber(frames.width, `${name}.width`, 1, 512, true),
    height: boundedNumber(frames.height, `${name}.height`, 1, 512, true),
    columns: boundedNumber(frames.columns, `${name}.columns`, 1, 32, true),
    rows: boundedNumber(frames.rows, `${name}.rows`, 1, 32, true),
    count: boundedNumber(frames.count, `${name}.count`, 1, 256, true),
    fps: boundedNumber(frames.fps, `${name}.fps`, 0, 30),
  });
  if (normalized.count > normalized.columns * normalized.rows) {
    throw new RangeError(`${name}.count exceeds the declared sprite-sheet grid`);
  }
  return normalized;
}

function normalizeClip(name, raw, assetRoot, pageOrigin) {
  if (!ID.test(name) || !raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new TypeError('clip names must be lowercase kebab-case objects');
  }
  const frames = normalizeFrames(raw.frames, `clips.${name}.frames`);
  if (raw.loop != null && typeof raw.loop !== 'boolean') {
    throw new TypeError(`clips.${name}.loop must be a boolean`);
  }
  let directions = null;
  let url = null;
  if (raw.directions == null) {
    url = assetUrl(raw.src, assetRoot, pageOrigin);
  } else {
    if (raw.src != null || !raw.directions || typeof raw.directions !== 'object'
        || Array.isArray(raw.directions)) {
      throw new TypeError(`clips.${name} must use either src or directions`);
    }
    const keys = Object.keys(raw.directions);
    if (keys.length !== BILLBOARD_DIRECTIONS.length
        || keys.some((direction) => !BILLBOARD_DIRECTIONS.includes(direction))) {
      throw new TypeError(`clips.${name}.directions must declare all eight canonical directions`);
    }
    directions = {};
    for (const direction of BILLBOARD_DIRECTIONS) {
      directions[direction] = assetUrl(raw.directions[direction], assetRoot, pageOrigin);
    }
    Object.freeze(directions);
    url = directions.south;
  }
  return Object.freeze({
    name,
    url,
    directions,
    frames,
    loop: raw.loop ?? true,
    safeFrame: boundedNumber(raw.safeFrame ?? 0, `clips.${name}.safeFrame`, 0, frames.count - 1, true),
  });
}

/** Validates and freezes the presentation metadata consumed by the renderer. */
export function normalizePixelAsset(raw, options = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !ID.test(raw.id ?? '')) {
    throw new TypeError('pixel asset id must be a lowercase kebab-case entity id');
  }
  if (raw.reviewStatus !== 'approved') {
    throw new TypeError('reviewStatus must be approved before an asset enters the runtime manifest');
  }
  if (raw.castShadow != null && typeof raw.castShadow !== 'boolean') {
    throw new TypeError('castShadow must be a boolean');
  }
  const assetRoot = options.assetRoot ?? DEFAULT_ASSET_ROOT;
  const pageOrigin = options.pageOrigin;
  let rawClips;
  if (raw.clips == null) {
    rawClips = { idle: { src: raw.src, frames: raw.frames } };
  } else {
    if (!raw.clips || typeof raw.clips !== 'object' || Array.isArray(raw.clips)
        || !Object.keys(raw.clips).length || Object.keys(raw.clips).length > 16) {
      throw new TypeError('clips must contain from 1 to 16 named clip objects');
    }
    if (raw.src != null || raw.frames != null) {
      throw new TypeError('use either clips or the legacy src and frames fields, not both');
    }
    rawClips = raw.clips;
  }
  const clips = {};
  for (const [name, clip] of Object.entries(rawClips)) {
    clips[name] = normalizeClip(name, clip, assetRoot, pageOrigin);
  }
  Object.freeze(clips);
  const defaultClip = raw.defaultClip ?? 'idle';
  if (!ID.test(defaultClip) || !clips[defaultClip]) {
    throw new TypeError('defaultClip must name one declared clip');
  }
  const defaultEntry = clips[defaultClip];
  return Object.freeze({
    id: raw.id,
    defaultClip,
    clips,
    // Compatibility aliases for callers that consume one static/idle sheet.
    url: defaultEntry.url,
    frames: defaultEntry.frames,
    scale: tuple(raw.scale, 'scale', 2, 0.01, 32),
    offset: tuple(raw.offset, 'offset', 3, -32, 32),
    anchor: tuple(raw.anchor, 'anchor', 2, 0, 1),
    alphaTest: boundedNumber(raw.alphaTest ?? 0.2, 'alphaTest', 0, 1),
    opacity: boundedNumber(raw.opacity ?? 1, 'opacity', 0.01, 1),
    castShadow: raw.castShadow !== false,
    reviewStatus: 'approved',
    provenance: provenance(raw.provenance),
  });
}

/** Invalid or duplicate entries are rejected independently so geometry stays usable. */
export function compilePixelManifest(manifest, options = {}) {
  if (!Array.isArray(manifest)) return Object.freeze([]);
  const entries = [];
  const ids = new Set();
  for (const raw of manifest) {
    try {
      const entry = normalizePixelAsset(raw, options);
      if (ids.has(entry.id)) throw new TypeError(`duplicate pixel asset id: ${entry.id}`);
      ids.add(entry.id);
      entries.push(entry);
    } catch (error) {
      try { options.onReject?.(error, raw); } catch { /* diagnostics cannot break fallback */ }
    }
  }
  return Object.freeze(entries);
}

export function spriteFrameUv(index, frames) {
  const frame = Math.max(0, Math.min(frames.count - 1, Math.floor(index)));
  const column = frame % frames.columns;
  const row = Math.floor(frame / frames.columns);
  return Object.freeze({
    repeat: Object.freeze([1 / frames.columns, 1 / frames.rows]),
    offset: Object.freeze([column / frames.columns, 1 - (row + 1) / frames.rows]),
  });
}

/**
 * Pure presentation selector for the first reviewed billboard pilot. Inputs are
 * booleans already known by the renderer; this helper never reads or mutates
 * game state. Death wins over attack, and attack wins over locomotion.
 */
export function selectPilotBillboardClips({ hero = {}, gnoll = {} } = {}) {
  const action = hero.dead ? 'death'
    : hero.attacking ? 'attack'
      : hero.walking ? 'walk' : 'idle';
  // An armed hero must never borrow an unarmed presentation. If a reviewed
  // armed clip is absent or still loading, the runtime deliberately restores
  // the procedural fallback, whose sword is driven by deterministic inventory.
  const heroClip = hero.armed ? `armed-${action}` : action;
  return Object.freeze({
    hero: heroClip,
    gnoll: gnoll.alive === false ? 'death' : 'idle',
  });
}

/** Maps a stable root's local +Z facing into the fixed camera's screen compass. */
export function selectBillboardDirection(root, camera) {
  if (!(root instanceof THREE.Object3D) || !(camera instanceof THREE.Camera)) return 'south';
  const rootWorld = new THREE.Quaternion();
  const cameraWorld = new THREE.Quaternion();
  root.getWorldQuaternion(rootWorld);
  camera.getWorldQuaternion(cameraWorld);
  const facing = new THREE.Vector3(0, 0, 1).applyQuaternion(rootWorld);
  const east = new THREE.Vector3(1, 0, 0).applyQuaternion(cameraWorld);
  const south = new THREE.Vector3(0, 0, 1).applyQuaternion(cameraWorld);
  facing.y = 0;
  east.y = 0;
  south.y = 0;
  if (facing.lengthSq() < 1e-8 || east.lengthSq() < 1e-8 || south.lengthSq() < 1e-8) {
    return 'south';
  }
  facing.normalize();
  east.normalize();
  south.normalize();
  const angle = Math.atan2(facing.dot(east), facing.dot(south));
  const octant = (Math.round(angle / (Math.PI / 4)) + 8) % 8;
  return BILLBOARD_DIRECTIONS[octant];
}

async function defaultLoadTexture(url) {
  if (typeof fetch !== 'function' || typeof createImageBitmap !== 'function') {
    throw new Error('this browser cannot decode reviewed pixel assets safely');
  }
  const response = await fetch(url, {
    mode: 'same-origin',
    credentials: 'same-origin',
    redirect: 'error',
    cache: 'force-cache',
  });
  if (!response.ok || response.type === 'opaque') {
    throw new Error(`pixel asset request failed (${response.status || 'opaque'})`);
  }
  const contentType = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
  if (contentType !== 'image/png') throw new TypeError('pixel asset response must be image/png');
  // Three cannot apply Texture.flipY or Texture.premultiplyAlpha after an
  // ImageBitmap has been decoded. Configure both at decode time so the usual
  // bottom-left WebGL UV convention and crisp straight-alpha pixel edges hold.
  const image = await createImageBitmap(await response.blob(), {
    imageOrientation: 'flipY',
    premultiplyAlpha: 'none',
    colorSpaceConversion: 'none',
  });
  const texture = new THREE.Texture(image);
  texture.needsUpdate = true;
  return texture;
}

function imageSize(texture) {
  const image = texture?.source?.data ?? texture?.image;
  return [image?.naturalWidth ?? image?.videoWidth ?? image?.width,
    image?.naturalHeight ?? image?.videoHeight ?? image?.height];
}

function contains(root, child) {
  let found = false;
  root.traverse((object) => { if (object === child) found = true; });
  return found;
}

function disposeTexture(texture) {
  const image = texture?.source?.data ?? texture?.image;
  image?.close?.();
  texture?.dispose?.();
}

/**
 * Attaches optional camera-facing planes to stable entity roots. A target is
 * eligible only when it exposes separate `g` and `fallback` Object3Ds; labels,
 * hit proxies, stamps, and causal rigging therefore remain siblings and live.
 */
export function createPixelBillboardRuntime({
  manifest,
  assetRoot = DEFAULT_ASSET_ROOT,
  pageOrigin = globalThis.location?.origin,
  enabled = true,
  maxTextureSize = Infinity,
  loadTexture,
  onError,
} = {}) {
  const entries = compilePixelManifest(manifest, { assetRoot, pageOrigin, onReject: onError });
  const fetchTexture = loadTexture ?? defaultLoadTexture;
  const records = new Map();
  const pending = new Set();
  const cameraWorld = new THREE.Quaternion();
  const parentWorld = new THREE.Quaternion();
  let disposed = false;

  function report(error, entry, clip, direction) {
    try { onError?.(error, entry, clip, direction); } catch { /* diagnostics cannot break fallback */ }
  }

  function ensureMesh(record, texture) {
    if (record.mesh) return;
    const { entry, target } = record;
    const geometry = new THREE.PlaneGeometry(...entry.scale);
    geometry.translate(
      entry.scale[0] * (0.5 - entry.anchor[0]),
      entry.scale[1] * (entry.anchor[1] - 0.5),
      0,
    );
    const material = new THREE.MeshBasicMaterial({
      map: texture,
      transparent: true,
      alphaTest: entry.alphaTest,
      opacity: entry.opacity,
      depthWrite: true,
      side: THREE.DoubleSide,
      toneMapped: false,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = `pixel-billboard:${entry.id}`;
    mesh.position.fromArray(entry.offset);
    mesh.userData.pixelBillboard = entry.id;
    mesh.visible = false;
    mesh.renderOrder = 1;
    target.g.add(mesh);
    let shadow = null;
    if (entry.castShadow) {
      const shadowGeometry = new THREE.CircleGeometry(entry.scale[0] * 0.22, 20);
      const shadowMaterial = new THREE.MeshBasicMaterial({
        color: 0x000000,
        transparent: true,
        opacity: 0.24 * entry.opacity,
        depthWrite: false,
        toneMapped: false,
      });
      shadow = new THREE.Mesh(shadowGeometry, shadowMaterial);
      shadow.name = `pixel-shadow:${entry.id}`;
      shadow.rotation.x = -Math.PI / 2;
      shadow.scale.y = 0.48;
      shadow.position.set(entry.offset[0], Math.max(0.012, entry.offset[1] + 0.012), entry.offset[2]);
      shadow.visible = false;
      target.g.add(shadow);
      record.shadowGeometry = shadowGeometry;
      record.shadowMaterial = shadowMaterial;
      record.shadow = shadow;
    }
    record.geometry = geometry;
    record.material = material;
    record.mesh = mesh;
  }

  function showFallback(record) {
    if (record.mesh) record.mesh.visible = false;
    if (record.shadow) record.shadow.visible = false;
    record.target.fallback.visible = record.fallbackVisible;
    record.activeClip = null;
    record.activeDirection = null;
    record.frameSource = null;
    record.frame = -1;
  }

  function applyFrame(record, clipState, sourceState, index) {
    const source = `${clipState.clip.name}:${sourceState.direction}`;
    if (record.frameSource === source && record.frame === index) return;
    const uv = spriteFrameUv(index, clipState.clip.frames);
    sourceState.texture.repeat.set(...uv.repeat);
    sourceState.texture.offset.set(...uv.offset);
    record.frameSource = source;
    record.frame = index;
  }

  function activateClip(record, name, direction, timeSeconds) {
    record.requestedClip = name;
    record.requestedDirection = direction;
    record.lastTime = Number.isFinite(timeSeconds) ? Math.max(0, timeSeconds) : 0;
    const clipState = record.clips.get(name);
    const sourceDirection = clipState?.clip.directions ? direction : 'default';
    const sourceState = clipState?.sources.get(sourceDirection);
    if (sourceState?.status !== 'ready') {
      showFallback(record);
      return null;
    }
    ensureMesh(record, sourceState.texture);
    const clipChanged = record.activeClip !== name;
    if (clipChanged) {
      record.clipStartedAt = record.lastTime;
    }
    if (clipChanged || record.activeDirection !== sourceDirection) {
      record.activeClip = name;
      record.activeDirection = sourceDirection;
      record.frameSource = null;
      record.frame = -1;
      record.material.map = sourceState.texture;
      record.material.needsUpdate = true;
    }
    record.mesh.visible = true;
    if (record.shadow) record.shadow.visible = true;
    record.target.fallback.visible = false;
    return { clipState, sourceState };
  }

  async function loadSource(entry, record, clipState, sourceState) {
    let texture;
    try {
      texture = await fetchTexture(sourceState.url);
      if (disposed || records.get(entry.id) !== record) {
        disposeTexture(texture);
        return;
      }
      const { frames } = clipState.clip;
      const [width, height] = imageSize(texture);
      const expectedWidth = frames.width * frames.columns;
      const expectedHeight = frames.height * frames.rows;
      if (width !== expectedWidth || height !== expectedHeight) {
        throw new RangeError(`${clipState.clip.name} sprite sheet is ${width}x${height}; expected ${expectedWidth}x${expectedHeight}`);
      }

      texture.colorSpace = THREE.SRGBColorSpace;
      texture.magFilter = THREE.NearestFilter;
      texture.minFilter = THREE.NearestFilter;
      texture.generateMipmaps = false;
      texture.wrapS = THREE.ClampToEdgeWrapping;
      texture.wrapT = THREE.ClampToEdgeWrapping;
      texture.needsUpdate = true;
      sourceState.texture = texture;
      sourceState.status = 'ready';
      const requestedDirection = clipState.clip.directions ? record.requestedDirection : 'default';
      if (record.requestedClip === clipState.clip.name
          && requestedDirection === sourceState.direction) {
        const active = activateClip(
          record, clipState.clip.name, record.requestedDirection, record.lastTime,
        );
        if (active) applyFrame(record, active.clipState, active.sourceState, 0);
      }
    } catch (error) {
      disposeTexture(texture);
      // A rejected decode may settle after page teardown. At that point this
      // runtime no longer owns the target's visibility or error channel.
      if (disposed || records.get(entry.id) !== record) return;
      sourceState.status = 'failed';
      const requestedDirection = clipState.clip.directions ? record.requestedDirection : 'default';
      if (record.requestedClip === clipState.clip.name
          && requestedDirection === sourceState.direction) showFallback(record);
      report(error, entry, clipState.clip, sourceState.direction);
    }
  }

  function mountTargets(targets) {
    if (disposed || !enabled || !entries.length) return;
    for (const entry of entries) {
      if (records.has(entry.id)) continue;
      const target = targets instanceof Map ? targets.get(entry.id) : targets?.[entry.id];
      if (!(target?.g instanceof THREE.Object3D) || !(target?.fallback instanceof THREE.Object3D)
          || target.g === target.fallback || !contains(target.g, target.fallback)) continue;
      const record = {
        entry, target, clips: new Map(), requestedClip: entry.defaultClip,
        requestedDirection: 'south',
        activeClip: null, clipStartedAt: 0, lastTime: 0,
        activeDirection: null, frameSource: null, frame: -1,
        fallbackVisible: target.fallback.visible,
      };
      records.set(entry.id, record);
      for (const clip of Object.values(entry.clips)) {
        const clipState = { clip, sources: new Map() };
        record.clips.set(clip.name, clipState);
        const sheetWidth = clip.frames.width * clip.frames.columns;
        const sheetHeight = clip.frames.height * clip.frames.rows;
        const sources = clip.directions ?? { default: clip.url };
        for (const [direction, url] of Object.entries(sources)) {
          const sourceState = { direction, url, status: 'unavailable', texture: null };
          clipState.sources.set(direction, sourceState);
          if (sheetWidth > maxTextureSize || sheetHeight > maxTextureSize) continue;
          sourceState.status = 'loading';
          const job = loadSource(entry, record, clipState, sourceState);
          pending.add(job);
          job.finally(() => pending.delete(job));
        }
      }
    }
  }

  function update(timeSeconds, reduceMotion, camera, clipStates = {}) {
    if (disposed || !camera) return;
    camera.getWorldQuaternion(cameraWorld);
    for (const record of records.values()) {
      const desired = clipStates instanceof Map
        ? clipStates.get(record.entry.id) : clipStates?.[record.entry.id];
      const name = typeof desired === 'string' ? desired : record.entry.defaultClip;
      const declaredClip = record.clips.get(name);
      const direction = declaredClip?.clip.directions
        ? selectBillboardDirection(record.target.g, camera) : 'default';
      const active = activateClip(record, name, direction, timeSeconds);
      if (!active) continue;
      record.target.g.getWorldQuaternion(parentWorld);
      record.mesh.quaternion.copy(parentWorld.invert().multiply(cameraWorld));
      const { frames, loop, safeFrame } = active.clipState.clip;
      const elapsed = Math.max(0, record.lastTime - record.clipStartedAt);
      const tick = Math.floor(elapsed * frames.fps);
      const frame = reduceMotion || frames.fps === 0 ? safeFrame
        : loop ? tick % frames.count : Math.min(frames.count - 1, tick);
      applyFrame(record, active.clipState, active.sourceState, frame);
    }
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    const textures = new Set();
    for (const record of records.values()) {
      if (record.mesh) record.target.g.remove(record.mesh);
      if (record.shadow) record.target.g.remove(record.shadow);
      record.geometry?.dispose();
      record.material?.dispose();
      record.shadowGeometry?.dispose();
      record.shadowMaterial?.dispose();
      for (const clipState of record.clips.values()) {
        for (const sourceState of clipState.sources.values()) {
          if (sourceState.texture) textures.add(sourceState.texture);
        }
      }
      record.target.fallback.visible = record.fallbackVisible;
    }
    for (const texture of textures) disposeTexture(texture);
    records.clear();
  }

  return Object.freeze({
    entryCount: entries.length,
    mountTargets,
    update,
    dispose,
    whenSettled: () => Promise.allSettled([...pending]),
  });
}
