import { readFileSync } from 'node:fs';
import { build, check } from '@player1dsl/compiler';
import { parse } from '@player1dsl/parser';
import { DIGIT_FONT, DIGIT_HEIGHT } from '@player1dsl/runtime';
import { describe, expect, it } from 'vitest';
import { expandScript, Machine, type ScriptPhase } from '../src/index.ts';
import { type DrawnRow, drawn } from './support/drawn.ts';
import { FIELD_ENTRY_LINE, FIELD_LAST_LINE } from './support/field-band.ts';

/**
 * examples/rally/rally.p1, played with the joysticks and read off the screen.
 *
 * Nothing here pokes RAM and nothing reads it. Every event is reached by a
 * joystick script, and every position comes out of the TIA-write trace
 * (`support/drawn.ts`). `rally-rules.test.ts` covers the same rules the other
 * way, staging RAM and reading RAM, so it can put the puck on a bound exactly;
 * this covers that the game a player gets does those things.
 *
 * The scripts were found by running them. They work because the game is
 * deterministic, so a change to the serve or to a speed will move the events,
 * and the first assertion of each test says so before anything is compared.
 */

const EXAMPLE = 'examples/rally/rally.p1';
const SURFACE = 'tests/fixtures/p1/rally-surface.p1';
const compile = (path: string) => build(check(parse(readFileSync(path, 'utf8'), path)));

/** What one frame shows: the three moving things, and the two digits. */
interface Shown {
  readonly puck: Shape;
  readonly paddle0: Shape;
  readonly paddle1: Shape;
  readonly score: readonly [number, number];
}

/** One object: its leftmost pixel, its first drawn line and how many lines it fills. */
interface Shape {
  readonly pixel: number;
  readonly top: number;
  readonly rows: readonly DrawnRow[];
}

const inField = (rows: readonly DrawnRow[]) => rows.filter((r) => r.line >= FIELD_ENTRY_LINE);

function shape(rows: readonly DrawnRow[], what: string): Shape {
  const first = rows[0];
  const last = rows.at(-1);
  if (!first || !last) throw new Error(`${what} is not drawn`);
  // One unbroken run at one pixel: anything else is a torn or doubled object.
  expect(last.line - first.line + 1, what).toBe(rows.length);
  expect(new Set(rows.map((r) => r.pixel)).size, what).toBe(1);
  return { pixel: first.pixel, top: first.line, rows };
}

/** The digit a HUD glyph's rows spell, matched against the font. */
function digit(rows: readonly DrawnRow[]): number {
  const glyph = rows.filter((r) => r.line < FIELD_ENTRY_LINE).map((r) => r.value);
  expect(glyph).toHaveLength(DIGIT_HEIGHT);
  const value = DIGIT_FONT.findIndex((d) => d.join() === glyph.join());
  expect(value, `no digit is drawn ${glyph.join()}`).toBeGreaterThanOrEqual(0);
  return value;
}

/** Play a script from power-on and return every frame after the two that settle. */
function play(phases: readonly ScriptPhase[]): Shown[] {
  const machine = new Machine(compile(EXAMPLE).rom);
  machine.runFrame();
  machine.runFrame();
  return expandScript({ rom: 'rally', settleFrames: 2, phases }).map((swcha, i) => {
    const frame = machine.runFrame({ swcha, trace: true });
    expect(frame.scanlines, `frame ${i}`).toBe(262);
    const seen = drawn(frame);
    const puck = shape(inField(seen.ball), `frame ${i}: the puck`);
    const paddle0 = shape(inField(seen.p0), `frame ${i}: paddle 0`);
    const paddle1 = shape(inField(seen.p1), `frame ${i}: paddle 1`);
    // The decoder against the machine's own beam model, on every frame.
    const { bl, p0, p1 } = machine.tia.objects;
    expect([puck.pixel, paddle0.pixel, paddle1.pixel]).toEqual([bl, p0, p1]);
    return { puck, paddle0, paddle1, score: [digit(seen.p0), digit(seen.p1)] };
  });
}

/** Differences between neighbours: how far something moved on each frame. */
const steps = (values: readonly number[]) => values.slice(1).map((v, i) => v - (values[i] ?? v));

