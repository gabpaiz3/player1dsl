# Testing guidelines

How this project tests, what exists today, and the disciplines that were learned by
getting them wrong. Read this before adding a test.

## Toolchain

**One library: [vitest](https://vitest.dev).** Its built-in `expect` covers assertions; no
separate assertion, mocking, or snapshot library is installed. That is deliberate — every
dependency in a compiler toolchain is a determinism and supply-chain surface, and vitest
already provides everything used here.

| Tool | Role |
|---|---|
| `vitest` | Test runner and assertions |
| `tsx` | Runs one-off TypeScript scripts (`npm run golden`) |
| `biome` | Lint and format, gated in pre-commit |
| `tsc` | Typecheck. `npm run typecheck` is `tsc --build` (the packages' `src/`, gated in pre-commit) then `tsc -p tsconfig.test.json` (every test file and `tools/`, in CI and `npm run check` only: it takes seconds, not the hook's fraction of one) |
| DASM | Cross-check for assembler byte parity. Never a runtime dependency, and not needed locally: the parity test skips loudly without it. CI's `dasm-parity` job installs it, so that is where parity is held. Its output goes to `build/reference/`, kept apart from `build/<name>.bin` where `p1 build` writes the compiler's own ROM — one shared name meant a compiler run silently replaced the baseline. |
| Stella | **Dev-only** reference emulator, used to validate our own emulator by agreement |

Config is `vitest.config.ts` at the repository root; tests are discovered at
`packages/*/test/**/*.test.ts`.

```bash
npm test                 # whole suite
npm run test:watch       # watch mode
npx vitest run packages/parser          # one package
npx vitest run -t 'clamps tank 0'       # one test by name
npm run check            # lint + typecheck + tests, as CI runs them
```

`npm run look` is not a test. It saves pictures of a game for an agent to judge, and [`tester-agent.md`](tester-agent.md)
is its guide.

## What exists

1953 tests across 125 files (67 of them skipped where DASM has not been run), regenerated from
the suite's JSON report on 2027-01-02, when the playtester learned sound. It had said 3357 across 122 when wide players
were put a pixel right, 3271 when sound's hints were held by tests, 3263 across 121 when sound was first played, 3159
across 118 when sound was first read and checked and its review met, 2937 across 114 when an
agent got a command to look at a game with, 2772 across 111 when a
simulated player learned to cross a road, 2692 across 110 when
frog-crossing got its golden, 2576 across 108 when a game too big for the
cartridge was refused and a review's findings were met, 2521 across 107 when the frame after power-on was put right, 2471
across 106 at phase 4 of lives and game over, which was merged after phase 5, 2238 across 98 after phase 5, 2236 at phase 5, 2206 at phase 3, 2023 across 94
and 1838 across 90 earlier the same day, 1775 across 89
on 2026-12-31, when the emulator learned the fire buttons, 1753 across 88 on 2026-12-22, at lane
crossing's phase F after its review, 1748 at phase F's first push, 1510 across 82 at
phase E, and 1366 across 79 earlier the same day, and 1225 across 73 on 2026-12-20, before lane
crossing's phase C, which added files and left the line; 1207 before the third batch of follow-ups, 1189 before the second, 1188 before rally's new serve added one, 1165 across 72 and 1155 across 71 earlier the same day, 782
across 59 on 2026-12-19, and 116 across 14 before that,
which had been false for months. Regenerate it from `vitest --reporter=json` rather than
editing counts by hand. They fall into four layers, and the layering matters: each one is
testable without the layer above it.

### Hardware model — `packages/emulator/test/`

Includes the tests that hold compiled ROMs against the hardware model, because that is the
layer they need.

| File | Tests | Covers |
|---|---|---|
| `frame-timing.test.ts` | 4 | The reference ROM is 4096 bytes and produces a stable 262-scanline frame split 3/37/192/30. Validated against Stella independently. |
| `timing-fixtures.test.ts` | 3 | WSYNC and the 6532 timer, each isolated by its own diagnostic ROM |
| `write-timing.test.ts` | 3 | A bus access lands on the instruction's final cycle |
| `trace.test.ts` | 7 | TIA write tracing and late-write detection, late from the read pixel itself on, GRP0/GRP1 held to where each tank is: tank-arena's two visible GRP clears are in time in play, and late but redundant once a tank is at the left wall |
| `objects.test.ts` | 27 | Player position, NUSIZ copies, a player two and four times as wide at every position, and its missile, which does not move with it; HMOVE motion, and the playfield's bit order; the first pixel the beam reads an object at, wrapped and copied objects included; the runtime's player and ball positioning offsets held to the strobe delays |
| `collision.test.ts` | 12 | The fifteen collision latches: level rather than edged, and cleared by CXCLR |
| `fire-button.test.ts` | 22 | The fire buttons, `INPT4` and `INPT5`: bit 7 set while released and clear while pressed, each on its own register and for its own frame, read by a ROM written in the test; `INPT0` to `INPT3` still 0; the button latch (`VBLANK` bit 6) refused; ` fire=0`, ` fire=1` and ` fire=01` in a golden frame line, nothing there when neither is pressed, and any other value refused; an input script's press reaching the ROM and the trace on its phase's frames only; a script that presses one refused by `expandScript`, which would drop it; a button that is not true or false, and a phase key no phase has, refused |
| `golden.test.ts` | 41 | Controller injection, the golden trace format, and the comparator, which reports frames given different sticks, switches or buttons; its GRP0, GRP1 and ENABL deadlines, read from where each object sits, against `golden-objects.asm` (three visible writes, each one pixel inside) and its twin with ENABL one `nop` late |
| `kernel-fixtures.test.ts` | 35 | The kernel fixtures' measured line costs, including the reposition rule: 3n at n = 2 (tank-arena) and n = 3 (`ball-and-paddles-separated.asm`), while `ball-and-paddles.asm` still records the old back-to-back 2n + 1. Rally's phase B: a ball placed in vertical blank held through a paddles-only boundary, with its no-HMCLR known-positive, and both candidate field kernels' per-line cycles, hblank write placement, boundary and entry cost, page placement, the absolute lines each object renders on, (b)'s pairing of paddle y, and ball-against-paddle contact edges |
| `rally-field-reference.test.ts` | 30 | `examples/rally/reference/field.asm`, the field kernel the compiler is held to, with top-referenced y: 262 lines in six RAM-set cases (both field edges included), the band at lines 58-231, each object's lines and position, the art top row first, every GRP0/GRP1/ENABL write in blank at its pinned clock, ENABL's exact values, 74 cycles a line, page placement. The field-band comparison in `support/field-band.ts` (records, per-line drawn values, starting register state, object positions) accepts the reference and rejects its one-instruction known-positive, a single moved ENABL record, an ENABL out of blank, an entry row computing counter 173, and the ten wrong ROMs review built (a position put back in overscan, and two that flicker, caught because two consecutive frames are compared) |
| `rally-field-emitted.test.ts` | 22 | The compiler's field band (a static build of the rally surface fixture) against the reference in all six cases, through `compareFieldBands`; 262 lines with three objects placed in vertical blank, the first check of `positionLines(3)`; the ball at x + 2 and RESBL only in vertical blank; 74 cycles a loop line and 73 on the last, from the trace; the loop count from the ledger; page placement; CTRLPF and COLUPF; a sprite drawn top row first; ENABL off after the band; movement bounds read from a ruled build, asserted to steer the puck, and checked on the trace, whole at each bound and a row short one step past; a 263-line frame at x = 150 and `E510` for an authored actor or score there |
| `borderless-field.test.ts` | 8 | A band of actors with no playfield: 262 lines with and without a height, static and ruled (it was `E503`, and a 518-line frame); no playfield drawn; the left clamp at x = 0; `E511` for a band holding scores and actors (a block in the HUD, a score in the field); `E512` for an object too tall for the ball kernel's table, at 84 lines in a 173-line field and not at 83 |
| `tia-fixtures.test.ts` | 20 | The TIA diagnostic ROMs against Stella's answers: one HMOVE moving every object, where RESPx, RESMx and RESBL land, which pixels a wide player collides on, the second-call displacement, and the landing-sweep instrument with its four-point known-positive |
| `positioning-gap.test.ts` | 27 | No positioning call strobes HMCLR on the previous call's HMOVE line, in tank-arena's two ROMs and the compiled rally, in both regions; every tank lands at x + 3 for every x, and does not when `PosObjectX` has lost its `align 16` and its loop is put across a page, wherever the code before it ends; rally's paddles at x + 3 and puck at x + 2 for every x from 0 to 149; the shipped gaps equal the Stella-verified ones; each landing-sweep fixture has the gap it was measured at; every fixture's divide loop is page-safe; rally's phase-B fixtures and field reference run at the 258 and 261 gaps the remedy was verified at; lane crossing's `PosLaneX` (`lane-position.asm`): two lines and the frame 262 at every x from 0 to 159, P1 at (x + 3) mod 160, `HMOVE` at clock 6 at x = 149 and 150, the frog's P0 unmoved, both of its divide loops page-safe, and `PosObjectX` in its place at 150 giving 263 |
| `lanes-reference.test.ts` | 16 | `examples/frog-crossing/reference/lanes.asm`, the lane kernel phase C is held to, in 44 RAM cases on two consecutive frames (the frog in every lane, and two traffic patterns with a different x in every lane): 262 lines, all 192 `COLUBK` values against the frame table (line 106 in lane 4's colour, and "two background lines, then black" on a background of $02), `GRP0`/`GRP1` 0 on every boundary line and the three after the HUD, each car top row first at (x + 3) mod 160 and in its lane's colour, copies wrapping 16, 32 and 64 apart through `Objects`' presence, the frog only in its lane at x + 3, the P0/P1 latch in four cases, the HUD redrawn after the lanes, `COLUP0` in the HUD's and then the frog's colour, every `HMOVE` after the HUD at clock 6, every lane-line write in blank, no `HMCLR` on an `HMOVE` line, page placement, and art that is not the same upside down. Each check rejects `spare-above.asm` (the spike's centring) or a patched reference; `support/lane-rows.ts` refuses a register the frame never wrote |
| `lanes-comparator.test.ts` | 13 | `compareLaneFrames` (`support/lane-trace.ts`) against `lanes.asm` and its patched copies: the reference against itself, the six patches of the plan (a `nop` before `stx COLUBK`, the wrong car x, a second far-path `nop`, `NUSIZ1` not cleared in vertical blank, a late HUD `COLUP1` all caught; a `nop` before a `WSYNC` not, by design), a reset-time `REFP0` and a moved digit; the header `.p1` equal to its fixture and `fmt`-stable |
| `lanes-emitted.test.ts` | 11 | The compiled lane kernel: a static build of the reference `.p1` write for write against `lanes.asm` in all 44 cases on two frames; `COLUBK` at clock 54 in the lane's colour, `NUSIZ1` per lane (mode 3 included), every boundary `HMOVE` at clock 6, the clean-up charged, one `WSYNC` per row end within the reference's clock + 3, page placement, and a full build's hit scoring once. Each with a known-positive patched into the emitted source |
| `lanes-scenes.test.ts` | 23 | Five shapes the reference never draws, each 262 lines with the ledger's `COLUBK` on every line: uneven shared heights (the spare lines on lane 8), 15-row art in 16-line lanes, every car at 159 with three close copies, two lanes, one score |
| `lanes-no-hud.test.ts` | 15 | `examples/frog-crossing/reference/lanes-no-hud.asm`, the lanes scene with no HUD phase C2 is held to, against the frame table in its header, in the 44 cases (no scores) on two frames: 262 lines (lane 0 one line short gives 261); every `COLUBK` (the entry line in the background, also on $02); `GRP0`/`GRP1` 0 on the entry line and every boundary; cars and the frog at x + 3 on the predicted lane lines; copies; car colours; `COLUP0` the frog's, written in this frame; the frog's `HMOVE` on frame line 6 and each boundary's at clock 6; 8 `HMCLR`s, none on an `HMOVE` line; the latch; page placement; `no-hud.p1` in its header. Registers are replayed without `laneRows`, which refuses line 0's never-written `COLUP1`; a check reading an unwritten register fails. Each check rejects a patched copy |
| `lanes-no-hud-emitted.test.ts` | 5 | A static build of `no-hud.p1` against `lanes-no-hud.asm` through `compareLaneFrames` in all 44 cases, and again with both on a background of $02 (red if the clean-up writes black); its ledger's frame table (one entry line, lanes of 18, 9 and 24); lane 0's pointers chosen in vertical blank after the crosser's `PosObjectX` (red with them moved into the clean-up); the `HMOVE` line of vertical blank at clock 117 and 114 as predicted, 42 cycles by `vblankHmoveLine`, and 19 `nop`s more giving 263 lines and a refusal |
| `lanes-rules.test.ts` | 59 | Lane crossing phase D's rules on full builds, against `support/lane-model.ts`, a model that imports nothing from the compiler: traffic for 400 frames, each wrap frame named, and every car x from 0 to 159 at every speed both ways; a hop for every scripted stick (diagonals, a direction changed without centring, a refused hop using the press, the right bound at x 141 and 142 by literal values, power-on with the stick held), with the frog's picture held to `lanes.asm`'s first frame; `reaches` firing once per hop into the lane and never for standing in it, a sideways hop in it or a return to it; a squash counted on the frame after a return; each fragment's `WSYNC` clock and its margin in `nop`s to a 263-line frame. With known-positives patched into the emitted source |
| `lanes-game.test.ts` | 16 | Whole lanes games built in full: the reference `.p1` against `lanes.asm` in all 44 cases on two frames, given the car positions the model predicts; the crosser-state invariant (no read of the crosser's or the traffic's state, and no lane-pointer store, before the rules) on four builds' source, and on the picture with a real hop, on the HUD and the no-HUD path, each with its known-positive; the no-HUD `HMOVE` line's clock moved and not; `no-hud.p1` in 14 lines; a 600-frame game of the design's example and the 30-lane scene at the `E705` limit, every frame 262 lines |
| `frog-crossing-behaviour.test.ts` | 55 | `examples/frog-crossing/` and its two-counter fixture, played by joystick script and read from the trace through `support/lanes-shown.ts`, with no RAM read or written. **The long game, `frog-crossing-surface.p1`**, which never ends: the frog whole in exactly one lane at P0's pixel on every frame, and each car whole in its own lane, 4 and 5 lines below its lane's top; every car at ((x0 +- speed x (i + 2)) mod 160 + 3) mod 160 in its colour and `NUSIZ1`, each lane wrapping; ten crossings, each from lane 1 to the start at pixel 79, the frog never drawn in the goal; every contact drawn, copies included, scored once on the next frame and nothing else (a squash straight after a return among them), also over 2000 frames of a script that reaches only lanes 5 to 8 and the start; both digits from 9 to 0; up held through a squash hopping once; sideways hops stopping at pixels 7 and 151; an idle player scoring nothing. Each check fails alone on its patched run, at the frame the plan measured, and the decoder throws on four edited traces (a frog in two lanes, a car on a boundary, a torn car, a lane with no car); with copies ignored it disagrees with the score from frame 57. **The example**, which ends after three squashes: two whole games in one run, 3, 2, 1 and 0 frogs, each gone on the frame after its contact; the whole HUD and nothing else red from the third; the crossings and the road still for 60 frames of stick, until fire; then a 0, three frogs, the declared cars, and the same hops playing the same game to its end; fire held through the end doing nothing until it is let go and pressed; in a run of its own, two squashes on frames in a row taking two frogs; and the long game's road checks for as long as the example lasts. Eight known-positives patch the emitted source, and the decoder refuses seven edited HUDs. `shownLanes` reads two digits and `shownLives` a digit and icons, chosen by the test, because no lives and a missing digit look the same. The example compiles to the same assembly as `lives/frog-lives.p1`, and its text is the long game's with the lives design's three edits |
| `tank-arena-behaviour.test.ts` | 3 | Movement clamping and the measured bound asymmetry |
| `static-build.test.ts` | 9 | A compiler-emitted ROM against the hand-written reference: 4096 bytes, 262 lines 3/37/192/30, and golden frame 0's visible region record for record |
| `rules-behaviour.test.ts` | 24 | The compiled tank-arena obeys its own rules: clamps, one joystick per tank, debounced scoring, all ninety golden frames, and 262-line frames under rules longer than a scanline; a score add wrapping modulo ten for every 9 + k |
| `overscan-opening.test.ts` | 36 | 262 lines through a contact for twelve ways a picture can end, not known to be all of them (a wall, one line thick or more; a field of one or two sprites, with a ball and without, and of a ball alone; two scores with none, one or two lines under them, and one score with none; lanes), with the longest first `hits` rule that shares the picture's last line and with the longest the compiler admits, found by asking it; and, as the known positive, 40 cycles of `nop` in the same rule, which makes exactly the contact frames long |
| `blank-opening.test.ts` (emulator) | 6 | 262 lines on every frame when the first rule of vertical blank is a `touches` rule as long as the compiler takes, sharing a line with the end of vertical sync or given the next; known positives, `nop`s added to it and the given line taken out |
| `power-on-frame.test.ts` | 58 | FRAME-1 from the first whole frame after power-on: 262 lines split 3/37/192/30 on it and the three after it, with the reset 0 to 77 cycles longer in `frog-crossing` (full and `--static`), `rally` and `tank-arena`, with 0 to 7 of `frog-crossing`'s cars moved to 0, and in every committed game the compiler accepts, full and `--static`; the first `VSYNC` write always on cycle 5; a reset 10 lines longer lengthening only the power-on frame. Known positives: without the `WSYNC` that ends the reset, the write lands on every cycle from 1 to 76, and 72 to 75, and no others, read 263; without the reset's `VBLANK` write, 3/0/229/30 at every length; without either, both; the reset's `VBLANK` is 2, from the write the machine sees, with the paddle inputs not grounded |
| `rom-size.test.ts` | 37 | LANG-1 and LANG-2: a game too big for the cartridge is `E519`. Unused art sized from the assembled symbols: a game that ends where the vectors begin plays write for write as it does without the art, full and `--static`; 1 to 6, 300 and 5,000 bytes over, in both, and 70,000, are refused by exactly that many, at the first sprite nothing draws. The review's rally, whose last table is on a page of its own, refused by 4 bytes, and played on the last page it fits. A game whose own sprites are too many, where each way out the hint offers builds and what would not help is not offered. Rally and `frog-crossing` with their own tables, routines and pointers pushed past $FFFF, up to 70,000 bytes, still `E519` by the exact number. Sprites drawn by an actor, a lane or a life are never called unused; `checkRomSize`, which `p1 check` asks, leaves the build's other refusals alone |
| `lives-game.test.ts` | 121 | Games with lives played through `support/lives-play.ts`, which reads the picture pixel by pixel: the three `tests/fixtures/p1/lives/` games and ten scenes each made for one thing (`support/lives-scenes.ts`). Lives taken and shown on the frame SPEC 4.3 says; 300 frames frozen with no state and no write changed; the red bar exactly the HUD's lines, edge to edge, the scene's own background in the HUD and below it while a game is played, both in colours that are not red and black too, and the clock the background comes back on; held, released, pressed and the other joystick's button; every declared value restored; the restart frame drawing the new game; icons at 3, 2, 1 and 0; 262 lines on every frame of 20 games a scene, and with the longest first rule in each region. Known positives, patched into the emitted source: a padding line short, each restart store dropped, `gameOver` armed from the start, the frozen `CXCLR`, the background's restore and the stop at 0 dropped, the HUD set up before the rules |
| `sound-behaviour.test.ts` | 42 | Both games with sound played, each channel read at the end of every frame by the bits the chip reads, against values worked by hand from the design: every sound of `sounds.p1` to its end, restarts of a sound by itself and by another, two channels at once; `hops` on every move, and on no refused or held one; a game over that lets sounds finish, and a restart that silences both; `sounds-field` over 4,000 frames against its contact flags; 262 lines split 3/37/192/30; the lines and cycles of the writes; `--static` writing none. Known positives, patched into the emitted source: the player inside the gate, a restart that keeps a byte, an idle player a line short; and, in the `.p1`, a frame too long |
| `rally-rules.test.ts` | 16 | Rally's phase D rules run on the surface fixture: a move by velocity reversing at each of the four bounds and never wrapping (x = 0 against vx = -1 stays 0); `touches` firing on the first frame at the clamp's resting value, once per contact, and again after leaving, on each edge; the left edge scoring for p1 and serving from x 134, y 45, heading down; negation of +1 and -1, and as a `hits` rule's only action; the whole surface at 262 lines while it bounces off both edges and each side scores |
| `rally-behaviour.test.ts` | 13 | `examples/rally/` played by joystick script and read from the trace, with no RAM read or written: the puck reversing whole at the top and bottom; one reversal over a three-frame contact with paddle 1, and one from paddle 0; a long rally that turns on paddle 1, paddle 0 and paddle 1 again; a miss on each side scoring once for the other and serving from in front of the scorer's paddle, at y 45 heading down, towards the side that missed; the same room for the puck behind each paddle, and serves that cross 121 and 120 columns to the paddle that missed; both paddles stopping whole at both bounds and never moving sideways; each beside a test that the thing moves at all; the example and the surface fixture compiling to the same assembly |
| `rally-golden.test.ts` | 12 | Rally against its golden, recorded from the COMPILER (see "Goldens" below): the frames and inputs are the committed script's; today's ROM matches all 521; every GRP0, GRP1 and ENABL write is in horizontal blank, so none can miss a deadline; the header says whose output it is. Seven faults edited into the emitted assembly, each rejected on the frame it first matters, and a field loop that overruns its line. One cycle more in that loop is not seen, which is asserted too |
| `rally-golden-coverage.test.ts` | 13 | That golden's input script, read from the drawn frames and not from its notes: each paddle held at each bound with the joystick still pushing, left and right held and doing nothing, a top and a bottom bounce, a one-frame return from paddle 1, a three-frame contact with paddle 0 that turns the puck once, and a miss on each side scored and served. Its frame numbers are pinned here |
| `frog-golden.test.ts` | 20 | Frog-crossing against its golden, recorded from the COMPILER: the frames, sticks and both fire buttons are the committed script's; today's ROM matches all 199; the header says whose output it is, and on which game each check behind it was made; the tests it rests on are there, with both halves of the lane kernel. A button or a stick changed in the committed text is an `input` mismatch on its frame, through `parseGolden` and `compareGolden`. Nine faults edited into the emitted assembly in as many bytes, each rejected on the frame it first matters: a car one pixel off once it has wrapped, a life not taken, the bar's colour, one frog too many, a restart that leaves a car, a fire button that need not be let go, joystick 2's button read for joystick 1's, joystick 2 using up joystick 1's press, and a hop down to the start refused |
| `frog-golden-coverage.test.ts` | 52 | That golden's input script, read from the drawn frames and not from its notes, no RAM and no trace: a hop each way, and one refused at each edge and at the start; a hop down from lane 8 to the start; joystick 2 pushed on the frame before a hop, each way; up held, hopping once; up and right, where up wins; two crossings and three squashes, one with up held through it; joystick 2 and its button in play and in the game over, and fire in play, doing nothing; fire held through the last squash, let go, and pressed for a new game with a crossing and a squash in it. Each of the 25 readings then fails on the script with its item taken out and every other frame in its place, and where the item does nothing the edited script draws the same frames. Its frame numbers are pinned here |
| `golden-strobes.test.ts` | 57 | The ten registers whose value the hardware ignores, held to what the emulator does with all 256 values of every TIA register. On tank-arena's golden and rally's: three edits that only change what a strobe is left holding are accepted; a strobe missing, doubled or a line late is rejected, and so is a wrong value in each register that carries one |
| `golden-generator.test.ts` | 87 | `npm run golden` itself, run on copies of the three traces in a temporary directory: all kept byte for byte; a change refused unless asked, and one the comparison allows left alone; a review named outside a recording, or `--golden-dir` with no directory (`--golden-dir=` too), refused before any work, run in an empty working directory that stays empty; `--golden-dir=<dir>` and `--stella-review=<text>` read like their spaced forms, and an argument it does not know (`--record-rally=yes`), or a flag given twice in either form, refused before any work, with neither directory written; `--stella-review` with no review after it (`--stella-review=`, or another flag next) refused with nothing written; a missing trace refused rather than crashed on; frames that fail against themselves never recorded, and a game that plays no frames never taken for unchanged beside an emptied trace; a recording refused past a missing gating test or a gate that skipped one, and made, marked NOT YET REVIEWED and saying so, past one that passed. Real vitest runs show what the gate's verdict reads: a run with every test filtered out is refused, and so is one that ran one of two and filtered out the other ("1 passed | 1 skipped", exit 0: the real incident's shape), and a report counting one test more than passed with every listed one passed, which only the count guard sees, and so is a gating file (`gate-fixture.test.ts`) that throws at import, throws in `afterAll`, holds no tests, skips its test, or leaves a promise rejected unhandled, which only vitest's exit status shows. The default runner is real vitest, and the script itself exits 1 on a refusal. The guards are driven again for frog-crossing, which has its own flag and gate: each of the two is recorded alone while the other is still checked, both flags together are refused before any work, and a trace with a button left out of a frame is refused, blaming the trace or the script and not the compiler. A recording whose other golden is empty, cut, made from a game that does not parse, or late against itself is still made; the run exits 1, and its last line names that file |
| `gate-fixture.test.ts` | 1 | Not a test of anything on its own: a gating file that `golden-generator.test.ts` makes fail, through `P1_GATE_FIXTURE`, in the ways a gating file has failed without failing a test, an unhandled rejection among them; or holds a second test, so a filter can leave one of two unrun |
| `rally-recording.test.ts` | 11 | The guards on `--record-rally`: every test it rests on exists, and a renamed one is noticed; new frames are marked NOT YET REVIEWED until a review is named, and the committed frames keep the committed text byte for byte. New frames get the committed provenance, NOT INDEPENDENT EVIDENCE and the COMPILER line among it, all but the review line, and naming a review changes that line and nothing else |
| `tank-arena-rows.test.ts` | 3 | tank-arena's vertical bounds held to what the tank kernel draws: both clamps read from the compiled source, a whole tank mid-field, whole at yMin and yMax and a row short one step past either |
| `scene-shapes.test.ts` | 7 | Scenes one edit away from the example, compiled and run: actors in the first band, and one of them drawn where its rule moved it; fewer scores than objects, a named movement bound, actors drawn from different sprites |
| `later-band-scores.test.ts` | 7 | A score band after the first: it builds, positions its scores at their declared x and draws its own digits; three and four scores hold 262 lines, static and with rules; the glyph-pointer line it costs is charged under `E705`, in a scene that binds only P0 so the flip stays constructible |

