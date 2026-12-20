import { assembleSource } from '@player1dsl/assembler';
import { DIGIT_FONT } from '@player1dsl/runtime';
import { describe, expect, it } from 'vitest';
import {
  type FrameResult,
  findLateWrites,
  Machine,
  Objects,
  Present,
  registerName,
  timingClass,
} from '../src/index.ts';
import { drawn } from './support/drawn.ts';
import { laneRows } from './support/lane-rows.ts';
import { fixtureSource, ROM_SOURCES } from './support/roms.ts';

/**
 * `examples/frog-crossing/reference/lanes.asm`, the lane kernel phase C's
 * emitter is held to, against the predictions written before it first ran:
 * the frame table in its header and in the phase B plan, and the design's
 * section "The picture". Results are in docs/kernel-measurements.md, "Lane
 * crossing's lane kernel".
 *
 * Every test runs every case on two consecutive frames, so a register one
 * frame leaves behind is seen by the next. Every check is also run on a ROM it
 * must reject, built from the same source: `tests/fixtures/lanes/spare-above.asm`
 * (the spike's centring) or the reference patched through `fixtureSource`.
 */

// --- The predictions, as data -------------------------------------------------

const BACKGROUND = 0x00;
const HUD = 0x0e;
const GRASS = 0xd2;
const ASPHALT = 0x04;
const TARMAC = 0x06;
const VERGE = 0xc4;
const RED = 0x46;
const YELLOW = 0x1e;
const BLUE = 0x86;
const FROG_COLOUR = 0xc8;

/** Top row first. Neither is the same upside down. */
const FROG = [0x99, 0x7e, 0x3c, 0xff, 0x7e, 0x3c, 0x66, 0xc3];
const CAR = [0x3c, 0x7e, 0xff, 0xff, 0xff, 0xff, 0xc3, 0x66];

interface Lane {
  readonly index: number;
  /** Visible line of the lane's first row. */
  readonly first: number;
  readonly height: number;
  readonly colour: number;
  /** The lane line the art's top row is on: the picture's centring. */
  readonly top: number;
  /** The spike's centring, which spare-above.asm draws. */
  readonly spikeTop: number;
  readonly car?: { readonly colour: number; readonly nusiz: number; readonly copies: number[] };
}

/** The frame table. A traffic lane's boundary is the two lines above `first`. */
const LANES: readonly Lane[] = [
  { index: 0, first: 15, height: 17, colour: GRASS, top: 4, spikeTop: 5 },
  {
    index: 1,
    first: 34,
    height: 17,
    colour: ASPHALT,
    top: 4,
    spikeTop: 5,
    car: { colour: RED, nusiz: 0, copies: [0] },
  },
  {
    index: 2,
    first: 53,
    height: 17,
    colour: TARMAC,
    top: 4,
    spikeTop: 5,
    car: { colour: YELLOW, nusiz: 1, copies: [0, 16] },
  },
  {
    index: 3,
    first: 72,
    height: 17,
    colour: ASPHALT,
    top: 4,
    spikeTop: 5,
    car: { colour: BLUE, nusiz: 2, copies: [0, 32] },
  },
  { index: 4, first: 89, height: 17, colour: VERGE, top: 4, spikeTop: 5 },
  {
    index: 5,
    first: 108,
    height: 17,
    colour: TARMAC,
    top: 4,
    spikeTop: 5,
    car: { colour: YELLOW, nusiz: 0, copies: [0] },
  },
  {
    index: 6,
    first: 127,
    height: 17,
    colour: ASPHALT,
    top: 4,
    spikeTop: 5,
    car: { colour: BLUE, nusiz: 6, copies: [0, 32, 64] },
  },
  {
    index: 7,
    first: 146,
    height: 9,
    colour: TARMAC,
    top: 0,
    spikeTop: 1,
    car: { colour: RED, nusiz: 0, copies: [0] },
  },
  {
    index: 8,
    first: 157,
    height: 17,
    colour: ASPHALT,
    top: 4,
    spikeTop: 5,
    car: { colour: YELLOW, nusiz: 4, copies: [0, 64] },
  },
  { index: 9, first: 174, height: 18, colour: GRASS, top: 5, spikeTop: 5 },
];
const TRAFFIC = LANES.filter((l) => l.car);
const lane = (index: number): Lane => {
  const found = LANES[index];
  if (!found) throw new Error(`no lane ${index}`);
  return found;
};

/** Visible lines that are neither in a lane nor in the HUD. */
const AFTER_HUD = [12, 13, 14];
const FIRST_AFTER_HUD = 12;
const BOUNDARIES = TRAFFIC.flatMap((l) => [l.first - 2, l.first - 1]);
const HUD_LINES = 12;
const DIGIT_LINES = [3, 4, 5, 6, 7, 8, 9, 10]; // the compiler's score band

/** All 192 COLUBK values, from the frame table. */
function expectedColubk(background = BACKGROUND): number[] {
  const colours: (number | undefined)[] = new Array(192).fill(undefined);
  for (let line = 0; line < 14; line += 1) colours[line] = background;
  colours[14] = 0x00;
  for (const [i, l] of LANES.entries()) {
    for (let row = 0; row < l.height; row += 1) colours[l.first + row] = l.colour;
    if (l.car) {
      colours[l.first - 2] = lane(i - 1).colour; // the lane above's colour
      colours[l.first - 1] = 0x00; // the HMOVE line
    }
  }
  const missing = colours.flatMap((c, line) => (c === undefined ? [line] : []));
  if (missing.length > 0) throw new Error(`the frame table leaves ${missing.join()} out`);
  return colours as number[];
}

