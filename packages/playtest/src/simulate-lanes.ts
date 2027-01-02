/**
 * A simulated player for a game with one player and a `lanes` block: it plays the real
 * ROM through its joystick, from power-on to the game over.
 *
 * The questions, in the words the user approved on 2026-12-20: "a better simulated player
 * completes a larger share of its attempts, and one who never moves scores nothing. An
 * attempt ends in a crossing or a squash." docs/superpowers/specs/2026-12-19-lane-crossing-design.md,
 * "When it counts as working".
 *
 * THE SKILLS ARE GUESSES, as in `simulate.ts`, and so is everything else here about how a
 * person plays: `PAUSE`, and that a delay is spent as a late press. Both were written down
 * before the first run on `examples/frog-crossing`.
 *
 * The player knows the lanes, and each car's width, speed, way and copies, as somebody
 * would after watching. It reads where each car is, its own lane and its own column. It
 * does not know whether the game counts its stick as held or its frog as touched.
 */

import type { GameIr, RuleAction } from '@player1dsl/compiler';
import { Machine } from '@player1dsl/emulator';
import { PLAYER_DRAW_OFFSET, SCREEN_WIDTH } from './geometry.ts';
import { controls, Random } from './input.ts';
import { type Direction, IDLE, type Stick, type Sticks } from './interpreter.ts';
import { carSpans } from './lanes-geometry.ts';
import { FRAME_LINES } from './observe.ts';
import { type Subject, slotsOf, valueIn } from './play.ts';
import type { Skill, Verdict } from './simulate.ts';
import { type Block, type Difference, type Estimate, estimate } from './statistics.ts';

/**
 * Frames from one hop to the next, at the least. A GUESS: a quarter of a second, which is
 * about what it takes to see that the frog has landed, and about four taps of a stick a
 * second. Every skill has the same, so that what tells them apart is their delay and
 * their error.
 */
export const PAUSE = 15;

/**
 * Every car is back where it began after this many frames: 160 pixels round, at 1, 2 or 3
 * of them a frame.
 */
const TRAFFIC_COMES_ROUND = 160;

/** A sideways hop's pixels, and the last columns it can start from (SPEC 4.4). */
const HOP_PIXELS = 8;
const LEFT_HOP_FROM = 8;
const RIGHT_HOP_UNTIL = 141;

const SCORE_MODULUS = 10;

/** One lane as the player knows it. */
interface RoadLane {
  readonly name: string;
  /** Its cars, or null where there are none, or none that matter: see `roadOf`. */
  readonly cars: {
    /** The state that holds where they are. */
    readonly variable: string;
    /** Pixels a frame, less than 0 to the left. */
    readonly step: number;
    /** Whether a car at `i` pixels right of the frog, round the screen, covers a column of it. */
    readonly meets: readonly boolean[];
  } | null;
}

/** What is needed of a game to play it, and to count what happened. */
export interface Road {
  readonly stick: 'joystick1' | 'joystick2';
  /** The state that holds the crosser's lane and column. */
  readonly lane: string;
  readonly x: string;
  readonly lanes: readonly RoadLane[];
  readonly goal: number;
  /** The state a crossing changes, and nothing else does. */
  readonly score: string;
  readonly lives: string;
}

type Found = Omit<Road, 'lanes'>;

