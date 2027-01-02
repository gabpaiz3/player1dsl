import type { GameIr } from '@player1dsl/compiler';
import { Present } from '@player1dsl/emulator';
import { describe, expect, it } from 'vitest';
import { readSilent } from '../../compiler/test/support/silent.ts';
import {
  compile,
  IDLE,
  Interpreter,
  meetings,
  plan,
  play,
  Random,
  type Stick,
  swcha,
} from '../src/index.ts';
import {
  compileFile,
  compileTwoBands,
  RALLY,
  SOAK_FRAMES,
  TANK,
} from './support/playtest-corpus.ts';

function planned(file: string, seed: number) {
  const subject = compileFile(file);
  const interpreter = new Interpreter(subject.game, subject.ledger.rows);
  return { subject, interpreter, runs: plan(subject, seed, SOAK_FRAMES) };
}

describe('the joystick port', () => {
  // tank-arena-behaviour.test.ts and rules-behaviour.test.ts pin the same bits.
  it.each([
    ['joystick1', 'up', 0xef],
    ['joystick1', 'down', 0xdf],
    ['joystick1', 'left', 0xbf],
    ['joystick1', 'right', 0x7f],
    ['joystick2', 'up', 0xfe],
    ['joystick2', 'down', 0xfd],
    ['joystick2', 'left', 0xfb],
    ['joystick2', 'right', 0xf7],
  ] as const)('%s %s clears its own bit', (stick, direction, port) => {
    const idle = { joystick1: IDLE, joystick2: IDLE };
    expect(swcha(idle)).toBe(0xff);
    expect(swcha({ ...idle, [stick]: { ...IDLE, [direction]: true } })).toBe(port);
  });
});

describe.each([TANK, RALLY])('the plan for %s', (file) => {
  const { subject, interpreter, runs } = planned(file, 1);
  const inputs = runs.flatMap((run) => run.input);

  it('is the number of frames asked for, and the same for the same seed', () => {
    expect(inputs).toHaveLength(SOAK_FRAMES);
    expect(planned(file, 1).runs).toEqual(runs);
    expect(planned(file, 2).runs).not.toEqual(runs);
  });

  it('depends on the number of frames asked for, which every run carries', () => {
    // A failure report gives both, because the seed alone plans a different last run.
    expect(new Set(runs.map(({ budget }) => budget))).toEqual(new Set([SOAK_FRAMES]));
    const shorter = plan(subject, 1, SOAK_FRAMES - 50);
    expect(shorter.at(-1)?.input).not.toEqual(runs.at(-1)?.input);
  });

  it('holds a direction long enough to cross the field', () => {
    let longest = 0;
    for (const run of runs) {
      let length = 0;
      let held: Stick | null = null;
      for (const { joystick1 } of run.input) {
        length = JSON.stringify(joystick1) === JSON.stringify(held) ? length + 1 : 1;
        held = joystick1;
        if (JSON.stringify(joystick1) !== JSON.stringify(IDLE)) longest = Math.max(longest, length);
      }
    }
    expect(longest).toBeGreaterThan(140);
  });

  it('never holds two opposite directions', () => {
    const sticks = inputs.flatMap(({ joystick1, joystick2 }) => [joystick1, joystick2]);
    expect(sticks.some((s) => s.up && s.left)).toBe(true); // diagonals are there
    expect(sticks.filter((s) => (s.up && s.down) || (s.left && s.right))).toEqual([]);
  });

  it('stages every actor inside its bounds, and on each one it can reach', () => {
    const { actors } = interpreter.game.scene;
    const reached = new Set<string>();
    for (const { start } of runs) {
      for (const { name } of start ? actors : []) {
        const rests = interpreter.restsFor(name);
        const x = start?.get(`${name}_x`);
        const y = start?.get(`${name}_y`);
        if (x !== undefined) {
          expect(x).toBeGreaterThanOrEqual(rests.left);
          expect(x).toBeLessThanOrEqual(rests.right);
          if (x === rests.left) reached.add(`${name} left`);
          if (x === rests.right) reached.add(`${name} right`);
        }
        if (y !== undefined) {
          expect(y).toBeGreaterThanOrEqual(Math.min(rests.top, rests.bottom));
          expect(y).toBeLessThanOrEqual(Math.max(rests.top, rests.bottom));
          if (y === rests.top) reached.add(`${name} top`);
          if (y === rests.bottom) reached.add(`${name} bottom`);
        }
      }
    }
    const wanted = interpreter.game.everyFrame.actions.flatMap((move) =>
      move.kind !== 'move'
        ? []
        : [
            ...(move.axes === 'vertical' ? [] : [`${move.actor} left`, `${move.actor} right`]),
            `${move.actor} top`,
            `${move.actor} bottom`,
          ],
    );
    expect(wanted.length).toBeGreaterThan(0);
    expect([...reached]).toEqual(expect.arrayContaining(wanted));
  });
});

