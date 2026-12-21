import { assembleSource } from '@player1dsl/assembler';
import { describe, expect, it } from 'vitest';
import {
  compareGolden,
  expandScript,
  type GoldenFrame,
  type GoldenMismatch,
  parseGolden,
} from '../src/index.ts';
import { registerName } from '../src/trace.ts';
import {
  compileRally,
  playRally,
  RALLY_TRACE,
  rallyScript,
  readRepo,
} from './support/rally-golden.ts';

/**
 * Rally against its golden.
 *
 * What a green result here means, and does not, is in `support/rally-golden.ts`:
 * the golden is the compiler's own output, kept after other tests had checked
 * it. So a red result is a CHANGE, not proof of a bug, and the way to clear it is
 * to find out which. It is never `npm run golden`, which refuses to replace the
 * file (docs/testing.md, "Goldens").
 *
 * That the script reaches every rule is `rally-golden-coverage.test.ts`.
 */
const text = readRepo(RALLY_TRACE);
const golden = parseGolden(text);
const script = rallyScript();
const rally = compileRally();

/** The first frame that differs from the golden, with everything wrong in it. */
function firstDifference(rom: Uint8Array): { frame: number; mismatches: GoldenMismatch[] } | null {
  let i = 0;
  for (const { golden: got } of playRally(rom, script)) {
    const want = golden[i];
    if (!want) throw new Error(`the golden has no frame ${i}`);
    const mismatches = compareGolden([want], [got]);
    if (mismatches.length > 0) return { frame: i, mismatches };
    i += 1;
  }
  expect(i).toBe(golden.length);
  return null;
}

describe("rally's golden", () => {
  const actual: GoldenFrame[] = [...playRally(rally.rom, script)].map((f) => f.golden);

  it('was recorded with the committed script, all of it', () => {
    expect(golden.length).toBeGreaterThan(300);
    expect(golden.map((f) => f.swcha)).toEqual(expandScript(script));
  });

  it('matches what the compiler builds from the example today', () => {
    expect(compareGolden(golden, actual).map((m) => `[${m.frame}] ${m.kind}: ${m.detail}`)).toEqual(
      [],
    );
  });

  /**
   * tank-arena clears GRP late once a tank is at its left wall. Rally has
   * nothing like it, and this says so without depending on where the puck went:
   * a write in horizontal blank is in time wherever the object is.
   */
  it('writes every object register in horizontal blank, so none can miss a deadline', () => {
    for (const name of ['GRP0', 'GRP1', 'ENABL']) {
      const writes = golden.flatMap((f) =>
        f.records.filter((r) => registerName(r.register) === name),
      );
      expect(writes.length, name).toBeGreaterThan(golden.length);
      expect(
        writes.filter((r) => r.pixel >= 0),
        name,
      ).toEqual([]);
    }
    expect(compareGolden(actual, actual)).toEqual([]);
  });

  /** A reader who opens only the trace has to meet this before the first frame. */
  it('says in its own header that it is the compiler that wrote it', () => {
    const header = text.slice(0, text.indexOf('\nframe 0 '));
    expect(header).toContain('# rom: examples/rally/rally.p1, as the COMPILER builds it');
    expect(header).toContain('NOT INDEPENDENT EVIDENCE');
  });
});

/**
 * The comparison can fail.
 *
 * Each case edits the assembly the compiler emitted, once, and the golden must
 * reject it on the frame that rule first matters. These are the known-positives
 * CI keeps. Faults put into the compiler itself, and the ones this golden cannot
 * see, are in step 9 of docs/superpowers/specs/2026-12-14-joystick-pong-design.md.
 */
describe("rally's golden rejects", { timeout: 30_000 }, () => {
  /** Assemble the emitted program with one edit. Throws unless it applies exactly once. */
  function edited(edit: (source: string) => string): Uint8Array {
    const source = edit(rally.source);
    if (source === rally.source) throw new Error('the edit changed nothing');
    return assembleSource(source, 'rally-edited.asm').rom;
  }
  const once = (from: string, to: string) => (source: string) => {
    expect(source.split(from), from).toHaveLength(2);
    return source.replace(from, () => to);
  };
  /** Cut from one marker up to another, and put it back before a third. */
  const moved = (from: string, until: string, before: string) => (source: string) => {
    for (const marker of [from, until, before]) expect(source.split(marker)).toHaveLength(2);
    const block = source.slice(source.indexOf(from), source.indexOf(until));
    expect(block.length).toBeGreaterThan(100);
    return source.replace(block, '').replace(before, () => `${block}${before}`);
  };

  it.each([
    [
      'a paddle bound one line short',
      82,
      'record',
      once('ldx paddle1_y\n    cpx #173', 'ldx paddle1_y\n    cpx #172'),
    ],
    ['a velocity whose sign is read backwards', 0, 'record', once('bmi .mv2XNeg', 'bpl .mv2XNeg')],
    [
      'a top-or-bottom debounce that is never cleared',
      174,
      'record',
      once('.tc0NoContact\n    lda #0\n    sta puck_bottom_top_touch', '.tc0NoContact\n    lda #0'),
    ],
    [
      'a paddle debounce that is never set',
      516,
      'record',
      once('lda #1\n    sta puck_paddle0_hit', 'lda #0\n    sta puck_paddle0_hit'),
    ],
    // Served one step late: at x 15, not 14. That is one more pass of the divide
    // loop, so the ball's coarse strobe moves: a clock, not a value.
    [
      'the edges tested before the puck moves',
      133,
      'clock',
      moved(
        '; when puck touches field top or bottom',
        '    lda p0_score\n    asl',
        '; puck moves by velocity',
      ),
    ],
    ['a paddle in the wrong red', 0, 'record', once('lda #$46', 'lda #$44')],
    [
      'the ball switched on after the beam has passed it',
      0,
      'deadline',
      (source: string) =>
        once(
          '    sta gfx1\n    txa\n    clc',
          '    sta gfx1\n    lda gfx2\n    sta ENABL\n    txa\n    clc',
        )(once('    lda gfx2\n    sta ENABL\n    txa', '    txa')(source)),
    ],
  ] as const)('%s', (_fault, frame, kind, edit) => {
    const found = firstDifference(edited(edit));
    expect(found?.mismatches.map((m) => m.kind)).toContain(kind);
    expect(found?.frame).toBe(frame);
  });

  /**
   * What it cannot see. The loop runs 74 of 76 cycles, and one more moves no
   * write out of horizontal blank and no line: a golden asserts what reaches
   * the screen, not cycles (SPEC 11.1). `rally-field-emitted.test.ts` pins the
   * 74. Three more overruns the line, and that it does see.
   */
  it('a field loop that overruns its line, and not one that is a cycle slower', () => {
    // The first is the same store with an absolute address: 4 cycles for 3.
    const slower = (by: string) => edited(once('sta gfx2\n    dex\n', `${by}\n    dex\n`));
    expect(firstDifference(slower('.byte $8D, gfx2, $00'))).toBeNull();
    const overrun = firstDifference(slower('sta gfx2\n    bit gfx2'));
    expect(overrun?.frame).toBe(0);
    expect(overrun?.mismatches[0]?.kind).toBe('structure');
  });
});
