import { readFileSync } from 'node:fs';
import { assembleSource } from '@player1dsl/assembler';
import { build, buildStatic, check } from '@player1dsl/compiler';
import { P1Error, parse } from '@player1dsl/parser';
import { POSITIONABLE_X_MAX, positionLines } from '@player1dsl/runtime';
import { describe, expect, it } from 'vitest';
import { silent } from '../../compiler/test/support/silent.ts';
import { Machine } from '../src/index.ts';
import { registerName } from '../src/trace.ts';
import {
  type CaseRun,
  compareFieldBands,
  FIELD_CASES,
  FIELD_ENTRY_LINE,
  FIELD_LAST_LINE,
  type FieldCase,
  type FieldRam,
  heldValues,
  traceCase,
} from './support/field-band.ts';
import { fixtureSource, ROM_SOURCES } from './support/roms.ts';

/**
 * Rally's field band as the COMPILER emits it, held to the hand-written
 * reference (design decision 2, provenance (b), test step 3).
 *
 * The compiled ROM is a static build of `tests/fixtures/p1/rally-surface.p1`:
 * the design's whole example, whose rules phase D lowered (rally-rules.test.ts
 * runs them). Static, so nothing
 * rewrites the positions each case writes into RAM. Every case is driven
 * through the compiled ROM's own symbols, read back from its source.
 */

const SURFACE = 'tests/fixtures/p1/rally-surface.p1';
const surface = () => readFileSync(SURFACE, 'utf8');

function compiled(text = surface()) {
  const result = buildStatic(check(parse(text, SURFACE)));
  const { symbols } = assembleSource(result.source, 'rally.asm');
  return { ...result, symbols };
}

function ramOf(symbols: ReadonlyMap<string, number>, names: Record<keyof FieldRam, string>) {
  const ram = {} as Record<keyof FieldRam, number>;
  for (const [key, symbol] of Object.entries(names) as [keyof FieldRam, string][]) {
    const address = symbols.get(symbol);
    if (address === undefined) throw new Error(`no ${symbol}`);
    ram[key] = address;
  }
  return ram as FieldRam;
}

const COMPILED_RAM = {
  paddle0X: 'paddle0_x',
  paddle1X: 'paddle1_x',
  ballX: 'puck_x',
  paddle0Y: 'paddle0_y',
  paddle1Y: 'paddle1_y',
  ballY: 'puck_y',
} as const;

const REFERENCE_RAM = {
  paddle0X: 'paddle0X',
  paddle1X: 'paddle1X',
  ballX: 'ballX',
  paddle0Y: 'paddle0Y',
  paddle1Y: 'paddle1Y',
  ballY: 'ballY',
} as const;

const rally = compiled();

function runCompiled(fieldCase: FieldCase, rom = rally.rom, symbols = rally.symbols): CaseRun {
  return traceCase(rom, ramOf(symbols, COMPILED_RAM), fieldCase);
}

function runReference(fieldCase: FieldCase): CaseRun {
  const { rom, symbols } = assembleSource(
    fixtureSource('rally-field'),
    ROM_SOURCES['rally-field'] ?? 'rally-field',
    { includeDirs: ['kernels/include'] },
  );
  return traceCase(rom, ramOf(symbols, REFERENCE_RAM), fieldCase);
}

const DEFAULT: FieldCase = {
  name: 'default',
  paddle0X: 16,
  paddle1X: 140,
  ballX: 80,
  paddle0Y: 115,
  paddle1Y: 55,
  ballY: 108,
};

describe("the compiler's rally field band against the reference", () => {
  it('reads six cases, so the comparison below is not vacuous', () => {
    expect(FIELD_CASES.length).toBe(6);
  });

  for (const c of FIELD_CASES) {
    it(`matches it write for write, in position and in state: ${c.name}`, () => {
      expect(compareFieldBands(runReference(c), runCompiled(c))).toEqual([]);
    });
  }
});

