// main.js — wiring and the retry loop. Owns the session object (deaths, history,
// hint tiers, ledger) outside WorldState. No exports.

import { newWorld } from './world.js';
import { interpret } from './interpret.js';
import { run } from './engine.js';
import { render, log } from './render.js';
import { LESSONS } from './rules.js';

const $ = (id) => document.getElementById(id);
const input = $('command');
const form = $('cmd');

let world = newWorld(1);
const TIERS = { replay: 3, card: 6, template: 9, mercy: 12 };
const session = {
  deaths: 0, commands: 0, lessons: new Set(), ledger: [],
  history: [], histIdx: 0, draft: '', worstAnnounced: false, attempt: 1,
  lastFatal: '', lastIt: null,
};
let awaitingKey = null; // 'death' | 'victory' | null

const INTRO = 'I am the genie in the walls, and your hero does exactly what you type — to the letter, and not a letter more. Where your words leave a choice, I make it, and I have terrible taste. Everything you need is already in view: two cells, two keys, one sword, and one large disagreement in the middle of the room. Speak plainly, speak completely, and Pip walks free.';
const INTRO_2 = "Deeper, then. The vault. One way out, several ways to stop mattering. The warden is dead, and delighted to help. Everything you need is drawn — and so is everything you don't.";
const INTRO_3 = 'The library. Everything ever said, filed exactly once. The scrolls are older than gentleness and will not be carried. The catalog deals exact paths, free. The librarian is dead, helpful, and lonely. Doors here open for words — cited by path, invoked by rider.';
const LESSON_COUNT = Object.keys(LESSONS).length;

function stats() {
  $('stats').textContent = `Deaths ${session.deaths} · Commands ${session.commands} · Lessons ${session.lessons.size} of ${LESSON_COUNT}`;
}

// ── death card and the any-key retry ────────────────────────────────────────

function showDeathCard(cmd, it) {
  const lines = $('dc-lines');
  lines.replaceChildren();
  const p = (cls) => { const el = document.createElement('p'); el.className = cls; lines.appendChild(el); return el; };
  p('said').textContent = `You said: “${cmd}”`;
  p('heard').textContent = `I heard: ${it.reading}`;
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
  const hint = () => { const el = document.createElement('p'); el.className = 'hint'; box.appendChild(el); return el; };
  const L = it.lessonId ? LESSONS[it.lessonId] : null;

  if (session.deaths >= TIERS.replay) {
    const el = hint();
    el.append("Let's read that back together. The wiggle room is underlined: ");
    if (it.flawSpan) {
      const [s, e] = it.flawSpan;
      const u = document.createElement('u');
      u.textContent = cmd.slice(s, e);
      el.append(cmd.slice(0, s), u, cmd.slice(e));
    } else {
      const u = document.createElement('u');
      u.textContent = cmd;
      el.append(u);
    }
  }
  if (session.deaths >= TIERS.card && L) {
    const el = hint();
    const tag = document.createElement('span');
    tag.className = 'tag';
    tag.textContent = L.card;
    el.append(tag, ` — ${L.cardLine}`);
  }
  if (session.deaths >= TIERS.template && L) {
    hint().textContent = `Try a wish shaped like this: '${L.template}'. You supply the nouns. I supply the obedience.`;
  }
  if (session.deaths >= TIERS.mercy) {
    hint().textContent = "You have paid enough tuition. Type 'genie, just tell me' and I will dictate this one step, word for word. The deaths still count. I'm keeping the deaths.";
  }
}

function onDeath(cmd, it) {
  session.deaths += 1;
  session.ledger.push({ n: session.deaths, cmd, lessonId: it.lessonId });
  if (it.lessonId) session.lessons.add(it.lessonId);
  session.lastFatal = cmd;
  session.lastIt = it;
  stats();
  showDeathCard(cmd, it);
  awaitingKey = 'death';
  input.blur(); // nothing types under the card; the first real key lands in the reset
}

