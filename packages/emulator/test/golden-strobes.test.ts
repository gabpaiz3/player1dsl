import { readFileSync } from 'node:fs';
import { assembleSource } from '@player1dsl/assembler';
import { build, check } from '@player1dsl/compiler';
import { parse } from '@player1dsl/parser';
import { describe, expect, it } from 'vitest';
import { SILENT_TANK } from '../../compiler/test/support/silent.ts';
import {
  compareGolden,
  type GoldenFrame,
  type GoldenRecord,
  type InputScript,
  parseGolden,
  Tia,
  toRecords,
} from '../src/index.ts';
import { ignoresValue, registerName, TIA_WRITE_NAMES } from '../src/trace.ts';
import { playRally } from './support/rally-golden.ts';

/**
 * A strobe acts on being written, so the value written is whatever A, X or Y
 * held: not content, and not something two equivalent ROMs must agree on. Until
 * 2026-12-19 the goldens compared it, and three edits that change nothing on
 * screen turned both red.
 *
 * Leaving values out is also how a comparator goes blind, so each half here has
 * its opposite: the list is held to what the emulator does with a value, and
 * everything about a strobe that does mean something still has to be noticed.
 */

const ALL = Object.keys(TIA_WRITE_NAMES).map(Number);
const STROBES = ALL.filter(ignoresValue);

describe('the registers whose value is ignored', () => {
  /** What a `Tia` does afterwards that anything outside it can see; null if it refuses the value. */
  function after(register: number, value: number): string | null {
    const tia = new Tia();
    // Objects somewhere and moving, lit, and two of them touching, so that a
    // strobe has something to move, clear or reset.
    for (const [reg, set] of [
      [0x1b, 0xff],
      [0x1c, 0xff],
      [0x1f, 0x02],
      [0x20, 0x30],
      [0x21, 0x50],
      [0x24, 0x70],
    ] as const) {
      tia.write(reg, set);
    }
    tia.tick(228 + 101);
    expect(tia.read(0x07)).toBe(0x80);
    try {
      tia.write(register, value);
    } catch {
      return null;
    }
    const now = () => [
      JSON.stringify(tia.objects),
      [0, 1, 2, 3, 4, 5, 6, 7].map((r) => tia.read(r)),
      [tia.scanline, tia.colorClock, tia.isHalted, tia.vsync, tia.vblank],
    ];
    const at = now();
    tia.tick(228);
    return JSON.stringify([at, now()]);
  }

  /**
   * Not modelled, so writing them does nothing here whatever the value. Hardware
   * reads every one: colours, sound, and RESMPx, which is D1 and not a strobe.
   */
  const UNMODELLED = [
    ...['COLUP0', 'COLUP1', 'COLUPF', 'COLUBK', 'RESMP0', 'RESMP1'],
    ...['AUDC0', 'AUDC1', 'AUDF0', 'AUDF1', 'AUDV0', 'AUDV1'],
  ];

  /** Values that turn vertical delay on are refused, and the rest do nothing. */
  const REFUSED_OR_NOTHING = ['VDELP0', 'VDELP1', 'VDELBL'];

  /**
   * Judged on the values the emulator accepts. Counting a refusal as a difference
   * hid `VBLANK`: refusing its bit 6 was enough to pass, even with the rest ignored.
   */
  it('are exactly those the emulator treats alike whatever is written', () => {
    expect(ALL).toHaveLength(45);
    const outcomes = ALL.map((register) => ({
      name: registerName(register),
      seen: Array.from({ length: 256 }, (_, value) => after(register, value)),
    }));
    const refusing = outcomes.filter(({ seen }) => seen.includes(null)).map(({ name }) => name);
    expect(refusing).toEqual(['VBLANK', ...REFUSED_OR_NOTHING]);
    // A register that refuses everything would have nothing left to be judged on.
    expect(outcomes.filter(({ seen }) => seen.every((outcome) => outcome === null))).toEqual([]);

    const nothing = after(0x3f, 0); // no register there
    for (const { name, seen } of outcomes) {
      if (!REFUSED_OR_NOTHING.includes(name)) continue;
      expect([...new Set(seen)], name).toEqual([nothing, null]);
    }

    const alike = outcomes
      .filter(({ seen }) => new Set(seen.filter((outcome) => outcome !== null)).size === 1)
      .map(({ name }) => name);
    const notStrobes = [...UNMODELLED, ...REFUSED_OR_NOTHING];
    expect(alike.filter((name) => !notStrobes.includes(name))).toEqual(STROBES.map(registerName));
    expect(notStrobes.filter((name) => !alike.includes(name))).toEqual([]);
  });

  it('do something when written, so "alike" is not "nothing happens"', () => {
    const nothing = after(0x3f, 0); // no register there
    const inert = STROBES.filter((register) => after(register, 0) === nothing);
    expect(inert).toEqual([]);
  });

  it('are these ten', () => {
    expect(STROBES.map(registerName)).toEqual([
      ...['WSYNC', 'RSYNC', 'RESP0', 'RESP1', 'RESM0', 'RESM1', 'RESBL'],
      ...['HMOVE', 'HMCLR', 'CXCLR'],
    ]);
  });
});

