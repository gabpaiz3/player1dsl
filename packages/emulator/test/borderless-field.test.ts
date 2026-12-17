import { readFileSync } from 'node:fs';
import { build, buildStatic, check } from '@player1dsl/compiler';
import { parse } from '@player1dsl/parser';
import { describe, expect, it } from 'vitest';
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

const SOURCE = 'examples/tank-arena/tank-arena.p1';
const PLAYFIELD = '    playfield border thickness 8, mode reflect, color walls\n';

/** tank-arena with its playfield removed, after asserting the text is there. */
function borderless(edit: (source: string) => string = (s) => s): string {
  const source = readFileSync(SOURCE, 'utf8');
  expect(source).toContain(PLAYFIELD);
  return edit(source.replace(PLAYFIELD, ''));
}

function frameOf(rom: Uint8Array) {
  const machine = new Machine(rom);
  machine.runFrame(); // reset's partial frame, which never set VBLANK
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
