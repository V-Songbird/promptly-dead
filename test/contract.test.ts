// contract.test.ts — the repository-level promises no unit test covers.
//
// Every other test file proves a module behaves. These three prove things
// about the repository itself that only ever break between modules: the
// renderer a browser actually loads, the deterministic core the genie is built
// on, and the ambiguity that makes a room a room. All three currently hold, so
// this file is a ratchet rather than a bug report.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { CAMPAIGN_LEVELS, WORST, newWorld } from '../src/world.js';
import { isRecord, required } from './helpers.js';

const ROOT = new URL('../', import.meta.url);
const bytes = (rel: string) => readFileSync(new URL(rel, ROOT));
const text = (rel: string) => readFileSync(new URL(rel, ROOT), 'utf-8');

// ---------------------------------------------------------------------------
// The renderer players actually get
// ---------------------------------------------------------------------------
//
// `three` lives twice on purpose. The tests import `node_modules/three`; the
// browser imports `vendor/three/` through index.html's import map, so a clone
// plays with nothing installed. README documents the `cp` that keeps the two
// in step, and until now nothing noticed when only half of it ran. A green
// suite could pass against a renderer no player ever loads.

const VENDORED: readonly (readonly [string, string])[] = [
  ['vendor/three/three.module.min.js', 'node_modules/three/build/three.module.min.js'],
  ['vendor/three/three.core.min.js', 'node_modules/three/build/three.core.min.js'],
  ['vendor/three/LICENSE', 'node_modules/three/LICENSE'],
];

void test('the vendored renderer is the version package.json pins', () => {
  const packageData: unknown = JSON.parse(text('node_modules/three/package.json'));
  const version = isRecord(packageData) ? packageData.version : undefined;
  const installed = required(typeof version === 'string' ? version : undefined, 'installed three version');
  assert.equal(
    text('vendor/three/VERSION').trim(),
    installed,
    `vendor/three/VERSION is stale against the installed three@${installed}. See the refresh command in README.`,
  );
});

for (const [vendored, installed] of VENDORED) {
  void test(`${vendored} is byte-identical to ${installed}`, () => {
    assert.ok(
      bytes(vendored).equals(bytes(installed)),
      `${vendored} differs from ${installed}. See the refresh command in README.`,
    );
  });
}

