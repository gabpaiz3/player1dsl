import { readFileSync } from 'node:fs';
import { assembleSource } from '@player1dsl/assembler';
import { describe, expect, it } from 'vitest';
import {
  LANE_BOUNDARY_LINES,
  LANES_AFTER_HUD_LINES,
  type LaneArtRegion,
  laneArtBytes,
  laneArtPage,
  laneBelow,
  laneCleanup,
  laneLinesRoutine,
  laneNusiz,
  posLaneRoutine,
  registerEquates,
} from '../src/index.ts';

/**
 * The lane kernel's geometry, held to examples/frog-crossing/reference/lanes.asm
 * (lane crossing phase C). Its header derives each number used here.
 */

const EIGHT = [1, 2, 3, 4, 5, 6, 7, 8];
const region = (sprite: string, below: number, above: number): LaneArtRegion => ({
  sprite,
  rows: EIGHT,
  below,
  above,
});

describe('lane line counts', () => {
  it('charges a boundary 2 lines and the gap after the HUD 3', () => {
    // lane-position.asm: PosLaneX spends two lines at every x. lanes.asm: two
    // background lines and one black after the HUD, as the frog is placed.
    expect(LANE_BOUNDARY_LINES).toBe(2);
    expect(LANES_AFTER_HUD_LINES).toBe(3);
  });
});

describe('laneBelow', () => {
  it('gives 5, 1 and 5 for 8-row art in 17, 9 and 18 lines', () => {
    // lanes.asm's BELOW_17, BELOW_9 and BELOW_18: an odd spare row goes below.
    expect([laneBelow(17, 8), laneBelow(9, 8), laneBelow(18, 8)]).toEqual([5, 1, 5]);
  });
});

describe('laneArtBytes', () => {
  it('is 53 for the reference .p1', () => {
    // Blank 18; the frog 5 + 8 + 5 (its lanes are 17, 9 and 18 lines); the
    // car 5 + 8 + 4 (17 and 9).
    expect(laneArtBytes(18, [region('frog', 5, 5), region('car', 5, 4)])).toBe(53);
  });

  it('is 354 for one 177-line lane, and 260 for the 120/20/35 scene', () => {
    expect(laneArtBytes(177, [region('frog', 85, 84)])).toBe(354);
    // Blank 120; the frog 56 + 8 + 56 (its widest lane is 120 lines); the car
    // in the 20-line lane 6 + 8 + 6.
    expect(laneArtBytes(120, [region('frog', 56, 56), region('car', 6, 6)])).toBe(260);
  });
});

/**
 * Task 4: the lane kernel's routines, held to the reference's text, and its
 * art page and NUSIZ1 values. Extraction is from the file itself, so an edit
 * to the reference is seen here.
 */
const REFERENCE = readFileSync('examples/frog-crossing/reference/lanes.asm', 'utf8').split(/\r?\n/);

/** Instructions and labels only: comments, trailing space and blank lines dropped. */
const code = (lines: readonly string[]) =>
  lines.map((line) => (line.split(';')[0] ?? '').trimEnd()).filter((line) => line.trim() !== '');

/** From the `align 16` before `<name> subroutine` to its `rts` number `rtsCount`. */
function extract(name: string, rtsCount: number): string[] {
  const at = REFERENCE.findIndex((line) => line.startsWith(`${name} subroutine`));
  if (at < 1) throw new Error(`no ${name} in lanes.asm`);
  const align = REFERENCE[at - 1]?.trim();
  if (align !== 'align 16') throw new Error(`${name} is not preceded by align 16: ${align}`);
  let seen = 0;
  const end = REFERENCE.findIndex(
    (line, i) => i > at && line.trim() === 'rts' && ++seen === rtsCount,
  );
  if (end < 0) throw new Error(`no rts ${rtsCount} after ${name}`);
  return code(REFERENCE.slice(at - 1, end + 1));
}

