import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { assembleSource } from '@player1dsl/assembler';
import { describe, expect, it } from 'vitest';
import { heldOn, readMoves, Screen, type ScreenOptions, STELLA_NTSC } from '../src/index.ts';
import { edited } from './support/playtest-corpus.ts';

const IDLE = heldOn(readMoves('idle 1', 'moves'), 1);
const WIDTH = 160;

function fixture(name: string, ...edits: readonly (readonly [string, string])[]): Uint8Array {
  const text = readFileSync(`tests/fixtures/tia/${name}.asm`, 'utf8');
  return built(
    edits.reduce((so, [from, to]) => edited(so, from, to), text),
    name,
  );
}

function built(source: string, name: string): Uint8Array {
  const include = readFileSync('kernels/include/vcs.h', 'utf8');
  return assembleSource(edited(source, '    include "vcs.h"\n', include), name).rom;
}

/** Frame 2 of a fixture, whose picture is the same in every frame. */
function drawn(rom: Uint8Array, options?: ScreenOptions) {
  const screen = new Screen(rom, options);
  screen.frame(IDLE);
  screen.frame(IDLE);
  return screen.frame(IDLE);
}

/** What the command never sets, and only a card held to Stella needs. */
const WIDE: ScreenOptions = { allowWide: true };

const COLOURS: Readonly<Record<number, string>> = { 0x46: 'R', 0x86: 'B', 0x1e: 'Y' };

/** A line as runs of colour: "R45-46 R48", with everything else the background given. */
function runs(pixels: Uint8Array, line: number, background: number): string {
  const row = pixels.subarray(line * WIDTH, (line + 1) * WIDTH);
  const found: string[] = [];
  for (let from = 0; from < WIDTH; ) {
    const colour = row[from] ?? -1;
    let to = from;
    while (to + 1 < WIDTH && row[to + 1] === colour) to += 1;
    const name = COLOURS[colour] ?? colour.toString(16);
    if (colour !== background) found.push(`${name}${from}${to > from ? `-${to}` : ''}`);
    from = to + 1;
  }
  return found.join(' ');
}

/**
 * What STELLA 7.0c draws of `test-card.asm`, band by band, on pixels 0 to 159: red is P0 and M0,
 * blue P1 and M1, yellow the playfield and the ball. Read off its still on 2027-01-01 with
 * `tools/look-stella.ts`, and never off our own picture.
 */
const STELLA: readonly (readonly [string, string])[] = [
  ['P0 twice, close', 'R45-46 R48 R51-52 R61-62 R64 R67-68'],
  [
    'P0 twice, medium, and P1 twice, close, P0 reflected',
    'B43-44 R45-46 B48 R49 B50 R51-52 B59-61 B64 B66 R77-78 R81 R83-84',
  ],
  ['P0 twice, wide', 'R45-46 R48 R51-52 R109-110 R112 R115-116'],
  [
    'P0 three times, medium, and P1 three times, close, both reflected',
    'B43 R45-46 B48 R49 B50 R51-52 B59 B61 B64-66 B75 R77-78 B80 R81 B82 R83-84 R109-110 R113 R115-116',
  ],
  ['M0 three times, close', 'R39 R55 R71'],
  ['M0 2 wide at double size, and M1 8 wide', 'R39-40 B49-56'],
  [
    'M0 4 wide and M1 twice, over a repeated playfield',
    'Y0-3 Y8-11 Y16-19 Y24-27 Y36-38 R39-42 Y43-48 B49 Y50-51 Y56-67 Y80-83 Y88-91 Y96-99 Y104-107 B113 Y116-131 Y136-147',
  ],
  [
    'a reflected playfield and the ball, 2 wide',
    'Y0-3 Y8-11 Y16-19 Y24-27 Y36-51 Y56-67 Y92-103 Y108-123 Y132-135 Y140-143 Y148-151 Y156-159',
  ],
  [
    'normal, the ball left',
    'Y16-23 Y28-31 Y36-38 R39-42 B43-44 R45-46 Y47 R48 B49-50 R51-52 B53-56 Y57-63 Y68-75 Y96-102 R103-106 B107-108 R109-110 Y111 R112 B113-114 R115-116 B117-120 Y124-127 Y136-143 Y148-155',
  ],
  [
    'normal, the ball right',
    'Y16-23 Y28-31 Y36-38 R39-42 B43-44 R45-46 Y47 R48 B49-50 R51-52 B53-56 Y57-63 Y68-75 Y96-102 R103-106 B107-108 R109-110 Y111 R112 B113-114 R115-116 B117-120 Y124-127 Y136-143 Y148-155',
  ],
  [
    'playfield in front, the ball left',
    'Y16-23 Y28-31 Y36-47 R48 B49-50 R51-52 B53-55 Y56-63 Y68-75 Y96-103 R104-106 B107 Y108-111 R112 B113-114 R115 Y116-119 B120 Y124-127 Y136-143 Y148-155',
  ],
  [
    'playfield in front, the ball right',
    'Y16-23 Y28-31 Y36-39 R40-42 B43 Y44-47 R48 B49-50 R51-52 B53-55 Y56-63 Y68-75 Y96-103 R104-106 B107 Y108-111 R112 B113-114 R115 Y116-119 B120 Y124-127 Y136-143 Y148-155',
  ],
  [
    'score, the ball left',
    'R16-23 R28-31 R36-42 B43 R44-48 B49-50 R51-52 B53-55 R56-63 R68-75 B96-102 R103-106 B107-108 R109-110 B111 R112 B113-114 R115-116 B117-120 B124-127 B136-143 B148-155',
  ],
  [
    'score, the ball right',
    'R16-23 R28-31 R36-42 B43 R44-48 B49-50 R51-52 B53-55 R56-63 R68-75 B96-102 R103-106 B107-108 R109-110 B111 R112 B113-114 R115-116 B117-120 B124-127 B136-143 B148-155',
  ],
  [
    'score and in front, the ball left',
    'Y16-23 Y28-31 Y36-47 R48 B49-50 R51-52 B53-55 Y56-63 Y68-75 Y96-103 R104-106 B107 Y108-111 R112 B113-114 R115 Y116-119 B120 Y124-127 Y136-143 Y148-155',
  ],
  [
    'score, the ball alone',
    'R16-23 R28-31 R36-42 B43 R44-48 B49-50 R51-52 B53-55 R56-63 R68-75 Y86-89 B96-102 R103-106 B107-108 R109-110 B111 R112 B113-114 R115-116 B117-120 B124-127 B136-143 B148-155',
  ],
];

