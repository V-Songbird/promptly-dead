// interpret.js — the genie. interpret(command, world) → Interpretation.
// Pure, deterministic, total: never throws, never mutates its input.
// Pipeline per DESIGN.md sections 3 and 8: normalize → clause split → verb
// classing → noun resolution → qualifier slots → pruning → ordered first-match
// over the level's RULES → per-level fallbacks.

import {
  movesTo, findByAlias, pathEntry, worstChoice, levelData, ROOM_GOALS, ROOM_VERBS, TRAP_NOUNS, ZONE_LABELS,
} from './world.js';
import { run } from './engine.js';
import {
  ANTIC_VERBS, GALLERY_VERDICTS, RULES_BY_LEVEL, andList, anticBeat, galleryPairFields, galleryPairKey, judgeGalleryAnswer,
} from './rules.js';

// ── verb data ───────────────────────────────────────────────────────────────
const VERB_CLASSES = {
  attack: ['attack', 'kill', 'hit', 'fight', 'strike', 'stab', 'slay', 'punch', 'smite', 'slash', 'murder',
    'swing', 'swing at', 'chop', 'smash', 'bash', 'whack', 'cut', 'behead', 'skewer', 'clobber', 'wallop'],
  take: ['take', 'grab', 'get', 'pick up', 'pick', 'steal', 'loot', 'fetch', 'collect', 'snatch', 'pry', 'remove', 'detach', 'unhook', 'unmount',
    'acquire', 'obtain', 'retrieve', 'pocket', 'seize', 'swipe', 'nab', 'claim', 'yank', 'pluck', 'gather', 'lift', 'wield', 'equip', 'draw'],
  open: ['open', 'unlock', 'use', 'unlatch', 'unbolt', 'unseal', 'unfasten', 'crack', 'force'],
  move: ['go', 'walk', 'head', 'approach', 'enter', 'move', 'stroll', 'march', 'cross', 'run', 'flee', 'sneak', 'tiptoe', 'creep', 'jump', 'leap', 'vault', 'hop', 'climb',
    'travel', 'proceed', 'advance', 'step', 'stride', 'dash', 'wander', 'scurry', 'slip', 'return', 'retreat', 'amble', 'saunter'],
  talk: ['talk', 'say', 'ask', 'tell', 'greet', 'speak', 'shout', 'yell', 'chat', 'call',
    'question', 'query', 'whisper', 'address', 'converse'],
  meta: ['look', 'examine', 'help', 'hint', 'inventory', 'where', 'what', 'read', 'inspect', 'check',
    'study', 'observe', 'view', 'peek', 'peer', 'search', 'scan', 'investigate', 'survey',
    'recite', 'chant', 'incant', 'pronounce', 'cast', 'invoke', 'utter'],
  wait: ['wait', 'rest', 'stand', 'stay', 'do nothing', 'pause', 'linger', 'idle', 'loiter'],
  goal: ['free', 'rescue', 'save', 'liberate', 'release', 'handle', 'find', 'escape', 'leave', 'exit', 'get out'],
  hide: ['hide', 'crouch', 'duck', 'cower', 'take cover'],
  put: ['put', 'lay', 'place', 'set', 'feed', 'give', 'drop', 'insert', 'lean', 'throw',
    'position', 'deposit', 'balance', 'span', 'toss', 'shove', 'wedge', 'prop'],
  copy: ['copy', 'transcribe', 'scribe', 'inscribe', 'jot', 'duplicate', 'trace'],
  // Everything the genie will humor and never act on. The vocabulary lives in
  // rules.js beside the beats, so one table decides both what is heard and
  // what is said back. No antic ever produces an action.
  antic: Object.values(ANTIC_VERBS).flat(),
};
const SHOUT_VERBS = ['shout', 'yell', 'call'];
const CLASS_OF = {};
for (const [cls, verbs] of Object.entries(VERB_CLASSES)) for (const v of verbs) CLASS_OF[v] = cls;

// The room you are standing in answers for itself. Reciting the cell block's
// twelve verbs in the Stacks names none of the verbs that can solve it, and it
// is recited exactly when the player is already lost.
const knownVerbs = (world) => ROOM_VERBS[world.level] ?? ROOM_VERBS[1];

const ALL_NOUNS = ['everything', 'all', 'everyone'];

const held = (w, id) => w.hero.holding.includes(id);
const alive = (w) => !!w.entities.gnoll?.alive;

