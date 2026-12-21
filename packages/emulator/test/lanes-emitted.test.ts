import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { assembleSource } from '@player1dsl/assembler';
import {
  build,
  buildStatic,
  check,
  type LedgerRow,
  lanePlacementProblems,
} from '@player1dsl/compiler';
import { parse } from '@player1dsl/parser';
import { positionLines } from '@player1dsl/runtime';
import { describe, expect, it } from 'vitest';
import { Machine } from '../src/index.ts';
import { LANE_CASES, type LaneCase, type LaneFrame, runLaneCase } from './support/lane-cases.ts';
import { compareLaneFrames } from './support/lane-trace.ts';
import { fixtureSource, ROM_SOURCES } from './support/roms.ts';

/**
 * Lane crossing phase C, Task 4: the lane kernel as the COMPILER emits it,
 * held to examples/frog-crossing/reference/lanes.asm (decision 2).
 *
 * The compiled ROM is a static build of the reference's own .p1, so nothing
 * rewrites the RAM each case writes. Every check runs all 44 LANE_CASES, on
 * both traced frames, unless it says otherwise. The known-positives patch the
 * EMITTED source, reassemble it, and run the few cases the fault shows in:
 * each asserts its patch matched exactly once, so a patch that missed cannot
 * pass by leaving the build unchanged (docs/testing.md, discipline 3).
 */

const root = fileURLToPath(new URL('../../..', import.meta.url));
const REFERENCE_P1 = 'tests/fixtures/p1/frog-crossing-reference.p1';
const HITS_ONLY = 'tests/fixtures/p1/lanes/hits-only.p1';
const read = (path: string) => readFileSync(`${root}/${path}`, 'utf8');

const reference = fixtureSource('lanes');
const compiled = buildStatic(check(parse(read(REFERENCE_P1), REFERENCE_P1)));
const rows = compiled.ledger.rows;

const COLUBK = 0x09;
const NUSIZ1 = 0x05;
const WSYNC = 0x02;
const HMOVE = 0x2a;

