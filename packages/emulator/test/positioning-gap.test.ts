import { readFileSync } from 'node:fs';
import { assembleSource } from '@player1dsl/assembler';
import { build, buildStatic, check } from '@player1dsl/compiler';
import { parse } from '@player1dsl/parser';
import { NTSC_FIRST_VISIBLE_LINE, POSITIONABLE_X_MAX } from '@player1dsl/runtime';
import { describe, expect, it } from 'vitest';
import { Machine } from '../src/index.ts';
import { registerName } from '../src/trace.ts';
import { drawn } from './support/drawn.ts';
import { patchOnce } from './support/lane-play.ts';
import { fixtureSource, ROM_SOURCES, romFor } from './support/roms.ts';

const HMOVE = 0x2a;
const HMCLR = 0x2b;
const SOURCE = 'examples/tank-arena/tank-arena.p1';
const RALLY = 'examples/rally/rally.p1';
const compiled = (path: string) => check(parse(readFileSync(path, 'utf8'), path));

/**
 * Every HMOVE in lines [from, to), each paired with the HMCLR that next follows
 * it -- or null when nothing does.
 *
 * Our emulator does NOT model what goes wrong here, so no position-based test
 * can see the bug: every one of them passes on the broken ROM. What the remedy
 * changes is WHERE the next `HMCLR` lands, and that is a TIA-write property our
 * own trace records exactly. So that is what is asserted.
 */
function hmovePairs(rom: Uint8Array, from: number, to: number) {
  const machine = new Machine(rom);
  machine.runFrame();
  machine.runFrame();
  const writes = machine.runFrame({ trace: true }).writes ?? [];
  const pairs: { hmove: number; hmclr: number | null }[] = [];
  for (const [i, w] of writes.entries()) {
    if (w.register !== HMOVE || w.line < from || w.line >= to) continue;
    const next = writes.slice(i + 1).find((n) => n.register === HMCLR || n.register === HMOVE);
    pairs.push({ hmove: w.line, hmclr: next?.register === HMCLR ? next.line : null });
  }
  return pairs;
}

/**
 * A second positioning call must not strobe HMCLR on the line the previous
 * call's HMOVE was strobed on.
 *
 * MEASURED IN STELLA, 2026-11-21 and 2026-12-14, through
 * `tests/fixtures/tia/landing-sweep-second.asm` and a zero-page variant of it.
 * Back to back, `PosObjectX` puts the second call's `HMCLR` 57 colour clocks
 * after the first call's `HMOVE` when the next x is an immediate, and 60 when it
 * comes from RAM. At 57 the first object lands 22 pixels left when its
 * authored `x mod 15` is 0 and 23 when it is 1; at 60 it lands 22 left when it
 * is 0. One `sta WSYNC` between the calls -- which puts the `HMCLR` on the
 * next scanline -- removed it in every case measured.
 *
 * The rule is a function of that gap, and both gaps were measured, so the
 * remedy is asserted as the gap's absence rather than as any particular one.
 * See docs/kernel-measurements.md.
 */
describe('positioning calls leave the previous HMOVE its own scanline', () => {
  // Calls in vertical blank: the two HUD glyphs, and in rally the puck after
  // them, which no band above the field draws. Every ROM repositions two
  // players at the boundary.
  const roms: Record<string, { rom: () => Uint8Array; blank: number }> = {
    'the compiled tank-arena': { rom: () => build(compiled(SOURCE)).rom, blank: 2 },
    'the hand-written reference kernel': { rom: () => romFor('tank-arena'), blank: 2 },
    'the compiled rally': { rom: () => build(compiled(RALLY)).rom, blank: 3 },
  };

  for (const [name, { rom, blank }] of Object.entries(roms)) {
    describe(name, () => {
      it('in vertical blank', () => {
        const pairs = hmovePairs(rom(), 0, NTSC_FIRST_VISIBLE_LINE);
        // One HMOVE a call. Asserted first: a trace that found no HMOVE at all
        // would pass the check below vacuously.
        expect(pairs.length).toBe(blank);
        const sameLine = pairs.filter((p) => p.hmclr === p.hmove);
        expect(sameLine).toEqual([]);
      });

      // The band transition repositions both tanks every frame from RAM, so
      // the next call's x is a zero-page load and the gap was 60 colour clocks,
      // not 57. Measured separately for that reason, at all fifteen residues:
      // at 60 the first object lands 22 pixels left when its `x mod 15` is 0.
      // A tank driven across the field passes through that residue, so this
      // was a glitch in play, not only a misplaced starting position.
      it('at the visible band transition', () => {
        const pairs = hmovePairs(rom(), NTSC_FIRST_VISIBLE_LINE, NTSC_FIRST_VISIBLE_LINE + 192);
        expect(pairs.length).toBe(2);
        const sameLine = pairs.filter((p) => p.hmclr === p.hmove);
        expect(sameLine).toEqual([]);
      });
    });
  }
});

