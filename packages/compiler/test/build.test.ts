import { readFileSync } from 'node:fs';
import { P1Error, parse } from '@player1dsl/parser';
import { describe, expect, it } from 'vitest';
import { build, check, crossesPage, type RuleAction, type WhenHitsIr } from '../src/index.ts';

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
 * Rally's phase A checks rule forms that nothing lowered. Before E708 each
 * built a 4096-byte ROM that ignored the rule, or obeyed a different one:
 * `moves vertically` moved on both axes, and an assignment, an edge event and
 * a move inside `when` were dropped without a word. Phase D lowers the first
 * four; these rows are what is left, and they are E708's proof that it can
 * still fire.
 */
describe('build refuses a rule form it does not lower', () => {
  it('builds tank-arena itself, so the refusals below are about the edit', () => {
    expect(buildCode(variant(MOVE, MOVE))).toBeUndefined();
  });

  it.each([
    ['a score added to every frame', MOVE, `${MOVE}\n  score p0 += 1`],
    ['a move inside a when rule', HIT, `${HIT}  tank1 moves with joystick2 speed 1 within field\n`],
    // lowerAdd is a ONE-DIGIT score add: before this, the hit lowered to
    // `adc #1 / cmp #10 / bcc / lda #0` on tank0_x and the tank jumped to 0.
    ['an add to state that is not a score', HIT, `${HIT}  tank0.x += 1\n`],
  ])('refuses %s with E708', (_, from, to) => {
    expect(buildCode(variant(from, to))).toBe('E708');
  });
});

/**
 * The forms rally's phase D lowered, each of which raised E708 before it. The
 * emitted text is checked too, because "builds" alone also passes for a form
 * lowered to nothing.
 */
describe('build lowers the forms phase D owns', () => {
  function built(from: string, to: string): string {
    const ir = variant(from, to);
    expect(buildCode(ir)).toBeUndefined();
    return build(ir).source;
  }

  it('a vertical-only move, to its up and down directions alone', () => {
    const source = built(MOVE, MOVE.replace('moves', 'moves vertically'));
    expect(source).toContain('inc tank0_y');
    expect(source).not.toContain('inc tank0_x');
  });

  it('a horizontal-only move, to its left and right directions alone', () => {
    const source = built(MOVE, MOVE.replace('moves', 'moves horizontally'));
    expect(source).toContain('inc tank0_x');
    expect(source).not.toContain('inc tank0_y');
  });

  it('an assignment in every frame, on its own line', () => {
    const lines = built(MOVE, `${MOVE}\n  tank0.x = 40`)
      .split('\n')
      .map((l) => l.trim());
    // Anchored on the rule's comment: reset stores the same value first.
    const rule = lines.indexOf('; assigning "tank0_x"');
    expect(rule).toBeGreaterThan(0);
    expect(lines.slice(rule + 1, rule + 4)).toEqual(['lda #$28', 'sta tank0_x', 'sta WSYNC']);
  });

  it('an edge event', () => {
    const source = built(HIT, `${HIT}\nwhen tank0 touches field left:\n  score p1 += 1\n`);
    expect(source).toContain('; when tank0 touches field left');
    expect(source).toContain('sta tank0_left_touch');
  });

  /**
   * THE test the silent drop would fail: a `hits` rule whose only action is a
   * negation. Before the exhaustive switch, `build.ts` lowered only adds there
   * and mapped every other action to nothing.
   */
  it('a negation as the only action of a hits rule', () => {
    const source = readFileSync(SOURCE, 'utf8');
    expect(source).toContain(TANK0);
    expect(source).toContain(HIT);
    const edited = source
      .replace(TANK0, `${TANK0} velocity (1, -1)`)
      .replace(HIT, 'when tank0 hits tank1:\n  tank0.vx = -tank0.vx\n');
    const lines = build(check(parse(edited, SOURCE)))
      .source.split('\n')
      .map((l) => l.trim());
    const load = lines.indexOf('lda tank0_vx');
    expect(lines.slice(load, load + 5)).toEqual([
      'lda tank0_vx',
      'eor #$FF',
      'clc',
      'adc #1',
      'sta tank0_vx',
    ]);
  });

  it('a move by velocity', () => {
    const source = readFileSync(SOURCE, 'utf8');
    expect(source).toContain(TANK0);
    expect(source).toContain(MOVE);
    const edited = source
      .replace(TANK0, `${TANK0} velocity (1, -1)`)
      .replace(MOVE, 'tank0 moves by velocity within field');
    const ir = check(parse(edited, SOURCE));
    expect(buildCode(ir)).toBeUndefined();
    expect(build(ir).source).toContain('lda tank0_vx');
  });
});

