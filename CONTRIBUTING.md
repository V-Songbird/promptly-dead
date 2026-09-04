# Contributing

Thanks for looking. Promptly Dead is a small, deliberate game: three rooms and
a wing of two more, a deterministic genie, and no framework. Changes are
welcome when they keep it that way.

## New here?

[ONBOARDING.md](ONBOARDING.md) starts from a fresh clone and assumes you know
nothing about this repository. It gets the game running, maps which file does
what, and walks you through a first change. Start there, then come back.

## Before you write code

Read [DESIGN.md](DESIGN.md#12-authoritative-as-built-contract-2026-08-11). It is
the authoritative as-built contract, not a wish list. `PROMPTING_GUIDANCE.md`
maps every lesson a room teaches to the real prompting practice behind it, and
`ROADMAP.jsonl` governs structural work in this repository.

Open an issue before a large change. A room rework, a new level, or anything
that touches the interpreter seam is worth agreeing on first.

## The gate

Every change has to pass the same command CI runs:

```bash
npm run check
```

That is lint, types, build, tests and `npm audit`, in that order. A pull request
that does not pass it will not be merged.

## What a room has to do

A room is only worth building if it gives the genie something to misread. Every
level needs:

- A winning plan that exists and is reachable in at most ten steps.
- An ambiguity that misfires in a way the player can learn from.
- A lesson the player can read after the death, in plain English.

Rules of the house:

- **Deterministic.** The genie is a curated rule engine behind
  `interpret(command, world)`. No randomness, no model calls, no network.
- **No new dependencies** for what a few lines cover. Three.js is the only
  runtime dependency and it ships committed under `vendor/three/`.
- **Plain English** in everything the player reads. Short sentences, small words.
- **Sprites come from the pipeline.** Generate them with
  `tools/build-pixel-sheets.mts`; never hand-edit `assets/pixel/manifest.ts`.
  See [PIXEL_ART_PIPELINE.md](PIXEL_ART_PIPELINE.md).
- **Secrets stay out.** The PixelLab token lives in your environment.

## Pull requests

- One concern per pull request.
- Say what changed and why. Link the issue or the roadmap entry.
- Add or update tests under `test/` for anything the genie can now do.
- Keep the diff as short as the change allows.

## Code of conduct

Taking part here means agreeing to the [Code of Conduct](CODE_OF_CONDUCT.md).
