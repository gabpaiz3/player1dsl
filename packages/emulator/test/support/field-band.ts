import { NTSC_FIRST_VISIBLE_LINE, repositionLines } from '@player1dsl/runtime';
import {
  compareGolden,
  type FrameResult,
  type GoldenFrame,
  Machine,
  toGoldenFrame,
} from '../../src/index.ts';
import { registerName, TIA_WRITE_NAMES, type TiaWrite } from '../../src/trace.ts';

/**
 * Rally's field band, and the comparison phase C's emitter is held to.
 *
 * Design decision 2, provenance (b): the compiler's field band must match the
 * hand-written reference, `examples/rally/reference/field.asm`, before rally's
 * golden is recorded. What is compared, in full, on each of TWO consecutive
 * frames, so that something alternating frame to frame -- flicker, which AGENTS.md
 * forbids silently -- cannot match on the one frame that happened to be traced:
 *
 *   1. the frame's length and region split;
 *   2. every TIA write from the field's entry row to its loop exit, record for
 *      record through `compareGolden` (SPEC 11.1), so (line, register, VALUE)
 *      exactly -- ENABL must be written $02 and $01 as the reference writes
 *      it, not merely with D1 set the same way;
 *   3. the value GRP0, GRP1 and ENABL hold on every band line, named per
 *      register, so a failure points at the register that differs rather than
 *      at a run the record half happened to split first;
 *   4. every GRP0, GRP1 and ENABL write in the band inside horizontal blank;
 *   5. the TIA state the band STARTS from: every register that persists across
 *      lines and shapes the picture (colours, sizes, reflection, CTRLPF, the
 *      playfield, missile enables, vertical delay), reconstructed at line 58;
 *   6. where P0, P1 and the ball sit (and M0/M1 when either is enabled), from
 *      the TIA's object positions, with no strobe or HMOVE allowed inside or
 *      after the band, since that would make an end-of-frame position stand
 *      for something the band never drew.
 *
 * NOT compared:
 *   - the WRITES above the band. The HUD and the transition are scaffolding,
 *     judged against tank-arena; what they leave behind is compared, through
 *     5 and 6.
 *   - sound, and the overscan's writes.
 *   - timing inside horizontal blank beyond "inside it": a write at clock 15
 *     and one at clock 30 compare equal.
 *   - WHEN an HMOVE is strobed. Positions are our emulator's model, and its
 *     `applyHmove` applies the full move whenever HMOVE is strobed, whatever
 *     the clock. A transition HMOVE strobed in the visible part of a line
 *     would pass here. tank-arena's golden checks the shared routine's HMOVE
 *     timing (`blank` class), and Stella is the check on the picture.
 *   - more than two frames: a pattern with a longer period than two is not
 *     excluded.
 */

/** The HUD band's height in rally's scene. */
export const RALLY_TOP_LINES = 12;

/**
 * The field's entry row: the first visible line past the HUD and the n = 2
 * transition. Computed from the catalog's cost function, so a change to the
 * transition's cost moves the band rather than leaving a stale literal.
 */
export const FIELD_ENTRY_LINE = NTSC_FIRST_VISIBLE_LINE + RALLY_TOP_LINES + repositionLines(2);

/** The loop's last line, which is the visible region's last. */
export const FIELD_LAST_LINE = NTSC_FIRST_VISIBLE_LINE + 192 - 1;

/** RAM addresses (absolute, $80-$FF) of the positions a case sets. */
export interface FieldRam {
  readonly paddle0X: number;
  readonly paddle1X: number;
  readonly ballX: number;
  readonly paddle0Y: number;
  readonly paddle1Y: number;
  readonly ballY: number;
}

/** One case: every position, x and y. y is TOP-referenced, as in tank-arena. */
export interface FieldCase {
  readonly name: string;
  readonly paddle0X: number;
  readonly paddle1X: number;
  readonly ballX: number;
  readonly paddle0Y: number;
  readonly paddle1Y: number;
  readonly ballY: number;
}

/**
 * The cases. Every one sets every x and y; the x values vary, so a candidate
 * that ignores RAM x, or positions an object from the wrong one, is caught.
 *
 * The field's drawable counters run 172 down to 1. Counter 173 is the first
 * loop line, which renders the entry row's primed zeros; counter 0 would be
 * the line after the loop exits. y = 174 therefore reaches the top edge
 * (counter 173, clipped) and y = 16 or 3 the bottom (counter 0, clipped).
 */
