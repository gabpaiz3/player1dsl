import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import { assembleSource } from '@player1dsl/assembler';
import { afterAll, describe, expect, it } from 'vitest';
import { compile, encodePng, look, pictureOf, readMoves } from '../src/index.ts';
import { edited, RALLY, TANK } from './support/playtest-corpus.ts';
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

/** A picture from some earlier call. */
const OLD = Buffer.from(encodePng({ width: 1, height: 1, rgb: new Uint8Array(3) }));
/** The same picture as somebody's own, which is all but the text chunk that says who made it. */
const THEIRS = Buffer.concat([OLD.subarray(0, 33), OLD.subarray(33 + 12 + OLD.readUInt32BE(33))]);

/** An empty chunk of a PNG. */
function chunkOf(kind: string): Buffer {
  const chunk = Buffer.alloc(12);
  chunk.write(kind, 4, 'latin1');
  chunk.writeUInt32BE(crc32(chunk.subarray(4, 8)), 8);
  return chunk;
}

/** Run the command on moves, and read its picture back. An older one is there to begin with. */
function run(file: string, moves: string, ...options: readonly string[]) {
  const movesFile = at('moves.txt');
  const out = at('picture.png');
  writeFileSync(movesFile, moves);
  writeFileSync(out, OLD);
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

  it('is the same every time', () => {
    expect(run(TANK, 'idle 3').image?.rgb).toEqual(still.image?.rgb);
  });
});

/** The colour card, which colours line 40 $00 and each line after it 2 more, and then is black. */
function card(...edits: readonly (readonly [string, string])[]): Uint8Array {
  const text = readFileSync('tests/fixtures/tia/colour-card.asm', 'utf8');
  const vcs = readFileSync('kernels/include/vcs.h', 'utf8');
  const all = [...edits, ['    include "vcs.h"\n', vcs] as const];
  return assembleSource(
    all.reduce((so, [from, to]) => edited(so, from, to), text),
    'card',
  ).rom;
}

/**
 * No `.p1` has one, so the command itself cannot be given one. `pictureOf` is all that it does with
 * a ROM, and takes no option to let one through.
 */
describe('a player two or four times as wide', () => {
  it.each(['05', '07'])('is refused by what the command draws with, at NUSIZ0 $%s', (size) => {
    const text = readFileSync('tests/fixtures/tia/test-card.asm', 'utf8');
    const vcs = readFileSync('kernels/include/vcs.h', 'utf8');
    const rom = (first: string) => {
      const sized = edited(text, 'BAND_0_P0   = $01', `BAND_0_P0   = $${first}`);
      return assembleSource(edited(sized, '    include "vcs.h"\n', vcs), 'card').rom;
    };
    const moves = readMoves('idle 2', 'moves');
    expect(() => pictureOf(rom(size), moves, [2])).toThrow(
      /^frame 1: line 43 draws a player two or four times as wide, and not everything/,
    );
    expect(pictureOf(rom('00'), moves, [2]).said.join()).toContain('lines 40 to 231');
  });

  it('is let through by nothing else in the package', () => {
    const src = 'packages/playtest/src';
    const names = readdirSync(src).filter((name) =>
      readFileSync(`${src}/${name}`, 'utf8').includes('allowWide'),
    );
    expect(names).toEqual(['look-screen.ts']);
  });
});

