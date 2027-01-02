import { describe, expect, it } from 'vitest';
import { IDLE, Interpreter, ownOverlap, plan, type Run, type Sticks } from '../src/index.ts';
import { readFixture } from './support/playtest-lives.ts';
import { channel, SOUNDS, SOUNDS_FIELD, WORKED } from './support/playtest-sound.ts';

/**
 * The plan for a game with sound, stepped by the interpreter alone. The staged runs are short,
 * and most sounds are longer: without runs of their own, the last eight frames of `crossed`
 * were in no plan from seed 1, of 3,000 frames or fewer (2027-01-01).
 */

const still: Sticks = { joystick1: IDLE, joystick2: IDLE };

/** What both channels hold on each compared frame of a run, as `play` steps it. */
function listen({ game, ledger }: ReturnType<typeof readFixture>, run: Run): string[][] {
  const state = new Interpreter(game, ledger.rows);
  const step = (sticks: Sticks) => {
    state.beforePicture(sticks);
    state.afterPicture(ownOverlap(state));
    return [channel(state, 0), channel(state, 1)];
  };
  step(run.powerOn ?? still);
  for (const [name, value] of run.start ?? []) state.set(name, value);
  return run.input.map(step);
}

describe.each([
  [SOUNDS, ['hop', 'splat', 'crossed', 'lost', 'thud']],
  [SOUNDS_FIELD, ['knock', 'wall', 'miss']],
] as const)('the plan for %s', (file, names) => {
  const subject = readFixture(file);

  it.each([1, 2, 3])('hears every sound to its end, and the silence after: seed %i', (seed) => {
    expect(subject.game.sounds.map(({ name }) => name)).toEqual(names);
    const runs = plan(subject, seed, 0);
    for (const { name, channel: number } of subject.game.sounds) {
      const run = runs.find((r) => r.name === `"${name}" to its end`);
      if (!run) throw new Error(`no run hears "${name}" to its end`);
      const length = WORKED[name as keyof typeof WORKED].length;
      const heard = listen(subject, run).map((both) => both[number]);
      expect(heard.slice(-length - 1)).toEqual([...WORKED[name as keyof typeof WORKED], '-']);
    }
  });
});

describe('a sound no run hears to its end', () => {
  // One that is always cut off, here because nothing leaves it its sixty frames.
  it('has no run, and the others have theirs', () => {
    const subject = readFixture(SOUNDS_FIELD);
    const sounds = subject.game.sounds.map((sound) =>
      sound.name === 'wall'
        ? { ...sound, lines: Array(4).fill({ ...sound.lines[0], toPitch: null, frames: 60 }) }
        : sound,
    );
    const names = plan({ ...subject, game: { ...subject.game, sounds } }, 1, 0)
      .map(({ name }) => name)
      .filter((name) => name.endsWith('to its end'));
    expect(names).toEqual(['"knock" to its end', '"miss" to its end']);
  });
});
