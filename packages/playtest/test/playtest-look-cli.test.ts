import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { compile, look } from '../src/index.ts';
import { RALLY, TANK } from './support/playtest-corpus.ts';
import { decodePng } from './support/png.ts';

const dir = mkdtempSync(join(tmpdir(), 'look-'));
afterAll(() => rmSync(dir, { recursive: true }));
const at = (name: string) => join(dir, name);

const FROG = 'examples/frog-crossing/frog-crossing.p1';
const WHITE = 'eaeae9';
const RED = 'c23d3c';
const BLUE = '373dc1';
const BLACK = '000000';
const GREY = '505050';

/** Run the command on moves, and read its picture back. */
function run(file: string, moves: string, ...options: readonly string[]) {
  const movesFile = at('moves.txt');
  const out = at('picture.png');
  writeFileSync(movesFile, moves);
  rmSync(out, { force: true });
  const lines: string[] = [];
  const args = [file, '--moves', movesFile, '--out', out, ...options];
  const code = look(args, (line) => lines.push(line));
  const text = lines.join('\n');
  if (!existsSync(out)) return { code, text, image: null, colour: () => '' };
  const image = decodePng(readFileSync(out));
  const colour = (x: number, y: number) => {
    const from = (y * image.width + x) * 3;
    return Buffer.from(image.rgb.subarray(from, from + 3)).toString('hex');
  };
  return { code, text, image, colour };
}

/** How big each of a single picture's pixels is. */
const WIDE = 6;
const HIGH = 3;

/** The pixels of a line, 0 to 159, that have a colour, as the file shows them. */
function where(picture: ReturnType<typeof run>, line: number, colour: string): number[] {
  const y = (line - 40) * HIGH;
  const found: number[] = [];
  for (let pixel = 0; pixel < 160; pixel += 1) {
    const corners = [0, WIDE - 1].flatMap((x) =>
      [0, HIGH - 1].map((down) => picture.colour(pixel * WIDE + x, y + down)),
    );
    // Every corner of it, so that a pixel of another size is not one.
    if (corners.every((corner) => corner === colour)) found.push(pixel);
  }
  return found;
}

describe('one picture', () => {
  const still = run(TANK, 'idle 3\n');

  it('is 192 lines of 160 pixels, each six wide and three high', () => {
    expect(still.code).toBe(0);
    expect([still.image?.width, still.image?.height]).toEqual([960, 576]);
  });

  /**
   * tank-arena at its start, by hand from `tank-arena.p1`. The red tank is at (40, 120), which
   * is pixel 43 on, and the blue one at (110, 60), 113 on. The top rows of a tank are ...XX...
   * and its bottom row is XX....XX. The lines are Stella's, off its still: 105 and 165.
   */
  it('has each tank where it is, in its own colour', () => {
    expect(where(still, 104, RED)).toEqual([]);
    expect(where(still, 105, RED)).toEqual([46, 47]);
    expect(where(still, 112, RED)).toEqual([43, 44, 49, 50]);
    expect(where(still, 113, RED)).toEqual([]);
    expect(where(still, 164, BLUE)).toEqual([]);
    expect(where(still, 165, BLUE)).toEqual([116, 117]);
    expect(where(still, 172, BLUE)).toEqual([113, 114, 119, 120]);
  });

  it('has its first line and its last', () => {
    const all = Array.from({ length: 160 }, (_, i) => i);
    // The wall goes down to the last line of the screen, and the HUD's first line is black.
    expect(where(still, 231, WHITE)).toEqual(all);
    expect(where(still, 40, BLACK)).toEqual(all);
    // And frog-crossing ends in the start's grass, $D2, with the frog's blank last row on it.
    expect(where(run(FROG, 'idle 1'), 231, '2b5411')).toEqual(all);
  });

  it('follows both joysticks', () => {
    const moved = run(TANK, 'right 4\nup+2:left 2\n');
    expect(where(moved, 103, RED)).toEqual([50, 51]);
    expect(where(moved, 165, BLUE)).toEqual([114, 115]);
  });

  it('is the same for a .p1 and for its ROM, every time', () => {
    const rom = at('tank.bin');
    writeFileSync(rom, compile(readFileSync(TANK, 'utf8'), TANK).rom);
    const again = run(rom, 'idle 3');
    expect(again.image?.rgb).toEqual(still.image?.rgb);
  });
});

