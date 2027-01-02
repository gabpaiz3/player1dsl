# Player1DSL rules

These hold for every change. A design says when a piece of work is finished; these say what must stay
true. `AGENTS.md` says how to work, and `docs/testing.md` how to test. Cite the id in reviews, and in
the name of any new test that proves one.

*(CI)* means a check fails when the rule is broken. Every other rule depends on review.

## The frame

- **FRAME-1** Every frame is 262 lines: 3 sync, 37 blank, 192 picture, 30 overscan. That holds whatever
  the player does, and on the frames that start, end or restart a game. Only the power-on frame is
  exempt. A hand-written demo may split its lines differently, but not their total.
- **FRAME-2** Every cycle is charged, by reading the code that is emitted. Nothing is estimated, assumed
  to be zero or written down a second time. This includes code that shares a line with something else.
- **FRAME-3** A game that might not fit is refused. It is never built with a warning.
- **FRAME-4** The picture reads the game's state only after every rule that runs before it. Anything
  drawn from state set earlier is one frame behind.

## The language

- **LANG-1** Nothing is dropped silently. Every line the compiler accepts has its effect in the ROM, or is
  refused. This covers combinations of forms too, not only each form alone.
- **LANG-2** A refusal has a code, points at the author's line, and says what to write instead.
  Every way out that a new or changed hint offers is one that can work in that game, and a test follows it.
- **LANG-3** The `.p1` text is the only source of a game. Any editor reads and writes that file, and
  `p1 fmt` never changes what it means.
- **LANG-4** Every form has a cost known when the game is compiled. No unbounded loops, no recursion, and
  no way to drop into assembly.
- **LANG-5** What the hardware cannot do is said, not hidden. Flicker, sharing a sprite and lower
  resolution happen only when the author asks, and `p1 check` reports them.
- **LANG-6** A form keeps its meaning until the user agrees to change it. Changing one is welcome when building a
  game shows a better form, even if shipped games have to be rewritten for it. **Discuss it with the user
  first**: what is wrong today, the old and the new form side by side, and every game and document it touches.
  Then, in one change:
  - every shipped game and example is rewritten, and plays as it did. Its ROM stays the same, or the pull request
    shows that the game does: the playtester, the simulated players, and a look in Stella;
  - the old spelling is refused, with the new one in the hint. It never gets another meaning without a word.

  `docs/language-changes.md` says which changes need this, and when the language gets versions.
- **LANG-7** One way to say it. One meaning has one spelling, and the same idea uses the same word everywhere.
  Every word does something, and no word is asked for that can have only one answer. A new form is set beside the
  ones that exist, and compared with them, before its design is approved.

## The ROM

- **ROM-1** The same source and the same compiler give the same bytes. *(CI)*
- **ROM-2** A change not meant to alter a game leaves its ROM identical. Every changed line of
  `tests/goldens/roms.sha256` is explained in the pull request. *(CI finds the change; review reads the reason)*
- **ROM-3** DASM and our assembler build identical ROMs. *(CI)*

## Evidence

- **TRUTH-1** A number is *measured*, *derived* or a *spike*, and says which. When a measurement disagrees
  with a prediction, both are recorded.
- **TRUTH-2** Nothing is tuned until the answer looks right: not the emulator, the playtester or a constant.
  When two sources disagree, find out which is wrong.
- **TRUTH-3** Hardware the emulator does not model stops with an error. It never returns a value that looks
  reasonable.
- **TRUTH-4** The playtester is written from the spec and the designs, by someone who has not read the
  lowering it checks, and it never imports that code. *(CI checks the imports)*
- **TRUTH-5** A checker is not trusted until it has been seen to fail on the fault it is for, in a scene
  where that fault can happen. *(the disciplines in `docs/testing.md`)*
- **TRUTH-6** "It works in Stella" says who looked and what they tried. What nobody tried is listed.
- **TRUTH-7** The pass mark is set before the answer is seen. Simulated players, their settings and the verdict
  rules are pushed before their first run on a shipped game, or on one that shares most of its layout. What is
  changed after that run is listed, with the results from before and after.

## The spec

- **SPEC-1** What the language does is in `docs/SPEC.md` in the change that makes it true. A form that is not
  built is marked as a sketch.
- **SPEC-2** A choice the approved design left open is written down as one, and the user is told about any
  that changes what an author can write or a player sees.

## Games and other people's work

- **ORIG-1** Art, layouts and names are our own. No commercial game is recreated or named in an example.
- **ORIG-2** No ROM, disassembly or artwork from anyone else enters the repository, and neither does any
  built ROM.
- **ORIG-3** What ROM recovery finds is a proposal, labelled `observed`, `inferred` or `unknown`.

## The repository is public

- **PUB-1** No secrets, email addresses or personal folders in files, commits or pull requests. A commit's
  author, co-author and sign-off lines are the exception.
- **PUB-2** Downloads and GitHub Actions are pinned, and a downloaded tool's checksum is verified.

## Stop and ask the user first

- Anything outside 4 KiB NTSC with joysticks: PAL, bankswitching, paddles.
- A change to how a shipped example plays, or to a form an author already uses (LANG-6).
- A departure from an approved design, or a design that cannot be built as written.
- A looser limit, a removed refusal, or a weaker or deleted test.
- A new dependency, or any change to the repository's settings on GitHub.

## Known gaps

Remove a line when it is fixed. Do not add to them.

- LANG-2: refusals raised after checking, for rules and budgets (most of E701 to E708), point at no line.
- TRUTH-3: the emulator reads paddles as 0 instead of refusing.
- PUB-1: twelve committed files name a personal folder, mostly as default tool paths in `tools/` and `scripts/`.
