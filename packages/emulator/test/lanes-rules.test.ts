import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { registerName } from '../src/index.ts';
import { drawn } from './support/drawn.ts';
import type { LaneFrame } from './support/lane-cases.ts';
import {
  carAfter,
  type HopState,
  hop,
  type ModelLane,
  type ModelTraffic,
  readCrosser,
  readLanes,
  type Stick,
} from './support/lane-model.ts';
import { LanePlay, type LanePlayOptions, patchOnce, withRules } from './support/lane-play.ts';
import { referenceFrame } from './support/lane-reference.ts';
import { compareLaneFrames } from './support/lane-trace.ts';

/**
 * Lane crossing phase D: the lanes rules, lowered, run in the emulator
 * (docs/superpowers/plans/2026-12-21-lane-crossing-phase-d.md).
 *
 * Every expected value comes from the `.p1`'s own literals and the design's
 * words, through `support/lane-model.ts`, never from the emitted source, the
 * IR, or a constant the lowering uses. Tests stage RAM and read it back, as
 * `rally-rules.test.ts` does, because the subject is the rules' arithmetic;
 * where the picture matters it is read from the trace.
 *
 * Each known-positive patches the EMITTED source through `patchOnce`, which
 * throws unless the patch matched exactly once.
 */

const root = fileURLToPath(new URL('../../..', import.meta.url));
const REFERENCE = `${root}/tests/fixtures/p1/frog-crossing-reference.p1`;
const reference = readFileSync(REFERENCE, 'utf8');

/** The reference with `every frame:` and everything after it replaced. */
const variant = (rules: string, text = reference) => withRules(text, rules);

const TRAFFIC_ONLY = variant('every frame:\n  traffic moves within road\n');

/** The lanes the model reads, and those with traffic. */
const LANES = readLanes(reference);
const withTraffic = (lanes: readonly ModelLane[]) =>
  lanes.flatMap((lane) => (lane.traffic ? [{ index: lane.index, traffic: lane.traffic }] : []));

/** Each car written back to its authored x, after settling. */
function stageAuthored(play: LanePlay, lanes: readonly ModelLane[]): void {
  for (const { index, traffic } of withTraffic(lanes)) {
    play.write({ [`traffic_x_${index}`]: traffic.x });
  }
}

interface TrafficRun {
  /** One message per lane and frame where RAM is not the model's x. */
  readonly mismatches: string[];
  /** Per lane, the frames on which the ROM's x wrapped. */
  readonly wraps: ReadonlyMap<number, readonly number[]>;
  readonly play: LanePlay;
}

/** `frames` frames of a traffic-only build, each car held to `carAfter`. */
function runTraffic(frames: number, patch?: (source: string) => string): TrafficRun {
  const play = new LanePlay(TRAFFIC_ONLY, patch ? { patch } : {});
  const lanes = withTraffic(LANES);
  stageAuthored(play, LANES);
  const mismatches: string[] = [];
  const wraps = new Map<number, number[]>(lanes.map(({ index }) => [index, []]));
  const before = new Map(lanes.map(({ index, traffic }) => [index, traffic.x]));
  for (let n = 1; n <= frames; n += 1) {
    play.frame();
    for (const { index, traffic } of lanes) {
      const got = play.read(`traffic_x_${index}`);
      const want = carAfter(traffic.x, traffic, n);
      if (got !== want) mismatches.push(`lane ${index} frame ${n}: ROM ${got}, model ${want}`);
      const was = before.get(index) ?? -1;
      const wrapped = traffic.direction === 'right' ? got < was : got > was;
      if (wrapped) wraps.get(index)?.push(n);
      before.set(index, got);
    }
  }
  return { mismatches, wraps, play };
}

/** The source of lane 1's fragment from its comment through `through`, which must match once. */
const LANE1 = [
  "; lane 1's traffic, right at speed 1",
  '    lda traffic_x_1',
  '    clc',
  '    adc #1',
  '    cmp #160',
  '    bcc .tf0_1Ok',
  '    sbc #160',
];
const lane1Through = (line: string) => LANE1.slice(0, LANE1.indexOf(line) + 1).join('\n');

