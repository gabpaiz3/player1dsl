import type { GameIr, RuleAction } from '@player1dsl/compiler';
import { describe, expect, it } from 'vitest';
import { type Direction, IDLE, Interpreter, type Stick, type Sticks } from '../src/index.ts';
import {
  FROG_DIGIT,
  FROG_LIVES,
  RALLY_LIVES,
  readFixture,
  stateOf,
} from './support/playtest-lives.ts';

/**
 * Lives, the end of a game and the restart, against SPEC 4.3, "What happens on which
 * frame, exactly", with no ROM. Each test quotes the sentence it rests on, by the number
 * of its item there, and every expected value is a literal from that sentence or from the
 * fixture: frog-lives has 3 lives, its frog at x 76 in lane 9, and its button is
 * joystick1's; rally-lives has 2, its puck at (14, 45) going (1, -1), and joystick2's.
 */

const frog = readFixture(FROG_LIVES);
const rally = readFixture(RALLY_LIVES);

const still: Sticks = { joystick1: IDLE, joystick2: IDLE };
const FIRE: Stick = { ...IDLE, fire: true };
const held = (...directions: Direction[]): Stick => ({
  ...IDLE,
  ...Object.fromEntries(directions.map((d) => [d, true])),
});
const one = (joystick1: Stick): Sticks => ({ ...still, joystick1 });
const two = (joystick2: Stick): Sticks => ({ ...still, joystick2 });

type State = Readonly<Record<string, number>>;

function start({ game, ledger }: typeof frog, state: State = {}, ir: GameIr = game): Interpreter {
  const interpreter = new Interpreter(ir, ledger.rows);
  for (const [name, value] of Object.entries(state)) interpreter.set(name, value);
  return interpreter;
}

/** One whole frame; `hit` is whether every pair a `hits` rule names overlaps in it. */
function frame(state: Interpreter, sticks: Sticks = still, hit = false): void {
  state.beforePicture(sticks);
  state.afterPicture(() => hit);
}

const LIVES = 'frogs_lives';
const TRIES = 'tries_lives';
const [HIT] = frog.game.collisions;
const [GOAL] = frog.game.reaches;
if (!HIT || !GOAL) throw new Error('frog-lives has no hits rule or no reaches rule');
const LIFE: RuleAction = { kind: 'loseLife', variable: LIVES };
const TRY: RuleAction = { kind: 'loseLife', variable: TRIES };
const POINT: RuleAction = { kind: 'add', variable: 'p0_score', amount: 1 };
const NOT_A_LIFE: RuleAction = { kind: 'loseLife', variable: 'p0_score' };

/** A frog game whose last life has just gone: the next frame begins with the game over. */
function overFrog(state: State = {}, last: Sticks = still): Interpreter {
  const game = start(frog, { [LIVES]: 1, ...state });
  frame(game, last, true);
  expect(game.get(LIVES)).toBe(0);
  return game;
}

/** The same for rally: the puck one step from the left edge, going there. */
function overRally(state: State = {}): Interpreter {
  const game = start(rally, { [TRIES]: 1, puck_x: 1, puck_vx: -1, ...state });
  frame(game);
  expect(game.get(TRIES)).toBe(0);
  return game;
}

