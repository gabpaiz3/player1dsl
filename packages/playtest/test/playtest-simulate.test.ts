import { describe, expect, it } from 'vitest';
import {
  type Court,
  type Fixture,
  fixtures,
  IDLE,
  Interpreter,
  type PlayAll,
  Player,
  type Players,
  playFixture,
  playHere,
  playOnCores,
  RALLY_PLAYERS,
  Random,
  type Score,
  type Seat,
  SKILLS,
  type Skill,
  shapeOf,
  simulate,
  whyNot,
} from '../src/index.ts';
import { compileFile, RALLY, rallyToJudge, SOAK_TIMEOUT, TANK } from './support/playtest-corpus.ts';

const { average, beginner, strong } = SKILLS;
const rally = compileFile(RALLY);

/** Short enough for CI: two games of two points, the same players in each seat. */
const SMOKE = fixtures(average, beginner, 2, { pairs: 1, points: 2, frames: 5_000 });

describe('a game on the real ROM', { timeout: SOAK_TIMEOUT }, () => {
  it('is played out, with shots returned, and the same every time, here or in other processes', async () => {
    const job = { text: rallyToJudge(), file: 'judged.p1', players: 'rally' };
    const scores = await playHere(job, SMOKE);
    expect(scores.map(({ taken }) => taken.length)).toEqual([2, 2]);
    expect(scores.flatMap(({ returns }) => returns).reduce((a, b) => a + b)).toBeGreaterThan(0);
    expect(await playOnCores(job, SMOKE)).toEqual(scores);
  });

  it('comes back from other processes in the order asked, whichever finishes first', async () => {
    const job = { text: rallyToJudge(), file: 'judged.p1', players: 'rally' };
    const [long, other] = SMOKE;
    if (!long || !other) throw new Error('no fixture');
    // One long game first, then games over in 40 frames: on two or more processes
    // the short ones finish before it.
    const mixed = [long, ...Array.from({ length: 4 }, () => ({ ...other, frames: 40 }))];
    const here = await playHere(job, mixed);
    expect(here[0]?.taken).toHaveLength(2);
    expect(await playOnCores(job, mixed)).toEqual(here);
  });

  it('stops at its limit of frames, and says how many points there were', () => {
    const [fixture] = SMOKE;
    if (!fixture) throw new Error('no fixture');
    // Before anybody can have missed.
    const score = playFixture(rally, RALLY_PLAYERS, { ...fixture, frames: 40 });
    expect(score).toEqual({ taken: [], returns: [0, 0], frames: 40 });
  });
});

describe('the fixtures', () => {
  const planned = fixtures(strong, beginner, 1, { pairs: 3, points: 20, frames: 100 });

  it('seat every pair of players both ways, each keeping its own random numbers', () => {
    expect(planned).toHaveLength(6);
    for (let i = 0; i < planned.length; i += 2) {
      const [one, two] = [planned[i], planned[i + 1]];
      expect(one?.skills).toEqual([strong, beginner]);
      expect(two?.skills).toEqual([beginner, strong]);
      expect(two?.seeds).toEqual([one?.seeds[1], one?.seeds[0]]);
    }
    expect(new Set(planned.flatMap(({ seeds }) => seeds)).size).toBe(6);
  });

  it('are the same for a seed, and others for another', () => {
    const limits = { pairs: 3, points: 20, frames: 100 };
    expect(fixtures(strong, beginner, 1, limits)).toEqual(planned);
    expect(fixtures(strong, beginner, 2, limits)).not.toEqual(planned);
  });
});

const interpreter = new Interpreter(rally.game, rally.ledger.rows);
const court: Court = {
  rests: (actor) => interpreter.restsFor(actor),
  height(name) {
    const actor = rally.game.scene.actors.find((a) => a.name === name);
    if (!actor) throw new Error(`no actor "${name}"`);
    return shapeOf(rally.game, actor).rows.length;
  },
};

