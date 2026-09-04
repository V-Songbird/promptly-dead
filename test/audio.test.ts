import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AudioEngine, EVENT_SFX, MIX_LEVELS, ROOM_THEMES, STINGERS, UI_SFX, noteToFrequency,
} from '../src/audio.js';
import { CAMPAIGN_LEVELS } from '../src/world.js';
import { ENGINE_EVENT_TYPES } from '../src/engine.js';
import { required } from './helpers.js';

const NOTE = /^[A-G](?:#|b)?-?\d$/;
const NOISE = new Set(['K', 'H', 'S', 'W', 'P']);

/** The octave digit of a tracker note, or null for a rest or a noise token. */
function octaveOf(token: string | null): number | null {
  if (token == null || !NOTE.test(token)) return null;
  return Number(token.slice(-1));
}

void test('tracker themes are deterministic, frozen, and complete for every room', () => {
  assert.deepEqual(Object.keys(ROOM_THEMES), CAMPAIGN_LEVELS.map(String));
  assert.ok(Object.isFrozen(ROOM_THEMES));
  for (const [level, theme] of Object.entries(ROOM_THEMES)) {
    // Songs, not loops: two to four sixteen-step sections.
    assert.ok([32, 48, 64].includes(theme.steps), `level ${level} steps ${theme.steps}`);
    assert.ok(theme.bpm >= 60 && theme.bpm <= 90, `level ${level} tempo`);
    assert.ok(theme.tracks.length >= 3, `level ${level} tracks`);
    assert.ok(Object.isFrozen(theme.tracks), `level ${level} frozen tracks`);
    let gainSum = 0;
    for (const track of theme.tracks) {
      assert.equal(track.pattern.length, theme.steps, `level ${level} pattern length`);
      assert.ok(Object.isFrozen(track.pattern), `level ${level} frozen pattern`);
      for (const token of track.pattern) {
        assert.ok(token == null || NOTE.test(token) || NOISE.has(token), `level ${level}: ${token}`);
      }
      gainSum += track.gain;
      if (track.attack !== undefined) assert.ok(track.attack >= 0 && track.attack <= 0.6, `level ${level} attack`);
      if (track.detune !== undefined) assert.ok(Math.abs(track.detune) <= 25, `level ${level} detune`);
    }
    // More tracks than before, and the compressor at the end of the bus is
    // not a mixing strategy: the room stays under the level the first pass sat at.
    assert.ok(gainSum <= 1.1, `level ${level} gain sum ${gainSum}`);
  }

  // No runtime randomness or regenerating getters hide behind the exported data.
  assert.equal(JSON.stringify(ROOM_THEMES), JSON.stringify(ROOM_THEMES));
});

// Owner verdict on the first pass: too repetitive, too thin, wrong mood. A theme
// is now an arrangement — something low, something singing over it, a kit or
// weather — and its second half must not be its first half played again.
void test('every theme has a bass, a lead, percussion, and a second section that differs', () => {
  for (const [level, theme] of Object.entries(ROOM_THEMES)) {
    const tonal = theme.tracks.filter((track) => track.voice !== 'noise');
    const lowest = (track: (typeof tonal)[number]): number =>
      Math.min(...track.pattern.map((t) => octaveOf(t) ?? 99));
    const highest = (track: (typeof tonal)[number]): number =>
      Math.max(...track.pattern.map((t) => octaveOf(t) ?? -1));
    assert.ok(tonal.some((track) => lowest(track) <= 2), `level ${level} has no bass`);
    assert.ok(tonal.some((track) => highest(track) >= 3), `level ${level} has no lead`);
    assert.ok(theme.tracks.some((track) => track.voice === 'noise'), `level ${level} has no kit or weather`);
    const half = theme.steps / 2;
    assert.ok(tonal.some((track) =>
      track.pattern.slice(0, half).join(' ') !== track.pattern.slice(half).join(' ')),
    `level ${level} repeats its first half`);
  }
});

// A detuned track is a chorus: two oscillators into one envelope. Counted from
// the theme's own data for the steps the first scheduling window covers, so the
// assertion moves with the arrangement instead of hard-coding a number.
void test('a detuned track schedules a second oscillator for every note', async () => {
  const { context, sources } = fakeAudioContext();
  const audio = new AudioEngine({ contextFactory: () => context });
  const theme = required(ROOM_THEMES[1], 'cell block theme');
  assert.ok(theme.tracks.some((track) => track.detune), 'the cell block has a detuned track to count');
  const stepDuration = 60 / theme.bpm / theme.stepsPerBeat;
  const LOOK_AHEAD = 0.20;
  const FIRST_STEP_AT = 0.045;
  let expected = 0;
  for (let step = 0; FIRST_STEP_AT + step * stepDuration < LOOK_AHEAD; step += 1) {
    for (const track of theme.tracks) {
      const cell = track.pattern[step];
      if (cell == null) continue;
      if (cell === 'K') expected += 1; // the kick is a sliding sine
      else if (NOISE.has(cell)) continue; // buffer sources, not oscillators
      else expected += track.detune ? 2 : 1;
    }
  }
  assert.equal(audio.startRoom(1), true);
  assert.equal(await audio.unlock(), true);
  const oscillators = sources.filter((source) => 'frequency' in source);
  assert.equal(oscillators.length, expected);
  await audio.teardown();
});

void test('note conversion follows equal temperament and rejects non-notes safely', () => {
  assert.equal(noteToFrequency('A4'), 440);
  assert.ok(Math.abs(required(noteToFrequency('C4'), 'C4 frequency') - 261.625565) < 0.00001);
  assert.ok(Math.abs(
    required(noteToFrequency('Bb3'), 'Bb3 frequency')
      - required(noteToFrequency('A#3'), 'A#3 frequency'),
  ) < 1e-10);
  assert.equal(noteToFrequency(null), null);
  assert.equal(noteToFrequency('H4'), null);
  assert.equal(noteToFrequency('C10'), null);
});

void test('all requested stingers and event hooks are authored as bounded deterministic cues', () => {
  assert.deepEqual(Object.keys(STINGERS).sort(), ['death', 'room', 'win']);
  assert.deepEqual(Object.keys(EVENT_SFX).sort(), [
    'attack', 'blocked', 'chandelier', 'counterweight', 'latch', 'lost', 'move', 'open', 'put',
    'reported', 'spotted', 'take', 'verdictAccepted', 'verdictRejected',
  ]);
  for (const table of [STINGERS, EVENT_SFX]) {
    assert.ok(Object.isFrozen(table));
    for (const cue of Object.values(table)) {
      assert.ok(cue.events.length > 0);
      assert.ok(Object.isFrozen(cue.events));
      for (const event of cue.events) {
        assert.ok(event.at >= 0 && event.at < 1);
        const duration = 'duration' in event ? event.duration : 0.4;
        assert.ok(duration > 0 && duration <= 0.75);
        assert.ok(event.gain > 0 && event.gain <= 0.30);
        assert.ok('note' in event ? noteToFrequency(event.note) : NOISE.has(event.noise));
      }
    }
  }
  assert.ok(MIX_LEVELS.master <= 0.20);
  assert.ok(MIX_LEVELS.music <= 0.30);
  assert.ok(MIX_LEVELS.sfx <= 0.40);
});

interface FakeParam {
  value: number;
  setValueAtTime(value: number): void;
  linearRampToValueAtTime(value: number): void;
  exponentialRampToValueAtTime(value: number): void;
  setTargetAtTime(value: number): void;
  cancelScheduledValues(): void;
}

interface FakeNode {
  connect(destination?: unknown): FakeNode;
  disconnect(): void;
}

interface FakeGain extends FakeNode {
  gain: FakeParam;
}

interface FakeSource extends FakeNode {
  started: boolean;
  stopped: boolean;
  onended: (() => void) | null;
  start(): void;
  stop(): void;
}

interface FakeContext {
  state: string;
  currentTime: number;
  sampleRate: number;
  destination: FakeNode;
  createGain(): FakeGain;
  createDynamicsCompressor(): FakeNode & {
    threshold: FakeParam;
    knee: FakeParam;
    ratio: FakeParam;
    attack: FakeParam;
    release: FakeParam;
  };
  createBuffer(channels: number, length: number): { getChannelData(): Float32Array };
  createOscillator(): FakeSource & { frequency: FakeParam; type: string };
  createBufferSource(): FakeSource & { buffer: { getChannelData(): Float32Array } | null };
  createBiquadFilter(): FakeNode & { type: string; frequency: FakeParam };
  resume(): Promise<void>;
  close(): Promise<void>;
}

function fakeAudioContext(): {
  context: FakeContext;
  gains: FakeGain[];
  sources: FakeSource[];
} {
  const makeParam = (initial = 0): FakeParam => ({
    value: initial,
    setValueAtTime(value: number) { this.value = value; },
    linearRampToValueAtTime(value: number) { this.value = value; },
    exponentialRampToValueAtTime(value: number) { this.value = value; },
    setTargetAtTime(value: number) { this.value = value; },
    cancelScheduledValues() {},
  });
  const makeNode = (): FakeNode => ({ connect() { return this; }, disconnect() {} });
  const gains: FakeGain[] = [];
  const sources: FakeSource[] = [];
  const context: FakeContext = {
    state: 'suspended', currentTime: 0, sampleRate: 8000, destination: makeNode(),
    createGain() {
      const node = { ...makeNode(), gain: makeParam(1) };
      gains.push(node);
      return node;
    },
    createDynamicsCompressor() {
      return { ...makeNode(), threshold: makeParam(), knee: makeParam(), ratio: makeParam(),
        attack: makeParam(), release: makeParam() };
    },
    createBuffer(_channels: number, length: number) {
      const data = new Float32Array(length);
      return { getChannelData: () => data };
    },
    createOscillator() {
      const onended: (() => void) | null = null;
      const node = { ...makeNode(), frequency: makeParam(), type: 'sine',
        started: false, stopped: false,
        start() { this.started = true; }, stop() { this.stopped = true; },
        onended };
      sources.push(node);
      return node;
    },
    createBufferSource() {
      const onended: (() => void) | null = null;
      const node = { ...makeNode(), buffer: null,
        started: false, stopped: false,
        start() { this.started = true; }, stop() { this.stopped = true; },
        onended };
      sources.push(node);
      return node;
    },
    createBiquadFilter() {
      return { ...makeNode(), type: 'lowpass', frequency: makeParam() };
    },
    resume() { this.state = 'running'; return Promise.resolve(); },
    close() { this.state = 'closed'; return Promise.resolve(); },
  };
  return { context, gains, sources };
}

void test('real Gallery verdict events route to accepted, rejected, and physical mechanism cues', async () => {
  const { context, sources } = fakeAudioContext();
  const audio = new AudioEngine({ contextFactory: () => context });
  assert.equal(audio.startRoom(4), true);
  assert.equal(await audio.unlock(), true);

  const scheduledBy = (event: unknown) => {
    const before = sources.length;
    const result = audio.playEvent(event);
    return { result, count: sources.length - before };
  };
  assert.deepEqual(scheduledBy({ type: 'verdict', outcome: 'accepted' }),
    { result: true, count: EVENT_SFX.verdictAccepted.events.length });
  for (const outcome of ['relevance', 'policy', 'disputed']) {
    assert.deepEqual(scheduledBy({ type: 'verdict', outcome }),
      { result: true, count: EVENT_SFX.verdictRejected.events.length }, outcome);
  }
  for (const outcome of ['contradiction', 'improvised']) {
    assert.deepEqual(scheduledBy({ type: 'verdict', outcome }), {
      result: true,
      count: EVENT_SFX.latch.events.length + EVENT_SFX.counterweight.events.length,
    }, outcome);
  }
  assert.deepEqual(scheduledBy({ type: 'verdict', outcome: 'leak' }),
    { result: true, count: EVENT_SFX.chandelier.events.length });
  assert.deepEqual(scheduledBy({ type: 'verdict', outcome: 'unknown' }),
    { result: false, count: 0 });
  assert.deepEqual(scheduledBy('verdict'), { result: false, count: 0 },
    'a string-only verdict cannot guess its outcome');

  await audio.teardown();
});

// Five rooms, five pieces of music. They were one arrangement transposed five
// ways — same pulse, same bass rhythm, same backbeat — and two of them shared a
// kick line byte for byte, so the campaign sounded like one song changing key
// at every door.
void test('no two rooms share a tempo, a pulse, or a percussion line', () => {
  const themes = CAMPAIGN_LEVELS.map((level) => required(ROOM_THEMES[level], `theme ${level}`));
  assert.equal(new Set(themes.map((theme) => theme.id)).size, themes.length, 'ids');
  assert.equal(new Set(themes.map((theme) => theme.bpm)).size, themes.length, 'tempos');
  assert.ok(new Set(themes.map((theme) => theme.stepsPerBeat)).size >= 3, 'pulses');

  const owners = new Map<string, string>();
  for (const theme of themes) {
    for (const track of theme.tracks) {
      const line = track.pattern.map((token) => token ?? '-').join(' ');
      const owner = owners.get(line);
      assert.equal(owner, undefined, `${theme.id} plays ${owner ?? ''}'s line: ${line}`);
      owners.set(line, theme.id);
    }
  }

  const voices = (theme: (typeof themes)[number]): string =>
    [...new Set(theme.tracks.map((track) => track.voice))].sort().join(',');
  for (const a of themes) {
    for (const b of themes) {
      if (a.id >= b.id) continue;
      const apart = [
        a.bpm !== b.bpm,
        a.stepsPerBeat !== b.stepsPerBeat,
        a.tracks.length !== b.tracks.length,
        voices(a) !== voices(b),
      ].filter(Boolean).length;
      assert.ok(apart >= 2,
        `${a.id} and ${b.id} differ in only ${apart} of tempo, pulse, track count and voices`);
    }
  }
});

// Every type the engine emits must actually schedule something. The list comes
// from the engine itself: it used to be copied by hand here, so the garden
// arrived with three silent event types and this test could not see them.
void test('every engine event type schedules a cue', async () => {
  const { context } = fakeAudioContext();
  const audio = new AudioEngine({ contextFactory: () => context });
  assert.equal(audio.startRoom(1), true);
  assert.equal(await audio.unlock(), true);
  for (const type of ENGINE_EVENT_TYPES) {
    // A verdict is the one event whose cue is chosen by its outcome, so it is
    // the one that needs more than its type to answer.
    const event = type === 'verdict' ? { type, outcome: 'accepted' } : { type };
    assert.equal(audio.playEvent(event), true, type);
  }
  await audio.teardown();
});

// The interface layer. These fire on nearly every click and keystroke-adjacent
// action, so they are held to tighter bounds than a room cue: short, quiet, and
// over before the thing that fired them has finished happening.
void test('interface cues are authored, bounded, and quieter than the room', () => {
  assert.deepEqual(Object.keys(UI_SFX).sort(), [
    'antic', 'dismiss', 'fizzle', 'lesson', 'planStart', 'said', 'select', 'sheet',
    'step', 'stepGone',
  ]);
  assert.ok(Object.isFrozen(UI_SFX));
  for (const [name, cue] of Object.entries(UI_SFX)) {
    assert.ok(cue.events.length > 0, name);
    assert.ok(Object.isFrozen(cue.events), name);
    for (const event of cue.events) {
      assert.ok(event.at >= 0 && event.at < 0.2, `${name} starts late`);
      assert.ok(event.gain > 0 && event.gain <= 0.12, `${name} is as loud as a room cue`);
      if ('note' in event) {
        assert.ok(noteToFrequency(event.note), `${name}: ${event.note}`);
        assert.ok(event.duration > 0 && event.duration <= 0.2, `${name} rings on`);
      } else {
        assert.ok(NOISE.has(event.noise), `${name}: ${event.noise}`);
      }
    }
  }
});

void test('every interface cue schedules, and an unknown name schedules nothing', async () => {
  const { context } = fakeAudioContext();
  const audio = new AudioEngine({ contextFactory: () => context });
  assert.equal(audio.startRoom(1), true);
  assert.equal(await audio.unlock(), true);
  for (const name of Object.keys(UI_SFX)) {
    assert.equal(audio.playUi(name), true, name);
  }
  assert.equal(audio.playUi('not-a-cue'), false);
  assert.equal(audio.playUi(null), false);
  await audio.teardown();
});

void test('audio is lazy: room selection does not create a context before explicit unlock', async () => {
  let factoryCalls = 0;
  const audio = new AudioEngine({
    contextFactory: () => {
      factoryCalls += 1;
      throw new Error('simulated unavailable audio device');
    },
  });
  assert.equal(audio.startRoom(2), true);
  assert.equal(audio.currentLevel, 2);
  assert.equal(factoryCalls, 0);
  assert.equal(audio.playEvent('took'), false);
  assert.equal(await audio.unlock(), false);
  assert.equal(factoryCalls, 1);
  assert.equal(audio.unlocked, false);
  await audio.teardown();
});

void test('a Web Audio-compatible context unlocks, schedules cues, mutes, and closes cleanly', async () => {
  const { context, gains, sources } = fakeAudioContext();

  const audio = new AudioEngine({ contextFactory: () => context });
  assert.equal(audio.startRoom(1), true);
  assert.equal(await audio.unlock(), true);
  assert.equal(audio.unlocked, true);
  assert.ok(sources.some((source) => source.started), 'theme scheduled after unlock');
  const scheduledAfterFirstUnlock = sources.length;
  assert.equal(await audio.unlock(), true);
  assert.equal(sources.length, scheduledAfterFirstUnlock, 'repeated unlock does not restart the theme');
  assert.equal(audio.playEvent({ type: 'took' }), true);
  assert.equal(audio.playStinger('room'), true);
  assert.equal(audio.setMuted(true), true);
  assert.equal(required(gains[0], 'master gain').gain.value, 0);
  assert.equal(audio.playStinger('win'), false, 'muted cues are not needlessly scheduled');
  assert.equal(audio.setMuted(false), false);
  assert.equal(required(gains[0], 'master gain').gain.value, MIX_LEVELS.master);
  await audio.teardown();
  assert.equal(context.state, 'closed');
  assert.ok(sources.every((source) => source.stopped));
});

void test('unsupported audio, mute, invalid cues, and repeated teardown fail gracefully', async () => {
  const audio = new AudioEngine({ contextFactory: null });
  assert.equal(audio.startRoom(99), false);
  assert.equal(audio.currentLevel, null);
  assert.equal(audio.startRoom(1), true);
  assert.equal(await audio.unlock(), false);
  assert.equal(audio.setMuted(true), true);
  assert.equal(audio.muted, true);
  assert.equal(audio.toggleMuted(), false);
  assert.equal(audio.playEvent('not-an-event'), false);
  assert.equal(audio.playStinger('not-a-stinger'), false);
  await audio.teardown();
  await audio.teardown();
  assert.equal(audio.currentLevel, null);
});
