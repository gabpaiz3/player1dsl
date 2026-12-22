import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { type FrameResult, registerName } from '../src/index.ts';
import { LANE_CASES, type LaneFrame } from './support/lane-cases.ts';
import { carAfter, readLanes, type Stick } from './support/lane-model.ts';
import { LanePlay, type LanePlayOptions, patchOnce, withRules } from './support/lane-play.ts';
import { referenceFrame } from './support/lane-reference.ts';
import { laneRows } from './support/lane-rows.ts';
import { compareLaneFrames } from './support/lane-trace.ts';

/**
 * Lane crossing phase D, Task 4: whole games, built in full.
 *
 * - The reference `.p1` with its rules, against lanes.asm given the RAM the
 *   model predicts.
 * - The crosser-state invariant (the coordinator's ruling, 2026-12-21): every
 *   lane pointer, and every read of the crosser's or the traffic's state the
 *   kernel makes, comes after all of that frame's rule code. Held statically
 *   on the source and, with a real lowered hop, on the picture, on both the
 *   HUD path and the no-HUD path.
 * - Every frame of long scripted games is 262 lines.
 */

const root = fileURLToPath(new URL('../../..', import.meta.url));
const read = (path: string) => readFileSync(`${root}/${path}`, 'utf8');
const REFERENCE = read('tests/fixtures/p1/frog-crossing-reference.p1');
const SURFACE = read('tests/fixtures/p1/frog-crossing-surface.p1');
const NO_HUD = read('tests/fixtures/p1/lanes/no-hud.p1');

/** Remove `from`, which must occur once. */
function without(text: string, from: string): string {
  const count = text.split(from).length - 1;
  if (count !== 1) throw new Error(`expected one "${from}", found ${count}`);
  return text.replace(from, '');
}

/** no-hud.p1 without its `reaches` rule, which returns the frog: so a hop can leave it in the goal. */
const NO_HUD_VARIANT = without(NO_HUD, '\nwhen frog reaches goal:\n  frog returns to start\n');

const UP: Stick = { up: true };
const DOWN: Stick = { down: true };
const CENTRE: Stick = {};
const times = <T>(n: number, ...items: T[]): T[] => Array.from({ length: n }, () => items).flat();

const LANES = readLanes(REFERENCE);
const TRAFFIC = LANES.flatMap((lane) =>
  lane.traffic ? [{ index: lane.index, traffic: lane.traffic }] : [],
);

describe('a full build of the reference .p1', () => {
  /**
   * Each case staged after settling, the stick centred so nothing hops. The
   * build's traffic moves before the picture, so its first frame is lanes.asm's
   * with every car at carAfter(case x, 1), and its second at carAfter(case x,
   * 2), from a SEPARATE run of the reference: the reference never moves.
   */
  it('matches lanes.asm in all 44 cases, given the RAM the model predicts', () => {
    expect(LANE_CASES).toHaveLength(44);
    const differences: string[] = [];
    let second = 0;
    LANE_CASES.forEach((c, i) => {
      const play = new LanePlay(REFERENCE);
      const staged: Record<string, number> = {
        frog_x: c.frogX,
        frog_lane: c.frogLane,
        p0_score: c.scores[0],
        p1_score: c.scores[1],
        frog_traffic_hit: 0,
      };
      for (const [lane, x] of Object.entries(c.carX)) staged[`traffic_x_${lane}`] = x;
      play.write(staged);
      const after = (n: number) =>
        Object.fromEntries(
          TRAFFIC.map(({ index, traffic }) => [index, carAfter(c.carX[index] ?? -1, traffic, n)]),
        );
      const first = play.frame();
      const want1 = referenceFrame(c.frogLane, c.frogX, after(1), c.scores);
      for (const p of compareLaneFrames(want1, first)) differences.push(`case ${i} frame 1: ${p}`);
      // A hit returns the frog in overscan: frame 2 is compared only where frame
      // 1 left the latch clear, which RAM shows as no squash counted.
      if (play.read('p1_score') !== c.scores[1]) return;
      second += 1;
      const want2 = referenceFrame(c.frogLane, c.frogX, after(2), c.scores);
      for (const p of compareLaneFrames(want2, play.frame())) {
        differences.push(`case ${i} frame 2: ${p}`);
      }
    });
    expect(differences).toEqual([]);
    expect(second).toBeGreaterThanOrEqual(30);
  });
});

/** The code of a line: its comment and surrounding space gone. */
const code = (line: string) => line.split(';')[0]?.trim() ?? '';

