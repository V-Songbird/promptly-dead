# Promptly Dead

A two-level browser puzzle game that teaches prompt engineering through
malicious compliance. You type commands to a hero in a dungeon; a genie
executes the **worst interpretation that is still literally faithful** to
your words. "Take the key" when two keys are visible? The genie picks the
one on the living monster's belt. Winning requires genuinely precise
commands — the same skill that makes prompts work on a real AI.

Level 1, the Cell Block, teaches the basics. Level 2, the Vault of the
Helpful Dead, takes the training wheels off: trust traps, false
affordances, and a one-use resource — with every tell drawn in the scene.
Level 3, the Stacks, teaches exact reference: cite scrolls by
`@shelf/name.md` path, invoke the `/old-vaultish` reading skill by name,
and never ask a genie to guess which scroll you meant.

## Status

Built and playable. The full game design — level, misreading catalog, win
path, architecture — lives in [DESIGN.md](DESIGN.md). Build order lives in
`ROADMAP.jsonl` (all eight tasks done).

## Stack

Vanilla JavaScript ES modules. No framework, no build step, one runtime
dependency: [three](https://threejs.org/) renders the scene — low-poly
PS1-era 3D on a fixed camera, import-mapped straight from `node_modules`.
The v1 genie is a curated rule engine; the architecture keeps one clean
seam (`interpret(command, world)`) so a live-LLM genie can become an
opt-in later.

## Run

Install once, then serve statically (ES modules need a server, not `file://`):

```bash
npm install
python -m http.server
```

Then open http://localhost:8000.

## Test

```bash
npm test
```

Runs Node's built-in test runner over `test/`.
