import { Machine } from '@player1dsl/emulator';
import { describe, expect, it } from 'vitest';
import {
  controls,
  formatFailure,
  IDLE,
  Interpreter,
  play,
  Recorder,
  type Run,
  type Sticks,
} from '../src/index.ts';
import { compileFile, edited, LANES, TANK } from './support/playtest-corpus.ts';

/**
 * The fire buttons, from a plan's input to the ROM. SPEC 4.3: "The button" is "the fire
 * button of the joystick the rule names; the other one does nothing", so which of the
 * two is down has to arrive as it was given.
 */

const still: Sticks = { joystick1: IDLE, joystick2: IDLE };
const FIRE = { ...IDLE, fire: true };
const left: Sticks = { ...still, joystick1: FIRE };
const right: Sticks = { ...still, joystick2: FIRE };

describe('the fire buttons', () => {
  it('go to the emulator beside the directions, each its own', () => {
    expect(controls(still)).toEqual({ swcha: 0xff, fire0: false, fire1: false });
    expect(controls(left)).toEqual({ swcha: 0xff, fire0: true, fire1: false });
    expect(controls(right)).toEqual({ swcha: 0xff, fire0: false, fire1: true });
    const up = { ...still, joystick1: { ...FIRE, up: true } };
    expect(controls(up)).toEqual({ swcha: 0xef, fire0: true, fire1: false });
  });

  it('are held by the recorder for one frame, and up when it is not told', () => {
    const machine = new Machine(compileFile(TANK).rom);
    const recorder = new Recorder(machine);
    const held = () => [machine.tia.fire0, machine.tia.fire1];
    recorder.frame(0xff, { fire0: true, fire1: false });
    expect(held()).toEqual([true, false]);
    recorder.frame(0xff, { fire0: false, fire1: true });
    expect(held()).toEqual([false, true]);
    recorder.frame(0xff);
    expect(held()).toEqual([false, false]);
  });

  /*
   * Through `play`, on a ROM that shows them: tank-arena with a score that counts the
   * frames a button is down. INPT4 is $0C and INPT5 $0D, and bit 7 clear is down.
   */
  it.each([
    ['joystick1', '$0C', left, right, '[1:fire 2:-]'],
    ['joystick2', '$0D', right, left, '[1:- 2:fire]'],
  ] as const)('reach the ROM from a run, and the report: %s', (_, port, pressed, other, shown) => {
    const subject = compileFile(TANK, (source) =>
      edited(
        source,
        '\nMainLoop\n',
        `\nMainLoop\n    bit ${port}\n    bmi .fireUp\n    inc p0_score\n.fireUp\n`,
      ),
    );
    const run = (input: Sticks[]): Run => ({ name: 'x', seed: 1, budget: 1, start: null, input });
    expect(play(subject, run([still, other])).failure).toBeNull();
    const { failure } = play(subject, run([still, pressed]));
    expect(failure?.frame).toBe(3);
    expect(failure?.disagreements).toContainEqual({
      kind: 'state',
      what: 'p0_score',
      expected: '3', // what tank-arena declares
      actual: '4',
    });
    expect(failure && formatFailure(failure)).toContain(`input: 1x[1:- 2:-] 1x${shown}`);
    // And on the two frames before any is compared, which `powerOn` holds.
    const early = play(subject, { ...run([still]), powerOn: pressed });
    expect(early.failure?.frame).toBe(2);
  });

  // Design, "What the new forms mean": the stick is released when it is "fully centred".
  // A button is not a direction.
  it('do not count as the stick being pressed', () => {
    const { game, ledger } = compileFile(LANES);
    const state = new Interpreter(game, ledger.rows);
    expect(state.get('frog_held')).toBe(1);
    state.beforePicture(left);
    expect(state.get('frog_held')).toBe(0);
    state.beforePicture({ ...still, joystick1: { ...FIRE, up: true } });
    expect([state.get('frog_lane'), state.get('frog_held')]).toEqual([8, 1]);
  });
});
