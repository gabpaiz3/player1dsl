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
  expandScript,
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

const root = fileURLToPath(new URL('..', import.meta.url));
const TANK_SOURCE = 'examples/tank-arena/reference/tank-arena.asm';
const TANK_INPUT = 'tests/goldens/tank-arena.input.json';

/** What vitest's JSON reporter says of a run, as far as the gate reads it. */
export interface GateReport {
  readonly numTotalTests: number;
  readonly numPassedTests: number;
  readonly testResults: readonly {
    readonly name: string;
    readonly status: string;
    readonly assertionResults: readonly { readonly fullName: string; readonly status: string }[];
  }[];
}

/**
 * Why a gate run does not count, or null when it does.
 *
 * Passing is not enough. Vitest passes a run in which a test was skipped,
 * marked todo or filtered out, and reports it as "4 passed | 2 skipped" with an
 * exit code of 0. A recording was once made that way, past a compiler that never
 * set a debounce. So every test in every gating file has to have run and passed.
 */
export function gateVerdict(report: GateReport, paths: readonly string[]): string | null {
  const normal = (path: string) => path.replaceAll('\\', '/').toLowerCase();
  const ran = report.testResults.map((file) => normal(file.name));
  const absent = paths.filter((path) => !ran.some((name) => name.endsWith(normal(path))));
  if (absent.length > 0) return `these ran no tests at all: ${absent.join(', ')}`;
  const notPassed = report.testResults.flatMap((file) =>
    file.assertionResults
      .filter((test) => test.status !== 'passed')
      .map((test) => `${test.status}: ${test.fullName}`),
  );
  if (notPassed.length > 0) return `not every test ran and passed:\n  ${notPassed.join('\n  ')}`;
  if (report.numTotalTests === 0 || report.numPassedTests !== report.numTotalTests) {
    return `${report.numPassedTests} of ${report.numTotalTests} tests passed`;
  }
  return null;
}

/** Run test files through vitest and read back its JSON report. */
export function runVitest(paths: readonly string[], extra: readonly string[] = []): GateReport {
  const scratch = mkdtempSync(join(tmpdir(), 'p1-gate-'));
  const out = join(scratch, 'report.json');
  try {
    spawnSync(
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
      { cwd: root, stdio: 'inherit' },
    );
    if (!existsSync(out)) return { numTotalTests: 0, numPassedTests: 0, testResults: [] };
    return JSON.parse(readFileSync(out, 'utf8')) as GateReport;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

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

/** `npm run golden`. Returns the exit code. */
export function runGolden(options: GoldenOptions): number {
  const {
    argv,
    dir = `${root}tests/goldens`,
    gate = RALLY_RESTS_ON,
    runGate = runVitest,
    log = console.log,
    error = console.error,
  } = options;

  // tank-arena's, from the hand-written reference. Nothing a compiler does can
  // change it, so it is simply written.
  const tankScript = JSON.parse(readFileSync(`${root}${TANK_INPUT}`, 'utf8')) as InputScript;
  const { rom } = assemble(`${root}${TANK_SOURCE}`, { includeDirs: [`${root}kernels/include`] });
  const machine = new Machine(rom);
  // Frame 0 is cut short by reset code and frame 1 begins with VBLANK never
  // having been set, so its blanked lines misclassify as visible. Frame 2 on is
  // steady state -- the same reason frame-timing.test.ts discards two.
  for (let i = 0; i < tankScript.settleFrames; i += 1) machine.runFrame();
  const tankFrames = expandScript(tankScript).map((swcha, index) =>
    toGoldenFrame(index, swcha, SWCHB_IDLE, machine.runFrame({ swcha, trace: true })),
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

  const rallyPath = join(dir, 'rally.trace');
  const committed = readIfThere(rallyPath);
  const record = argv.includes('--record-rally');
  const reviewAt = argv.indexOf('--stella-review');
  const review = reviewAt < 0 ? undefined : (argv[reviewAt + 1] ?? '');

  const refuse = (...why: string[]): number => {
    error([`REFUSED to replace ${rallyPath}`, ...why].join('\n'));
    return 1;
  };

  if (review !== undefined && !record) {
    return refuse('--stella-review names a review in a recording, so it needs --record-rally too.');
  }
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
      log('comparison allows: the clock of a write in horizontal blank, the line of one in');
      log('vertical blank, the pixel of a visible write that still beats its deadline, and');
      log('what a strobe was left holding.');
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
