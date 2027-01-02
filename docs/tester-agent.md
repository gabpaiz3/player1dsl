# Testing a game by looking at it

For an agent that plays a game here and says what looks odd. `npm run look` plays a game through a
file of moves and saves a picture. You look at the picture, add moves, and call it again.

It finds what nobody wrote a test for: graphics that are hard to make out, a thing that vanishes, a
moment that confuses. You do not play in real time, so you cannot say how hard a game is, how fast
it feels, or whether it is fun.

## Play first, read later

**Do not open the game's source, its README or its tests until your findings are written down.** You
are standing in for somebody who has only the screen. Once you know what a thing is meant to be, you
can no longer tell whether it looks like it.

1. Write a moves file in a folder of your own, and look at the start of the game.
2. Write down what you think each thing on the screen is, and what you think you control.
3. Try one thing at a time. Look at a sheet of the frames around it, not only at the last one.
4. Write your findings. Only then read the game's source, to sort them: what is a fault, and what you
   misread. What you misread is a finding too.

## The command

```bash
npm run look -- examples/rally/rally.p1 --moves moves.txt                          # the last frame
npm run look -- examples/rally/rally.p1 --moves moves.txt --frames 60              # frame 60
npm run look -- examples/rally/rally.p1 --moves moves.txt --frames 60-120 --step 5 # a sheet
```

It takes a `.p1` game and nothing else: [why](#what-a-picture-is-worth). The picture goes to
`build/look/`, which git ignores, under the names of the game, the moves file and the frames, or to the
`.png` named by `--out`. Its first line of text says where. A sheet holds up to 24 pictures, left to right and then down, each under
its frame's number. Up to four are drawn larger. To see a detail, ask for that frame alone.

Every call plays from power-on, and the same moves always give the same pictures. So nothing is
lost between calls, and to try something else from the same point you copy the file and change its end.
A call takes about 8 seconds for each 1,000 frames, and a file may hold 36,000, which is ten minutes of play.
Give a long one more time than your shell's usual limit.
It exits 0 with a picture and 2 without one. Before it plays it takes away the older picture of that name, if
`look` made it and it is not read-only, and a call that is then refused says so. Any other file there is kept, and the
call refused: give another name with `--out`. **A picture you have drawn on can still count as `look`'s own**,
because the mark that says so may stay in the file. To keep it, save it under another name or make it read-only.
Without `--frames` the name ends in `last`, however
long the moves are: to keep a picture while you add moves, copy the moves file or give `--out`.

### Moves

One line for each thing held, and for how many frames. There are 60 frames a second.

```text
# hop, wait, then go left with the button down
up 1
idle 14
left+fire 3
2:down+fire 20     # the second joystick down, and the first one's button
```

- The first joystick: `up` `down` `left` `right` `fire`. The second: the same with `2:` in front.
- The console's switches: `reset` `select`. Few games read them.
- `idle` is nothing held. Join things held together with `+`.

The first line starts on frame 1, so the last frame is the sum of the numbers. Frame 0 is power-on, with
nothing held, and has no picture. A line it cannot read is refused and named. Save the file as UTF-8: in
Windows PowerShell, `>` writes UTF-16, which is refused, and `Out-File -Encoding utf8` does not.

Some games act on a press and not on a button that stays down. If holding does nothing more, let go
for a few frames and press again.

## What to look for

- **What is it?** Can you tell what each thing is, which one is you, and what can hurt you?
- **Does it stand out?** Two things in nearly one colour, or a thing in its background's.
- **Does it vanish?** Something there in one frame and gone in the next. Use `--step 1`: flicker shows
  only in neighbouring frames, and a wider step can miss it or make it look like a vanishing.
- **Does it jump, tear or leave something behind?** At the screen's edges above all, where things wrap,
  and where two things overlap.
- **Do you know what happened?** A point, a life lost, the end, a new game: what on the screen said so,
  and for how many frames?
- **Does it answer?** What you pressed, and the first frame on which something moved.
- **Is the score what you thought?**

Try what a tidy player would not: both directions of a stick in turn, the button held from the start
and never let go, nothing at all for ten seconds, every edge and corner, and the second joystick in a game for
one.

## How to report

For each finding:

| | |
|---|---|
| **Frame** | The number, or the range |
| **Moves** | The whole moves file, as text. It is all that is needed to see it again |
| **Game** | Its file, and the commit |
| **Expected** | What you thought you would see, and why |
| **Seen** | What the picture shows. Say where and in what colour |
| **Sure?** | A fault you can point at, or something that confused you |

Then say what you tried and found nothing wrong with, and what you did not try.

**Your findings are an agent's and not a person's (TRUTH-6).** Write "an agent looked at these pictures",
never "it was played" or "people will". An agent reads a still picture closely and can miss what any
person sees in motion, and the other way round. Finding nothing is not approval.

Do not commit a picture or a ROM. The moves file, in the report, makes the picture again.

## What a picture is worth

It is our own emulator's, so it cannot show what the emulator gets wrong, and it is no substitute for
Stella or for a person looking. The colours are how Stella 7.0c shows them, and every television differs.

On 2027-01-01 it agreed with Stella in every pixel for the start of `tank-arena`, and for a frame of `rally` and
one of `frog-crossing` with nothing held. It did so too for `tests/fixtures/tia/test-card.asm`, which
shows what those games do not use: missiles, reflected players, score mode, and a playfield in front.
On the same day it agreed too for `tests/fixtures/tia/wide-players.asm`, whose players are two and four times as wide,
and for two frames of `examples/new-year-2027`, whose players are four times as wide.
`tools/look-stella.ts` makes the comparison. It also draws players that wide, which `npm run look` refuses.

**It takes only a `.p1`, because the emulator does not model everything that a hand-written ROM can do.** A
`.bin` or a `.asm` could be drawn wrongly with nothing said. What the compiler builds uses the hardware in far fewer
ways.

**As a second guard it stops, and says on which frame, when a game does something it is known not to model.** It
looks on every frame it plays, pictured or not, and stops more than it must:

- a player two or four times as wide, a missile locked to its player, vertical delay, a paddle, the button latch, `RSYNC`;
- a size, a number of copies or a direction changed outside horizontal blank, or a size changed while a copy
  of the thing goes round the right edge or is on the first five pixels at the left, even if the thing is only turned on later on that line, or changed at all on a line
  that an `HMOVE` is on too, or late on the line before, if the thing is on;
- a change to what the beam draws in the next four pixels;
- a collision read, or the collisions cleared, on a line being drawn;
- an `HMOVE` that is not at the start of a line, or whose comb would show, and motion changed within 24 cycles of one;
- an object placed in horizontal blank, where an `HMOVE` has blanked the line, or while it is on, one drawn on the
  rest of the line it is placed on, and one that only the clear at power-on placed.

None of the 18 `.p1` files here that compile did any of these in about 1,000 frames of each. If a game is refused, that is a finding for whoever maintains the
emulator, and not a fault you saw in the game.

It says nothing when it shows:

- **No sound.** There is none to hear.
- **What a game does before its first frame.** It clears every register then, so only a missile locked to
  its player and a paddle are looked for.
- **A collision in horizontal blank.** A console and Stella 7.0c count some there, and the emulator none.
- **One clean start.** Memory is all zeros at power-on, where a console's is not.
- **A frame that is not 262 lines** is drawn, and the text says so, because a television's picture would roll.
