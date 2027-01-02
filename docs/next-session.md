# Continuation prompt

Paste the block below into a new session. Everything after it is background for whoever
wants more detail than the prompt carries.

---

## The prompt

> I'm continuing work on Player1DSL, a language and compiler that turns readable `.p1`
> source into real Atari 2600 ROMs. **The foundation is done.** All three steps of
> `docs/roadmap.md` are merged: the hand-written reference kernel, the assembler and
> emulator, and the compiler that reproduces it.
>
> `p1 build examples/tank-arena` emits a 4096-byte ROM whose **entire 90-frame TIA-write
> trace matches the hand-written reference kernel's, with zero mismatches and nothing
> filtered out** — a game that reads two joysticks, clamps four bounds, latches a collision
> and debounces it, compiled from a `.p1` that names no scanline, register or cycle.
> `npm run check` green (the count is in `docs/testing.md`), DASM byte parity, and Stella
> confirms the picture.
>
> **Read the Known gaps below before believing that paragraph.** An independent review on
> 2026-09-07 compiled four scenes each one edit from the example and got a wrong picture
> from every one, with no diagnostic, and reproduced a frame whose length depended on
> whether the tanks touched. **All of those are now fixed or refused** — `E706`, `E219`,
> `E507`, and a name-based object lookup — but the lesson stands: every one of them
> compiled, assembled, ran, balanced the ledger and produced a 262-line frame. The next
> one will not announce itself either, and the example still cannot tell you about it.
>
> Everything from here is **widening the language**, not proving the architecture. The plan is
> the `rally` design: phases A to F are done and G is next. See its section below.
>
> Beyond `rally`, `docs/superpowers/specs/2026-12-19-five-genres-design.md` says what makes a genre
> count as working and which three come next. **On 2026-12-19 the user approved** the four checks;
> simulated players as the fifth check; genres 3 to 5 in the order lane crossing, fixed shooter,
> brick breaker; and building them the same way as before: a separate builder for each, an
> independent review of each pull request, and a merge only on green CI. The lane-crossing design
> was approved on 2026-12-20. The first half of the
> playtester it describes is merged (#25); the variant generator is not built. The fifth check,
> simulated players, is `npm run simulate -- <game.p1>`. `npm run playtest`
> plays a `.p1` beside an independent interpreter and stops at the first frame they disagree on. It
> refuses a few forms the corpus does not use. Read `packages/playtest/README.md` for what it cannot
> see. **Some kinds of game still build silently wrong: the five-genres design has the table.
> The two about `hits` rules and several bands would break a lane-crossing game directly.**
>
> **Lane crossing** (`docs/superpowers/specs/2026-12-19-lane-crossing-design.md`, phases A to G):
> A, the language surface, is merged (#37), and every lanes form is refused until its phase
> (`E515`, `E708`). B, the hand-written lane kernel `examples/frog-crossing/reference/lanes.asm`
> measured in 44 cases, is merged (#38). C, the compiler's layout, ledger, refusals and lane kernel
> held to that reference, is planned (`docs/superpowers/plans/2026-12-20-lane-crossing-phase-c.md`)
> and was opened as #53 at the end of 2026-12-20, for review and a Stella check. C2 (no HUD) is
> planned and must land before G. D (movement and hops), E, F (the playtester for lanes) and G
> (SPEC) follow. `docs/session-logs/2026-12-20.md` has phase A's shared-state names.
> *Since then:* C to G are merged, and the user played E in Stella.
>
> **Lives and a game over** (`docs/superpowers/specs/2026-12-31-lives-and-game-over-design.md`, plan
> beside the others): `examples/frog-crossing` has three lives in place of its squash counter, and a
> red bar and a stopped picture when they are gone, until fire is pressed. The two-counter game is
> `tests/fixtures/p1/frog-crossing-surface.p1`, which the long tests play because it never ends. The
> playtester plays games with lives to their end and through a restart. All five phases are done, and the
> user played the new `frog-crossing` in Stella on 2027-01-01. Lane crossing's phase G is done too, and
> lane crossing is the first genre to pass all five checks: the five-genres design has the table.
>
> **Next: the fixed shooter.** The user asked for its design on 2027-01-01. Look first at what the
> language and the kernels can already do, take the real choices to the user, and build nothing until
> the design is approved.
>
> **Open with the user:** whether to turn on CodeQL. Ask; do not change repository settings without a
> yes. Branch protection for `main` is on: a pull request and the three CI checks.
>
> Read these first, in order:
> - `docs/roadmap.md` — the three foundation steps and what closed each
> - `docs/SPEC.md` §12 — the delivery phases; phase 2 is "productive games"
> - `docs/kernel-measurements.md` — what every kernel measured, what contradicted a
>   prediction, and **what is still unmeasured**. Nothing in that last list may be treated
>   as zero
> - `docs/session-logs/2026-09-07.md` — **read this before trusting any "unmeasured" line
>   anywhere in this repository**. One entry on that list had been measured for three weeks
> - `docs/testing.md` — the testing disciplines, before writing any test
> - `docs/session-logs/2026-09-04.md` — plan 4's findings, three of them silent failures
> - `docs/superpowers/specs/2026-12-14-joystick-pong-design.md` — the `rally` design, its
>   decisions and its phases. Read it before working on `rally`
> - `docs/session-logs/2026-12-17.md` — the run that took `rally` through phase C, then #20
>   and phase D (#21) after it, and what was left open
> - `docs/session-logs/2026-12-19.md` — phase E, the playtester, the even court, and a
>   simulated-player experiment
>
> ### Done since September: the three repairs, the retraction, the strobe delays, the displacement
>
> All three are kept rather than deleted because how they were fixed matters more than that
> they were: one was refuted by the ROM before it was right, one turned out to be a single
> mistake wearing four disguises, and one was a claim the catalog made that only three
> entries made true.
>
> 1. ~~**A per-fragment scanline gate.**~~ DONE 2026-09-08, as `E706`. Worth reading the
>    session log for it: charging a long fragment `ceil(cycles / 76)` lines was tried first
>    and produced **261**-line frames, because the branch that skips the work really does
>    take one line. A cost that depends on the input can only be refused, not charged. The
>    double-charge and the overscan-against-vertical-blank misattribution went with it.
>    **E704 never fired, and was deleted 2026-12-14** as unreachable: E705 and E706 together
>    leave at least 76 cycles over, and only the glyph-pointer block (24 per score) has no
>    line of its own. Since a score can sit in a later band (2026-12-14, same day), the
>    compiler lines that block with WSYNCs past two scores and charges the lines under E705.
>    SPEC §13 records the argument.
> 2. ~~**Delete the silent fallbacks in `build.ts`.**~~ DONE 2026-09-12. Three of the four
>    broken scenes were one mistake: **pairing by array index** where a band binds scores
>    before actors, so an index meant "the nth holder" and was used as "the nth actor".
>    `objectFor(bindings, holder)` looks them up by name and throws. `within` now means
>    something (**E219**), and the ledger row comes from the actor's band rather than from
>    a note string. Two more of the same class were found by reading: **E507** for a second
>    playfield, and `CTRLPF_MODE` keyed by the IR's union so its `?? 0` is gone.
> 3. ~~**Key the emitter by catalog entry.**~~ DONE 2026-09-12. `EMITTERS` maps entry id to
>    the emitters it provides per kind, and a test holds every entry's `applies.kinds` to
>    that table — so adding a catalog entry and forgetting the emitter is a red test rather
>    than a ROM drawn by the wrong kernel.
>
> ~~**First, settle the retraction.**~~ DONE 2026-09-12. A claim read off screenshots by
> column-counting was retracted the same day; the two-object fixture that replaced it
> (`collide-two-objects.asm`, with a reversed control) confirmed that a first band holding TWO
> objects renders them where the model does not predict. The distance was measured on
> 2026-11-21 and the cause fixed in #14 (below). See [RETRACTED](kernel-measurements.md) for
> the retracted claim itself.
>
> ~~Then **measure `MISSILE_STROBE_DELAY` and the ball's**~~ DONE 2026-09-27, and the model
> was right: both land at authored x + 2, so the missile's delay is 7 and the ball shares it.
> The player is the odd one at 8. `collide-missile.asm` and `collide-ball.asm` are
> `collide-playfield.asm` with one object swapped in, so the three flips are comparable. The
> hblank positions are still unmeasured, and that is now checked rather than assumed --
> setting `MISSILE_HBLANK_POSITION` to 99 changes none of those verdicts.
>
> ~~Still open from the same area: how far a second positioning call displaces the first
> object.~~ **MEASURED 2026-11-21: 22 pixels left when the first object's authored
> `x mod 15` is 0, 23 when it is 1 — two authored positions in every fifteen — and not at all
> otherwise.** The instrument is `landing-sweep.asm`, which inverts `collide-playfield.asm`:
> it fixes the object and sweeps the PROBE across all twenty playfield bits, one trial per
> frame, with the verdicts kept in RAM so that forty bands render at once. Running the sweep a
> second time with `CTRLPF` REF set is what lifts the answer out of modulo 80. Fourteen
> captures, and the rule also predicts ten earlier readings it was never fitted to.
>
> The two magnitudes differ by exactly the pixel that separates the two authored x values, so
> **the landings coincide** — 0 and 1 both land at 141, 15 and 16 both at 156, 30 and 31 both
> at 11, each 15 apart. When the effect fires the object goes where the coarse strobe alone
> would send it and the fine adjustment is lost. That is the best clue to the mechanism, and
> measuring one magnitude for both nibble classes would have hidden it.
>
> **Scoped to a gap, not to "two calls".** The effect turns on where the second call's `HMCLR`
> lands relative to the preceding `HMOVE`. Our own trace measures that gap: 57 colour clocks
> in the fixture AND in `tank-arena`'s vertical-blank HUD, but **60** in its visible-region
> band transition, where the compiler emits `lda <zero page>` instead of `lda #imm`. Nothing
> says 60 behaves like 57. Verify any fix against both.
>
> ### ~~The displacement is a shipped bug~~ — FIXED 2026-12-14, along with two more
>
> **The compiler now separates consecutive positioning calls by one `sta WSYNC`**, in vertical
> blank and at visible band transitions alike. The reference kernel was changed first and the
> golden regenerated from it, so the 90-frame comparison stayed a discriminating check.
> `positionLines` is `3n - 1` and `repositionLines` is `3n`. tank-arena's HUD-to-field
> boundary is 6 lines and its field 157. The remedy was measured in Stella at all fifteen
> residues for both gaps.
>
> Two more defects turned up while doing it, and both are fixed:
>
> - **The tanks jumped in play.** The band transition loads x from RAM, so its gap is 60
>   colour clocks, not 57, and at 60 tank 0 landed 22 pixels left on every frame its x was a
>   multiple of 15. The November entry had called the tanks unaffected, from their starting
>   positions alone.
> - **`PosObjectX` sat two bytes from a page edge.** Four inserted bytes put `bcs .divide`
>   across a page, each iteration cost a cycle more, and every tank rendered 12 to 15 pixels
>   right. No test, golden or frame count could see it, and it showed up only because a
>   collision vanished. `align 16` now fixes the routine's placement in the emitter and the
>   reference, and a test sweeps every possible amount of preceding code.
>
> Still open: **the mechanism** (`unknown`), and **whether the emulator should model the
> displacement**. Nothing the compiler emits contains the sequence any more, so modelling it
> would serve ROM recovery rather than compilation.
>
> ### The second game, `rally` (joystick pong): phases A to F done, G next
>
> The design is `docs/superpowers/specs/2026-12-14-joystick-pong-design.md`. The user made its
> four syntax choices on 2026-12-14 and answered its six questions on 2026-12-17, adopting every
> recommendation. Read its decision table and sequencing before anything else.
>
> | Phase | State |
> |---|---|
> | A: parser, checker and IR for the block actor, velocity, edge events and assignment | **merged** (#15) |
> | B: kernel shapes (a) and (b) measured; the ball in vertical blank; 3n at n = 3 | **merged** (#16) |
> | B2: the hand-written field-kernel reference, and its comparator | **merged** (#17) |
> | C: the runtime: catalog entry, emitter, borderless decomposition, ball binding and bounds | **merged** (#18) |
> | D: lowering velocity, negation, edge events and assignment | **merged** (#21) |
> | E: `examples/rally/`, behaviour tests, Stella review | **merged** (#24) |
> | F: the golden, recorded from the compiler after the field band matches the reference | **done**: every rule reached. Recorded again for the new serve on 2026-12-20: 521 frames, reviewed in Stella by the coordinator (two captures; the frames were not stepped one by one) |
> | G: the SPEC updates | **next** |
>
> **Decisions that are easy to get wrong:**
> - **Field kernel: shape (a), the one-line kernel**, chosen by criteria committed before the
>   measurements. Its loop is 74 of 76 cycles, and the emitted loop holds that. Shape (b) is
>   the measured fallback.
> - **y is top-referenced**, tank-arena's model: y names the object's top row and is still the
>   loop counter, larger higher. Phase B first claimed (a) forced a bottom-referenced y; review
>   measured that re-laying the table (top row at index 0) and re-writing the ball's compute
>   (`clc / sbc / cmp #256-H / lda #0 / adc #1`, still 16 cycles) makes it free.
> - **The ball is positioned in vertical blank.** It holds through the transition only because
>   every `PosObjectX` call opens with `sta HMCLR`. Do not reorder or remove it.
> - **Every positioned x is bounded to 149.** At x >= 150 the routine spends a third line and
>   the frame is 263.
> - **The comparator in `packages/emulator/test/support/field-band.ts`** holds the compiled field
>   band to `examples/rally/reference/field.asm`. It compares the band's records, the register
>   state and positions it starts from, and two consecutive frames, and it refuses any strobe in
>   or after the band. Its header lists what it does NOT cover. Read that list before trusting a
>   green result.
>
> **The court is even, by the user's decision on 2026-12-19.** Every x is capped at 149, so the
> ball stops further from the right edge of the screen than from the left. The paddles (x 8 and
> 133) are placed for the court rather than the screen, which leaves 11 columns behind each
> paddle in play. `rally-behaviour.test.ts` measures that from the trace.
>
> **The serve is "c7b"**, the coordinator's recommendation, adopted under the user's 2026-12-20
> instruction to go with its recommendations. The old one, from x 75, could not
> be returned on the first point, so the left took the first point of every game. Now the puck
> starts at (14, 45) heading right and down, and after a miss it is served from in front of the
> scorer's paddle (x 134 or x 14), at y 45 heading down, towards whoever missed. Every serve can
> be returned from anywhere. `docs/session-logs/2026-12-20.md` has the measurements.
>
> **`rally.trace` is the compiler's own output**, not independent evidence. A red comparison means
> something changed; find out what. `npm run golden` refuses to replace it, and `docs/testing.md`,
> "Goldens", says when `-- --record-rally` is legitimate. Step 9 of the design lists what it
> cannot see: the puck's colour above all, which is written once at reset, before recording
> starts. Change `rally.p1` and `tests/fixtures/p1/rally-surface.p1` together: a test holds them
> to the same assembly.
>
> Rally has no late object write. Tank-arena does: a golden that drives a *tank* to the left wall
> would report `deadline` mismatches even against itself, because it clears GRP late there
> (rewriting `$00`, so the picture is right).
>
> **Phase D (#21) closed its three owned items**: a score add of 2 to 9 wraps modulo 10; E203
> holds an assigned x or y to `movementBounds`, the 149 cap included; the `touches` constants
> are the clamp's own, from one helper. **Still true, from #21's review:**
> - **E203 is raised only while lowering rules**, so `p1 check` reports clean, and
>   `p1 build --static` builds, a program that `p1 build` refuses. No route to a 263-line ROM
>   was found, since a static build runs no assignment, but `check` gives a false green.
> - **E203 has no source span** (`<build>:1:1`): `AssignRule` carries none.
> - ~~**The 9-cycle vsync tail is not charged**~~ It is, with the first rule, since #70 (2027-01-01).
> - **`rally-rules.test.ts` reads its bounds from the emitted clamps**, so on its own it moves
>   with a wrong constant. The absolute values are pinned elsewhere: rally's in
>   `rally-field-emitted.test.ts` (paddle 0/149/17/173, puck 0/149/5/173, plus whole-at-the-bound
>   draw checks), tank-arena's in `tank-arena-rows.test.ts` and `rules-behaviour.test.ts`
>   (9 and 157). `rules.test.ts` compares clamps with `movementBounds` on a synthetic geometry,
>   and `build.test.ts` pins only x absolutely.
> - One `touches field top or bottom` rule shares one debounce flag across both edges. A jump
>   from one edge straight to the other would not re-fire; with ±1 velocities it cannot happen.
>
> **`docs/language-reference.md` comes after `rally`, and after coordinate semantics are
> fixed.** The user decided that coordinate semantics come after F and before the reference.
>
> **8 KiB F8**: nothing needs it. **Feasibility and cycle reports**: `p1 build` already prints
> the ledger and the budget. What they should print, and what `TemplateEntry` should carry, is
> the selected kernel's per-line free cycles and each fragment's worst case: the two numbers
> that decide whether a missile or a third action fits.
>
> ### Standing cautions, all of them earned
>
> - **Derivation loses to measurement.** Across four plans, reasoning that looked sound was
>   wrong more than a dozen times and only running the thing caught it. Don't tune a
>   constant until a number appears — build a fixture that isolates the mechanism.
> - **A measured value belongs in an assertion, not a comment.** This is 2026-09-07's
>   lesson: a test asserted `30 < T < 45`, which could not tell 37 from 38, so its comment
>   kept claiming a pending measurement for three weeks after the measurement landed, and
>   four documents cited the comment. Where a value cannot be asserted in CI, make the
>   assertion tight enough that the value moving breaks it.
> - **Numbers in `src` comments are stale until checked.** The same review found five more:
>   `emit.ts:68` and `:213` give glyph pixels as 1 and 1/10 where `trace.test.ts` pins 7 and
>   16; `rules.ts:67` says 24 worst-case cycles where `rules.test.ts` pins 27;
>   `trace.ts:159` calls object tracking a future increment; `testing.md:35` claims 116
>   tests across 14 files above a 24-row table, against 40 files and 378 tests on disk. A
>   number in a comment should name the test that pins it, or not be a number. (`rules.ts`,
>   `testing.md` and that line of `trace.ts` are fixed. The two in `emit.ts` are not, and
>   `trace.ts:142` still says object tracking "is not in this increment".)
> - **The emulator cannot see a picture.** It models timing and object presence, not pixels,
>   and the golden was recorded from this same emulator — so a shared error (playfield bit
>   order, REF mirroring, sprite column placement) is inherited by both sides and compares
>   equal. `sh scripts/stella.sh` is the only check, and
>   `scripts/stella-shot.ps1` captures the window without needing focus.
> - **The three silent failures of 2026-09-04** — a frame whose length depended on the
>   joystick, `SWCHA` emitted as `$0282` (SWCHB), and `cycleCost` under-charging exactly as
>   its own comment predicted — all compiled, assembled and ran. Assume the next one will
>   too.
>
> Working conventions: one session log per day at `docs/session-logs/YYYY-MM-DD.md`; a
> branch per plan; push early, because CI runs on every branch push and not only on pull
> requests — **and verify the push landed**, because `rtk git push` has failed silently
> before. Open a PR when ready and merge on green. **npm workspaces, not pnpm.** DASM and
> Stella are **dev-only** and never runtime or CI dependencies — CI needs nothing but Node.
> Third-party ROMs, disassemblies and recovered commercial assets never enter the
> repository.

---

## Background the prompt compresses

### What exists

| Thing | State |
|---|---|
| `examples/tank-arena/reference/` | Hand-written 4 KiB NTSC ROM: 3 / 37 / 192 / 30, two joystick tanks, BCD score, collisions |
| `examples/tank-arena/tank-arena.p1` | The source the compiler reproduces. States no scanline counts, timer values, or register names — asserted by a test |
| `packages/emulator` | 6507 + TIA + RIOT. A **timing** model, not a renderer. Object position tracking and all 15 collision latches; write tracing with late-write detection; per-frame controller injection; a region-aware comparator |
| `packages/assembler` | Byte-identical to DASM on six ROMs. `assembleSource` assembles generated text without touching the filesystem |
| `packages/parser` | Indentation-sensitive lexer, recursive-descent parser, span-carrying AST, `p1 fmt` with a byte-for-byte round-trip |
| `packages/runtime` | **Everything measured.** Template catalog, selector, emitter, NTSC frame driver, movement bounds, collision latch table, cycle table, digit font, register equates |
| `packages/compiler` | Checker, game IR, one RAM allocator, layout IR, line ledger and its hard gate, rule lowering, the vertical-blank cycle budget, `build(game, { static })` |
| `packages/playtest` | Plays a compiled ROM beside an independent interpreter of its `.p1` and compares every frame. `npm run playtest` |
| `packages/cli` | `p1 check`, `p1 fmt`, `p1 build` (with and without `--static`) |
| `tests/goldens/` | Three TIA-write goldens and the input scripts that drive them: 90 frames of tank-arena's hand-written reference ROM, and 521 frames of rally and 199 of frog-crossing as the compiler builds them |
| `tests/fixtures/timing/` | Nine diagnostic ROMs, each isolating one mechanism |
| `tests/fixtures/kernels/` | Six kernel-shape fixtures: three measured before the catalog vocabulary was committed, and `rally`'s three from phase B (shapes (a) and (b), and the n = 3 boundary with separated calls) |
| `tests/fixtures/tia/` | Thirteen diagnostic ROMs for the object model: double HMOVE, strobe landings, collisions, the landing-sweep instrument, the ball in vertical blank |
| `examples/rally/rally.p1` | The second game: two joystick paddles, a ball and two scores |
| `examples/rally/reference/field.asm` | The hand-written field kernel that `rally`'s compiled field band is held to, write for write |
| `tests/fixtures/rally/`, `tests/fixtures/p1/` | The reference's one-instruction known-positive, and the `rally` surface `.p1` |

### The split that must hold

**`runtime` owns anything measured; `compiler` owns anything derived.** `runtime` must never
import from `compiler` — which is why `TiaObject`, `ObjectBinding`, `RowGroupKind`, the
movement bounds and the NTSC region constants live in the runtime. The compiler owns the
binding *decision*; the runtime owns the vocabulary that decision is expressed in.

If a scanline count appears in `packages/compiler`, it belongs in the runtime as template
data.

### Where the artifacts live

`build/<name>.bin` is where `p1 build` writes the **compiler's** ROM.
`build/reference/<name>.bin` is where DASM writes the **reference**. They were one directory
until a `p1 build` run silently replaced the parity baseline, after which the parity test
reported our assembler disagreeing with DASM about bytes DASM never produced.

### Known gaps worth stating up front

~~**Four scenes one edit from `tank-arena.p1` that compile clean and render wrong.**~~ FIXED
2026-09-12 — three now render correctly and one is refused (**E219**; E507 refuses a further case
found alongside them). The table below is kept because it is the clearest statement of what a
composer fitted to one example does, and the next one will not announce itself either:

| Scene | What happens |
|---|---|
| Field band only, no HUD | Vertical-blank setup positions both tanks with `lda #0` every frame (`build.ts:450` reads `firstScores[i]?.x`). After 30 frames of joystick-right, `tank0_x` is 71 in RAM and P0 sits at pixel 3. The tank never moves on screen. |
| One score in the HUD, two actors in the field | `layout.ts:225` only repositions objects the *previous* band placed and `build.ts:450` only places the first band's, so P1 is never strobed — it lands wherever the reset clear-loop's `sta $00,x` hit `RESP1`. |
| `within hud` instead of `within field` | Identical `cpx` constants. `rule.within` reaches only a comment (`rules.ts:123`); bounds come from the field row regardless. |
| `tank1` uses a 16-row sprite | `movementBounds` is computed once from `sprites[0]` (`build.ts:438`), so tank1 gets the wrong lower bound and can be driven into the bottom wall. |

~~**A frame whose length depends on the input, again.**~~ FIXED 2026-09-08 as `E706`. Three
`score p0 += 1` actions cost 84 cycles in one fragment and made frame 35 — the contact frame
— 263 lines. Ending a fragment on `sta WSYNC` makes its cost constant across *branches* but
does not bound it within a *line*, so `frame.ts`'s "every scanline below is one `sta WSYNC`
that provably executed" was false until the compiler began refusing such a fragment.

**Coordinate semantics are kernel internals wearing game-layer clothes.** An actor's `y` is
the field loop's counter — larger is higher, origin at `fieldLastLine + 2` — a score's `y` is
blank lines above the glyph, and `x` renders at `x + 3` (`x + 2` for the ball). The checker
accepts `y` in 0..191 for all four, while tank-arena's counter can render 9..157 (158 before
the 2026-12-17 top-row fix, 159 before #14 shortened the field by a line). Since 2026-12-19 an
actor outside its own band's range is refused (`E513`, by `p1 check` too, with the range in the
message), where `at (40, 185)` used to build and draw nothing. The meaning of `y` is unchanged,
and the message has to explain it. The `.p1`'s claim to state game-layer intent only is untrue for `(x, y)`. Fix before
documenting; every test pinning 120/9/157 changes with it.

~~**`p1 check` and `p1 build` disagree about RAM.**~~ FIXED 2026-09-08. `p1 check` reported 10
bytes used and 110 free where the build allocated 14, because `allocateGameRam`'s `scores`
parameter defaulted to 0 and only `build` passed it. The parameter is required now, so a
missing argument is a type error rather than an answer, and `cli.test.ts` holds `p1 check`'s
printed totals to the build's own numbers rather than to literals — a literal would need
updating whenever the kernel's scratch changes, and updating it is how the two drift apart
again.

~~**The `deadline` timing class enforces almost nothing.**~~ MOSTLY FIXED 2026-12-19 (#24).
`golden.ts` now holds GRP0, GRP1 and ENABL, as well as PF0 to PF2, to the pixel where the beam
first reads the object at its position on that line. The opt-in `includePlayers` is gone. **The
COLU registers still have no deadline.**

- The emulator does not render pixels. See the Stella caution above.
- No missiles in `tank-arena`: the field kernel has 5 free cycles per line and a missile
  needs ~24. That needs a two-line kernel — a new catalog entry, not more compiler code.
- Movement speed above 1 throws `E701` rather than guessing at a clamp that cannot
  overshoot. `copies: 'repositioned'` throws `E602` for the same reason.
- The compiler emits the **derived** movement bound (1/145/9/157), not the reference's
  hand-chosen 8/144/12/155. Reproducing the latter would be transcription. This is why the
  golden's input script never drives a tank to a bound.
- Two RESPx strobes at different clocks *inside* horizontal blank compare equal — the golden
  format stores the pixel, and every blank write shares −1. Recording the colour clock is the
  fix and it changes the file format.
- No template declares a beam-sensitive write yet, so the timing-agreement test compares
  `deadline` with `deadline` seventeen times. It carries an assertion saying so, which turns
  red the day that stops being true.
- Blank lines are not preserved by the formatter. That is a gap rather than a blocker —
  `tank-arena.p1` is canonical. Comments at the end of a line were dropped as well, until 2027-01-02.
- A second `background` line in a scene replaces the first without a word, and so does a second
  `digits`, `start` or `color` of one score (LANG-1). `p1 fmt` then writes only the last. An actor's
  are refused (`E110`). Refusing these is a change of its own.
- The review skill at `.agents/skills/reviewing-player1dsl-changes/` has still never been
  baseline-tested with subagents.

### Asked for by the user, not started

- **Six changes to the language** (approved 2027-01-02):
  `docs/superpowers/specs/2027-01-02-one-way-to-say-it-design.md`. After sound is in the games, and before the
  shooter's compiler work.
- **Guidance for people who want to contribute** (2027-01-02): a `CONTRIBUTING.md` that leads to the rules, the way a
  form is added, and the tests it needs. It follows the review.
- **A maze shooter, as a sixth game** (asked for on 2027-01-02, with our own name, art and rooms: ORIG-1). You walk
  through rooms of robots that shoot. What the user wants from it: you leave a room by walking off its edge, and cannot
  go back the way you came; lives show only between rooms; your shot goes the way you last moved; the robots never
  flicker, all look the same, and have an eye that moves; and the player's death is worth watching. It needs rooms,
  walls inside a field, shots in eight directions, enemies that walk and shoot, and sprites with more than one
  picture. It has no design yet. The shooter's shot and explosion, and the brick breaker's playfield in RAM, come first.
- **A user's guide to the language** (asked for on 2027-01-02): for someone who writes games and has never read
  `docs/SPEC.md`. It starts from a small game and builds it up, shows every form with an example, says what the
  console can and cannot do in plain words, and lists what each refusal means and what to write instead. Every
  example in it is compiled by a test, so the guide cannot go out of date without a red build. Start it once sound
  is in the three games. The shooter's forms join it when they are built.

### Outstanding specification debt

From `docs/spec-review-0.1.md`, to fold in as each feature forces the answer: §3.3
positioning costs stated generally, §3.7 RNG, §3.8 `hz` for AUDF, §3.9 `resolution 2` /
`spacing`, and the TypeScript integer-discipline conventions. Diagnostic code ranges are not
debt — SPEC §13 defines `E0xx` through `E7xx`.

### Toolchain

Installed outside the repo, all dev-only: DASM v2.20.17 at
`C:\Users\gabpa\tools\dasm\dasm.exe` and Stella 7.0c at
`C:\Users\gabpa\tools\stella\Stella-7.0c\Stella.exe`, plus jq and the GitHub CLI. Node 22.12+
with npm (`engines`: `^22.12 || ^24 || >=26`; CI runs Node 24, TypeScript 7, vitest 5 and Biome 2.6,
with a 30-minute limit on each job). Neither DASM nor Stella is on `PATH`; the scripts default to those paths and honour
`DASM` and `P1_EMULATOR` overrides.

- `sh scripts/stella.sh` — build `examples/tank-arena` from its `.p1` and open the result
- `sh examples/tank-arena/reference/run.sh` — build the reference with DASM and open that
- `scripts/stella-shot.ps1` — capture Stella's window without needing it in the foreground;
  pass `-Extra @("-plr.stats","1")` for the frame-stats overlay
- `docs/running-in-stella.md` — reading that overlay