describe('the picture of the test card', () => {
  const { pixels, lines } = drawn(fixture('test-card'));

  it.each(STELLA.map(([what, row], band) => [band, what, row] as const))(
    'band %i, %s, as Stella draws it on each of its seven lines',
    (band, _, row) => {
      for (let i = 0; i < 7; i += 1) {
        const background = 0xd0 + 2 * i;
        expect(runs(pixels, 45 + 12 * band + i, background), `line ${i}`).toBe(row);
      }
    },
  );

  it('has every line of the frame, and is black wherever the beam is blanked', () => {
    expect(lines).toBe(262);
    expect(pixels).toHaveLength(262 * WIDTH);
    for (let line = 0; line < lines; line += 1) {
      const shown = line >= 40 && line < 232 && (line - 40) % 12 >= 5;
      expect(runs(pixels, line, -1) === '00-159', `line ${line}`).toBe(!shown);
    }
  });

  it('says which lines were not blanked, from the first to the last', () => {
    const { first, last } = drawn(fixture('test-card'));
    expect([first, last]).toEqual([45, 231]);
  });
});

/** The same for `wide-players.asm`, whose bands each show four lines. Read off its still on 2027-01-01. */
const STELLA_WIDE: readonly (readonly [string, string])[] = [
  ['both one wide, which is the control', 'R45-46 R48 R51-52 B100-102 B105 B107'],
  [
    'P0 2 wide and P1 4 wide, with the missiles',
    'R20 B30 R46-49 R52-53 R58-61 B101-112 B121-124 B129-132',
  ],
  [
    'P0 4 wide and P1 2 wide, with the missiles 2 and 8 wide',
    'R20-21 B30-37 R46-53 R58-61 R70-77 B101-106 B111-112 B115-116',
  ],
  [
    'the same as band 1, both reflected',
    'R20-23 B30-33 R46-49 R54-55 R58-61 B101-104 B109-112 B121-132',
  ],
  [
    'the same as band 2, both reflected',
    'R20-27 B30-31 R46-53 R62-65 R70-77 B101-102 B105-106 B111-116',
  ],
  ['P0 2 wide, up to the right edge', 'B61-66 B71-72 B75-76 R144-147 R150-151 R156-159'],
  ['P0 2 wide, one pixel round it', 'R0 B61-72 B81-84 B89-92 R145-148 R153-154 R157-159'],
  ['P0 4 wide, one pixel round it', 'R0 B60 B62 B65-67 R129-136 R141-144 R153-159'],
  ['P0 4 wide, up to it', 'B61-66 B71-72 B75-76 R128-135 R144-147 R152-159'],
  [
    'P0 2 wide, from the last pixel, so all of it is round',
    'R0-3 R6-7 R12-15 B61-72 B81-84 B89-92',
  ],
  ['P0 4 wide, from the last pixel', 'R0-7 R12-15 R24-31 B61-62 B65-66 B71-76'],
  ['P1 2 wide, up to the edge', 'R61-64 R67-68 R73-76 B144-149 B154-155 B158-159'],
  ['P1 2 wide, one pixel round it', 'B0 R61-68 R73-76 R85-92 B145-146 B149-150 B155-159'],
  ['P1 4 wide, one pixel round it', 'B0 R61-64 R69-70 R73-76 B129-140 B149-152 B157-159'],
  ['P1 4 wide, from the last pixel', 'B0-5 B10-11 B14-15 R61-68 R73-76 R85-92'],
  ['P1 4 wide and reflected, most of it round', 'B0-2 B11-22 R60-61 R64 R66-67 B151-154 B159'],
];

describe('the picture of players two and four times as wide', () => {
  const { pixels, lines } = drawn(fixture('wide-players'), WIDE);

  it.each(STELLA_WIDE.map(([what, row], band) => [band, what, row] as const))(
    'band %i, %s, as Stella draws it on each of its four lines',
    (band, _, row) => {
      expect(lines).toBe(262);
      for (let i = 0; i < 4; i += 1) {
        expect(runs(pixels, 48 + 12 * band + i, 0xd0 + 2 * i), `line ${i}`).toBe(row);
      }
    },
  );

  // The card the fault was found on.
  it.each([
    ['05', 'R46-49 R52-53 R58-61'],
    ['07', 'R46-53 R58-61 R70-77'],
  ])('and of the test card with its first band`s NUSIZ0 at $%s', (size, row) => {
    const card = fixture('test-card', ['BAND_0_P0   = $01', `BAND_0_P0   = $${size}`]);
    expect(runs(drawn(card, WIDE).pixels, 45, 0xd0)).toBe(row);
  });
});

