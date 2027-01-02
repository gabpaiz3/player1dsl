import type { GameIr, RuleAction, SoundIr } from '@player1dsl/compiler';
import { describe, expect, it } from 'vitest';
import { type Direction, IDLE, Interpreter, type Stick, type Sticks } from '../src/index.ts';
import { readFixture } from './support/playtest-lives.ts';
import { channel, SOUNDS, SOUNDS_FIELD, WORKED } from './support/playtest-sound.ts';

/**
 * What each channel holds at the end of a frame, against the sound design
 * (docs/superpowers/specs/2027-01-01-sound-design.md) and SPEC 4.3 and 4.5, with no ROM.
 * Every expected value was worked out by hand from those texts and the two fixtures, and none
 * was taken from what the interpreter said.
 */

const lanes = readFixture(SOUNDS);
const field = readFixture(SOUNDS_FIELD);

const still: Sticks = { joystick1: IDLE, joystick2: IDLE };
const one = (joystick1: Stick): Sticks => ({ ...still, joystick1 });
const press = (...directions: Direction[]): Sticks =>
  one({ ...IDLE, ...Object.fromEntries(directions.map((d) => [d, true])) });
const FIRE = one({ ...IDLE, fire: true });

type State = Readonly<Record<string, number>>;

/** A game part way through, with the frog's stick let go. */
function start({ game, ledger }: typeof lanes, state: State = {}, ir: GameIr = game): Interpreter {
  const interpreter = new Interpreter(ir, ledger.rows);
  if (game.scene.lanes) interpreter.set('frog_held', 0);
  for (const [name, value] of Object.entries(state)) interpreter.set(name, value);
  return interpreter;
}

const both = (state: Interpreter) => [channel(state, 0), channel(state, 1)];

/** One whole frame, and both channels at the end of it. `hit`: whether every pair overlaps. */
function frame(state: Interpreter, sticks: Sticks = still, hit = false): string[] {
  state.beforePicture(sticks);
  state.afterPicture(() => hit);
  return both(state);
}

/** What one channel holds at the end of each of the next frames, in which nothing happens. */
const next = (state: Interpreter, number: 0 | 1, frames: number): string[] =>
  Array.from({ length: frames }, () => frame(state)[number] ?? '');

const {
  hop: HOP,
  splat: SPLAT,
  crossed: CROSSED,
  lost: LOST,
  thud: THUD,
  knock: KNOCK,
  wall: WALL,
  miss: MISS,
} = WORKED;

/** The lanes game with its `hop` sound described another way. */
function hopping(...lines: Partial<SoundIr['lines'][number]>[]): Interpreter {
  const plain = { kind: 'tone', pitch: 12, toPitch: null, volume: 6, fading: false, frames: 4 };
  const span = lanes.game.cartridgeSpan;
  const made = lines.map((line) => ({ ...plain, span, ...line })) as SoundIr['lines'];
  const sounds = lanes.game.sounds.map((s) => (s.name === 'hop' ? { ...s, lines: made } : s));
  return start(lanes, {}, { ...lanes.game, sounds });
}

/** A frog one hop below the goal, and one on its last life. */
const BELOW_GOAL = { frog_lane: 1 };
const LAST_LIFE = { frogs_lives: 1 };
/** A puck that reaches the left edge, or the top one, on the next frame. */
const AT_LEFT = { puck_x: 1, puck_vx: -1 };
const AT_TOP = { puck_y: 172, puck_vy: 1 };

