/**
 * Game IR rules to 6502.
 *
 * No operation IR between them: two rule forms do not justify one, and the
 * moment a third arrives that starts repeating itself, that is when to add one.
 *
 * Every fragment here is straight-line with FORWARD branches only, which is
 * what lets `cycleCost` give it a worst case. A rule form that needed a loop
 * would need a trip count nothing here has, and `cycleCost` refuses rather than
 * guessing.
 */

import { type Diagnostic, P1Error } from '@player1dsl/parser';
import type { CollisionLatch, MovementBounds } from '@player1dsl/runtime';
import type {
  AddRule,
  AssignRule,
  CrosserIr,
  Edge,
  HopRule,
  LanesIr,
  LoseLifeRule,
  MoveRule,
  ReturnRule,
  WhenHitsIr,
  WhenReachesIr,
  WhenTouchesIr,
} from './ir.ts';

/**
 * SWCHA bits, active LOW: a 0 bit means pressed.
 *
 * The HIGH nibble is the left controller and the low nibble the right, which is
 * why joystick2's masks are joystick1's shifted down by four.
 */
/**
 * A Map, because the key is the control the author wrote. As an object literal
 * `toString` found Object.prototype's function, passed the E702 guard, and
 * lowered to `and #$00`: an actor that builds and never moves.
 */
const JOYSTICK_MASKS: ReadonlyMap<string, Readonly<Record<string, number>>> = new Map([
  ['joystick1', { up: 0x10, down: 0x20, left: 0x40, right: 0x80 }],
  ['joystick2', { up: 0x01, down: 0x02, left: 0x04, right: 0x08 }],
]);

/** No rule carries a span: the IR resolved them away. */
const NOWHERE = { file: '<rules>', offset: 0, length: 0, line: 1, column: 1 };

/**
 * E708: a rule form the checker accepts and nothing here lowers.
 *
 * Every lowering site that meets an action it has no code for raises this
 * rather than emitting nothing. Dropping a rule builds a ROM that runs, keeps a
 * 262-line frame and ignores what the author wrote, which no test downstream
 * would notice.
 *
 * Rally's phase A added the forms this first refused -- the axis adverbs, a
 * move by velocity, assignment and edge events -- and its phase D lowered them.
 * The code outlives that: it is what any form unlowered in some context gets,
 * such as a move inside a `when` rule, which was silently dropped before it,
 * a score add in `every frame`, and an add to state that is not a score.
 */
export function unlowered(what: string, hint: string): P1Error {
  return new P1Error([
    {
      code: 'E708',
      message: `${what} is not lowered yet`,
      span: NOWHERE,
      hint,
    } satisfies Diagnostic,
  ]);
}

function hex(value: number): string {
  return `$${value.toString(16).padStart(2, '0').toUpperCase()}`;
}

/** Which coordinate, and which end of it. */
type Axis = 'x' | 'y';
type Side = 'lower' | 'upper';

/**
 * The compare that stops a coordinate at one bound, and the step it guards.
 *
 * THE ASYMMETRY lives here and nowhere else. `cpx #C / bcc skip / dec` skips
 * only when the value is ALREADY below C, so it decrements off C and rests at
 * C - 1; a lower bound therefore compares against `min + 1`. `cpx #C / bcs
 * skip / inc` skips at or above C, so it rests exactly on C. `movementBounds`
 * says where an object may REST; turning that into the constant that produces
 * it is this function's job. The clamp (`lowerMove`) and the edge compare
 * (`lowerTouches`) both take their constant from here, so the edge an event
 * fires on is the one the clamp rests on.
 *
 * The Y sense is inverted: the field loop counts DOWN, so a larger y is higher
 * up the screen. The upper bound on y is the TOP edge.
 */
function stop(
  bounds: MovementBounds,
  axis: Axis,
  side: Side,
): { readonly constant: number; readonly branch: 'bcc' | 'bcs'; readonly step: 'dec' | 'inc' } {
  if (side === 'lower') {
    return { constant: (axis === 'x' ? bounds.xMin : bounds.yMin) + 1, branch: 'bcc', step: 'dec' };
  }
  return { constant: axis === 'x' ? bounds.xMax : bounds.yMax, branch: 'bcs', step: 'inc' };
}

