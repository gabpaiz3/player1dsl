import {
  CPU_CYCLES_PER_SCANLINE,
  cycleCost,
  fragmentCosts,
  movementBounds,
  POSITIONING_OFFSET,
} from '@player1dsl/runtime';
import { describe, expect, it } from 'vitest';
import { lowerAdd, lowerCollision, lowerMove, type MoveRule } from '../src/index.ts';

const ARENA = {
  wallPixels: 4,
  positioningOffset: POSITIONING_OFFSET,
  spriteWidth: 8,
  spriteHeight: 8,
  fieldFirstLine: 66,
  fieldLastLine: 223,
  counterOrigin: 225,
} as const;

const RULE: MoveRule = {
  kind: 'move',
  actor: 'tank0',
  axes: 'both',
  source: { kind: 'control', control: 'joystick1', speed: 1 },
  within: 'field',
};

const text = (lines: readonly string[]) => lines.join('\n');

describe('lowerMove', () => {
  it('reads the joystick and moves the actor on all four directions', () => {
    const code = text(lowerMove(RULE, movementBounds(ARENA), '.m0'));
    expect(code).toContain('lda SWCHA');
    expect(code).toContain('dec tank0_x');
    expect(code).toContain('inc tank0_x');
    expect(code).toContain('dec tank0_y');
    expect(code).toContain('inc tank0_y');
  });

  /**
   * THE assertion this task exists for. `cpx #C / bcc skip / dec` skips only
   * when ALREADY below C, so the actor decrements off C and comes to rest at
   * C - 1. To rest at xMin the constant must be xMin + 1. The upper form
   * `cpx #C / bcs skip / inc` skips at or above C, so it rests exactly on C.
   *
   * packages/emulator/test/tank-arena-behaviour.test.ts measured that asymmetry
   * on the reference kernel; this is the compiler reproducing it deliberately
   * rather than by accident.
   */
  it('emits a lower bound one above the resting position it wants', () => {
    const bounds = movementBounds(ARENA);
    const code = text(lowerMove(RULE, bounds, '.m0'));
    expect(code).toContain(`cpx #${bounds.xMin + 1}`);
    expect(code).toContain(`cpx #${bounds.yMin + 1}`);
  });

  it('emits an upper bound exactly on the resting position', () => {
    const bounds = movementBounds(ARENA);
    const code = text(lowerMove(RULE, bounds, '.m0'));
    expect(code).toContain(`cpx #${bounds.xMax}`);
    expect(code).toContain(`cpx #${bounds.yMax}`);
  });

  it('pairs each lower bound with bcc and each upper with bcs', () => {
    const bounds = movementBounds(ARENA);
    const code = lowerMove(RULE, bounds, '.m0');
    const after = (needle: string) => code[code.findIndex((l) => l.includes(needle)) + 1] ?? '';
    expect(after(`cpx #${bounds.xMin + 1}`)).toContain('bcc');
    expect(after(`cpx #${bounds.xMax}`)).toContain('bcs');
  });

  // Joystick port 2 is the LOW nibble of SWCHA. A lowerer that used port 1's
  // masks for both would move both tanks with one stick.
  it('takes the low nibble of SWCHA for joystick2', () => {
    const p2 = text(
      lowerMove(
        {
          ...RULE,
          actor: 'tank1',
          source: { kind: 'control', control: 'joystick2', speed: 1 },
        },
        movementBounds(ARENA),
        '.m1',
      ),
    );
    expect(p2).toContain('and #$04'); // J1_LEFT
    expect(p2).not.toContain('and #$40'); // J0_LEFT
  });

  it('gives every branch a label unique to the rule', () => {
    const a = lowerMove(RULE, movementBounds(ARENA), '.m0').filter((l) => l.startsWith('.'));
    const b = lowerMove(RULE, movementBounds(ARENA), '.m1').filter((l) => l.startsWith('.'));
    expect(a.some((l) => b.includes(l))).toBe(false);
  });

  // Refuse rather than guess: a step of N needs clamp logic that cannot
  // overshoot, and nothing has measured what that costs.
  it('refuses a speed it cannot lower', () => {
    expect(() =>
      lowerMove(
        { ...RULE, source: { kind: 'control', control: 'joystick1', speed: 2 } },
        movementBounds(ARENA),
        '.m0',
      ),
    ).toThrow(/E70\d/);
  });

  /**
   * Before E708 a vertical-only move lowered to all four directions, and a
   * velocity source reached a joystick read it has no joystick for.
   */
  it.each([
    ['a vertical-only move', { ...RULE, axes: 'vertical' }],
    ['a horizontal-only move', { ...RULE, axes: 'horizontal' }],
    [
      'a move by velocity',
      { ...RULE, source: { kind: 'velocity', vx: 'tank0_vx', vy: 'tank0_vy' } },
    ],
  ] as const)('refuses %s it does not lower yet, with E708', (_, rule) => {
    expect(() => lowerMove(rule, movementBounds(ARENA), '.m0')).toThrow(/E708/);
  });

  // JOYSTICK_MASKS was a plain object, so `toString` found a function there,
  // passed the guard, and lowered to `and #$00`: an actor that never moves.
  it('takes no control from Object.prototype', () => {
    expect(() =>
      lowerMove(
        { ...RULE, source: { kind: 'control', control: 'toString', speed: 1 } },
        movementBounds(ARENA),
        '.m0',
      ),
    ).toThrow(/E702/);
  });

  it('refuses a control that is not a joystick', () => {
    expect(() =>
      lowerMove(
        { ...RULE, source: { kind: 'control', control: 'paddle1', speed: 1 } },
        movementBounds(ARENA),
        '.m0',
      ),
    ).toThrow(/E70\d/);
  });

  /**
   * The worst-case cost, pinned exactly.
   *
   * Four directions, each: `lda SWCHA` 4 (ABSOLUTE -- $0282 is not zero page,
   * and charging it as zero page is the under-count that made this assertion
   * fail first time), `and #` 2, `bne` 4 taken-and-crossing, `ldx zp` 3,
   * `cpx #` 2, the bound branch 4, `inc`/`dec` zp 5, and the closing
   * `sta WSYNC` 3. That is 27 a direction and 108 for the rule.
   *
   * Pinned rather than bounded, because Task 9's budget gate is only as honest
   * as this number. A lowering that quietly grew would move it.
   */
  it('costs 108 worst-case cycles, which the budget gate spends', () => {
    const zeroPage = new Set(['tank0_x', 'tank0_y']);
    expect(cycleCost(lowerMove(RULE, movementBounds(ARENA), '.m0'), { zeroPage })).toBe(108);
  });

  /**
   * One WSYNC per direction, so the rule costs a whole number of scanlines
   * whichever way the joystick was pushed.
   *
   * Without them the beam advances by an amount that depends on the INPUT, and
   * the frame comes out 262 lines on one press and 264 on another -- which is
   * how this was found: the first wiring produced a 264-line frame with zero
   * vertical-blank lines.
   */
  it('ends every direction on a WSYNC, whatever the branch', () => {
    const code = lowerMove(RULE, movementBounds(ARENA), '.m0');
    // Four, one per direction. Deliberately a literal and not a constant this
    // module exports: how many LINES those four fragments cost is measured from
    // the emitted text by `fragmentCosts`, and a `MOVE_RULE_LINES = 4` here
    // would be a second answer that is right only while each fits in 76 cycles.
    expect(code.filter((l) => l.trim() === 'sta WSYNC')).toHaveLength(4);
  });

  it('keeps each direction inside one scanline, so four fragments cost four lines', () => {
    const code = lowerMove(RULE, movementBounds(ARENA), '.m0');
    const costs = fragmentCosts(code, { zeroPage: new Set(['tank0_x', 'tank0_y']) });
    expect(costs.fragments.map((f) => f.lines)).toEqual([1, 1, 1, 1]);
    expect(costs.remainder).toBe(0);
    // The headroom, so a direction that grew past a line is visible as a
    // failure here rather than as a longer frame.
    expect(Math.max(...costs.fragments.map((f) => f.cycles))).toBeLessThanOrEqual(
      CPU_CYCLES_PER_SCANLINE,
    );
  });
});

