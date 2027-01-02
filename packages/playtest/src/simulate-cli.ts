import { readFileSync } from 'node:fs';
import { compile } from './play.ts';
import {
  EVEN_WITHIN,
  firstPlayerShares,
  fixtures,
  judgeEven,
  judgeSkill,
  leftShare,
  leftShareByPoint,
  type Score,
  type Seat,
  SKILL_TAKES,
  SKILLS,
  type Skill,
  type Verdict,
  whyNot,
  wonBy,
} from './simulate.ts';
import {
  PLAYERS,
  type PlayAll,
  type PlayRoads,
  playHere,
  playRoadsHere,
  ROAD_PLAYER,
} from './simulate-cores.ts';
import {
  attemptsOf,
  crossingShare,
  judgeBetter,
  judgeStill,
  MISSING_BELOW,
  PAUSE,
  type RoadScore,
  roadFixtures,
  whyNotRoad,
} from './simulate-lanes.ts';
import { difference, type Estimate, LEAST_BLOCKS, LEAST_POINTS } from './statistics.ts';

/**
 * Pairs of games between average players. Beginners play twice as many: their points
 * are quick, but come in longer streaks. Measured by resampling 400 pairs of real
 * games of rally served down, made even by swapping the seats of half the pairs at
 * random (2026-12-20): a game that is even is called EVEN 78% of the time at 40
 * pairs of average players (NOT ENOUGH DATA 18%), and 56% at 80 pairs of beginners
 * (NOT ENOUGH DATA 37%). Twice as many pairs gives 99% and 95%. The README has the
 * sizes this can detect.
 */
const PAIRS = 40;
/** Enough for strong against beginner, who are far apart. */
const SKILL_PAIRS = 12;
/** A game of rally has no end, so this is where one is taken to stop. */
const POINTS_A_GAME = 20;
/** NTSC draws 60 frames a second, near enough (SPEC 3). */
const FRAMES_A_SECOND = 60;
const MOST_MINUTES = 10;
const MOST_FRAMES = MOST_MINUTES * 60 * FRAMES_A_SECOND;

/**
 * Games across a road for each player. Chosen before any run on `examples/frog-crossing`,
 * by resampling 400 games of each skill on two roads written for it
 * (`test/support/playtest-road.ts`, 2027-01-01). The rule, set before that: where games scatter
 * most, a true difference of 5 points, half of `MISSING_BELOW`, is shown four times in
 * five, and one skill under two names is called no better nine times in ten. At 400 the
 * size shown is 4.8 points at the most, and the same skill fails 97% of the time; at 300
 * it is 5.6.
 */
const ROAD_GAMES = 400;
/** How long one who never moves is given to score. */
const STILL_SECONDS = 60;

/**
 * `npm run simulate -- [--pairs N] [--skill-pairs N] [--points N] [--seed S] game.p1`, for
 * a game of two players, or `npm run simulate -- [--games N] [--seed S] game.p1` for one
 * of one player and a road.
 *
 * Returns the process's exit code: 0 if every question was answered yes, 1 if any
 * was answered no, 2 if they could not be asked, and 3 if there was not enough data
 * to tell. `playAll` and `playRoads` play the games, here or on several cores.
 */
