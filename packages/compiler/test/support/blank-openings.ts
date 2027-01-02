import { read, rules } from './lane-scenes.ts';
import { readSilent, SILENT_TANK } from './silent.ts';

/**
 * Scenes whose first vertical-blank code is a `touches` rule, so it shares a line
 * with the end of vertical sync. Only a scene with nothing in `every frame` has
 * one: a move comes first wherever there is one, and is at most 41 cycles.
 *
 * The opening is 9 cycles that run and 11 as charged: `dex` 2, the loop's
 * `bne` 4 (2 untaken), `lda #0` 2, `sta VSYNC` 3. HAND-WORKED, as `rule` is.
 */
export const BLANK_OPENING = 11;

/** tank0 at the left wall: 3 + 2 + 4 for the edge, 23 for the contact's flag, 3 for the WSYNC. */
export const TOUCH_RULE = 35;

/** tank-arena with one rule, `touches`, holding `n` five-cycle stores. */
export const touching = (n: number): string =>
  rules(read(SILENT_TANK), `when tank0 touches field left:\n${'  tank1.y = 60\n'.repeat(n)}`);

/** rally with one rule of exactly 65 cycles, or of 66: 76 and 77 with the opening. */
export const atTheLimit = (cycles: 65 | 66): string => {
  const [edges, actions] =
    cycles === 65
      ? ['left', '  puck.vx = -puck.vx\n  score p1 += 1\n'] // 35 + 12 + 18
      : ['top or bottom', '  puck.vy = -puck.vy\n  paddle0.x = 8\n  paddle1.x = 133\n']; // 44 + 12 + 10
  const quiet = readSilent('examples/rally/rally.p1');
  return rules(quiet, `when puck touches field ${edges}:\n${actions}`);
};