interface Built {
  readonly rom: Uint8Array;
  readonly symbols: ReadonlyMap<string, number>;
}
const assembled = new Map<string, Built>();
function assemble(source: string): Built {
  let found = assembled.get(source);
  if (!found) {
    const isReference = source === reference;
    const { rom, symbols } = isReference
      ? assembleSource(source, ROM_SOURCES.lanes ?? '', {
          includeDirs: [`${root}/kernels/include`],
        })
      : assembleSource(source, 'frog-crossing.asm');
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

/** The source with `from` replaced by `to`, which must occur exactly once. */
function patched(source: string, from: string, to: string): string {
  const count = source.split(from).length - 1;
  if (count !== 1) throw new Error(`the patch "${from}" matched ${count} times, not once`);
  return source.replace(from, to);
}

/** A few cases, one per frog lane, with cars on both paths. */
const SOME = [LANE_CASES[0], LANE_CASES[7], LANE_CASES[23]].filter(
  (c): c is LaneCase => c !== undefined,
);
/** The cases with at least one car at x 150 or more. */
const FAR = LANE_CASES.filter((c) => Object.values(c.carX).some((x) => x >= 150));

const laneRows = rows.filter((r) => r.kind === 'lane');
const boundaryRows = rows.filter((r) => r.kind === 'lane-boundary');
const writesOn = (frame: LaneFrame, line: number, register: number) =>
  (frame.frame.writes ?? []).filter((w) => w.line === line && w.register === register);
const linesOf = (row: LedgerRow) => Array.from({ length: row.lines }, (_, i) => row.firstLine + i);

/** Every problem `check` finds in each case's frames of `source`, labelled by case. */
function inEveryCase(
  source: string,
  cases: readonly LaneCase[],
  check: (frames: readonly LaneFrame[], c: LaneCase) => string[],
): string[] {
  return cases.flatMap((c) => {
    const index = LANE_CASES.indexOf(c);
    return check(framesOf(source, c), c).map((problem) => `case ${index}: ${problem}`);
  });
}

// The reference .p1's colours and NUSIZ1 values, written out rather than read
// from the IR, so a wrong table in the compiler cannot agree with itself.
const LANE_COLOURS = [0xd2, 0x04, 0x06, 0x04, 0xc4, 0x06, 0x04, 0x06, 0x04, 0xd2];
const LANE_NUSIZ: Readonly<Record<number, number>> = { 1: 0, 2: 1, 3: 2, 5: 0, 6: 6, 7: 0, 8: 4 };

function colubkProblems(frames: readonly LaneFrame[]): string[] {
  return frames.flatMap((frame) =>
    laneRows.flatMap((row) =>
      linesOf(row).flatMap((line) => {
        const writes = writesOn(frame, line, COLUBK);
        const expected = LANE_COLOURS[row.lane ?? -1];
        const ok = writes.length === 1 && writes[0]?.clock === 54 && writes[0]?.value === expected;
        if (ok) return [];
        const seen = writes.map((w) => `$${w.value.toString(16)} at clock ${w.clock}`).join(', ');
        return [`lane ${row.lane} line ${line} COLUBK ${seen || 'unwritten'}`];
      }),
    ),
  );
}

function nusizProblems(frames: readonly LaneFrame[], expected = LANE_NUSIZ): string[] {
  return frames.flatMap((frame) =>
    boundaryRows.flatMap((row) => {
      const writes = writesOn(frame, row.lastLine, NUSIZ1);
      const want = expected[row.lane ?? -1];
      if (writes.length === 1 && writes[0]?.value === want) return [];
      const seen = writes.map((w) => `$${w.value.toString(16)}`).join(', ') || 'unwritten';
      return [`lane ${row.lane} NUSIZ1 ${seen}, expected ${want}`];
    }),
  );
}

function hmoveProblems(frames: readonly LaneFrame[]): string[] {
  return frames.flatMap((frame) =>
    boundaryRows.flatMap((row) => {
      const writes = writesOn(frame, row.lastLine, HMOVE);
      if (writes.length === 1 && writes[0]?.clock === 6) return [];
      const seen = writes.map((w) => `clock ${w.clock}`).join(', ') || 'none';
      return [`lane ${row.lane} boundary line ${row.lastLine} HMOVE at ${seen}`];
    }),
  );
}

/**
 * The line each row's last WSYNC ends: every lane's last line and every
 * boundary's second. Exactly one WSYNC on it, at most 3 clocks after the
 * reference's for the same row and case: the branch-placement allowance
 * (decision on the WSYNC exception). compareLaneFrames compares a WSYNC by
 * line and count only, so this is the one check that holds its clock.
 */
const WSYNC_LINES = [...laneRows, ...boundaryRows].map((r) => r.lastLine).sort((a, b) => a - b);
function wsyncProblems(frames: readonly LaneFrame[], c: LaneCase): string[] {
  const ref = framesOf(reference, c);
  return frames.flatMap((frame, f) =>
    WSYNC_LINES.flatMap((line) => {
      const mine = writesOn(frame, line, WSYNC);
      const theirs = ref[f] ? writesOn(ref[f], line, WSYNC) : [];
      if (mine.length !== 1) return [`line ${line} has ${mine.length} WSYNCs`];
      const clock = mine[0]?.clock ?? -1;
      const bound = (theirs[0]?.clock ?? -999) + 3;
      return clock <= bound ? [] : [`line ${line} WSYNC at clock ${clock}, past ${bound}`];
    }),
  );
}

describe('the compiled lane kernel against lanes.asm', () => {
  it('lays the reference .p1 out on the frame lines the reference draws', () => {
    // A guard for every check below: they read these rows.
    expect(laneRows).toHaveLength(10);
    expect(boundaryRows.map((r) => r.lastLine)).toEqual([73, 92, 111, 147, 166, 185, 196]);
    expect(WSYNC_LINES).toHaveLength(17);
  });

  // Decision 2's test.
  it('a static build of the reference .p1 matches lanes.asm in every case, on both frames', () => {
    const problems = LANE_CASES.flatMap((c, i) => {
      const [r0, r1] = framesOf(reference, c);
      const [c0, c1] = framesOf(compiled.source, c);
      if (!r0 || !r1 || !c0 || !c1) return [`case ${i}: a run is missing a frame`];
      return [...compareLaneFrames(r0, c0), ...compareLaneFrames(r1, c1)].map(
        (p) => `case ${i}: ${p}`,
      );
    });
    expect(problems.slice(0, 10)).toEqual([]);
  });

  it('places the art page, LaneLines and PosLaneX loops each on one page', () => {
    expect(lanePlacementProblems(assemble(compiled.source).symbols)).toEqual([]);
    // Known-positive: the page pushed 230 bytes into an aligned page, so its
    // 53 bytes cross the next. (The plan's "unaligned, 200 bytes on" lands
    // wherever the code before it ends, and on this build did not cross.)
    const moved = patched(
      compiled.source,
      '    align 256\nLaneArt\n',
      '    align 256\n    ds 230\nLaneArt\n',
    );
    const { symbols } = assembleSource(moved, 'moved.asm');
    const start = symbols.get('LaneArt') ?? 0;
    const end = (symbols.get('LaneArtEnd') ?? 0) - 1;
    expect(start >> 8, 'the patch must move the page across a boundary').not.toBe(end >> 8);
    expect(lanePlacementProblems(symbols)).toEqual([expect.stringContaining('LaneArt')]);
  });

  it('spends 19 cycles of blank writes a lane line, COLUBK at clock 54 in the lane colour', () => {
    expect(inEveryCase(compiled.source, LANE_CASES, colubkProblems).slice(0, 10)).toEqual([]);
    // Known-positive: Task 2's nop before `stx COLUBK`, in the emitted routine.
    const late = patched(compiled.source, '    stx COLUBK', '    nop\n    stx COLUBK');
    const found = inEveryCase(late, SOME, colubkProblems);
    expect(found.length).toBe(SOME.length * 2 * 163);
    expect(found[0]).toContain('at clock 60');
  });

  it("names the lane whose COLUBK is another lane's colour", () => {
    // Known-positive: lane 4's verge loaded as lane 5's tarmac.
    const swapped = patched(compiled.source, '    ldx #$C4', '    ldx #$06');
    const found = inEveryCase(swapped, SOME, colubkProblems);
    expect(found.length).toBe(SOME.length * 2 * 17);
    expect(found.every((p) => p.includes('lane 4 '))).toBe(true);
  });

  it("writes every lane's NUSIZ1 from the table, mode 3 included", () => {
    expect(inEveryCase(compiled.source, LANE_CASES, (frames) => nusizProblems(frames))).toEqual([]);
    // Three close copies, through a one-line edit of the .p1.
    const three = buildStatic(
      check(
        parse(
          patched(
            read(REFERENCE_P1),
            'with car at 20 color yellow moving left speed 1 copies 2 close',
            'with car at 20 color yellow moving left speed 1 copies 3 close',
          ),
          REFERENCE_P1,
        ),
      ),
    );
    expect(
      inEveryCase(three.source, SOME, (frames) => nusizProblems(frames, { ...LANE_NUSIZ, 2: 3 })),
    ).toEqual([]);
    // Known-positive: lane 2's load changed from 1 to 2.
    const wrong = patched(compiled.source, '    ldy #$01\n', '    ldy #$02\n');
    const found = inEveryCase(wrong, SOME, (frames) => nusizProblems(frames));
    expect(found.length).toBe(SOME.length * 2);
    expect(found.every((p) => p.includes('lane 2 NUSIZ1 $2'))).toBe(true);
  });

  it("strobes every boundary's HMOVE at clock 6, far path included", () => {
    expect(FAR.length).toBeGreaterThan(0);
    expect(inEveryCase(compiled.source, LANE_CASES, hmoveProblems)).toEqual([]);
    // Known-positive: Task 2's second nop on the far path.
    const slow = patched(
      compiled.source,
      '    nop                     ; cycles 75 and 76: the end of line 1\n',
      '    nop                     ; cycles 75 and 76: the end of line 1\n    nop\n',
    );
    const found = inEveryCase(slow, FAR.slice(0, 3), hmoveProblems);
    expect(found.length).toBeGreaterThan(0);
    expect(found.every((p) => p.endsWith('HMOVE at clock 12'))).toBe(true);
  });

  it('charges the vertical-blank clean-up one line', () => {
    // Two positioning calls for the HUD's digits, the clean-up line, and no
    // glyph-pointer line of its own for two scores.
    const charged = positionLines(2) + 1;
    expect(compiled.source).toContain(
      `; --- vertical blank: 37 lines, ${charged} of them inside setup ---`,
    );
    // Its four writes are in vertical blank, and the frame is 262 lines:
    // both are compareLaneFrames' checks, run in every case above.
    // Known-positive: the same build with that line not charged.
    const loop = compiled.source.match(/ {4}ldx #(\d+)\n\.vblank\n/);
    expect(loop, 'the vertical-blank loop').not.toBeNull();
    const uncharged = patched(
      compiled.source,
      loop?.[0] ?? '',
      `    ldx #${Number(loop?.[1]) + 1}\n.vblank\n`,
    );
    const [c] = SOME;
    if (!c) throw new Error('no case');
    const [r0] = framesOf(reference, c);
    const [u0] = framesOf(uncharged, c);
    if (!r0 || !u0) throw new Error('a run is missing a frame');
    expect(compareLaneFrames(r0, u0)[0]).toMatch(/^the compiled frame is 263 lines/);
  });

  it('ends each lane and boundary on the line the ledger gives, within 3 clocks of the reference', () => {
    expect(inEveryCase(compiled.source, LANE_CASES, wsyncProblems).slice(0, 10)).toEqual([]);
    const closing =
      '    sta WSYNC               ; the last lane line ends: a loop exit leaves no blank\n';
    // Known-positive, the count half: past clock 227. The reference's store
    // is at clock 93, so 23 nops (138 clocks) put it at 231, on the next line.
    const past = patched(compiled.source, closing, `${'    nop\n'.repeat(23)}${closing}`);
    const [c] = SOME;
    if (!c) throw new Error('no case');
    expect(wsyncProblems(framesOf(past, c), c)).toContain('line 231 has 0 WSYNCs');
    // Known-positive, the +3 bound: one nop gives clock 99, still on line 231.
    const one = patched(compiled.source, closing, `    nop\n${closing}`);
    expect(wsyncProblems(framesOf(one, c), c)).toEqual([
      'line 231 WSYNC at clock 99, past 96',
      'line 231 WSYNC at clock 99, past 96',
    ]);
  });
});

/**
 * Decision 7's wiring: `when frog hits traffic` reads the P0/P1 latch in
 * overscan through the existing collision lowering, in a FULL build. Nothing
 * moves in hits-only.p1, so RAM written after the settle frames stays put.
 */
describe('the crosser hitting traffic, in a full build', () => {
  const game = check(parse(read(HITS_ONLY), HITS_ONLY));
  const full = build(game);
  const { symbols } = assembleSource(full.source, 'hits-only.asm');
  const address = (name: string) => {
    const found = symbols.get(name);
    if (found === undefined) throw new Error(`no RAM named ${name}`);
    return found - 0x80;
  };

  function scoreAfter(ram: Readonly<Record<string, number>>): number {
    const machine = new Machine(full.rom);
    machine.runFrame();
    machine.runFrame();
    for (const [name, value] of Object.entries(ram)) machine.riot.ram[address(name)] = value;
    for (let i = 0; i < 5; i += 1) machine.runFrame();
    return machine.riot.ram[address('p1_score')] ?? -1;
  }

  it("p1_score rises by exactly 1 over 5 frames with the frog on lane 1's car", () => {
    expect(scoreAfter({ frog_lane: 1, frog_x: 40, traffic_x_1: 40 })).toBe(1);
  });

  it('p1_score stays 0 with the frog one lane below, at the same x', () => {
    expect(scoreAfter({ frog_lane: 2, frog_x: 40, traffic_x_1: 40, traffic_x_2: 100 })).toBe(0);
  });
});
