/**
 * The long measurements behind `swarm-reference.test.ts`, in our emulator: every position, and
 * not a choice of them. Minutes each, so they are a tool and not a test.
 *
 *   npx tsx tools/swarm-sweep.ts shot|below|survivors|score|blank|play [part of]
 *
 * `part of` runs one of several equal parts, such as `0 4`, for several at once. What each found
 * is in docs/kernel-measurements.md, "The fixed shooter's kernel".
 *
 *   shot       the shot at every x and every y, and again at every y for every height of the swarm
 *   below      the ship at every x, with the shot and the bomb near it and the swarm at its lowest
 *   survivors  every set of survivors in every row, at every x the swarm can have them at
 *   score      the digits at every x
 *   blank      the worst vertical blank and overscan there are
 *   play       games with a random player, held to the rules of the design
 *
 * Every frame is held to `expectedPicture`, pixel by pixel, and to 262 lines.
 */

import {
  bottomOf,
  expectedPicture,
  firstDifference,
  NONE,
  type PictureOptions,
  SHIP_LINE,
  START,
  SwarmMachine,
  type SwarmState,
  swarmRom,
} from '../packages/emulator/test/support/swarm.ts';
import { SwarmRules } from '../packages/emulator/test/support/swarm-rules.ts';

const [what = '', part = '0', of = '1'] = process.argv.slice(2);

let seed = 20270102;
/** From 0 to n - 1, the same on every run. */
const random = (n: number) => {
  seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
  return (seed >> 8) % n;
};
const X = { first: 12, count: 127 };
const anyX = () => X.first + random(X.count);

/** Every height a swarm can be drawn at with this row its lowest: the last one has landed. */
function heights(row: number): number[] {
  const found: number[] = [];
  for (let y = 8; ; y += 8) {
    found.push(y);
    if (SHIP_LINE - (y + 14 * row + 8) < 20) return found;
  }
}
/** Rows alive down to this one, the others any. */
const down = (row: number): SwarmState['alive'] => {
  const rows = [0, 1, 2, 3].map((r) => (r < row ? random(64) : r === row ? 1 + random(63) : 0));
  return [rows[0] ?? 0, rows[1] ?? 0, rows[2] ?? 0, rows[3] ?? 0];
};
const bombAt = (state: SwarmState) => {
  const bottom = bottomOf(state);
  return bottom + random(165 - bottom);
};

function* shot(): Generator<SwarmState> {
  for (let x = 0; x < X.count; x += 1) {
    for (let y = 0; y <= 156; y += 1) {
      const state = { ...START, swarmX: 8 + random(47), shipX: 8 + random(127) };
      yield { ...state, shotX: X.first + x, shotY: y, bombX: anyX(), bombY: bombAt(state) };
    }
  }
  for (const row of [0, 1, 2, 3]) {
    for (const swarmY of heights(row)) {
      for (let y = 0; y <= 156; y += 1) {
        const state = { ...START, swarmY, alive: down(row), swarmX: 8 + random(47) };
        yield { ...state, shotX: anyX(), shotY: y, bombX: anyX(), bombY: bombAt(state) };
      }
    }
  }
}

function* below(): Generator<SwarmState> {
  for (const row of [0, 1, 2, 3]) {
    const last = heights(row).slice(-1)[0] ?? 8;
    for (let shipX = 8; shipX <= 134; shipX += 1) {
      for (let offset = -4; offset < 12; offset += 1) {
        const state = { ...START, swarmY: last, alive: down(row), swarmX: 8 + random(47), shipX };
        const bottom = bottomOf(state);
        yield {
          ...state,
          shotX: anyX(),
          shotY: Math.min(156, bottom + offset),
          bombX: anyX(),
          bombY: bottom + ((offset + 4) % 17),
        };
      }
    }
  }
}

