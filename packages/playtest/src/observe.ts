/**
 * What the ROM did in one frame, read out of the emulator.
 *
 * No emulator change was needed. `Tia` asks `objects.presenceAt(pixel)` once for
 * every pixel the beam crosses, with the line, the blanking and the colour
 * registers as they stand for that pixel, so this wraps that public method and
 * writes down the answers. If the emulator ever stops asking it, nothing is
 * recorded and `frame` throws, rather than comparing an empty picture.
 *
 * NOT a colour framebuffer. It records which objects cover a pixel and what
 * their colour registers hold, never which one wins: a rendered image would
 * share this emulator's blind spots while looking like evidence. `look-screen.ts`
 * renders one, for an agent to look at, and the playtester compares nothing with it.
 */

import { type FrameResult, type Machine, Present } from '@player1dsl/emulator';
import { SCREEN_WIDTH } from './geometry.ts';

export const FRAME_LINES = 262;
/** After 3 lines of VSYNC and 37 of vertical blank, the 192 a game may draw on. */
export const FIRST_VISIBLE_LINE = 40;
export const LAST_VISIBLE_LINE = 231;

/**
 * The colour registers, by the objects they colour. Write addresses $06-$08.
 * The ball and the playfield share COLUPF.
 */
export const COLOURS = [
  { register: 0x06, name: 'COLUP0', objects: Present.P0 | Present.M0 },
  { register: 0x07, name: 'COLUP1', objects: Present.P1 | Present.M1 },
  { register: 0x08, name: 'COLUPF', objects: Present.BL | Present.PF },
] as const;

/** No pixel of these objects on this line, so nothing read the register. */
export const NOT_DRAWN = -1;
/** The register changed while the objects were being drawn. */
export const MIXED = -2;

const COLUBK = 0x09;
const CTRLPF = 0x0a;
/** D0 reflect, D1 score mode, D2 priority. D4-D5, the ball's width, is in the picture. */
const PLAYFIELD_MODE_BITS = 0x07;
/** D0 of a colour register is not connected. */
export const COLOUR_BITS = 0xfe;

/**
 * The sound registers, channel 0's and then channel 1's. Write addresses $15-$1A, as
 * `registerName` in the emulator has them.
 */
const SOUND_REGISTERS = [
  { control: 0x15, frequency: 0x17, volume: 0x19 },
  { control: 0x16, frequency: 0x18, volume: 0x1a },
] as const;

/**
 * The bits of each that the chip reads (sound design, "How it is checked"). It has no wires to
 * the others, so a ROM may leave anything there.
 */
const CONTROL_BITS = 0x0f;
const FREQUENCY_BITS = 0x1f;
const VOLUME_BITS = 0x0f;

/** What a channel's three registers hold, by the bits the chip reads. */
export interface HeldSound {
  /** `AUDC`: which kind of sound. */
  readonly control: number;
  /** `AUDF`: higher is lower. */
  readonly frequency: number;
  /** `AUDV`: 0 is silence. */
  readonly volume: number;
}

/** The two fire buttons, as the emulator's `runFrame` names them: left, then right. */
export interface Buttons {
  readonly fire0: boolean;
  readonly fire1: boolean;
}

const RELEASED: Buttons = { fire0: false, fire1: false };

export interface Observed {
  /** The frame's line counts, or why the emulator could not finish it. */
  readonly result: FrameResult | string;
  /** `Present` mask per pixel, line by line; 0 where the beam was blanked. */
  readonly presence: Uint8Array;
  /** Per line, per entry of `COLOURS`: the register held on those objects' pixels. */
  readonly colours: Int16Array;
  /** Per line: COLUBK across the visible pixels. */
  readonly background: Int16Array;
  /** Per line: CTRLPF's mode bits across the playfield's pixels. */
  readonly playfieldModes: Int16Array;
  /** Per line: how many of its pixels were not blanked. */
  readonly unblanked: Uint8Array;
}

function hold(into: Int16Array, at: number, value: number): void {
  const held = into[at];
  if (held === NOT_DRAWN) into[at] = value;
  else if (held !== value) into[at] = MIXED;
}

export class Recorder {
  private readonly presence = new Uint8Array(FRAME_LINES * SCREEN_WIDTH);
  private readonly colours = new Int16Array(FRAME_LINES * COLOURS.length);
  private readonly background = new Int16Array(FRAME_LINES);
  private readonly playfieldModes = new Int16Array(FRAME_LINES);
  private readonly unblanked = new Uint8Array(FRAME_LINES);
  private firstLine = 0;
  private asked = 0;
  /** Why the ROM stopped producing frames. Nothing after that means anything. */
  private stopped: string | null = null;

