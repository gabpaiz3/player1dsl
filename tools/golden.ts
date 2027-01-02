/**
 * What `npm run golden` does, as a function, so that a test can run it against a
 * temporary directory and watch each of its refusals happen. `gen-golden.ts`
 * says what it is for; this is how.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assemble } from '../packages/assembler/src/index.ts';
import {
  compareGolden,
  type GoldenFrame,
  type GoldenMismatch,
  type InputScript,
  parseGolden,
  serialiseGolden,
} from '../packages/emulator/src/index.ts';
import {
  bodyOf,
  type CompiledGolden,
  framesOf,
  missingFiles,
  playScript,
  traceText,
} from '../packages/emulator/test/support/compiled-golden.ts';
import { FROG_CROSSING } from '../packages/emulator/test/support/frog-golden.ts';
import { RALLY } from '../packages/emulator/test/support/rally-golden.ts';
import { argValue, names, repeatedFlag, unknownArg } from './args.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const TANK_SOURCE = 'examples/tank-arena/reference/tank-arena.asm';
const TANK_INPUT = 'tests/goldens/tank-arena.input.json';

/** The goldens recorded from the compiler, each replaced only under its own flag. */
const COMPILED: readonly CompiledGolden[] = [RALLY, FROG_CROSSING];
const RECORDS = COMPILED.map((golden) => golden.flag);
const VALUED = ['--golden-dir', '--stella-review'];

/** What vitest's JSON reporter says of a run, and how the process ended. */
export interface GateReport {
  /** The vitest process's exit status, or null when it did not exit normally. */
  readonly exitStatus: number | null;
  readonly success: boolean;
  readonly numFailedTestSuites: number;
  readonly numTotalTests: number;
  readonly numPassedTests: number;
  readonly testResults: readonly {
    readonly name: string;
    readonly status: string;
    readonly message?: string;
    readonly assertionResults: readonly { readonly fullName: string; readonly status: string }[];
  }[];
}

/**
 * Why a gate run does not count, or null when it does.
 *
 * Each check below has let a bad run through on its own, so none stands in for
 * another:
 *   - per-test statuses miss a FILE that failed outside any test: one that
 *     throws at import, an `afterAll` that throws, a file with no tests. Rally's
 *     coverage test builds its frames at module scope, so a compiler that tears a
 *     paddle fails exactly that way. Vitest then reports "81 passed" beside
 *     "1 failed" file, and a recording was made past it;
 *   - the exit status misses a test skipped, marked todo or filtered out: vitest
 *     calls "4 passed | 2 skipped" a success and exits 0. A recording was made
 *     past that too, with a compiler that never set a debounce.
 * So: the process exited 0, the report says it succeeded, every gating file
 * appears in it and passed as a file, and every test in it ran and passed.
 */
export function gateVerdict(report: GateReport, paths: readonly string[]): string | null {
  const normal = (path: string) => path.replaceAll('\\', '/').toLowerCase();
  const problems: string[] = [];
  if (report.exitStatus !== 0) problems.push(`vitest exited ${report.exitStatus}`);
  if (!report.success || report.numFailedTestSuites !== 0) {
    problems.push(`vitest counts ${report.numFailedTestSuites} failed suites`);
  }
  for (const path of paths) {
    const file = report.testResults.find((f) => normal(f.name).endsWith(normal(path)));
    if (!file) problems.push(`${path} ran no tests at all`);
    else if (file.status !== 'passed') {
      const why = (file.message ?? '').split('\n')[0];
      problems.push(`${path} ${file.status}${why ? `: ${why}` : ''}`);
    }
  }
  for (const file of report.testResults) {
    for (const test of file.assertionResults) {
      if (test.status !== 'passed') problems.push(`${test.status}: ${test.fullName}`);
    }
  }
  if (report.numTotalTests === 0 || report.numPassedTests !== report.numTotalTests) {
    problems.push(`${report.numPassedTests} of ${report.numTotalTests} tests passed`);
  }
  return problems.length === 0
    ? null
    : `not everything ran and passed:\n  ${problems.join('\n  ')}`;
}