describe('taking a life', () => {
  // 1: "A life taken by a `hits` rule shows from the next frame's picture, because `hits`
  // runs after the picture."
  it('by a hits rule is after the picture', () => {
    const state = start(frog);
    state.beforePicture(still);
    expect(state.get(LIVES)).toBe(3);
    state.afterPicture(() => true);
    expect(state.get(LIVES)).toBe(2);
    state.beforePicture(still);
    expect(state.get(LIVES)).toBe(2);
  });

  // 1: "One taken by a `touches` or `reaches` rule shows in the picture of the same frame."
  it('by a touches rule is before the picture', () => {
    const state = start(rally, { puck_x: 1, puck_vx: -1 });
    state.beforePicture(still);
    expect(state.get(TRIES)).toBe(1);
    state.afterPicture(() => false);
    expect(state.get(TRIES)).toBe(1);
  });

  it('by a reaches rule is before the picture', () => {
    const ir = { ...frog.game, reaches: [{ ...GOAL, actions: [LIFE] }] };
    const state = start(frog, { frog_lane: 1, frog_held: 0 }, ir);
    state.beforePicture(one(held('up')));
    expect(state.get(LIVES)).toBe(2);
  });

  // 1: "Each `lives NAME -= 1` takes one where it stands in the order of rules, so two in
  // one frame take two."
  it('twice in one frame takes two', () => {
    const twice = { ...frog.game, collisions: [{ ...HIT, actions: [LIFE, LIFE] }] };
    const state = start(frog, {}, twice);
    frame(state, still, true);
    expect(state.get(LIVES)).toBe(1);
  });

  // 1: "At 0 it does nothing: lives never wrap and never go below 0."
  it('at 0 does nothing', () => {
    const twice = { ...frog.game, collisions: [{ ...HIT, actions: [LIFE, LIFE] }] };
    const state = start(frog, { [LIVES]: 1 }, twice);
    frame(state, still, true);
    expect(state.get(LIVES)).toBe(0);
    expect(state.events.get('no life left to take: frogs')).toBe(1);
  });
});

describe('the end', () => {
  // 2: "the `run out` rule looks at the lives. At 0, the game is over from that moment."
  it('is when the lives are 0, and not before', () => {
    const state = start(frog, { [LIVES]: 2 });
    frame(state, still, true);
    expect(state.events.get('game over: frogs')).toBeUndefined();
    frame(state, still, true);
    expect(state.events.get('game over: frogs')).toBe(1);
  });

  // 2: "That frame is a whole one: every rule of it has run, those after the one that took
  // the last life included."
  it('comes after the rest of its rule, and after the rules below it', () => {
    const below = { ...HIT, debounce: 'frog_held', actions: [POINT] };
    const ir = { ...frog.game, collisions: [HIT, below] };
    const state = start(frog, { [LIVES]: 1, frog_lane: 4, frog_held: 0, p0_score: 5 }, ir);
    frame(state, still, true);
    expect([state.get(LIVES), state.get('frog_lane'), state.get('p0_score')]).toEqual([0, 9, 6]);
  });

  // The same sentence: the `touches` rule takes the last life before the picture, and the
  // `hits` rules, which come after the picture, still run in that frame.
  it('comes after the hits rules of a frame whose touches rule took the last life', () => {
    const state = start(rally, { [TRIES]: 1, puck_x: 1, puck_vx: -1 });
    state.beforePicture(still);
    expect([state.get(TRIES), state.get('puck_x'), state.get('puck_y')]).toEqual([0, 134, 45]);
    state.afterPicture((_, b) => b === 'paddle1');
    expect([state.get('puck_vx'), state.get('puck_paddle1_hit')]).toEqual([1, 1]);
    expect(state.events.get('game over: tries')).toBe(1);
  });

  // 2: "There is one game over, however many rules took a life in that frame."
  it('is one, when two rules take the last two lives in one frame', () => {
    const again = { ...HIT, debounce: 'frog_held' };
    const ir = { ...frog.game, collisions: [HIT, again] };
    const state = start(frog, { [LIVES]: 2, frog_held: 0 }, ir);
    frame(state, still, true);
    expect(state.get(LIVES)).toBe(0);
    for (let i = 0; i < 5; i += 1) frame(state, still, true);
    expect(state.events.get('game over: frogs')).toBe(1);
  });

  // 2: "The frame's own picture is an ordinary one, even when a `touches` or `reaches` rule
  // took the last life before it: the colour `C` starts with the next frame's picture."
  it('shows from the next frame`s picture, not from its own', () => {
    const state = start(rally, { [TRIES]: 1, puck_x: 1, puck_vx: -1 });
    state.beforePicture(still);
    expect([state.get(TRIES), state.kind]).toEqual([0, 'played']);
    state.afterPicture(() => false);
    state.beforePicture(still);
    expect(state.kind).toBe('over');
  });
});

