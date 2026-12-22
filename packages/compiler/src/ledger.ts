/**
 * The line ledger: every visible scanline belongs to exactly one row group.
 *
 * This is a HARD GATE. If the row groups do not sum to exactly the target's
 * visible budget, the build fails with a diagnostic naming the shortfall. A
 * compiler that silently emits 191 or 193 produces the defect class step 2
 * found in the reference kernel itself -- two errors that cancelled in the
 * frame total and survived five rounds of visual verification.
 */

import { type Diagnostic, P1Error } from '@player1dsl/parser';
import { NTSC_FIRST_VISIBLE_LINE, NTSC_VISIBLE_LINES } from '@player1dsl/runtime';
import type { LayoutIr, LineSource, RowGroup, RowGroupKind } from './layout.ts';

/**
 * Re-exported, not redeclared.
 *
 * The frame driver counts these same numbers out in WSYNCs, so a second copy
 * here would be two places to disagree -- and the disagreement would be a
 * ledger that balances at 192 over a ROM that emits 191. The ledger exists to
 * catch exactly that, so it must not be the thing that causes it.
 */
export { NTSC_FIRST_VISIBLE_LINE, NTSC_VISIBLE_LINES };

export interface LedgerRow {
  readonly band: string;
  readonly kind: RowGroupKind;
  readonly template: string | null;
  readonly lines: number;
  /** Frame-absolute, so it can be compared against a trace directly. */
  readonly firstLine: number;
  readonly lastLine: number;
  readonly source: LineSource;
  readonly note: string;
  /** The lane's index, copied from a `lane` or `lane-boundary` row group. */
  readonly lane?: number;
}

export interface Ledger {
  readonly rows: readonly LedgerRow[];
  readonly total: number;
  readonly visibleLines: number;
  readonly firstVisibleLine: number;
}

/** The lanes block's own span, which layout() gives its lane-entry row group. */
function laneBlockSpan(groups: readonly RowGroup[]): RowGroup['span'] {
  const entry = groups.find((g) => g.kind === 'lane-entry');
  if (!entry) throw new Error('internal: shared lanes with no lane-entry row group');
  return entry.span;
}

/**
 * Lanes without a height share what the rest of the frame leaves: each gets
 * the same whole number of lines, and the spare ones go to the LAST unsized
 * lane, wherever it is (the design's "Lane heights"). Null when no lane is
 * unsized.
 *
 * E504 when nothing is left, and E515 ("more lanes than fit") when the share
 * is shorter than the tallest art any of them draws plus the blank row below
 * it. An authored lane too short for its art is E516, in `checkLayout`.
 */
function sharedLanes(
  groups: readonly RowGroup[],
  fixed: number,
): { readonly lines: ReadonlyMap<RowGroup, number> } | null {
  const lanes = groups.filter((g) => g.lines === 'shared');
  const last = lanes.at(-1);
  if (!last) return null;
  const left = NTSC_VISIBLE_LINES - fixed;
  if (left <= 0) {
    throw new P1Error([
      {
        code: 'E504',
        message:
          `lanes block "${last.band}" has ${left} scanlines left for its ${lanes.length} unsized ` +
          `lanes after the other row groups take ${fixed} of ${NTSC_VISIBLE_LINES}`,
        span: last.span,
        hint: "reduce a lane height, or the HUD's if the scene has one",
      },
    ]);
  }
  const share = Math.floor(left / lanes.length);
  const need = Math.max(...lanes.map((g) => g.minLines ?? 0));
  if (share < need) {
    throw new P1Error([
      {
        code: 'E515',
        message:
          `lanes block "${last.band}" has ${left} lines left for ${lanes.length} lanes: ` +
          `${share} each, and its art needs ${need}`,
        // At the lanes block: no one lane is at fault when the share is short.
        span: laneBlockSpan(groups),
        hint:
          'a lane needs its tallest art plus one blank row below it. Use fewer lanes, ' +
          'shorter art, or, if the scene has a HUD, a shorter one; or give some lanes a height.',
      },
    ]);
  }
  const lines = new Map(lanes.map((g) => [g, share] as const));
  lines.set(last, left - share * (lanes.length - 1));
  return { lines };
}

