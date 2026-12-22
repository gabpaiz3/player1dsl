# Lane crossing phase C2: a lanes scene with no HUD

> **Status: scheduled 2026-12-21.** It must land before phase G. Split out of [phase C](2026-12-20-lane-crossing-phase-c.md) by the coordinator on 2026-12-20, under the user's delegation.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** a lanes scene with no band builds and draws, so the design's "no counters" variant exists for phases F and G.

**Depends on:** phase C merged. Its `lanes.asm`, comparison (`compareLaneFrames`), `LANE_CASES`, row groups and emitters are reused here. Re-read phase C's Global Constraints first: they all hold.

Decided by the coordinator on 2026-12-20 under the user's delegation: [phase C](2026-12-20-lane-crossing-phase-c.md) refuses a lanes scene with no band (`E518`), and C2 draws it on its own branch, after phase C merges. **C2 must land before phase G.** Phases F and G need the design's "no counters" variant for the fourth check.

**The starting proposal** (`inferred` from how the reference is built, not measured):
- The design places the crosser in vertical blank, and gives the lanes the HUD's lines.
- Visible line 0 cannot be a lane line. `LaneLines` opens with `WSYNC`, so the line that `VBLANK`'s write begins is spent entering the loop.
- So a scene with no HUD gets **one entry line, in the scene's background**, and the lanes share 191 lines.

**The frame, derived** (a prediction), the reference `.p1` with its `band hud` removed:
- 1 entry line, 7 boundaries of 2 lines, and lane 7's 9 lines leave 168 lines for 9 unsized lanes: 18 each, and the start gets 18 + 6 = **24**.
- Entry 0. Lane 0: 1-18. Then each boundary and lane:
  - b 19-20, lane 1 21-38;
  - b 39-40, lane 2 41-58;
  - b 59-60, lane 3 61-78;
  - lane 4 79-96;
  - b 97-98, lane 5 99-116;
  - b 117-118, lane 6 119-136;
  - b 137-138, lane 7 139-147;
  - b 148-149, lane 8 150-167;
  - lane 9 168-191.
- Art of 8 rows sits on lane lines 5-12 of an 18-line lane, 0-7 of lane 7, and 8-15 of the start.

**C2's first step is a hand-written reference, measured in Stella, before any emitter.**

**Decided by the coordinator on 2026-12-21, under the user's delegation** (a deviation from the emitter step below): lane 0's pointer setup goes in the composer's `lead`, in vertical blank after the blank rules and the crosser's `PosObjectX`, not in the clean-up fragment. Chosen in the clean-up, before the rules, a crosser pointer would be read from last frame's `frog_lane` once phase D's hops run in vertical blank. COLUP0 goes there too. Conditions: the `HMOVE` line's cycles measured and gated (`vblankHmoveLine`), with a known-positive; the source-order test shown failing with the setup moved back; the HUD scenes' ordering checked (they choose every pointer in the visible region, after the rules: correct).

### Task 1: The no-HUD reference, then the compiler

**Files:**
- Create `examples/frog-crossing/reference/lanes-no-hud.asm` and `packages/emulator/test/lanes-no-hud.test.ts`. `tests/fixtures/p1/lanes/no-hud.p1` already exists, from phase C's Task 3.
- Modify `packages/compiler/src/layout.ts`, `packages/runtime/src/lanes.ts`, and the SPEC's §13 and "The picture".
- Modify `support/roms.ts`, the hand-written cases in `dasm-parity.test.ts`, CI's DASM step, `COMPILED_SCENES` and the ROM manifest. Move `no-hud.p1` from `REFUSED_SCENES` (`E518`) to `COMPILED_SCENES`, and remove `E518`.

- [ ] Write `lanes-no-hud.asm` from `lanes.asm`, with the frame table above in its header. Commit it **before it is first assembled**. Its shape:
  - The frog is placed in vertical blank with `PosObjectX`. `COLUP0` is the frog's colour.
  - The clean-up and lane 0's pointers are set in vertical blank.
  - After `sta VBLANK` on visible line 0: `ldx #lane colour`, `ldy #H-1`, `jsr LaneLines`. Line 0 shows the background, with `GRP0` = `GRP1` = 0.
- [ ] Write its tests from `lanes-reference.test.ts`'s checks, with this table. The known-positive is the reference with lane 0 entered without the entry line: 191 visible lines, or a lane 0 one line short. Run them, record the results, and commit.
- [ ] **Measure the reference in Stella before any emitter work.** The orchestrator runs `lanes-no-hud` in Stella beside `collide-ball`. It should show 262 lines, a black first line and then grass. Record the verdict in `docs/kernel-measurements.md`. If Stella disagrees with the emulator, stop: the reference is fixed first.
- [ ] Write "a static build of no-hud.p1 matches lanes-no-hud.asm in every case", using the 44 cases with `p0_score` and `p1_score` absent. Then implement:
  - layout: no HUD means `lane-entry` is 1 line (`LANES_NO_HUD_ENTRY_LINES = 1`), and the crosser goes to `LayoutIr.vblank`;
  - emitter: lane 0's pointer setup joins the clean-up fragment;
  - the visible region begins with lane 0's `ldx`, `ldy` and `jsr LaneLines`.
- [ ] Run the whole suite, `npm run rom-manifest` and `npm run check`. Update SPEC §13 (`E518` removed) and "The picture", and open the PR with its "Changes to existing tests": at least the `E518` test in `layout.test.ts`, which this phase replaces.
