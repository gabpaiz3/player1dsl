import { build, check } from '@player1dsl/compiler';
import { parse } from '@player1dsl/parser';
import { describe, expect, it } from 'vitest';
import { edit, read, rules } from '../../compiler/test/support/lane-scenes.ts';
import { Machine, registerName } from '../src/index.ts';
import { type Input, LivesPlay, patch } from './support/lives-play.ts';

/**
 * Sound, as the ROM plays it: the right one on the right frame, for as long as it should, and
 * every frame 262 lines (docs/superpowers/specs/2027-01-01-sound-design.md; SPEC 4.3 and 4.5).
 *
 * The emulator makes no sound, but it holds what was written to the sound registers. Each
 * channel is read at the end of a frame by the bits the chip reads: 4 of `AUDC`, 5 of `AUDF`, 4
 * of `AUDV`. What each sound should be is worked by hand from the design, never by the lowering.
 */

const LANES = read('tests/fixtures/p1/sounds.p1');
const FIELD = read('tests/fixtures/p1/sounds-field.p1');

const SILENT = '-';
/** One channel: `AUDC/pitch/volume`, with the pitch as the author numbers it, or silence. */
function heard(machine: Machine, channel: 0 | 1): string {
  const at = (register: number, bits: number) =>
    (machine.tia.registers[register + channel] ?? 0) & bits;
  const volume = at(0x19, 0x0f);
  return volume === 0 ? SILENT : `${at(0x15, 0x0f)}/${31 - at(0x17, 0x1f)}/${volume}`;
}

/** Both channels at the end of each of `n` frames, the first with `input` and the rest idle. */
function listen(play: LivesPlay, n: number, input: Input = {}, rest: Input = {}) {
  const both: [string[], string[]] = [[], []];
  for (let i = 0; i < n; i += 1) {
    play.frame(i === 0 ? input : rest);
    both[0].push(heard(play.machine, 0));
    both[1].push(heard(play.machine, 1));
  }
  return both;
}

const held = (n: number, one: string): string[] => Array<string>(n).fill(one);
const silence = (n: number) => held(n, SILENT);
const steps = (control: number, pitches: readonly number[], volumes: readonly number[]) =>
  pitches.map((pitch, i) => `${control}/${pitch}/${volumes[i]}`);

