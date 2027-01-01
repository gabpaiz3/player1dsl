import type { GameIr, RuleAction } from '@player1dsl/compiler';
import { describe, expect, it } from 'vitest';
import { type Direction, IDLE, Interpreter, type Sticks } from '../src/index.ts';
import { compileFile, LANES, TANK } from './support/playtest-corpus.ts';

/**
 * The interpreter's lanes forms against the written semantics, with no ROM.
 *
 * "Design" is docs/superpowers/specs/2026-12-19-lane-crossing-design.md, "What the
 * new forms mean" unless another section is named; "SPEC" is docs/SPEC.md 4.4,
 * "A full build plays". Every expected value is a literal from one of them, or
 * from the surface fixture, which is the design's whole example: lane 0 `goal`,
 * lanes 1 to 8 of traffic, lane 9 `start`, the frog declared at x 76 in lane 9.
 */

const { game: SURFACE, ledger } = compileFile(LANES);
const ROWS = ledger.rows;

const still: Sticks = { joystick1: IDLE, joystick2: IDLE };
const stick = (...held: Direction[]) => ({
  fire: false,
  up: held.includes('up'),
  down: held.includes('down'),
  left: held.includes('left'),
  right: held.includes('right'),
});
const one = (...held: Direction[]): Sticks => ({ ...still, joystick1: stick(...held) });
const two = (...held: Direction[]): Sticks => ({ ...still, joystick2: stick(...held) });

function lanes(state: Readonly<Record<string, number>> = {}, ir: GameIr = SURFACE): Interpreter {
  const interpreter = new Interpreter(ir, ROWS);
  for (const [name, value] of Object.entries(state)) interpreter.set(name, value);
  return interpreter;
}

/** Where the frog is: [lane, x, held]. */
const frog = (state: Interpreter) => [
  state.get('frog_lane'),
  state.get('frog_x'),
  state.get('frog_held'),
];

/** The overlap a `hits` rule is asked about: frog and traffic only, and true. */
const squashed = (a: string, b: string) => a === 'frog' && b === 'traffic';
const never = () => false;

const [HIT] = SURFACE.collisions;
const [GOAL] = SURFACE.reaches;
const [TRAFFIC, HOP] = SURFACE.everyFrame.actions;
if (!HIT || !GOAL || TRAFFIC?.kind !== 'traffic' || HOP?.kind !== 'hop') {
  throw new Error('the surface fixture is not the design`s example');
}
const RETURN = HIT.actions.find((action) => action.kind === 'return');
if (!RETURN) throw new Error('the surface`s hits rule has no return');
const add = (variable: string): RuleAction => ({ kind: 'add', variable, amount: 1 });
const without = (actions: readonly RuleAction[]) => actions.filter((a) => a.kind !== 'return');

describe('traffic moves', () => {
  // Design: "Traffic wraps: a car leaving one edge appears at the other"; SPEC: "adding
  // or subtracting its speed and wrapping at 160". Lane 1 is speed 1 right, lane 2 speed
  // 1 left, lane 5 speed 3 right, lane 8 speed 2 left.
  it.each([
    ['traffic_x_1', 159, 0, 1],
    ['traffic_x_5', 158, 1, 1],
    ['traffic_x_5', 157, 0, 1],
    ['traffic_x_8', 1, 159, 1],
    ['traffic_x_8', 0, 158, 1],
    ['traffic_x_2', 0, 159, 1],
    ['traffic_x_1', 100, 101, 0],
  ])('%s from %i goes to %i, noting %i wrap', (variable, from, to, wraps) => {
    const state = lanes({ [variable]: from });
    state.beforePicture(still);
    expect(state.get(variable)).toBe(to);
    expect(state.events.get(`wrapped: ${variable}`) ?? 0).toBe(wraps);
  });
});

describe('the hop gate', () => {
  // Design: "After a hop, the stick must be fully centred before the next one."
  it('does nothing with the stick held, and keeps it held', () => {
    const state = lanes({ frog_held: 1 });
    state.beforePicture(one('up'));
    expect(frog(state)).toEqual([9, 76, 1]);
  });

  it('releases the stick when it is centred', () => {
    const state = lanes({ frog_held: 1 });
    state.beforePicture(still);
    expect(frog(state)).toEqual([9, 76, 0]);
  });

  it('hops up one lane on a press, and holds the stick', () => {
    const state = lanes({ frog_held: 0 });
    state.beforePicture(one('up'));
    expect(frog(state)).toEqual([8, 76, 1]);
  });

  it('hops once for a press kept for five frames', () => {
    const state = lanes({ frog_held: 0 });
    for (let frame = 0; frame < 5; frame += 1) state.beforePicture(one('up'));
    expect(frog(state)).toEqual([8, 76, 1]);
  });

  it('hops once when up becomes right with no centred frame between', () => {
    const state = lanes({ frog_held: 0 });
    state.beforePicture(one('up'));
    state.beforePicture(one('right'));
    expect(frog(state)).toEqual([8, 76, 1]);
  });
});

