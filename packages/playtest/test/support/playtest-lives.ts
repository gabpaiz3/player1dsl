import { readFileSync } from 'node:fs';
import { buildLedger, check, type GameIr, layout } from '@player1dsl/compiler';
import { parse } from '@player1dsl/parser';
import { bindingsOf, type Interpreter, type Plannable } from '../../src/index.ts';

/** The three games with lives: icons, a digit, and a game with no lanes block. */
export const FROG_LIVES = 'tests/fixtures/p1/lives/frog-lives.p1';
export const FROG_DIGIT = 'tests/fixtures/p1/lives/frog-lives-digit.p1';
export const RALLY_LIVES = 'tests/fixtures/p1/lives/rally-lives.p1';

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
