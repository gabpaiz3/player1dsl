import { assembleSource } from '@player1dsl/assembler';
import { positionLines } from '@player1dsl/runtime';
import { describe, expect, it } from 'vitest';
import { registerName } from '../src/trace.ts';
import {
  type CaseRun,
  compareFieldBands,
  FIELD_CASES,
  FIELD_ENTRY_LINE,
  FIELD_LAST_LINE,
  type FieldCase,
  type FieldMismatch,
  type FieldRam,
  fieldBandWrites,
  heldValues,
  traceCase,
} from './support/field-band.ts';
import { fixtureSource, ROM_SOURCES } from './support/roms.ts';

/**
 * Rally's hand-written field kernel, `examples/rally/reference/field.asm`.
 *
 * Design decision 2, provenance (b), test step 3: the compiler's field band is
 * held to this reference before rally's golden is recorded. It is shape (a)'s
 * fixture grown into a reference, with y TOP-referenced (tank-arena's model,
 * decided 2026-12-17). These tests pin the reference itself, so phase C
 * compares its emitter against something that cannot drift, and prove the
 * comparison can fail -- including on every wrong ROM review built that the
 * first version of it accepted. Every prediction here was committed before the
 * reference first ran: docs/superpowers/plans/2026-12-17-rally-phase-b2.md.
 */

const REFERENCE = 'rally-field';
const MOVED = 'rally-field-enabl-moved';

function build(source: string, path: string) {
  return assembleSource(source, path, { includeDirs: ['kernels/include'] });
}

function ramFrom(symbols: ReadonlyMap<string, number>): FieldRam {
  const at = (symbol: string) => {
    const address = symbols.get(symbol);
    if (address === undefined) throw new Error(`no ${symbol}`);
    return address;
  };
  return {
    paddle0X: at('paddle0X'),
    paddle1X: at('paddle1X'),
    ballX: at('ballX'),
    paddle0Y: at('paddle0Y'),
    paddle1Y: at('paddle1Y'),
    ballY: at('ballY'),
  };
}

/** Run a fixture's source, optionally patched, in one case. */
function run(name: string, fieldCase: FieldCase, source = fixtureSource(name)): CaseRun {
  const { rom, symbols } = build(source, ROM_SOURCES[name] ?? name);
  return traceCase(rom, ramFrom(symbols), fieldCase);
}

function caseAt(index: number): FieldCase {
  const found = FIELD_CASES[index];
  if (!found) throw new Error(`no field case ${index}`);
  return found;
}

/** Whether a drawn register's held value shows anything: ENABL reads D1 only. */
function shows(register: string, value: number): boolean {
  return register === 'ENABL' ? (value & 0x02) !== 0 : value > 0;
}

/** [first, last, count] of the band lines on which a register shows something. */
function drawn(caseRun: CaseRun, register: string): [number, number, number] {
  const lines = heldValues(caseRun.frame, register)
    .map((value, i) => (shows(register, value) ? FIELD_ENTRY_LINE + i : -1))
    .filter((line) => line >= 0);
  return [lines[0] ?? -1, lines.at(-1) ?? -1, lines.length];
}