function* survivors(): Generator<SwarmState> {
  for (let swarmX = -72; swarmX <= 134; swarmX += 1) {
    const legal = [0, 1, 2, 3, 4, 5].reduce((bits, column) => {
      const x = swarmX + 16 * column;
      return x >= 8 && x <= 134 ? bits | (1 << column) : bits;
    }, 0);
    for (let set = 0; set < 64; set += 1) {
      const row = (r: number) => (set + 17 * r) % 64;
      const alive = [row(0), row(1), row(2), row(3)] as const;
      if (alive.some((columns) => (columns & ~legal) !== 0)) {
        // The rows that cannot be, emptied: each row still has every set it can.
        const [a, b, c, d] = alive.map((columns) => ((columns & ~legal) === 0 ? columns : 0));
        if (!a && !b && !c && !d) continue;
        yield { ...START, swarmX, alive: [a ?? 0, b ?? 0, c ?? 0, d ?? 0] };
      } else yield { ...START, swarmX, alive, shotX: anyX(), shotY: random(157) };
    }
  }
}

function sweep(states: Iterable<SwarmState>, machine: SwarmMachine, options?: PictureOptions) {
  let index = 0;
  let frames = 0;
  let wrong = 0;
  for (const state of states) {
    const mine = index % Number(of) === Number(part);
    index += 1;
    if (!mine) continue;
    frames += 1;
    const { frame, picture } = machine.show(state);
    const difference = firstDifference(picture, expectedPicture(state, options));
    const regions = `${frame.vsyncLines} ${frame.vblankLines} ${frame.visibleLines} ${frame.overscanLines}`;
    if (!difference && regions === '3 37 192 30') continue;
    wrong += 1;
    if (wrong <= 10) console.log(regions, difference, JSON.stringify(state));
  }
  return { frames, wrong };
}

/** The cycles from a line's start to a label. */
const cyclesTo = (machine: SwarmMachine, label: string, line: number) => {
  const at = machine.arrival(label);
  return (at.line - line) * 76 + at.cycle;
};

function blank(): void {
  const machine = new SwarmMachine(swarmRom());
  machine.watch('PlaceThree', 'VblankWait', 'OverscanWait');
  const most = { cycles: 0, line: 0, what: '' };
  const least = { cycles: 1e9 };
  // Every set of columns, in so many rows, about to drop on a frame that fires and drops a bomb.
  for (let columns = 1; columns < 64; columns += 1) {
    for (const rows of [1, 2, 4, 8, 3, 5, 9, 15]) {
      for (const direction of [2, -2]) {
        for (let byte = 1; byte < 256; byte += 7) {
          const alive = [0, 1, 2, 3].map((r) => ((rows >> r) & 1 ? columns : 0));
          const lowest = columns & -columns;
          const swarmX =
            direction < 0 ? 8 - 16 * Math.log2(lowest) : 134 - 16 * Math.floor(Math.log2(columns));
          const [a = 0, b = 0, c = 0, d = 0] = alive;
          machine.stage({ ...START, swarmX, alive: [a, b, c, d], lives: 0 }, 0);
          machine.write('march_dir', direction);
          machine.write('march_count', 31);
          machine.write('march_every', 32);
          machine.write('bomb_count', 31);
          machine.write('button', 0x80);
          machine.write('random', byte);
          const { frame } = machine.frame({ fire0: true, swcha: 0xbf });
          if (frame.scanlines !== 262) throw new Error(`${frame.scanlines} lines`);
          const cycles = cyclesTo(machine, 'PlaceThree', 3);
          least.cycles = Math.min(least.cycles, cycles);
          if (cycles <= most.cycles) continue;
          most.cycles = cycles;
          most.line = machine.arrival('VblankWait').line - 3;
          most.what = `columns ${columns.toString(2)}, rows ${rows.toString(2)}, ${direction}, $${byte.toString(16)}`;
        }
      }
    }
  }
  console.log('vertical blank, of 37 lines:', most, 'the least of these', least);

  // Overscan: the last raider and the ship hit in one frame.
  let overscan = 0;
  for (const row of [0, 1, 2, 3]) {
    for (const column of [0, 5]) {
      const alive = [0, 1, 2, 3].map((r) => (r === row ? 1 << column : 0));
      const [a = 0, b = 0, c = 0, d = 0] = alive;
      const state = { ...START, alive: [a, b, c, d] as const };
      machine.stage(
        {
          ...state,
          shotX: state.swarmX + 16 * column + 4,
          shotY: state.swarmY + 14 * row + 2,
          bombX: state.shipX + 4,
          bombY: 160,
        },
        0,
      );
      machine.write('march_count', 0);
      const { frame } = machine.frame();
      if (frame.scanlines !== 262) throw new Error(`${frame.scanlines} lines`);
      if (machine.read('lives') !== 2 || machine.read('living') !== 24) throw new Error('no hit');
      overscan = Math.max(overscan, cyclesTo(machine, 'OverscanWait', 232));
    }
  }
  console.log('overscan, of 30 lines:', overscan, 'cycles');
}

