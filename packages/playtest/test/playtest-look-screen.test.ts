import { readFileSync } from 'node:fs';
import { assembleSource } from '@player1dsl/assembler';
import { describe, expect, it } from 'vitest';
import { heldOn, readMoves, Screen } from '../src/index.ts';
import { edited } from './support/playtest-corpus.ts';

const IDLE = heldOn(readMoves('idle 1', 'moves'), 1);
const WIDTH = 160;

function fixture(name: string, ...edits: readonly (readonly [string, string])[]): Uint8Array {
  const text = readFileSync(`tests/fixtures/tia/${name}.asm`, 'utf8');
  const patched = edits.reduce((so, [from, to]) => edited(so, from, to), text);
  const include = readFileSync('kernels/include/vcs.h', 'utf8');
  return assembleSource(edited(patched, '    include "vcs.h"\n', include), name).rom;
}

/** Frame 2 of a fixture, whose picture is the same in every frame. */
function drawn(rom: Uint8Array) {
  const screen = new Screen(rom);
  screen.frame(IDLE, false);
  screen.frame(IDLE, false);
  const picture = screen.frame(IDLE, true);
  if (!picture) throw new Error('no picture');
  return picture;
}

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

describe('colours', () => {
  it('are the register`s, without the bit that is not connected', () => {
    const odd = ['    sty COLUBK\n    jmp', '    iny\n    sty COLUBK\n    dey\n    jmp'] as const;
    const { pixels } = drawn(fixture('colour-card', odd));
    for (let i = 0; i < 128; i += 1) expect(pixels[(40 + i) * WIDTH + 80]).toBe(2 * i);
  });
});

/** Run on the last blanked line of each band. */
const SHOW = '    ldx #$D0                ; green\n';
const added = (code: string) => fixture('test-card', [SHOW, `${code}${SHOW}`]);
/** Run on each line that is shown, `cycles` after its start. 15 of them are the card's own. */
const shownAt = (code: string) =>
  fixture('test-card', ['    dec Left\n', `    dec Left\n${code}    lda Left\n`]);
const TEN_CYCLES = '    inc Left\n    dec Left\n';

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
    screen.frame(IDLE, false);
    const picture = screen.frame(held, true);
    expect(picture?.pixels[45 * WIDTH + WIDTH - 1]).toBe(background);
  });
});

describe('what the emulator does not model is refused, with the frame', () => {
  const wide = (size: string) => ['BAND_0_P0   = $01', `BAND_0_P0   = $${size}`] as const;

  it.each([
    ['twice', '05'],
    ['four times', '07'],
  ])('a player drawn %s as wide, which Stella starts a pixel further right', (_, size) => {
    expect(() => drawn(fixture('test-card', wide(size)))).toThrow(/^frame 2: line 45 .*wide/);
    // One that is not drawn is no reason to stop.
    const blank = ['Art0    .byte $D3,', 'Art0    .byte $00,'] as const;
    expect(() => drawn(fixture('test-card', wide(size), blank))).not.toThrow();
  });

  it.each([
    ['a missile locked to its player', '    lda #2\n    sta RESMP1\n', 'RESMP1'],
    ['the beam reset', '    sta RSYNC\n', 'RSYNC'],
    ['an HMOVE in the middle of a line', '    sta HMOVE\n', 'HMOVE'],
    ['vertical delay', '    lda #1\n    sta VDELP0\n', 'VDEL'],
    ['a paddle read', '    bit $08\n', 'paddle'],
  ])('%s, even in a frame nobody asked to see', (_, code, named) => {
    const screen = new Screen(added(code));
    screen.frame(IDLE, false);
    expect(() => screen.frame(IDLE, false)).toThrow(/^frame 1: /);
    const again = new Screen(added(code));
    again.frame(IDLE, false);
    expect(() => again.frame(IDLE, false)).toThrow(named);
  });

  it('a missile locked before the first frame, and never again', () => {
    const start = '    lda #$46                ; red\n';
    const locks = (value: string) =>
      fixture('test-card', [start, `    lda #${value}\n    sta RESMP0\n${start}`]);
    expect(() => new Screen(locks('2')).frame(IDLE, false)).toThrow(/^frame 0: .*RESMP0/);
    expect(() => new Screen(locks('0')).frame(IDLE, false)).not.toThrow();
  });

  it('an object placed while the beam is blanked at the left, drawn or not', () => {
    const fifth = '    sta WSYNC               ; fifth\n';
    const screen = new Screen(fixture('test-card', [fifth, `${fifth}    sta RESBL\n`]));
    screen.frame(IDLE, false);
    expect(() => screen.frame(IDLE, false)).toThrow(/^frame 1: .*RESBL in horizontal blank/);
  });

  it('but not a missile told that it is not locked', () => {
    expect(() => drawn(added('    lda #0\n    sta RESMP1\n'))).not.toThrow();
  });

  it('motion changed within 24 cycles of an HMOVE', () => {
    // The card's own HMCLR comes exactly 24 after, and is drawn.
    const soon = (code: string) =>
      fixture('test-card', ['    sta HMOVE\n    rts', `    sta HMOVE\n${code}    rts`]);
    expect(() => drawn(soon('    sta HMCLR\n'))).toThrow('HMCLR');
    expect(() => drawn(soon('    sta HMP1\n'))).toThrow('HMP1');
  });

  it('the comb an HMOVE leaves at the left of a line that is not black there', () => {
    const comb = [
      '    sta WSYNC\n    stx COLUBK\n',
      '    sta WSYNC\n    sta HMOVE\n    stx COLUBK\n',
    ];
    expect(() => drawn(fixture('test-card', [comb[0] ?? '', comb[1] ?? '']))).toThrow('comb');
  });

  it('an object placed on a line it is then drawn on', () => {
    expect(() => drawn(shownAt(`${TEN_CYCLES}${TEN_CYCLES}    sta RESBL\n`))).toThrow('RESBL');
  });

  it('a change where the beam is drawing, and not one further along', () => {
    const change = (register: string) =>
      shownAt(`${TEN_CYCLES}    lda #$F0\n    sta ${register}\n`);
    expect(() => drawn(change('COLUBK'))).toThrow('changes COLUBK');
    // The beam reads PF0 on pixels 0 to 15 and 80 to 95. This lands between the two.
    const { pixels } = drawn(change('PF0'));
    expect(runs(pixels, 45, 0xd0)).toContain('Y80-95');
    expect(runs(pixels, 45, 0xd0)).not.toContain('Y0');
  });

  it('a ROM that stops making frames', () => {
    const stuck = new Screen(fixture('colour-card', ['    jmp MainLoop\n', 'Stuck jmp Stuck\n']));
    stuck.frame(IDLE, false);
    expect(() => stuck.frame(IDLE, false)).toThrow('not producing frames');
  });
});

describe('frames', () => {
  it('are drawn only when asked for', () => {
    const screen = new Screen(fixture('test-card'));
    expect(screen.frame(IDLE, false)).toBeNull();
    expect(screen.frame(IDLE, true)).not.toBeNull();
  });
});
