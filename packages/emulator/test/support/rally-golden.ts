import { existsSync, readFileSync } from 'node:fs';
import { build, check } from '@player1dsl/compiler';
import { parse } from '@player1dsl/parser';
import {
  expandScript,
  type FrameResult,
  type GoldenFrame,
  type InputScript,
  Machine,
  SWCHB_IDLE,
  serialiseGolden,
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
 *   - the whole picture, HUD included, against an interpreter of the source that
 *     shares no code with the compiler (`playtest-rally-soak.test.ts`);
 *   - the picture, reviewed by hand in Stella (phase E, #24).
 *
 * All but the last run again before the generator will replace the file. Nothing
 * can run the last, so a new recording says it has not happened.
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

/**
 * The tests a recording rests on, run before the trace is replaced. The
 * comparison with the golden is not among them, being the thing about to change.
 *
 * The soak is here for the HUD. The others read the digits only far enough to
 * know which digit they are, so a digit in the wrong colour or the wrong place
 * was accepted until 2026-12-19.
 */
export const RALLY_RESTS_ON: readonly string[] = [
  'packages/emulator/test/rally-field-reference.test.ts',
  'packages/emulator/test/rally-field-emitted.test.ts',
  'packages/emulator/test/rally-behaviour.test.ts',
  'packages/emulator/test/rally-rules.test.ts',
  'packages/emulator/test/rally-golden-coverage.test.ts',
  'packages/playtest/test/playtest-rally-soak.test.ts',
];

/**
 * The paths that are not there. Vitest ignores a file filter that matches
 * nothing as long as another one matches, so without this a renamed test would
 * drop out of the gate and the gate would still pass.
 */
export const missingFiles = (paths: readonly string[]): string[] =>
  paths.filter((path) => !existsSync(new URL(path, root)));

const REGENERATE = '# regenerate: npm run golden\n';
const BODY = '\nframe 0 ';
/** Where a header says whether anybody has looked at the picture. */
const REVIEW_LINE = /^# behaviour tests passed.*$/m;
const NOT_REVIEWED = '# behaviour tests passed, but the picture is NOT YET REVIEWED in Stella.';

/** Everything from the first frame on: what a trace records, without what it says of it. */
export const bodyOf = (text: string): string => {
  const at = text.indexOf(BODY);
  if (at < 0) throw new Error('the golden has no first frame');
  return text.slice(at);
};

/**
 * The trace's text for these frames.
 *
 * While the frames are the ones already committed, the committed text is kept
 * whole, header and all: what it says still describes them, and a comment that
 * was reworded since (the equality line, 2026-12-20) must not count as a change.
 * A named review replaces the one sentence about Stella and nothing else.
 *
 * New frames get today's header. What it says of the Stella review is never
 * assumed: nobody has seen them, so it says so until a review is named.
 */
export function rallyTraceText(
  frames: readonly GoldenFrame[],
  committed: string | null,
  review?: string,
): string {
  if (review !== undefined && !/^\s*[^\s-].*$/.test(review)) {
    throw new Error('name the review on one line: who looked, when, at what');
  }
  const serialised = serialiseGolden(frames, {
    rom: `${RALLY_SOURCE}, as the COMPILER builds it`,
    input: RALLY_INPUT,
    frames: frames.length,
    settleFrames: rallyScript().settleFrames,
  });
  if (!serialised.includes(REGENERATE)) throw new Error('the golden header has changed shape');

  const reviewLine =
    review === undefined
      ? NOT_REVIEWED
      : `# behaviour tests passed, and the picture was reviewed in Stella: ${review.trim()}`;
  if (committed !== null && bodyOf(committed) === bodyOf(serialised)) {
    if (review === undefined) return committed;
    if (!REVIEW_LINE.test(committed)) throw new Error('the committed header names no review');
    return committed.replace(REVIEW_LINE, () => reviewLine);
  }
  const provenance = [
    '# regenerate: npm run golden -- --record-rally, after reading docs/testing.md, "Goldens"',
    '#',
    "# NOT INDEPENDENT EVIDENCE. This is the compiler's own output, so matching it",
    '# means only that the compiler still does what it did. It was recorded after the',
    '# field band matched the hand-written examples/rally/reference/field.asm, the',
    reviewLine,
    '# tank-arena.trace is different: that one records a hand-written ROM.',
  ];
  return serialised.replace(REGENERATE, () => `${provenance.join('\n')}\n`);
}
