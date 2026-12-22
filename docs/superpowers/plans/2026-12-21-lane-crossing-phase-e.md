# Lane crossing phase E: `examples/frog-crossing`, played from the trace, ready for Stella

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** the third game ships as an example. It has a `.p1` and a README, and it sits in every inventory that holds the other two. Behaviour tests play it with a joystick script and read it off the screen. Two ROMs and a checklist are ready for the user to play it in Stella.

**Architecture:**
- **The example is the design's own program, verbatim** (Decision 1).
- **It compiles to the same assembly as `tests/fixtures/p1/frog-crossing-surface.p1`.** So everything phase D measured on that fixture is true of the example, as rally's example is held to its surface fixture.
- **One new test file reads only the TIA-write trace**, through a new decoder in `support/`. It reads no RAM and writes none, as `rally-behaviour.test.ts` does.
- **The plan ends at "ready for the user's review".**

**Tech Stack:** TypeScript, vitest, our emulator and assembler, DASM in CI, Stella 7.0c (dev-only).

**Spec:** [`docs/superpowers/specs/2026-12-19-lane-crossing-design.md`](../specs/2026-12-19-lane-crossing-design.md), row E of "The work, in phases", "The whole example, as proposed", "What the new forms mean" and "The picture". Read it with:
- [phase D's plan](2026-12-21-lane-crossing-phase-d.md), Decision 9: the split between D, E and F;
- `docs/testing.md`, all of it;
- `examples/rally/README.md` and `packages/emulator/test/rally-behaviour.test.ts`: the precedent, introduced in commit `3757460`.

**Branch `lane-crossing-phase-e` from a freshly fetched `origin/main`** at `20e68ae` or later. Run `npm ci` in the fresh worktree first, as CI does. `npm install` rewrites `package-lock.json`; if it is run, restore the lockfile, and stage files by name.

## Global Constraints

- **Byte identity.** Every line now in `tests/goldens/roms.sha256` stays as it is, including the two `frog-crossing-surface` lines, which `cli.test.ts` reads. Phase E adds two lines and changes none. Run `npm run rom-manifest` before `--write`, and review the diff.
- **The example's two ROMs equal the surface fixture's.** Measured in a scratch build on 2026-12-21:
  - full: `45b267e11af5ae0f39dc8bf50b83db3ab7389404865d5e5f1253ba6eda872b45`
  - `--static`: `9f7de4ea70ca10fc3265efaaf351ad278b60bc3b99c26cb95ac01afc949c8806`
- **Trace only.** The new behaviour tests never call `LanePlay.read` or `write`, and never index `riot.ram`.
  - Expected values come from the design's text and the example's own literals, written into the test.
  - They never come from the ledger, the IR, `p1 check` or the emitted source.
  - Known-positives may patch the emitted source, as phase D's do.
- **Import, do not edit**, the shared helpers: `support/drawn.ts`, `support/lane-rows.ts`, `support/lane-model.ts` and `support/lane-play.ts` (`patchOnce` only). Editing one is a test change and needs an audit.
- **Phase E does not touch `packages/playtest`.** That is phase F, which plays the surface fixture, not the example.
- **Original game.** Use no commercial game's name, art or level layout.
  - SPEC §9 gives the genre's lineage as "Freeway-like".
  - This example's art is drawn in this repository, and its layout is its own: eight lanes in alternating directions at mixed speeds and copies, one frog, no river, no timer and no median.
  - The README names no commercial game: it cites SPEC §9's template, as rally's does. A reviewer checks it.
- **Never skip, focus or delete a test.** Regenerate the count line in `docs/testing.md` from the JSON reporter, never by hand.
- **Predictions first.** Each test is committed with its expected values before anything that makes it pass. Most pass on arrival, because the game already exists. Each one's known-positive must fail, and that red is what is watched.

## Review Focus

1. **The squash straight after a return.** Frames 59 and 60 of the script both draw contact. Each must be scored, on frames 60 and 61. Task 2, T4.
2. **Contact with a second or third copy, including copies that wrap round the edge.** The contact decoder applies `NUSIZ1`'s copies. Without them it disagrees with the score from frame 57. Task 2, T4.
3. **A frog drawn in two lanes, or on a boundary line,** on a frame where a return and a hop meet. The decoder refuses both. Task 2, T1.
4. **Holding the stick through a squash.** The frog stays at the start, and the stick is not released. Task 2, T6.
5. **The digit after 9.** Both counters draw 0, never an unreadable glyph. Task 2, T5.

## Decisions

Decisions 1, 3 and 6 to 9 are the coordinator's rulings of 2026-12-21, which followed this plan's recommendations.

1. **`examples/frog-crossing/frog-crossing.p1` is the design's example, verbatim** (ruling).
   - It is `tests/fixtures/p1/frog-crossing-surface.p1` with its own header comment. The user approved this program, and its ROMs already have manifest hashes from phase D.
   - The surface fixture stays, as rally's does. Its header is changed to name the example and say "change both together", as rally's commit `3757460` did for `rally-surface.p1` (Task 1).
   - A variant was considered: the reference `.p1`, with its verge lane and its 9-line lane. It was rejected.
2. **The same-assembly test is a contract with phase F.** F leaves the example out of the playtester's corpus because it compiles to the surface fixture's assembly (planner-f, 2026-12-21), as the playtester's README already says of rally.
3. **The manifest keeps both pairs of lines, though their hashes are equal** (ruling). It is keyed by name. The example's lines are what CI holds the example to, and the fixture's lines are what `cli.test.ts` reads.
4. **`positioning-gap.test.ts` is not extended.** Its tables expect 2 visible HMOVE pairs and a `[261]` transition.
   - Measured on the example's third frame, vertical blank has 2 `HMOVE`s. Only line 18's `HMOVE` to line 19's `HMCLR` is a 258 gap, as in tank-arena and rally. Line 21's `HMOVE` pairs with the `HMCLR` on frame line 52, 7116 clocks later.
   - The visible region has 9 `HMOVE`s: the frog's after the HUD, at frame line 54, and 8 boundaries every 18 lines from 72. Each `HMCLR` sits at clock 132 on a lane's last line, a gap of 3774, and none is on an `HMOVE` line.
   - Phase C's `lanes-reference.test.ts` and `lanes-emitted.test.ts` already hold the boundaries.
   - These numbers go in the session log, not in a test.
5. **No golden, no simulated player and no interpreter.** Those are phases G and F.
6. **The implementation PR merges on an independent review and green CI** (ruling), under the user's standing merge rule. Phase E is **not** marked done until the user has played the full ROM in Stella.
7. **After the user plays,** the coordinator records the result in that day's session log. The coordinator then marks phase E done in the design's phase table, in a separate docs PR (ruling). Phase E's own branch edits neither.
8. **A change the user asks for after playing,** such as a speed, a lane count or a colour, goes to a follow-up branch after E, never into E (ruling).
   - Through the same-assembly contract, such a change moves the surface fixture, phase D's pinned values, two manifest pairs and F's corpus.
9. **SPEC §9's row is corrected** (ruling). "Object priority" becomes "a `lanes` block, one player object reused for all traffic, hops".

## Measured before writing (scratch build of the example, 2026-12-21)

All of these were run in the emulator. The frame convention is rally's `play()`: two `runFrame()`s settle after power-on, and **frame i is the i-th traced frame after them, counted from 0**. In frame i, a car's x is `x₀ ± speed × (i + 2)` mod 160. The rules ran i + 2 times by then: the first settle frame runs only the reset (phase D, measured), and the second settle frame and frames 0 to i each run them once. It is drawn at pixel `(x + 3) mod 160`.

| What | Measured |
|---|---|
| The line ranges `drawn()` reports (frame lines, where visible line 0 is frame line 40) | HUD 40–51; entry 52–54; goal 55–70; lane k (1–8) `55 + 18k` to `70 + 18k`; start 215–231. Derived from the design: a 12-line HUD, 3 lines after it, 16-line lanes, 2-line boundaries, a 17-line start |
| The frog at power-on | start lane, pixel 79 (x 76), top lit row on line 219, 7 lit rows |
| Each lane's colour, `COLUP1` and `NUSIZ1` (`laneRows`, frame 0) | goal and start `$D2`; lanes 1–8 `$04`; cars `$46 $1E $86 $46 $1E $86 $46 $1E`; `NUSIZ1` `0 1 2 0 0 6 0 4`; HUD `COLUP0`/`COLUP1` `$0E` on `$00`; the frog `$C8` |
| Car pixels, frame 0 | lane 1: 5; lane 3: 47; lane 5: 89 |
| `ALT`: up on even frames, centred on odd, 500 frames | Crossings (the left digit changes) on frames **16, 50, 138, 174, 210, 298, 334, 370, 458, 494**. The left digit wraps to 0 on 494. The first squash is on frame **23**. The right digit wraps to 0 on frame **78**. 59 frames draw contact. Contact on 59 and 60 is scored on 60 and 61. The frog is never drawn in the goal, and is in exactly one lane on every frame |
| Each car, on every frame of `ALT` | 6 lit rows, unbroken, at one pixel. The top is 5 lines below its lane's top. No P1 row is drawn on a boundary or entry line, or in the goal or start |
| The frog, on every frame of `ALT` | 7 lit rows, the top 4 lines below its lane's top: line 203 in lane 8, line 219 at the start |
| The contact decoder (see `contact` under Task 2) | It predicts every rise of the right digit, and no other change, with 0 disagreements. Measured over 2000 `ALT` frames, and over 2000 frames of the "mixed" script: up, centre, left, centre, right, centre, up, centre, down, centre, repeated. With copies ignored, it disagrees 162 times in 2000 `ALT` frames, the first on frame 57. The mixed script reaches only lanes 5 to 8 and the start, and never crosses: it supports only "the score agrees with the decoder's contact" (review note, added by the builder) |
| Up held from frame 0, 60 frames | It hops on frame 0 into lane 8 and is squashed there. It is drawn at the start from frame 28, with the right digit at 1, and stays there through frame 59 |
| In the start lane: left held 20 frames, centre, (left, centre) × 10, (right, centre) × 20 | 71 while held; then 63, 55, … 7, and 7 again; then 15, 23, … 151, and 151 again |
| Idle, 600 frames | the score stays 0 0, and the frog stays at the start at pixel 79 |
| Every frame of every run above | 262 lines |

**Known-positives, run in the same scratch:**

| Patch, through `patchOnce` on the emitted source | Measured result |
|---|---|
| Lane 5's `adc #3` changed to `adc #2`, anchored on `; lane 5's traffic, right at speed 3` | lane 5's pixels 87, 89, 91 …, where the design gives 89, 92, 95 |
| The goal rule's return removed: from `sta p0_score` to `.rc0Done` | the frog is drawn in lane 0 from frame 16 |
| `lda #1` / `sta frog_traffic_hit` restored after the hits rule's return, before `jmp .hit0Done` | the right digit does not rise on frame 61, after the contact on frame 60 |
| The goal rule's wrap changed from `cmp #10` to `cmp #11`, anchored on `bcc .ra0_0Ok` | frame 494's left digit matches no glyph |
| The hop's debounce skipped: `.hp1Pressed` / `ldx frog_held` becomes `ldx #0` | held left hops every frame: 71, 63, … 7 |
| `lda #0` / `sta frog_held` inserted in the hits rule, before `jmp .hit0Done` | with up held, the frog is in lane 8 on frame 28 and stays there. The right digit goes 1 to 7 on frames 28 to 34, then stays at 7 through frame 59 |
| The hits rule's `bpl .hit0NoContact` becomes `bmi` | idle, the right digit reads 1 on frame 0. Predicted: frame 1 |

**Edited traces**, for the decoder's own throws. Each starts from frame 0 of the idle run (T8's script), where the frog is at the start:

