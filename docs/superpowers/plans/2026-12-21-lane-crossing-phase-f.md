# Lane crossing phase F: the playtester for lanes — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The playtester plays a lanes game (`traffic moves`, `hops`, `reaches`, `returns`, `frog hits traffic`) beside an independent interpreter and compares RAM, picture, colours and frame length every frame. It also gets input plans that express one hop, and a variant generator for the fourth check.

**Architecture:** `packages/playtest` keeps its shape. The interpreter learns the lanes forms, with their semantics taken from the design and SPEC §4.3/§4.4, never from the compiler. A new `lanes-geometry.ts` holds where lanes, art and copies are drawn, and the picture and the sizes check use it. `input.ts` dispatches a lanes game to its own plan, built from press-release hops. `variants.ts` edits a lanes `.p1` and judges each edit: it agrees, or it is refused with a `P1Error`. Two seams make the cross-check provably able to fail. One is a power-on input on `Run`. The other is an optional interpreter or picture factory on `play`, for planted mutants.

**Tech Stack:** TypeScript on Node (npm workspaces), vitest 5, Biome, tsx. Our own emulator (`@player1dsl/emulator`).

**Spec:** `docs/superpowers/specs/2026-12-19-lane-crossing-design.md` (the design) and `docs/SPEC.md` §4.3 and §4.4, as phase D left them. Executors read both. The playtester's own rules are in `packages/playtest/README.md` and `docs/testing.md`.

**Execution:** subagent-driven, chosen by the coordinator. **The builder must be someone other than phase C's and phase D's builder** (design, phase table, row F).

## Global Constraints

- **Independence (the point of this phase).** The interpreter, the geometry and the input plans are written from the design and SPEC text this plan cites.
  - The builder **must not open** anything under `packages/compiler/src` or `packages/runtime/src`. The one exception is `packages/compiler/src/ir.ts`, for the IR's types and doc comments, which the existing interpreter already cites.
  - The builder must not open any test file that knows the lanes kernel or rules, because they hold phases B, C and D's own model. By name:
    - `packages/emulator/test/`: `lanes-*.test.ts` (eight files), `positioning-gap.test.ts`, and `support/lane-model.ts`, `lane-reference.ts`, `lane-cases.ts`, `lane-play.ts`, `lane-trace.ts`, `lane-rows.ts`;
    - phase E's coming `packages/emulator/test/frog-crossing-behaviour.test.ts` and `support/lanes-shown.ts`;
    - `packages/compiler/test/`: `rules.test.ts`, `build.test.ts`, `check.test.ts`, `budget.test.ts`, `latches.test.ts`, `layout.test.ts`, `ledger.test.ts`, `support/lane-scenes.ts`;
    - `packages/runtime/test/lanes.test.ts` and `entries.test.ts`;
    - and any other test, tool or note that names lanes, frog or traffic, except the `.p1` fixtures: `packages/cli/test/cli.test.ts`, `tools/lanes-stella.ts`, `packages/runtime/test/select.test.ts` and the notes in `build/stella/` among them.
  - The builder must not open `examples/frog-crossing/reference/*.asm`; the phase B, C, C2 and D plans (`docs/superpowers/plans/2026-12-2*-lane-crossing-phase-{b,c,c2,d}.md`), which carry kernel and lowering code; `docs/kernel-measurements.md`'s section "The lanes rules"; or the phase D section of `docs/session-logs/2026-12-21.md`. Any fact this plan needs from them is quoted here.
  - The builders of Tasks 1 to 4 are given their own task and this plan's shared sections, not Task 5, whose table holds emitted assembly.
  - Emitted assembly is read only in Task 5, after the semantics are committed.
  - `packages/playtest/src` imports only what `playtest-independence.test.ts` allows. This plan adds IR **type** names and `P1Error` to that allowlist and nothing else. In particular it adds none of the `lanes.ts` helpers that the compiler's index re-exports.
- **A disagreement is a finding.** Settle it from the design and SPEC, and record which side lost in the session log. Never edit the interpreter or the geometry until they agree with a ROM (README, "A disagreement is a finding").
- **`tank-arena` and `rally` stay byte-identical** (design, last line of "The work, in phases"), and so do their playtest plans: the same runs from the same seed.
- **Frame numbering in this plan is the playtester's.** Frame 0 is reset's short frame, frame 1 is the first in which rules run (played, not compared), and frame 2 is the first compared (`play.ts`, `FIRST_COMPARED_FRAME`). The fact behind it, measured by phase D and quoted so the builder need not open its record: the first `runFrame` stops at the first VSYNC having run only the reset, and the second, with VBLANK never set (3/0/229/30), is the first in which any rule runs. So a ROM whose held flag started at 0, with the stick held from power-on, would hop on frame 1 here.
- **Every number a test asserts is measured, or labelled a derivation in the test comment** (AGENTS.md, testing.md disciplines 4 and 5). Every known-positive asserts the text it edits was found, and what must be wrong (discipline 3, and the known-positives file's own header).
- **Never skip, focus or delete a test.** Changes to existing tests are listed in the PR (testing.md discipline 8).
- Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Use `rtk proxy git commit` and `rtk proxy git push`, and verify with `git rev-parse HEAD origin/<branch>`.

## Measured while planning (2026-12-21, this branch at `20e68ae`, `observed` in our emulator)

| What | Measured |
|---|---|
| `npm run playtest -- --frames 10 tests/fixtures/p1/frog-crossing-surface.p1` | throws `the playtester has no meaning yet for the lanes form "traffic"` |
| The same on `tests/fixtures/p1/lanes/hits-only.p1` | throws `no actor "frog"` |
| `layout().bindings` for the surface | `score p0`→p0, `score p1`→p1 (band `hud`); `frog`→p0, `traffic`→p1 (band `road`) |
| `game.variables` for the surface | `p0_score`, `p1_score`, `traffic_x_1`..`traffic_x_8` (initial 0, 20, …, 140), `frog_x` 76, `frog_lane` 9, `frog_held` 1, `frog_traffic_hit` 0. `hopArrived` is not among them |
| Ledger, surface | `hud glyphs` 40-51; `road lane-entry` 52-54; lane 0 55-70; then for lanes 1-8, `lane-boundary` (2 lines, `lane` = i) and `lane` (16 lines); lane 9 215-231 (17 lines) |
| Ledger, `lanes/no-hud.p1` | `lane-entry` 40-40; lanes of 18, lane 4 (no traffic) with no boundary, lane 7 of 9, lane 9 208-231 (24 lines) |
| ROM alone, 2,000 idle frames | 3.28 ms a frame for the surface, 3.15 for no-hud, 5.17 for tank-arena (a machine shared with other agents) |
| `compile()` of the surface | 71 ms |
| Refused, by code | speed 4: `E234`. Three wide copies: `E237`. A 16-row car: `E515`. 18 lanes (8 traffic lanes added): `E515`. `when traffic hits frog`: `E241`. Crosser at x 150: `E510` |
| Builds, 300 frames all 262 lines | a 15-row car; two `when frog reaches goal` rules; hops written before traffic; hits without `returns`; reaches without `returns`; no counters; all traffic right; crosser at x 149; a middle lane emptied; the start in a middle lane; `when frog reaches start` |

*Derivation, not measured:* with the surface's art (a 9-line minimum, from the frog's 8 rows plus a blank row), 16 lanes fit and 17 do not: 161 − 2k lines for 10 + k lanes. Task 6 measures it.

## The interpreter's lane semantics

Each line says what the interpreter does and cites where that comes from. "Design" means the design's section "What the new forms mean" unless another section is named.

**State.** The interpreter reads and writes only the IR's names: `TrafficIr.variable`, and `CrosserIr.state.{x, lane, held}`. The contact flag is `WhenHitsIr.debounce` (SPEC §4.4, "The state they share is named once"). Lane indices count every lane from 0 at the top, and up is `lane − 1` (SPEC §4.4; `ir.ts`).

