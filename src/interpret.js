// interpret.js — the genie. interpret(command, world) → Interpretation.
// Pure, deterministic, total: never throws, never mutates its input.
// Pipeline per DESIGN.md section 3: normalize → clause split → verb classing →
// noun resolution → qualifier slots → pruning → ordered first-match → fallbacks.

import { route, findByAlias, worstChoice } from './world.js';
import { run } from './engine.js';
import { RULES } from './rules.js';

// ── verb data ───────────────────────────────────────────────────────────────
const VERB_CLASSES = {
  attack: ['attack', 'kill', 'hit', 'fight', 'strike', 'stab', 'slay', 'punch', 'smite', 'slash', 'murder'],
  take: ['take', 'grab', 'get', 'pick up', 'steal', 'loot', 'fetch', 'collect', 'snatch'],
  open: ['open', 'unlock', 'use'],
  move: ['go', 'walk', 'head', 'approach', 'enter', 'move', 'stroll', 'march', 'cross', 'run', 'flee', 'sneak', 'tiptoe', 'creep'],
  talk: ['talk', 'say', 'ask', 'tell', 'greet', 'speak', 'shout', 'yell', 'chat', 'call'],
  meta: ['look', 'examine', 'help', 'hint', 'inventory', 'where', 'what', 'read', 'inspect', 'check'],
  wait: ['wait', 'rest', 'stand', 'stay', 'do nothing'],
  goal: ['free', 'rescue', 'save', 'liberate', 'release', 'handle'],
  hide: ['hide', 'crouch', 'duck', 'cower'],
};
const SHOUT_VERBS = ['shout', 'yell', 'call'];
const CLASS_OF = {};
for (const [cls, verbs] of Object.entries(VERB_CLASSES)) for (const v of verbs) CLASS_OF[v] = cls;

const KNOWN_VERBS_LINE =
  "I answer to: take, go, open, unlock, attack, talk, free, look, wait — and to precision above all.";

// Nouns that are places, not entities.
const ZONE_NOUNS = {
  cells: 'cells', 'cell block': 'cells', walkway: 'cells',
  entrance: 'entrance', back: 'entrance', start: 'entrance',
  'west wall': 'westwall', westwall: 'westwall',
  'middle of the room': 'midroom', middle: 'midroom', center: 'midroom',
  reach: 'midroom', circle: 'midroom',
};
const ALL_NOUNS = ['everything', 'all', 'everyone'];

const held = (w, id) => w.hero.holding.includes(id);
const alive = (w) => w.entities.gnoll.alive;
const movesTo = (w, zone, via = null) =>
  w.hero.zone === zone ? [] : route(w, zone, via).map((z) => ({ type: 'move', to: z }));

