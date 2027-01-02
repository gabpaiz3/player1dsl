/**
 * The ROM fingerprints: every example built twice, and both builds held to the
 * SHA-256 manifest committed at tests/goldens/roms.sha256.
 *
 * Two checks, and they catch different things:
 *
 * - **Twice, in separate processes.** AGENTS.md requires the same source and
 *   tool version to produce the same ROM and report. A build that reads the
 *   clock, a random number, or the order of something unordered differs from
 *   itself, so each build runs twice, each in a fresh process and its own empty
 *   working directory, and the ROM bytes AND everything the CLI prints (the
 *   ledger and the vertical-blank budget are the report; `p1 check` prints the
 *   RAM map) must agree byte for byte. The output path is the same relative name
 *   in both directories, so the "wrote" line agrees too and nothing is
 *   normalised away.
 * - **Against the manifest.** A deterministic build can still change. The
 *   manifest pins what each example compiles to, so a change to the compiler or
 *   an example that moves a single ROM byte is seen, and has to be recorded on
 *   purpose.
 *
 *   npm run rom-manifest                 builds, and checks both
 *   npm run rom-manifest -- --write      builds, checks they agree with
 *                                        themselves, and writes the manifest
 *   ... --manifest <path>                reads or writes <path> instead
 *                                        (`--manifest=<path>` too)
 *
 * When writing it again is legitimate: docs/testing.md, "Goldens".
 */

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { argValue, names, repeatedFlag, unknownArg } from './args.ts';

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
const TSX = join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
export const CLI = join(ROOT, 'packages', 'cli', 'src', 'main.ts');
export const MANIFEST = join(ROOT, 'tests', 'goldens', 'roms.sha256');

/** One ROM the manifest records: an example, built with or without rules. */
export interface RomCase {
  /** The manifest's name for it. */
  readonly name: string;
  /** The example directory, or a `.p1` (`p1 build` takes either), from the repository root. */
  readonly example: string;
  readonly static: boolean;
}

export const CASES: readonly RomCase[] = [
  { name: 'rally.bin', example: 'examples/rally', static: false },
  { name: 'rally.static.bin', example: 'examples/rally', static: true },
  { name: 'tank-arena.bin', example: 'examples/tank-arena', static: false },
  { name: 'tank-arena.static.bin', example: 'examples/tank-arena', static: true },
  { name: 'frog-crossing.bin', example: 'examples/frog-crossing', static: false },
  { name: 'frog-crossing.static.bin', example: 'examples/frog-crossing', static: true },
  {
    name: 'frog-crossing-surface.bin',
    example: 'tests/fixtures/p1/frog-crossing-surface.p1',
    static: false,
  },
  {
    name: 'frog-crossing-reference.bin',
    example: 'tests/fixtures/p1/frog-crossing-reference.p1',
    static: false,
  },
  {
    name: 'frog-crossing-surface.static.bin',
    example: 'tests/fixtures/p1/frog-crossing-surface.p1',
    static: true,
  },
  {
    name: 'frog-crossing-reference.static.bin',
    example: 'tests/fixtures/p1/frog-crossing-reference.p1',
    static: true,
  },
  { name: 'hits-only.bin', example: 'tests/fixtures/p1/lanes/hits-only.p1', static: false },
  { name: 'uneven.static.bin', example: 'tests/fixtures/p1/lanes/uneven.p1', static: true },
  { name: 'max-art.static.bin', example: 'tests/fixtures/p1/lanes/max-art.p1', static: true },
  { name: 'all-at-159.static.bin', example: 'tests/fixtures/p1/lanes/all-at-159.p1', static: true },
  { name: 'two-lanes.static.bin', example: 'tests/fixtures/p1/lanes/two-lanes.p1', static: true },
  { name: 'one-score.static.bin', example: 'tests/fixtures/p1/lanes/one-score.p1', static: true },
  { name: 'no-hud.static.bin', example: 'tests/fixtures/p1/lanes/no-hud.p1', static: true },
  { name: 'frog-lives.bin', example: 'tests/fixtures/p1/lives/frog-lives.p1', static: false },
  { name: 'frog-lives.static.bin', example: 'tests/fixtures/p1/lives/frog-lives.p1', static: true },
  {
    name: 'frog-lives-digit.bin',
    example: 'tests/fixtures/p1/lives/frog-lives-digit.p1',
    static: false,
  },
  {
    name: 'frog-lives-digit.static.bin',
    example: 'tests/fixtures/p1/lives/frog-lives-digit.p1',
    static: true,
  },
  {
    name: 'tank-arena-silent.bin',
    example: 'tests/fixtures/p1/tank-arena-silent.p1',
    static: false,
  },
  { name: 'rally-lives.bin', example: 'tests/fixtures/p1/lives/rally-lives.p1', static: false },
  {
    name: 'rally-lives.static.bin',
    example: 'tests/fixtures/p1/lives/rally-lives.p1',
    static: true,
  },
  { name: 'sounds.bin', example: 'tests/fixtures/p1/sounds.p1', static: false },
  { name: 'sounds.static.bin', example: 'tests/fixtures/p1/sounds.p1', static: true },
  { name: 'sounds-field.bin', example: 'tests/fixtures/p1/sounds-field.p1', static: false },
  { name: 'sounds-field.static.bin', example: 'tests/fixtures/p1/sounds-field.p1', static: true },
];

