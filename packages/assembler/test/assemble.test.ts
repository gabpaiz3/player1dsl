import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AssemblyError, assembleSource } from '../src/index.ts';

/**
 * Checks that depend on an address must wait until addresses settle.
 *
 * The assembler runs passes until nothing moves. On the first pass an operand
 * naming a symbol defined further down is sized as absolute, 3 bytes; once the
 * symbol turns out to be zero page it is 2, and everything after it moves up.
 * A branch measured on an early pass therefore measures addresses a later pass
 * throws away. Before this, `branch out of range` fired on whichever pass first
 * saw the stale distance: a compiled 3-band scene was refused at 142 bytes for
 * a branch that settles 7 bytes away.
 */

/** `n` loads of `zp`, a zero-page variable. 2 bytes each once `zp` is known. */
const loads = (n: number): string => Array.from({ length: n }, () => '    lda zp').join('\n');

/**
 * What `assembleSource` throws for `source`, as `x.asm:<line>: <message>`, or
 * null if it assembles. The error quotes the name resolved to a full path.
 */
function failure(source: string): string | null {
  try {
    assembleSource(source, 'x.asm');
  } catch (error) {
    if (!(error instanceof AssemblyError)) throw error;
    expect(error.file).toBe(resolve('x.asm'));
    return error.message.replace(error.file, 'x.asm');
  }
  return null;
}

// Line 1 is `org`. With `zp` declared last, the loads are 3 bytes on pass 0.
const forward = (n: number) =>
  `    org $F000\n    bne target\n${loads(n)}\ntarget\n    rts\nzp = $80\n`;
const backward = (n: number) => `    org $F000\nloop\n${loads(n)}\n    bne loop\nzp = $80\n`;

describe('a branch whose distance shrinks across passes', () => {
  it('assembles a forward branch that is in range once the loads shrink', () => {
    // 50 loads: 150 bytes on pass 0, 100 settled.
    const { rom } = assembleSource(forward(50), 'x.asm');
    expect([rom[0], rom[1]]).toEqual([0xd0, 100]);
    expect(rom.length).toBe(2 + 100 + 1);
  });

  it('assembles a backward branch that is in range once the loads shrink', () => {
    const { rom } = assembleSource(backward(50), 'x.asm');
    expect(rom.length).toBe(100 + 2);
    expect([rom[100], rom[101]]).toEqual([0xd0, -102 & 0xff]);
  });
});

describe('a branch that is out of range once addresses settle', () => {
  // The offsets are the settled ones: 70 loads are 140 bytes. The pass-0
  // layout gave 210 or more, which is what the error used to quote.
  it('is refused forward, at the branch, with the settled distance', () => {
    expect(failure(forward(70))).toBe('x.asm:2: branch out of range (140 bytes)');
  });

  it('is refused backward, at the branch, with the settled distance', () => {
    expect(failure(backward(70))).toBe('x.asm:73: branch out of range (-142 bytes)');
  });

  // Here `zp` is known from the start, so no load shrinks and the passes stop
  // long before MAX_PASSES. Deferring the error must not lose it: it has to be
  // raised from the pass that settled, not only from the last one allowed.
  it('is refused when it is out of range from the start', () => {
    const settled = (body: string) => `zp = $80\n    org $F000\n${body}`;
    expect(failure(settled(`    bne target\n${loads(70)}\ntarget\n    rts\n`))).toBe(
      'x.asm:3: branch out of range (140 bytes)',
    );
    expect(failure(settled(`loop\n${loads(70)}\n    bne loop\n`))).toBe(
      'x.asm:74: branch out of range (-142 bytes)',
    );
  });
});

describe('an operand with only a zero-page form', () => {
  // STX has zp,Y but no abs,Y. Unknown on pass 0, the operand was sized as
  // abs,Y and refused before it was ever known.
  it('assembles STX zp,Y and STY zp,X naming a symbol defined below', () => {
    const stx = assembleSource('    org $F000\n    stx later,y\nlater = $80\n', 'x.asm');
    expect([...stx.rom]).toEqual([0x96, 0x80]);
    const sty = assembleSource('    org $F000\n    sty later,x\nlater = $81\n', 'x.asm');
    expect([...sty.rom]).toEqual([0x94, 0x81]);
  });

  it('still refuses one whose settled value is not zero page', () => {
    expect(failure('    org $F000\n    stx later,y\nlater = $1234\n')).toBe(
      'x.asm:2: STX does not support aby addressing',
    );
  });
});

describe('a source whose addresses never settle', () => {
  // `foo` is $100 when `lda foo` is 2 bytes and 0 when it is 3, so each pass
  // reverses the last. The bytes of the last pass encode `lda $0100` while
  // its own symbols say foo = 0; they used to be returned as the ROM.
  it('is refused at the first line still moving, rather than returned', () => {
    const source = '    org $FE\n    lda foo\ntarget\n    nop\nfoo = ((target+1)&1)*$100\n';
    expect(failure(source)).toBe('x.asm:2: addresses did not settle in 8 passes');
  });
});
