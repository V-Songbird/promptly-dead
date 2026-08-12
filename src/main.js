// main.js — room-scoped plan/session orchestration and the retry loop.

import { newWorld } from './world.js';
import { interpret } from './interpret.js';
import { run } from './engine.js';
import { render as renderScene, log, sceneSettled } from './render.js';
import { LESSONS } from './rules.js';
import { AudioEngine } from './audio.js';
import {
  PLAN_MAX,
  REFERENCE_PLANS,
  SYSTEM_LINE,
  completionCandidates,
  completionContext,
  insertCompletion,
  planEditInvalidationStart,
  planWordCount,
  reconstructRoomPlan,
  sanitizeSnapshot,
} from './plan.js';

const $ = (id) => document.getElementById(id);
const STORAGE_KEY = 'promptly-dead.session.v2';
const AUDIO_KEY = 'promptly-dead.audio-muted';
const TIERS = { replay: 3, card: 6, template: 9, mercy: 12 };
const LESSON_COUNT = Object.keys(LESSONS).length;
const prefersReducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

function readStoredSession() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw == null ? null : JSON.parse(raw);
  } catch {
    return null;
  }
}

function readStoredMute() {
  try { return localStorage.getItem(AUDIO_KEY) === 'true'; }
  catch { return false; }
}

const restoredRaw = readStoredSession();
const restored = sanitizeSnapshot(restoredRaw, Object.keys(LESSONS));
const restoredLevel = restored.pendingLevel ?? restored.level;
const restoredPlan = restored.pendingLevel ? [] : restored.plan;
let world = newWorld(restoredLevel);
const session = {
  deaths: restored.deaths,
  commands: restored.commands,
  lessons: new Set(restored.lessons),
  ledger: restored.ledger,
  worstAnnounced: false,
  attempt: restored.attempt,
  lastFatal: '',
  lastIt: null,
  completedPlans: restored.completedPlans,
};

let awaitingKey = null; // 'death' | 'interstitial' | 'victory' | null
let commandInFlight = false;
let planInFlight = false;
let worldNeedsReplay = restoredRaw != null && !restored.pendingLevel && !restored.victory;
let lastFatalRow = null;
let pendingLevel = null;
let campaignComplete = restored.victory;
let sheetOpen = false;
let storageReady = false;

const audio = new AudioEngine({ muted: readStoredMute() });
audio.startRoom(world.level);

const planList = $('plan-steps');
const completionList = $('completions');
const sceneActionList = $('scene-action-list');

function sceneExamineNoun(entity) {
  return entity.path ?? entity.name ?? entity.aliases?.[0] ?? '';
}

function syncSceneActions(worldState) {
  sceneActionList.replaceChildren();
  for (const entity of Object.values(worldState.entities ?? {})) {
    const noun = sceneExamineNoun(entity);
    if (!noun) continue;
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = `examine ${noun}`;
    button.addEventListener('click', () => examineSceneNoun(noun));
    sceneActionList.appendChild(button);
  }
}

function render(worldState) {
  renderScene(worldState);
  syncSceneActions(worldState);
}

const MODAL_FOR_STATE = {
  death: 'deathcard',
  interstitial: 'interstitial',
  victory: 'victory',
};

function activeModal() {
  return $(sheetOpen ? 'lessons-sheet' : MODAL_FOR_STATE[awaitingKey]);
}

function syncModalIsolation(focusId = null) {
  const modal = activeModal();
  const targets = [
    ...document.querySelectorAll('#game > header, #side, #stage > *'),
  ];
  for (const target of targets) {
    if (modal && target !== modal) target.setAttribute('inert', '');
    else target.removeAttribute('inert');
  }
  if (focusId) $(focusId)?.focus();
}