describe('colours', () => {
  it('are the 128 that Stella showed for the colour card', () => {
    // Made from the still, and not from our table: `tools/look-stella.ts still.png` prints it, and
    // this is the sha256 of the colours of lines 40 to 167 with a space between them.
    const ours = STELLA_NTSC.map((rgb) => Buffer.from(rgb).toString('hex')).join(' ');
    expect(createHash('sha256').update(ours).digest('hex')).toBe(
      '4643153ff2dd559c69969ba13cc3716d51328b1abba7687f20c8143aa2f73e8b',
    );
  });

  it('are the register`s, without the bit that is not connected', () => {
    const odd = ['    sty COLUBK\n    jmp', '    iny\n    sty COLUBK\n    dey\n    jmp'] as const;
    const { pixels } = drawn(fixture('colour-card', odd));
    for (let i = 0; i < 128; i += 1) expect(pixels[(40 + i) * WIDTH + 80]).toBe(2 * i);
  });
});

/** Run on the last blanked line of each band. */
const SHOW = '    ldx #$D0                ; green\n';

describe('what is held', () => {
  it.each([
    ['ldx $280', 'idle', 0xfe],
    ['ldx $280', 'right', 0x7e],
    ['ldx $280', 'left+2:down', 0xbc],
    ['lda $282\n    asl\n    tax', 'idle', 0x7e],
    ['lda $282\n    asl\n    tax', 'reset', 0x7c],
    ['lda $282\n    asl\n    tax', 'select', 0x7a],
    ['lda $0C\n    tax', 'idle', 0x80],
    ['lda $0C\n    tax', 'fire', 0x00],
    ['lda $0C\n    tax', '2:fire', 0x80],
    ['lda $0D\n    tax', '2:fire', 0x00],
  ])('a ROM that does "%s" reads %s', (code, what, background) => {
    const screen = new Screen(fixture('test-card', [SHOW, `    ${code}\n`]));
    const held = heldOn(readMoves(`${what} 1`, 'moves'), 1);
    screen.frame(IDLE);
    expect(screen.frame(held).pixels[45 * WIDTH + WIDTH - 1]).toBe(background);
  });
});

/** Cycles that do nothing else. */
const wait = (cycles: number) =>
  `${cycles % 2 === 1 ? '    bit $80\n' : ''}${'    nop\n'.repeat((cycles - (cycles % 2 === 1 ? 3 : 0)) / 2)}`;
const set = (register: string, value: number) => `    lda #${value}\n    sta ${register}\n`;
/** A store so long after a line begins: pixel 3 x cycles - 62, and horizontal blank to 20. */
const store = (cycles: number, register: string, value = 0) =>
  `    lda #${value}\n${wait(cycles - 2)}    sta ${register}\n`;
/** Another way to say which cycle that is. */
const pixelAt = (cycles: number) => 3 * cycles - 62;

const OBJECTS = ['P0', 'P1', 'M0', 'M1', 'BL'] as const;
type Name = (typeof OBJECTS)[number];
/** What turns each on, a player with its leftmost pixel alone. */
const ON: Readonly<Record<Name, string>> = {
  P0: set('GRP0', 0x80),
  P1: set('GRP1', 0x80),
  M0: set('ENAM0', 2),
  M1: set('ENAM1', 2),
  BL: set('ENABL', 2),
};
const ALL: Readonly<Record<Name, number>> = { P0: 60, P1: 60, M0: 60, M1: 60, BL: 60 };

interface Bench {
  /** The pixel each object is placed on, once a frame. One left out is never placed. */
  readonly at?: Partial<Readonly<Record<Name, number>>>;
  /** Run once at power-on, in frame 0. */
  readonly start?: string;
  /** Run from a line's start, in vertical blank, with every object placed. */
  readonly blank?: string;
  /** Run from the start of line 91: 3, 3 for each object, 3, then 20 and 50 below. */
  readonly line?: string;
}

