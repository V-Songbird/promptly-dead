// audio.ts — procedural, asset-free 16-bit-console-style music and effects.
//
// This module deliberately has no DOM dependency and creates no AudioContext at
// import time. Call startRoom() whenever the level changes, then call unlock()
// from a click/key handler. Unsupported browsers simply return false.

type Level = 1 | 2 | 3 | 4 | 5;
type NoiseToken = 'K' | 'H' | 'S' | 'W' | 'P';
type NonKickNoiseToken = Exclude<NoiseToken, 'K'>;
type StingerName = 'death' | 'win' | 'room';
type EventSfxName = 'take' | 'move' | 'attack' | 'open' | 'put' | 'blocked'
  | 'lost' | 'reported' | 'spotted'
  | 'verdictAccepted' | 'verdictRejected' | 'latch' | 'counterweight' | 'chandelier';
// The interface layer. Engine events cover what the room did; these cover what
// the player did and what the genie said back, which is most of a turn in a
// game whose commonest command moves nothing at all.
type UiSfxName = 'said' | 'fizzle' | 'antic' | 'lesson'
  | 'step' | 'stepGone' | 'select' | 'planStart' | 'sheet' | 'dismiss';

interface RoomTrack {
  readonly voice: OscillatorType | 'noise';
  readonly gain: number;
  readonly gate: number;
  readonly pattern: readonly (string | null)[];
  /** Seconds to full level. The default is a click-free 6ms; a pad wants a swell. */
  readonly attack?: number;
  /** Cents. When set, a second oscillator this far off plays the same note: a chorus. */
  readonly detune?: number;
}

interface RoomTheme {
  readonly id: string;
  readonly bpm: number;
  readonly stepsPerBeat: number;
  readonly steps: number;
  readonly tracks: readonly RoomTrack[];
}

interface ToneSpec {
  readonly note: string;
  readonly voice: OscillatorType;
  readonly duration?: number;
  readonly gain?: number;
  readonly slideTo?: string;
  readonly attack?: number;
  readonly detune?: number;
}

interface ToneCueEvent extends ToneSpec {
  readonly at: number;
  readonly duration: number;
  readonly gain: number;
}

interface NoiseCueEvent {
  readonly at: number;
  readonly noise: NoiseToken;
  readonly gain: number;
}

type CueEvent = ToneCueEvent | NoiseCueEvent;

interface Cue {
  readonly events: readonly CueEvent[];
}

interface AudioParamLike {
  value: number;
  setValueAtTime?(value: number, time: number): unknown;
  linearRampToValueAtTime?(value: number, time: number): unknown;
  exponentialRampToValueAtTime?(value: number, time: number): unknown;
  setTargetAtTime?(target: number, startTime: number, timeConstant: number): unknown;
  cancelScheduledValues?(cancelTime: number): unknown;
}

interface AudioNodeLike {
  connect(destination: AudioNodeLike): unknown;
  disconnect(): void;
}

interface GainNodeLike extends AudioNodeLike {
  readonly gain: AudioParamLike;
}

interface DynamicsCompressorNodeLike extends AudioNodeLike {
  readonly threshold: AudioParamLike;
  readonly knee: AudioParamLike;
  readonly ratio: AudioParamLike;
  readonly attack: AudioParamLike;
  readonly release: AudioParamLike;
}

interface AudioBufferLike {
  getChannelData(channel: number): Float32Array;
}

interface ScheduledSourceLike extends AudioNodeLike {
  onended: (() => void) | null;
  start(when?: number, offset?: number, duration?: number): void;
  stop(when?: number): void;
}

interface OscillatorNodeLike extends ScheduledSourceLike {
  readonly frequency: AudioParamLike;
  type: string;
}

interface AudioBufferSourceNodeLike extends ScheduledSourceLike {
  buffer: AudioBufferLike | null;
}

interface BiquadFilterNodeLike extends AudioNodeLike {
  type: string;
  readonly frequency: AudioParamLike;
}

interface AudioContextLike {
  readonly currentTime: number;
  readonly sampleRate: number;
  readonly destination: AudioNodeLike;
  readonly state: string | null | undefined;
  createGain(): GainNodeLike;
  createDynamicsCompressor?(): DynamicsCompressorNodeLike;
  createBuffer(channels: number, length: number, sampleRate: number): AudioBufferLike;
  createOscillator(): OscillatorNodeLike;
  createBufferSource(): AudioBufferSourceNodeLike;
  createBiquadFilter?(): BiquadFilterNodeLike;
  resume?(): PromiseLike<void> | void;
  close?(): PromiseLike<void> | void;
}

type ContextFactory = () => unknown;

const REST = '-';
const NOISE_TOKENS: ReadonlySet<string> = new Set<NoiseToken>(['K', 'H', 'S', 'W', 'P']);

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isContextFactory(value: unknown): value is ContextFactory {
  return typeof value === 'function';
}

function isAudioContextLike(value: unknown): value is AudioContextLike {
  if (!isRecord(value)) return false;
  return typeof value['currentTime'] === 'number'
    && typeof value['sampleRate'] === 'number'
    && isRecord(value['destination'])
    && typeof value['createGain'] === 'function'
    && typeof value['createBuffer'] === 'function'
    && typeof value['createOscillator'] === 'function'
    && typeof value['createBufferSource'] === 'function';
}

function pattern(source: string): readonly (string | null)[] {
  return source.trim().split(/\s+/).map((token) => token === REST ? null : token);
}

/** A track authored as sixteen-step sections, played in the order given. */
function song(...sections: readonly string[]): readonly (string | null)[] {
  return pattern(sections.join(' '));
}

const SILENT = '- - - - - - - - - - - - - - - -';

function deepFreeze<T extends object>(value: T): Readonly<T>;
function deepFreeze(value: unknown): unknown;
function deepFreeze(value: unknown): unknown {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const key of Object.keys(value)) {
    const child: unknown = Reflect.get(value, key);
    deepFreeze(child);
  }
  return Object.freeze(value);
}