| Edit | Measured result |
|---|---|
| A `GRP0` write of `$FF` inserted directly after the kernel's own `GRP0` write on frame line 130 (lane 4: line 130, clock 21) | frog rows in lanes 4 and 9 |
| A `GRP1` write of `$FF` inserted at the start of frame line 71 (the boundary above lane 1) | P1 rows on lines 71 and 72, off every lane |
| An `RESP1` strobe at clock 3, inserted before the `GRP1` write on frame line 116 (lane 3) | lane 3's car drawn at two pixels |
| Every `GRP1` write in lane 3 set to 0 | lane 3 has traffic and no car drawn |

Labels such as `.hp1Pressed`, `.rc0Done` and `.ra0_0Ok` are this build's. Read them from the emitted source, and assert that each patch matched once.

**Deliberate diagnostics** (`p1 check`, each a one-line edit of the example):
- a car in the start lane: `E233 the crosser's starting lane, "start", has traffic`;
- `speed 4`: `E234`;
- the frog `at 150`: `E510`;
- seven more traffic lanes: `E515 lanes block "road" has 147 lines left for 17 lanes: 8 each, and its art needs 9`. Six more still fit.

`p1 check` reports 26 bytes of RAM. A full build spends 424 of the 2356 vertical-blank cycles, and the static build 65.

