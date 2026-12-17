# Rally phase B2: the hand-written field kernel

> Phase B2 of [the joystick-pong design](../specs/2026-12-14-joystick-pong-design.md), test
> step 3. It stacks on [phase B](2026-12-17-rally-phase-b.md), whose measurements chose the
> shape.

**Status: built, 2026-12-17.** Every predicted line matched. Each pin was watched go red under a
mutation, and Stella 7.0c showed the reference's default case as a 262-line frame, with
`collide-ball` as the known-positive in the same batch.

**Decision 1, recorded:** shape (a), the one-line kernel, by the criteria phase B wrote before
its runs. It was measured on 2026-12-17 (PR 16). Shape (b) is the measured fallback, used if
phase C's emitted loop cannot hold 74 of 76 cycles.

## What is built

- **`examples/rally/reference/field.asm`.** `paddles-and-ball-1line.asm`, grown into a
  reference.
  - It is a complete 262-line ROM.
  - The vertical blank, the 12-line top band and the 6-line transition are **scaffolding**. They
    are there so the field band lands on `rally`'s scanlines, and they are not compared.
  - The **field band** is compared: from its entry row, at line 40 + 12 + 6 = 58, to its loop
    exit, at line 231. The frame's length is compared too.
  - The geometry is phase B's:
    - one line per pass;
    - X counts down from 173;
    - y counts from the object's bottom row (REVISED below: top row, as in tank-arena);
    - the padded paddle table is stored bottom row first and page-aligned (REVISED below: top
      row first);
    - the field loop sits on one page.
  - Every position lives in RAM, so a test can set each case by writing RAM, with no source
    patch.
- **`packages/emulator/test/support/field-band.ts`.** The comparison phase C will hold its
  emitter to.
  - It extracts the field band's writes, takes the frame's structure from each ROM, and
    compares the two with `compareGolden`. That is SPEC §11.1's equivalence: line, register and
    value, plus each register's deadline.
  - It adds one stricter rule: every `GRP0`, `GRP1` and `ENABL` write in the band lands in
    horizontal blank.
  - The cases set paddle 0, paddle 1 and the ball through RAM addresses the caller supplies, so
    the compiled ROM can be driven by the same cases through its own symbols.
- **The known-positive, `tests/fixtures/rally/field-enabl-late.asm`.** The reference with one
  instruction changed in the ball's compute (`sec` to `clc`), so every ENABL turn-on and turn-off
  lands one line late. The comparison must reject it. A trace-level mutation also moves exactly
  one ENABL record by one line, and the comparison must reject that too.

## The cases

| case | paddle 0 y | paddle 1 y | ball y | covers |
|---|---|---|---|---|
| ball at paddle 0's height | 100 | 40 | 105 | ball and P0 on common lines |
| ball at paddle 1's height | 100 | 40 | 45 | ball and P1 on common lines |
| ball clear of both | 100 | 40 | 150 | the ball alone |
| paddles at the field's edges | 158 | 1 | 80 | top row on the first drawable line, bottom row clipped by the loop's end |

## Pins, each watched failing

- 262 lines, split 3/37/192/30.
- Each case's held `GRP0`, `GRP1` and `ENABL` lines, expressed against the field band, from
  phase B's formula: counter k is line `58 + 1 + 173 - k`.
- Every `GRP0`, `GRP1` and `ENABL` write in the band lands in blank, with each one's latest
  clock pinned.
- The paddle table and the field loop each sit on one page.
- The comparison accepts the reference against itself in every case.
- The comparison rejects the known-positive ROM and the one-record trace mutation.

## Predictions, written before the reference first ran

Counter k is frame line 232 - k. An object at y renders on counters y - 1 .. y + H - 2, and the
drawable counters run from 172 down to 1.

| case | paddle 0 lines | paddle 1 lines | ball lines |
|---|---|---|---|
| ball at paddle 0's height | 118..133 | 178..193 | 125..128 |
| ball at paddle 1's height | 118..133 | 178..193 | 185..188 |
| ball clear of both | 118..133 | 178..193 | 80..83 |
| paddles at the field's edges | 60..75 | 217..231, 15 lines (counter 0 is past the loop) | 150..153 |

Frame: 262 lines, split 3/37/192/30. Entry row 58, loop 59..231. The known-positive's ball
renders one line earlier in every case, so the comparison rejects it in all four.

## Revision after review, 2026-12-17

Two reviews changed this plan, and the predictions below were written before the revised
reference ran.

- **y is top-referenced.** Review of #16 showed that which row y names is a free constant offset
  in (a)'s loop. Rally uses tank-arena's model, the one the compiler already has.
  - The table is re-laid top row first: index 0, then 255 down to 241.
  - The ball's compute is `clc / sbc / cmp #256-BALL_H / lda #0 / adc #1`. ENABL is written
    `$02` and `$01`.
- **The comparison now covers what is horizontal and what the band starts from.** Review of
  #17 built six wrong ROMs that passed it: a paddle x one off, a ball x one off, CTRLPF `$20`,
  NUSIZ0 `$05`, REFP0 with a wrong COLUP0, and the ball positioned through RESM0.
  - The cases now set every x as well as every y.
  - The comparison now also checks the object positions and the persistent registers at the
    entry row.
  - It names the drawn register whose per-line value differs.
- **Edge cases.** Two cases now put the ball at the top and at the bottom of the field, and one
  clips a paddle at counter 173. That last case is what catches an entry row that computes a
  line instead of priming zeros.

### Predictions for the revised cases

An object at top-referenced y renders on counters y - H .. y - 1, clipped to the drawable 172..1,
and counter k is line 232 - k. Each object lands at x + 3 for a player and x + 2 for the ball.

| case | P0 lines | P1 lines | ball lines | p0 / p1 / bl |
|---|---|---|---|---|
| ball at paddle 0's height (16/140/80; 115/55/108) | 118..133 | 178..193 | 125..128 | 19 / 143 / 82 |
| ball at paddle 1's height (20/136/60; 115/55/48) | 118..133 | 178..193 | 185..188 | 23 / 139 / 62 |
| ball clear (8/149/121; 115/55/153) | 118..133 | 178..193 | 80..83 | 11 / 152 / 123 |
| paddles clipped (30/131/100; 174/16/90) | 60..74, 15 lines | 217..231, 15 lines | 143..146 | 33 / 134 / 102 |
| ball at the top (16/140/45; 115/55/174) | 118..133 | 178..193 | 60..62, 3 lines | 19 / 143 / 47 |
| ball at the bottom (16/140/112; 115/55/3) | 118..133 | 178..193 | 230..231, 2 lines | 19 / 143 / 114 |

This case first had paddle 1 at x = 150, and that run produced a **263-line frame**. That is a
finding, not a typo. `PosObjectX` spends three lines, not two, for any x of 150 or more: the
divide loop runs floor(x / 15) + 1 times, and at 11 iterations its closing `sta WSYNC` lands
past cycle 75. The run measured 149 at 262 lines and 150 at 263, for the ball in vertical blank and for
either paddle at the transition. The case now uses 149. See `docs/kernel-measurements.md`.
