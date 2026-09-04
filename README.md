<h1 align="center">Promptly Dead</h1>

<p align="center">
  <b>You do not swing the sword. You write the note that tells someone else to.</b><br>
  A dungeon genie reads your note. It obeys every word. It enjoys the gaps.
</p>

<p align="center">
  <img src="docs/screenshots/hero.png" alt="The cell block: a gnoll holds the middle of a torchlit room, standing in a red circle that shows how far it can reach. Pip waves from the left cell." width="720">
</p>

---

## The whole game in thirty seconds

You are stuck outside a dungeon. Your hero is inside it and cannot think.

You write a plan. Ten steps, tops. You press **run the plan**. The genie
performs your plan exactly as written, choosing the worst reading that is still
honestly what you said.

Write `take the key` in a room with two keys, and it takes the wrong one. On
purpose. It will tell you so afterwards, kindly:

> If your words fit two things, you did not choose. I did, and I picked the
> worse one. I did warn you.

Then you rewrite the step and go again. That is the game. Three rooms of it,
and a wing of two more if you want them.

It runs in a browser. No install, no account, no sign-up, no tutorial popup
asking if you'd like a tour.

---

## Play it

### ▶ **[Play in your browser](https://v-songbird.github.io/promptly-dead/)**

No install, no sign-up. It is a static page and it starts where you left off.

Or run it yourself:

```bash
npm install
npm start
```

Then open <http://localhost:8000>.

---

## How to play

**1. Read the room.** The scene is labelled. The labels are not decoration —
every exact name and every hazard warning you need is written on the first
frame. Click anything to examine it. Examining is free and never kills you,
which makes it the single best habit in this game.

**2. Write steps.** The plan panel on the right holds up to ten. One
instruction each, plain English:

```
take the sword
kill the gnoll with the sword
take the iron key
open the left cell with the iron key
```

**3. Run it.** The hero walks in and does the lot, from the top, in order.

**4. Die.** Almost certainly. A card comes up telling you which word betrayed
you, and hands you a small lesson card — `WHICH`, `ORDER`, `WITH WHAT`,
`ROUTE` — which is really a prompting rule in a hat.

**5. Fix one word. Run it again.** Your plan survives death. The room resets,
your steps do not. You edit the guilty step and go back in.

Clear the room and your winning plan is filed away, the next room opens with a
blank plan, and none of your old steps come with you. New room, new problem,
new ways to be misunderstood.

There is a locked line above your steps that you cannot edit:

> You are a professional dungeon hero. Do this room's steps in order. Respect
> any limits they set. Stop when the goal is done, or when a step fails.

That is the whole contract. It is on your side. Barely.

---

## The three rooms

### 1. The Cell Block

<p align="center">
  <img src="docs/screenshots/room-1-cell-block.png" alt="The cell block after the plan ran: the gnoll is down, the hero stands over it holding the sword and the iron key." width="640"><br>
  <sub><i>Three steps later. Sword first, then the gnoll, then the key on its belt. In that order, or not at all.</i></sub>
</p>

Free Pip. There is a gnoll in the middle of the room, a sword by the entrance,
and two keys that look nothing alike unless you are being deliberately unhelpful
about it. The shaded floor shows exactly how far the gnoll can reach.

> You step into the shaded circle. The gnoll reaches exactly as far as the
> circle says.

**Teaches:** say which one, name the tool, do things in an order, say where to
walk.

### 2. The Vault of the Helpful Dead

<p align="center">
  <img src="docs/screenshots/room-2-vault.png" alt="The vault: a lit pedestal with a golden key, a chasm, a chest, and a painted EXIT on the far wall." width="640">
</p>

Find the way out. There is a chasm, a rope bridge, a golden key on a pedestal,
a chest, and a very friendly ghost who will answer any question you actually
ask. One of those things is a mimic. One of them is a painted-on EXIT. The
helpful dead are helpful the way a genie is helpful.

**Teaches:** check before you touch, rule out the danger by name, ask the
person who knows.

### 3. The Stacks

<p align="center">
  <img src="docs/screenshots/room-3-stacks.png" alt="The stacks: shelves of scrolls down one wall, a reading desk, a card catalog, and an iron door." width="640">
</p>

Say the way out. Five hundred scrolls, and the door only opens for the right
words read aloud. You can point at exactly one scroll — `@shelf/name.md` — or
you can wave at the shelf and find out what that costs.

> Name the whole shelf and I read you the whole shelf, in order, for the rest
> of your life.

**Teaches:** exact names beat descriptions, cite the smallest thing that
answers, and call a helper by its actual name.

## The wing

Two more rooms past the victory card, for anyone who wants the agent-harness
half: exact paths, riders, examples as evidence, and a scout that knows only
what you wrote. Harder, and optional.

### 4. The Gallery of Precedents

<p align="center">
  <img src="docs/screenshots/room-4-gallery.png" alt="The gallery: framed examples on the walls, a red carpet, an empty frame, and Curator Vale waiting." width="640">
