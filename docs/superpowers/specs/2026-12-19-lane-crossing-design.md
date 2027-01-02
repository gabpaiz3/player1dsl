# The third game: lane crossing (`frog-crossing`) — design

**Status: approved by the user on 2026-12-20.** On 2026-12-19 the user approved the genre and
then chose: the frog **hops**, lanes are written as a **`lanes` block**, and the game
**counts crossings and squashes with no ending** for now. On 2026-12-20 the user approved the
whole document, including the calls this document made. Building follows its plan, phase by phase.

**Since 2027-01-01 the game has an ending.** `examples/frog-crossing` has three lives and a game over
in place of its squash counter, as [the lives design](2026-12-31-lives-and-game-over-design.md)
approved on 2026-12-31 says. The game described here, with two counters and no end, is kept as
`tests/fixtures/p1/frog-crossing-surface.p1`.

Numbers marked *spike* were measured on 2026-12-19 with a throwaway ROM that is not in the
repository. Numbers marked *derived* are arithmetic. Numbers marked *review* were measured by an
independent check of the first draft, with its own extended copy of that ROM. Phase B measures all
of them again as fixtures.

## The game

One player moves a frog from the bottom of the screen to the top, across eight lanes of traffic.
Reaching the far side scores a crossing. Touching a car counts a squash and sends the frog back.

```text
 +--------------------------------+
 |        3               1       |   crossings, squashes
 |================================|   goal: grass
 |             ##                 |   >
 |--------------------------------|
 |       ##      ##               |   <
 |--------------------------------|
 |  ##              ##            |   >>     ... eight lanes in all
 |               @                |   start: grass
 +--------------------------------+
```

The art and rules are original. There is no river and nothing to ride on.

**In:** one scene, one crosser, up to eight lanes of traffic (more if they fit), one to three cars
a lane, speeds 1 to 3 either way, cars that wrap round the screen, two one-digit counters (each
goes from 9 back to 0).
**Out, for now:** an ending, lives, sound, a timer, two players, cars of different art in one lane.
An ending belongs to the fixed shooter step, which needs one more.

## What was measured before writing this

The worry in the five-genres design was that lanes cost lines and that a car leaving the screen
breaks the frame. A throwaway eight-lane ROM with moving cars and a frog answered both.

| Question | Result | Evidence |
|---|---|---|
| Do eight 16-line lanes, a goal, a start and a 12-line HUD fit in 192 lines? | Yes, with a 16-line goal and a 17-line start | *spike*: 262 lines on 1,200 of 1,200 frames |
| What does a lane boundary cost? | **2 lines**, not the 3 that `repositionLines(1)` charges | *spike* |
| Can a car be placed at every x from 0 to 159 without an extra line? | Yes, with the change below | *spike*: every car row right in 9,600 lane checks. Stella agreed on eight lanes at x = 0, 149, 150, 153, 156, 159, and with copies at 150 and 158 |
| Do NUSIZ copies wrap round the edge? | Yes | *spike*, and Stella |
| Can one collision latch say the frog was hit, with eight lanes sharing one player object? | Yes, for this design | *spike*: 172 hits, none wrong, none missed |
| Do the counters draw correctly when every lane moves and recolours P1? | Yes, if P1's copies are reset first | *review* |
| Do eight lanes of traffic, hops and the rules fit in vertical blank? | Yes: 18 or 19 lines of 36 | *review*, *derived* |
| How much ROM? | 879 bytes of code, without score drawing, joystick input or hit rules | *spike* |

Without the positioning change, the same ROM gave frames of 262, 263 and 264 lines.

**Why the boundary is 2 lines.** The loop's last line has spare time, so the car's x is loaded
there. Line 1 is the positioning strobe. Line 2 is the `HMOVE` line, where the next lane's colour,
copies and sprite pointers are also set. The `HMOVE` comb is black, so line 2 is drawn black
across the whole screen, and it reads as the line between lanes. The boundary after the HUD is 3
lines, because that loop ends on a `WSYNC`.

