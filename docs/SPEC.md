# Player1DSL: language and compiler specification (draft 0.1)

**Status:** Proposal for review  
**Target:** NTSC Atari 2600-compatible ROMs playable in Stella and compatible emulators  
**Primary audience:** Game designers, hobbyists, and developers who want readable game code without needing to hand-time 6502 assembly.

## 1. Product intent

Player1DSL is a source language and compiler for creating original, cartridge-style Atari 2600 games. A program describes *what* the game contains—scenes, objects, rules, controls, score, sound, and art—while the compiler creates an NTSC or PAL 2600 ROM and reports whether the requested visual design fits the actual machine.

The language must preserve the character and real constraints of the Atari 2600 rather than merely draw an Atari-looking game in a modern framebuffer. Its output is cycle-aware 6502/TIA code, runs as a `.bin` ROM in Stella, and should also run in other 2600 emulators and on compatible hardware where the selected cartridge scheme is supported.

The guiding experience is:

```p1
game "Star Hopper" target ntsc

player ship using ship_art at (76, 156) controls joystick1
enemy  drone using drone_art spawn every 90 frames

when ship hits drone:
  score += 10
  destroy drone
```

The author thinks in game terms. The compiler remains honest about the machine terms: scanlines, TIA objects, ROM/RAM budgets, input, collision latches, and per-line CPU-cycle budgets.

## 2. Goals and non-goals

### Goals

- Compile readable `.p1` source into a real Atari 2600 ROM.
- Make a small, teachable language usable by non-developers, but retain escape hatches for advanced authors.
- Provide built-in patterns inspired by classic 2600 game genres—Pong/Combat, Breakout, Space Invaders, Adventure, Freeway, River Raid, and Pitfall-style scenes—without shipping copied games, ROMs, artwork, or code.
- Model actual TIA resources and automatically schedule safe multiplexing techniques when requested.
- Diagnose impossible or risky scenes before producing a ROM, with actionable suggestions rather than opaque assembler failures.
- Produce reproducible builds, debug symbols/source maps, a listing, and optional scanline/cycle reports.
- Support a reasoning-assisted import workflow that converts an author-provided, legally usable existing ROM/source/disassembly into a proposed Player1DSL project for review; it must never claim a perfect or copyright-cleared reconstruction.

### Non-goals for v0.1

- A general-purpose cross-platform engine or a modern GPU-style sprite system.
- Arbitrary C/JavaScript extensions in the game runtime.
- Assembly written inside a `.p1`. Its cost could not be bounded the way every other form's is (§4.3).
- Exact decompilation of every commercial ROM into semantically named source.
- Automatic rights clearance, distribution of third-party ROMs, or bypassing copy protection.
- Guaranteeing a design will behave identically on every historical television or clone console. Target emulators first, then test hardware as a separate compatibility tier.

## 3. Platform contract

The initial compiler targets the original 2600 execution model:

- 6507-compatible CPU, TIA video/audio, and RIOT I/O/timer model.
![NTSC frame structure: 3 lines of vertical sync, 37 of vertical blank, 192 visible and 30 of overscan, with each 228-clock line split into 68 clocks of horizontal blank and 160 visible pixels.](frame-structure.svg)

- The RIOT interval timer (`TIM64T` and friends, polled through `INTIM`) is the mechanism that bounds VBLANK and overscan work. It is what makes §4.3's claim that per-frame rules fit in non-visible time enforceable at runtime rather than merely asserted at compile time.
- Timer arithmetic is not obvious: a timer write's first decrement lands on the **next cycle**, not after a full prescaler interval, so zero is reached at `1 + (N-1) * interval` cycles rather than `N * interval`. Constants derived without this are off by a scanline. Measured; see `examples/tank-arena/reference/NOTES.md`.
- v0.1 is NTSC-only. PAL and PAL60 are deferred until timing and regression tests are mature.
- A visible frame is modeled as a scanline program, not a framebuffer. NTSC uses the conventional 3 VSYNC + 37 VBLANK + 192 visible + 30 overscan-line layout.
- Native movable graphics are two 8-bit player objects, two missiles, and a ball, alongside the playfield. The compiler may reuse/reposition objects during a line (multiplexing) only when a selected technique and cycle budget permit it.
- Initial cartridge output: 4 KiB unbanked only. 8 KiB F8 bankswitching follows in phase 2 (see §12); later releases may add other well-defined mapper profiles.
- Initial controller support: joystick (one button) and console switches. Paddles are deferred: they are read by timing a capacitor charge through the INPT ports, which costs cycles inside the same non-visible budget §4.3 already rations, so they are a later profile rather than a small addition.

The compiler must emit a mapper declaration into build metadata and use a ROM layout that Stella can identify or that can be explicitly configured.

## 4. Language model

### 4.1 Project and source files

A project has a `game.p1` entry file plus optional scene, art, sound, and library files. Indentation defines blocks. Comments start with `#`, on a line of their own or at the end of one. `p1 fmt` keeps every comment, and keeps it in its place but for two: one after the last line of a block goes above whatever comes next, and the comments of a `background` line that a later one in the scene replaces go above that one. What `p1 fmt` writes is the same game. If it would not be, the file is left as it was, and `p1 fmt` says so. Names are lower snake case. Numeric values are decimal by default, with `px`, `lines`, `frames`, `hz`, and `ticks` units where meaningful.

The source language has four layers, all available in one project:

1. **Game layer** — entities, state, rules, scenes, timers, scoring, input, and sound cues.
2. **Display layer** — playfields, sprites, bands, HUD, colors, and placement intent.
3. **Scheduling layer** — selectable rendering strategies and performance constraints.
4. **Expert layer** — named TIA/RIOT operations and scanline blocks, isolated from ordinary game code and statically checked where possible.

### 4.2 Core declarations

*A sketch of where the language is going, not what `p1 check` reads today: `playfield road` and `score at top_right` are not forms it has. Every actor and score still carries its `color`, which the parser requires (`E116`).*

```p1
game "Canyon Run"
target ntsc
cartridge 4k

palette canyon:
  sky       = $84
  ground    = $2A
  player    = $4E

sprite jeep 8x12:
  ........
  .XX..XX.
  XXXXXXXX
  ..XXXX..
  .X.XX.X.
  XXXXXXXX
  XX....XX
  .X....X.
  .X....X.
  ........
  ........
  ........

scene play:
  background sky
  playfield road, mode reflect
  actor jeep_player uses jeep at (76, 150) color player controls joystick1
  score at top_right color ground
```

Data types in v0.1: `bool`, `byte` (0–255), signed `int8`, fixed-point `position`, `color`, `sprite`, `sound`, and bounded arrays. Types and bounds are deliberately small enough to map predictably into RAM.

### 4.3 Rules and update timing

```p1
every frame:
  jeep_player.move with joystick1 speed 2
  if button1 pressed:
    fire bullet from jeep_player

when bullet hits enemy:
  score += 10
  play explode
  destroy enemy

every 120 frames:
  spawn enemy from right at y random(32..160)
```

`every frame` runs in VBLANK/overscan. The compiler rejects unbounded work that cannot fit the available non-visible CPU time.

That rejection is a worst-case execution time analysis, and it is only tractable because
the game layer is **statically bounded by construction**: no unbounded loops, no
recursion, no indirect calls, and only bounded arrays with compile-time-known extents.
Every construct therefore has a statically computable cycle bound, and the bound of a
rule is the sum of its parts. This is the single most consequential constraint in the
language, and it is what §2's "no arbitrary C/JavaScript extensions in the game runtime"
non-goal exists to protect. Iteration is available only through forms whose trip count is
fixed at compile time; anything else is a diagnostic, not a slow program. `when A hits B` uses TIA collision latches when the rendering plan maps the pair to compatible TIA objects; otherwise the compiler generates bounded software collision checks and reports their cost.

Two properties of the hardware latches constrain what `when A hits B` can mean:

- **Latches report object pairs, not actors.** A latch says *a* collision occurred between two TIA objects. Where one player object is multiplexed across several logical actors, it cannot say *which* actor was involved. So hardware collision is available only while the rendering plan gives A and B their own objects — precisely the condition `strategy multiplex` (§5.2) destroys. Selecting multiplex silently converts every identity-dependent rule to software collision, and the report must say so.
- **Latches are level, not edge.** They remain set for every frame two objects overlap, and accumulate until `CXCLR`. Scoring a *hit* therefore needs edge detection the hardware does not provide: `score += 10` implies a per-contact latch in RAM that the compiler must generate, not a direct read.

The conventional contract is to read latches after the visible region and clear them during vertical blank.

