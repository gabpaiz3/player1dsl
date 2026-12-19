import { readFileSync } from 'node:fs';
import { assembleSource } from '@player1dsl/assembler';
import { build, buildStatic, check } from '@player1dsl/compiler';
import { parse } from '@player1dsl/parser';
import { NTSC_FIRST_VISIBLE_LINE, POSITIONABLE_X_MAX } from '@player1dsl/runtime';
import { describe, expect, it } from 'vitest';
import { Machine } from '../src/index.ts';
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

  for (const [name, rom] of Object.entries(roms)) {
    it(name, () => {
      const machine = new Machine(rom());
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
      expect(wrong.slice(0, 6)).toEqual([]);
    });
  }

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
