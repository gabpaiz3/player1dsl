/**
 * Hold `swarm.asm` and `swarm-barriers.asm` of `examples/space-swarm/reference/` to Stella, pixel by pixel. It does not run Stella.
 *
 *   npx tsx tools/swarm-stella.ts write [group]      ROMs, one state each, to build/stella/swarm/
 *   npx tsx tools/swarm-stella.ts compare [group]    the stills beside them
 *
 * Between the two, in PowerShell, one still for each ROM:
 *
 *   foreach ($rom in Get-ChildItem build/stella/swarm/GROUP-*.bin) {
 *     scripts/stella-shot.ps1 -Rom $rom.FullName -Out ($rom.FullName -replace 'bin$','png') `
 *       -Extra '-tia.zoom','3','-tia.correct_aspect','0','-tia.inter','0','-tv.filter','0'
 *   }
 *
 * WHAT A STILL IS HELD TO is the picture the design asks for, drawn by `expectedPicture` from the
 * state alone. Our emulator has no part in it, so the two emulators are two answers to one
 * question. The ROM is the reference with its equates patched, and HOLD set: its kernel is the
 * same bytes at the same addresses.
 *
 * A group called `bad` is ROMs with a fault put in, whose stills MUST differ.
 */

import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import {
  barriersRom,
  type Edit,
  expectedPicture,
  FIRST_LINE,
  LEFT_DIGITS,
  LINES,
  NONE,
  type PictureOptions,
  START,
  type SwarmState,
  staged,
  swarmRom,
  whole,
} from '../packages/emulator/test/support/swarm.ts';
import { STELLA_NTSC } from '../packages/playtest/src/look-palette.ts';
import { FIRST, hex, LAST, readStill, WIDTH } from './stella-still.ts';

interface Still {
  readonly name: string;
  readonly state: SwarmState;
  readonly options?: PictureOptions;
  readonly set?: Readonly<Record<string, number | string>>;
  readonly edits?: readonly Edit[];
  /** A ROM with a fault in it: what its still should show. */
  readonly fault?: string;
}

const bytes = (ball: (index: number) => boolean) =>
  Array.from({ length: 256 }, (_, i) => `    .byte ${ball(i) ? 2 : 0}`).join('\n');
/** The ROM's one table for the shot and the bomb, with other lines on than the first four. */
const table = (ball: (index: number) => boolean): Pick<Still, 'options' | 'edits'> => ({
  options: { ball },
  edits: [['    .byte 2,2,2,2\n    ds 252\n', `${bytes(ball)}\n`]],
});
const ALWAYS = table(() => true);
const EVERY_OTHER = table((index) => (index & 1) === 0);

/** Lowest row r and a height it can stand at, drops and all; 11, 13, 14 and 16 drops land. */
const LOW: readonly { alive: SwarmState['alive']; swarmY: number }[] = [
  { alive: [63, 63, 63, 63], swarmY: 8 + 8 * 11 },
  { alive: [63, 63, 63, 0], swarmY: 8 + 8 * 13 },
  { alive: [63, 63, 0, 0], swarmY: 8 + 8 * 14 },
  { alive: [63, 0, 0, 0], swarmY: 8 + 8 * 16 },
];

