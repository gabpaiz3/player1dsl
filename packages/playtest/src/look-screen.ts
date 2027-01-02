/**
 * The picture of a frame: which colour each pixel has.
 *
 * WHERE things are is the emulator's answer and only the emulator's: this wraps
 * `objects.presenceAt`, as `Recorder` in `observe.ts` does, and is asked once for every pixel
 * the beam crosses, with the registers as they stand for that pixel. What is added here is
 * which of the things on a pixel is in front, which the emulator does not say.
 *
 * NOT EVIDENCE THAT A GAME IS RIGHT. It has the emulator's blind spots, and looks better than it
 * knows. What the emulator is known to get wrong, or was never measured on, is refused with an
 * error, in every frame: a wrong collision in a frame nobody looks at is carried into one that
 * somebody does. The refusals are kept simple and stop more than they must. They are the second
 * guard, and not a full list of what a hand-written ROM can do. The first is that
 * `npm run look` takes only a game the compiler built.
 */

import { Machine, Present, registerName } from '@player1dsl/emulator';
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
const REFP0 = 0x0b;
const REFP1 = 0x0c;
const RESMP0 = 0x28;
const RESMP1 = 0x29;
const HMOVE = 0x2a;
const CXCLR = 0x2c;
/** HMP0, HMP1, HMM0, HMM1, HMBL and HMCLR. */
const MOTION: readonly number[] = [0x20, 0x21, 0x22, 0x23, 0x24, 0x2b];
/** What the sizes, the copies and the directions of things are read from. */
const SHAPES: readonly number[] = [NUSIZ0, NUSIZ1, CTRLPF, REFP0, REFP1];
/** The strobes RESP0, RESP1, RESM0, RESM1 and RESBL, and what each one places. */
const PLACES: Readonly<Record<number, number>> = {
  0x10: Present.P0,
  0x11: Present.P1,
  0x12: Present.M0,
  0x13: Present.M1,
  0x14: Present.BL,
};
const PLACED = Object.values(PLACES).reduce((all, object) => all | object);
/** What each object's width and copies are read from. */
const SIZES = [
  { object: Present.P0, register: NUSIZ0, field: 'nusiz0' },
  { object: Present.M0, register: NUSIZ0, field: 'nusiz0' },
  { object: Present.P1, register: NUSIZ1, field: 'nusiz1' },
  { object: Present.M1, register: NUSIZ1, field: 'nusiz1' },
  { object: Present.BL, register: CTRLPF, field: 'ctrlpf' },
] as const;
const PLAYERS = [
  { player: Present.P0, register: NUSIZ0 },
  { player: Present.P1, register: NUSIZ1 },
] as const;

/** Read addresses: the eight collision latches are below the four paddles. */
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
 * A copy that starts on one of this many pixels at the left began on the line before. MEASURED
 * against Stella 7.0c, for both players and not for the missiles or the ball: one that starts on
 * pixel 4 had begun, and one on 5 had not. That is ONLY for a line with no HMOVE. An HMOVE moves
 * the copies on in horizontal blank, so that ones further along have begun too, and how far along
 * depends on the motion and on when the size is stored. So no number is used there, and every
 * change is refused: `judgeSizes`. docs/kernel-measurements.md, "A size changed as a copy begins".
 */
const BEGUN_BEFORE = 5;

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

export interface ScreenOptions {
  /**
   * Draw players two and four times as wide, and do not refuse them. ONLY for the tests and for
   * `tools/look-stella.ts`, which hold cards that have them to Stella. `npm run look` never sets it.
   */
  readonly allowWide?: boolean;
}

/** A ROM, played from power-on a frame at a time. */
export class Screen {
  private readonly machine: Machine;
  /** What covers a pixel, asked of the emulator. */
  private readonly ask: (pixel: number) => number;
  /** The frame being run. Frame 0 is power-on, which ends at the first VSYNC. */
  private frameNumber = -1;
  private firstLine = 0;
  private pixels = new Uint8Array(0);
  private first = -1;
  private last = -1;

  /** The objects placed since frame 0, whose start-up clear strobes them all anywhere. */
  private placed = 0;
  /*
   * Lines here are counted from power-on, as the emulator counts them: the last one with a
   * pixel that is not blanked, the last with an object on it, blanked or not, and the last
   * that began with an HMOVE.
   */
  private seenLine = -1;
  private drawnLine = -1;
  private combLine = -1;
  /** When the last HMOVE was, in colour clocks. */
  private moved = Number.NEGATIVE_INFINITY;
  /** The line of the last strobes that placed an object, and the objects they placed. */
  private strobed = { line: -1, objects: 0 };
  /** Every value a size register held before it was changed, until the next line is drawn. */
  private readonly resized = new Map<number, readonly number[]>();
  /** The size registers changed for the line being drawn: in its blank, on it, or late on the last. */
  private changed = new Set<number>();
  /** The objects that `judgeWraps` would have refused at the line's first pixel, had they been on. */
  private unlessOff = 0;

  private readonly allowWide: boolean;