describe('what rally`s players aim for', () => {
  const aim = (ahead: number, seat: Seat, state: Record<string, number>) =>
    RALLY_PLAYERS.intercept((name) => state[name] ?? Number.NaN, ahead, seat, court);

  it('is the puck carried on from where it was seen, met with the middle of the paddle', () => {
    const state = { puck_y: 100, puck_vy: -1, puck_vx: -1 };
    // Sixteen lines against four: the paddle's top goes six above the puck's.
    expect(aim(0, 0, state)).toEqual({ coming: true, at: 106 });
    expect(aim(15, 0, state)).toEqual({ coming: true, at: 91 });
  });

  it('is the same for both sides when the game is turned round', () => {
    for (const vy of [1, -1]) {
      for (const y of [5, 20, 96, 170]) {
        for (const toward of [1, -1]) {
          const left = aim(15, 0, { puck_y: y, puck_vy: vy, puck_vx: -toward });
          expect(aim(15, 1, { puck_y: y, puck_vy: vy, puck_vx: toward })).toEqual(left);
        }
      }
    }
  });

  it('is the middle of the court while the puck goes away', () => {
    const away = { puck_y: 170, puck_vy: 1, puck_vx: 1 };
    expect(aim(15, 0, away)).toEqual({ coming: false, at: 95 });
  });
});

describe('a player', () => {
  /** A game in which everything is always coming, to the same place. */
  const still: Players = {
    ...RALLY_PLAYERS,
    intercept: (seen) => ({ coming: true, at: seen('puck_y') }),
  };
  const frame = (y: number, paddle: number, points = 0) =>
    new Map(Object.entries({ puck_y: y, paddle0_y: paddle, p0_score: 0, p1_score: points }));
  const player = (skill: Partial<Skill>, seed = 1) =>
    new Player(still, 0, { ...average, error: 0, ...skill }, new Random(seed), court);

  it('sees what happened its delay ago, and its own paddle now', () => {
    const seer = player({ delay: 2 });
    expect(seer.hold([frame(100, 50)])).toEqual({ ...IDLE, up: true });
    // The puck was at 100 and is at 20. The paddle was at 130, above both, and is at 60.
    const past = [frame(100, 130), frame(20, 99), frame(20, 60)];
    expect(seer.hold(past)).toEqual({ ...IDLE, up: true });
    expect(seer.hold([...past, frame(100, 60)])).toEqual({ ...IDLE, down: true });
  });

  it('misjudges by one amount for one approach, and by another after a serve', () => {
    /** Where a player settles: the one height at which it lets go of the stick. */
    const settles = (who: Player, points: number) => {
      const at = Array.from({ length: 120 }, (_, i) => 40 + i).filter(
        (paddle) => who.hold([frame(100, paddle, points)]) === IDLE,
      );
      expect(at).toHaveLength(3);
      return at[1];
    };
    const who = player({ delay: 0, error: 30 });
    const first = settles(who, 0);
    expect(settles(who, 0)).toBe(first);
    // The puck still comes this way, as it does when this side has just missed.
    expect(new Set([1, 2, 3, 4].map((points) => settles(who, points))).size).toBeGreaterThan(2);
  });
});

