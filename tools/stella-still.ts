/**
 * A still of Stella's window, as the colour of each TIA pixel. Shared by `look-stella.ts` and
 * `swarm-stella.ts`.
 *
 * WHERE THE PICTURE IS IN THE WINDOW is fixed below and never fitted; how it was measured, and how
 * the still has to be taken, is in `look-stella.ts`.
 */

import { readFileSync } from 'node:fs';
import { decodePng } from '../packages/playtest/test/support/png.ts';

const LEFT = 8;
/** The last of line 41's three rows, 76 to 78. Stella blends the first with the line above. */
const LINE_41 = 78;
const ACROSS = 6;
const DOWN = 3;
/** The lines Stella shows, less one at each end. */
export const FIRST = 27;
export const LAST = 254;
export const WIDTH = 160;

export const hex = (rgb: ArrayLike<number>) => Buffer.from(Array.from(rgb)).toString('hex');

/** The colour of each pixel of lines FIRST to LAST, read at its middle. */
export function readStill(file: string): string[][] {
  const { width, height, rgb } = decodePng(readFileSync(file));
  return Array.from({ length: LAST - FIRST + 1 }, (_, i) =>
    Array.from({ length: WIDTH }, (_, pixel) => {
      const x = LEFT + pixel * ACROSS + ACROSS / 2;
      const y = LINE_41 + (FIRST + i - 41) * DOWN;
      if (x >= width || y >= height) throw new Error(`${file} is too small: ${width}x${height}`);
      return hex(rgb.subarray((y * width + x) * 3, (y * width + x) * 3 + 3));
    }),
  );
}
