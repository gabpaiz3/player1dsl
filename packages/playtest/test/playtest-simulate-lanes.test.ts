import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  attemptsOf,
  type Block,
  compile,
  crossingShare,
  type Difference,
  difference,
  estimate,
  judgeBetter,
  judgeStill,
  MISSING_BELOW,
  PAUSE,
  type PlayRoads,
  playRoad,
  playRoadsHere,
  playRoadsOnCores,
  Random,
  RoadPlayer,
  type RoadScore,
  roadFixtures,
  roadOf,
  SKILLS,
  type Skill,
  type Stick,
  type Subject,
  simulate,
  whyNotRoad,
} from '../src/index.ts';
import {
  compileFile,
  edited,
  LANES_REFERENCE,
  RALLY,
  SOAK_TIMEOUT,
  TANK,
} from './support/playtest-corpus.ts';
import {
  CLOSED_ROAD,
  CLOSED_RULE,
  DEVELOPMENT_ROAD,
  EMPTY_ROAD,
  EVERY_RULE,
  type Followed,
  GOAL_RULE,
  HIT_RULE,
  interpreted,
  OVER_RULE,
  roadGame,
  roadSubject,
  SHORT_ROAD,
} from './support/playtest-road.ts';

const { beginner, strong } = SKILLS;
/** Neither late nor mistaken. */
const PERFECT: Skill = { name: 'perfect', delay: 0, error: 0 };
/**
 * One who takes no notice of the cars: out by up to half the screen either way, it may
 * think them anywhere.
 */
const BLIND: Skill = { name: 'blind', delay: 0, error: 80 };
const development = roadSubject(DEVELOPMENT_ROAD);
const short = roadSubject(SHORT_ROAD);
const empty = roadSubject(EMPTY_ROAD);
const closed = roadSubject(CLOSED_ROAD, [EVERY_RULE, HIT_RULE, OVER_RULE, GOAL_RULE, CLOSED_RULE]);
/** Long enough for any game but one of a player that is never squashed. */
const FRAMES = 3_000;

/** One game with no ROM, and everything that happened in it. */
function follow(
  subject: Subject,
  skill: Skill | null,
  seed: number,
  frames = FRAMES,
): { score: RoadScore; world: Followed } {
  const world = interpreted(subject);
  return { score: playRoad(subject, { skill, seed, frames }, world), world };
}

const pressed = ({ up, down, left, right }: Stick) => up || down || left || right;
/** The frames on which the stick was pushed. */
const hops = ({ input }: Followed) =>
  input.flatMap(({ joystick1 }, i) => (pressed(joystick1) ? [i] : []));

const games = (subject: Subject, skill: Skill, many: number) =>
  roadFixtures(skill, 1, { games: many, frames: FRAMES }).map((fixture) =>
    playRoad(subject, fixture, interpreted(subject)),
  );

describe('what is counted in a game', () => {
  it('is the rules firing: every crossing past nine, and every squash, in the lane it was in', () => {
    const wrapped: number[] = [];
    for (let seed = 1; seed <= 30; seed += 1) {
      const { score, world } = follow(short, seed % 2 === 0 ? PERFECT : beginner, seed);
      const count = (event: string) => world.state.events.get(event) ?? 0;
      expect(score.crossings).toBe(count('fired: hen reaches goal'));
      expect(score.squashes).toBe(count('fired: hen hits traffic'));
      expect(score.lanes.map(({ squashed }) => squashed)).toEqual(
        score.lanes.map((_, lane) => world.squashedIn.filter((at) => at === lane).length),
      );
      const entered = score.lanes.reduce((sum, lane) => sum + lane.entered, 0);
      expect(entered).toBe(count('hopped: up') + count('hopped: down'));
      expect(score.lanes[0]?.entered).toBe(score.crossings);
      wrapped.push(count('wrapped: p0_score'));
    }
    // Most of it would hold of games in which no digit ever went from 9 to 0.
    expect(Math.max(...wrapped)).toBeGreaterThan(0);
  });

  it('has the squash on the frame that ends the game, and stops there', () => {
    const { score, world } = follow(development, beginner, 3);
    expect(score.over).toBe(true);
    expect(score.squashes).toBe(3);
    expect(world.state.isOver).toBe(true);
    // Every frame since reset's own, which the interpreter does not play.
    expect(world.input).toHaveLength(score.frames - 1);
    expect(world.state.events.get('game over: hens')).toBe(1);
  });

  it('has an attempt open where the frames run out, and does not count it', () => {
    const whole = follow(development, PERFECT, 2);
    const cut = follow(development, PERFECT, 2, 400);
    expect(whole.score.frames).toBeGreaterThan(400);
    expect(cut.score).toMatchObject({ frames: 400, over: false });
    const ended = cut.score.crossings + cut.score.squashes;
    expect(ended).toBe(cut.world.squashedIn.length + cut.world.state.get('p0_score'));
    expect(crossingShare([cut.score])).toBeNull();
  });
});