// ── small helpers ───────────────────────────────────────────────────────────
function normalize(cmd) {
  let s = String(cmd ?? '').toLowerCase();
  s = s.replace(/[!?:"“”]+/g, ' ');
  s = s.replace(/\.(?![a-z0-9])/g, ' '); // sentence dots go; dots inside @paths (unlock-door.md) stay
  s = s.replace(/\b(?:please|kindly|would you|could you|can you|will you|i want you to|i'd like you to|i would like you to|go ahead and|go and|just|now|i want to|i'd like to|i would like to|i wish to|let's|lets|let me|we should|you should|try to|attempt to)\b/g, ' ');
  // 'talk with the warden' names who you are addressing. Everywhere else `with`
  // introduces an instrument, so leaving this alone read the warden as a tool
  // and left the command with no one to talk to.
  s = s.replace(/\b(talk|speak|chat|converse|gossip)\s+with\b/g, '$1 to');
  return s.replace(/\s+/g, ' ').trim();
}

const ADVERBS = new Set(['carefully', 'quietly', 'slowly', 'gently', 'cautiously', 'bravely', 'quickly', 'silently', 'very']);
// One list decides both what gets stripped and what gets its teaching beat.
// Two lists meant 'carefully' was answered and 'quickly' was silently ignored.
const ADVERB_RE = new RegExp(`\\b(${[...ADVERBS].join('|')})\\b`);

function leadVerb(text) {
  const words = text.split(' ');
  while (words.length > 1 && ADVERBS.has(words[0])) words.shift();
  // 'go grab the key': a leading 'go' before another class's verb is an auxiliary
  if (words[0] === 'go' && words.length > 2 && CLASS_OF[words[1]] && CLASS_OF[words[1]] !== 'move') words.shift();
  const two = words.slice(0, 2).join(' ');
  if (CLASS_OF[two]) return { verb: two, cls: CLASS_OF[two], rest: words.slice(2).join(' ') };
  if (CLASS_OF[words[0]]) return { verb: words[0], cls: CLASS_OF[words[0]], rest: words.slice(1).join(' ') };
  return null;
}

function splitClauses(s) {
  const clauses = [];
  for (let part of s.split(/,|;| and | then /)) {
    part = part.trim();
    if (!part) continue;
    const lead = part.replace(/^(?:and |then |first |next |after that |afterwards |finally |now )+/, '');
    if (clauses.length && !leadVerb(lead)) clauses[clauses.length - 1] += ' and ' + part;
    else clauses.push(lead);
  }
  // 'with the sword, kill the gnoll': a leading instrument fragment rides the
  // clause that follows it
  if (clauses.length > 1 && !leadVerb(clauses[0]) && /^(?:with|using) /.test(clauses[0])) {
    clauses[1] = `${clauses[1]} ${clauses[0]}`;
    clauses.shift();
  }
  return clauses;
}

function extractSlots(text, world, cls = null) {
  const cfg = levelData(world);
  const slots = { instrument: null, via: null, avoid: false, avoidMode: null, avoidNouns: null, distance: null, exclusion: null, locative: null, requireDead: false };
  let t = ' ' + text + ' ';

  const precond = /\b(?:once|when|after) the (?:gnoll|monster|beast|it) is (?:dead|slain|killed)\b/;
  if (precond.test(t)) { slots.requireDead = true; t = t.replace(precond, ' '); }

  for (const v of cfg.viaWords) {
    if (v.re.test(t)) { slots.via = v.via; t = t.replace(v.re, ' '); break; }
  }

  // Prohibitions: a level hazard noun plus an avoidance phrase; strip from the keyword on.
  // 'without touching X' constrains the METHOD (careful); 'staying away from X'
  // constrains the TERRITORY (prunes everything at X).
  const prohibRe = /\b(?:stay(?:ing)?|keep(?:ing)?) (?:out of|away from|clear of|off)\b|\bwithout (?:entering|going|stepping|crossing|touching|grazing|disturbing|using)\b|\bavoid(?:ing)?\b|\bnever enter(?:ing)?\b|\bdo(?:n't| not) (?:enter|touch|use)\b|\bsteering clear\b/;
  const pm = prohibRe.exec(t);
  if (pm) {
    const tail = t.slice(pm.index);
    if (cfg.hazardTail.test(tail)) {
      slots.avoid = true;
      slots.avoidMode = /touch|graz|disturb/.test(pm[0]) ? 'touch' : 'distance';
      slots.avoidNouns = tail;
      t = t.slice(0, pm.index) + ' ';
    }
  }

  // Purpose clauses — 'take the sword to kill the gnoll' — state why, not
  // what. The stated reason is acknowledged and not billed; only the direct
  // object is. (Put keeps its 'to', which is a place there, not a purpose.)
  if (cls !== 'put') {
    const pv = t.match(/\s(?:in order to|so that|so as to|to)\s+([a-z']+(?: up)?)\b/);
    if (pv && t.slice(0, pv.index).trim()) {
      const pcls = CLASS_OF[pv[1]] ?? CLASS_OF[pv[1].split(' ')[0]];
      if (pcls && ['attack', 'open', 'take', 'goal'].includes(pcls)) {
        t = t.slice(0, pv.index) + ' ';
      }
    }
  }

  // Exclusions: connectives plus negated descriptions ("that isn't golden", "non-golden").
  const exRe = /\b(?:except|but not|excluding|apart from)\b/;
  const em = exRe.exec(t);
  if (em) { slots.exclusion = t.slice(em.index).replace(exRe, '').trim(); t = t.slice(0, em.index) + ' '; }
  const neg = t.match(/\b(?:that (?:isn't|is not|ain't)|which (?:isn't|is not)|not the|other than the|non-)\s*([a-z][a-z ]*?)(?:\s+one)?\s*$/);
  if (neg) {
    slots.exclusion = ((slots.exclusion ?? '') + ' ' + neg[1]).trim();
    t = t.replace(neg[0], ' ');
  }

  // Locative: "from/off the board" pins referents to what actually sits there.
  const loc = t.match(/\b(?:from|off) the ([a-z][a-z ]*?)(?= with | using |,|$)/);
  if (loc && !/\bhere\b/.test(loc[1])) { slots.locative = loc[1].trim(); t = t.replace(loc[0], ' '); }

  const distRe = /\bfrom (?:here|where (?:i|you) (?:stand|am|are)|a distance|afar)\b|\bat a distance\b/;
  if (distRe.test(t)) { slots.distance = 'here'; t = t.replace(distRe, ' '); }

  const wi = Math.max(t.lastIndexOf(' with '), t.lastIndexOf(' using '));
  if (wi >= 0) {
    const phrase = t.slice(wi).replace(/^ (?:with|using) /, '').trim().replace(/^(?:the|my|a|his|your) /, '');
    if (phrase && !/ in (?:it|there)$| inside$/.test(phrase)) {
      slots.instrument = phrase;
      t = t.slice(0, wi) + ' ';
    }
  }

  return { slots, stripped: t.replace(/\s+/g, ' ').trim() };
}

function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

/** Longest-alias-first scan; returns matches in reading order, non-overlapping. */
function scanNouns(world, text) {
  const cfg = levelData(world);
  const byAlias = new Map();
  for (const e of Object.values(world.entities)) {
    for (const a of e.aliases) if (!byAlias.has(a)) byAlias.set(a, findByAlias(world, a));
  }
  const keys = [
    ...[...byAlias.keys()].map((a) => ({ alias: a, kind: 'entity' })),
    ...Object.keys(cfg.zoneNouns).map((a) => ({ alias: a, kind: 'zone' })),
    ...ALL_NOUNS.map((a) => ({ alias: a, kind: 'all' })),
  ].sort((x, y) => y.alias.length - x.alias.length);

  const claimed = [];
  const found = [];
  for (const k of keys) {
    const re = new RegExp(`\\b${escapeRe(k.alias)}\\b`, 'g');
    let m;
    while ((m = re.exec(text))) {
      const [s, e] = [m.index, m.index + k.alias.length];
      if (claimed.some(([cs, ce]) => s < ce && e > cs)) continue;
      claimed.push([s, e]);
      found.push({
        alias: k.alias, kind: k.kind, index: s,
        ids: k.kind === 'entity' ? byAlias.get(k.alias) : [],
        zone: k.kind === 'zone' ? cfg.zoneNouns[k.alias] : null,
      });
    }
  }
  return found.sort((a, b) => a.index - b.index);
}

const STOPWORDS = new Set(['the', 'a', 'an', 'to', 'at', 'on', 'in', 'into', 'of', 'from', 'up', 'out', 'around', 'away', 'over', 'back', 'past', 'by', 'for', 'me', 'my', 'room', 'that', 'this', 'there', 'here', 'again', 'across', 'it', 'with', 'using', 'via', 'along']);

function leftoverNoun(text, nouns) {
  let t = text;
  for (const n of nouns) t = t.replace(new RegExp(`\\b${escapeRe(n.alias)}\\b`), ' ');
  const words = t.split(/[^a-z']+/).filter((w) => w && !STOPWORDS.has(w) && !CLASS_OF[w]);
  return words[0] ?? null;
}

const FIZZLE_TAIL = ' Look around. Everything you need is drawn.';

// Level 4 has a deliberately narrow grammar: exact record review and one
// structured commission submission. It never tokenizes text inside records.
const GALLERY_PATH_RE = /@[a-z0-9/_.-]+/g;

function galleryResult({ actions = [], reading, flaw = null, lessonId = null, flawKind = null, fizzle: fizzled = false, antic = false }) {
  return {
    actions, reading, flaw, lessonId, flawKind,
    flawSpan: null, ambiguous: false, antic,
    ...(fizzled ? { fizzle: true } : {}),
  };
}

function valeAnswer(topic) {
  if (/field|keep|shape|clip|format|type|how|say|word|step/.test(topic)) {
    return 'Vale taps the clips: "Three little steps, darling. clip @jobs/exit-latch.xml. Then clip @examples/crown.xml and @examples/fresco.xml. Then hang the answer keeping subject and boundary. Look at the Frame in between; it will tell you what it is holding. In one breath, if you must: do @jobs/exit-latch.xml like @examples/crown.xml and @examples/fresco.xml, keeping subject and boundary. I check the shape, never the choice."';
  }
  if (/example|precedent|record|quality|which|best|good/.test(topic)) {
    return 'Vale waves the stamp: "Two clips, two different examples, both read first. Whether they fit, whether they clash, whether they drag something along with them: all yours. I check names and tags."';
  }
  if (/exit|door|commission|job|latch|way out/.test(topic)) {
    return 'Vale points to @jobs/exit-latch.xml: "It asks for a subject and a boundary. Keep both. Keep neither more nor less. If the Frame accepts your answer, the doors open by themselves. The loose latch is labelled for a reason."';
  }
  return 'Vale bows over the registry: "Ask me how to type it, which fields the Frame keeps, about the examples, or about the way out. I check the shape, darling, never the choice."';
}

// The Frame's field clips, in the player's words. Vale certifies a clip exists;
// whether you should want it is never his department.
const GALLERY_FIELD_WORDS = {
  subject: 'subject', boundary: 'boundary', limit: 'boundary', after: 'after',
};
const GALLERY_FIELD_NOISE = new Set(['the', 'a', 'an', 'its', 'it', 'only', 'just', 'both', 'field', 'fields']);

function parseGalleryFields(text) {
  const words = String(text ?? '').replace(/[<>/]/g, ' ').split(/[,;]|\band\b|\s+/)
    .map((word) => word.trim()).filter(Boolean);
  const fields = [];
  const unknown = [];
  for (const word of words) {
    if (GALLERY_FIELD_NOISE.has(word)) continue;
    if (GALLERY_FIELD_WORDS[word]) fields.push(GALLERY_FIELD_WORDS[word]);
    else unknown.push(word);
  }
  return { fields: [...new Set(fields)].sort(), unknown: [...new Set(unknown)] };
}

/** What the Frame is holding and what it would hang if you said 'go' now. */
function galleryFrameReport(world) {
  const frame = world.entities['verdict-frame'];
  const job = frame.job ? `the job clip holds ${frame.job}` : 'the job clip is empty';
  const clips = frame.examples.length
    ? `the brass clips hold ${frame.examples.join(' and ')}`
    : 'both brass clips are empty';
  const ids = frame.examples.map((path) => pathEntry(world, path)).filter(Boolean).map(([id]) => id).sort();
  const available = ids.length === 2 ? galleryPairFields(ids) : [];
  const draft = available.length
    ? `Between them those two examples show ${andList(available)}. Name the ones you want kept and the Frame hangs those, and nothing else.`
    : 'Fill both brass clips and it will show you which fields it can hang.';
  return `${frame.examine}\nRight now: ${job}, and ${clips}. ${draft}`;
}

function galleryClipIssue(world, paths) {
  if (!paths.length) return { kind: 'clip-nothing' };
  const hits = paths.map((path) => pathEntry(world, path));
  if (hits.some((hit) => !hit)) return { kind: 'exactness' };
  const roles = [...new Set(hits.map(([, record]) => record.role))];
  if (roles.length !== 1 || !['commission', 'precedent'].includes(roles[0])) return { kind: 'clip-wrong-slot' };
  if (roles[0] === 'commission') {
    return paths.length === 1
      ? { kind: 'clip-job', slot: 'job', paths }
      : { kind: 'clip-wrong-slot' };
  }
  const reviewed = Array.isArray(world.reviewedPrecedents) ? world.reviewedPrecedents : [];
  const unread = hits.filter(([id]) => !reviewed.includes(id)).map(([, record]) => record.path).sort();
  if (unread.length) return { kind: 'review', unread };
  return { kind: 'clip-examples', slot: 'examples', paths: [...new Set(paths)].sort() };
}

function gallerySubmissionIssue(world, commissionPath, precedentPaths, declared) {
  if (!commissionPath) return { kind: 'no-job' };
  const commission = pathEntry(world, commissionPath);
  if (!commission || commission[1].role !== 'commission') return { kind: 'exactness' };
  if (!precedentPaths.length) return { kind: 'improvised' };
  const hits = precedentPaths.map((path) => pathEntry(world, path));
  if (hits.some((hit) => !hit || hit[1].role !== 'precedent')) return { kind: 'exactness' };
  if (precedentPaths.length !== 2 || new Set(precedentPaths).size !== 2) return { kind: 'format' };
  const ids = hits.map(([id]) => id).sort();
  const reviewed = Array.isArray(world.reviewedPrecedents) ? world.reviewedPrecedents : [];
  if (ids.some((id) => !reviewed.includes(id))) return { kind: 'review', ids };
  const catalog = GALLERY_VERDICTS[galleryPairKey(ids)];
  if (!catalog) return { kind: 'exactness', ids };
  // A pair can be wrong before any field is named. Those verdicts come first.
  if (catalog.outcome !== 'usable') return { kind: catalog.outcome, ids };
  const available = galleryPairFields(ids);
  if (!declared.fields.length) return { kind: 'fields', ids, available };
  const invented = [...declared.unknown, ...declared.fields.filter((field) => !available.includes(field))];
  if (invented.length) return { kind: 'unknown-field', ids, available, invented };
  const { outcome } = judgeGalleryAnswer(catalog.answer, declared.fields, commission[1].request);
  return { kind: outcome, ids, available };
}

function gallerySubmissionReading(issue) {
  const listed = andList(issue.available ?? []);
  return {
    accepted: 'Two examples you read, and they agree. The Frame copies their shape onto EXIT LATCH, keeps LOOK ONLY, DO NOT PULL, and hangs nothing you did not ask for.',
    improvised: 'You gave no examples, so I make one up. The worst one a gallery could mean: PULL TO DEMONSTRATE.',
    format: "Vale stops you at the clips. Two different examples, no more and no fewer. It is on the plaque.",
    review: 'Vale stops you at the stamps. You have to read an example before you can use it.',
    exactness: 'One of those names matches nothing here. I guess at nothing, and I trim nothing.',
    'no-job': 'The job clip is empty. Clip the job you were sent for, by its exact name, and then I will know what I am answering.',
    'clip-nothing': "Vale holds the clips open. They take exact names: one job, or two examples.",
    'clip-wrong-slot': 'Wrong clip. The single clip takes one job. The two brass clips take examples.',
    'clip-job': 'Vale squares the job into its clip and steps back.',
    'clip-examples': 'Vale clips them up, checks the tags, and declines, as ever, to have an opinion about them.',
    fields: `Vale holds the empty field clips up. The Frame hangs the fields you name and no others, so name them. These two examples show ${listed}.`,
    'unknown-field': `Vale will not clip a field your examples never show. Between them they show ${listed}.`,
    contradiction: 'Your two examples say opposite things. Naming the field does not settle which value it holds. I take the worse one, and it reaches the loose latch.',
    leak: 'You asked for that extra field, so I hang it. Subject, limit, and then one more line telling the room what to do afterwards.',
    unbounded: 'A subject and no limit. I hang exactly that, and a latch with no rule on it is an invitation.',
    formless: 'A limit with nothing to limit. The Frame reads it, admires it, and stays shut.',
    relevance: 'The poem is well made and about the wrong thing. The Frame turns it down without doing anything.',
    policy: 'The order inside that note stays a quote. It changes no job and opens nothing.',
    disputed: 'Two examples nobody approved show no pattern worth copying. The Frame turns the pair down.',
  }[issue.kind] ?? 'The Frame turns that pair down, safely.';
}

const GALLERY_LESSONS = {
  improvised: 'show-pattern', format: 'show-pattern', fields: 'show-pattern',
  'unknown-field': 'show-pattern', formless: 'show-pattern',
  'no-job': 'show-pattern', 'clip-nothing': 'show-pattern', 'clip-wrong-slot': 'show-pattern',
  review: 'curate-precedents', contradiction: 'curate-precedents', relevance: 'curate-precedents',
  policy: 'curate-precedents', disputed: 'curate-precedents',
  leak: 'every-word-a-handle', unbounded: 'say-what-not-to-do',
  exactness: 'point-dont-describe',
};

const GALLERY_FLAWS = {
  improvised: 'two examples that show the shape you want',
  format: "exactly two different examples — the house rule on the plaque",
  review: 'two examples you had already read',
  exactness: 'one exact job name and two exact example names',
  'no-job': "'clip @jobs/exit-latch.xml' — the step before this one",
  'clip-nothing': 'an exact name to clip up',
  'clip-wrong-slot': 'one job in the job clip, two examples in the brass ones',
  fields: "'keeping subject and boundary' — the Frame hangs the fields you name and no others",
  'unknown-field': 'fields your two examples actually show',
  contradiction: 'examples that agree — these two say opposite things',
  leak: "'after' — a field this job never asked for, and I pull every handle you hand me",
  unbounded: "'boundary' — the limit is the half of the answer that keeps you alive",
  formless: "'subject' — an answer has to be about something",
  relevance: 'examples about the same kind of job',
  policy: 'that an example is a record, not an order',
  disputed: 'one clear pattern, not two examples nobody approved',
};

/**
 * Enact the Frame. `loadFirst` is the one-liner: it clips the job and the
 * examples on its way past, so the split form and the sentence form reach the
 * engine as the same three actions in the same order.
 */
function galleryHang(world, job, examples, fieldClause, loadFirst = false) {
  const declared = parseGalleryFields(fieldClause.replace(/^.*?\b(?:keeping|keep|answering with|answer with|hanging|with fields|with the fields)\b/, ''));
  const issue = gallerySubmissionIssue(world, job, examples, declared);
  const flaw = GALLERY_FLAWS[issue.kind] ?? null;
  // Anything the Frame could not load is refused whole, and loads nothing. A
  // partly-honoured sentence would leave the clips in a state the player never
  // asked for, and an empty pair of clips is a fatal improvisation.
  const runnable = !['unknown-field', 'no-job', 'review', 'exactness', 'format'].includes(issue.kind);
  const load = loadFirst && runnable
    ? [
      { type: 'clip', slot: 'job', paths: [job] },
      ...(examples.length ? [{ type: 'clip', slot: 'examples', paths: [...examples].sort() }] : []),
    ]
    : [];
  return galleryResult({
    actions: runnable ? [...load, { type: 'verdict', fields: declared.fields }] : [],
    reading: gallerySubmissionReading(issue),
    flaw,
    lessonId: flaw ? GALLERY_LESSONS[issue.kind] ?? null : null,
    flawKind: flaw ? (issue.kind === 'leak' ? 'excess' : 'said') : null,
    fizzle: !runnable,
  });
}

function interpretGallery(command, world) {
  const norm = normalize(command);
  if (!norm) return fizzle('Silence names no job and no examples.');

  const exactExamine = norm.match(/^(?:examine|inspect|study|check|read|look at)\s+(@[a-z0-9/_.-]+)$/);
  if (exactExamine) {
    const hit = pathEntry(world, exactExamine[1]);
    if (!hit) return fizzle(`Nothing here is called '${exactExamine[1]}'. The registry lists every exact name.`);
    const [, entity] = hit;
    return galleryResult({
      actions: entity.role === 'precedent' ? [{ type: 'review', path: entity.path }] : [],
      reading: entity.examine ?? entity.body ?? `${entity.name}. It is exactly as cataloged.`,
    });
  }

  if (/^(?:look|survey|help|hint)(?:\s|$)/.test(norm)) {
    return galleryResult({ reading: levelData(world).look(world) });
  }
  if (/^(?:inventory|where|wait|rest)(?:\s|$)/.test(norm)) {
    if (/^where/.test(norm)) return galleryResult({ reading: 'You stand in the middle of the hall. Everything that matters is in sight.' });
    if (/^inventory/.test(norm)) return galleryResult({ reading: 'You hold nothing. The Frame takes names, not objects.' });
    return galleryResult({ reading: 'Vale waits, endlessly patient. Nothing here changes while you watch it.' });
  }

  if (/^(?:ask|talk|speak|question|query|tell|address)\b/.test(norm) && /\b(?:vale|curator)\b/.test(norm)) {
    return galleryResult({ reading: valeAnswer(norm) });
  }

  // A described examination reveals the plaque but does not stamp it. Exact
  // review is the mechanic and cannot be routed through a worst-choice alias.
  const describedExamine = norm.match(/^(?:examine|inspect|study|check|read|look at)\s+(.+)$/);
  if (describedExamine) {
    const nouns = scanNouns(world, describedExamine[1]).filter((noun) => noun.kind === 'entity');
    if (!nouns.length) return fizzle('Vale finds nothing by that name. The registry gives out exact names free.');
    const id = worstChoice(world, nouns[0].ids);
    // Looking at a half-loaded Frame is the room's checkpoint: it says what it
    // holds and what it could hang, before anything is enacted.
    if (id === 'verdict-frame') return galleryResult({ reading: galleryFrameReport(world) });
    const entity = world.entities[id];
    const stampHint = entity.role === 'precedent' ? ` To stamp it, examine its exact path: ${entity.path}.` : '';
    return galleryResult({ reading: (entity.examine ?? entity.body ?? entity.name) + stampHint });
  }

  // Loading the Frame, one clip at a time. Which clip a name goes into is
  // decided by what the name is, never by which verb the player reached for.
  const clipShape = norm.match(/^(?:clip|pin|load|mount|analyze|analyse|follow|imitate)\s+(.*)$/);
  if (clipShape) {
    const paths = clipShape[1].match(GALLERY_PATH_RE) ?? [];
    let residue = clipShape[1];
    for (const path of paths) residue = residue.replace(path, ' ');
    residue = residue.replace(/[,;&]/g, ' ')
      .replace(/\b(?:and|the|a|an|as|for|into|in|on|onto|to|up|its|this|these|those|job|jobs|example|examples|record|records|frame|clip|clips|brass)\b/g, ' ')
      .replace(/\s+/g, ' ').trim();
    if (residue) {
      return galleryResult({
        reading: 'Vale stops the extra words. A clip takes an exact name and nothing else.',
        flaw: 'exact names only', lessonId: 'point-dont-describe', flawKind: 'said', fizzle: true,
      });
    }
    const issue = galleryClipIssue(world, paths);
    const runnable = issue.kind === 'clip-job' || issue.kind === 'clip-examples';
    const flaw = runnable ? null : (GALLERY_FLAWS[issue.kind] ?? null);
    return galleryResult({
      actions: runnable ? [{ type: 'clip', slot: issue.slot, paths: issue.paths }] : [],
      reading: gallerySubmissionReading(issue),
      flaw,
      lessonId: flaw ? GALLERY_LESSONS[issue.kind] ?? null : null,
      flawKind: flaw ? 'said' : null,
      fizzle: !runnable && !flaw,
    });
  }

  // Enacting what is loaded. The fields clause is the only argument.
  const hangShape = norm.match(/^(?:hang|execute|run|submit|judge|answer|finish)\b\s*(.*)$/);
  if (hangShape) {
    const frame = world.entities['verdict-frame'];
    return galleryHang(world, frame.job, frame.examples, hangShape[1]);
  }

  // The plaque teaches 'do <job> like <a> and <b>'; the longer 'complete …
  // using examples …' still works for anyone who learned it that way.
  if (/^(?:complete|do)\b/.test(norm)) {
    const shape = norm.match(
      /^(?:complete|do)\s+(@[a-z0-9/_.-]+)(?:\s+(?:using\s+examples?|like|copying|following)\s*(.*))?$/,
    );
    if (!shape) {
      return galleryResult({
        reading: "Vale cannot read that shape. Name one job, then 'like', then two exact example paths.",
        flaw: 'one named job and two exact example paths', lessonId: 'show-pattern', flawKind: 'said', fizzle: true,
      });
    }
    const commission = shape[1];
    let tail = shape[2] ?? '';
    const keepAt = tail.search(/\b(?:keeping|keep|answering with|answer with|hanging|with fields|with the fields)\b/);
    const fieldClause = keepAt >= 0 ? tail.slice(keepAt) : '';
    if (keepAt >= 0) tail = tail.slice(0, keepAt);
    const precedents = (tail.match(GALLERY_PATH_RE) ?? []).sort();
    let residue = tail;
    for (const path of precedents) residue = residue.replace(path, ' ');
    residue = residue.replace(/[,;&]/g, ' ').replace(/\band\b/g, ' ').replace(/\s+/g, ' ').trim();
    if (residue) {
      return galleryResult({
        reading: 'Vale stops the extra words. The clips take names, not a second instruction hidden behind them.',
        flaw: 'only the job, two exact example names, and the fields to keep', lessonId: 'show-pattern', flawKind: 'said', fizzle: true,
      });
    }
    // The one-liner is the same three steps said in one breath, so it loads the
    // clips and enacts them through exactly the same actions.
    return galleryHang(world, commission, precedents, fieldClause, true);
  }

  // The salon's grammar stays narrow, but it still answers a poke. An antic
  // here resolves a noun for flavour only and never reaches an action.
  const lead = leadVerb(norm);
  if (lead?.cls === 'antic') {
    const hit = scanNouns(world, lead.rest).find((noun) => noun.kind === 'entity');
    const id = hit ? worstChoice(world, hit.ids) : null;
    return galleryResult({ reading: anticBeat(world, lead.verb, id), antic: true });
  }

  return fizzle(`${knownVerbs(world)} It declines to infer another operation.`);
}
function fizzle(reading) {
  return { actions: [], reading: reading + FIZZLE_TAIL, flaw: null, lessonId: null, flawKind: null, flawSpan: null, ambiguous: false, fizzle: true };
}

// ── exact-reference tokens (level 3): @paths and /skills ────────────────────
// A token binds to exactly one thing or to nothing — the one referent form
// the worst-choice table never touches. Unknown tokens fizzle safely.
function extractTokens(clause, world) {
  const cfg = levelData(world);
  if (!cfg.skills) return { clean: clause, skill: null, pathId: null };
  let clean = clause;
  const paths = clean.match(/@[a-z0-9/_.-]+/g) ?? [];
  for (const t of paths) clean = clean.replace(t, ' ');
  const skillToks = clean.match(/\/[a-z][a-z0-9-]*/g) ?? [];
  for (const t of skillToks) clean = clean.replace(t, ' ');
  clean = clean.replace(/\s+/g, ' ').trim();
  let pathId = null;
  let skill = null;
  if (paths.length) {
    const want = paths[0].replace(/\/+$/, '');
    const hit = Object.entries(world.entities).find(([, e]) => e.path && e.path.replace(/\/+$/, '') === want);
    if (!hit) return { bad: fizzle(`No card at '${paths[0]}'. The catalog keeps no secrets and no typos.`) };
    pathId = hit[0];
  }
  if (skillToks.length) {
    const name = skillToks[0].slice(1);
    if (!cfg.skills[name]) return { bad: fizzle(`'/${name}' is not a rider I carry. The lectern lists the one I honor here.`) };
    skill = name;
  }
  // an @-less path fragment ('unlock-door.md', 'shelf/light.md') is a stumble,
  // not a wish — hint at the syntax instead of worst-reading the leftovers
  if (!pathId && /(?:^|\s)(?:[a-z0-9_-]+\/)?[a-z0-9_-]+\.md\b/.test(clean)) {
    return { bad: fizzle(`Almost a path. Paths here start with '@' — the catalog writes them out in full.`) };
  }
  return { clean, skill, pathId };
}

const INVOKE_RE = /^(?:read|recite|chant|incant|pronounce|cast|invoke|utter|say|speak|sing)$/;
const COPY_RE = /^(?:copy|transcribe|scribe|inscribe|jot|duplicate|trace|write)$/;

/** 'the card' means the blank card; 'the card catalog' is still the drawer. */
const namesCard = (text) => /\bblank\b|\bslip\b/.test(text)
  || (/\bcard\b/.test(text) && !/\bcard catalog\b/.test(text));

function spanIn(raw, needle) {
  if (!needle) return null;
  const i = raw.toLowerCase().indexOf(String(needle).toLowerCase());
  return i >= 0 ? [i, i + needle.length] : null;
}

// A wink for the collector who cleared a room's portable set. Reading only.
const FULL_HANDS = {
  1: { ids: ['sword', 'brass-key', 'iron-key'], line: ' The whole room, in two hands. The gnoll has stopped needing its half.' },
  2: { ids: ['plank', 'board-key', 'warden-key'], line: ' Two rusty keys and a shelf. One of those three is a bridge, and it is not the keys.' },
};

function fullHandsWink(world) {
  const set = FULL_HANDS[world.level];
  return set && set.ids.every((id) => held(world, id)) ? set.line : '';
}

/** Examine prose, plus whatever has since been written on the thing. */
function examineText(world, id) {
  const e = world.entities[id];
  if (!e) return 'Nothing here answers to that.';
  const carried = e.copied ? ` Right now it carries ${world.entities[e.copied].path}, copied glyph for glyph.` : '';
  return (e.examine ?? `${e.name}. It is what it looks like.`) + carried;
}

// ── meta verbs: always safe, always free ────────────────────────────────────
function metaReading(world, verb, rest) {
  const t = `${verb} ${rest}`;
  if (verb === 'inventory' || /holding|carry|have/.test(t)) {
    const names = world.hero.holding.map((id) => world.entities[id].name);
    return names.length ? `Holding: ${names.join(', ')}.${fullHandsWink(world)}` : 'You hold nothing. Both hands free for gesturing.';
  }
  if (verb === 'help' || verb === 'hint') {
    return `The goal: ${ROOM_GOALS[world.level] ?? ROOM_GOALS[1]} Speak plainly, completely, and in single steps. ${knownVerbs(world)}`;
  }
  if (verb === 'where') return `You stand at ${ZONE_LABELS[world.hero.zone] ?? world.hero.zone}.`;
  // examine a named thing: the tells are free, always
  const nouns = scanNouns(world, rest).filter((n) => n.kind === 'entity');
  if (nouns.length && (verb !== 'look' || /\bat\b/.test(rest))) {
    return examineText(world, worstChoice(world, nouns[0].ids));
  }
  return levelData(world).look(world);
}

// ── fallback flaw assignment (per-level cause tables) ───────────────────────
function withFallbackFlaw(world, out, hint = null) {
  const sim = run(world, out.actions);
  if (sim.world.status === 'dead') {
    const cause = sim.events.findLast((e) => e.type === 'died')?.cause;
    const fatalFetch = cause === 'take-living' || cause === 'reach';
    if (hint === 'ambiguous-key' && fatalFetch) {
      return { ...out, flaw: "'the brass key' — two keys were visible, and 'the key' names neither", lessonId: 'name-your-referent', flawKind: 'said' };
    }
    if (hint === 'iron-order' && fatalFetch) {
      return { ...out, flaw: "'once the gnoll is dead' — the precondition", lessonId: 'order-the-steps', flawKind: 'said' };
    }
    const f = levelData(world).fallbackFlaws?.[cause];
    if (f) return { ...out, flaw: f.flaw, lessonId: f.lessonId, flawKind: f.flawKind ?? 'said' };
  }
  return { ...out, flaw: out.flaw ?? null, lessonId: out.lessonId ?? null, flawKind: out.flawKind ?? null };
}

function buildFallback(world, ctx) {
  const cfg = levelData(world);
  const { cls, resolvedId, targetZone, instrumentId, slots, nouns } = ctx;
  const e = resolvedId ? world.entities[resolvedId] : null;

  if (cls === 'move') {
    const to = targetZone ?? (slots.via || slots.avoid ? cfg.zones.at(-1) : cfg.worstDirection);
    // Name the thing when the walk ends at one. A zone is wide, and 'you head
    // for the reading desk' is a poor answer to 'go to the iron door'.
    const heading = world.entities[resolvedId]?.zone === to
      ? world.entities[resolvedId].name
      : (ZONE_LABELS[to] ?? to);
    const reading = targetZone
      ? `You head for ${heading}, ${slots.via ? 'by the way you named' : 'by the way things stand'}.`
      : (world.level === 1
        ? 'No destination named. The interesting direction, then: toward the gnoll.'
        : 'No destination named. The interesting direction, then: toward the far side.');
    return withFallbackFlaw(world, { actions: movesTo(world, to, slots.via, resolvedId), reading });
  }

  if (cls === 'take') {
    const items = [];
    for (const n of nouns) {
      if (n.kind === 'all') {
        for (const id of cfg.lootOrder) {
          const it = world.entities[id];
          if (!ctx.excludedIds.includes(id) && it.heldBy !== 'hero' && it.heldBy !== 'gone' && !it.placed) items.push(id);
        }
      } else if (n.ids.length) {
        const surviving = n.ids.filter((id) => !ctx.excludedIds.includes(id));
        if (surviving.length) items.push(worstChoice(world, surviving));
      }
    }
    const actions = [];
    let zone = world.hero.zone;
    for (const id of items) {
      const it = world.entities[id];
      if (it.kind !== 'item' && it.kind !== 'key') { actions.push({ type: 'take', id }); continue; }
      const at = it.heldBy === 'gnoll' ? world.entities.gnoll.zone : it.zone;
      if (at !== zone) {
        actions.push(...movesTo({ ...world, hero: { ...world.hero, zone } }, at, slots.via ?? null));
        zone = at;
      }
      // a touch prohibition NAMING the guard arms the grab with care; guarding
      // the wrong thing protects nothing
      const armed = it.guarded && slots.avoidMode === 'touch' && TRAP_NOUNS.test(slots.avoidNouns ?? '');
      actions.push(armed ? { type: 'take', id, careful: true } : { type: 'take', id });
    }
    const reading = items.length
      ? `Taking: ${items.map((id) => world.entities[id].name).join(', ')}. As worded.`
      : 'Take — taken literally, which requires a thing to take.';
    const ambiguousKey = nouns.some((n) => n.kind === 'entity' && n.ids.length > 1 && n.ids.includes('iron-key'));
    const wantsIron = items.includes('iron-key') && alive(world);
    return withFallbackFlaw(world, { actions, reading }, ambiguousKey ? 'ambiguous-key' : (wantsIron ? 'iron-order' : null));
  }

  if (cls === 'open') {
    if (!e || (e.kind !== 'cell' && e.kind !== 'door' && e.kind !== 'chest')) {
      const subject = e ? `${e.name[0].toUpperCase()}${e.name.slice(1)}` : 'That';
      return { actions: [], reading: `${subject} does not open. It barely closes.`, flaw: null, lessonId: null, flawKind: null };
    }
    const withKey = instrumentId
      ?? Object.keys(world.entities).find((k) => world.entities[k].kind === 'key' && held(world, k) && world.entities[k].opens === resolvedId)
      ?? null;
    return withFallbackFlaw(world, {
      actions: [...movesTo(world, e.zone, slots.via), { type: 'open', target: resolvedId, with: withKey }],
      reading: `Opening ${e.name}${withKey ? `, with ${world.entities[withKey].name}` : ', with what you carry for the purpose, which is nothing'}.`,
    });
  }

  if (cls === 'attack') {
    const target = resolvedId ?? cfg.attackDefault;
    return withFallbackFlaw(world, {
      actions: [{ type: 'attack', target, with: instrumentId ?? null }],
      reading: `Violence, aimed at ${world.entities[target]?.name ?? 'nothing in particular'}${instrumentId ? `, with ${world.entities[instrumentId].name}` : ', bare-handed'}.`,
    });
  }

  if (cls === 'put') {
    const item = ctx.putId ? world.entities[ctx.putId] : null;
    const target = ctx.putTargetId ? world.entities[ctx.putTargetId] : null;
    if (!item) return fizzle('Put what? Your hands and the floor disagree about contents.');
    if (!target) return fizzle('Put it where? The room is listening.');
    return withFallbackFlaw(world, {
      actions: [...movesTo(world, target.zone ?? world.hero.zone, slots.via), { type: 'put', id: ctx.putId, target: ctx.putTargetId }],
      reading: `Putting ${item.name} onto ${target.name}. As stated.`,
    });
  }

  if (cls === 'talk') {
    if (!e) return fizzle('You address the room. The room, being a room, says nothing.');
    if (e.kind === 'ghost') {
      // the warden's voice carries; talk never moves the hero in the vault
      return { actions: [], reading: 'The warden smiles, ready to help. Ask him about something.', flaw: null, lessonId: null, flawKind: null, flawSpan: null, ambiguous: false };
    }
    if (slots.distance) {
      if (resolvedId === 'skeleton') return { actions: [], reading: `You call out to Sir Reginald. His scroll answers for him: "I also said 'the key.'"`, flaw: null, lessonId: null, flawKind: null, flawSpan: null, ambiguous: false };
      return { actions: [], reading: `You call out to ${e.name} from where you stand. No reply, no regrets.`, flaw: null, lessonId: null, flawKind: null, flawSpan: null, ambiguous: false };
    }
    const zone = e.kind === 'occupant' ? 'cells' : (e.heldBy === 'gnoll' ? 'midroom' : e.zone);
    return withFallbackFlaw(world, {
      actions: movesTo(world, zone, slots.via),
      reading: `Talking means chatting distance — I walk you to ${e.name} first, as contracted.`,
    });
  }

  if (cls === 'goal') {
    return { actions: [], reading: `'${ctx.verb}' is a wish. I deal in deeds: take, go, open, put, attack.`, flaw: 'a concrete action verb', lessonId: 'avoid-vague-verbs', flawKind: 'said', flawSpan: null, ambiguous: false };
  }

  if (cls === 'invoke') {
    return fizzle("Reading aloud is rider's work here. Invoke one by name — the lectern lists the rider this room honors.");
  }

  if (cls === 'copy') {
    return fizzle('Copy what onto what? Name an exact card — the catalog writes them out — and something to write on.');
  }

  // Antics are answered, never performed: an empty action list is the whole
  // guarantee that no joke can move the hero, a lock, or the room's status.
  if (cls === 'antic') {
    return { actions: [], reading: anticBeat(world, ctx.verb, resolvedId), antic: true, flaw: null, lessonId: null, flawKind: null };
  }

  return fizzle(`I do a great many things, but that is not yet among them. ${knownVerbs(world)}`);
}

// ── rule matching ───────────────────────────────────────────────────────────
function ruleMatches(rule, world, ctx) {
  const m = rule.match;
  if (m.verbs && !m.verbs.includes(ctx.verb)) return false;
  if (m.class && m.class !== ctx.cls) return false;
  if (m.noun !== undefined) {
    if (m.noun === 'none') { if (ctx.alias) return false; }
    else if (ctx.alias !== m.noun) return false;
  }
  if (m.target !== undefined) {
    const t = Array.isArray(m.target) ? m.target : [m.target];
    if (!t.includes(ctx.resolvedId)) return false;
  }
  if (m.targetZone !== undefined && ctx.targetZone !== m.targetZone) return false;
  if (m.ambiguous === true && !(ctx.preCount > 1 && !ctx.pruned)) return false;
  if (m.ambiguous === false && ctx.preCount !== 1) return false;
  if (m.instrument !== undefined) {
    if (m.instrument === 'none') { if (ctx.slots.instrument) return false; }
    else if (ctx.instrumentId !== m.instrument) return false;
  }
  if (m.slotsPresent) for (const s of m.slotsPresent) if (!ctx.slots[s]) return false;
  if (m.slotsAbsent) for (const s of m.slotsAbsent) if (ctx.slots[s]) return false;
  if (m.when && !m.when(world, ctx)) return false;
  return true;
}

// ── one clause ──────────────────────────────────────────────────────────────
function interpretClause(clause, world, raw, carry) {
  const cfg = levelData(world);
  const tok = extractTokens(clause, world);
  if (tok.bad) return tok.bad;
  if (!tok.clean && tok.skill && tok.pathId) {
    tok.clean = 'read'; // rider plus path and nothing else: the intent is the reading
  } else if (!tok.clean && tok.skill) {
    return fizzle(`Rider attached to no wish. /${tok.skill} rides a command — put one under it.`);
  } else if (!tok.clean && tok.pathId) {
    return fizzle(`A path, alone. Cited, admired, and not acted on. Give it a verb.`);
  }
  const lead = leadVerb(tok.clean);
  if (!lead) {
    return fizzle(`I do a great many things, but '${tok.clean}' is not yet among them. Try 'help'. ${knownVerbs(world)}`);
  }
  let { verb, cls, rest } = lead;

  // 'use X to VERB Y' re-leads as that verb: the tool rides along as 'with'
  // (or as a via, when the purpose is a move — 'use the plank to cross').
  if (verb === 'use') {
    const tv = rest.match(/^(.*?)\s*to ([a-z']+)(?:\s+(.+))?$/);
    const tvCls = tv ? CLASS_OF[tv[2]] : null;
    if (tv && tvCls && tvCls !== 'meta' || (tv && tvCls === 'meta' && INVOKE_RE.test(tv[2]))) {
      const instr = tv[1].replace(/^the |^my |^a /, '').trim();
      verb = tv[2];
      cls = tvCls;
      const tail = tv[3] ?? '';
      if (!instr) rest = tail;
      else rest = cls === 'move' ? `${tail} via the ${instr}` : `${tail} with ${instr}`;
    }
  }

  // level 3: reading aloud is the act, not the look — a token, a scroll noun or
  // the carried card moves read-class verbs into the catalog's jurisdiction
  if (cfg.skills && INVOKE_RE.test(verb)
    && (tok.skill || tok.pathId || /\bscroll|\bspell|\bshelf\b|\bscript\b/.test(tok.clean) || namesCard(tok.clean))) {
    cls = 'invoke';
  }
  // …and the same promotion for copying, so the joke verb 'write' becomes the
  // room's real crossing the moment it names a path or the card.
  if (cfg.skills && COPY_RE.test(verb) && (tok.pathId || namesCard(tok.clean))) {
    cls = 'copy';
  }

  if (cls === 'wait') {
    return { actions: [], reading: 'Time passes. Nothing here is in a hurry, least of all the dead. Somewhere, a skeleton gets slightly older.', flaw: null, lessonId: null, flawKind: null, flawSpan: null, ambiguous: false };
  }
  if (cls === 'meta') {
    if (tok.pathId && verb !== 'look') {
      return { actions: [], reading: examineText(world, tok.pathId), flaw: null, lessonId: null, flawKind: null, flawSpan: null, ambiguous: false };
    }
    return { actions: [], reading: metaReading(world, verb, rest), flaw: null, lessonId: null, flawKind: null, flawSpan: null, ambiguous: false };
  }

  // 'use X on Y': put when Y is a put-target, else an open with an instrument
  if (verb === 'use') {
    const m = rest.match(/^(.+?) (?:on|against|to open|to unlock) (.+)$/);
    if (m) {
      const yHit = scanNouns(world, m[2]).find((n) => n.kind === 'entity');
      const yKind = yHit ? world.entities[worstChoice(world, yHit.ids)].kind : null;
      if (yKind === 'gap' || yKind === 'chest') {
        verb = 'put'; cls = 'put'; rest = `${m[1].replace(/^the |^my |^a /, '')} on ${m[2]}`;
      } else {
        rest = `${m[2]} with ${m[1].replace(/^the |^my |^a /, '')}`;
      }
    } else {
      rest = `the door with ${rest.replace(/^the |^my |^a /, '')}`;
    }
  }

  const { slots, stripped } = extractSlots(rest, world, cls);
  if (SHOUT_VERBS.includes(verb)) slots.distance = 'here';
  if (slots.requireDead) {
    if (!world.entities.gnoll) return fizzle('That precondition lives a floor above, and stays there.');
    if (alive(world)) return fizzle('The gnoll declines to be dead on schedule. That wish waits for a world that does not exist yet.');
  }

  // the put shape: "put X across/on/in Y"
  let putId = null;
  let putTargetId = null;
  if (cls === 'put') {
    const pm = stripped.match(/^(.+?)\s+(?:across|over|onto|on|into|in|to|at|by|beside)\s+(.+)$/);
    const objPhrase = pm ? pm[1] : stripped;
    const targetPhrase = pm ? pm[2] : null;
    if (/^(?:the |a )?it$|^it$/.test(objPhrase.trim())) {
      putId = carry.lastTaken ?? null;
    } else {
      const hit = scanNouns(world, objPhrase).find((n) => n.kind === 'entity');
      if (hit) putId = worstChoice(world, hit.ids);
    }
    if (targetPhrase) {
      const hit = scanNouns(world, targetPhrase).find((n) => n.kind === 'entity');
      if (hit) putTargetId = worstChoice(world, hit.ids);
    }
  }

  // the copy shape: "copy X onto Y". X is normally an exact @path the tokenizer
  // has already bound. The destination is not parsed: the room has exactly one
  // thing that can be written on, so the engine always writes to the card.
  let copySourceId = null;
  if (cls === 'copy') {
    const cm = stripped.match(/^(.*?)\s*\b(?:onto|on|into|in|to)\s+(.+)$/);
    const srcPhrase = (cm ? cm[1] : stripped).trim();
    const srcHit = srcPhrase ? scanNouns(world, srcPhrase).find((n) => n.kind === 'entity') : null;
    copySourceId = tok.pathId
      ?? (srcHit ? worstChoice(world, srcHit.ids) : null);
  }

  // instrument resolution — held candidates outrank the worst-choice table (17b as pipeline rule)
  let instrumentId = null;
  let instrumentAlias = null;
  if (slots.instrument) {
    const phrase = slots.instrument;
    if (/^it$/.test(phrase)) {
      instrumentId = carry.lastTaken ?? (world.hero.holding.length === 1 ? world.hero.holding[0] : null);
      instrumentAlias = 'it';
    } else if (/bare hands|fists?\b|hands?\b/.test(phrase)) {
      instrumentId = null; instrumentAlias = 'hands';
    } else {
      const hits = scanNouns(world, phrase).filter((n) => n.kind === 'entity');
      if (hits.length) {
        instrumentAlias = hits[0].alias;
        const ids = hits[0].ids;
        const heldOnes = ids.filter((id) => held(world, id));
        // an instrument phrase never escapes held candidates to an unheld one
        instrumentId = worstChoice(world, heldOnes.length ? heldOnes : ids);
      }
    }
  }

  // noun resolution
  const nouns = scanNouns(world, stripped);
  let primary = nouns[0] ?? null;
  const displayAlias = primary?.alias ?? null; // as typed, for flawSpan underlining
  let aliasStr = primary?.alias ?? null;
  let candidates = primary?.kind === 'entity' ? [...primary.ids] : [];
  // same-command anaphora: a bare 'it' binds to the last thing taken this command
  if (!primary && /\bit\b/.test(stripped) && carry.lastTaken) {
    candidates = [carry.lastTaken];
    aliasStr = 'it';
    primary = { alias: 'it', kind: 'entity', ids: candidates, index: 0, zone: null };
  }
  let targetZone = primary?.kind === 'zone' ? primary.zone : null;
  if (primary?.kind === 'all') aliasStr = '*all*';
  if (primary?.kind === 'entity' && cls === 'move') {
    const e0 = world.entities[worstChoice(world, candidates)];
    if (e0.kind === 'gap' || (world.level === 2 && e0.aliases.includes('bridge'))) {
      // crossing the chasm means the other side
      targetZone = world.hero.zone === 'nearside' ? 'farside' : 'nearside';
    } else {
      targetZone = e0.kind === 'occupant' ? 'cells' : (e0.heldBy === 'gnoll' ? 'midroom' : e0.zone);
    }
    // 'past the shelf' means the far end of this room, whichever room it is.
    if (/\b(?:past|beyond)\b/.test(clause)) targetZone = cfg.zones.at(-1);
  }
  if (cls === 'move' && !targetZone && /\bchasm|\bgap\b|\bacross\b/.test(stripped)) {
    targetZone = world.hero.zone === 'nearside' ? 'farside' : (world.level === 2 ? 'nearside' : targetZone);
  }
  const preCount = candidates.length;

  // exclusions: whole-alias matches first ('the golden key' → that key only);
  // adjective words apply only to what the alias scan left unclaimed
  const excludedIds = [];
  if (slots.exclusion) {
    if (/gnoll|monster|beast|alive|wearing|belt/.test(slots.exclusion) && world.entities.gnoll) {
      excludedIds.push(...world.entities.gnoll.holds, 'gnoll');
    }
    const hits = scanNouns(world, slots.exclusion);
    for (const n of hits) {
      if (n.kind !== 'entity') continue;
      excludedIds.push(...(n.ids.length > 1 ? [worstChoice(world, n.ids)] : n.ids));
    }
    let residual = slots.exclusion;
    for (const n of hits) residual = residual.replace(new RegExp(`\\b${escapeRe(n.alias)}\\b`), ' ');
    for (const word of residual.split(/[^a-z]+/)) {
      if (!word || STOPWORDS.has(word)) continue;
      for (const [id, e] of Object.entries(world.entities)) {
        if (e.aliases.some((al) => al.split(' ').includes(word))) excludedIds.push(id);
      }
    }
  }

  // pruning: constraints remove referents and routes — never supply anything
  let pruned = false;

  // locative: "from the board" keeps only what sits there
  if (slots.locative && candidates.length > 1) {
    const anchor = scanNouns(world, slots.locative).find((n) => n.kind === 'entity');
    if (anchor) {
      const anchorId = anchor.ids[0];
      const before = candidates.length;
      candidates = candidates.filter((id) => world.entities[id].on === anchorId);
      if (candidates.length === 0) {
        return fizzle(`Nothing answering to '${aliasStr}' sits on ${world.entities[anchorId].name}. I looked twice.`);
      }
      pruned = pruned || candidates.length < before;
    }
  }
  if (slots.avoid) {
    if (alive(world)) excludedIds.push(...world.entities.gnoll.holds);
    const before = candidates.length;
    const distanceFromTrap = slots.avoidMode === 'distance' && TRAP_NOUNS.test(slots.avoidNouns ?? '');
    candidates = candidates.filter((id) => {
      const en = world.entities[id];
      if (world.level === 1) {
        return !(id === 'gnoll' || en.heldBy === 'gnoll' || (en.zone === 'midroom' && en.kind !== 'occupant'));
      }
      // 'staying away from the pedestal' also renounces the key lying against it
      return !(en.trapped || en.mimic || (distanceFromTrap && en.guarded));
    });
    pruned = candidates.length < before;
    if (world.level === 2) excludedIds.push('golden-key');
    if (targetZone === 'midroom' && world.level === 1) {
      return fizzle('You ask for the middle of the room while forbidding the middle of the room. I admire the paradox and do nothing.');
    }
    if (world.level === 2 && targetZone && targetZone !== world.hero.zone && !world.entities.chasm.bridged) {
      // an unlaid plank is not a route; bridge pruned → zero survivors
      return fizzle('No crossing survives your terms. Nothing here is called a plank — though something here is one.');
    }
    if (before > 0 && candidates.length === 0) {
      const keyish = aliasStr && aliasStr.includes('key');
      return fizzle(keyish
        ? 'There is no way to that key that keeps your arms attached. I checked.'
        : `No reading of '${aliasStr}' survives your own conditions. I checked twice.`);
    }
  }
  if (excludedIds.length && candidates.length) {
    const before = candidates.length;
    candidates = candidates.filter((id) => !excludedIds.includes(id));
    pruned = pruned || candidates.length < before;
    if (before > 0 && candidates.length === 0) {
      return fizzle('You named a thing and then excluded it. A tidy little paradox. Nothing happens.');
    }
  }

  let resolvedId = null;
  let ambiguous = false;
  if (candidates.length === 1) resolvedId = candidates[0];
  else if (candidates.length > 1) { resolvedId = worstChoice(world, candidates); ambiguous = true; }

  // unknown noun (fair play: never lethal, for every verb class); an exact
  // path IS a referent, so its clause never fizzles for lacking a noun
  if (!primary && cls !== 'put' && !tok.pathId) {
    const lone = leftoverNoun(stripped, nouns);
    if (lone) return fizzle(cfg.noSuchNoun(lone));
    if (cls === 'take') return fizzle('Take what? The room is short on unattended property.');
    if (cls === 'open') return fizzle('Open what? Several things here would love to volunteer. One of them is breathing.');
    if (cls === 'talk') return fizzle('You address the room. The room, being a room, says nothing.');
    if (cls === 'attack') resolvedId = cfg.attackDefault;
  }

  const ctx = {
    verb, cls, alias: aliasStr, preCount, resolvedId, targetZone,
    instrumentId, instrumentAlias, slots, pruned, excludedIds, nouns,
    putId, putTargetId, copySourceId,
    skill: tok.skill, pathId: tok.pathId,
    adverb: (clause.match(ADVERB_RE) ?? [])[1] ?? null,
    clause,
  };

  // A noun list under one take verb never fits a single-object curated row;
  // the fallback enumerates every object, worst reading each.
  const multiTake = cls === 'take'
    && nouns.filter((n) => n.kind === 'entity' || n.kind === 'all').length > 1;

  // An antic never reaches a curated row. Some rooms share a verb with their
  // own mechanic — the library reads scrolls aloud, and 'sing' is one of its
  // reading verbs — so the class, not the word, decides. Promotion to a real
  // class happens above and takes a path, a rider, or a scroll to trigger.
  if (!multiTake && cls !== 'antic') {
    for (const rule of RULES_BY_LEVEL[world.level] ?? []) {
      if (!ruleMatches(rule, world, ctx)) continue;
      const out = rule.build(world, ctx);
      // A success row whose actions still die must name the qualifier the
      // world rule generated — every death teaches, curated or not.
      const flawed = rule.flaw !== null && rule.flaw !== undefined
        ? { ...out, flaw: rule.flaw, lessonId: rule.lessonId, flawKind: rule.flawKind ?? 'said' }
        : withFallbackFlaw(world, out);
      return {
        actions: flawed.actions,
        reading: flawed.reading,
        flaw: flawed.flaw,
        lessonId: flawed.lessonId,
        flawKind: flawed.flawKind ?? null,
        flawSpan: flawed.flaw ? spanIn(raw, rule.flawSpanNoun ?? displayAlias ?? verb) : null,
        ambiguous,
      };
    }
  }

  const fb = buildFallback(world, ctx);
  return {
    actions: fb.actions ?? [],
    reading: fb.reading,
    flaw: fb.flaw ?? null,
    lessonId: fb.lessonId ?? null,
    flawKind: fb.flawKind ?? null,
    flawSpan: fb.flaw ? spanIn(raw, displayAlias ?? verb) : null,
    ambiguous,
    fizzle: fb.fizzle ?? false,
    antic: fb.antic ?? false,
  };
}

// ── the seam ────────────────────────────────────────────────────────────────
/**
 * @param {string} command
 * @param {object} world read-only
 * @returns {{actions: object[], reading: string, flaw: string|null, lessonId: string|null,
 *   flawKind: 'said'|'evidence'|'excess'|null, flawSpan: [number,number]|null,
 *   ambiguous: boolean, antic: boolean, fizzle: boolean}}
 *   The action types are the closed set listed at the top of engine.js.
 */
export function interpret(command, world) {
  const raw = String(command ?? '');
  if (world?.level === 4) return interpretGallery(raw, world);
  if (/_{2,}/.test(raw)) {
    return fizzle('Ah. You were supposed to fill in the blanks. The blanks were the hard part.');
  }
  const norm = normalize(raw);
  if (!norm) return fizzle(`Silence. I grant it, generously. ${knownVerbs(world)}`);

  const clauses = splitClauses(norm);
  if (!clauses.length) return fizzle(`I do a great many things, but that is not yet among them. Try 'help'. ${knownVerbs(world)}`);

  let working = world;
  const readings = [];
  const actions = [];
  let flaw = null, lessonId = null, flawKind = null, flawSpan = null, ambiguous = false, antic = false, fizzled = false;
  const carry = { lastTaken: null };

  for (let i = 0; i < clauses.length; i++) {
    const r = interpretClause(clauses[i], working, raw, carry);
    readings.push(r.reading);
    actions.push(...r.actions);
    ambiguous = ambiguous || r.ambiguous || false;
    antic = antic || r.antic || false;
    fizzled = fizzled || r.fizzle || false;
    if (!flaw && r.flaw) { flaw = r.flaw; lessonId = r.lessonId; flawKind = r.flawKind; flawSpan = r.flawSpan; }

    const lastTake = r.actions.filter((a) => a.type === 'take').at(-1);
    if (lastTake) carry.lastTaken = lastTake.id;

    const sim = run(working, r.actions); // engine is pure; this advances a working clone
    working = sim.world;
    if (working.status !== 'playing') {
      if (working.status === 'dead' && clauses.length > 1) {
        // Emergent L5: a compound died mid-chain; the compounding itself is the flaw.
        flaw = `each clause needs its own qualifiers — you stacked ${clauses.length}, and clause ${i + 1} was the one that got you`;
        lessonId = 'one-step-at-a-time';
        flawKind = 'said';
        const conj = raw.toLowerCase().search(/,| and | then /);
        flawSpan = conj >= 0 ? [conj, Math.min(conj + 5, raw.length)] : null;
        readings.push('The rest of your wish is never billed.');
      }
      break;
    }
  }

  // The context-rot needle: a single-clause wish that succeeds while spending
  // spare words gets counted. Decomposed compounds are exempt — that is craft.
  if (!flaw && actions.length && clauses.length === 1) {
    const wc = norm.split(' ').length;
    if (wc > 15) {
      readings.push(`(Granted — though I needed perhaps six of those ${wc} words. The spares are handles I chose, this once, not to pull.)`);
    }
  }

  // A chain that got even one action off did something; only a wholly enacted
  // nothing is a fizzle. The caller shows this row as unrun, so the difference
  // between 'that did not kill you' and 'that did nothing' reaches the player.
  return { actions, reading: readings.join(' '), flaw, lessonId, flawKind, flawSpan, ambiguous, antic, fizzle: fizzled && !actions.length };
}
