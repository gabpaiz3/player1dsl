/**
 * The golden trace format.
 *
 * SPEC.md 11.1 defines equivalence: two ROMs match when, driven by the same
 * input script, they produce the same sequence of TIA writes -- identical
 * register, scanline, and value where the hardware reads one, with a colour
 * clock that meets that register's deadline. The clock itself is NOT asserted, because clock position is a
 * function of instruction cycle counts, and demanding exact clocks would forbid
 * the compiler from ever choosing a different-but-correct instruction sequence.
 *
 * This module is pure: no file I/O, so it is testable without fixtures on disk.
 */

import type { FrameResult } from './machine.ts';
import { SWCHA_IDLE } from './riot.ts';
import {
  ignoresValue,
  readDeadline,
  registerName,
  TIA_WRITE_NAMES,
  type TiaWrite,
  timingClass,
} from './trace.ts';

/** WSYNC is a strobe with no value; the frame's scanline structure covers it. */
const WSYNC = 0x02;

/**
 * One canonical entry. `line === endLine` for a single write; a wider range is
 * a run of consecutive scanlines that each carried exactly this write.
 */
export interface GoldenRecord {
  readonly line: number;
  readonly endLine: number;
  readonly register: number;
  readonly value: number;
  /** Visible pixel, or -1 in horizontal blank. Runs are always -1. */
  readonly pixel: number;
  /**
   * A visible object write's deadline, from a live trace (`TiaWrite.readPixel`).
   * NOT in the file format: it is derived from where the object was, not part of
   * what two ROMs must agree on, so only the traced side of a comparison has it.
   */
  readonly readPixel?: number;
}

/** The fire buttons held during a frame. */
export interface FireButtons {
  readonly fire0?: boolean;
  readonly fire1?: boolean;
}

/** A button that was up is left out, so a frame without one is what it always was. */
export interface GoldenFrame extends FireButtons {
  readonly index: number;
  readonly swcha: number;
  readonly swchb: number;
  readonly scanlines: number;
  /** vsync, vblank, visible, overscan. */
  readonly regions: readonly [number, number, number, number];
  readonly records: readonly GoldenRecord[];
}

export interface GoldenHeader {
  readonly rom: string;
  readonly input: string;
  readonly frames: number;
  readonly settleFrames: number;
}

function hex2(value: number): string {
  return `$${(value & 0xff).toString(16).padStart(2, '0')}`;
}

/**
 * A write's value as far as two ROMs must agree on it: nothing at all for a
 * strobe, where it is only what the register used for the store was left holding.
 * Recorded all the same, because the file says what happened.
 */
function comparedValue(write: { readonly register: number; readonly value: number }): string {
  return ignoresValue(write.register) ? 'any' : `${write.value}`;
}

/** One scanline's writes, in the order they happened. */
interface LineGroup {
  readonly line: number;
  readonly writes: TiaWrite[];
  /**
   * Identity for merging: the whole line's (register, compared value) sequence.
   * Compared, or a strobe's leftover value would decide where a run ends, and
   * the comparison below would see it as a different line range.
   */
  readonly signature: string;
  /** A line containing any visible write never merges -- its pixels matter. */
  readonly allBlank: boolean;
}

/**
 * Collapse a frame's writes into canonical records.
 *
 * Collapsing is per-SCANLINE-SIGNATURE, not per-register. That distinction was
 * MEASURED, not designed: the first version merged writes adjacent in the
 * stream, and the first generated golden collapsed nothing at all -- 33390
 * records and 489 KB against a predicted ~50 KB. GRP0 and GRP1 alternate on
 * every line of the field loop, so no two consecutive writes ever share a
 * register and the run detector never fired once in 90 frames.
 *
 * Merging whole scanlines instead matches the actual structure -- the field
 * loop repeats the same pair of writes for most of 158 lines -- and preserves
 * stream order, which the comparator compares positionally.
 *
 * Only all-blank lines merge. A line containing a visible write is emitted
 * write-by-write with its pixel, because that is what the deadline check
 * consults and a run would lose it.
 */