export function buildLedger(ir: LayoutIr): Ledger {
  const groups = ir.rowGroups;
  const remainders = groups.filter((g) => g.lines === 'remainder');
  const diagnostics: Diagnostic[] = [];

  // A ledger with no row groups is a scene with no bands, which the checker
  // rejects long before here. Fail loudly rather than reaching for a `!` that
  // Biome forbids and that would hide the case if it ever became reachable.
  const firstSpan = groups[0]?.span;
  if (!firstSpan) throw new Error('buildLedger was given a layout with no row groups');

  if (remainders.length > 1) {
    for (const group of remainders.slice(1)) {
      diagnostics.push({
        code: 'E502',
        message: `band "${group.band}" also takes the remaining lines, but "${remainders[0]?.band}" already does`,
        span: group.span,
        hint: 'give all but one band an explicit height',
      });
    }
    throw new P1Error(diagnostics);
  }

  const fixed = groups.reduce((sum, g) => sum + (typeof g.lines === 'number' ? g.lines : 0), 0);
  const remainder = remainders[0];
  const shared = sharedLanes(groups, fixed);

  if (!remainder && !shared && fixed !== NTSC_VISIBLE_LINES) {
    const last = groups.at(-1);
    throw new P1Error([
      {
        code: 'E503',
        message:
          `the visible region is ${fixed} scanlines, but NTSC has exactly ${NTSC_VISIBLE_LINES}: ` +
          `${fixed > NTSC_VISIBLE_LINES ? `${fixed - NTSC_VISIBLE_LINES} too many` : `${NTSC_VISIBLE_LINES - fixed} short`}`,
        span: last?.span ?? firstSpan,
        hint:
          'change a band height, or leave one band without a height so it takes ' +
          'whatever the others leave. Band transitions and template entry lines ' +
          'are charged too -- run `p1 check` to see the full ledger.',
      },
    ]);
  }

  const solved = remainder ? NTSC_VISIBLE_LINES - fixed : 0;
  if (remainder && solved <= 0) {
    throw new P1Error([
      {
        code: 'E504',
        message:
          `band "${remainder.band}" has ${solved} scanlines left after the other row groups ` +
          `take ${fixed} of ${NTSC_VISIBLE_LINES}`,
        span: remainder.span,
        hint: 'reduce another band height, or the playfield border thickness',
      },
    ]);
  }

  const rows: LedgerRow[] = [];
  let line = NTSC_FIRST_VISIBLE_LINE;
  for (const group of groups) {
    const lines =
      group.lines === 'remainder'
        ? solved
        : group.lines === 'shared'
          ? (shared?.lines.get(group) ?? 0)
          : group.lines;
    rows.push({
      band: group.band,
      kind: group.kind,
      template: group.template,
      lines,
      firstLine: line,
      lastLine: line + lines - 1,
      source: group.source,
      note: group.note,
      ...(group.lane === undefined ? {} : { lane: group.lane }),
    });
    line += lines;
  }

  const total = rows.reduce((sum, row) => sum + row.lines, 0);

  // Belt and braces: the arithmetic above cannot produce a wrong total, but
  // this gate is the one thing standing between a bug here and a silently
  // short frame, so it asserts rather than trusts.
  if (total !== NTSC_VISIBLE_LINES) {
    throw new P1Error([
      {
        code: 'E503',
        message: `the ledger sums to ${total}, not ${NTSC_VISIBLE_LINES}`,
        span: firstSpan,
      },
    ]);
  }

  return {
    rows,
    total,
    visibleLines: NTSC_VISIBLE_LINES,
    firstVisibleLine: NTSC_FIRST_VISIBLE_LINE,
  };
}

/** The ledger as a table, for `p1 check`. */
export function formatLedger(ledger: Ledger): string {
  const header = ['band', 'kind', 'lines', 'frame lines', 'from', 'note'];
  const body = ledger.rows.map((row) => [
    row.band,
    row.kind,
    String(row.lines),
    `${row.firstLine}-${row.lastLine}`,
    row.source,
    row.note,
  ]);
  const widths = header.map((_, i) =>
    Math.max(header[i]?.length ?? 0, ...body.map((cells) => cells[i]?.length ?? 0)),
  );
  const render = (cells: readonly string[]) =>
    cells
      .map((cell, i) => cell.padEnd(widths[i] ?? 0))
      .join('  ')
      .trimEnd();

  return [
    render(header),
    render(widths.map((w) => '-'.repeat(w))),
    ...body.map(render),
    '',
    `${ledger.total} of ${ledger.visibleLines} visible scanlines`,
  ].join('\n');
}
