import { NTSC_FIRST_VISIBLE_LINE, repositionLines } from '@player1dsl/runtime';
import {
  compareGolden,
  type FrameResult,
  type GoldenFrame,
  type GoldenMismatch,
  Machine,
  toGoldenFrame,
} from '../../src/index.ts';
import { registerName, type TiaWrite } from '../../src/trace.ts';

/**
 * Rally's field band, and the comparison phase C's emitter is held to.
 *
 * Design decision 2, provenance (b): the compiler's field band must match the
 * hand-written reference, `examples/rally/reference/field.asm`, write for write,
 * before rally's golden is recorded. Only the field band and the frame's length
 * are compared. The HUD and the transition above it are scaffolding that put
 * the band on rally's scanlines; the compiler draws them with pieces already
 * proven against tank-arena.
 */

/** The HUD band's height in rally's scene. */
export const RALLY_TOP_LINES = 12;

/**
 * The field's entry row: the first visible line, past the HUD and the n = 2
 * transition. Computed from the catalog's own cost function, so a change to the
 * transition's cost moves the band rather than leaving a stale literal.
 */
export const FIELD_ENTRY_LINE = NTSC_FIRST_VISIBLE_LINE + RALLY_TOP_LINES + repositionLines(2);

/** The loop's last line, which is the visible region's last. */
export const FIELD_LAST_LINE = NTSC_FIRST_VISIBLE_LINE + 192 - 1;

/** RAM addresses (absolute, $80-$FF) of the positions a case sets. */
export interface FieldRam {
  readonly paddle0Y: number;
  readonly paddle1Y: number;
  readonly ballY: number;
}

export interface FieldCase {
  readonly name: string;
  readonly paddle0Y: number;
  readonly paddle1Y: number;
  readonly ballY: number;
}

/**
 * The cases the design names: the ball at each paddle's height and clear of
 * both. The fourth puts the paddles at the field's edges, where the padded
 * table's wrap and the loop's last line do the clipping.
 */
export const FIELD_CASES: readonly FieldCase[] = [
  { name: "the ball at paddle 0's height", paddle0Y: 100, paddle1Y: 40, ballY: 105 },
  { name: "the ball at paddle 1's height", paddle0Y: 100, paddle1Y: 40, ballY: 45 },
  { name: 'the ball clear of both paddles', paddle0Y: 100, paddle1Y: 40, ballY: 150 },
  { name: "the paddles at the field's edges", paddle0Y: 158, paddle1Y: 1, ballY: 80 },
];

/**
 * Run a ROM with one case's positions written into RAM, and trace a frame.
 *
 * RAM is written after reset has run and before every frame that follows, so
 * the reference, which has no game logic, and a compiled ROM, whose rules may
 * move things in vertical blank, both draw the case's positions. A compiled
 * ROM compared this way must be one whose rules do not rewrite these positions
 * between vertical blank and the field (a static build, or rules that leave
 * them alone).
 */
export function traceCase(rom: Uint8Array, ram: FieldRam, fieldCase: FieldCase): FrameResult {
  const machine = new Machine(rom);
  const set = () => {
    machine.riot.ram[ram.paddle0Y - 0x80] = fieldCase.paddle0Y;
    machine.riot.ram[ram.paddle1Y - 0x80] = fieldCase.paddle1Y;
    machine.riot.ram[ram.ballY - 0x80] = fieldCase.ballY;
  };
  machine.runFrame(); // reset runs here and writes the ROM's own defaults
  set();
  machine.runFrame();
  set();
  return machine.runFrame({ trace: true });
}

/** The writes from the field's entry row to its loop exit, inclusive. */
export function fieldBandWrites(frame: FrameResult): TiaWrite[] {
  return (frame.writes ?? []).filter(
    (w) => w.line >= FIELD_ENTRY_LINE && w.line <= FIELD_LAST_LINE,
  );
}

/** A frame reduced to its structure and its field band, as a golden frame. */
export function fieldBandFrame(frame: FrameResult): GoldenFrame {
  return toGoldenFrame(0, 0xff, 0xff, { ...frame, writes: fieldBandWrites(frame) });
}

const DRAWN = new Set(['GRP0', 'GRP1', 'ENABL']);

/**
 * Compare a candidate's field band against the reference's.
 *
 * SPEC 11.1's equivalence through `compareGolden`: frame length and region
 * split, then (line, register, value) record by record, with each register's
 * timing class. One rule stricter than that comparator, because it carries no
 * deadline for ENABL and only a conservative one for the players: every GRP0,
 * GRP1 and ENABL write in the candidate's band must land in horizontal blank,
 * as every one of the reference's does. The ball moves every frame, so a late
 * ENABL is the write most likely to tear.
 */
export function compareFieldBands(
  reference: FrameResult,
  candidate: FrameResult,
): GoldenMismatch[] {
  const mismatches = compareGolden([fieldBandFrame(reference)], [fieldBandFrame(candidate)], {
    includePlayers: true,
  });
  for (const w of fieldBandWrites(candidate)) {
    if (DRAWN.has(registerName(w.register)) && w.pixel >= 0) {
      mismatches.push({
        frame: 0,
        kind: 'blank',
        detail: `line ${w.line} ${registerName(w.register)} landed at pixel ${w.pixel}; the reference writes it in horizontal blank`,
      });
    }
  }
  return mismatches;
}