export function toRecords(writes: readonly TiaWrite[]): GoldenRecord[] {
  const groups: LineGroup[] = [];
  for (const write of writes) {
    if (write.register === WSYNC) continue;
    const last = groups.at(-1);
    if (last && last.line === write.line) {
      last.writes.push(write);
      continue;
    }
    groups.push({ line: write.line, writes: [write], signature: '', allBlank: true });
  }

  const sealed = groups.map((group) => ({
    ...group,
    signature: group.writes.map((x) => `${x.register}=${comparedValue(x)}`).join(','),
    allBlank: group.writes.every((x) => x.pixel < 0),
  }));

  const records: GoldenRecord[] = [];
  for (let i = 0; i < sealed.length; i += 1) {
    const group = sealed[i];
    if (!group) continue;

    if (!group.allBlank) {
      for (const write of group.writes) {
        records.push({
          line: write.line,
          endLine: write.line,
          register: write.register,
          value: write.value,
          pixel: write.pixel,
          ...(write.readPixel === undefined ? {} : { readPixel: write.readPixel }),
        });
      }
      continue;
    }

    let end = i;
    while (end + 1 < sealed.length) {
      const next = sealed[end + 1];
      const current = sealed[end];
      if (!next || !current) break;
      if (!next.allBlank || next.signature !== group.signature || next.line !== current.line + 1) {
        break;
      }
      end += 1;
    }

    const endLine = sealed[end]?.line ?? group.line;
    for (const write of group.writes) {
      records.push({
        line: group.line,
        endLine,
        register: write.register,
        value: write.value,
        pixel: -1,
      });
    }
    i = end;
  }
  return records;
}

export function formatRecord(record: GoldenRecord): string {
  const lines =
    record.line === record.endLine ? `${record.line}` : `${record.line}..${record.endLine}`;
  const where = record.pixel >= 0 ? ` px${record.pixel}` : '';
  return `${lines} ${registerName(record.register)} ${hex2(record.value)}${where}`;
}

/** Only the buttons that were pressed, so an unpressed one leaves no key behind. */
function pressedOnly({ fire0, fire1 }: FireButtons): FireButtons {
  return { ...(fire0 ? { fire0 } : {}), ...(fire1 ? { fire1 } : {}) };
}

/** ` fire=0`, ` fire=1` or ` fire=01`; nothing at all when neither was pressed. */
function formatFire({ fire0, fire1 }: FireButtons): string {
  const pressed = `${fire0 ? '0' : ''}${fire1 ? '1' : ''}`;
  return pressed === '' ? '' : ` fire=${pressed}`;
}

/** What was pressed in a frame, as its line in the file says it. */
function formatInput(frame: GoldenFrame): string {
  return `swcha=${hex2(frame.swcha)} swchb=${hex2(frame.swchb)}${formatFire(frame)}`;
}

export function serialiseGolden(frames: readonly GoldenFrame[], header: GoldenHeader): string {
  const out: string[] = [
    '# player1dsl golden trace v1',
    `# rom: ${header.rom}`,
    `# input: ${header.input}`,
    `# frames: ${header.frames} (after ${header.settleFrames} settle frames)`,
    '# regenerate: npm run golden',
    '#',
    // The goldens committed before 2026-12-20 say "Equality is asserted on (line,
    // register, value)", which was never quite true, and those before 2027-01-01 leave
    // out what was pressed, which was not compared. They keep it: a recording whose
    // frames are unchanged keeps its committed text, header and all.
    "# Compared, in order: what was pressed; the frame's lines; each write's register; its",
    '# value, unless the hardware ignores it (a strobe); and its line, from line 40 on. The',
    '# pixel is recorded for visible writes. A strobe that places an object must land on the',
    '# same pixel; HMOVE and RSYNC in horizontal blank; PF0-PF2, GRP0, GRP1 and ENABL before',
    '# the beam reads them. Nothing else is held to a pixel: a late COLUxx or ENAMx write',
    '# still passes.',
  ];
  for (const frame of frames) {
    out.push(
      `frame ${frame.index} ${formatInput(frame)} ` +
        `lines=${frame.scanlines} regions=${frame.regions.join('/')}`,
    );
    for (const record of frame.records) out.push(`  ${formatRecord(record)}`);
  }
  return `${out.join('\n')}\n`;
}