/** The shot and the bomb on every line: one still is every y. */
const lines: readonly Still[] = [
  // The shot over the whole space, the bomb over all of it below the swarm, at each edge and
  // between, with the sprites placed early, late and one of each.
  { name: 'left', state: { ...START, swarmX: 8, shipX: 8, shotX: 12, bombX: 12 } },
  { name: 'right', state: { ...START, swarmX: 54, shipX: 134, shotX: 138, bombX: 138 } },
  { name: 'middle', state: { ...START, swarmX: 31, shipX: 76, shotX: 80, bombX: 43 } },
  { name: 'crossed', state: { ...START, swarmX: 54, shipX: 8, shotX: 12, bombX: 138 } },
  ...LOW.map(({ alive, swarmY }, i) => ({
    name: `low-${4 - i}`,
    state: { ...START, alive, swarmY, swarmX: 9 + 15 * i, shipX: 134, shotX: 12, bombX: 77 + i },
  })),
  {
    name: 'one-left',
    state: { ...START, alive: [0, 32, 0, 0] as const, swarmX: -72, shipX: 8, shotX: 12, bombX: 12 },
  },
  {
    name: 'one-right',
    state: { ...START, alive: [0, 1, 0, 0] as const, swarmX: 134, shipX: 134, shotX: 138 },
  },
].flatMap((still) => [
  { ...still, name: `lines-${still.name}-always`, ...ALWAYS },
  // Every other line, from the first and from the second: a store that comes late shows too.
  {
    ...still,
    name: `lines-${still.name}-even`,
    state: { ...still.state, shotY: 0, bombY: 0 },
    ...EVERY_OTHER,
  },
  {
    ...still,
    name: `lines-${still.name}-odd`,
    state: { ...still.state, shotY: 1, bombY: 1 },
    ...EVERY_OTHER,
  },
]);

/**
 * The bomb on the first line below the swarm, where P1 stops being three copies. A copy of M1 32
 * or 64 pixels right of the bomb comes round to the left edge from pixel 96 and from pixel 128.
 */
const GHOSTS = [90, 93, 94, 95, 96, 97, 98, 99, 125, 126, 127, 128, 129, 130, 131];
const first = (bombX: number, alive = 63): SwarmState => ({
  ...START,
  alive: [63, 63, 63, alive],
  bombX,
  bombY: 58,
});
const ghosts: readonly Still[] = GHOSTS.map((x) => ({ name: `first-${x}`, state: first(x) }));

/** ENAM1 on the first line below the swarm, in the blank and not on cycle 27. */
const EARLY: readonly Edit[] = [
  [
    `    lda #ORANGE             ; 18
    sta COLUP1              ; 21
    lda bomb_first          ; 24
    sta ENAM1               ; 27
`,
    `    lda bomb_first
    sta ENAM1               ; 22
    lda #ORANGE
    sta COLUP1              ; 27
`,
  ],
];
const bad: readonly Still[] = [
  ...GHOSTS.map((x) => ({
    name: `bad-early-${x}`,
    state: first(x),
    edits: EARLY,
    fault: 'a second bomb at the left edge, on the first line below the swarm, for some of these',
  })),
  {
    name: 'bad-blink',
    state: { ...START, shotX: 12 },
    options: ALWAYS.options ?? {},
    edits: [
      ...(ALWAYS.edits ?? []),
      // The line that places P1, without its store.
      [
        `    tay                     ; 23
    sta WSYNC               ; 4: P1
    lda Ball,x              ;  4
    sta ENABL               ;  7
`,
        `    tay
    sta WSYNC
    lda #0
    nop
    sta ENABL
`,
      ],
    ],
    fault: 'the shot missing on the fourth line of every gap',
  },
  {
    name: 'bad-late',
    state: { ...START, shotX: 12, shotY: 0 },
    options: EVERY_OTHER.options ?? {},
    edits: [
      ...(EVERY_OTHER.edits ?? []),
      // The same line, its store after the shot's pixel.
      [
        `    sta WSYNC               ; 4: P1
    lda Ball,x              ;  4
    sta ENABL               ;  7
    inx                     ;  9
    nop
    nop
    nop
    nop
    nop                     ; 19
.wait1
    dey
    bpl .wait1
    sta RESP1               ; 26 + 5 a turn
`,
        `    sta WSYNC
    nop
    nop
    nop
    nop
    nop
    nop
    lda $80
    lda $80
    lda $80
    lda Ball,x              ; 25
    sta ENABL               ; 28
    inx
    lda $80
    sta RESP1
`,
      ],
    ],
    fault: 'the shot a line late on the fourth line of every gap (and P1 misplaced)',
  },
];