// Tracker rows are authored as sixteen-step sections and joined with song().
// K/H/S are kick, hat and snare; W is filtered wind; P is a page-like tick.
//
// One section is sixteen steps; at two steps to the beat that is two bars of 4/4:
//
//   step  0  1  2  3  4  5  6  7 | 8  9 10 11 12 13 14 15
//   beat  1  &  2  &  3  &  4  & | 1  &  2  &  3  &  4  &
//
// The first pass looped a single section, three to fifteen seconds long, on
// plain oscillators, and the owner heard it: too repetitive, too thin, wrong
// mood. Every theme is now a small song with an A section and a B section that
// answers it, a bass under a lead, and a pad where the room has air. A pad
// swells in over `attack` seconds and a `detune`d second oscillator thickens a
// voice into a chorus, both per track. Nothing about the rooms matches: each
// owns its tempo, its pulse, its instruments and its percussion.
//
//   room            bpm  stepsPerBeat  steps  one loop  kit                 shape
//   1 cell block     84       2         64     22.9s    kick/snare/hats     A A B A'
//   2 vault          63       1         32     30.5s    wind + one thud     A B
//   3 stacks         78       4         64     12.3s    page ticks, no kit  A A' B A''
//   4 gallery        90       2         64     21.3s    kick + stamp        A A' B A''
//   5 garden         66       1         32     29.1s    weather + a boot    A B
//
// `stepsPerBeat` is the lever that does the most work: at 1 sixteen steps are
// sixteen slow beats and a gate above 1 becomes a drone; at 4 they are one bar
// of sixteenths and a whole four-section song turns over in twelve seconds.
export const ROOM_THEMES: Readonly<Record<Level, RoomTheme>> = deepFreeze({
  // Iron, close walls, and something patient in the middle of the room. C minor,
  // and the one straight backbeat in the campaign: snare on 2/6/10/14, kick
  // under it, hats between. The hook is asked twice, the B section climbs to
  // the subdominant and answers it, and the last A walks the bass up to a fill.
  // A sawtooth pad holds the chord root under all of it, swelling in.
  1: {
    id: 'cell-block', bpm: 84, stepsPerBeat: 2, steps: 64,
    tracks: [
      { voice: 'triangle', gain: 0.28, gate: 0.95,
        pattern: song(
          'C2 - - C2 - Eb2 G1 - C2 - - Bb1 Ab1 - G1 -',
          'C2 - - C2 - Eb2 G1 - C2 - - Bb1 Ab1 - G1 -',
          'F1 - - F1 - Ab1 C2 - G1 - - G1 - Bb1 - G1',
          'C2 - - C2 - Eb2 G1 - C2 - Eb2 - F2 - G2 -',
        ) },
      { voice: 'square', gain: 0.14, gate: 0.80, detune: 6,
        pattern: song(
          '- - G3 Bb3 C4 - Bb3 G3 - - C4 Eb4 D4 - C4 -',
          '- - G3 Bb3 C4 - D4 Eb4 - - D4 C4 Bb3 - G3 -',
          '- - F4 - Eb4 D4 C4 - - - Ab3 - Bb3 C4 D4 -',
          '- - G3 Bb3 C4 - Bb3 G3 - - Eb4 D4 C4 - G4 -',
        ) },
      { voice: 'sawtooth', gain: 0.05, gate: 7.5, attack: 0.22, detune: 9,
        pattern: song(
          'Eb3 - - - - - - - - - - - Ab2 - - -',
          'Eb3 - - - - - - - - - - - Bb2 - - -',
          'F3 - - - - - - - G3 - - - - - - -',
          'Eb3 - - - - - - - G3 - - - - - - -',
        ) },
      { voice: 'noise', gain: 0.17, gate: 1,
        pattern: song(
          'K - S - K K S - K - S - K - S S',
          'K - S - K K S - K - S - K - S S',
          'K - S - K - S K - K S - K - S S',
          'K - S - K K S - K S K S S S S S',
        ) },
      { voice: 'noise', gain: 0.07, gate: 1,
        pattern: song(
          '- H - H - H - H - H - H - H H H',
          '- H - H - H - H - H - H - H H H',
          'H - H - H - H - H - H - H H - H',
          '- H - H - H - H - H - H H H H H',
        ) },
    ],
  },
  // Three hundred years of dust over a hole in the floor. One beat per step at
  // 63bpm, and the sawtooth pedal is now held for the whole eight steps until
  // the next root arrives, swelling in over a third of a second with a second
  // oscillator six cents off: a drone with weight, not a bassline. The sine
  // phrase falls in A and climbs an octave in B. No snare anywhere — nothing in
  // this room keeps time but the wind, and the high sine is the drip the chasm
  // answers with.
  2: {
    id: 'helpful-dead-vault', bpm: 63, stepsPerBeat: 1, steps: 32,
    tracks: [
      { voice: 'sawtooth', gain: 0.15, gate: 8.2, attack: 0.35, detune: 6,
        pattern: song(
          'D1 - - - - - - - C1 - - - - - - -',
          'Bb1 - - - - - - - A1 - - - - - - -',
        ) },
      { voice: 'sine', gain: 0.12, gate: 0.90,
        pattern: song(
          '- - A2 - - F2 - - - - E2 - - D2 - -',
          '- - F3 - - E3 - - - - D3 - - A2 - -',
        ) },
      { voice: 'noise', gain: 0.09, gate: 1,
        pattern: song(
          'W - - - - - - W - - - - W - - -',
          '- W - - - - W - - - W - - - - W',
        ) },
      { voice: 'noise', gain: 0.10, gate: 1,
        pattern: song(
          '- - - - K - - - - - - - - - - K',
          '- - - - - - - K - - - - K - - -',
        ) },
      { voice: 'sine', gain: 0.055, gate: 0.12,
        pattern: song(
          '- - - - - - - - - - - Bb4 - - - -',
          '- - - - - F4 - - - - - - - - Bb4 -',
        ) },
    ],
  },
  // Five hundred scroll-ends being quiet at you, in order. Four steps to the
  // beat: the only room in the game that hurries, a four-bar song in twelve
  // seconds. There is no kick and no snare: a library has no drums, it has
  // paper, so the page ticks carry the whole pulse under a plucked square that
  // never stops filing. The hook is lifted a fourth for the B section, a
  // walking bass holds each bar, and a high sine answers from the far shelf.
  3: {
    id: 'the-stacks', bpm: 78, stepsPerBeat: 4, steps: 64,
    tracks: [
      { voice: 'triangle', gain: 0.24, gate: 6,
        pattern: song(
          'A1 - - - - - - - G1 - - - - - - -',
          'A1 - - - - - - - E1 - - - - - - -',
          'D2 - - - - - - - C2 - - - - - - -',
          'A1 - - - - - - - G1 - - - E1 - - -',
        ) },
      { voice: 'square', gain: 0.12, gate: 0.45, detune: 5,
        pattern: song(
          'A3 B3 C4 E4 A4 - E4 C4 B3 - C4 D4 E4 - C4 -',
          'A3 B3 C4 E4 A4 - E4 C4 B3 - G3 A3 B3 - A3 -',
          'D4 E4 F4 A4 D5 - A4 F4 E4 - F4 G4 A4 - F4 -',
          'A3 B3 C4 E4 A4 - E4 C4 D4 - C4 B3 A3 - E3 -',
        ) },
      { voice: 'sine', gain: 0.06, gate: 1.4,
        pattern: song(
          SILENT,
          '- - - - - - - - E5 - - - C5 - - -',
          '- - - - A5 - - - - - - - F5 - - -',
          '- - - - - - - - E5 - - - A4 - - -',
        ) },
      { voice: 'noise', gain: 0.07, gate: 1,
        pattern: song(
          'P - P P - P P - P - P P - P - P',
          'P - P P - P P - P - P P - P P -',
          'P P - P - P P - P P - P - P P -',
          'P - P P - P P - P - P P - P - P',
        ) },
      { voice: 'noise', gain: 0.04, gate: 1,
        pattern: song(
          '- H - - H - - H - H - - H - H -',
          '- H - - H - - H - H - - H - H -',
          '- - H - H - - H - - H - H - - H',
          '- H - - H - - H - H - - H - H -',
        ) },
    ],
  },
  // A bright hall where somebody checks the shape of things. F minor. The kick
  // walks a 3-3-3-3-2-2 grouping instead of a backbeat, so it processes rather
  // than marches, and the lead is a sine: smooth, even, and completely
  // uninterested in you. A triangle counter-line answers it a bar behind, the B
  // section moves the whole procession up to the subdominant, and the stamp
  // lands on the fours until the last section, where it is joined by a snare.
  4: {
    id: 'gallery-of-precedents', bpm: 90, stepsPerBeat: 2, steps: 64,
    tracks: [
      { voice: 'square', gain: 0.16, gate: 0.62,
        pattern: song(
          'F2 - - Ab2 - - C3 - - Db3 - - C3 - Ab2 -',
          'F2 - - Ab2 - - C3 - - Db3 - - C3 - Ab2 -',
          'Bb2 - - Db3 - - F3 - - Gb3 - - F3 - Db3 -',
          'F2 - - Ab2 - - C3 - - Db3 - - C3 - F2 -',
        ) },
      { voice: 'sine', gain: 0.14, gate: 1.15,
        pattern: song(
          '- - C5 - Eb5 - - F5 - - Eb5 - C5 - - -',
          '- - C5 - Eb5 - - F5 - - Ab5 - F5 - Eb5 -',
          '- - F5 - Ab5 - - Bb5 - - Ab5 - F5 - Eb5 -',
          '- - C5 - Eb5 - - F5 - - Eb5 - C5 - Ab4 -',
        ) },
      { voice: 'triangle', gain: 0.08, gate: 0.9,
        pattern: song(
          '- Ab3 - - C4 - - - Db4 - - - C4 - - -',
          '- Ab3 - - C4 - - - Db4 - - - C4 - - -',
          '- Db4 - - F4 - - - Gb4 - - - F4 - - -',
          '- Ab3 - - C4 - - - Db4 - - - Ab3 - - -',
        ) },
      { voice: 'noise', gain: 0.11, gate: 1,
        pattern: song(
          'K - - K - - K - - K - - K - K -',
          'K - - K - - K - - K - - K - K -',
          'K - - K - - K - - K - - K - K -',
          'K - - K - - K - - K - - K - K -',
        ) },
      { voice: 'noise', gain: 0.06, gate: 1,
        pattern: song(
          '- - P - - - P - - - P - - - P -',
          '- - P - - - P - - - P - - - P -',
          '- - P - - - P - - - P - - - P -',
          '- - P - - - P - - - P - S - P S',
        ) },
    ],
  },
  // The only room with sky in it, and the slowest thing in the game: one beat
  // per step at 66bpm, mostly weather. D mixolydian with a natural C, because
  // a walled garden in the afternoon is not a minor key. Open fifths drone
  // underneath and hold until the next, a sawtooth pad swells in under them, the
  // sine phrase arrives and says very little, and the B section lifts both to
  // the fourth. The one quiet snare is a boot on the wall walk. No kick at all:
  // nothing down here is in a hurry, including the men with the bows.
  5: {
    id: 'the-long-garden', bpm: 66, stepsPerBeat: 1, steps: 32,
    tracks: [
      { voice: 'triangle', gain: 0.25, gate: 4.2,
        pattern: song(
          'D2 - - - A1 - - - G1 - - - A1 - - -',
          'G1 - - - D2 - - - C2 - - - A1 - - -',
        ) },
      { voice: 'sine', gain: 0.12, gate: 1.05,
        pattern: song(
          '- - - F#4 - - E4 - - - D4 - - - A3 -',
          '- - - G4 - - F#4 - - - E4 - - - D4 -',
        ) },
      { voice: 'sawtooth', gain: 0.06, gate: 8.2, attack: 0.4, detune: 9,
        pattern: song(
          'A2 - - - - - - - G2 - - - - - - -',
          'D3 - - - - - - - C3 - - - - - - -',
        ) },
      { voice: 'noise', gain: 0.085, gate: 1,
        pattern: song(
          'W - - - - - W - - - - W - - - -',
          '- - W - - - - - W - - - - W - -',
        ) },
      { voice: 'noise', gain: 0.05, gate: 1,
        pattern: song(
          '- - - - - - - - S - - - - - - -',
          '- - - - S - - - - - - - - - - -',
        ) },
      { voice: 'noise', gain: 0.035, gate: 1,
        pattern: song(
          '- - H - - - - - - - H - - - - -',
          '- - - - - H - - - - - - - H - -',
        ) },
    ],
  },
});