/** The road's rules, or why these players cannot play this game, in its author's words. */
function findRoad(game: GameIr): Found | string {
  const { runOut } = game;
  const block = game.scene.lanes;
  if (block === null) return 'it has no `lanes` block, and all they know is how to cross a road';
  const { crosser } = block;
  const nameOf = (lane: number) => block.lanes[lane]?.name ?? `lane ${lane}`;
  const hop = game.everyFrame.actions.find((a) => a.kind === 'hop');
  if (!hop || (hop.control !== 'joystick1' && hop.control !== 'joystick2')) {
    return `no joystick moves "${crosser.name}": there is no "${crosser.name} hops with joystick1"`;
  }
  if (runOut === null) return 'its games never end: it has no `lives` to run out of';

  const squash = game.collisions.find(({ a, b }) => a === crosser.name && b === 'traffic');
  const squashed = `"when ${crosser.name} hits traffic"`;
  const takes = (actions: readonly RuleAction[]) => actions.some((a) => a.kind === 'loseLife');
  const returns = (actions: readonly RuleAction[]) => actions.some((a) => a.kind === 'return');
  if (!squash || !takes(squash.actions))
    return `the traffic costs no life: no ${squashed} takes one`;
  const others = [...game.collisions, ...game.touches, ...game.reaches].filter((r) => r !== squash);
  if (others.some(({ actions }) => takes(actions))) {
    return `a life is lost in another way than ${squashed}, and an attempt ends in a crossing or a squash`;
  }
  const back = `"${crosser.name} returns to ${nameOf(crosser.lane)}"`;
  if (!returns(squash.actions)) {
    return `a squash is not the end of an attempt: ${squashed} has no ${back}`;
  }

  const changed = (actions: readonly RuleAction[]) =>
    actions.flatMap((a) => (a.kind === 'add' || a.kind === 'assign' ? [a.variable] : []));
  const scores = new Set(
    game.scene.scores.flatMap(({ name, lives }) => (lives ? [] : [`${name}_score`])),
  );
  const scoring = game.reaches.filter(({ actions }) => changed(actions).some((v) => scores.has(v)));
  const goals = [...new Set(scoring.map(({ lane }) => lane))];
  const [goal] = goals;
  if (goal === undefined) {
    return `nobody can score by crossing: no "when ${crosser.name} reaches LANE" adds to a score`;
  }
  if (goals.length > 1) {
    return `it has more than one goal: ${goals.map((g) => `"${nameOf(g)}"`).join(' and ')} both score`;
  }
  if (goal >= crosser.lane) {
    return `"${nameOf(goal)}" is not above "${nameOf(crosser.lane)}", and these players cross upwards`;
  }
  const arriving = game.reaches.filter(({ lane }) => lane === goal).flatMap((r) => r.actions);
  const reached = `"when ${crosser.name} reaches ${nameOf(goal)}"`;
  if (!returns(arriving))
    return `a crossing is not the end of an attempt: ${reached} has no ${back}`;
  // A crossing is seen in a one-digit score, so it has to move that score, whatever it
  // was, and nothing else may.
  const elsewhere = new Set(
    [
      game.everyFrame,
      ...game.collisions,
      ...game.touches,
      ...game.reaches.filter((r) => r.lane !== goal),
    ].flatMap(({ actions }) => changed(actions)),
  );
  const score = [...scores].find((variable) => {
    const own = arriving.filter((a) => changed([a]).includes(variable));
    const sum = own.reduce((total, a) => total + (a.kind === 'add' ? a.amount : Number.NaN), 0);
    return !elsewhere.has(variable) && sum % SCORE_MODULUS > 0;
  });
  if (score === undefined) {
    return `a crossing cannot be told from the score: ${reached} has to add to one that no other rule changes`;
  }
  const { lane, x } = crosser.state;
  return { stick: hop.control, lane, x, goal, score, lives: runOut.variable };
}

/** Why these players cannot play this game, or null if they can. */
export function whyNotRoad(game: GameIr): string | null {
  const found = findRoad(game);
  return typeof found === 'string' ? found : null;
}

export function roadOf(game: GameIr): Road {
  const found = findRoad(game);
  const block = game.scene.lanes;
  if (typeof found === 'string' || block === null) throw new Error(`nobody can play: ${found}`);
  const frog = game.sprites.find(({ name }) => name === block.crosser.sprite);
  if (!frog) throw new Error(`no sprite "${block.crosser.sprite}" in the IR`);
  // Every column the frog has a pixel in on any row, from its x: as `carSpans` has a car's.
  const columns = Array.from({ length: frog.width }, (_, i) => i).filter((i) =>
    frog.rows.some((row) => (row & (1 << (frog.width - 1 - i))) !== 0),
  );
  const moves = game.everyFrame.actions.some((a) => a.kind === 'traffic');
  const lanes = block.lanes.map(({ index, name, traffic }) => {
    const known = { name: name ?? `lane ${index}`, cars: null };
    // The goal cannot hurt: reaching it takes the frog back before the picture.
    if (traffic === null || index === found.goal) return known;
    const meets = Array.from({ length: SCREEN_WIDTH }, (_, right) => {
      const lit = new Set(carSpans(game, { get: () => right }, index));
      return columns.some((column) => lit.has((column + PLAYER_DRAW_OFFSET) % SCREEN_WIDTH));
    });
    const speed = moves ? traffic.speed : 0;
    const step = traffic.direction === 'right' ? speed : -speed;
    return { ...known, cars: { variable: traffic.variable, step, meets } };
  });
  return { ...found, lanes };
}

