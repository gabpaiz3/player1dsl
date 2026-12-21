/**
 * TIA write tracing.
 *
 * This is the instrument spec review 1.1 argues for. A diagnostic claiming
 * "51 cycles available, 66 required" is only trustworthy if something measures
 * the real line; a trace of every TIA write, with the scanline and pixel it
 * landed on, is what turns that claim into an assertion.
 *
 * It is also SPEC.md 8's evidence stage: per-write records with frame
 * boundaries are exactly what the ROM-recovery workflow needs and what no
 * external emulator hands over on demand.
 */

import type { Objects } from './objects.ts';

export interface TiaWrite {
  /** Scanline within the frame, 0-based from the first line after VSYNC rises. */
  readonly line: number;
  /** Colour clock within the scanline, 0..227. */
  readonly clock: number;
  /**
   * Visible pixel the beam was on, or -1 during horizontal blank.
   *
   * This is the field that catches band-transition bugs: a playfield write
   * with pixel >= 0 landed in the visible region, which is how the reference
   * kernel's white sliver, missing score row and left-edge notch all happened.
   */
  readonly pixel: number;
  /** TIA write register address, 0x00..0x3f. */
  readonly register: number;
  readonly value: number;
  /**
   * For a write to GRP0, GRP1 or ENABL in the visible region: the first pixel
   * at which the beam reads that register on a line, from where the TIA's
   * object sits at the moment of the write. `Machine` fills it in. Absent on
   * every other write, whose deadline is fixed or does not exist.
   */
  readonly readPixel?: number;
}

/** Names for TIA write registers, for readable trace output. */
export const TIA_WRITE_NAMES: Readonly<Record<number, string>> = {
  0x00: 'VSYNC',
  0x01: 'VBLANK',
  0x02: 'WSYNC',
  0x03: 'RSYNC',
  0x04: 'NUSIZ0',
  0x05: 'NUSIZ1',
  0x06: 'COLUP0',
  0x07: 'COLUP1',
  0x08: 'COLUPF',
  0x09: 'COLUBK',
  0x0a: 'CTRLPF',
  0x0b: 'REFP0',
  0x0c: 'REFP1',
  0x0d: 'PF0',
  0x0e: 'PF1',
  0x0f: 'PF2',
  0x10: 'RESP0',
  0x11: 'RESP1',
  0x12: 'RESM0',
  0x13: 'RESM1',
  0x14: 'RESBL',
  0x15: 'AUDC0',
  0x16: 'AUDC1',
  0x17: 'AUDF0',
  0x18: 'AUDF1',
  0x19: 'AUDV0',
  0x1a: 'AUDV1',
  0x1b: 'GRP0',
  0x1c: 'GRP1',
  0x1d: 'ENAM0',
  0x1e: 'ENAM1',
  0x1f: 'ENABL',
  0x20: 'HMP0',
  0x21: 'HMP1',
  0x22: 'HMM0',
  0x23: 'HMM1',
  0x24: 'HMBL',
  0x25: 'VDELP0',
  0x26: 'VDELP1',
  0x27: 'VDELBL',
  0x28: 'RESMP0',
  0x29: 'RESMP1',
  0x2a: 'HMOVE',
  0x2b: 'HMCLR',
  0x2c: 'CXCLR',
};

export function registerName(register: number): string {
  return TIA_WRITE_NAMES[register & 0x3f] ?? `$${(register & 0x3f).toString(16).padStart(2, '0')}`;
}

/** Registers whose value the beam reads while drawing a visible line. */
const BEAM_READ_REGISTERS = new Set([
  0x0d,
  0x0e,
  0x0f, // PF0 PF1 PF2
  0x1b,
  0x1c, // GRP0 GRP1
  0x1d,
  0x1e,
  0x1f, // ENAM0 ENAM1 ENABL
  0x06,
  0x07,
  0x08,
  0x09, // COLUP0 COLUP1 COLUPF COLUBK
]);

/**
 * Visible pixel at which the beam first reads each PLAYFIELD register.
 *
 * These deadlines are EXACT: the playfield is drawn at fixed columns, so a
 * write at or after this pixel provably missed the line. Under CTRLPF REF the
 * mirrored right half runs PF2, PF1, then PF0, so PF0 is read again at 144 --
 * the earliest read is the one that matters.
 */
export const FIRST_READ_PIXEL: Readonly<Record<number, number>> = {
  0x0d: 0, // PF0 -- leftmost 4-pixel block
  0x0e: 16, // PF1
  0x0f: 48, // PF2
};

/**
 * When during a scanline a write must land for the picture to be right.
 *
 * Deliberately a second declaration of the same three names the runtime's
 * catalog uses. What must NOT be duplicated is the register-to-class TABLE
 * below -- that is the hardware fact, it lives here, and
 * `packages/runtime/test/timing-agreement.test.ts` holds every template's
 * declared class to it.
 */
export type TimingClass = 'exact' | 'blank' | 'deadline';

/**
 * Which registers' writes are sensitive to WHERE the beam is, not just when.
 *
 * `exact` is a deliberate OVER-constraint. A player's final position is the
 * pair (coarse clock, HMPx fine value), so a different pair can encode the same
 * x -- asserting the clock rejects those alternative encodings. No false
 * negatives, some false positives on legal-but-different positioning. The
 * emulator now tracks where each object sits, and `Machine` carries it on a
 * GRP0, GRP1 or ENABL write as `readPixel` (`Objects.firstReadPixel`), which
 * the golden comparator holds those writes' deadlines to. Comparing where a
 * strobe puts its object, rather than the pixel it was strobed at, would be the
 * principled fix here, and it is not made: a RESPx is still held to its pixel.
 *
 * `blank` registers are not compared by position at all, only for landing in
 * horizontal blank: HMOVE strobed in the visible region produces hardware
 * behaviour this emulator does not model, so a ROM doing it is outside what any
 * comparison here can honestly say anything about.
 */
