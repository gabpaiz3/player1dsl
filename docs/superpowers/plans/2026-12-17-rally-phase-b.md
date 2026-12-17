# Rally phase B: measure the field kernel before the entry exists

> Phase B of [the joystick-pong design](../specs/2026-12-14-joystick-pong-design.md), row B of its
> Sequencing table. Measurement only: fixtures, their assertions, and the numbers in
> `docs/kernel-measurements.md`. No catalog entry, no emitter, no compiler change. Those are
> phase C, and they are built on what this plan measures.

**Status: measured, 2026-12-17.** Every prediction below matched, in our emulator and, where a
colour verdict exists, in Stella 7.0c. Results and the (a)/(b) recommendation are in
[`docs/kernel-measurements.md`](../../kernel-measurements.md#rallys-field-kernel-measured).

**Decisions already made by the user (2026-12-17):**

- Open question 1: build fixtures for both kernel shapes, (a) the one-line kernel and (b) the
  two-line kernel. The numbers decide between them, against the criteria written below before
  any fixture ran.
- Open question 3: yes, the ball is positioned in vertical blank. This plan builds the fixture
  that has to hold before that is trusted.
- Open question 2: the fixture for the chosen shape grows into the hand-written field kernel
  that the game golden is checked against. So the two shape fixtures are written as clean,
  commented kernels in rally's real frame layout, not as probes.

## Constraints every fixture respects

- **The fixed positioning sequence.** `PosObjectX` is copied from `positioningRoutine()` in
  `packages/runtime/src/emit.ts`, including its leading `align 16`. Consecutive calls are
  separated by one `sta WSYNC`. Back to back, the second call's `HMCLR` shares the first call's
  `HMOVE` line and Stella displaces the first object 22 or 23 pixels.
- **Current costs.** `positionLines(n) = 3n - 1` in vertical blank, `repositionLines(n) = 3n` at
  a visible boundary. `ball-and-paddles.asm` records the OLD back-to-back shape (7 at n = 3) and
  is left exactly as it is, as that record.
- **No unknown opcodes, no VDEL.** Our emulator throws on both, so neither shape may rely on
  `DCP`-style illegal opcodes or vertical delay.
- **One mechanism per fixture**, a prediction in each header committed before the run, and
  conclusions labelled `observed`, `inferred` or `unknown`.

## Fixtures

| Fixture | Question | Prediction |
|---|---|---|
| `tests/fixtures/kernels/ball-and-paddles-separated.asm` | What does the n = 3 boundary cost in the new shape? | `bandGap` **9** = 3n. Vertical blank spends `positionLines(3)` = 8, so its loop is 37 - 8 = 29 |
| `tests/fixtures/tia/ball-in-vblank.asm` | Does a visible boundary that repositions P0 and P1 move a ball positioned in vertical blank? | No. Flip at authored x = 2, the same as `collide-ball.asm`: red at 0 and 1, black at 2 |
| `tests/fixtures/tia/ball-in-vblank-unprotected.asm` | The known-positive: the same ROM with the boundary's `sta HMCLR` removed | Black at x = 0 (the ball's nibble is left 6, applied twice more: landing 2 - 12 wraps to 150) and at x = 1 (left 5, landing 3 - 10 wraps to 153) |
| `tests/fixtures/kernels/paddles-and-ball-1line.asm` | Shape (a): does a one-line kernel fit two paddles and a ball at independent heights, with every hblank write in blank? | Fits, 74 of 76 cycles on every line, branch-free so the same on every line. GRP0, GRP1, ENABL at pixel -1 |
| `tests/fixtures/kernels/paddles-and-ball-2line.asm` | Shape (b): the same in a two-line kernel, with paddle art from a table and a full-resolution ball | Fits. Worst line A 65 (11 free), worst line B 54 (22 free) |

Both shape fixtures use rally's frame: vertical blank positions two HUD stand-ins then the ball
(n = 3, from immediates), a 12-line top band stands in for the HUD, the visible boundary
repositions both paddles from zero page (n = 2, so `bandGap` **6**), and the field runs to the
bottom of the visible region. Entry line predicted **1** (the per-line-data loop shape), exit
**0** (the field is the last band). Field loop: 192 - 12 - 6 - 1 = **173** lines. That is odd,
so (b) cannot spend it in pairs: its loop runs **172** and one blank line follows the exit. A
two-line entry makes the ledger solve the field height modulo 2, which phase C inherits.