// --- Cases --------------------------------------------------------------------

interface Case {
  readonly frogLane: number;
  readonly frogX: number;
  /** traffic_x_<lane>, by lane index. */
  readonly carX: Readonly<Record<number, number>>;
  readonly scores: readonly [number, number];
}

const DEFAULT_CARS: Record<number, number> = { 1: 0, 2: 20, 3: 40, 5: 80, 6: 100, 7: 120, 8: 140 };
const allCars = (x: number) => Object.fromEntries(TRAFFIC.map((l) => [l.index, x]));

/** The plan's RAM cases: the frog in lanes 0, 1, 4, 7, 8, 9; cars at 0, 149, 150, 159. */
const FROG_X_IN: Record<number, number> = { 0: 0, 1: 76, 4: 149, 7: 40, 8: 120, 9: 8 };
const CASES: readonly Case[] = [0, 1, 4, 7, 8, 9].flatMap((frogLane) =>
  [0, 149, 150, 159].map((x) => ({
    frogLane,
    frogX: FROG_X_IN[frogLane] ?? 76,
    carX: allCars(x),
    scores: [frogLane, 9 - frogLane] as const,
  })),
);

/**
 * Added after review: the plan's cases put every car at one x and the frog in
 * six lanes, so a lane wired to another lane's x, or a frog compare off by
 * one, drew the same picture. These put the frog in every lane, under two
 * traffic patterns with a different x in every lane, near both edges and in
 * the middle.
 */
const WIDE_CARS: readonly Readonly<Record<number, number>>[] = [
  { 1: 7, 2: 150, 3: 33, 5: 159, 6: 101, 7: 149, 8: 157 },
  { 1: 158, 2: 3, 3: 155, 5: 60, 6: 152, 7: 0, 8: 91 },
];
const FROG_X_WIDE = [0, 149, 7, 76, 33, 120, 141, 40, 90, 8];
const WIDE: readonly Case[] = WIDE_CARS.flatMap((carX) =>
  FROG_X_WIDE.map((frogX, frogLane) => ({
    frogLane,
    frogX,
    carX,
    scores: [frogLane, (frogLane * 7) % 10] as const,
  })),
);
/** The plan's cases and the wide ones: what every check of the reference runs. */
const EVERY_CASE: readonly Case[] = [...CASES, ...WIDE];

const describeCase = (c: Case) =>
  `frog in ${c.frogLane} at ${c.frogX}, cars ${Object.values(c.carX).join('/')}`;

// --- Building and running -----------------------------------------------------

const REFERENCE = 'lanes';
const SPARE_ABOVE = 'lanes-spare-above';

/** Replace text that must occur exactly once, so a patch cannot silently miss. */
function patch(source: string, from: string, to: string): string {
  const count = source.split(from).length - 1;
  if (count !== 1) throw new Error(`expected one "${from}", found ${count}`);
  return source.replace(from, to);
}

interface Built {
  readonly rom: Uint8Array;
  readonly symbols: ReadonlyMap<string, number>;
}
const built = new Map<string, Built>();
function build(source: string): Built {
  let found = built.get(source);
  if (!found) {
    const { rom, symbols } = assembleSource(source, ROM_SOURCES[REFERENCE] ?? '', {
      includeDirs: ['kernels/include'],
    });
    found = { rom, symbols };
    built.set(source, found);
  }
  return found;
}
const reference = () => fixtureSource(REFERENCE);
const spareAbove = () => fixtureSource(SPARE_ABOVE);

function symbol(b: Built, name: string): number {
  const address = b.symbols.get(name);
  if (address === undefined) throw new Error(`no ${name}`);
  return address;
}

interface Run {
  readonly frames: readonly FrameResult[];
  /** RAM `hit` after each frame's overscan. */
  readonly hits: readonly number[];
}
const runs = new Map<string, Run>();

/** Two traced frames of a case, after two to settle. */
function run(source: string, c: Case): Run {
  const key = `${source.length}:${source}\n${JSON.stringify(c)}`;
  const cached = runs.get(key);
  if (cached) return cached;
  const b = build(source);
  const machine = new Machine(b.rom);
  machine.runFrame();
  machine.runFrame();
  const ram = (name: string, value: number) => {
    machine.riot.ram[symbol(b, name) - 0x80] = value;
  };
  ram('frog_x', c.frogX);
  ram('frog_lane', c.frogLane);
  for (const l of TRAFFIC) ram(`traffic_x_${l.index}`, c.carX[l.index] ?? 0);
  ram('p0_score', c.scores[0]);
  ram('p1_score', c.scores[1]);
  const frames: FrameResult[] = [];
  const hits: number[] = [];
  for (let i = 0; i < 2; i += 1) {
    frames.push(machine.runFrame({ trace: true }));
    // The latch itself is the subject of the collision test, so RAM is read
    // there; the overscan copies CXPPMM's D7 into `hit`.
    hits.push(machine.riot.ram[symbol(b, 'hit') - 0x80] ?? -1);
  }
  const result = { frames, hits };
  runs.set(key, result);
  return result;
}