export const FIELD_CASES: readonly FieldCase[] = [
  {
    name: "the ball at paddle 0's height",
    paddle0X: 16,
    paddle1X: 140,
    ballX: 80,
    paddle0Y: 115,
    paddle1Y: 55,
    ballY: 108,
  },
  {
    name: "the ball at paddle 1's height",
    paddle0X: 20,
    paddle1X: 136,
    ballX: 60,
    paddle0Y: 115,
    paddle1Y: 55,
    ballY: 48,
  },
  {
    name: 'the ball clear of both paddles',
    paddle0X: 8,
    paddle1X: 149, // the largest x PosObjectX places in two lines; 150 takes three
    ballX: 121,
    paddle0Y: 115,
    paddle1Y: 55,
    ballY: 153,
  },
  {
    name: 'the paddles clipped at the top and bottom of the field',
    paddle0X: 30,
    paddle1X: 131,
    ballX: 100,
    paddle0Y: 174,
    paddle1Y: 16,
    ballY: 90,
  },
  {
    name: 'the ball at the top of the field',
    paddle0X: 16,
    paddle1X: 140,
    ballX: 45,
    paddle0Y: 115,
    paddle1Y: 55,
    ballY: 174,
  },
  {
    name: 'the ball at the bottom of the field',
    paddle0X: 16,
    paddle1X: 140,
    ballX: 112,
    paddle0Y: 115,
    paddle1Y: 55,
    ballY: 3,
  },
];

/** Registers whose value persists across lines and shapes the field's picture. */
const STATE_REGISTERS = [
  'COLUP0',
  'COLUP1',
  'COLUPF',
  'COLUBK',
  'CTRLPF',
  'NUSIZ0',
  'NUSIZ1',
  'REFP0',
  'REFP1',
  'PF0',
  'PF1',
  'PF2',
  'ENAM0',
  'ENAM1',
  'VDELP0',
  'VDELP1',
  'VDELBL',
  'RESMP0',
  'RESMP1',
] as const;

const ADDRESS: ReadonlyMap<string, number> = new Map(
  Object.entries(TIA_WRITE_NAMES).map(([code, name]) => [name, Number(code)]),
);

const MOVES = new Set(['RESP0', 'RESP1', 'RESM0', 'RESM1', 'RESBL', 'HMOVE']);

/** One traced frame of a case, plus what its band starts from. */
export interface CaseFrame {
  readonly frame: FrameResult;
  /** Each state register's value at the start of the entry row. */
  readonly bandStart: Readonly<Record<string, number>>;
  /** Object positions after the frame, in visible pixels. */
  readonly positions: Readonly<Record<'p0' | 'p1' | 'bl' | 'm0' | 'm1', number>>;
}

/**
 * One case, run: two CONSECUTIVE traced frames. The first frame's fields sit at
 * the top level, for readers that need only one; `next` is the frame after it.
 *
 * Two, because AGENTS.md forbids silent flicker, and a ROM that alternates
 * something every frame -- a colour, a position -- matches the reference on
 * every other frame. A single traced frame passes it half the time.
 */
export interface CaseRun extends CaseFrame {
  readonly next: CaseFrame;
}

/**
 * Run a ROM with one case's positions in RAM, and trace two consecutive frames.
 *
 * RAM is written after reset has run and again before the traced frame, so a
 * ROM with no game logic and one whose rules leave these bytes alone both draw
 * the case. A compiled ROM whose rules MOVE things in vertical blank must be
 * compared as a static build, or it draws a different case.
 *
 * The band's starting state is reconstructed, not sampled: the latched value
 * of every register after the settle frame, with the traced frame's writes
 * before the entry row applied on top. Registers a ROM sets once at reset are
 * therefore included, which a trace of one frame alone would miss.
 */
