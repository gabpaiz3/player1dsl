import { readFileSync } from 'node:fs';
import { assembleSource } from '@player1dsl/assembler';
import { build, check } from '@player1dsl/compiler';
import { parse } from '@player1dsl/parser';
import { describe, expect, it } from 'vitest';
import { silent } from '../../compiler/test/support/silent.ts';
import { Machine } from '../src/index.ts';

/**
 * Rally's rules, lowered by phase D, run in the emulator.
 *
 * Compiled from `tests/fixtures/p1/rally-surface.p1` and variants of it.
 * `rally-behaviour.test.ts` plays `examples/rally/` and holds it to the same
 * assembly as the fixture. Each test here stages a position in RAM between
 * frames and reads RAM back after each one. RAM rather than the trace because
 * the subject is the rule's arithmetic -- where the clamp rests, when the edge
 * fires, what the negation stores -- and those bytes are what the rules write;
 * `rally-field-emitted.test.ts` already holds the drawn position to the bytes.
 * Every address comes from the compiled ROM's own symbols, and every bound
 * from the clamps the build emitted, so neither is restated here.
 *
 * Every frame these tests run is asserted to be 262 lines, because a rule body
 * that ran long would show up only on the frames it runs.
 */

const SURFACE = 'tests/fixtures/p1/rally-surface.p1';
const surface = () => readFileSync(SURFACE, 'utf8');

/** The surface with its rules replaced, after asserting the rules are there to replace. */
function withRules(rules: string): string {
  const text = silent(surface());
  expect(text).toContain('\nevery frame:\n  paddle0 moves vertically');
  return text.replace(/\nevery frame:[\s\S]*$/, `\n${rules}`);
}

const MOVE = 'every frame:\n  puck moves by velocity within field\n';

interface Bounds {
  readonly xMin: number;
  readonly xMax: number;
  readonly yMin: number;
  readonly yMax: number;
}

class Run {
  readonly machine: Machine;
  readonly symbols: ReadonlyMap<string, number>;
  readonly source: string;
  readonly lengths: number[] = [];

  constructor(text: string) {
    const result = build(check(parse(text, SURFACE)));
    this.source = result.source;
    this.symbols = assembleSource(result.source, 'rally-rules.asm').symbols;
    this.machine = new Machine(result.rom);
    // Frame 0 is cut short by reset. Frame 1 is a whole one, and the rules run
    // in it; neither is recorded.
    this.machine.runFrame();
    this.machine.runFrame();
  }

  private address(name: string): number {
    const address = this.symbols.get(name);
    if (address === undefined) throw new Error(`the ROM has no symbol ${name}`);
    return address - 0x80;
  }

  read(name: string): number {
    return this.machine.riot.ram[this.address(name)] ?? -1;
  }

  /** An int8 read back as the signed value it holds. */
  signed(name: string): number {
    const byte = this.read(name);
    return byte >= 0x80 ? byte - 0x100 : byte;
  }

  write(values: Readonly<Record<string, number>>): void {
    for (const [name, value] of Object.entries(values)) {
      this.machine.riot.ram[this.address(name)] = value & 0xff;
    }
  }

  frame(swcha?: number): void {
    this.lengths.push(this.machine.runFrame(swcha === undefined ? {} : { swcha }).scanlines);
  }

  /** `name` after each of `frames` frames. */
  track(name: string, frames: number): number[] {
    return Array.from({ length: frames }, () => {
      this.frame();
      return this.read(name);
    });
  }

  /**
   * The puck's bounds, from the clamps this build emitted: a lower bound rests
   * one below its constant (`cpx / bcc / dec`), an upper on it.
   */
  bounds(): Bounds {
    const lines = this.source.split('\n').map((l) => l.split(';')[0]?.trim() ?? '');
    const clamp = (variable: string, branch: string) => {
      const found = lines.flatMap((line, i) =>
        line === `ldx ${variable}` && lines[i + 2]?.startsWith(branch)
          ? [Number(lines[i + 1]?.replace('cpx #', ''))]
          : [],
      );
      expect(found, `${variable} ${branch}`).toHaveLength(1);
      return found[0] ?? Number.NaN;
    };
    return {
      xMin: clamp('puck_x', 'bcc') - 1,
      xMax: clamp('puck_x', 'bcs'),
      yMin: clamp('puck_y', 'bcc') - 1,
      yMax: clamp('puck_y', 'bcs'),
    };
  }

  /** Every frame so far was 262 lines. */
  steady(): void {
    expect(this.lengths.length).toBeGreaterThan(0);
    expect([...new Set(this.lengths)]).toEqual([262]);
  }
}

