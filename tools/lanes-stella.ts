/**
 * Write lane crossing's phase-B Stella ROMs to build/stella/, for a person to
 * run through scripts/stella-shot.ps1. It does not run Stella.
 *
 *   npx tsx tools/lanes-stella.ts
 *
 * Each ROM is a fixture with constants patched in its source, assembled by OUR
 * assembler. Where DASM is installed (the DASM environment variable, or
 * tools/build-asm.sh's default path), the same patched source is assembled by
 * DASM too and the bytes must match, so Stella runs the bytes our emulator ran.
 *
 * For each ROM it prints what our emulator says beside what Stella should
 * show. Verdicts are whole-screen or band colours and Stella's frame counter,
 * never a sprite column read off a screenshot. Every batch includes
 * collide-ball at x = 0 (red) and x = 2 (black) as its known-positive and
 * known-negative. A capture whose window is not about 1220x949 has failed.
 *
 * The frog's x is always 149 or less: it is placed with PosObjectX, and at 150
 * it would add a line to every frame. For a car at 150 to 159 the frog's x is
 * chosen from the art, so that their lit columns overlap at the car's
 * PREDICTED landing, (x + 3) mod 160. The "-off" twin moves the frog 8 pixels
 * further, where nothing it draws meets the car.
 *
 *   car  lands      frog x  lands     overlap on row 3 ($FF, both)   off: frog x
 *   150  153-160    149     152-159   153-159                       141
 *   153  156-163    0       3-10      3 (the car's wrapped column 7)  8
 *   156  159-166    0       3-10      3-6                            8
 *   159  2-9        0       3-10      3-9                            8
 */

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { assembleSource } from '../packages/assembler/src/index.ts';
import { type FrameResult, Machine, registerName } from '../packages/emulator/src/index.ts';
import { fixtureSource, ROM_SOURCES } from '../packages/emulator/test/support/roms.ts';

interface Variant {
  readonly name: string;
  readonly base: string;
  readonly set?: Readonly<Record<string, number>>;
  readonly edits?: readonly (readonly [string, string])[];
  readonly shouldShow: string;
}

const hit = (car: number, frog: number, extra: Record<string, number> = {}) => ({
  SHOW_HIT: 1,
  FROG_LANE: 1,
  FROG_X: frog,
  CAR_X_1: car,
  ...extra,
});

const VARIANTS: readonly Variant[] = [
  {
    name: 'lanes-reference',
    base: 'lanes',
    shouldShow:
      '262; the two digits on black; two background lines and one black; a black line above ' +
      'each traffic lane only; lane 4 (green verge) meeting lane 3 with no black line; lane 7 ' +
      'about half the others; the start one line taller',
  },
  { name: 'lanes-hit', base: 'lanes', set: hit(40, 40), shouldShow: '262, HUD red' },
  {
    name: 'lanes-near',
    base: 'lanes',
    set: hit(40, 40, { FROG_LANE: 2, CAR_X_2: 100 }),
    shouldShow: '262, HUD black',
  },
  { name: 'lanes-x150', base: 'lanes', set: hit(150, 149), shouldShow: '262, HUD red' },
  { name: 'lanes-x150-off', base: 'lanes', set: hit(150, 141), shouldShow: '262, HUD black' },
  { name: 'lanes-x153', base: 'lanes', set: hit(153, 0), shouldShow: '262, HUD red' },
  { name: 'lanes-x153-off', base: 'lanes', set: hit(153, 8), shouldShow: '262, HUD black' },
  { name: 'lanes-x156', base: 'lanes', set: hit(156, 0), shouldShow: '262, HUD red' },
  { name: 'lanes-x156-off', base: 'lanes', set: hit(156, 8), shouldShow: '262, HUD black' },
  { name: 'lanes-x159', base: 'lanes', set: hit(159, 0), shouldShow: '262, HUD red' },
  { name: 'lanes-x159-off', base: 'lanes', set: hit(159, 8), shouldShow: '262, HUD black' },
  {
    name: 'lanes-copies',
    base: 'lanes',
    set: { CAR_X_2: 150, CAR_X_3: 150, CAR_X_6: 150, CAR_X_8: 150 },
    shouldShow: '262; a car at both edges in lanes 2, 3, 6 and 8',
  },
  {
    name: 'lanes-no-hud',
    base: 'lanes-no-hud',
    shouldShow:
      '262; no digits; ONE black line at the top, then grass (lane 0, 18 lines); a black line ' +
      'above each traffic lane only; lane 4 (green verge) meeting lane 3 with no black line; ' +
      'lane 7 about half the others; the start at the bottom a third taller than a lane',
  },
  {
    name: 'lanes-no-hud-white',
    base: 'lanes-no-hud',
    set: { BACKGROUND: 0x0e },
    shouldShow: '262; ONE white line at the top, then grass: the entry line is the background',
  },
  {
    name: 'lanes-no-hud-hit',
    base: 'lanes-no-hud',
    set: hit(40, 40),
    shouldShow: '262, top line red',
  },
  {
    name: 'lanes-no-hud-near',
    base: 'lanes-no-hud',
    set: hit(40, 40, { FROG_LANE: 2, CAR_X_2: 100 }),
    shouldShow: '262, top line black',
  },
  {
    name: 'lane-position-150',
    base: 'lane-position',
    set: { CAR_X: 150 },
    shouldShow: '262 (the control for posobjectx-150)',
  },
  {
    name: 'posobjectx-150',
    base: 'lane-position',
    set: { CAR_X: 150 },
    edits: [['    jsr PosLaneX ', '    ldx #1\n    jsr PosObjectX ']],
    shouldShow: '263 (known-positive)',
  },
  { name: 'collide-ball-x0', base: 'collide-ball', set: { BL_X: 0 }, shouldShow: 'red' },
  { name: 'collide-ball-x2', base: 'collide-ball', set: { BL_X: 2 }, shouldShow: 'black' },
];

