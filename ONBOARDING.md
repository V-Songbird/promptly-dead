# Onboarding

This page assumes you have never seen this repository, and that nobody is
available to explain it. By the end of it you will have the game running, you
will know which file to open for the change you have in mind, and you will have
made one.

If you have not played it yet, play it first. Two rooms is enough. The code
will not make sense until the joke does. [README.md](README.md) has the
player's side.

---

## 1. Get it running

You need Node (an LTS version) and Python (only to serve static files).

```bash
git clone https://github.com/V-Songbird/promptly-dead.git
cd promptly-dead
npm install
npm start
```

`npm start` builds the site into `dist/` and serves that folder on
<http://localhost:8000>.

**Serving the repository root will not work.** The root `index.html` asks for
`src/main.js`, which only exists after the build writes it into `dist/`. If you
see a blank page and a 404 for `main.js`, that is what happened.

Now prove the checks pass before you change anything, so you know a later
failure is yours:

```bash
npm run check
```

That is lint, then types, then build, then tests, then `npm audit`. It is the
same command CI runs. There is no second, secret gate.

---

## 2. The shape of the thing

No framework. TypeScript ES modules, bundled by `tsdown`, rendered by Three.js.
The whole game is about ten files.

```
you type a step
      │
      ▼
interpret.ts ──▶ Interpretation { actions, reading, flaw, lessonId }
   (the genie: reads your words, picks the worst honest meaning)
      │
      ▼
engine.ts ────▶ new WorldState  (won / dead / playing)
   (the only place state changes; validates everything it is handed)
      │
      ├──▶ render.ts ──▶ Three.js scene  (+ pixel-billboards.ts for sprites)
      ├──▶ audio.ts   ──▶ Web Audio
      └──▶ main.ts    ──▶ transcript, plan panel, death card, progression
```

| File | What it owns |
| --- | --- |
| `src/model.ts` | Types only. No behaviour at runtime. |
| `src/world.ts` | The five levels **as data**: entities, zones, routes, goals, per-room verbs. |
| `src/rules.ts` | The curated misreading catalog, and the fifteen lesson cards. Data, no machinery. |
| `src/interpret.ts` | The genie. `interpret(command, world)` → `Interpretation`. Pure, total, never throws. |
| `src/engine.ts` | `run(world, actions)`. The single place world state changes, and the trust boundary. |
| `src/plan.ts` | The ten-step plan editor's pure helpers, and session persistence. |
| `src/main.ts` | Wires it together: the retry loop, the transcript, room progression, the UI. |
| `src/render.ts` | Three.js scene. Presentation only, reconciled from world state. |
| `src/pixel-billboards.ts` | Camera-facing pixel-art sprites over that 3D geometry. |
| `src/audio.ts` | Procedural music and effects. No assets, no DOM. |

Two rules hold this together and are worth knowing before you touch anything:

**The genie is deterministic.** No randomness, no model call, no network. Same
words plus same world always produce the same misreading. That is what makes
the whole game testable, and it is why `test/engine.test.ts` can be forty
thousand characters of "this exact sentence kills you".

**`rules.ts` is first-match-wins.** Rows are ordered most-specific-first, and
success rows come before the trap rows they shadow. Adding a row in the wrong
place silently steals matches from the row below it. Adding a row is usually
the fix; moving one is usually the bug.

---

## 3. Where the render lives

Three.js is not bundled. It ships committed under `vendor/three/` and is
reached through the import map in `index.html`. To move to a newer version:

```bash
npm install three@latest
cp node_modules/three/build/three.module.min.js node_modules/three/build/three.core.min.js node_modules/three/LICENSE vendor/three/
```

Rooms, collision, lighting and every moving hazard are real 3D. Characters are
pixel-art planes facing a fixed camera. If a sprite fails to load, the game
silently falls back to the original procedural figure and plays identically —
so a missing sprite is a visual bug, never a gameplay one.

Sprites are generated with PixelLab and committed under `assets/pixel/`. To
rebuild them, download each character bundle, extract one folder per character,
then:

```bash
npx tsx tools/build-pixel-sheets.mts <bundle-root>
```

That writes every sheet and regenerates `assets/pixel/manifest.ts`, provenance
included. **Never hand-edit the manifest.** The PixelLab token belongs in your
environment and never in this repository.
[PIXEL_ART_PIPELINE.md](PIXEL_ART_PIPELINE.md) is the full contract.

---

## 4. Your first change

A safe first task: make one existing misreading fire on one more phrasing.

1. Play the room and get killed by the thing you want to change. Note the exact
   sentence.
2. Find the row in `src/rules.ts` that produced the death — search for the
   flaw text or the `lessonId` shown on the death card.
3. Add a test in `test/engine.test.ts` for your new phrasing, and watch it fail.
4. Change the row's pattern. Check what sits *above* it, because first match
   wins and you may now be shadowed.
5. `npm run check`.

Two commands worth knowing while you do that:

- `npm test` alone runs Node's test runner, through `tsx`, over `test/`.
- Typing `/songbird 3` into the plan input warps you straight to room 3. Rooms
  1 to 5. It gives the new room a fresh, blank plan, which is exactly what you
  want when you are testing a first frame over and over.

---

## 5. Before you propose a new room

Rooms are the expensive kind of change, and most proposed ones do not work. A
room is only worth building if it gives the genie **something to misread**.
Every level needs a winning plan reachable in at most ten steps, an ambiguity
that misfires in a way a player can learn from, and a lesson they can read
afterwards in plain English.

There is a checklist for the wiring — every place a level number is keyed, in
the order that keeps the test suite green. Ask for it before you start, or read
`.claude/skills/new-room/SKILL.md`, which is that checklist.

---

## 6. The documents, and which one is the truth

| Document | Status |
| --- | --- |
| [DESIGN.md](DESIGN.md#12-authoritative-as-built-contract-2026-08-11) | **Authoritative.** The as-built contract. If code and DESIGN disagree, one of them is a bug. |
| [PROMPTING_GUIDANCE.md](PROMPTING_GUIDANCE.md) | Every lesson mapped to the real prompting practice, and which dungeon bits are invented. |
| [PIXEL_ART_PIPELINE.md](PIXEL_ART_PIPELINE.md) | The visual contract and the sprite provenance rules. |
| `ROADMAP.jsonl` | Governs structural work. Read it before you restructure anything. |
| [AUDIT.md](AUDIT.md) | A historical record of the 2026-08-12 blind pass, at four rooms. Not current. |
| [CONTRIBUTING.md](CONTRIBUTING.md) | The house rules and the pull request checklist. |

---

## 7. Getting unstuck

Open an issue. A question is a fine issue. If the answer turns out to be
something this page should have told you, say so and it goes in.
