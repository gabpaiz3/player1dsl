import type { GameIr, LedgerRow } from '@player1dsl/compiler';
import { describe, expect, it } from 'vitest';
import {
  backgroundOf,
  carSpans,
  copyStarts,
  entryLines,
  Interpreter,
  laneArtTop,
  laneLines,
  lanesBlockLines,
  lanesTouching,
  wrongLaneSizes,
} from '../src/index.ts';
import { compileFile, LANES, LANES_REFERENCE } from './support/playtest-corpus.ts';

/**
 * Where a lanes game is drawn, from the design's "The picture" and SPEC 4.4, and the
 * ledger's lane sizes held to the `.p1`.
 *
 * The line numbers are the ledger's, measured by lane crossing phase F's plan
 * ("Measured while planning"): the surface's entry is 52-54 and lane 0 55-70, then
 * each traffic lane two boundary lines and 16 of its own, and lane 9 215-231;
 * no-hud's entry is line 40, its lanes 18 lines, lane 7 an authored 9 and lane 9 24.
 */

const NO_HUD = 'tests/fixtures/p1/lanes/no-hud.p1';
/** The start authored at 20 lines, so the last UNSIZED lane is lane 8, not the bottom one. */
const UNEVEN = 'tests/fixtures/p1/lanes/uneven.p1';

const surface = compileFile(LANES);
const noHud = compileFile(NO_HUD);

/** A copy of `game` on another background. */
const onBackground = (game: GameIr, background: number): GameIr => ({
  ...game,
  scene: { ...game.scene, background },
});

const isLane = (row: LedgerRow, lane: number) => row.kind === 'lane' && row.lane === lane;
const isEntry = (row: LedgerRow) => row.kind === 'lane-entry';

/**
 * The ledger with some rows resized, laid again end to end from its first line.
 * `sizes` gives a row's new number of lines, or undefined to keep it.
 */
function resized(
  rows: readonly LedgerRow[],
  sizes: (row: LedgerRow) => number | undefined,
): LedgerRow[] {
  let next = rows[0]?.firstLine ?? 0;
  return rows.map((row) => {
    const lines = sizes(row) ?? row.lastLine - row.firstLine + 1;
    const laid = { ...row, lines, firstLine: next, lastLine: next + lines - 1 };
    next += lines;
    return laid;
  });
}

const named = (game: GameIr, rows: readonly LedgerRow[]) =>
  wrongLaneSizes(game, rows)
    .map(({ what }) => what)
    .sort();

describe('the lines of the lanes', () => {
  it('reads each lane from the ledger', () => {
    const lines = laneLines(surface.ledger.rows);
    expect(lines).toHaveLength(10);
    expect(lines[0]).toEqual({ lane: 0, first: 55, last: 70 });
    expect(lines[8]).toEqual({ lane: 8, first: 199, last: 214 });
    expect(lines[9]).toEqual({ lane: 9, first: 215, last: 231 });
  });

  it('reads the entry: three lines after a HUD, one without', () => {
    expect(entryLines(surface.ledger.rows)).toEqual({ first: 52, last: 54 });
    expect(entryLines(noHud.ledger.rows)).toEqual({ first: 40, last: 40 });
  });

  it('reads the whole block, its entry and boundaries included', () => {
    expect(lanesBlockLines(surface.ledger.rows)).toEqual({ first: 52, last: 231 });
    expect(lanesBlockLines(noHud.ledger.rows)).toEqual({ first: 40, last: 231 });
  });
});

