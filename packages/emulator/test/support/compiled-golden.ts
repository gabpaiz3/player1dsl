import { existsSync, readFileSync } from 'node:fs';
import { type BuildResult, build, check } from '@player1dsl/compiler';
import { parse } from '@player1dsl/parser';
import {
  expandInputs,
  type FrameResult,
  type GoldenFrame,
  type InputScript,
  Machine,
  SWCHB_IDLE,
  serialiseGolden,
  toGoldenFrame,
} from '../../src/index.ts';

/**
 * A golden recorded from the COMPILER'S OWN ROM: what it is and how it is
 * recorded, in one place, so the generator (`tools/golden.ts`) and the tests
 * cannot drift into recording one thing and checking another.
 *
 * There are two, rally's (`rally-golden.ts`) and frog-crossing's
 * (`frog-golden.ts`). Each says there what made its output worth keeping.
 */
export interface CompiledGolden {
  readonly name: string;
  /** Repository-relative: the `.p1`, the committed input script and the trace. */
  readonly source: string;
  readonly input: string;
  readonly trace: string;
  /** The one flag of `npm run golden` that replaces the trace. */
  readonly flag: string;
  /**
   * The tests a recording rests on, run before the trace is replaced. The
   * comparison with the golden is not among them, being the thing about to change.
   */
  readonly restsOn: readonly string[];
  /**
   * The header's lines for what the recorded picture was held to. They follow "It
   * was recorded after the", and go on to "behaviour tests passed". A test made on
   * another game's picture is said to be that.
   */
  readonly heldTo: readonly string[];
}

const root = new URL('../../../../', import.meta.url);

export const readRepo = (path: string): string => readFileSync(new URL(path, root), 'utf8');

export const scriptOf = (golden: CompiledGolden): InputScript =>
  JSON.parse(readRepo(golden.input)) as InputScript;

/** The ROM the compiler makes of the example today, and the assembly it came from. */
export const compileExample = (golden: CompiledGolden): BuildResult =>
  build(check(parse(readRepo(golden.source), golden.source)));

export interface PlayedFrame {
  readonly frame: FrameResult;
  readonly golden: GoldenFrame;
}

/**
 * Play a script on a ROM, buttons and all, one traced frame at a time: lazily, so
 * a caller looking for the first difference stops at it.
 */
export function* playScript(rom: Uint8Array, script: InputScript): Generator<PlayedFrame> {
  const machine = new Machine(rom);
  for (let i = 0; i < script.settleFrames; i += 1) machine.runFrame();
  for (const [index, input] of expandInputs(script).entries()) {
    const frame = machine.runFrame({ ...input, trace: true });
    yield { frame, golden: toGoldenFrame(index, input.swcha, SWCHB_IDLE, frame, input) };
  }
}

/** The frames a recording made today would hold. */
export const framesOf = (golden: CompiledGolden): GoldenFrame[] =>
  [...playScript(compileExample(golden).rom, scriptOf(golden))].map((f) => f.golden);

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

/**
 * Everything from the first frame on: what a trace records, without what it says of
 * it. Null when it has no frame: a file emptied or cut short records nothing.
 */
export const bodyOf = (text: string): string | null => {
  const at = text.indexOf(BODY);
  return at < 0 ? null : text.slice(at);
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
export function traceText(
  golden: CompiledGolden,
  frames: readonly GoldenFrame[],
  committed: string | null,
  review?: string,
): string {
  if (review !== undefined && !/^\s*[^\s-].*$/.test(review)) {
    throw new Error('name the review on one line: who looked, when, at what');
  }
  const serialised = serialiseGolden(frames, {
    rom: `${golden.source}, as the COMPILER builds it`,
    input: golden.input,
    frames: frames.length,
    settleFrames: scriptOf(golden).settleFrames,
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
    `# regenerate: npm run golden -- ${golden.flag}, after reading docs/testing.md, "Goldens"`,
    '#',
    "# NOT INDEPENDENT EVIDENCE. This is the compiler's own output, so matching it",
    '# means only that the compiler still does what it did. It was recorded after the',
    ...golden.heldTo.map((line) => `# ${line}`),
    reviewLine,
    '# tank-arena.trace is different: that one records a hand-written ROM.',
  ];
  return serialised.replace(REGENERATE, () => `${provenance.join('\n')}\n`);
}