Each shape fixture also reports a whole-screen colour in overscan: `CXP0FB` D6, ball against
paddle 0, red on contact. `BALL_Y` is patched across the paddle's top and bottom edges, which pins
each shape's vertical model in our emulator and in Stella:

| shape | paddle 0 at `P0_Y` = 100 | ball touches it for `BALL_Y` in |
|---|---|---|
| (a) | rows on display counters 99..114 | **97..115** (black at 96 and 116) |
| (b) | rows quantised to pairs: display counters 97..112 | **95..113** (black at 94 and 114) |

### The (a) kernel is not the "solid paddle" kernel the design derived

The design said a one-line kernel fits only if the paddles drop `lda table,y`, which tied the
kernel to solid paddle art. That assumed the lookup needs the branching range test tank-arena
uses. A **zero-padded, page-aligned 256-byte table** replaces the range test outright:
`txa / sec / sbc p0Y / tay / lda PaddleGfx,y / sta gfx0` is 16 cycles, constant, for any art. The
carry trick a solid paddle allows (`cmp #H / lda #0 / adc #$FF`) is also 16, but it can only
produce `$FF`, an 8-pixel-wide paddle, and rally's paddle is `...XX...`. Masking it to `$18`
costs 2 more cycles per paddle, 78 in all, which does not fit. So (a) is measured with the
table, and its price is ROM rather than art: 256 bytes per distinct paddle image. The ball keeps
the carry trick, since `ENABL` only reads D1.

## Decision criteria for open question 1, written before any fixture ran

A shape is **feasible** only if both hold, as measured in our emulator's trace:

1. its worst-case scanline finishes its `sta WSYNC` inside 76 cycles, read as the colour clock
   of each line's WSYNC write, maximised over every field line, with paddle 0, paddle 1 and the
   ball all drawn on some common lines so the expensive path is exercised; and
2. every `GRP0`, `GRP1` and `ENABL` write in the field lands at pixel -1.

Between two feasible shapes:

- **(b)'s reuse claim holds** only if, with the ball's work removed, some single line of the
  pair has at least about 24 free cycles for a missile, and its other line has a free hblank
  slot for `ENAM0`/`ENAM1`. Each line of the pair is scored separately: 152 cycles in a pair is
  not the constraint, a single line is.
- **(a) wins on its own terms** if its headroom is at least 0 and its vertical model is the one
  the compiler already has, because then (b)'s costs (half-resolution paddles, a second y model)
  buy only the reuse.
- **ROM**: (a) costs 256 bytes per distinct paddle image, (b) costs H bytes. Recorded, not
  weighed heavily, against 4 KiB.
- **What the reuse costs tank-arena.** Moving tank-arena onto a two-line kernel halves its tanks'
  vertical resolution and changes its golden. That is stated beside (b)'s headroom number.

## Steps

1. Branch `rally-phase-b` from `origin/main`. This plan, committed first.
2. `ball-and-paddles-separated.asm`, registered and asserted (`bandGap` 9, 262 lines, no HMCLR
   on an HMOVE line).
3. `ball-in-vblank.asm` and its control, with the `BL_X` sweep asserted in our emulator.
   `ENABL` and the playfield block are lit only below the boundary, so the latch cannot be set
   before the boundary has had its chance to move the ball.
4. `paddles-and-ball-1line.asm`: cycles per line, hblank placement, entry and boundary cost, and
   the `BALL_Y` sweep.
5. `paddles-and-ball-2line.asm`: the same.
6. Stella 7.0c through `scripts/stella-shot.ps1`. Every capture batch includes a known-positive.
   A window that is not about 1220x949 is a failed capture, not a reading. Verdicts are
   whole-screen colours, never a sprite column read off a screenshot.
7. `docs/kernel-measurements.md`, in the house style: prediction beside measurement, and
   contradictions recorded rather than smoothed over. `docs/testing.md`'s inventory, regenerated.
8. `npm run check`, push, PR. Not merged by this plan.

Every fixture's divide loop stays page-safe (`positioning-gap.test.ts`), and every shape
fixture's field loop and paddle table are asserted not to cross a page, since a page crossing
changes the very cycle count being measured.
