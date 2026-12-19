/**
 * What the player does, and where a run starts.
 *
 * Uniform random input is a random walk: it hovers where it started and rarely
 * reaches an edge, which is where the bugs have been. So directions are HELD,
 * often long enough to cross the field, and most runs start from a state staged
 * on or next to a bound or a contact.
 *
 * Every choice comes from a seed. Nothing here reads a clock or `Math.random`.
 */

import type { ActorIr } from '@player1dsl/compiler';
import { shapeOf, topLine } from './geometry.ts';
import {
  coordinate,
  type Direction,
  IDLE,
  type Interpreter,
  type Stick,
  type Sticks,
} from './interpreter.ts';

/** mulberry32: integer arithmetic only, so every machine draws the same numbers. */
export class Random {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0;
  }

  /** An integer from `low` to `high`, both included. */
  between(low: number, high: number): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return low + (((t ^ (t >>> 14)) >>> 0) % (high - low + 1));
  }

  pick<T>(from: readonly T[]): T {
    const value = from[this.between(0, from.length - 1)];
    if (value === undefined) throw new Error('nothing to pick from');
    return value;
  }
}

/**
 * SWCHA, active LOW: the left controller in the high nibble, and in each
 * nibble right, left, down, up from its top bit.
 */
const PORT_BITS = [
  ['up', 1],
  ['down', 2],
  ['left', 4],
  ['right', 8],
] as const;

export function swcha(sticks: Sticks): number {
  const nibble = (stick: Stick) =>
    PORT_BITS.reduce((bits, [direction, bit]) => bits | (stick[direction] ? bit : 0), 0);
  return 0xff & ~((nibble(sticks.joystick1) << 4) | nibble(sticks.joystick2));
}

function push(...directions: readonly (Direction | null)[]): Stick {
  const held = new Set(directions);
  return {
    up: held.has('up'),
    down: held.has('down'),
    left: held.has('left'),
    right: held.has('right'),
  };
}

/** The nine things a joystick can be doing. Never two opposite directions. */
const POSITIONS: readonly Stick[] = (['up', 'down', null] as const).flatMap((vertical) =>
  (['left', 'right', null] as const).map((horizontal) => push(vertical, horizontal)),
);

/** One stick's input: a position held for a while, then another. */
function holds(random: Random, frames: number): Stick[] {
  const sticks: Stick[] = [];
  while (sticks.length < frames) {
    const stick = random.pick(POSITIONS);
    // One hold in four is a tap. The rest are long enough to cross the field.
    const length = random.between(0, 3) === 0 ? random.between(1, 6) : random.between(20, 170);
    for (let i = 0; i < length && sticks.length < frames; i += 1) sticks.push(stick);
  }
  return sticks;
}

function together(one: readonly Stick[], two: readonly Stick[]): Sticks[] {
  return one.map((joystick1, i) => ({ joystick1, joystick2: two[i] ?? IDLE }));
}

/** One run: a fresh machine, an optional staged state, and every frame's input. */
export interface Run {
  readonly name: string;
  readonly seed: number;
  /** Written to RAM before the first compared frame. Null plays on from reset. */
  readonly start: ReadonlyMap<string, number> | null;
  readonly input: readonly Sticks[];
}

/** The four sides: an edge, the way that goes to it, and the way back. */
const SIDES = [
  { edge: 'left', out: 'left', back: 'right', across: 'right' },
  { edge: 'right', out: 'right', back: 'left', across: 'left' },
  { edge: 'top', out: 'up', back: 'down', across: 'bottom' },
  { edge: 'bottom', out: 'down', back: 'up', across: 'top' },
] as const;

type Side = (typeof SIDES)[number];

/**
 * The first score's value in staged runs, in turn. Each later score is one less,
 * modulo ten, so 9 puts the first score one point from its wrap and 0 the second.
 */
const FIRST_SCORES = [9, 0, 8, 9] as const;

const EDGE_FRAMES = 20;
const CONTACT_FRAMES = 48;
const OPEN_FRAMES = 360;

/**
 * `frames` frames of runs, planned from one seed.
 *
 * Staged runs first, because they are where a bug shows soonest: every moving
 * actor on, one step from and two steps from each bound it can reach, pushing
 * outward; then every `hits` pair side by side on each side, pushed together and
 * pulled away while nothing else is held. The rest is open play. The bounds are the interpreter's own,
 * never the ROM's, and no stage is outside them: what a game does from a place
 * it cannot get to is not specified.
 */
