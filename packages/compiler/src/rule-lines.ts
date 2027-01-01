import { type Diagnostic, P1Error } from '@player1dsl/parser';
import { CPU_CYCLES_PER_SCANLINE, fragmentCosts } from '@player1dsl/runtime';
import type { RamMap } from './ram.ts';

/** The two blanked regions rules run in, as diagnostics name them. */
export type Region = 'vertical-blank' | 'overscan';

/**
 * Scanlines a block of emitted rule code spends -- and the gate that makes the
 * question answerable at all.
 *
 * A WSYNC aligns the END of a fragment to a line boundary. It does NOT fix how
 * many boundaries the code crossed getting there: a fragment whose worst path
 * is 84 cycles and whose best is 30 spends two lines on one branch and one on
 * the other. So "one fragment, one line" -- which the frame driver's whole
 * WSYNC count rests on -- is true only while every fragment fits inside 76
 * cycles, and E706 is what makes it true rather than hoped for.
 *
 * MEASURED, and the first attempt was wrong. Charging `ceil(worst / 76)` lines
 * instead of refusing was tried first, on the theory that a long rule simply
 * costs more lines. It produced 261-line frames: the short branch really did
 * take one line, so the frame came out a line SHORT wherever contact did not
 * happen. A cost that depends on the input cannot be charged, only refused.
 *
 * The remainder is asserted rather than ignored. Rule blocks end on a WSYNC by
 * construction, so a non-zero remainder means the lowerer emitted a trailing
 * fragment whose cycles land on a line this function cannot see -- and silently
 * dropping them is the assumed zero the ledger exists to prevent.
 */
export function ruleLines(rules: readonly string[], ram: RamMap, region: Region): number {
  const costs = fragmentCosts(rules, { zeroPage: new Set(ram.slots.keys()) });
  if (costs.remainder !== 0) {
    throw new Error(
      `${region} rules end with ${costs.remainder} cycles after the last WSYNC. Every ` +
        'rule fragment must end on one, or its cost lands on a line nothing charged.',
    );
  }

  const over = costs.fragments.filter((f) => f.cycles > CPU_CYCLES_PER_SCANLINE);
  if (over.length > 0) {
    const worst = Math.max(...over.map((f) => f.cycles));
    throw new P1Error([
      {
        code: 'E706',
        message:
          `a ${region} rule runs ${worst} cycles between WSYNCs, and a scanline is only ` +
          `${CPU_CYCLES_PER_SCANLINE} -- so it spends two lines when its branch is taken ` +
          'and one when it is not',
        span: { file: '<budget>', offset: 0, length: 0, line: 1, column: 1 },
        hint:
          'a frame whose length depends on the input is what the line ledger exists to ' +
          'prevent. Split the rule: each `when` and each movement rule gets its own ' +
          'scanline, so fewer actions in one of them is the fix.',
      } satisfies Diagnostic,
    ]);
  }

  // Provably the line count now: every fragment fits in one line, on every
  // branch, so the count IS the number of WSYNCs the frame driver will see.
  return costs.fragments.length;
}

/**
 * The WSYNC that gives a region's rules a fresh line, or nothing when the first
 * fits on the line `before` is already on.
 *
 * Both blanked regions open partway through a line: vertical blank after the end
 * of vertical sync, overscan after the end of the picture, and each arm of a
 * game that can end after the test that chose it as well. Until 2026-12-31
 * nothing costed the two together in overscan, where rally's first rule could be
 * 76 cycles long after 16 cycles of `before` and the frame was 263 lines each
 * time the puck met paddle 0; nor, until 2027-01-01, in vertical blank.
 *
 * A second line is always enough for a game that builds: `ruleLines` refuses a
 * rule that does not fit a line by itself (E706). Chosen here from the worst
 * case, so the frame's length cannot depend on a contact. The caller charges
 * the line.
 */
export function openingLineBreak(
  before: readonly string[],
  rules: readonly string[],
  zeroPage: ReadonlySet<string>,
): string[] {
  const first = (code: readonly string[]) =>
    fragmentCosts(code, { zeroPage }).fragments[0]?.cycles ?? 0;
  if (first([...before, ...rules]) <= CPU_CYCLES_PER_SCANLINE) return [];
  const wsync = '    sta WSYNC               ; the first rule would overrun this line';
  const cycles = first([...before, wsync]);
  if (cycles > CPU_CYCLES_PER_SCANLINE) {
    throw new Error(
      `the code before a region's rules runs ${cycles} cycles, more than a line holds`,
    );
  }
  return [wsync];
}
