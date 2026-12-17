import { assembleSource } from '@player1dsl/assembler';
import { positionLines, repositionLines } from '@player1dsl/runtime';
import { describe, expect, it } from 'vitest';
import type { FrameResult } from '../src/index.ts';
import { Machine } from '../src/index.ts';
import { registerName, type TiaWrite } from '../src/trace.ts';
import { fixtureSource, romFor } from './support/roms.ts';

/**
 * Kernel-SHAPE fixtures, as opposed to the timing fixtures beside them.
 *
 * The timing fixtures isolate one hardware mechanism each. These isolate one
 * KERNEL SHAPE each, so the template catalog's applicability and cost
 * vocabulary can be measured against something other than tank-arena before it
 * is committed. A vocabulary fitted to one kernel describes that kernel.
 *
 * Sources live in tests/fixtures/kernels/.
 */
function frameOf(name: string) {
  const machine = new Machine(romFor(name));
  machine.runFrame();
  machine.runFrame(); // settle: region state carries across frames
  return machine.runFrame({ trace: true });
}

/** Every write to one register, in frame order. */
function writesTo(frame: FrameResult, register: string): readonly TiaWrite[] {
  return (frame.writes ?? []).filter((w) => registerName(w.register) === register);
}

/** The scanline a register was first written on at or after `from`. */
function firstLineWriting(frame: FrameResult, register: string, from: number): number {
  const write = writesTo(frame, register).find((w) => w.line >= from);
  if (!write) throw new Error(`no ${register} write at or after line ${from}`);
  return write.line;
}

describe('scroll-field (tests/fixtures/kernels/scroll-field.asm)', () => {
  it('runs a 262-line frame split 3/37/192/30', () => {
    const frame = frameOf('scroll-field');
    expect(frame.scanlines).toBe(262);
    expect(frame.vsyncLines).toBe(3);
    expect(frame.vblankLines).toBe(37);
    expect(frame.visibleLines).toBe(192);
    expect(frame.overscanLines).toBe(30);
  });
});

/**
 * The entry-cost measurement this fixture exists for.
 *
 * MEASURED 2026-08-21 from build/scroll-field.trace, and it confirmed the
 * prediction written into the fixture header before the run:
 *
 *   top band     registers set once, before the loop   entry cost 0
 *   scroll band  registers written at the top of each  entry cost 1
 *                iteration
 *   bottom band  registers set once, before the loop   entry cost 0
 *
 * So the discriminator really is the LOOP SHAPE, not the register. The rule was
 * measured on GRP0/GRP1 in tank-arena and holds on PF1/PF2 here, which is what
 * turns one observation into a rule the catalog can carry.
 *
 * Nothing below hard-codes a line number. Each cost is a difference between two
 * lines read out of the trace, so the fixture can be renumbered without
 * rewriting the measurement -- and so a restructured loop changes the ANSWER
 * rather than breaking the arithmetic.
 */
describe('scroll-field entry costs', () => {
  const frame = frameOf('scroll-field');

  it('charges zero entry lines to a band whose playfield is set once', () => {
    // The top band's setup and its first rendered line are the same line: the
    // registers are written in that line's horizontal blank and are valid for
    // it. Same shape, and the same answer, as tank-arena's bottom wall.
    const setup = firstLineWriting(frame, 'PF0', 0);
    const firstData = firstLineWriting(frame, 'PF1', setup);
    expect(firstData - setup).toBe(0);
  });

  it('charges one entry line to a loop that writes per-line data at the top', () => {
    // COLUPF $46 is the scroll band's setup, on the line the loop's first WSYNC
    // ends. The first scroll pattern cannot render until the line after.
    const setup = writesTo(frame, 'COLUPF').find((w) => w.value === 0x46)?.line;
    expect(setup, 'the scroll band never set its colour').toBeDefined();
    // Search from `setup`, not `setup + 1`: searching past the setup line would
    // make this report 1 for a band that DID prime its data on its own first
    // line, which is exactly the case it is supposed to distinguish.
    const firstData = firstLineWriting(frame, 'PF1', setup ?? 0);
    expect(firstData - (setup ?? 0)).toBe(1);
  });

  it('charges zero again on the way out, so the cost is the shape and not the band', () => {
    // The bottom band is the top band's shape again, after 160 lines of the
    // other one. If entry cost were a property of "a region change after a loop
    // exit", as the design originally claimed, this would be 1.
    const lastPf0 = writesTo(frame, 'PF0').at(-1);
    expect(lastPf0, 'the bottom band never set PF0').toBeDefined();
    const setup = lastPf0?.line ?? 0;
    const firstData = firstLineWriting(frame, 'PF1', setup);
    expect(firstData - setup).toBe(0);
  });

  it('lands every playfield write in horizontal blank', () => {
    // The measurement above is only meaningful if no write missed its deadline:
    // a PF store that lands mid-line renders on a different line than the trace
    // implies. This is the guard that the loop-exit restructuring was needed.
    const playfield = (frame.writes ?? []).filter((w) =>
      ['PF0', 'PF1', 'PF2'].includes(registerName(w.register)),
    );
    expect(playfield.length).toBeGreaterThan(100); // the extraction found something
    expect(playfield.filter((w) => w.pixel >= 0)).toEqual([]);
  });
});