**Every band reuses the same objects, so the latch is only as good as the rest of the frame** (2026-12-19). Read once a frame, it also reports two digits of a HUD touching, or two actors of another band. Until latches are read band by band, a `hits` rule is refused (`E514`) if any other band draws both of its TIA objects, unless that band holds only scores whose digits can share no pixel. Two actors of different bands share no scanline, so a rule about them is refused too (`E223`). A lanes block is checked the same way (lane crossing phase C): its crosser is bound to P0 and `traffic` to P1, with the lanes block as their band, even in a block with no traffic lane, so `when frog hits traffic` is refused only if another band, in practice the HUD, could light both. A HUD of scores whose digits share no pixel, or of one score, cannot.

**Rules of one kind run in the order they are written, each seeing what the ones before it stored.** The kinds themselves have a fixed order, wherever they appear in the file: `every frame` actions, then `touches` rules, then the `hops` rule, then `reaches` rules, then the picture, then `hits` rules, then the `run out` rule (below). In a lanes game whose `every frame` rule moves the traffic before the hop, as the design's example writes it, that is the lane-crossing design's frame order (2026-12-21, phase D): traffic, then hops, then `reaches`, then the picture, then `hits`, so a hop into a car is seen for one frame, then scored.

**Lives and the end of a game (2026-12-31).** *Built since 2027-01-01, and held to this section by the
playtester.* The design is
[`docs/superpowers/specs/2026-12-31-lives-and-game-over-design.md`](superpowers/specs/2026-12-31-lives-and-game-over-design.md);
how lives are declared and shown is in §4.4.

```p1
when frog hits traffic:
  lives frogs -= 1
  frog returns to start

when frogs run out:
  game over color red until joystick1 fires
```

- **`lives NAME -= 1`** takes one life, in a `hits`, `touches` or `reaches` rule. `NAME.lives -= 1` and
  `NAME_lives -= 1` are the same action, as a score's `NAME.score` and `NAME_score` are. Nothing else
  changes lives: another amount, `+=`, `=`, a `-=` on anything that is not lives, and a life taken
  in `every frame` are `E246`.
- **`when NAME run out:`** holds `game over color C until joystickN fires` once, as its last line, and
  that action goes nowhere else. Only `play NAME` may come before it, once for each channel, for the sound
  of the end (below). Anything else there, and a rule with no game over, is `E249`. Lives need the rule, and the rule needs something that
  takes them (`E247`). A game has one such rule (`E248`), and its control is `joystick1` or
  `joystick2` (`E702`).
- **`C` must not hide what the end of a game shows** (decided 2027-01-01, `E252`). It may not be the
  scene's background, or the bar could not be seen and the game would look frozen. It may not be the
  colour of a score in the lives' band, or the final score would vanish. Colours are compared as the
  console shows them: by value, whatever their names, and without bit 0, which it ignores. The lives'
  own colour is allowed. With icons nothing is left to draw; without, the digit 0 cannot be seen.

What happens on which frame, exactly. "The button" is the fire button of the joystick the rule names;
the other one does nothing.

1. **Taking a life.** Each `lives NAME -= 1` takes one where it stands in the order of rules, so two in
   one frame take two. At 0 it does nothing: lives never wrap and never go below 0. A life taken by a
   `hits` rule shows from the next frame's picture, because `hits` runs after the picture. One taken by a
   `touches` or `reaches` rule shows in the picture of the same frame.
2. **The end.** On every frame that is played, after all of its `hits` rules, the `run out` rule looks at
   the lives. At 0, the game is over from that moment. That frame is a whole one: every rule of it has run,
   those after the one that took the last life included. There is one game over, however many rules took a
   life in that frame. The frame's own picture is an ordinary one, even when a `touches` or `reaches` rule
   took the last life before it: the colour `C` starts with the next frame's picture.
3. **While the game is over.** A frame that begins with the game over, and is not the one that restarts the
   game (4 and 5), runs no rule of any kind, and changes
   no state: no score, life, position, speed, contact or held stick. It draws what the last frame played
   left, no lives shown or the digit 0, with the final score. The background of the band that holds the
   lives is `C` on every line of that band, and on no other line. The band's lines are the ones its `height`
   gives it: the lines between it and the field or lanes below keep their ordinary colours. Contacts in these pictures are forgotten:
   none of them can fire a `hits` rule later. **A sound that is already playing is the one thing that goes on**:
   it plays to its end and then its channel is silent. Nothing starts a new one.
4. **The button.** Each frame that begins with the game over reads the button once, before its picture.
   Every game over starts by waiting for a release: the first such frame that finds the button up **arms**
   the restart, and does nothing more. On a later frame, once armed, finding the button down **restarts**
   the game on that frame. Armed lasts until the restart. So a button held since before the end does not
   count until it has been let go and pressed again, and the earliest restart is the second frame after the
   one the game ended in.
5. **The restart frame.** Before its picture, all of the game's state goes back to what it is at power-on:
   every score, the lives, every position and velocity, every car and the crosser at the values they were
   declared with, every contact flag clear, and the crosser's stick counted as held. Both sound channels are
   silenced too, before any rule of the frame, so a sound its `hits` rules start is heard. Then it draws the
   new game, with the scene's own background behind the lives. Its `every frame`, `touches` and `reaches`
   rules do not run, so this picture shows the declared positions themselves; the first frame after
   power-on does run them, and shows one step further. Its `hits` rules and its `run out` rule do run, after
   the picture. From the next frame every rule runs.
6. **What follows from 5.** Two things that touch in the restart frame's picture are a new contact, and
   its `hits` rule fires in that frame. If that takes the only life, the new game ends there too, and its
   game over waits for a release like any other. A stick held through the restart moves the crosser only
   after it has been centred.
7. **Every frame is 262 lines**: played, over, and the ones that end and restart a game.

A `--static` build runs no rules, so its game never ends: it draws the lives a game starts with.

**Sound (2027-01-01).** *Built since 2027-01-01.* The design is
[`docs/superpowers/specs/2027-01-01-sound-design.md`](superpowers/specs/2027-01-01-sound-design.md); how a
sound is described is in §4.5.

```p1
when frog hops:
  play hop

when frog hits traffic:
  play splat
  lives frogs -= 1
  frog returns to start

when frogs run out:
  play lost
  game over color red until joystick1 fires
```

- **`play NAME`** starts a sound, in a `hits`, `touches`, `reaches`, `hops` or `run out` rule. The frame it runs in
  is the sound's first. It cuts off whatever its channel is playing, the same sound included, which starts
  again; the other channel plays on. In `every frame` it is `E261`, and with a name that is no sound `E258`.
- **A rule plays at most one sound on each channel** (`E256`), since the first of two could never be heard. If two
  *rules* play on one channel in one frame, the later one is heard.
- **`when CROSSER hops:`** runs on each frame that a hop moves the crosser, up, down or sideways. A press that
  moves it nowhere, at an edge or with the stick still held, does not count. It runs after `every frame`
  and before `reaches`. It holds only `play` (`E264`), a game has one such rule (`E263`), and something in
  `every frame` must make the crosser hop (`E262`).
- **When a game ends, sounds already playing finish**, those its `run out` rule has just started included.
  A new game begins with both channels silent. Items 3 and 5 above say on which frame.

A frame's sound is written at the end of its overscan, after all of its rules. Each channel that a sound uses takes
one line of overscan on every frame, silent or not, which `E705` counts, and one byte of RAM. A `hops` rule
takes a line of vertical blank and a byte. Each frame of sound takes 3 bytes of the cartridge. `p1 check`
and `p1 build` say how many of the 240 frames a game uses.

A `--static` build runs no rules, so it makes no sound, and writes no sound register after the reset has cleared
them all.

### 4.4 Scenes, bands, and playfields

A scene is a complete rendering/update policy. A scene contains one or more vertical `band`s. Bands express areas whose display behavior is stable, such as a score row, play area, river, or ground.

*A sketch of where the language is going, not what `p1 check` reads today: `style bcd`, `from 12 to 180`, `resolution` and `swarm` are not built, and the nameless `score at (124, 2)` is refused (`E108`): a score needs a NAME, `score NAME at (X, Y) … color C`. Every actor and score still carries its `color`, which the parser requires (`E116`).*

```p1
scene play:
  band hud height 12:
    score at (124, 2) style bcd color hud
    lives ships at (60, 2) start 3 color hud

  band field from 12 to 180:
    background sky
    playfield terrain, mode reflect, resolution 2
    actor player_ship uses ship at (72, 144) color ship
    swarm invaders uses invader count 12 strategy auto

  band footer height 12:
    score best at (76, 2) color hud
```