/** Build a GoldenFrame from a traced FrameResult. */
export function toGoldenFrame(
  index: number,
  swcha: number,
  swchb: number,
  frame: FrameResult,
  buttons: FireButtons = {},
): GoldenFrame {
  return {
    index,
    swcha,
    swchb,
    ...pressedOnly(buttons),
    scanlines: frame.scanlines,
    regions: [frame.vsyncLines, frame.vblankLines, frame.visibleLines, frame.overscanLines],
    records: toRecords(frame.writes ?? []),
  };
}

const REGISTER_BY_NAME: ReadonlyMap<string, number> = new Map(
  Object.entries(TIA_WRITE_NAMES).map(([code, name]) => [name, Number(code)]),
);

const FRAME_RE =
  /^frame (\d+) swcha=\$([0-9a-f]{2}) swchb=\$([0-9a-f]{2})(?: fire=(0|1|01))? lines=(\d+) regions=(\d+)\/(\d+)\/(\d+)\/(\d+)$/;
const RECORD_RE = /^(\d+)(?:\.\.(\d+))? ([A-Z0-9$]+) \$([0-9a-f]{2})(?: px(\d+))?$/;

/**
 * Parse a golden back into frames.
 *
 * Throws on anything it does not recognise. A parser that skips unknown lines
 * would let a corrupted golden compare clean against everything -- the same
 * class of defect as a detector that never fires.
 */
export function parseGolden(text: string): GoldenFrame[] {
  const frames: GoldenFrame[] = [];
  let current: { header: Omit<GoldenFrame, 'records'>; records: GoldenRecord[] } | null = null;

  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const raw = lines[i] ?? '';
    if (raw.trim() === '' || raw.startsWith('#')) continue;

    if (!raw.startsWith('  ')) {
      const m = FRAME_RE.exec(raw.trim());
      if (!m) throw new Error(`golden line ${i + 1}: unrecognised frame header: ${raw}`);
      if (current) frames.push({ ...current.header, records: current.records });
      const fire = m[4] ?? '';
      current = {
        header: {
          index: Number(m[1]),
          swcha: Number.parseInt(m[2] as string, 16),
          swchb: Number.parseInt(m[3] as string, 16),
          ...pressedOnly({ fire0: fire.includes('0'), fire1: fire.includes('1') }),
          scanlines: Number(m[5]),
          regions: [Number(m[6]), Number(m[7]), Number(m[8]), Number(m[9])],
        },
        records: [],
      };
      continue;
    }

    const m = RECORD_RE.exec(raw.trim());
    if (!m || !current) throw new Error(`golden line ${i + 1}: unrecognised record: ${raw}`);
    const register = REGISTER_BY_NAME.get(m[3] as string);
    if (register === undefined) {
      throw new Error(`golden line ${i + 1}: unknown register ${m[3]}`);
    }
    const line = Number(m[1]);
    current.records.push({
      line,
      endLine: m[2] === undefined ? line : Number(m[2]),
      register,
      value: Number.parseInt(m[4] as string, 16),
      pixel: m[5] === undefined ? -1 : Number(m[5]),
    });
  }
  if (current) frames.push({ ...current.header, records: current.records });
  return frames;
}

export type Direction = 'up' | 'down' | 'left' | 'right';