describe('ball-and-paddles (tests/fixtures/kernels/ball-and-paddles.asm)', () => {
  it('runs a 262-line frame split 3/37/192/30', () => {
    // The VBLANK count is `37 - 6`, because three PosObjectX calls spend two
    // lines each INSIDE vblank. Getting that subtraction wrong is the most
    // likely bug in the fixture, and this is what catches it.
    const frame = frameOf('ball-and-paddles');
    expect(frame.scanlines).toBe(262);
    expect(frame.vsyncLines).toBe(3);
    expect(frame.vblankLines).toBe(37);
    expect(frame.visibleLines).toBe(192);
    expect(frame.overscanLines).toBe(30);
  });
});

/**
 * The band gap: visible lines between the last line one band renders and the
 * first line the next one does.
 *
 * This is the honest way to measure a band boundary, and the obvious way is
 * wrong. Each PosObjectX call is `WSYNC / ... / RESPx / WSYNC / HMOVE`, so the
 * FIRST of its two lines carries no traced write at all. Taking min..max over
 * the RESPx and HMOVE writes therefore misses a line at the FRONT: it measures
 * 6 for a three-object boundary and 4 for a two-object one, and would read as
 * falsifying 2n + 1 when what is actually wrong is the extraction.
 */
function bandGap(lastLineAbove: number, firstLineBelow: number): number {
  return firstLineBelow - lastLineAbove - 1;
}

/**
 * The reposition rule, measured at two different values of n.
 *
 * MEASURED 2026-08-21:
 *
 *   n = 3  ball-and-paddles  top band renders 40..63, bottom band from 71  -> 7
 *   n = 2  tank-arena        HUD renders 40..51, top wall from 57          -> 5
 *
 * Predicted 2n + 1 for both. Both matched. Two points is what makes it a rule
 * rather than a coincidence fitted to one kernel, and the +1 -- the HMOVE comb,
 * which is a constant -- is the part that would have shown up wrong first if the
 * cost were really linear in n alone.
 */
describe('the reposition cost rule', () => {
  // ball-and-paddles.asm calls PosObjectX back to back, so this measures the
  // shape the compiler emitted until 2026-12-14 -- 2n + 1 -- not the 3n it
  // emits now. Kept as the record of that measurement; the n = 2 case below is
  // the current rule, read off tank-arena.
  it('spends 2n + 1 visible lines on back-to-back calls, at n = 3', () => {
    const frame = frameOf('ball-and-paddles');
    const colubk = writesTo(frame, 'COLUBK').filter((w) => w.line >= 40);
    expect(colubk.map((w) => w.value)).toEqual([0xc4, 0x04]); // the two band marks

    const TOP_LINES = 24; // the fixture's declared top-band height
    const [top, bottom] = colubk;
    expect(bandGap((top?.line ?? 0) + TOP_LINES - 1, bottom?.line ?? 0)).toBe(7);
  });

  it('spends 3n visible lines repositioning n objects, at n = 2', () => {
    // tank-arena's own boundary, read with the same formula and different marks:
    // the HUD's last glyph write, and the top wall's first PF0 write.
    const frame = frameOf('tank-arena');
    const lastGlyph = writesTo(frame, 'GRP0')
      .filter((w) => w.line >= 40 && w.line < 60)
      .at(-1);
    const firstWall = writesTo(frame, 'PF0').find((w) => w.line > (lastGlyph?.line ?? 0));
    expect(lastGlyph, 'no HUD glyph writes found').toBeDefined();
    expect(firstWall, 'no wall PF0 write found').toBeDefined();
    // 6 since 2026-12-14: two per object, one between the calls, one comb line.
    expect(bandGap(lastGlyph?.line ?? 0, firstWall?.line ?? 0)).toBe(6);
  });

  it('does not measure the boundary as the span of its own writes', () => {
    // The wrong extraction, asserted to be wrong, so nobody reintroduces it
    // believing it agrees. min..max over the positioning writes is one short at
    // both values of n, because the first line of the first call writes nothing.
    const frame = frameOf('ball-and-paddles');
    const moves = (frame.writes ?? []).filter(
      (w) =>
        w.line >= 40 && ['RESP0', 'RESP1', 'RESBL', 'HMOVE'].includes(registerName(w.register)),
    );
    const first = moves[0]?.line ?? 0;
    const last = moves.at(-1)?.line ?? 0;
    expect(last - first + 1).toBe(6);
  });
});