> **Open: band boundaries are not free, and this example does not fit.**
>
> The bands above sum to exactly 192 with nothing budgeted between them. A real boundary
> costs visible scanlines whenever objects must change position across it — and they must
> whenever a band reuses P0/P1, which is unavoidable given there are only two.
>
> Measured on the reference kernel (`examples/tank-arena/reference/NOTES.md`): a
> HUD-to-field boundary repositioning both players cost **five** visible scanlines — two
> per object, plus one to absorb the `HMOVE` comb, which blanks 8 pixels on whatever line
> `HMOVE` is strobed and can only be *placed*, never suppressed.
>
> That five is **not a constant**, which is why no number is specified here yet. It
> depends on how many objects cross the boundary and whether a line exists whose
> background can hide the comb. There is also a *phase* constraint the model does not
> express: register writes at a boundary must complete before the beam reads them, so a
> boundary following a loop exit — which leaves no horizontal blank — needs either a
> `WSYNC` or writes ordered by deadline.
>
> The cost model is deferred to step 3 (see `docs/roadmap.md`), which produces a second
> data point by making the compiler emit a transition rather than copy one. Until then,
> treat the band syntax as settled and the boundary accounting as unspecified.
>
> **Revised 2026-12-14: `3n`, so six for tank-arena's two objects.** Two lines per object,
> one line BETWEEN consecutive positioning calls, and the comb line. The line between calls
> is not optional. Back to back, the next call strobes `HMCLR` on the scanline the previous
> call's `HMOVE` was strobed on, and Stella displaced the first object 22 or 23 pixels
> depending on its x (`docs/kernel-measurements.md`). Positioning in vertical blank costs
> `3n - 1` for the same reason, without the comb line. `positionLines` and
> `repositionLines` in `packages/runtime/src/catalog.ts` are the authority, not this
> paragraph.
>
> **Revised 2026-12-17 (rally, phase C): where an object is placed.** An object that no
> earlier band draws is positioned in vertical blank, where the comb is free. A band's
> boundary repositions only the objects an earlier band also draws. The first band is the
> case where nothing is drawn earlier. Rally's ball is the case that made the rule general:
> the HUD draws P0 and P1 and not the ball, so the field's boundary moves two objects, and
> the ball is placed once, in vertical blank. Each positioning call opens with `HMCLR`, so a
> later boundary's `HMOVE` cannot move an object placed earlier. That was measured for the
> ball (`ball-in-vblank.asm` and its control). An actor placed in vertical blank is
> positioned from its RAM byte, not its authored x, because a rule may move it.
>
> A band with actors is a field whether or not it has a playfield. Without one, it is an
> entry row and a loop, with no wall runs. Before phase C, such a band was decomposed as a
> glyph band.

**Lives (2026-12-31).** §4.3 says how they are taken and what happens when they run out. The scene's lives are declared in a band, as a score is:

```p1
  band hud height 12:
    score p0 at (60, 2) digits 1 start 0 color hud
    lives frogs at (92, 2) start 3 icon frog color green
```

`lives NAME at (X, Y) start N [icon SPRITE] color C`. The attributes after the position come in any order, each
once; `p1 fmt` writes them in this one.

- **With `icon`**, the sprite is drawn once for each life left, 16 pixels apart, the first where a score at `X`
  would be; at 0 lives, nothing is drawn. `N` is 1 to 3 (`E243`). The sprite is 8 pixels wide and at most 8 rows,
  with at least one pixel drawn, and the last icon must be on the screen: `X` is at most 117 with three, 133 with two and 149 with one (`E244`).
  Icons need a scene with a `lanes` block, and are the second item of its band, after one score (`E245`).
  The sprite's first row is on the line of a digit's first row, and where it has fewer than 8 rows, the missing
  ones are blank lines below it.
- **Without it**, the lives are one digit, in any game. `N` is 1 to 9 (`E243`).
- A scene has one counter of lives (`E248`), in its **first** band (`E251`), because that band's background turns
  the game over's colour. It shares no name with a score (`E250`).
- A band of scores that holds lives holds only scores beside them: an actor or a playfield there is `E511`. All of
  them have one `y` (`E506`), at which the band draws all 8 rows: at most its height less 9 (`E513`).
- The lives' band has a height (`E253`, or `E502` above lanes). A band of scores with none is given no lines, not
  the lines that are left.
- To `E514`, icons are solid from the first to the last, so a score beside them stands clear of all of them.

The state is one `byte`, `<name>_lives`, starting at `N`.

**Lanes (2026-12-20, lane crossing phase A).** A scene may hold one `lanes` block beside its
bands: `lane` lines drawn from the top down, and exactly one crosser, an `actor` placed
`at X in LANE` with no `y`. It is a scene section, not a band, and its crosser and traffic are
not actors: they go to the game IR's `SceneIr.lanes`, because the binding, `E510`, `E513`, the
movement bounds and the playtester all assume an actor has an `(x, y)` in a band. The forms,
what they mean, the picture and the phases that build them are in
[`docs/superpowers/specs/2026-12-19-lane-crossing-design.md`](superpowers/specs/2026-12-19-lane-crossing-design.md).
Beside a lanes block a scene has at most one band, above it, holding only scores and lives (`E231`).

**Lanes are drawn (2026-12-20, lane crossing phase C).** Below its band of scores, a lanes
block is three row-group kinds, drawn by the `lane-kernel` entry write for write as
`examples/frog-crossing/reference/lanes.asm` draws them: `lane-entry`, the three lines after
the HUD where the crosser is placed once; `lane-boundary`, the two lines before each lane
with traffic, where that lane's car is placed on P1 at any x from 0 to 159; and `lane`, one
lane's own height. A lane with a `height` keeps it; the lanes without one share what the
rest of the frame leaves equally, and the spare lines go to the LAST unsized lane, which need
not be the bottom one. **A lanes scene with no band (2026-12-21, phase C2)** is held to
`examples/frog-crossing/reference/lanes-no-hud.asm`: its `lane-entry` is one line, visible line 0
in the scene's background, which `LaneLines`' first `WSYNC` ends; the crosser is placed in
vertical blank, as a first band's objects are; and lane 0's pointers are chosen there too, after
the blank rules and the crosser's placement, so that a rule moving the crosser between lanes is
seen on the frame it moves. `p1 check` prints each lane's row; `p1 build --static` builds the scene
without its rules.

**A full build plays (2026-12-21, lane crossing phase D).** `traffic moves`, `hops` and `reaches`
rules are lowered into vertical blank, after the clean-up line and before any positioning;
`returns` runs wherever its rule runs, in overscan for a `hits` rule:

- `traffic moves within LANES` is one fragment and one line per traffic lane, adding or
  subtracting its speed and wrapping at 160.
- `CROSSER hops with joystickN within LANES` is three fragments, three lines: the gate reads
  `SWCHA` once and settles the held flag, then the vertical hop, then the sideways hop, with the
  stick's bits carried in Y between them. **Opposite stick bits together**, which no joystick
  produces, resolve **up over down and left over right**, and up or down suppresses the sideways
  hop. An up hop from the top lane, a down hop from the bottom lane, a left hop from x below 8 or
  a right hop from x above 141 moves nothing and still uses the press; x stays within 0 to 149. The hop reads the joystick its own rule names, not the crosser's `controls`; any other
  control is `E702`.
- `CROSSER returns to LANE` writes the crosser's x and lane, and nothing else. A `hits` rule that
  returns the crosser leaves its contact flag clear, so a squash on the next frame counts.
- `when CROSSER reaches LANE` fires on the frame a vertical hop enters LANE, and never for standing
  in it, a sideways hop inside it, or a return to it. It reads `hopArrived`, a RAM byte allocated
  after the lane pointers only in a game with a `reaches` rule: the lane a hop entered this frame
  plus one, 0 for none. It is the lowering's byte, not a game variable, so the playtester never
  compares it.
  Two `reaches` rules for one lane both fire on the arrival, in the order written: a `returns` in
  the first does not stop the second, because what they read is the hop, not where the crosser
  stands. (Lane crossing phase F, the coordinator's ruling on its open decision 4, 2026-12-21; the
  playtester holds the ROM to it.)

**The crosser-state invariant.** Every lane pointer the kernel stores, and every read it makes of
the crosser's lane or x or a car's x, comes after all of that frame's vertical-blank rule code (the
`hits` rules run after the picture, in overscan), on the HUD path
and the no-HUD path alike. A frame always draws the crosser in exactly the lane RAM holds after
vertical blank's rules. `lanes-game.test.ts` holds it on the source and on the picture.

**`E708` still refuses**, in a lanes game: `hops` or `traffic moves` inside any `when` rule;
`returns` in `every frame`; a second `hops` rule for the crosser; and **a second `traffic moves`
rule**, which would move each car twice a frame, past `E234`'s speed limit of 3 (the
coordinator's ruling, 2026-12-21). Any lanes form in a game with no lanes block is `E708` too,
which only a hand-built IR reaches. These refusals are permanent, not waiting on a lowering, so
their messages say "is not supported", with the reason, rather than "is not lowered yet". Phase F's
interpreter keeps the same refusals and the same resolution of opposite bits.

