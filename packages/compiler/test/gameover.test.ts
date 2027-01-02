import { assembleSource } from '@player1dsl/assembler';
import { Machine } from '@player1dsl/emulator';
import { parse } from '@player1dsl/parser';
import { cycleCost, fragmentCosts } from '@player1dsl/runtime';
import { describe, expect, it } from 'vitest';
import {
  allocateRam,
  beforeOverscanRules,
  build,
  check,
  frozenBlank,
  type GameIr,
  type Gated,
  gameOverByte,
  gate,
  lowerLoseLife,
  runOutCheck,
} from '../src/index.ts';
import { edit, read, rules } from './support/lane-scenes.ts';
import { readSilent } from './support/silent.ts';

/**
 * The code that freezes a game and restarts it, read as text and, where it is
 * arithmetic, run alone. `lives-game.test.ts` in the emulator package plays the
 * whole ROMs. The costs are the hand-worked predictions of
 * docs/kernel-measurements.md, "Lives, the freeze and the restart".
 */

const LIVES = 'tests/fixtures/p1/lives';
/** Silent: the predictions are of what lives cost, and sound.test.ts has what sound does. */
const FROG = readSilent(`${LIVES}/frog-lives.p1`);
const FROG_DIGIT = read(`${LIVES}/frog-lives-digit.p1`);
const RALLY = read(`${LIVES}/rally-lives.p1`);

const game = (text: string): GameIr => check(parse(text, 'gameover.p1'));

const RAM = allocateRam([
  { name: 'gameOver', type: 'byte', initial: 0 },
  { name: 'ships_lives', type: 'byte', initial: 3 },
]);
const ZERO_PAGE = new Set(RAM.slots.keys());

const bare = (line: string): string => line.split(';')[0]?.trim() ?? '';
const WSYNC = '    sta WSYNC';

/** `nop`s and a WSYNC: one line that costs exactly `cycles`, which must be odd. */
function line(cycles: number): string[] {
  const code = [...Array.from({ length: (cycles - 3) / 2 }, () => '    nop'), WSYNC];
  if (cycleCost(code) !== cycles) throw new Error(`no line of ${cycles} cycles`);
  return code;
}

/** The bytes a fragment leaves in zero page, run alone. */
function run(code: readonly string[], before: Readonly<Record<string, number>>): Uint8Array {
  const equates = [...RAM.slots].map(([name, at]) => `${name} = ${at}`);
  const source = [
    '    processor 6502',
    'VSYNC = 0',
    'WSYNC = 2',
    ...equates,
    '    seg code',
    '    org $F000',
    'Reset',
    ...Object.entries(before).flatMap(([name, value]) => [`    lda #${value}`, `    sta ${name}`]),
    ...code,
    'Frames',
    '    lda #2',
    '    sta VSYNC',
    WSYNC,
    '    lda #0',
    '    sta VSYNC',
    WSYNC,
    '    jmp Frames',
    '    org $FFFC',
    '    .word Reset',
    '    .word Reset',
  ];
  const machine = new Machine(assembleSource(`${source.join('\n')}\n`, 'alone.asm').rom);
  machine.runFrame();
  machine.runFrame();
  return machine.riot.ram;
}

describe('taking a life', () => {
  const code = lowerLoseLife({ kind: 'loseLife', variable: 'ships_lives' }, '.a');

  it.each([
    [9, 8],
    [3, 2],
    [1, 0],
    [0, 0],
  ])('%i leaves %i: it stops at 0', (from, to) => {
    expect(run(code, { ships_lives: from })[1]).toBe(to);
  });

  it('is an action: 12 cycles, and no WSYNC of its own', () => {
    expect(cycleCost(code, { zeroPage: ZERO_PAGE })).toBe(12);
    expect(code.map(bare)).not.toContain('sta WSYNC');
  });
});

describe('the end of a game', () => {
  const rule = { ...(game(RALLY).runOut ?? never()), variable: 'ships_lives' };

  it('starts waiting for a release (1) at 0 lives, and not before', () => {
    const code = runOutCheck(rule, '.o');
    expect(run(code, { ships_lives: 0, gameOver: 0 })[0]).toBe(1);
    expect(run(code, { ships_lives: 1, gameOver: 0 })[0]).toBe(0);
  });

  it('is one line of 15 cycles', () => {
    const costs = fragmentCosts(runOutCheck(rule, '.o'), { zeroPage: ZERO_PAGE });
    expect(costs.remainder).toBe(0);
    expect(costs.fragments.map((f) => f.cycles)).toEqual([15]);
  });
});

function never(): never {
  throw new Error('the scene should have a run out rule');
}