  constructor(rom: Uint8Array, { allowWide = false }: ScreenOptions = {}) {
    this.allowWide = allowWide;
    this.machine = new Machine(rom);
    const { tia } = this.machine;
    const { objects } = tia;
    this.ask = objects.presenceAt.bind(objects);
    objects.presenceAt = (pixel) => {
      const mask = this.ask(pixel);
      this.put(pixel, mask);
      return mask;
    };
    const write = tia.write.bind(tia);
    tia.write = (address, value) => {
      const register = address & 0x3f;
      const before = this.near();
      this.judgeWrite(register, value & 0xff);
      write(address, value);
      const after = this.near();
      if (this.frameNumber > 0 && before.some((was, i) => was !== after[i])) {
        throw this.not(`changes ${registerName(register)} where the beam is drawing it`);
      }
    };
    const read = tia.read.bind(tia);
    tia.read = (address) => {
      this.judgeRead(address & 0x0f);
      return read(address);
    };
  }

  /** The line being drawn, from the frame's first. */
  private get line(): number {
    return this.machine.tia.scanline - this.firstLine;
  }

  private not(what: string): Error {
    return new Error(`line ${this.line} ${what}, which the emulator does not model`);
  }

  /** What covers the next few pixels, and their colours. */
  private near(): number[] {
    const at = this.machine.tia.colorClock - HBLANK;
    return Array.from({ length: UNDER_THE_BEAM }, (_, i) => at + i)
      .filter((pixel) => pixel >= 0 && pixel < SCREEN_WIDTH)
      .map((pixel) => {
        const mask = this.ask(pixel);
        return mask * 256 + this.colour(pixel, mask);
      });
  }

  /** Would this object be drawn anywhere, if the beam got there now? */
  private isOn(object: number): boolean {
    const { objects } = this.machine.tia;
    if (object === Present.P0) return objects.grp0 !== 0;
    if (object === Present.P1) return objects.grp1 !== 0;
    const enabled =
      object === Present.M0 ? objects.enam0 : object === Present.M1 ? objects.enam1 : objects.enabl;
    return (enabled & 0x02) !== 0;
  }

  /** Throws for a store after which the emulator is not the hardware. */
  private judgeWrite(register: number, value: number): void {
    const { tia } = this.machine;
    const name = registerName(register);
    if ((register === RESMP0 || register === RESMP1) && (value & 0x02) !== 0) {
      throw this.not(`locks a missile to its player with ${name}`);
    }
    // A ROM starts by storing 0 in every register there is, and so strobes them all.
    if (this.frameNumber === 0) return;

    if (register === RSYNC) throw this.not('resets the beam with RSYNC');
    if (register === CXCLR) this.judgeLatches('clears the collision latches');

    const inBlank = tia.colorClock < HBLANK;
    const was = tia.registers[register] ?? 0;
    if (SHAPES.includes(register) && value !== was) {
      if (!inBlank && !tia.vblank) throw this.not(`changes ${name} outside horizontal blank`);
      this.resized.set(register, [...(this.resized.get(register) ?? []), was]);
      this.changed.add(register);
    }

    const now = tia.scanline * CLOCKS_A_LINE + tia.colorClock;
    if (MOTION.includes(register) && now - this.moved < SETTLES) {
      throw this.not(`changes ${name} within 24 cycles of an HMOVE`);
    }
    if (register === HMOVE) {
      if (tia.colorClock !== LINE_START) {
        throw this.not('strobes HMOVE, and not straight after a WSYNC');
      }
      this.moved = now;
      this.combLine = tia.scanline;
    }

    const object = PLACES[register];
    if (object === undefined) return;
    if (inBlank) throw this.not(`strobes ${name} in horizontal blank`);
    if (tia.pixel < COMB && this.combLine === tia.scanline) {
      throw this.not(`strobes ${name} where an HMOVE has blanked the line`);
    }
    if (this.isOn(object)) throw this.not(`strobes ${name} while what it places is on`);
    if (this.strobed.line !== tia.scanline) this.strobed = { line: tia.scanline, objects: 0 };
    this.strobed.objects |= object;
    this.placed |= object;
  }

  private judgeRead(register: number): void {
    if (register >= INPT0 && register <= INPT3) throw this.not('reads a paddle');
    if (register < INPT0) this.judgeLatches('reads a collision latch');
  }

  /** The emulator sets the latches when a line ends, and the hardware as the beam goes. */
  private judgeLatches(what: string): void {
    const { vblank, scanline } = this.machine.tia;
    if (!vblank || this.seenLine === scanline || this.drawnLine === scanline) {
      throw this.not(`${what} on a line that is being drawn`);
    }
  }

