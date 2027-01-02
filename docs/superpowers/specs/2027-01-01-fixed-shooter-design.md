# The fourth game: a fixed shooter (`space-swarm`) — design

**Status: approved by the user on 2027-01-02**, with the three rules it loosens. They had chosen a swarm of
**24, with 12 as the fallback** the day before. Phase A comes first. The plan for the phases after it is
written once its ROM has been measured, because it can change them.

**Barriers were added on 2027-01-02, approved by the user if they fit.** Risk 8 below decides that.

Nothing here has been measured for this game. Numbers marked *derived* are arithmetic from costs that
other kernels measured. Phase A measures them, and can change the design before any compiler work.

## The game

You move a turret along the bottom and fire upwards at a swarm that marches from side to side, drops a
step at each edge, and lets bombs fall. Clear the swarm and a faster one comes.

```text
 +--------------------------------+
 |            A  A                |   lives left
 |                                |
 |     W  W  W  W  W  W           |   four rows of six, each row its own
 |     M  M     M  M  M           |   shape and colour
 |     M  M  M  M  M  M           |
 |     O  O  O  |     O           |   your shot, one at a time
 |                                |
 |           :                    |   its bomb, one at a time
 |   ####    ## #    ####   #  #  |   barriers, which lose a block at a time
 |                 A              |   you
 |              0 7               |   score, 00 to 99
 +--------------------------------+
```

The art, name and layout are our own (ORIG-1).

**In:** one swarm of up to four rows of six, one shot, one bomb, up to four barriers, three lives, a two-digit
score, waves that get faster, and a game over when the lives run out or the swarm lands. **Sound** comes from
[the sound design](2027-01-01-sound-design.md), which is built first, with a `when turret fires:` rule beside
its `when frog hops:`. `gone` and `land` rules may hold `play` too. **Out, for now:** a bonus ship, more
points for some rows, two players, animated raiders, raiders that explode, and more than one shot or bomb.

## What the author writes

```p1
scene attack:
  background space

  band top height 12:
    lives ships at (60, 2) start 3 uses cannon color white

  swarm raiders:
    row of 6 uses moth color red
    row of 6 uses crab color yellow
    row of 6 uses crab color green
    row of 6 uses beetle color blue
    ship turret uses cannon at 76 color white
    shot bolt color white speed 4
    bomb egg color orange speed 2
    barriers of 4 color green

  band bottom height 12:
    score hits at (72, 2) digits 2 start 0 color white

every frame:
  raiders march every 16 frames
  turret moves with joystick1 speed 1
  turret fires bolt with joystick1
  raiders drop egg

when bolt hits raiders:
  raiders lose one
  score hits += 1

when bolt hits barriers:
  barriers lose one

when egg hits barriers:
  barriers lose one

when egg hits turret:
  lives ships -= 1
  turret returns after 45 frames as blast color orange

when raiders are gone:
  raiders return faster
  barriers return

when raiders land:
  game over color red until joystick1 fires

when ships run out:
  game over color red until joystick1 fires
```

The wording follows [one way to say it](2027-01-02-one-way-to-say-it-design.md), which is built first.

`moth`, `crab`, `beetle`, `cannon` and `blast` are ordinary sprites that the author draws above the scene, as
in every game today. The names are the author's own, and so are `space` and the colours, which come from a
`palette`:

```p1
sprite moth 8x8:
  X......X
  XX.XX.XX
  XXXXXXXX
  XX.XX.XX
  .XXXXXX.
  ..X..X..
  .X.XX.X.
  X......X
```

## What each form means

**`swarm NAME:`** holds one to four `row` lines, drawn from the top down, then one `ship`, one `shot` and one
`bomb`, and last, if the game has them, `barriers`. It takes the lines that the bands leave, as `lanes` does.

- **`row of N uses ART color C`.** N is 1 to 6, and every row has the same N. Art is 8 wide and 6 to 8 tall.
  Raiders stand 16 pixels apart, and the rows 14 lines apart. A wave starts with the whole swarm centred
  between the edges, its first row 8 lines below the top of its space. **Every row is 8 lines high**, whatever
  its art: shorter art stands at the top of its 8. Everything below that speaks of a row means those 8 lines.
- **`ship`** moves left and right only, and states an x and no y. It has the last 8 lines of the swarm's
  space, and shorter art stands at the top of them, as in a row.
- **`shot` and `bomb`** are 2 pixels wide and 4 lines tall. Speed is in lines a frame: 1 to 4 for a shot,
  1 to 3 for a bomb. Neither moves on the frame it appears. Either is gone
  on the frame that a move would take any of it out of the swarm's space.