```p1
  lanes road:
    lane goal color grass
    lane color asphalt with car at 20 color yellow moving left speed 1 copies 2 close
    lane start color grass
    actor frog uses frog at 76 in start color green controls joystick1

every frame:
  traffic moves within road
  frog hops with joystick1 within road

when frog hits traffic:
  frog returns to start

when frog reaches goal:
  score p0 += 1
```

The state they share is named once, in the checker, and phases C, D and F read the names
from the IR. A lane's index counts every lane, with or without traffic, from 0 at the top. Lane
*i*'s cars share `traffic_x_<i>` (`byte`, the authored x); the crosser has `<crosser>_x` and
`<crosser>_lane` (`byte`s, the authored x and the starting lane's index) and `<crosser>_held`
(`bool`, starting at 1: the game starts as if the stick were held); the contact flag is the
usual `<a>_<b>_hit`. No rule may write the first four (`E236`), and the contact flag is a
debounce flag, out of reach as every one is (`E208`). `traffic` is reserved (`E238`).

`playfield` has `repeat`, `reflect`, and `asymmetric` modes. `asymmetric` is not implemented
and is refused (`E224`); until 2026-12-19 it built as `repeat`. `reflect` is the only
spelling: it is one hardware bit (`CTRLPF` D0), and an earlier draft used `mirror` and
`reflect` interchangeably for it. The compiler displays a preview grid indicating the
physical 20-bit playfield constraints — PF0 contributes only 4 bits, so the narrowest
expressible feature is 4 pixels wide.

### 4.5 Assets

Sprites are 1-bit 8-pixel-wide shapes with a color per scanline or a declared color regime. Authors can use inline pixel art or import PNGs through a tool that quantizes/crops them and presents the resulting `.p1` asset for review.

**Sounds (2027-01-01).** A sound is described once, beside the
sprites, in words, and §4.3 says how a rule plays it:

```p1
sound hop:
  tone pitch 12 volume 6 for 4 frames

sound splat channel 1:
  noise pitch 12 to 2 volume 10 fading for 14 frames

sound crossed channel 1:
  low tone pitch 14 volume 8 for 5 frames
  low tone pitch 19 volume 8 for 5 frames
  low tone pitch 24 volume 8 fading for 10 frames
```

`sound NAME [channel 0 or 1]:` holds one or more lines, played one after another. Without `channel` it is channel 0.
Its name may also be a sprite's or an actor's, because only `play` uses it. Each line reads
`KIND pitch P [to Q] volume V [fading] for N frames`, in that order and no other (`E140`):

- **`KIND`** is one of five words (`E141`):

  | Word | Sounds like | The chip's number (`AUDC`) |
  |---|---|---|
  | `tone` | a clear beep | 4 |
  | `low tone` | the same, lower | 12 |
  | `buzz` | a rough beep | 1 |
  | `noise` | a hiss, a crash | 8 |
  | `engine` | a rumble | 3 |

- **`P` and `Q`** are 0 to 31, and a higher number is a higher sound. The chip counts the other way: `AUDF` is 31 less
  the pitch.
- **`to Q`** slides evenly. Frame *i* of the line, counted from 0, has the pitch P + (Q − P) × *i* / (N − 1), rounded to the
  nearest whole number, and halves rounded up.
- **`V`** is 1 to 15. **`fading`** starts at V and falls evenly: frame *i* has the volume V × (N − *i*) / N, rounded up, so the
  last frame can still be heard.
- Both are worked out in whole numbers, multiplying before dividing. What is rounded is the pitch itself, not the
  change in it.
- **`N`** is 1 to 60, and there are 60 frames in a second. The word is `frames`, even for one.

A number outside its range is `E254`. A `to` or a `fading` that can do nothing is `E255`: on a line of one frame, `to` the
pitch the line starts at, and `fading` from a volume of 1. All the sounds of a game together last at most 240 frames,
four seconds (`E257`). Each sound has a name of its own (`E260`) and some rule plays it (`E259`).

Not in the language: sounds that loop or are stopped, rests inside a sound, and the chip's other settings.

## 5. More-than-two-sprite abstraction

The 2600 does not contain a conventional multi-sprite renderer. Player1DSL must make that visible without making authors hand-code raster tricks.

### 5.1 The two axes are not alike

Actors carry `(x, y)` everywhere in this document, and that symmetry is a fiction the
compiler has to unpick. The two coordinates are different kinds of thing on this machine:

- **`x` is a register.** Horizontal position is real state, set by strobing `RESPx` for
  coarse placement and trimming with `HMPx` + `HMOVE`. It costs cycles (§4.4) but it is
  a value the hardware holds.
- **`y` is not.** There is no vertical position register. An object's vertical position
  *is* the set of scanlines on which the kernel writes `GRPx` — so `y` is a property of
  the generated kernel's structure, not of a variable the kernel reads. Moving an actor
  down the screen means the kernel's per-line comparison selects a different range of
  lines, and every distinct `y` a band must support is a constraint on the loop body that
  band's kernel can afford.

This is the actual reason 2600 games look the way they do, and it bounds how many
distinct vertical positions can coexist in one band far more tightly than the horizontal
multiplexing table below suggests. A band's kernel must recompute each object's graphics
row within its per-line budget; two objects at arbitrary independent `y` is affordable,
twelve is not, regardless of how their horizontal positions resolve.

`VDELP0`/`VDELP1` are the standard tool here: they delay a `GRPx` write by one line so an
object can be updated across the write boundary without tearing, which is what makes some
otherwise-unschedulable vertical layouts fit. The rendering model document owes this a
full treatment; what belongs in the specification is that vertical position is kernel
structure, and the planner must budget it as such.

### 5.2 Horizontal strategies

An `actor` is a logical game object; it is not a promise of a dedicated hardware player. An actor group can request a strategy:

```p1
swarm invaders uses alien count 12:
  layout grid columns 6 spacing (22, 16)
  strategy auto
  priority gameplay
```

The compiler tries, in this order, based on the author’s declared preferences:

| Strategy | What it does | Typical use | Main limitation |
|---|---|---|---|
| `native` | Maps to P0/P1/M0/M1/ball | two prominent actors, shots | hard object count |
| `copies` | Uses TIA player-copy modes | formations with fixed spacing | copies share art/color/vertical shape |
| `multiplex` | Repositions/reloads an object later in a scanline | rows of enemies, roadside objects | requires enough horizontal separation and cycles |
| `kernel` | Uses a specialized per-scanline renderer | game-specific visual layouts | restricted layout contract, compiler-selected template |
| `playfield` | Converts suitable static geometry to PF | walls, tracks, terrain | low horizontal resolution/pattern constraints |
| `flicker` | Alternates logical objects across frames | optional low-priority objects | visible flicker; opt-in only |

`auto` selects the least-invasive strategy that preserves declared priorities. `native` forbids substitution; `flicker` is never selected unless the project enables it. A developer can lock a rendering plan to keep a known visual result stable.

Example diagnostic:

```text
E230 scene play / band field / swarm invaders:
  12 aliens require 3 Player0 multiplex events on scanline 84.
  The current art update, color change, and score kernel leave 51 cycles;
  66 cycles are required. No safe plan exists.
  Try: use `copies`, reduce the row to 4 aliens, lower HUD complexity,
  split the field into bands, or opt into `strategy flicker`.
```

The build report also renders a scanline resource timeline showing TIA objects, register writes, cycles consumed, and headroom. Warnings are emitted for tight-but-valid code, e.g. below 8 cycles of headroom per line.

## 6. Compiler architecture

The implementation language for the compiler, CLI, emulator adapters, ROM-analysis tools, and browser-editor backend is TypeScript running on Node.js. The generated game runtime remains 6502 assembly/ROM code; Node.js is never part of the shipped game.

```text
.p1 source + assets
        ↓
Parser → typed game IR → logical scene/layout IR
        ↓                         ↓
   semantic diagnostics     resource planner / kernel selector
        ↓                         ↓
        └────────── cycle-aware TIA schedule IR
                                ↓
                    6502 assembly generation
                                ↓
                  assembler + ROM packer + symbol map
                                ↓
             game.bin, game.sym, game.lst, build-report.html
```

The compiler must use a deterministic, checked-in assembler toolchain or an internal assembler. Generated assembly is a first-class debugging artifact, but authors are not expected to edit it. Each diagnostic links the source construct to the affected schedule/assembly region.

Compilation phases:

1. Parse and format source; validate asset dimensions and names.
2. Type-check game rules; calculate RAM and ROM use.
3. Construct a logical scene graph and collision requirements.
4. Select or honor a rendering strategy for every band and actor group.
5. Solve horizontal timing, object reuse, and cycle budgets; reject unschedulable visible lines.
6. Generate 6502/TIA/RIOT code from tested kernel templates plus generated game logic.
7. Assemble, determine mapper metadata, verify vectors/ROM size, and generate report artifacts.
8. Optionally run the ROM in Stella in headless or debugger-assisted smoke tests.

### 6.1 The planner is a template catalog, not a solver

Phase 5 above reads like a search problem, and it must not be implemented as one. A
heuristic scheduler that explores arrangements until a timeout is a determinism hazard:
AGENTS.md requires that the same source and tool version produce equivalent output, and a
solver that runs out of budget on a slower machine produces a different ROM — or none.

The planner is therefore a **catalog of measured kernel templates plus a selector**. Each
template declares, as data:

- its **applicability conditions** — how many movable objects it renders, whether the
  playfield is static within the band, the maximum sprite height, which strategies it
  supports;
- its **costs** — cycles per line, and the scanlines it charges at band entry and exit
  (for example `3n` for a transition repositioning *n* objects, per §4.4);
- the **register writes it emits, with each write's deadline**, so the schedule is
  checkable rather than asserted.

Selection matches band declarations against those conditions in a fixed, documented order
and reports the chosen template with its costs. When nothing matches, the compiler emits a
diagnostic naming what would have to change — as in the `E230` example in §5.2 — rather
than degrading silently.

Two consequences worth stating. First, a template's declared costs are *measured*, not
derived: every cost in the catalog traces to a fixture that isolates the mechanism, which
is the discipline `examples/tank-arena/reference/NOTES.md` records the reasons for.
Second, adding a genre means adding a catalog entry, not changing the compiler. That is a
falsifiable claim, and the examples in §9 are how it gets tested.

### 6.2 RAM budget

The 6532 provides 128 bytes, and the stack lives in the same 128 bytes, growing down from
`$FF`. The RAM accounting in phase 2 must therefore reserve a documented stack allowance
and allocate variables below it; without that reservation the first sufficiently deep call
chain silently corrupts game state. The reservation is part of the build report, and
exceeding the remaining space is a compile-time error like any other budget overrun.

## 7. Command-line interface

```text
p1 new canyon-run --template river-runner
p1 build                         # outputs build/canyon-run.bin
p1 check --report                # no ROM required; includes feasibility report
p1 run                           # builds then opens configured emulator
p1 test                          # executes deterministic frame/input tests
p1 fmt [paths]
p1 inspect build/canyon-run.bin  # mapper, symbols, ROM profile
p1 import-rom path/to/game.bin --assist llm --output recovered-game
```

`p1 run` selects Stella from `P1_EMULATOR` or the platform configuration. It must accept an explicit emulator executable so no user-specific installation path is assumed.

**Implemented today:** `p1 check`, `p1 fmt`, and `p1 build`, with or without `--static`.

```text
p1 build [--static] <path> [-o build/<name>.bin]
```

`p1 build` lowers the rules: the ROM reads the joysticks, moves, collides and scores.
`--static` renders the scene's initial state and nothing else: no input, no collisions, no
scoring. It came first, and was **required** while it was the only mode, because a build flag
that defaults to the only mode implemented silently becomes the default forever. It stays
reachable by name: `static-build.test.ts` holds it to golden frame 0. Either way the command
prints the line ledger and the vertical-blank budget alongside the byte count — a build that
emits a ROM without saying how it spent 192 scanlines gives nobody anything to check it against.

Each command takes only its own flags (`fmt --check`; `build --static`, `-o`, `--output`) and
refuses another's with exit 2 rather than ignoring it: `check <path> -o x` used to exit 0
having written nothing, and `build --check` built. A bare `--` is refused too, as an unknown
option: no path a project uses starts with `-`, so there is nothing for it to protect.

`scripts/stella.sh` builds and opens the result, honouring `P1_EMULATOR`.

### 7.1 Score display (early kernel)

Score is a first-class display primitive, not a collection of ordinary actors. v0.1 ships a compact, low-resource `score` kernel that renders fixed-width BCD scores, at most two to a band, using player graphics and timing-compatible digit data. It reserves a documented scanline/cycle budget and exposes the trade-off in the report.

*A sketch of where the language is going, not what `p1 check` reads today: `top_center`, `style bcd` and `value` are not forms it has; today a score reads `score NAME at (X, Y) [digits N] [start N] color C`. Every actor and score still carries its `color`, which the parser requires (`E116`).*

```p1
score at top_center style bcd digits 4 value score color hud
score opponent_score at top_right style bcd digits 2 value opponent_score color hud
```

A score may sit in any band, not only the first: a band holds at most two scores (they take
the player objects, `E501`), and a later score band pays a band transition like any other
band, positioning its scores at their declared x. Every score's digit pointer is rebuilt each
frame in vertical blank, 24 cycles a score; past two, that block needs a line of its own,
which the compiler inserts and charges (§13, "`E704` is retired").

The initial kernel favors stable timing and minimal RAM/ROM over arbitrary fonts or per-digit colors. Complex HUDs, labels, and animated scoreboards remain later kernels. This makes score display practical in the first `tank-arena` example without silently consuming the actors needed by gameplay.

> **Open: `digits 4` is more expensive than this section implies.**
>
> A score band uses the player objects, and there are only two — so the digits and the
> gameplay actors contend for the same hardware, and the band is reused vertically with a
> boundary cost (§4.4).
>
> `NUSIZ` copies cannot supply extra digit columns. Copies share graphics: three copies of
> P0 draw the *same* digit three times, so no arrangement of copies renders "35". A
> multi-digit score requires rewriting `GRP0` mid-line between copies at precise cycle
> offsets — a materially different kernel from the single-digit case, with its own budget.
>
> The reference kernel therefore ships **one digit per side**, and that was a measurement,
> not a simplification. The `digits 4` and `digits 2` syntax above is retained as intent,
> but its cost is unspecified until the mid-line-rewrite kernel is built and measured.
> Committing to the syntax before then risks promising a primitive the machine will not
> deliver at the implied price.

## 8. Reverse-engineering assistant

The import feature is an **analysis and proposal** tool, not an authoritative decompiler. It is available as both a CLI command (`p1 import-rom --assist llm`) and an agent skill (`reverse-engineer-2600-to-player1dsl`) under `.agents/skills/`. The skill contract is an evidence bundle in and a constrained proposal out, which is not specific to any one assistant, so the skill lives in a vendor-neutral location with thin per-vendor pointers. The first release deliberately proves the skill-assisted path; deterministic extraction is a supporting evidence service, not a claim that every ROM can be reconstructed automatically.

Input may be a user-owned ROM, source tree, disassembly, gameplay recording, screenshots, or a combination. The work is divided into independently useful stages:

1. **Evidence capture (deterministic):** fingerprint the ROM, detect the mapper, disassemble it, and record emulator traces—frame boundaries, TIA writes, input reads, collision reads, audio writes, and RAM changes.
2. **Known-pattern catalog (deterministic):** compare traces to documented kernel signatures: standard frame timing, score kernels, playfield updates, NUSIZ copies, object repositioning, and common multiplex patterns. Each match links to evidence and a documented pattern, never an asserted game meaning.
3. **Skill-assisted interpretation (first deliverable):** the skill accepts the evidence bundle plus optional user-provided screenshots, gameplay notes, source/disassembly, and design references. It proposes Player1DSL scenes, actors, assets, and rules with `observed` / `inferred` / `unknown` labels.
4. **Author review and replay:** generate `recovered.p1`, a `recovery-report.md`, source-to-address annotations, confidence levels, and a comparison harness. The author confirms or edits every inferred semantic name/rule.
5. **CLI supplement (later hardening):** `p1 import-rom` automates stages 1–2 and invokes the same constrained proposal schema. It grows incrementally as the pattern catalog proves reliable across permitted fixtures.

The report must classify every output item as `observed`, `inferred`, or `unknown`, preserve addresses and traces, name the matched pattern where applicable, and identify behavior that the DSL cannot yet express. The command must show a rights notice: use only code and assets the author is entitled to analyze; do not publish a recovered version of a third-party game without permission.

## 9. Examples and templates

The repository supplies original, pedagogical examples—not recreated commercial games:

| Template | Demonstrates | Classic design lineage |
|---|---|---|
| `paddle-duel` | two paddles, ball, scoring, collisions | Pong / Video Olympics |
| `tank-arena` | two players, projectiles, mirrored arena, compact score kernel | Combat |
| `brick-breaker` | playfield bricks, ball physics, HUD | Breakout / Super Breakout |
| `space-swarm` | copies/multiplexing, rows, shots | Space Invaders-like fixed shooter |
| `frog-crossing` | lane bands, a `lanes` block, one player object reused for all traffic, hops, lives and a game over | Freeway-like crossing game |
| `river-runner` | scrolling playfield/kernel, fuel and hazards | River Raid-like scrolling game |
| `rope-run` | room scenes, object scheduling, terrain | Pitfall-like platform exploration |

Every example has a short design note that explains its physical constraints, selected rendering plan, build command, controls, and at least one deliberate compiler diagnostic to teach authors what to change.

## 10. Repository structure

Entries marked **(exists)** are present today; the rest are planned. Keeping the two
apart matters because this section is what someone navigates the tree by, and an
aspirational layout presented as fact wastes their time.

```text
player1dsl/
├── README.md                     # (exists) quick start, install, one-minute example
├── AGENTS.md                     # (exists) contributor guidance and conventions
├── LICENSE                       # (exists) GNU AGPL, version 3 or later
├── GAMES-EXCEPTION.md            # (exists) games made with it belong to their authors
├── CONTRIBUTING.md               # (exists) the way in for contributors
├── package.json                  # (exists) npm workspaces; Node 22.12+
├── tsconfig.base.json            # (exists)
├── biome.json                    # (exists) lint and format
├── .gitattributes                # (exists) LF normalisation; binary goldens
├── .githooks/pre-commit          # (exists) artifacts, file size, lint, typecheck
├── docs/
│   ├── SPEC.md                   # (exists) this language/compiler specification
│   ├── spec-review-0.1.md        # (exists) review of this document
│   ├── roadmap.md                # (exists) three-step foundation plan
│   ├── running-in-stella.md      # (exists) building and running ROMs
│   ├── testing.md                # (exists) test inventory, disciplines, CI wiring
│   ├── genre-survey.md           # (exists) kernel shapes real 2600 games need
│   ├── next-session.md           # (exists) continuation prompt
│   ├── session-logs/             # (exists) one log per working day, YYYY-MM-DD.md
│   ├── superpowers/plans/        # (exists) detailed implementation plans
│   ├── language-reference.md     # grammar, standard library, diagnostics
│   ├── rendering-model.md        # TIA model and scheduling strategies
│   ├── compiler-design.md        # IRs, templates, mapper support
│   ├── reverse-engineering.md    # import workflow, evidence, legal/ethical use
│   └── tutorials/
├── examples/
│   ├── tank-arena/
│   │   ├── tank-arena.p1         # (exists) the source the compiler must reproduce
│   │   └── reference/            # (exists) hand-written kernel, build and run scripts,
│   │                             #          NOTES.md of measured hardware costs
│   ├── paddle-duel/
│   ├── brick-breaker/
│   ├── space-swarm/
│   ├── frog-crossing/
│   │   ├── frog-crossing.p1      # (exists) the lane-crossing design's example, with three lives
│   │   ├── README.md             # (exists) its design note
│   │   └── reference/            # (exists) hand-written lane kernels, with and without a HUD
│   ├── river-runner/
│   └── rope-run/
├── packages/
│   ├── emulator/                 # (exists) 6507 + TIA + RIOT, frame timing, TIA tracing
│   ├── assembler/                # (exists) 6502 assembler, byte parity with DASM
│   ├── cli/                      # (exists) p1 check, p1 fmt, p1 build [--static]
│   ├── parser/                   # (exists) lexer, parser, formatter, AST, diagnostics
│   ├── compiler/                 # (exists) checker, game IR, RAM allocator, layout IR,
│   │                             #          line ledger, rule lowering, build
│   ├── runtime/                  # (exists) kernel template catalog, selector, emitter,
│   │                             #          frame driver -- everything MEASURED lives here
│   ├── playtest/                 # (exists) plays a compiled ROM against an independent
│   │                             #          interpretation of its .p1, every frame
│   ├── rom-analysis/             # disassembly, tracing, evidence extraction
│   ├── llm-assist/               # bounded prompts/schemas for recovery proposals
│   └── vscode/                   # syntax, diagnostics, template commands
├── editor/                       # browser-based beginner editor (post-v0.1)
│   ├── app/                      # project, scene, sprite, and score views
│   └── preview/                  # compiler-backed live preview and report integration
├── kernels/
│   ├── include/                  # (exists) vcs.h: the single TIA/RIOT register map,
│   │                             #          consumed by kernels, emulator and assembler
│   ├── native/
│   ├── multiplex/
│   ├── score/
│   └── scroll/
├── tests/
│   ├── fixtures/
│   │   └── timing/               # (exists) diagnostic ROMs isolating one mechanism each
│   ├── unit/
│   ├── integration/
│   ├── goldens/                  # committed: ROM hashes, traces, reports (§11.1),
│   │                             #            plus the input scripts that drive them
│   └── emulator/
├── tools/
│   └── build-asm.sh              # (exists) assemble any .asm against kernels/include
├── .github/workflows/
│   └── ci.yml                    # (exists) lint, typecheck, tests, plus DASM byte parity
└── .agents/skills/
    └── reviewing-player1dsl-changes/   # (exists) review guidance, hardware invariants
```

Unit and integration tests currently live beside their package as
`packages/*/test/`, which is where the toolchain expects them; `tests/` holds fixtures
and goldens that are shared across packages rather than owned by one.

Skills live under `.agents/skills/` rather than a vendor-specific directory. The
reverse-engineering skill described in §8 defines an evidence bundle in and a constrained
proposal out; nothing about that contract is tied to one assistant, so the neutral
location is the correct home and per-vendor pointers can be thin.

## 11. Quality gates

A build is successful only when parsing/type checks pass, every visible scanline has a valid schedule, RAM/ROM limits fit the selected cartridge profile, reset/interrupt vectors are valid, and the ROM loads in automated Stella smoke testing. A `--strict` build promotes tight timing, fallback rendering, unused hardware collision opportunities, and unknown import inferences to errors.

Regression tests compare deterministic frame captures and selected TIA-write traces, not only ROM byte output. This catches visible timing regressions even when a compiler refactor changes generated code shape.

### 11.1 What a golden stores, and how equivalence is judged

Goldens live in `tests/goldens/` and are **committed deliberately**, which makes them the
one exception to AGENTS.md's rule against committing generated artifacts. The split:

- **ROM bytes are stored as SHA-256 manifests**, not binaries. A ROM diff is unreadable
  anyway, so storing the bytes costs repository size on every regeneration and buys
  nothing a hash does not.
- **Human-readable artifacts are stored whole** — TIA-write traces, listings, reports.
  These are the ones that diff usefully, and a golden whose failure says only *that*
  something changed rather than *what* is worth much less than one that shows the line.

`.gitignore` carries explicit negation rules for these paths. This is not incidental
tidiness: the ignore patterns for build output (`*.bin`, `*.trace`, `*.frame.json`) would
otherwise swallow every golden silently, so a test would appear to pass against a file
that was never committed.

**Equivalence is judged on the trace, not on the bytes.** Two ROMs are equivalent when,
driven by the same committed input script, they produce the same sequence of TIA writes, in
the same order. `WSYNC` is not part of it: it is never recorded, because the frame's structure
(its length and region split, which are compared) already says where every line ends. The input is
compared too: each frame's sticks, switches and fire buttons must be the same, because a press that
does nothing leaves no write to show it was missing. For each write that is recorded:

- **the register** must be the same;
- **the value** must be the same where the hardware reads one. `RESP0`, `RESP1`, `RESM0`,
  `RESM1`, `RESBL`, `HMOVE`, `HMCLR`, `CXCLR` and `RSYNC` act on being written and ignore the
  data, so what is recorded for them is only what A, X or Y was left holding, and it is not
  compared. `RESMP0` and `RESMP1` are not strobes: their D1 is read;
- **the scanline** must be the same from line 40 on, the visible region and overscan. Above it,
  in vertical sync and blank, no write's line is compared, only its place in the order, because
  rules there branch and a compiler is free to lay them out differently;
- **the beam position** is held only for some registers:
  - the five strobes that place an object must land on the same pixel. One limitation: a
    strobe in horizontal blank is recorded as pixel -1, so two such strobes compare equal
    whatever their clocks. Whether the hardware places their object identically is not
    checked here;
  - `HMOVE` and `RSYNC` must land in horizontal blank;
  - `PF0`, `PF1`, `PF2`, `GRP0`, `GRP1` and `ENABL`, written in the visible region, must
    land before their deadline: the pixel at which the beam first reads them, fixed for
    the playfield and at the object's position for the others (`readDeadline`);
  - **no other write has a deadline**. A `COLUxx`, `ENAM0` or `ENAM1` write is held to its
    line and nothing finer, so one that lands late, after the beam has drawn part of the
    line with the old value, still compares equal. A defect of that kind has to be caught
    by a picture or a focused test.

The clock itself is recorded for diffing but not asserted for any other write, because
clock position is a function of instruction cycle counts, and demanding exact clocks would
forbid the compiler from ever choosing a different-but-correct instruction sequence. That
is the freedom §6.1's catalog exists to preserve; the deadline is the part that determines
what appears on screen.

Input scripts are committed alongside their goldens and must exercise the rules they
claim to cover. A script that idles produces a green golden proving little, so scripts
drive boundary conditions — clamping at limits, collisions, and any edge-detected state —
deliberately.

## 12. Proposed delivery phases

1. **Foundation / proof game:** parser, formatter, 4 KiB NTSC ROM, native player/missile/ball/playfield rendering, joystick, sound, compact BCD score kernel, Stella run/test, and `tank-arena`. This lists the phase contents, not their order: `docs/roadmap.md` sequences them deliberately, building the hand-written reference kernel and the emulator *before* the parser, because the parser's shape depends on what the kernels need and not the reverse.
2. **Productive games:** scenes/bands, collision model, 8 KiB F8, feasibility and cycle reports, `paddle-duel` and `brick-breaker`.
3. **Signature capability:** copies, controlled multiplexing, kernel templates, resource timeline, `space-swarm` and `frog-crossing`.
4. **Skill-assisted recovery proof:** first recover one of our own `tank-arena` ROM builds, where canonical DSL and trace expectations are known; then repeat with a user-supplied open-source/homebrew ROM with published source. Build the CLI on the same evidence/proposal contract.
5. **Visual beginner editor:** a browser-based, compiler-backed scene/art/score editor with live feasibility preview. The text DSL remains the canonical source format.
6. **Advanced kernels:** scrolling/room templates, PAL/PAL60, advanced examples, hardware test guidance.

[The five-genres design](superpowers/specs/2026-12-19-five-genres-design.md) has a different order
for the example games, with `frog-crossing` and `space-swarm` before `brick-breaker`, and five
checks for when a genre works. On 2026-12-19 the user approved the four checks; simulated players as the fifth check; genres 3 to 5 in the order lane crossing, fixed shooter, brick breaker; and building them the same way as before: a separate builder for each, an independent review of each pull request, and a merge only on green CI. So for the example games
that order replaces the one above. `frog-crossing` passes all five checks since 2027-01-01.

## 13. Confirmed implementation decisions

### Diagnostic code ranges

This spec previously defined only `E230`, in the §5.2 example. The ranges below were assigned
as each layer acquired diagnostics, and are recorded here so the next layer does not collide
with an existing one.

| Range | Layer | Examples |
|---|---|---|
| `E0xx` | lexer | indentation, unterminated constructs, `E005` a number over 9,007,199,254,740,991, past which two numbers can read as one |
| `E1xx` | parser | unexpected token, repeated attribute, `E102` something other than a number where one goes, a `$` with no digits after it included, `E215` a sprite more than 8 pixels wide (the checker gives it for a narrower one), `E116` a playfield, actor or score with no `color`, `E136` a `touches` edge that is not `top`, `bottom`, `left` or `right`, `E137` something other than a `lane` line or the crosser in a `lanes` block (a playfield there included), `E138` a lane line that does not read `lane [NAME] [height N] color C [with ART at X color C moving left\|right speed N [copies N close\|medium\|wide]]`, `E139` a malformed `lives` line, `lives NAME -= 1`, `when NAME run out:` or `game over color C until joystickN fires`, `E140` a malformed `sound` or line of one, `play NAME` or `when NAME hops:`, a sound or `hops` rule with nothing in it, a line of a sound indented further than the one above it, or a `sound` written in a rule, `E141` a kind of sound that is not `tone`, `low tone`, `buzz`, `noise` or `engine` |
| `E2xx` | checker | undefined name, type mismatch, `E219` movement bounded by (or `touches` the edges of) a band the actor does not live in, `E220` a block size the hardware cannot draw (width not 1, 2, 4 or 8; height not 1–192), `E221` negation of a state that is not `int8`, `E222` `moves by velocity` on an actor that declares none, `E223` a `hits` rule between actors of two bands, which never meet, `E224` `mode asymmetric`, not supported yet, `E230` band feasibility. Lanes (§4.4): `E231` a band beside a `lanes` block other than one band of scores above it (a band below, a second band, a band holding an actor or playfield) or a second `lanes` block, `E232` a `lanes` block with no crosser or with two, `E233` traffic in the crosser's starting lane or in the top lane, `E234` a traffic speed that is not 1, 2 or 3, `E235` a block as crosser or as traffic, `E236` an older form on a crosser (`moves`, `touches`, `velocity`) or a rule that writes the crosser's x, lane or held flag, or a car's x, `E237` `copies` other than 2 or 3, or `copies 3 wide`, `E238` `traffic` as an actor's or crosser's name, `E239` no lane or `lanes` block by that name, or a lanes form in a scene without one, `E240` `returns to` a lane other than the crosser's starting lane, `E241` a lanes form on the wrong subject (only the crosser hops, reaches, returns and hits traffic, as `CROSSER hits traffic`; only `traffic` moves by its own speed), `E242` two lanes with one name. Lives (§4.3, §4.4): `E243` a `start` outside 1 to 3 with an icon or 1 to 9 without, `E244` an icon that is no sprite, not 8 wide, over 8 rows, with nothing drawn in it, or whose last copy passes the right edge, `E245` an icon in a scene with no `lanes` block, or not the second item of its band, `E246` a `-=` other than `lives NAME -= 1` in a `when` rule, or a `+=` or `=` on lives, `E247` lives with no `run out` rule, or the rule with nothing that takes them, `E248` a second counter of lives or a second `run out` rule, `E249` `game over` outside a `run out` rule, or inside one: no game over, a second, a `play` after it, or anything that is neither, `E250` lives and a score with one name, `E251` lives outside the scene's first band, `E252` a `game over` colour that looks the same as the scene's background or as a score in the lives' band, `E253` lives in a band with no height. Sound (§4.3, §4.5): `E254` a pitch, volume, number of frames or channel out of range, `E255` a `to` or `fading` that can do nothing, `E256` two sounds on one channel in one rule, `E257` more than 240 frames of sound, `E258` `play` with a name that is no sound, `E259` a sound nothing plays, `E260` two sounds with one name, `E261` `play` in `every frame`, `E262` a `hops` rule when nothing in `every frame` makes the crosser hop, `E263` a second `hops` rule, `E264` anything but `play` in one. A `hops` rule about anything but the crosser is `E239`, `E241` or `E204`, as a `reaches` rule is |
| `E3xx` | RAM allocator | out of zero page, stack reservation exceeded |
| `E4xx` | CLI | ambiguous project path |
| `E5xx` | layout and ledger | `E501` too few movable objects, `E502` two remainder bands, `E503` frame does not sum to 192, `E504` no lines left for the remainder band, `E505` unaccounted exit lines, `E506` glyphs in one band disagree about their top line (for lives, `p1 check` says so too), `E507` more than one playfield in a scene, `E508` a block with no TIA object to draw it: a second block in one band, `E509` a block that disagrees with the playfield or another block on state the ball shares and the scene writes once (`COLUPF` colour, `CTRLPF` width), `E510` an authored x past 149, which the positioning routine cannot place in the lines it is charged for (at 150 it spends a third and the frame is 263 lines), `E511` a band holding both scores and actors, or lives and a playfield, which no kernel draws together, `E512` an object too tall for the ball kernel's 256-entry table (its height plus the loop's lines exceeds 256), `E513` an actor whose authored y, or height, its band cannot draw whole, or lives whose y it cannot, `E514` a `hits` rule whose two TIA objects can touch in another band, `E515` more lanes than fit: lanes without a height whose equal share is shorter than their art plus its blank row (the message gives the lines left, the lanes, the share and the share needed; it points at the `lanes` line, since no one lane is at fault), `E516` art that is not shorter than its lane, for a lane with a `height` ("sprite \"car\" is 9 rows, and lane 7 is 9 lines; art must be shorter than its lane"), `E517` a lanes block whose art does not fit on one 256-byte page (which also bounds every lane at 128 lines). `E518` is retired: it refused a lanes block with no band of scores above it until phase C2 drew one (2026-12-21), and is not reused. `E519` a game too big for the cartridge, with by how many bytes: see below. Beside lanes, `E502` is also a band with no `height`: the lanes already take the lines it would leave |
| `E6xx` | catalog and selector | `E601` no template applies, `E602` unmeasured copy strategy, `E610`–`E613` catalog validation |
| `E7xx` | rule lowering and the cycle budget | `E701` unlowered movement speed, `E702` a control that is not a joystick (for a move, a hop or a game over, the last raised by the checker), `E703` a collision pair the TIA has no latch for, `E705` rules exceed a region's scanlines, `E706` one rule runs longer than a scanline between WSYNCs, `E707` a velocity component that is not ±1, `E708` a rule form not lowered in its context. `E704` is **retired, not free**: see below |