## File structure

| File | Task | Responsibility |
|---|---|---|
| `examples/frog-crossing/frog-crossing.p1` | 1 | the example (create) |
| `tools/compiled-asm.ts`, `tools/rom-manifest.ts`, `tests/goldens/roms.sha256` | 1 | two `COMPILED_SCENES`, two `CASES`, two manifest lines |
| `tests/fixtures/p1/frog-crossing-surface.p1` | 1 | its header comment: it names the example, and says change both together |
| `.github/workflows/ci.yml` | 1 | the `rom-fingerprints` comment, which names only tank-arena and rally (a comment, not a step) |
| `packages/parser/test/format.test.ts` | 1 | a round-trip case (added) |
| `packages/cli/test/cli.test.ts` | 1 | the README's two commands (added) |
| `packages/emulator/test/support/lanes-shown.ts` | 2 | the trace decoder (create) |
| `packages/emulator/test/frog-crossing-behaviour.test.ts` | 2 | the example, played (create) |
| `examples/frog-crossing/README.md` | 3 | the design note SPEC §9 asks for (create) |
| `README.md`, `docs/SPEC.md` §9 and §10, `docs/testing.md`, `docs/running-in-stella.md`, `docs/session-logs/<the day E runs>.md` | 3, 4 | docs |

`.github/workflows/ci.yml` needs **no step changed**, only its comment. `rom-fingerprints` builds every entry in `CASES`. `dasm-parity` runs `tools/compiled-asm.ts`, which writes every entry in `COMPILED_SCENES`, and assembles each file it wrote.

