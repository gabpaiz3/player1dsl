/**
 * The `p1` command line.
 *
 * `run` returns the exit code and never calls process.exit, so the CLI is
 * testable without spawning a process. `main.ts` is the thin shell that does.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import {
  allocateGameRam,
  build,
  buildLedger,
  check,
  checkLayout,
  checkRomSize,
  formatLedger,
  framesOfSound,
  type GameIr,
  holderName,
  kernelObjects,
  layout,
  SOUND_FRAMES,
} from '@player1dsl/compiler';
import {
  type Diagnostic,
  format,
  formatDiagnostic,
  P1Error,
  type Program,
  parse,
  sameProgram,
} from '@player1dsl/parser';

const USAGE = [
  'usage: p1 <command> [path]',
  '',
  '  check <path>    parse, type-check, and report the RAM and scanline budgets',
  '  fmt <path>      rewrite the file in canonical form',
  '  fmt --check     report whether formatting would change anything',
  '  build <path>    compile to a ROM: [--static] [-o|--output <file>]',
].join('\n');

function isP1Error(error: unknown): error is P1Error {
  return error instanceof P1Error;
}

function reportDiagnostics(diagnostics: readonly Diagnostic[], sources: Map<string, string>): void {
  for (const diagnostic of diagnostics) {
    console.error(formatDiagnostic(diagnostic, sources.get(diagnostic.span.file) ?? ''));
    console.error('');
  }
  console.error(`${diagnostics.length} error${diagnostics.length === 1 ? '' : 's'}`);
}

/** How much of the sound there is room for a game uses. Nothing for a game with none. */
function reportSound(game: GameIr): void {
  const frames = framesOfSound(game);
  if (frames === 0) return;
  console.log('');
  console.log(`  sound: ${frames} of ${SOUND_FRAMES} frames`);
}

/**
 * Resolve a path to a single `.p1` file.
 *
 * More than one candidate is an error rather than a guess: picking one silently
 * means a build that compiles a different file than the author meant.
 */
function resolveSource(path: string): string {
  if (!existsSync(path)) throw new Error(`no such file or directory: ${path}`);
  if (!statSync(path).isDirectory()) return path;

  const candidates = readdirSync(path).filter((f) => f.endsWith('.p1'));
  if (candidates.length === 1) return join(path, candidates[0] as string);
  if (candidates.length === 0) throw new Error(`no .p1 file in ${path}`);
  throw new Error(`E401: ${candidates.length} .p1 files in ${path}; name the one to use`);
}

/**
 * The flags each command takes. Another command's flag is refused, not ignored:
 * `check ... -o x` exited 0 having written nothing, and `build --check` built.
 */
const TAKES: Readonly<Record<'check' | 'fmt' | 'build', readonly string[]>> = {
  check: [],
  fmt: ['--check'],
  build: ['--static', '-o', '--output'],
};
const FLAGS: readonly string[] = ['--check', '--static', '-o', '--output'];

/** LANG-3: whether what `p1 fmt` is about to write over the author's file says what the file did. */
function readsBackAs(program: Program, text: string, path: string): boolean {
  try {
    return sameProgram(parse(text, path), program);
  } catch (error) {
    if (isP1Error(error)) return false;
    throw error;
  }
}

