# Contributor guidance

## Product boundaries

- Player1DSL compiles readable `.p1` game projects into real Atari 2600 ROMs; it is not a modern graphics engine that merely imitates the console.
- The initial target is 4 KiB NTSC. Do not add PAL/PAL60, bankswitching, or controller profiles outside the approved milestone without updating the specification and tests.
- Text DSL is canonical. The browser editor must consume and produce the same project format rather than define a second representation.
- Preserve the distinction between a logical actor and a physical TIA object. Any rendering fallback must be explicit in reports and never silently introduce flicker.

## Source of truth

- Read [`.claude/rules/player1dsl.md`](.claude/rules/player1dsl.md) before any change. It lists what must
  stay true, each with an id to cite in reviews, and what needs the user's approval first.
- Read `docs/SPEC.md` before architecture, language, compiler, renderer, or recovery-workflow changes.
- Keep `README.md` concise and user-oriented. Put technical design details in `docs/`.
- When a decision changes, update the specification in the same change.
- Check a plan's facts before anyone builds from it. Its author opens each file, number and example
  that it names. On 2027-01-01 a plan called a practice road different from the game's, and the two
  shared seven of eight traffic lanes.

## Engineering expectations

- Use TypeScript/Node.js for host tooling. Generated game code must remain assembler/ROM code compatible with the selected Atari 2600 target.
- Make compilation deterministic: the same source and tool version must produce equivalent ROM, report, and diagnostic output.
- Treat cycle budgets, scanline schedules, RAM, ROM size, and mapper constraints as compile-time validation—not best-effort runtime behavior.
- Add a focused test for every compiler bug and use deterministic emulator screenshots or TIA-write traces for rendering regressions.
- **Read [`docs/testing.md`](docs/testing.md) before adding a test.** It carries the test
  inventory, the toolchain, and the disciplines this project learned the hard way -- prove
  a detector can fail before trusting that it passed, watch the test go red by deleting
  the code it covers, and assert that extracted data was actually found before comparing
  against it. A test that cannot fail has slipped through twice.
- Do not commit build output: generated ROMs, coverage output, dependency directories, secrets, or local emulator configuration.
- Goldens are the deliberate exception and *are* checked in, under `tests/goldens/`. ROM bytes are stored as SHA-256 manifests rather than binaries; human-readable artifacts (TIA-write traces, listings, reports) are stored whole, because those are the ones that diff usefully when a test fails. `.gitignore` carries negation rules for them — an ignored golden is silently swallowed instead of committed, which is the worst failure mode a golden has.

## ROM analysis and LLM assistance

- Recovery output is a proposal, not authoritative source. Preserve raw evidence and label conclusions as `observed`, `inferred`, or `unknown`.
- Do not claim semantic certainty from a trace alone. Link pattern matches to their evidence.
- Only analyze ROMs, source, artwork, and recordings that the user is entitled to provide or use. Never add third-party ROMs or recovered commercial assets to the repository.

## Branches and pull requests

- Work on a branch, never directly on `main`. Open a pull request when the work is
  ready, even when the intent is to merge it straight away: the PR is the durable
  record of what changed and why, and a merge commit alone does not carry the diff
  view, the checks, or the discussion.
- CI runs on **every branch push**, not only on pull requests, so a broken build
  surfaces while the branch is still in progress rather than at review time. Do not
  wait for a PR to get a signal.
- Merge only once CI is green on the branch head that is actually being merged.
- A fix made after a review is checked too, by the reviewer or by someone else who did not write
  it, before the merge. If it changes an existing test, the test auditor sees it as well.
- Large work splits into one branch per plan rather than one branch per step, so each
  merge stays reviewable and the bisect surface stays small.

## Session logs

- Keep one log per working day at `docs/session-logs/YYYY-MM-DD.md`. Start a new file
  for each new date rather than appending to yesterday's.
- Record decisions and their rationale, findings that change the specification, and
  the state left at the end. Do not restate what the diff already shows.
- Where a measurement contradicted a derivation, record both. That contrast is the
  evidence base for treating cycle costs as measured rather than assumed.

## Testing

See [`docs/testing.md`](docs/testing.md) for the full guidelines: what exists, how to run
it, the golden policy, and how results surface in CI.

- Never skip, focus or delete a test to get a green run. Lint refuses `.skip` and `.only`.
- Every pull request lists its **Changes to existing tests**, or says "none". A non-empty list
  gets an independent test audit beside the review: each changed test must still fail on the
  bug it guards. See discipline 8 in `docs/testing.md`.

## Before completing a change

- Run the smallest relevant formatter, typecheck, unit tests, and emulator/integration checks that exist.
- Report any test not run and why.
- Keep unrelated worktree changes intact.