export const WRITE_TIMING_CLASS: Readonly<Record<number, TimingClass>> = {
  0x10: 'exact', // RESP0
  0x11: 'exact', // RESP1
  0x12: 'exact', // RESM0
  0x13: 'exact', // RESM1
  0x14: 'exact', // RESBL
  0x2a: 'blank', // HMOVE -- must be strobed in horizontal blank
  0x03: 'blank', // RSYNC
};

/** Every register not named above is `deadline`, which is the safe default. */
export function timingClass(register: number): TimingClass {
  return WRITE_TIMING_CLASS[register & 0x3f] ?? 'deadline';
}

/**
 * Registers that do something when they are WRITTEN, whatever the value: the
 * hardware ignores the data, so a ROM writes whatever A, X or Y happened to hold.
 *
 * A whitelist, and only of registers whose value provably does nothing.
 * `golden-strobes.test.ts` writes every TIA register with different values and
 * holds this list to what `Tia` does with them. RESMP0 and RESMP1 sound like
 * strobes and are not (D1 locks the missile to its player); this emulator does
 * not model them, so the test names them rather than discovering them.
 */
const VALUE_IGNORED: ReadonlySet<number> = new Set([
  0x02, // WSYNC
  0x03, // RSYNC
  0x10, // RESP0
  0x11, // RESP1
  0x12, // RESM0
  0x13, // RESM1
  0x14, // RESBL
  0x2a, // HMOVE
  0x2b, // HMCLR
  0x2c, // CXCLR
]);

/** Does the hardware ignore what is written here, and act on the write alone? */
export function ignoresValue(register: number): boolean {
  return VALUE_IGNORED.has(register & 0x3f);
}

/**
 * The registers read where an OBJECT sits, and which object.
 *
 * Their deadline moves with the object, so it is not a table of pixels: it is
 * `Objects.firstReadPixel`, taken from the tracked position at the write and
 * carried on it as `readPixel`.
 */
const OBJECT_READ_REGISTERS: Readonly<Record<number, 'p0' | 'p1' | 'bl'>> = {
  0x1b: 'p0', // GRP0
  0x1c: 'p1', // GRP1
  0x1f: 'bl', // ENABL
};

/** The `readPixel` a write carries: the object's, for a visible object write. */
export function objectReadPixel(
  register: number,
  pixel: number,
  objects: Objects,
): { readonly readPixel: number } | undefined {
  const object = OBJECT_READ_REGISTERS[register];
  if (object === undefined || pixel < 0) return undefined;
  return { readPixel: objects.firstReadPixel(object) };
}

/**
 * The pixel a visible write had to beat, or undefined for a register nothing
 * here has a deadline for (the colours, the missiles, every strobe).
 *
 * A write AT that pixel is late. For the playfield that has always been the
 * rule, and the objects follow it. It is a convention, not a measurement: our
 * own model draws the new value from the write's pixel on, so it would show a
 * write landing exactly on the object's first pixel whole.
 *
 * What an object deadline does and does not say:
 *   - It judges the beam, not the picture. A late write of the value the
 *     register already holds changes nothing on screen and is still late, as it
 *     is for PF0, and so is one made while VBLANK blanks the line.
 *   - The position is the one at the WRITE. An object strobed or moved later on
 *     the same line is judged where it was, not where it went.
 *
 * Throws when an object write carries no position. Skipping it would make the
 * check silently pass whatever it was handed, which is how a detector that
 * never fires looks from outside.
 */
export function readDeadline(
  write: Pick<TiaWrite, 'line' | 'register' | 'readPixel'>,
): number | undefined {
  const fixed = FIRST_READ_PIXEL[write.register];
  if (fixed !== undefined) return fixed;
  if (OBJECT_READ_REGISTERS[write.register] === undefined) return undefined;
  if (write.readPixel === undefined) {
    throw new Error(
      `line ${write.line}: a visible ${registerName(write.register)} write carries no object ` +
        'position, so its deadline cannot be judged. Positions come from a live trace; a ' +
        'golden read back from its file has none.',
    );
  }
  return write.readPixel;
}

/** A write that missed its deadline: it landed at or after the read pixel. */
export interface LateWrite extends TiaWrite {
  readonly deadlinePixel: number;
}

/**
 * Find writes that provably missed their deadline.
 *
 * Every band-transition defect in the reference kernel -- the bottom-right
 * sliver, the missing score row, the left-edge notch -- was exactly this, and
 * each took a round of screenshots and human inspection to find.
 */
export function findLateWrites(writes: readonly TiaWrite[]): LateWrite[] {
  const late: LateWrite[] = [];
  for (const write of writes) {
    if (write.pixel < 0) continue; // horizontal blank: always in time
    const deadline = readDeadline(write);
    if (deadline === undefined) continue;
    if (write.pixel >= deadline) late.push({ ...write, deadlinePixel: deadline });
  }
  return late;
}

export function isBeamReadRegister(register: number): boolean {
  return BEAM_READ_REGISTERS.has(register & 0x3f);
}

export function formatWrite(write: TiaWrite): string {
  const where = write.pixel < 0 ? 'blank' : `pixel ${write.pixel}`;
  return `line ${write.line} clk ${write.clock} (${where}): ${registerName(write.register)} = $${write.value.toString(16).padStart(2, '0')}`;
}
