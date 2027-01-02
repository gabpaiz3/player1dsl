import { beforeAll, describe, expect, it } from 'vitest';
import { formatFailure, plan, play, type Run, type Subject } from '../src/index.ts';
import { compileFile, edited, SOAK_SEED } from './support/playtest-corpus.ts';
import { SOUNDS, SOUNDS_FIELD } from './support/playtest-sound.ts';

/**
 * Faults in the sound of the ROMs the compiler builds, one at a time, each of which the
 * playtester must catch. `playtest-sound-rom.test.ts` does as much to a player of its own.
 */

type Mutate = (source: string) => string;
const swap =
  (from: string, to: string): Mutate =>
  (source) =>
    edited(source, from, to);
/** A store made a `bit`, as long and as many cycles, so that nothing else can go wrong. */
const unstored = (before: string, ...stores: readonly string[]): Mutate =>
  swap(
    `${before}\n${stores.map((s) => `    sta ${s}`).join('\n')}\n`,
    `${before}\n${stores.map((s) => `    bit ${s}`).join('\n')}\n`,
  );

const IDLE_RESTART = 'the game ends: the button idle, then the earliest restart';

const FAULTS: readonly {
  readonly fault: string;
  readonly file: string;
  readonly run: string;
  readonly rom: Mutate;
  readonly expected: string;
  readonly actual: string;
}[] = [
  {
    fault: 'a play dropped from `hops`',
    file: SOUNDS,
    run: '"hop" to its end',
    rom: unstored('    lda #1                  ; play hop', 'sound0At'),
    expected: '"hop", frame 1 of 4',
    actual: 'silence',
  },
  {
    fault: 'a play dropped from `reaches`',
    file: SOUNDS,
    run: '"crossed" to its end',
    rom: unstored('    lda #19                  ; play crossed', 'sound1At'),
    expected: '"crossed", frame 1 of 20',
    actual: 'silence',
  },
  {
    fault: 'a play dropped from `hits`',
    file: SOUNDS,
    run: '"splat" to its end',
    rom: unstored('    lda #5                  ; play splat', 'sound1At'),
    expected: '"splat", frame 1 of 14',
    actual: 'silence',
  },
  {
    // The hit on that frame plays `splat`, which `lost` should have cut off.
    fault: 'the first play dropped from `run out`',
    file: SOUNDS,
    run: '"lost" to its end',
    rom: unstored('    lda #39                  ; play lost', 'sound1At'),
    expected: '"lost", frame 1 of 32',
    actual: 'noise pitch 12 volume 10',
  },
  {
    fault: 'the second play dropped from `run out`',
    file: SOUNDS,
    run: '"thud" to its end',
    rom: unstored('    lda #71                  ; play thud', 'sound0At'),
    expected: '"thud", frame 1 of 10',
    actual: 'silence',
  },
  {
    // The top and bottom edges are one rule, and the left and right edges one each.
    fault: 'a play dropped from `touches`',
    file: SOUNDS_FIELD,
    run: '"wall" to its end',
    rom: unstored('    lda #4                  ; play wall', 'sound1At'),
    expected: '"wall", frame 1 of 4',
    actual: 'silence',
  },
  {
    fault: 'a play on the other channel',
    file: SOUNDS,
    run: '"crossed" to its end',
    rom: swap('; play crossed\n    sta sound1At\n', '; play crossed\n    sta sound0At\n'),
    expected: '"hop", frame 1 of 4',
    actual: 'low tone pitch 14 volume 8 (AUDC0 12',
  },
  {
    // The mark of the last frame one entry on, where `splat` begins.
    fault: 'a sound a frame too long',
    file: SOUNDS,
    run: '"hop" to its end',
    rom: swap('    .byte $86\n    .byte $0A\n', '    .byte $06\n    .byte $8A\n'),
    expected: 'silence (AUDV0 0)',
    actual: 'noise pitch 12 volume 10',
  },
  {
    fault: 'a restart that keeps both sounds',
    file: SOUNDS,
    run: IDLE_RESTART,
    rom: unstored('    sta frog_traffic_hit', 'sound0At', 'sound1At'),
    expected: 'silence (AUDV0 0)',
    actual: 'low tone pitch 6 volume 8',
  },
  {
    fault: 'a restart that keeps the sound on channel 1',
    file: SOUNDS,
    run: IDLE_RESTART,
    rom: unstored('    sta frog_traffic_hit\n    sta sound0At', 'sound1At'),
    expected: 'silence (AUDV1 0)',
    actual: 'buzz pitch',
  },
  {
    // `hop` is the same on all its frames, so this shows only once it should have ended.
    fault: 'a hop heard again on every frame after it',
    file: SOUNDS,
    run: '"hop" to its end',
    rom: swap('    sta hopMoved ', '    bit hopMoved '),
    expected: 'silence (AUDV0 0)',
    actual: 'tone pitch 12 volume 6',
  },
];

describe('the sound of the compiler`s ROMs', () => {
  const runs = new Map<string, readonly Run[]>();
  const clean = new Map<string, Subject>();
  beforeAll(() => {
    for (const file of [SOUNDS, SOUNDS_FIELD]) {
      const subject = compileFile(file);
      clean.set(file, subject);
      runs.set(file, plan(subject, SOAK_SEED, 0));
    }
  });

  it.each(FAULTS)('$fault is caught', ({ file, run: name, rom, expected, actual }) => {
    const run = runs.get(file)?.find((r) => r.name === name);
    const subject = clean.get(file);
    if (!run || !subject) throw new Error(`no run ${name}`);
    const unhurt = play(subject, run).failure;
    expect(unhurt && formatFailure(unhurt)).toBeNull();

    const { failure } = play(compileFile(file, rom), run);
    if (!failure) throw new Error(`"${name}" agreed`);
    expect(new Set(failure.disagreements.map(({ kind }) => kind))).toEqual(new Set(['sound']));
    expect(failure.disagreements[0]?.expected).toContain(expected);
    expect(failure.disagreements[0]?.actual).toContain(actual);
  });
});
