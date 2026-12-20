# Lane crossing phase A: surface syntax to game IR

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking. Each task ends on a green `npm run check` and its own commit.

**Goal:** every form in the lane-crossing design parses, formats, checks and reaches the game IR. The design's structural refusals exist, and a `lanes` block is refused loudly everywhere past the IR.

**Architecture:** the `lanes` block is a new scene section. It is not a band, and the crosser and traffic are not `scene.actors`. Five places assume every actor has an `(x, y)` in a band: `bindObjects`, `E510`, `E513`, `actorBounds` and the playtester. So the lanes go in a new `SceneIr.lanes`. The `hits` rule stays in `GameIr.collisions` with `b: 'traffic'`, so every consumer of `collisions`, `sharedLatches` included, still sees it. `layout()` refuses any lanes block (`E515`), as rally's `E508` refused every block until phase C.

**Tech Stack:** TypeScript, vitest, the existing parser, checker and layout.

**Spec:** [`docs/superpowers/specs/2026-12-19-lane-crossing-design.md`](../specs/2026-12-19-lane-crossing-design.md), row A of "The work, in phases". It is approved and settles the syntax and meaning. Branch `lane-crossing-phase-a` from `origin/main` at `46ae299` or later, which contains PR 29. If the design and this plan are not on `main` yet, check both out from `origin/lane-crossing-plans` in the first commit.

## Global Constraints

- `tank-arena` and `rally` must stay byte-identical throughout.
- Text DSL is canonical. `p1 fmt` reproduces the design's whole example byte for byte, and it never reorders what the author wrote.
- The game IR holds no hardware detail: no `NUSIZ`, `COLUBK`, `GRP`, `RESP`, `HMOVE`, `P0` or `P1`. Spacing stays the words `close`, `medium` and `wide`.
- Every refusal is a diagnostic with a code in SPEC §13. Nothing is dropped silently.
- New codes do not collide with any branch. `E229` and `E230` appear in docs, so checker codes start at `E231`.
- Do not change "N tests across M files" in `docs/testing.md`.

## Review Focus

1. `when traffic hits frog`, written backwards, gets `E241` with the right order in the hint. It does not get `E204` "no actor named traffic". Test in Task 3.
2. Comment lines above a `lane` line or the crosser survive `p1 fmt`. Blank lines inside the block are accepted, and normalised as they are in a band. Test in Task 2.
3. A file with a band below the lanes, or two lanes blocks, keeps its order through `p1 fmt`, because `fmt` runs before `check`. It is then refused with `E231`. Tests in Tasks 2 and 3.
4. A rule that writes `frog.x`, `frog.lane`, `frog_held` or `traffic_x_1` gets `E236`. It does not check clean, and it does not get a misleading `E208`. Test in Task 3.
5. A `hits` rule whose holder has no binding makes the latch check throw, instead of the check passing silently. Test in Task 4.

## Shared state, which C, D and F all use

Lane index counts every lane, with or without traffic, from **0 at the top**. Up is `lane - 1`. Nothing here is in a rule's scope, so no rule can write it. A rule that writes a car's x, or the crosser's x, lane or held flag, gets `E236`. The contact flag is a debounce flag, so it gets `E208`, as every debounce flag does.

| What | IR name | Type | Initial | Where the IR names it |
|---|---|---|---|---|
| a traffic lane's car x, shared by its copies | `traffic_x_<i>`, where `<i>` is the lane index (`traffic_x_1` to `traffic_x_8` in the example) | `byte` | authored X | `TrafficIr.variable` |
| the crosser's x | `<crosser>_x` (`frog_x`) | `byte` | authored X | `CrosserIr.state.x` |
| the crosser's lane | `<crosser>_lane` (`frog_lane`) | `byte` | the starting lane's index | `CrosserIr.state.lane` |
| the held flag | `<crosser>_held` (`frog_held`) | `bool` | **1**: the game starts as if the stick were held | `CrosserIr.state.held` |
| the contact flag | `<crosser>_traffic_hit` (`frog_traffic_hit`), from the existing `${a}_${b}_hit` | `bool` | 0 | `WhenHitsIr.debounce` |