describe('lowerAdd', () => {
  it('adds and stores', () => {
    const code = text(lowerAdd({ kind: 'add', variable: 'p0_score', amount: 1 }, 10, '.s0'));
    expect(code).toContain('lda p0_score');
    expect(code).toContain('adc #1');
    expect(code).toContain('sta p0_score');
  });

  // A single digit wraps modulo ten. Without the wrap the glyph pointer walks
  // off the end of the font table and the HUD draws whatever follows it in ROM.
  // It subtracts rather than storing 0, or 9 + 3 shows 0: rules-behaviour.test.ts
  // runs every 9 + k.
  it('wraps a single digit at ten rather than running off the font', () => {
    const code = text(lowerAdd({ kind: 'add', variable: 'p0_score', amount: 3 }, 10, '.s0'));
    expect(code).toContain('cmp #10');
    expect(code).toContain('sbc #10');
    expect(code).not.toContain('lda #0');
  });

  it('clears carry before adding, so a stale carry cannot add two', () => {
    const code = lowerAdd({ kind: 'add', variable: 'p0_score', amount: 1 }, 10, '.s0');
    expect(code[code.findIndex((l) => l.includes('adc')) - 1]).toContain('clc');
  });

  // The wrap branches FORWARD to a label. `bcc *+4` would be shorter and is
  // what a human writes, but neither our assembler nor cycleCost parses a
  // PC-relative operand, so the budget gate could not see it.
  it('branches forward to a label, which cycleCost can cost', () => {
    const code = lowerAdd({ kind: 'add', variable: 'p0_score', amount: 1 }, 10, '.s0');
    expect(code).toContain('.s0Ok');
    expect(() => cycleCost(code)).not.toThrow();
  });
});

