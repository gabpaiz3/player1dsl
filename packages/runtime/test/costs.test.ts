import { describe, expect, it } from 'vitest';
import { entryById, positionLines, repositionLines } from '../src/index.ts';

describe('positionLines', () => {
  // Two lines per object for the strobe, plus one `sta WSYNC` BETWEEN calls --
  // n - 1 of them -- so that no call strobes HMCLR on the line the previous
  // call's HMOVE was strobed on. Back to back, that displaced the first object
  // 22 or 23 pixels in Stella (docs/kernel-measurements.md). The WSYNC is what
  // removed it, and it is not free.
  it('charges 3n - 1 lines to position n objects', () => {
    expect(positionLines(1)).toBe(2);
    expect(positionLines(2)).toBe(5);
    expect(positionLines(5)).toBe(14);
  });

  // 3n - 1 is -1 at n = 0, and `build.ts` calls this with the first band's
  // binding count directly. A band holding nothing must cost nothing, not
  // refund a line.
  it('charges nothing when there is nothing to position', () => {
    expect(positionLines(0)).toBe(0);
  });
});

describe('repositionLines', () => {
  // MEASURED, and visible in tests/goldens/tank-arena.trace frame 0: the
  // HUD -> field boundary repositions 2 objects and occupies frame lines
  // 52-56, which is 5 lines. Two per object for the RESPx strobe, plus one to
  // absorb the HMOVE comb on a line whose background can hide it.
  //
  // REVISED 2026-12-14 to 3n: the calls are now separated by one line each,
  // because back to back the next call's HMCLR shared the previous HMOVE's
  // line and Stella displaced the first object. The boundary is `positionLines`
  // plus the comb line, which is 6 for two objects, frame lines 52-57.
  it('charges 3n visible lines to reposition n objects', () => {
    expect(repositionLines(2)).toBe(6);
    expect(repositionLines(1)).toBe(3);
  });

  // A boundary that repositions nothing costs nothing. Without this the ledger
  // would charge a phantom line to every band boundary in a game that has no
  // movable objects in one of its bands.
  it('charges nothing when no object needs repositioning', () => {
    expect(repositionLines(0)).toBe(0);
  });
});

describe('template entry costs', () => {
  // THE correction this plan carries. The step-3 design predicted that every
  // region change following a loop exit costs one line. The trace shows the
  // reference ROM's TWO such boundaries costing 1 and 0, so the cost belongs to
  // the template rather than to a general rule. See the design doc's
  // 2026-08-21 correction note.
  it('charges the field kernel one entry line because it primes data a line ahead', () => {
    expect(entryById('two-sprite-static-field')?.cost.entryLines).toBe(1);
  });

  it('charges a solid run zero entry lines because its registers are valid from its first line', () => {
    expect(entryById('solid-run')?.cost.entryLines).toBe(0);
  });

  it('charges the score band zero entry lines', () => {
    expect(entryById('bcd-score-band')?.cost.entryLines).toBe(0);
  });

  // Guard against the vacuous-pass class from testing.md 3: every assertion
  // above reads through entryById, which returns undefined for a typo and would
  // make `?.cost.entryLines` undefined -- and `expect(undefined).toBe(0)` fails,
  // but a future `toBe(undefined)` would not. Assert the lookup works.
  it('resolves every declared entry by id', () => {
    for (const id of ['two-sprite-static-field', 'solid-run', 'bcd-score-band']) {
      expect(entryById(id), `entry ${id} is missing`).toBeDefined();
    }
    expect(entryById('no-such-template')).toBeUndefined();
  });
});