### Assembler — `packages/assembler/test/`

| File | Tests | Covers |
|---|---|---|
| `dasm-parity.test.ts` | 73 | Byte-identical output to DASM on all nine hand-written ROMs, lane crossing's `lane-position.asm` and references `lanes.asm` and `lanes-no-hud.asm` among them; and on every ROM the compiler builds from a committed `.p1` (`tools/compiled-asm.ts`'s `COMPILED_SCENES`, 29 today, the three games with lives, the two with sound, the two lanes fixtures and `examples/frog-crossing` built in full among them), with the assembly DASM read checked to be today's; every committed `.p1` either compiled or refused with its listed code, and every example in the ROM manifest full and `--static` |
| `source.test.ts` | 3 | `assembleSource` reaches the same bytes as assembling the same text from a file |
| `assemble.test.ts` | 45 | Checks that depend on an address wait until a pass moves nothing, and are then raised at the line that failed, the first such line if there are several. A branch: in range only once forward zero-page operands shrink, forward and backward; out of range once settled, with the settled distance; and at +127/+128 and -128/-129, with and without operands shrinking. `STX zp,Y` and `STY zp,X` naming a symbol defined below, refused once settled outside 0 to $FF, $FF accepted where an early pass saw $100. One-byte operands held to DASM v2.20.17's limits, read from its source: an immediate or `.byte` from -255 to 255 (`and #~$80` is $7F), an indirect pointer up to 255 with no lower limit; `lda #label` refused and `<`/`>` kept. A name defined again accepted with the same value and refused with another, at the second definition, citing the first, in another file too; and accepted when the two differ only on a pass that had not settled. An operand not known yet sized right on the first pass, an unknown `ds` count given no room as DASM does, a chain needing 10 passes settled, and a source that never settles refused rather than returned. One local label under two global labels is accepted, which DASM, scoping only at `SUBROUTINE`, would not. A program that runs into its next `org`, or off the end of memory: refused at the `org` of what is too long by the exact number of bytes, from 1 to 70,000, and accepted when it ends where the next begins; labels in a `seg.u` may still share addresses |