/** Every problem a check finds, on every case and both frames; a throw is one. */
function problems(
  source: string,
  cases: readonly Case[],
  check: (frame: FrameResult, c: Case, r: Run, i: number) => string[],
): string[] {
  const found: string[] = [];
  for (const c of cases) {
    const r = run(source, c);
    for (const [i, frame] of r.frames.entries()) {
      try {
        for (const p of check(frame, c, r, i)) found.push(`${describeCase(c)}, frame ${i}: ${p}`);
      } catch (error) {
        found.push(`${describeCase(c)}, frame ${i}: ${(error as Error).message}`);
      }
    }
  }
  return found;
}

const firstVisible = (frame: FrameResult) => frame.vsyncLines + frame.vblankLines;

/** drawn()'s rows, by visible line. */
function rowsOf(frame: FrameResult) {
  const first = firstVisible(frame);
  const d = drawn(frame);
  const visible = (rows: readonly { line: number; pixel: number; value: number }[]) =>
    rows.map((r) => ({ ...r, line: r.line - first }));
  return { p0: visible(d.p0), p1: visible(d.p1) };
}

// --- The checks ----------------------------------------------------------------

function frameLength(frame: FrameResult): string[] {
  const split = [frame.vsyncLines, frame.vblankLines, frame.visibleLines, frame.overscanLines];
  return frame.scanlines === 262 && split.join('/') === '3/37/192/30'
    ? []
    : [`${frame.scanlines} lines, ${split.join('/')}`];
}

function colours(background = BACKGROUND) {
  const want = expectedColubk(background);
  return (frame: FrameResult): string[] =>
    laneRows(frame).flatMap((row) =>
      row.colubk === want[row.line]
        ? []
        : [
            `line ${row.line} COLUBK $${row.colubk.toString(16)}, not $${want[row.line]?.toString(16)}`,
          ],
    );
}

function quietBoundaries(frame: FrameResult): string[] {
  const quiet = new Set([...AFTER_HUD, ...BOUNDARIES]);
  return laneRows(frame).flatMap((row) =>
    quiet.has(row.line) && (row.grp0 !== 0 || row.grp1 !== 0)
      ? [`line ${row.line} GRP0 $${row.grp0.toString(16)} GRP1 $${row.grp1.toString(16)}`]
      : [],
  );
}

/** Each car on its lane's lines `top` to `top + 7`, top row first, at x + 3. */
function carsAt(topOf: (l: Lane) => number) {
  return (frame: FrameResult, c: Case): string[] => {
    const { p1 } = rowsOf(frame);
    const found: string[] = [];
    for (const l of TRAFFIC) {
      const inLane = p1.filter((r) => r.line >= l.first && r.line < l.first + l.height);
      const want = CAR.map((value, row) => ({
        line: l.first + topOf(l) + row,
        pixel: ((c.carX[l.index] ?? 0) + 3) % 160,
        value,
      }));
      if (JSON.stringify(inLane) !== JSON.stringify(want))
        found.push(`lane ${l.index}: ${JSON.stringify(inLane.map((r) => [r.line, r.pixel]))}`);
    }
    return found;
  };
}

function carColours(frame: FrameResult): string[] {
  const rows = laneRows(frame);
  const found: string[] = [];
  for (const l of TRAFFIC) {
    for (let line = l.first; line < l.first + l.height; line += 1) {
      const colup1 = rows[line]?.colup1;
      if (colup1 !== l.car?.colour) found.push(`lane ${l.index} line ${line} COLUP1 ${colup1}`);
    }
  }
  for (const line of DIGIT_LINES) {
    if (rows[line]?.colup1 !== HUD) found.push(`HUD line ${line} COLUP1 ${rows[line]?.colup1}`);
  }
  return found;
}

/** COLUP0: the HUD's colour for its digits, then the frog's, from line 12 on. */
function p0Colours(frame: FrameResult): string[] {
  return laneRows(frame).flatMap((row) => {
    const want = row.line < HUD_LINES ? HUD : FROG_COLOUR;
    return row.colup0 === want ? [] : [`line ${row.line} COLUP0 ${row.colup0}`];
  });
}

/** One HMOVE for the frog on line 14 and one per traffic lane, each at clock 6. */
function hmoves(frame: FrameResult): string[] {
  const first = firstVisible(frame);
  const shown = (frame.writes ?? [])
    .filter((w) => registerName(w.register) === 'HMOVE' && w.line >= first)
    .map((w) => ({ line: w.line - first, clock: w.clock }));
  const want = [14, ...TRAFFIC.map((l) => l.first - 1)];
  const found: string[] = [];
  if (shown.map((w) => w.line).join() !== want.join())
    found.push(`HMOVE on lines ${shown.map((w) => w.line).join()}`);
  for (const w of shown) if (w.clock !== 6) found.push(`line ${w.line} HMOVE at clock ${w.clock}`);
  return found;
}

