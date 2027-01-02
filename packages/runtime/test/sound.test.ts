import { TIA_WRITE_NAMES } from '@player1dsl/emulator';
import { describe, expect, it } from 'vitest';
import {
  cycleCost,
  registerEquates,
  SOUND_REGISTERS,
  soundEquates,
  soundPlayer,
  soundTables,
} from '../src/index.ts';

/**
 * The sound player's text and tables. What they play is `sound-behaviour.test.ts`, in the
 * emulator, and what a game puts in them is the compiler's `sound.test.ts`.
 */

const bare = (code: readonly string[]) =>
  code.map((line) => line.split(';')[0]?.trim() ?? '').filter((line) => line !== '');

describe('the sound registers', () => {
  it('are the six the emulator knows, each at its own address', () => {
    expect(Object.keys(SOUND_REGISTERS)).toHaveLength(6);
    for (const [name, address] of Object.entries(SOUND_REGISTERS)) {
      expect([name, TIA_WRITE_NAMES[address]]).toEqual([name, name]);
    }
  });

  it('have equates of their own, which a game without sound does not list', () => {
    expect(soundEquates()).toContain('AUDV1    = $1A');
    expect(registerEquates().join()).not.toContain('AUD');
  });

  /** FRAME-2: unknown to the cost model, a register is charged as absolute, a cycle too many. */
  it('cost what a zero-page store does', () => {
    for (const name of Object.keys(SOUND_REGISTERS)) expect(cycleCost([`  sta ${name}`])).toBe(3);
  });
});

describe('the player', () => {
  it.each([0, 1] as const)('writes channel %i’s three registers, once, and ends its line', (c) => {
    const code = bare(soundPlayer(c, 'at'));
    expect(code.filter((line) => line.startsWith('sta '))).toEqual([
      `sta AUDC${c}`,
      `sta AUDF${c}`,
      `sta AUDV${c}`,
      'sta WSYNC',
    ]);
    expect(code.at(-1)).toBe('sta WSYNC');
    expect(cycleCost(code, { zeroPage: new Set(['at']) })).toBe(41);
  });
});

describe('the tables', () => {
  const frame = (volume: number) => ({ control: 4, divider: 19, volume });

  it('are silence and then each sound, with the last frame of each marked', () => {
    expect(soundTables([[frame(6), frame(5)], [frame(4)]])).toEqual([
      'SoundControl',
      ...['$00', '$04', '$04', '$04'].map((byte) => `    .byte ${byte}`),
      'SoundDivider',
      ...['$00', '$13', '$13', '$13'].map((byte) => `    .byte ${byte}`),
      'SoundVolume',
      ...['$80', '$06', '$85', '$84'].map((byte) => `    .byte ${byte}`),
    ]);
  });

  it('hold what one byte can number, and no more', () => {
    const long = (n: number) => [Array.from({ length: n }, () => frame(1))];
    expect(soundTables(long(255))).toHaveLength(3 * 257);
    expect(() => soundTables(long(256))).toThrow('256 frames of sound, and one byte numbers 255');
  });
});