/** Both arms of emitted gate text, as the processor runs them: from the test to the end. */
function arms(code: readonly string[], label: string): { live: string[]; frozen: string[] } {
  const at = (text: string) => {
    const found = code.map(bare).indexOf(text);
    if (found < 0) throw new Error(`no "${text}" in the gate`);
    return found;
  };
  const way = code.slice(0, at(`jmp ${label}Frozen`));
  return {
    live: [...way, ...code.slice(at(`${label}Live`) + 1, at(`${label}Frozen`))],
    frozen: [
      ...way,
      ...code.slice(at(`jmp ${label}Frozen`), at(`${label}Live`)),
      ...code.slice(at(`${label}Frozen`) + 1, at(`${label}Done`)),
    ],
  };
}

/** Lines each arm spends, counted here from its text, and its first line's cycles. */
function read2(gated: Gated, before: readonly string[] = []) {
  const { live, frozen } = arms(gated.code, '.blank');
  return [live, frozen].map((arm) => {
    const costs = fragmentCosts([...before, ...arm], { zeroPage: ZERO_PAGE });
    return {
      lines: arm.map(bare).filter((l) => l === 'sta WSYNC').length,
      first: costs.fragments[0]?.cycles ?? 0,
      most: Math.max(...costs.fragments.map((f) => f.cycles)),
      after: costs.remainder,
    };
  });
}

describe('FRAME-1: the two arms spend the same lines', () => {
  const some = (n: number) => Array.from({ length: n }, () => line(21)).flat();

  it.each([
    ['live longer', 5, 2, 5],
    ['frozen longer', 1, 4, 4],
    ['equal', 3, 3, 3],
    ['no live rules at all', 0, 2, 2],
  ])('%s', (_, live, frozen, lines) => {
    const gated = gate(some(live), some(frozen), 'vertical-blank', RAM, []);
    expect(gated.lines).toBe(lines);
    expect(read2(gated).map((arm) => arm.lines)).toEqual([lines, lines]);
  });

  it('costs the test with each arm: 7 cycles to the live one and 10 to the frozen', () => {
    const gated = gate(line(21), line(21), 'vertical-blank', RAM, []);
    expect(read2(gated).map((arm) => arm.first)).toEqual([28, 31]);
    // The live arm jumps over the frozen one, after its last WSYNC.
    expect(read2(gated).map((arm) => arm.after)).toEqual([3, 0]);
    expect(cycleCost(gated.closing)).toBe(3);
  });

  it('reports the dearer arm, and not the two together', () => {
    const cost = (gated: Gated) => cycleCost(gated.worst, { zeroPage: ZERO_PAGE });
    // 7 + 5 x 21 + 3, against 10 + 21 + 4 x 3.
    expect(cost(gate(some(5), some(1), 'vertical-blank', RAM, []))).toBe(115);
    // 10 + 5 x 21, against 7 + 21 + 4 x 3 + 3.
    expect(cost(gate(some(1), some(5), 'vertical-blank', RAM, []))).toBe(115);
  });

  /** 11 cycles before the gate, as at the start of vertical blank. */
  const BEFORE = ['    nop', '    nop', '    nop', '    nop', '    lda gameOver'];

  it('gives the opening a line of its own in the arm that needs one, and pads the other', () => {
    expect(cycleCost(BEFORE, { zeroPage: ZERO_PAGE })).toBe(11);
    // Live: 11 + 7 + 57 = 75, and 77. Frozen: 11 + 10 + 55 = 76, and 78.
    for (const [live, frozen, lines] of [
      [57, 21, 1],
      [59, 21, 2],
      [21, 55, 1],
      [21, 57, 2],
      [59, 57, 2],
      [75, 75, 2],
    ] as const) {
      const gated = gate(line(live), line(frozen), 'vertical-blank', RAM, BEFORE);
      const read = read2(gated, BEFORE);
      expect([live, frozen, gated.lines]).toEqual([live, frozen, lines]);
      expect(read.map((arm) => arm.lines)).toEqual([lines, lines]);
      expect(Math.max(...read.map((arm) => arm.most))).toBeLessThanOrEqual(76);
    }
  });

  it('spends the opening line of the shorter arm out of its padding', () => {
    // The live arm is 4 lines; the frozen one is 1 and its opening.
    const gated = gate(some(4), line(75), 'vertical-blank', RAM, BEFORE);
    expect(gated.lines).toBe(4);
  });
});