Names are built from the lane index, not lane names, because lanes may be unnamed. `traffic_x_<i>` ends in a digit, so it cannot collide with any generated `_x`, `_y`, `_vx`, `_vy`, `_score`, `_hit` or `_touch` name.

## Types

**AST (`packages/parser/src/ast.ts`):**
- `Direction = 'left' | 'right'` and `Spacing = 'close' | 'medium' | 'wide'`.
- `TrafficDecl { shape: ActorShape; x; color; direction; speed; copies: { count; spacing } | null; span }`.
  - Art is `with NAME` or `with block WxH`. The design names no block spelling, so this one exists only so `E235` can be reached.
- `LaneDecl { kind: 'lane'; name: string | null; height: number | null; color; traffic: TrafficDecl | null }`, with `Commented`.
- `CrosserDecl { kind: 'crosser'; name; shape: ActorShape; x; lane; color; controls; velocity }`, with `Commented`.
- `LanesDecl { kind: 'lanes'; name; items: readonly (LaneDecl | CrosserDecl)[]; bandsAbove: number }`, with `Commented`. `bandsAbove` is the number of bands written before it, so `fmt` can put it back in place.
- `SceneDecl.lanes: readonly LanesDecl[]`. `bands` is unchanged.
- Statements:
  - `MoveBy` gains `{ kind: 'own' }`, which is `traffic moves within road`.
  - `HopStmt { kind: 'hop'; actor; control; within }`.
  - `ReturnStmt { kind: 'return'; actor; lane }`.
- `WhenReachesDecl { kind: 'whenReaches'; actor; lane; body }` joins `Decl`.

**IR (`packages/compiler/src/ir.ts`):**
- `TrafficIr { sprite; x; color: number; direction; speed; copies: 1 | 2 | 3; spacing: Spacing | null; variable }`.
- `LaneIr { name: string | null; index; height: number | null; color: number; traffic: TrafficIr | null; span }`.
- `CrosserIr { name; sprite; color: number; x; lane: number; controls: string | null; state: { x; lane; held }; span }`.
- `LanesIr { name; lanes: readonly LaneIr[]; crosser: CrosserIr; span }`, and `SceneIr.lanes: LanesIr | null`.
- Rule actions:
  - `TrafficRule { kind: 'traffic'; within }`.
  - `HopRule { kind: 'hop'; actor; control; within }`.
  - `ReturnRule { kind: 'return'; actor; lane: number }`.
  - All three join `RuleAction`.
- `WhenReachesIr { actor; lane: number; actions; span }`, and `GameIr.reaches: readonly WhenReachesIr[]`.
- `when frog hits traffic` stays a `WhenHitsIr` with `a: 'frog'` and `b: 'traffic'`. `traffic` is the holder name that C binds to P1.

## New diagnostics

| Code | Layer | Meaning | Raised in |
|---|---|---|---|
| `E137` | parser | something other than `lane` or `actor` in a lanes block. A `playfield` in a lane is this | A |
| `E138` | parser | a lane line that does not read as `lane [NAME] [height N] color C [with ART at X color C moving left\|right speed N [copies N close\|medium\|wide]]` | A |
| `E231` | checker | a band beside a lanes block other than one band of scores above it, a band below the lanes, or a second lanes block | A |
| `E232` | checker | a lanes block with no crosser, or with two | A |
| `E233` | checker | traffic in the crosser's starting lane or in the top lane | A |
| `E234` | checker | a traffic speed that is not 1, 2 or 3 | A |
| `E235` | checker | a block as crosser or as traffic | A |
| `E236` | checker | an older form on a crosser (`moves`, `touches`, `velocity`), or a rule that writes the crosser's x, lane or held flag, or a car's x | A |
| `E237` | checker | `copies` other than 2 or 3, or `copies 3 wide` | A |
| `E238` | checker | `traffic` used as an actor's or crosser's name. It is reserved | A |
| `E239` | checker | no lane, or no lanes block, by that name (`in`, `within`, `reaches`, `returns to`), or a lanes form in a scene without lanes | A |
| `E240` | checker | `returns to` a lane other than the crosser's own starting lane | A |
| `E241` | checker | a lanes form on the wrong subject. Only the crosser hops, reaches, returns and hits traffic, always as `CROSSER hits traffic`. Only `traffic` moves by its own speed, with no control, velocity or adverb | A |
| `E242` | checker | two lanes with one name | A |
| `E515` | layout | a lanes block the layout cannot draw. In A, that is every lanes block. C narrows it to **more lanes than fit**, with the line count in the message | A, narrowed in C |
| `E516` | layout | art that is not shorter than its lane, or a crosser taller than the shortest lane | **C** |

