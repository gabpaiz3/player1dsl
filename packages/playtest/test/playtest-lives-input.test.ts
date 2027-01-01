import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  endedAsPlanned,
  gamesCompared,
  gamesEnded,
  IDLE,
  Interpreter,
  lanesTouching,
  ownOverlap,
  type Plannable,
  plan,
  type Run,
  type Sticks,
} from '../src/index.ts';
import { edited, SOAK_FRAMES, SOAK_SEED } from './support/playtest-corpus.ts';
import {
  FROG_DIGIT,
  FROG_LIVES,
  RALLY_LIVES,
  readFixture,
  readGame,
} from './support/playtest-lives.ts';

/**
 * The plan for a game with lives, with no ROM: that it ends games and starts them again,
 * with the button in each state SPEC 4.3, item 4, is about. The runs are stepped by the
 * interpreter, whose own frame rules `playtest-lives-interpreter.test.ts` holds to SPEC.
 */

const idle: Sticks = { joystick1: IDLE, joystick2: IDLE };

/** The interpreter alone over a run, as `play` steps it, and each frame's first letter. */
function alone({ game, ledger }: Plannable, run: Run) {
  const state = new Interpreter(game, ledger.rows);
  const step = (sticks: Sticks) => {
    state.beforePicture(sticks);
    state.afterPicture(ownOverlap(state));
  };
  step(run.powerOn ?? idle); // frame 1, which `play` does not compare
  for (const [name, value] of run.start ?? []) state.set(name, value);
  const frames = run.input.map((sticks) => {
    step(sticks);
    const letter = { played: 'P', over: 'O', restart: 'R' }[state.kind];
    return { letter, values: state.moment().values };
  });
  return { state, frames, kinds: frames.map(({ letter }) => letter).join('') };
}

const GAMES = [
  ['frog-lives', FROG_LIVES, 'joystick1', 3],
  ['frog-lives-digit', FROG_DIGIT, 'joystick1', 5],
  ['rally-lives', RALLY_LIVES, 'joystick2', 2],
] as const;

