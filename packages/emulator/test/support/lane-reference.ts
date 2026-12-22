import { fileURLToPath } from 'node:url';
import { assembleSource } from '@player1dsl/assembler';
import { type LaneFrame, runLaneCase } from './lane-cases.ts';
import { fixtureSource, ROM_SOURCES } from './roms.ts';

/**
 * `examples/frog-crossing/reference/lanes.asm`, the hand-written lane kernel,
 * as the picture a full build's frame is held to: phase D's rules write RAM in
 * vertical blank, and nothing in the visible region changes, so a frame drawn
 * from the RAM the model predicts must be lanes.asm's drawn from that RAM.
 */

const root = fileURLToPath(new URL('../../../..', import.meta.url));
const LANES_ASM = assembleSource(fixtureSource('lanes'), ROM_SOURCES.lanes ?? '', {
  includeDirs: [`${root}/kernels/include`],
});
const frames = new Map<string, LaneFrame>();

/**
 * The FIRST traced frame of lanes.asm staged with the frog at `lane` and `x`,
 * the cars at `cars` (by lane index) and the scores given. Never its second:
 * the reference moves nothing, so its frames do not advance with a build's.
 */
export function referenceFrame(
  lane: number,
  x: number,
  cars: Readonly<Record<number, number>>,
  scores: readonly [number, number] = [0, 0],
): LaneFrame {
  const key = JSON.stringify([lane, x, cars, scores]);
  let found = frames.get(key);
  if (!found) {
    const [first] = runLaneCase(LANES_ASM.rom, LANES_ASM.symbols, {
      frogLane: lane,
      frogX: x,
      carX: cars,
      scores,
    });
    if (!first) throw new Error('lanes.asm gave no frame');
    found = first;
    frames.set(key, found);
  }
  return found;
}
