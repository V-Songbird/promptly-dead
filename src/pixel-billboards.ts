import * as THREE from 'three';

type BillboardDirection = 'south' | 'south-east' | 'east' | 'north-east'
  | 'north' | 'north-west' | 'west' | 'south-west';
type SourceDirection = BillboardDirection | 'default';
type SourceStatus = 'unavailable' | 'loading' | 'ready' | 'failed';
type NumberPair = readonly [number, number];
type NumberTriple = readonly [number, number, number];

interface PixelFrames {
  readonly width: number;
  readonly height: number;
  readonly columns: number;
  readonly rows: number;
  readonly count: number;
  readonly fps: number;
}

interface PixelProvenance {
  readonly tool: string;
  readonly jobId: string | null;
  readonly characterId: string | null;
  readonly seed: string;
  readonly prompt: string;
  readonly styleReference: string;
  readonly generatedAt: string;
}

interface PixelClip {
  readonly name: string;
  readonly url: string;
  readonly directions: Readonly<Record<BillboardDirection, string>> | null;
  readonly frames: PixelFrames;
  readonly loop: boolean;
  readonly safeFrame: number;
}

interface PixelAsset {
  readonly id: string;
  readonly defaultClip: string;
  readonly clips: Readonly<Record<string, PixelClip>>;
  readonly url: string;
  readonly frames: PixelFrames;
  readonly scale: NumberPair;
  readonly offset: NumberTriple;
  readonly anchor: NumberPair;
  readonly alphaTest: number;
  readonly opacity: number;
  readonly castShadow: boolean;
  readonly reviewStatus: 'approved';
  readonly provenance: PixelProvenance;
}

interface BillboardTarget {
  readonly g: THREE.Object3D;
  readonly fallback: THREE.Object3D;
}

interface TextureDimensions {
  readonly width?: number;
  readonly height?: number;
  readonly naturalWidth?: number;
  readonly naturalHeight?: number;
  readonly videoWidth?: number;
  readonly videoHeight?: number;
  close?(): void;
}

interface SourceStateBase {
  readonly direction: SourceDirection;
  readonly url: string;
}

type SourceState =
  | (SourceStateBase & { readonly status: Exclude<SourceStatus, 'ready'>; readonly texture: null })
  | (SourceStateBase & { readonly status: 'ready'; readonly texture: THREE.Texture });

interface ClipState {
  readonly clip: PixelClip;
  readonly sources: Map<SourceDirection, SourceState>;
}

interface BillboardRecord {
  readonly entry: PixelAsset;
  readonly target: BillboardTarget;
  readonly clips: Map<string, ClipState>;
  requestedClip: string;
  requestedDirection: SourceDirection;
  activeClip: string | null;
  clipStartedAt: number;
  lastTime: number;
  activeDirection: SourceDirection | null;
  frameSource: string | null;
  frame: number;
  readonly fallbackVisible: boolean;
  geometry?: THREE.PlaneGeometry;
  material?: THREE.MeshBasicMaterial;
  mesh?: THREE.Mesh<THREE.PlaneGeometry, THREE.MeshBasicMaterial>;
  shadowGeometry?: THREE.CircleGeometry;
  shadowMaterial?: THREE.MeshBasicMaterial;
  shadow?: THREE.Mesh<THREE.CircleGeometry, THREE.MeshBasicMaterial>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function read(value: unknown, key: string): unknown {
  return isRecord(value) ? value[key] : undefined;
}

function assetRootOption(value: unknown): string | URL | undefined {
  if (value == null) return undefined;
  if (typeof value === 'string' || value instanceof URL) return value;
  throw new TypeError('assetRoot must be a URL or URL string');
}

function pageOriginOption(value: unknown): string | null | undefined {
  if (value == null) return value;
  if (typeof value === 'string') return value;
  throw new TypeError('pageOrigin must be a string');
}

function invokeCallback(callback: unknown, args: readonly unknown[]): void {
  if (typeof callback === 'function') Reflect.apply(callback, undefined, args);
}

function textureLoader(value: unknown): (url: string) => Promise<unknown> {
  if (value == null) return defaultLoadTexture;
  if (typeof value !== 'function') {
    return () => Promise.reject(new TypeError('loadTexture must be a function'));
  }
  return async (url: string): Promise<unknown> => {
    const result: unknown = Reflect.apply(value, undefined, [url]);
    return await Promise.resolve(result);
  };
}

function isBillboardDirection(value: string): value is BillboardDirection {
  return BILLBOARD_DIRECTIONS.some((direction) => direction === value);
}

function isTexture(value: unknown): value is THREE.Texture {
  return value instanceof THREE.Texture;
}

function completeDirections(
  value: Partial<Record<BillboardDirection, string>>,
): Record<BillboardDirection, string> {
  const required = (direction: BillboardDirection): string => {
    const url = value[direction];
    if (url === undefined) throw new TypeError('all eight canonical directions are required');
    return url;
  };
  return {
    south: required('south'),
    'south-east': required('south-east'),
    east: required('east'),
    'north-east': required('north-east'),
    north: required('north'),
    'north-west': required('north-west'),
    west: required('west'),
    'south-west': required('south-west'),
  };
}

function textureDimensions(value: unknown): TextureDimensions | null {
  if (!isRecord(value)) return null;
  return value;
}

function defaultPageOrigin(): string | undefined {
  const origin = read(read(globalThis, 'location'), 'origin');
  return typeof origin === 'string' ? origin : undefined;
}

function seedText(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'string' || typeof value === 'number'
      || typeof value === 'boolean' || typeof value === 'bigint' || typeof value === 'symbol') {
    return String(value);
  }
  return Object.prototype.toString.call(value);
}

