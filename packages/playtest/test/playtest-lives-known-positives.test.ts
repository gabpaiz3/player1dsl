import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  compile,
  type Disagreement,
  edit,
  type Failure,
  formatFailure,
  Interpreter,
  Picture,
  type PlayOptions,
  plan,
  play,
  type Sticks,
  type Subject,
} from '../src/index.ts';
import { edited, SOAK_SEED } from './support/playtest-corpus.ts';
import {
  FROG_DIGIT,
  FROG_LIVES,
  RALLY_LIVES,
  rallyTouchingAtStart,
  WHOLE,
} from './support/playtest-lives.ts';

/**
 * The cross-check of games with lives, shown able to fail from both sides, as
 * `playtest-lanes-known-positives.test.ts` does for lanes (testing.md, disciplines 1 to 3).
 *
 * The ROM side: one bug at a time edited into the emitted assembly, each found by a named
 * run of CI's own plan, on the frame and about the variable given. The expected frame and
 * values were worked out from SPEC 4.3 before the case was run. The lines edited were read
 * only after every fixture had been compared and had agreed (2027-01-01), never before.
 *
 * The interpreter side: the clean ROM against an interpreter or a picture with one meaning
 * of SPEC 4.3 changed.
 */

const FROG = readFileSync(FROG_LIVES, 'utf8');
const DIGIT = readFileSync(FROG_DIGIT, 'utf8');
const RALLY = readFileSync(RALLY_LIVES, 'utf8');

const plans = new Map<string, ReturnType<typeof plan>>();

/** The run of that name in CI's plan for a game. Planned once a game. */
function runNamed(subject: Subject, text: string, name: string) {
  const planned = plans.get(text) ?? plan(subject, SOAK_SEED, 0);
  plans.set(text, planned);
  const run = planned.find((r) => r.name === name || r.name === `the game ends: ${name}`);
  if (!run) throw new Error(`CI plans no run called "${name}"`);
  return run;
}

/** Plays one run of a game whose ROM has been edited, or against an edited reading of it. */
function failureOf(
  text: string,
  name: string,
  rom: (source: string) => string = (source) => source,
  options: PlayOptions = {},
): Failure {
  const clean = compile(text, 'lives.p1');
  const run = runNamed(clean, text, name);
  // The same run agrees on the same game with nothing edited, so the edit is what failed.
  const unedited = play(clean, run).failure;
  expect(unedited && formatFailure(unedited)).toBeNull();
  const { failure } = play(compile(text, 'lives.p1', rom), run, options);
  if (!failure) throw new Error(`"${name}" did not catch it`);
  return failure;
}

const swap = (from: string, to: string) => (source: string) => edited(source, from, to);

const IDLE_END = 'the button idle, then the earliest restart';
const HELD = 'the button held through the end and the restart';
const OTHER = 'the other button';
const OTHER_HELD = 'the other button held down throughout';
const WAIT = 'a long wait with the sticks moving';

interface RomCase {
  readonly bug: string;
  readonly text?: string;
  readonly rom: (source: string) => string;
  readonly run: string;
  readonly wants: Partial<Disagreement>;
  /** How many frames after the one the game ended in it must fail. 0 is that frame. */
  readonly after: number;
}

const state = (what: string, expected: number, actual: number): Partial<Disagreement> => ({
  kind: 'state',
  what,
  expected: String(expected),
  actual: String(actual),
});

/** The digit and the score in each other's places, so that the lives are P0, over in their green. */
function livesFirst(): string {
  const score = '    score p0 at (60, 2) digits 1 start 0 color hud\n';
  const lives = '    lives frogs at (92, 2) start 5 color green\n';
  const swapped = lives.replace('92', '60') + score.replace('60', '92');
  const text = edited(edited(DIGIT, lives, ''), score, swapped);
  return edited(text, 'over color red', 'over color green');
}

