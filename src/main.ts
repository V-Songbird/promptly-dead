// main.ts — room-scoped plan/session orchestration and the retry loop.

import { CAMPAIGN_LEVELS, MAIN_LEVELS, newWorld, ROOM_GOALS } from './world.js';
import { interpret } from './interpret.js';
import { run } from './engine.js';
import { render as renderScene, sceneSettled, stageCaption } from './render.js';
import { LESSONS, lessonTemplate } from './rules.js';
import { AudioEngine } from './audio.js';
import {
  DEMO_PLAN,
  PLAN_MAX,
  REFERENCE_PLANS,
  SYSTEM_LINE,
  WING_LESSON_IDS,
  completionCandidates,
  completionContext,
  insertCompletion,
  nextStep,
  planEditInvalidationStart,
  planWordCount,
  reconstructRoomPlan,
  sanitizeSnapshot,
  victoryAfter,
  victoryCardAtBoot,
} from './plan.js';
import type {
  CampaignLevel,
  EngineEvent,
  Entity,
  Interpretation,
  RunResult,
  WorldState,
  WorldStatus,
} from './model.js';
import type {
  CompletionContext,
  PlanStep,
  SavedLedgerEntry,
  VictoryKind,
} from './plan.js';

type AwaitingKey = 'title' | 'death' | 'interstitial' | 'victory';
type PlanStatus = 'idle' | 'done' | 'fatal';
type LogClass = 'genie' | 'event' | 'lesson' | 'meta' | 'you' | 'divider';

interface SessionState {
  deaths: number;
  commands: number;
  lessons: Set<string>;
  ledger: SavedLedgerEntry[];
  worstAnnounced: boolean;
  anticAnnounced: boolean;
  attempt: number;
  completedPlans: Record<CampaignLevel, string[]>;
}

interface RunCommandOptions {
  fromPlan?: boolean;
  sourceRow?: HTMLLIElement | null;
  transient?: boolean;
}

interface CommandResult {
  status: WorldStatus;
  executedLevel: CampaignLevel;
  levelWon: boolean;
  meta: boolean;
  dictated?: boolean;
  fizzled?: boolean;
}

function elementById(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing required element #${id}`);
  return element;
}

const $ = elementById;

function buttonById(id: string): HTMLButtonElement {
  const element = $(id);
  if (!(element instanceof HTMLButtonElement)) {
    throw new TypeError(`#${id} must be a button`);
  }
  return element;
}

function rowInput(row: HTMLLIElement): HTMLInputElement {
  const input = row.querySelector<HTMLInputElement>('input');
  if (!input) throw new Error('Plan row is missing its input');
  return input;
}

function campaignLevel(value: number): CampaignLevel {
  switch (value) {
    case 1:
    case 2:
    case 3:
    case 4:
    case 5:
      return value;
    default:
      return 1;
  }
}

function roomGoal(level: number): string {
  return ROOM_GOALS[level] ?? '';
}
const STORAGE_KEY = 'promptly-dead.session.v2';
const AUDIO_KEY = 'promptly-dead.audio-muted';
const TIERS = { replay: 3, card: 6, template: 9, mercy: 12 };
const LESSON_COUNT = Object.keys(LESSONS).length;
const prefersReducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

function lessonFor(id: string | null | undefined) {
  if (!id) return null;
  for (const [lessonId, lesson] of Object.entries(LESSONS)) {
    if (lessonId === id) return lesson;
  }
  return null;
}

function readStoredSession(): unknown {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw == null ? null : JSON.parse(raw);
  } catch {
    return null;
  }
}

function readStoredMute(): boolean {
  try { return localStorage.getItem(AUDIO_KEY) === 'true'; }
  catch { return false; }
}

const restoredRaw = readStoredSession();
const restored = sanitizeSnapshot(restoredRaw, Object.keys(LESSONS));
const restoredLevel = restored.pendingLevel ?? restored.level;
const restoredPlan = restored.pendingLevel ? [] : restored.plan;
let world = newWorld(restoredLevel);
const session: SessionState = {
  deaths: restored.deaths,
  commands: restored.commands,
  lessons: new Set(restored.lessons),
  ledger: restored.ledger,
  worstAnnounced: restored.worstAnnounced,
  anticAnnounced: restored.anticAnnounced,
  attempt: restored.attempt,
  completedPlans: restored.completedPlans,
};

let awaitingKey: AwaitingKey | null = null;
let commandInFlight = false;
let planInFlight = false;
// The twiddle-your-thumbs button: any key or tap during a run skips the pauses
// between steps. The steps still run in order; only the waiting goes.
let hurry = false;
// Read through a call: a module `let` narrows to `false` after an early
// return, and stays narrowed across the awaits where it has to be re-read.
const hurried = (): boolean => hurry;
// The first death is free. While this is set, the run that is playing was
// written by the genie, not the player, and nothing it does is billed: no
// death, no ledger row, no lesson, no attempt. Cleared when the card is dismissed.
let demoRun = false;
// What the title card hands over to when it goes: a restored victory card, the
// opening demo on a true first visit, or nothing but focus.
let afterTitle: (() => void) | null = null;
let pendingLevel: CampaignLevel | null = null;
let campaignComplete = restored.victory;
// Which card is up: the campaign's, whose any-key goes up the stairs into the
// wing, or the wing's, whose any-key is a fresh run.
let victoryKind: VictoryKind | null = null;
let sheetOpen = false;
let storageReady = false;
// A reload restores the plan but not the transcript, so the first run rebuilds
// the room from green rows the log has never mentioned. Narrate that one, or the
// scene jumps to a solved room over a transcript that still reads like turn one.
let replayNeedsNarration = Boolean(restoredRaw);

const audio = new AudioEngine({ muted: readStoredMute() });
audio.startRoom(world.level);

const planList = $('plan-steps');
const completionList = $('completions');
const sceneActionList = $('scene-action-list');

function planRows(): HTMLLIElement[] {
  return [...planList.children].filter(
    (element): element is HTMLLIElement => element instanceof HTMLLIElement,
  );
}

function blurActiveElement(): void {
  const active = document.activeElement;
  if (active instanceof HTMLElement) active.blur();
}

function eventTargetElement(event: Event): Element | null {
  return event.target instanceof Element ? event.target : null;
}

function sceneExamineNoun(entity: Entity): string {
  return entity.path ?? entity.name;
}

function syncSceneActions(worldState: WorldState): void {
  sceneActionList.replaceChildren();
  for (const entity of Object.values(worldState.entities)) {
    const noun = sceneExamineNoun(entity);
    if (!noun) continue;
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = `examine ${noun}`;
    button.addEventListener('click', () => {
      examineSceneNoun(noun);
    });
    sceneActionList.appendChild(button);
  }
}

/** The command card carries every room's grammar; show only this room's. */
function syncHelpForms(level: number): void {
  const rows = document.querySelectorAll<HTMLLIElement>('#help li[data-rooms]');
  for (const li of rows) {
    li.hidden = !(li.dataset.rooms ?? '').split(' ').includes(String(level));
  }
  // Which room's forms these are, said out loud: the list changes under the
  // player at every door, and a bare 'how to speak' never admitted that.
  const room = CAMPAIGN_LEVELS.find((n) => n === level);
  $('help-room').textContent = room ? `— in the ${ROOM_NAMES[room].toLowerCase()}` : '';
}

/** The room's one-line goal, pinned above the plan so it never scrolls away. */
function syncGoal(level: number): void {
  $('plan-goal-text').textContent = roomGoal(level);
}

function render(worldState: WorldState): void {
  renderScene(worldState);
  syncSceneActions(worldState);
  syncHelpForms(worldState.level);
  syncGoal(worldState.level);
}

const MODAL_FOR_STATE = {
  title: 'title',
  death: 'deathcard',
  interstitial: 'interstitial',
  victory: 'victory',
};

function activeModal(): HTMLElement | null {
  if (sheetOpen) return $('lessons-sheet');
  return awaitingKey ? $(MODAL_FOR_STATE[awaitingKey]) : null;
}

