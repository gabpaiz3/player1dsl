# Lives and game over Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** an author writes `lives`, `when ... run out` and `game over ... until joystick1 fires` in a `.p1`, and `frog-crossing` ships with three lives and a restart.

**Architecture:** lives are a kind of score in the IR, so binding, positioning and glyph pointers work unchanged. The rules of each blanked region are emitted in two arms, live and frozen, padded to the same number of lines. Each task is one branch and one pull request with an independent review.

**Tech Stack:** TypeScript, vitest, our emulator and assembler, DASM in CI, Stella 7.0c (dev only).

**Spec:** [`docs/superpowers/specs/2026-12-31-lives-and-game-over-design.md`](../specs/2026-12-31-lives-and-game-over-design.md), approved 2026-12-31. Read it first, then `docs/testing.md`.

## Global Constraints

- Every line in `tests/goldens/roms.sha256` stays as it is through tasks 1 to 4. Task 5 changes only the two `frog-crossing` lines. `tank-arena`, `rally` and `frog-crossing-surface` never change.
- The two committed traces in `tests/goldens/` stay byte-identical, headers included.
- 262 lines on every frame: playing, frozen, and on the frames that end and restart a game.
- Any rule fragment is at most 76 cycles with its `sta WSYNC` (E706).
- A refusal is a diagnostic with a code, a span on the offending line and a hint saying what to write. Nothing is dropped silently.
- No skipped, focused or deleted tests. Changed tests are listed in the pull request and audited.
- `npm ci`, never `npm install`.

## Review Focus

1. **A player holding fire when the last life goes.** The game over must stay until fire is released and pressed again. Task 3, `held fire does not restart`.
2. **Two hits at once on the last life**, from two `hits` rules in one frame. Lives stop at 0 and one game over results. Task 3, `two hits on the last life`.
3. **Restarting with the stick held.** The frog must not hop until the stick is centred, as at power-on. Task 3, `restart holds the stick`.
4. **A game whose rules take fewer lines than the restart.** The frame must still be 262 lines. Task 3, `a one-rule game freezes at 262`.
5. **A red HUD leaking into the field below it** in a game without lanes. Task 3, `rally's field keeps its background`.

## Decisions the design left open

1. **One lives counter a scene.** A second is refused. The `gameOver` byte then needs no record of whose lives ran out.
2. **A `run out` rule holds exactly one action, `game over`.** Anything else in it is refused.
3. **The HUD band holding the lives must be the scene's first band**, because its red background starts in vertical blank.
4. **`gameOver` is a byte of its own**: 0 playing, 1 over and waiting for fire to be released, 2 over and armed. It is appended after every existing byte, as `hopArrived` is, so no address moves. It is not in `game.variables`.
5. **A game with no `run out` rule emits exactly what it emits today.** No gate, no byte, no colour write.

## File Structure

| File | Change |
|---|---|
| `packages/emulator/src/tia.ts`, `machine.ts`, `golden.ts` | Fire buttons as inputs |
| `packages/parser/src/ast.ts`, `parser.ts`, `format.ts` | `LivesDecl`, `LoseLifeStmt`, `WhenRunOutDecl`, `GameOverStmt` |
| `packages/compiler/src/ir.ts`, `check.ts`, `latches.ts` | `ScoreIr.lives`, `LoseLifeRule`, `WhenRunOutIr`, the refusals |
| `packages/compiler/src/gameover.ts` | **New.** The frozen arm, the restart and the two-arm gate. `build.ts` is 1,720 lines and gets only the calls |
| `packages/compiler/src/rules.ts`, `build.ts` | `lowerLoseLife`, composition |
| `packages/runtime/src/lanes.ts`, `emit.ts` | Clean-up from the lives and the flag, the icon table, the HUD's colour restored |
| `packages/playtest/src/interpreter.ts`, `input.ts`, `observe.ts`, `picture.ts` | The same rules, read from the design |

---

### Task 1: The emulator reads the fire buttons

**Files:** modify `packages/emulator/src/tia.ts:285-297`, `machine.ts` (`RunFrameOptions`, `runFrame`), `golden.ts` (`GoldenFrame`, `FRAME_RE`, the frame line, `toGoldenFrame`, `ScriptPhase`). Test: `packages/emulator/test/fire-button.test.ts` (new).

