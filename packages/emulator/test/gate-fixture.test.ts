import { afterAll, it } from 'vitest';

/**
 * Not a test of anything: a gating file for `golden-generator.test.ts` to run
 * through real vitest and watch the recorder refuse. On its own, as in `npm
 * test`, it passes. P1_GATE_FIXTURE makes it fail the ways a real gating file
 * has failed without failing a single test:
 *
 *   throw     -- at import, as rally's coverage test does on a torn paddle
 *   afterAll  -- in a hook, after every test passed
 *   empty     -- no tests at all
 *   skip      -- its one test skipped
 */
const how = process.env.P1_GATE_FIXTURE;
if (how === 'throw') throw new Error('the gating file failed at import');
if (how === 'afterAll') {
  afterAll(() => {
    throw new Error('the gating file failed after its tests');
  });
}
// Skipped only when asked to be, so that the gate can be seen refusing a skip.
if (how !== 'empty') it.skipIf(how === 'skip')('runs', () => {});