void test('index.html loads the vendored renderer and no remote one', () => {
  const html = text('index.html');
  assert.match(html, /"three":\s*"\.\/vendor\/three\/three\.module\.min\.js"/);
  assert.doesNotMatch(html, /<script[^>]*\bsrc="https?:/i, 'the page must not fetch script from another host');
});

// The one thing on the page that must be a remote URL: link-preview scrapers do
// not all resolve a relative image against the page, and the game has a home.
void test('the link-preview card is an absolute URL at the site the game lives at', () => {
  const html = text('index.html');
  const home = 'https://v-songbird.github.io/promptly-dead/';
  assert.match(html, new RegExp(`<meta property="og:url" content="${home}"`));
  assert.match(html, new RegExp(`<meta property="og:image" content="${home}assets/brand/`));
});

// ---------------------------------------------------------------------------
// Every verdict the Frame hands down has a plate to say so
// ---------------------------------------------------------------------------
//
// The gallery's seventh record shipped with its death — `overfit` — animating
// the latch and the weight and hanging an empty plate: VERDICT_TEXT and
// VERDICT_STYLE in render.ts are hand-authored tables, and nothing checked them
// against the outcomes model.ts declares. Read as source, like the determinism
// check above, because render.ts needs a browser to import. `formless` is not
// listed: the engine hands it to the room as `rejected`.

const PLATE_OUTCOMES = ['accepted', 'rejected', 'contradiction', 'improvised', 'leak', 'overfit', 'unbounded'];

function tableKeys(source: string, name: string): string[] {
  const start = source.indexOf(`const ${name}`);
  assert.ok(start >= 0, `${name} is missing from render.ts`);
  const body = source.slice(start, source.indexOf('};', start));
  return [...body.matchAll(/^\s*([a-z]+):/gm)].map((match) => match[1] ?? '');
}

void test('every verdict outcome that reaches the Frame has plate text and a style', () => {
  const source = text('src/render.ts');
  const declared = text('src/model.ts');
  for (const outcome of PLATE_OUTCOMES) {
    assert.ok(declared.includes(`'${outcome}'`), `model.ts no longer declares ${outcome}`);
  }
  for (const name of ['VERDICT_TEXT', 'VERDICT_STYLE']) {
    const keys = tableKeys(source, name);
    const missing = PLATE_OUTCOMES.filter((outcome) => !keys.includes(outcome));
    assert.deepEqual(missing, [], `${name} has no row for these verdicts`);
  }
});

// ---------------------------------------------------------------------------
// The deterministic core
// ---------------------------------------------------------------------------
//
// The genie is a curated rule engine, and its verdicts have to be reproducible
// for a death to teach anything: the same plan against the same world must read
// the same way twice. Presentation is free to jitter — flame phases, particle
// velocities, a settle deadline — so the split is by module, not by call.

const LOGIC_MODULES = ['engine.ts', 'interpret.ts', 'plan.ts', 'rules.ts', 'world.ts'];
const NONDETERMINISM = /\b(?:Math\.random|Date\.now|performance\.now)\s*\(|\bnew Date\s*\(/;

// Comment style here is JSDoc blocks and `//` lines, both of which discuss the
// rule they obey. Skipping whole comment lines is enough to keep this honest
// without parsing JavaScript; a trailing comment on a code line would still
// count, which errs toward reporting rather than hiding.
const isComment = (line: string) => /^(?:\/\/|\/\*|\*)/.test(line.trim());

for (const name of LOGIC_MODULES) {
  void test(`src/${name} draws no randomness and reads no clock`, () => {
    const hits = text(`src/${name}`)
      .split('\n')
      .map((line, i) => ({ line, at: i + 1 }))
      .filter(({ line }) => !isComment(line) && NONDETERMINISM.test(line))
      .map(({ at }) => `src/${name}:${at}`);
    assert.deepEqual(hits, [], `the deterministic core must stay reproducible; move this into the presentation layer`);
  });
}

// ---------------------------------------------------------------------------
// Every room gives the genie something to misread
// ---------------------------------------------------------------------------
//
// A room without an ambiguous noun is a room that cannot teach: the player
// writes a loose reference and nothing punishes it. `WORST` is where that
// ambiguity is authored, so a room with no row of its own is a design hole,
// not a style choice.

void test('every room owns at least one worst-choice row', () => {
  const roomless = CAMPAIGN_LEVELS.filter((level) => {
    const ids = new Set(Object.keys(newWorld(level).entities));
    return !WORST.some((row) => row.among.every((id) => ids.has(id)));
  });
  assert.deepEqual(roomless, [], 'a room with nothing to misread cannot teach precision');
});

// `WORST` is one flat table for the whole campaign, which only works because no
// two rooms share an entity id. Break that and a row written for the garden
// starts answering for the cell block.
void test('entity ids are unique across the campaign, so one worst-choice table serves all rooms', () => {
  const owner = new Map<string, number>();
  const shared: string[] = [];
  for (const level of CAMPAIGN_LEVELS) {
    for (const id of Object.keys(newWorld(level).entities)) {
      if (owner.has(id)) shared.push(`${id} is in rooms ${owner.get(id)} and ${level}`);
      owner.set(id, level);
    }
  }
  assert.deepEqual(shared, []);

  const straddling = WORST.filter((row) => new Set(row.among.map((id) => owner.get(id))).size !== 1)
    .map((row) => row.among.join(' / '));
  assert.deepEqual(straddling, [], 'a worst-choice row must name entities from one room');
});

void test('every worst-choice row names entities that exist', () => {
  const known = new Set(CAMPAIGN_LEVELS.flatMap((level) => Object.keys(newWorld(level).entities)));
  const ghosts = [...new Set(WORST.flatMap((row) => row.among).filter((id) => !known.has(id)))];
  assert.deepEqual(ghosts, [], 'a row naming a deleted entity can never fire');
});