export interface VitestOptions {
  /** Arguments after the file filters. */
  readonly extra?: readonly string[];
  /** The directory vitest runs in, and finds its config from. The repository by default. */
  readonly cwd?: string;
  /**
   * Keep vitest's own output off the caller's. By default it is kept off when the
   * caller is itself a vitest run, where a nested "FAIL" would read as the outer
   * run's own.
   */
  readonly quiet?: boolean;
}

/** Run test files through vitest and read back its JSON report and exit status. */
export function runVitest(paths: readonly string[], options: VitestOptions = {}): GateReport {
  const { extra = [], cwd = root, quiet = process.env.VITEST !== undefined } = options;
  const scratch = mkdtempSync(join(tmpdir(), 'p1-gate-'));
  const out = join(scratch, 'report.json');
  try {
    const run = spawnSync(
      process.execPath,
      [
        `${root}node_modules/vitest/vitest.mjs`,
        'run',
        ...paths,
        ...extra,
        '--reporter=default',
        '--reporter=json',
        `--outputFile.json=${out}`,
      ],
      { cwd, stdio: quiet ? 'pipe' : 'inherit' },
    );
    const nothing = {
      success: false,
      numFailedTestSuites: 0,
      numTotalTests: 0,
      numPassedTests: 0,
      testResults: [],
    };
    const report = existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : nothing;
    return { ...report, exitStatus: run.status };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/**
 * What a run uses when it is not told otherwise, named so that a test can hold
 * it to the real thing: a default that always passed would be the one path a
 * real recording takes, and no injected runner would notice.
 */
export const GOLDEN_DEFAULTS = {
  dir: `${root}tests/goldens`,
  runGate: runVitest as (paths: readonly string[]) => GateReport,
} as const;

/** A game's frames, or what plays it for them, which can fail. */
type Frames = readonly GoldenFrame[] | (() => readonly GoldenFrame[]);

export interface GoldenOptions {
  readonly argv: readonly string[];
  /** Where the traces are read and written. The repository's by default. */
  readonly dir?: string;
  /**
   * The tests the recording asked for rests on, repository-relative. By default
   * that golden's own (`CompiledGolden.restsOn`).
   */
  readonly gate?: readonly string[];
  readonly runGate?: (paths: readonly string[]) => GateReport;
  /** Rally's frames, and frog-crossing's, if the caller has them already or makes them. */
  readonly rallyFrames?: Frames;
  readonly frogFrames?: Frames;
  /** What tank-arena's reference is played with: its committed script by default. */
  readonly tankScript?: InputScript;
  readonly log?: (line: string) => void;
  readonly error?: (line: string) => void;
}

/** A trace's text, keeping what is committed while it records the same frames. */
function keepCommitted(fresh: string, committed: string | null): string {
  return committed !== null && bodyOf(committed) === bodyOf(fresh) ? committed : fresh;
}

const readIfThere = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8') : null);

/** What checking or recording one golden needs, once the arguments have been read. */
interface Job {
  readonly golden: CompiledGolden;
  readonly frames: Frames;
  readonly dir: string;
  /** Replace the trace, if the gate passes, rather than only check it. */
  readonly record: boolean;
  readonly review: string | undefined;
  readonly gate: readonly string[];
  readonly runGate: (paths: readonly string[]) => GateReport;
  readonly log: (line: string) => void;
  readonly error: (line: string) => void;
}

/** The run's exit code for one golden, and what became of it, to be read after its name. */
interface Outcome {
  readonly code: 0 | 1;
  readonly became: string;
}

const messageOf = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause));
const firstLine = (text: string) => text.split('\n')[0] ?? '';