Reused codes:
- `E203` for a traffic or crosser x of 160 or more.
- `E204`, `E201` and `E202`.
- `E110` for a repeated crosser attribute.
- `E117` for a crosser written `at (x, y)`. Its hint says "a crosser has a lane, not a y: `at X in LANE`".
- `E133` for `hops` or `returns` missing `with`, `within` or `to`.
- `E708` for the three new rule kinds in every lowering context, until D.
- `E510` for a crosser x past 149. C raises it, when it binds the crosser: add the crosser to `unplaceableX`.

**Why the height checks are C's.** The lanes share what is left after the HUD, the three lines after it, and two boundary lines a traffic lane. Those are kernel costs that phase B measures and phase C's catalog entry owns. If A wrote them as constants, the ledger would have a second source. Until C, `E515` stops every lanes block before any height matters.

## The boundary this plan leaves behind

- **`p1 check` and `p1 build` refuse with `E515` until C.** `layout()` raises it, which is the path both take, as `E508` was for rally's blocks.
- **After C:** `p1 check` and `p1 build --static` accept the example. `E515` then means only "more lanes than fit".
- **A full build refuses with `E708` until D.** `build.ts`'s `moves`, `conditional` and `describe` switches get cases for `traffic`, `hop` and `return`, each throwing `unlowered(...)`. D narrows `E708` to the contexts it does not lower.
- **The playtester.** Both of `packages/playtest/src/interpreter.ts`'s switches get the three kinds, each throwing "no meaning yet" until F. This is the only change to `packages/playtest`.

## Notes for phase C

- **E223.** It stays in `check.ts` and stays as it is. A `hits` rule that names `traffic` or the crosser takes a separate branch, `checkLaneHits`, before the `E204` loop. That branch gives `E241` or nothing, and never reaches `checkSameBand`. The existing cross-band test still gives `E223`.
- **Binding.** Bind `traffic` to P1, and the crosser to P0, with the lanes block's name as their band.
  - Test that `sharedLatches` on the example returns `[]`. The digits are 32 apart, like tank-arena's.
  - Test that the same scene with `score p1 at (64, 2)` returns `E514`, on `p1 build --static` too.
  - Task 4's throw makes a missed `traffic` binding loud. Keep it.
  - Update SPEC §4.3's `E514` paragraph for the lanes exception: the crosser is drawn in only one lane a frame.
- **Report.** The build report shows every lane's height. `E516`'s tests (16-row and 15-row art in a 16-line lane) belong in `layout.test.ts`.

## Notes for phase D

- `returns` ends the contact. A `hits` rule whose actions include a `ReturnRule` must leave `frog_traffic_hit` **clear**. Today's `lowerCollision` sets the debounce after the actions, so this is the opposite of the existing behaviour. Test it as the design's *review* case: a squash on the very next frame is counted.
- `reaches` has no debounce. It fires on the frame a hop enters the lane, and `returns` never fires it.

## File structure

| File | Change |
|---|---|
| `packages/parser/src/ast.ts`, `parser.ts`, `format.ts` | the types above; the block, lane, crosser, `moves within`, `hops`, `returns to`, `reaches`; `E137`, `E138` |
| `packages/compiler/src/ir.ts`, `check.ts` | the IR above; `E231`–`E242`; `checkLaneHits` |
| `packages/compiler/src/layout.ts` | `E515` (Task 3) |
| `packages/compiler/src/latches.ts` | an unbound holder throws |
| `packages/compiler/src/build.ts`, `packages/playtest/src/interpreter.ts` | the three new kinds in every switch |
| `tests/fixtures/p1/frog-crossing-surface.p1` | the design's whole example, in canonical form, with a header comment like `rally-surface.p1`'s |
| `docs/SPEC.md` | a lanes paragraph in §4.4 pointing to the design; the §13 rows; an `E515`/`E708` paragraph beside `E508`'s |
| `docs/testing.md` | the rows for the files below, without the count line |

