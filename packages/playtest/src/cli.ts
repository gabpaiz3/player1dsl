import { readFileSync } from 'node:fs';
import { gamesEnded } from './input.ts';
import { compile, formatFailure, type Subject, soak } from './play.ts';

export const FRAMES_A_SEED = 2000;
/**
 * One fixture a game, the one that is that game's example's ROM: `examples/rally` and
 * `examples/frog-crossing` are held to the same assembly as their surface fixtures.
 */
const CORPUS = [
  'examples/tank-arena/tank-arena.p1',
  'tests/fixtures/p1/rally-surface.p1',
  'tests/fixtures/p1/frog-crossing-surface.p1',
];

/**
 * Long local runs: `npm run playtest -- [--frames N] [--seed S] [file.p1 ...]`.
 *
 * CI plays about 2,000 frames a game from one seed. This plays as many as asked,
 * 2,000 a seed, counting seeds up from S, and never fewer than one seed's staged
 * runs. With no file it plays the corpus. Returns the process's exit code: 0
 * only if every game was played and agreed. `compileGame` is for tests, which
 * hand it a compiler that gets the game wrong.
 */
export function playtest(
  args: readonly string[],
  print: (line: string) => void,
  compileGame: (text: string, file: string) => Subject = compile,
): number {
  const options = { frames: 50_000, seed: 1 };
  const files: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? '';
    if (arg === '--frames' || arg === '--seed') {
      i += 1;
      const value = Number(args[i] ?? Number.NaN);
      // No frames is no comparison, and saying they agreed would be a lie.
      const least = arg === '--frames' ? 1 : 0;
      if (!Number.isInteger(value) || value < least) {
        print(`${arg} needs a whole number, ${least} or more`);
        return 2;
      }
      options[arg === '--frames' ? 'frames' : 'seed'] = value;
    } else if (arg.startsWith('-')) {
      print(`unknown option ${arg}`);
      return 2;
    } else {
      files.push(arg);
    }
  }

  let code = 0;
  for (const file of files.length > 0 ? files : CORPUS) {
    const subject = compileGame(readFileSync(file, 'utf8'), file);
    let played = 0;
    const ended = { over: 0, restarted: 0 };
    let failure = null;
    let { seed } = options;
    for (; failure === null && played < options.frames; seed += 1) {
      const result = soak(subject, seed, Math.min(FRAMES_A_SEED, options.frames - played));
      if (result.frames === 0) throw new Error(`seed ${seed} compared no frames`);
      played += result.frames;
      failure = result.failure;
      const { over, restarted } = gamesEnded(result.events);
      ended.over += over;
      ended.restarted += restarted;
    }
    if (failure) {
      print(formatFailure(failure));
      code = 1;
    } else {
      const games = subject.game.runOut
        ? `, ${ended.over} games over and ${ended.restarted} started again`
        : '';
      const seeds = `seeds ${options.seed} to ${seed - 1}`;
      print(`${subject.title}: ${played} frames agree, ${seeds}${games}`);
    }
  }
  return code;
}
