import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { assembleSource } from '@player1dsl/assembler';
import { format, parse } from '@player1dsl/parser';
import { describe, expect, it } from 'vitest';
import { LANE_CASES, type LaneCase, type LaneFrame, runLaneCase } from './support/lane-cases.ts';
import { compareLaneFrames } from './support/lane-trace.ts';
import { fixtureSource, ROM_SOURCES } from './support/roms.ts';

/**
 * The comparison phase C's emitted lane kernel is judged by (`compareLaneFrames`),
 * proved on the reference alone before any compiled ROM exists: it finds
 * nothing between `lanes.asm` and itself, and finds each one-instruction patch
 * of it in exactly the cases the patch can show in. Lane crossing phase C,
 * Task 2 (docs/superpowers/plans/2026-12-20-lane-crossing-phase-c.md).
 *
 * Every patch goes through `fixtureSource`, and every anchor must occur exactly
 * once, so a patch cannot silently miss.
 */

const root = fileURLToPath(new URL('../../..', import.meta.url));
const FIXTURE = 'tests/fixtures/p1/frog-crossing-reference.p1';

/** Replace text that must occur exactly once. */
function patch(source: string, from: string, to: string): string {
  const count = source.split(from).length - 1;
  if (count !== 1) throw new Error(`expected one "${from}", found ${count}`);
  return source.replace(from, to);
}

interface Built {
  readonly rom: Uint8Array;
  readonly symbols: ReadonlyMap<string, number>;
}
const assembled = new Map<string, Built>();
function assemble(source: string): Built {
  let found = assembled.get(source);
  if (!found) {
    const { rom, symbols } = assembleSource(source, ROM_SOURCES.lanes ?? '', {
      includeDirs: [`${root}/kernels/include`],
    });
    found = { rom, symbols };
    assembled.set(source, found);
  }
  return found;
}

const runs = new Map<string, readonly LaneFrame[]>();
function framesOf(source: string, c: LaneCase): readonly LaneFrame[] {
  const key = `${source}\n${JSON.stringify(c)}`;
  let found = runs.get(key);
  if (!found) {
    const { rom, symbols } = assemble(source);
    found = runLaneCase(rom, symbols, c);
    runs.set(key, found);
  }
  return found;
}

const reference = () => fixtureSource('lanes');

/** Each case's differences from the reference, both frames, by case index. */
function differences(source: string): string[][] {
  return LANE_CASES.map((c) => {
    const want = framesOf(reference(), c);
    const got = framesOf(source, c);
    expect(want).toHaveLength(2);
    expect(got).toHaveLength(2);
    return [0, 1].flatMap((i) => {
      const [w, g] = [want[i], got[i]];
      if (!w || !g) throw new Error(`frame ${i} missing`);
      return compareLaneFrames(w, g);
    });
  });
}

/** The indices of the cases that report anything. */
const caught = (found: readonly (readonly string[])[]) =>
  found.flatMap((messages, i) => (messages.length > 0 ? [i] : []));

/** A case's car x is the same in every lane. */
const sameX = (c: LaneCase) => new Set(Object.values(c.carX)).size === 1;
const ALL = LANE_CASES.map((_, i) => i);
const WIDE = ALL.filter((i) => !sameX(LANE_CASES[i] as LaneCase));

/** Visible-line table from lanes.asm's header, as frame lines (visible + 40). */
const LANE_TABLE: readonly { first: number; height: number; traffic: boolean }[] = [
  { first: 15, height: 17, traffic: false },
  { first: 34, height: 17, traffic: true },
  { first: 53, height: 17, traffic: true },
  { first: 72, height: 17, traffic: true },
  { first: 89, height: 17, traffic: false },
  { first: 108, height: 17, traffic: true },
  { first: 127, height: 17, traffic: true },
  { first: 146, height: 9, traffic: true },
  { first: 157, height: 17, traffic: true },
  { first: 174, height: 18, traffic: false },
].map((l) => ({ ...l, first: l.first + 40 }));
const LANE_LINES = LANE_TABLE.flatMap((l) =>
  Array.from({ length: l.height }, (_, row) => l.first + row),
);