describe('while the game is over', () => {
  // 3: "runs no rule of any kind, and changes no state: no score, life, position, speed,
  // contact or held stick."
  it.each([
    ['pressing up, with the stick released', { frog_held: 0 }, one(held('up'))],
    ['with the stick centred, when it was held', { frog_held: 1 }, still],
  ])('a frog game stays as it was: %s', (_, state, sticks) => {
    const lasted: Sticks = state.frog_held ? one(held('up')) : still;
    const game = overFrog({ ...state, frog_lane: 3, frog_x: 20, p0_score: 7 }, lasted);
    const before = stateOf(game, frog.game);
    expect([before.frog_held, before.p0_score, before[LIVES]]).toEqual([state.frog_held, 7, 0]);
    for (let i = 0; i < 40; i += 1) frame(game, sticks, true);
    expect(stateOf(game, frog.game)).toEqual(before);
  });

  it('a rally stays as it was, its paddles deaf and its contacts kept', () => {
    const game = overRally({ paddle0_y: 50, puck_paddle0_hit: 1 });
    // The last frame played ended the contact with the paddle, so set one again: no rule
    // may look at it until the restart clears it.
    game.set('puck_paddle0_hit', 1);
    const before = stateOf(game, rally.game);
    for (let i = 0; i < 40; i += 1) frame(game, one(held('up')), i % 2 === 0);
    expect(stateOf(game, rally.game)).toEqual(before);
  });

  // 3: "Contacts in these pictures are forgotten: none of them can fire a `hits` rule later."
  it('forgets a contact in its pictures', () => {
    const game = overFrog();
    for (let i = 0; i < 3; i += 1) frame(game, still, true);
    const fired = game.events.get('fired: frog hits traffic');
    frame(game, one(FIRE), false); // the restart
    for (let i = 0; i < 3; i += 1) frame(game, still, false);
    expect(game.events.get('fired: frog hits traffic')).toBe(fired);
    expect(game.get(LIVES)).toBe(3);
  });
});

describe('the button', () => {
  /**
   * 4: "Each frame that begins with the game over reads the button once, before its
   * picture. Every game over starts by waiting for a release: the first such frame that
   * finds the button up **arms** the restart, and does nothing more. On a later frame,
   * once armed, finding the button down **restarts** the game on that frame. Armed lasts
   * until the restart."
   *
   * Each row is the button, D or U, on the frame the game ends in and then on each frame
   * after it; and which of them restarts the game, counting from the frame it ended in,
   * or null. `restart` was worked out by hand from those sentences.
   */
  it.each([
    // "the earliest restart is the second frame after the one the game ended in"
    ['UUD', 2],
    // The frame the game ends in does not begin with the game over, so it is not read.
    ['DUD', 2],
    // "a button held since before the end does not count until it has been let go and
    // pressed again"
    ['DDDDDDUD', 7],
    ['DDDDDDDDDD', null],
    // Down for the first time on the first frame that looks: not armed, so not a restart.
    ['UDDD', null],
    ['UDUD', 3],
    // "Armed lasts until the restart": a long wait, button up.
    ['UUUUUUUUUD', 9],
    ['DUUUUD', 5],
    ['UUUUUUUUUU', null],
  ])('%s restarts on frame %s after the end', (buttons, restart) => {
    const sticks = [...buttons].map((b) => one(b === 'D' ? FIRE : IDLE));
    const game = overFrog({}, sticks[0]);
    let restarted: number | null = null;
    sticks.slice(1).forEach((stick, i) => {
      frame(game, stick);
      if (restarted === null && game.kind === 'restart') restarted = i + 1;
    });
    expect(restarted).toBe(restart);
    expect(game.get(LIVES)).toBe(restart === null ? 0 : 3);
  });

  // "The button" is the fire button of the joystick the rule names; the other one does
  // nothing.
  it.each([
    ['frog-lives, which names joystick1', overFrog, one(FIRE), two(FIRE), LIVES, 3],
    ['rally-lives, which names joystick2', overRally, two(FIRE), one(FIRE), TRIES, 2],
  ] as const)('is only the named joystick`s: %s', (_, over, named, other, lives, full) => {
    const game = over();
    for (const sticks of [still, other, still, other]) frame(game, sticks);
    expect(game.get(lives)).toBe(0);
    frame(game, named);
    expect(game.get(lives)).toBe(full);
    // Nor is the other one "down" while the game waits for a release.
    const held = over();
    frame(held, other);
    frame(held, named);
    expect(held.get(lives)).toBe(full);
  });

  it('does nothing while a game is played', () => {
    const [pressed, idle] = [start(frog), start(frog)];
    for (let i = 0; i < 6; i += 1) {
      frame(pressed, { joystick1: i % 3 ? FIRE : IDLE, joystick2: i % 2 ? FIRE : IDLE });
      frame(idle);
    }
    expect(stateOf(pressed, frog.game)).toEqual(stateOf(idle, frog.game));
  });
});

