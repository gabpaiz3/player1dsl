# Contributing to Player1DSL

Thank you for looking. This page is the way in. It leads to the documents that hold the detail, and does not repeat
them.

## Set up

You need Node.js 22.12 or later.

```bash
npm ci
git config core.hooksPath .githooks
npm run check      # lint, types and every test, as CI runs them
```

[Running a game in Stella](docs/running-in-stella.md) says how to look at one. DASM is not needed: CI compares every ROM
with it.

## What to read

| Before you | Read |
|---|---|
| change anything | [The rules](.claude/rules/player1dsl.md): what must stay true. Each has an id, such as FRAME-1, to cite. Where they say "the user", they mean the maintainer, `gabpaiz3` |
| start work | [AGENTS.md](AGENTS.md): how work is done here, by people and by agents |
| add or change a test | [docs/testing.md](docs/testing.md) |
| touch the language | [docs/SPEC.md](docs/SPEC.md), and [how the language changes](docs/language-changes.md) |

## Proposing a change to the language

Open an issue before you write code. It is much cheaper to change an idea than a compiler. Say:

1. **What an author cannot do today**, or finds awkward, with the game that shows it.
2. **The form you propose**, in a short `.p1` example, beside the forms that exist. LANG-7 asks for one way to say one
   thing: does an existing word already mean this?
3. **What it costs** the console in lines, cycles, memory and ROM, as far as you know. Say which numbers you measured.
4. **What is refused**, and what the message tells the author to write instead.
5. **Which games it changes.** Changing or removing a form means rewriting every shipped game, and each of them has to
   play as it did (LANG-6).

Nothing is built before the maintainer has agreed to the design.

## Sending a pull request

- One subject to a branch, never directly on `main`. Fill in the template, the changes to existing tests above all.
- A bug fix comes with a test that fails without it.
- Every frame stays 262 lines, and a ROM that you did not mean to change stays the same byte for byte. CI checks
  the ROMs.
- Say what you did not test. Nobody minds a gap that is named.
- Ask first about a new dependency, a looser limit, or a refusal you want to remove.
- Never add a commercial game's ROM, art, layout or name, or a disassembly of one (ORIG-1, ORIG-2).
- Help from an AI tool is welcome. You answer for the result as for your own: read it, run it, and say in the pull
  request that you used one.

Every pull request is reviewed by someone who did not write it. A change to existing tests gets a second reader, who
checks that each one still catches the fault it was written for.

## The terms of a contribution

Player1DSL is free, and nobody is paid for it. You keep the copyright on what you write. By sending it you offer it
under the terms of the project: the [GNU AGPL, version 3 or later](LICENSE), with the
[permission for games](GAMES-EXCEPTION.md).

Sign off each commit, with `git commit -s`. That adds a `Signed-off-by` line with your name and email address, and
says that you have the right to send the work, as the
[Developer Certificate of Origin](https://developercertificate.org/) puts it. Work that belongs to your employer, or that you
copied from somewhere with other terms, needs their permission first. The line is public for good, so you may prefer
the `noreply` address that GitHub gives you.
