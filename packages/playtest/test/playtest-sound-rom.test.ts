import type { GameIr, RuleAction } from '@player1dsl/compiler';
import { Machine } from '@player1dsl/emulator';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  type Disagreement,
  type Failure,
  formatFailure,
  type Heard,
  type HeldSound,
  Interpreter,
  type Playing,
  type PlayOptions,
  plan,
  play,
  Recorder,
  type Run,
  type Subject,
  soak,
  wrongSounds,
} from '../src/index.ts';
import { compileFile, edited, SOAK_SEED, TANK } from './support/playtest-corpus.ts';
import { compileSilenced, plays, soundingByHand, starts } from './support/playtest-sound.ts';

/**
 * What the ROM holds in the six sound registers beside what the interpreter expects.
 *
 * The ROM is `sounds.p1` with its sounds played by assembly written by hand
 * (`support/playtest-sound.ts`), since the compiler builds no game with sound yet. That shows
 * the comparison can agree and can fail. It says nothing about the compiler.
 */

const HOP: Heard = { sound: 'hop', frame: 1, frames: 4, kind: 'tone', pitch: 12, volume: 6 };
const off: HeldSound = { control: 0, frequency: 0, volume: 0 };
/** An interpreter that expects one thing on one channel, and silence on the other. */
const expecting = (heard: Heard | null, on: 0 | 1 = 0) => ({
  heard: (channel: 0 | 1) => (channel === on ? heard : null),
});

describe('the comparison of one frame', () => {
  // The design's table of kinds, and "the compiler writes 31 less the pitch".
  it.each([
    ['tone', 4],
    ['low tone', 12],
    ['buzz', 1],
    ['noise', 8],
    ['engine', 3],
  ] as const)('takes %s for AUDC %i and no other', (kind, control) => {
    for (let held = 0; held < 16; held += 1) {
      const seen = { control: held, frequency: 19, volume: 6 };
      const found = wrongSounds(expecting({ ...HOP, kind }), [seen, off]);
      expect(found, `AUDC ${held}`).toHaveLength(held === control ? 0 : 1);
    }
  });

  it.each([
    [0, 31],
    [12, 19],
    [31, 0],
  ])('takes pitch %i for AUDF %i and no other', (pitch, frequency) => {
    for (let held = 0; held < 32; held += 1) {
      const seen = { control: 4, frequency: held, volume: 6 };
      const found = wrongSounds(expecting({ ...HOP, pitch }), [seen, off]);
      expect(found, `AUDF ${held}`).toHaveLength(held === frequency ? 0 : 1);
    }
  });

  it('takes each volume for itself and no other', () => {
    for (let held = 0; held < 16; held += 1) {
      const seen = { control: 4, frequency: 19, volume: held };
      expect(wrongSounds(expecting(HOP), [seen, off])).toHaveLength(held === 6 ? 0 : 1);
    }
  });

  // Design: "or only a volume of 0 when it is silent".
  it('asks a silent channel for a volume of 0 and nothing else', () => {
    expect(wrongSounds(expecting(null), [{ control: 4, frequency: 19, volume: 0 }, off])).toEqual(
      [],
    );
    expect(wrongSounds(expecting(null), [off, { ...off, volume: 1 }])).toHaveLength(1);
  });

  it('names the channel, the sound expected and what the ROM held', () => {
    const splat: Heard = {
      sound: 'splat',
      frame: 4,
      frames: 14,
      kind: 'noise',
      pitch: 10,
      volume: 8,
    };
    const late = { control: 8, frequency: 21, volume: 9 };
    expect(wrongSounds(expecting(splat, 1), [{ ...off, volume: 3 }, late])).toEqual([
      {
        kind: 'sound',
        what: 'channel 0',
        expected: 'silence (AUDV0 0)',
        actual: 'a kind with no word pitch 31 volume 3 (AUDC0 0, AUDF0 0, AUDV0 3)',
      },
      {
        kind: 'sound',
        what: 'channel 1',
        expected: '"splat", frame 4 of 14: noise pitch 10 volume 8 (AUDC1 8, AUDF1 21, AUDV1 8)',
        actual: 'noise pitch 10 volume 9 (AUDC1 8, AUDF1 21, AUDV1 9)',
      },
    ]);
    const [quiet] = wrongSounds(expecting(splat, 1), [off, { ...late, volume: 0 }]);
    expect(quiet?.actual).toBe('silence (AUDC1 8, AUDF1 21, AUDV1 0)');
  });
});

