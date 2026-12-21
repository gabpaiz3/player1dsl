import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['packages/*/test/**/*.test.ts'],
    // Most tests here run an emulator synchronously. vitest 2 raced a test
    // against its timer, which a synchronous test always won, so the 5 s
    // default never applied to them. vitest 5 fails a synchronous test that
    // overran, but only once it returns. Five such tests take 1 to 2 s in CI and
    // took 5 to 13 s on a loaded machine, where they failed at 5 s.
    //
    // This bounds an asynchronous hang only. A synchronous one, such as a
    // runaway emulator loop, never returns, so no testTimeout ever fires; CI's
    // per-job timeout-minutes is what stops it.
    testTimeout: 60_000,
  },
});
