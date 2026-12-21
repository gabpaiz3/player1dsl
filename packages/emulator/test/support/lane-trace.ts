import type { FrameResult, TiaWrite } from '../../src/index.ts';
import { ignoresValue, registerName } from '../../src/trace.ts';
import { drawn } from './drawn.ts';
import { LANE_FIRST_VISIBLE, type LaneFrame, START_REGISTERS } from './lane-cases.ts';

/**
 * The comparison phase C's emitted lane kernel is held to
 * `examples/frog-crossing/reference/lanes.asm` by: every write of the visible
 * region, the state it starts from, and where the objects are drawn.
 *
 * What it deliberately does not compare (plan, "Decisions"):
 *
 * - **A `WSYNC`'s clock.** A `WSYNC` is compared by line and by count. Its own
 *   clock changes no pixel: it records only when the CPU reached the end of its
 *   line. In the reference no TIA write follows a frog-lane branch on its line
 *   but the `WSYNC` that ends it, so where an assembler happens to place that
 *   branch can move only that `WSYNC`, by 3 clocks if it crosses a page. Every
 *   write after a `WSYNC` is still compared at its exact clock. The bound on
 *   how far a `WSYNC` may move is a separate check (lanes-emitted.test.ts).
 * - **A strobe's value**, which the hardware ignores (SPEC §11.1).
 * - **Vertical blank and overscan**, which the reference marks as scaffolding.
 *   What vertical blank LEAVES is compared, below.
 */

const WSYNC = 0x02;

const VBLANK_FIRST = 3;
const VBLANK_LAST = LANE_FIRST_VISIBLE - 1;
const VISIBLE_LAST = LANE_FIRST_VISIBLE + 191;

/** The lanes' leftovers: vertical blank must write each one in THIS frame (decision 3). */
const LEFTOVERS = ['NUSIZ1', 'COLUBK', 'GRP0', 'GRP1'] as const;

const hex = (value: number) => `$${value.toString(16).padStart(2, '0').toUpperCase()}`;

/** A write as the comparison reads it: no clock for a WSYNC, no value for a strobe. */
function describeWrite(w: TiaWrite): string {
  const name = registerName(w.register);
  if (w.register === WSYNC) return `line ${w.line} ${name}`;
  if (ignoresValue(w.register)) return `line ${w.line} clock ${w.clock} ${name}`;
  return `line ${w.line} clock ${w.clock} ${name}=${hex(w.value)}`;
}

/**
 * Every TIA write on frame lines `firstLine` to `lastLine`, in order, compared
 * as (line, clock, register, value), with a WSYNC's clock and a strobe's value
 * left out. One message per differing write, naming its line, clock and
 * register in both frames; `[]` when they agree.
 */
export function compareLaneWrites(
  reference: FrameResult,
  compiled: FrameResult,
  firstLine: number,
  lastLine: number,
): string[] {
  const inRange = (frame: FrameResult) =>
    (frame.writes ?? []).filter((w) => w.line >= firstLine && w.line <= lastLine);
  const [want, got] = [inRange(reference), inRange(compiled)];
  if (want.length === 0)
    throw new Error(
      `the reference has no writes on lines ${firstLine}-${lastLine}: was it traced?`,
    );
  const messages: string[] = [];
  for (let i = 0; i < Math.max(want.length, got.length); i += 1) {
    const [w, g] = [want[i], got[i]];
    const [a, b] = [w && describeWrite(w), g && describeWrite(g)];
    if (a === b) continue;
    messages.push(
      `${a ? `reference ${a}` : 'reference has no write'}, ${b ? `compiled ${b}` : 'compiled has no write'}`,
    );
  }
  return messages;
}

/** `[]` when the two frames agree; otherwise one message per difference. */
export function compareLaneFrames(reference: LaneFrame, compiled: LaneFrame): string[] {
  const messages: string[] = [];

  // 1. The frame split.
  for (const [who, f] of [
    ['reference', reference.frame],
    ['compiled', compiled.frame],
  ] as const) {
    const split = [f.vsyncLines, f.vblankLines, f.visibleLines, f.overscanLines].join('/');
    if (f.scanlines !== 262 || split !== '3/37/192/30') {
      messages.push(`the ${who} frame is ${f.scanlines} lines, ${split}`);
    }
  }

  // 2. Every write of the visible region.
  messages.push(
    ...compareLaneWrites(reference.frame, compiled.frame, LANE_FIRST_VISIBLE, VISIBLE_LAST),
  );

  // 3a. The lanes' leftovers, written in this frame's vertical blank, in both.
  // Decision 3's guard: a frame that leaves one to an earlier frame's write
  // is a difference, even if the value happens to agree.
  for (const [who, f] of [
    ['reference', reference.frame],
    ['compiled', compiled.frame],
  ] as const) {
    for (const name of LEFTOVERS) {
      const written = (f.writes ?? []).some(
        (w) => w.line >= VBLANK_FIRST && w.line <= VBLANK_LAST && registerName(w.register) === name,
      );
      if (!written) {
        messages.push(
          `${name} is not written in vertical blank (frame lines ${VBLANK_FIRST} to ${VBLANK_LAST}) of the ${who} frame`,
        );
      }
    }
  }

  // 3b. The state line 40 starts from, by value only.
  for (const name of START_REGISTERS) {
    const [want, got] = [reference.start[name], compiled.start[name]];
    if (want === undefined || got === undefined) throw new Error(`no starting ${name}`);
    if (want !== got) {
      messages.push(
        `${name} starts line ${LANE_FIRST_VISIBLE} at ${hex(got)} in the compiled frame, and at ${hex(want)} in the reference`,
      );
    }
  }

  // 4. Where P0 and P1 are drawn, record for record: the digits' positions,
  // which vertical blank set, among them.
  const [d, e] = [drawn(reference.frame), drawn(compiled.frame)];
  for (const [label, want, got] of [
    ['P0', d.p0, e.p0],
    ['P1', d.p1, e.p1],
  ] as const) {
    const row = (r: (typeof want)[number] | undefined) =>
      r ? `line ${r.line} pixel ${r.pixel} ${hex(r.value)}` : 'none';
    for (let i = 0; i < Math.max(want.length, got.length); i += 1) {
      const [a, b] = [row(want[i]), row(got[i])];
      if (a !== b) messages.push(`${label} row ${i}: reference ${a}, compiled ${b}`);
    }
  }
  return messages;
}