export function plan(game: Interpreter, seed: number, frames: number): Run[] {
  const random = new Random(seed);
  const runs: Run[] = [];
  const { everyFrame, collisions, scene } = game.game;
  const moves = everyFrame.actions.flatMap((a) => (a.kind === 'move' ? [a] : []));

  /** Everything that moves somewhere clear of its bounds, and the first score as given. */
  const anywhere = (score: number): Map<string, number> => {
    const start = new Map<string, number>();
    const inside = (a: number, b: number) => random.between(Math.min(a, b) + 3, Math.max(a, b) - 3);
    for (const move of moves) {
      const rests = game.restsFor(move.actor);
      if (move.axes !== 'vertical') start.set(`${move.actor}_x`, inside(rests.left, rests.right));
      if (move.axes !== 'horizontal') start.set(`${move.actor}_y`, inside(rests.bottom, rests.top));
      if (move.source.kind === 'velocity') {
        start.set(move.source.vx, random.pick([1, -1]));
        start.set(move.source.vy, random.pick([1, -1]));
      }
    }
    // Each one less than the last, so a digit drawn for the wrong score shows.
    scene.scores.forEach(({ name }, i) => {
      start.set(`${name}_score`, (score + 10 - (i % 10)) % 10);
    });
    return start;
  };

  /**
   * Input that sends `actor` one way: the stick that moves it follows `script`,
   * or, if it moves by velocity, its component is staged to point there.
   * `others` is what every other stick does.
   */
  const drive = (
    actor: string,
    side: Side,
    start: Map<string, number>,
    script: readonly number[],
    length: number,
    others: (length: number) => Stick[],
  ): Sticks[] => {
    const one = others(length);
    const two = others(length);
    const source = moves.find((m) => m.actor === actor)?.source;
    if (source?.kind === 'velocity') {
      const rests = game.restsFor(actor);
      const component = side.edge === 'left' || side.edge === 'right' ? source.vx : source.vy;
      start.set(component, Math.sign(rests[side.edge] - rests[side.across]));
    } else if (source) {
      const stick = source.control === 'joystick1' ? one : two;
      let at = 0;
      script.forEach((hold, i) => {
        for (const end = at + hold; at < end && at < length; at += 1) {
          stick[at] = push(i % 2 === 0 ? side.out : side.back);
        }
      });
    }
    return together(one, two);
  };

  const anyhow = (length: number) => holds(random, length);
  const still = (length: number) => Array.from({ length }, () => IDLE);

  for (const move of moves) {
    const rests = game.restsFor(move.actor);
    for (const side of SIDES) {
      const vertical = side.edge === 'top' || side.edge === 'bottom';
      if (move.axes === (vertical ? 'horizontal' : 'vertical')) continue;
      const inward = Math.sign(rests[side.across] - rests[side.edge]);
      for (const steps of [0, 1, 2] as const) {
        const start = anywhere(FIRST_SCORES[steps]);
        start.set(coordinate(move.actor, side.edge), rests[side.edge] + steps * inward);
        const input = drive(move.actor, side, start, [5, 3, 6], EDGE_FRAMES, anyhow);
        const name = `${move.actor} ${steps} from the ${side.edge} bound, going ${side.out}`;
        runs.push({ name, seed, start, input });
      }
    }
  }

  for (const rule of collisions) {
    for (const [i, side] of SIDES.entries()) {
      const start = anywhere(FIRST_SCORES[i] ?? 9);
      placeBeside(game, rule.a, rule.b, side, start);
      const input = drive(rule.a, side, start, [14, 16, 14], CONTACT_FRAMES, still);
      runs.push({ name: `${rule.a} going ${side.out} into ${rule.b}`, seed, start, input });
    }
  }

  let planned = runs.reduce((n, run) => n + run.input.length, 0);
  for (let first = true; planned < frames; first = false) {
    const length = Math.min(OPEN_FRAMES, frames - planned);
    runs.push({
      name: first ? 'open play from reset' : 'open play from a random state',
      seed,
      start: first ? null : anywhere(random.between(0, 9)),
      input: together(holds(random, length), holds(random, length)),
    });
    planned += length;
  }
  return runs;
}

/**
 * Stage `a` as drawn right against `b`, sharing no pixel with it, so that going
 * `side.out` meets it. No gap, because a two-pixel ball moving on both axes has
 * slid past a two-pixel paddle three lines later.
 */
function placeBeside(
  game: Interpreter,
  a: string,
  b: string,
  side: Side,
  start: Map<string, number>,
): void {
  const { rows } = game;
  const place = (name: string) => {
    const actor: ActorIr | undefined = game.game.scene.actors.find((x) => x.name === name);
    if (!actor) throw new Error(`no actor "${name}"`);
    const value = (v: string) => start.get(v) ?? game.get(v);
    const { width, rows: art, drawOffset } = shapeOf(game.game, actor);
    const line = (y: number) => topLine(rows, { band: actor.band, is: 'actor' }, y);
    const height = art.length;
    return { width, height, drawOffset, line, x: value(`${name}_x`), y: value(`${name}_y`) };
  };
  const [A, B] = [place(a), place(b)];
  const left = B.x + B.drawOffset;
  const top = B.line(B.y);

  const wantLeft =
    side.out === 'right'
      ? left - A.width
      : side.out === 'left'
        ? left + B.width
        : left + ((B.width - A.width) >> 1);
  const wantTop =
    side.out === 'down'
      ? top - A.height
      : side.out === 'up'
        ? top + B.height
        : top + ((B.height - A.height) >> 1);

  // The nearest place `a` may be to the one wanted, searched through the mapping.
  const rests = game.restsFor(a);
  const nearest = (p: number, q: number, distance: (v: number) => number) => {
    let best = Math.min(p, q);
    for (let v = best; v <= Math.max(p, q); v += 1) if (distance(v) < distance(best)) best = v;
    return best;
  };
  start.set(
    `${a}_x`,
    nearest(rests.left, rests.right, (x) => Math.abs(x + A.drawOffset - wantLeft)),
  );
  start.set(
    `${a}_y`,
    nearest(rests.top, rests.bottom, (y) => Math.abs(A.line(y) - wantTop)),
  );
}
