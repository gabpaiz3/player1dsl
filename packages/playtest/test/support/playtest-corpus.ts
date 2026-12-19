import { readFileSync } from 'node:fs';
import { expect } from 'vitest';
import { compile, type Subject } from '../../src/index.ts';

/**
 * The games the playtester is proved on. Not `examples/rally/rally.p1`:
 * `rally-behaviour.test.ts` holds it to the same assembly as this fixture, so
 * playing it would compare the same ROM twice.
 */
export const TANK = 'examples/tank-arena/tank-arena.p1';
export const RALLY = 'tests/fixtures/p1/rally-surface.p1';

type Mutate = (source: string) => string;

export function compileFile(file: string, mutate?: Mutate): Subject {
  return compile(readFileSync(file, 'utf8'), file, mutate);
}

/** `text` with `from`, which must be there exactly `count` times, replaced. */
export function edited(text: string, from: string, to: string, count = 1): string {
  expect(text.split(from), `"${from}" in the text`).toHaveLength(count + 1);
  return text.replaceAll(from, to);
}

/*
 * Three games a small edit away from the corpus, each able to show a bug that
 * the corpus cannot. Not corpus games: one or two planned runs each.
 */

/**
 * Rally scoring three at a time. Every add in the corpus is `+= 1`, and 9 + 1
 * is 0 whether the wrap subtracts ten or stores zero.
 */
export function compileRallyScoringThree(mutate?: Mutate): Subject {
  const text = edited(readFileSync(RALLY, 'utf8'), '+= 1', '+= 3', 2);
  return compile(text, RALLY, mutate);
}

/**
 * Rally whose puck stays on the left edge it scored at. Every edge rule in the
 * corpus sends the puck away, so no contact lasts a second frame and nothing
 * asks whether the rule already fired.
 */
export function compileRallyHeldLeft(mutate?: Mutate): Subject {
  const point = /(field left:\n {2}score p1 \+= 1\n) {2}puck\.x = \d+\n/;
  const text = readFileSync(RALLY, 'utf8');
  expect(text).toMatch(point);
  return compile(text.replace(point, '$1'), RALLY, mutate);
}

/** Tank-arena with one tread missing. All of the corpus's art is its own mirror image. */
export function compileTankOneTread(mutate?: Mutate): Subject {
  const text = edited(readFileSync(TANK, 'utf8'), '  XX....XX\n', '  XX......\n');
  return compile(text, TANK, mutate);
}

/** Frames a game's CI soak plays, at about 5 ms each. */
export const SOAK_FRAMES = 2000;
export const SOAK_SEED = 1;
export const SOAK_TIMEOUT = 120_000;
