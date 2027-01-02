# Lane crossing, phase G: the golden and a one-player simulation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `examples/frog-crossing` has a recorded golden, and a simulated player answers the fifth check for it.

**Architecture:** Two branches that share no source file. G1 makes `npm run golden` keep a second compiler-made trace beside rally's. G2 gives `npm run simulate` a kind of player for one-player lanes games, beside the two-seat one.

**Tech Stack:** TypeScript, vitest, our emulator, Stella 7.0c for the review.

**Spec:** `docs/superpowers/specs/2026-12-19-lane-crossing-design.md` ("When it counts as working"), `docs/superpowers/specs/2026-12-31-lives-and-game-over-design.md`, `docs/SPEC.md` 4.3, 4.4 and 11.1, and `docs/testing.md`, "Goldens".

## Global Constraints

- No ROM changes: `tests/goldens/roms.sha256`, `rally.trace` and `tank-arena.trace` stay byte-identical (ROM-2).
- Both branches start from a `main` that has PR 74, which changes every ROM.
- `packages/playtest` imports nothing of the lowering (TRUTH-4).
- The design's words for the fifth check, which the user approved on 2026-12-20: "a better simulated player completes a larger share of its attempts, and one who never moves scores nothing. An attempt ends in a crossing or a squash. They are counted from the rules firing and not from the display, which wraps at ten."
- Nothing is tuned until the answer looks right (TRUTH-2). **The player and the verdict rules are committed before the first run on the example**, and every later change to either is listed with its reason. A bad result is a finding to report, not a fault to fix.
- No change to how the example plays. If the result asks for one, that is the user's to decide.

## Review Focus

- **A golden script that ends early.** A hop that meets a car one frame sooner than its author thought plays a different game, and a green golden would not say so. G1's coverage test reads each claim from the frames.
- **A button dropped from the trace.** The restart depends on fire, and `tools/golden.ts` leaving buttons out of a frame line was noted as untested. G1 tests it.
- **A skill setting that changes nothing.** Cars keep one speed, so a car seen late and carried forward is exactly where it is now, and a delay used that way costs a player nothing. G2 shows that delay and error each matter alone.
- **One game counted many times.** Every game starts with the same traffic, so a player with no luck in it plays one identical game for each seed. G2 starts each game at its own moment.
- **Players who cannot be told apart.** The same skill under two names passes only as often as luck allows.

---

### Task G1: The golden (branch `lane-crossing-g-golden`)

**Files:**
- Create: `tests/goldens/frog-crossing.input.json`, `tests/goldens/frog-crossing.trace`, `packages/emulator/test/support/frog-golden.ts`, `packages/emulator/test/frog-golden.test.ts`, `packages/emulator/test/frog-golden-coverage.test.ts`
- Modify: `tools/golden.ts`, `tools/gen-golden.ts`, `packages/emulator/test/golden-generator.test.ts`, `docs/testing.md` ("Goldens" and the inventory), `docs/SPEC.md` 11.1 only if it says there are two

**Interfaces:**
- `npm run golden` writes tank-arena's and **checks** rally's and frog-crossing's. `--record-frog-crossing` replaces the third, under the rules `--record-rally` has: its gate runs first, and new frames say NOT YET REVIEWED until `--stella-review "who, when, what"`. One recording flag a run: both together is refused.
- `playRally` uses `expandScript`, which throws on a fire button. The shared path uses `expandInputs` and gives the whole input to `toGoldenFrame`, as tank-arena's does.
- What the two compiler-made goldens share moves into one place, by parameter and not by copy. Rally's messages, header and behaviour stay as they are, and its existing tests are not edited, except where a signature has to change. List each.
- The gate for frog-crossing: `frog-crossing-behaviour`, `lives-game`, `lanes-reference`, `frog-golden-coverage`, `power-on-frame`, `playtest-lives-frog-soak`.

