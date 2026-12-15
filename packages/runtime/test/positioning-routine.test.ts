import { assembleSource } from '@player1dsl/assembler';
import { describe, expect, it } from 'vitest';
import { positioningRoutine, registerEquates } from '../src/index.ts';

/**
 * `PosObjectX`'s divide loop must never straddle a page, wherever it lands.
 *
 * `bcs .divide` taken across a 256-byte page costs 4 cycles instead of 3, so
 * each iteration runs 6 cycles instead of 5 and the strobe lands one cycle --
 * three colour clocks, three pixels -- later per iteration taken. Found
 * 2026-12-14 in the hand-written reference kernel, which had sat two bytes from
 * it since step 1: four inserted bytes put `bcs` at $F1FE and its fall-through
 * at $F200, and every tank rendered 12 to 15 pixels right.
 *
 * The compiler cannot know where the routine will land -- that is a function
 * of how much code every game emits ahead of it -- so this sweeps every
 * possible amount, 0 to 255 bytes, rather than checking the one address
 * tank-arena happens to produce.
 */
describe('the positioning routine', () => {
  function crossings(): number[] {
    const crossed: number[] = [];
    for (let padding = 0; padding < 256; padding++) {
      const source = [
        '    processor 6502',
        ...registerEquates(),
        '    seg code',
        '    org $F000',
        ...(padding > 0 ? [`    ds ${padding}`] : []),
        ...positioningRoutine(),
      ].join('\n');
      const { symbols } = assembleSource(source, 'positioning-routine.asm');
      const divide = symbols.get('PosObjectX.divide');
      if (divide === undefined)
        throw new Error('no PosObjectX.divide symbol: the sweep found nothing');
      // `sbc #15` and `bcs` are two bytes each, so the branch falls through
      // to .divide + 4; the penalty applies when that is on another page.
      if (divide >> 8 !== (divide + 4) >> 8) crossed.push(padding);
    }
    return crossed;
  }

  it('keeps its divide loop on one page however much code precedes it', () => {
    expect(crossings()).toEqual([]);
  });
});
