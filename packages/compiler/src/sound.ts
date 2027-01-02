/**
 * A game's sounds, from the lines an author writes to the frames the chip plays: SPEC 4.5.
 *
 * The tables are in the ROM and the player at the end of overscan (`packages/runtime/src/sound.ts`).
 * What the author's words mean frame by frame is worked out here and nowhere else in the compiler.
 * The playtester works it out again by itself (TRUTH-4), so nothing here is for it to import.
 */

import { type Diagnostic, P1Error } from '@player1dsl/parser';
import type { SoundFrame } from '@player1dsl/runtime';
import type { GameIr, PlayRule, SoundIr, SoundKind, SoundLineIr, Variable } from './ir.ts';

/** `AUDC` for each word (SPEC 4.5). */
const CONTROL: Readonly<Record<SoundKind, number>> = {
  tone: 4,
  'low tone': 12,
  buzz: 1,
  noise: 8,
  engine: 3,
};

/** The chip divides by this number and one more, so 0 is its highest sound. */
const LOWEST_DIVIDER = 31;

/** `a / b` rounded down, for whole numbers of 0 or more. */
const quotient = (a: number, b: number): number => (a - (a % b)) / b;

/**
 * One line, a frame at a time. Multiplied before dividing. It is the pitch that is rounded, and
 * before it is turned over for the chip: halves go up, and would go down afterwards.
 */
export function lineFrames(line: SoundLineIr): SoundFrame[] {
  const { kind, pitch, toPitch, volume, fading, frames } = line;
  const steps = frames - 1;
  return Array.from({ length: frames }, (_, i) => {
    const heard =
      toPitch === null || steps === 0
        ? pitch
        : quotient(2 * (pitch * steps + (toPitch - pitch) * i) + steps, 2 * steps);
    return {
      control: CONTROL[kind],
      divider: LOWEST_DIVIDER - heard,
      volume: fading ? quotient(volume * (frames - i) + frames - 1, frames) : volume,
    };
  });
}

export const soundFrames = (sound: SoundIr): SoundFrame[] => sound.lines.flatMap(lineFrames);

/** The frames of sound a game uses, of the `SOUND_FRAMES` there is room for. */
export const framesOfSound = ({ sounds }: GameIr): number =>
  sounds.reduce((sum, { lines }) => sum + lines.reduce((n, { frames }) => n + frames, 0), 0);

/** The channels some sound uses, in order. Only these have a byte and a line of overscan. */
export const soundChannels = ({ sounds }: GameIr): (0 | 1)[] =>
  ([0, 1] as const).filter((channel) => sounds.some((sound) => sound.channel === channel));

/** The byte that says what a channel plays this frame: an entry of the tables, and 0 is silence. */
export const channelByte = (channel: 0 | 1): string => `sound${channel}At`;

/**
 * The byte a hop sets when it moves the crosser, or null with no `hops` rule to read it.
 * `hopArrived` cannot serve: a sideways hop enters no lane.
 */
export const hopMoved = (game: GameIr): string | null => (game.hops ? 'hopMoved' : null);

/**
 * Sound's bytes, as the allocator places them. Never in `game.variables`: they are the
 * lowering's, not the language's, so a restart has to be told of them (`frozenBlank`).
 */
export function soundBytes(game: GameIr): Variable[] {
  const moved = hopMoved(game);
  return [...soundChannels(game).map(channelByte), ...(moved ? [moved] : [])].map((name) => ({
    name,
    type: 'byte',
    initial: 0,
  }));
}

/** What `play` stores for each sound: its channel's byte, and its first entry in the tables. */
export function soundStarts(
  game: GameIr,
): ReadonlyMap<string, { readonly at: string; readonly entry: number }> {
  let entry = 1;
  return new Map(
    game.sounds.map((sound) => {
      const start = { at: channelByte(sound.channel), entry };
      entry += soundFrames(sound).length;
      return [sound.name, start];
    }),
  );
}

/**
 * E708 for sounds and plays that do not match, or a `hops` rule with no hop. The checker refuses
 * each (E258, E259, E261, E262), so this is a game IR made by hand: part of it would be dropped
 * without a word. `--static` too, which plays none of it.
 */
export function refuseUnmatchedSounds(game: GameIr): void {
  const { sounds, everyFrame, collisions, touches, reaches, hops, runOut } = game;
  const isPlay = (action: { readonly kind: string }): action is PlayRule => action.kind === 'play';
  const [always] = everyFrame.actions.filter(isPlay);
  const plays = [
    ...[...collisions, ...touches, ...reaches].flatMap((rule) => rule.actions).filter(isPlay),
    ...(hops?.plays ?? []),
    ...(runOut?.plays ?? []),
  ];
  const unknown = plays.find((play) => !sounds.some((sound) => sound.name === play.sound));
  const unplayed = sounds.find((sound) => !plays.some((play) => play.sound === sound.name));
  const still = hops && !everyFrame.actions.some((action) => action.kind === 'hop') ? hops : null;

  const refuse = (what: { readonly span: Diagnostic['span'] }, message: string) => {
    throw new P1Error([
      {
        code: 'E708',
        message,
        span: what.span,
        hint:
          'the checker refuses this (E258, E259, E261 or E262), so this game IR was not made ' +
          'by `check`',
      },
    ]);
  };
  if (always)
    refuse(always, `"play ${always.sound}" in "every frame" would never be past its start`);
  if (unknown) refuse(unknown, `"play ${unknown.sound}" has no sound to play`);
  if (unplayed) refuse(unplayed, `no rule plays sound "${unplayed.name}"`);
  if (still) refuse(still, `"when ${still.actor} hops" has no \`hops\` in "every frame" to see`);
}