/** Armed, so that the next press of the game's button restarts it. */
function armed(over: Interpreter): Interpreter {
  frame(over);
  expect(over.kind).toBe('over');
  return over;
}

describe('the restart frame', () => {
  // 5: "all of the game's state goes back to what it is at power-on: every score, the
  // lives, every position and velocity, every car and the crosser at the values they were
  // declared with, every contact flag clear, and the crosser's stick counted as held."
  it('puts a frog game back, every car included', () => {
    const cars = Object.fromEntries([1, 2, 3, 4, 5, 6, 7, 8].map((i) => [`traffic_x_${i}`, 99]));
    const scene = { ...cars, p0_score: 8, frog_lane: 2, frog_x: 20, frog_held: 0 };
    const game = armed(overFrog(scene));
    game.set('frog_traffic_hit', 1);
    frame(game, one(FIRE));
    expect(stateOf(game, frog.game)).toEqual({
      p0_score: 0,
      frogs_lives: 3,
      traffic_x_1: 0,
      traffic_x_2: 20,
      traffic_x_3: 40,
      traffic_x_4: 60,
      traffic_x_5: 80,
      traffic_x_6: 100,
      traffic_x_7: 120,
      traffic_x_8: 140,
      frog_x: 76,
      frog_lane: 9,
      frog_held: 1,
      frog_traffic_hit: 0,
    });
  });

  it('puts a rally back, its velocities and contacts included', () => {
    const game = armed(overRally({ paddle0_y: 30, paddle1_y: 120, p0_score: 9 }));
    for (const flag of ['puck_paddle0_hit', 'puck_paddle1_hit', 'puck_right_touch']) {
      game.set(flag, 1);
    }
    frame(game, two(FIRE));
    expect(stateOf(game, rally.game)).toEqual({
      paddle0_x: 8,
      paddle0_y: 90,
      paddle1_x: 133,
      paddle1_y: 90,
      puck_x: 14,
      puck_y: 45,
      puck_vx: 1,
      puck_vy: -1,
      p0_score: 0,
      tries_lives: 2,
      puck_paddle0_hit: 0,
      puck_paddle1_hit: 0,
      puck_bottom_top_touch: 0,
      puck_left_touch: 0,
      puck_right_touch: 0,
    });
  });

  // 5: "Its `every frame`, `touches` and `reaches` rules do not run, so this picture shows
  // the declared positions themselves; the first frame after power-on does run them, and
  // shows one step further." And: "From the next frame every rule runs."
  it('shows the declared positions, and the frame after it one step further', () => {
    const game = armed(overRally());
    game.beforePicture(two({ ...FIRE, up: true }));
    expect(game.kind).toBe('restart');
    expect([game.get('puck_x'), game.get('puck_y'), game.get('paddle1_y')]).toEqual([14, 45, 90]);
    game.afterPicture(() => false);
    game.beforePicture(still);
    expect(game.kind).toBe('played');
    expect([game.get('puck_x'), game.get('puck_y')]).toEqual([15, 44]);
    const powerOn = start(rally);
    powerOn.beforePicture(still);
    expect([powerOn.get('puck_x'), powerOn.get('puck_y')]).toEqual([15, 44]);
  });

  it('runs no touches rule, even for an actor declared on the edge', () => {
    const at = rally.game.variables.map((v) => (v.name === 'puck_x' ? { ...v, initial: 0 } : v));
    const ir = { ...rally.game, variables: at };
    const game = start(rally, { [TRIES]: 1, puck_x: 1, puck_vx: -1 }, ir);
    frame(game);
    frame(armed(game), two(FIRE));
    expect([game.get(TRIES), game.get('puck_x'), game.get('puck_left_touch')]).toEqual([2, 0, 0]);
  });

  // 5: "Its `hits` rules and its `run out` rule do run, after the picture."
  // 6: "Two things that touch in the restart frame's picture are a new contact, and its
  // `hits` rule fires in that frame."
  it('fires a hits rule for what touches in its picture', () => {
    const game = armed(overFrog());
    game.set('frog_traffic_hit', 1); // a contact from the old game, which the restart clears
    game.beforePicture(one(FIRE));
    expect(game.get(LIVES)).toBe(3);
    game.afterPicture(() => true);
    expect(game.get(LIVES)).toBe(2);
  });

  // 6: "If that takes the only life, the new game ends there too, and its game over waits
  // for a release like any other."
  it('can end the new game at once, and that game over waits for a release', () => {
    const one1 = frog.game.variables.map((v) => (v.name === LIVES ? { ...v, initial: 1 } : v));
    const game = start(frog, {}, { ...frog.game, variables: one1 });
    frame(game, still, true);
    frame(armed(game), one(FIRE), true);
    expect([game.kind, game.get(LIVES)]).toEqual(['restart', 0]);
    expect(game.events.get('game over: frogs')).toBe(2);
    const kinds: string[] = [];
    for (const button of [FIRE, FIRE, IDLE, FIRE]) {
      frame(game, one(button));
      kinds.push(game.kind);
    }
    expect(kinds).toEqual(['over', 'over', 'over', 'restart']);
  });

  // 6: "A stick held through the restart moves the crosser only after it has been centred."
  it('does not hop for a stick held through it', () => {
    const game = armed(overFrog({ frog_held: 0 }));
    frame(game, one({ ...FIRE, up: true }));
    for (let i = 0; i < 5; i += 1) frame(game, one(held('up')));
    expect([game.get('frog_lane'), game.get('frog_held')]).toEqual([9, 1]);
    frame(game, still);
    frame(game, one(held('up')));
    expect(game.get('frog_lane')).toBe(8);
  });

  // 5: no `every frame` rule runs on the restart frame and the stick counts as held, so a
  // stick centred on that frame and pressed on the next has not been seen centred.
  it('does not see a stick centred on it alone', () => {
    const game = armed(overFrog({ frog_held: 0 }));
    frame(game, one(FIRE));
    frame(game, one(held('up')));
    expect([game.get('frog_lane'), game.get('frog_held')]).toEqual([9, 1]);
  });

  // 4, "Every game over starts by waiting for a release", for the second game as well.
  it('lets a button still down from the restart end no later game over', () => {
    const game = armed(overFrog());
    for (let i = 0; i < 4; i += 1) frame(game, one(FIRE));
    game.set(LIVES, 1);
    frame(game, one(FIRE), true);
    for (let i = 0; i < 4; i += 1) frame(game, one(FIRE));
    expect([game.kind, game.get(LIVES)]).toEqual(['over', 0]);
    frame(game, still);
    frame(game, one(FIRE));
    expect([game.kind, game.get(LIVES)]).toEqual(['restart', 3]);
    expect(game.events.get('restarted: frogs')).toBe(2);
  });
});

