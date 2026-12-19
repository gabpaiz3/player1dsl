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
`tests/fixtures/p1/rally-surface.p1`) from one fixed seed. A failure prints the seed, the
frame, the staged start, the input so far, and what was expected against what was there.

## How it works

| File | Does |
|---|---|
| `geometry.ts` | Where things are drawn, and so how far they may move. `topLine` is the one mapping from a `.p1` y to a screen line. |
| `interpreter.ts` | Steps the game IR one frame: moves, edge events, then collision rules. |
| `picture.ts` | Lays out the picture a state should give, and compares it with the one drawn. |
| `observe.ts` | Reads one frame out of the emulator, and documents the observation point. |
| `input.ts` | Seeded input: directions held for long runs, and runs staged on and beside every bound and contact. |
| `play.ts` | Steps the two together and reports the first frame they disagree. |

**A disagreement is a finding.** Settle it from `docs/SPEC.md` and the design docs, then fix
whichever side is wrong. Never tune the interpreter until the two agree.

**Independence.** The interpreter does not import the compiler's lowering, `movementBounds` or
`boundsFor`. `playtest-independence.test.ts` allows imports by name and refuses the rest.

## What it checks, every frame from frame 2

- **State:** every variable in the game's RAM, the compiler's debounce flags included, after all
  of the frame's rules.
- **Picture:** for every object, every pixel of every line: each actor's art row by row, each
  score's digit against the runtime font, the playfield border, and nothing anywhere else.
- **Colour:** the register held on each object's pixels, and the background.
- **Frame:** 262 lines, split 3/37/192/30.

## Inputs it shares with what it checks

An error in one of these is invisible to it.

- **Whether two objects overlap** comes from the emulator's presence mask. The playtester checks
  the RESPONSE to a collision, not the overlap. One reading of its own is laid on top: only
  overlap on the lines of the actors' own band counts, because the same TIA objects draw the score
  digits, and two digits touching are not `tank0 hits tank1` (SPEC 4.3).
- **The game IR** comes from the parser and checker. A rule they misread is misread for both.
- **The ledger's line ranges** and **which TIA object draws whom** are the compiler's claims. The
  ROM is held to them, but nothing here says they were the right choice.
- **The digit font** is the runtime's own data.
- **Four hardware facts are pinned**, with their sources, in `geometry.ts`: the drawing offsets
  (x + 3 for a player, x + 2 for the ball), x no greater than 149, the 4-pixel side wall, and
  that a field's first loop line draws nothing. `playtest-geometry.test.ts` measures the last.

## What it does NOT check

- **Anything our emulator gets wrong.** Positions and timing it mis-models are wrong on both
  sides. Stella is the check on that.
- **The picture as a person sees it:** which object is in front, the HMOVE comb, colours on a
  real screen. There is no framebuffer, on purpose.
- **The kernel's timing margins:** late writes, cycle counts, page crossings. A late write shows
  up only if it changes what is drawn.
- **Sound, console switches, and fire buttons.**
- **States a game cannot reach:** nothing is staged outside its bounds, and two opposite
  directions are never held.
- **The order of rules of one kind.** It assumes the order they are written in. No document says
  so, and neither corpus game can tell.
- **What a score add of more than one does, on the corpus games.** Both add one at a time, and
  9 + 1 is 0 however the wrap is written. A test covers it on an edited copy of rally.
- **Forms the corpus does not use.** It refuses, rather than guesses at, a `repeat` border, an add
  in `every frame`, or a move inside a `when`.
- **That the game is any good.**