/**
 * Every place, in every kind of row. Each row has one raider of each sprite, or all that may live,
 * so a still holds eight places or more, the ship's, the shot's and the bomb's.
 */
const places: readonly Still[] = Array.from({ length: 79 }, (_, i) => {
  const swarmX = i - 8;
  const legal = (column: number) => swarmX + 16 * column >= 8 && swarmX + 16 * column <= 134;
  const row = (...columns: number[]) =>
    columns.reduce((bits, column) => bits | (legal(column) ? 1 << column : 0), 0);
  // The pairs go round the rows, so that each row's own code... is one code: this is for the art.
  const pairs = [row(0, 1), row(2, 3), row(4, 5), row(0, 1, 2, 3, 4, 5)];
  const at = (r: number) => pairs[(r + i) % 4] ?? 0;
  return {
    name: `places-${String(swarmX).replace('-', 'm')}`,
    state: {
      swarmX,
      swarmY: 8 + 8 * (i % 11),
      alive: [at(0), at(1), at(2), at(3)],
      shipX: 8 + ((i * 2) % 127),
      shotX: 12 + ((i * 2 + 1) % 127),
      shotY: (i * 7) % 157,
      bombX: 12 + ((i * 2 + 60) % 127),
      bombY: 142 + (i % 23),
      lives: i % 4,
      score: (i * 13) % 100,
      blast: i % 3 === 0,
    },
  };
});

/** Every set of survivors P0 and P1 can have, and the rows that are all dead. */
const patterns: readonly Still[] = Array.from({ length: 16 }, (_, i) => ({
  name: `patterns-${i}`,
  state: {
    ...START,
    swarmX: 31 + (i % 3) * 11,
    alive: [i * 4, i * 4 + 1, i * 4 + 2, i * 4 + 3] as const,
    shotY: 18 + 8 * i,
    shotX: 12 + 8 * i,
    bombY: NONE,
  },
}));

/** The digits at each x they can be placed at, where the places wrap from one turn to the next. */
const SCORES = [0, 5, 6, 7, 20, 21, 35, 36, 50, 66, 72, 80, 96, 111, 125, 126, 133, 134, 139, 140];
const scores: readonly Still[] = SCORES.map((scoreX) => ({
  name: `scores-${scoreX}`,
  state: { ...START, score: (scoreX * 7) % 100 },
  options: { scoreX },
  set: { SCORE_X: scoreX },
  ...(scoreX < 6 ? { edits: LEFT_DIGITS } : {}),
}));

/** One to four barriers, the shot and the bomb on every line of them, and blocks missing every way. */
const blocks = (count: number, row: (r: number, barrier: number) => number) =>
  [0, 1, 2, 3].map((r) => Array.from({ length: count }, (_, i) => row(r, i)));
const barriers: readonly Still[] = [
  ...[1, 2, 3, 4].flatMap((count): Still[] => {
    const still = (name: string, state: Partial<SwarmState>): Still => ({
      name: `barriers-${count}-${name}`,
      state: { ...START, swarmX: 20 + count, shipX: 30 * count, ...state },
    });
    return [
      // Every other block, and the ones between: each is lit beside ones that are not.
      {
        ...still('even', { barriers: blocks(count, (r) => [5, 10][r % 2] ?? 0), shotX: 12 }),
        ...ALWAYS,
      },
      {
        ...still('odd', {
          barriers: blocks(count, (r) => [10, 5][r % 2] ?? 0),
          shotX: 75,
          bombX: 110,
        }),
        ...ALWAYS,
      },
      still('whole', { barriers: whole(count), shotX: 40, shotY: 143, bombX: 84, bombY: 146 }),
      // No two barriers alike, so that a store that comes early or late shows.
      {
        ...still('mixed', {
          barriers: blocks(count, (r, i) => [1, 8, 6, 15, 0][(r + i) % 5] ?? 0),
        }),
        ...EVERY_OTHER,
      },
    ];
  }),
  // The four lowest places of the swarm, which tramples the rows of blocks that it reaches.
  ...LOW.map(
    ({ alive, swarmY }, i): Still => ({
      name: `barriers-landed-${4 - i}`,
      state: { ...START, alive, swarmY, shipX: 134, shotX: 45, bombX: 90, barriers: whole(4) },
      ...ALWAYS,
    }),
  ),
  {
    name: 'bad-barriers',
    state: { ...START, barriers: blocks(4, (_, i) => (i % 2 === 0 ? 15 : 0)) },
    edits: [
      [
        `    bit $80                 ; 47
    sta FOURTH              ; 50
    lda #0
    sta CLEAR1              ; 55
    sta CLEAR2              ; 58
.blocks2
`,
        `    bit $80
    bit $80
    bit $80
    sta FOURTH              ; 56
.blocks2
`,
      ],
    ],
    fault: 'the third barrier missing on its fourth line: PF2 is stored 6 cycles late',
  },
];

