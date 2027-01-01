# Lives and game over Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** an author writes `lives`, `when ... run out` and `game over ... until joystick1 fires` in a `.p1`, and `frog-crossing` ships with three lives and a restart.

**Architecture:** lives are a kind of score in the IR, so binding, positioning and glyph pointers work unchanged. The rules of each blanked region are emitted in two arms, live and frozen, padded to the same number of lines. Each task is one branch and one pull request with an independent review.

**Tech Stack:** TypeScript, vitest, our emulator and assembler, DASM in CI, Stella 7.0c (dev only).

**Reviewed 2026-12-31** by an independent plan review that measured it with patched compiler output. Numbers marked *review* are its own.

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
5. **A red HUD leaking into the field below it** in any game. Task 3, `the bar is the HUD`.

## Decisions the design left open

1. **One lives counter a scene.** A second is refused. The `gameOver` byte then needs no record of whose lives ran out.
2. **A `run out` rule holds exactly one action, `game over`.** Anything else in it is refused.
3. **The HUD band holding the lives must be the scene's first band**, because its red background starts in vertical blank. This is narrower than the design's "in a band, where a score can go".
4. **`gameOver` is a byte of its own**: 0 playing, 1 over and waiting for fire to be released, 2 over and armed. It is appended after every existing byte, as `hopArrived` is, so no address moves. It is not in `game.variables`.
5. **A game with no `run out` rule emits exactly what it emits today** (but for task 3's amendment 2). No gate, no byte, no colour write. A `--static` build runs no rules, so it has no gate either: it draws the lives it was declared with.
6. **What happens on which frame.** Task 2 writes this into SPEC §4.3, so that task 4's builder never needs task 3:
   - The game ends in the overscan of the frame in which lives reach 0, whichever rule took the last one. A life taken by `hits` shows from the next picture, because `hits` runs after the picture. One taken by a rule that runs before the picture, as in rally, shows in that same picture. The red HUD starts with the next picture either way.
   - A frame that begins with the game over reads the button once, before its picture. The first such frame with fire released arms the restart. A later one with fire pressed restarts.
   - The restart frame resets every declared value, then draws the new game. Its `every frame`, `touches` and `reaches` rules do not run. Its `hits` and `run out` rules do, because they follow the picture, as they do after power-on.

## File Structure

| File | Change |
|---|---|
| `packages/emulator/src/tia.ts`, `machine.ts`, `golden.ts`, `tools/golden.ts` | Fire buttons as inputs |
| `packages/parser/src/ast.ts`, `parser.ts`, `format.ts` | `LivesDecl`, `LoseLifeStmt`, `WhenRunOutDecl`, `GameOverStmt` |
| `packages/compiler/src/ir.ts`, `check.ts`, `latches.ts` | `ScoreIr.lives`, `LoseLifeRule`, `WhenRunOutIr`, the refusals |
| `packages/compiler/src/gameover.ts` | **New.** The frozen arm, the restart and the two-arm gate. `build.ts` is 1,720 lines and gets only the calls |
| `packages/compiler/src/rules.ts`, `build.ts` | `lowerLoseLife`, composition. `ruleLines` moves out of `build.ts` into `rule-lines.ts` (new), which both import, or `gameover.ts` makes an import cycle |
| `packages/runtime/src/emit.ts`, `entries.ts`, `lanes.ts` | The HUD's line of set-up, the icon table, the background restored below the HUD |
| `packages/playtest/src/interpreter.ts`, `input.ts`, `observe.ts`, `picture.ts`, `play.ts`, `cli.ts`, `variants.ts`, `variants-cli.ts` | The same rules, read from the design and SPEC |

---

### Task 1: The emulator reads the fire buttons

**Files:** modify `packages/emulator/src/tia.ts:285-297`, `machine.ts` (`RunFrameOptions`, `runFrame`), `golden.ts` (`GoldenFrame`, `FRAME_RE`, the frame line, `toGoldenFrame`, `ScriptPhase`) and `tools/golden.ts`. Test: `packages/emulator/test/fire-button.test.ts` (new).

**Changes an existing test, so it gets a test audit:** `collision.test.ts:117`, `still reads INPT4 as not-pressed`, expects 0. It becomes `0x80`, which is what its title says. *Review:* it is the only one of 631 emulator tests that fails.

**Interfaces — produces:**
- `RunFrameOptions.fire0?: boolean` and `fire1?: boolean`, default `false`, applied before the frame runs.
- `INPT4` reads `0x80` released and `0x00` pressed; `INPT5` the same for `fire1`. `INPT0` to `INPT3` still read 0, with a comment saying paddles are not modelled. The button latch (`VBLANK` bit 6) is not modelled either: a write that sets it throws, as the vertical-delay registers do.
- `ScriptPhase.fire0?: boolean` and `fire1?: boolean`. A golden frame line gains ` fire=0`, ` fire=1` or ` fire=01` after `swchb`, **only when a button is pressed**.
- `expandInputs(script): { swcha: number; fire0: boolean; fire1: boolean }[]`. `expandScript` stays, for its existing callers. `tools/golden.ts` uses `expandInputs`, and `toGoldenFrame` takes the buttons.

- [ ] **Step 1: Write the failing tests.** A hand-written ROM in the test copies `INPT4` and `INPT5` to RAM `$80` and `$81` each frame.
  - Idle: both bytes have bit 7 set. `fire0: true`: `$80` has it clear, `$81` set. `fire1: true`: the reverse. Released on the next frame: both set again.
  - `parseGolden` round-trips a frame with ` fire=0`. A frame with no button prints today's line exactly.
  - ` fire=2` and an empty ` fire=` throw.
  - **End to end:** a script whose second phase holds `fire0` is expanded, run and serialised. The ROM's `$80` and the frame lines both show the press, on that phase's frames only.
- [ ] **Step 2:** `npx vitest run packages/emulator/test/fire-button.test.ts`. Expected: FAIL, idle bit 7 is clear.
- [ ] **Step 3: Implement.** Replace the comment at `tia.ts:293`, which calls 0 "not pressed".
- [ ] **Step 4:** the same command passes. `npm run rom-manifest` and `npx vitest run packages/emulator` pass with no golden changed.
- [ ] **Step 5: Commit** `feat(emulator): fire buttons, released by default`.

### Task 1B: Charge what overscan runs before its first rule

An existing bug, found by the review, that the gate would make easier to hit. `emitFrame` writes `VBLANK`, and the kernel may clear the GRPs, on the same line as the first overscan rule, and nothing charges them. *Review:* rally with six more assignments in its first `hits` rule compiles, and 10 of 800 frames are not 262 lines.

Refusing those games would also refuse tank-arena with two scoring actions, which holds 262 today and has a test that says so. So the opening writes get a line of their own when they do not fit with the first rule.

**Files:** modify `packages/compiler/src/build.ts`, and `packages/runtime/src/frame.ts` to read the opening from one place. Test: `packages/compiler/test/build.test.ts`.

- [ ] **Step 1: Write the failing test:** that scene runs 800 frames at 262. At exactly 76 cycles no line is added, and at 77 one is. A game that has used all of overscan's lines and needs one more is refused.
- [ ] **Step 2: Implement:** cost the code after the visible region's last WSYNC together with the first overscan fragment, read from what is emitted, as `vblankFirstLine` does for vertical blank. Over 76, emit one `sta WSYNC` after the `VBLANK` write and count it in overscan's lines. A fragment over 76 by itself is still E706.
- [ ] **Step 3:** `npm run check` and `npm run rom-manifest` pass with no ROM and no existing test changed. Commit `fix(compiler): charge overscan's opening writes`.

### Task 2: Parser, formatter, checker and IR

**Files:** modify the parser and compiler files above, `build.ts` and `packages/playtest/src/interpreter.ts` (refusing cases only), `docs/SPEC.md` §4.3 and §4.4. Create `tests/fixtures/p1/lives/frog-lives.p1` (the example with the design's three edits), `frog-lives-digit.p1` (no `icon`, `start 5`) and `rally-lives.p1` (below). Tests: `packages/parser/test/lives.test.ts`, `packages/compiler/test/lives-check.test.ts`.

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
| E251 | The lives' band is not the scene's first |
| E250 | Lives and a score with the same name: both would be the holder `score NAME`, and the layout binds it twice |
| E201 / E702 | A missing colour / a control that is not a joystick, as elsewhere |

- [ ] **Step 1: Confirm the codes are free:** `rg -n "E139|E24[3-9]|E25[01]" packages docs -g '!docs/superpowers/plans'` finds none. If one is taken, use the next free one and correct this table in the same commit.
- [ ] **Step 2: Write the failing tests.** The three fixtures parse, `p1 fmt` leaves each byte-identical, and `check` gives the IR above. One test a row for the table, including each side of a limit: `start 3` and `4` with an icon, `9` and `10` without, and `x` 117 and 118 with `start 3`.
- [ ] **Step 3:** run both files. Expected: FAIL, E107 for `lives`.
- [ ] **Step 4: Implement.** `lives frogs -= 1` parses through the `score p0 += 1` path. `sharedLatches` uses the icon's drawn width, `16 * (start - 1) + 8`, where it assumes a digit. Until task 3, `build()` itself refuses a game with lives (E708), `--static` included, because a static build never calls `lowerRules`. `p1 check` accepts it. The new action must be handled wherever a `switch` over `RuleAction` ends in `never`: `interpreter.ts` refuses it until task 4. `_score` is written out at `build.ts:847` and `:1234-1239`; take the variable's name from one function.
- [ ] **Step 5: Update `docs/SPEC.md`.** Replace the sketched `lives icons ship count lives` with the real form, drop `lives` from the "not built" list, move it from the footer to the HUD, add `run out` after `hits` in §4.3's order of rules, and write decision 6 there in full.
- [ ] **Step 6:** both files pass, then `npm run check` and `npm run rom-manifest`. Commit `feat(language): lives, run out and game over`.

### Task 3: Lowering and drawing

**Amended 2027-01-01, before the build.** Where the text below differs, this holds.

1. **Overscan's opening.** Task 1B costs the kernel's closing code and the `VBLANK` write with the first overscan fragment, and gives the opening its own line when they do not fit. Both overscan arms go through that. The opening, the gate's test and the jump to the arm are costed with that arm's own first fragment. The two arms still end with equal line counts.
2. **Vertical blank's opening, for every game.** The end of the VSYNC loop and `sta VSYNC` (9 cycles, costed as 11 by `vblankFirstLine()`) share a line with the first vertical-blank rule, and nothing charged them. A reviewer measured a `touches` rule charged at exactly 76 cycles ending its line on cycle 74: 3 cycles more give 263 lines. The opening is costed with the first fragment of whatever comes first, each arm separately, and a line is spent when they do not fit. The restart's stores are straight-line code, so nothing overstates their cost. No committed ROM changes. Other games can, so this is an exception to decision 5: a game without lives, whose first rule is long, may take one line more, and is refused (`E705`) if it had none left.
3. **The first full frame after power-on.** A reviewer saw it at 263 lines in a few hand-padded builds. Only the power-on frame itself is exempt (FRAME-1). If it is met, find out why and report it.

**What follows from 1 and 2:** the extra line comes *after* the test and the jump, inside the arm that needs it, and the padding evens the arms out. So a rule that fits a line by itself always fits, and the gate refuses no game with `E706`. The text below says it would.

**Files:** create `packages/compiler/src/gameover.ts` and `rule-lines.ts`; modify `rules.ts`, `build.ts`, `runtime/src/emit.ts`, `runtime/src/entries.ts`, `runtime/src/lanes.ts`, `docs/kernel-measurements.md`. Add the fixtures to `tools/rom-manifest.ts` and `tools/compiled-asm.ts`. Tests: `packages/compiler/test/gameover.test.ts`, `packages/emulator/test/lives-game.test.ts`.

**Interfaces — consumes** tasks 1 and 2. **Produces:**

```ts
// rules.ts
lowerLoseLife(rule: LoseLifeRule, label: string): string[]   // an action: no WSYNC; stops at 0
// gameover.ts
interface Gated { readonly code: string[]; readonly lines: number; readonly worst: string[] }  // the dearer arm
gate(live: string[], frozen: string[], label: string, ram: RamMap): Gated
frozenBlank(game: GameIr, label: string): string[]           // button, then restart
runOutCheck(rule: WhenRunOutIr, label: string): string[]     // one fragment, ends on WSYNC
```

**How it fits together:**

- `gate` tests `gameOver`, runs one arm and skips the other. The live arm is too long for a branch across it, so the test is `beq Live / jmp Frozen`. **Cost each arm alone with `ruleLines`, then pad the shorter with `sta WSYNC`.** Costing the joined text would charge both arms. The test and the jump count toward the first fragment of the arm they run with. The live arm's closing `jmp` runs after its last WSYNC, so it is charged to the line after the gate. `checkBudget` is given `worst`, not the joined text, or it reports both arms (*review:* 520 cycles against 369). The test adds about 10 cycles to the first fragment, so a game whose first rule is already near 76 is refused with E706, and the message says so.
- **Vertical blank, frozen arm:** read the button, step `gameOver` from 1 to 2 on release, and on a press at 2 store the initial value of **every** `game.variables` entry, zeros included, and clear `gameOver`. Split the stores so no fragment passes 76 cycles. That frame draws the new game. It runs no other vertical-blank rule, and its overscan runs the live arm (decision 6).
- **Overscan, live arm:** today's `hits` rules, then `runOutCheck`. **Frozen arm:** `sta CXCLR` and the padding, so no stale contact survives a restart.
- **The HUD's line of set-up:** `NUSIZ1` and `COLUBK` are written **after the gated rules**, on a line of their own that is charged. Set in the clean-up instead, they are read before the restart: *review* measured a restart frame with one frog on a red bar. The lanes' clean-up is unchanged. *Review:* 25 cycles and one line.
- **Icon:** `NUSIZ1` comes from a four-byte table `0,0,1,3` indexed by the lives. The glyph pointer is the icon's, or eight blank rows at 0 lives. An icon shorter than 8 rows is padded to 8 with blank rows, because the glyph kernel always reads 8. All of it fits on DigitFont's page (*review*).
- **Background below the HUD:** written at the start of the first line after the HUD band, in every game with a `run out` rule, lanes included. On the HUD's closing line it would leave rally's bar 11 lines of 12, and a taller HUD's far shorter. With no restore, frog's bar is 14 lines of 12 (*review*). If it is emitted by the glyph kernel, `bcd-score-band` in `entries.ts` must declare `COLUBK`.

- [ ] **Step 1: Commit the predictions** in `docs/kernel-measurements.md` before any code: lines and worst-case cycles of each arm for the three fixtures, and the clock of the `COLUBK` restore. *Review* measured on patched output: `frog-lives` 12 vertical-blank rule lines and 2 in overscan; `rally-lives` 9 and 3; a game with no vertical-blank rules 2, both from the restart. Add one line to each for the HUD's set-up. The lanes' entry line with the background restore: 27 cycles, the restore at clock 12 of the first line below the HUD, exactly 12 red lines, and the frog placed as today at every x from 0 to 149.
- [ ] **Step 2: Write the failing unit tests.** `lowerLoseLife` at 3, 1 and 0. `gate` with live longer, frozen longer and equal: both arms cost `lines`, read back from the text.
- [ ] **Step 3: Write the failing behaviour tests**, each on real ROMs. Three more scenes, written in the test file, each naming what it is for:
  - **S1, two hits:** `rally-lives` with both paddles at the same x and y in the puck's path (*review* used x 24, y 30), `start 1`, and two `hits` rules that each hold only `lives tries -= 1`. Paddles even one pixel apart are hit on different frames, and with `start 2` a double hit lands on 0, so neither shows a wrap. Two rules for one pair are E302.
  - **S2, contact that lasts:** frog with `lives frogs -= 1` and no `returns`.
  - **S3, one rule:** two overlapping actors, one `hits` rule, nothing in `every frame`, and `start 1`. The actors never separate, so only one life is ever taken.

  The tests:
  - `three squashes end the game`: lives 3, 2, 1, 0, one per contact, and the game over starts in the overscan that took the last.
  - `nothing moves while over`: for 300 frames every `game.variables` byte and every drawn object is unchanged.
  - `the bar is the HUD`: exactly the HUD's lines are red, for each fixture and for rally with a 24-line HUD.
  - `held fire does not restart`, `fire restarts`: held for 120 frames, released, then pressed.
  - `restart resets everything`: while over, **every** `game.variables` byte is set to a value that is not its initial one. After the restart each is its initial value, except the contact flags of `hits` rules, which that frame's own overscan rewrites. S3 covers those. A `touches` flag is not rewritten, so it is checked here like any other.
  - `the restart frame draws the new game`: three icons and no red, from the trace.
  - `the other joystick does not restart`.
  - `two hits on the last life` (S1): lives 0, one game over.
  - `a contact at the end is not scored in the next game` (S2).
  - `a one-rule game freezes at 262` (S3). Its actors start touching, so the restart frame takes the life again and the game ends again: that is decision 6.
  - `restart holds the stick`.
  - `icons`: 3, 2, 1 and 0 pictures at x 92, 108 and 124 plus the draw offset of 3, from the trace. Once more with a 6-row icon, whose last two rows are blank.
  - `frame length`: 262 on every frame of 20 whole games, for each fixture and S1 to S3.
- [ ] **Step 4:** run them. Expected: FAIL with E708.
- [ ] **Step 5: Implement** until they pass.
- [ ] **Step 6: Known-positives.** Patch the emitted source and watch the **named** test fail. Keep them as tests, as phase D's are.

| Patch | Test that fails |
|---|---|
| Remove one padding WSYNC from the **frozen overscan** arm | `a one-rule game freezes at 262` (S3). From the live blank arm it shows on one frame only, inside the two that settle |
| Drop each restart store in turn, in a loop over all but the `hits` flags | `restart resets everything` |
| Drop the restart store of a `hits` flag | `a one-rule game freezes at 262` (S3): lives stay at 1 after the restart, where a full restart gives 0 |
| Start `gameOver` at 2 | `held fire does not restart` |
| Drop the frozen `CXCLR` | `a contact at the end` (S2). It is invisible in `frog-lives`, whose squash returns the frog |
| Drop the background restore | `the bar is the HUD` |
| Wrap at 0 instead of stopping | `two hits on the last life` (S1) |
| Move the HUD's set-up line before the gate | `the restart frame draws the new game` |
- [ ] **Step 7:** record measured against predicted. Run `npm run check`, `npm run rom-manifest` (new lines only) and the DASM parity job. Commit `feat(compiler): lives, the freeze and the restart`.

### Task 4: The playtester plays whole games

**Files:** in `packages/playtest/src`, `interpreter.ts`, `input.ts`, `observe.ts`, `picture.ts`, `play.ts`, `cli.ts`, `variants.ts` and `variants-cli.ts`; its README and tests, and the allowlist in `playtest-independence.test.ts` if a new name is needed. That last is a change to an existing test.

**Its builder is given this task's text and not this plan**, whose decisions and review focus describe the implementation. It reads the design and `SPEC.md` §4.3, which holds the frame-exact rules. It must not open `gameover.ts`, `rule-lines.ts`, `rules.ts`, `build.ts`, `runtime/src/lanes.ts`, `runtime/src/emit.ts`, `docs/kernel-measurements.md`, emitted assembly or task 3's tests.

**Interfaces — consumes:** `RunFrameOptions.fire0/fire1`, the IR of task 2. **Produces:** `Stick.fire: boolean`, with `IDLE.fire` false. `Direction` becomes `'up' | 'down' | 'left' | 'right'`, because it is `keyof Stick` today. Staged states use `<name>_lives` from 1 to `start`: `input.ts:194` and `:628` stage `<name>_score` from 0 to 9, which is past the end of a table of four.

- [ ] **Step 1: Write the failing tests:** the interpreter and the ROM agree on every frame of the three fixtures over at least two whole games in one run, with the fire button held, tapped and idle at the end of a game. `picture.ts` expects the icons and the HUD's colour.
- [ ] **Step 2:** run `npx vitest run packages/playtest`. Expected: FAIL, the interpreter has no case for `loseLife`.
- [ ] **Step 3: Implement** the interpreter, then input plans that lose every life, wait, and restart. Assert that a run reached a game over and a restart before comparing it.
- [ ] **Step 4: Mutants.** At least six ROM edits and four interpreter edits, each caught: a life not taken, two taken, a restart that keeps the score, a restart on a held button, cars that move while over, and a HUD that stays black.
- [ ] **Step 5: Variants:** `start` 1 and 2, a digit, another colour, `joystick2`. Each changes the game as written.
- [ ] **Step 6:** `npm run playtest` and `npm run variants` pass. Commit `feat(playtest): lives and whole games`.

### Task 5: frog-crossing gets three lives

**Files:** modify `examples/frog-crossing/frog-crossing.p1` and its `README.md`, `README.md`, `tests/goldens/roms.sha256` (the two `frog-crossing` lines), `packages/emulator/test/frog-crossing-behaviour.test.ts` and its `support/lanes-shown.ts`, `packages/cli/test/cli.test.ts`, the header of `frog-crossing-surface.p1`, and the phase table of the lane-crossing design. **This task changes existing tests, so a test audit runs beside its review.**

- [ ] **Step 1: Write the failing tests** in `frog-crossing-behaviour.test.ts`, from the trace alone: three squashes show 2, 1 and 0 frogs; the HUD turns red; the crossings digit stays until fire; then 0 and three frogs.
- [ ] **Step 2:** run the file. Expected: FAIL, the right digit counts squashes.
- [ ] **Step 3: Make the example the design's program.** It now equals `frog-lives.p1`, so the same-assembly test compares it to that fixture instead of `frog-crossing-surface.p1`, which stays as the two-counter game with a header that says so.
- [ ] **Step 4: Keep the long tests on the long game.** The 500-frame script cannot run on a game that ends after three squashes (*review:* hopping every other frame ended it at frame 31). Those tests move to `frog-crossing-surface.p1`, assertions unchanged, and new short ones cover the example. `lanes-shown.ts` learns icons beside digits, and still throws on anything else. List each test that changed, and why, in the pull request.
- [ ] **Step 5: README:** the rules, the restart, and one mistake worth making: `start 4` with an icon is E243.
- [ ] **Step 6:** `npm run rom-manifest -- --write`, and review that exactly two lines changed. Run `npm run check`. Commit `feat(examples): three lives and a game over in frog-crossing`.
- [x] **Step 7: Stella** (2027-01-01: played by the user; which items were tried was not recorded). The coordinator takes stills. The user plays from this checklist:
  - Three frogs at the top right, one fewer after each squash.
  - At the third, the top bar turns red, everything stops and the crossings stay on screen.
  - Holding Space through the last squash does not restart. Releasing and pressing it does.
  - The new game has three frogs, a 0 and the cars back where they began.
  - The stats overlay (Alt + L) reads 262 throughout.

## Order

Tasks 1, 1B and 2 touch different code and can run at the same time; expect a small conflict in `docs/testing.md`'s inventory, and in `build.ts` between 1B and 2. Task 3 needs all three. Task 4 needs 1 and 2 to start, and 3 to finish. Task 5 needs 3 and 4. Lane crossing's phase G follows.
