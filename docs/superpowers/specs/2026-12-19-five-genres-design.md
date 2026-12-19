# Five genres — how the language widens, and how we know it worked

**Status: direction agreed 2026-12-19.** The user approved starting rally's phase E and the
playtester. The order of steps 3 to 5 and the choice of genres are a recommendation presented
to the user and not yet separately confirmed. Nothing here is measured unless it says so.

## Goal

Five genres of game that an author can specify in the DSL, without writing assembly and
without changing the compiler.

## When a genre counts as working

All four hold:

1. **It plays.** Its example builds, and scripted input can play it to a score or an ending.
2. **It holds its frame.** 262 lines on every frame of a seeded soak over long held inputs.
3. **It matches its source.** On every frame, the state, and each object's place, shape and
   colour, are what an independent reading of the `.p1` says.
4. **It generalises.** At least three variants of the game build and pass 1 to 3 with no compiler
   change, or are refused with a diagnostic.

The fourth is the one a single example cannot show. On 2026-09-07, four scenes each one edit
from `tank-arena.p1` gave a balanced ledger, a passing budget, a 262-line frame and a wrong
picture, with no diagnostic. Progress is the number of genres passing all four, not the number
of features merged.

## The playtester

It plays a compiled ROM in our emulator beside an independent interpreter of the same checked
game, and compares them every frame. It exists because today's other judges are a hand-written
reference kernel per game, or a person looking at Stella, and neither scales to five genres and
their variants. It lives in `packages/playtest`.

Design decisions:

- **The interpreter shares no answers with the compiler.** It does not use the rule lowering or
  the movement-bound code. It derives each bound from what the bound means: the whole object is
  drawn inside its band and its walls. Shared code would turn a shared mistake into agreement.
  It does consume the checked IR and the ledger's band lines, so an error in either is inherited.
- **A disagreement is a finding, never something to tune away.** It is settled from the spec, and
  the losing side is recorded.
- **It must catch known bugs before it is trusted:** add-then-unsigned-clamp velocity, a debounce
  never set or never cleared, an inverted sign branch, a missing carry clear in negation, edges
  lowered before moves, an edge firing a step early, a score that does not wrap, and the one-row
  bound clip.
- **Inputs hold a direction for long runs and also start at the bounds.** Uniform random input
  rarely reaches an edge, which is why `tank-arena`'s golden never saw its top-row clip. Seeds
  are fixed.
- **Whether two objects overlap is taken from the emulator in version 1.** Only the response to a
  collision is checked.
- **No image is rendered.** Presence and colour registers are compared instead. An image from the
  same emulator would share its blind spots.

It is two pull requests: the interpreter, comparison and input driver first; then a **variant
generator**, where each generated edit must either match or be refused with a `P1Error`. A plain
`Error` counts as a failure.

**Stella remains the check on the emulator itself**, for every new kernel shape. The playtester
cannot see anything our emulator models wrongly, such as the positioning displacement of
2026-12-14. Hand-written references stay for new kernel shapes, not for every game.

## The ladder

Ordered so that each step reuses the last and adds as little unproven kernel work as possible.
All are original games; the classic lineage is in SPEC §9.

| # | Genre | Example | What it adds | Riskiest unknown |
|---|---|---|---|---|
| 1 | Tank duel | `tank-arena` | Works today, without projectiles | none until step 4 |
| 2 | Paddle and ball | `rally` (SPEC §9's `paddle-duel`) | Phases E to G remain | none: the kernel is measured |
| 3 | Lane crossing | `frog-crossing` | An actor that crosses bands; a hardware sprite rebound in each band; NUSIZ copies; wraparound; speeds other than 1 | The lines lost repositioning at every lane boundary (3 per object, measured) |
| 4 | Fixed shooter | `space-swarm` | Fire button; missiles; spawn and destroy; which copy was hit; a two-line kernel. Gives `tank-arena` its projectiles | The missile's cost: about 24 cycles, where the tank kernel has 5 free per line |
| 5 | Brick breaker | `brick-breaker` | A playfield held in RAM and erased by hits; finding which brick was hit | Rewriting an asymmetric playfield twice a line in time |

**Fallback for step 5:** `river-runner`, a vertical scroller, if the brick kernel does not fit.
`scroll-field.asm` has measured its entry cost but no game kernel around it.

**Why this differs from SPEC §12**, which puts `brick-breaker` in phase 2 ahead of
`frog-crossing` and `space-swarm`: bands and their repositioning cost already exist, so crossing
needs no new per-line kernel work, while bricks need a new timing-critical one.

Sound, conditions, timers, and win, lose and restart are needed by most of these. They land in
steps 3 and 4, when a game first needs each.

## Where the compiler stops today

Probed on 2026-12-19 with one-edit variants of `tank-arena.p1`. Each was refused; none built.

| Wanted | Refused with |
|---|---|
| `if button1 pressed:` | `E134`, a parse error |
| `fire bullet from tank0` | `E134`, a parse error |
| a `sound` declaration | `E100` |
| `every 60 frames:` | `E130` |
| a second scene | `E212` |
| an actor bounded by another band | `E219` |
| speed 2 | `E701` |
| a third sprite actor in one band | `E501` |

SPEC §4 already shows syntax for several of these. That syntax is a sketch, not a commitment.

## How each genre is built

1. Write the game's `.p1` first, as it should read.
2. List every diagnostic the compiler gives. That list is the work, and its length is the
   progress measure within a genre.
3. Build a fixture for the riskiest kernel question, with the prediction written before the run.
   If it does not fit, change the design before writing compiler code.
4. Extend the compiler, with the interpreter extended separately from the spec and not from the
   lowering.
5. Pass the four checks above, then a Stella review.

Settled along the way, in this order: rally's golden and SPEC updates (phases F and G), then
coordinate semantics, before a third game depends on `y` being a loop counter. The user had
already placed coordinate semantics after F.

## Open questions for the user

1. **Are these the five genres, in this order?**
2. **The right edge of rally's court.** The ball stops about 7 pixels short of the screen, because
   x is capped at 149. To be decided after seeing it in Stella in phase E.
3. **8 KiB F8.** Nothing needs it yet. A game with several scenes and sound may.