  constructor(readonly machine: Machine) {
    const { tia } = machine;
    const { objects } = tia;
    const register = (address: number, bits: number) => (tia.registers[address] ?? 0) & bits;
    const ask = objects.presenceAt.bind(objects);
    objects.presenceAt = (pixel: number): number => {
      const mask = ask(pixel);
      const line = tia.scanline - this.firstLine;
      this.asked += 1;
      if (tia.vblank || line >= FRAME_LINES) return mask;
      // Counted, because a blanked pixel is otherwise the same as an empty one.
      this.unblanked[line] = (this.unblanked[line] ?? 0) + 1;
      this.presence[line * SCREEN_WIDTH + pixel] = mask;
      hold(this.background, line, register(COLUBK, COLOUR_BITS));
      if ((mask & Present.PF) !== 0) {
        hold(this.playfieldModes, line, register(CTRLPF, PLAYFIELD_MODE_BITS));
      }
      if (mask !== 0) {
        for (let i = 0; i < COLOURS.length; i += 1) {
          const colour = COLOURS[i];
          if (colour && (mask & colour.objects) !== 0) {
            hold(this.colours, line * COLOURS.length + i, register(colour.register, COLOUR_BITS));
          }
        }
      }
      return mask;
    };
  }

  /**
   * A ROM that hangs, or does what the emulator refuses to model, is a frame
   * that went wrong, not a crash of the playtester: the report has to carry the
   * seed and the input like any other.
   */
  private run(swcha: number, { fire0, fire1 }: Buttons): FrameResult | string {
    if (this.stopped !== null) return this.stopped;
    try {
      return this.machine.runFrame({ swcha, fire0, fire1 });
    } catch (error) {
      this.stopped = error instanceof Error ? error.message : String(error);
      return this.stopped;
    }
  }

  /**
   * Run one frame with both controllers held as given, for all of it. The arrays
   * returned are REUSED by the next call.
   *
   * THE OBSERVATION POINT. `runFrame` returns on the instruction that raises
   * VSYNC, so one call is: VSYNC, vertical blank (moves, then edge events), the
   * visible region, overscan (collision rules). RAM read after this returns is
   * therefore the state after EVERY rule of the frame, while the picture was
   * drawn from the state after the moves and edge events but BEFORE the
   * collision rules. Comparing either against the other's state is wrong only
   * on the frames where a collision rule fires, which makes it easy to miss.
   */
  frame(swcha: number, buttons: Buttons = RELEASED): Observed {
    this.presence.fill(0);
    this.colours.fill(NOT_DRAWN);
    this.background.fill(NOT_DRAWN);
    this.playfieldModes.fill(NOT_DRAWN);
    this.unblanked.fill(0);
    this.asked = 0;
    this.firstLine = this.machine.tia.scanline;
    const result = this.run(swcha, buttons);
    if (this.asked === 0 && typeof result !== 'string') {
      throw new Error('the emulator drew no pixel through objects.presenceAt');
    }
    return {
      result,
      presence: this.presence,
      colours: this.colours,
      background: this.background,
      playfieldModes: this.playfieldModes,
      unblanked: this.unblanked,
    };
  }

  /**
   * Both channels as they stand now, which after `frame` is the end of overscan: "Sounds are
   * played at the end of overscan, after every rule" (sound design). A write that is gone
   * again by then is not seen.
   */
  sounds(): readonly [HeldSound, HeldSound] {
    const { registers } = this.machine.tia;
    const [zero, one] = SOUND_REGISTERS.map(
      ({ control, frequency, volume }): HeldSound => ({
        control: (registers[control] ?? 0) & CONTROL_BITS,
        frequency: (registers[frequency] ?? 0) & FREQUENCY_BITS,
        volume: (registers[volume] ?? 0) & VOLUME_BITS,
      }),
    );
    if (!zero || !one) throw new Error('the TIA has two sound channels');
    return [zero, one];
  }
}

/** Do two objects share a visible pixel on lines `first` to `last`? */
export function overlaps(
  presence: Uint8Array,
  a: number,
  b: number,
  first: number,
  last: number,
): boolean {
  const both = a | b;
  const end = (last + 1) * SCREEN_WIDTH;
  for (let i = first * SCREEN_WIDTH; i < end; i += 1) {
    if (((presence[i] ?? 0) & both) === both) return true;
  }
  return false;
}