/** The button the rule names read only while the other joystick's is up, in every fixture. */
const BOTH_BUTTONS = (
  [
    ['frog-lives', FROG, 'INPT5', 'frogs_lives', 3],
    ['frog-lives-digit', DIGIT, 'INPT5', 'frogs_lives', 5],
    ['rally-lives', RALLY, 'INPT4', 'tries_lives', 2],
  ] as const
).flatMap(([game, text, other, lives, most]): RomCase[] => [
  {
    bug: `a restart that arms only while both buttons are up: ${game}`,
    text,
    rom: (source) => {
      const armed = / {4}bmi \.againSet .*\n/;
      expect(source.split(armed)).toHaveLength(2);
      return source.replace(
        armed,
        `    bpl .down\n    bit ${other}\n    bmi .againSet\n    jmp .againRead\n.down\n`,
      );
    },
    run: OTHER_HELD,
    wants: state(lives, most, 0),
    after: 3,
  },
  {
    bug: `a press that counts only while the other button is up: ${game}`,
    text,
    rom: swap(
      '    ldx #0\n.againSet\n',
      `    bit ${other}\n    bpl .againRead\n    ldx #0\n.againSet\n`,
    ),
    run: OTHER_HELD,
    wants: state(lives, most, 0),
    after: 3,
  },
]);

