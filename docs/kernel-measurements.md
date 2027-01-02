# Kernel measurements

What three diagnostic ROMs measured, and what those numbers force on the template catalog's
vocabulary.

## Why this document exists

Before this increment, every cost in the catalog had been measured against exactly one
kernel: `examples/tank-arena/reference/tank-arena.asm`. A vocabulary fitted to one data point
describes that data point. It cannot tell which of its fields are properties of the class of
kernels and which are properties of the one kernel that happened to be measured.

So three more shapes were measured first, and the vocabulary chosen afterwards. This is the
roadmap's core ordering argument, and it is why
[review 0.2 §2.3](spec-review-0.2.md)'s catalog fields were deliberately deferred until now
rather than adopted when the review was read — see [What the review asked for](#what-review-02-23-asked-for) below.

## Method

Each fixture is a complete ROM in `tests/fixtures/kernels/`, assembled by **our** assembler
and run in **our** emulator, so CI still needs nothing but Node. Each states in its header
the QUESTION it answers and a PREDICTION written down *before* the run. Numbers were read
out of a TIA write trace with `npx tsx tools/dump-trace.ts <name>`, and only then written
into an assertion.

Every fixture builds its regions from counted WSYNCs, per the semantics `wsync-only.asm`
established and Stella confirmed: N executions of `sta WSYNC` produce exactly N scanlines,
and the setup code preceding a loop shares the line that loop's first WSYNC ends.

## Results

| Fixture | Quantity | Predicted | Measured | Verdict |
|---|---|---|---|---|
| `scroll-field` | entry cost, playfield set once before the loop | 0 | **0** | matched |
| `scroll-field` | entry cost, PF1/PF2 written at the top of each pass | 1 | **1** | matched |
| `scroll-field` | entry cost, second region change after a loop exit | 0 | **0** | matched |
| `ball-and-paddles` | band boundary cost at n = 3 | 7 | **7** | matched |
| `tank-arena` | band boundary cost at n = 2 | 5 | **5** | matched |
| `sprite-formation` | extra scanlines for three NUSIZ copies | 0 | **0** | matched |
| `sprite-formation` | extra TIA objects for three NUSIZ copies | 0 | **0** | matched |
| `sprite-formation` | lines rendered by an 8-entry sprite table | 8 | **7** | **contradicted** |
| `tank-arena` | entry line charged to the score band | 0 | **0, but present** | **qualified** |
| `ball-and-paddles-separated` | band boundary cost at n = 3, calls separated | 9 | **9** | matched |
| `ball-in-vblank` | a vblank-placed ball moved by a paddles-only boundary | no | **no**, and moved once HMCLR is deleted | matched |
| `paddles-and-ball-1line` | cycles on the worst field line, shape (a) | 74 | **74** | matched |
| `paddles-and-ball-2line` | cycles on the worst field lines, shape (b) | A 65, B 54 | **A 65, B 54** | matched |
| design derivation | a one-line kernel needs solid paddles | yes | **no**: a padded table costs the same 16 cycles | **contradicted** |

Trace evidence for each row lives in the test comments in
`packages/emulator/test/kernel-fixtures.test.ts`, next to the assertion it justifies.

## Contradictions

One prediction was wrong, and one *measurement method* was wrong. Both are recorded here
rather than quietly fixed, because a plan that only records its successes is not measuring
anything.

### An 8-entry sprite table renders 7 lines

`sprite-formation` was written to ask whether NUSIZ copies are free. The row-span assertion
was going to be `toBe(8)` — one line per table entry, which is the obvious answer and the
wrong one. The loop primes one line ahead, so its final write lands in the *next* line's
horizontal blank and is overwritten there before it can render.

This is not a defect in the fixture. It is the entry-cost-1 shape showing up a third time,
and it is the most useful result in this document: the corrected entry-cost rule has now
been measured on **PF1/PF2** (`scroll-field`), on **GRP0** (`sprite-formation`), and on
**GRP0/GRP1** (tank-arena's own field kernel). One observation has become a rule.

The measurement takes the **last** write to a register on each line, rather than counting
writes, so the overwritten line falls out of the arithmetic instead of needing a special
case. Counting writes gives 8 and would have been wrong in a way that looked right.

### The obvious way to measure a band boundary is off by one

The first prescribed extraction for `ball-and-paddles` was min..max over the `RESP0`,
`RESP1`, `RESBL` and `HMOVE` writes in the visible region. **That gives 6, not 7.**

Each `PosObjectX` call is `WSYNC / ... / RESPx / WSYNC / HMOVE`, so the *first* of its two
lines carries no traced write at all. The missing line is at the **front**, where nothing
looks for it. Six would have read as falsifying `2n + 1`, when what was actually wrong was
the extraction — and the same error gives 4 instead of 5 on tank-arena, so it would have
looked *consistent*, which is worse than looking wrong.

The boundary is measured instead as the **gap between the bands**:
`firstLineOfNextBand − lastLineOfPreviousBand − 1`. `ball-and-paddles` writes `COLUBK` on
each band's first line so the trace can tell them apart; without those marks nothing
distinguishes a top-band line from a bottom-band line, because both bands emit only WSYNCs.

The wrong extraction is now itself an assertion (`expect(last - first + 1).toBe(6)`), so
nobody reintroduces it believing it agrees with the right one.

### An entry line can hide inside an authored height

Measured while building the catalog's `applies` fields, not by a fixture -- read straight out
of `tests/goldens/tank-arena.trace` frame 0.

`bcd-score-band` has the SAME loop shape as the field kernel. `.hudDigit` is
`sta WSYNC / lda (digit0Ptr),y / sta GRP0 / ...`, so the line its setup runs on renders the
previous region's content, exactly as `.scroll` and `.openField` do. The trace shows the HUD
band as **3 blank lines (40-42), 8 glyph rows (43-50), 1 blank line (51)**.

The reference kernel's own comment says `2 + 8 + 2 = HUD_LINES`. It is off by one in each
direction: the priming line at 42 is counted as a glyph line and the trailing blank is
counted twice. Both errors cancel, the band is 12 lines, and the frame total is right -- which
is the defect class step 2 found in this same kernel, and the reason the ledger gates on the
sum rather than on the author's arithmetic.

**So `entryLines` does not follow from the loop shape.** The score band has the priming shape
and costs **0**, because its entry line falls *inside* the authored height rather than being
charged on top of it. The field's entry line falls *outside* the band's height and is charged.

This is why `perLineData` is a property of the ENTRY describing its loop shape, and
`entryLines` stays a separately measured number per entry. Deriving one from the other would
have given the score band an entry line it does not have, a 193-line frame, and a build that
fails on a scene that works.

## What each result forces on the vocabulary

### Entry cost is a property of the loop shape, not of the register

The step-3 design originally claimed *"a region change immediately following a loop exit
costs one line, because the loop falls through mid-line and leaves no horizontal blank."*
`scroll-field` contains two region changes following a loop exit and they cost **1 and 0**,
so the general rule is dead. `tank-arena` already contained the same pair.

The discriminator is where a loop writes its per-line registers:

- **top of each iteration → 1.** The first pass needs data that does not exist yet, so the
  loop renders `entry+1 … entry+N`.
- **once, before the loop → 0.** The registers are valid from that same line, so the loop
  renders `entry … entry+N-1`.

Measured on three different registers. **The catalog needs one boolean per entry** — call it
`perLineData` — and `entryLines` follows from it. It does **not** need a per-register table.

### `repositionLines` is linear in n

Measured at n = 3 (7) and n = 2 (5). Two points make `2n + 1` a rule rather than a
coincidence fitted to one kernel.

> **REVISED 2026-12-14: `3n`.** Both points measured calls made back to back, and back to
> back is a bug: see [A second positioning call displaces the first object, by 22 or 23
> pixels](#a-second-positioning-call-displaces-the-first-object-by-22-or-23-pixels). The
> compiler now separates consecutive calls by one line, and tank-arena's boundary measures
> **6**, read off the regenerated trace by the same `bandGap` extraction.
> `ball-and-paddles.asm` still calls back to back and still measures 7, which is now the
> record of the old shape and not of what the compiler emits. The `+1` is the HMOVE comb and is constant; it is the part
that would have shown up wrong first had the cost been linear in `n` alone.

**The catalog needs nothing for this.** It is a property of the positioning routine the
runtime emits, and the compiler derives only `n`.

### `copies` is one field with two values, and only one of them is measured

NUSIZ hardware copies cost zero lines and zero objects. Mid-line `RESPx` multiplexing —
the other way to draw a formation — was **not measured**, so its cost is **unknown**.

**The catalog needs a `copies` field distinguishing `hardware-nusiz` from `repositioned`,
and the second value must carry its cost as unmeasured rather than absent.** A cost recorded
as unknown is a fact the selector can refuse to spend; a cost omitted becomes an assumed
zero it will happily spend.

## Vocabulary for increment 5

The exact fields the catalog may carry, and the measurement justifying each. **Task 10 must
not invent a field this section does not justify.** If a field seems obviously needed and is
not here, the measurement is missing — add the measurement, or leave the field out.

| Field | Type | Justified by |
|---|---|---|
| `id` | string | identity; nothing to measure |
| `summary` | string | the selector's diagnostic must name what it rejected |
| `cost.entryLines` | number | `scroll-field`, `sprite-formation`, tank-arena — three registers |
| `cost.exitLines` | number | `scroll-field`'s bottom band: measured 0, and 0 is a measurement |
| `applies.objects` | number | `bindObjects` must know how many the entry claims |
| `applies.kinds` | `RowGroupKind[]` | structural vocabulary, no measured cost. Needed because `objects` and `perLineData` do NOT separate the HUD from the field -- both bind 2 objects and both prime a line ahead |
| `perLineData` | boolean | the loop-shape fact, measured above. On the ENTRY, not in `applies`: a region cannot request it, and the score band shows `entryLines` does not follow from it |
| `applies.copies` | `'none' \| 'hardware-nusiz' \| 'repositioned'` | `sprite-formation`; `repositioned` carries an unmeasured cost |
| `writes[].register` | number | needed for the emitter/catalog agreement test |
| `writes[].timing` | `'exact' \| 'blank' \| 'deadline'` | hardware fact; asserted against the emulator's table |

Everything else waits for a measurement.

## What review 0.2 §2.3 asked for

The review asked that the three genre-survey gaps become **required** catalog fields
immediately. Now that the measurements exist, each is decided on the evidence:

| Review's proposed field | Decision | Reason |
|---|---|---|
| playfield update rate and asymmetry/scroll support | **adopted, narrowed** to `perLineData` | `scroll-field` measured a per-line playfield loop and found its cost identical to a per-line sprite loop. The axis that matters is *whether* per-line data is rewritten, not *which register* or *at what rate* — a rate field would carry no information any measurement has produced. |
| P0/P1/M0/M1/ball ownership and coupling | **adopted as `applies.objects`** (a count), not ownership | `ball-and-paddles` positioned the ball with the same routine and the same per-object cost as a player: `HMP0,x`/`RESP0,x` with x = 4. Nothing measured distinguishes ball cost from player cost, so a per-object-type ownership model would encode a distinction the hardware did not show. Revisit when a fixture measures one. |
| multiplex separation and per-line reload budget | **deferred, and recorded as unmeasured** | `sprite-formation` deliberately measured only the NUSIZ path. Adding separation and reload-budget fields now would mean inventing their values, and an invented cost is worse than an absent one because the selector cannot tell the difference. `copies: 'repositioned'` marks the hole. |
| score/HUD location and transition cost | **already covered** | the transition cost is `repositionLines(n)`, derived per boundary from the bindings, and measured at two values of n. A per-entry field would duplicate it and could disagree with it. |
| collision identity preserved / degraded / unavailable | **out of scope** | collisions are plan 4. No fixture here measured one. |

Two adopted, one narrowed by evidence, one deferred with the hole marked, one already
covered, one out of scope. Deferring is a legitimate answer; deferring silently is not.

## Where a movement bound comes from

Plan 4's Task 1: measure before spending. `within field` has to lower to four constants, and
the reference kernel already carries four. The question is whether those four are DERIVED
from the arena's geometry -- in which case the compiler computes them -- or hand-chosen, in
which case it must not pretend otherwise.

### Method

`tools/probe-bounds.ts` (throwaway, not committed) holds one joystick direction on the
reference ROM for 200 frames and reads the resting `tank0X`/`tank0Y` out of RIOT RAM, plus
the `RESP0` colour clock and `HMP0` value the trace records for that frame. Two hundred
frames is far more than the 137 a full traverse needs, so a resting value is a clamp rather
than a snapshot mid-travel.

### Predicted, from geometry

The arena is a `border` playfield of one PF0 block: PF0 D4 alone, `$10`, which is 4 screen
pixels, mirrored under REF to pixels 156-159. The sprite is 8x8. The ledger renders the field
loop on frame lines 66-223.

The loop counts DOWN and primes one line ahead, so a sprite whose top row is computed at
counter N appears on line N-1; reading `emitLoop` gives the first rendered line as
`fieldFirstLine + (lines + 1) - y`, which is `fieldLastLine + 2 - y` = `225 - y`. That
constant is DERIVED here rather than measured, from the emitter's own text.

| Bound | Derivation | Predicted |
|---|---|---|
| `xMin` | sprite's left column clears the left wall: `wallPixels` | **4** |
| `xMax` | right column clears the mirrored wall: `160 - wallPixels - spriteWidth` | **148** |
| `yMax` | top row lands on the field's first line: `counterOrigin - fieldFirstLine` | **159** |
| `yMin` | bottom row lands on its last: `counterOrigin - fieldLastLine + spriteHeight - 1` | **9** |

CORRECTED 2026-12-17: the `yMax` derivation misses the primed line. The field's first loop line
renders the entry row's zeros, so the top row can first land one line later, and `boundsFor`
now passes `fieldFirstLine: row.firstLine + 1`. The geometry above also predates #14, which
moved the loop to lines 67-223: 225 − 67 = 158 without the + 1, 157 with it. Measured on
tank-arena: 8 rows at y = 157, 7 at 158 (`tank-arena-rows.test.ts`, PR #20).

### Measured, from the reference ROM

| Held | Rests at | `RESP0` clock | `HMP0` | Constant it clamps against |
|---|---|---|---|---|
| left | `tank0X` = **7** | 60 | `$F0` | `X_MIN` 8 |
| right | `tank0X` = **144** | 195 | `$D0` | `X_MAX` 144 |
| down | `tank0Y` = **11** | 90 | `$C0` | `Y_MIN` 12 |
| up | `tank0Y` = **155** | 90 | `$C0` | `Y_MAX` 155 |

A resting value is not the constant. The clamp is **asymmetric**, and reading the source says
why: a lower bound is `cpx #MIN / bcc skip`, which skips only when ALREADY below, so the
tank decrements off the constant and rests one below it. An upper bound is `cpx #MAX / bcs
skip`, which skips at or above, so the tank rests exactly on it.
`packages/emulator/test/tank-arena-behaviour.test.ts` pins both.

### Verdict: hand-chosen, and the compiler derives tight instead

| | left | right | bottom | top |
|---|---|---|---|---|
| tight | 4 | 148 | 9 | 159 |
| reference | 8 | 144 | 12 | 155 |
| margin | 4 | 4 | 3 | 4 |

The margins are **not uniform** -- 3 at the bottom, 4 everywhere else -- so no single rule in
the band extent, the border thickness and the sprite size reproduces all four. Task 1's stated
criterion therefore selects its second branch: `movementBounds` derives the **tight** bound,
the sprite may not overlap the wall, and the reference's extra margin is recorded here as a
hand-chosen value the compiler does not reproduce.

Two consequences, both deliberate:

- **The asymmetry belongs to lowering, not to the numbers.** `movementBounds` returns the four
  constants; the `cpx / bcc` shape that makes a lower bound rest one below is what `rules.ts`
  emits. Baking the off-by-one into the constants would give four numbers whose meaning
  depended on which side of the axis they sat on.
- **A compiled ROM will clamp 3-4 pixels wider than the reference.** Nothing observes that
  today -- the committed input script visits `tank0X` 32..73 and `tank0Y` 87..128, so no
  clamp fires in any of the 90 golden frames. It will be observable the moment plan 4's
  Task 8 replaces the script with one that reaches a bound, and at that point the divergence
  is a KNOWN one with a reason, not a mystery.

### Not measured: whether `x` is exactly the sprite's leftmost screen pixel

`PosObjectX` divides by 15 and strobes `RESPx` at the beam, and a `RESPx` strobe takes effect
some clocks after the write. Whether the sprite's leftmost column lands on screen pixel `x`
or on `x + k` for a small fixed `k` is **not** something this repo can measure: our TIA model
does not render pixels and does not track object positions at all
(`packages/emulator/src/tia.ts` returns 0 for every read). The tight bounds above assume
`k = 0`.

**ANSWERED, 2026-08-30, and the answer was not zero.**
[One HMOVE moves every object](#one-hmove-moves-every-object) found that every object but the
last was displaced twice, and `PosObjectX` now strobes HMCLR so it is not.
[Where a RESPx strobe puts an object](#where-a-respx-strobe-puts-an-object) then measured what
remained: an authored x renders at **x + 3**. `bounds.ts` carries that as
`POSITIONING_OFFSET` and no longer assumes it is zero, so `xMin` and `xMax` below are 1 and
145 rather than 4 and 148, and the reference's margins are 7/1/2/4.

The paragraph below is kept as written because the argument it makes does not depend on the
offset:

This does not change the verdict -- the reference's margins are non-uniform for any `k`,
because a constant offset shifts both horizontal bounds the same way and neither vertical one.
It does mean `xMin`/`xMax` could be off by a fixed amount in the picture, which is exactly the
class of defect [What is still unmeasured](#what-is-still-unmeasured) records as needing a
second implementation or a human eye.

## What the write-timing correction moved

Increment 5c, Task 1. Until this correction every TIA write in this repository was applied,
and recorded, at the beam position the instruction **started** on. A 6502 writes on its final
cycle, so every write was early by the instruction's address work.

### The defect, measured

A probe ROM running stores immediately after `sta WSYNC`, so the beam starts at colour clock 0:

| instruction | cycles | recorded before | true, and now |
|---|---|---|---|
| `sta zp` ×3 | 3 each | 0, 9, 18 | **6, 15, 24** |
| `sta zp,x` ×2 | 4 each | 0, 12 | **9, 21** |

`sta zp` spends two cycles on the opcode and operand and writes on the third; `sta zp,x` adds
the index-add cycle. Six colour clocks and nine.

### Why it mattered enough to fix before anything else

An object's horizontal position is set by the beam at the `RESPx` strobe, and `PosObjectX`
strobes with `sta RESP0,x` — the `zp,x` row. Every object was being placed **nine pixels**
from where the hardware places it. For a P0-versus-P1 collision the error cancels, because
both tanks are positioned by the same routine; against the playfield, whose position the beam
fixes and no strobe places, it does not.

### What changed in the golden, and what did not

`tests/goldens/tank-arena.trace`, regenerated: 990 of 6990 records changed.

| | |
|---|---|
| records whose `line`, `register` or `value` changed | **0** |
| records whose pixel moved by 6 | 270 |
| records whose pixel moved by 9 | 720 |

Two shifts and no third, each exactly its addressing mode's address-work cost, and nothing
about what the ROM *does* changed at all. The remaining ~6000 records are writes inside
horizontal blank, whose pixel is -1 either way — which is the golden-format gap already
recorded under [What is still unmeasured](#what-is-still-unmeasured): the format stores the
pixel and not the colour clock, so an in-blank write cannot show that it moved.

`frame-timing.test.ts` and `kernel-fixtures.test.ts` assert absolute scanline counts and are
**unchanged**, which is what says the correction is uniform rather than a shift that ate a
scanline boundary. `dasm-parity.test.ts` compares bytes and is untouched by construction.

### The hoist argument survives, and it was the EMULATOR that had been wrong

Increment 5b hoists the field band's colour writes onto the previous row group's setup line,
and `packages/runtime/src/emit.ts` justifies it with a specific number: *"the reference
reaches COLUP1 on the first visible line at colour clock 66, two cycles inside a 68-clock
horizontal blank."*

**Prediction, written before the recomputation:** the corrected write lands later than 66, so
the case gets stronger.

**Measured:**

| write | pre-correction | corrected | hand-derived number in `emit.ts` |
|---|---|---|---|
| line 57 `COLUP1` | clock 60 | **66** | 66 |
| line 65 `GRP0` | clock 69, pixel 1 | **75, pixel 7** | — |
| line 65 `GRP1` | clock 78, pixel 10 | **84, pixel 16** | — |

The prediction is right in direction and wrong in letter: the write moved later, from 60 to
66, and 66 is *exactly* the number the emitter's comment already claimed. That comment was
derived by hand from the reference kernel's instruction sequence, and the emulator had been
disagreeing with it by six colour clocks in silence. The correction makes the two agree, and
the hoist argument stops resting on a hand-derivation the model contradicted.

The entry line's own case is unchanged in substance: line 65 spends its blank on PF0, PF1 and
PF2 and reaches `GRP0` at pixel 7 — already past the end of horizontal blank, as before, only
further past it. Two colour writes added there would land around pixel 22 to 34 rather than
around 31. Same conclusion, better numbers.

### Numbers elsewhere that this correction invalidated

Marked rather than deleted, because a number that moved is evidence:

- `docs/session-logs/2026-08-29.md`, first session, "Why the field's colour writes are hoisted":
  GRP0 "landing at **pixel 1**" is pre-correction; it is pixel 7.
- The same section's "they would land around pixel 31" is pre-correction; around 22 to 34.
- `packages/emulator/test/trace.test.ts` pinned `GRP0@pixel1` and `GRP1@pixel10`; both moved
  by six and the test carries the reason.

## One HMOVE moves every object

Increment 5c. The first measurement in this repository where **Stella settled a question our
own emulator could not**, and it found a defect in the hand-written kernel.

### Question

`PosObjectX` ends `sta WSYNC / sta HMOVE / rts`, and both the reference kernel and the
compiler's `positioningRoutine()` call it once per object with **no `HMCLR` between the
calls**. A `HMOVE` strobe applies every `HMxx` register that is currently set. So does the
second call's `HMOVE` re-apply the first object's fine adjustment, displacing P0 twice?

### Fixtures

`tests/fixtures/tia/double-hmove.asm` and its control `double-hmove-cleared.asm`, identical
but for one `sta HMCLR` between the two positioning calls.

Both position P0 at an authored x of 44 and P1 at 55, both 8 pixels wide and solid, then read
`CXPPMM` in overscan and paint the **background** red on contact and black otherwise.

A whole-screen colour, deliberately. An earlier attempt to settle object placement by
measuring a sprite's left edge off a screenshot was abandoned: locating the emulator's window
reliably enough to calibrate against turned out to be a screen-scraping problem, and a
measurement whose error bars come from window management is not a measurement. A screen that
is entirely one colour is not that kind of measurement.

### Prediction, written before the run

x = 44 divides as 15·2 remainder 14, so the coarse strobe lands P0 at pixel 36 and its fine
adjustment is `$80` — signed −8, which moves it **right** by 8. x = 55 divides as 15·3
remainder 10: coarse 51, fine `$C0`, right by 4.

| | P0 | P1 | gap | `CXPPMM` | screen |
|---|---|---|---|---|---|
| if `HMOVE` moves only the object just positioned | 44 (covers 44–51) | 55 (55–62) | 3 clear pixels | clear | **black** |
| if `HMOVE` moves every object with a non-zero `HMxx` | 52 (52–59) | 55 (55–62) | overlap of 5 | set | **red** |

P1 is positioned last and gets exactly one adjustment either way, which is what makes the
difference attributable to P0 alone.

### Measured

| | our emulator | **Stella 7.0** |
|---|---|---|
| `double-hmove` | red, P0 at 52 | **red**, and one *merged* white bar rather than two |
| `double-hmove-cleared` | black, P0 at 44 | **black**, and two clearly separated white bars |

**Verdict: one `HMOVE` moves every object.** Both implementations agree, on both fixtures,
and the control fires — which is what says the pair can report black at all. Without the
control, a red result would be indistinguishable from a fixture that is always red.

Stella's picture corroborates the colour independently: merged versus separated bars is the
overlap, visible directly, in a model that renders pixels where ours does not.

### What it costs

**The reference kernel displaces every object but the last.** `tank0` authored at x = 70 in
the golden's frame 33 renders at pixel **74** — its own `$C0` fine adjustment applied a second
time. `tank1`, positioned last, renders at 80 as authored.

That is a latent defect in `examples/tank-arena/reference/tank-arena.asm`, and
`packages/runtime/src/emit.ts`'s `positioningRoutine()` is a copy of it, so **the compiler
inherits it**. A scene with three objects would displace the first by twice its adjustment and
the second by once.

It is also why the two tanks touch at all. See below.

### And it is why the golden's tanks collide

The design's correction of 2026-08-29 derived, geometrically, that *"the two sprites miss
contact by about a pixel on line 139, so `CXPPMM` never sets"*. Measured against a machine
that can see a collision:

| frame | tank0 | tank1 | `score0` | `hitFlag` |
|---|---|---|---|---|
| 0–32 | (40,120) → (70,90) | (110,60) → (80,90) | 3 | 0 |
| **33** | (70,90) | (80,90) | **4** | 1 |
| 52 | (69,91) | (81,89) | 4 | 0 |

They contact at frame 33 and separate at 52, and **the score increments exactly once across
19 frames of contact** — the `hitFlag` debounce, which the correction said was "covered
nowhere at all", working.

The authored gap is 10 pixels and the sprites are 8 wide, so on the arithmetic the correction
used they should indeed miss. They touch because P0 is displaced to 74 and covers 74–81 while
P1 covers 80–87. The correction's geometry was right; its premise — that an authored x is
where the object lands — was not.

### Still open

Whether an authored x lands on screen pixel x for the **last-positioned** object. The
fixtures above measure a RELATIVE displacement: both players carry the same strobe delay, so
it cancels out of the overlap arithmetic and Stella would agree with a model whose delay was
uniformly wrong. `packages/runtime/src/bounds.ts` still assumes the delay is such that
authored x is screen pixel x, and a fixture collided against the **playfield** — whose
position the beam fixes and no strobe places — is what would settle it.

## Where a RESPx strobe puts an object

Increment 5c. **The measurement that contradicted the model**, and the one that closed
`bounds.ts`'s longest-standing assumption.

### Question

`packages/runtime/src/bounds.ts` derived its movement bounds from the assumption that an
object authored at x lands on screen pixel x, and said so in a note headed "Not measured".
Does it?

### Why this fixture and not the other one

[One HMOVE moves every object](#one-hmove-moves-every-object) collides P0 against P1. Both are
placed by the same routine, so a strobe delay that was uniformly wrong would move both and the
flip would land at the same separation regardless — **Stella would agree with a model that is
uniformly wrong.** That fixture measures a separation, not a position.

`tests/fixtures/tia/collide-playfield.asm` collides P0 against a **playfield** block, whose
position the beam fixes and no strobe places. That is absolute.

### Setup

One playfield block lit — PF0 D4, screen pixels 0–3 — and `GRP0 = $80`, so P0 is a single lit
column. `CXP0FB` D7 is read in overscan and the background painted red on contact. P0's
authored x is swept.

### Prediction, written before the run

If an authored x lands on screen pixel x, the single column touches the block for x = 0, 1, 2,
3 and misses from 4. **Flip at 4.** Any other flip f says the true landing pixel is x + (4 − f).

### Measured

| authored x | our model, delay 5 | **Stella 7.0** |
|---|---|---|
| 0 | red | **red** |
| 1 | red | **black** |
| 2 | red | **black** |
| 3 | red | **black** |
| 4 | black | black |

**Flip at 1, not 4.** The prediction was wrong by three pixels, and the model was wrong with
it.

### Verdict

An object authored at x renders at **x + 3**. `Objects.PLAYER_STROBE_DELAY` is **8**, not the
5 the documented starting point suggested, and 8 reproduces every one of Stella's data points.

The design said these offsets are *"parameters measured by fixtures, not constants asserted
from a datasheet"*, and *"these values are the documented starting point and lose to any
measurement that disagrees"*. This is that clause being spent.

### What it cost

**`bounds.ts` stops assuming.** The rendered bound is still the wall's edge, but the bounds a
rule clamps are in AUTHORED coordinates, so each horizontal bound moves back by three:

| | before | after |
|---|---|---|
| `xMin` | 4 | **1** |
| `xMax` | 148 | **145** |
| `yMin`, `yMax` | 9, 159 | unchanged |

The vertical bounds do not move: vertical placement is a loop counter and no strobe is
involved. `POSITIONING_OFFSET` is now a named constant in `bounds.ts` with this measurement
behind it.

Worth noting where that leaves the reference kernel's hand-chosen `X_MAX` of 144: the derived
tight bound is now **145**, one away, where before it was 148. The margins recorded under
[Where a movement bound comes from](#where-a-movement-bound-comes-from) are 7/1/2/4 rather
than 4/4/3/4 — still not uniform, so that section's verdict of "hand-chosen" stands.

**The golden did not change.** A uniform offset shifts both tanks equally, so tank-versus-tank
contact is unaffected, and the script never brings a tank near a wall. Predicted before
regenerating, and confirmed: `tests/goldens/tank-arena.trace` is byte-identical across the
correction.

### What the sweep cannot say

It measures the strobe **and** the HMOVE that follows it as one composite, because
`PosObjectX` always does both. The three pixels could belong to either. Separating them needs
a fixture that strobes `RESPx` and never strobes `HMOVE`, and nothing here has one yet.

`MISSILE_STROBE_DELAY`, `PLAYER_HBLANK_POSITION` and `MISSILE_HBLANK_POSITION` are **not
measured**. They are shifted by the same three pixels on the assumption that the mechanism is
shared, and that assumption is untested. Each is labelled UNMEASURED in `objects.ts`.

## How deep the call chain actually goes

Increment 6b. `DEFAULT_STACK_RESERVED` was labelled a guess in
`packages/compiler/src/ram.ts` for three plans — *"nothing has yet measured the deepest call
chain the generated code produces"*. Rule lowering is what finally made the chain real, and
measuring inside the increment that spends it is what plan 4's Task 4b existed to prevent.

### Method

No fixture ROM. The cheapest correct probe is the COMPILED tank-arena itself: wrap
`Cpu.step`, run twenty frames with the joystick held in alternating directions so both
movement branches execute, and watch the stack pointer.

### Prediction, written before the run

The deepest chain is `MainLoop → jsr PosObjectX`. One level, so **two bytes** of return
address.

### Measured

| | |
|---|---|
| where the ROM sets the stack pointer | `$FF` (`ldx #$FF / txs`) |
| lowest observed across 20 frames | `$FD` |
| **deepest use** | **2 bytes** |

Prediction confirmed. One `jsr`, no nesting.

A first probe reported **0 bytes** and was wrong for an instructive reason: it assumed the
stack pointer's reset value of `$FD`, while the emitted ROM sets `$FF` itself. Measuring the
difference between the resting and lowest values, rather than against an assumed origin, is
what made the number appear.

### The constant, and why it is not two

`DEFAULT_STACK_RESERVED` is now **8**, not 16 and not 2.

Two bytes buys one level; eight buys four. The language forbids recursion and indirect calls
([SPEC §4.3](SPEC.md)), so depth is bounded by nesting the compiler can see — but nothing
nests yet, so four levels is headroom for a rule form that does rather than a number anybody
has spent. The margin is a decision with a reason, which is what the previous 16 was not.

Eight bytes came back to the zero page: `p1 check` reports 8 more free than it did.

**It is held honest.** `packages/emulator/test/rules-behaviour.test.ts` runs the compiled ROM
and asserts the real depth is 2 and within the reservation, so a rule form that nested deeper
fails loudly instead of quietly corrupting the variables allocated below the stack.

### Not a guess, and never was: `TIM64T`'s T

**T = 37** for `TIM64T #44`, validated against Stella 7.0c.

Increment 6b listed this as its other half, and it was already done — the reading was taken
on **2026-08-17**, three weeks before the increment that scheduled it, and it is what
corrected `riot.ts`'s timer model from 38 to 37 in commit `be3fd27`. Re-read on
**2026-09-07** against three separate Stella launches at different settle times, all
reporting 262 scanlines for `timer-only.asm`, whose frame length is `225 + T` by
construction.

What was untouched was not the measurement but the **test comment**, which went on saying
`PENDING a Stella reading. This emulator currently gives T = 38` after the model no longer
did. Four documents then cited that comment rather than `riot.ts`, and a range assertion of
`30 < T < 45` could not tell 37 from 38, so nothing turned red. The assertion is now
`toBe(37)`. See [`docs/session-logs/2026-09-07.md`](session-logs/2026-09-07.md).

Nothing the compiler emits spends T. The frame driver counts WSYNCs, which is increment 5b's
decision and stands on its own reason — a timer-bounded region hides an off-by-one that a
counted one cannot, and the reference kernel's own two timer constants were both off by one
until a measurement caught them. **T being measured makes the timer available, not
required.**

## RETRACTED: "an object positioned in vertical blank wraps"

**Recorded 2026-09-12. Retracted the same day, by the fixture that should have
been used in the first place.**

### What was claimed

That `PLAYER_HBLANK_POSITION = 3` is wrong, and that an object positioned in vertical blank at
an authored x of 0 or 1 wraps to pixel 141 instead of resting near the left edge.

### Why it is retracted

`collide-playfield.asm` positions exactly ONE object in vertical blank and reports its verdict
as a whole-screen colour. Re-run in Stella the same day:

| authored x | screen |
|---|---|
| 0 | **RED** -- P0 is inside the block at pixels 0-3 |
| 1 | black |

That reproduces the 2026-08-30 sweep exactly and puts an authored 0 at pixel **3**, which is
what `PLAYER_HBLANK_POSITION = 3` predicts. The constant is not contradicted by anything
measured here.

### The method was the defect

The retracted claim came from measuring a sprite's leftmost lit column off a Stella screenshot
and converting window pixels to TIA pixels with a scale calibrated from two other sprites.
`collide-playfield.asm`'s own header warns against exactly this:

> *The answer is a whole-screen colour. Measuring a sprite's left edge off a screenshot is a
> measurement whose error bars come from window management.*

The warning was written for this measurement and ignored by it. Worse, the numbers do not
survive their own method: a scene with an actor authored at 60 reads back as pixel 41 by the
same conversion that reads an actor authored at 40 as 43. One of those is wrong and the
conversion cannot say which.

### What IS established, and what is not

**Established**, by colour verdict, twice, three weeks apart: one object positioned in vertical
blank lands at authored x + 3, for x = 0 and upward.

**Established**, by the compiled ROMs this was found with: a scene whose first band holds two
actors renders them in visibly different places depending on which authored positions they
have, in a way the model does not predict. Something is there. Its size, its direction and
which object it affects are all UNMEASURED, because screenshot column-reading cannot settle
them.

**Not established, and specifically not by this:** anything about `PLAYER_HBLANK_POSITION`,
about wrapping, or about the number 141.

### The fixture was built, and it answered

`collide-two-objects.asm` is `collide-playfield.asm` plus one more
`jsr PosObjectX`, so the original is its control: same object, same block, same graphics, same
unit. `collide-two-objects-reversed.asm` swaps the two calls and is the known-positive --
without it, black everywhere is equally what a broken latch or a mis-set GRP0 would paint.

**Measured in Stella, 2026-09-12:**

| ROM | authored x = 0 | 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|---|
| `collide-playfield` (one object) | **RED** | black | black | — | — | — |
| `collide-two-objects` (P0 first) | black | black | black | black | black | black |
| `collide-two-objects-reversed` (P0 last) | **RED** | black | black | — | — | — |

**The object positioned FIRST is displaced by the call that follows it. The object positioned
LAST is not.**

The compiler emits exactly this shape -- one call per object, back to back, in vertical blank
-- for every scene whose first band holds more than one object.

> **CORRECTED, 2026-11-21.** This section used to end "`tank-arena` is unaffected because its
> first band is the HUD, whose two score glyphs are never repositioned afterwards and whose
> visible-region transition places the tanks from RAM instead." The second half is right and
> the conclusion is wrong. The tanks are indeed placed by the visible-region transition and are
> unaffected -- but the HUD's own first glyph is positioned in vertical blank with a second call
> behind it, and it IS displaced, by 22 pixels. `tank-arena` ships with a misplaced score digit.
> See [A second positioning call displaces the first object by 22 or 23
> pixels](#a-second-positioning-call-displaces-the-first-object-by-22-or-23-pixels). The
> claim was made from the qualitative result alone, which could not say whether any particular
> authored x was affected; it should have been left open until the distance was measured.

### It is not the double-HMOVE mechanism

The obvious suspect was the finding one section above: one HMOVE moves every object whose HM is
set, so a leftover fine adjustment on P0 would be re-applied by the second call's HMOVE. That
is what the `sta HMCLR` at the top of `PosObjectX` exists to prevent, and it is not what is
happening.

With `P1_X = 66`, whose remainder gives a fine-adjust nibble of **0**, the second call's HMOVE
carries no motion at all -- and P0 is displaced just the same. **What disturbs P0 is the act of
the second call, not the value it moves by.**

### How far, and in which direction -- MEASURED 2026-11-21

Open for two months, and the reason was the instrument rather than the question. The playfield
repeats every 80 pixels, so one lit block locates a landing only modulo 80, and the six swept
values were all black rather than bracketing a flip. The sentence that used to sit here called
for "a sweep across the full 160 with a second block position to disambiguate the repeat",
which is exactly what `landing-sweep.asm` does -- see [A second positioning call displaces the
first object by 22 or 23
pixels](#a-second-positioning-call-displaces-the-first-object-by-22-or-23-pixels).

The qualitative result never depended on that number, and neither does the conclusion that our
emulator is wrong here: `Objects.strobe` places each object from the beam and has no notion of
a later call disturbing an earlier one. `tia-fixtures.test.ts` pins the model's current
behaviour with a comment naming Stella's answer, so correcting it turns a test red rather than
leaving a comment describing a state the code has left.

## A missile and the ball land two pixels right of their authored x

**Measured against Stella 7.0c on 2026-09-27.** The model was right, which is worth recording
as plainly as the times it was not.

### The claim being tested

`Objects.MISSILE_STROBE_DELAY` was **7 by assumption**: the player's measured 8, shifted by
one, on the untested belief that the two objects share a mechanism. The ball had no constant at
all -- `strobe()` routed it through the missile's, on the further assumption that one-pixel
objects behave alike. Two assumptions stacked, and every phase-2 game needs one of these
objects, so a golden recorded from our own emulator would have baked them into the reference
the compiler is then held to.

### Method

`collide-missile.asm` and `collide-ball.asm` are `collide-playfield.asm` with one object
swapped in: the same lit block at pixels 0-3, the same authored-x sweep, the same
`PosObjectX`, and object index 2 or 4 instead of 0. Nothing else differs, which is what makes
the three flips comparable rather than three separate numbers.

The verdict is a whole-screen colour. A missile with `NUSIZ0 = 0` and the ball with CTRLPF's
size bits clear are each one pixel wide, so they are the natural counterparts to the player's
`GRP0 = $80` -- a single lit column whose collision reports its exact landing pixel.

### Predicted, from the two hypotheses

| | flip at | landing |
|---|---|---|
| the missile shares the player's delay of 8 | 1 | x + 3 |
| the delay really is 7, as the model carried | 2 | x + 2 |

### Measured

| ROM | x=0 | 1 | 2 | landing | delay |
|---|---|---|---|---|---|
| `collide-playfield` (P0) | **RED** | black | — | x + 3 | 8 |
| `collide-missile` (M0) | **RED** | **RED** | black | **x + 2** | **7** |
| `collide-ball` (BL) | **RED** | **RED** | black | **x + 2** | **7** |

**The assumption held.** The missile's delay is 7, the ball's is the missile's, and the player
is the odd one at 8.

Each fixture paints both colours across its own sweep, so neither verdict rests on a ROM that
can only say one thing -- the failure mode that made `collide-two-objects.asm` need a separate
known-positive ROM beside it.

### What it does NOT measure, checked rather than assumed

**The hblank positions.** Setting `MISSILE_HBLANK_POSITION` to 99 leaves every verdict above
unchanged, so these strobes land in the visible region and the constant is untouched by them.
It stays on the unmeasured list, and that is now a checked statement instead of a hope. A
fixture that reached it would have to strobe inside horizontal blank, which `PosObjectX` never
does for any authored x.

**Whether the three pixels belong to the strobe or to the HMOVE that follows it.** Unchanged
from the player's measurement: `PosObjectX` always does both, so all three fixtures measure the
same composite.

## A second positioning call displaces the first object, by 22 or 23 pixels

MEASURED, 2026-11-21, Stella 7.0c. Open since 2026-09-12, and what was missing was an
instrument rather than an idea.

### The question, and why it stayed open

`collide-two-objects.asm` established THAT a second `jsr PosObjectX` displaces the object the
first call placed. It could not say how far, because its probe is a four-pixel playfield block
and the playfield repeats every 80 pixels: a single block locates a landing only modulo 80, and
all six swept values came back black rather than bracketing a flip.

Three mechanisms were proposed and each was refuted by one more expensive data point -- a
constant offset, P1's fine adjustment, and P0's own adjustment applied twice. The cost per data
point was the problem. A capture answered one yes-or-no question.

### The instrument

`tests/fixtures/tia/landing-sweep.asm` inverts `collide-playfield.asm`. Instead of fixing the
probe and sweeping the object, it fixes the object and sweeps the PROBE across all twenty
playfield bits, one trial per frame, keeping each verdict in RAM so that forty bands render at
once. **One capture reports the landing bin.**

Trials 20-39 repeat the twenty probe positions with `CTRLPF` REF set. That is what lifts the
answer out of modulo 80. With REF clear the right half repeats the left, so bit *b* lights
pixels 4b..4b+3 and 80+4b..83+4b; with REF set the right half mirrors, so bit *b* lights
4b..4b+3 and 156-4b..159-4b. For a landing L >= 80 the repeat index (L - 80) and the mirror
index (159 - L) sum to 79, and no two numbers summing to 79 share a four-pixel bin, so the two
halves cannot agree unless L < 80:

| | means |
|---|---|
| same bin in both halves | L < 80, and L is in that bin |
| bins b1 and b2 differ | L >= 80, L in [80+4b1, 83+4b1] and in [156-4b2, 159-4b2] |

Each band carries its own index across it in binary -- five cells, eight pixels each, lit = 1 --
so the index is read off the one band that matters instead of counted down from the top of the
screen. That is the [retraction](#retracted-an-object-positioned-in-vertical-blank-wraps)'s
lesson applied to the readout.

**Resolution is four pixels.** A playfield bit is four wide and nothing subdivides it. Single
pixels below are recovered by stepping the authored x until the bin moves, not by reading one.

### The known-positive, which is four points and not one

A single call lands an authored x at x + 3, measured 2026-08-30 by a different fixture, so
every bin is predicted before the run. The four values reach different parts of the instrument,
because "exactly one band is red" is just as true of a reversed probe table:

| authored x | lands at | predicted bins | Stella | exercises |
|---|---|---|---|---|
| 0 | 3 | 0 / 0 | **0 / 0** | PF0 |
| 40 | 43 | 10 / 10 | **10 / 10** | PF1 |
| 60 | 63 | 15 / 15 | **15 / 15** | PF2 |
| 100 | 103 | 5 / 14 | **5 / 14** | the right half, and the REF decode |

The last row carries the weight. Its two bins DIFFER, and that difference is the whole reason
for the second twenty trials -- a landing at pixel 23 would report bin 5 in both halves. The
suite also mutates the PF2 table and asserts the answer moves from bin 15 to bin 16, so the
detector is shown able to fail rather than assumed to be.

### Measured

`landing-sweep-second.asm` is the same ROM plus one call. Fourteen authored x values, each one
capture:

| authored x | x mod 15 | fine nibble | one call lands at | two calls land at | displaced by |
|---|---|---|---|---|---|
| 0 | 0 | left 6 | 3 | **141** | 22 |
| 1 | 1 | left 5 | 4 | **141** | 23 |
| 2 | 2 | left 4 | 5 | 5 | -- |
| 5 | 5 | left 1 | 8 | 8 | -- |
| 7 | 7 | right 1 | 10 | 10 | -- |
| 15 | 0 | left 6 | 18 | **156** | 22 |
| 16 | 1 | left 5 | 19 | **156** | 23 |
| 17 | 2 | left 4 | 20 | 20 | -- |
| 21 | 6 | none | 24 | 24 | -- |
| 30 | 0 | left 6 | 33 | **11** | 22 |
| 31 | 1 | left 5 | 34 | **11** | 23 |
| 40 | 10 | right 4 | 43 | 43 | -- |
| 46 | 1 | left 5 | 49 | **26** | 23 |
| 60 | 0 | left 6 | 63 | **41** | 22 |

**When the first object's authored x satisfies `x mod 15 == 0`, a following positioning call
moves it 22 pixels LEFT, wrapping the 160-pixel line. When `x mod 15 == 1`, it moves 23. Every
other x is undisturbed.**

All fifteen residues are measured at this gap as of 2026-12-14. The table above reached seven,
and 3, 4, 8, 9, 11, 12, 13 and 14 were captured afterwards rather than extrapolated, and all
eight read undisturbed. "Undisturbed" means **stayed in its four-pixel bin**: a shift of one to
three pixels would be invisible to this instrument. That does not matter for an effect of 22,
but it is the limit of the claim.

Two authored positions in every fifteen.

Both magnitudes are exact rather than bins, and they had to be separated. Five readings bound
the nibble-6 case to exactly 22. The nibble-5 case bounded only to [22, 23], and x = 31 was
then run because it is a value where 22 and 23 fall in DIFFERENT bins -- it read the 23 bin.
Taking the two classes to share one magnitude would have been a fitted assumption, not a
measurement, and it would have been wrong.

### When it fires, the landing does not depend on the fine adjustment at all

The two magnitudes differ by exactly the one pixel that separates the two authored x values, so
the landings coincide:

| divide-loop iterations | authored x | lands at |
|---|---|---|
| 1 | 0 and 1 | **141** |
| 2 | 15 and 16 | **156** |
| 3 | 30 and 31 | **11** |
| 4 | 46 | **26** |

Three confirmed pairs, and the four landings are 15 apart -- the divide loop's own step.
**A displaced object goes where the coarse strobe alone would send it; the fine adjustment is
simply lost.** That is a structural clue, and it is the reason the two magnitudes had to be
measured separately: reporting one number for both classes would have hidden it.

### The second object's position is irrelevant

`P1_X` was varied between 60 and 110 at both an affected x (0) and an unaffected one (40). All
four captures reproduce their partner exactly. The displacement is a function of the FIRST
object's authored x alone -- which also finishes off the "P1's fine adjustment" hypothesis that
`P1_X = 66` had already wounded.

### It explains ten earlier readings that were taken before the rule existed

The 2026-09-12 coarse sweep used a sixteen-pixel block and swept x = 0, 16, ... 144, finding
**red only at x = 80**. That was recorded at the time as proof the displacement is not a
constant offset, and it is -- but the rule now predicts each of its ten points, including which
single one is red:

| x | 0 | 16 | 32 | 48 | 64 | 80 | 96 | 112 | 128 | 144 |
|---|---|---|---|---|---|---|---|---|---|---|
| `x mod 15` | 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 |
| lands at | 141 | 156 | 35 | 51 | 67 | 83 | 99 | 115 | 131 | 147 |
| predicts | black | black | black | black | black | **RED** | black | black | black | black |

`collide-two-objects.asm`'s own sweep falls out the same way: at x = 0..5 the rule puts the
object at 141, 141, 5, 6, 7, 8, and none of those is inside a block at pixels 0-3 -- all black,
which is what was measured. The reversed control puts an undisturbed P0 at 3, which is red.

Ten points and six points, neither gathered with this rule in mind, both predicted exactly.
That is worth more than the fourteen points the rule was fitted to.

### The rule is scoped to one instruction sequence, and that scope is measured

The effect depends on where the second call's `HMCLR` lands relative to the preceding `HMOVE`,
so the rule holds for a particular gap and not for "two positioning calls" in general. The gap
is a TIA-write property, so our own trace measures it directly:

| sequence | HMOVE to next HMCLR | displaces? |
|---|---|---|
| `landing-sweep-second.asm`, the fixture the rule was measured with | **57 colour clocks** (19 CPU cycles) | yes, as above |
| `tank-arena`'s vertical-blank HUD placement | **57 colour clocks** | the rule applies |
| `tank-arena`'s visible-region band transition | **60 colour clocks** (20 cycles) | **yes, at `x mod 15 == 0` only** |

The band transition differs because the compiler emits `lda <zero page>` there -- the actor's x
comes from RAM -- against the fixture's `lda #imm`. One cycle, and it changes which residues
fire. MEASURED 2026-12-14 with `landing-sweep-second-zp.asm`, all fifteen residues: at 60 the
first object lands 22 pixels left when its `x mod 15` is 0 and nowhere else. Residue 1, which
fires at 57, does not fire at 60. **The firing set moves with the gap**, which is why two
captures at x = 0 and 1 would not have been enough. The rule is a property of an instruction
sequence, not of "two calls".

### `tank-arena` is affected, and the earlier claim that it is not was wrong

The HUD is `tank-arena`'s first band and holds two score glyphs, positioned back to back in
vertical blank at the 57-clock gap the rule was measured at. The first is authored at 60, and
60 mod 15 is 0:

| glyph | authored | should land at | lands at |
|---|---|---|---|
| score P0 | 60 | 63 | **41** |
| score P1 | 92 | 95 | 95 |

A screenshot measurement made during the retracted work put the first glyph about 21 pixels
left of its declared position. It was discarded along with the method that produced it, and it
was close to right. A bad method can still return a true number, which is a reason to
re-measure rather than to trust it.

**The tanks were affected too, and worse.** This section first said they were unaffected,
because they sat at x values the 57-clock rule does not fire on. But they are repositioned at
the 60-clock band transition every frame from RAM, and at 60 a tank 0 whose x is a multiple of
15 lands 22 pixels left -- displaced on EVERY frame it sits there, not once. A driven tank
passes through those positions, so in play tank 0 jumped 22 pixels left at each multiple of 15
and back as it moved on. The HUD digit was static and merely wrong; this one was a visible
glitch. Both are fixed: see below.

The fifteen-residue sweep at 60 was all at x < 15, and a tank is bounded to 8-144, so the
claim was first checked at x a tank can actually occupy. Predictions were written before the
run:

| x | one call lands | displaced 22 | predicted | Stella |
|---|---|---|---|---|
| 15 | 18 (4 / 4) | 156 (19 / 0) | 19 / 0 | **19 / 0** |
| 30 | 33 (8 / 8) | 11 (2 / 2) | 2 / 2 | **2 / 2** |
| 60 | 63 (15 / 15) | 41 (10 / 10) | 10 / 10 | **10 / 10** |
| 135 | 138 (14 / 5) | 116 (9 / 10) | 9 / 10 | **9 / 10** |
| 16, the control | 19 (4 / 4) | -- | 4 / 4 | **4 / 4** |

And with the separating line, x = 30 read 8 / 8 and x = 135 read 14 / 5: undisturbed. Every
fixture's divide loop was checked page-safe first, since none of the earlier readings at this
gap had taken a single `bcs` branch and so could not have shown a crossing.

### One `sta WSYNC` between the calls removes it

A probe with `sta WSYNC` inserted before the second `jsr PosObjectX`, so that the second
call's `HMCLR` begins a fresh line instead of arriving 57 or 60 colour clocks after the
previous `HMOVE`, reads the undisturbed landing. Measured 2026-12-14 at **all fifteen residues,
for both gaps**, thirty captures, every one undisturbed: `landing-sweep-separated.asm`, and
`landing-sweep-second-zp.asm` with the same line added. (The first two probes, at x = 0 and 1
on the 57-clock path, came first and agreed.)

**DONE 2026-12-14.** The compiler emits the line between every pair of consecutive calls, in
vertical blank and at visible band transitions alike, and the reference kernel was changed
first so the golden stayed a discriminating check. `positionLines` is `3n - 1` and
`repositionLines` is `3n`. tank-arena's field gave up one line, 158 to 157, and its HUD-to-field
boundary went from 5 lines to 6. `packages/emulator/test/positioning-gap.test.ts` asserts on
the trace that no `HMCLR` shares a scanline with the preceding `HMOVE`, in both ROMs and in
both regions. That property is what the remedy changes, and our emulator, which does not model
the displacement, can still see it.

### The mechanism is NOT established

Labelled `inferred` at best. `HMCLR` arrives 57 colour clocks -- 19 CPU cycles -- after the
preceding `HMOVE` strobe, and the WSYNC probe shows the timing is what matters. The landing
table above says the fine adjustment is lost when the effect fires, which is a stronger clue
than the magnitudes were. But the TIA behaviour that produces it is not derived here, and
neither 22 nor 23 is obviously 15, 19 or any fine-adjust value. The cause is `unknown`.

## A taken branch across a page put every tank 12 to 15 pixels right

FOUND 2026-12-14, in our emulator, while separating the band transition's positioning calls.
Not a Stella measurement. The emulator charges the 6502's page-crossing cycle, and the
mechanism is standard 6502 behaviour, documented rather than inferred.

### How it surfaced

Separating the transition's calls meant inserting a `sta WSYNC` into the reference kernel, so
four bytes in all across both changes. Regenerating the golden then **dropped tank-arena's
frame-35 hit**. P0's score digit stopped turning from 3 to 4, and every HUD record after it
changed. A change to the transition should not reach the score.

The field's GRP writes were byte-identical between the two traces, so the drawn graphics could
not differ, and that left position. Replaying the golden's input and reading the TIA's objects
after each frame:

| | tank 0 | tank 1 |
|---|---|---|
| before the change | RAM x **+ 3** | RAM x **+ 3** |
| after inserting four bytes | RAM x **+ 15** | RAM x **+ 18** |

Strobe clocks from the trace put the RESP writes 12 and 15 colour clocks later, which is 4 and 5
CPU cycles. That is exactly the number of taken `bcs .divide` branches for those x values (72
takes 4, 78 takes 5), one cycle each.

### The cause

From the DASM listings:

| | `.divide` | `bcs .divide` | fall-through | taken branch |
|---|---|---|---|---|
| before | `$F1FA` | `$F1FC` | `$F1FE` | same page, 3 cycles |
| after | `$F1FC` | `$F1FE` | **`$F200`** | **crosses a page, 4 cycles** |

A taken branch to another page costs one cycle more. In the divide loop that is one cycle per
iteration, so three pixels per divide step. **The reference kernel had sat two bytes from this
since step 1.**

### Why nothing caught it

- **The golden** asserts (line, register, value). A strobe's clock is compared only when the
  two sides *differ*, and here both moved together, because the golden was regenerated from the
  same broken kernel.
- **Frame length** is unaffected. A slower divide loop still ends on its `WSYNC`.
- **Static cycle budgets** are not involved. `cycles.ts` charges every branch as taken and
  page-crossing, so budgets are already worst case. The divide loop is different: its exact
  cycle count *is* the strobe position, so no bound can protect it, only a placement.

It was visible only because a collision downstream happened to depend on a tank's x.

### The fix, and the tests that could see it

`align 16` ahead of `PosObjectX`, in the emitter and in the reference. The loop lives in the
routine's first sixteen bytes, and a sixteen-byte block cannot straddle a page. Cost: at most 15
bytes.

- `packages/runtime/test/positioning-routine.test.ts` assembles the emitted routine behind every
  amount of preceding code from 0 to 255 bytes and checks the loop's page. **Without the align,
  paddings 247-250 cross**: four code sizes in 256 would have shipped a game with every
  positioned object several pixels right, with no diagnostic.
- `packages/emulator/test/positioning-gap.test.ts` drives both tanks through every x from 0 to
  159 and asserts each lands at x + 3, in the compiled ROM and in the reference. It failed on
  the unaligned reference, at tank 1 x = 77 landing at 95.

With both in place, frame 35 scores again. The golden's diff against the vertical-blank-only
stage is then exactly 14 records per frame, all in lines 54-66: the second positioning call and
the top wall, each one line lower.

## Rally's field kernel, measured

MEASURED 2026-12-17. Phase B of [the joystick-pong design](superpowers/specs/2026-12-14-joystick-pong-design.md),
planned in [`2026-12-17-rally-phase-b.md`](superpowers/plans/2026-12-17-rally-phase-b.md). Each
fixture's prediction, and the plan's criteria for choosing between the two kernel shapes, were
committed before the fixture first ran, so the commit order is the record that they came first.

Line and cycle costs are read from our emulator's TIA-write trace. Contact and position verdicts
were checked in Stella 7.0c as whole-screen colours, through `scripts/stella-shot.ps1`. All 20
captures were 1220x949. They ran in two batches:

| batch | captures |
|---|---|
| 1, seven | `collide-ball` x = 0 and x = 2; `ball-in-vblank` x = 0, 1, 2; `ball-in-vblank-unprotected` x = 0, 1 |
| 2, thirteen | `collide-ball` x = 0 and x = 2; `paddles-and-ball-1line` BALL_Y = 96, 97, 115, 116 and its default; `paddles-and-ball-2line` BALL_Y = 94, 95, 113, 114 and its default; `ball-and-paddles-separated`, a picture only |

Each batch included `collide-ball.asm` at x = 0 (red) and x = 2 (black), as its known-positive
and known-negative. Every fixture and patched variant DASM built was byte-identical to our
assembler's output, so Stella ran the same bytes our emulator ran.

Every fixture uses the separated positioning sequence and copies `positioningRoutine()` exactly,
including `sta HMCLR` and `align 16`.

### The n = 3 boundary in the separated shape: 9

`ball-and-paddles-separated.asm` is `ball-and-paddles.asm` brought to the compiler's sequence. An
earlier version of this sentence said "no other change", and that was false: four things changed.
- one `sta WSYNC` between consecutive calls;
- the routine's leading `sta HMCLR`;
- its `align 16`;
- the line budget that follows: a vblank loop of 29 rather than 31, `BOUNDARY` 9 rather than 7,
  and `BOTTOM_LINES` 159 rather than 161.

| | predicted | measured (`observed`) |
|---|---|---|
| `bandGap`, top band 40..63, bottom band from 73 | 9 = 3n | **9** |
| vertical blank, `37 - positionLines(3)` | 29 loop lines, 262-line frame | **262, 3/37/192/30** |
| HMOVE to next HMCLR, both regions | **not predicted**: no PREDICTION block named it, and the number was read after the run | **258** at all four pairs |

`ball-and-paddles.asm` still measures 7, which is the back-to-back record. Adding only the
`HMCLR` and the `align 16`, with the calls still back to back, also measures **7**. Review found
that on 2026-12-17, and it was re-measured here the same day. So the two extra lines belong to
the WSYNCs between the calls and to nothing else. `repositionLines(3)`
is now a measurement at n = 3 as well as at n = 2, and the test asserts that the catalog's
function returns what the fixture measured.

### A ball placed in vertical blank survives a paddles-only boundary

`ball-in-vblank.asm` uses rally's call shape. In vertical blank it positions two HUD glyphs and
then the ball, last, so HMBL is still set when vertical blank ends. Below a 12-line top band, the
visible boundary repositions only the two paddles, loading their x from zero page. The probe is
`collide-ball.asm`'s: a 1-pixel ball against a playfield block at pixels 0-3, with `CXBLPF` read
in overscan. The ball and the block are lit only below the boundary, so the latch cannot set
before the boundary has had its chance to move the ball.

`ball-in-vblank-unprotected.asm` is the known-positive. It is the same ROM with `PosObjectX`'s
`sta HMCLR` deleted. A test asserts that this one line is the only difference between the two.

| ROM | prediction | x = 0 | 1 | 2 | our emulator |
|---|---|---|---|---|---|
| `ball-in-vblank` | flip at 2, as `collide-ball` | **RED** | **RED** | black | the same; the ball rests at 2, 3, 4 |
| `ball-in-vblank-unprotected` | black: HMBL applied twice more | black | black | -- | the same; the ball rests at **150** and **153**, the predicted 2 - 12 and 3 - 10 |

`observed`, in both implementations. **The opening `HMCLR` protects the ball, and without it the
ball moves.** Open question 3 is safe to adopt. The boundary measures `bandGap` 6 =
`repositionLines(2)`, so the 3 visible lines the design expected to save are saved.

The rule this supports is `inferred` beyond this one shape. It says a vblank-placed object
survives any later boundary whose calls all begin with `HMCLR`. What is measured is two calls at
the 261-clock gap with the ball's fine nibble at left 6 and left 5. That is the shape `rally` will
emit.

### The two field-kernel shapes

Both fixtures use rally's frame: HUD stand-ins and the ball in vertical blank (n = 3, 258-clock
gaps), a 12-line top band, the paddles repositioned at the visible boundary (n = 2, a 261-clock
gap), and the field to the bottom of the visible region. Both paddles sit at y = 100, so both are
drawn on the same lines as the ball, and the worst-case path runs. The paddle is rally's
`...XX...`, 16 rows. The ball is 2x4.

**Shape (a), `paddles-and-ball-1line.asm`.** One line per pass.
- Paddles are read from a **zero-padded, page-aligned 256-byte table** with
  `txa / sec / sbc y / tay / lda PaddleGfx,y / sta gfx`. Whatever `X - y` wraps to, the table
  answers: art inside the paddle, 0 outside. The range test disappears, and the lookup costs
  16 cycles for any art.
- The ball uses the carry trick `cmp #H / lda #0 / adc #$FF`, also 16 cycles. ENABL only reads
  D1.

**Shape (b), `paddles-and-ball-2line.asm`.** Two lines per pass.
- Line A writes GRP0, GRP1 and ENABL and computes paddle 0.
- Line B writes ENABL and computes paddle 1.
- The ball is recomputed on every line, so it keeps full resolution.
- The paddles use tank-arena's branching range test on an H-byte table.

| | (a) predicted | (a) measured | (b) predicted | (b) measured |
|---|---|---|---|---|
| cycles, worst line | 74 | **74** | A 65, B 54 | **A 65, B 54** |
| cycles, line with nothing drawn | 74 | **74** (branch-free) | A 59, B 48 | **A 59, B 48** |
| free on the worst line | 2 | **2** | A 11, B 22 | **A 11, B 22** |
| last loop line (`bne` falls through) | -- | 73 | -- | B 47 |
| GRP0/GRP1/ENABL writes on the loop's lines at pixel >= 0 | 0 | **0 of 519** (173 lines x 3), latest at clock 51 | 0 | **0 of 344** (86 pairs x 4), latest at clock 51 |
| boundary, n = 2 | 6 | **6** | 6 | **6** |
| entry line | 1 | **1** | 1 | **1** |
| field loop | 173 | **173** | 172 + 1 blank | **172 + 1 blank** |
| frame | 262 | **262, 3/37/192/30** | 262 | **262, 3/37/192/30** |
| ball touches paddle 0 (y = 100) for ball y in | 97..115 | **97..115** | 95..113 | **95..113** |
| Stella, ball y at the four edges | black/red/red/black | **black/red/red/black** | black/red/red/black | **black/red/red/black** |

Before it was used, the cycle instrument was calibrated on tank-arena's field. It counts the
cycles a line spends through its `sta WSYNC`, which is the WSYNC write's colour clock / 3 + 1.
Tank-arena reads 59 cycles on a line with no tank and 65 on a line with one. That is 6 per drawn
tank, so 71 with both, which matches the "5 free" measured on 2026-08-17. The 71 is `inferred`:
no line in that frame draws both tanks. The suite asserts the
cheap path beside the dear one in (b), so a worst case that never varied could not pass for one
that did.

Each assertion was watched go red under a mutation of the code it covers:
- a `nop` in (a)'s loop;
- `ds $3A` ahead of the code, which puts (a)'s `FieldEnd` on `$F100` and every line at 75. The
  page assertion first compared `FieldEnd - 1` and stayed green under it. A taken `bne` pays by the
  address AFTER it, so it now compares `FieldEnd` (found in review);
- the catalog's `positionLines` changed to 3n, which turns the literal-guard assertions red;
- a `nop` on each of (b)'s lines;
- ENABL's write moved out of blank;
- a deleted WSYNC between calls;
- a deleted HMCLR.

### The contradiction: a one-line kernel did not need solid paddles

The design said a one-line kernel fits "only if the paddles drop the `lda table,y` lookup". That
is a `derived` claim, and it assumed the lookup needs tank-arena's range test, which costs 23
cycles drawn and 17 not. The padded table removes the range test, so the lookup costs what the
solid-paddle trick costs, 16 cycles, and draws any art.

The solid trick was costed too, and is worse for `rally`:
- `lda #0 / adc #$FF` can only produce `$FF`, which is an 8-pixel paddle.
- Masking the result to `...XX...` adds 2 cycles per paddle, for 78 in all, and that does not
  fit.

The price moved from **art** to **ROM**: 256 bytes per distinct paddle image, page-aligned, which
can waste up to 255 bytes of alignment ahead of the table.

### The static worst case would have rejected (a)

`cycles.ts` charges every indexed read as crossing a page and every branch as taken across one.
On (a)'s line it gives **77**, against a measured **74**:
- +1 on each of the two table reads;
- +1 on the `bne`.

Placement removes all three penalties: the table is page-aligned, and the test asserts that the
loop sits on one page.

This is the `PosObjectX` lesson again. Where an exact cycle count is the result, no bound protects
it, only placement does. The entry's per-line cost must come from this measurement, and the
emitter must guarantee both alignments. Costed the same way, (b)'s drawn path comes to 68 on
line A and 58 on line B, against measured 65 and 54, so both stay under 76. Counting the text of both
branch arms, which `cycleCost` cannot tell apart, gives 70 and 60.

### The odd line, and (b)'s vertical model

The ledger solves rally's field to 192 - 12 - 6 - 1 = **173** lines, and 173 is odd. A pair
cannot be split. The (b) fixture takes the obvious route and measures it:
- the loop rounds **down** to 172 lines, which is 86 pairs;
- the 173rd line is spent blank after the exit, with GRP0, GRP1 and ENABL cleared in its blank;
- the frame holds 262.

A two-line entry therefore needs the ledger to hand it an even span, or to charge the remainder
as an exit line of 0 or 1 depending on parity. Today the ledger does neither. This is
`observed` for this one way of absorbing the odd line. Other ways, such as a one-line prologue
inside the loop, are not measured.

(b) keeps X counting down one per line, so every y stays in line units. The paddles are still
quantised:
- A paddle is computed only on line A, whose counter is even.
- y = 99 and 100 render on the same 16 lines, counters 97..112. y = 101 and 102 render one pair
  higher, on 99..114.
- Only every second table row is shown, so paddle art must be authored in row pairs.

The contact edges sit 2 lines below (a)'s. That is the quantisation, observed in both
implementations. Movement bounds and `touches` edges for a (b) paddle would have to be derived
from this model, not from the one-line one.

### (a)'s vertical model, as the fixture is written

A loop of N lines starts with X = N on its first line, so counter k is the frame line
`firstLoopLine + N - k`. A value computed on the line whose counter is c renders on counter c - 1.
In this fixture an object at y renders on counters y - 1 .. y + H - 2. That is the bottom-referenced
form, and the correction below replaces it for `rally`.

This is `observed`, not derived. The contact sweeps alone could not settle it: they measure a
separation, and they would read the same if the paddle and the ball both moved a line. The
absolute lines are therefore asserted from the trace, at P0_Y = 100 and BALL_Y = 105:

| | (a) | (b) |
|---|---|---|
| paddle 0, frame lines from `firstLoopLine` | **+59..+74**, 16 lines (counters 99..114) | **+60..+75**, 16 lines (counters 97..112) |
| ball | **+66..+69** (counters 104..107) | **+65..+68** (counters 104..107) |
| (b) only: paddle at y = 99 / 100 / 101 / 102 | -- | **+60, +60, +58, +58** for the first line, 16 lines each |

So the pairing of 99 with 100 and 101 with 102 in (b) is `observed` too. The (a) assertion
was watched go red when `dex` was moved ahead of the ball's compute.

In this fixture the y it is authored with is **bottom-referenced**, and its table is indexed
upward from the bottom row. The bottom-row-first order is `inferred` from the index arithmetic,
not observed: the fixture's art is sixteen identical rows, which cannot show an order.

### CORRECTED: (a) is not forced to a bottom-referenced y

This section first said that matching tank-arena's top-referenced y in (a) would mean reading the
line counter from RAM, at a cost of more than the 2 free cycles. **That was wrong.** Review found
it on 2026-12-17, and it was re-measured here the same day.

Which row y names is a constant offset in the subtraction, and the loop can absorb it at no
cost:
- **Paddles.** The table is re-laid with the top row at index 0, row 1 at 255, and so on down to
  row 15 at 241, zeros between. The loop is not touched: `X - y` wraps to 0 on the top row and to
  256 - k on row k.
- **The ball.** The compute becomes `txa / clc / sbc ballY / cmp #256-BALL_H / lda #0 / adc #1 /
  sta enbl`. That is still 16 cycles. Inside the ball the carry is set and ENABL gets `$02`;
  outside it is clear and ENABL gets `$01`, whose D1 is clear.

Measured here with `paddles-and-ball-1line.asm` re-laid that way, a throwaway probe whose table
held 16 **distinct** rows:

| | top-referenced | the bottom-referenced fixture |
|---|---|---|
| cycles | **74** on 172 lines, 73 on the last | the same |
| paddle 0 | at P0_Y = **115**: **+59..+74**, rows 1..16 **in order, top to bottom** (`observed`) | at P0_Y = 100: +59..+74 |
| ball | at BALL_Y = **108**: **+66..+69** | at BALL_Y = 105: +66..+69 |
| ball touches paddle 0 for ball y in | **100..118** (99 black, 100 red, 118 red, 119 black) | 97..115 |

The same picture comes from y + H - 1, which is +15 for a paddle and +3 for the ball. The cost is
unchanged.

**Decision (orchestrator, 2026-12-17): `rally` uses TOP-REFERENCED y**, the model the compiler
already has from tank-arena. An object at y renders on counters y - H .. y - 1, and its table holds
the top row first, at index 0. Phase B2's reference, `examples/rally/reference/field.asm`, is
written in that geometry and pins it. `movementBounds` and the edge constants follow tank-arena's
model.

### The decision criteria, applied

| criterion, written before the runs | (a) | (b) |
|---|---|---|
| worst line within 76, every GRP/ENABL write in blank | yes, 74 | yes, 65 / 54 |
| (b) reuse: with the ball removed, some line has about 24 or more free, and its other line has an hblank slot | -- | **yes, `inferred`**: removing the ball's compute (16) and its ENABL write (6) leaves about 33 on line A and 44 on line B, and line B's blank loses its ENABL write. Missiles were not built |
| (a) wins on its own terms if its headroom is at least 0 and "its vertical model is the one the compiler already has" | **yes, as written**: 2 free; full resolution; one y unit for every object; top-referenced y as in tank-arena, at no cost (see the correction above) | no: half-resolution paddles, art in row pairs, and an even field span |
| ROM | 256 B per paddle image, page-aligned | 16 B |

**Recommendation: (a) for `rally`.** This is not the plan's prior, (b). The criterion that settles
it is the third, in the plan's own words: "(a) wins on its own terms if its headroom is at least 0
and its vertical model is the one the compiler already has".
- (a) fits with 2 cycles to spare on every line, at full resolution.
- Written top-referenced, its vertical model is tank-arena's, the one the compiler already has.
- 173 lines need no parity rule.
- (b)'s extra cycles buy rally nothing it draws. They buy tank-arena's missiles.

That reuse is real on these numbers, but it is a tank-arena decision. It would move tank-arena's
tanks to half resolution and change its golden. It is better made when missiles are scheduled,
against `paddles-and-ball-2line.asm`, which stays committed as the measured two-line shape.

The cost of choosing (a) is no growth room. Two cycles cannot pay for anything else per line. A
fourth per-line object, or a per-line colour change, needs (b) or a different kernel.

**Grown into the reference, 2026-12-17 (phase B2).** Decision 1 recorded (a).
`paddles-and-ball-1line.asm`'s loop is now `examples/rally/reference/field.asm`, with three changes:
- every position, x and y, is in RAM;
- y is **top-referenced**;
- the cycle count is unchanged.

Top-referenced y means the table is re-laid top row first, and the ball's range test is
`clc / sbc / cmp #256-BALL_H / lda #0 / adc #1`, so ENABL is written `$02` and `$01`.
`packages/emulator/test/rally-field-reference.test.ts` pins the reference:
- 74 cycles a line;
- six cases' rendered lines and object positions;
- the art order, observed with sixteen distinct rows.

`support/field-band.ts` holds the compiler's field band to the reference:
- record for record;
- per line for GRP0, GRP1 and ENABL;
- the band's starting register state;
- the objects' positions.

## `PosObjectX` spends three lines for any x of 150 or more

MEASURED 2026-12-17, in our emulator and in Stella 7.0c. Found by accident: a comparison case put
paddle 1 at x = 150, and the reference produced a **263-line frame**.

| object, where positioned | x = 144, 145, 148, 149 | x = 150, 151, 155, 159 |
|---|---|---|
| the ball, in vertical blank | 262 lines (vblank 37) | **263** (vblank **38**) |
| paddle 0 or paddle 1, at the visible transition | 262 lines (visible 192) | **263** (visible **193**) |

Stella's frame counter showed 262 at 149 and 263 at 150, for both the ball and paddle 1, beside
`collide-ball` as the batch's known-positive. Our emulator matches it.

**Derived, and consistent with the measurement.**
- The divide loop runs floor(x / 15) + 1 times, at 5 cycles each.
- `RESP0,x` completes at cycle 5k + 19 of the line, and the `sta WSYNC` after it at 5k + 21.
- At k = 11, which is x >= 150, that WSYNC lands on cycle 76, the next line. It then halts to the
  line after that.

The routine is `positioningRoutine()`'s, unchanged, so **the compiler inherits this**.
- `positionLines` and `repositionLines` charge 2 lines per object.
- That holds only for x <= 149.
- Tank-arena never reaches 150: its bounds stop at 145.
- A borderless `rally` ball moves across the full width unless something bounds it. Phase C
  must either bound every positioned x to 149 or charge the third line.
- Where the object lands at x >= 150 is **not measured**.

~~`unknown`: whether (a)'s 2 spare cycles survive the emitter's version of the loop.~~
`observed`, 2026-12-17 (phase C): they do. The emitted loop reads 74 cycles a line and 73 on the
last, every operand zero page. Its band matches the reference in all six cases.
- Placement is guaranteed, not hoped for. Each padded table is `align 256`. The loop is reached
  by a `jmp` over an `align 64`, which can never run its `$00` (BRK) padding.
- `build.ts` reads both back from the assembled symbols, and refuses a loop whose
  `FieldEnd >> 8` differs from `Field >> 8`.
- Bounding x to 149 (above) is `movementBounds`' cap plus `E510` for an authored x.

## Lane crossing's lane kernel

MEASURED 2026-12-20, in our emulator. Phase B of
[the lane-crossing design](superpowers/specs/2026-12-19-lane-crossing-design.md), planned in
[`2026-12-20-lane-crossing-phase-b.md`](superpowers/plans/2026-12-20-lane-crossing-phase-b.md).
Each fixture's predictions were committed before it was first assembled or run, so the commit
order is the record that they came first. The design's numbers marked *spike* came from a
throwaway ROM that is not in the repository. They said what to expect, and none of them is
evidence here.

The Stella column is filled by the orchestrator, who runs Stella. It is blank until then.

### `PosLaneX` places a car at every x from 0 to 159 in two lines

`tests/fixtures/tia/lane-position.asm` is one boundary between two flat lanes, built the way the
lane kernel builds it. The lane above ends on line 95, and its last line loads the car's x and
calls `PosLaneX`. Line 96 strobes `RESP1`. Line 97 strobes `HMOVE`, then writes `COLUBK` = $00,
`COLUP1` and `NUSIZ1` in its blank. P0 stands in for the frog: it is placed once, in vertical
blank, at x = 76.

`PosLaneX` is `PosObjectX`'s divide loop, step for step, in a separate routine with `align 16`:
- It opens with `HMCLR`, on the lane's last line, and chooses its path there, where there is time
  to choose.
- It stores `sta HMP1 / nop / sta RESP1`, which is 3 + 2 + 3 cycles against `PosObjectX`'s two
  4-cycle indexed stores. So `RESP1` completes on the same cycle, 5k + 19, and X and Y stay free
  for line 2.
- For x of 150 or more, the strobe completes on cycle 74, and the `sta WSYNC` that would follow is
  left out. One `nop` reaches the end of the line, and `HMOVE` falls on cycle 3 of the next, as it
  does on the near path.

| | predicted | measured (`observed`) | Stella |
|---|---|---|---|
| frame, every x from 0 to 159 | 262, 3/37/192/30 | **262, 3/37/192/30**, all 160 | |
| boundary | 2 lines: lane A ends on 95, `RESP1` on 96, `HMOVE` on 97, lane B from 98 | **the same, all 160** | |
| `RESP1`'s colour clock at x = 149 and 150 | 3(5k + 18): 204 and 219 | **204 and 219** | |
| `HMOVE`, x = 149 and 150 | the line after the strobe, clock 6 (cycle 3), both | **line 97, clock 6, both** | |
| P1's first pixel | (x + 3) mod 160; 157, 158, 159 at 0, 1, 2 | **(x + 3) mod 160 for all 160**, 94 rows each, read through `drawn()` | |
| P0, placed in vertical blank at 76 | 79 on every lane-B line, not moved by line 97's `HMOVE` | **79, all 160** | |
| known-positive: `PosObjectX` in `PosLaneX`'s place | 263 at x = 150 (visible 193); 262 at 149 | **263 / 193 and 262 / 192** | |

Each known-positive is built in the suite from the fixture's own source, through
`fixtureSource`, and each is rejected:
- without the `nop` ahead of `RESP1`, the car lands 6 pixels left: 57 for x = 60, and 152 for
  x = 155 on the far path;
- without `HMCLR`, HMP0 still holds x = 76's "left 5", and the boundary's `HMOVE` moves P0 to
  74;
- with a second `nop` on the far path, `HMOVE` is at clock 12;
- `PosLaneX` pushed 244 bytes into a page puts `.divide`'s `bcs` across it, and the page check
  names it.

Each test was also watched go red with the fixture edited. With `bcs .far` replaced by a `nop`,
so every x takes the near path, the landing sweep, the two-line sweep and the `HMOVE` test fail.
With the near path's `nop` deleted, the landing sweep and the `HMOVE` test fail, and the two-line
sweep stays green, as it should: that edit moves the car and not the line count.

### The reference lane kernel

`examples/frog-crossing/reference/lanes.asm` is the kernel phase C's emitter is held to. It
follows the design's picture, and its header carries the frame table, the geometry and the
equivalent `.p1`. That `.p1` is the design's example with three changes: lane 4 has no traffic,
lane 7 is `height 9`, and the art is replaced. Its lane colours were chosen so the tests can fail.
Neighbouring lanes differ, and lanes 3, 4 and 5 (asphalt, verge, tarmac) all differ, so "lane 4's
colour, not the last traffic lane's" is a check and not a tautology.

The shape:
- The HUD is the compiler's own `bcd-score-band`, copied write for write.
- The frog is placed once, after the HUD, with `PosObjectX`.
- One lane loop, `LaneLines`, is called once per lane. It writes `GRP0` and `GRP1` from two
  pointers and `COLUBK` from X, in blank.
- Each lane's setup is written out in straight-line code, so the emitter can produce it lane by
  lane.
- The art is stored bottom row first, and a lane's pointer is the art minus the rows below it.
  The centring is one constant, `ODD_ROW`.
- `tests/fixtures/lanes/spare-above.asm` is the reference with `ODD_ROW` 0, the spike's
  centring. A test asserts that this is the only difference between the two once comments are
  set aside.

`packages/emulator/test/lanes-reference.test.ts` runs 44 RAM cases, each on two consecutive
frames.
- **The plan's 24:** the frog in lanes 0, 1, 4, 7, 8 and 9, with every car at 0, 149, 150 or 159.
- **20 wide cases, added after review:** the frog in every lane, 0 to 9, under two traffic
  patterns with a different x in every lane:
  - `{1:7, 2:150, 3:33, 5:159, 6:101, 7:149, 8:157}`;
  - `{1:158, 2:3, 3:155, 5:60, 6:152, 7:0, 8:91}`.

The scores vary with the case. `NUSIZ1` is a per-lane constant, so every case draws every copies
setting the reference has. Each check also runs on a ROM it must reject.

The table's first-run results are on the plan's 24 cases. Every check passed again on all 44 once
the wide cases were added.

| | predicted | measured (`observed`) | Stella |
|---|---|---|---|
| ROM, frame | 4096 bytes; 262, 3/37/192/30 in every case | **4096; 262, 3/37/192/30**, 24 cases x 2 frames; spare-above the same | |
| all 192 `COLUBK` values | the frame table: 0-13 background, 14 black, each boundary's line 1 in the lane above's colour and line 2 black, each lane its colour on every row | **as predicted** in every case | |
| line 106 | lane 4's colour (verge), not lane 3's (asphalt) | **verge** | |
| "two background lines, then black" | lines 12 and 13 in the background, 14 black | **as predicted**, with the background patched to $02, because on $00 the check cannot fail | |
| `GRP0`, `GRP1` on lines 12-14 and all 14 boundary lines | 0 | **0** | |
| each car's rows | lane lines 4-11 (lane 7: 0-7), top row first, at (x + 3) mod 160 | **as predicted**, at 0, 149, 150 and 159 | |
| `COLUP1` | each traffic lane's car colour on every row, lane 5 included; the HUD's digits in the HUD colour | **as predicted** | |
| copies at x = 150 | lit pixels at 16 (lane 2), 32 (lane 3), 32 and 64 (lane 6) and 64 (lane 8) pixels apart, wrapping; lane 2's row 2 lights 153-159, 0 and 9-16 | **as predicted**, from `Objects`' presence | |
| the frog | lane lines 4-11 (lane 7: 0-7, start: 5-12) at frog_x + 3, and in no other lane; 79 for x = 76 in lanes 1, 7 and 9 | **as predicted** | |
| the P0/P1 latch | set at overlap; clear with no overlap; clear one lane below a car at the same x; clear with the frog in lane 7 and lane 8's car at its x | **1, 0, 0, 0** on both frames | |
| the HUD after the lanes | `NUSIZ1` 0 and the background on lines 0-11; the digits' rows from the font on 3-10; P0 at 63, P1 at 95 | **as predicted**, after lane 8 at two wide copies and, patched, at three medium. Rejected by value: `NUSIZ1` written 4, `COLUBK` written grass, and P1 placed at a car's x, each in a 262-line frame | |
| writes on lines 12-191 to `COLUBK`, `GRP0`, `GRP1`, `NUSIZ1`, `COLUP1`, and `HMOVE` | all in blank | **all in blank**. A lane line writes at clocks 21, 45, 54; a boundary's line 2 at 6 (`HMOVE`), 39, 48, 57 | |
| `HMCLR` on an `HMOVE` line | never | **never**: `HMCLR` on 12, 31, 50, 69, 105, 124, 143, 154, and in vertical blank | |
| the lane loop's blank writes | 19 cycles, not 21, because nothing crosses a page (*derived*) | **19**: `COLUBK`, the last, completes on cycle 19 (clock 54) | |
| pages | `LaneLines` on one page; every art pointer plus its lane's largest Y on one page | **`LaneLines` $F260-$F26F; art $F300-$F32B; font $F400** | |
| art | neither table the same upside down | **neither** | |
| `COLUP0` (added after review) | the HUD's colour on lines 0-11, the frog's from line 12 | **as predicted**, in all 44 cases | |
| every `HMOVE` after the HUD (added after review) | line 14 and each traffic lane's boundary line 2, all at clock 6, at every x, in the reference's own `PosLaneX` | **as predicted**, in all 44 cases | |

What spare-above does, against its own predictions (`observed`):
- It draws every 17-line lane's art on lines 5-12 and lane 7's on 1-8.
- It holds `GRP0` = $C3 and `GRP1` = $66 on lines 155 and 156 with the frog in lane 7.
- It sets the latch, 1 on both frames, in the lane-7 case that the reference leaves clear.
- It draws the frog onto lines 155 and 156, outside lane 7.

Spare time, `observed`, which phase C's emitter has to live within:

| line | ends at (WSYNC's clock) | cycles free of 76 |
|---|---|---|
| a lane line | 78 | 49 |
| a lane's last line, before a traffic lane | 153 | about 24 |
| a lane's last line, before a lane without traffic | 177 to 180 | about 16 |
| a boundary's line 2 | 150 | about 25 |
| line 14, after `PosObjectX` | 132 | about 32 |

#### A contradiction: the plan's known-positive for the blank test is not red

The plan's known-positive for "only in horizontal blank" was one `nop` before a lane's `COLUBK`
write. It was **predicted not to be caught**, in the test, before the first run:
- The loop's `COLUBK` write is at clock 54. One `nop` moves it to 60, still 8 clocks inside
  blank.
- Measured: **not caught**. The test asserts that, as the recorded resolution of the check.

The margins, `observed`:
- The loop has 4 cycles to spare. Three `nop`s put `COLUBK` at clock 72, pixel 4, and the check
  rejects it.
- A boundary's line 2 has 3 cycles to spare. Two `nop`s ahead of its `COLUBK` put `NUSIZ1` at
  clock 69, pixel 1, on line 33, and the check names exactly that write.

A check that pinned each write's clock would catch one `nop`. Rally's reference pins its clocks,
and phase C may want the same here.

#### Watched go red

Each test was also run against the reference edited:

| edit | tests red |
|---|---|
| `ODD_ROW` 0 | boundaries' `GRP`, cars' rows, copies (its row-2 probe), frog, latch |
| lane 5's boundary `COLUBK` write replaced by a read | colours |
| vertical blank's `NUSIZ1` reset replaced by a read | every check that replays `NUSIZ1` refuses it as never written: colours, boundaries, car colours, copies and HUD |
| vertical blank's `NUSIZ1` written 4, `COLUBK` written grass, or P1 placed at `traffic_x_8` (in the suite) | HUD, by the value it checks: `NUSIZ1 4` and `COLUBK 210` on all 12 HUD lines, the digit at pixel 3 |
| the near path's `nop` deleted from `PosLaneX` | cars' rows |
| `HMCLR` deleted from `PosLaneX` | frog (moved by the boundaries' `HMOVE`s), and `HMCLR` on an `HMOVE` line |
| lane 1's frog compare off by one | frog, latch |

In each case, the "spare-above differs only in `ODD_ROW`" test also went red, as it should.

**After review, the plan's cases had been blind.** With every car at one x, and the frog in six
lanes, five edits passed every test. Each is now a known-positive in the suite, patched on the
reference through `fixtureSource`:

| edit | blind on the plan's 24 cases | red now |
|---|---|---|
| lane 6's frog compare `cpy #6` changed to `cpy #5` | yes | frog: drawn in lanes 5 and 6 with the frog in 5, and nowhere with the frog in 6 |
| lane 3 placed from `traffic_x_2` | yes | cars' rows: lane 3, in all 20 wide cases |
| lane 5's frog pointer left at `Blank` | yes | frog: no frog in lane 5 |
| the HUD's `sta COLUP0` deleted | yes | `COLUP0` (`laneRows` refuses `COLUP0` as never written on line 0). The HUD's write changed to the frog's colour is rejected by value on all 12 HUD lines |
| `FROG_COLOUR` changed | yes | `COLUP0`, by value, on lines 12-191 |
| a second `nop` at the end of `PosLaneX`'s far path in `lanes.asm` | yes (only `lane-position.asm`'s test caught it) | `HMOVE`: clock 12 on every boundary line 2 at x = 150, not at 149; the blank check stays green, as it must |

Each was also applied to `lanes.asm` itself, and the same tests went red. The spare-above diff
test goes red too, because that test fails on any edit to the reference alone. It is not counted
as catching any of these.

#### Not covered

- `NUSIZ1` mode 3, three close copies. The design allows it, but the reference has no lane that
  uses it. The copies test covers modes 1, 2, 4 and 6.
- The HUD after mode 3 or mode 1 is left behind. The test covers mode 4, which lane 8 leaves, and
  mode 6 through a patched lane 8.
- A scene with no HUD, where the frog is placed in vertical blank. The design allows it. Phase C
  can add that fixture.
- **Found by review on 2026-12-20, fixed, and re-reviewed the same day.** The re-review returned
  MERGE at `fed1adb`: all 12 mutations went red, and the reviewer's reader found 0 differences in
  416 frames.
  1. Per-lane wiring: the cases could not see a lane wired to another lane's x, or a frog
     compare or pointer in the wrong lane. The wide cases above address it.
  2. `COLUP0` was not checked: the HUD's digit colour and the frog's colour were unchecked.
     There is now a check of both.
  3. `PosLaneX`'s `HMOVE` clock was checked only in `lane-position.asm`, not in the reference's
     own copy. It is now checked in both.
- **Still not checked: exact clocks.** The blank check judges blank, not exact clocks, so a write
  moved within blank passes everything but the `HMOVE` check. Phase C's comparison of the full
  write trace against this reference closes that (see the plan, "For phase C").

### The Stella ROMs

`npx tsx tools/lanes-stella.ts` writes them to `build/stella/<name>.bin`, which is not committed.
Each is a fixture with constants patched in its source.
- Our assembler builds each one. DASM builds the same patched source, and all 16 were
  byte-identical on 2026-12-20.
- The tool prints our emulator's answer beside what Stella should show.
- The frog's x is always 149 or less. For a car at 150 to 159, the frog's x is chosen from the art
  so that their lit columns overlap at the car's predicted landing. The table is in the tool's
  header.
- Verdicts are whole-screen or band colours and Stella's frame counter, never a sprite column read
  off a screenshot.
- A capture whose window is not about 1220x949 has failed.

Stella 7.0 ran all 16 on 2026-12-20, with its statistics overlay, at 1220x949 for every capture.
The coordinator took the captures. **Every ROM matched its "should show" row** (`observed`).

| ROM | should show | ours | Stella |
|---|---|---|---|
| `lanes-reference` | **262**; the HUD's two digits on black; two background lines and one black; a black line above each traffic lane only; lane 4 meeting lane 3 with no black line between them; lane 7 about half the others' height; the start one line taller | 262 | **262, matching the picture** |
| `lanes-hit` (`SHOW_HIT` 1, the frog on lane 1's car at 40) | **262**, HUD background red | 262, red | **262, red** |
| `lanes-near` (`SHOW_HIT` 1, the frog in lane 2 at the same x, lane 2's car at 100) | **262**, HUD background black | 262, black | **262, black** |
| `lanes-x150` (car 150, frog 149) / `-off` (frog 141) | **262**, red / black | 262, red / black | **262, red / black** |
| `lanes-x153` (car 153, frog 0) / `-off` (frog 8) | **262**, red / black | 262, red / black | **262, red / black. The hit is a single pixel, pixel 3** |
| `lanes-x156` (car 156, frog 0) / `-off` (frog 8) | **262**, red / black | 262, red / black | **262, red / black** |
| `lanes-x159` (car 159, frog 0) / `-off` (frog 8) | **262**, red / black | 262, red / black | **262, red / black** |
| `lanes-copies` (lanes 2, 3, 6 and 8 at x 150) | **262**; a car at both edges in each | 262 | **262; cars at both edges in lanes 2, 3, 6 and 8** |
| `lane-position-150` (control) | **262** | 262 | **262** |
| `posobjectx-150` (known-positive) | **263** | 263 | **263** |
| `collide-ball-x0` / `-x2` (the batch's known-positive and known-negative) | red / black | red / black | **red / black, 262** |

The x = 153 pair is the sharpest. The car lands at 156, so its last column wraps to pixel 3, and
the frog at 0 lands at 3. Red there means a column the car drew at the left edge, after wrapping.

### The compiled lane kernel

Lane crossing phase C, 2026-12-20. A static build of `tests/fixtures/p1/frog-crossing-reference.p1`
(the `.p1` in `lanes.asm`'s header) is held to `lanes.asm` in all 44 `LANE_CASES`, on two
consecutive frames each, by `packages/emulator/test/lanes-emitted.test.ts`. The other shapes are
in `lanes-scenes.test.ts`. Every prediction was written into a test commit before the code
(`c2e5b8f` and `8ae172f`), and every value below is `observed` in our emulator.

**The reference's WSYNC clocks, measured before the bound that uses them.** One `WSYNC` on each
line, in 12 of the same-x cases, both frames. The margin is to clock 227:

| Frame line | Row it ends | Clock | Margin |
|---|---|---|---|
| 71, 90, 109, 145, 164, 183, 194 | a lane's last line, before a boundary | 153 or 156 | 71 |
| 73, 92, 111, 147, 166, 185, 196 | a boundary's second line | 150 or 153 | 74 |
| 128, 213 | a lane's last line, before a lane without traffic | 177 or 180 | 47 |
| 231 | the last lane's closing `sta WSYNC` | **93**, as derived ((32 - 1) x 3) | 134 |

The 3-clock spread is the frog-lane `bne` taken or not. The compiled kernel is held to each
row's reference clock plus 3, the branch-placement allowance.

| Prediction | Measured |
|---|---|
| The compiled reference matches `lanes.asm` write for write on lines 40-231, by value at every vertical-blank leftover, and in every drawn P0/P1 row | **All 44 cases, both frames, on the first run.** Swapping the boundary's `stx COLUP1` and `sty NUSIZ1` fails it at clocks 48 and 57 on line 73 |
| `COLUBK` at clock 54 in the lane's colour on all 163 lane lines | Yes. A `nop` before `stx COLUBK`: clock 60 on all 163; lane 4's colour swapped: its 17 lines |
| `NUSIZ1` 0, 1, 2, 0, 6, 0, 4 on lanes 1-8; 3 for three close copies | Yes. Lane 2's load patched to 2: lane 2 only |
| Every boundary's `HMOVE` at clock 6, far path included | Yes. A second far-path `nop`: clock 12, on the far-path boundaries only |
| Vertical blank's clean-up charged one line: `positionLines(2) + 1` setup lines, 262 lines | Yes. The vertical-blank loop one longer: 263 |
| One `WSYNC` on each of the 17 lane-last and boundary-second lines, within reference + 3 | Yes. 23 `nop`s before the closing `WSYNC`: line 231 has none; one `nop`: clock 99, past 96, still on line 231 |
| The art page, `LaneLines` and both `PosLaneX` divide loops each on one page | Yes, and swept over 0-255 bytes of preceding code. Known-positive: the page 230 bytes into an aligned page. **The plan's "unaligned, 200 bytes on" did not cross on this build** |
| A hit on lane 1's car raises `p1_score` by exactly 1 over 5 frames (full build); one lane below, 0 | Yes, both |
| `uneven.p1`: lane 8 is 23 lines at visible 149-171, its car on lane lines 7-14 | Yes |
| `max-art.p1`: 15-row car and frog on lane lines 0-14 of a 16-line lane, `GRP0`/`GRP1` 0 on every boundary line | Yes |
| `max-art.p1` known-positive, lane 1's pointer `- 0`: the car on lines 1-15, `GRP1` left on the boundary's first line | **Partly wrong.** The car is on lines **0**-15: line 0 (Y = 15) reads the byte after the car's region, which is not zero. `GRP1` holds the bottom row ($DB) on **both** boundary lines, since nothing writes it until `LaneLines` |
| `all-at-159.p1`: copies starting at 2, 18/34, 34/66, 66; every `HMOVE` after the HUD at clock 6 | Yes. Lane 2 at two close copies: `2,18` |
| `two-lanes.p1`: 88 and 89 lines; the frog whole at `frog_x + 3`, its top row on lane line 40; `GRP1` 0 | Yes |
| `one-score.p1`: `GRP1` 0 on the HUD, one digit at 63, lines 12-191 write for write the two-score build's | Yes. No known-positive for the `GRP1` half: lane 9 has no traffic, so `LaneLines` writes `GRP1` = 0 on every one of its lines, and removing the clean-up's `GRP1` write changes nothing. Nor can it in any legal scene: a lane's last line (Y = 0) reads the blank row below the art (BELOW >= 1), so `GRP0` and `GRP1` are 0 after every last lane. The clean-up's `GRP0`/`GRP1` writes are redundant, kept by decision 3; its `NUSIZ1` write is the one a picture depends on (without it, 6 at line 40, and the P1 digit drawn three times) |

Not yet seen in Stella: the compiled ROMs. `build/stella/` holds them for the orchestrator's
spot-check (lane 2's three close copies at x 159 in `all-at-159.static.bin`).

### Lane crossing with no HUD

Lane crossing phase C2, 2026-12-21. `examples/frog-crossing/reference/lanes-no-hud.asm` is
`lanes.asm` with the HUD's work moved: the frog placed in vertical blank with `COLUP0`, lane 0's
pointers chosen there after it, and one entry line. Its frame table was committed before it was
first assembled (`331f16f`); `lanes-no-hud.test.ts` holds it, and `lanes-no-hud-emitted.test.ts`
holds a static build of `tests/fixtures/p1/lanes/no-hud.p1` to it, in the 44 `LANE_CASES` with
the scores absent, on two frames. Every value below is `observed` in our emulator unless marked.

| Prediction (C2 plan, and the reference's header) | Measured |
|---|---|
| 262 lines, 3/37/192/30 | Yes, every case. Known-positive, lane 0 one line short: 261, 3/37/191/30 |
| Visible line 0 is one entry line in the scene's background, `GRP0` = `GRP1` = 0, since `LaneLines` opens with a `WSYNC` | Yes, on $00 and on $02; the $02 kernel against the black table differs on line 0 only |
| Lanes of 18, lane 7 of 9, the start of 24: lane 0 on 1-18, boundaries 19-20, 39-40, 59-60, 97-98, 117-118, 137-138, 148-149, the start on 168-191 | Yes, every `COLUBK` of all 192 lines. Line 97 carries lane 4's colour, as a boundary's first line should; one test's count forgot it (2 x 18 written, 2 x 19 measured), and the count was fixed, not the kernel |
| 8-row art on lane lines 5-12 of an 18-line lane, 0-7 of lane 7, 8-15 of the start | Yes: the frog on visible 6-13 in the goal, 139-146 in lane 7, 176-183 in the start, at `frog_x + 3` |
| The frog's `HMOVE` on frame line 6, in vertical blank, at clock 6; each boundary's on its second line at clock 6; 8 `HMCLR`s, none on an `HMOVE` line | Yes |
| The P0/P1 latch exactly on an overlap in the frog's own lane | Yes; the spike's centring (`ODD_ROW` 0) smears lane 7's rows onto 148 and 149 and sets it |
| Lane 0's pointers chosen after the crosser's `PosObjectX`, on the `HMOVE` line: the `WSYNC` ending frame line 6 at cycle 40, clock **117**, with the crosser in lane 0 (the `bne` falls through); one cycle sooner, **114**, elsewhere. Statically (`vblankHmoveLine`, worst case) 42 | Yes: 117 and 114, and 42. Known-positive: 19 `nop`s more, 263 lines, and the gate refuses 80 cycles |
| The compiled `no-hud.p1` matches `lanes-no-hud.asm` write for write | **All 44 cases, both frames, on the first run.** With lane 0's pointer setup moved back into the clean-up, the order test fails and the line-6 `WSYNC` moves to clock 60, while `compareLaneFrames` stays green: a static build cannot see where the pointer is chosen |

**Stella 7.0, 2026-12-21, run by the coordinator:** all six agree, each at 262 lines.
`lanes-no-hud`: no digits, one dark line at the top, then grass; a black line above each traffic
lane only; the verge meets lane 3 with no black line; lane 7 about half height; the start visibly
taller. `lanes-no-hud-white`: one white line at the very top, then grass. `lanes-no-hud-hit`: the
top line red; `lanes-no-hud-near`: black. `collide-ball-x0` red, `collide-ball-x2` black.

Not reachable: traffic in lane 0 with no HUD, where a boundary would follow the entry line
directly. The checker refuses a top lane with traffic (`E233`).

### The lanes rules

Lane crossing phase D, 2026-12-21 (`docs/superpowers/plans/2026-12-21-lane-crossing-phase-d.md`).
The rules run in vertical blank and overscan, and nothing in the visible region changes. Every
fragment ends on its own `sta WSYNC`; `rules.test.ts` pins each worst case, and
`lanes-rules.test.ts` measures each `WSYNC` clock from the trace of a full build. Every value is
`observed` in our emulator unless marked.

**The clock offset, measured first.** Phase C's rule, that a store completing on cycle c lands at
clock (c - 1) x 3, was measured on a kernel line. The plan predicted it holds after a
vertical-blank `WSYNC` too, and every later clock prediction rests on it. Lane 1's traffic
fragment is the first rule fragment, on frame line 4 (line 3 is the clean-up's): its `sta WSYNC`
completes on cycle 19 on the wrap path and 18 otherwise. Predicted clocks 54 and 51; measured
**54 and 51**. The offset holds: the fragment starts at cycle 0 of its line.

| Fragment (the reference `.p1`) | Worst case, pinned | P | Predicted clock | Measured clock |
|---|---|---|---|---|
| Traffic, right (lane 1, speed 1) | 21 | 16 (wrap) | 54 | 54 (wrap), 51 (no wrap) |
| Traffic, left (lane 2, speed 1), frame line 5 | 19 | 14 (wrap) | 48 (wrap), 45 (no wrap) | **48** (wrap, frame 21), **45** (frame 20) |
| Hop gate, without `hopArrived` | 44 | 24 (fresh press) | 78 | **78**, the most over the 288-frame sweep |
| Vertical hop, without `hopArrived` | 52 | 27 (down, moved) | 87 | **87** |
| Sideways hop | 50 | 25 (right, moved) | 81 | **81** |
| Hop gate, with `hopArrived` | 49 | 29 | 93 | **93** |
| Vertical hop, with `hopArrived` | 60 | 32 (down, moved) | 102 | **102** |
| `when frog reaches goal` with `score p0 += 1` and `returns` | 40 | 33 (score wraps) | 105 | **105** on a wrap, **102** otherwise |
| `when frog hits traffic` with `score p1 += 1`, `returns` and `CXCLR`, overscan's first line | 56, and 61 with the `VBLANK` write before it (costed together since 2026-12-31, see below) | measured only | measured only | **144**: the store completes on cycle 49, re-derived as 5 + 3 (`bit CXPPMM` is zero page) + 2 + 3 + 2 + 15 + 10 + 3 + 3 + 3 |

The hop's lines are measured on the reference with only `frog hops with joystick1 within road`:
the gate, the vertical hop and the sideways hop on frame lines 4, 5 and 6. **The vertical hop's
margin:** `nop`s after the down arm's first `inx` (only a down hop that moves runs it), with the
`sta WSYNC` completing on cycle 30 + 2k. Predicted, and measured: k = 23 keeps all 288 sweep
frames at 262; k = 24 makes exactly the 24 frames where a down hop moves 263 lines.

**Vertical blank, in lines and cycles** (`budget.lines`, `budget.spent`), predicted and measured
alike:

| Scene, built in full | Clean-up | Positioning | Traffic | Hop | `reaches` | Lines of 36 | Cycles over the static build |
|---|---|---|---|---|---|---|---|
| `frog-crossing-reference.p1` | 1 | 5 | 7 | 3 | 1 | **17** | **340** (141 + 159 + 40), of 2356 available |
| `frog-crossing-surface.p1` | 1 | 5 | 8 | 3 | 1 | **18** | **359** (160 + 159 + 40) |
| `no-hud.p1` | 1 | 2 | 7 | 3 | 1 | **14** | |
| `no-hud.p1` without `reaches` | 1 | 2 | 7 | 3 | 0 | **13** | |
| one score, a 1-row sprite, 30 traffic lanes, hops | 1 | 2 | 30 | 3 | 0 | **36**, 262 lines run | |

At 31 traffic lanes the same scene is `E705`: "the frame's rules need 34 scanlines on top of
positioning's 3". Overscan is 1 line of 30 in every lanes scene with a hits rule.

**Overscan's first line, after twelve ways a picture can end** (2026-12-31). There may be others. The first `hits` rule
starts after the kernel's closing code and the `VBLANK` write (`lda #2 / sta VBLANK`, 5 cycles).
Predicted by hand and read back from the emitted text, alike. The last column is `observed`: the
longest rule the compiler admitted before the two were costed together, run through a contact.

| The picture ends with | Closing code | With the `VBLANK` write | The longest rule admitted then |
|---|---|---|---|
| a wall, or scores with two lines under them | `dex`, `bne` falling through: 6 | 11 | 262 |
| a wall one line thick, or scores with one line under them | none | 5 | 262 |
| a field of one sprite or of a ball alone, or one score with no line under it | one GRP or `ENABL` cleared: 5 | 10 | 262 |
| a field of two sprites, or two scores with no line under them | two GRPs cleared: 8 | 13 | **263** on the contact frame |
| a field of one sprite and a ball | one GRP and `ENABL` cleared: 8 | 13 | **263** on the contact frame |
| a field of two sprites and a ball | two GRPs and `ENABL` cleared: 11 | 16 | **263** on the contact frame |
| lanes | none | 5 | 262 |

Lanes fitted: 74 cycles together. The other rows marked 262 were over a line on paper, 78 to 84
cycles, and held because a rule's cost adds both of its arms and only one runs. Over 76 cycles together, the
rules now start on the next line.

**The no-HUD `HMOVE` line with rules.** With 10 rule lines before positioning, the crosser's
`HMOVE` line moves from frame line 6 to 16 and its cycles do not change: its `WSYNC` at clock
**117** with the frog in lane 0 and **114** elsewhere, as C2 measured on line 6. The known-positive
moves the whole of `lead` (`COLUP0` and lane 0's pointer setup) before the clean-up's `WSYNC`, as
the plan writes it. That leaves `sta HMOVE` 3, `rts` 6, the tail's `lda` 2 and `ldx` 2 and `sta
WSYNC` 3 on the line: 16 cycles, predicted clock **45** (the plan's reviewer's derivation; C2's 60
moved the pointer setup alone, leaving `COLUP0`'s 5 cycles). Measured: **45**, and 262 lines.

**ROM size.** Predicted about 272 bytes of rule code for the reference and 288 for the surface.
Measured from `MainLoop.overscan`'s address in the full and static builds: **277** and **290**; the
next `align 16` (`PosObjectX`) moves by **272** and **288**, which are the numbers the prediction
had. Both fit, with the art page one page later (`$F500`).

**The vertical hop's margin with `hopArrived`** (the plan's optional step): the same `nop`s, now
completing on cycle 35 + 2k. Predicted and measured: k = 20 is 262 lines, k = 21 is 263 on a down
hop that moves.

**Power-on.** The plan predicted that a ROM whose held flag starts at 0 hops on frame 1 when the
stick is held from power-on. MEASURED: on frame 2. The first `runFrame` ends at the first VSYNC
having run the reset and no rule, so frame 2 (which ran with VBLANK never set, 3/0/229/30, until
2027-01-01) is the first frame any rule runs in. The real ROM, whose flag starts at 1, does not hop then or later.

**The wrap path's margin, measured by `nop`s** before lane 1's `sbc #160`: the `sta WSYNC`
completes on cycle 19 + 2k. Predicted, k = 28 keeps every frame 262 and k = 29 makes frames 160
and 320, the two on which lane 1 wraps in 400, 263 lines. Measured: exactly that.

**A right wrap through 160** (`cmp #161`, a known-positive): the car goes 159, 160, 1. Frame 160
is 262 lines, 3/37/192/30, and the car is drawn at pixel 3, where x 0 draws it: `PosLaneX` at 160
lands where it does at 0. So no picture shows this fault, and only the RAM check against the model
names it (frames 160 and 320; the plan predicted 160 alone, forgetting the second lap).

### Lives, the freeze and the restart

Lives and game over, phase 3. **Predicted on 2027-01-01, before any of its code**, by hand from the
pinned costs of the rules and the text the plan describes. The plan's review had measured some of them
on hand-patched output.

A game with a `run out` rule has its rules in two arms, live and frozen, in vertical blank and again in
overscan. An arm's first line also holds what runs before it: the region's opening (11 cycles in
vertical blank without lanes, 0 with them, because the lanes' clean-up ends that line; 5 in overscan
after lanes, 16 after rally's field), then the test and the branch, 7 cycles to the live arm and 10 to
the frozen one. "Path" is the test, the arm and the live arm's closing `jmp`.

| Scene, region | Arm | Lines of its own | Lines, padded | First line, worst | Longest line, worst | Path, cycles |
|---|---|---|---|---|---|---|
| `frog-lives`, and `-digit`, blank | live | 12 | 12 | 28 | 60 | 369 |
| | frozen | 3 (button, 13 stores, 1 store) | 12 | 36 | 75 | 153 |
| `frog-lives`, and `-digit`, overscan | live | 2 | 2 | 62 | 62 | 75 |
| | frozen | 1 | 2 | 21 | 21 | 19 |
| `rally-lives`, blank | live | 9 | 9 | 45 | 68 | 386 |
| | frozen | 3 (button, 14 stores, 1 store) | 9 | 47 | 74 | 143 |
| `rally-lives`, overscan | live | 3 | 3 | 65 | 65 | 112 |
| | frozen | 1 | 3 | 32 | 32 | 22 |
| one `hits` rule and nothing else, blank | live | 0 | 2 | 21 | 21 | |
| | frozen | 2, both from the restart | 2 | | | |

No scene needs the extra line an opening can cost.

| Quantity | Predicted |
|---|---|
| The HUD's line of set-up, with the live arm's `jmp`: icons | 31 cycles, one line |
| The same, a digit: the background alone | 20 cycles, one line |
| Vertical blank's lines: `frog-lives`; `rally-lives` | 19 (1 + 5 + 12 + 1); 18 (8 + 9 + 1) |
| The background's restore, one line under the glyphs (both fixtures) | clock 12 of the first line below the HUD |
| The same, two or more lines under them (a 24-line HUD): after `dex` and `bne` | clock 24 |
| The same, none under them (y 3 in 12 lines): after the two GRP clears | clock 36 |
| The lanes' entry line, with the restore | 27 cycles |
| Red lines | exactly the HUD's: 12, or 24 |
| The frog | placed as today at every x from 0 to 149 |

**Measured on 2027-01-01, after it was built. Every prediction held.** "Charged" is what the compiler
costs, read from the emitted arms, and equals the prediction in each row. "Ran" is the latest cycle any
line's `WSYNC` completed on, over 1,500 frames of play, staged losses and restarts in each scene. It is at
most the charge, because the charge takes every branch the long way.

| Scene, region | Arm | First line, charged / ran | Longest line, charged / ran | Path, charged |
|---|---|---|---|---|
| `frog-lives`, blank | live | 28 / 24 | 60 / 35 | 369 |
| | frozen | 36 / 30 | 75 / 73 | 153 |
| `frog-lives`, overscan | live | 62 / 50 | 62 / 50 | 75 |
| | frozen | 21 / 19 | 21 / 19 | 19 |
| `rally-lives`, blank | live | 45 / 38 | 68 / 54 | 386 |
| | frozen | 47 / 39 | 74 / 72 | 143 |
| `rally-lives`, overscan | live | 65 / 55 | 65 / 55 | 112 |
| | frozen | 32 / 30 | 32 / 30 | 22 |

The restart's stores run within 2 cycles of their charge: they have no branch to overstate.
The HUD's line is charged 31 cycles and runs 27 with icons, 20 and 17 with a digit. The background's
restore lands on clocks 12, 24 and 36, the lanes' entry line is 27 cycles, the red lines are exactly the
HUD's 12 or 24, and the frog is placed at x + 3 for every x from 0 to 149.

**With the restore left out**, red runs 14 lines in `frog-lives`, where the lanes' own black line ends it,
and down all 192 in `rally-lives`.

**The first whole frame after power-on was wrong in two ways, until 2027-01-01.**

*Its length.* The reset clears memory through `WSYNC`, so the first `sta VSYNC` landed at a cycle that depended
only on the length of the set-up code, 5 cycles for each non-zero start value. The first `sta WSYNC` completes
5 cycles after it. When the `VSYNC` write completed on cycles 72 to 75, that `WSYNC` fell on the next line, and
the frame, counted in lines begun, was 263. Every later frame was 262. A few games did it.

*Its split.* The clear turns `VBLANK` off, and the frame loop turns it on only in overscan. So that frame was
3/0/229/30 in every game: its 37 blank lines, and its sync lines, were not blanked and showed the background.
No object was drawn on them in any committed game, and all their backgrounds are black there.

The reset now turns `VBLANK` on right after the clear, and ends on a `sta WSYNC` of its own: six bytes. The write
is 2, as overscan's is. Bit 1 is the blanking; bit 6, the buttons' latch, which our emulator refuses, and bit 7,
which grounds the paddles' inputs, stay off. MEASURED by padding the reset of `frog-crossing` (full and
`--static`), `rally` and `tank-arena` with 0 to 77 cycles, which lands the write on each of the 76 cycles once
(`power-on-frame.test.ts`):

| | Without the `WSYNC` | With it |
|---|---|---|
| The write completes on | 1 to 76, each once | 5, always |
| First whole frame, landing on 72 to 75 | **263** | not reachable |
| First whole frame, any other landing | 262 | 262 |
| `frog-crossing`, `VSYNC` on to `VSYNC` on, against 262 lines | 59 cycles short to 16 over | 7 over |

| | Without the `VBLANK` write | With it |
|---|---|---|
| First whole frame, at all 76 lengths | **3/0/229/30** | 3/37/192/30 |

The 7 are there because later frames' write completes on cycle 12, after the overscan loop's last `dex`, `bne`
and `jmp`. A longer set-up only lengthens the power-on frame: 10 lines more there, and 262 after it. The most a
game can have is 8.3 lines, derived: 120 bytes of RAM at 5 cycles, four registers and the lane pointers.

The length was first measured with `frog-crossing`'s cars at 20, 40 and 60 moved to 0. That was the example
without lives, `tests/fixtures/p1/frog-crossing-surface.p1` now, where it held: cycle 75 and 263. The example
has one more value to set since it got lives, so with the old reset those three landed on cycle 4 and 262 lines,
and the car at 80 had to move too to reach 75.

**The hand-written kernels were left alone.** None has a `WSYNC` there, and none reads 263: the write completes
on cycle 76 in `tank-arena.asm`, `field.asm` and `lanes.asm`, and on 66 in `lanes-no-hud.asm`. 76 is one cycle
clear of the fault, so a change to one of their resets has to be measured. `tank-arena.asm` has the wrong split,
3/0/229/30. The other three turn `VBLANK` on in every vertical sync, and are 3/37/192/30 from the first frame.

### Sound

Sound, phase 2. **Predicted on 2027-01-01, before any of its code was written**, by hand from the instructions
planned. "Charged" takes every branch the long way and every indexed read across a page. "Ran" does not.

| Code | Predicted, charged | Predicted, ran |
|---|---|---|
| The player, for each channel used, `sta WSYNC` included | 41 cycles, one line | 36 when silent and on a sound's last frame, 35 on its other frames; up to 3 more if its tables cross a page |
| The same after the live arm of a game that can end, whose `jmp` is on its line | 44, channel 0 or the only channel | 3 more than above on a played frame, none on a frozen one |
| `play` | 5 | 5 |
| The hop's gate, with `hopArrived` and without | 52, and 49 (from 49 and 44) | |
| Its vertical hop | 66, and 58 (from 60 and 52) | |
| Its sideways hop | 56 (from 50) | |
| `when CROSSER hops` with one `play`, and with two | 15, and 20 | |
| `run out` with two plays | 25 (from 15) | |
| A miss in `sounds-field`, its longest rule | 73 | |

The design estimated about 40 cycles for a channel and 3, 10 and 10 more in the hop's three parts. Writing Y as the
flag, which is never 0 where a hop moves, should cost 3 for each of the four moves, where an `inc` costs 5.

| | `sounds.p1` | `sounds-field.p1` |
|---|---|---|
| The same game without its sounds, measured first: overscan; vertical blank | 2 lines; 19 lines, 458 cycles | 2 lines; 17 lines, 430 cycles |
| Overscan, predicted | 4 | 3 |
| Vertical blank, predicted | 20 lines, 493 cycles | 17 lines, 445 cycles |
| The restart's stores | no line more: both channels go beside the last value | no restart |
| Frame lines the player runs on | 234 and 235 | 234 |
| Its writes of `AUDC`, `AUDF` and `AUDV` complete on | cycles 10, 17 and 24, three later for channel 0 on a played frame | 10, 17 and 24 |
| RAM | 3 bytes: two channels and the hop's flag | 1 byte |
| ROM, tables: 3 bytes a frame, and 3 for silence | 243 (80 frames) | 132 (43 frames) |
| ROM, code | 92 to 94 | 46 |

**Measured on 2027-01-01, after it was built. Every cost held; the size of one game's code did not.** The charges are
read from the emitted code, and equal the predictions, as the lines and cycles of the second table do
(`sound.test.ts` in the compiler). "Ran" is `observed` in our emulator, over 6,000 frames of each fixture, with squashes,
crossings, ends and restarts staged in `sounds.p1`:

| | Charged | Ran: the cycle `sta WSYNC` completes on |
|---|---|---|
| The player, channel 0 of `sounds.p1`, on a played frame | 44 | 38 or 39 |
| The same on a frozen frame; on the restart frame | 41; 44 | 36 or 37; 39 |
| The player, channel 1 of `sounds.p1` | 41 | 35, 36 or 37 |
| The only channel of `sounds-field.p1` | 41 | 35 or 36 |
| The hop's gate, vertical hop and sideways hop | 52, 66, 56 | at most 35, 38 and 31; without sound 32, 35 and 28 |
| `when frog hops`, one play | 15 | 13, and 9 with no hop |

- **The restart frame's overscan takes the live arm**, so its player has the `jmp` too. The prediction did not say so.
- **The cycle for a page is paid by one table of `sounds.p1`.** `SoundVolume` starts at `$F6D4`, so entries 44 and up are
  on the next page: a frame of `thud` writes `AUDV0` on cycle 25 and ends on 36, where the start of `lost` has 24 and 35.
- The writes land where predicted: cycles 10, 17 and 24 of frame lines 234 and 235, or 234 alone, and 13, 20 and 27
  after the live arm's `jmp`.
- **RAM**, as predicted: 3 bytes, leaving 90 free, and 1, leaving 96.
- **ROM.** The tables are 243 and 132 bytes, as predicted, and the code of `sounds.p1` grew by 94. That of `sounds-field.p1`
  grew by 98, where 46 was predicted. The code itself is 46; the prediction forgot what it moves. 12 of those bytes come
  before the row loop, which took its `align 64` from `$F200` to `$F240`, 52 bytes more of padding, and then both page-aligned
  tables to the next page. So that ROM ends 388 bytes later, and not 178. `sounds.p1` ends 243 later: its code fitted in
  the gap before the font. They end at `$F725` and `$F684`, which leaves 2,263 and 2,424 bytes before the vectors at `$FFFC`.

## A wide player starts one pixel late

**Measured against Stella 7.0c on 2027-01-01, and our model was wrong.** A player two or four times as
wide (`NUSIZ` 5 and 7) is drawn from the pixel after the one it would start on at its normal width. The
emulator drew it from that pixel itself. Only `examples/new-year-2027` uses these widths, and no `.p1` can.

### Method

Two cards, each read off one still with `tools/look-stella.ts`:

- `wide-players.asm` for the picture: 16 bands, with both players at both widths, reflected and not, up to
  the right edge and round it, and with the missiles on. The first band has both one wide, as a control.
- `collide-wide.asm` for the latches: 32 bands, each with one lit column beside one playfield block, and its
  answer as a colour. Each four step the player over the block.

### Predicted and measured

One clock late for every width was predicted from Stella's source, and after the two rows of the test card that
had shown the fault. It was written down before either card was run.

| | Predicted | Stella | Ours, before |
|---|---|---|---|
| P0 and P1, 2 and 4 wide, reflected or not | the position + 1 | **as predicted** | the position |
| At the right edge | (the position + 1) mod 160: at 159, all of it from pixel 0 | **as predicted** | from 159 |
| Both one wide, and the missiles of wide players, 1, 2, 4 and 8 wide | not moved | **as predicted** | the same |
| The latches, every four bands | apart, touch, touch, apart | **as predicted**, in all 32 | apart, apart, touch, touch |
| `new-year-2027`, two stills | the same in every pixel on some frame | frames 264 and 394 | none of 500: 192 and 84 pixels differ on those two |

With the one pixel put in, both cards, and the test card with its first player at 5 and at 7, agree in all 160 by 228 pixels.

### Why

[Stella 7.0's source](https://github.com/stella-emu/stella/blob/7.0/src/emucore/tia/Player.cxx) has a counter for each copy.
It starts at -5, and the graphics are read from 0, or from 1 when the player's clock is divided by two or four
(`myRenderCounterTripPoint`). So the delay is one clock for both widths, and not half a wide pixel. The missiles have a
counter of their own. **That explains Stella, and is no second witness**: a still and the source of one program cannot
disagree. Developers on two forums say the same of the hardware, as far as a search shows it, and none was seen to have
checked a console. Andrew Towers' *Atari 2600 TIA Hardware Notes* describe the divided clock, and no delay was found in them.

### A size changed as a copy begins

That counter begins five clocks before the copy's first pixel, and stands still in horizontal blank. So a copy that starts
on the first pixels of a line began on the line before, and a `NUSIZ` written in that horizontal blank comes too late for
part of it. The emulator has no such counter: it draws the whole line with the new size.

Predicted from the source: a difference below about pixel 6. Measured with cards that were not kept, each band
four lines with the size changed before the second and back before the fourth, and the player's graphics `$D3`.
Player 0 was measured first. Player 1, and player 0 reflected, were predicted to differ at the same places, and did in
every line of every card:

| Sizes, both ways | Positions tried | Stella differs from us |
|---|---|---|
| 0 and 5, 0 and 7, 1 and 5, 1 and 7 | 0 to 7 | at 0 and 1 |
| 5 and 7 | 0 to 7 | nowhere |
| 0 and 5, 0 and 7 | 152 to 159 | at all of them |
| 5 and 7 | 152 to 159 | at 152 to 158 |
| 0 and 1 | 141 to 155 | at 141 to 147, whose second copy starts on 157 to 159 and 0 to 3. At 148, where it starts on 4, from 0 to 1 and not back |
| 0 and 3 | 125 to 132 | at 125 to 131, whose third copy starts on the same pixels. At 132, from 0 to 3 and not back |
| 2 and 5, 6 and 7 | 2 to 5 | nowhere |

**All of that is for a line with no `HMOVE`.** An `HMOVE` clocks the copies on in horizontal blank, so ones well past pixel 4
have begun when the size is stored. A review found it, and it was missing from this table. Player 0, `HMOVE` at the start
of both lines on which the size changes, and the picture compared from pixel 8 on, because the comb hides the rest:

| Sizes, both ways | `HMP0` | `NUSIZ0` stored on cycle | Stella differs from us for a player, or a later copy, that the `HMOVE` leaves at |
|---|---|---|---|
| 0 and 5 | 0 | 14 | up to 8. At 8, from 0 to 5: 8-10, 13-14 and 19-22 where we draw 9-12, 15-16 and 21-24, as the review had it |
| 0 and 7 | 0 | 14 | up to 8 |
| 5 and 7 | 0 | 14 | up to 5 |
| 0 and 5 | 0 | 20 | up to 9 |
| 0 and 2, the second copy | 0 | 20 | up to 12, and at 12 from 0 to 2 only |
| 0 and 5 | `$70` | 14 | up to 1 |
| 0 and 5 | `$70` | 20 | up to 5. From 5 to 0, no further was tried |
| 0 and 2, the second copy | `$70` | 20 | up to 8, and at 8 from 0 to 2 only |

Predicted before these: the review's case, about 9 with no motion, and past 13 with `$70`. The last was wrong, when counted
from where the `HMOVE` leaves the player. Counted from where it stood before, 7 pixels right, it is 15. How far along the
fault reaches depends on the motion and on the cycle, so no number of pixels is safe.

**The same when the player is turned on later on the line.** A review found this too: the size stored in the blank, the
graphics off at the first pixel, and on at pixel 4, as `$01`. With no `HMOVE`, the same copies were predicted to differ as when
the player is on throughout, and did:

| Sizes, both ways | Positions tried | Stella differs from us |
|---|---|---|
| 0 and 1 | 141 to 152 | at 142 to 147. At 141 and 148, from 0 to 1 and not back: at 148 we draw pixel 11 and Stella does not |
| 0 and 5 | 0 to 11 | at 0 and 1 |

So `npm run look` refuses any change of size on a line with an `HMOVE` if the thing is on, wherever it is. On other lines it
refuses a size changed in the blank before a line with a copy on any of its first five pixels, which is more than the first table. It had refused only a copy on both edges, and so it drew the last of 0 and 1 wrongly and said nothing.
It remembers such a copy when the thing is off at the first pixel, and refuses the line if the thing comes on. And it refuses
every wide player, because not everything that a change of size does near one is modelled. Only the tests and
`tools/look-stella.ts` can ask for one to be drawn, for the cards above.
The ball is refused alike and was not measured. Missile 1 was, later, for a change from copies to one: it does the same
("The fixed shooter's kernel", below). Nor was a size changed in the middle of a line.

### Found beside it: a collision in vertical blank

`collide-wide.asm` first had its players touch the block on a blanked line. Stella was blue in all 32 bands, and ours red in
16. With that line not blanked, and black, Stella's latches were as above. So **Stella latches nothing in vertical blank, and
our emulator does**. Not changed: it is another fault than this one.

## The fixed shooter's kernel

Phase A of the [fixed shooter's design](superpowers/specs/2027-01-01-fixed-shooter-design.md): one hand-written ROM,
[`examples/space-swarm/reference/swarm.asm`](../examples/space-swarm/reference/swarm.asm), that settles whether its
picture can be drawn. **The predictions below were written and committed before the ROM was first assembled.** They
were counted from its source, instruction by instruction.

### How it is drawn

- **The shot and the bomb are one table read a line**, `lda Ball,x / sta ENABL / inx`. `Ball` is 256 bytes, on in the
  first four. X is the line less the shot's line, modulo 256. It costs the same on every line, and so a line that
  places a sprite knows before it is run on which cycle it strobes.
- **Places come from a table**, `HMxx` and a count of five-cycle turns in one byte, and not from a division. Each strobe
  has a line to itself, and the line before makes it ready. P0 and P1 share one `HMOVE`.
- **Nothing is drawn below the lowest living row** but the shot, the bomb and the ship.

### Predicted

**Cycles of each kind of line**, its own `sta WSYNC` included, of 76. "Ball" and "bomb" are the cycle on which the store to
`ENABL` or `ENAM1` ends. It has to be 26 or less to be in time for anything from pixel 10, and the store on cycle 27
reaches pixel 10 itself.

| Line | Design | Predicted | Ball | Bomb | Strobe |
|---|---|---|---|---|---|
| Nothing but the shot, above the swarm | | 17 | 7 | | |
| Gap 1: the row above off, P0 made ready | | 34 | 15 | | |
| Gap 2: P0 | | 29 to 69 | 7 | | 26 to 66 |
| Gap 3: P1 made ready | | 26 | 7 | | |
| Gap 4: P1 | | 29 to 69 | 7 | | 26 to 66 |
| Gap 5: `HMOVE`, copies, colours | | 42 | 10 | | |
| Gap 6: the art | | 49 | 7 | | |
| Inside a row | about 40 | 33 | 23 | | |
| The last line of a row: another follows / none does | | 49 / 45 | 23 | | |
| Below 1: row off, P1 becomes the bomb's | | 46 | 16 | **27** | |
| Below 2: the ship placed | | 33 to 73 | 7 | 14 | 26 to 66 |
| Below 3: `HMOVE`, the ship's colour and copies | | 34 | 10 | 17 | |
| Nothing but the shot and the bomb | | 29, and 34 on the last | 7 | 14 | |
| The ship | | 29, and 44 on the last | 19 | 14 | |
| Score 1: both digits placed, at x 72 | | 52 | | 6 | 46 and 49 |
| Score 2: `HMOVE`, the digits chosen | | 32 | | | |
| A row of digits | | 26 | | | |

**Transitions, and the whole:**

| | Design | Predicted |
|---|---|---|
| The gap above a row | 5 lines to place, 6 at most | 6, the placing done on the 5th |
| Below the lowest living row | 2 to 4 lines of 12 | 3 |
| The digits below the ship | 2, or 6 | 2, for a score at x 6 to 140 |
| RAM | about 40 bytes | 50, and 2 of stack |
| ROM | | about 960 bytes of code and 728 of tables, less than 2.5 KiB with the alignment |
| Vertical blank before the game's rules | about 18 lines | the preparation and placing are 412 cycles and 5 lines: about 11 |
| The rules, each at its worst at once | about 18 lines, one kept for `when turret fires` | 437 cycles: about 6 |
| Vertical blank at its worst | 37 | 823 cycles, and the 5 lines of placing: done on the 16th line. 21 left, 20 with the one kept |
| Overscan at its worst | 30 | about 305 cycles: 5 lines |

The worst vertical blank is not the fullest swarm. It is one that drops while a shot is fired and a bomb falls, with the last
8 raiders in two neighbouring columns: the search for a column then looks at four empty ones, and no row is parked.

**The seven risks:** all seven hold, and 24 stays.

**In Stella:**

- The shot is unbroken from the space's first line to the ship, at any x.
- **A ghost of the bomb, in a ROM that turns it on too early.** `NUSIZ1` goes from the swarm's copies to one in the blank of
  the first line below the swarm. "A size changed as a copy begins", above, says that a copy on the first pixels of a
  line began on the line before, with the size there was then. It was measured for players only. If a missile does the
  same, a bomb on that line shows a second time at the left edge, when 32 or 64 pixels to its right is pixel 0 to 4: at
  pixel 128 to 132, and 96 to 100. So `ENAM1` is stored on cycle 27, at pixel 10, and the ghost is over before it. A copy of the ROM that
  stores it in the blank should show the ghost, and our emulator should show it in neither.

### Measured

**All seven risks hold, and 24 raiders stay.** Our emulator ran every position ([`tools/swarm-sweep.ts`](../tools/swarm-sweep.ts)),
and Stella 7.0 stood beside it with 198 stills ([`tools/swarm-stella.ts`](../tools/swarm-stella.ts)). Both were held to
a picture drawn from the design and the state alone, so neither was held to the other.

| Risk | Our emulator | Stella |
|---|---|---|
| 1. Two sprites placed in the gap while the shot is drawn | The shot at every x (12 to 138) and every y (0 to 156), and every y at every height of the swarm: 29,045 frames, none wrong | The shot and the bomb on *every* line in one still, and on every other: 30 stills, none wrong |
| 2. The lines below the swarm | The ship at every x under the swarm at its lowest, 12 clear lines: 8,128 frames | `lines-low-*`, 12 of those 30 |
| 3. Any survivors at any x | All 64 sets in each row, at every x of the swarm from -72 to 134, as far as the edges allow: 8,352 frames | Every x of the swarm from -8 to 70, its rows at different sets: 79 stills. All 64 sets: 16 stills |
| 4. Empty rows at the bottom | Part of 1 and 2: each row the lowest one, at every height | `lines-low-1` to `-4` |
| 5. Vertical blank | 818 cycles and the 5 lines of placing: done on the 16th line of 37, so **21 left, and 20 with the one kept** for `when turret fires` | |
| 6. The digits below the ship | **2 lines**, at x 6 to 140. At x 0 to 5 the strobe has to end 2 cycles earlier, and does | x 0, 5, 6, 7 and sixteen more |
| 7. 262 lines | Every frame above, and in 64 games of 6,000 frames, through the ends of games, new ones and new waves | |

**Predicted and not so:**

| | Predicted | Measured |
|---|---|---|
| The last line of a row that another follows | 49 | 48 |
| Vertical blank at its worst | 823 | 818. The fix in the next row took 6 cycles away, so 817 was expected. Where the last one is was not looked for |
| The first frame after a restart | not thought of | The rules for the ship, shot and bomb ran on it, so the first bomb came a frame early. `SwarmRules`, written from the design, found it |

Everything else in the first table was as predicted, to the cycle, and so were the overscan (305), RAM and the ROM (2,432 bytes to
the end of the tables).

**The ghost is real.** With `ENAM1` stored in the blank, Stella drew a second bomb on pixels 0 to 5 of that line, with the bomb at
pixel 96 to 100 and 128 to 132 and at none of five other places tried. So the rule for players, above, is a rule for missiles too. The ROM
that stores it on cycle 27 shows one bomb at all fifteen. Our emulator shows one in both, as predicted, so only a test
that reads the clock of that store can hold it: `swarm-reference.test.ts` does.

### Barriers

Risk 8, tried after the other seven, in a file of its own:
[`swarm-barriers.asm`](../examples/space-swarm/reference/swarm-barriers.asm), which is `swarm.asm` and what barriers add.
**These predictions were written and committed before it was first assembled.**

**Where they stand:** lines 148 to 155 of the swarm's space, so that a shot, which appears on lines 156 to 159, appears under them.

| | First pixel of each | As an authored x | Between them | Right half |
|---|---|---|---|---|
| 4 | 24, 56, 88, 120 | 21, 53, 85, 117 | 16 | mirrored |
| 3 | 36, 72, 108 | 33, 69, 105 | 20 | repeated |
| 2 | 48, 96 | 45, 93 | 32 | mirrored |
| 1 | 72 | 69 | | repeated |

Each set is centred on the screen. The other ways of spacing them were ruled out by the playfield. Repeated, `PF0`'s four blocks are
in the middle of the screen, and four barriers need a fifth store. Mirrored, `PF2` is the last thing drawn in the left half and the first
in the right, so a barrier in the middle would need it stored on the one cycle between, which our emulator does not model.

Predicted:

| | First estimate | Predicted |
|---|---|---|
| A line of a barrier, with the shot, the bomb and both halves | | **61 cycles** of 76, every line alike |
| Its stores end on | | `ENABL` 7, `ENAM1` 14, `COLUPF` 23, `PF1` 29, `PF2` 35, `PF1` again 41, `PF2` again 50 |
| How near they come to what they must not touch | | `PF2` again, at pixel 79, is the nearest: 7 pixels after the second barrier, 9 before the third |
| The line after them | | 39 cycles |
| RAM | 16 bytes | 17 more: 67, and 2 of stack |
| ROM | | about 330 bytes more for their lines, 190 for their rules and 96 of tables |
| The swarm's rows and drops | none lost, perhaps | **none lost**: in play the ship is placed by line 142 |
| Vertical blank | | about 25 cycles more in play, and about 110 on a frame that lands |
| Overscan, both hitting a barrier in one frame, each in the last place looked | | about 650 cycles, and about 790 for the last raider, a bomb on a barrier and a new wave: 11 lines of 30 |

**One right answer.** The shot moves 4 lines a frame and is 4 tall, and the bomb moves 3 at most and is as tall. So neither passes over a line
without touching it, and the first block met is the lowest row touched for the shot and the highest for the bomb. Two blocks beside each other are
met at once, and the left one goes. Found by looking where the thing is, in the barriers as they were drawn. So both can find the same block.
Nothing touches a barrier and a raider, or a barrier and the ship, in one frame: 4 clear lines or more are between them.

**On the frame that lands** the three lines that place the ship come as late as line 150, and cannot draw a barrier too. The 2 rows
of blocks they can reach have to go. They go for good, as if trampled: if only the picture left them out, they would come
back a frame later when the shot that clears the lowest row saves the game.

**Measured: they fit, and cost the swarm nothing.** No row, drop or line of it changed, and the shot has no gap.

| | Predicted | Measured |
|---|---|---|
| Every line and every store | 61, and 39 on the line after | the same, to the cycle |
| One to four barriers, blocks missing at random, the shot and the bomb at every x and every y beside them, the swarm at any height, landed ones among them | | 17,272 frames, none wrong |
| The same in Stella, and every other block and no two barriers alike | | 20 stills, none wrong |
| The block that goes, with the shot moving 4 and the bomb 3, close together in half of them | one answer | 34,544 frames as `SwarmRules` has it. In 2,478 both hit a block, and in 875 the same one |
| RAM | 67 | 67. Now 69, with the ship's art and colour |
| ROM | about 620 bytes more | 867 more to the end of the tables, alignment included: 3,299 of 4,096 |
| Vertical blank in play | about 25 more | 26 more: 844, done on the 17th line |
| On the frame that lands | about 110 more | 96 more: 912, about a line later |
| Overscan, two blocks | about 650 | **531**. Two that are both in the last place looked cannot be had at once |
| Overscan at its worst | about 790 | 796: 11 lines |

**Predicted and not so:** the first ROM got the trampling wrong in two ways. It took a count of plain lines above 127 for a negative
one, and so trampled a row under a swarm that was high up. And it tested the flags of the wrong instruction, so a frame
whose swarm had landed on the lowest line had 518 lines. The sweep of pictures and the games found both, and the count of cycles had not.

**What an author sees:** the shot is in the barriers' colour while it passes them (LANG-5), and on the frame that lands the top one or two rows of blocks are gone.

### The ship's art and colour from RAM

Asked for after everything above had been measured: a ship that is hit is drawn as another sprite in another colour while the game
stands still. So neither can be fixed in the code. **Predicted before the ROM was changed:**

| | Before | Predicted |
|---|---|---|
| The third line below the swarm, which sets the colour and now the art's pointer too | 31 cycles | 38: the colour is read from RAM (1) and the art's low byte is copied to `art0` (6) |
| A line of the ship, `lda (art0),y` and not `lda Cannon,y` | 29, and 44 on the last | 30, and 45 on the last; `GRP0` ends on 8 and not 7 |
| The two lines that place the ship, and every line above | | no change |
| RAM | 50 bytes, 67 with barriers | 2 more: the art's low byte and the colour. The pause needs a third, for its count |
| Vertical blank | | no change: whatever hits the ship writes them, in overscan |

`art0` is free once the last row is drawn, and its high byte is already the page that all art is on.

**Measured:** as predicted, 38, 30 and 45. And **one thing nobody had predicted**: the tens of the score are P0 too, and had been
white only because the ship was. They were drawn in the ship's colour. So `COLUP0` is set on the second line of the score, which is now 35 cycles and not 32.
Nothing moves, and the digits' strobes are where they were. Held in Stella with the blast in a third of the 79 stills.

## What is still unmeasured

Carried forward. Nothing in this list may be treated as zero.

- **Mid-line `RESPx` multiplexing.** Separation, reload budget, exact-clock requirements.
  Marked in the catalog as `copies: 'repositioned'`.
- **The HMOVE comb's visual extent.** Our TIA model does not render the 8-pixel blank the
  comb puts on the following line; the comb line in `repositionLines` is measured as a *line cost*, which
  is what the ledger needs, but the picture is unverified. Stella is the check.
- ~~**`DEFAULT_STACK_RESERVED`.**~~ MEASURED, 2026-09-04: two bytes, one `jsr` level. See
  [How deep the call chain actually goes](#how-deep-the-call-chain-actually-goes).
- ~~**The 6532 timer's T.**~~ MEASURED, 2026-08-17, re-read 2026-09-07: T = 37 against
  Stella. It was recorded as pending here for three weeks after the fact. See
  [Not a guess, and never was](#not-a-guess-and-never-was-tim64ts-t). The frame driver still
  counts WSYNCs, for a reason that does not depend on this.
- **Collisions in vertical blank.** Stella 7.0c latches none and our emulator does. Which is a console's was not looked up.
  See [Found beside it](#found-beside-it-a-collision-in-vertical-blank).
- **Strobes inside horizontal blank.** The golden format stores the pixel, so the comparator's
  new `exact` rule compares two RESPx strobes at different clocks inside blank as equal -- both
  are pixel -1. Coarse positioning happens in the visible region, so nothing in this repo hits
  it, but whether an in-blank clock difference moves an object is untested. Recording the
  colour clock in the golden format is the fix, and it changes the file format.
- ~~**How far a second positioning call displaces the first object.**~~ MEASURED, 2026-11-21:
  22 pixels left when the first object's authored `x mod 15` is 0, 23 when it is 1, and not at
  all otherwise. Fourteen landings, each one Stella capture, plus ten earlier readings the rule
  predicts without having been fitted to them. The 60-colour-clock band transition was
  measured on 2026-12-14 (22 left at `x mod 15 == 0` only), and the remedy at all fifteen
  residues for both gaps. See
  [A second positioning call displaces the
  first object by 22 or 23
  pixels](#a-second-positioning-call-displaces-the-first-object-by-22-or-23-pixels).
- **WHY it displaces.** `unknown`. PREVENTED since 2026-12-14: the compiler separates
  consecutive positioning calls, so no emitted ROM contains the sequence. Our emulator still
  does not reproduce the effect, and whether it should is open. It matters for ROM recovery,
  where someone else's kernel may contain the sequence, and not for anything this compiler
  emits.
- **Other code whose EXACT cycle count sets a beam position.** `PosObjectX`'s divide loop is
  the one found, and `align 16` now fixes its placement (see [A taken branch across a page put
  every tank 12 to 15 pixels
  right](#a-taken-branch-across-a-page-put-every-tank-12-to-15-pixels-right)). Static budgets
  are not exposed in the same way: `cycles.ts` charges every branch as taken and
  page-crossing. A future routine that positions by counting cycles needs the same placement
  guarantee, and nothing yet checks for one automatically.
- **Per-object LINE cost differences.** Ball, missile and player all cost 2 lines through
  `PosObjectX`; no fixture has tried to make them differ. Their landing PIXELS were measured on
  2026-09-27 and do differ -- the player by one -- see
  [A missile and the ball land two pixels right](#a-missile-and-the-ball-land-two-pixels-right-of-their-authored-x).
- **Two-line kernels with VDEL**, rally's option (c). Our emulator throws on an enabling
  VDELxx write, so nothing here has measured one. A full-resolution two-line paddle needs it.
- ~~**Whether a hand kernel's spare cycles survive emission.**~~ MEASURED, 2026-12-17 (rally
  phase C): the compiler's `two-sprite-ball-field` loop reads **74** cycles on every line but
  the last (73) from the trace of a static build, the same as the hand kernel, and its field
  band matches `examples/rally/reference/field.asm` in all six cases. Held by
  `rally-field-emitted.test.ts`, which goes red under one `nop` in the loop.
- **Our TIA model's systematic errors.** Increment 5b's static build reproduces golden frame 0's
  visible region record for record -- but the golden was recorded from *this* emulator, so an
  error shared by the model and the golden (playfield bit order, REF mirroring, sprite column
  placement) is inherited by both sides and compares equal. Record equality cannot see it; only
  a second implementation or a human eye can. That is the reason `docs/testing.md` calls a
  Stella run a compatibility check rather than a formality, and `scripts/stella.sh` exists.