/** One clamped step: compare against the bound, and step the byte unless it is there. */
function clampedStep(
  variable: string,
  bounds: MovementBounds,
  axis: Axis,
  side: Side,
  skip: string,
): string[] {
  const { constant, branch, step } = stop(bounds, axis, side);
  return [
    `    ldx ${variable}`,
    `    cpx #${constant}`,
    `    ${branch} ${skip}`,
    `    ${step} ${variable}`,
  ];
}

/**
 * One direction: read the stick, then the clamped step.
 */
function direction(
  mask: number,
  variable: string,
  bounds: MovementBounds,
  axis: Axis,
  side: Side,
  label: string,
): string[] {
  return [
    '    lda SWCHA',
    `    and #${hex(mask)}`,
    `    bne ${label}`,
    ...clampedStep(variable, bounds, axis, side, label),
    label,
    // ONE LINE PER DIRECTION, whichever branch was taken.
    //
    // Rule code has no WSYNC of its own, so its cycles advance the beam by an
    // amount that depends on which way the joystick was pushed -- and a frame
    // whose length depends on the input is exactly what the ledger exists to
    // prevent. Ending each direction on a WSYNC makes the cost a whole line
    // regardless of the branch, which the ledger can charge and the frame
    // driver can count.
    //
    // A direction is 27 worst-case cycles, comfortably inside a line's 76 --
    // pinned by `rules.test.ts` at 108 for the rule, and gated by E706, which
    // is what makes "one WSYNC, one line" true rather than hoped for. This
    // comment said 24 until 2026-09-08, having been written before `lda SWCHA`
    // was correctly charged as absolute.
    '    sta WSYNC',
  ];
}

/**
 * One axis of a move by velocity: the sign picks the step.
 *
 * A negative component takes the `dec` step with its lower clamp, anything
 * else the `inc` step with its upper clamp -- `direction()`'s step keyed on
 * the sign bit instead of SWCHA. The checker holds every component to +1 or
 * -1 (E707), and that is what makes one clamped step per frame sufficient.
 *
 * NOT `clc / adc` followed by an unsigned clamp. A borderless band floors xMin
 * at 0, so x = 0 with vx = -1 would wrap to 255, the upper clamp would pin the
 * object to the right edge, and `touches field right` would score for the
 * wrong player -- in a ROM that compiled, ran and kept a 262-line frame.
 *
 * ONE fragment and ONE WSYNC per axis, after both arms. Only one arm runs, and
 * `fragmentCosts` counts WSYNCs in the text: a WSYNC in each arm would charge
 * two lines where one executes, and vertical blank would come out a line short.
 * The worst case charges both arms, 41 cycles, pinned in `rules.test.ts`.
 */
function velocityAxis(
  component: string,
  variable: string,
  bounds: MovementBounds,
  axis: Axis,
  label: string,
): string[] {
  return [
    `    lda ${component}`,
    `    bmi ${label}Neg`,
    ...clampedStep(variable, bounds, axis, 'upper', `${label}Done`),
    `    jmp ${label}Done`,
    `${label}Neg`,
    ...clampedStep(variable, bounds, axis, 'lower', `${label}Done`),
    `${label}Done`,
    '    sta WSYNC',
  ];
}

/**
 * A movement rule: one fragment per joystick direction, or one per axis for a
 * velocity, and only on the axes the rule names.
 *
 * Each fragment ends on its own WSYNC -- and that is a FRAGMENT count, not a
 * line count. There was a `MOVE_RULE_LINES = 4` here until 2026-09-08, and the
 * caller multiplied it out. The two are equal only while every fragment fits
 * inside one line, which is not a property this file can promise: a fragment
 * spends `ceil(cycles / 76)` lines. `build.ts` measures them from the emitted
 * text with `fragmentCosts` instead, so there is one answer rather than a
 * constant and a computation that can disagree.
 */
