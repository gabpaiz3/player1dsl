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

import type {
  ActorIr,
  GameIr,
  HopRule,
  Ledger,
  LedgerRow,
  MoveRule,
  ScoreIr,
} from '@player1dsl/compiler';
import { PLAYER_DRAW_OFFSET, SCREEN_WIDTH, shapeOf, topLine } from './geometry.ts';
import {
  coordinate,
  type Direction,
  IDLE,
  Interpreter,
  livesVariable,
  type Moment,
  type Stick,
  type Sticks,
} from './interpreter.ts';
import { copyStarts, lanesTouching } from './lanes-geometry.ts';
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

/**
 * One frame's input as the emulator takes it: the directions on port A, and each
 * joystick's fire button, which is on no port `swcha` can show.
 */
export function controls(sticks: Sticks): { swcha: number; fire0: boolean; fire1: boolean } {
  return {
    swcha: swcha(sticks),
    fire0: sticks.joystick1.fire,
    fire1: sticks.joystick2.fire,
  };
}

function push(...directions: readonly (Direction | null)[]): Stick {
  const held = new Set(directions);
  return {
    up: held.has('up'),
    down: held.has('down'),
    left: held.has('left'),
    right: held.has('right'),
    fire: false,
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
  /**
   * How many times a game must have ended, and been started again, by the end of the run.
   * Only the runs staged for that have it. A run that agrees and fell short of it compared
   * something else, so `play` throws instead of counting it.
   */
  readonly must?: GamesEnded;
}

/** Games over, and restarts. */
export interface GamesEnded {
  readonly over: number;
  readonly restarted: number;
}

/** How many of each the interpreter noted. */
export function gamesEnded(events: ReadonlyMap<string, number>): GamesEnded {
  const count = (prefix: string) =>
    [...events].reduce((n, [name, times]) => n + (name.startsWith(prefix) ? times : 0), 0);
  return { over: count('game over: '), restarted: count('restarted: ') };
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

/** The value a counter is staged at: the score as given, or some of the lives. */
function stageCounter(
  start: Map<string, number>,
  counter: ScoreIr,
  score: number,
  lives: number,
): void {
  if (counter.lives) start.set(livesVariable(counter.name), lives);
  else start.set(`${counter.name}_score`, score);
}

/**
 * The lives of the k-th staged run: all of them, then one fewer each time, down to two.
 * Never one, unless a game starts with one: losing it stops every rule, and the rest of
 * the run would test nothing it was staged for. Runs on the last life are `endings`, the
 * whole games, and open play.
 */
function stagedLives(game: GameIr, k: number): number {
  const most = game.scene.scores.find((score) => score.lives !== null)?.start ?? 1;
  return most - (k % Math.max(1, most - 1));
}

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
 * rule fires; then the ends of a game with lives, and each sound heard to its end. The rest
 * is open play. The bounds are the interpreter's own, never
 * the ROM's, and no stage is outside them: what a game does from a place it
 * cannot get to is not specified.
 */
export function plan(subject: Plannable, seed: number, frames: number): Run[] {
  // Before anything draws a number, so tank-arena's and rally's plans are unchanged.
  if (subject.game.scene.lanes !== null) return planLanes(subject, seed, frames);
  const game = new Interpreter(subject.game, subject.ledger.rows);
  const random = new Random(seed);
  const runs: Run[] = [];
  const add = (name: string, start: Run['start'], input: readonly Sticks[]) => {
    runs.push({ name, seed, budget: frames, start, input });
  };
  const { everyFrame, collisions, touches, scene } = game.game;
  const moves = everyFrame.actions.flatMap((a) => (a.kind === 'move' ? [a] : []));

  let stages = 0;
  /** Everything that moves somewhere clear of its bounds, and the first score as given. */
  const anywhere = (score: number, lives?: number): Map<string, number> => {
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
    const left = lives ?? stagedLives(game.game, stages);
    stages += 1;
    scene.scores.forEach((counter, i) => {
      stageCounter(start, counter, (score + 10 - (i % 10)) % 10, left);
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

  const played = (length: number) => together(holds(random, length), holds(random, length));
  runs.push(...endings(subject, runs, played, { seed, budget: frames }));
  runs.push(...heardOut(subject, runs, { seed, budget: frames }));

  let planned = runs.reduce((n, run) => n + run.input.length, 0);
  for (let first = true; planned < frames; first = false) {
    const length = Math.min(OPEN_FRAMES, frames - planned);
    const start = first ? null : anywhere(random.between(0, 9), anyLives(game.game, random));
    const name = first ? 'open play from reset' : 'open play from a random state';
    add(name, start, withPresses(game.game, random, played(length)));
    planned += length;
  }
  return runs;
}

// --- lives -------------------------------------------------------------------
//
// A game with lives ends, waits for its button and starts again (SPEC 4.3). None of it
// draws a number in a game without lives, so those games' plans are what they were.

/** Lives for open play: from one to all of them, drawn. Undefined in a game without. */
function anyLives(game: GameIr, random: Random): number | undefined {
  const most = game.scene.scores.find((score) => score.lives !== null)?.start;
  return most === undefined ? undefined : random.between(1, most);
}

/** One button's open play: up for a while, tapped, or held for a while. A CHOICE of mix. */
function presses(random: Random, frames: number): boolean[] {
  const buttons: boolean[] = [];
  while (buttons.length < frames) {
    const draw = random.between(1, 4);
    const [down, length] =
      draw <= 2
        ? [false, random.between(1, 40)]
        : draw === 3
          ? [true, random.between(1, 3)]
          : [true, random.between(10, 60)];
    for (let i = 0; i < length && buttons.length < frames; i += 1) buttons.push(down);
  }
  return buttons;
}

/** Both buttons pressed at random over some input, in a game whose end reads one. */
function withPresses(game: GameIr, random: Random, input: readonly Sticks[]): Sticks[] {
  if (game.runOut === null) return [...input];
  const [one, two] = [presses(random, input.length), presses(random, input.length)];
  return input.map(({ joystick1, joystick2 }, i) => ({
    joystick1: { ...joystick1, fire: one[i] ?? false },
    joystick2: { ...joystick2, fire: two[i] ?? false },
  }));
}

/**
 * Whether two things a `hits` rule names overlap where `state` has them, by the
 * interpreter's own pixels: what the emulator answers in `play`, for a planner with no ROM.
 */
export function ownOverlap(state: Interpreter): (a: string, b: string) => boolean {
  return (a, b) =>
    b === 'traffic' ? lanesTouching(state, state.game, state.rows) : touching(state, a, b);
}

/** One whole frame of the interpreter alone. */
function stepAlone(state: Interpreter, sticks: Sticks): void {
  state.beforePicture(sticks);
  state.afterPicture(ownOverlap(state));
}

/** Tries at losing a life: this many after one that did, and this many before giving up. */
const ENOUGH_TRIES = 8;
const MOST_TRIES = 200;
/** Frames a try lasts. A life in rally takes about 130, and a return and a miss 240. */
const TRY_FRAMES = 600;

/**
 * Input that takes a life from where `state` is, and steps `state` through it: the
 * shortest of some tries at open play. The last frame is the one the life goes in.
 */
function loseLife(state: Interpreter, played: (length: number) => Sticks[]): Sticks[] {
  const variable = state.game.runOut?.variable ?? '';
  const from = state.moment();
  const before = state.get(variable);
  let best: Sticks[] | null = null;
  for (let tries = 0; tries < (best ? ENOUGH_TRIES : MOST_TRIES); tries += 1) {
    state.goBack(from);
    const input = played(best ? best.length - 1 : TRY_FRAMES);
    const last = input.findIndex((sticks) => {
      stepAlone(state, sticks);
      return state.get(variable) < before;
    });
    if (last >= 0) best = input.slice(0, last + 1);
    if (best?.length === 1) break;
  }
  if (best === null) throw new Error(`no play took a life in ${MOST_TRIES} tries`);
  state.goBack(from);
  for (const sticks of best) stepAlone(state, sticks);
  return best;
}

/** Frames of play before the end, in an `Ending`. */
const LEAD = 3;

/** What is done around the end of a game. D is the button down, U is up, a frame each. */
interface Ending {
  readonly name: string;
  /** The button on the last frames played. The last of them is the one the game ends in. */
  readonly lead: string;
  /** And on every frame after. */
  readonly after: string;
  /** The other joystick's button over the same frames, `lead` first. Up when absent. */
  readonly other?: string;
  /** Both sticks' directions after the end: centred when absent. */
  readonly directions?: 'moving' | readonly (Direction | null)[];
  readonly restarts: 0 | 1;
}

const many = (button: 'D' | 'U', frames: number) => button.repeat(frames);

/**
 * From SPEC 4.3, item 4: what can be done with the button around the end. And item 6: a
 * direction held through the restart, then centred, then pressed again.
 */
const ENDINGS: readonly Ending[] = [
  { name: 'the button idle, then the earliest restart', lead: 'UUU', after: 'UDUUUU', restarts: 1 },
  { name: 'the button tapped on the last frame', lead: 'UUD', after: 'UDUUUU', restarts: 1 },
  {
    name: 'the button held through the end and the restart',
    lead: 'DDD',
    after: `${many('D', 6)}U${many('D', 6)}`,
    restarts: 1,
  },
  { name: 'the button never let go', lead: 'DDD', after: many('D', 12), restarts: 0 },
  {
    name: 'the button first pressed when it is over',
    lead: 'UUU',
    after: 'DDDUDUUU',
    restarts: 1,
  },
  {
    name: 'a long wait with the sticks moving',
    lead: 'DUU',
    after: `${many('U', 24)}DUUU`,
    directions: 'moving',
    restarts: 1,
  },
  {
    name: 'the other button',
    lead: 'UUU',
    after: 'UUUUUUUUDUUU',
    other: 'DDDUDUDDUDUUUU',
    restarts: 1,
  },
  {
    name: 'up held through the restart',
    lead: 'UUU',
    after: 'UUDUUUUUUU',
    directions: ['up', 'up', 'up', 'up', 'up', null, 'up', 'up', null, null],
    restarts: 1,
  },
  {
    // In every other end the other button is up when this one arms, or when it restarts.
    name: 'the other button held down throughout',
    lead: 'UUU',
    after: 'UUDUUUUU',
    other: many('D', LEAD + 8),
    restarts: 1,
  },
];

/** The first score in those runs. Each later one is one less. */
const FINAL_SCORE = 7;
/** Frames the button is held before the first whole game ends, and after each end. */
const HELD_BEFORE = 5;
const HELD_AFTER = 6;
/** Frames played after the second restart. */
const PLAYED_ON = 12;

/** The last frames of a game: the state before them, and the input that ends it. */
interface Close {
  readonly start: ReadonlyMap<string, number>;
  readonly lead: readonly Sticks[];
  /**
   * The variables the end leaves different from what they were declared. A restart that
   * forgets any other one cannot be told from one that does not.
   */
  readonly moved: ReadonlySet<string>;
}

/** What `input` does from `start` if it ends the game, cut to its last `LEAD` frames. */
function closeOf(
  { game, ledger }: Plannable,
  start: ReadonlyMap<string, number>,
  input: readonly Sticks[],
): Close | null {
  const state = new Interpreter(game, ledger.rows);
  for (const [name, value] of start) state.set(name, value);
  const moments: Moment[] = [];
  for (const sticks of input) {
    moments.push(state.moment());
    stepAlone(state, sticks);
    if (!state.isOver) continue;
    const from = Math.max(0, moments.length - LEAD);
    const moved = game.variables.filter(({ name, initial }) => state.get(name) !== initial);
    return {
      start: moments[from]?.values ?? start,
      lead: input.slice(from, moments.length),
      moved: new Set(moved.map(({ name }) => name)),
    };
  }
  return null;
}

/**
 * Ends of a game for the nine runs, by what they leave for the restart to put back: each
 * in turn the one that leaves most that none before it did. Taken from `first`, and from
 * every staged run that would end the game if it began on the last life.
 */
function closes(subject: Plannable, staged: readonly Run[], first: Close, count: number): Close[] {
  const variable = subject.game.runOut?.variable ?? '';
  const found = [first];
  for (const { start, input } of staged) {
    if (!start) continue;
    const close = closeOf(subject, new Map(start).set(variable, 1), input);
    if (close) found.push(close);
  }

  const left = new Set(found.flatMap(({ moved }) => [...moved]));
  return Array.from({ length: count }, () => {
    const news = ({ moved }: Close) => [...moved].filter((name) => left.has(name)).length;
    const best = found.reduce((a, b) => (news(b) > news(a) ? b : a), first);
    for (const name of best.moved) left.delete(name);
    return best;
  });
}

/**
 * The runs a game with lives has and no other does: its last life lost with the button in
 * each state, from `LEAD` frames before; and two whole games from reset, the button held
 * through the first end, and from the first restart through the second end, and both
 * started again. `played` is open play for this game.
 *
 * Each is stepped with the interpreter alone first, and throws if the game did not end and
 * start again as it was staged to. What it did is the run's `must`.
 */
function endings(
  subject: Plannable,
  staged: readonly Run[],
  played: (length: number) => Sticks[],
  from: Pick<Run, 'seed' | 'budget'>,
): Run[] {
  const { game, ledger } = subject;
  const { runOut } = game;
  if (runOut === null) return [];
  const press = (sticks: Sticks, mine: boolean, other = false): Sticks => {
    const [one, two] = runOut.control === 'joystick1' ? [mine, other] : [other, mine];
    return {
      joystick1: { ...sticks.joystick1, fire: one },
      joystick2: { ...sticks.joystick2, fire: two },
    };
  };
  const idle: Sticks = { joystick1: IDLE, joystick2: IDLE };
  /** From reset, as `play` has it when the first frame is compared. */
  const reset = () => {
    const state = new Interpreter(game, ledger.rows);
    stepAlone(state, idle);
    return state;
  };
  const run = (
    name: string,
    start: Run['start'],
    input: readonly Sticks[],
    wanted: GamesEnded,
  ): Run => {
    const state = start ? new Interpreter(game, ledger.rows) : reset();
    for (const [variable, value] of start ?? []) state.set(variable, value);
    for (const sticks of input) stepAlone(state, sticks);
    const must = gamesEnded(state.events);
    if (must.over < wanted.over || must.restarted !== wanted.restarted) {
      const { over, restarted } = must;
      throw new Error(`"${name}" ended ${over} games and started ${restarted} again`);
    }
    return { name, ...from, start, input, must };
  };

  // The last life lost in open play from reset, for the ends no staged run has.
  const state = reset();
  state.set(runOut.variable, 1);
  const { values } = state.moment();
  const first = closeOf(subject, values, loseLife(state, played));
  if (first === null) throw new Error('the last life went and the game went on');
  const chosen = closes(subject, staged, first, ENDINGS.length);

  const runs = ENDINGS.map((ending, k) => {
    const { name, lead: buttons, after, other = '', directions, restarts } = ending;
    const close = chosen[k] ?? first;
    const { lead } = close;
    // Points on the board, so that a restart has something to clear.
    const start = new Map(close.start);
    game.scene.scores.forEach((counter, i) => {
      stageCounter(start, counter, (FINAL_SCORE + 10 - (i % 10)) % 10, 1);
    });
    const mine = [...buttons.slice(-lead.length), ...after];
    const others = [...other.slice(LEAD - lead.length)];
    const moving = directions === 'moving' ? played(after.length) : [];
    const sticks = [...after].map((_, i): Sticks => {
      if (directions === undefined) return idle;
      if (directions === 'moving') return moving[i] ?? idle;
      const stick = push(directions[i] ?? null);
      return { joystick1: stick, joystick2: stick };
    });
    const input = [...lead, ...sticks].map((s, i) => press(s, mine[i] === 'D', others[i] === 'D'));
    return run(`the game ends: ${name}`, start, input, { over: 1, restarted: restarts });
  });

  const whole = reset();
  const input: Sticks[] = [];
  /** Plays until the game is over, the button down on the last `down` frames of it. */
  const loseAll = (down: number) => {
    const frames: Sticks[] = [];
    while (!whole.isOver) frames.push(...loseLife(whole, played));
    input.push(...frames.map((s, i) => press(s, i >= frames.length - down)));
  };
  /** Held on into the game over, let go, and pressed again. */
  const again = () => {
    for (const button of `${many('D', HELD_AFTER)}UUD`) {
      const sticks = press(idle, button === 'D');
      stepAlone(whole, sticks);
      input.push(sticks);
    }
    if (whole.isOver) throw new Error('the next game did not start');
  };
  loseAll(HELD_BEFORE);
  again();
  loseAll(Number.POSITIVE_INFINITY);
  again();
  input.push(...played(PLAYED_ON));
  runs.push(run('two whole games from reset', null, input, { over: 2, restarted: 2 }));
  return runs;
}

// --- sound -------------------------------------------------------------------

/** A run as `play` steps it, frame 1 included, by the interpreter alone. */
function begun({ game, ledger }: Plannable, { powerOn, start }: Run): Interpreter {
  const idle: Sticks = { joystick1: IDLE, joystick2: IDLE };
  const state = new Interpreter(game, ledger.rows);
  stepAlone(state, powerOn ?? idle);
  for (const [name, value] of start ?? []) state.set(name, value);
  return state;
}

/** What to do with both sticks while a sound plays out, frame by frame, the first tried first. */
const WAITS: readonly ((frame: number) => Partial<Stick>)[] = [
  () => ({}),
  // A hop needs the stick let go first, so: walk. Down a road is back to where nothing drives.
  (frame) => ({ down: frame % 2 === 1 }),
  (frame) => ({ up: frame % 2 === 1 }),
  () => ({ down: true }),
  () => ({ up: true }),
];

/**
 * For each sound, a run that hears all of it and the frame after: a planned run up to the frame
 * that starts it, and then a wait until it is over. The other runs are mostly shorter than a
 * sound is, and a wrong end is a fault to look for. Nobody touches anything while it plays,
 * unless it is cut off that way from every run there is.
 *
 * None for a sound that is cut off all the same, or that no planned run plays: `unheardSounds`
 * names it. It draws no number, and a game with no sound has the plan it had.
 */
function heardOut(
  subject: Plannable,
  planned: readonly Run[],
  from: Pick<Run, 'seed' | 'budget'>,
): Run[] {
  return subject.game.sounds.flatMap(({ name, lines }) => {
    const length = lines.reduce((n, line) => n + line.frames, 0);
    const count = (state: Interpreter, what: string) => state.events.get(`${what}: ${name}`) ?? 0;
    const starts = planned.flatMap((run) => {
      const state = begun(subject, run);
      const before = count(state, 'played');
      const at = run.input.findIndex((sticks) => {
        stepAlone(state, sticks);
        return count(state, 'played') > before;
      });
      return at < 0 ? [] : [{ run, at, state, moment: state.moment() }];
    });
    for (const wait of WAITS) {
      const after = Array.from({ length }, (_, frame): Sticks => {
        const stick = { ...IDLE, ...wait(frame) };
        return { joystick1: stick, joystick2: stick };
      });
      for (const { run, at, state, moment } of starts) {
        state.goBack(moment);
        const [played, finished] = [count(state, 'played'), count(state, 'finished')];
        for (const sticks of after) stepAlone(state, sticks);
        // One of these frames finishes it, unless something cut it off or it started again.
        if (count(state, 'finished') === finished || count(state, 'played') > played) continue;
        const { start, powerOn } = run;
        const input = [...run.input.slice(0, at + 1), ...after];
        return { name: `"${name}" to its end`, ...from, start, input, ...(powerOn && { powerOn }) };
      }
    }
    return [];
  });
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

// --- lanes -------------------------------------------------------------------
//
// A lanes game is played by hops, and a hop is a press and a release: a direction
// held for a long run is one hop, not a walk (lane-crossing design, row F of "The
// work, in phases"). So its plan is made of presses, from lane crossing phase F's
// plan, "Input plans: how a plan says one hop".

/** A stretch of open play, with what kind of thing the player was doing. */
export interface Segment {
  readonly kind: 'hop' | 'rest' | 'hold' | 'roll';
  readonly sticks: readonly Stick[];
}

/** The eight positions that press something. */
const PRESSED = POSITIONS.filter((p) => p.up || p.down || p.left || p.right);
/** A hop's positions: up, up-left and up-right twice as often, so open play gets across. */
const HOP_PRESSES = [...PRESSED, ...PRESSED.filter((p) => p.up)];

const repeated = (stick: Stick, frames: number): Stick[] =>
  Array.from({ length: frames }, () => stick);

/**
 * Open play for a game of hops: `frames` frames of segments, the last cut short if
 * need be. The mix is a CHOICE, not a measurement (the plan's table): out of 10, a
 * hop 6 (a press of 1-6 frames, then 1-6 centred), a rest 2 (1-60 centred), a long
 * hold 1 (20-170 frames, one hop), and a roll 1 (two different presses of 1-6 frames
 * each with no centred frame between, so the second never hops, then 1-6 centred).
 */
export function taps(random: Random, frames: number): Segment[] {
  const segments: Segment[] = [];
  let total = 0;
  while (total < frames) {
    const draw = random.between(1, 10);
    let segment: Segment;
    if (draw <= 6) {
      const press = random.pick(HOP_PRESSES);
      const sticks = [
        ...repeated(press, random.between(1, 6)),
        ...repeated(IDLE, random.between(1, 6)),
      ];
      segment = { kind: 'hop', sticks };
    } else if (draw <= 8) {
      segment = { kind: 'rest', sticks: repeated(IDLE, random.between(1, 60)) };
    } else if (draw === 9) {
      segment = { kind: 'hold', sticks: repeated(random.pick(PRESSED), random.between(20, 170)) };
    } else {
      const first = random.pick(PRESSED);
      const second = random.pick(PRESSED.filter((p) => p !== first));
      const sticks = [
        ...repeated(first, random.between(1, 6)),
        ...repeated(second, random.between(1, 6)),
        ...repeated(IDLE, random.between(1, 6)),
      ];
      segment = { kind: 'roll', sticks };
    }
    const room = frames - total;
    const sticks = segment.sticks.length > room ? segment.sticks.slice(0, room) : segment.sticks;
    segments.push({ kind: segment.kind, sticks });
    total += sticks.length;
  }
  return segments;
}

export function flatten(segments: readonly Segment[]): Stick[] {
  return segments.flatMap(({ sticks }) => sticks);
}

/** The frames of a lanes stage: the plan's table, last column. */
const WRAP_FRAMES = 6;
const GATE_PRESS = 2;
const GATE_RELEASE = 2;
const POWER_ON_HOLD = 10;
const STAGE_FRAMES = 6;
const ARRIVING_FRAMES = 8;
const RESQUASH_FRAMES = 12;
const HOLDING_UP = 30;
const HOLDING_FRAMES = 40;
/** SPEC 4.4: a left hop from x below 8, or a right hop from x above 141, moves nothing. */
const LEFT_BOUNDS = [0, 7, 8] as const;
const RIGHT_BOUNDS = [141, 142, 149] as const;
/** Design: "Left and right move 8 pixels, within x 0 to 149". */
const CROSSER_X_MAX = 149;
const HOP_PIXELS = 8;
/** Traffic x is 0 to 159 (design). */
const TRAFFIC_XS = 160;
/** The gate's lane in the middle, as the plan's table gives it for the surface. */
const GATE_MIDDLE = 5;
/** A car "1 to 3 steps short" of the crosser (the plan's table). */
const STEPS_SHORT = [1, 2, 3] as const;
const HOLDS: readonly (readonly Direction[])[] = [
  ['up'],
  ['down'],
  ['left'],
  ['right'],
  ['up', 'right'],
  ['up', 'left'],
];

/** The interpreter alone from `start`, the overlap from its own pixels: no ROM. */
function simulateLanes(
  game: GameIr,
  rows: readonly LedgerRow[],
  start: ReadonlyMap<string, number>,
  input: readonly Sticks[],
): { hits: number[]; touching: boolean[]; state: Interpreter } {
  const state = new Interpreter(game, rows);
  for (const [name, value] of start) state.set(name, value);
  const hits: number[] = [];
  const touching: boolean[] = [];
  const crosser = game.scene.lanes?.crosser.name ?? '';
  const fired = `fired: ${crosser} hits traffic`;
  input.forEach((sticks, frame) => {
    const before = state.events.get(fired) ?? 0;
    state.beforePicture(sticks);
    const now = lanesTouching(state, game, rows);
    touching.push(now);
    state.afterPicture(() => now);
    if ((state.events.get(fired) ?? 0) > before) hits.push(frame);
  });
  return { hits, touching, state };
}

/**
 * Runs for a lanes game: the staged stages of the plan's table first, in its order,
 * then open play of `taps` on the hop's stick. Every staged start sets every variable,
 * because `play` has played frame 1 before it stages. Stages that need a hop, a car
 * or a returning hit rule are left out of a game that has none, and only then.
 */
export function planLanes(subject: Plannable, seed: number, frames: number): Run[] {
  const { game } = subject;
  const { rows } = subject.ledger;
  const block = game.scene.lanes;
  if (block === null) throw new Error('planLanes needs a game with a lanes block');
  const random = new Random(seed);
  const runs: Run[] = [];
  const { crosser, lanes } = block;
  const { state } = crosser;
  const last = lanes.length - 1;
  const hopRule = game.everyFrame.actions.find((a): a is HopRule => a.kind === 'hop');
  const control = hopRule?.control === 'joystick2' ? 'joystick2' : 'joystick1';
  const hitRule = game.collisions.find((c) => c.a === crosser.name && c.b === 'traffic');
  /** Whether anything moves the cars. Without it no car wraps or arrives. */
  const moving = game.everyFrame.actions.some((a) => a.kind === 'traffic');
  const returns = hitRule?.actions.some((a) => a.kind === 'return') ?? false;
  /**
   * Whether the game goes on after a hit, when a run starts with every life. Where it
   * does not, nothing that needs a second frame of play after a hit can be staged.
   */
  const taken = hitRule?.actions.filter((a) => a.kind === 'loseLife').length ?? 0;
  const goesOn = taken === 0 || stagedLives(game, 0) > taken;
  const on = (stick: Stick): Sticks =>
    control === 'joystick1'
      ? { joystick1: stick, joystick2: IDLE }
      : { joystick1: IDLE, joystick2: stick };
  const add = (name: string, start: Run['start'], input: readonly Stick[], powerOn?: Stick) => {
    const run: Run = { name, seed, budget: frames, start, input: input.map(on) };
    runs.push(powerOn ? { ...run, powerOn: on(powerOn) } : run);
  };
  const laneName = (index: number) => lanes[index]?.name ?? `lane ${index}`;
  const trafficLanes = lanes.flatMap((lane) =>
    lane.traffic ? [{ ...lane, traffic: lane.traffic }] : [],
  );

  /**
   * Every variable, the scores from `first` down (so a digit drawn for the wrong one shows),
   * and the lives of the k-th stage.
   */
  const staged = (
    first: number,
    values: Readonly<Record<string, number>>,
    k = 0,
    lives = stagedLives(game, k),
  ) => {
    const start = new Map(game.variables.map(({ name, initial }) => [name, initial]));
    start.set(state.held, 0);
    game.scene.scores.forEach((counter, i) => {
      stageCounter(start, counter, (first + 10 - (i % 10)) % 10, lives);
    });
    for (const [name, value] of Object.entries(values)) {
      if (!start.has(name)) throw new Error(`"${name}" is not a variable of this game`);
      start.set(name, value);
    }
    return start;
  };
  const score = (k: number) => FIRST_SCORES[k % FIRST_SCORES.length] ?? 9;
  const simulate = (start: ReadonlyMap<string, number>, input: readonly Stick[]) =>
    simulateLanes(game, rows, start, input.map(on));
  const centred = (n: number) => repeated(IDLE, n);
  const around = (from: number) =>
    Array.from({ length: TRAFFIC_XS }, (_, d) => (from + d) % TRAFFIC_XS);

  // Each traffic lane at the distinct values around its wrap.
  for (const { index, traffic } of moving ? trafficLanes : []) {
    const s = traffic.speed;
    const near =
      traffic.direction === 'right'
        ? [TRAFFIC_XS - s - 1, TRAFFIC_XS - s, TRAFFIC_XS - 1]
        : [s, s - 1, 0];
    [...new Set(near)].forEach((x, k) => {
      const start = staged(score(k), { [traffic.variable]: x }, k);
      add(`lane ${index} wrap from ${x}`, start, flatten(taps(random, WRAP_FRAMES)));
    });
  }

  if (hopRule) {
    // The hop bounds, in the starting lane, which has no traffic.
    const script = (d: Direction) => [...hop(d, 2, 2), ...hop(d, 1, 1), ...hop(d, 3, 3)];
    const bounds = [
      ...LEFT_BOUNDS.map((x) => [x, 'left'] as const),
      ...RIGHT_BOUNDS.map((x) => [x, 'right'] as const),
    ];
    bounds.forEach(([x, d], k) => {
      const start = staged(score(k), { [state.lane]: crosser.lane, [state.x]: x }, k);
      add(`${crosser.name} at x ${x} going ${d}`, start, script(d));
    });

    // The lane bounds.
    const laneBounds = [
      [0, 'up'],
      [1, 'up'],
      [last, 'down'],
      [last - 1, 'down'],
    ] as const;
    laneBounds
      .filter(([lane]) => lane >= 0 && lane <= last)
      .forEach(([lane, d], k) => {
        const start = staged(score(k), { [state.lane]: lane, [state.x]: crosser.x }, k);
        add(`${crosser.name} in lane ${lane} going ${d}`, start, script(d));
      });

    // The exhaustive gate: every combination of the four bits, opposite ones included,
    // from the top lane, the middle and the bottom with the stick released, and from
    // the middle with it held. Every car near enough to meet is staged clear.
    const middle = GATE_MIDDLE > 0 && GATE_MIDDLE < last ? GATE_MIDDLE : Math.floor(last / 2);
    const gateStarts = [
      [0, 0],
      [middle, 0],
      [last, 0],
      [middle, 1],
    ] as const;
    let k = 0;
    for (const [lane, held] of gateStarts) {
      const clear: Record<string, number> = {};
      for (const near of [lane - 1, lane, lane + 1]) {
        const traffic = lanes[near]?.traffic;
        if (!traffic) continue;
        const xs = [crosser.x - HOP_PIXELS, crosser.x, crosser.x + HOP_PIXELS].filter(
          (x) => x >= 0 && x <= CROSSER_X_MAX,
        );
        const x = around(traffic.x).find((car) =>
          xs.every((at) => {
            const start = staged(0, { [state.lane]: near, [state.x]: at, [traffic.variable]: car });
            const check = new Interpreter(game, rows);
            for (const [name, value] of start) check.set(name, value);
            if (lanesTouching(check, game, rows)) return false;
            for (let frame = 0; frame < GATE_PRESS + GATE_RELEASE; frame += 1) {
              check.beforePicture(on(IDLE));
              if (lanesTouching(check, game, rows)) return false;
            }
            return true;
          }),
        );
        if (x === undefined) throw new Error(`no car x in lane ${near} clear of the gate`);
        clear[traffic.variable] = x;
      }
      for (let mask = 0; mask < 16; mask += 1) {
        const pressed = (['up', 'down', 'left', 'right'] as const).filter(
          (_, bit) => mask & (1 << bit),
        );
        const stick = push(...pressed);
        const values = {
          ...clear,
          [state.lane]: lane,
          [state.x]: crosser.x,
          [state.held]: held,
        };
        const start = staged(score(k), values, k);
        const input = [...repeated(stick, GATE_PRESS), ...centred(GATE_RELEASE)];
        if (simulate(start, input).hits.length > 0) {
          throw new Error(`the gate run from lane ${lane} with ${pressed.join('+')} is hit`);
        }
        const bits = pressed.length > 0 ? pressed.join('+') : 'none';
        add(`gate ${bits} from lane ${lane} held ${held}`, start, input);
        k += 1;
      }
    }

    // A stick held from power-on, then released, then pressed again.
    for (const held of HOLDS) {
      const stick = push(...held);
      const input = [
        ...repeated(stick, POWER_ON_HOLD),
        ...centred(2),
        ...repeated(stick, 2),
        ...centred(2),
      ];
      add(`power-on hold ${held.join('+')}`, null, input, stick);
    }

    // Hit by hopping in: onto each copy from below, and onto the first from above.
    k = 0;
    for (const { index, traffic } of hitRule ? trafficLanes : []) {
      const ways = [
        ...Array.from({ length: traffic.copies }, (_, copy) => ['up', index + 1, copy] as const),
        ['down', index - 1, 0] as const,
      ];
      for (const [d, from, copy] of ways) {
        if (from < 0 || from > last) continue;
        const base = staged(score(k), { [state.lane]: from }, k);
        // Where the copy is after this frame's traffic step, the interpreter's own.
        const ahead = new Interpreter(game, rows);
        for (const [name, value] of base) ahead.set(name, value);
        ahead.beforePicture(on(IDLE));
        const pixel =
          copyStarts(ahead.get(traffic.variable), traffic.copies, traffic.spacing)[copy] ?? 0;
        const input = [...hop(d), ...centred(STAGE_FRAMES - 2)];
        const distance = (x: number) => {
          const apart = Math.abs(x + PLAYER_DRAW_OFFSET - pixel) % TRAFFIC_XS;
          return Math.min(apart, TRAFFIC_XS - apart);
        };
        const xs = Array.from({ length: CROSSER_X_MAX + 1 }, (_, x) => x).sort(
          (p, q) => distance(p) - distance(q) || p - q,
        );
        const x = xs.find((at) => {
          const start = new Map(base).set(state.x, at);
          return simulate(start, input).hits.join() === '0';
        });
        if (x === undefined) throw new Error(`no x hops ${d} onto lane ${index}'s copy ${copy}`);
        add(`hop ${d} into lane ${index} copy ${copy}`, new Map(base).set(state.x, x), input);
        k += 1;
      }
    }
  }

  // Hit by a car arriving, 1 to 3 steps short of the crosser standing in its lane.
  (moving && hitRule ? trafficLanes : []).forEach(({ index, traffic }, k) => {
    const input = centred(ARRIVING_FRAMES);
    const steps = random.between(1, STEPS_SHORT.length);
    const order = [steps, ...STEPS_SHORT.filter((s) => s !== steps)];
    const at = (car: number) =>
      staged(score(k), { [state.lane]: index, [state.x]: crosser.x, [traffic.variable]: car }, k);
    for (const short of order) {
      const car = around(traffic.x).find((x) => {
        const { hits, touching } = simulate(at(x), input);
        const before = new Interpreter(game, rows);
        for (const [name, value] of at(x)) before.set(name, value);
        return (
          !lanesTouching(before, game, rows) &&
          hits[0] === short - 1 &&
          touching[short - 2] !== true
        );
      });
      if (car === undefined) continue;
      add(`lane ${index} car arriving`, at(car), input);
      return;
    }
    throw new Error(`no car in lane ${index} arrives at the crosser`);
  });

  // The re-squash (the plan's semantics 7), and the same with the stick held through it.
  const above = lanes[crosser.lane - 1]?.traffic;
  if (hopRule && moving && returns && goesOn && above) {
    const steps = random.between(1, STEPS_SHORT.length);
    const order = [steps, ...STEPS_SHORT.filter((s) => s !== steps)];
    const at = (car: number, held: number) =>
      staged(score(0), {
        [state.lane]: crosser.lane - 1,
        [state.x]: crosser.x,
        [state.held]: held,
        [above.variable]: car,
      });
    const input = (short: number) => [
      ...centred(short),
      ...hop('up'),
      ...centred(RESQUASH_FRAMES - short - 2),
    ];
    let found: readonly [number, number] | undefined;
    for (const short of order) {
      const car = around(above.x).find(
        (x) => simulate(at(x, 0), input(short)).hits.join() === `${short - 1},${short}`,
      );
      if (car !== undefined) {
        found = [car, short];
        break;
      }
    }
    if (!found) throw new Error('no car re-squashes the crosser');
    const [car, short] = found;
    add('re-squash', at(car, 0), input(short));
    const holding = [
      ...repeated(push('up'), HOLDING_UP),
      ...centred(4),
      ...hop('up'),
      ...centred(HOLDING_FRAMES - HOLDING_UP - 4 - 2),
    ];
    add('holding through a squash', at(car, 1), holding);
  }

  if (hopRule) {
    // Each lane a `reaches` rule is about: hopped into from below and above, and
    // hopped across inside it, which must not fire.
    const reached = [...new Set(game.reaches.map((rule) => rule.lane))];
    let k = 0;
    const towards = (into: number, from: number, d: Direction) => {
      if (from < 0 || from > last) return;
      const start = staged(score(k), { [state.lane]: from, [state.x]: crosser.x }, k);
      add(`reach ${laneName(into)} from lane ${from}`, start, [
        ...hop(d),
        ...centred(STAGE_FRAMES - 2),
      ]);
      k += 1;
    };
    for (const lane of reached) {
      towards(lane, lane + 1, 'up');
      towards(lane, lane - 1, 'down');
      const d = crosser.x + HOP_PIXELS <= CROSSER_X_MAX ? 'right' : 'left';
      const start = staged(score(k), { [state.lane]: lane, [state.x]: crosser.x }, k);
      add(`in ${laneName(lane)} going ${d}`, start, [...hop(d), ...centred(STAGE_FRAMES - 2)]);
      k += 1;
    }

    // One car into another: only where a hit does not return the crosser, so that
    // the contact goes on (design, "`frog hits traffic`": one contact while it touches
    // any car).
    if (hitRule && !returns && goesOn) {
      for (const { index, traffic } of trafficLanes) {
        const below = lanes[index + 1]?.traffic;
        if (!below) continue;
        const input = [...centred(1), ...hop('up'), ...centred(STAGE_FRAMES - 3)];
        const at = (low: number, high: number) =>
          staged(score(index), {
            [state.lane]: index + 1,
            [state.x]: crosser.x,
            [below.variable]: low,
            [traffic.variable]: high,
          });
        const low = around(below.x).find((x) => simulate(at(x, traffic.x), centred(1)).touching[0]);
        if (low === undefined) throw new Error(`no car in lane ${index + 1} meets the crosser`);
        const high = around(traffic.x).find((x) => {
          const { touching, hits } = simulate(at(low, x), input);
          return touching[0] === true && touching[1] === true && hits.join() === '0';
        });
        if (high === undefined) throw new Error(`no car in lane ${index} meets the crosser's hop`);
        add(`from a car into lane ${index}`, at(low, high), input);
      }
    }
  }

  /** Open play: hops on the hop's stick, and the other stick doing anything. */
  const played = (length: number): Sticks[] => {
    const hops = flatten(taps(random, length));
    const other = holds(random, length);
    return hops.map((stick, i) =>
      control === 'joystick1'
        ? { joystick1: stick, joystick2: other[i] ?? IDLE }
        : { joystick1: other[i] ?? IDLE, joystick2: stick },
    );
  };
  runs.push(...endings(subject, runs, played, { seed, budget: frames }));
  runs.push(...heardOut(subject, runs, { seed, budget: frames }));

  // Open play: from reset, then from random states anywhere within bounds.
  let planned = runs.reduce((n, run) => n + run.input.length, 0);
  for (let first = true; planned < frames; first = false) {
    const length = Math.min(OPEN_FRAMES, frames - planned);
    let start: Map<string, number> | null = null;
    if (!first) {
      const values: Record<string, number> = {};
      for (const { traffic } of trafficLanes)
        values[traffic.variable] = random.between(0, TRAFFIC_XS - 1);
      values[state.lane] = random.between(0, last);
      values[state.x] = random.between(0, CROSSER_X_MAX);
      values[state.held] = random.between(0, 1);
      start = staged(random.between(0, 9), values, 0, anyLives(game, random));
    }
    const input = withPresses(game, random, played(length));
    const name = first ? 'open play from reset' : 'open play from a random state';
    runs.push({ name, seed, budget: frames, start, input });
    planned += length;
  }
  return runs;
}