function lookupUnknown(container: unknown, key: string): unknown {
  if (container instanceof Map) {
    const result: unknown = container.get(key);
    return result;
  }
  return read(container, key);
}

function isBillboardTarget(value: unknown): value is BillboardTarget {
  return isRecord(value)
    && value['g'] instanceof THREE.Object3D
    && value['fallback'] instanceof THREE.Object3D;
}

const ID = /^[a-z0-9][a-z0-9-]*$/;
const ENCODED_SEPARATOR = /%2f|%5c/i;
const DEFAULT_ASSET_ROOT = new URL('../assets/pixel/', import.meta.url);
export const BILLBOARD_DIRECTIONS: readonly BillboardDirection[] = Object.freeze([
  'south', 'south-east', 'east', 'north-east',
  'north', 'north-west', 'west', 'south-west',
]);

function boundedNumber(value: unknown, name: string, min: number, max: number, integer = false): number {
  if (typeof value !== 'number' || !Number.isFinite(value)
      || value < min || value > max || (integer && !Number.isInteger(value))) {
    throw new TypeError(`${name} must be ${integer ? 'an integer' : 'a number'} from ${String(min)} to ${String(max)}`);
  }
  return value;
}

function tuple(value: unknown, name: string, length: 2, min: number, max: number): NumberPair;
function tuple(value: unknown, name: string, length: 3, min: number, max: number): NumberTriple;
function tuple(
  value: unknown, name: string, length: 2 | 3, min: number, max: number,
): NumberPair | NumberTriple {
  if (!Array.isArray(value) || value.length !== length) {
    throw new TypeError(`${name} must contain exactly ${String(length)} numbers`);
  }
  if (length === 2) {
    return Object.freeze([
      boundedNumber(value[0], `${name}[0]`, min, max),
      boundedNumber(value[1], `${name}[1]`, min, max),
    ]);
  }
  return Object.freeze([
    boundedNumber(value[0], `${name}[0]`, min, max),
    boundedNumber(value[1], `${name}[1]`, min, max),
    boundedNumber(value[2], `${name}[2]`, min, max),
  ]);
}

function requiredText(value: unknown, name: string, maxLength = 4096): string {
  if (typeof value !== 'string' || !value.trim() || value.length > maxLength) {
    throw new TypeError(`${name} must be a non-empty string no longer than ${String(maxLength)} characters`);
  }
  return value;
}

function optionalText(value: unknown, name: string, maxLength = 256): string | null {
  if (value == null || value === '') return null;
  return requiredText(value, name, maxLength);
}