describe('each frame of a sound', () => {
  it('is silence before anything plays', () => {
    const state = new Interpreter(lanes.game, lanes.ledger.rows);
    expect(both(state)).toEqual(['-', '-']);
    expect(frame(state)).toEqual(['-', '-']);
  });

  // Design: "The frame in which it runs is the sound's first." And then each of its lines,
  // "played one after another", and silence after the last.
  it.each([
    ['hop', lanes, {}, press('up'), false, 0, HOP],
    ['splat', lanes, {}, still, true, 1, SPLAT],
    ['crossed', lanes, BELOW_GOAL, press('up'), false, 1, CROSSED],
    ['lost', lanes, LAST_LIFE, still, true, 1, LOST],
    ['thud', lanes, LAST_LIFE, still, true, 0, THUD],
    ['knock', field, {}, still, true, 1, KNOCK],
    ['wall', field, AT_TOP, still, false, 1, WALL],
    ['miss', field, AT_LEFT, still, false, 1, MISS],
  ] as const)('%s', (_, game, from, sticks, hit, number, wanted) => {
    const state = start(game, from);
    const first = frame(state, sticks, hit)[number];
    expect([first, ...next(state, number, wanted.length + 1)]).toEqual([...wanted, '-', '-']);
  });

  /*
   * Design: "P + (Q - P) x i / (N - 1), rounded to the nearest whole number, and halves rounded
   * up", and "What is rounded is the pitch itself, not the change in it". 12 to 11 over three
   * frames is 12, 11.5 and 11: the change is -0.5, which rounds up to 0 or away to -1.
   */
  it.each([
    ['up, through a half', { pitch: 11, toPitch: 12, frames: 3 }, [11, 12, 12]],
    ['down, through a half', { pitch: 12, toPitch: 11, frames: 3 }, [12, 12, 11]],
    ['to the top in two frames', { pitch: 0, toPitch: 31, frames: 2 }, [0, 31]],
    [
      // Above 11.5 until frame 29, which has 12 - 29/59.
      'by one, over 60 frames',
      { pitch: 12, toPitch: 11, frames: 60 },
      [...Array(30).fill(12), ...Array(30).fill(11)],
    ],
  ])('slides %s', (_, line, wanted) => {
    const state = hopping(line);
    const first = frame(state, press('up'))[0];
    const heard = [first, ...next(state, 0, wanted.length)];
    expect(heard).toEqual([...wanted.map((pitch) => `tone ${pitch}/6`), '-']);
  });

  // Design: "V x (N - i) / N, rounded up, so the last frame can still be heard."
  it.each([
    ['from 2 over 4 frames', { volume: 2, frames: 4 }, [2, 2, 1, 1]],
    ['from 15 over 2', { volume: 15, frames: 2 }, [15, 8]],
    ['from 2 over 60', { volume: 2, frames: 60 }, [...Array(30).fill(2), ...Array(30).fill(1)]],
  ])('fades %s', (_, line, wanted) => {
    const state = hopping({ ...line, fading: true });
    const first = frame(state, press('up'))[0];
    const heard = [first, ...next(state, 0, wanted.length)];
    expect(heard).toEqual([...wanted.map((volume) => `tone 12/${volume}`), '-']);
  });

  it('can be one alone', () => {
    const state = hopping({ frames: 1 });
    expect([frame(state, press('up'))[0], ...next(state, 0, 2)]).toEqual(['tone 12/6', '-', '-']);
  });

  it('says which sound it is of, and where in it', () => {
    const state = start(lanes, BELOW_GOAL);
    frame(state, press('up'));
    next(state, 1, 11);
    expect(state.heard(1)).toEqual({
      sound: 'crossed',
      frame: 12,
      frames: 20,
      kind: 'low tone',
      pitch: 24,
      volume: 8,
    });
  });
});

