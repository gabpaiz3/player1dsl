import { fileURLToPath } from 'node:url';
import { assembleSource } from '@player1dsl/assembler';
import { type FrameResult, Machine, Present } from '../../src/index.ts';
import { fixtureSource, ROM_SOURCES } from './roms.ts';

/**
 * `examples/space-swarm/reference/swarm.asm`, staged and read, and the picture the design says it
 * has to draw.
 *
 * `expectedPicture` is written from the design and the ROM's header, and never from the kernel: it
 * knows rows, lines and pixels, and nothing of cycles. The same picture is held to our emulator by
 * `swarm-reference.test.ts` and to Stella's stills by `tools/swarm-stella.ts`.
 */

const root = fileURLToPath(new URL('../../../..', import.meta.url));

export const WIDTH = 160;
/** The picture's lines, and the first of them in the frame. */
export const LINES = 192;
export const FIRST_LINE = 40;
/** Where the swarm's space begins in the picture, and how many lines it has. */
export const SPACE = 12;
export const SPACE_LINES = 168;
export const SHIP_LINE = 160;
/** The line of a shot or a bomb that is not there. */
export const NONE = 200;
/** `over`: no rule runs, and the state in RAM is drawn as it stands. */
export const HOLD = 0x80;

export interface SwarmState {
  /** The first column's authored x, living or not: -72 to 134. */
  readonly swarmX: number;
  /** The first row's line in the space. */
  readonly swarmY: number;
  /** Each row's living raiders, bit 0 the first column. */
  readonly alive: readonly [number, number, number, number];
  readonly shipX: number;
  readonly shotX: number;
  readonly shotY: number;
  readonly bombX: number;
  readonly bombY: number;
  readonly lives: number;
  /** 0 to 99. */
  readonly score: number;
  /** The ship is drawn as its blast, and orange. */
  readonly blast?: boolean;
  /**
   * The barriers, in `swarm-barriers.asm` only: four rows from the top down, and in each the blocks of
   * every barrier from the left, as four bits with the leftmost block highest.
   */
  readonly barriers?: readonly (readonly number[])[];
}

/** What a game starts from, with nothing in the air. */
export const START: SwarmState = {
  swarmX: 31,
  swarmY: 8,
  alive: [63, 63, 63, 63],
  shipX: 76,
  shotX: 76,
  shotY: NONE,
  bombX: 76,
  bombY: NONE,
  lives: 3,
  score: 0,
};

/** The lowest living row, or the first when there is none, and the first line below it. */
export function lowestRow(state: Pick<SwarmState, 'alive'>): number {
  return Math.max(0, ...state.alive.map((row, i) => (row === 0 ? 0 : i)));
}
export const bottomOf = (state: Pick<SwarmState, 'alive' | 'swarmY'>): number =>
  state.swarmY + 14 * lowestRow(state) + 8;

// --- The barriers ------------------------------------------------------------------------------
/** The first of their 8 lines, and the first pixel of each, for one, two, three and four of them. */
export const BARRIER_LINE = 148;
export const BARRIER_PIXELS: Readonly<Record<number, readonly number[]>> = {
  1: [72],
  2: [48, 96],
  3: [36, 72, 108],
  4: [24, 56, 88, 120],
};
export const whole = (count: number) => Array.from({ length: 4 }, () => Array(count).fill(15));
/** How many rows of blocks the ship's placing takes, for the first line below the swarm. */
export const trampledRows = (bottom: number): number =>
  Math.max(0, Math.ceil((bottom + 4 - BARRIER_LINE) / 2));
/** The pixels of a row of blocks that are lit, as the first pixel of each block. */
export const blockPixels = (row: readonly number[]): number[] =>
  row.flatMap((blocks, i) =>
    [0, 1, 2, 3]
      .filter((column) => (blocks & (8 >> column)) !== 0)
      .map((column) => (BARRIER_PIXELS[row.length]?.[i] ?? Number.NaN) + 4 * column),
  );

// --- The art, as it is drawn: top row first. Ours, and typed here a second time on purpose. ---
const art = (rows: string): number[] =>
  rows
    .trim()
    .split(/\s+/)
    .map((row) => Number.parseInt(row.replaceAll('X', '1').replaceAll('.', '0'), 2));