describe.each(GAMES)('the plan for %s', (_, file, button, most) => {
  const subject = readFixture(file);
  const runs = plan(subject, SOAK_SEED, 2 * SOAK_FRAMES);
  const other = button === 'joystick1' ? 'joystick2' : 'joystick1';
  const variable = subject.game.runOut?.variable ?? '';
  const named = (name: string): Run => {
    const run = runs.find((r) => r.name === name);
    if (!run) throw new Error(`no run "${name}"`);
    return run;
  };

  it('is the same from the same seed, and another from another', () => {
    expect(plan(subject, SOAK_SEED, 2 * SOAK_FRAMES)).toEqual(runs);
    expect(plan(subject, SOAK_SEED + 1, 2 * SOAK_FRAMES)).not.toEqual(runs);
  });

  // SPEC 4.4: "`N` is 1 to 3" or "1 to 9", and a played game never begins a frame with 0.
  it('stages lives from 1 to the number a game starts with, and every one of them', () => {
    const staged = runs.flatMap((run) => run.start?.get(variable) ?? []);
    expect(staged.length).toBeGreaterThan(40);
    expect([...new Set(staged)].sort()).toEqual(Array.from({ length: most }, (_, i) => i + 1));
    const scores = runs.flatMap((run) => run.start?.get('p0_score') ?? []);
    expect(new Set(scores)).toContain(9);
  });

  it('spends the last life only in the runs about it and in open play', () => {
    const last = runs.filter((run) => run.start?.get(variable) === 1);
    expect(last.length).toBeGreaterThanOrEqual(8);
    for (const { name } of last) expect(name).toMatch(/^(the game ends: |open play )/);
  });

  /*
   * P is a frame played, O one that is over, R the one that restarts. Worked out by hand
   * from SPEC 4.3, item 4, and the buttons each run names: the three frames before the end
   * are played, whatever the button does.
   */
  it.each([
    ['the button idle, then the earliest restart', 'PPPORPPPP'],
    ['the button tapped on the last frame', 'PPPORPPPP'],
    ['the button held through the end and the restart', 'PPPOOOOOOORPPPPP'],
    ['the button never let go', 'PPPOOOOOOOOOOOO'],
    ['the button first pressed when it is over', 'PPPOOOORPPP'],
    ['a long wait with the sticks moving', `PPP${'O'.repeat(24)}RPPP`],
    ['the other button', 'PPPOOOOOOOORPPP'],
    ['up held through the restart', 'PPPOORPPPPPPP'],
  ])('ends a game with %s', (name, kinds) => {
    const run = named(`the game ends: ${name}`);
    const seen = alone(subject, run);
    expect(seen.kinds).toBe(kinds);
    const restarted = kinds.includes('R') ? 1 : 0;
    expect(run.must).toEqual({ over: 1, restarted });
    // The last life goes on the third frame, and there is a score for a restart to clear.
    expect(seen.frames.map(({ values }) => values.get(variable)).slice(0, 3)).toEqual([1, 1, 0]);
    expect(seen.frames[2]?.values.get('p0_score')).toBe(7);
  });

  it('presses only the button the rule names, but in the run about the other', () => {
    const staged = runs.filter((run) => run.must);
    expect(staged).toHaveLength(9);
    for (const run of staged) {
      const wrong = run.input.filter((sticks) => sticks[other].fire).length;
      expect(wrong > 0, run.name).toBe(run.name.endsWith('the other button'));
      expect(run.input.some((sticks) => sticks[button].fire)).toBe(true);
    }
    // It presses the other one, and lets it go, while the game is over.
    const run = named('the game ends: the other button');
    const over = run.input.slice(3, 11).map((sticks) => (sticks[other].fire ? 'D' : 'U'));
    expect(over.join('')).toBe('UDUDDUDU');
  });

  it('moves the sticks through the long wait', () => {
    const { input } = named('the game ends: a long wait with the sticks moving');
    const moved = input.slice(3).filter(({ joystick1: a, joystick2: b }) => {
      return [a, b].some((s) => s.up || s.down || s.left || s.right);
    });
    expect(moved.length).toBeGreaterThan(3);
  });

  it('plays two whole games from reset, the button held through both ends', () => {
    const run = named('two whole games from reset');
    expect([run.start, run.must]).toEqual([null, { over: 2, restarted: 2 }]);
    const { kinds, frames } = alone(subject, run);
    // Held for the last 5 frames of the first game and 6 after it, then let go; held from
    // the first restart through all of the second game, and the same again.
    expect(kinds).toMatch(/^P{20,}O{8}RP{20,}O{8}RP{12}$/);
    const [one, two] = [...kinds.matchAll(/PO/g)].map(({ index }) => index);
    const restart = kinds.indexOf('R');
    if (one === undefined || two === undefined) throw new Error('two games did not end');
    const down = run.input.map((sticks) => (sticks[button].fire ? 'D' : 'U')).join('');
    expect(down.slice(one - 5, one + 10)).toBe(`U${'D'.repeat(5 + 6)}UUD`);
    expect(down.slice(restart, two + 7)).toBe('D'.repeat(two + 7 - restart));
    // Every life was lost, one at a time, in both.
    const lost = frames.map(({ values }) => values.get(variable) ?? -1);
    const all = Array.from({ length: most + 1 }, (_, i) => most - i);
    expect([...new Set(lost.slice(0, one + 1))]).toEqual(all);
    expect([...new Set(lost.slice(restart, two + 1))]).toEqual(all);
  });

  it('presses both buttons in open play', () => {
    const open = runs.filter(({ name }) => name.startsWith('open play'));
    expect(open.length).toBeGreaterThan(2);
    for (const stick of ['joystick1', 'joystick2'] as const) {
      const down = open.flatMap((run) => run.input).filter((sticks) => sticks[stick].fire);
      const all = open.flatMap((run) => run.input);
      expect(down.length).toBeGreaterThan(all.length / 10);
      expect(down.length).toBeLessThan((all.length * 9) / 10);
    }
  });
});

