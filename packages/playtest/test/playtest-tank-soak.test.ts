import { expect, it } from 'vitest';
import { formatFailure, soak } from '../src/index.ts';
import {
  compileFile,
  SOAK_FRAMES,
  SOAK_SEED,
  SOAK_TIMEOUT,
  TANK,
} from './support/playtest-corpus.ts';

/**
 * The CI soak, one file a game so vitest plays them side by side. Longer runs:
 * `npm run playtest -- --frames 100000`.
 */
it(
  'tank-arena plays as its source says, every frame',
  () => {
    const result = soak(compileFile(TANK), SOAK_SEED, SOAK_FRAMES);
    expect(result.failure ? formatFailure(result.failure) : 'agreed').toBe('agreed');
    expect(result.frames).toBe(SOAK_FRAMES);

    // Agreement about a game where nothing happened is worth nothing.
    expect([...result.events.keys()].sort()).toEqual([
      'ended: tank0 hits tank1',
      'fired: tank0 hits tank1',
      'held: tank0 hits tank1',
      'stopped: tank0_x left',
      'stopped: tank0_x right',
      'stopped: tank0_y bottom',
      'stopped: tank0_y top',
      'stopped: tank1_x left',
      'stopped: tank1_x right',
      'stopped: tank1_y bottom',
      'stopped: tank1_y top',
      'wrapped: p0_score',
    ]);
  },
  SOAK_TIMEOUT,
);
