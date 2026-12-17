# Rally phase C: the field kernel's runtime

> Phase C of [the joystick-pong design](../specs/2026-12-14-joystick-pong-design.md), its
> Sequencing row C. It stacks on phase A (PR 15, merged), phase B (PR 16) and phase B2 (PR 17),
> and follows B2's reference rather than re-deciding its geometry.

**Status: built, 2026-12-17.** The emitted field band matches the reference in all six of its
cases. The emitted loop reads 74 cycles a line (73 on the last) from the trace. Two things
were added mid-plan at the orchestrator's direction:
- y became top-referenced;
- x is bounded to 149, because `PosObjectX` spends a third line at 150. That is `E510`, and
  `movementBounds` caps `xMax`.

**Explicitly not in this plan:** lowering velocity, negation, assignment and edge events
(phase D); `examples/rally/` and its golden (E, F); session logs and `docs/next-session.md`.

## Decisions this plan inherits

- **Shape (a), the one-line kernel** (decision 1). Shape (b) is the measured fallback if the
  EMITTED loop cannot hold 74 of 76 cycles per line.
- **The ball is placed in vertical blank** (decision 3). The rule is general: an object that no
  earlier band draws is placed in vertical blank, and a band's transition repositions only the
  objects an earlier band also draws.
- **y is top-referenced** (orchestrator, 2026-12-17, after PR 16's review). y is the loop
  counter at the object's top row, which is tank-arena's vertical model. The loop is the
  measured one, unchanged. Only the padded table is re-laid: the top row at index 0, and the
  rows after it at 255 down to 256 - H + 1. The ball is `txa / clc / sbc y / cmp #256-H /
  lda #0 / adc #1`, which also costs 16 cycles.
- **The field band is held to `examples/rally/reference/field.asm`**, write for write, through
  `traceCase` and `compareFieldBands`. The emitter is built last, against the updated reference.

## Tasks, in order

Each one starts with a test that is watched red.

1. **The borderless decomposition.** `decompose()` today sends a band that has actors and no
   playfield to the glyph kernel.
   - With no height, it fails with E503 (174 short).
   - With an authored height, the static build gives a 518-line frame and the ruled build
     throws a plain Error.

   An actor band without a playfield becomes `[entry][loop]` with no wall runs. Two other wall
   assumptions go with it:
   - `codeFor`'s `SIDE_ROW`;
   - `boundsFor`'s `wallPixels`.

   A two-sprite borderless band goes green on `two-sprite-static-field`, both static and ruled.
2. **The selector learns the ball.** `Applicability` and `BandRequirement` gain `ball: boolean`,
   matched EXACTLY, so tank-arena's field can never tie-break onto the ball kernel. They also
   gain `playfield: boolean` as a capability: a walled band asks for a playfield, and an entry
   that cannot draw one is not a candidate. That way a walled band with a ball is refused with
   E601, not drawn without its walls.
3. **Ball binding.**
   - `bindObjects` binds a band's first block to `ball`. E508 narrows to a second block in one
     band.
   - New **E509**: the ball draws in `COLUPF`, and its width sits in `CTRLPF`, and both are
     written once per scene. A block whose colour differs from the playfield's, or two blocks
     that disagree on colour or width, cannot be drawn.
4. **Vertical-blank placement.**
   - `layout()` carries the vertical-blank bindings: the first band's, then every later object
     that no earlier band draws.
   - `build.ts` positions those, and charges `positionLines(n)` over all of them.
   - An actor placed there loads its x from RAM, because a rule moves it.
5. **Bounds.** `movementBounds` takes the object's positioning offset. The ball's is
   `BALL_POSITIONING_OFFSET` = 2, held by test to the emulator's strobe delays. `xMin` is
   floored at 0. Blocks get bounds from their own width and height.
6. **Init.** `CTRLPF` = the playfield's mode bits OR the ball's width bits (D4–D5). `COLUPF`
   comes from the block when there is no playfield.
7. **The emitter**, after the updated reference is merged in.
   - A new entry, `two-sprite-ball-field`: `kinds: ['loop']`, `objects: 2`, `ball: true`,
     `playfield: false`, entry 1 line (measured), writes `COLUP0`, `COLUP1`, `GRP0`, `GRP1` and
     `ENABL`.
   - The entry row: zero the precomputed bytes, write GRP0, GRP1 and ENABL as 0, and
     `ldx #<loop lines>`, taken from the ledger.
   - The loop is the reference's.
   - The exit is `sta WSYNC`, then GRP0, GRP1 and ENABL cleared.
   - The padded tables are page-aligned.
   - The loop is reached by a `jmp` over an `align` so it never crosses a page. `align` pads
     with `$00`, which is BRK, so no code may fall into it.
   - The build checks the assembled symbols: `Field >> 8 == FieldEnd >> 8`, where `FieldEnd`
     is the address after the branch.
8. **Measured, not assumed.**
   - The emitted loop's cycles per line, from the trace (74; 73 on the last line).
   - The field band against the reference in all four cases.
   - A block actor in a borderless band holds 262 lines. That is also the first check of
     `positionLines(3)` = 8 in vertical blank.
   - Rendered top and bottom rows at `yMax` and `yMin`, read from the trace.

## What could go silently wrong, and the test that sees it

| Failure | Test |
|---|---|
| tank-arena's field tie-breaks onto the ball kernel | `select.test.ts`, the existing two-object selection |
| a borderless band draws side walls | the emitted entry row writes no non-zero PF |
| the ball never moves because vertical blank loads `#x` | the vertical-blank call loads `puck_x` |
| `xMin` = −2 emits `$-2` | a ruled borderless build assembles, and `xMin` is 0 |
| a block's colour differs from the playfield's | E509 |
| the loop crosses a page and runs 75 cycles | the build refuses, and the trace reads 74 |
