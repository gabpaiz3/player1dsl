import { assembleSource } from '@player1dsl/assembler';
import { describe, expect, it } from 'vitest';
import {
  expandInputs,
  expandScript,
  type GoldenFrame,
  type InputScript,
  Machine,
  parseGolden,
  SWCHA_IDLE,
  SWCHB_IDLE,
  serialiseGolden,
  Tia,
  toGoldenFrame,
} from '../src/index.ts';

/**
 * The fire buttons are active low: bit 7 of INPT4 (left) and INPT5 (right) is
 * SET while the button is up. The emulator once read 0 always, which is "held",
 * and called it "not pressed". No compiled game read it, so nothing noticed.
 */

/** Copies both buttons to $80 and $81 once a frame, in vertical blank, and draws nothing. */
const READS_BUTTONS = `
    processor 6502
    include "vcs.h"

    seg code
    org $F000

Reset
    sei
    cld
    ldx #$FF
    txs

MainLoop
    lda #2
    sta VBLANK
    sta VSYNC
    sta WSYNC
    sta WSYNC
    sta WSYNC
    lda #0
    sta VSYNC

    lda INPT4
    sta $80
    lda INPT5
    sta $81

    ldx #37
.vblank
    sta WSYNC
    dex
    bne .vblank

    lda #0
    sta VBLANK
    ldx #192
.visible
    sta WSYNC
    dex
    bne .visible

    lda #2
    sta VBLANK
    ldx #30
.overscan
    sta WSYNC
    dex
    bne .overscan

    jmp MainLoop

    org $FFFC
    .word Reset
    .word Reset
`;

function settled(): Machine {
  const { rom } = assembleSource(READS_BUTTONS, 'reads-buttons.asm', {
    includeDirs: ['kernels/include'],
  });
  const machine = new Machine(rom);
  machine.runFrame();
  machine.runFrame();
  return machine;
}

/** What the ROM read of INPT4 and INPT5 in the frame just run. */
const buttons = (machine: Machine) => [machine.riot.ram[0], machine.riot.ram[1]];

describe('the fire buttons', () => {
  it('read released, bit 7 set, when nothing is pressed', () => {
    const machine = settled();
    machine.runFrame();
    expect(buttons(machine)).toEqual([0x80, 0x80]);
  });

  it('read pressed, bit 7 clear, each on its own register and only for its frame', () => {
    const machine = settled();
    machine.runFrame({ fire0: true });
    expect(buttons(machine)).toEqual([0x00, 0x80]);
    machine.runFrame({ fire1: true });
    expect(buttons(machine)).toEqual([0x80, 0x00]);
    machine.runFrame({ fire0: true, fire1: true });
    expect(buttons(machine)).toEqual([0x00, 0x00]);
    machine.runFrame();
    expect(buttons(machine)).toEqual([0x80, 0x80]);
  });

  it('leave the paddle inputs, INPT0 to INPT3, reading 0', () => {
    const tia = new Tia();
    expect([0x08, 0x09, 0x0a, 0x0b].map((register) => tia.read(register))).toEqual([0, 0, 0, 0]);
  });

  // With the latch on, a press is held until the latch is turned off. Ignoring
  // it would read a button as released that the hardware still reads as pressed.
  it('refuse a ROM that turns on the button latch, VBLANK bit 6', () => {
    expect(() => new Tia().write(0x01, 0x40)).toThrow(/latch/);
    expect(() => new Tia().write(0x01, 0x42)).toThrow(/latch/);
  });

  it('accept the VBLANK writes every ROM makes', () => {
    const tia = new Tia();
    tia.write(0x01, 0x02);
    expect(tia.vblank).toBe(true);
    tia.write(0x01, 0x00);
    expect(tia.vblank).toBe(false);
  });
});

const HEADER = { rom: 'reads-buttons', input: 'none', frames: 1, settleFrames: 2 };

const frameWith = (fire: { fire0?: true; fire1?: true }): GoldenFrame => ({
  index: 0,
  swcha: 0xff,
  swchb: 0x3f,
  ...fire,
  scanlines: 262,
  regions: [3, 37, 192, 30],
  records: [{ line: 40, endLine: 40, register: 0x0d, value: 0xf0, pixel: -1 }],
});

const frameLines = (frames: readonly GoldenFrame[]) =>
  serialiseGolden(frames, HEADER)
    .split('\n')
    .filter((line) => line.startsWith('frame '));