`E5xx` and `E6xx` are split because they fail for different reasons and send the reader to
different places: an `E5xx` means the scene does not fit, and an `E6xx` means the catalog has
nothing that can draw it — one is fixed by editing the `.p1`, the other by measuring a kernel
and adding an entry.

`E707` is raised by the checker, where the span is, but belongs to `E7xx` because the limit
is a lowering one: it mirrors `E701`. A step larger than one needs a clamp that cannot
overshoot the bound, and nothing has measured one. It applies wherever a component is set
(declared, assigned or added to), and it refuses 0 as well as ±2, because the lowering
branches on the sign and steps by one either way.

`E508` and `E708` mark where the compiler stops, and both narrow rather than retire as it
grows. Rally's phase A added forms that parse and check before anything draws or lowers them.
Without these codes, the layout would have bound a block to a player object, and the
lowering would have dropped the rest without a word.
`E508` refused every block until rally's phase C bound the first block in each band to the
ball. It now refuses a second block in one band, until missiles are emitted. `E708` refuses each rule form that a context
has no code for: the axis adverbs, a move by velocity, assignment and edge events until rally
phase D, and, after phase D, a `move` inside a `when` rule or a score added in `every frame`,
both of which were silently dropped before, and a `+=` on state that is not a one-digit
score, which was lowered as a score add (`tank0.x += 1` on a hit sent the tank to x = 0).

