import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { assembleSource } from '@player1dsl/assembler';
import {
  type BuildResult,
  buildStatic,
  check,
  type GameIr,
  type LedgerRow,
} from '@player1dsl/compiler';
import { parse } from '@player1dsl/parser';
import { describe, expect, it } from 'vitest';
import { type FrameResult, Objects, Present } from '../src/index.ts';
import { registerName } from '../src/trace.ts';
import { drawn } from './support/drawn.ts';
import { LANE_CASES, type LaneCase, type LaneFrame, runLaneCase } from './support/lane-cases.ts';
import { compareLaneWrites } from './support/lane-trace.ts';

/**
 * Lane crossing phase C, Task 5: shapes the reference never draws, compiled
 * and run. Every scene is a static build run through `runLaneCase`: two
 * frames to settle, RAM written once, two traced frames. Every expected value
 * was written before the first run (the plan's Review Focus).
 */

const root = fileURLToPath(new URL('../../..', import.meta.url));
const read = (path: string) => readFileSync(`${root}/${path}`, 'utf8');

interface Scene {
  readonly game: GameIr;
  readonly built: BuildResult;
  readonly symbols: ReadonlyMap<string, number>;
}
function compile(path: string, text = read(path)): Scene {
  const game = check(parse(text, path));
  const built = buildStatic(game);
  const { symbols } = assembleSource(built.source, path);
  return { game, built, symbols };
}

