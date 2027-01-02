import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  edit,
  Interpreter,
  judgeVariant,
  lanesVariants,
  ownOverlap,
  plan,
  Random,
  REFUSED_SOUND_VARIANTS,
  SOUND_VARIANTS,
  soundEdits,
} from '../src/index.ts';
import { LANES, SOAK_SEED } from './support/playtest-corpus.ts';
import { FROG_LIVES, readGame } from './support/playtest-lives.ts';
import { channel, SOUNDS, SOUNDS_FIELD } from './support/playtest-sound.ts';

/**
 * The variants of a game with sound, with no ROM but for the refused ones, which build none.
 * `playtest-sound-variants-rom.test.ts` plays them on the compiler's.
 */

const LANES_TEXT = readFileSync(SOUNDS, 'utf8');
const FIELD_TEXT = readFileSync(SOUNDS_FIELD, 'utf8');

/** The lines of `changed` that are not in the same place in `text`. */
function changedLines(text: string, changed: string): string[] {
  const before = text.split('\n');
  const after = changed.split('\n');
  expect(after).toHaveLength(before.length);
  return after.filter((line, i) => line !== before[i]);
}

describe('the sound edits', () => {
  it.each([
    [
      edit.soundLine(LANES_TEXT, 'hop', 0, { kind: 'low tone' }),
      'low tone pitch 12 volume 6 for 4',
    ],
    [edit.soundLine(LANES_TEXT, 'hop', 0, { pitch: 31 }), 'tone pitch 31 volume 6 for 4'],
    [edit.soundLine(LANES_TEXT, 'hop', 0, { to: 2 }), 'tone pitch 12 to 2 volume 6 for 4'],
    [edit.soundLine(LANES_TEXT, 'hop', 0, { fading: true }), 'tone pitch 12 volume 6 fading for 4'],
    [
      edit.soundLine(LANES_TEXT, 'splat', 0, { to: null }),
      'noise pitch 12 volume 10 fading for 14',
    ],
    // The second line, and the comment in front of the first not counted.
    [edit.soundLine(LANES_TEXT, 'lost', 1, { frames: 9 }), 'engine pitch 6 volume 8 fading for 9'],
  ])('change one line of a sound', (changed, line) => {
    expect(changedLines(LANES_TEXT, changed)).toEqual([`  ${line} frames`]);
  });

  it('change a channel, written or not', () => {
    const hop = edit.soundChannel(LANES_TEXT, 'hop', 1);
    expect(changedLines(LANES_TEXT, hop)).toEqual(['sound hop channel 1:']);
    const splat = edit.soundChannel(LANES_TEXT, 'splat', 0);
    expect(changedLines(LANES_TEXT, splat)).toEqual(['sound splat channel 0:']);
  });

  it('take a sound out with every play of it, and no other', () => {
    for (const text of [LANES_TEXT, FIELD_TEXT]) {
      const all = readGame(text, 'whole').game;
      for (const { name } of all.sounds) {
        const { game } = readGame(edit.soundOut(text, name), name);
        const others = all.sounds.map((s) => s.name).filter((other) => other !== name);
        expect(game.sounds.map((s) => s.name)).toEqual(others);
        // Every rule is still there but a `hops` rule left with nothing to do.
        expect(game.hops === null).toBe(name === 'hop' || all.hops === null);
        const rules = (g: typeof game) => [g.touches, g.reaches, g.collisions].map((r) => r.length);
        expect(rules(game)).toEqual(rules(all));
      }
    }
    // Played by two rules.
    expect(FIELD_TEXT.match(/play knock/g)).toHaveLength(2);
    expect(edit.soundOut(FIELD_TEXT, 'knock')).not.toContain('knock');
  });

  it.each([
    ['a game with no sound', (t: string) => edit.soundLine(t, 'hop', 0, {}), LANES, 'a sound'],
    ['no such sound', (t: string) => edit.soundChannel(t, 'honk', 1), SOUNDS, 'sound honk'],
    ['no such line', (t: string) => edit.soundLine(t, 'hop', 1, {}), SOUNDS, 'line 1 of sound hop'],
    [
      'a sound nothing plays',
      (t: string) => edit.soundOut(t.replace('  play thud\n', ''), 'thud'),
      SOUNDS,
      'play of thud',
    ],
  ])('refuse %s', (_, apply, file, missing) => {
    const what = missing.replace(/^a /, '');
    expect(() => apply(readFileSync(file, 'utf8'))).toThrow(`a variant's edit found no ${what}`);
  });

  it.each(soundEdits.map((e) => [e.name, e] as const))(
    '%s, drawn, always changes the game, lanes or none, and refuses one with no sound',
    (_, { apply }) => {
      for (const text of [LANES_TEXT, FIELD_TEXT]) {
        for (let seed = 1; seed <= 40; seed += 1) {
          expect(apply(text, new Random(seed)), `${seed}`).not.toBe(text);
        }
      }
      expect(() => apply(readFileSync(FROG_LIVES, 'utf8'), new Random(1))).toThrow(
        'found no sound',
      );
    },
  );

  // A number drawn out of its range, or a `to` or a `fading` left able to do nothing, would
  // be refused and the sound never heard. Only a channel may be, where a rule plays on both.
  it.each(soundEdits.map((e) => [e.name, e] as const))('%s makes a game', (name, { apply }) => {
    const codes = new Set<string>();
    for (const text of [LANES_TEXT, FIELD_TEXT]) {
      for (let seed = 1; seed <= 200; seed += 1) {
        try {
          readGame(apply(text, new Random(seed)), name);
        } catch (error) {
          codes.add(
            (error as { diagnostics?: { code: string }[] }).diagnostics?.[0]?.code ?? `${error}`,
          );
        }
      }
    }
    expect([...codes]).toEqual(name === 'sound-channel' ? ['E256'] : []);
  });
});