const PUCK_WIDTH = 2;
/** Do the puck and a paddle light the same pixel of the same line? */
function overlaps(puck: Shape, paddle: Shape): boolean {
  return paddle.rows.some((row) => {
    if (!puck.rows.some((r) => r.line === row.line)) return false;
    return Array.from({ length: PUCK_WIDTH }, (_, i) => puck.pixel + i - row.pixel).some(
      (column) => column >= 0 && column < 8 && (row.value & (0x80 >> column)) !== 0,
    );
  });
}

/**
 * One rally, both scores. Paddle 1 waits, then rises into the puck's path late
 * enough that the puck is already inside the paddle's columns when they meet.
 */
const RALLY: readonly ScriptPhase[] = [
  { frames: 115, note: 'idle: the serve passes paddle 1, p0 scores, the puck bounces off the top' },
  {
    frames: 205,
    p1: ['up'],
    note: 'paddle 1 rises into the puck, which returns and passes paddle 0',
  },
];

describe('a rally, as it is drawn', () => {
  const frames = play(RALLY);
  const x = frames.map((f) => f.puck.pixel);
  const top = frames.map((f) => f.puck.top);

  it('moves the puck at all, one pixel and one line a frame, so no test below is vacuous', () => {
    expect(steps(x.slice(0, 30))).toEqual(Array.from({ length: 29 }, () => 1));
    expect(steps(top.slice(0, 30))).toEqual(Array.from({ length: 29 }, () => -1));
  });

  /** The first line the kernel can draw is the entry row plus two. */
  it('reverses the puck at the top edge, whole and without resting there', () => {
    const at = top.indexOf(Math.min(...top));
    expect(at).toBeGreaterThan(3);
    const edge = FIELD_ENTRY_LINE + 2;
    expect(top.slice(at - 3, at + 4)).toEqual([3, 2, 1, 0, 1, 2, 3].map((d) => edge + d));
    expect(frames[at]?.puck.rows).toHaveLength(4);
    // Only the vertical component turned: it went on moving right throughout.
    expect(steps(x.slice(at - 3, at + 4))).toEqual([1, 1, 1, 1, 1, 1]);
  });

  it('reverses it at the bottom edge the same way', () => {
    const at = top.indexOf(Math.max(...top));
    const edge = FIELD_LAST_LINE - 3; // four lines tall, and its last is the field's
    expect(top.slice(at - 3, at + 4)).toEqual([3, 2, 1, 0, 1, 2, 3].map((d) => edge - d));
    expect(frames[at]?.puck.rows.at(-1)?.line).toBe(FIELD_LAST_LINE);
    expect(steps(x.slice(at - 3, at + 4))).toEqual([-1, -1, -1, -1, -1, -1]);
  });

  /**
   * THREE frames of contact and one reversal. The length is what makes "once"
   * mean something: a head-on hit overlaps for a single frame, and a rule that
   * fired on every frame of contact would pass it. Here it would turn the puck
   * round again on the second frame and leave it shaking inside the paddle.
   */
  it('reverses the puck on paddle 1 once, over a contact of three frames', () => {
    const touching = frames.flatMap((f, i) => (overlaps(f.puck, f.paddle1) ? [i] : []));
    const first = touching[0] ?? -1;
    expect(touching).toEqual([first, first + 1, first + 2]);

    // Right up to the first frame of contact, then left for as long as it is
    // in play: the latch is read after the picture that set it.
    expect(steps(x.slice(first - 20, first + 1))).toEqual(Array.from({ length: 20 }, () => 1));
    expect(steps(x.slice(first, first + 100))).toEqual(Array.from({ length: 99 }, () => -1));
  });

  /**
   * Past paddle 1 the point is p0's, past paddle 0 it is p1's, and the puck is
   * back at x 75, drawn at pixel 77, on the frame the digit changes.
   *
   * The last pixels it is drawn at are 150 and 3, not 151 and 2: the rule runs
   * in the same blank as the move that reaches the edge, so the puck never
   * appears on the bound itself.
   */
  it('scores a miss for the other side, once, and serves from the middle', () => {
    const served = steps(x).flatMap((d, i) => (Math.abs(d) > 1 ? [i + 1] : []));
    expect(served).toHaveLength(2);
    const [right = 0, left = 0] = served;
    expect([x[right - 1], x[right]]).toEqual([150, 77]);
    expect([x[left - 1], x[left]]).toEqual([3, 77]);

    const scores = frames.map((f) => f.score.join('-'));
    expect(new Set(scores.slice(0, right))).toEqual(new Set(['0-0']));
    expect(new Set(scores.slice(right, left))).toEqual(new Set(['1-0']));
    expect(new Set(scores.slice(left))).toEqual(new Set(['1-1']));
    expect(scores.length - left).toBeGreaterThan(20); // it had time to score twice

    // Served on the line it was lost on, still moving the way it was.
    expect(Math.abs((top[right] ?? 0) - (top[right - 1] ?? 0))).toBe(1);
    expect(steps(x.slice(right, right + 20))).toEqual(Array.from({ length: 19 }, () => 1));
    expect(steps(x.slice(left, left + 20))).toEqual(Array.from({ length: 19 }, () => -1));
  });

  /**
   * FAIR, decided by the user on 2026-12-19 from Stella captures. The paddles
   * were at x 16 and 140, which looks symmetric in the source and is not on
   * screen: an x stops at 149, so the court's right edge is further in than its
   * left. A puck past paddle 1 scored after 4 columns, past paddle 0 after 19.
   *
   * Measured from what is lit, over a rally that misses on both sides, so the
   * puck reaches as far each way as it ever does. Two pixels wide between an
   * odd number of columns, it cannot be served from the exact middle.
   */
  it('gives the puck the same room behind each paddle, and serves it from the middle', () => {
    const lit = (paddle: Shape) => {
      const row = paddle.rows[0];
      const on = [0, 1, 2, 3, 4, 5, 6, 7].filter((c) => ((row?.value ?? 0) & (0x80 >> c)) !== 0);
      expect(on.length).toBeGreaterThan(0);
      return { left: paddle.pixel + Math.min(...on), right: paddle.pixel + Math.max(...on) };
    };
    const [first] = frames;
    if (!first) throw new Error('no frames');
    const p0 = lit(first.paddle0);
    const p1 = lit(first.paddle1);
    const puckRight = (pixel: number) => pixel + PUCK_WIDTH - 1;

    const behind0 = p0.left - Math.min(...x);
    const behind1 = Math.max(...x.map(puckRight)) - p1.right;
    expect(behind0).toBeGreaterThan(0); // it did get past both
    expect(behind1).toBeGreaterThan(0);
    expect(behind1).toBe(behind0);

    const served = x.find((pixel, i) => Math.abs(pixel - (x[i - 1] ?? pixel)) > 1) ?? -1;
    const toPaddle0 = served - p0.right - 1;
    const toPaddle1 = p1.left - puckRight(served) - 1;
    expect(Math.abs(toPaddle0 - toPaddle1)).toBe(1);
  });

  it('leaves the paddle nobody is steering where it was', () => {
    expect(new Set(frames.map((f) => `${f.paddle0.pixel}:${f.paddle0.top}`)).size).toBe(1);
  });
});