/** A ROM with a black picture and nothing on it, and one fault put in. */
function bench({ at = ALL, start = '', blank = '', line = '' }: Bench): Uint8Array {
  const placed = OBJECTS.flatMap((name, i) => {
    const pixel = at[name];
    // Where the emulator's own measurements have PosObjectX land a player, and the others.
    const x = (pixel ?? 0) - (i < 2 ? 3 : 2);
    return pixel === undefined
      ? []
      : [`    sta WSYNC\n    lda #${x}\n    ldx #${i}\n    jsr PosObjectX\n`];
  });
  return built(
    `    processor 6502
    include "vcs.h"
    seg code
    org $F000
PosObjectX
    sta HMCLR
    sta WSYNC
    sec
Divide
    sbc #15
    bcs Divide
    eor #7
    asl
    asl
    asl
    asl
    sta HMP0,x
    sta RESP0,x
    sta WSYNC
    sta HMOVE
    rts
Reset
    sei
    cld
    ldx #$FF
    txs
    lda #0
Clear
    sta $00,x
    dex
    bne Clear
    sta $00
${set('COLUP0', 0x46)}${set('COLUP1', 0x86)}${set('COLUPF', 0x1e)}${start}
MainLoop
    lda #2
    sta VSYNC
    sta VBLANK
    sta WSYNC
    sta WSYNC
    sta WSYNC
    lda #0
    sta VSYNC
    sta GRP0
    sta GRP1
    sta ENAM0
    sta ENAM1
    sta ENABL
${placed.join('')}
    sta WSYNC
    sta WSYNC
    sta HMCLR
    sta WSYNC
${blank}
    ldx #20
Blank
    sta WSYNC
    dex
    bne Blank
    lda #0
    sta VBLANK
    ldx #49
Above
    sta WSYNC
    dex
    bne Above
    sta WSYNC
${line}
    ldx #100
Below
    sta WSYNC
    dex
    bne Below
    lda #2
    sta VBLANK
    ldx #30
Overscan
    sta WSYNC
    dex
    bne Overscan
    jmp MainLoop
    org $FFFC
    .word Reset
    .word Reset
`,
    'bench',
  );
}

/** Why a bench is refused, or "drawn" if three frames of it are. */
function verdict(parts: Bench, options?: ScreenOptions): string {
  const screen = new Screen(bench(parts), options);
  try {
    for (let frame = 0; frame < 3; frame += 1) screen.frame(IDLE);
  } catch (error) {
    return (error as Error).message;
  }
  return 'drawn';
}

/*
 * Each of these has beside it the nearest thing that is NOT refused, so that it shows where the
 * refusal begins, and that the rest of the bench is not what was refused.
 */
