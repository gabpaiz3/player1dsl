/**
 * Whether a `hits` rule can trust the collision latch it is lowered to.
 *
 * A latch records that two TIA objects touched ANYWHERE in the frame (SPEC
 * 4.3). P0, P1 and the ball are reused by every band, so a rule about two
 * actors of one band also fires for whatever else those two objects draw: the
 * score digits, or another band's actors. `bindObjects` gives a band's actors
 * one object each, so within their own band a latch does mean these two.
 *
 * ALL of that is decided here, from the binding and never from names. Reading
 * the latches band by band would narrow this function and nothing else.
 */

import type { Diagnostic } from '@player1dsl/parser';
import { DIGIT_FONT, DIGIT_HEIGHT, POSITIONABLE_X_MAX, type TiaObject } from '@player1dsl/runtime';
import { type GameIr, ICON_SPACING, ICON_WIDTH, type ScoreIr } from './ir.ts';
import { holderName, type LayoutIr } from './layout.ts';

/** The columns any digit lights on each glyph row: a score may come to show any of the ten. */
const DIGIT_COLUMNS: readonly number[] = Array.from({ length: DIGIT_HEIGHT }, (_, row) =>
  DIGIT_FONT.reduce((columns, glyph) => columns | (glyph[row] ?? 0), 0),
);

/** Whether some two digits, `gap` pixels apart on the same lines, share a pixel. */
export function digitsCanTouch(gap: number): boolean {
  // Divided, not shifted: `>>` takes its count modulo 32, and tank-arena's digits
  // are 32 pixels apart.
  const moved = (columns: number) => Math.floor(columns / 2 ** Math.abs(gap));
  return DIGIT_COLUMNS.some((columns) => (columns & moved(columns)) !== 0);
}

/**
 * A TIA object as the SPEC names it to an author. The catalog's `p0` and `p1`
 * read, in a hint, as the scores the examples call `p0` and `p1`.
 */
const OBJECT_NAMES: Readonly<Record<TiaObject, string>> = {
  p0: 'player object P0',
  p1: 'player object P1',
  m0: 'missile M0',
  m1: 'missile M1',
  ball: 'the ball',
};

/** The gap from which no two digits ever share a pixel. */
function clearGap(): number {
  let gap = 0;
  while (digitsCanTouch(gap)) gap += 1;
  return gap;
}

/** What a score or the lives draw, from their x: one glyph, or an icon for each life at the start. */
function drawnWidth(score: ScoreIr): number {
  return score.lives?.icon ? ICON_SPACING * (score.start - 1) + ICON_WIDTH : ICON_WIDTH;
}

/**
 * Whether two scores, or a score and the lives, can share a pixel. Two digits are settled by
 * what the font lights. Icons are any art, so they count as solid from the first to the last,
 * and a digit beside them as its whole 8 pixels.
 */
function canTouch(one: ScoreIr, other: ScoreIr): boolean {
  if (!one.lives?.icon && !other.lives?.icon) return digitsCanTouch(one.x - other.x);
  return one.x < other.x + drawnWidth(other) && other.x < one.x + drawnWidth(one);
}

/** E514's way out for two things that share the HUD. */
function moveApart(one: ScoreIr, other: ScoreIr): string {
  const [icons, beside] = one.lives?.icon ? [one, other] : [other, one];
  if (!icons.lives?.icon) return `Put the two scores at least ${clearGap()} pixels apart.`;
  // Only a side with room for it: past POSITIONABLE_X_MAX is E510. Icons never fill both.
  const [left, right] = [icons.x - drawnWidth(beside), icons.x + drawnWidth(icons)];
  const sides = [
    ...(left >= 0 ? [`${left} or less`] : []),
    ...(right <= POSITIONABLE_X_MAX ? [`${right} or more`] : []),
  ];
  return `Put score "${beside.name}" at x ${sides.join(', or ')}, clear of every icon.`;
}

/**
 * E514: a `hits` rule whose two TIA objects can touch in some other band.
 *
 * Another band that draws both objects is refused, unless all it draws is two
 * scores whose digits cannot share a pixel: a score never moves, so that is
 * settled here. Actors move, and no bound on where is taken into account.
 */
export function sharedLatches(game: GameIr, ir: LayoutIr): Diagnostic[] {
  const { scene } = game;
  const boundTo = (holder: string) => ir.bindings.find((b) => b.holder === holder);

  return game.collisions.flatMap((rule): Diagnostic[] => {
    const a = boundTo(rule.a);
    const b = boundTo(rule.b);
    // A holder with no binding used to return [] here, and the rule passed
    // this check without being checked. The checker refuses a rule about a
    // name nothing declares, and bindObjects raises its own diagnostics (E501,
    // E508, E510, E511) before this runs, so an unbound holder is the
    // compiler's bug: an Error, not a P1Error. It makes a missed `traffic`
    // binding loud when lane crossing's phase C binds the lanes.
    for (const [holder, binding] of [
      [rule.a, a],
      [rule.b, b],
    ] as const) {
      if (!binding) {
        throw new Error(
          `"when ${rule.a} hits ${rule.b}": "${holder}" has no TIA object bound to it, so ` +
            'whether another band can set its latch cannot be checked',
        );
      }
    }
    // `when tank0 hits tank0`: one object, no pair. `collisionLatch` refuses it.
    if (!a || !b || a.object === b.object) return [];

    return scene.bands.flatMap((band): Diagnostic[] => {
      if (band.name === a.band) return [];
      const drawnBy = (object: TiaObject) =>
        ir.bindings.find((other) => other.band === band.name && other.object === object)?.holder;
      const [first, second] = [drawnBy(a.object), drawnBy(b.object)];
      if (!first || !second) return [];

      const scoreOf = (holder: string): ScoreIr | undefined =>
        scene.scores.find((score) => score.band === band.name && `score ${score.name}` === holder);
      const [one, other] = [scoreOf(first), scoreOf(second)];
      if (one && other && !canTouch(one, other)) return [];

      return [
        {
          code: 'E514',
          message:
            `"when ${rule.a} hits ${rule.b}" would also fire when "${holderName(scene, first)}" and ` +
            `"${holderName(scene, second)}" ` +
            `touch in band "${band.name}"`,
          span: rule.span,
          hint:
            `both pairs are drawn by ${OBJECT_NAMES[a.object]} and ${OBJECT_NAMES[b.object]}, and the ` +
            'hardware records only ' +
            'that those two touched somewhere in the frame. ' +
            (one && other
              ? moveApart(one, other)
              : `Leave at most one of the two objects in band "${band.name}", or drop the rule.`),
        },
      ];
    });
  });
}
