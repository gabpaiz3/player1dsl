# Rally

Two joystick paddles and a puck. Miss it and the other side scores.

The genre is the one SPEC §9 calls `paddle-duel`, played here with joysticks, because the
compiler does not read paddle controllers yet.

## Build and play

```bash
npx tsx packages/cli/src/main.ts check examples/rally    # RAM, scanlines, which object draws what
npx tsx packages/cli/src/main.ts build examples/rally    # writes build/rally.bin
sh scripts/stella.sh examples/rally                      # builds it and opens it in Stella
```

| | Up | Down |
|---|---|---|
| Left paddle, red (joystick 1) | Up arrow | Down arrow |
| Right paddle, blue (joystick 2) | Y | H |

The keys are Stella's defaults. Left, right and fire do nothing.

Scores are one digit and wrap from 9 to 0. There is no winning score and no sound. The puck is
served again as soon as it is missed, from just in front of the scorer's paddle, towards the
player who missed. It starts at y 45, heading down, still travelling the way it was across the
court. The first serve, at power-on, goes from in front of the left paddle to the right.

## What the hardware allows

- **Two players and a ball.** The TIA has two player objects, two missiles and one ball. The
  paddles are sprites, so they take the two players. The puck is a `block`, a solid rectangle,
  and the ball is the object that already is one.
- **No walls.** The kernel that draws a ball does not draw a playfield, so a court with walls is
  refused (`E601`). The ball also takes its colour from the playfield's register,
  which is free here only because there is no playfield.
- **76 CPU cycles a scanline.** Drawing two sprites and a ball at three independent heights
  takes 74 of them. Each paddle image also takes 256 bytes of ROM, which is what makes looking
  up a row fast enough.
- **The court sits left of centre on the screen.** An object's x runs from 0 to 149, because
  placing one further right takes a scanline the frame does not have. The puck lands 2 pixels
  right of its x. In play it is drawn from column 3 to column 151 of 0 to 159, which leaves 3
  columns empty on the left and 8 on the right.
- **So the paddles are placed for the court, not the screen.** At x 8 and 133 the puck crosses
  11 columns behind either one before it scores.
- **The serve crosses the whole court.** After a miss on the right it starts at x 14, right
  beside the left paddle's art; after a miss on the left, at x 134, one column short of the
  right paddle's. So it crosses 121 columns to reach the right paddle and 120 to reach the left.
  From y 45 heading down it bounces off the bottom first, and whoever missed can reach it from
  anywhere, with about 53 to 55 frames to spare, depending on how the player aims, and 124 on
  the first serve (the serve trials of 2026-12-20, and an independent check in review).
- **y is counted from the bottom.** A larger y is higher on the screen, and names the object's
  top row.

## The rendering plan

`p1 check` prints it:

| Band | Scanlines | Drawn by |
|---|---|---|
| `hud` | 12 | the score kernel: one digit on each player object |
| boundary | 6 | nothing: both player objects are moved from the digits to the paddles |
| `field` | 174 | `two-sprite-ball-field`: one line to prepare, then 173 drawn one at a time |

The puck is not in that boundary. No band above the field draws it, so it is placed in vertical
blank, where lines are free. Placing it at the boundary too would take 3 lines from the field.

Nothing flickers and nothing is shared within a band. The field kernel is held to a
hand-written one, [`reference/field.asm`](reference/field.asm).

## A mistake worth making

Start the puck further right, by changing its position to `at (150, 45)`, and run `p1 check`:

```text
E510 puck is at x 150, and the positioning routine places x up to 149 in the scanlines it is charged for
      actor puck is block 2x4 at (150, 45) color white velocity (1, -1)
      ^^^^^
  hint: at x 150 or more its divide loop runs past the end of a line and the frame is 263 lines. Use an x of 149 or less.
```

A television expects 262 lines every frame. The compiler refuses the position, rather than
building a game whose picture rolls whenever the puck is there. Use 149 or less.

Two more to try:

- **`velocity (2, -1)`** is `E707`. A step of more than one pixel needs an edge test that cannot
  jump over the edge, and the compiler does not have one.
- **`puck.x = 150`** in a `when` rule is `E203`, for the same reason as `E510`. Only `p1 build`
  reports this one. `p1 check` passes it.