/** What channel 0, or 1, holds from the frame of a hop on, for as long as it sounds. */
function hopHeard(text: string, number: 0 | 1): string[] {
  const { game, ledger } = readGame(text, 'hop');
  const state = new Interpreter(game, ledger.rows);
  state.set('frog_held', 0);
  const idle = { up: false, down: false, left: false, right: false, fire: false };
  const heard: string[] = [];
  for (let i = 0; i <= 60; i += 1) {
    state.beforePicture({ joystick1: { ...idle, left: i === 0 }, joystick2: idle });
    state.afterPicture(() => false);
    heard.push(channel(state, number));
  }
  while (heard.at(-1) === '-') heard.pop();
  return heard;
}

describe('the variants of a game with sound', () => {
  // Each worked out by hand from the sentence of the design it changes.
  it.each([
    ['sound-kind (hop engine)', 0, Array(4).fill('engine 12/6')],
    ['sound-pitch (hop 31)', 0, Array(4).fill('tone 31/6')],
    ['sound-pitch (hop 0)', 0, Array(4).fill('tone 0/6')],
    [
      'sound-slide (hop 12 to 11 for 60)',
      0,
      [...Array(30).fill('tone 12/6'), ...Array(30).fill('tone 11/6')],
    ],
    // Half way is 10.5, and "halves round up" (the design): 11 both ways.
    ['sound-slide (hop 10 to 11 for 3)', 0, ['tone 10/6', 'tone 11/6', 'tone 11/6']],
    ['sound-slide (hop 11 to 10 for 3)', 0, ['tone 11/6', 'tone 11/6', 'tone 10/6']],
    ['sound-volume (hop 15)', 0, Array(4).fill('tone 12/15')],
    ['sound-length (hop 1)', 0, ['tone 12/6']],
    ['sound-channel (hop 1)', 1, Array(4).fill('tone 12/6')],
  ] as const)('%s is heard as written', (name, number, wanted) => {
    const variant = SOUND_VARIANTS.find((v) => v.name === name);
    if (!variant) throw new Error(`no variant ${name}`);
    const text = variant.make(LANES_TEXT);
    expect(hopHeard(text, number)).toEqual(wanted);
    expect(hopHeard(text, number === 0 ? 1 : 0)).toEqual([]);
  });

  it.each(SOUND_VARIANTS.map((v) => [v.name, v] as const))(
    '%s is a game, and its plan hears every sound it has',
    (name, { make }) => {
      const text = make(LANES_TEXT);
      expect(text).not.toBe(LANES_TEXT);
      const { game, ledger, bindings } = readGame(text, name);
      const runs = plan({ game, ledger, bindings }, SOAK_SEED, 0);
      const played = new Set<string>();
      for (const run of runs) {
        const state = new Interpreter(game, ledger.rows);
        for (const [variable, value] of run.start ?? []) state.set(variable, value);
        for (const sticks of run.input) {
          state.beforePicture(sticks);
          state.afterPicture(ownOverlap(state));
        }
        for (const event of state.events.keys()) played.add(event);
      }
      for (const sound of game.sounds) expect(played).toContain(`finished: ${sound.name}`);
    },
    60_000,
  );

  it('leave one game on channel 1 alone, and one with no hops rule', () => {
    const make = (name: string) => {
      const variant = SOUND_VARIANTS.find((v) => v.name === name);
      return readGame(variant?.make(LANES_TEXT) ?? '', name).game;
    };
    expect(make('sound-out (hop)').hops).toBeNull();
    const alone = make('sound-out (hop and thud)').sounds;
    expect(alone.map((s) => [s.name, s.channel])).toEqual([
      ['splat', 1],
      ['crossed', 1],
      ['lost', 1],
    ]);
  });

  it.each(REFUSED_SOUND_VARIANTS.map((v) => [v.name, v] as const))(
    '%s is refused with its code',
    (name, { code, make }) => {
      const verdict = judgeVariant({ name, text: make(LANES_TEXT) }, SOAK_SEED, 0);
      expect(verdict).toEqual({ kind: 'refused', code });
    },
  );

  it('are made beside the others, and only of a game with sound', () => {
    const named = [...SOUND_VARIANTS, ...REFUSED_SOUND_VARIANTS].map(({ name }) => name);
    const all = lanesVariants(LANES_TEXT, 1, 0).map(({ name }) => name);
    expect(all.slice(-named.length)).toEqual(named);
    expect(all).toContain('lives-start (1)');
    const without = lanesVariants(readFileSync(FROG_LIVES, 'utf8'), 1, 0).map(({ name }) => name);
    expect(without.filter((name) => named.includes(name))).toEqual([]);
    const pairs = lanesVariants(LANES_TEXT, 1, 60).slice(-60);
    const sounds = new Set(soundEdits.map(({ name }) => name));
    const mixed = pairs.filter(({ name }) => name.split(' + ').some((n) => sounds.has(n)));
    expect(mixed.length).toBeGreaterThan(0);
    expect(mixed.length).toBeLessThan(60);
  });

  // And `no-counters`, the one named variant of a lanes game that finds what it edits here.
  it('are pairs of sound edits alone for a game with no lanes', () => {
    const sounds = new Set(soundEdits.map(({ name }) => name));
    const all = lanesVariants(FIELD_TEXT, 1, 40);
    expect(all.slice(0, -40).map(({ name }) => name)).toEqual(['no-counters']);
    for (const { name } of all.slice(-40)) {
      expect(
        name.split(' + ').every((n) => sounds.has(n)),
        name,
      ).toBe(true);
    }
  });
});