const MOTH = art('X......X X..XX..X X.XXXX.X XXXXXXXX XX.XX.XX .XX..XX. .X.....X ........');
const CRAB = art('XX.....X X......X .XXXXXX. XX.XX.XX XXXXXXXX .XXXXXX. .X....X. ..XX..XX');
const BEETLE = art('..X..X.. .XXXXXX. XXX.XXXX XXX.XXXX .XXXXXX. X.X..X.X ........ ........');
export const CANNON = art(
  '...XX... ...XX... ...XX... ..XXXX.. .XXXXXX. XX.XXXXX XXXXXXXX XXXXXXXX',
);
/** What a ship is drawn as while the game stands still after it was hit. */
const BLAST = art('.X..X..X X..X..X. ..XXXX.. .XXX.XXX XXX.XXX. ..XXXX.. X..XX..X .X....X.');
export const ROWS = [
  { rows: MOTH, colour: 0x46 },
  { rows: CRAB, colour: 0x1e },
  { rows: CRAB, colour: 0xc8 },
  { rows: BEETLE, colour: 0x86 },
] as const;
const WHITE = 0x0e;
const ORANGE = 0x38;
const BARRIERS = 0xc8;
/** The ten digits as the compiler's font has them, one byte a line. */
const DIGITS = [
  '3c6666666666663c',
  '183818181818187e',
  '3c66060c1830607e',
  '3c66061c0606663c',
  '0c1c3c6c7e0c0c0c',
  '7e60607c0606663c',
  '3c66607c6666663c',
  '7e060c1830303030',
  '3c66663c6666663c',
  '3c66663e0606663c',
].map((digit) => Array.from(Buffer.from(digit, 'hex')));
const LIVES_X = 60;

export interface PictureOptions {
  readonly scoreX?: number;
  /** The ROM's `Ball`, 256 entries: is the shot, or the bomb, on so many lines below its first? */
  readonly ball?: (index: number) => boolean;
  /** The game is over, and the band of lives is red. */
  readonly over?: boolean;
}

/** The 192 lines by 160 pixels the design asks for, as colour registers' values. */
export function expectedPicture(
  state: SwarmState,
  { scoreX = 72, ball = (index) => index < 4, over = false }: PictureOptions = {},
): Uint8Array {
  const picture = new Uint8Array(WIDTH * LINES);
  if (over) picture.fill(0x46, 0, WIDTH * SPACE);
  const put = (line: number, pixel: number, colour: number) => {
    if (pixel < 0 || pixel >= WIDTH) throw new Error(`pixel ${pixel} on line ${line}`);
    picture[line * WIDTH + pixel] = colour;
  };
  const sprite = (top: number, x: number, rows: readonly number[], colour: number) => {
    for (const [i, bits] of rows.entries()) {
      for (let column = 0; column < 8; column += 1) {
        if ((bits & (0x80 >> column)) !== 0) put(top + i, x + 3 + column, colour);
      }
    }
  };
  // A shot or a bomb, in the lines of the space it can be on.
  const block = (from: number, to: number, y: number, x: number, colour: number) => {
    for (let line = from; line < to; line += 1) {
      if (!ball((line - y) & 0xff)) continue;
      put(SPACE + line, x + 2, colour);
      put(SPACE + line, x + 3, colour);
    }
  };

  for (let i = 0; i < state.lives; i += 1) sprite(2, LIVES_X + 16 * i, CANNON, WHITE);
  // The playfield and the ball have one colour register, so the shot is in theirs on their lines.
  const beside = state.barriers ? BARRIER_LINE : SPACE_LINES;
  for (const [r, row] of (state.barriers ?? []).entries()) {
    if (r < trampledRows(bottomOf(state))) continue;
    for (const pixel of blockPixels(row)) {
      for (let i = 0; i < 8; i += 1) {
        put(SPACE + BARRIER_LINE + 2 * r + (i >> 2), pixel + (i & 3), BARRIERS);
      }
    }
  }
  // Back to front: the shot, then the bomb, then every sprite over both.
  block(0, Math.min(SHIP_LINE, beside), state.shotY, state.shotX, WHITE);
  const drawn = BARRIER_LINE + 2 * trampledRows(bottomOf(state));
  if (state.barriers) {
    block(beside, drawn, state.shotY, state.shotX, WHITE);
    block(drawn, beside + 8, state.shotY, state.shotX, BARRIERS);
    block(beside + 8, SHIP_LINE, state.shotY, state.shotX, WHITE);
  }
  block(bottomOf(state), SPACE_LINES, state.bombY, state.bombX, ORANGE);
  for (const [r, row] of state.alive.entries()) {
    const { rows, colour } = ROWS[r] ?? ROWS[0];
    for (let column = 0; column < 6; column += 1) {
      if ((row & (1 << column)) === 0) continue;
      sprite(SPACE + state.swarmY + 14 * r, state.swarmX + 16 * column, rows, colour);
    }
  }
  const ship = state.blast ? ([BLAST, ORANGE] as const) : ([CANNON, WHITE] as const);
  sprite(SPACE + SHIP_LINE, state.shipX, ship[0], ship[1]);
  const band = SPACE + SPACE_LINES + 2;
  sprite(band, scoreX, DIGITS[Math.floor(state.score / 10)] ?? [], WHITE);
  sprite(band, scoreX + 8, DIGITS[state.score % 10] ?? [], WHITE);
  return picture;
}