- [ ] **Step 1: The script**, no more than about 400 frames, which reaches each of these. Work out the frames by reading the trace, and give each phase a note.
  - A hop in each of the four directions, and one refused at each of: the left edge, the right edge and the start lane.
  - Up held for many frames, hopping once; a diagonal, where up wins.
  - Two crossings or more. All three squashes, one of them with up held through it.
  - Joystick 2 and its button used in play and in the game over, doing nothing. Fire in play, doing nothing.
  - Fire held through the last squash and on, doing nothing; let go; the stick moved in all directions during the game over; then pressed.
  - After the restart, at least one crossing and one squash.
- [ ] **Step 2: Write the failing coverage test**, one case for each item above, read from the drawn frames and never from the notes or from RAM. Use `shownLives`. Each case fails on a script without its item: show that by editing the script in the test.
- [ ] **Step 3: Write the failing golden test:** the frames and inputs are the committed script's, buttons included, and today's ROM matches every frame. Known-positives on a patched emitted source, each named with its first differing frame: a car one pixel off, a life not taken, the bar's colour, one frog too many, a restart that leaves a car.
- [ ] **Step 4: Generalise the generator, then record.** Every refusal tested for rally is tested for frog-crossing. A frame line written without its button turns a test red, and so does a button changed in the committed trace, through `parseGolden` and `compareGolden`.
- [ ] **Step 5:** `git add --dry-run` shows the trace is not ignored. Full suite, lint, typecheck, `rom-manifest`. Commit, push, open the pull request.
- [ ] **Step 6 (coordinator): Stella.** Look at the ROM the trace was made from. The user played the ROM from before PR 74, so that is not a review of this one. Then run the recording again with `--stella-review` and the truth about who looked at what.

### Task G2: The one-player simulation (branch `lane-crossing-g-simulate`)

**Files:**
- Create: `packages/playtest/src/simulate-lanes.ts` (the player and its games), `packages/playtest/test/playtest-simulate-lanes.test.ts`
- Modify: `simulate-cli.ts`, `simulate-cores.ts`, `simulate.ts` only where sharing needs it, `packages/playtest/README.md`, `docs/testing.md`

**Interfaces:**
- `npm run simulate -- examples/frog-crossing/frog-crossing.p1`, with `--seed` and `--games`. Exit codes as today: 0 yes to all, 1 no to any, 2 cannot ask, 3 not enough data. The same seed gives the same output on any number of cores.
- For a rally game, the output and exit code stay byte for byte what they are.
- It plays any game with a `lanes` block, one crosser, lives taken by a `hits` rule about that crosser and the traffic, and a `reaches goal` rule that adds to a score. Anything else is refused with the reason, in the author's words.

**The player.** It knows the lanes and each car's width, speed, way and copies, as a person would after watching. It reads each car's place from RAM, and its own lane and column. It never reads the held or contact flag.

- **Error.** On arriving in a lane, it draws one amount from `-error` to `error` for that lane and one for each lane beside it, in pixels, and misjudges that lane's cars by it until it hops. It does not draw again while it waits: that would measure the drawing, since a lucky draw always comes.
- **Delay.** When it decides to hop, the stick moves late, by a number of frames drawn from 0 to `delay` for that hop. It does not allow for this, and does not change its mind in between. So fast traffic punishes a slow player more.
- **Pause.** It cannot decide again sooner than `pause` frames after its last hop, and the stick is centred in between.
- **The choice**, each frame it may decide, the first of these that holds: up, if it judges the lane above clear of it for the next `pause` frames; stay, if it judges its own lane clear for as long; down, then left, then right, if clear in the same way; stay. The goal and the start lane are always clear.

How the delay is spent, and `pause`, are **new guesses, written down with their reasons before the first run.** `SKILLS` keeps its delays and errors as they are, and each skill has the same `pause`.

