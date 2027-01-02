# Five genres — how the language widens, and how we know it worked

**Status: approved, partly done.** On 2026-12-19 the user approved rally's phase E (#24), the
playtester (its first half, #25) and an even court for rally (in #24), all merged. Later the same
day ("yes go") the user approved the four checks; simulated players as the fifth check; genres 3 to 5 in the order lane crossing, fixed shooter, brick breaker; and building them the same way as before: a separate builder for each, an independent review of each pull request, and a merge only on green CI. The build process below is that process. The
lane-crossing design was approved separately, on 2026-12-20. Statements about what will fit or cost
are estimates unless marked measured.

## Goal

Five genres of game that an author can specify in the DSL, without writing assembly and
without changing the compiler.

## When a genre counts as working

All five hold:

1. **It plays.** Its example builds, and scripted input can play it to a score or an ending.
2. **It holds its frame.** 262 lines on every frame of a seeded soak over long held inputs.
3. **It matches its source.** On every frame, the state, and each object's place, shape and
   colour, are what an independent reading of the `.p1` says.
4. **It generalises.** At least three variants of the game build and pass 1 to 3 with no compiler
   change. Every other variant tried either passes too, or is refused with a diagnostic. The
   variants come from the generator below or from someone other than the genre's builder.
   Refusals alone never satisfy this check.
5. **It plays fairly, and skill decides it.** Two simulated players with a reaction delay and an
   aiming error play the real ROM through its joysticks (`npm run simulate -- <game.p1>`). Equal
   players get an even game, and a much stronger one wins from either side. It applies only where
   two players can both score: in `tank-arena` only one can, and a one-player game needs another
   question. The skill settings are guesses, not measurements of people, and it does not measure
   fun.

The fourth is the one a single example cannot show. On 2026-09-07, four scenes each one edit
from `tank-arena.p1` gave a balanced ledger, a passing budget, a 262-line frame and a wrong
picture, with no diagnostic. (All four are since dealt with: three render correctly and one is
refused.) Progress is the number of genres passing all five checks, not the number of features
merged. **By that measure one genre has passed: lane crossing, on 2027-01-01**, as the
[section below](#how-frog-crossing-does) shows. `tank-arena` and
`rally` pass check 3 in seeded soaks. `rally` passes check 5 since 2026-12-20: equal players get an even
game at both skill levels and skill decides it, on the ROM. Before that day's change of serve it
failed, because nobody could return its first serve and the left started every game a point ahead. Check 4 needs variants, from the generator or from
someone other than the genre's builder.

### How frog-crossing does

| Check | Evidence, 2027-01-01 | What it does not show |
|---|---|---|
| 1. It plays | `frog-golden-coverage.test.ts`: one script crosses twice, loses three lives, reaches the game over, starts again and crosses. The user played the build before the power-on frame fix, and said that it plays well | Nobody has played the build since that fix, which changes only the first frame |
| 2. It holds its frame | `playtest-lives-frog-soak.test.ts`: 2,000 seeded frames of `frog-lives.p1`, which builds the same ROM. `power-on-frame.test.ts` has the first frame | |
| 3. It matches its source | The same soak, on every frame. In the review of #76 a second model, written from the spec and the `.p1`, also matched all 199 frames of the golden | The soak's interpreter reads the checked IR and the ledger's band lines, so it inherits an error in either. The second model did not, but it took one strobe offset from our emulator, and it is not in the repository |
| 4. It generalises | `npm run variants -- examples/frog-crossing/frog-crossing.p1 --count 10 --seed 1 --frames 2000`: of 40 variants 27 agree over 2,000 frames each, 13 are refused and none fails. One that agrees has also ended a game and started the next, with 262 lines on every frame | It edits one road's numbers, art and rules. It is not a different game written by another author |
| 5. Skill decides it | For one player the question is [another](2026-12-19-lane-crossing-design.md#when-it-counts-as-working), approved on 2026-12-20: a better player completes a larger share of its attempts, and one who never moves scores nothing. `npm run simulate`, 400 games a player at seeds 1 and 2: the strong player crosses on 12.5% of its attempts and the beginner on 0.1% and 0.2%. The difference is 12.5 points (95% interval 10.7 to 14.3) and 12.4 (10.6 to 14.2). One who never moves scores nothing in 60 seconds | How hard the game is for people. The skills are guesses, and the shares are low. With no delay and no error the same player crosses 99.9% of the time, which shows that the road can be crossed and not that it is fair |

## The playtester

It plays a compiled ROM in our emulator beside an independent interpreter of the same checked
game, and compares them every frame. It exists because today's other judges are a hand-written
reference kernel per game, or a person looking at Stella, and neither scales to five genres and
their variants. It lives in `packages/playtest`.

Design decisions:

- **The interpreter shares no answers with the compiler.** It does not use the rule lowering or
  the movement-bound code. It derives each bound from what the bound means: the whole object is
  drawn inside its band and its walls. Four hardware facts are given to it as inputs: where an
  object lands relative to its x (players x + 3, ball x + 2); the positioning limit of
  x <= 149, past which the frame is 263 lines; the 4-pixel side wall; and that a field's first
  loop line draws nothing. Shared code would turn a shared mistake into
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

It is two pull requests: the interpreter, comparison and input driver first (**merged**, #25);
then a **variant
generator**, where each generated edit must either match or be refused with a `P1Error`. A plain
`Error` counts as a failure. At least one exists today: `E703` is thrown as one.

**The two input gaps the generator was waiting on are closed.** Every pair of actors that sets the
latch a `hits` rule reads is now staged, in whichever band it is, and so is a hit on the frame of an
edge contact. Rules of one kind run in the order they are written (SPEC 4.3), as the interpreter
assumed.

**Stella remains the check on the emulator itself**, for every new kernel shape. The playtester
cannot see anything our emulator models wrongly, such as the positioning displacement measured
on 2026-11-21. Hand-written references stay for new kernel shapes, not for every game.

## The ladder

Ordered so that each step reuses the last and adds as little unproven kernel work as possible.
All are original games; the classic lineage is in SPEC §9.

| # | Genre | Example | What it adds |
|---|---|---|---|
| 1 | Tank duel | `tank-arena` | Builds and plays today, without projectiles |
| 2 | Paddle and ball | `rally` | Playable. Phases F and G remain. (`paddle-duel` stays reserved for a version with paddle controllers) |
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

**One was not.** `mode asymmetric` built with no diagnostic and produced a ROM byte-identical to
`mode repeat`, with the right-hand wall in the middle of the screen. It is `E224` now. So
diagnostics are a lower bound on the work a game needs, not the whole of it.

**These games built with no diagnostic and were wrong. There may be others.** Neither corpus game
does any of them. Each is now fixed or refused, by `p1 check` as well as `p1 build`, and
`playtest-known-disagreements.test.ts` holds every row:

| Game | What was wrong | Now |
|---|---|---|
| Two score digits overlap, with a `hits` rule on two sprites | The rule fired for actors that never met. The latch records which two TIA objects touched anywhere in the frame, not which actors. After that, a real hit may not score. | **Refused, `E514`**, unless the scores are at least 6 pixels apart, where no two digits share a pixel |
| `when b0 hits b1`, while a pair in another band touches | The same cause: the rule fired for actors that never met | **Refused, `E514`**, whenever another band draws two actors with the same two TIA objects, whether or not they could touch |
| `when a0 hits b1`, with the two in different bands | The rule fired when `a0` touched its own band-mate | **Refused, `E223`**: actors of different bands never meet |
| Any band below a walled field | The bottom wall was drawn 14 lines thick instead of 8. With a ball and no sprites below, it filled that whole band; and with a ball in the first band and the walls in the last, it filled the first | **Fixed**: the playfield is cleared before a group that does not write its own |
| A borderless field as the scene's first band | Its sprites' colours were never written: black on black with nothing below, the lower band's colours otherwise. The ball was right. | **Fixed**: they are written in vertical blank |
| `mode asymmetric` | Byte-identical to `mode repeat` | **Refused, `E224`** |
| An actor placed at a y its field cannot draw, such as `(40, 185)` | It was not drawn, or was drawn cut off. The checker accepts any y from 0 to 191 | **Refused, `E513`**, with the range its movement is clamped to |

`E514` matters most for step 3, which puts actors in each of several bands: a `hits` rule there
needs the latches read and cleared band by band. The check is one function, `sharedLatches` in
`packages/compiler/src/latches.ts`, so that is the one to narrow.

SPEC §4 already shows syntax for several of these. That syntax is a sketch, not a commitment.

**These valid games stopped the build with an internal error, not a diagnostic.** They are not
the silent kind above, so the playtester does not hold them. `packages/assembler/test/assemble.test.ts`
holds the cause, and `packages/compiler/test/build.test.ts` builds all six scenes; each throws there
with the assembler from before #32 swapped in. The other five were also built and played once by
hand, on 2026-12-20, before they were tests:

| Game | What was wrong | Now |
|---|---|---|
| Three bands with a ball, such as a borderless field with two tanks and a ball over two 2-tank bands, heights 24, 24 and the rest. Six such scenes were found on 2026-12-20 | The assembler threw `branch out of range (142 bytes)` at a branch that settles 7 bytes away. It measured the branch on a pass whose addresses a later pass moved, once operands shrank to zero page | **Fixed**: a branch's range, and a zero-page-only operand's value, are judged only on a pass where nothing moved. A source whose addresses never settle is refused instead of returned. `packages/assembler/test/assemble.test.ts` |

## How each genre is built

1. Write the game's `.p1` first, as it should read.
2. List every diagnostic the compiler gives, and check each accepted feature on the picture, since
   a feature can be accepted and ignored. That list is the work, and its length is the progress
   measure within a genre.
3. Build a fixture for the riskiest kernel question, with the prediction written before the run.
   If it does not fit, change the design before writing compiler code.
4. Extend the compiler, with the interpreter extended separately from the spec and not from the
   lowering.
5. Pass the five checks above, then a Stella review.

Before step 3, rally's golden and SPEC updates (phases F and G) finish. The user has decided that
coordinate semantics come after F and before the language reference. Doing them before a third
game depends on `y` being a loop counter is a recommendation.

## Open questions for the user

1. ~~**Are these the five genres, in this order, and are the four checks the right bar?**~~ Yes to
   both, 2026-12-19.
2. ~~**The right edge of rally's court.**~~ Decided 2026-12-19, after seeing it in Stella: the
   paddles and the serve moved so that the ball has the same room behind each paddle. The x cap
   stays.
3. **8 KiB F8.** Nothing needs it yet. A game with several scenes and sound may.
4. ~~**Should simulated players be a fifth check?**~~ Yes, 2026-12-19. The playtester says whether
   the ROM is right; this says something about whether the game plays well.
