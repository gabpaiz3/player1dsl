import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { assembleSource } from '@player1dsl/assembler';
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
import { LANE_CASES, type LaneCase } from './support/lane-cases.ts';
import { fixtureSource, ROM_SOURCES } from './support/roms.ts';

/**
 * `examples/frog-crossing/reference/lanes-no-hud.asm`, the lanes scene with no
 * HUD that lane crossing's phase C2 compiles, against the frame table written
 * into its header before it was first assembled (the C2 plan's prediction).
 * The checks are `lanes-reference.test.ts`'s, re-tabled: one entry line, then
 * lanes of 18, lane 7 of 9 and the start of 24. Results are in
 * docs/kernel-measurements.md, "Lane crossing with no HUD".
 *
 * Every check runs phase B's 44 cases (`LANE_CASES`, scores left out: this
 * scene has none) on two consecutive frames, and each is also run on a ROM it
 * must reject, built from this source patched.
 */

// --- The predictions, as data -------------------------------------------------

const BACKGROUND = 0x00;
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
  readonly car?: { readonly colour: number; readonly nusiz: number; readonly copies: number[] };
}

/** The frame table in lanes-no-hud.asm's header. */
const LANES: readonly Lane[] = [
  { index: 0, first: 1, height: 18, colour: GRASS, top: 5 },
  {
    index: 1,
    first: 21,
    height: 18,
    colour: ASPHALT,
    top: 5,
    car: { colour: RED, nusiz: 0, copies: [0] },
  },
  {
    index: 2,
    first: 41,
    height: 18,
    colour: TARMAC,
    top: 5,
    car: { colour: YELLOW, nusiz: 1, copies: [0, 16] },
  },
  {
    index: 3,
    first: 61,
    height: 18,
    colour: ASPHALT,
    top: 5,
    car: { colour: BLUE, nusiz: 2, copies: [0, 32] },
  },
  { index: 4, first: 79, height: 18, colour: VERGE, top: 5 },
  {
    index: 5,
    first: 99,
    height: 18,
    colour: TARMAC,
    top: 5,
    car: { colour: YELLOW, nusiz: 0, copies: [0] },
  },
  {
    index: 6,
    first: 119,
    height: 18,
    colour: ASPHALT,
    top: 5,
    car: { colour: BLUE, nusiz: 6, copies: [0, 32, 64] },
  },
  {
    index: 7,
    first: 139,
    height: 9,
    colour: TARMAC,
    top: 0,
    car: { colour: RED, nusiz: 0, copies: [0] },
  },
  {
    index: 8,
    first: 150,
    height: 18,
    colour: ASPHALT,
    top: 5,
    car: { colour: YELLOW, nusiz: 4, copies: [0, 64] },
  },
  { index: 9, first: 168, height: 24, colour: GRASS, top: 8 },
];
const TRAFFIC = LANES.filter((l) => l.car);
const lane = (index: number): Lane => {
  const found = LANES[index];
  if (!found) throw new Error(`no lane ${index}`);
  return found;
};

/** The one line before lane 0. */
const ENTRY = 0;
const BOUNDARIES = TRAFFIC.flatMap((l) => [l.first - 2, l.first - 1]);

/** All 192 COLUBK values, from the frame table. */
function expectedColubk(background = BACKGROUND): number[] {
  const colours: (number | undefined)[] = new Array(192).fill(undefined);
  colours[ENTRY] = background;
  for (const [i, l] of LANES.entries()) {
    for (let row = 0; row < l.height; row += 1) colours[l.first + row] = l.colour;
    if (l.car) {
      colours[l.first - 2] = lane(i - 1).colour; // the lane above's colour
      colours[l.first - 1] = 0x00; // the HMOVE line
    }
  }
  const missing = colours.flatMap((c, line) => (c === undefined ? [line] : []));
  if (missing.length > 0) throw new Error(`the frame table leaves ${missing.join()} out`);
  if (colours.length !== 192) throw new Error(`the frame table is ${colours.length} lines`);
  return colours as number[];
}

// --- Cases --------------------------------------------------------------------

