import { readFileSync } from 'node:fs';
import { expect } from 'vitest';
import { compile, type Subject } from '../../src/index.ts';

/** The games the playtester is proved on. */
export const TANK = 'examples/tank-arena/tank-arena.p1';
export const RALLY = 'tests/fixtures/p1/rally-surface.p1';

export function compileFile(file: string, mutate?: (source: string) => string): Subject {
  return compile(readFileSync(file, 'utf8'), file, mutate);
}

/**
 * Rally scoring three at a time. Every add in the corpus is `+= 1`, and 9 + 1
 * is 0 whether the wrap subtracts ten or stores zero; this is the smallest edit
 * that can tell them apart. Not a corpus game.
 */
export function compileRallyScoringThree(mutate?: (source: string) => string): Subject {
  const text = readFileSync(RALLY, 'utf8');
  expect(text.split('+= 1')).toHaveLength(3);
  return compile(text.replaceAll('+= 1', '+= 3'), RALLY, mutate);
}

/** Frames a game's CI soak plays, at about 5 ms each. */
export const SOAK_FRAMES = 2000;
export const SOAK_SEED = 1;
export const SOAK_TIMEOUT = 120_000;
