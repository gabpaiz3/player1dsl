/**
 * What a sound holds in its channel's registers, frame by frame, and the comparison with what
 * the ROM left in them.
 *
 * Worked out from docs/superpowers/specs/2027-01-01-sound-design.md, "What each form means",
 * and SPEC 4.5. Never from the compiler's tables (TRUTH-4).
 */

import type { SoundIr, SoundKind, SoundLineIr } from '@player1dsl/compiler';
import type { Interpreter } from './interpreter.ts';
import type { HeldSound } from './observe.ts';
import type { Disagreement } from './picture.ts';

/** The two sound channels, as a `.p1` numbers them. */
export const CHANNELS = [0, 1] as const;
export type Channel = (typeof CHANNELS)[number];

/** One frame of a sound: what its channel should hold, and which frame of which sound it is. */
export interface Heard {
  readonly sound: string;
  /** From 1, of `frames`: for a report, which a person reads. */
  readonly frame: number;
  readonly frames: number;
  readonly kind: SoundKind;
  /** 0 to 31, higher is higher, as the author writes it. */
  readonly pitch: number;
  readonly volume: number;
}

/** Design, the table of kinds: "The chip's number (`AUDC`)". */
const CONTROL: Readonly<Record<SoundKind, number>> = {
  tone: 4,
  'low tone': 12,
  buzz: 1,
  noise: 8,
  engine: 3,
};

/** Design: "the compiler writes 31 less the pitch". */
const HIGHEST_PITCH = 31;

/**
 * Design: "Frame *i*, counted from 0, has P + (Q - P) x *i* / (N - 1), rounded to the nearest
 * whole number, and halves rounded up", and "What is rounded is the pitch itself, not the
 * change in it". So the whole sum is put over N - 1 before it is rounded.
 */
export function pitchAt({ pitch, toPitch, frames }: SoundLineIr, i: number): number {
  if (toPitch === null) return pitch;
  const over = frames - 1;
  const sum = pitch * over + (toPitch - pitch) * i;
  return Math.floor((2 * sum + over) / (2 * over));
}

/** Design: "Frame *i* has V x (N - *i*) / N, rounded up". */
export function volumeAt({ volume, fading, frames }: SoundLineIr, i: number): number {
  return fading ? Math.ceil((volume * (frames - i)) / frames) : volume;
}

/** Every frame of a sound: its lines "played one after another". */
export function framesOf({ name, lines }: SoundIr): Heard[] {
  const frames = lines.reduce((n, line) => n + line.frames, 0);
  return lines
    .flatMap((line) =>
      Array.from({ length: line.frames }, (_, i) => ({
        kind: line.kind,
        pitch: pitchAt(line, i),
        volume: volumeAt(line, i),
      })),
    )
    .map((held, i) => ({ sound: name, frame: i + 1, frames, ...held }));
}

/** The three registers of a channel, in numbers, as both sides of a report end. */
const registers = (channel: Channel, { control, frequency, volume }: HeldSound): string =>
  `AUDC${channel} ${control}, AUDF${channel} ${frequency}, AUDV${channel} ${volume}`;

function held({ kind, pitch, volume }: Heard): HeldSound {
  return { control: CONTROL[kind], frequency: HIGHEST_PITCH - pitch, volume };
}

function expectation(channel: Channel, heard: Heard | null): string {
  if (heard === null) return `silence (AUDV${channel} 0)`;
  const { sound, frame, frames, kind, pitch, volume } = heard;
  const words = `"${sound}", frame ${frame} of ${frames}: ${kind} pitch ${pitch} volume ${volume}`;
  return `${words} (${registers(channel, held(heard))})`;
}

/** What the ROM held, in the author's words where they have any for it. */
function described(channel: Channel, now: HeldSound): string {
  const kind = Object.entries(CONTROL).find(([, control]) => control === now.control)?.[0];
  const words =
    now.volume === 0
      ? 'silence'
      : `${kind ?? 'a kind with no word'} pitch ${HIGHEST_PITCH - now.frequency} volume ${now.volume}`;
  return `${words} (${registers(channel, now)})`;
}

/**
 * Each channel at the end of a frame, in every game, sounds or none. "Kind, pitch and volume,
 * or only a volume of 0 when it is silent" (design, "How it is checked"): what the other two
 * registers hold in silence cannot be heard, so it is not compared.
 */
export function wrongSounds(
  state: Pick<Interpreter, 'heard'>,
  seen: readonly [HeldSound, HeldSound],
): Disagreement[] {
  return CHANNELS.flatMap((channel) => {
    const heard = state.heard(channel);
    const now = seen[channel];
    const wanted = heard && held(heard);
    const agrees = wanted
      ? now.control === wanted.control &&
        now.frequency === wanted.frequency &&
        now.volume === wanted.volume
      : now.volume === 0;
    if (agrees) return [];
    return {
      kind: 'sound' as const,
      what: `channel ${channel}`,
      expected: expectation(channel, heard),
      actual: described(channel, now),
    };
  });
}
