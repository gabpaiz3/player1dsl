# The third game: lane crossing (`frog-crossing`) — draft design

**Status: three choices decided, the document not yet approved.** On 2026-12-19 the user approved the
genre and then chose: the frog **hops**, lanes are written as a **`lanes` block**, and the game
**counts crossings and squashes with no ending** for now. Everything else here is a proposal. No
compiler code should be written from it until the user approves the document.

Numbers marked *spike* were measured on 2026-12-19 with a throwaway ROM that is not in the
repository. Numbers marked *derived* are arithmetic. Phase B measures both again as fixtures.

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
 |================================|
 |               @                |   start: grass
 +--------------------------------+
```

The art and rules are original. There is no river and nothing to ride on.

**In:** one scene, one crosser, up to eight lanes of traffic (more if they fit), one to three cars
a lane, speeds 1 to 3 either way, cars that wrap round the screen, two one-digit counters.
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
the existing boundaries. Only the lane boundary uses the new path.

## Approaches

### How the frog moves up and down

**A. It hops from lane to lane. Chosen by the user.** One press of the stick moves it one lane, and it is
always wholly inside a lane.
- The frog is never drawn on a boundary, so nothing has to draw it while a car is being placed.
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

- **`lanes NAME:`** holds `lane` lines, drawn from the top down, and one crosser. A lane needs a name
  only if a rule or the crosser uses it.
- **Heights.** A lane may state `height`. Those that do not share what is left equally, and any spare
  lines go to the last of them. The build report shows every lane's height. Art taller than its
  lane is refused.
- **`with ART at X color C moving DIR speed N`** gives a lane its traffic. `speed` is 1, 2 or 3.
  Traffic wraps: a car leaving one edge appears at the other, and can be seen on both sides.
- **`copies 2 or 3, close, medium or wide`** are the hardware's copies: 16, 32 or 64 pixels apart.
  Three wide copies do not exist and are refused. Copies share their art, colour and speed.
- **`traffic`** means every car in the block. A rule about one lane's cars is left for later.
- **`hops with joystick1 within road`**: one press, one hop. Up and down move one lane. Left and right
  move 8 pixels. The stick must be let go before the next hop. At the top lane, the bottom lane or
  the sides, a hop that would leave does nothing. If two directions are pressed together, up or
  down wins.
- **`returns to start`** puts the crosser back in that lane, at the x it was declared with.
- **`reaches goal`** runs once, on the frame the crosser enters that lane, before the picture is drawn.
  So a frog that reaches the goal is seen back at the start, and never standing in the goal.
- **Order in a frame:** traffic, then hops, then `reaches`, then the picture, then `hits`. This is
  the order the other games use.

**Refused, with a diagnostic:** a second crosser, traffic in the lane the crosser starts in, a speed
above 3, more lanes than fit (the message gives the line count), a `lanes` block with no crosser, a
second `lanes` block, and a playfield in a lane.

## How it maps to the hardware

| In the game | On the TIA |
|---|---|
| The frog | P0 in every lane. Its x does not change down the screen, so it is placed once, after the HUD |
| All traffic | P1, placed again at each lane |
| Copies | NUSIZ1, set at each lane. It must go back to one copy before the HUD, or the second counter is drawn several times |
| Lane colour | COLUBK, written in horizontal blank on every row |
| `frog hits traffic` | The P0/P1 latch, read in overscan, with the existing debounce |

- **The lane loop** writes COLUBK, GRP0 and GRP1 in horizontal blank from two pointers (19 cycles,
  *derived*). A blank sprite stands in for the frog in every lane but its own.
- **Vertical blank** needs about 20 of its 36 free lines: 5 to place the counters, 8 for traffic, 4
  or 5 for hops, one for `reaches`, and one or two for the counters' pointers (*derived*). `E705`
  guards it.
- **RAM** is about 20 bytes beyond the counters (*derived*).
- **Collision identity.** The `silent-failures` branch refuses a `hits` rule when another band also
  binds both of its objects. That is right for bands. A `lanes` block is the exception, because the
  crosser is drawn in only one lane a frame. The check must allow exactly this case and no wider
  one. The counters must still not overlap.

## The work, in phases

Each phase is one branch with an independent review.

| # | Phase | Notes |
|---|---|---|
| A | Parser, checker and game IR for the new forms, with every refusal above | No ROM change |
| B | Fixtures with written predictions: positioning at x 0 to 159, and a hand-written lane kernel as the reference. Stella | Can run beside A. The spike says what to expect, and is not the evidence |
| C | Catalog entries, the line ledger, and the emitted lane kernel, held to B's reference | After A and B |
| D | Rules: wrapping traffic, hops, `reaches`, `returns` | After A. Beside C if the files allow |
| E | `examples/frog-crossing`, behaviour tests from the trace, and a Stella review with the user | After C and D |
| F | The playtester's interpreter, written from this document and not from the compiler, then its variants and a golden | By someone other than the builder of C and D |

**`tank-arena` and `rally` must stay byte-identical throughout.**

## When it counts as working

The five checks apply, with one change. The fifth is "equal players get an even game, and skill
decides the result", and this game has one player. Proposed for a one-player game: **a better
simulated player makes more crossings for each squash, and one who never moves scores nothing.**

Variants for the fourth check: fewer and more lanes, a lane with no traffic in the middle, all
traffic one way, taller art, other speeds and copies, and no counters.

## Open risks

- **The game has no ending**, so "play it to a score" is the bar for now.
- **Wide traffic may be unfair.** Three medium copies at speed 3 may leave gaps nobody can cross. The
  simulated player can measure that.
- **Coordinate semantics.** The plan was to fix them before a third game. This one states no `y`, so I
  recommend not waiting. They still come before the language reference.

## Decided by the user, 2026-12-19

1. The frog hops, one lane for each press. It does not walk.
2. Lanes are written as a `lanes` block, not as ordinary bands.
3. The game counts crossings and squashes. An ending waits for the fixed shooter.

Still to approve, with this document: the change to the fifth check for one-player games, and the
calls listed under [What the new forms mean](#what-the-new-forms-mean).
