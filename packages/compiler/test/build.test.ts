import { readFileSync } from 'node:fs';
import { P1Error, parse } from '@player1dsl/parser';
import { describe, expect, it } from 'vitest';
import { build, check, crossesPage } from '../src/index.ts';

const SOURCE = 'examples/tank-arena/tank-arena.p1';

/** tank-arena with one edit, after asserting the text it edits is there. */
function variant(from: string, to: string) {
  const source = readFileSync(SOURCE, 'utf8');
  // Without this a renamed line makes `replace` a no-op, and every test below
  // would build plain tank-arena (testing.md 3).
  expect(source).toContain(from);
  return check(parse(source.replace(from, to), SOURCE));
}

/** The first diagnostic code `build` raises, or undefined when it builds. */
function buildCode(ir: ReturnType<typeof check>): string | undefined {
  try {
    build(ir);
  } catch (error) {
    if (error instanceof P1Error) return error.diagnostics[0]?.code;
    throw error;
  }
  return undefined;
}

const MOVE = 'tank0 moves with joystick1 speed 1 within field';
const TANK0 = 'actor tank0 uses tank at (40, 120) color red controls joystick1';
const HIT = 'when tank0 hits tank1:\n  score p0 += 1\n';

/**
 * Rally's phase A checks rule forms that nothing lowers yet. Before E708 each
 * of these built a 4096-byte ROM that ignored the rule, or obeyed a different
 * one: `moves vertically` moved on both axes, and an assignment, an edge event
 * and a move inside `when` were dropped without a word.
 */
describe('build refuses a rule form it does not lower', () => {
  it('builds tank-arena itself, so the refusals below are about the edit', () => {
    expect(buildCode(variant(MOVE, MOVE))).toBeUndefined();
  });

  it.each([
    ['a vertical-only move', MOVE, MOVE.replace('moves', 'moves vertically')],
    ['a horizontal-only move', MOVE, MOVE.replace('moves', 'moves horizontally')],
    ['an assignment', MOVE, `${MOVE}\n  tank0.x = 40`],
    ['a score added to every frame', MOVE, `${MOVE}\n  score p0 += 1`],
    ['a move inside a when rule', HIT, `${HIT}  tank1 moves with joystick2 speed 1 within field\n`],
    ['an edge event', HIT, `${HIT}\nwhen tank0 touches field left:\n  score p1 += 1\n`],
    // lowerAdd is a ONE-DIGIT score add: before this, the hit lowered to
    // `adc #1 / cmp #10 / bcc / lda #0` on tank0_x and the tank jumped to 0.
    ['an add to state that is not a score', HIT, `${HIT}  tank0.x += 1\n`],
  ])('refuses %s with E708', (_, from, to) => {
    expect(buildCode(variant(from, to))).toBe('E708');
  });

  it('refuses a move by velocity with E708', () => {
    const source = readFileSync(SOURCE, 'utf8');
    expect(source).toContain(TANK0);
    expect(source).toContain(MOVE);
    const edited = source
      .replace(TANK0, `${TANK0} velocity (1, -1)`)
      .replace(MOVE, 'tank0 moves by velocity within field');
    expect(buildCode(check(parse(edited, SOURCE)))).toBe('E708');
  });
});

describe('initial state', () => {
  /**
   * An int8's initial value is the signed one the author wrote. Stored as is,
   * -1 reached `lda #$-1`. The byte it means is two's complement, $FF.
   */
  it("stores a negative int8 as its two's complement byte", () => {
    const { source } = build(variant(TANK0, `${TANK0} velocity (1, -1)`));
    expect(source).toContain('sta tank0_vy'); // the store exists at all
    expect(source).not.toContain('#$-');
    const lines = source.split('\n');
    const store = lines.findIndex((line) => line.trim() === 'sta tank0_vy');
    const load = lines
      .slice(0, store)
      .reverse()
      .find((line) => line.trim().startsWith('lda #'));
    expect(load?.trim()).toBe('lda #$FF');
  });
});

/**
 * The ball kernel's page check. `align 64` keeps the emitted loop from ever
 * crossing, so no build reaches the refusal; these addresses do, at the exact
 * boundary PR 16's review found the earlier check blind to.
 */
describe('the ball kernel loop page check', () => {
  it('refuses a loop whose taken branch is followed by the next page', () => {
    expect(crossesPage(0xf0c0, 0xf100)).toBe(true);
  });

  it('accepts a loop that ends, branch and all, on its own page', () => {
    expect(crossesPage(0xf0c0, 0xf0ff)).toBe(false);
  });
});
