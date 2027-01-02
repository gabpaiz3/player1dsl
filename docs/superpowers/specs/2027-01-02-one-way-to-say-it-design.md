# One way to say it — six changes to the language

**Status: approved by the user on 2027-01-02**, with the rule LANG-7. Not built yet. It is built after sound is in the
three games and before the shooter's compiler work, as one change under LANG-6.

Today's compiler already accepts the new wording of 1, 4 and 6, and builds the same ROM from it (*measured* at
`2f9296d`, mostly on `tank-arena`). It refuses the new wording of 2 and 3. None of the six says anything new
about a game, so **all three games must keep their ROMs byte for byte**: a different one means a mistake
(ROM-2).

| # | Today | From now on | Why |
|---|---|---|---|
| 1 | `actor tank0 uses tank at (40, 120) color red controls joystick1` | without `controls joystick1` | It has no effect. With `controls joystick2` and a rule that says `joystick1`, the ROM is the same (LANG-1) |
| 2 | `tank0 moves with joystick1 speed 1 within field`; the same for `moves vertically`, `moves by velocity`, `traffic moves` and `hops` | without `within NAME` | Any other name is refused, so it can only have one answer |
| 3 | `frog returns to start` | `frog returns` | The same: any lane but the one it starts in is refused (`E240`) |
| 4 | `score p0 += 1`, `p0.score += 1` and `p0_score += 1`; the same for lives; `puck.x` and `puck_x` | `score p0 += 1`, `lives frogs -= 1`, `puck.x` | Three spellings of one thing |
| 5 | `lives frogs at (92, 2) start 3 icon frog color green` | `... start 3 uses frog color green` | Actors already say `uses` for "drawn with this sprite" |
| 6 | `playfield border thickness 8, mode reflect, color walls` | without the commas | They are optional today, and no other line has them |

## What stays the same

- `raiders lose one` and `lives ships -= 1` are two ideas. One changes a number, the other removes the raider that was hit.
- `target ntsc` and `cartridge 4k` have one answer today, and will have more.
- `lane color asphalt with car at 20 ...`: `with` says what drives in the lane, not how it is drawn.

## How it is built

- **Each old spelling is refused at its own place, with the new one in the hint** (LANG-2), worked out from the author's
  own line, so that it can be copied. A name in a hint is the one the author wrote, never the internal one.
- Words that are no longer part of the language stay usable as names.
- `p1 fmt` cannot rewrite an old file, because the parser refuses it. There are no games outside this repository, so the
  hints are enough.
- The three games, their twins, every fixture, the README, `docs/SPEC.md`, the designs that are not built yet, and the
  code blocks in tests change in the same pull request. Session logs and the designs of what is built stay as they were
  written.
- **The sketches in SPEC 4.2 to 4.4** of forms that were never built are replaced by forms that are.
- The state's own names (`p0_score`, `puck_x`) stay as they are in the game IR, RAM and reports.
- Existing tests change their source text only. Each refusal above has a test, and an independent auditor checks the
  rest: a test that fed an old form to reach something else must still reach it.