describe('the lanes stages of a game with lives', () => {
  const text = readFileSync(FROG_LIVES, 'utf8');
  const stages = (changed: string) => {
    const subject = readGame(changed, FROG_LIVES);
    const runs = plan(subject, SOAK_SEED, 0);
    return { subject, runs, names: runs.map(({ name }) => name) };
  };
  const hits = ({ subject, runs }: ReturnType<typeof stages>, name: string) => {
    const run = runs.find((r) => r.name === name);
    if (!run) return null;
    return alone(subject, run).state.events.get('fired: frog hits traffic') ?? 0;
  };

  // The re-squash is two hits on two frames. On the last life the first would be the end.
  it.each([3, 2])('still squash the frog twice running, from start %i', (start) => {
    const found = stages(edited(text, 'start 3', `start ${start}`));
    expect(hits(found, 're-squash')).toBe(2);
  });

  it('leave the re-squash out where the first hit ends the game, and keep the rest', () => {
    const found = stages(edited(text, 'start 3', 'start 1'));
    expect(hits(found, 're-squash')).toBeNull();
    expect(found.names.filter((n) => n.startsWith('gate '))).toHaveLength(64);
    expect(found.names.filter((n) => n.startsWith('hop '))).toHaveLength(21);
    expect(found.names.filter((n) => n.startsWith('the game ends: '))).toHaveLength(8);
    expect(found.names).toContain('two whole games from reset');
  });

  it('hop after the restart only once up has been let go', () => {
    const { subject, runs } = stages(text);
    const run = runs.find((r) => r.name === 'the game ends: up held through the restart');
    if (!run) throw new Error('no such run');
    const lanes = alone(subject, run).frames.map(({ values }) => values.get('frog_lane'));
    // Over, over, restart: lane 9. Up still held for two frames, centred, then up: lane 8.
    expect(lanes.slice(5)).toEqual([9, 9, 9, 9, 8, 8, 8, 8]);
  });

  it('reads the joystick the rule names, not the one that hops', () => {
    const { runs } = stages(edited(text, 'until joystick1', 'until joystick2'));
    const run = runs.find((r) => r.name === 'two whole games from reset');
    expect(run?.input.some(({ joystick2 }) => joystick2.fire)).toBe(true);
    expect(run?.input.some(({ joystick1 }) => joystick1.fire)).toBe(false);
  });

  it('sees overlap as the lanes do', () => {
    const { subject } = stages(text);
    const state = new Interpreter(subject.game, subject.ledger.rows);
    const at = (x: number) => {
      for (const [name, value] of [
        ['frog_lane', 1],
        ['frog_x', 76],
        ['traffic_x_1', x],
      ] as const) {
        state.set(name, value);
      }
      return [
        ownOverlap(state)('frog', 'traffic'),
        lanesTouching(state, subject.game, subject.ledger.rows),
      ];
    };
    expect(at(76)).toEqual([true, true]);
    expect(at(100)).toEqual([false, false]);
  });
});

describe('agreement about a game with lives', () => {
  const { game } = readFixture(FROG_LIVES);
  const run: Run = {
    name: 'x',
    seed: 1,
    budget: 0,
    start: null,
    input: [],
    must: { over: 2, restarted: 1 },
  };
  const events = (over: number, restarted: number): ReadonlyMap<string, number> => {
    const seen = new Map([['life taken: frogs', 9]]);
    if (over) seen.set('game over: frogs', over);
    if (restarted) seen.set('restarted: frogs', restarted);
    return seen;
  };

  it('counts the ends and the restarts', () => {
    expect(gamesEnded(events(3, 2))).toEqual({ over: 3, restarted: 2 });
    expect(gamesEnded(new Map())).toEqual({ over: 0, restarted: 0 });
  });

  it('is refused for a run that did not end and restart as it was staged to', () => {
    expect(() => endedAsPlanned(run, events(2, 1))).not.toThrow();
    expect(() => endedAsPlanned(run, events(2, 0))).toThrow(/"x" agreed, but 2 games ended and 0/);
    expect(() => endedAsPlanned(run, events(1, 1))).toThrow('staged for 2 and 1');
    const { must: _, ...plain } = run;
    expect(() => endedAsPlanned(plain, events(0, 0))).not.toThrow();
  });

  it('is refused over any number of frames with no end, or no restart', () => {
    expect(() => gamesCompared(game, events(1, 1))).not.toThrow();
    expect(() => gamesCompared(game, events(1, 0))).toThrow('1 ends and 0 restarts');
    expect(() => gamesCompared(game, events(0, 0))).toThrow('0 ends and 0 restarts');
    expect(() => gamesCompared({ ...game, runOut: null }, events(0, 0))).not.toThrow();
  });
});
