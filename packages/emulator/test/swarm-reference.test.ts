import { describe, expect, it } from 'vitest';
import {
  barriersRom,
  bottomOf,
  type Edit,
  expectedPicture,
  firstDifference,
  LEFT_DIGITS,
  NONE,
  type PictureOptions,
  START,
  SwarmMachine,
  type SwarmRom,
  type SwarmState,
  swarmRom,
  whole,
} from './support/swarm.ts';
import { SwarmRules } from './support/swarm-rules.ts';

/**
 * `examples/space-swarm/reference/swarm.asm` and `swarm-barriers.asm`, the fixed shooter's kernel
 * written by hand before any compiler work, held to its design: to `expectedPicture`, which draws
 * the picture from a state alone, and to `SwarmRules`, which plays the rules. Neither has read the
 * ROM. What was predicted and measured is in docs/kernel-measurements.md, "The fixed shooter's
 * kernel"; tools/swarm-sweep.ts does the same over every position, and tools/swarm-stella.ts in
 * Stella.
 *
 * Each check is a function of a ROM that answers what is wrong with it, or null. At the end every
 * one is given ROMs with a fault put in, and must name it.
 */

// --- The ROMs ----------------------------------------------------------------------------------

interface Game {
  readonly barriers: number;
  readonly build: (edits?: readonly Edit[], set?: Record<string, number>) => SwarmRom;
}
const GAMES: readonly Game[] = [0, 1, 2, 3, 4].map((barriers) => ({
  barriers,
  build: (edits = [], set = {}) =>
    barriers === 0 ? swarmRom(set, edits) : barriersRom(barriers, set, edits),
}));
type Check = (rom: SwarmRom, barriers: number) => string | null;

// --- The states --------------------------------------------------------------------------------

type Alive = SwarmState['alive'];
const ALL: Alive = [63, 63, 63, 63];

/** Each row as the lowest living one, as low as it can be drawn: the last drop has landed. */
const LANDED: readonly (readonly [Alive, number])[] = [
  [ALL, 96],
  [[63, 63, 63, 0], 112],
  [[63, 63, 0, 0], 120],
  [[63, 0, 0, 0], 136],
];

/** Every x a raider can be at in every row, by way of every x of the swarm. */
const PLACES: readonly SwarmState[] = Array.from({ length: 207 }, (_, i) => {
  const swarmX = i - 72;
  const legal = [0, 1, 2, 3, 4, 5].reduce((bits, column) => {
    const x = swarmX + 16 * column;
    return x >= 8 && x <= 134 ? bits | (1 << column) : bits;
  }, 0);
  // Every set of survivors over 64 of them, as far as the edges allow, and some row always empty.
  const row = (r: number) => (i % 4 === r ? 0 : ((i * 5 + 21 * r) % 64) & legal);
  const alive: Alive = [row(0), row(1), row(2), row(3)];
  return {
    swarmX,
    swarmY: 8 + 8 * (i % 12),
    alive: alive.some((bits) => bits !== 0) ? alive : [legal, 0, 0, 0],
    shipX: 8 + ((i * 2) % 127),
    shotX: 12 + ((i * 2 + 1) % 127),
    shotY: (i * 7) % 157,
    bombX: 12 + ((i * 2 + 60) % 127),
    bombY: 150 + (i % 15),
    lives: i % 4,
    score: (i * 13) % 100,
    blast: i % 3 === 0,
  };
});

const blocks = (count: number, i: number) =>
  [0, 1, 2, 3].map((r) =>
    Array.from({ length: count }, (_, barrier) => (i * 7 + r * 5 + barrier * 3) % 16),
  );

// --- The checks --------------------------------------------------------------------------------

function wrong(machine: SwarmMachine, state: SwarmState, options?: PictureOptions): string | null {
  const { frame, picture } = machine.show(state);
  const { scanlines, vsyncLines, vblankLines, visibleLines, overscanLines } = frame;
  const split = [vsyncLines, vblankLines, visibleLines, overscanLines].join(' ');
  if (scanlines !== 262 || split !== '3 37 192 30') return `frame: ${scanlines} lines, ${split}`;
  const difference = firstDifference(picture, expectedPicture(state, options));
  return difference && `picture: ${difference}, for ${JSON.stringify(state)}`;
}