describe("the compiler's rally field band, measured", () => {
  /**
   * A block actor in a borderless band. Before phase C this scene was refused
   * with E503 (174 lines short): the band was decomposed as glyphs. It is also
   * the first build that positions THREE objects in vertical blank -- the two
   * HUD glyphs and the ball -- so it is the first check of positionLines(3) = 8,
   * measured until now only at n = 1 and 2.
   */
  it('holds a 262-line frame split 3/37/192/30, with three objects placed in vertical blank', () => {
    expect(positionLines(3)).toBe(8);
    const machine = new Machine(rally.rom);
    machine.runFrame();
    machine.runFrame();
    const frame = machine.runFrame({ trace: true });
    expect([
      frame.scanlines,
      frame.vsyncLines,
      frame.vblankLines,
      frame.visibleLines,
      frame.overscanLines,
    ]).toEqual([262, 3, 37, 192, 30]);
    // The three: HMCLR opens every PosObjectX call, so count them in vblank.
    const vblankCalls = (frame.writes ?? []).filter(
      (w) => registerName(w.register) === 'HMCLR' && w.line >= 3 && w.line < 40,
    );
    expect(vblankCalls.length).toBe(3);
  });

  it('places the ball in vertical blank at x + 2 and the paddles at the boundary at x + 3', () => {
    const { positions } = runCompiled(DEFAULT);
    expect([positions.p0, positions.p1, positions.bl]).toEqual([19, 143, 82]);
    const resbl = (runCompiled(DEFAULT).frame.writes ?? []).filter(
      (w) => registerName(w.register) === 'RESBL',
    );
    expect(resbl.map((w) => w.line < 40)).toEqual([true]); // once, and in vertical blank
  });

  it('spends 74 cycles on every emitted loop line but the last, which spends 73', () => {
    // The WSYNC that ends a line is written at colour clock 3 * (cycles - 1).
    // The design's unknown: whether the hand kernel's 2 spare cycles survive
    // emission. A single absolute operand would read 75 here.
    const { frame } = runCompiled(DEFAULT);
    const ends = (frame.writes ?? []).filter(
      (w) =>
        registerName(w.register) === 'WSYNC' &&
        w.line > FIELD_ENTRY_LINE &&
        w.line <= FIELD_LAST_LINE,
    );
    expect(ends.length).toBe(173);
    expect([...new Set(ends.slice(0, -1).map((w) => w.clock / 3 + 1))]).toEqual([74]);
    expect((ends.at(-1)?.clock ?? 0) / 3 + 1).toBe(73);
  });

  it('emits the loop count from the ledger, not a literal', () => {
    const loop = rally.ledger.rows.find((r) => r.band === 'field' && r.kind === 'loop');
    expect(loop?.lines).toBe(173);
    expect(rally.source).toContain(`ldx #${loop?.lines}`);
  });

  it('keeps the loop on one page and the padded table page-aligned', () => {
    const field = rally.symbols.get('Fieldr3');
    const end = rally.symbols.get('Fieldr3End'); // the address after the taken branch
    const table = rally.symbols.get('PaddleSpritePadded');
    expect([field, end, table]).not.toContain(undefined);
    expect((field ?? 0) >> 8).toBe((end ?? 1) >> 8);
    expect((table ?? 1) & 0xff).toBe(0);
  });

  /**
   * Rally's paddle is one byte sixteen times, so it cannot show which way up
   * the padded table is: the reference comparison passes with the rows
   * reversed. A paddle whose every row differs can.
   */
  it('draws a sprite top row first, every row in order', () => {
    const rows = Array.from({ length: 16 }, (_, i) =>
      (i + 1).toString(2).padStart(8, '.').replace(/0/g, '.').replace(/1/g, 'X'),
    );
    const art = surface().replace(
      /(sprite paddle 8x16:\n)(?: {2}\.\.\.XX\.\.\.\n){16}/,
      `$1${rows.map((r) => `  ${r}\n`).join('')}`,
    );
    expect(art).toContain(`  ${rows[15]}\n`);
    const distinct = compiled(art);
    const run = runCompiled(DEFAULT, distinct.rom, distinct.symbols);
    const shownRows = heldValues(run.frame, 'GRP0').filter((v) => v > 0);
    expect(shownRows).toEqual(Array.from({ length: 16 }, (_, i) => i + 1));
  });

  /**
   * The exit clears ENABL beside GRP0 and GRP1. Without it a ball on the
   * field's last line stays lit through overscan and vertical blank and draws
   * down the next frame's HUD, where the band comparison does not look.
   */
  it('turns the ball off after the band when it sits on the last line', () => {
    const run = runCompiled({ ...DEFAULT, ballY: 5 });
    const enabl = (run.frame.writes ?? []).filter((w) => registerName(w.register) === 'ENABL');
    const lit = (line: number) => {
      let value = 0;
      for (const w of enabl) if (w.line <= line) value = w.value;
      return (value & 0x02) !== 0;
    };
    expect(lit(FIELD_LAST_LINE)).toBe(true); // the case reaches the last line at all
    // ENABL holds its value into the next frame, so the frame's LAST write is
    // what the next HUD starts with: after the band, and off.
    const last = enabl.at(-1);
    expect(last?.line).toBeGreaterThan(FIELD_LAST_LINE);
    expect((last?.value ?? 0xff) & 0x02).toBe(0);
  });

  it('sets the ball width and colour the reference draws with', () => {
    const { bandStart } = runCompiled(DEFAULT);
    expect([bandStart.CTRLPF, bandStart.COLUPF]).toEqual([0x10, 0x0e]);
  });
});

/**
 * The bounds a rule clamps against, derived from THIS kernel's geometry and
 * checked on the trace: at the bound an object draws every row, and one step
 * past it loses a row. Read from a ruled variant in which paddle0 and the
 * puck are driven by joysticks, so one build clamps both on both axes with
 * the same `direction()` shape. Rally's own rules are run in rally-rules.test.ts.
 */
