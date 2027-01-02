import { readFileSync } from 'node:fs';
import { build, check } from '@player1dsl/compiler';
import { P1Error, parse } from '@player1dsl/parser';
import { DIGIT_FONT, NTSC_VBLANK_LINES, positionLines } from '@player1dsl/runtime';
import { describe, expect, it } from 'vitest';
import { SILENT_TANK } from '../../compiler/test/support/silent.ts';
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

/** Silent, for the scenes here that take its rules out. */
const SOURCE = SILENT_TANK;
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

/**
 * NINE scores, one per band, over a field with ONE tank, so the only object
 * any band binds is P0.
 *
 * That makes vertical-blank positioning positionLines(1) = 2 rather than
 * tank-arena's 5, which is what leaves room for a rule count where positioning
 * and rules fit and only the glyph lines do not.
 *
 * CHANGED 2026-12-17, rally phase C. This was one first-band score and eight
 * more in four later bands of two, over both tanks. Phase C places an object
 * that no earlier band draws in vertical blank (design decision 3), so P1 --
 * drawn first by the second band -- moved from that band's boundary into
 * vertical blank, positioning became positionLines(2) = 5, and the flip this
 * test pins stopped being constructible from whole rules (37 is not below 37).
 * Binding only P0 restores the scene's point under the new rule.
 *
 * CHANGED 2026-12-19. The tank was left at tank-arena's y 120, far above what
 * the nine bands leave of the field, so it was never on screen: E513 now.
 */
function oneFirstBandScore(): string {
  const p1 = '    score p1 at (92, 2) digits 1 start 5 color hud\n';
  const tank1 = '    actor tank1 uses tank at (110, 60) color blue controls joystick2\n';
  const move1 = '  tank1 moves with joystick2 speed 1 within field\n';
  const tank0At = 'at (40, 120)';
  const text = base();
  for (const line of [p1, tank1, move1, tank0At]) {
    expect(text, 'the substitution found nothing').toContain(line);
  }
  const later = (
    [
      ['p1', 20, 1],
      ['p2', 50, 2],
      ['p3', 30, 3],
      ['p4', 70, 4],
      ['p5', 40, 5],
      ['p6', 100, 6],
      ['p7', 80, 7],
      ['p8', 110, 8],
    ] as const
  )
    .map(
      ([n, x, start], i) =>
        `  band hud${i + 2} height 12:\n` +
        `    score ${n} at (${x}, 2) digits 1 start ${start} color hud\n\n`,
    )
    .join('');
  return text
    .replace(p1, '')
    .replace(tank1, '')
    .replace(move1, '')
    .replace(tank0At, 'at (40, 20)')
    .replace(/\nwhen tank0 hits tank1:[\s\S]*$/, '\n')
    .replace('\nevery frame:', `\n${later}every frame:`);
}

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
   * The glyph lines are charged where E705 can see them, and they DECIDE it.
   *
   * CORRECTED 2026-12-17. The merge of main earlier that day weakened this to a
   * check on the diagnostic's text, saying the flip "is not constructible from
   * whole rules" once positioning went to 3n - 1. Review disproved that: it
   * holds only when the first band positions TWO objects (5 lines). With ONE
   * first-band score positioning costs positionLines(1) = 2, and nine scores
   * need three glyph lines, so a rule count exists where positioning and rules
   * fit and the glyph lines alone push the frame over. The weakened version
   * survived deleting `+ glyphScanlines` from E705's comparison; this one fails
   * under it, because the internal error comes back.
   *
   * The boundary is found, not pinned: the smallest rule count refused, read
   * back through the diagnostic's own accounting.
   */
  it('refuses through the glyph lines alone a frame that positioning and rules still fit', () => {
    const scene = oneFirstBandScore();
    let extra = 0;
    let refusal: unknown;
    for (; extra <= 12; extra++) {
      try {
        compile(withMoreRules(scene, extra));
      } catch (e) {
        refusal = e;
        break;
      }
    }
    // An internal error here, rather than a diagnostic, is the defect guarded.
    expect(refusal, 'no rule count up to 12 was refused').toBeInstanceOf(P1Error);
    const diagnostic = (refusal as P1Error).diagnostics[0];
    expect(diagnostic?.code).toBe('E705');
    const counts =
      /need (\d+) scanlines on top of positioning's (\d+) and the score glyph pointers' (\d+)/.exec(
        diagnostic?.message ?? '',
      );
    expect(counts, diagnostic?.message).not.toBeNull();
    const [rules, positioning, glyphs] = (counts ?? []).slice(1).map(Number) as [
      number,
      number,
      number,
    ];

    expect(positioning).toBe(positionLines(1));
    expect(glyphs).toBeGreaterThan(0);
    // Positioning and rules alone fit; only the glyph lines refuse the frame.
    expect(positioning + rules).toBeLessThan(NTSC_VBLANK_LINES);
    expect(positioning + rules + glyphs).toBeGreaterThanOrEqual(NTSC_VBLANK_LINES);
    // One rule fewer is a whole frame, not a diagnostic and not 263 lines.
    expect(frameLengths(compile(withMoreRules(scene, extra - 1)).rom)).toEqual([
      262, 262, 262, 262,
    ]);
  });
});
