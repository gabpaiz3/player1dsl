import { describe, expect, it } from 'vitest';
import {
  type Block,
  binomial,
  EVEN_WITHIN,
  effectiveBlocks,
  estimate,
  judgeEven,
  judgeSkill,
  LEAST_BLOCKS,
  LEAST_POINTS,
  Random,
  SKILL_TAKES,
  t95,
} from '../src/index.ts';

/** Games of points that come in streaks, with a true share that is known. */
function streaky(
  random: Random,
  { repeat, share, blocks, points }: Record<'repeat' | 'share' | 'blocks' | 'points', number>,
): Block[] {
  const chance = (p: number) => random.between(0, 999_999) < p * 1_000_000;
  // A point is the last one's again with probability `repeat`, and else a fresh draw.
  // The first is a fresh draw, so every point is the left's with probability `share`.
  return Array.from({ length: blocks }, () => {
    let left = chance(share);
    let won = 0;
    for (let i = 0; i < points; i += 1) {
      if (i > 0 && !chance(repeat)) left = chance(share);
      won += Number(left);
    }
    return { won, of: points };
  });
}

const RUN = { repeat: 0.4, share: 0.5, blocks: 40, points: 40 };
const SERIES = 1000;

function many<T>(of: typeof RUN, ask: (blocks: Block[]) => T): T[] {
  const random = new Random(7);
  return Array.from({ length: SERIES }, () => ask(streaky(random, of)));
}

const part = (answers: readonly boolean[]) => answers.filter(Boolean).length / answers.length;

describe('the interval', () => {
  it.each([0.5, 0.62])('holds a true share of %d about 95 times in 100', (share) => {
    const held = many({ ...RUN, share }, (blocks) => {
      const e = estimate(blocks);
      return e !== null && e.low <= share && share <= e.high;
    });
    expect(part(held)).toBeGreaterThan(0.93);
    expect(part(held)).toBeLessThan(0.97);
  });

  it('would hold it far less often if each point were counted as a separate toss', () => {
    // The known-positive: the streaks are there, and this is what ignoring them does.
    const held = many(RUN, (blocks) => {
      const tosses = blocks.reduce((sum, { of }) => sum + of, 0);
      const share = blocks.reduce((sum, { won }) => sum + won, 0) / tosses;
      return Math.abs(share - 0.5) <= 1.96 * Math.sqrt(0.25 / tosses);
    });
    expect(part(held)).toBeLessThan(0.85);
    const streakiness = many(RUN, (blocks) => estimate(blocks)?.streakiness ?? 0);
    const mean = streakiness.reduce((a, b) => a + b, 0) / SERIES;
    expect(mean).toBeGreaterThan(1.3);
    expect(mean).toBeLessThan(1.7); // sqrt((1 + 0.4) / (1 - 0.4)) is 1.53, for long games
  });

  it('shows an advantage of the size it says it can in about four runs of five', () => {
    const sizes = many(RUN, (blocks) => estimate(blocks)?.detectable ?? 0);
    const detectable = sizes.reduce((a, b) => a + b, 0) / SERIES;
    expect(detectable).toBeGreaterThan(0.03);
    const shown = many({ ...RUN, share: 0.5 + detectable }, (blocks) => {
      const e = estimate(blocks);
      return e !== null && e.low > 0.5;
    });
    expect(part(shown)).toBeGreaterThan(0.75);
    expect(part(shown)).toBeLessThan(0.86);
  });

  it('weighs a game cut short by the points it had', () => {
    const whole = Array.from({ length: 10 }, () => ({ won: 5, of: 10 }));
    expect(estimate([...whole, { won: 1, of: 1 }])?.share).toBeCloseTo(51 / 101, 10);
  });

  it('is Student`s t, from a table', () => {
    expect(t95(9)).toBeCloseTo(2.262, 2);
    expect(t95(39)).toBeCloseTo(2.023, 3);
  });

  it('says nothing from too few games, or from games without a point', () => {
    const fair = { won: 10, of: 20 };
    expect(estimate(Array.from({ length: LEAST_BLOCKS - 1 }, () => fair))).toBeNull();
    expect(estimate(Array.from({ length: LEAST_BLOCKS }, () => fair))).not.toBeNull();
    expect(estimate(Array.from({ length: 50 }, () => ({ won: 0, of: 0 })))).toBeNull();
    // Games without a point are not games to judge by, however many there are.
    const empty = Array.from({ length: 40 }, () => ({ won: 0, of: 0 }));
    expect(
      estimate([...Array.from({ length: LEAST_BLOCKS - 1 }, () => fair), ...empty]),
    ).toBeNull();
  });

  it('says nothing from too few points, however many games had them', () => {
    const few = (n: number) => Array.from({ length: n }, () => ({ won: 1, of: 2 }));
    expect(estimate(few(LEAST_POINTS / 2 - 1))).toBeNull();
    expect(estimate(few(LEAST_POINTS / 2))).not.toBeNull();
  });

  it('says nothing where one block holds nearly all the points', () => {
    const small = Array.from({ length: 9 }, () => ({ won: 1, of: 2 }));
    // The review's case: an even pair of 2,000-point games and nine pairs of a point each.
    expect(effectiveBlocks([{ won: 2000, of: 4000 }, ...small])).toBeLessThan(1.1);
    expect(estimate([{ won: 2000, of: 4000 }, ...small])).toBeNull();
    // Kish's number is the number of blocks where they are alike.
    expect(effectiveBlocks(Array.from({ length: 12 }, () => ({ won: 3, of: 40 })))).toBeCloseTo(
      12,
      9,
    );
  });

  it('is never narrower than the interval for that many separate points', () => {
    // Blocks that all agree scatter by nothing.
    const agreeing = estimate(Array.from({ length: 20 }, () => ({ won: 10, of: 20 })));
    const floor = binomial(200, 400);
    expect(agreeing?.low).toBeLessThanOrEqual(floor.low);
    expect(agreeing?.high).toBeGreaterThanOrEqual(floor.high);
    expect(agreeing?.low).toBeGreaterThan(0.44);
    // Wilson's interval for 200 of 400, from a table.
    expect(floor.low).toBeCloseTo(0.451, 3);
    expect(floor.high).toBeCloseTo(0.549, 3);
    // All of the points to one side is not certainty.
    const all = estimate(Array.from({ length: 10 }, () => ({ won: 10, of: 10 })));
    expect(all?.low).toBeCloseTo(0.963, 3);
  });
});