describe('the frozen arm of vertical blank', () => {
  it.each([
    ['frog-lives', FROG, [26, 75, 15]],
    ['frog-lives-digit', FROG_DIGIT, [26, 75, 15]],
    ['rally-lives', RALLY, [26, 74, 15]],
  ])('%s: the button, then the restart, a line each and none over 76', (_, text, cycles) => {
    const ir = game(text);
    const names = [...ir.variables.map((v) => v.name), 'gameOver'];
    const costs = fragmentCosts(frozenBlank(ir, '.f'), { zeroPage: new Set(names) });
    expect(costs.remainder).toBe(0);
    expect(costs.fragments.map((f) => f.cycles)).toEqual(cycles);
  });

  it.each([
    ['joystick1', 'INPT4', FROG],
    ['joystick2', 'INPT5', RALLY],
  ])('%s: reads %s, once', (_, register, text) => {
    const code = frozenBlank(game(text), '.f').map(bare);
    expect(code.filter((l) => l.includes('INPT'))).toEqual([`bit ${register}`]);
  });

  it('stores every value the game declares, zeros and negative ones included', () => {
    const ir = game(RALLY);
    const code = frozenBlank(ir, '.f').map(bare);
    const stored = new Map<string, number>();
    let value = -1;
    for (const text of code) {
      const load = /^lda #\$([0-9A-F]{2})$/.exec(text);
      if (load?.[1]) value = Number.parseInt(load[1], 16);
      const store = /^sta (\w+_\w+)$/.exec(text);
      if (store?.[1]) stored.set(store[1], value);
    }
    expect(ir.variables.length).toBeGreaterThan(0);
    expect(Object.fromEntries(stored)).toEqual(
      Object.fromEntries(ir.variables.map((v) => [v.name, v.initial & 0xff])),
    );
    expect(stored.get('puck_vy')).toBe(0xff);
    expect(stored.get('p0_score')).toBe(0);
  });
});

describe('the byte that says the game is over', () => {
  it('is allocated last, and only for a game that can end', () => {
    for (const text of [FROG, FROG_DIGIT, RALLY]) {
      expect(gameOverByte(game(text)).map((v) => v.name)).toEqual(['gameOver']);
      const equates = build(game(text)).source.match(/^\w+ *= \$[89A-F][0-9A-F]$/gm) ?? [];
      expect(equates.at(-1)).toMatch(/^gameOver /);
    }
    const plain = game(read('examples/rally/rally.p1'));
    expect(gameOverByte(plain)).toEqual([]);
    expect(build(plain).source).not.toContain('gameOver');
  });

  it('is never read by a `--static` build, which runs no rules', () => {
    for (const text of [FROG, FROG_DIGIT, RALLY]) {
      const code = build(game(text), { static: true }).source.split('\n').map(bare);
      expect(code.filter((l) => /^(lda|ldx|sta|stx|dec) gameOver$/.test(l))).toEqual([]);
    }
  });
});

/** The predicted lines and cycles of the real scenes: docs/kernel-measurements.md. */
describe('FRAME-2: what the three scenes are charged', () => {
  it.each([
    ['frog-lives', 19, 2, FROG],
    ['frog-lives-digit', 19, 2, FROG_DIGIT],
    ['rally-lives', 18, 3, RALLY],
  ])('%s: %i vertical-blank lines and %i of overscan', (_, blank, overscan, text) => {
    const built = build(game(text));
    expect([built.budget.lines, built.overscanLines]).toEqual([blank, overscan]);
  });

  it('the longest `hits` rule still builds, its opening on a line of its own', () => {
    // 50 with the life and the return, 18 more a score: 68. With the picture's
    // end and the test, 80.
    const long = edit(FROG, '  lives frogs -= 1\n', '  lives frogs -= 1\n  score p0 += 1\n');
    const built = build(game(long));
    expect(built.overscanLines).toBe(3);
    const lines = built.source.split('\n').map(bare);
    const at = lines.indexOf('.overLive');
    expect(at).toBeGreaterThan(0);
    expect(lines[at + 1]).toBe('sta WSYNC');
  });

  it('a rule in vertical blank that leaves no room for the test gets a line, not a refusal', () => {
    // 35 + 12 + 5 x 5 = 72 by itself, and 90 with the opening and the test.
    const text = rules(
      RALLY,
      `when puck touches field left:\n  lives tries -= 1\n${'  paddle0.x = 8\n'.repeat(5)}\n` +
        'when tries run out:\n  game over color red until joystick2 fires\n',
    );
    // Live: the line and the rule. Frozen: the button and one of stores, 65 cycles for the
    // 11 values left. The HUD's line, and 8 of positioning.
    expect(build(game(text)).budget.lines).toBe(8 + 2 + 1);
  });

  it('what ends the picture is still read from the kernel', () => {
    const source = build(game(RALLY)).source.split('\n');
    const from = source.findIndex((l) => l.startsWith('; --- visible'));
    const to = source.findIndex((l) => l.startsWith('; --- overscan'));
    expect(cycleCost(beforeOverscanRules(source.slice(from, to)))).toBe(16);
  });
});
