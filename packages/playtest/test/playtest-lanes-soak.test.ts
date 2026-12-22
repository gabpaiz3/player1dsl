import { readFileSync } from 'node:fs';
import { Present } from '@player1dsl/emulator';
import { describe, expect, it } from 'vitest';
import {
  compile,
  crosserHit,
  formatFailure,
  hop,
  IDLE,
  Interpreter,
  lanesTouching,
  play,
  type Run,
  type Stick,
  type Sticks,
  type Subject,
  soak,
} from '../src/index.ts';
import {
  compileFile,
  LANES,
  LANES_REFERENCE,
  SOAK_FRAMES,
  SOAK_SEED,
  SOAK_TIMEOUT,
} from './support/playtest-corpus.ts';

/**
 * A lanes ROM played beside the interpreter, every frame compared: RAM, the picture,
 * colours and the frame's length. "Design" is the lane-crossing design
 * (docs/superpowers/specs/2026-12-19-lane-crossing-design.md).
 *
 * A staged run's start sets EVERY variable of the game, because `play` has already
 * played frame 1 from reset before it stages: the traffic has moved once and the held
 * flag is whatever frame 1 left. A partial start would leave the ROM and the search
 * below starting from different states.
 */

const surface = compileFile(LANES);
const reference = compileFile(LANES_REFERENCE);

const UP: Stick = { ...IDLE, up: true };
const one = (joystick1: Stick): Sticks => ({ joystick1, joystick2: IDLE });
const centred = (frames: number): Stick[] => Array.from({ length: frames }, () => IDLE);

/** Every variable at its declared value, but for `values`. */
function staged(subject: Subject, values: Readonly<Record<string, number>>): Map<string, number> {
  const start = new Map(subject.game.variables.map(({ name, initial }) => [name, initial]));
  for (const [name, value] of Object.entries(values)) {
    expect(start.has(name), `"${name}" is a variable of ${subject.title}`).toBe(true);
    start.set(name, value);
  }
  return start;
}

function run(
  name: string,
  input: readonly Stick[],
  start: ReadonlyMap<string, number> | null = null,
  powerOn?: Sticks,
): Run {
  const sticks = input.map(one);
  return {
    name,
    seed: 0,
    budget: sticks.length,
    start,
    input: sticks,
    ...(powerOn && { powerOn }),
  };
}

/**
 * The interpreter alone from `start`, with the overlap from its own pixels: the
 * frames (from 0) on which `frog hits traffic` fired, and where the frog ended.
 */
function simulate(subject: Subject, start: ReadonlyMap<string, number>, input: readonly Stick[]) {
  const { game, ledger } = subject;
  const state = new Interpreter(game, ledger.rows);
  for (const [name, value] of start) state.set(name, value);
  const hits: number[] = [];
  input.forEach((stick, frame) => {
    const before = state.events.get('fired: frog hits traffic') ?? 0;
    state.beforePicture(one(stick));
    state.afterPicture(() => lanesTouching(state, game, ledger.rows));
    if ((state.events.get('fired: frog hits traffic') ?? 0) > before) hits.push(frame);
  });
  return { hits, lane: state.get('frog_lane') };
}

/** The first of `candidates` that `fits`, asserting there is one. */
function search<T>(what: string, candidates: readonly T[], fits: (candidate: T) => boolean): T {
  const found = candidates.find(fits);
  expect(found, `a staging for ${what}`).toBeDefined();
  return found as T;
}

const xs = (last: number) => Array.from({ length: last + 1 }, (_, x) => x);

/** Plays `runs`, each against a fresh machine, and every one must agree. */
function agreed(subject: Subject, runs: readonly Run[], options?: Parameters<typeof play>[2]) {
  const events = new Map<string, number>();
  for (const each of runs) {
    const result = play(subject, each, options);
    expect(result.failure && formatFailure(result.failure)).toBeNull();
    expect(result.frames).toBe(each.input.length);
    for (const [name, count] of result.events) events.set(name, (events.get(name) ?? 0) + count);
  }
  return events;
}

const named = (events: ReadonlyMap<string, number>, prefix: string) =>
  [...events.keys()].filter((name) => name.startsWith(prefix));

