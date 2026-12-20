import { availableParallelism } from 'node:os';
import { describe, expect, it } from 'vitest';
import {
  firstPlayerShares,
  fixtures,
  judgeEven,
  judgeSkill,
  leftShare,
  playOnCores,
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
 * About the fewest points that get a verdict at all: `LEAST_POINTS` of them, in at
 * least `LEAST_BLOCKS` games or pairs. That is enough only because the faults are gross. A subtle one takes the long run.
 */
const { strong, beginner } = SKILLS;

/**
 * Played on other processes, as the command plays them: a hundred points take a while.
 * On no more than half the cores, since other suites may be running beside this one.
 * How many processes play them changes how long it takes, and nothing else.
 */
const HALF_THE_CORES = Math.max(1, Math.floor(availableParallelism() / 2));

async function games(
  text: string,
  who: readonly [Skill, Skill],
  { pairs, points }: { pairs: number; points: number },
): Promise<Score[]> {
  const job = { text, file: 'judged.p1', players: 'rally' };
  const planned = fixtures(...who, 1, { pairs, points, frames: 10_000 });
  const scores = await playOnCores(job, planned, HALF_THE_CORES);
  expect(scores.map(({ taken }) => taken.length)).toEqual(scores.map(() => points));
  return scores;
}

describe('equal players', { timeout: SOAK_TIMEOUT }, () => {
  // Opposite answers, from games that differ only in which paddle is the short one.
  it.each([
    ['left', 0],
    ['right', 1],
  ] as const)('get an uneven game where the %s paddle is one line tall', async (_, short) => {
    const left = leftShare(
      await games(shortPaddle(short), [strong, strong], { pairs: 10, points: 5 }),
    );
    expect(judgeEven(left)).toBe('fail');
    if (short === 0) expect(left?.high).toBeLessThan(0.5);
    else expect(left?.low).toBeGreaterThan(0.5);
  });
});

describe('a strong player and a beginner', { timeout: SOAK_TIMEOUT }, () => {
  it('are seen not to matter where the paddles ignore the sticks', async () => {
    const scores = await games(deafPaddles(), [strong, beginner], { pairs: 2, points: 10 });
    // Every game is the same one, whoever plays and by whatever luck, so twenty pairs
    // of them need not be played to know what they would be.
    expect(new Set(scores.map(({ taken }) => taken.join())).size).toBe(1);
    const shares = firstPlayerShares(Array.from({ length: 10 }, () => scores).flat());
    expect(judgeSkill(shares)).toBe('fail');
    // The seat takes the points, whoever sits in it: the strong player's share from one
    // side is the beginner's from the other.
    const [left, right] = shares.map((e) => e?.share ?? Number.NaN);
    expect(left).toBeCloseTo(1 - (right ?? Number.NaN), 9);
  });

  it('are seen to matter where the paddles do not', async () => {
    const scores = await games(rallyToJudge(), [strong, beginner], { pairs: 2, points: 2 });
    const strongest = scores.reduce((sum, s, i) => sum + wonBy(i % 2 === 0 ? 0 : 1, s).won, 0);
    expect(strongest).toBeGreaterThanOrEqual(7); // of 8, where paddles that ignore them give 4
  });
});