---

### Task 1: The example, in every inventory

**Files:** create `examples/frog-crossing/frog-crossing.p1`. Modify `tests/fixtures/p1/frog-crossing-surface.p1`'s header comment, `.github/workflows/ci.yml`'s `rom-fingerprints` comment, `tools/compiled-asm.ts`, `tools/rom-manifest.ts`, `tests/goldens/roms.sha256`, `packages/parser/test/format.test.ts` and `packages/cli/test/cli.test.ts`. The same-assembly test is Task 2's file.

**Interfaces:**
- Produces `COMPILED_SCENES` entries `compiled-frog-crossing` and `compiled-frog-crossing.static`, both with `p1: 'examples/frog-crossing/frog-crossing.p1'`.
- Produces `CASES` entries `frog-crossing.bin` and `frog-crossing.static.bin`, both with `example: 'examples/frog-crossing'`.

**Steps:**
- [ ] Create the `.p1`. Its body, from `game "Frog Crossing"` on, is the surface fixture's, byte for byte. Its header comment says three things:
  - it is the lane-crossing design's whole example;
  - `tests/fixtures/p1/frog-crossing-surface.p1` is the same program, kept as a fixture;
  - `frog-crossing-behaviour.test.ts` holds the two to the same assembly.
- [ ] Change the surface fixture's header comment to say what it is: the same program as `examples/frog-crossing/frog-crossing.p1`, held to the same assembly, so **change both together**. Follow the pattern of rally's commit `3757460`.
  - Run `p1 fmt` on it and see it unchanged.
  - Run `npm run rom-manifest` and see no line change: a comment moves no byte.
- [ ] **Watch the inventories go red.** Run `npx vitest run packages/assembler/test/dasm-parity.test.ts`.
  - "every committed .p1 is either compiled or refused" names `examples/frog-crossing/frog-crossing.p1 is neither compiled nor refused`.
  - "every example is in the ROM manifest CASES" names both its missing cases.
  - The other three tests in that `describe` reuse the same lists, so expect all five to go red. Record each message.
- [ ] Add the two `COMPILED_SCENES` entries after rally's, and the two `CASES` entries after tank-arena's. Run the parity test again: green.
- [ ] Run `npm run rom-manifest`: it names the two new ROMs. Run `npm run rom-manifest -- --write`.
  - The diff adds `frog-crossing.bin` with `45b267e1…` and `frog-crossing.static.bin` with `9f7de4ea…`, and changes no line.
  - If either hash differs from the prediction, stop and report.
- [ ] **`format.test.ts`**: add "reproduces the frog-crossing example byte for byte". The guard is `expect(text).toContain('lanes road:')`, then the round trip.
- [ ] **`cli.test.ts`**: add "the README's commands: p1 check examples/frog-crossing, and p1 build examples/frog-crossing writes the manifest's frog-crossing.bin".
  - `check` exits 0, and prints `192 of 192 visible scanlines` and `lane 9 (start)`.
  - `build examples/frog-crossing -o <tmp>/frog-crossing.bin` exits 0 and writes 4096 bytes. Their SHA-256 equals the manifest's `frog-crossing.bin` line, read from `roms.sha256`. Assert the line was found first.
  - **Known-positive:** the same bytes do not equal the `frog-crossing-reference.bin` line. Follow the pattern of the existing surface test at "p1 build writes the design's example's ROM".
- [ ] In `ci.yml`, change the comment above `rom-fingerprints`, "tank-arena and rally, full and --static", to say every example and fixture in `CASES`.
- [ ] Run `npm test` and `npm run rom-manifest`. Commit: "Add examples/frog-crossing, the lane-crossing design's whole example".

### Task 2: Played with the joystick, read off the screen

**Files:** create `packages/emulator/test/support/lanes-shown.ts` and `packages/emulator/test/frog-crossing-behaviour.test.ts`.