function trapModalTab(event, modal) {
  const focusable = [...modal.querySelectorAll(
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
    last.focus();
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault();
    first.focus();
  }
}

const INTRO = 'I am the genie in the walls. Your hero does exactly what you type. Not one word more. Where your words leave a choice, I make it, and I choose badly on purpose. Everything you need is already in sight: two cells, two keys, one sword, and one large disagreement in the middle of the room. Say it plainly, say all of it, and Pip walks free.';
const INTRO_2 = "Down we go. The vault. One way out, and several ways to stop being a problem. The warden is dead and thrilled to help. Everything you need is drawn here. So is everything you should leave alone.";
const INTRO_3 = 'The library. Everything ever said, filed exactly once. The scrolls are far too old to carry and must be read where they lie. The catalog gives out exact names for free. The librarian is dead, helpful and lonely. Doors here open for words, named exactly, and read aloud by something that can actually read.';
const INTRO_4 = 'The gallery. Every old success is framed on these walls, including the parts nobody meant to copy. There is one job to finish and six old examples to choose from. Curator Vale checks the shape of your answer, never the choice. The plaque tells you exactly what to type. Both ways to kill yourself in here are labelled.';
const INTROS = [INTRO, INTRO_2, INTRO_3, INTRO_4];
const ROOM_NAMES = { 1: 'CELL BLOCK', 2: 'VAULT', 3: 'STACKS', 4: 'GALLERY' };
const ROOM_GOALS = { 1: 'Free Pip.', 2: 'Find the way out.', 3: 'Say the way out.', 4: 'Finish the exit job.' };
const ROOM_DIVIDERS = { 1: '— the cell block —', 2: '— the vault —', 3: '— the library —', 4: '— the gallery —' };
const CAMPAIGN_LEVELS = [1, 2, 3, 4];

function emptyCompletedPlans() {
  return Object.fromEntries(CAMPAIGN_LEVELS.map((level) => [level, []]));
}

function archivedLevels() {
  return CAMPAIGN_LEVELS.filter((level) => session.completedPlans[level]?.length);
}

function campaignReady() {
  return archivedLevels().length === CAMPAIGN_LEVELS.length;
}

function serializePlan() {
  return [...planList.children].map((li) => ({
    text: li.querySelector('input').value,
    status: li.dataset.status ?? 'idle',
    level: li.dataset.level ? Number(li.dataset.level) : null,
    checkpoint: li.dataset.checkpoint === 'true',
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
    }));
  } catch {
    // Storage may be unavailable or full. The in-memory run remains playable.
  }
}

function stats() {
  $('stats').textContent = `Deaths ${session.deaths} · Commands ${session.commands} · Lessons ${session.lessons.size} of ${LESSON_COUNT}`;
}

function setPlanStatus(text) {
  $('plan-status').textContent = text;
}

const beat = (ms) => new Promise((resolve) => {
  setTimeout(resolve, prefersReducedMotion.matches ? 0 : ms);
});

/**
 * Hold a plan between steps until its consequence has finished playing. A step
 * can take a moment to land — the hero walks the room, the gnoll topples and
 * sinks — and firing the next one on a fixed short timer made a whole plan
 * appear to happen at once. The cap keeps a stuck tween from stalling the run.
 */
async function settleScene(capMs = 2000) {
  // A hidden tab paints nothing, so there is no animation to wait for and every
  // step would otherwise burn the whole cap watching a frozen scene.
  if (prefersReducedMotion.matches || document.hidden) return;
  const deadline = performance.now() + capMs;
  await beat(90);
  // Poll on a timer, never on requestAnimationFrame: a backgrounded tab stops
  // painting, and an rAF wait there would never resolve to re-check the cap.
  while (!sceneSettled() && !document.hidden && performance.now() < deadline) {
    await new Promise((resolve) => { setTimeout(resolve, 40); });
  }
  await beat(110);
}

function focusRow(li, select = false) {
  const input = li?.querySelector('input');
  if (!input) return;
  input.focus();
  if (select) input.select();
}

function firstRunnableRow() {
  return [...planList.children].find((li) => li.dataset.status !== 'done' && li.querySelector('input').value.trim());
}

function updateActionControls() {
  const busy = commandInFlight || planInFlight || awaitingKey != null;
  for (const control of planList.querySelectorAll('input, button')) control.disabled = busy;
  $('plan-add').disabled = busy || planList.children.length >= PLAN_MAX;
  $('plan-run').disabled = busy || ![...planList.querySelectorAll('input')].some((input) => input.value.trim());
}

function setRowStatus(li, status = 'idle', level = null, checkpoint = false) {
  li.classList.remove('active', 'done', 'fatal', 'checkpoint');
  li.dataset.status = status;
  if (level == null || status === 'idle') delete li.dataset.level;
  else li.dataset.level = String(level);
  if (checkpoint && status === 'done') {
    li.dataset.checkpoint = 'true';
    li.dataset.checkpointLabel = level === 1 ? 'cell block clear'
      : level === 2 ? 'vault clear'
        : level === 3 ? 'stacks clear' : 'daylight';
    li.classList.add('checkpoint');
    li.setAttribute('data-checkpoint', li.dataset.checkpointLabel);
  } else {
    delete li.dataset.checkpoint;
    delete li.dataset.checkpointLabel;
    li.removeAttribute('data-checkpoint');
  }
  if (status === 'done') li.classList.add('done');
  else if (status === 'fatal') li.classList.add('fatal');
}

