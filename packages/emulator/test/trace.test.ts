import { readFileSync } from 'node:fs';
import { build, check } from '@player1dsl/compiler';
import { parse } from '@player1dsl/parser';
import { describe, expect, it } from 'vitest';
import { findLateWrites, formatWrite, Machine, registerName, SWCHA_IDLE } from '../src/index.ts';
import { romFor } from './support/roms.ts';

function tracedFrame(name: string) {
  const machine = new Machine(romFor(name));
  machine.runFrame();
  machine.runFrame();
  return machine.runFrame({ trace: true });
}

describe('TIA write tracing', () => {
  it('records every write with the beam position it landed on', () => {
    const frame = tracedFrame('tank-arena');
    expect(frame.writes).toBeDefined();
    const writes = frame.writes ?? [];
    expect(writes.length).toBeGreaterThan(400);
    for (const write of writes) {
      expect(write.line).toBeGreaterThanOrEqual(0);
      expect(write.clock).toBeGreaterThanOrEqual(0);
      expect(write.clock).toBeLessThan(228);
      // pixel is -1 in blank, otherwise the visible column
      expect(write.pixel).toBeGreaterThanOrEqual(-1);
      expect(write.pixel).toBeLessThan(160);
    }
  });

  it('resolves register names', () => {
    expect(registerName(0x0d)).toBe('PF0');
    expect(registerName(0x1b)).toBe('GRP0');
    expect(registerName(0x2a)).toBe('HMOVE');
  });

  /**
   * The detector is proved against a KNOWN-POSITIVE case first. "Zero late
   * writes on a clean kernel" is worthless on its own -- a detector that never
   * fires would pass it too.
   */
  it('catches a deliberately late playfield write', () => {
    const frame = tracedFrame('late-write');
    const late = findLateWrites(frame.writes ?? []);
    expect(late.length).toBeGreaterThan(100); // once per visible line
    const example = late[0];
    expect(example).toBeDefined();
    if (example) {
      expect(registerName(example.register)).toBe('PF0');
      expect(example.pixel).toBeGreaterThanOrEqual(example.deadlinePixel);
      expect(formatWrite(example)).toContain('PF0');
    }
  });

  /**
   * The boundary itself: a write AT the pixel the beam first reads is late, one
   * pixel earlier is in time. For a fixed deadline and for an object's, and here
   * as well as in golden.test.ts because this function makes its own comparison.
   */
  it('calls a write on the read pixel late, and one a pixel earlier in time', () => {
    const write = { line: 60, value: 0x02, clock: 0 };
    const pf1 = (pixel: number) => ({ ...write, register: 0x0e, pixel });
    const enabl = (pixel: number) => ({ ...write, register: 0x1f, pixel, readPixel: 26 });
    const late = findLateWrites([pf1(15), pf1(16), enabl(25), enabl(26)]);
    expect(late.map((w) => [registerName(w.register), w.pixel, w.deadlinePixel])).toEqual([
      ['PF1', 16, 16],
      ['ENABL', 26, 26],
    ]);
  });

  /**
   * And only then is the clean case meaningful. Every band-transition defect in
   * the reference kernel -- the bottom-right sliver, the missing score row, the
   * left-edge notch -- was exactly this, and each took a round of screenshots
   * and human inspection to find. This assertion covers all three in one run.
   */
  it('finds no late playfield writes in the corrected reference kernel', () => {
    const frame = tracedFrame('tank-arena');
    expect(findLateWrites(frame.writes ?? []).map(formatWrite)).toEqual([]);
  });

  /**
   * The two GRP clears at the topWall -> field boundary land in the visible
   * region, at pixels 7 and 16. Until 2026-12-19 an opt-in check held GRP0 and
   * GRP1 to a fixed pixel 0 and flagged both, and this test recorded them as
   * known-benign by hand. Held to where the tanks are, at 43 and 113, they are
   * in time. Asserted with both numbers, so a clear that moved or a deadline
   * that stopped being read from the object still has to be looked at.
   */
  it('judges the two visible GRP clears against where each tank is, and finds them in time', () => {
    const writes = tracedFrame('tank-arena').writes ?? [];
    const visible = writes.filter((w) => w.readPixel !== undefined);
    expect(visible.map((w) => [registerName(w.register), w.pixel, w.readPixel, w.value])).toEqual([
      ['GRP0', 7, 43, 0],
      ['GRP1', 16, 113, 0],
    ]);
    expect(findLateWrites(writes)).toEqual([]);
  });

  /**
   * FOUND 2026-12-19, when the deadline became position-aware, and recorded
   * rather than tuned away. Near the left wall the same two clears are LATE:
   * the beam is already on the tank when they land. Nothing shows, because
   * each rewrites the $00 the register already held, so the picture is right by
   * what the register held and not by when it was written. The golden's script
   * never drives a tank there, which is why its 90 frames compare clean.
   *
   * GRP1 in both ROMs; GRP0 only in the compiled one, whose left bound is 1
   * (pixel 4) where the reference's is 7 (pixel 10).
   */
  it('flags the same clears once a tank is at the left wall, where they change nothing', () => {
    const path = 'examples/tank-arena/tank-arena.p1';
    const compiled = build(check(parse(readFileSync(path, 'utf8'), path))).rom;
    const atTheWall = (rom: Uint8Array) => {
      const machine = new Machine(rom);
      for (let i = 0; i < 150; i += 1) machine.runFrame({ swcha: SWCHA_IDLE & ~0x44 });
      const writes = machine.runFrame({ swcha: SWCHA_IDLE & ~0x44, trace: true }).writes ?? [];
      return findLateWrites(writes).map((late) => {
        const at = writes.findIndex((w) => w.line === late.line && w.clock === late.clock);
        const held = writes.slice(0, at).filter((w) => w.register === late.register);
        return [
          registerName(late.register),
          late.pixel,
          late.deadlinePixel,
          held.at(-1)?.value,
          late.value,
        ];
      });
    };
    // [register, landed at, first read at, held before, written]
    expect(atTheWall(romFor('tank-arena'))).toEqual([['GRP1', 16, 10, 0, 0]]);
    expect(atTheWall(compiled)).toEqual([
      ['GRP0', 7, 4, 0, 0],
      ['GRP1', 16, 4, 0, 0],
    ]);
  });
});
