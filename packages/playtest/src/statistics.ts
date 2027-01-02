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

/**
 * Fewer blocks than this, counting only blocks in which a point was played, say too
 * little about their own scatter to judge by. A block with no points says nothing.
 */
export const LEAST_BLOCKS = 10;

/**
 * Fewer points than this cannot tell 60% from an even 50% even if every point were an
 * independent toss: the binomial 95% interval at a half is 1.96 * 0.5 / sqrt(N) wide
 * on each side, which is 10 points of share at N = 97. Ten points of share is the
 * smallest gap either verdict needs (`SKILL_TAKES` is 0.6, and EVEN needs a far
 * narrower interval still), so below this nothing is judged.
 */
export const LEAST_POINTS = 100;

/**
 * How many blocks the estimate really rests on: Kish's effective number,
 * (sum of w)^2 / (sum of w^2), where w is a block's points. Blocks of equal size give
 * their number; one block holding nearly all the points gives about one. Ten blocks
 * of which one has 4,000 points and nine have 2 are one block's worth, and its
 * scatter can say nothing. Chosen over a cap on any one block's share because it
 * needs no second threshold: it asks for `LEAST_BLOCKS` again, of blocks that count.
 */
export function effectiveBlocks(blocks: readonly Block[]): number {
  const sum = blocks.reduce((total, { of }) => total + of, 0);
  const squares = blocks.reduce((total, { of }) => total + of * of, 0);
  return squares === 0 ? 0 : (sum * sum) / squares;
}

/**
 * Wilson's 95% interval for `won` of `of` independent points: the narrowest an
 * interval may be. Blocks that happen to agree scatter by nothing, and their own
 * interval would be no width at all; streaks make points say less than tosses, never
 * more.
 */
export function binomial(won: number, of: number): { low: number; high: number } {
  const z2 = Z_95 ** 2;
  const p = won / of;
  const centre = (p + z2 / (2 * of)) / (1 + z2 / of);
  const half = (Z_95 / (1 + z2 / of)) * Math.sqrt((p * (1 - p)) / of + z2 / (4 * of * of));
  return { low: Math.max(0, centre - half), high: Math.min(1, centre + half) };
}

/**
 * The share over all blocks, or null where nothing can be said: too few blocks with
 * points, too few points, or points so unevenly spread that too few blocks carry them. A ratio estimate, because a game stopped by its time
 * limit has fewer points than the rest and should weigh less. The interval is the
 * t interval over blocks, widened where needed to the binomial one for the points.
 */
export function estimate(all: readonly Block[]): Estimate | null {
  const blocks = all.filter(({ of }) => of > 0);
  const points = blocks.reduce((sum, { of }) => sum + of, 0);
  const n = blocks.length;
  if (n < LEAST_BLOCKS || points < LEAST_POINTS || effectiveBlocks(blocks) < LEAST_BLOCKS) {
    return null;
  }
  const won = blocks.reduce((sum, { won }) => sum + won, 0);
  const share = won / points;
  const squares = blocks.reduce((sum, { won, of }) => sum + (won - share * of) ** 2, 0);
  const independent = Math.sqrt((share * (1 - share)) / points);
  const scatter = Math.sqrt((n / (n - 1)) * squares) / points;
  const error = Math.max(scatter, independent);
  const t = t95(n - 1);
  const floor = binomial(won, points);
  return {
    share,
    low: Math.max(0, Math.min(share - t * error, floor.low)),
    high: Math.min(1, Math.max(share + t * error, floor.high)),
    detectable: (t + Z_POWER) * error,
    streakiness: independent === 0 ? 1 : scatter / independent,
    blocks: n,
    points,
  };
}

/** One share less another, from two lots of blocks that share no luck. */
export interface Difference {
  readonly difference: number;
  /** The 95% interval around it. */
  readonly low: number;
  readonly high: number;
  /** The smallest true difference a run like this would show, above 0, four times in five. */
  readonly detectable: number;
}

/**
 * How much larger the first share is, or null where either says nothing. The interval is
 * put together from the two shares' own (Newcombe's way, Statistics in Medicine 17, 1998,
 * method 10; Zou and Donner, the same journal 27, 2008, for any two intervals): each end
 * goes as far from the difference as the two nearest ends would together, as the
 * hypotenuse of both. So it has the blocks' scatter in it, and is never narrower than
 * separate points would give, because neither of the two is.
 */
export function difference(first: Estimate | null, second: Estimate | null): Difference | null {
  if (!first || !second) return null;
  const apart = first.share - second.share;
  const below = Math.hypot(first.share - first.low, second.high - second.share);
  const above = Math.hypot(first.high - first.share, second.share - second.low);
  return {
    difference: apart,
    low: apart - below,
    high: apart + above,
    // `below` is what 1.96 errors come to, and this is 2.8 of them.
    detectable: below * (1 + Z_POWER / Z_95),
  };
}
