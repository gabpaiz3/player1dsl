import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  type GateReport,
  type GoldenOptions,
  gateVerdict,
  runGolden,
  runVitest,
} from '../../../tools/golden.ts';
import type { GoldenFrame } from '../src/index.ts';
import { compileRally, playRally, RALLY_RESTS_ON, rallyScript } from './support/rally-golden.ts';

/**
 * `npm run golden` itself, run against copies of the committed traces in a
 * temporary directory. Each refusal is a guard a person relies on without seeing
 * it work, and a review once switched three of them off with the suite staying
 * green. So each one is driven here, through the same function the script calls.
 *
 * The gate's test run is replaced by a report written here: the real one takes
 * half a minute and is exercised in `the gate's verdict` below.
 */

const frames: readonly GoldenFrame[] = [...playRally(compileRally().rom, rallyScript())].map(
  (f) => f.golden,
);
/** The same frames with one visible write gone from the first: not equivalent. */
const changed: readonly GoldenFrame[] = frames.map((frame, i) =>
  i === 0 ? { ...frame, records: frame.records.filter((r, j) => j !== 30 || r.line < 40) } : frame,
);

const passing = (paths: readonly string[]): GateReport => ({
  numTotalTests: paths.length,
  numPassedTests: paths.length,
  testResults: paths.map((name) => ({
    name: `/repo/${name}`,
    status: 'passed',
    assertionResults: [{ fullName: `${name} works`, status: 'passed' }],
  })),
});

let dir = '';
let gateRuns = 0;
let said: string[] = [];
const committed = (name: string) => readFileSync(`tests/goldens/${name}`, 'utf8');
const inDir = (name: string) => readFileSync(join(dir, name), 'utf8');

function run(argv: readonly string[], over: Partial<GoldenOptions> = {}): number {
  return runGolden({
    argv,
    dir,
    rallyFrames: frames,
    runGate: (paths) => {
      gateRuns += 1;
      return passing(paths);
    },
    log: (line) => said.push(line),
    error: (line) => said.push(line),
    ...over,
  });
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'p1-golden-'));
  for (const name of ['tank-arena.trace', 'rally.trace']) {
    copyFileSync(`tests/goldens/${name}`, join(dir, name));
  }
  gateRuns = 0;
  said = [];
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe('npm run golden', { timeout: 30_000 }, () => {
  it('leaves both committed traces byte for byte, and passes', () => {
    expect(run([])).toBe(0);
    expect(inDir('tank-arena.trace')).toBe(committed('tank-arena.trace'));
    expect(inDir('rally.trace')).toBe(committed('rally.trace'));
    expect(said.join('\n')).toContain('unchanged');
  });

  it('refuses a change it is not asked to record, and touches nothing', () => {
    expect(run([], { rallyFrames: changed })).toBe(1);
    expect(inDir('rally.trace')).toBe(committed('rally.trace'));
    expect(said.join('\n')).toMatch(/REFUSED[\s\S]*no longer does what it recorded/);
  });

  it('leaves alone a change the comparison allows, and passes', () => {
    // What CXCLR was left holding, in the first frame: compared by nobody.
    const text = committed('rally.trace').replace(/ CXCLR \$01/, ' CXCLR $00');
    expect(text).not.toBe(committed('rally.trace'));
    writeFileSync(join(dir, 'rally.trace'), text);
    expect(run([])).toBe(0);
    expect(inDir('rally.trace')).toBe(text);
    expect(said.join('\n')).toContain('equivalent, so left as it is');
  });

  it('refuses a review named outside a recording', () => {
    expect(run(['--stella-review', 'six captures'])).toBe(1);
    expect(inDir('rally.trace')).toBe(committed('rally.trace'));
    expect(said.join('\n')).toContain('needs --record-rally');
  });

  it('refuses to record past a gating test that is gone, without running the rest', () => {
    const gate = [...RALLY_RESTS_ON, 'packages/emulator/test/rally-rules-renamed.test.ts'];
    expect(run(['--record-rally'], { rallyFrames: changed, gate })).toBe(1);
    expect(gateRuns).toBe(0);
    expect(inDir('rally.trace')).toBe(committed('rally.trace'));
    expect(said.join('\n')).toContain('rally-rules-renamed');
  });

  it('refuses to record past a gate that skipped a test', () => {
    const skipped = (paths: readonly string[]): GateReport => {
      const report = passing(paths);
      const [first, ...rest] = report.testResults;
      if (!first) throw new Error('no gate');
      return {
        ...report,
        numPassedTests: report.numPassedTests - 1,
        testResults: [
          { ...first, assertionResults: [{ fullName: 'a skipped one', status: 'skipped' }] },
          ...rest,
        ],
      };
    };
    expect(run(['--record-rally'], { rallyFrames: changed, runGate: skipped })).toBe(1);
    expect(inDir('rally.trace')).toBe(committed('rally.trace'));
    expect(said.join('\n')).toContain('skipped: a skipped one');
  });

  it('records past a gate that passed, and says nobody has looked at the picture', () => {
    expect(run(['--record-rally'], { rallyFrames: changed })).toBe(0);
    expect(gateRuns).toBe(1);
    const written = inDir('rally.trace');
    expect(written).not.toBe(committed('rally.trace'));
    expect(written).toContain('NOT YET REVIEWED');
    expect(written).not.toContain('Equality is asserted on (line, register, value)');
  });
});

/**
 * Real vitest runs, small ones, so that what the verdict reads is what vitest
 * writes. `-t` filters the rest of a file out, which vitest reports as skipped.
 */
describe("the gate's verdict", { timeout: 60_000 }, () => {
  const file = 'packages/emulator/test/rally-recording.test.ts';

  it('passes a run in which every test ran and passed', () => {
    const report = runVitest([file]);
    expect(report.numTotalTests).toBeGreaterThan(5);
    expect(gateVerdict(report, [file])).toBeNull();
  });

  it('refuses a run that passed with tests filtered out', () => {
    const report = runVitest([file], ['-t', 'refuses']);
    expect(report.numPassedTests).toBeGreaterThan(0);
    expect(gateVerdict(report, [file])).toMatch(/not every test ran and passed[\s\S]*skipped/);
  });

  it('refuses a file that ran nothing, and a report with nothing in it', () => {
    expect(gateVerdict(passing([file]), [file, 'packages/x.test.ts'])).toMatch(/packages\/x/);
    expect(gateVerdict(passing([]), [])).toMatch(/0 of 0/);
  });

  it.each(['todo', 'pending', 'failed'])('refuses a test that is %s', (status) => {
    const report = passing([file]);
    const [one] = report.testResults;
    if (!one) throw new Error('no file');
    const marked = {
      ...report,
      testResults: [{ ...one, assertionResults: [{ fullName: 'it', status }] }],
    };
    expect(gateVerdict(marked, [file])).toContain(`${status}: it`);
  });
});