  /** One pixel, as the beam crosses it: what is wrong with it, and then its colour. */
  private put(pixel: number, mask: number): void {
    const { tia } = this.machine;
    const { scanline } = tia;
    if ((mask & PLACED & ~this.placed) !== 0) {
      throw this.not('draws an object that was not placed since the ROM started');
    }
    if ((mask & PLACED) !== 0) this.drawnLine = scanline;
    for (const { player, register } of this.allowWide ? [] : PLAYERS) {
      if ((mask & player) !== 0 && [5, 7].includes((tia.registers[register] ?? 0) & 0x07)) {
        throw new Error(
          `line ${this.line} draws a player two or four times as wide, and not everything that ` +
            'a change of size does near one is modelled',
        );
      }
    }
    if (this.strobed.line === scanline && (mask & this.strobed.objects) !== 0) {
      throw this.not('places an object and draws it further along');
    }
    if (pixel === 0) this.judgeWraps();
    this.judgeSizes();

    const { line } = this;
    const at = line * SCREEN_WIDTH + pixel;
    if (at >= this.pixels.length) {
      const larger = new Uint8Array(Math.max(this.pixels.length * 2, at + 1, 262 * SCREEN_WIDTH));
      larger.set(this.pixels);
      this.pixels = larger;
    }
    if (tia.vblank || tia.vsync) return;
    if (this.first < 0) this.first = line;
    this.last = line;
    this.seenLine = scanline;
    const colour = this.colour(pixel, mask);
    if (this.frameNumber > 0 && this.combLine === scanline && pixel < COMB && colour !== 0) {
      throw this.not('strobes HMOVE and is not black at its left, so a comb shows');
    }
    this.pixels[at] = colour;
  }

  /**
   * A copy that goes round the right edge began on the line before, with a size there was
   * then: any that was held since that line was judged, for however short a time. The emulator
   * draws the rest of it with the size there is now. So did one that starts on the first few
   * pixels, because a copy begins a few pixels ahead of its first.
   */
  private judgeWraps(): void {
    const { objects, registers } = this.machine.tia;
    this.unlessOff = 0;
    for (const { object, register, field } of SIZES) {
      const held = this.resized.get(register);
      if (held === undefined) continue;
      // Asked of the emulator, with everything on and every bit of a player lit: is a copy on
      // those pixels? One that goes round the edge is, and so is one that only began further
      // right: too many.
      const now = registers[register] ?? 0;
      const { grp0, grp1, enam0, enam1, enabl } = objects;
      Object.assign(objects, { grp0: 0xff, grp1: 0xff, enam0: 2, enam1: 2, enabl: 2 });
      const begun = [...held, now].some((size) => {
        objects[field] = size;
        for (let pixel = 0; pixel < BEGUN_BEFORE; pixel += 1) {
          if ((this.ask(pixel) & object) !== 0) return true;
        }
        return false;
      });
      Object.assign(objects, { grp0, grp1, enam0, enam1, enabl, [field]: now });
      if (begun && !this.isOn(object)) this.unlessOff |= object;
      else if (begun) {
        const name = registerName(register);
        throw this.not(
          `changes ${name} while a copy goes round the right edge or starts just past it`,
        );
      }
    }
    this.changed = new Set(this.resized.keys());
    this.resized.clear();
  }

  /**
   * A size changed on a line that an HMOVE is on too, or for an object that `judgeWraps` passed
   * only because it was off at the line's first pixel. Asked on every pixel, because the change,
   * or what turns the object on, can come after the first.
   */
  private judgeSizes(): void {
    if (this.changed.size === 0) return;
    const comb = this.combLine === this.machine.tia.scanline;
    for (const { object, register } of SIZES) {
      if (!this.changed.has(register) || !this.isOn(object)) continue;
      const name = registerName(register);
      if (comb) throw this.not(`changes ${name} on a line with an HMOVE`);
      if ((this.unlessOff & object) !== 0) {
        throw this.not(
          `changes ${name} beside a copy at the left edge, and turns it on further along`,
        );
      }
    }
  }

  /** The colour register's value for a pixel now, from what covers it. 0 where blanked. */
  private colour(pixel: number, mask: number): number {
    const { registers, vblank, vsync } = this.machine.tia;
    if (vblank || vsync) return 0;
    return (registers[inFront(mask, registers[CTRLPF] ?? 0, pixel)] ?? 0) & 0xfe;
  }

  /**
   * Run the next frame, with everything held for all of it, and return its picture. Throws,
   * naming the frame, when the ROM does something the emulator does not model. Nothing after
   * that means anything.
   */
  frame(held: Held): Drawn {
    this.frameNumber += 1;
    this.pixels = new Uint8Array(0);
    this.first = -1;
    this.last = -1;
    this.firstLine = this.machine.tia.scanline;
    const { swcha, fire0, fire1 } = controls(held.sticks);
    const swchb = SWITCHES & ~((held.reset ? RESET : 0) | (held.select ? SELECT : 0));
    try {
      const { scanlines } = this.machine.runFrame({ swcha, swchb, fire0, fire1 });
      const pixels = this.pixels.slice(0, scanlines * SCREEN_WIDTH);
      return { lines: scanlines, pixels, first: this.first, last: this.last };
    } catch (error) {
      const why = error instanceof Error ? error.message : String(error);
      throw new Error(`frame ${this.frameNumber}: ${why}`);
    }
  }
}