// ── death card and retry ───────────────────────────────────────────────────

function showDeathCard(cmd, it, events = []) {
  const lines = $('dc-lines');
  lines.replaceChildren();
  const p = (cls) => {
    const el = document.createElement('p');
    el.className = cls;
    lines.appendChild(el);
    return el;
  };
  p('said').textContent = `You said: “${cmd}”`;
  p('heard').textContent = `I heard: ${it.reading}`;
  // What actually happened in the room. Without it the card explains a death
  // the player never saw, because the card covers the scene that showed it.
  for (const event of events) {
    if (event.text) p('happened').textContent = event.text;
  }
  if (it.lessonId) {
    const el = p('lesson-line');
    const b = document.createElement('b');
    b.textContent = LESSONS[it.lessonId].title;
    el.append('The lesson: ', b, ` ${LESSONS[it.lessonId].tip}`);
  }
  renderHints(cmd, it);
  $('deathcard').hidden = false;
}

function renderHints(cmd, it) {
  const box = $('dc-hints');
  box.replaceChildren();
  const hint = () => {
    const el = document.createElement('p');
    el.className = 'hint';
    box.appendChild(el);
    return el;
  };
  const lesson = it.lessonId ? LESSONS[it.lessonId] : null;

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
  if (session.deaths >= TIERS.template && lesson) {
    hint().textContent = `Try a step shaped like this: '${lesson.template}'. You supply the nouns. I supply the obedience.`;
  }
  if (session.deaths >= TIERS.mercy) {
    hint().textContent = "You have paid enough tuition. Put 'genie, just tell me' in the red step and run it; I will replace that step with a safe next action.";
  }
}

function onDeath(cmd, it, sourceRow, events = []) {
  session.deaths += 1;
  session.ledger.push({ n: session.deaths, cmd, lessonId: it.lessonId ?? null });
  if (it.lessonId) session.lessons.add(it.lessonId);
  session.lastFatal = cmd;
  session.lastIt = it;
  lastFatalRow = sourceRow ?? null;
  stats();
  showDeathCard(cmd, it, events);
  awaitingKey = 'death';
  document.activeElement?.blur?.();
  setPlanStatus('The red step failed. Dismiss the card, revise it, and resume.');
  updateActionControls();
  saveState();
  syncModalIsolation('retry-button');
}

function resetAfterDeath(typed = '') {
  world = newWorld(world.level);
  worldNeedsReplay = true;
  render(world);
  $('deathcard').hidden = true;
  awaitingKey = null;
  syncModalIsolation();
  session.attempt += 1;
  log(`— attempt ${session.attempt} · room ${world.level} —`, 'divider');
  setPlanStatus('Green steps will reconstruct silently; execution resumes at red.');
  // Re-enable the plan before reaching for the fatal row: focus() on a still
  // disabled input is silently dropped, and the retry loop is the whole point.
  updateActionControls();
  const row = lastFatalRow ?? [...planList.children].find((li) => li.dataset.status === 'fatal');
  focusRow(row, true);
  if (typed && row) {
    const input = row.querySelector('input');
    input.value = typed;
    input.setSelectionRange(typed.length, typed.length);
    refreshCompletions(input);
  }
  saveState();
}

// ── room transitions and victory ───────────────────────────────────────────

function showInterstitial(title, said, body, heard, nextLevel) {
  $('i-title').textContent = title;
  $('i-said').textContent = said;
  $('i-body').textContent = body;
  $('i-heard').textContent = heard;
  awaitingKey = 'interstitial';
  pendingLevel = nextLevel;
  document.activeElement?.blur?.();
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
    'The iron door opens.',
    '(The stairs go up. This feels suspiciously like progress.)',
    'Past the last shelf: brass frames, little status ribbons, and a curator measuring the air with a ruler.',
    'The gallery keeps examples. It keeps their mistakes too.',
    4,
  );
}

function enterLevel(level) {
  $('interstitial').hidden = true;
  awaitingKey = null;
  syncModalIsolation();
  pendingLevel = null;
  world = newWorld(level);
  worldNeedsReplay = false;
  lastFatalRow = null;
  replacePlan();
  log(ROOM_DIVIDERS[level], 'divider');
  log(INTROS[level - 1], 'genie');
  log(ROOM_GOALS[level], 'meta');
  render(world);
  stats();
  audio.startRoom(level, { transition: true });
  closeCompletions();
  setPlanStatus('Write this room’s plan, then run it.');
  saveState();
  updateActionControls();
  focusRow(planList.firstElementChild);
}