describe('the player', () => {
  it('lets go of the stick after every hop, and hops no sooner than its pause', () => {
    for (const skill of [PERFECT, strong, beginner]) {
      const at = Array.from({ length: 20 }, (_, i) => i).flatMap((seed) => {
        const { world } = follow(development, skill, seed);
        const frames = hops(world);
        // No press did nothing: every one was a hop, off an edge of the road included.
        const used = [...world.state.events].filter(([name]) => name.startsWith('hopped: '));
        expect(used.reduce((sum, [, count]) => sum + count, 0)).toBe(frames.length);
        return frames.slice(1).map((frame, i) => frame - (frames[i] ?? 0));
      });
      expect(at.length).toBeGreaterThan(50);
      expect(Math.min(...at)).toBe(PAUSE);
    }
  });

  it('with no delay and no error is never squashed on a road it can always leave in time', () => {
    // It hops only into a lane that stays clear until it could hop again, so one frame too
    // few looked at, or one too late, and the carts would catch it now and then.
    const played = games(short, PERFECT, 20);
    expect(played.reduce((sum, { crossings }) => sum + crossings, 0)).toBeGreaterThan(400);
    expect(played.reduce((sum, { squashes }) => sum + squashes, 0)).toBe(0);
  });

  /**
   * One lane to cross, its cart seen standing still, and a hen that stays at the start
   * whatever is pressed. No other state is there to be read: not whether the stick counts
   * as held, or the hen as touched.
   */
  const road = roadOf(
    roadSubject(['lane color tarmac with cart at 0 color red moving left speed 1']).game,
  );
  const start = road.lanes.length - 1;
  const seeing =
    (cart: number, lane = start, x = 76) =>
    (variable: string) => {
      const known = { [road.lane]: lane, [road.x]: x, traffic_x_1: cart }[variable];
      if (known === undefined) throw new Error(`the player asked for "${variable}"`);
      return known;
    };
  const player = (skill: Partial<Skill>, seed: number) => {
    const who = new RoadPlayer(road, { ...PERFECT, ...skill }, new Random(seed));
    /** What it does over `frames` frames of the same sight: the frames it pressed on. */
    const watch = (frames: number, see: (variable: string) => number) =>
      Array.from({ length: frames }, (_, i) => i).filter(() => pressed(who.hold(see)));
    return { who, watch };
  };
  const WAIT = 160;

  it('judges a lane by every frame until it could leave it, and no more', () => {
    // A cart moving left is one less on each frame, from the first: PAUSE of them.
    const goes = Array.from({ length: 160 }, (_, cart) => cart).filter(
      (cart) => player({}, 1).watch(WAIT + 1, seeing(cart)).length > 0,
    );
    const { meets } = road.lanes[1]?.cars ?? { meets: [] };
    const hits = meets.flatMap((met, right) => (met ? [right >= 80 ? right - 160 : right] : []));
    // The hen's columns are 1 to 7 and the cart's 0 to 7: met from 7 to the left to 7 to the right.
    expect([Math.min(...hits), Math.max(...hits), hits.length]).toEqual([-6, 7, 14]);
    const met = Array.from({ length: 160 }, (_, cart) => cart).filter((cart) =>
      Array.from({ length: PAUSE }, (_, i) => cart - 1 - i - 76).some((right) =>
        hits.includes(right),
      ),
    );
    expect(met).toHaveLength(14 + PAUSE - 1);
    expect(goes).toEqual(Array.from({ length: 160 }, (_, i) => i).filter((c) => !met.includes(c)));
  });

  const cart = 'lane color tarmac with cart at 0 color red moving left speed 1';
  const wide = roadOf(roadSubject([cart, cart, cart]).game);
  /**
   * What one does in the middle of three lanes, with a cart so far right of the hen in the lane
   * above, in its own and below. From 5 to its left to 22 to its right, a cart is on the hen
   * before it could hop again.
   */
  const does = (
    x: number,
    carts: readonly [number, number, number],
    skill: Skill = PERFECT,
    seed = 1,
  ) => {
    const known: Record<string, number> = { [wide.lane]: 2, [wide.x]: x };
    for (const [i, right] of carts.entries()) known[`traffic_x_${i + 1}`] = (x + right + 160) % 160;
    const who = new RoadPlayer(wide, skill, new Random(seed));
    for (let frame = 0; frame < WAIT; frame += 1) {
      const stick = who.hold((variable) => known[variable] ?? Number.NaN);
      if (pressed(stick)) return (['up', 'down', 'left', 'right'] as const).filter((d) => stick[d]);
    }
    return [];
  };

  it('does the first that looks clear: up, stays, down, left, right, and else stays', () => {
    expect(does(76, [60, 5, 5])).toEqual(['up']);
    expect(does(76, [5, 60, 60])).toEqual([]);
    expect(does(76, [5, 18, 60])).toEqual(['down']);
    expect(does(76, [5, 18, 5])).toEqual(['left']);
    expect(does(76, [5, -3, 5])).toEqual(['right']);
    expect(does(76, [5, 5, 5])).toEqual([]);
    // Off the screen is no way out, though it looks clear.
    expect(does(8, [5, 18, 5])).toEqual(['left']);
    expect(does(7, [5, 18, 5])).toEqual([]);
    expect(does(141, [5, -3, 5])).toEqual(['right']);
    expect(does(142, [5, -3, 5])).toEqual([]);
  });

  /** Everything that 400 players with an error of up to 12 pixels do there. */
  const mistaken = (...carts: readonly [number, number, number]) => {
    const all = Array.from({ length: 400 }, (_, seed) =>
      does(76, carts, { ...PERFECT, error: 12 }, seed + 1),
    );
    return [...new Set(all.map(([way]) => way ?? 'stays'))].sort();
  };

  it('misjudges each of the three lanes by an amount of its own', () => {
    // The same cart in all three, seen past or not by the error alone, and 8 further off it
    // always is. One error for all three would only ever go up, or left: staying needs the
    // lane above misjudged and its own not, and down needs both misjudged and that below not.
    expect(mistaken(27, 27, 27)).toEqual(['down', 'left', 'stays', 'up']);
  });

  it('misjudges the cars of its own lane too', () => {
    // No error sees past the carts above and below. A player with none about its own lane
    // would always see that it could stay.
    expect(mistaken(9, 27, 9)).toEqual(['left', 'stays']);
  });

  it('misjudges by one amount until it hops, and by another after', () => {
    // A cart that only an error of some pixels to the left sees past.
    const sights = seeing(78);
    const runs = Array.from({ length: 200 }, (_, seed) => {
      const at = player({ error: 18 }, seed + 1).watch(1000, sights);
      // Where it goes, it goes as soon as it may. Each hop here is one that was squashed
      // at once, so it stands where it stood, and has to judge again.
      for (const [i, frame] of at.entries()) {
        if (i > 0) expect(frame - (at[i - 1] ?? 0)).toBe(PAUSE);
      }
      return at;
    });
    const many = runs.map((at) => at.length);
    // An amount drawn again on each frame would always find one that lets it go, and go on
    // for ever. Drawn once for each hop, it stops at the first that does not.
    expect(many.filter((n) => n === 0).length).toBeGreaterThan(50);
    expect(many.filter((n) => n === 1).length).toBeGreaterThan(10);
    expect(many.filter((n) => n > 1).length).toBeGreaterThan(5);
    for (const at of runs) expect(at[0] ?? 0).toBeLessThan(WAIT);
  });

  it('hops late by up to its delay, whatever comes in the meantime', () => {
    const late = new Set<number>();
    for (let seed = 1; seed <= 300; seed += 1) {
      const on = player({}, seed).watch(WAIT, seeing(0))[0] ?? Number.NaN;
      const { watch } = player({ delay: 24 }, seed);
      // Nothing near on the one frame it decides, and a cart on top of it from then on.
      watch(on, seeing(78));
      const [now] = watch(1, seeing(0));
      const [then] = watch(100, seeing(78));
      late.add(now === 0 ? 0 : 1 + (then ?? Number.NaN));
    }
    expect([...late].sort((a, b) => a - b)).toEqual(Array.from({ length: 25 }, (_, i) => i));
  });

  it('forgets the hop it was about to make when it is squashed first', () => {
    let waited = 0;
    for (let seed = 1; seed <= 40; seed += 1) {
      // In the lane, with the goal above, it decides on the first frame it may.
      const inLane = seeing(0, 1);
      const on = player({}, seed).watch(WAIT, inLane)[0] ?? Number.NaN;
      const { watch } = player({ delay: 24 }, seed);
      if (watch(on + 1, inLane).length > 0) continue; // not late at all
      waited += 1;
      // Back at the start, where a cart is on the lane above for good.
      expect(watch(200, seeing(78))).toEqual([]);
    }
    expect(waited).toBeGreaterThan(30);
  });

  it('starts each game at its own moment, with no delay and no error too', () => {
    const firsts = Array.from(
      { length: 400 },
      (_, seed) => hops(follow(empty, PERFECT, seed, 200).world)[0],
    );
    // The first frame the interpreter plays is reset's next, and nobody plays in it.
    expect([Math.min(...firsts.map(Number)), Math.max(...firsts.map(Number))]).toEqual([1, 160]);
    expect(new Set(firsts).size).toBeGreaterThan(130);
    const played = Array.from({ length: 10 }, (_, seed) =>
      hops(follow(development, PERFECT, seed, 1000).world).join(),
    );
    expect(new Set(played).size).toBeGreaterThan(5);
  });

  it.each([
    ['its delay alone', { ...PERFECT, delay: 24 }],
    ['its error alone', { ...PERFECT, error: 18 }],
  ] as const)('is worse for %s', (_, skill) => {
    const [without, with_] = [games(development, PERFECT, 60), games(development, skill, 60)];
    // The same seeds, so the same first moments: what differs is what the skill does.
    for (const [i, score] of without.entries()) expect(with_[i]).not.toEqual(score);
    const apart = difference(crossingShare(without), crossingShare(with_));
    expect(apart?.low).toBeGreaterThan(0.1);
  });
});