function patched(variant: Variant): string {
  let source = fixtureSource(variant.base);
  for (const [name, value] of Object.entries(variant.set ?? {})) {
    if (name === 'FROG_X' && value > 149) throw new Error(`${variant.name}: frog at ${value}`);
    const line = new RegExp(`^${name}(\\s*)=\\s*\\S+`, 'gm');
    const count = (source.match(line) ?? []).length;
    if (count !== 1) throw new Error(`${variant.name}: ${count} definitions of ${name}`);
    source = source.replace(line, `${name}$1= ${value}`);
  }
  for (const [from, to] of variant.edits ?? []) {
    if (source.split(from).length !== 2) throw new Error(`${variant.name}: "${from}" not once`);
    source = source.replace(from, to);
  }
  return source;
}

/** The background the first visible line starts with, carried across frames. */
function firstLineBackground(frames: readonly FrameResult[]): number | undefined {
  let colubk: number | undefined;
  for (const [i, frame] of frames.entries()) {
    const first = frame.vsyncLines + frame.vblankLines;
    for (const w of frame.writes ?? []) {
      const before = w.line < first || (w.line === first && w.pixel < 0);
      if (registerName(w.register) !== 'COLUBK') continue;
      if (i === frames.length - 1 && !before) break;
      colubk = w.value;
    }
  }
  return colubk;
}

function dasmBytes(name: string, source: string): Uint8Array | null {
  const dasm = process.env.DASM ?? 'C:/Users/gabpa/tools/dasm/dasm.exe';
  if (!existsSync(dasm)) return null;
  const asm = `build/stella/${name}.asm`;
  writeFileSync(asm, source);
  const out = `build/stella/${name}.dasm.bin`;
  execFileSync(dasm, [asm, '-Ikernels/include', '-f3', '-v0', `-o${out}`], { stdio: 'ignore' });
  return new Uint8Array(readFileSync(out));
}

mkdirSync('build/stella', { recursive: true });
const colour = (c: number | undefined) =>
  c === undefined ? '?' : c === 0 ? 'black' : c === 0x44 ? 'red' : `$${c.toString(16)}`;

for (const variant of VARIANTS) {
  const source = patched(variant);
  const path = ROM_SOURCES[variant.base];
  if (!path) throw new Error(`unknown base ${variant.base}`);
  const { rom } = assembleSource(source, path, { includeDirs: ['kernels/include'] });
  writeFileSync(`build/stella/${variant.name}.bin`, rom);

  const machine = new Machine(rom);
  for (let i = 0; i < 4; i += 1) machine.runFrame();
  const frames = [machine.runFrame({ trace: true }), machine.runFrame({ trace: true })];
  const lines = frames.map((f) => f.scanlines).join('/');

  const dasm = dasmBytes(variant.name, source);
  const parity =
    dasm === null
      ? 'DASM absent'
      : dasm.length === rom.length && dasm.every((b, i) => b === rom[i])
        ? 'DASM identical'
        : 'DASM DIFFERS';

  console.log(
    `${variant.name.padEnd(18)} ours: ${lines} lines, top ${colour(firstLineBackground(frames)).padEnd(6)}` +
      ` ${parity.padEnd(15)} should show: ${variant.shouldShow}`,
  );
}
