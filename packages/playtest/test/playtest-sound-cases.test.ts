import { readFileSync } from 'node:fs';
import type { PlayRule } from '@player1dsl/compiler';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  compile,
  formatFailure,
  Interpreter,
  type PlayOptions,
  plan,
  play,
  type Run,
  SOUND_VARIANTS,
  type Subject,
} from '../src/index.ts';
import { edited, SOAK_SEED, SOAK_TIMEOUT } from './support/playtest-corpus.ts';
import { rallyTouchingAtStart } from './support/playtest-lives.ts';
import { SOUNDS, soundsMidRoad } from './support/playtest-sound.ts';

/**
 * Faults in sound that neither fixture can show, each on a game that can, for a run or two. The
 * games are edits of the fixtures, built by the compiler. What each fault gives was worked out
 * from the design, and so was what it should be.
 */

type Mutate = (source: string) => string;

/** One table of a game's sounds with `count` entries from `at` on written another way. */
const entries =
  (table: 'SoundDivider' | 'SoundVolume', at: number, count: number, made: (i: number) => number) =>
  (source: string): string => {
    const [before, after] = source.split(`\n${table}\n`);
    if (before === undefined || after === undefined) throw new Error(`no table ${table}`);
    const lines = after.split('\n');
    for (let i = 0; i < count; i += 1) {
      expect(lines[at + i]).toMatch(/^ {4}\.byte \$[0-9A-F]{2}$/);
      lines[at + i] = `    .byte ${made(i)}`;
    }
    return `${before}\n${table}\n${lines.join('\n')}`;
  };

/** A game on its own ROM and, on a ROM or an interpreter with a fault, one of its runs. */
function scene(text: string, title: string) {
  let clean: Subject;
  let runs: readonly Run[] = [];
  beforeAll(() => {
    clean = compile(text, title);
    runs = plan(clean, SOAK_SEED, 0);
  }, SOAK_TIMEOUT);
  const named = (name: string): Run => {
    const run = runs.find((r) => r.name === name);
    if (!run) throw new Error(`no run "${name}"`);
    return run;
  };
  const agrees = (name: string) => {
    const { failure } = play(clean, named(name));
    expect(failure && formatFailure(failure)).toBeNull();
  };
  /** What is wrong first, where nothing but sound is. */
  const wrong = (name: string, rom: Mutate | null, options: PlayOptions = {}) => {
    agrees(name);
    const subject = rom ? compile(text, title, rom) : clean;
    const { failure } = play(subject, named(name), options);
    if (!failure) throw new Error(`"${name}" agreed`);
    expect(new Set(failure.disagreements.map(({ kind }) => kind))).toEqual(new Set(['sound']));
    return `${failure.disagreements[0]?.expected}, got ${failure.disagreements[0]?.actual}`;
  };
  return { wrong, agrees };
}

describe('240 frames of sound', { timeout: SOAK_TIMEOUT }, () => {
  const variant = SOUND_VARIANTS.find(({ name }) => name.startsWith('sound-long'));
  if (!variant) throw new Error('no variant sound-long');
  const { wrong } = scene(variant.make(readFileSync(SOUNDS, 'utf8')), 'sound-long.p1');
  // `hop` has entries 1 to 4, `splat` 14, `crossed` 180 from 19, `lost` 32 and `thud` from 231.

  it('catches a start cut to seven bits', () => {
    // 231 less 128 is 103, the 25th frame of the slide: 19 + 11 x 24 / 59 is 23.5.
    const rom: Mutate = (source) =>
      edited(source, 'lda #231                  ; play thud', 'lda #103   ; play thud');
    const found = wrong('"thud" to its end', rom);
    expect(found).toContain('"thud", frame 1 of 10: low tone pitch 6 volume 9');
    expect(found).toContain('got low tone pitch 23 volume 8');
  });

  it('catches a fade worked out in one byte', () => {
    // 15 x 60 + 59 is 959, and 191 of it is left: 3, where the fade starts at 15.
    const one = (i: number) => Math.floor(((15 * (60 - i) + 59) % 256) / 60) + (i === 59 ? 128 : 0);
    const found = wrong('"crossed" to its end', entries('SoundVolume', 19 + 120, 60, one));
    expect(found).toContain('"crossed", frame 121 of 180: low tone pitch 24 volume 15');
    expect(found).toContain('got low tone pitch 24 volume 3');
  });

  it('catches a second line`s slide that starts from the first line`s pitch', () => {
    const from14 = (i: number) => 31 - Math.floor(14 + (16 * i) / 59 + 0.5);
    const found = wrong('"crossed" to its end', entries('SoundDivider', 19 + 60, 60, from14));
    expect(found).toContain('"crossed", frame 61 of 180: low tone pitch 19 volume 8');
    expect(found).toContain('got low tone pitch 14 volume 8');
  });
});

describe('a sound longer than anyone can stand in the road', { timeout: SOAK_TIMEOUT }, () => {
  const { wrong } = scene(soundsMidRoad(), 'mid-road.p1');

  it('is held to its last frame', () => {
    // `half` has entries 81 to 200. Its last is volume 1, marked as the last.
    const found = wrong(
      '"half" to its end',
      entries('SoundVolume', 200, 1, () => 0x82),
    );
    expect(found).toContain('"half", frame 120 of 120: buzz pitch 27 volume 1');
    expect(found).toContain('got buzz pitch 27 volume 2');
  });
});

/** A rally with lives whose puck is declared on both paddles, which stand in one place. */
function bothPaddles(): string {
  const sounds =
    'sound first channel 1:\n  tone pitch 20 volume 6 for 9 frames\n\n' +
    'sound second channel 1:\n  buzz pitch 5 volume 9 for 9 frames\n\nscene court:';
  return [
    ['uses paddle at (133, 90)', 'uses paddle at (8, 90)'],
    ['scene court:', sounds],
    ['when puck hits paddle0:\n', 'when puck hits paddle0:\n  play first\n'],
    // Turned by one of them only, or it would go on to the right, and nobody lose a life.
    ['when puck hits paddle1:\n  puck.vx = -puck.vx\n', 'when puck hits paddle1:\n  play second\n'],
  ].reduce((text, [from, to]) => edited(text, from ?? '', to ?? ''), rallyTouchingAtStart());
}

describe('two hits at once, and in the restart frame', { timeout: SOAK_TIMEOUT }, () => {
  const { wrong } = scene(bothPaddles(), 'both-paddles.p1');
  const RESTART = 'the game ends: the button idle, then the earliest restart';

  it('catches a hit that is not heard in the restart frame', () => {
    class DeafRestart extends Interpreter {
      protected override play(rule: PlayRule): void {
        if (this.kind !== 'restart') super.play(rule);
      }
    }
    const found = wrong(RESTART, null, { interpreter: (...args) => new DeafRestart(...args) });
    expect(found).toMatch(/^silence \(AUDV1 0\), got buzz pitch 5 volume 9 /);
  });

  it('catches `hits` rules run last first', () => {
    const swapped: Mutate = (source) => {
      const rules =
        /(; when puck hits paddle0\n.*?\n\.hit0Done\n)( +sta WSYNC\n)(.*?\n\.hit1Done\n)/s;
      expect(source).toMatch(rules);
      return source.replace(rules, '$3$2$1');
    };
    // "The later one is heard" (SPEC 4.3), and the later one written is paddle1's. They touch
    // from power-on, and the first frame is not compared.
    const found = wrong(RESTART, swapped);
    expect(found).toContain('"second", frame 2 of 9: buzz pitch 5 volume 9');
    expect(found).toContain('got tone pitch 20 volume 6');
  });
});
