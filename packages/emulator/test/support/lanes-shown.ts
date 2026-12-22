import { DIGIT_FONT, DIGIT_HEIGHT } from '@player1dsl/runtime';
import type { FrameResult } from '../../src/index.ts';
import { type Drawn, type DrawnRow, drawn } from './drawn.ts';
import { type LaneRow, laneRows } from './lane-rows.ts';

/**
 * What one frame of `examples/frog-crossing` shows, read from its TIA writes
 * and nothing else: where the frog is drawn, where each lane's car is drawn,
 * the two digits, and whether the frog and a car lit the same pixel.
 *
 * No RAM is read (docs/testing.md, discipline 7). `frog-crossing-behaviour.test.ts`
 * plays the example through this, as `rally-behaviour.test.ts` plays rally
 * through `rally-shown.ts`.
 *
 * THE GEOMETRY IS THIS EXAMPLE'S, written here as literals from the design
 * (docs/superpowers/specs/2026-12-19-lane-crossing-design.md, "The picture" and
 * "The whole example"), never read from the compiler's ledger:
 * - a 12-line HUD on visible lines 0-11, frame lines 40-51 (37 lines of
 *   vertical blank after 3 of VSYNC);
 * - "After the HUD come three lines": frame lines 52-54, the entry;
 * - "Ten lanes share 161 lines in the example, so each gets 16 and the start
 *   gets 17": the goal on 55-70;
 * - "A lane with traffic is preceded by two boundary lines": lane k (1-8) on
 *   55 + 18k to 70 + 18k, its boundary the two lines above it;
 * - "A lane without traffic has no boundary": the start on 215-231.
 *
 * It REFUSES, by throwing with `what` in the message, every picture the
 * design calls wrong: a frog in two lanes or on a boundary, a car off its lane,
 * a torn or broken object, a traffic lane with no car, and a digit no glyph
 * spells. The design records boundary smear as a real failure, "102 wrong
 * frames in 600", so a frame that shows one is never silently decoded.
 */
export interface LanesShown {
  /** The frog: its lane (0 the goal, 9 the start), leftmost pixel, top frame line and lit rows. */
  readonly frog: {
    readonly lane: number;
    readonly pixel: number;
    readonly top: number;
    readonly rows: number;
  };
  /** Each traffic lane's car: its first copy's leftmost pixel, `COLUP1` and `NUSIZ1`. */
  readonly cars: ReadonlyMap<
    number,
    {
      readonly pixel: number;
      readonly colour: number;
      readonly nusiz: number;
      readonly top: number;
      readonly rows: number;
    }
  >;
  /** The left digit (crossings, drawn by P0) and the right one (squashes, by P1). */
  readonly score: readonly [number, number];
  /** P0 and P1 lit the same pixel of the same line, copies included. */
  readonly contact: boolean;
}

/** The HUD's last frame line is 51: "band hud height 12" from frame line 40. */
export const HUD_END = 52;
/** The goal's top frame line: the HUD, then "three lines". */
export const GOAL_TOP = 55;
/** Every lane is 16 lines; a traffic lane is preceded by two boundary lines. */
export const LANE_HEIGHT = 16;
export const LANE_PITCH = LANE_HEIGHT + 2;
/** The start: lane 9, "17", directly below lane 8 with no boundary. */
export const START_LANE = 9;
export const START_TOP = GOAL_TOP + LANE_PITCH * 8 + LANE_HEIGHT; // 215
export const START_LAST = START_TOP + 16; // 231
export const SCREEN = 160;

/** The top frame line of lane `k` (0 the goal, 9 the start). */
export function laneTop(k: number): number {
  return k === START_LANE ? START_TOP : GOAL_TOP + LANE_PITCH * k;
}

/** The lane a frame line below the HUD lies in, or a word for where else it is. */
export function laneOf(line: number): number | 'entry' | 'boundary' | 'off' {
  if (line >= HUD_END && line < GOAL_TOP) return 'entry';
  if (line >= START_TOP && line <= START_LAST) return START_LANE;
  for (let k = 0; k < START_LANE; k += 1) {
    const top = laneTop(k);
    if (line >= top && line < top + LANE_HEIGHT) return k;
    if (k > 0 && line >= top - 2 && line < top) return 'boundary';
  }
  return 'off';
}

/**
 * `NUSIZ1`'s copies, as offsets from the first: the hardware's, "16, 32 or 64
 * pixels apart" (the design, "copies"). 5 and 7 are double and quad width,
 * which no lane asks for: they throw rather than being read as one copy.
 */
const COPIES: ReadonlyMap<number, readonly number[]> = new Map([
  [0, [0]],
  [1, [0, 16]],
  [2, [0, 32]],
  [3, [0, 16, 32]],
  [4, [0, 64]],
  [6, [0, 32, 64]],
]);

/** The pixels a GRP byte lights from `pixel`, bit 7 first, wrapping at 160. */
function lit(pixel: number, value: number): number[] {
  const on: number[] = [];
  for (let c = 0; c < 8; c += 1) if ((value & (0x80 >> c)) !== 0) on.push((pixel + c) % SCREEN);
  return on;
}

