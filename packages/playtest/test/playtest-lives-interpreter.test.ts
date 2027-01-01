import { readFileSync } from 'node:fs';
import { buildLedger, check, layout } from '@player1dsl/compiler';
import { parse } from '@player1dsl/parser';
import { describe, expect, it } from 'vitest';
import { IDLE, Interpreter } from '../src/index.ts';

/**
 * The interpreter does not play lives yet (lives and game over, phase 4), and says so.
 * One that ignored a life taken would agree with a ROM that ignored it too.
 */

function compiled(path: string) {
  const game = check(parse(readFileSync(path, 'utf8'), path));
  return { game, rows: buildLedger(layout(game.scene, game.sprites)).rows };
}

const sticks = { joystick1: IDLE, joystick2: IDLE };
const LIFE = { kind: 'loseLife', variable: 'p1_score' } as const;

describe('the interpreter, on a game with lives', () => {
  it.each(['frog-lives', 'frog-lives-digit', 'rally-lives'])(
    'refuses %s before it plays a frame',
    (name) => {
      const { game, rows } = compiled(`tests/fixtures/p1/lives/${name}.p1`);
      expect(() => new Interpreter(game, rows)).toThrow(/lives are not played yet/);
    },
  );

  it('refuses a life taken in a game whose IR has no lives, where the rule runs', () => {
    const { game, rows } = compiled('examples/rally/rally.p1');
    expect(() => new Interpreter(game, rows).beforePicture(sticks)).not.toThrow();
    const every = { actions: [...game.everyFrame.actions, LIFE] };
    const moved = new Interpreter({ ...game, everyFrame: every }, rows);
    expect(() => moved.beforePicture(sticks)).toThrow(/a life taken is not played yet/);
    const collisions = game.collisions.map((rule) => ({ ...rule, actions: [LIFE] }));
    const hit = new Interpreter({ ...game, collisions }, rows);
    expect(() => hit.afterPicture(() => true)).toThrow(/a life taken is not played yet/);
  });
});