describe('a lanes ROM played beside the interpreter, by hand-written runs', () => {
  // Derivation: lane 1 is speed 1, so a lap of the screen is 160 frames; 400 frames
  // wrap it at least twice, from any x.
  it.each([
    ['the surface', surface],
    ['the reference', reference],
  ])(
    'agrees on %s for 400 frames from reset, the stick centred',
    (_, subject) => {
      const events = agreed(subject, [run('400 centred', centred(400))]);
      expect(events.get('wrapped: traffic_x_1')).toBeGreaterThanOrEqual(2);
    },
    SOAK_TIMEOUT,
  );

  // Design: "The game starts as if the stick were held, so a stick held at power-on
  // does not hop."
  it(
    'does not hop for a stick held from power-on, and hops once it is centred',
    () => {
      const powerOn = one(UP);
      const held = agreed(surface, [run('held from power-on', Array(40).fill(UP), null, powerOn)]);
      expect(named(held, 'hopped:')).toEqual([]);
      expect(named(held, 'blocked:')).toEqual([]);

      const hops = Array.from({ length: 9 }, () => [...hop('up'), ...centred(30)]).flat();
      const input = [...Array(40).fill(UP), ...centred(30), ...hops];
      const events = agreed(surface, [run('held, then nine hops', input, null, powerOn)]);
      expect(named(events, 'blocked:')).toEqual([]);
      expect(events.get('hopped: up')).toBeGreaterThanOrEqual(1);
    },
    SOAK_TIMEOUT,
  );

  // Design: "`reaches LANE` runs once, on the frame a hop takes the crosser into that
  // lane, before the picture is drawn. So a frog that reaches the goal is seen back at
  // the start, never in the goal."
  it(
    'agrees on a hop into the goal',
    () => {
      const start = staged(surface, { frog_lane: 1, frog_x: 76, frog_held: 0 });
      const events = agreed(surface, [run('reach', [...hop('up'), ...centred(4)], start)]);
      expect(events.get('fired: frog reaches goal')).toBe(1);
      expect(events.get('returned: frog')).toBe(1);
    },
    SOAK_TIMEOUT,
  );

  // Design, "Order in a frame": "A hop into a car is therefore seen for one frame, then
  // scored."
  it(
    'agrees on a hop onto a car',
    () => {
      const input = [...hop('up'), ...centred(4)];
      const at = (x: number) =>
        staged(surface, { frog_lane: 2, frog_x: 76, frog_held: 0, traffic_x_1: x });
      const x = search('a hop onto lane 1`s car', xs(159), (x) => {
        return simulate(surface, at(x), input).hits.join() === '0';
      });
      const events = agreed(surface, [run('hop onto a car', input, at(x))]);
      expect(events.get('fired: frog hits traffic')).toBe(1);
    },
    SOAK_TIMEOUT,
  );

  // Design, "`returns` ends the contact": a squash on the very next frame counts. The
  // frog in lane 8, directly above the start; lane 8's car arrives in 1 to 3 frames;
  // the frog is returned, hops straight back up onto the same car, and is hit again.
  it(
    'agrees on a re-squash, and counts both hits',
    () => {
      const input = (k: number) => [...centred(k), ...hop('up'), ...centred(6)];
      const at = (x: number) =>
        staged(surface, { frog_lane: 8, frog_x: 76, frog_held: 0, traffic_x_8: x });
      const stagings = xs(159).flatMap((x) => [1, 2, 3].map((k) => [x, k] as const));
      const [x, k] = search('a re-squash', stagings, ([x, k]) => {
        return simulate(surface, at(x), input(k)).hits.join() === `${k - 1},${k}`;
      });
      const events = agreed(surface, [run('re-squash', input(k), at(x))]);
      expect(events.get('fired: frog hits traffic')).toBe(2);
    },
    SOAK_TIMEOUT,
  );

  // Design: a car "can be seen on both sides". At 156 it covers pixels 159 and 0-6.
  it(
    'agrees on a car straddling the edge, hitting a frog at x 0',
    () => {
      const start = staged(surface, { frog_lane: 1, frog_x: 0, traffic_x_1: 155 });
      expect(simulate(surface, start, centred(10)).hits).toEqual([0]);
      const events = agreed(surface, [run('straddling', centred(10), start)]);
      expect(events.get('fired: frog hits traffic')).toBe(1);
    },
    SOAK_TIMEOUT,
  );

  // The reference's lane 4 has no traffic and no boundary above it (design, "The
  // picture": "A lane without traffic has no boundary").
  it(
    'agrees on the reference, hopping up through lanes 5, 4 and 3',
    () => {
      const input = Array.from({ length: 3 }, () => [...hop('up'), ...centred(20)]).flat();
      const at = (x: number) => staged(reference, { frog_lane: 6, frog_x: x, frog_held: 0 });
      const x = search('a clear way up', xs(149), (x) => {
        const { hits, lane } = simulate(reference, at(x), input);
        return hits.length === 0 && lane === 3;
      });
      const events = agreed(reference, [run('up through lane 4', input, at(x))]);
      expect(events.get('hopped: up')).toBe(3);
      expect(events.get('fired: frog hits traffic')).toBeUndefined();
    },
    SOAK_TIMEOUT,
  );

  // Open decision 4, accepted: two `reaches` rules for one lane both fire, in the
  // order written, though the first returns the frog.
  it(
    'agrees on two rules for reaching the goal, both fired',
    () => {
      const text = `${readFileSync(LANES, 'utf8')}\nwhen frog reaches goal:\n  score p1 += 1\n`;
      const twice = compile(text, LANES);
      expect(twice.game.reaches).toHaveLength(2);
      const start = staged(twice, { frog_lane: 1, frog_x: 76, frog_held: 0 });
      let seen: Interpreter | null = null;
      const interpreter = (...args: ConstructorParameters<typeof Interpreter>) => {
        seen = new Interpreter(...args);
        return seen;
      };
      const events = agreed(twice, [run('reach twice', [...hop('up'), ...centred(3)], start)], {
        interpreter,
      });
      expect(events.get('fired: frog reaches goal')).toBe(2);
      const after = seen as Interpreter | null;
      expect([after?.get('p0_score'), after?.get('p1_score')]).toEqual([1, 1]);
    },
    SOAK_TIMEOUT,
  );
});

