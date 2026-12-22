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

import type { ActorIr, GameIr, Ledger, MoveRule } from '@player1dsl/compiler';
import { SCREEN_WIDTH, shapeOf, topLine } from './geometry.ts';
import {
  coordinate,
  type Direction,
  IDLE,
  Interpreter,
  type Stick,
  type Sticks,
} from './interpreter.ts';
import type { Bindings } from './picture.ts';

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
  /** The frames its plan was asked for. The last run's input depends on it. */
  readonly budget: number;
  /** Written to RAM before the first compared frame. Null plays on from reset. */
  readonly start: ReadonlyMap<string, number> | null;
  readonly input: readonly Sticks[];
  /**
   * What the sticks hold on frames 0 and 1, before any input is compared: reset's
   * frame and the first in which rules run. Absent, they are centred, as every run
   * before lanes was played.
   */
  readonly powerOn?: Sticks;
}

/**
 * One hop as input: the directions pressed together for `press` frames, then the
 * stick centred for `release` (lane-crossing design: "One press is one hop...the
 * stick must be fully centred before the next one").
 */
export function hop(direction: Direction | readonly Direction[], press = 1, release = 1): Stick[] {
  const pressed = push(...(typeof direction === 'string' ? [direction] : direction));
  return [
    ...Array.from({ length: press }, () => pressed),
    ...Array.from({ length: release }, () => IDLE),
  ];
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

/** What a plan is made from. `Subject` has it; a test may give it by hand. */
export interface Plannable {
  readonly game: GameIr;
  readonly ledger: Pick<Ledger, 'rows'>;
  readonly bindings: Bindings;
}

/**
 * `frames` frames of runs, planned from one seed.
 *
 * Staged runs first, because they are where a bug shows soonest: every moving
 * actor on, one step from and two steps from each bound it can reach, pushing
 * outward; then the pairs of actors `meetings` names, side by side on each side,
 * pushed together and pulled away while nothing else is held; then every actor
 * that moves on both axes sent into each corner, reaching both bounds on one
 * frame; then every pair a `hits` rule names, meeting on the very frame an edge
 * rule fires. The rest is open play. The bounds are the interpreter's own, never
 * the ROM's, and no stage is outside them: what a game does from a place it
 * cannot get to is not specified.
 */
export function plan(subject: Plannable, seed: number, frames: number): Run[] {
  const game = new Interpreter(subject.game, subject.ledger.rows);
  const random = new Random(seed);
  const runs: Run[] = [];
  const add = (name: string, start: Run['start'], input: readonly Sticks[]) => {
    runs.push({ name, seed, budget: frames, start, input });
  };
  const { everyFrame, collisions, touches, scene } = game.game;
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
   * Input that sends `actor` to a side, or to the two sides of a corner: the
   * stick that moves it follows `script`, out and back in turn, or, if it moves
   * by velocity, its components are staged to point there.
   * `others` is what every other stick does.
   */
  const drive = (
    actor: string,
    sides: readonly Side[],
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
      for (const side of sides) {
        const component = side.edge === 'left' || side.edge === 'right' ? source.vx : source.vy;
        start.set(component, Math.sign(rests[side.edge] - rests[side.across]));
      }
    } else if (source) {
      const stick = source.control === 'joystick1' ? one : two;
      let at = 0;
      script.forEach((hold, i) => {
        for (const end = at + hold; at < end && at < length; at += 1) {
          stick[at] = push(...sides.map((side) => (i % 2 === 0 ? side.out : side.back)));
        }
      });
    }
    return together(one, two);
  };

  const anyhow = (length: number) => holds(random, length);
  /** Stage `actor` this many steps in from a side's bound. */
  const near = (actor: string, side: Side, steps: number, start: Map<string, number>) => {
    const rests = game.restsFor(actor);
    const inward = Math.sign(rests[side.across] - rests[side.edge]);
    start.set(coordinate(actor, side.edge), rests[side.edge] + steps * inward);
  };
  const still = (length: number) => Array.from({ length }, () => IDLE);

  for (const move of moves) {
    for (const side of SIDES) {
      const vertical = side.edge === 'top' || side.edge === 'bottom';
      if (move.axes === (vertical ? 'horizontal' : 'vertical')) continue;
      for (const steps of [0, 1, 2] as const) {
        const start = anywhere(FIRST_SCORES[steps]);
        near(move.actor, side, steps, start);
        const input = drive(move.actor, [side], start, [5, 3, 6], EDGE_FRAMES, anyhow);
        add(`${move.actor} ${steps} from the ${side.edge} bound, going ${side.out}`, start, input);
      }
    }
  }

  for (const [a, b] of meetings(subject.game, subject.bindings)) {
    for (const [i, side] of SIDES.entries()) {
      const start = anywhere(FIRST_SCORES[i] ?? 9);
      placeBeside(game, a, b, side, start);
      const input = drive(a, [side], start, [14, 16, 14], CONTACT_FRAMES, still);
      add(`${a} going ${side.out} into ${b}`, start, input);
    }
  }

  const [left, right, top, bottom] = SIDES;
  const corners = [left, right].flatMap((x) => [top, bottom].map((y) => [x, y] as const));
  for (const move of moves.filter(({ axes }) => axes === 'both')) {
    for (const [i, corner] of corners.entries()) {
      const start = anywhere(FIRST_SCORES[i] ?? 9);
      for (const side of corner) near(move.actor, side, 1, start);
      const input = drive(move.actor, corner, start, [5, 3, 6], EDGE_FRAMES, still);
      const [x, y] = corner;
      add(`${move.actor} into the ${y.edge} ${x.edge} corner`, start, input);
    }
  }

  // A contact and an edge event on one frame. Open play and the corners reach each
  // alone, so a ROM in which one rule suppresses the other passed until this.
  for (const [a, b] of collisions.flatMap(({ a, b }) => [[a, b] as const, [b, a] as const])) {
    if (bandOf(scene.actors, a) !== bandOf(scene.actors, b)) continue;
    if (axesOf(moves, a) !== 'both') continue;
    for (const rule of touches.filter(({ actor }) => actor === a)) {
      for (const side of SIDES.filter(({ edge }) => rule.edges.includes(edge))) {
        const vertical = side.edge === 'top' || side.edge === 'bottom';
        for (const way of vertical ? [left, right] : [top, bottom]) {
          const start = anywhere(FIRST_SCORES[0]);
          near(a, side, 1, start);
          const along = axesOf(moves, b);
          if (along === 'both' || along === (vertical ? 'vertical' : 'horizontal')) {
            near(b, side, 0, start);
          }
          const input = drive(a, [side, way], start, [5, 3, 6], EDGE_FRAMES, still);
          if (!startBefore(game, a, b, rule, way, start, input[0])) continue;
          add(`${a} going ${way.out} into ${b} at the ${side.edge} edge`, start, input);
        }
      }
    }
  }

  let planned = runs.reduce((n, run) => n + run.input.length, 0);
  for (let first = true; planned < frames; first = false) {
    const length = Math.min(OPEN_FRAMES, frames - planned);
    const start = first ? null : anywhere(random.between(0, 9));
    const name = first ? 'open play from reset' : 'open play from a random state';
    add(name, start, together(holds(random, length), holds(random, length)));
    planned += length;
  }
  return runs;
}