describe('the reference .p1', () => {
  it("is the one in lanes.asm's header", () => {
    const asm = fixtureSource('lanes').split('\n');
    const start = asm.findIndex((line) => line.startsWith(';   game "Frog Crossing"'));
    const end = asm.findIndex((line, i) => i > start && line.startsWith('; ----'));
    expect(start).toBeGreaterThan(0);
    const header = asm
      .slice(start, end)
      .map((line) => line.replace(/^; {0,3}/, ''))
      .join('\n')
      .trimEnd();
    // Without this, an extraction that found nothing would compare '' with ''.
    expect(header.split('\n').length).toBeGreaterThan(60);

    const fixture = readFileSync(`${root}/${FIXTURE}`, 'utf8');
    const body = fixture
      .split('\n')
      .filter((_line, i, all) => !all.slice(0, i + 1).every((l) => l.startsWith('#')))
      .join('\n')
      .trimEnd();
    expect(body).toBe(header);
  });

  it('p1 fmt leaves the reference .p1 unchanged', () => {
    const text = readFileSync(`${root}/${FIXTURE}`, 'utf8');
    expect(format(parse(text, FIXTURE))).toBe(text);
  });
});

describe('the cases', () => {
  it('reads 44 cases, 20 of them with a different x in every lane', () => {
    expect(LANE_CASES).toHaveLength(44);
    const distinct = LANE_CASES.filter((c) => {
      const xs = Object.values(c.carX);
      return xs.length === 7 && new Set(xs).size === 7;
    });
    expect(distinct).toHaveLength(20);
    expect(LANE_CASES.filter(sameX)).toHaveLength(24);
  });

  it('refuses to write a name the ROM does not have, unless the case says it is absent', () => {
    const { rom, symbols } = assemble(reference());
    const base = LANE_CASES[0] as LaneCase;
    const four = { ...base, carX: { ...base.carX, 4: 10 } };
    expect(() => runLaneCase(rom, symbols, four)).toThrow(/traffic_x_4/);
    expect(runLaneCase(rom, symbols, { ...four, absent: ['traffic_x_4'] })).toHaveLength(2);
  });
});