### Kernel catalog and emitter — `packages/runtime/test/`

| File | Tests | Covers |
|---|---|---|
| `catalog.test.ts` | 10 | The catalog's own invariants, fed deliberately malformed entries |
| `entries.test.ts` | 14 | The five entries against the measurements that produced them; hardware NUSIZ copies claimed by the lane kernel alone |
| `costs.test.ts` | 8 | `positionLines` (3n - 1), `repositionLines` (3n), and template entry costs |
| `select.test.ts` | 17 | Selection, its tie-break, and the ways a request goes unsatisfied; the ball matched exactly, so tank-arena's field stays on the tank kernel, and a ball over a playfield refused; the three lane kinds select the lane kernel, and nothing else does |
| `timing-agreement.test.ts` | 3 | Declared write timing against the emulator's hardware table |
| `registers.test.ts` | 7 | The emitter's equates against that same table |
| `sound.test.ts` (runtime) | 7 | The six sound registers against the emulator's names, in equates of their own, and charged as zero page; the player's writes and its 41 cycles; the tables' silence and end marks, and 256 frames refused |
| `cycles.test.ts` | 20 | The cycle model against the CPU, worst-case costing, and `fragmentCosts`' split on WSYNC |
| `frame.test.ts` | 9 | The NTSC frame driver, counted in WSYNCs |
| `emit.test.ts` | 23 | Scanlines emitted against scanlines charged, including the line between positioning calls, and registers written against registers declared, the ball field's included; its GRP0, GRP1, ENABL order; the padded sprite table's layout |
| `lanes.test.ts` | 10 | The lane kernel's line counts, `laneBelow` and the art page's size; `PosLaneX` and `LaneLines` against `lanes.asm`'s text, swept over 0-255 bytes of preceding code for page crossings; the art page's layout, the vertical-blank clean-up and `NUSIZ1` per copy count |
| `positioning-routine.test.ts` | 1 | The emitted `PosObjectX` keeps its divide loop on one page behind every amount of preceding code from 0 to 255 bytes |
| `bounds.test.ts` | 9 | Movement bounds derived from geometry; `xMin` floored at 0 with no wall, the ball's x + 2, and `xMax` capped at 149 |
| `collisions.test.ts` | 8 | Which latch bit a pair of objects reads |
| `font.test.ts` | 6 | The digit font against the glyph bytes the golden records |