---

### Task 1: Parse the lanes block and the rule forms

**Files:** `ast.ts`, `parser.ts`. Test: `packages/parser/test/parser.test.ts`.

**Produces:** the AST types above, and `parse(source): Program` unchanged in signature.

- [ ] Write the failing tests:
  - "parses a lanes block". `road` has 11 items, the crosser last. Lane 0 is `{ name: 'goal', height: null, color: 'grass', traffic: null }`. Lane 2's traffic is `{ shape: { kind: 'sprite', sprite: 'car' }, x: 20, direction: 'left', speed: 1, copies: { count: 2, spacing: 'close' } }`. `bandsAbove` is 1.
  - "reads height, color and with as keywords, never as a lane's name". `lane height 20 color grass` gives `name: null, height: 20`.
  - "parses the crosser". `actor frog uses frog at 76 in start color green controls joystick1` gives `{ kind: 'crosser', x: 76, lane: 'start' }`.
  - "parses the rule forms":
    - `traffic moves within road` gives `by: { kind: 'own' }`.
    - `frog hops with joystick1 within road` gives `HopStmt`.
    - `frog returns to start` gives `ReturnStmt`.
    - `when frog reaches goal:` gives `WhenReachesDecl`.
  - "E137 for a playfield in a lanes block".
  - "E138 for `moving up`, for `copies 2 sideways`, and for a lane without `color`".
  - "E117 for a crosser at (76, 100)".
  - "E110 for `color` twice on the crosser".
- [ ] Run `npx vitest run packages/parser`. Expect them to fail.
- [ ] Implement them. Commit.

### Task 2: Format every form, and the whole example

**Files:** `format.ts`, `tests/fixtures/p1/frog-crossing-surface.p1`. Test: `packages/parser/test/format.test.ts`.

**Consumes:** Task 1's AST.

- [ ] Write the failing tests:
  - "round-trips `frog-crossing-surface.p1` byte for byte, and is idempotent". Assert first that the text read contains `lanes road:`.
  - "keeps a comment above a lane and above the crosser".
  - "keeps a band written below the lanes, and a second lanes block, where they were".
- [ ] The format is the design's order and spelling:
  - `lane [NAME] [height N] color C[ with ART at X color C moving DIR speed N[ copies N SPACING]]` at indent 2.
  - `actor NAME uses ART at X in LANE color C[ controls J][ velocity (vx, vy)]`.
  - `lanes NAME:` at indent 1, after a blank line, like a band.
  - The `statement` and `declaration` switches stay exhaustive.
- [ ] Implement it. Run `npx vitest run packages/parser`. Commit.

### Task 3: The checker, to the IR

**Files:** `ir.ts`, `check.ts`, `layout.ts`, `build.ts`, `packages/playtest/src/interpreter.ts`. Tests: `packages/compiler/test/check.test.ts`, `layout.test.ts`.

**Produces:** the IR types, and the shared-state names exactly as in the table.

- [ ] Write the failing tests on the fixture:
  - "puts the lanes in the IR". There are 10 lanes and `lanes[9].height` is null. `lanes[2].traffic` is `{ speed: 1, copies: 2, spacing: 'close', variable: 'traffic_x_2' }`. `crosser.lane` is 9. `scene.actors` is empty.
  - "allocates the shared state". Assert the table's names, types and initial values: `frog_held` is 1 and `frog_lane` is 9. None of them is reachable from a rule.
  - "lowers the rule forms". `everyFrame.actions` kinds are `['traffic', 'hop']`. `reaches[0].lane` is 0. `collisions[0]` is `{ a: 'frog', b: 'traffic', debounce: 'frog_traffic_hit' }`, and its actions end with `{ kind: 'return', lane: 9 }`.
  - "keeps no hardware detail in the lanes IR". Its JSON contains no `NUSIZ`, `COLUBK`, `GRP`, `RESP` or `HMOVE`.