export interface ScriptPhase {
  readonly frames: number;
  readonly p0?: readonly Direction[];
  readonly p1?: readonly Direction[];
  /** The left joystick's fire button, held for the whole phase. */
  readonly fire0?: boolean;
  /** The right joystick's. */
  readonly fire1?: boolean;
  /** Why this phase exists. Committed scripts must say what they exercise. */
  readonly note: string;
}

export interface InputScript {
  readonly rom: string;
  readonly settleFrames: number;
  readonly phases: readonly ScriptPhase[];
}

/**
 * SWCHA bits, active LOW. The high nibble is the left controller and the low
 * nibble the right -- the layout the reference kernel's J0_/J1_ masks encode.
 */
const P0_BITS: Readonly<Record<Direction, number>> = {
  up: 0x10,
  down: 0x20,
  left: 0x40,
  right: 0x80,
};
const P1_BITS: Readonly<Record<Direction, number>> = {
  up: 0x01,
  down: 0x02,
  left: 0x04,
  right: 0x08,
};

function maskFor(
  directions: readonly Direction[] | undefined,
  bits: Readonly<Record<Direction, number>>,
): number {
  let mask = 0;
  for (const direction of directions ?? []) {
    const bit = bits[direction];
    if (bit === undefined) throw new Error(`unknown joystick direction "${direction}"`);
    mask |= bit;
  }
  return mask;
}

const PHASE_KEYS: readonly string[] = ['frames', 'p0', 'p1', 'fire0', 'fire1', 'note'];

/** Scripts are cast from JSON, so a mistyped button would otherwise never be pressed. */
function checkPhase(phase: ScriptPhase): void {
  for (const key of Object.keys(phase)) {
    if (PHASE_KEYS.includes(key)) continue;
    throw new Error(
      `input script phase has an unknown key "${key}"; it takes ${PHASE_KEYS.join(', ')}`,
    );
  }
  for (const button of ['fire0', 'fire1'] as const) {
    const value: unknown = phase[button];
    if (value === undefined || typeof value === 'boolean') continue;
    throw new Error(`input script ${button} must be true or false, not ${JSON.stringify(value)}`);
  }
}

/** One frame's controllers, as `Machine.runFrame` takes them. */
export interface FrameInput {
  readonly swcha: number;
  readonly fire0: boolean;
  readonly fire1: boolean;
}

/** Expand a script to the controllers of every frame. */
export function expandInputs(script: InputScript): FrameInput[] {
  const inputs: FrameInput[] = [];
  for (const phase of script.phases) {
    checkPhase(phase);
    const pressed = maskFor(phase.p0, P0_BITS) | maskFor(phase.p1, P1_BITS);
    const input = {
      swcha: SWCHA_IDLE & ~pressed & 0xff,
      fire0: phase.fire0 ?? false,
      fire1: phase.fire1 ?? false,
    };
    for (let i = 0; i < phase.frames; i += 1) inputs.push(input);
  }
  return inputs;
}

/**
 * Only the SWCHA bytes, for a script that presses no fire button. One that does is
 * refused: the press would never reach the ROM, and a test of it would pass anyway.
 */
export function expandScript(script: InputScript): number[] {
  const bytes = expandInputs(script).map((input) => input.swcha);
  if (script.phases.some((phase) => phase.fire0 || phase.fire1)) {
    throw new Error(
      'this script presses a fire button, which expandScript drops: use expandInputs',
    );
  }
  return bytes;
}

export interface GoldenMismatch {
  readonly frame: number;
  /**
   * `input`     -- the two frames were not given the same sticks, switches and
   *                buttons, so nothing else about them is comparable.
   * `structure` -- frame count or region split differs.
   * `record`    -- a (line, register, value) entry differs.
   * `deadline`  -- an actual write landed at or after its register's read pixel.
   * `clock`     -- a beam-position-sensitive strobe landed at a different pixel,
   *                so it means something different despite writing the same
   *                value on the same line.
   * `blank`     -- a strobe that must happen in horizontal blank did not.
   */
  readonly kind: 'input' | 'structure' | 'record' | 'deadline' | 'clock' | 'blank';
  readonly detail: string;
}

