import { hex } from './emit.ts';

/**
 * The sound player, and the tables it reads: docs/superpowers/specs/2027-01-01-sound-design.md.
 *
 * One byte a channel says which entry is heard this frame. Entry 0 is silence, so a silent
 * channel runs the same code as one that plays, and costs the same line (FRAME-1).
 */

/** What the chip is told for one frame, in its own numbers. */
export interface SoundFrame {
  /** `AUDC`, 0 to 15: the kind of sound. */
  readonly control: number;
  /** `AUDF`, 0 to 31, where a higher number is a lower sound. */
  readonly divider: number;
  /** `AUDV`, 0 to 15. */
  readonly volume: number;
}

/** Bit 7 of an entry's volume, which the chip does not read: nothing follows this frame. */
const LAST = 0x80;

const SILENCE: SoundFrame = { control: 0, divider: 0, volume: 0 };
/** What one byte can number, besides entry 0. */
const MOST = 255;

/**
 * The game's sounds end to end, one entry a frame, from entry 1. Three bytes each, and three
 * for silence. Not aligned: the player is charged for reads that cross a page.
 */
export function soundTables(sounds: readonly (readonly SoundFrame[])[]): string[] {
  const entries = [[SILENCE], ...sounds].flatMap((frames) =>
    frames.map((frame, i) => ({
      ...frame,
      volume: frame.volume | (i === frames.length - 1 ? LAST : 0),
    })),
  );
  if (entries.length - 1 > MOST) {
    throw new Error(`${entries.length - 1} frames of sound, and one byte numbers ${MOST}`);
  }
  const table = (label: string, byte: (entry: SoundFrame) => number) => [
    label,
    ...entries.map((entry) => `    .byte ${hex(byte(entry))}`),
  ];
  return [
    ...table('SoundControl', (entry) => entry.control),
    ...table('SoundDivider', (entry) => entry.divider),
    ...table('SoundVolume', (entry) => entry.volume),
  ];
}

/**
 * Play one frame of a channel: write the entry its byte `at` names, and step to the next, or to
 * silence after a sound's last. One line, on every path.
 */
export function soundPlayer(channel: 0 | 1, at: string): string[] {
  const more = `.sound${channel}More`;
  return [
    `; channel ${channel}: this frame of its sound, or silence`,
    `    ldx ${at}`,
    '    lda SoundControl,x',
    `    sta AUDC${channel}`,
    '    lda SoundDivider,x',
    `    sta AUDF${channel}`,
    '    lda SoundVolume,x',
    `    sta AUDV${channel}`,
    `    bpl ${more}`,
    '    ldx #$FF                ; the last: 0 is next, which is silence',
    more,
    '    inx',
    `    stx ${at}`,
    '    sta WSYNC',
  ];
}