describe('a sheet', () => {
  it('has the frames asked for, in order, each where it says', () => {
    // Four at most are drawn two lines a line, two across: 640 by 384 each, 8 apart.
    const { image, colour, text } = run(TANK, 'right 40', '--frames', '10-40', '--step', '10');
    expect([image?.width, image?.height]).toEqual([8 + 2 * 648, 8 + 2 * 412]);
    for (const [i, frame] of [10, 20, 30, 40].entries()) {
      const left = 8 + 648 * (i % 2);
      const top = 8 + 412 * Math.floor(i / 2) + 20;
      const tank = (pixel: number) => colour(left + pixel * 4, top + (105 - 40) * 2);
      // Pixel 46 at the start, and one further right for each frame since.
      const moved = Array.from({ length: 160 }, (_, x) => x).filter((x) => tank(x) === RED);
      expect(moved, `frame ${frame}`).toEqual([46 + frame, 47 + frame]);
      expect(colour(left - 1, top)).toBe(GREY);
      expect(colour(left, top + 383)).toBe(WHITE);
      expect(colour(left, top + 384)).toBe(GREY);
      expect(text).toContain(`frame ${frame}, `);
    }
  });

  it('has each frame`s number above it', () => {
    const { colour } = run(TANK, 'idle 12', '--frames', '1-12');
    // A 1 is ...XX... at its top and .XXXXXX. at its bottom, and frame 12's second digit a 2.
    const row = (left: number, top: number) =>
      Array.from({ length: 8 }, (_, x) => (colour(left + x * 2, top) === 'ffffff' ? 'X' : '.'));
    expect(row(8, 8).join('')).toBe('...XX...');
    expect(row(8, 8 + 15).join('')).toBe('.XXXXXX.');
    // The twelfth is the last of the third row of four.
    const [left, top] = [8 + 3 * 328, 8 + 2 * 220];
    expect(row(left, top).join('')).toBe('...XX...');
    expect(row(left + 16, top).join('')).toBe('..XXXX..');
  });
});

describe('what it prints', () => {
  it('is the frame, the time, what is held, and where the moves end', () => {
    const { text } = run(TANK, 'up 1\nidle 14\nleft+2:fire 105\n', '--frames', '30');
    expect(text).toContain('frame 30, 0.50 s from power-on, held: left+2:fire');
    expect(text).toContain('the moves end on frame 120');
    expect(text).toContain('lines 40 to 231');
  });

  it('gives nothing away of the game`s source', () => {
    for (const file of [RALLY, TANK, FROG]) {
      const { code, text } = run(file, 'idle 200\n', '--frames', '100-200', '--step', '50');
      expect(code).toBe(0);
      const { game } = compile(readFileSync(file, 'utf8'), file);
      const names = game.variables.map(({ name }) => name);
      expect(names.length).toBeGreaterThan(3);
      for (const name of names) expect(text).not.toContain(name);
    }
  });
});

describe('a picture that cannot be made exits 2, says why, and writes nothing', () => {
  const refused = (...args: Parameters<typeof run>) => {
    const { code, text, image } = run(...args);
    expect([code, image]).toEqual([2, null]);
    return text;
  };

  it('a line of the moves it cannot read', () => {
    expect(refused(TANK, 'up 1\nlefft 3\n')).toContain('moves.txt line 2: "lefft 3"');
  });

  it.each([
    [['--frames', '5'], 'the moves end on frame 4'],
    [['--frames', '2-5'], 'the moves end on frame 4'],
    [['--frames', '0'], 'a frame from 1'],
    [['--frames', '3-2'], 'a frame from 1'],
    [['--frames', 'last'], 'a frame from 1'],
    [['--frames', '1-4', '--step', '0'], '--step 0'],
    [['--frames', '2', '--step', '2'], '--step needs a range'],
    [['--frames'], '--frames needs a value'],
    [['--frames', '1', '--frames', '2'], '--frames twice'],
    [['--fast'], 'unknown argument --fast'],
    [['another.p1'], 'unknown argument another.p1'],
  ])('%j', (options, why) => {
    expect(refused(TANK, 'idle 4', ...options)).toContain(why);
  });

  it('more pictures than a sheet holds, with the step that fits', () => {
    const many = refused(TANK, 'idle 100', '--frames', '1-100');
    expect(many).toContain('100 pictures');
    expect(many).toContain('--step 5 fits');
    expect(run(TANK, 'idle 100', '--frames', '1-100', '--step', '5').code).toBe(0);
  });

  it('a game that is not there, is not a game, or does not compile', () => {
    expect(refused(at('none.p1'), 'idle 1')).toContain('cannot read');
    expect(refused(at('moves.txt'), 'idle 1')).toContain('a .p1 or a .bin');
    writeFileSync(at('short.bin'), new Uint8Array(3));
    expect(refused(at('short.bin'), 'idle 1')).toContain('4096');
    writeFileSync(at('bad.p1'), 'game');
    expect(refused(at('bad.p1'), 'idle 1')).toMatch(/E\d+/);
  });

  it('no moves, or an --out that is no picture', () => {
    const lines: string[] = [];
    expect(look([TANK], (line) => lines.push(line))).toBe(2);
    expect(lines.join('\n')).toContain('usage');
    const moves = at('kept.txt');
    writeFileSync(moves, 'idle 1');
    expect(look([TANK, '--moves', moves, '--out', moves], (line) => lines.push(line))).toBe(2);
    expect(readFileSync(moves, 'utf8')).toBe('idle 1');
  });
});