**Interfaces — produces:**
- `RunFrameOptions.fire0?: boolean` and `fire1?: boolean`, default `false`, applied before the frame runs.
- `INPT4` reads `0x80` released and `0x00` pressed; `INPT5` the same for `fire1`. `INPT0` to `INPT3` still read 0, with a comment saying paddles are not modelled.
- `ScriptPhase.fire0?: boolean` and `fire1?: boolean`. A golden frame line gains ` fire=0`, ` fire=1` or ` fire=01` after `swchb`, **only when a button is pressed**.

- [ ] **Step 1: Write the failing tests.** A hand-written ROM in the test copies `INPT4` and `INPT5` to RAM `$80` and `$81` each frame.
  - Idle: both bytes have bit 7 set. `fire0: true`: `$80` has it clear, `$81` set. `fire1: true`: the reverse. Released on the next frame: both set again.
  - `parseGolden` round-trips a frame with ` fire=0`. A frame with no button prints today's line exactly.
  - ` fire=2` and an empty ` fire=` throw.
- [ ] **Step 2:** `npx vitest run packages/emulator/test/fire-button.test.ts`. Expected: FAIL, idle bit 7 is clear.
- [ ] **Step 3: Implement.** Replace the comment at `tia.ts:293`, which calls 0 "not pressed".
- [ ] **Step 4:** the same command passes. `npm run rom-manifest` and `npx vitest run packages/emulator` pass with no golden changed.
- [ ] **Step 5: Commit** `feat(emulator): fire buttons, released by default`.

### Task 2: Parser, formatter, checker and IR