/**
 * Compare a candidate trace against a golden.
 *
 * Equality covers (line, endLine, register, value) -- the observable content --
 * but not the value of a strobe, which the hardware ignores (`ignoresValue`).
 * Until 2026-12-19 it was compared, so `stx HMCLR` for `sta HMCLR` failed both
 * goldens with the picture unchanged.
 * The colour clock is NOT compared: it is a function of instruction cycle
 * counts, so comparing it would force a compiler to reproduce the reference's
 * exact instruction selection, which is transcription rather than compilation.
 * Each visible write is instead checked against its register's read deadline,
 * which is what actually decides whether the write appears on screen: a fixed
 * pixel for PF0-PF2, and where the object sits for GRP0, GRP1 and ENABL. That
 * needs `actual` to come from a live trace; see `readDeadline`.
 *
 * What was pressed is compared too: equivalence is between ROMs driven by the same
 * script (SPEC 11.1), and a press that does nothing leaves no write to show it.
 */
/**
 * A few records either side of a divergence, both sides aligned.
 *
 * Record comparison is positional, so one extra or missing write shifts every
 * later record and the divergence gets reported wherever the shift became
 * visible rather than where it was caused. Without surrounding context, the
 * whole diagnostic from a 6990-record golden is "something differs at 412",
 * which is not enough to work from.
 */
function context(
  want: readonly GoldenRecord[],
  got: readonly GoldenRecord[],
  at: number,
  window = 2,
): string {
  const from = Math.max(0, at - window);
  const to = at + window;
  const lines: string[] = [];
  for (let i = from; i <= to; i += 1) {
    const a = want[i];
    const b = got[i];
    if (!a && !b) continue;
    const marker = i === at ? '>>' : '  ';
    lines.push(
      `    ${marker} [${i}] expected ${a ? formatRecord(a) : '(none)'} | got ${b ? formatRecord(b) : '(none)'}`,
    );
  }
  return lines.join('\n');
}

/**
 * The rules that (line, register, value) equality cannot express.
 *
 * A strobe carries no value: RESP0 means "latch the player's position HERE",
 * and what it means is entirely the beam position at that instant. Comparing
 * only the triple says two ROMs are equivalent when one draws the player thirty
 * clocks further right -- see tests/fixtures/timing/resp-base.asm and its twin.
 *
 * The pixel is compared rather than the colour clock because the golden format
 * stores the pixel. That is exact for any strobe in the visible region, which
 * is where coarse positioning happens. LIMITATION, deliberately recorded: two
 * strobes at different clocks INSIDE horizontal blank both store -1 and compare
 * equal here. Whether that hides a real position difference is unmeasured;
 * docs/kernel-measurements.md carries it as an open item.
 */
function positionMismatch(a: GoldenRecord, b: GoldenRecord): Omit<GoldenMismatch, 'frame'> | null {
  if (a.register !== b.register) return null; // the equality half reports this better

  switch (timingClass(a.register)) {
    case 'exact':
      if (a.pixel === b.pixel) return null;
      return {
        kind: 'clock',
        detail:
          `${formatRecord(b)} strobed at pixel ${b.pixel}, expected ${a.pixel} -- ` +
          `${registerName(a.register)} carries no value, so its position IS its meaning`,
      };
    case 'blank':
      if (b.pixel < 0) return null;
      return {
        kind: 'blank',
        detail: `${formatRecord(b)} left horizontal blank; ${registerName(a.register)} must be strobed inside it`,
      };
    default:
      return null; // deadlines are checked after the stream comparison
  }
}