function resetAfterDeath() {
  world = newWorld(world.level); // full reset of the current room, same frame
  render(world);
  $('deathcard').hidden = true;
  awaitingKey = null;
  session.attempt += 1;
  log(`— attempt ${session.attempt} —`, 'divider');
  input.value = session.lastFatal; // fatal command pre-filled and selected
  input.focus();
  input.select();
}

// ── the level drops, and victory ────────────────────────────────────────────

function showInterstitial(title, said, body, heard) {
  $('i-title').textContent = title;
  $('i-said').textContent = said;
  $('i-body').textContent = body;
  $('i-heard').textContent = heard;
  awaitingKey = 'interstitial';
  input.blur();
  $('interstitial').hidden = false;
}

function onRoomOneWin() {
  showInterstitial('Pip is free.',
    '(The floor beneath you has opinions.)',
    "It opens. You fall — past Pip's thanks, into the vault below.",
    'The fall keeps your pockets honest.');
}

function onVaultWin() {
  showInterstitial('The hatch opens.',
    '(The ladder has been waiting longer than you have.)',
    'Down again — past rungs worn smooth, into a room that smells of dust and patience. Shelves. Endless shelves.',
    'The library keeps what the vault only guarded.');
}

function enterVault() {
  $('interstitial').hidden = true;
  awaitingKey = null;
  world = newWorld(2);
  log('— the vault —', 'divider');
  log(INTRO_2, 'genie');
  log('Find the way out.', 'meta');
  render(world);
  stats();
  input.value = '';
  input.focus();
}

function enterLibrary() {
  $('interstitial').hidden = true;
  awaitingKey = null;
  world = newWorld(3);
  log('— the library —', 'divider');
  log(INTRO_3, 'genie');
  log('Say the way out.', 'meta');
  render(world);
  stats();
  input.value = '';
  input.focus();
}

function onVictory() {
  awaitingKey = 'victory';
  input.blur();
  const body = $('v-body');
  body.replaceChildren();
  const p = (text, cls = '') => { const el = document.createElement('p'); el.className = cls; el.textContent = text; body.appendChild(el); return el; };

  p('(Somewhere above, Pip waves. Somewhere below, two ghosts wave back.)', 'said');

  if (session.deaths === 0) {
    p('No deaths. Not one. I am furious, and impressed, and a little lonely.');
  } else {
    p(`You died ${session.deaths} ${session.deaths === 1 ? 'time' : 'times'}, and kept something from every one of them:`);
    const ledger = document.createElement('div');
    ledger.className = 'ledger';
    body.appendChild(ledger);
    const line = (text) => { const el = document.createElement('p'); el.textContent = text; ledger.appendChild(el); };
    const firstByLesson = new Map();
    const repeats = [];
    const unlabeled = [];
    for (const en of session.ledger) {
      if (!en.lessonId) unlabeled.push(en);
      else if (!firstByLesson.has(en.lessonId)) firstByLesson.set(en.lessonId, en);
      else repeats.push(en.n);
    }
    for (const [lid, en] of firstByLesson) line(`— Death ${en.n} · “${en.cmd}” → ${LESSONS[lid].title}`);
    for (const en of unlabeled) line(`— Death ${en.n} · “${en.cmd}”`);
    if (repeats.length) line(`— Death${repeats.length > 1 ? 's' : ''} ${repeats.join(', ')} · tuition, repeated`);
  }

  p(`Deaths: ${session.deaths} · Commands: ${session.commands} · Lessons: ${session.lessons.size} of ${LESSON_COUNT}`, 'said');
  if (session.commands === 1) {
    p('One wish. One perfect, paranoid, fully qualified wish. You have understood everything I stand against.');
  }
  p('Somewhere out there, a language model is reading your prompts exactly this generously. Choose your words.');
  $('victory').hidden = false;
}

function freshRun() {
  world = newWorld(1);
  session.deaths = 0; session.commands = 0; session.lessons.clear();
  session.ledger.length = 0; session.history.length = 0; session.histIdx = 0; session.draft = '';
  session.worstAnnounced = false; session.attempt = 1;
  session.lastFatal = ''; session.lastIt = null;
  $('victory').hidden = true;
  awaitingKey = null;
  log('— a fresh run —', 'divider');
  render(world);
  stats();
  input.value = '';
  input.focus();
}

