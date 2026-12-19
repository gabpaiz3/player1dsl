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
 *                                       fails if it would change
 *   npm run golden -- --record-rally    replaces rally's, but only if the tests
 *                                       that give it its meaning pass first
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
  serialiseGolden,
  SWCHB_IDLE,
  toGoldenFrame,
} from '../packages/emulator/src/index.ts';
import {
  compileRally,
  playRally,
  RALLY_INPUT,
  RALLY_TRACE,
  rallyScript,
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

/**
 * Rally. What the recording rests on, run again before it is replaced: the field
 * band against the hand-written reference, the rules against what the game is
 * meant to do, and the script against what it claims to reach. The comparison
 * with the golden itself is not among them, being the thing about to change.
 */
const RALLY_RESTS_ON = [
  'rally-field-reference',
  'rally-field-emitted',
  'rally-behaviour',
  'rally-rules',
  'rally-golden-coverage',
].map((name) => `packages/emulator/test/${name}.test.ts`);

const RALLY_PROVENANCE = [
  '#',
  "# NOT INDEPENDENT EVIDENCE. This is the compiler's own output, so matching it",
  '# means only that the compiler still does what it did. It was recorded after the',
  '# field band matched the hand-written examples/rally/reference/field.asm, the',
  '# behaviour tests passed, and the picture was reviewed in Stella.',
  '# tank-arena.trace is different: that one records a hand-written ROM.',
];

const rallyInput = rallyScript();
const rallyFrames = [...playRally(compileRally().rom, rallyInput)].map((f) => f.golden);
// A golden that fails against itself would be red from its first day.
const self = compareGolden(rallyFrames, rallyFrames);
if (self.length > 0) throw new Error(`rally fails against itself: ${self[0]?.detail}`);

const REGENERATE = '# regenerate: npm run golden\n';
const serialised = serialiseGolden(rallyFrames, {
  rom: 'examples/rally/rally.p1, as the COMPILER builds it',
  input: RALLY_INPUT,
  frames: rallyFrames.length,
  settleFrames: rallyInput.settleFrames,
});
if (!serialised.includes(REGENERATE)) throw new Error('the golden header has changed shape');
const recorded = serialised.replace(
  REGENERATE,
  () =>
    '# regenerate: npm run golden -- --record-rally, after reading docs/testing.md, "Goldens"\n' +
    `${RALLY_PROVENANCE.join('\n')}\n`,
);

const rallyPath = `${root}${RALLY_TRACE}`;
const committed = existsSync(rallyPath) ? readFileSync(rallyPath, 'utf8') : null;

/** What stands in the way of simply writing it. */
function difference(): string {
  if (committed === null) return 'It does not exist.';
  const found = compareGolden(parseGolden(committed), rallyFrames);
  const [first] = found;
  if (!first) {
    return 'The two are equivalent: only clocks, vertical-blank lines or the header differ.';
  }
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

if (committed === recorded) {
  console.log(`${rallyPath}: unchanged`);
} else if (!process.argv.includes('--record-rally')) {
  refuse(
    difference(),
    'Find out why before anything else. If the change is intended, read docs/testing.md,',
    '"Goldens", and then: npm run golden -- --record-rally',
  );
} else if (!restsOnGreenTests()) {
  refuse('The tests it rests on do not pass, so this output is not worth keeping.');
} else {
  writeFileSync(rallyPath, recorded, 'utf8');
  console.log(`wrote ${rallyPath}: ${rallyFrames.length} frames`);
}
