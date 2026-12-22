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
- **Never skip, focus or delete a test.** Do not hand-edit the count line in `docs/testing.md`.
- **Predictions first.** Each test is committed with its expected values before anything that makes it pass. Most pass on arrival, because the game already exists. Each one's known-positive must fail, and that red is what is watched.

## Review Focus

1. **The squash straight after a return.** Frames 59 and 60 of the script both draw contact. Each must be scored, on frames 60 and 61. Task 2, T4.
2. **Contact with a second or third copy, including copies that wrap round the edge.** The contact decoder applies `NUSIZ1`'s copies. Without them it disagrees with the score from frame 57. Task 2, T4.
3. **A frog drawn in two lanes, or on a boundary line,** on a frame where a return and a hop meet. The decoder refuses both. Task 2, T1.
4. **Holding the stick through a squash.** The frog stays at the start, and the stick is not released. Task 2, T6.
5. **The digit after 9.** Both counters draw 0, never an unreadable glyph. Task 2, T5.

## Decisions this plan makes

1. **`examples/frog-crossing/frog-crossing.p1` is the design's example, verbatim.**
   - It is `tests/fixtures/p1/frog-crossing-surface.p1` with its own header comment.
   - The user approved this program with the design. The surface fixture stays, as rally's does.
   - A variant was considered: the reference `.p1`, with its verge lane and its 9-line lane. It would give a second picture, but it would also be a second ROM that no D test measured, for no gain at review.
2. **The same-assembly test is a contract with phase F.** F leaves the example out of the playtester's corpus because it compiles to the surface fixture's assembly (planner-f, 2026-12-21), as the playtester's README already says of rally.
3. **The manifest keeps both pairs of lines, though their hashes are equal.** It is keyed by name. The example's lines are what CI holds the example to, and the fixture's lines are what `cli.test.ts` reads.
4. **`positioning-gap.test.ts` is not extended.** Its tables expect 2 visible HMOVE pairs and a `[261]` transition.
   - Measured on the example's third frame: vertical blank has 2 pairs with a gap of 258, as tank-arena and rally do.
   - The visible region has 9 `HMOVE`s: the frog's after the HUD, at frame line 54, and 8 boundaries every 18 lines from 72. Each `HMCLR` sits at clock 132 on a lane's last line, a gap of 3774, and none is on an `HMOVE` line.
   - Phase C's `lanes-reference.test.ts` and `lanes-emitted.test.ts` already hold the boundaries.
   - These numbers go in the session log, not in a test.
5. **No golden, no simulated player and no interpreter.** Those are phases G and F.

## Measured before writing (scratch build of the example, 2026-12-21)

All of these were run in the emulator. The frame convention is rally's `play()`: two `runFrame()`s settle after power-on, and **frame i is the i-th traced frame after them, counted from 0**. In frame i, a car's x is `x₀ ± speed × (i + 2)` mod 160. The rules ran i + 2 times by then: the first settle frame runs only the reset (phase D, measured), and the second settle frame and frames 0 to i each run them once. It is drawn at pixel `(x + 3) mod 160`.

