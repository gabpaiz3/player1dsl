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
 * their colour registers hold, never which one wins: priority is not modelled,
 * and a rendered image would share this emulator's blind spots while looking
 * like evidence.
 */

import { type FrameResult, type Machine, Present } from '@player1dsl/emulator';
import { SCREEN_WIDTH } from './geometry.ts';

export const FRAME_LINES = 262;

/**
 * The colour registers, by the objects they colour. Write addresses $06-$08.
 * The ball and the playfield share COLUPF.
 */
export const COLOURS = [
  { register: 0x06, name: 'COLUP0', objects: Present.P0 | Present.M0 },
  { register: 0x07, name: 'COLUP1', objects: Present.P1 | Present.M1 },
  { register: 0x08, name: 'COLUPF', objects: Present.BL | Present.PF },
] as const;

/** No pixel of these objects on this line. */
export const NO_COLOUR = -1;
/** The register changed while the objects were being drawn. */
export const MIXED_COLOUR = -2;

const COLUBK = 0x09;
/** D0 of a colour register is not connected. */
export const COLOUR_BITS = 0xfe;

export interface Observed {
  /** The frame's line counts, or why the emulator could not finish it. */
  readonly result: FrameResult | string;
  /** `Present` mask per pixel, line by line; 0 where the beam was blanked. */
  readonly presence: Uint8Array;
  /** Per line, per entry of `COLOURS`: the register held on those objects' pixels. */
  readonly colours: Int16Array;
  /** Per line: COLUBK across the visible pixels. */
  readonly background: Int16Array;
}

function hold(into: Int16Array, at: number, value: number): void {
  const colour = value & COLOUR_BITS;
  const held = into[at];
  if (held === NO_COLOUR) into[at] = colour;
  else if (held !== colour) into[at] = MIXED_COLOUR;
}

export class Recorder {
  private readonly presence = new Uint8Array(FRAME_LINES * SCREEN_WIDTH);
  private readonly colours = new Int16Array(FRAME_LINES * COLOURS.length);
  private readonly background = new Int16Array(FRAME_LINES);
  private firstLine = 0;
  private seen = 0;
  /** Why the ROM stopped producing frames. Nothing after that means anything. */
  private stopped: string | null = null;

  constructor(readonly machine: Machine) {
    const { tia } = machine;
    const { objects } = tia;
    const ask = objects.presenceAt.bind(objects);
    objects.presenceAt = (pixel: number): number => {
      const mask = ask(pixel);
      const line = tia.scanline - this.firstLine;
      if (tia.vblank || line >= FRAME_LINES) return mask;
      this.seen += 1;
      this.presence[line * SCREEN_WIDTH + pixel] = mask;
      hold(this.background, line, tia.registers[COLUBK] ?? 0);
      if (mask !== 0) {
        for (let i = 0; i < COLOURS.length; i += 1) {
          const colour = COLOURS[i];
          if (colour && (mask & colour.objects) !== 0) {
            hold(this.colours, line * COLOURS.length + i, tia.registers[colour.register] ?? 0);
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
  private run(swcha: number): FrameResult | string {
    if (this.stopped !== null) return this.stopped;
    try {
      return this.machine.runFrame({ swcha });
    } catch (error) {
      this.stopped = error instanceof Error ? error.message : String(error);
      return this.stopped;
    }
  }

  /**
   * Run one frame. The arrays returned are REUSED by the next call.
   *
   * THE OBSERVATION POINT. `runFrame` returns on the instruction that raises
   * VSYNC, so one call is: VSYNC, vertical blank (moves, then edge events), the
   * visible region, overscan (collision rules). RAM read after this returns is
   * therefore the state after EVERY rule of the frame, while the picture was
   * drawn from the state after the moves and edge events but BEFORE the
   * collision rules. Comparing either against the other's state is wrong only
   * on the frames where a collision rule fires, which makes it easy to miss.
   */
  frame(swcha: number): Observed {
    this.presence.fill(0);
    this.colours.fill(NO_COLOUR);
    this.background.fill(NO_COLOUR);
    this.seen = 0;
    this.firstLine = this.machine.tia.scanline;
    const result = this.run(swcha);
    if (this.seen === 0 && typeof result !== 'string') {
      throw new Error('the emulator drew no visible pixel through objects.presenceAt');
    }
    return {
      result,
      presence: this.presence,
      colours: this.colours,
      background: this.background,
    };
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