**Interfaces:**
- Consumes:
  - `drawn(frame)` from `support/drawn.ts` and `laneRows(frame)` from `support/lane-rows.ts`;
  - `readLanes` from `support/lane-model.ts`, as the extraction guard only;
  - `patchOnce` from `support/lane-play.ts`;
  - `expandScript` and `ScriptPhase` from `../src/index.ts`, with joystick 1 as `p0`;
  - `DIGIT_FONT` and `DIGIT_HEIGHT` from `@player1dsl/runtime`, as `rally-shown.ts` uses them.
- Produces, in `lanes-shown.ts`, for this example's geometry. The line ranges, the HUD's end (frame line 52) and the copy offsets are literals in this file, each with a comment citing the design.
  - `interface LanesShown { frog: { lane: number; pixel: number; top: number; rows: number }; cars: ReadonlyMap<number, { pixel: number; colour: number; nusiz: number }>; score: readonly [number, number]; contact: boolean }`
  - `shownLanes(frame: FrameResult, what: string): LanesShown`. It **throws, naming `what`**:
    - when the frog's lit rows lie in no lane, in two lanes, or on a boundary or entry line;
    - when the frog's rows have a gap, or sit at two pixels;
    - when a P1 row below the HUD lies on a boundary or entry line, or in the goal or the start;
    - when a car's rows have a gap, or sit at two pixels (torn);
    - when a lane with traffic, lanes 1 to 8, draws no car;
    - when a HUD glyph matches no digit.

    The design records boundary smear as a real failure: 102 wrong frames in 600.
  - `contact` is true when P0 and P1 light **the same pixel of the same line, mod 160**.
    - P0's lit pixels on a line are `(pixel + c) mod 160` for each set bit c of its `GRP0` byte, bit 7 first.
    - P1's are the same for its `GRP1` byte, at each copy offset that line's `NUSIZ1` gives through `laneRows`: 0 → [0], 1 → [0, 16], 2 → [0, 32], 3 → [0, 16, 32], 4 → [0, 64], 6 → [0, 32, 64].
    - Any other `NUSIZ1` value throws.
  - `contactIgnoringCopies(frame): boolean`, the same with copies at [0]. It exists only for T4's decoder check.

**The script** (`ScriptPhase[]`, each phase with its `note`):
- `ALT` is 250 × (1 frame up, 1 frame centred): 500 frames.
- `play(phases, patch?)` builds the example, optionally patches its emitted source, assembles it, settles 2 frames, and runs each frame traced with `expandScript`'s SWCHA.
  - On every frame it asserts 262 lines, and that `shownLanes`'s frog pixel equals `machine.tia.objects.p0`. This is rally's decoder check against the machine's own beam model.
  - It returns `{ shown: LanesShown[]; frames: FrameResult[] }`. `frames` holds the raw traces, which the edited-trace known-positives copy.
- **Each test's check is a function of the run**: `trafficProblems`, `crossingProblems`, `contactProblems` and so on. Each takes `shown` and returns the problems it finds, each naming a frame.
  - The `it` asserts the pins on the unpatched run, then that its check returns `[]`.
  - A known-positive calls **the check alone** on the patched run, and asserts the frame it names. Re-running the `it` would trip its opening pin first, and the check would never be shown to fail.

**The example's traffic, written by hand from the design** (lane: x₀, direction, speed, colour, `NUSIZ1`):

| Lane | x₀ | Direction | Speed | Colour | `NUSIZ1` |
|---|---|---|---|---|---|
| 1 | 0 | right | 1 | `$46` | 0 |
| 2 | 20 | left | 1 | `$1E` | 1 |
| 3 | 40 | right | 2 | `$86` | 2 |
| 4 | 60 | left | 2 | `$46` | 0 |
| 5 | 80 | right | 3 | `$1E` | 0 |
| 6 | 100 | left | 1 | `$86` | 6 |
| 7 | 120 | right | 1 | `$46` | 0 |
| 8 | 140 | left | 2 | `$1E` | 4 |

**Extraction guard:** `readLanes(example)` finds 10 lanes and 8 with traffic, and agrees with x₀, direction and speed in every row.

**Steps.** Write every test below, with its known-positive, and run them. The tests pass on arrival, and each known-positive must fail as the table under "Measured" says. Each known-positive's first assertion is that its patch matched once.

- [ ] **"the example and the surface fixture compile to the same assembly"**. Copy rally's test, with `expect(source).toContain('; lane 8')` as its guard.
  - **Known-positive:** the example's text with lane 5's `speed 3` changed to `speed 2` compiles to assembly that differs. Measured: the first differing line is index 176 counted from 0, line 177 counted from 1. It is `; lane 5's traffic, right at speed 3`, which becomes `speed 2`.
