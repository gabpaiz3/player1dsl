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