1. **Traffic** (`traffic moves within LANES`). Each traffic lane, in lane order, does `x ← (x + speed) mod 160` moving right and `(x − speed) mod 160` moving left. The result is in 0..159 (design: "Traffic wraps: a car leaving one edge appears at the other"; SPEC §4.4: "adding or subtracting its speed and wrapping at 160"). `x` may start anywhere in 0..159 (design: "X is 0 to 159"). A wrap notes `wrapped: <variable>`.
2. **Hops** (`CROSSER hops with joystickN within LANES`). The rule reads the stick it names, **not** the crosser's `controls` (SPEC §4.4). Any other control throws, mirroring `E702`.
   - **Gate.** Centred means no direction bit set. If centred, `held ← 0` and nothing else happens. If something is pressed and `held = 1`, nothing happens. If something is pressed and `held = 0`, then `held ← 1` and the hop below is tried. The press is used whether or not anything moves (design: "After a hop, the stick must be fully centred…"; "…does nothing, and still uses up the press").
   - **Vertical first.** If up is set, it is an up hop, even with down also set. Otherwise down is a down hop (SPEC §4.4, Decision 7: "up over down").
     - Up from lane 0, or down from the last lane, moves nothing (design: "A hop that would leave the lanes…does nothing").
     - Otherwise the lane changes by one, and the lane entered is recorded as **this frame's arrival**.
     - If up or down was set, **no sideways hop happens this frame, even when the vertical hop moved nothing** (SPEC §4.4: "up or down suppresses the sideways hop"; design: "up or down wins").
   - **Sideways** happens only with neither up nor down set. Left wins over right (SPEC §4.4: "left over right").
     - Left moves `x − 8` if `x ≥ 8`, else nothing.
     - Right moves `x + 8` if `x ≤ 141`, else nothing. x stays within 0..149 (SPEC §4.4: "a left hop from x below 8 or a right hop from x above 141 moves nothing"; design: "8 pixels, within x 0 to 149").
   - Events: `hopped: <dir>` when something moved, and `blocked: <dir>` when a used press moved nothing.