### Compiler — `packages/parser/test/`, `packages/compiler/test/`

| File | Tests | Covers |
|---|---|---|
| `span.test.ts` | 3 | Diagnostic rendering and multi-error collection |
| `lexer.test.ts` | 13 | Indentation, INDENT/DEDENT, comments, numbers, and the two split bugs below |
| `parser.test.ts` | 54 | Every declaration and rule form, plus error recovery, including rally's block actor, velocity, axis adverbs, `moves by velocity`, `when ... touches`, unary minus and dotted targets; no adverb found on Object.prototype, and `E110` for a repeated actor attribute; lane crossing's `lanes` block, its lanes and crosser, `moves within`, `hops`, `returns to` and `reaches`, with `E137`, `E138`, and `E117` for a crosser at `(x, y)` or `in` a word that opens a lane's attributes (`color`, `height`, `with`); `E116` for an actor, a block actor, a score or the crosser with no colour, naming its form, the block form for a block |
| `format.test.ts` | 18 | Idempotency and byte-for-byte round-trip of the three examples and of `tests/fixtures/p1/rally-surface.p1`, the joystick-pong design's whole example; and of `tests/fixtures/p1/frog-crossing-surface.p1`, the lane-crossing design's whole example, with comments above a lane and the crosser kept, and a band below the lanes or a second lanes block kept where it was written; a statement or band item kind it has no case for throws rather than being written as nothing |
| `lives.test.ts` (parser) | 60 | Lives, `run out` and `game over`: each form read; every malformed one `E139` (a repeated attribute `E110`), alone, on its own line and with the form to write; lives written outside a band, and a game over outside a rule; counters named like a verb (`moves`, `run`); the three `tests/fixtures/p1/lives/` games byte for byte through `p1 fmt`, comments above every new form kept, and the forms the checker refuses written back as they were |
| `sound.test.ts` (parser) | 91 | `sound`, `play` and `when NAME hops:`: every kind, a slide, a fade and a channel read as written; every malformed form `E140` and an unknown kind `E141`, alone, on its own line and with the form to write, a bad line in a sound not blamed on the good ones after it, and one too far in told that it is; a sound or a play written in the wrong place; sounds named like a verb; every line that starts with `play` and is about something of that name still read as before sound (LANG-6); SPEC 4.5's own sounds parsed; the two fixtures byte for byte through `p1 fmt`, comments kept, and the forms the checker refuses written back unchanged |
| `tank-arena.test.ts` | 6 | The example parses and matches the reference ROM's constants |
| `spec-examples.test.ts` | 2 | Every actor, score and lives declaration in the SPEC's `.p1` examples carries a `color`, which the parser requires; the examples are otherwise sketches, and each nameless `score at` in one parses to `E108` and is named in the sketch note above it |
| `check.test.ts` | 99 | Name resolution, range checks, and that no hardware detail leaks into the game IR; rally's forms reaching the IR, and every phase A code (`E220`, `E221`, `E222`, `E707`) with the reused ones it raises; a `+=` amount range-checked, and the compiler's debounce flags out of a rule's reach; `E223` for a hit between two bands and `E224` for `mode asymmetric`; the lanes block in the IR, with the shared state's names, types and starting values, and every lane-crossing phase A code (`E231` to `E242`) with the reused `E201`, `E202`, `E203` and `E208`, each from one edit of the fixture, which checks clean: `frog hits traffic` gets neither `E204` nor `E223` |
| `lives-check.test.ts` | 124 | Lives in the IR: icons or a digit, `<name>_lives` where a score's byte would be, a life taken in each kind of `when` rule, the game over's colour and joystick, and every example without them unchanged. Every refusal, `E243` to `E253` and the older codes on the new forms, as one edit of a fixture that checks clean, with its exact list of codes, its line and its hint, on both sides of each limit; `E514` against the icons' whole width, left and right, and every x its hint offers followed to a clean check; `E511` beside a playfield, `E513` and `E506` for a y the band cannot draw; `E252` by the colour shown, so two names for one value and two values that differ only in bit 0 are refused, at the colour itself; `build` accepting the three fixtures, full and `--static`, and, for an IR built by hand, `E708` for lives with no end or an end with no lives, and an internal error for lives or icons where they cannot be drawn, `--static` too |
| `sound-check.test.ts` | 115 | Sound in the IR: each line as written and nothing worked out from it, the channel, and the play in each kind of rule, in its place (LANG-1). Every refusal, `E254` to `E264` and `E249` with a play, as one edit of `sounds.p1` or `sounds-field.p1`, with its exact list of codes, its line and both sides of each limit; the ways out its hint offers followed, and a way that would not work not offered (LANG-2). `E256`'s offers of the other channel taken all at once, and each alone, in 400 games made from a fixed seed. Both games built full and `--static`, and only the full build writing a sound register after the reset, and heard; `E708` for each form alone in an IR made by hand, and not for the games with their sounds taken out. Thirteen of sound's words as the name of an actor, a sprite, a score, lives, a lane, a band and a colour, each to the same ROM (LANG-6). Only `hops` is not tried as a score: `score hops += 1` was refused before sound too |
| `sound.test.ts` (compiler) | 48 | A line worked out frame by frame, by hand and by every slide and fade's rounding; the tables and where each sound starts; 240 frames built; what the player, `play`, a `hops` rule, the hop's flag and a `run out` with sound cost, read from the emitted code, and both regions' lines; `E705` counting a line for each channel; the bytes in the RAM map, and a game without sound saying nothing of it; `E708` for an IR whose plays and sounds do not match; its hint; `E519` offering a shorter sound only while there is one, and never to `--static`; `E705` naming sounds, and the `hops` line, only in a game that has them, and the game building once that rule is out |
| `sound-line.test.ts` | 2 | FRAME-2: the player's first line charged with what ran on it before, after the end of the picture and after the live arm's `jmp`. Today's player fits beside either, so the build is given a longer one in its place: the last length that shares the line, and one cycle more, which gets a line of its own |
| `blank-opening.test.ts` (compiler) | 9 | Vertical blank's first rule costed with the end of vertical sync: a line given at 77 cycles and not at 76, counted under `E705`, whose hint names it and the HUD's line only when they are in the count; a lanes game's clean-up always fitting |
| `gameover.test.ts` | 29 | The two arms of a game that can end, by cost: each arm with the region's opening and the test, a line given inside the arm that needs it, both padded to one length, and the dearer one alone in the budget; the restart's stores, one for every declared value and none over a line; the three fixtures' lines as predicted; the `gameOver` byte last in RAM, only in a game that can end, and never read by `--static` |
| `latches.test.ts` | 13 | `E514`: which gaps let two digits share a pixel, held to drawing every pair at 0 to 70 pixels; both corpus games accepted; a pair bound in another band refused, read from the binding, the ball's included; a `hits` rule whose holder has no binding throws, rather than passing unchecked; the hint names the objects as the SPEC does (player object P0, the ball), not as `p0`, which the examples call a score; a lanes block's crosser on P0 and `traffic` on P1, accepted beside the design's HUD and one score, `E514` with the digits 4 pixels apart |
| `ram.test.ts` | 12 | Allocation, the stack reservation, and determinism |
| `layout.test.ts` | 28 | Binding objects to bands and decomposing a scene into row groups; a block bound to the ball, `E508` for a second block in one band, `E509` for a block that disagrees with the playfield or another block, `E601` for a ball over a playfield, and `E511` for a band holding scores and actors, walled or not; a lanes block's bindings and refusals: a scene with no band laid out with one entry line and the crosser in vertical blank (phase C2; it was `E518`), `E502` for a HUD with no height, `E510` for a crosser at 150, with a HUD and without, `E516` for art as tall as its lane, `E517` for art past one page (354 bytes for one lane), both together, and two lanes accepted |
| `ledger.test.ts` | 13 | The line ledger: the derived field height, frame-line placement, the E503 gate measured against a balance point it asserts, and `formatLedger`; the reference lanes frame table row for row, shared lane heights with the spare lines on the last unsized lane, and `E515` when the share is shorter than the art |
| `rules.test.ts` | 59 | Lowering moves, score additions and collision rules to assembly, and no control found on Object.prototype; rally's phase D forms: only the chosen axis's directions, the velocity sign branch with one WSYNC an axis (41 cycles), assignment (5) and negation (12), and the edge compare holding the clamp's own constants (32 cycles for one edge, 9 a further edge); lane crossing's phase D forms: a traffic lane (21 cycles right, 19 left), the hop's three fragments (49, 60 and 50 with `hopArrived`) adjacent with nothing else writing Y, `E702` for a hop on a control that is not a joystick, `returns` (10), `reaches` (40 with one score), a hits rule that returns leaving its flag clear, and no fragment branching out of itself |
| `build.test.ts` | 76 | `build` refusing, with `E708`, the rule forms it still does not lower, and lowering the four phase D did, each of which it refused; the per-action switch throwing on a kind it has no case for, in `every frame` and in `hits`; `E203` for an assigned position outside the movement bounds (x = 150 on the rally surface); an `int8` initial value stored as its two's complement byte; the ball kernel's page check at the `$F0FF`/`$F100` boundary; `E513` one step past each bound the emitted clamp rests on, for a sprite and the ball, and for an actor taller than its band; a borderless first band's colours written in vertical blank and charged; a wall cleared before the next band's repositioning and nowhere else; six three-band scenes with a ball, each of which the assembler once refused for a branch it measured before addresses settled; `E708` for a hop, a traffic move and a return in every frame and in a `hits` rule, and for a `reaches` rule, in a scene with no lanes; in a lanes scene, the forms lowered (13 vertical-blank lines for traffic alone, 17 and one overscan line for the reference), `hopArrived` allocated only with a `reaches` rule, and `E708`, worded as refused for good, for a hop or traffic in a `hits` rule, traffic in a `reaches` rule, a return in `every frame`, a second `hops` and a second `traffic moves`; an internal error naming `E233` for a no-HUD IR with a boundary before lane 0; overscan's first line: the cycles each of twelve picture endings leaves on it, held to hand-worked numbers (`support/overscan-endings.ts`), the first `hits` rule sharing it at 76 cycles and starting on the next line at 77, `E706` still refusing a rule over 76 by itself, and the extra line counted, so 29 rules that need it are `E705` |
| `budget.test.ts` | 10 | The vertical-blank cycle budget, and the 48-cycle premise that the deletion of E704 rests on; the lanes rules' lines and cycles over the static build (17 and 340 for the reference, 18 and 359 for the design's example), and `E705` at 31 traffic lanes with 30 building in 36 lines |

