import { readFileSync } from 'node:fs';
import { build, check } from '@player1dsl/compiler';
import { P1Error, parse } from '@player1dsl/parser';
import { DIGIT_FONT } from '@player1dsl/runtime';
import { describe, expect, it } from 'vitest';
import { Machine } from '../src/index.ts';

/**
 * Scores in a band after the first, and what a third score costs vertical blank.
 *
 * Two defects, landed together because fixing the first alone ships a long
 * frame (docs/session-logs/2026-12-14.md):
 *
 *   1. A score in any later band crashed the ASSEMBLER. The visible transition
 *      built every holder's operand as `<holder>_x`, and a score's holder is
 *      `score <name>`, so it emitted `lda score p2_x`. Under that, the glyph
 *      band numbered its pointers within the band, so a second score band would
 *      have drawn the first band's digits.
 *   2. With that fixed, a third score builds -- and the glyph-pointer block,
 *      which has no WSYNC of its own, overran the one vertical-blank line it
 *      shares with the first positioning call. MEASURED: 263 lines for three
 *      and for four scores, static and with rules.
 */

const SOURCE = 'examples/tank-arena/tank-arena.p1';
const base = () => readFileSync(SOURCE, 'utf8');

/** tank-arena with a second score band under the field, holding `names`. */
function withSecondHud(names: readonly [string, number, number][]): string {
  const scores = names
    .map(([name, x, start]) => `    score ${name} at (${x}, 2) digits 1 start ${start} color hud\n`)
    .join('');
  return base().replace('\nevery frame:', `\n  band hud2 height 12:\n${scores}\nevery frame:`);
}

// x values the first band does NOT use (it has 60 and 92), so an x taken from
// the wrong score cannot land where the right one would.
const threeScores = () => withSecondHud([['p2', 70, 7]]);
const fourScores = () =>
  withSecondHud([
    ['p2', 70, 7],
    ['p3', 100, 8],
  ]);

/** `extra` more movement rules, each spending four vertical-blank lines. */
function withMoreRules(text: string, extra: number): string {
  const rule = '  tank0 moves with joystick1 speed 1 within field\n';
  return text.replace('every frame:', `every frame:\n${rule.repeat(extra)}`);
}

const compile = (text: string, isStatic = false) =>
  build(check(parse(text, SOURCE)), { static: isStatic });

/** Scanlines of each of `count` frames after the first, which starts at reset. */
function frameLengths(rom: Uint8Array, count = 4): number[] {
  const machine = new Machine(rom);
  machine.runFrame();
  return Array.from({ length: count }, () => machine.runFrame().scanlines);
}

describe('a score in a band after the first', () => {
  /**
   * The crash. `undefined symbol "score"` from the assembler, which is an
   * internal error, not a diagnostic, and not a ROM.
   *
   * The x is pinned as well as the build: the objects end the frame where the
   * LAST band put them, and an authored x renders at x + 3.
   */
  it('builds, and positions each score at its own declared x', () => {
    const endOfFrame = (text: string) => {
      const machine = new Machine(compile(text).rom);
      machine.runFrame();
      machine.runFrame();
      return machine.tia.objects;
    };
    expect(endOfFrame(threeScores()).p0).toBe(73);
    const four = endOfFrame(fourScores());
    expect({ p0: four.p0, p1: four.p1 }).toEqual({ p0: 73, p1: 103 });
  });

  /**
   * The second band draws through ITS pointers. Numbered within the band, the
   * hud2 glyphs read `digit0Ptr` and `digit1Ptr` -- the first band's -- and
   * drew 3 and 5 where the source says 7 and 8.
   */
  it("draws the second band's digits, not the first band's", () => {
    const { rom, ledger } = compile(fourScores());
    const row = ledger.rows.find((r) => r.band === 'hud2' && r.kind === 'glyphs');
    expect(row).toBeDefined();
    if (!row) return;

    // Ledger lines are frame lines, the same numbering the trace uses.
    const machine = new Machine(rom);
    machine.runFrame();
    const writes = machine.runFrame({ trace: true }).writes ?? [];
    const inBand = (register: number) =>
      writes
        .filter(
          (w) =>
            w.register === register &&
            w.line >= row.firstLine &&
            w.line <= row.lastLine &&
            w.value !== 0,
        )
        .map((w) => w.value);

    // Extracted data must actually have been found before comparing: an empty
    // list would also "not equal" the first band's glyph.
    expect(inBand(0x1b)).toEqual(DIGIT_FONT[7]);
    expect(inBand(0x1c)).toEqual(DIGIT_FONT[8]);
  });
});

describe('a third score in vertical blank', () => {
  /**
   * 263 before the lining, all four cases, measured. The static build has no
   * rule to end a line first, so the block also shares the VSYNC write's line;
   * the ruled one starts fresh after the last movement rule's WSYNC. Both
   * overran, so both are pinned.
   */
  for (const [name, text] of [
    ['three', threeScores],
    ['four', fourScores],
  ] as const) {
    for (const isStatic of [true, false]) {
      it(`holds every frame to 262 lines with ${name} scores, ${isStatic ? 'static' : 'with rules'}`, () => {
        expect(frameLengths(compile(text(), isStatic).rom)).toEqual([262, 262, 262, 262]);
      });
    }
  }

  /**
   * The line the lining adds is charged where E705 can see it.
   *
   * RECALIBRATED 2026-12-14, when vertical-blank positioning went from 2n to
   * 3n - 1 lines (one `sta WSYNC` between calls, so the first call's object is
   * not displaced). Before, six more rules left two scores exactly at E705's
   * limit, so the third and fourth scores' line alone tipped the scene over.
   * With positioning at 5 and movement rules in four-line steps, no rule count
   * puts a scene exactly at the limit, so that flip is not constructible from
   * whole rules any more. What stays assertable is the accounting itself: at
   * the first count E705 refuses, the four-score scene's diagnostic charges the
   * glyph pointers' line and the two-score scene's does not.
   *
   * Uncharged, the frame driver found no line left for its own final WSYNC and
   * threw an internal error instead of a diagnostic.
   */
  it('counts the glyph line against vertical blank, with a diagnostic when it does not fit', () => {
    expect(() => compile(withMoreRules(base(), 5))).not.toThrow();

    const refusal = (text: string): unknown => {
      try {
        compile(text);
      } catch (e) {
        return e;
      }
      return undefined;
    };
    const two = refusal(withMoreRules(base(), 6));
    const four = refusal(withMoreRules(fourScores(), 6));
    for (const error of [two, four]) {
      expect(error).toBeInstanceOf(P1Error);
      expect((error as P1Error).diagnostics[0]?.code).toBe('E705');
    }
    expect((two as P1Error).diagnostics[0]?.message).not.toMatch(/glyph pointers/);
    expect((four as P1Error).diagnostics[0]?.message).toMatch(/glyph pointers' 1/);
  });

  it('still builds a 262-line frame one rule short of that', () => {
    expect(frameLengths(compile(withMoreRules(fourScores(), 5)).rom)).toEqual([262, 262, 262, 262]);
  });
});
