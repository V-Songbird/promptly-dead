// audio.js — procedural, asset-free 16-bit-console-style music and effects.
//
// This module deliberately has no DOM dependency and creates no AudioContext at
// import time. Call startRoom() whenever the level changes, then call unlock()
// from a click/key handler. Unsupported browsers simply return false.

const REST = '-';
const NOISE_TOKENS = new Set(['K', 'H', 'S', 'W', 'P']);

function pattern(source) {
  return source.trim().split(/\s+/).map((token) => token === REST ? null : token);
}

function deepFreeze(value) {
  if (!value || typeof value !== 'object' || Object.isFrozen(value)) return value;
  for (const child of Object.values(value)) deepFreeze(child);
  return Object.freeze(value);
}

// Tracker rows are intentionally small and loopable. K/H/S are kick, hat and
// snare; W is filtered wind; P is a page-like noise tick.
//
// Each row is sixteen eighth notes, so one loop is two bars of 4/4:
//
//   step  0  1  2  3  4  5  6  7 | 8  9 10 11 12 13 14 15
//   beat  1  &  2  &  3  &  4  & | 1  &  2  &  3  &  4  &
//
// Every room keeps the key and voices it was authored with, and plays them on a
// backbeat: snare on steps 2/6/10/14, kick on the downbeats plus one pushed
// off-beat, and a fill on the last two steps so the loop turns over instead of
// restarting flat. Percussion is split into two lanes because a single lane can
// only sound one token per step, which forced hats to steal kick and snare
// slots. Bass now lands with the kick and the leads are short repeated hooks
// (statement in bar one, answer in bar two) rather than drifting figures. Gates
// are under 1 so notes stop before the next step and the pulse stays audible.
export const ROOM_THEMES = deepFreeze({
  1: {
    id: 'cell-block', bpm: 84, stepsPerBeat: 2, steps: 16,
    tracks: [
      { voice: 'triangle', gain: 0.30, gate: 0.95,
        pattern: pattern('C2 - - C2 - Eb2 G1 - C2 - - Bb1 Ab1 - G1 -') },
      { voice: 'square', gain: 0.17, gate: 0.80,
        pattern: pattern('- - G3 Bb3 C4 - Bb3 G3 - - C4 Eb4 D4 - C4 -') },
      { voice: 'noise', gain: 0.17, gate: 1,
        pattern: pattern('K - S - K K S - K - S - K - S S') },
      { voice: 'noise', gain: 0.075, gate: 1,
        pattern: pattern('- H - H - H - H - H - H - H H H') },
    ],
  },
  2: {
    id: 'helpful-dead-vault', bpm: 88, stepsPerBeat: 2, steps: 16,
    tracks: [
      { voice: 'sawtooth', gain: 0.20, gate: 0.90,
        pattern: pattern('D2 - - D2 F2 - A1 - D2 - - C2 Bb1 - A1 -') },
      { voice: 'square', gain: 0.15, gate: 0.75,
        pattern: pattern('- - A3 D4 F4 - E4 D4 - - A3 C4 D4 - F4 -') },
      { voice: 'noise', gain: 0.15, gate: 1,
        pattern: pattern('K - S - K - S K K - S - K K S -') },
      // The vault keeps its wind, now as one sweep across the turnaround.
      { voice: 'noise', gain: 0.07, gate: 1,
        pattern: pattern('H - H H - H - H H - H H - H - W') },
    ],
  },
  3: {
    id: 'the-stacks', bpm: 76, stepsPerBeat: 2, steps: 16,
    tracks: [
      { voice: 'triangle', gain: 0.27, gate: 1.05,
        pattern: pattern('A1 - - A1 C2 - E2 - G1 - - G1 B1 - E2 -') },
      { voice: 'square', gain: 0.13, gate: 0.70,
        pattern: pattern('- - E4 G4 A4 - G4 E4 - - D4 E4 G4 - D4 -') },
      { voice: 'noise', gain: 0.12, gate: 1,
        pattern: pattern('K - S - - K S - K - S - K - S S') },
      // Page ticks carry the shuffle here, so the library reads as a shaker.
      { voice: 'noise', gain: 0.075, gate: 1,
        pattern: pattern('P - P P - P - P P - P P - P P -') },
    ],
  },
  4: {
    id: 'gallery-of-precedents', bpm: 90, stepsPerBeat: 2, steps: 16,
    tracks: [
      { voice: 'square', gain: 0.19, gate: 0.90,
        pattern: pattern('F2 - - F2 Ab2 - C3 - Db3 - - C3 Bb2 - F2 -') },
      { voice: 'triangle', gain: 0.16, gate: 0.72,
        pattern: pattern('- - C4 Eb4 F4 - Eb4 C4 - - Ab4 G4 F4 - C4 -') },
      { voice: 'noise', gain: 0.13, gate: 1,
        pattern: pattern('K - S - K K S - K - S K K - S S') },
      { voice: 'noise', gain: 0.07, gate: 1,
        pattern: pattern('H - H H P H - H H - H H P H H -') },
    ],
  },
});

