import { readFileSync } from 'node:fs';
import { P1Error, parse } from '@player1dsl/parser';
import { describe, expect, it } from 'vitest';
import { check } from '../src/check.ts';
import { layout } from '../src/layout.ts';
import { buildLedger, formatLedger, NTSC_VISIBLE_LINES } from '../src/ledger.ts';
import { DESIGN, edit, REFERENCE, read, resize } from './support/lane-scenes.ts';

const SOURCE = 'examples/tank-arena/tank-arena.p1';

function ledgerFor(source: string) {
  return buildLedger(layout(check(parse(source, SOURCE)).scene));
}

function tankArenaSource(): string {
  return readFileSync(SOURCE, 'utf8');
}

describe('the line ledger', () => {
  // THE assertion this increment exists for. The source states a HUD height of
  // 12 and a border thickness of 8 and nothing else; 157 is derived from
  // 192 - 12 - 6 - 8 - 1 - 8. The reference kernel's FIELD_LINES is 157.
  // It was 158 until 2026-12-14, when the band transition grew from 5 lines to
  // 6 to keep the second positioning call off the first call's HMOVE line.
  //
  // This test alone cannot falsify the ledger -- it asserts that the compiler
  // computes what the compiler computes. Increment 5b builds a ROM from it and
  // runs it, which can. See the plan's note on why 5b exists.
  it('derives 157 field lines from a HUD height and a border thickness', () => {
    const rows = ledgerFor(tankArenaSource()).rows;
    const loop = rows.find((r) => r.kind === 'loop');
    expect(loop, 'the ledger has no loop row').toBeDefined();
    expect(loop?.lines).toBe(157);
  });

  it('sums to exactly the visible budget', () => {
    const ledger = ledgerFor(tankArenaSource());
    expect(ledger.total).toBe(NTSC_VISIBLE_LINES);
    expect(ledger.total).toBe(192);
  });

  // The frame lines below are READ FROM tests/goldens/tank-arena.trace, frame 0,
  // not predicted. If this test and the golden ever disagree, the golden is the
  // record of what the hardware did.
  it('places every row group on the frame lines the reference kernel uses', () => {
    const rows = ledgerFor(tankArenaSource()).rows;
    expect(rows.map((r) => [r.kind, r.firstLine, r.lastLine])).toEqual([
      ['glyphs', 40, 51],
      ['transition', 52, 57],
      ['run', 58, 65],
      ['entry', 66, 66],
      ['loop', 67, 223],
      ['run', 224, 231],
    ]);
  });
});

describe('the ledger gate', () => {
  // testing.md 1: a gate that has never rejected anything is not known to work.
  // Both directions, because a short frame and a long frame read differently to
  // whoever has to fix the scene.
  function withHudHeight(height: number): string {
    const source = tankArenaSource().replace('band hud height 12:', `band hud height ${height}:`);
    expect(source, 'the substitution found nothing').toContain(`height ${height}`);
    return source;
  }

  it('accepts the balanced scene', () => {
    expect(() => ledgerFor(withHudHeight(12))).not.toThrow();
  });

  // A remainder band absorbs any HUD height, so an UNBALANCED scene needs a
  // band that cannot absorb it. Give the field an explicit height too.
  function bothBandsFixed(fieldHeight: number): string {
    const source = tankArenaSource().replace('band field:', `band field height ${fieldHeight}:`);
    expect(source, 'the substitution found nothing').toContain('band field height');
    return source;
  }

  // The field height at which the frame balances: 192 - 12 - 6 - 8 - 1 - 8.
  // Named, and asserted to balance, because the two tests below are only "one
  // short" and "one long" relative to it -- when the transition grew a line on
  // 2026-12-14, the old "short" field of 157 silently became the balanced one.
  const BALANCED_FIELD = 157;

  it('accepts the field height that balances the frame', () => {
    expect(() => ledgerFor(bothBandsFixed(BALANCED_FIELD))).not.toThrow();
  });

  it('rejects a frame that is one line short', () => {
    expect(() => ledgerFor(bothBandsFixed(BALANCED_FIELD - 1))).toThrow(/E503/);
    expect(() => ledgerFor(bothBandsFixed(BALANCED_FIELD - 1))).toThrow(/191/);
  });

  it('rejects a frame that is one line long', () => {
    expect(() => ledgerFor(bothBandsFixed(BALANCED_FIELD + 1))).toThrow(/E503/);
    expect(() => ledgerFor(bothBandsFixed(BALANCED_FIELD + 1))).toThrow(/193/);
  });

  // MEASURED, not predicted: replacing the primary E503 branch with `if (false)`
  // turns exactly ONE test red -- this one. The other two still pass, because the
  // belt-and-braces total check at the end of buildLedger catches the same
  // imbalance and its message happens to contain both "E503" and the wrong total.
  //
  // That is worth knowing rather than papering over. There really are two gates,
  // and what the primary one uniquely provides is not detection but an ACTIONABLE
  // diagnostic: which direction to move and by how much. This test is the only
  // thing covering that, so it is the only one that can notice the primary gate
  // going missing.
  it('names the shortfall so the author knows which way to move', () => {
    expect(() => ledgerFor(bothBandsFixed(BALANCED_FIELD - 1))).toThrow(/1 short/);
    expect(() => ledgerFor(bothBandsFixed(BALANCED_FIELD + 1))).toThrow(/1 too many/);

    // The hint is on the diagnostic, not in Error.message, so `toThrow` cannot
    // see it. Read it where it lives -- an unhelpful hint is a real defect and
    // this is the only place that would notice one.
    try {
      ledgerFor(bothBandsFixed(BALANCED_FIELD - 1));
      expect.unreachable('the gate did not fire');
    } catch (error) {
      expect(error).toBeInstanceOf(P1Error);
      const [diagnostic] = (error as P1Error).diagnostics;
      expect(diagnostic?.code).toBe('E503');
      expect(diagnostic?.hint).toMatch(/leave one band without a height/);
    }
  });
});

