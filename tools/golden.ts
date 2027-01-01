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
  expandInputs,
  type GoldenFrame,
  type InputScript,
  Machine,
  parseGolden,
  SWCHB_IDLE,
  serialiseGolden,
  toGoldenFrame,
} from '../packages/emulator/src/index.ts';
import {
  bodyOf,
  compileRally,
  missingFiles,
  playRally,
  RALLY_RESTS_ON,
  rallyScript,
  rallyTraceText,
} from '../packages/emulator/test/support/rally-golden.ts';
import { argValue, names, repeatedFlag, unknownArg } from './args.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const TANK_SOURCE = 'examples/tank-arena/reference/tank-arena.asm';
const TANK_INPUT = 'tests/goldens/tank-arena.input.json';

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
  gate: RALLY_RESTS_ON,
  runGate: runVitest as (paths: readonly string[]) => GateReport,
} as const;

export interface GoldenOptions {
  readonly argv: readonly string[];
  /** Where the two traces are read and written. The repository's by default. */
  readonly dir?: string;
  /** The tests a rally recording rests on, repository-relative. */
  readonly gate?: readonly string[];
  readonly runGate?: (paths: readonly string[]) => GateReport;
  /** Rally's frames, if the caller has them already. */
  readonly rallyFrames?: readonly GoldenFrame[];
  readonly log?: (line: string) => void;
  readonly error?: (line: string) => void;
}

/** A trace's text, keeping what is committed while it records the same frames. */
function keepCommitted(fresh: string, committed: string | null): string {
  return committed !== null && bodyOf(committed) === bodyOf(fresh) ? committed : fresh;
}

const readIfThere = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8') : null);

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
    gate = GOLDEN_DEFAULTS.gate,
    runGate = GOLDEN_DEFAULTS.runGate,
    log = console.log,
    error = console.error,
  } = options;
  const rallyPath = join(dir, 'rally.trace');
  const record = argv.includes('--record-rally');
  const review = argValue(argv, '--stella-review');
  const refuse = (...why: string[]): number => {
    error([`REFUSED to replace ${rallyPath}`, ...why].join('\n'));
    return 1;
  };

  // The arguments first, before minutes of work. One it does not know is
  // refused rather than ignored: `--record-rally=yes` would have checked and
  // not recorded. An empty directory would be the current one, wherever that is.
  const unknown = unknownArg(argv, ['--record-rally'], ['--golden-dir', '--stella-review']);
  if (unknown !== null) {
    error(
      `REFUSED: unknown argument ${unknown}; expected --record-rally, --golden-dir <dir> ` +
        'and --stella-review "who, when, what"',
    );
    return 1;
  }
  const twice = repeatedFlag(argv, ['--record-rally'], ['--golden-dir', '--stella-review']);
  if (twice !== null) {
    error(`REFUSED: ${twice} is given twice.`);
    return 1;
  }
  if (dirArg !== undefined && !names(dirArg)) {
    error('REFUSED: --golden-dir needs a directory after it.');
    return 1;
  }
  // Unchecked, `--stella-review --record-rally` took the flag as the review, and
  // `--stella-review=` an empty one: tank-arena's trace was written, then the
  // run crashed.
  if (review !== undefined && !names(review)) {
    error('REFUSED: --stella-review needs the review after it: "who, when, what".');
    return 1;
  }
  if (review !== undefined && !record) {
    return refuse('--stella-review names a review in a recording, so it needs --record-rally too.');
  }

  // tank-arena's, from the hand-written reference. Nothing a compiler does can
  // change it, so it is simply written.
  const tankScript = JSON.parse(readFileSync(`${root}${TANK_INPUT}`, 'utf8')) as InputScript;
  const { rom } = assemble(`${root}${TANK_SOURCE}`, { includeDirs: [`${root}kernels/include`] });
  const machine = new Machine(rom);
  // Frame 0 is cut short by reset code and frame 1 begins with VBLANK never
  // having been set, so its blanked lines misclassify as visible. Frame 2 on is
  // steady state -- the same reason frame-timing.test.ts discards two.
  for (let i = 0; i < tankScript.settleFrames; i += 1) machine.runFrame();
  const tankFrames = expandInputs(tankScript).map((input, index) =>
    toGoldenFrame(
      index,
      input.swcha,
      SWCHB_IDLE,
      machine.runFrame({ ...input, trace: true }),
      input,
    ),
  );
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

  // Rally's, from the compiler. Only ever checked, unless asked and allowed.
  const rallyFrames =
    options.rallyFrames ?? [...playRally(compileRally().rom, rallyScript())].map((f) => f.golden);
  const self = compareGolden(rallyFrames, rallyFrames);
  if (self.length > 0) throw new Error(`rally fails against itself: ${self[0]?.detail}`);

  const committed = readIfThere(rallyPath);
  const recorded = rallyTraceText(rallyFrames, committed, review);
  if (committed === recorded) {
    log(`${rallyPath}: unchanged`);
    return 0;
  }

  if (!record) {
    if (committed === null) return refuse('It does not exist.');
    const found = compareGolden(parseGolden(committed), rallyFrames);
    const [first] = found;
    if (!first) {
      log(`${rallyPath}: equivalent, so left as it is. What differs is only what the`);
      log('comparison allows (SPEC 11.1): the line of a write in vertical sync or blank;');
      log('what a strobe was left holding; and the clock of a write, except a strobe that');
      log('places an object, so long as PF0-PF2, GRP0, GRP1 and ENABL still beat their');
      log('deadlines and HMOVE and RSYNC stay in horizontal blank.');
      return 0;
    }
    return refuse(
      `The compiler no longer does what it recorded. First of ${found.length}:`,
      `  [frame ${first.frame}] ${first.kind}: ${first.detail}`,
      'Find out why before anything else. If the change is intended, read docs/testing.md,',
      '"Goldens", and then: npm run golden -- --record-rally',
    );
  }

  const missing = missingFiles(gate);
  if (missing.length > 0) return refuse(`A test it rests on is gone: ${missing.join(', ')}`);
  const verdict = gateVerdict(runGate(gate), gate);
  if (verdict !== null) {
    return refuse(
      `The tests it rests on did not all run and pass, so it is not worth keeping: ${verdict}`,
    );
  }

  writeFileSync(rallyPath, recorded, 'utf8');
  log(`wrote ${rallyPath}: ${rallyFrames.length} frames`);
  if (recorded.includes('NOT YET REVIEWED')) {
    log('Its header says the picture is NOT YET REVIEWED. Look at it in Stella, then');
    log('npm run golden -- --record-rally --stella-review "who, when, what"');
  }
  return 0;
}