/**
 * Every tank lands at its RAM x + 3, for every x the routine can be handed.
 *
 * Found 2026-12-14 while separating the band transition's calls: four inserted
 * bytes moved the reference kernel's `PosObjectX` so that `bcs .divide` sat at
 * $F1FE and its fall-through at $F200 -- a taken branch across a page, one
 * cycle more per iteration, and every tank 12 to 15 pixels right. The kernel
 * had been two bytes from that since step 1. Nothing caught it: the golden
 * compares (line, register, value), a strobe's clock is only compared when one
 * side differs from the other, and both sides moved together.
 *
 * Asserted as behaviour rather than as an address, because the address is what
 * changes when anything ahead of the routine grows. Our emulator charges the
 * page-crossing cycle, so a loop straddling a page shows up here as a position.
 */
describe('positioning lands each tank where its x says, at every x', () => {
  const TANK0_X = 0; // $80
  const TANK1_X = 2; // $82
  const roms = {
    'the compiled tank-arena': () => build(compiled(SOURCE)).rom,
    'the hand-written reference kernel': () => romFor('tank-arena'),
  };

  /** Every tank that is not at its x + 3, over every x. */
  function misplaced(rom: Uint8Array): string[] {
    const machine = new Machine(rom);
    machine.runFrame();
    machine.runFrame();
    const wrong: string[] = [];
    for (let x = 0; x < 160; x++) {
      machine.riot.ram[TANK0_X] = x;
      machine.riot.ram[TANK1_X] = (x + 77) % 160; // a different iteration count
      machine.runFrame();
      const p0 = machine.tia.objects.p0;
      const p1 = machine.tia.objects.p1;
      if (p0 !== (x + 3) % 160) wrong.push(`tank0 x=${x} at ${p0}`);
      if (p1 !== (((x + 77) % 160) + 3) % 160) wrong.push(`tank1 x=${(x + 77) % 160} at ${p1}`);
    }
    return wrong;
  }

  for (const [name, rom] of Object.entries(roms)) {
    it(name, () => {
      expect(misplaced(rom()).slice(0, 6)).toEqual([]);
    });
  }

  /**
   * Whether the compiled tank-arena notices a lost `align 16` depends on where its code
   * happens to land: six bytes more of reset moved the loop off a page boundary, and it
   * stopped noticing. So here the alignment is taken out and the loop is put on a page
   * boundary, wherever the code before it ends. The control is the same loop, as
   * unaligned, four bytes short of crossing.
   */
  it('TRUTH-5: known positive, the compiled tank-arena with its divide loop across a page', () => {
    const { source } = build(compiled(SOURCE));
    const unaligned = (padding: number) => {
      const text = patchOnce(
        source,
        '    align 16\nPosObjectX subroutine',
        `${padding > 0 ? `    ds ${padding}\n` : ''}PosObjectX subroutine`,
      );
      const { rom, symbols } = assembleSource(text, 'unaligned.asm');
      const divide = symbols.get('PosObjectX.divide');
      if (divide === undefined) throw new Error('no PosObjectX.divide symbol');
      // The branch is two bytes in, and falls through to .divide + 4.
      return { rom, divide, crosses: divide >> 8 !== (divide + 4) >> 8 };
    };
    const { divide } = unaligned(0);
    const ending = (low: number) => unaligned((low - divide) & 0xff);

    const safe = ending(0xf8);
    expect([safe.divide & 0xff, safe.crosses]).toEqual([0xf8, false]);
    expect(misplaced(safe.rom)).toEqual([]);

    const across = ending(0xfc);
    expect([across.divide & 0xff, across.crosses]).toEqual([0xfc, true]);
    // 3 pixels right for each time the branch is taken: none at 0, one from x = 15.
    const wrong = misplaced(across.rom);
    expect(wrong).not.toContainEqual(expect.stringMatching(/^tank0 x=\d at /));
    expect(wrong).toContain('tank0 x=15 at 21');
    expect(wrong).toContain('tank0 x=30 at 39');
  });

  /**
   * Rally's three, at every x its bounds allow. Not past 149: PosObjectX spends
   * a third line there, which E510, E203 and the clamps all refuse.
   *
   * A STATIC build, because the game's own rules move the puck between the RAM
   * write and the strobe. The positioning code is the same: the gaps below are
   * measured on the ruled one.
   */
  it('the compiled rally, whose ball lands at x + 2', () => {
    const { rom, source } = buildStatic(compiled(RALLY));
    const { symbols } = assembleSource(source, 'rally.asm');
    const ram = (name: string) => {
      const address = symbols.get(name);
      if (address === undefined) throw new Error(`no ${name}`);
      return address - 0x80;
    };
    const machine = new Machine(rom);
    machine.runFrame();
    machine.runFrame();
    const wrong: string[] = [];
    for (let x = 0; x <= POSITIONABLE_X_MAX; x++) {
      // Three different iteration counts, each still sweeping every x.
      const at = [x, (x + 50) % (POSITIONABLE_X_MAX + 1), (x + 100) % (POSITIONABLE_X_MAX + 1)];
      const [p0 = 0, p1 = 0, ball = 0] = at;
      machine.riot.ram[ram('paddle0_x')] = p0;
      machine.riot.ram[ram('paddle1_x')] = p1;
      machine.riot.ram[ram('puck_x')] = ball;
      const { scanlines } = machine.runFrame();
      const landed = [machine.tia.objects.p0, machine.tia.objects.p1, machine.tia.objects.bl];
      const want = [p0 + 3, p1 + 3, ball + 2];
      if (landed.join() !== want.join() || scanlines !== 262)
        wrong.push(`x=${at.join()} at ${landed.join()}, ${scanlines} lines`);
    }
    expect(wrong.slice(0, 6)).toEqual([]);
  });
});