export function lowerMove(rule: MoveRule, bounds: MovementBounds, label: string): string[] {
  const source = rule.source;
  const x = `${rule.actor}_x`;
  const y = `${rule.actor}_y`;
  const horizontal = rule.axes !== 'vertical';
  const vertical = rule.axes !== 'horizontal';
  const adverb = rule.axes === 'both' ? '' : ` ${rule.axes}ly`;

  if (source.kind === 'velocity') {
    return [
      `; ${rule.actor} moves${adverb} by velocity within ${rule.within}`,
      ...(horizontal ? velocityAxis(source.vx, x, bounds, 'x', `${label}X`) : []),
      ...(vertical ? velocityAxis(source.vy, y, bounds, 'y', `${label}Y`) : []),
    ];
  }

  if (source.speed !== 1) {
    throw new P1Error([
      {
        code: 'E701',
        message: `"${rule.actor}" moves at speed ${source.speed}, which is not lowered yet`,
        span: NOWHERE,
        hint:
          'a step of more than one needs a clamp that cannot overshoot the bound, and ' +
          'nothing has measured what that costs. Speed 1 is what the language ships.',
      } satisfies Diagnostic,
    ]);
  }

  const masks = JOYSTICK_MASKS.get(source.control);
  if (!masks) {
    throw new P1Error([
      {
        code: 'E702',
        message: `"${rule.actor}" is controlled by "${source.control}", which is not a joystick`,
        span: NOWHERE,
        hint: `known controls: ${[...JOYSTICK_MASKS.keys()].join(', ')}`,
      } satisfies Diagnostic,
    ]);
  }

  return [
    `; ${rule.actor} moves${adverb} with ${source.control} within ${rule.within}`,
    ...(horizontal
      ? [
          ...direction(masks.left ?? 0, x, bounds, 'x', 'lower', `${label}Left`),
          ...direction(masks.right ?? 0, x, bounds, 'x', 'upper', `${label}Right`),
        ]
      : []),
    ...(vertical
      ? [
          ...direction(masks.up ?? 0, y, bounds, 'y', 'upper', `${label}Up`),
          ...direction(masks.down ?? 0, y, bounds, 'y', 'lower', `${label}Down`),
        ]
      : []),
  ];
}

/**
 * `score += n`, wrapping modulo `wrapAt`.
 *
 * `clc` is not decoration: the carry survives whatever ran before this, and a
 * stale one adds an extra point on the frame after any compare that set it.
 *
 * THE WRAP SUBTRACTS. It stored 0 until rally's phase D, which is right for
 * 9 + 1 and wrong for every other sum past 9: 9 + 3 showed 0, not 2. The
 * checker admits amounts 0 to 9 (E205) onto a digit 0 to 9, so the sum is at
 * most 18 and one subtraction always lands in 0 to 9. No `sec`: the `bcc` fell
 * through, so `cmp` left the carry set, which `sbc` reads as "no borrow". The
 * same 2 cycles as the `lda #0` it replaced, so no pinned cost moved.
 * `rules-behaviour.test.ts` runs every k in 9 + k.
 *
 * The wrap branches FORWARD to a label. `bcc *+4` is what a human writes and is
 * two bytes shorter, but neither our assembler nor `cycleCost` parses a
 * PC-relative operand -- so the budget gate could not see the instruction it
 * skipped.
 */
export function lowerAdd(rule: AddRule, wrapAt: number, label: string): string[] {
  return [
    `    lda ${rule.variable}`,
    '    clc',
    `    adc #${rule.amount}`,
    `    cmp #${wrapAt}`,
    `    bcc ${label}Ok`,
    `    sbc #${wrapAt}                ; carry is set here: wraps 9 + k to k - 1`,
    `${label}Ok`,
    `    sta ${rule.variable}`,
  ];
}

/**
 * `lives NAME -= 1`: one life fewer, and nothing at 0, so two in one frame never
 * wrap the count to 255. An ACTION, with no WSYNC of its own, like `lowerAdd`.
 * 12 worst-case cycles, pinned in `gameover.test.ts`.
 */
export function lowerLoseLife(rule: LoseLifeRule, label: string): string[] {
  return [
    `    lda ${rule.variable}`,
    `    beq ${label}None            ; none left to take`,
    `    dec ${rule.variable}`,
    `${label}None`,
  ];
}

/**
 * `play NAME`: its channel's byte names its first frame, which the player at the end of this
 * frame's overscan writes. An ACTION, with no WSYNC of its own. 5 cycles, pinned in
 * `sound.test.ts`.
 */
export function lowerPlay(name: string, at: string, entry: number): string[] {
  return [`    lda #${entry}                  ; play ${name}`, `    sta ${at}`];
}

/**
 * `when CROSSER hops`, on the byte a hop sets when it moves the crosser. No debounce: the
 * gate clears it every frame. The caller ends the line, as with `lowerReaches`.
 */
