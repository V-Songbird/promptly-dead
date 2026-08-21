---
name: new-room
description: "Add a room to the Promptly Dead campaign. Every place a level number is keyed, in the order that keeps the suite green, plus the design rules a room has to satisfy before it is worth building. Use when adding a sixth room or a new level, reworking an existing room's data, or checking that a half-finished room is wired everywhere."
---

# Adding a room

Five rooms exist. The shape is known, and most of the cost is wiring, not
design. `CAMPAIGN_LEVELS` in `src/world.js` derives from the keys of `LEVELS`,
so adding a level entry is what makes a room exist — and it immediately turns
every level-keyed table into a hole the tests will find.

Work in this order. The suite goes red at step 2 and comes back green at the
end; that is the intended path, not a mistake.

## 1. Design it before you build it

A room has to earn its place. Check all four:

- **It teaches one thing.** Name the lesson before writing a line of data.
- **It gives the genie something to misread.** This is the house rule. At
  least one noun in the room must fit two entities, so a loose reference picks
  the wrong one. Without this the room cannot punish imprecision, and
  `test/contract.test.js` will fail the room outright.
- **It is winnable.** Write the winning plan by hand first. If you cannot, the
  room is not designed yet.
- **Its failure is funny, not mean.** `DESIGN.md` section 5 holds the voice.

Read the room designs already written: `DESIGN.md` sections 2, 8, 10, 11
and 14. Section 12 is the authoritative as-built contract and wins over all of
them where they disagree.

## 2. World data — `src/world.js`

Add the `LEVELS[n]` entry. Existing entries are the template; a room uses the
keys it needs:

`zones`, `routes`, `entities`, `zoneNouns`, `hazardTail`, `viaWords`,
`lootOrder`, `worstDirection`, `attackDefault`.

`zones[0]` is where the hero starts. `entities` is a function returning a fresh
map, because `newWorld` must never hand out shared state.

Then, in the same file:

- `ROOM_GOALS[n]` — one line, what winning means.
- `ROOM_VERBS[n]` — the verbs this room truly answers to, and no others.
- `WORST` — at least one row whose `among` ids all belong to this room. Entity
  ids must be unique across the whole campaign; one flat table serves every
  room only because of that.

If the room needs extra state on the world, add it in `newWorld` the way
levels 4 and 5 do.

## 3. Rules and lessons — `src/rules.js`

- Add `RULES<n>` and register it in `RULES_BY_LEVEL`. This is optional: level 4
  is judged by `judgeGalleryAnswer` instead of a rules array, so a room with a
  bespoke mechanic can skip it.
- Add any new lesson ids to `LESSONS`. `LESSONS` is the only place a lesson
  title is true.
- If the room claims an antic verb for its own mechanic, exempt exactly that
  claim. The antic sweep in the tests checks every verb against every noun in
  every room, and it exempts nothing it was not told about.

## 4. Presentation

Every one of these is keyed by level. Miss one and the room renders as a
fallback or throws.

| File | Table |
| --- | --- |
| `src/render.js` | `ZONE_XY`, `SPOT_XY`, `CAM`, `ARIA`, `BUILDERS`, `FOGS` |
| `src/render.js` | the per-level branch in the reconcile near the bottom |
| `src/audio.js` | `ROOM_THEMES` |
| `src/main.js` | `ROOM_DIVIDERS`, `CHECKPOINT_LABELS` |

`BUILDERS[n]` points at a `buildLevel<n>()` that returns the room group.
`ARIA[n]` describes what is drawn and never what it means — it is the blind
player's view of the same scene, not a hint.

Presentation owns nothing. Game truth stays in JSON-safe world state; render,
animation, audio and particles cannot authorize an action.

## 5. Tests

- `test/game.test.js` sweeps `CAMPAIGN_LEVELS`, so several of its tests start
  covering the new room the moment it exists.
- `test/audio.test.js` asserts `Object.keys(ROOM_THEMES)` equals
  `CAMPAIGN_LEVELS`. This is the fastest signal that a room is half-wired.
- `test/contract.test.js` enforces the misread rule and id uniqueness.
- Add the room's own tests: the winning plan reaches `won`, each `WORST` row
  fires on the loose phrasing a player would type, each new lesson is
  reachable, and the route cannot be skipped.

Run them with node from fnm:

```bash
fnm env --use-on-cd | Out-String | Invoke-Expression; npm test
```

## 6. Documentation and governance

- Add a `DESIGN.md` section for the room, and update section 12 if the room
  changes anything the as-built contract states.
- Update `README.md`. It names the rooms and their lessons.
- Add the entry to `ROADMAP.jsonl` — it governs this repository. Record
  `planned_touches`, and the commit when it lands.

## 7. Audit it

Run the `room-auditor` agent against the new level. It executes candidate plans
through the real modules rather than reading them, and it checks the things a
test cannot decide: that the room is still hard, and that every lesson it can
emit is reachable.