describe('the two seats', () => {
  /** Frames of a made-up game: the puck crossing and bouncing, paddles wandering, points scored. */
  function game(seed: number, length: number) {
    const random = new Random(seed);
    const frames: Map<string, number>[] = [];
    let [y, vy, vx, left, right, p0, p1] = [96, 1, 1, 90, 90, 0, 0];
    for (let t = 0; t < length; t++) {
      if (y >= 173 || y <= 5) vy = -vy;
      y += vy;
      if (t % 70 === 69) vx = -vx;
      if (t % 150 === 149) random.between(0, 1) ? p0++ : p1++;
      left = Math.min(173, Math.max(18, left + random.between(-1, 1)));
      right = Math.min(173, Math.max(18, right + random.between(-1, 1)));
      const state = { puck_y: y, puck_vy: vy, puck_vx: vx, paddle0_y: left, paddle1_y: right };
      frames.push(new Map(Object.entries({ ...state, p0_score: p0, p1_score: p1 })));
    }
    return frames;
  }
  /** The same game seen from the other side: the paddles and the scores swap, the puck turns. */
  const turned = (frame: ReadonlyMap<string, number>) =>
    new Map([
      ...frame,
      ['puck_vx', -(frame.get('puck_vx') ?? 0)],
      ['paddle0_y', frame.get('paddle1_y') ?? 0],
      ['paddle1_y', frame.get('paddle0_y') ?? 0],
      ['p0_score', frame.get('p1_score') ?? 0],
      ['p1_score', frame.get('p0_score') ?? 0],
    ]);

  it.each([
    ['strong', strong],
    ['average', average],
    ['beginner', beginner],
  ])('play the right as the left, a %s player, on the game turned round', (_, skill) => {
    const frames = game(5, 900);
    const mirrored = frames.map(turned);
    const left = new Player(RALLY_PLAYERS, 0, skill, new Random(11), court);
    const right = new Player(RALLY_PLAYERS, 1, skill, new Random(11), court);
    const moves = new Set<string>();
    for (let t = 1; t <= frames.length; t++) {
      const stick = left.hold(frames.slice(0, t));
      expect(right.hold(mirrored.slice(0, t))).toEqual(stick);
      moves.add(JSON.stringify(stick));
    }
    // Up, down and still: a test of players that never move would hold nothing.
    expect(moves.size).toBe(3);
  });
});

describe('the games it applies to', () => {
  it('are rally, and not one in which only one side can score', () => {
    expect(whyNot(rally.game, RALLY_PLAYERS)).toBeNull();
    expect(whyNot(compileFile(TANK).game, RALLY_PLAYERS)).toContain('no rule ever adds to "p1"');
  });

  it('are not one whose actors nobody has written players for', () => {
    const game = { ...rally.game, variables: [] };
    expect(whyNot(game, RALLY_PLAYERS)).toContain('nobody has written players for this game');
  });
});