export const STINGERS: Readonly<Record<StingerName, Cue>> = deepFreeze({
  death: {
    events: [
      { at: 0.00, noise: 'K', gain: 0.22 },
      { at: 0.00, note: 'E4', voice: 'square', duration: 0.16, gain: 0.28 },
      { at: 0.11, note: 'C4', voice: 'square', duration: 0.18, gain: 0.27 },
      { at: 0.23, note: 'G3', voice: 'sawtooth', duration: 0.22, gain: 0.24 },
      { at: 0.36, note: 'C#3', voice: 'triangle', duration: 0.45, gain: 0.27, slideTo: 'C2' },
      { at: 0.37, noise: 'S', gain: 0.16 },
    ],
  },
  win: {
    events: [
      { at: 0.00, note: 'C4', voice: 'square', duration: 0.18, gain: 0.22 },
      { at: 0.10, note: 'E4', voice: 'square', duration: 0.18, gain: 0.22 },
      { at: 0.20, note: 'G4', voice: 'square', duration: 0.20, gain: 0.23 },
      { at: 0.31, note: 'C5', voice: 'triangle', duration: 0.42, gain: 0.30 },
      { at: 0.43, note: 'E5', voice: 'square', duration: 0.38, gain: 0.17 },
    ],
  },
  room: {
    events: [
      { at: 0.00, note: 'G3', voice: 'triangle', duration: 0.16, gain: 0.19 },
      { at: 0.10, note: 'C4', voice: 'square', duration: 0.19, gain: 0.18 },
      { at: 0.22, note: 'G4', voice: 'square', duration: 0.30, gain: 0.15 },
      { at: 0.02, noise: 'P', gain: 0.08 },
    ],
  },
});