describe('the bounds of a hop', () => {
  // Design: "A hop that would leave the lanes or the sides does nothing, and still uses
  // up the press."
  it.each([
    [0, 'up' as const],
    [9, 'down' as const],
  ])('from lane %i, %s moves nothing and uses the press', (lane, direction) => {
    const state = lanes({ frog_lane: lane, frog_held: 0 });
    state.beforePicture(one(direction));
    expect(frog(state)).toEqual([lane, 76, 1]);
    expect(state.events.get(`blocked: ${direction}`)).toBe(1);
  });

  // SPEC: "a left hop from x below 8 or a right hop from x above 141 moves nothing";
  // design: "Left and right move 8 pixels, within x 0 to 149".
  it.each([
    [7, 'left' as const, 7],
    [8, 'left' as const, 0],
    [141, 'right' as const, 149],
    [142, 'right' as const, 142],
    [0, 'left' as const, 0],
    [149, 'right' as const, 149],
  ])('from x %i, %s goes to x %i', (x, direction, to) => {
    const state = lanes({ frog_x: x, frog_held: 0 });
    state.beforePicture(one(direction));
    expect(frog(state)).toEqual([9, to, 1]);
  });
});

describe('two directions at once', () => {
  // Design: "If two directions are pressed together, up or down wins"; SPEC: "up or
  // down suppresses the sideways hop".
  it('hops up, and not right, for up and right', () => {
    const state = lanes({ frog_lane: 5, frog_held: 0 });
    state.beforePicture(one('up', 'right'));
    expect(frog(state)).toEqual([4, 76, 1]);
  });

  it('moves nothing for down and left in the bottom lane: blocked, and still not sideways', () => {
    const state = lanes({ frog_held: 0 });
    state.beforePicture(one('down', 'left'));
    expect(frog(state)).toEqual([9, 76, 1]);
    expect(state.events.get('blocked: down')).toBe(1);
  });

  // SPEC: opposite bits "resolve up over down and left over right". No joystick
  // produces them, but the SPEC defines them, and only a hop accepts them.
  it.each([
    [['up', 'down'] as Direction[], [4, 76, 1]],
    [['left', 'right'] as Direction[], [5, 68, 1]],
    [['up', 'down', 'left', 'right'] as Direction[], [4, 76, 1]],
  ])('resolves %j', (held, expected) => {
    const state = lanes({ frog_lane: 5, frog_held: 0 });
    state.beforePicture(one(...held));
    expect(frog(state)).toEqual(expected);
  });

  it('still refuses up and down together in a `move`, which is not a hop', () => {
    const { game, ledger: tank } = compileFile(TANK);
    expect(() => new Interpreter(game, tank.rows).beforePicture(one('up', 'down'))).toThrow(
      'opposite directions',
    );
  });
});

describe('the stick at power-on', () => {
  // SPEC: "`<crosser>_held` (`bool`, starting at 1: the game starts as if the stick
  // were held)"; design: "a stick held at power-on does not hop".
  it('is held, so up on the first frame hops nowhere until it is centred', () => {
    const state = lanes();
    state.beforePicture(one('up'));
    expect(frog(state)).toEqual([9, 76, 1]);
    state.beforePicture(still);
    state.beforePicture(one('up'));
    expect(frog(state)).toEqual([8, 76, 1]);
  });
});

describe('the joystick a hop names', () => {
  // SPEC: "The hop reads the joystick its own rule names, not the crosser's
  // `controls`". The crosser here still says joystick1.
  it('is the only one it reads', () => {
    const ir: GameIr = {
      ...SURFACE,
      everyFrame: { actions: [TRAFFIC, { ...HOP, control: 'joystick2' }] },
    };
    const state = lanes({ frog_held: 0 }, ir);
    state.beforePicture(one('up'));
    expect(frog(state)).toEqual([9, 76, 0]);
    state.beforePicture(two('up'));
    expect(frog(state)).toEqual([8, 76, 1]);
  });
});

