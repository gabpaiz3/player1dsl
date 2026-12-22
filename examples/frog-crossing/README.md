# Frog Crossing

One frog crosses eight lanes of traffic, one hop at a time. Reach the top and the left digit
counts a crossing; touch a car and the right digit counts a squash.

The genre is the one SPEC §9 calls `frog-crossing`. The art and the layout are this
repository's own: eight lanes in alternating directions at mixed speeds and copies, one frog,
no river, no timer and no median.

## Build and play

```bash
npx tsx packages/cli/src/main.ts check examples/frog-crossing    # RAM, scanlines, which object draws what
npx tsx packages/cli/src/main.ts build examples/frog-crossing    # writes build/frog-crossing.bin
sh scripts/stella.sh examples/frog-crossing                      # builds it and opens it in Stella
```

| | Up | Down | Left | Right |
|---|---|---|---|---|
| The frog, green (joystick 1) | Up arrow | Down arrow | Left arrow | Right arrow |

The keys are Stella's defaults. Fire does nothing.

## The rules

- **One press is one hop.** Up and down move the frog one lane; left and right move it 8
  pixels. The stick must be centred before the next hop, so holding it down hops once.
- **Up or down wins on a diagonal**, and a hop past an edge does nothing but still uses the
  press.
- **The left digit counts crossings and the right one squashes.** Each wraps from 9 to 0.
- **A frog that reaches the goal is seen back at the start**, never in the goal: the rule runs
  before the picture is drawn. A squashed frog goes back to the start too, and holding up
  through a squash does not hop again.
- There is no ending, no lives, no sound and no timer.

## What the hardware allows

- **Two player objects for everything that moves.** The frog is P0. Every car is P1, placed
  again at each lane that has traffic, so eight lanes of cars cost one object.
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
- **Vertical blank uses 18 of its 36 lines** for the traffic, the hop and the `reaches` rule,
  and the full build spends 424 of its 2356 cycles there. The game uses 26 bytes of RAM.

## The rendering plan

`p1 check` prints it:

| Band | Scanlines | Drawn by |
|---|---|---|
| `hud` | 12 | the score kernel: one digit on each player object |
| entry | 3 | two background lines, then black; the frog placed |
| goal | 16 | the lane kernel, grass |
| lanes 1 to 8 | 8 × (2 + 16) | the lane kernel, asphalt, each after its two boundary lines |
| start | 17 | the lane kernel, grass, with no boundary above it |

The ten lanes share the 161 lines the HUD and the entry leave: 16 each, and the spare line goes
to the last, the start. Nothing flickers. The lane kernel is held to a hand-written one,
[`reference/lanes.asm`](reference/lanes.asm).

## A mistake worth making

Put a car in the start lane, by changing its line to
`lane start color grass with car at 30 color red moving right speed 1`, and run `p1 check`:

```text
E233 the crosser's starting lane, "start", has traffic
      lane start color grass with car at 30 color red moving right speed 1
      ^^^^
  hint: `returns` puts the crosser back here, so it must be safe: the starting lane takes no traffic
```

A squash and a crossing both put the frog back at the start. With a car there, the frog could
be squashed again the moment it returned, and the game would count squashes nobody played.

More to try:

- **`speed 4`** on any lane is `E234`. A car moves 1, 2 or 3 pixels a frame.
- **The frog `at 150`** is `E510`, while a car may sit at 159: only the lane boundary has the
  positioning path for the last ten columns.
- **Seven more traffic lanes** are `E515`:

  ```text
  E515 lanes block "road" has 147 lines left for 17 lanes: 8 each, and its art needs 9
  ```

  Each lane needs its tallest art plus one blank row. Six more still fit.