describe('sprite-formation (tests/fixtures/kernels/sprite-formation.asm)', () => {
  it('runs a 262-line frame split 3/37/192/30', () => {
    // VBLANK is `37 - 2` here: one PosObjectX call, two lines. Same arithmetic
    // trap as ball-and-paddles, one object instead of three.
    const frame = frameOf('sprite-formation');
    expect(frame.scanlines).toBe(262);
    expect(frame.vsyncLines).toBe(3);
    expect(frame.vblankLines).toBe(37);
    expect(frame.visibleLines).toBe(192);
    expect(frame.overscanLines).toBe(30);
  });
});

/**
 * Visible lines on which GRP0 actually renders something.
 *
 * The LAST write to a register on a line is what renders, because every write
 * in this fixture lands in horizontal blank. Each row loop's final pass writes
 * sprite row 7 into the NEXT line's blank, and the following `lda #0 / sta GRP0`
 * overwrites it in that same blank -- so that line renders nothing and must not
 * be counted. Taking the last write per line is what makes that fall out
 * instead of having to be special-cased.
 */
function renderedGrp0Lines(frame: FrameResult): number[] {
  const lastPerLine = new Map<number, number>();
  for (const write of writesTo(frame, 'GRP0')) lastPerLine.set(write.line, write.value);
  return [...lastPerLine]
    .filter(([, value]) => value !== 0)
    .map(([line]) => line)
    .sort((a, b) => a - b);
}

/** Split a sorted line list into runs of consecutive lines. */
function splitIntoRuns(lines: readonly number[]): number[][] {
  const runs: number[][] = [];
  for (const line of lines) {
    const current = runs.at(-1);
    if (current && line === (current.at(-1) ?? 0) + 1) current.push(line);
    else runs.push([line]);
  }
  return runs;
}

/**
 * MEASURED 2026-08-21 from build/sprite-formation.trace:
 *
 *   row A  NUSIZ0 $03, three close copies   occupies 48..55, renders 49..55
 *   row B  NUSIZ0 $06, three medium copies  occupies 64..71, renders 65..71
 *
 * Two findings, and the second was not the question the fixture was written to
 * ask:
 *
 * 1. NUSIZ hardware copies are FREE. Three copies cost zero additional
 *    scanlines and zero additional TIA objects -- the only RESP0 strobe in the
 *    ROM is in VBLANK, and the two rows differ in nothing but NUSIZ0.
 * 2. An 8-entry sprite table renders SEVEN lines, not eight. The loop primes one
 *    line ahead and its last write is overwritten in the same blank. That is the
 *    entry-cost-1 shape again, now on GRP0 -- so the rule has been measured on
 *    PF1/PF2 (scroll-field) and GRP0 (here) and in tank-arena's field kernel.
 *
 * NOT measured, and therefore NOT zero: mid-line RESPx multiplexing, the other
 * way to draw a formation. Its cost is unknown. See docs/kernel-measurements.md.
 */