function syncModalIsolation(focusId: string | null = null): void {
  const modal = activeModal();
  // The transcript is exempt on purpose: it holds no focusable control, so it
  // costs the focus trap nothing, and inert would stop the wheel and the
  // scrollbar. A death card the player cannot read back past is the bug.
  const targets = [
    ...document.querySelectorAll('#game > header, #help, #side > *:not(#transcript), #stage > *'),
  ];
  for (const target of targets) {
    if (modal && target !== modal) target.setAttribute('inert', '');
    else target.removeAttribute('inert');
  }
  // preventScroll: the lessons sheet is taller than the stage, and focusing its
  // close button scrolled the sheet to the bottom, so it opened on its last card.
  if (focusId) $(focusId).focus({ preventScroll: true });
}

function trapModalTab(event: KeyboardEvent, modal: HTMLElement | null): void {
  if (!modal) return;
  const focusable = [...modal.querySelectorAll<HTMLElement>(
    'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
  )].filter((element) => !element.hidden);
  if (!focusable.length) {
    event.preventDefault();
    return;
  }
  const first = focusable[0];
  const last = focusable.at(-1);
  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault();
    last?.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first?.focus();
  }
}

// Keyed by room number, not positional: an off-by-one on a positional array
// logs the string `undefined` at the player and looks like a working room.
const INTRO = 'I am the genie in the walls. Your hero does exactly what you type. Where your words leave a choice, I choose badly, on purpose.';
const INTRO_2 = "Down we go. The vault. One way out, and several ways to stop being a problem. The warden is dead and thrilled to help. Everything you need is drawn here. So is everything you should leave alone.";
const INTRO_3 = 'The library. Everything ever said, filed exactly once. The scrolls are far too old to carry and never leave the stacks. The door is across the room, and its ear only hears what is said to its face. Blank cards are free in the bottom drawer, and you do not have to read a thing to copy it. The catalog gives out exact names, the librarian is dead and lonely, and doors here open for words read aloud by something that can actually read.';
const INTRO_4 = 'The gallery. Every old success is framed on these walls, including the parts nobody meant to copy. One job to finish, seven old examples to copy from, and five lines to type. Read two examples, clip the job, clip the two, then hang the answer. The reading is not a formality: a clip will not take an example you have not read. Then name the fields your answer keeps, because the Frame hangs those and nothing else. A field you leave out never happens. A field you add does. Curator Vale checks the shape of your answer, never the choice. Start with @gallery/house-rule.xml, which prints all five lines. Both ways to kill yourself in here are labelled.';
const INTRO_5 = "The garden. Three gates, three different walks, and only one of them is a way out. The south gate stands behind you and its bar is worked from the far side. The west postern is out in the middle of the open lawn, under four archers, and the board that still recommends it is three springs old. That leaves the north gate, at the far end, past where the hedge stops — and since the re-hang its bar rides a counterweight. The rope beside it lifts that bar while something is pulling the rope, and drops it the moment nothing is. You have one pair of hands. Beside you stands a rack of three clay scouts: each goes once, does what your brief writes on its slate, cannot come back to ask you anything, and never once decides it has held on long enough. It walks the ground you walk, and the arrows out there do not care which of you is on it, so a brief that leaves out the way round leaves out the whole errand. Out past the end of the hedge the wall walk can see all of you. Whatever you do out there, you do it once.";
const INTROS: Readonly<Record<CampaignLevel, string>> = {
  1: INTRO, 2: INTRO_2, 3: INTRO_3, 4: INTRO_4, 5: INTRO_5,
};
const ROOM_NAMES: Readonly<Record<CampaignLevel, string>> = {
  1: 'CELL BLOCK', 2: 'VAULT', 3: 'STACKS', 4: 'GALLERY', 5: 'GARDEN',
};
const ROOM_DIVIDERS: Readonly<Record<CampaignLevel, string>> = {
  1: '— the cell block —', 2: '— the vault —', 3: '— the library —',
  4: '— the gallery —', 5: '— the garden —',
};
/** "the cell block", "the vault" … — the divider without its dashes. */
function roomPhrase(level: CampaignLevel): string {
  return ROOM_DIVIDERS[level].replace(/^— | —$/g, '');
}
/**
 * One line under a room's intro when an earlier room already taught a lesson
 * this room tests again. Six entries, one printed per room at most. The genie
 * remembers the death; it never says what would have won.
 */
const CALLBACKS: Readonly<Partial<Record<CampaignLevel, readonly (readonly [string, string])[]>>> = {
  2: [['name-your-referent', 'Three keys this time. You know how I count.']],
  3: [['look-before-you-wish', 'Nothing here breathes. The shelf is worse.']],
  4: [['point-dont-describe', 'The names are on the frames. Use them.']],
  5: [
    ['constrain-the-path', 'You have walked a wall before. This one is a hedge.'],
    ['order-the-steps', 'The half you cannot do comes first.'],
    ['name-your-referent', 'Three gates. Say which.'],
  ],
};
function roomCallback(level: CampaignLevel): string | null {
  return CALLBACKS[level]?.find(([lessonId]) => session.lessons.has(lessonId))?.[1] ?? null;
}
const LAST_LEVEL: CampaignLevel = CAMPAIGN_LEVELS.at(-1) ?? 5;
// The warp is a debug door, and it has to open onto every room there is. Built
// from the campaign so a new room cannot leave it one short again.
const WARP = new RegExp(`^/songbird(?:\\s+(?:level\\s*)?([${CAMPAIGN_LEVELS.join('')}]))?\\s*$`, 'i');

function emptyCompletedPlans(): Record<CampaignLevel, string[]> {
  return { 1: [], 2: [], 3: [], 4: [], 5: [] };
}

function archivedLevels(): CampaignLevel[] {
  return CAMPAIGN_LEVELS.filter((level) => session.completedPlans[level].length > 0);
}

/** The campaign is the three rooms; the wing does not gate it. */
function campaignReady(): boolean {
  return MAIN_LEVELS.every((level) => session.completedPlans[level].length > 0);
}

function serializePlan(): PlanStep[] {
  return planRows().map((li) => ({
    text: rowInput(li).value,
    status: li.dataset.status === 'done' || li.dataset.status === 'fatal'
      ? li.dataset.status
      : 'idle',
    level: li.dataset.level ? campaignLevel(Number(li.dataset.level)) : null,
    // The class, not the attribute: the attribute carries the badge's label.
    checkpoint: li.classList.contains('checkpoint'),
  }));
}

function saveState() {
  if (!storageReady) return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      level: world.level,
      planLevel: world.level,
      deaths: session.deaths,
      commands: session.commands,
      lessons: [...session.lessons],
      ledger: session.ledger,
      attempt: session.attempt,
      plan: serializePlan(),
      completedPlans: session.completedPlans,
      pendingLevel,
      victory: campaignComplete,
      worstAnnounced: session.worstAnnounced,
      anticAnnounced: session.anticAnnounced,
    }));
  } catch {
    // Storage may be unavailable or full. The in-memory run remains playable.
  }
}

/** Three counters, three chips. The number is the only part that is coloured,
 *  so the label beside it still reads the fact out to anyone who cannot see it. */
function stats(): void {
  const box = $('stats');
  const values: Array<[label: string, value: string | number]> = [
    ['deaths', session.deaths],
    ['commands', session.commands],
    ['lessons', `${session.lessons.size}/${LESSON_COUNT}`],
  ];
  box.replaceChildren(...values.map(([label, value]) => {
    const chip = document.createElement('span');
    const number = document.createElement('b');
    number.textContent = String(value);
    chip.append(`${label} `, number);
    return chip;
  }));
}

function setPlanStatus(text: string): void {
  $('plan-status').textContent = text;
}

/** Appends one entry to the #log list and scrolls the log box (never the page).
 *  cls ∈ 'genie' | 'event' | 'lesson' | 'meta' | 'you' | 'divider' */
function log(text: string, cls: LogClass = 'event'): void {
  const ol = $('log');
  // A player reading back through the run has scrolled up on purpose. Follow
  // the newest line only when they were already at the bottom.
  // Generous slack: a line settles a little short of the true bottom, and a
  // player who has genuinely scrolled back is further up than this.
  const following = ol.scrollHeight - ol.scrollTop - ol.clientHeight < 64;
  const li = document.createElement('li');
  li.className = cls;
  li.textContent = text;
  ol.appendChild(li);
  while (ol.children.length > 80) {
    const first = ol.firstChild;
    if (!first) break;
    ol.removeChild(first);
  }
  // A divider opens a new attempt, room or run: whatever the player was reading
  // back, the live edge is where the next answer lands.
  if (following || cls === 'divider') ol.scrollTop = ol.scrollHeight; // the box, never the page
}

