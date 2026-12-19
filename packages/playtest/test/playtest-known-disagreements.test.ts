import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { compile, soak } from '../src/index.ts';
import { edited, SOAK_FRAMES, SOAK_SEED, TANK } from './support/playtest-corpus.ts';

/**
 * Games the COMPILER gets wrong today, unedited: no corpus game does any of this.
 *
 * Each of these tests fails on the day the compiler is fixed, whether it then
 * builds the game rightly or refuses it. That failure is good news. Delete the
 * case, or, if the game now builds, assert that it agrees.
 */

const source = readFileSync(TANK, 'utf8');

/** The text from `from` up to `to`. */
function section(from: string, to: string): string {
  const start = source.indexOf(from);
  const end = source.indexOf(to, start);
  expect(Math.min(start, end), `"${from}" to "${to}"`).toBeGreaterThan(-1);
  return source.slice(start, end);
}

const hud = section('  band hud', '  # No height');
const field = section('  band field', 'every frame:');

const twoFields = `${source.slice(0, source.indexOf('  # One digit'))}
  band upper height 80:
    actor a0 uses tank at (40, 40) color red controls joystick1
    actor a1 uses tank at (60, 40) color blue controls joystick2

  band lower:
    actor b0 uses tank at (40, 40) color red
    actor b1 uses tank at (110, 40) color blue

every frame:
  a0 moves with joystick1 speed 1 within upper
  a1 moves with joystick2 speed 1 within upper

when a0 hits b1:
  a0.x = 20
`;

it.each([
  {
    // SPEC 4.3: a latch reports two TIA objects. P0 and P1 are the digits too.
    bug: 'two score digits that overlap count as tank0 hitting tank1',
    text: edited(source, 'score p1 at (92, 2)', 'score p1 at (64, 2)'),
    wants: [{ kind: 'state', what: 'tank0_tank1_hit', expected: '0', actual: '1' }],
    only: ['state'],
  },
  {
    // So clearing the latches after a HUD above the field would not be a fix.
    bug: 'and so do digits below the field',
    text: edited(edited(source, hud, ''), field, `${field}${hud}`).replace(
      'at (92, 2)',
      'at (64, 2)',
    ),
    wants: [{ kind: 'state', what: 'tank0_tank1_hit', expected: '0', actual: '1' }],
    only: ['state', 'picture'], // the picture is the bug below
  },
  {
    // a1 and b1 are both P1, so a0 touching a1 sets the latch b1 is read from.
    bug: 'a rule about two actors of different bands fires for two of the same band',
    text: twoFields,
    run: 'a0 going left into a1', // staged, and not left to open play
    wants: [
      { kind: 'state', what: 'a0_b1_hit', expected: '0', actual: '1' },
      { kind: 'state', what: 'a0_x', actual: '20' },
    ],
    only: ['state'],
  },
  {
    // The boundary to the HUD leaves the wall's registers as they were: 8 lines and its 6.
    bug: 'with the HUD below a walled field, the bottom wall is 14 lines thick and not 8',
    text: edited(edited(source, hud, ''), field, `${field}${hud}`),
    wants: [214, 215, 216, 217, 218, 219].map((line) => ({
      kind: 'picture',
      what: 'playfield',
      line,
      expected: 'nothing',
      actual: 'pixels 0-159',
    })),
    only: ['picture'],
  },
])('known: $bug', ({ text, run, wants, only }) => {
  const { failure } = soak(compile(text, 'known.p1'), SOAK_SEED, SOAK_FRAMES);
  if (run) expect(failure?.run.name).toBe(run);
  const found = failure?.disagreements ?? [];
  for (const want of wants) expect(found).toContainEqual(expect.objectContaining(want));
  expect([...new Set(found.map(({ kind }) => kind))].sort()).toEqual([...only].sort());
});