export async function simulate(
  args: readonly string[],
  print: (line: string) => void,
  playAll: PlayAll = playHere,
  playRoads: PlayRoads = playRoadsHere,
): Promise<number> {
  const options = {
    '--pairs': PAIRS,
    '--skill-pairs': SKILL_PAIRS,
    '--points': POINTS_A_GAME,
    '--seed': 1,
  };
  const files: string[] = [];
  /** The options given, and `--games` as it was: a game of two players has none. */
  const given: string[] = [];
  let games: string | undefined;
  /** The first bad option. After a `--games`, the game says which of the two to name. */
  let wrong: string | undefined;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? '';
    if (Object.hasOwn(options, arg)) {
      i += 1;
      const value = Number(args[i] ?? Number.NaN);
      const least = arg === '--seed' ? 0 : 1;
      if (!Number.isInteger(value) || value < least) {
        wrong ??= `${arg} needs a whole number, ${least} or more`;
      }
      options[arg as keyof typeof options] = value;
      given.push(arg);
    } else if (arg === '--games') {
      i += 1;
      games = args[i] ?? '';
    } else if (arg.startsWith('-')) {
      wrong ??= `unknown option ${arg}`;
    } else {
      files.push(arg);
    }
    if (wrong && games === undefined) {
      print(wrong);
      return 2;
    }
  }
  const [file] = files;
  if (!file || files.length > 1) {
    print('usage: npm run simulate -- [--pairs N] [--points N] [--seed S] game.p1');
    print('       npm run simulate -- [--games N] [--seed S] a-game-with-one-road.p1');
    return 2;
  }

  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    // Node's own message says it all, and then the file again.
    print(`cannot read ${file}: ${(error as Error).message.split(',')[0]}`);
    return 2;
  }
  const { title, game } = compile(text, file);
  const noRoad = whyNotRoad(game);
  if (noRoad === null) {
    if (wrong) {
      print(wrong);
      return 2;
    }
    const other = given.find((option) => option !== '--seed');
    if (other) {
      print(`${other} is for a game of two players, and ${title} has one: it takes --games`);
      return 2;
    }
    const many = games === undefined ? ROAD_GAMES : Number(games || Number.NaN);
    if (!Number.isInteger(many) || many < 1) {
      print('--games needs a whole number, 1 or more');
      return 2;
    }
    const seed = options['--seed'];
    const limits = { games: many, frames: MOST_FRAMES };
    // A seed each, or the players would share their luck.
    const asked = [
      [{ skill: null, seed: 0, frames: STILL_SECONDS * FRAMES_A_SECOND }],
      ...ROAD_SKILLS.map((skill, i) => roadFixtures(skill, 3 * seed + i, limits)),
    ];
    const names = game.scene.lanes?.lanes.map(({ name, index }) => name ?? `lane ${index}`) ?? [];
    print(
      `Playing ${asked.flat().length} games of ${title}. It takes minutes, and prints at the end.`,
    );
    const [still, ...played] = await playRoads({ text, file, players: ROAD_PLAYER }, asked.flat());
    if (!still) throw new Error('no games were played');
    print(
      `${title}: one simulated player, seed ${seed}. A game is from power-on to its game over.`,
    );
    return roadReport(
      still,
      ROAD_SKILLS.map((_, i) => played.slice(i * many, (i + 1) * many)),
      names,
      print,
    );
  }
  const reasons = Object.entries(PLAYERS).map(([name, who]) => [name, whyNot(game, who)] as const);
  const players = reasons.find(([, reason]) => reason === null)?.[0];
  const seats = PLAYERS[players ?? '']?.seats.map(({ name }) => name);
  if (!players || !seats) {
    for (const [name, reason] of reasons) print(`${title}, ${name} players: ${reason}`);
    print(`${title}, road player: ${noRoad}`);
    return 2;
  }
  if (games !== undefined) {
    print('unknown option --games');
    return 2;
  }

  const { '--seed': seed, '--points': points, '--pairs': pairs } = options;
  const limits = { points, frames: MOST_FRAMES };
  const { average, beginner, strong } = SKILLS;
  // A seed each, or the questions would share their luck.
  const questions = [
    { who: [average, average], pairs },
    { who: [beginner, beginner], pairs: 2 * pairs },
    { who: [strong, beginner], pairs: options['--skill-pairs'] },
  ] as const;
  const asked = questions.map(({ who, pairs }, i) =>
    fixtures(who[0], who[1], 3 * seed + i, { pairs, ...limits }),
  );
  print(
    `Playing ${asked.flat().length} games of ${title}. It takes minutes, and prints at the end.`,
  );
  const scores = await playAll({ text, file, players }, asked.flat());
  const answers = asked.map((games, i) => {
    const before = asked.slice(0, i).reduce((sum, { length }) => sum + length, 0);
    return scores.slice(before, before + games.length);
  });

  print(`${title}: simulated players, seed ${seed}. A game is ${points} points from power-on.`);
  print('The skills are GUESSES, not measurements of people:');
  for (const { name, delay, error } of [strong, average, beginner]) {
    print(`  ${name}: sees ${delay} frames late, misjudges by up to ${error} lines`);
  }

  const verdicts: Verdict[] = [];
  for (const [i, { who }] of questions.entries()) {
    const games = answers[i] ?? [];
    const [one, two] = who;
    print('');
    if (one === two) {
      print(`Do equal players get an even game? ${one.name} v ${two.name}`);
      totals(games, limits, print);
      sides(games, seats, print);
      const left = leftShare(games);
      const verdict = judgeEven(left);
      verdicts.push(verdict);
      print(`  the ${seats[0]} took ${shown(left, 'pairs of games')}`);
      if (left) {
        const times = left.streakiness.toFixed(1);
        print(`  (that error is ${times} times what separate points would give)`);
        const size = percent(0.5 + left.detectable);
        print(`  a run this long shows a side that gets ${size} four times in five`);
      }
      const byPoint = leftShareByPoint(games).map((share) => percent(share, 0));
      print(`  the ${seats[0]}'s share of each point in turn: ${byPoint.slice(0, 10).join(' ')}`);
      print(`  ${evenSentence(verdict, left, seats)}`);
    } else {
      print(`Does skill decide the result? ${one.name} v ${two.name}, from each side`);
      totals(games, limits, print);
      const shares = firstPlayerShares(games);
      const verdict = judgeSkill(shares);
      verdicts.push(verdict);
      for (const [seat, share] of shares.entries()) {
        print(`  from the ${seats[seat]}, ${one.name} took ${shown(share, 'games')}`);
      }
      print(`  ${skillSentence(verdict, one)}`);
    }
  }

  print('');
  print('This does not say whether people would play like this, or enjoy it.');
  if (verdicts.includes('fail')) return 1;
  return verdicts.includes('not enough data') ? 3 : 0;
}

