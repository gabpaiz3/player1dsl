# Five genres — how the language widens, and how we know it worked

**Status: a proposal, partly started.** On 2026-12-19 the user approved two things: starting
rally's phase E, and building the playtester. Everything else here is recommended and **not yet
confirmed by the user**: the four checks, the choice and order of genres 3 to 5, and the build
process. Statements about what will fit or cost are estimates unless marked measured.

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
   change. Every other variant tried either passes too, or is refused with a diagnostic. The
   variants come from the generator below or from someone other than the genre's builder.
   Refusals alone never satisfy this check.

The fourth is the one a single example cannot show. On 2026-09-07, four scenes each one edit
from `tank-arena.p1` gave a balanced ledger, a passing budget, a 262-line frame and a wrong
picture, with no diagnostic. (All four are since fixed: two render correctly and two are
refused.) Progress is the number of genres passing all four checks, not the number of features
merged. **By that measure no genre has passed yet**, because checks 3 and 4 need the playtester.

## The playtester

It plays a compiled ROM in our emulator beside an independent interpreter of the same checked
game, and compares them every frame. It exists because today's other judges are a hand-written
reference kernel per game, or a person looking at Stella, and neither scales to five genres and
their variants. It lives in `packages/playtest`.

Design decisions:

- **The interpreter shares no answers with the compiler.** It does not use the rule lowering or
  the movement-bound code. It derives each bound from what the bound means: the whole object is
  drawn inside its band and its walls. Two hardware facts are given to it as inputs: where an
  object lands relative to its x (players x + 3, ball x + 2), and the positioning limit of
  x <= 149, past which the frame is 263 lines. Shared code would turn a shared mistake into
  agreement. It does consume the checked IR and the ledger's band lines, so an error in either is inherited.
- **A disagreement is a finding, never something to tune away.** It is settled from the spec, and
  the losing side is recorded.
- **It must catch known bugs before it is trusted:** add-then-unsigned-clamp velocity, a debounce
  never set or never cleared, an inverted sign branch, a missing carry clear in negation, edges
  lowered before moves, an edge firing a step early, a score that does not wrap, and the one-row
  bound clip.
- **Inputs hold a direction for long runs and also start at the bounds.** Uniform random input
  rarely reaches an edge, and a recorded script covers only what it drives: `tank-arena`'s golden
  input never reaches a bound, so it never saw the top-row clip. Seeds are fixed.
- **Whether two objects overlap is taken from the emulator in version 1.** Only the response to a
  collision is checked.
- **No image is rendered.** Presence and colour registers are compared instead. An image from the
  same emulator would share its blind spots.

It is two pull requests: the interpreter, comparison and input driver first; then a **variant
generator**, where each generated edit must either match or be refused with a `P1Error`. A plain
`Error` counts as a failure. At least one exists today: `E703` is thrown as one.

**Stella remains the check on the emulator itself**, for every new kernel shape. The playtester
cannot see anything our emulator models wrongly, such as the positioning displacement measured
on 2026-11-21. Hand-written references stay for new kernel shapes, not for every game.

## The ladder

Ordered so that each step reuses the last and adds as little unproven kernel work as possible.
All are original games; the classic lineage is in SPEC §9.

| # | Genre | Example | What it adds |
|---|---|---|---|
| 1 | Tank duel | `tank-arena` | Builds and plays today, without projectiles |
| 2 | Paddle and ball | `rally` | Phases E to G remain. (`paddle-duel` stays reserved for a version with paddle controllers) |
| 3 | Lane crossing | `frog-crossing` | An actor that crosses bands; a hardware sprite rebound in each band; NUSIZ copies; wraparound; speeds other than 1 |
| 4 | Fixed shooter | `space-swarm` | Fire button; missiles; spawn and destroy; which copy was hit; a two-line kernel |
| 5 | Brick breaker | `brick-breaker` | A playfield held in RAM and erased by hits; finding which brick was hit; a ball over a playfield |

Known risks, each to be measured before compiler work on that step:

- **Step 3, boundaries cost lines.** Repositioning is 3 lines an object (measured for two and
  three objects; the one-object figure is the formula), and a lane's kernel adds an entry line.
  Nothing draws an actor on those lines today, so the crossing actor would lose rows while it
  straddles a boundary.
- **Step 3, wraparound meets the x <= 149 limit.** A car leaving by the right edge passes through
  x 150 to 159, where positioning spends a third line and the frame is 263.
- **Step 4, missiles do not fit the one-line kernel.** The tank kernel has 5 free cycles a line
  (measured) and a missile needs about 24 (derived). Giving `tank-arena` projectiles through a
  two-line kernel would move its tanks to half resolution and change its golden, so it is a
  separate decision and not a free by-product.
- **Step 5, two existing limits.** No kernel draws a ball over a playfield (`E601`), and the ball
  shares the playfield's colour register, so ball and bricks would be one colour (`E509`). An
  asymmetric playfield must also be rewritten twice a line, unmeasured.
- **Scores.** Shooters and brick games usually want more than one digit. `digits 2` is refused
  (`E217`) and needs a kernel nobody has measured.

**Fallback for step 5:** `river-runner`, a vertical scroller. It is not a safe one: it probably
shares step 5's hardest risk, rewriting the playfield every line. `scroll-field.asm` measured
only a mirrored playfield with two registers, and no game kernel around it.

**Why this differs from SPEC §12**, which puts `brick-breaker` in phase 2 ahead of
`frog-crossing` and `space-swarm`: bands and their repositioning already exist, so crossing is
expected to need less new timing-critical kernel work than bricks do. That is an estimate.

Sound, conditions, timers, and win, lose and restart are needed by most of these. They land in
steps 3 and 4, when a game first needs each.

## Where the compiler stops today

Probed on 2026-12-19 with one-edit variants of `tank-arena.p1`. These eight were refused:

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

**One was not.** `mode asymmetric` builds with no diagnostic and produces a ROM byte-identical to
`mode repeat`, with the right-hand wall in the middle of the screen. `CTRLPF_MODE` in `build.ts`
maps both to 0. It must be refused until it is implemented. So diagnostics are a lower bound on
the work a game needs, not the whole of it.

SPEC §4 already shows syntax for several of these. That syntax is a sketch, not a commitment.

## How each genre is built

1. Write the game's `.p1` first, as it should read.
2. List every diagnostic the compiler gives, and check each accepted feature on the picture, since
   a feature can be accepted and ignored. That list is the work, and its length is the progress
   measure within a genre.
3. Build a fixture for the riskiest kernel question, with the prediction written before the run.
   If it does not fit, change the design before writing compiler code.
4. Extend the compiler, with the interpreter extended separately from the spec and not from the
   lowering.
5. Pass the four checks above, then a Stella review.

Before step 3, rally's golden and SPEC updates (phases F and G) finish. The user has decided that
coordinate semantics come after F and before the language reference. Doing them before a third
game depends on `y` being a loop counter is a recommendation.

## Open questions for the user

1. **Are these the five genres, in this order, and are the four checks the right bar?**
2. **The right edge of rally's court.** The ball stops about 7 pixels short of the screen, because
   x is capped at 149. To be decided after seeing it in Stella in phase E.
3. **8 KiB F8.** Nothing needs it yet. A game with several scenes and sound may.
