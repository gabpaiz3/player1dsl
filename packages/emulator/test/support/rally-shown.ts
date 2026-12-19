import { DIGIT_FONT, DIGIT_HEIGHT } from '@player1dsl/runtime';
import type { FrameResult } from '../../src/index.ts';
import { type DrawnRow, drawn } from './drawn.ts';
import { FIELD_ENTRY_LINE, FIELD_LAST_LINE } from './field-band.ts';

/**
 * What one frame of rally shows, read from its TIA writes: the three moving
 * things and the two digits. No RAM is read. `rally-behaviour.test.ts` and the
 * golden's coverage test both read the game through this.
 */
export interface Shown {
  readonly puck: Shape;
  readonly paddle0: Shape;
  readonly paddle1: Shape;
  readonly score: readonly [number, number];
}

/** One object: its leftmost pixel, its first drawn line and how many lines it fills. */
export interface Shape {
  readonly pixel: number;
  readonly top: number;
  readonly rows: readonly DrawnRow[];
}

/** The first line the kernel can draw is the entry row plus two. */
export const FIELD_TOP = FIELD_ENTRY_LINE + 2;
/** A paddle's top line when it rests on the bottom: sixteen lines tall. */
export const PADDLE_LOWEST = FIELD_LAST_LINE - 15;
/** The puck's top line on the bottom edge: four lines tall, its last the field's. */
export const PUCK_LOWEST = FIELD_LAST_LINE - 3;
export const PUCK_WIDTH = 2;

const inField = (rows: readonly DrawnRow[]) => rows.filter((r) => r.line >= FIELD_ENTRY_LINE);

function shape(rows: readonly DrawnRow[], what: string): Shape {
  const first = rows[0];
  const last = rows.at(-1);
  if (!first || !last) throw new Error(`${what} is not drawn`);
  // One unbroken run at one pixel: anything else is a torn or doubled object.
  if (last.line - first.line + 1 !== rows.length) throw new Error(`${what} has a gap in it`);
  if (rows.some((r) => r.pixel !== first.pixel)) throw new Error(`${what} is torn sideways`);
  return { pixel: first.pixel, top: first.line, rows };
}

/** The digit a HUD glyph's rows spell, matched against the font. */
function digit(rows: readonly DrawnRow[], what: string): number {
  const glyph = rows.filter((r) => r.line < FIELD_ENTRY_LINE).map((r) => r.value);
  const value = DIGIT_FONT.findIndex((d) => d.join() === glyph.join());
  if (glyph.length !== DIGIT_HEIGHT || value < 0) {
    throw new Error(`${what}: no digit is drawn ${glyph.join()}`);
  }
  return value;
}

export function shown(frame: FrameResult, what: string): Shown {
  const seen = drawn(frame);
  return {
    puck: shape(inField(seen.ball), `${what}: the puck`),
    paddle0: shape(inField(seen.p0), `${what}: paddle 0`),
    paddle1: shape(inField(seen.p1), `${what}: paddle 1`),
    score: [digit(seen.p0, `${what}, p0`), digit(seen.p1, `${what}, p1`)],
  };
}

/** Differences between neighbours: how far something moved on each frame. */
export const steps = (values: readonly number[]) =>
  values.slice(1).map((v, i) => v - (values[i] ?? v));

/** Do the puck and a paddle light the same pixel of the same line? */
export function overlaps(puck: Shape, paddle: Shape): boolean {
  return paddle.rows.some((row) => {
    if (!puck.rows.some((r) => r.line === row.line)) return false;
    return Array.from({ length: PUCK_WIDTH }, (_, i) => puck.pixel + i - row.pixel).some(
      (column) => column >= 0 && column < 8 && (row.value & (0x80 >> column)) !== 0,
    );
  });
}
