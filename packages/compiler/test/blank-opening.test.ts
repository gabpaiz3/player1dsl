import { P1Error, parse } from '@player1dsl/parser';
import { cycleCost, vblankFirstLine } from '@player1dsl/runtime';
import { describe, expect, it } from 'vitest';
import { build, check } from '../src/index.ts';
import { atTheLimit, BLANK_OPENING, TOUCH_RULE, touching } from './support/blank-openings.ts';
import { REFERENCE, read, rules } from './support/lane-scenes.ts';

/**
 * Vertical blank's first rule shares its line with the end of vertical sync.
 *
 * Until 2027-01-01 nothing charged the two together. No game was known to overrun:
 * a `touches` rule of 76 cycles by itself ends its line on cycle 74, because its
 * charge adds both of its arms (MEASURED by a reviewer). Straight-line code has no
 * such slack. Where the two do not fit one line, the rules start on the next, as
 * overscan's do. Here are the lines charged; `blank-opening.test.ts` in the
 * emulator package runs the frames.
 */
describe("FRAME-2: vertical blank's first rule and the end of vertical sync", () => {
  const ir = (source: string) => check(parse(source, 'opening.p1'));

  /** Vertical blank's lines, and whether the rules start on a fresh one. */
  function opened(source: string): { lines: number; fresh: boolean } {
    const result = build(ir(source));
    const text = result.source.split('\n').map((l) => l.split(';')[0]?.trim() ?? '');
    const start = result.source.split('\n').findIndex((l) => l.startsWith('; --- vertical blank'));
    expect(start).toBeGreaterThan(0);
    expect(text[start - 2]).toBe('sta VSYNC');
    return { lines: result.budget.lines, fresh: text[start + 1] === 'sta WSYNC' };
  }

  const code = (source: string): string | undefined => {
    try {
      build(ir(source));
    } catch (error) {
      if (error instanceof P1Error) return error.diagnostics[0]?.code;
      throw error;
    }
    return undefined;
  };

  it('reads the opening from what the frame driver emits', () => {
    expect(cycleCost(vblankFirstLine())).toBe(BLANK_OPENING);
  });

  // Positioning is 5 lines for two objects and 8 for rally's three.
  it('shares the line at exactly 76 cycles, and not at 77', () => {
    expect(opened(atTheLimit(65))).toEqual({ lines: 9, fresh: false });
    expect(opened(atTheLimit(66))).toEqual({ lines: 10, fresh: true });
  });

  it('spends the line for every longer rule that fits one by itself, and no other', () => {
    for (let n = 1; TOUCH_RULE + 5 * n <= 76; n += 1) {
      const fresh = BLANK_OPENING + TOUCH_RULE + 5 * n > 76;
      expect([n, opened(touching(n))]).toEqual([n, { lines: fresh ? 7 : 6, fresh }]);
    }
    expect(opened(touching(8)).fresh).toBe(true);
    expect(code(touching(9))).toBe('E706'); // 80 by itself
  });

  /** 31 lines of rules are all that fit beside 5 of positioning; the opening's is one of them. */
  it('counts the line towards the 36 vertical blank can give: E705, not a long frame', () => {
    const withRules = (source: string, count: number) => {
      const game = ir(source);
      const [first] = game.touches;
      if (!first) throw new Error('the scene should have a touches rule');
      return { ...game, touches: Array.from({ length: count }, () => first) };
    };
    const last = (source: string, count: number): number | string => {
      try {
        return build(withRules(source, count)).budget.lines;
      } catch (error) {
        if (error instanceof P1Error) return error.diagnostics[0]?.code ?? '';
        throw error;
      }
    };
    expect([last(touching(6), 31), last(touching(6), 32)]).toEqual([36, 'E705']);
    expect([last(touching(7), 30), last(touching(7), 31)]).toEqual([36, 'E705']);
  });

  /**
   * LANG-2: the count is one line a rule and then some, so the hint says what the
   * rest is, and only when it is there. Positioning is 8 lines for rally's objects.
   */
  describe('E705 says what the count holds besides the rules', () => {
    const OPENING = 'end of vertical sync';
    const HUD = 'sets up the HUD';
    const touches = (source: string, count: number) => {
      const game = ir(source);
      const [first] = game.touches;
      if (!first) throw new Error('the scene should have a touches rule');
      const refused = { ...game, touches: Array.from({ length: count }, () => first) };
      try {
        build(refused);
      } catch (error) {
        if (!(error instanceof P1Error)) throw error;
        const [found] = error.diagnostics;
        return {
          code: found?.code,
          needs: Number(found?.message.match(/rules need (\d+) scanlines/)?.[1]),
          opening: found?.hint?.includes(OPENING),
          hud: found?.hint?.includes(HUD),
        };
      }
      throw new Error('should have been refused');
    };
    const lives = (stores: number): string =>
      rules(
        read('tests/fixtures/p1/lives/rally-lives.p1'),
        `when puck touches field left:\n  lives tries -= 1\n${'  paddle1.y = 90\n'.repeat(stores)}\n` +
          'when tries run out:\n  game over color red until joystick2 fires\n',
      );

    it.each([
      ['rules alone', touching(1), 32, 32, false, false],
      ['a first rule on a line of its own', touching(7), 31, 32, true, false],
      ['a game with lives', lives(0), 30, 31, false, true],
      ['both', lives(5), 30, 32, true, true],
    ])('%s', (_, source, count, needs, opening, hud) => {
      expect(touches(source, count)).toEqual({ code: 'E705', needs, opening, hud });
    });
  });

  it("a lanes game's first line is its clean-up's, which always fits", () => {
    expect(opened(read(REFERENCE))).toEqual({ lines: 17, fresh: false });
  });
});
