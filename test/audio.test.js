import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AudioEngine, EVENT_SFX, MIX_LEVELS, ROOM_THEMES, STINGERS, noteToFrequency,
} from '../src/audio.js';

const NOTE = /^[A-G](?:#|b)?-?\d$/;
const NOISE = new Set(['K', 'H', 'S', 'W', 'P']);

test('tracker themes are deterministic, frozen, and complete for all four rooms', () => {
  assert.deepEqual(Object.keys(ROOM_THEMES), ['1', '2', '3', '4']);
  assert.ok(Object.isFrozen(ROOM_THEMES));
  for (const [level, theme] of Object.entries(ROOM_THEMES)) {
    assert.equal(theme.steps, 16, `level ${level}`);
    assert.ok(theme.bpm >= 60 && theme.bpm <= 90, `level ${level} tempo`);
    assert.ok(theme.tracks.length >= 3, `level ${level} tracks`);
    assert.ok(Object.isFrozen(theme.tracks), `level ${level} frozen tracks`);
    for (const track of theme.tracks) {
      assert.equal(track.pattern.length, theme.steps, `level ${level} pattern length`);
      assert.ok(Object.isFrozen(track.pattern), `level ${level} frozen pattern`);
      for (const token of track.pattern) {
        assert.ok(token == null || NOTE.test(token) || NOISE.has(token), `level ${level}: ${token}`);
      }
    }
  }

  // No runtime randomness or regenerating getters hide behind the exported data.
  assert.equal(JSON.stringify(ROOM_THEMES), JSON.stringify(ROOM_THEMES));
});

test('note conversion follows equal temperament and rejects non-notes safely', () => {
  assert.equal(noteToFrequency('A4'), 440);
  assert.ok(Math.abs(noteToFrequency('C4') - 261.625565) < 0.00001);
  assert.ok(Math.abs(noteToFrequency('Bb3') - noteToFrequency('A#3')) < 1e-10);
  assert.equal(noteToFrequency(null), null);
  assert.equal(noteToFrequency('H4'), null);
  assert.equal(noteToFrequency('C10'), null);
});

test('all requested stingers and event hooks are authored as bounded deterministic cues', () => {
  assert.deepEqual(Object.keys(STINGERS).sort(), ['death', 'room', 'win']);
  assert.deepEqual(Object.keys(EVENT_SFX).sort(), [
    'attack', 'blocked', 'chandelier', 'counterweight', 'latch', 'move', 'open', 'put', 'take',
    'verdictAccepted', 'verdictRejected',
  ]);
  for (const table of [STINGERS, EVENT_SFX]) {
    assert.ok(Object.isFrozen(table));
    for (const cue of Object.values(table)) {
      assert.ok(cue.events.length > 0);
      assert.ok(Object.isFrozen(cue.events));
      for (const event of cue.events) {
        assert.ok(event.at >= 0 && event.at < 1);
        assert.ok((event.duration ?? 0.4) > 0 && (event.duration ?? 0.4) <= 0.75);
        assert.ok(event.gain > 0 && event.gain <= 0.30);
        assert.ok(event.note ? noteToFrequency(event.note) : NOISE.has(event.noise));
      }
    }
  }
  assert.ok(MIX_LEVELS.master <= 0.20);
  assert.ok(MIX_LEVELS.music <= 0.30);
  assert.ok(MIX_LEVELS.sfx <= 0.40);
});

function fakeAudioContext() {
  const makeParam = (initial = 0) => ({
    value: initial,
    setValueAtTime(value) { this.value = value; },
    linearRampToValueAtTime(value) { this.value = value; },
    exponentialRampToValueAtTime(value) { this.value = value; },
    setTargetAtTime(value) { this.value = value; },
    cancelScheduledValues() {},
  });
  const makeNode = () => ({ connect() { return this; }, disconnect() {} });
  const gains = [];
  const sources = [];
  const context = {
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
    createBuffer(channels, length) {
      const data = new Float32Array(length);
      return { getChannelData: () => data };
    },
    createOscillator() {
      const node = { ...makeNode(), frequency: makeParam(), type: 'sine',
        start() { this.started = true; }, stop() { this.stopped = true; }, onended: null };
      sources.push(node);
      return node;
    },
    createBufferSource() {
      const node = { ...makeNode(), buffer: null,
        start() { this.started = true; }, stop() { this.stopped = true; }, onended: null };
      sources.push(node);
      return node;
    },
    createBiquadFilter() {
      return { ...makeNode(), type: 'lowpass', frequency: makeParam() };
    },
    async resume() { this.state = 'running'; },
    async close() { this.state = 'closed'; },
  };
  return { context, gains, sources };
}

test('real Gallery verdict events route to accepted, rejected, and physical mechanism cues', async () => {
  const { context, sources } = fakeAudioContext();
  const audio = new AudioEngine({ contextFactory: () => context });
  assert.equal(audio.startRoom(4), true);
  assert.equal(await audio.unlock(), true);

  const scheduledBy = (event) => {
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

// Every type engine.js emits and hooks here must actually schedule something.
// Half this table used to name types the engine never sends, which made the
// four it does send — including laying the shelf across the chasm — look covered.
test('every hooked engine event type schedules a cue', async () => {
  const { context } = fakeAudioContext();
  const audio = new AudioEngine({ contextFactory: () => context });
  assert.equal(audio.startRoom(1), true);
  assert.equal(await audio.unlock(), true);
  for (const type of ['took', 'moved', 'killed', 'opened', 'put', 'copied', 'reviewed', 'clipped', 'blocked']) {
    assert.equal(audio.playEvent({ type }), true, type);
  }
  await audio.teardown();
});

test('audio is lazy: room selection does not create a context before explicit unlock', async () => {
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

test('a Web Audio-compatible context unlocks, schedules cues, mutes, and closes cleanly', async () => {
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
  assert.equal(gains[0].gain.value, 0);
  assert.equal(audio.playStinger('win'), false, 'muted cues are not needlessly scheduled');
  assert.equal(audio.setMuted(false), false);
  assert.equal(gains[0].gain.value, MIX_LEVELS.master);
  await audio.teardown();
  assert.equal(context.state, 'closed');
  assert.ok(sources.every((source) => source.stopped));
});

test('unsupported audio, mute, invalid cues, and repeated teardown fail gracefully', async () => {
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
