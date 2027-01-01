import { expect, it } from 'vitest';
import { formatFailure, soak } from '../src/index.ts';
import { compileFile, SOAK_FRAMES, SOAK_SEED, SOAK_TIMEOUT } from './support/playtest-corpus.ts';
import { FROG_LIVES } from './support/playtest-lives.ts';

/** See playtest-tank-soak.test.ts. `frog-lives-digit` is in playtest-lives-rom.test.ts. */
it(
  'the frogs with lives play as their source says, every frame',
  () => {
    const result = soak(compileFile(FROG_LIVES), SOAK_SEED, SOAK_FRAMES);
    expect(result.failure ? formatFailure(result.failure) : 'agreed').toBe('agreed');
    expect(result.frames).toBe(SOAK_FRAMES);

    // Eleven games end as planned and ten restart. Any more were open play's own.
    expect(result.events.get('game over: frogs')).toBeGreaterThan(11);
    expect(result.events.get('restarted: frogs')).toBeGreaterThan(10);
    expect([...result.events.keys()].sort()).toEqual([
      'blocked: down',
      'blocked: left',
      'blocked: right',
      'blocked: up',
      'button not let go: frogs',
      'fired: frog hits traffic',
      'fired: frog reaches goal',
      'game over: frogs',
      'hopped: down',
      'hopped: left',
      'hopped: right',
      'hopped: up',
      'life taken: frogs',
      'restarted: frogs',
      'returned: frog',
      'wrapped: p0_score',
      ...[1, 2, 3, 4, 5, 6, 7, 8].map((car) => `wrapped: traffic_x_${car}`),
    ]);
  },
  SOAK_TIMEOUT,
);