/** The pixels a car row lights, from the hardware's copy offsets, not the model's. */
function litByCopies(pixel: number, value: number, copies: readonly number[]): number[] {
  const lit = new Set<number>();
  for (const offset of copies)
    for (let column = 0; column < 8; column += 1)
      if ((value >> (7 - column)) & 1) lit.add((pixel + offset + column) % 160);
  return [...lit].sort((a, b) => a - b);
}

function copies(frame: FrameResult): string[] {
  const rows = laneRows(frame);
  const { p1 } = rowsOf(frame);
  const found: string[] = [];
  for (const l of TRAFFIC) {
    const carRows = p1.filter((r) => r.line >= l.first && r.line < l.first + l.height);
    if (carRows.length !== 8) found.push(`lane ${l.index}: ${carRows.length} car rows`);
    for (const r of carRows) {
      const objects = new Objects();
      objects.p1 = r.pixel;
      objects.grp1 = r.value;
      objects.nusiz1 = rows[r.line]?.nusiz1 ?? -1;
      const lit: number[] = [];
      for (let pixel = 0; pixel < 160; pixel += 1)
        if (objects.presenceAt(pixel) & Present.P1) lit.push(pixel);
      const want = litByCopies(r.pixel, r.value, l.car?.copies ?? []);
      if (lit.join() !== want.join())
        found.push(`lane ${l.index} line ${r.line}: lit ${lit.join()} not ${want.join()}`);
    }
  }
  return found;
}

function frogAt(topOf: (l: Lane) => number) {
  return (frame: FrameResult, c: Case): string[] => {
    const l = lane(c.frogLane);
    const below = rowsOf(frame).p0.filter((r) => r.line >= HUD_LINES);
    const want = FROG.map((value, row) => ({
      line: l.first + topOf(l) + row,
      pixel: c.frogX + 3,
      value,
    }));
    return JSON.stringify(below) === JSON.stringify(want)
      ? []
      : [`frog drawn on ${JSON.stringify(below.map((r) => [r.line, r.pixel, r.value]))}`];
  };
}

function hud(frame: FrameResult, c: Case): string[] {
  const rows = laneRows(frame);
  const found: string[] = [];
  for (let line = 0; line < HUD_LINES; line += 1) {
    const row = rows[line];
    if (row?.nusiz1 !== 0) found.push(`HUD line ${line} NUSIZ1 ${row?.nusiz1}`);
    if (row?.colubk !== BACKGROUND) found.push(`HUD line ${line} COLUBK ${row?.colubk}`);
  }
  const { p0, p1 } = rowsOf(frame);
  const digits = (rs: typeof p0, pixel: number, digit: number) => {
    const shown = rs.filter((r) => r.line < HUD_LINES);
    const font = DIGIT_FONT[digit] ?? [];
    if (font.length !== 8) throw new Error(`no glyph for ${digit}`);
    const want = DIGIT_LINES.map((line, row) => ({ line, pixel, value: font[row] }));
    return JSON.stringify(shown) === JSON.stringify(want)
      ? []
      : [`digit ${digit} at ${JSON.stringify(shown.map((r) => [r.line, r.pixel, r.value]))}`];
  };
  return [...found, ...digits(p0, 63, c.scores[0]), ...digits(p1, 95, c.scores[1])];
}

const HBLANK_ONLY = new Set(['COLUBK', 'GRP0', 'GRP1', 'NUSIZ1', 'COLUP1']);
function inBlank(frame: FrameResult): string[] {
  const first = firstVisible(frame);
  const writes = frame.writes ?? [];
  const late = writes.filter((w) => {
    const line = w.line - first;
    if (line < FIRST_AFTER_HUD || line >= 192) return false;
    const watched =
      HBLANK_ONLY.has(registerName(w.register)) || timingClass(w.register) === 'blank';
    return watched && w.pixel >= 0;
  });
  return [
    ...late.map((w) => `line ${w.line - first} ${registerName(w.register)} at pixel ${w.pixel}`),
    ...findLateWrites(writes).map((w) => `late ${registerName(w.register)} on ${w.line - first}`),
  ];
}

function hmclrOffHmoveLines(frame: FrameResult): string[] {
  const writes = frame.writes ?? [];
  const hmoves = new Set(
    writes.filter((w) => registerName(w.register) === 'HMOVE').map((w) => w.line),
  );
  const hmclrs = writes.filter((w) => registerName(w.register) === 'HMCLR').map((w) => w.line);
  if (hmclrs.length < 10) return [`only ${hmclrs.length} HMCLRs`]; // 2 + 1 + 7 a frame
  return hmclrs.filter((line) => hmoves.has(line)).map((line) => `HMCLR on HMOVE line ${line}`);
}

// --- The tests ----------------------------------------------------------------

