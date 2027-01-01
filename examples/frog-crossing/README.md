# Frog Crossing

One frog crosses eight lanes of traffic, one hop at a time. Each time it reaches the far side
you score a crossing. Each time a car hits it you lose a life. You have three.

The genre is the one SPEC §9 calls `frog-crossing`. The art and the layout are this
repository's own: eight lanes in alternating directions at mixed speeds and copies, one frog,
no river, no timer and no median.

## Build and play

```bash
npx tsx packages/cli/src/main.ts check examples/frog-crossing    # RAM, scanlines, which object draws what
npx tsx packages/cli/src/main.ts build examples/frog-crossing    # writes build/frog-crossing.bin
sh scripts/stella.sh examples/frog-crossing                      # builds it and opens it in Stella
```

| | Up | Down | Left | Right | New game, once it is over |
|---|---|---|---|---|---|
| The frog, green (joystick 1) | Up arrow | Down arrow | Left arrow | Right arrow | Space or Left Ctrl (fire) |

The keys are Stella's defaults. Fire does nothing while you are playing.

## The rules

- **One press is one hop.** Up and down move the frog one lane; left and right move it 8
  pixels. The stick must be centred before the next hop, so holding it down hops once.
- **Up or down wins on a diagonal**, and a hop past an edge does nothing but still uses the
  press.
- **The digit at the top counts crossings.** After 9 it goes back to 0.
- **The frogs beside it are your lives.** A car takes one and sends the frog back to the start.
  Holding up through a squash does not hop again.
- **A frog that reaches the goal is seen back at the start**, never in the goal: the rule runs
  before the picture is drawn.
- **When the last frog goes, the game is over.** The bar at the top turns red, everything stops,
  and your crossings stay on the screen.
- **Press fire for a new game**: a 0, three frogs, and the cars back where they began. If you
  were already holding fire when the game ended, let go and press it again.
- There are no extra lives, no high score, no sound and no timer.

## Change the lives

These lines of `frog-crossing.p1` are the lives. In another game they also need the sprite and the
two colours they name:

```p1
    lives frogs at (92, 2) start 3 icon frog color green

when frog hits traffic:
  lives frogs -= 1
  frog returns to start

when frogs run out:
  game over color red until joystick1 fires
```

- `start 3` is how many lives a game begins with: 1 to 3.
- `icon frog` is the sprite drawn once for each life. Leave it out and the lives are a digit
  instead, from 1 to 9.
- `color red` is what the top bar turns when the game ends, and `joystick1` is whose fire button
  starts the next one.

## A mistake worth making

Give yourself a fourth life, by changing `start 3 icon frog` to `start 4 icon frog`, and run the
`check` command above:

```text
E243 lives "frogs" start at 4
      lives frogs at (92, 2) start 4 icon frog color green
      ^^^^^
  hint: start them at 1 to 3, or leave out `icon` and a digit shows up to 9
```

The console draws the frogs at the top as copies of one object, and it makes at most three. Do
what the hint says and take out `icon frog`: the game builds, with a 4 where the frogs were.

More to try:

- **`game over color night`** is `E252`: the bar would not change, and the game would look frozen.
- **A car in the start lane**, `lane start color grass with car at 30 color red moving right speed 1`,
  is `E233`. A squashed frog goes back there, so it could lose every life without a move.
- **`speed 4`** on any lane is `E234`. A car moves 1, 2 or 3 pixels a frame.
- **The frog `at 150`** is `E510`, while a car may sit at 159: only the lane boundary has the
  positioning path for the last ten columns.
- **Seven more traffic lanes** are `E515`:

  ```text
  E515 lanes block "road" has 147 lines left for 17 lanes: 8 each, and its art needs 9
  ```

  Each lane needs its tallest art plus one blank row. Six more still fit.

## What the hardware allows

- **Two player objects for everything that moves.** The frog is P0. Every car is P1, placed
  again at each lane that has traffic, so eight lanes of cars cost one object.
- **The same two draw the top of the screen.** P0 is the digit and P1 the lives: one frog, drawn
  once, twice or three times by `NUSIZ1`, 16 pixels apart.
- **A lane with traffic costs two boundary lines.** The first carries the lane above's colour
  while P1 is placed; the second is the `HMOVE` line, whose comb is black across the screen,
  and it reads as the line between lanes.
- **Copies are the hardware's**, `NUSIZ1`'s: two or three of one car, 16, 32 or 64 pixels
  apart, wrapping round the edge. Lanes 6 and 8 show cars on both edges at once.
- **Traffic may sit at x 0 to 159, but the frog only at 0 to 149**, `E510`'s limit: lane
  boundaries have a positioning path for the last ten columns, and the frog's placement after
  the HUD does not.
- **The frog hops, so it is never drawn on a boundary.** The bottom row of every lane is blank,
  so nothing smears through the boundary either, and one collision latch, read once a frame in
  overscan, is enough to say the frog was hit.
- **Vertical blank uses 19 of its 36 lines** for the traffic, the hop, the `reaches` rule and the
  HUD's colour and lives, and the full build spends 458 of its 2356 cycles there. The game uses
  27 bytes of RAM.
- **A stopped game takes as long as a moving one.** Every frame must be 262 lines, so while the
  game is over the console waits out the lines its rules would have used.

## The rendering plan

`p1 check` prints it:

| Band | Scanlines | Drawn by |
|---|---|---|
| `hud` | 12 | the score kernel: the crossings on P0, the lives on P1 |
| entry | 3 | two background lines, then black; the frog placed |
| goal | 16 | the lane kernel, grass |
| lanes 1 to 8 | 8 × (2 + 16) | the lane kernel, asphalt, each after its two boundary lines |
| start | 17 | the lane kernel, grass, with no boundary above it |

The ten lanes share the 161 lines the HUD and the entry leave: 16 each, and the spare line goes
to the last, the start. Nothing flickers. The lane kernel is held to a hand-written one,
[`reference/lanes.asm`](reference/lanes.asm).
