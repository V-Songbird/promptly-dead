# Promptly Dead

A five-room browser puzzle game that teaches prompt engineering through
malicious compliance. You write a plan for a dungeon hero; a genie executes
the worst interpretation that is still literally faithful to each step.
Winning means supplying a complete goal, useful context, real constraints,
and exact references without leaving the dangerous choices to the genie.

- **The Cell Block** teaches unambiguous referents, tools, ordering, routes,
  and complete success criteria.
- **The Vault of the Helpful Dead** teaches evidence, boundaries, dependency
  checks, and high-signal context.
- **The Stacks** teaches exact `@path` references and a fictional manual
  `/old-vaultish` capability selector. Real agent skills may be selected
  automatically when their metadata clearly matches the task.
- **The Gallery of Precedents** teaches showing the pattern instead of
  describing it, and checking your examples for ones that disagree, that are
  about the wrong thing, or that drag an extra step along with them.
- **The Long Garden** teaches briefing something that was never where you are.
  Three clay scouts, one trip each, and a slate that carries where to go, which
  way round, and what to keep doing once it arrives — and nothing else you know.

Each room gets its own plan of at most ten steps. Clearing a room archives
that room's winning prompt and opens a fresh, blank plan for the next room;
steps never leak across rooms. A death preserves the current room's plan and
resumes at its first unproven step after silently reconstructing prior state.

## Status

The five-room campaign is built, playable, and audited. Level 5, **The Long
Garden**, is at v5.3 after three owner passes: the errand is the exit, the
frame got out of the way, and a scout now walks the same garden you do. Every
room's deterministic core, rendered scene, progression, UI and 16-bit-style
audio are live, and the cross-viewport release audit is complete.

[AUDIT.md](AUDIT.md) is the blind-pass audit of 2026-08-12, kept as a record of
what that sweep found and how it was answered. It describes the game as it
stood at four rooms; DESIGN.md is the current contract.

The game plays from a 320px phone to a wide desktop. On a narrow screen each
room label becomes a numbered pin over a legend beneath the scene, so every
exact path and hazard warning is still readable on the first frame, and the pin
is the touch target for props too small to hit on the canvas.

The hybrid 2.5D look is in: every character is a PixelLab pixel-art billboard
facing a fixed camera, while the rooms, collision, lighting and every moving
hazard stay 3D. [PIXEL_ART_PIPELINE.md](PIXEL_ART_PIPELINE.md) holds the visual
contract, the provenance rules, and why the props stayed 3D. If a sprite fails
to load the game silently falls back to its original geometry and plays
exactly the same.

The authoritative current implementation contract is in
[DESIGN.md](DESIGN.md#12-authoritative-as-built-contract-2026-08-11). Official
prompting guidance and the game's deliberate fictional abstractions are mapped
in [PROMPTING_GUIDANCE.md](PROMPTING_GUIDANCE.md).

## Stack

TypeScript ES modules, no framework. `tsdown` bundles `src/main.ts` into
`dist/`, and that folder is the whole site: any static host serves it with no
configuration. Three.js ships committed under `vendor/three/`, is left out of
the bundle, and is reached through the page's import map. Three.js renders
fixed-camera 3D rooms at a pixelated internal resolution, and every character
is a camera-facing pixel-art plane over that geometry. The 3D room stays
authoritative for staging and collision, and the original procedural figures
remain as the fallback.

The genie is a deterministic curated rule engine behind the
`interpret(command, world)` seam. Music and effects are procedural Web Audio
in a 16-bit-console style; playback begins only after a user gesture and can be
muted from the header.

## Art

Sprites are generated with PixelLab and committed under `assets/pixel/`. To
rebuild them, download each character bundle from PixelLab, extract one folder
per character, then:

```bash
npx tsx tools/build-pixel-sheets.mts <bundle-root>
```

That writes every sprite sheet and regenerates `assets/pixel/manifest.ts`,
provenance included. Do not edit the manifest by hand. The PixelLab bearer
token belongs in your environment, never in this repository.

## Run

```bash
npm install
npm start
```

Then open http://localhost:8000. `npm start` builds and then serves `dist/`,
which is the whole site: the build copies `index.html`, `assets/` and `vendor/`
beside the compiled entry, so any static host serves it the same way.

Serving the repository root instead will not work. Its `index.html` asks for
`src/main.js`, which only exists once the build has written it into `dist/`.

The import map points at `vendor/three/three.module.min.js`, which is `three` at
the version pinned in `package.json`, copied from `node_modules/three/build/`
along with its licence. To move to a newer three:

```bash
npm install three@latest
cp node_modules/three/build/three.module.min.js node_modules/three/build/three.core.min.js node_modules/three/LICENSE vendor/three/
```

## Test

```bash
npm test
```

Runs Node's built-in test runner, through `tsx`, over `test/`.

The full gate is lint, types, build, tests and audit in one command:

```bash
npm run check
```

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) first. It covers the gate every change
has to pass, and what a room has to do before it is worth building. Taking part
means agreeing to the [Code of Conduct](CODE_OF_CONDUCT.md).

Found a security problem? Do not open a public issue. Follow
[SECURITY.md](SECURITY.md).

## Privacy

The game collects nothing. No server, no accounts, no analytics. Two values live
in your browser's `localStorage` so you can close the tab and come back.
[PRIVACY.md](PRIVACY.md) has the detail.

## Licence

MIT. See [LICENSE](LICENSE). Three.js is committed under `vendor/three/` with
its own licence beside it. Sprites in `assets/pixel/` are generated with
PixelLab; their provenance is recorded in the manifest and the terms are
PixelLab's.
