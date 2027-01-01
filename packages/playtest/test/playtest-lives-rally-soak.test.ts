import { expect, it } from 'vitest';
import { formatFailure, soak } from '../src/index.ts';
import { compileFile, SOAK_SEED, SOAK_TIMEOUT } from './support/playtest-corpus.ts';
import { RALLY_LIVES } from './support/playtest-lives.ts';

/** What its plan stages is about 2,000 frames, so 2,000 would leave no open play. */
const FRAMES = 3000;

/** See playtest-tank-soak.test.ts. */
it(
  'the rally with lives plays as its source says, every frame',
  () => {
    const result = soak(compileFile(RALLY_LIVES), SOAK_SEED, FRAMES);
    expect(result.failure ? formatFailure(result.failure) : 'agreed').toBe('agreed');
    expect(result.frames).toBe(FRAMES);

    // All eleven ends and ten restarts are planned: open play does not lose two tries here.
    expect(result.events.get('game over: tries')).toBeGreaterThanOrEqual(11);
    expect(result.events.get('restarted: tries')).toBeGreaterThanOrEqual(10);
    expect([...result.events.keys()].sort()).toEqual([
      'button not let go: tries',
      'ended: puck hits paddle0',
      'ended: puck hits paddle1',
      'ended: puck touches left',
      'ended: puck touches right',
      'ended: puck touches top or bottom',
      'fired: puck hits paddle0',
      'fired: puck hits paddle1',
      'fired: puck touches left',
      'fired: puck touches right',
      'fired: puck touches top or bottom',
      'game over: tries',
      'held: puck hits paddle0',
      'held: puck hits paddle1',
      'life taken: tries',
      'restarted: tries',
      'stopped: paddle0_y bottom',
      'stopped: paddle0_y top',
      'stopped: paddle1_y bottom',
      'stopped: paddle1_y top',
      'stopped: puck_x left',
      'stopped: puck_x right',
      'stopped: puck_y bottom',
      'stopped: puck_y top',
      'wrapped: p0_score',
    ]);
  },
  SOAK_TIMEOUT,
);