/** The first thing wrong over many. */
function first<T>(items: Iterable<T>, look: (item: T, index: number) => string | null) {
  let index = 0;
  for (const item of items) {
    const found = look(item, index);
    if (found) return found;
    index += 1;
  }
  return null;
}

/** Each raider, the ship, the shot, the bomb, the lives and the digits, in their place. */
const places: Check = (rom, barriers) => {
  const machine = new SwarmMachine(rom, barriers);
  return first(PLACES, (state, i) =>
    wrong(machine, barriers ? { ...state, barriers: blocks(barriers, i) } : state),
  );
};

/** The swarm as low as it goes, with the ship under it at both ends and between. */
const landed: Check = (rom, barriers) => {
  const machine = new SwarmMachine(rom, barriers);
  const states = LANDED.flatMap(([alive, swarmY]) =>
    [8, 76, 134].map((shipX) => ({ ...START, alive, swarmY, shipX, shotY: 150, shotX: 100 })),
  );
  return first(states, (state) =>
    wrong(machine, barriers ? { ...state, barriers: whole(barriers) } : state),
  );
};

const TABLE = '    .byte 2,2,2,2\n    ds 252\n';
const ALWAYS: Edit = [TABLE, `${'    .byte 2,2,2,2,2,2,2,2\n'.repeat(32)}`];
/** A shot and a bomb on every line: one frame is every y. The build is patched, so no ROM is given. */
const everyLine = (game: Game, edits: readonly Edit[] = []): string | null => {
  const machine = new SwarmMachine(game.build([...edits, ALWAYS]), game.barriers);
  const states = [
    { ...START, swarmX: 8, shipX: 8, shotX: 12, bombX: 12 },
    { ...START, swarmX: 54, shipX: 134, shotX: 138, bombX: 138 },
    ...LANDED.map(([alive, swarmY]) => ({ ...START, alive, swarmY, shotX: 75, bombX: 98 })),
  ];
  return first(states, (state) =>
    wrong(machine, game.barriers ? { ...state, barriers: blocks(game.barriers, 3) } : state, {
      ball: () => true,
    }),
  );
};

const SPACE = 52;
const ENAM1 = 0x1e;
const HMOVE = 0x2a;
const HMCLR = 0x2b;
/** COLUPF, GRP0, GRP1, ENABL and ENAM1 come before pixel 11, the first that anything is on. */
const DRAWN = [0x08, 0x1b, 0x1c, 0x1f, ENAM1];
/** NUSIZ and COLUP of P0, and of P1 and M1, do too, if what they are for is on. */
const P0S = [0x04, 0x06];
const P1S = [0x05, 0x07];

/** The stores that our emulator would draw right and a console might not, by their clock. */
const clocks: Check = (rom, barriers) => {
  const machine = new SwarmMachine(rom, barriers);
  return first(
    PLACES.filter((_, i) => i % 9 === 0),
    (state, i) => {
      machine.stage(barriers ? { ...state, barriers: blocks(barriers, i) } : state);
      const { frame } = machine.frame({ trace: true });
      const writes = frame.writes ?? [];
      const shots = writes.filter(
        ({ line, register }) => register === 0x1f && line >= SPACE && line < SPACE + 168,
      );
      if (shots.length !== 168) return `clocks: ${shots.length} of 168 lines store the shot`;
      let moved = -1000;
      const last = new Map<number, number>();
      const on = (register: number) => (last.get(register) ?? 0) !== 0;
      for (const { line, clock, register, value } of writes) {
        last.set(register, value);
        const at = line * 228 + clock;
        const where = `clocks: $${register.toString(16)} at clock ${clock} of line ${line - SPACE}`;
        if (register === HMOVE) {
          // At the start of a line, or the left of it is not blanked as Stella blanks it.
          if (clock !== 6) return `${where}, which moves late`;
          moved = at;
        }
        // HMP0 to HMBL, and HMCLR: not while an HMOVE is still moving something.
        if (register >= 0x20 && register <= HMCLR && register !== HMOVE && at - moved < 72) {
          return `${where}, while an HMOVE is at work`;
        }
        if (line < 40 || line >= 232) continue;
        if (register === HMCLR) return `${where}, in the picture`;
        const matters =
          DRAWN.includes(register) ||
          (P0S.includes(register) && on(0x1b)) ||
          (P1S.includes(register) && (on(0x1c) || on(ENAM1)));
        if (matters && clock >= 68 + 11) return `${where}, which is late`;
      }
      // P1 goes from copies to one on this line, and a copy of M1 that began before it is still
      // drawn on the first 6 pixels. Measured in Stella: so the bomb comes on after them.
      const below = SPACE + bottomOf(state);
      const bombs = writes.filter(({ line, register }) => line === below && register === ENAM1);
      if (bombs.length !== 1 || (bombs[0]?.clock ?? 0) < 68 + 6) {
        return `clocks: the bomb comes on at clock ${bombs.map(({ clock }) => clock)} below the swarm`;
      }
      return null;
    },
  );
};

