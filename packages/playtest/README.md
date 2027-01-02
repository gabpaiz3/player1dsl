# The playtester

Plays a compiled ROM in our emulator and, every frame, compares it with an independent
interpretation of the same `.p1`. It exists for the failures nothing else here catches: a
game that compiles, assembles, runs, holds a 262-line frame and does the wrong thing.

```bash
npm run playtest                                  # 50,000 frames of each corpus game
npm run playtest -- --frames 200000 --seed 40     # longer, from another seed
npm run playtest -- path/to/game.p1               # any game
npm run variants                                  # variants of the lanes game, below
```

CI plays 2,000 frames of each corpus game without lives (`examples/tank-arena/tank-arena.p1`,
`tests/fixtures/p1/rally-surface.p1` and `tests/fixtures/p1/frog-crossing-surface.p1`, the
lane-crossing design's listing, with two counters and no lives) from one fixed seed, the
[games with lives](#a-game-with-lives) and [with sound](#a-game-with-sound), and 2,000 of `tests/fixtures/p1/frog-crossing-reference.p1`,
whose uneven heights, lane with no traffic in the middle and art that is not its own upside-down
image the surface fixture lacks. `examples/rally` is left out because `rally-behaviour.test.ts` holds
it to the same assembly as that fixture, so it is the same ROM. `examples/frog-crossing` is left out for the same reason: it is a game with lives, held to the
same assembly as `tests/fixtures/p1/lives/frog-lives.p1`, which covers it.

A failure prints the seed and the number of frames the plan was for (the last run's input depends
on both), the frame, the staged start, the input so far, and what was expected against what was
there. A run that compared nothing, such as `--frames 0`, is an error and not an agreement.

The same package has the [simulated players](#simulated-players), who ask whether a game is fair
rather than whether its ROM is right, and [`npm run look`](#pictures-for-a-tester-agent), which saves
pictures of a game for an agent to judge.

## How it works

| File | Does |
|---|---|
| `geometry.ts` | Where things are drawn, and so how far they may move. `topLine` is the one mapping from a `.p1` y to a screen line. |
| `interpreter.ts` | Steps the game IR one frame: moves, edge events, then collision rules. For a game with lives, what SPEC 4.3 says happens on which frame: a life taken, the end, the frozen game, the button and the restart. For a lanes game, traffic, hops, `reaches`, `returns` and `CROSSER hits traffic`, read from the lane-crossing design and SPEC 4.4, never from the lowering. What each sound channel is playing, when `hops` fires, and what a game over and a restart do to sound. |
| `sound.ts` | Every frame of a sound, worked out from the design and SPEC 4.5, and the comparison with what the ROM left in the sound registers. |
| `lanes-geometry.ts` | Where a lanes block draws: each lane's lines from the ledger, the sizes the `.p1` gives them, art centred in its lane, each copy of a car wrapping at 160, every line's background, and whether the crosser touches a car by the interpreter's own pixels. |
| `picture.ts` | Lays out the picture a state should give, and compares it with the one drawn. |
| `observe.ts` | Reads one frame out of the emulator, and documents the observation point. |
| `input.ts` | Seeded input. For a lanes game, hops: a press, then the stick centred, and runs staged on every wrap, hop bound, lane bound and combination of stick bits, and into every car. Otherwise directions held for long runs, and runs staged on and beside every bound, in every corner; every pair of actors that can set the collision latch a `hits` rule reads, in whichever band; and each `hits` pair meeting on the very frame an edge rule fires. For a game with lives, [its ends and restarts](#a-game-with-lives) too, and for one with sound, a run that hears each sound to its end. |
| `play.ts` | Steps the two together and reports the first frame they disagree. |
| `cli.ts` | The command above. |
| `variants*.ts` | Variants of a lanes game, each agreeing or refused with a `P1Error`: [below](#variants-of-a-lanes-game). |
| `simulate*.ts`, `statistics.ts` | The simulated players, below. |
| `look*.ts` | `npm run look`, below. Nothing else here uses it. |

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
- **A lanes game**, the same every frame: every traffic x, the crosser's x, lane and held flag, the
  contact flag and the scores in RAM (not `hopArrived`, the lowering's own byte); the crosser drawn
  in its own lane only and every copy of every car, each pixel wrapped at 160, art centred in its
  lane with an odd spare row below; each lane's colour on every one of its lines, a boundary's
  first line in the lane above's colour and its second black, and after a HUD two lines of the
  background and one black (with none, one line of the background); and the ledger's lane sizes
  held to the `.p1`: the entry, a two-line boundary before each lane with traffic and nowhere
  else, authored heights, the spare lines on the last unsized lane, and the lanes in order from
  the top.

- **A game with lives**, the same every frame: its lives in RAM; an icon for each, 16 pixels apart,
  or their digit; and while the game is over, nothing in RAM changing and the game over's colour
  behind the lives' band only. A digit 0 in that same colour cannot be seen (SPEC 4.3), so a
  ROM may draw it or not, but only on pixels where neither picture has anything in another colour:
  a copy of it over the score is wrong. Whether the ROM holds a game over, and whether it is armed, is the
  lowering's own state and is not compared: what the ROM does next shows it.

- **Sound**, in every game: what each of the two channels holds at the end of the frame. A sound is
  its kind, pitch and volume, by the bits the chip reads and no others: 4 of `AUDC`, 5 of `AUDF` and
  4 of `AUDV`. Silence is a volume of 0, whatever the other two hold. A game with no sound, and a
  channel nothing plays on, must be silent. [Below](#a-game-with-sound).

## A game with sound

Two corpus games have sound: `tests/fixtures/p1/sounds.p1` and `sounds-field.p1`. CI plays 2,000 frames of
each (`playtest-sound-soak.test.ts`) and eleven faults put into their ROMs, one at a time, each of which must be
caught (`playtest-sound-known-positives.test.ts`).

The interpreter's side was finished on its own branch before the lowering was merged into it, and while no ROM with
sound could be built there; the lowering was being written on another at the same time. Until the two met it was held to `sounds.p1` with its sounds added to the silent game's ROM in assembly written by hand
(`test/support/playtest-sound.ts`). That player stays: it is a second one, written from the design, and twelve
faults in it are each caught.

Most sounds last longer than a staged run, so the plan has one run more for each sound: the first
planned run that starts it, up to that frame, and then nobody touching anything until the frame after
its last. Where the sound is cut off that way from every run, as one played in the middle of a road is, the
sticks are tapped or held down, and then up. A sound that is cut off all the same has no such run.
`npm run playtest` and `npm run variants` name each sound that never started, or was never heard to
its end, beside the agreement, which says nothing about the rest of it. They still exit 0. `soak`
throws if a game with sounds agreed without one being played.

Some faults need a game that neither fixture is, and `playtest-sound-cases.test.ts` has one for each, for a run or
two: a start past entry 127 of the ROM's tables, a fade with sums over 255, a later line with a slide of its
own, two `hits` rules that play on one channel in one frame, and a hit heard in the restart frame.

## A game with lives

Three corpus games have lives, in `tests/fixtures/p1/lives/`. CI plays 2,000 frames of
`frog-lives.p1` and 3,000 of `rally-lives.p1`, whose staged runs alone are about 2,000, and only the
ten runs below of `frog-lives-digit.p1`. The interpreter, the picture and the plan were written
from SPEC before any ROM was compared with them, and the first comparison of each game agreed
(2027-01-01).

Each seed's plan for one, staged before open play:

- **Nine ends.** The last life lost within three frames, with points on the board and the button, on
  the joystick the rule names, idle; tapped on the last frame; held through the end and the
  restart; never let go; first pressed once it is over; or idle for a long wait while the sticks
  move. In one the other joystick's button is pressed and let go, in one it is held down from before the
  end to after the restart, and in one up is held through the restart.
  They end from different staged runs, chosen so that between them everything the game can end with
  different from what it was declared does, for the restart to put back.
- **Two whole games from reset**, in one run: every life lost, the button held through both ends, and
  each game started again.
- **The other staged runs have at least two lives**, if the game starts with that many, so that a
  life lost does not stop what they are for. Open play starts with one to all of them, and presses
  both buttons at random.

**An agreement has to have been about that.** The ten runs carry how many games they end and start
again, found by stepping the interpreter alone, and `play` throws if a run that agreed did
otherwise. `soak` throws if no game ended, or none was started again.

A game in which a life is only ever lost by a long climb, such as one taken by `reaches` and by
nothing else, cannot be planned: the search for a play that loses one gives up, and `plan` throws.

Staged lives are never 0: no frame that is played begins with none. A game whose first frame ends
it cannot be staged, because a run's start is written after that frame.

## Inputs it shares with what it checks

An error in one of these is invisible to it.

- **Whether two objects overlap** comes from the emulator's presence mask. The playtester checks
  the RESPONSE to a collision, not the overlap. One reading of its own is laid on top: only
  overlap on the lines of the actors' own band counts, because the same TIA objects draw the score
  digits, and two digits touching are not `tank0 hits tank1` (SPEC 4.3). Two actors of different
  bands never hit. A lanes crosser's hit counts on the lanes block's lines only, and on P0 and P1,
  which `layout` binds to the crosser and `traffic`.
- **The game IR** comes from the parser and checker. A rule they misread is misread for both.
- **The ledger's line ranges**, beyond the authored sizes above (for a lanes block, which lines
  each lane, boundary and the entry take, beyond what the `.p1` and the design fix), and **which TIA object draws whom**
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
  colours on a real screen. The playtester compares no finished picture, on purpose: it would
  share the emulator's blind spots while looking like evidence. `npm run look` makes one for an agent to look at, and
  nothing is held to it.
- **Frame 1**, the first after reset. It is played but not compared; what reset stored is checked a
  frame later.
- **The kernel's timing margins:** late writes, cycle counts, page crossings. A late write shows
  up only if it changes what is drawn.
- **What a sound is like to hear**, and anything the ROM does to the sound registers within a frame
  and undoes by its end: they are read once, at the end of overscan.
- **Console switches.** The fire buttons are pressed, but only a game over reads one.
- **States a game cannot reach:** nothing is staged outside its bounds, and two opposite
  directions are never held by a `move`. A hop is the exception: SPEC 4.4 says how it resolves
  opposite bits, up over down and left over right, so the lanes plan stages them, though no
  joystick can. A lanes plan also stages places no play reaches but the SPEC defines, such as the
  crosser at x 7 or 142, off its 8-pixel lattice.
- **Some meetings it does not stage on purpose**, so only open play can find them: a hit on the
  frame of an edge contact where the actor that reaches the edge moves on one axis only, or where
  nothing is written about that edge; and two actors that only a rule's own assignments ever move.
- **The order of rules of one kind**, in the soak. It follows SPEC 4.3, the order they are written
  in, but neither corpus game would show another order. Two `hits` rules that both play are the exception
  (`playtest-sound-cases.test.ts`). Two `reaches` rules about one lane, both playing on one channel, are shown by
  no game here.
- **Three things the corpus games cannot show**, in the soak. Both add one point at a time, and
  9 + 1 is 0 however the wrap is written; neither holds an edge contact for a second frame; and all
  of their art is its own mirror image. Tests cover each on an edited copy of one of them, for a
  few runs.
- **Two frame rules of a game with lives, on its fixtures.** None of them can touch a car or a
  paddle while the game is over, or in the restart frame. `hits-no-return` of `frog-lives.p1` shows
  the first, and a rally whose puck is declared on a paddle the second. CI plays both on their
  ROMs, in the runs that end a game (`playtest-lives-rom.test.ts`).
- **Forms the corpus does not use.** It refuses, rather than guesses at, a `repeat` border, an add
  in `every frame`, or a move inside a `when`.
- **That the game is any good.**

## Simulated players

```bash
npm run simulate -- examples/rally/rally.p1
npm run simulate -- --pairs 100 --seed 7 path/to/game.p1
npm run simulate -- examples/frog-crossing/frog-crossing.p1    # one player and a road, below
```

Two players with a reaction delay and an aiming error play the real ROM through its joysticks, and
the command answers two questions: **do equal players get an even game, and does skill decide the
result?** It prints points, returns, seconds a point, and how sure each answer is. It exits 0 for
yes to both, 1 for no to either, 2 if it cannot ask, and 3 if there is not enough data to tell. The
same seed gives the same output, on any number of cores.

The default is about a million frames for rally, on all but two of the cores. It took 21 minutes on
a laptop busy with other work. Half the `--pairs` is half the time, and less sure.

**The skills are guesses. Nobody has measured a person.** A player sees the game some frames late,
carries the ball forward in a straight line from there, and misjudges by an amount drawn again for
each approach and each serve. It reads the game's RAM rather than the picture.

**Why the unit is a pair of games and not a point.** Rally serves towards whoever just missed, so
points come in streaks, and an interval that counts them as separate tosses is too narrow. Whole
games from power-on, each with its own random numbers, are independent whatever happens inside them.
They come in pairs, the same two players with the same random numbers in each other's seats, so
that what is left over belongs to the side. (Swapping takes out some luck, so the printed error can be
no more than separate points would give even where there are streaks.) `playtest-statistics.test.ts` holds the interval to
streaky points whose true share is known: it contains it 93 to 97 times in 100, where separate
tosses would manage under 85.

**It judges nothing from scarce points.** Only games or pairs in which a point was played count, and
it takes 10 of them and 100 points between them, spread so that they count as 10 (Kish's effective
number, (sum of points)^2 / sum of points^2: one game holding nearly all of them counts as about
one); and the interval is never narrower than the one for that many separate points. Fewer than 100 points cannot tell 60% from 50% even if every point
were a separate toss. Before this (fixed 2026-12-20), forty pairs of games that ran out of time with
no point, and one pair with two, were called EVEN, and SKILL DECIDES, from two points.

| Verdict | When |
|---|---|
| EVEN | The whole 95% interval of the left's share is inside 45% to 55% |
| UNEVEN | The interval leaves out a half, and is not all inside that |
| SKILL DECIDES | A strong player's share against a beginner is surely 60% or more, from each side |
| SKILL DOES NOT DECIDE | From one side it is surely less |
| NOT ENOUGH DATA TO TELL | Anything else. A short run of a lopsided game often has a half inside its interval, so that alone is never called even |

The 5 points, the 60% and the 20 points a game are choices, made before rally was judged; the 10
games and 100 points with them, on 2026-12-20, before it was judged again.

**What it can detect.** At its default length, 80 games between average players and 160 between
beginners, it shows a side that gets about 53.6% of rally's points four times in five between average
players, and 55.4% between beginners, whose points are fewer shots and longer streaks. The command
prints the figure for the run it has just made, because it depends on how the game scatters. An
advantage smaller than that will mostly come out as "not enough data". And a perfectly even game
is called UNEVEN by bad luck about one time in twenty, for each kind of player: before believing a
narrow one, run another seed or more pairs. Nor is an even game always called EVEN at this length.
Resampling real games made even (2026-12-20): 78% of the time between average players, 18% NOT
ENOUGH DATA; 56% between beginners, 37% NOT ENOUGH DATA. With `--pairs 80` it is 99% and 95%.

**What it says of rally** (seed 1, 264 games, on the ROM, 2026-12-20): it is **even** between equal
players at both skill levels, and **skill decides**.

| Players, left v right | Left's share of the points | 95% interval | Seconds a point |
|---|---|---|---|
| average v average | 51.1% of 1,600 | 48.6% to 53.7% | 8.3 |
| beginner v beginner | 49.0% of 3,200 | 47.3% to 50.8% | 3.6 |
| strong v beginner | 85.0% of 240 | 79.8% to 90.2% | 6.2 |
| beginner v strong | 13.7% of 240 (strong took 86.3%) | 8.7% to 18.8% | 6.2 |

That is rally's serve since 2026-12-20 ("c7b"): from in front of the scorer's paddle, at y 45 and
heading down, so whoever missed can reach it from anywhere. **Before it, rally was not even**
(2026-12-19: the left took 54.6% between average players and 70.4% between beginners). Its first
serve went right from the middle and could not be returned: the right paddle, held up from
power-on, was three lines short when the puck passed it, so the left took the first point of every
game. Points still come in streaks, because a player who has just missed is served to again: the
same player took the next point 61% of the time between average players and 53% between beginners,
against 71% and 90% with the old serve, in the serve trials that chose it. Points take longer, 8.3
seconds between average players against 5.7, and the serves are predictable.

**Which games.** Rally has players, in `simulate-rally.ts`, which is all the command knows about
it: what to meet, with which stick. Any game with rally's actors can use them. Another game of two
players needs a file like it. The check means nothing for `tank-arena`, and the command says so: only `p0` is ever
given a point, so equal players cannot get an even game.

**What it cannot tell.** Whether people would play like this, or enjoy it. Whether the ROM does what
its source says: play it with the playtester first. Its
verdict is about games of the length it plays: an unfair opening weighs more in a shorter one.

CI plays a few points, and games it must turn down: one paddle a single line tall, on each side in
turn, and paddles that ignore the sticks. Those are `.p1` files that compile, not edited ROMs.

### One player and a road

```bash
npm run simulate -- --games 400 --seed 1 path/to/lanes.p1
```

One simulated player at a time plays a game with a `lanes` block, from power-on to its game over. The
lane-crossing design has the two questions: does a better player complete a larger share of its
attempts, and does one who never moves score nothing? An attempt ends in a crossing or a squash, and
the share is all crossings over all attempts. The exit codes are the same.

**How it plays.** It knows the lanes, and each car's width, speed, way and copies. Each frame that it may
decide, it does the first of these that holds: up, if the lane above looks clear until it could hop
again; stay, if its own does; down, left or right, if clear in the same way; stay. These are guesses
about people, as the skills are, and were written down before the first run on `frog-crossing`:

- **Error:** on arriving anywhere it draws one amount for its own lane and one for each lane beside it,
  and is out by that much about those cars until it hops. Drawn again each frame, it would only wait
  for a lucky draw.
- **Delay:** once it has decided, its hand moves up to that many frames late, and it neither allows for
  that nor looks again. Cars keep one speed, so a car seen late and carried forward is where it is
  now, and a delay spent that way would cost nothing. If it is squashed in the meantime, that hop is forgotten.
- **Pause:** 15 frames from one hop to the next at the least, whatever its skill: about what it takes to
  see that the frog has landed.

**A game is one block**, and starts at its own moment: the player waits 0 to 159 frames before it may hop,
after which every car is back where it was. Otherwise a player with no luck in it would play one game
again and again. A game stops at 10 minutes, and the attempt open then does not count.

| Verdict | When |
|---|---|
| NOTHING / SCORES WITHOUT MOVING | No crossing, or any, in 60 seconds with the stick let go |
| THE BETTER PLAYER GETS ACROSS MORE OFTEN | The whole 95% interval of the strong player's share less the beginner's is above 0 |
| ... DOES NOT ... | It is not, and it ends below 10 points |
| NOT ENOUGH DATA TO TELL | Anything else, and fewer than 10 games or 100 attempts for either |

A pass says "a larger share" and no more. The size is printed beside it, and so are the average
player's share, the attempts a game and seconds an attempt, since a player who hardly hops would look
skilled, and for each lane how often it was hopped into and how often the frog was squashed there.
The interval is put together from the two shares' own, so it has the games' streaks in it, and
`playtest-simulate-lanes.test.ts` holds it to simulated games of three lives whose true difference is
known.

**What it can detect.** 400 games a player show a true difference of 5 points or less four times in five.
That was measured by resampling 400 games of each skill on two roads written for it: 4.8 points at the
most, and one skill under two names was called better about one time in 40 and NOT better nearly all
the rest. No committed game's road was used for it, because nearly all have the example's lanes. The two
roads share no lane with the example, but they are not strangers to it: three of the long one's seven
traffic lanes, and two of the short one's three, are left-right mirrors of lanes of the example.

**What it says of `frog-crossing`** (400 games a player, on the ROM, 2027-01-01): one who never moves scores
nothing, and **the better player gets across more often**, at both seeds tried.

| | Seed 1 | Seed 2 |
|---|---|---|
| strong | 12.5% of 1,372 attempts (10.8% to 14.4%) | 12.5% of 1,372 (10.8% to 14.4%) |
| average | 0.9% of 1,211 (0.3% to 1.6%) | 1.0% of 1,212 (0.4% to 1.7%) |
| beginner | 0.1% of 1,201 (0.0% to 0.5%) | 0.2% of 1,202 (0.0% to 0.6%) |
| strong less beginner | 12.5 points (10.7 to 14.3) | 12.4 points (10.6 to 14.2) |
| one who never moves | no crossing in 60 seconds | the same |

A run like these shows 2.6 points four times in five. An attempt took the strong player 1.7 seconds and the
beginner 1.2, and no game reached its limit. The two seeds' 172 crossings are a coincidence: the games
differ, as the lanes show.

Times each lane was hopped into from the next, and squashes in it, seed 1 then seed 2. Lane 8 is the first
one the frog meets:

| Lane | strong | average | beginner | strong | average | beginner |
|---|---|---|---|---|---|---|
| goal | 172, 0 | 11, 0 | 1, 0 | 172, 0 | 12, 0 | 2, 0 |
| lane 1 | 182, 10 | 11, 0 | 1, 0 | 189, 17 | 12, 0 | 2, 0 |
| lane 2 | 223, 41 | 17, 6 | 1, 0 | 228, 39 | 16, 4 | 2, 0 |
| lane 3 | 235, 10 | 22, 5 | 4, 3 | 239, 11 | 26, 10 | 2, 0 |
| lane 4 | 254, 19 | 28, 6 | 4, 0 | 262, 23 | 32, 6 | 5, 3 |
| lane 5 | 355, 1 | 52, 9 | 7, 2 | 365, 3 | 58, 9 | 14, 7 |
| lane 6 | 839, 438 | 377, 325 | 176, 169 | 869, 467 | 393, 333 | 173, 159 |
| lane 7 | 891, 132 | 520, 151 | 262, 87 | 916, 128 | 505, 119 | 239, 67 |
| lane 8 | 1533, 549 | 1315, 698 | 1258, 939 | 1528, 512 | 1341, 719 | 1253, 964 |
| start | 139, 0 | 97, 0 | 57, 0 | 137, 0 | 119, 0 | 50, 0 |

No lane stops everybody: the strong player gets through all eight. But **the game is very hard for these
players.** Just over half of the strong player's hops into lane 6, three cars 32 pixels apart, end in a
squash there, and so do three in four of the beginner's into lane 8. Whether that is the game or the
guesses about people cannot be told from this. The user, who has played it, said that it plays well.

**Why the shares are low.** This is a diagnosis made after the run, by its reviewer, on the playtester's
interpreter at seed 1 with 400 games. Nothing was changed for it, and none of it speaks about people.

- **The road can be crossed.** The same player with no delay and no error gets across in 99.9% of 14,506 attempts.
- **Either guess alone costs most of it.** With the strong player's delay and no error it is 19.5%, and with its
  error and no delay 20.0%.
- **The player takes the first gap that looks long enough**, and does not wait for a better one. That is a third
  cause, beside the guesses and the game. Of the strong player's 397 hops up into lane 6's two short gaps, 301
  were squashed within 15 frames, and of its 340 into the long gap, 30.

**It sees a car one pixel too wide on each side.** It compares the columns that the frog and the car have a pixel
in on any row, so one car keeps it out of 15 places, and the ROM squashes in 13 of them. That was found after the run
too, so it is written here and not changed. It matters little: over both seeds strong crosses 344 of 2,744 as
built, and 338 of 2,738 with exact contact.

**Which games.** Any with one goal above the start, a goal rule that scores and returns the crosser, and a
`hits traffic` rule that takes a life and returns it. The command says which of these a game lacks. A
lane that only sends the crosser back is allowed, and nobody can cross it.

**What it cannot tell.** The same as for rally: whether people play like this, or enjoy it. The player
does not plan further than the next lane, and a person would.

## Variants of a lanes game

```bash
npm run variants                                          # the design's example, 10 pairs
npm run variants -- path/to/lanes.p1 --count 40 --seed 3  # more, from another seed
npm run variants -- --frames 2000                         # each played longer than its staged runs
```

The fourth check: every edit of a lanes game either agrees, frame for frame, or is refused with a
`P1Error`. Any other error, or a disagreement, is a failure. The edits are the design's list,
fewer and more lanes, a lane emptied in the middle, all traffic one way, taller and one-sided art,
other speeds, copies and x's, no counters and one, heights, and the rules changed. It plays named
variants first, then seeded pairs of edits, each over its seed's staged runs (`--frames 0`, the
default). The named variants are written for the design's example; on another lanes game, one with
nothing to edit (lane 4's traffic, say, where lane 4 has none) is left out and named. A pair of edits
that changes nothing, or gives the base game back, is drawn again. It exits 0 only if none failed and at least three agreed with a rule that scores, hits or
reaches firing. CI plays twelve named variants and the five refusals
(`playtest-lanes-variants.test.ts`).

A game with lives has nine more named variants and five more refusals, and five more edits in its
pairs: how many lives, icons or a digit, where they are, and the game over's colour and joystick.
`no-counters` is left out of it, because it would leave the lives with no band.

A game with sound has thirteen more named variants and six more refusals, and seven more edits in its pairs:
another kind, pitch, slide, volume, length or channel, and a sound taken out with its `play`. The named
ones are written for `tests/fixtures/p1/sounds.p1`, and CI plays them
(`playtest-sound-variants-rom.test.ts`). Two are slides through half a pitch, one each way, which no sound of
the fixtures' has. A game with sound and no lanes has pairs
of the sound edits alone, and keeps whichever named variants find something to edit.

## Games the compiler once got wrong

`playtest-known-disagreements.test.ts` keeps them, unedited: overlapping score digits counted as a
hit, a `hits` rule across two bands firing for a third actor, and a bottom wall 14 lines thick when
the HUD is below it, among others. Each is now fixed, and plays out as written against the
interpreter, or refused with a code (`E223`, `E224`, `E513`, `E514`). Beside them are games near
those that are not refused, and agree. There may be others the compiler gets wrong.

The full list is in
[the five-genres design](../../docs/superpowers/specs/2026-12-19-five-genres-design.md#where-the-compiler-stops-today).

## Pictures for a tester agent

```bash
npm run look -- examples/rally/rally.p1 --moves moves.txt --frames 60-120 --step 5
```

Plays a `.p1`, and nothing else, from power-on through a file of moves, and saves a PNG of the last frame, or a sheet
of the frames asked for. [`docs/tester-agent.md`](../../docs/tester-agent.md) is the guide for the agent
that uses it, with what it refuses to draw.

| File | Does |
|---|---|
| `look-moves.ts` | Reads the moves file |
| `look-screen.ts` | The colour of every pixel: where things are from the emulator, and which is in front from Stella's picture of `tests/fixtures/tia/test-card.asm`. Refuses, on every frame, what the emulator is known not to model |
| `look-palette.ts` | The 128 colours, read off Stella's picture of `tests/fixtures/tia/colour-card.asm` |
| `look-png.ts` | Pixels twice as wide as high, the sheet, and the file |
| `look-cli.ts` | The command, which takes only a `.p1`. `pictureOf` in it takes any ROM, for the tests |

`tools/look-stella.ts` holds its picture of a ROM to a still of Stella's, pixel by pixel.
