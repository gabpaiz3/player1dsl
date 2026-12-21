/**
 * Lane crossing's lane kernel: the geometry its art page is laid out by.
 *
 * Held to examples/frog-crossing/reference/lanes.asm, whose header derives
 * each rule here. A lane of H lines is drawn by `LaneLines` with Y counting
 * down from H - 1 to 0, reading `(ptr),y`, and art is stored bottom row first.
 * So a lane's pointer is its art's label minus BELOW, the blank rows under the
 * art, and every Y from 0 to H - 1 reads a row or a padding zero.
 */

/**
 * The blank rows below art of `artHeight` rows centred in a lane of `height`
 * lines. An odd spare row goes BELOW (the design's "The picture"), so the
 * bottom row of every lane is blank: lanes.asm's `(SPARE + ODD_ROW) / 2`.
 */
export function laneBelow(height: number, artHeight: number): number {
  return Math.floor((height - artHeight + 1) / 2);
}

/**
 * One sprite's stretch of the art page: `below` zeros, its rows bottom row
 * first, then `above` zeros. `below` and `above` are the most any lane it is
 * drawn in needs, so every lane's pointer, plus that lane's largest Y, stays
 * inside it.
 */
export interface LaneArtRegion {
  readonly sprite: string;
  /** Top row first, as the sprite declares them. */
  readonly rows: readonly number[];
  readonly below: number;
  readonly above: number;
}

/**
 * Bytes the art page needs: `LaneBlank`, as many zeros as the tallest lane,
 * then each region's below, rows and above. One page holds it only if this is
 * 256 or less, so that no `(ptr),y` read crosses a page and the lane loop stays
 * at 19 cycles.
 */
export function laneArtBytes(tallest: number, regions: readonly LaneArtRegion[]): number {
  return regions.reduce((sum, r) => sum + r.below + r.rows.length + r.above, tallest);
}
