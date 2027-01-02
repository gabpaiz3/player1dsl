import type { GoldenFrame, InputScript } from '../../src/index.ts';
import {
  type CompiledGolden,
  compileExample,
  playScript,
  scriptOf,
  traceText,
} from './compiled-golden.ts';

/**
 * Rally's golden: what it records and how, in one place, so the generator
 * (`tools/gen-golden.ts`) and the tests cannot drift into recording one thing
 * and checking another.
 *
 * READ THIS BEFORE TRUSTING THE GOLDEN. tank-arena's records a hand-written ROM,
 * so the compiler matching it is agreement between two things written apart.
 * Rally's records the COMPILER'S OWN ROM. Matching it says only that the
 * compiler still does what it did on the day of the recording, and it would say
 * so just as calmly about a bug. What made that day's output worth keeping:
 *
 *   - the field band, held write for write to the hand-written
 *     `examples/rally/reference/field.asm` (`rally-field-emitted.test.ts`);
 *   - the rules, held to what the game is meant to do, from the trace and from
 *     RAM (`rally-behaviour.test.ts`, `rally-rules.test.ts`);
 *   - the whole picture, HUD included, against an interpreter of the source that
 *     shares no code with the compiler (`playtest-rally-soak.test.ts`);
 *   - the picture, reviewed by hand in Stella (phase E, #24).
 *
 * All but the last run again before the generator will replace the file. Nothing
 * can run the last, so a new recording says it has not happened.
 */
export const RALLY: CompiledGolden = {
  name: 'rally',
  source: 'examples/rally/rally.p1',
  input: 'tests/goldens/rally.input.json',
  trace: 'tests/goldens/rally.trace',
  flag: '--record-rally',
  // The soak is here for the HUD. The others read the digits only far enough to
  // know which digit they are, so a digit in the wrong colour or the wrong place
  // was accepted until 2026-12-19.
  restsOn: [
    'packages/emulator/test/rally-field-reference.test.ts',
    'packages/emulator/test/rally-field-emitted.test.ts',
    'packages/emulator/test/rally-behaviour.test.ts',
    'packages/emulator/test/rally-rules.test.ts',
    'packages/emulator/test/rally-golden-coverage.test.ts',
    'packages/playtest/test/playtest-rally-soak.test.ts',
  ],
  heldTo: ['field band matched the hand-written examples/rally/reference/field.asm, the'],
};

export { bodyOf, missingFiles, readRepo } from './compiled-golden.ts';

export const RALLY_TRACE = RALLY.trace;
export const RALLY_RESTS_ON = RALLY.restsOn;
export const rallyScript = (): InputScript => scriptOf(RALLY);
export const compileRally = () => compileExample(RALLY);
export const playRally = playScript;
export const rallyTraceText = (
  frames: readonly GoldenFrame[],
  committed: string | null,
  review?: string,
): string => traceText(RALLY, frames, committed, review);