const beat = (ms: number): Promise<void> => new Promise((resolve) => {
  setTimeout(resolve, prefersReducedMotion.matches || hurry ? 0 : ms);
});

/**
 * Hold a plan between steps until its consequence has finished playing. A step
 * can take a moment to land — the hero walks the room, the gnoll topples and
 * sinks — and firing the next one on a fixed short timer made a whole plan
 * appear to happen at once. The cap keeps a stuck tween from stalling the run.
 */
/** Is the canvas actually in front of the player right now? */
function sceneOnScreen(): boolean {
  const box = $('scene').getBoundingClientRect();
  return box.bottom > 0 && box.top < innerHeight;
}

function pageIsVisible(): boolean {
  return !document.hidden;
}

async function settleScene(capMs = 2000): Promise<void> {
  // A hidden tab paints nothing, so there is no animation to wait for and every
  // step would otherwise burn the whole cap watching a frozen scene. The same
  // is true of a scrolled-off canvas, which is the ordinary case on a phone:
  // one column, canvas above the panel, and the plan holding the viewport.
  if (prefersReducedMotion.matches || hurry || document.hidden || !sceneOnScreen()) return;
  const deadline = performance.now() + capMs;
  await beat(90);
  // Poll on a timer, never on requestAnimationFrame: a backgrounded tab stops
  // painting, and an rAF wait there would never resolve to re-check the cap.
  while (!sceneSettled() && !hurried() && pageIsVisible() && performance.now() < deadline) {
    await new Promise((resolve) => { setTimeout(resolve, 40); });
  }
  await beat(110);
}

function focusRow(li: Element | null | undefined): void {
  if (li instanceof HTMLLIElement) rowInput(li).focus();
}

function firstRunnableRow(): HTMLLIElement | undefined {
  return planRows().find((li) => li.dataset.status !== 'done' && rowInput(li).value.trim());
}

function updateActionControls(): void {
  const busy = commandInFlight || planInFlight || awaitingKey != null;
  const controls = planList.querySelectorAll<HTMLInputElement | HTMLButtonElement>('input, button');
  for (const control of controls) control.disabled = busy;
  buttonById('plan-add').disabled = busy || planList.children.length >= PLAN_MAX;
  buttonById('plan-fresh').disabled = busy;
  buttonById('plan-run').disabled = busy
    || ![...planList.querySelectorAll<HTMLInputElement>('input')].some((input) => input.value.trim());
}

const ROW_STATE_WORD: Partial<Record<PlanStatus, string>> = {
  done: 'this step ran',
  fatal: 'this step failed',
};
const CHECKPOINT_LABELS: Readonly<Record<CampaignLevel, string>> = {
  1: 'cell block clear', 2: 'vault clear', 3: 'stacks clear', 4: 'gallery clear', 5: 'daylight',
};

function setRowStatus(
  li: HTMLLIElement,
  status: PlanStatus = 'idle',
  level: CampaignLevel | null = null,
  checkpoint = false,
): void {
  li.classList.remove('active', 'done', 'fatal', 'checkpoint');
  li.dataset.status = status;
  // Double-coding, per DESIGN.md:137: the border colour is never the only
  // carrier of a row's state.
  const stateWord = li.querySelector<HTMLElement>('.mark .sr');
  if (stateWord) stateWord.textContent = ROW_STATE_WORD[status] ?? '';
  const field = rowInput(li);
  if (status === 'fatal') field.setAttribute('aria-invalid', 'true');
  else field.removeAttribute('aria-invalid');
  if (level == null || status === 'idle') delete li.dataset.level;
  else li.dataset.level = String(level);
  if (checkpoint && status === 'done' && level != null) {
    li.classList.add('checkpoint');
    li.setAttribute('data-checkpoint', CHECKPOINT_LABELS[level]);
  } else {
    li.removeAttribute('data-checkpoint');
  }
  if (status === 'done') li.classList.add('done');
  else if (status === 'fatal') li.classList.add('fatal');
}

// ── death card and retry ───────────────────────────────────────────────────

function showDeathCard(
  cmd: string,
  it: Interpretation,
  events: readonly EngineEvent[] = [],
): void {
  const lines = $('dc-lines');
  lines.replaceChildren();
  const p = (cls: string): HTMLParagraphElement => {
    const el = document.createElement('p');
    el.className = cls;
    lines.appendChild(el);
    return el;
  };
  p('said').textContent = demoRun
    ? `Your first plan, written by me: “${cmd}”. The next one is yours.`
    : `You said: “${cmd}”`;
  p('heard').textContent = `I heard: ${it.reading}`;
  // What actually happened in the room. Without it the card explains a death
  // the player never saw, because the card covers the scene that showed it.
  for (const event of events) {
    if (event.text) p('happened').textContent = event.text;
  }
  if (it.lessonId) {
    const el = p('lesson-line');
    const b = document.createElement('b');
    const lesson = lessonFor(it.lessonId);
    if (lesson) {
      b.textContent = lesson.title;
      el.append('The lesson: ', b, ` ${lesson.tip}`);
    }
  }
  renderHints(cmd, it);
  $('deathcard').hidden = false;
}

function renderHints(cmd: string, it: Interpretation): void {
  const box = $('dc-hints');
  box.replaceChildren();
  const hint = (): HTMLParagraphElement => {
    const el = document.createElement('p');
    el.className = 'hint';
    box.appendChild(el);
    return el;
  };
  const lesson = lessonFor(it.lessonId);

  if (session.deaths >= TIERS.replay) {
    const el = hint();
    el.append("Let's read that back together. The wiggle room is underlined: ");
    if (it.flawSpan) {
      const [start, end] = it.flawSpan;
      const underline = document.createElement('u');
      underline.textContent = cmd.slice(start, end);
      el.append(cmd.slice(0, start), underline, cmd.slice(end));
    } else {
      const underline = document.createElement('u');
      underline.textContent = cmd;
      el.append(underline);
    }
  }
  if (session.deaths >= TIERS.card && lesson) {
    const el = hint();
    const tag = document.createElement('span');
    tag.className = 'tag';
    tag.textContent = lesson.card;
    el.append(tag, ` — ${lesson.cardLine}`);
  }
  if (session.deaths >= TIERS.template && lesson && it.lessonId) {
    const template = lessonTemplate(it.lessonId, world.level) ?? '';
    hint().textContent = `Try a step shaped like this: '${template}'. You supply the nouns. I supply the obedience.`;
  }
  if (session.deaths >= TIERS.mercy) {
    hint().textContent = "You have paid enough tuition. Put 'genie, just tell me' in the step that failed and run it. I will replace that step with a safe next action.";
  }
}

function onDeath(
  cmd: string,
  it: Interpretation,
  events: readonly EngineEvent[] = [],
): void {
  if (!demoRun) {
    session.deaths += 1;
    session.ledger.push({ n: session.deaths, cmd, lessonId: it.lessonId ?? null, level: campaignLevel(world.level) });
    if (it.lessonId) session.lessons.add(it.lessonId);
  }
  stats();
  showDeathCard(cmd, it, events);
  awaitingKey = 'death';
  blurActiveElement();
  setPlanStatus(demoRun
    ? 'That was my line. Dismiss the card, rewrite it, then run the plan.'
    : 'That step failed and is marked. Dismiss the card, revise that step, and resume.');
  updateActionControls();
  saveState();
  syncModalIsolation('retry-button');
}

function attemptBark(attempt: number, level: number): string | null {
  if (attempt === 3) {
    if (level === 1) return 'We are becoming quite well acquainted with this corner of the carpet.';
    if (level === 2) return 'The chasm remains deep. It has had all afternoon to practice.';
    if (level === 3) return 'Wick is beginning to file your visits under regular correspondence.';
    if (level === 4) return 'The Frame does not wear out from being looked at, thankfully.';
    if (level === 5) return 'The archers are beginning to recognize the shape of your stride.';
  }
  if (attempt === 6) {
    if (level === 1) return 'Take your time. The gnoll has been here since the Second Age; he is in no rush.';
    if (level === 2) return 'The warden has three centuries of patience and very little else to do.';
    if (level === 3) return 'Five hundred scrolls. Still in alphabetical order. Still waiting.';
    if (level === 4) return 'Curator Vale adjusts her spectacles. Precision takes as many tries as it takes.';
    if (level === 5) return 'A kitchen garden is an exacting master. The hedge continues to grow.';
  }
  if (attempt === 10) {
    return 'Ten attempts. The stones know your footsteps. Let us see if you know the stones.';
  }
  if (attempt === 15) return 'Fifteen. I have started a ledger. It is not a short ledger.';
  if (attempt === 20) return 'Twenty. Somewhere a bard is writing this down, and it does not scan.';
  if (attempt === 25) return 'Twenty-five. I will stop counting now. You will not.';
  return null;
}