const ROM_CASES: readonly RomCase[] = [
  ...BOTH_BUTTONS,
  {
    // The 0 cannot be seen on the bar, but its copy, in front, hides most of the score.
    bug: 'a second copy of an unseen 0, over the final score',
    text: livesFirst(),
    rom: (source) => {
      const setUp = "; the HUD's set-up, from the state the rules left\n";
      const below =
        "; below the HUD, the scene's own background again\n    lda #$00\n    sta COLUBK\n";
      const two = '    lda gameOver\n    beq .oneCopy\n    lda #2\n.oneCopy\n    sta NUSIZ0\n';
      return edited(edited(source, setUp, setUp + two), below, `${below}    sta NUSIZ0\n`);
    },
    run: IDLE_END,
    wants: {
      kind: 'picture',
      what: 'P0 (lives frogs)',
      line: 43,
      expected: 'pixels 65-68',
      actual: 'pixels 65-68, 97-100',
    },
    after: 1,
  },
  {
    bug: 'a life not taken',
    rom: swap('    dec frogs_lives\n', ''),
    run: IDLE_END,
    wants: state('frogs_lives', 0, 1),
    after: 0,
  },
  {
    bug: 'lives that go below 0, where a rule takes two',
    text: edited(FROG, '  lives frogs -= 1\n', '  lives frogs -= 1\n  lives frogs -= 1\n'),
    rom: (source) => source.replace(/ {4}beq (\.sc\w+None) .*\n/g, ''),
    run: IDLE_END,
    wants: state('frogs_lives', 0, 255),
    after: 0,
  },
  {
    bug: 'a restart that keeps the score',
    rom: swap(
      '    lda #$00\n    sta p0_score\n    lda #$03\n    sta frogs_lives\n',
      '    lda #$03\n    sta frogs_lives\n',
    ),
    run: IDLE_END,
    wants: state('p0_score', 0, 7),
    after: 2,
  },
  {
    bug: 'a restart that forgets a car',
    rom: (source) => {
      // The second of the two stores: the first is power-on's.
      const store = '    lda #$8C\n    sta traffic_x_8\n';
      const at = source.lastIndexOf(store);
      expect(at).toBeGreaterThan(source.indexOf(store));
      return source.slice(0, at) + source.slice(at + store.length);
    },
    run: IDLE_END,
    wants: { kind: 'state', what: 'traffic_x_8', expected: '140' },
    after: 2,
  },
  {
    bug: 'a restart that lets the stick go',
    rom: swap(
      '    lda #$01\n    sta frog_held\n.againWait0',
      '    lda #$00\n    sta frog_held\n.againWait0',
    ),
    run: IDLE_END,
    wants: state('frog_held', 1, 0),
    after: 2,
  },
  {
    bug: 'a restart on a button held since before the end',
    rom: swap('    bne .againRead           ; held since the game was played\n', ''),
    run: HELD,
    wants: state('frogs_lives', 0, 3),
    after: 1,
  },
  {
    bug: 'the other joystick`s button read',
    rom: swap('    bit INPT4 ', '    bit INPT5 '),
    run: OTHER,
    // The other button: up on the first frame after the end, and down on the second.
    wants: state('frogs_lives', 0, 3),
    after: 2,
  },
  {
    bug: 'a car that moves while the game is over',
    rom: swap('.blankFrozen\n', '.blankFrozen\n    inc traffic_x_1\n'),
    run: WAIT,
    wants: { kind: 'state', what: 'traffic_x_1' },
    after: 1,
  },
  {
    bug: 'a HUD that stays black',
    rom: swap('    lda #$46                ; the game is over\n', '    lda #$00\n'),
    run: IDLE_END,
    wants: { kind: 'colour', what: 'COLUBK', line: 40, expected: '$46', actual: '$00' },
    after: 1,
  },
  {
    // A `touches` rule takes the try before the picture, which is an ordinary one.
    bug: 'a bar that shows as soon as no try is left',
    text: RALLY,
    rom: swap(
      '    ldx gameOver\n    beq .hudPlaying\n',
      '    ldx tries_lives\n    bne .hudPlaying\n',
    ),
    run: IDLE_END,
    wants: { kind: 'colour', what: 'COLUBK', line: 40, expected: '$00', actual: '$46' },
    after: 0,
  },
  {
    bug: 'a bar that runs on below the HUD',
    rom: swap(
      "; below the HUD, the scene's own background again\n    lda #$00\n    sta COLUBK\n",
      '',
    ),
    run: IDLE_END,
    wants: { kind: 'colour', what: 'COLUBK', line: 52, expected: '$00', actual: '$46' },
    after: 1,
  },
  {
    bug: 'a frozen path one line short above the picture',
    rom: swap('.againWait1\n    sta WSYNC\n', '.againWait1\n'),
    run: IDLE_END,
    wants: {
      kind: 'frame',
      what: 'length',
      expected: '262 lines (3/37/192/30)',
      actual: '261 lines (3/36/192/30)',
    },
    after: 1,
  },
  {
    bug: 'a frozen path one line short below the picture',
    rom: swap('    sta WSYNC\n    sta WSYNC\n.overDone\n', '    sta WSYNC\n.overDone\n'),
    run: IDLE_END,
    wants: { kind: 'frame', what: 'length', actual: '261 lines (3/37/192/29)' },
    after: 1,
  },
  {
    bug: 'an icon left when no life is',
    rom: swap('    lda #<LivesBlank', '    lda #<LivesIcon '),
    run: IDLE_END,
    wants: { kind: 'picture', what: 'P1 (lives frogs)', line: 43, expected: 'nothing' },
    after: 1,
  },
  {
    // The frog stays on the car while the game is over, and the latch stays set with it.
    // The new game's frog is in its own lane, touching nothing.
    bug: 'a contact kept from the frozen pictures',
    text: edit.hitsNoReturn(FROG),
    rom: swap("    sta CXCLR              ; the frozen picture's contacts never count\n", ''),
    run: IDLE_END,
    wants: state('frogs_lives', 3, 2),
    after: 2,
  },
  {
    // $F0 is set on the frame that restarts, and sends its overscan the frozen way.
    bug: 'no hits rule on the restart frame',
    text: rallyTouchingAtStart(),
    rom: (source) => {
      const marked = edited(
        source,
        '    stx gameOver\n.againRead\n',
        '    stx gameOver\n    txa\n    bne .againRead\n    inc $F0\n.againRead\n',
      );
      const sent = edited(
        marked,
        '    lda gameOver\n    beq .overLive\n',
        '    lda gameOver\n    ora $F0\n    beq .overLive\n',
      );
      return edited(sent, '.overFrozen\n', '.overFrozen\n    lda #0\n    sta $F0\n');
    },
    run: IDLE_END,
    wants: state('puck_paddle0_hit', 1, 0),
    after: 2,
  },
];

describe('a ROM with one bug in its lives or its end', () => {
  it.each(ROM_CASES.map((c) => [c.bug, c] as const))(
    '%s',
    (_, { text = FROG, rom, run, wants, after }) => {
      const failure = failureOf(text, run, rom);
      expect(failure.disagreements).toContainEqual(expect.objectContaining(wants));
      // The run plays `lead` frames first, and the last of them ends the game.
      const end = lastPlayed(compile(text, 'lives.p1'), failure.run);
      expect(failure.input.length - 1 - end).toBe(after);
    },
  );

  // It needs two lives left to take two from, so it is caught before any end: in the whole
  // games, on the first life lost.
  it('two lives taken for one', () => {
    const failure = failureOf(
      FROG,
      WHOLE,
      swap('    dec frogs_lives\n', '    dec frogs_lives\n    dec frogs_lives\n'),
    );
    expect(failure.disagreements).toEqual([expect.objectContaining(state('frogs_lives', 2, 1))]);
  });
});