describe('sprite-formation copies and row spans', () => {
  const frame = frameOf('sprite-formation');

  it('draws three copies without repositioning inside the visible region', () => {
    const visible = (frame.writes ?? []).filter((w) => w.line >= 40 && w.line < 232);
    expect(visible.length).toBeGreaterThan(0); // the extraction found something
    expect(visible.filter((w) => registerName(w.register) === 'RESP0')).toEqual([]);
  });

  it('renders both formation rows over the same number of lines', () => {
    // The rows differ ONLY in NUSIZ0. If copies cost lines, they differ. Stated
    // as a comparison rather than against a number, so it stays true whatever
    // the entry cost turns out to be.
    const [a, b] = splitIntoRuns(renderedGrp0Lines(frame));
    expect(a, 'no formation rows found').toBeDefined();
    expect(a?.length).toBe(b?.length);
  });

  it('renders seven lines from an eight-entry sprite table', () => {
    const runs = splitIntoRuns(renderedGrp0Lines(frame));
    expect(runs.map((run) => run.length)).toEqual([7, 7]);
  });
});

// ---------------------------------------------------------------------------
// Rally phase B, 2026-12-17. Every number below was predicted in its fixture's
// header and committed before the fixture first ran; docs/kernel-measurements.md,
// "Rally's field kernel, measured", records prediction beside measurement.
// ---------------------------------------------------------------------------

/** A frame from a fixture with one `KNOB = value` line patched in its source. */
function patchedFrame(name: string, knob: string, value: number) {
  const pattern = new RegExp(`^${knob}(\\s*)=\\s*\\S+`, 'm');
  const original = fixtureSource(name);
  expect(pattern.test(original), `${name} has no ${knob} to patch`).toBe(true);
  const { rom } = assembleSource(original.replace(pattern, `${knob}$1= ${value}`), name, {
    includeDirs: ['kernels/include'],
  });
  const machine = new Machine(rom);
  machine.runFrame();
  machine.runFrame();
  return machine.runFrame({ trace: true });
}

/** The background a fixture painted in overscan, which is how it reports. */
function painted(frame: FrameResult): number | undefined {
  return writesTo(frame, 'COLUBK').at(-1)?.value;
}

const RED = 0x44;
const BLACK = 0x00;

/**
 * Cycles each line spends, up to and including its `sta WSYNC`.
 *
 * A write lands on its instruction's final cycle, so a WSYNC write at colour
 * clock c finishes cycle c / 3 of the line: the line has spent c / 3 + 1.
 * Calibrated against tank-arena's field before it was trusted here: 59 cycles
 * on a line drawing no tank and 65 on a line drawing one, a 6-cycle path
 * difference per tank that puts a line drawing both at 71 -- the "5 free"
 * measured on 2026-08-17.
 */
function cyclesPerLine(frame: FrameResult, from: number, to: number): Map<number, number> {
  const used = new Map<number, number>();
  for (const w of writesTo(frame, 'WSYNC')) {
    if (w.line >= from && w.line < to) used.set(w.line, w.clock / 3 + 1);
  }
  return used;
}

/**
 * Lines, counted from `from`, on which a register HOLDS a non-zero value.
 *
 * Held, not written: (b) writes GRP0 only on line A, and line B renders the
 * same value. Every write here lands in horizontal blank (asserted per shape),
 * so a value written on a line is the value that line renders.
 */
function heldLines(frame: FrameResult, register: string, from: number, to: number): number[] {
  const writes = writesTo(frame, register);
  const held: number[] = [];
  let value = 0;
  for (let line = from; line < to; line++) {
    for (const w of writes) if (w.line === line) value = w.value;
    if (value !== 0) held.push(line - from);
  }
  return held;
}

/** [first, last] of a run, and its length, so a gap inside it cannot pass. */
function span(lines: readonly number[]): [number, number, number] {
  return [lines[0] ?? -1, lines.at(-1) ?? -1, lines.length];
}

/** Labels' addresses in a fixture, through the same assembler the ROM uses. */
function symbolsOf(name: string) {
  return assembleSource(fixtureSource(name), name, { includeDirs: ['kernels/include'] }).symbols;
}