describe('reaches', () => {
  // Design: "`reaches LANE` runs once, on the frame a hop takes the crosser into that
  // lane, before the picture is drawn"; SPEC: "never for standing in it, a sideways hop
  // inside it, or a return to it".
  it('fires on a hop into the goal, scores, and returns the frog before the picture', () => {
    const state = lanes({ frog_lane: 1, frog_x: 100, frog_held: 0 });
    state.beforePicture(one('up'));
    expect(state.events.get('fired: frog reaches goal')).toBe(1);
    expect(state.get('p0_score')).toBe(1);
    expect(frog(state)).toEqual([9, 76, 1]);
    expect(state.arrival).toBe(0);
  });

  it('does not fire for a sideways hop inside the goal', () => {
    const state = lanes({ frog_lane: 0, frog_x: 100, frog_held: 0 });
    state.beforePicture(one('right'));
    expect(frog(state)).toEqual([0, 108, 1]); // it did hop
    expect(state.events.get('fired: frog reaches goal')).toBeUndefined();
    expect(state.get('p0_score')).toBe(0);
    expect(state.arrival).toBeNull();
  });

  it('does not fire for a return to the lane, though a hop into it fires', () => {
    const ir: GameIr = {
      ...SURFACE,
      reaches: [GOAL, { ...GOAL, lane: 9, actions: [add('p1_score')] }],
    };
    const returned = lanes({ frog_lane: 1, frog_held: 0 }, ir);
    returned.beforePicture(one('up'));
    expect(frog(returned)).toEqual([9, 76, 1]);
    expect(returned.events.get('fired: frog reaches start')).toBeUndefined();
    expect(returned.get('p1_score')).toBe(0);

    const hopped = lanes({ frog_lane: 8, frog_held: 0 }, ir);
    hopped.beforePicture(one('down'));
    expect(hopped.events.get('fired: frog reaches start')).toBe(1);
    expect(hopped.get('p1_score')).toBe(1);
  });

  // Open decision 4, accepted: the arrival is fixed when the hop happens, so a return
  // in the first rule does not stop the second.
  it('fires two rules for one lane, in the order written, though the first returns', () => {
    const ir: GameIr = { ...SURFACE, reaches: [GOAL, { ...GOAL, actions: [add('p1_score')] }] };
    const state = lanes({ frog_lane: 1, frog_held: 0 }, ir);
    state.beforePicture(one('up'));
    expect(state.events.get('fired: frog reaches goal')).toBe(2);
    expect([state.get('p0_score'), state.get('p1_score')]).toEqual([1, 1]);
    expect(frog(state)).toEqual([9, 76, 1]);
  });

  it('is cleared at the start of every frame', () => {
    const state = lanes({ frog_lane: 1, frog_held: 0 });
    state.beforePicture(one('up'));
    state.beforePicture(still);
    expect(state.arrival).toBeNull();
    expect(state.events.get('fired: frog reaches goal')).toBe(1);
  });
});

describe('frog hits traffic', () => {
  it('fires once, scores, returns the frog, and leaves the contact flag clear', () => {
    // Design: "`returns` ends the contact. A `hits` rule that returns the crosser
    // leaves its contact flag clear."
    const asked: string[] = [];
    const state = lanes({ frog_lane: 3, frog_x: 40 });
    state.afterPicture((a, b) => {
      asked.push(`${a} ${b}`);
      return squashed(a, b);
    });
    expect(asked).toEqual(['frog traffic']);
    expect(state.get('p1_score')).toBe(1);
    expect(frog(state)).toEqual([9, 76, 1]);
    expect(state.get('frog_traffic_hit')).toBe(0);
    expect(state.events.get('fired: frog hits traffic')).toBe(1);
  });

  // Design, "`returns` ends the contact": "Without this, a squash on the very next
  // frame is ignored"; the re-squash of semantics 7.
  it('fires again on the next frame, after a return', () => {
    const state = lanes({ frog_lane: 3, frog_x: 40 });
    state.afterPicture(squashed);
    state.afterPicture(squashed);
    expect(state.get('p1_score')).toBe(2);
    expect(state.events.get('fired: frog hits traffic')).toBe(2);
  });

  // Design: "`frog hits traffic` fires once per contact, like every `hits`".
  it('without a return, fires once over a contact of three frames, ended by none', () => {
    const ir: GameIr = { ...SURFACE, collisions: [{ ...HIT, actions: without(HIT.actions) }] };
    const state = lanes({ frog_lane: 3, frog_x: 40 }, ir);
    const flags = [squashed, squashed, squashed, never].map((overlap) => {
      state.afterPicture(overlap);
      return state.get('frog_traffic_hit');
    });
    expect(flags).toEqual([1, 1, 1, 0]);
    expect(state.get('p1_score')).toBe(1);
    expect(frog(state)).toEqual([3, 40, 1]);
  });

  // Design: "`returns`...does not release the stick".
  it.each([0, 1])('leaves the held flag at %i when it returns the frog', (held) => {
    const state = lanes({ frog_lane: 3, frog_x: 40, frog_held: held });
    state.afterPicture(squashed);
    expect(frog(state)).toEqual([9, 76, held]);
  });
});