function resetAfterDeath(): void {
  world = newWorld(world.level);
  render(world);
  $('deathcard').hidden = true;
  audio.playUi('dismiss');
  awaitingKey = null;
  syncModalIsolation();
  const wasDemo = demoRun;
  demoRun = false;
  if (wasDemo) {
    log(`— attempt ${session.attempt} · room ${world.level} —`, 'divider');
    setPlanStatus('That was my line. Rewrite it, then run the plan.');
  } else {
    session.attempt += 1;
    log(`— attempt ${session.attempt} · room ${world.level} —`, 'divider');
    const bark = attemptBark(session.attempt, world.level);
    if (bark) log(bark, 'genie');
    setPlanStatus('Steps that already ran will reconstruct silently. The run resumes at the failed step.');
  }
  // Re-enable the plan before reaching for the fatal row: focus() on a still
  // disabled input is silently dropped, and the retry loop is the whole point.
  updateActionControls();
  // Caret to the end, never a selection, and the dismissing keystroke is eaten
  // rather than typed: the card just said which qualifier is missing, and the
  // fix is usually a word in the middle of what they wrote. Replacing the row
  // with the key that closed the card used to wipe the whole command.
  const row = planRows().find((li) => li.dataset.status === 'fatal');
  focusRow(row);
  if (row) {
    const input = rowInput(row);
    input.setSelectionRange(input.value.length, input.value.length);
  }
  saveState();
}

// ── room transitions and victory ───────────────────────────────────────────

function showInterstitial(
  title: string,
  said: string,
  body: string,
  heard: string,
  nextLevel: CampaignLevel,
): void {
  $('i-title').textContent = title;
  $('i-said').textContent = said;
  $('i-body').textContent = body;
  $('i-heard').textContent = heard;
  awaitingKey = 'interstitial';
  pendingLevel = nextLevel;
  blurActiveElement();
  $('interstitial').hidden = false;
  updateActionControls();
  saveState();
  syncModalIsolation('deeper-button');
}

function onRoomOneWin() {
  showInterstitial(
    'Pip is free.',
    '(The floor under you has opinions.)',
    "It opens. You fall past Pip's thanks, into the vault below.",
    'The fall keeps your pockets honest.',
    2,
  );
}

function onVaultWin() {
  showInterstitial(
    'The hatch opens.',
    '(The ladder has been waiting longer than you have.)',
    'Down again, past rungs worn smooth, into a room that smells of dust and patience. Shelves. Endless shelves.',
    'The library keeps what the vault only guarded.',
    3,
  );
}

function onLibraryWin() {
  showInterstitial(
    'Up the stairs.',
    '(The wing. This feels suspiciously like extra credit.)',
    'Past the last shelf: brass frames, little status ribbons, and a curator measuring the air with a ruler.',
    'The gallery keeps examples. It keeps their mistakes too.',
    4,
  );
}

function onGalleryWin() {
  showInterstitial(
    'The Frame swings open.',
    '(Behind you, a ruler is put away with great ceremony.)',
    'Through the double doors, up a short flight, and the air changes: cut grass, warm stone, and far too much sky.',
    'The last room is the one with weather in it. Do not let that soften you.',
    5,
  );
}

function enterLevel(level: CampaignLevel): void {
  $('interstitial').hidden = true;
  awaitingKey = null;
  syncModalIsolation();
  pendingLevel = null;
  world = newWorld(level);
  replacePlan();
  log(ROOM_DIVIDERS[level], 'divider');
  log(INTROS[level], 'genie');
  const callback = roomCallback(level);
  if (callback) log(callback, 'genie');
  render(world);
  stats();
  audio.startRoom(level, { transition: true });
  closeCompletions();
  setPlanStatus('Write this room’s plan, then run it.');
  saveState();
  updateActionControls();
  focusRow(planList.firstElementChild);
}

function archiveRoomPlan(
  level: CampaignLevel,
  rows: readonly HTMLLIElement[],
  throughIndex: number,
): void {
  session.completedPlans[level] = rows
    .slice(0, throughIndex + 1)
    .map((li) => rowInput(li).value.trim())
    .filter(Boolean);
}

function completedPlanSteps(): string[] {
  return CAMPAIGN_LEVELS.flatMap((level) => session.completedPlans[level]);
}

function showVictoryActions(): void {
  $('victory-actions').hidden = false;
  $('copy-plan').textContent = 'copy your room prompts';
  const deaths = buttonById('copy-deaths');
  deaths.textContent = session.deaths ? 'copy your deaths' : 'no deaths to copy';
  deaths.disabled = session.deaths === 0;
}

function onVictory(kind: VictoryKind = 'wing'): void {
  awaitingKey = 'victory';
  victoryKind = kind;
  pendingLevel = null;
  campaignComplete = campaignReady();
  blurActiveElement();
  // The campaign's card is the iron door; the wing's is the garden gate.
  const rooms = kind === 'main' ? MAIN_LEVELS : CAMPAIGN_LEVELS;
  $('v-title').textContent = kind === 'main' ? 'The iron door opens.' : 'Out. Into the daylight.';
  const body = $('v-body');
  body.replaceChildren();
  const p = (text: string, cls = ''): HTMLParagraphElement => {
    const el = document.createElement('p');
    el.className = cls;
    el.textContent = text;
    body.appendChild(el);
    return el;
  };

  const cleared = archivedLevels();
  p(campaignComplete
    ? (kind === 'main'
      ? '(The stairs go up. Somewhere below, Pip and two ghosts all insist they contributed.)'
      : '(Somewhere below, Pip and three ghosts all insist they contributed.)')
    : `(Debug route complete: ${cleared.length} of ${rooms.length} rooms have archived prompts.)`, 'said');

  if (session.deaths === 0) {
    p('No deaths. Not one. I am furious, impressed, and a little lonely.');
  } else {
    p(`You died ${session.deaths} ${session.deaths === 1 ? 'time' : 'times'}, and kept something from every one of them:`);
    const ledger = document.createElement('div');
    ledger.className = 'ledger';
    body.appendChild(ledger);
    const line = (text: string): void => {
      const el = document.createElement('p');
      el.textContent = text;
      ledger.appendChild(el);
    };
    const firstByLesson = new Map<string, SavedLedgerEntry>();
    const repeats: number[] = [];
    const unlabeled: SavedLedgerEntry[] = [];
    for (const entry of session.ledger) {
      if (!entry.lessonId) unlabeled.push(entry);
      else if (!firstByLesson.has(entry.lessonId)) firstByLesson.set(entry.lessonId, entry);
      else repeats.push(entry.n);
    }
    for (const [lessonId, entry] of firstByLesson) {
      const lesson = lessonFor(lessonId);
      line(`— Death ${entry.n} · “${entry.cmd}”${lesson ? ` → ${lesson.title}` : ''}`);
    }
    for (const entry of unlabeled) line(`— Death ${entry.n} · “${entry.cmd}”`);
    if (repeats.length) line(`— Death${repeats.length > 1 ? 's' : ''} ${repeats.join(', ')} · tuition, repeated`);
  }

  p(`Deaths: ${session.deaths} · Commands: ${session.commands} · Lessons: ${session.lessons.size} of ${LESSON_COUNT}`, 'said');
  const authoredWords = planWordCount(completedPlanSteps());
  const referenceWords = planWordCount(rooms.flatMap((level) => REFERENCE_PLANS[level]));
  p(`Your ${cleared.length} saved room ${cleared.length === 1 ? 'plan used' : 'plans used'} ${authoredWords} words. A full set of ${rooms.length} takes about ${referenceWords}. Keep every word that adds a fact, a limit, or a check. Short is not the goal. Clear is.`, 'said');
  if (kind === 'main') {
    // Built from the data, never a literal: the count and the titles move with
    // LESSONS and WING_LESSON_IDS, and a test keeps the split true.
    const held = WING_LESSON_IDS.map((id) => lessonFor(id)?.title ?? '').filter(Boolean);
    p(`The three rooms hold ${LESSON_COUNT - WING_LESSON_IDS.length} of the ${LESSON_COUNT} lessons. Two more rooms wait up the stairs, the gallery and the garden, with the other three: ${held.join(' ')} They are harder, and they are optional.`);
  }
  p('The genie is meaner than any real assistant. Real ones work best the same way though. Say what you want and why you want it, give them what they need to know, set the limits that matter, and check the result yourself.');
  showVictoryActions();
  $('wing-button').hidden = kind !== 'main';
  $('victory-anykey').textContent = kind === 'main' ? 'or any key for the wing.' : 'or any key.';
  $('victory').hidden = false;
  setPlanStatus(campaignComplete
    ? (kind === 'main'
      ? `You are out. Your ${rooms.length} room prompts are ready to copy, and the wing is open.`
      : `You are out. Your ${rooms.length} room prompts are ready to copy.`)
    : 'Debug room clear. Only actually cleared room prompts will be copied.');
  updateActionControls();
  saveState();
  syncModalIsolation(kind === 'main' ? 'wing-button' : 'fresh-button');
}

