# Player1DSL

Player1DSL is a readable, text-first language and compiler for building original Atari 2600-style games. It compiles `.p1` source into NTSC ROMs playable in Stella and compatible emulators, while explaining the real hardware constraints behind each visual design.

Three games build today, all 4 KiB NTSC with one-digit scores: `tank-arena`, two joystick tanks in a walled arena; [`rally`](examples/rally/README.md), two paddles and a puck; and [`frog-crossing`](examples/frog-crossing/README.md), a frog with three lives hopping across eight lanes of traffic.

## Why Player1DSL?

The Atari 2600 has two player graphics objects, two missiles, one ball, and a playfield—not a modern sprite engine or framebuffer. Player1DSL lets authors express logical actors and scenes, then chooses a valid TIA rendering strategy or reports why a design exceeds timing, object, RAM, or ROM limits.

That includes strategies such as player copies, multiplexing, specialized kernels, playfield conversion, and opt-in flicker. Not all of these are built yet: see Status.

## Status

The compiler works for a small subset of the language: one scene of stacked bands, two sprite actors in a band, plus a solid ball if the band has no walls, joystick movement at speed 1, collisions, edge events, one-digit scores, a `lanes` block of wrapping traffic crossed by hops, lives with a game over that a fire button restarts, and short sounds described in words. Projectiles, any other use of a button, timers and multiple scenes are refused with a diagnostic. See [the draft specification](docs/SPEC.md) for the language this is growing into, and [the roadmap](docs/roadmap.md) for what is done.

Some layouts the examples do not use built with no diagnostic and came out wrong. Each one known is now fixed or refused, and they are [listed here](docs/superpowers/specs/2026-12-19-five-genres-design.md#where-the-compiler-stops-today). There may be others.

## Build a game

Needs Node.js 22.12 or later.

```bash
npm install
npx tsx packages/cli/src/main.ts check examples/rally    # RAM, scanlines, which object draws what
npx tsx packages/cli/src/main.ts build examples/rally    # writes build/rally.bin
```

Open the `.bin` in [Stella](docs/running-in-stella.md) or another emulator. `p1 new` and `p1 run` are planned.

## Scope of the first release

- TypeScript/Node.js compiler and CLI that generate 6502/TIA ROM code.
- 4 KiB NTSC target, initially.
- Text DSL as the canonical project format.
- Stella build/run/test integration.
- A low-resource BCD score kernel.
- `tank-arena` as the first executable example.
- An evidence-based ROM recovery workflow: a Codex skill first, then a matching CLI command.

A browser-based beginner editor follows once the textual compiler and examples are proven.

## Development

`npm run check` lints, typechecks and runs every test. `npm run playtest` plays the example games against an independent reading of their source. `npm run look` saves pictures of a game, for an agent that tests it by looking ([guide](docs/tester-agent.md)). Before changing architecture or adding dependencies, review [docs/SPEC.md](docs/SPEC.md) and [AGENTS.md](AGENTS.md).

After cloning, enable the repository's git hooks:

```bash
git config core.hooksPath .githooks
```

This is per-clone: `core.hooksPath` is stored in `.git/config`, which is not tracked.

## License

License selection is pending. Do not add third-party ROMs, commercial game assets, or recovered source to this repository without explicit permission.