### Playtester — `packages/playtest/test/`

Plays a compiled ROM and, every frame, holds its RAM, picture, colours and frame length to an
independent interpretation of the same `.p1`. What it checks, what it shares with the compiler and
what it does not check are in [`packages/playtest/README.md`](../packages/playtest/README.md).
Whether two objects OVERLAP comes from the emulator, so it checks the response to a collision and
not the collision. A disagreement is a finding: settle it from the spec, and never tune the
interpreter to a ROM.

| File | Tests | Covers |
|---|---|---|
| `playtest-tank-soak.test.ts` | 1 | 2,000 frames of tank-arena from one seed, with every bound reached by both tanks, contact begun, held and ended, and a score wrapped |
| `playtest-rally-soak.test.ts` | 1 | The same for the rally surface: every bound, every edge event and both paddle hits fired and ended, both scores wrapped |
| `playtest-lanes-soak.test.ts` | 14 | A lanes ROM beside the interpreter: hand-written runs on the surface and reference fixtures (400 frames of traffic, power-on held up then nine hops, a reach, a hop onto a car, the re-squash counted twice, a car straddling x 159 and 0, the reference's lane with no traffic and no boundary, and two `reaches` rules for one lane both firing); then 2,000 frames of each from seed 1, every traffic lane wrapped, a hop and a blocked hop each way, a reach, a hit, a return and both scores wrapped; `crosserHit` blind to the HUD's lines; a failure naming the power-on sticks |
| `playtest-lanes-known-positives.test.ts` | 43 | Seventeen edits of the surface's emitted assembly (wraps, the held flag, a press not used, suppression, both hop bounds and the bottom lane, `reaches` on the wrong lane, `returns` keeping the contact or releasing the stick, a car a row high, a copy missing, the entry line not black, the crosser in the wrong lane), and nine interpreter and picture mutants against the clean ROM through `PlayOptions`, each caught on the run its case names with the variable and both values derived; the clean pair agreeing on all sixteen runs |
| `playtest-lanes-variants.test.ts` | 64 | The variant generator: each of its 21 edits changes the text and refuses one without what it edits, a score and a `reaches` rule each missed on its own; the same variants from the same seed; no pair over seeds 1 to 50 that is the base game again; a named variant the reference or no-hud has nothing for left out and named, by `npm run variants` too; `E234`, `E237`, `E515` for a 16-row car and for 18 lanes, `E510`; a plain `Error` and a disagreeing ROM judged failures; 6 traffic lanes more builds and 7 is `E515`; twelve named variants agreeing over their staged runs with a rule fired; a contact held and ended with the hit's return removed; `npm run variants`' exit codes |
| `playtest-known-positives.test.ts` | 46 | ROMs it must reject, made by editing the emitted assembly: the eight bugs it was built to catch, then one or more for each other thing it compares. The score wrap, a rule firing again on a held edge, and a reflected sprite are caught on edited copies of the corpus games, since neither can show them, and each copy is checked clean first. A hit ignored at the top or bottom edge, and a rule fired by a pair of another band, whose ROM is written by hand so that no compiler has to build it. Border and band sizes the `.p1` did not give; and a failure reporting its seed, plan, frame, start, input and both values |
| `playtest-known-disagreements.test.ts` | 19 | Unedited games the COMPILER once got wrong in silence. Six now build and agree with the interpreter: a band below a walled field, or a ball band that inherited its wall, and a borderless field first. Eight are refused, by code: `E223`, `E224`, `E513`, `E514`. Five near them, the 2026-09-07 scenes included, are not refused and agree |
| `playtest-cli.test.ts` | 10 | `npm run playtest`'s exit code and output: frame counts that would compare nothing refused, a failure never followed by "frames agree", the eight games played when none is named, and how many games ended and started again in 3,000 frames a seed |
| `playtest-interpreter.test.ts` | 9 | The interpreter against the written semantics, with no ROM: clamps, axes, edge events on the frame the edge is reached, once per contact, never across two bands, and the wrap |
| `playtest-lanes-interpreter.test.ts` | 50 | The lanes forms against the design and SPEC 4.4, with no ROM: traffic wrapping both ways at 160; the hop's gate, a press used whether or not it moves, power-on held; every bound; up over down, left over right, and up or down suppressing the sideways hop; the joystick the rule names; `reaches` on the arrival only, two rules for one lane both firing; a returning hit leaving its flag clear, so a re-squash counts; `returns` leaving the stick held; the refusals SPEC 4.4 keeps; the events' names |
| `playtest-lives-interpreter.test.ts` | 47 | Lives, the end and the restart against SPEC 4.3, each test quoting its sentence, with no ROM: when a life taken by each kind of rule shows; two in a frame; 0 never passed; the rest of the last frame's rules run; nothing changing and no contact kept while it is over; nine patterns of the button and the frame each restarts on; the other joystick's button; every variable back to its declared value; a hit in the restart frame, which can end the new game; a stick or a button held through it. IRs the checker would refuse are refused, each for its own reason |
| `playtest-sound-interpreter.test.ts` | 47 | What each channel holds at the end of every frame, against the sound design and SPEC 4.3 and 4.5, with no ROM and every value worked out by hand: every sound of both fixtures frame by frame, a slide through a half both ways and by one over 60 frames, a fade from 2; a sound cut off by itself on its last frame and on the ones either side, by another, and by a later rule of the same frame in SPEC's order; `hops` for each way that moves and no press that does not; sounds finishing while the game is over, a restart silencing both channels and the hit in it heard, with fire held through the end; channel 1 alone; a planner's going back |
| `playtest-sound-refused.test.ts` | 22 | The forms of sound SPEC gives no meaning, each alone in an IR made by hand, refused with its whole message: a play in `every frame`, of no sound, or second on a channel in one rule; a name given twice, no lines, a slide of one frame, a number or a channel either side of its range, and a pitch out of it where the slide ends inside; a `hops` rule about nothing that hops. Both fixtures played |
| `playtest-sound-rom.test.ts` | 34 | The six registers beside the interpreter: each kind, pitch and volume taken for its own number and no other, silence by volume alone, only the bits the chip reads, and the report's words; a game with no sound held to silence on each channel. Then `sounds.p1` with its sounds played by assembly written by hand (`support/playtest-sound.ts`), a second player beside the compiler's: every planned run agrees, twelve faults in that assembly and four in the interpreter are each caught, and a ROM with no sound at all; and an agreement in which no sound was played refused |
| `playtest-sound-input.test.ts` | 10 | The plan for both games with sound hearing every sound to its end and the silence after, from three seeds; a sound cut off where nobody moves heard by walking back out of the road; and no such run for one that is always cut off |
| `playtest-sound-variants.test.ts` | 57 | The variants of a game with sound, with no ROM: one line changed by each edit, a sound taken out with every play of it, each drawn edit always a change and never refused but for `E256`; what `hop` holds in nine named variants, worked out by hand; every named variant's plan hearing all its sounds; a code for each refused one |
| `playtest-sound-soak.test.ts` | 2 | 2,000 frames of each game with sound from one seed, on the compiler's ROMs, with every sound heard to its end |
| `playtest-sound-variants-rom.test.ts` | 15 | The thirteen named variants of a game with sound, each agreeing on the compiler's ROM of it, two slides through half a pitch among them; and those two failing, on the frame and about the pitch, where the table has a half rounded down |
| `playtest-sound-cases.test.ts` | 6 | Faults in sound that neither fixture can show, each caught on a ROM of a game that can, for a run or two, with the sound, frame and wrong values worked out from the design: a start cut to seven bits, a fade worked out in one byte and a later line sliding from the first line's pitch, in a game with all 240 frames; the last frame of a sound longer than anyone can stand in the road; two `hits` rules run last first; and an interpreter deaf to a hit in the restart frame |
| `playtest-sound-unheard.test.ts` | 4 | What an agreement leaves out: each sound never started, or never heard to its end, named by `npm run playtest` beside the frames that agreed, and nothing said where every sound was heard whole |
| `playtest-sound-known-positives.test.ts` | 11 | Edits of the compiler's ROMs with sound, each caught on a run that agrees without it, with the sound and frame expected worked out from the design: a play dropped from each kind of rule, a play on the other channel, a sound a frame too long, a restart that keeps one or both channels, and the hop's flag never cleared |
| `playtest-lives-picture.test.ts` | 13 | What the picture of a game with lives should be, with no ROM: the icons' pixels at 1, 2, 3 and 0 lives, a short icon from a digit's first line, a digit where a score's would be, the game over's colour on the lives' band only and from the frame after the end to the one before the restart; and a digit 0 in that colour, which is right drawn or not |
| `playtest-lives-input.test.ts` | 66 | The plan for the three games with lives, stepped by the interpreter alone: lives staged from 1 to the number declared; the nine ends, each frame played, over or restarting as worked out by hand; two whole games from reset with the button held through both ends; both buttons in open play; the re-squash left out where one hit ends the game; and an agreement in which no game ended or restarted refused |
| `playtest-lives-variants.test.ts` | 47 | The variants of a game with lives, with no ROM: one line changed by each edit, a plan of two whole games for each named variant, a code for each refused one, and seeded pairs |
| `playtest-lives-frog-soak.test.ts` | 1 | 2,000 frames of `frog-lives` from one seed, every frame: lives taken, the staged ends and restarts and more in open play, every hop, bound and car's wrap, and a score wrapped |
| `playtest-lives-rally-soak.test.ts` | 1 | The same for 3,000 frames of `rally-lives`, whose staged runs alone are about 2,000: every edge event and both paddle hits, a try lost on the edge rule's own frame |
| `playtest-lives-rom.test.ts` | 18 | The runs that end a game, on the ROMs of `frog-lives-digit` (two whole games as well), the nine named lives variants and three of rally; and the rules no fixture shows: a contact lasting while the game is over, one in the restart frame, a restart frame that ends the new game, the last life taken by `reaches`, and two by one rule with one left |
| `playtest-lives-known-positives.test.ts` | 31 | Twenty-four edits of the emitted assembly, each caught on the frame, and about the variable or line, worked out from SPEC 4.3, and seven of the interpreter or the picture, each caught about the same: a life not taken, two taken or taken below 0; a restart that keeps the score, a car, or the stick let go; a button held, the other joystick's read instead, or a restart only while it is up, on all three fixtures; a second copy of an unseen 0 over the final score; cars moving and contacts kept while it is over; the colour missing, early or below the HUD; an icon left; 261 lines above or below the picture; no `hits` rule in the restart frame |
| `playtest-fire.test.ts` | 5 | The fire buttons from a run to the ROM and into a failure's report, each joystick its own, on a tank-arena edited to count them; and a button not counted as the stick being pressed |
| `playtest-lanes-geometry.test.ts` | 34 | Where a lanes block draws, from the ledger and the `.p1`: lane lines; entry, boundary, authored and shared heights with the spare lines on the last unsized lane, and the lanes in order from the top, each held to hand-edited ledgers; art centred with the odd spare row below; copies 16, 32 and 64 apart wrapping at 160; every line's background, on $02 too; a car's columns; touching by pixels, not boxes |
| `playtest-geometry.test.ts` | 9 | Its movement bounds against published numbers, and the lines an actor can be drawn on measured on both games: whole at each rest, a row short one step past; and a recorder that saw nothing refusing to compare |
| `playtest-lanes-input.test.ts` | 42 | Tank-arena's and rally's plans and events pinned by digest from before lanes; `hop` and `taps`; the lanes plan: 133 staged runs of 846 frames, each stage by name and count, every start in bounds, the wraps, the gate with opposite bits and every car clear, the re-squash firing twice in the interpreter alone; and plans for edited lanes games (`joystick2`, no scores, a middle start, no hit rule) |
| `playtest-input.test.ts` | 33 | The joystick bits; a plan the same for the same seed, with holds that cross the field, no opposite directions, and a start on every bound; its dependence on the number of frames asked for; which pairs it brings together, another band's included; and, read from the ROM, a hit and an edge event on the same frame for each paddle, edge and side |
| `playtest-independence.test.ts` | 25 | Its source importing only an allowlist of names, so nothing that decides a bound or a rule for the compiler (the lanes IR's types and `P1Error` among them, and none of the compiler's lanes helpers); thirteen imports it must refuse, an `import(where)` and a `require(where)` whose argument no scan can read, and a `require.resolve` and an `import.meta.resolve`, among them; a child process run only on the playtester's own module, and no string naming the compiler's or the runtime's files, with the test audit's two probes and eight more cases refused and the one real fork allowed |
| `playtest-simulate.test.ts` | 30 | The simulated players: a short game on the real ROM, the same every time and in other processes, in the order asked whichever finishes first; the two seats played alike on a game turned round; seats and random numbers swapped; the ball carried forward, the same for both sides; the aiming error drawn again on a serve; the games they refuse; and the command's exit codes, with "not enough data" never called even, nor anything judged from points in one pair of games, or from one pair holding nearly all of them |
| `playtest-simulate-rejects.test.ts` | 4 | Games they must turn down, on the real ROM: one paddle a line tall, on each side in turn, and paddles that ignore the sticks, beside the same game with paddles that do not |
| `playtest-simulate-lanes.test.ts` | 77 | The simulated player of a one-player road, on roads written for it. Every crossing and squash counted as the interpreter's rules fire, the digit going from 9 to 0 and the squash that ends the game included, and in the lane it was in; a lane judged by every frame until it could hop again and no more; the first of up, stay, down, left and right that looks clear; one error for each of the three lanes, its own among them, until the next hop; a press late by 0 to its delay whatever comes meanwhile, and forgotten if it is squashed first; its pause, and the stick let go; a moment of its own for each game; delay alone and error alone each worse. The ROM's games the interpreter's, and the same in other processes; a ROM that scores standing still caught. Four known verdicts: one skill under two names, a lane nobody can cross, no cars, cars seen against cars ignored. The interval of a difference held to streaky three-life games whose true one is known, beside separate tosses that fail it, and its ends to a pair worked out by hand; the verdicts; the games refused; the command's exit codes, lane table and options, a game that cannot be read, and rally's messages as they were |
| `playtest-statistics.test.ts` | 18 | The 95% interval against streaky points whose true share is known, beside the naive interval that fails it; never narrower than the binomial one; nothing said from too few games with points, too few points, or points carried by one game; the size it says it can detect; and the verdicts |
| `playtest-look-screen.test.ts` | 178 | The picture `npm run look` makes, on a test card: 16 bands held to runs of pixels read off Stella's still, with copies, reflection, missiles, the ball, both priorities and score mode, each on seven lines of their own background; 16 more of players two and four times as wide, held to another still, which only a test can ask for; every line there and black where blanked; the sticks, buttons and switches reaching the ROM; the 128 colours held to a digest made from Stella's still; and, on a ROM with one fault put in at a time, each thing the emulator is known not to model refused for each object and register it can happen to, beside the nearest thing that is drawn |
| `playtest-look-cli.test.ts` | 46 | `npm run look` itself, its PNG read back by a decoder of its own: each tank on its lines and pixels by hand, the first and last lines, both joysticks moving their tank, a sheet with every frame in its place and under its number, and no variable named in the text; a frame that is not 262 lines said to roll, and one that draws outside the 192 shown whole; anything but a `.p1`, and UTF-16, refused, and a player two or four times as wide by what it draws with; an older picture of its own gone after each refusal, and somebody's own picture kept to the byte whatever is wrong with the call, one with our mark in another place among them; and a name for each game, moves file and range |
| `playtest-look-moves.test.ts` | 21 | The moves file: what is held on each frame, both joysticks and the switches, comments and Windows' line ends, and each line it cannot read refused by number |

`npm run playtest -- --frames 200000` runs longer ones locally. `npm run simulate -- <game.p1>` is
the long statistical run of the simulated players, which CI does not do. `npm run variants -- --count 40` plays
seeded pairs of edits of a lanes game, of which CI plays only the named twelve and five refusals.

### CLI — `packages/cli/test/`

| File | Tests | Covers |
|---|---|---|
| `cli.test.ts` | 34 | `p1 check` and `p1 fmt` exit codes and output, including E503 on a frame that does not balance, and the rally fixture's report with its puck drawn by the ball; `check` refusing what `build` refuses, at the source line, for `E223`, `E224`, `E513` and `E514`; `p1 check` accepting the lane-crossing fixture with every lane's height and its objects, and the no-HUD scene with its crosser placed in vertical blank, and `E515` for 20 lanes, `p1 build --static` writing its ROM and `p1 build` writing the full build's bytes the ROM manifest records, for the fixture and for `examples/frog-crossing` by the README's two commands, that README's two quoted refusals (`E243`, `E515`) held to what `p1 check` prints, and `p1 check`'s RAM map listing `hopArrived`; `p1 fmt` refusing a band actor, a score or a crosser with no colour, and leaving the file as it was; each command refusing another's flag (`check -o x`, `build --check`, `fmt --static`) with exit 2 and an empty working directory left empty, and a bare `--` refused; `check`, `build` and `build --static` refusing a game too big for the cartridge (`E519`) at the sprite nothing draws, with no ROM written |
| `lives.test.ts` (CLI) | 3 | `p1 check` accepting a game with lives and naming them as the author did; `p1 build` writing its 4096-byte ROM, `--static` too; `p1 fmt` tidying it once |
| `sound.test.ts` (CLI) | 7 | `p1 check` accepting both games with sound, and saying how many of the 240 frames they use; `p1 build` writing their 4096-byte ROMs, which write exactly the registers of the channels used, and `--static` ones that write none; `p1 fmt` tidying them once |
| `build.test.ts` | 16 | `p1 build --static`, and its ledger agreeing with `p1 check`'s; the ROM written where `-o=<file>` or `--output=<file>` says, and `-o` with no file, `-o` before another flag, `--output=`, `--static=yes` and a misspelt flag refused with no ROM written, at `-o`'s file or in the empty working directory the command ran in |
| `rom-manifest.test.ts` | 18 | `npm run rom-manifest` (`tools/rom-manifest.ts`): the committed `roms.sha256` naming every ROM it builds; the format read back as written, and a malformed line or a name given twice refused; the real rally `--static` build rejected against its line with one digit changed and accepted against the line itself; and, through a stand-in CLI, a ROM that differs between two builds, and a report that does, rejected and never written, beside one that builds alike accepted; `--write --manifest=<path>` writing there and leaving the committed manifest byte for byte, and `--manifest=`, `--manifest` before another flag, `--write=yes` and a misspelt flag refused before any build runs, held on disk; and a flag given twice, in either form, refused with neither path written |

`run()` returns an exit code and never calls `process.exit`, so the CLI is tested without
spawning a process.

## The disciplines

These are not style preferences. Each one is here because its absence cost something.

### 1. Prove a detector can fail before trusting that it passed

**"Zero problems found" also passes with a detector that never fires.**

Before trusting `findLateWrites` on a clean kernel, `tests/fixtures/timing/late-write.asm`
was written to commit the defect on purpose. Before trusting the golden comparator,
`golden-base.asm` and `golden-late.asm` were written as a pair whose only difference is a
write that misses its deadline.

Every checker, detector, or comparator needs a **known-positive** — an input it must
reject — committed alongside the case it must accept.

### 2. Watch the test fail, by deleting the code it covers

Stronger than a known-positive, and cheap. When the golden comparator's deadline check
landed, the check was temporarily sabotaged (`if (true) continue;`) and the suite re-run to
confirm exactly two tests went red. An assertion nobody has watched fail is not evidence.

### 3. Beware the test that cannot fail

**This has now happened twice, in two consecutive plans.** It is the most likely way a test
in this repository is wrong.

- The golden comparator's deadline half was not isolated by the mutation intended to prove
  it — the record half fired first, so deleting the deadline check would still have left
  the test green. Fixed by comparing a ROM against *its own* trace, where the record half
  matches by construction.
- The sprite cross-check extracted `TankSprite`'s bytes by splitting the assembly on the
  string `TankSprite`, which finds the `lda TankSprite,y` *reference* rather than the label
  definition. It compared `[]` against `[]` and passed.

**The rule that falls out:** when a test asserts equality against data it extracted from
somewhere, assert the extraction found something first.

```ts
const reference = referenceSpriteRows();
expect(reference).toHaveLength(8);   // <- without this the next line is theatre
expect(sprite.rows).toEqual(reference);
```

The same applies to "nothing changed" assertions: `tank-arena-behaviour.test.ts` pairs its
clamp test with a *moves at all* test, because "the position stopped changing" also passes
when it never changed.

**A test that expects an error names the exact error.** A loose match is satisfied by whichever
refusal comes first, so a new refusal elsewhere can take over an old test, and the guard it was
written for can then be deleted unnoticed. An audit found this on 2027-01-01 in a playtester test
whose own lines had not changed: it matched `found no`, which a new check for a missing score also
says. Match the whole message or the code, and give each guard a scene that only it refuses.

**A test that looks for text looks for the whole of what it means, and names its subject.** The same
fault needs no error. On 2027-01-01 a test looked for `unchanged` in the output of `npm run golden`, to
show that rally's trace was checked. A second game's trace then printed the same word, and the test
passed with rally not checked at all. Match the line with the file's name in it, and when a second of
anything is added, look again at the tests that were written when there was one.

**A refusal says nothing about the values that are accepted.** `golden-strobes.test.ts` counted any
refusal as proof that a register's value matters. Once `VBLANK` bit 6 was refused, an emulator that
ignored the rest of `VBLANK` passed. It now judges only the values that are accepted.

### 4. Assert measured truth, not current behaviour

When the emulator and the reference kernel disagreed about the frame split, the test was
written to assert what the hardware actually does and left **red for a commit** while the
kernel was fixed. A test edited to match a bug encodes the bug.

Where a measurement contradicted a derivation, record **both** — in the test comment, the
commit message, and the session log. That contrast is the project's evidence base.

### 5. Never tune a constant to make a number appear

An emulator fitted to one ROM agrees with that ROM and is wrong everywhere else, which
destroys the reason to have built it. If a number is off, build a fixture that isolates the
mechanism and measure it.

### 6. One mechanism per fixture

Debugging 264-vs-262 scanlines against the full kernel could not separate a WSYNC error
from a timer error, because the kernel exercises both. Two fixtures — `wsync-only.asm` and
`timer-only.asm` — separated them in one run each.

### 7. Tests read through the public surface

`tank-arena-behaviour.test.ts` reads tank positions out of the TIA write trace rather than
out of RAM, because the trace is what the compiler's output is judged on. Reach into
internals only when the constant itself is the subject, and say so in a comment.

### 8. A changed test is audited, not only reviewed

Changing an existing test until it passes is also how a test stops testing anything. On
2026-12-19 an old test's scene had to change, because a new refusal correctly caught a tank
it had placed off the screen. That was legitimate, and it was known to be only because the
change was flagged and its author showed the test still failing on the bug it guards. On
2026-12-20 a gate was rewritten to catch skipped tests and, in the same change, stopped
catching a file that fails to load. So:

- **Never skip, focus or delete a test to get a green run.** `it.skip`, `describe.only` and
  the like are lint errors (`noSkippedTests`, `noFocusedTests`). A test that steps aside
  for a missing tool, such as DASM, calls `context.skip`, so the run counts it as skipped
  rather than passed, and says why. vitest 5's `context.skip(note)` takes the reason as a
  note, which `--reporter=verbose` prints beside the test. The default reporter alone prints
  neither the note nor the test's console output, so `npm test -- --reporter=verbose` is how
  to see why locally. `dasm-parity.test.ts` also gives the reason to `console.warn`, which
  does show beside the github-actions reporter, as CI runs it.
- **Every pull request lists its changes to existing tests** under a heading *Changes to
  existing tests*: each changed line in a test file that existed before the branch, or
  "none". Count assertions, expected values, scenes, timeouts and helpers as test changes.
- **When that list is not "none", an independent test audit runs beside the review.** It
  reads only those changes and asks, for each: does the test still fail on the bug its
  comments say it guards? The auditor reintroduces that bug, or the closest fault it can,
  and watches the changed test go red. It also flags any assertion made weaker, any check
  replaced rather than added to, and any expected value updated to match new output without
  an independent reason. A finding there blocks the merge like a review finding.

## What a Stella run proves

`sh scripts/stella.sh` builds `examples/tank-arena` from its `.p1` and opens the
ROM in Stella. Two things come out of that, and neither is a test result:

1. **A compatibility check against a second implementation.** Our emulator and
   Stella agreeing that a ROM produces 262 scanlines is worth more than either
   saying so alone. Where they disagree, one of them is wrong and the
   disagreement is the finding — this is how the reference kernel's two timer
   constants were both found to be off by one.
2. **A human look at the picture.** No assertion here notices that an arena is
   upside down, that a colour is unreadable, or that a sprite is one column left
   of where it was meant to be. A person does.

What it is **not** is the automated check. A green Stella run never substitutes
for a red test, and nothing may be tuned until the picture looks right: if
Stella and the tests disagree, one of them is measuring the wrong thing, and
finding out which is the work. Stella is a **dev-only** dependency and is never
required by CI.

## Goldens

Goldens live in `tests/goldens/` and are **committed deliberately** — the one exception to
the rule against committing generated artifacts. `.gitignore` carries explicit negation
rules for them, because the ignore patterns for build output would otherwise swallow them
silently. That is the worst failure mode a golden has, and it is the reason
`git add --dry-run` is used to *verify* a new golden is committable rather than assuming it.

- **ROM bytes** are stored as SHA-256 manifests. A ROM diff is unreadable, so storing the
  bytes costs repository size and buys nothing a hash does not. `tests/goldens/roms.sha256`
  holds what `p1 build` makes of every case in `tools/rom-manifest.ts`'s `CASES`: the three
  examples, each with rules and `--static`, the lane-crossing fixtures and the two with sound, in
  `sha256sum`'s format. `npm run rom-manifest` builds each of them twice,
  in separate processes, and fails if the two ROMs or the two reports differ or a ROM differs
  from its line; CI runs it. When a ROM is meant to change (an example edited, or the
  compiler emitting something else on purpose), **one command** writes it again:
  `npm run rom-manifest -- --write`, which refuses if the builds disagree with themselves.
  Say in the commit why the bytes moved. Two branches that both move a ROM conflict here,
  or pass apart and fail together: whichever merges second merges `main` in, runs the
  command, and commits the result.
- **Human-readable artifacts** — TIA write traces, listings, reports — are stored whole,
  because those diff usefully when a test fails.

**The three goldens are of two different kinds of evidence.**

| | `tank-arena.trace` | `rally.trace`, `frog-crossing.trace` |
|---|---|---|
| Records | the hand-written reference ROM | the compiler's own ROM |
| A match means | the compiler agrees with something written apart from it | the compiler still does what it did when this was recorded |
| A mismatch means | the compiler is wrong, or the reference changed | something changed, rightly or wrongly |

The compiler's two are worth comparing against only because of what held that output to account.
For rally: `rally-field-emitted.test.ts` against the hand-written `examples/rally/reference/field.asm`,
the behaviour and rule tests, the playtester's soak, and a review in Stella. For frog-crossing:
the behaviour, lives and power-on tests, and the playtester's soak, which compares the whole picture with
an interpreter of the source, on `frog-lives.p1`, which compiles to the same assembly. Its lane kernel's
code is held to the hand-written `lanes.asm` by `lanes-emitted.test.ts`, but on that reference's own
`frog-crossing-reference.p1`, built static, which has another road, other art and another HUD. No
hand-written ROM draws this game's picture. Its header says whether anybody has looked at it in Stella. Never cite either as independent
proof that something is right.

**What is written once at reset, before recording starts, is in no trace.** That is `COLUPF` and
`CTRLPF` in all three, and `COLUBK` in tank-arena's and rally's: `playtest-tank-soak.test.ts` holds
tank-arena's, and `rally-field-emitted.test.ts` holds rally's. No test is named for frog-crossing's `COLUPF` and `CTRLPF`,
because neither can show there: the game has no playfield and no ball. Frog-crossing writes `COLUBK` all the way
down every frame, so its trace does hold the lanes' colours and the game over's red bar.

**What was pressed is compared too**, since 2027-01-01. A press that does nothing leaves no write to
show it, so a trace with a button missing from a frame used to compare clean.

A strobe's recorded value is not compared, because the hardware ignores it and it is only what A,
X or Y was left holding ([SPEC §11.1](SPEC.md)).

**Never regenerate a golden to make a test pass.** Find why the two disagree first. `npm run
golden` writes tank-arena's, which no compiler change can alter. It only *checks* rally's and
frog-crossing's: for each that is not equivalent it prints the first difference, leaves the file alone,
and exits 1.

Recording one of those two again is legitimate when all of these hold:

1. The difference is explained, and it is the change you meant to make: the game or its input
   script changed on purpose, or the compiler now emits something different on purpose.
2. The kernel still matches its hand-written reference, and the tests the golden rests on
   (`restsOn`, in `support/rally-golden.ts` and `support/frog-golden.ts`) pass without having been
   loosened for it. If the kernel itself is meant to change, change `field.asm` or `lanes.asm` by hand first.
3. If the picture changed, somebody has looked at it in Stella.

Then run `npm run golden -- --record-rally`, or `-- --record-frog-crossing`. One is recorded a run, and the
other is still checked. If that one differs, or cannot be checked, the recording is made all the same, the
run exits 1, and its last line names the other file and says why. It runs the tests in point 2 and refuses unless
vitest exits 0, reports success, and every gating file passed as a file with every test in it run
and passed: one that fails, is missing, holds no tests, throws at import or in a hook, or has a
test skipped, filtered out or marked todo is refused. It cannot check points 1 and 3. So say in the commit why the recording
changed; and the new header says the picture is NOT YET REVIEWED, until somebody has looked and
runs the same command with `--stella-review "who, when, what"`. A difference nobody can explain is a
finding, not a reason to record.

Input scripts are committed alongside their goldens and must exercise the rules they claim
to cover. An idle script produces a green golden that proves almost nothing.

See [SPEC §11.1](SPEC.md) for the equivalence contract the golden comparator implements.

## Continuous integration

CI runs on **every branch push**, not only on pull requests, so a broken build surfaces
while the branch is still in progress. Three jobs:

| Job | Runs |
|---|---|
| `check` | `npm run lint` (`packages/` and `tools/`), `npm run typecheck` (the packages, then the tests and `tools/` through `tsconfig.test.json`), `npm test` |
| `rom-fingerprints` | `npm run rom-manifest`: every case in `CASES` (the three examples with rules and `--static`, the lane-crossing fixtures and the two with sound), each built twice in separate processes; fails if the two ROMs or the two printed reports differ, or a ROM differs from `tests/goldens/roms.sha256` |
| `dasm-parity` | Downloads DASM v2.20.17 and refuses it unless its SHA-256 is the pinned one, assembles every ROM with it, then reruns the suite so the parity tests compare against real DASM output instead of skipping |

The workflow's token is read-only (`permissions: contents: read`), and every action is pinned
to a full commit SHA with its release in a comment. `.github/dependabot.yml` proposes updates
to those actions and to the npm workspace weekly, minor and patch grouped; each is a pull
request like any other and goes through the same jobs.

### Test results in GitHub

**GitHub has no native test-results view** — there is no tab that understands vitest,
JUnit XML, or any other format on its own. The available surfaces, in the order this
project cares about them:

1. **Workflow annotations — in use.** CI runs vitest with
   `--reporter=default --reporter=github-actions`. The reporter emits
   `::error file=…,line=…,column=…` for each failure, which GitHub renders **inline on the
   pull request diff** and in the run summary. Built into vitest, no third-party action,
   no added dependency. This is the highest value per unit of risk and it is why it was
   chosen.
2. **JUnit XML plus a reporting action.** `vitest --reporter=junit` produces standard XML
   that actions such as `dorny/test-reporter` turn into a rich check run with pass/fail
   tables and history. Not adopted: it needs a third-party action in the CI trust boundary
   for a presentation improvement over annotations we already get. Revisit if the suite
   grows large enough that scanning annotations stops working.
3. **Job summaries** (`$GITHUB_STEP_SUMMARY`). Native and free, but vitest emits no
   markdown summary, so it would mean writing and maintaining a formatter. Not worth it
   while the suite is small.

If you add option 2 or 3, update this section — an out-of-date description of how results
surface is worse than none, because someone will trust it.

## Conventions

- Tests live beside their package at `packages/<name>/test/`, not in a central directory.
  `tests/` holds only fixtures and goldens shared across packages.
- One test file per source module, named after it.
- Test names state the behaviour, not the function: *"clamps tank 0 at the left wall
  instead of wrapping past it"*, not *"tank0Position works"*.
- Comment **why** a test exists when the reason is not obvious from its name — especially
  when it encodes a measurement that contradicted a prediction.
- Add a focused test for every compiler bug, and use deterministic emulator traces for
  rendering regressions rather than screenshots.
- Report any test you did not run, and why.