export const EVENT_SFX: Readonly<Record<EventSfxName, Cue>> = deepFreeze({
  take: {
    events: [
      { at: 0.00, note: 'C6', voice: 'square', duration: 0.055, gain: 0.16 },
      { at: 0.055, note: 'G6', voice: 'square', duration: 0.085, gain: 0.13 },
    ],
  },
  move: {
    events: [
      { at: 0.00, noise: 'H', gain: 0.055 },
      { at: 0.035, note: 'C3', voice: 'triangle', duration: 0.06, gain: 0.08 },
    ],
  },
  attack: {
    events: [
      { at: 0.00, noise: 'K', gain: 0.18 },
      { at: 0.00, note: 'E3', voice: 'sawtooth', duration: 0.10, gain: 0.20, slideTo: 'E2' },
      { at: 0.025, noise: 'S', gain: 0.16 },
    ],
  },
  open: {
    events: [
      { at: 0.00, note: 'C5', voice: 'square', duration: 0.08, gain: 0.13 },
      { at: 0.07, note: 'E5', voice: 'square', duration: 0.08, gain: 0.13 },
      { at: 0.14, note: 'G5', voice: 'triangle', duration: 0.14, gain: 0.17 },
    ],
  },
  put: {
    // Something heavy set down and settling. The oak shelf landing across the
    // chasm is the vault's most tactile beat and it used to make no sound.
    events: [
      { at: 0.00, noise: 'W', gain: 0.09 },
      { at: 0.03, note: 'G2', voice: 'triangle', duration: 0.16, gain: 0.19, slideTo: 'C2' },
    ],
  },
  blocked: {
    events: [
      { at: 0.00, note: 'C3', voice: 'square', duration: 0.07, gain: 0.14 },
      { at: 0.065, note: 'C#3', voice: 'square', duration: 0.10, gain: 0.12 },
    ],
  },
  reported: {
    // A slate read back, and a counterweight taking up the weight behind it.
    // The garden's one good outcome that is not the way out.
    events: [
      { at: 0.00, note: 'D5', voice: 'square', duration: 0.07, gain: 0.13 },
      { at: 0.065, note: 'A5', voice: 'square', duration: 0.09, gain: 0.12 },
      { at: 0.13, note: 'D3', voice: 'triangle', duration: 0.18, gain: 0.14, slideTo: 'A3' },
    ],
  },
  lost: {
    // A clay figure that does not come back. It sits under the death stinger on
    // purpose: the errand was spent, and the hero is still standing.
    events: [
      { at: 0.00, note: 'A3', voice: 'triangle', duration: 0.12, gain: 0.15, slideTo: 'D3' },
      { at: 0.12, note: 'D3', voice: 'triangle', duration: 0.20, gain: 0.13, slideTo: 'A2' },
      { at: 0.14, noise: 'W', gain: 0.08 },
    ],
  },
  spotted: {
    // Four bows coming off four shoulders. It resolves nowhere, because the
    // room is saying that the next thing done here is the last one.
    events: [
      { at: 0.00, noise: 'H', gain: 0.07 },
      { at: 0.02, note: 'F#4', voice: 'square', duration: 0.10, gain: 0.15 },
      { at: 0.12, note: 'C5', voice: 'square', duration: 0.22, gain: 0.14 },
    ],
  },
  verdictAccepted: {
    // A clipped PSG major-sixth fanfare: ceremonial, but short enough to leave
    // room for the campaign win stinger emitted immediately after it.
    events: [
      { at: 0.00, noise: 'P', gain: 0.07 },
      { at: 0.00, note: 'C5', voice: 'square', duration: 0.09, gain: 0.14 },
      { at: 0.075, note: 'E5', voice: 'square', duration: 0.10, gain: 0.15 },
      { at: 0.15, note: 'A5', voice: 'triangle', duration: 0.22, gain: 0.18 },
    ],
  },
  verdictRejected: {
    // Two close pulse-channel notes make the Frame sound bureaucratic rather
    // than dangerous: the safe rejection leaves every mechanism untouched.
    events: [
      { at: 0.00, note: 'F4', voice: 'square', duration: 0.085, gain: 0.15 },
      { at: 0.075, note: 'E4', voice: 'square', duration: 0.13, gain: 0.14 },
      { at: 0.08, noise: 'P', gain: 0.06 },
    ],
  },
  latch: {
    // Brass lever snap. This is paired with counterweight for the two outcomes
    // that physically pull the exit latch.
    events: [
      { at: 0.00, noise: 'P', gain: 0.13 },
      { at: 0.015, note: 'G5', voice: 'square', duration: 0.07, gain: 0.17, slideTo: 'D4' },
      { at: 0.08, note: 'C3', voice: 'triangle', duration: 0.10, gain: 0.12 },
    ],
  },
  counterweight: {
    // Chain rattle, falling mass, impact. The low triangle/saw sweep and LFSR
    // burst stay entirely procedural while evoking a 16-bit physics gag.
    events: [
      { at: 0.10, noise: 'P', gain: 0.08 },
      { at: 0.18, note: 'G2', voice: 'sawtooth', duration: 0.34, gain: 0.19, slideTo: 'C1' },
      { at: 0.42, note: 'C2', voice: 'triangle', duration: 0.24, gain: 0.24, slideTo: 'C1' },
      { at: 0.43, noise: 'S', gain: 0.22 },
    ],
  },
  chandelier: {
    // Cord release, falling gilt, then a noisy floor hit. One descending pulse
    // sweep keeps the fall legible even on tiny speakers.
    events: [
      { at: 0.00, noise: 'P', gain: 0.12 },
      { at: 0.06, note: 'C6', voice: 'square', duration: 0.42, gain: 0.18, slideTo: 'C3' },
      { at: 0.31, noise: 'W', gain: 0.13 },
      { at: 0.46, note: 'C2', voice: 'triangle', duration: 0.25, gain: 0.25, slideTo: 'C1' },
      { at: 0.47, noise: 'S', gain: 0.24 },
    ],
  },
});

