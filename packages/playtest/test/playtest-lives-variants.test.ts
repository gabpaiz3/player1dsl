import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readSilent } from '../../compiler/test/support/silent.ts';
import {
  CI_VARIANTS,
  edit,
  judgeVariant,
  LIVES_VARIANTS,
  lanesEdits,
  lanesVariants,
  livesEdits,
  plan,
  Random,
  REFUSED_LIVES_VARIANTS,
  REFUSED_VARIANTS,
} from '../src/index.ts';
import { LANES, SOAK_SEED } from './support/playtest-corpus.ts';
import { FROG_DIGIT, FROG_LIVES, RALLY_LIVES, readGame } from './support/playtest-lives.ts';

/**
 * The variants of a game with lives, as far as they go with no ROM: each is the edit it
 * says, is a game the checker takes or refuses with the code SPEC gives, and has a plan
 * that ends two games and starts both again.
 */

/** Silent, so the last run planned is the one in which the game ends. */
const FROG = readSilent(FROG_LIVES);

/** The lines of `changed` that are not in the same place in `text`. */
function changedLines(text: string, changed: string): string[] {
  const before = text.split('\n');
  const after = changed.split('\n');
  expect(after).toHaveLength(before.length);
  return after.filter((line, i) => line !== before[i]);
}

describe('the lives edits', () => {
  it.each([
    [edit.livesStart(FROG, 2), '    lives frogs at (92, 2) start 2 icon frog color green'],
    [edit.livesX(FROG, 84), '    lives frogs at (84, 2) start 3 icon frog color green'],
    [edit.livesDigit(FROG), '    lives frogs at (92, 2) start 3 color green'],
    [edit.overColour(FROG, 'blue'), '  game over color blue until joystick1 fires'],
    [edit.overButton(FROG, 'joystick2'), '  game over color red until joystick2 fires'],
  ])('change one line', (changed, line) => {
    expect(changedLines(FROG, changed)).toEqual([line]);
  });

  it.each(livesEdits.map((e) => [e.name, e] as const))(
    '%s changes the text, and refuses a game with no lives',
    (_, { apply }) => {
      for (let seed = 1; seed <= 20; seed += 1) {
        expect(apply(FROG, new Random(seed))).not.toBe(FROG);
      }
      expect(() => apply(readFileSync(LANES, 'utf8'), new Random(1))).toThrow('found no');
    },
  );

  // `apply` looks for the line before it calls three of these, which hides their own look.
  it.each([
    ['livesStart', (t: string) => edit.livesStart(t, 2), 'found no line that declares lives'],
    ['livesX', (t: string) => edit.livesX(t, 84), 'found no line that declares lives'],
    ['livesDigit', (t: string) => edit.livesDigit(t), 'found no line that declares lives'],
    ['overColour', (t: string) => edit.overColour(t, 'blue'), 'found no game over'],
    ['overButton', (t: string) => edit.overButton(t, 'joystick2'), 'found no game over'],
  ])('%s refuses a game with no lives by itself', (_, apply, why) => {
    expect(() => apply(readFileSync(LANES, 'utf8'))).toThrow(why);
  });

  it('work on rally-lives, which has no lanes', () => {
    const rally = readFileSync(RALLY_LIVES, 'utf8');
    expect(changedLines(rally, edit.livesStart(rally, 1))).toHaveLength(1);
    expect(changedLines(rally, edit.overButton(rally, 'joystick1'))).toHaveLength(1);
    expect(() => edit.livesDigit(rally)).toThrow('found no icon');
  });

  // Without this the lives would be left outside a band, and a syntax error called a refusal.
  it('no-counters is not made of a game with lives', () => {
    expect(() => edit.noCounters(FROG)).toThrow('found no band of nothing but scores');
  });

  it('add a rule about a score the game has', () => {
    for (const name of ['reaches-start', 'two-reaches-goal']) {
      const found = lanesEdits.find((e) => e.name === name);
      if (!found) throw new Error(`no edit ${name}`);
      const text = found.apply(FROG, new Random(1));
      expect(readGame(text, name).game.reaches).toHaveLength(2);
    }
  });
});

describe('the variants of a game with lives', () => {
  const made = [...CI_VARIANTS, ...LIVES_VARIANTS].filter(({ name }) => name !== 'no-counters');

  it.each(made.map((v) => [v.name, v] as const))(
    '%s is a game, and its plan plays two of them',
    (name, { make }) => {
      const text = make(FROG);
      expect(text).not.toBe(FROG);
      const runs = plan(readGame(text, name), SOAK_SEED, 0);
      expect(runs.filter((run) => run.must).length).toBe(10);
      expect(runs.at(-1)?.must).toEqual({ over: 2, restarted: 2 });
    },
  );

  it.each(REFUSED_LIVES_VARIANTS.map((v) => [v.name, v] as const))(
    '%s is refused with its code',
    (name, { code, make }) => {
      const verdict = judgeVariant({ name, text: make(FROG) }, SOAK_SEED, 0);
      expect(verdict).toEqual({ kind: 'refused', code });
    },
  );

  it('are made beside the others, and only of a game with lives', () => {
    const skipped: string[] = [];
    const all = lanesVariants(FROG, 1, 4, (name) => skipped.push(name));
    expect(skipped).toEqual(['no-counters']);
    const named = [
      ...CI_VARIANTS,
      ...REFUSED_VARIANTS,
      ...LIVES_VARIANTS,
      ...REFUSED_LIVES_VARIANTS,
    ].map(({ name }) => name);
    expect(all.slice(0, -4).map(({ name }) => name)).toEqual(
      named.filter((name) => name !== 'no-counters'),
    );
    const without = lanesVariants(readFileSync(LANES, 'utf8'), 1, 0).map(({ name }) => name);
    expect(without).not.toContain('lives-start (1)');
  });

  it('leave out the icon`s own for lives already a digit', () => {
    const skipped: string[] = [];
    lanesVariants(readFileSync(FROG_DIGIT, 'utf8'), 1, 0, (name) => skipped.push(name));
    expect(skipped).toEqual([
      'no-counters',
      'lives-digit',
      'lives-digit (9)',
      'lives-digit, over-colour (green)',
    ]);
  });

  it('draw the lives edits into pairs', () => {
    const pairs = lanesVariants(FROG, 1, 60).slice(-60);
    const names = new Set(livesEdits.map(({ name }) => name));
    expect(pairs.some(({ name }) => name.split(' + ').some((n) => names.has(n)))).toBe(true);
  });

  // With no ROM: `npm run variants` plays them. A pair that throws anything but a `P1Error`
  // is a failure here, in the plan.
  it('are each a game with a plan, or a refusal', () => {
    for (const { name, text } of lanesVariants(FROG, 2, 40).slice(-40)) {
      let game: ReturnType<typeof readGame>;
      try {
        game = readGame(text, name);
      } catch (error) {
        expect((error as Error).name, name).toBe('P1Error');
        continue;
      }
      expect(plan(game, SOAK_SEED, 0).at(-1)?.must, name).toEqual({ over: 2, restarted: 2 });
    }
  });
});
