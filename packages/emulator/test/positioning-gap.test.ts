import { readFileSync } from 'node:fs';
import { build, check } from '@player1dsl/compiler';
import { parse } from '@player1dsl/parser';
import { NTSC_FIRST_VISIBLE_LINE } from '@player1dsl/runtime';
import { describe, expect, it } from 'vitest';
import { Machine } from '../src/index.ts';
import { romFor } from './support/roms.ts';

const HMOVE = 0x2a;
const HMCLR = 0x2b;
const SOURCE = 'examples/tank-arena/tank-arena.p1';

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
  const roms = {
    'the compiled tank-arena': () => build(check(parse(readFileSync(SOURCE, 'utf8'), SOURCE))).rom,
    'the hand-written reference kernel': () => romFor('tank-arena'),
  };

  for (const [name, rom] of Object.entries(roms)) {
    describe(name, () => {
      it('in vertical blank', () => {
        const pairs = hmovePairs(rom(), 0, NTSC_FIRST_VISIBLE_LINE);
        // Two HUD glyphs, two calls, two HMOVEs. Asserted first: a trace that
        // found no HMOVE at all would pass the check below vacuously.
        expect(pairs.length).toBe(2);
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
    'the compiled tank-arena': () => build(check(parse(readFileSync(SOURCE, 'utf8'), SOURCE))).rom,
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
