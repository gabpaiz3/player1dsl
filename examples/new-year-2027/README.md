# Happy New Year 2027

Fireworks over a city skyline, with HAPPY NEW YEAR 2027 in scrolling rainbow letters. It is a
demo, not a game, and it is written by hand in 6502 assembly: the Player1DSL compiler is not
involved.

## Build and run

```bash
sh tools/build-asm.sh examples/new-year-2027/new-year-2027.asm   # needs DASM; writes build/reference/new-year-2027.bin
```

Open the ROM in Stella. It runs by itself, with sound. Hold the joystick button (Space, in
Stella's defaults) for a finale: rockets launch with no pause between them.

## What the hardware allows

- **Two fireworks at a time.** Each is one of the TIA's two player objects, drawn four times as
  wide, so a burst is 8 pixels across and 16 rows tall, in one colour.
- **The text is playfield.** The playfield is 20 blocks wide and normally repeats on the right
  half. Here its three registers are written twice on every line, so the halves differ and the
  words can use all 40.
