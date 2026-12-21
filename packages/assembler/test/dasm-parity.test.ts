import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { assembleFile } from '../src/index.ts';

/**
 * The assembler's acceptance criterion, per docs/roadmap.md step 2: it must
 * produce THE SAME BYTES DASM produces.
 *
 * DASM stays a cross-check and never becomes a runtime dependency. The build
 * scripts leave its output in build/reference/ and these tests compare against
 * it. Locally it is optional; CI's `dasm-parity` job installs it.
 *
 * build/reference/ rather than build/, because `p1 build` writes the ROM the
 * COMPILER produced to build/<name>.bin. Sharing one name meant a compiler run
 * replaced this baseline, and the parity test then reported our assembler
 * disagreeing with DASM about bytes DASM never produced.
 */
const root = fileURLToPath(new URL('../../..', import.meta.url));

function dasmOutput(name: string): Uint8Array | null {
  const path = `${root}/build/reference/${name}.bin`;
  return existsSync(path) ? new Uint8Array(readFileSync(path)) : null;
}

function ours(source: string): Uint8Array {
  return assembleFile(`${root}/${source}`, { includeDirs: [`${root}/kernels/include`] }).rom;
}

function firstDifference(a: Uint8Array, b: Uint8Array): string | null {
  if (a.length !== b.length) return `length ${a.length} vs ${b.length}`;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) {
      const addr = 0xf000 + i;
      return `byte ${i} ($${addr.toString(16)}): ours $${a[i]?.toString(16)} vs dasm $${b[i]?.toString(16)}`;
    }
  }
  return null;
}

describe('DASM parity', () => {
  const cases: ReadonlyArray<[string, string]> = [
    ['wsync-only', 'tests/fixtures/timing/wsync-only.asm'],
    ['timer-only', 'tests/fixtures/timing/timer-only.asm'],
    ['late-write', 'tests/fixtures/timing/late-write.asm'],
    ['golden-base', 'tests/fixtures/timing/golden-base.asm'],
    ['golden-late', 'tests/fixtures/timing/golden-late.asm'],
    ['tank-arena', 'examples/tank-arena/reference/tank-arena.asm'],
    ['lane-position', 'tests/fixtures/tia/lane-position.asm'],
    ['lanes', 'examples/frog-crossing/reference/lanes.asm'],
  ];

  for (const [name, source] of cases) {
    it(`assembles ${name} to the same 4096 bytes as DASM`, (context) => {
      const reference = dasmOutput(name);
      if (!reference) {
        // DASM is optional locally; CI's dasm-parity job runs it. Where it has
        // not been run, skip loudly rather than passing vacuously. The reason is
        // skip()'s note, which vitest 5's verbose reporter prints beside the
        // test. The default reporter alone prints neither the note nor this
        // warning; with github-actions beside it, as in CI, the warning shows.
        const why = `build/reference/${name}.bin absent -- run sh tools/build-asm.sh first`;
        console.warn(`DASM parity for ${name} skipped: ${why}`);
        context.skip(why);
        return;
      }
      const mine = ours(source);
      expect(mine.length).toBe(4096);
      expect(firstDifference(mine, reference)).toBeNull();
    });
  }
});