/** One golden from the compiler. Only ever checked, unless asked and allowed. */
function checkOrRecord(job: Job): Outcome {
  const { golden, record, gate, log } = job;
  const path = join(job.dir, `${golden.name}.trace`);
  const refuse = (became: string, ...why: string[]): Outcome => {
    job.error([`REFUSED to replace ${path}`, ...why].join('\n'));
    return { code: 1, became };
  };
  /** Said and counted, not thrown: one game that cannot be checked must not stop the other. */
  const uncheckable = (what: string, why: string): Outcome =>
    refuse(
      `could not be checked: ${what}: ${firstLine(why)}`,
      'It cannot be checked.',
      `${what}: ${why}`,
    );

  let frames: readonly GoldenFrame[];
  try {
    frames = typeof job.frames === 'function' ? job.frames() : job.frames;
  } catch (cause) {
    return uncheckable(`${golden.source}, played with ${golden.input}`, messageOf(cause));
  }

  // No frames would match an emptied trace, and call it unchanged.
  const [late] = compareGolden(frames, frames);
  if (late || frames.length === 0) {
    const why = `${golden.name} ${late ? `fails against itself: ${late.detail}` : 'plays no frames'}`;
    if (record) throw new Error(why);
    return uncheckable(golden.source, why);
  }

  const committed = readIfThere(path);
  const recorded = traceText(golden, frames, committed, record ? job.review : undefined);
  if (committed === recorded) {
    log(`${path}: unchanged`);
    return { code: 0, became: 'is unchanged' };
  }

  if (!record) {
    if (committed === null) return refuse('does not exist', 'It does not exist.');
    let found: readonly GoldenMismatch[];
    try {
      const kept = parseGolden(committed);
      if (kept.length === 0) return uncheckable(path, 'it holds no frames');
      found = compareGolden(kept, frames);
    } catch (cause) {
      return uncheckable(path, messageOf(cause));
    }
    const [first] = found;
    if (!first) {
      log(`${path}: equivalent, so left as it is. What differs is only what the`);
      log('comparison allows (SPEC 11.1): the line of a write in vertical sync or blank;');
      log('what a strobe was left holding; and the clock of a write, except a strobe that');
      log('places an object, so long as PF0-PF2, GRP0, GRP1 and ENABL still beat their');
      log('deadlines and HMOVE and RSYNC stay in horizontal blank.');
      return { code: 0, became: 'is equivalent' };
    }
    // What is pressed, and for how many frames (a mismatch on no frame), is the
    // script's to say. Nothing the compiler does can change either.
    const pressed = first.kind === 'input' || first.frame < 0;
    const where = `[frame ${first.frame}] ${first.kind}: ${first.detail}`;
    return refuse(
      `still differs: ${firstLine(where)}`,
      pressed
        ? `The trace or ${golden.input} has changed, not the compiler. First of ${found.length}; others may have another cause:`
        : `The compiler no longer does what it recorded. First of ${found.length}:`,
      `  ${where}`,
      'Find out why before anything else. If the change is intended, read docs/testing.md,',
      `"Goldens", and then: npm run golden -- ${golden.flag}`,
    );
  }

  const missing = missingFiles(gate);
  if (missing.length > 0) {
    return refuse('was NOT recorded', `A test it rests on is gone: ${missing.join(', ')}`);
  }
  const verdict = gateVerdict(job.runGate(gate), gate);
  if (verdict !== null) {
    return refuse(
      'was NOT recorded',
      `The tests it rests on did not all run and pass, so it is not worth keeping: ${verdict}`,
    );
  }

  writeFileSync(path, recorded, 'utf8');
  log(`wrote ${path}: ${frames.length} frames`);
  if (recorded.includes('NOT YET REVIEWED')) {
    log('Its header says the picture is NOT YET REVIEWED. Look at it in Stella, then');
    log(`npm run golden -- ${golden.flag} --stella-review "who, when, what"`);
  }
  return { code: 0, became: 'was recorded' };
}

/**
 * `npm run golden`. Returns the exit code. `--golden-dir <dir>` (or
 * `--golden-dir=<dir>`) reads and writes the traces somewhere else, which is how
 * the script itself is tested.
 */