export const STINGERS = deepFreeze({
  death: {
    events: [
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

export const EVENT_SFX = deepFreeze({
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

export const MIX_LEVELS = deepFreeze({ master: 0.20, music: 0.30, sfx: 0.38 });

// Keys are engine event types, exactly as engine.js emits them. Nothing else
// belongs here: an alias for a type the engine never sends is a cue that can
// never play, and it makes the table look complete when it is not.
const EVENT_ALIASES = deepFreeze({
  took: 'take', copied: 'take', reviewed: 'take',
  moved: 'move',
  killed: 'attack',
  opened: 'open', clipped: 'open',
  put: 'put',
  blocked: 'blocked',
});

// Engine Gallery events are `{ type: 'verdict', outcome }`; the mechanisms do
// not emit invented standalone event types. Route those real outcomes to one or
// more small cues, preserving the visible cause-and-effect sequence.
const VERDICT_EVENT_CUES = deepFreeze({
  accepted: ['verdictAccepted'],
  relevance: ['verdictRejected'],
  policy: ['verdictRejected'],
  disputed: ['verdictRejected'],
  contradiction: ['latch', 'counterweight'],
  improvised: ['latch', 'counterweight'],
  leak: ['chandelier'],
});

/** Convert a tracker note such as C#4 or Bb3 to Hz. Invalid/rest notes return null. */
export function noteToFrequency(note) {
  if (typeof note !== 'string') return null;
  const match = note.match(/^([A-Ga-g])([#b]?)(-?\d)$/);
  if (!match) return null;
  const semitones = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  let pitch = semitones[match[1].toUpperCase()];
  if (match[2] === '#') pitch += 1;
  if (match[2] === 'b') pitch -= 1;
  const midi = (Number(match[3]) + 1) * 12 + pitch;
  if (midi < 0 || midi > 127) return null;
  return 440 * (2 ** ((midi - 69) / 12));
}

function setAt(param, value, time) {
  if (typeof param?.setValueAtTime === 'function') param.setValueAtTime(value, time);
  else if (param) param.value = value;
}

function rampLinear(param, value, time) {
  if (typeof param?.linearRampToValueAtTime === 'function') param.linearRampToValueAtTime(value, time);
  else setAt(param, value, time);
}

function rampExponential(param, value, time) {
  if (typeof param?.exponentialRampToValueAtTime === 'function') param.exponentialRampToValueAtTime(value, time);
  else setAt(param, value, time);
}

function stopQuietly(source) {
  try { source?.stop?.(); } catch { /* already stopped */ }
  try { source?.disconnect?.(); } catch { /* already disconnected */ }
}

function defaultContextFactory() {
  const Ctor = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  if (typeof Ctor !== 'function') return null;
  return () => {
    try { return new Ctor({ latencyHint: 'interactive' }); }
    catch { return new Ctor(); }
  };
}

export class AudioEngine {
  constructor(options = {}) {
    this._factoryWasProvided = Object.prototype.hasOwnProperty.call(options, 'contextFactory');
    this._contextFactory = options.contextFactory;
    this._context = null;
    this._master = null;
    this._musicBus = null;
    this._sfxBus = null;
    this._noiseBuffer = null;
    this._unlocked = false;
    this._muted = !!options.muted;
    this._level = null;
    this._cursor = 0;
    this._nextStepAt = 0;
    this._timer = null;
    this._musicSources = new Set();
    this._sfxSources = new Set();
    this._lookAhead = 0.20;
  }

  get unlocked() { return this._unlocked; }
  get muted() { return this._muted; }
  get currentLevel() { return this._level; }

  /**
   * Create/resume Web Audio. Call this directly from a click, pointer or key
   * handler; startRoom() and cue methods never attempt to defeat autoplay rules.
   */
  async unlock() {
    if (!this._context) {
      const factory = this._factoryWasProvided
        ? (typeof this._contextFactory === 'function' ? this._contextFactory : null)
        : defaultContextFactory();
      if (!factory) return false;
      try {
        this._context = factory();
        if (!this._context) return false;
        this._buildGraph();
      } catch {
        await this._discardContext();
        return false;
      }
    }

    try {
      if (this._context.state === 'suspended' || this._context.state === 'interrupted') {
        await this._context.resume();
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
  startRoom(level, options = {}) {
    const n = Number(level);
    if (!ROOM_THEMES[n]) return false;
    const changed = this._level != null && this._level !== n;
    this._level = n;
    if (this._ready()) {
      this._restartTheme();
      const transition = options.transition ?? changed;
      if (transition) this.playStinger('room');
    }
    return true;
  }

  /** Play engine event hooks, including outcome-aware Gallery verdict cues. */
  playEvent(event) {
    const raw = typeof event === 'string' ? event : event?.type;
    if (raw === 'died' || raw === 'death') return this.playStinger('death');
    if (raw === 'won' || raw === 'win') return this.playStinger('win');
    if (raw === 'verdict') {
      const names = typeof event === 'object' ? VERDICT_EVENT_CUES[event?.outcome] : null;
      if (!names) return false;
      let played = false;
      for (const name of names) played = this._playCue(EVENT_SFX[name]) || played;
      return played;
    }
    const cue = EVENT_SFX[EVENT_ALIASES[raw]];
    return cue ? this._playCue(cue) : false;
  }

  playStinger(name) {
    const cue = STINGERS[name];
    return cue ? this._playCue(cue) : false;
  }

  setMuted(value) {
    this._muted = !!value;
    this._applyMute(false);
    return this._muted;
  }

  toggleMuted() { return this.setMuted(!this._muted); }

  /** Stop all schedulers/sources and release the AudioContext. Safe repeatedly. */
  async teardown() {
    this._stopScheduler();
    this._stopSources(this._musicSources);
    this._stopSources(this._sfxSources);
    this._level = null;
    this._unlocked = false;
    await this._discardContext();
  }

  _ready() {
    if (!this._context || !this._unlocked) return false;
    return this._context.state == null || this._context.state === 'running';
  }

  _buildGraph() {
    const ctx = this._context;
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

  _makeNoiseBuffer() {
    const ctx = this._context;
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

  _applyMute(immediate) {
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

  _restartTheme() {
    this._stopSources(this._musicSources);
    this._cursor = 0;
    this._nextStepAt = this._context.currentTime + 0.045;
    this._scheduleWindow();
    if (!this._timer) this._timer = globalThis.setInterval(() => this._scheduleWindow(), 50);
  }

  _scheduleWindow() {
    if (!this._ready() || this._level == null) return;
    const theme = ROOM_THEMES[this._level];
    const stepDuration = 60 / theme.bpm / theme.stepsPerBeat;
    const now = this._context.currentTime;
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
          this._scheduleNoise(token, this._nextStepAt, track.gain, this._musicBus, this._musicSources);
        } else {
          this._scheduleTone({
            note: token, voice: track.voice,
            duration: stepDuration * track.gate, gain: track.gain,
          }, this._nextStepAt, this._musicBus, this._musicSources);
        }
      }
      this._cursor = (this._cursor + 1) % theme.steps;
      this._nextStepAt += stepDuration;
    }
  }

  _playCue(cue) {
    if (!this._ready() || this._muted) return false;
    const base = this._context.currentTime + 0.008;
    for (const event of cue.events) {
      const time = base + event.at;
      if (event.noise) this._scheduleNoise(event.noise, time, event.gain, this._sfxBus, this._sfxSources);
      else this._scheduleTone(event, time, this._sfxBus, this._sfxSources);
    }
    return true;
  }

  _scheduleTone(event, time, bus, sources) {
    const frequency = noteToFrequency(event.note);
    if (!frequency) return;
    const ctx = this._context;
    const oscillator = ctx.createOscillator();
    const envelope = ctx.createGain();
    oscillator.type = ['sine', 'square', 'triangle', 'sawtooth'].includes(event.voice)
      ? event.voice : 'square';
    setAt(oscillator.frequency, frequency, time);
    const slide = noteToFrequency(event.slideTo);
    const duration = Math.max(0.025, event.duration ?? 0.10);
    if (slide) rampExponential(oscillator.frequency, slide, time + duration * 0.86);
    const peak = Math.min(0.42, Math.max(0.001, event.gain ?? 0.12));
    setAt(envelope.gain, 0.0001, time);
    rampLinear(envelope.gain, peak, time + 0.006);
    rampExponential(envelope.gain, 0.0001, time + duration);
    oscillator.connect(envelope);
    envelope.connect(bus);
    this._trackSource(oscillator, sources);
    oscillator.start(time);
    oscillator.stop(time + duration + 0.025);
  }

  _scheduleNoise(kind, time, requestedGain, bus, sources) {
    if (kind === 'K') {
      this._scheduleTone({ note: 'A2', slideTo: 'D1', voice: 'sine', duration: 0.12,
        gain: Math.min(0.24, requestedGain ?? 0.12) }, time, bus, sources);
      return;
    }
    const settings = {
      H: { duration: 0.035, frequency: 7200, type: 'highpass' },
      S: { duration: 0.115, frequency: 2600, type: 'bandpass' },
      W: { duration: 0.40, frequency: 760, type: 'lowpass' },
      P: { duration: 0.065, frequency: 3900, type: 'bandpass' },
    }[kind];
    if (!settings || !this._noiseBuffer) return;
    const ctx = this._context;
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

  _trackSource(source, set) {
    set.add(source);
    source.onended = () => {
      set.delete(source);
      try { source.disconnect(); } catch { /* already disconnected */ }
    };
  }

  _stopSources(set) {
    for (const source of set) stopQuietly(source);
    set.clear();
  }

  _stopScheduler() {
    if (this._timer != null) globalThis.clearInterval(this._timer);
    this._timer = null;
  }

  async _discardContext() {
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

export function createAudioEngine(options) {
  return new AudioEngine(options);
}