describe('ball-and-paddles-separated: the n = 3 boundary in the shape the compiler emits', () => {
  const frame = frameOf('ball-and-paddles-separated');

  it('runs a 262-line frame split 3/37/192/30', () => {
    // The vblank loop is a literal 37 - positionLines(3) = 29: three calls at
    // two lines each and one line between each pair. Asserted against the
    // catalog, so a change to its cost turns this red rather than leaving the
    // literal quietly wrong.
    expect(positionLines(3)).toBe(8);
    expect(frame.scanlines).toBe(262);
    expect(frame.vsyncLines).toBe(3);
    expect(frame.vblankLines).toBe(37);
    expect(frame.visibleLines).toBe(192);
    expect(frame.overscanLines).toBe(30);
  });

  // MEASURED 2026-12-17: top band 40..63, bottom band from 73, so 9. Predicted
  // 9. ball-and-paddles.asm, the same fixture with the calls back to back,
  // still measures 7 above: the two lines between the calls are the whole
  // difference.
  it('spends 3n = 9 visible lines repositioning three objects', () => {
    const colubk = writesTo(frame, 'COLUBK').filter((w) => w.line >= 40);
    expect(colubk.map((w) => w.value)).toEqual([0xc4, 0x04]); // the two band marks
    const [top, bottom] = colubk;
    const TOP_LINES = 24;
    const gap = bandGap((top?.line ?? 0) + TOP_LINES - 1, bottom?.line ?? 0);
    expect(gap).toBe(9);
    expect(gap).toBe(repositionLines(3)); // the catalog charges what was measured
  });
});

/**
 * The visible boundary below rally's HUD, read the same way in the three
 * fixtures that share its shape: the top band starts on the line VBLANK goes
 * low and runs 12 lines, and the next band's first line carries its first write.
 */
function boundaryBelowTopBand(frame: FrameResult, nextBandRegister: string): number {
  const visibleOn = writesTo(frame, 'VBLANK').find((w) => w.value === 0);
  expect(visibleOn, 'VBLANK never went low').toBeDefined();
  const lastTop = (visibleOn?.line ?? 0) + 12 - 1;
  return bandGap(lastTop, firstLineWriting(frame, nextBandRegister, lastTop + 1));
}

/**
 * The ball is positioned ONCE, in vertical blank, and the visible boundary
 * repositions only the paddles. One HMOVE moves every object whose HMxx is
 * set, and the ball's own call leaves HMBL set -- so what keeps the ball still
 * through the boundary's two HMOVEs is the `sta HMCLR` opening each call.
 *
 * MEASURED 2026-12-17, our emulator and Stella 7.0c agreeing at every point:
 *
 *   ROM                          BL_X = 0   1      2
 *   ball-in-vblank               RED        RED    black   flip at 2, as
 *                                                          collide-ball.asm
 *   ball-in-vblank-unprotected   black      black  --      HMBL applied twice
 *                                                          more: 150 and 153
 *
 * The unprotected ROM is the known-positive. Without it, red here would be
 * what a fixture blind to the mechanism paints too.
 */
describe('ball-in-vblank: the boundary leaves a ball placed in vertical blank alone', () => {
  it('flips where collide-ball.asm flips, at authored x = 2', () => {
    const verdicts = [0, 1, 2].map((x) => painted(patchedFrame('ball-in-vblank', 'BL_X', x)));
    expect(verdicts).toEqual([RED, RED, BLACK]);
  });

  it('moves the ball when the boundary does not clear HMBL, the known-positive', () => {
    const verdicts = [0, 1].map((x) =>
      painted(patchedFrame('ball-in-vblank-unprotected', 'BL_X', x)),
    );
    expect(verdicts).toEqual([BLACK, BLACK]);
  });

  it('differs from its control by the one deleted HMCLR', () => {
    // Guards the pair: if the two ROMs drifted apart in anything else, the
    // control would stop isolating HMCLR.
    const code = (name: string) =>
      fixtureSource(name)
        .split('\n')
        .map((line) => line.replace(/;.*$/, '').trimEnd())
        .filter((line) => line !== '');
    const protectedCode = code('ball-in-vblank');
    const unprotectedCode = code('ball-in-vblank-unprotected');
    expect(protectedCode.length).toBeGreaterThan(50); // the extraction found code
    expect(protectedCode.filter((l) => !unprotectedCode.includes(l))).toEqual(['    sta HMCLR']);
    expect(unprotectedCode.filter((l) => !protectedCode.includes(l))).toEqual([]);
  });

  it('spends repositionLines(2) = 6 lines on the paddles-only boundary', () => {
    const frame = frameOf('ball-in-vblank');
    expect(frame.scanlines).toBe(262);
    expect(frame.vblankLines).toBe(37);
    expect(positionLines(3)).toBe(8); // its vblank loop is the literal 37 - 8
    expect(boundaryBelowTopBand(frame, 'PF0')).toBe(6);
    expect(repositionLines(2)).toBe(6);
  });
});

