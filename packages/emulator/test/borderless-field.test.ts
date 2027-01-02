import { readFileSync } from 'node:fs';
import { build, buildStatic, check } from '@player1dsl/compiler';
import { P1Error, parse } from '@player1dsl/parser';
import { describe, expect, it } from 'vitest';
import { SILENT_TANK } from '../../compiler/test/support/silent.ts';
import { Machine } from '../src/index.ts';
import { registerName } from '../src/trace.ts';

/**
 * A band that draws actors and has no playfield.
 *
 * Until rally's phase C, `decompose()` read "no playfield" as "a glyph band".
 * Reviewing the joystick-pong design ran `main`'s compiler on two such scenes:
 *
 *   - with no band height, the ledger refused it with E503, 174 short, because
 *     a glyph row's lines are its authored height and there was none;
 *   - with `height 174`, the static build drew a 518-line frame. The glyph
 *     emitter takes its row count from its objects' height, and actors drawn as
 *     glyphs have none, so `cpy #0` wrapped through 256 rows. The ruled build
 *     threw a plain Error, because the band had no loop row to bound a move by.
 *
 * Each case here was watched fail that way before the decomposition was fixed.
 */

/** Silent, for the scenes here that take its rules out. */
const SOURCE = SILENT_TANK;
const PLAYFIELD = '    playfield border thickness 8, mode reflect, color walls\n';

/** tank-arena with its playfield removed, after asserting the text is there. */
function borderless(edit: (source: string) => string = (s) => s): string {
  const source = readFileSync(SOURCE, 'utf8');
  expect(source).toContain(PLAYFIELD);
  return edit(source.replace(PLAYFIELD, ''));
}

function frameOf(rom: Uint8Array) {
  const machine = new Machine(rom);
  machine.runFrame(); // reset's partial frame
  machine.runFrame();
  return machine.runFrame({ trace: true });
}

const split = (f: ReturnType<typeof frameOf>) => [
  f.scanlines,
  f.vsyncLines,
  f.vblankLines,
  f.visibleLines,
  f.overscanLines,
];

describe('a borderless band of two sprites', () => {
  it('builds a 262-line frame with no band height, static and ruled', () => {
    const game = check(parse(borderless(), SOURCE));
    expect(split(frameOf(buildStatic(game).rom))).toEqual([262, 3, 37, 192, 30]);
    expect(split(frameOf(build(game).rom))).toEqual([262, 3, 37, 192, 30]);
  });

  it('builds a 262-line frame with an authored height that balances, static and ruled', () => {
    // 192 - 12 (HUD) - 6 (transition) - 1 (entry row) = 173.
    const text = borderless((s) => s.replace('  band field:\n', '  band field height 173:\n'));
    expect(text).toContain('band field height 173:');
    const game = check(parse(text, SOURCE));
    expect(split(frameOf(buildStatic(game).rom))).toEqual([262, 3, 37, 192, 30]);
    expect(split(frameOf(build(game).rom))).toEqual([262, 3, 37, 192, 30]);
  });

  it('draws no playfield, because the band has none', () => {
    const frame = frameOf(build(check(parse(borderless(), SOURCE))).rom);
    const pf = (frame.writes ?? []).filter((w) => /^PF[012]$/.test(registerName(w.register)));
    expect(pf.length).toBeGreaterThan(0); // the band's entry row still writes them
    expect(pf.filter((w) => w.value !== 0)).toEqual([]);
  });

  it('clamps a move at x = 0 rather than emitting a negative constant', () => {
    // With no side wall a player's xMin was 0 - 3 = -3, and the left clamp's
    // constant xMin + 1 reached the source negative, which does not assemble.
    // Floored at 0, the constant is 1 and the clamp rests on 0.
    const { source } = build(check(parse(borderless(), SOURCE)));
    const lines = source.split('\n').map((l) => l.trim());
    expect(lines.filter((l) => l === 'cpx #1')).toHaveLength(2); // both tanks' left clamps
    expect(source).not.toMatch(/#\$?-/);
  });
});

/** The two scenes PR 18's review built: each drew a wrong picture at 262 lines. */
describe('a borderless band holding both scores and actors', () => {
  const code = (text: string) => {
    try {
      buildStatic(check(parse(text, SOURCE)));
    } catch (error) {
      if (error instanceof P1Error) return error.diagnostics[0]?.code;
      throw error;
    }
    return undefined;
  };
  const P1_SCORE = '    score p1 at (92, 2) digits 1 start 5 color hud\n';

  it('refuses a block in the HUD, whose digits vanished under the ball kernel', () => {
    const text = borderless((s) =>
      s.replace(P1_SCORE, `${P1_SCORE}    actor puck is block 2x4 at (80, 6) color hud\n`),
    );
    expect(text).toContain('actor puck is block');
    expect(code(text)).toBe('E511');
  });

  it("refuses a score in the field, which drew the tank at the score's x", () => {
    const text = borderless((s) =>
      s
        .replace(P1_SCORE, '')
        .replace('  band field:\n', `  band field:\n${P1_SCORE}`)
        .replace(/\n {4}actor tank1 [^\n]*\n/, '\n')
        .replace(/\n {2}tank1 moves [^\n]*\n/, '\n')
        .replace(/\nwhen tank0 hits tank1:[\s\S]*$/, '\n'),
    );
    expect(text).toContain(`  band field:\n${P1_SCORE}`);
    expect(text).not.toContain('tank1');
    expect(code(text)).toBe('E511');
  });
});

/**
 * The ball kernel's padded table holds rows at 0 and at 256 - H + 1 .. 255,
 * so an object taller than 256 minus the loop's lines reads its own rows again
 * further down the field. It threw a plain Error from the emitter; `p1 check`
 * never saw it.
 */
describe('an object too tall for the ball kernel', () => {
  const tall = (h: number) =>
    borderless((s) =>
      s.replace(
        '    actor tank1 uses tank at (110, 60) color blue controls joystick2\n',
        `    actor tank1 uses tank at (110, 60) color blue controls joystick2\n    actor puck is block 2x${h} at (80, 120) color walls\n`,
      ),
    );

  it('is refused with E512, in both builds', () => {
    expect(tall(100)).toContain('block 2x100');
    for (const isStatic of [true, false]) {
      let refusal: unknown;
      try {
        build(check(parse(tall(100), SOURCE)), { static: isStatic });
      } catch (error) {
        refusal = error;
      }
      expect(refusal).toBeInstanceOf(P1Error);
      expect((refusal as P1Error).diagnostics[0]?.code).toBe('E512');
    }
  });

  it('builds at the tallest height that fits: 256 minus the loop lines', () => {
    // The field is 173 lines, so 83 fits and 84 does not.
    expect(buildStatic(check(parse(tall(83), SOURCE))).rom.byteLength).toBe(4096);
    expect(() => buildStatic(check(parse(tall(84), SOURCE)))).toThrow(/E512/);
  });
});
