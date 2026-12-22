import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { assembleSource } from '@player1dsl/assembler';
import { buildStatic, check, vblankHmoveLine } from '@player1dsl/compiler';
import { parse } from '@player1dsl/parser';
import { describe, expect, it } from 'vitest';
import { registerName } from '../src/index.ts';
import { LANE_CASES, type LaneCase, type LaneFrame, runLaneCase } from './support/lane-cases.ts';
import { compareLaneFrames } from './support/lane-trace.ts';
import { fixtureSource, ROM_SOURCES } from './support/roms.ts';

/**
 * Lane crossing phase C2: a lanes scene with no HUD, as the COMPILER emits
 * it, held to examples/frog-crossing/reference/lanes-no-hud.asm as phase C's
 * build was held to lanes.asm: `compareLaneFrames`, in all 44 cases on two
 * frames, with the scores absent (this scene has none).
 *
 * Every expected value here was written before the emitter existed. The
 * known-positives patch the EMITTED source and assert the patch matched once.
 */

const root = fileURLToPath(new URL('../../..', import.meta.url));
const NO_HUD = 'tests/fixtures/p1/lanes/no-hud.p1';
const compiled = buildStatic(check(parse(readFileSync(`${root}/${NO_HUD}`, 'utf8'), NO_HUD)));
const reference = fixtureSource('lanes-no-hud');

/** No scores: runLaneCase must not look for them. */
const cases: readonly LaneCase[] = LANE_CASES.map((c) => ({
  ...c,
  absent: ['p0_score', 'p1_score'],
}));