describe('the lane model', () => {
  it('imports nothing from the compiler, the parser or the runtime', () => {
    const text = readFileSync(`${root}/packages/emulator/test/support/lane-model.ts`, 'utf8');
    expect(text).toContain('export function carAfter'); // testing.md 3: the file was read
    expect(text).not.toMatch(/from\s+['"]/);
  });

  it('readLanes finds 10 lanes, and 7 with traffic, in the reference .p1', () => {
    expect(LANES).toHaveLength(10);
    expect(withTraffic(LANES).map(({ index }) => index)).toEqual([1, 2, 3, 5, 6, 7, 8]);
    expect(LANES[0]?.name).toBe('goal');
    expect(LANES[9]?.name).toBe('start');
    expect(LANES[5]?.traffic).toEqual({ x: 80, direction: 'right', speed: 3 });
  });

  it('readLanes throws on a lane line it cannot read, naming it', () => {
    const misspelt = reference.replace(
      'lane color asphalt with car at 0 color red moving right speed 1',
      'lane color asphalt with car at 0 color red moving right sped 1',
    );
    expect(misspelt).not.toBe(reference);
    expect(() => readLanes(misspelt)).toThrow(
      'lane-model cannot read the lane line "lane color asphalt with car at 0 color red moving right sped 1"',
    );
  });
});

describe('traffic', () => {
  it('puts each car where the model says, every frame for 400 frames, each lane wrapping', () => {
    const run = runTraffic(400);
    expect(run.mismatches).toEqual([]);
    // Without a wrap the test could pass on cars that never reach an edge.
    // Lane 1 (right, speed 1, from 0) first wraps on frame 160; lane 2 (left,
    // speed 1, from 20) on frame 21.
    for (const [lane, frames] of run.wraps)
      expect(frames.length, `lane ${lane}`).toBeGreaterThan(0);
    expect(run.wraps.get(1)).toEqual([160, 320]);
    expect(run.wraps.get(2)?.[0]).toBe(21);
  });

  it('is 262 lines, 3/37/192/30, on every one of those 400 frames', () => {
    const run = runTraffic(400);
    expect(run.play.lengths).toHaveLength(400);
    expect(run.play.long()).toEqual([]);
  });

  /**
   * Known-positive: `cmp #160` made `cmp #161` in lane 1's fragment. The car
   * goes 159 -> 160 -> 1, not 159 -> 0 -> 1: from 160, `adc #1` is 161, which
   * the patched compare sends through `sbc #160`. So the model check names lane
   * 1 at frame 160, and frame 161 agrees again.
   *
   * PREDICTED (the plan): frame 160 alone. MEASURED: frames 160 and 320, which
   * the prediction missed: 400 frames take lane 1 round the screen twice. Also
   * MEASURED, the patched frame 160: 262 lines, 3/37/192/30, and the car drawn
   * at pixel 3, exactly where x 0 draws it ((160 + 3) mod 160). So the picture
   * cannot see this fault; only the RAM check does.
   */
  it('names lane 1 at frames 160 and 320 when the right wrap passes through 160', () => {
    const run = runTraffic(400, (source) =>
      patchOnce(
        source,
        lane1Through('    cmp #160'),
        lane1Through('    cmp #160').replace('cmp #160', 'cmp #161'),
      ),
    );
    expect(run.mismatches).toEqual([
      'lane 1 frame 160: ROM 160, model 0',
      'lane 1 frame 320: ROM 160, model 0',
    ]);
    expect(run.play.long()).toEqual([]);
  });

  it('draws a car where its x says, on the frame it wraps and the frames either side', () => {
    const play = new LanePlay(TRAFFIC_ONLY);
    stageAuthored(play, LANES);
    const lane1 = play.result.ledger.rows.find((r) => r.kind === 'lane' && r.lane === 1);
    expect(lane1).toBeDefined();
    const first = lane1?.firstLine ?? -1;
    const last = lane1?.lastLine ?? -1;
    const traffic = LANES[1]?.traffic as ModelTraffic;
    const pixels: string[] = [];
    for (let n = 1; n <= 161; n += 1) {
      const { frame } = play.frame();
      if (n < 159) continue;
      const rows = drawn(frame).p1.filter((r) => r.line >= first && r.line <= last);
      expect(rows.length, `frame ${n}`).toBeGreaterThan(0); // the car was found
      const want = (carAfter(traffic.x, traffic, n) + 3) % 160;
      pixels.push(`frame ${n}: ${[...new Set(rows.map((r) => r.pixel))].join(',')} (want ${want})`);
    }
    // x is 159, 0 and 1 after frames 159, 160 and 161: drawn at 2, 3 and 4.
    expect(pixels).toEqual([
      'frame 159: 2 (want 2)',
      'frame 160: 3 (want 3)',
      'frame 161: 4 (want 4)',
    ]);
  });

  /**
   * Review Focus 5. Neither fixture has a car moving left at speed 3, and a
   * speed-2 car from an even x never visits an odd one, so every x is staged.
   * Six variants of the reference, each giving lane 1 one speed and direction.
   */
  const SWEEP = (['right', 'left'] as const).flatMap((direction) =>
    [1, 2, 3].map((speed) => ({ direction, speed })),
  );
  const LANE1_LINE = 'lane color asphalt with car at 0 color red moving right speed 1';
  const sweepText = (direction: string, speed: number) =>
    variant(
      'every frame:\n  traffic moves within road\n',
      reference.replace(
        LANE1_LINE,
        `lane color asphalt with car at 0 color red moving ${direction} speed ${speed}`,
      ),
    );

  /** Every x from 0 to 159, one frame each: mismatches, and frames not 262. */
  function sweep(direction: 'left' | 'right', speed: number, patch?: (s: string) => string) {
    const text = sweepText(direction, speed);
    // A rewrite that missed would sweep the fixture's own lane 1 six times.
    expect(readLanes(text)[1]?.traffic).toEqual({ x: 0, direction, speed });
    const play = new LanePlay(text, patch ? { patch } : {});
    const mismatches: string[] = [];
    for (let x = 0; x < 160; x += 1) {
      play.write({ traffic_x_1: x });
      play.frame();
      const got = play.read('traffic_x_1');
      const want = carAfter(x, { direction, speed }, 1);
      if (got !== want) mismatches.push(`lane 1 x ${x}: ROM ${got}, model ${want}`);
    }
    return { mismatches, long: play.long(), frames: play.lengths.length };
  }

  it.each(SWEEP)(
    'moves every x from 0 to 159 $direction at speed $speed to (x +- s) mod 160',
    ({ direction, speed }) => {
      const found = sweep(direction, speed);
      expect(found.frames).toBe(160);
      expect(found.mismatches).toEqual([]);
      expect(found.long).toEqual([]);
    },
  );

  it('names lane 1 at x 0 when the left wrap is one pixel off (adc #161)', () => {
    // From x 0, 0 - 1 is 255 with the carry clear, and 255 + 161 is 160.
    const head = [
      "; lane 1's traffic, left at speed 1",
      '    lda traffic_x_1',
      '    sec',
      '    sbc #1',
      '    bcs .tf0_1Ok',
      '    adc #160',
    ].join('\n');
    const found = sweep('left', 1, (s) => patchOnce(s, head, head.replace('adc #160', 'adc #161')));
    expect(found.mismatches).toEqual(['lane 1 x 0: ROM 160, model 159']);
  });

  /**
   * The wrap path's margin. On it the fragment's `sta WSYNC` completes on cycle
   * 19 + 2k with k `nop`s before `sbc #160`. PREDICTED: k = 28 is cycle 75, and
   * every frame stays 262; k = 29 is cycle 77, past the line, and only frames
   * 160 and 320, where lane 1 wraps, are 263 lines. A margin of 57 cycles.
   */
  it.each([
    [28, []],
    [29, ['frame 160: 263', 'frame 320: 263']],
  ])('with %i nops on the wrap path, the frames not 262 are %j', (k, want) => {
    const head = lane1Through('    sbc #160');
    const nops = Array.from({ length: k }, () => '    nop').join('\n');
    const run = runTraffic(400, (s) =>
      patchOnce(s, head, head.replace('    sbc #160', `${nops}\n    sbc #160`)),
    );
    expect(run.play.long().map((l) => l.replace(/ \(.*\)$/, ''))).toEqual(want);
  });

  /**
   * MEASURED, the clock offset Task 2 builds on. Lane 1's fragment is the first
   * rule fragment, on frame line 4: line 3 is the clean-up's. PREDICTED, from
   * phase C's rule that a store completing on cycle c lands at clock
   * (c - 1) x 3: the wrap path's WSYNC completes on cycle 19, clock 54; the
   * other path skips `sbc` and takes the branch, cycle 18, clock 51.
   */
  it("measures lane 1's WSYNC at clock 54 on a wrap frame and 51 on another", () => {
    const fresh = new LanePlay(TRAFFIC_ONLY);
    stageAuthored(fresh, LANES);
    const clocks: number[][] = [];
    for (let n = 1; n <= 160; n += 1) {
      const { frame } = fresh.frame();
      if (n !== 159 && n !== 160) continue;
      clocks.push(
        (frame.writes ?? [])
          .filter((w) => w.line === 4 && registerName(w.register) === 'WSYNC')
          .map((w) => w.clock),
      );
    }
    // Frame 159 moves 158 to 159; frame 160 wraps 159 to 0.
    expect(clocks).toEqual([[51], [54]]);
  });

  /**
   * PREDICTED, lane 2's left fragment on frame line 5: `lda` 3, `sec` 2,
   * `sbc` 2, then the wrap path's untaken `bcs` 2 and `adc #160` 2, `sta` 3
   * and `sta WSYNC` 3 complete on cycle 17, clock 48; the other path's taken
   * `bcs` 3 skips `adc`, cycle 16, clock 45. Its car starts at 20 moving left
   * 1: frame 20 moves 1 to 0, and frame 21 wraps 0 to 159.
   */
  it("measures lane 2's WSYNC at clock 48 on a wrap frame and 45 on another", () => {
    const fresh = new LanePlay(TRAFFIC_ONLY);
    stageAuthored(fresh, LANES);
    const clocks: number[][] = [];
    const xs: number[] = [];
    for (let n = 1; n <= 21; n += 1) {
      const { frame } = fresh.frame();
      if (n !== 20 && n !== 21) continue;
      xs.push(fresh.read('traffic_x_2'));
      clocks.push(
        (frame.writes ?? [])
          .filter((w) => w.line === 5 && registerName(w.register) === 'WSYNC')
          .map((w) => w.clock),
      );
    }
    expect(xs).toEqual([0, 159]); // the frames are the ones named above
    expect(clocks).toEqual([[45], [48]]);
  });
});

/** Every car at its authored x, by lane index. */
const AUTHORED_CARS = Object.fromEntries(
  withTraffic(LANES).map(({ index, traffic }) => [index, traffic.x]),
);

const HOPS_ONLY = variant('every frame:\n  frog hops with joystick1 within road\n');
const LAST_LANE = LANES.length - 1;
const START = readCrosser(reference);

/** The stick a SWCHA high nibble holds, active low. */
const nibbleStick = (nibble: number): Stick => ({
  up: (nibble & 1) === 0,
  down: (nibble & 2) === 0,
  left: (nibble & 4) === 0,
  right: (nibble & 8) === 0,
});
const pressed = (s: Stick) => Boolean(s.up || s.down || s.left || s.right);

interface HopRun {
  readonly play: LanePlay;
  /** RAM after each frame. */
  readonly states: HopState[];
  /** Each frame where RAM is not `hop()`'s, or held is not "a direction is pressed". */
  readonly mismatches: string[];
  /** Each frame where the picture is not lanes.asm's at the model's lane and x. */
  readonly picture: string[];
}

/** A scripted hops-only game: the frog staged at `from`, then one frame a stick. */
function hops(
  sticks: readonly Stick[],
  from: { readonly lane: number; readonly x: number } = START,
  options: LanePlayOptions & { readonly picture?: boolean } = {},
): HopRun {
  const play = new LanePlay(HOPS_ONLY, options);
  play.write({ frog_lane: from.lane, frog_x: from.x });
  // With no settle frame the ROM has not run its reset yet: the design's
  // "the game starts as if the stick were held" is the model's start.
  const held = options.settle === 0 ? 1 : (play.read('frog_held') as 0 | 1);
  let model: HopState = { lane: from.lane, x: from.x, held };
  const states: HopState[] = [];
  const mismatches: string[] = [];
  const picture: string[] = [];
  sticks.forEach((stick, i) => {
    const frame = play.frame(stick);
    model = hop(model, stick, LAST_LANE).state;
    const got = {
      lane: play.read('frog_lane'),
      x: play.read('frog_x'),
      held: play.read('frog_held') as 0 | 1,
    };
    states.push(got);
    const show = (s: HopState) => `lane ${s.lane} x ${s.x} held ${s.held}`;
    if (show(got) !== show(model)) {
      mismatches.push(
        `frame ${i + 1} ${JSON.stringify(stick)}: ROM ${show(got)}, model ${show(model)}`,
      );
    }
    if (got.held !== (pressed(stick) ? 1 : 0)) {
      mismatches.push(`frame ${i + 1}: held ${got.held} with ${JSON.stringify(stick)}`);
    }
    if (options.picture) {
      const want = referenceFrame(model.lane, model.x, AUTHORED_CARS);
      for (const p of compareLaneFrames(want, frame)) picture.push(`frame ${i + 1}: ${p}`);
    }
  });
  return { play, states, mismatches, picture };
}

const UP: Stick = { up: true };
const DOWN: Stick = { down: true };
const LEFT: Stick = { left: true };
const RIGHT: Stick = { right: true };
const CENTRE: Stick = {};
const times = <T>(n: number, ...items: T[]): T[] => Array.from({ length: n }, () => items).flat();

/** Each scripted case: its sticks, where it starts, and its hand-written expectation. */
const SCRIPTS = {
  'held up for 20 frames from the start lane hops once: 9 to 8': {
    sticks: times(20, UP),
    from: START,
    lanes: times(20, 8),
  },
  'up, centred, nine times, reaches lane 0, and a tenth up does nothing': {
    sticks: times(10, UP, CENTRE),
    from: START,
    lanes: [8, 8, 7, 7, 6, 6, 5, 5, 4, 4, 3, 3, 2, 2, 1, 1, 0, 0, 0, 0],
  },
  'down at lane 9 does nothing': { sticks: [DOWN, CENTRE], from: START, lanes: [9, 9] },
  'left from 76, centred between: 68 ... 4, then 4': {
    sticks: times(10, LEFT, CENTRE),
    from: START,
    xs: [68, 60, 52, 44, 36, 28, 20, 12, 4, 4],
  },
  'right from 76: 84 ... 148, then 148': {
    sticks: times(10, RIGHT, CENTRE),
    from: START,
    xs: [84, 92, 100, 108, 116, 124, 132, 140, 148, 148],
  },
} as const;

describe('hops', () => {
  it('starts the scripts with the stick released: the idle settle frames centred it', () => {
    const play = new LanePlay(HOPS_ONLY);
    expect(play.read('frog_held')).toBe(0);
    expect(START).toEqual({ x: 76, lane: 9 }); // the .p1's `at 76 in start`
  });

  it.each(Object.entries(SCRIPTS))('%s', (_, script) => {
    const run = hops(script.sticks, script.from);
    expect(run.mismatches).toEqual([]);
    if ('lanes' in script) expect(run.states.map((s) => s.lane)).toEqual(script.lanes);
    if ('xs' in script) {
      // One x a press: the frames after each press, the centred ones between.
      expect(run.states.filter((_, i) => i % 2 === 0).map((s) => s.x)).toEqual(script.xs);
    }
    expect(run.play.long()).toEqual([]);
  });

  /**
   * Review Focus 2: a refused hop uses the press. At x 4: left is refused,
   * then right with no centre between does nothing, then centre, then right
   * hops to 12. At lane 0: up is refused, and left after it does nothing.
   */
  it('a refused hop still uses the press, at the side and at the top', () => {
    const side = hops([LEFT, RIGHT, CENTRE, RIGHT], { lane: 9, x: 4 });
    expect(side.mismatches).toEqual([]);
    expect(side.states.map((s) => s.x)).toEqual([4, 4, 4, 12]);
    const top = hops([UP, LEFT], { lane: 0, x: 76 });
    expect(top.mismatches).toEqual([]);
    expect(top.states.map((s) => [s.lane, s.x])).toEqual([
      [0, 76],
      [0, 76],
    ]);
  });

  /**
   * The right bound, held by literals and not by the model: a fault the
   * lowering and lane-model.ts share (149 read as 150 in both) agrees with
   * itself, and only rules.test.ts's `cmp #142` text pin would see it. The
   * design: "Left and right move 8 pixels, within x 0 to 149."
   */
  it('a right hop from x 141 lands on 149, and one from x 142 is refused', () => {
    const last = hops([RIGHT], { lane: 9, x: 141 });
    const past = hops([RIGHT], { lane: 9, x: 142 });
    expect([last.states[0]?.x, past.states[0]?.x]).toEqual([149, 142]);
    expect([last.states[0]?.lane, past.states[0]?.lane]).toEqual([9, 9]);
  });

  /** Review Focus 1: a stick that moves between directions without passing the centre. */
  it('up, then up+left, then left, with no centre, is one hop; up then down is one hop', () => {
    const a = hops([UP, { up: true, left: true }, LEFT], { lane: 5, x: 76 });
    expect(a.mismatches).toEqual([]);
    expect(a.states.map((s) => [s.lane, s.x])).toEqual([
      [4, 76],
      [4, 76],
      [4, 76],
    ]);
    const b = hops([UP, DOWN], { lane: 5, x: 76 });
    expect(b.mismatches).toEqual([]);
    expect(b.states.map((s) => s.lane)).toEqual([4, 4]);
  });

  it('a diagonal from centre moves the lane and not x: up+left, and down+right', () => {
    const a = hops([{ up: true, left: true }], { lane: 5, x: 76 });
    const b = hops([{ down: true, right: true }], { lane: 5, x: 76 });
    expect([...a.mismatches, ...b.mismatches]).toEqual([]);
    expect([a.states[0], b.states[0]].map((s) => [s?.lane, s?.x])).toEqual([
      [4, 76],
      [6, 76],
    ]);
  });

  it('does not hop for a stick held up from power-on, for 30 frames', () => {
    const run = hops(times(30, UP), START, { settle: 0 });
    expect(run.mismatches).toEqual([]);
    expect(run.states.map((s) => s.lane)).toEqual(times(30, 9));
    // Frames 1 and 2 are the start-up's: the first is cut short by reset, and
    // the second runs with VBLANK never set (3/0/229/30), as
    // frame-timing.test.ts finds. Every frame after them is 262.
    expect(run.play.long().filter((l) => !/^frame [12]:/.test(l))).toEqual([]);
  });

  /**
   * Each frame of the scripts against lanes.asm's FIRST traced frame, staged
   * at the model's lane and x after that frame, with the cars where the .p1
   * puts them: nothing moves them in this variant.
   */
  it('draws the frog where the model says on every frame', () => {
    const sticks = [
      ...times(3, UP, CENTRE),
      ...times(2, LEFT, CENTRE),
      ...times(2, RIGHT, RIGHT, CENTRE),
      DOWN,
      CENTRE,
      { up: true, right: true },
    ];
    const run = hops(sticks, START, { picture: true });
    expect(run.mismatches).toEqual([]);
    expect(run.states.length).toBe(sticks.length);
    expect(new Set(run.states.map((s) => `${s.lane},${s.x}`)).size).toBe(5);
    expect(run.picture).toEqual([]);
  });
});

/**
 * Every one of joystick 1's 16 nibbles, with held 0 and 1, at lanes 0, 5 and 9
 * and x 4, 76 and 148: 288 single frames, each against `hop()`, each 262 lines.
 * It covers the refused diagonals: up+left at lane 0, down+right at lane 9.
 */
interface SweepFrame {
  readonly nibble: number;
  readonly held: 0 | 1;
  readonly lane: number;
  readonly x: number;
}
const HOP_SWEEP: readonly SweepFrame[] = Array.from({ length: 16 }, (_, nibble) => nibble).flatMap(
  (nibble) =>
    ([0, 1] as const).flatMap((held) =>
      [0, 5, 9].flatMap((lane) => [4, 76, 148].map((x) => ({ nibble, held, lane, x }))),
    ),
);

function hopSweep(patch?: (source: string) => string, text = HOPS_ONLY) {
  const play = new LanePlay(text, patch ? { patch } : {});
  const mismatches: string[] = [];
  const long: string[] = [];
  /** The highest WSYNC clock on frame lines 4, 5 and 6: the gate, the vertical hop, the sideways. */
  const clocks = [0, 0, 0];
  for (const c of HOP_SWEEP) {
    play.write({ frog_lane: c.lane, frog_x: c.x, frog_held: c.held });
    const stick = nibbleStick(c.nibble);
    const { frame } = play.frame(stick);
    const want = hop({ lane: c.lane, x: c.x, held: c.held }, stick, LAST_LANE).state;
    const got = {
      lane: play.read('frog_lane'),
      x: play.read('frog_x'),
      held: play.read('frog_held'),
    };
    if (JSON.stringify(got) !== JSON.stringify(want)) {
      mismatches.push(
        `${JSON.stringify(c)}: ROM ${JSON.stringify(got)}, model ${JSON.stringify(want)}`,
      );
    }
    if (frame.scanlines !== 262) long.push(`${JSON.stringify(c)}: ${frame.scanlines}`);
    for (const w of frame.writes ?? []) {
      const at = w.line - 4;
      if (at >= 0 && at < 3 && registerName(w.register) === 'WSYNC') {
        clocks[at] = Math.max(clocks[at] ?? 0, w.clock);
      }
    }
  }
  return { mismatches, long, clocks, frames: play.lengths.length };
}

describe('the hop sweep', () => {
  it('agrees with hop() on all 288 frames, each 262 lines', () => {
    const found = hopSweep();
    expect(found.frames).toBe(288);
    expect(found.mismatches).toEqual([]);
    expect(found.long).toEqual([]);
  });

  /**
   * MEASURED, each fragment's WSYNC clock at its maximum over the sweep.
   * PREDICTED from P, the longest real path before each `sta WSYNC`, and
   * (P + 2) x 3 (Task 1 measured that offset): with no `reaches` rule there is
   * no hopArrived, so the gate's P is 24 (a fresh press), clock 78; the
   * vertical hop's 27 (down, moved), clock 87; the sideways hop's 25 (right,
   * moved), clock 81.
   */
  it('puts the gate, vertical and sideways WSYNCs at clocks 78, 87 and 81 at most', () => {
    expect(hopSweep().clocks).toEqual([78, 87, 81]);
  });
});

describe('hops, known-positives patched into the emitted source', () => {
  /**
   * The debounce skipped: `ldx frog_held` in the gate made `ldx #0`. Held up
   * for 20 frames then hops on every frame. The same patch turns Review Focus
   * 2 red: right straight after a refused left hops.
   */
  it('names more than one hop for a held stick when the debounce is skipped', () => {
    const patch = (s: string) =>
      patchOnce(s, '.hp0Pressed\n    ldx frog_held', '.hp0Pressed\n    ldx #0');
    const play = new LanePlay(HOPS_ONLY, { patch });
    const lanes = times(5, UP).map((stick) => {
      play.frame(stick);
      return play.read('frog_lane');
    });
    expect(lanes).toEqual([8, 7, 6, 5, 4]);
    const side = hops([LEFT, RIGHT], { lane: 9, x: 4 }, { patch });
    expect(side.states.map((s) => s.x)).toEqual([4, 12]);
  });

  /**
   * PREDICTED (the plan): a hop on frame 1. MEASURED: on frame 2. The first
   * `runFrame` after power-on ends at the first VSYNC, having run the reset and
   * none of the rules, so frame 2 is the first frame the rules run in. The
   * unpatched ROM, in the test above, does not hop on frame 2 or any later one.
   */
  it('names a hop on the first frame the rules run for a stick held at power-on, when held starts at 0', () => {
    const patch = (s: string) =>
      patchOnce(s, '    lda #$01\n    sta frog_held', '    lda #$00\n    sta frog_held');
    const run = hops(times(3, UP), START, { settle: 0, patch });
    expect(run.states.map((s) => s.lane)).toEqual([9, 8, 8]);
  });

  it("names x changing on up+left when the up arm's ldy #$FF is removed", () => {
    // The line's comment stays, alone: `ldy #$FF` is what goes.
    const patch = (s: string) =>
      patchOnce(s, '    bne .hp0Down\n    ldy #$FF', '    bne .hp0Down\n   ');
    const run = hops([{ up: true, left: true }], { lane: 5, x: 76 }, { patch });
    expect(run.states.map((s) => [s.lane, s.x])).toEqual([[4, 68]]);
  });

  /**
   * The vertical hop's margin. `nop`s after the first `inx` of the down arm,
   * which runs only on a down hop that moves. With no hopArrived the `sta
   * WSYNC` completes on cycle 30 + 2k. PREDICTED: k = 23 is cycle 76 and every
   * sweep frame stays 262; k = 24 is cycle 78, and the 24 sweep frames where a
   * down hop moves (4 nibbles with down and not up, held 0, lanes 0 and 5, 3
   * x) are 263, and only they.
   */
  it.each([
    [23, 0],
    [24, 24],
  ])('with %i nops on the moving down hop, %i sweep frames are 263 lines', (k, count) => {
    const nops = Array.from({ length: k }, () => '    nop').join('\n');
    const found = hopSweep((s) =>
      patchOnce(s, '    bcs .hp0VDone\n    inx\n', `    bcs .hp0VDone\n    inx\n${nops}\n`),
    );
    expect(found.long).toHaveLength(count);
    for (const frame of found.long) {
      const c = JSON.parse(frame.slice(0, frame.lastIndexOf('}') + 1)) as SweepFrame;
      const s = nibbleStick(c.nibble);
      expect(s.down && !s.up && c.held === 0 && c.lane !== 9, frame).toBe(true);
      expect(frame.endsWith(': 263')).toBe(true);
    }
  });
});

/**
 * Task 3: `reaches`, `returns` and the contact flag. Expected scores and
 * positions are the design's sentences, written into each test:
 * - "`reaches LANE` runs once, on the frame a hop takes the crosser into that
 *   lane, before the picture is drawn ... Being put somewhere by `returns` is
 *   not reaching it."
 * - "`returns to LANE` puts the crosser back at the lane and x it was declared
 *   with ... It does not release the stick."
 * - "A `hits` rule that returns the crosser leaves its contact flag clear."
 */
const HOPS = '  frog hops with joystick1 within road\n';
const GOAL_RETURNS = 'when frog reaches goal:\n  score p0 += 1\n  frog returns to start\n';
const GOAL_SCORES = 'when frog reaches goal:\n  score p0 += 1\n';
const START_SCORES = 'when frog reaches start:\n  score p1 += 1\n';

/** Nine ups from the start, each followed by a centred frame: one crossing. */
const CROSSING = times(9, UP, CENTRE);

/** The reference with its traffic and hits rules removed. */
const REACHES_RETURNS = variant(`every frame:\n${HOPS}\n${GOAL_RETURNS}`);
/** Review Focus 3: a goal that only scores, so the frog stays in it. */
const REACHES_ONLY_SCORES = variant(`every frame:\n${HOPS}\n${GOAL_SCORES}`);
/** Review Focus 3: a start rule beside a goal rule that returns. */
const REACHES_START = variant(`every frame:\n${HOPS}\n${GOAL_RETURNS}\n${START_SCORES}`);

/** Frames of `sticks`, returning p0, p1, lane and x after each. */
function playScript(play: LanePlay, sticks: readonly Stick[]) {
  return sticks.map((stick) => {
    play.frame(stick);
    return {
      p0: play.read('p0_score'),
      p1: play.read('p1_score'),
      lane: play.read('frog_lane'),
      x: play.read('frog_x'),
    };
  });
}

/** The goal rule's text in the emitted source, from its comment through `through`. */
function ruleSpan(source: string, comment: string, through: string): string {
  const at = source.indexOf(comment);
  if (at < 0) throw new Error(`no "${comment}" in the source`);
  const end = source.indexOf(through, at);
  if (end < 0) throw new Error(`no "${through}" after "${comment}"`);
  return source.slice(at, end + through.length);
}

/** A patch that inserts `lines` after `through` inside the rule opened by `comment`. */
const insertInRule =
  (comment: string, through: string, lines: string) =>
  (source: string): string => {
    const span = ruleSpan(source, comment, through);
    return patchOnce(source, span, `${span}\n${lines}`);
  };

/** A patch that replaces the rule's first two instructions after its comment. */
const rereadRule = (comment: string, from: string, to: string) => (source: string) =>
  patchOnce(source, `${comment}\n${from}`, `${comment}\n${to}`);

describe('reaches and returns', () => {
  it('a hop into the goal scores p0 once, and the frog is drawn at the start on that frame', () => {
    const play = new LanePlay(REACHES_RETURNS);
    play.write({ frog_lane: 1, frog_x: 76 });
    const [after] = playScript(play, [UP]);
    expect(after).toEqual({ p0: 1, p1: 0, lane: 9, x: 76 });
    // Never in the goal: the frame is lanes.asm's with the frog at the start
    // and p0 showing 1.
    const frame = play.last as LaneFrame;
    expect(compareLaneFrames(referenceFrame(9, 76, AUTHORED_CARS, [1, 0]), frame)).toEqual([]);
    // And the frame differs from one with the frog in the goal (testing.md 1).
    expect(compareLaneFrames(referenceFrame(0, 76, AUTHORED_CARS, [1, 0]), frame)).not.toEqual([]);
    expect(play.long()).toEqual([]);
  });

  it('a goal that only scores: standing in it for 30 frames scores once', () => {
    const play = new LanePlay(REACHES_ONLY_SCORES);
    play.write({ frog_lane: 1, frog_x: 76 });
    const run = playScript(play, [UP, ...times(30, CENTRE)]);
    expect(run[0]).toEqual({ p0: 1, p1: 0, lane: 0, x: 76 });
    expect(run.map((r) => r.p0)).toEqual(times(31, 1));
  });

  it('a goal that only scores: a sideways hop in it, and a refused up, score nothing', () => {
    const play = new LanePlay(REACHES_ONLY_SCORES);
    play.write({ frog_lane: 1, frog_x: 76 });
    const run = playScript(play, [UP, CENTRE, LEFT, CENTRE, RIGHT, CENTRE, UP, CENTRE]);
    expect(run.map((r) => [r.lane, r.x])).toEqual([
      [0, 76],
      [0, 76],
      [0, 68],
      [0, 68],
      [0, 76],
      [0, 76],
      [0, 76],
      [0, 76],
    ]);
    expect(run.map((r) => r.p0)).toEqual(times(8, 1));
  });

  it('a goal that only scores: a down hop out of it and back in scores again', () => {
    const play = new LanePlay(REACHES_ONLY_SCORES);
    play.write({ frog_lane: 1, frog_x: 76 });
    const run = playScript(play, [UP, CENTRE, DOWN, CENTRE, UP]);
    expect(run.map((r) => [r.lane, r.p0])).toEqual([
      [0, 1],
      [0, 1],
      [1, 1],
      [1, 1],
      [0, 2],
    ]);
  });

  it('p1 stays 0 through 5 goal crossings: being returned to the start is not reaching it', () => {
    const play = new LanePlay(REACHES_START);
    const run = playScript(play, times(5, ...CROSSING));
    expect(run.filter((r) => r.lane === 0)).toEqual([]); // drawn at the start, never the goal
    const crossings = run.flatMap((r, i) => (r.p0 !== (run[i - 1]?.p0 ?? 0) ? [i + 1] : []));
    expect(crossings).toEqual([17, 35, 53, 71, 89]);
    expect(run.at(-1)?.p0).toBe(5);
    expect(run.map((r) => r.p1)).toEqual(times(run.length, 0));
  });

  it('the start rule can fire: a down hop from lane 8 into the start scores p1', () => {
    const play = new LanePlay(REACHES_START);
    play.write({ frog_lane: 8, frog_x: 76 });
    expect(playScript(play, [DOWN])).toEqual([{ p0: 0, p1: 1, lane: 9, x: 76 }]);
  });

  it('a reaches rule with no hops rule never fires, over 60 frames, with the frog in the goal', () => {
    const play = new LanePlay(variant(GOAL_SCORES));
    play.write({ frog_lane: 0 }); // in the goal: a rule that read the lane would fire
    const run = playScript(play, times(60, UP));
    expect(run.map((r) => r.p0)).toEqual(times(60, 0));
    expect(play.read('hopArrived')).toBe(0);
    expect(play.long()).toEqual([]);
  });
});

/**
 * Lane 8's car runs into the frog. Lane 8 is `moving left speed 2 copies 2
 * wide` in the reference, and the frog is 8 wide at x + 3, as the car is.
 */
const SQUASH = { frog_lane: 8, frog_x: 76, traffic_x_8: 76 };

describe('the contact flag', () => {
  it('holding up through a squash does not hop: returns does not release the stick', () => {
    const play = new LanePlay(reference);
    play.write({ ...SQUASH, frog_held: 1, traffic_x_8: 90 });
    const run = playScript(play, times(30, UP));
    const hit = run.findIndex((r) => r.p1 === 1);
    expect(hit).toBeGreaterThanOrEqual(0); // the car reached the frog
    expect(run.slice(0, hit).every((r) => r.lane === 8)).toBe(true);
    expect(run.slice(hit).map((r) => r.lane)).toEqual(times(30 - hit, 9));
    expect(30 - hit).toBeGreaterThanOrEqual(20); // held up 20 frames more
    expect(run.at(-1)?.p1).toBe(1);
    expect(play.long()).toEqual([]);
  });

  /**
   * Review Focus 4. Frame 1: the frog is squashed in lane 8 with the stick
   * centred; overscan runs inside the same `runFrame`, so RAM already shows it
   * at the start with p1 risen. Frame 2: up hops it back into lane 8, where the
   * car still is, and p1 rises again.
   */
  it('a squash on the frame straight after a return is counted', () => {
    const play = new LanePlay(reference);
    play.write({ ...SQUASH, frog_held: 0 });
    const [first, second] = playScript(play, [CENTRE, UP]);
    expect(first).toEqual({ p0: 0, p1: 1, lane: 9, x: 76 });
    expect(second?.p1).toBe(2);
    // Frame 2's picture has the frog in lane 8, read from the trace.
    const lane8 = play.result.ledger.rows.find((r) => r.kind === 'lane' && r.lane === 8);
    const frogRows = drawn((play.last as LaneFrame).frame).p0.filter(
      (r) => r.line >= (lane8?.firstLine ?? 0) && r.line <= (lane8?.lastLine ?? -1),
    );
    expect(frogRows.length).toBeGreaterThan(0);
  });

  it('is one contact while hopping from car to car, and two with an empty lane between', () => {
    const scoring = variant(`every frame:\n${HOPS}\nwhen frog hits traffic:\n  score p1 += 1\n`);
    const play = new LanePlay(scoring);
    play.write({ frog_lane: 3, frog_x: 76, traffic_x_3: 76, traffic_x_2: 76, frog_held: 0 });
    const run = playScript(play, [CENTRE, UP, CENTRE]);
    expect(run.map((r) => [r.lane, r.p1])).toEqual([
      [3, 1],
      [2, 1],
      [2, 1],
    ]);
    // Known-positive: lane 4 has no traffic, so hopping 5 -> 4 -> 3 ends the
    // contact between the two cars, and it is two.
    const gap = new LanePlay(scoring);
    gap.write({ frog_lane: 5, frog_x: 76, traffic_x_5: 76, traffic_x_3: 76, frog_held: 0 });
    const apart = playScript(gap, [CENTRE, UP, CENTRE, UP, CENTRE]);
    expect(apart.map((r) => [r.lane, r.p1])).toEqual([
      [5, 1],
      [4, 1],
      [4, 1],
      [3, 2],
      [3, 2],
    ]);
  });
});

describe('reaches, returns and the flag: known-positives patched into the emitted source', () => {
  it("names more than one score for standing in the goal when the gate's write of 0 is removed", () => {
    const gate = '; frog hops with joystick1 within road\n    lda #0\n    sta hopArrived';
    const patch = (s: string) => {
      const line = s.slice(s.indexOf(gate), s.indexOf('\n', s.indexOf(gate) + gate.length));
      return patchOnce(s, line, '; frog hops with joystick1 within road');
    };
    const play = new LanePlay(REACHES_ONLY_SCORES, { patch });
    play.write({ frog_lane: 1, frog_x: 76 });
    const run = playScript(play, [UP, ...times(5, CENTRE)]);
    expect(run.map((r) => r.p0)).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it('names a second score for a sideways hop in the goal when the goal rule reads the lane', () => {
    const patch = rereadRule(
      '; when frog reaches goal',
      '    lda hopArrived\n    cmp #1',
      '    lda frog_lane\n    cmp #0',
    );
    const play = new LanePlay(REACHES_ONLY_SCORES, { patch });
    play.write({ frog_lane: 1, frog_x: 76 });
    const run = playScript(play, [UP, CENTRE, LEFT]);
    expect(run.at(-1)?.p0).toBeGreaterThan(1);
  });

  it('names p1 rising from frame 1 when the start rule reads the lane', () => {
    const patch = rereadRule(
      '; when frog reaches start',
      '    lda hopArrived\n    cmp #10',
      '    lda frog_lane\n    cmp #9',
    );
    const play = new LanePlay(REACHES_START, { patch });
    const run = playScript(play, CROSSING);
    expect(run[0]?.p1).toBe(1);
  });

  it('names p1 rising on exactly each crossing frame when returns is counted as reaching', () => {
    const patch = insertInRule(
      '; when frog reaches goal',
      '    sta frog_lane',
      '    lda #10\n    sta hopArrived',
    );
    const play = new LanePlay(REACHES_START, { patch });
    const run = playScript(play, times(5, ...CROSSING));
    const rises = run.flatMap((r, i) => (r.p1 !== (run[i - 1]?.p1 ?? 0) ? [i + 1] : []));
    expect(rises).toEqual([17, 35, 53, 71, 89]);
    expect(run.at(-1)?.p1).toBe(5);
  });

  it('names a score on the first frame the rules run when a reaches rule with no hops reads the lane', () => {
    const patch = rereadRule(
      '; when frog reaches goal',
      '    lda hopArrived\n    cmp #1',
      '    lda frog_lane\n    cmp #0',
    );
    const play = new LanePlay(variant(GOAL_SCORES), { patch });
    play.write({ frog_lane: 0 });
    expect(playScript(play, [CENTRE])[0]?.p0).toBe(1);
  });

  it('names the missed squash on the next frame when the hits rule sets its flag after the return', () => {
    const patch = insertInRule(
      '; when frog hits traffic',
      '    sta frog_lane',
      '    lda #1\n    sta frog_traffic_hit',
    );
    const play = new LanePlay(reference, { patch });
    play.write({ ...SQUASH, frog_held: 0 });
    const [first, second] = playScript(play, [CENTRE, UP]);
    expect(first?.p1).toBe(1);
    expect(second).toMatchObject({ lane: 8, p1: 1 });
  });

  it('names a hop for a held stick when returns releases it', () => {
    const patch = insertInRule(
      '; when frog hits traffic',
      '    sta frog_lane',
      '    lda #0\n    sta frog_held',
    );
    const play = new LanePlay(reference, { patch });
    play.write({ ...SQUASH, frog_held: 1, traffic_x_8: 90 });
    const run = playScript(play, times(30, UP));
    const hit = run.findIndex((r) => r.p1 === 1);
    expect(hit).toBeGreaterThanOrEqual(0);
    // Released, the held stick hops the frog straight back into lane 8 on the
    // next frame, into the car, which squashes it again: p1 is 2, where the
    // unpatched ROM keeps it at the start and p1 at 1.
    expect(run[hit + 1]?.p1).toBe(2);
  });
});

/**
 * MEASURED, the hits rule's WSYNC clock on a squash: 144, so the store
 * completes on cycle 49. Re-derived from the text after measuring: the VBLANK
 * write 5, `bit CXPPMM` 3 (zero page), `bpl` 2, `lda` 3, `bne` 2, the score add
 * 15 (no wrap), the return 10, `jmp` 3, `sta CXCLR` 3, `sta WSYNC` 3 = 49. The
 * static worst case, 56 + 5, charges the latch read as absolute and every
 * branch taken across a page.
 */
const MEASURED_HITS_CLOCK = 144;

/** The WSYNC clocks on frame line `line` of a frame. */
const wsyncClocks = (frame: LaneFrame, line: number) =>
  (frame.frame.writes ?? [])
    .filter((w) => w.line === line && registerName(w.register) === 'WSYNC')
    .map((w) => w.clock);

describe('the rules with hopArrived, measured', () => {
  /**
   * PREDICTED with hopArrived (the "reaches and returns" variant): the gate's
   * P is 29, clock 93; the vertical hop's 32, clock 102; the sideways hop is
   * unchanged, 81. The sweep never enters the goal, so the reaches rule's
   * line is measured on its own below.
   */
  it('puts the gate, vertical and sideways WSYNCs at clocks 93, 102 and 81 at most', () => {
    const found = hopSweep(undefined, REACHES_RETURNS);
    expect(found.mismatches).toEqual([]);
    expect(found.long).toEqual([]);
    expect(found.clocks).toEqual([93, 102, 81]);
  });

  /**
   * The reaches rule is the fourth rule line, frame line 7. PREDICTED: P 33
   * when the score wraps (9 + 1), clock 105; 32 otherwise, clock 102.
   */
  it("puts the reaches rule's WSYNC at clock 105 when the score wraps and 102 otherwise", () => {
    const clocks = [9, 0].map((p0) => {
      const play = new LanePlay(REACHES_RETURNS);
      play.write({ frog_lane: 1, frog_x: 76, p0_score: p0 });
      const frame = play.frame(UP);
      expect(play.read('p0_score')).toBe((p0 + 1) % 10); // the rule fired
      return wsyncClocks(frame, 7);
    });
    expect(clocks).toEqual([[105], [102]]);
  });

  /**
   * The hits rule, with its return, runs on overscan's first line, frame line
   * 232, after the VBLANK write's 5 cycles that no fragment is charged for.
   * Worst case 56 + 5 = 61 cycles, within 76; measured only, as planned.
   */
  it("measures the hits rule's WSYNC on a squash, in overscan's first line", () => {
    const play = new LanePlay(reference);
    play.write({ ...SQUASH, frog_held: 0 });
    const frame = play.frame();
    expect(play.read('p1_score')).toBe(1); // the rule fired, with its return
    expect(wsyncClocks(frame, 232)).toEqual([MEASURED_HITS_CLOCK]);
    expect(MEASURED_HITS_CLOCK).toBeLessThan(76 * 3);
  });

  /**
   * Optional in the plan: the down hop's margin with hopArrived. The `sta
   * WSYNC` completes on cycle 35 + 2k. PREDICTED: k = 20 is cycle 75 and stays
   * 262; k = 21 is cycle 77, 263 lines on a down hop that moves.
   */
  it.each([
    [20, 262],
    [21, 263],
  ])('with %i nops on the moving down hop and hopArrived, the frame is %i lines', (k, lines) => {
    const nops = Array.from({ length: k }, () => '    nop').join('\n');
    const play = new LanePlay(REACHES_RETURNS, {
      patch: (s) =>
        patchOnce(s, '    bcs .hp0VDone\n    inx\n', `    bcs .hp0VDone\n    inx\n${nops}\n`),
    });
    play.write({ frog_lane: 5, frog_x: 76, frog_held: 0 });
    expect(play.frame(DOWN).frame.scanlines).toBe(lines);
    expect(play.read('frog_lane')).toBe(6);
  });
});
