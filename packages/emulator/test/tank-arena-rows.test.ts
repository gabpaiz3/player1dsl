import { readFileSync } from 'node:fs';
import { assembleSource } from '@player1dsl/assembler';
import { build, buildStatic, check } from '@player1dsl/compiler';
import { parse } from '@player1dsl/parser';
import { describe, expect, it } from 'vitest';
import { Machine } from '../src/index.ts';
import { registerName } from '../src/trace.ts';

/**
 * tank-arena's vertical bounds, held to what the TANK kernel actually draws.
 *
 * The bounds come from the ledger's field lines, but the field's first loop
 * line renders the entry row's zeros, so an object can first be drawn one line
 * later. Until 2026-12-17 the bound ignored that for this kernel: at the up
 * clamp's resting value (158) a tank drew 7 of its 8 rows. The ball kernel's
 * twin of this test is in rally-field-emitted.test.ts.
 *
 * Measured here rather than derived: the clamp constants are read from the
 * compiled source, and the rows from a traced frame of a static build, so no
 * rule moves the tank between the write and the frame.
 */

const SOURCE = 'examples/tank-arena/tank-arena.p1';
const game = check(parse(readFileSync(SOURCE, 'utf8'), SOURCE));

/** The constant a clamp compares against, by variable and branch. */
function clamp(source: string, variable: string, branch: 'bcc' | 'bcs'): number {
  const lines = source.split('\n').map((l) => l.trim());
  const found = lines.flatMap((line, i) =>
    line === `ldx ${variable}` && lines[i + 2]?.startsWith(branch)
      ? [Number(lines[i + 1]?.replace('cpx #', ''))]
      : [],
  );
  expect(found.length, `${variable} ${branch}`).toBe(1);
  return found[0] ?? Number.NaN;
}

// An upper bound rests on its constant; a lower one rests one below it
// (`cpx / bcc / dec`). See rules.ts.
const ruled = build(game).source;
const yMax = clamp(ruled, 'tank0_y', 'bcs');
const yMin = clamp(ruled, 'tank0_y', 'bcc') - 1;

const still = buildStatic(game);
const { symbols } = assembleSource(still.source, 'tank-arena-static.asm');
const field = still.ledger.rows.find((r) => r.kind === 'loop');

/** How many field lines show tank0 when its y is held at `y`. */
function shown(y: number): number {
  if (!field) throw new Error('tank-arena has no loop row');
  const address = symbols.get('tank0_y');
  if (address === undefined) throw new Error('no tank0_y');
  const machine = new Machine(still.rom);
  machine.runFrame(); // reset runs here and writes the ROM's own defaults
  machine.riot.ram[address - 0x80] = y;
  machine.runFrame();
  const frame = machine.runFrame({ trace: true });
  const writes = (frame.writes ?? []).filter((w) => registerName(w.register) === 'GRP0');
  let value = 0;
  let count = 0;
  for (let line = field.firstLine; line <= field.lastLine; line++) {
    for (const w of writes) if (w.line === line) value = w.value;
    if (value !== 0) count++;
  }
  return count;
}

describe("tank-arena's vertical bounds", () => {
  it('reads both clamps, so the comparisons below are not vacuous', () => {
    expect([yMin, yMax]).toEqual([9, 157]);
  });

  // Mid-field the whole sprite shows. Every row of the tank is non-zero, so
  // this is its height, and it is what each bound below must match.
  const whole = shown(100);

  it('draws a whole tank mid-field', () => {
    expect(whole).toBe(8);
  });

  it('draws a tank whole at yMin and yMax, and loses a row one step past either', () => {
    expect([yMax, yMax + 1, yMin, yMin - 1].map(shown)).toEqual([
      whole,
      whole - 1,
      whole,
      whole - 1,
    ]);
  });
});