describe('a game on the real ROM', { timeout: SOAK_TIMEOUT }, () => {
  it('is the same every time, here or in other processes', async () => {
    const all = [PERFECT, strong, beginner].flatMap((skill, i) =>
      roadFixtures(skill, 5 + i, { games: 2, frames: 1200 }),
    );
    const job = { text: roadGame(SHORT_ROAD), file: 'hen-road.p1', players: 'road' };
    const here = await playRoadsHere(job, all);
    expect(here).toEqual(all.map((one) => playRoad(short, one, interpreted(short))));
    expect(here.reduce((sum, { crossings }) => sum + crossings, 0)).toBeGreaterThan(0);
    expect(here.reduce((sum, { squashes }) => sum + squashes, 0)).toBeGreaterThan(3);
    expect(await playRoadsOnCores(job, all, 2)).toEqual(here);
  });

  // So what the next tests find with no ROM, by many games, is so of the ROMs too.
  it.each([
    ['the long road', () => development],
    ['a road with no cars', () => empty],
    ['a road nobody can cross', () => closed],
  ])('is the one the interpreter plays, on %s', (_, subject) => {
    for (const skill of [PERFECT, beginner, BLIND]) {
      const fixture = { skill, seed: 9, frames: 700 };
      const score = playRoad(subject(), fixture);
      expect(score).toEqual(playRoad(subject(), fixture, interpreted(subject())));
      expect(score.lanes.reduce((sum, { entered }) => sum + entered, 0)).toBeGreaterThan(0);
    }
  });

  it('counts a crossing of one who never moves, where the goal rule fires every frame', () => {
    const still = { skill: null, seed: 0, frames: 60 };
    const good = playRoad(short, still);
    expect(good).toMatchObject({ crossings: 0, squashes: 0, frames: 60 });
    expect(judgeStill(good)).toBe('pass');
    const faulty = compile(roadGame(SHORT_ROAD), 'hen-road.p1', (source) =>
      edited(source, '    lda #0\n    sta hopArrived ', '    lda #1\n    sta hopArrived '),
    );
    const score = playRoad(faulty, still);
    expect(score.crossings).toBe(58);
    expect(judgeStill(score)).toBe('fail');
  });
});