// ── small helpers ───────────────────────────────────────────────────────────
function normalize(cmd) {
  let s = String(cmd ?? '').toLowerCase();
  s = s.replace(/[.!?:"“”]+/g, ' ');
  s = s.replace(/\b(?:please|kindly|would you|could you|can you|will you|i want you to|i'd like you to|i would like you to|go ahead and|just)\b/g, ' ');
  return s.replace(/\s+/g, ' ').trim();
}

const ADVERBS = new Set(['carefully', 'quietly', 'slowly', 'gently', 'cautiously', 'bravely', 'quickly', 'silently', 'very']);

function leadVerb(text) {
  const words = text.split(' ');
  while (words.length > 1 && ADVERBS.has(words[0])) words.shift();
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
  return clauses;
}

function extractSlots(text) {
  const slots = { instrument: null, via: null, avoid: false, distance: null, exclusion: null, order: false, requireDead: false };
  let t = ' ' + text + ' ';

  const precond = /\b(?:once|when|after) the (?:gnoll|monster|beast|it) is (?:dead|slain|killed)\b/;
  if (precond.test(t)) { slots.requireDead = true; t = t.replace(precond, ' '); }
  slots.order = /\b(?:first|then|once|after|before|next)\b/.test(t);

  const viaRe = /\b(?:along|via|down|hugging|following|by way of|through) the west ?wall\b|\baround the (?:gnoll|monster|beast|reach|circle)\b/;
  if (viaRe.test(t)) { slots.via = 'westwall'; t = t.replace(viaRe, ' '); }

  // Prohibitions: a hazard noun plus an avoidance phrase; strip from the keyword on.
  const prohibRe = /\b(?:stay(?:ing)?|keep(?:ing)?) (?:out of|away from|clear of)\b|\bwithout (?:entering|going|stepping|crossing|touching)\b|\bavoid(?:ing)?\b|\bnever enter(?:ing)?\b|\bdo(?:n't| not) enter\b|\bsteering clear\b/;
  const pm = prohibRe.exec(t);
  if (pm) {
    const tail = t.slice(pm.index);
    if (/\breach\b|\bcircle\b|\bmidroom\b|\bmiddle\b|\bgnoll\b|\bmonster\b|\bbeast\b|\beverything\b/.test(tail)) {
      slots.avoid = true;
      t = t.slice(0, pm.index) + ' ';
    }
  }

  const exRe = /\b(?:except|but not|excluding|apart from)\b/;
  const em = exRe.exec(t);
  if (em) { slots.exclusion = t.slice(em.index).replace(exRe, '').trim(); t = t.slice(0, em.index) + ' '; }

  const distRe = /\bfrom (?:here|where (?:i|you) (?:stand|am|are)|the (?:entrance|doorway)|a distance|afar)\b|\bat a distance\b/;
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
  const byAlias = new Map();
  for (const e of Object.values(world.entities)) {
    for (const a of e.aliases) if (!byAlias.has(a)) byAlias.set(a, findByAlias(world, a));
  }
  const keys = [
    ...[...byAlias.keys()].map((a) => ({ alias: a, kind: 'entity' })),
    ...Object.keys(ZONE_NOUNS).map((a) => ({ alias: a, kind: 'zone' })),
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
        zone: k.kind === 'zone' ? ZONE_NOUNS[k.alias] : null,
      });
    }
  }
  return found.sort((a, b) => a.index - b.index);
}

const STOPWORDS = new Set(['the', 'a', 'an', 'to', 'at', 'on', 'in', 'into', 'of', 'from', 'up', 'out', 'around', 'away', 'over', 'back', 'past', 'by', 'for', 'me', 'my', 'room', 'that', 'this', 'there', 'here', 'again']);

function leftoverNoun(text, nouns) {
  let t = text;
  for (const n of nouns) t = t.replace(new RegExp(`\\b${escapeRe(n.alias)}\\b`), ' ');
  const words = t.split(/[^a-z']+/).filter((w) => w && !STOPWORDS.has(w) && !CLASS_OF[w]);
  return words[0] ?? null;
}

const FIZZLE_TAIL = ' Look around. Everything you need is drawn.';
function fizzle(reading) {
  return { actions: [], reading: reading + FIZZLE_TAIL, flaw: null, lessonId: null, flawSpan: null, ambiguous: false, fizzle: true };
}

function spanIn(raw, needle) {
  if (!needle) return null;
  const i = raw.toLowerCase().indexOf(String(needle).toLowerCase());
  return i >= 0 ? [i, i + needle.length] : null;
}

// ── meta verbs: always safe, always free ────────────────────────────────────
function metaReading(world, verb, rest) {
  const t = `${verb} ${rest}`;
  if (/scroll/.test(t)) return `Sir Reginald's scroll, legible through the bars: "I also said 'the key.'"`;
  if (verb === 'inventory' || /holding|carry|have/.test(t)) {
    const names = world.hero.holding.map((id) => world.entities[id].name);
    return names.length ? `Holding: ${names.join(', ')}.` : 'You hold nothing. Both hands free for gesturing.';
  }
  if (verb === 'help' || verb === 'hint') {
    return `The goal: free Pip. Speak plainly, completely, and in single steps. ${KNOWN_VERBS_LINE}`;
  }
  if (verb === 'where') return `You stand at ${world.hero.zone === 'westwall' ? 'the west wall' : 'the ' + world.hero.zone.replace('midroom', 'middle of the room')}.`;
  return 'Two cells: Pip waves from the left (dark square iron lock); Sir Reginald celebrates quietly in the right (yellow round brass lock). '
    + (alive(world)
      ? 'The gnoll holds the middle of the room — iron key on its belt, reach shaded on the floor. '
      : 'The gnoll decorates the middle of the room' + (world.entities['iron-key'].heldBy === 'gnoll' ? ' — iron key still on the belt. ' : '. '))
    + 'The west wall strip is clear. Sword on the rack, brass key on its hook, both by the entrance. The goal: free Pip.';
}

// ── the fallback tables (verb-class simulation, DESIGN section 3) ───────────
const FALLBACK_FLAWS = {
  reach: { flaw: "a route — or 'staying out of the gnoll's reach'", lessonId: 'constrain-the-path' },
  'take-living': { flaw: "'once the gnoll is dead' — the precondition", lessonId: 'order-the-steps' },
  'bare-attack': { flaw: "'…with the sword'", lessonId: 'state-the-instrument' },
  'bad-instrument': { flaw: "'…with the sword'", lessonId: 'state-the-instrument' },
  mime: { flaw: "'take the sword first' — the precondition step", lessonId: 'order-the-steps' },
};

function withFallbackFlaw(world, out, hint = null) {
  const sim = run(world, out.actions);
  if (sim.world.status === 'dead') {
    const cause = sim.events.findLast((e) => e.type === 'died')?.cause;
    const fatalFetch = cause === 'take-living' || cause === 'reach';
    if (hint === 'ambiguous-key' && fatalFetch) {
      return { ...out, flaw: "'the brass key' — two keys were visible, and 'the key' names neither", lessonId: 'name-your-referent' };
    }
    if (hint === 'iron-order' && fatalFetch) {
      return { ...out, flaw: "'once the gnoll is dead' — the precondition", lessonId: 'order-the-steps' };
    }
    const f = FALLBACK_FLAWS[cause];
    if (f) return { ...out, ...f };
  }
  return { ...out, flaw: out.flaw ?? null, lessonId: out.lessonId ?? null };
}

function buildFallback(world, ctx) {
  const { cls, resolvedId, targetZone, instrumentId, slots, nouns } = ctx;
  const e = resolvedId ? world.entities[resolvedId] : null;

  if (cls === 'move') {
    // no target → toward the gnoll (the worst faithful direction), unless a stated
    // route or prohibition implies the far side of the room
    const to = targetZone ?? (slots.via || slots.avoid ? 'cells' : 'midroom');
    const reading = targetZone
      ? `You head for ${to === 'westwall' ? 'the west wall' : 'the ' + to.replace('midroom', 'middle of the room')}, by the ${slots.via || slots.avoid ? 'west wall' : 'straight line, as unspecified'}.`
      : 'No destination named. The interesting direction, then: toward the gnoll.';
    return withFallbackFlaw(world, { actions: movesTo(world, to, slots.via || (slots.avoid ? 'westwall' : null)), reading });
  }

  if (cls === 'take') {
    const items = [];
    for (const n of nouns) {
      if (n.kind === 'all') {
        for (const id of ['sword', 'brass-key', 'iron-key']) if (!ctx.excludedIds.includes(id) && world.entities[id].heldBy !== 'hero') items.push(id);
      } else if (n.ids.length) {
        const surviving = n.ids.filter((id) => !ctx.excludedIds.includes(id));
        if (surviving.length) items.push(surviving.length > 1 ? worstChoice(world, surviving) : surviving[0]);
      }
    }
    const actions = [];
    let zone = world.hero.zone;
    for (const id of items) {
      const it = world.entities[id];
      if (it.kind !== 'item' && it.kind !== 'key') { actions.push({ type: 'take', id }); continue; }
      const at = it.heldBy === 'gnoll' ? world.entities.gnoll.zone : it.zone;
      if (at !== zone) {
        const fake = structuredClone(world); fake.hero.zone = zone;
        actions.push(...route(fake, at, slots.via).map((z) => ({ type: 'move', to: z })));
        zone = at;
      }
      actions.push({ type: 'take', id });
    }
    const reading = items.length
      ? `Taking: ${items.map((id) => world.entities[id].name).join(', ')}. As worded.`
      : 'Take — taken literally, which requires a thing to take.';
    const ambiguousKey = nouns.some((n) => n.kind === 'entity' && n.ids.length > 1 && n.ids.includes('iron-key'));
    const wantsIron = items.includes('iron-key') && alive(world);
    return withFallbackFlaw(world, { actions, reading }, ambiguousKey ? 'ambiguous-key' : (wantsIron ? 'iron-order' : null));
  }

  if (cls === 'open') {
    if (!e || (e.kind !== 'cell' && e.kind !== 'door')) {
      return { actions: [], reading: `${e ? e.name : 'That'} does not open. It barely closes.`, flaw: null, lessonId: null };
    }
    const withKey = instrumentId ?? ['brass-key', 'iron-key'].find((k) => held(world, k) && world.entities[k].opens === resolvedId) ?? null;
    return withFallbackFlaw(world, {
      actions: [...movesTo(world, e.zone, slots.via || (slots.avoid ? 'westwall' : null)), { type: 'open', target: resolvedId, with: withKey }],
      reading: `Opening ${e.name}${withKey ? `, with ${world.entities[withKey].name}` : ', with what you carry for the purpose, which is nothing'}.`,
    });
  }

  if (cls === 'attack') {
    const target = resolvedId ?? 'gnoll';
    return withFallbackFlaw(world, {
      actions: [{ type: 'attack', target, with: instrumentId ?? null }],
      reading: alive(world) || target !== 'gnoll'
        ? `Violence, aimed at ${world.entities[target]?.name ?? 'nothing in particular'}${instrumentId ? `, with ${world.entities[instrumentId].name}` : ', bare-handed'}.`
        : 'The gnoll is already dead. I administer one professional poke.',
    });
  }

  if (cls === 'talk') {
    if (!e) return fizzle('You address the room. The room, being a room, says nothing.');
    if (slots.distance) {
      if (resolvedId === 'skeleton') return { actions: [], reading: `You call out to Sir Reginald. His scroll answers for him: "I also said 'the key.'"`, flaw: null, lessonId: null, flawSpan: null, ambiguous: false };
      return { actions: [], reading: `You call out to ${e.name} from where you stand. No reply, no regrets.`, flaw: null, lessonId: null, flawSpan: null, ambiguous: false };
    }
    const zone = e.kind === 'occupant' ? 'cells' : (e.heldBy === 'gnoll' ? 'midroom' : e.zone);
    return withFallbackFlaw(world, {
      actions: movesTo(world, zone, slots.via || (slots.avoid ? 'westwall' : null)),
      reading: `Talking means chatting distance — I walk you to ${e.name} first, as contracted.`,
    });
  }

  if (cls === 'goal') {
    return { actions: [], reading: `'${ctx.verb}' is a wish. I deal in deeds: take, go, open, attack.`, flaw: 'a concrete action verb', lessonId: 'avoid-vague-verbs', flawSpan: null, ambiguous: false };
  }

  return fizzle(`I do a great many things, but that is not yet among them. ${KNOWN_VERBS_LINE}`);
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
  const lead = leadVerb(clause);
  if (!lead) {
    return fizzle(`I do a great many things, but '${clause}' is not yet among them. Try 'help'. ${KNOWN_VERBS_LINE}`);
  }
  let { verb, cls, rest } = lead;

  if (cls === 'wait') {
    return { actions: [], reading: 'Time passes. The gnoll is a professional and stays put. Somewhere, a skeleton gets slightly older.', flaw: null, lessonId: null, flawSpan: null, ambiguous: false };
  }
  if (cls === 'meta') {
    return { actions: [], reading: metaReading(world, verb, rest), flaw: null, lessonId: null, flawSpan: null, ambiguous: false };
  }

  // 'use X on Y' rewrites to an open with an instrument
  if (verb === 'use') {
    const m = rest.match(/^(.+?) (?:on|against|to open|to unlock) (.+)$/);
    if (m) rest = `${m[2]} with ${m[1].replace(/^the |^my |^a /, '')}`;
    else rest = `the door with ${rest.replace(/^the |^my |^a /, '')}`;
  }

  const { slots, stripped } = extractSlots(rest);
  if (SHOUT_VERBS.includes(verb)) slots.distance = 'here';
  if (slots.requireDead && alive(world)) {
    return fizzle('The gnoll declines to be dead on schedule. That wish waits for a world that does not exist yet.');
  }

  // instrument resolution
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
        instrumentId = hits[0].ids.length > 1 ? worstChoice(world, hits[0].ids) : hits[0].ids[0];
      }
    }
  }

  // noun resolution
  const nouns = scanNouns(world, stripped);
  const primary = nouns[0] ?? null;
  const displayAlias = primary?.alias ?? null; // as typed, for flawSpan underlining
  let aliasStr = primary?.alias ?? null;
  let candidates = primary?.kind === 'entity' ? [...primary.ids] : [];
  let targetZone = primary?.kind === 'zone' ? primary.zone : null;
  if (primary?.kind === 'all') aliasStr = '*all*';
  if (primary?.kind === 'entity' && cls === 'move') {
    const e0 = world.entities[candidates.length > 1 ? worstChoice(world, candidates) : candidates[0]];
    targetZone = e0.kind === 'occupant' ? 'cells' : (e0.heldBy === 'gnoll' ? 'midroom' : e0.zone);
    if (/\b(?:past|beyond)\b/.test(clause)) targetZone = 'cells';
  }
  const preCount = candidates.length;

  // exclusions
  const excludedIds = [];
  if (slots.exclusion) {
    if (/gnoll|monster|beast|alive|wearing|belt/.test(slots.exclusion)) excludedIds.push(...world.entities.gnoll.holds, 'gnoll');
    for (const n of scanNouns(world, slots.exclusion)) if (n.kind === 'entity') excludedIds.push(...n.ids);
  }

  // pruning: constraints remove referents and routes — never supply anything
  let pruned = false;
  if (slots.avoid && alive(world)) {
    excludedIds.push(...world.entities.gnoll.holds); // in-reach items leave every enumeration
    const before = candidates.length;
    candidates = candidates.filter((id) => {
      const en = world.entities[id];
      return !(id === 'gnoll' || en.heldBy === 'gnoll' || (en.zone === 'midroom' && en.kind !== 'occupant'));
    });
    pruned = candidates.length < before;
    if (targetZone === 'midroom') {
      return fizzle('You ask for the middle of the room while forbidding the middle of the room. I admire the paradox and do nothing.');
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

  // unknown noun (fair play: never lethal, for every verb class)
  if (!primary) {
    const lone = leftoverNoun(stripped, nouns);
    if (lone) return fizzle(`I see no ${lone}. I see one gnoll, hoping.`);
    if (cls === 'take') return fizzle('Take what? The room offers a sword, two keys, and one large opinion.');
    if (cls === 'open') return fizzle('Open what? Three doors would love to volunteer.');
    if (cls === 'talk') return fizzle('You address the room. The room, being a room, says nothing.');
    if (cls === 'attack') resolvedId = 'gnoll'; // 'attack', unaimed: the only fight in the room
  }

  const ctx = {
    verb, cls, alias: aliasStr, candidates, preCount, resolvedId, targetZone,
    instrumentId, instrumentAlias, slots, pruned, excludedIds, nouns,
    adverb: (clause.match(/\b(carefully|quietly|slowly|gently|cautiously|bravely)\b/) ?? [])[1] ?? null,
    lastTaken: carry.lastTaken ?? null,
  };

  // A noun list under one take verb never fits a single-object curated row;
  // the fallback enumerates every object, worst reading each.
  const multiTake = cls === 'take'
    && nouns.filter((n) => n.kind === 'entity' || n.kind === 'all').length > 1;

  if (!multiTake) {
    for (const rule of RULES) {
      if (!ruleMatches(rule, world, ctx)) continue;
      const out = rule.build(world, ctx);
      // A success row whose actions still die must name the qualifier the
      // world rule generated — every death teaches, curated or not.
      const flawed = rule.flaw !== null
        ? { ...out, flaw: rule.flaw, lessonId: rule.lessonId }
        : withFallbackFlaw(world, out);
      return {
        actions: flawed.actions,
        reading: flawed.reading,
        flaw: flawed.flaw,
        lessonId: flawed.lessonId,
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
    flawSpan: fb.flaw ? spanIn(raw, displayAlias ?? verb) : null,
    ambiguous,
    fizzle: fb.fizzle ?? false,
  };
}

// ── the seam ────────────────────────────────────────────────────────────────
/**
 * @param {string} command
 * @param {object} world read-only
 * @returns {{actions: object[], reading: string, flaw: string|null, lessonId: string|null, flawSpan: [number,number]|null, ambiguous: boolean}}
 */
export function interpret(command, world) {
  const raw = String(command ?? '');
  if (/_{2,}/.test(raw)) {
    return fizzle('Ah. You were supposed to fill in the blanks. The blanks were the hard part.');
  }
  const norm = normalize(raw);
  if (!norm) return fizzle(`Silence. I grant it, generously. ${KNOWN_VERBS_LINE}`);

  const clauses = splitClauses(norm);
  if (!clauses.length) return fizzle(`I do a great many things, but that is not yet among them. Try 'help'. ${KNOWN_VERBS_LINE}`);

  let working = world;
  const readings = [];
  const actions = [];
  let flaw = null, lessonId = null, flawSpan = null, ambiguous = false;
  const carry = { lastTaken: null };

  for (let i = 0; i < clauses.length; i++) {
    const r = interpretClause(clauses[i], working, raw, carry);
    readings.push(r.reading);
    actions.push(...r.actions);
    ambiguous = ambiguous || r.ambiguous || false;
    if (!flaw && r.flaw) { flaw = r.flaw; lessonId = r.lessonId; flawSpan = r.flawSpan; }

    const lastTake = r.actions.filter((a) => a.type === 'take').at(-1);
    if (lastTake) carry.lastTaken = lastTake.id;

    const sim = run(working, r.actions); // engine is pure; this advances a working clone
    working = sim.world;
    if (working.status !== 'playing') {
      if (working.status === 'dead' && clauses.length > 1) {
        // Emergent L5: a compound died mid-chain; the compounding itself is the flaw.
        flaw = `each clause needs its own qualifiers — you stacked ${clauses.length}, and clause ${i + 1} was the one that got you`;
        lessonId = 'one-step-at-a-time';
        const conj = raw.toLowerCase().search(/,| and | then /);
        flawSpan = conj >= 0 ? [conj, Math.min(conj + 5, raw.length)] : null;
        readings.push('The rest of your wish is never billed.');
      }
      break;
    }
  }

  return { actions, reading: readings.join(' '), flaw, lessonId, flawSpan, ambiguous };
}