describe('the recorder', () => {
  /*
   * The design gives the bits: "4 of `AUDC`, 5 of `AUDF` and 4 of `AUDV`". The addresses are
   * the TIA's: AUDC0 $15, AUDC1 $16, AUDF0 $17, AUDF1 $18, AUDV0 $19, AUDV1 $1A.
   */
  it('reads each register by the bits the chip reads', () => {
    const recorder = new Recorder(new Machine(compileFile(TANK).rom));
    const { tia } = recorder.machine;
    expect(recorder.sounds()).toEqual([off, off]);
    for (let register = 0x15; register <= 0x1a; register += 1) tia.write(register, 0xff);
    const all = { control: 15, frequency: 31, volume: 15 };
    expect(recorder.sounds()).toEqual([all, all]);
    [0xe1, 0xd2, 0xc3, 0xa4, 0x95, 0x86].forEach((value, i) => {
      tia.write(0x15 + i, value);
    });
    expect(recorder.sounds()).toEqual([
      { control: 1, frequency: 3, volume: 5 },
      { control: 2, frequency: 4, volume: 6 },
    ]);
  });
});

describe('a game with no sound', () => {
  // A channel nothing plays on is silent in every game, so a ROM that makes a noise is wrong.
  it.each([
    ['channel 0', '$19'],
    ['channel 1', '$1A'],
  ])('must leave %s silent', (what, volume) => {
    const subject = compileFile(TANK, (source) =>
      edited(source, '\nMainLoop\n', `\nMainLoop\n    lda #5\n    sta ${volume}\n`),
    );
    const { failure } = soak(subject, SOAK_SEED, 0);
    expect(failure?.frame).toBe(2);
    expect(failure?.disagreements).toEqual([
      expect.objectContaining({ kind: 'sound', what, expected: `silence (AUDV${what.at(-1)} 0)` }),
    ]);
  });
});

/** The run of the plan whose name starts so. Every one is in the plan CI's soak would play. */
let runs: readonly Run[] = [];
const named = (name: string): Run => {
  const run = runs.find((r) => r.name.startsWith(name));
  if (!run) throw new Error(`no run "${name}"`);
  return run;
};