describe('a golden frame line', () => {
  it.each([
    ['fire=0', { fire0: true }],
    ['fire=1', { fire1: true }],
    ['fire=01', { fire0: true, fire1: true }],
  ] as const)('says %s and parses back to the same frame', (said, fire) => {
    const frame = frameWith(fire);
    expect(frameLines([frame])).toEqual([
      `frame 0 swcha=$ff swchb=$3f ${said} lines=262 regions=3/37/192/30`,
    ]);
    expect(parseGolden(serialiseGolden([frame], HEADER))).toStrictEqual([frame]);
  });

  it('says nothing of the buttons when neither is pressed', () => {
    const frame = frameWith({});
    expect(frameLines([frame])).toEqual([
      'frame 0 swcha=$ff swchb=$3f lines=262 regions=3/37/192/30',
    ]);
    expect(parseGolden(serialiseGolden([frame], HEADER))).toStrictEqual([frame]);
  });

  it.each(['fire=2', 'fire=', 'fire=10', 'fire=00'])('refuses %s', (bad) => {
    expect(() =>
      parseGolden(`frame 0 swcha=$ff swchb=$3f ${bad} lines=262 regions=3/37/192/30\n`),
    ).toThrow(/line 1: unrecognised frame header/);
  });
});

describe('an input script that presses fire', () => {
  const script: InputScript = {
    rom: 'reads-buttons',
    settleFrames: 2,
    phases: [
      { frames: 2, note: 'idle' },
      { frames: 3, p0: ['right'], fire0: true, note: 'left fires, moving right' },
      { frames: 1, fire1: true, note: 'right fires' },
      { frames: 2, note: 'both released' },
    ],
  };

  it('expands to the buttons and the directions of every frame', () => {
    const idle = { swcha: SWCHA_IDLE, fire0: false, fire1: false };
    const left = { swcha: SWCHA_IDLE & ~0x80, fire0: true, fire1: false };
    const right = { swcha: SWCHA_IDLE, fire0: false, fire1: true };
    expect(expandInputs(script)).toEqual([idle, idle, left, left, left, right, idle, idle]);

    const unpressed = script.phases.map((phase) => ({ ...phase, fire0: false, fire1: false }));
    expect(expandInputs(script).map((input) => input.swcha)).toEqual(
      expandScript({ ...script, phases: unpressed }),
    );
  });

  it('reaches the ROM and the trace on the frames of its phase, and no others', () => {
    const machine = settled();
    const read: (number | undefined)[][] = [];
    const frames = expandInputs(script).map((input, index) => {
      const frame = machine.runFrame({ ...input, trace: true });
      read.push(buttons(machine));
      return toGoldenFrame(index, input.swcha, SWCHB_IDLE, frame, input);
    });

    const up = [0x80, 0x80];
    const left = [0x00, 0x80];
    expect(read).toEqual([up, up, left, left, left, [0x80, 0x00], up, up]);

    const rest = 'lines=262 regions=3/37/192/30';
    expect(frameLines(frames)).toEqual([
      `frame 0 swcha=$ff swchb=$3f ${rest}`,
      `frame 1 swcha=$ff swchb=$3f ${rest}`,
      `frame 2 swcha=$7f swchb=$3f fire=0 ${rest}`,
      `frame 3 swcha=$7f swchb=$3f fire=0 ${rest}`,
      `frame 4 swcha=$7f swchb=$3f fire=0 ${rest}`,
      `frame 5 swcha=$ff swchb=$3f fire=1 ${rest}`,
      `frame 6 swcha=$ff swchb=$3f ${rest}`,
      `frame 7 swcha=$ff swchb=$3f ${rest}`,
    ]);
    expect(parseGolden(serialiseGolden(frames, HEADER))).toStrictEqual(frames);
  });
});

/**
 * A press that never reaches the ROM looks like a game that ignores it. Until
 * 2026-12-31 `"fire0": true` in rally's script was dropped, and every golden
 * test still passed. Scripts are cast from JSON, so the type does not help.
 */
describe('a press that would be lost', () => {
  const scriptOf = (phase: object): InputScript => ({
    rom: 'reads-buttons',
    settleFrames: 2,
    phases: [
      { frames: 1, note: 'idle' },
      { frames: 2, p0: ['right'], note: 'the phase under test', ...phase },
    ],
  });

  it.each(['fire0', 'fire1'])('is refused by expandScript, for %s', (button) => {
    expect(() => expandScript(scriptOf({ [button]: true }))).toThrow(/expandInputs/);
    // Even in a phase of no frames, whose press expands to nothing.
    expect(() => expandScript(scriptOf({ [button]: true, frames: 0 }))).toThrow(/expandInputs/);
  });

  it.each([
    ['names neither button', {}],
    ['sets both to false', { fire0: false, fire1: false }],
  ])('is not one when the script %s', (_which, phase) => {
    const right = SWCHA_IDLE & ~0x80;
    expect(expandScript(scriptOf(phase))).toEqual([SWCHA_IDLE, right, right]);
  });

  it.each([
    ['a button that is not true or false', { fire0: 'true' }, /fire0.*"true"/],
    ['a button set to null', { fire1: null }, /fire1.*null/],
    ['a key no phase has', { fire: true }, /unknown key "fire"/],
  ])('is refused by both expanders, for %s', (_what, phase, message) => {
    expect(() => expandInputs(scriptOf(phase))).toThrow(message);
    expect(() => expandScript(scriptOf(phase))).toThrow(message);
  });
});
