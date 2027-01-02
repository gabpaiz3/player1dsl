import type { CompiledGolden } from './compiled-golden.ts';

/**
 * Frog-crossing's golden: the compiler's own ROM, like rally's, so READ THE NOTE
 * IN `rally-golden.ts` BEFORE TRUSTING IT. What made that day's output worth
 * keeping:
 *
 *   - the lane kernel, held write for write to the hand-written
 *     `examples/frog-crossing/reference/lanes.asm` (`lanes-emitted.test.ts`), which
 *     is itself held to the design's frame table (`lanes-reference.test.ts`);
 *   - the game, held to what its rules say, from the drawn frames alone
 *     (`frog-crossing-behaviour.test.ts`);
 *   - its lives, its game over and its restart, and every frame's length and split
 *     from power-on (`lives-game.test.ts`, `power-on-frame.test.ts`);
 *   - the whole picture, against an interpreter of the source that shares no code
 *     with the compiler, on the fixture that compiles to the same assembly
 *     (`playtest-lives-frog-soak.test.ts`);
 *   - the picture, reviewed by hand in Stella, if the trace's header says so.
 */
export const FROG_CROSSING: CompiledGolden = {
  name: 'frog-crossing',
  source: 'examples/frog-crossing/frog-crossing.p1',
  input: 'tests/goldens/frog-crossing.input.json',
  trace: 'tests/goldens/frog-crossing.trace',
  flag: '--record-frog-crossing',
  restsOn: [
    'packages/emulator/test/lanes-reference.test.ts',
    'packages/emulator/test/lanes-emitted.test.ts',
    'packages/emulator/test/frog-crossing-behaviour.test.ts',
    'packages/emulator/test/lives-game.test.ts',
    'packages/emulator/test/power-on-frame.test.ts',
    'packages/emulator/test/frog-golden-coverage.test.ts',
    'packages/playtest/test/playtest-lives-frog-soak.test.ts',
  ],
  heldTo: 'lane kernel matched the hand-written examples/frog-crossing/reference/lanes.asm, the',
};
