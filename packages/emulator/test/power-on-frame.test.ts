import { readFileSync } from 'node:fs';
import { assembleSource } from '@player1dsl/assembler';
import { build, check } from '@player1dsl/compiler';
import { parse } from '@player1dsl/parser';
import { describe, expect, it } from 'vitest';
import { CPU_CYCLES_PER_SCANLINE, Machine, TIA } from '../src/index.ts';
import { patchOnce } from './support/lane-play.ts';

/**
 * Every whole frame is 262 lines, the first one after power-on too, however long
 * a game's reset is.
 *
 * The reset clears memory through `WSYNC`, so what follows it starts at a known
 * cycle, and the set-up code after that is as long as the game has values to set:
 * 5 cycles for most. Until 2027-01-01 the first `sta VSYNC` landed wherever that
 * code ended. Completing on cycles 72 to 75 of a line, it left no room for the
 * `sta WSYNC` after it, which fell on the next line, and the frame read 263.
 *
 * So the reset's length is the variable here, one cycle at a time through a whole
 * line. The known positives take out the one `sta WSYNC` that ends the reset and
 * name the landings that go wrong, which is also what shows the sweep reaches them.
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

/** The reset's last line before the game's own set-up, and the line that ends it. */
const CLEARED = '; x wrapped past 0; clear location $00 too\n';
const ENDS_LINE = /^ {4}sta WSYNC +; end the reset's line.*\n/m;

function withoutTheWsync(source: string): string {
  const line = ENDS_LINE.exec(source)?.[0];
  if (!line) throw new Error('the reset does not end its line');
  return patchOnce(source, line, '');
}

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
  /** The lines of each whole frame after it. */
  readonly whole: readonly number[];
}

const WHOLE_FRAMES = 4;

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
    whole: Array.from({ length: WHOLE_FRAMES }, () => machine.runFrame().scanlines),
  };
}

/** One start for each cycle a reset can end on: 0 to 77 more, without the impossible 1. */
const LONGER = Array.from({ length: CPU_CYCLES_PER_SCANLINE }, (_, i) => (i === 1 ? 77 : i));
const sweep = (source: string) => LONGER.map((cycles) => start(longerReset(source, cycles)));

const GOOD = Array<number>(WHOLE_FRAMES).fill(262);
const wrong = (starts: readonly Start[]) =>
  starts.filter(({ whole }) => whole.some((lines) => lines !== 262));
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
      for (const { whole } of late) expect(whole).toEqual([263, 262, 262, 262]);
    },
  );

  /**
   * More set-up than any game can have: 120 bytes of RAM at 5 cycles each, three
   * registers and the lane pointers are 623 cycles, 8.2 lines. All of it is in the
   * power-on frame.
   */
  it('a reset 10 lines longer lengthens the power-on frame and no other', () => {
    const source = sourceOf(read(FROG));
    const [as, longer] = [start(source), start(longerReset(source, 10 * 76))];
    expect(longer.powerOn - as.powerOn).toBe(10);
    expect(longer).toEqual({ landing: 5, powerOn: as.powerOn + 10, whole: GOOD });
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
    'known positive: without the WSYNC, four at 0 read 263, static %s',
    (still) => {
      const starts = counts.map((n) => start(withoutTheWsync(sourceOf(carsAtZero(n), still))));
      expect(starts.map((s) => s.landing)).toEqual([19, 14, 9, 4, 75, 70, 65, 60]);
      expect(starts.map((s) => s.whole[0])).toEqual([262, 262, 262, 262, 263, 262, 262, 262]);
    },
  );
});