describe('a sound cut off', () => {
  /*
   * Design: "It cuts off whatever its channel is playing, the same sound included, which
   * starts again." The hop is four frames: again on its third, on its last, on the first
   * frame after it, and on the one after that.
   */
  it.each([2, 3, 4, 5])('by itself, %i frames after it started', (after) => {
    const state = hopping({ toPitch: 9 });
    const falling = ['tone 12/6', 'tone 11/6', 'tone 10/6', 'tone 9/6'];
    const first = frame(state, press('up'))[0];
    const before = [first, ...next(state, 0, after - 1)];
    expect(before).toEqual([...falling, '-'].slice(0, after));
    const again = [frame(state, press('up'))[0], ...next(state, 0, 4)];
    expect(again).toEqual([...falling, '-']);
  });

  // "The other channel plays on."
  it('by another on its channel, and not by one on the other', () => {
    const state = start(lanes, BELOW_GOAL);
    expect(frame(state, press('up'))).toEqual([HOP[0], CROSSED[0]]);
    expect(frame(state)).toEqual([HOP[1], CROSSED[1]]);
    expect(frame(state, still, true)).toEqual([HOP[2], SPLAT[0]]);
    expect(frame(state)).toEqual([HOP[3], SPLAT[1]]);
    expect(frame(state, press('up'))).toEqual([HOP[0], SPLAT[2]]);
    expect(next(state, 1, 12)).toEqual([...SPLAT.slice(3), '-']);
  });

  /*
   * "If two *rules* play on one channel in one frame, the later one is heard." Later is SPEC
   * 4.3's order of kinds: `touches`, `hops`, `reaches`, the picture, `hits`, `run out`.
   */
  it('by a later rule of the same frame: reaches after hops', () => {
    const sounds = lanes.game.sounds.map((s) => ({ ...s, channel: 0 as const }));
    const ir = {
      ...lanes.game,
      sounds,
      runOut: lanes.game.runOut && { ...lanes.game.runOut, plays: [] },
    };
    const state = start(lanes, BELOW_GOAL, ir);
    expect(frame(state, press('up'))).toEqual([CROSSED[0], '-']);
  });

  it('by a later rule of the same frame: hits after reaches, and run out after hits', () => {
    const state = start(lanes, BELOW_GOAL);
    expect(frame(state, press('up'), true)).toEqual([HOP[0], SPLAT[0]]);
    const last = start(lanes, { ...BELOW_GOAL, ...LAST_LIFE });
    expect(frame(last, press('up'), true)).toEqual([THUD[0], LOST[0]]);
  });

  it('by a later rule of the same frame: hits after touches', () => {
    const state = start(field, AT_TOP);
    state.beforePicture(still);
    expect(channel(state, 1)).toBe(WALL[0]);
    state.afterPicture((_, b) => b === 'paddle1');
    expect(both(state)).toEqual(['-', 'tone 8/6']);
  });

  // "Rules of one kind run in the order they are written."
  it('by the later written of two rules of one kind', () => {
    const [hit] = lanes.game.collisions;
    const play = (sound: string): RuleAction => ({
      kind: 'play',
      sound,
      span: lanes.game.cartridgeSpan,
    });
    const rule = (sound: string, debounce: string) => ({
      a: 'frog',
      b: 'traffic',
      debounce,
      actions: [play(sound)],
      span: lanes.game.cartridgeSpan,
    });
    expect(hit?.debounce).toBe('frog_traffic_hit');
    const first = rule('crossed', 'frog_traffic_hit');
    // Any other flag will do: nothing here reads the stick.
    const second = rule('splat', 'frog_held');
    for (const [collisions, heard] of [
      [[first, second], SPLAT[0]],
      [[second, first], CROSSED[0]],
    ] as const) {
      expect(frame(start(lanes, {}, { ...lanes.game, collisions }), still, true)[1]).toBe(heard);
    }
  });
});

describe('when CROSSER hops', () => {
  // SPEC 4.3: "runs on each frame that a hop moves the crosser, up, down or sideways."
  it.each(['up', 'down', 'left', 'right'] as const)('fires for a hop %s', (direction) => {
    const state = start(lanes, { frog_lane: 5 });
    expect(frame(state, press(direction))).toEqual([HOP[0], '-']);
  });

  // "A press that moves it nowhere, at an edge or with the stick still held, does not count."
  it.each([
    ['up from the goal', { frog_lane: 0 }, 'up'],
    ['down from the start', { frog_lane: 9 }, 'down'],
    ['left at x 7', { frog_x: 7 }, 'left'],
    ['right at x 142', { frog_x: 142 }, 'right'],
    ['up with the stick held', { frog_held: 1 }, 'up'],
  ] as const)('does not fire for a press %s', (_, from, direction) => {
    const state = start(lanes, from);
    expect(frame(state, press(direction))).toEqual(['-', '-']);
  });

  it('fires once for a stick held down', () => {
    const state = start(lanes);
    const heard = [0, 1, 2, 3, 4, 5].map(() => frame(state, press('up'))[0]);
    expect(heard).toEqual([...HOP, '-', '-']);
  });

  // "It comes after `every frame` and before `reaches`. So a hop into the goal counts, though
  // the frog is then sent back."
  it('fires for a hop into the goal, before the frog is sent back', () => {
    const state = start(lanes, BELOW_GOAL);
    expect(frame(state, press('up'))[0]).toBe(HOP[0]);
    expect(state.get('frog_lane')).toBe(9);
  });

  it('fires before the picture', () => {
    const state = start(lanes);
    state.beforePicture(press('up'));
    expect(channel(state, 0)).toBe(HOP[0]);
  });
});

