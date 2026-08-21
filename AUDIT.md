# Blind-pass audit — Promptly Dead

> **Historical record, not current state.** This is the repository as it stood on
> 2026-08-12: four rooms, 55 roadmap entries, JavaScript sources. Since then the
> game gained The Long Garden and every source file moved to TypeScript, so file
> names, line numbers and counts below are the ones this sweep saw. Kept because
> a blind pass that only survives as a diff teaches nothing. For what is true
> now, read [DESIGN.md](DESIGN.md) and [README.md](README.md).

**Date:** 2026-08-12 · **Scope:** whole repository at `finish-campaign`, 55/55 roadmap
entries done, `npm test` 267/267 green in 4.6s.
**Status: implemented.** Every finding below was carried out in the order given in
[§8](#8-suggested-order), recorded as roadmap entries 056–063, and verified by
`npm test` (280/280) plus a full four-room playthrough in the browser. One
deliberate departure is recorded under F35: the two engine guards were kept,
because they sit at the trust boundary `engine.js` promises to hold whoever
produced the action.

This was a discovery pass, not a review of a change. Nine independent lenses swept the
code, the tests, the design documents and the teaching design; every finding was then
attacked by a separate reader whose job was to refute it. **71 raw findings went in, 35
survived that attack, 26 more were refused outright as taste, addition-for-its-own-sake,
or things `DESIGN.md` had already decided on purpose.** Two later passes looked
specifically for what the first nine had failed to look at — the seams *between* modules,
and the first ten minutes from a new player's seat — and added 21 more.

The refused ones are listed too, in [§7](#7-what-not-to-do), because a blind pass that
only reports hits is not a blind pass.

---

## 1. Verdict

**The game is in good shape and the design is not the problem.** Every structural
criticism a fresh reader would reach for — "the rooms print their own answers", "room 4
is overloaded", "the hint ladder should re-arm per room", "`DESIGN.md` is layered and
confusing" — is already diagnosed and decided in the document, most of them by an owner
verdict inside the last two weeks. The v5 depth pass (`DESIGN.md` §13, roadmaps 053–055)
is the same criticism, already shipped.

What the pass actually found is three different things:

1. **A small number of real player-facing defects**, one of which breaks the game's own
   central promise. `take the warden's key without touching the stand` kills the hero,
   and the death card then tells them to say "pedestal" — while the vault's own prose
   calls it "the stand" three times. That is the pipeline punishing precision, which
   `DESIGN.md:260` forbids structurally.
2. **A feedback channel that lies.** A plan step that does nothing goes green, exactly
   like a step that worked. The `fizzle` flag that could say otherwise is computed
   twenty times and dropped at the seam.
3. **About 90 lines of dead weight** — fields written and never read, guards that cannot
   fire, tables half-populated with vocabulary the engine never emits. Individually
   trivial. Collectively they are the reason a reader has to work to trust this codebase,
   which is the one thing a codebase this well-written should not cost.

Nothing here is urgent. Nothing here is a rewrite. The largest single item is two lines.

---

## 2. Method, and its one hole

| Phase | Agents | What they did |
|---|---|---|
| Survey | 9 | engine+world · interpret · rules · render · shell · tests · pedagogy · doc drift · a11y/security/build |
| Verify | 13 | adversarial re-read of every finding at its cited lines, instructed to default to refuted |
| Blind spots | 2 | module seams and import graph · the first ten minutes from the player's seat |

Findings that survived carry `file:line` evidence a second reader confirmed by opening
the file. Several verifiers went further and executed the claim — importing the real
modules and running commands through `interpret`/`run` — so the reproductions quoted
below are observed, not inferred.

**The hole:** the first verification run silently checked only 30 of its 71 findings and
reported the other 41 as "refuted". I caught it in the counts and re-ran the remainder;
15 of those 41 survived, including four of the six most useful items in this document. If
you re-run a pass like this, check that the verified count equals the input count.

---

## 3. The one that matters most

### F1 · The vault teaches a word the pipeline does not know · `interpret` · HIGH

The vault calls the golden key's trap **"the stand"** — `world.js:136`, `:146`, `:425`,
three times in the copy the player reads. The pipeline has never heard of it.

Reproduced against the real modules:

```
take the warden's key without touching the pedestal  → careful take, hero lives
take the warden's key without touching the stand     → DEATH, flaw: "'without touching the pedestal'"
take the warden's key without touching the skeleton  → DEATH, and the hero also grabs the corpse
examine the stand                                    → generic room look; 'stand' resolves to nothing
```

The player reads the room, uses the room's own noun, dies, and is then corrected to a
different noun. Worse, the third case leaks: when `cfg.hazardTail` does not match, the
prohibition is never stripped (`interpret.js:114-119`), so the leftover noun is scanned
as a second object and the genie takes the skeleton too.

**Smallest fix — four literals, no new code.** `world.js:413` `hazardTail` gains
`\bstand\b|\bskeleton\b|\bhand\b|\bbones\b`; the same noun list is repeated at
`rules.js:538` and `interpret.js:666` and must match; `world.js:145` adds `'stand'` to the
pedestal's aliases. The verifier patched `hazardTail` and re-ran the suite: 267/267 still
green, and `skeleton`/`dead hand` began producing the careful take.

**Free side effect:** `skeleton` and `hand` inside `/pedestal|trap|skeleton|hand/`
(`interpret.js:666`, `:982`; `rules.js:538`, `:615`) are unreachable today, because
`hazardTail` must already have matched. Widening `hazardTail` is what makes them mean
something.

---

## 4. Player-facing defects

### F2 · A step that does nothing goes green · `main` + `interpret`

`interpret.js:1081` computes `fizzle` on every clause. The top-level return at
`interpret.js:1147` does not include it, so for rooms 1–3 `interpretation.fizzle` is
always `undefined`. `main.js` never reads it, and `runPlan` falls through to
`setRowStatus(li, 'done', …)` at `main.js:988` for every zero-action interpretation.

Green currently means *"this row did not kill you"*, not *"this row did something"*. The
25 reachable fizzle sites are exactly the first-timer failure modes: a mistyped `@path`,
a missing `@`, an unknown `/rider`, an unknown noun, a good instinct applied one step too
early. And `archiveRoomPlan` (`main.js:441-446`) copies every non-empty row into the
"copy your room prompts" artifact — so no-op rows ride into the game's stated takeaway
dressed as part of the winning prompt.

The tests already know: `test/game.test.js:1001` hedges
`assert.ok(it.fizzle || it.actions.length === 0)` and passes on the second disjunct.

**Fix:** add `fizzle` to the `interpret.js:1147` return; branch on it in `runPlan` and
leave the row idle with a status line. About +3 lines, and the hedge in the test can
tighten to a plain assertion.

### F3 · The retry loop selects the text it just asked you to revise · `main`

`onDeath` sets the instruction — *"The red step failed. Dismiss the card, revise it, and
resume."* (`main.js:343`). `resetAfterDeath` then calls `focusRow(row, true)`
(`main.js:363`), and the `true` runs `input.select()` (`main.js:229`). The death card's
footer invites any key; that character replaces the whole row.

The retry loop is the teaching mechanism: read the card, find the missing qualifier, add
it to the command you wrote. The game hands you that command with every character
selected, so adding three words becomes a full retype from memory — at the exact moment
the card explaining the mistake has just been dismissed.

**Fix:** delete the `true` at `main.js:363`. One word.

### F4 · Reload shows a room that never happened · `main`

Boot renders a fresh world (`main.js:47`, `:1173`) while `replacePlan` restores the saved
rows with their `done` status intact (`main.js:1170`, `:912`). Reconstruction only ever
happens inside `runPlan` (`main.js:938-939`). So a player who reloads after clearing three
vault steps sees three green rows, an unbridged chasm, a shelf still on the wall, and
"Holding: nothing". The status line for that case says only *"Saved room plan restored."*
(`main.js:1188`).

`worldNeedsReplay` is the fossil of the intent: assigned at `main.js:64, 351, 425, 526,
607, 800, 945` and **read nowhere**.

**Fix (cheaper of two):** delete the seven assignments and reuse the fatal branch's
wording at `main.js:1186-1189` for both cases, so the status line always says the room
reconstructs on the next run. Net negative either way.

### F5 · `go past the shelf` in the Stacks aims at a room that isn't there · `interpret`

`interpret.js:934` — `targetZone = world.level === 1 ? 'cells' : 'farside'`. `LEVELS[3].zones`
is `['stacks','readingdesk']`. Reproduced: the genie announces *"You head for the far side
of the chasm"* and the engine answers *"That is not a place. The genie checked twice."* —
same turn, no flaw, no lesson. The interpreter is knowingly emitting an illegal action and
the trust boundary is the only thing catching it.

**Fix:** `cfg.zones.at(-1)` — the exact expression already used at `interpret.js:631`,
already in scope. Verified identical for levels 1 and 2, correct for 3. One token, and one
level check disappears.

### F6 · The genie's own verb list cannot solve the Stacks · `pedagogy`

`interpret.js:43` — *"I answer to: take, go, open, unlock, put, attack, talk, ask, free,
look, examine, wait"* — is level-1 vocabulary, and it is served on levels 2 and 3, including
on the unknown-verb path (`:596`, `:745`, `:1103`). Reproduced on `newWorld(3)`: neither
`help` nor a gibberish command mentions `copy`, `read` or `/old-vaultish`. Level 4 is exempt
because `interpretGallery` writes its own line (`interpret.js:517`).

This fires precisely when the player is lost, and in the one room whose whole job is
discovering a new verb class it enumerates twelve verbs that cannot solve it.

**Fix:** one appended clause for level 3, or move the line into `LEVELS` beside
`noSuchNoun` so all four rooms answer from one place. +1 line for the cheap form.

### F7 · `help` prints the wrong room's goal · `interpret`

`interpret.js:596` is a two-way ternary over four levels, so the Stacks gets level 2's
*"find the way out"* where `world.js:457` and `main.js:147` both say *"say the way out."*
The goal sentence now lives in three places with three level-3 wordings.

**Fix:** one `goal:` field per level in `LEVELS`, read by `look()`, by `metaReading`, and by
`ROOM_GOALS`. +4 lines, −3 divergent copies.

### F8 · The command reference shows all four rooms' grammar at once · `design`

`index.html:391-409` is inert markup — nothing in `src/` references `#help`. Five of its
thirteen forms cannot work in the Cell Block. `extractTokens` returns immediately when the
level has no `skills` (`interpret.js:528`), and `LEVELS[1]` has none, so `@place/name.md` in
room 1 is not even parsed as a handle — it fizzles to *"I see no @place/name.md. I see one
gnoll, hoping."* The completion dropdown stays silent too, because no level-1 entity has a
`path` (`plan.js:56-62`).

Meanwhile `look` — the only command that prints the room description, and therefore the only
text naming which cell holds Pip and which padlock matches which key — is not listed at all.

This is the first thing on screen beside the empty plan. Justified on phasing: gate the list
by level from data already in hand (a level's `skills`, and whether any entity has a `path`),
and add `look` to the room-1 set.

### F9 · Curator Vale wears his props twice · `render`

`render.js:1389-1390` parents Vale's procedural ruler and stamp to the **root**, not to the
`fallback` group. Every other character in the game parents props to the fallback
(`:931-934`, `:1084-1087`). With the shipped pixel art loaded, Vale gets an opaque beige bar
and a red cylinder pasted across a sprite that already holds a ruler and a stamp. It is the
one place in four rooms where the billboard contract in `DESIGN.md` §12.4 is violated, and
it shows on every visit to the Gallery.

**Fix:** change two identifiers, `vale` → `valeFallback`. Leave `hitProxy(vale, …)` on the
root — the design wants hit proxies live.

### F10 · There is no way to start over · `main`

`freshRun` (`main.js:523`) is wired only to `$('fresh-button')`, which lives inside `#victory`
— hidden until all four rooms are cleared — and to the key/pointer handlers when
`awaitingKey === 'victory'`. The only other room-changing entry is the undocumented
`/songbird` warp, which wipes `session.completedPlans` and destroys the recap.

The game's thesis is that the plan is the artifact. Rewriting a cleared room's plan more
tightly is the natural second pass, and it is unreachable; so is abandoning a run. **This is a
phasing gap, not a feature wish — the loop the game exists to teach cannot be repeated.**

**Fix:** one control in `#plan-btns` wired to the already-written `freshRun`. ~2 lines. Do
not expose `/songbird` as-is.

### F11 · The ten-step cap is silent · `main`

`addStep` returns `null` at the cap (`main.js:828`). The Enter handler is
`const next = li.nextElementSibling ?? addStep(); focusRow(next);` and `focusRow` no-ops on
null — so Enter on row 10 produces *nothing at all*, after working every previous time.
`updateActionControls` only greys the button (`main.js:239`); the aria-live `#plan-status` is
right there and unused.

Reaching ten is realistic: room 4's reference plan is already six rows and exploratory
`examine` rows accumulate — especially while no-op rows go green (F2) and are never cleaned up.
The only escape, deleting a green row, resets the whole room (`main.js:900-903` →
`resetPlanExecutionFrom(0)`).

**Fix:** one `setPlanStatus` call in the null path. ~2 lines.

### F12 · Phones wait for animation they cannot see · `main`

`settleScene` early-returns on `document.hidden` with the comment *"A hidden tab paints
nothing, so there is no animation to wait for"* (`main.js:211-214`), then polls up to 2000ms
(`:219`). Below 1020px the layout is one column with the canvas above the panel
(`index.html:195-198`), and `scrollIntoView` keeps the viewport pinned to the plan
(`main.js:963`) for the whole run. A five-step vault plan can spend ~9s of a phone player's
time waiting on a canvas that is structurally above the fold.

The code already states the invariant. It just does not apply it to the case that actually
happens on the small screen the game explicitly supports.

**Fix:** one more clause on the existing guard — canvas rect against `innerHeight`, or one
`IntersectionObserver`. ~2 lines.

### F13 · A fresh run loses the antic house rule · `main`

`freshRun` resets `session.worstAnnounced` (`main.js:531`) and never touches
`session.anticAnnounced`, so the once-only *"only deeds move this room"* beat
(`main.js:653-656`) never fires again in that page. The two flags are written as the same kind
of per-run beat, so this is an oversight, not a decision. One line beside `:531`.

### F14 · The SYSTEM line is recited on every run · `design`

`main.js:954` logs `SYSTEM: ${SYSTEM_LINE}` at the top of every plan run, while the identical
sentence is pinned on screen the whole time in `#system-line`. After five vault attempts the
log holds five 40-word recitals of a sentence six inches away, pushing the reading and the
event text that explain the death out of a region capped at 44vh (34vh on mobile).

**Fix:** delete `main.js:954`. One line. See also F19 for the duplicate copy.

---

## 5. Contract and copy drift

### F15 · Retired words still ship to the player · `rules` `world` `engine` `interpret` `render`

`DESIGN.md` §12.5 (`:1852-1856`) retires *referent, commission, precedent, provenance,
quarantined, domain mismatch, instrument, prerequisite, guardrail…* from player-facing copy.
Six reachable strings still use them, each reproduced by a verifier:

| Site | String | Reached by |
|---|---|---|
| `rules.js:289` | "both exact **referents**…" | its sibling row at `:276` is already converted |
| `world.js:431` | "the grab needed a **guardrail**" | `take the warden's key` (vault) |
| `engine.js:139` | "into the **commission** clip" | `clip @jobs/exit-latch.xml` |
| `interpret.js:322` | — | `submit keeping subject and boundary` |
| `render.js:1834` | — | crown + ode → verdict `rejected` |
| `render.js:1837` | — | `do @jobs/exit-latch.xml` → `improvised` |

The gallery ones are worse than cosmetic: "commission clip" and "precedent clip" are the names
of physical clips the player operates, and the room's own labels call them the **job clip** and
the **example clips** (`engine.js:127`, `:147`, `:154`).

Three guards named by the original finding — `engine.js:86`, `:175`, `:195` — are unreachable
and can be left alone or deleted with F35.

### F16 · Two adverbs lose their teaching beat · `interpret`

`interpret.js:63` holds a nine-word `ADVERBS` set; `interpret.js:1037` repeats six of them
inline, thirty lines away. Reproduced: `carefully attack the gnoll` appends *"Adverbs choose
nothing"*; `quickly attack the gnoll` and `silently attack the gnoll` do not. Only the
`carefully` spelling is tested (`test/game.test.js:101-106`).

**Fix:** build the capture from the set — `new RegExp(\`\\b(${[...ADVERBS].join('|')})\\b\`)` —
and use it at `:1037`. Net zero lines, one list instead of two.

### F17 · Dead copy that contradicts live copy on its own room's lesson · `world`

`LEVELS[3].fallbackFlaws` (`world.js:459-464`) and `LEVELS[4].fallbackFlaws` (`:485`) are
unreachable: level 3 has no engine death path (`crossing: null`, no `trapped`/`guarded`/
`forceFatal` on any level-3 entity) and level 4 bypasses `withFallbackFlaw` entirely
(`interpret.js:1095`). Seven lines nobody can see — and they have already drifted:

- `world.js:461` says *"an exact **path** — the catalog deals them free"*
- the live rows (`rules.js:810`, `:975`) say *"an exact **name** — the catalog hands them out free"*

Path vs name is the exact distinction `point-dont-describe` teaches. The dead copy
contradicts the live copy on the room's own lesson.

**Fix:** delete both blocks; make the reader tolerant with `?.[cause]` at `interpret.js:619`.
−7 lines, +1 character.

### F18 · Dead interstitial prose, already drifted · `design`

`index.html:361-366` hardcodes four interstitial strings. `showInterstitial` overwrites all
four elements (`main.js:376-379`) before the overlay is un-hidden (`:383`), so they never
render. Two of them have already diverged from the strings players actually read — "beneath"
vs "under", and an em dash after "fall".

Pure dead weight, and proof the duplication is not theoretical. Empty the four elements, keep
the ids.

### F19 · The SYSTEM line is hand-copied into `index.html` · `design`

`plan.js:8` exports `SYSTEM_LINE`; `index.html:415` contains a byte-identical hand-typed copy
inside the always-visible `#system-line`. Nothing in `src/` ever writes that span. Git
co-churn confirms the coupling: commit `a7f0288` ("copy: plain English everywhere the player
reads") touched `index.html` and `src/plan.js` together.

The player sees this string in two places that are edited independently — in a game whose
entire subject is the exact wording of a prompt. Empty the span, fill it once at boot.

### F20 · `DESIGN.md`'s only statement of the seam shape is stale · `docs`

`DESIGN.md:582-591` lists the `Interpretation` shape as five keys and omits `flawKind`,
`ambiguous` and `antic` — all three of which `main.js` branches on (`:648`, `:653`, `:679`,
`:681`). `DESIGN.md:593` calls the action set a **"closed set of four"**; `engine.js:10` is
ten types. §12.2 covers runtime boundaries but never restates either shape, so the stale
block is still the document's authoritative statement of the contract *"any future adapter
consumes exactly this."* The in-code JSDoc at `interpret.js:1090-1091` is stale in the same
two ways.

**Fix:** delete the stale block, point at `engine.js:10` and the JSDoc, and correct the JSDoc
(`flawKind: 'said'|'evidence'|'excess'`, add `antic`). −10 lines of prose, +1 of JSDoc.

### F21 · Roadmap 050 is both planned and done · `docs`

`ROADMAP.jsonl` 050 is `done`, and `DESIGN.md:1499` agrees. `DESIGN.md:1223-1225` and `:1522`
still say it *"remains the planned final release audit."* Sections 12 and 13 never mention
050, so the §12 precedence clause does not resolve it. Two stale clauses; delete them.

---

## 6. Everything else, by theme

### 6.1 Accessibility — never-cut category

| # | Finding | Evidence | Fix |
|---|---|---|---|
| **F22** | Plan-row state is border colour alone, while the aria-live copy instructs *by colour name* — "The red step failed…", "Green steps will reconstruct silently…" | `index.html:157-159`; `main.js:243-262`, `:343`, `:358`, `:1187` | Add a text or `aria-invalid` marker to the row. `DESIGN.md:137` sets this project's own double-coding precedent: *"shape carries it for colorblind players — do not cut"* |
| **F23** | Each combobox option sits inside a plain `<li>`, interposing a `listitem` between `role=listbox` and its `role=option` children; `aria-activedescendant` then points outside the owned set | `index.html:423` vs `main.js:770-781` | `li.setAttribute('role','presentation')` at `main.js:780`. One line |

### 6.2 Safety nets

| # | Finding | Evidence |
|---|---|---|
| **F24** | **No CI job runs the tests.** `.github/workflows/jig.yml:32-35` has exactly two run steps, both `node .jig/checks/run.mjs`. There is no `npm ci`, no `npm test`, no other workflow. The 267 tests that guard the product are gated by nothing. Note `test/pixel-billboards.test.js:4` imports `three`, so an install step is genuinely required, and `jig.yml` carries a `jig:owned` header — add a separate workflow file rather than editing it |
| **F25** | **The mercy ladder is tested against a fork.** `test/game.test.js:435-451` hand-copies `nextStep` (`main.js:558-590`) and has already drifted: the test asserts `open the hatch` where the game dictates `open the hatch with the warden's key`, and `open the left cell` where the game dictates `open the left cell with the iron key`. Neither shipped string appears anywhere in `test/`. The level-3 and level-4 branches have no mirror at all. No live bug — a verifier drove the real ladder from eight reachable states and every one reached `won` — but the safety net asserts code that does not ship. Moving `nextStep` into `plan.js` deletes ~35 lines of duplication |
| **F26** | **`main.js` can throw mid-turn on hand-authored data.** `main.js:678-685` dereferences `LESSONS[lessonId].title` three times inside `if (interpretation.flaw && …)`, while `:685` guards the same value two lines later. `flaw` and `lessonId` travel independently (`interpret.js:1057`, `:1076`, `:620`). The 13 `fallbackFlaws` rows in `world.js` are validated by **no test** — `grep fallbackFlaws test/` returns nothing. One typo'd `lessonId` is not a wrong lesson line, it is `Cannot read properties of undefined` thrown after the engine has already mutated the world. Fix: hoist the lookup, one template instead of three. −2 lines |
| **F27** | **Five catalog rows that mutate state or kill are never executed by the suite.** Measured by instrumenting every `row.build`: 85 rows, 73 built, 12 never built. Seven are actionless comedy strings and need nothing. The five worth a guard: `attack-gnoll-wrong-instrument` (`rules.js:63` — the *only* authored wrong-instrument death), `open-left-cell-dead-nokey` (`:214`), `take-everything-dead` (`:172`), `talk-pip-dead` (`:374`), `l3-card-safe` (`:867`) |
| **F28** | **One gallery outcome string is never produced by any test.** `counterfeit + night-watch` (`rules.js:1071`) is the sole `disputed` pair, so `engine.js:226` is unexercised. The other seven unexercised pairs funnel through an already-covered branch and would assert frozen data against itself — add the one |

### 6.3 Coupling — what a fifth room would break

Not a request to build one. This is the stress test that reveals which couplings are accidental.

| # | Finding | Evidence |
|---|---|---|
| **F29** | **Nothing owns the campaign length.** "Four rooms" is a literal in at least eight places across five files, and three of them **fail silently**: `plan.js:186` would report victory after four rooms of a five-room game; `render.js:1405-1407`'s trailing `else` silently draws the Gallery for any unknown level; `main.js:145`'s positional `INTROS` array renders `undefined`. The failure is not that a fifth room is hard to add — it is that a wrong fifth room looks like it worked. Two of the eight collapse for free onto data that already exists |
| **F30** | `render.js:20-25` `ZONE_XY` is a **fourth** copy of the per-level zone sets, and `render.js:1737` double-indexes it bare — a miss throws on destructure. Every other zone consumer degrades (`engine.js:348`, `:397` use `?? a.to`), including the line directly above it (`render.js:1731` `FOGS[world.level] ?? FOGS[1]`). Give it the same shape its neighbour already has |
| **F31** | `WORST`'s disjointness invariant is asserted **only by a comment** (`world.js:535-536`), and its first row dereferences the gnoll unguarded (`world.js:538`) while `engine.js:13` and `rules.js:14` both use `?.`. One character |
| **F32** | `galleryPathEntry` (`interpret.js:221`) and `pathEntry` (`engine.js:68`) are the same unexported four-line body, five call sites each. `DESIGN.md:1450-1453` makes the engine re-derive every gallery step rather than trust the interpreter — that guarantee rests on these two agreeing, and today they agree only because someone copied correctly. Export it from `world.js` beside `findByAlias` |
| **F33** | `rules.js:25-27` `gather()` `structuredClone`s the **entire world per item** and then re-implements the body of `movesTo` inline — a function `rules.js` already imports and calls at 30+ sites. `route()` reads only `hero.zone` and `level`. Replace with `movesTo({ ...w, hero: { ...w.hero, zone } }, at, via)` |
| **F34** | `log()` lives in `render.js` (`:2278-2287`) — pure DOM, no Three.js — because of exactly **one** in-module caller: a `setTimeout` narration line at `render.js:1761`. `main.js` imports it back out across 28 call sites. `DESIGN.md:1565` says *"Three.js owns presentation only"*; a scheduled transcript line is the one place that leaks. Move the Reginald line to `main.js`'s event handling and `log()` with it |

### 6.4 Dead weight — about 90 lines

Every row below was confirmed by a second reader with a repo-wide search. `render.js` needed
PowerShell rather than `grep`, for the reason in F53.

| # | Where | What |
|---|---|---|
| **F35** | `engine.js:194`, `:174`, `:553-556` | Two role predicates re-validate engine-written frame state; the `!t.wins` branch on the spoken lock is dead. −11 lines |
| **F36** | `world.js:499` + `engine.js:33` | `world.turn` is initialised, incremented on every run, and **read by nothing** — it survives every `structuredClone` in the hot path. −2 lines |
| **F37** | `interpret.js` (7 sites) + `:1147` | `fizzle` is computed at ~20 sites and dropped at the top-level return. See F2 — either surface it or cut it, but not both |
| **F38** | `main.js:64,351,425,526,607,800,945` | `worldNeedsReplay`: 7 writes, 0 reads. Also `session.lastFatal` / `session.lastIt` (`:56-57`, written `:336-337`, never read). ~12 lines |
| **F39** | `main.js:65` + 5 assignments | `lastFatalRow` caches `data-status='fatal'`; its only read (`:362`) already falls back to the identical DOM query, and `:797` recomputes it from that same query |
| **F40** | `interpret.js:96,101,714,874,878-882,1033-1038` | `slots.order`, `ctx.candidates`, `ctx.lastTaken`, `ctx.copyCardId`, `ctx.wardenLine` — written, never read. The copy parser runs a **whole extra `scanNouns` pass** to fill a destination `rules.js:782` then ignores: `copy @shelf/unlock-door.md onto the scroll` writes to the card regardless. ~−9 lines |
| **F41** | `interpret.js` (12 sites) | `ids.length > 1 ? worstChoice(…) : ids[0]` — `worstChoice` already returns the sole element. Twelve copies of a branch that can only take one path, and the idiom keeps getting copied into each new shape parser. Leave `:1018-1019`, whose length test also sets `ambiguous` |
| **F42** | `rules.js:1110-1114` | `RULES4 = []` plus a comment claiming the level-4 catalog *"remains exported here"* — false; `interpret.js:1095` bypasses the rule loop entirely and `GALLERY_VERDICTS` carries level 4. A future reader adding a row here would watch it never fire. −5 lines |
| **F43** | `world.js:299` | `answerFields` / `requiredPrecedents` on the house-rule entity: read by nothing, and both **disagree** with the two places that actually decide it — `answerFields` omits `after`, which is the whole leak trap |
| **F44** | `world.js:58,66,79,84` | `contains` on the cells and `in` on their occupants — superseded by `wins`/`lock` per `DESIGN.md:850-851`. They read like the mechanism that decides which cell frees Pip, in the file meant to be the level's readable truth |
| **F45** | `rules.js:64` | `attack-gnoll-wrong-instrument`'s `instrumentId !== 'sword'` conjunct is dead — the two rows above it consume every sword case |
| **F46** | `render.js:1155-1156,1197,1289-1290,1334,1367-1368,1378` | Ten prop `fallback` groups for a billboard swap `DESIGN.md` §12.4 already ruled out, plus a comment implying a plan in flight. Nine lines and ten `Object3D`s |
| **F47** | `render.js:782,803,863,896,1008,1055,1081` + `:1418`,`:1421` | Seven `E` registrations each immediately followed by the `pickable()` that does the real work, plus the snapshot's unread `heldBy`/`bridged`. The snapshot pair is worse than inert: it invites a `heldBy` delta effect that would silently duplicate `:1632-1640` |
| **F48** | `plan.js:37` + `index.html:253` | `REFERENCE_PLAN` is exported and never imported (`main.js:503` re-flattens `REFERENCE_PLANS` inline); the `.sr` offscreen class is defined and never applied. **Keep `.sr` if F22 lands** — it is the natural vehicle for that fix |
| **F49** | `audio.js:207-213` | Five of ten `EVENT_ALIASES` keys (`take`, `move`, `attack`, `attacked`, `open`) name events the engine has **never emitted**, while four types it does emit — `put`, `copied`, `reviewed`, `clipped` — have no alias and play nothing. Laying the shelf across the chasm, arguably room 2's most tactile beat, is silent. The dead half is what makes the table look complete |
| **F50** | `main.js:249-254` vs `:168` | `setAttribute('data-checkpoint', label)` clobbers `dataset.checkpoint = 'true'`, so `serializePlan`'s `=== 'true'` is unconditionally false. Small blast radius — only the room-4 badge after a reload into the restored victory screen — but it makes `plan.js:136` and `main.js:912` dead branches. Cheapest fix is one token: `li.classList.contains('checkpoint')` |

### 6.5 Performance

| # | Finding |
|---|---|
| **F51** | `render.js:2054-2071` builds two DOM elements per visible label **every frame**, purely to compute the signature at `:2089-2093` that then usually discards them — roughly 1,500–1,900 element allocations per second, on the narrowest and slowest devices, since the pin branch is gated to widths under 520px. Fix: build the signature from data inside the `forEach`, and move element construction inside the `if (signature !== legendSignature)` block that already exists. +2/−2 |
| **F52** | `updateGnollFade` (`render.js:1501-1533`) has **no completion exit**. After the 1.85s dissolve it keeps re-traversing the gnoll subtree, allocating an array and rewriting materials every frame for the rest of the campaign, for a corpse already hidden at `:1533`. Costs nothing visible, which is exactly why nobody notices. Hoist `elapsed` above `gnollFadeMaterials()` and return early. +2/−1 |

### 6.6 One from the tooling

| # | Finding |
|---|---|
| **F53** | **`src/render.js` contains a raw NUL byte at line 2089**, inside `rows.map(r => r.textContent).join('\0')`. Git therefore classifies the file as **binary**: no diffs, no `git log -p`, and `grep`/ripgrep skip it silently — on the largest file in the repository. Every verifier in this audit had to fall back to PowerShell to search it. Fix: write the escape as `'\x00'` (or use `'\x1f'`), one character class change, zero behaviour change |

---

## 7. What NOT to do

These were raised and **refused**. Recording them is the point of a blind pass — each one is a
plausible-sounding change that would make the game or the codebase worse, and each will be
raised again by the next reader.

**The teaching design is not broken.**

- *"Every room dictates its own solution, so the game verifies typing, not learning."*
  `DESIGN.md:1642-1645` says this in the finding's own words — and §13 is the fix, already
  shipped as roadmaps 053–055. The rooms-tell-you texts are the **fairness contract**
  (`DESIGN.md:132-143`); `look-before-you-wish` only works if the scene shows the tell. The
  plaque prints the shape *with the blanks marked*, and `interpret.js:1096` kills an unedited
  template outright.
- *"Room 4 is overloaded."* The owner already cut it, on 2026-08-12, after the playtest this
  re-litigates (`DESIGN.md:1729-1744`). Its three **acting** steps are fewer than room 2's five;
  the other three rows are free reads, which are the room's deliberate look-then-adjust beat.
  The wide verb vocabulary is deliberate — slot assignment is decided by *what the name is*,
  never by which verb the player reached for, so none of it must be memorised.
- *"Hint tiers should re-arm per room."* Decided twice, at `DESIGN.md:350` and `:868`. And the
  premise is wrong: every tier's content is keyed to the `lessonId` of the death just suffered,
  so an unlocked tier reveals nothing about a room until the player has already died in it.
- *"L5 is unreachable now that the plan panel replaced compound commands."* False at the seam.
  L5 is emergent, raised at `interpret.js:1124-1133` whenever a clause chain dies mid-way; plan
  rows are free text through the same `interpret()`, which splits on and/comma/then at `:1102`.
  Room 4's own reference plan ships a compound row. Three tests cover it.
- *"Expose the all-lessons sheet during play."* It prints every lesson's tip **and** its
  corrective template. In a teach-by-death game that is a spoiler sheet; the live `Lessons N of
  14` tally already shows progress.
- *"The par line compares a partial run against all four rooms."* The copy names both
  quantities honestly, and `onVictory` is only reachable with rooms 1–3 already archived.

**`DESIGN.md`'s layering is a feature.**

- The document is ordered by owner-verdict date and already carries its own precedence clause at
  `:1526-1528`, restated at `:1645`. Section 6 self-identifies as v1 throughout. The out-of-order
  `12.5` heading is real, but renumbering churns 1857 lines, breaks every external citation of
  "12.5" — including this audit's — and changes nothing a reader can act on.
- Same for section 6's stale test-plan bullets and "Deliberately not built" list: correcting two
  bullets while leaving the rest is arbitrary, and the doc already routes readers to §11.9, §12
  and §13.

**Leave the tooling alone.**

- *"The antic sweep is 83% of the suite runtime."* True — 5.3s of 5.7s. But the `run()` call
  inside it is ~2.0s, not the 144ms claimed, and it is the **only** thing asserting the
  guarantee the test exists for (`after.status === 'playing'`, `checked > 10000`). Trading a
  structural inertness guarantee for 2s off a 7s suite is a bad trade.
- *"`three` floats on a caret."* `package-lock.json` is committed and pins `0.185.1` with an
  integrity hash; npm honours it for both `ci` and `install`. Dropping the caret changes no
  resolved version.
- *"Part of `ANTIC_VERBS` is shadowed."* Computed directly: 237 antic verbs against all eleven
  real classes — **the intersection is empty**. And precedence runs the other way (`antic` is
  last in `CLASS_OF`), so a duplicate would shadow the real class, not be shadowed.
- *"The muted music scheduler keeps running."* Literally true, and `DESIGN.md:1567-1571` decides
  it that way on purpose: mute is interface state and never waits on the audio graph.
- Also refused: `.claude/launch.json` ports, `tools/viewport-qa.html`, the lesson-title tables,
  a roadmap entry for `.jig/`, and the claim that a stray key on the victory card destroys the
  run.

---

## 8. Suggested order

Nothing here is blocking. Grouped so each batch is one focused session with its own reason to exist.

1. **The precision bug.** F1 alone. It is the only finding that breaks a stated design
   guarantee, and it is four literals.
2. **The feedback channel.** F2, F3, F4, F11 — green means something, retry preserves the
   command, reload tells the truth, the cap speaks. This is the batch a player would feel.
3. **Phasing and the lost loop.** F6, F7, F8, F10 — the genie and the help card answer for the
   room you are standing in, and you can start over.
4. **Copy contract.** F15, F16, F17, F18, F19, F14, F21 — one pass over every string the player
   reads, plus the three duplicates that will drift again if left.
5. **Safety nets.** F24 first (CI runs the tests), then F26, F25, F27, F28.
6. **Accessibility.** F22, F23. Small, and in the one category that is never cut.
7. **The cut.** F35–F50 plus F53 in a single deletion pass — about 90 lines out, no behaviour
   change, and the suite is the proof. F53 first, so the rest of that pass is reviewable in a
   normal diff.
8. **Coupling and performance.** F29–F34, F51, F52. Do these last: they are the ones that pay
   off only if a fifth room, or a slower phone, ever arrives.

Batches 1–3 are the ones a player would notice. Batch 7 is the one the next reader would thank
you for.
