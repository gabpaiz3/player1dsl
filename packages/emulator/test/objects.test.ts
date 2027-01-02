import { BALL_POSITIONING_OFFSET, POSITIONING_OFFSET } from '@player1dsl/runtime';
import { describe, expect, it } from 'vitest';
import { Objects, Present } from '../src/index.ts';

/** The pixels at which an object is present, as an array of indices. */
function pixels(objects: Objects, bit: number): number[] {
  const on: number[] = [];
  for (let x = 0; x < 160; x += 1) {
    if ((objects.presenceAt(x) & bit) !== 0) on.push(x);
  }
  return on;
}

describe('player position', () => {
  // A RESPx strobe in the VISIBLE region puts the object's first pixel a fixed
  // delay after the beam. The delay is a PARAMETER measured by
  // tests/fixtures/tia/, not a constant this test is entitled to invent -- it
  // asserts the arithmetic around the parameter, and the fixtures assert the
  // parameter.
  it('places a player relative to the beam at the strobe', () => {
    const o = new Objects();
    o.grp0 = 0xff;
    o.strobe('p0', 68 + 20); // visible pixel 20
    expect(pixels(o, Present.P0)[0]).toBe(20 + Objects.PLAYER_STROBE_DELAY);
  });

  it('parks a player at the left edge when strobed inside horizontal blank', () => {
    const o = new Objects();
    o.grp0 = 0xff;
    o.strobe('p0', 10);
    expect(pixels(o, Present.P0)[0]).toBe(Objects.PLAYER_HBLANK_POSITION);
  });

  it('draws only the bits the graphics byte sets', () => {
    const o = new Objects();
    o.grp0 = 0b10000001;
    o.strobe('p0', 68);
    const start = Objects.PLAYER_STROBE_DELAY;
    expect(pixels(o, Present.P0)).toEqual([start, start + 7]);
  });

  it('mirrors the graphics byte when REFP is set', () => {
    const o = new Objects();
    o.grp0 = 0b11000000;
    o.refp0 = 0x08;
    o.strobe('p0', 68);
    const start = Objects.PLAYER_STROBE_DELAY;
    expect(pixels(o, Present.P0)).toEqual([start + 6, start + 7]);
  });

  it('draws nothing at all when the graphics byte is zero', () => {
    const o = new Objects();
    o.grp0 = 0;
    o.strobe('p0', 68);
    expect(pixels(o, Present.P0)).toEqual([]);
  });
});

/**
 * The deadline for GRP0, GRP1 and ENABL: the first pixel of the line the object
 * covers. Not the position -- an object past the right edge is read at pixel 0.
 */
describe('the first pixel the beam reads an object at', () => {
  const at = (set: Partial<Objects>, name: 'p0' | 'p1' | 'bl') =>
    Object.assign(new Objects(), set).firstReadPixel(name);

  it('is its position, whatever the graphics hold', () => {
    expect(at({ p0: 40, grp0: 0 }, 'p0')).toBe(40);
    expect(at({ p1: 110, grp1: 0x18 }, 'p1')).toBe(110);
    expect(at({ bl: 82, enabl: 0 }, 'bl')).toBe(82);
  });

  it('is 0 once the object, or a copy of it, wraps past the right edge', () => {
    expect([at({ p0: 152 }, 'p0'), at({ p0: 153 }, 'p0')]).toEqual([152, 0]);
    expect([at({ p1: 140 }, 'p1'), at({ p1: 140, nusiz1: 1 }, 'p1')]).toEqual([140, 0]);
    // A wide player starts a pixel late, so it is round the edge a position sooner.
    expect([at({ p0: 143, nusiz0: 5 }, 'p0'), at({ p0: 144, nusiz0: 5 }, 'p0')]).toEqual([144, 0]);
    expect([at({ p1: 127, nusiz1: 7 }, 'p1'), at({ p1: 128, nusiz1: 7 }, 'p1')]).toEqual([128, 0]);
    expect([at({ bl: 159 }, 'bl'), at({ bl: 159, ctrlpf: 0x10 }, 'bl')]).toEqual([159, 0]);
  });

  it('is the leftmost copy when a later copy is the one that wrapped', () => {
    expect(at({ p0: 100, nusiz0: 4 }, 'p0')).toBe(4); // 100 + 64 = 164
  });
});

