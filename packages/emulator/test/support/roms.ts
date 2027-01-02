import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { assemble } from '../../../assembler/src/index.ts';

const root = fileURLToPath(new URL('../../../..', import.meta.url));

/** Source paths for every ROM the test suite uses. */
export const ROM_SOURCES: Readonly<Record<string, string>> = {
  'tank-arena': 'examples/tank-arena/reference/tank-arena.asm',
  'wsync-only': 'tests/fixtures/timing/wsync-only.asm',
  'timer-only': 'tests/fixtures/timing/timer-only.asm',
  'late-write': 'tests/fixtures/timing/late-write.asm',
  'golden-base': 'tests/fixtures/timing/golden-base.asm',
  'golden-late': 'tests/fixtures/timing/golden-late.asm',
  'golden-objects': 'tests/fixtures/timing/golden-objects.asm',
  'golden-objects-late': 'tests/fixtures/timing/golden-objects-late.asm',
  'resp-base': 'tests/fixtures/timing/resp-base.asm',
  'resp-shift': 'tests/fixtures/timing/resp-shift.asm',
  'scroll-field': 'tests/fixtures/kernels/scroll-field.asm',
  'ball-and-paddles': 'tests/fixtures/kernels/ball-and-paddles.asm',
  'ball-and-paddles-separated': 'tests/fixtures/kernels/ball-and-paddles-separated.asm',
  'sprite-formation': 'tests/fixtures/kernels/sprite-formation.asm',
  'paddles-and-ball-1line': 'tests/fixtures/kernels/paddles-and-ball-1line.asm',
  'paddles-and-ball-2line': 'tests/fixtures/kernels/paddles-and-ball-2line.asm',
  'rally-field': 'examples/rally/reference/field.asm',
  'rally-field-enabl-moved': 'tests/fixtures/rally/field-enabl-moved.asm',
  'double-hmove': 'tests/fixtures/tia/double-hmove.asm',
  'double-hmove-cleared': 'tests/fixtures/tia/double-hmove-cleared.asm',
  'collide-playfield': 'tests/fixtures/tia/collide-playfield.asm',
  'collide-missile': 'tests/fixtures/tia/collide-missile.asm',
  'collide-ball': 'tests/fixtures/tia/collide-ball.asm',
  'collide-wide': 'tests/fixtures/tia/collide-wide.asm',
  'collide-blank': 'tests/fixtures/tia/collide-blank.asm',
  'collide-blank-line': 'tests/fixtures/tia/collide-blank-line.asm',
  'wide-players': 'tests/fixtures/tia/wide-players.asm',
  'ball-in-vblank': 'tests/fixtures/tia/ball-in-vblank.asm',
  'ball-in-vblank-unprotected': 'tests/fixtures/tia/ball-in-vblank-unprotected.asm',
  'collide-two-objects': 'tests/fixtures/tia/collide-two-objects.asm',
  'collide-two-objects-reversed': 'tests/fixtures/tia/collide-two-objects-reversed.asm',
  'landing-sweep': 'tests/fixtures/tia/landing-sweep.asm',
  'landing-sweep-second': 'tests/fixtures/tia/landing-sweep-second.asm',
  'landing-sweep-second-zp': 'tests/fixtures/tia/landing-sweep-second-zp.asm',
  'landing-sweep-separated': 'tests/fixtures/tia/landing-sweep-separated.asm',
  'lane-position': 'tests/fixtures/tia/lane-position.asm',
  lanes: 'examples/frog-crossing/reference/lanes.asm',
  'lanes-no-hud': 'examples/frog-crossing/reference/lanes-no-hud.asm',
  'lanes-spare-above': 'tests/fixtures/lanes/spare-above.asm',
};

/**
 * Assemble a ROM with OUR assembler rather than reading DASM's output.
 *
 * This keeps the test suite free of any external binary: CI needs only Node.
 * DASM remains a cross-check in the assembler's parity test, which is the one
 * place it belongs -- if our assembler is wrong, that test fails, so the
 * emulator tests are not silently validating against a shared mistake.
 */
export function romFor(name: string): Uint8Array {
  const source = ROM_SOURCES[name];
  if (!source) throw new Error(`unknown ROM "${name}"`);
  return assemble(`${root}/${source}`, { includeDirs: [`${root}/kernels/include`] }).rom;
}

/**
 * A fixture's source text, for tests that patch a constant before assembling.
 *
 * Patching the SOURCE rather than an offset into the assembled image: a byte
 * offset goes stale the moment the fixture gains an instruction, and the
 * failure it produces is a wrong answer rather than an error.
 */
export function fixtureSource(name: string): string {
  const source = ROM_SOURCES[name];
  if (!source) throw new Error(`unknown ROM "${name}"`);
  return readFileSync(`${root}/${source}`, 'utf8');
}

/** DASM's output for a ROM, or null when DASM has not been run locally. */
export function dasmRom(name: string): Uint8Array | null {
  const path = `${root}/build/${name}.bin`;
  return existsSync(path) ? new Uint8Array(readFileSync(path)) : null;
}
