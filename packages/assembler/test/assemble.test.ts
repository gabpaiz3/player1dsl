import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AssemblyError, assembleSource, OverrunError } from '../src/index.ts';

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

/** `bytes` bytes of loads, and a `nop` when it is odd. */
const span = (bytes: number): string =>
  `${loads(bytes >> 1)}${bytes % 2 ? `${bytes > 1 ? '\n' : ''}    nop` : ''}`;

/**
 * A branch `offset` bytes away. With `shrinking`, `zp` is declared last, so the
 * loads between are 3 bytes on pass 0 and the distance shrinks; without it,
 * `zp` comes first and nothing ever moves.
 */
function branchBy(offset: number, shrinking: boolean): string {
  const [head, foot] = shrinking ? ['', 'zp = $80\n'] : ['zp = $80\n', ''];
  const body =
    offset >= 0
      ? `    bne target\n${span(offset)}\ntarget\n    rts\n`
      : `loop\n${span(-offset - 2)}\n    bne loop\n`;
  return `${head}    org $F000\n${body}${foot}`;
}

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

describe('the branch range at its limits', () => {
  // The reach is -128 to +127 from the byte after the branch. A mutation moving
  // either limit by one survived the tests above, which sit 13 bytes inside.
  for (const shrinking of [false, true]) {
    const how = shrinking ? 'while the loads shrink' : 'with nothing moving';

    it(`assembles +127 and refuses +128, ${how}`, () => {
      const { rom } = assembleSource(branchBy(127, shrinking), 'x.asm');
      expect([rom[0], rom[1]]).toEqual([0xd0, 0x7f]);
      // Before the deferral, pass 0 sized the unresolved branch at 3 bytes, so
      // pass 1 saw +128 and refused this valid branch even with nothing moving.
      expect(failure(branchBy(128, shrinking))).toMatch(
        /^x\.asm:\d+: branch out of range \(128 bytes\)$/,
      );
    });

    it(`assembles -128 and refuses -129, ${how}`, () => {
      const { rom } = assembleSource(branchBy(-128, shrinking), 'x.asm');
      expect([rom[126], rom[127]]).toEqual([0xd0, 0x80]);
      expect(failure(branchBy(-129, shrinking))).toMatch(
        /^x\.asm:\d+: branch out of range \(-129 bytes\)$/,
      );
    });
  }

  it('reports the first of two out-of-range branches', () => {
    const two = `zp = $80\n    org $F000\nloop\n${loads(70)}\n    bne loop\n    bne loop\n`;
    expect(failure(two)).toBe('x.asm:74: branch out of range (-142 bytes)');
  });
});

/**
 * `v` is $100 on pass 1, read from pass 0's layout where `lda zp` was 3 bytes,
 * and $FF once it is 2. `use` is the line that reads `v`, on line 2.
 */
const settlesAtFF = (use: string): string =>
  `    org $F000\n${use}\nbase\n    lda zp\nend\nv = end - base + $FD\nzp = $80\n`;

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
    expect(failure('    org $F000\n    stx later,y\nlater = -1\n')).toBe(
      'x.asm:2: STX does not support aby addressing',
    );
  });

  it('assembles one that is $100 on an early pass and $FF once settled', () => {
    expect([...assembleSource(settlesAtFF('    stx v,y'), 'x.asm').rom]).toEqual([
      0x96, 0xff, 0xa5, 0x80,
    ]);
  });
});