- **The edges are x = 8 and x = 134**, for the ship and for every living raider, by the left side of their
  8-pixel cells. Nothing can be drawn whole in the first 8 pixels of a line that places a sprite, and nothing
  further right than 134 can be placed in time below the swarm. So the whole game keeps inside them.

**`raiders march every N frames`** (N is 8, 16, 24 or 32).

- Each step moves the whole swarm 2 pixels, to the right in a new wave. When a step would take a *living* raider
  past an edge, the swarm drops 8 lines and turns round instead. So a swarm that has lost its outer columns
  marches further.
- **The fewer are left, the faster it marches.** With more than 2/3 of the swarm left it steps every N frames;
  with more than 1/3, every N/2; with more than 1/12, every N/4; and otherwise every N/8. For 24 it speeds up
  when 16, 8 and 2 are left. Halves are rounded down, and never below 1.
- It steps on the frame its count of frames since the last step reaches or has passed that number. A raider's
  death changes the number but not the count.

**`turret fires bolt with joystick1`.** A press of the button fires if no shot is in the air. The button must
be let go between shots. A press while a shot is flying does nothing, and is used up. A game starts as if the
button were held, so the press that restarts a game does not fire. The button is read before the shot moves,
so a press on the frame the shot leaves is used up. The shot starts just above the ship's middle, and is gone
when it hits, or when a move would take it out of the top. **It stands still on a frame that the swarm
drops**: the two would otherwise move 12 lines towards each other, and could pass without touching.