describe('the pairs it brings together', () => {
  const { game, bindings } = compileTwoBands();
  const named = (a: string, b: string) => {
    const [rule] = game.collisions;
    if (!rule) throw new Error('the two-band game has no hits rule');
    return { ...rule, a, b };
  };
  const moving = (...actors: string[]): GameIr['everyFrame'] => {
    const move = game.everyFrame.actions.find((a) => a.kind === 'move');
    if (move?.kind !== 'move') throw new Error('the two-band game has no move');
    return { actions: actors.map((actor) => ({ ...move, actor })) };
  };

  it.each([
    ['a static pair, and the movers of another band', ['b0', 'b1'], ['a0', 'a1'], [['a0', 'a1']]],
    ['two bands', ['a0', 'b1'], ['a0', 'a1'], [['a0', 'a1']]],
    [
      'its own pair first, then the other, whoever moves going first',
      ['a0', 'a1'],
      ['a0', 'b1'],
      [
        ['a0', 'a1'],
        ['b1', 'b0'],
      ],
    ],
    ['nobody who can move', ['b0', 'b1'], [], []],
  ] as const)('%s', (_, [a, b], movers, pairs) => {
    const asked = { ...game, collisions: [named(a, b)], everyFrame: moving(...movers) };
    expect(meetings(asked, bindings)).toEqual(pairs);
  });

  it('leaves out a pair that the latch does not join', () => {
    // a1 drawn by the ball: a0 and a1 now set another latch than b0 and b1.
    const elsewhere = new Map(bindings).set('a1', Present.BL);
    expect(meetings({ ...game, collisions: [named('b0', 'b1')] }, elsewhere)).toEqual([]);
  });
});

describe('a hit on the frame of an edge contact', () => {
  // Silent, so the events are the two rules and nothing they play.
  const subject = compile(readSilent(RALLY), RALLY);
  const runs = plan(subject, 1, SOAK_FRAMES);
  const staged = runs.filter(({ name }) => name.endsWith(' edge'));

  it('is staged for each paddle, at each edge, from each side', () => {
    expect(staged.map(({ name }) => name).sort()).toEqual(
      [0, 1]
        .flatMap((paddle) =>
          ['bottom', 'top'].flatMap((edge) =>
            ['left', 'right'].map(
              (way) => `puck going ${way} into paddle${paddle} at the ${edge} edge`,
            ),
          ),
        )
        .sort(),
    );
  });

  it.each(staged.map((run) => [run.name, run] as const))(
    '%s: both on its first frame',
    (_, run) => {
      // One frame of it, on the ROM: the overlap is the emulator's, not the planner's guess.
      const { failure, events } = play(subject, { ...run, input: run.input.slice(0, 1) });
      expect(failure).toBeNull();
      const paddle = /paddle\d/.exec(run.name)?.[0];
      expect([...events.keys()].sort()).toEqual([
        `fired: puck hits ${paddle}`,
        'fired: puck touches top or bottom',
      ]);
    },
  );
});

it('draws the same numbers from a seed on every machine', () => {
  const random = new Random(1);
  expect(Array.from({ length: 6 }, () => random.between(0, 999))).toEqual([
    67, 833, 787, 821, 403, 352,
  ]);
});