/** Each golden and the game it is of: tank-arena's records a hand-written ROM, which is silent. */
const GAMES = [
  ['tank-arena', SILENT_TANK],
  ['rally', 'examples/rally/rally.p1'],
].map(([game = '', path = '']) => {
  const golden = parseGolden(readFileSync(`tests/goldens/${game}.trace`, 'utf8'));
  const script = JSON.parse(
    readFileSync(`tests/goldens/${game}.input.json`, 'utf8'),
  ) as InputScript;
  const { source, rom } = build(check(parse(readFileSync(path, 'utf8'), path)));
  const play = (of: Uint8Array): GoldenFrame[] => [...playRally(of, script)].map((f) => f.golden);
  return { game, golden, source, play, actual: play(rom) };
});

const values = (frames: readonly GoldenFrame[]) =>
  frames.flatMap((f) => f.records.filter((r) => ignoresValue(r.register)).map((r) => r.value));

for (const { game, golden, source, play, actual } of GAMES) {
  describe(`${game}'s golden`, { timeout: 30_000 }, () => {
    /** Each leaves a different value behind for a strobe, and the same picture. */
    it.each([
      ['HMCLR strobed from X', /sta HMCLR(?= )/, 'stx HMCLR'],
      ['A loaded before CXCLR', /sta CXCLR(?= )/, 'lda #0\n    sta CXCLR'],
      [
        'the debounce cleared through X',
        // The last `hits` rule, whose A is what CXCLR goes on to write.
        /lda #0\n {4}sta (\w+_hit)\n(\.hit\dDone\n {4}sta CXCLR)/,
        'ldx #0\n    stx $1\n$2',
      ],
    ] as const)('accepts %s', (_edit, from, to) => {
      expect(source.match(new RegExp(from, 'g'))).toHaveLength(1);
      const frames = play(assembleSource(source.replace(from, to), 'strobes-edited.asm').rom);
      expect(values(frames), 'the edit has to change a recorded value').not.toEqual(values(actual));
      expect(compareGolden(golden, frames)).toEqual([]);
    });

    const strobed = STROBES.filter((register) =>
      golden.some((f) => f.records.some((r) => r.register === register)),
    );
    const carrying = ALL.filter(
      (register) =>
        !ignoresValue(register) &&
        golden.some((f) => f.records.some((r) => r.register === register)),
    );
    const named = (registers: readonly number[]) =>
      registers.map((register) => [registerName(register), register] as const);

    /**
     * What the golden says of today's frames with the LAST record of a register
     * edited, in one frame. Naming the frame is what ties a red result to the
     * edit: a comparator that had stopped matching at all would be red elsewhere.
     */
    function afterEdit(
      register: number,
      edit: (record: GoldenRecord) => readonly GoldenRecord[],
    ): string[] {
      const f = actual.findIndex((frame) => frame.records.some((r) => r.register === register));
      const at = actual[f]?.records.findLastIndex((r) => r.register === register) ?? -1;
      if (at < 0) throw new Error(`no ${registerName(register)} in ${game}`);
      const frames = actual.map((frame, i) =>
        i === f
          ? { ...frame, records: frame.records.flatMap((r, j) => (j === at ? edit(r) : [r])) }
          : frame,
      );
      return compareGolden(golden, frames).map((m) =>
        m.frame === f ? m.kind : `${m.kind} in frame ${m.frame}, not edited`,
      );
    }

    it('matches before anything is changed', () => {
      expect(compareGolden(golden, actual)).toEqual([]);
      expect(strobed.map(registerName)).toEqual(
        expect.arrayContaining(['RESP0', 'RESP1', 'HMOVE', 'HMCLR', 'CXCLR']),
      );
      expect(carrying.length).toBeGreaterThan(10);
    });

    it.each(named(strobed))(
      'ignores the value of %s, and nothing else about it',
      (_n, register) => {
        expect(afterEdit(register, (r) => [{ ...r, value: r.value ^ 0xff }])).toEqual([]);
        expect(afterEdit(register, () => [])).toEqual(['record']);
        expect(afterEdit(register, (r) => [r, r])).toEqual(['record']);
      },
    );

    /** Lines below 40 are not compared at all (`recordKey`), and RESBL is only there. */
    it.each(named(strobed.filter((r) => registerName(r) !== 'RESBL')))(
      'rejects %s a line late',
      (_n, register) => {
        const late = afterEdit(register, (r) => {
          expect(r.line).toBeGreaterThanOrEqual(40);
          return [{ ...r, line: r.line + 1, endLine: r.endLine + 1 }];
        });
        expect(late).toEqual(['record']);
      },
    );

    it.each(named(carrying))('rejects a wrong value in %s', (_n, register) => {
      expect(afterEdit(register, (r) => [{ ...r, value: r.value ^ 0x80 }])).toEqual(['record']);
    });
  });
}

/**
 * A run is recorded once for its whole range, so what ends a run is compared
 * too. A strobe's leftover value must not be what ends one.
 */
describe('a run of lines that strobe the same register', () => {
  const on = (register: number, held: readonly number[]) =>
    toRecords(held.map((value, i) => ({ line: 50 + i, clock: 9, pixel: -1, register, value })));

  it('is one record whatever was held, and still two for a value that means something', () => {
    expect(on(0x2a, [1, 2, 3]).map((r) => [r.line, r.endLine])).toEqual([[50, 52]]);
    expect(on(0x1b, [1, 1, 3]).map((r) => [r.line, r.endLine])).toEqual([
      [50, 51],
      [52, 52],
    ]);
  });
});