/** Loops that wait for the beam, and tables read on a tight line, each on one page. */
const pages: Check = (rom) => {
  const at = (name: string) => {
    const found = rom.symbols.get(name);
    if (found === undefined) throw new Error(`no ${name}`);
    return found;
  };
  const waits = [...rom.symbols.keys()].filter((name) => /\.(\w*Wait|wait\w*)$/.test(name));
  if (waits.length !== 7) return `pages: ${waits.length} waits, and not 7: ${waits}`;
  for (const name of waits) {
    // dey or sbc #1, and the branch back: its next instruction is where a page would count.
    const length = name.endsWith('waitShip') ? 4 : 3;
    if (at(name) >> 8 !== (at(name) + length) >> 8) return `pages: ${name} crosses one`;
  }
  if ((at('Ball') & 0xff) !== 0) return 'pages: Ball is not at the start of one';
  if ((at('Art') & 0xff) !== 0) return 'pages: Art is not at the start of one';
  return null;
};

const cyclesTo = (machine: SwarmMachine, label: string, from: number) => {
  const { line, cycle } = machine.arrival(label);
  return (line - from) * 76 + cycle;
};

/** The longest vertical blank and overscan that tools/swarm-sweep.ts found, in cycles. */
const budget: Check = (rom, barriers) => {
  const machine = new SwarmMachine(rom, barriers);
  machine.watch('PlaceThree', 'VblankWait', 'OverscanWait');
  const rules = (state: Partial<SwarmState>, count: number, every: number) => {
    machine.stage({ ...START, ...state }, 0);
    machine.write('march_dir', -2);
    machine.write('march_every', every);
    machine.write('march_count', count);
    machine.write('bomb_count', 31);
    machine.write('button', 0x80);
    machine.write('random', 0xc5);
    const { frame } = machine.frame({ fire0: true, swcha: 0xbf });
    return frame.scanlines;
  };
  // A drop, a shot and a bomb from the last column asked for, in one frame.
  const lines = [rules({ swarmX: -8, alive: [6, 6, 6, 6], lives: 0 }, 31, 32)];
  const blank = cyclesTo(machine, 'PlaceThree', 3);
  const left = 40 - 1 - machine.arrival('VblankWait').line;
  // The last raider and a new wave, and in the same frame the ship; or a block, which takes longer
  // when the bomb's left half misses it and it is in the third row that the bomb touches.
  const hits = {
    shotX: 31 + 84,
    shotY: 8 + 42 + 2 + 4,
    ...(barriers ? { bombX: 21, bombY: 147 } : { bombX: 80, bombY: 158 }),
    ...(barriers ? { barriers: [0, 0, 15, 0].map((row) => Array(barriers).fill(row)) } : {}),
  };
  lines.push(rules({ alive: [0, 0, 0, 32], ...hits }, 0, 8));
  const overscan = cyclesTo(machine, 'OverscanWait', 232);
  const found = `${blank} cycles, ${left} lines left, ${overscan} of overscan, ${lines} lines`;
  const expected = barriers ? BARRIERS_BUDGET : BUDGET;
  return found === expected ? null : `budget: ${found}; it was ${expected}`;
};
const BUDGET = '818 cycles, 21 lines left, 305 of overscan, 262,262 lines';
const BARRIERS_BUDGET = '844 cycles, 20 lines left, 796 of overscan, 262,262 lines';