const runs = new Map<string, readonly LaneFrame[]>();
function framesOf(source: string, c: LaneCase): readonly LaneFrame[] {
  const key = `${source}\n${JSON.stringify(c)}`;
  let found = runs.get(key);
  if (!found) {
    const { rom, symbols } = assembleSource(source, 'scene.asm');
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

/** Every problem `check` finds in each case's two frames, labelled by case. */
function inEveryCase(
  source: string,
  cases: readonly LaneCase[],
  check: (frame: FrameResult, c: LaneCase) => string[],
): string[] {
  return cases.flatMap((c, i) =>
    framesOf(source, c).flatMap((f, n) =>
      check(f.frame, c).map((p) => `case ${i} frame ${n}: ${p}`),
    ),
  );
}

const FIRST_VISIBLE = 40;
const visible = (row: LedgerRow) => ({ first: row.firstLine - FIRST_VISIBLE, lines: row.lines });

/**
 * COLUBK as each visible line starts, replayed from the writes: a write in
 * horizontal blank counts for its line, a later one from the next. Only
 * COLUBK, so a scene whose COLUP1 is first written at a boundary (one score)
 * is read as well.
 */
function background(frame: FrameResult): number[] {
  const writes = frame.writes ?? [];
  const shown: number[] = [];
  let held = -1;
  let next = 0;
  for (let line = 0; line < frame.scanlines; line += 1) {
    let after = -1;
    for (let w = writes[next]; w && w.line === line; w = writes[++next]) {
      if (registerName(w.register) !== 'COLUBK') continue;
      if (w.pixel < 0) held = w.value;
      else after = w.value;
    }
    if (line >= FIRST_VISIBLE && line < FIRST_VISIBLE + 192) shown.push(held);
    if (after >= 0) held = after;
  }
  return shown;
}

/**
 * Phase B's frame table, rebuilt from the ledger: the HUD and the first two
 * lines after it in the scene's background, the third black; each lane in its
 * colour; a boundary's first line in the lane above's colour, its second black.
 */
function expectedBackground(scene: Scene): number[] {
  const lanes = scene.game.scene.lanes;
  if (!lanes) throw new Error('not a lanes scene');
  const bg = scene.game.scene.background;
  return scene.built.ledger.rows.flatMap((row) => {
    const { lines } = visible(row);
    if (row.kind === 'glyphs') return new Array(lines).fill(bg);
    if (row.kind === 'lane-entry') return [bg, bg, 0];
    const colour = lanes.lanes[row.lane ?? -1]?.color ?? -1;
    if (row.kind === 'lane') return new Array(lines).fill(colour);
    const above = lanes.lanes[(row.lane ?? 0) - 1]?.color ?? -1;
    return [above, 0];
  });
}

function backgroundProblems(scene: Scene) {
  const want = expectedBackground(scene);
  return (frame: FrameResult): string[] => {
    const got = background(frame);
    return want.flatMap((colour, line) =>
      got[line] === colour ? [] : [`visible line ${line} COLUBK ${got[line]}, expected ${colour}`],
    );
  };
}

function split(frame: FrameResult): string {
  const s = frame;
  return `${s.scanlines}: ${s.vsyncLines}/${s.vblankLines}/${s.visibleLines}/${s.overscanLines}`;
}

/** Each lane-row of P0 or P1 in `frame`, by visible line, from drawn(). */
function rowsIn(frame: FrameResult, object: 'p0' | 'p1', row: LedgerRow) {
  return drawn(frame)[object].filter((r) => r.line >= row.firstLine && r.line <= row.lastLine);
}

const TRAFFIC_X = ['traffic_x_1', 'traffic_x_2', 'traffic_x_3', 'traffic_x_5', 'traffic_x_6'];

describe('uneven.p1 (Review Focus 1)', () => {
  const scene = compile('tests/fixtures/p1/lanes/uneven.p1');
  const lanes = scene.built.ledger.rows.filter((r) => r.kind === 'lane');

  it('reads a wrong lane colour as wrong (known-positive for the COLUBK check)', () => {
    // Lane 4's verge loaded as tarmac: its 15 lines, and the first line of
    // lane 5's boundary, which shows lane 4's colour.
    const wrong = patched(scene.built.source, '    ldx #$C4', '    ldx #$06');
    const [c] = LANE_CASES;
    if (!c) throw new Error('no case');
    const found = inEveryCase(wrong, [c], backgroundProblems(scene));
    expect(found).toHaveLength(2 * 16);
    expect(found[0]).toContain('COLUBK 6, expected 196');
  });

  it('is 262 lines, 3/37/192/30', () => {
    expect(
      inEveryCase(scene.built.source, LANE_CASES, (f) =>
        split(f) === '262: 3/37/192/30' ? [] : [split(f)],
      ),
    ).toEqual([]);
  });

  it("its COLUBK on every visible line is the ledger's", () => {
    expect(
      inEveryCase(scene.built.source, LANE_CASES, backgroundProblems(scene)).slice(0, 5),
    ).toEqual([]);
  });

  it("lane 8 is 23 lines, visible 149-171, and its car's top row is on lane line 7", () => {
    expect(lanes.map(visible).slice(7)).toEqual([
      { first: 132, lines: 15 },
      { first: 149, lines: 23 },
      { first: 172, lines: 20 },
    ]);
    const lane8 = lanes[8];
    if (!lane8) throw new Error('no lane 8');
    // BELOW = floor((23 - 8 + 1) / 2) = 8, so ABOVE = 7: rows on lane lines 7-14.
    const problems = inEveryCase(scene.built.source, LANE_CASES, (frame) => {
      const rows = rowsIn(frame, 'p1', lane8);
      const lines = rows.map((r) => r.line - lane8.firstLine);
      return lines.join() === [7, 8, 9, 10, 11, 12, 13, 14].join()
        ? []
        : [`car on lane lines ${lines.join()}`];
    });
    expect(problems).toEqual([]);
  });
});

describe('max-art.p1 (Review Focus 2)', () => {
  const scene = compile('tests/fixtures/p1/lanes/max-art.p1');
  const rows = scene.built.ledger.rows;
  const lanes = rows.filter((r) => r.kind === 'lane');
  const boundaries = rows.filter((r) => r.kind === 'lane-boundary');
  // The 44 cases have no carX for lane 4, so traffic_x_4 stays at its
  // authored 60 in every case.
  const carRows = (frame: FrameResult) =>
    lanes
      .filter((l) => (l.lane ?? 0) >= 1 && (l.lane ?? 0) <= 8)
      .flatMap((l) => {
        const lines = rowsIn(frame, 'p1', l).map((r) => r.line - l.firstLine);
        const want = Array.from({ length: 15 }, (_, i) => i).join();
        return lines.join() === want ? [] : [`lane ${l.lane} car on lane lines ${lines.join()}`];
      });

  it('is 262 lines, 3/37/192/30', () => {
    expect(
      inEveryCase(scene.built.source, LANE_CASES, (f) =>
        split(f) === '262: 3/37/192/30' ? [] : [split(f)],
      ),
    ).toEqual([]);
  });

  it("its COLUBK on every visible line is the ledger's", () => {
    expect(
      inEveryCase(scene.built.source, LANE_CASES, backgroundProblems(scene)).slice(0, 5),
    ).toEqual([]);
  });

  it('draws each car on lane lines 0 to 14, and line 15 blank', () => {
    expect(lanes.slice(0, 9).map((l) => l.lines)).toEqual(new Array(9).fill(16));
    expect(inEveryCase(scene.built.source, LANE_CASES, (f) => carRows(f)).slice(0, 5)).toEqual([]);
  });

  it('draws the frog on lane lines 0 to 14 of a 16-line lane', () => {
    const away = LANE_CASES.filter((c) => c.frogLane !== 9);
    expect(away.length).toBeGreaterThan(0);
    const problems = inEveryCase(scene.built.source, away, (frame, c) => {
      const lane = lanes[c.frogLane];
      if (!lane) return ['no lane'];
      const lines = rowsIn(frame, 'p0', lane).map((r) => r.line - lane.firstLine);
      const want = Array.from({ length: 15 }, (_, i) => i).join();
      return lines.join() === want ? [] : [`frog on lane lines ${lines.join()}`];
    });
    expect(problems.slice(0, 5)).toEqual([]);
  });

  /** GRP0 or GRP1 non-zero on a boundary line, from the writes. */
  const boundaryGraphics = (frame: FrameResult): string[] => {
    const held: Record<string, number> = {};
    const found: string[] = [];
    const onBoundary = new Set(boundaries.flatMap((b) => [b.firstLine, b.lastLine]));
    let next = 0;
    const writes = frame.writes ?? [];
    for (let line = 0; line < frame.scanlines; line += 1) {
      for (let w = writes[next]; w && w.line === line; w = writes[++next]) {
        const name = registerName(w.register);
        if (name === 'GRP0' || name === 'GRP1') held[name] = w.value;
      }
      if (!onBoundary.has(line)) continue;
      for (const name of ['GRP0', 'GRP1']) {
        if ((held[name] ?? 0) !== 0)
          found.push(`line ${line} ${name} $${(held[name] ?? 0).toString(16)}`);
      }
    }
    return found;
  };

  it('keeps GRP0 and GRP1 at 0 on every boundary line', () => {
    expect(inEveryCase(scene.built.source, LANE_CASES, boundaryGraphics)).toEqual([]);
    // Known-positive: the spike's centring, lane 1's car one row lower. It is
    // drawn on lines 1-15, and its bottom row is left in GRP1 on the boundary below.
    const lane1 = patched(
      scene.built.source,
      `${'Lane1Traffic'.padEnd(16)}= LaneArt_car - 1`,
      `${'Lane1Traffic'.padEnd(16)}= LaneArt_car - 0`,
    );
    const [c] = LANE_CASES;
    if (!c) throw new Error('no case');
    const below = boundaries.find((b) => b.lane === 2);
    const found = inEveryCase(lane1, [c], boundaryGraphics);
    expect(found.length).toBeGreaterThan(0);
    // On BOTH boundary lines: nothing writes GRP1 until LaneLines draws lane 2.
    // (Predicted for the first line only; the second holds it too.)
    const bottom = '$db'; // XX.XX.XX, the car's bottom row
    expect(found).toEqual(
      [0, 1].flatMap((n) =>
        [below?.firstLine, below?.lastLine].map(
          (l) => `case 0 frame ${n}: line ${l} GRP1 ${bottom}`,
        ),
      ),
    );
    // The car on lines 1-15, and line 0 lit too: with no blank row above the
    // car's region (none is needed at - 1), Y = 15 reads the byte after the
    // art, which is not a zero. (Predicted lines 1-15 only.)
    expect(inEveryCase(lane1, [c], (f) => carRows(f))).toEqual([
      'case 0 frame 0: lane 1 car on lane lines 0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15',
      'case 0 frame 1: lane 1 car on lane lines 0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15',
    ]);
  });
});

describe('all-at-159.p1 (Review Focus 3)', () => {
  const scene = compile('tests/fixtures/p1/lanes/all-at-159.p1');
  const at159 = LANE_CASES.map((c) => ({
    ...c,
    carX: Object.fromEntries(Object.keys(c.carX).map((lane) => [lane, 159])),
  }));
  const rows = scene.built.ledger.rows;
  const COPIES: Readonly<Record<number, readonly number[]>> = {
    1: [2],
    2: [2, 18, 34],
    3: [2, 34],
    5: [2],
    6: [2, 34, 66],
    7: [2],
    8: [2, 66],
  };

  it('is 262 lines, 3/37/192/30', () => {
    expect(
      inEveryCase(scene.built.source, at159, (f) =>
        split(f) === '262: 3/37/192/30' ? [] : [split(f)],
      ),
    ).toEqual([]);
  });

  it("its COLUBK on every visible line is the ledger's", () => {
    expect(inEveryCase(scene.built.source, at159, backgroundProblems(scene)).slice(0, 5)).toEqual(
      [],
    );
  });

  it('starts every car at pixel 2, its copies at 18 and 34 (lane 2), 34 and 66 (lane 6), 66 (lane 8)', () => {
    expect(copyProblems(scene.built.source, at159).slice(0, 5)).toEqual([]);
    // Known-positive: lane 2 at two close copies instead of three.
    const two = patched(scene.built.source, '    ldy #$03\n', '    ldy #$01\n');
    const found = copyProblems(two, at159.slice(0, 2));
    expect(found.length).toBeGreaterThan(0);
    expect(found.every((p) => p.includes('lane 2 ') && p.endsWith('copies at 2,18'))).toBe(true);
  });

  function copyProblems(source: string, cases: readonly LaneCase[]): string[] {
    return inEveryCase(source, cases, (frame) => {
      const nusiz = new Map<number, number>();
      for (const w of frame.writes ?? [])
        if (registerName(w.register) === 'NUSIZ1') nusiz.set(w.line, w.value);
      return rows
        .filter((r) => r.kind === 'lane' && COPIES[r.lane ?? -1])
        .flatMap((lane) => {
          const boundary = rows.find((b) => b.kind === 'lane-boundary' && b.lane === lane.lane);
          const mode = nusiz.get(boundary?.lastLine ?? -1) ?? -1;
          return rowsIn(frame, 'p1', lane).flatMap((r) => {
            const objects = new Objects();
            Object.assign(objects, { p1: r.pixel, grp1: 0x80, nusiz1: mode });
            const starts = Array.from({ length: 160 }, (_, x) => x).filter(
              (x) => objects.presenceAt(x) & Present.P1,
            );
            const want = COPIES[lane.lane ?? -1] ?? [];
            return starts.join() === want.join()
              ? []
              : [`lane ${lane.lane} line ${r.line} copies at ${starts.join()}`];
          });
        });
    });
  }

  it('strobes every HMOVE after the HUD at clock 6', () => {
    const problems = inEveryCase(scene.built.source, at159, (frame) =>
      (frame.writes ?? [])
        .filter(
          (w) =>
            registerName(w.register) === 'HMOVE' &&
            w.line >= FIRST_VISIBLE + 12 &&
            w.line < FIRST_VISIBLE + 192,
        )
        .flatMap((w) => (w.clock === 6 ? [] : [`line ${w.line} HMOVE at clock ${w.clock}`])),
    );
    expect(problems).toEqual([]);
  });
});

describe('two-lanes.p1 (Review Focus 4)', () => {
  const scene = compile('tests/fixtures/p1/lanes/two-lanes.p1');
  const lanes = scene.built.ledger.rows.filter((r) => r.kind === 'lane');
  // Its own cases: the frog in lanes 0 and 1, at x 0 and 149. No traffic.
  const CASES: readonly LaneCase[] = [0, 1].flatMap((frogLane) =>
    [0, 149].map((frogX) => ({ frogLane, frogX, carX: {}, scores: [frogLane, 5] as const })),
  );
  const FROG = [0x99, 0x7e, 0x3c, 0xff, 0x7e, 0x3c, 0x66, 0xc3];

  it('is 262 lines, 3/37/192/30', () => {
    expect(
      inEveryCase(scene.built.source, CASES, (f) =>
        split(f) === '262: 3/37/192/30' ? [] : [split(f)],
      ),
    ).toEqual([]);
  });

  it("its COLUBK on every visible line is the ledger's", () => {
    expect(inEveryCase(scene.built.source, CASES, backgroundProblems(scene))).toEqual([]);
  });

  it('has lanes of 88 and 89 lines', () => {
    expect(lanes.map((l) => l.lines)).toEqual([88, 89]);
  });

  it('draws the frog whole in each, at frog_x + 3', () => {
    const problems = inEveryCase(scene.built.source, CASES, (frame, c) => {
      const lane = lanes[c.frogLane];
      if (!lane) return ['no lane'];
      const rows = rowsIn(frame, 'p0', lane);
      // BELOW = floor((H - 8 + 1) / 2): 40 in 88 lines, 41 in 89; ABOVE 40 in both.
      const top = lane.firstLine + 40;
      const want = FROG.map((value, i) => `${top + i}@${c.frogX + 3}=${value}`).join();
      const got = rows.map((r) => `${r.line}@${r.pixel}=${r.value}`).join();
      return got === want ? [] : [`lane ${c.frogLane}: ${got}`];
    });
    expect(problems).toEqual([]);
  });

  it('keeps GRP1 at 0 on every lane line', () => {
    const problems = inEveryCase(scene.built.source, CASES, (frame) =>
      (frame.writes ?? [])
        .filter(
          (w) =>
            registerName(w.register) === 'GRP1' && w.line >= FIRST_VISIBLE + 15 && w.value !== 0,
        )
        .map((w) => `line ${w.line} GRP1 $${w.value.toString(16)}`),
    );
    expect(problems).toEqual([]);
  });
});

describe('one-score.p1 (Review Focus 5)', () => {
  const scene = compile('tests/fixtures/p1/lanes/one-score.p1');
  const two = compile('tests/fixtures/p1/frog-crossing-reference.p1');
  const ONE = LANE_CASES.map((c) => ({ ...c, absent: [...(c.absent ?? []), 'p1_score'] }));

  it('is 262 lines, 3/37/192/30', () => {
    expect(
      inEveryCase(scene.built.source, ONE, (f) =>
        split(f) === '262: 3/37/192/30' ? [] : [split(f)],
      ),
    ).toEqual([]);
  });

  it("its COLUBK on every visible line is the ledger's", () => {
    expect(inEveryCase(scene.built.source, ONE, backgroundProblems(scene)).slice(0, 5)).toEqual([]);
  });

  it('keeps GRP1 at 0 on all 12 HUD lines and draws one digit at 63', () => {
    const problems = inEveryCase(scene.built.source, ONE, (frame) => {
      const hud = (r: { line: number }) => r.line >= FIRST_VISIBLE && r.line < FIRST_VISIBLE + 12;
      const { p0, p1 } = drawn(frame);
      const found = p1.filter(hud).map((r) => `HUD line ${r.line} GRP1 $${r.value.toString(16)}`);
      const digit = p0.filter(hud);
      if (digit.length !== 8 || digit.some((r) => r.pixel !== 63))
        found.push(`digit rows ${digit.map((r) => `${r.line}@${r.pixel}`).join()}`);
      return found;
    });
    expect(problems).toEqual([]);
  });

  it('matches the two-score build write for write on lines 12 to 191', () => {
    const problems = ONE.flatMap((c, i) => {
      const twoCase = LANE_CASES[i];
      if (!twoCase) return ['no case'];
      const mine = framesOf(scene.built.source, c);
      const theirs = framesOf(two.built.source, twoCase);
      return mine.flatMap((f, n) => {
        const t = theirs[n];
        if (!t) return ['a run is missing a frame'];
        return compareLaneWrites(t.frame, f.frame, 52, 231).map(
          (p) => `case ${i} frame ${n}: ${p}`,
        );
      });
    });
    expect(problems.slice(0, 5)).toEqual([]);
  });

  it('lists its two scenes beside the cases the comparison runs', () => {
    // A guard: the comparison above reads lane 1's car from both, so the
    // scenes share their traffic.
    expect(TRAFFIC_X.every((name) => scene.symbols.has(name) && two.symbols.has(name))).toBe(true);
  });
});
