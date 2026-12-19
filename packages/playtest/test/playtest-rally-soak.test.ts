import { expect, it } from 'vitest';
import { formatFailure, soak } from '../src/index.ts';
import {
  compileFile,
  RALLY,
  SOAK_FRAMES,
  SOAK_SEED,
  SOAK_TIMEOUT,
} from './support/playtest-corpus.ts';

/** See playtest-tank-soak.test.ts. */
it(
  'the rally surface plays as its source says, every frame',
  () => {
    const result = soak(compileFile(RALLY), SOAK_SEED, SOAK_FRAMES);
    expect(result.failure ? formatFailure(result.failure) : 'agreed').toBe('agreed');
    expect(result.frames).toBe(SOAK_FRAMES);

    // Agreement about a game where nothing happened is worth nothing. No edge
    // event is ever `held`: each one sends the puck off the edge it fired on.
    expect([...result.events.keys()].sort()).toEqual([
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
      'held: puck hits paddle0',
      'held: puck hits paddle1',
      'stopped: paddle0_y bottom',
      'stopped: paddle0_y top',
      'stopped: paddle1_y bottom',
      'stopped: paddle1_y top',
      'stopped: puck_x left',
      'stopped: puck_x right',
      'stopped: puck_y bottom',
      'stopped: puck_y top',
      'wrapped: p0_score',
      'wrapped: p1_score',
    ]);
  },
  SOAK_TIMEOUT,
);