Lane crossing's phase A adds a third such code and widens the second. `E515` refused every
`lanes` block at the top of `layout()`, the path both `p1 check` and `p1 build` take, as `E508`
refused every block before rally's phase C. Phase C narrowed it to more lanes than fit, raised
by the ledger with the line count in the message, and `p1 check` and `p1 build --static` now
accept the design's example. The order the lanes refusals are raised in is fixed: `layout()`
raises `E502`, the ledger `E503`, `E504` and `E515`, and `checkLayout` `E516` and
`E517` together. Until phase D, `E708` refused `traffic moves`, `hops` and `returns` in every
context, and any `reaches` rule. Phase D (2026-12-21) lowers them and narrows `E708` to what
nothing lowers: a lanes form in a game with no lanes block, `hops` or `traffic moves` in a `when`
rule, `returns` in `every frame`, and a second `hops` or `traffic moves` rule (§4.4). `E702`
also covers a hop on a control that is not a joystick.
The checker raises `E231` to `E242` before either, and the playtester throws for the three new
rule kinds until phase F.

Lives and game over's phase 2 (2026-12-31) used `E708` once more: `build()` refused any game with
lives until phase 3 lowered them (2027-01-01). What is left is for a game IR made by hand: lives with
no `run out` rule, a `run out` rule with no lives, and a life taken from anything else or in
`every frame`. Their other refusals are raised where the source line is known, by `p1 check` as well
as `p1 build`.

