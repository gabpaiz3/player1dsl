import { readFileSync } from 'node:fs';

/**
 * Lane-crossing scenes for the compiler's tests, each one edit away from a
 * committed fixture, so a test names the one thing it changes.
 *
 * Every edit must match exactly once: an edit that silently missed would leave
 * the test running the unedited scene, and passing or failing for the wrong
 * reason (docs/testing.md, discipline 3).
 */

/** The .p1 in lanes.asm's header: phase B's reference frame. */
export const REFERENCE = 'tests/fixtures/p1/frog-crossing-reference.p1';
/** The design's whole example. */
export const DESIGN = 'tests/fixtures/p1/frog-crossing-surface.p1';
export const NO_HUD = 'tests/fixtures/p1/lanes/no-hud.p1';
export const ONE_LANE = 'tests/fixtures/p1/lanes/one-lane.p1';

export const read = (path: string): string => readFileSync(path, 'utf8');

/** Replace text that must occur exactly once. */
export function edit(text: string, from: string, to: string): string {
  const count = text.split(from).length - 1;
  if (count !== 1) throw new Error(`expected one "${from}", found ${count}`);
  return text.replace(from, to);
}

/** A sprite of `rows` rows, 8 wide, each row lit (so no row is mistaken for padding). */
export function sprite(name: string, rows: number): string {
  const art = Array.from({ length: rows }, (_, i) => (i % 2 === 0 ? 'XXXXXXXX' : '.XXXXXX.'));
  return [`sprite ${name} 8x${rows}:`, ...art.map((row) => `  ${row}`), ''].join('\n');
}

/** The scene with sprite `name` redrawn at `rows` rows. */
export function resize(text: string, name: string, rows: number): string {
  const block = new RegExp(`sprite ${name} \\d+x\\d+:\\n(?: {2}\\S+\\n)+`);
  const found = text.match(new RegExp(block, 'g')) ?? [];
  if (found.length !== 1) throw new Error(`expected one sprite ${name}, found ${found.length}`);
  return text.replace(block, sprite(name, rows));
}

/** The scene with a new sprite, declared before the scene. */
export function addSprite(text: string, name: string, rows: number): string {
  return edit(text, '\nscene crossing:', `\n${sprite(name, rows)}\nscene crossing:`);
}

/** The scene with its lanes block's lanes replaced; the crosser line is kept. */
export function lanes(text: string, lines: readonly string[]): string {
  const all = text.split('\n');
  const start = all.indexOf('  lanes road:');
  const crosser = all.findIndex((line, i) => i > start && line.startsWith('    actor frog '));
  if (start < 0 || crosser < 0) throw new Error('no lanes block with a frog to replace');
  return [
    ...all.slice(0, start + 1),
    ...lines.map((line) => `    ${line}`),
    ...all.slice(crosser),
  ].join('\n');
}

/** The scene with every rule removed and the given ones in their place. */
export function rules(text: string, replacement = ''): string {
  const at = text.indexOf('\nevery frame:');
  if (at < 0) throw new Error('no rules to replace');
  return `${text.slice(0, at + 1)}${replacement}`;
}