describe('a game with lives written as a digit', () => {
  // SPEC 4.4: "The state is one `byte`, `<name>_lives`, starting at `N`."
  it('plays the same, from its own number', () => {
    const digit = readFixture(FROG_DIGIT);
    const state = start(digit);
    for (let i = 5; i > 0; i -= 1) {
      expect(state.get(LIVES)).toBe(i);
      frame(state, still, true);
    }
    expect(state.events.get('game over: frogs')).toBe(1);
  });
});

/**
 * What the checker refuses, in an IR built by hand: the interpreter refuses it too,
 * before a frame, so that it never agrees with a ROM about a game with no meaning.
 */
describe('an IR that is no game with lives', () => {
  const { game } = frog;
  const refused = (ir: GameIr) => () => new Interpreter(ir, frog.ledger.rows);
  const scores = game.scene.scores;
  const plain = scores.filter((s) => s.lives === null);

  it('is refused only for what is wrong with it', () => {
    expect(refused(game)).not.toThrow();
  });

  // The reason is part of each case: another check that refused it first would hide its own.
  it.each<[string, GameIr, string]>([
    // "Lives need the rule" (E247).
    ['lives with no run out rule', { ...game, runOut: null }, '"lives frogs" with no rule'],
    [
      'a run out rule with no lives',
      { ...game, scene: { ...game.scene, scores: plain } },
      '"when frogs run out"',
    ],
    // "A scene has one counter of lives" (E248).
    [
      'two counters',
      { ...game, scene: { ...game.scene, scores: [...scores, ...scores] } },
      'a second counter of lives',
    ],
    // "`<name>_lives`": the rule names the right lives, and watches another variable.
    [
      'a run out rule about a score',
      { ...game, runOut: game.runOut && { ...game.runOut, variable: 'p0_score' } },
      'a run out rule about "p0_score"',
    ],
    // "a life taken in `every frame`" is E246.
    [
      'a life taken in every frame',
      { ...game, everyFrame: { actions: [LIFE] } },
      'a life taken in "every frame"',
    ],
    [
      'a life taken from a score, in a hits rule',
      { ...game, collisions: [{ ...HIT, actions: [NOT_A_LIFE] }] },
      'a life taken from "p0_score"',
    ],
    [
      'a life taken from a score, in a reaches rule',
      { ...game, reaches: [{ ...GOAL, actions: [NOT_A_LIFE] }] },
      'a life taken from "p0_score"',
    ],
    // "another amount, `+=`, `=`...are `E246`".
    [
      'an add to lives',
      { ...game, collisions: [{ ...HIT, actions: [{ ...POINT, variable: LIVES }] }] },
      '"add" on "frogs_lives"',
    ],
    [
      'lives assigned',
      {
        ...game,
        collisions: [
          {
            ...HIT,
            actions: [{ kind: 'assign', variable: LIVES, value: { kind: 'literal', value: 3 } }],
          },
        ],
      },
      '"assign" on "frogs_lives"',
    ],
  ])('%s', (_, ir, what) => {
    expect(refused(ir)).toThrow(`${what} is not supported: SPEC 4.`);
  });

  it('a life taken by a touches rule, in a game that has no lives', () => {
    const { runOut: _, ...rest } = rally.game;
    const ir = { ...rest, runOut: null, scene: { ...rest.scene, scores: [] } };
    // Only a `touches` rule takes one, so that is the scan that refuses it.
    const taking = (rules: readonly { readonly actions: readonly RuleAction[] }[]) =>
      rules.flatMap(({ actions }) => actions).filter(({ kind }) => kind === 'loseLife');
    expect(taking(ir.touches)).toEqual([TRY]);
    expect(taking([ir.everyFrame, ...ir.reaches, ...ir.collisions])).toEqual([]);
    expect(() => new Interpreter(ir, rally.ledger.rows)).toThrow(
      'a life taken from "tries_lives" is not supported: SPEC 4.3',
    );
  });
});
