# Sound — design

**Status: approved by the user on 2027-01-01**, with the sounds written in words, the channel chosen by the
author, sounds that finish after a game ends, `play` allowed in a `run out` rule, and the changes to existing
tests. Building follows [its plan](../plans/2027-01-01-sound.md), phase by phase.

None of the games makes a sound today: the language cannot say one. Numbers marked *derived* are arithmetic.
Phase 2 measures them.

## What the author writes

A sound is described once, beside the sprites, and played from a rule:

```p1
sound hop:
  tone pitch 12 volume 6 for 4 frames

sound splat channel 1:
  noise pitch 12 to 2 volume 10 fading for 14 frames

sound crossed channel 1:
  low tone pitch 14 volume 8 for 5 frames
  low tone pitch 19 volume 8 for 5 frames
  low tone pitch 24 volume 8 fading for 10 frames

when frog hops:
  play hop

when frog hits traffic:
  play splat
  lives frogs -= 1
  frog returns to start
```

## What each form means

**`sound NAME [channel 0 or 1]:`** holds one or more lines, played one after another. Without `channel`, it is
channel 0. The name may also be a sprite's or an actor's: only `play` uses it.

**`KIND pitch P [to Q] volume V [fading] for N frames`**

- **`KIND`** is one of five words:

  | Word | Sounds like | The chip's number (`AUDC`) | Range of pitch, *derived* |
  |---|---|---|---|
  | `tone` | a clear beep | 4 | 491 to 15,720 Hz |
  | `low tone` | the same, lower | 12 | 164 to 5,240 Hz |
  | `buzz` | a rough beep | 1 | |
  | `noise` | a hiss, a crash | 8 | |
  | `engine` | a rumble | 3 | |

- **`P` and `Q`** are 0 to 31, and **a higher number is a higher sound**. The chip counts the other way, so the
  compiler writes 31 less the pitch. There are only these 32 steps, and few of them are true musical notes.
  The top of `tone` is too high for many people to hear.
- **`to Q`** slides evenly from P on the first frame to Q on the last. Frame *i*, counted from 0, has
  P + (Q − P) × *i* / (N − 1), rounded to the nearest whole number, and halves rounded up.
- **`V`** is 1 to 15. **`fading`** starts at V and falls evenly. Frame *i* has V × (N − *i*) / N, rounded up, so the
  last frame can still be heard.
- Both are worked out in whole numbers, multiplying before dividing. What is rounded is the pitch itself, not the
  change in it.
- **`N`** is 1 to 60. There are 60 frames in a second.

**`play NAME`** is an action for the rules that fire on an event: `hits`, `touches`, `reaches`, `hops` and `run out`.

- The frame in which it runs is the sound's first.
- **It cuts off whatever its channel is playing,** the same sound included, which starts again. The other channel
  plays on.
- A rule may play one sound on each channel. Two on one channel are refused, since the first could never be heard.
- If two *rules* play on one channel in one frame, the later one is heard. On different channels both are. So a hop
  into the goal plays `hop` and `crossed` together above, and only `crossed` if both were on channel 0.

**`when CROSSER hops:`** is a new rule for a lanes game. It runs on each frame that a hop moves the crosser. A
press that moves it nowhere, at an edge or with the stick still held, does not count. It comes after
`every frame` and before `reaches`. So a hop into the goal counts, though the frog is then sent back. For now it holds only `play`, because `returns` there would undo every hop.

**In a `run out` rule, `play` may stand before `game over`.** So a game can have a sound for its end.

**What happens at the end of a game.** Sounds already playing finish, though everything else has stopped.
Otherwise the last splat would drone until fire is pressed. Starting a new game silences both channels, before
that frame's rules. SPEC 4.3 says that nothing changes while a game is over, and lists what a restart puts back.
Phase 1 adds sound to both.

## Approaches considered

**How a sound is written.**

| | For | Against |
|---|---|---|
| **Words (chosen by the user)** | Can be read and guessed at. Higher means higher | Five of the chip's sounds. More words can be added later |
| The chip's numbers, as SPEC 4.5 sketched: `tone 4 frequency 22` | Reaches all sixteen settings | Nobody knows what "tone 4" is, and its pitch runs backwards |

**Who chooses the channel.**

| | For | Against |
|---|---|---|
| **The author, with `channel 1` (proposed)** | Predictable: reading the source says what cuts off what | One more thing to know |
| The compiler uses whichever is free | Nothing to write | What is heard depends on the moment, and a third sound still has to cut one off |

**How a sound is stored.**

| | For | Against |
|---|---|---|
| **One entry a frame, worked out by the compiler (proposed)** | The same small cost every frame. Slides and fades cost nothing extra | 3 bytes of ROM a frame |
| A list of lines, worked out as the game runs | Smaller | More time and more bytes of RAM, and slides need division |

## How it fits the frame

- **Sounds are played at the end of overscan, after every rule and outside the game-over freeze.** One place
  writes the sound registers. It runs on every frame: played, frozen or restarting.
- **It costs the same whether a sound is playing or not** (FRAME-1).