**Why x of 150 to 159 works.** The positioning routine's strobe lands on cycle 74 there, and the
`sta WSYNC` after it no longer fits in the line, so it costs a whole extra one. A second path for
those ten positions leaves the `WSYNC` out: one `nop` reaches the end of the line, and `HMOVE` is
strobed on cycle 3 of the next, where it always is. `POSITIONABLE_X_MAX` (149) stays as it is for
the existing boundaries. Only the lane boundary uses the new path. It is a separate
routine, emitted only for a game with lanes: changing `PosObjectX` itself would change the ROMs of
`tank-arena` and `rally`.

## Approaches

### How the frog moves up and down

**A. It hops from lane to lane. Chosen by the user.** One press of the stick moves it one lane, and it is
always wholly inside a lane.
- The frog is never drawn on a boundary, so nothing has to draw it while a car is being placed. This
  holds only because the bottom row of every lane is blank; see [The picture](#the-picture).
- It is in one lane at a time, so the two player objects can only meet in that lane. One latch, read
  once a frame, is enough, and the "which actor was it" problem of SPEC §4.3 does not arise.
- Its position is a lane, so the source never states a `y`. The unfinished coordinate work does not
  leak into this game.
- This is the version the spike measured.

**B. It walks smoothly, a line at a time.** It looks finer and feels slower. But it must be drawn
across boundaries, and the positioning line has no time to change its picture. The likely result
is a row drawn twice at each boundary. Nothing has measured it. It could be added later as a
second way to move, without changing the rest.

**C. Use today's bands and let the frog cross them.** Rejected. The frog would vanish on each
boundary, which is the kind of wrong picture this project refuses.

### How lanes are written

**1. A `lanes` block. Chosen by the user.** A lane is one line of source:

```p1
  lanes road:
    lane goal color grass
    lane color asphalt with car at 0 color red moving right speed 1
    lane color asphalt with car at 20 color yellow moving left speed 2 copies 2 close
    lane start color grass
    actor frog uses frog at 76 in start color green controls joystick1
```

**2. Ordinary bands, one per lane.** No new block, but each lane needs its own band, actor, movement
rule and hit rule:

```p1
  band lane1 height 16:
    background asphalt
    actor car1 uses car at (0, 8) color red velocity (1, 0)
  band lane2 height 16:
    background asphalt
    actor car2 uses car at (20, 8) color yellow velocity (-2, 0) copies 2 close
...
every frame:
  car1 moves by velocity within lane1 wrapping
  car2 moves by velocity within lane2 wrapping
...
when frog hits car1:
...
when frog hits car2:
```

Eight lanes take about 40 more lines, and every rule is written eight times. It also leaves the
frog with no band of its own, so `within` would need a new meaning anyway.

## The whole example, as proposed

```p1
game "Frog Crossing"
target ntsc
cartridge 4k

palette road:
  night = $00
  hud = $0E
  grass = $D2
  asphalt = $04
  green = $C8
  red = $46
  yellow = $1E
  blue = $86

sprite frog 8x8:
  X......X
  .X.XX.X.
  ..XXXX..
  .XXXXXX.
  ..XXXX..
  .X.XX.X.
  X......X
  ........

sprite car 8x6:
  .XX..XX.
  XXXXXXXX
  XXXXXXXX
  XXXXXXXX
  XXXXXXXX
  .XX..XX.

scene crossing:
  background night

  band hud height 12:
    score p0 at (60, 2) digits 1 start 0 color hud
    score p1 at (92, 2) digits 1 start 0 color hud

  # Top to bottom, as they are drawn. No heights: the lanes share what the HUD leaves.
  lanes road:
    lane goal color grass
    lane color asphalt with car at 0 color red moving right speed 1
    lane color asphalt with car at 20 color yellow moving left speed 1 copies 2 close
    lane color asphalt with car at 40 color blue moving right speed 2 copies 2 medium
    lane color asphalt with car at 60 color red moving left speed 2
    lane color asphalt with car at 80 color yellow moving right speed 3
    lane color asphalt with car at 100 color blue moving left speed 1 copies 3 medium
    lane color asphalt with car at 120 color red moving right speed 1
    lane color asphalt with car at 140 color yellow moving left speed 2 copies 2 wide
    lane start color grass
    actor frog uses frog at 76 in start color green controls joystick1

every frame:
  traffic moves within road
  frog hops with joystick1 within road

when frog hits traffic:
  score p1 += 1
  frog returns to start

when frog reaches goal:
  score p0 += 1
  frog returns to start
```

## What the new forms mean

These are my calls, open to correction.

- **`lanes NAME:`** holds `lane` lines, drawn from the top down, and exactly one crosser.
- **`lane [NAME] [height N] color C [with ...]`.** A name is needed only if a rule or the crosser uses
  it. `height`, `color` and `with` cannot be lane names. The lane's own colour comes before `with`,
  and the traffic's after.
- **Heights.** Lanes without a `height` share what is left equally, and any spare lines go to the last
  of them. Ten lanes share 161 lines in the example, so each gets 16 and the start gets 17. The
  build report shows every lane's height.
- **`with ART at X color C moving DIR speed N`** gives a lane its traffic. X is 0 to 159: traffic is
  the one exception to `E510`'s limit of 149. `speed` is 1, 2 or 3. Traffic wraps: a car leaving one
  edge appears at the other, and can be seen on both sides.
- **`copies 2 or 3, close, medium or wide`** are the hardware's copies: 16, 32 or 64 pixels apart.
  Three wide copies do not exist and are refused. X places the first
  copy, and the others follow to its right, wrapping at 160. Copies share their art, colour and
  speed.
- **`traffic`** means every car in the block. It is a reserved name, so no actor may use it. A rule
  about one lane's cars is left for later.
- **`traffic moves within road`** moves every car by its own speed.
- **The crosser** is `actor NAME uses ART at X in LANE ...`. It has an x and a lane, and no `y`.
- **`hops with joystick1 within road`.** Up and down move one lane. Left and right move 8 pixels,
  within x 0 to 149. One press is one hop:
  - After a hop, the stick must be fully centred before the next one.
  - A hop that would leave the lanes or the sides does nothing, and still uses up the press.
  - The game starts as if the stick were held, so a stick held at power-on does not hop.
  - If two directions are pressed together, up or down wins.
- **`reaches LANE`** runs once, on the frame a hop takes the crosser into that lane, before the picture
  is drawn. So a frog that reaches the goal is seen back at the start, never in the goal.
  Being put somewhere by `returns` is not reaching it.
- **`returns to LANE`** puts the crosser back at the lane and x it was declared with. LANE must be its
  own starting lane. It does not release the stick, so holding up through a squash does not hop.
- **`frog hits traffic`** fires once per contact, like every `hits`. While the crosser is still touching
  any car, it is one contact, even if it hops from one car straight into another.
- **`returns` ends the contact.** A `hits` rule that returns the crosser leaves its contact flag
  clear. Without this, a squash on the very next frame is ignored and the frog sits unhurt inside a
  car. With the existing flag, *review* measured 3 contacts missed beside 147 counted. It is safe
  because the starting lane never has traffic.
- **Order in a frame:** traffic, then hops, then `reaches`, then the picture, then `hits`. This is
  the order the other games use. A hop into a car is therefore seen for one frame, then scored.

**Allowed beside a `lanes` block:** at most one band, holding only scores, above it. With no such
band, the crosser is placed in vertical blank and the lanes get those lines.

**Refused, with a diagnostic:**
- a second `lanes` block, any other band, or a band below the lanes;
- no crosser, or a second one;
- traffic in the crosser's starting lane or in the top lane (the top lane's car would be placed on
  the lines above it, where the crosser is placed after a HUD, or where the lanes are entered with
  none; no kernel for either has been measured);