describe('the lane routines', () => {
  it("posLaneRoutine is lanes.asm's PosLaneX, instruction for instruction", () => {
    const reference = extract('PosLaneX', 2);
    expect(reference.length).toBeGreaterThanOrEqual(30);
    expect(code(posLaneRoutine())).toEqual(reference);
  });

  it("laneLinesRoutine is lanes.asm's LaneLines, with the pointers renamed", () => {
    const reference = extract('LaneLines', 1);
    expect(reference).toHaveLength(13);
    const renamed = reference.map((line) =>
      line.replace('frogPtr', 'lanePtr0').replace('carPtr', 'lanePtr1'),
    );
    expect(renamed.filter((line) => line.includes('lanePtr'))).toHaveLength(2);
    expect(code(laneLinesRoutine())).toEqual(renamed);
  });

  // After positioning-routine.test.ts: a taken branch across a page costs a
  // cycle, which moves RESP1 3 pixels a pass, and LaneLines would run 20
  // cycles a line. Swept over every amount of code before them.
  it("PosLaneX's divide loops and LaneLines stay on one page behind 0 to 255 bytes", () => {
    const crossed: string[] = [];
    let swept = 0;
    for (let padding = 0; padding < 256; padding += 1) {
      const source = [
        '    processor 6502',
        ...registerEquates(),
        'lanePtr0 = $80',
        'lanePtr1 = $82',
        '    seg code',
        '    org $F000',
        ...(padding > 0 ? [`    ds ${padding}`] : []),
        ...posLaneRoutine(),
        ...laneLinesRoutine(),
      ].join('\n');
      const { symbols } = assembleSource(source, 'lane-routines.asm');
      const at = (name: string) => {
        const address = symbols.get(name);
        if (address === undefined) throw new Error(`no ${name}: the sweep found nothing`);
        return address;
      };
      // sbc #15 and bcs are two bytes each: the branch falls through at + 4.
      for (const loop of ['PosLaneX.divide', 'PosLaneX.farDivide']) {
        if (at(loop) >> 8 !== (at(loop) + 4) >> 8) crossed.push(`${loop} at ${padding}`);
      }
      // .line to the byte after bpl, which is .done.
      if (at('LaneLines.line') >> 8 !== at('LaneLines.done') >> 8)
        crossed.push(`LaneLines at ${padding}`);
      swept += 1;
    }
    expect(swept).toBe(256);
    expect(crossed).toEqual([]);
  });
});

describe('laneArtPage', () => {
  it('lays Blank, then each region bottom row first between its padding, on one aligned page', () => {
    const page = laneArtPage(3, [
      { sprite: 'frog', rows: [0x81, 0x42], below: 1, above: 2 },
      { sprite: 'car', rows: [0x18], below: 0, above: 1 },
    ]);
    expect(code(page)).toEqual([
      '    align 256',
      'LaneArt',
      'LaneBlank',
      '    ds 3',
      '    ds 1',
      'LaneArt_frog',
      '    .byte %01000010',
      '    .byte %10000001',
      '    ds 2',
      'LaneArt_car',
      '    .byte %00011000',
      '    ds 1',
      'LaneArtEnd',
    ]);
  });
});

describe('laneCleanup', () => {
  it('clears GRP0, GRP1 and NUSIZ1, sets COLUBK to the background, and ends its line', () => {
    expect(code(laneCleanup(0x00))).toEqual([
      '    lda #$00',
      '    sta GRP0',
      '    sta GRP1',
      '    sta NUSIZ1',
      '    sta COLUBK',
      '    sta WSYNC',
    ]);
    expect(code(laneCleanup(0x84)).slice(4)).toEqual([
      '    lda #$84',
      '    sta COLUBK',
      '    sta WSYNC',
    ]);
  });
});

describe('laneNusiz', () => {
  it("is the hardware's copy mode for each count and spacing", () => {
    expect(laneNusiz(1, null)).toBe(0);
    expect([laneNusiz(2, 'close'), laneNusiz(2, 'medium'), laneNusiz(2, 'wide')]).toEqual([
      1, 2, 4,
    ]);
    expect([laneNusiz(3, 'close'), laneNusiz(3, 'medium')]).toEqual([3, 6]);
    expect(() => laneNusiz(3, 'wide')).toThrow();
  });
});
