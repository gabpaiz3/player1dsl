import { describe, expect, it } from 'vitest';
import {
  LANE_BOUNDARY_LINES,
  LANES_AFTER_HUD_LINES,
  type LaneArtRegion,
  laneArtBytes,
  laneBelow,
} from '../src/index.ts';

/**
 * The lane kernel's geometry, held to examples/frog-crossing/reference/lanes.asm
 * (lane crossing phase C). Its header derives each number used here.
 */

const EIGHT = [1, 2, 3, 4, 5, 6, 7, 8];
const region = (sprite: string, below: number, above: number): LaneArtRegion => ({
  sprite,
  rows: EIGHT,
  below,
  above,
});

describe('lane line counts', () => {
  it('charges a boundary 2 lines and the gap after the HUD 3', () => {
    // lane-position.asm: PosLaneX spends two lines at every x. lanes.asm: two
    // background lines and one black after the HUD, as the frog is placed.
    expect(LANE_BOUNDARY_LINES).toBe(2);
    expect(LANES_AFTER_HUD_LINES).toBe(3);
  });
});

describe('laneBelow', () => {
  it('gives 5, 1 and 5 for 8-row art in 17, 9 and 18 lines', () => {
    // lanes.asm's BELOW_17, BELOW_9 and BELOW_18: an odd spare row goes below.
    expect([laneBelow(17, 8), laneBelow(9, 8), laneBelow(18, 8)]).toEqual([5, 1, 5]);
  });
});

describe('laneArtBytes', () => {
  it('is 53 for the reference .p1', () => {
    // Blank 18; the frog 5 + 8 + 5 (its lanes are 17, 9 and 18 lines); the
    // car 5 + 8 + 4 (17 and 9).
    expect(laneArtBytes(18, [region('frog', 5, 5), region('car', 5, 4)])).toBe(53);
  });

  it('is 354 for one 177-line lane, and 260 for the 120/20/35 scene', () => {
    expect(laneArtBytes(177, [region('frog', 85, 84)])).toBe(354);
    // Blank 120; the frog 56 + 8 + 56 (its widest lane is 120 lines); the car
    // in the 20-line lane 6 + 8 + 6.
    expect(laneArtBytes(120, [region('frog', 56, 56), region('car', 6, 6)])).toBe(260);
  });
});
