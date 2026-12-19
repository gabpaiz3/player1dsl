/**
 * How sure a share of the points is, when the points are not independent.
 *
 * A point is not a coin toss: rally serves towards whoever just missed, so points
 * come in streaks and N of them say less than N tosses would. Treating them as
 * tosses gives an interval that is too narrow and calls luck an advantage.
 *
 * So the unit here is a BLOCK OF WHOLE GAMES, never a point. Every game starts from
 * reset with its own random numbers, so blocks are independent whatever happens
 * inside one, and how far they scatter already has the streaks in it. Nothing is
 * assumed about how long a streak is. `playtest-statistics.test.ts` holds the
 * interval to streaky points whose true share is known.
 */

/** One block: the points one party took, of all the points played. */
export interface Block {
  readonly won: number;
  readonly of: number;
}

export interface Estimate {
  /** The share of the points, 0 to 1. */
  readonly share: number;
  /** The 95% interval around it. */
  readonly low: number;
  readonly high: number;
  /**
   * The smallest difference from any one share that this many blocks, scattering
   * as these did, would show in four runs of five. An interval excluding a share
   * by luck of the draw half the time is not a detector of it.
   */
  readonly detectable: number;
  /** The standard error over what independent points would have given: 1 is no streaks. */
  readonly streakiness: number;
  readonly blocks: number;
  readonly points: number;
}

const Z_95 = 1.959964;
/** One-sided 80%: four runs in five. */
const Z_POWER = 0.841621;

/** Student's t at 95%, two-sided: Fisher's expansion, good to 0.001 from 9 degrees. */
export function t95(degrees: number): number {
  const z = Z_95;
  const z3 = z ** 3;
  const z5 = z ** 5;
  const z7 = z ** 7;
  return (
    z +
    (z3 + z) / (4 * degrees) +
    (5 * z5 + 16 * z3 + 3 * z) / (96 * degrees ** 2) +
    (3 * z7 + 19 * z5 + 17 * z3 - 15 * z) / (384 * degrees ** 3)
  );
}

/** Fewer blocks than this say too little about their own scatter to judge by. */
export const LEAST_BLOCKS = 10;

/**
 * The share over all blocks, or null where nothing can be said: too few blocks, or
 * no points. A ratio estimate, because a game stopped by its time limit has fewer
 * points than the rest and should weigh less.
 */
export function estimate(blocks: readonly Block[]): Estimate | null {
  const points = blocks.reduce((sum, { of }) => sum + of, 0);
  const n = blocks.length;
  if (n < LEAST_BLOCKS || points === 0) return null;
  const share = blocks.reduce((sum, { won }) => sum + won, 0) / points;
  const squares = blocks.reduce((sum, { won, of }) => sum + (won - share * of) ** 2, 0);
  const error = Math.sqrt((n / (n - 1)) * squares) / points;
  const t = t95(n - 1);
  const independent = Math.sqrt((share * (1 - share)) / points);
  return {
    share,
    low: Math.max(0, share - t * error),
    high: Math.min(1, share + t * error),
    detectable: (t + Z_POWER) * error,
    streakiness: independent === 0 ? 1 : error / independent,
    blocks: n,
    points,
  };
}
