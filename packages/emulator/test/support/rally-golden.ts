import { readFileSync } from 'node:fs';
import { build, check } from '@player1dsl/compiler';
import { parse } from '@player1dsl/parser';
import {
  expandScript,
  type FrameResult,
  type GoldenFrame,
  type InputScript,
  Machine,
  SWCHB_IDLE,
  toGoldenFrame,
} from '../../src/index.ts';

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
 *   - the picture, reviewed by hand in Stella (phase E, #24).
 *
 * The first two run again before the generator will replace the file.
 */

const root = new URL('../../../../', import.meta.url);

export const RALLY_SOURCE = 'examples/rally/rally.p1';
export const RALLY_INPUT = 'tests/goldens/rally.input.json';
export const RALLY_TRACE = 'tests/goldens/rally.trace';

export const readRepo = (path: string): string => readFileSync(new URL(path, root), 'utf8');
export const rallyScript = (): InputScript => JSON.parse(readRepo(RALLY_INPUT)) as InputScript;

/** The ROM the compiler makes of the example today, and the assembly it came from. */
export const compileRally = () => build(check(parse(readRepo(RALLY_SOURCE), RALLY_SOURCE)));

export interface PlayedFrame {
  readonly frame: FrameResult;
  readonly golden: GoldenFrame;
}

/**
 * Play a script on a ROM, one traced frame at a time: lazily, so a caller
 * looking for the first difference stops at it.
 */
export function* playRally(rom: Uint8Array, script: InputScript): Generator<PlayedFrame> {
  const machine = new Machine(rom);
  for (let i = 0; i < script.settleFrames; i += 1) machine.runFrame();
  for (const [index, swcha] of expandScript(script).entries()) {
    const frame = machine.runFrame({ swcha, trace: true });
    yield { frame, golden: toGoldenFrame(index, swcha, SWCHB_IDLE, frame) };
  }
}
