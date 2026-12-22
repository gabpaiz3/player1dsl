import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { format, parse } from '../src/index.ts';

const path = fileURLToPath(new URL('../../../examples/tank-arena/tank-arena.p1', import.meta.url));
const source = () => readFileSync(path, 'utf8');
const rallyExamplePath = fileURLToPath(
  new URL('../../../examples/rally/rally.p1', import.meta.url),
);
const rallyPath = fileURLToPath(
  new URL('../../../tests/fixtures/p1/rally-surface.p1', import.meta.url),
);
const round = (src: string) => format(parse(src, 't.p1'));

describe('formatter', () => {
  it('is idempotent', () => {
    const once = round(source());
    expect(round(once)).toBe(once);
  });

  it('reproduces the committed file byte for byte', () => {
    // If this fails, either the file is not canonical or the formatter is wrong.
    // Decide which before changing either -- reformatting the file to match a
    // buggy formatter hides the bug.
    expect(round(source())).toBe(source());
  });

  it('reproduces the rally example byte for byte', () => {
    const rally = readFileSync(rallyExamplePath, 'utf8');
    expect(rally).toContain('is block 2x4'); // the file is the one meant (testing.md 3)
    expect(round(rally)).toBe(rally);
  });

  /** The same program as the example without its comments, kept as a fixture. */
  it('reproduces the rally surface fixture byte for byte', () => {
    const rally = readFileSync(rallyPath, 'utf8');
    expect(rally).toContain('is block 2x4'); // the fixture is the one meant (testing.md 3)
    expect(round(rally)).toBe(rally);
  });

  it("preserves the author's number base", () => {
    const src = 'game "T"\ntarget ntsc\ncartridge 4k\n\npalette p:\n  a = $0E\n  b = 12\n';
    const out = round(src);
    expect(out).toContain('a = $0E');
    expect(out).toContain('b = 12');
  });

  it('keeps comments, including ones between sprite rows', () => {
    const src =
      'game "T"\ntarget ntsc\ncartridge 4k\n\nsprite s 8x2:\n  # top\n  X.......\n  # bottom\n  ......XX\n';
    const out = round(src);
    expect(out).toContain('# top');
    expect(out).toContain('# bottom');
  });

  it('normalises ragged indentation and spacing', () => {
    const messy = 'game "T"\ntarget ntsc\ncartridge 4k\n\npalette p:\n      a   =   $0E\n';
    expect(round(messy)).toContain('  a = $0E');
  });

  it('round-trips negation and dotted targets', () => {
    const src =
      'game "T"\ntarget ntsc\ncartridge 4k\n\nevery frame:\n  puck.vx = -puck.vx\n  puck.vy = -1\n  puck.x = 80\n';
    expect(round(src)).toBe(src);
  });

  it('round-trips every form rally adds', () => {
    const src = [
      'game "T"',
      'target ntsc',
      'cartridge 4k',
      '',
      'scene s:',
      '  background b',
      '',
      '  band field:',
      '    actor puck is block 2x4 at (80, 96) color white velocity (-1, 1)',
      '    actor paddle uses p at (16, 90) color red controls joystick1 velocity (1, 1)',
      '',
      'every frame:',
      '  paddle moves vertically with joystick1 speed 1 within field',
      '  paddle moves horizontally with joystick1 speed 1 within field',
      '  puck moves by velocity within field',
      '  puck moves vertically by velocity within field',
      '',
      'when puck touches field top or bottom:',
      '  puck.vy = -puck.vy',
      '',
      'when puck touches field left:',
      '  score p1 += 1',
      '  puck.x = 80',
      '',
    ].join('\n');
    expect(round(src)).toBe(src);
  });

  it('round-trips a file with no comments at all', () => {
    const src = 'game "T"\ntarget ntsc\ncartridge 4k\n';
    expect(round(src)).toBe(src);
  });
});

