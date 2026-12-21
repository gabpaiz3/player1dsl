import { readFileSync } from 'node:fs';
import { type Diagnostic, P1Error, parse } from '@player1dsl/parser';
import { DIGIT_FONT } from '@player1dsl/runtime';
import { describe, expect, it } from 'vitest';
import { check, digitsCanTouch, layout, sharedLatches } from '../src/index.ts';
import { DESIGN, REFERENCE, read } from './support/lane-scenes.ts';

const TANK = readFileSync('examples/tank-arena/tank-arena.p1', 'utf8');
const RALLY = readFileSync('tests/fixtures/p1/rally-surface.p1', 'utf8');

function edited(text: string, from: string, to: string): string {
  expect(text).toContain(from);
  return text.replace(from, to);
}

function refusals(text: string): Diagnostic[] {
  const game = check(parse(text, 'latches.p1'));
  return sharedLatches(game, layout(game.scene, game.sprites));
}

describe('digitsCanTouch', () => {
  /** Every digit drawn beside every other, pixel by pixel, rather than the masks again. */
  it('agrees with drawing all hundred pairs of digits, at every gap from 0 to 70', () => {
    const lit = (glyph: readonly number[], x: number) =>
      new Set(
        glyph.flatMap((byte, row) =>
          [0, 1, 2, 3, 4, 5, 6, 7].flatMap((i) => (byte & (0x80 >> i) ? [`${row},${x + i}`] : [])),
        ),
      );
    const drawn = (gap: number) =>
      DIGIT_FONT.some((left) => {
        const pixels = lit(left, 0);
        return DIGIT_FONT.some((right) => [...lit(right, gap)].some((at) => pixels.has(at)));
      });

    const gaps = Array.from({ length: 71 }, (_, gap) => gap);
    expect(gaps.filter(drawn)).toEqual([0, 1, 2, 3, 4, 5]);
    // 32 and 64 are in range on purpose: `>>` takes its count modulo 32.
    expect(gaps.filter(digitsCanTouch)).toEqual(gaps.filter(drawn));
  });

  it('does not care which digit is on the left', () => {
    expect([-5, 5, -6, 6].map(digitsCanTouch)).toEqual([true, true, false, false]);
  });
});

describe('a hits rule whose latch another band can set', () => {
  it('accepts both corpus games, whose HUDs draw P0 and P1', () => {
    expect([refusals(TANK), refusals(RALLY)]).toEqual([[], []]);
  });

  it('refuses score digits that can overlap, at the rule, and says how far apart to put them', () => {
    const [found, ...rest] = refusals(edited(TANK, 'at (92, 2)', 'at (65, 2)'));
    expect(rest).toEqual([]);
    expect(found?.code).toBe('E514');
    expect(found?.message).toContain('"score p0" and "score p1" touch in band "hud"');
    expect(found?.hint).toContain('6 pixels apart');
    const line = TANK.split(/\r?\n/).indexOf('when tank0 hits tank1:') + 1;
    expect(line).toBeGreaterThan(0);
    expect(found?.span).toMatchObject({ file: 'latches.p1', line });
    expect(refusals(edited(TANK, 'at (92, 2)', 'at (66, 2)'))).toEqual([]);
  });

  /** Rally plus a band above it holding `actors`, all in the ball's one colour and width. */
  const under = (...actors: string[]) =>
    edited(
      RALLY,
      '  band hud height 12:',
      `  band top height 40:\n${actors.map((a) => `    ${a}\n`).join('')}\n  band hud height 12:`,
    );
  const PADDLE = 'actor wall0 uses paddle at (8, 20) color red';
  const BALL = 'actor drop is block 2x4 at (60, 20) color white';

  it('takes the pair from the binding: a ball and P0 elsewhere refuse only the ball and P0 rule', () => {
    const found = refusals(under(PADDLE, BALL));
    expect(found.map((d) => d.code)).toEqual(['E514']);
    expect(found[0]?.message).toContain('when puck hits paddle0');
    expect(found[0]?.message).toContain('"drop" and "wall0" touch in band "top"');
  });

  // The hint said "drawn by p0 and p1": the catalog's names, which in tank-arena
  // and rally are also the two scores' names.
  it('names the two objects in the SPEC`s words, not the catalog`s', () => {
    const [digits] = refusals(edited(TANK, 'at (92, 2)', 'at (65, 2)'));
    expect(digits?.hint).toContain('drawn by player object P0 and player object P1, and the');
    const [ball] = refusals(under(PADDLE, BALL));
    expect(ball?.hint).toContain('drawn by the ball and player object P0, and the');
  });

  it('accepts a band that draws only one of the two objects', () => {
    expect([refusals(under(PADDLE)), refusals(under(BALL))]).toEqual([[], []]);
  });

  it('refuses another band of actors even when no rule is about them', () => {
    const two = edited(
      TANK,
      '  band hud height 12:',
      '  band top height 40:\n    actor a0 uses tank at (20, 20) color red\n' +
        '    actor a1 uses tank at (90, 20) color blue\n\n  band hud height 12:',
    );
    expect(refusals(two).map((d) => d.message)).toEqual([
      '"when tank0 hits tank1" would also fire when "a0" and "a1" touch in band "top"',
    ]);
  });
});