/**
 * Each landing-sweep fixture strobes HMCLR at the gap its header says it
 * measured.
 *
 * Every Stella result in docs/kernel-measurements.md about this displacement
 * is a result AT a gap -- 57 colour clocks fires for x mod 15 in {0, 1}, 60
 * fires for 0 alone -- so a fixture edited until its gap moved would go on
 * carrying a measurement it no longer makes. Our own trace records the gap
 * exactly, so the precondition is checked rather than trusted.
 */
describe('each landing-sweep fixture has the gap its measurement was made at', () => {
  function gaps(name: string) {
    const machine = new Machine(romFor(name));
    machine.runFrame();
    machine.runFrame();
    const writes = machine.runFrame({ trace: true }).writes ?? [];
    const found: { clocks: number; sameLine: boolean }[] = [];
    for (const [i, w] of writes.entries()) {
      if (w.register !== HMOVE) continue;
      const next = writes.slice(i + 1).find((n) => n.register === HMCLR || n.register === HMOVE);
      if (next?.register !== HMCLR) continue;
      found.push({
        clocks: (next.line - w.line) * 228 + (next.clock - w.clock),
        sameLine: next.line === w.line,
      });
    }
    return found;
  }

  it('landing-sweep-second: 57 colour clocks, on the HMOVE line', () => {
    expect(gaps('landing-sweep-second')).toEqual([{ clocks: 57, sameLine: true }]);
  });

  it('landing-sweep-second-zp: 60 colour clocks, on the HMOVE line', () => {
    expect(gaps('landing-sweep-second-zp')).toEqual([{ clocks: 60, sameLine: true }]);
  });

  it('landing-sweep-separated: HMCLR on a later line than the HMOVE', () => {
    const found = gaps('landing-sweep-separated');
    expect(found.length).toBe(1);
    expect(found[0]?.sameLine).toBe(false);
  });
});