- art that is not shorter than its lane, or a crosser taller than any lane allows;
- more lanes than fit, with the line count in the message;
- a speed above 3, a playfield in a lane, or a block as crosser or traffic;
- the older forms on a crosser: `moves`, `touches`, `velocity`, and any change to `frog.x`.

## The picture

This section is what the reference kernel, the compiler and the playtester must all agree on.

- **Art is centred in its lane.** If the spare rows are odd in number, the extra one goes below. Since
  art is always shorter than its lane, **the bottom row of every lane is blank**. The TIA goes on
  drawing the last row it was given through the boundary, so without this the art would smear
  there, and the latch would report hits that did not happen (*review*: 102 wrong frames in 600).
- **A lane with traffic is preceded by two boundary lines.** The first has the previous lane's colour,
  the second is black. These two lines are not part of either lane's height.
- **A lane without traffic has no boundary** and no divider above it. So the start follows the last
  traffic lane directly.
- **After the HUD come three lines**, in this order: two in the scene's background, then one black.
- **The HUD is drawn on the scene's background.** Objects sit at x + 3, as everywhere.
- **With no HUD** (phase C2, 2026-12-21), one line comes before the first lane: visible line 0,
  in the scene's background. The crosser is placed in vertical blank, and vertical blank still
  undoes the lanes' leftovers. Measured in `examples/frog-crossing/reference/lanes-no-hud.asm`,
  and seen in Stella; until C2 such a scene was refused (`E518`).