describe('NUSIZ', () => {
  it('doubles a player width at size 5', () => {
    const o = new Objects();
    o.grp0 = 0xff;
    o.nusiz0 = 5;
    o.strobe('p0', 68);
    expect(pixels(o, Present.P0)).toHaveLength(16);
  });

  it('quadruples it at size 7', () => {
    const o = new Objects();
    o.grp0 = 0xff;
    o.nusiz0 = 7;
    o.strobe('p0', 68);
    expect(pixels(o, Present.P0)).toHaveLength(32);
  });

  /**
   * MEASURED against Stella 7.0c, 2027-01-01: a wide player starts on the pixel after its
   * position. `wide-players.asm` and `collide-wide.asm` are the cards, and their tests hold what
   * Stella showed. This holds every position, which a card cannot.
   */
  describe.each([
    ['p0', Present.P0],
    ['p1', Present.P1],
  ] as const)('a wide %s', (name, bit) => {
    it.each([
      [5, 2],
      [7, 4],
    ])('at size %i starts one pixel after its position, all the way round', (size, scale) => {
      const n = name === 'p0' ? 0 : 1;
      for (let position = 0; position < 160; position += 1) {
        for (const [refp, column] of [
          [0, 0],
          [8, 7],
        ] as const) {
          const o = new Objects();
          // Its leftmost column alone, whichever way round it is.
          Object.assign(o, { [name]: position, [`nusiz${n}`]: size, [`refp${n}`]: refp });
          Object.assign(o, { [`grp${n}`]: 0x80 >> column });
          const lit = Array.from({ length: scale }, (_, i) => (position + 1 + i) % 160);
          expect(pixels(o, bit), `${position}, REFP ${refp}`).toEqual(lit.sort((a, b) => a - b));
        }
      }
    });
  });

  it('does not move a missile with its player`s width', () => {
    for (const size of [0, 5, 7]) {
      const o = Object.assign(new Objects(), { m0: 40, m1: 90, enam0: 2, enam1: 2 });
      Object.assign(o, { nusiz0: size, nusiz1: size });
      expect([pixels(o, Present.M0), pixels(o, Present.M1)], `size ${size}`).toEqual([[40], [90]]);
    }
  });

  it('draws three close copies at size 3', () => {
    const o = new Objects();
    o.grp0 = 0xff;
    o.nusiz0 = 3;
    o.strobe('p0', 68);
    const start = Objects.PLAYER_STROBE_DELAY;
    expect(pixels(o, Present.P0)).toHaveLength(24);
    expect(pixels(o, Present.P0)).toContain(start + 16);
    expect(pixels(o, Present.P0)).toContain(start + 32);
  });

  it('sizes a missile from the high NUSIZ bits', () => {
    const o = new Objects();
    o.enam0 = 0x02;
    o.nusiz0 = 0x20; // missile width 4
    o.strobe('m0', 68);
    expect(pixels(o, Present.M0)).toHaveLength(4);
  });

  it('leaves a missile absent while its enable bit is clear', () => {
    const o = new Objects();
    o.enam0 = 0x00;
    o.strobe('m0', 68);
    expect(pixels(o, Present.M0)).toEqual([]);
  });
});

