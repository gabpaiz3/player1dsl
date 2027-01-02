import { parse } from '@player1dsl/parser';
import { cycleCost, soundPlayer } from '@player1dsl/runtime';
import { expect, it, vi } from 'vitest';
import { build, check } from '../src/index.ts';
import { edit, read } from './support/lane-scenes.ts';

/**
 * FRAME-2: the sound player's first line is charged with what has already run on it. The end of
 * the picture and overscan's opening writes are 5 to 16 cycles, and the live arm's `jmp` 3, so
 * today's player of 41 fits beside either, and no game can show whether they are counted. Here
 * the player is given more to do, up to the last cycle that fits and then one more.
 */

const extra = vi.hoisted(() => ({ cycles: 0 }));
vi.mock('@player1dsl/runtime', async (original) => {
  const runtime = await original<typeof import('@player1dsl/runtime')>();
  const wait = (cycles: number): string[] => [
    ...(cycles % 2 === 1 ? ['    bit $80'] : []),
    ...Array<string>((cycles - (cycles % 2 === 1 ? 3 : 0)) / 2).fill('    nop'),
  ];
  return {
    ...runtime,
    soundPlayer: (...given: Parameters<typeof runtime.soundPlayer>) => [
      ...wait(extra.cycles),
      ...runtime.soundPlayer(...given),
    ],
  };
});

const LANES = read('tests/fixtures/p1/sounds.p1');
/** With no `hits` rule, the player is the first thing in overscan. */
const NO_HITS = edit(
  read('tests/fixtures/p1/sounds-field.p1').replace(
    /when puck hits paddle\d:\n {2}play knock\n {2}puck.vx = -puck.vx\n\n/g,
    '',
  ),
  'sound knock channel 1:\n  tone pitch 8 volume 6 for 3 frames\n\n',
  '',
);

/** Overscan's lines with a player of `cycles`. */
function linesWith(text: string, cycles: number): number {
  extra.cycles = cycles - 41;
  expect(cycleCost(soundPlayer(0, 'at'), { zeroPage: new Set(['at']) })).toBe(cycles);
  return build(check(parse(text, 'sound.p1'))).overscanLines;
}

it.each([
  ['the end of the picture, 16 cycles', NO_HITS, 60, 1],
  ["the live arm's `jmp`, 3 cycles", LANES, 73, 4],
])(
  'FRAME-2: the player shares a line with %s, and is given one when it overruns',
  (_, text, fits, lines) => {
    expect([41, fits, fits + 1].map((cycles) => linesWith(text, cycles))).toEqual([
      lines,
      lines,
      lines + 1,
    ]);
  },
);
