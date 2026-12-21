/**
 * A lanes block's art page, from the ledger's lane heights (lane crossing,
 * phase C). `checkLayout` sizes it for E517, and the build emits it.
 *
 * One region per distinct sprite, the crosser's first (it is drawn in every
 * lane), then each traffic sprite in the order its first lane comes. A
 * region's padding is the most any lane it is drawn in needs, so each lane's
 * pointer, `LaneArt_<sprite> - BELOW`, reads a row or a zero for every Y from
 * 0 to H - 1. See examples/frog-crossing/reference/lanes.asm.
 */

import { type LaneArtRegion, laneArtBytes, laneBelow } from '@player1dsl/runtime';
import type { GameIr, LanesIr } from './ir.ts';
import { laneSprites } from './layout.ts';
import type { Ledger } from './ledger.ts';

export interface LaneArt {
  /** The tallest lane's lines: `LaneBlank`'s zeros. */
  readonly tallest: number;
  readonly regions: readonly LaneArtRegion[];
  /** `laneArtBytes`: what one 256-byte page must hold. */
  readonly bytes: number;
  /** Each lane's lines, by index, as the ledger solved them. */
  readonly heights: readonly number[];
}

/** Every lane's lines, by index, from the ledger's `lane` rows. */
export function laneHeights(lanes: LanesIr, ledger: Ledger): number[] {
  return lanes.lanes.map((lane) => {
    const row = ledger.rows.find((r) => r.kind === 'lane' && r.lane === lane.index);
    if (!row) throw new Error(`the ledger has no row for lane ${lane.index}`);
    return row.lines;
  });
}

export function laneArt(game: GameIr, ledger: Ledger): LaneArt {
  const lanes = game.scene.lanes;
  if (!lanes) throw new Error('laneArt() was given a scene with no lanes block');
  const heights = laneHeights(lanes, ledger);

  const drawnIn = new Map<string, number[]>();
  for (const lane of lanes.lanes) {
    for (const sprite of laneSprites(lanes, lane.index)) {
      drawnIn.set(sprite, [...(drawnIn.get(sprite) ?? []), heights[lane.index] ?? 0]);
    }
  }

  const regions = [...drawnIn].map(([name, lines]): LaneArtRegion => {
    const sprite = game.sprites.find((s) => s.name === name);
    if (!sprite) throw new Error(`no sprite "${name}"`);
    const h = sprite.height;
    // Art as tall as its lane is E516; it is clamped here so the page is still
    // sized, and E517 reported beside it.
    const below = Math.max(0, ...lines.map((H) => laneBelow(H, h)));
    const above = Math.max(0, ...lines.map((H) => H - h - laneBelow(H, h)));
    return { sprite: name, rows: sprite.rows, below, above };
  });

  const tallest = Math.max(0, ...heights);
  return { tallest, regions, bytes: laneArtBytes(tallest, regions), heights };
}