// ── the mercy rung ──────────────────────────────────────────────────────────

function nextStep(w) {
  if (w.level === 3) {
    return '/old-vaultish open the door using @shelf/unlock-door.md';
  }
  if (w.level === 2) {
    const hasKey = w.hero.holding.includes('warden-key');
    if (!hasKey && w.hero.zone !== 'nearside') return 'cross the chasm'; // back for the key; the crossing is laid
    if (!hasKey) return "take the warden's key without touching the pedestal";
    if (!w.entities.chasm.bridged && !w.hero.holding.includes('plank')) return 'take the shelf';
    if (!w.entities.chasm.bridged) return 'lay the shelf across the chasm';
    if (w.hero.zone !== 'farside') return 'cross the chasm';
    return 'open the hatch'; // never dictated keyless — forcing the grate is fatal
  }
  if (w.entities.gnoll.alive && !w.hero.holding.includes('sword')) {
    // dictating a walk through the reach would be death by mercy
    return w.hero.zone === 'cells' ? 'go to the entrance along the west wall' : 'take the sword';
  }
  if (w.entities.gnoll.alive) return 'kill the gnoll with the sword';
  if (!w.hero.holding.includes('iron-key')) return 'take the iron key';
  return 'open the left cell';
}

// ── input wiring ────────────────────────────────────────────────────────────

/** One command through the whole pipeline — typed or read off the plan. */
async function runCommand(raw) {
  if (awaitingKey || world.status !== 'playing') return;
  const cmd = String(raw ?? '').trim();
  if (!cmd) return;

  // The songbird flies between floors; walls do not apply to it. Undocumented
  // on purpose — no card, no help line, no hint. You found it here. Hello.
  const warp = cmd.match(/^\/songbird(?:\s+(?:level\s*)?([123]))?\s*$/i);
  if (warp) {
    const lvl = Number(warp[1] ?? 1);
    world = newWorld(lvl);
    log(cmd, 'you');
    log('— somewhere above, a songbird —', 'divider');
    log([INTRO, INTRO_2, INTRO_3][lvl - 1], 'genie');
    log(lvl === 1 ? 'Free Pip.' : lvl === 2 ? 'Find the way out.' : 'Say the way out.', 'meta');
    render(world);
    stats();
    input.value = '';
    return;
  }

  session.commands += 1;
  session.history.push(cmd);
  session.histIdx = session.history.length;
  session.draft = '';
  log(cmd, 'you');

  if (/^genie,?\s*just tell me\W*$/i.test(cmd)) {
    if (session.deaths >= TIERS.mercy) {
      const step = nextStep(world);
      log(`Fine. Type this, exactly: '${step}'. The deaths still count. I'm keeping the deaths.`, 'genie');
      input.value = step;
      input.select();
    } else {
      log('Tuition insufficient. Die a little more and ask again.', 'genie');
    }
    stats();
    return;
  }

  const it = await interpret(cmd, world); // the seam: sync today, ready for async
  if (it.ambiguous && !session.worstAnnounced) {
    session.worstAnnounced = true;
    log("House rule, said once: where your words leave a choice, I take the worst one they still allow. It's in my contract.", 'meta');
  }
  log(it.reading, 'genie');

  const res = run(world, it.actions);
  world = res.world;
  render(world);
  for (const ev of res.events) log(ev.text, 'event');

  if (it.flaw && world.status !== 'won') {
    const line = it.flawKind === 'evidence'
      ? `The scene already told you: ${it.flaw}. — Lesson: ${LESSONS[it.lessonId].title}`
      : it.flawKind === 'excess'
        ? `You said one word too many: ${it.flaw}. — Lesson: ${LESSONS[it.lessonId].title}`
        : `You never said ${it.flaw}. — Lesson: ${LESSONS[it.lessonId].title}`;
    log(line, 'lesson');
    if (it.lessonId) session.lessons.add(it.lessonId);
  }
  stats();

  if (world.status === 'dead') onDeath(cmd, it);
  else if (world.status === 'won') {
    if (world.level === 1) onRoomOneWin();
    else if (world.level === 2) onVaultWin();
    else onVictory();
  }
}

