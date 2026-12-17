import { assembleSource } from '@player1dsl/assembler';
import { describe, expect, it } from 'vitest';
import type { FrameResult } from '../src/index.ts';
import { registerName } from '../src/trace.ts';
import {
  compareFieldBands,
  FIELD_CASES,
  FIELD_ENTRY_LINE,
  FIELD_LAST_LINE,
  type FieldRam,
  fieldBandWrites,
  traceCase,
} from './support/field-band.ts';
import { fixtureSource, ROM_SOURCES, romFor } from './support/roms.ts';

/**
 * Rally's hand-written field kernel, `examples/rally/reference/field.asm`.
 *
 * Design decision 2, provenance (b), test step 3: the compiler's field band is
 * held to this reference write for write before rally's golden is recorded. It
 * is shape (a)'s fixture grown into a reference, in the geometry phase B
 * measured. These tests pin the reference itself, so that phase C compares its
 * emitter against something that cannot drift, and prove the comparison can
 * fail. Every prediction here was committed before the reference first ran:
 * docs/superpowers/plans/2026-12-17-rally-phase-b2.md.
 */

function symbolsOf(name: string) {
  const { symbols } = assembleSource(fixtureSource(name), ROM_SOURCES[name] ?? name, {
    includeDirs: ['kernels/include'],
  });
  return symbols;
}

function ramOf(name: string): FieldRam {
  const symbols = symbolsOf(name);
  const at = (symbol: string) => {
    const address = symbols.get(symbol);
    if (address === undefined) throw new Error(`${name} has no ${symbol}`);
    return address;
  };
  return { paddle0Y: at('paddle0Y'), paddle1Y: at('paddle1Y'), ballY: at('ballY') };
}

/** [first, last, count] of the band lines on which a register holds non-zero. */
function held(frame: FrameResult, register: string): [number, number, number] {
  const writes = fieldBandWrites(frame).filter((w) => registerName(w.register) === register);
  const lines: number[] = [];
  let value = 0;
  for (let line = FIELD_ENTRY_LINE; line <= FIELD_LAST_LINE; line++) {
    for (const w of writes) if (w.line === line) value = w.value;
    if (value !== 0) lines.push(line);
  }
  return [lines[0] ?? -1, lines.at(-1) ?? -1, lines.length];
}

const REFERENCE = 'rally-field';
const MOVED = 'rally-field-enabl-moved';
const ram = ramOf(REFERENCE);

function caseAt(index: number) {
  const found = FIELD_CASES[index];
  if (!found) throw new Error(`no field case ${index}`);
  return found;
}

describe('the rally field reference', () => {
  it('runs a 262-line frame split 3/37/192/30 in every case', () => {
    for (const c of FIELD_CASES) {
      const frame = traceCase(romFor(REFERENCE), ram, c);
      expect(
        [
          frame.scanlines,
          frame.vsyncLines,
          frame.vblankLines,
          frame.visibleLines,
          frame.overscanLines,
        ],
        c.name,
      ).toEqual([262, 3, 37, 192, 30]);
    }
  });

  it('puts its field band on lines 58 to 231', () => {
    // The entry row is the first GRP0 write past the transition, and the loop
    // is the 173 lines after it. These two numbers are what the comparison's
    // band is cut at, so they are pinned against the ROM, not just computed.
    expect([FIELD_ENTRY_LINE, FIELD_LAST_LINE]).toEqual([58, 231]);
    const frame = traceCase(romFor(REFERENCE), ram, caseAt(0));
    const grp0 = (frame.writes ?? []).filter((w) => registerName(w.register) === 'GRP0');
    const visible = grp0.filter((w) => w.line >= 40 && w.line < 232).map((w) => w.line);
    expect(visible[0]).toBe(FIELD_ENTRY_LINE);
    expect(visible.at(-1)).toBe(FIELD_LAST_LINE);
    expect(new Set(visible).size).toBe(FIELD_LAST_LINE - FIELD_ENTRY_LINE + 1);
  });

  /**
   * MEASURED 2026-12-17, every line as predicted in the plan: counter k is line
   * 232 - k, and an object at y renders on counters y - 1 .. y + H - 2. Paddle
   * 1 at y = 1 renders 15 lines, not 16: its bottom row would be counter 0,
   * which the loop has exited before.
   */
  const EXPECTED: Record<string, [number, number, number][]> = {
    "the ball at paddle 0's height": [
      [118, 133, 16],
      [178, 193, 16],
      [125, 128, 4],
    ],
    "the ball at paddle 1's height": [
      [118, 133, 16],
      [178, 193, 16],
      [185, 188, 4],
    ],
    'the ball clear of both paddles': [
      [118, 133, 16],
      [178, 193, 16],
      [80, 83, 4],
    ],
    "the paddles at the field's edges": [
      [60, 75, 16],
      [217, 231, 15],
      [150, 153, 4],
    ],
  };

  for (const c of FIELD_CASES) {
    it(`draws paddle 0, paddle 1 and the ball where the geometry says: ${c.name}`, () => {
      const frame = traceCase(romFor(REFERENCE), ram, c);
      expect([held(frame, 'GRP0'), held(frame, 'GRP1'), held(frame, 'ENABL')]).toEqual(
        EXPECTED[c.name],
      );
    });
  }

  it('writes GRP0, GRP1 and ENABL once per band line, every one inside horizontal blank', () => {
    for (const c of FIELD_CASES) {
      const writes = fieldBandWrites(traceCase(romFor(REFERENCE), ram, c));
      for (const register of ['GRP0', 'GRP1', 'ENABL']) {
        const mine = writes.filter((w) => registerName(w.register) === register);
        // One on the entry row and one on each of the 173 loop lines.
        expect(mine.length, `${c.name}: ${register}`).toBe(174);
        expect(mine.filter((w) => w.pixel >= 0)).toEqual([]);
      }
      // The latest clock each one is written at, against horizontal blank's 68.
      // ENABL at 51 is the measured slack the emitter must not spend: three
      // `lda zp / sta` pairs straight after the WSYNC.
      const latest = (register: string) =>
        Math.max(
          ...writes
            .filter((w) => registerName(w.register) === register && w.line > FIELD_ENTRY_LINE)
            .map((w) => w.clock),
        );
      expect([latest('GRP0'), latest('GRP1'), latest('ENABL')]).toEqual([15, 33, 51]);
    }
  });

  it('spends 74 cycles on every loop line but the last', () => {
    // The WSYNC that ends a line is written at colour clock 3 * (cycles - 1).
    const frame = traceCase(romFor(REFERENCE), ram, caseAt(3));
    const ends = (frame.writes ?? []).filter(
      (w) =>
        registerName(w.register) === 'WSYNC' &&
        w.line > FIELD_ENTRY_LINE &&
        w.line <= FIELD_LAST_LINE,
    );
    expect(ends.length).toBe(173);
    expect(ends.slice(0, -1).every((w) => w.clock / 3 + 1 === 74)).toBe(true);
    expect((ends.at(-1)?.clock ?? 0) / 3 + 1).toBe(73); // `bne` falls through
  });

  it('keeps its paddle table page-aligned and its field loop on one page', () => {
    const symbols = symbolsOf(REFERENCE);
    const [field, fieldEnd, table, tableEnd] = [
      'Field',
      'FieldEnd',
      'PaddleGfx',
      'PaddleGfxEnd',
    ].map((s) => symbols.get(s));
    expect([field, fieldEnd, table, tableEnd]).not.toContain(undefined);
    expect((table ?? 1) & 0xff).toBe(0);
    expect((tableEnd ?? 0) - (table ?? 0)).toBe(256);
    expect((field ?? 0) >> 8).toBe(((fieldEnd ?? 0) - 1) >> 8);
  });
});

