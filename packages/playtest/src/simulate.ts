/**
 * Simulated players: two of them play the real ROM through its joysticks.
 *
 * The question is not whether the ROM is right, which is the playtester's, but two
 * things about the GAME: do equal players get an even one, and does skill decide
 * the result?
 *
 * THE SKILLS ARE GUESSES. Nobody has measured a person. And none of this says
 * whether a game is fun.
 *
 * A player sees the game as it was some frames ago, carries what it saw forward,
 * misjudges where to be by an amount drawn once for each approach, and holds its
 * stick one way or the other. It reads the game's RAM rather than the picture, and
 * knows its own position without delay.
 *
 * What to meet, and with which stick, is one small file a game: `simulate-rally.ts`.
 */

import type { GameIr } from '@player1dsl/compiler';
import { Machine } from '@player1dsl/emulator';
import { type Rests, restsOf, shapeOf } from './geometry.ts';
import { Random, swcha } from './input.ts';
import { type Direction, IDLE, type Stick } from './interpreter.ts';
import { FRAME_LINES } from './observe.ts';
import { type Slot, type Subject, slotsOf, valueIn } from './play.ts';
import { type Block, type Estimate, estimate } from './statistics.ts';

export interface Skill {
  readonly name: string;
  /** Frames before it sees what happened. */
  readonly delay: number;
  /** The most it misjudges where to be, in the units of the coordinate it moves. */
  readonly error: number;
}

/** GUESSES, not measurements of people. */
export const SKILLS = {
  strong: { name: 'strong', delay: 8, error: 10 },
  average: { name: 'average', delay: 15, error: 13 },
  beginner: { name: 'beginner', delay: 24, error: 18 },
} as const satisfies Record<string, Skill>;

export type Seat = 0 | 1;

/** What a game's file says about one side of it. */
export interface SeatInfo {
  readonly name: string;
  readonly stick: 'joystick1' | 'joystick2';
  /** The coordinate this stick changes, and which way it must be held to do it. */
  readonly moves: string;
  readonly more: Direction;
  readonly less: Direction;
  readonly score: string;
  /** The flag of the rule that fires when this side returns a shot. */
  readonly returned: string;
}

/** Where things can be, for a game's file to aim with. */
export interface Court {
  rests(actor: string): Rests;
  height(actor: string): number;
}

export interface Players {
  readonly seats: readonly [SeatInfo, SeatInfo];
  /** The other variables `intercept` reads. */
  readonly reads: readonly string[];
  /**
   * Where to be, from what was seen `ahead` frames ago: `at` is a value of the
   * seat's own coordinate. `coming` says a shot is on its way to this side; a
   * player misjudges only then.
   */
  intercept(
    seen: (variable: string) => number,
    ahead: number,
    seat: Seat,
    court: Court,
  ): { readonly coming: boolean; readonly at: number };
}

/** Why these players cannot judge this game, or null if they can. */
export function whyNot(game: GameIr, players: Players): string | null {
  const rules = [...game.collisions, ...game.touches];
  const raised = new Set(
    rules.flatMap(({ actions }) => actions.flatMap((a) => (a.kind === 'add' ? [a.variable] : []))),
  );
  const stuck = game.scene.scores.filter(({ name }) => !raised.has(`${name}_score`));
  if (game.scene.scores.length < 2 || stuck.length > 0) {
    const which = stuck.map(({ name }) => `"${name}"`).join(' and ');
    return (
      'the check means nothing for this game: equal players can only get an even game where ' +
      `both can score, and ${which ? `no rule ever adds to ${which}` : 'it has no second score'}`
    );
  }
  const known = new Set(game.variables.map(({ name }) => name));
  const missing = namesOf(players).filter((name) => !known.has(name));
  if (missing.length > 0) {
    return `nobody has written players for this game: it has no ${missing.join(', ')}`;
  }
  return null;
}

function namesOf({ seats, reads }: Players): string[] {
  return [...seats.flatMap((s) => [s.moves, s.score, s.returned]), ...reads];
}