/**
 * Every lowering context is a switch whose `never` default THROWS, so an
 * action kind the IR gains and a context forgets is an error rather than code
 * that is not there. The type checker holds the cases; this holds the default,
 * which only a forged action can reach.
 */
describe('the per-action lowering is exhaustive', () => {
  const forged = { kind: 'teleport', actor: 'tank0' } as unknown as RuleAction;

  it('throws on an action kind it has no case for in every frame', () => {
    const ir = variant(MOVE, MOVE);
    const edited = { ...ir, everyFrame: { actions: [...ir.everyFrame.actions, forged] } };
    expect(() => build(edited)).toThrow(/no rule lowering has a case for the action/);
  });

  it('throws on an action kind it has no case for in a hits rule', () => {
    const ir = variant(MOVE, MOVE);
    const [hit] = ir.collisions;
    expect(hit).toBeDefined();
    const edited = { ...ir, collisions: [{ ...(hit as WhenHitsIr), actions: [forged] }] };
    expect(() => build(edited)).toThrow(/no rule lowering has a case for the action/);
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

/**
 * E203 against the movement bounds, not the visible field.
 *
 * The checker holds an assigned x to 0..159, and at x >= 150 the positioning
 * routine spends a third line: a 263-line frame on every frame the actor sits
 * there (rally-field-emitted.test.ts measures it). The bounds the clamp uses
 * cap x at 149, and the build now holds an assignment to them.
 */
describe('an assigned position is held to the movement bounds', () => {
  const SURFACE = 'tests/fixtures/p1/rally-surface.p1';
  const RESET = 'when puck touches field left:\n  score p1 += 1\n  puck.x = 75\n';

  function assigned(stmt: string): string | undefined {
    const source = readFileSync(SURFACE, 'utf8');
    expect(source).toContain(RESET);
    return buildCode(
      check(parse(source.replace(RESET, RESET.replace('puck.x = 75', stmt)), SURFACE)),
    );
  }

  it('builds the rally surface with every rule, so the refusals below are about the value', () => {
    expect(assigned('puck.x = 75')).toBeUndefined();
  });

  it('accepts x = 149 and refuses x = 150, which the visible field admits', () => {
    expect([assigned('puck.x = 149'), assigned('puck.x = 150'), assigned('puck.x = 159')]).toEqual([
      undefined,
      'E203',
      'E203',
    ]);
  });

  it('says why: the bounds, and the 263-line frame past 149', () => {
    const source = readFileSync(SURFACE, 'utf8').replace(RESET, RESET.replace('75', '150'));
    try {
      build(check(parse(source, SURFACE)));
      throw new Error('should have thrown');
    } catch (error) {
      const first = (error as P1Error).diagnostics?.[0];
      expect(first?.code).toBe('E203');
      expect(first?.message).toContain('x position 150');
      expect(first?.hint).toContain('0 to 149');
      expect(first?.hint).toContain('263');
    }
  });

  /** y too: one past each bound, read from the emitted clamp of the build itself. */
  it('holds y to the bounds the clamp rests on, at both ends', () => {
    const { source } = build(check(parse(readFileSync(SURFACE, 'utf8'), SURFACE)));
    const lines = source.split('\n').map((l) => l.split(';')[0]?.trim() ?? '');
    const constant = (branch: string) =>
      lines.flatMap((l, i) =>
        l === 'ldx puck_y' && lines[i + 2]?.startsWith(branch)
          ? [Number(lines[i + 1]?.replace('cpx #', ''))]
          : [],
      );
    const [yMax] = constant('bcs');
    const [lower] = constant('bcc');
    expect([yMax, lower].every((v) => Number.isInteger(v))).toBe(true);
    const yMin = (lower ?? 0) - 1;
    expect([yMin - 1, yMin, yMax, (yMax ?? 0) + 1].map((y) => assigned(`puck.y = ${y}`))).toEqual([
      'E203',
      undefined,
      undefined,
      'E203',
    ]);
  });
});