describe('what the emulator does not model is refused, on whatever frame it happens', () => {
  it('and a bench with every object on it is drawn', () => {
    const at = { P0: 20, P1: 40, M0: 60, M1: 80, BL: 100 };
    const rom = bench({ at, blank: Object.values(ON).join('') });
    const screen = new Screen(rom);
    screen.frame(IDLE);
    const { pixels, first } = screen.frame(IDLE);
    expect(runs(pixels, first + 10, 0)).toBe('R20 B40 R60 B80 Y100');
  });

  describe('a player two or four times as wide, in the picture or in vertical blank', () => {
    it.each([
      ['P0', 'NUSIZ0', 5],
      ['P0', 'NUSIZ0', 7],
      // And with the missile 2, 4 and 8 wide, which the same register holds.
      ['P0', 'NUSIZ0', 0x15],
      ['P0', 'NUSIZ0', 0x37],
      ['P1', 'NUSIZ1', 5],
      ['P1', 'NUSIZ1', 7],
      ['P1', 'NUSIZ1', 0x25],
      ['P1', 'NUSIZ1', 0x17],
    ] as const)('%s with %s at %i', (player, register, size) => {
      const wide = set(register, size);
      // Only on blanked lines, and nothing of it is ever seen.
      const unseen = `${wide}${ON[player]}    sta WSYNC\n    sta WSYNC\n${set(`GRP${player[1]}`, 0)}`;
      expect(verdict({ blank: unseen })).toMatch(/^frame 1: line \d+ draws a player .*as wide/);
      expect(verdict({ blank: wide + ON[player] })).toMatch(/as wide/);
      // Not the missile that shares the register, nor the player that is not on.
      expect(verdict({ blank: wide + ON[player === 'P0' ? 'M0' : 'M1'] })).toBe('drawn');
    });
  });

  it.each(['RESMP0', 'RESMP1'])('a missile locked to its player with %s, in any frame', (lock) => {
    expect(verdict({ start: set(lock, 2) })).toMatch(`frame 0: line `);
    expect(verdict({ start: set(lock, 2) })).toContain(lock);
    expect(verdict({ blank: set(lock, 2) })).toMatch(new RegExp(`^frame 1: .*${lock}`));
    expect(verdict({ start: set(lock, 0), blank: set(lock, 0) })).toBe('drawn');
  });

  it.each([
    ['INPT0', 0x08],
    ['INPT1', 0x09],
    ['INPT2', 0x0a],
    ['INPT3', 0x0b],
  ])('a paddle read from %s, in any frame', (_, address) => {
    const read = `    lda $${address.toString(16).padStart(2, '0')}\n`;
    expect(verdict({ start: read })).toMatch(/^frame 0: .*reads a paddle/);
    expect(verdict({ blank: read })).toMatch(/^frame 1: .*reads a paddle/);
  });

  it('RSYNC, and vertical delay', () => {
    expect(verdict({ line: '    sta RSYNC\n' })).toMatch(/^frame 1: .*RSYNC/);
    expect(verdict({ blank: set('VDELP0', 1) })).toMatch(/^frame 1: .*VDEL/);
  });

  describe('a size, a copy or a direction changed outside horizontal blank, far from anything', () => {
    it.each([
      ['NUSIZ0', 1],
      ['NUSIZ1', 1],
      ['CTRLPF', 1],
      // The widths of the missiles and the ball alone.
      ['NUSIZ0', 0x10],
      ['NUSIZ1', 0x20],
      ['CTRLPF', 0x30],
      ['REFP0', 8],
      ['REFP1', 8],
    ])('%s to %i', (register, value) => {
      const why = `line 91 changes ${register} outside horizontal blank`;
      // Pixel 76 is the middle of the line, 1 the first a store can reach, and 20 cycles is blank.
      expect(verdict({ line: store(46, register, value) })).toContain(why);
      expect(verdict({ line: store(21, register, value) })).toContain(why);
      expect(verdict({ line: store(20, register, value) })).toBe('drawn');
      expect(verdict({ blank: store(46, register, value) })).toBe('drawn');
      // What it holds already is no change.
      expect(verdict({ line: store(46, register, 0) })).toBe('drawn');
    });
  });

  describe('a size changed in horizontal blank while a copy goes round the right edge', () => {
    // The object, its register, two sizes, and where a copy of the first goes round and not the second.
    it.each([
      ['P0', 'NUSIZ0', 1, 0, 140],
      ['P1', 'NUSIZ1', 1, 0, 140],
      ['M0', 'NUSIZ0', 0x30, 0, 155],
      ['M1', 'NUSIZ1', 0x30, 0, 155],
      ['BL', 'CTRLPF', 0x30, 0, 155],
    ] as const)('%s with %s', (object, register, round, other, pixel) => {
      const change = (from: number, to: number, at: number) =>
        verdict({
          at: { ...ALL, [object]: at },
          start: set(register, from),
          blank: ON[object],
          line: store(8, register, to),
        });
      const why = `changes ${register} while a copy goes round the right edge`;
      expect(change(round, other, pixel)).toContain(why);
      expect(change(other, round, pixel)).toContain(why);
      expect(change(round, other, 20)).toBe('drawn');
      expect(change(other, round, 20)).toBe('drawn');
      expect(change(round, round, pixel)).toBe('drawn');
    });
  });

  /*
   * A copy on the first five pixels began on the line before, and Stella draws it otherwise than
   * we do. 160 is pixel 0, and 161 is 1: PosObjectX reaches no pixel under 3 from the left.
   */
  describe('a size changed in horizontal blank while a copy is on the first five pixels', () => {
    const change = (object: Name, register: string, from: number, to: number, at: number) =>
      verdict(
        {
          at: { ...ALL, [object]: at },
          start: set(register, from),
          blank: ON[object],
          line: store(8, register, to),
        },
        WIDE,
      );

    it.each([
      // A wide player and a normal one, at the positions where Stella disagrees and then up to 4.
      ['P0', 'NUSIZ0', 5, 0, [160, 161, 4], 5],
      ['P0', 'NUSIZ0', 7, 0, [160, 161, 4], 5],
      ['P1', 'NUSIZ1', 5, 0, [160, 161, 4], 5],
      ['P1', 'NUSIZ1', 7, 0, [160, 161, 4], 5],
      // A second copy, 16 pixels on, which comes or goes.
      ['P0', 'NUSIZ0', 1, 0, [144, 148], 149],
      ['P1', 'NUSIZ1', 1, 0, [144, 148], 149],
      // Not measured, and refused alike.
      ['M0', 'NUSIZ0', 0x10, 0, [4], 5],
      // One pixel wide, so that it is on pixel 0 and on no other of the five.
      ['M0', 'NUSIZ0', 1, 0, [144, 148], 149],
      ['M1', 'NUSIZ1', 1, 0, [144, 148], 149],
      ['BL', 'CTRLPF', 0x10, 0, [159], 5],
      ['M1', 'NUSIZ1', 0x10, 0, [4], 5],
      ['BL', 'CTRLPF', 0x10, 0, [4], 5],
    ] as const)('%s with %s, %i and %i', (object, register, one, other, begun, clear) => {
      const why = `changes ${register} while a copy goes round the right edge or starts just past it`;
      for (const at of begun) {
        expect(change(object, register, one, other, at), `from ${at}`).toContain(why);
        expect(change(object, register, other, one, at), `to ${at}`).toContain(why);
      }
      expect(change(object, register, one, other, clear)).toBe('drawn');
      expect(change(object, register, other, one, clear)).toBe('drawn');
    });
  });

  /*
   * An HMOVE moves the copies on in the blank, so that one well past the fifth pixel has begun. Player
   * 0 at 8, from 0 to 5, is a review's case. At 80 nothing is wrong, and it is refused all the same.
   */
  describe('a size changed on a line with an HMOVE, wherever the thing is', () => {
    const hmove = '    sta HMOVE\n';
    const why = (register: string) => `changes ${register} on a line with an HMOVE`;

    describe.each([
      ['P0', 'NUSIZ0', 5],
      ['P0', 'NUSIZ0', 7],
      ['P0', 'NUSIZ0', 1],
      ['P1', 'NUSIZ1', 5],
      ['M0', 'NUSIZ0', 0x10],
      ['M1', 'NUSIZ1', 0x10],
      ['BL', 'CTRLPF', 0x10],
    ] as const)('%s with %s, 0 and %i', (object, register, size) => {
      const at = (pixel: number) => ({ ...ALL, [object]: pixel });
      const off = object.startsWith('P')
        ? `GRP${object[1]}`
        : object === 'BL'
          ? 'ENABL'
          : `ENA${object}`;

      it.each([8, 13, 80])('at %i', (pixel) => {
        for (const [from, to] of [
          [0, size],
          [size, 0],
        ] as const) {
          const change = (before: string, cycles: number) =>
            verdict(
              {
                at: at(pixel),
                start: set(register, from),
                blank: ON[object],
                line: before + store(cycles, register, to),
              },
              WIDE,
            );
          // On cycle 14 of the line, both times.
          expect(change(hmove, 11)).toMatch(new RegExp(`^frame 1: line 91 ${why(register)}`));
          expect(change('', 14)).toBe('drawn');
        }
      });

      it('with the size first, late on the blanked line before', () => {
        const late = (then: string) =>
          verdict(
            {
              at: at(80),
              blank: `${ON[object]}    sta WSYNC\n${store(60, register, size)}    sta WSYNC\n${then}`,
            },
            WIDE,
          );
        expect(late(hmove)).toContain(why(register));
        expect(late('')).toBe('drawn');
        // A whole line between them.
        expect(late(`    sta WSYNC\n${hmove}`)).toBe('drawn');
      });

      it('with the object turned on, or the size changed, further along', () => {
        const nothing = set(off, 0);
        const blanked = (code: string) =>
          verdict({ at: at(140), blank: `    sta WSYNC\n${code}` }, WIDE);
        const on = `${wait(30)}${ON[object]}`;
        expect(blanked(hmove + set(register, size) + on)).toContain(why(register));
        expect(blanked(hmove + on + store(10, register, size))).toContain(why(register));
        // Not on at all on that line, and only on the next.
        const next = `    sta WSYNC\n${ON[object]}`;
        expect(blanked(hmove + nothing + set(register, size) + next)).toBe('drawn');
      });
    });

    it('and not one that holds the same size already, or another object`s', () => {
      const line = (register: string, size: number) => `${hmove}${store(11, register, size)}`;
      const start = set('NUSIZ0', 1);
      const blank = ON.P0;
      expect(verdict({ start, blank, line: line('NUSIZ0', 1) })).toBe('drawn');
      expect(verdict({ start, blank, line: line('NUSIZ1', 1) })).toBe('drawn');
      expect(verdict({ start, blank, line: line('NUSIZ0', 0) })).toContain(why('NUSIZ0'));
    });

    it('and both players` sizes late on the line before, with either player on', () => {
      const both = `    sta WSYNC\n${store(50, 'NUSIZ0', 1)}${set('NUSIZ1', 1)}    sta WSYNC\n`;
      for (const [player, register] of [
        ['P0', 'NUSIZ0'],
        ['P1', 'NUSIZ1'],
      ] as const) {
        expect(verdict({ blank: ON[player] + both + hmove })).toContain(why(register));
        expect(verdict({ blank: ON[player] + both })).toBe('drawn');
        // Both on the line itself, past its first pixel, and the player turned on after them.
        const late = store(45, 'NUSIZ0', 1) + set('NUSIZ1', 1) + ON[player];
        expect(verdict({ blank: hmove + late })).toContain(why(register));
        expect(verdict({ blank: `    sta WSYNC\n${late}` })).toBe('drawn');
      }
    });

    it('and a size changed and changed back', () => {
      // At 152 the second copy is on pixels 8 to 15, clear of the first five.
      const back = (before: string) =>
        verdict({
          at: { ...ALL, P0: 152 },
          start: set('NUSIZ0', 1),
          blank: ON.P0,
          line: before + set('NUSIZ0', 0) + set('NUSIZ0', 1),
        });
      expect(back(hmove)).toContain(why('NUSIZ0'));
      expect(back('')).toBe('drawn');
      // And past the line's first pixel, with the player turned on after it.
      const late = store(45, 'NUSIZ0', 0) + set('NUSIZ0', 1) + ON.P0;
      const start = set('NUSIZ0', 1);
      expect(verdict({ start, blank: hmove + late })).toContain(why('NUSIZ0'));
      expect(verdict({ start, blank: `    sta WSYNC\n${late}` })).toBe('drawn');
    });

    it('the size first on the same line, which an HMOVE may not follow at all', () => {
      const line = `${set('NUSIZ0', 5)}${hmove}`;
      expect(verdict({ blank: ON.P0, line })).toMatch(
        /^frame 1: line 91 strobes HMOVE, and not straight after a WSYNC/,
      );
    });
  });

  /*
   * The rule above looks at the first pixel, where nothing is on here. Stella has no copy at 148
   * from 0 to 1, as when the player is on throughout, and we draw the last pixel of one on 11.
   */
  describe('a size changed beside a copy at the left edge, and what it sizes turned on later', () => {
    const line = (
      object: Name,
      register: string,
      [from, to]: readonly [number, number],
      pixel: number,
      then = '',
    ) => {
      // A player's rightmost pixel alone, so that it can come on with the beam inside a copy.
      const on = object.startsWith('P') ? set(`GRP${object[1]}`, 1) : ON[object];
      const size = store(8, register, to) + then + wait(10);
      return verdict({
        at: { ...ALL, [object]: pixel },
        start: set(register, from),
        line: `${size}${on}    sta WSYNC\n${on.replace(/#\$?\w+/, '#0')}`,
      });
    };

    it.each([
      ['P0', 'NUSIZ0', 1, 148, 149],
      ['P1', 'NUSIZ1', 1, 148, 149],
      ['P0', 'NUSIZ0', 1, 137, 136],
      ['M0', 'NUSIZ0', 1, 148, 149],
      ['M1', 'NUSIZ1', 0x10, 159, 158],
      ['BL', 'CTRLPF', 0x10, 159, 158],
    ] as const)(
      '%s with %s, 0 and %i: at %i, and not at %i',
      (object, register, size, at, clear) => {
        const why = `changes ${register} beside a copy at the left edge, and turns it on further along`;
        for (const both of [
          [0, size],
          [size, 0],
        ] as const) {
          expect(line(object, register, both, at)).toContain(why);
          expect(line(object, register, both, clear)).toBe('drawn');
          // With a line between the change and turning it on, and with no change.
          expect(line(object, register, both, at, '    sta WSYNC\n')).toBe('drawn');
          expect(line(object, register, [size, size], at)).toBe('drawn');
        }
      },
    );
  });

  it('for a player that a missile at the same place, never on, does not hide', () => {
    const line = (at: Partial<Record<Name, number>>) =>
      verdict({
        at: { ...ALL, ...at },
        line: `${store(8, 'NUSIZ0', 1)}${wait(10)}${set('GRP0', 1)}    sta WSYNC\n${set('GRP0', 0)}`,
      });
    expect(line({ P0: 148, M0: 148 })).toContain('changes NUSIZ0 beside a copy at the left edge');
    expect(line({ P0: 149, M0: 148 })).toBe('drawn');
  });

  it('but not once the size has changed again on a later line, with no copy there', () => {
    const change = (size: number) => `${store(8, 'NUSIZ0', size)}    sta WSYNC\n`;
    const line = (last: number) =>
      verdict({
        at: { ...ALL, P0: 148 },
        line: `${change(1)}${change(0)}${store(8, 'NUSIZ0', last)}${wait(10)}${set('GRP0', 1)}    sta WSYNC\n${set('GRP0', 0)}`,
      });
    // $10 is a missile two wide, and the player's own size stays as it is.
    expect(line(0x10)).toBe('drawn');
    expect(line(0x11)).toContain('changes NUSIZ0 beside a copy at the left edge');
  });

  /*
   * Stella draws a copy on pixels 2 to 9 for a player at 146 whose size was 1 as the line before
   * ended, whatever it was before that and is after.
   */
  it('a size held for part of a blanked line, when a copy of it goes round the edge', () => {
    const line = (pixel: number, back: string) =>
      verdict({
        at: { ...ALL, P0: pixel },
        blank: `${ON.P0}    sta WSYNC\n${store(8, 'NUSIZ0', 1)}${back}`,
      });
    const nextLine = `    sta WSYNC\n${store(8, 'NUSIZ0', 0)}`;
    const sameLine = store(45, 'NUSIZ0', 0);
    for (const back of [nextLine, sameLine]) {
      for (const pixel of [137, 146, 148]) {
        expect(line(pixel, back), `${pixel}`).toContain('changes NUSIZ0 while a copy goes round');
      }
      for (const pixel of [136, 149]) expect(line(pixel, back), `${pixel}`).toBe('drawn');
    }
    // Three sizes, and only the middle one has a copy there.
    const three = `${store(20, 'NUSIZ0', 3)}${nextLine}`;
    expect(line(132, three)).toContain('changes NUSIZ0 while a copy goes round');
    expect(line(133, three)).toBe('drawn');
  });

  it('a size changed twice in one horizontal blank, when a copy of the first goes round', () => {
    const twice = (from: number, middle: number, to: number) =>
      verdict({
        at: { ...ALL, P0: 140 },
        start: set('NUSIZ0', from),
        blank: ON.P0,
        line: store(8, 'NUSIZ0', middle) + set('NUSIZ0', to),
      });
    // Two close puts a copy on pixels 156 to 163. One alone, and two wide, put none there.
    expect(twice(1, 0, 4)).toContain('changes NUSIZ0 while a copy goes round the right edge');
    expect(twice(0, 4, 0)).toBe('drawn');
  });

  describe('a collision latch read, or the latches cleared, on a line being drawn', () => {
    it.each([
      ...Array.from({ length: 8 }, (_, i) => [`    lda $0${i}\n`, 'reads a collision latch']),
      ['    sta CXCLR\n', 'clears the collision latches'],
    ])('%j', (code, why) => {
      expect(verdict({ line: code })).toMatch(new RegExp(`^frame 1: line 91 ${why}`));
      expect(verdict({ line: wait(46) + code })).toContain(why);
      expect(verdict({ blank: code })).toBe('drawn');
      // Blanked now, and not when the line began.
      const late = `${set('VBLANK', 2)}${wait(40)}`;
      const back = `    sta WSYNC\n${set('VBLANK', 0)}`;
      expect(verdict({ line: wait(25) + late + code + back })).toContain(why);
      // All blanked, with an object that the beam has passed on it. Without one, nothing collides.
      const passed = `${ON.BL}    sta WSYNC\n${wait(60)}${code}`;
      expect(verdict({ blank: passed })).toContain(why);
      expect(verdict({ blank: passed.replace(ON.BL, '') })).toBe('drawn');
    });
  });

  describe('an object placed', () => {
    const others = (name: Name) =>
      OBJECTS.filter((other) => other !== name)
        .map((other) => ON[other])
        .join('');

    it.each(OBJECTS)('%s: while it is on, wherever it is', (name) => {
      const line = store(46, `RES${name}`);
      expect(verdict({ blank: ON[name], line })).toMatch(
        new RegExp(`^frame 1: line 91 strobes RES${name} while what it places is on`),
      );
      expect(verdict({ blank: others(name), line })).toBe('drawn');
    });

    it.each(OBJECTS)('%s: in horizontal blank', (name) => {
      const why = `strobes RES${name} in horizontal blank`;
      expect(verdict({ line: store(20, `RES${name}`) })).toContain(why);
      expect(verdict({ blank: store(20, `RES${name}`) })).toContain(why);
      expect(verdict({ line: store(21, `RES${name}`) })).toBe('drawn');
    });

    it.each(OBJECTS)('%s: in the eight pixels that an HMOVE blanks', (name) => {
      const line = (cycles: number) => `    sta HMOVE\n${store(cycles - 3, `RES${name}`)}`;
      const why = `strobes RES${name} where an HMOVE has blanked the line`;
      expect([21, 22, 23, 24].map(pixelAt)).toEqual([1, 4, 7, 10]);
      for (const cycles of [21, 22, 23]) expect(verdict({ line: line(cycles) })).toContain(why);
      expect(verdict({ line: line(24) })).toBe('drawn');
    });

    it.each(OBJECTS)('%s: only by the clear at power-on, which puts it anywhere', (name) => {
      const at = { ...ALL, [name]: undefined };
      expect(verdict({ at, blank: ON[name] })).toMatch(/^frame 1: .*not placed since the ROM/);
      expect(verdict({ at, blank: others(name) })).toBe('drawn');
    });

    it('and turned on further along the same line', () => {
      // P0 is strobed on pixel 76, so its rightmost pixel is 91, and it is turned on at 85.
      const on = (gap: string) => `${store(46, 'RESP0', 1)}${gap}    sta GRP0\n    sta WSYNC\n`;
      const off = set('GRP0', 0);
      expect(verdict({ line: on('') + off })).toMatch(/line 91 places an object and draws it/);
      expect(verdict({ line: on('    sta WSYNC\n') + off })).toBe('drawn');
    });
  });

  it('an object placed and turned on further along, with another placed in between', () => {
    // P0 on pixel 76, two close: its last pixel is 107. The ball on 85, and P0 turned on at 94.
    const line = (gap: string) =>
      `${store(46, 'RESP0', 1)}    sta RESBL\n${gap}    sta GRP0\n    sta WSYNC\n${set('GRP0', 0)}`;
    const start = set('NUSIZ0', 1);
    expect(verdict({ start, line: line('') })).toMatch(/line 91 places an object and draws it/);
    expect(verdict({ start, line: line('    sta WSYNC\n') })).toBe('drawn');
  });

  it.each(['HMP0', 'HMP1', 'HMM0', 'HMM1', 'HMBL', 'HMCLR'])(
    '%s changed within 24 cycles of an HMOVE',
    (register) => {
      const after = (cycles: number) => `    sta HMOVE\n${store(cycles - 3, register)}`;
      const why = `changes ${register} within 24 cycles of an HMOVE`;
      expect(verdict({ blank: after(4 + 3) })).toContain(why);
      expect(verdict({ blank: after(23) })).toContain(why);
      expect(verdict({ blank: after(24) })).toBe('drawn');
    },
  );

  it('an HMOVE that is not straight after a WSYNC', () => {
    expect(verdict({ line: '    nop\n    sta HMOVE\n' })).toMatch(
      /strobes HMOVE, and not straight/,
    );
    expect(verdict({ line: '    sta HMOVE\n' })).toBe('drawn');
  });

  it('the comb an HMOVE leaves, if any of its eight pixels is not black', () => {
    const comb = (pixel: number) =>
      verdict({ at: { ...ALL, BL: pixel }, blank: ON.BL, line: '    sta HMOVE\n' });
    expect(comb(7)).toMatch(/^frame 1: line 91 .*a comb shows/);
    expect(comb(8)).toBe('drawn');
    const field = (bits: number) => verdict({ blank: set('PF0', bits), line: '    sta HMOVE\n' });
    expect(field(0x10)).toContain('comb');
    expect(field(0x20)).toContain('comb');
    expect(field(0x40)).toBe('drawn');
  });

  it('a change to what the beam draws in the next four pixels', () => {
    const colour = (pixel: number) =>
      verdict({ at: { ...ALL, BL: pixel }, blank: ON.BL, line: store(46, 'COLUPF', 0x2e) });
    const here = pixelAt(46);
    expect(here).toBe(76);
    for (const on of [0, 1, 2, 3])
      expect(colour(here + on)).toMatch(/line 91 changes COLUPF where/);
    expect(colour(here + 4)).toBe('drawn');
    expect(colour(here - 1)).toBe('drawn');
  });

  it('and a thing turned on there in its background`s own colour, which can still collide', () => {
    const unseen = (pixel: number) =>
      verdict({
        at: { ...ALL, BL: pixel },
        blank: set('COLUPF', 0),
        line: store(46, 'ENABL', 2),
      });
    expect(unseen(pixelAt(46) + 2)).toMatch(/line 91 changes ENABL where/);
    expect(unseen(pixelAt(46) + 4)).toBe('drawn');
  });

  it('a ROM that stops making frames', () => {
    const stuck = new Screen(fixture('colour-card', ['    jmp MainLoop\n', 'Stuck jmp Stuck\n']));
    stuck.frame(IDLE);
    expect(() => stuck.frame(IDLE)).toThrow('not producing frames');
  });
});
