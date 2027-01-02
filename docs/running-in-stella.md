# Running Player1DSL ROMs in Stella

Applies to any ROM this project builds. The steps below use the hand-written
`tank-arena` reference kernel. To build a `.p1` game and open it instead, use
`sh scripts/stella.sh examples/rally`, or `sh scripts/stella.sh examples/frog-crossing`.

All key mappings and options below were read from Stella 7.0c's own bundled
documentation at `C:\Users\gabpa\tools\stella\Stella-7.0c\docs\index.html`, not
recalled.

## Build and run

One command — builds, then launches:

```bash
sh examples/tank-arena/reference/run.sh
```

Or the two steps separately:

```bash
sh examples/tank-arena/reference/build.sh
"C:/Users/gabpa/tools/stella/Stella-7.0c/Stella.exe" build/reference/tank-arena.bin
```

`run.sh` honours `P1_EMULATOR`, per SPEC.md §7, so no installation path is
assumed:

```bash
P1_EMULATOR="/c/path/to/Stella.exe" sh examples/tank-arena/reference/run.sh
```

`build.sh` honours `DASM` the same way. It fails loudly if the ROM is not
exactly 4096 bytes.

## What you should see right now

A white mirrored arena outline, a red tank at roughly x=40, a blue tank at
roughly x=110.

Two score digits sit above the arena. The joysticks move the tanks: the arrow keys
move red, and Stella's default keys for the second joystick (Y, H, G, J) move blue.

## The measurement that matters

Press **Alt + L**. Stella overlays three lines of white text in the **top-left
corner** of the picture. You do not count anything — Stella computes the
scanline total and prints it:

```
262 / 60.0Hz => NTSC*
60.0fps @ 100% speed
4K* (4K)
```

Read the **first number on the first line**. That is the scanline count for the
current frame.

| Line | Meaning |
|---|---|
| `262 / 60.0Hz => NTSC*` | scanline count, derived framerate, detected display format |
| `60.0fps @ 100% speed` | actual emulation speed |
| `4K* (4K)` | detected bankswitch type and ROM size |

The `*` means the value was auto-detected rather than forced.

**What we need: `262`, and steady.** Watch it for a few seconds — if the number
flickers between values (261/263), the frame timing is inconsistent, which is
the failure this measurement exists to catch. A second clue costs nothing: an
inconsistent scanline count makes the picture visibly *roll* vertically, so a
rock-steady image is weak evidence the count is stable even before you read it.

`4K` on the third line should also match our 4 KiB unbanked target.

Record the reading in `examples/tank-arena/reference/NOTES.md`.

If reading the overlay is awkward, just screenshot the window with it showing —
the three lines are legible in any capture.

## Controls

Default key mappings for the two 2600 controller ports:

| 2600 function | Left controller (player 0) | Right controller (player 1) |
|---|---|---|
| Up | Up arrow, Keypad 8 | Y |
| Down | Down arrow, Keypad 2 | H |
| Left | Left arrow, Keypad 4 | G |
| Right | Right arrow, Keypad 6 | J |
| Fire | Left Control, Space, Keypad 5 | F |

Console switches (Reset, Select, and the difficulty and colour switches) are on
the F-keys; Stella's in-app help lists them.

## Touchscreen as a joystick

**Not natively.** Stella's documentation contains zero occurrences of "touch",
and the 2600 digital joystick is driven by keys or an SDL gamepad only.

The mouse path exists but does not help here. Stella's `-usemouse
<always|analog|never>` option is described in its docs as being for
"analog-type devices (paddles, trackball, etc.)". Touch input on Windows arrives
as synthesized mouse events, so it can reach that analog path — but a 4-way
digital joystick is not an analog device, and `tank-arena` is a joystick game.

Three things that do work, best first:

1. **Windows on-screen keyboard.** `osk.exe`, or the tablet touch keyboard from
   the taskbar. It sends real key events, so tapping its arrow keys and Space is
   indistinguishable from a physical keyboard as far as Stella is concerned.
   This is the direct answer to touch control, and it needs nothing installed.
2. **A gamepad.** Stella auto-detects SDL game controllers over USB or
   Bluetooth, and this is much the nicest way to play a two-player game like
   `tank-arena` — one pad per port.
3. **A touch-to-key mapping utility.** Third-party software that overlays
   on-screen buttons and emits keystrokes. Works, but it is another dependency
   for something the on-screen keyboard already covers.

Worth noting for later: if this project ever wants genuine touch control, the
right place is the browser-based editor in SPEC.md §12 phase 5, where a web
build can map touch directly to the emulated port — not Stella.

## Useful Stella options

| Option | Effect |
|---|---|
| `-fullscreen 0` | force windowed |
| `-debug` | start in the debugger |
| `-usemouse never` | stop the mouse being claimed as a controller |

Stella persists settings between runs, so anything changed in its UI sticks. **So does every option on
the command line**, until it is given again or changed in the UI. `-basedir <folder>` keeps them in a
folder of their own.

## Opening it without taking the keyboard

`scripts/stella-shot.ps1` takes a still without disturbing whoever is using the computer. To do the
same by hand, set this in PowerShell before starting Stella:

```powershell
$env:SDL_WINDOW_NO_ACTIVATION_WHEN_SHOWN = "1"
```

Measured on 2027-01-01 with Stella 7.0c, looking ten times a second at which window was active: Stella in
17 of 20 looks without it, and in 0 of 158 with it, over three games. Stella ignores a request to start hidden, and one to
open off the screen, and saves the position it was given. The script sends it behind the other windows instead.

## If it looks wrong

- **Scanline count is not 262** → the `TIM64T` constants in `tank-arena.asm`.
  Adjust by one and re-measure; see `NOTES.md`.
- **Tanks are not near x=40 and x=110** → suspect the addressing mode in
  `PosObjectX` first. The canonical routine is sometimes written `sta.wx HMP0,x`
  (absolute,X, 5 cycles) where plain `sta HMP0,x` assembles to zero-page,X
  (4 cycles). One cycle is three colour clocks of beam travel.
- **A black bar down the left edge** → an HMOVE strobed on a line that draws
  something at its left. HMOVE extends that line's horizontal blank by 8 pixels;
  the comb cannot be suppressed, only placed. Strobe it in vertical blank, or, at
  a band boundary, on a line that is still black, as `tank-arena.asm` does after
  repositioning the tanks below the HUD.