export function lowerHops(actor: string, moved: string, actions: readonly string[]): string[] {
  return [`; when ${actor} hops`, `    lda ${moved}`, '    beq .hopsDone', ...actions, '.hopsDone'];
}

/**
 * `when A hits B`, with the debounce the hardware does not provide.
 *
 * The latches are LEVEL: they stay set for every frame the objects overlap, so
 * a rule that scored on the latch alone would score once per frame of contact.
 * The flag is set on the first frame and cleared when contact ends, which makes
 * "once per contact" -- the language's promise -- the compiler's obligation.
 *
 * `bit` copies D7 into N and D6 into V, so a D7 latch tests with `bpl` and a D6
 * latch with `bvc`. A lowerer that always used `bpl` would read the wrong half
 * of CXPPMM for a missile pair and score on somebody else's collision.
 *
 * CXCLR is NOT strobed here. It clears every latch at once, so it belongs to
 * the frame rather than to any one rule, and `build.ts` emits it after the last
 * collision rule has read what it needs.
 */
export function lowerCollision(
  rule: WhenHitsIr,
  latch: CollisionLatch,
  label: string,
  actions: readonly string[],
  options: { readonly endsContact?: boolean } = {},
): string[] {
  return [
    `; when ${rule.a} hits ${rule.b}`,
    `    bit ${latch.register}`,
    latch.bit === 0x80 ? `    bpl ${label}NoContact` : `    bvc ${label}NoContact`,
    `    lda ${rule.debounce}`,
    `    bne ${label}Done        ; already scored this contact`,
    ...actions,
    // `endsContact`: the actions returned the crosser (lane crossing phase D,
    // Decision 4). "A `hits` rule that returns the crosser leaves its contact
    // flag clear", so a squash on the very next frame is counted. This path
    // runs only when the flag was 0, so leaving it alone leaves it 0.
    ...(options.endsContact ? [] : ['    lda #1', `    sta ${rule.debounce}`]),
    `    jmp ${label}Done`,
    `${label}NoContact`,
    '    lda #0',
    `    sta ${rule.debounce}`,
    `${label}Done`,
  ];
}

/**
 * The WSYNC is NOT emitted by `lowerCollision`.
 *
 * `CXCLR` has to be strobed before it, so the caller composes body, then CXCLR
 * after the last rule, then the WSYNC. Emitting the WSYNC here put CXCLR a
 * scanline later than the reference kernel strobes it, which was the only
 * divergence in all 90 golden frames.
 *
 * A `COLLISION_RULE_LINES = 1` lived here until 2026-09-08. One rule is one
 * fragment, but not necessarily one line: three `score += 1` actions cost 84
 * cycles, and charging them a single line produced a 263-line frame on the
 * frames where contact happened. `build.ts` measures the lines instead.
 */

/**
 * `target = value`, with no WSYNC of its own.
 *
 * Like `lowerAdd`, this is an ACTION: inside a `when` rule it runs in the
 * rule's own fragment, and `every frame` ends it on a WSYNC. A literal is
 * stored as its byte, so `puck.vx = -1` is `$FF`; unmasked it reached the
 * source as `#$-1`, which does not assemble.
 *
 * Negation is two's complement: invert, then add one. `clc` for the reason
 * `lowerAdd` has one -- a stale carry would add two. The operand may be a
 * different int8 from the target (`puck.vx = -puck.vy`); the checker holds
 * both to int8 (E221). 12 worst-case cycles, a literal 5, pinned in
 * `rules.test.ts`.
 */
export function lowerAssign(rule: AssignRule): string[] {
  if (rule.value.kind === 'literal') {
    return [`    lda #${hex(rule.value.value & 0xff)}`, `    sta ${rule.variable}`];
  }
  return [
    `    lda ${rule.value.variable}`,
    '    eor #$FF',
    '    clc',
    '    adc #1',
    `    sta ${rule.variable}`,
  ];
}

/** Each edge of a band, as the coordinate and the end of it the clamp stops at. */
const EDGES: Readonly<Record<Edge, { readonly axis: Axis; readonly side: Side }>> = {
  left: { axis: 'x', side: 'lower' },
  right: { axis: 'x', side: 'upper' },
  // y is the loop counter, larger HIGHER: the top edge is the upper bound.
  top: { axis: 'y', side: 'upper' },
  bottom: { axis: 'y', side: 'lower' },
};