form.addEventListener('submit', (e) => {
  e.preventDefault();
  const cmd = input.value;
  if (!awaitingKey && world.status === 'playing') input.value = '';
  runCommand(cmd);
});

// ── the plan: up to ten steps, run top to bottom, kept through deaths ──────

const planList = $('plan-steps');
const PLAN_MAX = 10;

function updatePlanButtons() {
  $('plan-add').disabled = planList.children.length >= PLAN_MAX;
}

function addStep(value = '') {
  if (planList.children.length >= PLAN_MAX) return null;
  const li = document.createElement('li');
  const inp = document.createElement('input');
  inp.type = 'text';
  inp.placeholder = `step ${planList.children.length + 1}`;
  inp.value = value;
  inp.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const next = li.nextElementSibling?.querySelector('input') ?? addStep()?.querySelector('input');
    next?.focus();
  });
  const del = document.createElement('button');
  del.type = 'button';
  del.textContent = '✕';
  del.title = 'remove this step';
  del.addEventListener('click', () => { li.remove(); updatePlanButtons(); });
  li.append(inp, del);
  planList.appendChild(li);
  updatePlanButtons();
  return li;
}

async function runPlan() {
  if (awaitingKey || world.status !== 'playing') return;
  const rows = [...planList.children].filter((li) => li.querySelector('input').value.trim());
  if (!rows.length) return;
  for (const li of planList.children) li.classList.remove('active', 'done', 'fatal');
  log('— the plan, as written —', 'divider');
  for (const li of rows) {
    if (awaitingKey || world.status !== 'playing') break;
    li.classList.add('active');
    li.scrollIntoView({ block: 'nearest' });
    await runCommand(li.querySelector('input').value);
    await new Promise((r) => setTimeout(r, 550));
    li.classList.remove('active');
    li.classList.add(world.status === 'dead' ? 'fatal' : 'done');
  }
}

$('plan-add').addEventListener('click', () => addStep()?.querySelector('input').focus());
$('plan-run').addEventListener('click', runPlan);
addStep();
addStep();

input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.repeat) { e.preventDefault(); return; } // a held Enter submits once
  if (e.key === 'ArrowUp') {
    if (session.histIdx > 0) {
      if (session.histIdx === session.history.length) session.draft = input.value; // stash the draft
      session.histIdx -= 1;
      input.value = session.history[session.histIdx] ?? '';
    }
    e.preventDefault();
  } else if (e.key === 'ArrowDown') {
    if (session.histIdx < session.history.length) {
      session.histIdx += 1;
      input.value = session.histIdx === session.history.length ? session.draft : session.history[session.histIdx];
    }
    e.preventDefault();
  }
});

document.addEventListener('keydown', (e) => {
  if (!awaitingKey) return;
  if (e.repeat) return; // a held key is one key
  if (e.ctrlKey || e.metaKey || e.altKey) return; // browser and OS shortcuts pass through
  if (e.key.length > 1 && !['Enter', 'Escape', 'Tab'].includes(e.key)) return; // bare modifiers, F-keys, arrows
  if (e.key.length > 1 || e.key === ' ') e.preventDefault(); // only a typed letter may replace the prefill
  if (awaitingKey === 'death') resetAfterDeath(); // same-frame; a typed character replaces the selection
  else if (awaitingKey === 'interstitial') (world.level === 1 ? enterVault : enterLibrary)();
  else freshRun();
});

// Touch and mouse players get the same one-press retry — outside the card,
// so its text stays selectable.
document.addEventListener('pointerdown', (e) => {
  if (!awaitingKey) return;
  if (e.target.closest('.card')) return;
  e.preventDefault(); // keep focus on the input the reset just selected
  if (awaitingKey === 'death') resetAfterDeath();
  else if (awaitingKey === 'interstitial') (world.level === 1 ? enterVault : enterLibrary)();
  else freshRun();
});

// ── boot ────────────────────────────────────────────────────────────────────

render(world);
log(INTRO, 'genie');
log('Free Pip.', 'meta');
stats();
input.focus();
