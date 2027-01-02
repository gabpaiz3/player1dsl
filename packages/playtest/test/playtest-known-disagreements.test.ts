import { readFileSync } from 'node:fs';
import { P1Error } from '@player1dsl/parser';
import { describe, expect, it } from 'vitest';
import { SILENT_TANK } from '../../compiler/test/support/silent.ts';
import { compile, formatFailure, plan, play } from '../src/index.ts';
import { edited, RALLY, SOAK_SEED, SOAK_TIMEOUT } from './support/playtest-corpus.ts';

/**
 * Games the COMPILER once got wrong with no diagnostic. Each is now built
 * rightly, and plays out as written, or refused with a code.
 *
 * When a new one turns up, keep it here, asserting the disagreement itself, until
 * the compiler is fixed. There are none today.
 */

/** Silent, because most of these games replace its rules. */
const source = readFileSync(SILENT_TANK, 'utf8');
const rally = readFileSync(RALLY, 'utf8');

/** The text from `from` up to `to`. */
function section(text: string, from: string, to: string): string {
  const start = text.indexOf(from);
  const end = text.indexOf(to, start);
  expect(Math.min(start, end), `"${from}" to "${to}"`).toBeGreaterThan(-1);
  return text.slice(start, end);
}

const hud = section(source, '  band hud', '  # No height');
const field = section(source, '  band field', 'every frame:');
const collision = source.slice(source.indexOf('# The TIA collision latches'));
const walls = section(source, '    playfield border', '    actor tank0');

const fieldOnly = edited(edited(source, hud, ''), collision, '');
const hudBelow = edited(edited(source, hud, ''), field, `${field}${hud}`);

/** Tank-arena's declarations, with these bands and rules in place of its own. */
const withBands = (bands: string, rules: string) =>
  `${source.slice(0, source.indexOf('  # One digit'))}${bands}\n${rules}`;

/** Two bands of two tanks, so P0 and P1 are drawn in both. */
const twoFields = (hits: string) =>
  withBands(
    `  band upper height 80:
    actor a0 uses tank at (40, 40) color red controls joystick1
    actor a1 uses tank at (60, 40) color blue controls joystick2

  band lower:
    actor b0 uses tank at (40, 40) color red
    actor b1 uses tank at (110, 40) color blue
`,
    `every frame:
  a0 moves with joystick1 speed 1 within upper
  a1 moves with joystick2 speed 1 within upper
${hits}`,
  );

const walled = `  band walled:
${walls}    actor tank1 uses tank at (110, 30) color blue
`;
const open = (alone = '') => `  band open height 60:
${alone}    actor puck is block 2x4 at (90, 30) color walls velocity (1, 1)
`;
const openTank = '    actor tank0 uses tank at (40, 30) color red controls joystick1\n';
const ballMoves = 'every frame:\n  puck moves by velocity within open\n';

describe('games it now builds, and that play out as written', () => {
  it.each([
    // The repositioning lines below the field kept its wall: 14 lines thick, not 8.
    ['a HUD below a walled field', hudBelow],
    // The ball kernel writes no playfield, so the wall ran on down the whole band.
    ['a ball alone below a walled field', withBands(`${walled}\n${open()}`, ballMoves)],
    // And the last band's wall outlived the frame, into the next one's first band.
    [
      'a ball and a tank above a walled field',
      withBands(`${open(openTank)}\n${walled}`, ballMoves),
    ],
    // COLUP0 and COLUP1 were never written: black on black, or the HUD's colours.
    ['a borderless field alone', edited(fieldOnly, walls, '')],
    ['a borderless field above a HUD', edited(hudBelow, walls, '')],
    [
      "rally's field with no HUD",
      edited(
        edited(
          edited(rally, section(rally, '  band hud', '  band field'), ''),
          '  score p1 += 1\n',
          '',
        ),
        '  score p0 += 1\n',
        '',
      ),
    ],
  ])('%s', (_, text) => agrees(text), SOAK_TIMEOUT);
});

/** One edit from the refusals below, or from tank-arena on 2026-09-07. */
describe('games it does not refuse', () => {
  it.each([
    ['score digits as close as they can be without touching', edited(source, '(92, 2)', '(66, 2)')],
    ['the same two objects in two bands, with no hits rule', twoFields('')],
    ['a walled field alone', fieldOnly],
    ['one score', edited(source, section(source, '    score p1', '\n  # No height'), '')],
    [
      'sprites of two heights',
      edited(
        edited(
          source,
          '\nscene arena:',
          `\nsprite tall 8x16:\n${'  XXXXXXXX\n'.repeat(16)}\nscene arena:`,
        ),
        'tank1 uses tank',
        'tank1 uses tall',
      ),
    ],
  ])('%s', (_, text) => agrees(text), SOAK_TIMEOUT);
});

/**
 * The staged runs that start on a bound, and those that bring two actors together.
 * For all of them, and open play, `npm run playtest -- --frames 2000 <game>`.
 */
function agrees(text: string): void {
  const subject = compile(text, 'known.p1');
  const runs = plan(subject, SOAK_SEED, 1).filter(({ name }) =>
    / 0 from the |^\S+ going /.test(name),
  );
  for (const edge of ['left', 'right', 'top', 'bottom']) {
    expect(runs.some(({ name }) => name.includes(`0 from the ${edge} bound`))).toBe(true);
  }
  if (subject.game.collisions.length > 0) {
    expect(runs.some(({ name }) => / going \S+ into /.test(name))).toBe(true);
  }
  for (const run of runs) {
    const { failure } = play(subject, run);
    expect(failure && formatFailure(failure)).toBeNull();
  }
}

describe('games it now refuses', () => {
  it.each([
    // SPEC 4.3: a latch reports two TIA objects. P0 and P1 are the digits too.
    ['E514', 'score digits that overlap', edited(source, 'at (92, 2)', 'at (64, 2)')],
    // So clearing the latches after a HUD above the field would not be a fix.
    ['E514', 'score digits that overlap below the field', edited(hudBelow, '(92, 2)', '(64, 2)')],
    // The same cause with no digits: a0 and a1 set the latch b0 and b1 are read from.
    [
      'E514',
      'a hit in one band, and that pair in another',
      twoFields('\nwhen b0 hits b1:\n  b0.x = 20\n'),
    ],
    // a1 and b1 are both P1, so a0 touching a1 fired it.
    ['E223', 'a hit between two bands', twoFields('\nwhen a0 hits b1:\n  a0.x = 20\n')],
    ['E224', 'an asymmetric playfield', edited(source, 'mode reflect', 'mode asymmetric')],
    // The playtester cannot see the last three: its interpreter clips the art as the ROM did.
    ['E513', 'a tank above its field', edited(source, 'at (40, 120)', 'at (40, 185)')],
    ['E513', 'a tank cut off by the bottom wall', edited(source, 'at (40, 120)', 'at (40, 3)')],
    ['E513', 'a ball above its field', edited(rally, '2x4 at (14, 45)', '2x4 at (14, 185)')],
  ])('%s: %s', (code, _, text) => {
    let found: readonly string[] = [];
    try {
      compile(text, 'known.p1');
    } catch (error) {
      if (!(error instanceof P1Error)) throw error;
      found = error.diagnostics.map((diagnostic) => diagnostic.code);
    }
    expect(found).toEqual([code]);
  });
});