describe('the verdict', () => {
  const between = (low: number, high: number) => ({
    ...{ share: (low + high) / 2, low, high, detectable: 0, streakiness: 1 },
    ...{ blocks: 20, points: 400 },
  });

  it.each([
    ['pass', 0.46, 0.54],
    // Surely ahead, and surely by too little to matter.
    ['pass', 0.51, 0.54],
    ['not enough data', 0.44, 0.54],
    ['not enough data', 0.3, 0.7],
    ['fail', 0.51, 0.6],
    ['fail', 0.3, 0.4],
  ] as const)('on an even game is "%s" for an interval from %d to %d', (verdict, low, high) => {
    expect(judgeEven(between(low, high))).toBe(verdict);
  });

  it('is never "even" for want of data', () => {
    expect(judgeEven(null)).toBe('not enough data');
    // A lopsided game played briefly: a half is often inside the interval.
    const lopsided = { ...RUN, share: 0.5 + 2 * EVEN_WITHIN, blocks: 10, points: 12 };
    const verdicts = many(lopsided, (blocks) => judgeEven(estimate(blocks)));
    expect(part(verdicts.map((v) => v === 'not enough data'))).toBeGreaterThan(0.5);
    expect(part(verdicts.map((v) => v === 'pass'))).toBeLessThan(0.01);
  });

  it('on skill needs both sides, and fails on either', () => {
    const [well, poorly] = [between(SKILL_TAKES + 0.01, 0.9), between(0.4, SKILL_TAKES - 0.01)];
    const unsure = between(0.5, 0.7);
    expect(judgeSkill([well, well])).toBe('pass');
    expect(judgeSkill([well, poorly])).toBe('fail');
    expect(judgeSkill([poorly, unsure])).toBe('fail');
    expect(judgeSkill([well, unsure])).toBe('not enough data');
    expect(judgeSkill([well, null])).toBe('not enough data');
    expect(judgeSkill([])).toBe('not enough data');
  });
});
