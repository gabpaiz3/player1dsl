import { readFileSync } from 'node:fs';
import { assembleSource, OverrunError } from '@player1dsl/assembler';
import { build, check, checkRomSize, tooBig } from '@player1dsl/compiler';
import { type Diagnostic, P1Error, parse } from '@player1dsl/parser';
import { describe, expect, it } from 'vitest';
import { SILENT_TANK, silent } from '../../compiler/test/support/silent.ts';
import { Machine, TIA_WRITE_NAMES } from '../src/index.ts';
import { patchOnce } from './support/lane-play.ts';

/**
 * LANG-1 and LANG-2: a game too big for the cartridge is refused, with E519, by how
 * many bytes, at a line of its own.
 *
 * Until 2027-01-01 the build looked only at the image's length. Code and art that ended
 * 1 to 4 bytes too late were overwritten by the reset vectors, the image was still 4096
 * bytes, and the ROM was written. One byte later the addresses began again from 0, and
 * the build stopped on an error about an image of 65536 bytes, or about a branch.
 *
 * The sizes are made with sprites nothing draws, a byte for each row: every sprite an
 * author declares is put in the ROM. How much room there is comes from the assembled
 * program's own symbols, so these tests do not move with the compiler's output. Nothing
 * may come after the art, so the games it is added to are silent: sound's tables would.
 */
const TANKS = readFileSync(SILENT_TANK, 'utf8');
const RALLY = readFileSync('examples/rally/rally.p1', 'utf8');
const FROGS = readFileSync('examples/frog-crossing/frog-crossing.p1', 'utf8');
const QUIET_RALLY = silent(RALLY);
const VECTORS = 0xfffc;

const sprite = (name: string, rows: number) =>
  `sprite ${name} 8x${rows}:\n${'  X......X\n'.repeat(rows)}\n`;

/** Sprites of `rows` rows in all, none over 96, so that no gap is left between them. */
function art(rows: number): string {
  const heights = [...Array<number>(Math.floor(rows / 96)).fill(96), rows % 96];
  return heights.flatMap((height, i) => (height > 0 ? [sprite(`pad${i}`, height)] : [])).join('');
}
/** With the art after the game's own sprites, so nothing that was there moves. */
const padded = (text: string, rows: number) => patchOnce(text, '\nscene ', `\n${art(rows)}scene `);

const compile = (text: string, still = false) =>
  build(check(parse(text, 'big.p1')), { static: still });

/** Rows of unused art that end where the vectors begin, from where the first row lands. */
function room(text: string, still: boolean): number {
  const { symbols } = assembleSource(compile(padded(text, 1), still).source, 'big.asm');
  const pads = [...symbols].filter(([name]) => name.toLowerCase().includes('pad0'));
  expect(pads).toHaveLength(1);
  return VECTORS - (pads[0]?.[1] ?? 0);
}

function refusal(run: () => unknown): Diagnostic | null {
  try {
    run();
  } catch (error) {
    if (!(error instanceof P1Error)) throw error;
    expect(error.diagnostics).toHaveLength(1);
    return error.diagnostics[0] ?? null;
  }
  return null;
}

const lineOf = (text: string, diagnostic: Diagnostic | null) =>
  text.split('\n')[(diagnostic?.span.line ?? 0) - 1];

/** Registers whose value the hardware ignores: what A, X or Y was left holding. */
const STROBES = /^(WSYNC|RSYNC|RES|HMOVE|HMCLR|CXCLR)/;

/** Every write of `frames` frames played with both sticks moving, and each frame's shape. */
function played(rom: Uint8Array, frames = 150): { writes: string[]; shapes: Set<string> } {
  const machine = new Machine(rom);
  machine.runFrame();
  const writes: string[] = [];
  const shapes = new Set<string>();
  for (let i = 0; i < frames; i += 1) {
    const swcha = [0x7f, 0xde, 0xfd, 0xbf, 0xee][Math.floor(i / 30)] ?? 0xff;
    const f = machine.runFrame({ trace: true, swcha });
    shapes.add([f.vsyncLines, f.vblankLines, f.visibleLines, f.overscanLines].join('/'));
    for (const { register, line, clock, value } of f.writes ?? []) {
      const name = TIA_WRITE_NAMES[register] ?? String(register);
      writes.push(`${i}:${line}:${clock} ${name}${STROBES.test(name) ? '' : ` ${value}`}`);
    }
  }
  return { writes, shapes };
}