describe('compareLaneFrames', () => {
  it('finds nothing between the reference and itself, in every case, on both frames', () => {
    const { rom, symbols } = assemble(reference());
    for (const c of LANE_CASES) {
      // Two separate runs, so the comparison sees two machines, not one object twice.
      const [a, b] = [runLaneCase(rom, symbols, c), runLaneCase(rom, symbols, c)];
      for (const i of [0, 1]) {
        const [x, y] = [a[i], b[i]];
        if (!x || !y) throw new Error('missing frame');
        // A traced frame of the reference writes about 850 times; nothing traced writes none.
        expect(x.frame.writes?.length ?? 0).toBeGreaterThan(500);
        expect(compareLaneFrames(x, y)).toEqual([]);
      }
    }
  });

  it("finds a nop before LaneLines' stx COLUBK at clock 60, on every lane line, in every case", () => {
    const found = differences(
      patch(
        reference(),
        '    stx COLUBK              ;  3  cycle 19',
        '    nop\n    stx COLUBK              ;  3  cycle 19',
      ),
    );
    // Phase B's blank check could not see this: both clocks are in blank.
    expect(caught(found)).toEqual(ALL);
    for (const messages of found) {
      const lines = messages.flatMap((m) => {
        const hit =
          /^reference line (\d+) clock 54 COLUBK=\$[0-9A-F]{2}, compiled line \1 clock 60 COLUBK=/.exec(
            m,
          );
        return hit ? [Number(hit[1])] : [];
      });
      // Both frames: every lane line twice.
      expect(lines).toHaveLength(2 * LANE_LINES.length);
      expect(new Set(lines)).toEqual(new Set(LANE_LINES));
    }
  });

  it('finds lane 3 placed from traffic_x_2 in the 20 wide cases, and in none of the 24 same-x', () => {
    const found = differences(patch(reference(), '    lda traffic_x_3', '    lda traffic_x_2'));
    expect(WIDE).toHaveLength(20);
    expect(caught(found)).toEqual(WIDE);
  });

  it("finds a second nop on PosLaneX's far path as HMOVE at clock 12, only on boundaries of cars at 150 or more", () => {
    const found = differences(
      patch(
        reference(),
        '    nop                     ; cycles 75 and 76',
        '    nop\n    nop                     ; cycles 75 and 76',
      ),
    );
    const traffic = LANE_TABLE.flatMap((l, index) => (l.traffic ? [{ ...l, index }] : []));
    const far = (c: LaneCase) =>
      traffic.filter((l) => (c.carX[l.index] ?? 0) >= 150).map((l) => l.first - 1);
    const expected = ALL.filter((i) => far(LANE_CASES[i] as LaneCase).length > 0);
    expect(expected).toHaveLength(32); // 12 same-x cases at 150 and 159, and all 20 wide
    expect(caught(found)).toEqual(expected);
    for (const [i, messages] of found.entries()) {
      const hmoves = messages.flatMap((m) => {
        const hit = /^reference line (\d+) clock 6 HMOVE, compiled line \1 clock 12 HMOVE$/.exec(m);
        return hit ? [Number(hit[1])] : [];
      });
      const want = far(LANE_CASES[i] as LaneCase);
      expect(hmoves).toEqual([...want, ...want]); // both frames
    }
  });

  it("finds vertical blank's sta NUSIZ1 replaced by a read, as NUSIZ1 not written there, in every case", () => {
    const found = differences(
      patch(
        reference(),
        '    sta NUSIZ1              ; one copy, for the digit',
        '    lda NUSIZ1              ; one copy, for the digit',
      ),
    );
    expect(caught(found)).toEqual(ALL);
    for (const messages of found) {
      expect(messages).toContain(
        'NUSIZ1 is not written in vertical blank (frame lines 3 to 39) of the compiled frame',
      );
    }
  });

  it("finds a nop before the HUD's sta COLUP1 on line 0, 6 clocks later, in every case", () => {
    const found = differences(
      patch(
        reference(),
        '    sta COLUP0\n    sta COLUP1',
        '    sta COLUP0\n    nop\n    sta COLUP1',
      ),
    );
    expect(caught(found)).toEqual(ALL);
    for (const messages of found) {
      const hits = messages.flatMap((m) => {
        const hit =
          /^reference line 40 clock (\d+) COLUP1=\$0E, compiled line 40 clock (\d+) COLUP1=\$0E$/.exec(
            m,
          );
        return hit ? [Number(hit[2]) - Number(hit[1])] : [];
      });
      expect(hits).toEqual([6, 6]); // both frames
    }
  });

  it("does NOT find a nop after lane 1's sta frogPtr: it moves only the WSYNC that ends line 33", () => {
    // The stated width of the WSYNC exception (plan, "Decisions"): a WSYNC is
    // compared by line and count, not by clock, because its own clock changes
    // no pixel. This nop moves only the WSYNC that ends visible line 33, so it
    // is invisible to the comparison by design, and the bound on how far a
    // WSYNC may move is Task 4's separate check.
    const found = differences(
      patch(reference(), '.frog1\n    sta frogPtr', '.frog1\n    sta frogPtr\n    nop'),
    );
    expect(caught(found)).toEqual([]);
  });

  it('finds a REFP0 written once at reset, by the value line 40 starts from, in every case', () => {
    // Not in the plan's list: the by-value half of part 3 needs a known-positive
    // of its own. Nothing in lines 40 to 231 writes REFP0, so only the starting
    // state can see this.
    const found = differences(
      patch(reference(), '    lda #FROG_X\n', '    lda #8\n    sta REFP0\n    lda #FROG_X\n'),
    );
    expect(caught(found)).toEqual(ALL);
    for (const messages of found) {
      expect(messages).toEqual([
        'REFP0 starts line 40 at $08 in the compiled frame, and at $00 in the reference',
        'REFP0 starts line 40 at $08 in the compiled frame, and at $00 in the reference',
      ]);
    }
  });

  it("finds the HUD's first digit placed 15 pixels right, by drawn()'s P0 rows alone, in every case", () => {
    // Not in the plan's list: part 4 needs a known-positive of its own. The
    // digits are placed in vertical blank, which part 2 does not compare. 75
    // rather than 61: one more pass of the divide loop and the same fine
    // adjustment, so HMP0 holds the reference's value and only the rows differ.
    // (At 61 HMP0 is $50, not $60, and the by-value half sees it too.)
    const found = differences(patch(reference(), 'HUD0_X       = 60', 'HUD0_X       = 75'));
    expect(caught(found)).toEqual(ALL);
    for (const messages of found) {
      expect(messages.length).toBeGreaterThan(0);
      for (const m of messages) expect(m).toMatch(/^P0 row \d+: reference line \d+ pixel/);
    }
  });
});