describe('the reference lane kernel, examples/frog-crossing/reference/lanes.asm', () => {
  it('is 4096 bytes, 262 lines split 3/37/192/30, in every case', () => {
    expect(build(reference()).rom.length).toBe(4096);
    expect(problems(reference(), EVERY_CASE, frameLength)).toEqual([]);
    expect(problems(spareAbove(), CASES, frameLength)).toEqual([]); // the centring moves no line

    // Known-positive: lane 1's car placed by PosObjectX, at 150. At 149 the
    // swap alone adds nothing.
    const swapped = patch(
      reference(),
      '    lda traffic_x_1\n    jsr PosLaneX ',
      '    lda traffic_x_1\n    ldx #1\n    jsr PosObjectX ',
    );
    const at = (x: number) => ({ ...CASES[0], carX: { ...allCars(0), 1: x } }) as Case;
    expect(problems(swapped, [at(149)], frameLength)).toEqual([]);
    expect(problems(swapped, [at(150)], frameLength)).toEqual([
      expect.stringContaining('263 lines, 3/37/193/30'),
      expect.stringContaining('263 lines, 3/37/193/30'),
    ]);
  });

  it('colours every visible line as the frame table says', () => {
    const want = expectedColubk();
    // Review focus 2: lane 5 follows the lane without traffic, so its first
    // boundary line has lane 4's colour, not lane 3's. (The plan's Task 3 says
    // line 101; its frame table, and the design, put that line at 106.)
    expect([want[105], want[106], want[107], want[108]]).toEqual([VERGE, VERGE, 0, TARMAC]);
    expect(VERGE).not.toBe(lane(3).colour);
    expect(problems(reference(), EVERY_CASE, colours())).toEqual([]);

    // A black background cannot tell "two background lines, then black" from
    // three black lines, so the same kernel is held to it on a background of $02.
    const grey = patch(reference(), 'BACKGROUND   = $00', 'BACKGROUND   = $02');
    expect(problems(grey, CASES.slice(0, 4), colours(0x02))).toEqual([]);

    // Known-positive: lane 4 in the last traffic lane's colour.
    const asphalt = patch(reference(), '    ldx #VERGE ', '    ldx #ASPHALT ');
    expect(problems(asphalt, CASES.slice(0, 1), colours()).length).toBeGreaterThan(0);
  });

  it('holds GRP0 and GRP1 at 0 on every boundary line and the three after the HUD', () => {
    expect(BOUNDARIES).toHaveLength(14);
    expect(problems(reference(), EVERY_CASE, quietBoundaries)).toEqual([]);

    // Known-positive: the spike's centring draws lane 7's art on its last line,
    // and the boundary below smears it: the car's row 7 ($66) on 155 and 156,
    // and the frog's ($C3) with it when the frog is in lane 7.
    const frogIn7 = CASES.filter((c) => c.frogLane === 7);
    const smear = problems(spareAbove(), frogIn7, quietBoundaries);
    expect(smear).toHaveLength(frogIn7.length * 2 * 2);
    expect(smear.filter((p) => /line 15[56] GRP0 \$c3 GRP1 \$66$/.test(p))).toHaveLength(
      smear.length,
    );
  });

  it('draws each car top row first, at (traffic_x_i + 3) mod 160', () => {
    expect(
      problems(
        reference(),
        EVERY_CASE,
        carsAt((l) => l.top),
      ),
    ).toEqual([]);
    // Known-positive: spare-above draws every car a line lower in a 17-line
    // lane, and lane 7's on 1-8. It matches the spike's centring instead.
    expect(
      problems(
        spareAbove(),
        CASES,
        carsAt((l) => l.top),
      ).length,
    ).toBeGreaterThan(0);
    expect(
      problems(
        spareAbove(),
        CASES,
        carsAt((l) => l.spikeTop),
      ),
    ).toEqual([]);

    // Known-positive from review: lane 3 placed from lane 2's x. The plan's
    // cases, with every car at one x, cannot see it; the wide cases can.
    expect(WIDE_CARS.every((x) => new Set(Object.values(x)).size === TRAFFIC.length)).toBe(true);
    const crossed = patch(
      reference(),
      '    lda traffic_x_3\n    jsr PosLaneX',
      '    lda traffic_x_2\n    jsr PosLaneX',
    );
    const top = carsAt((l) => l.top);
    expect(problems(crossed, CASES, top)).toEqual([]);
    const crossedFound = problems(crossed, WIDE, top);
    expect(crossedFound).toHaveLength(WIDE.length * 2);
    expect(crossedFound.every((p) => p.includes(': lane 3: '))).toBe(true);
  });

  it("draws each car in its own lane's colour", () => {
    expect(problems(reference(), EVERY_CASE, carColours)).toEqual([]);
    // Known-positive: lane 2's car colour written one lane late.
    const late = patch(
      patch(reference(), "    ldx #YELLOW             ; lane 2's", "    ldx #RED ; lane 2's"),
      "    ldx #BLUE               ; lane 3's",
      "    ldx #YELLOW ; lane 3's",
    );
    const found = problems(late, CASES.slice(0, 1), carColours);
    expect(found.some((p) => p.includes('lane 2 line 53'))).toBe(true);
    expect(found.some((p) => p.includes('lane 3 line 72'))).toBe(true);
  });

  it('wraps copies 16, 32 and 64 pixels apart', () => {
    const at150 = CASES.filter((c) => c.carX[2] === 150);
    expect(at150).toHaveLength(6);
    expect(problems(reference(), EVERY_CASE, copies)).toEqual([]);

    // A car at 150 with two close copies lights pixels at both edges.
    const { p1 } = rowsOf(run(reference(), at150[0] as Case).frames[1] as FrameResult);
    const row = p1.find((r) => r.line === lane(2).first + 6); // row 2, $FF
    expect(row).toMatchObject({ pixel: 153, value: 0xff });
    const objects = new Objects();
    Object.assign(objects, { p1: 153, grp1: 0xff, nusiz1: 1 });
    const lit = Array.from({ length: 160 }, (_, x) => x).filter(
      (x) => objects.presenceAt(x) & Present.P1,
    );
    expect(lit).toEqual([0, 9, 10, 11, 12, 13, 14, 15, 16, 153, 154, 155, 156, 157, 158, 159]);

    // Known-positive: lane 2 left at one copy.
    const single = patch(reference(), '    ldy #$01\n', '    ldy #$00\n');
    expect(problems(single, at150, copies).length).toBeGreaterThan(0);
  });

  it('draws the frog only in its lane, at frog_x + 3', () => {
    expect(
      problems(
        reference(),
        EVERY_CASE,
        frogAt((l) => l.top),
      ),
    ).toEqual([]);
    // P0 is placed once; no boundary's HMOVE moves it. The same x lands on the
    // same pixel in lane 1, after one boundary, lane 7, after six, and the
    // start, after seven.
    const pixel = (frogLane: number) => {
      const c = { ...(CASES[0] as Case), frogLane, frogX: 76 };
      const below = rowsOf(run(reference(), c).frames[1] as FrameResult).p0.filter(
        (r) => r.line >= HUD_LINES,
      );
      return [...new Set(below.map((r) => r.pixel))];
    };
    expect([pixel(1), pixel(7), pixel(9)]).toEqual([[79], [79], [79]]);

    // Known-positive: spare-above smears the frog in lane 7 onto 155 and 156.
    const frogIn7 = CASES.filter((c) => c.frogLane === 7);
    expect(
      problems(
        spareAbove(),
        frogIn7,
        frogAt((l) => l.spikeTop),
      ),
    ).toHaveLength(frogIn7.length * 2);

    // Known-positives from review, both invisible with the frog in only six
    // lanes. Lane 6's compare off by one draws the frog in lanes 5 and 6 when
    // it is in 5, and nowhere when it is in 6; lane 5's pointer left at Blank
    // draws no frog in lane 5.
    const frog = frogAt((l) => l.top);
    const inLanes = (found: string[]) => [...new Set(found.map((p) => p.split(' at ')[0]))];
    const offByOne = patch(reference(), '    cpy #6\n', '    cpy #5\n');
    expect(problems(offByOne, CASES, frog)).toEqual([]);
    const offFound = problems(offByOne, WIDE, frog);
    expect(offFound).toHaveLength(2 * WIDE_CARS.length * 2);
    expect(inLanes(offFound)).toEqual(['frog in 5', 'frog in 6']);
    const blank5 = patch(reference(), '    lda #<FROG_17\n.frog5', '    lda #<Blank\n.frog5');
    expect(problems(blank5, CASES, frog)).toEqual([]);
    const blankFound = problems(blank5, WIDE, frog);
    expect(blankFound).toHaveLength(WIDE_CARS.length * 2);
    expect(inLanes(blankFound)).toEqual(['frog in 5']);
    expect(blankFound.every((p) => p.endsWith('frog drawn on []'))).toBe(true);
  });

  it("draws the HUD's digits in the HUD colour and the frog in the frog's", () => {
    expect(problems(reference(), EVERY_CASE, p0Colours)).toEqual([]);
    const case0 = CASES.slice(0, 1);

    // Known-positives from review. The HUD's COLUP0 write deleted: the digits
    // would take the frog's colour from the frame before, and laneRows refuses
    // a register this frame has not written yet.
    const noHud = patch(
      reference(),
      '    lda #HUD_COLOUR\n    sta COLUP0\n',
      '    lda #HUD_COLOUR\n',
    );
    const noHudFound = problems(noHud, case0, p0Colours);
    expect(noHudFound).toHaveLength(2);
    expect(noHudFound.every((p) => p.endsWith('visible line 0 shows COLUP0, never written'))).toBe(
      true,
    );
    // The same written, in the frog's colour, is caught by value. (COLUP1
    // follows from the same A, so it changes too; an added load would push
    // COLUP1's write past blank on line 0, and laneRows would refuse that.)
    const frogHud = patch(
      reference(),
      '    lda #HUD_COLOUR\n    sta COLUP0\n',
      '    lda #FROG_COLOUR\n    sta COLUP0\n',
    );
    const frogHudFound = problems(frogHud, case0, p0Colours);
    expect(frogHudFound).toHaveLength(2 * HUD_LINES);
    expect(frogHudFound.every((p) => p.endsWith(`COLUP0 ${FROG_COLOUR}`))).toBe(true);
    // The frog's colour changed.
    const red = patch(reference(), 'FROG_COLOUR  = $C8', 'FROG_COLOUR  = $46');
    const redFound = problems(red, case0, p0Colours);
    expect(redFound).toHaveLength(2 * (192 - HUD_LINES));
    expect(redFound.every((p) => p.endsWith(`COLUP0 ${RED}`))).toBe(true);
  });

  it("strobes every HMOVE after the HUD at clock 6, PosLaneX's included, at every x", () => {
    expect(problems(reference(), EVERY_CASE, hmoves)).toEqual([]);

    // Known-positive: a second nop at the end of the far path's line 1 puts
    // HMOVE at clock 12, still in blank, so the blank check cannot see it. In
    // lane-position.asm the positioning-gap test catches it; this catches it
    // in the reference's own copy of PosLaneX.
    const FAR_NOP = '    nop                     ; cycles 75 and 76: the end of line 1\n';
    const late = patch(reference(), FAR_NOP, `${FAR_NOP}    nop\n`);
    const at = (x: number) => CASES.filter((c) => c.carX[1] === x).slice(0, 1);
    expect(problems(late, at(149), hmoves)).toEqual([]); // the near path is untouched
    const lateFound = problems(late, at(150), hmoves);
    expect(lateFound).toHaveLength(TRAFFIC.length * 2);
    expect(lateFound.every((p) => p.endsWith('HMOVE at clock 12'))).toBe(true);
    expect(problems(late, at(150), inBlank)).toEqual([]);
  });

  it('sets the P0/P1 latch exactly when the frog overlaps a car in its own lane', () => {
    // RAM `hit` is read, not the picture: the latch is the subject here. The
    // overscan copies CXPPMM's D7 into it.
    const at = (frogLane: number, frogX: number, cars: Record<number, number>): Case => ({
      frogLane,
      frogX,
      carX: { ...DEFAULT_CARS, ...cars },
      scores: [0, 0],
    });
    const hits = (source: string, c: Case) => run(source, c).hits;
    expect(hits(reference(), at(1, 40, { 1: 40 }))).toEqual([1, 1]); // overlap
    expect(hits(reference(), at(1, 100, { 1: 40 }))).toEqual([0, 0]); // none
    expect(hits(reference(), at(2, 40, { 1: 40, 2: 100 }))).toEqual([0, 0]); // a lane below
    // The frog in lane 7, lane 7's car away from it, lane 8's at its x.
    const lane8 = at(7, 40, { 7: 120, 8: 40 });
    expect(hits(reference(), lane8)).toEqual([0, 0]);
    // Known-positive: spare-above smears both row 7s through 155 and 156,
    // where P1 already stands at lane 8's x.
    expect(hits(spareAbove(), lane8)).toEqual([1, 1]);
  });

  it('redraws the HUD after the lanes', () => {
    expect(problems(reference(), EVERY_CASE, hud)).toEqual([]);
    // Lane 8 leaves NUSIZ1 at two wide copies. With lane 8 at three medium
    // copies instead, the HUD is the same.
    const three = patch(reference(), '    ldy #$04\n', '    ldy #$06\n');
    expect(problems(three, CASES.slice(0, 4), hud)).toEqual([]);

    // Known-positives: each leftover not undone. laneRows and drawn() refuse
    // a register shown before this frame wrote it, and that refusal is the
    // failure.
    const keepNusiz = patch(three, '    sta NUSIZ1              ; one copy', '    nop ;');
    expect(problems(keepNusiz, CASES.slice(0, 1), hud).length).toBeGreaterThan(0);
    const keepP1 = patch(reference(), '    lda #HUD1_X\n    ldx #1\n    jsr PosObjectX\n', '');
    expect(problems(keepP1, CASES.slice(0, 1), hud).length).toBeGreaterThan(0);

    // And each leftover WRITTEN wrong, so every register is written, the frame
    // is 262 lines, and it is the HUD's own checks that fire, by value. Case 0
    // has every car at 0 and the scores 0 and 9.
    const case0 = CASES.slice(0, 1);
    const wide = patch(
      reference(),
      '    sta NUSIZ1              ; one copy',
      '    lda #$04\n    sta NUSIZ1              ; one copy',
    );
    const wideFound = problems(wide, case0, hud);
    expect(wideFound).toHaveLength(2 * HUD_LINES);
    expect(wideFound.every((p) => /HUD line \d+ NUSIZ1 4$/.test(p))).toBe(true);
    const grass = patch(reference(), '    lda HudBackground,x', '    lda #GRASS');
    const grassFound = problems(grass, case0, hud);
    expect(grassFound).toHaveLength(2 * HUD_LINES);
    expect(grassFound.every((p) => /HUD line \d+ COLUBK 210$/.test(p))).toBe(true);
    const atCar = patch(reference(), '    lda #HUD1_X\n', '    lda traffic_x_8\n');
    expect(problems(atCar, case0, frameLength)).toEqual([]);
    const atCarFound = problems(atCar, case0, hud);
    expect(atCarFound).toHaveLength(2);
    expect(atCarFound.every((p) => p.includes('digit 9 at [[3,3,'))).toBe(true);
  });

  it('writes COLUBK, GRP0, GRP1, NUSIZ1 and COLUP1 only in horizontal blank on lane and boundary lines', () => {
    expect(problems(reference(), EVERY_CASE, inBlank)).toEqual([]);

    // The plan's known-positive, one nop ahead of the lane loop's COLUBK
    // write, is predicted NOT to be caught: that write lands at clock 54, so
    // a nop puts it at 60, still 8 clocks inside blank. Recorded, not tuned.
    const LOOP_COLUBK = '    stx COLUBK              ;  3  cycle 19';
    const oneNop = patch(reference(), LOOP_COLUBK, `    nop\n${LOOP_COLUBK}`);
    expect(problems(oneNop, CASES.slice(0, 1), inBlank)).toEqual([]);
    // Three nops put it at clock 72, pixel 4.
    const threeNops = patch(reference(), LOOP_COLUBK, `    nop\n    nop\n    nop\n${LOOP_COLUBK}`);
    expect(problems(threeNops, CASES.slice(0, 1), inBlank).length).toBeGreaterThan(0);
    // A boundary's line 2 has 3 cycles to spare: two nops ahead of lane 1's
    // COLUBK put its NUSIZ1 write at clock 69, pixel 1.
    const BOUNDARY_COLUBK = '    sta COLUBK              ; boundary line 2: black, in blank';
    const twoNops = patch(reference(), BOUNDARY_COLUBK, `    nop\n    nop\n${BOUNDARY_COLUBK}`);
    expect(problems(twoNops, CASES.slice(0, 1), inBlank)).toEqual([
      expect.stringContaining('line 33 NUSIZ1 at pixel 1'),
      expect.stringContaining('line 33 NUSIZ1 at pixel 1'),
    ]);
  });

  it('places the lane loop and the art tables on single pages', () => {
    const pages = (source: string) => {
      const b = build(source);
      const spans: [string, number, number][] = [
        // A taken bpl pays by the address AFTER it, so the loop's end is the
        // label after the branch.
        ['LaneLines', symbol(b, 'LaneLines'), symbol(b, 'LaneLines.done')],
        ['Blank', symbol(b, 'Blank'), symbol(b, 'Blank') + 17],
        ['FROG_17', symbol(b, 'FROG_17'), symbol(b, 'FROG_17') + 16],
        ['FROG_9', symbol(b, 'FROG_9'), symbol(b, 'FROG_9') + 8],
        ['FROG_18', symbol(b, 'FROG_18'), symbol(b, 'FROG_18') + 17],
        ['CAR_17', symbol(b, 'CAR_17'), symbol(b, 'CAR_17') + 16],
        ['CAR_9', symbol(b, 'CAR_9'), symbol(b, 'CAR_9') + 8],
        ['DigitFont', symbol(b, 'DigitFont'), symbol(b, 'DigitFont') + 79],
      ];
      return spans.filter(([, from, to]) => from >> 8 !== to >> 8).map(([name]) => name);
    };
    expect(pages(reference())).toEqual([]);
    expect(pages(spareAbove())).toEqual([]);
    // Known-positives: the art and the loop each pushed 250 bytes into a page.
    const artPushed = patch(
      reference(),
      '    align 256\nArt\n',
      '    align 256\n    ds 250\nArt\n',
    );
    expect(pages(artPushed)).toContain('Blank');
    const loopPushed = patch(
      reference(),
      '    align 16\nLaneLines subroutine',
      '    align 256\n    ds 250\nLaneLines subroutine',
    );
    expect(pages(loopPushed)).toEqual(['LaneLines']);
  });

  it('draws art that is not the same upside down', () => {
    const b = build(reference());
    const bytes = (label: string) => {
      const at = symbol(b, label) - 0xf000;
      return [...b.rom.slice(at, at + 8)];
    };
    const frog = bytes('FrogArt').reverse(); // stored bottom row first
    const car = bytes('CarArt').reverse();
    // Found before compared: eight rows each, and they are the art.
    expect(frog).toEqual(FROG);
    expect(car).toEqual(CAR);
    const sameUpsideDown = (rows: number[]) => rows.join() === [...rows].reverse().join();
    expect([sameUpsideDown(frog), sameUpsideDown(car)]).toEqual([false, false]);
    // Known-positive: the check itself, on art that is.
    expect(sameUpsideDown([0x81, 0x42, 0x24, 0x18, 0x18, 0x24, 0x42, 0x81])).toBe(true);
  });

  it('strobes no HMCLR on an HMOVE line', () => {
    expect(problems(reference(), EVERY_CASE, hmclrOffHmoveLines)).toEqual([]);
    // Known-positive: the WSYNC between the two digits' calls deleted.
    const together = patch(
      reference(),
      '    jsr PosObjectX\n    sta WSYNC               ; keep HMCLR off the HMOVE line\n',
      '    jsr PosObjectX\n',
    );
    expect(problems(together, CASES.slice(0, 1), hmclrOffHmoveLines).length).toBe(2);
  });

  it('spare-above differs from the reference only in ODD_ROW', () => {
    const code = (source: string) =>
      source
        .split('\n')
        .map((line) => line.replace(/;.*$/, '').trimEnd())
        .filter((line) => line !== '');
    const differences = (a: string, b: string) => {
      const [x, y] = [code(a), code(b)];
      if (x.length !== y.length) return [`${x.length} code lines against ${y.length}`];
      return x.flatMap((line, i) => (line === y[i] ? [] : [`${line} / ${y[i]}`]));
    };
    expect(differences(reference(), spareAbove())).toEqual(['ODD_ROW      = 1 / ODD_ROW      = 0']);
    // Known-positive: one more instruction is a difference too.
    const extra = patch(spareAbove(), '    sta CXCLR\n', '    sta CXCLR\n    nop\n');
    expect(differences(reference(), extra).length).toBeGreaterThan(0);
  });
});