function archiveRoomPlan(level, rows, throughIndex) {
  session.completedPlans[level] = rows
    .slice(0, throughIndex + 1)
    .map((li) => li.querySelector('input').value.trim())
    .filter(Boolean);
}

function completedPlanSteps() {
  return CAMPAIGN_LEVELS.flatMap((level) => session.completedPlans[level] ?? []);
}

function showVictoryActions() {
  $('victory-actions').hidden = false;
  $('copy-plan').textContent = 'copy your room prompts';
}

function onVictory() {
  awaitingKey = 'victory';
  pendingLevel = null;
  campaignComplete = campaignReady();
  document.activeElement?.blur?.();
  const body = $('v-body');
  body.replaceChildren();
  const p = (text, cls = '') => {
    const el = document.createElement('p');
    el.className = cls;
    el.textContent = text;
    body.appendChild(el);
    return el;
  };

  const cleared = archivedLevels();
  p(campaignComplete
    ? '(Somewhere below, Pip and three ghosts all insist they contributed.)'
    : `(Debug route complete: ${cleared.length} of ${CAMPAIGN_LEVELS.length} rooms have archived prompts.)`, 'said');
  if (session.deaths === 0) {
    p('No deaths. Not one. I am furious, impressed, and a little lonely.');
  } else {
    p(`You died ${session.deaths} ${session.deaths === 1 ? 'time' : 'times'}, and kept something from every one of them:`);
    const ledger = document.createElement('div');
    ledger.className = 'ledger';
    body.appendChild(ledger);
    const line = (text) => {
      const el = document.createElement('p');
      el.textContent = text;
      ledger.appendChild(el);
    };
    const firstByLesson = new Map();
    const repeats = [];
    const unlabeled = [];
    for (const entry of session.ledger) {
      if (!entry.lessonId) unlabeled.push(entry);
      else if (!firstByLesson.has(entry.lessonId)) firstByLesson.set(entry.lessonId, entry);
      else repeats.push(entry.n);
    }
    for (const [lessonId, entry] of firstByLesson) line(`— Death ${entry.n} · “${entry.cmd}” → ${LESSONS[lessonId].title}`);
    for (const entry of unlabeled) line(`— Death ${entry.n} · “${entry.cmd}”`);
    if (repeats.length) line(`— Death${repeats.length > 1 ? 's' : ''} ${repeats.join(', ')} · tuition, repeated`);
  }

  p(`Deaths: ${session.deaths} · Commands: ${session.commands} · Lessons: ${session.lessons.size} of ${LESSON_COUNT}`, 'said');
  const authoredWords = planWordCount(completedPlanSteps());
  const referenceWords = planWordCount(Object.values(REFERENCE_PLANS).flat());
  p(`Your ${cleared.length} saved room ${cleared.length === 1 ? 'plan used' : 'plans used'} ${authoredWords} words. A full set of four takes about ${referenceWords}. Keep every word that adds a fact, a limit, or a check. Short is not the goal. Clear is.`, 'said');
  p('The genie is meaner than any real assistant. Real ones work best the same way though. Say what you want, give them what they need to know, set the limits that matter, and check the result.');
  showVictoryActions();
  $('victory').hidden = false;
  setPlanStatus(campaignComplete
    ? 'You are out. Your four room plans are ready to copy.'
    : 'Debug room clear. Only actually cleared room prompts will be copied.');
  updateActionControls();
  saveState();
  syncModalIsolation('fresh-button');
}

function replacePlan(steps = []) {
  closeCompletions();
  planList.replaceChildren();
  for (const step of steps) addStep(step.text ?? step, step);
  while (planList.children.length < 2) addStep();
}

function freshRun() {
  try { localStorage.removeItem(STORAGE_KEY); } catch { /* storage is optional */ }
  world = newWorld(1);
  worldNeedsReplay = false;
  session.deaths = 0;
  session.commands = 0;
  session.lessons.clear();
  session.ledger.length = 0;
  session.worstAnnounced = false;
  session.attempt = 1;
  session.lastFatal = '';
  session.lastIt = null;
  session.completedPlans = emptyCompletedPlans();
  lastFatalRow = null;
  pendingLevel = null;
  campaignComplete = false;
  awaitingKey = null;
  sheetOpen = false;
  $('victory').hidden = true;
  $('lessons-sheet').hidden = true;
  $('victory-actions').hidden = true;
  syncModalIsolation();
  replacePlan();
  log('— a fresh run —', 'divider');
  render(world);
  stats();
  audio.startRoom(1, { transition: true });
  setPlanStatus('Write this room’s plan, then run it.');
  updateActionControls();
  saveState();
  focusRow(planList.firstElementChild);
}

