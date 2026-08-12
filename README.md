# Promptly Dead

A one-level browser puzzle game that teaches prompt engineering through
malicious compliance. You type commands to a hero in a dungeon; a genie
executes the **worst interpretation that is still literally faithful** to
your words. "Take the key" when two keys are visible? The genie picks the
one on the living monster's belt. Winning requires genuinely precise
commands — the same skill that makes prompts work on a real AI.

## Status

Built and playable. The full game design — level, misreading catalog, win
path, architecture — lives in [DESIGN.md](DESIGN.md). Build order lives in
`ROADMAP.jsonl` (all eight tasks done).

## Stack

Vanilla JavaScript ES modules. No framework, no build step, zero npm
dependencies. The v1 genie is a curated rule engine; the architecture keeps
one clean seam (`interpret(command, world)`) so a live-LLM genie can become
an opt-in later.

## Run

ES modules need a static server (not `file://`):

```bash
python -m http.server
```

Then open http://localhost:8000.

## Test

```bash
npm test
```

Runs Node's built-in test runner over `test/`.