describe('the lane sizes the ledger must have', () => {
  it.each([
    ['the surface', LANES],
    ['the reference', LANES_REFERENCE],
    ['no-hud', NO_HUD],
    ['uneven, whose spare lines go to lane 8', UNEVEN],
  ])('are those of %s', (_, file) => {
    const { game, ledger } = compileFile(file);
    expect(game.scene.lanes?.lanes.length).toBe(10);
    expect(wrongLaneSizes(game, ledger.rows)).toEqual([]);
  });

  // Design, "Heights": "Lanes without a `height` share what is left equally, and any
  // spare lines go to the last of them. Ten lanes share 161 lines in the example, so
  // each gets 16 and the start gets 17."
  it('names lane 8 one line long and lane 9 one short', () => {
    const rows = resized(surface.ledger.rows, (row) =>
      isLane(row, 8) ? 17 : isLane(row, 9) ? 16 : undefined,
    );
    expect(named(surface.game, rows)).toEqual(['height of lane 8', 'height of lane 9']);
    expect(wrongLaneSizes(surface.game, rows)[1]).toMatchObject({
      kind: 'frame',
      expected: '17 lines',
      actual: '16 lines',
    });
  });

  it('names the spare line given to the first unsized lane', () => {
    const rows = resized(surface.ledger.rows, (row) =>
      isLane(row, 0) ? 17 : isLane(row, 9) ? 16 : undefined,
    );
    expect(named(surface.game, rows)).toEqual(['height of lane 0', 'height of lane 9']);
  });

  // SPEC 4.4: the spare lines go to the LAST unsized lane, "which need not be the
  // bottom one". In uneven.p1 that is lane 8, at 23 lines, and lane 9 is authored 20.
  it('names the spare lines given to the bottom lane when it is not the last unsized', () => {
    const uneven = compileFile(UNEVEN);
    const rows = resized(uneven.ledger.rows, (row) =>
      isLane(row, 8) ? 15 : isLane(row, 9) ? 28 : undefined,
    );
    expect(named(uneven.game, rows)).toEqual(['height of lane 8', 'height of lane 9']);
  });

  // Design, "The picture": "A lane without traffic has no boundary". No-hud's lane 4
  // has no traffic.
  it('names a boundary before a lane with no traffic', () => {
    const rows = noHud.ledger.rows.flatMap((row) =>
      isLane(row, 4) ? [{ ...row, kind: 'lane-boundary' as const }, row] : [row],
    );
    const laid = resized(rows, (row) =>
      row.kind === 'lane-boundary' && row.lane === 4 ? 2 : isLane(row, 9) ? 22 : undefined,
    );
    expect(named(noHud.game, laid)).toEqual(['boundary above lane 4', 'height of lane 9']);
  });

  // Design, "The picture": "A lane with traffic is preceded by two boundary lines".
  it('names a traffic lane with no boundary above it, or one not just above it', () => {
    const missing = resized(
      surface.ledger.rows.filter((row) => !(row.kind === 'lane-boundary' && row.lane === 3)),
      (row) => (isLane(row, 9) ? 19 : undefined),
    );
    expect(named(surface.game, missing)).toEqual(['boundary above lane 3', 'height of lane 9']);

    // Lane 3's boundary moved below lane 9, so it is not just above lane 3; lane 9
    // keeps its 17 lines.
    const rows = [...surface.ledger.rows];
    const at = rows.findIndex((row) => row.kind === 'lane-boundary' && row.lane === 3);
    const [boundary] = rows.splice(at, 1);
    expect(boundary).toBeDefined();
    if (boundary) rows.push(boundary);
    expect(
      named(
        surface.game,
        resized(rows, () => undefined),
      ),
    ).toEqual(['boundary above lane 3']);
  });

  // Design, "The picture": "After the HUD come three lines".
  it('names an entry of two lines', () => {
    const rows = resized(surface.ledger.rows, (row) =>
      isEntry(row) ? 2 : isLane(row, 9) ? 18 : undefined,
    );
    expect(named(surface.game, rows)).toEqual(['height of lane 9', 'lines of the lane entry']);
  });

  // Design: "`lanes NAME:` holds `lane` lines, drawn from the top down"; SPEC 4.4: "`lane`
  // lines drawn from the top down". Lanes 2 and 3 have the same height and both have
  // traffic, so swapped with their boundaries every size and boundary still holds.
  it('names lanes drawn out of order, though every size is right', () => {
    const rows = [...surface.ledger.rows];
    const at = (kind: LedgerRow['kind'], lane: number) =>
      rows.findIndex((row) => row.kind === kind && row.lane === lane);
    const two = at('lane-boundary', 2);
    const three = at('lane-boundary', 3);
    expect([two, at('lane', 2), three, at('lane', 3)]).toEqual([two, two + 1, two + 2, two + 3]);
    const [b2, l2, b3, l3] = rows.slice(two, two + 4);
    if (!b2 || !l2 || !b3 || !l3) throw new Error('lanes 2 and 3 are not in the ledger');
    rows.splice(two, 4, b3, l3, b2, l2);
    const swapped = resized(rows, () => undefined);
    expect(named(surface.game, swapped)).toEqual(['order of the lanes']);
  });
});

describe('where art and copies are drawn', () => {
  // Design, "The picture": "Art is centred in its lane. If the spare rows are odd in
  // number, the extra one goes below."
  it.each([
    [55, 16, 6, 60],
    [55, 16, 8, 59],
    [55, 17, 8, 59], // 9 spare: 4 above, 5 below
  ])('puts art of a lane at %i, %i lines, %i rows, at line %i', (first, height, rows, top) => {
    expect(laneArtTop(first, height, rows)).toBe(top);
  });

  // Design: copies "16, 32 or 64 pixels apart...wrapping at 160", the first at x + 3.
  it.each([
    [150, 2, 'close' as const, [153, 9]],
    [159, 3, 'medium' as const, [2, 34, 66]],
    [157, 1, null, [0]],
    [40, 2, 'wide' as const, [43, 107]],
  ])('puts copies of x %i, %i of them %s apart, at %j', (x, copies, spacing, starts) => {
    expect(copyStarts(x, copies as 1 | 2 | 3, spacing)).toEqual(starts);
  });
});

