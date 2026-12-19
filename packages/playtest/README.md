# The playtester

Plays a compiled ROM in our emulator and, every frame, compares it with an independent
interpretation of the same `.p1`. It exists for the failures nothing else here catches: a
game that compiles, assembles, runs, holds a 262-line frame and does the wrong thing.

```bash
npm run playtest                                  # 50,000 frames of each corpus game
npm run playtest -- --frames 200000 --seed 40     # longer, from another seed
npm run playtest -- path/to/game.p1               # any game
```

CI plays 2,000 frames of each corpus game (`examples/tank-arena/tank-arena.p1` and
`tests/fixtures/p1/rally-surface.p1`) from one fixed seed. `examples/rally` is left out because
`rally-behaviour.test.ts` holds it to the same assembly as that fixture, so it is the same ROM.

A failure prints the seed and the number of frames the plan was for (the last run's input depends
on both), the frame, the staged start, the input so far, and what was expected against what was
there. A run that compared nothing, such as `--frames 0`, is an error and not an agreement.

## How it works

| File | Does |
|---|---|
| `geometry.ts` | Where things are drawn, and so how far they may move. `topLine` is the one mapping from a `.p1` y to a screen line. |
| `interpreter.ts` | Steps the game IR one frame: moves, edge events, then collision rules. |
| `picture.ts` | Lays out the picture a state should give, and compares it with the one drawn. |
| `observe.ts` | Reads one frame out of the emulator, and documents the observation point. |
| `input.ts` | Seeded input: directions held for long runs, and runs staged on and beside every bound, in every corner, and for each `hits` rule its own two actors (across two bands, each against its own band-mates). |
| `play.ts` | Steps the two together and reports the first frame they disagree. |
| `cli.ts` | The command above. |

**A disagreement is a finding.** Settle it from `docs/SPEC.md` and the design docs, then fix
whichever side is wrong. Never tune the interpreter until the two agree.

**Independence.** The interpreter does not import the compiler's lowering, `movementBounds` or
`boundsFor`. `playtest-independence.test.ts` allows imports by name and refuses the rest.

## What it checks, every frame from frame 2

- **State:** every variable in the game's RAM, the compiler's debounce flags included, after all
  of the frame's rules.
- **Picture:** for every object, each of the 192 x 160 visible pixels: each actor's art row by row,
  each score's digit against the runtime font, the playfield border at its authored thickness, and
  nothing anywhere else. On the lines that show a playfield, `CTRLPF` says reflected, in its own
  colour, and behind the players.
- **Colour:** the register held on each object's pixels, and the background.
- **Frame:** 262 lines, split 3/37/192/30, with every visible pixel unblanked and every other one
  blanked.
- **Sizes:** the ledger gives each band the height the `.p1` gives it, and its rows cover lines 40
  to 231 once each.

## Inputs it shares with what it checks

An error in one of these is invisible to it.

- **Whether two objects overlap** comes from the emulator's presence mask. The playtester checks
  the RESPONSE to a collision, not the overlap. One reading of its own is laid on top: only
  overlap on the lines of the actors' own band counts, because the same TIA objects draw the score
  digits, and two digits touching are not `tank0 hits tank1` (SPEC 4.3). Two actors of different
  bands never hit.
- **The game IR** comes from the parser and checker. A rule they misread is misread for both.
- **The ledger's line ranges**, beyond the authored sizes above, and **which TIA object draws whom**
  are the compiler's claims. The ROM is held to them, but nothing here says they were the right
  choice: how many lines the boundary between two bands takes, for one.
- **The digit font** is the runtime's own data, so a digit changed in the font's source is changed
  in both and passes.
- **Four hardware facts are pinned**, with their sources, in `geometry.ts`: the drawing offsets
  (x + 3 for a player, x + 2 for the ball), x no greater than 149, the 4-pixel side wall, and
  that a field's first loop line draws nothing. `playtest-geometry.test.ts` measures the last.

## What it does NOT check

- **Anything our emulator gets wrong.** Positions and timing it mis-models are wrong on both
  sides. Stella is the check on that.
- **The picture as a person sees it:** which object is in front (except that a playfield is not put
  in front of the players, which is this package's reading: no document says), the HMOVE comb,
  colours on a real screen. There is no framebuffer, on purpose.
- **Frame 1**, the first after reset. It is played but not compared; what reset stored is checked a
  frame later.
- **The kernel's timing margins:** late writes, cycle counts, page crossings. A late write shows
  up only if it changes what is drawn.
- **Sound, console switches, and fire buttons.**
- **States a game cannot reach:** nothing is staged outside its bounds, and two opposite
  directions are never held.
- **Two meetings it never stages on purpose**, so only open play can find them: a `hits` rule
  while ANOTHER pair that shares its TIA objects touches (4 of 20 seeds passed a wrong ROM), and a
  hit on the same frame as an edge contact.
- **The order of rules of one kind.** It assumes the order they are written in. No document says
  so, and neither corpus game can tell.
- **Three things the corpus games cannot show**, in the soak. Both add one point at a time, and
  9 + 1 is 0 however the wrap is written; neither holds an edge contact for a second frame; and all
  of their art is its own mirror image. Tests cover each on an edited copy of one of them, for a
  few runs.
- **Forms the corpus does not use.** It refuses, rather than guesses at, a `repeat` border, an add
  in `every frame`, or a move inside a `when`.
- **That the game is any good.**

## Games it knows the compiler gets wrong

`playtest-known-disagreements.test.ts` keeps them, unedited: overlapping score digits counted as a
hit, a `hits` rule across two bands firing for a third actor, and a bottom wall 14 lines thick when
the HUD is below it. Those tests fail on the day the compiler is fixed.

Two more are known and have no test there yet: a `hits` rule firing for a touching pair in another
band, and a borderless field with no band above it, whose actors' colours are never written.