/** From the best. The first and the last are judged, and the average only printed. */
const ROAD_SKILLS = [SKILLS.strong, SKILLS.average, SKILLS.beginner];

/** What the one-player games say, in the order of `ROAD_SKILLS`. Returns the exit code. */
function roadReport(
  still: RoadScore,
  played: readonly (readonly RoadScore[])[],
  lanes: readonly string[],
  print: (line: string) => void,
): number {
  print('The skills are GUESSES, not measurements of people:');
  for (const { name, delay, error } of ROAD_SKILLS) {
    print(`  ${name}: hops up to ${delay} frames late, misjudges cars by up to ${error} pixels`);
  }
  print(`  each of them waits ${PAUSE} frames or more from one hop to the next`);

  print('');
  print('Does one who never moves score nothing?');
  const nothing = judgeStill(still);
  print(
    nothing === 'pass'
      ? `  NOTHING: no crossing in ${STILL_SECONDS} seconds.`
      : `  SCORES WITHOUT MOVING: ${still.crossings} crossings in ${STILL_SECONDS} seconds.`,
  );

  print('');
  print('Does the better player get across more often? strong against beginner');
  const shares = played.map(crossingShare);
  for (const [i, { name }] of ROAD_SKILLS.entries()) {
    const scores = played[i] ?? [];
    const tried = sum(scores, (score) => attemptsOf(score).of);
    const crossed = sum(scores, ({ crossings }) => crossings);
    const share = shares[i];
    const sure = share
      ? `95% interval ${percent(share.low)} to ${percent(share.high)}`
      : `too few to say how sure: it takes ${LEAST_BLOCKS} games and ${LEAST_POINTS} attempts spread over them`;
    print(`  ${name}: ${tried ? percent(crossed / tried) : 'none'} of ${tried} attempts (${sure})`);
    const open = scores.filter(({ over }) => !over).length;
    const seconds = sum(scores, ({ frames }) => frames) / FRAMES_A_SECOND;
    const each = tried ? `${(seconds / tried).toFixed(1)} seconds an attempt` : 'no attempts';
    print(
      `    ${scores.length} games, ${(tried / scores.length).toFixed(1)} attempts a game, ` +
        `${open} left open at ${MOST_MINUTES} minutes, ${each}`,
    );
  }
  const apart = difference(shares[0] ?? null, shares[shares.length - 1] ?? null);
  const verdict = judgeBetter(apart);
  if (apart) {
    const points = (share: number) => (100 * share).toFixed(1);
    print(
      `  strong's share less beginner's: ${points(apart.difference)} points ` +
        `(95% interval ${points(apart.low)} to ${points(apart.high)})`,
    );
    print(`  a run like this shows ${points(apart.detectable)} points four times in five`);
  }
  print(`  ${betterSentence(verdict, apart !== null)}`);

  print('');
  print(
    'Times each lane was hopped into from the next, and squashes in it. Nothing is judged by it:',
  );
  const width = Math.max(...lanes.map((name) => name.length), 4);
  const row = (name: string, cells: readonly string[]) =>
    print(`  ${name.padEnd(width)}  ${cells.map((cell) => cell.padStart(14)).join('')}`);
  row(
    'lane',
    ROAD_SKILLS.map(({ name }) => name),
  );
  for (const [lane, name] of lanes.entries()) {
    row(
      name,
      played.map((scores) => {
        const entered = sum(scores, (s) => s.lanes[lane]?.entered ?? 0);
        return `${entered}, ${sum(scores, (s) => s.lanes[lane]?.squashed ?? 0)}`;
      }),
    );
  }

  print('');
  print('This does not say whether people would play like this, or enjoy it.');
  const verdicts = [nothing, verdict];
  if (verdicts.includes('fail')) return 1;
  return verdicts.includes('not enough data') ? 3 : 0;
}