/**
 * The shipped ROMs strobe HMCLR at exactly the gaps the remedy was verified at.
 *
 * The separated fixtures read undisturbed in Stella at all fifteen residues:
 * `landing-sweep-separated.asm` at 258 colour clocks, and the zero-page variant
 * at 261. Those numbers are what the Stella result is ABOUT. If the compiled
 * ROM ran at some other gap, "verified in Stella" would be an analogy rather
 * than a measurement of the thing shipped, so the link is asserted.
 */
describe('the shipped ROMs use the gaps the remedy was verified at', () => {
  // Rally's second gap in vertical blank is the HUD's last call to the PUCK's,
  // whose x is a RAM byte, so it is the zero-page gap and not the immediate one.
  const roms: Record<string, { rom: () => Uint8Array; inVblank: number[] }> = {
    'the compiled tank-arena': { rom: () => build(compiled(SOURCE)).rom, inVblank: [258] },
    'the hand-written reference kernel': { rom: () => romFor('tank-arena'), inVblank: [258] },
    'the compiled rally': { rom: () => build(compiled(RALLY)).rom, inVblank: [258, 261] },
  };
  for (const [name, { rom, inVblank }] of Object.entries(roms)) {
    it(name, () => {
      const machine = new Machine(rom());
      machine.runFrame();
      machine.runFrame();
      const writes = machine.runFrame({ trace: true }).writes ?? [];
      const gaps: { from: number; to: number; clocks: number }[] = [];
      for (const [i, w] of writes.entries()) {
        if (w.register !== HMOVE) continue;
        const next = writes.slice(i + 1).find((n) => n.register === HMCLR || n.register === HMOVE);
        if (next?.register !== HMCLR) continue;
        gaps.push({
          from: w.line,
          to: next.line,
          clocks: (next.line - w.line) * 228 + (next.clock - w.clock),
        });
      }
      // A pair is "one call, then the next" only when both ends sit in the same
      // region. The HUD's last HMOVE pairs with the band transition's first HMCLR
      // thousands of clocks later; that is two sequences, not one gap.
      const visibleEnd = NTSC_FIRST_VISIBLE_LINE + 192;
      const inBlank = (line: number) => line < NTSC_FIRST_VISIBLE_LINE;
      const inVisible = (line: number) => line >= NTSC_FIRST_VISIBLE_LINE && line < visibleEnd;
      const blank = gaps.filter((g) => inBlank(g.from) && inBlank(g.to)).map((g) => g.clocks);
      const transition = gaps
        .filter((g) => inVisible(g.from) && inVisible(g.to))
        .map((g) => g.clocks);
      // 258 is landing-sweep-separated.asm's gap, 261 the zero-page variant's.
      expect(blank).toEqual(inVblank);
      expect(transition).toEqual([261]); // landing-sweep-second-zp.asm plus the line
    });
  }
});

/**
 * Every fixture's copy of `PosObjectX` keeps its divide loop on one page.
 *
 * The older fixtures carry the compiler's routine less its `align 16`, because adding
 * it now would change bytes Stella has already measured. What the alignment
 * guarantees is therefore checked here instead: a fixture whose `bcs .divide`
 * crossed a page would run a cycle slow per iteration, and every measurement
 * made with it at x >= 15 would be three pixels per divide step out. Checked on
 * 2026-12-14 after the reference kernel was found two bytes from exactly that;
 * all fourteen were safe, so no recorded result is contaminated.
 */
