import type { FrameResult } from '../../src/index.ts';
import { registerName } from '../../src/trace.ts';

/**
 * What every visible line of a lane-crossing frame starts with: the five
 * registers its lanes, boundaries, frog and HUD are made of, held at the line's first
 * visible pixel.
 *
 * Replayed from the frame's TIA writes, like `drawn()`, and for the same
 * reason (docs/testing.md, discipline 7): the trace is what a kernel is judged
 * on. A write inside a line's horizontal blank counts for that line; a write
 * at a visible pixel counts from the next.
 *
 * REFUSES a frame that shows a register it never wrote. A register written
 * only at reset, or only on an earlier frame, would otherwise be read here as
 * whatever the replay started from, and a test of "the HUD undoes the lanes'
 * leftovers" would pass on a frame that never undid them.
 *
 * The one exception is asked for by name. A register in `late` reads -1, which is
 * no colour and no graphics byte, until its first write, so a caller that compares
 * it still fails on a line that draws with it. The game with lives needs it for
 * COLUP1, which is written inside visible line 0, three lines above the icons.
 */
export interface LaneRow {
  /** Visible line, 0 to 191. */
  readonly line: number;
  readonly colubk: number;
  readonly colup0: number;
  readonly colup1: number;
  readonly grp0: number;
  readonly grp1: number;
  readonly nusiz1: number;
}

const REGISTERS = {
  COLUBK: 'colubk',
  COLUP0: 'colup0',
  COLUP1: 'colup1',
  GRP0: 'grp0',
  GRP1: 'grp1',
  NUSIZ1: 'nusiz1',
} as const;
type Held = keyof typeof REGISTERS;

export function laneRows(frame: FrameResult, late: readonly Held[] = []): LaneRow[] {
  const writes = frame.writes ?? [];
  if (writes.length === 0) throw new Error('the frame was not traced');
  const first = frame.vsyncLines + frame.vblankLines;
  const held = new Map<Held, number>();
  const rows: LaneRow[] = [];

  const apply = (register: number, value: number) => {
    const name = registerName(register);
    if (name in REGISTERS) held.set(name as Held, value);
  };
  const read = (name: Held, line: number): number => {
    const value = held.get(name) ?? (late.includes(name) ? -1 : undefined);
    if (value === undefined) throw new Error(`visible line ${line} shows ${name}, never written`);
    return value;
  };

  let next = 0;
  for (let line = 0; line < frame.scanlines; line += 1) {
    const later: { register: number; value: number }[] = [];
    for (let w = writes[next]; w && w.line === line; w = writes[++next]) {
      if (w.pixel < 0) apply(w.register, w.value);
      else later.push(w);
    }
    const visible = line - first;
    if (visible >= 0 && visible < frame.visibleLines) {
      rows.push({
        line: visible,
        colubk: read('COLUBK', visible),
        colup0: read('COLUP0', visible),
        colup1: read('COLUP1', visible),
        grp0: read('GRP0', visible),
        grp1: read('GRP1', visible),
        nusiz1: read('NUSIZ1', visible),
      });
    }
    for (const w of later) apply(w.register, w.value);
  }
  return rows;
}
