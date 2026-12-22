# Lane crossing phase D: the lanes rules, lowered

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a full `p1 build` of a lanes game plays.
- Traffic moves at speed 1 to 3 and wraps at 160.
- The crosser hops lane to lane and 8 pixels sideways, once per press.
- `returns` puts it back, and `reaches` fires once, on the hop frame.
- Every rule fits vertical blank and overscan, and every frame is 262 lines.

**Architecture:**
- Each lanes form gets a lowering in `packages/compiler/src/rules.ts`, beside rally's. Each fragment ends on its own `sta WSYNC`, so `ruleLines`, `E706` and `E705` charge and gate it exactly as they do rally's rules.
- `build.ts`'s `lowerRules` wires them in and narrows `E708` to the contexts that still have no lowering.
- Nothing in the visible region changes:
  - the lane kernel already reads `frog_lane`, `frog_x` and `traffic_x_<i>` from RAM;
  - phase D only writes those bytes, in vertical blank and overscan.

**Tech Stack:** TypeScript, vitest, our assembler and emulator, DASM in CI.

**Spec:** [`docs/superpowers/specs/2026-12-19-lane-crossing-design.md`](../specs/2026-12-19-lane-crossing-design.md), "What the new forms mean", "How it maps to the hardware" and row D of "The work, in phases". Read it with:
- [phase A's plan](2026-12-20-lane-crossing-phase-a.md), its "Notes for phase D" and the shared-state table;
- [phase C's plan](2026-12-20-lane-crossing-phase-c.md), whose Global Constraints still hold;
- `docs/session-logs/2026-12-20.md`, "Phase A, as merged" and phase C's entry.

**Branch `lane-crossing-phase-d` from `origin/main` at `72819f1` or later** (phase C merged as #53). Run `npm install` in the fresh worktree before anything else (phase C, Global Constraints).

## Global Constraints

- **Order in a frame** (design, verbatim): "traffic, then hops, then `reaches`, then the picture, then `hits`."
  - `every frame` actions run in the order written, then `touches`, then `reaches`, all in vertical blank.
  - `hits` runs in overscan.
- **Traffic** (design): `speed` is 1, 2 or 3. "Traffic wraps: a car leaving one edge appears at the other." x is 0 to 159.
- **Hops** (design, verbatim):
  - "Up and down move one lane. Left and right move 8 pixels, within x 0 to 149. One press is one hop."
  - "After a hop, the stick must be fully centred before the next one."
  - "A hop that would leave the lanes or the sides does nothing, and still uses up the press."
  - "The game starts as if the stick were held, so a stick held at power-on does not hop."
  - "If two directions are pressed together, up or down wins."
- **`reaches`** (design): "runs once, on the frame a hop takes the crosser into that lane, before the picture is drawn … Being put somewhere by `returns` is not reaching it."
- **`returns`** (design): "puts the crosser back at the lane and x it was declared with … It does not release the stick." A `hits` rule that returns the crosser "leaves its contact flag clear".
- **Crosser state is computed after every rule** (the coordinator's ruling, 2026-12-21, from C2). Every lane pointer, and every crosser-dependent value the kernel uses, is computed after all rule code in that frame.
  - This covers `lanePtr0` and `lanePtr1`, `COLUP0`, the crosser's `PosObjectX`, and every read of `<crosser>_lane`, `<crosser>_x` or `traffic_x_<i>`.
  - **Phase C's HUD path already satisfies it** (*inferred* from the code; Task 4 makes it *observed*):
    - `laneCleanup` (`packages/runtime/src/lanes.ts`) writes constants only.
    - `frog_x` is read in `emitLaneEntry`, after the HUD.
    - `frog_lane` is read by each lane's setup in `emitLane`, and `traffic_x_<i>` by each boundary in `emitLaneBoundary`. Both are in the visible region.
    - `emitFrame`'s setup is `[...cleanup, ...rules.blank, ...glyphs.code, ...setup]`, so the rules run before anything after the clean-up.
- **Byte identity.** Every line in `tests/goldens/roms.sha256` that is on `main` when this branch is cut stays as it is. That includes `tank-arena`, `rally`, every lanes `--static` ROM and `hits-only.bin`.
  - Phase D adds lines and changes none.
  - Run `npm run rom-manifest` before `npm run rom-manifest -- --write`, and review the diff.
- **Predictions first.** Every test is committed, with its expected values written in, before the code that makes it pass.
- **Independent reading.** Expected values come from the `.p1`'s own literals and the design's words, through `support/lane-model.ts` (Task 1). Never from the emitted source, the IR, or a constant the lowering uses.
- **Never skip, focus or delete a test.** Do not hand-edit the count line in `docs/testing.md`.
- **Phase D does not touch `packages/playtest`.** The interpreter is phase F's, written from the design by someone else. Nor does it touch `examples/frog-crossing/`, except to read `reference/lanes.asm`.
- **Phase D edits neither `layout.ts`, `ledger.ts`, nor either `lanes.ts`.** If a task seems to need one, stop and report it: those files are C2's.

## Review Focus

1. **A stick that moves from one direction to another without passing through the centre.** Up, then up+left, then left is one hop. Up, then down, is one hop. Task 2.
2. **A refused hop.** At the top lane, the bottom lane, x below 8, or x above 141, nothing moves, and the press is used. The next press hops only after the stick is centred. Task 2.
3. **The goal is not reached twice.**
   - In a variant whose `reaches goal` does not return, a sideways hop inside the goal, or a refused up, does not fire it again.
   - Nor does standing in the goal.
   - A `reaches start` rule does not fire when `returns` puts the crosser there.
   - Task 3.
4. **A squash on the frame straight after a return is counted.** The frog is squashed in lane 8. It returns to the start. The next frame, a fresh up hops it back into the same car, which is still there. Task 3.
5. **Every car x from 0 to 159, at every speed, both ways.** Neither fixture has a car moving left at speed 3. A speed-2 car from an even x never visits an odd one. So the sweep stages every x, and is not left to the fixtures. Task 1.

## Decisions this plan makes (the design leaves them open)

1. **One fragment, and one line, per traffic lane.** This is the design's "8 for traffic". Packing three lanes a line would save lines, and nothing needs them.
2. **A hop is three fragments**, each ending on `sta WSYNC`:
   - the gate, which reads `SWCHA` once and settles the held flag;
   - the vertical hop;
   - the sideways hop.

   The stick's bits travel between them in Y, which `sta WSYNC` does not change. Up or down sets Y to `$FF`, so the sideways fragment does nothing on a diagonal.
   - `cycleCost` sums every arm of a fragment's text, so one fragment would be charged about 150 cycles (`E706`).
   - A test holds the three fragments adjacent, with no other write to Y between them.
3. **`reaches` reads a scratch byte, `hopArrived`, not `<crosser>_lane`.**
   - A lane compare would fire again on a sideways hop inside the goal. It would also fire every frame in a goal that does not return. And it would fire when `returns` put the crosser in the lane.
   - `hopArrived` holds the lane a vertical hop entered this frame, **plus one**, and 0 for none. RAM is cleared to 0 at reset, and lane 0 is the goal, so 0 must mean "none". No reset write is needed.
   - The gate writes 0 to it every frame, and a vertical hop writes the new lane + 1. `returns` never touches it.
   - It is allocated in `allocateGameRam`, **appended after `LANE_POINTERS`**, if and only if the game has a `reaches` rule. So `p1 check`'s map and the build agree, and no existing address moves.
   - It is never in `game.variables`. The playtester compares every one of those, and this byte is the lowering's, not the language's.
4. **`returns` writes the crosser's x and lane, and nothing else.**
   - In a `hits` rule whose actions include a return, `lowerCollision` omits the `lda #1 / sta <debounce>` after the actions. That path runs only when the flag was 0, so it stays 0.
   - In a `reaches` rule, the next overscan clears the flag anyway, because the start lane has no traffic (`E233`). So no write is needed there.
5. **`E708` still refuses these** (narrowed, with a new hint):
   - any lanes form (`traffic moves`, `hops`, `returns`, or a `reaches` rule) in a game whose `scene.lanes` is null. The checker never lets one through. A hand-built IR can, and `build.test.ts`'s seven tank-arena rows do exactly that. A lowering that emitted `[]` there would be the silent drop those rows exist to catch, so all seven rows keep their assertions;
   - `hops` and `traffic moves` inside any `when` rule;
   - `returns` in `every frame`. No game in the design needs it, and a rule that undoes every hop is more likely a mistake;
   - a second `hops` rule for the crosser. One press is one hop, and two rules would read the stick twice.

   Two `traffic moves` rules are allowed. They move each car twice a frame, which is what they say.
6. **The hop reads the control its own rule names.** The crosser's `controls` attribute is not read by the lowering, as with an actor's `moves with`. Phase A's plan left this open. A control that is not a joystick is `E702`, reused from `lowerMove`.
7. **Opposite bits together, which no joystick can produce:** up beats down, and left beats right.
8. **`CycleBudget` gains `lines`** (Task 1): vertical blank's charged lines, which are clean-up, positioning, rules and glyph lines. **`BuildResult` gains `overscanLines`** (Task 3). Tests read the charged lines from these, not from the emitted text. No existing test compares a budget with `toEqual`.
   - **What charges what.** Every rule fragment is charged by `ruleLines`, one line per `sta WSYNC`, and gated by `E706`, which allows at most 76 cycles a fragment. Vertical blank's lines are then gated by `checkBudget`'s `E705`, which allows at most 36. Overscan's lines are gated by `build()`'s own `E705`, which allows fewer than 30.
   - The visible region's line ledger (`ledger.ts`, 192 lines) gains no row and changes no row. The rules run only in blank.
9. **The split with E and F.**
   - **D:** the lowering, its cycle pins, and emulator tests on fixtures and in-test variants. They may read and write RAM, as `rally-rules.test.ts` does.
   - **E:** `examples/frog-crossing/frog-crossing.p1` and its README, and behaviour tests from joystick scripts that read the trace only, as `rally-behaviour.test.ts` does. Also the example in `CASES`, and the Stella review with the user.
   - **F:** the playtester's interpreter, input plans and variants.

## The fragments, derived (predictions)

Costs are `cycleCost`'s worst case:
- an immediate or implied instruction is 2;
- a zero-page load or store is 3;
- `lda SWCHA` is 4;
- a branch is 4, charged as taken and crossing a page;
- `jmp` is 3, `inc`/`dec` on zero page is 5, and `sta WSYNC` is 3.

The longest real path P is the most cycles any input can take before the `sta WSYNC`, with no page crossed.

The predicted WSYNC clock is (P + 2) × 3. It uses phase C's measured rule: a store that completes on cycle c lands at clock (c − 1) × 3. That offset was measured on a kernel line, not after a vertical-blank `WSYNC`, so Task 1's first measurement fixes it. If it differs, both are recorded. Never tune it.

| Fragment (the reference `.p1`) | Lines charged | Worst case | P | Predicted clock |
|---|---|---|---|---|
| Traffic, right: `lda x / clc / adc #s / cmp #160 / bcc / sbc #160 / sta x` | 1 | **21** | 16 (wrap) | 54 |
| Traffic, left: `lda x / sec / sbc #s / bcs / adc #160 / sta x` | 1 | **19** | 14 (wrap) | 48 |
| Hop gate. Writes 0 to `hopArrived`. Reads `SWCHA`, then `ora` with the other joystick's bits and `cmp #$FF`. Centred writes held 0. Held writes Y = `$FF`. A fresh press writes held 1. Ends `tay` | 1 | **49** (44 without `hopArrived`) | 29 (fresh press) | 93 |
| Vertical hop. Up: `ldx lane / beq` (top), `stx hopArrived` (old lane = new + 1), `dex / stx lane`. Down: `cpx #last / bcs`, `inx / stx lane / inx / stx hopArrived`. Each sets `ldy #$FF` | 1 | **60** (52 without) | 32 (down, moved) | 102 |
| Sideways hop. Left: `cmp #8 / bcc / sbc #8`. Right: `cmp #142 / bcs / adc #8` | 1 | **50** | 25 (right, moved) | 81 |
| `returns` (an action, no `WSYNC`): `lda #x / sta x / lda #lane / sta lane` | 0 | **10** | 10 | — |
| `when frog reaches goal` with `score p0 += 1` and `returns`: `lda hopArrived / cmp #1 / bne`, the actions, then `sta WSYNC` | 1 | **40** | 33 | 105 |
| `when frog hits traffic` with `score p1 += 1`, `returns`, `CXCLR` and no flag set (overscan) | 1 | **56** (`hits-only.p1`'s is 51 today, and stays 51) | 42 | measured only: overscan's first line starts after the `VBLANK` write |

**The hop, exactly as costed** (joystick 1, last lane 9, with `hopArrived`). The pins above are sums of this text. It is pasted because the signature and tests do not determine it. A different sequence that is also correct would turn the pin red. So a change here re-derives the pin, P and the clock in the same commit, and never edits a pin alone. Lines marked `[a]` exist only with `hopArrived`. Joystick 2 uses `ora #$F0` and the masks `$01`, `$02`, `$04` and `$08`.

```asm
; frog hops with joystick1 within road      -- the gate: 49
    lda #0                  ; [a]
    sta hopArrived          ; [a] no lane entered yet this frame
    lda SWCHA
    ora #$0F                ; only joystick1's bits count; a released bit is 1
    cmp #$FF
    bne .hp0Pressed
    ldx #0
    stx frog_held           ; centred: the next press hops
    beq .hp0Gate            ; always
.hp0Pressed
    ldx frog_held
    beq .hp0Fresh
    lda #$FF                ; held since the last press: no hop this frame
    bne .hp0Gate            ; always
.hp0Fresh
    ldx #1
    stx frog_held           ; the press is used, hop or not
.hp0Gate
    tay                     ; Y carries the stick to the next two fragments
    sta WSYNC
;                                           -- vertical: 60
    tya
    and #$10                ; up
    bne .hp0Down
    ldy #$FF                ; up or down wins: no sideways hop
    ldx frog_lane
    beq .hp0VDone           ; the top lane: nothing, and the press is used
    stx hopArrived          ; [a] the old lane is the new lane + 1
    dex
    stx frog_lane
    jmp .hp0VDone
.hp0Down
    tya
    and #$20                ; down
    bne .hp0VDone
    ldy #$FF
    ldx frog_lane
    cpx #9                  ; the last lane
    bcs .hp0VDone
    inx
    stx frog_lane
    inx                     ; [a]
    stx hopArrived          ; [a] the new lane + 1
.hp0VDone
    sta WSYNC
;                                           -- sideways: 50
    tya
    and #$40                ; left
    bne .hp0Right
    lda frog_x
    cmp #8
    bcc .hp0HDone           ; x - 8 would leave the screen
    sbc #8                  ; carry is set
    sta frog_x
    jmp .hp0HDone
.hp0Right
    tya
    and #$80                ; right
    bne .hp0HDone
    lda frog_x
    cmp #142
    bcs .hp0HDone           ; x + 8 would pass 149
    adc #8                  ; carry is clear
    sta frog_x
.hp0HDone
    sta WSYNC
```

**Vertical blank, in lines** (`budget.lines`):

| Scene | Clean-up | Positioning | Traffic | Hops | `reaches` | Total of 36 |
|---|---|---|---|---|---|---|
| `frog-crossing-reference.p1` (7 traffic lanes) | 1 | 5 | 7 | 3 | 1 | **17** |
| `frog-crossing-surface.p1`, the design's example (8 traffic lanes) | 1 | 5 | 8 | 3 | 1 | **18** |

The design derived 18 or 19, without the clean-up line that phase C added and with 4 or 5 for hops. Overscan is **1** line of 30 in both scenes.

**Vertical blank, in cycles.** `budget.available` is 2812 − 6 × 76 = **2356**, the same in the static and the full build. The full build's `budget.spent` exceeds the static build's by exactly the rules:
- the reference: 141 + 159 + 40 = **340**;
- the design's example: 160 + 159 + 40 = **359**.

**`E705` is reachable.**
- The scene: one score, a 1-row sprite, and N traffic lanes between a goal and a start, every lane shared, with `hops` and no `reaches`.
- Its vertical blank: 1 + `positionLines(1)` = 2, plus N + 3, so 1 + 2 + N + 3.
- At N = 30 that is 36 lines, and it builds. At N = 31 it is 37, which is `E705`. The message reads `the frame's rules need 34 scanlines on top of positioning's 3`.
- The ledger with one score: 192 − 12 − 3 − 2N lines for N + 2 lanes. At N = 31 that is 115 lines for 33 lanes, so 3 each, against the 2 a 1-row sprite needs.

## How each rule is held to an independent reading

| Rule | The model (from the `.p1` text and the design, in `lane-model.ts`) | The picture |
|---|---|---|
| `traffic moves` | `carAfter`: (x ± speed × n) mod 160, from each `lane` line's own literals (`readLanes`) | `lanes.asm` run on the model's x, through `compareLaneFrames` (Tasks 2 and 4) |
| `hops` | `hop()`, written from the design's five bullets, and hand-written tables beside it | the same, on the model's lane and x |
| `reaches`, `returns` | the design's sentences, as expected scores and positions written into each test | the frog's lanes counted from `GRP0` in the trace (Task 4) |
| the contact flag | the review's case, as a frame script | the frog's lane read from the trace |

Phase F's interpreter becomes the second, whole-game reading. It is written without this plan's lowering.

## Known-positives

Each one is the emitted source patched, then reassembled. Each test first asserts that its patch matched exactly once.

| Fault | Caught by | Task |
|---|---|---|
| A right wrap one frame late (`cmp #161`) | the 400-frame model check, naming lane 1 at x 160 | 1 |
| A left wrap one pixel off (`adc #161`) | the 960-frame sweep | 1 |
| A fragment one cycle past its line (29 `nop`s on the wrap path, or 21 on the down hop) | the 262-line checks, naming only the frames that take that path | 1, 2 |
| A branch that skips a `WSYNC` | the fragment-branch test, on a hand-written list | 1 |
| A hop that skips its debounce (`ldx #0`) | "held up for 20 frames hops once" | 2 |
| A stick held at power-on that hops (held starts at 0) | the power-on test | 2 |
| A diagonal that moves both ways (no `ldy #$FF`) | Review Focus 1 | 2 |
| `reaches` firing twice (`hopArrived` not reset) | "standing in the goal scores once" | 3 |
| `reaches` read from the lane (`lda frog_lane`), patched into each rule in turn | the sideways hop in the goal; `reaches start` after a return | 3 |
| The flag set after a return | Review Focus 4: the squash on the next frame | 3 |
| `returns` that releases the stick | "holding up through a squash" | 3 |
| Lane 0's crosser pointer taken before the rules (the C2 hazard) | both halves of the invariant | 4 |

## File structure

| File | Responsibility |
|---|---|
| `packages/compiler/src/rules.ts` | `lowerTraffic`, `lowerHop`, `lowerReturn`, `lowerReaches`; `lowerCollision` gains `endsContact` |
| `packages/compiler/src/build.ts` | `lowerRules`' cases and the narrowed `E708`; `hopArrived` in `allocateGameRam`; `CycleBudget.lines`; `BuildResult.overscanLines` |
| `packages/compiler/test/rules.test.ts`, `build.test.ts`, `budget.test.ts` | pins, refusals, and the fragment-branch test |
| `packages/emulator/test/support/lane-model.ts` | the independent model, from the `.p1` text and the design |
| `packages/emulator/test/support/lane-play.ts` | `LanePlay`: build a variant, stage RAM, drive the stick, read RAM and trace |
| `packages/emulator/test/lanes-rules.test.ts` | traffic, hops, `reaches`, `returns`, the contact flag, and the frame-length sweeps |
| `packages/emulator/test/lanes-game.test.ts` | full builds against `lanes.asm`, the crosser-state invariant, `E705` |
| `packages/cli/test/cli.test.ts` | the full build of the design's example |
| `tools/compiled-asm.ts`, `tools/rom-manifest.ts`, `tests/goldens/roms.sha256` | full builds of the reference and surface `.p1`s |
| `docs/SPEC.md`, `docs/testing.md`, `docs/kernel-measurements.md`, `docs/session-logs/<date>.md` | Task 5 |

## Files phase C2 also edits (for sequencing)

| File | C2 | D |
|---|---|---|
| `packages/compiler/src/build.ts` | vertical-blank order: lane 0's pointer setup and `COLUP0` move to `lead`, after the rules and the crosser's `PosObjectX` | `lowerRules`, `allocateGameRam`, `checkBudget`'s `lines`, `BuildResult` |
| `tools/compiled-asm.ts` | `no-hud.p1` moves from `REFUSED_SCENES` to `COMPILED_SCENES` | full builds of two fixtures added |
| `tools/rom-manifest.ts`, `tests/goldens/roms.sha256` | `no-hud` line(s) | two full-build lines |
| `docs/SPEC.md` | §4.4 lanes paragraph, §13 (`E518` removed), "The picture" | §4.3 order, §4.4 lanes paragraph, §13 (`E708` narrowed) |
| `docs/testing.md`, `docs/kernel-measurements.md` | rows | rows |

**Recommended order:** C2 merges first.
- D's Tasks 1 to 3 touch `rules.ts`, `build.ts`'s `lowerRules` and new test files. They can be built in parallel with C2.
- Before Task 4, merge `main` with C2 in. Task 4 then runs the invariant test on `no-hud.p1` too, as a full build, and predicts its vertical blank:
  - clean-up 1, the crosser's `positionLines(1)` = 2, traffic 7, hops 3 and `reaches` 1, which is **14 lines**;
  - this holds if C2's `lead` adds no line. Re-derive it from C2's merged code first.
- Whichever merges second runs `npm run rom-manifest -- --write` and checks that its own lines are the only change.
- If D merges first instead, C2 must add the no-HUD invariant test. Tell the coordinator.

---

### Task 1: Traffic moves and wraps

**Files:** modify `rules.ts` and `build.ts`. Create `support/lane-model.ts`, `support/lane-play.ts` and `lanes-rules.test.ts`. Modify `rules.test.ts` and `build.test.ts`.

**Interfaces:**
- Produces, in `rules.ts`: `lowerTraffic(lanes: LanesIr, label: string): string[]`. It emits one fragment per lane with traffic, top down, each ending `sta WSYNC`, each commented with the lane's index, direction and speed.
- Produces, in `support/lane-model.ts`. It imports nothing from `@player1dsl/compiler`, `@player1dsl/parser` or `@player1dsl/runtime`, and a test holds that:
  - `readLanes(text: string): ModelLane[]`, with `ModelLane { index; traffic: { x; direction: 'left' | 'right'; speed } | null }`. It is read from the `.p1` text with its own regex, one per `lane` line in the `lanes` block.
  - `carAfter(x: number, traffic: { direction: 'left' | 'right'; speed: number }, frames: number): number`, which is (x ± speed × frames) mod 160, never negative. It takes its start x, because every test stages its own.
- Produces, in `build.ts`: `CycleBudget.lines: number` (Decision 8).
- `lowerRules` raises `E708` for any lanes form when `game.scene.lanes` is null (Decision 5), before it lowers anything.
- Produces, in `support/lane-play.ts`: `class LanePlay`. Its constructor takes `(text: string, options?: { settle?: number })`, where `settle` defaults to 2 idle frames. **The rules run during those frames**, so every test stages the RAM it counts from after settling. It has:
  - `read(name)` and `write(values)`, by the ROM's own symbols (as in `rally-rules.test.ts`'s `Run`);
  - `frame(stick?: Stick): FrameResult`, traced, with `Stick = { up?, down?, left?, right? }` on joystick 1. It records the frame's length;
  - `withRules(text, rules)`, which replaces everything from `\nevery frame:` to the end, after asserting that the section is there.

**Steps:**
- [ ] Write the failing tests, in this order.
  - **`rules.test.ts`:**
    - "a right-moving car's fragment costs 21 worst-case cycles, and a left-moving car's 19". Use `fragmentCosts` with the RAM's zero page, and pin both numbers exactly.
    - "one fragment per traffic lane, top down": 7 fragments for the reference's lanes.
    - "no branch or jump in lowered rule code leaves its fragment".
      - This covers each of `bcc bcs beq bne bmi bpl bvc bvs jmp`, listed by name: `bit` is not a branch.
      - The label each names must come after it, and before the next `sta WSYNC`.
      - It reads the output of every lowering function `rules.test.ts` already builds (moves, velocity, touches, collision), and each new one as its task adds it.
      - **Known-positive:** a hand-written list in which `bcc` names a label past a `sta WSYNC`. The test names it. So does a `jmp` there.
  - **`build.test.ts`:**
    - All seven rows of `build refuses the lanes rule forms with E708, until phase D` stay, assertions unchanged. They use tank-arena's IR, which has no lanes block, so each is now refused by Decision 5's first bullet.
    - Watch each go red with the null-lanes refusal deleted.
    - Rename the `describe` to `build refuses a lanes form with E708 where nothing lowers it`, and rewrite its comment to say why.
    - Add "the reference .p1 with only `traffic moves within road` builds, and its vertical blank is 13 lines": 1 + 5 + 7, read from `budget.lines`.
  - **`lanes-rules.test.ts`, "traffic":**
    - "readLanes finds 10 lanes and 7 with traffic in the reference .p1". This is the extraction guard.
    - "each car is where the model says, every frame for 400 frames". Use the reference with only `traffic moves`.
      - After settling, write each `traffic_x_<i>` back to its authored x.
      - Then, after frame n, `traffic_x_<i>` equals `carAfter(authored x, traffic, n)` for all 7 lanes.
      - 400 frames crosses 160 at every speed: lane 1 (right, speed 1, from 0) wraps on frame 160, and lane 2 (left, speed 1, from 20) on frame 21.
      - Assert that each lane wrapped at least once, so the test cannot pass on cars that never reach an edge.
    - "a car is drawn where its x says, on the frame it wraps". Use phase C's `laneRows` and `Objects` presence. The first pixel is (x + 3) mod 160 on the wrap frame and on the frames before and after.
    - **Review Focus 5:** "every x from 0 to 159, at speeds 1, 2 and 3, both ways, moves to (x ± s) mod 160 in one frame". It uses six variants of the reference, each giving lane 1 one speed and direction. Stage `traffic_x_1` = x, run one frame, and read. That is 960 frames.
    - "every frame of the 400 is 262 lines, 3/37/192/30".
- [ ] Known-positives. Each is the emitted source patched, reassembled and run. Assert first that the patch matched exactly once.
  - `cmp #160` changed to `cmp #161` in lane 1's fragment. The 400-frame test names lane 1 on the frame x would wrap (159 to 160). Record what that frame looks like: its length, and where the car is drawn.
  - `adc #160` changed to `adc #161` in the sweep's left, speed-1 variant. From x 0, 0 − 1 is 255 with the carry clear, and 255 + 161 is 160. So the sweep names lane 1, x 0: 160, not 159.
  - `nop`s added to lane 1's fragment, before its `sbc #160` (on the wrap path only). On the wrap path the store completes on cycle 19 + 2k.
    - **Predicted at k = 28:** cycle 75, clock 222, and the frame stays 262.
    - **At k = 29:** cycle 77, past 76. That frame alone is 263 lines, and the 262 check names it.
    - The stated margin of the wrap path is therefore 57 cycles. Both predictions use the offset measured in the next step; if it differs, re-derive k before running.
- [ ] **Measure the clock offset:** the `sta WSYNC` clock of lane 1's fragment on a wrap frame and on a non-wrap frame. Predicted: 54 and 51. Record both, and the offset they imply, in `kernel-measurements.md` before Task 2 uses it.
- [ ] Run `npx vitest run packages/compiler packages/emulator/test/lanes-rules.test.ts` and see each fail. Commit the tests. Implement `lowerTraffic`, and the `traffic` case of `lowerRules`' `every frame` switch. Run again, then `npm test` and `npm run rom-manifest` (no line changes). Commit.

### Task 2: Hops

**Files:** modify `rules.ts`, `build.ts`, `rules.test.ts`, `build.test.ts`, `lane-model.ts` and `lanes-rules.test.ts`.

**Interfaces:**
- Produces, in `rules.ts`:
  - `lowerHop(rule: HopRule, crosser: CrosserIr, lanes: number, arrived: string | null, label: string): string[]`;
  - `HOP_X_STEP = 8`, `HOP_X_MAX = 149`, exported for the build's docs and tests of the lowering only. The emulator tests use the model's own numbers.
  - Its three fragments, as derived in the table, with `.hp<i>` labels.
- Produces, in `lane-model.ts`:
  - `type HopState = { lane: number; x: number; held: 0 | 1 }`;
  - `hop(state: HopState, stick: Stick, lastLane: number): { state: HopState; entered: number | null }`.
  
  It is written from the design's bullets alone: up/down first, the refused hop using the press, 8 pixels, 0 to 149.
- `lowerRules` refuses a second `hops` rule with `E708`: `a second "hops" rule for "frog"`. Its hint: one press is one hop.

**Steps:**
- [ ] Write the failing tests.
  - **`rules.test.ts`:**
    - "the hop is three fragments, of 49, 60 and 50 worst-case cycles with hopArrived, and 44, 52 and 50 without".
    - "the hop's fragments are adjacent, and only they write Y between the gate's `tay` and the sideways fragment's `sta WSYNC`".
    - "joystick2's gate keeps the low nibble". The `ora` constant is `$F0`, and the masks are `$01`, `$02`, `$04` and `$08`.
    - "a hop with paddle1 is E702".
  - **`build.test.ts`:** add "a second hops rule is E708, naming it", and "a hop in a hits rule of the reference .p1 is E708". The second is the lanes-scene twin of the kept tank-arena row.
  - **`lanes-rules.test.ts`, "hops".** The variant is the reference with only `frog hops with joystick1 within road`. No traffic moves, there is no `reaches`, and no hits rule. Every expected value comes from `hop()`, and the tables below are written by hand as well. The test asserts both agree.
    - "held up for 20 frames from the start lane hops once: 9 → 8".
    - "up, centred, up, centred … nine times reaches lane 0, and a tenth up does nothing".
    - "down at lane 9 does nothing".
    - "left from 76, centred between: 68, 60, 52, 44, 36, 28, 20, 12, 4, then 4". "Right from 76: 84 … 148, then 148".
    - **Review Focus 2:**
      - At x 4: left (nothing), then right with no centre between (nothing, because the press is used), then centre, then right: 12.
      - The same at lane 0 with up, then left: nothing.
    - **Review Focus 1:**
      - Up, then up+left, then left, with no centre, is one hop: lane − 1, x unchanged.
      - Up then down is one hop.
      - Up+left from centre moves the lane and not x. Down+right likewise.
    - "a stick held from power-on does not hop". `LanePlay` with `settle: 0`, the stick up from the first `runFrame`, for 30 frames: `frog_lane` stays 9.
    - "after the hop, frog_held is 1 exactly when a direction is pressed". Check every frame of the runs above.
    - "the frog is drawn where the model says on every frame".
      - Compare each frame n of the full build with the **first** traced frame of a separate `runLaneCase` of `lanes.asm`. That run is staged at the model's lane and x after frame n, with the cars at their authored x.
      - Use `compareLaneFrames`.
      - Never compare against the reference's second frame: the reference does not move, so its frames do not advance with the build's.
    - **The sweep:** every one of the 16 values of joystick 1's nibble, with held 0 and 1, at lanes 0, 5 and 9 and x 4, 76 and 148. That is 288 single frames.
      - Each is 262 lines.
      - Lane, x and held after it equal `hop()`'s.
      - That covers a refused diagonal: up+left at lane 0, and down+right at lane 9.
- [ ] Known-positives, patched into the emitted source. Assert first that each patch matched once.
  - `ldx frog_held` in the gate replaced by `ldx #0`: the debounce skipped. "Held up for 20 frames" names more than one hop. This patch also turns the Review Focus 2 test red, and that is stated in a comment.
  - The reset's `frog_held` store changed from 1 to 0: "held from power-on" names a hop on frame 1.
  - The `ldy #$FF` in the up arm removed: "up+left" names x changing.
  - `nop`s after the first `inx` in the down arm, which runs only on a down hop that moves. The store completes on cycle 35 + 2k.
    - **Predicted at k = 20:** cycle 75, and still 262 lines.
    - **At k = 21:** cycle 77, so 263 lines on every sweep frame where a down hop moves, and only those.
    - There are 24 of them: the 4 nibbles with down pressed and up released, held 0, at lanes 0 and 5, at 3 values of x. The other 264 stay 262.
- [ ] Record each fragment's measured WSYNC clock, its maximum over the sweep, beside its P and predicted clock in `kernel-measurements.md`.
- [ ] Run and see them fail. Commit the tests. Implement `lowerHop`, the `hop` case of `every frame`, and the second-rule refusal. Run `npm test` and `npm run rom-manifest`. Commit.

### Task 3: `returns`, `reaches` and the contact flag

**Files:** modify `rules.ts`, `build.ts`, `rules.test.ts`, `build.test.ts`, `lane-model.ts` and `lanes-rules.test.ts`.

**Interfaces:**
- Produces, in `rules.ts`:
  - `lowerReturn(rule: ReturnRule, crosser: CrosserIr): string[]`, an action, with no `WSYNC`;
  - `lowerReaches(rule: WhenReachesIr, arrived: string, label: string, actions: readonly string[]): string[]`, which compares `#<lane + 1>`, and the caller adds the `WSYNC`;
  - `lowerCollision(rule, latch, label, actions, options?: { readonly endsContact?: boolean })`. With `endsContact`, it omits `lda #1 / sta <debounce>`. Without it, the output is byte for byte today's.
- In `build.ts`:
  - `rules.blank` is `[...moves, ...edges, ...reaches]`;
  - `conditional()` lowers `return`;
  - `hits` passes `endsContact: rule.actions.some((a) => a.kind === 'return')`;
  - `every frame` keeps `E708` for `return`;
  - `allocateGameRam` appends `hopArrived` after `LANE_POINTERS` when `game.reaches.length > 0`;
  - `BuildResult.overscanLines: number` (Decision 8), the overscan rule lines as charged;
  - `LANES_UNLOWERED` becomes: "`hops` and `traffic moves` run in `every frame`, and `returns` in a `when` rule".

**Steps:**
- [ ] Write the failing tests.
  - **`rules.test.ts`:**
    - "returns is 10 cycles and writes only frog_x and frog_lane".
    - "the reference's reaches rule is one fragment of 40 cycles".
    - "its hits rule, with the return, is 56, and hits-only's is still 51".
    - "lowerCollision without endsContact is unchanged". Use the rally surface's text, before and after.
  - **`build.test.ts`:**
    - The seven tank-arena rows stay as they are (Task 1).
    - Add "a return in every frame of the reference .p1 is E708, with the narrowed hint".
    - Add "the reference .p1 builds in full, with 17 vertical-blank lines and 1 overscan line".
    - Add "hopArrived is allocated after lanePtr1Hi when there is a reaches rule, and not otherwise. p1 check's RAM map lists it too".
  - **`lanes-rules.test.ts`, "reaches and returns":**
    - "a hop into the goal scores p0 once, and the frog is drawn at the start on that frame, never in the goal". Use the reference with traffic and hits rules removed. Stage lane 1 and x 76, then press up.
    - **Review Focus 3**, in a variant whose `reaches goal` only scores:
      - "standing in the goal for 30 frames scores once";
      - "a sideways hop in the goal, and a refused up, score nothing";
      - "a down hop out of the goal and back in scores again".
    - **Review Focus 3:** "p1 stays 0 through 5 goal crossings", because `returns` is not reaching.
      - The variant is the reference with its `traffic moves` and its hits rule removed: the hits rule scores p1 too. `when frog reaches start: score p1 += 1` is added after `reaches goal`.
      - **That the rule can fire at all:** in the same variant, a down hop from lane 8 into the start scores p1.
    - "a reaches rule with no hops rule never fires, over 60 frames" (`hopArrived` stays 0).
    - "holding up through a squash does not hop".
      - The frog is in lane 8, held from its last hop, and a car is staged to run into it.
      - The car hits it: p1 + 1, and the frog goes to lane 9.
      - Up is held for 20 more frames, and the frog stays at 9.
    - **Review Focus 4:**
      - "a squash on the frame straight after a return is counted".
      - Frame N: the frog is squashed in lane 8 with the stick centred. Read the score from RAM: overscan runs inside the same `runFrame`, so RAM already shows the frog at the start.
      - Frame N + 1: up. The frog hops into lane 8, the car is still there, and p1 rises again.
      - The picture of N + 1 shows the frog in lane 8, read from the trace.
    - "one contact while hopping from car to car". The variant's hits rule only scores, and nothing moves. Lanes 2 and 3 have cars at the frog's x. The frog hops 3 → 2 while touching, which is one score. **Known-positive:** with an empty lane between, it is two.
- [ ] Known-positives, patched into the emitted source:
  - The gate's write of 0 to `hopArrived` removed: "standing in the goal" names more than one score.
  - The goal rule's `lda hopArrived / cmp #1` replaced by `lda frog_lane / cmp #0`: the sideways hop in the goal names a second score.
  - Separately, the start rule's `lda hopArrived / cmp #10` replaced by `lda frog_lane / cmp #9`: "p1 stays 0 through 5 goal crossings" names p1 rising after a return.
  - `lda #1 / sta frog_traffic_hit` restored after the return in the hits rule: Review Focus 4 names the missed squash on frame N + 1.
  - `lda #0 / sta frog_held` added to `returns`: "holding up through a squash" names a hop.
- [ ] Run and see them fail. Commit the tests. Implement. Run `npm test` and `npm run rom-manifest`: no existing line changes, and `hits-only.bin` is unchanged. Commit.

### Task 4: The whole game, the crosser-state invariant, and the budget

**Files:** create `lanes-game.test.ts`. Modify `budget.test.ts` and `cli.test.ts`, plus `tools/compiled-asm.ts`, `tools/rom-manifest.ts` and `roms.sha256`. Merge `main` first (see "Files phase C2 also edits").

**Steps:**
- [ ] Write the failing tests.
  - **`budget.test.ts`:**
    - "the reference .p1's full build charges 17 lines and spends 340 cycles more than its static build, of 2356 available".
    - "the design's example charges 18 lines and 359 more".
    - "E705 at 31 traffic lanes, with its message, and 30 build at 36 lines". Build the scene in the test: one score and a 1-row sprite.
  - **`cli.test.ts`:** replace "p1 build refuses it with E708, naming the reaches rule" with "p1 build writes a 4096-byte ROM for the design's example": exit 0, no errors, 4096 bytes. Update the `describe` title and its comment, which say a full build refuses.
  - **`lanes-game.test.ts`:**
    - "a full build of the reference matches lanes.asm in all 44 cases, given the model's RAM".
      - The build's first traced frame is compared with the first traced frame of `lanes.asm`, through `compareLaneFrames`.
      - `lanes.asm` is staged with each car at `carAfter(case x, traffic, 1)`.
      - The stick is centred, so nothing hops.
      - The build's second frame is compared the same way, against a **separate** reference run staged at `carAfter(case x, traffic, 2)`. The reference never moves, so its own second frame is not the build's.
      - The second frame is compared only where the build's first frame left the P0/P1 latch clear, because a hit returns the frog. Assert that at least 30 cases qualify.
    - **The invariant, static half:** "in every lanes full build's source, no read of frog_lane, frog_x or traffic_x_<i>, and no store to lanePtr0 or lanePtr1, comes before the last line of the blank rules, except inside the rules".
    - **The invariant, frame half:** "a hop into the goal and out of it draws the frog in exactly one lane on every frame". Use the reference with a `reaches goal` that only scores. Script: lane 1, up (into the goal), centre, down (out of it), centre, up. Count the lanes in which `GRP0` is non-zero, through `laneRows` and the ledger's rows. The count is exactly 1 on every frame, and that lane is the model's.
    - **Known-positive for both halves**, patched into the emitted source:
      - Lane 0's `ldy frog_lane` (its crosser-pointer setup) becomes `ldy frogLaneEarly`.
      - `frogLaneEarly` is a zero-page byte the patch adds an equate for. A test asserts it is free in the RAM map.
      - `lda frog_lane / sta frogLaneEarly` is inserted before the clean-up's `sta WSYNC`.
      - This is the C2 hazard, rebuilt in the HUD path. Assert first that the patched frame is still 262 lines.
      - The frame half names the hop-out frame (the frog in lanes 0 and 1) and the hop-in frame (in no lane).
      - The static half names `frog_lane` read in the clean-up.
    - With C2 merged: the same two halves on `tests/fixtures/p1/lanes/no-hud.p1` built in full, and its vertical blank is the 14 lines derived above.
    - "every frame of a 600-frame scripted game of the design's example is 262 lines". It includes:
      - a frame with a hop, a `reaches` and a wrap together;
      - a frame with a hit and a return;
      - the hits rule firing and missing, and `reaches` firing and missing.

      Assert first that each of those frames is found in the script's run.
- [ ] Add `compiled-frog-crossing-surface` and `compiled-frog-crossing-reference`, full builds, to `COMPILED_SCENES`. Add `frog-crossing-surface.bin` and `frog-crossing-reference.bin` to `CASES`.
  - Run `npm run rom-manifest` and see it name the two.
  - Then run `npm run rom-manifest -- --write`.
  - The diff adds two lines and changes none.
- [ ] **ROM size.** Predicted: both full builds fit in 4096 bytes, adding about 230 bytes of rule code beside the static builds. If one does not fit, stop and report. Do not shrink anything to make it fit.
- [ ] Run and see the tests fail where they should. The invariant tests may already pass on the HUD path; that is the prediction. Their known-positives must fail. Commit the tests, implement whatever is missing, run `npm run check` and `npm run rom-manifest`, and commit.

### Task 5: Docs, and the PR

- [ ] **SPEC:**
  - §4.3's order paragraph: add `reaches` after `touches`, and the design's frame order.
  - §4.4's lanes paragraphs: a full build plays, `hopArrived`, and the crosser-state invariant.
  - §13: `E708`'s lanes sentence narrowed to the refusals in Decision 5, and `E702` for a hop.
- [ ] **`kernel-measurements.md`**, "The lanes rules": the fragment table with each measurement beside its prediction, the clock offset, and the vertical-blank lines.
- [ ] **`testing.md`:**
  - new rows for `lanes-rules.test.ts` and `lanes-game.test.ts`;
  - changed rows for `rules.test.ts`, `build.test.ts`, `budget.test.ts`, `cli.test.ts` and `dasm-parity.test.ts` (its scene count).
  
  Leave the count line alone.
- [ ] **Session log:** the decisions above, and every prediction a measurement contradicted, with both recorded.
- [ ] Run `npm run check`. Push, check `git rev-parse HEAD origin/lane-crossing-phase-d`, and open the PR. Its "Changes to existing tests" lists at least:
  - `build.test.ts`: the `describe` title and comment of the seven `E708` rows. Their tables and assertions are unchanged.
  - `cli.test.ts`: "p1 build refuses it with E708, naming the reaches rule" replaced by the full build, plus its `describe` title and comment. This is the one existing refusal that becomes a build.
  - The CLI's `p1 check` RAM map, if a test there prints it.
  - Anything else changed in a test file that existed before the branch.

  An independent test audit runs beside the review.
  - For the seven rows, the auditor deletes the null-lanes refusal and watches all seven go red.
  - For the CLI case, the auditor makes `lowerRules` return `[]` for each lanes form in turn. `lanes-rules.test.ts` must go red each time. That shows that what replaced the refusal still catches a silent drop.

## Out of scope

- The playtester (phase F): the interpreter's `traffic`, `hop` and `return`, and `reaches`.
- `examples/frog-crossing/` and its trace-only behaviour tests and Stella review (phase E). The golden and the simulated player (phase G).
- Two `when frog hits traffic` rules. Both would get the debounce name `frog_traffic_hit`. That is today's behaviour for any repeated pair, and it is not phase D's to change.
- Walking (design approach B), a rule about one lane's cars, lives, an ending.

## Left open on purpose

- The comment text of each emitted fragment, as long as it names the lane, the direction and the speed, or the rule.
- How `LanePlay` and the model are split between helpers, as long as the model imports nothing from the compiler, parser or runtime.

## Execution handoff (for the coordinator)

Subagent-driven, as chosen. Tasks 1 to 3 each depend on the previous task's `lowerRules` cases. Task 4 depends on C2 having merged, or on the coordinator choosing D first.