/**
 * What each should say was written down before it was run (session log, 2027-01-01). The
 * same four were run on the ROMs themselves, and are there too.
 */
describe('what it says of games it must not be fooled by', () => {
  const judged = (
    subject: Subject,
    players: readonly [Skill, Skill],
    many: number,
    frames = FRAMES,
  ) => {
    const played = players.map((skill, i) =>
      roadFixtures(skill, 31 + i, { games: many, frames }).map((fixture) =>
        playRoad(subject, fixture, interpreted(subject)),
      ),
    );
    const [a, b] = played.map(crossingShare);
    if (!a || !b) throw new Error('too few games');
    return { a, b, verdict: judgeBetter(difference(a, b)), played: played.flat() };
  };

  it('is that one skill under two names is no better, and about 1 run in 40 says it is', () => {
    const { verdict, played } = judged(short, [strong, strong], 150);
    expect(verdict).toBe('fail');
    const all = played.map(attemptsOf);
    const random = new Random(3);
    const again = () => estimate(Array.from({ length: 400 }, () => random.pick(all)));
    const passed = Array.from({ length: 1000 }, () => judgeBetter(difference(again(), again())));
    const part = passed.filter((verdict) => verdict === 'pass').length / passed.length;
    expect(part).toBeGreaterThan(0.01);
    expect(part).toBeLessThan(0.04);
  });

  it('is that skill does not help where a lane cannot be crossed', () => {
    const { a, b, verdict } = judged(closed, [strong, beginner], 60);
    expect([a.share, b.share]).toEqual([0, 0]);
    expect(verdict).toBe('fail');
  });

  it('is that skill does not help where there are no cars', () => {
    const { a, b, verdict } = judged(empty, [strong, beginner], 20, 1200);
    expect([a.share, b.share]).toEqual([1, 1]);
    expect(verdict).toBe('fail');
  });

  it('is that one who sees the cars does better than one who cannot', () => {
    expect(judged(short, [PERFECT, BLIND], 40).verdict).toBe('pass');
  });
});