/**
 * Where an object rests against one edge: the `movementBounds` value itself,
 * which the clamp's constant is derived from. Exported so a test can name the
 * value an edge event must fire at without restating the asymmetry.
 */
export function edgeRest(bounds: MovementBounds, edge: Edge): number {
  const { axis, side } = EDGES[edge];
  if (axis === 'x') return side === 'lower' ? bounds.xMin : bounds.xMax;
  return side === 'lower' ? bounds.yMin : bounds.yMax;
}

/**
 * `when A touches band edge [or edge]`, with the same debounce `hits` has.
 *
 * THE COMPARE IS THE CLAMP'S. Each edge tests its coordinate with the constant
 * and branch `stop()` gives the clamp, so the condition is "the clamp would
 * refuse the next step outward": at or past the bound the object RESTS on.
 * A lower bound rests at C - 1, so a compare against C would fire a step early,
 * while the object can still move; this fires on the first frame it reaches
 * xMin, and on every frame it stays there. The constants cannot disagree with
 * the clamp's, because they are the clamp's, from the same `movementBounds`.
 *
 * ONCE PER CONTACT, the user's decision (design question 4): the flag is set
 * when the rule fires and cleared on the first frame the object is off every
 * named edge, exactly as `lowerCollision` does for a latch.
 *
 * The WSYNC is the caller's, after `Done`, so the rule is one fragment
 * whichever branch it takes. Runs in vertical blank AFTER the `every frame`
 * moves, so it sees this frame's positions.
 */
export function lowerTouches(
  rule: WhenTouchesIr,
  bounds: MovementBounds,
  label: string,
  actions: readonly string[],
): string[] {
  const tests = rule.edges.flatMap((edge) => {
    const { axis, side } = EDGES[edge];
    const { constant, branch } = stop(bounds, axis, side);
    return [
      `    lda ${rule.actor}_${axis}`,
      `    cmp #${constant}               ; ${edge}: rests at ${edgeRest(bounds, edge)}`,
      `    ${branch} ${label}Contact`,
    ];
  });
  return [
    `; when ${rule.actor} touches ${rule.band} ${rule.edges.join(' or ')}`,
    ...tests,
    `    jmp ${label}NoContact`,
    `${label}Contact`,
    `    lda ${rule.debounce}`,
    `    bne ${label}Done        ; already fired this contact`,
    ...actions,
    '    lda #1',
    `    sta ${rule.debounce}`,
    `    jmp ${label}Done`,
    `${label}NoContact`,
    '    lda #0',
    `    sta ${rule.debounce}`,
    `${label}Done`,
  ];
}

/** Traffic x runs 0 to 159 and wraps there (design: "a car leaving one edge appears at the other"). */
const TRAFFIC_WRAP = 160;

/**
 * `traffic moves within road`: every car by its own speed, wrapping at 160.
 *
 * ONE FRAGMENT, AND ONE LINE, PER LANE WITH TRAFFIC, top down (lane crossing
 * phase D, Decision 1): the design's "8 for traffic". Packing several lanes a
 * line would save lines nothing needs, and cost a line count that depends on
 * the lane count in a way `ruleLines` would have to be trusted with.
 *
 * Right: `adc` then one compare. The checker holds x to 0 to 159 and speed to
 * 1 to 3 (E234), so the sum is at most 162 and one `sbc #160` lands it in 0 to
 * 2. No `sec` before it: the `bcc` fell through, so the carry is set. Left:
 * `sbc` borrows below 0, which clears the carry, and `adc #160` with the carry
 * clear lands 253 to 255 on 157 to 159.
 *
 * 21 worst-case cycles to the right and 19 to the left, pinned in
 * `rules.test.ts`; the wrap path, the longest, completes its `sta WSYNC` on
 * cycle 19 or 17. The opening comment names the lane, the direction and the
 * speed, and known-positives anchor on it, so it is part of the interface.
 */
export function lowerTraffic(lanes: LanesIr, label: string): string[] {
  return lanes.lanes.flatMap((lane) => {
    const traffic = lane.traffic;
    if (!traffic) return [];
    const x = traffic.variable;
    const done = `${label}_${lane.index}Ok`;
    const step =
      traffic.direction === 'right'
        ? [
            '    clc',
            `    adc #${traffic.speed}`,
            `    cmp #${TRAFFIC_WRAP}`,
            `    bcc ${done}`,
            `    sbc #${TRAFFIC_WRAP}`,
          ]
        : ['    sec', `    sbc #${traffic.speed}`, `    bcs ${done}`, `    adc #${TRAFFIC_WRAP}`];
    return [
      `; lane ${lane.index}'s traffic, ${traffic.direction} at speed ${traffic.speed}`,
      `    lda ${x}`,
      ...step,
      done,
      `    sta ${x}`,
      '    sta WSYNC',
    ];
  });
}

