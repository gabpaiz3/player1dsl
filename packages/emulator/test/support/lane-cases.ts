import { type FrameResult, Machine, TIA_WRITE_NAMES } from '../../src/index.ts';

/**
 * Phase B's 44 RAM cases for lane crossing, and the runner that sets them.
 *
 * COPIED from `lanes-reference.test.ts` (its `CASES` and `WIDE`) rather than
 * moved, because moving them would change that test. The wide patterns are
 * written out literally: a different x in every lane, near both edges and in
 * the middle, so a lane wired to another lane's x draws a different picture.
 * Phase B's review found that cases with one x in every lane hide exactly that.
 */
export interface LaneCase {
  readonly frogLane: number;
  readonly frogX: number;
  /** `traffic_x_<lane>`, by lane index. */
  readonly carX: Readonly<Record<number, number>>;
  /** `p0_score` and `p1_score`. */
  readonly scores: readonly [number, number];
  /**
   * RAM names this scene really has no state for. A name the case would write
   * that the ROM lacks throws, unless it is listed here.
   */
  readonly absent?: readonly string[];
}

/** The reference's traffic lanes. */
const TRAFFIC_LANES = [1, 2, 3, 5, 6, 7, 8] as const;
const allCars = (x: number) => Object.fromEntries(TRAFFIC_LANES.map((lane) => [lane, x]));

/** The frog in lanes 0, 1, 4, 7, 8, 9; every car at 0, 149, 150 or 159. */
const FROG_X_IN: Readonly<Record<number, number>> = { 0: 0, 1: 76, 4: 149, 7: 40, 8: 120, 9: 8 };
const SAME_X: readonly LaneCase[] = [0, 1, 4, 7, 8, 9].flatMap((frogLane) =>
  [0, 149, 150, 159].map((x) => ({
    frogLane,
    frogX: FROG_X_IN[frogLane] ?? 76,
    carX: allCars(x),
    scores: [frogLane, 9 - frogLane] as const,
  })),
);

const WIDE_CARS: readonly Readonly<Record<number, number>>[] = [
  { 1: 7, 2: 150, 3: 33, 5: 159, 6: 101, 7: 149, 8: 157 },
  { 1: 158, 2: 3, 3: 155, 5: 60, 6: 152, 7: 0, 8: 91 },
];
const FROG_X_WIDE = [0, 149, 7, 76, 33, 120, 141, 40, 90, 8];
const WIDE: readonly LaneCase[] = WIDE_CARS.flatMap((carX) =>
  FROG_X_WIDE.map((frogX, frogLane) => ({
    frogLane,
    frogX,
    carX,
    scores: [frogLane, (frogLane * 7) % 10] as const,
  })),
);

/** 24 with one car x in every lane, then the 20 wide ones. */
export const LANE_CASES: readonly LaneCase[] = [...SAME_X, ...WIDE];

/** One traced frame, and the state the visible region starts from. */
export interface LaneFrame {
  readonly frame: FrameResult;
  /** Each state register's value as frame line 40 begins. */
  readonly start: Readonly<Record<string, number>>;
}

/** The registers whose value as line 40 begins `compareLaneFrames` holds. */
export const START_REGISTERS = [
  'COLUBK',
  'COLUP0',
  'COLUP1',
  'NUSIZ0',
  'NUSIZ1',
  'GRP0',
  'GRP1',
  'REFP0',
  'REFP1',
  'PF0',
  'PF1',
  'PF2',
  'CTRLPF',
  'VDELP0',
  'VDELP1',
  'ENAM0',
  'ENAM1',
  'ENABL',
  'HMP0',
  'HMP1',
] as const;

const ADDRESS: ReadonlyMap<string, number> = new Map(
  Object.entries(TIA_WRITE_NAMES).map(([code, name]) => [name, Number(code)]),
);

/** The first visible frame line. */
export const LANE_FIRST_VISIBLE = 40;

/**
 * Two traced frames of a case, after two to settle.
 *
 * RAM is written once, by phase A's names, after the settle frames. The ROMs
 * run here move nothing (the reference has no rules, and compiled ones are
 * static builds), so what is written stays put.
 *
 * The starting state is reconstructed as `field-band.ts`'s `traceCase` does it:
 * the TIA's latched registers before the traced frame, with that frame's
 * writes before line 40 applied on top. Registers written only at reset are
 * then included, which one frame's trace alone would miss.
 */
export function runLaneCase(
  rom: Uint8Array,
  symbols: ReadonlyMap<string, number>,
  c: LaneCase,
): readonly LaneFrame[] {
  const machine = new Machine(rom);
  machine.runFrame();
  machine.runFrame();

  const absent = new Set(c.absent ?? []);
  const write = (name: string, value: number) => {
    const address = symbols.get(name);
    if (address === undefined) {
      if (absent.has(name)) return;
      throw new Error(`the ROM has no RAM named ${name}, and the case does not list it as absent`);
    }
    machine.riot.ram[address - 0x80] = value;
  };
  write('frog_x', c.frogX);
  write('frog_lane', c.frogLane);
  for (const [lane, x] of Object.entries(c.carX)) write(`traffic_x_${lane}`, x);
  write('p0_score', c.scores[0]);
  write('p1_score', c.scores[1]);

  const frames: LaneFrame[] = [];
  for (let i = 0; i < 2; i += 1) {
    const latched = Uint8Array.from(machine.tia.registers);
    const frame = machine.runFrame({ trace: true });
    for (const w of frame.writes ?? []) {
      if (w.line < LANE_FIRST_VISIBLE) latched[w.register] = w.value;
    }
    const start: Record<string, number> = {};
    for (const name of START_REGISTERS) start[name] = latched[ADDRESS.get(name) ?? -1] ?? -1;
    frames.push({ frame, start });
  }
  return frames;
}
