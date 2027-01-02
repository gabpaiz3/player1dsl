import type { Program } from './ast.ts';

/** Where a node was written, which is not part of what it says. */
const PLACES: ReadonlySet<string> = new Set(['span', 'colorSpan']);

function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  if (a instanceof Map || b instanceof Map)
    return a instanceof Map && b instanceof Map && same([...a], [...b]);
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  return [...keys].every((key) => PLACES.has(key) || same(left[key], right[key]));
}

/** Whether two sources say the same thing, comments included, wherever they write it. */
export function sameProgram(a: Program, b: Program): boolean {
  return same(a, b);
}