describe('order in a frame', () => {
  // SPEC 4.3: "`every frame` actions, then `touches` rules, then `reaches` rules, then
  // the picture, then `hits` rules".
  it('has the frog back at the start before the hits rule is asked, on a hop into the goal', () => {
    const state = lanes({ frog_lane: 1, frog_x: 100, frog_held: 0 });
    state.beforePicture(one('up'));
    const seen: number[][] = [];
    state.afterPicture(() => {
      seen.push([state.get('frog_lane'), state.get('frog_x')]);
      return false;
    });
    expect(seen).toEqual([[9, 76]]);
  });
});

describe('refusals kept from the compiler', () => {
  // SPEC 4.4: "`E708` still refuses...These refusals are permanent...so their messages
  // say 'is not supported'...Phase F's interpreter keeps the same refusals".
  const { game: TANK_IR } = compileFile(TANK);
  const second = (action: RuleAction): GameIr => ({
    ...SURFACE,
    everyFrame: { actions: [...SURFACE.everyFrame.actions, action] },
  });
  it.each<[string, GameIr, string]>([
    [
      'a hop inside a when rule',
      { ...SURFACE, collisions: [{ ...HIT, actions: [...HIT.actions, HOP] }] },
      'inside any `when` rule',
    ],
    [
      'traffic moves inside a when rule',
      { ...SURFACE, reaches: [{ ...GOAL, actions: [TRAFFIC, ...GOAL.actions] }] },
      'inside any `when` rule',
    ],
    ['a return in every frame', second(RETURN), '`returns` in `every frame`'],
    ['a second hops rule', second(HOP), 'a second `hops` rule for the crosser'],
    ['a second traffic moves', second(TRAFFIC), 'a second `traffic moves` rule'],
    [
      'a lanes form with no lanes block',
      { ...SURFACE, scene: { ...SURFACE.scene, lanes: null } },
      'in a game with no lanes block',
    ],
    [
      'traffic in tank-arena',
      { ...TANK_IR, everyFrame: { actions: [...TANK_IR.everyFrame.actions, TRAFFIC] } },
      'in a game with no lanes block',
    ],
    [
      'a hop on a paddle',
      { ...SURFACE, everyFrame: { actions: [TRAFFIC, { ...HOP, control: 'paddle1' }] } },
      'E702',
    ],
  ])('refuses %s when it is made', (_, ir, wording) => {
    expect(() => new Interpreter(ir, ROWS)).toThrow('is not supported');
    expect(() => new Interpreter(ir, ROWS)).toThrow(wording);
  });

  it('accepts the surface itself', () => {
    expect(() => new Interpreter(SURFACE, ROWS)).not.toThrow();
  });
});

describe('the events it notes', () => {
  // Phase G counts attempts from these names (design, "When it counts as working": "counted
  // from the rules firing and not from the display"), so they are fixed here.
  it('names every lanes event', () => {
    const state = lanes({ traffic_x_1: 159 });
    const script: [Sticks, Record<string, number>?][] = [
      [still],
      [one('up')],
      [still],
      [one('right')],
      [still],
      [one('left')],
      [still],
      [one('down')],
      [still],
      [one('down')],
      [still, { frog_x: 0 }],
      [one('left')],
      [still, { frog_x: 149 }],
      [one('right')],
      [still, { frog_lane: 0 }],
      [one('up')],
      [still, { frog_lane: 1, frog_x: 100 }],
      [one('up')],
    ];
    for (const [sticks, staged = {}] of script) {
      state.beforePicture(sticks);
      for (const [name, value] of Object.entries(staged)) state.set(name, value);
    }
    state.afterPicture(squashed);
    expect(Object.fromEntries(state.events)).toEqual({
      'wrapped: traffic_x_1': 1,
      'hopped: up': 2,
      'hopped: right': 1,
      'hopped: left': 1,
      'hopped: down': 1,
      'blocked: down': 1,
      'blocked: left': 1,
      'blocked: right': 1,
      'blocked: up': 1,
      'fired: frog reaches goal': 1,
      'returned: frog': 2,
      'fired: frog hits traffic': 1,
    });
  });

  it('names a contact held and ended, and an unnamed lane by its index', () => {
    const ir: GameIr = {
      ...SURFACE,
      collisions: [{ ...HIT, actions: without(HIT.actions) }],
      reaches: [{ ...GOAL, lane: 8, actions: [add('p0_score')] }],
    };
    const state = lanes({ frog_held: 0 }, ir);
    state.beforePicture(one('up'));
    for (const overlap of [squashed, squashed, squashed, never]) state.afterPicture(overlap);
    expect(Object.fromEntries(state.events)).toEqual({
      'hopped: up': 1,
      'fired: frog reaches lane 8': 1,
      'fired: frog hits traffic': 1,
      'held: frog hits traffic': 2,
      'ended: frog hits traffic': 1,
    });
  });
});