describe('sound and the end of a game', () => {
  /** Sound in the last frame of a game and the frames after it, with no sound for the end. */
  const plain = {
    ...lanes.game,
    runOut: lanes.game.runOut && { ...lanes.game.runOut, plays: [] },
  };

  // SPEC 4.3, item 3: "A sound that is already playing is the one thing that goes on: it plays
  // to its end and then its channel is silent."
  it('a hop and a splat finish while the game is over', () => {
    const state = start(lanes, LAST_LIFE, plain);
    expect(frame(state, press('up'), true)).toEqual([HOP[0], SPLAT[0]]);
    for (let i = 1; i <= 16; i += 1) {
      expect(frame(state)).toEqual([HOP[i] ?? '-', SPLAT[i] ?? '-']);
      expect(state.kind).toBe('over');
    }
  });

  // "Nothing starts a new one."
  it('nothing plays while the game is over', () => {
    const state = start(lanes, LAST_LIFE, plain);
    frame(state, still, true);
    next(state, 0, 20);
    for (const sticks of [press('up'), still, press('left')]) {
      expect(frame(state, sticks, true)).toEqual(['-', '-']);
    }
  });

  // Item 5: "Both sound channels are silenced too, before any rule of the frame."
  it('a restart silences both channels', () => {
    const state = start(lanes, LAST_LIFE);
    expect(frame(state, still, true)).toEqual([THUD[0], LOST[0]]);
    expect(frame(state)).toEqual([THUD[1], LOST[1]]);
    expect(frame(state, FIRE)).toEqual(['-', '-']);
    expect(state.kind).toBe('restart');
    expect(frame(state)).toEqual(['-', '-']);
  });

  // The plan's second easily forgotten input. Held, the button restarts nothing, and the
  // sounds of the end go on until the restart it gives once let go and pressed again.
  it('the button held through the end cuts nothing off', () => {
    const state = start(lanes, LAST_LIFE);
    expect(frame(state, FIRE, true)).toEqual([THUD[0], LOST[0]]);
    for (const i of [1, 2, 3, 4]) expect(frame(state, FIRE)).toEqual([THUD[i], LOST[i]]);
    expect(frame(state)).toEqual([THUD[5], LOST[5]]);
    expect(frame(state, FIRE)).toEqual(['-', '-']);
  });

  // Item 5 again: "so a sound its `hits` rules start is heard".
  it('a hit in the restart frame is heard', () => {
    const state = start(lanes, LAST_LIFE);
    frame(state, still, true);
    frame(state);
    expect(frame(state, FIRE, true)).toEqual(['-', SPLAT[0]]);
    expect(state.get('frogs_lives')).toBe(2);
    expect(frame(state)).toEqual(['-', SPLAT[1]]);
  });
});

describe('the channels', () => {
  it('a game that uses only channel 1 never sounds on channel 0', () => {
    const state = start(field, AT_LEFT);
    for (let i = 0; i < 200; i += 1) expect(frame(state, still, i % 50 === 0)[0]).toBe('-');
    expect(state.events.get('played: miss')).toBeGreaterThan(0);
  });

  // A planner tries something and goes back, and what it tried must not still be heard.
  it('go back with everything else', () => {
    const state = start(lanes);
    frame(state, press('up'));
    const before = state.moment();
    expect(frame(state, still, true)).toEqual([HOP[1], SPLAT[0]]);
    next(state, 0, 5);
    state.goBack(before);
    expect(both(state)).toEqual([HOP[0], '-']);
    expect(frame(state)).toEqual([HOP[1], '-']);
  });

  it('are counted: played, cut off, and heard to the end', () => {
    const state = start(lanes, BELOW_GOAL);
    frame(state, press('up'));
    frame(state, still, true);
    next(state, 0, 20);
    const sound = [...state.events].filter(([name]) => /^(played|cut off|finished): /.test(name));
    expect(Object.fromEntries(sound)).toEqual({
      'played: hop': 1,
      'played: crossed': 1,
      'played: splat': 1,
      'cut off: crossed': 1,
      'finished: hop': 1,
      'finished: splat': 1,
    });
  });
});