</p>

Curator Vale wants a finished piece. You do not describe the house style to
her, you clip two examples off the wall and let them do the talking. The
gallery is happy to hand you an example that disagrees with the others, one
about entirely the wrong subject, one that quietly smuggles an extra
instruction along with it, and two that agree with each other so well they
teach the wrong thing.

**Teaches:** show the pattern instead of explaining it, and check your examples
before you trust them.

### 5. The Long Garden

<p align="center">
  <img src="docs/screenshots/room-5-garden.png" alt="The long garden in daylight: an open lawn ringed in red, a yew hedge, the gatehouse, and a rack of clay scouts." width="640">
</p>

Get out through the gate that opens. You cannot go and look. You get three clay
scouts, one trip each, and a slate. Whatever you write on the slate is
everything that scout will ever know, and it keeps doing it until something
tells it to stop.

**Teaches:** briefing someone who was not there and cannot ask.

---

## Ways players actually die

- Two keys in the room. The plan said "the key".
- The sword was named. It was still on the rack.
- The route was left open, so the genie took the interesting one.
- The chest was opened. The chest had opinions.
- The scout was told where to go and not when to stop.
- The example was copied. The example had a stowaway instruction in it.

None of these are bugs. All of them are Tuesday.

---

## Speaking to a genie

The room tells you its own grammar in the **how to speak** panel, because each
room answers to different verbs. Roughly:

| Say | It means |
| --- | --- |
| `look` | The room, read back to you. Always free. |
| `examine <thing>` | Free, honest, and it has never once killed anybody. |
| `take <thing>` | Pick it up. Yes, that one. Exactly that one. |
| `go to <place> along <route>` | Get there, and by that way, not a better one. |
| `open <thing> with <key>` | Name the key. Please name the key. |
| `kill <thing> with <weapon>` | Name the weapon or watch a very sad mime. |
| `ask <someone> about <thing>` | The dead are chatty and mostly honest. |
| `@shelf/name.md` | Point at exactly one thing. |
| `wait` | Sometimes correct. Rarely satisfying. |

---

## What you are actually learning

Fifteen lesson cards, collected by dying. Each one is a real prompting habit
wearing a fantasy costume:

`WHICH` · `WITH WHAT` · `ROUTE` · `ORDER` · `CHECK` · `DONE` · `LIMIT` ·
`LOOK` · `WORDS` · `THE NAME` · `SMALL` · `THE RIDER` · `EXAMPLES` ·
`THE BRIEF` · `CHECK THEM`

Twelve of them live in the three rooms. `EXAMPLES`, `CHECK THEM` and
`THE BRIEF` live in the wing.

Nothing here is a trick specific to this game. The genie fails the way a
literal-minded assistant fails: it fills your silences, and it fills them
badly. [PROMPTING_GUIDANCE.md](PROMPTING_GUIDANCE.md) maps every lesson back to
the real practice behind it, and is honest about which bits of the dungeon are
made up.

---

## Odds and ends

The game plays from a 320px phone to a very wide desktop. On a narrow screen
the labels turn into numbered pins over a legend under the scene, so nothing
important goes missing.

There is sound — procedural, 16-bit-console flavoured, five rooms that sound
like five different rooms. It starts only after you click something, and there
is a mute button in the header.

Your progress lives in your browser and nowhere else. No accounts, no
analytics, no server. [PRIVACY.md](PRIVACY.md) is the short, boring, honest
version.

---

## While you are here

The dungeon is a joke about being taken literally. These are the tools I built
for the days when that stops being funny — Claude Code plugins, part of
[**foundry**](https://github.com/V-Songbird/foundry), and all three were used
to build this game.

| | |
| --- | --- |
| 📋 **[foreman](https://github.com/V-Songbird/foreman)** | Keeps the roadmap, picks what you do next, and writes the prompt that hands the task over. |
| 🤫 **[hush](https://github.com/V-Songbird/hush)** | Makes a session cheap: a plain-spoken output style, plus hooks that trim what goes in and what comes out. |
| 🪒 **[razor](https://github.com/V-Songbird/razor)** | YAGNI, enforced. Nudges toward the smallest thing that works and gates new dependencies at the door. |

---

## Want to poke at it?

Start with **[ONBOARDING.md](ONBOARDING.md)**. It assumes you know nothing
about this repository and walks you from a fresh clone to a changed room, with
a map of which file does what.

Then [CONTRIBUTING.md](CONTRIBUTING.md) for the rules of the house and the one
command every change has to pass. Being here means agreeing to the
[Code of Conduct](CODE_OF_CONDUCT.md). Found a security problem? Do not open an
issue — [SECURITY.md](SECURITY.md) has the private route.

MIT licensed. See [LICENSE](LICENSE). Three.js is committed under
`vendor/three/` with its own licence beside it, and the sprites come from
PixelLab under theirs.

<p align="center"><sub>Made by Songbird. The genie was not consulted.</sub></p>