describe('the games it can play', () => {
  const rules = [EVERY_RULE, HIT_RULE, OVER_RULE, GOAL_RULE];
  const reason = (road: readonly string[], of: readonly string[] = rules) =>
    whyNotRoad(roadSubject(road, of).game);

  it('have a road to cross, lives the traffic takes, and a score for crossing', () => {
    expect(whyNotRoad(development.game)).toBeNull();
    expect(whyNotRoad(empty.game)).toBeNull();
  });

  const swapped = (from: string, to: string) => rules.map((rule) => (rule === from ? to : rule));
  it.each([
    [
      'nothing hops',
      swapped(EVERY_RULE, 'every frame:\n  traffic moves within road\n'),
      'no joystick moves "hen"',
    ],
    [
      'a squash does not go back',
      swapped(HIT_RULE, 'when hen hits traffic:\n  lives hens -= 1\n'),
      'a squash is not the end of an attempt: "when hen hits traffic" has no "hen returns to start"',
    ],
    [
      'a crossing does not go back',
      swapped(GOAL_RULE, 'when hen reaches goal:\n  score p0 += 1\n'),
      'a crossing is not the end of an attempt: "when hen reaches goal" has no "hen returns to start"',
    ],
    [
      'nothing scores',
      swapped(GOAL_RULE, 'when hen reaches goal:\n  hen returns to start\n'),
      'no "when hen reaches LANE" adds to a score',
    ],
    [
      'the traffic takes no life',
      [EVERY_RULE, OVER_RULE, GOAL_RULE, 'when hen reaches start:\n  lives hens -= 1\n'],
      'no "when hen hits traffic" takes one',
    ],
    [
      'a life is lost by reaching a lane too',
      [...rules, 'when hen reaches start:\n  lives hens -= 1\n'],
      'a life is lost in another way than "when hen hits traffic"',
    ],
    [
      'two lanes score',
      [...rules, 'when hen reaches start:\n  score p0 += 1\n'],
      'more than one goal: "goal" and "start" both score',
    ],
    [
      'the score moves in a squash as well',
      swapped(HIT_RULE, `${HIT_RULE}  score p0 += 1\n`),
      'a crossing cannot be told from the score',
    ],
    [
      'the digit comes back to what it was',
      swapped(GOAL_RULE, `${GOAL_RULE}  score p0 += 9\n`),
      'a crossing cannot be told from the score',
    ],
  ])('are not those in which %s', (_, of, says) => {
    expect(reason(SHORT_ROAD, of)).toContain(says);
  });

  it('are not those crossed downwards', () => {
    const text = roadGame(SHORT_ROAD)
      .replace('lane goal', 'lane first')
      .replace('lane start', 'lane goal')
      .replace('lane first', 'lane start');
    expect(whyNotRoad(compile(text, 'down.p1').game)).toContain('"goal" is not above "start"');
  });

  it('are not those without lives, or without lanes', () => {
    expect(whyNotRoad(compileFile(LANES_REFERENCE).game)).toContain('its games never end');
    expect(whyNotRoad(compileFile(TANK).game)).toContain('it has no `lanes` block');
  });
});

