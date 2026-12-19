/**
 * Long local runs: `npm run playtest -- [--frames N] [--seed S] [file.p1 ...]`.
 *
 * CI plays about 2,000 frames a game from one seed. This plays as many as asked,
 * 2,000 a seed, counting seeds up from S. With no file it plays the corpus.
 */

import { readFileSync } from 'node:fs';
import { compile, formatFailure, soak } from './play.ts';

const FRAMES_A_SEED = 2000;
const CORPUS = ['examples/tank-arena/tank-arena.p1', 'tests/fixtures/p1/rally-surface.p1'];

const options = { frames: 50_000, seed: 1 };
const files: string[] = [];
const args = process.argv.slice(2);
for (let i = 0; i < args.length; i += 1) {
  const arg = args[i] ?? '';
  if (arg === '--frames' || arg === '--seed') {
    i += 1;
    const value = Number(args[i]);
    if (!Number.isInteger(value) || value < 0) throw new Error(`${arg} needs a whole number`);
    options[arg === '--frames' ? 'frames' : 'seed'] = value;
  } else if (arg.startsWith('-')) {
    throw new Error(`unknown option ${arg}`);
  } else {
    files.push(arg);
  }
}

for (const file of files.length > 0 ? files : CORPUS) {
  const subject = compile(readFileSync(file, 'utf8'), file);
  let played = 0;
  let { seed } = options;
  for (; played < options.frames; seed += 1) {
    const result = soak(subject, seed, Math.min(FRAMES_A_SEED, options.frames - played));
    played += result.frames;
    if (result.failure) {
      console.error(formatFailure(result.failure));
      process.exitCode = 1;
      break;
    }
  }
  if (played >= options.frames) {
    console.log(`${subject.title}: ${played} frames agree, seeds ${options.seed} to ${seed - 1}`);
  }
}