/** Off the campaign's victory card and up the stairs: the gallery, then the garden. */
function enterWing(): void {
  $('victory').hidden = true;
  awaitingKey = null;
  victoryKind = null;
  syncModalIsolation();
  onLibraryWin();
}

function replacePlan(steps: readonly (PlanStep | string)[] = []): void {
  closeCompletions();
  planList.replaceChildren();
  for (const step of steps) {
    if (typeof step === 'string') addStep(step);
    else addStep(step.text, step);
  }
  while (planList.children.length < 2) addStep();
}

function freshRun(): void {
  try { localStorage.removeItem(STORAGE_KEY); } catch { /* storage is optional */ }
  world = newWorld(1);
  session.deaths = 0;
  session.commands = 0;
  session.lessons.clear();
  session.ledger.length = 0;
  session.worstAnnounced = false;
  session.anticAnnounced = false;
  session.attempt = 1;
  session.completedPlans = emptyCompletedPlans();
  pendingLevel = null;
  campaignComplete = false;
  victoryKind = null;
  awaitingKey = null;
  sheetOpen = false;
  // Every overlay, not just the victory card: this clears awaitingKey, so any
  // card left standing would be a modal nothing can dismiss.
  $('title').hidden = true;
  $('deathcard').hidden = true;
  $('interstitial').hidden = true;
  $('victory').hidden = true;
  $('lessons-sheet').hidden = true;
  $('victory-actions').hidden = true;
  demoRun = false;
  syncModalIsolation();
  replacePlan();
  log('— a fresh run —', 'divider');
  render(world);
  stageCaption(null);
  stats();
  audio.startRoom(1, { transition: true });
  setPlanStatus('Write this room’s plan, then run it.');
  updateActionControls();
  saveState();
  focusRow(planList.firstElementChild);
}

// ── command pipeline ───────────────────────────────────────────────────────

// A flaw and a lesson id travel separately, so look the lesson up once and print
// the flaw either way. Dereferencing it unguarded threw mid-turn, after the
// engine had already changed the room. Shared with the reconstruction replay, so
// a step reads the same whether it just ran or is being retold after a reload.
function lessonLine(it: Interpretation, status: WorldStatus): string | null {
  if (status === 'won') return null;
  const lesson = lessonFor(it.lessonId);
  // On death the card is the teacher, and how much it gives away is earned by
  // the death count. The transcript outlives the card, so it repeats the same
  // lesson the card just showed and never the words that would have won.
  if (status === 'dead') {
    if (!lesson) return null;
    // The ledger remembers. A lesson paid for in an earlier room gets one line
    // saying so, and nothing else changes: the card still teaches it in full.
    const earlier = session.ledger.find((entry) => entry.lessonId === it.lessonId
      && entry.level != null && entry.level < world.level);
    const paid = earlier?.level != null ? ` You paid for this one in ${roomPhrase(earlier.level)}.` : '';
    return `The lesson: ${lesson.title} ${lesson.tip}${paid}`;
  }
  if (!it.flaw) return null;
  const said = it.flawKind === 'evidence'
    ? `The scene already told you: ${it.flaw}.`
    : it.flawKind === 'excess'
      ? `You added context that changed the task: ${it.flaw}.`
      : `You never said ${it.flaw}.`;
  return lesson ? `${said} — Lesson: ${lesson.title}` : said;
}

async function runCommand(
  raw: string | null | undefined,
  { fromPlan = false, sourceRow = null, transient = false }: RunCommandOptions = {},
): Promise<CommandResult | null> {
  if (commandInFlight || (planInFlight && !fromPlan) || awaitingKey || world.status !== 'playing') return null;
  const cmd = (raw ?? '').trim();
  if (!cmd) return null;
  const executedLevel = campaignLevel(world.level);
  commandInFlight = true;
  updateActionControls();

  try {
    const warp = cmd.match(WARP);
    if (warp) {
      const level = campaignLevel(Number(warp[1] ?? 1));
      world = newWorld(level);
      pendingLevel = null;
      campaignComplete = false;
      // The warp lands on a room, so that room and the ones after it start
      // over. The rooms below it were cleared honestly and stay archived.
      for (const room of CAMPAIGN_LEVELS) if (room >= level) session.completedPlans[room] = [];
      replacePlan();
      log(cmd, 'you');
      log('— somewhere above, a songbird —', 'divider');
      log(INTROS[level], 'genie');
      render(world);
      stageCaption(null);
      stats();
      audio.startRoom(level, { transition: true });
      setPlanStatus('The songbird changed rooms. This room gets a fresh plan.');
      saveState();
      return { status: world.status, executedLevel, levelWon: false, meta: true };
    }

    if (!demoRun) session.commands += 1;
    log(cmd, 'you');

    if (/^genie,?\s*just tell me\W*$/i.test(cmd)) {
      if (session.deaths >= TIERS.mercy && sourceRow) {
        const step = nextStep(world);
        const input = rowInput(sourceRow);
        input.value = step;
        input.select();
        log(`Fine. I replaced this step with: '${step}'. The deaths still count. I'm keeping the deaths.`, 'genie');
        audio.playUi('select');
        saveState();
        stats();
        return { status: world.status, executedLevel, levelWon: false, meta: true, dictated: true };
      }
      log(session.deaths >= TIERS.mercy
        ? 'Ask from a plan step so I have somewhere to write the answer.'
        : 'Tuition insufficient. Die a little more and ask again.', 'genie');
      audio.playUi('said');
      stats();
      saveState();
      return { status: world.status, executedLevel, levelWon: false, meta: true };
    }

    const interpretation: Interpretation = await Promise.resolve(interpret(cmd, world));
    if (interpretation.ambiguous && !session.worstAnnounced) {
      session.worstAnnounced = true;
      log("House rule, said once: where your words leave a choice, I take the worst one they still allow. It's in my contract.", 'meta');
    }
    log(interpretation.reading, 'genie');
    // The reading lands on the stage too, over the hero, so the joke happens in
    // the picture and not only in the panel beside it. Scene clicks stay quiet:
    // the hero did nothing, so there is nothing over its head to say.
    if (fromPlan) stageCaption(interpretation.reading, 'heard');
    if (interpretation.antic && !session.anticAnnounced) {
      session.anticAnnounced = true;
      log('House rule, said once: I will humor anything you like, but only deeds move this room. That was not a deed.', 'meta');
    }

    // Scene clicks are deliberately informative but never become a second
    // plan/state channel. In particular, clicking an exact Gallery precedent
    // must not earn a review stamp that an archived room plan cannot replay.
    const transientReview = transient
      && interpretation.actions.some((action) => action.type === 'review');
    let result: RunResult;
    if (transient) result = { world, events: [] };
    else result = run(world, interpretation.actions);
    if (!transient) {
      world = result.world;
      render(world);
    }
    for (const event of result.events) {
      log(event.text, 'event');
      audio.playEvent(event);
      // Reginald celebrates a beat after the door swings, so the confetti in
      // the scene lands before the transcript says what it was for.
      if (event.type === 'opened' && event.target === 'right-cell') {
        setTimeout(() => {
          log('Sir Reginald pumps a bony fist. He has waited decades for this specific exit.');
        }, 450);
      }
    }
    if (transientReview) {
      log('Scene examination is look-only. Put this exact examine in this room\'s plan to earn a replayable review stamp.', 'meta');
    }
    // The reply is audible even when the room does not move. A free look, a
    // joke and a refusal are three different answers and used to be one silence;
    // when the room did move, its own event cues have already said so.
    if (!result.events.length) {
      audio.playUi(interpretation.antic ? 'antic' : (interpretation.fizzle ? 'fizzle' : 'said'));
    }

    const lessonText = lessonLine(interpretation, world.status);
    if (lessonText) {
      log(lessonText, 'lesson');
      // On death the stinger is the sound of the lesson; doubling it there
      // would land a small tone under a large one.
      if (world.status === 'playing') audio.playUi('lesson');
      if (interpretation.lessonId && !demoRun) session.lessons.add(interpretation.lessonId);
    }
    stats();

    const status = world.status;
    const levelWon = status === 'won';
    if (status === 'dead') {
      const died = result.events.find((event) => event.type === 'died');
      if (!prefersReducedMotion.matches && !hurry && sceneOnScreen() && pageIsVisible()) {
        // The reading rides the walk. The death line lands where the hero fell
        // and gets a beat of its own before the card covers the room.
        await settleScene(1400);
        if (died?.text) stageCaption(died.text, 'death');
        await beat(900);
      } else if (died?.text) {
        stageCaption(died.text, 'death');
      }
      onDeath(cmd, interpretation, result.events);
    } else if (!levelWon) {
      saveState();
    }
    // Green has to mean the step did something. A fizzle and an antic both
    // enact nothing, and the antic beat says exactly that out loud. A free
    // read enacts nothing either, and is neither — so it still counts.
    const enactedNothing = interpretation.actions.length === 0
      && (interpretation.fizzle || interpretation.antic);
    return { status, executedLevel, levelWon, meta: false, fizzled: enactedNothing };
  } finally {
    commandInFlight = false;
    updateActionControls();
  }
}