// ── the mercy rung ─────────────────────────────────────────────────────────

function nextStep(w) {
  if (w.level === 4) {
    const reviewed = new Set(w.reviewedPrecedents ?? []);
    if (!reviewed.has('precedent-crown')) return 'examine @examples/crown.xml';
    if (!reviewed.has('precedent-fresco')) return 'examine @examples/fresco.xml';
    return 'complete @jobs/exit-latch.xml using examples @examples/crown.xml and @examples/fresco.xml';
  }
  if (w.level === 3) return '/old-vaultish open the door using @shelf/unlock-door.md';
  if (w.level === 2) {
    const hasKey = w.hero.holding.includes('warden-key');
    if (!hasKey && w.hero.zone !== 'nearside') return 'cross the chasm';
    if (!hasKey) return "take the warden's key without touching the pedestal";
    if (!w.entities.chasm.bridged && !w.hero.holding.includes('plank')) return 'take the shelf';
    if (!w.entities.chasm.bridged) return 'lay the shelf across the chasm';
    if (w.hero.zone !== 'farside') return 'cross the chasm';
    return "open the hatch with the warden's key";
  }
  if (w.entities.gnoll.alive && !w.hero.holding.includes('sword')) {
    return w.hero.zone === 'cells' ? 'go to the entrance along the west wall' : 'take the sword';
  }
  if (w.entities.gnoll.alive) return 'kill the gnoll with the sword';
  if (!w.hero.holding.includes('iron-key')) return 'take the iron key';
  return 'open the left cell with the iron key';
}

// ── command pipeline ───────────────────────────────────────────────────────

async function runCommand(raw, { fromPlan = false, sourceRow = null, transient = false } = {}) {
  if (commandInFlight || (planInFlight && !fromPlan) || awaitingKey || world.status !== 'playing') return null;
  const cmd = String(raw ?? '').trim();
  if (!cmd) return null;
  const executedLevel = world.level;
  commandInFlight = true;
  updateActionControls();

  try {
    const warp = cmd.match(/^\/songbird(?:\s+(?:level\s*)?([1234]))?\s*$/i);
    if (warp) {
      const level = Number(warp[1] ?? 1);
      world = newWorld(level);
      worldNeedsReplay = false;
      lastFatalRow = null;
      pendingLevel = null;
      campaignComplete = false;
      session.completedPlans = emptyCompletedPlans();
      replacePlan();
      log(cmd, 'you');
      log('— somewhere above, a songbird —', 'divider');
      log(INTROS[level - 1], 'genie');
      log(ROOM_GOALS[level], 'meta');
      render(world);
      stats();
      audio.startRoom(level, { transition: true });
      setPlanStatus('The songbird changed rooms. This room gets a fresh plan.');
      saveState();
      return { status: world.status, executedLevel, levelWon: false, meta: true };
    }

    session.commands += 1;
    log(cmd, 'you');

    if (/^genie,?\s*just tell me\W*$/i.test(cmd)) {
      if (session.deaths >= TIERS.mercy && sourceRow) {
        const step = nextStep(world);
        const input = sourceRow.querySelector('input');
        input.value = step;
        input.select();
        log(`Fine. I replaced this step with: '${step}'. The deaths still count. I'm keeping the deaths.`, 'genie');
        saveState();
        stats();
        return { status: world.status, executedLevel, levelWon: false, meta: true, dictated: true };
      }
      log(session.deaths >= TIERS.mercy
        ? 'Ask from a plan step so I have somewhere to write the answer.'
        : 'Tuition insufficient. Die a little more and ask again.', 'genie');
      stats();
      saveState();
      return { status: world.status, executedLevel, levelWon: false, meta: true };
    }

    const interpretation = await interpret(cmd, world);
    if (interpretation.ambiguous && !session.worstAnnounced) {
      session.worstAnnounced = true;
      log("House rule, said once: where your words leave a choice, I take the worst one they still allow. It's in my contract.", 'meta');
    }
    log(interpretation.reading, 'genie');

    // Scene clicks are deliberately informative but never become a second
    // plan/state channel. In particular, clicking an exact Gallery precedent
    // must not earn a review stamp that an archived room plan cannot replay.
    const transientReview = transient
      && interpretation.actions.some((action) => action.type === 'review');
    const result = transient
      ? { world, events: [] }
      : run(world, interpretation.actions);
    if (!transient) {
      world = result.world;
      render(world);
    }
    for (const event of result.events) {
      log(event.text, 'event');
      audio.playEvent(event);
    }
    if (transientReview) {
      log('Scene examination is look-only. Put this exact examine in this room\'s plan to earn a replayable review stamp.', 'meta');
    }

    if (interpretation.flaw && world.status !== 'won') {
      const line = interpretation.flawKind === 'evidence'
        ? `The scene already told you: ${interpretation.flaw}. — Lesson: ${LESSONS[interpretation.lessonId].title}`
        : interpretation.flawKind === 'excess'
          ? `You added context that changed the task: ${interpretation.flaw}. — Lesson: ${LESSONS[interpretation.lessonId].title}`
          : `You never said ${interpretation.flaw}. — Lesson: ${LESSONS[interpretation.lessonId].title}`;
      log(line, 'lesson');
      if (interpretation.lessonId) session.lessons.add(interpretation.lessonId);
    }
    stats();

    const status = world.status;
    const levelWon = status === 'won';
    if (status === 'dead') onDeath(cmd, interpretation, sourceRow, result.events);
    else if (!levelWon) {
      saveState();
    }
    return { status, executedLevel, levelWon, meta: false };
  } finally {
    commandInFlight = false;
    updateActionControls();
  }
}

