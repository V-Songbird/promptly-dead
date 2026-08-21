// contract.test.js — the repository-level promises no unit test covers.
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