function play(): void {
  for (let game = Number(part); game < 64; game += Number(of)) {
    seed = game + 1;
    const machine = new SwarmMachine(swarmRom());
    const rules = new SwarmRules();
    machine.watch('PlaceThree', 'OverscanWait');
    const most = { blank: 0, overscan: 0 };
    let stick: -1 | 0 | 1 = 0;
    let fire = false;
    let ends = 0;
    for (let frame = 0; frame < 6000; frame += 1) {
      if (random(20) === 0) stick = ([-1, 0, 1] as const)[random(3)] ?? 0;
      if (random(3) === 0) fire = !fire;
      const wanted = rules.before({ stick, fire });
      const swcha = stick === 1 ? 0x7f : stick === -1 ? 0xbf : 0xff;
      const shown = machine.frame({ swcha, fire0: fire });
      const where = `game ${game}, frame ${frame}`;
      if (shown.frame.scanlines !== 262) throw new Error(`${where}: ${shown.frame.scanlines}`);
      const state = JSON.stringify(shown.drawn);
      if (state !== JSON.stringify({ ...START, ...wanted })) {
        throw new Error(`${where}: ${state}, and not ${JSON.stringify(wanted)}`);
      }
      const difference = rules.over
        ? null
        : firstDifference(shown.picture, expectedPicture(wanted));
      if (difference) throw new Error(`${where}: ${difference}`);
      most.blank = Math.max(most.blank, cyclesTo(machine, 'PlaceThree', 3));
      most.overscan = Math.max(most.overscan, cyclesTo(machine, 'OverscanWait', 232));
      const playing = !rules.over;
      rules.after();
      if (playing && rules.over) ends += 1;
    }
    console.log(`game ${game}: ${ends} ends, ${JSON.stringify(most)}`);
  }
}

if (what === 'shot') console.log(sweep(shot(), new SwarmMachine(swarmRom())));
else if (what === 'below') console.log(sweep(below(), new SwarmMachine(swarmRom())));
else if (what === 'survivors') console.log(sweep(survivors(), new SwarmMachine(swarmRom())));
else if (what === 'score') {
  for (let scoreX = 6 + Number(part); scoreX <= 140; scoreX += Number(of)) {
    const machine = new SwarmMachine(swarmRom({ SCORE_X: scoreX }));
    const state = { ...START, score: scoreX % 100, bombX: scoreX, bombY: NONE };
    const { frame, picture } = machine.show(state);
    const difference = firstDifference(picture, expectedPicture(state, { scoreX }));
    if (difference || frame.scanlines !== 262) console.log(scoreX, frame.scanlines, difference);
  }
  console.log('every score from x 6 to 140');
} else if (what === 'blank') blank();
else if (what === 'play') play();
else throw new Error('usage: npx tsx tools/swarm-sweep.ts shot|below|survivors|score|blank|play');
