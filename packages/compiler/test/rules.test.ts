import { parse } from '@player1dsl/parser';
import {
  CPU_CYCLES_PER_SCANLINE,
  cycleCost,
  fragmentCosts,
  movementBounds,
  POSITIONING_OFFSET,
} from '@player1dsl/runtime';
import { describe, expect, it } from 'vitest';
import {
  allocateGameRam,
  build,
  check,
  edgeRest,
  type HopRule,
  type LanesIr,
  lowerAdd,
  lowerAssign,
  lowerCollision,
  lowerHop,
  lowerMove,
  lowerReaches,
  lowerReturn,
  lowerTouches,
  lowerTraffic,
  type MoveRule,
  type WhenHitsIr,
  type WhenTouchesIr,
} from '../src/index.ts';
import { REFERENCE, read, rules } from './support/lane-scenes.ts';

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
   * Before E708 a vertical-only move lowered to all four directions. Rally's
   * phase D emits only the chosen ones: asserted by the OTHER axis's steps
   * being absent, since the chosen ones are present either way.
   */
  it('emits only the up and down directions for a vertical-only move', () => {
    const code = lowerMove({ ...RULE, axes: 'vertical' }, movementBounds(ARENA), '.m0');
    const joined = text(code);
    expect(joined).toContain('inc tank0_y');
    expect(joined).toContain('dec tank0_y');
    expect(joined).not.toContain('tank0_x');
    expect(joined).not.toContain('and #$40'); // left
    expect(joined).not.toContain('and #$80'); // right
    expect(code.filter((l) => l.trim() === 'sta WSYNC')).toHaveLength(2);
  });

  it('emits only the left and right directions for a horizontal-only move', () => {
    const code = lowerMove({ ...RULE, axes: 'horizontal' }, movementBounds(ARENA), '.m0');
    const joined = text(code);
    expect(joined).toContain('inc tank0_x');
    expect(joined).toContain('dec tank0_x');
    expect(joined).not.toContain('tank0_y');
    expect(joined).not.toContain('and #$10'); // up
    expect(joined).not.toContain('and #$20'); // down
    expect(code.filter((l) => l.trim() === 'sta WSYNC')).toHaveLength(2);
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

describe('lowerMove by velocity', () => {
  const VELOCITY: MoveRule = {
    ...RULE,
    actor: 'puck',
    source: { kind: 'velocity', vx: 'puck_vx', vy: 'puck_vy' },
  };
  const zeroPage = new Set(['puck_x', 'puck_y', 'puck_vx', 'puck_vy']);

  /** The instructions between a label and the next label, trimmed. */
  function arm(code: readonly string[], label: string): string[] {
    const at = code.indexOf(label);
    expect(at, label).toBeGreaterThan(0);
    const rest = code.slice(at + 1);
    const next = rest.findIndex((l) => l.startsWith('.'));
    return rest.slice(0, next < 0 ? undefined : next).map((l) => l.trim());
  }

  /**
   * THE sign branch. A negative component takes the dec step with the lower
   * clamp, and anything else the inc step with the upper -- not `adc` and an
   * unsigned clamp, under which x = 0 with vx = -1 wraps to 255 and the right
   * clamp pins it there. The emulator half of this is rally-rules.test.ts.
   */
  it('branches on the sign: dec with the lower clamp, inc with the upper', () => {
    const bounds = movementBounds(ARENA);
    const code = lowerMove(VELOCITY, bounds, '.v0');
    const lines = code.map((l) => l.trim());
    const load = lines.indexOf('lda puck_vx');
    expect(lines[load + 1]).toBe('bmi .v0XNeg');
    expect(lines.slice(load + 2, load + 7)).toEqual([
      'ldx puck_x',
      `cpx #${bounds.xMax}`,
      'bcs .v0XDone',
      'inc puck_x',
      'jmp .v0XDone',
    ]);
    expect(arm(code, '.v0XNeg')).toEqual([
      'ldx puck_x',
      `cpx #${bounds.xMin + 1}`,
      'bcc .v0XDone',
      'dec puck_x',
    ]);
    expect(text(code)).not.toContain('adc');
  });

  it('moves y by vy with the same clamps, up being the larger counter', () => {
    const bounds = movementBounds(ARENA);
    const code = lowerMove(VELOCITY, bounds, '.v0');
    expect(arm(code, '.v0YNeg')).toEqual([
      'ldx puck_y',
      `cpx #${bounds.yMin + 1}`,
      'bcc .v0YDone',
      'dec puck_y',
    ]);
    expect(text(code)).toContain(`cpx #${bounds.yMax}`);
    expect(text(code)).toContain('lda puck_vy');
  });

  /**
   * One WSYNC per AXIS, after both arms. Only one arm runs, and
   * `fragmentCosts` counts WSYNCs in the text: one in each arm would charge two
   * lines where one executes, and vertical blank would run a line short.
   *
   * 41 worst-case cycles an axis, both arms charged: `lda zp` 3, `bmi` 4,
   * the inc arm 3 + 2 + 4 + 5 and its `jmp` 3, the dec arm 3 + 2 + 4 + 5, and
   * `sta WSYNC` 3.
   */
  it('costs one line and 41 worst-case cycles an axis', () => {
    const code = lowerMove(VELOCITY, movementBounds(ARENA), '.v0');
    expect(code.filter((l) => l.trim() === 'sta WSYNC')).toHaveLength(2);
    const costs = fragmentCosts(code, { zeroPage });
    expect(costs.fragments.map((f) => f.cycles)).toEqual([41, 41]);
    expect(costs.fragments.map((f) => f.lines)).toEqual([1, 1]);
    expect(costs.remainder).toBe(0);
  });

  it('moves only the axes the rule names', () => {
    const vertical = text(
      lowerMove({ ...VELOCITY, axes: 'vertical' }, movementBounds(ARENA), '.v0'),
    );
    expect(vertical).toContain('puck_y');
    expect(vertical).not.toContain('puck_x');
    expect(vertical).not.toContain('puck_vx');
    const horizontal = text(
      lowerMove({ ...VELOCITY, axes: 'horizontal' }, movementBounds(ARENA), '.v0'),
    );
    expect(horizontal).toContain('puck_x');
    expect(horizontal).not.toContain('puck_y');
  });

  it('reads no joystick', () => {
    expect(text(lowerMove(VELOCITY, movementBounds(ARENA), '.v0'))).not.toContain('SWCHA');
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
    span: { file: 't.p1', offset: 0, length: 0, line: 1, column: 1 },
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
    const noContact = code.indexOf('.c0NoContact');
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

describe('lowerAssign', () => {
  const zeroPage = new Set(['puck_vx', 'puck_vy', 'puck_x']);

  // Stored as its byte: unmasked, -1 reached the source as `#$-1`.
  it("stores a literal as its two's complement byte, in 5 cycles", () => {
    const code = lowerAssign({
      kind: 'assign',
      variable: 'puck_vx',
      value: { kind: 'literal', value: -1 },
    });
    expect(code.map((l) => l.trim())).toEqual(['lda #$FF', 'sta puck_vx']);
    expect(cycleCost(code, { zeroPage })).toBe(5);
  });

  /**
   * The design's sequence: invert, then add one, with the carry cleared first
   * -- a stale carry would add two. Whether it gives -1 for 1 and 1 for -1 is
   * run in rally-rules.test.ts.
   */
  it('negates as lda / eor #$FF / clc / adc #1 / sta, in 12 cycles', () => {
    const code = lowerAssign({
      kind: 'assign',
      variable: 'puck_vx',
      value: { kind: 'negate', variable: 'puck_vy' },
    });
    expect(code.map((l) => l.trim())).toEqual([
      'lda puck_vy',
      'eor #$FF',
      'clc',
      'adc #1',
      'sta puck_vx',
    ]);
    expect(cycleCost(code, { zeroPage })).toBe(12);
  });

  // An action, like lowerAdd: the WSYNC is the context's.
  it('ends on no WSYNC of its own', () => {
    const code = lowerAssign({
      kind: 'assign',
      variable: 'puck_x',
      value: { kind: 'literal', value: 80 },
    });
    expect(code.some((l) => l.includes('WSYNC'))).toBe(false);
  });
});

describe('lowerTouches', () => {
  const bounds = movementBounds(ARENA);
  const rule = (edges: WhenTouchesIr['edges']): WhenTouchesIr => ({
    actor: 'puck',
    band: 'field',
    edges,
    debounce: 'puck_touch',
    actions: [],
  });
  const zeroPage = new Set(['puck_x', 'puck_y', 'puck_touch']);

  /**
   * The compare is the CLAMP's constant and branch, so the condition is "the
   * clamp would stop the next step outward", and it holds first on the value
   * the clamp rests on. A lower bound rests one below its constant.
   */
  it.each([
    ['left', 'puck_x', bounds.xMin + 1, 'bcc', bounds.xMin],
    ['right', 'puck_x', bounds.xMax, 'bcs', bounds.xMax],
    ['top', 'puck_y', bounds.yMax, 'bcs', bounds.yMax],
    ['bottom', 'puck_y', bounds.yMin + 1, 'bcc', bounds.yMin],
  ] as const)(
    'tests the %s edge with the clamp constant that rests it there',
    (edge, variable, constant, branch, rest) => {
      expect(edgeRest(bounds, edge)).toBe(rest);
      const lines = lowerTouches(rule([edge]), bounds, '.t0', []).map((l) =>
        l.split(';')[0]?.trim(),
      );
      const load = lines.indexOf(`lda ${variable}`);
      expect(lines.slice(load, load + 3)).toEqual([
        `lda ${variable}`,
        `cmp #${constant}`,
        `${branch} .t0Contact`,
      ]);
    },
  );

  /** The clamp emits the same constant and branch, so the two cannot drift apart. */
  it('uses the constants the clamp uses', () => {
    const move = lowerMove({ ...RULE, actor: 'puck' }, bounds, '.m0').map((l) => l.trim());
    const clamps = move.flatMap((l, i) =>
      l.startsWith('cpx #') ? [`${l.slice(5)} ${move[i + 1]?.slice(0, 3)}`] : [],
    );
    expect(clamps).toHaveLength(4);
    const tests = (['left', 'right', 'top', 'bottom'] as const).map((edge) => {
      const lines = lowerTouches(rule([edge]), bounds, '.t0', []).map(
        (l) => l.split(';')[0]?.trim() ?? '',
      );
      const at = lines.findIndex((l) => l.startsWith('cmp #'));
      return `${lines[at]?.slice(5)} ${lines[at + 1]?.slice(0, 3)}`;
    });
    expect(tests).toEqual(clamps); // left, right, up (top), down (bottom): the clamp's order
  });

  it('fires the actions once per contact, as hits does', () => {
    const action = ['    inc puck_x'];
    const code = lowerTouches(rule(['left']), bounds, '.t0', action).map(
      (l) => l.split(';')[0]?.trim() ?? '',
    );
    const contact = code.indexOf('.t0Contact');
    const noContact = code.indexOf('.t0NoContact');
    expect([contact, noContact].every((i) => i > 0)).toBe(true);
    // From contact: skip if already fired, act, then set the flag.
    expect(code.slice(contact + 1, contact + 6)).toEqual([
      'lda puck_touch',
      'bne .t0Done',
      'inc puck_x',
      'lda #1',
      'sta puck_touch',
    ]);
    // Off every edge: clear it, or it never fires again.
    expect(code.slice(noContact + 1, noContact + 3)).toEqual(['lda #0', 'sta puck_touch']);
  });

  /**
   * 32 worst-case cycles for one edge and no actions, every branch charged
   * taken: the test 3 + 2 + 4, `jmp` 3, the debounce read 3 + 4, the set
   * 2 + 3 and its `jmp` 3, the clear 2 + 3. Each more edge is 9.
   */
  it('costs 32 worst-case cycles for one edge, and 9 for each more', () => {
    expect(cycleCost(lowerTouches(rule(['left']), bounds, '.t0', []), { zeroPage })).toBe(32);
    expect(cycleCost(lowerTouches(rule(['top', 'bottom']), bounds, '.t0', []), { zeroPage })).toBe(
      41,
    );
  });

  it('ends on no WSYNC of its own: the caller ends the line after Done', () => {
    const code = lowerTouches(rule(['left']), bounds, '.t0', []);
    expect(code.some((l) => l.includes('WSYNC'))).toBe(false);
    expect(code.at(-1)).toBe('.t0Done');
  });
});

/** The reference .p1's lanes block, as the checker resolves it. */
function referenceLanes(): LanesIr {
  const lanes = check(parse(read(REFERENCE), REFERENCE)).scene.lanes;
  if (!lanes) throw new Error('the reference has no lanes block');
  return lanes;
}

/**
 * Lane crossing phase D, Task 1: `traffic moves`. One fragment, and one line,
 * per lane with traffic (plan, Decision 1).
 */
describe('lowerTraffic', () => {
  /**
   * PINNED from the plan's derivation, written before the lowering existed.
   * Right: lda zp 3, clc 2, adc # 2, cmp # 2, bcc 4 (charged taken across a
   * page), sbc # 2, sta zp 3, sta WSYNC 3 = 21. Left: lda 3, sec 2, sbc # 2,
   * bcs 4, adc # 2, sta 3, sta WSYNC 3 = 19. The zero-page set is written here
   * by name, never taken from the allocator, so a set that silently dropped a
   * byte would charge it as absolute and move the pin.
   */
  it("costs a right-moving car's fragment 21 worst-case cycles, and a left-moving car's 19", () => {
    const code = lowerTraffic(referenceLanes(), '.tf0');
    const costs = fragmentCosts(code, { zeroPage: new Set(['traffic_x_1', 'traffic_x_2']) });
    // Lane 1 moves right at speed 1, lane 2 left at speed 1 (the .p1's literals).
    expect(costs.fragments[0]?.cycles).toBe(21);
    expect(costs.fragments[1]?.cycles).toBe(19);
    expect(costs.remainder).toBe(0);
  });

  it('emits one fragment per traffic lane, top down, each opening with its comment', () => {
    const code = lowerTraffic(referenceLanes(), '.tf0');
    const costs = fragmentCosts(code);
    expect(costs.fragments).toHaveLength(7);
    // The comment line is an interface: every known-positive anchors on it.
    expect(code.filter((l) => l.startsWith('; lane '))).toEqual([
      "; lane 1's traffic, right at speed 1",
      "; lane 2's traffic, left at speed 1",
      "; lane 3's traffic, right at speed 2",
      "; lane 5's traffic, right at speed 3",
      "; lane 6's traffic, left at speed 1",
      "; lane 7's traffic, right at speed 1",
      "; lane 8's traffic, left at speed 2",
    ]);
    // Each in turn writes its own lane's byte, and only that one.
    const stores = code.filter((l) => /^\s+sta traffic_x_/.test(l)).map((l) => l.trim());
    expect(stores).toEqual([1, 2, 3, 5, 6, 7, 8].map((i) => `sta traffic_x_${i}`));
  });
});

/**
 * Every lowered fragment is straight-line code with forward branches that land
 * INSIDE it. A branch or jump past the fragment's `sta WSYNC` skips the line
 * end it was charged for: the frame is a line short on the frames it is taken.
 */
const BRANCHES = new Set(['bcc', 'bcs', 'beq', 'bne', 'bmi', 'bpl', 'bvc', 'bvs', 'jmp']);

/** Each branch or jump whose label is not after it and before the next `sta WSYNC`. */
function escapes(code: readonly string[]): string[] {
  const lines = code.map((l) => l.split(';')[0]?.trim() ?? '');
  return lines.flatMap((line, i) => {
    const [op, target] = line.split(/\s+/);
    if (!op || !BRANCHES.has(op)) return [];
    const end = lines.findIndex((l, j) => j > i && l === 'sta WSYNC');
    const at = lines.findIndex((l, j) => j > i && l === target);
    return at < 0 || end < 0 || at > end ? [`${line}, line ${i + 1}, leaves its fragment`] : [];
  });
}

describe('no branch or jump in lowered rule code leaves its fragment', () => {
  it('names a bcc and a jmp past a sta WSYNC in a hand-written list', () => {
    const bad = [
      '    lda frog_x',
      '    bcc .far',
      '    sta WSYNC',
      '.far',
      '    jmp .farther',
      '    sta WSYNC',
      '.farther',
      '    sta WSYNC',
    ];
    expect(escapes(bad)).toEqual([
      'bcc .far, line 2, leaves its fragment',
      'jmp .farther, line 5, leaves its fragment',
    ]);
  });

  const bounds = movementBounds(ARENA);
  const latch = { register: 'CXPPMM', bit: 0x80 };
  const add = lowerAdd({ kind: 'add', variable: 'p0_score', amount: 1 }, 10, '.s0');
  const hit = {
    a: 'tank0',
    b: 'tank1',
    debounce: 'tank0_tank1_hit',
    actions: [],
    span: { file: 't.p1', offset: 0, length: 0, line: 1, column: 1 },
  };
  const touch: WhenTouchesIr = {
    actor: 'puck',
    band: 'field',
    edges: ['left', 'right'],
    debounce: 'puck_touch',
    actions: [],
  };
  // `lowerCollision` and `lowerTouches` end on their `Done` label: the caller
  // ends the line, so its WSYNC is appended as `build.ts` appends it.
  const lowered: readonly (readonly [string, readonly string[]])[] = [
    ['a joystick move', lowerMove(RULE, bounds, '.m0')],
    [
      'a move by velocity',
      lowerMove(
        { ...RULE, actor: 'puck', source: { kind: 'velocity', vx: 'puck_vx', vy: 'puck_vy' } },
        bounds,
        '.v0',
      ),
    ],
    ['an edge event', [...lowerTouches(touch, bounds, '.t0', add), '    sta WSYNC']],
    ['a hits rule', [...lowerCollision(hit, latch, '.c0', add), '    sta CXCLR', '    sta WSYNC']],
    ['the traffic', lowerTraffic(referenceLanes(), '.tf0')],
  ];

  it.each(lowered)('in %s', (_, code) => {
    // testing.md 3: a list with no branch in it would pass with nothing checked.
    expect(code.some((l) => BRANCHES.has(l.trim().split(/\s+/)[0] ?? ''))).toBe(true);
    expect(escapes(code)).toEqual([]);
  });
});

/**
 * Lane crossing phase D, Task 2: `hops`. Three fragments, each ending on its
 * own `sta WSYNC` (plan, Decision 2): the gate, the vertical hop, the sideways
 * hop. The stick travels between them in Y.
 */
describe('lowerHop', () => {
  const HOP: HopRule = { kind: 'hop', actor: 'frog', control: 'joystick1', within: 'road' };
  const crosser = () => referenceLanes().crosser;
  const WITH = new Set(['frog_held', 'frog_lane', 'frog_x', 'hopArrived']);
  const WITHOUT = new Set(['frog_held', 'frog_lane', 'frog_x']);
  const cycles = (code: readonly string[], zeroPage: ReadonlySet<string>) =>
    fragmentCosts(code, { zeroPage }).fragments.map((f) => f.cycles);

  /**
   * PINNED from the plan's costed text ("The hop, exactly as costed"), written
   * before the lowering. Each set is named here, never taken from the
   * allocator: left out of it, `hopArrived` is charged as absolute, one cycle
   * more a store, and the gate and the vertical hop read 50 and 62.
   */
  it('is three fragments, of 49, 60 and 50 worst-case cycles with hopArrived, and 44, 52 and 50 without', () => {
    const withArrived = lowerHop(HOP, crosser(), 10, 'hopArrived', '.hp0');
    expect(cycles(withArrived, WITH)).toEqual([49, 60, 50]);
    expect(cycles(lowerHop(HOP, crosser(), 10, null, '.hp0'), WITHOUT)).toEqual([44, 52, 50]);
    expect(cycles(withArrived, WITHOUT)).toEqual([50, 62, 50]);
    expect(fragmentCosts(withArrived).remainder).toBe(0);
  });

  it("writes Y only with the gate's tay and the vertical hop's two ldy #$FF", () => {
    const code = lowerHop(HOP, crosser(), 10, 'hopArrived', '.hp0').map(
      (l) => l.split(';')[0]?.trim() ?? '',
    );
    const writesY = code.filter((l) => /^(ldy|tay|iny|dey)\b/.test(l));
    expect(writesY).toEqual(['tay', 'ldy #$FF', 'ldy #$FF']);
    // The tay ends the gate, so Y carries the stick into the next fragment.
    const firstWsync = code.indexOf('sta WSYNC');
    expect(code[firstWsync - 1]).toBe('tay');
  });

  it('is emitted as its three fragments together, so nothing writes Y between them', () => {
    const text = rules(read(REFERENCE), 'every frame:\n  frog hops with joystick1 within road\n');
    const ir = check(parse(text, REFERENCE));
    const [rule] = ir.everyFrame.actions;
    expect(rule?.kind).toBe('hop');
    const lanes = ir.scene.lanes as LanesIr;
    const hop = lowerHop(rule as HopRule, lanes.crosser, lanes.lanes.length, null, '.hp0');
    expect(hop.length).toBeGreaterThan(30); // testing.md 3: there is a hop to find
    expect(build(ir).source).toContain(hop.join('\n'));
  });

  it('keeps the high nibble for joystick1 and the low nibble for joystick2', () => {
    const one = lowerHop(HOP, crosser(), 10, null, '.hp0').map((l) => l.split(';')[0]?.trim());
    expect(one).toContain('ora #$0F');
    expect(['and #$10', 'and #$20', 'and #$40', 'and #$80'].every((m) => one.includes(m))).toBe(
      true,
    );
    const two = lowerHop({ ...HOP, control: 'joystick2' }, crosser(), 10, null, '.hp0').map((l) =>
      l.split(';')[0]?.trim(),
    );
    expect(two).toContain('ora #$F0');
    expect(['and #$01', 'and #$02', 'and #$04', 'and #$08'].every((m) => two.includes(m))).toBe(
      true,
    );
    expect(two.some((l) => l === 'and #$10' || l === 'ora #$0F')).toBe(false);
  });

  it('refuses a hop with paddle1 with E702', () => {
    try {
      lowerHop({ ...HOP, control: 'paddle1' }, crosser(), 10, null, '.hp0');
      throw new Error('should have thrown');
    } catch (error) {
      const first = (error as { diagnostics?: { code: string }[] }).diagnostics?.[0];
      expect(first?.code).toBe('E702');
    }
  });

  it('compares the last lane it is given and the x bounds of the design', () => {
    const code = lowerHop(HOP, crosser(), 10, null, '.hp0').map((l) => l.split(';')[0]?.trim());
    expect(code).toContain('cpx #9'); // ten lanes: the last is 9
    expect(code).toContain('cmp #8'); // x - 8 would leave the screen below 8
    expect(code).toContain('cmp #142'); // x + 8 would pass 149 from 142
  });

  it('branches only inside its own fragments', () => {
    expect(escapes(lowerHop(HOP, crosser(), 10, 'hopArrived', '.hp0'))).toEqual([]);
  });
});

/**
 * Lane crossing phase D, Task 3: `returns`, `reaches` and the contact flag.
 * Every zero-page set is written in its test by name. The score bytes are
 * `p0_score` and `p1_score`, which is what `p1 check`'s RAM map (the same
 * `allocateGameRam`) lists for the reference's two scores.
 */
describe('returns, reaches and the contact flag', () => {
  const ir = () => check(parse(read(REFERENCE), REFERENCE));
  const SCORES = ['p0_score', 'p1_score'];
  const returnRule = { kind: 'return' as const, actor: 'frog', lane: 9 };
  const ADD_P0 = lowerAdd({ kind: 'add', variable: 'p0_score', amount: 1 }, 10, '.a0');
  const ADD_P1 = lowerAdd({ kind: 'add', variable: 'p1_score', amount: 1 }, 10, '.a1');

  it("names the score bytes as p1 check's RAM map lists them", () => {
    const map = allocateGameRam(ir(), 2, 2);
    expect(SCORES.every((name) => map.slots.has(name))).toBe(true);
  });

  it('returns in 10 cycles, writing only frog_x and frog_lane', () => {
    const code = lowerReturn(returnRule, referenceLanes().crosser);
    expect(cycleCost(code, { zeroPage: new Set(['frog_x', 'frog_lane']) })).toBe(10);
    // The .p1's `at 76 in start`, and start is lane 9.
    expect(code.map((l) => l.split(';')[0]?.trim())).toEqual([
      'lda #76',
      'sta frog_x',
      'lda #9',
      'sta frog_lane',
    ]);
  });

  /**
   * PINNED: lda hopArrived 3, cmp # 2, bne 4, the score add 18, the return 10,
   * sta WSYNC 3 = 40. The rule compares the lane entered plus one, so lane 0
   * (the goal) is #1 and 0 means "none".
   */
  it("lowers the reference's reaches rule to one fragment of 40 cycles", () => {
    const [rule] = ir().reaches;
    expect(rule?.lane).toBe(0);
    const code = [
      ...lowerReaches(
        rule as NonNullable<typeof rule>,
        'hopArrived',
        '.rc0',
        [...ADD_P0, ...lowerReturn(returnRule, referenceLanes().crosser)],
        'goal',
      ),
      '    sta WSYNC',
    ];
    expect(code[0]).toBe('; when frog reaches goal');
    expect(code.map((l) => l.split(';')[0]?.trim()).slice(1, 3)).toEqual([
      'lda hopArrived',
      'cmp #1',
    ]);
    const zeroPage = new Set(['frog_x', 'frog_lane', 'hopArrived', ...SCORES]);
    expect(fragmentCosts(code, { zeroPage }).fragments.map((f) => f.cycles)).toEqual([40]);
    expect(escapes(code)).toEqual([]);
  });

  /**
   * PINNED: the hits rule with its return, and no flag set after it, is 56
   * (the flag store is 5, the return 10); `hits-only.p1`'s, which only
   * scores, is still 51.
   */
  it('lowers its hits rule, with the return, in 56 cycles, and hits-only.p1 in 51 still', () => {
    const latch = { register: 'CXPPMM', bit: 0x80 };
    const [hit] = ir().collisions;
    const withReturn = [
      ...lowerCollision(
        hit as WhenHitsIr,
        latch,
        '.hit0',
        [...ADD_P1, ...lowerReturn(returnRule, referenceLanes().crosser)],
        { endsContact: true },
      ),
      '    sta CXCLR',
      '    sta WSYNC',
    ];
    const zeroPage = new Set(['frog_x', 'frog_lane', 'frog_traffic_hit', ...SCORES]);
    expect(fragmentCosts(withReturn, { zeroPage }).fragments.map((f) => f.cycles)).toEqual([56]);
    // The flag is left clear: no `lda #1` stores to it.
    const lines = withReturn.map((l) => l.split(';')[0]?.trim() ?? '');
    expect(lines.filter((l) => l === 'sta frog_traffic_hit')).toHaveLength(1);
    expect(lines[lines.indexOf('sta frog_traffic_hit') - 1]).toBe('lda #0');
    expect(escapes(withReturn)).toEqual([]);

    const HITS_ONLY = 'tests/fixtures/p1/lanes/hits-only.p1';
    const [only] = check(parse(read(HITS_ONLY), HITS_ONLY)).collisions;
    expect(only?.actions).toEqual([{ kind: 'add', variable: 'p1_score', amount: 1 }]);
    const scoring = [
      ...lowerCollision(only as WhenHitsIr, latch, '.hit0', ADD_P1),
      '    sta CXCLR',
      '    sta WSYNC',
    ];
    const plain = new Set(['frog_traffic_hit', ...SCORES]);
    expect(fragmentCosts(scoring, { zeroPage: plain }).fragments.map((f) => f.cycles)).toEqual([
      51,
    ]);
  });

  it('lowers a collision without endsContact exactly as before: the flag set after the actions', () => {
    const RALLY = 'tests/fixtures/p1/rally-surface.p1';
    const rally = check(parse(read(RALLY), RALLY));
    expect(rally.collisions.length).toBeGreaterThan(0);
    for (const [i, rule] of rally.collisions.entries()) {
      const latch = { register: 'CXP0FB', bit: 0x40 };
      const before = lowerCollision(rule, latch, `.hit${i}`, ADD_P0);
      expect(lowerCollision(rule, latch, `.hit${i}`, ADD_P0, {})).toEqual(before);
      expect(lowerCollision(rule, latch, `.hit${i}`, ADD_P0, { endsContact: false })).toEqual(
        before,
      );
      const lines = before.map((l) => l.trim());
      const set = lines.indexOf(`sta ${rule.debounce}`);
      expect(lines.slice(set - 1, set + 1)).toEqual(['lda #1', `sta ${rule.debounce}`]);
    }
  });
});
