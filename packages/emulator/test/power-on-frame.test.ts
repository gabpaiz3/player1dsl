import { readFileSync } from 'node:fs';
import { assembleSource } from '@player1dsl/assembler';
import { build, check } from '@player1dsl/compiler';
import { parse } from '@player1dsl/parser';
import { describe, expect, it } from 'vitest';
import { COMPILED_SCENES } from '../../../tools/compiled-asm.ts';
import { CPU_CYCLES_PER_SCANLINE, type FrameResult, Machine, TIA } from '../src/index.ts';
import { patchOnce } from './support/lane-play.ts';

/**
 * Every whole frame is 262 lines, split 3/37/192/30, the first one after power-on
 * too, however long a game's reset is.
 *
 * LENGTH. The reset clears memory through `WSYNC`, so what follows it starts at a
 * known cycle, and the set-up code after that is as long as the game has values to
 * set: 5 cycles for most. Until 2027-01-01 the first `sta VSYNC` landed wherever that
 * code ended. Completing on cycles 72 to 75 of a line, it left no room for the
 * `sta WSYNC` after it, which fell on the next line, and the frame read 263.
 *
 * SPLIT. The clear also turns `VBLANK` off, and a frame turns it on only in overscan.
 * So the first whole frame's 37 blank lines were shown, and it read 3/0/229/30.
 *
 * The reset's length is the variable here, one cycle at a time through a whole line.
 * The known positives take out the lines of the reset that prevent each fault, one
 * fault at a time, which is also what shows the sweep reaches every cycle.
 *
 * Only the first `runFrame` is left out: it is the power-on frame, which ends at
 * the first VSYNC. Helpers that settle for two frames would hide the one at fault.
 */
const FROG = 'examples/frog-crossing/frog-crossing.p1';
const RALLY = 'examples/rally/rally.p1';
const TANKS = 'examples/tank-arena/tank-arena.p1';

const read = (path: string) => readFileSync(path, 'utf8');
const sourceOf = (text: string, isStatic = false) =>
  build(check(parse(text, 'power-on.p1')), { static: isStatic }).source;

/** The reset's last line before the game's own set-up, and the lines it ends on. */
const CLEARED = '; x wrapped past 0; clear location $00 too\n';
const BLANKS = '    lda #2\n    sta VBLANK              ; blanking on';
const ENDS_LINE = "    sta WSYNC               ; end the reset's line";

/** `source` without the lines that start with `text`, which must be there once. */
function without(source: string, text: string): string {
  const at = source.indexOf(text, source.indexOf(CLEARED));
  const main = source.indexOf('\nMainLoop\n');
  if (at < 0 || at > main) throw new Error(`the reset has no "${text}"`);
  return source.slice(0, at) + source.slice(source.indexOf('\n', at + text.length) + 1);
}
const withoutTheWsync = (source: string) => without(source, ENDS_LINE);
const withoutTheVblank = (source: string) => without(source, BLANKS);

/** `source` with `cycles` more in its reset. One cycle alone cannot be spent. */
function longerReset(source: string, cycles: number): string {
  const odd = cycles % 2 === 1;
  const pad = `${odd ? '    bit $80\n' : ''}${'    nop\n'.repeat((odd ? cycles - 3 : cycles) / 2)}`;
  return patchOnce(source, CLEARED, CLEARED + pad);
}

interface Start {
  /** The cycle of its line that the first VSYNC write completes on, from 1 to 76. */
  readonly landing: number;
  /** The power-on frame's lines, which FRAME-1 does not fix. */
  readonly powerOn: number;
  /** Each whole frame after it: its lines, and how they split. */
  readonly whole: readonly string[];
}

const WHOLE_FRAMES = 4;
const GOOD = '262 = 3/37/192/30';
const ALL_GOOD = Array<string>(WHOLE_FRAMES).fill(GOOD);

const shape = (f: FrameResult) =>
  `${f.scanlines} = ${f.vsyncLines}/${f.vblankLines}/${f.visibleLines}/${f.overscanLines}`;

function start(source: string): Start {
  const machine = new Machine(assembleSource(source, 'power-on.asm').rom);
  const powerOn = machine.runFrame({ trace: true });
  const vsync = powerOn.writes?.at(-1);
  if (vsync?.register !== TIA.VSYNC || vsync.value !== 2) {
    throw new Error('the power-on frame does not end on the write that turns VSYNC on');
  }
  return {
    landing: vsync.clock / 3 + 1,
    powerOn: powerOn.scanlines,
    whole: Array.from({ length: WHOLE_FRAMES }, () => shape(machine.runFrame())),
  };
}

/** One start for each cycle a reset can end on: 0 to 77 more, without the impossible 1. */
const LONGER = Array.from({ length: CPU_CYCLES_PER_SCANLINE }, (_, i) => (i === 1 ? 77 : i));
const sweep = (source: string) => LONGER.map((cycles) => start(longerReset(source, cycles)));

const wrong = (starts: readonly Start[]) =>
  starts.filter(({ whole }) => whole.some((frame) => frame !== GOOD));
const ascending = (a: number, b: number) => a - b;