describe('every fixture keeps its positioning loop on one page', () => {
  it('in every registered ROM that carries PosObjectX', () => {
    const checked: string[] = [];
    const crossing: string[] = [];
    for (const [name, path] of Object.entries(ROM_SOURCES)) {
      const { symbols } = assembleSource(fixtureSource(name), path, {
        includeDirs: ['kernels/include'],
      });
      const divide = symbols.get('PosObjectX.divide');
      if (divide === undefined) continue; // this ROM positions nothing
      checked.push(name);
      if (divide >> 8 !== (divide + 4) >> 8)
        crossing.push(`${name}: bcs at ${(divide + 2).toString(16)}`);
    }
    // Fourteen carried the routine on 2026-12-14. Asserted first, so that a
    // symbol renamed out from under this lookup cannot pass it by finding none.
    expect(checked.length).toBeGreaterThanOrEqual(14);
    expect(crossing).toEqual([]);
  });

  /**
   * PosLaneX, the lane-crossing boundary routine, has TWO divide loops: one for
   * x below 150 and one for 150 to 159. Either crossing a page would put every
   * car it places 3 pixels right per divide step. Both are checked, and the
   * check is held to a copy pushed across a page, so it is not the test that
   * cannot fail.
   */
  it("and PosLaneX's two divide loops, in every registered ROM that carries it", () => {
    const loops = (source: string, path: string) => {
      const { symbols } = assembleSource(source, path, { includeDirs: ['kernels/include'] });
      return ['PosLaneX.divide', 'PosLaneX.farDivide'].map((label) => ({
        label,
        at: symbols.get(label),
      }));
    };
    const crosses = (at: number) => at >> 8 !== (at + 4) >> 8;
    const checked: string[] = [];
    const crossing: string[] = [];
    for (const [name, path] of Object.entries(ROM_SOURCES)) {
      const found = loops(fixtureSource(name), path);
      if (found.every((l) => l.at === undefined)) continue; // no PosLaneX here
      checked.push(name);
      for (const { label, at } of found) {
        if (at === undefined) crossing.push(`${name}: no ${label}`);
        else if (crosses(at)) crossing.push(`${name}: ${label} at ${at.toString(16)}`);
      }
    }
    expect(checked).toContain('lane-position');
    expect(crossing).toEqual([]);

    // Known-positive: lane-position with PosLaneX moved 244 bytes into a
    // page, so `.divide` sits at 253 and its `bcs` falls through onto the next.
    const path = ROM_SOURCES['lane-position'] ?? '';
    const pushed = loops(
      replaceOnce(
        fixtureSource('lane-position'),
        '    align 16\nPosLaneX subroutine',
        '    align 256\n    ds 244\nPosLaneX subroutine',
      ),
      path,
    );
    expect(pushed.filter((l) => l.at !== undefined && crosses(l.at)).map((l) => l.label)).toEqual([
      'PosLaneX.divide',
    ]);
  });
});

/** Replace text that must occur exactly once, so a patch cannot silently miss. */
function replaceOnce(source: string, from: string | RegExp, to: string): string {
  const count =
    typeof from === 'string'
      ? source.split(from).length - 1
      : (source.match(new RegExp(from.source, `${from.flags.replace('g', '')}g`)) ?? []).length;
  if (count !== 1) throw new Error(`expected one ${String(from)}, found ${count}`);
  return source.replace(from, to);
}

/**
 * Lane crossing's lane boundary, `tests/fixtures/tia/lane-position.asm`: one
 * boundary between two flat lanes, P1 placed at CAR_X by PosLaneX, P0 placed
 * once in vertical blank. The predictions are in the fixture's header,
 * committed before it first ran, and the results are in
 * docs/kernel-measurements.md, "Lane crossing's lane kernel".
 *
 * PosObjectX spends a third line for x >= 150. A car may stand anywhere from
 * 0 to 159, so the lane routine must not: these hold it to two lines and to
 * PosObjectX's landing, x + 3, wrapped.
 */