/** Paddle 0 gets its own return: a different latch, a different rule. */
describe('a return from paddle 0', () => {
  it('reverses the puck once, and nobody scores for it', () => {
    const frames = play([
      ...RALLY.slice(0, 1),
      { frames: 31, p1: ['up'], note: 'the return from paddle 1, as above' },
      { frames: 60, p0: ['down'], p1: ['up'], note: 'paddle 0 drops toward the bottom to meet it' },
      { frames: 100, p1: ['up'], note: 'and waits there, where the puck comes up off the bottom' },
    ]);
    const x = frames.map((f) => f.puck.pixel);
    const touching = frames.flatMap((f, i) => (overlaps(f.puck, f.paddle0) ? [i] : []));
    const first = touching[0] ?? -1;
    expect(first).toBeGreaterThan(140);
    expect(touching.at(-1)).toBe(first + touching.length - 1); // one contact
    expect(steps(x.slice(first - 30, first + 1))).toEqual(Array.from({ length: 30 }, () => -1));
    expect(steps(x.slice(first, first + 30))).toEqual(Array.from({ length: 29 }, () => 1));
    expect(frames[first + 29]?.score).toEqual([1, 0]);
  });
});

/**
 * The puck comes back to a paddle that has already hit it once.
 *
 * Every contact above is a paddle's FIRST, and a rule that could fire only once
 * ever would pass them all. The flag has to clear when contact ends, and the
 * latch has to clear every frame for contact to be seen to end. Without either,
 * the second visit to paddle 1 goes straight through it.
 */
