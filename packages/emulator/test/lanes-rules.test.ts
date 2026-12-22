import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { registerName } from '../src/index.ts';
import { drawn } from './support/drawn.ts';
import { carAfter, type ModelLane, type ModelTraffic, readLanes } from './support/lane-model.ts';
import { LanePlay, patchOnce, withRules } from './support/lane-play.ts';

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
});