| What | Measured |
|---|---|
| The line ranges `drawn()` reports (frame lines, where visible line 0 is frame line 40) | HUD 40–51; entry 52–54; goal 55–70; lane k (1–8) `55 + 18k` to `70 + 18k`; start 215–231. Derived from the design: a 12-line HUD, 3 lines after it, 16-line lanes, 2-line boundaries, a 17-line start |
| The frog at power-on | start lane, pixel 79 (x 76), top lit row on line 219, 7 lit rows |
| Each lane's colour, `COLUP1` and `NUSIZ1` (`laneRows`, frame 0) | goal and start `$D2`; lanes 1–8 `$04`; cars `$46 $1E $86 $46 $1E $86 $46 $1E`; `NUSIZ1` `0 1 2 0 0 6 0 4`; HUD `COLUP0`/`COLUP1` `$0E` on `$00`; the frog `$C8` |
| Car pixels, frame 0 | lane 1: 5; lane 3: 47; lane 5: 89 |
| `ALT`: up on even frames, centred on odd, 500 frames | Crossings (the left digit changes) on frames **16, 50, 138, 174, 210, 298, 334, 370, 458, 494**. The left digit wraps to 0 on 494. The first squash is on frame **23**. The right digit wraps to 0 on frame **78**. 59 frames draw contact. Contact on 59 and 60 is scored on 60 and 61. The frog is never drawn in the goal, and is in exactly one lane on every frame |
| The contact decoder (lit pixels of P0 and P1 on one line, with `NUSIZ1`'s copies at 16, 32 or 64) | It predicts every rise of the right digit, and no other change, over 2000 `ALT` frames and 2000 frames of a mixed script, with 0 disagreements. With copies ignored, it disagrees 162 times in 2000 `ALT` frames, the first on frame 57 |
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
| `lda #0` / `sta frog_held` inserted in the hits rule, before `jmp .hit0Done` | with up held, the frog is in lane 8 again on frame 28, and is squashed every frame |
| The hits rule's `bpl .hit0NoContact` becomes `bmi` | idle, the right digit reads 1 on frame 0. Predicted: frame 1 |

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
| `packages/parser/test/format.test.ts` | 1 | a round-trip case (added) |
| `packages/cli/test/cli.test.ts` | 1 | the README's two commands (added) |
| `packages/emulator/test/support/lanes-shown.ts` | 2 | the trace decoder (create) |
| `packages/emulator/test/frog-crossing-behaviour.test.ts` | 2 | the example, played (create) |
| `examples/frog-crossing/README.md` | 3 | the design note SPEC §9 asks for (create) |
| `README.md`, `docs/SPEC.md` §9 and §10, `docs/testing.md`, `docs/running-in-stella.md`, `docs/session-logs/<the day E runs>.md` | 3, 4 | docs |

`.github/workflows/ci.yml` needs **no edit**. `rom-fingerprints` builds every entry in `CASES`. `dasm-parity` runs `tools/compiled-asm.ts`, which writes every entry in `COMPILED_SCENES`, and assembles each file it wrote.

---

### Task 1: The example, in every inventory

**Files:** create `examples/frog-crossing/frog-crossing.p1`. Modify `tools/compiled-asm.ts`, `tools/rom-manifest.ts`, `tests/goldens/roms.sha256`, `packages/parser/test/format.test.ts` and `packages/cli/test/cli.test.ts`. The same-assembly test is Task 2's file.

**Interfaces:**
- Produces `COMPILED_SCENES` entries `compiled-frog-crossing` and `compiled-frog-crossing.static`, both with `p1: 'examples/frog-crossing/frog-crossing.p1'`.
- Produces `CASES` entries `frog-crossing.bin` and `frog-crossing.static.bin`, both with `example: 'examples/frog-crossing'`.

**Steps:**
- [ ] Create the `.p1`. Its body, from `game "Frog Crossing"` on, is the surface fixture's, byte for byte. Its header comment says three things:
  - it is the lane-crossing design's whole example;
  - `tests/fixtures/p1/frog-crossing-surface.p1` is the same program, kept as a fixture;
  - `frog-crossing-behaviour.test.ts` holds the two to the same assembly.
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
    - when they have a gap, or sit at two pixels;
    - when a HUD glyph matches no digit.
  - `contact` is true when a lit P0 pixel and a lit P1 pixel share a line. P1's copies are taken from that line's `NUSIZ1` through `laneRows`: 0 → [0], 1 → [0, 16], 2 → [0, 32], 3 → [0, 16, 32], 4 → [0, 64], 6 → [0, 32, 64], mod 160. Any other value throws.
  - `contactIgnoringCopies(frame): boolean`, the same with copies at [0]. It exists only for T4's decoder check.

**The script** (`ScriptPhase[]`, each phase with its `note`):
- `ALT` is 250 × (1 frame up, 1 frame centred): 500 frames.
- `play(phases, patch?)` builds the example, optionally patches its emitted source, assembles it, settles 2 frames, and runs each frame traced with `expandScript`'s SWCHA.
  - On every frame it asserts 262 lines, and that `shownLanes`'s frog pixel equals `machine.tia.objects.p0`. This is rally's decoder check against the machine's own beam model.
  - It returns `LanesShown[]`.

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
  - **Known-positive:** the example's text with lane 5's `speed 3` changed to `speed 2` compiles to assembly that differs. Measured: the first differing line is line 176, `; lane 5's traffic, right at speed 3`, which becomes `speed 2`.
- [ ] **T1, "draws the frog whole, in exactly one lane, at the pixel the machine holds, on every frame"**. It runs through `play(ALT)`.
  - **Known-positive:** take a copy of frame 0's writes. Insert a `GRP0` write of `$FF` directly after the kernel's own `GRP0` write on frame line 130 (lane 4), with the same line, clock and pixel. A write placed before the kernel's own would be overwritten, and nothing would fail.
  - `shownLanes` must throw, naming two lanes. Measured: `drawn()` then reports frog rows in lanes 4 and 9, lane 4's on line 130.
- [ ] **T2, "every car steps by its own speed, its own way, wrapping at 160, in its colour and copies"**, on every frame of `ALT`.
  - Each car's pixel is `((x₀ ± speed × (i + 2)) mod 160 + 3) mod 160`.
  - Every lane wraps at least once in the 500 frames. Count a frame-to-frame jump of more than 100 pixels as a wrap.
  - The colour and `NUSIZ1` are the table's.
  - **Known-positive:** lane 5's `adc #3` becomes `adc #2`. The test names lane 5 on frame 0: 87, where 89 is expected.
- [ ] **T3, "a fresh up from lane 1 crosses: the left digit rises and the frog is drawn at the start, never in the goal"**.
  - The first assertion pins the crossing frames, `[16, 50, 138, 174, 210, 298, 334, 370, 458, 494]`.
  - On each of them, the frame before drew the frog in lane 1, and this frame draws it in the start at pixel 79.
  - The left digit changes on no other frame, and no frame draws the frog in lane 0.
  - **Known-positive:** remove the goal rule's return. The test names lane 0 on frame 16.
- [ ] **T4, "every contact drawn is scored once, on the next frame, and nothing else is"**.
  - On every frame i ≥ 1, `(right(i) − right(i − 1) + 10) mod 10` is `contact(i − 1) ? 1 : 0`.
  - The first assertion pins the first squash at frame 23, and 59 contact frames.
  - It asserts that frames 59 and 60 both drew contact (Review Focus 1).
  - **Known-positive:** set the flag after the return. The test names frame 61.
  - **Decoder check:** `contactIgnoringCopies` disagrees with the score, first on frame 57 (Review Focus 2). This proves the copies path is exercised, not the ROM.
- [ ] **T5, "both counters wrap from 9 to 0 on screen"**. The right digit reads 9 on frame 77 and 0 on 78. The left reads 9 on 493 and 0 on 494.
  - **Known-positive:** `cmp #11` in the goal rule. `shownLanes` throws on the unreadable glyph, so `play(ALT, patch)` never returns. Write it as an expected throw whose message names frame 494.
- [ ] **T6, "a stick held up from frame 0 hops once, and holding it through the squash does not hop again"**.
  - Up is held for 60 frames. The frog is in lane 8 on frames 0 to 27 and at the start on frames 28 to 59.
  - The right digit is 0 through frame 27 and 1 from frame 28.
  - **Known-positive:** `lda #0` / `sta frog_held` inserted between the hits rule's `sta frog_lane` and `jmp .hit0Done`. Measured: the frog is drawn in lane 8 on frame 28, where the start is expected, and is squashed on every frame from then on.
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
  - §10's tree: `frog-crossing/` with `frog-crossing.p1` and `reference/`, marked **(exists)**.
  - §9's row says the example demonstrates "object priority", which it does not. Replace it with "a `lanes` block, one player object reused for all traffic, hops", **unless the coordinator objects** (open decision 4).
- [ ] **`docs/testing.md`**:
  - a row for `frog-crossing-behaviour.test.ts`;
  - the rows of `format.test.ts`, `cli.test.ts` and `dasm-parity.test.ts`, whose "17 today" becomes 19;
  - the Goldens paragraph and the CI table's `rom-fingerprints` line, which name only tank-arena and rally;
  - only the emulator, parser, assembler and CLI tables, the Goldens paragraph and the CI table. Phase F edits the Playtester table. Leave the count line alone.
- [ ] **`docs/running-in-stella.md`**: one line, `sh scripts/stella.sh examples/frog-crossing`.
- [ ] **The Stella preparation.** Build both ROMs into this worktree's `build/` (git-ignored) and confirm their SHA-256 against the manifest:
  - `npx tsx packages/cli/src/main.ts build examples/frog-crossing` writes `build/frog-crossing.bin`, `45b267e1…`;
  - `npx tsx packages/cli/src/main.ts build --static examples/frog-crossing -o build/frog-crossing.static.bin` writes `9f7de4ea…`.

  Write the checklist below into the PR body and the session log, under the heading **"Stella review: not yet done by the user"**. Use the worktree's absolute paths and the two hashes.
- [ ] **Session log** (`docs/session-logs/<the day E runs>.md`):
  - the decisions;
  - Decision 4's HMOVE measurements;
  - every prediction a measurement contradicted, with both recorded. The planner's `bmi` known-positive is one: it predicted frame 1, and frame 0 was measured;
  - the checklist.

  **Do not** mark phase E done anywhere. The design's phase table is not edited.
- [ ] Run `npm run check` and `npm run rom-manifest`.
  - Push with `rtk proxy git push -u origin lane-crossing-phase-e`, and check that `git rev-parse HEAD origin/lane-crossing-phase-e` prints two equal hashes.
  - Open the PR. Its **Changes to existing tests** lists the added cases in `format.test.ts` and `cli.test.ts`, and says that no existing line of either changed. If any existing line changed, list it and ask for the test audit.
  - The PR is ready for review, and for the user's review in Stella.

## The Stella review, prepared

**Coordinator's stills.** Take them through `scripts/stella-shot.ps1`, with no stick input. Judge them by bands and colours, never by a sprite column read off a screenshot, which is `tools/lanes-stella.ts`'s rule. A capture whose window is not about 1220 × 949 has failed.

1. **`frog-crossing.static.bin`.** The cars do not move. It should show:
   - "0 0" in white on black;
   - a grass goal, then eight dark-grey lanes, each with a black line above it;
   - a grass start, one line taller, with a green frog near the middle;
   - cars in red, yellow (two, close), blue (two, medium), red, yellow, blue (three, medium), red and yellow (two, wide), stepping 20 pixels right in each lane down the screen.
2. **`frog-crossing.bin`**, with `-Extra @("-plr.stats","1")`. The overlay reads **262** and does not change. The frog is at the start, and the score is 0 0.

**The user's checklist.** The user plays `frog-crossing.bin`, by `sh scripts/stella.sh examples/frog-crossing` from the branch or by its absolute path. Press Alt + L once, and leave the overlay on.

- [ ] The overlay reads 262 throughout, and the picture never rolls.
- [ ] A tap of up moves the frog one lane. Holding up moves it one lane only. Release and press again to hop again.
- [ ] Left and right move it a frog's width. It stops at both sides of the screen.
- [ ] Reaching the top adds 1 to the left digit, and the frog appears back at the bottom without being seen in the goal.
- [ ] Touching a car adds 1 to the right digit and sends the frog to the bottom. Holding up through that does not hop again.
- [ ] Cars leave one edge and come back at the other, and copies are seen on both edges at once.
- [ ] Both digits go from 9 to 0.
- [ ] Nothing flickers, and no lane, frog or car is torn or doubled.

**Questions of judgement, kept apart from the checks:**
- Is the traffic fair? The design's open risk is wide or fast lanes.
- Is a squash clear enough, when the frog simply reappears?
- Are the colours readable on the user's display?
- Does the game read as its own, and not as a copy of a commercial game?

The user's answers are recorded by the coordinator. This plan claims none of them.

## Open decisions (for the coordinator or the user)

1. **The example is the design's program verbatim** (Decision 1), not a variant. The recommendation is verbatim.
2. **Whether the implementation PR merges before or after the user has played it.** Rally's phase E merged with its Stella review done. The coordinator decides.
3. **A change the review asks for**, such as a speed, the number of lanes or a colour, changes the example and, through the same-assembly contract, the surface fixture. That moves phase D's pinned values, two manifest pairs and F's corpus. The recommendation is a follow-up branch after E, not an edit inside E.
4. **SPEC §9's row**, "object priority" replaced by what the example shows. This is a wording change to the specification, applied by default unless the coordinator objects.
5. **Duplicate hashes in the manifest** (Decision 3). The recommendation is to keep both pairs.

## Overlap with phase F

F plays `tests/fixtures/p1/frog-crossing-surface.p1` and touches nothing in `packages/emulator`, `tools/`, `tests/goldens` or `examples/` (planner-f, 2026-12-21). Both plans touch:
- `docs/testing.md`: E edits the emulator, parser, assembler and CLI rows, the Goldens paragraph and the CI table; F edits the Playtester table.
- `docs/SPEC.md`: E edits §9 and §10; F edits §4.4.
- the session log of the day both run;
- the design. E does not edit it; F edits its phase table, row F.

Whichever merges second merges `main` in. F's corpus rests on E's same-assembly test (Decision 2): if a change ever separates the example from the fixture, F's README and corpus must follow.

## Out of scope

- The playtester's interpreter, plans and variants (F).
- The golden and the simulated player (G).
- Walking, lives, an ending, sound, a second player.
- Any change to the compiler or the runtime. If a task seems to need one, stop and report.