Sound's phase 1 (2027-01-01) used `E708` the same way, until phase 2 lowered it on the same day. What is left is
for a game IR made by hand, full or `--static`: a play of no sound, or in `every frame`; a sound that nothing
plays; and a `hops` rule with no hop. The checker refuses each (`E258`, `E259`, `E261`, `E262`).

`E519` (2027-01-01) refuses a game whose code and art do not fit in the 4,092 bytes a 4 KiB
cartridge has beside its reset vectors, full or `--static`. The size is the assembled program's own,
measured by the assembler, and the message gives how many bytes too big it is at any size. Until then a
game 1 to 4 bytes over was built with those bytes lost under the vectors, and a bigger one stopped on an
error with no code. Every `sprite` is put in the ROM whether or not anything draws it, so `E519` points at
the first one nothing draws and the hint names them. When every sprite is drawn it points at the
`cartridge` line, and the hint offers only what can help that game: beside a ball, each sprite takes
256 bytes whatever its height and a byte a row more, so there it says first to share sprites, and to shorten
only tall ones. Shortening a sound is offered too, at 3 bytes a frame, in a build that plays any and while one of them
has a frame to spare.
`p1 check` raises it too: it makes the full build to learn the size, and writes nothing. So it also refuses
a game that fits only with `--static`.
It still does not report the other refusals only `p1 build` makes, such as `E701` and `E705`, and a game
with one of those is not measured until that is fixed.