// The interface layer, deliberately quieter and shorter than anything the room
// itself does: none of these is over 0.2s or over a third of a room cue's gain,
// because they fire on every keystroke-adjacent action and a loud one would
// wear out in a minute. Nothing here can be confused with a consequence.
export const UI_SFX: Readonly<Record<UiSfxName, Cue>> = deepFreeze({
  // The genie answered and the room did not move: a free look, a question, the
  // room described back. The commonest turn in the game, and it was silent.
  said: {
    events: [
      { at: 0.00, note: 'E5', voice: 'triangle', duration: 0.055, gain: 0.09 },
      { at: 0.05, note: 'B4', voice: 'triangle', duration: 0.085, gain: 0.07 },
    ],
  },
  // Nothing could be acted on. It falls rather than resolves, so a fizzle is
  // audibly not the same as an answer.
  fizzle: {
    events: [
      { at: 0.00, noise: 'P', gain: 0.05 },
      { at: 0.02, note: 'A3', voice: 'square', duration: 0.06, gain: 0.08, slideTo: 'F3' },
    ],
  },
  // A joke, humoured and inert. Three steps up and out.
  antic: {
    events: [
      { at: 0.00, note: 'G4', voice: 'square', duration: 0.045, gain: 0.08 },
      { at: 0.045, note: 'C5', voice: 'square', duration: 0.045, gain: 0.08 },
      { at: 0.09, note: 'E5', voice: 'square', duration: 0.07, gain: 0.06 },
    ],
  },
  // A flaw named while the hero is still alive. Low and brief: the tuition on a
  // turn the player survived, under the line that explains it.
  lesson: {
    events: [
      { at: 0.00, note: 'D3', voice: 'triangle', duration: 0.13, gain: 0.10 },
      { at: 0.085, note: 'A3', voice: 'triangle', duration: 0.15, gain: 0.075 },
    ],
  },
  step: {
    events: [
      { at: 0.00, noise: 'P', gain: 0.04 },
      { at: 0.00, note: 'C5', voice: 'square', duration: 0.04, gain: 0.07 },
    ],
  },
  stepGone: {
    events: [{ at: 0.00, note: 'C5', voice: 'square', duration: 0.05, gain: 0.07, slideTo: 'F4' }],
  },
  select: {
    events: [
      { at: 0.00, noise: 'P', gain: 0.05 },
      { at: 0.015, note: 'E6', voice: 'square', duration: 0.035, gain: 0.07 },
    ],
  },
  // The plan is about to run. The one interface cue with any weight to it,
  // because it is the only one that hands control to the room.
  planStart: {
    events: [
      { at: 0.00, note: 'C4', voice: 'triangle', duration: 0.07, gain: 0.12 },
      { at: 0.07, note: 'G4', voice: 'triangle', duration: 0.11, gain: 0.10 },
    ],
  },
  sheet: {
    events: [
      { at: 0.00, noise: 'P', gain: 0.06 },
      { at: 0.03, note: 'G4', voice: 'triangle', duration: 0.09, gain: 0.09 },
      { at: 0.10, note: 'C5', voice: 'triangle', duration: 0.13, gain: 0.075 },
    ],
  },
  dismiss: {
    events: [
      { at: 0.00, note: 'C5', voice: 'triangle', duration: 0.08, gain: 0.09, slideTo: 'G4' },
      { at: 0.06, noise: 'H', gain: 0.045 },
    ],
  },
});

export const MIX_LEVELS: Readonly<{ master: number; music: number; sfx: number }> = deepFreeze({
  master: 0.20, music: 0.30, sfx: 0.38,
});

// Keys are engine event types, exactly as engine.ts emits them. Nothing else
// belongs here: an alias for a type the engine never sends is a cue that can
// never play, and it makes the table look complete when it is not. The suite
// walks ENGINE_EVENT_TYPES against this table, so a new event type arrives
// silent for exactly as long as it takes to run the tests.
const EVENT_ALIASES: Readonly<Record<string, EventSfxName>> = deepFreeze({
  took: 'take', copied: 'take', reviewed: 'take',
  moved: 'move',
  killed: 'attack',
  opened: 'open', clipped: 'open',
  put: 'put',
  blocked: 'blocked',
  lost: 'lost', reported: 'reported', spotted: 'spotted',
});

