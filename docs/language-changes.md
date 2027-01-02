# Changing the language

How the `.p1` language changes, and when it gets versions. The user approved this on 2027-01-02. The rule itself is
LANG-6 in [`.claude/rules/player1dsl.md`](../.claude/rules/player1dsl.md).

## Four kinds of change

| Kind | Example | What it needs |
|---|---|---|
| The same words, drawn better or faster | A trick that frees scanlines | No change to the language. Each ROM that changes is explained (ROM-2) |
| New words | Sound, lives, a swarm | An approved design. Games that do not use them keep their ROMs |
| Refusing what was silently wrong | A `color` written twice | Nothing more. The game never did what its author wrote (LANG-1) |
| Changing or removing words | A better way to write a rule | A discussion with the user first, and every shipped game rewritten in the same change (LANG-6) |

Prefer them in that order. A change of the fourth kind has to be worth rewriting every game for.

## One language, no versions yet

Today there is one language, and it improves in place. Every `.p1` game is in this repository, so all of them can be
rewritten in one change. Two versions would mean two sets of rules in the compiler, the playtester and the tests.

**It is called 1.0 once all five genres work.** Before that, anything may change under LANG-6.

## When a version is needed

A new version is discussed when any of these is true:

1. Other people have games that we cannot rewrite.
2. Old text would still compile, and mean something else. Nothing would warn its author.
3. An old form cannot be rewritten by a tool.

Then a file says its version on its first line, such as `language 2`. The compiler reads the newest version only, and
says how to bring an older file up to date. `p1 fmt` does the rewriting, and checks its own result as it does now.
None of this is built.