/**
 * The two candidate field kernels for rally, open question 1.
 *
 * MEASURED 2026-12-17 from each fixture's trace, every number as predicted:
 *
 *                              (a) one line     (b) two lines
 *   worst line                 74 of 76         A 65, B 54
 *   free on the worst line     2                A 11, B 22
 *   undrawn line               74 (branch-free) A 59, B 48
 *   boundary, n = 2            6                6
 *   entry                      1                1
 *   field loop                 173 lines        172 + 1 blank after the exit
 *   ball touches paddle 0      97..115          95..113
 *
 * Stella 7.0c painted the same colour at all four sweep edges of each shape.
 */
/**
 * The field loop's length, from the catalog rather than a literal: 192 less the
 * 12-line top band, the n = 2 transition and the one-line entry row. (b) draws
 * in pairs, so it rounds down to even and spends the odd line after the exit.
 */
const FIELD_SPAN = 192 - 12 - repositionLines(2) - 1;

const SHAPES = {
  'paddles-and-ball-1line': {
    loopLines: FIELD_SPAN,
    touches: [97, 115],
    paddleLines: [59, 74, 16],
    ballLines: [66, 69, 4],
  },
  'paddles-and-ball-2line': {
    loopLines: FIELD_SPAN - (FIELD_SPAN % 2),
    touches: [95, 113],
    paddleLines: [60, 75, 16],
    ballLines: [65, 68, 4],
  },
} as const;