/** One unbroken run at one pixel: anything else is a torn or doubled object. */
function whole(rows: readonly DrawnRow[], what: string): DrawnRow[] {
  const first = rows[0];
  const last = rows.at(-1);
  if (!first || !last) throw new Error(`${what} is not drawn`);
  if (last.line - first.line + 1 !== rows.length) throw new Error(`${what} has a gap in it`);
  const pixels = [...new Set(rows.map((r) => r.pixel))];
  if (pixels.length !== 1) throw new Error(`${what} is torn: drawn at pixels ${pixels.join(', ')}`);
  return [...rows];
}

/** The digit a HUD glyph's rows spell, matched against the font. */
function digit(rows: readonly DrawnRow[], what: string): number {
  const glyph = rows.map((r) => r.value);
  const value = DIGIT_FONT.findIndex((d) => d.join() === glyph.join());
  if (glyph.length !== DIGIT_HEIGHT || value < 0) {
    throw new Error(`${what}: no digit is drawn ${glyph.join()}`);
  }
  return value;
}

/** The copy offsets a line's `NUSIZ1` gives. Throws on a value no lane uses. */
function copiesOf(nusiz: number, line: number, what: string): readonly number[] {
  const offsets = COPIES.get(nusiz);
  if (!offsets) throw new Error(`${what}: line ${line} has NUSIZ1 ${nusiz}, which no lane uses`);
  return offsets;
}

function contactOn(
  frame: FrameResult,
  seen: Drawn,
  rows: readonly LaneRow[],
  what: string,
  withCopies: boolean,
): boolean {
  const first = frame.vsyncLines + frame.vblankLines;
  const frog = new Map<number, Set<number>>();
  for (const row of seen.p0) frog.set(row.line, new Set(lit(row.pixel, row.value)));
  return seen.p1.some((row) => {
    const p0 = frog.get(row.line);
    if (!p0) return false;
    const held = rows[row.line - first];
    if (!held)
      throw new Error(`${what}: P1 is drawn on frame line ${row.line}, off the visible lines`);
    const offsets = withCopies ? copiesOf(held.nusiz1, row.line, what) : [0];
    return offsets.some((offset) =>
      lit((row.pixel + offset) % SCREEN, row.value).some((pixel) => p0.has(pixel)),
    );
  });
}

export function shownLanes(frame: FrameResult, what: string): LanesShown {
  const seen = drawn(frame);
  const first = frame.vsyncLines + frame.vblankLines;
  const rows = laneRows(frame);
  const hud = (r: DrawnRow) => r.line < HUD_END;

  // The frog: every P0 row below the HUD, in one lane and never between lanes.
  const frogRows = seen.p0.filter((r) => !hud(r));
  const frogLanes = new Set<number>();
  for (const r of frogRows) {
    const lane = laneOf(r.line);
    if (typeof lane !== 'number') {
      throw new Error(`${what}: a frog row on frame line ${r.line}, a ${lane} line`);
    }
    frogLanes.add(lane);
  }
  if (frogLanes.size > 1) {
    throw new Error(
      `${what}: frog rows in lanes ${[...frogLanes].sort((a, b) => a - b).join(' and ')}`,
    );
  }
  const frog = whole(frogRows, `${what}: the frog`);
  const [frogLane = -1] = frogLanes;

  // The cars: every P1 row below the HUD, inside a traffic lane.
  const byLane = new Map<number, DrawnRow[]>();
  for (const r of seen.p1.filter((row) => !hud(row))) {
    const lane = laneOf(r.line);
    if (typeof lane !== 'number' || lane === 0 || lane === START_LANE) {
      const where =
        typeof lane === 'number' ? `lane ${lane}, which has no traffic` : `a ${lane} line`;
      throw new Error(`${what}: a car row on frame line ${r.line}, ${where}`);
    }
    byLane.set(lane, [...(byLane.get(lane) ?? []), r]);
  }
  const cars = new Map<
    number,
    { pixel: number; colour: number; nusiz: number; top: number; rows: number }
  >();
  for (let lane = 1; lane < START_LANE; lane += 1) {
    const car = whole(byLane.get(lane) ?? [], `${what}: lane ${lane}'s car`);
    const top = car[0] as DrawnRow;
    const held = rows[top.line - first];
    if (!held) throw new Error(`${what}: lane ${lane}'s car is drawn outside the visible lines`);
    copiesOf(held.nusiz1, top.line, what);
    cars.set(lane, {
      pixel: top.pixel,
      colour: held.colup1,
      nusiz: held.nusiz1,
      top: top.line,
      rows: car.length,
    });
  }

  // The digits: P0 draws the left one, `score p0 at (60, 2)`, and P1 the right,
  // `score p1 at (92, 2)`, inside the HUD.
  const left = seen.p0.filter(hud);
  const right = seen.p1.filter(hud);
  const score = [
    digit(left, `${what}, the left digit`),
    digit(right, `${what}, the right digit`),
  ] as const;

  return {
    frog: {
      lane: frogLane,
      pixel: frog[0]?.pixel ?? -1,
      top: frog[0]?.line ?? -1,
      rows: frog.length,
    },
    cars,
    score,
    contact: contactOn(frame, seen, rows, what, true),
  };
}

/**
 * `contact` with every car drawn as its first copy alone. It exists only so a
 * test can show that the copies path is exercised: with copies ignored, the
 * decoder must disagree with the score somewhere.
 */
export function contactIgnoringCopies(frame: FrameResult): boolean {
  return contactOn(frame, drawn(frame), laneRows(frame), 'ignoring copies', false);
}
