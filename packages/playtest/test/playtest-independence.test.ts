import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * The playtester's worth is that it does not know how the compiler got its
 * answer. An ALLOWLIST rather than a list of forbidden names, so a new helper
 * that decides a bound or a rule is refused until somebody argues for it here.
 *
 * What each name is for:
 *   - compiler: `check` and `build` make the game and the ROM under test;
 *     `layout` says which TIA object draws whom (a claim the ROM is held to);
 *     the rest are types of the IR and the ledger.
 *   - runtime/font: the digit art, which is data, on a path that loads no
 *     emitter.
 *   - node:os, node:worker_threads: how many cores there are, and playing games on
 *     them. They know nothing of a game.
 */
const ALLOWED: Readonly<Record<string, readonly string[]>> = {
  '@player1dsl/parser': ['parse'],
  '@player1dsl/assembler': ['assembleSource'],
  '@player1dsl/compiler': [
    'build',
    'check',
    'layout',
    'ActorIr',
    'AssignRule',
    'Edge',
    'GameIr',
    'Ledger',
    'LedgerRow',
    'MoveRule',
    'PlayfieldIr',
    'RuleAction',
    'ScoreIr',
  ],
  '@player1dsl/emulator': ['FrameResult', 'Machine', 'Present'],
  '@player1dsl/runtime/font': ['DIGIT_FONT'],
  'node:fs': ['readFileSync'],
  'node:os': ['availableParallelism'],
  'node:worker_threads': ['isMainThread', 'parentPort', 'Worker', 'workerData'],
};

/** Everything in a module's text that reaches outside this package unallowed. */
function violations(text: string): string[] {
  const found: string[] = [];
  const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  const statement = /\b(?:import|export)\b([^;'"]*?)\bfrom\s*['"]([^'"]+)['"]/g;
  let rest = code;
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
      const imported = name.replace(/^type\s+/, '').split(/\s+as\s+/)[0] ?? '';
      if (imported && !allowed.includes(imported)) found.push(`${imported} from ${from}`);
    }
  }
  // Whatever is left that loads a module: `import 'x'`, `import('x')`, `require('x')`.
  for (const [other] of rest.matchAll(/\b(?:import|require)\s*\(?\s*['"`][^'"`]*/g)) {
    found.push(other);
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
  ])('refuses %s', (line, named) => {
    const found = violations(`import { build } from '@player1dsl/compiler';\n${line}\n`);
    expect(found).toHaveLength(1);
    expect(found[0]).toContain(named);
  });
});