describe('the interval of a difference', () => {
  const SERIES = 1000;
  /**
   * Games of three lives, as these are, in which an attempt goes as the last one did with
   * probability `repeat` and is else a fresh draw. Such a game stops on a squash, so its
   * long-run share is not `share`: a run of crossings starts fresh once and after a squash
   * twice, and each goes on with probability `repeat + (1 - repeat) * share`.
   */
  function lives(random: Random, share: number, repeat: number, blocks: number): Block[] {
    const chance = (p: number) => random.between(0, 999_999) < p * 1_000_000;
    return Array.from({ length: blocks }, () => {
      let [won, lost, last] = [0, 0, chance(share)];
      for (;;) {
        if (last) won += 1;
        else lost += 1;
        if (lost === 3) return { won, of: won + lost };
        if (!chance(repeat)) last = chance(share);
      }
    });
  }
  const truly = (share: number, repeat: number) => {
    const won = share / ((1 - repeat) * (1 - share)) + (2 * share) / (1 - share);
    return won / (won + 3);
  };
  const part = (answers: readonly boolean[]) => answers.filter(Boolean).length / answers.length;
  const series = (one: number, two: number, repeat: number, blocks: number) => {
    const random = new Random(11);
    return Array.from({ length: SERIES }, () => {
      const [a, b] = [lives(random, one, repeat, blocks), lives(random, two, repeat, blocks)];
      return { a, b, apart: difference(estimate(a), estimate(b)) };
    });
  };

  it.each([
    [0.5, 0.5, 0.3],
    [0.7, 0.4, 0.3],
    [0.75, 0.35, 0],
  ])(
    'holds a true one about 95 times in 100: shares %d and %d, repeating %d',
    (one, two, repeat) => {
      const wanted = truly(one, repeat) - truly(two, repeat);
      const held = series(one, two, repeat, 60).map(
        ({ apart }) => apart !== null && apart.low <= wanted && wanted <= apart.high,
      );
      expect(part(held)).toBeGreaterThan(0.93);
      expect(part(held)).toBeLessThan(0.97);
    },
  );

  it('holds one at least as often where hardly any attempt crosses', () => {
    // About 7.5 and 0.3 in 100, at the command's own length. An upper bound would mean
    // nothing here: so few crossings are held to the interval for separate attempts, which
    // is wide for them.
    const wanted = truly(0.07, 0.2) - truly(0.003, 0.2);
    expect(wanted).toBeCloseTo(0.072, 3);
    const held = series(0.07, 0.003, 0.2, 400).map(
      ({ apart }) => apart !== null && apart.low <= wanted && wanted <= apart.high,
    );
    expect(part(held)).toBeGreaterThan(0.93);
  });

  it('would hold it less often if each attempt were counted as a separate toss', () => {
    const wanted = truly(0.7, 0.3) - truly(0.4, 0.3);
    const sum = (blocks: readonly Block[], of: (b: Block) => number) =>
      blocks.reduce((total, b) => total + of(b), 0);
    const held = series(0.7, 0.4, 0.3, 60).map(({ a, b }) => {
      const [p, q] = [a, b].map((g) => sum(g, ({ won }) => won) / sum(g, ({ of }) => of));
      const [n, m] = [a, b].map((g) => sum(g, ({ of }) => of));
      if (!p || !q || !n || !m) throw new Error('no games');
      const error = Math.sqrt((p * (1 - p)) / n + (q * (1 - q)) / m);
      return Math.abs(p - q - wanted) <= 1.96 * error;
    });
    expect(part(held)).toBeLessThan(0.91);
  });

  it('shows one of the size it says it can in about four runs of five', () => {
    // Shares of about a third, where a little more hardly changes how games scatter: that
    // goes as p(1 - p)^2 for a game that stops at its third squash, which is flat there.
    const size =
      series(0.3, 0.3, 0.3, 100).reduce((s, { apart }) => s + (apart?.detectable ?? 0), 0) / SERIES;
    expect(size).toBeGreaterThan(0.05);
    // The share that is `size` above, found by halving.
    let [low, high] = [0.3, 0.99];
    for (let i = 0; i < 40; i += 1) {
      const middle = (low + high) / 2;
      if (truly(middle, 0.3) - truly(0.3, 0.3) < size) low = middle;
      else high = middle;
    }
    const passed = series(low, 0.3, 0.3, 100).map(({ apart }) => judgeBetter(apart) === 'pass');
    expect(part(passed)).toBeGreaterThan(0.74);
    expect(part(passed)).toBeLessThan(0.87);
  });

  it('calls two of the same better about one time in 40', () => {
    const passed = series(0.5, 0.5, 0.3, 60).map(({ apart }) => judgeBetter(apart) === 'pass');
    expect(part(passed)).toBeGreaterThan(0.01);
    expect(part(passed)).toBeLessThan(0.04);
  });

  it('goes as far as the two nearest ends of the two shares, and not the two furthest', () => {
    const all = (won: number) => estimate(Array.from({ length: 20 }, () => ({ won, of: 10 })));
    // By hand: 200 of 200 may be as few as 200 / (200 + 1.96^2) = 0.98115, and 0 of 200 as
    // many as 0.01885. Together 0.01885 * sqrt(2) = 0.02665 from a difference of 1. The
    // other two ends are at 1 and at 0, and would leave it no room at all.
    const [whole, none] = [difference(all(10), all(0)), difference(all(0), all(10))];
    expect([whole?.low, whole?.high]).toEqual([expect.closeTo(0.97335, 4), 1]);
    expect([none?.low, none?.high]).toEqual([-1, expect.closeTo(-0.97335, 4)]);
  });

  it('is never of no width, and says nothing where either share does not', () => {
    const all = (won: number) => estimate(Array.from({ length: 20 }, () => ({ won, of: 10 })));
    expect(difference(all(10), all(10))?.low).toBeLessThan(-0.01);
    expect(difference(all(10), all(10))?.detectable).toBeGreaterThan(0.01);
    expect(difference(all(0), all(0))?.high).toBeGreaterThan(0.01);
    expect(difference(all(5), null)).toBeNull();
    expect(difference(null, all(5))).toBeNull();
  });
});

