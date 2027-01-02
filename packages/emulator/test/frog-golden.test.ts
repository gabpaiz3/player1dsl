import { assembleSource } from '@player1dsl/assembler';
import { describe, expect, it } from 'vitest';
import {
  compareGolden,
  expandInputs,
  type GoldenFrame,
  type GoldenMismatch,
  parseGolden,
} from '../src/index.ts';
import {
  compileExample,
  missingFiles,
  playScript,
  readRepo,
  scriptOf,
} from './support/compiled-golden.ts';
import { FROG_CROSSING } from './support/frog-golden.ts';
import { patchOnce } from './support/lane-play.ts';

/**
 * Frog-crossing against its golden.
 *
 * What a green result here means, and does not, is in `support/rally-golden.ts` and
 * `support/frog-golden.ts`: the golden is the compiler's own output, kept after
 * other tests had checked it. So a red result is a CHANGE, not proof of a bug, and
 * the way to clear it is to find out which (docs/testing.md, "Goldens").
 *
 * That the script does what it says is `frog-golden-coverage.test.ts`.
 */
const text = readRepo(FROG_CROSSING.trace);
const golden = parseGolden(text);
const script = scriptOf(FROG_CROSSING);
const frog = compileExample(FROG_CROSSING);
const actual: GoldenFrame[] = [...playScript(frog.rom, script)].map((f) => f.golden);

/** What was pressed, frame by frame, with a button that was up as false. */
const pressed = (frames: readonly GoldenFrame[]) =>
  frames.map(({ swcha, fire0 = false, fire1 = false }) => ({ swcha, fire0, fire1 }));
const summary = (found: readonly GoldenMismatch[]) => found.map((m) => `[${m.frame}] ${m.kind}`);