describe('FRAME-1: the first whole frame after power-on, over every length of reset', () => {
  const games = [
    ['frog-crossing', FROG, false],
    ['frog-crossing --static', FROG, true],
    ['rally', RALLY, false],
    ['tank-arena', TANKS, false],
  ] as const;

  it.each(games)('%s: 262 lines, and VSYNC starts at one point of the line', (_, path, still) => {
    const starts = sweep(sourceOf(read(path), still));
    expect(starts).toHaveLength(76);
    expect(wrong(starts)).toEqual([]);
    expect([...new Set(starts.map((s) => s.landing))]).toEqual([5]);
  });

  it.each(games)(
    'known positive: %s without the WSYNC lands on every cycle, and 72 to 75 read 263',
    (_, path, still) => {
      const starts = sweep(withoutTheWsync(sourceOf(read(path), still)));
      expect(starts.map((s) => s.landing).sort(ascending)).toEqual(
        Array.from({ length: 76 }, (_, i) => i + 1),
      );
      const late = wrong(starts);
      expect(late.map((s) => s.landing).sort(ascending)).toEqual([72, 73, 74, 75]);
      // And only the first whole frame: the ROM settles by itself after it.
      for (const { whole } of late) {
        expect(whole).toEqual(['263 = 4/37/192/30', GOOD, GOOD, GOOD]);
      }
    },
  );

  it.each(games)(
    'known positive: %s without its VBLANK write shows 37 blank lines, at every length',
    (_, path, still) => {
      const starts = sweep(withoutTheVblank(sourceOf(read(path), still)));
      expect(starts).toHaveLength(76);
      for (const { whole } of starts) {
        expect(whole).toEqual(['262 = 3/0/229/30', GOOD, GOOD, GOOD]);
      }
    },
  );

  /**
   * More set-up than any game can have: 120 bytes of RAM at 5 cycles each, four
   * registers and the lane pointers are 628 cycles, 8.3 lines. All of it is in the
   * power-on frame.
   */
  it('a reset 10 lines longer lengthens the power-on frame and no other', () => {
    const source = sourceOf(read(FROG));
    const [as, longer] = [start(source), start(longerReset(source, 10 * 76))];
    expect(longer.powerOn - as.powerOn).toBe(10);
    expect(longer).toEqual({ landing: 5, powerOn: as.powerOn + 10, whole: ALL_GOOD });
  });
});

/**
 * The same fault in games an author could write, with nothing padded. A value of 0
 * is not stored, because the clear has already set it, so each car moved to 0 makes
 * the reset 5 cycles shorter.
 */
describe('FRAME-1: the first whole frame, over the cars that start at 0', () => {
  const CARS = [20, 40, 60, 80, 100, 120, 140];
  const carsAtZero = (count: number) =>
    CARS.slice(0, count).reduce(
      (text, x) => patchOnce(text, `with car at ${x} `, 'with car at 0 '),
      read(FROG),
    );
  const counts = [0, ...CARS.map((_, i) => i + 1)];

  it.each([false, true])('262 lines whatever the count, static %s', (still) => {
    expect(wrong(counts.map((n) => start(sourceOf(carsAtZero(n), still))))).toEqual([]);
  });

  it.each([false, true])(
    'known positive: the reset as it was, where four at 0 read 263, static %s',
    (still) => {
      const asItWas = (n: number) =>
        withoutTheWsync(withoutTheVblank(sourceOf(carsAtZero(n), still)));
      const starts = counts.map((n) => start(asItWas(n)));
      expect(starts.map((s) => s.landing)).toEqual([19, 14, 9, 4, 75, 70, 65, 60]);
      const first = counts.map((n) => (n === 4 ? '263 = 4/0/229/30' : '262 = 3/0/229/30'));
      expect(starts.map((s) => s.whole[0])).toEqual(first);
    },
  );
});

/**
 * What the reset leaves in `VBLANK`, from the write the machine sees. Only bit 1 blanks.
 * Bit 7 grounds the paddle inputs, and no frame shows it. Bit 6 latches the buttons.
 */
describe('FRAME-1: the reset blanks the picture and sets nothing else in VBLANK', () => {
  const resetVblank = (source: string) =>
    (new Machine(assembleSource(source, 'power-on.asm').rom).runFrame({ trace: true }).writes ?? [])
      .filter(({ register, value }) => register === TIA.VBLANK && value !== 0)
      .map(({ value }) => value);

  it.each([FROG, RALLY, TANKS])('%s: the one write that is not 0 is a 2', (path) => {
    for (const still of [false, true]) {
      expect(resetVblank(sourceOf(read(path), still))).toEqual([2]);
    }
  });

  it('known positive: the paddle inputs grounded as well are seen', () => {
    const grounded = patchOnce(
      sourceOf(read(FROG)),
      CLEARED + BLANKS,
      CLEARED + BLANKS.replace('#2', '#$82'),
    );
    expect(resetVblank(grounded)).toEqual([0x82]);
    expect(start(grounded).whole).toEqual(ALL_GOOD);
  });
});

/** Every committed game the compiler accepts, built both ways. */
describe('FRAME-1: the first whole frame of every committed game', () => {
  const games = [...new Set(COMPILED_SCENES.map((scene) => scene.p1))].flatMap((p1) =>
    [false, true].map((still) => [`${p1}${still ? ' --static' : ''}`, p1, still] as const),
  );

  it('finds the games', () => {
    expect(games.map(([name]) => name)).toContain(`${FROG} --static`);
    expect(games.length).toBeGreaterThanOrEqual(COMPILED_SCENES.length);
  });

  it.each(games)('%s: 262 lines, split 3/37/192/30', (_, path, still) => {
    const { landing, whole } = start(sourceOf(read(path), still));
    expect({ landing, whole }).toEqual({ landing: 5, whole: ALL_GOOD });
  });
});