/** The index in a run's input of the frame its first game ends in, by the interpreter. */
function lastPlayed(subject: Subject, run: Failure['run']): number {
  const variable = subject.game.runOut?.variable ?? '';
  let end = -1;
  let frame = -2; // `play` steps frame 1 before the run's first
  class Watching extends Interpreter {
    override afterPicture(overlap: (a: string, b: string) => boolean): void {
      super.afterPicture(overlap);
      frame += 1;
      if (end < 0 && frame >= 0 && this.get(variable) === 0) end = frame;
    }
  }
  const options = {
    interpreter: (...args: ConstructorParameters<typeof Interpreter>) => new Watching(...args),
  };
  expect(play(subject, run, options).failure).toBeNull();
  return end;
}

/** An interpreter with one meaning of SPEC 4.3 changed. */
type Mutant = new (...args: ConstructorParameters<typeof Interpreter>) => Interpreter;

const MUTANTS: readonly (readonly [string, Mutant, string, Partial<Disagreement>])[] = [
  [
    'takes no life',
    class extends Interpreter {
      protected override loseLife(): void {}
    },
    IDLE_END,
    state('frogs_lives', 1, 0),
  ],
  [
    'takes two lives for one',
    class extends Interpreter {
      protected override loseLife(variable: string): void {
        super.loseLife(variable);
        super.loseLife(variable);
      }
    },
    WHOLE,
    state('frogs_lives', 1, 2),
  ],
  [
    'keeps the score at a restart',
    class extends Interpreter {
      protected override restart(runOut: Parameters<Interpreter['restart']>[0]): void {
        const score = this.get('p0_score');
        super.restart(runOut);
        this.set('p0_score', score);
      }
    },
    IDLE_END,
    state('p0_score', 7, 0),
  ],
  [
    'restarts on a held button',
    class extends Interpreter {
      protected override readButton(
        runOut: Parameters<Interpreter['readButton']>[0],
        sticks: Sticks,
      ): 'over' | 'restart' {
        return sticks[runOut.control].fire ? 'restart' : super.readButton(runOut, sticks);
      }
    },
    HELD,
    state('frogs_lives', 3, 0),
  ],
  [
    'moves the cars while the game is over',
    class extends Interpreter {
      override beforePicture(sticks: Sticks): void {
        super.beforePicture(sticks);
        if (this.kind === 'over') this.set('traffic_x_1', (this.get('traffic_x_1') + 1) % 160);
      }
    },
    WAIT,
    { kind: 'state', what: 'traffic_x_1' },
  ],
];

describe('an interpreter with one meaning changed, against the clean ROM', () => {
  it.each(MUTANTS)('%s', (_, mutant, run, wants) => {
    const failure = failureOf(FROG, run, undefined, {
      interpreter: (...args) => new mutant(...args),
    });
    expect(failure.disagreements).toContainEqual(expect.objectContaining(wants));
  });

  it('a picture whose HUD stays black', () => {
    class Black extends Picture {
      protected override backgroundIn(state: Interpreter): Int16Array {
        state.kind = 'played';
        return super.backgroundIn(state);
      }
    }
    const failure = failureOf(FROG, IDLE_END, undefined, {
      picture: (...args) => new Black(...args),
    });
    expect(failure.disagreements).toContainEqual(
      expect.objectContaining({ kind: 'colour', line: 51, expected: '$00', actual: '$46' }),
    );
  });

  it('a picture with an icon too many', () => {
    class More extends Picture {
      protected override iconStarts(...[lives, left]: Parameters<Picture['iconStarts']>) {
        return super.iconStarts(lives, left + 1);
      }
    }
    const failure = failureOf(FROG, IDLE_END, undefined, {
      picture: (...args) => new More(...args),
    });
    expect(failure.disagreements).toContainEqual(
      expect.objectContaining({ kind: 'picture', what: 'P1 (lives frogs)', line: 43 }),
    );
  });
});
