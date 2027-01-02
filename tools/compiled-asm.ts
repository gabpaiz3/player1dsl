/**
 * The compiler's own assembly, written out for DASM.
 *
 *   npx tsx tools/compiled-asm.ts
 *
 * Writes build/compiled/<name>.asm for every scene in COMPILED_SCENES, exactly
 * as `build()` returns it. CI's `dasm-parity` job then assembles each with
 * tools/build-asm.sh into build/reference/<name>.bin, and
 * packages/assembler/test/dasm-parity.test.ts compares our bytes against DASM's.
 * Until lane crossing's phase C, parity covered only hand-written assembly, and
 * the compiler's output had never been through a second assembler.
 *
 * Every committed `.p1` is in one of two lists: COMPILED_SCENES, which builds,
 * or REFUSED_SCENES, refused with the code it is listed under. The parity test
 * holds the glob of committed `.p1` files to those lists, so a scene the
 * compiler starts or stops refusing is a visible change here, never a silent
 * exclusion.
 */

import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type BuildResult, build, check } from '../packages/compiler/src/index.ts';
import { P1Error, parse } from '../packages/parser/src/index.ts';
import type { RomCase } from './rom-manifest.ts';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

/** A committed `.p1` that builds, and the name its assembly and ROM are written under. */
export interface CompiledScene {
  /** Starts `compiled-`, so it never collides with a fixture's build/reference/<name>.bin. */
  readonly name: string;
  /** From the repository root, with forward slashes. */
  readonly p1: string;
  readonly static: boolean;
}

/** A committed `.p1` the compiler refuses, with the one code it is refused with. */
export interface RefusedScene {
  readonly p1: string;
  readonly code: string;
}

export const COMPILED_SCENES: readonly CompiledScene[] = [
  { name: 'compiled-tank-arena', p1: 'examples/tank-arena/tank-arena.p1', static: false },
  { name: 'compiled-tank-arena.static', p1: 'examples/tank-arena/tank-arena.p1', static: true },
  { name: 'compiled-rally', p1: 'examples/rally/rally.p1', static: false },
  { name: 'compiled-rally.static', p1: 'examples/rally/rally.p1', static: true },
  {
    name: 'compiled-frog-crossing',
    p1: 'examples/frog-crossing/frog-crossing.p1',
    static: false,
  },
  {
    name: 'compiled-frog-crossing.static',
    p1: 'examples/frog-crossing/frog-crossing.p1',
    static: true,
  },
  { name: 'compiled-rally-surface', p1: 'tests/fixtures/p1/rally-surface.p1', static: false },
  {
    name: 'compiled-rally-surface.static',
    p1: 'tests/fixtures/p1/rally-surface.p1',
    static: true,
  },
  // Lane crossing phase D lowers the lanes rules: both build in full.
  {
    name: 'compiled-frog-crossing-surface',
    p1: 'tests/fixtures/p1/frog-crossing-surface.p1',
    static: false,
  },
  {
    name: 'compiled-frog-crossing-reference',
    p1: 'tests/fixtures/p1/frog-crossing-reference.p1',
    static: false,
  },
  {
    name: 'compiled-frog-crossing-surface.static',
    p1: 'tests/fixtures/p1/frog-crossing-surface.p1',
    static: true,
  },
  {
    name: 'compiled-frog-crossing-reference.static',
    p1: 'tests/fixtures/p1/frog-crossing-reference.p1',
    static: true,
  },
  // Lives and game over, phase 3: a two-armed blank and overscan, and the icon tables.
  { name: 'compiled-frog-lives', p1: 'tests/fixtures/p1/lives/frog-lives.p1', static: false },
  { name: 'compiled-frog-lives.static', p1: 'tests/fixtures/p1/lives/frog-lives.p1', static: true },
  {
    name: 'compiled-frog-lives-digit',
    p1: 'tests/fixtures/p1/lives/frog-lives-digit.p1',
    static: false,
  },
  {
    name: 'compiled-frog-lives-digit.static',
    p1: 'tests/fixtures/p1/lives/frog-lives-digit.p1',
    static: true,
  },
  { name: 'compiled-rally-lives', p1: 'tests/fixtures/p1/lives/rally-lives.p1', static: false },
  {
    name: 'compiled-rally-lives.static',
    p1: 'tests/fixtures/p1/lives/rally-lives.p1',
    static: true,
  },
  // Sound, phase 2: the player after a game-over gate, and with none.
  { name: 'compiled-sounds', p1: 'tests/fixtures/p1/sounds.p1', static: false },
  { name: 'compiled-sounds.static', p1: 'tests/fixtures/p1/sounds.p1', static: true },
  { name: 'compiled-sounds-field', p1: 'tests/fixtures/p1/sounds-field.p1', static: false },
  {
    name: 'compiled-sounds-field.static',
    p1: 'tests/fixtures/p1/sounds-field.p1',
    static: true,
  },
  // Sound, phase 4: tank-arena with no sound, for the comparison with the hand-written ROM.
  {
    name: 'compiled-tank-arena-silent',
    p1: 'tests/fixtures/p1/tank-arena-silent.p1',
    static: false,
  },
  { name: 'compiled-hits-only', p1: 'tests/fixtures/p1/lanes/hits-only.p1', static: false },
  {
    name: 'compiled-uneven.static',
    p1: 'tests/fixtures/p1/lanes/uneven.p1',
    static: true,
  },
  {
    name: 'compiled-max-art.static',
    p1: 'tests/fixtures/p1/lanes/max-art.p1',
    static: true,
  },
  {
    name: 'compiled-all-at-159.static',
    p1: 'tests/fixtures/p1/lanes/all-at-159.p1',
    static: true,
  },
  {
    name: 'compiled-two-lanes.static',
    p1: 'tests/fixtures/p1/lanes/two-lanes.p1',
    static: true,
  },
  {
    name: 'compiled-one-score.static',
    p1: 'tests/fixtures/p1/lanes/one-score.p1',
    static: true,
  },
  {
    name: 'compiled-no-hud.static',
    p1: 'tests/fixtures/p1/lanes/no-hud.p1',
    static: true,
  },
];

