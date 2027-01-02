import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { silent } from '../../compiler/test/support/silent.ts';
import {
  compile,
  edit,
  formatFailure,
  gamesEnded,
  IDLE,
  Interpreter,
  LIVES_VARIANTS,
  type PlayOptions,
  play,
  type Run,
  type Sticks,
} from '../src/index.ts';
import { edited } from './support/playtest-corpus.ts';
import {
  FROG_DIGIT,
  FROG_LIVES,
  playEnds,
  RALLY_LIVES,
  rallyTouchingAtStart,
} from './support/playtest-lives.ts';

/**
 * Games with lives beside their ROMs, over the runs in which they end: what the long soaks
 * of `frog-lives` and `rally-lives` do not show. Every run ends a game, and all but one
 * start another.
 */

const FROG = readFileSync(FROG_LIVES, 'utf8');
const RALLY = readFileSync(RALLY_LIVES, 'utf8');

/**
 * Plays the ends and wants agreement: nine, of which eight start another game, and with
 * `whole` two more, in one run of two whole games.
 */
function agrees(
  text: string,
  name: string,
  whole = false,
  options: PlayOptions = {},
): ReadonlyMap<string, number> {
  const { runs, verdict, events } = playEnds(compile(text, name), whole, options);
  expect(verdict).toBe('agreed');
  expect(runs).toBe(whole ? 10 : 9);
  const { over, restarted } = gamesEnded(events);
  expect(over).toBeGreaterThanOrEqual(whole ? 11 : 9);
  expect(restarted).toBe(whole ? 10 : 8);
  return events;
}

/** Counts the frames of one kind in whose picture, the ROM's, the two actors overlap. */
function watching(kind: Interpreter['kind'], a: string, b: string) {
  const touching = { frames: 0 };
  class Watching extends Interpreter {
    override afterPicture(overlap: (a: string, b: string) => boolean): void {
      if (this.kind === kind && overlap(a, b)) touching.frames += 1;
      super.afterPicture(overlap);
    }
  }
  const options: PlayOptions = { interpreter: (...args) => new Watching(...args) };
  return { touching, options };
}

describe('every variant of the lives, on its ROM', () => {
  it('agrees: lives as a digit from 5, over two whole games as well', () => {
    agrees(readFileSync(FROG_DIGIT, 'utf8'), FROG_DIGIT, true);
  });

  it.each(LIVES_VARIANTS.map((v) => [v.name, v] as const))('agrees: %s', (name, { make }) => {
    agrees(make(FROG), name);
  });

  it.each([
    ['start 1', (t: string) => edit.livesStart(t, 1)],
    ['start 3, blue, joystick1', (t: string) => edit.livesStart(blueOne(t), 3)],
    ['from x 60, the score`s place taken by x 92', swapped],
  ])('agrees: rally, %s', (name, make) => {
    agrees(make(RALLY), name);
  });
});

const blueOne = (text: string) => edit.overButton(edit.overColour(text, 'blue'), 'joystick1');
const swapped = (text: string) =>
  edited(edit.livesX(text, 60), 'score p0 at (60, 2)', 'score p0 at (92, 2)');

describe('the rules no fixture shows', () => {
  // SPEC 4.3, item 3: "Contacts in these pictures are forgotten: none of them can fire a
  // `hits` rule later." The frog stays on the car that took its last life.
  it('agrees: a contact that lasts while the game is over', () => {
    const { touching, options } = watching('over', 'frog', 'traffic');
    agrees(edit.hitsNoReturn(FROG), 'hits-no-return', false, options);
    expect(touching.frames).toBeGreaterThan(0);
  });

  // Item 6: "Two things that touch in the restart frame's picture are a new contact, and
  // its `hits` rule fires in that frame."
  it('agrees: a puck declared on a paddle', () => {
    const { touching, options } = watching('restart', 'puck', 'paddle0');
    agrees(rallyTouchingAtStart(), 'touching', false, options);
    expect(touching.frames).toBe(8);
  });

  // Item 6: "If that takes the only life, the new game ends there too, and its game over
  // waits for a release like any other." Its first frame ends it, so no run can be staged:
  // this one is written by hand.
  it('agrees: a restart frame that ends the new game', () => {
    const hit = 'when puck hits paddle0:\n';
    const text = edited(rallyTouchingAtStart(), hit, `${hit}  lives tries -= 1\n`);
    const subject = compile(edit.livesStart(text, 1), 'ends-at-once');
    // U up, D down: the restarts are the third frame, the eighth, and the tenth.
    const buttons = 'DUDDDDUDUDDD';
    const input = [...buttons].map(
      (b): Sticks => ({ joystick1: IDLE, joystick2: { ...IDLE, fire: b === 'D' } }),
    );
    const must = { over: 4, restarted: 3 };
    const run: Run = { name: 'by hand', seed: 0, budget: 0, start: null, input, must };
    const { failure, events } = play(subject, run);
    expect(failure && formatFailure(failure)).toBeNull();
    expect(gamesEnded(events)).toEqual(must);
  });

  // Item 1: "One taken by a `touches` or `reaches` rule shows in the picture of the same
  // frame." The icons, then; rally's digit does it in every run. By hand: the planner does
  // not find its way up to the goal, and throws.
  it('agrees: the last life taken by reaching the goal', () => {
    const goal = 'when frog reaches goal:\n  score p0 += 1\n';
    const text = edited(silent(FROG), goal, `${goal}  lives frogs -= 1\n`);
    const subject = compile(text, 'reaches');
    const start = new Map(subject.game.variables.map(({ name, initial }) => [name, initial]));
    for (const [name, value] of [
      ['frog_lane', 1],
      ['frog_held', 0],
      ['frogs_lives', 1],
    ] as const) {
      expect(start.has(name)).toBe(true);
      start.set(name, value);
    }
    // Up to the goal, the button up, then down: the third frame restarts.
    const input = [{ up: true }, {}, { fire: true }, {}].map(
      (stick): Sticks => ({ joystick1: { ...IDLE, ...stick }, joystick2: IDLE }),
    );
    const must = { over: 1, restarted: 1 };
    const { failure, events } = play(subject, {
      name: 'by hand',
      seed: 0,
      budget: 0,
      start,
      input,
      must,
    });
    expect(failure && formatFailure(failure)).toBeNull();
    expect(events.get('fired: frog reaches goal')).toBe(1);
    expect(events.get('life taken: frogs')).toBe(1);
    expect(gamesEnded(events)).toEqual(must);
  });

  // Item 1: "two in one frame take two. At 0 it does nothing".
  it('agrees: two lives taken by one rule, from one left', () => {
    const events = agrees(twoAtOnce(FROG), 'two at once');
    expect(events.get('no life left to take: frogs')).toBeGreaterThan(0);
  });
});

/** Every hit takes two lives, or the one there is. */
const twoAtOnce = (text: string) =>
  edited(text, '  lives frogs -= 1\n', '  lives frogs -= 1\n  lives frogs -= 1\n');