function replayProvenRows(
  rows: readonly HTMLLIElement[],
  stopIndex: number,
  narrate = false,
): Promise<boolean> {
  const steps = rows.map((li) => ({
    text: rowInput(li).value,
    status: li.dataset.status ?? 'idle',
    level: li.dataset.level ? Number(li.dataset.level) : null,
  }));
  const replay = reconstructRoomPlan(campaignLevel(world.level), steps, stopIndex);
  if (!replay.ok) return Promise.resolve(false);
  world = replay.world;
  // Normally the transcript already holds these steps from the run that proved
  // them, and repeating them every run would bury the step being worked on.
  // After a reload it holds nothing, so the room is retold before it appears.
  if (narrate && replay.replayed.length) {
    log(`— room ${world.level}, as your plan already ran it —`, 'divider');
    for (const { command, interpretation, events } of replay.replayed) {
      log(command, 'you');
      log(interpretation.reading, 'genie');
      for (const event of events) log(event.text, 'event');
      const lessonText = lessonLine(interpretation, 'playing');
      if (lessonText) log(lessonText, 'lesson');
    }
  }
  render(world);
  return Promise.resolve(true);
}

// ── exact-handle completion ────────────────────────────────────────────────

let activeCompletionInput: HTMLInputElement | null = null;
let activeCompletionContext: CompletionContext | null = null;
let completionIndex = 0;

function closeCompletions(): void {
  if (activeCompletionInput) {
    activeCompletionInput.setAttribute('aria-expanded', 'false');
    activeCompletionInput.removeAttribute('aria-activedescendant');
  }
  completionList.hidden = true;
  completionList.replaceChildren();
  activeCompletionInput = null;
  activeCompletionContext = null;
  completionIndex = 0;
}

function selectCompletion(index: number): void {
  const buttons = [...completionList.querySelectorAll<HTMLButtonElement>('button')];
  if (!buttons.length) return;
  completionIndex = (index + buttons.length) % buttons.length;
  buttons.forEach((button, i) => {
    button.setAttribute('aria-selected', String(i === completionIndex));
  });
  const selected = buttons[completionIndex];
  if (!selected) return;
  activeCompletionInput?.setAttribute('aria-activedescendant', selected.id);
  selected.scrollIntoView({ block: 'nearest' });
}

function acceptCompletion(index = completionIndex): boolean {
  const button = completionList.querySelectorAll<HTMLButtonElement>('button')[index];
  if (!button || !activeCompletionInput || !activeCompletionContext) return false;
  const result = insertCompletion(activeCompletionInput.value, activeCompletionContext, button.dataset.value);
  activeCompletionInput.value = result.value;
  activeCompletionInput.focus();
  activeCompletionInput.setSelectionRange(result.cursor, result.cursor);
  closeCompletions();
  audio.playUi('select');
  saveState();
  return true;
}

function refreshCompletions(input: HTMLInputElement): void {
  const context = completionContext(input.value, input.selectionStart);
  const candidates = context ? completionCandidates(world, context.query) : [];
  if (!candidates.length) {
    closeCompletions();
    return;
  }

  if (activeCompletionInput && activeCompletionInput !== input) {
    activeCompletionInput.setAttribute('aria-expanded', 'false');
    activeCompletionInput.removeAttribute('aria-activedescendant');
  }
  activeCompletionInput = input;
  activeCompletionContext = context;
  completionIndex = 0;
  completionList.replaceChildren();
  for (const [index, candidate] of candidates.entries()) {
    const li = document.createElement('li');
    // A plain <li> would interpose a listitem between the listbox and its
    // options, putting aria-activedescendant outside the set it owns.
    li.setAttribute('role', 'presentation');
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.value = candidate;
    button.id = `promptly-completion-${index}`;
    button.textContent = candidate;
    button.setAttribute('role', 'option');
    button.addEventListener('pointerdown', (event) => {
      event.preventDefault();
    });
    button.addEventListener('click', () => acceptCompletion(
      [...completionList.querySelectorAll<HTMLButtonElement>('button')].indexOf(button),
    ));
    li.appendChild(button);
    completionList.appendChild(li);
  }
  const inputRect = input.getBoundingClientRect();
  const planRect = $('plan').getBoundingClientRect();
  completionList.style.left = `${Math.max(18, inputRect.left - planRect.left)}px`;
  completionList.style.top = `${inputRect.bottom - planRect.top}px`;
  completionList.hidden = false;
  input.setAttribute('aria-expanded', 'true');
  selectCompletion(0);
}

// ── room plan editor and execution ─────────────────────────────────────────

function resetPlanExecutionFrom(startIndex: number, orderChanged = false): void {
  const rows = planRows();
  for (const li of rows.slice(startIndex)) setRowStatus(li);
  session.completedPlans[campaignLevel(world.level)] = [];
  world = newWorld(world.level);
  render(world);
  stageCaption(null);
  audio.startRoom(world.level, { transition: true });
  log(orderChanged
    ? '— plan order changed; later proof reset —'
    : '— plan proof changed; room state reset —', 'divider');
  setPlanStatus(orderChanged
    ? 'A step was inserted before recorded work. Earlier steps will reconstruct; everything after the change runs in order.'
    : 'A proven step changed. This room will run from the top.');
  stats();
  saveState();
}

function invalidateProvenPlan(): void {
  resetPlanExecutionFrom(0);
}

function renumberPlanRows(): void {
  planRows().forEach((li, index) => {
    const input = rowInput(li);
    const remove = li.querySelector<HTMLButtonElement>('button');
    if (!remove) throw new Error('Plan row is missing its remove button');
    const label = `step ${index + 1}`;
    input.placeholder = label;
    input.setAttribute('aria-label', label);
    remove.setAttribute('aria-label', `Remove ${label}`);
  });
}