export function runGolden(options: GoldenOptions): number {
  const dirArg = argValue(options.argv, '--golden-dir');
  const {
    argv,
    dir = dirArg ?? GOLDEN_DEFAULTS.dir,
    runGate = GOLDEN_DEFAULTS.runGate,
    log = console.log,
    error = console.error,
  } = options;
  const recording = COMPILED.filter((golden) => argv.includes(golden.flag));
  const review = argValue(argv, '--stella-review');
  const refuse = (why: string): number => {
    error(`REFUSED: ${why}`);
    return 1;
  };

  // The arguments first, before minutes of work. One it does not know is
  // refused rather than ignored: `--record-rally=yes` would have checked and
  // not recorded. An empty directory would be the current one, wherever that is.
  const unknown = unknownArg(argv, RECORDS, VALUED);
  if (unknown !== null) {
    return refuse(
      `unknown argument ${unknown}; expected ${RECORDS.join(', ')}, --golden-dir <dir> ` +
        'and --stella-review "who, when, what"',
    );
  }
  const twice = repeatedFlag(argv, RECORDS, VALUED);
  if (twice !== null) return refuse(`${twice} is given twice.`);
  if (dirArg !== undefined && !names(dirArg)) {
    return refuse('--golden-dir needs a directory after it.');
  }
  // Unchecked, `--stella-review --record-rally` took the flag as the review, and
  // `--stella-review=` an empty one: tank-arena's trace was written, then the
  // run crashed.
  if (review !== undefined && !names(review)) {
    return refuse('--stella-review needs the review after it: "who, when, what".');
  }
  // A review is of one picture, and each recording has its own reason to be made.
  if (recording.length > 1) {
    return refuse(`${RECORDS.join(' and ')} are both given. Record one golden a run.`);
  }
  if (review !== undefined && recording.length === 0) {
    return refuse(
      `--stella-review names a review in a recording, so it needs ${RECORDS.join(' or ')} too.`,
    );
  }

  // tank-arena's, from the hand-written reference. Nothing a compiler does can
  // change it, so it is simply written. Its two settle frames: frame 0 is cut
  // short by reset code and frame 1 begins with VBLANK never having been set, so
  // its blanked lines misclassify as visible. Frame 2 on is steady state -- the
  // same reason frame-timing.test.ts discards two.
  const tankScript =
    options.tankScript ?? (JSON.parse(readFileSync(`${root}${TANK_INPUT}`, 'utf8')) as InputScript);
  const { rom } = assemble(`${root}${TANK_SOURCE}`, { includeDirs: [`${root}kernels/include`] });
  const tankFrames = [...playScript(rom, tankScript)].map((f) => f.golden);
  if (tankFrames.length === 0) throw new Error(`${TANK_INPUT} plays no frames`);
  const tankPath = join(dir, 'tank-arena.trace');
  const tankText = serialiseGolden(tankFrames, {
    rom: TANK_SOURCE,
    input: TANK_INPUT,
    frames: tankFrames.length,
    settleFrames: tankScript.settleFrames,
  });
  writeFileSync(tankPath, keepCommitted(tankText, readIfThere(tankPath)), 'utf8');
  const records = tankFrames.reduce((n, f) => n + f.records.length, 0);
  log(`wrote ${tankPath}: ${tankFrames.length} frames, ${records} records`);

  // The compiler's. All are looked at, whatever becomes of one: a recording of one
  // does not say that the others still hold.
  const given = new Map([
    [RALLY, options.rallyFrames],
    [FROG_CROSSING, options.frogFrames],
  ]);
  const outcomes = COMPILED.map((golden) => ({
    golden,
    ...checkOrRecord({
      golden,
      frames: given.get(golden) ?? (() => framesOf(golden)),
      dir,
      record: recording.includes(golden),
      review,
      gate: options.gate ?? golden.restsOn,
      runGate,
      log,
      error,
    }),
  }));

  // A recording's gate prints hundreds of lines, before or after what was said of
  // the other golden. So when that one is why the run fails, it is the last line.
  const asked = outcomes.find(({ golden }) => recording.includes(golden));
  const others = outcomes.filter((outcome) => outcome !== asked && outcome.code !== 0);
  if (asked && others.length > 0) {
    const say = ({ golden, became }: (typeof outcomes)[number]) => `${golden.name}.trace ${became}`;
    error(`${say(asked)}, ${asked.code === 0 ? 'but' : 'and'} ${others.map(say).join('; ')}`);
  }
  return Math.max(...outcomes.map(({ code }) => code));
}
