import { readdirSync, readFileSync } from 'node:fs';
import { posix } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The playtester's worth is that it does not know how the compiler got its
 * answer. An ALLOWLIST rather than a list of forbidden names, so a new helper
 * that decides a bound or a rule is refused until somebody argues for it here.
 *
 * What each name is for:
 *   - compiler: `check` and `build` make the game and the ROM under test;
 *     `layout` says which TIA object draws whom (a claim the ROM is held to);
 *     the rest are types of the IR and the ledger. The lanes names, `CrosserIr` to
 *     `WhenReachesIr` and `Spacing`, are IR types too, for lane crossing's forms, and so are
 *     `PlayRule` and the three `Sound` ones: a sound as written, with none of its frames worked out.
 *   - runtime/font: the digit art, which is data, on a path that loads no
 *     emitter.
 *   - node:os, node:child_process, node:url: how many cores there are, and playing
 *     games on them. They know nothing of a game. `fork` may run only this module,
 *     `fork(fileURLToPath(import.meta.url), ...)`, and no string anywhere may name the
 *     compiler's or the runtime's files: otherwise a child process could run their
 *     code with no import to show it.
 *   - emulator: the machine, and what it says it did. `registerName` is for the messages
 *     `npm run look` refuses a ROM with.
 *   - node:path, node:zlib, and the rest of node:fs: `npm run look` takes its old picture away
 *     and saves the new one with them. They know nothing of a game.
 */
const ALLOWED: Readonly<Record<string, readonly string[]>> = {
  '@player1dsl/parser': ['parse', 'P1Error'],
  '@player1dsl/assembler': ['assembleSource'],
  '@player1dsl/compiler': [
    'build',
    'check',
    'layout',
    'ActorIr',
    'AssignRule',
    'CrosserIr',
    'Edge',
    'GameIr',
    'HopRule',
    'LaneIr',
    'LanesIr',
    'Ledger',
    'LedgerRow',
    'MoveRule',
    'PlayRule',
    'PlayfieldIr',
    'ReturnRule',
    'RuleAction',
    'ScoreIr',
    'SoundIr',
    'SoundKind',
    'SoundLineIr',
    'Spacing',
    'TrafficIr',
    'TrafficRule',
    'WhenHitsIr',
    'WhenReachesIr',
  ],
  '@player1dsl/emulator': ['FrameResult', 'Machine', 'Present', 'registerName'],
  '@player1dsl/runtime/font': ['DIGIT_FONT'],
  'node:child_process': ['fork'],
  'node:fs': ['mkdirSync', 'readFileSync', 'rmSync', 'statSync', 'writeFileSync'],
  'node:os': ['availableParallelism'],
  'node:path': ['basename', 'dirname'],
  'node:url': ['fileURLToPath'],
  'node:zlib': ['crc32', 'deflateSync'],
};

/**
 * The one thing a child process may run: this module itself, as `simulate-cores.ts`
 * does to play games on other cores. Anything else could be the compiler's code,
 * run where no import shows it.
 */
const SELF = /^\s*\(\s*fileURLToPath\s*\(\s*import\.meta\.url\s*\)\s*[,)]/;

/**
 * The one string allowed to name the runtime: the font's import path, which is data
 * on a path that loads no emitter. It is taken by the import check above, by name.
 */
const FONT = '@player1dsl/runtime/font';

/** A string that names the compiler's or the runtime's files, however it is written. */
function intoTheirs(literal: string): boolean {
  if (literal === FONT) return false;
  if (/(?:^|[/\\])(?:compiler|runtime)(?:[/\\]|$)/.test(literal)) return true;
  if (!literal.startsWith('.')) return false;
  const at = posix.normalize(posix.join('packages/playtest/src', literal.replace(/\\/g, '/')));
  return /^packages\/(?:compiler|runtime)(?:\/|$)/.test(at);
}