describe('the rally field reference', () => {
  it('runs a 262-line frame split 3/37/192/30 in every case', () => {
    // Its vertical-blank loop is the literal 37 - positionLines(3) = 29.
    expect(positionLines(3)).toBe(8);
    for (const c of FIELD_CASES) {
      const { frame } = run(REFERENCE, c);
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
    expect([FIELD_ENTRY_LINE, FIELD_LAST_LINE]).toEqual([58, 231]);
    const { frame } = run(REFERENCE, caseAt(0));
    const grp0 = (frame.writes ?? []).filter((w) => registerName(w.register) === 'GRP0');
    const visible = grp0.filter((w) => w.line >= 40 && w.line < 232).map((w) => w.line);
    expect(visible[0]).toBe(FIELD_ENTRY_LINE);
    expect(visible.at(-1)).toBe(FIELD_LAST_LINE);
    expect(new Set(visible).size).toBe(FIELD_LAST_LINE - FIELD_ENTRY_LINE + 1);
  });

  /**
   * MEASURED 2026-12-17, every line and position as predicted in the plan.
   * Counter k is line 232 - k; an object at top-referenced y renders on
   * counters y - H .. y - 1, clipped to the drawable 172 .. 1.
   */
  const EXPECTED: [number, number, number][][] = [
    [
      [118, 133, 16],
      [178, 193, 16],
      [125, 128, 4],
    ],
    [
      [118, 133, 16],
      [178, 193, 16],
      [185, 188, 4],
    ],
    [
      [118, 133, 16],
      [178, 193, 16],
      [80, 83, 4],
    ],
    [
      [60, 74, 15],
      [217, 231, 15],
      [143, 146, 4],
    ],
    [
      [118, 133, 16],
      [178, 193, 16],
      [60, 62, 3],
    ],
    [
      [118, 133, 16],
      [178, 193, 16],
      [230, 231, 2],
    ],
  ];

  for (const [i, c] of FIELD_CASES.entries()) {
    it(`draws both paddles and the ball where the geometry says: ${c.name}`, () => {
      const caseRun = run(REFERENCE, c);
      expect([drawn(caseRun, 'GRP0'), drawn(caseRun, 'GRP1'), drawn(caseRun, 'ENABL')]).toEqual(
        EXPECTED[i],
      );
      // A player lands at x + 3 and the ball at x + 2, measured in Stella.
      const { p0, p1, bl } = caseRun.positions;
      expect([p0, p1, bl]).toEqual([c.paddle0X + 3, c.paddle1X + 3, c.ballX + 2]);
    });
  }

  it('draws the paddle table top row first, top to bottom', () => {
    // Rally's art is sixteen identical rows, which cannot show an order. So the
    // table is patched to sixteen distinct rows, 1 at the top, and read back.
    const source = fixtureSource(REFERENCE);
    const start = source.indexOf('PaddleGfx\n');
    const end = source.indexOf('PaddleGfxEnd');
    expect(start).toBeGreaterThan(0);
    const rows = [...Array(16).keys()].map((k) => k + 1);
    const table =
      `PaddleGfx\n    .byte ${rows[0]}\n    ds 240\n` +
      `    .byte ${rows.slice(1).reverse().join(', ')}\n`;
    const caseRun = run(REFERENCE, caseAt(0), source.slice(0, start) + table + source.slice(end));
    const values = heldValues(caseRun.frame, 'GRP0').filter((v) => v > 0);
    expect(values).toEqual(rows);
  });

  it('writes GRP0, GRP1 and ENABL once per band line, every one inside horizontal blank', () => {
    for (const c of FIELD_CASES) {
      const writes = fieldBandWrites(run(REFERENCE, c).frame);
      for (const register of ['GRP0', 'GRP1', 'ENABL']) {
        const mine = writes.filter((w) => registerName(w.register) === register);
        expect(mine.length, `${c.name}: ${register}`).toBe(174); // entry row + 173 lines
        expect(mine.filter((w) => w.pixel >= 0)).toEqual([]);
      }
      // ENABL at clock 51 of horizontal blank's 68 is the slack the emitter
      // must not spend: three `lda zp / sta` pairs straight after the WSYNC.
      const latest = (register: string) =>
        Math.max(
          ...writes
            .filter((w) => registerName(w.register) === register && w.line > FIELD_ENTRY_LINE)
            .map((w) => w.clock),
        );
      expect([latest('GRP0'), latest('GRP1'), latest('ENABL')]).toEqual([15, 33, 51]);
    }
  });

  it('writes ENABL as exactly $00 on the entry row, then $02 inside the ball and $01 outside', () => {
    const writes = fieldBandWrites(run(REFERENCE, caseAt(0)).frame).filter(
      (w) => registerName(w.register) === 'ENABL',
    );
    expect(writes[0]?.value).toBe(0x00);
    expect(new Set(writes.slice(1).map((w) => w.value))).toEqual(new Set([0x00, 0x01, 0x02]));
    // $00 once more: the first loop line writes the entry row's primed enbl.
    expect(writes.filter((w) => w.value === 0x00).length).toBe(2);
    expect(writes.filter((w) => w.value === 0x02).length).toBe(4);
  });

  it('spends 74 cycles on every loop line but the last', () => {
    // The WSYNC that ends a line is written at colour clock 3 * (cycles - 1).
    const { frame } = run(REFERENCE, caseAt(3));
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
    const { symbols } = build(fixtureSource(REFERENCE), ROM_SOURCES[REFERENCE] ?? '');
    const [field, fieldEnd, table, tableEnd] = [
      'Field',
      'FieldEnd',
      'PaddleGfx',
      'PaddleGfxEnd',
    ].map((s) => symbols.get(s));
    expect([field, fieldEnd, table, tableEnd]).not.toContain(undefined);
    expect((table ?? 1) & 0xff).toBe(0);
    expect((tableEnd ?? 0) - (table ?? 0)).toBe(256);
    // A taken `bne` pays by the address AFTER it, which is FieldEnd itself.
    expect((field ?? 0) >> 8).toBe((fieldEnd ?? 0) >> 8);
  });
});

/** The reference with one edit, applied to its source. Throws if the edit missed. */
function variant(...edits: [string, string][]): string {
  let source = fixtureSource(REFERENCE);
  for (const [from, to] of edits) {
    if (!source.includes(from)) throw new Error(`the variant's edit does not apply: ${from}`);
    source = source.replace(from, to);
  }
  return source;
}

/** A frame counter in RAM the reference does not use, for the flicker variants. */
const PARITY = '$89';

/** Every mismatch a variant produces across every case. */
function mismatchesOf(source: string): { name: string; found: FieldMismatch[] }[] {
  return FIELD_CASES.map((c) => ({
    name: c.name,
    found: compareFieldBands(run(REFERENCE, c), run(REFERENCE, c, source)),
  }));
}

describe('the field-band comparison', () => {
  it('accepts the reference against itself in every case', () => {
    for (const c of FIELD_CASES) {
      const once = run(REFERENCE, c);
      expect(compareFieldBands(once, run(REFERENCE, c)), c.name).toEqual([]);
    }
  });

  it('reads each case as a different picture', () => {
    const bands = FIELD_CASES.map((c) =>
      JSON.stringify(
        fieldBandWrites(run(REFERENCE, c).frame).map((w) => [w.line, w.register, w.value]),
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
    expect(differing).toEqual([['    clc', '    sec']]);
  });

  it('rejects the known-positive, whose ball is a line late, and names ENABL', () => {
    for (const c of FIELD_CASES) {
      const moved = run(MOVED, c);
      expect(moved.frame.scanlines).toBe(262);
      const found = compareFieldBands(run(REFERENCE, c), moved);
      const render = found.filter((m) => m.kind === 'render').map((m) => m.subject);
      // ENABL, and only ENABL, on each of the two traced frames: the paddles
      // are drawn exactly as before.
      expect(render, c.name).toEqual(['ENABL', 'ENABL']);
      expect(found.filter((m) => m.kind === 'blank')).toEqual([]);
    }
  });

  it('rejects a trace with exactly one ENABL write moved a line', () => {
    const reference = run(REFERENCE, caseAt(0));
    const writes = reference.frame.writes ?? [];
    const index = writes.findIndex((w) => registerName(w.register) === 'ENABL' && w.value === 2);
    expect(writes[index]?.line).toBe(125); // the ball's first lit line in this case
    const moved = writes.map((w, i) => (i === index ? { ...w, line: w.line + 1 } : w));
    const found = compareFieldBands(reference, {
      ...reference,
      frame: { ...reference.frame, writes: moved },
    });
    expect(found.filter((m) => m.kind === 'render').map((m) => m.subject)).toEqual(['ENABL']);
  });

  it('rejects a candidate whose ENABL lands outside horizontal blank', () => {
    // Stricter than compareGolden's deadline, which a write at pixel 40 meets:
    // the ball is first read at 82. The field comparison's own rule is that the
    // reference writes ENABL in blank, so a candidate must. Compared against
    // ITSELF, so the record half matches by construction and only this can fire.
    const reference = run(REFERENCE, caseAt(0));
    const writes = reference.frame.writes ?? [];
    const index = writes.findIndex(
      (w) => registerName(w.register) === 'ENABL' && w.line > FIELD_ENTRY_LINE,
    );
    expect(index).toBeGreaterThan(0);
    const readPixel = reference.positions.bl;
    expect(readPixel).toBe(82);
    const late = writes.map((w, i) =>
      i === index ? { ...w, pixel: 40, clock: 108, readPixel } : w,
    );
    const lateRun = { ...reference, frame: { ...reference.frame, writes: late } };
    expect(compareFieldBands(lateRun, lateRun).map((m) => m.kind)).toEqual(['blank']);
  });

  /**
   * Wrong ROMs the first version of this comparison ACCEPTED, found in review on
   * 2026-12-17, each rebuilt here as an edit to the reference. Every one draws
   * a different picture and every one must now be rejected, for its own reason.
   */
  const WRONG: [string, [string, string] | [string, string][], FieldMismatch['kind'], string][] = [
    [
      'paddle 0 positioned one pixel right',
      ['    lda paddle0X\n', '    lda paddle0X\n    clc\n    adc #1\n'],
      'position',
      'p0',
    ],
    [
      'the ball positioned one pixel right',
      ['    lda ballX\n', '    lda ballX\n    clc\n    adc #1\n'],
      'position',
      'bl',
    ],
    [
      'a ball of width 4',
      ['    lda #$10\n    sta CTRLPF', '    lda #$20\n    sta CTRLPF'],
      'state',
      'CTRLPF',
    ],
    [
      'a double-width paddle 0',
      [
        '    lda #$00\n    sta COLUBK',
        '    lda #$05\n    sta NUSIZ0\n    lda #$00\n    sta COLUBK',
      ],
      'state',
      'NUSIZ0',
    ],
    [
      'paddle 0 reflected',
      ['    lda #$00\n    sta COLUBK', '    lda #$08\n    sta REFP0\n    lda #$00\n    sta COLUBK'],
      'state',
      'REFP0',
    ],
    ['paddle 0 in the wrong colour', ['    lda #$46', '    lda #$44'], 'state', 'COLUP0'],
    [
      'the ball positioned through RESM0',
      ['    ldx #4                  ; HMBL / RESBL', '    ldx #2'],
      'position',
      'bl',
    ],
    [
      // Review, second round: p0 is one pixel off for the whole band, then put
      // back by a PosObjectX call in overscan, which ends the frame where the
      // reference does. Only the rule refusing strobes in or after the band
      // sees it, because the end-of-frame position agrees.
      'paddle 0 one pixel off through the band and put back in overscan',
      [
        ['    lda paddle0X\n', '    lda paddle0X\n    clc\n    adc #1\n'],
        [
          '    ldx #30\n.overscan',
          '    lda paddle0X\n    ldx #0\n    jsr PosObjectX\n    ldx #28\n.overscan',
        ],
      ],
      'position',
      'RESP0',
    ],
    [
      // Flicker, which AGENTS.md forbids silently: right on every other frame,
      // so one traced frame passes it half the time.
      'the ball in the playfield colour only on alternate frames',
      [
        [
          '    lda #HUD0_X\n',
          [
            `    inc ${PARITY}`,
            `    lda ${PARITY}`,
            '    and #1',
            '    bne .colourOff', // wrong on the SECOND traced frame, not the first
            '    lda #$0E',
            '    bne .colourSet',
            '.colourOff',
            '    lda #$00',
            '.colourSet',
            '    sta COLUPF',
            '    lda #HUD0_X',
            '',
          ].join('\n'),
        ],
      ],
      'state',
      'COLUPF',
    ],
    [
      'the ball one pixel right on alternate frames',
      [
        [
          '    lda ballX\n',
          [
            `    inc ${PARITY}`,
            `    lda ${PARITY}`,
            '    and #1',
            '    clc',
            '    adc ballX',
            '',
          ].join('\n'),
        ],
      ],
      'position',
      'bl',
    ],
  ];

  for (const [what, edit, kind, subject] of WRONG) {
    it(`rejects ${what}, as a ${kind} mismatch on ${subject}, in every case`, () => {
      const edits = (typeof edit[0] === 'string' ? [edit] : edit) as [string, string][];
      for (const { name, found } of mismatchesOf(variant(...edits))) {
        expect(
          found.some((m) => m.kind === kind && m.subject === subject),
          `${name}: ${found.map((m) => m.detail).join('; ')}`,
        ).toBe(true);
      }
    });
  }

  it('rejects an entry row that computes counter 173 instead of priming zeros', () => {
    // The odd-line decision: the entry row draws nothing and counter 173 is
    // never shown. An entry row that computed it would draw one more line at
    // the top, which only a case reaching counter 173 can see.
    const computes = variant([
      '    lda #0\n    sta gfx0\n    sta gfx1\n    sta enbl\n',
      [
        '    ldx #FIELD_LINES+1',
        '    txa',
        '    sec',
        '    sbc paddle0Y',
        '    tay',
        '    lda PaddleGfx,y',
        '    sta gfx0',
        '    txa',
        '    sec',
        '    sbc paddle1Y',
        '    tay',
        '    lda PaddleGfx,y',
        '    sta gfx1',
        '    txa',
        '    clc',
        '    sbc ballY',
        '    cmp #256-BALL_H',
        '    lda #0',
        '    adc #1',
        '    sta enbl',
        '    lda #0',
        '',
      ].join('\n'),
    ]);
    const byCase = new Map(mismatchesOf(computes).map(({ name, found }) => [name, found]));
    const subjects = (name: string) =>
      (byCase.get(name) ?? []).filter((m) => m.kind === 'render').map((m) => m.subject);
    expect(subjects('the paddles clipped at the top and bottom of the field')).toContain('GRP0');
    expect(subjects('the ball at the top of the field')).toContain('ENABL');
  });
});