/**
 * What equality MEANS, and it depends on the region.
 *
 * A scanline number is an equivalence property only where the code is
 * straight-line. The visible region is counted WSYNCs with no data-dependent
 * branch, so its landmarks -- lines 40, 57, 65, 224, 232 -- are identical
 * across all 90 golden frames, and comparing them exactly is comparing content.
 *
 * Vertical blank is not. The joystick code's branches change how many cycles
 * run before positioning, so the reference's own RESP0 lands on line 5 in some
 * frames and line 6 in others. Asserting a line there forces a compiler to
 * reproduce the reference's branch structure -- transcription rather than
 * compilation, and the same argument the spec already makes about the colour
 * clock.
 *
 * `pixel` is deliberately absent from BOTH keys, and it is still checked: a
 * strobe's pixel is load-bearing -- it is what carries a RESPx's meaning -- and
 * `positionMismatch` compares it immediately after this, per register class. It
 * reports a moved strobe as a `clock` mismatch and a write that left horizontal
 * blank as a `blank` one, which are both better diagnostics than the `record`
 * this key would produce.
 */
const FIRST_VISIBLE_LINE = 40;

function recordKey(record: GoldenRecord): string {
  return record.line < FIRST_VISIBLE_LINE
    ? `blank ${record.register} ${comparedValue(record)}`
    : `visible ${record.line}-${record.endLine} ${record.register} ${comparedValue(record)}`;
}

export function compareGolden(
  expected: readonly GoldenFrame[],
  actual: readonly GoldenFrame[],
): GoldenMismatch[] {
  const mismatches: GoldenMismatch[] = [];

  if (expected.length !== actual.length) {
    return [
      {
        frame: -1,
        kind: 'structure',
        detail: `expected ${expected.length} frames, got ${actual.length}`,
      },
    ];
  }

  for (let f = 0; f < expected.length; f += 1) {
    const want = expected[f];
    const got = actual[f];
    if (!want || !got) continue;

    const [asked, given] = [formatInput(want), formatInput(got)];
    if (asked !== given) {
      mismatches.push({ frame: f, kind: 'input', detail: `expected ${asked}, got ${given}` });
    }

    if (want.scanlines !== got.scanlines || want.regions.join('/') !== got.regions.join('/')) {
      mismatches.push({
        frame: f,
        kind: 'structure',
        detail:
          `expected ${want.scanlines} lines ${want.regions.join('/')}, ` +
          `got ${got.scanlines} lines ${got.regions.join('/')}`,
      });
    }

    const limit = Math.max(want.records.length, got.records.length);
    for (let i = 0; i < limit; i += 1) {
      const a = want.records[i];
      const b = got.records[i];
      if (!a && b) {
        mismatches.push({
          frame: f,
          kind: 'record',
          detail: `extra record at ${i}: ${formatRecord(b)}`,
        });
        break;
      }
      if (a && !b) {
        mismatches.push({
          frame: f,
          kind: 'record',
          detail: `missing record at ${i}: expected ${formatRecord(a)}`,
        });
        break;
      }
      if (!a || !b) break;
      if (recordKey(a) !== recordKey(b)) {
        mismatches.push({
          frame: f,
          kind: 'record',
          detail:
            `at ${i}: expected ${formatRecord(a)}, got ${formatRecord(b)}\n` +
            `${context(want.records, got.records, i)}`,
        });
        break; // one divergence per frame; everything after it is downstream noise
      }

      // AFTER equality, never before. positionMismatch only knows about pixels,
      // so a record pair that has drifted to a different LINE would be reported
      // as "strobed at pixel 46, expected 76" -- a position message for what is
      // really a structural divergence, and the line shift would never be named.
      const positional = positionMismatch(a, b);
      if (positional) {
        mismatches.push({ frame: f, ...positional });
        break;
      }
    }

    for (const record of got.records) {
      if (record.pixel < 0) continue;
      const deadline = readDeadline(record);
      if (deadline === undefined) continue;
      if (record.pixel >= deadline) {
        mismatches.push({
          frame: f,
          kind: 'deadline',
          detail: `${formatRecord(record)} missed its deadline (read at pixel ${deadline})`,
        });
      }
    }
  }
  return mismatches;
}
