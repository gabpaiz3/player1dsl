import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  type GateReport,
  GOLDEN_DEFAULTS,
  type GoldenOptions,
  gateVerdict,
  runGolden,
  runVitest,
} from '../../../tools/golden.ts';
import { expandInputs, type GoldenFrame, parseGolden } from '../src/index.ts';
import { framesOf, scriptOf } from './support/compiled-golden.ts';
import { FROG_CROSSING } from './support/frog-golden.ts';
import {
  compileRally,
  playRally,
  RALLY,
  RALLY_RESTS_ON,
  rallyScript,
} from './support/rally-golden.ts';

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
const frogFrames: readonly GoldenFrame[] = framesOf(FROG_CROSSING);
/** The same, for frog-crossing. */
const frogChanged: readonly GoldenFrame[] = frogFrames.map((frame, i) =>
  i === 0 ? { ...frame, records: frame.records.slice(0, -1) } : frame,
);

const passing = (paths: readonly string[]): GateReport => ({
  exitStatus: 0,
  success: true,
  numFailedTestSuites: 0,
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
    frogFrames,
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
  for (const name of ['tank-arena.trace', 'rally.trace', 'frog-crossing.trace']) {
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
    // By name: either golden's line alone would pass for the other's.
    for (const name of ['rally.trace', 'frog-crossing.trace']) {
      expect(said).toContain(`${join(dir, name)}: unchanged`);
    }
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

  it.each([[['--golden-dir']], [['--golden-dir', '--record-rally']], [['--golden-dir=']]])(
    'refuses %j, which names no directory',
    (argv) => {
      // In an empty working directory, because a directory of '' is the current
      // one: a run that got past the refusal wrote tank-arena.trace there.
      const home = process.cwd();
      const empty = mkdtempSync(join(tmpdir(), 'p1-golden-cwd-'));
      process.chdir(empty);
      let code: number;
      let left: string[];
      // The removal sits in the `finally`: after it, a throw from runGolden left
      // the directory behind in the system's temp folder.
      try {
        code = runGolden({ argv, log: (l) => said.push(l), error: (l) => said.push(l) });
      } finally {
        process.chdir(home);
        left = readdirSync(empty);
        rmSync(empty, { recursive: true, force: true });
      }
      expect(left).toEqual([]);
      expect(code).toBe(1);
      expect(said.join('\n')).toContain('--golden-dir needs a directory');
      // Refused before any work: tank-arena's trace is the first thing written.
      expect(said.join('\n')).not.toMatch(/wrote .*tank-arena\.trace/);
    },
  );

  // `--golden-dir=x` was not read at all, and the run fell back to tests/goldens.
  it('reads --golden-dir=<dir> as --golden-dir <dir>', () => {
    const log = (l: string) => said.push(l);
    expect(runGolden({ argv: [`--golden-dir=${dir}`], rallyFrames: frames, log, error: log })).toBe(
      0,
    );
    expect(said.join('\n')).toContain(`wrote ${join(dir, 'tank-arena.trace')}`);
    expect(said.join('\n')).toContain(`${join(dir, 'rally.trace')}: unchanged`);
  });

  // Ignored, `--record-rally=yes` checked and did not record, saying nothing.
  it.each([[['--record-rally=yes']], [['--golden-dirr', 'x']], [['--record']]])(
    'refuses %j, an argument it does not know, before any work',
    (argv) => {
      unlinkSync(join(dir, 'tank-arena.trace'));
      expect(run(argv)).toBe(1);
      expect(existsSync(join(dir, 'tank-arena.trace'))).toBe(false);
      expect(said.join('\n')).toContain(`unknown argument ${argv[0]}`);
    },
  );

  // Read once each, `--golden-dir d1 --golden-dir=d2` used d1 and the other
  // order used the second. D1 and D2 stand for two empty directories.
  it.each([
    [['--golden-dir', 'D1', '--golden-dir=D2'], '--golden-dir'],
    [['--golden-dir=D1', '--golden-dir', 'D2'], '--golden-dir'],
    [['--golden-dir', 'D1', '--record-rally', '--record-rally'], '--record-rally'],
    [
      ['--golden-dir', 'D1', '--record-rally', '--stella-review', 'a', '--stella-review=b'],
      '--stella-review',
    ],
  ])('refuses %j, a flag given twice, and writes to neither directory', (given, flag) => {
    const [d1, d2] = [join(dir, 'd1'), join(dir, 'd2')];
    mkdirSync(d1);
    mkdirSync(d2);
    const argv = given.map((arg) => arg.replace('D1', d1).replace('D2', d2));
    const log = (l: string) => said.push(l);
    const code = runGolden({ argv, rallyFrames: frames, log, error: log });
    expect([readdirSync(d1), readdirSync(d2)]).toEqual([[], []]);
    expect(code).toBe(1);
    expect(said.join('\n')).toContain(`${flag} is given twice`);
  });

  // `--stella-review --record-rally` took the flag as the review text, wrote
  // tank-arena's trace, and crashed; `--stella-review=` did the same.
  it.each([
    [['--stella-review', '--record-rally']],
    [['--record-rally', '--stella-review=']],
    [['--record-rally', '--stella-review']],
  ])('refuses %j, which names no review, before any work', (given) => {
    const target = join(dir, 'target');
    mkdirSync(target);
    const argv = ['--golden-dir', target, ...given];
    const log = (l: string) => said.push(l);
    let code: number | Error;
    try {
      code = runGolden({ argv, rallyFrames: changed, log, error: log });
    } catch (error) {
      code = error as Error;
    }
    expect(readdirSync(target)).toEqual([]);
    expect(code).toBe(1);
    expect(said.join('\n')).toContain('--stella-review needs the review after it');
  });

  it('reads --stella-review=<text> as --stella-review <text>', () => {
    expect(run(['--stella-review=six captures'])).toBe(1);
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
    expect(said.join('\n')).toContain('NOT YET REVIEWED');
    expect(said.join('\n')).toContain('--record-rally --stella-review "who, when, what"');
  });

  /** Without its own refusal it would reach `parseGolden(null)` and crash instead. */
  it('refuses, rather than crashing, when there is no trace to check', () => {
    unlinkSync(join(dir, 'rally.trace'));
    expect(run([])).toBe(1);
    expect(said.join('\n')).toMatch(/REFUSED[\s\S]*It does not exist/);
  });

  it('will not record frames that fail against themselves', () => {
    // PF0 is read at a fixed pixel, so a write to it at pixel 150 is late on any line.
    const [first, ...rest] = frames;
    if (!first) throw new Error('no frames');
    const pf0 = { line: 100, endLine: 100, register: 0x0d, value: 0, pixel: 150 };
    const late = [{ ...first, records: [...first.records, pf0] }, ...rest];
    expect(() => run(['--record-rally'], { rallyFrames: late })).toThrow(/fails against itself/);
    expect(inDir('rally.trace')).toBe(committed('rally.trace'));
  });
});

/**
 * A script with no frames and a trace that was emptied are alike, and the run used to
 * call them unchanged and exit 0.
 */
describe('npm run golden, for a game that plays no frames', { timeout: 30_000 }, () => {
  it.each([
    ['rally', { rallyFrames: [] }],
    ['frog-crossing', { frogFrames: [] }],
  ])('never takes an emptied trace of %s for unchanged, or records it', (name, none) => {
    writeFileSync(join(dir, `${name}.trace`), '');
    expect(run([], none)).toBe(1);
    expect(said.join('\n')).toContain(`${name} plays no frames`);
    expect(() => run([`--record-${name}`], none)).toThrow(`${name} plays no frames`);
    expect(inDir(`${name}.trace`)).toBe('');
  });

  /** tank-arena's is the one trace written unasked, so an emptied script replaced it. */
  it("never writes an emptied script's trace over tank-arena's", () => {
    const tankScript = { rom: 'tank-arena', settleFrames: 2, phases: [] };
    expect(() => run([], { tankScript })).toThrow('tank-arena.input.json plays no frames');
    expect(inDir('tank-arena.trace') === committed('tank-arena.trace')).toBe(true);
  });
});

/**
 * The same guards for the second golden the compiler makes. Each is driven again
 * rather than taken on trust: what the two share is shared by a parameter, and a
 * parameter that went missing would leave frog-crossing with rally's gate, or with
 * none.
 */
describe('npm run golden, for frog-crossing', { timeout: 30_000 }, () => {
  const FLAG = '--record-frog-crossing';
  const TRACE = 'frog-crossing.trace';
  const untouched = (...traces: string[]) => {
    for (const name of traces) expect(inDir(name) === committed(name), name).toBe(true);
  };

  it('leaves the committed trace byte for byte, and says so', () => {
    expect(run([])).toBe(0);
    untouched('tank-arena.trace', 'rally.trace', TRACE);
    expect(said.join('\n')).toContain(`${join(dir, TRACE)}: unchanged`);
  });

  /** A header reworded since is not a change: neither of these has today's sentence. */
  it("writes none of today's header into the two traces recorded before it", () => {
    for (const name of ['tank-arena.trace', 'rally.trace']) {
      expect(committed(name)).not.toContain('what was pressed');
    }
    expect(run([])).toBe(0);
    untouched('tank-arena.trace', 'rally.trace');
  });

  it('refuses a change it is not asked to record, and names the way to record it', () => {
    expect(run([], { frogFrames: frogChanged })).toBe(1);
    untouched('rally.trace', TRACE);
    expect(said.join('\n')).toContain(`REFUSED to replace ${join(dir, TRACE)}`);
    expect(said.join('\n')).toMatch(
      /no longer does what it recorded[\s\S]*-- --record-frog-crossing/,
    );
  });

  it('is checked when rally is refused first, and both are named', () => {
    expect(run([], { rallyFrames: changed, frogFrames: frogChanged })).toBe(1);
    for (const name of ['rally.trace', TRACE]) {
      expect(said.join('\n')).toContain(`REFUSED to replace ${join(dir, name)}`);
    }
  });

  it('leaves alone a change the comparison allows, and passes', () => {
    // What a CXCLR was left holding, in the first frame: compared by nobody.
    const text = committed(TRACE).replace(/ CXCLR \$../, ' CXCLR $77');
    expect(text).not.toBe(committed(TRACE));
    writeFileSync(join(dir, TRACE), text);
    expect(run([])).toBe(0);
    expect(inDir(TRACE)).toBe(text);
    expect(said.join('\n')).toContain('equivalent, so left as it is');
  });

  // What was pressed is not in a write, and the picture of these two frames is the
  // same either way: until the comparison read it, this was "equivalent".
  it.each([
    [' fire=1', 68],
    [' fire=0', 70],
  ])(
    'refuses a trace whose%s was left out of a frame, though the picture is the same',
    (fire, frame) => {
      const line = committed(TRACE).match(new RegExp(`^frame ${frame} .*$`, 'm'))?.[0] ?? '';
      expect(line).toContain(fire);
      writeFileSync(
        join(dir, TRACE),
        committed(TRACE).replace(line, () => line.replace(fire, '')),
      );
      expect(run([])).toBe(1);
      expect(said.join('\n')).toContain(`[frame ${frame}] input: `);
      // No compiler can change what is pressed.
      expect(said.join('\n')).toContain(
        'The trace or tests/goldens/frog-crossing.input.json has changed, not the compiler',
      );
      expect(said.join('\n')).not.toContain('The compiler no longer');
    },
  );

  it('says the same of a trace with a frame too few', () => {
    expect(run([], { frogFrames: frogFrames.slice(0, -1) })).toBe(1);
    expect(said.join('\n')).toContain('structure: expected 199 frames, got 198');
    expect(said.join('\n')).not.toContain('The compiler no longer');
  });

  it('refuses a review named outside a recording, and says what it needs', () => {
    expect(run(['--stella-review', 'six captures'])).toBe(1);
    untouched(TRACE);
    expect(said.join('\n')).toContain('needs --record-rally or --record-frog-crossing');
  });

  it.each([
    [[FLAG, '--record-rally'], 'are both given'],
    [['--record-rally', FLAG, '--stella-review', 'one look'], 'are both given'],
    [[`${FLAG}=yes`], `unknown argument ${FLAG}=yes`],
    [[FLAG, FLAG], `${FLAG} is given twice`],
    [['--stella-review', FLAG], '--stella-review needs the review after it'],
    [[FLAG, '--stella-review='], '--stella-review needs the review after it'],
    [[FLAG, '--stella-review'], '--stella-review needs the review after it'],
    [['--golden-dir', FLAG], '--golden-dir needs a directory'],
  ])('refuses %j before any work', (argv, why) => {
    unlinkSync(join(dir, 'tank-arena.trace'));
    expect(run(argv, { rallyFrames: changed, frogFrames: frogChanged })).toBe(1);
    expect(existsSync(join(dir, 'tank-arena.trace'))).toBe(false);
    expect(gateRuns).toBe(0);
    untouched('rally.trace', TRACE);
    expect(said.join('\n')).toContain(why);
  });

  it('refuses to record past a gating test that is gone, without running the rest', () => {
    const gate = [...FROG_CROSSING.restsOn, 'packages/emulator/test/lives-renamed.test.ts'];
    expect(run([FLAG], { frogFrames: frogChanged, gate })).toBe(1);
    expect(gateRuns).toBe(0);
    untouched(TRACE);
    expect(said.join('\n')).toContain('lives-renamed');
  });

  it('refuses to record past a gate that skipped a test', () => {
    const skipped = (paths: readonly string[]): GateReport => ({
      ...passing(paths),
      numPassedTests: paths.length - 1,
    });
    expect(run([FLAG], { frogFrames: frogChanged, runGate: skipped })).toBe(1);
    untouched(TRACE);
    expect(said.join('\n')).toContain('did not all run and pass');
  });

  /** With no `gate` given, as a real recording has it. */
  it.each([
    [FLAG, FROG_CROSSING.restsOn],
    ['--record-rally', RALLY_RESTS_ON],
  ])('%s runs the tests that golden rests on, and no others', (flag, restsOn) => {
    const ran: (readonly string[])[] = [];
    const runGate = (paths: readonly string[]) => {
      ran.push(paths);
      return passing(paths);
    };
    run([flag], { rallyFrames: changed, frogFrames: frogChanged, runGate });
    expect(ran).toEqual([restsOn]);
  });

  it('records past a gate that passed, buttons and all, and says nobody has looked', () => {
    expect(run([FLAG], { frogFrames: frogChanged })).toBe(0);
    expect(gateRuns).toBe(1);
    untouched('tank-arena.trace', 'rally.trace');
    const written = inDir(TRACE);
    expect(written).not.toBe(committed(TRACE));
    expect(written).toContain('the picture is NOT YET REVIEWED in Stella');
    expect(written).toContain(`# regenerate: npm run golden -- ${FLAG}, after reading`);
    // What it says it rests on is what the committed one says: that is kept for as long
    // as the frames match, so a claim corrected only in the code would never show.
    const headerOf = (text: string) => {
      const [from, to] = [text.indexOf('# NOT INDEPENDENT'), text.indexOf('# tank-arena.trace is')];
      if (from < 0 || to < from) throw new Error('the header has changed shape');
      return text.slice(from, to);
    };
    const review = /^# behaviour tests passed.*$/m;
    expect(headerOf(written).replace(review, '')).toBe(
      headerOf(committed(TRACE)).replace(review, ''),
    );
    expect(
      parseGolden(written).map(({ swcha, fire0 = false, fire1 = false }) => ({
        swcha,
        fire0,
        fire1,
      })),
    ).toEqual(expandInputs(scriptOf(FROG_CROSSING)));
    expect(said.join('\n')).toContain(`${FLAG} --stella-review "who, when, what"`);
  });

  it('records a review that is named', () => {
    expect(run([FLAG, '--stella-review', 'six captures'], { frogFrames: frogChanged })).toBe(0);
    expect(inDir(TRACE)).toContain('and the picture was reviewed in Stella: six captures\n');
    expect(inDir(TRACE)).not.toContain('NOT YET REVIEWED');
  });

  // Checked all the same, so the run fails; but each is recorded under its own flag.
  it.each([
    [FLAG, TRACE, 'rally.trace'],
    ['--record-rally', 'rally.trace', TRACE],
  ])('%s replaces %s alone, and still refuses a change in %s', (flag, mine, other) => {
    expect(run([flag], { rallyFrames: changed, frogFrames: frogChanged })).toBe(1);
    expect(inDir(mine)).toContain('NOT YET REVIEWED');
    untouched('tank-arena.trace', other);
    expect(said.join('\n')).toContain(`REFUSED to replace ${join(dir, other)}`);
    // The gate's output comes after that refusal, or before it, and is long.
    expect(said.at(-1)).toContain(`${mine} was recorded, but ${other} still differs: [frame 0] `);
    expect(said.at(-1)).not.toContain('\n');
  });

  it('ends on the other golden too when there was nothing to record', () => {
    expect(run([FLAG], { rallyFrames: changed })).toBe(1);
    expect(gateRuns).toBe(0);
    expect(said.at(-1)).toContain(`${TRACE} is unchanged, but rally.trace still differs: `);
  });

  it.each<[string, Partial<GoldenOptions>]>([
    ['missing', { gate: ['packages/emulator/test/lives-renamed.test.ts'] }],
    ['failing', { runGate: (paths) => ({ ...passing(paths), exitStatus: 1 }) }],
  ])('ends on both when the recording was refused as well, its gate %s', (_what, over) => {
    expect(run([FLAG], { rallyFrames: changed, frogFrames: frogChanged, ...over })).toBe(1);
    untouched('rally.trace', TRACE);
    expect(said.at(-1)).toContain(`${TRACE} was NOT recorded, and rally.trace still differs: `);
  });

  it('ends on neither when both are as they should be', () => {
    expect(run([FLAG], { frogFrames: frogChanged })).toBe(0);
    expect(said.at(-1)).toContain('--stella-review "who, when, what"');
  });

  // Each of these stopped the recording, and none said which file it was about.
  describe.each([
    [FLAG, TRACE, RALLY],
    ['--record-rally', 'rally.trace', FROG_CROSSING],
  ])('%s, with the other golden broken', (flag, mine, other) => {
    const broken = `${other.name}.trace`;
    const both = { rallyFrames: changed, frogFrames: frogChanged };
    /** Both games changed, so that `mine` has something to record. */
    const recordsAndSays = (over: Partial<GoldenOptions>, why: string) => {
      expect(run([flag], { ...both, ...over })).toBe(1);
      expect(gateRuns).toBe(1);
      expect(inDir(mine)).toContain('NOT YET REVIEWED');
      expect(inDir(mine)).not.toBe(committed(mine));
      expect(said.at(-1)).toContain(`${mine} was recorded, but ${broken} could not be checked: `);
      expect(said.at(-1)).toContain(why);
    };

    it.each([
      ['an empty trace', '', 'it holds no frames'],
      ['a header alone', '# player1dsl golden trace v1\n', 'it holds no frames'],
      ['a trace cut by a merge', '\nframe 0 <<<<<<< HEAD\n', 'line 2'],
    ])('%s is named and left, and the recording made', (_what, text, why) => {
      writeFileSync(join(dir, broken), text);
      recordsAndSays({}, why);
      expect(inDir(broken)).toBe(text);
    });

    it('a game that does not parse is named, and the recording made', () => {
      const over = () => framesOf({ ...other, source: 'README.md' });
      recordsAndSays(
        other === RALLY ? { rallyFrames: over } : { frogFrames: over },
        `${other.source}, played with ${other.input}: `,
      );
      expect(said.at(-1)).toContain('E004');
      untouched(broken);
    });

    it('a game whose frames fail against themselves is named, and the recording made', () => {
      const [first, ...rest] = other === RALLY ? frames : frogFrames;
      if (!first) throw new Error('no frames');
      const pf0 = { line: 100, endLine: 100, register: 0x0d, value: 0, pixel: 150 };
      const late = [{ ...first, records: [...first.records, pf0] }, ...rest];
      recordsAndSays(
        other === RALLY ? { rallyFrames: late } : { frogFrames: late },
        'fails against itself',
      );
      untouched(broken);
    });
  });

  it('names a game that does not parse when it is the one to record, and keeps its trace', () => {
    const frogFrames = () => framesOf({ ...FROG_CROSSING, source: 'README.md' });
    expect(run([FLAG], { frogFrames })).toBe(1);
    untouched(TRACE, 'rally.trace');
    expect(said.join('\n')).toContain(`REFUSED to replace ${join(dir, TRACE)}`);
    expect(said.join('\n')).toContain(`${FROG_CROSSING.source}, played with`);
  });

  it('records over a trace with no frames in it, and writes tank-arena again over one', () => {
    for (const name of ['tank-arena.trace', TRACE]) writeFileSync(join(dir, name), '');
    expect(run([FLAG])).toBe(0);
    expect(gateRuns).toBe(1);
    for (const name of ['tank-arena.trace', TRACE]) {
      expect(parseGolden(inDir(name))).toEqual(parseGolden(committed(name)));
    }
  });

  it('refuses, rather than crashing, when there is no trace to check', () => {
    unlinkSync(join(dir, TRACE));
    expect(run([])).toBe(1);
    expect(said.join('\n')).toMatch(/REFUSED[^\n]*frog-crossing\.trace\nIt does not exist/);
  });

  it('will not record frames that fail against themselves', () => {
    const [first, ...rest] = frogFrames;
    if (!first) throw new Error('no frames');
    const pf0 = { line: 100, endLine: 100, register: 0x0d, value: 0, pixel: 150 };
    const late = [{ ...first, records: [...first.records, pf0] }, ...rest];
    expect(() => run([FLAG], { frogFrames: late })).toThrow(/frog-crossing fails against itself/);
    untouched(TRACE);
  });
});

/**
 * Real vitest runs, small ones, so that what the verdict reads is what vitest
 * writes. `gate-fixture.test.ts` fails on request in the ways a gating file has
 * failed without failing a test.
 */
describe("the gate's verdict", { timeout: 60_000 }, () => {
  // Each real run costs a vitest start, about three seconds, so they are as
  // few as the guards allow, and on the fixture alone.
  const file = 'packages/emulator/test/gate-fixture.test.ts';
  const failing = (how: string, fn: () => void) => {
    process.env.P1_GATE_FIXTURE = how;
    try {
      fn();
    } finally {
      delete process.env.P1_GATE_FIXTURE;
    }
  };

  it('passes a run in which every test ran and passed', () => {
    const report = runVitest([file], { quiet: true });
    expect(report.numPassedTests).toBe(1);
    expect(gateVerdict(report, [file])).toBeNull();
  });

  it('refuses a run that passed with tests filtered out', () => {
    const report = runVitest([file], { extra: ['-t', 'nothing by this name'], quiet: true });
    expect(report.exitStatus).toBe(0);
    expect(gateVerdict(report, [file])).toMatch(/not everything ran and passed[\s\S]*skipped/);
  });

  // The shape of the real incident: some tests ran and passed, some were
  // filtered out, and vitest called "1 passed | 1 skipped" a success and exited
  // 0. The run above filters out everything, which is not that shape.
  it('refuses a run that passed one test and filtered out the other', () => {
    failing('two', () => {
      const report = runVitest([file], { extra: ['-t', 'runs too'], quiet: true });
      expect(report.exitStatus).toBe(0);
      expect(report.success).toBe(true);
      expect(report.numTotalTests).toBe(2);
      expect(report.numPassedTests).toBe(1);
      const verdict = gateVerdict(report, [file]) ?? '';
      expect(verdict).toContain('not everything ran and passed');
      expect(verdict).toMatch(/skipped: runs$/m);
      expect(verdict).toContain('1 of 2 tests passed');
    });
  });

  // `throw` is run below, through a real recording.
  it.each([
    ['afterAll', `${file} failed`, 'after its tests'],
    ['empty', `${file} failed`, 'No test suite found'],
    ['skip', 'skipped: runs', 'skipped: runs'],
    // Every test passed and vitest says success: only the exit status is left.
    ['unhandled', 'vitest exited 1', 'vitest exited 1'],
  ])('refuses a gating file made to fail by %s, and says why', (how, what, why) => {
    failing(how, () => {
      const verdict = gateVerdict(runVitest([file], { quiet: true }), [file]) ?? '';
      expect(verdict).toContain(what);
      expect(verdict).toContain(why);
    });
  });

  it('is what a real recording runs, and it refuses a file that throws at import', () => {
    expect(GOLDEN_DEFAULTS.runGate).toBe(runVitest);
    failing('throw', () => {
      const code = runGolden({
        argv: ['--record-rally'],
        dir,
        rallyFrames: changed,
        gate: [file],
        log: (line) => said.push(line),
        error: (line) => said.push(line),
      });
      expect(code).toBe(1);
    });
    expect(said.join('\n')).toContain(`${file} failed`);
    expect(said.join('\n')).toContain('the gating file failed at import');
    expect(inDir('rally.trace')).toBe(committed('rally.trace'));
  });

  it('refuses a file that ran nothing, and a report with nothing in it', () => {
    expect(gateVerdict(passing([file]), [file, 'packages/x.test.ts'])).toMatch(/packages\/x/);
    expect(gateVerdict(passing([]), [])).toMatch(/0 of 0/);
  });

  // The count guard alone: every test listed passed, and only the totals say one
  // more was counted than ran. The real partial run above is also caught by the
  // per-test statuses, so it cannot show this guard working on its own.
  it('refuses a report that counts more tests than passed, with every listed one passed', () => {
    const verdict = gateVerdict({ ...passing([file]), numTotalTests: 2, numPassedTests: 1 }, [
      file,
    ]);
    expect(verdict).toContain('1 of 2 tests passed');
    expect(verdict).not.toMatch(/skipped:/);
  });

  it.each([
    ['exits non-zero', { exitStatus: 1 }, 'vitest exited 1'],
    ['says it failed', { success: false }, 'failed suites'],
    ['counts a failed suite', { numFailedTestSuites: 1 }, '1 failed suites'],
  ] as const)('refuses a run that %s, whatever else it says', (_what, over, why) => {
    expect(gateVerdict({ ...passing([file]), ...over }, [file])).toContain(why);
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

/** The script, as `npm run golden` starts it, so its exit code is what is seen. */
describe('tools/gen-golden.ts', { timeout: 60_000 }, () => {
  const script = (...argv: string[]) =>
    spawnSync(
      process.execPath,
      ['node_modules/tsx/dist/cli.mjs', 'tools/gen-golden.ts', '--golden-dir', dir, ...argv],
      { encoding: 'utf8' },
    );

  it('exits 1 on a refusal and 0 otherwise, in the directory it is given', () => {
    const refused = script('--stella-review', 'six captures');
    expect(refused.stderr).toContain('needs --record-rally');
    expect(refused.status).toBe(1);
    const fine = script();
    expect(fine.stdout).toContain(join(dir, 'rally.trace'));
    expect(fine.status).toBe(0);
    expect(inDir('rally.trace')).toBe(committed('rally.trace'));
  });
});