/** What a player does next to nothing about: less than this far from where it wants to be. */
const CLOSE_ENOUGH = 2;

/** One player. Exported for its tests. */
export class Player {
  private error = 0;
  private coming = false;
  private points = 0;

  constructor(
    private readonly players: Players,
    private readonly seat: Seat,
    private readonly skill: Skill,
    private readonly random: Random,
    private readonly court: Court,
  ) {}

  /** `past` is every frame so far, the newest last. */
  hold(past: readonly ReadonlyMap<string, number>[]): Stick {
    const now = past.length - 1;
    const then = Math.max(0, now - this.skill.delay);
    const info = this.players.seats[this.seat];
    const read = (from: number) => (name: string) => {
      const value = past[from]?.get(name);
      if (value === undefined) throw new Error(`the players never read "${name}"`);
      return value;
    };
    const seen = read(then);
    const { coming, at } = this.players.intercept(seen, now - then, this.seat, this.court);
    // Drawn again for each approach. A serve is one even where the last shot was
    // coming this way too: carried over, one bad guess would lose point after point.
    const points = this.players.seats.reduce((sum, { score }) => sum + seen(score), 0);
    if (coming && (!this.coming || points !== this.points)) {
      this.error = this.random.between(-this.skill.error, this.skill.error);
    }
    this.coming = coming;
    this.points = points;
    const away = at + (coming ? this.error : 0) - read(now)(info.moves);
    if (Math.abs(away) < CLOSE_ENOUGH) return IDLE;
    return { ...IDLE, [away > 0 ? info.more : info.less]: true };
  }
}

/** One game to play: who sits where, and each one's random numbers. */
export interface Fixture {
  readonly skills: readonly [Skill, Skill];
  readonly seeds: readonly [number, number];
  /** Play until this many points, */
  readonly points: number;
  /** or this many frames, if that comes first. */
  readonly frames: number;
}

export interface Score {
  /** Who took each point, in order. */
  readonly taken: readonly Seat[];
  /** Shots returned. A shot not returned is a point for the other side. */
  readonly returns: readonly [number, number];
  readonly frames: number;
}

/** Play one game from reset. The same fixture always gives the same score. */
export function playFixture(subject: Subject, players: Players, fixture: Fixture): Score {
  const { game, ledger } = subject;
  const machine = new Machine(subject.rom);
  const names = new Set(namesOf(players));
  const slots = slotsOf(subject).filter(({ name }) => names.has(name));
  const look = () =>
    new Map(slots.map((s: Slot) => [s.name, valueIn(machine.riot.ram, s)] as const));
  const actor = (name: string) => {
    const found = game.scene.actors.find((a) => a.name === name);
    if (!found) throw new Error(`no actor "${name}"`);
    return found;
  };
  const rests = new Map<string, Rests>();
  const court: Court = {
    rests(name) {
      const known = rests.get(name) ?? restsOf(game, ledger.rows, actor(name));
      rests.set(name, known);
      return known;
    },
    height: (name) => shapeOf(game, actor(name)).rows.length,
  };
  const seated = ([0, 1] as const).map((seat) => {
    const random = new Random(fixture.seeds[seat]);
    return new Player(players, seat, fixture.skills[seat], random, court);
  });

  const taken: Seat[] = [];
  const returns: [number, number] = [0, 0];
  let frames = 2; // frame 0 is cut short by reset, and frame 1 is the first with a whole picture
  machine.runFrame();
  machine.runFrame();
  const past = [look()];
  while (taken.length < fixture.points && frames < fixture.frames) {
    const sticks = { joystick1: IDLE, joystick2: IDLE };
    players.seats.forEach(({ stick }, i) => {
      sticks[stick] = seated[i]?.hold(past) ?? IDLE;
    });
    const { scanlines } = machine.runFrame({ swcha: swcha(sticks) });
    if (scanlines !== FRAME_LINES) {
      throw new Error(`frame ${frames} is ${scanlines} lines: run the playtester on this game`);
    }
    frames += 1;
    const before = past[past.length - 1];
    const after = look();
    past.push(after);
    players.seats.forEach(({ score, returned }, i) => {
      const seat = i as Seat;
      if (after.get(score) !== before?.get(score)) taken.push(seat);
      if (after.get(returned) === 1 && before?.get(returned) === 0) returns[seat] += 1;
    });
  }
  return { taken, returns, frames };
}

