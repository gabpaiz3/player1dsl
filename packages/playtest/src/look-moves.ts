/**
 * The moves of `npm run look`: a text file, a line for each thing held and for how long.
 *
 *   # hop, wait, then go left with the button down
 *   up 1
 *   idle 14
 *   left+fire 3
 */

import type { Sticks } from './interpreter.ts';

/** What is held down for the whole of a frame. */
export interface Held {
  readonly sticks: Sticks;
  /** The console's two switches. */
  readonly reset: boolean;
  readonly select: boolean;
}

export interface Moves {
  /** Every frame the moves are for. The first is frame 1. */
  readonly frames: number;
  readonly runs: readonly { readonly held: Held; readonly until: number }[];
}

/** Ten minutes. A replay is a few milliseconds a frame, so more is a slip of the finger. */
export const MOST_FRAMES = 36_000;

const STICK = ['up', 'down', 'left', 'right', 'fire'] as const;
/** The second joystick's words have a 2 in front. */
const SECOND = STICK.map((word) => `2:${word}`);
const WORDS: readonly string[] = [...STICK, ...SECOND, 'reset', 'select'];
/** No joystick can be pushed both ways. */
const OPPOSITES = [
  ['up', 'down'],
  ['left', 'right'],
  ['2:up', '2:down'],
  ['2:left', '2:right'],
] as const;

/** Reads a moves file. Throws on the first line it cannot read, naming it. */
export function readMoves(text: string, file: string): Moves {
  const runs: { held: Held; until: number }[] = [];
  let frames = 0;
  // Windows' own tools put a byte order mark in front.
  for (const [i, whole] of text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .entries()) {
    const line = whole.replace(/#.*/, '').trim();
    if (line === '') continue;
    const wrong = (why: string) => new Error(`${file} line ${i + 1}: "${line}": ${why}`);
    const [, what = '', count = ''] = /^(\S+)\s+(\S+)$/.exec(line) ?? [];
    if (what === '') throw wrong('write what is held and for how many frames, such as "up 3"');
    if (/^0+[1-9]\d*$/.test(count)) throw wrong(`write ${Number(count)}, and not ${count}`);
    if (!/^[1-9]\d*$/.test(count)) {
      throw wrong(`"${count}" is not a number of frames: write a whole number, 1 or more`);
    }
    const words = what === 'idle' ? [] : what.split('+');
    for (const word of words) {
      if (!WORDS.includes(word)) {
        throw wrong(
          `"${word}" is not something to hold. Write "idle", or any of ${WORDS.join(' ')}, joined by +`,
        );
      }
      if (words.filter((other) => other === word).length > 1) throw wrong(`"${word}" twice`);
    }
    for (const [one, other] of OPPOSITES) {
      if (words.includes(one) && words.includes(other)) {
        throw wrong(`no joystick is pushed ${one} and ${other} at once`);
      }
    }
    frames += Number(count);
    if (frames > MOST_FRAMES) {
      throw wrong(`that makes more than ${MOST_FRAMES} frames, which is ten minutes`);
    }
    runs.push({ held: heldBy(words), until: frames });
  }
  if (frames === 0) throw new Error(`${file} holds no moves. Start with a line such as "idle 1"`);
  return { frames, runs };
}

function heldBy(words: readonly string[]): Held {
  const stick = (before: string) => ({
    up: words.includes(`${before}up`),
    down: words.includes(`${before}down`),
    left: words.includes(`${before}left`),
    right: words.includes(`${before}right`),
    fire: words.includes(`${before}fire`),
  });
  return {
    sticks: { joystick1: stick(''), joystick2: stick('2:') },
    reset: words.includes('reset'),
    select: words.includes('select'),
  };
}

/** What is held on a frame: nothing before frame 1, and nothing after the last. */
export function heldOn({ runs }: Moves, frame: number): Held {
  const run = frame < 1 ? undefined : runs.find(({ until }) => frame <= until);
  return run?.held ?? heldBy([]);
}

/** As a moves file would say it. */
export function showHeld({ sticks, reset, select }: Held): string {
  const words = [
    ...STICK.filter((word) => sticks.joystick1[word]),
    ...STICK.filter((word) => sticks.joystick2[word]).map((word) => `2:${word}`),
    ...(reset ? ['reset'] : []),
    ...(select ? ['select'] : []),
  ];
  return words.join('+') || 'idle';
}