const round = (x: number) => ((x % SCREEN_WIDTH) + SCREEN_WIDTH) % SCREEN_WIDTH;

/** One player, for one game. Exported for its tests. */
export class RoadPlayer {
  /** Frames before it may decide again: first its wait, then what is left of its pause. */
  private rest: number;
  /** How far out it is about the cars of the lane above, its own and the one below. */
  private errors: readonly number[] = [];
  /** A hop it has decided on, and the frames before its hand does it. */
  private due: { readonly way: Direction; late: number } | null = null;
  private hopped = false;
  private at: { readonly lane: number; readonly x: number } | null = null;

  constructor(
    private readonly road: Road,
    private readonly skill: Skill,
    private readonly random: Random,
  ) {
    // Every game starts with the same traffic, so a player with no luck in it would play
    // one game again and again.
    this.rest = random.between(0, TRAFFIC_COMES_ROUND - 1);
  }

  /** What it does with its stick for the next frame, from what there is to see now. */
  hold(see: (variable: string) => number): Stick {
    const lane = see(this.road.lane);
    const x = see(this.road.x);
    if (this.hopped || this.at?.lane !== lane || this.at.x !== x) {
      // It has hopped, or was taken back to the start. A hop it had decided on was for the
      // place it has left, and goes with it.
      this.errors = [0, 1, 2].map(() => this.random.between(-this.skill.error, this.skill.error));
      this.due = null;
    }
    this.hopped = false;
    this.at = { lane, x };
    if (this.rest > 0) {
      this.rest -= 1;
      return IDLE;
    }
    if (this.due === null) {
      const way = this.choose(see, lane, x);
      if (way === null) return IDLE;
      this.due = { way, late: this.random.between(0, this.skill.delay) };
    }
    // It has made up its mind, and looks no more until its hand has moved.
    if (this.due.late > 0) {
      this.due.late -= 1;
      return IDLE;
    }
    const { way } = this.due;
    this.hopped = true;
    this.rest = PAUSE - 1;
    return { ...IDLE, [way]: true };
  }

  /** The first that looks clear of: up, staying, down, left and right. Null is to stay. */
  private choose(see: (variable: string) => number, lane: number, x: number): Direction | null {
    const clear = (by: -1 | 0 | 1, column: number) => {
      const cars = this.road.lanes[lane + by]?.cars;
      if (!cars) return true;
      const at = see(cars.variable) + (this.errors[1 + by] ?? 0);
      // The next frame moves the cars before it draws the frog, so the first is 1 ahead.
      // The last is the one before it could hop again.
      for (let ahead = 1; ahead <= PAUSE; ahead += 1) {
        if (cars.meets[round(at + ahead * cars.step - column)]) return false;
      }
      return true;
    };
    if (lane > 0 && clear(-1, x)) return 'up';
    if (clear(0, x)) return null;
    // A hop off the road or the screen moves nothing, so it is no way out.
    if (lane < this.road.lanes.length - 1 && clear(1, x)) return 'down';
    if (x >= LEFT_HOP_FROM && clear(0, x - HOP_PIXELS)) return 'left';
    if (x <= RIGHT_HOP_UNTIL && clear(0, x + HOP_PIXELS)) return 'right';
    return null;
  }
}

/** One game to play. */
export interface RoadFixture {
  /** Or null for one who never moves. */
  readonly skill: Skill | null;
  readonly seed: number;
  /** Play until the game is over, or this many frames if that comes first. */
  readonly frames: number;
}

export interface LaneCount {
  /** Times the frog hopped into it from the lane above or below. */
  readonly entered: number;
  readonly squashed: number;
}

/** Only numbers, strings and lists, so that it can be sent from another process. */
export interface RoadScore {
  readonly crossings: number;
  readonly squashes: number;
  readonly frames: number;
  /** Whether it was played to its game over. If not, its last attempt is open. */
  readonly over: boolean;
  /** From the top. */
  readonly lanes: readonly LaneCount[];
}

