# The second game: joystick pong — Design and plan

**Date:** 2026-12-14
**Status:** decided. The four surface-syntax choices below were made by the user on 2026-12-14,
and the six open questions at the end were answered on 2026-12-17: every recommendation adopted.
**Gate:** MET 2026-12-17 -- PR 14 merged the positioning fix to `main`. No golden was to be
recorded until the positioning fix, branch `wsync-between-positioning`, had merged to `main`. That branch puts `sta WSYNC` between
positioning calls and aligns `PosObjectX` to 16 bytes. See [Sequencing](#sequencing).

## Why this game

SPEC §12 names `paddle-duel` and `brick-breaker` as the phase-2 games, and both are blocked:

- `paddle-duel` needs INPT capacitor timing. `tia.ts` returns 0 for it, and SPEC §3 defers it.
- `brick-breaker` needs per-line playfield rewrites, and ball-vs-playfield collision as well.

A two-player pong-style game with joysticks is the cheapest game that is not `tank-arena` in
disguise: two paddles and a ball, with no wall runs and no border. It needs four things the
language cannot say today. The game layer needs signed state and a conditional, which means a
statement language beyond `move` and `+=`. The ball needs `ENABL` and `RESBL` emitted. Paddles
need a `moves` that is vertical only. That is the material `docs/language-reference.md` will be
written from, once coordinate semantics are also fixed.

**Name.** This plan calls the example **`rally`** (`examples/rally/`, `game "Rally"`). SPEC §9
gives original names to all of its examples, and "Pong" is a commercial title. "Joystick pong"
describes the genre here and is not a name. Once paddles exist, the paddle-controlled version
becomes `paddle-duel`. The name is open question 6.

## What reading the code found

The continuation prompt says `ball-and-paddles.asm` is "the kernel shape pong needs, already
measured". That holds for the band boundary only. These findings change the scope:

1. **No per-line kernel exists that can draw a ball.**
   - What `ball-and-paddles.asm` measured is the boundary cost at n = 3, which is 7 lines, in
     the old back-to-back positioning shape. With the fix it is 3n = 9 (see
     [Budget impact](#budget-impact)). Its
     header says both bands emit only WSYNCs. `GRP0`, `GRP1` and `ENABL` are written once in
     vertical blank, so all three objects are full height.
   - The field loop of `two-sprite-static-field` has **5 free cycles per line**, measured on
     2026-08-17. Drawing a ball at its own height needs a range test of roughly 15–25 cycles,
     which is a derived figure.
   - So `rally` needs a **new catalog entry**. Its cost must be measured by a new kernel-shape
     fixture before the entry exists, which is the rule in `kernel-measurements.md`.
2. **`bindObjects` hands out only `p0` and `p1`.** A third holder in a band gets `E501`, and
   nothing can bind the TIA ball.
3. **`decompose()` turns any band without a playfield into `glyphs`.** A borderless field
   would therefore select the BCD score kernel. A borderless `loop` decomposition is needed,
   with an entry row and a loop and no wall runs.
4. **`movementBounds` assumes side walls.** It takes `wallPixels`, and it uses the player's
   offset of x + 3. The ball lands at x + 2: `BALL`/`MISSILE_STROBE_DELAY` is 7, measured on
   2026-09-27.
5. **The statement language is thinner than the AST suggests.**
   - `IfStmt` exists in `ast.ts`, but `parseStmt` never produces it.
   - `Binary` has only `+` and `-`, with no unary minus and no comparisons.
   - `Assign` parses, but the checker rejects it with `E209`.
   - `ValueType` is `byte | bool`, while SPEC §4.2 lists `int8`.
   - `lowerMove` always emits all four directions.
6. **The ball's colour is `COLUPF`.** The ball shares its colour register with the playfield,
   so a scene that has a playfield and a ball in different colours cannot be drawn. `rally`
   has no playfield. The checker must still refuse that case, not render it wrong.
7. **The ball's size lives in `CTRLPF` D4–D5,** which `emitInit` already writes for the
   playfield's reflect bit. The two have to be combined into one write.
8. **The emulator refuses `VDELxx`.** `tia.ts:263` throws on an enabling write. Any kernel
   option that relies on vertical delay first needs VDEL modelled and measured against Stella.
9. **The ball-against-paddle latches already exist.**
   - `ball|p0` is `CXP0FB` D6, and `ball|p1` is `CXP1FB` D6.
   - `lowerCollision` already takes the `bvc` path for a D6 latch.
   - The existing debounce gives a reversal once per contact, which is the behaviour pong wants.

## Surface syntax

The user chose one form for each construct. The alternatives considered are listed under each
choice.

### The ball: an actor with a block shape

```p1
band field:
  actor paddle0 uses paddle at (16, 90) color red controls joystick1
  actor paddle1 uses paddle at (140, 90) color blue controls joystick2
  actor puck is block 2x4 at (80, 96) color white velocity (1, 1)
```

`actor` remains the only way to declare a logical object. `is block WxH` gives the actor a
solid shape instead of sprite art, and the compiler binds that actor to the TIA ball. Width is
1, 2, 4 or 8, the values `CTRLPF` D4–D5 can encode. Height is any number of lines. The binding
is printed in the build report (`puck -> ball`). AGENTS.md requires the logical/physical split
to be explicit, and this keeps the compiler's choice visible without putting a register name
in the source.

**Considered:**

- A dedicated `ball puck size 2 height 4` item. Simpler, but it puts a TIA object name into
  the game layer.
- A sprite plus `drawn as ball`. The art would have to be a solid rectangle, which the checker
  would then police.

**Scope for phase 2:** one block per band, bound to the ball. A second block could later bind
to a missile, since M0 and M1 are blocks too. For now it is refused with a new `E5xx`, until
missile emission exists.

### Signed state: velocity on the actor

```p1
actor puck is block 2x4 at (80, 96) color white velocity (1, 1)

every frame:
  puck moves by velocity within field

when puck hits paddle0:
  puck.vx = -puck.vx
```

- `velocity (vx, vy)` generates two `int8` variables, `puck_vx` and `puck_vy`, addressable as
  `puck.vx` and `puck.vy`.
- `int8` enters `ValueType` and the RAM allocator. There is no general `state` declaration yet.
  That is the larger language design question, and nothing in `rally` forces it.
- Each component must be **±1** in phase 2. This mirrors `E701` for movement speed: a step
  larger than one needs a clamp that cannot overshoot, and nothing has measured that.

**Considered:**

- General `state x: int8 = 1` declarations. More general, and closest to SPEC §4.2, but more
  surface to design and document now.
- Headings and a `reverse` verb. Cheapest, but `int8` stays unbuilt.

### The conditional: edge events

```p1
when puck touches field top or bottom:
  puck.vy = -puck.vy

when puck touches field left:
  score p1 += 1
  puck.x = 80

when puck touches field right:
  score p0 += 1
  puck.x = 80
```

`when A touches <band> <edge> [or <edge>]` takes the same form as `when A hits B`. The
compiler derives each edge constant in the same way `within` derives a movement bound. The
author never writes a coordinate except for the reset value. This matters because a
coordinate in a condition today is the field loop's counter: larger is higher, and the origin
sits two lines below the bottom of the field. Edge events keep that out of the game layer.

**A refinement to the preview the user picked, which was my call:** the preview used
`leaves field left` for scoring. `moves by velocity within field` clamps, so the ball never
leaves the field. It comes to rest on the edge. So all four edges use `touches`, which fires
when the ball reaches the clamp. `leaves` would need an unclamped axis, and nothing needs one
yet.

**Semantics:** once per contact, like `hits`. A `when` rule fires once when the condition
becomes true, and fires again only after the condition has been false. That needs one debounce
byte per edge rule, which is what `hits` already pays. A level-triggered `touches` would be the
only `when` that fires every frame, and the next author would trip over the inconsistency.
This is open question 4.

**Considered:**

- A general `if` with `< <= > >=`. This is what a language reference eventually needs, but
  today it would expose counter-based coordinates.
- A built-in `bounces within field` verb. Least code for the author, but it adds no
  conditional at all.

`IfStmt` stays in the AST, unparsed. Edge events are a conditional, but a narrow one. A general
`if` waits until coordinates mean something.

### Vertical-only movement: an adverb on the rule

```p1
every frame:
  paddle0 moves vertically with joystick1 speed 1 within field
  paddle1 moves vertically with joystick2 speed 1 within field
```

The constraint lives on the rule, next to `speed` and `within`. `horizontally` is the symmetric
form, and it costs nothing to add at the same time. Lowering emits only the up and down
directions, so the rule costs two fragments instead of four.

**Considered:**

- A trailing `along y`. It generalises, but it adds another clause to a line that is already
  long.
- `controls joystick1 vertically` on the actor. It is declared once, but the rule no longer
  says the whole thing.

### The whole example, as proposed

```p1
game "Rally"
target ntsc
cartridge 4k

palette court:
  background = $00
  hud = $0E
  red = $46
  blue = $86
  white = $0E

sprite paddle 8x16:
  ...XX...
  ...XX...
  ...XX...
  ...XX...
  ...XX...
  ...XX...
  ...XX...
  ...XX...
  ...XX...
  ...XX...
  ...XX...
  ...XX...
  ...XX...
  ...XX...
  ...XX...
  ...XX...

scene court:
  background background

  band hud height 12:
    score p0 at (60, 2) digits 1 start 0 color hud
    score p1 at (92, 2) digits 1 start 0 color hud

  band field:
    actor paddle0 uses paddle at (16, 90) color red controls joystick1
    actor paddle1 uses paddle at (140, 90) color blue controls joystick2
    actor puck is block 2x4 at (80, 96) color white velocity (1, 1)

every frame:
  paddle0 moves vertically with joystick1 speed 1 within field
  paddle1 moves vertically with joystick2 speed 1 within field
  puck moves by velocity within field

when puck hits paddle0:
  puck.vx = -puck.vx
when puck hits paddle1:
  puck.vx = -puck.vx

when puck touches field top or bottom:
  puck.vy = -puck.vy
when puck touches field left:
  score p1 += 1
  puck.x = 80
when puck touches field right:
  score p0 += 1
  puck.x = 80
```

## IR and compiler changes, layer by layer

| Construct | Parser / AST | Checker / game IR | Layout / runtime | Rule lowering |
|---|---|---|---|---|
| `is block WxH` | `ActorDecl.shape: { sprite } \| { block: {w, h} }` | width ∈ {1,2,4,8}, else new `E2xx`; `ActorIr.shape` | `bindObjects` binds a block actor to `ball`; a second block gives a new `E5xx` | — |
| `velocity (vx, vy)` | actor attribute | `int8` in `ValueType`; variables `<actor>_vx/_vy`; ±1 only, else new `E7xx` | RAM allocator sizes `int8` as one byte | — |
| `moves by velocity` | `MoveStmt.by: 'control' \| 'velocity'` | `MoveRule.source` | bounds per actor *shape*, including the ball's x + 2 | **branch on the sign of `vx`**: if it is negative, use the existing `dec` direction fragment with its lower clamp, otherwise the `inc` fragment with its upper clamp. This is `direction()` keyed on the sign bit instead of `SWCHA`, so its cost is already pinned and the clamp asymmetry stays in `rules.ts`. **Not** `clc / adc` followed by an unsigned clamp. Without side walls `xMin` can be 0, so x = 0 with vx = −1 wraps to 255, the upper clamp pins the ball to the right edge, and `touches field right` scores for the wrong player. That ROM would compile, run and keep a 262-line frame. ±1 components are what make the branch form sufficient. |
| `moves vertically` | `MoveStmt.axes: 'both' \| 'vertical' \| 'horizontal'` | `MoveRule.axes` | — | emit only the chosen directions |
| `-expr`, `a = b` | unary minus in `parsePrimary`; `Assign` already parses | `Assign` lowered to `AssignRule`; negation only on `int8`, else new `E2xx`; literal range-checked against the target's type | — | `lda / eor #$FF / clc / adc #1 / sta` |
| `when A touches band edge` | new `WhenTouchesDecl` | `WhenTouchesIr { actor, band, edges[], debounce }`; `E219`'s rule applies (an actor is bounded only by its own band) | edge constants from the same `movementBounds` the clamp uses, so the two cannot disagree | compare against the clamp's *resting* value (a lower bound rests at C − 1, not C), debounce, actions; runs in vertical blank **after** `every frame` |
| `when puck hits paddle0` | unchanged | unchanged | `collisionLatch('ball','p0')` already exists | unchanged (`bvc` path) |
| ball colour | — | block colour ≠ playfield colour in the same scene gives a new `E5xx` (`COLUPF` is shared) | `COLUPF` written from the block's colour when there is no playfield | — |
| ball size | — | — | `emitInit` ORs `CTRLPF` D4–D5 with the playfield's mode bits | — |

**Rule order is a semantic, not an accident.** The proposed frame is:

1. vertical blank runs `every frame` moves;
2. then the edge events;
3. overscan reads the collision latches for this frame's picture and runs `hits` rules, which
   is already true today.

A paddle reversal therefore takes effect on the next frame's move. SPEC §4.3 should say so when
it is updated.

### The catalog entry and the emitter

A new entry, provisionally **`two-sprite-ball-field`**:

- `kinds: ['entry', 'loop']` and `objects: 3`.
- `writes` add `ENABL` with timing `deadline` to the GRP and PF writes.
- `EMITTERS` gains a row, so `emit.ts`'s guard test goes red until one exists. That guard was
  built for exactly this case: before it, a second `loop` kernel would have been drawn by the
  tank kernel.

**`applies.objects` stops being enough.** It is a count, and `kernel-measurements.md` deferred
an ownership model with the note *"Revisit when a fixture measures one."* `rally` is that
revisit. "Two players and the ball" and "three players" are different requests. The fixture
below is what justifies the new field, which is either `applies.objects` as a list of
`TiaObject`s or a separate `ball: boolean`. Which of the two is the implementer's call, as long
as the selector cannot match a three-player request to a two-players-plus-ball kernel.

**What the emitter must add:**

- `ENABL` in the loop. It is written in horizontal blank from a value computed a line ahead,
  the same discipline as `GRP0` and `GRP1`.
- `ENABL = 0` at loop exit, beside the existing GRP clears, so the ball does not bleed into
  the next band.
- `RESBL` and `HMBL` through the existing `PosObjectX` with `x = 4`. The routine already
  indexes `RESP0,x`, and `ball-and-paddles.asm` used it unchanged.
- The `CTRLPF` merge and the `COLUPF`-from-block write described above.

**Where the ball is positioned is a cost decision.** The HUD does not draw the ball, so the
ball can be positioned in **vertical blank**, where the HMOVE comb is free. The visible
boundary then moves only P0 and P1 (n = 2). Today `layout()` repositions every object a band
draws at that band's boundary. The rule would become "an object that no earlier band draws is
placed in vertical blank". The visible saving is 2–3 lines. The risk is one measured fact: one
`HMOVE` moves every object. The transition's leading `HMCLR` should protect the ball, but that
needs a fixture before it is trusted. See open question 3.

## Budget impact

Measured numbers carry their source. Derived numbers are labelled as derived, and none of them
may be treated as settled.

**Positioning costs are the post-fix ones.** Branch `wsync-between-positioning` makes
`positionLines(n) = 3n − 1` (vertical blank) and `repositionLines(n) = 3n` (a visible band
boundary), both in `packages/runtime/src/catalog.ts`. This budget uses those. The 2n and 2n + 1
figures measured by `ball-and-paddles.asm` and `tank-arena` are the **old shape**, where calls
ran back to back. `ball-and-paddles.asm` still calls `PosObjectX` back to back, so its
measured 7 at n = 3 is **not** the current cost and must not be quoted as one.

### Visible region (192 lines)

| Row | Lines | Status |
|---|---|---|
| HUD (`bcd-score-band`) | 12 | authored; entry 0, **measured** |
| Transition, ball placed at the boundary (n = 3) | **9** = 3n | set by the fix branch; **not yet measured at n = 3** (the old shape measured 7) |
| Transition, ball placed in vertical blank (n = 2) | **6** = 3n | set by the fix branch; the old shape measured 5 on `tank-arena` |
| Field entry line | 0 or 1 | **unmeasured** for the new entry. `two-sprite-static-field` measured 1 |
| Field loop | remainder: 192 − 12 − 6 − 1 = **173** in the recommended layout | solved by the ledger |

Phase B re-measures the boundary at n = 3 in the new shape. Either `ball-and-paddles.asm`
gains the WSYNC between calls, keeping the old shape as a recorded contrast the way the wrong
extraction is kept, or a sibling fixture measures it. Until then, 9 is a value the compiler
charges, not a measurement.

The 60-colour-clock case matters here. `kernel-measurements.md` marks the visible-region
transition's 60-clock HMOVE-to-HMCLR gap as **UNTESTED** for displacement. That transition is
exactly what `rally` exercises with three objects. With the WSYNC fix the gap disappears, since
`HMCLR` begins a fresh line, but that has to be checked on `rally`'s own transition and not
inferred from `tank-arena`'s.

**ROM:** `PosObjectX` now begins with `align 16`, which costs up to 15 bytes, so its divide loop
can never cross a page. A crossing rendered objects 3 pixels right per divide step. That is
negligible against 4 KiB, but it is one more reason to compute byte counts rather than copy
them.

### Per-line cycles in the field (76 per line)

**Unmeasured, and this is the most important number in the plan.**

- `two-sprite-static-field` leaves 5 cycles free, which is measured.
- A one-line kernel with three independent heights fits only if the paddles drop the
  `lda table,y` lookup, which means solid paddles.
- A two-line kernel has 152 cycles per iteration, but halves vertical resolution unless VDEL is
  used, and VDEL is unmodelled (finding 8).

See open question 1. The `writes` deadline that matters is three hblank stores (`GRP0`, `GRP1`
and `ENABL`) after `sta WSYNC`. By derivation that is about 21 cycles, against horizontal
blank's 22.67, which is too tight to assert without the fixture.

### Vertical blank (37 lines) and overscan (30 lines)

All derived from fragment shapes. `E704`, `E705` and `E706` remain the gates, and `p1 check`
prints the real figures once the lowering exists.

| Work | Lines (derived) |
|---|---|
| HUD glyph positioning, n = 2 | 5 (`positionLines` = 3n − 1, after the fix; the old shape was 4) |
| Ball positioned in vertical blank, if adopted | +3 |
| Two vertical paddle moves, 2 fragments each | 4 |
| Ball `moves by velocity`, one fragment per axis | 2 |
| Three edge rules, each compare + debounce + actions ≤ 76 cycles | 3 |
| Digit pointers | existing cost, charged by `checkBudget` |
| **Vertical blank total** | **≈ 17 of 37** |
| Overscan: two `hits` rules + `CXCLR` | ≈ 2 of 30 |

### RAM (128 bytes, 2 reserved for the stack)

Derived from the allocator's current rules. `cli.test.ts` already holds `p1 check`'s totals to
the build's own numbers.

| Bytes | For |
|---|---|
| 6 | `paddle0_x/y`, `paddle1_x/y`, `puck_x/y` (paddle x is constant but still a byte, and folding it is an optimisation, not needed) |
| 2 | `puck_vx`, `puck_vy` (`int8`) |
| 2 | scores |
| 5 | debounce: two `hits` and three `touches` |
| 4 | digit pointers |
| 3–4 | field-loop scratch: `gfx0`, `gfx1`, the ball's precomputed `ENABL`, and the counter |
| **≈ 23** | against `tank-arena`'s 14 |

## Test and golden strategy

All of this follows `docs/testing.md`. Each new detector gets a known-positive, and every
comparison against extracted data first asserts that the extraction found something.

1. **Kernel-shape fixture first.** `tests/fixtures/kernels/paddles-and-ball.asm` gets a
   QUESTION and a PREDICTION written before the run. It is one mechanism: the per-line cost and
   the hblank write placement of two paddles plus a ball at independent heights. Its assertions
   go in `kernel-fixtures.test.ts`, and its numbers go in `kernel-measurements.md` with any
   contradiction recorded beside the prediction. If open question 1 compares two kernel shapes,
   that is two fixtures, not one.
2. **The ball-in-vertical-blank fixture,** if open question 3 adopts it. The ball is positioned
   in vertical blank, then P0 and P1 at a visible boundary, and the verdict is a whole-screen
   colour, the `collide-ball.asm` pattern. This proves the transition's HMOVE does not move the
   ball. A control ROM without the leading `HMCLR` is the known-positive.
3. **Parser and checker:** one test per form and one per new diagnostic code. `p1 fmt` must
   round-trip every new form byte for byte; `format.test.ts` already covers the example and
   should gain `rally.p1`.
4. **Lowering:** `rules.test.ts` pins the worst-case cycles of each new fragment as an
   assertion, not a comment, which is the 2026-09-07 lesson. Each new fragment should be
   mutation-tested by deleting the line that makes it correct, e.g. the sign branch or the
   debounce store. A `touches` compare must fire at the clamp's **resting** value on every
   side. A lower bound rests at C − 1, so a compare against C never fires there. Each side
   needs a test that starts the ball on the bound, moving outward. In particular, x = `xMin`
   with vx = −1 must score for p1, not p0.
5. **Catalog:** `entries.test.ts` holds the new entry to the fixture's measured numbers.
   `timing-agreement.test.ts` holds `ENABL` to the emulator's table.
6. **Behaviour from the trace** (`rally-behaviour.test.ts`, modelled on
   `tank-arena-behaviour.test.ts`). It reads positions from the TIA-write trace, not from RAM,
   and covers:
   - the ball reverses at the top edge;
   - the ball reverses on a paddle exactly once per contact;
   - a miss scores for the other side and resets x;
   - a paddle clamps at both bounds;
   - a *moves at all* test beside every *stops* test.
7. **Comparator deadlines for `GRP` and `ENABL`.** `golden.ts` enforces deadlines only for
   PF0–PF2. A `GRP0` write at pixel 150 compares equal to the same write in blank, and `ENABL`
   has no deadline at all. Object positions have been tracked since 5c, so these deadlines are
   computable. The ball moves every frame, which makes this the game where a late `ENABL` would
   tear. A sabotaged-write ROM is the known-positive (the `golden-late.asm` pattern).
8. **The golden,** recorded only after the [gate](#sequencing).
   - `tests/goldens/rally.trace` and `rally.input.json`, with `.gitignore` negations checked
     using `git add --dry-run`.
   - The input script must drive every rule: both paddles to both bounds; a top and a bottom
     bounce; a paddle hit held across several frames of contact; a miss on each side.
   - At speed 1 a crossing takes about 124 frames, and `tank-arena.trace` is about 1.4 KB per
     frame. Choose the ball's starting position so all events fit in about 250 frames (about
     350 KB), rather than recording a 600-frame rally.
9. **Stella,** for a human look and a second implementation. The paddles should land at x + 3,
   the ball at x + 2, and there should be no comb artefact inside the field. Capture with
   `scripts/stella-shot.ps1`.

## Sequencing

One branch per plan. Each phase below becomes its own implementation plan under
`docs/superpowers/plans/`.

| # | Phase | Depends on | Can start before the fix lands? |
|---|---|---|---|
| A | Parser, AST, `p1 fmt`, checker and IR for the four forms, and the new diagnostics | — | **yes** |
| B | Measurement: `paddles-and-ball.asm`, the n = 3 boundary in the new 3n shape, and the ball-in-vertical-blank fixture if adopted. Results go in `kernel-measurements.md` | open questions 1 and 3 | **yes**, with each fixture using the fixed sequence itself: a `WSYNC` between calls and an aligned `PosObjectX` |
| C | Runtime: the new catalog entry and field `applies`, its emitter and `EMITTERS` row, the borderless decomposition, ball binding, ball bounds, and the `CTRLPF`/`COLUPF` init | B | **yes** |
| D | Lowering: velocity move, negation and assignment, edge events, vertical-only move; extend `checkBudget` | A, C | **yes** |
| E | `examples/rally/`, behaviour tests, comparator deadlines for GRP and ENABL, Stella review | D | **yes**, but no golden |
| **F** | **Golden.** Rebase on `main`, rebuild, check the HUD glyph landing and the visible transition in Stella, then record `rally.trace` | **branch `wsync-between-positioning` merged on `main`**, and E | **no** |
| G | SPEC updates: `int8` realised (§4.2), §4.3 rule order, §9 table, §13 codes; session log; `next-session.md` | F | — |

**Why F waits.** A second positioning call currently displaces the first object by 22 pixels
when its authored `x mod 15` is 0, and by 23 when it is 1. `rally`'s HUD places `score p0` at
60, and 60 mod 15 = 0. A golden recorded now would hold the compiler to a glyph 22 pixels out of
place. The fix also changes `positionLines` from 2n to 3n − 1 and `repositionLines` from
2n + 1 to 3n, so every line number below vertical blank moves. The `align 16` also moves
`PosObjectX` in the ROM. A golden recorded before the fix is wrong in all three ways at once.
The gate is **that branch's PR merged**, not any fix for the displacement in general.

**What A–E must not assume:** which `repositionLines` and `positionLines` values are on
whatever `main` they branched from. Tests in C and D should compute from those two functions and
not from literals, so they hold on both sides of the merge.

## Open questions for the user

**Decided 2026-12-17. The user adopted every recommendation:**

| # | Question | Decision |
|---|---|---|
| 1 | Field kernel shape | Build fixtures for (a) and (b) in phase B and let the measured numbers decide; the prior is (b) |
| 2 | Golden provenance | (b): the phase-B fixture grows into a hand-written field kernel; the game golden is recorded from the compiler after Stella review and the behaviour tests |
| 3 | Ball positioned in vertical blank | Yes |
| 4 | `when ... touches` | Once per contact, like `hits` |
| 5 | Coordinate semantics | Do not block `rally` on it; fix after F and before the language reference |
| 6 | Name | `rally` |

The questions are kept below as asked, because the alternatives are the record of what was weighed.

Each question has a recommendation, but the decision belongs to the user.

1. **Field kernel shape.**
   - **(a)** A one-line kernel with solid paddles: no table lookup, single-line resolution, and
     the current y model. Its catch is an applicability condition tying the kernel to the
     paddle art being solid.
   - **(b)** A two-line kernel: arbitrary paddle art and plenty of cycles, at half the vertical
     resolution. The same entry would also give `tank-arena` its missiles, which need roughly
     24 cycles and are blocked on exactly this.
   - **(c)** A two-line kernel with VDEL: full resolution, but the emulator has to model VDEL
     first.

   *Recommendation:* fixtures for (a) and (b) in phase B, decided by the measured numbers. My
   prior is (b), for the reuse.
2. **Golden provenance.**
   - **(a)** A hand-written reference ROM that the compiler must match, as with `tank-arena`.
   - **(b)** The phase-B fixture grows into a hand-written *field kernel*, and the game golden
     is recorded from the compiler after a Stella review and the behaviour tests.
   - **(c)** A golden recorded from the compiler alone.

   A golden that records the compiler's own output only proves the compiler agrees with itself.
   *Recommendation:* (b). The field kernel is the new and risky part, and it gets a hand-written
   reference. The rest of the ROM reuses pieces already proven against `tank-arena`.
3. **Ball positioned in vertical blank instead of at the field boundary.** This saves 3 visible
   lines after the fix and generalises as "an object no earlier band draws is placed in vertical
   blank". It costs one fixture. *Recommendation:* yes.
4. **`when ... touches` fires once per contact, like `hits`,** at one debounce byte per rule.
   The alternative is level-triggered, firing every frame on the edge. *Recommendation:* once
   per contact, for consistency.
5. **Coordinate semantics: before or after `rally`?** The roadmap orders coordinate semantics,
   then a second game, then the language reference.
   - Edge events keep raw coordinates out of `rally`'s conditions, so `rally` does not need the
     fix.
   - A later coordinate fix would change `rally.p1`'s authored numbers but **not its trace**,
     which makes `rally.trace` a free regression check for that fix.

   *Recommendation:* do not block on it. Fix coordinates after F and before the language
   reference.
6. **Name.** `rally` is the proposal. "Pong" is a commercial title and SPEC §9 uses original
   names.

## Calls made without asking, for review

- The document lives in `docs/superpowers/specs/`, because it is a design with alternatives and
  open questions. The step-by-step plans for phases A–G go in `docs/superpowers/plans/`.
- `touches` is used for scoring as well as bouncing, replacing `leaves`. The reason is under
  [The conditional](#the-conditional-edge-events).
- `horizontally` lands together with `vertically`.
- Velocity components are limited to ±1, mirroring `E701`.
- The diagnostic codes are not numbered here. Each takes the next free code in its SPEC §13
  range when implemented. The ranges in use end at `E219`, `E302`, `E507`, `E613` and `E706`.