const ALL: readonly Still[] = [
  ...lines,
  ...ghosts,
  ...bad,
  ...places,
  ...patterns,
  ...scores,
  ...barriers,
];

const DIRECTORY = 'build/stella/swarm';
const COLOURS = STELLA_NTSC.map(hex);

function compare(still: Still): { wrong: number; where: string } {
  const shown = readStill(`${DIRECTORY}/${still.name}.png`);
  const expected = expectedPicture(still.state, still.options);
  const different: string[] = [];
  let wrong = 0;
  for (let line = FIRST; line <= LAST; line += 1) {
    const at = (line - FIRST_LINE) * WIDTH;
    const inside = line >= FIRST_LINE && line < FIRST_LINE + LINES;
    const columns: number[] = [];
    for (let pixel = 0; pixel < WIDTH; pixel += 1) {
      const colour = inside ? (expected[at + pixel] ?? 0) : 0;
      if (shown[line - FIRST]?.[pixel] !== COLOURS[colour >> 1]) columns.push(pixel);
    }
    if (columns.length > 0) different.push(`${line - FIRST_LINE}: ${columns.join(' ')}`);
    wrong += columns.length;
  }
  return { wrong, where: different.slice(0, 6).join('; ') };
}

const [what, group = ''] = process.argv.slice(2);
const chosen = ALL.filter((still) => still.name.startsWith(group));
if (chosen.length === 0) throw new Error(`no still begins with ${group}`);
if (what === 'write') {
  mkdirSync(DIRECTORY, { recursive: true });
  for (const still of chosen) {
    const { state } = still;
    const set = { ...staged(state), ...still.set };
    const count = state.barriers?.[0]?.length;
    const { rom } = count
      ? barriersRom(count, set, still.edits, state.barriers)
      : swarmRom(set, still.edits);
    writeFileSync(`${DIRECTORY}/${still.name}.bin`, rom);
  }
  console.log(`${chosen.length} ROMs in ${DIRECTORY}`);
} else if (what === 'compare') {
  let agree = 0;
  let missing = 0;
  for (const still of chosen) {
    if (!existsSync(`${DIRECTORY}/${still.name}.png`)) {
      missing += 1;
      continue;
    }
    const { wrong, where } = compare(still);
    if (wrong === 0) agree += 1;
    if (wrong === 0 && !still.fault) continue;
    const verdict =
      wrong === 0 ? 'agrees' : `differs in ${wrong} pixels, lines and pixels ${where}`;
    console.log(`${still.name} ${verdict}${still.fault ? ` -- a fault: ${still.fault}` : ''}`);
  }
  console.log(
    `${agree} of ${chosen.length - missing} stills agree in all ${WIDTH} by ${LAST - FIRST + 1}` +
      ` pixels; ${missing} not taken`,
  );
} else {
  throw new Error('usage: npx tsx tools/swarm-stella.ts write|compare [group]');
}