describe('lowerCollision', () => {
  const RULE = {
    a: 'tank0',
    b: 'tank1',
    debounce: 'tank0_tank1_hit',
    actions: [{ kind: 'add' as const, variable: 'p0_score', amount: 1 }],
  };
  const LATCH = { register: 'CXPPMM', bit: 0x80 };
  const ACTIONS = lowerAdd({ kind: 'add', variable: 'p0_score', amount: 1 }, 10, '.s0');

  it('tests the latch the pair reports through', () => {
    expect(text(lowerCollision(RULE, LATCH, '.c0', ACTIONS))).toContain('bit CXPPMM');
  });

  /**
   * THE debounce. TIA latches are LEVEL, not edge: they stay set for every
   * frame the objects overlap. Scoring once per contact is the language's
   * promise, and the hardware does not provide it -- so the flag is set on the
   * first frame of contact and cleared only when contact ends.
   */
  it('scores only on the first frame of a contact', () => {
    const code = text(lowerCollision(RULE, LATCH, '.c0', ACTIONS));
    expect(code).toContain('lda tank0_tank1_hit');
    expect(code).toContain('bne .c0Done');
    expect(code).toContain('sta tank0_tank1_hit');
  });

  it('clears the flag when the contact ends, or it never scores twice', () => {
    const code = lowerCollision(RULE, LATCH, '.c0', ACTIONS);
    const noContact = code.findIndex((l) => l === '.c0NoContact');
    expect(noContact).toBeGreaterThan(0);
    expect(code.slice(noContact).join('\n')).toContain('lda #0');
    expect(code.slice(noContact).join('\n')).toContain('sta tank0_tank1_hit');
  });

  /**
   * `bit` copies D7 into N and D6 into V, so a D7 latch tests with `bpl` and a
   * D6 latch with `bvc`. A lowerer that always used `bpl` would read the wrong
   * half of CXPPMM for a missile pair and score on somebody else's collision.
   */
  it('branches on V rather than N for a D6 latch', () => {
    const d6 = text(lowerCollision(RULE, { register: 'CXPPMM', bit: 0x40 }, '.c0', ACTIONS));
    expect(d6).toContain('bvc .c0NoContact');
    expect(d6).not.toContain('bpl .c0NoContact');
  });

  // Straight-line with forward branches only, which is what lets cycleCost
  // give the vertical-blank budget a worst case.
  it('is costable, so the budget gate can see it', () => {
    expect(cycleCost(lowerCollision(RULE, LATCH, '.c0', ACTIONS))).toBeGreaterThan(0);
  });
});
