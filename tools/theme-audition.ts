// Dev-only harness. Plays every room theme, stinger, engine cue and interface
// cue on a button, so a piece of music can be judged without warping through
// the room that plays it. Everything here is the same AudioEngine the game runs.

import { AudioEngine, EVENT_SFX, ROOM_THEMES, STINGERS, UI_SFX } from '../src/audio.js';
import { ENGINE_EVENT_TYPES } from '../src/engine.js';

let engine = new AudioEngine();

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text = '',
  className = '',
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(label: string, onClick: () => void): HTMLButtonElement {
  const node = element('button', label);
  node.type = 'button';
  node.addEventListener('click', onClick);
  return node;
}

/** Tear the engine down and start a fresh one, so the next play begins clean. */
async function stop(): Promise<void> {
  await engine.teardown();
  engine = new AudioEngine();
}

/** Unlock inside the click, then play; unlock is a no-op once running. */
function afterUnlock(play: () => void): void {
  void engine.unlock().then(() => { play(); });
}

document.body.append(
  element('h1', 'Promptly Dead — theme audition'),
  element('p', 'Dev page. Every sound here is the code the game plays, through the same engine. Play a room to hear its whole song; stop returns the engine to silence.'),
);

const rooms = element('section');
for (const [level, theme] of Object.entries(ROOM_THEMES)) {
  const loopSeconds = theme.steps * 60 / theme.bpm / theme.stepsPerBeat;
  const voices = [...new Set(theme.tracks.map((track) => track.voice))].join(', ');
  const row = element('div', '', 'row');
  row.append(
    element('h2', `Room ${level} — ${theme.id}`),
    element('p', `${theme.bpm} bpm · ${theme.stepsPerBeat} steps per beat · ${theme.steps} steps · one loop ${loopSeconds.toFixed(1)} s · ${theme.tracks.length} tracks: ${voices}`),
    button('play', () => { engine.startRoom(Number(level)); afterUnlock(() => {}); }),
    button('stop', () => { void stop(); }),
  );
  rooms.append(row);
}
document.body.append(rooms);

function cueRow(title: string, names: readonly string[], play: (name: string) => void): HTMLElement {
  const row = element('div', '', 'row');
  row.append(element('h2', title));
  for (const name of names) row.append(button(name, () => { afterUnlock(() => { play(name); }); }));
  return row;
}

document.body.append(
  cueRow('Stingers', Object.keys(STINGERS), (name) => { engine.playStinger(name); }),
  cueRow('Room events', ENGINE_EVENT_TYPES, (type) => {
    engine.playEvent(type === 'verdict' ? { type, outcome: 'accepted' } : { type });
  }),
  cueRow('Interface', Object.keys(UI_SFX), (name) => { engine.playUi(name); }),
  element('p', `${Object.keys(EVENT_SFX).length} room cues are reached through the engine event types above.`),
);
