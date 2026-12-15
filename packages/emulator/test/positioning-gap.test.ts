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
    });
  }
});