function betterSentence(verdict: Verdict, known: boolean): string {
  if (verdict === 'pass') {
    return 'THE BETTER PLAYER GETS ACROSS MORE OFTEN: the whole interval is above 0. By how much is not judged.';
  }
  const bar = `${100 * MISSING_BELOW} points`;
  if (verdict === 'fail') {
    return `THE BETTER PLAYER DOES NOT GET ACROSS MORE OFTEN: the interval is not above 0, and ends below ${bar}.`;
  }
  const why = known ? `the interval holds 0, and reaches ${bar}` : 'too few games, or attempts';
  return `NOT ENOUGH DATA TO TELL: ${why}.`;
}

function percent(share: number, digits = 1): string {
  return `${(100 * share).toFixed(digits)}%`;
}

function shown(e: Estimate | null, blocks: string): string {
  if (!e)
    return `a share nobody can know from this: it takes ${LEAST_BLOCKS} ${blocks} with a point in them, and ${LEAST_POINTS} points spread over them, not most in a few`;
  const interval = `${percent(e.low)} to ${percent(e.high)}`;
  return `${percent(e.share)} of ${e.points} points (95% interval ${interval}, ${e.blocks} ${blocks} with points)`;
}

const sum = <S>(scores: readonly S[], of: (score: S) => number) =>
  scores.reduce((total, score) => total + of(score), 0);

function totals(
  scores: readonly Score[],
  { points, frames }: { readonly points: number; readonly frames: number },
  print: (line: string) => void,
): void {
  const played = sum(scores, ({ taken }) => taken.length);
  const seconds = sum(scores, (s) => s.frames) / FRAMES_A_SECOND;
  const each = played === 0 ? 'no points' : `${(seconds / played).toFixed(1)} seconds a point`;
  print(`  ${scores.length} games, ${played} points, ${each}`);
  const short = scores.filter(({ taken }) => taken.length < points).length;
  if (short > 0) {
    const minutes = frames / FRAMES_A_SECOND / 60;
    print(`  ${short} of them stopped at ${minutes} minutes, short of ${points} points`);
  }
}

function sides(
  scores: readonly Score[],
  seats: readonly string[],
  print: (line: string) => void,
): void {
  for (const seat of [0, 1] as const satisfies readonly Seat[]) {
    const returned = sum(scores, ({ returns }) => returns[seat]);
    // Every point was a shot that the other side did not return.
    const faced = returned + sum(scores, (s) => wonBy(seat === 0 ? 1 : 0, s).won);
    const rate =
      faced === 0 ? 'faced no shots' : `returned ${percent(returned / faced)} of ${faced}`;
    print(`  ${seats[seat]}: ${sum(scores, (s) => wonBy(seat, s).won)} points, ${rate} shots`);
  }
}

const MARGIN = `${percent(0.5 - EVEN_WITHIN, 0)} to ${percent(0.5 + EVEN_WITHIN, 0)}`;

function evenSentence(verdict: Verdict, left: Estimate | null, seats: readonly string[]): string {
  if (verdict === 'pass') return `EVEN, to within ${MARGIN}: the whole interval is inside that.`;
  if (verdict === 'fail' && left) {
    const ahead = left.share > 0.5 ? seats[0] : seats[1];
    const [least, most] = left.share > 0.5 ? [left.low, left.high] : [1 - left.high, 1 - left.low];
    return `UNEVEN: the ${ahead} gets ${percent(least)} to ${percent(most)} of the points.`;
  }
  const why = left
    ? `the interval holds a half, and reaches outside ${MARGIN}`
    : 'too few games, or points';
  return `NOT ENOUGH DATA TO TELL: ${why}.`;
}

function skillSentence(verdict: Verdict, { name }: Skill): string {
  const bar = percent(SKILL_TAKES, 0);
  if (verdict === 'pass') return `SKILL DECIDES: ${name} takes ${bar} or more from each side.`;
  if (verdict === 'fail') return `SKILL DOES NOT DECIDE: from one side ${name} takes under ${bar}.`;
  return `NOT ENOUGH DATA TO TELL whether ${name} takes ${bar} or more from each side.`;
}