**A game** runs from power-on to its game over, or to a limit of frames, and is one block. It never restarts. Before its first hop the player waits a number of frames drawn from 0 to 159 from the game's seed: every car is back where it began after 160, so each game meets the traffic at its own moment. The share is all crossings over all attempts, summed over the games: a mean of each game's share would weigh short, unlucky games too much. A crossing is the goal rule firing and a squash is the `hits` rule firing, each seen from the state between two frames. An attempt still open at the limit does not count.

**The questions and their verdicts**, fixed here:

| Question | PASS | FAIL | Otherwise |
|---|---|---|---|
| Does one who never moves score nothing? | No crossing in 60 seconds of play | Any crossing | |
| Does the better player get across more often? Strong against beginner | The whole 95% interval of strong's share less beginner's is above 0 | It is not, and the interval's top is below 0.10 | NOT ENOUGH DATA |

- The PASS is the approved sentence and no more: "a larger share". The size is printed beside it, so that a small difference is not read as a large one. The 0.10 only says when a run was long enough to call the difference missing.
- The average player's share is printed between the two and judged by nothing.
- The interval of the difference comes from blocks, like `estimate`, and is never narrower than separate attempts would give. Fewer than `LEAST_BLOCKS` or `LEAST_POINTS` in either group judges nothing. Hold it to simulated streaky games whose true difference is known: it contains it about 95 times in 100.
- **Choose the number of games** by resampling a pilot on a road written for it, with other speeds, directions, copies and order. No committed road will do: `frog-lives`, `frog-lives-digit`, the surface fixture and `max-art` have all eight of the example's traffic lanes, and the reference, `uneven`, `no-hud`, `hits-only` and `one-score` have seven of them. (*Review:* the first version of this plan sent the builder to the reference road.) Say what difference the default detects four times in five.
- Also print, and judge nothing by it: attempts a game, attempts left open at the limit and seconds an attempt, because a player who hardly hops would look skilled; and for each lane and each skill, times entered and squashes there. A lane that nobody gets through is the design's open risk about wide traffic.

- [ ] **Step 1: Write the failing tests.**
  - The counts, with the digit going from 9 to 0 and on the frame that ends the game.
  - Delay alone matters: with the same error, 0 frames against 24 plays differently and worse. Error alone matters in the same way.
  - An error holds until the next hop. `pause` holds, and the stick is always let go before the next hop.
  - Two games with different seeds start at different moments, for a player with no error and no delay too.
  - The same result every time, and in other processes.
  - The refusals: rally's players on a lanes game, `tank-arena`, a lanes game without lives.
- [ ] **Step 2: Known verdicts on real ROMs.** Write what each should say before running it: the same skill under both names does not pass on a fixed seed, and over many resampled runs passes about 1 time in 40; on a road with a lane nobody can cross, skill does not pass; a road with no traffic at all, which compiles, does not pass either, or is refused if the rules above refuse it: say which; a player with no delay and no error beats one that ignores the traffic.
- [ ] **Step 3: Implement** until they pass. Commit the player, `pause`, the default number of games and the verdict rules. **This commit comes before any run on the example, or on a road that shares most of its lanes.**
- [ ] **Step 4: Run it on the example**, seeds 1 and 2 at the default length. Record both, whatever they say, with the lane table, in the README and the pull request.
- [ ] **Step 5:** CI plays a few short games only. Full suite, lint, typecheck. Commit, push, open the pull request.

### Task G3: Close the phase (coordinator)

- [ ] The lane-crossing design's phase table, `docs/roadmap.md`, `docs/next-session.md`, SPEC 12 and the session log say what is done.
- [ ] The five-genres design says which of the five checks `frog-crossing` passes, each with its evidence, and which it does not.

## Left out, and why

- **The digit going from 9 to 0 in the golden.** Ten crossings on one script would be long, and T5 and the playtester cover it.
- **A golden of the `--static` build.** It has no rules, and the lane kernel that draws it is held to the hand-written reference.
- **Checking check 4 again.** `npm run variants` already plays edited lanes games. G3 only reports it.
