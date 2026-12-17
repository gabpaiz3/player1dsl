# Rally phase A: surface syntax to game IR

> **For agentic workers:** steps use checkbox (`- [ ]`) syntax for tracking. Each task ends
> on a green `npm run check` and its own commit, so a partial branch is still coherent.

**Goal:** the four surface forms `rally` needs parse, format, check and reach the game IR:
the block actor, velocity on the actor, `when ... touches`, and the `vertically` /
`horizontally` adverb. The new diagnostics they need exist and are in SPEC §13.

**Design:** [`docs/superpowers/specs/2026-12-14-joystick-pong-design.md`](../specs/2026-12-14-joystick-pong-design.md),
row A of its Sequencing table. The surface syntax is the user's choice and is settled.
`when ... touches` fires once per contact, like `hits`.

**Explicitly not in this plan:** binding a block to the ball, its bounds and its init
(phase C); lowering the new rule forms (phase D); `examples/rally/` and the golden (E, F).
This plan stops at the IR.

Two diagnostics the design asks for are **phase C's**, named here so they are not lost:

- **A block's colour against the playfield's, the design's new `E5xx`.** The ball draws in
  `COLUPF`, so a scene whose block and playfield differ in colour cannot be drawn. Which
  register a block uses depends on its binding (the ball uses `COLUPF`, and a future missile
  would use `COLUP0`/`COLUP1`), and binding is a layout decision, so the check belongs with
  the binding. Until then `E508` keeps every block out of the kernel.
- **A second block in one band, the design's other new `E5xx`.** This is what `E508`
  narrows to once the ball is bound, until missiles are emitted.

## Notes for phase D

- `E203` checks an assigned x or y against the **visible field**, not against
  `movementBounds`. So `puck.x = 159` checks clean but lies outside the clamp, and the
  clamp's compare never fires from there. Phase D, which has the bounds, should check an
  assigned position against them, or the lowering should clamp it.
- A debounce flag is allocated but is not in a rule's scope (`E208`), so no rule can
  defeat its own once-per-contact promise.
- `lowerAdd` is a one-digit score add, and `E708` refuses an add to anything else.

## The boundary this plan leaves behind

Phase A adds forms the downstream layers cannot draw or lower yet. Today those layers would
not refuse them. They would drop them or draw them wrongly:

- `lowerRules` keeps only `move` in `every frame` and only `add` in `when hits`. Anything
  else is dropped, so a ROM that ignores `puck.vx = -puck.vx` would build.
- `lowerMove` emits all four directions, so `moves vertically` on a sprite would build a
  ROM that also moves horizontally.
- `bindObjects` would bind a block actor to a player object as if it were a sprite.
- `initialState` would emit `lda #$-1` for an `int8` that starts at -1.

So the plan's first task is to make that boundary loud. Two codes carry it, and both
outlive the phase that narrows them:

- **`E508`**, layout: *a block actor has no TIA object to bind to.* In phase A that is every
  block. Phase C binds one block per band to the ball, and `E508` then means exactly the
  design's "a second block in one band", until missiles are emitted.
- **`E708`**, lowering: *this rule form is not lowered in this context.* Phase D lowers the
  forms below, and `E708` then still guards what stays unlowered, such as a `move` inside a
  `when` rule. That case is dropped silently today.

## New diagnostics

| Code | Layer | Meaning |
|---|---|---|
| `E136` | parser | `touches` names something that is not an edge: `top`, `bottom`, `left` or `right` |
| `E220` | checker | a block's width is not 1, 2, 4 or 8, or its height is not 1 to 192 lines |
| `E221` | checker | negation of a state that is not `int8`, or into a target that is not `int8` |
| `E222` | checker | `moves by velocity` on an actor that declares no velocity |
| `E508` | layout | a block actor has no TIA object to bind to |
| `E707` | checker | a velocity component that is not ±1: declared, assigned, or added to |
| `E708` | lowering | a rule form that is not lowered in this context |

Reused: `E110` (an edge named twice), `E204` (no such actor), `E205` (a literal that does not
fit its target), `E206` (no such band), `E207` (a value that is not a literal or a negated
`int8`), `E208` (no such state), `E219` (`touches` a band the actor does not live in), and
`E203` (an assigned position outside the visible field).

`E707` is raised by the checker, where the span is, but sits in `E7xx` as the design asks:
the limit is a lowering one, mirroring `E701`, and the code says why rather than where.