describe('the verdict', () => {
  const between = (low: number, high: number): Difference => ({
    ...{ difference: (low + high) / 2, low, high, detectable: 0 },
  });

  it.each([
    ['pass', 0.01, 0.04], // surely better, and by little: the size is printed, not judged
    ['pass', 0.2, 0.4],
    ['fail', -0.05, 0.09],
    ['fail', -0.3, -0.2],
    ['fail', 0, 0.09],
    ['not enough data', -0.01, MISSING_BELOW],
    ['not enough data', -0.2, 0.4],
  ] as const)('on a difference is "%s" for an interval from %d to %d', (verdict, low, high) => {
    expect(judgeBetter(between(low, high))).toBe(verdict);
  });

  it('is never a fail for want of data', () => {
    expect(judgeBetter(null)).toBe('not enough data');
  });

  it('on one who never moves is no for any crossing', () => {
    const { score } = follow(development, null, 1, 3600);
    expect(score).toMatchObject({ crossings: 0, squashes: 0, frames: 3600, over: false });
    expect(judgeStill(score)).toBe('pass');
    expect(judgeStill({ ...score, crossings: 1 })).toBe('fail');
  });
});

describe('the command line', () => {
  const folder = mkdtempSync(join(tmpdir(), 'p1-roads-'));
  const file = join(folder, 'hen-road.p1');
  beforeAll(() => writeFileSync(file, roadGame(SHORT_ROAD)));
  afterAll(() => rmSync(folder, { recursive: true }));

  /** Games made up rather than played: crossings of ten attempts, by who plays. */
  const pretend =
    (crossings: Readonly<Record<string, number>>): PlayRoads =>
    async (_, all) =>
      all.map(({ skill, frames }, i): RoadScore => {
        const won = (crossings[skill?.name ?? 'nobody'] ?? 0) + (skill && i % 2 === 0 ? 1 : 0);
        const lanes = [won, 7, 8, 10, 0].map((entered) => ({ entered, squashed: 1 }));
        const over = skill !== null && i % 10 !== 0;
        return { crossings: won, squashes: skill ? 10 - won : 0, frames, over, lanes };
      });
  const better = { strong: 6, average: 5, beginner: 3 };

  async function run(args: readonly string[], play: PlayRoads = pretend(better)) {
    const lines: string[] = [];
    const nobody = async () => {
      throw new Error('two players were asked to play a road');
    };
    const code = await simulate(args, (line) => lines.push(line), nobody, play);
    return { code, text: lines.join('\n') };
  }

  it('exits 0 where the better player gets across more, and says what it did not judge', async () => {
    const { code, text } = await run([file]);
    expect(text).toContain('GUESSES, not measurements of people');
    expect(text).toContain('NOTHING: no crossing in 60 seconds');
    expect(text).toContain('THE BETTER PLAYER GETS ACROSS MORE OFTEN');
    // Half the games have one crossing more.
    expect(text).toMatch(/strong: 65\.0% of \d+ attempts/);
    expect(text).toMatch(/beginner: 35\.0% of \d+ attempts/);
    expect(text).toContain('30.0 points');
    expect(text).toMatch(
      /10\.0 attempts a game, \d+ left open at 10 minutes, 60\.0 seconds an attempt/,
    );
    expect(code).toBe(0);
  });

  it('has a line for each lane, and for each player in it', async () => {
    const { text } = await run(['--games', '10', file]);
    const table = text.split('\n').filter((line) => /^ {2}(goal|lane \d|start) /.test(line));
    expect(table.map((line) => line.trim().split(/ {2,}/))).toEqual([
      ['goal', '65, 10', '55, 10', '35, 10'],
      ['lane 1', '70, 10', '70, 10', '70, 10'],
      ['lane 2', '80, 10', '80, 10', '80, 10'],
      ['lane 3', '100, 10', '100, 10', '100, 10'],
      ['start', '0, 10', '0, 10', '0, 10'],
    ]);
  });

  it.each([
    [
      'a beginner does as well',
      pretend({ ...better, beginner: 6 }),
      'DOES NOT GET ACROSS MORE OFTEN',
    ],
    [
      'one who never moves scores',
      pretend({ ...better, nobody: 2 }),
      'SCORES WITHOUT MOVING: 2 crossings',
    ],
  ])('exits 1 where %s', async (_, play, says) => {
    const { code, text } = await run([file], play);
    expect(text).toContain(says);
    expect(code).toBe(1);
  });

  it('exits 3 from too few games, and calls nobody better', async () => {
    const { code, text } = await run(['--games', '9', file]);
    expect(text).toContain('NOT ENOUGH DATA TO TELL');
    expect(text).not.toMatch(/NaN|MORE OFTEN/);
    expect(code).toBe(3);
  });

  it('gives each player games of its own, and others for another seed', async () => {
    const seeds: number[] = [];
    const watched: PlayRoads = async (job, all) => {
      seeds.push(...all.flatMap(({ skill, seed }) => (skill ? [seed] : [])));
      return pretend(better)(job, all);
    };
    await run(['--games', '20', file], watched);
    await run(['--games', '20', '--seed', '2', file], watched);
    expect(seeds).toHaveLength(120);
    expect(new Set(seeds).size).toBe(120);
  });

  it.each([
    [['--games', '0'], '--games needs a whole number, 1 or more'],
    [['--games', 'many'], '--games needs a whole number, 1 or more'],
    [['--pairs', '3'], '--pairs is for a game of two players'],
    [['--skill-pairs', '3'], '--skill-pairs is for a game of two players'],
    [['--points', '3'], '--points is for a game of two players'],
    [['--fast'], 'unknown option --fast'],
  ])('refuses %j for a road', async (args, says) => {
    const { code, text } = await run([...args, file]);
    expect(text).toContain(says);
    expect(text.split('\n')).toHaveLength(1);
    expect(code).toBe(2);
  });

  it.each([
    [['--games', '3'], 'unknown option --games'],
    [['--games', '3', '--pairs', '0'], 'unknown option --games'],
    [['--games', '3', '--fast'], 'unknown option --games'],
    [['--pairs', '0', '--games', '3'], '--pairs needs a whole number, 1 or more'],
    [['--fast', '--games', '3'], 'unknown option --fast'],
  ])('says of %j for rally what it said before there were roads', async (args, says) => {
    expect(await run([...args, RALLY])).toEqual({ code: 2, text: says });
  });

  it.each([
    [['--games', '3', '--pairs', '0', '--fast'], '--pairs needs a whole number, 1 or more'],
    [['--games', '0', '--fast', '--pairs', '0'], 'unknown option --fast'],
  ])('names the first bad option of %j for a road', async (args, says) => {
    expect(await run([...args, file])).toEqual({ code: 2, text: says });
  });

  it.each([
    ['is not there', 'nofile.p1'],
    ['is a folder', '.'],
  ])('exits 2 and names a game that %s, with --games and without', async (_, name) => {
    const missing = join(folder, name);
    for (const args of [[missing], ['--games', '3', missing]]) {
      const { code, text } = await run(args);
      expect(text).toContain(`cannot read ${missing}: `);
      expect(text.split('\n')).toHaveLength(1);
      expect(code).toBe(2);
    }
  });

  it.each([
    [TANK, ['rally players: ', 'road player: it has no `lanes` block']],
    [LANES_REFERENCE, ['rally players: ', 'road player: its games never end']],
  ])('says why nobody can play %s', async (game, says) => {
    const { code, text } = await run([game]);
    for (const reason of says) expect(text).toContain(reason);
    expect(code).toBe(2);
  });
});
