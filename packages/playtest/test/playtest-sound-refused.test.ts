import { readFileSync } from 'node:fs';
import { buildLedger, check, type GameIr, layout } from '@player1dsl/compiler';
import { parse } from '@player1dsl/parser';
import { describe, expect, it } from 'vitest';
import { Interpreter } from '../src/index.ts';

/**
 * The interpreter does not play sound yet (docs/superpowers/plans/2027-01-01-sound.md, phase
 * 3), and says so. One that ignored a form of it would agree with a ROM that ignored it too.
 */

function compiled(name: string) {
  const path = `tests/fixtures/p1/${name}.p1`;
  const game = check(parse(readFileSync(path, 'utf8'), path));
  return { game, rows: buildLedger(layout(game.scene, game.sprites)).rows };
}

const lanes = compiled('sounds');
const field = compiled('sounds-field');

/** The game with no sound of any kind, which is the one it can play. */
function silent(game: GameIr): GameIr {
  const quiet = <Rule extends { readonly actions: GameIr['everyFrame']['actions'] }>(r: Rule) => ({
    ...r,
    actions: r.actions.filter((a) => a.kind !== 'play'),
  });
  return {
    ...game,
    sounds: [],
    hops: null,
    everyFrame: quiet(game.everyFrame),
    collisions: game.collisions.map(quiet),
    touches: game.touches.map(quiet),
    reaches: game.reaches.map(quiet),
    runOut: game.runOut && { ...game.runOut, plays: [] },
  };
}

describe('the interpreter, on a game with sound', () => {
  it.each([
    ['sounds', lanes, 'sound "hop"'],
    ['sounds-field', field, 'sound "knock"'],
  ])('refuses %s before it plays a frame, and plays it silent', (_, { game, rows }, what) => {
    expect(() => new Interpreter(game, rows)).toThrow(`${what} is not supported yet`);
    expect(() => new Interpreter(silent(game), rows)).not.toThrow();
  });

  const quiet = silent(lanes.game);
  const [play] = lanes.game.hops?.plays ?? [];
  if (!play) throw new Error('sounds.p1 plays nothing on a hop');

  it.each<[string, { readonly game: GameIr; readonly rows: typeof lanes.rows }, string]>([
    [
      'a sound nothing plays',
      { ...lanes, game: { ...quiet, sounds: lanes.game.sounds } },
      'sound "hop"',
    ],
    ['a hops rule', { ...lanes, game: { ...quiet, hops: lanes.game.hops } }, '"when frog hops"'],
    [
      'a hops rule that plays nothing',
      { ...lanes, game: { ...quiet, hops: lanes.game.hops && { ...lanes.game.hops, plays: [] } } },
      '"when frog hops"',
    ],
    [
      'a play in a run out rule',
      { ...lanes, game: { ...quiet, runOut: lanes.game.runOut } },
      '"play lost"',
    ],
    [
      'a play in a hits rule',
      { ...lanes, game: { ...quiet, collisions: lanes.game.collisions } },
      '"play splat"',
    ],
    [
      'a play in a reaches rule',
      { ...lanes, game: { ...quiet, reaches: lanes.game.reaches } },
      '"play crossed"',
    ],
    [
      'a play in every frame',
      {
        ...lanes,
        game: { ...quiet, everyFrame: { actions: [...quiet.everyFrame.actions, play] } },
      },
      '"play hop"',
    ],
    [
      'a play in a touches rule',
      { ...field, game: { ...silent(field.game), touches: field.game.touches } },
      '"play wall"',
    ],
  ])('refuses %s, with no other form of sound in the game', (_, { game, rows }, what) => {
    expect(() => new Interpreter(game, rows)).toThrow(
      `${what} is not supported yet: the playtester has no meaning for sound`,
    );
  });
});
