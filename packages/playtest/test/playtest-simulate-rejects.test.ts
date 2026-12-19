import { describe, expect, it } from 'vitest';
import {
  compile,
  firstPlayerShares,
  fixtures,
  judgeEven,
  judgeSkill,
  leftShare,
  playFixture,
  RALLY_PLAYERS,
  type Score,
  SKILLS,
  type Skill,
  wonBy,
} from '../src/index.ts';
import { deafPaddles, rallyToJudge, SOAK_TIMEOUT, shortPaddle } from './support/playtest-corpus.ts';

/**
 * Games the simulated players must turn down, and the same games without the fault.
 * All of them are whole `.p1` files that the compiler builds: nothing here is an
 * edited ROM or a doctored player.
 *
 * Ten pairs of games of a point or two, the fewest that get a verdict at all. That is
 * enough only because the faults are gross. A subtle one takes the long run.
 */
const { strong, average, beginner } = SKILLS;

function games(text: string, who: readonly [Skill, Skill], points: number, pairs = 10): Score[] {
  const subject = compile(text, 'judged.p1');
  const scores = fixtures(...who, 1, { pairs, points, frames: 10_000 }).map((fixture) =>
    playFixture(subject, RALLY_PLAYERS, fixture),
  );
  expect(scores.map(({ taken }) => taken.length)).toEqual(scores.map(() => points));
  return scores;
}

describe('equal players', { timeout: SOAK_TIMEOUT }, () => {
  // Opposite answers, from games that differ only in which paddle is the short one.
  it.each([
    ['left', 0],
    ['right', 1],
  ] as const)('get an uneven game where the %s paddle is one line tall', (_, short) => {
    const left = leftShare(games(shortPaddle(short), [strong, strong], 2));
    expect(judgeEven(left)).toBe('fail');
    if (short === 0) expect(left?.high).toBeLessThan(0.4);
    else expect(left?.low).toBeGreaterThan(0.6);
  });

  it('are not said to get an even game, or an uneven one, from as few games of a fair one', () => {
    const left = leftShare(games(rallyToJudge(), [average, average], 1));
    expect(left).not.toBeNull();
    expect(judgeEven(left)).toBe('not enough data');
  });
});

describe('a strong player and a beginner', { timeout: SOAK_TIMEOUT }, () => {
  it('are seen not to matter where the paddles ignore the sticks', () => {
    const scores = games(deafPaddles(), [strong, beginner], 4);
    const shares = firstPlayerShares(scores);
    expect(judgeSkill(shares)).toBe('fail');
    // Two points each, whoever sits where: it is the skill that does nothing, and not
    // one side that always wins.
    expect(shares.map((e) => e?.share)).toEqual([0.5, 0.5]);
    expect(new Set(scores.map(({ taken }) => taken.join())).size).toBe(1);
  });

  it('are seen to matter where the paddles do not', () => {
    const scores = games(rallyToJudge(), [strong, beginner], 2, 3);
    const strongest = scores.reduce((sum, s, i) => sum + wonBy(i % 2 === 0 ? 0 : 1, s).won, 0);
    expect(strongest).toBeGreaterThanOrEqual(9); // of 12, where paddles that ignore them give 6
  });
});
