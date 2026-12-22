import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  flatten,
  hop,
  IDLE,
  Interpreter,
  lanesTouching,
  plan,
  planLanes,
  Random,
  type Run,
  type Stick,
  type Subject,
  soak,
  taps,
} from '../src/index.ts';
import {
  compileFile,
  LANES,
  RALLY,
  SOAK_FRAMES,
  SOAK_SEED,
  SOAK_TIMEOUT,
  TANK,
} from './support/playtest-corpus.ts';

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

/** A plan as text. A `Map` stringifies as `{}`, so each start is spread into pairs first. */
const planned = (subject: Subject) =>
  JSON.stringify(
    plan(subject, SOAK_SEED, SOAK_FRAMES).map((run) => ({
      ...run,
      start: run.start && [...run.start],
    })),
  );

/**
 * Lanes must change nothing for the two games that came before them (lane-crossing
 * design, "The work, in phases": tank-arena and rally stay byte-identical, and so
 * do their playtest plans). These digests were printed by running this file on the
 * unmodified playtester, at `d962eb7` (whose `packages/` are `20e68ae`'s), before lane crossing phase F changed any of
 * `packages/playtest/src`: the same runs from the same seed, and the same events.
 */
describe('tank-arena and rally play as they did before lanes', () => {
  it.each([
    [
      'tank-arena',
      TANK,
      '3fdf7988377d4a14621d5592258593eb873c93d441a6fd746c09fc3b7cb94525',
      'a068033e9df8c418e14111eba9611df25427ecfca48b7abeca8928ef200e221e',
    ],
    [
      'rally',
      RALLY,
      'bb748dc38d95d137bda4e815f8eba175921889e2f2e6e4a7aa1c78ab49f49086',
      '17ed0050a365a185133711e3aaf1ec3ee600d9f44304a5e4bccef2e99818e7c0',
    ],
  ])(
    '%s: the same plan and the same events from seed 1',
    (_, file, plannedDigest, eventsDigest) => {
      const subject = compileFile(file);
      const result = soak(subject, SOAK_SEED, SOAK_FRAMES);
      expect(result.failure).toBeNull();
      const events = JSON.stringify([...result.events].sort());
      expect([sha256(planned(subject)), sha256(events)]).toEqual([plannedDigest, eventsDigest]);
    },
    SOAK_TIMEOUT,
  );
});

describe('one hop, as input', () => {
  // A ROM run cannot catch a malformed `hop`: both sides are given the same input.
  const UP = { ...IDLE, up: true };
  it('is the press for its frames, then the stick centred for its own', () => {
    expect(hop('up', 2, 3)).toEqual([UP, UP, IDLE, IDLE, IDLE]);
  });

  it('presses every direction it is given together, for one frame each by default', () => {
    expect(hop(['up', 'right'])).toEqual([{ ...UP, right: true }, IDLE]);
  });
});

describe('taps: open play for a game of hops', () => {
  const FRAMES = 10_000;
  const segments = taps(new Random(1), FRAMES);
  const centred = (stick: Stick) => !stick.up && !stick.down && !stick.left && !stick.right;
  const same = (a: Stick, b: Stick) => JSON.stringify(a) === JSON.stringify(b);

  it('is the same from the same seed, and exactly the frames asked for', () => {
    expect(taps(new Random(1), FRAMES)).toEqual(segments);
    expect(flatten(segments)).toHaveLength(FRAMES);
    expect(flatten(taps(new Random(2), 37))).toHaveLength(37);
  });

  it('has every kind of segment', () => {
    expect(new Set(segments.map(({ kind }) => kind))).toEqual(
      new Set(['hop', 'rest', 'hold', 'roll']),
    );
  });

  it('ends every hop and roll on the stick centred, but a last one cut short', () => {
    const whole = segments.slice(0, -1).filter(({ kind }) => kind === 'hop' || kind === 'roll');
    expect(whole.length).toBeGreaterThan(100);
    for (const { sticks } of whole) {
      const last = sticks[sticks.length - 1];
      expect(last && centred(last)).toBe(true);
      expect(sticks[0] && centred(sticks[0])).toBe(false);
    }
  });

  // The plan's "roll": one direction changes to another with no centred frame
  // between, so the second press never hops.
  it('changes direction within a roll with no centred frame between', () => {
    const rolls = segments.slice(0, -1).filter(({ kind }) => kind === 'roll');
    expect(rolls.length).toBeGreaterThan(10);
    for (const { sticks } of rolls) {
      const pressed = sticks.filter((stick) => !centred(stick));
      const first = sticks.findIndex(centred);
      expect(pressed).toHaveLength(first); // every press comes before the release
      const changes = pressed.filter((stick, i) => i > 0 && !same(stick, pressed[i - 1] ?? IDLE));
      expect(changes).toHaveLength(1);
    }
  });

  // Weighted towards up, so that open play reaches the goal.
  it('presses up in more hops than down', () => {
    const hops = segments.filter(({ kind }) => kind === 'hop');
    const pressing = (way: 'up' | 'down') => hops.filter(({ sticks }) => sticks[0]?.[way]).length;
    expect(pressing('up')).toBeGreaterThan(pressing('down'));
  });
});