async function replayProvenRows(rows, stopIndex) {
  const steps = rows.map((li) => ({
    text: li.querySelector('input').value,
    status: li.dataset.status ?? 'idle',
    level: li.dataset.level ? Number(li.dataset.level) : null,
  }));
  const replay = reconstructRoomPlan(world.level, steps, stopIndex);
  if (!replay.ok) return false;
  world = replay.world;
  render(world);
  return true;
}

// ── exact-handle completion ────────────────────────────────────────────────

let activeCompletionInput = null;
let activeCompletionContext = null;
let completionIndex = 0;

function closeCompletions() {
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

function selectCompletion(index) {
  const buttons = [...completionList.querySelectorAll('button')];
  if (!buttons.length) return;
  completionIndex = (index + buttons.length) % buttons.length;
  buttons.forEach((button, i) => button.setAttribute('aria-selected', String(i === completionIndex)));
  activeCompletionInput?.setAttribute('aria-activedescendant', buttons[completionIndex].id);
  buttons[completionIndex].scrollIntoView({ block: 'nearest' });
}

function acceptCompletion(index = completionIndex) {
  const button = completionList.querySelectorAll('button')[index];
  if (!button || !activeCompletionInput || !activeCompletionContext) return false;
  const result = insertCompletion(activeCompletionInput.value, activeCompletionContext, button.dataset.value);
  activeCompletionInput.value = result.value;
  activeCompletionInput.focus();
  activeCompletionInput.setSelectionRange(result.cursor, result.cursor);
  closeCompletions();
  saveState();
  return true;
}

function refreshCompletions(input) {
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
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.value = candidate;
    button.id = `promptly-completion-${index}`;
    button.textContent = candidate;
    button.setAttribute('role', 'option');
    button.addEventListener('pointerdown', (event) => event.preventDefault());
    button.addEventListener('click', () => acceptCompletion([...completionList.querySelectorAll('button')].indexOf(button)));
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

function resetPlanExecutionFrom(startIndex, orderChanged = false) {
  const rows = [...planList.children];
  for (const li of rows.slice(startIndex)) setRowStatus(li);
  lastFatalRow = rows.find((li) => li.dataset.status === 'fatal') ?? null;
  session.completedPlans[world.level] = [];
  world = newWorld(world.level);
  worldNeedsReplay = rows.slice(0, startIndex).some((li) => li.dataset.status === 'done');
  render(world);
  audio.startRoom(world.level, { transition: true });
  log(orderChanged
    ? '— plan order changed; later proof reset —'
    : '— plan proof changed; room state reset —', 'divider');
  setPlanStatus(orderChanged
    ? 'A step was inserted before recorded work. Earlier green steps will reconstruct; the changed suffix will run in order.'
    : 'A proven step changed. This room will run from the top.');
  stats();
  saveState();
}

function invalidateProvenPlan() {
  resetPlanExecutionFrom(0);
}

function renumberPlanRows() {
  [...planList.children].forEach((li, index) => {
    const input = li.querySelector('input');
    const remove = li.querySelector('button');
    const label = `step ${index + 1}`;
    input.placeholder = label;
    input.setAttribute('aria-label', label);
    remove.setAttribute('aria-label', `Remove ${label}`);
  });
}

function addStep(value = '', saved = {}) {
  if (planList.children.length >= PLAN_MAX) return null;
  const li = document.createElement('li');
  const input = document.createElement('input');
  input.type = 'text';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', 'completions');
  input.setAttribute('aria-expanded', 'false');
  input.value = String(value ?? '');

  input.addEventListener('input', () => {
    const rows = [...planList.children];
    const steps = serializePlan();
    const invalidationStart = planEditInvalidationStart(steps, rows.indexOf(li));
    if (invalidationStart != null) {
      resetPlanExecutionFrom(invalidationStart, invalidationStart > 0);
    }
    refreshCompletions(input);
    updateActionControls();
    saveState();
  });
  input.addEventListener('click', () => refreshCompletions(input));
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
      const next = li.nextElementSibling ?? addStep();
      focusRow(next);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      focusRow(li.previousElementSibling ?? li);
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      focusRow(li.nextElementSibling ?? li);
    }
  });

  const remove = document.createElement('button');
  remove.type = 'button';
  remove.textContent = '✕';
  remove.title = 'remove this step';
  remove.addEventListener('click', () => {
    const wasDone = li.dataset.status === 'done';
    li.remove();
    if (wasDone) invalidateProvenPlan();
    renumberPlanRows();
    closeCompletions();
    updateActionControls();
    saveState();
  });
  li.append(input, remove);
  planList.appendChild(li);
  renumberPlanRows();
  setRowStatus(li, saved.status ?? 'idle', saved.level ?? null, saved.checkpoint === true);
  updateActionControls();
  saveState();
  return li;
}