function provenance(raw: unknown): PixelProvenance {
  if (!isRecord(raw)) {
    throw new TypeError('provenance metadata is required');
  }
  const generatedAt = requiredText(raw['generatedAt'], 'provenance.generatedAt', 64);
  if (Number.isNaN(Date.parse(generatedAt))) {
    throw new TypeError('provenance.generatedAt must be an ISO date or timestamp');
  }
  const jobId = optionalText(raw['jobId'], 'provenance.jobId');
  const characterId = optionalText(raw['characterId'], 'provenance.characterId');
  if (!jobId && !characterId) {
    throw new TypeError('provenance requires a PixelLab jobId or characterId');
  }
  return Object.freeze({
    tool: requiredText(raw['tool'], 'provenance.tool', 128),
    jobId,
    characterId,
    seed: requiredText(seedText(raw['seed']), 'provenance.seed', 256),
    prompt: requiredText(raw['prompt'], 'provenance.prompt'),
    styleReference: requiredText(raw['styleReference'], 'provenance.styleReference', 512),
    generatedAt,
  });
}

function assetUrl(
  src: unknown,
  assetRoot: string | URL,
  pageOrigin: string | null | undefined,
): string {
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

function normalizeFrames(frames: unknown, name: string): PixelFrames {
  if (!isRecord(frames)) {
    throw new TypeError(`${name} metadata is required`);
  }
  const normalized = Object.freeze({
    width: boundedNumber(frames['width'], `${name}.width`, 1, 512, true),
    height: boundedNumber(frames['height'], `${name}.height`, 1, 512, true),
    columns: boundedNumber(frames['columns'], `${name}.columns`, 1, 32, true),
    rows: boundedNumber(frames['rows'], `${name}.rows`, 1, 32, true),
    count: boundedNumber(frames['count'], `${name}.count`, 1, 256, true),
    fps: boundedNumber(frames['fps'], `${name}.fps`, 0, 30),
  });
  if (normalized.count > normalized.columns * normalized.rows) {
    throw new RangeError(`${name}.count exceeds the declared sprite-sheet grid`);
  }
  return normalized;
}

function normalizeClip(
  name: string,
  raw: unknown,
  assetRoot: string | URL,
  pageOrigin: string | null | undefined,
): PixelClip {
  if (!ID.test(name) || !isRecord(raw)) {
    throw new TypeError('clip names must be lowercase kebab-case objects');
  }
  const frames = normalizeFrames(raw['frames'], `clips.${name}.frames`);
  if (raw['loop'] != null && typeof raw['loop'] !== 'boolean') {
    throw new TypeError(`clips.${name}.loop must be a boolean`);
  }
  let directions: Record<BillboardDirection, string> | null = null;
  let url: string;
  if (raw['directions'] == null) {
    url = assetUrl(raw['src'], assetRoot, pageOrigin);
  } else {
    const rawDirections = raw['directions'];
    if (raw['src'] != null || !isRecord(rawDirections)) {
      throw new TypeError(`clips.${name} must use either src or directions`);
    }
    const keys = Object.keys(rawDirections);
    if (keys.length !== BILLBOARD_DIRECTIONS.length
        || keys.some((direction) => !isBillboardDirection(direction))) {
      throw new TypeError(`clips.${name}.directions must declare all eight canonical directions`);
    }
    const normalizedDirections: Partial<Record<BillboardDirection, string>> = {};
    for (const direction of BILLBOARD_DIRECTIONS) {
      normalizedDirections[direction] = assetUrl(rawDirections[direction], assetRoot, pageOrigin);
    }
    const south = normalizedDirections['south'];
    if (south === undefined) throw new TypeError(`clips.${name}.directions requires south`);
    directions = completeDirections(normalizedDirections);
    Object.freeze(directions);
    url = south;
  }
  return Object.freeze({
    name,
    url,
    directions,
    frames,
    loop: typeof raw['loop'] === 'boolean' ? raw['loop'] : true,
    safeFrame: boundedNumber(raw['safeFrame'] ?? 0, `clips.${name}.safeFrame`, 0, frames.count - 1, true),
  });
}

/** Validates and freezes the presentation metadata consumed by the renderer. */
export function normalizePixelAsset(raw: unknown, options: unknown = {}): PixelAsset {
  if (!isRecord(raw) || typeof raw['id'] !== 'string' || !ID.test(raw['id'])) {
    throw new TypeError('pixel asset id must be a lowercase kebab-case entity id');
  }
  if (raw['reviewStatus'] !== 'approved') {
    throw new TypeError('reviewStatus must be approved before an asset enters the runtime manifest');
  }
  if (raw['castShadow'] != null && typeof raw['castShadow'] !== 'boolean') {
    throw new TypeError('castShadow must be a boolean');
  }
  const assetRoot = assetRootOption(read(options, 'assetRoot')) ?? DEFAULT_ASSET_ROOT;
  const pageOrigin = pageOriginOption(read(options, 'pageOrigin'));
  let rawClips: Record<string, unknown>;
  if (raw['clips'] == null) {
    rawClips = { idle: { src: raw['src'], frames: raw['frames'] } };
  } else {
    if (!isRecord(raw['clips'])
        || !Object.keys(raw['clips']).length || Object.keys(raw['clips']).length > 16) {
      throw new TypeError('clips must contain from 1 to 16 named clip objects');
    }
    if (raw['src'] != null || raw['frames'] != null) {
      throw new TypeError('use either clips or the legacy src and frames fields, not both');
    }
    rawClips = raw['clips'];
  }
  const clips: Record<string, PixelClip> = {};
  for (const [name, clip] of Object.entries(rawClips)) {
    clips[name] = normalizeClip(name, clip, assetRoot, pageOrigin);
  }
  Object.freeze(clips);
  const rawDefaultClip = raw['defaultClip'];
  const defaultClip = typeof rawDefaultClip === 'string' ? rawDefaultClip : 'idle';
  if (!ID.test(defaultClip) || clips[defaultClip] === undefined) {
    throw new TypeError('defaultClip must name one declared clip');
  }
  const defaultEntry = clips[defaultClip];
  return Object.freeze({
    id: raw['id'],
    defaultClip,
    clips,
    // Compatibility aliases for callers that consume one static/idle sheet.
    url: defaultEntry.url,
    frames: defaultEntry.frames,
    scale: tuple(raw['scale'], 'scale', 2, 0.01, 32),
    offset: tuple(raw['offset'], 'offset', 3, -32, 32),
    anchor: tuple(raw['anchor'], 'anchor', 2, 0, 1),
    alphaTest: boundedNumber(raw['alphaTest'] ?? 0.2, 'alphaTest', 0, 1),
    opacity: boundedNumber(raw['opacity'] ?? 1, 'opacity', 0.01, 1),
    castShadow: raw['castShadow'] !== false,
    reviewStatus: 'approved',
    provenance: provenance(raw['provenance']),
  });
}

/** Invalid or duplicate entries are rejected independently so geometry stays usable. */
export function compilePixelManifest(
  manifest: unknown,
  options: unknown = {},
): readonly PixelAsset[] {
  if (!Array.isArray(manifest)) return Object.freeze([]);
  const entries: PixelAsset[] = [];
  const ids = new Set<string>();
  for (const raw of manifest) {
    try {
      const entry = normalizePixelAsset(raw, options);
      if (ids.has(entry.id)) throw new TypeError(`duplicate pixel asset id: ${entry.id}`);
      ids.add(entry.id);
      entries.push(entry);
    } catch (error) {
      try {
        invokeCallback(read(options, 'onReject'), [error, raw]);
      } catch { /* diagnostics cannot break fallback */ }
    }
  }
  return Object.freeze(entries);
}

interface SpriteFrameUv {
  readonly repeat: NumberPair;
  readonly offset: NumberPair;
}

export function spriteFrameUv(index: number, frames: PixelFrames): SpriteFrameUv {
  const frame = Math.max(0, Math.min(frames.count - 1, Math.floor(index)));
  const column = frame % frames.columns;
  const row = Math.floor(frame / frames.columns);
  const repeat: NumberPair = Object.freeze([1 / frames.columns, 1 / frames.rows]);
  const offset: NumberPair = Object.freeze([
    column / frames.columns, 1 - (row + 1) / frames.rows,
  ]);
  return Object.freeze({ repeat, offset });
}

/**
 * Pure presentation selector for the first reviewed billboard pilot. Inputs are
 * booleans already known by the renderer; this helper never reads or mutates
 * game state. Death wins over attack, and attack wins over locomotion.
 * @param {{
 *   hero?: {dead?: boolean, attacking?: boolean, walking?: boolean, armed?: boolean},
 *   gnoll?: {alive?: boolean},
 * }} [states]
 */
interface PilotStates {
  readonly hero?: {
    readonly dead?: boolean;
    readonly attacking?: boolean;
    readonly walking?: boolean;
    readonly armed?: boolean;
  };
  readonly gnoll?: { readonly alive?: boolean };
}

export function selectPilotBillboardClips(
  { hero = {}, gnoll = {} }: PilotStates = {},
): Readonly<{ hero: string; gnoll: string }> {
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
export function selectBillboardDirection(root: unknown, camera: unknown): BillboardDirection {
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
  return BILLBOARD_DIRECTIONS[octant] ?? 'south';
}

async function defaultLoadTexture(url: string): Promise<THREE.Texture<ImageBitmap>> {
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
    throw new Error(`pixel asset request failed (${String(response.status || 'opaque')})`);
  }
  const contentType = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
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

function imageSize(texture: THREE.Texture): readonly [number | undefined, number | undefined] {
  const image = textureDimensions(texture.source.data) ?? textureDimensions(texture.image);
  return [image?.naturalWidth ?? image?.videoWidth ?? image?.width,
    image?.naturalHeight ?? image?.videoHeight ?? image?.height];
}

function contains(root: THREE.Object3D, child: THREE.Object3D): boolean {
  let found = false;
  root.traverse((object) => { if (object === child) found = true; });
  return found;
}

function disposeTexture(texture: THREE.Texture | null | undefined): void {
  if (!texture) return;
  const image = textureDimensions(texture.source.data) ?? textureDimensions(texture.image);
  image?.close?.();
  texture.dispose();
}

/**
 * Attaches optional camera-facing planes to stable entity roots. A target is
 * eligible only when it exposes separate `g` and `fallback` Object3Ds; labels,
 * hit proxies, stamps, and causal rigging therefore remain siblings and live.
 * @param {{
 *   manifest?: readonly unknown[],
 *   assetRoot?: string | URL,
 *   pageOrigin?: string,
 *   enabled?: boolean,
 *   maxTextureSize?: number,
 *   loadTexture?: typeof defaultLoadTexture,
 *   onError?: (error: unknown, entry?: unknown, clip?: unknown, direction?: string) => void,
 * }} [options]
 */
export function createPixelBillboardRuntime(options: unknown = {}) {
  const manifest = read(options, 'manifest');
  const assetRoot = assetRootOption(read(options, 'assetRoot')) ?? DEFAULT_ASSET_ROOT;
  const pageOriginValue = read(options, 'pageOrigin');
  const pageOrigin = pageOriginValue === undefined
    ? defaultPageOrigin() : pageOriginOption(pageOriginValue);
  const enabledValue = read(options, 'enabled');
  const enabled = enabledValue === undefined ? true : Boolean(enabledValue);
  const maxTextureSizeValue = read(options, 'maxTextureSize');
  if (maxTextureSizeValue !== undefined && typeof maxTextureSizeValue !== 'number') {
    throw new TypeError('maxTextureSize must be a number');
  }
  const maxTextureSize = maxTextureSizeValue ?? Infinity;
  const onError = read(options, 'onError');
  const normalizeOptions = {
    assetRoot,
    pageOrigin,
    onReject: (error: unknown, raw: unknown): void => {
      invokeCallback(onError, [error, raw]);
    },
  };
  const entries = compilePixelManifest(manifest, normalizeOptions);
  const fetchTexture = textureLoader(read(options, 'loadTexture'));
  const records = new Map<string, BillboardRecord>();
  const pending = new Set<Promise<void>>();
  const cameraWorld = new THREE.Quaternion();
  const parentWorld = new THREE.Quaternion();
  let disposed = false;

  function report(
    error: unknown,
    entry: PixelAsset,
    clip: PixelClip,
    direction: SourceDirection,
  ): void {
    try {
      invokeCallback(onError, [error, entry, clip, direction]);
    } catch { /* diagnostics cannot break fallback */ }
  }

  function ensureMesh(record: BillboardRecord, texture: THREE.Texture): void {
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
    mesh.userData['pixelBillboard'] = entry.id;
    mesh.visible = false;
    mesh.renderOrder = 1;
    target.g.add(mesh);
    if (entry.castShadow) {
      const shadowGeometry = new THREE.CircleGeometry(entry.scale[0] * 0.22, 20);
      const shadowMaterial = new THREE.MeshBasicMaterial({
        color: 0x000000,
        transparent: true,
        opacity: 0.24 * entry.opacity,
        depthWrite: false,
        toneMapped: false,
      });
      const shadow = new THREE.Mesh(shadowGeometry, shadowMaterial);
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

  function showFallback(record: BillboardRecord): void {
    if (record.mesh) record.mesh.visible = false;
    if (record.shadow) record.shadow.visible = false;
    record.target.fallback.visible = record.fallbackVisible;
    record.activeClip = null;
    record.activeDirection = null;
    record.frameSource = null;
    record.frame = -1;
  }

  function applyFrame(
    record: BillboardRecord,
    clipState: ClipState,
    sourceState: SourceState,
    index: number,
  ): void {
    if (sourceState.status !== 'ready') return;
    const source = `${clipState.clip.name}:${sourceState.direction}`;
    if (record.frameSource === source && record.frame === index) return;
    const uv = spriteFrameUv(index, clipState.clip.frames);
    sourceState.texture.repeat.set(...uv.repeat);
    sourceState.texture.offset.set(...uv.offset);
    record.frameSource = source;
    record.frame = index;
  }

  function activateClip(
    record: BillboardRecord,
    name: string,
    direction: SourceDirection,
    timeSeconds: number,
  ): { clipState: ClipState; sourceState: SourceState } | null {
    record.requestedClip = name;
    record.requestedDirection = direction;
    record.lastTime = Number.isFinite(timeSeconds) ? Math.max(0, timeSeconds) : 0;
    const clipState = record.clips.get(name);
    if (!clipState) {
      showFallback(record);
      return null;
    }
    const sourceDirection = clipState.clip.directions ? direction : 'default';
    const sourceState = clipState.sources.get(sourceDirection);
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
      const material = record.material;
      if (!material) return null;
      material.map = sourceState.texture;
      material.needsUpdate = true;
    }
    const mesh = record.mesh;
    if (!mesh) return null;
    mesh.visible = true;
    if (record.shadow) record.shadow.visible = true;
    record.target.fallback.visible = false;
    return { clipState, sourceState };
  }

  async function loadSource(
    entry: PixelAsset,
    record: BillboardRecord,
    clipState: ClipState,
    sourceState: SourceState,
  ): Promise<void> {
    let texture: THREE.Texture | undefined;
    try {
      const loaded: unknown = await fetchTexture(sourceState.url);
      if (!isTexture(loaded)) throw new TypeError('pixel asset loader must return a Three.js Texture');
      texture = loaded;
      if (disposed || records.get(entry.id) !== record) {
        disposeTexture(texture);
        return;
      }
      const { frames } = clipState.clip;
      const [width, height] = imageSize(texture);
      const expectedWidth = frames.width * frames.columns;
      const expectedHeight = frames.height * frames.rows;
      if (width !== expectedWidth || height !== expectedHeight) {
        throw new RangeError(`${clipState.clip.name} sprite sheet is ${String(width)}x${String(height)}; expected ${String(expectedWidth)}x${String(expectedHeight)}`);
      }

      texture.colorSpace = THREE.SRGBColorSpace;
      texture.magFilter = THREE.NearestFilter;
      texture.minFilter = THREE.NearestFilter;
      texture.generateMipmaps = false;
      texture.wrapS = THREE.ClampToEdgeWrapping;
      texture.wrapT = THREE.ClampToEdgeWrapping;
      texture.needsUpdate = true;
      const readySource: SourceState = {
        direction: sourceState.direction,
        url: sourceState.url,
        status: 'ready',
        texture,
      };
      clipState.sources.set(sourceState.direction, readySource);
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
      clipState.sources.set(sourceState.direction, {
        direction: sourceState.direction,
        url: sourceState.url,
        status: 'failed',
        texture: null,
      });
      const requestedDirection = clipState.clip.directions ? record.requestedDirection : 'default';
      if (record.requestedClip === clipState.clip.name
          && requestedDirection === sourceState.direction) showFallback(record);
      report(error, entry, clipState.clip, sourceState.direction);
    }
  }

  function mountTargets(targets: unknown): void {
    if (disposed || !enabled || !entries.length) return;
    for (const entry of entries) {
      if (records.has(entry.id)) continue;
      const target = lookupUnknown(targets, entry.id);
      if (!isBillboardTarget(target)
          || target.g === target.fallback || !contains(target.g, target.fallback)) continue;
      const record: BillboardRecord = {
        entry, target, clips: new Map(), requestedClip: entry.defaultClip,
        requestedDirection: 'south',
        activeClip: null, clipStartedAt: 0, lastTime: 0,
        activeDirection: null, frameSource: null, frame: -1,
        fallbackVisible: target.fallback.visible,
      };
      records.set(entry.id, record);
      for (const clip of Object.values(entry.clips)) {
        const clipState: ClipState = { clip, sources: new Map<SourceDirection, SourceState>() };
        record.clips.set(clip.name, clipState);
        const sheetWidth = clip.frames.width * clip.frames.columns;
        const sheetHeight = clip.frames.height * clip.frames.rows;
        const sources: Readonly<Record<string, string>> = clip.directions ?? { default: clip.url };
        for (const [direction, url] of Object.entries(sources)) {
          const sourceDirection: SourceDirection = isBillboardDirection(direction) ? direction : 'default';
          const unavailableSource: SourceState = {
            direction: sourceDirection, url, status: 'unavailable', texture: null,
          };
          clipState.sources.set(sourceDirection, unavailableSource);
          if (sheetWidth > maxTextureSize || sheetHeight > maxTextureSize) continue;
          const loadingSource: SourceState = {
            direction: sourceDirection, url, status: 'loading', texture: null,
          };
          clipState.sources.set(sourceDirection, loadingSource);
          const job = loadSource(entry, record, clipState, loadingSource);
          pending.add(job);
          void job.finally(() => pending.delete(job));
        }
      }
    }
  }

  function update(
    timeSeconds: number,
    reduceMotion: boolean,
    camera: unknown,
    clipStates: unknown = {},
  ): void {
    if (disposed || !(camera instanceof THREE.Camera)) return;
    camera.getWorldQuaternion(cameraWorld);
    for (const record of records.values()) {
      const desired = lookupUnknown(clipStates, record.entry.id);
      const name = typeof desired === 'string' ? desired : record.entry.defaultClip;
      const declaredClip = record.clips.get(name);
      const direction = declaredClip?.clip.directions
        ? selectBillboardDirection(record.target.g, camera) : 'default';
      const active = activateClip(record, name, direction, timeSeconds);
      if (!active) continue;
      record.target.g.getWorldQuaternion(parentWorld);
      const mesh = record.mesh;
      if (!mesh) continue;
      mesh.quaternion.copy(parentWorld.invert().multiply(cameraWorld));
      const { frames, loop, safeFrame } = active.clipState.clip;
      const elapsed = Math.max(0, record.lastTime - record.clipStartedAt);
      const tick = Math.floor(elapsed * frames.fps);
      const frame = reduceMotion || frames.fps === 0 ? safeFrame
        : loop ? tick % frames.count : Math.min(frames.count - 1, tick);
      applyFrame(record, active.clipState, active.sourceState, frame);
    }
  }

  function dispose(): void {
    if (disposed) return;
    disposed = true;
    const textures = new Set<THREE.Texture>();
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
