import { read } from './lane-scenes.ts';

/** tank-arena with no sound, committed: the hand-written ROM it is compared with is silent. */
export const SILENT_TANK = 'tests/fixtures/p1/tank-arena-silent.p1';

/**
 * A game without its sounds: no `sound` block, no `play`, and no `hops` rule, which holds
 * nothing else. A game with no sound comes back as it is.
 *
 * For a test that replaces a game's rules, or edits one by its text. Sounds left behind would
 * be refused with E259, since nothing plays them, and a `play` would stand where the edit
 * looks. A test of the game itself reads it whole.
 */
export function silent(text: string): string {
  const quiet = text
    .replace(/\nsound \w+[^\n]*:\n(?: {2}[^\n]*\n)+/g, '')
    .replace(/ {2}play \w+\n/g, '')
    .replace(/\nwhen \w+ hops:\n/g, '');
  const left = /^(?:sound|when \w+ hops|\s+play)\b.*/m.exec(quiet);
  if (left) throw new Error(`a sound is left in the game: "${left[0]}"`);
  return quiet;
}

/** The lines that mean something, without comments and blank lines. */
export const codeLines = (text: string): string[] =>
  text.split('\n').filter((line) => !/^\s*(?:#|$)/.test(line));

/** A committed game, silent. */
export const readSilent = (path: string): string => silent(read(path));
