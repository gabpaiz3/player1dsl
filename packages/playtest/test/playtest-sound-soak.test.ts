import { describe, expect, it } from 'vitest';
import { formatFailure, soak } from '../src/index.ts';
import { compileFile, SOAK_FRAMES, SOAK_SEED, SOAK_TIMEOUT } from './support/playtest-corpus.ts';
import { SOUNDS, SOUNDS_FIELD } from './support/playtest-sound.ts';

/** See playtest-tank-soak.test.ts. The compiler's own ROMs, with what each channel holds. */
describe('the games with sound', () => {
  it.each([
    [SOUNDS, ['hop', 'splat', 'crossed', 'lost', 'thud']],
    [SOUNDS_FIELD, ['knock', 'wall', 'miss']],
  ])(
    '%s plays and sounds as its source says, every frame',
    (file, sounds) => {
      const result = soak(compileFile(file), SOAK_SEED, SOAK_FRAMES);
      expect(result.failure ? formatFailure(result.failure) : 'agreed').toBe('agreed');
      expect(result.frames).toBeGreaterThanOrEqual(SOAK_FRAMES);
      // Started, and heard to its last frame, or the agreement is about less than it says.
      for (const sound of sounds) {
        expect(result.events.get(`played: ${sound}`), sound).toBeGreaterThan(0);
        expect(result.events.get(`finished: ${sound}`), sound).toBeGreaterThan(0);
      }
    },
    SOAK_TIMEOUT,
  );
});