- [ ] Write one failing test per code, each a one-line edit of the fixture:
  - `E231` for a second band, for a HUD holding an actor, for a band below, and for two lanes blocks.
  - `E232` for none and for two.
  - `E233` for traffic in `goal` and for traffic in `start`.
  - `E234` for speed 0 and speed 4, with speed 3 checking clean.
  - `E235` for `actor frog is block 8x8` and for `with block 8x6`.
  - `E236` for `frog moves with joystick1 speed 1 within road`, `when frog touches road top`, `velocity (1, 1)`, `frog.x = 5`, `frog.x += 8`, `frog.lane = 0`, `frog_held = 0` and `traffic_x_1 = 3`.
  - `E237` for `copies 1`, `copies 4` and `copies 3 wide`, with `copies 3 medium` clean.
  - `E238` for `actor traffic`.
  - `E239` for `in river`, `reaches river`, and `traffic moves within road` in tank-arena.
  - `E240` for `returns to goal`.
  - `E241` for `when traffic hits frog`, with a hint naming `when frog hits traffic`, and for `traffic moves with joystick1 speed 1 within road`.
  - `E242` for two lanes named `goal`.
  - `E203` for a car at x 160.
- [ ] Write "frog hits traffic gets neither E204 nor E223". Keep the existing "refuses a hit between actors of two bands with E223" test unchanged and green.
- [ ] Write "E515 from layout() for the fixture's lanes block". The message names `road`. It lands here, with the first IR that can reach `layout()`.
- [ ] Implement it. `checkLaneHits` runs before the `E204` loop. `E515` goes at the top of `layout()`. Then add the `build.ts` `E708` cases and the playtester's throws, so the exhaustive switches compile.
- [ ] Run `npx vitest run packages/compiler`. Commit.

### Task 4: The loud boundary

**Files:** `latches.ts`. Tests: `packages/compiler/test/build.test.ts`, `latches.test.ts`, `packages/cli/test/cli.test.ts`.

- [ ] Write the failing tests:
  - "p1 check and p1 build refuse the fixture with E515". The exit code is 1.
  - "a hop, a traffic move and a return in every frame and in a hits rule each throw E708". Use a hand-built IR, as the existing per-action switch tests do.
  - "sharedLatches throws for a hits rule whose holder has no binding". This is tank-arena's layout with tank1's binding removed. Watch it fail first: today's code returns `[]` and does not throw.
- [ ] Implement it.
  - Replace `!a || !b → return []` with an `Error` naming the holder. It is not a `P1Error`: the checker should already have stopped such a rule, so a missing binding is the compiler's bug.
  - Keep `a.object === b.object → []`.
- [ ] Confirm that `bindObjects` throws its own diagnostics (`E508`, `E511`, `E510`) before `sharedLatches` can see an unbound holder.
- [ ] Run the whole suite, `npm test`. A test that newly throws is a game that relied on the silent `[]`: report it, and do not loosen the throw. Commit.

### Task 5: SPEC, inventory, byte identity

- [ ] SPEC: the §4.4 lanes paragraph, the §13 rows above, and the `E515`/`E708` paragraph. `docs/testing.md`: the rows only.
- [ ] Check byte identity. Build `examples/tank-arena/tank-arena.p1` and `examples/rally/rally.p1` with `npx tsx packages/cli/src/main.ts build`, on `main` and on this branch. `sha256sum` must match. `rally-golden.test.ts`, `golden.test.ts` and `static-build.test.ts` stay green.
- [ ] Run `npm run check`. Push, run `git rev-parse HEAD origin/lane-crossing-phase-a`, and open the PR.

## Left open on purpose

- Whether the parser also accepts lane attributes in another order. The formatter writes the design's order.
- Whether `hops with J` must name the crosser's own `controls`. The design is silent.
- What happens to the spare lines when every lane has a `height` and the frame is short. C's ledger raises `E503` today.
- Where `returns` and `hops` may appear (`every frame` or `when`). That is `E708`'s job, and D narrows it.
