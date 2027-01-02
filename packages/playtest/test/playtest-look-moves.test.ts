import { describe, expect, it } from 'vitest';
import { heldOn, readMoves, showHeld } from '../src/index.ts';

/** What is held on each frame from 1, as the text says it. */
const held = (text: string, frames: number) => {
  const moves = readMoves(text, 'moves.txt');
  return Array.from({ length: frames }, (_, i) => showHeld(heldOn(moves, i + 1)));
};

describe('a moves file', () => {
  it('holds each line for its frames, the first line from frame 1', () => {
    expect(held('up 1\nidle 2\nleft+fire 3\n', 6)).toEqual([
      'up',
      'idle',
      'idle',
      'left+fire',
      'left+fire',
      'left+fire',
    ]);
  });

  it('counts its frames', () => {
    expect(readMoves('up 1\nidle 14\nleft+fire 3', 'moves.txt').frames).toBe(18);
  });

  it('holds both joysticks and the console`s two switches at once', () => {
    const { sticks, reset, select } = heldOn(
      readMoves('2:down+up+2:fire+reset 1\nfire+select 1', 'moves.txt'),
      1,
    );
    const centred = { up: false, down: false, left: false, right: false, fire: false };
    expect(sticks).toEqual({
      joystick1: { ...centred, up: true },
      joystick2: { ...centred, down: true, fire: true },
    });
    expect([reset, select]).toEqual([true, false]);
  });

  it('passes over comments, empty lines, and what Windows puts in a text file', () => {
    expect(held('\uFEFF# start\r\n\r\n  up  1  # hop\r\nidle 1\r\n', 2)).toEqual(['up', 'idle']);
  });

  it.each([
    ['upp 3', '"upp" is not something to hold'],
    ['up', 'for how many frames'],
    ['up 0', '"0" is not a number of frames'],
    ['up 00', '"00" is not a number of frames'],
    ['up -1', '"-1" is not a number of frames'],
    ['up 1.5', '"1.5" is not a number of frames'],
    ['up 03', 'write 3, and not 03'],
    ['up 3 4', 'for how many frames'],
    ['3', 'for how many frames'],
    ['up+ 3', '"" is not something to hold'],
    ['up + left 3', 'for how many frames'],
    ['idle+up 3', '"idle" is not something to hold'],
    ['toString 3', '"toString" is not something to hold'],
    ['up+up 3', '"up" twice'],
    ['up+down 3', 'up and down'],
    ['2:left+2:right 3', '2:left and 2:right'],
  ])('refuses "%s", naming its line', (line, why) => {
    expect(() => readMoves(`# a comment\nup 1\n${line}\n`, 'dir/moves.txt')).toThrow(
      `dir/moves.txt line 3: "${line}"`,
    );
    expect(() => readMoves(`# a comment\nup 1\n${line}\n`, 'dir/moves.txt')).toThrow(why);
  });

  it('refuses a file with no moves in it, and one longer than ten minutes', () => {
    expect(() => readMoves('# nothing yet\n', 'moves.txt')).toThrow('moves.txt holds no moves');
    expect(readMoves('idle 36000', 'moves.txt').frames).toBe(36000);
    expect(() => readMoves('idle 35999\nup 2', 'moves.txt')).toThrow('line 2');
  });
});
