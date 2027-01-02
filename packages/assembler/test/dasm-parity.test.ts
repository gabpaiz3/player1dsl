import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  COMPILED_SCENES,
  type CompiledScene,
  committedScenes,
  compileScene,
  manifestProblems,
  REFUSED_SCENES,
  type RefusedScene,
  refusalCode,
  sceneProblems,
} from '../../../tools/compiled-asm.ts';
import { CASES } from '../../../tools/rom-manifest.ts';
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
    ['lanes-no-hud', 'examples/frog-crossing/reference/lanes-no-hud.asm'],
    ['swarm', 'examples/space-swarm/reference/swarm.asm'],
    ['swarm-barriers', 'examples/space-swarm/reference/swarm-barriers.asm'],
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

/**
 * The COMPILER's output through DASM (lane crossing phase C, Task 1; decision 6).
 *
 * Parity above covers hand-written assembly only, so nothing had ever held the
 * text the compiler emits to a second assembler. `tools/compiled-asm.ts` writes
 * each scene's assembly to build/compiled/<name>.asm, CI's `dasm-parity` job
 * assembles those with DASM into build/reference/<name>.bin, and these tests
 * compare our bytes against DASM's. Locally they skip without DASM's output, as
 * the cases above do.
 *
 * Every name starts with `compiled-`, so none collides with a fixture's
 * build/reference/<name>.bin.
 */
describe('DASM parity for compiled ROMs', () => {
  const built = new Map<string, ReturnType<typeof compileScene>>();
  const compiled = (scene: CompiledScene) => {
    let found = built.get(scene.name);
    if (!found) {
      found = compileScene(scene);
      built.set(scene.name, found);
    }
    return found;
  };

  it('names every compiled scene compiled-, once', () => {
    const names = COMPILED_SCENES.map((scene) => scene.name);
    expect(names.length).toBeGreaterThanOrEqual(4);
    expect(new Set(names).size).toBe(names.length);
    for (const name of names) expect(name).toMatch(/^compiled-/);
  });

  for (const scene of COMPILED_SCENES) {
    it(`assembles ${scene.name} to the same 4096 bytes as DASM`, (context) => {
      // Built whether or not DASM ran, so a scene listed as compiled that no
      // longer builds is red locally too.
      const mine = compiled(scene).rom;
      expect(mine.length).toBe(4096);
      const reference = dasmOutput(scene.name);
      if (!reference) {
        // build/reference/<name>.bin absent: DASM has not been run on
        // build/compiled/<name>.asm. CI's dasm-parity job runs it.
        context.skip(
          `no build/reference/${scene.name}.bin: DASM has not assembled it; CI's dasm-parity job does`,
        );
        return;
      }
      expect(firstDifference(mine, reference)).toBeNull();
    });

    it(`the assembly DASM read for ${scene.name} is today's`, (context) => {
      const path = `${root}/build/compiled/${scene.name}.asm`;
      if (!existsSync(path)) {
        // Not written: run npx tsx tools/compiled-asm.ts. A stale file would
        // let DASM agree with yesterday's compiler, so when it exists it must
        // be exactly what the compiler emits today.
        context.skip(`no build/compiled/${scene.name}.asm: run npx tsx tools/compiled-asm.ts`);
        return;
      }
      expect(readFileSync(path, 'utf8')).toBe(compiled(scene).source);
    });
  }
});

/**
 * Every committed `.p1` is accounted for: built (and so held to DASM above),
 * or refused with the code it is listed under. A scene the compiler starts or
 * stops refusing is then a visible change to a list, never a silent exclusion.
 */
describe('every committed .p1 is accounted for', () => {
  const { examples, fixtures } = committedScenes();

  it('every committed .p1 is either compiled or refused with its code', () => {
    // Without these, an empty glob would find nothing wrong.
    expect(examples.length).toBeGreaterThanOrEqual(2);
    expect(fixtures.length).toBeGreaterThanOrEqual(1);
    expect(fixtures).toContain('tests/fixtures/p1/frog-crossing-surface.p1');
    expect(
      sceneProblems([...examples, ...fixtures], COMPILED_SCENES, REFUSED_SCENES, refusalCode),
    ).toEqual([]);
  });

  it('every example is in the ROM manifest CASES, full and --static, or refused', () => {
    expect(examples).toContain('examples/rally/rally.p1');
    expect(manifestProblems(examples, CASES, REFUSED_SCENES)).toEqual([]);
  });

  it('names an example missing from CASES', () => {
    const cases = CASES.filter((c) => c.name !== 'rally.static.bin');
    expect(cases).toHaveLength(CASES.length - 1);
    expect(manifestProblems(examples, cases, REFUSED_SCENES)).toEqual([
      'examples/rally/rally.p1 has no --static case in the ROM manifest CASES',
    ]);
  });

  it('names a refused fixture missing from REFUSED_SCENES', () => {
    const fixture = 'tests/fixtures/p1/lanes/one-lane.p1';
    const refused: RefusedScene[] = REFUSED_SCENES.filter((s) => s.p1 !== fixture);
    expect(refused).toHaveLength(REFUSED_SCENES.length - 1);
    expect(
      sceneProblems([...examples, ...fixtures], COMPILED_SCENES, refused, refusalCode),
    ).toEqual([`${fixture} is neither compiled nor refused`]);
  });

  it('names a refused scene listed under another code', () => {
    const refused = REFUSED_SCENES.map((s) => ({ ...s, code: 'E999' }));
    const problems = sceneProblems(
      [...examples, ...fixtures],
      COMPILED_SCENES,
      refused,
      refusalCode,
    );
    expect(problems.length).toBe(refused.length);
    expect(problems[0]).toMatch(/is refused with E\d+, but listed under E999$/);
  });
});