3. **Opposite bits.** These are accepted **only** by a hop, and resolved as in 2. `move` keeps throwing on them (README, "States a game cannot reach"; SPEC §4.4 requires the hop's resolution).
4. **`reaches`** (`when CROSSER reaches LANE`). Every rule whose lane equals this frame's **arrival** fires, in written order. The arrival is fixed when the hop happens; nothing a rule does changes it (SPEC §4.4: "fires on the frame a vertical hop enters LANE, and never for standing in it, a sideways hop inside it, or a return to it"; "`returns` writes the crosser's x and lane, and nothing else"). No debounce. The arrival is cleared at the start of every frame. It notes `fired: <crosser> reaches <lane name>`.
5. **`returns`** (`CROSSER returns to LANE`). It sets `x ← CrosserIr.x` and `lane ← CrosserIr.lane`, and touches nothing else: not `held`, and not the arrival (design: "puts the crosser back at the lane and x it was declared with…It does not release the stick"; SPEC §4.4). It notes `returned: <crosser>`.
6. **Hits** (`when CROSSER hits traffic`).
   - The condition is the emulator's P0/P1 overlap on the lines of the lanes block's ledger rows only. That is the shared input, as today ("Inputs it shares", README; SPEC §4.3, the lanes block is the crosser's and `traffic`'s band).
   - Once per contact, with the existing flag. **Except:** a firing whose actions include a `return` leaves the flag at 0 (design: "`returns` ends the contact"; SPEC §4.4: "leaves its contact flag clear").
   - While touching any car, it is one contact, even across a hop from one car into another (design, `frog hits traffic`), because the flag is not about which car.
7. **Re-squash**, the case point 6 exists for (design, "`returns` ends the contact": *review* measured 3 contacts missed beside 147).
   - Frame N: the stick is centred and a car drives into the crosser in lane L, the lane directly above the start. In overscan the hit fires and the crosser returns to start, with the flag left at 0.
   - Frame N + 1: up is pressed, and the crosser hops into lane L onto the same car, which has moved at most 3 pixels.
   - Both frames' hits count. With the flag set by the first, the second would be lost.
8. **Order in a frame** (SPEC §4.3, the kinds' fixed order; design, "Order in a frame"):
   - `every frame` actions in **written** order (traffic and hops, either order; they touch disjoint state, so which comes first cannot be seen);
   - `touches`, which a lanes scene cannot have, since it has no actors;
   - `reaches` rules in written order;
   - the picture;
   - the crosser's one `hits` rule (a second is `E302`).
9. **Power-on held stick.** `held` starts at its declared initial value, 1 (SPEC §4.4: "`<crosser>_held` (bool, starting at 1…)"; design: "The game starts as if the stick were held"). So a stick held from frame 0 hops on no frame until it is centred once.
10. **Refusals kept** (SPEC §4.4, "`E708` still refuses…Phase F's interpreter keeps the same refusals"). Each one throws a plain `Error` naming the SPEC refusal:
    - `hops` or `traffic moves` inside a `when`;
    - `returns` in `every frame`;
    - a second `hops` rule for the crosser;
    - a second `traffic moves`;
    - any lanes form with no lanes block;
    - a hop control other than `joystick1` or `joystick2`.
    The constructor checks them, so a bad IR never plays a frame. A second `when CROSSER hits traffic` is `E302` in the checker (measured by the plan's review), so the interpreter never sees two.

## The picture a lanes state gives

All of this is from the design's "The picture", which "the reference kernel, the compiler and the playtester must all agree on". The ledger's line ranges are shared input. The sizes are held independently.

- **Lines.** Lane *i* is the ledger row of kind `lane` with `lane === i`. Its two boundary lines are the `lane-boundary` row with the same `lane`. The entry is the `lane-entry` row.
- **Sizes, held to the `.p1`.** The checks are:
  - entry lines: 3 with a band of scores and 1 without;
  - boundary rows: 2 lines, immediately before each lane with traffic, and nowhere else;
  - authored lane heights;
  - unsized lanes, which share what is left equally, with the spare lines going to the **last unsized** lane (design, "Heights"; SPEC §4.4, "need not be the bottom one").

  For the surface this gives 16 and 17 (design: "Ten lanes share 161 lines…16…17"). For no-hud it gives 18, 9 authored, and 24, matching the ledger measured above.
- **COLUBK per line:**
  - the HUD's lines, in the scene's background;
  - after a HUD, two lines of background then one of `$00`; with none, one line of background;
  - a boundary's first line in the previous lane's colour, and its second `$00`;
  - every row of a lane in its colour.

  (Design, "The picture", bullets 2-4, 6 and 7; the `$00` value is the reference's measured black, kernel-measurements "The reference lane kernel", the frame-table row.)
- **Art** is centred in its lane, with an odd spare row going below: `top = first + floor((height − rows) / 2)`. Pixels are drawn at `x + 3`, as everywhere (design, "The picture").
- **The crosser** (P0, `COLUP0` = its colour) is drawn only in its own lane's rows.
- **Traffic** (P1, `COLUP1` = that lane's car colour) is drawn in each traffic lane.
  - Copy *k* (k < copies) starts at `x + 3 + k·gap`, with a gap of 16 for close, 32 for medium and 64 for wide.
  - **Every pixel wraps mod 160** (design, "copies … 16, 32 or 64 pixels apart…wrapping at 160", and "can be seen on both sides").
- Nothing is drawn on entry or boundary lines.

## Input plans: how a plan says one hop

- **Today's plans hold a direction for long runs, which is one hop each** (design, row F). For a game with `scene.lanes`, `plan()` hands over to `planLanes()` before drawing any random number, so tank and rally plans are unchanged.
- **One hop is a press for p ≥ 1 frames, then the stick centred for r ≥ 1 frames.** `hop(direction, press = 1, release = 1): Stick[]` writes it (Task 3).
- **Deliberate non-hops** are part of the plan:
  - a long hold, 20 to 170 frames, which is one hop;
  - a *roll*, where one direction changes to another with r = 0, so the second press never hops;
  - a press while held from power-on.
- **Open play uses `taps(random, frames)`**, which returns segments, each with its kind, so a test can see them; `flatten(segments)` gives the sticks. The tap mix, weights and seed are choices, not measurements, and the tap segment is weighted towards up so that open play reaches the goal. The segments are:

| Segment | Weight | Frames |
|---|---|---|
| hop: any of the 8 non-centred positions, then centred | 6 | press 1-6, release 1-6 |
| rest: centred | 2 | 1-60 |
| long hold | 1 | 20-170 |
| roll: two different non-centred positions, then centred | 1 | 1-6 each, release 1-6 |

  Up, up-left and up-right are drawn twice as often as each other position in a hop segment. The other stick follows `holds()`, as today.
- **Power-on input.** `Run.powerOn?: Sticks` is fed to both sides on frames 0 and 1. It defaults to centred, which reproduces today's runs exactly.
- **Staged runs** come first, as today ("staged runs first, because they are where a bug shows soonest", `input.ts`). Each is as long as its row says. Scores are staged with `FIRST_SCORES`, so a wrap shows. **Run names follow the format in the table exactly**, because Task 5 finds runs by name prefix. Run counts and frames are for the surface fixture, a *derivation* that Task 4 asserts once measured.

| Stage | Run name | Start | Input | Runs × frames (surface) |
|---|---|---|---|---|
| each traffic lane's wrap | `lane <i> wrap from <x>` | that lane's x at the distinct values around its wrap: right at speed s: `160−s−1`, `160−s`, `159`; left: `s`, `s−1`, `0` (two values at speed 1) | taps | 20 × 6 = 120 |
| the hop bounds | `frog at x <x> going <left\|right>` | crosser in the starting lane (no traffic, design "Refused" bullet 3) at x 0, 7 and 8 going left, 141, 142 and 149 going right | `hop` script: press 2, release 2, press 1, release 1, press 3, release 3 | 6 × 12 = 72 |
| the lane bounds | `frog in lane <n> going <up\|down>` | crosser at x 76 in lane 0 and lane 1 going up, the last lane and the one above it going down | the same script | 4 × 12 = 48 |
| the exhaustive gate | `gate <bits> from lane <n> held <h>`, `<bits>` the pressed directions in the order up, down, left, right joined by `+`, or `none` | all 16 combinations of the four bits, crosser at x 76: from **lane 0, lane 5 and the last lane** with `held` 0, and from lane 5 with `held` 1. **Every car is staged clear of the crosser** in the crosser's lane and both neighbours for all 4 frames, by search with `lanesTouching`, and the planner asserts the interpreter alone sees no hit in any gate run | that pattern for 2 frames, centred for 2 | 64 × 4 = 256 |
| power-on holds | `power-on hold <dir>` | reset | `powerOn`, then the first 10 frames holding `up`, `down`, `left`, `right`, `up+right` or `up+left`; then centred 2, the same press 2, centred 2 | 6 × 16 = 96 |
| hit by hopping in | `hop <up\|down> into lane <i> copy <k>` | crosser one lane below each traffic lane (all copies, k from 0) and one lane above (copy 0), at an x where the hop lands on that copy this frame: the builder takes copy k's first pixel from `copyStarts`, after this frame's traffic step, picks the crosser's x over it, and checks it with `lanesTouching` | `hop('up')` or `hop('down')`, then centred | 21 × 6 = 126 |
| hit by a car arriving | `lane <i> car arriving` | crosser in each traffic lane, a car copy 1 to 3 steps short of it | centred | 8 × 8 = 64 |
| re-squash (semantics 7) | `re-squash` | crosser at its declared x in the lane directly above its starting lane, that lane's car 1 to 3 steps short of it | centred until the hit frame, then `hop('up')` on the next, then centred | 1 × 12 = 12 |
| holding through a squash | `holding through a squash` | the same, with `held` 1 | up held 30 frames, then centred, then `hop('up')`, then centred | 1 × 40 = 40 |
| each `reaches` lane | `reach <lane> from lane <n>`; `in <lane> going <left\|right>` | crosser one lane below and one lane above it (where one exists), moving into it; and staged *in* it with a sideways hop, which must not fire | `hop(...)` | 2 × 6 = 12 |
| one car into another (only when a `hits` rule has no `returns`) | `from a car into lane <i>` | crosser touching a car in lane i+1, with a car in lane i at its x | `hop('up')` | 0 in the surface |
| open play | `open play from reset`, then `open play from a random state` | from reset, then from random states: every `traffic_x` in 0..159, the crosser in any lane at any x in 0..149, `held` 0 or 1, contact flag 0 | `taps` on the hop's stick | the rest |

**How many frames the stages take** (*derivation* for the surface, from the last column): 133 runs and 846 frames. That leaves 1,154 frames of open play in CI's 2,000, of which the first run is `open play from reset` of 360 frames (`OPEN_FRAMES`). Task 4 asserts the measured counts, and that they are under 1,000 frames.

**What a stage may be.** Every staged value is within its bounds:
- traffic x in 0..159;
- crosser x in 0..149;
- crosser lane within the lanes;
- `held` 0 or 1.

This includes x values off the crosser's 8-pixel lattice and joint traffic positions no frame count reaches, because the SPEC defines every rule for every such value. (Open decision 2.)

## The variants

`variants.ts` edits a lanes `.p1` as text. The base is the corpus surface. Each edit asserts that its anchor was found. Every variant is either:
- **agrees**: compiled, then soaked without a disagreement. It counts towards check 4 only if a rule that scores, hits or reaches fired; or
- **refused**: `P1Error`, recorded with its code;
- or it is a **failure**: any other `Error` from compiling or playing, or a disagreement (five-genres design, "a variant generator, where each generated edit must either match or be refused with a `P1Error`. A plain `Error` counts as a failure").

The edits cover the design's list ("When it counts as working": "fewer and more lanes, a lane with no traffic in the middle, all traffic one way, taller art, other speeds and copies, and no counters") and the semantics above:

| Edit | Parameters | Expected (from the probe above, or *derivation*) |
|---|---|---|
| `fewer-lanes` | drop traffic lane i | agrees (*derivation*) |
| `more-lanes` | add k traffic lanes | k ≤ 6 agrees, k ≥ 7 `E515` (*derivation*; 8 measured `E515`) |
| `empty-middle` | strip a middle lane's `with …` | agrees (builds, measured) |
| `one-way` | every lane right, or every lane left | agrees (right builds, measured) |
| `taller-car` | car rows up to 15; 16 | agrees; 16 `E515` (measured) |
| `taller-frog` | frog rows up to 15 | agrees (*derivation*) |
| `one-sided-art` | one row of each sprite made asymmetric, left to right and top to bottom | agrees (*derivation*). The surface's car is its own mirror both ways and its frog its own mirror left to right, so this catches a flipped sprite |
| `speed` | lane i at 1, 2, 3; 4 | agrees; 4 `E234` (measured) |
| `copies` | lane i at 1, 2 or 3 copies of close, medium or wide; 3 wide | agrees; 3 wide `E237` (measured) |
| `traffic-x` | lane i at 0, 149, 150, 159, an odd x at speed 2 | agrees (*derivation*) |
| `crosser-x` | 0, 7, 8, 141, 142, 149; 150 | agrees; 150 `E510` (measured) |
| `no-counters` | remove the HUD and both score lines | agrees (builds, measured) |
| `one-counter` | remove `score p1` and its add | agrees (*derivation*) |
| `heights` | lane i `height N` | agrees, or `E515` (*derivation*) |
| `hops-first` | `hops` written before `traffic moves` | agrees (builds, measured) |
| `joystick2` | the crosser and its hop on `joystick2` | agrees (*derivation*) |
| `start-middle` | the crosser starts in an emptied middle lane named `mid`, and **both** `returns to start` become `returns to mid`, or it is `E240` | agrees (builds, measured, with both changed) |
| `hits-no-return`, `reaches-no-return` | drop that `returns` | agrees (builds, measured) |
| `reaches-start`, `two-reaches-goal` | add a rule | agrees (builds, measured) |

## The cross-check

- **Which state.** Every frame from frame 2, the existing comparisons apply (README, "What it checks"):
  - every `game.variables` entry in RAM, after all of the frame's rules: the traffic x's, the crosser's x, lane and held flag, the contact flag and the scores. `hopArrived` is the lowering's byte and is not compared (SPEC §4.4);
  - every visible pixel of P0 and P1 against the lanes picture above, and the HUD's digits as today;
  - `COLUP0`, `COLUP1` and `COLUBK` per line;
  - the frame's 262 lines, split 3/37/192/30;
  - the ledger's sizes against the `.p1`.
- **Corpus.** CI plays 2,000 frames of `tests/fixtures/p1/frog-crossing-surface.p1` (the design's example) and of `tests/fixtures/p1/frog-crossing-reference.p1` from seed 1. The reference fixture adds uneven heights, an empty middle lane and art that is not its own upside-down image. `npm run playtest` with no file plays the surface only, because its default corpus is one fixture per game, the one that is that game's example's ROM, as `rally-surface.p1` is rally's. The reference fixture is a test of picture shapes the example lacks, so CI soaks it, and a long local run names it. The lane-crossing example is left out for the reason rally's is: phase E's behaviour test holds it to the surface fixture's assembly.
- **It can fail, both ways** (testing.md disciplines 1 and 2).
  - **ROM side:** Task 5 edits the emitted assembly, one bug at a time. Each case names the planned run that must catch it and the disagreement it must report.
  - **Interpreter side:** the same file plays the clean ROM against interpreter or picture subclasses, each with one semantic flipped, through `PlayOptions`.

## What F exposes for G

G chooses the golden and the frame counts. F only provides:

- **A ROM-free step.** `new Interpreter(game, rows)` steps a lanes game with `beforePicture(sticks)` and `afterPicture((a, b) => lanesTouching(interpreter, game, rows))`. That is the overlap from the interpreter's own pixels, the stand-in rally's simulator used, "60 times faster" (session log 2026-12-19).
- **Attempt counts from rules, not the display** (design, fifth check: "counted from the rules firing and not from the display, which wraps at ten"). The `events` names `fired: frog reaches goal` and `fired: frog hits traffic` are fixed by a test.
- **What a simulated player would see:** `laneLines(rows)`, `carSpans(game, interpreter, lane)` (the columns lit on any row of the car art, wrapped, so a car has no gaps), and the crosser's lane and x.
- **Input helpers:** `hop()` and `taps()`.
- **Variants:** `lanesVariants()` and `judgeVariant()`, and `npm run variants`.
- **Timing:** milliseconds a frame for the interpreter alone and for the pair, measured in Task 4 and written in the session log.

## Open decisions

1. **Opposite stick bits are staged.** Recommended yes: 28 of the gate stage's 64 runs (the 7 combinations with up and down or left and right together, in each of the stage's 4 starts). No joystick produces them, and the README says they are never held. But SPEC §4.4 defines their resolution and says "Phase F's interpreter keeps … the same resolution of opposite bits", so only a staged run can hold the ROM to it. The README line changes to say so.
2. **Staging off the reachable lattice.** Recommended yes: crosser x 0, 7, 142 and 149, joint traffic positions, and the crosser standing in a lane its `reaches` rule always returns it from. Each is within bounds, and the SPEC defines the rules there. Without it, the surface's crosser, declared at 76, only ever has x ≡ 4 (mod 8). It can then never test x 7 against 8, or 141 against 142, and the SPEC's literal bounds go unheld except by variants.
3. **Where a hit's overlap comes from.** Recommended: the emulator's presence on the lanes block's lines, the version-1 convention (five-genres design: "taken from the emulator in version 1"). The alternative is the interpreter's own pixels, which F builds anyway for planning and for G. The two can differ only on a frame whose picture already disagrees.
4. **Two `reaches` rules for one lane.** The probe shows it builds. Point 4 has both fire, because the arrival is fixed when the hop happens. That reading follows from SPEC §4.4's "nothing else", but the SPEC never says it in words. Recommended: add this sentence to SPEC §4.4, after the `reaches` bullet, in Task 7: "Two `reaches` rules for one lane both fire on the arrival, in the order written: a `returns` in the first does not stop the second, because what they read is the hop, not where the crosser stands." Task 3 holds the ROM to it.
5. **CI's variant budget.** Recommended: a fixed named list of 12 variants, each played over its seed-1 staged runs only (no open play: `judgeVariant(variant, 1, 0)`, see Task 6), with every refusal case checked by compiling alone. Random combinations go through `npm run variants`, run locally. Cost (*derivation*): 12 variants of about 850 staged frames at about 5 ms a frame is about 50 s, plus 12 compiles of about 70 ms. The coordinator sets the cap after Task 6 reports the measured time.
6. **What makes a variant count for check 4.** Recommended: it agrees and a scoring, hit or reaches rule fired. The no-counters variant counts through `reaches` and `hits` firing.
7. **The corpus is the surface fixture, not E's example.** This is agreed with the phase E planner, whose plan makes the example the same assembly as the surface.

## Files phase E's plan also touches

Phase E's plan is PR #58. Its planner confirmed the overlap. Both plans touch:
- `docs/testing.md`: E edits the emulator, parser, assembler and CLI rows, the Goldens paragraph and the CI table; F edits the Playtester table;
- `docs/SPEC.md`: E edits §9's row and §10's tree; F edits §4.4;
- the session log of whichever day each runs.

E does not edit the design or its phase table, and touches nothing in `packages/playtest`. F touches nothing in `examples/`, `tools/`, `tests/goldens/` or `packages/emulator`. Whoever merges second rebases those three docs.

**The corpus rests on E's contract.** `examples/frog-crossing/frog-crossing.p1` is the design's program verbatim. E's `frog-crossing-behaviour.test.ts` holds it to the same assembly as `tests/fixtures/p1/frog-crossing-surface.p1`, so playing the surface plays the example's ROM.

## File structure

| File | Responsibility |
|---|---|
| `packages/playtest/src/interpreter.ts` (modify) | The lanes forms of the semantics above. Protected seams `trafficStep`, `gate`, `hop`, `arrivalFires`, `returnCrosser`, `afterHit` for mutants |
| `packages/playtest/src/lanes-geometry.ts` (create) | Lane lines from the ledger; sizes from the `.p1`; art tops; copy starts; per-line background; `lanesTouching`; `carSpans` |
| `packages/playtest/src/picture.ts` (modify) | Draws the crosser and traffic, wrapping; per-line COLUBK; lanes sizes; labels `frog` and `traffic`. Protected `laneArtTop`, `copyStarts` |
| `packages/playtest/src/play.ts` (modify) | `Run.powerOn` played on frames 0 and 1; overlap on the lanes block's lines; `PlayOptions` |
| `packages/playtest/src/input.ts` (modify) | `hop`, `taps`, `planLanes`, dispatched from `plan` |
| `packages/playtest/src/variants.ts`, `variants-cli.ts`, `variants-main.ts` (create) | Edits, judging, and `npm run variants` |
| `packages/playtest/src/cli.ts`, `index.ts` (modify) | The corpus gains the surface fixture; new exports |
| `package.json` (modify) | the `variants` script |
| `packages/playtest/test/playtest-lanes-interpreter.test.ts`, `playtest-lanes-geometry.test.ts`, `playtest-lanes-input.test.ts`, `playtest-lanes-soak.test.ts`, `playtest-lanes-known-positives.test.ts`, `playtest-lanes-variants.test.ts` (create) | One per module, plus the soak and known-positives |
| `packages/playtest/test/playtest-independence.test.ts`, `support/playtest-corpus.ts` (modify) | The allowlist; the `LANES` and `LANES_REFERENCE` paths |
| `packages/playtest/README.md`, `docs/testing.md`, `docs/SPEC.md`, the design, `docs/session-logs/<date>.md` (modify) | Task 7 |

---

### Task 1: The interpreter's lanes semantics, held to the text

**Files:**
- Modify: `packages/playtest/src/interpreter.ts`
- Modify: `packages/playtest/test/playtest-independence.test.ts` (the allowlist, and the `resolve` refusal of Step 3b)
- Modify: `packages/playtest/test/support/playtest-corpus.ts` (two path constants)
- Create: `packages/playtest/test/playtest-lanes-interpreter.test.ts`
- Create: `packages/playtest/test/playtest-lanes-input.test.ts` (Step 0's pins; Tasks 3 and 4 add to it)

**Interfaces:**
- Consumes: the IR types `HopRule`, `TrafficRule`, `ReturnRule`, `TrafficIr`, `LaneIr`, `LanesIr`, `CrosserIr`, `WhenReachesIr`, `WhenHitsIr` and `Spacing`, from `@player1dsl/compiler`, as types.
- Produces:
  - `Interpreter.arrival: number | null`, the lane a vertical hop entered this frame;
  - the `events` names `wrapped: <variable>`, `hopped: <up|down|left|right>`, `blocked: <…>`, `fired: <crosser> reaches <lane name, or "lane <i>">`, `returned: <crosser>`, and the existing `fired|held|ended: <crosser> hits traffic`;
  - protected seams:
    - `trafficStep(x: number, traffic: TrafficIr): number`
    - `gate(stick: Stick): boolean` (true when a hop is to be tried; it also writes `held`)
    - `hop(rule: HopRule, stick: Stick): void`
    - `arrivalFires(rule: WhenReachesIr): boolean`
    - `returnCrosser(rule: ReturnRule): void`
    - `afterHit(flag: string, returned: boolean): void`
  - `afterPicture(overlap)` keeps its signature. For the crosser's rule it asks `overlap(crosser, 'traffic')`.

- [ ] **Step 0: Pin today's plans and events before touching any file of `packages/playtest/src`, on the base commit `20e68ae`.** Create `packages/playtest/test/playtest-lanes-input.test.ts` with two tests, for tank-arena and rally each:
  - the sha256 (`node:crypto`) of `JSON.stringify(plan(subject, 1, 2000).map((run) => ({ ...run, start: run.start && [...run.start] })))`, since a `Map` stringifies as `{}`;
  - the sha256 of `JSON.stringify([...soak(subject, 1, 2000).events].sort())`, and that its `failure` is null.

  Each asserts the hex digest printed by running it once on the unmodified code, before Step 1 of this task. Commit it green: it is the baseline that "nothing changed for tank and rally" is held to, in Task 3 Step 5 and Task 4 Step 5.
- [ ] **Step 1: Write the failing tests.** Use the style of `playtest-interpreter.test.ts`: an `Interpreter` built from `compileFile(LANES)`'s IR and ledger, with state set by hand and no ROM. The constants are `LANES = 'tests/fixtures/p1/frog-crossing-surface.p1'` and `LANES_REFERENCE = 'tests/fixtures/p1/frog-crossing-reference.p1'`. Every expected value is a literal, with the design or SPEC line it comes from in a comment.

Traffic:
- `traffic_x_1` 159 at speed 1 right gives 0;
- `traffic_x_5` 158 at speed 3 right gives 1, and 157 gives 0;
- `traffic_x_8` 1 at speed 2 left gives 159, and 0 gives 158;
- `traffic_x_2` 0 at speed 1 left gives 159;
- x 100 at speed 1 right gives 101.

Gate:
- held 1 and up gives no hop, held stays 1;
- held 1 and centred gives held 0;
- held 0 and up from lane 9 gives lane 8 and held 1;
- held 0 and up kept for 5 frames gives one hop;
- up then right with no centred frame between gives one hop, of lane, x unchanged.

Bounds:
- lane 0 up and lane 9 down move nothing, held becomes 1, and `blocked: up` or `blocked: down` is noted;
- x 7 left: 7; x 8 left: 0; x 141 right: 149; x 142 right: 142; x 0 left: 0; x 149 right: 149.

Diagonals:
- up+right in lane 5 at x 76: lane 4, x 76;
- down+left in lane 9 at x 76: lane 9, x 76, held 1 (blocked, and sideways still suppressed).

Opposite bits:
- up+down: up;
- left+right: left;
- all four: up;
- a `move` with up+down still throws.

Power-on: a fresh interpreter has held 1, so up on the first frame hops nowhere.

The joystick named: a hop rule on `joystick2` (the IR edited by hand) ignores joystick1.

Reaches:
- lane 1 up enters lane 0: `fired: frog reaches goal`, `p0_score` +1, the crosser back at lane 9 x 76, `arrival` 0;
- the crosser staged in lane 0 hopping right: no fire;
- `returns` to lane 9 with a `reaches start` rule (IR edited by hand): no fire;
- two `reaches goal` rules where the first returns: both fire (open decision 4).

Hits (`afterPicture` with a stub overlap):
- an overlap fires once, adds 1 to `p1_score`, returns the crosser, and leaves `frog_traffic_hit` at 0;
- an overlap again on the next frame fires again (re-squash);
- with the `returns` removed from the IR by hand, an overlap held for 3 frames fires once, the flag stays 1, and it is cleared on the first frame without overlap ("one contact").

`returns`: held is unchanged by a hit's return.

Order: a hop into goal on frame N leaves the crosser at lane 9 before `afterPicture` runs, since `reaches` comes before the picture. (No test orders traffic against hops: they touch disjoint state, so the order is unobservable. `hops-first` is only a build-and-agree variant.)

Refusals: each case in semantics 10 on a hand-built IR throws, with "is not supported" and the SPEC wording in its message.

Events: the exact names listed under **Produces**.

- [ ] **Step 2: Run them and watch them fail.** Run `npx vitest run packages/playtest/test/playtest-lanes-interpreter.test.ts`. Expected: FAIL. The first failure is `no meaning yet for the lanes form "traffic"`, or a construction refusal.
- [ ] **Step 3: Extend the allowlist.** In `playtest-independence.test.ts`, `ALLOWED['@player1dsl/compiler']` gains the ten type names above, with one line in the comment saying they are IR types. Run that file. Expected: PASS before the interpreter imports them, and still PASS after.
- [ ] **Step 3b: Refuse `require.resolve` and `import.meta.resolve` (the coordinator's ruling).** Today `violations()` returns `[]` for `const at = require.resolve(where);`, for `const at = import.meta.resolve(where);` and for `readFileSync(require.resolve(where))` (measured by the plan's review). Either can find a compiler file with no import to show it.
  - Add two rows to the first `it.each` of refused lines: `["const at = require.resolve(where);", 'require.resolve']` and `["const at = import.meta.resolve(where);", 'import.meta.resolve']`.
  - Run `npx vitest run packages/playtest/test/playtest-independence.test.ts`. Expected: exactly those two rows FAIL (each finds 0 violations, not 1).
  - In `violations()`, after the `import(where)`/`require(where)` loop, refuse every `require.resolve` and `import.meta.resolve` in `rest`: `/\b(?:require|import\.meta)\.resolve\b/g`, one finding each. `simulate-cores.ts`'s Promise `resolve(` does not match, since the pattern needs the dot before `resolve`. A comment above it says what it does not catch: `require['resolve']`, `import.meta['resolve']`, and a destructured `const { resolve } = require` or `import.meta`. Like the rest of the scan, it refuses the written forms and is not a sandbox.
  - Run the file again. Expected: PASS, the source scan included.
  - These are changes to an existing test, listed in the PR under **Changes to existing tests**.
- [ ] **Step 4: Implement the semantics in `interpreter.ts`.**
  - The lanes block comes from `game.scene.lanes`.
  - The constructor validates semantics 10.
  - `beforePicture` clears `arrival`, runs the `every frame` actions in written order, then `touches`, then `game.reaches` in written order.
  - `afterPicture` handles a rule whose pair is the crosser and `traffic` without looking up `scene.actors`.
- [ ] **Step 5: Run the new file and the whole package.** Run `npx vitest run packages/playtest`. Expected: all PASS, and the existing interpreter, input and known-positives tests are unchanged.
- [ ] **Step 6: Watch it fail by deleting code** (discipline 2). Do each of these in turn, check that a named test goes red, and revert:
  - remove the `returned → flag 0` branch;
  - make the arrival read the current lane;
  - drop the vertical suppression.
- [ ] **Step 7: Commit.** `feat(playtest): the lanes forms in the interpreter, from the design and SPEC 4.4`.

### Task 2: Lane geometry and the sizes it holds the ledger to

**Files:**
- Create: `packages/playtest/src/lanes-geometry.ts`
- Create: `packages/playtest/test/playtest-lanes-geometry.test.ts`

**Interfaces:**
- Consumes: `GameIr`, `LedgerRow` and `Interpreter` from Task 1.
- Produces:
  - `laneLines(rows): readonly { lane: number; first: number; last: number }[]`
  - `entryLines(rows): { first: number; last: number }`
  - `lanesBlockLines(rows): { first: number; last: number }`
  - `wrongLaneSizes(game, rows): Disagreement[]`
  - `laneArtTop(first: number, height: number, artRows: number): number`
  - `copyStarts(x: number, copies: 1 | 2 | 3, spacing: Spacing | null): number[]` (screen pixels, mod 160, offset 3 included)
  - `backgroundOf(game, rows): Int16Array` (per frame line; `NOT_DRAWN` outside the visible region)
  - `lanesTouching(state: Interpreter, game, rows): boolean`
  - `carSpans(game, state, lane: number): number[]` (the columns lit on **any** row of the car's art, the union of its rows, wrapped mod 160 and sorted; the surface car's top row `.XX..XX.` alone would leave gaps inside a car)

The `ledger` fields used are `band`, `kind` (`'lane-entry' | 'lane-boundary' | 'lane'`), `firstLine`, `lastLine` and `lane?`. Their meaning is given above, so `ledger.ts` is not opened.

- [ ] **Step 1: Write the failing tests**, with literals measured in this plan's table:
  - `laneLines` of the surface: lane 0 is 55-70, lane 8 is 199-214 and lane 9 is 215-231.
  - `entryLines` of the surface is 52-54; of no-hud, 40-40.
  - `wrongLaneSizes` is `[]` for the surface, the reference and no-hud. For each of these hand-edited ledgers it names the lane or row:
    - lane 9 one line short and lane 8 one long;
    - the spare lines given to the first unsized lane;
    - a boundary row before lane 4 of no-hud, which has no traffic;
    - an entry of 2 lines.
  - `laneArtTop(55, 16, 6)` is 60 and `laneArtTop(55, 16, 8)` is 59. `laneArtTop(55, 17, 8)` is 59 (spare 9: 4 above, 5 below; design, "the extra one goes below").
  - `copyStarts(150, 2, 'close')` is `[153, 9]`, `copyStarts(159, 3, 'medium')` is `[2, 34, 66]`, `copyStarts(157, 1, null)` is `[0]`, and `copyStarts(40, 2, 'wide')` is `[43, 107]`.
  - `backgroundOf(surface)`:
    - lines 40-51 are `$00` (the night background);
    - lines 52 and 53 are `$00`, the background; and the black line 54 is `$00`. Also assert, on a copy with the background patched to `$02`, that 52 and 53 are `$02` and 54 is `$00`, since on `$00` it cannot fail (kernel-measurements, "two background lines, then black");
    - lines 71 and 72 are the goal's `$D2` and then `$00`;
    - every row of lane 1 is `$04`.
  - `backgroundOf(no-hud)`: line 40 (the entry) is `$00`, the background, and line 41 is the goal's `$D2`. On a copy with the background patched to `$02`, line 40 is `$02` (design, "With no HUD…one line…in the scene's background").
  - `carSpans` of the surface with `traffic_x_1` 0 is the eight columns 3-10, though the car's top row lights only four of them; with `traffic_x_3` 150 (two medium copies) it is 153-159, 0, and 25-32 (the second copy at 185 − 160).
  - `lanesTouching` is true with the crosser in lane 1 at x 0 and `traffic_x_1` 0, false with the crosser in lane 2 at x 0 and `traffic_x_1` 0, and true with `traffic_x_1` 156 and the crosser at x 0 in lane 1 (the car covers pixel 159 and pixels 0-6).
- [ ] **Step 2: Run them.** Run `npx vitest run packages/playtest/test/playtest-lanes-geometry.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement `lanes-geometry.ts`** from "The picture a lanes state gives".
- [ ] **Step 4: Run them.** Same command. Expected: PASS.
- [ ] **Step 5: Commit.** `feat(playtest): lane geometry, and the ledger's lane sizes held to the .p1`.

### Task 3: The picture, power-on input and the overlap, played against the ROM

**Files:**
- Modify: `packages/playtest/src/picture.ts`, `packages/playtest/src/play.ts`, `packages/playtest/src/input.ts` (the `Run` type and `hop` only), `packages/playtest/src/index.ts`
- Test: `packages/playtest/test/playtest-lanes-soak.test.ts` (the first `describe`); `packages/playtest/test/playtest-lanes-input.test.ts` (Task 1 Step 0's pins, and `hop`'s unit test)

**Interfaces:**
- Consumes: Tasks 1 and 2.
- Produces:
  - `Run.powerOn?: Sticks`;
  - `hop(direction: Direction | readonly Direction[], press = 1, release = 1): Stick[]` in `input.ts`: the directions pressed for `press` frames, then centred for `release`;
  - `formatFailure` prints a `  power-on: [1:<dirs> 2:<dirs>]` line, in `formatInput`'s notation, when the run has `powerOn`;
  - `interface PlayOptions { readonly interpreter?: (game: GameIr, rows: readonly LedgerRow[]) => Interpreter; readonly picture?: (game: GameIr, rows: readonly LedgerRow[], bindings: Bindings) => Picture }`;
  - `play(subject, run, options?: PlayOptions)` and `soak(subject, seed, frames, options?: PlayOptions)`;
  - `crosserHit(presence: Uint8Array, rows: readonly LedgerRow[]): boolean`, exported: P0 and P1 sharing a pixel on `lanesBlockLines` only;
  - `Picture`'s protected `laneArtTop` and `copyStarts`, which delegate to Task 2's functions.

- [ ] **Step 1: Write the failing tests.** Play the surface and the reference with hand-written runs, comparing every frame:
  - from reset, 400 frames centred. Lane 1's car wraps at least twice (*derivation*: a lap is 160 frames at speed 1);
  - from reset, `powerOn` up held for 40 frames, then `hop('up')` × 9 with 30 centred frames between hops;
  - staged with the crosser in lane 1 at x 76, `hop('up')`, which is a reach;
  - staged with the crosser in lane 2 and `traffic_x_1` placed by `lanesTouching` so that `hop('up')` lands on it;
  - the re-squash run of semantics 7, staged by hand;
  - a car straddling the edge: `traffic_x_1` staged at 155 and the crosser in lane 1 at x 0, centred. The car moves to 156 and covers pixels 159 and 0-6;
  - the reference fixture, the crosser hopped up through lanes 5, 4 and 3 with 20 centred frames between hops. Lane 4 has no traffic and no boundary above it. The crosser's x is chosen by searching 0..149 for one at which the interpreter alone sees no hit over the run, and the test asserts the search found one;
  - the surface with a second rule `when frog reaches goal:\n  score p1 += 1` appended (open decision 4's case): the crosser in lane 1, `hop('up')`.

  Each asserts `failure` is null and that the events it exists for were noted:
  - `wrapped: traffic_x_1`;
  - `blocked:` absent while the stick is held from power-on;
  - `fired: frog reaches goal`, noted twice, with `p1_score` 1, in the two-rule game;
  - `fired: frog hits traffic` twice in the re-squash run, and once in the straddling run;
  - no `fired: frog hits traffic` in the reference's lanes 5, 4 and 3 run.

  Three unit tests:
  - in `playtest-lanes-input.test.ts`: `hop('up', 2, 3)` is two frames with only up pressed, then three centred, five in all; `hop(['up', 'right'])` is one frame of up+right, then one centred. A ROM run cannot catch a malformed `hop`, since both sides are given the same input;
  - in `playtest-lanes-soak.test.ts`, `crosserHit` on a hand-made presence mask (262 × 160) with P0 and P1 sharing one pixel on line 45, in the surface's HUD, and nowhere else is false. The same pixel on line 60, lane 0, gives true. No legal scene lets digits touch (`E514`), so only a unit test can show the HUD's lines are left out.
  - in the same file, `formatFailure` of a failure whose run has `powerOn` up on joystick 1 contains `power-on: [1:up 2:-]`.
- [ ] **Step 2: Run them.** Run `npx vitest run packages/playtest/test/playtest-lanes-soak.test.ts`. Expected: FAIL. `Picture` expects no crosser and no traffic, or `restsOf`/`label` throws on `frog`.
- [ ] **Step 3: Implement it.**
  - `Picture.expect` draws the HUD as today. It draws the crosser in its lane only, and every copy of every car, putting each pixel at `mod 160` so nothing spills to the next line.
  - `compare` uses `backgroundOf` for COLUBK.
  - The constructor adds `wrongLaneSizes`, and `label` names `frog` and `traffic`.
  - `Pair` plays `run.powerOn ?? IDLE_STICKS` on frames 0 and 1.
  - For a crosser's hit, `Pair` restricts the overlap to `lanesBlockLines`.
  - `Pair` builds the interpreter and the picture through `options`.
- [ ] **Step 4: Settle every disagreement from the SPEC.** Run the same file. Expected: PASS. A disagreement is written into the session log with the side that lost before either side changes. Any fix to the compiler is outside this plan and is reported to the coordinator, not made here.
- [ ] **Step 5: Run the whole package.** Run `npx vitest run packages/playtest`. Expected: PASS, with Task 1 Step 0's four digests unchanged.
- [ ] **Step 6: Commit.** `feat(playtest): the lanes picture, power-on input, and a ROM played beside the interpreter`.

### Task 4: Input plans for lanes, and the corpus soak

**Files:**
- Modify: `packages/playtest/src/input.ts`, `packages/playtest/src/cli.ts`
- Test: `packages/playtest/test/playtest-lanes-input.test.ts` (created in Task 1), `packages/playtest/test/playtest-lanes-soak.test.ts` (the second `describe`)

**Interfaces:**
- Consumes: Tasks 1 to 3.
- Produces:
  - `interface Segment { readonly kind: 'hop' | 'rest' | 'hold' | 'roll'; readonly sticks: readonly Stick[] }`
  - `taps(random: Random, frames: number): Segment[]`, whose sticks total exactly `frames`, the last segment cut short if need be
  - `flatten(segments: readonly Segment[]): Stick[]`
  - `planLanes(subject: Plannable, seed: number, frames: number): Run[]`
  - `plan()` calls `planLanes()` first thing when `subject.game.scene.lanes` is set.
  - `CORPUS` gains `'tests/fixtures/p1/frog-crossing-surface.p1'`.

- [ ] **Step 1: Check today's pins.** Task 1 Step 0 pinned the plans and events. Run that file again before editing. Expected: PASS.
- [ ] **Step 2: Write the failing tests.**
  - `taps` from one seed is identical twice, and its sticks total the frames asked for. In 10,000 frames:
    - there is at least one segment of each of the four kinds;
    - every `hop` and `roll` segment, except a last one cut short, ends on at least one centred frame;
    - every `roll` changes direction with no centred frame between its two presses;
    - up is pressed in more `hop` segments than down.
  - `planLanes(surface, 1, 2000)`:
    - has, for each stage, runs whose names match the table's format, in the counts of its last column;
    - starts every run within bounds;
    - stages `traffic_x_5` at 156, 157 and 159, and `traffic_x_1` at 158 and 159 only;
    - gives the gate stage 64 runs of 4 frames, 28 of them with opposite bits, from lanes 0, 5 and 9, and the interpreter alone sees no hit in any of them;
    - has 133 staged runs totalling 846 frames (the *derivation*; if the measured counts differ, the table and this assertion change together, and the session log says why), under 1,000, and an `open play from reset` run of 360 frames;
    - stages each re-squash run so that the interpreter alone, stepped with `lanesTouching`, fires `frog hits traffic` twice. Asserting the staging worked is discipline 3.
  - The soak (`playtest-lanes-soak.test.ts`) plays 2,000 frames of each lanes corpus fixture from seed 1 and asserts that `failure` is null. It also asserts at least one of each of:
    - `wrapped:` for every traffic lane;
    - `hopped:` in all four directions;
    - `blocked:` in all four directions;
    - `fired: frog reaches goal`;
    - `fired: frog hits traffic`;
    - `returned: frog`;
    - `wrapped: p0_score` and `wrapped: p1_score`.

    It does not assert `held:` or `ended:`, which the corpus's returning hit rule cannot produce. Task 6's `hits-no-return` variant asserts those.
- [ ] **Step 3: Run them.** Run `npx vitest run packages/playtest/test/playtest-lanes-input.test.ts packages/playtest/test/playtest-lanes-soak.test.ts`. Expected: FAIL, except the pinned digests.
- [ ] **Step 4: Implement `taps`, `flatten` and `planLanes`** from "Input plans", and add the surface to `CORPUS`.
- [ ] **Step 5: Run them, then the package.** Run the same two files, then `npx vitest run packages/playtest`. Expected: PASS, with Task 1 Step 0's four digests unchanged.
- [ ] **Step 6: Measure for G.**
  - the staged frame count of `planLanes(surface, 1, 2000)`;
  - milliseconds a frame for the pair on the surface soak, and for the interpreter alone stepped with `lanesTouching`;
  - the soak file's duration.

  Write them in the session log as `observed`, with the machine's load noted.
- [ ] **Step 7: Commit.** `feat(playtest): press-release hop plans, and the lanes corpus soak`.

### Task 5: Known-positives, in the ROM and in the interpreter

**Files:**
- Create: `packages/playtest/test/playtest-lanes-known-positives.test.ts`

**Interfaces:**
- Consumes: `compileFile(LANES, edit)`, `edited`, `plan`, `play` and `PlayOptions` from the earlier tasks.

Lane 5 is named for the gate's two cases because from lane 4 at x 76 an up hop lands on lane 3's second copy (pixels 79-86), both sides squash to lane 9, and the two mutants agree with the ROM on every variable; the gate stage now also stages every car clear (review of this plan, measured). The assembly anchors below were read from the surface's emitted source on `20e68ae`. Each edit uses `edited()`, which asserts the count. Each expected disagreement is a **derivation**, and the builder records any case whose report differs (discipline 4).

- [ ] **Step 1: Write the ROM cases.** Use the shape of `playtest-known-positives.test.ts`: a `Case` with `bug`, `edit`, `run` (the planned run's name prefix) and `wants`. Find the run in `plan(subject, SOAK_SEED, SOAK_FRAMES)`, play it, and assert that the failure includes each `want`.

| Bug | Edit | Run | Wants |
|---|---|---|---|
| right wrap at 161 (phase D's own known-positive) | `adc #1\n    cmp #160\n    bcc .tf0_1Ok` → `cmp #161` | `lane 1 wrap from 159` | state `traffic_x_1` expected 0, actual 160; `only: ['state']` (phase D measured that x 160 draws the car where x 0 does, so only RAM names this fault) |
| wrap to zero, not the remainder | `    sbc #160\n.tf0_5Ok` → `    lda #0\n.tf0_5Ok` | `lane 5 wrap from 159` | state `traffic_x_5` expected 2, actual 0 |
| left wrap by 159 | `    adc #160\n.tf0_8Ok` → `    adc #159\n.tf0_8Ok` | `lane 8 wrap from 1` | state `traffic_x_8` expected 159, actual 158 |
| held never cleared | remove `    stx frog_held               ; centred: the next press hops\n` | `power-on hold up` | state `frog_held` expected 0, actual 1 |
| a press not used | remove `    stx frog_held               ; the press is used, hop or not\n` | `gate up from lane 5 held 0` | state `frog_held` expected 1, actual 0 |
| held starting at 0 | `    lda #$01\n    sta frog_held` → `    lda #$00\n    sta frog_held` | `power-on hold up` | state `frog_lane` expected 9, actual 8 |
| sideways not suppressed | remove `    ldy #$FF                ; up or down wins: no sideways hop\n` | `gate up+right from lane 5 held 0` | state `frog_x` |
| right bound off by one | `    cmp #142` → `    cmp #143` | `frog at x 142 going right` | state `frog_x` expected 142, actual 150 |
| left bound off by one | `    cmp #8\n    bcc .hp1HDone` → `    cmp #7\n    bcc .hp1HDone` | `frog at x 7 going left` | state `frog_x` expected 7, actual 255 |
| bottom lane bound | `cpx #9                  ; the last lane` → `cpx #10                 ; the last lane` | `frog in lane 9 going down` | state `frog_lane` expected 9, actual 10 |
| reaches the wrong lane | `    lda hopArrived\n    cmp #1\n` → `    lda hopArrived\n    cmp #2\n` | `reach goal from lane 1` | state `frog_lane` expected 9, actual 0 |
| `returns` keeps the contact | `    sta frog_lane\n    jmp .hit0Done` → add `    lda #1\n    sta frog_traffic_hit\n` before the `jmp` | `re-squash` | state `frog_traffic_hit` expected 0, actual 1 |
| `returns` releases the stick | the same anchor, adding `    lda #0\n    sta frog_held\n` | `holding through a squash` | state `frog_held` expected 1, actual 0 |
| car art a row high | `Lane5Traffic    = LaneArt_car - 5` → `- 4` | `open play from reset` | picture `P1 (traffic)` on a lane 5 line |
| lane 2 one copy | `    ldy #$01\n    lda traffic_x_2` → `    ldy #$00\n    lda traffic_x_2` | `open play from reset` | picture `P1 (traffic)` |
| entry line not black | `    lda #0\n    sta COLUBK              ; black: this line carries the HMOVE comb` → `    lda #$02\n    sta COLUBK              ; black: this line carries the HMOVE comb` | `open play from reset` | colour `COLUBK` line 54, expected `$00`, actual `$02` |
| crosser drawn in the wrong lane | `    cpy #1\n    bne .r4Frog` → `    cpy #2\n    bne .r4Frog` | `hop up into lane 1 copy 0` | picture `P0 (frog)` |

- [ ] **Step 2: Write the interpreter cases.** Each plays the **clean** ROM against a subclass passed as `PlayOptions.interpreter` or `PlayOptions.picture`, on the named run, and asserts a disagreement of the named kind and variable:
  - `trafficStep` wraps to 0: `lane 5 wrap from 159`, state `traffic_x_5`;
  - `gate` never clears: `power-on hold up`, `frog_held`;
  - opposite bits with down over up (override `hop`): `gate up+down from lane 5 held 0`, `frog_lane` (expected 4 from the ROM's up, the mutant's 6);
  - `hop` without vertical suppression: `gate up+right from lane 5 held 0`, `frog_x` (76 against 84);
  - `arrivalFires` on the current lane rather than the arrival: `in goal going right`, `p0_score`;
  - `afterHit` that keeps the flag after a return: `re-squash`, `frog_traffic_hit`;
  - `returnCrosser` that clears held: `holding through a squash`, `frog_held`;
  - `laneArtTop` with the spare row above (the spike's centring, design "Phase B"): `open play from reset`, picture `P0 (frog)` in the start lane (every car lane of the surface has an even spare, so only the start's 17 lines show it);
  - `copyStarts` with medium as 16: `open play from reset`, picture `P1 (traffic)`.
- [ ] **Step 3: Run them.** Run `npx vitest run packages/playtest/test/playtest-lanes-known-positives.test.ts`. Expected: every case red where it says, which is the test passing. A case caught by a different run or variable is corrected in the table and the session log, not by editing the interpreter.
- [ ] **Step 4: Check the clean pair.** In the same file, assert that the unedited ROM with the default interpreter passes each named run, so every case's redness is the edit's.
- [ ] **Step 5: Commit.** `test(playtest): lanes known-positives in the ROM and in the interpreter`.

### Task 6: The variant generator

**Files:**
- Create: `packages/playtest/src/variants.ts`, `packages/playtest/src/variants-cli.ts`, `packages/playtest/src/variants-main.ts`
- Create: `packages/playtest/test/playtest-lanes-variants.test.ts`
- Modify: `package.json` (`"variants": "tsx packages/playtest/src/variants-main.ts"`), `packages/playtest/src/index.ts`, `packages/playtest/test/playtest-independence.test.ts` (`'@player1dsl/parser': ['parse', 'P1Error']`)

**Interfaces:**
- Produces:
  - `interface Variant { readonly name: string; readonly text: string }`
  - `lanesEdits: readonly { name: string; apply(text: string, random: Random): string }[]`
  - `lanesVariants(text: string, seed: number, count: number): Variant[]`, which gives the named list first, then seeded pairs of edits
  - `type Verdict = { kind: 'agrees'; frames: number; played: boolean } | { kind: 'refused'; code: string } | { kind: 'failed'; reason: string }`
  - `judgeVariant(variant: Variant, seed: number, frames: number, compileGame?): Verdict`, which compiles and then plays `soak(subject, seed, frames)`. A plan always holds every staged run and adds open play only while fewer than `frames` are planned, so `frames` 0 plays the staged runs only. `played` means a scoring, hit or reaches rule fired
  - `variants(args, print): number`, which exits 0 only with no `failed` and at least three `agrees` with `played`; 1 otherwise; 2 on bad flags

- [ ] **Step 1: Write the failing tests.**
  - Every edit in the variants table changes the text and finds its anchor.
  - `lanesVariants` from one seed is identical twice.
  - `judgeVariant` turns a `P1Error` into `refused` with its code (`E234` for speed 4, `E237` for three wide copies, `E515` for a 16-row car, `E510` for crosser x 150; all measured above), and a plain `Error` thrown by a stand-in `compileGame` into `failed`.
  - The 12 named CI variants each agree, with `played` true, over their seed-1 staged runs (`judgeVariant(v, 1, 0)`): fewer-lanes, more-lanes (k = 6), empty-middle, one-way (right), taller-car (15), one-sided-art, speed (3 in lane 1), copies (3 close in lane 1), crosser-x (142), no-counters, hits-no-return and joystick2.
  - `hits-no-return`'s events include `held: frog hits traffic` and `ended: frog hits traffic`.
  - The 18-lane edit is `E515` (measured). The largest k for which more-lanes agrees is measured and asserted, replacing the derivation of 6 if it differs.
  - The CLI's exit codes are 0, 1 and 2, on stand-ins.
- [ ] **Step 2: Run them.** Run `npx vitest run packages/playtest/test/playtest-lanes-variants.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement it.** Each edit asserts its anchor, as `edited()` does.
- [ ] **Step 4: Run them, and time them.** Same command. Expected: PASS. Record the file's duration in the session log for open decision 5. If any single test exceeds 30 s locally, split it per variant with `it.each`, and do not cut frames.
- [ ] **Step 5: Run the CLI.** Run `npm run variants -- tests/fixtures/p1/frog-crossing-surface.p1 --count 40 --seed 1` and record its summary in the session log.
- [ ] **Step 6: Commit.** `feat(playtest): the lanes variant generator, and npm run variants`.

### Task 7: Docs, and the whole check

**Files:**
- Modify:
  - `packages/playtest/README.md`: the file table; "What it checks" for lanes; "Inputs it shares", adding the lanes block's ledger ranges and the `frog`/`traffic` binding; "What it does NOT check", where the opposite-bits line changes; the corpus. **Phase E's implementation is expected to merge first, but may not.** The corpus sentence names no path under `examples/frog-crossing` and links none: "The lane-crossing example is left out because phase E's behaviour test holds it to the same assembly as the surface fixture." That sentence is true either way, and the PR says whether E had merged;
  - `docs/testing.md`: the Playtester table, with six new rows and the independence row's count;
  - `docs/SPEC.md` §4.4: open decision 4's sentence, if the coordinator accepts it;
  - the design's phase table, row F;
  - `docs/session-logs/<today>.md`.

- [ ] **Step 1: Write the docs.** Every number in them is one measured in Tasks 3 to 6 or labelled a derivation.
- [ ] **Step 2: Run the whole check.** Run `npm run check`. Expected: lint, typecheck and every test green, with none skipped beyond DASM's.
- [ ] **Step 3: Run the playtester locally.** Run `npm run playtest -- --frames 50000 tests/fixtures/p1/frog-crossing-surface.p1 tests/fixtures/p1/frog-crossing-reference.p1 tests/fixtures/p1/lanes/no-hud.p1`. Expected: "frames agree" for each. Write the result in the session log.
- [ ] **Step 4: Commit and push.** Commit `docs: the playtester for lanes`, push, and open the PR. The PR's **Changes to existing tests** lists the following, so the test audit runs:
  - `playtest-independence.test.ts`: the allowlist's ten IR type names and `P1Error`, the two refused `resolve` rows, and the `resolve` refusal in `violations()` (Task 1 Step 3b, each row shown red first);
  - `support/playtest-corpus.ts`'s two constants;
  - nothing else.

## Review Focus

The five inputs most likely to bite that the semantics imply and no stage alone would show. Each one's test lives in the task named.

1. **A hit on the HUD's lines.** The HUD draws the digits with P0 and P1, so an overlap there must not squash the frog. No legal scene shows it (`E514`), so a unit test of `crosserHit` on a hand-made mask does, in Task 3 Step 1.
2. **A car straddling x 159 and 0.** Its pixels must wrap within the line, not spill onto the next. Task 2's `lanesTouching` at 156 holds the interpreter, and Task 3 Step 1's run at 155 holds the ROM.
3. **The crosser in a lane with no traffic between two that have it**, where no boundary precedes the lane. This is Task 3 Step 1's reference run through lanes 5, 4 and 3.
4. **Two `reaches` rules for one lane**, which builds. Task 1 holds the interpreter, and Task 3 Step 1 the ROM, to open decision 4's sentence.
5. **A game with no counters**: one entry line, and the crosser placed in vertical blank. Task 2 has `backgroundOf(no-hud)`, Task 6 the `no-counters` variant, and Task 7 the no-hud playtest run.