/** What one CLI run left behind. */
interface Run {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly rom: Buffer | null;
}

function runCli(cli: string, args: readonly string[]): Promise<Run> {
  const cwd = mkdtempSync(join(tmpdir(), 'p1-rom-'));
  return new Promise((done, fail) => {
    const child = spawn(process.execPath, [TSX, cli, ...args], { cwd });
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    child.stdout.on('data', (chunk: Buffer) => out.push(chunk));
    child.stderr.on('data', (chunk: Buffer) => err.push(chunk));
    child.on('error', fail);
    child.on('close', (status) => {
      let rom: Buffer | null = null;
      try {
        rom = readFileSync(join(cwd, 'rom.bin'));
      } catch {
        // `p1 check` writes nothing, and a failed build may not have.
      }
      rmSync(cwd, { recursive: true, force: true });
      done({
        status,
        stdout: Buffer.concat(out).toString('utf8'),
        stderr: Buffer.concat(err).toString('utf8'),
        rom,
      });
    });
  });
}

/** Where two byte strings first differ, or null if they are the same. */
export function firstDifference(a: Uint8Array, b: Uint8Array): number | null {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return i;
  return a.length === b.length ? null : n;
}

/** The first line two texts differ on, quoted from both, or null. */
function firstLineDifference(a: string, b: string): string | null {
  if (a === b) return null;
  const x = a.split('\n');
  const y = b.split('\n');
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if (x[i] !== y[i]) {
      return `line ${i + 1}: ${JSON.stringify(x[i] ?? null)} then ${JSON.stringify(y[i] ?? null)}`;
    }
  }
  return 'they differ in line endings only';
}

export const sha256 = (bytes: Uint8Array): string =>
  createHash('sha256').update(bytes).digest('hex');

/**
 * `sha256sum`'s format: a hash, two spaces, a name. Lines starting `#` are
 * comments, which `sha256sum -c` warns about and skips.
 */
export function parseManifest(text: string): Map<string, string> {
  const entries = new Map<string, string>();
  for (const [i, line] of text.split('\n').entries()) {
    if (line.trim() === '' || line.startsWith('#')) continue;
    const match = /^([0-9a-f]{64}) {2}(\S+)$/.exec(line);
    if (!match?.[1] || !match[2]) {
      throw new Error(`roms.sha256 line ${i + 1} is not "<sha256>  <name>": ${line}`);
    }
    if (entries.has(match[2])) throw new Error(`roms.sha256 names ${match[2]} twice`);
    entries.set(match[2], match[1]);
  }
  return entries;
}

export function serialiseManifest(entries: ReadonlyMap<string, string>): string {
  const names = [...entries.keys()].sort();
  return [
    '# SHA-256 of each example ROM, as `p1 build` writes it. Generated by',
    '# `npm run rom-manifest -- --write`; checked in CI by `npm run rom-manifest`.',
    '# Write it again only for a ROM change that is meant: docs/testing.md, "Goldens".',
    ...names.map((name) => `${entries.get(name)}  ${name}`),
    '',
  ].join('\n');
}

/** Every way the built hashes disagree with the manifest's; empty if none. */
export function compareManifest(
  expected: ReadonlyMap<string, string>,
  actual: ReadonlyMap<string, string>,
): string[] {
  const problems: string[] = [];
  for (const [name, hash] of actual) {
    const want = expected.get(name);
    if (want === undefined) problems.push(`${name} is built but not in the manifest`);
    else if (want !== hash) problems.push(`${name}: manifest ${want}, built ${hash}`);
  }
  for (const name of expected.keys()) {
    if (!actual.has(name)) problems.push(`${name} is in the manifest but nothing builds it`);
  }
  return problems;
}

