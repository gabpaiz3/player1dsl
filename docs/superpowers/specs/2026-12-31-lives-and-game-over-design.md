# Lives and game over — design

**Status: approved by the user on 2026-12-31**, including the three calls at the end. The user asked
for three lives and a game over in `frog-crossing`, with the intent that **an author specifies them
in the DSL**. Building follows its plan, phase by phase.

Numbers marked *spike* were measured on 2026-12-31 with a throwaway ROM: the compiler's own output
for `frog-crossing`, edited by hand. It is not in the repository. The build measures them again.

## What the author writes

Three additions to `frog-crossing.p1`. The squash counter goes, and lives take its place:

```p1
  band hud height 12:
    score p0 at (60, 2) digits 1 start 0 color hud
    lives frogs at (92, 2) start 3 icon frog color green

when frog hits traffic:
  lives frogs -= 1
  frog returns to start

when frogs run out:
  game over color red until joystick1 fires
```

```text
 playing, two lives left             game over
 +--------------------------------+  +--------------------------------+
 |        3       @  @            |  |########7#######################|  red bar
 |================================|  |================================|
 |      ##                        |  |      ##                        |  cars stopped
 |               @                |  |               @                |
 +--------------------------------+  +--------------------------------+
```

To change the number of lives, change `start 3`. To show a digit instead of pictures, leave out
`icon frog`.

## What each form means

**`lives NAME at (X, Y) start N [icon SPRITE] color C`**, in a band, where a score can go.

- With `icon`, one picture is drawn for each life left, 16 pixels apart. `N` is 1 to 3.
- Without it, the lives are one digit. `N` is 1 to 9.

**`lives NAME -= 1`**, in any `when` rule that can add to a score. It takes one life and stops at 0;
it never wraps to 9. Only `-= 1` is allowed.

**`when NAME run out:`** runs once, in the frame the last life goes. It comes after every `hits`
rule, so the order of a frame is: `every frame`, `touches`, `reaches`, the picture, `hits`, `run out`.

**`game over color C until joystickN fires`**, only inside a `run out` rule:

- **Everything stops.** No rule runs, so nothing moves and nothing scores. The picture stays, with
  the final score on it.
- **The HUD's background turns colour `C`.** A frozen picture alone looks like a crash.
- **The fire button starts a new game.** Every score, life, position and speed goes back to the value
  it was declared with, including the score.
- **A button already held does not count.** It must be released after the game ends, then pressed.
  Otherwise a player holding fire, as in a shooter, would never see the game over.

## Approaches considered

**How lives are shown.**

| | For | Against |
|---|---|---|
| **Pictures, or a digit if the author prefers (recommended)** | Reads at a glance. The console draws one, two or three copies of a sprite by itself, so the HUD needs no new drawing code | At most three. Needs the HUD's second object |
| A digit only | Smallest change, up to nine, works in every game | Looks like a second score |
| Pictures only | One form to learn | No way to have five lives, or lives in a game whose HUD cannot draw them |

**How the end is written.**

| | For | Against |
|---|---|---|
| **A `run out` rule with a `game over` action (recommended)** | Reads like the other rules. The author picks the colour and the button. Later games can end for other reasons with the same action | Two new forms |
| Automatic: lives reaching 0 always ends the game | Nothing to write | The author cannot see or change it in the source, which is the point of this work |
| General `if` statements and game states | Could express anything | Much larger, and nothing needs it yet |

## What was measured

| Question | Result | Evidence |
|---|---|---|
| Does the frame hold while playing, frozen and restarting? | Yes: 262 lines on 8,998 of 8,998 frames after the first two | *spike*, our emulator |
| Does a restart put everything back? | Yes, in 64 of 64 games: score, lives, frog and all eight cars | *spike* |
| Do the cars stay still during game over? | Yes, on every frame | *spike* |
| Does a held button skip the game over? | No | *spike*, held for 30 frames in every game |
| Do the pictures and the red bar draw correctly? | Yes, with three lives, two and none | *spike*, Stella 7.0c |
| What does it cost? | 2 bytes of RAM of 94 free, and no extra lines above the picture | *spike* |

The button itself was pressed only in our emulator. In Stella the game over was looked at, not
played.

**The frame's length is the one real danger.** The frame is counted in lines, and each rule uses up
its own. Skipping the rules would make the frame shorter and the picture jump. So the frozen path
must wait for exactly as many lines as the rules it skips, a number the compiler already computes.

**Our emulator has the button backwards.** It reads the fire button as 0 and calls that "not
pressed", but 0 means held. Nothing compiled reads the button today, so no game is wrong. It must be
fixed first, or every test of a restart is testing the wrong thing.

## Where it works

- **`lives` as a digit, `run out` and `game over`:** in any game with a HUD band, so the shooter and the
  brick breaker get them too. Proved on `rally` with a fixture; `rally` itself does not change.
- **`icon`:** only in a game with a `lanes` block, as the second item of the HUD. The lanes already
  reset that object's copies before using it. Other games would need a write at the HUD's lower
  edge that nobody has measured, so they get a refusal that suggests the digit.

## Refused, each with a message that says what to write

- `start 0`, more than 3 with an icon, or more than 9 without.
- An icon taller than 8 rows, or placed so the third picture passes the right edge.
- `icon` outside a lanes game, or not as the HUD's second item.
- `-=` with anything but 1, or on a score. `+=` on lives.
- Lives with no `run out` rule, a `run out` rule for lives nothing takes, or two such rules for one.
- `game over` outside a `run out` rule, or a control that is not a joystick.

## Out, for now

Extra lives, a high score, sound, the words GAME OVER, a title screen, the console's Reset switch,
points for each lane and two-digit scores. Two digits need a kernel nobody has measured.

## The work, in phases

Each phase is one branch with an independent review. This comes before lane crossing's phase G, so
that its golden and simulated player are made from the finished game.

| # | Phase |
|---|---|
| 1 | The emulator reads the fire buttons, released by default. Input scripts can press them |
| 2 | Parser, `p1 fmt`, checker and game IR, with every refusal above. `p1 build` refuses the new forms until phase 3. `SPEC.md` gets the real `lives` form in place of its sketch |
| 3 | Lowering and drawing: the digit, the icons, the freeze and the restart. Known-positives: a frozen path one line short, a restart that misses a variable, a held button that restarts |
| 4 | The playtester's interpreter, written from this document by someone who has not seen phase 3 |
| 5 | `frog-crossing` itself changes, with its README and manifest line, then a Stella review with the user |

**`tank-arena`, `rally` and the `frog-crossing-surface` fixture stay byte-identical throughout.** The
fixture keeps the two-counter game. Today a test holds it to the same assembly as the example, so
phase 5 replaces that test, and the change gets a test audit.

## When it counts as working

1. The source above builds, and the player can lose three lives, see the game over and start again.
2. Changing `start`, `icon`, the colour or the joystick in the source changes the game as written.
3. 262 lines on every frame, through play, game over and restart.
4. The interpreter and the ROM agree on every frame, across at least two whole games in one run.

## Calls made here, approved with this document

1. **Taking lives replaces the squash counter.** The HUD has room for two things.
2. **Restarting clears the score.** It stays on screen until fire is pressed.
3. **The cars stop at game over** rather than driving on behind the red bar.
