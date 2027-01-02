/**
 * The long measurements behind `swarm-reference.test.ts`, in our emulator: every position, and
 * not a choice of them. Minutes each, so they are a tool and not a test.
 *
 *   npx tsx tools/swarm-sweep.ts shot|below|survivors|score|blank|play|barriers|hits [part of]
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
 *   barriers   one to four of them, with the shot and the bomb at every x and every y beside them
 *   hits       the block that goes, for every x and y of the shot and the bomb and random blocks
 *
 * Every frame is held to `expectedPicture`, pixel by pixel, and to 262 lines.
 */

import {
  barriersRom,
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

/** A half of the games and of the worst frames are `swarm-barriers.asm`'s, with four. */
const game = (barriers: number) =>
  barriers === 0 ? new SwarmMachine(swarmRom()) : new SwarmMachine(barriersRom(barriers), barriers);

function* barriers(count: number): Generator<SwarmState> {
  for (let x = 0; x < X.count; x += 1) {
    for (let y = 140; y <= 156; y += 1) {
      const row = random(4);
      const tall = heights(row);
      const base = { ...START, alive: down(row), swarmY: tall[random(tall.length)] ?? 8 };
      // The shot at every place, then the bomb, and the other anywhere.
      const states = [
        { shotX: X.first + x, shotY: y, bombX: anyX(), bombY: bombAt(base) },
        { bombX: X.first + x, bombY: Math.max(y + 4, bottomOf(base)), shotX: anyX(), shotY: y },
      ];
      for (const state of states) {
        // The rows that the swarm tramples are gone in the picture, whatever RAM had.
        const blocks = () => Array.from({ length: count }, () => random(16));
        yield {
          ...base,
          ...state,
          swarmX: 8 + random(47),
          shipX: 8 + random(127),
          barriers: [blocks(), blocks(), blocks(), blocks()],
        };
      }
    }
  }
}

function hits(count: number): void {
  const machine = new SwarmMachine(barriersRom(count, { BOMB_SPEED: 3 }), count);
  let frames = 0;
  const gone = { bolt: 0, egg: 0, both: 0, same: 0 };
  for (let x = 0; x < X.count; x += 1) {
    for (let y = 140; y <= 156; y += 1) {
      for (const other of [0, 1, 2, 3]) {
        const blocks = () => Array.from({ length: count }, () => random(16));
        const state = {
          ...START,
          // Both move before the picture. Then they are at y, or beside one another, and the
          // bomb above the ship.
          shotX: X.first + x,
          shotY: y + 4,
          bombX: other < 2 ? Math.min(138, Math.max(12, X.first + x + random(5) - 2)) : anyX(),
          bombY: Math.min(156, y + random(9) - 4) - 3,
          barriers: [blocks(), blocks(), blocks(), blocks()],
        };
        const rules = new SwarmRules(count, 3);
        rules.state = state;
        machine.stage(state, 0);
        machine.write('march_count', 0);
        machine.write('march_every', 16);
        machine.write('bomb_count', 0);
        rules.before({});
        rules.after();
        machine.frame();
        frames += 1;
        const shown = machine.state();
        const wanted = rules.state;
        if (JSON.stringify(shown) !== JSON.stringify(wanted)) {
          throw new Error(
            `${JSON.stringify(state)} gave ${JSON.stringify(shown)}, not ${JSON.stringify(wanted)}`,
          );
        }
        const bolt = wanted.shotY === NONE;
        const egg = wanted.bombY === NONE;
        const before = state.barriers.flat().join(' ');
        const bits = (row: string) =>
          row
            .split(' ')
            .reduce((sum, n) => sum + [1, 2, 4, 8].filter((b) => Number(n) & b).length, 0);
        const lost = bits(before) - bits((wanted.barriers ?? []).flat().join(' '));
        if (lost !== Number(bolt) + Number(egg) && !(bolt && egg && lost === 1)) {
          throw new Error(`${lost} blocks went for ${JSON.stringify(state)}`);
        }
        if (bolt) gone.bolt += 1;
        if (egg) gone.egg += 1;
        if (bolt && egg) gone.both += 1;
        if (bolt && egg && lost === 1) gone.same += 1;
      }
    }
  }
  console.log(`${count} barriers, ${frames} frames:`, gone);
}

function blank(count: number): void {
  const machine = game(count);
  machine.watch('PlaceThree', 'VblankWait', 'OverscanWait');
  const most = { cycles: 0, line: 0, what: '' };
  const least = { cycles: 1e9 };
  const landing = { cycles: 0 };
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
  console.log(`${count} barriers`);
  console.log('vertical blank, of 37 lines:', most, 'the least of these', least);
  // The same on the frame that the swarm lands, and tramples what barriers it reaches.
  for (const row of [0, 1, 2, 3]) {
    for (let byte = 1; byte < 256; byte += 1) {
      const swarmY = (heights(row).slice(-1)[0] ?? 8) - 8;
      const alive = [0, 1, 2, 3].map((r) => (r <= row ? 3 : 0));
      const [a = 0, b = 0, c = 0, d = 0] = alive;
      machine.stage({ ...START, swarmX: 8, swarmY, alive: [a, b, c, d] }, 0);
      machine.write('march_dir', -2);
      machine.write('march_count', 31);
      machine.write('bomb_count', 31);
      machine.write('button', 0x80);
      machine.write('random', byte);
      const { frame } = machine.frame({ fire0: true, swcha: 0xbf });
      if (frame.scanlines !== 262 || machine.read('over') !== 1) throw new Error('did not land');
      landing.cycles = Math.max(landing.cycles, cyclesTo(machine, 'PlaceThree', 3));
    }
  }
  console.log('on a frame that lands:', landing);

  // Overscan: the last raider and the ship hit in one frame. Both move first.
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
          shotY: state.swarmY + 14 * row + 2 + 4,
          bombX: state.shipX + 4,
          bombY: 160 - 2,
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
  console.log('overscan, a raider and the ship hit:', overscan, 'cycles of 30 lines');
  if (count === 0) return;
  // Each block that goes is in the last place looked: its row is the last that is touched, and it
  // is under the right one of the two pixels. With a raider hit as well, or the shot.
  overscan = 0;
  let last = 0;
  for (let first = 0; first < 4; first += 1) {
    for (let y = 145; y <= 155; y += 1) {
      for (let x = 12; x <= 138; x += 1) {
        const state = { ...START, shotX: 138, shotY: NONE, bombX: x, bombY: y - 2 };
        const one = [0, 1, 2, 3].map((r) =>
          Array.from({ length: count }, () => (r === 3 - first ? 15 : 0)),
        );
        machine.stage({ ...state, barriers: one, shotX: x, shotY: y + 4 }, 0);
        machine.write('march_count', 0);
        machine.frame();
        overscan = Math.max(overscan, cyclesTo(machine, 'OverscanWait', 232));
        // The last raider, in the lowest row, and a new wave.
        machine.stage(
          { ...state, barriers: one, alive: [0, 0, 0, 32], shotX: 31 + 84, shotY: 8 + 42 + 2 + 4 },
          0,
        );
        machine.write('march_count', 0);
        machine.frame();
        last = Math.max(last, cyclesTo(machine, 'OverscanWait', 232));
      }
    }
  }
  console.log(
    'overscan, two blocks:',
    overscan,
    '; the last raider, a block and a new wave:',
    last,
  );
}

function play(): void {
  for (let number = Number(part); number < 64; number += Number(of)) {
    seed = number + 1;
    // Without barriers, and with one to four.
    const count = number % 5;
    const machine = game(count);
    const rules = new SwarmRules(count);
    machine.watch('PlaceThree', 'OverscanWait');
    const most = { blank: 0, overscan: 0 };
    let stick: -1 | 0 | 1 = 0;
    let fire = false;
    let ends = 0;
    let waves = 0;
    for (let frame = 0; frame < 6000; frame += 1) {
      if (random(20) === 0) stick = ([-1, 0, 1] as const)[random(3)] ?? 0;
      if (random(3) === 0) fire = !fire;
      if (number % 2 === 1) {
        // Every other player aims, at the living raider nearest to being above the ship.
        const { alive, swarmX, shipX } = rules.state;
        const ways = alive.flatMap((row) =>
          [0, 1, 2, 3, 4, 5]
            .filter((column) => (row & (1 << column)) !== 0)
            .map((column) => swarmX + 16 * column - shipX),
        );
        const way = ways.sort((a, b) => Math.abs(a) - Math.abs(b))[0] ?? 0;
        stick = way < -1 ? -1 : way > 1 ? 1 : 0;
        fire = frame % 2 === 0;
      }
      const wanted = rules.before({ stick, fire });
      const swcha = stick === 1 ? 0x7f : stick === -1 ? 0xbf : 0xff;
      const shown = machine.frame({ swcha, fire0: fire });
      const where = `game ${number}, frame ${frame}`;
      if (shown.frame.scanlines !== 262) throw new Error(`${where}: ${shown.frame.scanlines}`);
      const state = JSON.stringify(shown.drawn);
      if (state !== JSON.stringify({ ...START, ...wanted })) {
        throw new Error(`${where}: ${state}, and not ${JSON.stringify(wanted)}`);
      }
      const difference = firstDifference(
        shown.picture,
        expectedPicture(wanted, { over: rules.over }),
      );
      if (difference) throw new Error(`${where}: ${difference}`);
      most.blank = Math.max(most.blank, cyclesTo(machine, 'PlaceThree', 3));
      most.overscan = Math.max(most.overscan, cyclesTo(machine, 'OverscanWait', 232));
      const playing = !rules.over;
      const fewer = rules.state.alive.join() !== '63,63,63,63';
      rules.after();
      if (playing && rules.over) ends += 1;
      if (fewer && rules.state.alive.join() === '63,63,63,63') waves += 1;
    }
    console.log(
      `game ${number}, ${count} barriers: ${ends} ends, ${waves} waves, ${JSON.stringify(most)}`,
    );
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
} else if (what === 'blank') {
  blank(0);
  blank(4);
} else if (what === 'barriers') {
  for (const count of [1, 2, 3, 4]) {
    console.log(count, sweep(barriers(count), new SwarmMachine(barriersRom(count), count)));
  }
} else if (what === 'hits') {
  for (const count of [1, 2, 3, 4]) hits(count);
} else if (what === 'play') play();
else throw new Error('usage: npx tsx tools/swarm-sweep.ts WHAT [part of]: see the top of the file');