/**
 * Refused by a `--static` build, the most a scene can ask of the compiler. A
 * full build may refuse more (a rule not yet lowered); that is `p1 build`'s
 * own test, not this list's.
 */
export const REFUSED_SCENES: readonly RefusedScene[] = [
  { p1: 'tests/fixtures/p1/lanes/one-lane.p1', code: 'E517' },
];

/** One scene, built as `p1 build` builds it. */
export function compileScene(scene: CompiledScene): BuildResult {
  const text = readFileSync(join(ROOT, scene.p1), 'utf8');
  return build(check(parse(text, scene.p1)), { static: scene.static });
}

/**
 * The code a `--static` build refuses a `.p1` with, or null if it builds.
 * Several codes are joined with commas, so a list entry naming one of them
 * does not pass for a scene refused with two.
 */
export function refusalCode(p1: string): string | null {
  try {
    compileScene({ name: 'refusal', p1, static: true });
    return null;
  } catch (error) {
    if (error instanceof P1Error) return error.diagnostics.map((d) => d.code).join(',');
    throw error;
  }
}

function p1Files(directory: string, recursive: boolean): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(join(ROOT, directory)).sort()) {
    const path = `${directory}/${entry}`;
    if (statSync(join(ROOT, path)).isDirectory()) {
      if (recursive) found.push(...p1Files(path, true));
    } else if (entry.endsWith('.p1')) {
      found.push(path);
    }
  }
  return found;
}

/**
 * Every committed `.p1`: `examples/*\/*.p1`, and `tests/fixtures/p1/` all the
 * way down, so `tests/fixtures/p1/lanes/` is covered.
 */
export function committedScenes(): { examples: string[]; fixtures: string[] } {
  const examples = readdirSync(join(ROOT, 'examples'))
    .sort()
    .filter((dir) => statSync(join(ROOT, 'examples', dir)).isDirectory())
    .flatMap((dir) => p1Files(`examples/${dir}`, false));
  return { examples, fixtures: p1Files('tests/fixtures/p1', true) };
}

/** Every way the committed files and the two lists disagree; empty if none. */
export function sceneProblems(
  files: readonly string[],
  compiled: readonly CompiledScene[],
  refused: readonly RefusedScene[],
  codeOf: (p1: string) => string | null,
): string[] {
  const problems: string[] = [];
  for (const file of files) {
    const built = compiled.some((s) => s.p1 === file);
    const listed = refused.filter((s) => s.p1 === file);
    if (built && listed.length > 0) {
      problems.push(`${file} is listed as both compiled and refused`);
      continue;
    }
    if (!built && listed.length === 0) {
      problems.push(`${file} is neither compiled nor refused`);
      continue;
    }
    if (listed.length > 1) problems.push(`${file} is refused twice`);
    const code = codeOf(file);
    const [entry] = listed;
    if (entry && code === null) {
      problems.push(`${file} builds, but is listed as refused with ${entry.code}`);
    } else if (entry && code !== entry.code) {
      problems.push(`${file} is refused with ${code}, but listed under ${entry.code}`);
    } else if (built && code !== null) {
      problems.push(`${file} is listed as compiled, but is refused with ${code}`);
    }
  }
  for (const scene of [...compiled, ...refused]) {
    if (!files.includes(scene.p1)) problems.push(`${scene.p1} is listed, but not committed`);
  }
  return problems;
}

/** The `.p1` a manifest case builds: its path, or the one `.p1` in its directory. */
function caseP1(example: string): string {
  if (example.endsWith('.p1')) return example;
  const [only, ...more] = p1Files(example, false);
  if (!only || more.length > 0) throw new Error(`${example} does not hold exactly one .p1`);
  return only;
}

/** Every example with no full or no `--static` line in CASES, unless refused. */
export function manifestProblems(
  examples: readonly string[],
  cases: readonly RomCase[],
  refused: readonly RefusedScene[],
): string[] {
  const problems: string[] = [];
  for (const example of examples) {
    if (refused.some((s) => s.p1 === example)) continue;
    for (const isStatic of [false, true]) {
      const covered = cases.some((c) => c.static === isStatic && caseP1(c.example) === example);
      if (!covered) {
        problems.push(
          `${example} has no ${isStatic ? '--static' : 'full'} case in the ROM manifest CASES`,
        );
      }
    }
  }
  return problems;
}

/** Writes build/compiled/<name>.asm for every compiled scene. */
function main(): void {
  const out = join(ROOT, 'build', 'compiled');
  mkdirSync(out, { recursive: true });
  for (const scene of COMPILED_SCENES) {
    const path = join(out, `${scene.name}.asm`);
    writeFileSync(path, compileScene(scene).source, 'utf8');
    console.log(`wrote ${relative(ROOT, path)}`);
  }
}

// Only when run, never when the parity test imports the lists.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