/** Phase B's 44: 24 with one car x in every lane, then 20 with a different x in each. */
const SAME_X = LANE_CASES.slice(0, 24);
const WIDE = LANE_CASES.slice(24);
const describeCase = (c: LaneCase) =>
  `frog in ${c.frogLane} at ${c.frogX}, cars ${Object.values(c.carX).join('/')}`;

// --- Building and running -----------------------------------------------------

const REFERENCE = 'lanes-no-hud';
const reference = () => fixtureSource(REFERENCE);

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

/** Two traced frames of a case, after two to settle. No scores are written: there are none. */
function run(source: string, c: LaneCase): Run {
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
  cases: readonly LaneCase[],
  check: (frame: FrameResult, c: LaneCase, r: Run, i: number) => string[],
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

/**
 * What every visible line starts with, replayed from THIS frame's writes as
 * `support/lane-rows.ts` does: a write in horizontal blank counts for its line,
 * one at a visible pixel from the next.
 *
 * Unlike `laneRows`, a register this frame has not written yet is `undefined`
 * rather than a refusal. With no HUD, COLUP1 is first written at lane 1's
 * boundary, and no line before it shows P1; `laneRows` would refuse line 0.
 * The strictness is kept where it matters: every check compares a register
 * against a number, and `undefined` is never one.
 */
interface Held {
  readonly line: number;
  readonly colubk?: number;
  readonly colup0?: number;
  readonly colup1?: number;
  readonly grp0?: number;
  readonly grp1?: number;
  readonly nusiz1?: number;
}
const HELD = {
  COLUBK: 'colubk',
  COLUP0: 'colup0',
  COLUP1: 'colup1',
  GRP0: 'grp0',
  GRP1: 'grp1',
  NUSIZ1: 'nusiz1',
} as const;
function heldRows(frame: FrameResult): Held[] {
  const writes = frame.writes ?? [];
  if (writes.length === 0) throw new Error('the frame was not traced');
  const first = firstVisible(frame);
  const held: Record<string, number> = {};
  const rows: Held[] = [];
  const apply = (register: number, value: number) => {
    const field = HELD[registerName(register) as keyof typeof HELD];
    if (field) held[field] = value;
  };
  let next = 0;
  for (let line = 0; line < frame.scanlines; line += 1) {
    const later: { register: number; value: number }[] = [];
    for (let w = writes[next]; w && w.line === line; w = writes[++next]) {
      if (w.pixel < 0) apply(w.register, w.value);
      else later.push(w);
    }
    const visible = line - first;
    if (visible >= 0 && visible < frame.visibleLines) rows.push({ line: visible, ...held });
    for (const w of later) apply(w.register, w.value);
  }
  return rows;
}

const hex = (value: number | undefined) =>
  value === undefined ? 'unwritten' : `$${value.toString(16)}`;

// --- The checks ----------------------------------------------------------------

function frameLength(frame: FrameResult): string[] {
  const split = [frame.vsyncLines, frame.vblankLines, frame.visibleLines, frame.overscanLines];
  return frame.scanlines === 262 && split.join('/') === '3/37/192/30'
    ? []
    : [`${frame.scanlines} lines, ${split.join('/')}`];
}

function colours(background = BACKGROUND) {
  const want = expectedColubk(background);
  return (frame: FrameResult): string[] => {
    const rows = heldRows(frame);
    if (rows.length !== 192) return [`${rows.length} visible lines`];
    return rows.flatMap((row) =>
      row.colubk === want[row.line]
        ? []
        : [`line ${row.line} COLUBK ${hex(row.colubk)}, not ${hex(want[row.line])}`],
    );
  };
}

/** GRP0 and GRP1 are 0 on the entry line and on every boundary line. */
function quietLines(frame: FrameResult): string[] {
  const quiet = new Set([ENTRY, ...BOUNDARIES]);
  return heldRows(frame).flatMap((row) =>
    quiet.has(row.line) && (row.grp0 !== 0 || row.grp1 !== 0)
      ? [`line ${row.line} GRP0 ${hex(row.grp0)} GRP1 ${hex(row.grp1)}`]
      : [],
  );
}

/** Each car on its lane's lines `top` to `top + 7`, top row first, at x + 3; no P1 elsewhere. */
function carsAt(frame: FrameResult, c: LaneCase): string[] {
  const { p1 } = rowsOf(frame);
  const found: string[] = [];
  for (const l of TRAFFIC) {
    const inLane = p1.filter((r) => r.line >= l.first && r.line < l.first + l.height);
    const want = CAR.map((value, row) => ({
      line: l.first + l.top + row,
      pixel: ((c.carX[l.index] ?? 0) + 3) % 160,
      value,
    }));
    if (JSON.stringify(inLane) !== JSON.stringify(want))
      found.push(`lane ${l.index}: ${JSON.stringify(inLane.map((r) => [r.line, r.pixel]))}`);
  }
  const outside = p1.filter(
    (r) => !TRAFFIC.some((l) => r.line >= l.first && r.line < l.first + l.height),
  );
  if (outside.length > 0)
    found.push(`P1 drawn outside traffic lanes on ${outside.map((r) => r.line).join()}`);
  return found;
}

function carColours(frame: FrameResult): string[] {
  const rows = heldRows(frame);
  const found: string[] = [];
  for (const l of TRAFFIC) {
    for (let line = l.first; line < l.first + l.height; line += 1) {
      const colup1 = rows[line]?.colup1;
      if (colup1 !== l.car?.colour)
        found.push(`lane ${l.index} line ${line} COLUP1 ${hex(colup1)}`);
    }
  }
  return found;
}

/** COLUP0 is the frog's on every visible line, written in this frame. */
function p0Colours(frame: FrameResult): string[] {
  return heldRows(frame).flatMap((row) =>
    row.colup0 === FROG_COLOUR ? [] : [`line ${row.line} COLUP0 ${hex(row.colup0)}`],
  );
}

/**
 * The frog's HMOVE on frame line 6, in vertical blank; then one on each
 * boundary's second line, and no other. All at clock 6.
 */
function hmoves(frame: FrameResult): string[] {
  const first = firstVisible(frame);
  const all = (frame.writes ?? []).filter((w) => registerName(w.register) === 'HMOVE');
  const blank = all.filter((w) => w.line < first).map((w) => w.line);
  const shown = all
    .filter((w) => w.line >= first)
    .map((w) => ({ line: w.line - first, clock: w.clock }));
  const want = TRAFFIC.map((l) => l.first - 1);
  const found: string[] = [];
  if (blank.join() !== '6') found.push(`HMOVE in vertical blank on frame lines ${blank.join()}`);
  if (shown.map((w) => w.line).join() !== want.join())
    found.push(`HMOVE on visible lines ${shown.map((w) => w.line).join()}`);
  for (const w of all)
    if (w.clock !== 6) found.push(`frame line ${w.line} HMOVE at clock ${w.clock}`);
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
  const rows = heldRows(frame);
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

/** The frog only in its lane, on lane lines `top` to `top + 7`, at frog_x + 3. */
function frogAt(frame: FrameResult, c: LaneCase): string[] {
  const l = lane(c.frogLane);
  const { p0 } = rowsOf(frame);
  const want = FROG.map((value, row) => ({
    line: l.first + l.top + row,
    pixel: c.frogX + 3,
    value,
  }));
  return JSON.stringify(p0) === JSON.stringify(want)
    ? []
    : [`frog drawn on ${JSON.stringify(p0.map((r) => [r.line, r.pixel, r.value]))}`];
}

const HBLANK_ONLY = new Set(['COLUBK', 'GRP0', 'GRP1', 'NUSIZ1', 'COLUP1']);
function inBlank(frame: FrameResult): string[] {
  const first = firstVisible(frame);
  const writes = frame.writes ?? [];
  const late = writes.filter((w) => {
    const line = w.line - first;
    if (line < 0 || line >= 192) return false;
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
  const hmoveLines = new Set(
    writes.filter((w) => registerName(w.register) === 'HMOVE').map((w) => w.line),
  );
  const hmclrs = writes.filter((w) => registerName(w.register) === 'HMCLR').map((w) => w.line);
  return [
    ...(hmclrs.length === 8 ? [] : [`${hmclrs.length} HMCLRs, not 8`]), // the frog's and 7 cars'
    ...hmclrs.filter((line) => hmoveLines.has(line)).map((line) => `HMCLR on HMOVE line ${line}`),
  ];
}

// --- Known-positive sources ----------------------------------------------------

/** Lane 0 entered without its full height: one line short, so a 191-line visible region. */
const LANE0 = '    ldx #GRASS\n    ldy #LANE_H - 1\n    jsr LaneLines           ; lines 1-18';
const laneZeroShort = () => patch(reference(), LANE0, LANE0.replace('#LANE_H - 1', '#LANE_H - 2'));

// --- The tests ----------------------------------------------------------------

const root = fileURLToPath(new URL('../../..', import.meta.url));
const NO_HUD_P1 = 'tests/fixtures/p1/lanes/no-hud.p1';

describe('the no-HUD reference lane kernel, examples/frog-crossing/reference/lanes-no-hud.asm', () => {
  it('reads 44 cases, 20 of them with a different x in every traffic lane', () => {
    expect(LANE_CASES).toHaveLength(44);
    expect(WIDE).toHaveLength(20);
    expect(WIDE.every((c) => new Set(Object.values(c.carX)).size === TRAFFIC.length)).toBe(true);
    // There are no scores in this scene, so none is written.
    expect(build(reference()).symbols.has('p0_score')).toBe(false);
  });

  it('is 4096 bytes, 262 lines split 3/37/192/30, in every case', () => {
    expect(build(reference()).rom.length).toBe(4096);
    expect(problems(reference(), LANE_CASES, frameLength)).toEqual([]);

    // Known-positive: lane 0 one line short, as if it began on line 0 with no
    // entry line: the visible region is 191 lines.
    const short = problems(laneZeroShort(), SAME_X.slice(0, 1), frameLength);
    expect(short).toEqual([
      expect.stringContaining('261 lines, 3/37/191/30'),
      expect.stringContaining('261 lines, 3/37/191/30'),
    ]);
  });

  it('colours every visible line as the frame table says: the entry line, then the lanes', () => {
    const want = expectedColubk();
    expect([want[0], want[1], want[18], want[19], want[20], want[21]]).toEqual([
      BACKGROUND,
      GRASS,
      GRASS,
      GRASS,
      0,
      ASPHALT,
    ]);
    // Lane 5 follows the lane without traffic: its first boundary line has
    // lane 4's colour.
    expect([want[96], want[97], want[98], want[99]]).toEqual([VERGE, VERGE, 0, TARMAC]);
    expect(want.slice(168)).toEqual(new Array(24).fill(GRASS));
    expect(problems(reference(), LANE_CASES, colours())).toEqual([]);

    // On a black background the entry line is indistinguishable from a black
    // HMOVE line; held again on a background of $02.
    const grey = patch(reference(), 'BACKGROUND   = $00', 'BACKGROUND   = $02');
    expect(problems(grey, SAME_X.slice(0, 4), colours(0x02))).toEqual([]);
    // And the grey kernel is not accepted against a black table: only line 0 differs.
    const greyFound = problems(grey, SAME_X.slice(0, 1), colours());
    expect(greyFound).toHaveLength(2);
    expect(greyFound.every((p) => p.endsWith('line 0 COLUBK $2, not $0'))).toBe(true);

    // Known-positives: lane 4 in the last traffic lane's colour, and lane 0 one line short.
    const asphalt = patch(reference(), '    ldx #VERGE ', '    ldx #ASPHALT ');
    // Lane 4's 18 lines and line 97, lane 5's first boundary line, which
    // carries lane 4's colour. (Written first as 2 * 18: the test's count
    // forgot line 97, and the run said 38. The kernel was not changed.)
    expect(problems(asphalt, SAME_X.slice(0, 1), colours()).length).toBe(2 * 19);
    expect(problems(laneZeroShort(), SAME_X.slice(0, 1), colours())).toEqual([
      expect.stringContaining('191 visible lines'),
      expect.stringContaining('191 visible lines'),
    ]);
  });

  it('holds GRP0 and GRP1 at 0 on the entry line and every boundary line', () => {
    expect(BOUNDARIES).toHaveLength(14);
    expect(problems(reference(), LANE_CASES, quietLines)).toEqual([]);

    // Known-positive: the spike's centring (ODD_ROW 0) draws lane 7's art on
    // its last line, and the boundary below smears it on 148 and 149.
    const spike = patch(reference(), 'ODD_ROW      = 1', 'ODD_ROW      = 0');
    const frogIn7 = SAME_X.filter((c) => c.frogLane === 7);
    const smear = problems(spike, frogIn7, quietLines);
    expect(smear).toHaveLength(frogIn7.length * 2 * 2);
    expect(smear.every((p) => /line 14[89] GRP0 \$c3 GRP1 \$66$/.test(p))).toBe(true);

    // Known-positive: the clean-up's GRP0 write left out, so line 0 shows the
    // start's last row of the frame before: never written, here, this frame.
    const noClear = patch(reference(), '    sta GRP0                ; in this line', '    nop ;');
    expect(problems(noClear, SAME_X.slice(0, 1), quietLines)).toEqual([
      expect.stringContaining('line 0 GRP0 unwritten'),
      expect.stringContaining('line 0 GRP0 unwritten'),
    ]);
  });

  it('draws each car top row first, at (traffic_x_i + 3) mod 160, and P1 nowhere else', () => {
    expect(problems(reference(), LANE_CASES, carsAt)).toEqual([]);
    // Known-positive: lane 3 placed from lane 2's x. One x in every lane
    // cannot see it; the wide cases can.
    const crossed = patch(
      reference(),
      '    lda traffic_x_3\n    jsr PosLaneX',
      '    lda traffic_x_2\n    jsr PosLaneX',
    );
    expect(problems(crossed, SAME_X, carsAt)).toEqual([]);
    const crossedFound = problems(crossed, WIDE, carsAt);
    expect(crossedFound).toHaveLength(WIDE.length * 2);
    expect(crossedFound.every((p) => p.includes(': lane 3: '))).toBe(true);
    // Known-positive: lane 1's car pointer one row low, the spike's way.
    const low = patch(
      reference(),
      '    lda #<CAR_18\n    sta carPtr\n    lda #<Blank\n    ldy frog_lane\n    cpy #1',
      '    lda #<CAR_18+1\n    sta carPtr\n    lda #<Blank\n    ldy frog_lane\n    cpy #1',
    );
    expect(problems(low, SAME_X.slice(0, 1), carsAt)).toHaveLength(2);
  });

  it("draws each car in its own lane's colour", () => {
    expect(problems(reference(), LANE_CASES, carColours)).toEqual([]);
    // Known-positive: lane 2's car colour written one lane late.
    const late = patch(
      patch(reference(), "    ldx #YELLOW             ; lane 2's", "    ldx #RED ; lane 2's"),
      "    ldx #BLUE               ; lane 3's",
      "    ldx #YELLOW ; lane 3's",
    );
    const found = problems(late, SAME_X.slice(0, 1), carColours);
    expect(found.some((p) => p.includes('lane 2 line 41'))).toBe(true);
    expect(found.some((p) => p.includes('lane 3 line 61'))).toBe(true);
  });

  it('wraps copies 16, 32 and 64 pixels apart', () => {
    const at150 = LANE_CASES.filter((c) => c.carX[2] === 150);
    expect(at150.length).toBeGreaterThan(5);
    expect(problems(reference(), LANE_CASES, copies)).toEqual([]);
    // Known-positive: lane 2 left at one copy.
    const single = patch(reference(), '    ldy #$01\n', '    ldy #$00\n');
    expect(problems(single, at150, copies).length).toBeGreaterThan(0);
  });

  it('draws the frog only in its lane, at frog_x + 3', () => {
    expect(problems(reference(), LANE_CASES, frogAt)).toEqual([]);
    // In lane 0 its art is on lines 6-13; in the start on 176-183.
    const lines = (frogLane: number) => {
      const c = { ...(SAME_X[0] as LaneCase), frogLane, frogX: 76 };
      const p0 = rowsOf(run(reference(), c).frames[1] as FrameResult).p0;
      return [p0[0]?.line, p0.at(-1)?.line, [...new Set(p0.map((r) => r.pixel))]];
    };
    expect([lines(0), lines(7), lines(9)]).toEqual([
      [6, 13, [79]],
      [139, 146, [79]],
      [176, 183, [79]],
    ]);

    // Known-positives: lane 6's compare off by one, and lane 5's pointer left
    // at Blank. Only the wide cases put the frog in lanes 5 and 6.
    const inLanes = (found: string[]) => [...new Set(found.map((p) => p.split(' at ')[0]))];
    const offByOne = patch(reference(), '    cpy #6\n', '    cpy #5\n');
    expect(problems(offByOne, SAME_X, frogAt)).toEqual([]);
    expect(inLanes(problems(offByOne, WIDE, frogAt))).toEqual(['frog in 5', 'frog in 6']);
    const blank5 = patch(reference(), '    lda #<FROG_18\n.frog5', '    lda #<Blank\n.frog5');
    const blankFound = problems(blank5, WIDE, frogAt);
    expect(inLanes(blankFound)).toEqual(['frog in 5']);
    expect(blankFound.every((p) => p.endsWith('frog drawn on []'))).toBe(true);
    // Known-positive: lane 0's pointer chosen against lane 1: the frog in the
    // goal is drawn nowhere.
    const goal = patch(reference(), '    cpy #0\n', '    cpy #1\n');
    const goalFound = problems(
      goal,
      LANE_CASES.filter((c) => c.frogLane === 0),
      frogAt,
    );
    expect(goalFound.length).toBeGreaterThan(0);
  });

  it("writes COLUP0 in the frog's colour in vertical blank, for every visible line", () => {
    expect(problems(reference(), LANE_CASES, p0Colours)).toEqual([]);
    // Known-positive: the COLUP0 write deleted. The value would survive from
    // reset, but this frame never wrote it.
    const none = patch(reference(), '    sta COLUP0              ; P0 is only ever the frog', '');
    expect(problems(none, SAME_X.slice(0, 1), p0Colours)).toHaveLength(2 * 192);
    const red = patch(reference(), 'FROG_COLOUR  = $C8', 'FROG_COLOUR  = $46');
    expect(problems(red, SAME_X.slice(0, 1), p0Colours)).toHaveLength(2 * 192);
  });

  it("strobes the frog's HMOVE in vertical blank and each boundary's at clock 6, at every x", () => {
    expect(problems(reference(), LANE_CASES, hmoves)).toEqual([]);
    // Known-positive: a second nop at the end of PosLaneX's far path.
    const FAR_NOP = '    nop                     ; cycles 75 and 76: the end of line 1\n';
    const late = patch(reference(), FAR_NOP, `${FAR_NOP}    nop\n`);
    const at = (x: number) => SAME_X.filter((c) => c.carX[1] === x).slice(0, 1);
    expect(problems(late, at(149), hmoves)).toEqual([]);
    const lateFound = problems(late, at(150), hmoves);
    expect(lateFound).toHaveLength(TRAFFIC.length * 2);
    expect(lateFound.every((p) => p.endsWith('HMOVE at clock 12'))).toBe(true);
    // Known-positive: the frog placed on visible line 0, as after a HUD. Its
    // HMOVE moves out of vertical blank (and the frame grows).
    const visibleFrog = patch(
      patch(reference(), '    lda frog_x\n    ldx #0\n    jsr PosObjectX\n', ''),
      '    ; === Line 0',
      '    lda frog_x\n    ldx #0\n    jsr PosObjectX\n    ; === Line 0',
    );
    expect(problems(visibleFrog, SAME_X.slice(0, 1), hmoves).length).toBeGreaterThan(0);
  });

  it('sets the P0/P1 latch exactly when the frog overlaps a car in its own lane', () => {
    const DEFAULT_CARS = { 1: 0, 2: 20, 3: 40, 5: 80, 6: 100, 7: 120, 8: 140 };
    const at = (frogLane: number, frogX: number, cars: Record<number, number>): LaneCase => ({
      frogLane,
      frogX,
      carX: { ...DEFAULT_CARS, ...cars },
      scores: [0, 0],
    });
    const hits = (source: string, c: LaneCase) => run(source, c).hits;
    expect(hits(reference(), at(1, 40, { 1: 40 }))).toEqual([1, 1]); // overlap
    expect(hits(reference(), at(1, 100, { 1: 40 }))).toEqual([0, 0]); // none
    expect(hits(reference(), at(2, 40, { 1: 40, 2: 100 }))).toEqual([0, 0]); // a lane below
    const lane8 = at(7, 40, { 7: 120, 8: 40 });
    expect(hits(reference(), lane8)).toEqual([0, 0]);
    // Known-positive: the spike's centring smears both row 7s through 148 and
    // 149, where P1 already stands at lane 8's x.
    const spike = patch(reference(), 'ODD_ROW      = 1', 'ODD_ROW      = 0');
    expect(hits(spike, lane8)).toEqual([1, 1]);
  });

  it('writes COLUBK, GRP0, GRP1, NUSIZ1 and COLUP1 only in horizontal blank on every visible line', () => {
    expect(problems(reference(), LANE_CASES, inBlank)).toEqual([]);
    // Known-positive: three nops ahead of the lane loop's COLUBK put it at clock 72.
    const LOOP_COLUBK = '    stx COLUBK              ;  3  cycle 19';
    const threeNops = patch(reference(), LOOP_COLUBK, `    nop\n    nop\n    nop\n${LOOP_COLUBK}`);
    expect(problems(threeNops, SAME_X.slice(0, 1), inBlank).length).toBeGreaterThan(0);
  });

  it('places the lane loop and the art tables on single pages', () => {
    const pages = (source: string) => {
      const b = build(source);
      const spans: [string, number, number][] = [
        ['LaneLines', symbol(b, 'LaneLines'), symbol(b, 'LaneLines.done')],
        ['Blank', symbol(b, 'Blank'), symbol(b, 'Blank') + 23],
        ['FROG_18', symbol(b, 'FROG_18'), symbol(b, 'FROG_18') + 17],
        ['FROG_9', symbol(b, 'FROG_9'), symbol(b, 'FROG_9') + 8],
        ['FROG_24', symbol(b, 'FROG_24'), symbol(b, 'FROG_24') + 23],
        ['CAR_18', symbol(b, 'CAR_18'), symbol(b, 'CAR_18') + 17],
        ['CAR_9', symbol(b, 'CAR_9'), symbol(b, 'CAR_9') + 8],
      ];
      return spans.filter(([, from, to]) => from >> 8 !== to >> 8).map(([name]) => name);
    };
    expect(pages(reference())).toEqual([]);
    const artPushed = patch(
      reference(),
      '    align 256\nArt\n',
      '    align 256\n    ds 250\nArt\n',
    );
    expect(pages(artPushed)).toContain('Blank');
  });

  it('strobes 8 HMCLRs a frame, none on an HMOVE line', () => {
    expect(problems(reference(), LANE_CASES, hmclrOffHmoveLines)).toEqual([]);
    // Known-positive: lane 1 placed with a call whose HMCLR lands on the HMOVE
    // line: PosLaneX entered a second time, back to back.
    const twice = patch(
      reference(),
      '    lda traffic_x_1\n    jsr PosLaneX ',
      '    lda traffic_x_1\n    jsr PosLaneX\n    lda traffic_x_1\n    jsr PosLaneX ',
    );
    const twiceFound = problems(twice, SAME_X.slice(0, 1), hmclrOffHmoveLines);
    expect(twiceFound.some((p) => p.endsWith('9 HMCLRs, not 8'))).toBe(true);
    expect(twiceFound.some((p) => /HMCLR on HMOVE line \d+$/.test(p))).toBe(true);
  });

  it('carries no-hud.p1 in its header', () => {
    const asm = reference().split('\n');
    const start = asm.findIndex((line) => line.startsWith(';   game "Frog Crossing"'));
    const end = asm.findIndex((line, i) => i > start && line.startsWith('; ----'));
    expect(start).toBeGreaterThan(0);
    const header = asm
      .slice(start, end)
      .map((line) => line.replace(/^; {0,3}/, ''))
      .join('\n')
      .trimEnd();
    expect(header.split('\n').length).toBeGreaterThan(55);
    const fixture = readFileSync(`${root}/${NO_HUD_P1}`, 'utf8');
    const body = fixture
      .split('\n')
      .filter((_line, i, all) => !all.slice(0, i + 1).every((l) => l.startsWith('#')))
      .join('\n')
      .trimEnd();
    expect(body).toBe(header);
  });
});
