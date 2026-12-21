# The second game: joystick pong — Design and plan

**Date:** 2026-12-14
**Status:** two sets of decisions are made. The user chose the four surface-syntax forms below
on 2026-12-14. The user answered the six questions at the end on 2026-12-17, adopting every
recommendation. The [calls made without asking](#calls-made-without-asking-for-review) are
**not** decided. They stand for review.
**Gate:** met on 2026-12-17, when PR 14 merged branch `wsync-between-positioning` to `main`.
That branch puts `sta WSYNC` between positioning calls and aligns `PosObjectX` to 16 bytes. The
positioning costs this plan budgets with are therefore `main`'s. No golden was to be recorded
before that merge. See [Sequencing](#sequencing).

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
becomes `paddle-duel`. The name was question 6, and the user decided it as `rally` on
2026-12-17.

## What reading the code found

The continuation prompt says `ball-and-paddles.asm` is "the kernel shape pong needs, already
measured". That holds for the band boundary only. These findings change the scope:

1. **No per-line kernel exists that can draw a ball.**
   - What `ball-and-paddles.asm` measured is the boundary cost at n = 3, which is 7 lines, in
     the old back-to-back positioning shape. On `main` it would be charged 3n = 9, though
     `rally` places the ball in vertical blank and pays n = 2 (see
     [Budget impact](#budget-impact)). Its header says both bands emit only WSYNCs. `GRP0`, `GRP1` and `ENABL` are written once in
     vertical blank, so all three objects are full height.
   - The field loop of `two-sprite-static-field` has **5 free cycles per line**, measured on
     2026-08-17. Drawing a ball at its own height needs a range test of roughly 15–25 cycles,
     which is a derived figure.
   - So `rally` needs a **new catalog entry**. Its cost must be measured by new kernel-shape
     fixtures before the entry exists, which is the rule in `kernel-measurements.md`.
2. **`bindObjects` hands out only `p0` and `p1`.** A third holder in a band gets `E501`, and
   nothing can bind the TIA ball.
3. **`decompose()` turns any band without a playfield into `glyphs`.** A borderless field
   would therefore select the BCD score kernel. A borderless `loop` decomposition is needed,
   with an entry row and a loop and no wall runs. This is a live defect as well as a gap; see
   phase C in [Sequencing](#sequencing).
4. **`movementBounds` assumes side walls.** It takes `wallPixels`, and it uses the player's
   offset of x + 3. The ball lands at x + 2. The emulator has one constant for this,
   `MISSILE_STROBE_DELAY` = 7 in `packages/emulator/src/objects.ts`, measured on 2026-09-27,
   and the ball routes through it. There is no separate ball constant. With no walls,
   `xMin = wallPixels - POSITIONING_OFFSET` is negative (`packages/runtime/src/bounds.ts`).
5. **The statement language is thinner than the AST suggests.**
   - `IfStmt` exists in `ast.ts`, but `parseStmt` never produces it.
   - `Binary` has only `+` and `-`, with no unary minus and no comparisons.
   - `Assign` parses, but the checker rejects it with `E209`.
   - `ValueType` is `byte | bool`, while SPEC §4.2 lists `int8`.
   - `lowerMove` always emits all four directions.
   - `build.ts` drops unhandled actions silently. The `flatMap`s in its `lowerRules` lower
     only `move` in `every frame` and only `add` in a `hits` rule. Every other action kind
     maps to `[]`, so today `puck.vx = -puck.vx` inside `hits` would vanish without an error.
6. **The ball's colour is `COLUPF`.** The ball shares its colour register with the playfield,
   so a scene that has a playfield and a ball in different colours cannot be drawn. `rally`
   has no playfield. The checker must still refuse that case, not render it wrong.
7. **The ball's size lives in `CTRLPF` D4–D5,** which `emitInit` already writes for the
   playfield's reflect bit. The two have to be combined into one write.
8. **The emulator refuses `VDELxx`.** `tia.ts:272` throws on an enabling write. Any kernel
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
This was question 4, and the user decided it on 2026-12-17: once per contact.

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

*Positions changed 2026-12-19, by the user, after seeing the game in Stella.* The paddles were at
x 16 and 140 and the puck was served from 80. Every x is capped at 149, so the right edge of the
court is further in than the left, and those positions left the puck 19 columns behind paddle 0
and 4 behind paddle 1: a miss on the right scored almost at once. At 8 and 133 it has 11 behind
each, as drawn in play. The serve at 75 is one column nearer one paddle than the other, because
there is an odd number of columns between them. The fragments under
[Surface syntax](#surface-syntax) above keep the numbers they were proposed with.

*Serve changed 2026-12-20, by the user.* Nobody could return the serve below on the first point.
`examples/rally/rally.p1` now starts the puck at (14, 45) with `velocity (1, -1)`, and a miss
serves it from x 134 (left edge) or x 14 (right edge), at y 45 with `vy` -1. The example below
keeps the serve it was proposed with.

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
    actor paddle0 uses paddle at (8, 90) color red controls joystick1
    actor paddle1 uses paddle at (133, 90) color blue controls joystick2
    actor puck is block 2x4 at (75, 96) color white velocity (1, 1)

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
  puck.x = 75
when puck touches field right:
  score p0 += 1
  puck.x = 75
```

## IR and compiler changes, layer by layer

| Construct | Parser / AST | Checker / game IR | Layout / runtime | Rule lowering |
|---|---|---|---|---|
| `is block WxH` | `ActorDecl.shape: { sprite } \| { block: {w, h} }` | width ∈ {1,2,4,8}, else new `E2xx`; `ActorIr.shape` | `bindObjects` binds a block actor to `ball`; a second block gives a new `E5xx` | — |
| `velocity (vx, vy)` | actor attribute | `int8` in `ValueType`; variables `<actor>_vx/_vy`; ±1 only, else new `E7xx` | RAM allocator sizes `int8` as one byte | — |
| `moves by velocity` | `MoveStmt.by: 'control' \| 'velocity'` | `MoveRule.source` | bounds per actor *shape*, including the ball's x + 2. **Floor `xMin` at 0.** `movementBounds` computes `xMin = wallPixels - POSITIONING_OFFSET`, which is −3 for a player with no walls. The left clamp's constant is `xMin + 1` (`rules.ts`, `lowerMove`): at −2, `hex()` renders `$-2`, which the assembler cannot read. Floored at 0, the constant is 1, and `cpx #1 / bcc` rests the actor on exactly 0. A test holds a borderless band's `xMin` to 0 | **branch on the sign of `vx`**: if it is negative, use the existing `dec` direction fragment with its lower clamp, otherwise the `inc` fragment with its upper clamp. This is `direction()` keyed on the sign bit instead of `SWCHA`, so its cost is already pinned and the clamp asymmetry stays in `rules.ts`. **Not** `clc / adc` followed by an unsigned clamp. Without side walls `xMin` can be 0, so x = 0 with vx = −1 wraps to 255, the upper clamp pins the ball to the right edge, and `touches field right` scores for the wrong player. That ROM would compile, run and keep a 262-line frame. ±1 components are what make the branch form sufficient. |
| `moves vertically` | `MoveStmt.axes: 'both' \| 'vertical' \| 'horizontal'` | `MoveRule.axes` | — | emit only the chosen directions |
| `-expr`, `a = b` | unary minus in `parsePrimary`; `Assign` already parses | `Assign` lowered to `AssignRule`; negation only on `int8`, else new `E2xx`; literal range-checked against the target's type | — | `lda / eor #$FF / clc / adc #1 / sta`. `build.ts`'s per-action lowering becomes exhaustive at the same time: a `switch` on the action kind with a `never` default, in `every frame` and in `hits`, so an action kind nobody lowers stops compiling rather than vanishing (finding 5) |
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

- `kinds: ['loop']` and `objects: 3`. This matches `two-sprite-static-field` in
  `packages/runtime/src/entries.ts`: the entry row is not a kind the entry applies to.
  `decompose()` adds it from `cost.entryLines` under the loop's template.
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
  indexes `HMP0,x` and `RESP0,x`, and `ball-and-paddles.asm`'s older copy of it reached the
  ball the same way.
- The `CTRLPF` merge and the `COLUPF`-from-block write described above.

**Where the ball is positioned is a cost decision.** The HUD does not draw the ball, so the
ball can be positioned in **vertical blank**, where the HMOVE comb is free. The visible
boundary then moves only P0 and P1 (n = 2). Today `layout()` repositions every object a band
draws at that band's boundary. The rule becomes "an object that no earlier band draws is
placed in vertical blank". The visible saving is 3 lines (3n at n = 3 against n = 2). The risk
is one measured fact: one `HMOVE` moves every object. The transition's leading `HMCLR` should
protect the ball. The user adopted this placement on 2026-12-17 (question 3). The protection is
still unmeasured, so phase B's ball-in-vertical-blank fixture verifies it before phase C relies
on it.

## Budget impact

Measured numbers carry their source. Derived numbers are labelled as derived, and none of them
may be treated as settled.

**Positioning costs are `main`'s.** PR 14 merged them on 2026-12-17:
`positionLines(n) = 3n − 1` (vertical blank) and `repositionLines(n) = 3n` (a visible band
boundary), both in `packages/runtime/src/catalog.ts`. This budget uses those. The 2n and 2n + 1
figures measured by `ball-and-paddles.asm` and `tank-arena` are the **old shape**, where calls
ran back to back. `ball-and-paddles.asm` still calls `PosObjectX` back to back, so its
measured 7 at n = 3 is **not** the current cost and must not be quoted as one.

### Visible region (192 lines)

| Row | Lines | Status |
|---|---|---|
| HUD (`bcd-score-band`) | 12 | authored; entry 0, **measured** |
| Transition, ball placed in vertical blank (n = 2), **the decided layout** | **6** = 3n | `main`'s `repositionLines(2)`. `tank-arena`'s HUD-to-field boundary is the same n = 2 transition: it went from 5 to 6 lines with the fix, held by its reference kernel and golden |
| Transition, ball placed at the boundary (n = 3), **not used** | 9 = 3n | the alternative decision 3 turned down. Never measured at n = 3 in the new shape (the old shape measured 7) |
| Field entry line | **1** | **measured** 2026-12-17 for both shape fixtures and pinned by `examples/rally/reference/field.asm`: the entry row primes zeros and draws nothing |
| Field loop | remainder: 192 − 12 − 6 − 1 = **173** with a one-line entry, or 174 with none | solved by the ledger |

Phase B does not re-measure the n = 3 boundary, because with ball placement in vertical blank
nothing charges it. If a later game puts three objects at one visible boundary, a new fixture
measures it, copying `positioningRoutine()` verbatim (see phase B). `ball-and-paddles.asm`
should not simply gain a WSYNC between its calls. Its routine lacks the compiler's leading
`sta HMCLR` and its `align 16`, so it would still not be the compiler's sequence.
`ball-and-paddles.asm` stays as the record of the old shape.

**Vertical blank has the same gap.** Decision 3 makes `rally` the first scene charged
`positionLines(3)` = 8: the two HUD glyphs plus the ball. `positionLines` has been measured so
far only at n = 1 and n = 2. `costs.test.ts`'s assertion at n = 5 holds the formula's value,
which is not a measurement. Two things check n = 3 first:
- the frame length of phase B's ball-in-vertical-blank fixture (test step 2), which positions
  three objects in vertical blank;
- `rally`'s 262-line test (phase C).

**An odd field, and y at two-line granularity.** 173 is odd, and shape (b) draws two lines per
iteration, so a two-line loop cannot fill 173 lines exactly. Phase B measures the entry line,
which settles the parity: 0 gives 174 and 1 gives 173. **Phase B decides the geometry, and B2's
reference embodies it.** Phase C follows the reference rather than deciding afresh, because B2
is written to the band geometry the compiler will emit. B decides where an odd line goes: an
entry or exit row group, or a half-iteration whose cost the loop states. `decompose()` emits
no exit row group today, and `pick()` refuses with `E505` an entry that charges exit lines
(`packages/compiler/src/layout.ts`). If B chooses an exit line, C adds that row group, and the
ledger must never charge a line it cannot see. B also fixes one unit for the whole band:
- y counts either scanlines or two-line rows;
- `counterOrigin` and `movementBounds`'s `yMin`/`yMax` use that unit;
- so do the clamp constants `lowerMove` derives and the `touches field top`/`bottom` constants.

If y stays in scanlines, a ±1 step must still move the ball visibly. If y counts rows, the
authored y is halved, and the report must say so. Shape (a) is a one-line kernel and has
neither problem. That difference is part of what phase B's two fixtures are compared on.
Phase B records the decision in `kernel-measurements.md` with the measurements it rests on.

**The 60-colour-clock gap is measured.** This plan first called the visible transition's
60-clock HMOVE-to-HMCLR gap UNTESTED, quoting `kernel-measurements.md`. That gap was measured
on 2026-12-14 at all fifteen residues. Back to back, the first object lands 22 pixels left at
`x mod 15 == 0` and nowhere else. The remedy, one `sta WSYNC` between the calls, was measured
at all fifteen residues at both the 57- and 60-clock gaps, and every landing was undisturbed.
Under decision 3, `rally`'s visible transition positions two objects, P0 and P1, from RAM. That
is the sequence `tank-arena`'s transition runs. `packages/emulator/test/positioning-gap.test.ts`
asserts on the trace that no `HMCLR` shares a scanline with the preceding `HMOVE`, for
`tank-arena`'s two ROMs. Phase E adds `rally`'s ROM to it, so the property is checked on
`rally`'s own trace, not inferred.

**ROM:** `PosObjectX` now begins with `align 16`, which costs up to 15 bytes, so its divide loop
can never cross a page. A crossing rendered objects 3 pixels right per divide step. That is
negligible against 4 KiB, but it is one more reason to compute byte counts rather than copy
them.

### Per-line cycles in the field (76 per line)

**Measured 2026-12-17 (PR 16): 74 of 76 on every line in shape (a), the decided shape.** The
bullets below are the derivation that preceded the measurement, and the second was wrong.

- `two-sprite-static-field` leaves 5 cycles free, which is measured.
- ~~A one-line kernel with three independent heights fits only if the paddles drop the
  `lda table,y` lookup, which means solid paddles.~~ It does not. A zero-padded, page-aligned
  256-byte table makes the lookup the range test: 16 cycles for any art, and y top-referenced
  as in tank-arena at no extra cost. See `docs/kernel-measurements.md`, "Rally's field kernel,
  measured".
- A two-line kernel has 152 cycles per iteration, but halves vertical resolution unless VDEL is
  used, and VDEL is unmodelled (finding 8).

Decision 1 (2026-12-17) settles this by measurement. Phase B builds fixtures for (a) and (b),
the measured numbers pick one, and the prior is (b). The `writes` deadline that matters is
three hblank stores after `sta WSYNC`: `GRP0`, `GRP1` and `ENABL`. Each comes from a value
precomputed a line ahead, as `lda zp` (3 cycles) and then `sta` (3). By derivation that is
3 × 6 = **18 cycles**, against horizontal blank's 22.67 (68 colour clocks). Under five cycles of
slack is too tight to assert without the fixture.

### Vertical blank (37 lines) and overscan (30 lines)

All derived from fragment shapes. The gates are **lines**, not cycles.
- `E705`, in `checkBudget`, holds three counts together to at most 36 of vertical blank's 37:
  positioning lines (P), rule lines (L) and the lines the glyph-pointer block is broken into
  (K). Separately, in `build.ts`, it holds overscan's rule lines below 30.
- `E706` holds every rule fragment, its own `sta WSYNC` included, to 76 cycles.
- `lineGlyphPointers` puts a `sta WSYNC` into the glyph-pointer block wherever the next
  score's code would carry a line past 76 cycles. It then re-reads every line the block
  touches and holds each to 76 cycles.

`E704`, the vertical-blank cycle gate, was retired on 2026-12-14 (SPEC §13), because no scene
can reach it. `checkBudget` still reports vertical blank's `spent`, `available` and `free`
cycles, and no cycle gate remains. `checkBudget`'s doc comment gives the proof: E705 leaves
`available` at least 76 × (L + K + 1). Each rule fragment holds at most 76 cycles, and the glyph
block's K + 1 lines hold at most 76 each. So `spent` cannot exceed `available` for any number
of scores. That proof rests on one premise: all vertical-blank code either ends on its own
`sta WSYNC` or is lined the way the glyph block is. Every new fragment in this plan therefore
ends on its own `sta WSYNC`: the sign-branch move, the negation and assignment, and the edge
compare with its debounce. `E706` and `E705`'s line count then cover it. `p1 check` prints the
real figures once the lowering exists.

| Work | Lines (derived) |
|---|---|
| HUD glyph positioning, n = 2 | 5 (`positionLines` = 3n − 1; the old shape was 4) |
| Ball positioned in vertical blank (decision 3) | +3 (`positionLines(3)` = 8 against 5) |
| Two vertical paddle moves, 2 fragments each | 4 |
| Ball `moves by velocity`, one fragment per axis | 2 |
| Three edge rules, each compare + debounce + actions ≤ 76 cycles | 3 |
| Digit pointers, two scores | 0 extra lines (K = 0). Their 48 cycles share a line with the code either side, which `lineGlyphPointers` re-reads and holds to 76. Their cycles are not gated, but their lines are, and E705 counts K |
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

1. **Two kernel-shape fixtures first,** one per shape decision 1 compares:
   - `tests/fixtures/kernels/paddles-and-ball-1line.asm` for shape (a), a one-line kernel. As
     built, its paddles are read from a page-aligned 256-byte table, so any art is allowed;
   - `tests/fixtures/kernels/paddles-and-ball-2line.asm` for shape (b), a two-line kernel.

   Each gets its own QUESTION and PREDICTION, written before the run. Each measures one
   mechanism: the per-line cost and the hblank write placement of two paddles plus a ball at
   independent heights. Their assertions go in `kernel-fixtures.test.ts`. Their numbers go in
   `kernel-measurements.md`, with any contradiction recorded beside the prediction, and with the
   comparison that picks the shape.

   Both copy `positioningRoutine()` from `packages/runtime/src/emit.ts` **verbatim**, including
   the leading `align 16` and `sta HMCLR`. A copy that is close but not exact measures a
   different sequence: `ball-and-paddles.asm`'s routine lacks both.
2. **The ball-in-vertical-blank fixture** (decision 3). The ball is positioned in vertical
   blank, then P0 and P1 at a visible boundary. The verdict is a whole-screen colour, the
   `collide-ball.asm` pattern. This proves the transition's HMOVE does not move the ball. The
   fixture uses `positioningRoutine()` verbatim too. Its known-positive is a control ROM with the
   routine's leading `HMCLR` removed. That control is the **one** deliberate, labelled deviation
   from the verbatim routine in phase B.
3. **The hand-written field kernel** (decision 2, provenance (b)), phase B2. The measurements
   pick a shape, and that shape's fixture grows into `examples/rally/reference/field.asm`, on
   the precedent of `examples/tank-arena/reference/`. It uses the band geometry phase B
   decided (the odd line and the y unit; see
   [Budget impact](#visible-region-192-lines)) and the same positioning routine the compiler
   emits. It is written and checked before phase C's emitter, the order Part 1 of the
   2026-12-14 log used: reference kernel first, golden second, compiler third.

   **What it draws, and what is compared.** It is a complete ROM with a 262-line frame, because
   it has to run. Its HUD and transition are there so that the field band falls on the same
   scanlines as `rally`'s. They are scaffolding and are not compared, because decision 2 gives
   the hand-written reference to the field kernel only: the rest of the ROM reuses pieces
   already proven against `tank-arena`. The comparison covers the **field band only**, from its
   entry row to its loop exit, plus the frame's length. The paddles and ball sit at RAM-held
   positions, fixed per case, that cover the ball at each paddle's height and the ball clear
   of both. The compiler's field band must match the reference write for write on the trace.

   That comparison is this plan's reading of decision 2. The user's words name the reference
   kernel, and the compiler is held to it here, before the golden. It is the field-kernel
   comparison that step 9 and phase F wait on.

   The comparison must be able to fail. Its known-positive is a reference with one `ENABL`
   write moved a line, and the comparison must catch it.
4. **Parser and checker:** one test per form and one per new diagnostic code. `p1 fmt` must
   round-trip every new form byte for byte; `format.test.ts` already covers the example and
   should gain `rally.p1`.
5. **Lowering:** `rules.test.ts` pins the worst-case cycles of each new fragment as an
   assertion, not a comment, which is the 2026-09-07 lesson. Each new fragment should be
   mutation-tested by deleting the line that makes it correct, e.g. the sign branch or the
   debounce store. A `touches` compare must fire at the clamp's **resting** value on every
   side. A lower bound rests at C − 1, so a compare against C never fires there. Each side
   needs a test that starts the ball on the bound, moving outward. In particular, x = `xMin`
   with vx = −1 must score for p1, not p0. A `hits` rule whose only action is
   `puck.vx = -puck.vx` must emit that negation. Today `build.ts` would drop it without an error,
   so this is the test the silent drop would fail.
6. **Catalog:** `entries.test.ts` holds the new entry to the fixture's measured numbers.
   `timing-agreement.test.ts` holds `ENABL` to the emulator's table.
7. **Behaviour from the trace** (`rally-behaviour.test.ts`, modelled on
   `tank-arena-behaviour.test.ts`). It reads positions from the TIA-write trace, not from RAM,
   and covers:
   - the ball reverses at the top edge;
   - the ball reverses on a paddle exactly once per contact;
   - a miss scores for the other side and resets x;
   - a paddle clamps at both bounds;
   - a *moves at all* test beside every *stops* test.
8. **Comparator deadlines for `GRP` and `ENABL`.** *(Done in #24. The text below describes the
   comparator before it; `includePlayers` no longer exists.)* By default `golden.ts` enforces deadlines
   only for PF0–PF2 (`FIRST_READ_PIXEL` in `trace.ts`). Its opt-in `includePlayers` option adds
   GRP0 and GRP1 against a conservative pixel-0 bound
   (`CONSERVATIVE_PLAYER_READ_PIXEL`). That bound is not position-aware, and `ENABL` has no
   deadline in either mode. Object positions have been tracked since 5c, so a position-aware
   deadline for `GRP0`/`GRP1` and a new one for `ENABL` are computable. The ball moves every
   frame, which makes this the game where a late `ENABL` would tear. A sabotaged-write ROM is
   the known-positive (the `golden-late.asm` pattern).
9. **The golden,** recorded only after the compiler's field band matches the hand-written
   field kernel (step 3). Provenance (b) puts the reference there: the golden records the
   compiler's whole ROM after the Stella review and the behaviour tests, and the field kernel,
   the new and risky part, is held to the hand-written one first.
   - `tests/goldens/rally.trace` and `rally.input.json`, with `.gitignore` negations checked
     using `git add --dry-run`.
   - The input script must drive every rule: both paddles to both bounds; a top and a bottom
     bounce; a paddle hit held across several frames of contact; a miss on each side.
   - At speed 1 a crossing takes about 124 frames, and `tank-arena.trace` is about 1.4 KB per
     frame. Choose the ball's starting position so all events fit in about 250 frames (about
     350 KB), rather than recording a 600-frame rally.

   **Recorded 2026-12-19: 340 frames, 408 KB.** The frame numbers below are pinned by
   `rally-golden-coverage.test.ts`, which reads them from the drawn frames.

   | Frame | Event |
   |---|---|
   | 72 | the serve misses on the right; p0 scores; the puck is served again |
   | 73-87 | paddle 0 held at the bottom bound, the joystick still pushing |
   | 75 | bounce off the top |
   | 83-87 | paddle 1 held at the top bound |
   | 133 | paddle 1 returns the puck, a contact of one frame |
   | 243 | bounce off the bottom |
   | 244-255 | paddle 0 held at the top bound, paddle 1 at the bottom |
   | 269 | miss on the left; p1 scores |
   | 333-335 | paddle 0 returns the puck once, over three frames of contact |

   **250 frames is not possible with this serve.** The bottom bounce alone is at 243, and a miss on
   each side with a return between them takes 270. Reaching every bound with a held contact as well
   takes 336. That is from an exhaustive search over the joystick choices on a model of the rules,
   which gave the emulator's frame numbers. Paddle 1 cannot take the held contact sooner: the puck
   is falling when it arrives, so the paddle has to be below it, and no route through a bound gets
   it there in time (348). So paddle 0 takes it, and its rule is covered at no extra cost. The last
   four frames show the puck leaving. The serve was the user's decision and was not moved for this.

   **Recorded again 2026-12-20: 521 frames, 627 KB.** Reviewed in Stella the same day by the coordinator, in two captures; the 521 frames were not stepped one by one. The user changed
   the serve that day (candidate "c7b": from (14, 45) heading right and down, and after a miss from
   x 134 or x 14 at y 45, heading down). Every serve now crosses the whole court, so a miss on each
   side with a return between them takes longer, and the script was planned again so that every
   claim above still happens. The table above is the 2026-12-19 recording's. These are the frames
   `rally-golden-coverage.test.ts` pins now:

   | Frame | Event |
   |---|---|
   | 38 | bounce off the bottom |
   | 73-123 | paddle 0 held at the bottom bound, the joystick still pushing |
   | 83-123 | paddle 1 held at the top bound |
   | 133 | the serve passes under paddle 1; p0 scores; the puck is served again from x 14 |
   | 255 | paddle 1 returns the puck, a contact of one frame |
   | 280-399 | paddle 0 held at the top bound |
   | 340-399 | paddle 1 held at the bottom bound |
   | 341 | bounce off the top |
   | 391 | miss on the left; p1 scores; served again from x 134 |
   | 514-516 | paddle 0 returns the puck once, over three frames of contact |

   The fault table below was measured on the 2026-12-19 recording and has not been measured again,
   except for the three faults `rally-golden.test.ts` edits into the emitted assembly. The `touches`
   debounce never cleared is now first red at 174, the second bottom bounce. The `hits` debounce
   never set is first red at 516. The edges tested before the moves are first red at 133, as a
   `clock` mismatch rather than a `record`: the puck is served one step late, at x 15 instead of 14,
   which is one more pass of the divide loop, so the ball's coarse strobe moves.

   **What turns it red, and what does not.** One fault at a time, put into `rules.ts`, `build.ts`
   or `emit.ts`:

   | Fault | First red frame |
   |---|---|
   | upper y bound one lower | 75 |
   | lower y bound one higher | 72 |
   | lower x bound one higher | 268 |
   | velocity sign reversed | 0 |
   | negation that does not invert | 76 |
   | `vertically` ignored | 0 |
   | the `touches` debounce never cleared | 244 |
   | the `hits` debounce never set | 335 |
   | edges tested before the moves | 72 |
   | a paddle's colour, a digit's colour | 0 |
   | the puck's width, one pixel for two | 134, only because it misses a contact: `CTRLPF` itself is written at reset, like the colour below |
   | `ENABL` written after the paddles are computed | 0 |
   | three cycles more in the field loop (77 of 76) | 0, as 434 lines |
   | the `hits` debounce never cleared | **green**: each paddle is hit once. `rally-behaviour`'s long rally catches it |
   | the `hits` debounce never set for paddle 1 only | **green**: its contact lasts one frame. Until the strobe fix it was red at 133, only through what `CXCLR` was left holding. `rally-behaviour` and the playtester's soak catch it |
   | the `touches` debounce never set | **green**: the puck is on an edge for one frame, then bounces or is served. `rally-rules` catches it |
   | the puck's colour | **green**: `COLUPF` is written once at reset, before recording starts. `rally-field-emitted` catches it |
   | one cycle more in the field loop (75) | **green**: nothing leaves horizontal blank. `rally-field-emitted` pins the 74 |
   | the score's wrap at ten | **green**: no score passes 1. `rules-behaviour` catches it |
   | negation without its `+1` | **green**: 1 becomes -2, which moves the same way at the same speed. `rally-rules` catches it |

   Until the strobe fix, later the same day, the golden also compared whatever A held when a strobe
   such as `HMCLR` or `CXCLR` was written, which the hardware ignores. Correct changes turned it
   red, and some faults showed early for that reason alone: the `hits` debounce at 133 and the
   width at 133. The frames above are from after the fix (SPEC §11.1).
10. **Stella,** for a human look and a second implementation. The paddles should land at
    x + 3, the ball at x + 2, and there should be no comb artefact inside the field. Capture
    with `scripts/stella-shot.ps1`.

## Sequencing

One branch per plan. Each phase below becomes its own implementation plan under
`docs/superpowers/plans/`.

| # | Phase | Depends on | Constraint |
|---|---|---|---|
| A | Parser, AST, `p1 fmt`, checker and IR for the four forms, and the new diagnostics | — | — |
| B | Measurement: the two kernel-shape fixtures, (a) `paddles-and-ball-1line.asm` and (b) `paddles-and-ball-2line.asm`, and the ball-in-vertical-blank fixture. Results go in `kernel-measurements.md`, with the shape they pick and the field geometry: where an odd line goes, and y's unit | — (decisions 1 and 3) | every fixture copies `positioningRoutine()` verbatim, `align 16` and leading `sta HMCLR` included; the one exception is test step 2's labelled control |
| B2 | Reference: the chosen fixture grows into the hand-written field kernel, `examples/rally/reference/field.asm` (test step 3), in B's geometry | B | written before C's emitter, so the emitter is built to match it |
| C | Runtime: the new catalog entry and field `applies`, its emitter and `EMITTERS` row, the borderless decomposition, ball binding, ball bounds with `xMin` floored at 0, and the `CTRLPF`/`COLUPF` init | B, B2 | follows B2's reference: its geometry, including `counterOrigin` and the odd line, is not re-decided here. The emitter's field band is compared against the reference (test step 3). The borderless decomposition fixes the band below |
| D | Lowering: velocity move, negation and assignment, edge events, vertical-only move. `build.ts`'s per-action lowering made exhaustive | A, C | every new vertical-blank fragment ends on its own `sta WSYNC`, so `E705` and `E706` cover it. There is no cycle gate to extend: `E704` is retired |
| E | `examples/rally/`, behaviour tests, comparator deadlines for GRP and ENABL, `rally` added to `positioning-gap.test.ts`, Stella review | D | no golden yet |
| **F** | **Golden. Done 2026-12-19** (step 9 says what was recorded). Rebuild on current `main`, confirm the compiler's field band matches B2's hand-written field kernel, check the HUD glyph landing and the visible transition in Stella, then record `rally.trace` | E, and the field-kernel comparison passing | the positioning gate is met (PR 14, 2026-12-17) |
| G | SPEC updates: `int8` realised (§4.2), §4.3 rule order, §9 table, §13 codes; session log; `next-session.md` | F | — |

**Phase C must fix a borderless band, not just add one.** `decompose()` in
`packages/compiler/src/layout.ts` classifies any band without a playfield as a glyph band, and
that includes a band that draws actors. Review ran `main`'s compiler on two such scenes:
- **`rally`'s own shape** has no playfield and a field band with **no** height. It is refused
  cleanly with `E503` (the frame is 174 lines short) in both the static and the ruled build.
  The glyph row's `lines: band.height ?? 0` is a number, 0, so the ledger refuses before
  anything is emitted.
- **The 518-line frame needs an authored height**, as in `band field height 174:` with no
  playfield. The static build then silently produces a **518-line frame**. The ruled build
  throws a plain `Error` from `boundsFor` ("… has no loop row …") rather than a diagnostic.

The mechanism is the glyph emitter's row loop. `emitGlyphs` in `packages/runtime/src/emit.ts`
takes its height from the glyph **objects**: `objects[0]?.height ?? 0`, not the band's. A band
that draws actors and no scores therefore emits `ldy #0` … `iny` / `cpy #0` / `bne`, which
wraps and runs 256 rows.

Phase C's borderless `loop` decomposition must route a band that draws actors to the field
kernel. A test must build a borderless actor scene, assert that the frame is **262 lines**, and
be watched red first. On today's `main` it goes red on `E503` for `rally`'s shape, or on
`E501` if the band holds a third actor.

**Historical note, 2026-12-14 to 2026-12-17: why F waited.** When this plan was written, a
second positioning call displaced the first object by 22 pixels when its authored `x mod 15`
was 0, and by 23 when it was 1. `rally`'s HUD places `score p0` at 60, and 60 mod 15 = 0, so a
golden recorded then would have held the compiler to a glyph 22 pixels out of place. The fix
also changed `positionLines` from 2n to 3n − 1 and `repositionLines` from 2n + 1 to 3n, which
moved every line number below vertical blank. Its `align 16` also moved `PosObjectX` in the
ROM. A golden recorded before the fix would have been wrong in all three ways at once. The gate
was therefore that branch's PR merged, not any fix for the displacement in general. In the
meantime, phases A–E were not to assume which positioning values their `main` carried, and
were to compute from the two functions rather than from literals. PR 14 merged on 2026-12-17,
and both points are now history. Computing from `positionLines` and `repositionLines` rather
than from literals remains good practice.

## Questions put to the user, and the decisions

**Decided 2026-12-17. The user adopted every recommendation:**

| # | Question | Decision |
|---|---|---|
| 1 | Field kernel shape | Build fixtures for (a) and (b) in phase B and let the measured numbers decide; the prior was (b). **Decided: (a), by the pre-registered criteria, measured 2026-12-17 (PR 16); (b) is the measured fallback.** The reference is `examples/rally/reference/field.asm` (phase B2) |
| 2 | Golden provenance | (b): the phase-B fixture grows into a hand-written field kernel; the game golden is recorded from the compiler after the Stella review and the behaviour tests. How the plan carries this out is phase B2 and test step 3 |
| 3 | Ball positioned in vertical blank | Yes |
| 4 | `when ... touches` | Once per contact, like `hits` |
| 5 | Coordinate semantics | Do not block `rally` on it; fix after F and before the language reference |
| 6 | Name | `rally` |

The questions are kept below as they were asked on 2026-12-14, recommendations included,
because the alternatives are the record of what was weighed. The table above is what was
decided.

1. **Field kernel shape.**
   - **(a)** A one-line kernel with solid paddles: no table lookup, single-line resolution, and
     the current y model. Its catch is an applicability condition tying the kernel to the
     paddle art being solid. *(As measured, (a) has no such catch. A page-aligned 256-byte
     table draws any art at the same 16 cycles, and y is top-referenced. Its price is 256 bytes
     of ROM per paddle image.)*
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
  the questions they raised. The step-by-step plans for phases A–G go in `docs/superpowers/plans/`.
- `touches` is used for scoring as well as bouncing, replacing `leaves`. The reason is under
  [The conditional](#the-conditional-edge-events).
- `horizontally` lands together with `vertically`.
- Velocity components are limited to ±1, mirroring `E701`.
- The diagnostic codes are not numbered here. Each takes the next free code in its SPEC §13
  range when implemented. The highest codes in use are `E004`, `E135`, `E219`, `E302`, `E507`,
  `E613` and `E706`. The new forms will need parser (`E1xx`) codes as well as checker codes.
  `E2xx` also holds `E230`, which SPEC §13 defines for band feasibility, so the next free
  checker codes are `E220`–`E229`. `E704` is retired and is not to be reused.