/**
 * Lane crossing, phase A, task 4. A `hits` rule whose holder has no binding
 * used to return [] -- the rule passed this check without being checked. The
 * checker should already have stopped such a rule, so it is the compiler's bug
 * and throws an Error, not a P1Error. It makes a missed `traffic` binding in
 * phase C loud.
 */
describe('a hits rule whose holder has no binding', () => {
  it('throws, naming the holder, rather than passing the rule unchecked', () => {
    const game = check(parse(TANK, 'latches.p1'));
    const ir = layout(game.scene);
    const unbound = { ...ir, bindings: ir.bindings.filter((b) => b.holder !== 'tank1') };
    // tank1 was bound, so the edit removed something (testing.md 3).
    expect(unbound.bindings).toHaveLength(ir.bindings.length - 1);
    expect(() => sharedLatches(game, unbound)).toThrow(/"tank1"/);
    try {
      sharedLatches(game, unbound);
    } catch (error) {
      expect(error).not.toBeInstanceOf(P1Error);
    }
  });

  it('still passes `when tank0 hits tank0`, one object with no pair, as before', () => {
    const game = check(
      parse(edited(TANK, 'when tank0 hits tank1', 'when tank0 hits tank0'), 'l.p1'),
    );
    expect(sharedLatches(game, layout(game.scene))).toEqual([]);
  });
});

/**
 * Lane crossing, phase C (decision 7): the crosser is bound to P0 and `traffic`
 * to P1 in the lanes block's band, so `when frog hits traffic` is checked
 * against the HUD, the one other band that draws P0 and P1.
 */
describe('sharedLatches with a lanes block', () => {
  it("is [] on the design's example, whose digits are 32 pixels apart", () => {
    expect(refusals(read(DESIGN))).toEqual([]);
  });

  it('E514 with score p1 at (64, 2), 4 pixels from p0', () => {
    const found = refusals(edited(read(DESIGN), 'score p1 at (92, 2)', 'score p1 at (64, 2)'));
    expect(found.map((d) => d.code)).toEqual(['E514']);
    expect(found[0]?.message).toContain('"when frog hits traffic"');
  });

  // Review Focus 5: with one score the HUD draws nothing with P1.
  it('is [] with one score in the HUD', () => {
    const one = edited(
      edited(read(REFERENCE), '    score p1 at (92, 2) digits 1 start 0 color hud\n', ''),
      '  score p1 += 1',
      '  score p0 += 1',
    );
    expect(refusals(one)).toEqual([]);
  });
});