**Files:** modify the parser and compiler files above, `docs/SPEC.md` §4.3 and §4.4. Create `tests/fixtures/p1/lives/frog-lives.p1` (the example with the design's three edits), `frog-lives-digit.p1` (no `icon`, `start 5`) and `rally-lives.p1` (below). Tests: `packages/parser/test/lives.test.ts`, `packages/compiler/test/lives-check.test.ts`.

`rally-lives.p1` is `examples/rally/rally.p1` with `score p1` replaced by `lives tries at (92, 2) start 2 color hud`. In `when puck touches field left`, `lives tries -= 1` replaces `score p1 += 1`, and `when tries run out:` holds `game over color red until joystick2 fires`.

**Interfaces — produces:**

```ts
// ir.ts
ScoreIr.lives: { readonly icon: string | null } | null   // null for a score
LoseLifeRule { kind: 'loseLife'; variable: string }       // joins RuleAction
WhenRunOutIr { lives: string; variable: string; color: number;
               control: 'joystick1' | 'joystick2'; span: Span }
GameIr.runOut: WhenRunOutIr | null
```

The state is `<name>_lives`, a `byte` whose initial value is `start`. It is allocated where `<name>_score` would be.

**Refusals**, each tested for its code, its span's line and its hint:

| Code | When |
|---|---|
| E139 | `lives` malformed or missing `start` or `color`; `game over` missing `color C until joystickN fires` |
| E243 | `start` below 1, above 3 with an icon, or above 9 without |
| E244 | The icon is not a sprite, is not 8 wide, is taller than 8 rows, or its last picture passes the right edge: `x + 3 + 16 * (start - 1) + 7 > 159` |
| E245 | `icon` in a scene with no lanes block, or not the HUD's second item |
| E246 | `-=` with anything but 1, or on something that is not lives; `+=` or `=` on lives |
| E247 | Lives with no `run out` rule, or a `run out` rule for lives nothing takes |
| E248 | A second lives counter, or a second `run out` rule |
| E249 | `game over` outside `run out`, or a `run out` body that is not exactly one `game over` |
| E250 | The lives' band is not the scene's first |
| E202 / E702 | A missing colour / a control that is not a joystick, as elsewhere |

- [ ] **Step 1: Confirm the codes are free:** `rg -n "E139|E24[3-9]|E250" packages docs` finds none. If one is taken, use the next free one and correct this table in the same commit.
- [ ] **Step 2: Write the failing tests.** The three fixtures parse, `p1 fmt` leaves each byte-identical, and `check` gives the IR above. One test a row for the table, including each side of a limit: `start 3` and `4` with an icon, `9` and `10` without, and `x` 117 and 118 with `start 3`.
- [ ] **Step 3:** run both files. Expected: FAIL, E107 for `lives`.
- [ ] **Step 4: Implement.** `lives frogs -= 1` parses through the `score p0 += 1` path. `sharedLatches` uses the icon's drawn width, `16 * (start - 1) + 8`, where it assumes a digit. Until task 3, `build` refuses a game with lives through `unlowered` (E708); `p1 check` accepts it.
- [ ] **Step 5: Update `docs/SPEC.md`.** Replace the sketched `lives icons ship count lives` with the real form, drop `lives` from the "not built" list, and add `run out` after `hits` in §4.3's order of rules.
- [ ] **Step 6:** both files pass, then `npm run check` and `npm run rom-manifest`. Commit `feat(language): lives, run out and game over`.

### Task 3: Lowering and drawing

**Files:** create `packages/compiler/src/gameover.ts`; modify `rules.ts`, `build.ts`, `runtime/src/lanes.ts`, `runtime/src/emit.ts`, `docs/kernel-measurements.md`. Add the fixtures to `tools/rom-manifest.ts` and `tools/compiled-asm.ts`. Tests: `packages/compiler/test/gameover.test.ts`, `packages/emulator/test/lives-game.test.ts`.

**Interfaces — consumes** tasks 1 and 2. **Produces:**

```ts
// rules.ts
lowerLoseLife(rule: LoseLifeRule, label: string): string[]   // an action: no WSYNC; stops at 0
// gameover.ts
interface Gated { readonly code: string[]; readonly lines: number }
gate(live: string[], frozen: string[], label: string, ram: RamMap): Gated
frozenBlank(game: GameIr, label: string): string[]           // button, then restart
runOutCheck(rule: WhenRunOutIr, label: string): string[]     // one fragment, ends on WSYNC
```

**How it fits together:**

- `gate` tests `gameOver`, runs one arm and skips the other. **Cost each arm alone with `ruleLines`, then pad the shorter with `sta WSYNC`.** Costing the joined text would charge both arms. The test and the jump count toward the first fragment of the arm they run with. The live arm's closing `jmp` runs after its last WSYNC, so it goes to `lineGlyphPointers` as part of `before`.
- **Vertical blank, frozen arm:** read the button, step `gameOver` from 1 to 2 on release, and on a press at 2 store the initial value of **every** `game.variables` entry, zeros included, and clear `gameOver`. Split the stores so no fragment passes 76 cycles. That frame draws the new game and runs no other rule.
- **Overscan, live arm:** today's `hits` rules, then `runOutCheck`. **Frozen arm:** `sta CXCLR` and the padding, so no stale contact survives a restart.
- **Icon:** `NUSIZ1` comes from a four-byte table `0,0,1,3` indexed by the lives, in the lanes' clean-up. The glyph pointer is the icon's, or eight blank rows at 0 lives. The table shares DigitFont's page.
- **HUD colour:** written in vertical blank from `gameOver`. A lanes game needs nothing more, because its next band sets `COLUBK`. Any other game restores the scene's background on the HUD's closing line, where the two GRP clears already sit in horizontal blank.

- [ ] **Step 1: Commit the predictions** in `docs/kernel-measurements.md` before any code: lines and worst-case cycles of each arm for the three fixtures, and the clock of the `COLUBK` restore. The design's prototype gives `frog-lives`: 12 vertical-blank rule lines on both arms.
- [ ] **Step 2: Write the failing unit tests.** `lowerLoseLife` at 3, 1 and 0. `gate` with live longer, frozen longer and equal: both arms cost `lines`, read back from the text.
- [ ] **Step 3: Write the failing behaviour tests**, each on real ROMs:
  - `three squashes end the game`: lives 3, 2, 1, 0, one per contact, and the game over starts in the overscan that took the last.
  - `nothing moves while over`: for 300 frames every `game.variables` byte and every drawn object is unchanged, and the HUD is colour `red`.
  - `held fire does not restart`, `fire restarts`: held for 120 frames, released, then pressed. The next frame has every variable at its declared value.
  - `the other joystick does not restart`.
  - `two hits on the last life`, `restart holds the stick`, `a one-rule game freezes at 262`, `rally's field keeps its background`.
  - `a contact at the end is not scored in the next game`.
  - `icons`: 3, 2, 1 and 0 pictures at x 92, 108 and 124 plus the draw offset of 3, read from the trace.
  - `frame length`: 262 on every frame of 20 whole games, for each fixture.
- [ ] **Step 4:** run them. Expected: FAIL with E708.
- [ ] **Step 5: Implement** until they pass.
- [ ] **Step 6: Known-positives.** Patch the emitted source and watch the named test fail: remove one padding WSYNC (`frame length`); drop one restart store (`fire restarts`); start `gameOver` at 2 (`held fire does not restart`); drop the frozen `CXCLR` (`a contact at the end`); drop the `COLUBK` restore (`rally's field`); use `bcc` wrap instead of the stop at 0 (`two hits`). Keep them as tests, as phase D's are.
- [ ] **Step 7:** record measured against predicted. Run `npm run check`, `npm run rom-manifest` (new lines only) and the DASM parity job. Commit `feat(compiler): lives, the freeze and the restart`.

### Task 4: The playtester plays whole games

**Files:** the four `packages/playtest/src` files above, and its README and tests. **Its builder reads the design and `SPEC.md`, and must not open** `gameover.ts`, `rules.ts`, `build.ts`, `runtime/src/lanes.ts`, emitted assembly, task 3's tests or this plan's task 3.

**Interfaces — consumes:** `RunFrameOptions.fire0/fire1`, the IR of task 2. **Produces:** `Stick.fire: boolean`, with `IDLE.fire` false. `Direction` becomes `'up' | 'down' | 'left' | 'right'`, because it is `keyof Stick` today.

- [ ] **Step 1: Write the failing tests:** the interpreter and the ROM agree on every frame of the three fixtures over at least two whole games in one run, with the fire button held, tapped and idle at the end of a game. `picture.ts` expects the icons and the HUD's colour.
- [ ] **Step 2:** run `npx vitest run packages/playtest`. Expected: FAIL, the interpreter has no case for `loseLife`.
- [ ] **Step 3: Implement** the interpreter, then input plans that lose every life, wait, and restart. Assert that a run reached a game over and a restart before comparing it.
- [ ] **Step 4: Mutants.** At least six ROM edits and four interpreter edits, each caught: a life not taken, two taken, a restart that keeps the score, a restart on a held button, cars that move while over, and a HUD that stays black.
- [ ] **Step 5: Variants:** `start` 1 and 2, a digit, another colour, `joystick2`. Each changes the game as written.
- [ ] **Step 6:** `npm run playtest` and `npm run variants` pass. Commit `feat(playtest): lives and whole games`.

### Task 5: frog-crossing gets three lives

**Files:** modify `examples/frog-crossing/frog-crossing.p1` and its `README.md`, `README.md`, `tests/goldens/roms.sha256` (the two `frog-crossing` lines), `packages/emulator/test/frog-crossing-behaviour.test.ts`, `packages/cli/test/cli.test.ts`, the header of `frog-crossing-surface.p1`, and the phase table of the lane-crossing design. **This task changes existing tests, so a test audit runs beside its review.**

- [ ] **Step 1: Write the failing tests** in `frog-crossing-behaviour.test.ts`, from the trace alone: three squashes show 2, 1 and 0 frogs; the HUD turns red; the crossings digit stays until fire; then 0 and three frogs.
- [ ] **Step 2:** run the file. Expected: FAIL, the right digit counts squashes.
- [ ] **Step 3: Make the example the design's program.** It now equals `frog-lives.p1`, so the same-assembly test compares it to that fixture instead of `frog-crossing-surface.p1`, which stays as the two-counter game with a header that says so.
- [ ] **Step 4:** every behaviour still true of the game keeps its test. List each test that changed, and why, in the pull request.
- [ ] **Step 5: README:** the rules, the restart, and one mistake worth making: `start 4` with an icon is E243.
- [ ] **Step 6:** `npm run rom-manifest -- --write`, and review that exactly two lines changed. Run `npm run check`. Commit `feat(examples): three lives and a game over in frog-crossing`.
- [ ] **Step 7: Stella.** The coordinator takes stills. The user plays from this checklist:
  - Three frogs at the top right, one fewer after each squash.
  - At the third, the top bar turns red, everything stops and the crossings stay on screen.
  - Holding Space through the last squash does not restart. Releasing and pressing it does.
  - The new game has three frogs, a 0 and the cars back where they began.
  - The stats overlay (Alt + L) reads 262 throughout.

## Order

Task 1 and task 2 touch different packages and can run at the same time. Task 3 needs both. Task 4 needs 1 and 2 to start, and 3 to finish. Task 5 needs 3 and 4. Lane crossing's phase G follows.