// Engine Gallery events are `{ type: 'verdict', outcome }`; the mechanisms do
// not emit invented standalone event types. Route those real outcomes to one or
// more small cues, preserving the visible cause-and-effect sequence.
const VERDICT_EVENT_CUES: Readonly<Record<string, readonly EventSfxName[]>> = deepFreeze({
  accepted: ['verdictAccepted'],
  relevance: ['verdictRejected'],
  policy: ['verdictRejected'],
  disputed: ['verdictRejected'],
  contradiction: ['latch', 'counterweight'],
  overfit: ['latch', 'counterweight'],
  improvised: ['latch', 'counterweight'],
  leak: ['chandelier'],
});

/** Convert a tracker note such as C#4 or Bb3 to Hz. Invalid/rest notes return null. */
export function noteToFrequency(note: unknown): number | null {
  if (typeof note !== 'string') return null;
  const match = note.match(/^([A-Ga-g])([#b]?)(-?\d)$/);
  if (!match) return null;
  const semitones: Readonly<Record<string, number>> = {
    C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11,
  };
  const letter = match[1];
  const accidental = match[2];
  const octave = match[3];
  if (letter === undefined || accidental === undefined || octave === undefined) return null;
  const basePitch = semitones[letter.toUpperCase()];
  if (basePitch === undefined) return null;
  let pitch = basePitch;
  if (accidental === '#') pitch += 1;
  if (accidental === 'b') pitch -= 1;
  const midi = (Number(octave) + 1) * 12 + pitch;
  if (midi < 0 || midi > 127) return null;
  return 440 * (2 ** ((midi - 69) / 12));
}

function setAt(param: AudioParamLike | null | undefined, value: number, time: number): void {
  if (typeof param?.setValueAtTime === 'function') param.setValueAtTime(value, time);
  else if (param) param.value = value;
}

function rampLinear(param: AudioParamLike | null | undefined, value: number, time: number): void {
  if (typeof param?.linearRampToValueAtTime === 'function') param.linearRampToValueAtTime(value, time);
  else setAt(param, value, time);
}

function rampExponential(param: AudioParamLike | null | undefined, value: number, time: number): void {
  if (typeof param?.exponentialRampToValueAtTime === 'function') param.exponentialRampToValueAtTime(value, time);
  else setAt(param, value, time);
}

function stopQuietly(source: ScheduledSourceLike | null | undefined): void {
  if (!source) return;
  try { source.stop(); } catch { /* already stopped */ }
  try { source.disconnect(); } catch { /* already disconnected */ }
}

function defaultContextFactory(): ContextFactory | null {
  const legacyAudioContext: unknown = Reflect.get(globalThis, 'webkitAudioContext');
  const Ctor: unknown = typeof globalThis.AudioContext === 'function'
    ? globalThis.AudioContext
    : legacyAudioContext;
  if (typeof Ctor !== 'function') return null;
  return () => {
    let context: unknown;
    try { context = Reflect.construct(Ctor, [{ latencyHint: 'interactive' }]); }
    catch { context = Reflect.construct(Ctor, []); }
    return isAudioContextLike(context) ? context : null;
  };
}

function readOption(options: unknown, key: string): unknown {
  return isRecord(options) ? options[key] : undefined;
}

function isLevel(value: number): value is Level {
  return Number.isInteger(value) && value >= 1 && value <= 5;
}

function isStingerName(value: string): value is StingerName {
  return value === 'death' || value === 'win' || value === 'room';
}

function isUiSfxName(value: string): value is UiSfxName {
  return Object.hasOwn(UI_SFX, value);
}

function isNonKickNoiseToken(value: string): value is NonKickNoiseToken {
  return value === 'H' || value === 'S' || value === 'W' || value === 'P';
}

function settingsByKind<T>(kind: NonKickNoiseToken, settings: Readonly<Record<NonKickNoiseToken, T>>): T {
  return settings[kind];
}

export class AudioEngine {
  private readonly _factoryWasProvided: boolean;
  private readonly _contextFactory: unknown;
  private _context: AudioContextLike | null = null;
  private _master: GainNodeLike | null = null;
  private _musicBus: GainNodeLike | null = null;
  private _sfxBus: GainNodeLike | null = null;
  private _noiseBuffer: AudioBufferLike | null = null;
  private _unlocked = false;
  private _muted: boolean;
  private _level: Level | null = null;
  private _cursor = 0;
  private _nextStepAt = 0;
  private _timer: ReturnType<typeof globalThis.setInterval> | null = null;
  private readonly _musicSources = new Set<ScheduledSourceLike>();
  private readonly _sfxSources = new Set<ScheduledSourceLike>();
  private readonly _lookAhead = 0.20;

  constructor(options: unknown = {}) {
    this._factoryWasProvided = isRecord(options)
      && Object.prototype.hasOwnProperty.call(options, 'contextFactory');
    this._contextFactory = readOption(options, 'contextFactory');
    this._muted = Boolean(readOption(options, 'muted'));
  }

  get unlocked() { return this._unlocked; }
  get muted() { return this._muted; }
  get currentLevel() { return this._level; }

  /**
   * Create/resume Web Audio. Call this directly from a click, pointer or key
   * handler; startRoom() and cue methods never attempt to defeat autoplay rules.
   */
  async unlock(): Promise<boolean> {
    if (!this._context) {
      const factory = this._factoryWasProvided
          ? (isContextFactory(this._contextFactory) ? this._contextFactory : null)
        : defaultContextFactory();
      if (!factory) return false;
      try {
        const context: unknown = factory();
        if (!isAudioContextLike(context)) return false;
        this._context = context;
        this._buildGraph();
      } catch {
        await this._discardContext();
        return false;
      }
    }

    try {
      if (this._context.state === 'suspended' || this._context.state === 'interrupted') {
        await this._context.resume?.();
      }
    } catch {
      return false;
    }
    this._unlocked = this._context.state == null || this._context.state === 'running';
    if (!this._unlocked) return false;
    this._applyMute(true);
    // unlock() is safe to call from every user gesture. Once the scheduler is
    // running, a repeated call must not restart the song at row zero.
    if (this._level != null && !this._timer) this._restartTheme();
    return true;
  }

  /** Select a tracker theme. It begins only after unlock(). */
  startRoom(level: unknown, options: unknown = {}): boolean {
    const n = Number(level);
    if (!isLevel(n)) return false;
    const changed = this._level != null && this._level !== n;
    this._level = n;
    if (this._ready()) {
      this._restartTheme();
      const transitionOption = readOption(options, 'transition');
      const transition = typeof transitionOption === 'boolean' ? transitionOption : changed;
      if (transition) this.playStinger('room');
    }
    return true;
  }

  /** Play engine event hooks, including outcome-aware Gallery verdict cues. */
  playEvent(event: unknown): boolean {
    const raw = typeof event === 'string'
      ? event : isRecord(event) && typeof event['type'] === 'string' ? event['type'] : undefined;
    if (raw === 'died' || raw === 'death') return this.playStinger('death');
    if (raw === 'won' || raw === 'win') return this.playStinger('win');
    if (raw === 'verdict') {
      const outcome = isRecord(event) && typeof event['outcome'] === 'string'
        ? event['outcome'] : undefined;
      const names = outcome === undefined ? undefined : VERDICT_EVENT_CUES[outcome];
      if (!names) return false;
      let played = false;
      for (const name of names) played = this._playCue(EVENT_SFX[name]) || played;
      return played;
    }
    const alias = raw === undefined ? undefined : EVENT_ALIASES[raw];
    const cue = alias === undefined ? undefined : EVENT_SFX[alias];
    return cue ? this._playCue(cue) : false;
  }

  playStinger(name: unknown): boolean {
    const cue = typeof name === 'string' && isStingerName(name) ? STINGERS[name] : undefined;
    return cue ? this._playCue(cue) : false;
  }

  /**
   * Play an interface cue. Kept apart from playEvent on purpose: that table is
   * keyed by engine event type and may hold nothing else, or a name nobody
   * emits starts looking like coverage.
   */
  playUi(name: unknown): boolean {
    const cue = typeof name === 'string' && isUiSfxName(name) ? UI_SFX[name] : undefined;
    return cue ? this._playCue(cue) : false;
  }

  setMuted(value: unknown): boolean {
    this._muted = !!value;
    this._applyMute(false);
    return this._muted;
  }

  toggleMuted(): boolean { return this.setMuted(!this._muted); }

  /** Stop all schedulers/sources and release the AudioContext. Safe repeatedly. */
  async teardown(): Promise<void> {
    this._stopScheduler();
    this._stopSources(this._musicSources);
    this._stopSources(this._sfxSources);
    this._level = null;
    this._unlocked = false;
    await this._discardContext();
  }

  private _ready(): boolean {
    if (!this._context || !this._unlocked) return false;
    return this._context.state == null || this._context.state === 'running';
  }

  private _buildGraph(): void {
    const ctx = this._context;
    if (!ctx) return;
    this._master = ctx.createGain();
    this._musicBus = ctx.createGain();
    this._sfxBus = ctx.createGain();
    this._master.gain.value = this._muted ? 0 : MIX_LEVELS.master;
    this._musicBus.gain.value = MIX_LEVELS.music;
    this._sfxBus.gain.value = MIX_LEVELS.sfx;
    this._musicBus.connect(this._master);
    this._sfxBus.connect(this._master);

    if (typeof ctx.createDynamicsCompressor === 'function') {
      const compressor = ctx.createDynamicsCompressor();
      setAt(compressor.threshold, -18, ctx.currentTime);
      setAt(compressor.knee, 8, ctx.currentTime);
      setAt(compressor.ratio, 4, ctx.currentTime);
      setAt(compressor.attack, 0.004, ctx.currentTime);
      setAt(compressor.release, 0.16, ctx.currentTime);
      this._master.connect(compressor);
      compressor.connect(ctx.destination);
    } else {
      this._master.connect(ctx.destination);
    }
    this._noiseBuffer = this._makeNoiseBuffer();
  }

  private _makeNoiseBuffer(): AudioBufferLike | null {
    const ctx = this._context;
    if (!ctx) return null;
    const length = Math.max(1, Math.floor(ctx.sampleRate * 0.75));
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    // Deterministic 15-bit LFSR noise, close in spirit to console noise channels.
    let register = 0x5a17;
    for (let i = 0; i < data.length; i += 1) {
      const bit = ((register >> 0) ^ (register >> 1)) & 1;
      register = (register >> 1) | (bit << 14);
      data[i] = (register & 1) ? 0.72 : -0.72;
    }
    return buffer;
  }

  private _applyMute(immediate: boolean): void {
    const gain = this._master?.gain;
    const ctx = this._context;
    if (!gain || !ctx) return;
    const now = ctx.currentTime;
    gain.cancelScheduledValues?.(now);
    if (immediate || typeof gain.setTargetAtTime !== 'function') {
      setAt(gain, this._muted ? 0 : MIX_LEVELS.master, now);
    } else {
      gain.setTargetAtTime(this._muted ? 0 : MIX_LEVELS.master, now, 0.015);
    }
  }

  private _restartTheme(): void {
    const context = this._context;
    if (!context) return;
    this._stopSources(this._musicSources);
    this._cursor = 0;
    this._nextStepAt = context.currentTime + 0.045;
    this._scheduleWindow();
    if (!this._timer) this._timer = globalThis.setInterval(() => {
      this._scheduleWindow();
    }, 50);
  }

  private _scheduleWindow(): void {
    if (!this._ready() || this._level == null) return;
    const context = this._context;
    const musicBus = this._musicBus;
    if (!context || !musicBus) return;
    const theme = ROOM_THEMES[this._level];
    const stepDuration = 60 / theme.bpm / theme.stepsPerBeat;
    const now = context.currentTime;
    if (this._nextStepAt < now - stepDuration) {
      const skipped = Math.floor((now - this._nextStepAt) / stepDuration);
      this._cursor = (this._cursor + skipped) % theme.steps;
      this._nextStepAt += skipped * stepDuration;
    }
    while (this._nextStepAt < now + this._lookAhead) {
      for (const track of theme.tracks) {
        const token = track.pattern[this._cursor];
        if (token == null) continue;
        if (NOISE_TOKENS.has(token)) {
          this._scheduleNoise(token, this._nextStepAt, track.gain, musicBus, this._musicSources);
        } else if (track.voice !== 'noise') {
          this._scheduleTone({
            note: token, voice: track.voice,
            duration: stepDuration * track.gate, gain: track.gain,
            ...(track.attack === undefined ? {} : { attack: track.attack }),
            ...(track.detune === undefined ? {} : { detune: track.detune }),
          }, this._nextStepAt, musicBus, this._musicSources);
        }
      }
      this._cursor = (this._cursor + 1) % theme.steps;
      this._nextStepAt += stepDuration;
    }
  }

  private _playCue(cue: Cue): boolean {
    if (!this._ready() || this._muted) return false;
    const context = this._context;
    const sfxBus = this._sfxBus;
    if (!context || !sfxBus) return false;
    const base = context.currentTime + 0.008;
    for (const event of cue.events) {
      const time = base + event.at;
      if ('noise' in event) this._scheduleNoise(event.noise, time, event.gain, sfxBus, this._sfxSources);
      else this._scheduleTone(event, time, sfxBus, this._sfxSources);
    }
    return true;
  }

  private _scheduleTone(
    event: ToneSpec,
    time: number,
    bus: AudioNodeLike,
    sources: Set<ScheduledSourceLike>,
  ): void {
    const frequency = noteToFrequency(event.note);
    if (!frequency) return;
    const ctx = this._context;
    if (!ctx) return;
    const oscillator = ctx.createOscillator();
    const envelope = ctx.createGain();
    oscillator.type = ['sine', 'square', 'triangle', 'sawtooth'].includes(event.voice)
      ? event.voice : 'square';
    setAt(oscillator.frequency, frequency, time);
    const slide = noteToFrequency(event.slideTo);
    const duration = Math.max(0.025, event.duration ?? 0.10);
    if (slide) rampExponential(oscillator.frequency, slide, time + duration * 0.86);
    // A pad swells; everything else speaks at once. The swell never outlasts
    // half the note, or the release would land before the attack finished.
    const attack = Math.min(duration * 0.5, Math.max(0.003, event.attack ?? 0.006));
    // Two oscillators into one envelope sum to nearly twice the level.
    const chorus = Boolean(event.detune);
    const peak = Math.min(0.42, Math.max(0.001, event.gain ?? 0.12)) * (chorus ? 0.6 : 1);
    setAt(envelope.gain, 0.0001, time);
    rampLinear(envelope.gain, peak, time + attack);
    rampExponential(envelope.gain, 0.0001, time + duration);
    oscillator.connect(envelope);
    envelope.connect(bus);
    this._trackSource(oscillator, sources);
    oscillator.start(time);
    oscillator.stop(time + duration + 0.025);
    if (chorus) {
      const ratio = 2 ** ((event.detune ?? 0) / 1200);
      const twin = ctx.createOscillator();
      twin.type = oscillator.type;
      setAt(twin.frequency, frequency * ratio, time);
      if (slide) rampExponential(twin.frequency, slide * ratio, time + duration * 0.86);
      twin.connect(envelope);
      this._trackSource(twin, sources);
      twin.start(time);
      twin.stop(time + duration + 0.025);
    }
  }

  private _scheduleNoise(
    kind: string,
    time: number,
    requestedGain: number | null | undefined,
    bus: AudioNodeLike,
    sources: Set<ScheduledSourceLike>,
  ): void {
    if (kind === 'K') {
      this._scheduleTone({ note: 'A2', slideTo: 'D1', voice: 'sine', duration: 0.12,
        gain: Math.min(0.24, requestedGain ?? 0.12) }, time, bus, sources);
      return;
    }
    if (!isNonKickNoiseToken(kind)) return;
    const settingsTable: Readonly<Record<NonKickNoiseToken, {
      duration: number;
      frequency: number;
      type: BiquadFilterType;
    }>> = {
      H: { duration: 0.035, frequency: 7200, type: 'highpass' },
      S: { duration: 0.115, frequency: 2600, type: 'bandpass' },
      W: { duration: 0.40, frequency: 760, type: 'lowpass' },
      P: { duration: 0.065, frequency: 3900, type: 'bandpass' },
    };
    const settings = settingsByKind(kind, settingsTable);
    if (!this._noiseBuffer) return;
    const ctx = this._context;
    if (!ctx) return;
    const source = ctx.createBufferSource();
    const envelope = ctx.createGain();
    source.buffer = this._noiseBuffer;
    if (typeof ctx.createBiquadFilter === 'function') {
      const filter = ctx.createBiquadFilter();
      filter.type = settings.type;
      setAt(filter.frequency, settings.frequency, time);
      source.connect(filter);
      filter.connect(envelope);
    } else {
      source.connect(envelope);
    }
    const peak = Math.min(0.24, Math.max(0.001, requestedGain ?? 0.08));
    setAt(envelope.gain, 0.0001, time);
    rampLinear(envelope.gain, peak, time + 0.003);
    rampExponential(envelope.gain, 0.0001, time + settings.duration);
    envelope.connect(bus);
    this._trackSource(source, sources);
    source.start(time, 0, settings.duration + 0.015);
    source.stop(time + settings.duration + 0.025);
  }

  private _trackSource(source: ScheduledSourceLike, set: Set<ScheduledSourceLike>): void {
    set.add(source);
    source.onended = () => {
      set.delete(source);
      try { source.disconnect(); } catch { /* already disconnected */ }
    };
  }

  private _stopSources(set: Set<ScheduledSourceLike>): void {
    for (const source of set) stopQuietly(source);
    set.clear();
  }

  private _stopScheduler(): void {
    if (this._timer != null) globalThis.clearInterval(this._timer);
    this._timer = null;
  }

  private async _discardContext(): Promise<void> {
    const context = this._context;
    this._context = null;
    this._master = null;
    this._musicBus = null;
    this._sfxBus = null;
    this._noiseBuffer = null;
    if (context && context.state !== 'closed' && typeof context.close === 'function') {
      try { await context.close(); } catch { /* closing is best-effort */ }
    }
  }
}

export function createAudioEngine(options: unknown = {}) {
  return new AudioEngine(options);
}
