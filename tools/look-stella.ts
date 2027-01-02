/**
 * Hold the picture `npm run look` makes to a still of the same ROM in Stella, pixel by pixel.
 * It does not run Stella.
 *
 *   npx tsx tools/look-stella.ts still.png game.bin [frames]   compare
 *   npx tsx tools/look-stella.ts still.png                     print what the still shows
 *
 * The still is one that scripts/stella-shot.ps1 takes with a `-basedir` of its own, so that no
 * settings are read or changed, and these, so that a TIA pixel is 6 by 3 of the still's:
 *
 *   -tia.zoom 3 -tia.correct_aspect 0 -tia.inter 0 -tv.filter 0 -palette standard
 *
 * WHERE THE PICTURE IS IN THE WINDOW is fixed below, and never fitted to the picture being
 * compared: a fit would hide an offset of a pixel. The left edge is the playfield's in
 * tank-arena's still, which the beam places and no strobe can move, and the top is the second
 * colour of `tests/fixtures/tia/colour-card.asm`, on line 41. The window must be Windows 11's with
 * its title bar; on another, measure both again.
 *
 * A game that moves was stopped on a frame nobody knows. So the replay is searched, with
 * nothing held, for the frames that agree with the still in EVERY pixel. Nothing may be shifted.
 */

import { readFileSync } from 'node:fs';
import { heldOn, readMoves, Screen } from '../packages/playtest/src/index.ts';
import { STELLA_NTSC } from '../packages/playtest/src/look-palette.ts';
import { decodePng } from '../packages/playtest/test/support/png.ts';

const LEFT = 8;
/** The middle one of line 41's three rows. Stella blends the first with the line above. */
const LINE_41 = 78;
const ACROSS = 6;
const DOWN = 3;
/** The lines Stella shows, less one at each end. */
const FIRST = 27;
const LAST = 254;
const WIDTH = 160;

const hex = (rgb: ArrayLike<number>) => Buffer.from(Array.from(rgb)).toString('hex');

/** The colour of each pixel of lines FIRST to LAST, read at its middle. */
function readStill(file: string): string[][] {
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

/** "0-44 0e3200, 45-46 c23d3c, ..." */
function runs(row: readonly string[]): string {
  const found: string[] = [];
  for (let from = 0; from < row.length; ) {
    let to = from;
    while (row[to + 1] === row[from]) to += 1;
    found.push(`${from}-${to} ${row[from]}`);
    from = to + 1;
  }
  return found.join(', ');
}

const [stillFile, romFile, many = '900'] = process.argv.slice(2);
if (!stillFile)
  throw new Error('usage: npx tsx tools/look-stella.ts still.png [game.bin [frames]]');
const still = readStill(stillFile);
if (!romFile) {
  for (const [i, row] of still.entries()) console.log(`line ${FIRST + i}: ${runs(row)}`);
} else {
  const screen = new Screen(new Uint8Array(readFileSync(romFile)));
  const idle = heldOn(readMoves('idle 1', 'no moves'), 1);
  const colours = STELLA_NTSC.map(hex);
  const stella = still.flat();
  const agree: number[] = [];
  let best = { frame: 0, wrong: Number.POSITIVE_INFINITY, ours: [] as string[] };
  screen.frame(idle, false);
  for (let frame = 1; frame <= Number(many); frame += 1) {
    const pixels = screen.frame(idle, true)?.pixels.subarray(FIRST * WIDTH, (LAST + 1) * WIDTH);
    const ours = Array.from(pixels ?? [], (colour) => colours[colour >> 1] ?? '');
    const wrong = stella.filter((colour, pixel) => colour !== ours[pixel]).length;
    if (wrong === 0) agree.push(frame);
    if (wrong < best.wrong) best = { frame, wrong, ours };
  }
  const size = `${WIDTH} by ${still.length} pixels`;
  if (agree.length > 0) {
    const shown = agree.length > 12 ? [...agree.slice(0, 12), '...'] : agree;
    console.log(`AGREE in all ${size}: ${agree.length} of ${many} frames: ${shown.join(' ')}`);
  } else {
    console.log(`DIFFER: the nearest of ${many} frames is ${best.frame}, ${best.wrong} of ${size}`);
    for (const [i, row] of still.entries()) {
      const ours = best.ours.slice(i * WIDTH, (i + 1) * WIDTH);
      if (runs(row) === runs(ours)) continue;
      console.log(`line ${FIRST + i}:\n  Stella ${runs(row)}\n  ours   ${runs(ours)}`);
    }
    process.exitCode = 1;
  }
}