| | Estimate, *derived* | Limit |
|---|---|---|
| Each channel used | 1 line of overscan, about 40 cycles | 29 lines; the games use 2, 2 and 1 (*measured*) |
| `play` | 5 cycles in its rule | 76 a line. `rally`'s miss rules reach 73 (*measured*, with a 5-cycle store in its place) |
| `when frog hops` | 1 line of vertical blank, and a flag that the hop clears and sets: about 3, 10 and 10 cycles more in its three parts | 37 lines; `frog-crossing` uses 19 (*measured*). 76 a line; the parts are at 49, 60 and 50 |
| RAM | 1 byte for each channel used, and 1 for `hops` | 93 to 106 free (*measured*) |
| ROM | 3 bytes a frame of sound, and the code that plays it | 720 bytes for the sounds, from the limit below. At least 2,511 are free (*measured*) |

**All the sounds of a game together may last 240 frames, which is four seconds.** One byte
counts them, so a sound's end is marked on its last frame and takes no entry of its own. The three games below use less than a third of it each.

A game with no sounds has no code, no byte and no write from any of this, so its ROM does not change (ROM-2).
A `--static` build runs no rules, so it is silent.

## The three games

These are starting points. **Whether a sound is good is settled by the user's ears, not by a test.**

| Game | When | Sound |
|---|---|---|
| `frog-crossing` | a hop | a short blip, channel 0 |
| | squashed | noise, falling and fading, channel 1 |
| | across | three rising notes, channel 1 |
| | the last life goes | four falling notes, channel 1, instead of the splat |
| `rally` | off a paddle | a blip |
| | off the top or bottom | a lower blip |
| | a miss | a long buzz |
| `tank-arena` | the tanks touch | a crash |

Nothing else about the games changes: not their rules, their pictures or their speed.

**What the tests need.** Many of them read these three games, and some need them silent.

- **`tank-arena` as it is today is kept** as `tests/fixtures/p1/tank-arena-silent.p1`. Three tests hold the compiled
  game to a hand-written ROM, every hardware write, and that ROM is silent. The two that build the whole game,
  `rules-behaviour` and `golden-strobes`, move to the fixture. `static-build` stays, because a static build
  writes nothing to the sound registers. The other way is to leave sound out of the comparison, and a filter that
  grows is how such a test stops meaning anything.
- The fixture joins the ROM manifest and the DASM comparison, and its ROM must be today's `tank-arena` byte for
  byte. A test holds it to the example with its sounds taken out, so the two cannot drift apart.
- **`rally-surface.p1` and `frog-lives.p1` gain the same sounds as their games**, because tests hold each pair to the
  same ROM.
- Some test helpers take an example and strip its rules, which would leave sounds that nothing plays. Those get a
  silent source.
- **Phase 4's plan lists every test that reads an example, and what happens to each**, before any is changed. The
  hand-written ROM and its golden do not change.

## Refused, each with a message that says what to write

- A kind that is not one of the five words, or a number outside its range.
- `to` or `fading` where it can do nothing: on a line of one frame, `to` the same pitch, or `fading` from volume 1.
- Two sounds on one channel in one rule.
- More than 240 frames of sound, with the count in the message.
- `play` with a name that is no sound; a sound that nothing plays; two sounds with one name.
- `play` in `every frame`, where it would start again on each frame and never get past its first.
- `when X hops` where X is not the crosser, or nothing makes it hop; a second such rule; anything in it but `play`.
- In a `run out` rule, `play` after `game over`.

## One rule this loosens, approved with this document

**A `run out` rule may hold `play` as well as `game over`.** Today it holds exactly one action (`E249`), and
its messages say so.

Nothing an author can write today changes its meaning. SPEC 4.5's sketch of sound was never built, and is replaced.

## Out, for now

Sounds that loop, such as a tank's engine; sounds that follow something in the game, such as the swarm's march
getting faster; music; rests inside a sound; stopping a sound; and the chip's other settings.

## How it is checked

- **Our emulator makes no sound, but it records every write to the sound registers.** So tests can say that the
  right sound starts on the right frame, and lasts as long as it should.
- **The playtester** works out from the source what each channel should hold at the end of every frame: kind, pitch
  and volume, or only a volume of 0 when it is silent. It compares that with the ROM, by the
  bits that the chip reads and no others: 4 of `AUDC`, 5 of `AUDF` and 4 of `AUDV`.
- **What no test can say** is how it sounds. The user listens in Stella before the games are recorded.

## The work, in phases

Each phase is one branch with an independent review.

| # | Phase |
|---|---|
| 1 | Parser, `p1 fmt`, checker and game IR, with every refusal above. `p1 build` refuses sound until phase 2. SPEC 4.3 and 4.5. `E249`'s wording changes, and a test with it, so this phase gets a test audit |
| 2 | Building it: the tables, the player, `hops`, and sound through a game over and a restart. Known-positives: a sound that stops with the rules, one that lasts a frame too long, a restart that keeps a sound |
| 3 | The playtester and the variants, from this document, by someone who has not seen phase 2. It can run beside phase 2 |
| 4 | The three games, the silent `tank-arena` fixture, and new goldens for `rally` and `frog-crossing`, after the user has listened. Existing tests change here, so it gets a test audit |

## When it counts as working

1. The listing at the top builds, and each event is heard as described.
2. Changing a kind, pitch, volume, length or channel in the source changes the sound as written.
3. 262 lines on every frame, with no sound, one or two, and through a game over and a restart.
4. The playtester and the ROM agree on both channels on every frame, in all three games and the variants.
5. Every game without sound keeps its ROM byte for byte.
6. **The user has listened to all three games and is happy with them.**