describe('the command line', () => {
  async function run(args: readonly string[], playAll?: PlayAll) {
    const lines: string[] = [];
    const code = await simulate(args, (line) => lines.push(line), playAll);
    return { code, text: lines.join('\n') };
  }

  /** Games made up rather than played. `who` takes point `i` of a fixture. */
  const pretend =
    (who: (fixture: Fixture, i: number) => Seat): PlayAll =>
    async (_, all) =>
      all.map(
        (fixture): Score => ({
          taken: Array.from({ length: fixture.points }, (_, i) => who(fixture, i)),
          returns: [1, 1],
          frames: 6000,
        }),
      );
  const stronger = ({ skills }: Fixture): Seat => (skills[1] === strong ? 1 : 0);
  const apart = ({ skills }: Fixture) => skills[0] !== skills[1];
  const fair = pretend((f, i) => (apart(f) ? stronger(f) : ((i % 2) as Seat)));
  /** Two points in each game of the first pair of each question, and none after. */
  const scarce: PlayAll = async (_, all) => {
    const seen = new Map<string, number>();
    return all.map((fixture): Score => {
      const key = fixture.skills
        .map(({ name }) => name)
        .sort()
        .join();
      const played = seen.get(key) ?? 0;
      seen.set(key, played + 1);
      if (played >= 2) return { taken: [], returns: [0, 0], frames: 36_000 };
      const taken: Seat[] = apart(fixture) ? [stronger(fixture), stronger(fixture)] : [0, 1];
      return { taken, returns: [1, 1], frames: 600 };
    });
  };

  it.each([
    [[]],
    [[RALLY, TANK]],
    [['--pairs', '0', RALLY]],
    [['--pairs', 'many', RALLY]],
    [['--seed', RALLY]],
    [['--fast', RALLY]],
    [['--constructor', RALLY]],
  ])('refuses %j', async (args) => {
    const { code, text } = await run(args, fair);
    expect(code).toBe(2);
    expect(text).not.toContain('EVEN');
  });

  it('says why it cannot judge tank-arena', async () => {
    const { code, text } = await run([TANK], fair);
    expect(code).toBe(2);
    expect(text).toContain('only get an even game where both can score');
  });

  it('exits 0 when both are so, and says that the skills are guesses', async () => {
    const { code, text } = await run([RALLY], fair);
    expect(text.match(/ EVEN, to within 45% to 55%/g)).toHaveLength(2);
    expect(text).toContain('SKILL DECIDES');
    expect(text).toContain('GUESSES, not measurements of people');
    expect(code).toBe(0);
  });

  it.each([
    ['one side always wins', pretend((f) => (apart(f) ? stronger(f) : 1)), / UNEVEN: the right/],
    ['skill does nothing', pretend((_, i) => (i % 2) as Seat), /SKILL DOES NOT DECIDE/],
  ] as const)('exits 1 when %s', async (_, playAll, says) => {
    const { code, text } = await run([RALLY], playAll);
    expect(text).toMatch(says);
    expect(code).toBe(1);
  });

  it.each([
    ['too few games', ['--pairs', '4'], fair],
    [
      'games without a point',
      [],
      (async (_, all) =>
        all.map(() => ({ taken: [], returns: [0, 0], frames: 36_000 }))) as PlayAll,
    ],
  ] as const)('exits 3 and calls nothing even from %s', async (_, args, playAll) => {
    const { code, text } = await run([...args, RALLY], playAll);
    expect(text).toContain('NOT ENOUGH DATA TO TELL');
    expect(text).not.toMatch(/NaN| EVEN/);
    expect(code).toBe(3);
  });

  /** One pair of each question holding nearly all the points, and a point a game after. */
  const lopsided: PlayAll = async (_, all) => {
    const seen = new Map<string, number>();
    return all.map((fixture): Score => {
      const key = fixture.skills
        .map(({ name }) => name)
        .sort()
        .join();
      const played = seen.get(key) ?? 0;
      seen.set(key, played + 1);
      const first = played < 2;
      const taken: Seat[] = apart(fixture)
        ? Array.from({ length: first ? 91 : 1 }, () => stronger(fixture))
        : first
          ? Array.from({ length: 2000 }, (_, i) => (i % 2) as Seat)
          : [(played % 2) as Seat];
      return { taken, returns: [1, 1], frames: 600 };
    });
  };

  it('judges neither question where one pair of games holds nearly all the points', async () => {
    // The review's cases: an even pair of 2,000-point games and nine pairs of a point
    // each was EVEN, 50.0% (48.2% to 51.8%); a 91-point game and nine of one point
    // each, SKILL DECIDES. Ten blocks and 100 points, and one block's worth of either.
    const flags = ['--pairs', '10', '--skill-pairs', '10', '--points', '2000'];
    const { code, text } = await run([...flags, RALLY], lopsided);
    expect(text).not.toMatch(/NaN| EVEN|SKILL DECIDES/);
    expect(text.match(/NOT ENOUGH DATA TO TELL/g)).toHaveLength(3);
    expect(code).toBe(3);
  });

  it('judges neither question from points in one pair of games only', async () => {
    // The reviewer's case: every game reaches its limit without a point but the first
    // pair of each question. Blocks without points once counted, and two that agree
    // once gave an interval of no width: "EVEN" and "SKILL DECIDES" from two points.
    const { code, text } = await run([RALLY], scarce);
    expect(text).not.toMatch(/NaN| EVEN|SKILL DECIDES/);
    expect(text.match(/NOT ENOUGH DATA TO TELL/g)).toHaveLength(3);
    expect(code).toBe(3);
  });
});
