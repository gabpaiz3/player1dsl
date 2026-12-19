import type { FrameResult } from '../../src/index.ts';
import { type MovableName, Objects, VISIBLE_PIXELS } from '../../src/index.ts';
import { registerName } from '../../src/trace.ts';

/**
 * What a frame's TIA writes draw, read from the writes and nothing else.
 *
 * docs/testing.md, discipline 7: a game's behaviour is read from the trace,
 * because the trace is what the compiler's output is judged on. A RAM byte says
 * where a rule meant something to be; this says where the beam was told to draw
 * it, so a rule that moves a byte no kernel reads does not pass.
 *
 * The strobes and motion registers are replayed into a fresh `Objects`, which
 * is the emulator's measured model of what a strobe at a clock means.
 * `rally-behaviour.test.ts` holds the result to the positions
 * `rally-field-emitted.test.ts` pins.
 */

/** One object on one line: where its first copy sits and what it is drawn from. */
export interface DrawnRow {
  readonly line: number;
  /** Leftmost pixel of the object, lit or not. */
  readonly pixel: number;
  /** The GRP byte, or ENABL's value for the ball. Never blank: an unlit line has no row. */
  readonly value: number;
}

export interface Drawn {
  readonly p0: readonly DrawnRow[];
  readonly p1: readonly DrawnRow[];
  readonly ball: readonly DrawnRow[];
}

const STROBES: ReadonlyMap<string, MovableName> = new Map([
  ['RESP0', 'p0'],
  ['RESP1', 'p1'],
  ['RESBL', 'bl'],
]);
const FIELDS = new Map([
  ['HMP0', 'hmp0'],
  ['HMP1', 'hmp1'],
  ['HMBL', 'hmbl'],
  ['GRP0', 'grp0'],
  ['GRP1', 'grp1'],
  ['ENABL', 'enabl'],
] as const);

/**
 * Replay one frame.
 *
 * REFUSES a frame that draws an object it never positioned, because where that
 * object is would then depend on a frame this was not given. Every object
 * rally draws is strobed every frame. Also refuses a visible-pixel write to a
 * drawing register, which would draw a line partly from each value.
 */
export function drawn(frame: FrameResult): Drawn {
  const writes = frame.writes ?? [];
  if (writes.length === 0) throw new Error('the frame was not traced');
  const objects = new Objects();
  const placed = new Set<MovableName>();
  const rows = { p0: [] as DrawnRow[], p1: [] as DrawnRow[], ball: [] as DrawnRow[] };

  const show = (into: DrawnRow[], name: MovableName, line: number, value: number) => {
    if (!placed.has(name)) throw new Error(`line ${line} draws ${name}, never positioned`);
    if (objects[name] >= VISIBLE_PIXELS) throw new Error(`${name} at ${objects[name]}`);
    into.push({ line, pixel: objects[name], value });
  };

  let next = 0;
  for (let line = 0; line < frame.scanlines; line += 1) {
    for (let w = writes[next]; w && w.line === line; w = writes[++next]) {
      const name = registerName(w.register);
      const strobed = STROBES.get(name);
      const field = FIELDS.get(name as 'GRP0');
      if (strobed) {
        objects.strobe(strobed, w.clock);
        placed.add(strobed);
      } else if (name === 'HMOVE') objects.applyHmove();
      else if (name === 'HMCLR') objects.clearHmove();
      else if (field) {
        if (w.pixel >= 0 && !name.startsWith('HM')) {
          throw new Error(`line ${line} writes ${name} at pixel ${w.pixel}, mid-line`);
        }
        objects[field] = w.value;
      }
    }
    if (objects.grp0 !== 0) show(rows.p0, 'p0', line, objects.grp0);
    if (objects.grp1 !== 0) show(rows.p1, 'p1', line, objects.grp1);
    if ((objects.enabl & 0x02) !== 0) show(rows.ball, 'bl', line, objects.enabl);
  }
  return rows;
}