describe('the plan for a lanes game', () => {
  const surface = compileFile(LANES);
  const runs = planLanes(surface, SOAK_SEED, SOAK_FRAMES);
  const { lanes } = surface.game.scene;
  if (lanes === null) throw new Error('the surface has no lanes block');
  const frames = (some: readonly Run[]) => some.reduce((n, run) => n + run.input.length, 0);
  const matching = (pattern: RegExp) => runs.filter(({ name }) => pattern.test(name));

  /** The interpreter alone from a run's start, the overlap its own: the frames a hit fired. */
  function hits(run: Run): number[] {
    const state = new Interpreter(surface.game, surface.ledger.rows);
    for (const [name, value] of run.start ?? []) state.set(name, value);
    const fired: number[] = [];
    run.input.forEach((sticks, frame) => {
      const before = state.events.get('fired: frog hits traffic') ?? 0;
      state.beforePicture(sticks);
      state.afterPicture(() => lanesTouching(state, surface.game, surface.ledger.rows));
      if ((state.events.get('fired: frog hits traffic') ?? 0) > before) fired.push(frame);
    });
    return fired;
  }

  it('is what plan() gives for a lanes game', () => {
    expect(plan(surface, SOAK_SEED, SOAK_FRAMES)).toEqual(runs);
  });

  // Derivation, from the plan's table of stages for the surface: runs x frames each.
  it.each([
    ['each traffic lane`s wrap', /^lane [1-8] wrap from \d+$/, 20, 6],
    ['the hop bounds', /^frog at x \d+ going (left|right)$/, 6, 12],
    ['the lane bounds', /^frog in lane \d+ going (up|down)$/, 4, 12],
    ['the exhaustive gate', /^gate (none|[a-z+]+) from lane \d held [01]$/, 64, 4],
    ['power-on holds', /^power-on hold (up|down|left|right|up\+right|up\+left)$/, 6, 16],
    ['hit by hopping in', /^hop (up|down) into lane [1-8] copy [0-2]$/, 21, 6],
    ['hit by a car arriving', /^lane [1-8] car arriving$/, 8, 8],
    ['re-squash', /^re-squash$/, 1, 12],
    ['holding through a squash', /^holding through a squash$/, 1, 40],
    ['each reaches lane', /^(reach goal from lane 1|in goal going right)$/, 2, 6],
    ['one car into another', /^from a car into lane \d+$/, 0, 0],
  ])('stages %s: %i runs of %i frames', (_, pattern, count, length) => {
    const staged = matching(pattern);
    expect(staged).toHaveLength(count);
    for (const run of staged) expect(run.input, run.name).toHaveLength(length);
  });

  // Derivation: 133 runs and 846 frames, the sum of the table's last column.
  it('stages 133 runs of 846 frames in all, then open play', () => {
    const open = runs.findIndex(({ name }) => name.startsWith('open play'));
    const staged = runs.slice(0, open);
    expect([staged.length, frames(staged)]).toEqual([133, 846]);
    expect(frames(staged)).toBeLessThan(1000);
    expect(runs[open]?.name).toBe('open play from reset');
    expect(runs[open]?.input).toHaveLength(360);
    expect(runs.slice(open).every(({ name }) => name.startsWith('open play from'))).toBe(true);
    expect(frames(runs)).toBe(SOAK_FRAMES);
  });

  it('starts every run within its bounds', () => {
    const traffic = lanes.lanes.flatMap(({ traffic }) => (traffic ? [traffic.variable] : []));
    for (const { name, start } of runs) {
      if (start === null) continue;
      const at = (variable: string) => start.get(variable);
      for (const variable of traffic)
        expect(at(variable), `${name}: ${variable}`).toBeLessThan(160);
      for (const value of start.values()) expect(value, name).toBeGreaterThanOrEqual(0);
      expect(at('frog_x'), name).toBeLessThanOrEqual(149);
      expect(at('frog_lane'), name).toBeLessThanOrEqual(9);
      expect([0, 1], name).toContain(at('frog_held'));
      // A staged run sets every variable: frame 1 has already been played.
      expect([...start.keys()].sort(), name).toEqual(
        surface.game.variables.map((v) => v.name).sort(),
      );
    }
  });

  // Right at speed s: 160 - s - 1, 160 - s and 159; lane 5 is speed 3, lane 1 speed 1.
  it('stages each lane around its wrap', () => {
    const from = (lane: number) =>
      matching(new RegExp(`^lane ${lane} wrap from`)).map(
        ({ start }) => start?.get(`traffic_x_${lane}`) ?? -1,
      );
    expect(from(5)).toEqual([156, 157, 159]);
    expect(from(1)).toEqual([158, 159]);
    expect(from(8)).toEqual([2, 1, 0]); // left at speed 2: s, s - 1, 0
  });

  it('stages the gate from lanes 0, 5 and 9, with the opposite bits, and clear of every car', () => {
    const gate = matching(/^gate /);
    expect(gate).toHaveLength(64);
    const opposite = gate.filter(({ name }) =>
      /up\+down|left\+right/.test(name.split(' ')[1] ?? ''),
    );
    expect(opposite).toHaveLength(28);
    expect(new Set(gate.map(({ start }) => start?.get('frog_lane')))).toEqual(new Set([0, 5, 9]));
    expect(gate.filter(({ name }) => name.endsWith('held 1'))).toHaveLength(16);
    for (const run of gate) expect(hits(run), run.name).toEqual([]);
  });

  // Discipline 3: the staging is asserted to have done what it is for.
  it('stages the re-squash so that the interpreter alone fires the hit twice', () => {
    const [run] = matching(/^re-squash$/);
    expect(run).toBeDefined();
    if (run) expect(hits(run)).toHaveLength(2);
  });

  it('stages each hop in so that it hits on the frame of the hop', () => {
    for (const run of matching(/^hop (up|down) into lane/))
      expect(hits(run), run.name).toEqual([0]);
  });

  it('is the same from the same seed', () => {
    expect(planLanes(surface, SOAK_SEED, SOAK_FRAMES)).toEqual(runs);
  });
});
