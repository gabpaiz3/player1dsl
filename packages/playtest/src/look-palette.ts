/**
 * What the TIA's 128 colours look like.
 *
 * MEASURED: read off Stella 7.0c's window showing `tests/fixtures/tia/colour-card.asm`, one colour a
 * line, on 2027-01-01, with `-palette standard` and every other colour setting as Stella has it
 * with no settings of its own. Its three video drivers gave the same colours to the last bit.
 *
 * So it is how one emulator draws NTSC, and not how a television does: the signal has no exact
 * red, green and blue, and two sets do not agree. What was checked against Stella is that a
 * register's value finds its own colour. That these are the right 128 was not, and comparing them
 * with Stella again would only compare Stella with itself.
 */
const SHADES: readonly string[] = [
  '000000 3f3f3e 646463 848483 a2a2a1 babab9 d2d2d1 eaeae9', // $00
  '3d3d00 5e5e0a 7b7b15 999920 b4b42a cdcd34 e6e63e fdfd48', // $10
  '712300 863d0b 995718 ad6f26 bd8632 cd9b3e dcb049 eac254', // $20
  '861500 9a2f0e ae481e c0612f d1773e e08d4d efa25b fdb568', // $30
  '8a0000 9e1312 b12827 c23d3c d25150 e26463 ef7574 fd8685', // $40
  '790058 8d126e a02784 b13b98 c04eaa d061bc dd71cc ea82dc', // $50
  '450078 5d128f 7227a4 883bb9 9b4eca ae61dc bf71ec d082fb', // $60
  '0e0085 291399 4328ad 5d3dbf 7451d0 8b64df a175ee b586fb', // $70
  '00008a 12139d 2428b0 373dc1 4951d1 5a64e0 6a75ee 7986fb', // $80
  '00157d 123193 244ca7 3767bb 4980cc 5a97dd 6aaeed 79c2fb', // $90
  '002758 124574 24628d 377ea7 4997be 5ab0d4 6ac7e8 79ddfb', // $A0
  '003526 125742 24765d 379576 49b18e 5acca5 6ae5bb 79fdcf', // $B0
  '003900 135b12 287927 3d973c 51b350 64cd63 75e674 86fd85', // $C0
  '0e3200 2b5411 477323 639336 7db048 95cb59 ade569 c2fd78', // $D0
  '272e00 454e0f 626b21 7e8833 97a343 b0bc53 c7d462 ddea70', // $E0
  '3d2300 5e420d 7b5f1d 997b2d b4963b cdaf4a e6c757 fddd64', // $F0
];

/** Red, green and blue for a colour register's value, less the bit that is not connected: value / 2. */
export const STELLA_NTSC: readonly (readonly [number, number, number])[] = SHADES.flatMap((row) =>
  row.split(' ').map((colour) => {
    const [red = 0, green = 0, blue = 0] = Buffer.from(colour, 'hex');
    return [red, green, blue] as const;
  }),
);