export function traceCase(rom: Uint8Array, ram: FieldRam, fieldCase: FieldCase): CaseRun {
  const machine = new Machine(rom);
  const set = () => {
    for (const key of ['paddle0X', 'paddle1X', 'ballX', 'paddle0Y', 'paddle1Y', 'ballY'] as const) {
      machine.riot.ram[ram[key] - 0x80] = fieldCase[key];
    }
  };
  const traced = (): CaseFrame => {
    set();
    const latched = Uint8Array.from(machine.tia.registers);
    const frame = machine.runFrame({ trace: true });
    for (const w of frame.writes ?? [])
      if (w.line < FIELD_ENTRY_LINE) latched[w.register] = w.value;
    const bandStart: Record<string, number> = {};
    for (const name of STATE_REGISTERS) bandStart[name] = latched[ADDRESS.get(name) ?? -1] ?? -1;
    const { p0, p1, bl, m0, m1 } = machine.tia.objects;
    return { frame, bandStart, positions: { p0, p1, bl, m0, m1 } };
  };
  machine.runFrame(); // reset runs here and writes the ROM's own defaults
  set();
  machine.runFrame();
  const first = traced();
  return { ...first, next: traced() };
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

const DRAWN = ['GRP0', 'GRP1', 'ENABL'] as const;

/**
 * The value a register holds on each band line: its last write on that line,
 * or the value carried from the line before. Starts from the band's own first
 * write, so the entry row's priming is part of what is compared.
 */
export function heldValues(frame: FrameResult, register: string): number[] {
  const writes = fieldBandWrites(frame).filter((w) => registerName(w.register) === register);
  const values: number[] = [];
  let value = -1; // not yet written in the band
  for (let line = FIELD_ENTRY_LINE; line <= FIELD_LAST_LINE; line++) {
    for (const w of writes) if (w.line === line) value = w.value;
    values.push(value);
  }
  return values;
}

export interface FieldMismatch {
  /**
   * `structure`, `record`, `deadline`, `clock`, `blank` -- as `compareGolden`.
   * `render`   -- a drawn register holds a different value on some band line.
   * `state`    -- a register the band starts from differs.
   * `position` -- an object sits somewhere else, or something moves one in or
   *               after the band.
   */
  readonly kind:
    | 'structure'
    | 'record'
    | 'deadline'
    | 'clock'
    | 'blank'
    | 'render'
    | 'state'
    | 'position';
  /** The register or object the mismatch is about, where there is one. */
  readonly subject?: string;
  readonly detail: string;
}

/**
 * Compare a candidate's field band against the reference's, on both traced
 * frames. Empty means equal. A mismatch on the second frame says so.
 */
export function compareFieldBands(reference: CaseRun, candidate: CaseRun): FieldMismatch[] {
  return [
    ...compareFrames(reference, candidate),
    ...compareFrames(reference.next, candidate.next).map((m) => ({
      ...m,
      detail: `second frame: ${m.detail}`,
    })),
  ];
}

function compareFrames(reference: CaseFrame, candidate: CaseFrame): FieldMismatch[] {
  const mismatches: FieldMismatch[] = compareGolden(
    [fieldBandFrame(reference.frame)],
    [fieldBandFrame(candidate.frame)],
    { includePlayers: true },
  ).map(({ kind, detail }) => ({ kind, detail }));

  for (const register of DRAWN) {
    const want = heldValues(reference.frame, register);
    const got = heldValues(candidate.frame, register);
    const at = want.findIndex((value, i) => value !== got[i]);
    if (at >= 0) {
      const line = FIELD_ENTRY_LINE + at;
      const hex = (v: number | undefined) =>
        v === undefined || v < 0 ? 'unwritten' : `$${v.toString(16)}`;
      mismatches.push({
        kind: 'render',
        subject: register,
        detail: `${register} holds ${hex(got[at])} on line ${line}, expected ${hex(want[at])}`,
      });
    }
  }

  for (const w of fieldBandWrites(candidate.frame)) {
    const name = registerName(w.register);
    if ((DRAWN as readonly string[]).includes(name) && w.pixel >= 0) {
      mismatches.push({
        kind: 'blank',
        subject: name,
        detail: `line ${w.line} ${name} landed at pixel ${w.pixel}; the reference writes it in horizontal blank`,
      });
    }
  }

  for (const name of STATE_REGISTERS) {
    const want = reference.bandStart[name];
    const got = candidate.bandStart[name];
    if (want !== got) {
      mismatches.push({
        kind: 'state',
        subject: name,
        detail: `${name} is $${got?.toString(16)} when the band starts, expected $${want?.toString(16)}`,
      });
    }
  }

  const objects: ('p0' | 'p1' | 'bl' | 'm0' | 'm1')[] = ['p0', 'p1', 'bl'];
  if (reference.bandStart.ENAM0 || candidate.bandStart.ENAM0) objects.push('m0');
  if (reference.bandStart.ENAM1 || candidate.bandStart.ENAM1) objects.push('m1');
  for (const object of objects) {
    if (reference.positions[object] !== candidate.positions[object]) {
      mismatches.push({
        kind: 'position',
        subject: object,
        detail: `${object} sits at ${candidate.positions[object]}, expected ${reference.positions[object]}`,
      });
    }
  }
  for (const [label, run] of [
    ['reference', reference],
    ['candidate', candidate],
  ] as const) {
    const late = (run.frame.writes ?? []).filter(
      (w) => w.line >= FIELD_ENTRY_LINE && MOVES.has(registerName(w.register)),
    );
    for (const w of late) {
      mismatches.push({
        kind: 'position',
        subject: registerName(w.register),
        detail: `the ${label} strobes ${registerName(w.register)} on line ${w.line}, in or after the band, so its positions are not the band's`,
      });
    }
  }
  return mismatches;
}