describe('HMOVE', () => {
  // HM values are a signed nibble in the HIGH half of the byte, and a POSITIVE
  // value moves the object LEFT. $70 is +7 (left 7), $F0 is -1 (right 1).
  it('moves an object left for a positive nibble', () => {
    const o = new Objects();
    o.grp0 = 0x80;
    o.strobe('p0', 68 + 40);
    o.hmp0 = 0x70;
    o.applyHmove();
    expect(pixels(o, Present.P0)[0]).toBe(40 + Objects.PLAYER_STROBE_DELAY - 7);
  });

  it('moves it right for a negative one', () => {
    const o = new Objects();
    o.grp0 = 0x80;
    o.strobe('p0', 68 + 40);
    o.hmp0 = 0xf0;
    o.applyHmove();
    expect(pixels(o, Present.P0)[0]).toBe(40 + Objects.PLAYER_STROBE_DELAY + 1);
  });

  // Known-positive: HMOVE with every HM register clear must move nothing. A
  // model that applied a constant comb offset would fail here.
  it('moves nothing when every HM register is zero', () => {
    const o = new Objects();
    o.grp0 = 0x80;
    o.strobe('p0', 68 + 40);
    const before = pixels(o, Present.P0)[0];
    o.applyHmove();
    expect(pixels(o, Present.P0)[0]).toBe(before);
  });
});

describe('the playfield', () => {
  // The bit order is not left to right: PF0 uses only D4-D7 with D4 leftmost,
  // PF1 runs D7 to D0, and PF2 runs D0 to D7. tank-arena's side wall is one
  // PF0 block -- $10 -- and its solid rows are $F0/$FF/$FF.
  it('lights the leftmost four pixels for PF0 D4 alone', () => {
    const o = new Objects();
    o.pf0 = 0x10;
    expect(pixels(o, Present.PF).filter((x) => x < 80)).toEqual([0, 1, 2, 3]);
  });

  it('lights the whole left half for $F0/$FF/$FF', () => {
    const o = new Objects();
    o.pf0 = 0xf0;
    o.pf1 = 0xff;
    o.pf2 = 0xff;
    expect(pixels(o, Present.PF)).toHaveLength(160);
  });

  it('mirrors the right half under REF and repeats it without', () => {
    const mirrored = new Objects();
    mirrored.pf0 = 0x10;
    mirrored.ctrlpf = 0x01;
    expect(pixels(mirrored, Present.PF)).toEqual([0, 1, 2, 3, 156, 157, 158, 159]);

    const repeated = new Objects();
    repeated.pf0 = 0x10;
    expect(pixels(repeated, Present.PF)).toEqual([0, 1, 2, 3, 80, 81, 82, 83]);
  });

  it('runs PF1 backwards from D7, which is what makes the bit order load-bearing', () => {
    const o = new Objects();
    o.pf1 = 0x80; // D7 is PF1's FIRST block: pixels 16-19
    expect(pixels(o, Present.PF).filter((x) => x < 80)).toEqual([16, 17, 18, 19]);
  });

  it('runs PF2 forwards from D0', () => {
    const o = new Objects();
    o.pf2 = 0x01; // D0 is PF2's first block: pixels 48-51
    expect(pixels(o, Present.PF).filter((x) => x < 80)).toEqual([48, 49, 50, 51]);
  });
});

describe("the runtime's positioning offsets against the strobe delays", () => {
  /**
   * The runtime bounds a player by x + 3 and the ball by x + 2, and the
   * emulator lands them with strobe delays of 8 and 7. Both pairs were measured
   * against Stella, separately. They are one fact seen from two packages: the
   * ball lands one pixel left of a player because it strobes one colour clock
   * earlier. Holding the differences equal stops either side drifting alone.
   */
  it('puts the ball one pixel left of a player by both accounts', () => {
    expect(POSITIONING_OFFSET - BALL_POSITIONING_OFFSET).toBe(
      Objects.PLAYER_STROBE_DELAY - Objects.MISSILE_STROBE_DELAY,
    );
    expect(POSITIONING_OFFSET - BALL_POSITIONING_OFFSET).toBe(1); // and is not 0 = 0
  });
});