describe('the field-band comparison', () => {
  it('accepts the reference against itself in every case', () => {
    for (const c of FIELD_CASES) {
      const frame = traceCase(romFor(REFERENCE), ram, c);
      expect(compareFieldBands(frame, frame), c.name).toEqual([]);
    }
  });

  it('reads a case as a different picture, so the cases are not one case four times', () => {
    const bands = FIELD_CASES.map((c) =>
      JSON.stringify(
        fieldBandWrites(traceCase(romFor(REFERENCE), ram, c)).map((w) => [
          w.line,
          w.register,
          w.value,
        ]),
      ),
    );
    expect(new Set(bands).size).toBe(FIELD_CASES.length);
  });

  it('differs from its known-positive by the one instruction', () => {
    const code = (name: string) =>
      fixtureSource(name)
        .split('\n')
        .map((line) => line.replace(/;.*$/, '').trimEnd())
        .filter((line) => line !== '');
    const reference = code(REFERENCE);
    const moved = code(MOVED);
    expect(reference.length).toBe(moved.length);
    const differing = reference.flatMap((line, i) => (line === moved[i] ? [] : [[line, moved[i]]]));
    expect(differing).toEqual([['    sec', '    clc']]);
  });

  it('rejects the known-positive, whose ball is drawn a line early, in every case', () => {
    for (const c of FIELD_CASES) {
      const reference = traceCase(romFor(REFERENCE), ram, c);
      const moved = traceCase(romFor(MOVED), ramOf(MOVED), c);
      // Its frame is still 262 lines and every write still lands in blank, so
      // only the record half can catch it, and it must.
      expect(moved.scanlines).toBe(262);
      const mismatches = compareFieldBands(reference, moved);
      expect(
        mismatches.map((m) => m.kind),
        c.name,
      ).toContain('record');
      expect(mismatches.filter((m) => m.kind === 'blank')).toEqual([]);
    }
  });

  it('rejects a candidate whose ENABL lands outside horizontal blank', () => {
    // compareGolden carries no deadline for ENABL, so this rule is the field
    // comparison's own. One write is moved to pixel 40 and nothing else.
    const reference = traceCase(romFor(REFERENCE), ram, caseAt(0));
    const writes = reference.writes ?? [];
    const index = writes.findIndex(
      (w) => registerName(w.register) === 'ENABL' && w.line > FIELD_ENTRY_LINE,
    );
    expect(index).toBeGreaterThan(0);
    const late = writes.map((w, i) => (i === index ? { ...w, pixel: 40, clock: 108 } : w));
    // Compared against ITSELF, so the record half matches by construction and
    // only the blank rule can fire. Against the reference the record half
    // fires first, and would hide a blank rule that had been deleted.
    const lateFrame = { ...reference, writes: late };
    expect(compareFieldBands(lateFrame, lateFrame).map((m) => m.kind)).toEqual(['blank']);
    expect(compareFieldBands(reference, lateFrame).map((m) => m.kind)).toContain('blank');
  });

  it('rejects a trace with exactly one ENABL write moved a line', () => {
    const reference = traceCase(romFor(REFERENCE), ram, caseAt(0));
    const writes = reference.writes ?? [];
    // The ball's first lit line, written on line 125 in this case.
    const index = writes.findIndex((w) => registerName(w.register) === 'ENABL' && w.value !== 0);
    const target = writes[index];
    expect(target?.line).toBe(125);
    const moved = writes.flatMap((w, i) => {
      if (i !== index) return [w];
      return [{ ...w, line: w.line + 1 }];
    });
    const mismatches = compareFieldBands(reference, { ...reference, writes: moved });
    expect(mismatches.length).toBeGreaterThan(0);
  });
});