describe('PosLaneX holds a lane boundary to two lines for every x from 0 to 159', () => {
  const PATH = ROM_SOURCES['lane-position'] ?? '';
  const FROG_PIXEL = 79; // FROG_X = 76, placed by PosObjectX at x + 3

  function lanePosition(x: number, ...edits: [string, string][]): string {
    let source = replaceOnce(fixtureSource('lane-position'), /^CAR_X {8}= \d+$/m, `CAR_X = ${x}`);
    for (const [from, to] of edits) source = replaceOnce(source, from, to);
    return source;
  }

  /** One frame's boundary, read from its trace, after two frames to settle. */
  function boundary(source: string) {
    const { rom } = assembleSource(source, PATH, { includeDirs: ['kernels/include'] });
    const machine = new Machine(rom);
    machine.runFrame();
    machine.runFrame();
    const frame = machine.runFrame({ trace: true });
    const first = frame.vsyncLines + frame.vblankLines;
    const visible = (name: string) =>
      (frame.writes ?? [])
        .filter((w) => w.line >= first && registerName(w.register) === name)
        .map((w) => ({ line: w.line - first, clock: w.clock }));
    const rows = drawn(frame);
    const laneB = rows.p1.map((r) => r.line - first);
    return {
      frame,
      resp1: visible('RESP1'),
      hmove: visible('HMOVE'),
      laneBFirst: laneB.length > 0 ? Math.min(...laneB) : null,
      p1: [...new Set(rows.p1.map((r) => r.pixel))],
      p1Rows: rows.p1.length,
      p0: [...new Set(rows.p0.map((r) => r.pixel))],
    };
  }

  const NEAR_NOP = "    nop                     ; 2: RESP1 completes on PosObjectX's cycle\n";
  const FAR_NOP = '    nop                     ; cycles 75 and 76: the end of line 1\n';
  const TO_POSOBJECTX: [string, string] = ['    jsr PosLaneX ', '    ldx #1\n    jsr PosObjectX '];

  it('PosLaneX places P1 at (x + 3) mod 160 for every x from 0 to 159', () => {
    let ran = 0;
    const wrong: string[] = [];
    for (let x = 0; x < 160; x += 1) {
      const b = boundary(lanePosition(x));
      ran += 1;
      // Read through drawn(): 94 lit rows in lane B, all at one pixel.
      if (b.p1Rows !== 94 || b.p1.join() !== String((x + 3) % 160))
        wrong.push(`x=${x}: P1 at ${b.p1.join()} on ${b.p1Rows} rows`);
      if (b.p0.join() !== String(FROG_PIXEL)) wrong.push(`x=${x}: P0 at ${b.p0.join()}`);
    }
    expect(ran).toBe(160);
    expect(wrong).toEqual([]);

    // Known-positives. Without the nop ahead of RESP1 the strobe is 2 cycles
    // early and the car 6 pixels left. Without HMCLR, HMP0 still holds
    // FROG_X's "left 5" and the boundary's HMOVE moves the frog to 74.
    expect(boundary(lanePosition(60, [NEAR_NOP, ''])).p1).toEqual([57]);
    expect(boundary(lanePosition(155, ['    nop\n    sta RESP1 ', '    sta RESP1 '])).p1).toEqual([
      152,
    ]);
    const noHmclr = lanePosition(60, [
      '    sta HMCLR               ; on the lane',
      '    nop                     ; on the lane',
    ]);
    expect(boundary(noHmclr).p0).toEqual([74]);
  });

  it('a lane boundary is 2 lines at every x, and the frame 262', () => {
    const named = [0, 149, 150, 153, 156, 159];
    const sweep = Array.from({ length: 160 }, (_, x) => x);
    const wrong: string[] = [];
    for (const x of [...named, ...sweep]) {
      const b = boundary(lanePosition(x));
      const f = b.frame;
      const split = [f.vsyncLines, f.vblankLines, f.visibleLines, f.overscanLines].join('/');
      if (f.scanlines !== 262 || split !== '3/37/192/30') wrong.push(`x=${x}: ${split}`);
      // Lane A's last line is 95; the boundary is 96 and 97; lane B begins on 98.
      const lines = [b.resp1.map((w) => w.line).join(), b.hmove.map((w) => w.line).join()];
      if (lines.join(' ') !== '96 97' || b.laneBFirst !== 98)
        wrong.push(`x=${x}: RESP1 ${lines[0]}, HMOVE ${lines[1]}, lane B from ${b.laneBFirst}`);
    }
    expect(wrong).toEqual([]);
  });

  it('HMOVE is strobed at cycle 3 of the line after the strobe, at x 149 and at 150', () => {
    const near = boundary(lanePosition(149));
    const far = boundary(lanePosition(150));
    for (const b of [near, far]) {
      expect(b.resp1).toHaveLength(1);
      expect(b.hmove).toHaveLength(1);
      expect(b.hmove[0]?.line).toBe((b.resp1[0]?.line ?? -1) + 1);
    }
    // Clock 6 is cycle 3: the same clock PosObjectX's HMOVE has in every
    // compiled ROM. The strobes are 3 * (5k + 18), k = floor(x / 15) + 1.
    expect(near.hmove[0]?.clock).toBe(6);
    expect(far.hmove[0]?.clock).toBe(near.hmove[0]?.clock);
    expect([near.resp1[0]?.clock, far.resp1[0]?.clock]).toEqual([204, 219]);

    // Known-positive: one more nop on the far path, and HMOVE is at clock 12.
    const late = boundary(lanePosition(150, [FAR_NOP, `${FAR_NOP}    nop\n`]));
    expect(late.hmove[0]?.clock).toBe(12);
  });

  it('PosObjectX in the same boundary at x 150 gives 263 lines', () => {
    // The in-suite known-positive for the sweep: the routine the lanes must not
    // use, in the same place, built from the same source.
    const at150 = boundary(lanePosition(150, TO_POSOBJECTX)).frame;
    expect([at150.scanlines, at150.visibleLines]).toEqual([263, 193]);
    // And the swap alone adds nothing below 150.
    const at149 = boundary(lanePosition(149, TO_POSOBJECTX)).frame;
    expect([at149.scanlines, at149.visibleLines]).toEqual([262, 192]);
  });
});