## File structure

| File | Change |
|---|---|
| `packages/parser/src/ast.ts` | `Negate`; `ActorShape`, `ActorDecl.velocity`; `MoveStmt.axes` and `.by`; `WhenTouchesDecl` |
| `packages/parser/src/parser.ts` | unary minus; dotted assignment target; `is block`; `velocity`; adverb; `by velocity`; `touches` |
| `packages/parser/src/format.ts` | every new form, and an exhaustive `switch` |
| `packages/compiler/src/ir.ts` | `int8`; `ActorIr.shape` and `.velocity`; `MoveRule.axes` and `.source`; `AssignRule`; `WhenTouchesIr`; `GameIr.touches` |
| `packages/compiler/src/check.ts` | the checks above, and the dotted-name fix |
| `packages/compiler/src/layout.ts` | `E508` |
| `packages/compiler/src/build.ts`, `rules.ts` | `E708`; `int8` initial values as bytes |
| `tests/fixtures/p1/rally-surface.p1` | the design's whole example, in canonical form |
| `docs/SPEC.md` | §13 codes |
| `docs/testing.md` | inventory rows and the header count |

---

### Task 1: Make the boundary loud

- [x] Write the tests first, each against `build()` or `layout()` on a tank-arena variant,
      and watch each go green *before* the guard. They then go red once the guard asserts
      the throw: `vertically` builds today, which is the evidence the guard is needed.
  - `moves vertically` on a sprite actor builds four directions today, then `E708`.
  - a `move` inside `when hits` is dropped today, then `E708`.
  - a block actor reaches `bindObjects`, then `E508` from `layout()` (the path `p1 check` takes).
  - an `int8` starting at -1 is stored as `$FF`.
- [x] Implement the guards. Commit.

(Task 1 lands after Task 2's IR types exist where a test needs them, since a block actor
cannot be written before the parser knows `is block`. Order inside the branch: types and
parser first, guards in the same commit as the first form that can reach them.)

### Task 2: Unary minus, dotted targets, the dotted-name fix

- [x] Test: `x = -y` parses to `Negate`, formats back, and `-1` round-trips.
- [x] Test: `puck.vx = 1` parses (it fails with `E134` today).
- [x] Test: `p0.score += 1` and `score p0 += 1` both name `p0_score`. Dotted gives
      `score_p0` today, which contradicts the comment above `variableName`.
- [x] Implement. Commit.

### Task 3: `is block WxH` and `velocity (vx, vy)`

- [x] Parser and format tests, including `velocity (-1, 1)`.
- [x] Checker tests: `E220` for width 3 and for height 0; `E707` for `velocity (2, 1)` and
      `(0, 1)`; `puck_vx` and `puck_vy` are `int8` with their initial values; the shape
      reaches `ActorIr`.
- [x] Assignment tests: `puck.vx = -puck.vx` gives an `AssignRule` of kind `negate`;
      `E221` for negating a `byte`; `E707` for `puck.vx = 2` and `puck.vx += 1`;
      `E205` for `puck.vy = 200`; `E203` for `puck.x = 200`.
- [x] `E508` from `layout()`. Implement. Commit.

### Task 4: `moves vertically`, `moves horizontally`, `moves by velocity`

- [x] Parser and format tests for each, and `moves vertically by velocity`.
- [x] Checker: `MoveRule.axes` and `.source`; `E222` with no velocity.
- [x] `E708` from `build()` for a non-`both` axis and for a velocity source. Commit.

### Task 5: `when A touches band edge [or edge]`

- [x] Parser and format tests; `E136` for `touches field middle`; `E110` for `top or top`.
- [x] Checker: `WhenTouchesIr`, one `bool` debounce per rule named from the actor and the
      sorted edges; `E204`, `E206`, `E219`.
- [x] `E708` from `build()` when any `touches` rule exists. Commit.

### Task 6: The whole example, SPEC, inventory

- [x] `tests/fixtures/p1/rally-surface.p1` round-trips byte for byte and checks; its IR
      carries no `ball`, `ENABL`, `CTRLPF` or `COLUPF`.
- [x] SPEC §13: the codes above. `docs/testing.md`: rows and the count, from
      `vitest --reporter=json`.
- [x] `npm run check`, push, verify the push, open the PR.