describe('a move by velocity in a borderless field', () => {
  const bounce = new Run(
    withRules(
      `${MOVE}\n` +
        'when puck touches field left or right:\n  puck.vx = -puck.vx\n\n' +
        'when puck touches field top or bottom:\n  puck.vy = -puck.vy\n',
    ),
  );
  const b = bounce.bounds();

  it('is clamped where the field allows: x from 0 to 149', () => {
    expect([b.xMin, b.xMax]).toEqual([0, 149]);
    expect(b.yMin).toBeLessThan(b.yMax);
  });

  it('moves the puck at all, on both axes, so the reversals below are not vacuous', () => {
    bounce.write({ puck_x: 80, puck_y: 90, puck_vx: 1, puck_vy: -1 });
    bounce.frame();
    expect([bounce.read('puck_x'), bounce.read('puck_y')]).toEqual([81, 89]);
    bounce.steady();
  });

  /**
   * Three steps to the bound, a frame on it, three back. The rest is where the
   * clamp leaves it: the edge event fires there and reverses the component on
   * the same frame, so the next step is outward. Never past it, and never the
   * wrap an `adc` and an unsigned clamp would give at x = 0.
   */
  it.each([
    ['left', 'puck_x', 'puck_vx', -1, () => b.xMin],
    ['right', 'puck_x', 'puck_vx', 1, () => b.xMax],
    ['top', 'puck_y', 'puck_vy', 1, () => b.yMax],
    ['bottom', 'puck_y', 'puck_vy', -1, () => b.yMin],
  ] as const)(
    'reverses at the %s bound and goes no further',
    (_, coordinate, component, sign, rest) => {
      const edge = rest();
      // The other axis well away from its own edges for the seven frames.
      bounce.write({ puck_x: 80, puck_y: 90, puck_vx: 1, puck_vy: 1 });
      bounce.write({ [coordinate]: edge - 3 * sign, [component]: sign });
      const path = bounce.track(coordinate, 7);
      expect(path).toEqual([2, 1, 0, 1, 2, 3, 4].map((d) => edge - d * sign));
      expect(bounce.signed(component)).toBe(-sign);
      bounce.steady();
    },
  );

  /** The design's own case: x = 0 with vx = -1 must not reach 255. */
  it('holds x = 0 against vx = -1 with no edge rule to reverse it, and never wraps', () => {
    const run = new Run(withRules(MOVE));
    run.write({ puck_x: 0, puck_y: 90, puck_vx: -1, puck_vy: 1 });
    expect(run.track('puck_x', 30)).toEqual(Array.from({ length: 30 }, () => 0));
    run.steady();
  });

  it('holds x = 149 against vx = 1, short of the third positioning line', () => {
    const run = new Run(withRules(MOVE));
    run.write({ puck_x: 149, puck_y: 90, puck_vx: 1, puck_vy: 1 });
    expect(run.track('puck_x', 30)).toEqual(Array.from({ length: 30 }, () => 149));
    run.steady();
  });
});

/**
 * `touches` fires once per contact, at the clamp's resting value, on each edge.
 *
 * Each edge gets a rule whose only action is a score, so nothing moves the puck
 * off the edge: the clamp holds it there and the rule must still fire once. The
 * puck starts three steps away moving toward the edge; the score must move on
 * the frame the coordinate first equals the rest, not the frame before (which
 * a compare against the lower clamp's own constant would give), and then never
 * again while it stays. Moving it off and back must fire it a second time,
 * which is the flag being cleared.
 */
