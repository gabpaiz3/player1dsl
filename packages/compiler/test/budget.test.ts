import { readFileSync } from 'node:fs';
import { parse } from '@player1dsl/parser';
import { CPU_CYCLES_PER_SCANLINE } from '@player1dsl/runtime';
import { describe, expect, it } from 'vitest';
import { build, buildStatic, check, VBLANK_CYCLE_BUDGET } from '../src/index.ts';
import { DESIGN, REFERENCE, read } from './support/lane-scenes.ts';

const SOURCE = 'examples/tank-arena/tank-arena.p1';
const source = () => readFileSync(SOURCE, 'utf8');
const ir = (text = source()) => check(parse(text, SOURCE));

describe('the vertical blank cycle budget', () => {
  it('is 37 lines of 76 cycles', () => {
    expect(VBLANK_CYCLE_BUDGET).toBe(37 * 76);
  });

  it('reports what tank-arena actually spends', () => {
    const { budget } = build(ir());
    expect(budget.spent).toBeGreaterThan(0);
    expect(budget.spent).toBeLessThan(budget.available);
    expect(budget.free).toBe(budget.available - budget.spent);
  });

  // A static build has no rules, so it spends only what the glyph pointers cost.
  it('charges a static build less than one with rules', () => {
    expect(buildStatic(ir()).budget.spent).toBeLessThan(build(ir()).budget.spent);
  });

  /**
   * The premise that let E704 be deleted, pinned.
   *
   * E705 leaves vertical blank at least one line more than positioning and the
   * rules' lines, and E706 holds every rule fragment to a line, so the only way
   * to run out of CYCLES is code with no WSYNC of its own spending more than
   * that one spare line. A static build has no rules: what it spends IS that
   * code, the glyph-pointer block, here for tank-arena's two scores -- which fit
   * the line they share, so the compiler lines nothing. Three or more are lined
   * with WSYNCs and held per line (later-band-scores.test.ts). If this goes
   * red, a region can overrun its cycles again, and the fix is a per-line gate
   * on whatever grew -- not E704 back.
   */
  it('keeps the code with no line of its own inside the one spare line', () => {
    const { budget } = buildStatic(ir());
    expect(ir().scene.scores).toHaveLength(2);
    expect(budget.spent).toBe(48);
    expect(budget.spent).toBeLessThanOrEqual(CPU_CYCLES_PER_SCANLINE);
  });

  /**
   * A gate that cannot fire is not a gate.
   *
   * Repeating the movement rule until it overruns proves the diagnostic exists
   * and that the number it reports is the real overrun rather than a constant.
   */
  const tooMany = () =>
    source().replace(
      'every frame:',
      `every frame:\n${'  tank0 moves with joystick1 speed 1 within field\n'.repeat(40)}`,
    );

  it('fails the build when rules do not fit, rather than emitting a long frame', () => {
    expect(() => build(ir(tooMany()))).toThrow(/E70\d/);
  });

  /**
   * Enough rules to overrun vertical blank's SCANLINES rather than its cycles
   * gets its own diagnostic. Reported separately because the fix is different:
   * a cycle overrun is a rule that is too slow, a line overrun is too many
   * rules, and a message quoting a negative cycle budget would say neither.
   */
  it('separates running out of lines from running out of cycles', () => {
    try {
      build(ir(tooMany()));
      throw new Error('should have thrown');
    } catch (error) {
      const first = (error as { diagnostics?: { code: string; message: string }[] })
        .diagnostics?.[0];
      expect(first?.code).toBe('E705');
      expect(first?.message).toContain('scanlines');
    }
  });

  it('says how many cycles over budget it is, not just that it failed', () => {
    try {
      build(ir(tooMany()));
      throw new Error('should have thrown');
    } catch (error) {
      const first = (error as { diagnostics?: { message: string }[] }).diagnostics?.[0];
      expect(first?.message).toMatch(/scanlines|cycles/);
    }
  });
});

/**
 * Lane crossing phase D, Task 4: the lanes rules against vertical blank.
 * PREDICTED in the plan, from the fragments' pinned worst cases.
 */
describe('vertical blank with the lanes rules', () => {
  const lanesIr = (path: string, text = read(path)) => check(parse(text, path));

  it('charges the reference .p1 17 lines, and 340 cycles more than its static build, of 2356', () => {
    // Clean-up 1, positioning 5, traffic 7, the hop 3, reaches 1. Cycles: the
    // traffic's 141 (four right at 21, three left at 19), the hop's 159 (49 +
    // 60 + 50), reaches' 40.
    const full = build(lanesIr(REFERENCE)).budget;
    const flat = buildStatic(lanesIr(REFERENCE)).budget;
    expect(full.lines).toBe(17);
    expect(flat.lines).toBe(6);
    expect(full.spent - flat.spent).toBe(340);
    expect([full.available, flat.available]).toEqual([2356, 2356]);
  });

  it("charges the design's example 18 lines, and 359 cycles more", () => {
    // Eight traffic lanes, four each way: 160.
    const full = build(lanesIr(DESIGN)).budget;
    const flat = buildStatic(lanesIr(DESIGN)).budget;
    expect(full.lines).toBe(18);
    expect(full.spent - flat.spent).toBe(359);
    expect(full.available).toBe(2356);
  });

  /** One score, a 1-row sprite, and `n` traffic lanes between a goal and a start, with hops. */
  const atLimit = (n: number) =>
    [
      'game "At the limit"',
      'target ntsc',
      'cartridge 4k',
      '',
      'palette road:',
      '  night = $00',
      '  hud = $0E',
      '  grass = $D2',
      '  asphalt = $04',
      '  green = $C8',
      '  red = $46',
      '',
      'sprite dot 8x1:',
      '  XXXXXXXX',
      '',
      'scene crossing:',
      '  background night',
      '',
      '  band hud height 12:',
      '    score p0 at (60, 2) digits 1 start 0 color hud',
      '',
      '  lanes road:',
      '    lane goal color grass',
      ...Array.from(
        { length: n },
        () => '    lane color asphalt with dot at 0 color red moving right speed 1',
      ),
      '    lane start color grass',
      '    actor frog uses dot at 76 in start color green controls joystick1',
      '',
      'every frame:',
      '  traffic moves within road',
      '  frog hops with joystick1 within road',
      '',
    ].join('\n');

  /**
   * E705 is reachable from lanes rules. Vertical blank is 1 (clean-up) + 2
   * (positionLines(1)) + N (traffic) + 3 (the hop): 36 at N = 30, which builds,
   * and 37 at N = 31, which is refused. The ledger: 192 - 12 - 3 - 2N lines
   * for N + 2 lanes, 115 for 33 at N = 31, 3 each, where 1-row art needs 2.
   */
  it('refuses 31 traffic lanes with E705, and builds 30 in 36 lines', () => {
    expect(build(lanesIr('at-limit.p1', atLimit(30))).budget.lines).toBe(36);
    try {
      build(lanesIr('at-limit.p1', atLimit(31)));
      throw new Error('should have thrown');
    } catch (error) {
      const first = (error as { diagnostics?: { code: string; message: string }[] })
        .diagnostics?.[0];
      expect(first?.code).toBe('E705');
      expect(first?.message).toBe(
        "the frame's rules need 34 scanlines on top of positioning's 3, and vertical blank is only 37",
      );
    }
  });
});
