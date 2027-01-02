import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { compile, judgeVariant, SOUND_VARIANTS } from '../src/index.ts';
import { edited, SOAK_SEED } from './support/playtest-corpus.ts';
import { SOUNDS } from './support/playtest-sound.ts';

/** The variants of a game with sound, each on the ROM the compiler builds of it. */

const TEXT = readFileSync(SOUNDS, 'utf8');
const variant = (name: string) => {
  const found = SOUND_VARIANTS.find((v) => v.name === name);
  if (!found) throw new Error(`no variant ${name}`);
  return { name, text: found.make(TEXT) };
};

describe('the variants of a game with sound, on their ROMs', () => {
  it.each(SOUND_VARIANTS.map(({ name }) => name))(
    '%s agrees',
    (name) => {
      const verdict = judgeVariant(variant(name), SOAK_SEED, 0);
      // And nothing in it about a sound not heard whole.
      expect(verdict).toEqual({ kind: 'agrees', frames: expect.any(Number), played: true });
    },
    180_000,
  );

  // The table as it would be with a half rounded down: 31 less 10, where 11 is right.
  it.each([
    ['sound-slide (hop 10 to 11 for 3)', ['$15', '$14', '$14'], ['$15', '$15', '$14']],
    ['sound-slide (hop 11 to 10 for 3)', ['$14', '$14', '$15'], ['$14', '$15', '$15']],
  ])(
    '%s is a failure where a half is rounded down',
    (name, right, wrong) => {
      const table = (bytes: readonly string[]) =>
        ['SoundDivider', '$00', ...bytes].join('\n    .byte ');
      const verdict = judgeVariant(variant(name), SOAK_SEED, 0, (text, file) =>
        compile(text, file, (source) => edited(source, table(right), table(wrong))),
      );
      expect(verdict).toMatchObject({ kind: 'failed' });
      const { reason } = verdict as { reason: string };
      expect(reason).toContain('"hop", frame 2 of 3: tone pitch 11 volume 6');
      expect(reason).toContain('got tone pitch 10 volume 6');
      // Planned for 0 frames, which `npm run playtest` refuses.
      expect(reason).toContain('again: npm run playtest -- --seed 1 --frames 1 <');
    },
    180_000,
  );
});
