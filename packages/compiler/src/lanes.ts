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

import {
  type LaneArtRegion,
  type LaneContent,
  laneArtBytes,
  laneBelow,
  laneNusiz,
} from '@player1dsl/runtime';
import type { GameIr, LanesIr, SceneIr } from './ir.ts';
import { laneSprites, type RowGroup } from './layout.ts';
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

/** The pointer a lane reads its crosser's art through: an equate on the art page. */
const crosserPointer = (lane: number) => `Lane${lane}Crosser`;
/** The pointer a lane reads its traffic's art through. */
const trafficPointer = (lane: number) => `Lane${lane}Traffic`;

/**
 * Each lane's pointers as equates, lanes.asm's `FROG_17 = FrogArt - BELOW_17`:
 * the art's label minus the blank rows below it in THIS lane, so a lane of H
 * lines read with Y from H - 1 down to 0 draws its art centred, the odd row
 * below. One pair a lane, so a listing (and a test's patch) names the lane.
 */
export function lanePointerEquates(game: GameIr, art: LaneArt): string[] {
  const lanes = game.scene.lanes;
  if (!lanes) return [];
  const rows = (name: string) => game.sprites.find((s) => s.name === name)?.height ?? 0;
  return lanes.lanes.flatMap((lane) => {
    const height = art.heights[lane.index] ?? 0;
    const pointer = (label: string, sprite: string) =>
      `${label.padEnd(16)}= LaneArt_${sprite} - ${laneBelow(height, rows(sprite))}`;
    return [
      pointer(crosserPointer(lane.index), lanes.crosser.sprite),
      ...(lane.traffic ? [pointer(trafficPointer(lane.index), lane.traffic.sprite)] : []),
    ];
  });
}

/**
 * What one lane-kernel row group draws, from the scene. The line counts come
 * from the ledger through `EmitContext.lines`, never from here.
 */
export function laneContentFor(scene: SceneIr, group: RowGroup): LaneContent {
  const lanes = scene.lanes;
  if (!lanes) throw new Error(`a ${group.kind} row group in a scene with no lanes block`);
  if (group.kind === 'lane-entry') {
    return {
      part: 'entry',
      crosserColor: lanes.crosser.color,
      crosserX: lanes.crosser.state.x,
      // The checker allows only one band beside lanes, a HUD of scores, above them.
      hud: scene.bands.length > 0,
    };
  }
  const lane = lanes.lanes[group.lane ?? -1];
  if (!lane) throw new Error(`a ${group.kind} row group names no lane`);
  if (group.kind === 'lane-boundary') {
    if (!lane.traffic) throw new Error(`lane ${lane.index} has a boundary and no traffic`);
    return {
      part: 'boundary',
      trafficColor: lane.traffic.color,
      nusiz: laneNusiz(lane.traffic.copies, lane.traffic.spacing),
      trafficX: lane.traffic.variable,
    };
  }
  return {
    part: 'lane',
    index: lane.index,
    color: lane.color,
    crosserLane: lanes.crosser.state.lane,
    crosserArt: crosserPointer(lane.index),
    trafficArt: lane.traffic ? trafficPointer(lane.index) : 'LaneBlank',
    last: lane.index === lanes.lanes.length - 1,
  };
}

/** One 6502 page. */
const page = (address: number) => address >> 8;

/**
 * The placement the lane kernel's cycle counts rest on, read back from the
 * assembled symbols, after `checkBallKernelPlacement`: the art page on one page
 * (every `(ptr),y` read stays on it), LaneLines' loop on one page (a taken
 * `bpl` pays by the address after it, `.done`), and both PosLaneX divide loops
 * (`sbc #15 / bcs` is four bytes) on one page. A crossing anywhere moves a
 * write by a cycle a line or a pass, with the ledger still balanced.
 */
export function lanePlacementProblems(symbols: ReadonlyMap<string, number>): string[] {
  const at = (name: string) => {
    const address = symbols.get(name);
    if (address === undefined) throw new Error(`the assembled ROM has no label ${name}`);
    return address;
  };
  const spans: readonly (readonly [string, number, number])[] = [
    ['LaneArt', at('LaneArt'), at('LaneArtEnd') - 1],
    ['LaneLines', at('LaneLines.line'), at('LaneLines.done')],
    ['PosLaneX.divide', at('PosLaneX.divide'), at('PosLaneX.divide') + 4],
    ['PosLaneX.farDivide', at('PosLaneX.farDivide'), at('PosLaneX.farDivide') + 4],
  ];
  return spans.flatMap(([name, start, end]) =>
    page(start) === page(end)
      ? []
      : [`${name} runs from $${start.toString(16)} to $${end.toString(16)}, across a page`],
  );
}
