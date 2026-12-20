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
import { PLAYERS, type PlayAll, playHere } from './simulate-cores.ts';
import { type Estimate, LEAST_BLOCKS, LEAST_POINTS } from './statistics.ts';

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

/**
 * `npm run simulate -- [--pairs N] [--skill-pairs N] [--points N] [--seed S] game.p1`
 *
 * Returns the process's exit code: 0 if every question was answered yes, 1 if any
 * was answered no, 2 if they could not be asked, and 3 if there was not enough data
 * to tell. `playAll` plays the games, here or on several cores.
 */
export async function simulate(
  args: readonly string[],
  print: (line: string) => void,
  playAll: PlayAll = playHere,
): Promise<number> {
  const options = {
    '--pairs': PAIRS,
    '--skill-pairs': SKILL_PAIRS,
    '--points': POINTS_A_GAME,
    '--seed': 1,
  };
  const files: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? '';
    if (Object.hasOwn(options, arg)) {
      i += 1;
      const value = Number(args[i] ?? Number.NaN);
      const least = arg === '--seed' ? 0 : 1;
      if (!Number.isInteger(value) || value < least) {
        print(`${arg} needs a whole number, ${least} or more`);
        return 2;
      }
      options[arg as keyof typeof options] = value;
    } else if (arg.startsWith('-')) {
      print(`unknown option ${arg}`);
      return 2;
    } else {
      files.push(arg);
    }
  }
  const [file] = files;
  if (!file || files.length > 1) {
    print('usage: npm run simulate -- [--pairs N] [--points N] [--seed S] game.p1');
    return 2;
  }

  const text = readFileSync(file, 'utf8');
  const { title, game } = compile(text, file);
  const reasons = Object.entries(PLAYERS).map(([name, who]) => [name, whyNot(game, who)] as const);
  const players = reasons.find(([, reason]) => reason === null)?.[0];
  const seats = PLAYERS[players ?? '']?.seats.map(({ name }) => name);
  if (!players || !seats) {
    for (const [name, reason] of reasons) print(`${title}, ${name} players: ${reason}`);
    return 2;
  }

  const { '--seed': seed, '--points': points, '--pairs': pairs } = options;
  const limits = { points, frames: MOST_MINUTES * 60 * FRAMES_A_SECOND };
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

function percent(share: number, digits = 1): string {
  return `${(100 * share).toFixed(digits)}%`;
}

function shown(e: Estimate | null, blocks: string): string {
  if (!e)
    return `a share nobody can know from this: it takes ${LEAST_BLOCKS} ${blocks} with a point in them, and ${LEAST_POINTS} points spread over them, not most in a few`;
  const interval = `${percent(e.low)} to ${percent(e.high)}`;
  return `${percent(e.share)} of ${e.points} points (95% interval ${interval}, ${e.blocks} ${blocks} with points)`;
}

const sum = (scores: readonly Score[], of: (score: Score) => number) =>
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