describe('the background of every line', () => {
  const NIGHT = 0x00;
  const BLACK = 0x00;
  const GRASS = 0xd2;
  const ASPHALT = 0x04;
  const PATCHED = 0x02;

  it('is the scene`s on the HUD and the entry, then black, then each lane`s own', () => {
    const lines = backgroundOf(surface.game, surface.ledger.rows);
    for (let line = 40; line <= 53; line += 1) expect(lines[line], `line ${line}`).toBe(NIGHT);
    expect(lines[54]).toBe(BLACK);
    // Lane 1's boundary: lane 0's colour, then black.
    expect([lines[71], lines[72]]).toEqual([GRASS, BLACK]);
    for (let line = 73; line <= 88; line += 1) expect(lines[line], `line ${line}`).toBe(ASPHALT);
    // Nothing outside the visible lines.
    expect([lines[39], lines[232]]).toEqual([-1, -1]);
  });

  // On $00 the black line cannot be told from the background, so the background is
  // patched (design, "After the HUD come three lines...two in the scene's background,
  // then one black").
  it('keeps the entry`s third line black on another background', () => {
    const lines = backgroundOf(onBackground(surface.game, PATCHED), surface.ledger.rows);
    expect([lines[40], lines[51], lines[52], lines[53], lines[54]]).toEqual([
      PATCHED,
      PATCHED,
      PATCHED,
      PATCHED,
      BLACK,
    ]);
  });

  // Design: "With no HUD...one line comes before the first lane: visible line 0, in
  // the scene's background."
  it('is the scene`s on the one entry line with no HUD', () => {
    const lines = backgroundOf(noHud.game, noHud.ledger.rows);
    expect([lines[40], lines[41]]).toEqual([NIGHT, GRASS]);
    const patched = backgroundOf(onBackground(noHud.game, PATCHED), noHud.ledger.rows);
    expect([patched[40], patched[41]]).toEqual([PATCHED, GRASS]);
  });
});

describe('what the cars cover, and whether the frog touches one', () => {
  const state = (values: Readonly<Record<string, number>>) => {
    const interpreter = new Interpreter(surface.game, surface.ledger.rows);
    for (const [name, value] of Object.entries(values)) interpreter.set(name, value);
    return interpreter;
  };
  const range = (from: number, to: number) =>
    Array.from({ length: to - from + 1 }, (_, i) => from + i);

  // The car's top row is `.XX..XX.`: alone it would light 4, 5, 8 and 9 of 3-10.
  it('covers the columns of any row of the car`s art', () => {
    expect(carSpans(surface.game, state({ traffic_x_1: 0 }), 1)).toEqual(range(3, 10));
  });

  it('wraps a copy at 160', () => {
    // Lane 3: two medium copies, 32 apart: 153 to 160, then 185 - 160 = 25 to 32.
    expect(carSpans(surface.game, state({ traffic_x_3: 150 }), 3)).toEqual([
      0,
      ...range(25, 32),
      ...range(153, 159),
    ]);
  });

  it('covers nothing in a lane with no traffic', () => {
    expect(carSpans(surface.game, state({}), 9)).toEqual([]);
  });

  it.each([
    ['in lane 1 at x 0 touches the car at 0', { frog_lane: 1, frog_x: 0, traffic_x_1: 0 }, true],
    [
      'in lane 2 at x 0 does not touch lane 1`s car at 0',
      { frog_lane: 2, frog_x: 0, traffic_x_1: 0 },
      false,
    ],
    // The car at 156 covers 159 and 0-6.
    [
      'at x 0 in lane 1 touches the car at 156',
      { frog_lane: 1, frog_x: 0, traffic_x_1: 156 },
      true,
    ],
    // Pixels, not boxes: the frog at 6 is drawn from 9, and its fourth row
    // `.XXXXXX.` lights 10, the car's last column. At 7 its boxes still meet the
    // car's at 10, but no lit pixel does.
    ['at x 6 in lane 1 touches the car at 0', { frog_lane: 1, frog_x: 6, traffic_x_1: 0 }, true],
    [
      'at x 7 in lane 1 does not touch the car at 0',
      { frog_lane: 1, frog_x: 7, traffic_x_1: 0 },
      false,
    ],
  ])('the frog %s', (_, values, touching) => {
    expect(lanesTouching(state(values), surface.game, surface.ledger.rows)).toBe(touching);
  });

  // Each art is centred in its own lane, so the frog and the car need not start on one
  // line. Derivation: lane 1 is lines 73-88, so the frog's 8 rows start at 73 + 4 = 77
  // and the car's 6 at 73 + 5 = 78 (laneArtTop above). One full row each, both at x 0:
  // they meet only if those rows are drawn on the same line.
  it.each([
    ['its second row, on line 78, touches the car`s first, on line 78', [0, 255], true],
    ['its first row, on line 77, does not touch the car`s first, on line 78', [255], false],
  ])('the frog drawn by %s', (_, frogRows, touching) => {
    const rows = (lit: readonly number[], length: number) =>
      Array.from({ length }, (_, i) => lit[i] ?? 0);
    const game: GameIr = {
      ...surface.game,
      sprites: surface.game.sprites.map((sprite) => ({
        ...sprite,
        rows: rows(sprite.name === 'frog' ? frogRows : [255], sprite.rows.length),
      })),
    };
    expect(game.sprites.map(({ name, rows: art }) => [name, art.length])).toEqual([
      ['frog', 8],
      ['car', 6],
    ]);
    const values = { frog_lane: 1, frog_x: 0, traffic_x_1: 0 };
    expect(lanesTouching(state(values), game, surface.ledger.rows)).toBe(touching);
  });
});
