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

**Branch `lane-crossing-phase-d` from `origin/main` at `fa4d6aa` or later** (phase C merged as #53, phase C2 as #56). Run `npm install` in the fresh worktree before anything else (phase C, Global Constraints).

## Global Constraints

- **Order in a frame** (design, verbatim): "traffic, then hops, then `reaches`, then the picture, then `hits`."
  - `every frame` actions run **in the order written**, then `touches`, then `reaches`, all in vertical blank. So "traffic, then hops" holds when the source writes them in that order, as both fixtures do. A source that writes them the other way round runs them the other way round.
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
  - **C2's no-HUD path satisfies it too** (merged as #56; *inferred*, Task 4 makes it *observed* with a real lowered hop):
    - the crosser's `PosObjectX` is in `setup`, after the rules;
    - lane 0's pointer setup and `COLUP0` are in `lead`, after that placement (`build.ts`, `firstLane`), so `frog_lane` is read after the hop has written it.
- **Byte identity.** Every line in `tests/goldens/roms.sha256` that is on `main` when this branch is cut stays as it is. That includes `tank-arena`, `rally`, every lanes `--static` ROM and `hits-only.bin`.
  - Phase D adds lines and changes none.
  - Run `npm run rom-manifest` before `npm run rom-manifest -- --write`, and review the diff.
- **Predictions first.** Every test is committed, with its expected values written in, before the code that makes it pass.
- **Independent reading.** Expected values come from the `.p1`'s own literals and the design's words, through `support/lane-model.ts` (Task 1). Never from the emitted source, the IR, or a constant the lowering uses.
- **Never skip, focus or delete a test.** Do not hand-edit the count line in `docs/testing.md`.
- **Phase D does not touch `packages/playtest`.** The interpreter is phase F's, written from the design by someone else. Nor does it touch `examples/frog-crossing/`, except to read `reference/lanes.asm` and `reference/lanes-no-hud.asm`.
- **Phase D changes no logic in `layout.ts`, `ledger.ts` or either `lanes.ts`.** It edits only the wordings C2's review named (Tasks 4 and 5), and `build.ts` gains one assertion (Task 4): diagnostic hints and comments, which change no ROM byte. If a task seems to need more, stop and report it.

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
   - a second `hops` rule for the crosser. One press is one hop, and two rules would read the stick twice;
   - a second `traffic moves` rule, **decided by the coordinator on 2026-12-21**. Two would move each car twice a frame. That is an effective speed of up to 6, which gets round `E234`'s limit of 3. A test gives the reference only two `traffic moves within road` lines as its rules, so no unlowered form raises `E708` first, and expects `E708` naming the second; deleting the guard turns it red, because the variant then builds.

   **Which guard holds each of `build.test.ts`'s seven tank-arena rows.** Each row is watched red by deleting what holds it.

   | Row | Held by | Red when deleted |
   |---|---|---|
   | a traffic move in every frame | the null-lanes refusal | that refusal, from Task 1 |
   | a hop in every frame | the null-lanes refusal | that refusal, from Task 2 |
   | a return in a hits rule | the null-lanes refusal | that refusal, from Task 3 |
   | a reaches rule | the null-lanes refusal | that refusal, from Task 3 |
   | a return in every frame | the `every frame` refusal of `return`, **and** the null-lanes refusal | both together |
   | a hop in a hits rule | the `when` refusal of `hop`, **and** the null-lanes refusal | both together |
   | a traffic move in a hits rule | the `when` refusal of `traffic`, **and** the null-lanes refusal | both together |

   - Before a form is lowered, its row is still held by the "not lowered yet" refusal. So deleting the null-lanes refusal reddens only the rows of forms lowered so far: one row at Task 1, two at Task 2, and four at Task 3.
   - The last three rows are held twice. Deleting either guard alone leaves them green, which is correct: each guard is enough. Each is watched red by deleting both, and each guard is also watched alone by the lanes-scene twin that only it holds (Task 1: traffic in a hits rule; Task 2: a hop in a hits rule; Task 3: a return in every frame; each in the reference `.p1`).
6. **The hop reads the control its own rule names.** The crosser's `controls` attribute is not read by the lowering, as with an actor's `moves with`. Phase A's plan left this open. A control that is not a joystick is `E702`, reused from `lowerMove`.
7. **Opposite bits together, which no joystick can produce:** up beats down, and left beats right. Task 5 writes this into the SPEC beside Decision 5, so phase F's interpreter has it in writing.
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
| Hop gate, with `hopArrived`. Writes 0 to `hopArrived`. Reads `SWCHA`, then `ora` with the other joystick's bits and `cmp #$FF`. Centred writes held 0. Held writes Y = `$FF`. A fresh press writes held 1. Ends `tay` | 1 | **49** | 29 (fresh press) | 93 |
| Hop gate, **without** `hopArrived` (no `reaches` rule: Task 2's variant) | 1 | **44** | 24 | 78 |
| Vertical hop, with `hopArrived`. Up: `ldx lane / beq` (top), `stx hopArrived` (old lane = new + 1), `dex / stx lane`. Down: `cpx #last / bcs`, `inx / stx lane / inx / stx hopArrived`. Each sets `ldy #$FF` | 1 | **60** | 32 (down, moved) | 102 |
| Vertical hop, **without** `hopArrived` | 1 | **52** | 27 (down, moved) | 87 |
| Sideways hop. Left: `cmp #8 / bcc / sbc #8`. Right: `cmp #142 / bcs / adc #8` | 1 | **50** | 25 (right, moved) | 81 |
| `returns` (an action, no `WSYNC`): `lda #x / sta x / lda #lane / sta lane` | 0 | **10** | 10 | — |
| `when frog reaches goal` with `score p0 += 1` and `returns`: `lda hopArrived / cmp #1 / bne`, the actions, then `sta WSYNC` | 1 | **40** | 33 | 105 |
| `when frog hits traffic` with `score p1 += 1`, `returns`, `CXCLR` and no flag set (overscan) | 1 | **56** (`hits-only.p1`'s is 51 today, and stays 51) | 42 | measured only: overscan's first line starts after the `VBLANK` write |

**The zero-page set every pin assumes.** `fragmentCosts` charges a symbol as absolute unless it is in the zero-page set it is given. So each pin names its set:
- traffic: `traffic_x_<i>`;
- the hop: `frog_held`, `frog_lane` and `frog_x`, plus `hopArrived` where it exists;
- `reaches` and `hits`: those, plus the score and the debounce flag.

Every pin's set is written into its test by name, never taken from the allocator, so a set that silently drops a byte is seen. With `hopArrived` left out of the set, the gate costs 50 and the vertical hop 62, not 49 and 60. In Task 2 the byte does not exist in the variant, so Task 2's pins of 49 and 60 call `lowerHop` with `arrived: 'hopArrived'` and put it in the set.

**Code no fragment is charged for.**
- The first rule fragment follows the clean-up. That line also holds the frame's vsync tail, and the clean-up's `sta WSYNC` lands at clock 75, so every rule fragment starts on a fresh line.
- Overscan's first rule follows 5 cycles that no fragment is charged for, from the `VBLANK` write. So the hits rule's line holds 56 + 5 = 61 cycles, within 76.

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

Several targets occur more than once: `cmp #160` and `adc #160` in every traffic fragment, `ldy #$FF` in both vertical arms, `ldy frog_lane` in every lane's setup, `sta WSYNC` everywhere, and `returns`' four lines in every rule that returns. So **every patch is anchored on a neighbouring line that is unique**:
- for traffic, the fragment's own comment line, `; lane <i>'s traffic …`;
- for the hop, the label or branch before the target (`bne .hp0Down` for the up arm's `ldy #$FF`, `.hp0Down`'s `bne .hp0VDone` for the down arm's);
- for lanes, the row group's `; road lane …` comment line;
- for the clean-up, its `sta COLUBK`;
- for returns, the rule's `; when frog …` comment line.

The patch replaces the anchor and its target together, and asserts that the pair occurs exactly once.

| Fault | Caught by | Task |
|---|---|---|
| A right wrap through 160 (`cmp #161`): the car goes 159 → 160 → 1, not 159 → 0 → 1 | the 400-frame model check, naming lane 1 at frame 160 (x 160, not 0) | 1 |
| A left wrap one pixel off (`adc #161`) | the 960-frame sweep | 1 |
| A fragment one cycle past its line: 29 `nop`s on the wrap path; 24 on the down hop without `hopArrived`, or 21 with it | the 262-line checks, naming only the frames that take that path | 1, 2, 3 |
| A branch that skips a `WSYNC` | the fragment-branch test, on a hand-written list | 1 |
| A hop that skips its debounce (`ldx #0`) | "held up for 20 frames hops once" | 2 |
| A stick held at power-on that hops (held starts at 0) | the power-on test | 2 |
| A diagonal that moves both ways (no `ldy #$FF`) | Review Focus 1 | 2 |
| `reaches` firing twice (`hopArrived` not reset) | "standing in the goal scores once" | 3 |
| `reaches` read from the lane (`lda frog_lane`), patched into each rule in turn | the sideways hop in the goal; `reaches start` firing while the frog stands in the start | 3 |
| `returns` counted as reaching (`lda #10 / sta hopArrived` after the goal rule's return) | `reaches start` firing on exactly each crossing frame | 3 |
| The flag set after a return | Review Focus 4: the squash on the next frame | 3 |
| `returns` that releases the stick | "holding up through a squash" | 3 |
| Lane 0's crosser pointer taken before the rules (the C2 hazard), on the HUD path | both halves of the invariant | 4 |
| Lane 0's pointer setup moved out of `lead` to before the rules, on the no-HUD path | both halves, on the no-HUD variant with a real hop | 4 |
| A second `traffic moves` rule let through | "a second traffic moves rule is E708" | 1 |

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
| `packages/compiler/src/check.ts`, `packages/compiler/src/ledger.ts`, `packages/runtime/src/lanes.ts` | C2's review: the `E233`, `E504` and `E515` hints and the clean-up comment, wordings only (Task 4) |
| `tests/fixtures/p1/frog-crossing-surface.p1` | its header comment (Task 4) |
| `packages/assembler/test/dasm-parity.test.ts` | only if it enumerates `COMPILED_SCENES` by count or name (Task 4) |
| `docs/SPEC.md`, `docs/testing.md`, `docs/kernel-measurements.md`, `docs/session-logs/<date>.md`, `docs/session-logs/2026-12-21.md`, the design | Task 5 |

## Files phase C2 also edited (already merged)

C2 merged as #56 (`fa4d6aa`) before this revision, and this branch has `main` merged in. Each row below is **already merged; re-check it against `main`** before the task that edits the file. Nothing in D waits on C2 any more.

| File | C2 (merged) | D |
|---|---|---|
| `packages/compiler/src/build.ts` | vertical-blank order: lane 0's pointer setup and `COLUP0` in `lead`, after the rules and the crosser's `PosObjectX` (`firstLane`); `vblankHmoveLine` reads that line back | `lowerRules`, `allocateGameRam`, `checkBudget`'s `lines`, `BuildResult`; the `lead` comment and the `firstLane` assertion (Task 4) |
| `tools/compiled-asm.ts` | `no-hud.p1` in `COMPILED_SCENES` | full builds of two fixtures added |
| `packages/assembler/test/dasm-parity.test.ts` | added `lanes-no-hud.asm` to its DASM cases, and moved its "refused fixture" example from `no-hud.p1` to `one-lane.p1` | checks whether two new `COMPILED_SCENES` entries change anything it pins; if so, a listed test change |
| `tools/rom-manifest.ts`, `tests/goldens/roms.sha256` | the `no-hud.static.bin` line | two full-build lines |
| `docs/SPEC.md` | §4.4 lanes paragraph, §13 (`E518` removed), "The picture" | §4.3 order, §4.4 lanes paragraph, §13 (`E708` narrowed) |
| `docs/testing.md`, `docs/kernel-measurements.md` | rows, and "Lane crossing with no HUD" | rows |
| `packages/cli/test/cli.test.ts` | a test inside the `describe` "p1 check and p1 build --static accept a lanes block, and p1 build refuses its rules" | rewrites that `describe`'s title and comment, and replaces its `E708` case (Task 4). Keep C2's test |
| `docs/session-logs/2026-12-21.md` | created it | corrects its Stella line (Task 5); adds D's own section in a log for the day D works |
| `packages/compiler/src/check.ts`, `ledger.ts`, `packages/runtime/src/lanes.ts`, the design | — | hint and comment wordings only, from C2's review (Tasks 4 and 5) |

**The no-HUD predictions, re-derived from the merged code.** C2's `lead` adds no line: it rides the `HMOVE` line, which `vblankHmoveLine` charges at 42 worst case and which measured clock 117 (`kernel-measurements.md`, "Lane crossing with no HUD"). Positioning is the crosser's `positionLines(1)` = 2, the value C2's own test passes (`blankRemaining` 34 = 37 − 3).
- **`no-hud.p1` unmodified, built in full:** clean-up 1, positioning 2, traffic 7, hops 3 and `reaches` 1, which is **14 lines**.
- **The invariant's no-HUD variant:** `no-hud.p1` with its `reaches` rule removed, which is **13 lines**. Without `reaches` there is no `hopArrived`, so the hop is still 3 lines.
  - The `reaches` rule is removed because it returns the frog, so a hop never leaves it in the goal and the known-positive could not fail.
  - `no-hud.p1` has no scores, so there is no "`reaches` that only scores" variant here.
- With rules in vertical blank, the `HMOVE` line moves from frame line 6 to 6 + the rule lines. Its cycles do not change, because `lead` does not.

---

### Task 1: Traffic moves and wraps

**Files:** modify `rules.ts` and `build.ts`. Create `support/lane-model.ts`, `support/lane-play.ts` and `lanes-rules.test.ts`. Modify `rules.test.ts` and `build.test.ts`.

**Interfaces:**
- Produces, in `rules.ts`: `lowerTraffic(lanes: LanesIr, label: string): string[]`. It emits one fragment per lane with traffic, top down, each ending `sta WSYNC`, each opening with the comment `; lane <i>'s traffic, <direction> at speed <s>`. Known-positives anchor on that line, so it is part of the interface.
- Produces, in `support/lane-model.ts`. It imports nothing from `@player1dsl/compiler`, `@player1dsl/parser` or `@player1dsl/runtime`, and a test holds that:
  - `readLanes(text: string): ModelLane[]`, with `ModelLane { index; traffic: { x; direction: 'left' | 'right'; speed } | null }`. It is read from the `.p1` text with its own regex, one per `lane` line in the `lanes` block.
    - The regex matches each `lane` line **whole**, anchored at both ends: an optional name, an optional `height <n>`, `color <name>`, and an optional `with <sprite> at <n> color <name> moving left|right speed <n>`, with optional `copies <n>` and a spacing word. Every number is `\$[0-9A-Fa-f]+|\d+`.
    - It **throws** on any line in the block that starts with `lane` and does not match, naming the line. A line it cannot read is never skipped.
  - `carAfter(x: number, traffic: { direction: 'left' | 'right'; speed: number }, frames: number): number`, which is (x ± speed × frames) mod 160, never negative. It takes its start x, because every test stages its own.
- Produces, in `build.ts`: `CycleBudget.lines: number` (Decision 8).
- `lowerRules` raises `E708` for any lanes form when `game.scene.lanes` is null (Decision 5), before it lowers anything. It also refuses a second `traffic moves` rule: `a second "traffic moves" rule for "road"`, whose hint says two would move each car twice a frame, past `E234`'s speed limit.
- Produces, in `support/lane-play.ts`: `class LanePlay`. Its constructor takes `(text: string, options?: { settle?: number })`, where `settle` defaults to 2 idle frames. **The rules run during those frames**, so every test stages the RAM it counts from after settling.
  - **Frame numbering.** Frame 1 is the first `frame()` call after settling. With `settle: 0`, frame 1 is the first `runFrame` after reset, so "a hop on frame 1" means the very first frame the ROM draws. RAM read "after frame n" is read once `runFrame` returns, so it includes that frame's overscan.

  It has:
  - `read(name)` and `write(values)`, by the ROM's own symbols (as in `rally-rules.test.ts`'s `Run`);
  - `frame(stick?: Stick): FrameResult`, traced, with `Stick = { up?, down?, left?, right? }` on joystick 1. It records the frame's length;
  - `withRules(text, rules)`, which replaces everything from `\nevery frame:` to the end, after asserting that the section is there.

**Steps:**
- [ ] Write the failing tests, in this order.
  - **`rules.test.ts`:**
    - "a right-moving car's fragment costs 21 worst-case cycles, and a left-moving car's 19". Use `fragmentCosts` with the zero-page set `{traffic_x_1, traffic_x_2}` written in the test, and pin both numbers exactly.
    - "one fragment per traffic lane, top down": 7 fragments for the reference's lanes.
    - "no branch or jump in lowered rule code leaves its fragment".
      - This covers each of `bcc bcs beq bne bmi bpl bvc bvs jmp`, listed by name: `bit` is not a branch.
      - The label each names must come after it, and before the next `sta WSYNC`.
      - It reads the output of every lowering function `rules.test.ts` already builds (moves, velocity, touches, collision), and each new one as its task adds it.
      - **Known-positive:** a hand-written list in which `bcc` names a label past a `sta WSYNC`. The test names it. So does a `jmp` there.
  - **`build.test.ts`:**
    - All seven rows of `build refuses the lanes rule forms with E708, until phase D` stay, assertions unchanged. They use tank-arena's IR, which has no lanes block. Decision 5's table names the guard that holds each.
    - **At Task 1, deleting the null-lanes refusal reddens one row only**, "a traffic move in every frame": traffic is the only form lowered yet. The other six stay green, held by the "not lowered yet" refusal or by a context refusal. Watch that one row go red, and record that the other six stayed green.
    - Rename the `describe` to `build refuses a lanes form with E708 where nothing lowers it`, and rewrite its comment to say why.
    - Add the lanes-scene twin "a traffic move in a hits rule of the reference .p1 is E708, naming that rule". Use `rules(text, replacement)` from `packages/compiler/test/support/lane-scenes.ts` (the compiler's own helper; `withRules` is the emulator's) to give the reference only that hits rule, so no unlowered form (the reference's `reaches`) raises `E708` first. The checker accepts `traffic moves` and `frog hops` inside a `when` rule (`check.ts` has no context check for either), so the twin comes from `.p1` text. The context refusal alone holds it: watch it go red with that refusal deleted.
    - Add "a second traffic moves rule is E708, naming it". Use `rules(reference, …)` with only two `traffic moves within road` lines under `every frame:`. **Watch it go red** with the guard deleted: the variant then builds.
    - Add "the reference .p1 with only `traffic moves within road` builds, and its vertical blank is 13 lines": 1 + 5 + 7, read from `budget.lines`.
  - **`lanes-rules.test.ts`, "traffic":**
    - "readLanes finds 10 lanes and 7 with traffic in the reference .p1". This is the extraction guard.
    - "readLanes throws on a lane line it cannot read". Feed it the reference with one lane's `speed 1` misspelt `sped 1`; it names that line.
    - "each car is where the model says, every frame for 400 frames". Use the reference with only `traffic moves`.
      - After settling, write each `traffic_x_<i>` back to its authored x.
      - Then, after frame n, `traffic_x_<i>` equals `carAfter(authored x, traffic, n)` for all 7 lanes.
      - 400 frames crosses 160 at every speed: lane 1 (right, speed 1, from 0) wraps on frame 160, and lane 2 (left, speed 1, from 20) on frame 21.
      - Assert that each lane wrapped at least once, so the test cannot pass on cars that never reach an edge.
    - "a car is drawn where its x says, on the frame it wraps". Use phase C's `laneRows` and `Objects` presence. The first pixel is (x + 3) mod 160 on the wrap frame and on the frames before and after.
    - **Review Focus 5:** "every x from 0 to 159, at speeds 1, 2 and 3, both ways, moves to (x ± s) mod 160 in one frame". It uses six variants of the reference, each giving lane 1 one speed and direction. Stage `traffic_x_1` = x, run one frame, and read. That is 960 frames.
      - In each variant, assert first that `readLanes` read lane 1's speed and direction as the variant wrote them. Otherwise a variant whose rewrite missed would sweep the fixture's own lane 1 six times.
    - "every frame of the 400 is 262 lines, 3/37/192/30".
- [ ] Known-positives. Each is the emitted source patched, reassembled and run. Assert first that the patch matched exactly once.
  - `cmp #160` changed to `cmp #161` in lane 1's fragment, anchored on that fragment's `; lane 1's traffic` comment line. The car then goes 159 → 160 → 1 instead of 159 → 0 → 1: from 160, `adc #1` gives 161, which the patched compare sends through `sbc #160`. So the 400-frame test names lane 1 at frame 160, with x 160 where the model says 0. Frame 161 agrees with the model again. Record what frame 160 looks like: its length, and where the car is drawn.
  - `adc #160` changed to `adc #161` in the sweep's left, speed-1 variant, anchored on lane 1's comment line. From x 0, 0 − 1 is 255 with the carry clear, and 255 + 161 is 160. So the sweep names lane 1, x 0: 160, not 159.
  - `nop`s added to lane 1's fragment, before its `sbc #160` (on the wrap path only), anchored on lane 1's comment line. On the wrap path the store completes on cycle 19 + 2k.
    - **Predicted at k = 28:** cycle 75, clock 222, and the frame stays 262.
    - **At k = 29:** cycle 77, past 76. Only frames 160 and 320, where lane 1 wraps, are 263 lines, and the 262 check names exactly those two.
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
      - With: `lowerHop(…, arrived: 'hopArrived', …)`, costed with the zero-page set `{frog_held, frog_lane, frog_x, hopArrived}`, written in the test.
      - Without: `arrived: null`, costed with `{frog_held, frog_lane, frog_x}`.
      - Left out of the set, `hopArrived` would cost 50 and 62. The test asserts that too, so a set that silently dropped it is seen.
    - "the hop's fragments are adjacent, and only they write Y between the gate's `tay` and the sideways fragment's `sta WSYNC`".
    - "joystick2's gate keeps the low nibble". The `ora` constant is `$F0`, and the masks are `$01`, `$02`, `$04` and `$08`.
    - "a hop with paddle1 is E702".
  - **`build.test.ts`:** add "a second hops rule is E708, naming it", with `rules(reference, …)` giving only two `frog hops with joystick1 within road` lines, so no unlowered form raises `E708` first; and "a hop in a hits rule of the reference .p1 is E708, naming that rule". The second is the lanes-scene twin of the kept tank-arena row: built with the same `rules()` helper so that only lowered forms besides it remain, and watched red with the `when` refusal of `hop` deleted. Deleting the null-lanes refusal now reddens two of the seven rows: traffic and hop in every frame.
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
  - `ldx frog_held` in the gate replaced by `ldx #0`, anchored on `.hp0Pressed`: the debounce skipped. "Held up for 20 frames" names more than one hop. This patch also turns the Review Focus 2 test red, and that is stated in a comment.
  - The reset's `frog_held` store changed from 1 to 0: "held from power-on" names a hop on frame 1.
  - The `ldy #$FF` in the up arm removed, anchored on the `bne .hp0Down` before it: "up+left" names x changing.
  - `nop`s after the first `inx` in the down arm, which runs only on a down hop that moves, anchored on the `bcs .hp0VDone` before it. **Task 2's variant has no `reaches`, so no `hopArrived`**: the vertical fragment is the "without" row, P 27, clock 87. The `WSYNC` store completes on cycle 30 + 2k.
    - **Predicted at k = 23:** cycle 76, and still 262 lines on every sweep frame.
    - **At k = 24:** cycle 78, so 263 lines on every sweep frame where a down hop moves, and only those.
    - There are 24 of them: the 4 nibbles with down pressed and up released, held 0, at lanes 0 and 5, at 3 values of x. The other 264 stay 262.
    - Measured by the plan's reviewer: k = 21 and 23 give no 263-line frame, and k = 24 gives 24.
- [ ] Record each fragment's measured WSYNC clock, its maximum over the sweep, beside its P and predicted clock in `kernel-measurements.md`.
- [ ] Run and see them fail. Commit the tests. Implement `lowerHop`, the `hop` case of `every frame`, and the second-rule refusal. Run `npm test` and `npm run rom-manifest`. Commit.

### Task 3: `returns`, `reaches` and the contact flag

**Files:** modify `rules.ts`, `build.ts`, `rules.test.ts`, `build.test.ts`, `lane-model.ts` and `lanes-rules.test.ts`.

**Interfaces:**
- Produces, in `rules.ts`:
  - `lowerReturn(rule: ReturnRule, crosser: CrosserIr): string[]`, an action, with no `WSYNC`;
  - `lowerReaches(rule: WhenReachesIr, arrived: string, label: string, actions: readonly string[]): string[]`, which compares `#<lane + 1>`, opens with the comment `; when <crosser> reaches <lane name>` (an anchor for known-positives), and the caller adds the `WSYNC`;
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
    - **Zero-page sets, written in each test:** `returns`, `{frog_x, frog_lane}`; `reaches`, `{frog_x, frog_lane, hopArrived}` plus the two score bytes; the hits rule, `{frog_x, frog_lane, frog_traffic_hit}` plus the score bytes; `hits-only`, its own debounce flag and score bytes. The score bytes are named as `p1 check`'s RAM map lists them for `p0` and `p1`, read once and written in, with a test that the map does list them.
    - "returns is 10 cycles and writes only frog_x and frog_lane".
    - "the reference's reaches rule is one fragment of 40 cycles".
    - "its hits rule, with the return, is 56, and hits-only's is still 51".
    - "lowerCollision without endsContact is unchanged". Use the rally surface's text, before and after.
  - **`build.test.ts`:**
    - The seven tank-arena rows stay as they are (Task 1).
    - Add "a return in every frame of the reference .p1 is E708, with the narrowed hint" Watch it go red with the `every frame` refusal of `return` deleted: it is that row's lanes-scene twin.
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
    - "a reaches rule with no hops rule never fires, over 60 frames". After settling, stage `frog_lane` = 0, **in the goal**, so a rule that read the lane would fire. `hopArrived` stays 0, and p0 stays 0.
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
  - The gate's write of 0 to `hopArrived` removed, anchored on the hop's `; frog hops` comment line: "standing in the goal" names more than one score.
  - The goal rule's `lda hopArrived / cmp #1` replaced by `lda frog_lane / cmp #0`, anchored on the rule's `; when frog reaches goal` comment line: the sideways hop in the goal names a second score.
  - Separately, the start rule's `lda hopArrived / cmp #10` replaced by `lda frog_lane / cmp #9`, anchored on its `; when frog reaches start` line. "p1 stays 0 through 5 goal crossings" names p1 rising **from frame 1**: the frog stands in the start from the first frame, so a rule that reads the lane fires every frame there. That shows the lane is not read. It does not isolate "returns is not reaching", which the next patch does.
  - **`returns` counted as reaching:** `lda #10 / sta hopArrived` inserted after the goal rule's return, anchored on its `; when frog reaches goal` line and the return's `sta frog_lane` inside that rule. The start rule then fires because the goal rule's return put the frog there. "p1 stays 0 through 5 goal crossings" names p1 rising on exactly each crossing frame and on no other: p1 is 1, 2, 3, 4, 5 after the five crossing frames, and unchanged between them.
  - "a reaches rule with no hops rule never fires" is held by the goal rule's `lda frog_lane / cmp #0` patch too, which then names a score on frame 1.
  - `lda #1 / sta frog_traffic_hit` restored after the return in the hits rule: Review Focus 4 names the missed squash on frame N + 1.
  - `lda #0 / sta frog_held` added to `returns`: "holding up through a squash" names a hop.
- [ ] **Optional, the down hop's margin with `hopArrived`:** in the "reaches and returns" variant, the same `nop`s as Task 2 (anchored on `bcs .hp0VDone`). The `WSYNC` store completes on cycle 35 + 2k. Predicted: k = 20 is cycle 75 and stays 262; k = 21 is cycle 77, 263 lines on each down-hop frame that moves. Record the measurement beside Task 2's.
- [ ] Narrow the deletion check on `build.test.ts`'s seven rows. With `return` and `reaches` lowered, deleting the null-lanes refusal reddens four rows: hop in every frame, traffic in every frame, return in a hits rule, and the reaches rule. The other three stay green, held by their context refusals as well (Decision 5's table). Delete each context refusal **together with** the null-lanes refusal and watch its row go red; delete it alone and watch its lanes-scene twin go red.
- [ ] Run and see them fail. Commit the tests. Implement. Run `npm test` and `npm run rom-manifest`: no existing line changes, and `hits-only.bin` is unchanged. Commit.

### Task 4: The whole game, the crosser-state invariant, and the budget

**Files:** create `lanes-game.test.ts`. Modify `budget.test.ts`, `build.test.ts` and `cli.test.ts`, `tools/compiled-asm.ts`, `tools/rom-manifest.ts` and `roms.sha256`, and `tests/fixtures/p1/frog-crossing-surface.p1`'s header. From C2's review: `build.ts`, `check.ts`, `ledger.ts` and `packages/runtime/src/lanes.ts`, wordings and one assertion only. Re-check the C2 rows of "Files phase C2 also edited" against `main` first.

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
      - The scan **starts at `MainLoop`**. The reset code before it stores `lanePtr0Hi` and `lanePtr1Hi`, once, and is not part of a frame. Assert that `MainLoop` is found, and that the rules' first and last lines are found after it.
      - Operands match **as whole words** (`\blanePtr0\b`), so `lanePtr0Hi` is not `lanePtr0`, and `frog_x` is not a prefix of anything longer.
      - It runs on the reference, the surface, `no-hud.p1` and the no-HUD variant, all built in full.
    - **The invariant, frame half:** "a hop into the goal and out of it draws the frog in exactly one lane on every frame". Use the reference with a `reaches goal` that only scores. Script: lane 1, up (into the goal), centre, down (out of it), centre, up. Count the lanes in which `GRP0` is non-zero, through `laneRows` and the ledger's rows. The count is exactly 1 on every frame, and that lane is the model's.
    - **The frame half on the no-HUD path, with a real lowered hop.** This is the full-build order test C2's reviewer asked for once blank rules lower in a lanes scene: the hop is the lowering's own, driven by the stick, never injected code.
      - The scene is the no-HUD variant (`no-hud.p1` without its `reaches` rule), built in full. Its vertical blank is 13 lines, read from `budget.lines`, and every frame is 262.
      - Same script as above, from lane 1.
      - `laneRows` cannot read a no-HUD frame: it throws ("visible line 0 shows COLUP1 …"). So the test counts the frog's lanes with **a local `GRP0` replay**: walk the trace's writes in order, hold `GRP0`'s value on each visible line, and map each line to a lane through the build's ledger rows. Assert first that the replay found `GRP0` writes on at least 100 visible lines, so an empty replay cannot pass.
      - The count is exactly 1 on every frame, and that lane is the model's.
    - **Known-positive for both halves**, patched into the emitted source:
      - Lane 0's `ldy frog_lane` (its crosser-pointer setup) becomes `ldy frogLaneEarly`.
      - `frogLaneEarly` is a zero-page byte the patch adds an equate for. A test asserts it is free in the RAM map.
      - `lda frog_lane / sta frogLaneEarly` is inserted before the clean-up's `sta WSYNC`.
      - This is the C2 hazard, rebuilt in the HUD path. Assert first that the patched frame is still 262 lines.
      - The frame half names the hop-out frame (the frog in lanes 0 and 1) and the hop-in frame (in no lane).
      - The static half names `frog_lane` read in the clean-up.
    - **Known-positive on the no-HUD path:** lane 0's pointer setup moved out of `lead` to before the clean-up's `sta WSYNC`, which is where C2 measured it would break. The patch moves the block between the crosser's `jsr` and the vertical-blank tail, anchored on both, and asserts that it found at least 5 lines. The frame is still 262 lines (C2 measured the `HMOVE` line's `WSYNC` at clock 60 with this move, frame line 6 of the static build; in the 13-line variant that line is frame line 16, and it is re-measured here). The frame half names the hop-in frame (no lane) and the hop-out frame (lanes 0 and 1); the static half names `frog_lane` read before the rules.
    - `no-hud.p1` unmodified, built in full: its vertical blank is the **14** lines derived above, and every frame of a 120-frame idle run is 262.
    - "every frame of a 600-frame scripted game of the design's example is 262 lines". It includes:
      - a frame with a hop, a `reaches` and a wrap together;
      - a frame with a hit and a return;
      - the hits rule firing and missing, and `reaches` firing and missing.

      Assert first that each of those frames is found in the script's run.
- [ ] Add `compiled-frog-crossing-surface` and `compiled-frog-crossing-reference`, full builds, to `COMPILED_SCENES`. Read `dasm-parity.test.ts`'s "every committed .p1 is accounted for" and any count it pins over `COMPILED_SCENES`; if adding the two changes an expected value there, that is a test change, listed in the PR. Add `frog-crossing-surface.bin` and `frog-crossing-reference.bin` to `CASES`.
  - Run `npm run rom-manifest` and see it name the two.
  - Then run `npm run rom-manifest -- --write`.
  - The diff adds two lines and changes none.
- [ ] **ROM size.** Predicted: both full builds fit in 4096 bytes, adding about **272** bytes of rule code beside the static build for the reference and about **288** for the surface. If one does not fit, stop and report. Do not shrink anything to make it fit.
- [ ] **`frog-crossing-surface.p1`'s header** says a full build refuses its rules with `E708` until phase D. Rewrite it to say a full build plays it since phase D. Run `p1 fmt` on it and see it unchanged, since the fixture is kept in canonical form.
- [ ] **C2's review nits**, each a small commit. None changes a ROM byte; `npm run rom-manifest` shows no change.
  - **HUD-neutral hints.** A no-HUD scene can now reach these, so none may assume a HUD.
    - `E233`, top lane (`check.ts`): "placed at once under the HUD" is false with no HUD. Proposed: "the top lane takes no traffic: its car would be placed on the lines above it, where the crosser is placed or the lanes are entered, and no kernel for that has been measured".
    - `E504`, lanes (`ledger.ts`): "reduce a lane height, or the HUD's" becomes "reduce a lane height, or the HUD's if the scene has one".
    - `E515` (`ledger.ts`): "or a shorter HUD" becomes "or, if the scene has a HUD, a shorter one".
    - Search the tests for each old wording first. Any test that pins one is listed under "Changes to existing tests".
  - **`build.ts`, the `lead` comment** (about line 1091) says `lead` takes "at most 21 cycles beside that line's 16". For a no-HUD scene it is 24 cycles measured and 26 worst case, and the line is read back by `vblankHmoveLine`. Say so, and point at it.
  - **The emitted clean-up comment** (`laneCleanup`, `packages/runtime/src/lanes.ts`) says "undone before the HUD". Make it "undone before the HUD, or before visible line 0 with none", in the emitted line and its doc comment. Check that no test compares the emitted comment text; if one does, it is a listed test change. The hand-written references `lanes.asm` and `spare-above.asm` keep their own comments.
  - **`firstLane` assumes no boundary precedes lane 0**, which only `E233` guarantees. Add a one-line assertion in `build.ts`: if any `lane-boundary` row group comes before `codes[firstLane]`, throw an internal error naming `E233`. Test it in `build.test.ts` with `no-hud.p1`'s checked IR, lane 0 given traffic by hand: the build throws, matching the assertion's own message (`/E233/` and "boundary before lane 0"), so a throw for another reason (a missing `traffic_x_0`) does not pass it. Watch it go red with the assertion deleted.
- [ ] Run and see the tests fail where they should. The invariant tests may already pass on both paths; that is the prediction. Their known-positives must fail. Commit the tests, implement whatever is missing, run `npm run check` and `npm run rom-manifest`, and commit.

### Task 5: Docs, and the PR

- [ ] **SPEC:**
  - §4.3's order paragraph: add `reaches` after `touches`, and the design's frame order.
  - §4.4's lanes paragraphs: a full build plays, `hopArrived`, and the crosser-state invariant.
  - §13: `E708`'s lanes sentence narrowed to the refusals in Decision 5, and `E702` for a hop.
  - **In writing for phase F's interpreter**, both in §4.4: a second `traffic moves` rule is `E708` (Decision 5, the coordinator's ruling of 2026-12-21), and opposite stick bits together resolve up over down and left over right (Decision 7).
- [ ] **The design** (`docs/superpowers/specs/2026-12-19-lane-crossing-design.md`), from C2's review: the `E233` reason (about line 246, "placed at once under the HUD") and the hardware table's frog row (about line 277, "placed once, after the HUD") assume a HUD. Make both say what happens with and without one, in the same terms as the new `E233` hint.
- [ ] **`docs/session-logs/2026-12-21.md`'s Stella line** says the compiled `no-hud.static.bin` has not been run in Stella. The coordinator ran it: Stella 7.0, 262 lines, identical to `lanes-no-hud.asm`, sha `465168e1`. Correct that line, saying who ran it and when.
- [ ] **`kernel-measurements.md`**, "The lanes rules": the fragment table with each measurement beside its prediction, the clock offset, and the vertical-blank lines.
- [ ] **`testing.md`:**
  - new rows for `lanes-rules.test.ts` and `lanes-game.test.ts`;
  - changed rows for `rules.test.ts`, `build.test.ts`, `budget.test.ts`, `cli.test.ts` and `dasm-parity.test.ts` (its scene count).
  
  Leave the count line alone.
- [ ] **Session log** (`docs/session-logs/<date D works>.md`; on 2026-12-21, a section of its own beside C2's): the decisions above, and every prediction a measurement contradicted, with both recorded.
- [ ] Run `npm run check`. Push, check `git rev-parse HEAD origin/lane-crossing-phase-d`, and open the PR. Its "Changes to existing tests" lists at least:
  - `build.test.ts`: the `describe` title and comment of the seven `E708` rows. Their tables and assertions are unchanged.
  - Any test that pinned an old `E233`, `E504` or `E515` hint, or the clean-up's emitted comment (Task 4).
  - `dasm-parity.test.ts`, if Task 4's two `COMPILED_SCENES` entries changed anything it pins; otherwise say it was checked and unchanged.
  - `cli.test.ts`: "p1 build refuses it with E708, naming the reaches rule" replaced by the full build, plus its `describe` title and comment. This is the one existing refusal that becomes a build.
  - The CLI's `p1 check` RAM map, if a test there prints it.
  - Anything else changed in a test file that existed before the branch.

  An independent test audit runs beside the review.
  - For the seven rows, the auditor follows Decision 5's table. Deleting the null-lanes refusal reddens exactly four rows (hop and traffic in every frame, return in a hits rule, and the reaches rule). The other three (return in every frame, and hop or traffic in a hits rule) are held by a context refusal as well, so they go red only with both deleted. Each context refusal alone reddens its lanes-scene twin.
  - The second-`traffic moves` refusal: deleting it reddens "a second traffic moves rule is E708".
  - For the CLI case, the auditor makes `lowerRules` return `[]` for each lanes form in turn. `lanes-rules.test.ts` must go red each time. That shows that what replaced the refusal still catches a silent drop.

## Out of scope

- The playtester (phase F): the interpreter's `traffic`, `hop` and `return`, and `reaches`.
- `examples/frog-crossing/` and its trace-only behaviour tests and Stella review (phase E). The golden and the simulated player (phase G).
- Two `when frog hits traffic` rules. Both would get the debounce name `frog_traffic_hit`. That is today's behaviour for any repeated pair, and it is not phase D's to change.
- Walking (design approach B), a rule about one lane's cars, lives, an ending.
- `checkBudget` charging the clean-up twice (as a line and in `spent`). It is on the safe side and gates nothing; the coordinator has left it for a later batch.

## Left open on purpose

- The comment text of each emitted fragment, as long as it names the lane, the direction and the speed, or the rule.
- How `LanePlay` and the model are split between helpers, as long as the model imports nothing from the compiler, parser or runtime.

## Execution handoff (for the coordinator)

Subagent-driven, as chosen. Tasks 1 to 3 each depend on the previous task's `lowerRules` cases. C2 has merged (#56), so Task 4 waits on nothing but Task 3.