describe('formatLedger', () => {
  it('renders every row with its line span and where its count came from', () => {
    const text = formatLedger(ledgerFor(tankArenaSource()));
    expect(text).toContain('157');
    expect(text).toContain('solved');
    expect(text).toContain('192');
  });
});

/**
 * Lane crossing, phase C: a lanes block's lines. The HUD, then three lines
 * after it, then each lane, with two boundary lines before every lane that has
 * traffic. Lanes without a height share what is left equally, and the spare
 * lines go to the last of them. Predicted in the phase C plan, "The reference
 * frame, derived"; rows are frame lines, visible + 40.
 */
describe('the line ledger for lanes', () => {
  const lanesLedger = (text: string) => {
    const game = check(parse(text, 'lanes.p1'));
    return buildLedger(layout(game.scene, game.sprites));
  };
  const rowsOf = (text: string) =>
    lanesLedger(text).rows.map((r) => [r.kind, r.lane ?? null, r.lines, r.firstLine]);

  it('lays out the reference .p1 as its frame table', () => {
    expect(rowsOf(read(REFERENCE))).toEqual([
      ['glyphs', null, 12, 40],
      ['lane-entry', null, 3, 52],
      ['lane', 0, 17, 55],
      ['lane-boundary', 1, 2, 72],
      ['lane', 1, 17, 74],
      ['lane-boundary', 2, 2, 91],
      ['lane', 2, 17, 93],
      ['lane-boundary', 3, 2, 110],
      ['lane', 3, 17, 112],
      ['lane', 4, 17, 129],
      ['lane-boundary', 5, 2, 146],
      ['lane', 5, 17, 148],
      ['lane-boundary', 6, 2, 165],
      ['lane', 6, 17, 167],
      ['lane-boundary', 7, 2, 184],
      ['lane', 7, 9, 186],
      ['lane-boundary', 8, 2, 195],
      ['lane', 8, 17, 197],
      ['lane', 9, 18, 214],
    ]);
    expect(lanesLedger(read(REFERENCE)).total).toBe(NTSC_VISIBLE_LINES);
  });

  it("shares 161 lines among the design's 10 lanes: 16 each, 17 for the start", () => {
    const lanes = lanesLedger(read(DESIGN)).rows.filter((r) => r.kind === 'lane');
    expect(lanes.map((r) => r.lines)).toEqual([16, 16, 16, 16, 16, 16, 16, 16, 16, 17]);
    expect(lanes.reduce((sum, r) => sum + r.lines, 0)).toBe(161);
  });

  // Review Focus 1: the spare lines go to the last UNSIZED lane, which here is
  // lane 8, not the start at the bottom. 12 + 3 + 7 * 2 + 20 = 49 fixed, so 143
  // lines are left for 9 lanes: 15 each, and 8 spare.
  it('gives the spare lines to the last unsized lane, not the bottom one', () => {
    const uneven = edit(
      edit(read(REFERENCE), 'lane start color grass', 'lane start height 20 color grass'),
      'lane height 9 color tarmac with car at 120',
      'lane color tarmac with car at 120',
    );
    const lanes = lanesLedger(uneven).rows.filter((r) => r.kind === 'lane');
    expect(lanes.map((r) => r.lines)).toEqual([15, 15, 15, 15, 15, 15, 15, 15, 23, 20]);
    expect(lanes.map((r) => r.firstLine - 40)).toEqual([
      15, 32, 49, 66, 81, 98, 115, 132, 149, 172,
    ]);
  });

  // Review Focus 2: the design's 16-line lanes cannot hold 16-row art, which
  // needs a blank row below it.
  it('E515 when the shared lanes are shorter than their art', () => {
    const tall = resize(resize(read(DESIGN), 'frog', 16), 'car', 16);
    try {
      lanesLedger(tall);
      throw new Error('should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(P1Error);
      const [found, ...more] = (error as P1Error).diagnostics;
      expect(more).toEqual([]);
      expect(found?.code).toBe('E515');
      // Pinned whole: phase A asserted the block's name, and `toContain('16')`
      // could not fail on a message that already holds "161".
      expect(found?.message).toBe(
        'lanes block "road" has 161 lines left for 10 lanes: 16 each, and its art needs 17',
      );
      // At the block, not at a lane: no one lane is at fault when the share is
      // too short (the coordinator's ruling; phase A pointed E515 here too).
      const line = tall.split(/\r?\n/).indexOf('  lanes road:') + 1;
      expect(line).toBeGreaterThan(0);
      expect(found?.span).toMatchObject({ file: 'lanes.p1', line });
    }
    // 15-row art fits the same lanes.
    expect(() => lanesLedger(resize(resize(read(DESIGN), 'frog', 15), 'car', 15))).not.toThrow();
  });
});