/** Everything in a module's text that reaches outside this package unallowed. */
function violations(text: string): string[] {
  const found: string[] = [];
  const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const statement = /\b(?:import|export)\b([^;'"]*?)\bfrom\s*['"]([^'"]+)['"]/g;
  let rest = code;
  /** What this module calls the names it imports from `node:child_process`, and `node:url`. */
  const processes: string[] = [];
  const urls: string[] = [];
  for (const [whole, clause = '', from = ''] of code.matchAll(statement)) {
    rest = rest.replace(whole, '');
    if (/^\.\/[\w-]+\.ts$/.test(from)) continue; // this package's own files
    const allowed = ALLOWED[from];
    const names = /^\s*(?:type\s*)?\{([^}]*)\}\s*$/.exec(clause)?.[1];
    if (!allowed || names === undefined) {
      found.push(`${clause.trim()} from ${from}`);
      continue;
    }
    for (const name of names.split(',').map((n) => n.trim())) {
      const [imported = '', local = imported] = name.replace(/^type\s+/, '').split(/\s+as\s+/);
      if (imported && !allowed.includes(imported)) found.push(`${imported} from ${from}`);
      if (from === 'node:child_process' && local) processes.push(local);
      if (from === 'node:url' && imported === 'fileURLToPath') urls.push(local);
    }
  }
  // Whatever is left that loads a module: `import 'x'`, `import('x')`, `require('x')`.
  for (const [other] of rest.matchAll(/\b(?:import|require)\s*\(?\s*['"`][^'"`]*/g)) {
    found.push(other);
    rest = rest.replace(other, ''); // reported once, here, and not again as a path
  }
  // And one whose argument is not a literal, which nothing above can read: what
  // `import(where)` loads is decided at run time, so it is refused unread.
  for (const [other] of rest.matchAll(/\b(?:import|require)\s*\(\s*[^)]*\)?/g)) {
    found.push(other);
  }
  // And `require.resolve` or `import.meta.resolve`, which can find a compiler file
  // with no import to show it: every one is refused, one finding each. This does
  // not catch `require['resolve']`, `import.meta['resolve']`, or a destructured
  // `const { resolve } = require` or `import.meta`. Like the rest of the scan, it
  // refuses the written forms and is not a sandbox.
  for (const [other] of rest.matchAll(/\b(?:require|import\.meta)\.resolve\b/g)) {
    found.push(other);
  }
  // A child process runs this module and nothing else, and only by the real
  // `fileURLToPath`: imported under its own name, and not one written here.
  for (const local of processes) {
    for (const use of rest.matchAll(new RegExp(`\\b${local}\\b`, 'g'))) {
      const after = rest.slice((use.index ?? 0) + local.length);
      if (!SELF.test(after)) found.push(`${local}${after.slice(0, 40)} from node:child_process`);
    }
    if (!urls.includes('fileURLToPath')) found.push(`${local} without fileURLToPath from node:url`);
    if (/\b(?:const|let|var|function|class)\s+fileURLToPath\b/.test(rest)) {
      found.push('a fileURLToPath written here, not node:url`s');
    }
  }
  // Second line: no string, template or URL that names their files, imported or not.
  const literal = /'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g;
  for (const [quoted] of rest.matchAll(literal)) {
    if (intoTheirs(quoted.slice(1, -1))) found.push(`a path into theirs: ${quoted}`);
  }
  return found;
}

describe('the playtester is independent of the compiler', () => {
  it('imports nothing that decides an answer the playtester checks', () => {
    const files = readdirSync('packages/playtest/src');
    expect(files).toContain('interpreter.ts');
    expect(files).toContain('geometry.ts');
    const texts = files.map((f) => readFileSync(`packages/playtest/src/${f}`, 'utf8'));
    // The scan finds the imports that ARE there, so an empty result means none are wrong.
    expect(texts.join('\n')).toContain("from '@player1dsl/compiler'");
    expect(files.flatMap((f, i) => violations(texts[i] ?? '').map((v) => `${f}: ${v}`))).toEqual(
      [],
    );
  });

  it.each([
    ["import { movementBounds } from '@player1dsl/runtime';", 'movementBounds'],
    ["import { build, lowerMove } from '@player1dsl/compiler';", 'lowerMove'],
    ["import {\n  build,\n  edgeRest as rest,\n} from '@player1dsl/compiler';", 'edgeRest'],
    ["import type { MovementBounds } from '@player1dsl/runtime';", 'MovementBounds'],
    ["import * as compiler from '@player1dsl/compiler';", '* as compiler'],
    ["import { lowerTouches } from '../../compiler/src/rules.ts';", 'rules.ts'],
    ["export { movementBounds } from '../../runtime/src/bounds.ts';", 'bounds.ts'],
    ["const { movementBounds } = await import('@player1dsl/runtime');", '@player1dsl/runtime'],
    ["import '@player1dsl/runtime';", '@player1dsl/runtime'],
    ['const { movementBounds } = await import(where);', 'import(where)'],
    ['const { rules } = require(where);', 'require(where)'],
    ['const at = require.resolve(where);', 'require.resolve'],
    ['const at = import.meta.resolve(where);', 'import.meta.resolve'],
  ])('refuses %s', (line, named) => {
    const found = violations(`import { build } from '@player1dsl/compiler';\n${line}\n`);
    expect(found).toHaveLength(1);
    expect(found[0]).toContain(named);
  });
  const URL_IMPORT = "import { fileURLToPath } from 'node:url';";
  const FORK = "import { fork } from 'node:child_process';";

  it.each([
    [
      'the audit`s first probe: an aliased fork of a compiler file',
      "import { fork as f2 } from 'node:child_process';\n" +
        "export const probe = () => f2('../../compiler/src/rules.ts', [], { execArgv: ['--import=tsx'] });",
      ["f2('../../compiler", "'../../compiler/src/rules.ts'"],
    ],
    [
      'the audit`s second probe: a fork of a URL into the compiler',
      `${FORK}\nexport const probe2 = () => fork(new URL('../../compiler/src/rules.ts', import.meta.url).pathname);`,
      ['fork(new URL', "'../../compiler/src/rules.ts'"],
    ],
    [
      'an aliased fork of something other than this module',
      `import { fork as run } from 'node:child_process';\n${URL_IMPORT}\nrun(where);`,
      ['run(where)'],
    ],
    [
      'a fork handed on under another name',
      `${FORK}\n${URL_IMPORT}\nconst run = fork;\nrun(fileURLToPath(import.meta.url));`,
      ['fork;'],
    ],
    [
      'a fork of this module by a fileURLToPath written here',
      `${FORK}\nconst fileURLToPath = () => where;\nfork(fileURLToPath(import.meta.url));`,
      ['without fileURLToPath', 'a fileURLToPath written here'],
    ],
    [
      'spawn of a compiler file',
      "import { spawn } from 'node:child_process';\nspawn('node', ['../../compiler/src/build.ts']);",
      ['spawn from node:child_process', "'../../compiler/src/build.ts'"],
    ],
    [
      'exec of a compiler file',
      "import { exec } from 'node:child_process';\nexec('tsx packages/compiler/src/build.ts');",
      ['exec from node:child_process', "'tsx packages/compiler/src/build.ts'"],
    ],
    [
      'a URL into the runtime',
      "const url = new URL('../../runtime/src/bounds.ts', import.meta.url);",
      ["'../../runtime/src/bounds.ts'"],
    ],
    [
      'a template literal path',
      // `${root}/...`, written so that this file holds no template placeholder of its own.
      `const at = \`$\{root}/packages/compiler/src/rules.ts\`;`,
      ['a path into theirs: `', '/packages/compiler/src/rules.ts`'],
    ],
    ['a path put together', "const at = join('..', '..', 'runtime', 'src');", ["'runtime'"]],
  ])('refuses %s', (_, lines, named) => {
    const found = violations(`import { build } from '@player1dsl/compiler';\n${lines}\n`);
    for (const name of named) expect(found.join('\n')).toContain(name);
  });

  it('allows the one fork there is, of this module, and the font`s path', () => {
    const self = [
      FORK,
      URL_IMPORT,
      "import { DIGIT_FONT } from '@player1dsl/runtime/font';",
      "const child = fork(fileURLToPath(import.meta.url), [OURS], { execArgv: ['--import=tsx'] });",
      'const again = fork( fileURLToPath( import.meta.url ) );',
    ];
    expect(violations(self.join('\n'))).toEqual([]);
  });
});