export async function run(argv: readonly string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (command !== 'check' && command !== 'fmt' && command !== 'build') {
    console.error(USAGE);
    return 2;
  }

  // Every flag is read here or refused. `-o=x` and `--output=x` used to be
  // dropped as unknown, and the ROM went to build/<name>.bin without a word.
  let checkOnly = false;
  let staticOnly = false;
  let output: string | null = null;
  const positional: string[] = [];
  for (let i = 0; i < rest.length; i += 1) {
    const arg = rest[i] ?? '';
    const joined = /^(-o|--output)=(.*)$/.exec(arg);
    const flag = joined?.[1] ?? arg;
    if (FLAGS.includes(flag) && !TAKES[command].includes(flag)) {
      console.error(`p1 ${command} does not take ${flag}`);
      console.error(USAGE);
      return 2;
    }
    if (arg === '--check') checkOnly = true;
    else if (arg === '--static') staticOnly = true;
    else if (arg === '-o' || arg === '--output' || joined) {
      if (!joined) i += 1;
      const value = joined ? (joined[2] ?? '') : (rest[i] ?? '');
      if (!/^\s*[^\s-]/.test(value)) {
        console.error(`${joined?.[1] ?? arg} needs a file after it`);
        return 2;
      }
      output = value;
    } else if (arg.startsWith('-')) {
      console.error(`unknown option ${arg}`);
      console.error(USAGE);
      return 2;
    } else positional.push(arg);
  }
  const target = positional[0];
  if (!target) {
    console.error(USAGE);
    return 2;
  }

  let path: string;
  try {
    path = resolveSource(target);
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }

  const source = readFileSync(path, 'utf8');
  const sources = new Map([[path, source]]);

  try {
    const program = parse(source, path);

    if (command === 'fmt') {
      const formatted = format(program);
      if (!readsBackAs(program, formatted, path)) {
        console.error(
          `${path} was left as it is: formatted, it would not be the same game. ` +
            'That is a fault in `p1 fmt`, and not in your file',
        );
        return 1;
      }
      if (checkOnly) {
        if (formatted === source) {
          console.log(`${path} is already formatted`);
          return 0;
        }
        console.error(`${path} would be reformatted`);
        return 1;
      }
      if (formatted !== source) {
        writeFileSync(path, formatted, 'utf8');
        console.log(`formatted ${path}`);
      } else {
        console.log(`${path} is already formatted`);
      }
      return 0;
    }

    const ir = check(program);

    if (command === 'build') {
      // `--static` renders the scene's initial state and nothing else. It stays
      // reachable BY NAME rather than becoming the default, because
      // static-build.test.ts compares it against golden frame 0 and a flag that
      // silently started meaning "with rules" would leave that test measuring
      // something else while still passing.
      const { rom, ledger, budget } = build(ir, { static: staticOnly });
      const out = output ?? join('build', `${basename(path).replace(/\.p1$/, '')}.bin`);
      mkdirSync(dirname(out), { recursive: true });
      writeFileSync(out, rom);

      console.log(`${ir.title} -- ${ir.target} ${ir.cartridge}`);
      console.log('');
      console.log(formatLedger(ledger));
      console.log('');
      console.log(
        `  vertical blank: ${budget.spent} of ${budget.available} cycles spent, ` +
          `${budget.free} free`,
      );
      // `--static` plays nothing, so it uses none of them.
      if (!staticOnly) reportSound(ir);
      console.log('');
      console.log(`wrote ${out}: ${rom.byteLength} bytes`);
      return 0;
    }

    // The SAME allocation the build makes, kernel scratch included. A map that
    // listed only the declared variables would report free bytes `p1 build` has
    // already spent, which is the disagreement one allocator exists to prevent.
    const ir_layout = layout(ir.scene, ir.sprites);
    const ram = allocateGameRam(ir, kernelObjects(ir_layout, ir.scene), ir.scene.scores.length);

    console.log(`${ir.title} -- ${ir.target} ${ir.cartridge}`);
    console.log('');
    console.log('RAM map');
    for (const [name, address] of ram.slots) {
      const variable = ir.variables.find((v) => v.name === name);
      console.log(
        `  $${address.toString(16).toUpperCase()}  ${name.padEnd(16)} ` +
          `${variable?.type ?? 'byte'} = ${variable?.initial ?? 0}` +
          `${variable ? '' : '   (kernel scratch)'}`,
      );
    }
    console.log('');
    console.log(
      `  ${ram.used} bytes used, ${ram.stackReserved} reserved for the stack, ${ram.free} free`,
    );
    reportSound(ir);

    // The ledger is a hard gate: buildLedger throws rather than returning a
    // short frame, so reaching this print means the frame balances. The catch
    // below already reports P1Error diagnostics and returns 1, so nothing new
    // is needed here.
    const ledger = buildLedger(ir_layout);
    checkLayout(ir, ir_layout, ledger);
    checkRomSize(ir);
    console.log('');
    console.log(formatLedger(ledger));

    // Which TIA object draws each logical holder. AGENTS.md keeps the
    // logical/physical split explicit, so the compiler's choice is printed
    // rather than left in the source -- a block becomes the ball here.
    console.log('');
    console.log('Objects');
    const vblank = new Set(ir_layout.vblank);
    for (const band of ir.scene.bands) {
      const bound = ir_layout.bindings.filter((b) => b.band === band.name);
      if (bound.length === 0) continue;
      const list = bound
        .map(
          (b) =>
            `${holderName(ir.scene, b.holder)} -> ${b.object}${vblank.has(b) ? ' (placed in vertical blank)' : ''}`,
        )
        .join(', ');
      console.log(`  ${band.name.padEnd(8)} ${list}`);
    }
    // A lanes block's two objects are placed by the lane kernel itself: the
    // crosser once, after the HUD (or in vertical blank, with no HUD), and P1
    // again at every traffic lane's boundary.
    const lanes = ir.scene.lanes;
    if (lanes) {
      const where = (holder: string) =>
        holder === 'traffic'
          ? 'placed at each traffic boundary'
          : ir_layout.vblank.some((b) => b.holder === holder)
            ? 'placed in vertical blank'
            : 'placed after the HUD';
      const list = ir_layout.bindings
        .filter((b) => b.band === lanes.name)
        .map((b) => `${b.holder} -> ${b.object} (${where(b.holder)})`)
        .join(', ');
      console.log(`  ${lanes.name.padEnd(8)} ${list}`);
    }
    return 0;
  } catch (error) {
    if (isP1Error(error)) {
      reportDiagnostics(error.diagnostics, sources);
      return 1;
    }
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
}