describe('sounds.p1, played by hand', () => {
  let clean: Subject;
  beforeAll(() => {
    clean = soundingByHand();
    runs = plan(clean, SOAK_SEED, 0);
  });

  it('agrees on every planned run, with every sound heard to its end', () => {
    const { failure, events } = soak(clean, SOAK_SEED, 0);
    expect(failure && formatFailure(failure)).toBeNull();
    for (const { name } of clean.game.sounds) {
      expect(events.get(`played: ${name}`), name).toBeGreaterThan(0);
      expect(events.get(`finished: ${name}`), name).toBeGreaterThan(0);
    }
  }, 180_000);

  /** What is wrong first on `run`, which must be a sound and nothing else. */
  function caught(run: string, rom: Parameters<typeof soundingByHand>[0]): Failure {
    const { failure } = play(soundingByHand(rom), named(run));
    if (!failure) throw new Error(`"${run}" agreed`);
    expect(failure.disagreements.map(({ kind }) => kind)).toContain('sound');
    expect(failure.disagreements.every(({ kind }) => kind === 'sound')).toBe(true);
    return failure;
  }
  const swap = (from: string, to: string, count?: number) => (source: string) =>
    edited(source, from, to, count);
  const first = ({ disagreements }: Failure): Disagreement | undefined => disagreements[0];

  /*
   * One fault at a time, and what is wrong first: the sound, and the frame of it, were worked
   * out from the design.
   */
  it.each([
    {
      fault: 'another kind',
      run: '"hop" to its end',
      rom: swap('SoundC\n    .byte 244\n', 'SoundC\n    .byte 245\n'),
      expected: '"hop", frame 1 of 4',
      actual: 'AUDC0 5, AUDF0 19, AUDV0 6',
    },
    {
      fault: 'the pitch as the author writes it, not 31 less',
      run: '"hop" to its end',
      rom: swap('SoundF\n    .byte 243\n', 'SoundF\n    .byte 236\n'),
      expected: '"hop", frame 1 of 4',
      actual: 'AUDC0 4, AUDF0 12, AUDV0 6',
    },
    {
      fault: 'another volume',
      run: '"hop" to its end',
      rom: swap('SoundV\n    .byte 6\n', 'SoundV\n    .byte 7\n'),
      expected: '"hop", frame 1 of 4',
      actual: 'AUDC0 4, AUDF0 19, AUDV0 7',
    },
    {
      // The last frame of `hop` unmarked, so that the player goes on into the next sound.
      fault: 'a sound that does not stop',
      run: '"hop" to its end',
      rom: swap('    .byte 134\n', '    .byte 6\n'),
      expected: 'silence (AUDV0 0)',
      actual: 'noise pitch 12 volume 10',
    },
    {
      fault: 'a sound one frame short',
      run: '"hop" to its end',
      rom: swap(
        'SoundV\n    .byte 6\n    .byte 6\n    .byte 6\n',
        'SoundV\n    .byte 6\n    .byte 6\n    .byte 134\n',
      ),
      expected: '"hop", frame 4 of 4',
      actual: 'silence',
    },
    {
      // The volume left as it was: the channel drones on.
      fault: 'a channel not silenced',
      run: '"crossed" to its end',
      rom: swap('.off1\n    stx $1A\n', '.off1\n    nop\n    nop\n'),
      expected: 'silence (AUDV1 0)',
      actual: 'low tone pitch 24 volume 1',
    },
    {
      fault: 'a sound on the other channel',
      run: '"crossed" to its end',
      rom: swap(starts('crossed', 1), starts('crossed', 0)),
      expected: '"hop", frame 1 of 4',
      actual: 'low tone pitch 14 volume 8 (AUDC0 12',
    },
    {
      fault: 'a hop that moves nothing heard',
      run: 'frog in lane 0 going up',
      rom: swap(
        '    beq .hp1VDone              ; the top lane',
        `    bne .moves\n${starts('hop', 0)}    jmp .hp1VDone\n.moves\n    beq .hp1VDone   ; `,
      ),
      expected: 'silence (AUDV0 0)',
      actual: 'tone pitch 12 volume 6',
    },
    {
      fault: 'a sideways hop not heard',
      run: 'frog at x 8 going left',
      rom: swap(
        `; carry is set\n    sta frog_x\n${starts('hop', 0)}`,
        '; carry is set\n    sta frog_x\n',
      ),
      expected: '"hop", frame 1 of 4',
      actual: 'silence',
    },
    {
      // A splat started again only if none is playing.
      fault: 'a sound that is not cut off by itself',
      run: 're-squash',
      rom: swap(starts('splat', 1), `    ldx $F1\n    bne .busy\n${starts('splat', 1)}.busy\n`),
      expected: '"splat", frame 1 of 14',
      actual: 'noise pitch 11 volume 10',
    },
    {
      // `thud` is alike on its first two frames, so `lost` shows it first.
      fault: 'sounds that stop with the rules',
      run: '"lost" to its end',
      rom: (source: string) => {
        const player = plays(0) + plays(1);
        const moved = edited(source, `.overDone\n${player}`, '.overDone\n');
        return edited(
          moved,
          '    jmp .overDone\n.overFrozen\n',
          `${player}    jmp .overDone\n.overFrozen\n    sta WSYNC\n    sta WSYNC\n`,
        );
      },
      expected: '"lost", frame 2 of 32',
      actual: 'buzz pitch 20 volume 12',
    },
    {
      fault: 'a restart that keeps the sounds',
      run: 'the game ends: the button idle, then the earliest restart',
      rom: swap('    stx $F0\n    stx $F1\n', '    nop\n    nop\n'),
      expected: 'silence (AUDV0 0)',
      actual: 'low tone pitch 6 volume 8',
    },
  ])('a ROM with $fault is caught', ({ run, rom, expected, actual }) => {
    const wrong = first(caught(run, rom));
    expect(wrong?.expected).toContain(expected);
    expect(wrong?.actual).toContain(actual);
  });

  // The whole game without a sound: the ROM the compiler would make if it dropped them all.
  it('a silent ROM is caught', () => {
    const silent = compileSilenced();
    const { failure } = play(silent, named('"hop" to its end'));
    expect(failure && first(failure)).toMatchObject({
      what: 'channel 0',
      expected: '"hop", frame 1 of 4: tone pitch 12 volume 6 (AUDC0 4, AUDF0 19, AUDV0 6)',
      actual: 'silence (AUDC0 0, AUDF0 0, AUDV0 0)',
    });
  });

  it('a failure`s report names the frame, the channel, and both sounds', () => {
    const failure = caught(
      '"splat" to its end',
      swap('    .byte 10\n    .byte 10\n    .byte 9\n', '    .byte 10\n    .byte 9\n    .byte 9\n'),
    );
    const text = formatFailure(failure);
    expect(text).toContain(`disagree on frame ${failure.frame}\n`);
    expect(text).toContain(
      '  sound channel 1: expected "splat", frame 2 of 14: noise pitch 11 volume 10 ' +
        '(AUDC1 8, AUDF1 20, AUDV1 10), got noise pitch 11 volume 9 (AUDC1 8, AUDF1 20, AUDV1 9)',
    );
  });

  /*
   * And the other way: the clean ROM, and an interpreter with one meaning of the design
   * changed. Each is caught on a run of the plan, about the sound it got wrong.
   */
  const MUTANTS: readonly (readonly [
    string,
    new (...args: ConstructorParameters<typeof Interpreter>) => Interpreter,
    string,
    string,
  ])[] = [
    [
      'stops its sounds while the game is over',
      class extends Interpreter {
        protected override advanced(channel: 0 | 1): Playing | null {
          const now = this.moment().channels[channel];
          return this.isOver ? now : super.advanced(channel);
        }
      },
      '"lost" to its end',
      '"lost", frame 1 of 32',
    ],
    [
      'keeps its sounds through a restart',
      class extends Interpreter {
        protected override silence(): void {}
      },
      'the game ends: the button idle, then the earliest restart',
      '"thud", frame 3 of 10',
    ],
    [
      'plays nothing for a sideways hop',
      class extends Interpreter {
        protected override hopFires(): boolean {
          return this.arrival !== null;
        }
      },
      'frog at x 8 going left',
      'silence',
    ],
    [
      'lets a sound finish before it starts again',
      class extends Interpreter {
        protected override play(rule: Parameters<Interpreter['play']>[0]): void {
          if (this.heard(1)?.sound !== rule.sound) super.play(rule);
        }
      },
      're-squash',
      '"splat", frame 2 of 14',
    ],
  ];

  it.each(MUTANTS)('an interpreter that %s is caught', (_, Mutant, run, expected) => {
    const options: PlayOptions = { interpreter: (...args) => new Mutant(...args) };
    expect(play(clean, named(run)).failure).toBeNull();
    const { failure } = play(clean, named(run), options);
    expect(failure && first(failure)?.kind).toBe('sound');
    expect(failure && first(failure)?.expected).toContain(expected);
  });
});

describe('an agreement about sound', () => {
  it('is refused where no sound was heard', () => {
    const silent = compileSilenced();
    // Nothing can start one here, so the two agree, and about silence only.
    const mute = <Rule extends { readonly actions: readonly RuleAction[] }>(rule: Rule) => ({
      ...rule,
      actions: rule.actions.filter(({ kind }) => kind !== 'play'),
    });
    const { game } = silent;
    const ir: GameIr = {
      ...game,
      hops: null,
      collisions: game.collisions.map(mute),
      reaches: game.reaches.map(mute),
      runOut: game.runOut && { ...game.runOut, plays: [] },
    };
    expect(() => soak({ ...silent, game: ir }, SOAK_SEED, 0)).toThrow(
      'Frog Crossing has sounds, and agreed without one being played',
    );
  }, 180_000);
});