- [ ] **T1, "draws the frog whole, in exactly one lane, at the pixel the machine holds, on every frame, and every car whole in its own lane"**. It runs through `play(ALT)`.
  - The frog is 7 lit rows, with its top 4 lines below its lane's top: line 203 in lane 8, line 219 at the start.
  - Each car is 6 rows, with its top 5 lines below its lane's top.
  - **Known-positives**, four edited traces, each a copy of `frames[0]` of the idle run (T8's script, where the frog is at the start). `shownLanes` must throw on each, naming what the "Edited traces" table says:
    - the extra `GRP0` on line 130 names two lanes, 4 and 9. A write placed before the kernel's own would be overwritten, and nothing would fail;
    - the `GRP1` on line 71 names a car row on a boundary line;
    - the `RESP1` on line 116 names lane 3's car torn;
    - lane 3's zeroed `GRP1`s name lane 3 with no car.
- [ ] **T2, "every car steps by its own speed, its own way, wrapping at 160, in its colour and copies"**, on every frame of `ALT`.
  - Each car's pixel is `((x₀ ± speed × (i + 2)) mod 160 + 3) mod 160`.
  - Every lane wraps at least once in the 500 frames. Count a frame-to-frame jump of more than 100 pixels as a wrap.
  - The colour and `NUSIZ1` are the table's.
  - **Known-positive:** lane 5's `adc #3` becomes `adc #2`. `trafficProblems` names lane 5 on frame 0: 87, where 89 is expected.
- [ ] **T3, "a fresh up from lane 1 crosses: the left digit rises and the frog is drawn at the start, never in the goal"**.
  - The first assertion pins the crossing frames, `[16, 50, 138, 174, 210, 298, 334, 370, 458, 494]`.
  - On each of them, the frame before drew the frog in lane 1, and this frame draws it in the start at pixel 79.
  - The left digit changes on no other frame, and no frame draws the frog in lane 0.
  - **Known-positive:** remove the goal rule's return. `crossingProblems` on the patched run names lane 0 on frame 16. The pin is not run on it: on that run the left digit changes only on frame 16, and the frog stays in the goal for 484 frames.
- [ ] **T4, "every contact drawn is scored once, on the next frame, and nothing else is"**.
  - On every frame i ≥ 1, `(right(i) − right(i − 1) + 10) mod 10` is `contact(i − 1) ? 1 : 0`.
  - The first assertion pins the first squash at frame 23, and 59 contact frames.
  - It asserts that frames 59 and 60 both drew contact (Review Focus 1).
  - **Known-positive:** set the flag after the return. `contactProblems` on the patched run names frame 61. The pin is not run on it: on that run there are 68 contact frames and 62 rises.
  - **Decoder check:** `contactIgnoringCopies` disagrees with the score, first on frame 57 (Review Focus 2). This proves the copies path is exercised, not the ROM.
- [ ] **T5, "both counters wrap from 9 to 0 on screen"**. The right digit reads 9 on frame 77 and 0 on 78. The left reads 9 on 493 and 0 on 494.
  - **Known-positive:** `cmp #11` in the goal rule. `shownLanes` throws on the unreadable glyph, so `play(ALT, patch)` never returns. Write it as an expected throw whose message names frame 494.
- [ ] **T6, "a stick held up from frame 0 hops once, and holding it through the squash does not hop again"**.
  - Up is held for 60 frames. The frog is in lane 8 on frames 0 to 27 and at the start on frames 28 to 59.
  - The right digit is 0 through frame 27 and 1 from frame 28.
  - **Known-positive:** `lda #0` / `sta frog_held` inserted between the hits rule's `sta frog_lane` and `jmp .hit0Done`. Measured: the frog is in lane 8 on frame 28, where the start is expected, and stays there. The right digit goes 1 to 7 on frames 28 to 34, then stays at 7 through frame 59. The test names frame 28.
- [ ] **T7, "sideways in the start lane: one hop a press, 8 pixels, stopping at 7 and 151"**. Use the start-lane script from "Measured", expecting 71 × 20, then 71, 63, … 7, 7, then 15, … 151, 151. The frog is in the start lane on every frame.
  - **Known-positive:** the debounce skipped. The test names frame 1 at 63.
- [ ] **T8, "an idle player scores nothing, and the frog stays at the start"**, over 600 frames.
  - **Known-positive:** the hits rule's `bpl .hit0NoContact` becomes `bmi .hit0NoContact`, anchored on `bit CXPPMM`. Measured: the right digit reads 1 on frame 0. The second settle frame's overscan has already scored; frame 1 was predicted.
- [ ] Run `npx vitest run packages/emulator/test/frog-crossing-behaviour.test.ts`, then `npm test`. Commit: "Play examples/frog-crossing with the joystick and read it off the screen".

### Task 3: The design note

**Files:** create `examples/frog-crossing/README.md`, in `examples/rally/README.md`'s shape. SPEC §9 asks for its physical constraints, its rendering plan, the build command, the controls, and a deliberate diagnostic. Every number in it comes from the "Measured" section above, or from `p1 check`.

- [ ] **Its sections:**
  - one line on the game, and its genre as rally's README gives its own: "the genre SPEC §9 calls `frog-crossing`". Name no commercial game. Say that the art and layout are this repository's own.
  - **Build and play:** `p1 check`, `p1 build` and `sh scripts/stella.sh examples/frog-crossing`. Joystick 1 is the arrow keys.
  - **The rules:**
    - one press is one hop, and the stick must be centred between hops;
    - up or down wins on a diagonal, and a hop past an edge does nothing;
    - the left digit counts crossings and the right one squashes, each wrapping from 9 to 0;
    - the frog is seen back at the start, never in the goal;
    - there is no ending, no lives, no sound and no timer.
  - **What the hardware allows:**
    - the frog is P0, and every car is P1, placed again at each traffic lane;
    - a lane with traffic costs two boundary lines, and the black one is the `HMOVE` comb;
    - copies are `NUSIZ1`'s, 16, 32 or 64 apart;
    - traffic may sit at x 0 to 159, but the frog only at 0 to 149, `E510`'s limit;
    - the frog hops, so it is never drawn on a boundary, and one collision latch, read once a frame, is enough;
    - vertical blank uses 18 of its 36 lines (phase D, measured), and the game uses 26 bytes of RAM.
  - **The rendering plan:** the `p1 check` table above, condensed as rally's is. It has a 12-line HUD, 3 lines after it, nine 16-line lanes with eight 2-line boundaries, and a 17-line start.
  - **A mistake worth making:** a car in the start lane, which is `E233`, with the measured message, and why: `returns` puts the frog there, so it must be safe. **More to try:** `speed 4` (`E234`); the frog `at 150` (`E510`, while a car may sit at 159); and seven more traffic lanes (`E515`, with its message).
- [ ] Commit: "Write examples/frog-crossing's design note".

### Task 4: Docs, the Stella preparation, and the PR

- [ ] **`README.md`** (root): "Two games build today" becomes three, linking the new README. Add one clause to Status: a `lanes` block, hops and traffic.
- [ ] **`docs/SPEC.md`**:
  - §10's tree: `frog-crossing/` with `frog-crossing.p1`, `README.md` and `reference/`, marked **(exists)**.
  - §9's row: replace "object priority" with "a `lanes` block, one player object reused for all traffic, hops" (Decision 9).
- [ ] **`docs/testing.md`**:
  - a row for `frog-crossing-behaviour.test.ts`;
  - the rows of `format.test.ts`, `cli.test.ts` and `dasm-parity.test.ts`, whose "17 today" becomes 19;
  - the Goldens paragraph and the CI table's `rom-fingerprints` line, which name only tank-arena and rally;
  - only the emulator, parser, assembler and CLI tables, the Goldens paragraph and the CI table. Phase F edits the Playtester table.
  - Regenerate the count line from `npx vitest run --reporter=json`, as its own text asks. Never edit it by hand.
- [ ] **`docs/running-in-stella.md`**: one line, `sh scripts/stella.sh examples/frog-crossing`.
- [ ] **The Stella preparation.** Write the section "The Stella review, prepared" below into the PR body and the session log, under the heading **"Stella review: not yet done by the user"**.
  - It points to `main`'s scripts and to the ROMs built from `main` after this PR merges, never to a worktree path.
  - It gives the two hashes the ROMs must have. Build both once on the branch and confirm the hashes.
- [ ] **Session log** (`docs/session-logs/<the day E runs>.md`):
  - the decisions;
  - Decision 4's HMOVE measurements;
  - every prediction a measurement contradicted, with both recorded. The planner's `bmi` known-positive is one: it predicted frame 1, and frame 0 was measured;
  - the checklist.

  **Do not** mark phase E done anywhere. The design's phase table is the coordinator's to edit, after the user has played (Decision 7).
- [ ] Run `npm run check` and `npm run rom-manifest`.
  - Push with `rtk proxy git push -u origin lane-crossing-phase-e`, and check that `git rev-parse HEAD origin/lane-crossing-phase-e` prints two equal hashes.
  - Open the PR. Its **Changes to existing tests** lists the added cases in `format.test.ts` and `cli.test.ts`, and says that no existing line of either changed. If any existing line changed, list it and ask for the test audit.
  - The PR is ready for review, and for the user's review in Stella.

## The Stella review, prepared

**Building the ROMs, on `main` after the PR merges.** Run `git checkout main`, `git pull` and `npm ci`, then:
- `npx tsx packages/cli/src/main.ts build examples/frog-crossing` writes `build/frog-crossing.bin`. Its SHA-256 must be `45b267e1…`.
- `npx tsx packages/cli/src/main.ts build --static examples/frog-crossing -o build/frog-crossing.static.bin`. Its SHA-256 must be `9f7de4ea…`.

**Coordinator's stills.** Take them through `scripts/stella-shot.ps1`, with no stick input. Judge them by bands and colours, never by a sprite column read off a screenshot, which is `tools/lanes-stella.ts`'s rule. A capture whose window is not about 1220 × 949 has failed.

1. **`frog-crossing.static.bin`.** The cars do not move. It should show:
   - "0 0" in white on black;
   - a grass goal, then eight dark-grey lanes, each with a black line above it;
   - a grass start, one line taller, with a green frog near the middle;
   - cars in red, yellow (two, close), blue (two, medium), red, yellow, blue (three, medium), red and yellow (two, wide).
   - Each lane's **first** copy is 20 pixels right of the lane above's, at x 0, 20, … 140. The other copies are not on that staircase: lane 6's third copy wraps round to x 4, and lane 8's second copy is at x 44.
2. **`frog-crossing.bin`**, with `-Extra @("-plr.stats","1")`. The overlay reads **262** and does not change. The frog is at the start, and the score is 0 0.

**The user's checklist.** On `main`, `sh scripts/stella.sh examples/frog-crossing` builds `build/frog-crossing.bin` and opens it in Stella. Press Alt + L once, and leave the overlay on.

- [ ] The overlay reads 262 throughout, and the picture never rolls.
- [ ] A tap of up moves the frog one lane. Holding up moves it one lane only. Release and press again to hop again.
- [ ] Left and right move it a frog's width. It stops with its left edge at pixel 7, which leaves a 7-pixel gap on the left. On the right it stops at pixel 151, one column short of the edge. The left gap is not a bug: x starts at 76, which is 4 more than a multiple of 8, so the last hop left lands on x 4, and objects are drawn at x + 3.
- [ ] Reaching the top adds 1 to the left digit, and the frog appears back at the bottom without being seen in the goal.
- [ ] Touching a car adds 1 to the right digit and sends the frog to the bottom. Holding up through that does not hop again.
- [ ] Cars leave one edge and come back at the other. In lanes 6 and 8, copies are seen on both edges at once.
- [ ] Both digits go from 9 to 0.
- [ ] Nothing flickers, and no lane, frog or car is torn or doubled.

**Questions of judgement, kept apart from the checks:**
- Is the traffic fair? The design's open risk is wide or fast lanes.
- Is a squash clear enough, when the frog simply reappears?
- Are the colours readable on the user's display?
- Does the game read as its own, and not as a copy of a commercial game?

After the user plays, the coordinator records the answers in that day's session log, and marks phase E done in a separate docs PR (Decision 7). This plan claims none of them.

## Decisions taken

The five open decisions of the first draft were ruled on by the coordinator on 2026-12-21. They are Decisions 1, 3 and 6 to 9 above:
- the example is verbatim;
- the PR merges on review and green CI, and phase E is marked done only after the user plays;
- changes after playing go to a follow-up branch;
- SPEC §9's row is corrected;
- both manifest pairs are kept.

## Overlap with phase F

F plays `tests/fixtures/p1/frog-crossing-surface.p1` and touches nothing in `packages/emulator`, `tools/`, `tests/goldens` or `examples/` (planner-f, 2026-12-21). Both plans touch:
- `docs/testing.md`: E edits the emulator, parser, assembler and CLI rows, the Goldens paragraph and the CI table; F edits the Playtester table.
- `docs/SPEC.md`: E edits §9 and §10; F edits §4.4.
- the session log of the day both run;
- the design. E's branch does not edit it. F edits its phase table, row F. The coordinator marks E done there later (Decision 7).

Whichever merges second merges `main` in. F's corpus rests on E's same-assembly test (Decision 2): if a change ever separates the example from the fixture, F's README and corpus must follow.

## Out of scope

- The playtester's interpreter, plans and variants (F).
- The golden and the simulated player (G).
- Walking, lives, an ending, sound, a second player.
- Any change to the compiler or the runtime. If a task seems to need one, stop and report.