function addStep(value = '', saved: Partial<PlanStep> = {}): HTMLLIElement | null {
  if (planList.children.length >= PLAN_MAX) {
    // Enter on the last row otherwise does nothing at all, after working every
    // previous time. The greyed button is not an answer a typing player sees.
    setPlanStatus(`A plan holds ${PLAN_MAX} steps. Tighten one, or remove one, to add another.`);
    return null;
  }
  const li = document.createElement('li');
  const input = document.createElement('input');
  input.type = 'text';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', 'completions');
  input.setAttribute('aria-expanded', 'false');
  input.value = value;

  input.addEventListener('input', () => {
    const rows = planRows();
    const steps = serializePlan();
    const invalidationStart = planEditInvalidationStart(steps, rows.indexOf(li));
    if (invalidationStart != null) {
      resetPlanExecutionFrom(invalidationStart, invalidationStart > 0);
    }
    refreshCompletions(input);
    updateActionControls();
    saveState();
  });
  input.addEventListener('click', () => {
    refreshCompletions(input);
  });
  input.addEventListener('keyup', (event) => {
    if (!['ArrowUp', 'ArrowDown', 'Enter', 'Escape'].includes(event.key)) refreshCompletions(input);
  });
  input.addEventListener('blur', () => setTimeout(() => {
    if (!completionList.matches(':hover')) closeCompletions();
  }, 0));
  input.addEventListener('keydown', (event) => {
    if (!completionList.hidden && activeCompletionInput === input) {
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        selectCompletion(completionIndex + 1);
        return;
      }
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        selectCompletion(completionIndex - 1);
        return;
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault();
        acceptCompletion();
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        closeCompletions();
        return;
      }
    }

    if (event.key === 'Enter') {
      event.preventDefault();
      // Enter on the last row grows the plan; anywhere else it just walks down.
      // Only the growing gets a sound, and only when the cap allowed it.
      const existing = li.nextElementSibling;
      const next = existing ?? addStep();
      if (!existing) audio.playUi(next ? 'step' : 'fizzle');
      focusRow(next);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      focusRow(li.previousElementSibling ?? li);
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      focusRow(li.nextElementSibling ?? li);
    }
  });

  const mark = document.createElement('span');
  mark.className = 'mark';
  const markWord = document.createElement('span');
  markWord.className = 'sr';
  mark.appendChild(markWord);

  const remove = document.createElement('button');
  remove.type = 'button';
  // A minus, not a cross: the cross is the fatal row's state mark, and the two
  // sat side by side in the same row saying different things.
  remove.textContent = '−';
  remove.title = 'remove this step';
  remove.addEventListener('click', () => {
    const wasDone = li.dataset.status === 'done';
    li.remove();
    if (wasDone) invalidateProvenPlan();
    renumberPlanRows();
    closeCompletions();
    audio.playUi('stepGone');
    updateActionControls();
    saveState();
  });
  li.append(input, mark, remove);
  planList.appendChild(li);
  renumberPlanRows();
  setRowStatus(li, saved.status ?? 'idle', saved.level ?? null, saved.checkpoint === true);
  updateActionControls();
  saveState();
  return li;
}

async function runPlan(): Promise<void> {
  if (planInFlight || commandInFlight || awaitingKey || world.status !== 'playing') return;
  const rows = planRows();
  if (!rows.some((li) => rowInput(li).value.trim())) return;
  closeCompletions();
  planInFlight = true;
  hurry = false;
  updateActionControls();

  try {
    for (const li of rows) li.classList.remove('active');
    let startIndex = rows.findIndex((li) => li.dataset.status === 'fatal' && Number(li.dataset.level) === world.level);
    if (startIndex < 0) {
      startIndex = rows.findIndex((li) => li.dataset.status !== 'done' && rowInput(li).value.trim());
    }
    const allDoneStop = startIndex < 0
      ? rows.findLastIndex((li) => li.dataset.status === 'done' && Number(li.dataset.level) === world.level) + 1
      : startIndex;
    if (startIndex < 0 && allDoneStop <= 0) return;

    // The room state used by a plan must be derivable from that plan alone.
    // Rebuild before every run, then silently replay only its proven rows; this
    // discards transient scene examinations and any other ambient state.
    world = newWorld(world.level);
    const replayed = await replayProvenRows(rows, allDoneStop, replayNeedsNarration);
    if (!replayed) {
      invalidateProvenPlan();
      log('The saved proof no longer reconstructs this room. We start from the top.', 'meta');
      return;
    }
    replayNeedsNarration = false;

    if (startIndex < 0) {
      setPlanStatus('The steps that already ran are reconstructed. Add the next step to continue.');
      saveState();
      return;
    }

    // The SYSTEM line is pinned on screen the whole time. Reciting it into a
    // log capped at 44vh pushes out the reading that explains the death.
    log(`— room ${world.level} prompt —`, 'divider');
    setPlanStatus(startIndex > 0 ? `Running from step ${startIndex + 1}.` : 'Running from step 1.');

    for (let index = startIndex; index < rows.length; index += 1) {
      const li = rows[index];
      if (!li) continue;
      if (li.dataset.status === 'done') continue;
      const cmd = rowInput(li).value.trim();
      if (!cmd) continue;
      li.classList.add('active');
      li.scrollIntoView({ block: 'nearest' });
      // A beat on the glow before the step speaks, so the reader can see which
      // row is about to run rather than watching the whole plan blur past.
      await beat(120);
      const result = await runCommand(cmd, { fromPlan: true, sourceRow: li });
      li.classList.remove('active');
      if (!result) break;

      if (result.dictated) {
        setPlanStatus(`Step ${index + 1} has been replaced. Run again when ready.`);
        saveState();
        break;
      }
      if (result.meta) {
        setRowStatus(li);
        saveState();
        break;
      }
      if (result.status === 'dead') {
        setRowStatus(li, 'fatal', result.executedLevel);
        saveState();
        break;
      }
      // Green has to mean the step did something. A step the genie could not
      // act on stays unrun, so it never rides into the copied room prompt
      // dressed as part of the plan that won.
      if (result.fizzled) {
        setRowStatus(li);
        setPlanStatus(`Step ${index + 1} did nothing — read the reply, fix that step, then run again.`);
        saveState();
        break;
      }

      setRowStatus(li, 'done', result.executedLevel, result.levelWon);
      saveState();
      if (result.levelWon) {
        archiveRoomPlan(result.executedLevel, rows, index);
        saveState();
        // The campaign ends after its last room and the wing after its last;
        // between rooms, each door has its own interstitial.
        const victory = victoryAfter(result.executedLevel);
        if (victory) onVictory(victory);
        else if (result.executedLevel === 1) onRoomOneWin();
        else if (result.executedLevel === 2) onVaultWin();
        else if (result.executedLevel === 4) onGalleryWin();
        break;
      }
      await settleScene();
    }
  } finally {
    planInFlight = false;
    hurry = false;
    updateActionControls();
  }
}

// ── victory artifacts ──────────────────────────────────────────────────────

function renderLessonsSheet(): void {
  const list = $('lessons-list');
  list.replaceChildren();
  for (const [id, lesson] of Object.entries(LESSONS)) {
    const item = document.createElement('li');
    if (session.lessons.has(id)) item.classList.add('earned');
    const title = document.createElement('h3');
    title.textContent = lesson.title;
    const tip = document.createElement('p');
    tip.textContent = lesson.tip;
    const template = document.createElement('code');
    template.textContent = lesson.template;
    const mark = document.createElement('span');
    mark.className = 'lesson-mark';
    mark.textContent = session.lessons.has(id) ? 'earned this run' : 'course note';
    item.append(title, mark, tip, template);
    list.appendChild(item);
  }
}

let sheetReturnFocus: HTMLElement | null = null;

function openLessonsSheet(): void {
  renderLessonsSheet();
  sheetReturnFocus = document.activeElement instanceof HTMLElement
    ? document.activeElement
    : null;
  sheetOpen = true;
  $('lessons-sheet').hidden = false;
  audio.playUi('sheet');
  syncModalIsolation('close-lessons');
}

function closeLessonsSheet(): void {
  sheetOpen = false;
  $('lessons-sheet').hidden = true;
  audio.playUi('dismiss');
  syncModalIsolation();
  const target: HTMLElement = sheetReturnFocus?.isConnected
    ? sheetReturnFocus
    : $('all-lessons');
  sheetReturnFocus = null;
  target.focus();
}

async function copyWinningPlan(): Promise<void> {
  const blocks = CAMPAIGN_LEVELS
    .filter((level) => session.completedPlans[level].length > 0)
    .map((level) => [
      `LEVEL ${level} — ${ROOM_NAMES[level]}`,
      `SYSTEM: ${SYSTEM_LINE}`,
      ...session.completedPlans[level].map((step, index) => `${index + 1}. ${step}`),
    ].join('\n'));
  await copyText(blocks.join('\n\n'), 'copy-plan');
}

/**
 * The war story, in the player's own words: what they said, where, and what it
 * taught. Nothing here is authored after the fact. It is the ledger, as text.
 */