// --- The ROM -----------------------------------------------------------------------------------

export type Edit = readonly [from: string, to: string];

export interface SwarmRom {
  readonly rom: Uint8Array;
  readonly symbols: ReadonlyMap<string, number>;
}

/**
 * For a score at x 0 to 5: the wait is one turn and 3 cycles, so RESP0 ends on cycle 24 and not 26.
 * Then the digits' moves are 6 less to the left than the ROM's own sum has them.
 */
export const LEFT_DIGITS: readonly Edit[] = [
  ['    ldy #SCORE_TURNS+2 ', '    ldy #1 '],
  [
    '    sta RESP0               ; 26 + 5 * SCORE_TURNS',
    '    bit $80\n    sta RESP0               ; 24',
  ],
  ['SCORE_LEFT   = 15 + (15 * SCORE_TURNS)', 'SCORE_LEFT   = 9'],
];

/** The ROM with equates set and with text replaced. Each must be there exactly once. */
export function swarmSource(
  set: Readonly<Record<string, number | string>> = {},
  edits: readonly Edit[] = [],
  base: 'swarm' | 'swarm-barriers' = 'swarm',
): string {
  let source = fixtureSource(base);
  for (const [name, value] of Object.entries(set)) {
    const line = new RegExp(`^${name}(\\s*)=\\s*\\S+`, 'gm');
    const count = (source.match(line) ?? []).length;
    if (count !== 1) throw new Error(`${count} definitions of ${name}`);
    source = source.replace(line, `${name}$1= ${value}`);
  }
  for (const [from, to] of edits) {
    const count = source.split(from).length - 1;
    if (count !== 1) throw new Error(`${count} of ${JSON.stringify(from)}`);
    source = source.replace(from, to);
  }
  return source;
}

export function swarmRom(
  set: Readonly<Record<string, number | string>> = {},
  edits: readonly Edit[] = [],
  base: 'swarm' | 'swarm-barriers' = 'swarm',
): SwarmRom {
  return assembleSource(swarmSource(set, edits, base), ROM_SOURCES[base] ?? '', {
    includeDirs: [`${root}/kernels/include`],
  });
}

/**
 * Where a column of 4 pixels is in a row's four bytes, which the kernel stores in PF1, PF2, THIRD
 * and FOURTH: the byte, and the bit. From the TIA's playfield: PF1 runs from bit 7 down, PF2 from
 * bit 0 up and PF0 from bit 4 up. The right half repeats that with 3 and 1 barriers, and mirrors it
 * with 4 and 2.
 */
function playfieldBit(column: number, count: number): readonly [byte: number, bit: number] {
  if (column >= 4 && column < 12) return [0, 0x80 >> (column - 4)];
  if (column >= 12 && column < 20) return [1, 1 << (column - 12)];
  if (count % 2 === 0) {
    if (column >= 20 && column < 28) return [3, 0x80 >> (column - 20)];
    if (column >= 28 && column < 36) return [2, 1 << (column - 28)];
  } else {
    if (column >= 20 && column < 24) return [2, 0x10 << (column - 20)];
    if (column >= 24 && column < 32) return [3, 0x80 >> (column - 24)];
  }
  return [0, 0];
}

/** The barriers as the ROM has them in RAM: 16 bytes. */
export function barrierBytes(barriers: readonly (readonly number[])[]): number[] {
  return barriers.flatMap((row) => {
    const bytes = [0, 0, 0, 0];
    for (const pixel of blockPixels(row)) {
      const [byte, bit] = playfieldBit(pixel / 4, row.length);
      bytes[byte] = (bytes[byte] ?? 0) | bit;
    }
    return bytes;
  });
}
function blocksOf(bytes: readonly number[], count: number): number[][] {
  return [0, 1, 2, 3].map((row) =>
    (BARRIER_PIXELS[count] ?? []).map((first) =>
      [0, 1, 2, 3].reduce((blocks, i) => {
        const [byte, bit] = playfieldBit(first / 4 + i, count);
        return ((bytes[row * 4 + byte] ?? 0) & bit) !== 0 ? blocks | (8 >> i) : blocks;
      }, 0),
    ),
  );
}