interface Built {
  readonly rom: Uint8Array;
  readonly symbols: ReadonlyMap<string, number>;
}
const assembled = new Map<string, Built>();
function assemble(source: string): Built {
  let found = assembled.get(source);
  if (!found) {
    found =
      // The reference, or a patched copy of it, includes vcs.h; the
      // compiler's output carries its own equates.
      /^\s+include "vcs\.h"/m.test(source)
        ? assembleSource(source, ROM_SOURCES['lanes-no-hud'] ?? '', {
            includeDirs: [`${root}/kernels/include`],
          })
        : assembleSource(source, 'no-hud.asm');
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

function differences(source: string, which: readonly LaneCase[]): string[] {
  return which.flatMap((c) => {
    const want = framesOf(reference, c);
    const got = framesOf(source, c);
    return want.flatMap((frame, i) => {
      const other = got[i];
      if (!other) return [`case ${cases.indexOf(c)} frame ${i}: no compiled frame`];
      return compareLaneFrames(frame, other).map(
        (p) => `case ${cases.indexOf(c)} frame ${i}: ${p}`,
      );
    });
  });
}

const code = (line: string) => line.split(';')[0]?.trim() ?? '';
const lines = compiled.source.split('\n');
/** The index of the one line whose code is `text`, after `from`. */
const after = (from: number, text: string) =>
  lines.findIndex((l, i) => i > from && code(l) === text);

/** Where vertical blank's code begins and ends in the emitted source. */
const VBLANK_START = lines.findIndex((l) => l.startsWith('; --- vertical blank'));
const VISIBLE_START = lines.findIndex((l) => l.startsWith('; --- visible'));

/** The lane-0 clean-up `COLUBK` write, the crosser's call, and the end of vertical blank's setup. */
const CLEANUP_WSYNC = after(VBLANK_START, 'sta WSYNC');
const CROSSER_CALL = after(VBLANK_START, 'jsr PosObjectX');
const TAIL = lines.findIndex(
  (l, i) => i > VBLANK_START && l.includes('survives the loop below; WSYNC does not touch A'),
);

describe('a static build of no-hud.p1, against lanes-no-hud.asm', () => {
  it('matches lanes-no-hud.asm in every case, on both frames', () => {
    expect(cases).toHaveLength(44);
    expect(differences(compiled.source, cases)).toEqual([]);

    // Known-positive: one nop before LaneLines' COLUBK write, caught at clock 60.
    const LOOP = 'stx COLUBK              ;  3  cycle 19';
    const late = patched(compiled.source, `    ${LOOP}`, `    nop\n    ${LOOP}`);
    const found = differences(late, cases.slice(0, 1));
    expect(found.length).toBeGreaterThan(0);
    expect(found.some((p) => /clock 60 COLUBK/.test(p))).toBe(true);
  });

  it("draws the entry line in the scene's background, not black: both on $02", () => {
    // On a black background "line 0 is the background" cannot fail. Both
    // sides on $02: the .p1's night, and the reference's BACKGROUND.
    const grey = (text: string, from: string, to: string) => patched(text, from, to);
    const p1 = grey(readFileSync(`${root}/${NO_HUD}`, 'utf8'), 'night = $00', 'night = $02');
    const greyCompiled = buildStatic(check(parse(p1, NO_HUD))).source;
    const greyReference = grey(reference, 'BACKGROUND   = $00', 'BACKGROUND   = $02');
    const some = cases.slice(0, 4);
    const against = (ref: string, got: string) =>
      some.flatMap((c) =>
        framesOf(ref, c).flatMap((frame, i) => {
          const other = framesOf(got, c)[i];
          return other ? compareLaneFrames(frame, other) : ['no frame'];
        }),
      );
    expect(against(greyReference, greyCompiled)).toEqual([]);
    // Known-positive: the grey build against the black reference differs at
    // line 0's background, by value as line 40 starts.
    const found = against(reference, greyCompiled);
    expect(found.length).toBeGreaterThan(0);
    expect(found.every((p) => p.includes('COLUBK'))).toBe(true);
  });

  it("is laid out as the reference's frame table: one entry line, lanes of 18, 9 and 24", () => {
    const rows = compiled.ledger.rows.map((r) => [r.kind, r.lane ?? null, r.lines, r.firstLine]);
    expect(rows).toEqual([
      ['lane-entry', null, 1, 40],
      ['lane', 0, 18, 41],
      ['lane-boundary', 1, 2, 59],
      ['lane', 1, 18, 61],
      ['lane-boundary', 2, 2, 79],
      ['lane', 2, 18, 81],
      ['lane-boundary', 3, 2, 99],
      ['lane', 3, 18, 101],
      ['lane', 4, 18, 119],
      ['lane-boundary', 5, 2, 137],
      ['lane', 5, 18, 139],
      ['lane-boundary', 6, 2, 157],
      ['lane', 6, 18, 159],
      ['lane-boundary', 7, 2, 177],
      ['lane', 7, 9, 179],
      ['lane-boundary', 8, 2, 188],
      ['lane', 8, 18, 190],
      ['lane', 9, 24, 208],
    ]);
  });

  it("chooses lane 0's pointers in vertical blank, after the crosser is placed", () => {
    // The coordinator's ruling of 2026-12-21. The composer emits vertical
    // blank as the clean-up, then the blank rules, then positioning, then
    // `lead`: so a pointer chosen after the crosser's PosObjectX is chosen
    // after any rule, and a hop in phase D cannot leave lane 0 drawing last
    // frame's frog_lane.
    expect(
      [VBLANK_START, CLEANUP_WSYNC, CROSSER_CALL, TAIL, VISIBLE_START].every((i) => i > 0),
    ).toBe(true);
    const pointer = lines
      .map((l, i) => (code(l) === 'sta lanePtr0' ? i : -1))
      .filter((i) => i >= 0);
    // One pointer store a lane: ten.
    expect(pointer).toHaveLength(10);
    const lane0 = pointer[0] ?? -1;
    expect(lane0).toBeGreaterThan(CROSSER_CALL);
    expect(lane0).toBeLessThan(TAIL);
    expect(CLEANUP_WSYNC).toBeLessThan(CROSSER_CALL);
    // The rest are in the visible region.
    expect(pointer.slice(1).every((i) => i > VISIBLE_START)).toBe(true);
    // And the visible region begins with lane 0's colour, count and call.
    const visible = lines
      .slice(VISIBLE_START)
      .map(code)
      .filter((l) => l !== '');
    expect(visible.slice(0, 3)).toEqual(['ldx #$D2', 'ldy #17', 'jsr LaneLines']);
  });

  it("charges the HMOVE line of vertical blank, and its measured clock is the prediction's", () => {
    // The line the crosser's HMOVE is strobed on (frame line 6) also carries
    // COLUP0, lane 0's pointers, and the vertical-blank tail up to its first
    // WSYNC. PREDICTED: with the frog in lane 0 (the bne falls through, the
    // longest path) that WSYNC completes on cycle 40, clock (40 - 1) x 3 = 117;
    // with the frog elsewhere one cycle sooner, clock 114. The static worst case
    // charges the bne taken AND across a page and the load it skips, 42.
    const wsyncOn6 = (source: string, c: LaneCase) =>
      framesOf(source, c).map((f) =>
        (f.frame.writes ?? [])
          .filter((w) => w.line === 6 && registerName(w.register) === 'WSYNC')
          .map((w) => w.clock),
      );
    const inGoal = cases.find((c) => c.frogLane === 0) as LaneCase;
    const inStart = cases.find((c) => c.frogLane === 9) as LaneCase;
    expect(wsyncOn6(compiled.source, inGoal)).toEqual([[117], [117]]);
    expect(wsyncOn6(compiled.source, inStart)).toEqual([[114], [114]]);

    const lead = lines.slice(CROSSER_CALL + 1, TAIL);
    expect(lead.filter((l) => code(l) !== '').length).toBeGreaterThan(5); // found before measured
    const zeroPage = new Set(['frog_x', 'frog_lane', 'lanePtr0', 'lanePtr1']);
    expect(vblankHmoveLine(lead, 34, zeroPage)).toBe(42);

    // Known-positive: 19 nops more, 38 cycles. Measured, the WSYNC is pushed
    // past cycle 76 onto the next line and the frame is 263 lines; the gate
    // refuses it statically.
    const nops = Array.from({ length: 19 }, () => '    nop').join('\n');
    const padded = patched(compiled.source, lines[TAIL] ?? '', `${nops}\n${lines[TAIL] ?? ''}`);
    const frame = framesOf(padded, inGoal)[0]?.frame;
    expect(frame?.scanlines).toBe(263);
    expect(() => vblankHmoveLine([...lead, ...nops.split('\n')], 34, zeroPage)).toThrow(
      /80 cycles/,
    );
  });
});