/** A game played by the ROM and by the rules, and both of them drawn. */
const play =
  (frames: number, seed: number, from?: Partial<SwarmState>): Check =>
  (rom, barriers) => {
    let last = seed;
    const random = (n: number) => {
      last = (Math.imul(last, 1103515245) + 12345) & 0x7fffffff;
      return (last >> 8) % n;
    };
    const machine = new SwarmMachine(rom, barriers);
    const rules = new SwarmRules(barriers);
    if (from) {
      rules.state = { ...rules.state, ...from };
      machine.stage(rules.state, 0);
    }
    let fire = false;
    for (let frame = 0; frame < frames; frame += 1) {
      const { alive, swarmX, shipX } = rules.state;
      const column = [0, 1, 2, 3, 4, 5].find((i) => alive.some((row) => row & (1 << i))) ?? 0;
      const way = swarmX + 16 * column - shipX;
      const stick = way < -1 ? -1 : way > 1 ? 1 : 0;
      fire = random(3) === 0 ? fire : !fire;
      const wanted = rules.before({ stick, fire });
      const swcha = stick === 1 ? 0x7f : stick === -1 ? 0xbf : 0xff;
      const shown = machine.frame({ swcha, fire0: fire });
      const { scanlines } = shown.frame;
      if (scanlines !== 262) return `frame: ${scanlines} lines on frame ${frame}`;
      if (JSON.stringify(shown.drawn) !== JSON.stringify({ ...START, ...wanted })) {
        return `rules: frame ${frame} has ${JSON.stringify(shown.drawn)}, not ${JSON.stringify(wanted)}`;
      }
      const difference = firstDifference(
        shown.picture,
        expectedPicture(wanted, { over: rules.over }),
      );
      if (difference) return `picture: frame ${frame}, ${difference}`;
      rules.after();
    }
    return null;
  };

/** Two games: a whole one's first frames, and one that lands, ends and is started again. */
const games: Check = (rom, barriers) =>
  play(300, 3)(rom, barriers) ?? play(160, 5, { swarmX: 50, swarmY: 88 })(rom, barriers);

/** The shot and the bomb beside each other among blocks at random: the right ones go. */
const hits: Check = (rom, barriers) => {
  const machine = new SwarmMachine(rom, barriers);
  let gone = 0;
  const found = first(Array.from({ length: 254 }), (_, i) => {
    const state = {
      ...START,
      shotX: 12 + (i % 127),
      shotY: 144 + ((i * 5) % 17),
      bombX: 12 + ((i + (i % 3)) % 127),
      bombY: 140 + ((i * 11) % 15),
      barriers: blocks(barriers, i),
    };
    machine.stage(state, 0);
    machine.write('march_count', 0);
    machine.write('march_every', 16);
    machine.write('bomb_count', 0);
    const rules = new SwarmRules(barriers);
    rules.state = state;
    rules.before({});
    rules.after();
    machine.frame();
    if (rules.state.shotY === NONE && rules.state.bombY === NONE) gone += 1;
    const shown = JSON.stringify(machine.state());
    const wanted = JSON.stringify(rules.state);
    return shown === wanted
      ? null
      : `hits: ${JSON.stringify(state)} gave ${shown}, and not ${wanted}`;
  });
  return found ?? (gone > 5 ? null : `hits: only ${gone} frames had both`);
};

// --- The ROMs hold -----------------------------------------------------------------------------

const CHECKS = { places, landed, clocks, pages, budget, games, hits } as const;
type Name = keyof typeof CHECKS | 'everyLine';
const ask = (name: Name, barriers: number, edits: readonly Edit[] = []) => {
  const game = GAMES[barriers] as Game;
  return name === 'everyLine' ? everyLine(game, edits) : CHECKS[name](game.build(edits), barriers);
};