describe('LANG-1: a game that only just fits', () => {
  it.each([false, true])('builds and plays as it does without the art, static %s', (still) => {
    const rows = room(TANKS, still);
    expect(rows).toBeGreaterThan(1000);
    const { rom } = compile(padded(TANKS, rows), still);
    expect(rom).toHaveLength(4096);
    // The last row of the art, then both vectors.
    expect([...rom.slice(-5)]).toEqual([0x81, 0x00, 0xf0, 0x00, 0xf0]);
    const [fits, alone] = [played(rom), played(compile(TANKS, still).rom)];
    expect(fits.writes.length).toBeGreaterThan(10000);
    expect(fits.writes).toEqual(alone.writes);
    expect([...fits.shapes]).toEqual(['3/37/192/30']);
  });
});

describe('LANG-2: a game too big for the cartridge is E519', () => {
  // 1 to 4 over is under the vectors, and used to build. 5 and more stopped the build.
  const over = [1, 2, 3, 4, 5, 6, 300, 5000];
  it.each(over.flatMap((bytes) => [[bytes, false] as const, [bytes, true] as const]))(
    '%i over, static %s: refused by that many bytes',
    (bytes, still) => {
      const text = padded(TANKS, room(TANKS, still) + bytes);
      const found = refusal(() => compile(text, still));
      expect(found?.code).toBe('E519');
      expect(found?.message).toContain(`is ${bytes} byte${bytes === 1 ? '' : 's'} too big`);
      expect(found?.message).toContain(`${4092 + bytes} bytes`);
      expect(lineOf(text, found)).toBe('sprite pad0 8x96:');
    },
  );

  it('is refused the same way when it is bigger than the whole address space', () => {
    const found = refusal(() => compile(padded(TANKS, room(TANKS, false) + 70000)));
    expect([found?.code, found?.message]).toEqual([
      'E519',
      expect.stringContaining('is 70000 bytes too big'),
    ]);
  });

  it('names the sprites nothing draws, and builds once they are gone', () => {
    const text = padded(TANKS, room(TANKS, false) + 1);
    const found = refusal(() => compile(text));
    expect(found?.hint).toContain('nothing draws sprites "pad0", "pad1", "pad2" and ');
    const names = [...text.matchAll(/^sprite (pad\d+) /gm)].map((m) => m[1]);
    const more = / and (\d+) more/.exec(found?.hint ?? '')?.[1];
    expect(Number(more) + 3).toBe(names.length);
    const without = text.replace(/^sprite pad\d+ .*\n(?: {2}.*\n)+\n/gm, '');
    expect(without).toBe(TANKS);
    expect(compile(without).rom).toHaveLength(4096);
  });

  /** The same of the diagnostic itself, for a game with rules: see the next block for real ones. */
  it.each([
    [
      'tank-arena',
      TANKS,
      false,
      'use fewer bands, or remove rules or actions, or shorten a sprite',
    ],
    // `--static` puts no rule in the ROM, so removing one would not help.
    ['tank-arena', TANKS, true, 'use fewer bands, or shorten a sprite'],
    // Its puck is the ball. The paddle is 16 rows, which give a byte each.
    [
      'rally',
      QUIET_RALLY,
      false,
      'use fewer bands, or remove rules or actions, or shorten a sprite',
    ],
    ['rally', QUIET_RALLY, true, 'use fewer bands, or shorten a sprite'],
  ])('points at the cartridge when every sprite is drawn (%s, case %#)', (_, text, still, ways) => {
    const overrun = new OverrunError(0xf000, 0x10010, VECTORS, 'big.asm', 1);
    const found = tooBig(check(parse(text, 'big.p1')), overrun, still);
    expect([found.code, lineOf(text, found)]).toEqual(['E519', 'cartridge 4k']);
    expect(found.message).toContain('is 20 bytes too big');
    expect(found.hint).not.toContain('nothing draws');
    expect(found.hint?.split('. ')[0]).toBe(ways);
  });

  it.each([
    ['an actor', TANKS],
    ['a crosser and traffic', FROGS],
    [
      'the icon of a life',
      patchOnce(
        patchOnce(FROGS, 'icon frog', 'icon heart'),
        '\nscene ',
        `\n${sprite('heart', 8)}scene `,
      ),
    ],
  ])('never calls a sprite unused that is drawn by %s', (_, text) => {
    const game = check(parse(text, 'big.p1'));
    expect(game.sprites.length).toBeGreaterThan(0);
    const overrun = new OverrunError(0xf000, 0x10010, VECTORS, 'big.asm', 1);
    expect(tooBig(game, overrun, false).hint).not.toContain('nothing draws');
  });
});

