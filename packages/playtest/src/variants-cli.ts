import { readFileSync } from 'node:fs';
import { judgeVariant, lanesVariants, type Variant, type VariantVerdict } from './variants.ts';

/** The lanes game a variant is made from when none is named: the design's example. */
const SURFACE = 'tests/fixtures/p1/frog-crossing-surface.p1';
/** Agreements with a rule fired, below which a run says too little to pass. */
const LEAST_PLAYED = 3;

/**
 * `npm run variants -- [file.p1] [--count N] [--seed S] [--frames F]`.
 *
 * Plays the named variants of a lanes game, then `count` seeded pairs of edits, each
 * over its seed's staged runs and `frames` frames in all (0, the default: the staged
 * runs only, as CI does). Exits 0 only if none failed and at least three agreed with
 * a rule that scores, hits or reaches firing; 1 otherwise; 2 for a flag it cannot
 * read. A game with lives is played with the lives variants too. `judge` is for tests, which hand it a stand-in.
 */
export function variants(
  args: readonly string[],
  print: (line: string) => void,
  judge: (variant: Variant, seed: number, frames: number) => VariantVerdict = judgeVariant,
): number {
  const options = { count: 10, seed: 1, frames: 0 };
  const files: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? '';
    const flag = arg.replace(/^--/, '');
    if (arg === '--count' || arg === '--seed' || arg === '--frames') {
      i += 1;
      const value = Number(args[i] ?? Number.NaN);
      if (!Number.isInteger(value) || value < 0) {
        print(`${arg} needs a whole number, 0 or more`);
        return 2;
      }
      options[flag as keyof typeof options] = value;
    } else if (arg.startsWith('-')) {
      print(`unknown option ${arg}`);
      return 2;
    } else {
      files.push(arg);
    }
  }
  if (files.length > 1) {
    print('one lanes game at a time');
    return 2;
  }
  const file = files[0] ?? SURFACE;
  const all = lanesVariants(readFileSync(file, 'utf8'), options.seed, options.count, (name, why) =>
    print(`${name}: left out, ${why}`),
  );
  const counts = { agrees: 0, played: 0, refused: 0, failed: 0 };
  for (const variant of all) {
    const verdict = judge(variant, options.seed, options.frames);
    counts[verdict.kind] += 1;
    if (verdict.kind === 'agrees') {
      if (verdict.played) counts.played += 1;
      const fired = verdict.played ? 'a rule fired' : 'no rule fired';
      const unheard = verdict.unheard ? `; ${verdict.unheard}` : '';
      print(`${variant.name}: agrees, ${verdict.frames} frames, ${fired}${unheard}`);
    } else if (verdict.kind === 'refused') {
      print(`${variant.name}: refused, ${verdict.code}`);
    } else {
      print(`${variant.name}: FAILED\n${verdict.reason}`);
    }
  }
  print(
    `${file}, seed ${options.seed}: ${all.length} variants, ${counts.agrees} agree ` +
      `(${counts.played} with a rule fired), ${counts.refused} refused, ${counts.failed} failed`,
  );
  return counts.failed === 0 && counts.played >= LEAST_PLAYED ? 0 : 1;
}
