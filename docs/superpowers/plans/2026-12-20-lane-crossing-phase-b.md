# Lane crossing phase B: measure the lane kernel before the entry exists

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a hand-written lane kernel, and a positioning routine that costs two lines for every x from 0 to 159. Both are held by emulator tests to predictions written before any run, and are checked in Stella. Phase C's emitter is held to this kernel.

**Architecture:** measurement only. This plan adds fixtures, their assertions, and the numbers in `docs/kernel-measurements.md`. It adds no catalog entry and changes nothing under `packages/*/src`. The kernel follows the design's [The picture](../specs/2026-12-19-lane-crossing-design.md#the-picture) exactly. It does not follow the spike: the spike put an odd spare row above the art, and the design puts it below. The spike says what to expect, and is not the evidence.

**Tech Stack:** 6502 assembly against `kernels/include`, our assembler and emulator, vitest, DASM in CI, and Stella 7.0c, which the orchestrator runs.

**Spec:** [`docs/superpowers/specs/2026-12-19-lane-crossing-design.md`](../specs/2026-12-19-lane-crossing-design.md), row B. Branch `lane-crossing-phase-b` from `origin/main`. It depends on nothing in phase A. If the design and this plan are not on `main`, check both out from `origin/lane-crossing-plans` in the first commit.

## Global Constraints

- **The picture rules:**
  - Art is centred in its lane, and an odd spare row goes **below**, so the bottom row of every lane is blank.
  - A lane with traffic is preceded by two boundary lines: the previous lane's colour, then black. A lane without traffic has none.
  - After the HUD come three lines: two in the scene's background, then one black.
  - The HUD is drawn on the background. Objects sit at x + 3.
  - The lane colour fills every row of a lane's height.
- `PosObjectX` is copied unchanged from `positioningRoutine()` for vertical blank. The lane routine is a separate routine, aligned `align 16`. No `HMCLR` may fall on an `HMOVE` line.
- No unknown opcodes and no VDEL: our emulator throws on both.
- One mechanism per fixture. Each fixture header carries its predictions, committed **before** the first run. Conclusions are labelled `observed`, `inferred` or `unknown`.
- The kernel's RAM labels use phase A's names (`traffic_x_<i>`, `frog_x`, `frog_lane`, `p0_score`, `p1_score`), so C sets cases by the same names.
- `tank-arena` and `rally` stay byte-identical: `git diff --stat origin/main -- packages/*/src` is empty.
- Do not change "N tests across M files" in `docs/testing.md`.

## Review Focus

1. A car at x 157 to 159 lands at pixel 0 to 2 and is drawn at the left edge. It does not vanish, and the frame is not 263 lines. This is the sweep in Task 1.
2. A traffic lane that follows the lane without traffic, so lane 5 after lane 4. Its first boundary line has lane 4's colour, not the last traffic lane's. Test in Task 3.
3. The HUD on the frame after a lane left `NUSIZ1` at three copies, or at wide. Its digits are one copy at their x + 3, on the background. Test in Task 3, on two consecutive frames.
4. The frog in the top lane, and in the start lane, where no boundary is next to it. It is whole, and in no other lane. Test in Task 3.
5. **Our assembler may refuse the reference with "branch out of range".** A separate fix, in parallel, corrects branch-range checks on early passes. Do not work around it in the kernel. DASM assembles the kernel in CI (Task 4). `romFor` uses our assembler, though, so if this happens every reference test is red, and **B's PR waits for that fix** before it merges.

## The reference frame, derived (predictions)

The visible lines are 0 to 191, which are frame lines 40 to 231.

The equivalent `.p1` goes in the kernel's header for C to compile. It is the design's example with three changes:
- lane 4 has no traffic;
- lane 7 is `height 9`;
- the art is replaced. Frog and car are both 8 rows, and neither equals its own rows reversed. A test asserts that on the tables.

The car has four placements: lane 2 copies 2 close, lane 3 copies 2 medium, lane 6 copies 3 medium, and lane 8 copies 2 wide. The rest have one copy.

Lane 7 is the case that separates the design from the spike. Its art has exactly one spare row. The design puts that row below, so the lane's last line is blank. The spike puts it above, so the art's last row is drawn on the lane's last line and smears through the next boundary.