describe('an edge event', () => {
  it.each([
    ['left', 'puck_x', 'puck_vx', -1, (b: Bounds) => b.xMin],
    ['right', 'puck_x', 'puck_vx', 1, (b: Bounds) => b.xMax],
    ['top', 'puck_y', 'puck_vy', 1, (b: Bounds) => b.yMax],
    ['bottom', 'puck_y', 'puck_vy', -1, (b: Bounds) => b.yMin],
  ] as const)(
    'on the %s edge fires once per contact, at the resting value',
    (edge, coordinate, component, sign, rest) => {
      const run = new Run(
        withRules(`${MOVE}\nwhen puck touches field ${edge}:\n  score p0 += 1\n`),
      );
      const at = rest(run.bounds());
      run.write({ puck_x: 80, puck_y: 90, puck_vx: 1, puck_vy: 1, p0_score: 0 });
      run.write({ [coordinate]: at - 3 * sign, [component]: sign });

      const seen: { position: number; score: number }[] = [];
      for (let i = 0; i < 20; i += 1) {
        run.frame();
        seen.push({ position: run.read(coordinate), score: run.read('p0_score') });
      }
      const fired = seen.findIndex((s) => s.score === 1);
      expect(seen.map((s) => s.position).slice(0, 4)).toEqual([at - 2 * sign, at - sign, at, at]);
      expect(fired).toBe(2); // the first frame on the rest, not one before
      expect(seen.map((s) => s.score)).toEqual(
        Array.from({ length: 20 }, (_, i) => (i < 2 ? 0 : 1)),
      );

      // Off the edge and back: the flag cleared, so it fires again.
      run.write({ [coordinate]: at - 3 * sign });
      run.track(coordinate, 4);
      expect(run.read(coordinate)).toBe(at);
      expect(run.read('p0_score')).toBe(2);
      run.steady();
    },
  );

  /**
   * The design's scoring case: the puck at xMin moving left scores for p1, not
   * p0, and the serve puts it back at x 134, y 45, heading down, still moving
   * left. Under an `adc` lowering x would wrap to 255 and `touches field right`
   * would score for p0.
   */
  it('scores the left edge for p1 and serves again, with the surface rules', () => {
    const run = new Run(surface());
    // ON the bound, not one step from it: from x = 1 an `adc` lowering also
    // lands on 0 and scores for p1. Only a move that starts at xMin wraps.
    const { xMin } = run.bounds();
    expect(xMin).toBe(0);
    run.write({ puck_x: xMin, puck_y: 90, puck_vx: -1, puck_vy: 1, p0_score: 0, p1_score: 0 });
    const xs = run.track('puck_x', 3);
    expect(xs).toEqual([134, 133, 132]);
    // Staged at y 90 going up; served at 45 going down, so 43 two frames later.
    expect([run.read('puck_y'), run.signed('puck_vy'), run.signed('puck_vx')]).toEqual([
      43, -1, -1,
    ]);
    expect([run.read('p0_score'), run.read('p1_score')]).toEqual([0, 1]);
    run.steady();
  });
});

describe('negation', () => {
  /**
   * `puck.vx = -puck.vx` every frame flips it each frame: 1 to -1 and back.
   * Stored as a byte, -1 is $FF.
   */
  it('negates +1 to -1 and -1 to +1', () => {
    const run = new Run(withRules('every frame:\n  puck.vx = -puck.vx\n'));
    run.write({ puck_vx: 1 });
    expect(run.track('puck_vx', 4)).toEqual([0xff, 0x01, 0xff, 0x01]);
    run.steady();
  });

  /**
   * A `hits` rule whose only action is the negation -- the action the old
   * `build.ts` dropped. The puck is staged overlapping paddle0's drawn column,
   * moving left into it; the latch, read in overscan, reverses it once, and it
   * leaves moving right.
   */
  it('reverses the puck once when it hits a paddle', () => {
    const run = new Run(withRules(`${MOVE}\nwhen puck hits paddle0:\n  puck.vx = -puck.vx\n`));
    // paddle0 at x 16 lands at pixel 19, and its art is columns 3 and 4: 22-23.
    // The puck lands at x + 2, so x = 21 draws 23-24, inside it.
    run.write({ paddle0_x: 16, paddle0_y: 90, puck_x: 21, puck_y: 84, puck_vx: -1, puck_vy: 1 });
    const vx: number[] = [];
    for (let i = 0; i < 30; i += 1) {
      run.frame();
      vx.push(run.signed('puck_vx'));
    }
    expect(vx.at(0)).toBe(1); // reversed on the first frame of contact
    expect(vx.every((v) => v === 1)).toBe(true); // and only once
    expect(run.read('puck_x')).toBeGreaterThan(21);
    run.steady();
  });
});

/**
 * The design's whole example, every rule lowered, run long enough that the
 * edge rules fire on their own. From (14, 45) at (1, -1), with nobody at the
 * sticks, the puck bounces off the bottom, paddle 1 returns it, it bounces off
 * the top and passes paddle 0, so p1 scores. The serve from x 134 comes back the
 * same way: paddle 0 returns it, and it passes paddle 1, so p0 scores.
 */
describe('the rally surface with all its rules', () => {
  it('builds, scores, bounces and keeps a 262-line frame', () => {
    const run = new Run(surface());
    const vy: number[] = [];
    const scores: string[] = [];
    for (let i = 0; i < 600; i += 1) {
      run.frame();
      vy.push(run.signed('puck_vy'));
      scores.push(`${run.read('p0_score')}-${run.read('p1_score')}`);
    }
    const turns = vy.flatMap((v, i) => (i > 0 && v !== vy[i - 1] ? [v] : []));
    expect(turns.slice(0, 2)).toEqual([1, -1]); // the bottom bounce, then the top
    expect([...new Set(scores)]).toEqual(['0-0', '0-1', '1-1']); // the left edge, then the right
    run.steady();
  });
});