describe('movement bounds in the ball kernel', () => {
  const SERVED = 'actor puck is block 2x4 at (14, 45) color white velocity (1, -1)';
  const ruled = silent(surface())
    .replace(SERVED, 'actor puck is block 2x4 at (75, 96) color white controls joystick2')
    .replace(
      /\nevery frame:[\s\S]*$/,
      [
        '\nevery frame:',
        '  paddle0 moves with joystick1 speed 1 within field',
        '  puck moves with joystick2 speed 1 within field',
        '',
      ].join('\n'),
    );

  it('is read from a variant that really steers the puck', () => {
    expect(surface()).toContain(SERVED);
    expect(ruled).toContain('controls joystick2');
  });

  /** The constant a clamp compares against, by variable and branch. */
  function clamp(source: string, variable: string, branch: 'bcc' | 'bcs'): number {
    const lines = source.split('\n').map((l) => l.trim());
    const found = lines.flatMap((line, i) =>
      line === `ldx ${variable}` && lines[i + 2]?.startsWith(branch)
        ? [Number(lines[i + 1]?.replace('cpx #', ''))]
        : [],
    );
    expect(found.length, `${variable} ${branch}`).toBe(1);
    return found[0] ?? Number.NaN;
  }

  const { source, rom } = build(check(parse(ruled, SURFACE)));
  const { symbols } = assembleSource(source, 'rally-ruled.asm');

  it('builds a 262-line frame with the rules', () => {
    const machine = new Machine(rom);
    machine.runFrame();
    expect(machine.runFrame().scanlines).toBe(262);
    expect(machine.runFrame().scanlines).toBe(262);
  });

  // A lower bound rests one below its constant (`cpx / bcc / dec`); an upper
  // bound rests on it. See rules.ts.
  const bounds = (variable: string) => ({
    xMin: clamp(source, `${variable}_x`, 'bcc') - 1,
    xMax: clamp(source, `${variable}_x`, 'bcs'),
    yMin: clamp(source, `${variable}_y`, 'bcc') - 1,
    yMax: clamp(source, `${variable}_y`, 'bcs'),
  });

  it('derives them from the field it is in: no walls, the screen edge, x up to 149', () => {
    expect(bounds('paddle0')).toEqual({ xMin: 0, xMax: 149, yMin: 17, yMax: 173 });
    // The ball's xMax would be 156 by its width and its x + 2; it is capped
    // at POSITIONABLE_X_MAX, past which positioning spends a third line.
    expect(bounds('puck')).toEqual({ xMin: 0, xMax: POSITIONABLE_X_MAX, yMin: 5, yMax: 173 });
  });

  /** How many band lines show the object, at one y. */
  function shown(register: string, at: Partial<FieldCase>): number {
    const run = runCompiled({ ...DEFAULT, ...at }, rom, symbols);
    return heldValues(run.frame, register).filter((v) =>
      register === 'ENABL' ? (v & 0x02) !== 0 : v > 0,
    ).length;
  }

  it('draws a paddle whole at yMin and yMax, and loses a row one step past either', () => {
    const { yMin, yMax } = bounds('paddle0');
    expect([yMax, yMax + 1, yMin, yMin - 1].map((y) => shown('GRP0', { paddle0Y: y }))).toEqual([
      16, 15, 16, 15,
    ]);
  });

  it('draws the ball whole at yMin and yMax, and loses a row one step past either', () => {
    const { yMin, yMax } = bounds('puck');
    expect([yMax, yMax + 1, yMin, yMin - 1].map((y) => shown('ENABL', { ballY: y }))).toEqual([
      4, 3, 4, 3,
    ]);
  });
});

/**
 * PosObjectX spends a THIRD line at x >= 150: its divide loop runs 11 times
 * and its closing WSYNC lands on cycle 76. Measured 2026-12-17 in our
 * emulator and in Stella. A borderless field is where an object can get there.
 */
describe('an x the positioning routine cannot place in two lines', () => {
  it('is a 263-line frame when it reaches RAM, which is why it is bounded', () => {
    const lengths = [149, 150].map((x) => runCompiled({ ...DEFAULT, ballX: x }).frame.scanlines);
    expect(lengths).toEqual([262, 263]);
    const paddle = [149, 150].map((x) => runCompiled({ ...DEFAULT, paddle1X: x }).frame.scanlines);
    expect(paddle).toEqual([262, 263]);
  });

  it('is refused with E510 when it is authored', () => {
    const code = (text: string) => {
      try {
        buildStatic(check(parse(text, SURFACE)));
      } catch (error) {
        if (error instanceof P1Error) return error.diagnostics[0]?.code;
        throw error;
      }
      return undefined;
    };
    const at = (x: number) =>
      surface().replace(
        'actor puck is block 2x4 at (14, 45)',
        `actor puck is block 2x4 at (${x}, 45)`,
      );
    expect(at(150)).toContain('at (150, 45)');
    expect(code(at(149))).toBeUndefined();
    expect(code(at(150))).toBe('E510');
    // A score is positioned by the same routine, from its authored x.
    const score = (x: number) => surface().replace('score p1 at (92, 2)', `score p1 at (${x}, 2)`);
    expect(score(150)).toContain('score p1 at (150, 2)');
    expect(code(score(149))).toBeUndefined();
    expect(code(score(150))).toBe('E510');
  });
});