async function runPlan() {
  if (planInFlight || commandInFlight || awaitingKey || world.status !== 'playing') return;
  const rows = [...planList.children];
  if (!rows.some((li) => li.querySelector('input').value.trim())) return;
  closeCompletions();
  planInFlight = true;
  updateActionControls();

  try {
    for (const li of rows) li.classList.remove('active');
    let startIndex = rows.findIndex((li) => li.dataset.status === 'fatal' && Number(li.dataset.level) === world.level);
    if (startIndex < 0) startIndex = rows.findIndex((li) => li.dataset.status !== 'done' && li.querySelector('input').value.trim());
    const allDoneStop = startIndex < 0
      ? rows.findLastIndex((li) => li.dataset.status === 'done' && Number(li.dataset.level) === world.level) + 1
      : startIndex;
    if (startIndex < 0 && allDoneStop <= 0) return;

    // The room state used by a plan must be derivable from that plan alone.
    // Rebuild before every run, then silently replay only its proven rows; this
    // discards transient scene examinations and any other ambient state.
    world = newWorld(world.level);
    const replayed = await replayProvenRows(rows, allDoneStop);
    if (!replayed) {
      invalidateProvenPlan();
      log('The saved proof no longer reconstructs this room. We start from the top.', 'meta');
      return;
    }
    worldNeedsReplay = false;

    if (startIndex < 0) {
      setPlanStatus('Saved green steps reconstructed. Add the next step to continue.');
      saveState();
      return;
    }

    log(`— room ${world.level} prompt —`, 'divider');
    log(`SYSTEM: ${SYSTEM_LINE}`, 'meta');
    setPlanStatus(startIndex > 0 ? `Running from step ${startIndex + 1}.` : 'Running from step 1.');

    for (let index = startIndex; index < rows.length; index += 1) {
      const li = rows[index];
      if (li.dataset.status === 'done') continue;
      const cmd = li.querySelector('input').value.trim();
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
        lastFatalRow = li;
        saveState();
        break;
      }

      setRowStatus(li, 'done', result.executedLevel, result.levelWon);
      saveState();
      if (result.levelWon) {
        archiveRoomPlan(result.executedLevel, rows, index);
        saveState();
        if (result.executedLevel === 1) onRoomOneWin();
        else if (result.executedLevel === 2) onVaultWin();
        else if (result.executedLevel === 3) onLibraryWin();
        else onVictory();
        break;
      }
      await settleScene();
    }
  } finally {
    planInFlight = false;
    updateActionControls();
  }
}

// ── victory artifacts ──────────────────────────────────────────────────────

