# Lane crossing phase C: the compiler draws lanes, held to phase B's reference

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `p1 check` and `p1 build --static` accept a `lanes` block. The compiler lays it out and charges every line in the ledger. It emits the lane kernel, and that kernel's visible-region TIA writes match `examples/frog-crossing/reference/lanes.asm` write for write, in all 44 of phase B's RAM cases.

**Architecture:**
- A lanes block becomes ledger row groups of three new kinds:
  - `lane-entry`: the 3 lines after the HUD;
  - `lane-boundary`: 2 lines before each traffic lane;
  - `lane`: one per lane, its height.
- The ledger shares the unsized lanes' lines equally, and gives the spare lines to the last unsized lane.
- A new catalog entry, `lane-kernel`, emits each row group as the reference's own instruction sequence. It differs from the reference only in labels and constants, so every clock matches.
- The reference's subroutines are copied, instruction for instruction, into runtime functions: `LaneLines`, `PosLaneX`, and the art page.
- Phase C draws and lays out. It lowers no rule: `traffic moves`, `hops`, `returns` and `reaches` stay `E708` until phase D.

**Tech Stack:** TypeScript (compiler and runtime), vitest, our assembler and emulator, and DASM in CI.

**Spec:** [`docs/superpowers/specs/2026-12-19-lane-crossing-design.md`](../specs/2026-12-19-lane-crossing-design.md), row C of "The work, in phases", and its sections "The picture" and "How it maps to the hardware". Read it, and also:
- [phase A's plan](2026-12-20-lane-crossing-phase-a.md), with PR 37's "Decisions phases C, D and F inherit";
- [phase B's plan](2026-12-20-lane-crossing-phase-b.md), and its section "For phase C";
- `docs/kernel-measurements.md`, "Lane crossing's lane kernel".

The reference is `examples/frog-crossing/reference/lanes.asm`. Every mention of `lanes.asm` below means that file. `tests/fixtures/lanes/` holds only its known-positive twin, `spare-above.asm`.

**Branch `lane-crossing-phase-c` from `origin/main` at `24024a0` or later.** That commit merged PR 40 (`ci-hardening`), which added the SHA-256 ROM manifest this plan consumes. It also contains PR 38 (`3108603`).

**Phase C2 (a lanes scene with no HUD)** has its own plan: [`2026-12-20-lane-crossing-phase-c2.md`](2026-12-20-lane-crossing-phase-c2.md). It is not yet scheduled, and must land before phase G.

## Global Constraints

- **The reference is the authority on every line it draws.**
  - Lines 0 to 191 of a compiled build of the reference's `.p1` must match `lanes.asm`'s, write for write.
  - If the emitted code would have to differ, change `lanes.asm` by hand first, in its own commit with its tests. Never change the comparison.
- **The picture** (design, verbatim):
  - Art is centred in its lane. An odd spare row goes **below**, so the bottom row of every lane is blank.
  - A lane with traffic is preceded by two boundary lines: the previous lane's colour, then black. A lane without traffic has no boundary.
  - After the HUD come three lines: two in the scene's background, then one black.
  - The HUD is drawn on the scene's background. Objects sit at x + 3.
- **`E516` is "art that is not shorter than its lane".** This is decision 1, and the design's wording wins over phase A's plan. A lane's art (its traffic, and the crosser in every lane) must be at most H - 1 rows.
  - Message: `sprite "<sprite>" is <h> rows, and lane <i> ("<name>") is <H> lines; art must be shorter than its lane`. A lane with no name gives its index only.
  - Hint: `art is centred with at least one blank row below it, so a lane of H lines holds art of at most H - 1 rows`.
- **Vertical blank undoes the lanes' leftovers. Line 0 of the HUD has no spare cycles** (decision 3, reworded to match the reference; decided by the coordinator on 2026-12-20 under the user's delegation).
  - Vertical blank writes `GRP0` = `GRP1` = 0, `NUSIZ1` = 0, and `COLUBK` = the scene's background.
  - P1 is placed there for its digit by the existing vertical-blank positioning.
  - `COLUP1` is set in the HUD's line-0 setup, as the reference does it. Nothing else is added to line 0.
- **`PosLaneX` at x 150 to 159 takes the far path, with no `WSYNC`.** Its `HMOVE` lands at clock 6, pinned in the comparison (decision 4).
- **`tank-arena` and `rally` stay byte-identical**, full and `--static` (decision 5). The manifest PR 40 added holds this, and phase C consumes it: phase C adds its lanes ROMs to that manifest and never re-records an existing line. Run `npm run rom-manifest` (the check) before `npm run rom-manifest -- --write`, and review the manifest's diff before committing it.
- **Every ROM the compiler builds from a committed `.p1` passes DASM parity in CI** (decision 6). Task 1 sets this up. Every task that adds a `.p1` adds it to the list in the same commit.
- **Collision** (decision 7). The crosser is bound to P0 and `traffic` to P1, with the lanes block's name as their band. `when CROSSER hits traffic` then reads the P0/P1 latch through the existing `lowerCollision`, debounced by `<crosser>_traffic_hit`.
  - `traffic` is bound **even in a block with no traffic lane**. The checker accepts `when frog hits traffic` there; this was checked on `3108603`. An unbound holder makes `sharedLatches` throw. Such a rule builds, and never fires.
  - Task 4 proves the wiring with a full build.
  - Phase C changes nothing in `rules.ts`.
  - Phase D owns "`returns` leaves the contact flag clear".
  - Phase F owns the interpreter's lookup of `rule.a` and `rule.b`.
- **Predictions first.** Every task commits its test, with its expected values written in, before the code that makes it pass. The commit order is the record.
- **Never skip, focus or delete a test.** Do not hand-edit the count line in `docs/testing.md` ("1155 tests across 71 files" on `3108603`).
- New diagnostic codes: `E516` (reserved by phase A), `E517` and `E518`. `E517` and `E518` were confirmed free on every remote branch on 2026-12-20, `followups-2026-12-20` included.
- **Run `npm install` in a fresh worktree before anything else.** Without its own `node_modules`, `@player1dsl/*` resolves to the main checkout's packages, whatever branch that is on. On 2026-12-20 this made `p1 check` refuse every `lanes` block with `E106`, as if phase A had never merged.

## Review Focus

1. **A lane count that does not divide the lines evenly.** The spare lines go to the last unsized lane, even when that is not the bottom lane. Its art is centred in its own height, and the frame is 262 lines. Ledger test in Task 3, picture in Task 5.
2. **Art at the maximum height, H - 1 rows.**
   - It is drawn on lane lines 0 to H - 2. Line H - 1 is blank, and `GRP0`/`GRP1` are 0 on the boundary below.
   - H rows is refused: `E516` for an authored height, and `E515` for a shared one.
   - Refusals in Task 3, picture in Task 5.
3. **All cars at x 159, including three close copies, which the reference never draws.**
   - Every boundary takes the far path.
   - Every car's first pixel is 2, with its copies 16, 32 or 64 to the right.
   - Every `HMOVE` is at clock 6, and the frame is 262 lines.
   - Task 5.
4. **A single-lane game, and a two-lane one.**
   - One lane after a HUD is 177 lines tall. `LaneLines` counts with `bpl`, so it cannot draw a lane taller than 128, and the art page cannot hold one. The block is refused with `E517`, naming the bytes needed. It is never drawn wrong.
   - Two lanes (88 and 89 lines) build and draw. The scene tested has no traffic lane. That is a choice of scene, not a claim that two lanes cannot hold traffic.
   - Task 3 and Task 5.
5. **A HUD with one score against two.**
   - With one score, the HUD draws one digit, and `GRP1` is 0 on all 12 HUD lines, even though P1 last drew lane 8's car.
   - Lines 12 to 191 are write for write those of the two-score build.
   - `sharedLatches` is `[]`.
   - Task 3 (latches) and Task 5 (picture).

## Decisions this plan makes (the design leaves them open)

- **Which code an over-full block gets.**
  - `E515` ("more lanes than fit") when the **shared** lanes' height is less than their art needs. Its message gives the lines left, the number of unsized lanes, the share each gets, and the share needed.
  - `E516` when an **authored** `height` is not taller than its art.
  - `E503`, as today, when every lane has a height and they do not fill 192 lines.
  - `E502` for a HUD without a height beside lanes: the lanes already take the remainder. Today `layout.ts` gives such a glyph group `lines: band.height ?? 0` (about line 317), so it would silently become 0 lines. Phase C raises `E502` in the lanes path of `layout()`, naming the lanes block. Decided by the coordinator on 2026-12-20 under the user's delegation.
- **The order the refusals are raised in** (decided by the coordinator on 2026-12-20 under the user's delegation). A test for one code must use a scene that passes every earlier stage.
  1. `layout()`: `E518` (no band), then `E502` (a band with no height beside lanes).
  2. `buildLedger`: `E503`, `E504` and `E515`.
  3. `checkLayout`: `E516` and `E517`, together.

  The coordinator's list put `E502` in `buildLedger`. It is raised in `layout()` here, because that is where the 0-line glyph group is made; `buildLedger` keeps its existing `E502` for other shapes.
- **`E517`: the lanes' art does not fit on one page.**
  - Every art pointer, plus its lane's largest Y, must stay on one page, so that no `(ptr),y` read crosses a page and the loop stays at 19 cycles.
  - The page holds `LaneBlank` (as many zeros as the tallest lane), then one region per distinct sprite (below below-padding, the art, above-padding).
  - Blank and the crosser's region are each at least as long as the tallest lane. So fitting on one page also keeps every lane at 128 lines or fewer, which `LaneLines`' `bpl` needs. One check covers both limits.
- **The comparison compares every write in lines 0 to 191 exactly, except a `WSYNC`'s clock.** Decided by the coordinator on 2026-12-20 under the user's delegation.
  - **The reason:** a `WSYNC`'s own clock changes no pixel. It records only when the CPU reached the end of its line.
  - In the reference, no TIA write follows a frog-lane branch (`bne .frogN`) on its line. The only write after it is the `WSYNC` that ends the line.
  - So where the assembler happens to place that branch can move only that `WSYNC`'s clock. If the branch crosses a page, it moves it by 3 clocks.
  - A `WSYNC` is still compared by line and by count. Every write after it is compared at its exact clock.
  - Task 2 shows both sides: a `nop` before a lane's `COLUBK` is caught, and a `nop` before a `WSYNC` is not, by design.
- **No HUD: refused in phase C (`E518`), and drawn in phase C2.** Decided by the coordinator on 2026-12-20 under the user's delegation.
  - `E518` fires when **the scene has no band**. The checker already refuses every other shape: an empty band is `E105`, and a band holding an actor or a playfield beside lanes is `E231` (`check.ts`, `collectLanes`). So a band that reaches `layout()` beside lanes holds only scores.
  - A score HUD is the only shape the reference measured: `LANES_AFTER_HUD_LINES` and the vertical-blank clean-up both follow one.
  - Its message: `lanes block "road" needs a band of scores above it`. Its hint says phase C2 draws lanes without one, and until then asks for a `band` of scores with a `height` above the lanes.
  - C2 must land before phase G, because phases F and G need the "no counters" variant.

## The reference frame, derived (predictions)

**With the HUD:** the reference's own table (`lanes.asm`, lines 43-66). Visible line v is frame line v + 40. The ledger rows, in visible lines:

| Row | Kind | First | Lines |
|---|---|---|---|
| HUD | glyphs | 0 | 12 |
| entry | lane-entry | 12 | 3 |
| lane 0 | lane | 15 | 17 |
| boundary 1, lane 1 | lane-boundary, lane | 32, 34 | 2, 17 |
| boundary 2, lane 2 | lane-boundary, lane | 51, 53 | 2, 17 |
| boundary 3, lane 3 | lane-boundary, lane | 70, 72 | 2, 17 |
| lane 4 | lane | 89 | 17 |
| boundary 5, lane 5 | lane-boundary, lane | 106, 108 | 2, 17 |
| boundary 6, lane 6 | lane-boundary, lane | 125, 127 | 2, 17 |
| boundary 7, lane 7 | lane-boundary, lane | 144, 146 | 2, 9 |
| boundary 8, lane 8 | lane-boundary, lane | 155, 157 | 2, 17 |
| lane 9 | lane | 174 | **18** |

**The design's example** (`frog-crossing-surface.p1`):
- The 10 lanes share 192 - 12 - 3 - 8 × 2 = 161 lines: 16 each, and the start gets 17.

**The art page** for the reference `.p1`:
- `LaneBlank` is 18 bytes.
- The frog's region is 5 + 8 + 5 = 18 bytes:
  - below-padding is the largest of 5 (17 lines), 1 (9 lines) and 5 (18 lines);
  - above-padding is the largest of 4, 0 and 5.
- The car's region is 5 + 8 + 4 = 17 bytes.
- Total 53 bytes, one page.
- A lane of height H with art h has BELOW = ⌊(H - h + 1) / 2⌋ and ABOVE = H - h - BELOW. Its pointer is `LaneArt_<sprite> - BELOW`.

## File structure

| File | Responsibility |
|---|---|
| `tests/goldens/roms.sha256` and `tools/rom-manifest.ts` (from PR 40) | Task 1 consumes them; Tasks 4 and 5 add the lanes ROMs to `CASES` |
| `tools/compiled-asm.ts`, `packages/assembler/test/dasm-parity.test.ts`, `.github/workflows/ci.yml` | Task 1: DASM parity for compiled ROMs, and the test that every committed `.p1` is accounted for |
| `tests/fixtures/p1/frog-crossing-reference.p1` | the `.p1` from `lanes.asm`'s header, in canonical form |
| `packages/emulator/test/support/lane-cases.ts` | phase B's 44 cases, copied rather than moved (moving them would change `lanes-reference.test.ts`) |
| `packages/emulator/test/support/lane-trace.ts` | `compareLaneFrames`, the comparison |
| `packages/emulator/test/lanes-comparator.test.ts` | the comparison against the reference and its patched copies |
| `packages/runtime/src/catalog.ts`, `entries.ts` | `RowGroupKind` gains `lane-entry`, `lane-boundary` and `lane`; the `lane-kernel` entry; the measured line constants |
| `packages/runtime/src/lanes.ts`, `packages/runtime/test/lanes.test.ts` | Task 3: `laneBelow`, `laneArtBytes` and `LaneArtRegion`. Task 4: `laneLinesRoutine`, `posLaneRoutine`, `laneArtPage`, `laneCleanup`, and the three emitters |
| `packages/compiler/src/layout.ts`, `ledger.ts`, `build.ts`, `ram.ts` | binding, row groups, the shared heights, `E502` beside lanes, `E515` to `E518`, wiring |
| `packages/emulator/test/lanes-emitted.test.ts` | the compiled reference `.p1` against `lanes.asm`, all 44 cases |
| `tests/fixtures/p1/lanes/*.p1`, `packages/emulator/test/lanes-scenes.test.ts` | the Review Focus scenes, compiled and run |
| `docs/SPEC.md`, `docs/kernel-measurements.md`, `docs/testing.md`, `docs/session-logs/<date>.md` | Task 6 |

## Decided by the coordinator on 2026-12-20, under the user's delegation

1. **The `WSYNC`-clock exception is accepted.** A `WSYNC` is compared by line and by count, not by clock, because its own clock changes no pixel. Task 2 keeps the demonstration that a `nop` before `COLUBK` is caught and a `nop` before `WSYNC` is not.
2. **No HUD is split out.** Phase C refuses it with `E518`. Phase C2 has its own plan file, is not yet scheduled, and must land before phase G.
3. **DASM parity failures in compiled tank-arena or rally go in a separate PR.** If Task 1 finds one, the builder stops and reports it, and the coordinator opens a fix PR first.
4. **The ROM manifest belongs to `ci-hardening`.** Phase C consumes it and adds the lanes ROMs.
5. **Phase A's `fmt` and `in color` findings** are being fixed on `followups-2026-12-20`.
6. **Decision 3's wording follows the reference.** Vertical blank undoes `GRP0`, `GRP1`, `NUSIZ1` and `COLUBK`, and `COLUP1` is set in the HUD's line-0 setup.
7. **The reference is `examples/frog-crossing/reference/lanes.asm`** everywhere, and a fresh worktree runs `npm install` before anything else.

After the independent plan review of `0e58980` (verdict REVISE), the coordinator also decided, on 2026-12-20 under the user's delegation:

8. **`E518` is "the scene has no band".** Its unreachable second case was dropped.
9. **`one-score.p1`'s hits rule scores `p0`,** the score that remains.
10. **`E502` is raised in the lanes path of `layout()`,** naming the lanes block.
11. **The every-`.p1` test also covers `examples/*/*.p1`.** Each example is in the manifest's `CASES`, full and `--static`, or in the refused list.
12. **Phase C2 moves to its own plan file,** not yet scheduled, and must land before phase G.

---

### Task 1: DASM parity for compiled ROMs, and every `.p1` accounted for, before any lane work

**Byte identity comes from PR 40 (`ci-hardening`, merged at `24024a0`).** Phase C consumes it and does not create a manifest. The coordinator decided this on 2026-12-20, under the user's delegation.
- The manifest is `tests/goldens/roms.sha256`. Its cases are `CASES` in `tools/rom-manifest.ts`, with names like `rally.static.bin`.
- `npm run rom-manifest` is the check, which CI's `rom-fingerprints` job runs. It builds every case twice.
- `npm run rom-manifest -- --write` writes the manifest. Run the check first, then write, then review the manifest's diff before committing it.
- `CASES` is hard-coded, and nothing yet catches a new example missing from it. This task's coverage test closes that gap.

**DASM parity is new.** The compiler's own output has never been through DASM: parity covers only hand-written `.asm` files. Phase C rewrites the composer, so this check comes first. A failure that already exists then shows up before any lane work, and every later push carries the check.

**Files:**
- Create `tools/compiled-asm.ts`.
- Modify `packages/assembler/test/dasm-parity.test.ts` and `.github/workflows/ci.yml`.

**Produces:**
- In `tools/compiled-asm.ts`, `COMPILED_SCENES: readonly { name: string; p1: string; static: boolean }[]`.
  - Names start with `compiled-`, so none collides with a fixture's `build/reference/<name>.bin`.
  - It starts with tank-arena and rally, full and `--static`, and every other committed `.p1` that builds.
- `REFUSED_SCENES: readonly { p1: string; code: string }[]`, beside it. It lists each committed `.p1` that does not build, with the code it is refused with.
  - It starts with `tests/fixtures/p1/frog-crossing-surface.p1` (`E515`).
  - Each later task moves a scene from `REFUSED_SCENES` to `COMPILED_SCENES` once it builds. A scene the compiler starts or stops refusing is then a visible change, never a silent exclusion.

- [ ] Confirm `npm run rom-manifest` passes on this branch's base, before any change. Never re-record a tank-arena or rally line: a changed hash there is a regression in phase C.
- [ ] Write the failing tests in `dasm-parity.test.ts`:
  - "assembles each compiled ROM to the same 4096 bytes as DASM": `build(...).rom` against `build/reference/<name>.bin`. Use `skipIf`, with a reason, when DASM's output is absent.
  - "the assembly DASM read is today's": when `build/compiled/<name>.asm` exists, it equals `build(...).source`.
  - "every committed .p1 is either compiled or refused with its code".
    - Glob `examples/*/*.p1` and `tests/fixtures/p1/**/*.p1` (recursive, so `tests/fixtures/p1/lanes/` is covered).
    - Assert the glob found at least 2 examples and at least 1 fixture, then require each file in exactly one of the two lists.
    - A refused scene must be refused with exactly its listed code.
  - "every example is in the ROM manifest's CASES, full and --static, or refused". Import `CASES` from `tools/rom-manifest.ts`. For each `examples/*/*.p1`, require a case with `static: false` and one with `static: true` whose `example` resolves to it, or an entry in `REFUSED_SCENES`.
  - Watch each go red: remove `rally.static.bin` from a copy of `CASES` passed in, and remove one fixture from `REFUSED_SCENES`. Each is reported by name.
- [ ] Write `tools/compiled-asm.ts`, which writes `build/compiled/<name>.asm` for each compiled scene. In CI's `dasm-parity` job, before "Byte parity against DASM", add a step that runs `npx tsx tools/compiled-asm.ts`, then `for f in build/compiled/*.asm; do sh tools/build-asm.sh "$f"; done`.
- [ ] Run `npx vitest run packages/assembler`, and commit the tests and then the tool. **Then** push, and read the CI result.
- [ ] **If compiled tank-arena or rally differs from DASM, stop and report it.** The coordinator opens a separate fix PR first (decided on 2026-12-20 under the user's delegation). Phase C does not fix it.

### Task 2: The reference `.p1` and the comparison, proved on the reference alone

**Files:**
- Create `tests/fixtures/p1/frog-crossing-reference.p1`.
- Create `support/lane-cases.ts`, `support/lane-trace.ts` and `lanes-comparator.test.ts`, all under `packages/emulator/test/`.

**Produces:**
- `LANE_CASES: readonly LaneCase[]`, with `LaneCase { frogLane; frogX; carX: Record<number, number>; scores: [number, number]; absent?: readonly string[] }`. These are `lanes-reference.test.ts`'s `CASES` and `WIDE`, 44 in all, with the wide patterns `{1:7, 2:150, 3:33, 5:159, 6:101, 7:149, 8:157}` and `{1:158, 2:3, 3:155, 5:60, 6:152, 7:0, 8:91}` literal.
- `LaneFrame { frame: FrameResult; start: Readonly<Record<string, number>> }`. `start` is each state register's value as line 40 begins. Build it as `field-band.ts`'s `traceCase` builds `bandStart`:
  - copy `machine.tia.registers` before the traced frame runs;
  - then apply that frame's writes before line 40.

  Registers written only at reset are then included, and a trace of one frame alone would miss them.
- `runLaneCase(rom: Uint8Array, symbols: ReadonlyMap<string, number>, c: LaneCase): readonly LaneFrame[]`. It settles two frames, writes RAM by phase A's names (`frog_x`, `frog_lane`, `traffic_x_<i>`, `p0_score`, `p1_score`), and returns two traced frames.
  - It **throws** when a name it would write is not in `symbols`, unless the case lists that name in `absent`, which then means the scene really has no such state. It never skips a write silently.
  - Test it: a case writing `traffic_x_4` to the reference throws, naming `traffic_x_4`; the same case with `absent: ['traffic_x_4']` runs.
- `compareLaneWrites(reference: FrameResult, compiled: FrameResult, firstLine: number, lastLine: number): string[]`: part 2 below, for any range of frame lines.
- `compareLaneFrames(reference: LaneFrame, compiled: LaneFrame): string[]`. It returns `[]` when the two frames agree. Otherwise it returns one message per difference, each naming the line, the clock and the register. It compares:
  1. the frame split: both 262 lines, 3/37/192/30;
  2. every TIA write on frame lines 40 to 231, in order, as (line, clock, register, value):
     - a strobe's value is dropped (`ignoresValue`, SPEC §11.1);
     - a `WSYNC` is compared by line only (see "Decisions");
  3. the state lines 40 on start from, in two halves:
     - **the lanes' leftovers:** `NUSIZ1`, `COLUBK`, `GRP0` and `GRP1` must each be **written in this frame's vertical blank**, on frame lines 3 to 39, in both ROMs. A frame that leaves one to an earlier frame's write is a difference. This is decision 3's guard, so it must not be loosened to make a case pass.
     - **by value only:** `start`'s `COLUBK`, `COLUP0`, `COLUP1`, `NUSIZ0`, `NUSIZ1`, `GRP0`, `GRP1`, `REFP0`, `REFP1`, `PF0`-`PF2`, `CTRLPF`, `VDELP0`, `VDELP1`, `ENAM0`, `ENAM1`, `ENABL`, `HMP0` and `HMP1`. Many of these are written only at reset, or first on line 40, and that is fine.
  4. `drawn(frame)`'s P0 and P1 rows, record for record. These hold the digits' positions, which vertical blank set.

Vertical blank and overscan writes are not compared. The reference marks them as scaffolding, and it keeps its own `hit` byte there.

- [ ] Write `frog-crossing-reference.p1`, the `.p1` in `lanes.asm` lines 123-189, in canonical form. Add it to `REFUSED_SCENES` under `E515` in the same commit; Task 4 moves it.
- [ ] Write the failing tests in `lanes-comparator.test.ts`:
  - "the reference .p1 is the one in lanes.asm's header": extract the commented block, assert it has more than 60 lines, then compare it with the fixture's text, comment header aside.
  - "p1 fmt leaves the reference .p1 unchanged".
  - "reads 44 cases, 20 of them with a different x in every lane".
  - "finds nothing between the reference and itself, in every case, on both frames".
  - Each of these finds differences in the cases named, and only those. Every patch goes through `fixtureSource`:
    - **One `nop` before `stx COLUBK` in `LaneLines`.** It is caught at clock 60 instead of 54, on every lane line, in every case. Phase B's blank check could not see it.
    - **Lane 3 placed from `traffic_x_2`.** It is caught in the 20 wide cases, and in none of the 24 where every car shares one x.
    - **A second `nop` on `PosLaneX`'s far path.** It is caught as `HMOVE` at clock 12, only on the boundaries of lanes whose car x is 150 or more.
    - **Vertical blank's `sta NUSIZ1` replaced by a read.** It is caught as "NUSIZ1 not written in vertical blank", in every case. That is the leftovers half of part 3.
    - **One `nop` before the HUD's `sta COLUP1`.** It is caught at its clock on line 0, 6 clocks later. This is decision 3's write, which has no spare cycles.
    - **One `nop` after `sta frogPtr` in lane 1's setup.** It is **not** caught: it moves only the `WSYNC` that ends line 33. Comment it as the stated width of the exception.
- [ ] Run `npx vitest run packages/emulator/test/lanes-comparator.test.ts`, and see every test fail, because the support code does not exist yet. Commit the tests. Then write the support code, run the tests again until they pass, and commit.

### Task 3: Layout, binding, the shared heights and the refusals

**Files:**
- Create `packages/runtime/src/lanes.ts` and `packages/runtime/test/lanes.test.ts`, with `laneBelow`, `laneArtBytes` and `LaneArtRegion` (moved here from Task 4: `E517` needs them, and their tests come before the code that uses them).
- Modify `packages/runtime/src/catalog.ts`, `entries.ts` and `select.ts`, only if selection needs it.
- Modify `packages/compiler/src/layout.ts` and `ledger.ts`.
- Modify `packages/compiler/src/build.ts`: `checkLayout` gains `E516` and `E517`, `kernelObjects` counts the lanes block's objects, and `build()` keeps refusing lanes with `E515` until Task 4.
- Create the fixtures `tests/fixtures/p1/lanes/no-hud.p1` (`E518`) and `one-lane.p1` (`E517`), each with a header comment naming its refusal, and add both to `REFUSED_SCENES`.
  - `no-hud.p1` is the reference `.p1` with `band hud` removed **and both `score ... += 1` actions removed**, keeping `frog returns to start`. With the scores gone those actions are `E208` in the checker, which would hide `E518`. Phase C2 reuses this file.
- Tests: `packages/compiler/test/layout.test.ts`, `ledger.test.ts`, `latches.test.ts`, `packages/cli/test/cli.test.ts`, and `packages/runtime/test/entries.test.ts` and `select.test.ts`.

**Interfaces:**
- Consumes: `SceneIr.lanes: LanesIr | null`, from phase A.
- Produces:
  - `RowGroupKind` gains `'lane-entry' | 'lane-boundary' | 'lane'`.
  - `RowGroup.lines: number | 'remainder' | 'shared'`.
  - New optional fields: `RowGroup.lane?: number`, the lane's index (on `lane` and `lane-boundary`), and `RowGroup.minLines?: number`, the art's height + 1 (on `lane`).
  - `LedgerRow.lane?: number`, new: `ledger.ts`'s `LedgerRow` (about lines 25-35) has no such field today. It is copied from the row group, so tests and `p1 check`'s table can name a row's lane.
  - Runtime constants: `LANE_BOUNDARY_LINES = 2` and `LANES_AFTER_HUD_LINES = 3`. Their comments cite `lane-position.asm` and `lanes.asm`. `LANES_AFTER_HUD_LINES` is not `repositionLines(1)`: the mechanism differs, and only the count agrees.
  - The catalog entry `lane-kernel`:
    - `summary`: one line naming `lanes.asm` as its source;
    - `perLineData: true`, since every lane line reads its art through `(ptr),y`;
    - `applies: { kinds: ['lane-entry', 'lane-boundary', 'lane'], objects: 2, copies: 'hardware-nusiz', ball: false, playfield: false }`;
    - `cost: { entryLines: 0, exitLines: 0 }`;
    - `writes`: `COLUBK`, `COLUP0`, `COLUP1`, `NUSIZ1`, `GRP0`, `GRP1`, with the hardware's timing classes.
  - The bindings, with band = the lanes block's name: `{ holder: <crosser>, object: 'p0' }` and `{ holder: 'traffic', object: 'p1' }`.
  - `LayoutIr.vblank` does not gain the crosser. It is placed after the HUD, and phase C2 changes that for a scene with no HUD.
  - In a new `packages/runtime/src/lanes.ts`:
    - `laneBelow(height: number, artHeight: number): number`, which is ⌊(height - artHeight + 1) / 2⌋;
    - `laneArtBytes(tallest: number, regions: readonly LaneArtRegion[]): number`, where `LaneArtRegion { sprite: string; rows: readonly number[]; below: number; above: number }`. It is `tallest` plus each region's below + rows + above. The regions are one per distinct sprite, covering every lane it is drawn in; the crosser's covers every lane.

- [ ] Write the failing tests first, with these values. The ledger rows are in frame lines, so add 40 to the tables above. Every refusal test uses a scene that passes each earlier stage (see "The order the refusals are raised in").
  - `lanes.test.ts`:
    - "laneBelow gives 5, 1 and 5 for 8-row art in 17, 9 and 18 lines";
    - "laneArtBytes is 53 for the reference .p1";
    - "laneArtBytes is 354 for one 177-line lane, and 260 for the 120/20/35 scene below".
  - `ledger.test.ts`:
    - "lays out the reference .p1 as its frame table". Assert every row's (kind, lane, lines, firstLine), as in "The reference frame, derived".
    - "shares 161 lines among the design's 10 lanes: 16 each, 17 for the start".
    - **Review Focus 1:** "gives the spare lines to the last unsized lane, not the bottom one". Use the reference `.p1` with `lane start height 20` and lane 7 unsized:
      - 12 + 3 + 14 + 20 = 49 fixed, so 143 lines are left for 9 lanes: 15 each;
      - lane 8 gets 15 + 8 = **23**;
      - lane 7 gets 15, and the start 20.
    - **Review Focus 2:** "E515 when the shared lanes are shorter than their art". Use the design's example with the frog and the car at 16 rows: lanes are 16 lines and need 17. The message contains `161`, `10` and `16`.
  - `layout.test.ts`:
    - "E518 for a scene with no band", at the lanes block, with the message and hint above. Use `tests/fixtures/p1/lanes/no-hud.p1`, listed in `REFUSED_SCENES` under `E518`.
    - "E502 for a HUD with no height beside lanes", naming the lanes block. The known-positive is the same scene with `height 12`, which lays out.
    - "E516 for art as tall as its authored lane". Use the reference `.p1` with lane 7 at `height 16` and a new 16-row sprite `truck`, used only in lane 7; every other lane keeps the 8-row car. The shared lanes are then (192 - 12 - 3 - 14 - 16) / 9 = 16 lines, and the start 19, so `E515` does not fire first. The message names `truck`, 16 rows and lane 7. A 15-row `truck` is accepted, and so is a 15-row crosser in the same scene, whose shortest lane is 16.
    - "E516 for a crosser as tall as the shortest lane": the reference's lane 7 (`height 9`) with a 9-row frog. An 8-row frog is accepted.
    - "E510 for a crosser at x 150". Traffic at x 159 is accepted.
    - "binds the crosser to P0 and traffic to P1, in the lanes block's band".
    - "binds traffic to P1 when no lane has traffic". Use two lanes and `when frog hits traffic: score p1 += 1`. `sharedLatches` returns `[]` and does not throw. On `3108603`, the checker accepts this scene, and only `E515` stops it.
    - "E516 and E517 are reported together", both codes in one `P1Error`. Use the 120/20/35 scene below with a 20-row car in the 20-line lane: `E516` for 20 rows in 20 lines, and `E517` for 120 + 120 + 20 = 260 bytes.
    - **Review Focus 4:** "E517 for one lane after a HUD" (`tests/fixtures/p1/lanes/one-lane.p1`, listed in `REFUSED_SCENES` under `E517`). The lane is 177 lines, so the page needs 177 + 177 = 354 bytes, and the message says 354. On `3108603` the checker accepts a one-lane block, so this test is reachable.
    - "Two lanes are accepted": 88 and 89 lines, 89 + 89 = 178 bytes.
    - "E517 for authored heights whose art outgrows the page while every lane is under 128". Use three lanes of heights 120, 20 and 35, with traffic in the 20-line lane: Blank 120, the frog 56 + 8 + 56, and the car 6 + 8 + 6, which is 260 bytes.
  - `latches.test.ts`:
    - "sharedLatches is [] on the design's example";
    - "E514 with score p1 at (64, 2)";
    - **Review Focus 5:** "[] with one score in the HUD".
  - `cli.test.ts`, replacing the phase A case "p1 check refuses the fixture with E515":
    - "p1 check accepts the design's example and prints every lane's height", with 10 `lane` rows and `192 of 192`;
    - "p1 check gives E515 with the line count for 20 lanes".
    - The `build` and `build --static` cases still expect `E515` until Task 4, and still contain `lanes block "road"`: `cli.test.ts` (about line 230) asserts that text, so the interim message keeps it.
- [ ] Run `npx vitest run packages/compiler packages/cli packages/runtime`, and see them fail.
- [ ] Implement:
  - `layout()` stops refusing lanes. It raises `E518` when the scene has no band, and `E502` when the band has no height. Otherwise it binds them, adds the crosser to `unplaceableX`, and emits the row groups top down:
    - the HUD's glyph group;
    - `lane-entry`, with lines `LANES_AFTER_HUD_LINES`;
    - for each lane: a `lane-boundary` of `LANE_BOUNDARY_LINES` if it has traffic, then a `lane` row group (`lines` = its height or `'shared'`, `minLines` set).
  - `E516` and `E517` go in `checkLayout`, which `p1 check` and `build` share. `E517` needs the ledger's heights and `laneArtBytes`.
  - `buildLedger` adds the shared mode and `E515`.
  - `build()` raises `E515` after `checkLayout`, until Task 4: `lanes block "road": the lane kernel is not emitted yet`.
  - `kernelObjects` counts the lanes block's two objects, and never takes `Math.max()` of nothing.
- [ ] Run the three packages and the whole suite (`npm test`). Commit the tests first, then the code.

### Task 4: The lane kernel, held to the reference

**Files:**
- Modify `packages/runtime/src/lanes.ts` (from Task 3), `emit.ts` (`EMITTERS`) and `index.ts`, and `packages/compiler/src/build.ts` and `ram.ts`.
- Tests: `packages/runtime/test/lanes.test.ts` (from Task 3) and `packages/emulator/test/lanes-emitted.test.ts`, and update `packages/cli/test/cli.test.ts`.

**Interfaces:**
- Consumes: Task 3's row groups and bindings; Task 2's `LANE_CASES`, `runLaneCase` and `compareLaneFrames`.
- Produces, in `@player1dsl/runtime`:
  - `laneLinesRoutine(): string[]`: `lanes.asm` lines 625-637, `align 16` included, with the pointers renamed `lanePtr0` and `lanePtr1`.
  - `posLaneRoutine(): string[]`: lines 688-725, instruction for instruction.
  - `laneArtPage(tallest: number, regions: readonly LaneArtRegion[]): string[]`. It emits `align 256`, `LaneArt`, `LaneBlank` (`tallest` zeros), then for each region: `below` zeros, the label `LaneArt_<sprite>`, the rows **bottom row first**, and `above` zeros. It ends with `LaneArtEnd`.
  - `laneCleanup(background: number): string[]`: the vertical-blank fragment `GRP0`, `GRP1`, `NUSIZ1` = 0 and `COLUBK` = background, ending in `sta WSYNC`.
    - It goes **first in setup**, on the line the `VSYNC` write ends, before the blank rules and the glyph pointers.
    - Because it ends in `WSYNC`, the glyph block's `before` (today `vblankFirstLine()` when there are no blank rules) is `[]`.
    - It is charged one line: `setupLines` gains 1, and `checkBudget` is given its code in the fragment list and the line in its count.
  - The `lane-kernel` row in `EMITTERS`: `{ 'lane-entry': emitLaneEntry, 'lane-boundary': emitLaneBoundary, lane: emitLane }`. `RowGroupContent` gains `lane?: LaneContent`.
- Each emitter's code is the reference's, in the composer's split. The composer emits `setup[i]`, then `hoist[i+1]`, then `body[i]`. The lane emitters put their pointer code in `setup`, and **every lane `hoist` is `[]`**, so nothing lands before the previous lane's `jsr LaneLines`.
  - A traffic lane's `setup` runs on its boundary's second line (`lanes.asm` lines 99-101 and 418-433), not on the previous lane's last line.
  - A lane without traffic has no boundary. Its `setup` runs on the previous row's last line, after that row's `jsr LaneLines` returns, as lines 480-490 do.
- The pieces:
  - `lane-entry` body: lines 391-397 (`COLUP0`, `PosObjectX` for P0 from `<crosser>_x`, `COLUBK` = 0).
  - `lane-boundary` body: lines 414-421 (`ldx` car colour, `ldy` `NUSIZ1`, `lda traffic_x_<i>`, `jsr PosLaneX`, `COLUBK` = 0, `stx COLUP1`, `sty NUSIZ1`).
  - `lane` setup: lines 422-432. For a lane without traffic, lines 480-490: `carPtr` is `LaneBlank`.
  - `lane` body: `jsr LaneLines`, and for the last lane also `sta WSYNC` (line 597).
- `NUSIZ1`, by count and spacing:

  | | close | medium | wide |
  |---|---|---|---|
  | 1 copy | 0 | 0 | 0 |
  | 2 copies | 1 | 2 | 4 |
  | 3 copies | 3 | 6 | refused (`E237`) |

- RAM:
  - `lanePtr0` and `lanePtr1` are 2 bytes each, from the one allocator, so `p1 check`'s map includes them.
  - Their high bytes (`>LaneArt`) are written once, in reset's init.

- [ ] Write the failing tests:
  - `lanes.test.ts`:
    - "posLaneRoutine is lanes.asm's PosLaneX, instruction for instruction". Extract it from the file, and assert first that the extraction found 30 or more lines.
    - The same for `laneLinesRoutine`, with its own guard: `LaneLines` is 13 lines, so assert the extraction found exactly 13.
    - "PosLaneX's divide loops stay on one page behind every amount of preceding code from 0 to 255 bytes", after `positioning-routine.test.ts`.
  - `lanes-emitted.test.ts`. **Every check here runs all 44 `LANE_CASES`, on both frames**, unless it says otherwise.
    - "a static build of the reference .p1 matches lanes.asm in every case, on both frames": `compareLaneFrames` returns `[]` for each of the 44 cases. This is decision 2's test.
    - "the art page, LaneLines and PosLaneX's loops each sit on one page", read back from the assembled symbols. Known-positive: the build's source with `align 256` removed before `LaneArt` and 200 bytes of padding put before it; the check names `LaneArt`.
    - "the compiled reference spends 19 cycles of blank writes a lane line": `COLUBK` at clock 54. Known-positive: Task 2's `nop` before `stx COLUBK`, applied to the emitted source.
    - "every lane's NUSIZ1 is the table's", including mode 3 through a one-line edit of the reference `.p1`. Known-positive: the emitted source with lane 2's `NUSIZ1` load changed from 1 to 2; the check names lane 2. Patch the text as it actually appears in `build(...).source` (likely `ldy #$01`, not `ldy #1`), and assert first that the patch matched exactly once.
    - "every lane line's COLUBK is its ledger row's colour". Known-positive: the reference `.p1` built, then its source patched so lane 4's colour constant is lane 5's; the check names lane 4.
    - "every boundary's HMOVE is at clock 6 when its car x is 150 or more". Known-positive: Task 2's second `nop` on the far path, applied to the emitted source.
    - "the vertical-blank clean-up is charged one line". The build's vertical-blank line count includes it, and its `GRP0`, `GRP1`, `NUSIZ1` and `COLUBK` writes are on frame lines 3 to 39. The known-positive is the same build with that line not charged: it gives a 263-line frame.
    - "each WSYNC is on the line the ledger gives, with a margin". A clock bound alone cannot fail: the trace clock runs 0 to 227, and a store that is too late lands on the next line at a low clock. So, for each lane's last line and each boundary's second line:
      - exactly one `WSYNC` is written on that frame line, and none of that row's writes spill onto the next;
      - its clock is at most the reference's clock for the same row plus 3, the branch-placement allowance. Measure the reference's clocks first and record them, with each one's margin to clock 227, in `kernel-measurements.md`; that is the stated margin.
      - **Known-positive for the count half:** the emitted source with enough `nop`s before the last lane's closing `sta WSYNC` to push the store past clock 227 (count them from the reference's measured clock). The check reports line 231 with no `WSYNC`, and names it.
      - **Known-positive for the +3 bound:** the emitted source with **one** `nop` before the last lane's closing `sta WSYNC`. In the reference that store lands at clock 93 on frame line 231: `LaneLines` returns at cycle 29, the store completes on cycle 32, and the clock is (32 - 1) × 3. One `nop` gives clock 99, still on line 231, so the count half passes; the bound 93 + 3 = 96 must fail, naming line 231 and clock 99. `compareLaneFrames` cannot catch this, because of the `WSYNC` exception, so this is the only proof that the bound can fail.
  - `cli.test.ts`: "p1 build --static writes a 4096-byte ROM for the design's example", and "p1 build refuses it with E708, naming the `reaches` rule". `lowerRules` throws on `game.reaches` before any action is lowered (`build.ts`, about lines 751-752), so the message names `"when frog reaches"`, not the hop.
  - **Decision 7's wiring, in `lanes-emitted.test.ts`.** Use `tests/fixtures/p1/lanes/hits-only.p1`: the reference `.p1` with `every frame` and `reaches` removed, and the hits rule reduced to `score p1 += 1`. It is a **full** build, so the latch is read in overscan by the existing `lowerCollision`.
    - "p1_score rises by exactly 1 over 5 frames with the frog on lane 1's car". Set `frog_lane` 1, `frog_x` 40 and `traffic_x_1` 40. `frog_traffic_hit` debounces it.
    - "p1_score stays 0 with the frog one lane below, at the same x". Set `frog_lane` 2 with `traffic_x_2` 100.
    - Nothing moves in this scene, so RAM written after the settle frames stays put.
- [ ] Move `frog-crossing-surface.p1` and `frog-crossing-reference.p1` from `REFUSED_SCENES` to `COMPILED_SCENES`, `--static`. Add `hits-only.p1` as a full build.
- [ ] Add these three scenes to `CASES` in `tools/rom-manifest.ts`, full or `--static` as above (`p1 build` takes a `.p1` path as well as a directory). Run `npm run rom-manifest` and see it name the three, then `npm run rom-manifest -- --write`, in the commit that makes them build. Review the diff: it adds lines and changes none.
- [ ] Run them and see them fail. Implement, run `npx vitest run packages/runtime packages/emulator packages/cli`, then the whole suite, then `npm run rom-manifest`. Commit the tests first.
- [ ] If any case differs: read the difference, find the instruction that causes it, and fix the emitter. Never fix the comparison. If the reference is wrong, change it by hand in its own commit and rerun `lanes-reference.test.ts`.

### Task 5: Shapes beyond the reference

**Files:** create `tests/fixtures/p1/lanes/uneven.p1`, `max-art.p1`, `all-at-159.p1`, `two-lanes.p1` and `one-score.p1`, each with a header comment saying what it changes and why. All but `max-art.p1` are a few lines away from `frog-crossing-reference.p1`; `max-art.p1` is the design's example with its two sprites at 15 rows. Create `packages/emulator/test/lanes-scenes.test.ts`.

**Consumes:** Tasks 3 and 4.

Every scene runs on two consecutive frames, after two to settle. Each `expect` holds the predicted value, written before the first run.

**The cases.** Every scene runs all 44 `LANE_CASES` through `runLaneCase`, except where stated:
- `two-lanes.p1` runs its own 4 cases, the frog in lanes 0 and 1 at x 0 and 149, with every `traffic_x_<i>` listed in `absent`. The 44 put the frog in lanes this scene does not have.
- `one-score.p1` runs the 44 with `p1_score` listed in `absent`.
- `all-at-159.p1` runs the 44 with every `carX` replaced by 159. Its cars are at 159 **in the source**, and the cases write the same 159, so the check does not depend on which one wins.
- A scene whose traffic lanes differ from the reference's lists the `traffic_x_<i>` it lacks in `absent`.

- [ ] Write the failing tests:
  - Every scene: "is 262 lines, 3/37/192/30".
  - Every scene: "its COLUBK on every visible line is the ledger's lane colour, or black on a boundary's second line, or the previous lane's colour on its first". This is phase B's frame table, rebuilt from the ledger rows.
  - **Review Focus 1, `uneven.p1`:** "lane 8 is 23 lines, visible 149-171, and its car's top row is on lane line 7". Its BELOW is ⌊16 / 2⌋ = 8. Lane 7 is 15 lines, at 132-146, and the start is 20, at 172-191.
  - **Review Focus 2, `max-art.p1`:** the design's 16-line lanes, a 15-row car and a 15-row frog. The 44 cases have no `carX` for lane 4, so `traffic_x_4` stays at its authored 60 in every case; the test carries a comment saying so.
    - "each car is on lane lines 0 to 14, and line 15 is blank".
    - "the frog is on lane lines 0 to 14 of a 16-line lane". In the default state the frog sits in the 17-line start, so this reads the cases whose `frogLane` is not the start: those place it in 16-line lanes through RAM.
    - "GRP0 and GRP1 are 0 on every boundary line".
    - Known-positive: the build's emitted source with lane 1's car pointer offset changed from `- 1` to `- 0`, then reassembled. That is the spike's centring. It puts lane 1's car on lines 1-15, and `GRP1` is non-zero on the boundary below lane 1.
  - **Review Focus 3, `all-at-159.p1`:** every car at 159; lane 2 `copies 3 close`, lane 6 `copies 3 medium`, lane 8 `copies 2 wide`.
    - "every car's first pixel is 2, with copies at 18 and 34 (lane 2), 34 and 66 (lane 6), and 66 (lane 8)". Read it through `Objects`' presence.
    - "every HMOVE after the HUD is at clock 6".
    - Stella spot-check, by the orchestrator: lane 2's three close copies at x 159, first pixel 2 and copies at 18 and 34, wrapping as the emulator says. Record the verdict in `kernel-measurements.md`.
  - **Review Focus 4, `two-lanes.p1`:** goal and start only.
    - "lanes of 88 and 89 lines".
    - "the frog drawn whole in each".
    - "GRP1 is 0 on every lane line": no traffic, so the car pointer is `LaneBlank`.
  - **Review Focus 5, `one-score.p1`:** the reference with `score p1` removed, and its hits rule changed from `score p1 += 1` to `score p0 += 1`, so the remaining score is the one used. Without that change the scene is `E208`, `no state named "p1_score"`. The header comment says so.
    - "GRP1 is 0 on all 12 HUD lines and one digit is drawn at 63".
    - "lines 12 to 191 match the two-score build write for write", in all 44 cases, through `compareLaneWrites(..., 52, 231)`. The starting state is not compared here: `COLUP1` legitimately differs until the first boundary writes it.
    - Read the HUD lines through `drawn()`, not `laneRows`. `COLUP1` is not written before the first boundary in this scene, and `laneRows` refuses a register never written.
- [ ] Add the five scenes to `COMPILED_SCENES`, `--static`, and to `CASES`. Run `npm run rom-manifest`, then `npm run rom-manifest -- --write`, and review the diff: it adds lines and changes none.
- [ ] Run, record each result beside its prediction, implement any fix in the emitter, and commit the tests first.

### Task 6: The docs, and the PR

**Files:** modify `docs/SPEC.md`, `docs/kernel-measurements.md` and `docs/testing.md`; create `docs/session-logs/<date>.md`.

- [ ] Confirm CI's `dasm-parity` job compared every scene in `COMPILED_SCENES` and skipped none. Read the job's log for the count.
- [ ] Docs:
  - **SPEC:**
    - §4.3's `E514` paragraph: the lanes exception, since the crosser is drawn in one lane a frame and `traffic` counts as bound to P1.
    - §4.4: the lanes are drawn. Name the three row-group kinds and the shared heights.
    - §13: `E515` narrowed, `E516` in the design's wording, and `E517` and `E518` new. Also `E502` beside lanes, and the `E515`/`E708` paragraph updated.
    - The design's "The picture" says a lanes scene needs a band of scores until phase C2.
  - **`kernel-measurements.md`:** "The compiled lane kernel": each prediction from Tasks 4 and 5 beside its measurement.
  - **`testing.md`:** the new rows, and the changed rows for the files under "Changes to existing tests". Not the count line.
  - **Session log:** the decisions above, and any contradiction between a prediction and a measurement, with both recorded.
- [ ] Run `npm run check`. Push, run `git rev-parse HEAD origin/lane-crossing-phase-c`, and open the PR. Its "Changes to existing tests" lists at least:
  - `layout.test.ts`: phase A's "E515 from layout() for the fixture's lanes block" is replaced by Task 3's tests.
  - `cli.test.ts`: phase A's three `E515` cases become `check` and `build --static` accepting, and `build` refusing with `E708`.
  - `dasm-parity.test.ts`: the new cases.
  - `tests/fixtures/p1/frog-crossing-surface.p1`: its header comment, which says phase C refuses it.
  - Any other changed line in a test file that existed before the branch.

  An independent test audit runs beside the review. For the two `E515` tests, the auditor checks that the replacements still fail when `layout()` lets through a block that cannot be drawn. That means deleting the `E515`, `E516` and `E517` checks in turn.

## Out of scope

- **Rules:** traffic movement, hops, `reaches`, `returns`, and `returns` clearing the contact flag are phase D's. The playtester's `traffic` lookup is phase F's.
- **Phase A's review findings, parser and formatter work with no drawing in them.** Branch `followups-2026-12-20`, in flight, fixes both:
  - `p1 fmt` writes `color ` with a trailing space for an actor or crosser with no colour (`format.ts`, `actor()` and `crosser()`). The result does not parse back the same.
  - `actor frog uses frog at 76 in color green` takes `color` as the lane's name, then reports `green` as an unknown attribute (`E118`). It should be `E117`, "expected a lane after `in`", because `color`, `controls` and `velocity` cannot be lane names.
- **A scene with no HUD.** Phase C refuses it with `E518`. [Phase C2's plan](2026-12-20-lane-crossing-phase-c2.md) draws it.
- **A smarter art page.** Sharing Blank with the art's padding would admit taller lanes, but `bpl` would then need its own limit. One page, laid out simply, is one rule.

## Left open on purpose

- The ledger's note text for each lane row, as long as it names the lane's index and colour.
- How `RowGroupContent.lane` is shaped, as long as the emitted instructions are the reference's.
- Whether the comparison also prints the first differing frame line in full. It is a debugging aid, not a requirement.
