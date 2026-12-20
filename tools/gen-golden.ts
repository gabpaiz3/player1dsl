/**
 * The committed goldens. There are two, and they are NOT the same kind of thing.
 *
 * tank-arena's is generated from the HAND-WRITTEN reference ROM, not from any
 * compiler output. That is what makes it a meaningful target for the compiler
 * rather than a tautology, and why writing it again is harmless: nothing in the
 * compiler can change it.
 *
 * rally's is generated from the COMPILER's own ROM, so on its own it proves only
 * that the compiler still does what it did. It is worth having because other
 * tests hold that output to something that is not the compiler, listed in
 * packages/emulator/test/support/rally-golden.ts. Writing it again is NOT
 * harmless: it would turn any red comparison green, whatever the cause. So this
 * script never replaces it unasked:
 *
 *   npm run golden                      writes tank-arena's; CHECKS rally's, and
 *                                       fails if the two are not equivalent
 *   npm run golden -- --record-rally    replaces rally's, but only if the tests
 *                                       that give it its meaning pass first.
 *                                       New frames are marked NOT YET REVIEWED
 *   npm run golden -- --record-rally --stella-review "who, when, what"
 *                                       the same, naming a review that happened
 *
 * When recording rally's again is legitimate: docs/testing.md, "Goldens".
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { assemble } from '../packages/assembler/src/index.ts';
import {
  compareGolden,
  expandScript,
  type InputScript,
  Machine,
  parseGolden,
  SWCHB_IDLE,
  serialiseGolden,
  toGoldenFrame,
} from '../packages/emulator/src/index.ts';
import {
  compileRally,
  missingFiles,
  playRally,
  RALLY_RESTS_ON,
  RALLY_TRACE,
  rallyScript,
  rallyTraceText,
} from '../packages/emulator/test/support/rally-golden.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const scriptPath = `${root}tests/goldens/tank-arena.input.json`;
const outPath = `${root}tests/goldens/tank-arena.trace`;
const romSource = 'examples/tank-arena/reference/tank-arena.asm';

const script = JSON.parse(readFileSync(scriptPath, 'utf8')) as InputScript;
const { rom } = assemble(`${root}${romSource}`, {
  includeDirs: [`${root}kernels/include`],
});

const machine = new Machine(rom);
// Frame 0 is cut short by reset code and frame 1 begins with VBLANK never
// having been set, so its blanked lines misclassify as visible. Frame 2 on is
// steady state -- the same reason frame-timing.test.ts discards two.
for (let i = 0; i < script.settleFrames; i += 1) machine.runFrame();

const swchaByFrame = expandScript(script);
const frames = swchaByFrame.map((swcha, index) =>
  toGoldenFrame(index, swcha, SWCHB_IDLE, machine.runFrame({ swcha, trace: true })),
);

writeFileSync(
  outPath,
  serialiseGolden(frames, {
    rom: romSource,
    input: 'tests/goldens/tank-arena.input.json',
    frames: frames.length,
    settleFrames: script.settleFrames,
  }),
  'utf8',
);

const records = frames.reduce((n, f) => n + f.records.length, 0);
console.log(`wrote ${outPath}: ${frames.length} frames, ${records} records`);

// Rally. `support/rally-golden.ts` says what its recording rests on.
const rallyFrames = [...playRally(compileRally().rom, rallyScript())].map((f) => f.golden);
// A golden that fails against itself would be red from its first day.
const self = compareGolden(rallyFrames, rallyFrames);
if (self.length > 0) throw new Error(`rally fails against itself: ${self[0]?.detail}`);

const rallyPath = `${root}${RALLY_TRACE}`;
const committed = existsSync(rallyPath) ? readFileSync(rallyPath, 'utf8') : null;
const reviewAt = process.argv.indexOf('--stella-review');
const review = reviewAt < 0 ? undefined : (process.argv[reviewAt + 1] ?? '');
const recorded = rallyTraceText(rallyFrames, committed, review);

/** How they differ, or null when the comparison the tests make passes. */
function difference(): string | null {
  if (committed === null) return 'It does not exist.';
  const found = compareGolden(parseGolden(committed), rallyFrames);
  const [first] = found;
  if (!first) return null;
  return (
    `The compiler no longer does what it recorded. First of ${found.length}:\n` +
    `  [frame ${first.frame}] ${first.kind}: ${first.detail}`
  );
}

function refuse(...why: string[]): void {
  console.error([`REFUSED to replace ${rallyPath}`, ...why].join('\n'));
  process.exitCode = 1;
}

/** Run the tests the recording rests on. */
function restsOnGreenTests(): boolean {
  const vitest = `${root}node_modules/vitest/vitest.mjs`;
  const options = { cwd: root, stdio: 'inherit' } as const;
  return spawnSync(process.execPath, [vitest, 'run', ...RALLY_RESTS_ON], options).status === 0;
}

if (review !== undefined && !process.argv.includes('--record-rally')) {
  refuse('--stella-review names a review in a recording, so it needs --record-rally too.');
} else if (committed === recorded) {
  console.log(`${rallyPath}: unchanged`);
} else if (!process.argv.includes('--record-rally')) {
  const why = difference();
  if (why === null) {
    console.log(`${rallyPath}: equivalent, so left as it is. Only clocks, vertical-blank`);
    console.log('lines, the leftover values of strobes or the header differ.');
  } else {
    refuse(
      why,
      'Find out why before anything else. If the change is intended, read docs/testing.md,',
      '"Goldens", and then: npm run golden -- --record-rally',
    );
  }
} else if (missingFiles(RALLY_RESTS_ON).length > 0) {
  refuse(`A test it rests on is gone: ${missingFiles(RALLY_RESTS_ON).join(', ')}`);
} else if (!restsOnGreenTests()) {
  refuse('The tests it rests on do not pass, so this output is not worth keeping.');
} else {
  writeFileSync(rallyPath, recorded, 'utf8');
  console.log(`wrote ${rallyPath}: ${rallyFrames.length} frames`);
  if (recorded.includes('NOT YET REVIEWED')) {
    console.log('Its header says the picture is NOT YET REVIEWED. Look at it in Stella, then');
    console.log('npm run golden -- --record-rally --stella-review "who, when, what"');
  }
}
