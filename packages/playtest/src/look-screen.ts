/**
 * The picture of a frame: which colour each pixel has.
 *
 * WHERE things are is the emulator's answer and only the emulator's: this wraps
 * `objects.presenceAt`, as `Recorder` in `observe.ts` does, and is asked once for every pixel
 * the beam crosses, with the registers as they stand for that pixel. What is added here is
 * which of the things on a pixel is in front, which the emulator does not say.
 *
 * NOT EVIDENCE THAT A GAME IS RIGHT. It has the emulator's blind spots, and looks better than it
 * knows. What is known to be drawn wrongly is refused with an error, never guessed.
 */

import { Machine, Present, registerName, type TiaWrite } from '@player1dsl/emulator';
import { SCREEN_WIDTH } from './geometry.ts';
import { controls } from './input.ts';
import type { Held } from './look-moves.ts';

export interface Drawn {
  readonly lines: number;
  /** A colour register's value for each pixel, line by line. 0, black, where blanked. */
  readonly pixels: Uint8Array;
  /** The first and the last line with a pixel that is not blanked. -1 if there is none. */
  readonly first: number;
  readonly last: number;
}

/** Write addresses. */
const RSYNC = 0x03;
const NUSIZ0 = 0x04;
const NUSIZ1 = 0x05;
const COLUP0 = 0x06;
const COLUP1 = 0x07;
const COLUPF = 0x08;
const COLUBK = 0x09;
const CTRLPF = 0x0a;
const HMOVE = 0x2a;
const HMCLR = 0x2b;
/** The strobes that place an object, and what each one places. */
const PLACES: Readonly<Record<number, readonly [string, number]>> = {
  0x10: ['RESP0', Present.P0],
  0x11: ['RESP1', Present.P1],
  0x12: ['RESM0', Present.M0],
  0x13: ['RESM1', Present.M1],
  0x14: ['RESBL', Present.BL],
};
const LOCKS: Readonly<Record<number, string>> = { 0x28: 'RESMP0', 0x29: 'RESMP1' };
const MOTION: Readonly<Record<number, string>> = {
  0x20: 'HMP0',
  0x21: 'HMP1',
  0x22: 'HMM0',
  0x23: 'HMM1',
  0x24: 'HMBL',
  [HMCLR]: 'HMCLR',
};

/** Read addresses of the four paddles. */
const INPT0 = 0x08;
const INPT3 = 0x0b;

const SWITCHES = 0x3f;
const RESET = 0x01;
const SELECT = 0x02;

const CLOCKS_A_LINE = 228;
const HBLANK = 68;
/** Where a store straight after a WSYNC lands, and the only place an HMOVE was ever measured. */
const LINE_START = 6;
/** The CPU cycles after an HMOVE in which motion may not be changed, in colour clocks. */
const SETTLES = 24 * 3;
/**
 * How near to the beam a change may not show. The emulator makes a store count from the pixel it
 * lands on, and the hardware is a few colour clocks late, which was never measured here.
 */
const UNDER_THE_BEAM = 4;
/** The pixels an HMOVE blanks at the left of its line. */
const COMB = 8;

/**
 * The register that colours a pixel, from what covers it. In front first:
 *
 *   normal                 P0 M0, then P1 M1, then the ball and the playfield
 *   CTRLPF D2, in front    the ball and the playfield, then P0 M0, then P1 M1
 *   CTRLPF D1, score       as normal, but the left half of the playfield is P0's, in its colour
 *                          and its place, and the right half P1's. The ball is neither
 *   both                   as D2 alone
 *
 * MEASURED, and not recalled: this is how Stella 7.0c draws `tests/fixtures/tia/test-card.asm`.
 */
function inFront(mask: number, control: number, pixel: number): number {
  const field = (mask & (Present.PF | Present.BL)) !== 0;
  if ((control & 0x04) !== 0 && field) return COLUPF;
  const score = (control & 0x06) === 0x02 && (mask & Present.PF) !== 0;
  const left = pixel < SCREEN_WIDTH / 2;
  if ((mask & (Present.P0 | Present.M0)) !== 0 || (score && left)) return COLUP0;
  if ((mask & (Present.P1 | Present.M1)) !== 0 || score) return COLUP1;
  return field ? COLUPF : COLUBK;
}

/** A ROM, played from power-on a frame at a time. */
export class Screen {
  private readonly machine: Machine;
  /** The frame being run. Frame 0 is power-on, which ends at the first VSYNC. */
  private frameNumber = -1;
  private drawing = false;
  private firstLine = 0;
  private asked = 0;
  private pixels = new Uint8Array(0);
  private presence = new Uint8Array(0);
  private first = -1;
  private last = -1;

  constructor(rom: Uint8Array) {
    this.machine = new Machine(rom);
    const { tia } = this.machine;
    const { objects } = tia;
    const ask = objects.presenceAt.bind(objects);
    objects.presenceAt = (pixel) => {
      const mask = ask(pixel);
      if (this.drawing) this.put(pixel, mask);
      return mask;
    };
    const colourAt = (pixel: number): number => this.colour(pixel, ask(pixel));
    const write = tia.write.bind(tia);
    tia.write = (address, value) => {
      const register = address & 0x3f;
      // A strobe that places an object is judged on the whole of its line, in `refuse`.
      if (!this.drawing || PLACES[register]) return write(address, value);
      const near = Array.from({ length: UNDER_THE_BEAM }, (_, i) => tia.colorClock - HBLANK + i);
      const pixels = near.filter((pixel) => pixel >= 0 && pixel < SCREEN_WIDTH);
      const before = pixels.map(colourAt);
      write(address, value);
      if (pixels.some((pixel, i) => colourAt(pixel) !== before[i])) {
        throw new Error(
          `line ${tia.scanline - this.firstLine} changes ${registerName(register)} where the beam ` +
            'is drawing it, and how soon that shows is not modelled',
        );
      }
    };
    const read = tia.read.bind(tia);
    tia.read = (address) => {
      const register = address & 0x0f;
      if (register >= INPT0 && register <= INPT3 && this.frameNumber > 0) {
        throw new Error('this ROM reads a paddle, which the emulator does not model');
      }
      return read(address);
    };
  }