/** A sideways hop's step, and the highest x a hop may leave the crosser at (design). */
export const HOP_X_STEP = 8;
export const HOP_X_MAX = 149;

/**
 * `CROSSER hops with joystickN within LANES`: one press, one hop.
 *
 * THREE FRAGMENTS, each ending on its own `sta WSYNC` (lane crossing phase D,
 * Decision 2), because `cycleCost` sums every arm of a fragment's text and one
 * fragment would be charged about 150 cycles (E706):
 *
 * 1. **The gate** reads SWCHA once. Centred clears the held flag. A stick held
 *    since the last press leaves Y = $FF, "nothing pressed". A fresh press
 *    sets the flag, hop or not: "a hop that would leave the lanes or the sides
 *    does nothing, and still uses up the press".
 * 2. **The vertical hop.** Up beats down (opposite bits, which no joystick
 *    makes: Decision 7). Either one sets Y = $FF, refused or not, so the
 *    sideways fragment does nothing on a diagonal: "up or down wins".
 * 3. **The sideways hop**, 8 pixels, x within 0 to 149. Left beats right.
 *
 * The stick travels between them in Y, which `sta WSYNC` does not change; the
 * three are emitted together and nothing else writes Y between them
 * (`rules.test.ts`). The held flag starts at 1 (the checker's initial value),
 * so a stick held at power-on does not hop.
 *
 * `arrived` names the byte `reaches` reads, or null when no `reaches` rule
 * exists: the gate writes it 0 every frame, and a vertical hop the new lane
 * plus one. 0 must mean "none", because lane 0 is the goal and RAM is cleared
 * to 0 at reset.
 *
 * `moved` names the byte `when CROSSER hops` reads, or null when no such rule exists. Every arm
 * that moves the crosser stores Y there, which is never 0: it holds `$FF`, or the stick with the
 * other joystick's bits set. A and X can be 0, for lane 0 and x 0.
 *
 * The CONTROL is the rule's own, as with an actor's `moves with`; the
 * crosser's `controls` attribute is not read (Decision 6). Pinned in
 * `rules.test.ts`: 49, 60 and 50 worst-case cycles with `arrived`, 44, 52 and
 * 50 without. With `moved` as well, 52, 66 and 56, or 49, 58 and 56
 * (`sound.test.ts`). The costed text is pasted in the plan; a change here re-derives
 * the pins, P and the clocks together.
 */