- In a lane's height the lane colour fills every row, edge to edge.

## How it maps to the hardware

| In the game | On the TIA |
|---|---|
| The frog | P0 in every lane. Its x does not change down the screen, so it is placed once: after the HUD, or in vertical blank with none |
| All traffic | P1, placed again at each lane that has some |
| Copies | NUSIZ1, set at each lane |
| Lane colour | COLUBK, written in horizontal blank on every row |
| `frog hits traffic` | The P0/P1 latch, read in overscan |

- **The lane loop** writes COLUBK, GRP0 and GRP1 in horizontal blank from two pointers (19 cycles, or
  21 if both tables cross a page, *derived*). A blank sprite stands in for the frog in every lane but
  its own, and for traffic in a lane with none.
- **Before the HUD, the lanes' leftovers must be undone:** NUSIZ1 back to one copy, COLUBK to the
  scene's background, GRP0 and GRP1 to zero, and P1's place and colour. The compiler writes COLUBK once
  at reset today, and the spike's HUD came out grass green because of it.
- **Vertical blank** uses 18 or 19 of its 36 lines: 5 to place the counters, 8 for traffic, 4 or 5
  for hops, one for `reaches` (*derived*). `E705` guards it.
- **RAM** is about 17 bytes beyond the counters (*derived*).
- **Collision identity.** The `silent-failures` branch will refuse a `hits` rule when another band also
  binds both of its objects. A `lanes` block is the exception, because the crosser is drawn in only
  one lane a frame. `traffic` must count as bound to P1 for that check, or a rule about it is
  skipped. Counters whose digits can touch are still refused.

## The work, in phases

Each phase is one branch with an independent review, and updates `SPEC.md` for what it adds.