  /** One pixel, as the beam crosses it. */
  private put(pixel: number, mask: number): void {
    const { tia } = this.machine;
    this.asked += 1;
    const line = tia.scanline - this.firstLine;
    const at = line * SCREEN_WIDTH + pixel;
    if (at >= this.pixels.length) this.grow(at);
    if (tia.vblank || tia.vsync) return;
    if (this.first < 0) this.first = line;
    this.last = line;
    const wide = (object: number, size: number) =>
      (mask & object) !== 0 && [5, 7].includes((tia.registers[size] ?? 0) & 0x07);
    if (wide(Present.P0, NUSIZ0) || wide(Present.P1, NUSIZ1)) {
      throw new Error(
        `line ${line} draws a player two or four times as wide, which the emulator puts one ` +
          'pixel further left than Stella does',
      );
    }
    this.presence[at] = mask;
    this.pixels[at] = this.colour(pixel, mask);
  }

  /** The colour register's value for a pixel now, from what covers it. 0 where blanked. */
  private colour(pixel: number, mask: number): number {
    const { registers, vblank, vsync } = this.machine.tia;
    if (vblank || vsync) return 0;
    return (registers[inFront(mask, registers[CTRLPF] ?? 0, pixel)] ?? 0) & 0xfe;
  }

  private grow(at: number): void {
    const size = Math.max(this.pixels.length * 2, at + 1, 262 * SCREEN_WIDTH);
    const larger = (from: Uint8Array) => {
      const to = new Uint8Array(size);
      to.set(from);
      return to;
    };
    this.pixels = larger(this.pixels);
    this.presence = larger(this.presence);
  }

  /**
   * Run the next frame, with everything held for all of it, and return its picture if `draw`.
   * Throws, naming the frame, when the ROM does something the emulator does not model: in a
   * frame that is not drawn too, because what is wrong there carries on into the next.
   */
  frame(held: Held, draw: boolean): Drawn | null {
    this.frameNumber += 1;
    this.pixels = new Uint8Array(0);
    this.presence = new Uint8Array(0);
    this.first = -1;
    this.last = -1;
    this.asked = 0;
    this.drawing = draw;
    this.firstLine = this.machine.tia.scanline;
    const { swcha, fire0, fire1 } = controls(held.sticks);
    const swchb = SWITCHES & ~((held.reset ? RESET : 0) | (held.select ? SELECT : 0));
    try {
      const { scanlines, writes } = this.machine.runFrame({
        swcha,
        swchb,
        fire0,
        fire1,
        trace: true,
      });
      if (!writes) throw new Error('the emulator kept no trace');
      this.refuse(writes, draw);
      if (!draw) return null;
      if (this.asked === 0) throw new Error('the emulator drew no pixel');
      const pixels = this.pixels.slice(0, scanlines * SCREEN_WIDTH);
      return { lines: scanlines, pixels, first: this.first, last: this.last };
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      throw new Error(`frame ${this.frameNumber}: ${why}`);
    }
  }

  /** Throws for a write after which the emulator's positions are not the hardware's. */
  private refuse(writes: readonly TiaWrite[], drawn: boolean): void {
    let moved = Number.NEGATIVE_INFINITY;
    for (const { register, value, line, clock, pixel } of writes) {
      const not = (what: string) =>
        new Error(`line ${line} ${what}, which the emulator does not model`);
      const lock = LOCKS[register];
      if (lock && (value & 0x02) !== 0) throw not(`locks a missile to its player with ${lock}`);
      // A ROM starts by storing 0 in every register there is, and so strobes them all.
      if (this.frameNumber === 0) continue;
      if (register === RSYNC) throw not('resets the beam with RSYNC');

      const now = line * CLOCKS_A_LINE + clock;
      const motion = MOTION[register];
      if (motion && now - moved < SETTLES) {
        throw not(`changes ${motion} within 24 cycles of an HMOVE`);
      }
      if (register === HMOVE) {
        moved = now;
        if (clock !== LINE_START) throw not('strobes HMOVE, and not straight after a WSYNC');
        const comb = this.pixels.subarray(line * SCREEN_WIDTH, line * SCREEN_WIDTH + COMB);
        if (drawn && comb.some((colour) => colour !== 0)) {
          throw not('strobes HMOVE and is not black at its left, so a comb shows');
        }
      }
      const placed = PLACES[register];
      if (!placed) continue;
      const [strobe, object] = placed;
      if (pixel < 0) {
        throw new Error(
          `line ${line} strobes ${strobe} in horizontal blank, and where the emulator puts an ` +
            'object then was never measured',
        );
      }
      if (drawn) {
        const from = line * SCREEN_WIDTH;
        const rest = this.presence.subarray(from + pixel, from + SCREEN_WIDTH);
        if (rest.some((mask) => (mask & object) !== 0)) {
          throw not(`places an object with ${strobe} and draws it further along`);
        }
      }
    }
  }
}