describe("frog-crossing's golden", () => {
  it('was recorded with the committed script, all of it, buttons included', () => {
    expect(golden).toHaveLength(199);
    expect(pressed(golden)).toEqual(expandInputs(script));
    // The extraction found buttons: fire and joystick 2's, in play and after it.
    const held = (button: 'fire0' | 'fire1') => golden.flatMap((f) => (f[button] ? [f.index] : []));
    expect(held('fire0')).toHaveLength(2 + 16 + 1);
    expect(held('fire1')).toEqual([68, 69, 156, 157]);
  });

  it('matches what the compiler builds from the example today', () => {
    expect(compareGolden(golden, actual).map((m) => `[${m.frame}] ${m.kind}: ${m.detail}`)).toEqual(
      [],
    );
  });

  /** A reader who opens only the trace has to meet this before the first frame. */
  it('says in its own header that it is the compiler that wrote it', () => {
    const header = text.slice(0, text.indexOf('\nframe 0 '));
    expect(header).toContain(`# rom: ${FROG_CROSSING.source}, as the COMPILER builds it`);
    expect(header).toContain('NOT INDEPENDENT EVIDENCE');
    expect(header).toContain('npm run golden -- --record-frog-crossing');
    expect(header).toMatch(/^# behaviour tests passed, (but|and) the picture /m);
    expect(header).toContain('# Compared, in order: what was pressed;');
  });

  /** `lanes-emitted` plays the reference's own .p1, and the soak plays frog-lives.p1. */
  it('says which game each check was made on', () => {
    const header = text.slice(0, text.indexOf('\nframe 0 ')).replaceAll('\n# ', ' ');
    expect(header).toContain(
      "code of the lane kernel matched the hand-written lanes.asm, on that reference's own " +
        'road, art and HUD and not on this game',
    );
    expect(header).toContain(
      "this game's own picture matched the playtester's interpreter of the source " +
        '(playtest-lives-frog-soak), on frog-lives.p1, which builds the same assembly',
    );
  });

  /** As `rally-recording.test.ts` has it for rally. */
  it('rests on tests that are all there, the two halves of the lane kernel among them', () => {
    expect(missingFiles(FROG_CROSSING.restsOn)).toEqual([]);
    expect(FROG_CROSSING.restsOn).toEqual(
      expect.arrayContaining([
        'packages/emulator/test/lanes-reference.test.ts',
        'packages/emulator/test/lanes-emitted.test.ts',
        'packages/playtest/test/playtest-lives-frog-soak.test.ts',
      ]),
    );
  });
});

/** The restart depends on fire, and so does what the trace says was pressed. */
describe("frog-crossing's golden, with what was pressed changed in its text", () => {
  /** The committed text with one frame's line edited. */
  const withLine = (frame: number, from: string, to: string) => {
    const line = text.split('\n').find((l) => l.startsWith(`frame ${frame} `));
    if (!line?.includes(from)) throw new Error(`frame ${frame} does not say "${from}"`);
    return parseGolden(text.replace(`${line}\n`, () => `${line.replace(from, to)}\n`));
  };

  it.each([
    ['fire left out', 167, ' fire=0', ''],
    ["joystick 2's button left out", 68, ' fire=1', ''],
    ['the other button', 167, ' fire=0', ' fire=1'],
    ['both for one', 167, ' fire=0', ' fire=01'],
    ['fire where there was none', 168, ' lines=', ' fire=0 lines='],
    ['another way of the stick', 57, 'swcha=$ef', 'swcha=$df'],
  ])('%s is rejected, on its frame', (_what, frame, from, to) => {
    const changed = withLine(frame, from, to);
    expect(summary(compareGolden(changed, actual))).toEqual([`[${frame}] input`]);
    expect(pressed(changed)).not.toEqual(expandInputs(script));
  });
});

/**
 * The comparison can fail.
 *
 * Each case edits the assembly the compiler emitted, once and in as many bytes, so
 * nothing else moves. Each names the first frame that may differ, which is where
 * the script makes the fault matter.
 */
describe("frog-crossing's golden rejects", () => {
  function firstDifference(rom: Uint8Array): string | null {
    for (const { golden: got } of playScript(rom, script)) {
      const want = golden[got.index];
      if (!want) throw new Error(`the golden has no frame ${got.index}`);
      const [first] = compareGolden([want], [got]);
      if (first) return `[${got.index}] ${first.kind}`;
    }
    return null;
  }
  /** One edit, in the part of the source that starts a new game. */
  const inRestart = (from: string, to: string) => (source: string) => {
    const at = source.indexOf('; a new game: everything the game declares');
    expect(at).toBeGreaterThan(0);
    return source.slice(0, at) + patchOnce(source.slice(at), from, to);
  };
  const once = (from: string, to: string) => (source: string) => patchOnce(source, from, to);

  it.each([
    // Lane 5's car, from x 80 at 3 a frame, is first past 159 on its 27th step.
    [
      'a car one pixel off, once it has wrapped',
      '[25] record',
      once('    sbc #160\n.tf0_5Ok', '    sbc #161\n.tf0_5Ok'),
    ],
    ['a life not taken', '[14] record', once('    dec frogs_lives\n', '    bit frogs_lives\n')],
    [
      "the game over's bar in the wrong red",
      '[140] record',
      once('    lda #$46                ; the game is over', '    lda #$44'),
    ],
    [
      'one frog too many, when one is left',
      '[28] record',
      once(
        'LivesCopies\n    .byte $00\n    .byte $00',
        'LivesCopies\n    .byte $00\n    .byte $01',
      ),
    ],
    [
      "a restart that leaves lane 5's car where it was",
      '[167] record',
      inRestart('    sta traffic_x_5\n', '    bit traffic_x_5\n'),
    ],
    [
      'a fire button that need not be let go',
      '[140] record',
      once('    lda #1                  ; over, and waiting', '    lda #2 ; over, and waiting'),
    ],
    [
      "joystick 2's button read for joystick 1's",
      '[156] record',
      once('    bit INPT4 ', '    bit INPT5 '),
    ],
    [
      "joystick 2 using up joystick 1's press",
      '[74] record',
      once(
        '    ora #$0F                ; only joystick1',
        '    ora #$00                ; only joystick1',
      ),
    ],
    [
      'a hop down to the start refused',
      '[189] record',
      once(
        '    cpx #9                  ; the last lane',
        '    cpx #8                  ; the last lane',
      ),
    ],
  ] as const)('%s', (_fault, difference, edit) => {
    const source = edit(frog.source);
    expect(source).not.toBe(frog.source);
    expect(firstDifference(assembleSource(source, 'frog-edited.asm').rom)).toBe(difference);
  });
});