**`raiders drop egg`.** A bomb falls on the 32nd frame with none in the air. The count starts again when a
bomb goes, when the ship returns, and with each wave or game. It
falls from the middle of a column that has a living raider. **It starts below the lowest living row of the
whole swarm**, not from the raider's own row. The hardware gives no choice: see
[below](#how-it-maps-to-the-hardware). If the swarm drops onto a bomb, the bomb is moved to just below it, and
does not fall further on that frame.

- **The column** is the low three bits of a pseudo-random byte, less 6 if they make 6 or 7. If that column is
  empty or not in the swarm, it is the next living one to the right, going round.
- **The byte** starts at $A5. Every frame that runs its `every frame` rules shifts it left, before anything
  reads it, and a 1 shifted out flips it with $1D. Each shot fired shifts it once more, so games differ by how
  they are played. A restart puts it back to $A5, as a restart does with everything. The same presses on the
  same frames always give the same game (ROM-1).

**`when bolt hits raiders:`** and **`raiders lose one`.** The raider that the shot touched disappears, and
so does the shot. One shot hits one raider.

**`when egg hits turret:`** and **`turret returns`.** The ship goes back to the x it was declared with, and
the shot and the bomb disappear.

**`barriers of N color C`.** N is 1 to 4. A barrier is 4 blocks wide and 4 high, and a block is 4 pixels by 2
lines. They stand between the swarm and the ship, spaced evenly. Phase A settles the exact places, and this
document then states them.

- **`barriers lose one`** belongs in a `bolt hits barriers` or an `egg hits barriers` rule. The block that was
  touched disappears, and so does the shot or the bomb. Without such a rule, the shot or the bomb passes through,
  as in any `hits` that has no rule.
- **`barriers return`** belongs in a `gone` rule, and makes all of them whole. Without it the damage stays for the
  next wave. A restart always makes them whole.
- **The shot is drawn in the barriers' colour while it passes them.** The ball and the playfield have one colour
  register. `p1 check` says so (LANG-5).

**`turret returns after N frames as ART color C`** (added 2027-01-02, approved by the user). `after` and what follows
it are left out together, and then the ship is back at once. N is 1 to 120. ART is a sprite as the ship's is.

- The shot and the bomb disappear at once. The rest of that frame's rules run as always.
- For the next N frames nothing moves and no rule runs, as in a game that is over. The ship is drawn as ART, in C,
  where it was hit. Sounds that are playing go on.
- On the frame after those the ship stands at its declared x and every rule runs again. The button counts as held, so
  a press from before or during the pause does not fire.
- **If it was the last life**, the `run out` rule ends the game on that same frame. ART stays where the ship was, and
  there is no pause to wait for.

A raider that is hit just disappears. Six raiders share two objects, so one cannot look different from its row.

**`when raiders are gone:`** and **`raiders return faster`.** On the frame after the last one is hit, a whole
swarm stands at its starting place, and N is 4 less than before, but not below 8. Without `faster`, N stays.
Any shot or bomb in the air is gone.

**`when raiders land:`** runs when, after the frame's hits, the lowest living row has fewer than 20 clear lines
between it and the ship. A drop is 8, so at least 12 are always left, which is what drawing the ship needs.
It looks after the hits, so shooting the last raider of the lowest row on that very frame saves the game.

**`score NAME ... digits 2`** counts 00 to 99, then goes back to 00. The digits stand 8 pixels apart, the tens
at X. It uses both of the band's objects, so it is alone in its band. Below a swarm its Y is at least 2: the
band's first two lines are where the digits are placed.

**The order of a frame:** march, ship, shot, bomb, then `when turret fires`, then the picture, then `bolt hits
raiders`, `bolt hits barriers`, `egg hits barriers`, `egg hits turret`, `gone`, `land`, `run out`. "Shot" is
reading the button and then moving the shot. SPEC 4.3 says that rules run in the order they are written, and
that stays true: **the lines of `every frame`, and the `hits` rules, have to be written in this order, and any
other is refused**, naming the line to move.

If the last life and the last raider go in one frame, the game is over. A game ends in one way: `land` and
`run out` must give the same colour and joystick. If both happen in one frame, both rules run, so the sound
of the later one is heard.

**The first frame of a count.** The first frame that runs its `every frame` rules after power-on, after a restart
or after a `gone` rule is number 1, for the march's count and for the bomb's. When a bomb goes or the
ship returns in the middle of a wave, the next frame is the bomb's number 1.

**Sound.** `when turret fires:` runs on a frame that a shot appears. It works as `when frog hops:` does: it holds
`play` and nothing else, there is at most one, and it is refused in a game where nothing fires. In a `land` rule
`play` stands before `game over`, as in `run out`.

## Approaches considered

**How a row is drawn.**

| | For | Against |
|---|---|---|
| **Both sprites tripled and interleaved (chosen)** | Six in a row. Every pattern of survivors can be drawn, at no cost inside a row | Both sprites must be placed again above every row |
| One sprite tripled: 12 raiders | Half the work above each row | Three in a row, 32 pixels apart: sparse. **The fallback** |
| Change the picture in the middle of each line | Could give every raider its own shape | Needs writes timed to the pixel that move with the swarm. Nothing here has measured that |

**How the author writes it.**

| | For | Against |
|---|---|---|
| **A `swarm` block (chosen)** | Reads like `lanes`. Everything that shares the kernel is in one place, so the compiler can refuse what it cannot draw | New words |
| General actors with `fire`, `spawn` and `destroy`, as SPEC 4.3 sketches | Could express many shooters | Each actor would need an object of its own, and the console has five. It would be refused almost always |

## How it maps to the hardware

| In the game | On the TIA |
|---|---|
| Raiders 1, 3 and 5 of a row | P0, tripled 32 pixels apart |
| Raiders 2, 4 and 6 | P1, the same, 16 pixels further right |
| Your shot | **The ball** |
| The bomb | **M1**, drawn only below the swarm |
| The barriers | The playfield, kept in RAM: 4 bytes a row of blocks, 16 in all. Its two halves differ, so each line writes it twice |
| The ship | P0 again, placed after the last living row |
| Lives | P1's copies, in the band above, as in `frog-crossing`. That band turns red at the end |
| Score | P0 and P1, one digit each, placed again below the ship |

**Why the ball is the shot.** A missile takes its copies from its sprite's `NUSIZ`. A missile that crossed the
swarm would be drawn three times. The ball never is. For the same reason the bomb stays below the swarm,
where P1 is set back to one copy.

**Any survivors can be drawn.** Three copies give eight patterns, and each is a setting plus a starting
place: all three, two neighbours, two with a gap, one, or none.

**Which raider was hit.** The latch says that the ball touched P0 or P1. The shot's line gives the row, and
its x gives the column. The shot is shorter than the gap between rows, and the raiders are 16 pixels
apart, so there is only ever one answer.

**What it should cost** (all *derived*):

| | Estimate | Limit |
|---|---|---|
| A line inside a row, with the shot | about 40 cycles | 76 |
| Placing both sprites above a row | 5 lines, by a routine of its own. Today's takes 6 | 6, the gap between rows |
| Below the last living row: the ship placed, shot and bomb drawn | 2 to 4 lines | 12 |
| Placing the two digits below the ship | 2 lines of the bottom band, by a routine of its own | 2, with nothing spare |
| The swarm, four rows | 50 lines | |
| Room to fall, lowest row alive | 10 drops, and the 11th lands | |
| RAM | about 40 bytes | about 94 free in `frog-crossing` |
| Vertical blank, before the game's own rules | about 18 lines | 36 |

## The real risks, and what settles them

Phase A is one hand-written ROM that answers these before anything else is built:

1. **The shot must not blink between rows.** The lines that place the sprites have almost no time to spare,
   and the shot has to be drawn on them too.
2. **The lines just below the swarm.** The ship is placed there while the shot and the bomb may both need
   drawing. This is as hard as the first, and having fewer raiders does not help it.
3. **Every pattern of survivors, at every x the swarm can reach,** is drawn right in every row.
4. **Empty rows at the bottom.** When the lowest row dies, the swarm can fall further, and the lines for the
   dead row must not run into the ship.
5. **Vertical blank.** About 18 lines are left for the march, the ship, the shot, the bomb, and finding the lowest
   living row. `frog-crossing`'s rules take 12. One line of the 18 is kept for `when turret fires`.
6. **The two digits below the ship,** placed in two lines. If it takes six, as today's routine does, the swarm
   has one drop less, and that is accepted.
7. **Every frame is 262 lines**, wherever the swarm, the shot and the bomb are.
8. **The barriers,** with the shot and the bomb on the same lines and every block able to go by itself, and
   one right answer for which block was hit. They are tried last, and kept apart from the other seven.

**Stella settles the first two, not our emulator**, which does not draw the black mark that placing a sprite
leaves at the left edge.

**The rule for falling back,** set now: 24 is kept if the first seven hold, counting six lines for the digits
as holding. If the only thing that fails is placing *two* sprites in the gap between rows, 12 is built: `row
of 3`, standing 32 pixels apart, with the same language otherwise. If anything else of the seven fails, I stop
and ask. A shot that blinks is never the quiet answer (LANG-5).

**Barriers are built if they fit** without taking a row or a drop from the swarm, and without a shot that
blinks. If they cost one of those, the user chooses. If they cannot be drawn at all, the game is built without
them.

## Refused, each with a message that says what to write

- More than four rows, more than six in a row, or rows of different lengths; art that is not 8 wide and 6 to 8
  tall, the ship's included.
- A ship placed outside x = 8 to 134; `land` and `run out` rules that end the game differently.
- A swarm with no ship, or a second one; a `shot` or `bomb` that nothing fires or drops.
- A scene background that is not black. Placing sprites leaves a short black mark at the left edge, which
  shows on any other colour.
- `lanes` and `swarm` in one scene, a playfield in the swarm, or any other band than one above, which is
  always there and holds the lives, and one below.
- Below a swarm, anything but one score, of one or two digits, with a Y of at least 2 and an X of at most 134.
- Anywhere, a two-digit score with an X above 134.
- The lines of `every frame`, or the `hits` rules, in another order than the frame's.
- `returns after` with a number of frames outside 1 to 120, or with only one of `as ART` and `color C`.
- More than four barriers; `barriers lose one` outside a rule in which something hits them; `barriers return`
  outside a `gone` rule.
- In a `when turret fires` rule, anything but `play`; a second such rule; one in a game where nothing fires.
- `raiders lose one` outside a `bolt hits` rule; a swarm that can be cleared with no `gone` rule; one that
  marches with no `land` rule; one in a game with no lives, whose end nothing would show.
- More rows than the lines allow, the 20 clear lines above the ship included, with the count in the message.

## Rules this loosens, approved with this document

- **`game over` may also be in a `land` rule.** Today only `run out` may hold it (`E249`).
- **`digits 2` is accepted**, where it stands alone in its band. Today it is always refused (`E217`).
- **Lives as icons are accepted beside a `swarm`, and alone in their band.** Today only a lanes game may have
  them, and only after a score (`E245`).

Nothing that an author can write today changes its meaning (LANG-6), and the three shipped games keep their
ROMs byte for byte (ROM-2).

## The work, in phases

Each phase is one branch with an independent review.

| # | Phase |
|---|---|
| A | The hand-written ROM, with predictions written first, and stills in Stella. Ends with the choice of 24 or 12 |
| B | Parser, `p1 fmt`, checker and game IR, with every refusal above. `p1 build` refuses the block until C |
| C | The kernel and the line ledger, held to A's ROM |
| D | The rules: march, fire, drop, hits, waves, landing |
| E | `examples/space-swarm`, its tests, and a Stella review with the user |
| F | The playtester's interpreter and the variants, from this document, by someone who has not seen C or D |
| G | The golden, and a simulated player |

## When it counts as working

The five checks, with the fifth asked for one player: **a better simulated player destroys more raiders before
its game ends, and one who never touches the controls scores nothing.** The player and the pass mark are
pushed before the first run on the example (TRUTH-7).

Variants for the fourth check: fewer rows, fewer in a row, other art and colours, other speeds, a digit for the
lives, and waves that do not get faster.

## Calls made here, shown to the user with the design

1. The swarm speeds up as it shrinks.
2. Every raider is worth one point, and the score goes back to 00 after 99.
3. Bombs fall from under the swarm, in a fixed pseudo-random order.
4. A hit ship explodes and the game stands still for a moment, where the author asks for it. The user asked for this
   on 2027-01-02. The draft had neither.
5. The swarm landing ends the game, however many lives are left.