`E704` ("rules exceed vertical blank's cycles") was deleted on 2026-12-14 because no scene can
reach it, and the code is not to be reused. `E705` holds positioning and rule lines to at most
36 of vertical blank's 37, so the region always has at least one line's 76 cycles more than
the rules' lines; `E706` holds every rule fragment to 76 cycles. A cycle overrun therefore
needs more than 76 cycles of code with no WSYNC of its own, and the only such code is the
glyph-pointer block at 24 cycles a score. The compiler **lines** that block: it inserts a
WSYNC wherever the next score's pointer code, or the code after the block, would carry a line
past 76 cycles, re-reads every line the block touches to prove each fits, and counts the
inserted lines under `E705` with positioning and the rules. With K such lines, `E705` leaves
`available` at least `76 * (L + K + 1)`, and the block spends at most `76 * (K + 1)` of it.
The compiler still reports vertical blank's cycles spent; it no longer gates on them.

The hazard a third score raised was **per line**, not per region, and was measured: the
block shares a line with the first positioning call, and before the lining three or four
scores ran that line to 88–117 cycles and produced a 263-line frame while a region-wide sum
reported thousands of cycles free (`docs/session-logs/2026-12-14.md`). One or two scores fit
on the shared line, so the lining inserts nothing for them and their output is unchanged.

Overscan has the same hazard on its first line, which already holds the kernel's code after its
last `WSYNC` and the `VBLANK` write: 5 to 16 cycles, depending on how the picture ends. The
compiler reads that code from what it emitted and costs it with the first `hits` rule. If the two
are over 76 cycles it puts a `WSYNC` between them and counts that line under `E705`, which holds
overscan to 29 such lines of its 30. The choice is made from the worst case when compiling, so a
frame's length never depends on a contact. Before 2026-12-31 nothing costed the two together, and
rally with six more assignments in its first `hits` rule ran 263 lines on each contact.

Vertical blank opens the same way (2027-01-01). The end of the `VSYNC` loop and the write that ends it,
9 cycles charged as 11, share a line with whatever comes first: the lanes' clean-up, the first rule or
the glyph pointers. The compiler costs the two together and spends a line when they do not fit, under
`E705`, which holds vertical blank to 36 charged lines of its 37. No game an author could write before
that date overran: the longest first rule left 2 cycles. So no committed game changed, but another game
whose first rule is long can now take one line more, because the charge is a rule's worst case and not
what it runs. It is still 262 lines, unless it already used all 36 lines: then it is now refused (`E705`),
and fewer actions in its first rule give the line back.

The reset turns `VBLANK` on once it has cleared the TIA, and ends on a `WSYNC` (2027-01-01). So the first whole
frame after power-on is like the rest, 262 lines split 3/37/192/30. Before that its blank lines were shown, and
it was 263 lines when the set-up code happened to end a few cycles before the end of a line. The reset's own
lines belong to the power-on frame, which is as long as the set-up needs and is charged to no region.

A game with a `run out` rule has two arms in each region, one for play and one for while it is over, and
a test of `gameOver` before them. The arm that is short is padded with `WSYNC`s, so both take the same
lines whatever happens. An arm whose first line does not fit beside the opening and the test takes the
extra line inside itself, so the test never causes a refusal. The `run out` rule's own check is one line
of overscan, and the HUD's background and icon copies are set on one line after the rules
(`FRAME-4`), from the state they left.

### Decisions

- The compiler and development tools are TypeScript/Node.js; generated games are 6502/TIA ROMs.
- v0.1 targets 4 KiB NTSC ROMs. F8 and PAL/PAL60 follow after the foundation is proven.
- The first end-to-end example is `tank-arena`, including a compact BCD score display.
- The text DSL is the canonical format. A browser-based visual editor follows the compiler and examples.
- ROM recovery ships as both an agent skill and a CLI supplement. Validation begins with our own example ROM, then an open-source/homebrew ROM with published source.

## References

- [Stella Programmer’s Guide](https://www.atariage.com/2600/programming/2600_101/docs/stella.html) — TIA objects, timing model, and display constraints.
- [Stella emulator documentation](https://stella-emu.github.io/docs/index.html) — emulator operation, ROM formats, and command-line support.
- [Online Tutorials](https://www.randomterrain.com/atari-2600-memories.html )