// The fixtures' sounds, worked by hand: pitch P + (Q - P)i/(N - 1), halves up, and volume
// V(N - i)/N rounded up.
const HOP = held(4, '4/12/6');
const SPLAT = steps(
  8,
  [12, 11, 10, 10, 9, 8, 7, 7, 6, 5, 4, 4, 3, 2],
  [10, 10, 9, 8, 8, 7, 6, 5, 5, 4, 3, 3, 2, 1],
);
const CROSSED = [
  ...held(5, '12/14/8'),
  ...held(5, '12/19/8'),
  ...steps(12, Array(10).fill(24), [8, 8, 7, 6, 5, 4, 4, 3, 2, 1]),
];
const LOST = [
  ...steps(1, [20, 19, 18, 17, 16, 15, 13, 12, 11, 10, 9, 8], Array(12).fill(12)),
  ...steps(3, Array(20).fill(6), [8, 8, 8, 7, 7, 6, 6, 6, 5, 5, 4, 4, 4, 3, 3, 2, 2, 2, 1, 1]),
];
const THUD = steps(12, Array(10).fill(6), [9, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
const KNOCK = held(3, '4/8/6');
const WALL = steps(12, [18, 19, 21, 22], Array(4).fill(5));
// 10 - 9i/11: 10, 9.18, 8.36, 7.55, 6.73, 5.91, 5.09, 4.27, 3.45, 2.64, 1.82, 1.
const MISS = [
  ...steps(1, [10, 9, 8, 8, 7, 6, 5, 4, 3, 3, 2, 1], Array(12).fill(8)),
  ...steps(
    3,
    Array(24).fill(9),
    [8, 8, 8, 7, 7, 7, 6, 6, 6, 5, 5, 5, 4, 4, 4, 3, 3, 3, 2, 2, 2, 1, 1, 1],
  ),
];

/** Put that lane's car on the frog. It is hit, and returned to the start, in the next frame. */
const squash = (play: LivesPlay) => play.write({ frog_lane: 8, frog_x: 76, traffic_x_8: 78 });
/** One hop from the goal. */
const nearGoal = (play: LivesPlay) => play.write({ frog_lane: 1, frog_x: 76 });

describe('a sound starts on the frame its rule runs, and lasts as long as it is written', () => {
  it('a silent game is silent, on both channels and from the first frame', () => {
    const play = new LivesPlay(LANES);
    expect([0, 1].map((c) => heard(play.machine, c as 0 | 1))).toEqual([SILENT, SILENT]);
    expect(listen(play, 300)).toEqual([silence(300), silence(300)]);
    expect(play.long()).toEqual([]);
  });

  const hop = (text: string, edit?: (source: string) => string) =>
    listen(new LivesPlay(text, edit), 8, { stick: 'up' });

  it('a hop: four frames on channel 0, and then silence', () => {
    expect(hop(LANES)).toEqual([[...HOP, ...silence(4)], silence(8)]);
  });

  it('known positive: one frame too long is seen', () => {
    const longer = edit(LANES, 'volume 6 for 4 frames', 'volume 6 for 5 frames');
    expect(hop(longer)[0]).toEqual([...HOP, '4/12/6', ...silence(3)]);
  });

  it('a squash: a slide and a fade together, on channel 1', () => {
    const play = new LivesPlay(LANES);
    squash(play);
    expect(listen(play, 20)).toEqual([silence(20), [...SPLAT, ...silence(6)]]);
  });

  it('the goal: three lines one after another, and the hop beside them', () => {
    const play = new LivesPlay(LANES);
    nearGoal(play);
    const [zero, one] = listen(play, 24, { stick: 'up' });
    expect(zero).toEqual([...HOP, ...silence(20)]);
    expect(one).toEqual([...CROSSED, ...silence(4)]);
    expect(play.read('p0_score')).toBe(1);
  });

  it('a hop into a car: both on one frame, one from before the picture and one after', () => {
    const play = new LivesPlay(LANES);
    play.write({ frog_x: 76, traffic_x_8: 78 });
    const [zero, one] = listen(play, 20, { stick: 'up' });
    expect([zero, one]).toEqual([
      [...HOP, ...silence(16)],
      [...SPLAT, ...silence(6)],
    ]);
  });

  it('changing each thing the source says changes the sound as written', () => {
    const line = 'tone pitch 12 volume 6 for 4 frames';
    const changed = (to: string) => hop(edit(LANES, line, to))[0].slice(0, 5);
    expect(changed('buzz pitch 12 volume 6 for 4 frames')).toEqual([...held(4, '1/12/6'), '-']);
    expect(changed('tone pitch 31 volume 6 for 4 frames')).toEqual([...held(4, '4/31/6'), '-']);
    expect(changed('tone pitch 0 volume 15 for 4 frames')).toEqual([...held(4, '4/0/15'), '-']);
    expect(changed('tone pitch 12 volume 6 for 1 frames')).toEqual(['4/12/6', ...silence(4)]);
    const moved = hop(edit(LANES, 'sound hop:', 'sound hop channel 1:'));
    expect(moved).toEqual([silence(8), [...HOP, ...silence(4)]]);
  });

  it('a slide down by one pitch over 60 frames, and a fade from 2', () => {
    const line = 'tone pitch 12 volume 6 for 4 frames';
    const play = new LivesPlay(
      edit(LANES, line, 'noise pitch 9 to 8 volume 2 fading for 60 frames'),
    );
    const [zero] = listen(play, 62, { stick: 'up' });
    expect(zero).toEqual([...held(30, '8/9/2'), ...held(30, '8/8/1'), ...silence(2)]);
  });

  /** One byte holds the entry: the 240th is where an index would wrap, or find no end. */
  it('the last of 240 frames ends like any other', () => {
    const long = edit(
      LANES,
      '  low tone pitch 6 volume 9 fading for 10 frames\n',
      `${'  low tone pitch 6 volume 9 for 60 frames\n'.repeat(2)}  low tone pitch 6 volume 9 for 50 frames\n`,
    );
    const play = new LivesPlay(long);
    play.write({ frogs_lives: 1 });
    squash(play);
    expect(listen(play, 175)[0]).toEqual([...held(170, '12/6/9'), ...silence(5)]);
  });
});

describe('a play cuts off its own channel and no other', () => {
  it.each([1, 3, 4, 6])('the same sound again, %i frames in', (after) => {
    const play = new LivesPlay(LANES);
    const first = listen(play, after, { stick: 'up' })[0];
    // The stick is centred in between, or it is one press.
    if (after === 1) play.write({ frog_held: 0 });
    const again = listen(play, 6, { stick: 'up' })[0];
    expect(first).toEqual([...HOP, ...silence(3)].slice(0, after));
    expect(again).toEqual([...HOP, ...silence(2)]);
  });

  /** Counted from 0, frame 13 is the splat's last and 14 the first it is silent on. */
  it.each([1, 13, 14])('a splat restarted by itself %i frames in', (after) => {
    const play = new LivesPlay(LANES);
    squash(play);
    expect(listen(play, after)[1]).toEqual(SPLAT.slice(0, after));
    squash(play);
    expect(listen(play, 16)[1]).toEqual([...SPLAT, ...silence(2)]);
  });

  it('another sound takes the channel, and the other channel plays on', () => {
    const play = new LivesPlay(LANES);
    squash(play);
    expect(listen(play, 4)[1]).toEqual(SPLAT.slice(0, 4));
    nearGoal(play);
    expect(listen(play, 2, { stick: 'up' })).toEqual([HOP.slice(0, 2), CROSSED.slice(0, 2)]);
    squash(play);
    expect(listen(play, 4)).toEqual([[...HOP.slice(2), ...silence(2)], SPLAT.slice(0, 4)]);
  });

  it('two rules on one channel in one frame: the later is heard', () => {
    // `reaches` is after `hops`.
    const crossed = new LivesPlay(edit(LANES, 'sound crossed channel 1:', 'sound crossed:'));
    nearGoal(crossed);
    expect(listen(crossed, 21, { stick: 'up' })[0]).toEqual([...CROSSED, SILENT]);
    // `hits` is after both, on the other side of the picture.
    const splat = new LivesPlay(edit(LANES, 'sound splat channel 1:', 'sound splat:'));
    splat.write({ frog_x: 76, traffic_x_8: 78 });
    expect(listen(splat, 15, { stick: 'up' })[0]).toEqual([...SPLAT, SILENT]);
  });
});

// --- hops --------------------------------------------------------------------

/** What `stick` makes of a frog at `lane` and `x`: whether it moved, and whether it was heard. */
function press(text: string, lane: number, x: number, stick: Input['stick'], stuck = false) {
  const play = new LivesPlay(text);
  play.write({ frog_lane: lane, frog_x: x, frog_held: stuck ? 1 : 0, traffic_x_8: 0 });
  const [[sound]] = listen(play, 1, { stick });
  const moved = play.read('frog_lane') !== lane || play.read('frog_x') !== x;
  return { moved, sound: sound !== SILENT };
}

const YES = { moved: true, sound: true };
const NO = { moved: false, sound: false };

describe('`when CROSSER hops` is every hop that moves it, and no other press', () => {
  /** With no `reaches` rule the gate has to load its own 0. Neither fixture has that. */
  const ALONE = edit(
    edit(
      LANES,
      'when frog reaches goal:\n  play crossed\n  score p0 += 1\n  frog returns to start\n',
      '',
    ),
    '  play splat\n',
    '  play crossed\n',
  ).replace(/\nsound splat channel 1:\n.*\n/, '\n');

  it.each([
    ['sounds.p1', LANES],
    ['with no `reaches` rule', ALONE],
  ])('%s: up, down, left and right, to the last place each can go', (_, text) => {
    expect(press(text, 9, 76, 'up')).toEqual(YES);
    expect(press(text, 2, 76, 'up')).toEqual(YES);
    expect(press(text, 0, 76, 'down')).toEqual(YES);
    expect(press(text, 8, 60, 'down')).toEqual(YES);
    expect(press(text, 9, 8, 'left')).toEqual(YES); // to x 0
    expect(press(text, 9, 141, 'right')).toEqual(YES);
  });

  it.each([
    ['sounds.p1', LANES],
    ['with no `reaches` rule', ALONE],
  ])('%s: not at an edge, held, or with nothing pressed', (_, text) => {
    expect(press(text, 0, 76, 'up')).toEqual(NO);
    expect(press(text, 9, 76, 'down')).toEqual(NO);
    expect(press(text, 9, 7, 'left')).toEqual(NO);
    expect(press(text, 9, 142, 'right')).toEqual(NO);
    for (const stick of ['up', 'left', 'right'] as const) {
      expect(press(text, 9, 76, stick, true)).toEqual(NO);
    }
    expect(press(text, 9, 76, undefined)).toEqual(NO);
  });

  it('into the goal from the lane below: heard, though the frog is sent back', () => {
    const play = new LivesPlay(ALONE);
    nearGoal(play);
    expect(listen(play, 1, { stick: 'up' })[0]).toEqual(['4/12/6']);
    expect(play.read('frog_lane')).toBe(0);
  });

  it('once a press: holding the stick does not play it again', () => {
    const play = new LivesPlay(LANES);
    const [zero] = listen(play, 30, { stick: 'up' }, { stick: 'up' });
    expect(zero).toEqual([...HOP, ...silence(26)]);
  });
});

// --- the end of a game -------------------------------------------------------

type Patch = (source: string) => string;

/** sounds.p1 with its last life taken, and what is heard from that frame on. */
function ending(n: number, patched?: Patch, rest: Input = {}) {
  const play = new LivesPlay(LANES, patched);
  play.write({ frogs_lives: 1 });
  squash(play);
  const both = listen(play, n, rest, rest);
  if (play.lives !== 0 && rest.fire === undefined) throw new Error('the game did not end');
  return { play, both };
}

/** The lines of the player, and the source without them. */
function playerOf(source: string): { player: string; without: string } {
  const from = source.indexOf('; channel 0: this frame of its sound, or silence');
  const last = source.indexOf('    stx sound1At\n    sta WSYNC\n', from);
  if (from < 0 || last < 0) throw new Error('no player for both channels in the source');
  const to = last + '    stx sound1At\n    sta WSYNC\n'.length;
  return { player: source.slice(from, to), without: source.slice(0, from) + source.slice(to) };
}

/** The player moved into the live arm, and the frozen one padded to match. */
const insideTheGate: Patch = (source) => {
  const { player, without } = playerOf(source);
  const live = patch(without, '    jmp .overDone\n', `${player}    jmp .overDone\n`);
  return patch(live, '\n.overDone\n', '\n    sta WSYNC\n    sta WSYNC\n.overDone\n');
};

describe('the end of a game', () => {
  const PLAYED = [
    [...THUD, ...silence(90)],
    [...LOST, ...silence(68)],
  ];

  it('its sounds start on the frame that ends it, play out, and leave silence', () => {
    const { play, both } = ending(100);
    expect(both).toEqual(PLAYED);
    expect([play.over, play.long()]).toEqual([2, []]);
  });

  it('and with fire held since before it, which does not restart', () => {
    const { play, both } = ending(100, undefined, { fire: true });
    expect([both, play.over, play.lives]).toEqual([PLAYED, 1, 0]);
  });

  it('known positive: a player inside the gate drones until fire', () => {
    const { play, both } = ending(100, insideTheGate);
    expect(both).toEqual([held(100, '12/6/9'), held(100, '1/20/12')]);
    expect(play.long()).toEqual([]); // no frame's length shows it
  });

  /** The same game whose end plays nothing, so that what was playing is not cut off. */
  const QUIET_END = edit(LANES, '  play lost\n  play thud\n', '')
    .replace(/\nsound lost channel 1:\n(?: {2}.*\n)+/, '\n')
    .replace(/\nsound thud channel 0:\n(?: {2}.*\n)+/, '\n');

  it('a sound from before the end goes on when the end plays none on its channel', () => {
    const play = new LivesPlay(QUIET_END);
    play.write({ frogs_lives: 1, frog_x: 76, traffic_x_8: 78 });
    expect(listen(play, 20, { stick: 'up' })).toEqual([
      [...HOP, ...silence(16)],
      [...SPLAT, ...silence(6)],
    ]);
    expect(play.over).not.toBe(0);
  });

  /** A hop two frames old when the last life goes, and fire held from before either. */
  const heldOver = (patched?: Patch) => {
    const play = new LivesPlay(QUIET_END, patched);
    listen(play, 3, { fire: true }, { fire: true });
    const before = listen(play, 2, { stick: 'up', fire: true }, { fire: true });
    expect([before, play.over]).toEqual([[HOP.slice(0, 2), silence(2)], 0]);
    play.write({ frogs_lives: 1 });
    squash(play);
    return { play, after: listen(play, 30, { fire: true }, { fire: true }) };
  };

  it('a sound already playing finishes, with fire held since before the last life went', () => {
    const { play, after } = heldOver();
    expect(after).toEqual([
      [...HOP.slice(2), ...silence(28)],
      [...SPLAT, ...silence(16)],
    ]);
    expect([play.over, play.lives, play.long()]).toEqual([1, 0, []]); // not restarted
  });

  it('known positive: a player inside the gate never finishes it', () => {
    expect(heldOver(insideTheGate).after).toEqual([held(30, '4/12/6'), held(30, '8/12/10')]);
  });
});

/** Restarted on the third frame of the end's sounds, and what is heard from that frame. */
function restarted(n: number, patched?: Patch) {
  const { play, both } = ending(2, patched);
  expect(both).toEqual([THUD.slice(0, 2), LOST.slice(0, 2)]);
  const after = listen(play, n, { fire: true });
  if (play.over !== 0) throw new Error('the game did not restart');
  return { play, after };
}

/** One store taken out of the restart. */
const keeps =
  (name: string): Patch =>
  (source) => {
    const from = source.indexOf('; a new game: everything the game declares');
    const to = source.indexOf('\n.blankDone\n', from);
    if (from < 0 || to < 0) throw new Error('no restart in the source');
    const arm = patch(source.slice(from, to), `    sta ${name}\n`, '');
    return source.slice(0, from) + arm + source.slice(to);
  };

describe('a restart silences both channels', () => {
  it('on its own frame, and for good', () => {
    const { play, after } = restarted(40);
    expect(after).toEqual([silence(40), silence(40)]);
    expect(play.long()).toEqual([]);
  });

  it('known positive: a channel whose byte is not put back plays on', () => {
    expect(restarted(3, keeps('sound0At')).after).toEqual([THUD.slice(2, 5), silence(3)]);
    expect(restarted(3, keeps('sound1At')).after).toEqual([silence(3), LOST.slice(2, 5)]);
  });

  /**
   * Two paddles in one place touch in every picture, so the restart frame's own `hits` rule
   * fires (SPEC 4.3, item 6), after its channel was silenced. `bump` slides, to show its start.
   */
  it('before its `hits` rules: a sound one of them starts is heard, from its first frame', () => {
    const lives = read('tests/fixtures/p1/lives/rally-lives.p1');
    const near = edit(
      edit(lives, 'at (133, 90)', 'at (8, 90)'),
      'start 2 color hud',
      'start 1 color hud',
    );
    const text = rules(
      edit(
        near,
        '\nscene court:',
        '\nsound bump:\n  tone pitch 10 to 19 volume 6 for 10 frames\n\nscene court:',
      ),
      'when paddle0 hits paddle1:\n  play bump\n  lives tries -= 1\n\n' +
        'when tries run out:\n  game over color red until joystick2 fires\n',
    );
    const bump = Array.from({ length: 10 }, (_, i) => `4/${10 + i}/6`);
    const play = new LivesPlay(text);
    // It was over on the first frame any rule ran, which was before this.
    if (play.over === 0) throw new Error('the paddles should touch from the first frame');
    const before = listen(play, 3)[0];
    expect(before).toEqual(bump.slice(Number(before[0]?.split('/')[1]) - 10).slice(0, 3));
    expect(listen(play, 12, { fire2: true })[0]).toEqual([...bump, ...silence(2)]);
    expect(play.long()).toEqual([]);
  });
});

// --- every frame, and where the writes land ------------------------------------

const shape = (f: ReturnType<Machine['runFrame']>) =>
  `${f.scanlines} = ${f.vsyncLines}/${f.vblankLines}/${f.visibleLines}/${f.overscanLines}`;
const WHOLE = '262 = 3/37/192/30';

/** sounds.p1 played hard: hops all the time, staged squashes and crossings, ends and restarts. */
function crossing(text: string, frames: number, patched?: Patch) {
  const play = new LivesPlay(text, patched);
  const seen = { together: 0, overs: 0, restarts: 0, silent: 0, kinds: new Set<string>() };
  const lengths = new Set<string>();
  for (let i = 0; i < frames; i += 1) {
    const over = play.over;
    if (over === 0 && i % 31 === 7) squash(play);
    if (over === 0 && i % 31 === 20) nearGoal(play);
    const stick = (['up', undefined, 'left', undefined, 'down', undefined, 'right'] as const)[
      i % 7
    ];
    play.frame({ stick, fire: i % 23 === 0 });
    lengths.add(String(play.lengths.at(-1)));
    const both = [heard(play.machine, 0), heard(play.machine, 1)];
    for (const one of both) seen.kinds.add(one.split('/')[0] ?? '');
    if (!both.includes(SILENT)) seen.together += 1;
    if (both.every((one) => one === SILENT)) seen.silent += 1;
    if (over === 0 && play.over !== 0) seen.overs += 1;
    if (over !== 0 && play.over === 0) seen.restarts += 1;
  }
  return { seen, lengths: [...lengths] };
}

/** A silent frame of channel 0 that skips its line: the fault FRAME-1 is most likely to have. */
const idleShort: Patch = (source) =>
  patch(
    source,
    '    stx sound0At\n    sta WSYNC\n',
    '    stx sound0At\n    beq .idleShort\n    sta WSYNC\n.idleShort\n',
  );

describe('FRAME-1: 262 lines on every frame', () => {
  it('with no sound, one and two, and through game overs and restarts', () => {
    const { seen, lengths } = crossing(LANES, 3000);
    expect(lengths).toEqual(['262']);
    // Each of those did happen.
    expect([...seen.kinds].sort()).toEqual(['-', '1', '12', '3', '4', '8']);
    for (const count of [seen.together, seen.silent]) expect(count).toBeGreaterThan(50);
    for (const count of [seen.overs, seen.restarts]) expect(count).toBeGreaterThan(5);
  }, 60_000);

  it('known positive: an idle player one line short', () => {
    expect(crossing(LANES, 200, idleShort).lengths.sort()).toEqual(['261', '262']);
  });

  /** sounds-field with no `hits` rule: the player is all there is in overscan. */
  const TOUCHES = edit(
    FIELD.replace(/when puck hits paddle\d:\n {2}play knock\n {2}puck.vx = -puck.vx\n\n/g, ''),
    'sound knock channel 1:\n  tone pitch 8 volume 6 for 3 frames\n\n',
    '',
  );

  it.each([
    ['sounds.p1', LANES, 2],
    ['sounds-field.p1', FIELD, 1],
    ['no `hits` rule', TOUCHES, 1],
  ])('%s: split 3/37/192/30, and each channel written once, in overscan', (_, text, channels) => {
    const play = new LivesPlay(text);
    const wrong: string[] = [];
    for (let i = 0; i < 400; i += 1) {
      const frame = play.machine.runFrame({ trace: true });
      if (shape(frame) !== WHOLE) wrong.push(`frame ${i}: ${shape(frame)}`);
      const writes = (frame.writes ?? []).filter((w) => /^AUD/.test(registerName(w.register)));
      if (writes.length !== 3 * channels) wrong.push(`frame ${i}: ${writes.length} sound writes`);
      if (writes.some((w) => w.line < 232)) wrong.push(`frame ${i}: a sound write in the picture`);
    }
    expect(wrong).toEqual([]);
  });

  /** Predicted in docs/kernel-measurements.md, "Sound", before it was built. */
  it('the player runs on the lines and cycles predicted', () => {
    const at = (play: LivesPlay, channel: 0 | 1) => {
      const { writes = [] } = play.machine.runFrame({ trace: true });
      const mine = writes.filter((w) => registerName(w.register).startsWith('AUD'));
      const own = mine.filter((w) => registerName(w.register).endsWith(String(channel)));
      const end = writes.find(
        (w) => registerName(w.register) === 'WSYNC' && w.line === own[0]?.line,
      );
      const cycle = (clock = -4) => clock / 3 + 1;
      return { line: own[0]?.line, cycles: [...own, end].map((w) => cycle(w?.clock)) };
    };
    const lanes = new LivesPlay(LANES);
    expect([at(lanes, 0), at(lanes, 1)]).toEqual([
      { line: 234, cycles: [13, 20, 27, 39] },
      { line: 235, cycles: [10, 17, 24, 36] },
    ]);
    expect(at(new LivesPlay(FIELD), 1)).toEqual({ line: 234, cycles: [10, 17, 24, 36] });
    // Over: the frozen arm has no jump to the player's line. Both are mid-sound, which is a
    // cycle less than silence, and `thud`'s volumes are across a page, which is one more.
    const { play } = ending(2);
    expect(at(play, 0)).toEqual({ line: 234, cycles: [10, 17, 25, 36] });
    expect(at(play, 1)).toEqual({ line: 235, cycles: [10, 17, 24, 35] });
  });
});

describe('sounds-field.p1, one channel and no end', () => {
  /** What each contact flag's rising starts. `touches` run before the picture and `hits` after. */
  const STARTS = [
    ['puck_bottom_top_touch', WALL],
    ['puck_left_touch', MISS],
    ['puck_right_touch', MISS],
    ['puck_paddle0_hit', KNOCK],
    ['puck_paddle1_hit', KNOCK],
  ] as const;

  it('plays what its contacts start, over 4,000 frames, and never touches channel 0', () => {
    const play = new LivesPlay(FIELD);
    const flags = play.game.variables.map((v) => v.name).filter((n) => /_(touch|hit)$/.test(n));
    expect(flags.sort()).toEqual(STARTS.map(([name]) => name as string).sort());
    let [sound, next]: [readonly string[], number] = [[], 0];
    const wrong: string[] = [];
    const counts = new Map<string, number>();
    for (let i = 0; i < 4000; i += 1) {
      const before = STARTS.map(([name]) => play.read(name));
      const stick = Math.floor(i / 150) % 2 === 0 ? 'up' : 'down';
      play.frame({ stick, stick2: stick });
      STARTS.forEach(([name, started], k) => {
        if (before[k] === 1 || play.read(name) === 0) return;
        [sound, next] = [started, 0];
        counts.set(name, (counts.get(name) ?? 0) + 1);
      });
      const want = sound[next] ?? SILENT;
      next += 1;
      const found = heard(play.machine, 1);
      if (found !== want) wrong.push(`frame ${i}: ${found}, not ${want}`);
      if (heard(play.machine, 0) !== SILENT) wrong.push(`frame ${i}: channel 0`);
    }
    expect(wrong).toEqual([]);
    for (const [name] of STARTS) expect([name, counts.get(name) ?? 0]).not.toEqual([name, 0]);
    expect(play.long()).toEqual([]);
  }, 60_000);
});

describe('--static', () => {
  /** Every write of a sound register after the reset, whose clearing of memory passes them all. */
  const soundWrites = (text: string, still: boolean) => {
    const { rom } = build(check(parse(text, 'sound.p1')), { static: still });
    const machine = new Machine(rom);
    machine.runFrame();
    return Array.from({ length: 200 }, () => machine.runFrame({ trace: true }))
      .flatMap((frame) => frame.writes ?? [])
      .filter((w) => /^AUD/.test(registerName(w.register))).length;
  };

  it.each([
    ['sounds.p1', 6, LANES],
    ['sounds-field.p1', 3, FIELD],
  ])('%s writes no sound register, where the full build writes %i a frame', (_, each, text) => {
    expect([soundWrites(text, true), soundWrites(text, false)]).toEqual([0, 200 * each]);
  });
});
