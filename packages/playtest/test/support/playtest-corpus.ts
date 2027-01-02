import { readFileSync } from 'node:fs';
import type { GameIr } from '@player1dsl/compiler';
import { expect } from 'vitest';
import { readSilent, SILENT_TANK } from '../../../compiler/test/support/silent.ts';
import { compile, type Subject } from '../../src/index.ts';

/**
 * The games the playtester is proved on. Not `examples/rally/rally.p1`:
 * `rally-behaviour.test.ts` holds it to the same assembly as this fixture, so
 * playing it would compare the same ROM twice.
 */
export const TANK = 'examples/tank-arena/tank-arena.p1';
export const RALLY = 'tests/fixtures/p1/rally-surface.p1';
/**
 * Lane crossing: the design's whole example, and the scene the hand-written lane
 * kernel draws (uneven heights, a lane with no traffic in the middle, and art
 * that is not the same upside down).
 */
export const LANES = 'tests/fixtures/p1/frog-crossing-surface.p1';
export const LANES_REFERENCE = 'tests/fixtures/p1/frog-crossing-reference.p1';

type Mutate = (source: string) => string;

export function compileFile(file: string, mutate?: Mutate): Subject {
  return compile(readFileSync(file, 'utf8'), file, mutate);
}

/** `text` with `from`, which must be there exactly `count` times, replaced. */
export function edited(text: string, from: string, to: string, count = 1): string {
  expect(text.split(from), `"${from}" in the text`).toHaveLength(count + 1);
  return text.replaceAll(from, to);
}

/*
 * Three games a small edit away from the corpus, each able to show a bug that
 * the corpus cannot. Not corpus games: one or two planned runs each.
 */

/**
 * Rally scoring three at a time. Every add in the corpus is `+= 1`, and 9 + 1
 * is 0 whether the wrap subtracts ten or stores zero.
 */
export function compileRallyScoringThree(mutate?: Mutate): Subject {
  const text = edited(readFileSync(RALLY, 'utf8'), '+= 1', '+= 3', 2);
  return compile(text, RALLY, mutate);
}

/**
 * Rally whose puck stays on the left edge it scored at. Every edge rule in the
 * corpus sends the puck away, so no contact lasts a second frame and nothing
 * asks whether the rule already fired.
 */
export function compileRallyHeldLeft(mutate?: Mutate): Subject {
  const point = /(field left:\n {2}score p1 \+= 1\n) {2}puck\.x = \d+\n/;
  const text = readSilent(RALLY);
  expect(text).toMatch(point);
  return compile(text.replace(point, '$1'), RALLY, mutate);
}

/** Tank-arena with one tread missing. All of the corpus's art is its own mirror image. */
export function compileTankOneTread(mutate?: Mutate): Subject {
  const text = edited(readFileSync(TANK, 'utf8'), '  XX....XX\n', '  XX......\n');
  return compile(text, TANK, mutate);
}

/**
 * A HUD and two bands of two tanks, and `when b0 hits b1`, which is about the
 * lower pair while only the upper pair can move. All four are drawn by P0 and P1,
 * so the rule is right only if it ignores the latch the upper pair sets.
 *
 * The COMPILER IS NOT ASKED to build the rule, because it gets such a game wrong
 * or refuses it. It builds the scene and the moves; the rule is written here twice
 * by hand, as IR for the interpreter and as assembly for the ROM. The assembly
 * clears the latches between the bands, which is what makes it right.
 */
export function compileTwoBands(mutate: Mutate = (source) => source): Subject {
  const tank = readFileSync(SILENT_TANK, 'utf8');
  const field = tank.indexOf('  # No height');
  expect(field).toBeGreaterThan(0);
  const text = `${tank.slice(0, field)}
  band upper height 70:
    actor a0 uses tank at (40, 40) color red controls joystick1
    actor a1 uses tank at (60, 40) color blue controls joystick2

  band lower:
    actor b0 uses tank at (40, 40) color red
    actor b1 uses tank at (110, 40) color blue

every frame:
  a0 moves with joystick1 speed 1 within upper
  a1 moves with joystick2 speed 1 within upper
`;
  const rule = [
    '    bit CXPPMM',
    '    bpl .hitNoContact',
    '    lda b0_b1_hit',
    '    bne .hitDone',
    '    lda #20',
    '    sta a0_x',
    '    lda #1',
    '    sta b0_b1_hit',
    '    jmp .hitDone',
    '.hitNoContact',
    '    lda #0',
    '    sta b0_b1_hit',
    '.hitDone',
    '    sta CXCLR',
    '    sta WSYNC',
  ].join('\n');
  const withRule = (source: string) => {
    const ruled = edited(source, '    ldx #30\n.overscan', `${rule}\n    ldx #29\n.overscan`);
    const flag = edited(ruled, '\nMainLoop\n', '\nb0_b1_hit = $F0\nMainLoop\n');
    const entering = ';   repositioning 2 objects entering lower\n';
    return edited(flag, entering, `${entering}${CLEARS_BETWEEN_BANDS}`);
  };
  const built = compile(text, 'two-bands.p1', (source) => mutate(withRule(source)));
  const { game } = built;
  const debounce = 'b0_b1_hit';
  const actions = [{ kind: 'assign', variable: 'a0_x', value: { kind: 'literal', value: 20 } }];
  // Through unknown: the literal's `kind` strings widen to string, and it has no
  // span, which nothing that plays the game reads. Adding one would change the data.
  const hits = { a: 'b0', b: 'b1', debounce, actions } as unknown as GameIr['collisions'][number];
  const variables = [...game.variables, { name: debounce, type: 'bool', initial: 0 } as const];
  return { ...built, game: { ...game, collisions: [hits], variables } };
}

/*
 * Games for the simulated players to judge: rally, with the edits given. Until
 * 2026-12-20 this moved the puck's start, because nobody could return rally's first
 * serve and a few points of it looked lopsided whatever else was done to it. The
 * serve chosen that day ("c7b") can be returned from anywhere, so rally is judged
 * as it is.
 */
export function rallyToJudge(...edits: readonly (readonly [string, string])[]): string {
  const text = readFileSync(RALLY, 'utf8');
  expect(text).toContain('block 2x4 at (14, 45) color white velocity (1, -1)');
  return edits.reduce((so, [from, to]) => edited(so, from, to), text);
}

/** One paddle a single line tall, where the other has sixteen. */
export const shortPaddle = (paddle: 0 | 1) =>
  rallyToJudge(
    ['scene court:', 'sprite stub 8x1:\n  ...XX...\n\nscene court:'],
    [`actor paddle${paddle} uses paddle`, `actor paddle${paddle} uses stub`],
  );

/** Paddles that stay where they are, whatever is done with the sticks. */
export const deafPaddles = () =>
  rallyToJudge(
    ['  paddle0 moves vertically with joystick1 speed 1 within field\n', ''],
    ['  paddle1 moves vertically with joystick2 speed 1 within field\n', ''],
  );

/** What `compileTwoBands` adds between its bands. Without it, the rule is wrong. */
export const CLEARS_BETWEEN_BANDS = '    sta CXCLR               ; between bands\n';

/** Frames a game's CI soak plays, at about 5 ms each. */
export const SOAK_FRAMES = 2000;
export const SOAK_SEED = 1;
export const SOAK_TIMEOUT = 120_000;