/**
 * `swarm-barriers.asm` with so many barriers: the file is for four, and the others are patches.
 * `blocks` is what a wave starts with.
 */
export function barriersRom(
  count: number,
  set: Readonly<Record<string, number | string>> = {},
  edits: readonly Edit[] = [],
  blocks: readonly (readonly number[])[] = whole(count),
): SwarmRom {
  const columns = Array.from({ length: 40 }, (_, column) => playfieldBit(column, count));
  const rows = (bytes: readonly number[], across: number) =>
    Array.from(
      { length: bytes.length / across },
      (_, i) => `    .byte ${bytes.slice(i * across, (i + 1) * across).join(',')}\n`,
    ).join('');
  const tables =
    `Whole\n${rows(barrierBytes(blocks), 4)}` +
    `BlockByte\n${rows(
      columns.map(([byte]) => byte),
      8,
    )}` +
    `BlockBit\n${rows(
      columns.map(([, bit]) => bit),
      8,
    )}LinesAbove\n`;
  const source = fixtureSource('swarm-barriers');
  const old = source.slice(source.indexOf('\nWhole\n') + 1, source.indexOf('LinesAbove\n') + 11);
  const mirrored = count % 2 === 0;
  return swarmRom(
    {
      REFLECT: mirrored ? 1 : 0,
      THIRD: mirrored ? 'PF1' : 'PF0',
      FOURTH: mirrored ? 'PF2' : 'PF1',
      CLEAR1: mirrored ? 'PF0' : 'PF2',
      CLEAR2: 'PF0',
      ...set,
    },
    [[old, tables], ...edits],
    'swarm-barriers',
  );
}

const bcd = (score: number) => Math.floor(score / 10) * 16 + (score % 10);
const living = (state: SwarmState) =>
  state.alive.reduce((sum, row) => sum + row.toString(2).replaceAll('0', '').length, 0);

/** The equates that make a ROM which shows one state and nothing else. */
export function staged(state: SwarmState): Record<string, number | string> {
  return {
    SWARM_X: state.swarmX & 0xff,
    SWARM_Y: state.swarmY,
    ALIVE_0: state.alive[0],
    ALIVE_1: state.alive[1],
    ALIVE_2: state.alive[2],
    ALIVE_3: state.alive[3],
    LIVING: living(state),
    SHIP_X: state.shipX,
    SHOT_X: state.shotX,
    SHOT_Y: state.shotY,
    BOMB_X: state.bombX,
    BOMB_Y: state.bombY,
    LIVES: state.lives,
    SCORE: bcd(state.score),
    OVER: HOLD,
    ...(state.blast ? { SHIP_ART: 'Blast', SHIP_COLOUR: ORANGE } : {}),
  };
}

export interface Shown {
  readonly frame: FrameResult;
  /** As `expectedPicture`, from the emulator. */
  readonly picture: Uint8Array;
  /** The state as the picture began, after the rules that run before it. */
  readonly drawn: SwarmState;
}

/** Where the beam was when the program got to a label: the frame's line, and the cycle on it. */
export interface Arrival {
  readonly line: number;
  readonly cycle: number;
}

/** One game's machine, its RAM by name, and its picture. */
export class SwarmMachine {
  readonly machine: Machine;
  private picture = new Uint8Array(WIDTH * LINES);
  private firstLine = 0;
  private drawn: SwarmState = START;
  /** By address: the first time each watched label was got to in the last frame. */
  private readonly watched = new Map<number, Arrival | null>();

  constructor(
    readonly rom: SwarmRom,
    /** How many barriers the ROM has: 0 for `swarm.asm`. */
    readonly barriers = 0,
  ) {
    this.machine = new Machine(rom.rom);
    const { tia } = this.machine;
    const { objects, registers } = tia;
    const ask = objects.presenceAt.bind(objects);
    objects.presenceAt = (pixel) => {
      const mask = ask(pixel);
      const at = (tia.scanline - this.firstLine - FIRST_LINE) * WIDTH + pixel;
      if (!tia.vblank && !tia.vsync && at >= 0 && at < this.picture.length) {
        // The order Stella draws in, measured for `look-screen.ts`.
        const register =
          (mask & (Present.P0 | Present.M0)) !== 0
            ? 0x06
            : (mask & (Present.P1 | Present.M1)) !== 0
              ? 0x07
              : mask !== 0
                ? 0x08
                : 0x09;
        this.picture[at] = (registers[register] ?? 0) & 0xfe;
      }
      return mask;
    };
    const write = tia.write.bind(tia);
    tia.write = (address, value) => {
      if ((address & 0x3f) === 0x01 && value === 0) this.drawn = this.state();
      write(address, value);
    };
    const { cpu } = this.machine;
    const step = cpu.step.bind(cpu);
    cpu.step = () => {
      if (this.watched.get(cpu.pc) === null) {
        this.watched.set(cpu.pc, {
          line: tia.scanline - this.firstLine,
          cycle: tia.colorClock / 3,
        });
      }
      return step();
    };
    this.machine.runFrame(); // power-on
  }