function renderLessonsSheet() {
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

let sheetReturnFocus = null;

function openLessonsSheet() {
  renderLessonsSheet();
  sheetReturnFocus = document.activeElement;
  sheetOpen = true;
  $('lessons-sheet').hidden = false;
  syncModalIsolation('close-lessons');
}

function closeLessonsSheet() {
  sheetOpen = false;
  $('lessons-sheet').hidden = true;
  syncModalIsolation();
  const target = sheetReturnFocus?.isConnected ? sheetReturnFocus : $('all-lessons');
  sheetReturnFocus = null;
  target.focus();
}

async function copyWinningPlan() {
  const blocks = CAMPAIGN_LEVELS
    .filter((level) => session.completedPlans[level]?.length)
    .map((level) => [
      `LEVEL ${level} — ${ROOM_NAMES[level]}`,
      `SYSTEM: ${SYSTEM_LINE}`,
      ...session.completedPlans[level].map((step, index) => `${index + 1}. ${step}`),
    ].join('\n'));
  const text = blocks.join('\n\n');
  let copied = false;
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
  $('copy-plan').textContent = copied ? 'copied!' : 'copy unavailable';
}

// ── event wiring and boot ──────────────────────────────────────────────────

$('plan-add').addEventListener('click', () => focusRow(addStep()));
$('plan-run').addEventListener('click', () => {
  void audio.unlock();
  void runPlan();
});
$('all-lessons').addEventListener('click', openLessonsSheet);
$('close-lessons').addEventListener('click', closeLessonsSheet);
$('copy-plan').addEventListener('click', () => void copyWinningPlan());
$('retry-button').addEventListener('click', () => resetAfterDeath());
$('deeper-button').addEventListener('click', () => enterLevel(pendingLevel ?? Math.min(4, world.level + 1)));
$('fresh-button').addEventListener('click', freshRun);

function examineSceneNoun(rawNoun) {
  const noun = String(rawNoun ?? '').trim();
  if (!noun) return;
  void audio.unlock();
  void runCommand(`examine ${noun}`, { transient: true });
}

$('scene').addEventListener('promptly:examine', (event) => {
  examineSceneNoun(event.detail?.noun);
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
  if (event.target.closest?.('button, input, textarea, select, a')
      && ['Enter', ' '].includes(event.key)) return;
  if (event.ctrlKey || event.metaKey || event.altKey) return;
  if (event.key.length > 1 && !['Enter', 'Escape'].includes(event.key)) return;
  event.preventDefault();
  if (awaitingKey === 'death') {
    const typed = event.key.length === 1 && event.key !== ' ' ? event.key : '';
    resetAfterDeath(typed);
  } else if (awaitingKey === 'interstitial') {
    enterLevel(pendingLevel ?? Math.min(4, world.level + 1));
  } else {
    freshRun();
  }
}, { capture: true });

document.addEventListener('pointerdown', (event) => {
  if (sheetOpen) {
    if (!event.target.closest('#lessons-sheet .card')) closeLessonsSheet();
    return;
  }
  if (!awaitingKey || event.target.closest('.card')) return;
  event.preventDefault();
  if (awaitingKey === 'death') resetAfterDeath();
  else if (awaitingKey === 'interstitial') enterLevel(pendingLevel ?? Math.min(4, world.level + 1));
  else freshRun();
});

window.addEventListener('pagehide', (event) => {
  saveState();
  if (!event.persisted) void audio.teardown();
});
window.addEventListener('pageshow', (event) => {
  if (!event.persisted) return;
  audio.startRoom(world.level);
  updateMuteButton();
});

replacePlan(restoredPlan);
storageReady = true;
stats();
render(world);
audio.startRoom(world.level);
updateMuteButton();
if (restored.victory) {
  log('— victory restored —', 'divider');
  log(INTRO_4, 'genie');
  onVictory();
} else if (restoredRaw) {
  log(`— restored at room ${world.level} —`, 'divider');
  log(INTROS[world.level - 1], 'genie');
  if (restored.pendingLevel) {
    setPlanStatus('The prior room prompt is archived. Write a fresh plan for this room.');
  } else {
    setPlanStatus([...planList.children].some((li) => li.dataset.status === 'fatal')
      ? 'Saved red step restored. Green steps will reconstruct silently.'
      : 'Saved room plan restored.');
  }
} else {
  log(INTRO, 'genie');
  log('Free Pip.', 'meta');
  setPlanStatus('Write this room’s plan, then run it.');
}
updateActionControls();
if (!awaitingKey) focusRow(firstRunnableRow() ?? planList.firstElementChild);