/** A rule fragment's opening comment, as each lowering writes it. */
const RULE_COMMENT = /^; (lane \d+'s traffic|\w+ hops with|when \w+ reaches)/;

/**
 * Every read of frog_lane, frog_x or traffic_x_<i>, and every store to
 * lanePtr0 or lanePtr1, from `MainLoop` to the first line of the blank rules.
 *
 * The scan starts at MainLoop: the reset code before it stores the pointers'
 * high bytes once, and is not part of a frame. Operands match as whole words,
 * so `lanePtr0Hi` is not `lanePtr0`. The rules end on the last `sta WSYNC`
 * before vertical blank's first `jsr PosObjectX`; inside them, reads are the
 * rules' own.
 */
function readsBeforeRules(source: string): { problems: string[]; rules: [number, number] } {
  const lines = source.split('\n');
  const main = lines.indexOf('MainLoop');
  const start = lines.findIndex((l, i) => i > main && RULE_COMMENT.test(l));
  const firstPosition = lines.findIndex((l, i) => i > main && code(l) === 'jsr PosObjectX');
  const end = lines.findLastIndex((l, i) => i < firstPosition && code(l) === 'sta WSYNC');
  if (main < 0 || start < main || end < start) {
    throw new Error(`MainLoop ${main}, the rules ${start} to ${end}: not found in order`);
  }
  const STATE = /^(?!st[axy]\b)\w+\s+(frog_lane|frog_x|traffic_x_\d+)\b/;
  const POINTER = /^st[axy]\s+(lanePtr0|lanePtr1)\b(?!Hi)/;
  const problems = lines.slice(main, start).flatMap((line, i) => {
    const c = code(line);
    return STATE.test(c) || POINTER.test(c) ? [`line ${main + i + 1}: ${c}`] : [];
  });
  return { problems, rules: [start, end] };
}

/** The lanes, by index, in which a frame's visible region draws the frog: GRP0 non-zero. */
function frogLanes(frame: FrameResult, rows: ReturnType<typeof lanesOf>): number[] {
  const lit = new Set(laneRows(frame).flatMap((r) => (r.grp0 !== 0 ? [r.line + 40] : [])));
  return rows.flatMap((r) =>
    [...lit].some((line) => line >= r.firstLine && line <= r.lastLine) ? [r.lane] : [],
  );
}

/**
 * The same, for a frame `laneRows` cannot read: with no HUD, COLUP1 is first
 * written at lane 1's boundary, and `laneRows` refuses line 0. GRP0 alone is
 * replayed, as `laneRows` replays it: a write in horizontal blank counts for
 * its line, one at a visible pixel from the next.
 */
function frogLanesReplayed(
  frame: FrameResult,
  rows: ReturnType<typeof lanesOf>,
): { lanes: number[]; written: number } {
  const writes = (frame.writes ?? []).filter((w) => registerName(w.register) === 'GRP0');
  let grp0: number | undefined;
  let next = 0;
  const lit: number[] = [];
  const writtenOn = new Set<number>();
  for (let line = 0; line < frame.scanlines; line += 1) {
    const later: number[] = [];
    for (let w = writes[next]; w && w.line === line; w = writes[++next]) {
      if (line >= 40 && line < 232) writtenOn.add(line);
      if (w.pixel < 0) grp0 = w.value;
      else later.push(w.value);
    }
    if (line >= 40 && line < 232 && grp0 !== undefined && grp0 !== 0) lit.push(line);
    for (const value of later) grp0 = value;
  }
  const lanes = rows.flatMap((r) =>
    lit.some((line) => line >= r.firstLine && line <= r.lastLine) ? [r.lane] : [],
  );
  return { lanes, written: writtenOn.size };
}

function lanesOf(play: LanePlay) {
  return play.result.ledger.rows.flatMap((r) =>
    r.kind === 'lane' && r.lane !== undefined && r.lane !== null
      ? [{ lane: r.lane, firstLine: r.firstLine, lastLine: r.lastLine }]
      : [],
  );
}

/**
 * Lane 1, up into the goal, centred, down out of it, centred, up into it
 * again. The model's lane after each frame: 0, 0, 1, 1, 0.
 */
const IN_AND_OUT = [UP, CENTRE, DOWN, CENTRE, UP];
const IN_AND_OUT_LANES = [[0], [0], [1], [1], [0]];

/** The reference with a goal that only scores: the frog stays in it. */
const REFERENCE_GOAL_STAYS = withRules(
  REFERENCE,
  [
    'every frame:',
    '  traffic moves within road',
    '  frog hops with joystick1 within road',
    '',
    'when frog hits traffic:',
    '  score p1 += 1',
    '  frog returns to start',
    '',
    'when frog reaches goal:',
    '  score p0 += 1',
    '',
  ].join('\n'),
);

/** Play IN_AND_OUT from lane 1 with lane 1's car far from the frog; the frog's lanes each frame. */
function inAndOut(text: string, replay: boolean, options: LanePlayOptions = {}) {
  const play = new LanePlay(text, options);
  play.write({ frog_lane: 1, frog_x: 76, traffic_x_1: 0, frog_held: 0 });
  const rows = lanesOf(play);
  expect(rows).toHaveLength(10); // testing.md 3: the ledger's lanes were found
  const counted: number[][] = [];
  let written = Number.POSITIVE_INFINITY;
  for (const stick of IN_AND_OUT) {
    const { frame } = play.frame(stick);
    if (replay) {
      const found = frogLanesReplayed(frame, rows);
      written = Math.min(written, found.written);
      counted.push(found.lanes);
    } else {
      counted.push(frogLanes(frame, rows));
    }
  }
  return { play, counted, written };
}

/**
 * The C2 hazard, rebuilt on the HUD path: lane 0's crosser pointer chosen from
 * a copy of frog_lane taken in the clean-up, before the rules. `frogLaneEarly`
 * is a free zero-page byte the patch adds an equate for.
 */
function earlyLane0(source: string, free: number): string {
  const equate = `frogLaneEarly   = $${free.toString(16).toUpperCase()}`;
  const withEquate = patchOnce(source, '\n    seg code\n', `\n${equate}\n\n    seg code\n`);
  const cleanup = '    sta NUSIZ1\n    sta COLUBK\n    sta WSYNC';
  const snapshot = patchOnce(
    withEquate,
    cleanup,
    '    sta NUSIZ1\n    sta COLUBK\n    lda frog_lane\n    sta frogLaneEarly\n    sta WSYNC',
  );
  return patchOnce(
    snapshot,
    '    ldy frog_lane\n    cpy #0\n',
    '    ldy frogLaneEarly\n    cpy #0\n',
  );
}

/** A zero-page byte the RAM map leaves free, below the stack's reservation. */
function freeByte(play: LanePlay): number {
  const used = new Set(
    [...play.source.matchAll(/^\w+\s*= \$([0-9A-F]{2})$/gm)].map((m) =>
      Number.parseInt(m[1] ?? '', 16),
    ),
  );
  const free = Array.from({ length: 0x40 }, (_, i) => 0x80 + i).find((a) => !used.has(a));
  if (free === undefined) throw new Error('no free zero-page byte');
  return free;
}

/**
 * The C2 hazard on the no-HUD path: lane 0's `lead` block (COLUP0 and the
 * pointer setup), moved from after the crosser's `jsr PosObjectX` to before
 * the clean-up's `sta WSYNC`, which is before the rules.
 */
function leadMovedEarly(source: string): string {
  const lines = source.split('\n');
  const vblank = lines.findIndex((l) => l.startsWith('; --- vertical blank'));
  const call = lines.findIndex((l, i) => i > vblank && code(l) === 'jsr PosObjectX');
  const tail = lines.findIndex(
    (l, i) => i > call && l.includes('survives the loop below; WSYNC does not touch A'),
  );
  const cleanup = lines.findIndex((l, i) => i > vblank && code(l) === 'sta WSYNC');
  const block = lines.slice(call + 1, tail);
  if (block.filter((l) => code(l) !== '').length < 5)
    throw new Error('the lead block was not found');
  if (!(vblank < cleanup && cleanup < call)) throw new Error('the clean-up is not before the call');
  return [
    ...lines.slice(0, cleanup),
    ...block,
    ...lines.slice(cleanup, call + 1),
    ...lines.slice(tail),
  ].join('\n');
}

describe('the crosser-state invariant: the static half', () => {
  const builds = [
    ['the reference', REFERENCE],
    ["the design's example", SURFACE],
    ['no-hud.p1', NO_HUD],
    ['no-hud.p1 without its reaches rule', NO_HUD_VARIANT],
  ] as const;

  it.each(builds)('reads no crosser or traffic state before the rules in %s', (_, text) => {
    const { problems, rules } = readsBeforeRules(new LanePlay(text).source);
    expect(rules[1] - rules[0]).toBeGreaterThan(20); // the rules were found
    expect(problems).toEqual([]);
  });

  it('names frog_lane read in the clean-up when lane 0 reads an early copy (HUD path)', () => {
    const play = new LanePlay(REFERENCE_GOAL_STAYS);
    const patched = earlyLane0(play.source, freeByte(play));
    expect(readsBeforeRules(patched).problems).toEqual([expect.stringMatching(/: lda frog_lane$/)]);
  });

  it("names frog_lane and the pointers read before the rules when lane 0's lead moves early (no HUD)", () => {
    const patched = leadMovedEarly(new LanePlay(NO_HUD_VARIANT).source);
    const found = readsBeforeRules(patched).problems.map((p) => p.replace(/^line \d+: /, ''));
    expect(found).toEqual(['sta lanePtr1', 'ldy frog_lane', 'sta lanePtr0']);
  });
});

describe('the crosser-state invariant: the frame half, with a real lowered hop', () => {
  it('draws the frog in exactly one lane, the model lane, on every frame (HUD path)', () => {
    const { play, counted } = inAndOut(REFERENCE_GOAL_STAYS, false);
    expect(counted).toEqual(IN_AND_OUT_LANES);
    expect(play.read('p0_score')).toBe(2); // in twice, and stayed
    expect(play.long()).toEqual([]);
  });

  it('names the hop-in frame (no lane) and the hop-out frame (lanes 0 and 1) with lane 0 reading early', () => {
    const base = new LanePlay(REFERENCE_GOAL_STAYS);
    const free = freeByte(base);
    expect([...base.symbols.values()]).not.toContain(free); // free in the RAM map
    const { play, counted } = inAndOut(REFERENCE_GOAL_STAYS, false, {
      patch: (s) => earlyLane0(s, free),
    });
    expect(play.long()).toEqual([]); // still 262 lines
    expect(counted).toEqual([[], [0], [0, 1], [1], []]);
  });

  it('builds the no-HUD variant in 13 vertical-blank lines, every frame 262', () => {
    // Clean-up 1, the crosser's positioning 2, traffic 7, the hop 3; no
    // reaches, so no hopArrived and the hop is still 3 lines.
    expect(new LanePlay(NO_HUD_VARIANT).result.budget.lines).toBe(13);
  });

  it('draws the frog in exactly one lane, the model lane, on every frame (no HUD)', () => {
    const { play, counted, written } = inAndOut(NO_HUD_VARIANT, true);
    expect(written).toBeGreaterThanOrEqual(100); // the replay found GRP0 writes
    expect(counted).toEqual(IN_AND_OUT_LANES);
    expect(play.long()).toEqual([]);
  });

  /**
   * The no-HUD known-positive. The whole of `lead` is moved, COLUP0 with the
   * pointer setup, as the plan writes it. That leaves the HMOVE line, frame
   * line 16 in this 13-line variant (6 in the static build), with `sta HMOVE`
   * 3, `rts` 6, the tail's `lda` 2 and `ldx` 2 and `sta WSYNC` 3: 16 cycles,
   * PREDICTED clock (16 - 1) x 3 = 45 (the review's derivation; C2's 60 moved
   * the pointer setup alone). Unpatched, PREDICTED 117 with the frog in lane 0
   * and 114 elsewhere, as C2 measured on frame line 6.
   */
  it('names the hop-in and hop-out frames when lane 0 is set up before the rules (no HUD)', () => {
    const { play, counted } = inAndOut(NO_HUD_VARIANT, true, { patch: leadMovedEarly });
    expect(play.long()).toEqual([]); // still 262 lines
    expect(counted).toEqual([[], [0], [0, 1], [1], []]);
  });

  it('puts the HMOVE line of vertical blank, frame line 16, at clock 45 moved and 117 / 114 not', () => {
    const clock = (options: LanePlayOptions, lane: number) => {
      const play = new LanePlay(NO_HUD_VARIANT, options);
      play.write({ frog_lane: lane, frog_held: 0 });
      return (play.frame().frame.writes ?? [])
        .filter((w) => w.line === 16 && registerName(w.register) === 'WSYNC')
        .map((w) => w.clock);
    };
    expect([clock({}, 0), clock({}, 9)]).toEqual([[117], [114]]);
    expect(clock({ patch: leadMovedEarly }, 0)).toEqual([45]);
  });
});

describe('no-hud.p1, built in full', () => {
  it('charges 14 vertical-blank lines, and every frame of 120 idle ones is 262', () => {
    // Clean-up 1, positioning 2, traffic 7, the hop 3, reaches 1.
    const play = new LanePlay(NO_HUD);
    expect(play.result.budget.lines).toBe(14);
    for (let i = 0; i < 120; i += 1) play.frame();
    expect(play.lengths).toHaveLength(120);
    expect(play.long()).toEqual([]);
  });
});

describe("the design's example, played", () => {
  /**
   * Up and centre, alternately, for 600 frames: the frog crosses, is
   * squashed, and is returned. Each event is read from RAM between frames.
   */
  it('is 262 lines on every frame of a 600-frame scripted game', () => {
    const lanes = readLanes(SURFACE).flatMap((l) =>
      l.traffic ? [{ index: l.index, direction: l.traffic.direction }] : [],
    );
    expect(lanes).toHaveLength(8);
    const play = new LanePlay(SURFACE);
    const was = new Map(lanes.map((l) => [l.index, play.read(`traffic_x_${l.index}`)]));
    let before = { p0: play.read('p0_score'), p1: play.read('p1_score'), lane: 9, x: 76 };
    const found = { hopReachWrap: 0, hitReturn: 0, hits: 0, noHits: 0, reaches: 0, noReaches: 0 };
    for (let n = 1; n <= 600; n += 1) {
      play.frame(n % 2 === 1 ? UP : CENTRE);
      const wrapped = lanes.some(({ index, direction }) => {
        const x = play.read(`traffic_x_${index}`);
        const past = was.get(index) ?? x;
        was.set(index, x);
        return direction === 'right' ? x < past : x > past;
      });
      const now = {
        p0: play.read('p0_score'),
        p1: play.read('p1_score'),
        lane: play.read('frog_lane'),
        x: play.read('frog_x'),
      };
      const reached = now.p0 !== before.p0;
      const hit = now.p1 !== before.p1;
      // A reach is a hop into the goal: only a hop from lane 1 makes one.
      if (reached && wrapped && before.lane === 1) found.hopReachWrap += 1;
      if (hit && now.lane === 9 && now.x === 76) found.hitReturn += 1;
      found[hit ? 'hits' : 'noHits'] += 1;
      found[reached ? 'reaches' : 'noReaches'] += 1;
      before = now;
    }
    expect(found.hopReachWrap).toBeGreaterThan(0);
    expect(found.hitReturn).toBeGreaterThan(0);
    expect(Object.values(found).every((count) => count > 0)).toBe(true);
    expect(play.lengths).toHaveLength(600);
    expect(play.long()).toEqual([]);
  });
});

describe('vertical blank at its limit', () => {
  /**
   * The E705 boundary scene (budget.test.ts): one score, a 1-row sprite, and
   * 30 traffic lanes between a goal and a start, with hops: 1 + 2 + 30 + 3 = 36
   * lines, leaving the vertical-blank tail one line. Built, and run.
   */
  it('runs the 30-lane scene at 262 lines', () => {
    const play = new LanePlay(atLimit(30));
    expect(play.result.budget.lines).toBe(36);
    for (let i = 0; i < 10; i += 1) play.frame(i % 2 === 0 ? UP : CENTRE);
    expect(play.long()).toEqual([]);
    expect(play.read('frog_lane')).toBe(26); // it hopped: 31 - 5
  });
});

/** One score, a 1-row sprite, and `n` traffic lanes between a goal and a start, with hops. */
function atLimit(n: number): string {
  const lanes = Array.from(
    { length: n },
    () => '    lane color asphalt with dot at 0 color red moving right speed 1',
  );
  return [
    'game "At the limit"',
    'target ntsc',
    'cartridge 4k',
    '',
    'palette road:',
    '  night = $00',
    '  hud = $0E',
    '  grass = $D2',
    '  asphalt = $04',
    '  green = $C8',
    '  red = $46',
    '',
    'sprite dot 8x1:',
    '  XXXXXXXX',
    '',
    'scene crossing:',
    '  background night',
    '',
    '  band hud height 12:',
    '    score p0 at (60, 2) digits 1 start 0 color hud',
    '',
    '  lanes road:',
    '    lane goal color grass',
    ...lanes,
    '    lane start color grass',
    '    actor frog uses dot at 76 in start color green controls joystick1',
    '',
    'every frame:',
    '  traffic moves within road',
    '  frog hops with joystick1 within road',
    '',
  ].join('\n');
}