describe('the fixed shooter, swarm.asm', () => {
  it.each<[string, Name]>([
    ['draws every x of a raider in every row, and the ship, shot, bomb, lives and score', 'places'],
    ['draws the ship below a swarm as low as it goes, over rows that are dead', 'landed'],
    ['draws the shot and the bomb on every line they can be on', 'everyLine'],
    ['stores nothing where our emulator does not model the TIA', 'clocks'],
    ['waits for the beam on one page, and has its tables at the start of one', 'pages'],
    ['has its longest vertical blank and overscan as they were measured', 'budget'],
    ['plays by the rules, through the end of a game and a new one', 'games'],
  ])('%s', (_, name) => {
    expect(ask(name, 0)).toBeNull();
  });

  it('places the digits from x 6 to 140', () => {
    // Where the turns of the wait change, and both ends.
    for (const scoreX of [6, 20, 21, 35, 36, 72, 125, 126, 134, 140]) {
      const machine = new SwarmMachine(swarmRom({ SCORE_X: scoreX }));
      expect(wrong(machine, { ...START, score: 47 }, { scoreX })).toBeNull();
    }
  });

  it('places them from x 0 to 5 with the strobe 2 cycles earlier', () => {
    for (let scoreX = 0; scoreX < 6; scoreX += 1) {
      const machine = new SwarmMachine(swarmRom({ SCORE_X: scoreX }, LEFT_DIGITS));
      expect(wrong(machine, { ...START, score: 47 }, { scoreX })).toBeNull();
    }
    // And only there.
    const machine = new SwarmMachine(swarmRom({ SCORE_X: 5 }));
    expect(wrong(machine, { ...START, score: 47 }, { scoreX: 5 })).toMatch(/^picture: line 182 /);
  });
});

describe('the fixed shooter with barriers, swarm-barriers.asm', () => {
  for (const barriers of [1, 2, 3, 4]) {
    it(`draws ${barriers}, with the shot and the bomb over them, and takes the right blocks`, () => {
      for (const name of ['places', 'landed', 'everyLine', 'clocks', 'hits'] as const) {
        expect(ask(name, barriers)).toBeNull();
      }
    });
  }
  it('is the file, patched for four', () => {
    expect(GAMES[4]?.build().rom).toEqual(swarmRom({}, [], 'swarm-barriers').rom);
  });
  it.each<Name>(['pages', 'budget', 'games'])('keeps its %s', (name) => {
    expect(ask(name, 4)).toBeNull();
  });
});

// --- The checks can fail -----------------------------------------------------------------------

