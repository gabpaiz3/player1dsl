import type { GameIr, PlayRule, SoundIr } from '@player1dsl/compiler';
import { describe, expect, it } from 'vitest';
import { Interpreter } from '../src/index.ts';
import { readFixture } from './support/playtest-lives.ts';
import { SOUNDS, SOUNDS_FIELD } from './support/playtest-sound.ts';

/**
 * The forms of sound the checker refuses, and SPEC 4.3 and 4.5 give no meaning. An IR made by
 * hand can still hold one, and an interpreter that ignored it, or guessed, would agree with a
 * ROM that did the same. Until phase 3 of sound the interpreter refused every form of it.
 */

const lanes = readFixture(SOUNDS);
const field = readFixture(SOUNDS_FIELD);
const { game } = lanes;
const { hops, runOut } = game;
const [hit] = game.collisions;
if (!hops || !runOut || !hit) throw new Error('sounds.p1 has no hops, run out or hits rule');

const play = (sound: string): PlayRule => ({ kind: 'play', sound, span: hops.span });

/** The lanes game with the one line of its `hop` changed. */
function hopLine(change: Partial<SoundIr['lines'][number]>): GameIr {
  const sounds = game.sounds.map((sound) =>
    sound.name === 'hop'
      ? { ...sound, lines: sound.lines.map((line) => ({ ...line, ...change })) }
      : sound,
  );
  return { ...game, sounds };
}

const refusal = (ir: GameIr, { rows } = lanes.ledger) => {
  try {
    new Interpreter(ir, rows);
  } catch (error) {
    return (error as Error).message;
  }
  return null;
};

describe('the interpreter, on a game with sound', () => {
  it.each([
    ['sounds', lanes],
    ['sounds-field', field],
  ])('plays %s', (_, { game, ledger }) => {
    expect(refusal(game, ledger)).toBeNull();
  });

  it.each<[string, GameIr, string]>([
    [
      'a play in every frame',
      { ...game, everyFrame: { actions: [...game.everyFrame.actions, play('hop')] } },
      '"play hop" in "every frame" is not supported: SPEC 4.3: "In `every frame` it is `E261`"',
    ],
    ...(
      [
        ['a hops rule', { ...game, hops: { ...hops, plays: [play('honk')] } }],
        ['a run out rule', { ...game, runOut: { ...runOut, plays: [play('honk')] } }],
        ['a hits rule', { ...game, collisions: [{ ...hit, actions: [play('honk')] }] }],
        [
          'a reaches rule',
          { ...game, reaches: game.reaches.map((r) => ({ ...r, actions: [play('honk')] })) },
        ],
      ] as const
    ).map(([where, ir]): [string, GameIr, string] => [
      `a play of no sound in ${where}`,
      ir,
      '"play honk" is not supported: SPEC 4.3: "with a name that is no sound `E258`"',
    ]),
    [
      'two plays on one channel in one rule',
      { ...game, runOut: { ...runOut, plays: [play('thud'), play('lost'), play('hop')] } },
      '"play hop" after another on channel 0 in one rule is not supported: ' +
        'SPEC 4.3: "A rule plays at most one sound on each channel (`E256`)"',
    ],
    [
      'two sounds with one name',
      { ...game, sounds: [...game.sounds, ...game.sounds.slice(0, 1)] },
      'a second sound "hop" is not supported: ' +
        'SPEC 4.5: "Each sound has a name of its own (`E260`)"',
    ],
    [
      'a sound with no lines',
      { ...game, sounds: game.sounds.map((s) => ({ ...s, lines: [] })) },
      'sound "hop" with no lines is not supported: SPEC 4.5: a sound "holds one or more lines"',
    ],
    [
      'a slide of one frame',
      hopLine({ toPitch: 9, frames: 1 }),
      'a slide of one frame in sound "hop" is not supported: ' +
        'SPEC 4.5: "A `to`...that can do nothing is `E255`: on a line of one frame"',
    ],
    ...(
      [
        [
          'a hops rule about something else',
          { ...game, hops: { ...hops, actor: 'car' } },
          '"when car hops"',
        ],
        [
          'a hops rule where nothing hops',
          {
            ...game,
            everyFrame: { actions: game.everyFrame.actions.filter((a) => a.kind !== 'hop') },
          },
          '"when frog hops"',
        ],
      ] as const
    ).map(([what, ir, form]): [string, GameIr, string] => [
      what,
      ir,
      `${form} is not supported: ` +
        'SPEC 4.3: "something in `every frame` must make the crosser hop (`E262`)"',
    ]),
  ])('refuses %s', (_, ir, message) => {
    expect(refusal(ir)).toBe(message);
  });

  it('refuses a hops rule in a game with no lanes', () => {
    const sounds = [...field.game.sounds, ...game.sounds.filter((s) => s.name === 'hop')];
    expect(refusal({ ...field.game, sounds, hops }, field.ledger)).toContain(
      '"when frog hops" is not supported: ',
    );
  });

  it('refuses a play of no sound in a touches rule', () => {
    const touches = field.game.touches.map((rule) => ({ ...rule, actions: [play('honk')] }));
    expect(refusal({ ...field.game, touches }, field.ledger)).toContain(
      '"play honk" is not supported: ',
    );
  });

  // SPEC 4.5: P and Q are 0 to 31, V is 1 to 15 and N is 1 to 60.
  it.each([
    ['pitch', [-1, 32, 1.5], [0, 31]],
    ['toPitch', [-1, 32], [0, 31]],
    ['volume', [0, 16], [1, 15]],
    ['frames', [0, 61], [1, 60]],
  ] as const)('refuses a %s outside its range', (name, outside, inside) => {
    for (const value of outside) {
      expect(refusal(hopLine({ [name]: value })), `${value}`).toBe(
        'a number in sound "hop" is not supported: ' +
          'SPEC 4.5: "A number outside its range is `E254`"',
      );
    }
    for (const value of inside) {
      expect(refusal(hopLine({ [name]: value })), `${value}`).toBeNull();
    }
  });
});