async function copyDeaths(): Promise<void> {
  const lines = session.ledger.map((entry) => {
    const where = entry.level ? `, ${roomPhrase(entry.level)}` : '';
    const lesson = lessonFor(entry.lessonId);
    return `Death ${entry.n}${where}: “${entry.cmd}”${lesson ? ` → ${lesson.title}` : ''}`;
  });
  await copyText(lines.join('\n'), 'copy-deaths');
}

async function copyText(text: string, buttonId: string): Promise<void> {
  let copied: boolean;
  try {
    await navigator.clipboard.writeText(text);
    copied = true;
  } catch {
    const scratch = document.createElement('textarea');
    scratch.value = text;
    scratch.setAttribute('readonly', '');
    scratch.style.position = 'fixed';
    scratch.style.opacity = '0';
    document.body.appendChild(scratch);
    scratch.select();
    try { copied = document.execCommand('copy'); } catch { copied = false; }
    scratch.remove();
  }
  audio.playUi(copied ? 'select' : 'fizzle');
  $(buttonId).textContent = copied ? 'copied!' : 'copy unavailable';
}

// ── event wiring and boot ──────────────────────────────────────────────────

$('plan-add').addEventListener('click', () => {
  // The ten-step cap already speaks in the status line. It refuses out loud too,
  // so a player who is looking at the plan rather than the status line hears it.
  const added = addStep();
  audio.playUi(added ? 'step' : 'fizzle');
  focusRow(added);
});
$('plan-run').addEventListener('click', () => {
  void audio.unlock();
  audio.playUi('planStart');
  void runPlan();
});
// Rewriting a cleared room's plan more tightly is the natural second pass, and
// without this the only way back to room 1 is finishing every room there is.
$('plan-fresh').addEventListener('click', () => {
  if (confirm('Start over from the cell block? This clears every saved room plan and both counters.')) freshRun();
});
$('all-lessons').addEventListener('click', openLessonsSheet);
$('close-lessons').addEventListener('click', closeLessonsSheet);
$('copy-plan').addEventListener('click', () => void copyWinningPlan());
$('copy-deaths').addEventListener('click', () => void copyDeaths());
$('retry-button').addEventListener('click', () => {
  resetAfterDeath();
});
$('deeper-button').addEventListener('click', () => {
  enterLevel(pendingLevel ?? campaignLevel(Math.min(LAST_LEVEL, world.level + 1)));
});
$('fresh-button').addEventListener('click', freshRun);
$('wing-button').addEventListener('click', enterWing);

function examineSceneNoun(rawNoun: unknown): void {
  const noun = typeof rawNoun === 'string' ? rawNoun.trim() : '';
  if (!noun) return;
  void audio.unlock();
  void runCommand(`examine ${noun}`, { transient: true });
}

$('scene').addEventListener('promptly:examine', (event) => {
  if (!('detail' in event)) return;
  const detail = event.detail;
  if (typeof detail !== 'object' || detail === null || !('noun' in detail)) return;
  examineSceneNoun(detail.noun);
});

const muteButton = $('audio-toggle');
function updateMuteButton() {
  muteButton.textContent = audio.muted ? 'sound off' : 'sound on';
  muteButton.setAttribute('aria-pressed', String(audio.muted));
}
muteButton.addEventListener('click', () => {
  // Mute is interface state and must never wait on audio. A suspended context
  // whose resume() stays pending — no user activation yet, or a stalled device —
  // would otherwise leave this control permanently dead.
  audio.toggleMuted();
  try { localStorage.setItem(AUDIO_KEY, String(audio.muted)); } catch { /* optional */ }
  updateMuteButton();
  void audio.unlock();
});

document.addEventListener('pointerdown', () => { void audio.unlock(); }, { capture: true });
document.addEventListener('keydown', (event) => {
  void audio.unlock();
  if (planInFlight && !event.repeat) hurry = true;
  const modal = activeModal();
  if (sheetOpen) {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeLessonsSheet();
    } else if (event.key === 'Tab') {
      trapModalTab(event, modal);
    }
    return;
  }
  if (!awaitingKey || event.repeat) return;
  if (event.key === 'Tab') {
    trapModalTab(event, modal);
    return;
  }
  // Enter or Space on a focused control is that control's own click, except on
  // the title card, where any key at all is the way in and the card's button is
  // the only thing that can hold focus.
  if (awaitingKey !== 'title' && eventTargetElement(event)?.closest('button, input, textarea, select, a')
      && ['Enter', ' '].includes(event.key)) return;
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.key.length > 1 && !['Enter', 'Escape'].includes(event.key)) return;
  event.preventDefault();
  if (awaitingKey === 'title') dismissTitle();
  else if (awaitingKey === 'death') resetAfterDeath();
  else if (awaitingKey === 'interstitial') {
    enterLevel(pendingLevel ?? campaignLevel(Math.min(LAST_LEVEL, world.level + 1)));
  } else if (victoryKind === 'main') {
    enterWing();
  } else {
    freshRun();
  }
}, { capture: true });

document.addEventListener('pointerdown', (event) => {
  if (planInFlight) hurry = true;
  const target = eventTargetElement(event);
  if (sheetOpen) {
    if (!target?.closest('#lessons-sheet .card')) closeLessonsSheet();
    return;
  }
  // Dragging the transcript's scrollbar is not a dismissal.
  if (!awaitingKey || target?.closest('.card, #transcript')) return;
  event.preventDefault();
  if (awaitingKey === 'title') dismissTitle();
  else if (awaitingKey === 'death') resetAfterDeath();
  else if (awaitingKey === 'interstitial') {
    enterLevel(pendingLevel ?? campaignLevel(Math.min(LAST_LEVEL, world.level + 1)));
  }
  else if (victoryKind === 'main') enterWing();
  else freshRun();
});
$('title-begin').addEventListener('click', dismissTitle);

// ── the opening ────────────────────────────────────────────────────────────

function showTitle(): void {
  awaitingKey = 'title';
  blurActiveElement();
  updateActionControls();
  syncModalIsolation('title-begin');
}

function dismissTitle(): void {
  if (awaitingKey !== 'title') return;
  $('title').hidden = true;
  awaitingKey = null;
  syncModalIsolation();
  updateActionControls();
  const next = afterTitle;
  afterTitle = null;
  if (next) next();
  else focusRow(firstRunnableRow() ?? planList.firstElementChild);
}

/**
 * A true first visit opens with the obvious wrong plan already written and
 * running: the goal, typed as if it were a step. The player watches the genie
 * read it and the hero die, and their first act is to edit a dead line rather
 * than write from a blank page. The premise is performed, not described.
 */
async function startDemo(): Promise<void> {
  replacePlan(DEMO_PLAN);
  demoRun = true;
  log('Most people start like this. Watch.', 'genie');
  audio.playUi('planStart');
  await runPlan();
  // If a rules change ever lets the line survive, there is nothing to waive.
  if (awaitingKey !== 'death') demoRun = false;
}

window.addEventListener('pagehide', (event) => {
  saveState();
  if (!event.persisted) void audio.teardown();
});
window.addEventListener('pageshow', (event) => {
  if (!event.persisted) return;
  audio.startRoom(world.level);
  updateMuteButton();
});

$('system-text').textContent = SYSTEM_LINE;
replacePlan(restoredPlan);
storageReady = true;
stats();
render(world);
audio.startRoom(world.level);
updateMuteButton();
const bootCard = victoryCardAtBoot(restored);
if (bootCard) {
  log('— victory restored —', 'divider');
  log(INTROS[campaignLevel(world.level)], 'genie');
  afterTitle = () => { onVictory(bootCard); };
} else if (restoredRaw) {
  log(`— restored at room ${world.level} —`, 'divider');
  log(INTROS[campaignLevel(world.level)], 'genie');
  if (restored.pendingLevel) {
    setPlanStatus('The prior room prompt is archived. Write a fresh plan for this room.');
  } else {
    // Boot draws a fresh room; only a plan run rebuilds the saved one. Say so,
    // or green rows sit above a chasm they already bridged and a shelf they
    // already took — a room the player is looking at but never played.
    setPlanStatus('Saved plan restored. Steps that already ran will reconstruct the room on the next run.');
  }
} else {
  log(INTRO, 'genie');
  setPlanStatus('Write this room’s plan, then run it.');
  afterTitle = () => { void startDemo(); };
}
showTitle();