/**
 * The second review's games: every sprite is drawn, and there are no rules. Beside a ball
 * each sprite has a table of 256 bytes whatever its height, beside a byte for each row, so
 * shortening short ones, which the hint used to offer first, gave nothing back.
 */
describe('a game whose own sprites are too many', () => {
  /** Every band but the last is `height` lines, with its three actors at `y`. */
  interface Bands {
    readonly height: number;
    readonly y: number;
  }
  const LOW: Bands = { height: 24, y: 5 };
  const band = (i: number, last: boolean, [left, right]: readonly string[], { height, y }: Bands) =>
    [
      `  band b${i}${last ? '' : ` height ${height}`}:`,
      `    actor l${i} uses ${left} at (30, ${y}) color fg`,
      `    actor r${i} uses ${right} at (90, ${y}) color fg`,
      `    actor o${i} is block 2x4 at (70, ${y}) color fg`,
    ].join('\n');
  const game = (rows: number, bands: number, shared = false, shape = LOW) => {
    const all = Array.from({ length: bands }, (_, i) => i);
    const own = shared ? all.slice(0, -1) : all;
    const sprites = own.flatMap((i) => [sprite(`s${i}a`, rows), sprite(`s${i}b`, rows)]);
    const drawn = all.map((i) => {
      const from = Math.min(i, own.length - 1);
      return band(i, i === bands - 1, [`s${from}a`, `s${from}b`], shape);
    });
    return `game "Six bands"\ntarget ntsc\ncartridge 4k\n\npalette six:\n  bg = $00\n  fg = $0E\n\n${sprites.join('')}scene main:\n  background bg\n${drawn.join('\n')}\n`;
  };

  it('is E519 at the cartridge line, and every way out the hint offers is one', () => {
    const text = game(4, 6);
    const found = refusal(() => compile(text));
    expect([found?.code, lineOf(text, found)]).toEqual(['E519', 'cartridge 4k']);
    expect(found?.hint).toContain('let actors share a sprite');
    expect(compile(game(4, 6, true)).rom).toHaveLength(4096);
    expect(found?.hint).toContain('use fewer bands');
    expect(compile(game(4, 5)).rom).toHaveLength(4096);
    // What gives nothing back is not offered: there is no rule, and no height to save.
    expect(found?.hint).not.toContain('remove rules');
    expect(found?.hint).not.toContain('shorten a sprite');
    expect(refusal(() => compile(game(1, 6)))?.message).toBe(found?.message);
  });

  it('offers shorter sprites last beside a ball, where tall ones give a byte a row', () => {
    const TALL: Bands = { height: 30, y: 21 };
    const found = refusal(() => compile(game(20, 5, false, TALL)));
    expect([found?.code, found?.message]).toEqual([
      'E519',
      expect.stringContaining('is 4 bytes too big'),
    ]);
    expect(found?.hint).toMatch(
      /^let actors share a sprite, or use fewer bands, or shorten a sprite/,
    );
    expect(compile(game(8, 5, false, TALL)).rom).toHaveLength(4096);
  });
});

/**
 * Everything the game itself uses past the end of memory, and not only the art nobody
 * draws: the ball kernel's table and a lanes game's routines, art page and pointers all
 * follow the sprites. Their addresses no longer fit in 16 bits, and no other error may
 * come first. The art is whole pages, so it moves the end by exactly its rows.
 */