describe('a one-byte operand', () => {
  // Immediates, indirect pointers and `.byte` data used to be cut to their low
  // byte without a word: `lda #label` loaded half an address. The limits are
  // DASM v2.20.17's, read from its source (see fitsByte in assemble.ts).
  const one = (line: string) => `    org $F000\n${line}\n`;
  const bytes = (line: string) => [...assembleSource(one(line), 'x.asm').rom];

  it('accepts an immediate or a .byte from -255 to 255, as its low byte', () => {
    expect(bytes('    lda #255')).toEqual([0xa9, 0xff]);
    expect(bytes('    lda #-255')).toEqual([0xa9, 0x01]);
    expect(bytes('    lda #-129')).toEqual([0xa9, 0x7f]);
    // The case that found the limit: a mask written as a complement.
    expect(bytes('    and #~$80')).toEqual([0x29, 0x7f]);
    expect(bytes('    .byte 0, 255, -255, ~$80')).toEqual([0x00, 0xff, 0x01, 0x7f]);
    expect(bytes('    dc.b -1')).toEqual([0xff]);
  });

  it('refuses an immediate or a .byte outside it, at the line that uses it', () => {
    expect(failure(one('    lda #256'))).toBe('x.asm:2: value $100 does not fit in one byte');
    expect(failure(one('    lda #-256'))).toBe('x.asm:2: value -256 does not fit in one byte');
    expect(failure(one('    .byte 1, 256'))).toBe('x.asm:2: value $100 does not fit in one byte');
    expect(failure(one('    dc.b -256'))).toBe('x.asm:2: value -256 does not fit in one byte');
  });

  it('accepts an indirect pointer up to 255, with no lower limit, and refuses one above', () => {
    expect(bytes('    lda ($FF),y')).toEqual([0xb1, 0xff]);
    expect(bytes('    lda ($80,x)')).toEqual([0xa1, 0x80]);
    expect(bytes('    lda (-1),y')).toEqual([0xb1, 0xff]);
    expect(bytes('    lda (-256,x)')).toEqual([0xa1, 0x00]);
    expect(failure(one('    lda ($100),y'))).toBe('x.asm:2: value $100 does not fit in one byte');
    expect(failure(one('    lda ($100,x)'))).toBe('x.asm:2: value $100 does not fit in one byte');
  });

  it('refuses a 16-bit label as an immediate, and takes either byte of it on request', () => {
    const start = (line: string) => `    org $F000\nstart\n${line}\n`;
    expect(failure(start('    lda #start'))).toBe('x.asm:3: value $F000 does not fit in one byte');
    expect([...assembleSource(start('    lda #<start\n    lda #>start'), 'x.asm').rom]).toEqual([
      0xa9, 0x00, 0xa9, 0xf0,
    ]);
  });

  it('judges the value once settled, not on the pass that saw $100', () => {
    expect([...assembleSource(settlesAtFF('    lda #v'), 'x.asm').rom]).toEqual([
      0xa9, 0xff, 0xa5, 0x80,
    ]);
    expect([...assembleSource(settlesAtFF('    .byte v'), 'x.asm').rom]).toEqual([
      0xff, 0xa5, 0x80,
    ]);
  });
});