export interface RomManifestOptions {
  readonly argv: readonly string[];
  /** The CLI entry point. Tests substitute one that misbehaves on purpose. */
  readonly cli?: string;
  readonly cases?: readonly RomCase[];
  readonly log?: (line: string) => void;
}

/** Runs the check, or writes the manifest with `--write`. Returns an exit code. */
export async function runRomManifest(options: RomManifestOptions): Promise<number> {
  const { argv, cli = CLI, cases = CASES } = options;
  const log = options.log ?? ((line: string) => console.log(line));
  // Before any work. `--manifest=x` was not read, so `--write --manifest=x`
  // would have replaced the committed manifest.
  const unknown = unknownArg(argv, ['--write'], ['--manifest']);
  if (unknown !== null) {
    log(`unknown argument ${unknown}: expected --write and --manifest <path>`);
    return 2;
  }
  const twice = repeatedFlag(argv, ['--write'], ['--manifest']);
  if (twice !== null) {
    log(`${twice} is given twice`);
    return 2;
  }
  const write = argv.includes('--write');
  const manifestArg = argValue(argv, '--manifest');
  if (manifestArg !== undefined && !names(manifestArg)) {
    log('--manifest needs a path');
    return 2;
  }
  const manifestPath = manifestArg ?? MANIFEST;

  // Both runs of everything at once: separate processes either way, and eight
  // builds one after another take most of a minute on a slow machine.
  const builds = cases.map((c) => {
    const args = [
      'build',
      join(ROOT, c.example),
      ...(c.static ? ['--static'] : []),
      '-o',
      'rom.bin',
    ];
    return Promise.all([runCli(cli, args), runCli(cli, args)]);
  });
  const examples = [...new Set(cases.map((c) => c.example))];
  const checks = examples.map((example) => {
    const args = ['check', join(ROOT, example)];
    return Promise.all([runCli(cli, args), runCli(cli, args)]);
  });

  const problems: string[] = [];
  const built = new Map<string, string>();
  for (const [i, pair] of (await Promise.all(builds)).entries()) {
    const c = cases[i] as RomCase;
    const label = `${c.example}${c.static ? ' --static' : ''}`;
    const [first, second] = pair;
    if (first.status !== 0 || second.status !== 0 || !first.rom || !second.rom) {
      problems.push(`${label} did not build: ${(first.stderr || second.stderr).trim()}`);
      continue;
    }
    const byte = firstDifference(first.rom, second.rom);
    if (byte !== null) {
      problems.push(`${label} is not deterministic: the two ROMs differ first at byte ${byte}`);
    }
    const said = firstLineDifference(first.stdout, second.stdout);
    if (said) problems.push(`${label} printed a different report the second time, ${said}`);
    built.set(c.name, sha256(first.rom));
  }
  for (const [i, pair] of (await Promise.all(checks)).entries()) {
    const [first, second] = pair;
    const said = firstLineDifference(
      `${first.status}\n${first.stdout}${first.stderr}`,
      `${second.status}\n${second.stdout}${second.stderr}`,
    );
    if (said) problems.push(`p1 check ${examples[i]} differed the second time, ${said}`);
  }

  // Nothing built is nothing checked: a manifest compared against an empty
  // build would pass by finding nothing wrong.
  if (problems.length === 0 && built.size !== cases.length) {
    problems.push(`built ${built.size} ROMs, expected ${cases.length}`);
  }

  if (problems.length === 0) {
    if (write) {
      writeFileSync(manifestPath, serialiseManifest(built), 'utf8');
      log(`wrote ${relative(ROOT, manifestPath)}: ${built.size} ROMs, each built twice alike`);
      return 0;
    }
    let expected: Map<string, string>;
    try {
      expected = parseManifest(readFileSync(manifestPath, 'utf8'));
    } catch (error) {
      log(error instanceof Error ? error.message : String(error));
      return 1;
    }
    problems.push(...compareManifest(expected, built));
  }

  if (problems.length > 0) {
    for (const problem of problems) log(problem);
    log('');
    log(
      write
        ? 'manifest NOT written: the builds disagree with themselves'
        : 'ROM fingerprints FAILED. If the change is meant, see docs/testing.md, "Goldens".',
    );
    return 1;
  }
  log(`${built.size} ROMs built twice alike, and match ${relative(ROOT, manifestPath)}`);
  return 0;
}