  /** Remember, from the next frame on, when the program gets to a label. */
  watch(...labels: readonly string[]): void {
    for (const label of labels) this.watched.set(this.address(label), null);
  }

  arrival(label: string): Arrival {
    const found = this.watched.get(this.address(label));
    if (!found) throw new Error(`the last frame did not get to ${label}`);
    return found;
  }

  address(name: string): number {
    const found = this.rom.symbols.get(name);
    if (found === undefined) throw new Error(`the ROM has no ${name}`);
    return found;
  }

  read(name: string, offset = 0): number {
    return this.machine.riot.ram[this.address(name) + offset - 0x80] ?? 0;
  }

  write(name: string, value: number, offset = 0): void {
    this.machine.riot.ram[this.address(name) + offset - 0x80] = value & 0xff;
  }

  /** Put a state in RAM, held unless `over` is given. Called between frames. */
  stage(state: SwarmState, over = HOLD): void {
    this.write('swarm_x', state.swarmX);
    this.write('swarm_y', state.swarmY);
    for (const [r, row] of state.alive.entries()) this.write('alive', row, r);
    this.write('living', living(state));
    this.write('ship_x', state.shipX);
    this.write('shot_x', state.shotX);
    this.write('shot_y', state.shotY);
    this.write('bomb_x', state.bombX);
    this.write('bomb_y', state.bombY);
    this.write('lives', state.lives);
    this.write('score', bcd(state.score));
    this.write('over', over);
    this.write('ship_art', this.address(state.blast ? 'Blast' : 'Cannon') & 0xff);
    this.write('ship_colour', state.blast ? ORANGE : WHITE);
    if (this.barriers === 0) return;
    for (const [i, byte] of barrierBytes(state.barriers ?? whole(this.barriers)).entries()) {
      this.write('barriers', byte, i);
    }
  }

  /** The state in RAM, as `stage` takes it. */
  state(): SwarmState {
    const x = this.read('swarm_x');
    const score = this.read('score');
    return {
      swarmX: x > 134 ? x - 256 : x,
      swarmY: this.read('swarm_y'),
      alive: [
        this.read('alive', 0),
        this.read('alive', 1),
        this.read('alive', 2),
        this.read('alive', 3),
      ],
      shipX: this.read('ship_x'),
      shotX: this.read('shot_x'),
      shotY: this.read('shot_y'),
      bombX: this.read('bomb_x'),
      bombY: this.read('bomb_y'),
      lives: this.read('lives'),
      score: (score >> 4) * 10 + (score & 15),
      ...(this.barriers === 0
        ? {}
        : {
            barriers: blocksOf(
              Array.from({ length: 16 }, (_, i) => this.read('barriers', i)),
              this.barriers,
            ),
          }),
    };
  }

  frame(options: { trace?: boolean; swcha?: number; fire0?: boolean } = {}): Shown {
    this.picture = new Uint8Array(WIDTH * LINES);
    this.firstLine = this.machine.tia.scanline;
    for (const at of this.watched.keys()) this.watched.set(at, null);
    const frame = this.machine.runFrame(options);
    return { frame, picture: this.picture, drawn: this.drawn };
  }

  show(state: SwarmState): Shown {
    this.stage(state);
    return this.frame();
  }
}

/** The first pixel two pictures differ on, in words, or null. */
export function firstDifference(shown: Uint8Array, expected: Uint8Array): string | null {
  const at = shown.findIndex((colour, i) => colour !== expected[i]);
  if (at < 0) return null;
  const line = Math.floor(at / WIDTH);
  const hex = (value: number | undefined) => `$${(value ?? 0).toString(16).padStart(2, '0')}`;
  const where = `line ${line} (${line - SPACE} of the space), pixel ${at % WIDTH}`;
  return `${where}: ${hex(shown[at])}, not ${hex(expected[at])}`;
}
