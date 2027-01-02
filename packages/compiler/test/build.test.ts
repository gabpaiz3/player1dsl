import { readFileSync } from 'node:fs';
import { P1Error, parse } from '@player1dsl/parser';
import { cycleCost } from '@player1dsl/runtime';
import { describe, expect, it } from 'vitest';
import {
  allocateGameRam,
  beforeOverscanRules,
  build,
  check,
  crossesPage,
  type RuleAction,
  type WhenHitsIr,
} from '../src/index.ts';
import { edit as editOnce, NO_HUD, REFERENCE, read, rules } from './support/lane-scenes.ts';
import { ENDINGS, mostThatFit } from './support/overscan-endings.ts';
import { readSilent, SILENT_TANK } from './support/silent.ts';

/** tank-arena. What is edited here is its silent twin, whose rules hold what the edits look for. */
const SOURCE = SILENT_TANK;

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
  const RESET = 'when puck touches field left:\n  score p1 += 1\n  puck.x = 134\n';

  function assigned(stmt: string): string | undefined {
    const source = readSilent(SURFACE);
    expect(source).toContain(RESET);
    return buildCode(
      check(parse(source.replace(RESET, RESET.replace('puck.x = 134', stmt)), SURFACE)),
    );
  }

  it('builds the rally surface with every rule, so the refusals below are about the value', () => {
    expect(assigned('puck.x = 134')).toBeUndefined();
  });

  it('accepts x = 149 and refuses x = 150, which the visible field admits', () => {
    expect([assigned('puck.x = 149'), assigned('puck.x = 150'), assigned('puck.x = 159')]).toEqual([
      undefined,
      'E203',
      'E203',
    ]);
  });

  it('says why: the bounds, and the 263-line frame past 149', () => {
    const source = readSilent(SURFACE).replace(RESET, RESET.replace('134', '150'));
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

/**
 * E513: an authored y its band does not draw. The checker takes 0 to 191, and
 * tank0 at y 185 built a ROM with one tank in it. The limits are read from the
 * emitted clamp, so they are the ones its movement stops at.
 */
describe('an actor is placed where its band draws all of it', () => {
  const EXAMPLE = 'examples/tank-arena/tank-arena.p1';
  const SURFACE = 'tests/fixtures/p1/rally-surface.p1';
  const PUCK = 'actor puck is block 2x4 at (14, 45)';

  function at(file: string, from: string, y: number): string | undefined {
    const source = readFileSync(file, 'utf8');
    expect(source).toContain(from);
    const to = from.replace(/, \d+\)/, `, ${y})`);
    return buildCode(check(parse(source.replace(from, to), file)));
  }

  /** Where the emitted clamp lets `<actor>_y` rest: one below `bcc`'s constant, and on `bcs`'s. */
  function rests(file: string, actor: string): readonly [number, number] {
    const { source } = build(check(parse(readFileSync(file, 'utf8'), file)));
    const constant = (branch: string) =>
      Number(new RegExp(`ldx ${actor}_y\\n +cpx #(\\d+)\\n +${branch} `).exec(source)?.[1]);
    return [constant('bcc') - 1, constant('bcs')];
  }

  it.each([
    ['a sprite', EXAMPLE, 'actor tank0 uses tank at (40, 120)', 'tank0', [9, 157]],
    ['the ball', SURFACE, PUCK, 'puck', [5, 173]],
  ] as const)('holds %s to the bounds its clamp rests on', (_, file, from, actor, expected) => {
    const [yMin, yMax] = rests(file, actor);
    expect([yMin, yMax]).toEqual(expected);
    expect([yMin - 1, yMin, yMax, yMax + 1].map((y) => at(file, from, y))).toEqual([
      'E513',
      undefined,
      undefined,
      'E513',
    ]);
  });

  it('gives the range, and points at the actor', () => {
    const ir = variant('at (40, 120)', 'at (40, 185)');
    try {
      build(ir);
      throw new Error('should have thrown');
    } catch (error) {
      const found = (error as P1Error).diagnostics;
      expect(found).toHaveLength(1);
      expect(found[0]).toMatchObject({ code: 'E513', span: ir.scene.actors[0]?.span });
      expect(found[0]?.message).toContain('"tank0" is at y 185');
      expect(found[0]?.hint).toContain('9 to 157');
    }
  });

  // `movementBounds` throws a plain Error for one of these, and only a rule used
  // to ask it: a still actor taller than its band built, and was cut off.
  it('refuses an actor taller than the lines its band draws, whether or not it moves', () => {
    const strip = (height: number) =>
      variant(
        '  # One digit',
        `  band strip height ${height}:\n    actor still uses tank at (20, 9) color red\n\n  # One digit`,
      );
    expect([buildCode(strip(8)), buildCode(strip(9))]).toEqual(['E513', undefined]);
  });
});

/**
 * What a band inherits from the one drawn before it. The picture is held by
 * playtest-known-disagreements.test.ts; these hold where the code goes.
 */
describe('registers at the edge of a band', () => {
  const HUD = /\n {2}# One digit[\s\S]*?start 5 color hud\n/;
  const RULES = /\n# The TIA collision latches[\s\S]*$/;
  const WALLS = / {4}playfield border.*\n/;

  function source(edit: (text: string) => string, options = {}) {
    return build(check(parse(edit(readFileSync(SOURCE, 'utf8')), SOURCE)), options);
  }

  it('writes a borderless first band its colours in vertical blank, and charges for them', () => {
    const open = (text: string) => text.replace(HUD, '\n').replace(RULES, '\n').replace(WALLS, '');
    const { source: text, budget } = source(open, { static: true });
    const blank = text.slice(text.indexOf('MainLoop'), text.indexOf('; --- visible'));
    expect(blank).toContain('lda #$46\n    sta COLUP0\n    lda #$86\n    sta COLUP1');
    expect(text.split('sta COLUP0')).toHaveLength(2);
    // Nothing else is charged to vertical blank here: no rules and no scores.
    expect(budget.spent).toBe(10);
  });

  it('leaves the colours of every other first band where they were', () => {
    const { source: text } = source((s) => s, { static: true });
    const blank = text.slice(text.indexOf('MainLoop'), text.indexOf('; --- visible'));
    expect(blank).not.toContain('COLUP');
    expect(blank).not.toContain('PF0');
  });

  it('clears a wall before the lines that reposition the band below, and nowhere else', () => {
    const CLEAR = 'lda #$00\n    sta PF0\n    sta PF1\n    sta PF2\n';
    const hud = HUD.exec(readFileSync(SOURCE, 'utf8'))?.[0] ?? '';
    expect(hud).toContain('score p1');
    const { source: text } = source((s) =>
      s.replace(HUD, '\n').replace('every frame:', `${hud.trimStart()}\nevery frame:`),
    );
    const boundary = text.indexOf('; hud transition');
    expect(boundary).toBeGreaterThan(0);
    const next = text.indexOf('; hud glyphs', boundary);
    expect(text.slice(boundary, text.indexOf('jsr PosObjectX', boundary))).toContain(CLEAR);
    expect(text.slice(boundary, next).split('sta PF0')).toHaveLength(2);

    const { source: original } = source((s) => s);
    const plain = original.indexOf('; field transition');
    expect(plain).toBeGreaterThan(0);
    expect(original.slice(plain, original.indexOf('; field run', plain))).not.toContain('sta PF');
  });
});

/**
 * A valid scene the assembler threw on: `branch out of range (142 bytes)` for
 * a branch in the third band's sprite fetch that settles 7 bytes away. The
 * assembler measured it on a pass whose addresses a later pass moved. The
 * proof is in packages/assembler/test/assemble.test.ts; this scene only
 * records the case that found it, and stops exercising it if the kernel's
 * layout changes.
 */
describe('a scene whose assembly settles over several passes', () => {
  const SCENE = `game "Lab"
target ntsc
cartridge 4k

palette c:
  background = $00
  wall = $0E
  r0 = $46
  r1 = $86
  r2 = $C8
  r3 = $2A
  r4 = $74
  r5 = $9C

sprite s0 8x8:
  X.......
  XX......
  XXX.....
  XXXX....
  XXXXX...
  XXXXXX..
  XXXXXXX.
  XXXXXXXX

sprite s1 8x5:
  ..XXXXXX
  X......X
  X.X....X
  X......X
  XXXXXX.X

scene sc:
  background background

  band b0 height 24:
    actor a0 uses s1 at (12, 11) color r0 controls joystick1
    actor a1 uses s0 at (57, 11) color r1 controls joystick2
    actor ball0 is block 2x4 at (100, 11) color wall velocity (1, 1)

  band b1 height 24:
    actor a2 uses s1 at (21, 11) color r2 controls joystick1
    actor a3 uses s0 at (66, 11) color r3 controls joystick2

  band b2:
    actor a4 uses s1 at (30, 11) color r4 controls joystick1
    actor a5 uses s0 at (75, 11) color r5 controls joystick2

every frame:
  a0 moves with joystick1 speed 1 within b0
  a1 moves with joystick2 speed 1 within b0
  ball0 moves by velocity within b0
  a2 moves with joystick1 speed 1 within b1
  a3 moves with joystick2 speed 1 within b1
  a4 moves with joystick1 speed 1 within b2
  a5 moves with joystick2 speed 1 within b2

when ball0 touches b0 top or bottom:
  ball0.vy = -ball0.vy

when ball0 touches b0 left or right:
  ball0.vx = -ball0.vx
`;

  it('builds a borderless field with a ball above two 2-tank bands', () => {
    expect(build(check(parse(SCENE, 'lab.p1'))).rom.byteLength).toBe(4096);
  });

  /**
   * The other five scenes found that day, each also thrown on at a branch that
   * settles in range (139 to 142 bytes before #32), and built by hand once
   * since. They share the scene above's palette and sprites. As above, the
   * assembler tests hold the cause; these hold the scenes, until the kernel's
   * layout changes under them.
   */
  const header = SCENE.slice(0, SCENE.indexOf('scene sc:'));
  it.each([
    [
      'a ball alone, over a 2-tank band with a ball, over a 2-tank band',
      `scene sc:
  background background

  band b0 height 24:
    actor ball0 is block 2x4 at (100, 11) color wall velocity (1, 1)

  band b1 height 24:
    actor a0 uses s1 at (21, 11) color r0 controls joystick1
    actor a1 uses s0 at (66, 11) color r1 controls joystick2
    actor ball1 is block 2x4 at (89, 11) color wall velocity (1, 1)

  band b2:
    actor a2 uses s1 at (30, 11) color r2 controls joystick1
    actor a3 uses s0 at (75, 11) color r3 controls joystick2

every frame:
  ball0 moves by velocity within b0
  a0 moves with joystick1 speed 1 within b1
  a1 moves with joystick2 speed 1 within b1
  ball1 moves by velocity within b1
  a2 moves with joystick1 speed 1 within b2
  a3 moves with joystick2 speed 1 within b2

when ball0 touches b0 top or bottom:
  ball0.vy = -ball0.vy

when ball0 touches b0 left or right:
  ball0.vx = -ball0.vx

when ball1 touches b1 top or bottom:
  ball1.vy = -ball1.vy

when ball1 touches b1 left or right:
  ball1.vx = -ball1.vx
`,
    ],
    [
      'a tank and a ball, over a ball alone, over a tank',
      `scene sc:
  background background

  band b0 height 24:
    actor a0 uses s1 at (12, 11) color r0 controls joystick1
    actor ball0 is block 2x4 at (100, 11) color wall velocity (1, 1)

  band b1 height 24:
    actor ball1 is block 2x4 at (89, 11) color wall velocity (1, 1)

  band b2:
    actor a1 uses s0 at (30, 11) color r1 controls joystick1

every frame:
  a0 moves with joystick1 speed 1 within b0
  ball0 moves by velocity within b0
  ball1 moves by velocity within b1
  a1 moves with joystick1 speed 1 within b2

when ball0 touches b0 top or bottom:
  ball0.vy = -ball0.vy

when ball0 touches b0 left or right:
  ball0.vx = -ball0.vx

when ball1 touches b1 top or bottom:
  ball1.vy = -ball1.vy

when ball1 touches b1 left or right:
  ball1.vx = -ball1.vx
`,
    ],
    [
      'a tank and a ball, over a 2-tank band, over a 2-tank band with a ball',
      `scene sc:
  background background

  band b0 height 24:
    actor a0 uses s1 at (12, 11) color r0 controls joystick1
    actor ball0 is block 2x4 at (100, 11) color wall velocity (1, 1)

  band b1 height 24:
    actor a1 uses s0 at (21, 11) color r1 controls joystick1
    actor a2 uses s1 at (66, 11) color r2 controls joystick2

  band b2:
    actor a3 uses s0 at (30, 11) color r3 controls joystick1
    actor a4 uses s1 at (75, 11) color r4 controls joystick2
    actor ball2 is block 2x4 at (78, 11) color wall velocity (1, 1)

every frame:
  a0 moves with joystick1 speed 1 within b0
  ball0 moves by velocity within b0
  a1 moves with joystick1 speed 1 within b1
  a2 moves with joystick2 speed 1 within b1
  a3 moves with joystick1 speed 1 within b2
  a4 moves with joystick2 speed 1 within b2
  ball2 moves by velocity within b2

when ball0 touches b0 top or bottom:
  ball0.vy = -ball0.vy

when ball0 touches b0 left or right:
  ball0.vx = -ball0.vx

when ball2 touches b2 top or bottom:
  ball2.vy = -ball2.vy

when ball2 touches b2 left or right:
  ball2.vx = -ball2.vx
`,
    ],
    [
      '2 tanks and a ball, over a walled 2-tank band, over a 2-tank band',
      `scene sc:
  background background

  band b0 height 24:
    actor a0 uses s1 at (12, 11) color r0 controls joystick1
    actor a1 uses s0 at (57, 11) color r1 controls joystick2
    actor ball0 is block 2x4 at (100, 11) color wall velocity (1, 1)

  band b1 height 24:
    playfield border thickness 8, mode reflect, color wall
    actor a2 uses s1 at (21, 11) color r2 controls joystick1
    actor a3 uses s0 at (66, 11) color r3 controls joystick2

  band b2:
    actor a4 uses s1 at (30, 11) color r4 controls joystick1
    actor a5 uses s0 at (75, 11) color r5 controls joystick2

every frame:
  a0 moves with joystick1 speed 1 within b0
  a1 moves with joystick2 speed 1 within b0
  ball0 moves by velocity within b0
  a2 moves with joystick1 speed 1 within b1
  a3 moves with joystick2 speed 1 within b1
  a4 moves with joystick1 speed 1 within b2
  a5 moves with joystick2 speed 1 within b2

when ball0 touches b0 top or bottom:
  ball0.vy = -ball0.vy

when ball0 touches b0 left or right:
  ball0.vx = -ball0.vx
`,
    ],
    [
      'a walled 2-tank band, over a tank and a ball, over a 2-tank band',
      `scene sc:
  background background

  band b0 height 24:
    playfield border thickness 8, mode reflect, color wall
    actor a0 uses s1 at (12, 11) color r0 controls joystick1
    actor a1 uses s0 at (57, 11) color r1 controls joystick2

  band b1 height 24:
    actor a2 uses s1 at (21, 11) color r2 controls joystick1
    actor ball1 is block 2x4 at (89, 11) color wall velocity (1, 1)

  band b2:
    actor a3 uses s0 at (30, 11) color r3 controls joystick1
    actor a4 uses s1 at (75, 11) color r4 controls joystick2

every frame:
  a0 moves with joystick1 speed 1 within b0
  a1 moves with joystick2 speed 1 within b0
  a2 moves with joystick1 speed 1 within b1
  ball1 moves by velocity within b1
  a3 moves with joystick1 speed 1 within b2
  a4 moves with joystick2 speed 1 within b2

when ball1 touches b1 top or bottom:
  ball1.vy = -ball1.vy

when ball1 touches b1 left or right:
  ball1.vx = -ball1.vx
`,
    ],
  ])('builds %s', (_, scene) => {
    expect(header).toContain('sprite s1 8x5:'); // testing.md 3: the slice found the header
    expect(build(check(parse(`${header}${scene}`, 'lab.p1'))).rom.byteLength).toBe(4096);
  });
});

/**
 * The lanes forms in a game with NO lanes block: E708, never dropped.
 *
 * The IR is tank-arena's with the action added by hand, as the
 * exhaustive-switch tests above do. The checker never lets a lanes form through
 * without a lanes block, so only a hand-built IR reaches this. Phase D lowers
 * every form in a lanes scene, and a lowering that emitted nothing here, with
 * no lanes to move, would be the silent drop these rows exist to catch. So each
 * row is held by the null-lanes refusal, and the three in a context nothing
 * lowers (a return in every frame, a hop or a traffic move in a hits rule) by
 * that context's refusal as well (plan, Decision 5's table). Each context
 * refusal alone is held by a lanes-scene twin below.
 */
describe('build refuses a lanes form with E708 where nothing lowers it', () => {
  const lanesActions: readonly (readonly [string, RuleAction])[] = [
    ['a hop', { kind: 'hop', actor: 'tank0', control: 'joystick1', within: 'road' }],
    ['a traffic move', { kind: 'traffic', within: 'road' }],
    ['a return', { kind: 'return', actor: 'tank0', lane: 9 }],
  ];

  it.each(lanesActions)('%s in every frame', (_, action) => {
    const ir = variant(MOVE, MOVE);
    expect(buildCode(ir)).toBeUndefined(); // the edit is what is refused
    const edited = { ...ir, everyFrame: { actions: [...ir.everyFrame.actions, action] } };
    expect(buildCode(edited)).toBe('E708');
  });

  it.each(lanesActions)('%s in a hits rule', (_, action) => {
    const ir = variant(MOVE, MOVE);
    const [hit] = ir.collisions;
    expect(hit).toBeDefined();
    const edited = {
      ...ir,
      collisions: [{ ...(hit as WhenHitsIr), actions: [...(hit as WhenHitsIr).actions, action] }],
    };
    expect(buildCode(edited)).toBe('E708');
  });

  it('a reaches rule, which nothing lowers and nothing else reads', () => {
    const ir = variant(MOVE, MOVE);
    const reach = { actor: 'tank0', lane: 0, actions: [], span: ir.collisions[0]?.span };
    expect(reach.span).toBeDefined();
    expect(buildCode({ ...ir, reaches: [reach as ReturnType<typeof check>['reaches'][0]] })).toBe(
      'E708',
    );
  });
});

/** The first diagnostic a lanes `.p1` is refused with, or undefined when it builds. */
function lanesRefusal(
  text: string,
): { code: string; message: string; hint: string | undefined } | undefined {
  try {
    build(check(parse(text, REFERENCE)));
  } catch (error) {
    if (error instanceof P1Error) {
      const [first] = error.diagnostics;
      return first && { code: first.code, message: first.message, hint: first.hint };
    }
    throw error;
  }
  return undefined;
}

/**
 * Lane crossing phase D: the lanes forms in a lanes scene. The reference .p1's
 * rules are replaced (lane-scenes.ts `rules`), so no form left unlowered raises
 * E708 before the one a test is about.
 */
describe('build lowers the lanes forms in a lanes scene, and refuses what nothing lowers', () => {
  const TRAFFIC = '  traffic moves within road\n';

  it('builds the reference .p1 with only `traffic moves within road`, in 13 vertical-blank lines', () => {
    // Predicted: the clean-up's 1, positioning's 5 (two scores, 3n - 1), and
    // one line for each of the 7 traffic lanes (plan, Decision 1).
    const result = build(
      check(parse(rules(read(REFERENCE), `every frame:\n${TRAFFIC}`), REFERENCE)),
    );
    expect(result.budget.lines).toBe(13);
  });

  it('refuses a traffic move in a hits rule of the reference .p1 with E708, naming that rule', () => {
    // The twin of the tank-arena row above: here only the context refusal
    // holds it, because the scene has lanes.
    const found = lanesRefusal(rules(read(REFERENCE), `when frog hits traffic:\n${TRAFFIC}`));
    expect(found?.code).toBe('E708');
    expect(found?.message).toContain('"when frog hits traffic"');
    // Refused for good (Decision 5): the message promises no later lowering.
    expect(found?.message).toContain('is not supported: traffic moves once a frame');
  });

  it('refuses a traffic move in a reaches rule of the reference .p1 with E708, for good', () => {
    const found = lanesRefusal(rules(read(REFERENCE), `when frog reaches goal:\n${TRAFFIC}`));
    expect(found?.code).toBe('E708');
    expect(found?.message).toContain('is not supported: traffic moves once a frame');
    expect(found?.message).not.toContain('lowered yet');
  });

  const HOPS = '  frog hops with joystick1 within road\n';

  it('refuses a hop in a hits rule of the reference .p1 with E708, naming that rule', () => {
    const found = lanesRefusal(rules(read(REFERENCE), `when frog hits traffic:\n${HOPS}`));
    expect(found?.code).toBe('E708');
    expect(found?.message).toContain('"when frog hits traffic"');
    expect(found?.message).toContain('is not supported: a hop reads the stick once a frame');
  });

  it('refuses a second hops rule with E708, naming it', () => {
    // One press is one hop: two rules would read the stick twice.
    const found = lanesRefusal(rules(read(REFERENCE), `every frame:\n${HOPS}${HOPS}`));
    expect(found?.code).toBe('E708');
    expect(found?.message).toBe(
      'a second "hops" rule for "frog" is not supported: one press is one hop',
    );
  });

  it('refuses a return in every frame of the reference .p1 with E708, and the narrowed hint', () => {
    // The lanes-scene twin of the tank-arena row: the context refusal alone.
    const found = lanesRefusal(rules(read(REFERENCE), 'every frame:\n  frog returns to start\n'));
    expect(found?.code).toBe('E708');
    expect(found?.message).toContain('"every frame"');
    expect(found?.message).toContain('is not supported: it would undo every hop');
    expect(found?.hint).toBe(
      '`hops` and `traffic moves` run in `every frame`, and `returns` in a `when` rule',
    );
  });

  it('builds the reference .p1 in full, with 17 vertical-blank lines and 1 overscan line', () => {
    // Predicted: clean-up 1, positioning 5, traffic 7, the hop 3, reaches 1;
    // and the hits rule's one line in overscan.
    const result = build(check(parse(read(REFERENCE), REFERENCE)));
    expect(result.budget.lines).toBe(17);
    expect(result.overscanLines).toBe(1);
    expect(result.rom.byteLength).toBe(4096);
  });

  it('allocates hopArrived after lanePtr1Hi when there is a reaches rule, and not otherwise', () => {
    const full = check(parse(read(REFERENCE), REFERENCE));
    expect(full.reaches).toHaveLength(1);
    const names = [...allocateGameRam(full, 2, 2).slots.keys()];
    expect(names.slice(-2)).toEqual(['lanePtr1Hi', 'hopArrived']);
    expect(build(full).source).toMatch(/^hopArrived\s+= \$[0-9A-F]+$/m);
    // Never game state: the playtester compares every one of those.
    expect(full.variables.map((v) => v.name)).not.toContain('hopArrived');

    const none = check(
      parse(
        rules(read(REFERENCE), 'every frame:\n  frog hops with joystick1 within road\n'),
        REFERENCE,
      ),
    );
    const without = [...allocateGameRam(none, 2, 2).slots.keys()];
    expect(without.at(-1)).toBe('lanePtr1Hi');
    expect(without).not.toContain('hopArrived');
    expect(build(none).source).not.toContain('hopArrived');
  });

  it('refuses a second traffic moves rule with E708, naming it', () => {
    // Two would move each car twice a frame: an effective speed of up to 6,
    // past E234's limit of 3 (the coordinator's ruling, 2026-12-21).
    const found = lanesRefusal(rules(read(REFERENCE), `every frame:\n${TRAFFIC}${TRAFFIC}`));
    expect(found?.code).toBe('E708');
    expect(found?.message).toBe(
      'a second "traffic moves" rule for "road" is not supported: it would move each car twice a frame',
    );
  });
});

/**
 * C2's review: with no HUD, lane 0's pointers are chosen in vertical blank
 * (`firstLane`), which assumes no traffic boundary comes before lane 0. Only
 * the checker's E233 (no traffic in the top lane) guarantees that, so the
 * build asserts it rather than drawing a boundary nothing set up.
 */
describe('a no-HUD scene with a boundary before lane 0', () => {
  it('throws an internal error naming E233, not a build', () => {
    const ir = check(parse(read(NO_HUD), NO_HUD));
    const lanes = ir.scene.lanes;
    const lane1 = lanes?.lanes[1];
    expect(lane1?.traffic).not.toBeNull(); // testing.md 3: there is traffic to copy
    if (!lanes || !lane1?.traffic) throw new Error('no-hud.p1 has no lane 1 traffic');
    const top = { ...lanes.lanes[0], traffic: { ...lane1.traffic, variable: 'traffic_x_0' } };
    const edited = {
      ...ir,
      scene: {
        ...ir.scene,
        lanes: { ...lanes, lanes: [top, ...lanes.lanes.slice(1)] as typeof lanes.lanes },
      },
      variables: [...ir.variables, { name: 'traffic_x_0', type: 'byte' as const, initial: 0 }],
    };
    expect(() => build(edited as typeof ir)).toThrow(/E233.*boundary before lane 0/);
  });
});

/**
 * Overscan's first rule shares its line with the end of the picture.
 *
 * After the picture's last WSYNC the kernel's closing code and the `VBLANK`
 * write run on the line the first `hits` rule starts on. Until 2026-12-31
 * nothing charged them, so rally with six more assignments in its first rule
 * built, and ran 263 lines on each frame the puck met paddle 0. Where the two do
 * not fit one line, the rules now start on the next. Here are the lines charged;
 * `overscan-opening.test.ts` in the emulator package runs the frames.
 */
describe("FRAME-2: overscan's first rule and the end of the picture", () => {
  const ir = (source: string) => check(parse(source, 'ending.p1'));

  /** The lines overscan is charged, and whether the rules start on a fresh one. */
  function opened(source: string): { lines: number; fresh: boolean } {
    const result = build(ir(source));
    const text = result.source.split('\n').map((l) => l.split(';')[0]?.trim() ?? '');
    const start = result.source.split('\n').findIndex((l) => l.startsWith('; --- overscan'));
    expect(start).toBeGreaterThan(0);
    expect(text.slice(start + 1, start + 3)).toEqual(['lda #2', 'sta VBLANK']);
    return { lines: result.overscanLines, fresh: text[start + 3] === 'sta WSYNC' };
  }

  it.each(ENDINGS)('$name: reads what the picture ends with', (ending) => {
    const lines = build(ir(ending.source(1))).source.split('\n');
    const from = lines.findIndex((l) => l.startsWith('; --- visible'));
    const to = lines.findIndex((l) => l.startsWith('; --- overscan'));
    expect(from).toBeGreaterThan(0);
    expect(to).toBeGreaterThan(from);
    expect(cycleCost(beforeOverscanRules(lines.slice(from, to)))).toBe(ending.opening);
  });

  it.each(ENDINGS)('$name: one line while both fit, and one more when they do not', (ending) => {
    const most = mostThatFit(ending);
    expect(most).toBeGreaterThan(0);
    const { hits } = ending;
    expect(opened(ending.source(most))).toEqual({ lines: hits, fresh: false });
    const next = ending.source(most + 1);
    if (ending.rule + ending.action * (most + 1) > 76) {
      // Over a line by itself: the lanes' third score.
      expect(buildCode(ir(next))).toBe('E706');
      return;
    }
    expect(opened(next)).toEqual({ lines: hits + 1, fresh: true });
  });

  // Two rules, so the first has no CXCLR: 11 + 30, then 5 an assignment and 18
  // a score added.
  const wall = (actions: string) =>
    editOnce(
      read(SOURCE),
      HIT,
      `when tank0 hits tank1:\n${actions}\nwhen tank1 hits tank0:\n  score p1 += 1\n`,
    );

  it('shares the line at exactly 76 cycles, and not at 77', () => {
    expect(opened(wall('  tank1.x = 110\n'.repeat(7)))).toEqual({ lines: 2, fresh: false });
    expect(opened(wall('  score p0 += 1\n'.repeat(2)))).toEqual({ lines: 3, fresh: true });
  });

  it('still refuses a rule over 76 cycles by itself with E706', () => {
    const ball = ENDINGS.find((e) => e.name === 'a field with a ball');
    if (!ball) throw new Error('no ball ending');
    expect(buildCode(ir(ball.source(6)))).toBeUndefined(); // 72
    expect(buildCode(ir(ball.source(7)))).toBe('E706'); // 77
  });

  /**
   * 29 rules fill the 29 lines overscan can give. Made in the IR: no source has
   * that many, because a pair of objects takes one rule in each order.
   */
  it('counts the line towards the 29 overscan can give: E705, not a long frame', () => {
    const withRules = (source: string, count: number) => {
      const game = ir(source);
      const [first, second] = game.collisions;
      if (!first || !second) throw new Error('the scene should have two hits rules');
      const rest = Array.from({ length: count - 1 }, () => second);
      return { ...game, collisions: [first, ...rest] };
    };
    const short = wall('  tank1.x = 110\n');
    const long = wall('  score p0 += 1\n'.repeat(2));
    expect(build(withRules(short, 29)).overscanLines).toBe(29);
    expect(build(withRules(long, 28)).overscanLines).toBe(29);
    expect(buildCode(withRules(long, 29))).toBe('E705');
  });
});