describe('a game pushed past the end of memory by art before its own', () => {
  const PAGES = 768;
  const before = (text: string, rows: number) => text.replace(/^sprite /m, `${art(rows)}sprite `);
  function end(text: string, still: boolean): number {
    const marked = patchOnce(
      compile(text, still).source,
      '    org $FFFC',
      'DataEnd\n    org $FFFC',
    );
    return assembleSource(marked, 'big.asm').symbols.get('DataEnd') ?? Number.NaN;
  }
  it.each([
    ['rally', RALLY, false],
    ['rally', RALLY, true],
    ['frog-crossing', FROGS, false],
    ['frog-crossing', FROGS, true],
  ])('%s: E519 by the exact number of bytes (case %#)', (_, text, still) => {
    const fits = end(before(text, PAGES), still);
    expect(fits).toBe(end(text, still) + PAGES);
    for (const rows of [6, 12, 80, 91].map((times) => times * PAGES)) {
      const found = refusal(() => compile(before(text, rows), still));
      expect([found?.code, found?.message]).toEqual([
        'E519',
        expect.stringContaining(`is ${fits + rows - PAGES - VECTORS} bytes too big`),
      ]);
    }
  });
});

/**
 * The review's game. The ball kernel's table of the paddle starts on a page, so the end
 * moves 256 bytes at a time: this one ended at $FF00, and six more bytes of reset moved
 * it to $10000, where the vectors covered four rows of the table.
 */
describe('a game whose last table is on a page of its own', () => {
  const scoring = [
    ['when puck hits paddle0:\n', '  score p0 += 1\n'],
    ['when puck hits paddle1:\n', '  score p1 += 1\n'],
    ['when puck touches field top or bottom:\n', '  score p0 += 1\n'],
  ].reduce((text, [rule = '', line = '']) => patchOnce(text, rule, rule + line), QUIET_RALLY);
  /** The review's art: 23 sprites of 100 rows, and one of 80, or of `last`. */
  const big = (last: number) => {
    const rows = [...Array<number>(23).fill(100), last];
    const spare = rows.map((height, i) => sprite(`pad${i}`, height)).join('');
    return patchOnce(scoring, '\nsprite paddle ', `\n${spare}sprite paddle `);
  };

  it('is refused by the four bytes under the vectors', () => {
    const found = refusal(() => compile(big(80)));
    expect([found?.code, found?.message]).toEqual([
      'E519',
      expect.stringContaining('is 4 bytes too big'),
    ]);
  });

  it('plays as it does without the art on the last page it fits', () => {
    let last = 80;
    while (last > 1 && refusal(() => compile(big(last))) !== null) last -= 1;
    const { rom, source } = compile(big(last));
    // The table's page is the one before the vectors', so no size in between was skipped.
    const { symbols } = assembleSource(source, 'big.asm');
    expect([...symbols.values()]).toContain(0xfe00);
    const [fits, alone] = [played(rom), played(compile(scoring).rom)];
    expect(fits.writes.length).toBeGreaterThan(10000);
    expect(fits.writes).toEqual(alone.writes);
    expect([...fits.shapes]).toEqual(['3/37/192/30']);
  });
});

describe('checkRomSize, which `p1 check` asks', () => {
  const game = (text: string) => check(parse(text, 'big.p1'));
  it('refuses what the build refuses for its size, and accepts what fits', () => {
    const rows = room(TANKS, false);
    expect(refusal(() => checkRomSize(game(padded(TANKS, rows + 1))))?.code).toBe('E519');
    expect(refusal(() => checkRomSize(game(padded(TANKS, rows))))).toBeNull();
  });

  it("leaves the build's other refusals to the build", () => {
    const slow = patchOnce(
      TANKS,
      'tank0 moves with joystick1 speed 1',
      'tank0 moves with joystick1 speed 2',
    );
    expect(refusal(() => build(game(slow)))?.code).toBe('E701');
    expect(refusal(() => checkRomSize(game(slow)))).toBeNull();
  });
});