| Lines | What | Height |
|---|---|---|
| 0-11 | HUD: `p0` at x 60 and `p1` at x 92, one digit each, on the background | 12 |
| 12-13, 14 | after the HUD: background, then black (P0 placed) | 3 |
| 15-31 | lane 0, `goal`, no traffic | 17 |
| 32 (goal colour), 33 / 34-50 | boundary / lane 1 | 2 + 17 |
| 51, 52 / 53-69 | boundary / lane 2 | 2 + 17 |
| 70, 71 / 72-88 | boundary / lane 3 | 2 + 17 |
| 89-105 | lane 4, **no traffic and no boundary** | 17 |
| 106 (lane 4's colour), 107 / 108-124 | boundary / lane 5 | 2 + 17 |
| 125, 126 / 127-143 | boundary / lane 6 | 2 + 17 |
| 144, 145 / 146-154 | boundary / lane 7, `height 9` | 2 + **9** |
| 155, 156 / 157-173 | boundary / lane 8 | 2 + 17 |
| 174-191 | lane 9, `start`, no traffic | **18** |

The unsized lanes share 192 - 15 - 14 - 9 = 154 lines: 17 each, and the spare line goes to the start.

Centring follows from that:
- Art in 17 lines has 9 spare rows: 4 above and 5 below, so lane lines 4 to 11. The spike's way gives 5 to 12.
- Art in 18 lines has 10 spare rows: 5 and 5, so lines 5 to 12.
- Art in 9 lines has 1 spare row, so lines 0 to 7, and line 8 is blank. The spike's way gives 1 to 8.

**Lane boundary, predicted 2 lines (*spike*).**
- The loop's last line loads the car's x.
- Line 1 is `PosLaneX`'s strobe. It sets `HMP1` there, and `HMCLR` cleared everything earlier in the routine. So `HMP0` is 0, and the frog's P0 is **not moved** by line 2's `HMOVE`. The mechanism is `ball-in-vblank.asm`'s.
- Line 2 is `HMOVE` at cycle 3, with `COLUBK` = $00 and the next lane's `NUSIZ1`, `COLUP1` and pointers.

**`PosLaneX` at x 150 to 159.** The strobe lands on cycle 74, and the `WSYNC` that follows is left out: one `nop` reaches the line's end. Predicted:
- 2 lines for every x from 0 to 159;
- the first pixel at (x + 3) mod 160, so 157, 158 and 159 land at 0, 1 and 2;
- `HMOVE` on cycle 3 of the following line.

The known-positive is `PosObjectX` at x 150: 263 lines, already measured (`docs/kernel-measurements.md`, "`PosObjectX` spends three lines").

**Lane loop:** 19 cycles of horizontal-blank writes, or 21 where both tables cross a page (*derived*). Prediction: the loop and the art tables are placed so that neither crosses a page, so 19.

## File structure

| File | Purpose |
|---|---|
| `tests/fixtures/tia/lane-position.asm` | `PosLaneX` alone: one boundary, P1 at `CAR_X`, patched 0 to 159 |
| `examples/frog-crossing/reference/lanes.asm` | the reference kernel, with the frame above. RAM sets every case |
| `tests/fixtures/lanes/spare-above.asm` | known-positive: the reference with the spike's centring, so an odd spare row goes above. In lane 7 that lights the lane's last line |
| `packages/emulator/test/support/lane-rows.ts` | `laneRows(frame: FrameResult): LaneRow[]`, one per visible line: `{ line, colubk, colup1, grp0, grp1, nusiz1 }`, held at the line's first visible pixel, replayed from the trace like `drawn()` |
| `packages/emulator/test/lanes-reference.test.ts` | the tests in Task 3 |
| `packages/emulator/test/positioning-gap.test.ts` | `lane-position` in the page-safety list, and the 0-159 sweep |
| `packages/emulator/test/support/roms.ts` | the three ROMs in `ROM_SOURCES` |
| `packages/assembler/test/dasm-parity.test.ts`, `.github/workflows/ci.yml` | the reference and `lane-position` assembled by DASM in CI. CI does not do that for a new `.asm` unless it is listed |
| `tools/lanes-stella.ts` | writes the Stella ROMs in the list below to `build/stella/`. Not committed output |
| `docs/kernel-measurements.md`, `docs/testing.md` | results beside predictions, and inventory rows |

---

### Task 1: The positioning routine at every x

- [ ] Write `lane-position.asm`, with this plan's predictions in its header. Commit it before running anything.
- [ ] Write the tests in `positioning-gap.test.ts`, and run them:
  - "PosLaneX places P1 at (x + 3) mod 160 for every x from 0 to 159". Read through `drawn()`. Assert 160 cases ran.
  - "a lane boundary is 2 lines at every x, and the frame 262". Use `CAR_X` 0, 149, 150, 153, 156 and 159, plus the full sweep.
  - "HMOVE is strobed at cycle 3 of the line after the strobe, at x 149 and at 150".
  - "PosObjectX in the same boundary at x 150 gives 263 lines". This is the in-suite known-positive for the sweep, built through `fixtureSource`.
  - "PosLaneX's divide loop is page-safe", in the existing list.
- [ ] Record each result beside its prediction. A contradiction is recorded, never tuned away. Commit.

### Task 2: The reference kernel

- [ ] Write `lanes.asm` with its header in rally's `field.asm` style: what is compared, what is scaffolding, the geometry, the frame table above, and the equivalent `.p1`.
  - The overscan reads `CXPPMM` D7 into RAM `hit`, then `CXCLR`.
  - Before the HUD, it undoes the lanes' leftovers: `NUSIZ1` = 0, `COLUBK` = background, `GRP0` = `GRP1` = 0, and P1 placed and coloured for its digit.
  - A constant `SHOW_HIT`, 0 in the reference, makes the HUD background red on the frame after a contact. It exists only for Stella.
- [ ] Write `spare-above.asm`. It differs from the reference only in the centring. Commit both before any run.

### Task 3: Hold the kernel to the predictions

Every test runs on two consecutive frames. The RAM cases are:
- the frog in lanes 0, 1, 4, 7, 8 and 9;
- cars at x 0, 149, 150 and 159;
- each `NUSIZ1` setting.
- **Widened after review, 2026-12-20:** the frog in **every** lane, 0 to 9, under two traffic patterns with a **different x in every lane**: `{1:7, 2:150, 3:33, 5:159, 6:101, 7:149, 8:157}` and `{1:158, 2:3, 3:155, 5:60, 6:152, 7:0, 8:91}`. Each lane's car is checked against that lane's own x. The cases above put every car at one x and the frog in six lanes. With them, these mutations passed every test:
  - a lane wired to another lane's x;
  - a frog compare off by one, drawing the frog in two lanes;
  - a lane's frog pointer left at `Blank`.
- Also added after review:
  - `COLUP0` in the HUD's colour on lines 0 to 11, and in the frog's from line 12;
  - every `HMOVE` after the HUD at clock 6, in the reference's own copy of `PosLaneX`.

- [ ] Write the failing tests in `lanes-reference.test.ts`:
  - "is 4096 bytes, 262 lines split 3/37/192/30, in every case".
  - "colours every visible line as the frame table says". All 192 `colubk` values: boundary line 1 has the previous lane's colour, line 101 has lane 4's, and lines 14 and every boundary line 2 are $00.
  - "holds GRP0 and GRP1 at 0 on every boundary line and the three after the HUD". The known-positive is `spare-above`: lane 7's last row smears, so `grp1` (and `grp0`, with the frog in lane 7) is non-zero on lines 155 and 156.
  - "draws each car's top row first, at (traffic_x_i + 3) mod 160". It is on lane lines 4 to 11, and 0 to 7 in lane 7. `spare-above` is the known-positive, with lines 5 to 12 and 1 to 8.
  - "draws each car in its own lane's colour". `colup1` on every row of each traffic lane is that lane's car colour, including lane 5 after the lane without traffic, and the HUD's digits are in the HUD colour. The known-positive is the reference patched to write lane 2's car colour one lane late, through `fixtureSource`.
  - "wraps copies 16, 32 and 64 pixels apart". A car at 150 with 2 close lights pixels at both edges. Use `Objects`' presence, not a screenshot.
  - "draws the frog only in its lane, at frog_x + 3". It is on lines 4 to 11, 0 to 7 in lane 7, and 5 to 12 in the start lane. P0's pixel is the same in lanes 1, 7 and 9, so no boundary `HMOVE` moved it.
  - "sets the P0/P1 latch exactly when the frog overlaps a car in its own lane". It reads RAM `hit`, with a comment saying why: the latch is the subject. The cases:
    - set at overlap;
    - clear with no overlap;
    - clear with the frog one lane below a car at the same x;
    - clear with the frog in lane 7, lane 7's car away from it, and lane 8's car at the frog's x. `spare-above` sets it: the frog's and lane 7's car's last rows smear through lines 155 and 156, where P1 already sits at lane 8's x. That is the known-positive.
  - "redraws the HUD after the lanes". It checks `NUSIZ1` 0, the background, each digit's GRP rows from the font, and P0 and P1 at 63 and 95.
  - "writes COLUBK, GRP0, GRP1, NUSIZ1 and COLUP1 only in horizontal blank on lane and boundary lines". Use `findLateWrites` and `timingClass`. The known-positive is the reference patched with one `nop` before a lane's `COLUBK` write, through `fixtureSource`.
  - "places the lane loop and the art tables on single pages".
  - "draws art that is not the same upside down". Assert the tables were found before comparing them.
- [ ] Run `npx vitest run packages/emulator/test/lanes-reference.test.ts`. Record matches and contradictions. Commit.

### Task 4: DASM, Stella, docs

- [ ] Add both ROMs to `dasm-parity.test.ts` and to CI's "Assemble every ROM with DASM" step.
- [ ] `tools/lanes-stella.ts` writes these ROMs. **The frog's x is always 149 or less**, because it is placed with `PosObjectX`, and at 150 it would add a line and spoil every 262. For a car at 150 to 159, choose the frog's x from the art so their lit columns overlap at the predicted landing (149 for a car at 150, 0 for a car at 159, since 159 lands at 2). Choose the near misses the same way. The orchestrator runs Stella through `scripts/stella-shot.ps1`.
  - Verdicts are whole-screen or band colours and Stella's frame counter, never a sprite column read off a screenshot.
  - A window that is not about 1220x949 is a failed capture.
  - Every batch includes `collide-ball` as a known-positive.

| ROM | Should show |
|---|---|
| `lanes-reference` | **262**; the HUD's two digits on black; two background lines and one black; a black line above each traffic lane only; lane 4 meeting lane 3 with no black line between them; lane 7 about half the others' height; the start one line taller |
| `lanes-hit` (`SHOW_HIT` 1, frog on a car in lane 1) | **262**, HUD background red |
| `lanes-near` (`SHOW_HIT` 1, frog one lane below that car, same x) | **262**, HUD background black |
| `lanes-x150`, `-x153`, `-x156`, `-x159` (`SHOW_HIT` 1, a car at that x and the frog over its predicted landing) | **262**, red. The same ROMs with the frog 8 pixels off show black |
| `lanes-copies` (lanes 2, 3, 6 and 8 at x 150) | **262**; a car at both edges in each |
| `posobjectx-150` (known-positive) | **263** |

- [ ] `docs/kernel-measurements.md`: a "Lane crossing's lane kernel" section with every prediction, its measurement, and a Stella verdict column, left blank for the orchestrator. `docs/testing.md`: the rows.
- [ ] Run `npm run check` and confirm `git diff --stat origin/main -- packages/*/src` is empty. Push, run `git rev-parse HEAD origin/lane-crossing-phase-b`, and open the PR. It is not merged until the Stella column is filled.

## For phase C

- **Compare the full write trace case by case against the reference.** For each case, take every TIA write (register, value, line, clock) from the emitted ROM and from `lanes.asm`, using the wide cases above with the frog in every lane, and require them to match. A check of the picture alone missed per-lane wiring here. A check of blank alone missed a clock moved within blank.

## Left open on purpose

- The art bytes, colours and car x values, within the constraints above.
- How `PosLaneX` chooses its x 150 to 159 path: a compare, or a split divide loop. Only its cost and landing are fixed.
- Whether the reference also places the frog for a scene with no HUD. The design allows it, and C can add that fixture.