export function lowerHop(
  rule: HopRule,
  crosser: CrosserIr,
  lanes: number,
  arrived: string | null,
  label: string,
  moved: string | null = null,
): string[] {
  const set = moved ? [`    sty ${moved}               ; the crosser moves`] : [];
  const masks = JOYSTICK_MASKS.get(rule.control);
  if (!masks) {
    throw new P1Error([
      {
        code: 'E702',
        message: `"${rule.actor}" hops with "${rule.control}", which is not a joystick`,
        span: NOWHERE,
        hint: `known controls: ${[...JOYSTICK_MASKS.keys()].join(', ')}`,
      } satisfies Diagnostic,
    ]);
  }
  const { x, lane, held } = crosser.state;
  const others = rule.control === 'joystick1' ? 0x0f : 0xf0;
  const last = lanes - 1;
  return [
    `; ${rule.actor} hops with ${rule.control} within ${rule.within}`,
    ...(arrived || moved ? ['    lda #0'] : []),
    ...(arrived ? [`    sta ${arrived}             ; no lane entered yet this frame`] : []),
    ...(moved ? [`    sta ${moved}               ; and no hop`] : []),
    '    lda SWCHA',
    `    ora #${hex(others)}                ; only ${rule.control}'s bits count; a released bit is 1`,
    '    cmp #$FF',
    `    bne ${label}Pressed`,
    '    ldx #0',
    `    stx ${held}               ; centred: the next press hops`,
    `    beq ${label}Gate               ; always`,
    `${label}Pressed`,
    `    ldx ${held}`,
    `    beq ${label}Fresh`,
    '    lda #$FF                ; held since the last press: no hop this frame',
    `    bne ${label}Gate               ; always`,
    `${label}Fresh`,
    '    ldx #1',
    `    stx ${held}               ; the press is used, hop or not`,
    `${label}Gate`,
    '    tay                     ; Y carries the stick to the next two fragments',
    '    sta WSYNC',
    '    tya',
    `    and #${hex(masks.up ?? 0)}                ; up`,
    `    bne ${label}Down`,
    '    ldy #$FF                ; up or down wins: no sideways hop',
    `    ldx ${lane}`,
    `    beq ${label}VDone              ; the top lane: nothing, and the press is used`,
    ...(arrived ? [`    stx ${arrived}             ; the old lane is the new lane + 1`] : []),
    '    dex',
    `    stx ${lane}`,
    ...set,
    `    jmp ${label}VDone`,
    `${label}Down`,
    '    tya',
    `    and #${hex(masks.down ?? 0)}                ; down`,
    `    bne ${label}VDone`,
    '    ldy #$FF',
    `    ldx ${lane}`,
    `    cpx #${last}                  ; the last lane`,
    `    bcs ${label}VDone`,
    '    inx',
    `    stx ${lane}`,
    ...(arrived ? ['    inx', `    stx ${arrived}             ; the new lane + 1`] : []),
    ...set,
    `${label}VDone`,
    '    sta WSYNC',
    '    tya',
    `    and #${hex(masks.left ?? 0)}                ; left`,
    `    bne ${label}Right`,
    `    lda ${x}`,
    `    cmp #${HOP_X_STEP}`,
    `    bcc ${label}HDone              ; x - ${HOP_X_STEP} would leave the screen`,
    `    sbc #${HOP_X_STEP}                  ; carry is set`,
    `    sta ${x}`,
    ...set,
    `    jmp ${label}HDone`,
    `${label}Right`,
    '    tya',
    `    and #${hex(masks.right ?? 0)}                ; right`,
    `    bne ${label}HDone`,
    `    lda ${x}`,
    `    cmp #${HOP_X_MAX - HOP_X_STEP + 1}`,
    `    bcs ${label}HDone              ; x + ${HOP_X_STEP} would pass ${HOP_X_MAX}`,
    `    adc #${HOP_X_STEP}                  ; carry is clear`,
    `    sta ${x}`,
    ...set,
    `${label}HDone`,
    '    sta WSYNC',
  ];
}

/**
 * `CROSSER returns to LANE`: back to the lane and x it was declared with. An
 * ACTION, with no WSYNC of its own, like `lowerAssign`. It writes the x and
 * the lane and nothing else: it does not release the stick (the held flag is
 * not touched), and it does not count as reaching (the arrival byte is not
 * touched). 10 cycles, pinned in `rules.test.ts`.
 */
export function lowerReturn(rule: ReturnRule, crosser: CrosserIr): string[] {
  return [
    `    lda #${crosser.x}`,
    `    sta ${crosser.state.x}`,
    `    lda #${rule.lane}`,
    `    sta ${crosser.state.lane}`,
  ];
}

/**
 * `when CROSSER reaches LANE`, on the arrival byte the hop writes.
 *
 * NOT a compare of the lane (Decision 3). That would fire again on a sideways
 * hop inside the lane, every frame in a goal that does not return, and when
 * `returns` put the crosser there. `arrived` holds the lane a vertical hop
 * entered this frame, plus one, and 0 for none, so lane 0 compares `#1`.
 *
 * No debounce: the gate clears the byte every frame, so the rule fires once,
 * on the hop's frame. Runs in vertical blank after the moves and edge events,
 * before the picture: a frog that reaches the goal and returns is drawn at
 * the start. The caller ends the line, as with `lowerTouches`. The opening
 * comment names the rule, and known-positives anchor on it.
 */
export function lowerReaches(
  rule: WhenReachesIr,
  arrived: string,
  label: string,
  actions: readonly string[],
  laneName: string,
): string[] {
  return [
    `; when ${rule.actor} reaches ${laneName}`,
    `    lda ${arrived}`,
    `    cmp #${rule.lane + 1}`,
    `    bne ${label}Done`,
    ...actions,
    `${label}Done`,
  ];
}
