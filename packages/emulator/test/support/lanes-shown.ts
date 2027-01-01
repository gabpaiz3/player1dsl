import { DIGIT_FONT, DIGIT_HEIGHT } from '@player1dsl/runtime';
import type { FrameResult } from '../../src/index.ts';
import { registerName } from '../../src/trace.ts';
import { type Drawn, type DrawnRow, drawn } from './drawn.ts';
import { type LaneRow, laneRows } from './lane-rows.ts';

/**
 * What one frame of `examples/frog-crossing`, or of its two-counter fixture,
 * shows, read from its TIA writes and nothing else: where the frog is drawn,
 * where each lane's car is drawn, what the HUD holds, and whether the frog and a
 * car lit the same pixel.
 *
 * No RAM is read (docs/testing.md, discipline 7). `frog-crossing-behaviour.test.ts`
 * plays both through this, as `rally-behaviour.test.ts` plays rally
 * through `rally-shown.ts`.
 *
 * THE CALLER SAYS WHICH HUD IT EXPECTS: `shownLanes` two digits, `shownLives` a
 * digit and icons. It is never guessed from the picture, because no lives left and
 * a right digit that went missing look the same.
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
 * spells, or icons that are not the example's. The design records boundary
 * smear as a real failure, "102 wrong frames in 600", so a frame that shows one
 * is never silently decoded.
 */
export interface RoadShown {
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
  /** P0 and P1 lit the same pixel of the same line, copies included. */
  readonly contact: boolean;
}

/** The two-counter game, `tests/fixtures/p1/frog-crossing-surface.p1`. */
export interface LanesShown extends RoadShown {
  /** The left digit (crossings, drawn by P0) and the right one (squashes, by P1). */
  readonly score: readonly [number, number];
}

/** The game with lives, `examples/frog-crossing/frog-crossing.p1`. */
export interface LivesShown extends RoadShown {
  /** The one digit: crossings, drawn by P0. */
  readonly score: readonly [number];
  /** The frogs at the top right: 3, 2, 1 or 0. */
  readonly lives: number;
  /** The HUD is the game over's red, on all of its lines and no other. */
  readonly over: boolean;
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

/** A frame's road and HUD rows, which both games read the same way. `rows` is its `laneRows`. */
function shownRoad(frame: FrameResult, rows: readonly LaneRow[], what: string) {
  const seen = drawn(frame);
  const first = frame.vsyncLines + frame.vblankLines;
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

  const road: RoadShown = {
    frog: {
      lane: frogLane,
      pixel: frog[0]?.pixel ?? -1,
      top: frog[0]?.line ?? -1,
      rows: frog.length,
    },
    cars,
    contact: contactOn(frame, seen, rows, what, true),
  };
  return { road, left: seen.p0.filter(hud), right: seen.p1.filter(hud) };
}

export function shownLanes(frame: FrameResult, what: string): LanesShown {
  // The digits: P0 draws the left one, `score p0 at (60, 2)`, and P1 the right,
  // `score p1 at (92, 2)`, inside the HUD.
  const { road, left, right } = shownRoad(frame, laneRows(frame), what);
  const score = [
    digit(left, `${what}, the left digit`),
    digit(right, `${what}, the right digit`),
  ] as const;
  return { ...road, score };
}

/** `sprite frog 8x8`, by its rows that draw something. The eighth is blank. */
const ICON = [0b10000001, 0b01011010, 0b00111100, 0b01111110, 0b00111100, 0b01011010, 0b10000001];
/** "`at (92, 2)`": drawn 3 pixels right of it, its top on the line a digit's is. */
const ICON_PIXEL = 95;
const ICON_TOP = 43;
/** `color green`, `color red` and the scene's `background night`, from the palette. */
const GREEN = 0xc8;
const RED = 0x46;
const NIGHT = 0x00;
/** "One picture for each life left, 16 pixels apart": `NUSIZ1`'s close copies. */
const ICONS: ReadonlyMap<number, number> = new Map([
  [0, 1],
  [1, 2],
  [3, 3],
]);

/** How many whole icons the HUD's P1 rows draw. Throws on a picture that is not the example's. */
function icons(right: readonly DrawnRow[], rows: readonly LaneRow[], first: number, what: string) {
  if (right.length === 0) return 0;
  const art = whole(right, `${what}: the icon`);
  const at = `${art[0]?.pixel} on line ${art[0]?.line}`;
  if (at !== `${ICON_PIXEL} on line ${ICON_TOP}`) throw new Error(`${what}: the icon is at ${at}`);
  const values = art.map((r) => r.value).join();
  if (values !== ICON.join()) throw new Error(`${what}: the icon is not the frog: ${values}`);
  const looks = new Set(
    art.map(
      (r) => `NUSIZ1 ${rows[r.line - first]?.nusiz1}, COLUP1 ${rows[r.line - first]?.colup1}`,
    ),
  );
  for (const [nusiz, count] of ICONS) {
    if ([...looks].join(' / ') === `NUSIZ1 ${nusiz}, COLUP1 ${GREEN}`) return count;
  }
  throw new Error(`${what}: no number of green icons has ${[...looks].join(' / ')}`);
}

/** Whether the HUD is red: all of it and nothing below it, or none of the screen. */
function redBar(frame: FrameResult, rows: readonly LaneRow[], first: number, what: string) {
  // A row holds a line's first pixel. A write further along would tear it.
  for (const w of frame.writes ?? []) {
    if (registerName(w.register) === 'COLUBK' && w.line >= first && w.line <= HUD_END) {
      if (w.pixel >= 0) throw new Error(`${what}: the background changes inside line ${w.line}`);
    }
  }
  const red = rows.flatMap((r) => (r.colubk === RED ? [r.line + first] : []));
  const hud = rows.filter((r) => r.line + first < HUD_END);
  if (red.length === 0 && hud.every((r) => r.colubk === NIGHT)) return false;
  if (red.length > 0 && red.join() === hud.map((r) => r.line + first).join()) return true;
  const shades = [...new Set(hud.map((r) => r.colubk))].join(', ');
  throw new Error(`${what}: the HUD's background is ${shades}, and ${red.length} lines are red`);
}

export function shownLives(frame: FrameResult, what: string): LivesShown {
  const rows = laneRows(frame, ['COLUP1']);
  const { road, left, right } = shownRoad(frame, rows, what);
  const first = frame.vsyncLines + frame.vblankLines;
  return {
    ...road,
    score: [digit(left, `${what}, the left digit`)],
    lives: icons(right, rows, first, what),
    over: redBar(frame, rows, first, what),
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
