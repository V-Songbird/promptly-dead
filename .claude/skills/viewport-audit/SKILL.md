---
name: viewport-audit
description: "Play Promptly Dead across every viewport and check what the player can actually read and hit. Drives the Browser pane at each real breakpoint, warps through all five rooms, and reports readability, touch-target and accessibility findings. Use before a release, after changing index.html CSS, after touching the label legend or any overlay, or when asked to check small screens."
---

# Viewport audit

The game plays from a 320px phone to a wide desktop, and the layout changes
shape twice on the way. Unit tests prove none of it: they never render. This is
the pass that does.

## The real breakpoints

`index.html` has exactly four media queries. Test the edges, not round numbers.

| Query | What changes |
| --- | --- |
| `min-width: 1021px` | Page never scrolls. Canvas capped by height and pillarboxed. Right column is plan over transcript. |
| `max-width: 1020px` | Stacks room → plan → transcript → grammar. Overlays go `position: fixed`. |
| `max-width: 600px` | Each room label becomes a numbered pin over a legend beneath the scene. |
| `pointer: coarse` | Larger touch targets. |

Plus `prefers-reduced-motion: reduce`, which is a separate axis.

Audit at least: **320×720**, **375×812**, **600×800**, **768×1024**,
**1020×800**, **1021×800**, **1440×900**.

## Two ways to drive it

**The harness** shows several widths at once, which is how you spot a
regression fast. Media queries resolve against the iframe width, so one desktop
window drives every breakpoint with a live render loop.

```
/tools/viewport-qa.html?sizes=320x720,375x812,768x1024
```

**The Browser pane** is how you confirm one width properly, because `resize_window`
emulates a real device below 768px: touch points, coarse pointer, mobile user
agent. Reload after each resize so load-time gates re-run.

Start the server with `preview_start`, never with Bash.

## Getting to each room

`/songbird <level>` warps. Type it into the plan input.

```
/songbird 1     the cell block
/songbird 2     the vault
/songbird 3     the stacks
/songbird 4     the gallery
/songbird 5     the garden
```

A warp gives the new room a fresh, blank plan, which is what you want — you are
auditing the first frame a player sees.

## What to check, per room per width

**The first frame reads.** Every exact path and every hazard warning must be
legible without scrolling and without interaction. That is the whole promise of
the room label system.

**Nothing is cut off.** No text clipped, no overlay off-screen, no horizontal
scroll on the body. Check the death card and the victory recap too, not just
the calm state.

**Under 600px the pins work.** Each label is a numbered pin over the legend
beneath the scene. The pin is the touch target for props too small to hit on
the canvas. Confirm every prop that needs one has one, and that the numbers
match the legend order.

**Touch targets are big enough.** Under `pointer: coarse`, tap targets want
44px or more. Measure with `javascript_tool` rather than guessing from a
screenshot.

**The plan input is usable.** Ten steps, and the autocomplete for `@path` and
`/rider` tokens must not fall off screen or cover the thing you are typing.

**Overlays sit on their own background.** A transparent card printed the death
message over the page once already. Check every overlay at every width.

**State is never colour alone.** A plan row that is done or failed must say so
in text or shape, not only a border colour. The aria-live copy must not name a
colour either.

**Reduced motion is honoured.** Set `colorScheme` and reduced motion via
`resize_window` and the pane's emulation, reload, and confirm the animation
restraint holds.

## Checking rather than eyeballing

Screenshots miss what matters. Use them for the report, not the finding.

- `read_page` for structure, labels, and the accessibility tree.
- `javascript_tool` for computed styles, element boxes, and scroll widths.
- `read_console_messages` for errors at every width, not just the first.

The board:

```js
[document.scrollingElement.scrollWidth, innerWidth]   // equal, or the body scrolls sideways
```

## Reporting

Findings first, worst first. For each one: the width, the room, what the player
cannot read or hit, and the file and line that owns it. Then the screenshots.

`AUDIT.md` holds the last full pass and its finding ids. Match its format when
adding to it, and open a `ROADMAP.jsonl` entry for anything you do not fix in
the same session.