function bandOf(actors: readonly ActorIr[], name: string): string | undefined {
  return actors.find((actor) => actor.name === name)?.band;
}

function axesOf(moves: readonly MoveRule[], actor: string): MoveRule['axes'] | null {
  return moves.find((move) => move.actor === actor)?.axes ?? null;
}

/**
 * The pairs of actors to bring together, the first moved to the second.
 *
 * For each `hits` rule, its own two actors, if they share a band and so can meet.
 * Then every other pair that could set the collision latch the rule is read from.
 * The latch says which two TIA OBJECTS touched, anywhere in the frame, and each
 * band hands the same objects to its own actors. So a pair of another band, drawn
 * by the same two objects, can fire a rule that is not about it.
 *
 * Whoever can go furthest is the one moved. A pair in which nobody moves is left
 * out: it cannot come to meet.
 */
export function meetings(game: GameIr, bindings: Bindings): (readonly [string, string])[] {
  const { actors } = game.scene;
  const moves = game.everyFrame.actions.flatMap((a) => (a.kind === 'move' ? [a] : []));
  const reach = (name: string) => {
    const axes = axesOf(moves, name);
    return axes === 'both' ? 2 : axes === null ? 0 : 1;
  };
  const found = new Map<string, readonly [string, string]>();
  const meet = (a: string, b: string) => {
    const key = [a, b].sort().join(' ');
    if (reach(a) + reach(b) === 0 || found.has(key)) return;
    found.set(key, reach(b) > reach(a) ? [b, a] : [a, b]);
  };
  for (const { a, b } of game.collisions) {
    if (bandOf(actors, a) === bandOf(actors, b)) meet(a, b);
    for (const one of actors.filter(({ name }) => bindings.get(name) === bindings.get(a))) {
      for (const two of actors.filter(({ name }) => bindings.get(name) === bindings.get(b))) {
        if (one.band === two.band && one !== two) meet(one.name, two.name);
      }
    }
  }
  return [...found.values()];
}

