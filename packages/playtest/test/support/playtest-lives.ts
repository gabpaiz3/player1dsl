import { readFileSync } from 'node:fs';
import { buildLedger, check, type GameIr, layout } from '@player1dsl/compiler';
import { parse } from '@player1dsl/parser';
import {
  bindingsOf,
  formatFailure,
  type Interpreter,
  type Plannable,
  type PlayOptions,
  plan,
  play,
  type Subject,
} from '../../src/index.ts';
import { edited, SOAK_SEED } from './playtest-corpus.ts';

/** The three games with lives: icons, a digit, and a game with no lanes block. */
export const FROG_LIVES = 'tests/fixtures/p1/lives/frog-lives.p1';
export const FROG_DIGIT = 'tests/fixtures/p1/lives/frog-lives-digit.p1';
export const RALLY_LIVES = 'tests/fixtures/p1/lives/rally-lives.p1';

/**
 * Rally-lives with its puck declared on the left paddle, so that the two touch in the
 * restart frame's picture. No lanes game can: its crosser starts in a lane with no cars.
 */
export function rallyTouchingAtStart(): string {
  return edited(
    readFileSync(RALLY_LIVES, 'utf8'),
    'block 2x4 at (14, 45)',
    'block 2x4 at (12, 85)',
  );
}

/** What the playtester needs of a game before there is a ROM: everything but the ROM. */
export function readGame(text: string, file: string): Plannable {
  const game = check(parse(text, file));
  const { rows } = buildLedger(layout(game.scene, game.sprites));
  return { game, ledger: { rows }, bindings: bindingsOf(game) };
}

export const readFixture = (file: string): Plannable => readGame(readFileSync(file, 'utf8'), file);

/** Every variable's value, by name. */
export function stateOf(state: Interpreter, game: GameIr): Record<string, number> {
  return Object.fromEntries(game.variables.map(({ name }) => [name, state.get(name)]));
}

/** The run that plays two whole games. It is most of the frames of the nine. */
export const WHOLE = 'two whole games from reset';

/**
 * Plays only the runs in which a game ends, on the ROM: the eight ends, and the two whole
 * games if asked. `play` throws if one agreed and the games did not end and restart as staged.
 */
export function playEnds(subject: Subject, whole: boolean, options: PlayOptions = {}) {
  const events = new Map<string, number>();
  const ends = plan(subject, SOAK_SEED, 0).filter(
    ({ must, name }) => must && (whole || name !== WHOLE),
  );
  for (const run of ends) {
    const result = play(subject, run, options);
    if (result.failure)
      return { runs: ends.length, verdict: formatFailure(result.failure), events };
    for (const [name, count] of result.events) events.set(name, (events.get(name) ?? 0) + count);
  }
  return { runs: ends.length, verdict: 'agreed', events };
}