describe('the lanes corpus soak', () => {
  // CI's soak: 2,000 frames of each lanes fixture from seed 1, staged runs then open
  // play, every frame compared. Each event below is something the plan exists to
  // reach; a soak that never reached it would agree about nothing. `held:` and `ended:`
  // are not asked for: the corpus's hit rule returns the frog, so no contact lasts.
  it.each([
    ['the surface', surface],
    ['the reference', reference],
  ])(
    'agrees on %s for 2,000 frames from seed 1, and reaches every event',
    (_, subject) => {
      const result = soak(subject, SOAK_SEED, SOAK_FRAMES);
      expect(result.failure && formatFailure(result.failure)).toBeNull();
      expect(result.frames).toBe(SOAK_FRAMES);
      const { events } = result;
      const traffic = (subject.game.scene.lanes?.lanes ?? []).flatMap(({ traffic }) =>
        traffic ? [traffic.variable] : [],
      );
      expect(traffic.length).toBeGreaterThan(0);
      const wanted = [
        ...traffic.map((variable) => `wrapped: ${variable}`),
        ...['up', 'down', 'left', 'right'].flatMap((d) => [`hopped: ${d}`, `blocked: ${d}`]),
        'fired: frog reaches goal',
        'fired: frog hits traffic',
        'returned: frog',
        'wrapped: p0_score',
        'wrapped: p1_score',
      ];
      expect(wanted.filter((event) => !events.has(event))).toEqual([]);
    },
    SOAK_TIMEOUT,
  );
});

describe('where a crosser`s hit is read', () => {
  // The HUD's digits are drawn by the same P0 and P1, so a hit counts only on the
  // lanes block's lines. No legal scene lets two digits touch (E514), so only a mask
  // made by hand can show the HUD's lines are left out. The surface's HUD is 40-51.
  it.each([
    [45, false],
    [60, true],
  ])('P0 and P1 on one pixel of line %i: %s', (line, hit) => {
    const presence = new Uint8Array(262 * 160);
    presence[line * 160 + 70] = Present.P0 | Present.P1;
    expect(crosserHit(presence, surface.ledger.rows)).toBe(hit);
  });
});

describe('a failure', () => {
  it('says what the sticks held from power-on', () => {
    const powerOn = one(UP);
    const failed = { name: 'held', seed: 1, budget: 1, start: null, input: [], powerOn };
    const text = formatFailure({
      title: 'Frog Crossing',
      run: failed,
      frame: 2,
      input: [],
      disagreements: [],
    });
    expect(text).toContain('  power-on: [1:up 2:-]');
  });
});