/** Lane crossing, phase A: the lanes block and its rule forms. */
describe('formatter: the lanes block', () => {
  const frogPath = fileURLToPath(
    new URL('../../../tests/fixtures/p1/frog-crossing-surface.p1', import.meta.url),
  );
  const frog = () => readFileSync(frogPath, 'utf8');
  const HEAD = 'game "T"\ntarget ntsc\ncartridge 4k\n\nscene s:\n  background b\n';

  it('round-trips frog-crossing-surface.p1 byte for byte, and is idempotent', () => {
    const text = frog();
    expect(text).toContain('lanes road:'); // the fixture is the one meant (testing.md 3)
    expect(round(text)).toBe(text);
    expect(round(round(text))).toBe(round(text));
  });

  /** The same program as the fixture, with its own header: examples/frog-crossing (phase E). */
  it('reproduces the frog-crossing example byte for byte', () => {
    const text = readFileSync(
      fileURLToPath(new URL('../../../examples/frog-crossing/frog-crossing.p1', import.meta.url)),
      'utf8',
    );
    expect(text).toContain('lanes road:'); // the file is the one meant (testing.md 3)
    expect(round(text)).toBe(text);
  });

  it('keeps a comment above a lane and above the crosser', () => {
    const src = [
      HEAD,
      '  lanes road:',
      '    # the far side',
      '    lane goal color grass',
      '    lane color asphalt with car at 0 color red moving right speed 1',
      '    # where it starts',
      '    lane start color grass',
      '    # the one that crosses',
      '    actor frog uses frog at 76 in start color green controls joystick1',
      '',
    ].join('\n');
    expect(round(src)).toBe(src);
  });

  it('accepts blank lines inside the block, and drops them as it does in a band', () => {
    const tidy = `${HEAD}\n  lanes road:\n    lane goal color grass\n    lane start color grass\n`;
    const spaced = tidy.replace('grass\n    lane start', 'grass\n\n    lane start');
    expect(spaced).not.toBe(tidy);
    expect(round(spaced)).toBe(tidy);
  });

  /**
   * `fmt` runs before `check`, which is what refuses both (E231). Moving the
   * band above the lanes, or merging the blocks, would rewrite the author's
   * file into a different program.
   */
  it('keeps a band written below the lanes, and a second lanes block, where they were', () => {
    const src = [
      HEAD,
      '  band hud height 12:',
      '    score p0 at (60, 2) digits 1 start 0 color c',
      '',
      '  lanes road:',
      '    lane goal color grass',
      '',
      '  band foot height 8:',
      '    score p1 at (92, 2) digits 1 start 0 color c',
      '',
      '  lanes river:',
      '    lane bank color grass',
      '',
      '  band last height 4:',
      '    score p2 at (20, 2) digits 1 start 0 color c',
      '',
      '  lanes sea:',
      '    lane shore color grass',
      '',
    ].join('\n');
    expect(round(src)).toBe(src);
    const first = `${HEAD}\n  lanes road:\n    lane goal color grass\n\n  band foot height 8:\n    score p1 at (92, 2) digits 1 start 0 color c\n`;
    expect(round(first)).toBe(first);
  });

  it('round-trips every lanes form, including the ones the checker refuses', () => {
    const src = [
      HEAD,
      '  lanes road:',
      '    lane top height 16 color grass',
      '    lane height 20 color asphalt with block 8x6 at 4 color red moving left speed 4 copies 3 wide',
      '    lane color asphalt with car at $10 color red moving right speed 1 copies 1 close',
      '    actor frog is block 8x8 at 76 in top color green velocity (1, -1)',
      '    actor toad uses frog at 0 in top color green',
      '',
      'every frame:',
      '  traffic moves within road',
      '  traffic moves vertically within road',
      '  frog hops with joystick1 within road',
      '',
      'when frog hits traffic:',
      '  frog returns to top',
      '',
      'when frog reaches top:',
      '  score p0 += 1',
      '',
    ].join('\n');
    // `$10` is written back as 16: a lane's numbers keep no base, as a sprite's
    // size and an actor's position do not.
    expect(round(src)).toBe(src.replace('at $10', 'at 16'));
  });
});

/**
 * `p1 fmt` rewrites the author's file in place, so a kind the formatter has no
 * case for must throw, not be written as nothing. The statement and band-item
 * switches had no default until lane crossing's phase A; the type checker
 * cannot hold a `void` switch, so this holds it, with a forged node.
 */
describe('formatter: a kind it has no case for', () => {
  const forged = { kind: 'teleport', leading: [] } as unknown;
  const src = [
    'game "T"',
    'target ntsc',
    'cartridge 4k',
    '',
    'scene s:',
    '  background b',
    '',
    '  band field:',
    '    actor a uses s at (1, 2) color c',
    '',
    'every frame:',
    '  a moves with joystick1 speed 1 within field',
    '',
  ].join('\n');

  it('throws on a statement kind, rather than deleting the line', () => {
    const program = parse(src, 't.p1');
    const decls = program.decls.map((d) =>
      d.kind === 'everyFrame' ? { ...d, body: [...d.body, forged] } : d,
    );
    expect(round(src)).toBe(src); // the unforged program formats
    expect(() => format({ ...program, decls } as typeof program)).toThrow(
      /the formatter has no case/,
    );
  });

  it('throws on a band item kind, rather than deleting the line', () => {
    const program = parse(src, 't.p1');
    const decls = program.decls.map((d) =>
      d.kind === 'scene'
        ? { ...d, bands: d.bands.map((b) => ({ ...b, items: [...b.items, forged] })) }
        : d,
    );
    expect(() => format({ ...program, decls } as typeof program)).toThrow(
      /the formatter has no case/,
    );
  });
});
