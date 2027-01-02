import type { CompiledGolden } from './compiled-golden.ts';

/**
 * Frog-crossing's golden: the compiler's own ROM, like rally's, so READ THE NOTE
 * IN `rally-golden.ts` BEFORE TRUSTING IT. What made that day's output worth
 * keeping:
 *
 *   - the code of the lane kernel, held write for write to the hand-written
 *     `examples/frog-crossing/reference/lanes.asm` (`lanes-emitted.test.ts`), which
 *     is itself held to the design's frame table (`lanes-reference.test.ts`). NOT ON
 *     THIS GAME: on `tests/fixtures/p1/frog-crossing-reference.p1`, built static,
 *     which has another road, other art and another HUD;
 *   - the game, held to what its rules say, from the drawn frames alone
 *     (`frog-crossing-behaviour.test.ts`);
 *   - its lives, its game over and its restart, and every frame's length and split
 *     from power-on (`lives-game.test.ts`, `power-on-frame.test.ts`);
 *   - this game's own whole picture, against the playtester's interpreter of the
 *     source, which shares no code with the compiler
 *     (`playtest-lives-frog-soak.test.ts`), on `tests/fixtures/p1/lives/frog-lives.p1`,
 *     which compiles to the same assembly (`frog-crossing-behaviour.test.ts`);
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
  heldTo: [
    "code of the lane kernel matched the hand-written lanes.asm, on that reference's own",
    'road, art and HUD and not on this game (lanes-emitted, frog-crossing-reference.p1);',
    "after this game's own picture matched the playtester's interpreter of the source",
    '(playtest-lives-frog-soak), on frog-lives.p1, which builds the same assembly; and after the',
  ],
};