describe('a name defined twice', () => {
  // DASM accepts a second definition with the same value and refuses one with
  // another. The two used to overwrite each other every pass, which surfaced
  // as "addresses did not settle" at the first.
  it('accepts a label or an equate given the same value again', () => {
    expect(failure('    org $F000\nL\nL   nop\n')).toBeNull();
    expect([...assembleSource('    org $F000\nL   nop\nL = $F000\n', 'x.asm').rom]).toEqual([0xea]);
    expect(failure('a = 1\na = 1\n    org $F000\n    nop\n')).toBeNull();
  });

  it('refuses a second label at another address, at the second', () => {
    const source = '    org $F000\nfoo\n    nop\nfoo\n    nop\n';
    expect(failure(source)).toBe(
      'x.asm:4: "foo" is already defined, at line 2, as $F000, not $F001',
    );
  });

  it('refuses a label and an equate of the same name and another value, at the second', () => {
    expect(failure('    org $F000\nfoo\n    nop\nfoo = 3\n')).toBe(
      'x.asm:4: "foo" is already defined, at line 2, as $F000, not $3',
    );
    expect(failure('foo = 3\n    org $F000\nfoo\n    nop\n')).toBe(
      'x.asm:3: "foo" is already defined, at line 1, as $3, not $F000',
    );
  });

  it('refuses an equate given another value, citing the first definition', () => {
    expect(failure('a = 1\na = 2\n    org $F000\n    nop\n')).toBe(
      'x.asm:2: "a" is already defined, at line 1, as $1, not $2',
    );
    // A repeat that agrees is not the definition the next one is held to.
    expect(failure('a = 1\na = 1\na = 2\n    org $F000\n    nop\n')).toBe(
      'x.asm:3: "a" is already defined, at line 1, as $1, not $2',
    );
  });

  // The two values are judged once addresses settle, not on the pass that saw
  // them differ. `lda zp` is 3 bytes on pass 0, so `L` sits at $F003 there and
  // disagrees with `L = $F002`; once `zp` is known, the load is 2 bytes and the
  // two agree. A check made on every pass refused this valid source at line 4.
  it('accepts a name whose two values differ on an early pass and agree once settled', () => {
    const label = assembleSource(
      '    org $F000\n    lda zp\nL   nop\nL = $F002\nzp = $80\n',
      'x.asm',
    );
    expect([...label.rom]).toEqual([0xa5, 0x80, 0xea]);
    expect(label.passes).toBeGreaterThan(2); // it did move: pass 0 disagreed
    // An equate read before the label and again after it: the first sees the
    // last pass's `L`, the second this pass's.
    const equate = assembleSource(
      '    org $F000\nV = L\n    lda zp\nL   nop\nV = L\nzp = $80\n',
      'x.asm',
    );
    expect([...equate.rom]).toEqual([0xa5, 0x80, 0xea]);
    expect(equate.symbols.get('V')).toBe(0xf002);
  });

  it('names the other file when the two definitions are in different files', () => {
    const dir = mkdtempSync(join(tmpdir(), 'p1-asm-'));
    writeFileSync(join(dir, 'inc.asm'), 'a = 1\n');
    const main = join(dir, 'main.asm');
    const error = (source: string) => {
      try {
        assembleSource(source, main);
      } catch (e) {
        if (!(e instanceof AssemblyError)) throw e;
        return e.message.slice(dir.length + 1);
      }
      return null;
    };
    try {
      expect(error('    include "inc.asm"\na = 2\n')).toBe(
        'main.asm:2: "a" is already defined, at inc.asm:1, as $1, not $2',
      );
      expect(error('a = 2\n    include "inc.asm"\n')).toBe(
        'inc.asm:1: "a" is already defined, at main.asm:1, as $2, not $1',
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // DASM differs here: only SUBROUTINE opens a scope for its local labels, so
  // it would see `.l` twice. This assembler also opens one at every global
  // label, which predates this file; the test pins that, not agreement.
  it('accepts one local label under two global labels, which DASM would not', () => {
    const source = '    org $F000\nA\n.l\n    bne .l\nB\n.l\n    bne .l\n';
    expect([...assembleSource(source, 'x.asm').rom]).toEqual([0xd0, 0xfe, 0xd0, 0xfe]);
  });
});

describe('a ds whose count is not known yet', () => {
  // DASM's v_ds emits nothing for a count it does not know yet. Which room a
  // first pass gives it can decide the answer: both of the layouts below are
  // self-consistent, and only one is DASM's.
  const source = (org: number, count: number) =>
    `    org $${org.toString(16)}\n    lda L\n    ds N\n    nop\nL   nop\nN = ${count}\n`;

  it('takes no room until the count is known', () => {
    // With none, `L` is $FD on pass 1, so the load is zero page and settles
    // at $FF. With 3 bytes, `L` is $100, and the load settles absolute.
    expect([...assembleSource(source(0xf9, 3), 'x.asm').rom]).toEqual([
      0xa5, 0xff, 0, 0, 0, 0xea, 0xea,
    ]);
  });

  it("settles the review's source zero page, as DASM would", () => {
    // Base gave `ad 00 01`, 9 bytes. Giving the `ds` 3 bytes alone would not
    // reach that here: it took the extra byte of the load's old overcount too.
    expect([...assembleSource(source(0xf8, 4), 'x.asm').rom]).toEqual([
      0xa5, 0xff, 0, 0, 0, 0, 0xea, 0xea,
    ]);
  });
});

/**
 * n loads of t1 .. tn, where ti = end + (i - 1) - d and d puts t1 at $FF on
 * pass 0's layout. Each pass's shrink pulls the next ti down to $FF, so the
 * loads settle one a pass and the source needs n + 2 passes. `prefix` is code
 * of `size` bytes placed first.
 */
function chain(n: number, prefix = '', size = 0): string {
  const d = 0xf000 + size + 3 * n - 0xff;
  const loads = Array.from({ length: n }, (_, i) => `    lda t${i + 1}`).join('\n');
  const equates = Array.from({ length: n }, (_, i) => `t${i + 1} = end + ${i} - ${d}`).join('\n');
  return `    org $F000\n${prefix}${loads}\nend\n    rts\n${equates}\nlater = 1\n`;
}

describe('the number of passes', () => {
  // DASM allows 10. At 8, a chain of 7 or 8 such loads was refused.
  it('settles a chain of 8 operands in 10 passes, and refuses one of 9', () => {
    expect(assembleSource(chain(8), 'x.asm').passes).toBe(10);
    expect(failure(chain(9))).toBe('x.asm:10: addresses did not settle in 10 passes');
  });

  // A line naming a symbol not known yet holds its place at its own size on
  // pass 0. It used to take the size plus one for an instruction, and 3 bytes
  // for anything else: one `.byte`, or an equate, which takes none.
  it.each([
    ['an instruction', '    lda #later', [0xa9, 1]],
    ['a byte', '    .byte later', [1]],
    ['a word', '    .word later', [1, 0]],
  ])('sizes %s with an operand not known yet at its own size', (_, line, bytes) => {
    // So `after` does not move, and the second pass settles.
    const source = `    org $F000\n${line}\nafter\n    nop\nlater = 1\n`;
    const result = assembleSource(source, 'x.asm');
    expect([...result.rom]).toEqual([...(bytes as number[]), 0xea]);
    expect(result.passes).toBe(2);
  });

  it('gives an equate not known yet no room', () => {
    // An equate's own value changing costs the pass either way, so what is
    // measured is the chain: 3 bytes of room on pass 0 throws its calibration
    // off by a pass, and it has none to spare.
    expect(assembleSource(chain(8, 'early = later\n', 0), 'x.asm').passes).toBe(10);
  });
});

describe('a source whose addresses never settle', () => {
  // `foo` is $100 when `lda foo` is 2 bytes and 0 when it is 3, so each pass
  // reverses the last. The bytes of the last pass encode `lda $0100` while
  // its own symbols say foo = 0; they used to be returned as the ROM.
  it('is refused at the first line still moving, rather than returned', () => {
    const source = '    org $FE\n    lda foo\ntarget\n    nop\nfoo = ((target+1)&1)*$100\n';
    expect(failure(source)).toBe('x.asm:2: addresses did not settle in 10 passes');
  });
});

/**
 * Code and data that run into the next `org`, or off the end of memory. The bytes
 * used to be overwritten without a word, or the addresses to start again from 0, so
 * a program too big for its cartridge assembled to one that looked right: the image
 * was still 4096 bytes.
 */
describe('a program that runs into its next org', () => {
  const sized = (bytes: number) =>
    [
      '    processor 6502',
      '    org $F000',
      'Start',
      `    ds ${bytes}`,
      'End',
      '    jmp End',
      '    org $FFFC',
      '    .word Start',
      '    .word Start',
    ].join('\n');
  const overrun = (source: string) => {
    try {
      assembleSource(source, 'big.asm');
    } catch (error) {
      if (error instanceof OverrunError) return error;
      throw error;
    }
    return null;
  };
  // `jmp End` is the last three bytes before the vectors.
  const FITS = 0xffc - 3;

  it('assembles one that ends where the vectors begin', () => {
    const { rom, symbols } = assembleSource(sized(FITS), 'big.asm');
    expect(symbols.get('End')).toBe(0xfff9);
    expect(rom).toHaveLength(4096);
    expect([...rom.slice(-7)]).toEqual([0x4c, 0xf9, 0xff, 0x00, 0xf0, 0x00, 0xf0]);
  });

  // 1 to 4 over is inside the vectors; 5 is past $FFFF, where addresses began again
  // from 0; the last is more than a whole 64 KiB.
  it.each([1, 2, 3, 4, 5, 6, 300, 5000, 70000])(
    'refuses one %i bytes too long, and says so',
    (over) => {
      const error = overrun(sized(FITS + over));
      expect([error?.origin, error?.end, error?.limit]).toEqual([0xf000, 0xfffc + over, 0xfffc]);
      expect(error?.line).toBe(2); // the org of what is too long
      expect(error?.message).toContain(`${over} byte${over === 1 ? '' : 's'} past`);
    },
  );

  it('refuses a last section that runs off the end of memory', () => {
    const error = overrun('    processor 6502\n    org $FFFE\n    .word 1\n    .word 2\n');
    expect([error?.end, error?.limit, error?.line]).toEqual([0x10002, 0x10000, 2]);
  });

  it('lets RAM labels in a seg.u share addresses, because nothing is emitted there', () => {
    const source =
      '    processor 6502\n    seg.u vars\n    org $F000\nx   ds 8\n    seg code\n    org $F000\n    nop\n';
    expect([...assembleSource(source, 'ram.asm').rom]).toEqual([0xea]);
  });
});