/**
 * Rally's phase-B fixtures position in the separated shape, at the gaps the
 * remedy was verified at.
 *
 * Their measurements are only about rally if their positioning sequence is the
 * one the compiler will emit: HUD glyphs then the ball in vertical blank from
 * immediates (258 colour clocks, `landing-sweep-separated.asm`'s gap), and the
 * paddles at the visible boundary from zero page (261, the zero-page variant's
 * gap plus its line). The design asked for rally's own transition to be
 * checked, not inferred from tank-arena's, and this is that check.
 */
describe("rally's phase-B fixtures separate their positioning calls", () => {
  function gapsByRegion(name: string) {
    const machine = new Machine(romFor(name));
    machine.runFrame();
    machine.runFrame();
    const writes = machine.runFrame({ trace: true }).writes ?? [];
    const blank: number[] = [];
    const visible: number[] = [];
    for (const [i, w] of writes.entries()) {
      if (w.register !== HMOVE) continue;
      const next = writes.slice(i + 1).find((n) => n.register === HMCLR || n.register === HMOVE);
      if (next?.register !== HMCLR) continue;
      const clocks = (next.line - w.line) * 228 + (next.clock - w.clock);
      const inBlank = (line: number) => line < NTSC_FIRST_VISIBLE_LINE;
      if (inBlank(w.line) && inBlank(next.line)) blank.push(clocks);
      else if (!inBlank(w.line) && !inBlank(next.line)) visible.push(clocks);
    }
    return { blank, visible };
  }

  for (const name of ['ball-in-vblank', 'paddles-and-ball-1line', 'paddles-and-ball-2line']) {
    it(`${name}: 258 twice in vertical blank, 261 at the boundary`, () => {
      expect(gapsByRegion(name)).toEqual({ blank: [258, 258], visible: [261] });
    });
  }

  // The reference loads the ball's x from RAM, as the compiler will for an
  // actor that moves, so its second vertical-blank gap is the zero-page one.
  it('rally-field: 258 then 261 in vertical blank, 261 at the boundary', () => {
    expect(gapsByRegion('rally-field')).toEqual({ blank: [258, 261], visible: [261] });
  });

  // Its boundary loads x from immediates, so both regions run at 258: a full
  // line and more after each HMOVE, never the same line.
  it('ball-and-paddles-separated: 258 between every pair, in both regions', () => {
    expect(gapsByRegion('ball-and-paddles-separated')).toEqual({
      blank: [258, 258],
      visible: [258, 258],
    });
  });
});