describe('a frame that is not as it should be', () => {
  const moves = readMoves('idle 2', 'moves');
  const pictured = (rom: Uint8Array) => {
    const { image, said } = pictureOf(rom, moves, [2]);
    return { lines: image.height / HIGH, text: said.join('\n') };
  };

  it('is said to roll if it is not 262 lines, and only then', () => {
    expect(pictured(card()).text).not.toContain('rolls');
    const long = pictured(card(['    ldx #30\n', '    ldx #31\n']));
    expect(long.text).toContain('it is 263 lines and not 262');
    const short = pictured(card(['    ldx #30\n', '    ldx #29\n']));
    expect(short.text).toContain('it is 261 lines and not 262');
  });

  it('is shown from its first line to its last, if it draws outside the usual 192', () => {
    expect(pictured(card())).toMatchObject({ lines: 192 });
    expect(pictured(card()).text).toContain('lines 40 to 231');
    // 5 lines less of vertical blank, and as many more of picture.
    const early = pictured(
      card(['    ldx #36 ', '    ldx #31 '], ['    ldx #64\n', '    ldx #69\n']),
    );
    expect(early.lines).toBe(197);
    expect(early.text).toContain('lines 35 to 231');
    // 7 lines more of picture, and as many less of overscan.
    const late = pictured(
      card(['    ldx #64\n', '    ldx #71\n'], ['    ldx #30\n', '    ldx #23\n']),
    );
    expect(late.lines).toBe(199);
    expect(late.text).toContain('lines 40 to 238');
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

describe('a picture that cannot be made exits 2, says why, and leaves no older one', () => {
  const refused = (...args: Parameters<typeof run>) => {
    const { code, text, image } = run(...args);
    expect([code, image]).toEqual([2, null]);
    expect(text).toContain('picture.png was removed');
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

  it('a game that is not there, or does not compile', () => {
    expect(refused(at('none.p1'), 'idle 1')).toContain('cannot read');
    writeFileSync(at('bad.p1'), 'game');
    expect(refused(at('bad.p1'), 'idle 1')).toMatch(/E\d+/);
  });

  it.each(['tank.bin', 'tank.asm', 'tank'])('%s, though it holds a game', (name) => {
    writeFileSync(at(name), compile(readFileSync(TANK, 'utf8'), TANK).rom);
    const why = refused(at(name), 'idle 1');
    expect(why).toContain('only a .p1 game can be looked at, and not a .bin or a .asm');
    expect(why).toContain('does not model everything that a hand-written ROM can do');
  });

  it('a file in UTF-16, which Windows PowerShell writes, and says that it is', () => {
    for (const order of ['utf16le', 'big-endian']) {
      const utf16 = (text: string) => {
        const bytes = Buffer.from(`\uFEFF${text}`, 'utf16le');
        return order === 'utf16le' ? bytes : bytes.swap16();
      };
      writeFileSync(at('wide.txt'), utf16('idle 1\r\n'));
      writeFileSync(at('wide.p1'), utf16(readFileSync(TANK, 'utf8')));
      const lines: string[] = [];
      const args = [TANK, '--moves', at('wide.txt'), '--out', at('wide.png')];
      expect(look(args, (line) => lines.push(line))).toBe(2);
      expect(lines.join()).toContain('wide.txt has UTF-16 text in it, and must be UTF-8');
      // There was no older picture to take away.
      expect(lines.join()).not.toContain('removed');
      expect(refused(at('wide.p1'), 'idle 1')).toContain('wide.p1 has UTF-16 text in it');
    }
  });

  it('no moves', () => {
    const lines: string[] = [];
    expect(look([TANK], (line) => lines.push(line))).toBe(2);
    expect(lines.join('\n')).toContain('usage');
  });
});

describe('the file it writes', () => {
  const quiet = () => undefined;

  it('never takes the place of one that is not a picture', () => {
    const moves = at('kept.txt');
    writeFileSync(moves, 'idle 1');
    for (const [name, why] of [
      ['kept.txt', 'the picture is a .png'],
      ['notes.png', 'was not made by npm run look, and is kept'],
    ] as const) {
      writeFileSync(at(name), 'idle 1');
      const lines: string[] = [];
      const args = [TANK, '--moves', moves, '--out', at(name)];
      expect(look(args, (line) => lines.push(line))).toBe(2);
      expect(lines.join()).toContain(why);
      expect(readFileSync(at(name), 'utf8')).toBe('idle 1');
    }
  });

  /** Run something in a folder of its own, since the default is in build/look below that. */
  const inFolder = (name: string, what: (game: string) => void) => {
    const game = join(process.cwd(), TANK);
    const before = process.cwd();
    mkdirSync(at(name));
    process.chdir(at(name));
    try {
      what(game);
    } finally {
      process.chdir(before);
    }
  };

  it('has a mark, and without all of it is somebody`s own', () => {
    expect(decodePng(THEIRS)).toEqual(decodePng(OLD));
    const moves = at('mark.txt');
    writeFileSync(moves, 'idle 1');
    const out = at('mark.png');
    const again = () => look([TANK, '--moves', moves, '--out', out], quiet);
    expect([again(), again()]).toEqual([0, 0]);

    const made = readFileSync(out);
    const changed = (at: number) => {
      const copy = Buffer.from(made);
      copy[at] = (copy[at] ?? 0) ^ 1;
      return copy;
    };
    // The first and last of the eight bytes that begin a PNG, and of the mark; and too short.
    const end = 33 + 12 + made.readUInt32BE(33) - 1;
    for (const other of [THEIRS, ...[0, 7, 33, end].map(changed), made.subarray(0, end)]) {
      writeFileSync(out, other);
      expect(again()).toBe(2);
      expect(readFileSync(out).equals(other)).toBe(true);
    }
  });

  it('has its mark straight after the header, and with it anywhere else is somebody`s own', () => {
    const moves = at('moved.txt');
    writeFileSync(moves, 'idle 1');
    const out = at('moved.png');
    const again = () => look([TANK, '--moves', moves, '--out', out], quiet);

    const header = OLD.subarray(0, 33);
    const mark = OLD.subarray(33, 33 + 12 + OLD.readUInt32BE(33));
    const rest = OLD.subarray(header.length + mark.length);
    expect(mark.toString('latin1')).toContain('npm run look');
    const end = rest.subarray(0, rest.length - 12); // IEND is the last twelve bytes
    const last = Buffer.concat([header, end, mark, rest.subarray(end.length)]);
    const twelveOn = Buffer.concat([header, chunkOf('tEXt'), mark, rest]);
    for (const moved of [last, twelveOn]) {
      // A whole picture, with the mark in it, and only its place is another.
      expect(decodePng(moved)).toEqual(decodePng(OLD));
      expect(moved.includes(mark)).toBe(true);
      writeFileSync(out, moved);
      expect(again()).toBe(2);
      expect(readFileSync(out).equals(moved)).toBe(true);
    }
    writeFileSync(out, Buffer.concat([header, mark, rest]));
    expect(again()).toBe(0);
  });

  describe('is not one of somebody`s own, whatever is wrong with the call', () => {
    const DEFAULT = 'build/look/tank-arena-m-last.png';
    const CALLS: readonly (readonly [string, string, (game: string) => string[]])[] = [
      ['nothing', 'a.png', (game) => [game, '--moves', 'm.txt', '--out', 'a.png']],
      [
        'several names after --out',
        'a.png',
        (game) => [game, '--moves', 'm.txt', '--out', 'a.png', 'b.png', 'c.png'],
      ],
      [
        '--out twice',
        'a.png',
        (game) => [game, '--moves', 'm.txt', '--out', 'a.png', '--out', 'b.png'],
      ],
      ['--out alone', DEFAULT, (game) => [game, '--moves', 'm.txt', '--out']],
      ['no game', 'a.png', () => ['--moves', 'm.txt', '--out', 'a.png']],
      [
        'a mistyped option',
        'a.png',
        (game) => [game, '--move', 'm.txt', '--moves', 'm.txt', '--out', 'a.png'],
      ],
      ['a .bin as the game', 'a.png', () => ['game.bin', '--moves', 'm.txt', '--out', 'a.png']],
      [
        '--frames past the end',
        'a.png',
        (game) => [game, '--moves', 'm.txt', '--frames', '9', '--out', 'a.png'],
      ],
    ];
    const FILES = ['a.png', 'b.png', 'c.png', DEFAULT];

    it.each(CALLS)('%s', (what, out, args) => {
      inFolder(`theirs ${what}`, (game) => {
        mkdirSync('build/look', { recursive: true });
        writeFileSync('m.txt', 'idle 1');
        writeFileSync('game.bin', compile(readFileSync(game, 'utf8'), game).rom);
        const call = (readOnly: boolean, file: Uint8Array) => {
          for (const name of FILES) writeFileSync(name, file);
          if (readOnly) chmodSync(out, 0o444);
          const lines: string[] = [];
          const code = look(args(game), (line) => lines.push(line));
          if (readOnly) chmodSync(out, 0o644);
          const changed = FILES.filter(
            (name) => !existsSync(name) || !readFileSync(name).equals(file),
          );
          return { code, text: lines.join('\n'), changed };
        };

        const kept = `${out} was not made by npm run look, and is kept: give another name with --out`;
        expect(call(false, THEIRS)).toEqual({ code: 2, text: kept, changed: [] });
        expect(call(true, THEIRS)).toEqual({ code: 2, text: kept, changed: [] });
        const locked = `${out} is read-only, and is kept: give another name with --out`;
        expect(call(true, OLD)).toEqual({ code: 2, text: locked, changed: [] });

        // One of our own is taken away, and only the one that was named.
        const ours = call(false, OLD);
        expect(ours.changed).toEqual([out]);
        expect(ours.code).toBe(what === 'nothing' ? 0 : 2);
        expect(ours.text.endsWith(`\nThe older picture at ${out} was removed`)).toBe(
          what !== 'nothing',
        );
      });
    });
  });

  it('is in build/look, whatever --frames and --step hold', () => {
    inFolder('slashes', (game) => {
      writeFileSync('m.txt', 'idle 1');
      const away = '/../../away';
      for (const [options, folder] of [
        [['--frames', away], 'tank-arena-m-'],
        [['--step', away], 'tank-arena-m-last-by-'],
      ] as const) {
        // With this folder there, the name as it was given leads to build/away.png.
        mkdirSync(`build/look/${folder}`, { recursive: true });
        writeFileSync('build/away.png', OLD);
        const lines: string[] = [];
        const args = [game, '--moves', 'm.txt', ...options];
        expect(look(args, (line) => lines.push(line))).toBe(2);
        expect(lines.join()).toContain(away);
        expect(existsSync('build/away.png')).toBe(true);
      }
    });
  });

  it('is named for the game, the moves and the frames, and is gone after a refusal', () => {
    inFolder('names', (game) => {
      writeFileSync('a.txt', 'idle 30');
      writeFileSync('b.txt', 'up 30');
      const ranges = [[], ['--frames', '9'], ['--frames', '1-9', '--step', '4']];
      for (const moves of ['a.txt', 'b.txt']) {
        for (const frames of ranges) {
          expect(look([game, '--moves', moves, ...frames], quiet)).toBe(0);
        }
      }
      const names = ['1-9-by-4', '9', 'last'];
      const all = ['a', 'b'].flatMap((moves) => names.map((n) => `tank-arena-${moves}-${n}.png`));
      expect(readdirSync('build/look')).toEqual(all);

      // Refused for its moves, and then for its frames.
      writeFileSync('a.txt', 'upp 30');
      expect(look([game, '--moves', 'a.txt'], quiet)).toBe(2);
      writeFileSync('b.txt', 'up 3');
      expect(look([game, '--moves', 'b.txt', '--frames', '9'], quiet)).toBe(2);
      const gone = ['tank-arena-a-last.png', 'tank-arena-b-9.png'];
      expect(readdirSync('build/look')).toEqual(all.filter((name) => !gone.includes(name)));
    });
  });
});