/** What a game is played on: its state between two frames, and a way to play the next. */
export interface World {
  get(variable: string): number;
  frame(sticks: Sticks): void;
}

/** The real ROM, its power-on frame played. */
function machineOf(subject: Subject): World {
  const machine = new Machine(subject.rom);
  const slots = new Map(slotsOf(subject).map((slot) => [slot.name, slot]));
  machine.runFrame();
  let frames = 1;
  return {
    get(variable) {
      const slot = slots.get(variable);
      if (!slot) throw new Error(`no "${variable}" in this game's RAM`);
      return valueIn(machine.riot.ram, slot);
    },
    frame(sticks) {
      const { scanlines } = machine.runFrame(controls(sticks));
      if (scanlines !== FRAME_LINES) {
        throw new Error(`frame ${frames} is ${scanlines} lines: run the playtester on this game`);
      }
      frames += 1;
    },
  };
}

/** Play one game from power-on. The same fixture always gives the same score. */
export function playRoad(
  subject: Subject,
  { skill, seed, frames: most }: RoadFixture,
  world: World = machineOf(subject),
): RoadScore {
  const road = roadOf(subject.game);
  const player = skill && new RoadPlayer(road, skill, new Random(seed));
  const see = (variable: string) => world.get(variable);
  const lanes = road.lanes.map(() => ({ entered: 0, squashed: 0 }));
  let [crossings, squashes] = [0, 0];
  // Frame 0 is cut short by reset, and frame 1 is the first with a whole picture.
  let frames = 2;
  world.frame({ joystick1: IDLE, joystick2: IDLE });
  while (frames < most && world.get(road.lives) > 0) {
    const lane = world.get(road.lane);
    const score = world.get(road.score);
    const lives = world.get(road.lives);
    const stick = player ? player.hold(see) : IDLE;
    world.frame({ joystick1: IDLE, joystick2: IDLE, [road.stick]: stick });
    frames += 1;
    // Where the frog was in that frame's picture. Not what its lane says now: a hop into a
    // car is squashed and taken back within the frame, and so is one into the goal.
    const to = lane + Number(stick.down) - Number(stick.up);
    const here = lanes[to];
    if (!here) throw new Error(`the player hopped to lane ${to}, which there is none of`);
    if (to !== lane) here.entered += 1;
    // One squash, however many lives it costs. And never a crossing too: a frog that
    // crossed is at the start, where there are no cars, and a squash changes no score.
    if (world.get(road.lives) < lives) {
      squashes += 1;
      here.squashed += 1;
    } else if (world.get(road.score) !== score) {
      crossings += 1; // whichever way: the digit after 9 is 0
    }
  }
  return { crossings, squashes, frames, over: world.get(road.lives) === 0, lanes };
}

/** One player's games, each with its own random numbers. */
export function roadFixtures(
  skill: Skill,
  seed: number,
  { games, frames }: { readonly games: number; readonly frames: number },
): RoadFixture[] {
  const random = new Random(seed);
  return Array.from({ length: games }, () => ({
    skill,
    seed: random.between(0, 0xffffffff),
    frames,
  }));
}

/** A game's attempts: those that crossed, of all that ended. An open one does not count. */
export function attemptsOf({ crossings, squashes }: RoadScore): Block {
  return { won: crossings, of: crossings + squashes };
}

/** All crossings over all attempts. A block is one game. */
export function crossingShare(scores: readonly RoadScore[]): Estimate | null {
  return estimate(scores.map(attemptsOf));
}

/**
 * A difference smaller than this is one a run may call missing. It is no bar for a pass:
 * the approved words are "a larger share", and the size is printed beside the verdict.
 */
export const MISSING_BELOW = 0.1;

/** Does one who never moves score nothing? */
export function judgeStill({ crossings }: RoadScore): Verdict {
  return crossings === 0 ? 'pass' : 'fail';
}

/** Does the better player get across more often? From its share less the other's. */
export function judgeBetter(better: Difference | null): Verdict {
  if (!better) return 'not enough data';
  if (better.low > 0) return 'pass';
  return better.high < MISSING_BELOW ? 'fail' : 'not enough data';
}