interface Fault {
  readonly name: string;
  readonly barriers?: number;
  readonly edits: readonly Edit[];
  readonly by: Name;
  readonly says: RegExp;
}
const FAULTS: readonly Fault[] = [
  {
    name: 'the shot missing on the line that places P1',
    edits: [
      [
        '    sta WSYNC               ; 4: P1\n    lda Ball,x              ;  4\n',
        '    sta WSYNC\n    lda #0\n    nop\n',
      ],
    ],
    by: 'everyLine',
    says: /^picture: line \d+ .*pixel 14: \$00, not \$0e/,
  },
  {
    name: 'the shot stored after its first pixel on the line that makes P1 ready',
    edits: [
      [
        '    sta WSYNC               ; 3: P1 is made ready\n',
        `    sta WSYNC\n${'    nop\n'.repeat(11)}`,
      ],
    ],
    by: 'clocks',
    says: /^clocks: \$1f at clock \d+ .* late/,
  },
  {
    name: 'the bomb missing on the line that places the ship',
    edits: [
      [
        '    lda Ball,y              ; 11\n    sta ENAM1               ; 14\n    lda ship_turns',
        '    lda #0\n    nop\n    sta ENAM1\n    lda ship_turns',
      ],
    ],
    by: 'everyLine',
    says: /^picture: .*not \$38/,
  },
  {
    name: 'a row placed a pixel off',
    edits: [
      [
        '    sta HMP0                ; 27\n    and #$0F                ; 29\n',
        '    clc\n    adc #$10\n    sta HMP0\n    and #$0F\n',
      ],
    ],
    by: 'places',
    says: /^picture: /,
  },
  {
    name: 'survivors drawn from the wrong copy',
    edits: [['    lda copies1,y           ; 26\n', '    lda copies0,y\n']],
    by: 'places',
    says: /^picture: /,
  },
  {
    name: 'a dead lowest row that runs into the ship',
    edits: [['    lda alive,x\n    bne .found\n    dex\n    bne .up\n', '']],
    by: 'landed',
    says: /^frame: /,
  },
  {
    name: 'a frame of 263 lines',
    edits: [
      ['    sta WSYNC\n\n    ; --- OVERSCAN', '    sta WSYNC\n    sta WSYNC\n\n    ; --- OVERSCAN'],
    ],
    by: 'landed',
    says: /^frame: 263 lines/,
  },
  {
    name: 'the bomb on before a copy of it has passed, as Stella draws twice',
    edits: [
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
    ],
    by: 'clocks',
    says: /^clocks: the bomb comes on at clock 63 /,
  },
  {
    name: 'an HMCLR on the line of the gap that moves the sprites',
    edits: [['    lda copies0,y           ; 19\n', '    sta HMCLR\n    lda copies0,y\n']],
    by: 'clocks',
    says: /^clocks: \$2b /,
  },
  {
    name: 'a wait across two pages',
    edits: [
      [
        '    align 256\nPlaceThree subroutine\n',
        '    align 256\n    ds 238\nPlaceThree subroutine\n',
      ],
    ],
    by: 'pages',
    says: /^pages: .* crosses one/,
  },
  {
    name: 'the bomb drawn a line late',
    edits: [['    iny\n    sty bomb_line\n', '    sty bomb_line\n']],
    by: 'places',
    says: /^picture: .*\$38/,
  },
  {
    name: 'the bomb drawn in the copies of the swarm',
    edits: [['    sty NUSIZ1              ;  9\n', '    bit $80\n']],
    by: 'places',
    says: /^picture: /,
  },
  {
    name: 'a ship that is not drawn in the colour it was given',
    edits: [['    lda ship_colour         ; 24\n', '    lda #WHITE\n']],
    by: 'places',
    says: /^picture: line 17\d .*\$0e, not \$38/,
  },
  {
    name: 'the tens left in the colour of the ship',
    edits: [
      ['    stx COLUP0              ;  6  the tens', '    bit $80                 ;  6  the tens'],
    ],
    by: 'places',
    says: /^picture: line 18\d .*\$38, not \$0e/,
  },
  {
    name: 'the ones a pixel from the tens',
    edits: [['HM_ONES      = ((SCORE_LEFT + 17)', 'HM_ONES      = ((SCORE_LEFT + 16)']],
    by: 'places',
    says: /^picture: line 182 /,
  },
  {
    name: 'forty cycles more in vertical blank',
    edits: [
      [
        "    ldx #3                  ; each row's two places",
        "    jsr FindLowest\n    ldx #3                  ; each row's two places",
      ],
    ],
    by: 'budget',
    says: /^budget: /,
  },
  {
    name: 'a hit that takes the raider of another row',
    edits: [
      [
        '    clc\n    adc #3\n    sec\n    sbc swarm_y',
        '    clc\n    adc #17\n    sec\n    sbc swarm_y',
      ],
    ],
    by: 'games',
    says: /^rules: /,
  },
  {
    name: 'contacts kept from the frame before',
    edits: [['    sta CXCLR\n', '']],
    by: 'games',
    says: /^rules: /,
  },
  {
    name: 'rules that run on the frame that starts a game again',
    edits: [
      [
        '    jsr FindLowest          ; the frame that starts a game runs no rules\n    jmp Prepare\n',
        '    jmp Lowest\n',
      ],
    ],
    by: 'games',
    says: /^rules: /,
  },
  {
    name: 'a right half of the barriers stored late',
    barriers: 4,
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
    by: 'places',
    says: /^picture: line 163 .*pixel 8\d/,
  },
  {
    name: 'the shot left in the colour of the barriers below them',
    barriers: 4,
    edits: [
      ['    sta COLUPF              ; 27  pixel 10', '    bit $80                 ; 27  pixel 10'],
    ],
    by: 'everyLine',
    says: /^picture: .*\$c8, not \$0e/,
  },
  {
    name: 'a shot that looks for its block from above',
    barriers: 4,
    edits: [['    lda #<(0-4)\n', '    lda #4\n']],
    by: 'hits',
    says: /^hits: /,
  },
  {
    name: 'a block that stays when the bomb hits it',
    barriers: 4,
    edits: [['    sta barriers,x\n.eggGone\n', '.eggGone\n']],
    by: 'hits',
    says: /^hits: /,
  },
  {
    name: 'trampled blocks that are left out of the picture and not of the game',
    barriers: 4,
    edits: [['    dey\n    sta barriers,y\n', '    dey\n    cmp barriers,y\n']],
    by: 'games',
    says: /^rules: /,
  },
];

describe('what the fixed shooter is held to', () => {
  it.each(FAULTS)('$by sees $name', ({ barriers = 0, edits, by, says }) => {
    expect(ask(by, barriers, edits)).toMatch(says);
  });
});