/**
 * Put `a` where one frame of `sticks` takes it into `b` AND onto the edge `rule`
 * is about, having touched neither before, and say whether there is such a place.
 * There is none where the rule sends `a` away before the picture is drawn, as
 * rally's serve does, or where `b` is never near that edge.
 *
 * Found by trying every place along the way `a` is going, with the interpreter
 * and the actors' own art, so it is the frame the sources say and not the ROM's.
 */
function startBefore(
  game: Interpreter,
  a: string,
  b: string,
  rule: GameIr['touches'][number],
  way: Side,
  start: Map<string, number>,
  sticks: Sticks | undefined,
): boolean {
  if (!sticks) return false;
  const rests = game.restsFor(a);
  const variable = coordinate(a, way.edge);
  const [low, high] = [rests[way.edge], rests[way.across]].sort((p, q) => p - q);
  const ahead = new Interpreter(game.game, game.rows);
  for (let at = low ?? 0; at <= (high ?? 0); at += 1) {
    start.set(variable, at);
    for (const { name, initial } of game.game.variables)
      ahead.set(name, start.get(name) ?? initial);
    if (touching(ahead, a, b)) continue;
    ahead.beforePicture(sticks);
    if (ahead.get(rule.debounce) === 1 && touching(ahead, a, b)) return true;
  }
  return false;
}

/** Do two actors of one band share a pixel of their art, where `state` has them? */
function touching(state: Interpreter, a: string, b: string): boolean {
  const pixels = (name: string): Set<number> => {
    const actor = state.game.scene.actors.find((x) => x.name === name);
    if (!actor) throw new Error(`no actor "${name}"`);
    const { width, rows, drawOffset } = shapeOf(state.game, actor);
    const item = { band: actor.band, is: 'actor' } as const;
    const top = topLine(state.rows, item, state.get(`${name}_y`));
    const left = state.get(`${name}_x`) + drawOffset;
    return new Set(
      rows.flatMap((row, i) =>
        Array.from({ length: width }, (_, j) => j)
          .filter((j) => (row >> (width - 1 - j)) & 1)
          .map((j) => (top + i) * SCREEN_WIDTH + left + j),
      ),
    );
  };
  const others = pixels(b);
  return [...pixels(a)].some((pixel) => others.has(pixel));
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