describe('a long rally', () => {
  it('turns the puck on paddle 1, on paddle 0, and on paddle 1 again', () => {
    const frames = play([
      ...RALLY.slice(0, 1),
      { frames: 31, p1: ['up'], note: 'the first return from paddle 1, as above' },
      { frames: 29, p0: ['down'], p1: ['up'], note: 'paddle 0 leaves for the bottom' },
      { frames: 31, p0: ['down'], note: 'paddle 1 stops where the puck will come back to it' },
      { frames: 214, note: 'both wait: paddle 0 returns it, and it meets paddle 1 again' },
    ]);
    const x = frames.map((f) => f.puck.pixel);

    /** The first frame of each contact with a paddle. */
    const contacts = (['paddle0', 'paddle1'] as const)
      .flatMap((paddle) =>
        frames.flatMap((f, i) => {
          const before = frames[i - 1];
          const starts =
            overlaps(f.puck, f[paddle]) && !(before && overlaps(before.puck, before[paddle]));
          return starts ? [{ frame: i, paddle }] : [];
        }),
      )
      .sort((a, b) => a.frame - b.frame);
    expect(contacts.map((c) => c.paddle)).toEqual(['paddle1', 'paddle0', 'paddle1']);

    // Once served, it turns round on those frames and on no others.
    const serve = steps(x).findIndex((d) => Math.abs(d) > 1) + 1;
    const turns = steps(x).flatMap((d, i, all) =>
      i > serve && d !== all[i - 1] ? [{ frame: i, to: d }] : [],
    );
    expect(turns).toEqual([
      { frame: contacts[0]?.frame, to: -1 },
      { frame: contacts[1]?.frame, to: 1 },
      { frame: contacts[2]?.frame, to: -1 },
    ]);
    expect(frames.length - (contacts[2]?.frame ?? 0)).toBeGreaterThan(20);
    expect(frames.at(-1)?.score).toEqual([1, 0]); // the serve's miss, and nothing since
  });
});

/**
 * Both paddles to both bounds, in opposite directions, so neither can pass on
 * the other's behaviour. Each also holds a sideways direction throughout: the
 * rules say `vertically`, so the pixel must never change.
 */
describe('the paddles', () => {
  const frames = play([
    {
      frames: 100,
      p0: ['up', 'left'],
      p1: ['down', 'right'],
      note: 'apart, 83 and 73 to the bound',
    },
    { frames: 180, p0: ['down', 'right'], p1: ['up', 'left'], note: 'across the field, 156 lines' },
  ]);
  const HIGHEST = FIELD_ENTRY_LINE + 2;
  const LOWEST = FIELD_LAST_LINE - 15; // sixteen lines tall

  it.each([
    ['paddle0', -1, HIGHEST, LOWEST],
    ['paddle1', 1, LOWEST, HIGHEST],
  ] as const)(
    '%s moves a line a frame, stops whole at one bound, then the other',
    (paddle, way, near, far) => {
      const tops = frames.map((f) => f[paddle].top);

      // It moves at all, in the direction held, so the stops below are stops.
      expect(steps(tops.slice(0, 50))).toEqual(Array.from({ length: 49 }, () => way));
      expect(steps(tops.slice(100, 150))).toEqual(Array.from({ length: 49 }, () => -way));

      // Held against the bound for the rest of each phase, and it does not move.
      expect(new Set(tops.slice(90, 100))).toEqual(new Set([near]));
      expect(new Set(tops.slice(260, 280))).toEqual(new Set([far]));
      expect([Math.min(...tops), Math.max(...tops)]).toEqual([HIGHEST, LOWEST]);

      // Sixteen rows on every frame: no bound clips one.
      expect(new Set(frames.map((f) => f[paddle].rows.length))).toEqual(new Set([16]));
    },
  );

  it('never move sideways, with left and right held throughout', () => {
    expect(new Set(frames.map((f) => `${f.paddle0.pixel},${f.paddle1.pixel}`))).toEqual(
      new Set(['11,136']),
    );
  });
});

/**
 * Two sources say the same game: this example, and the fixture that
 * rally-rules, rally-field-emitted and the checker's tests are written against.
 * What those measured -- the field band against the hand-written reference above
 * all -- is true of the example only while both compile to the same program.
 *
 * If this fails because the example was changed on purpose, change the fixture
 * with it. It compares the emitted assembly, which the bytes follow from and
 * which names the line that differs.
 */
describe('the example and the surface fixture', () => {
  it('compile to the same assembly', () => {
    const example = compile(EXAMPLE).source;
    expect(example).toContain('jsr PosObjectX');
    expect(example.split('\n')).toEqual(compile(SURFACE).source.split('\n'));
  });
});