| # | Phase | Notes |
|---|---|---|
| A | Parser, `p1 fmt`, checker and game IR for the new forms, with every refusal above | Fixes the names of the shared state (each car's x, the crosser's x and lane, the held and contact flags), which C, D and F all use. Until C lands, `p1 check` and `p1 build` refuse a `lanes` block with a diagnostic. After C, `p1 check` and `p1 build --static` accept it. A full build refuses until D |
| B | Fixtures with written predictions: positioning at x 0 to 159, and a hand-written lane kernel as the reference, checked in Stella | Beside A. The spike says what to expect, and is not the evidence. Use art that is not the same upside down, two lane heights, a drawn HUD, and a lane without traffic. The spike centres an odd height the other way round: follow [The picture](#the-picture) |
| C | Catalog entries, the line ledger, and the emitted lane kernel, held to B's reference | After A and B |
| D | Rules: wrapping traffic, hops, `reaches`, `returns` | The lowering and its cycle tests can run beside C. Its behaviour tests need C |
| E | `examples/frog-crossing`, behaviour tests from the trace, and a Stella review with the user | After C and D. **Done 2026-12-31:** the user played it in Stella and said it looks good. **Changed 2027-01-01:** the example has three lives and a game over, and its long behaviour tests play the two-counter fixture |
| F | The playtester's interpreter, its input plans and the variants | Written from this document and not from the compiler, by someone other than C's and D's builder. Today's plans hold a direction for long runs, which is one hop each. **Done 2026-12-21:** the interpreter, the lane geometry and the hop plans were built by a builder who saw neither the compiler's lanes code nor its emitted assembly, and agree with the ROM on every frame of the surface and reference fixtures and every named variant; 17 ROM edits and 9 interpreter mutants are each caught. `npm run variants` plays edited games |
| G | The golden, and a simulated player for the fifth check | After E and F, and after the lives work, so that both are made from the finished game. **Done 2027-01-01:** a golden of 199 frames (#76), and `npm run simulate` for one player on a road (#77). The five checks are answered in [the five-genres design](2026-12-19-five-genres-design.md#how-frog-crossing-does) |

**`tank-arena` and `rally` must stay byte-identical throughout.**

## When it counts as working

The five checks apply, with one change to the fifth. The fifth is "equal players get an even game, and skill
decides the result", and this game has one player. Proposed for a one-player game: **a better
simulated player completes a larger share of its attempts, and one who never moves scores nothing.**
An attempt ends in a crossing or a squash. They are counted from the rules firing and not from the
display, which wraps at ten. Phase G chooses how many frames make the answer reliable. *Settled 2027-01-01:* 400
games of three lives for each player, chosen on a road of its own before the first run on the example.

Variants for the fourth check, each changing a rule, a shape or the layout: fewer and more lanes, a lane with no traffic in the middle, all
traffic one way, taller art, other speeds and copies, and no counters.

## Open risks

- **The game has no ending**, so "play it to a score" is the bar for now. *Settled 2027-01-01: three lives, then a game over.*
- **Wide traffic may be unfair.** Three medium copies at speed 3 may leave gaps nobody can cross. The
  simulated player can measure that. *Measured 2027-01-01:* nobody is shut out. The same player with no delay and no
  error crosses 99.9% of the time. In the example the lane of three medium copies moves at speed 1, and is the
  hardest: the strong player is squashed on a little over half of its hops into it. At speed 3, which is what this
  risk names, the review of #79 played the ROM at seed 1, each game cut at 3,000 frames: the player with no delay and
  no error crossed on 422 of 423 attempts in 25 games, and the strong one on 5 of 185 in 60 games. So it can be crossed, but is far harder for a player who is slow and makes errors.
- **Coordinate semantics.** The plan was to fix them before a third game. This one states no `y`, so I
  recommend not waiting. They still come before the language reference.

## Decided by the user, 2026-12-19

1. The frog hops, one lane for each press. It does not walk.
2. Lanes are written as a `lanes` block, not as ordinary bands.
3. The game counts crossings and squashes. An ending waits for the fixed shooter. *Replaced by the user on 2026-12-31: three lives and a game over, without waiting.*

Approved with this document on 2026-12-20: the change to the fifth check for one-player games, and
the calls listed under [What the new forms mean](#what-the-new-forms-mean) and
[The picture](#the-picture).