/**
 * The games of one comparison, two for each pair of players: the same two, with the
 * same random numbers, in each other's seats for the second. A player's luck and
 * skill then count once for each side, and what is left over is the side's.
 */
export function fixtures(
  first: Skill,
  second: Skill,
  seed: number,
  { pairs, points, frames }: { pairs: number; points: number; frames: number },
): Fixture[] {
  const random = new Random(seed);
  const draw = () => random.between(0, 0xffffffff);
  return Array.from({ length: pairs }, () => [draw(), draw()] as const).flatMap(([a, b]) => [
    { skills: [first, second], seeds: [a, b], points, frames } as const,
    { skills: [second, first], seeds: [b, a], points, frames } as const,
  ]);
}

/** How far from half the points a side may be before the game is called uneven. */
export const EVEN_WITHIN = 0.05;
/** The least of the points the much stronger player should take, from either side. */
export const SKILL_TAKES = 0.6;

export type Verdict = 'pass' | 'fail' | 'not enough data';

/**
 * EVEN only if the whole interval is within `EVEN_WITHIN` of half. An interval that
 * merely contains a half is what a short run of a lopsided game gives too, so it is
 * never called even. UNEVEN if the interval leaves out a half, and is not all
 * within the margin: there is an advantage, and it may be a large one.
 */
export function judgeEven(left: Estimate | null): Verdict {
  if (!left) return 'not enough data';
  if (left.low >= 0.5 - EVEN_WITHIN && left.high <= 0.5 + EVEN_WITHIN) return 'pass';
  return left.low > 0.5 || left.high < 0.5 ? 'fail' : 'not enough data';
}

/** From BOTH seats: a game the left always wins gives a strong player half of them. */
export function judgeSkill(seats: readonly (Estimate | null)[]): Verdict {
  if (seats.some((e) => e && e.high < SKILL_TAKES)) return 'fail';
  return seats.length > 0 && seats.every((e) => e && e.low >= SKILL_TAKES)
    ? 'pass'
    : 'not enough data';
}

/** The points one seat took in a game, of all that were played. */
export function wonBy(seat: Seat, { taken }: Score): Block {
  return { won: taken.filter((by) => by === seat).length, of: taken.length };
}

const add = (a: Block, b: Block): Block => ({ won: a.won + b.won, of: a.of + b.of });

/** Scores in the order `fixtures` gave them, as pairs of games. */
function inPairs(scores: readonly Score[]): (readonly [Score, Score])[] {
  return scores.flatMap((one, i) => {
    const two = scores[i + 1];
    return i % 2 === 0 && two ? [[one, two] as const] : [];
  });
}

/** The left's share of the points between equal players. A block is a pair of games. */
export function leftShare(scores: readonly Score[]): Estimate | null {
  return estimate(inPairs(scores).map(([a, b]) => add(wonBy(0, a), wonBy(0, b))));
}

/**
 * The left's share of the first point of every game, of the second, and so on. Every
 * game opens the same way, so an advantage that is only the opening's shows here.
 */
export function leftShareByPoint(scores: readonly Score[]): number[] {
  const longest = Math.max(0, ...scores.map(({ taken }) => taken.length));
  return Array.from({ length: longest }, (_, i) => {
    const played = scores.filter(({ taken }) => taken.length > i);
    return played.filter(({ taken }) => taken[i] === 0).length / played.length;
  });
}

/** The first player's share from the left, then from the right. A block is one game. */
export function firstPlayerShares(scores: readonly Score[]): readonly (Estimate | null)[] {
  const pairs = inPairs(scores);
  return [estimate(pairs.map(([a]) => wonBy(0, a))), estimate(pairs.map(([, b]) => wonBy(1, b)))];
}