for (const [name, shape] of Object.entries(SHAPES)) {
  describe(`${name}: rally's field kernel`, () => {
    const frame = frameOf(name);
    // The entry line is the one that primes GRP0 with 0; the loop's first line
    // is the next GRP0 write.
    const entry = firstLineWriting(frame, 'GRP0', 41);
    const firstLoopLine = firstLineWriting(frame, 'GRP0', entry + 1);
    const loopLines = [...Array(shape.loopLines).keys()].map((i) => firstLoopLine + i);

    it('runs a 262-line frame split 3/37/192/30', () => {
      // Both fixtures carry FIELD_LINES and their vblank loop as literals.
      expect([FIELD_SPAN, positionLines(3)]).toEqual([173, 8]);
      expect(frame.scanlines).toBe(262);
      expect(frame.vsyncLines).toBe(3);
      expect(frame.vblankLines).toBe(37);
      expect(frame.visibleLines).toBe(192);
      expect(frame.overscanLines).toBe(30);
    });

    it('spends 6 lines on the boundary and 1 on the entry', () => {
      expect(boundaryBelowTopBand(frame, 'GRP0')).toBe(repositionLines(2));
      expect(firstLoopLine - entry).toBe(1);
    });

    it('lands every GRP0, GRP1 and ENABL write in horizontal blank', () => {
      const writes = (frame.writes ?? []).filter((w) =>
        ['GRP0', 'GRP1', 'ENABL'].includes(registerName(w.register)),
      );
      expect(writes.length).toBeGreaterThan(300); // the extraction found the loop
      expect(writes.filter((w) => w.pixel >= 0)).toEqual([]);
    });

    it('keeps its field loop and its paddle table each on one page', () => {
      // A taken branch or an indexed read across a page costs a cycle, and the
      // cycle count is what these fixtures measure.
      const symbols = symbolsOf(name);
      const field = symbols.get('Field');
      const fieldEnd = symbols.get('FieldEnd');
      const table = symbols.get('PaddleGfx');
      const tableEnd = symbols.get('PaddleGfxEnd');
      expect([field, fieldEnd, table, tableEnd]).not.toContain(undefined);
      // A taken `bne` pays for a page crossing between its target and the address
      // AFTER it, which is FieldEnd -- so FieldEnd itself must share Field's page.
      // Comparing FieldEnd - 1, as this first did, passed with FieldEnd on $F100
      // while every line cost 75 (found in review, 2026-12-17).
      expect((field ?? 0) >> 8).toBe((fieldEnd ?? 0) >> 8);
      expect((table ?? 0) >> 8).toBe(((tableEnd ?? 0) - 1) >> 8);
    });

    // The absolute vertical model, which the contact sweep cannot pin: that
    // measures a SEPARATION, and would read the same if paddle and ball both
    // moved a line. A loop of N lines starts X at N on its first line, a value
    // computed at counter c renders on counter c - 1, and counter k is the line
    // first + N - k. MEASURED 2026-12-17 against that formula, at the default
    // P0_Y = 100 and BALL_Y = 105:
    //
    //   (a) paddle counters  99..114  ->  first + 59..74, 16 lines
    //       ball   counters 104..107  ->  first + 66..69
    //   (b) paddle counters  97..112  ->  first + 60..75, 16 lines (8 pairs)
    //       ball   counters 104..107  ->  first + 65..68
    it('renders paddle 0 and the ball on the lines the vertical model names', () => {
      const end = firstLoopLine + shape.loopLines;
      expect(span(heldLines(frame, 'GRP0', firstLoopLine, end))).toEqual(shape.paddleLines);
      expect(span(heldLines(frame, 'ENABL', firstLoopLine, end))).toEqual(shape.ballLines);
    });

    it('draws the ball against paddle 0 exactly where the vertical model says', () => {
      const [low, high] = shape.touches;
      const at = (y: number) => painted(patchedFrame(name, 'BALL_Y', y));
      expect([at(low - 1), at(low), at(high), at(high + 1)]).toEqual([BLACK, RED, RED, BLACK]);
    });

    if (name === 'paddles-and-ball-1line') {
      it('spends 74 of 76 cycles on every line, drawn or not', () => {
        const used = cyclesPerLine(frame, firstLoopLine, firstLoopLine + shape.loopLines);
        expect(used.size).toBe(shape.loopLines);
        // The last line is 73: its `bne` falls through for 2 cycles, not 3.
        const counts = [...used.values()];
        expect(counts.filter((c) => c === 74).length).toBe(shape.loopLines - 1);
        expect(used.get(loopLines.at(-1) ?? 0)).toBe(73);
      });
    } else {
      it('spends at most 65 cycles on line A and 54 on line B', () => {
        const used = cyclesPerLine(frame, firstLoopLine, firstLoopLine + shape.loopLines);
        expect(used.size).toBe(shape.loopLines);
        const lineA = loopLines.filter((_, i) => i % 2 === 0).map((l) => used.get(l) ?? 0);
        const lineB = loopLines.filter((_, i) => i % 2 === 1).map((l) => used.get(l) ?? 0);
        // Both paddles are level, so the dear path runs on the same pairs, and
        // the cheap path is asserted too: a worst case that never varied would
        // say nothing about which path ran.
        expect(Math.max(...lineA)).toBe(65);
        expect(Math.min(...lineA)).toBe(59);
        expect(Math.max(...lineB)).toBe(54);
        expect(Math.min(...lineB.slice(0, -1))).toBe(48);
      });

      // Half resolution in a full-resolution coordinate: y = 99 and 100 render
      // on the same 16 lines, 101 and 102 one pair higher. MEASURED 2026-12-17.
      it('quantises a paddle to pairs: y = 99 and 100 coincide, as do 101 and 102', () => {
        const at = (y: number) => {
          const f = patchedFrame(name, 'P0_Y', y);
          return span(heldLines(f, 'GRP0', firstLoopLine, firstLoopLine + shape.loopLines));
        };
        expect([at(99), at(100), at(101), at(102)]).toEqual([
          [60, 75, 16],
          [60, 75, 16],
          [58, 73, 16],
          [58, 73, 16],
        ]);
      });

      it('spends the odd 173rd line blank, after the loop', () => {
        // The ledger's field is 173 lines and a pair cannot be split.
        const blank = (loopLines.at(-1) ?? 0) + 1;
        const onBlank = (frame.writes ?? []).filter(
          (w) => w.line === blank && ['GRP0', 'GRP1', 'ENABL'].includes(registerName(w.register)),
        );
        expect(onBlank.map((w) => w.value)).toEqual([0, 0, 0]);
        expect(writesTo(frame, 'VBLANK').find((w) => w.value === 2 && w.line > 40)?.line).toBe(
          blank + 1,
        );
      });
    }
  });
}
