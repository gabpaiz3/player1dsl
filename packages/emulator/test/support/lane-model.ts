/**
 * Lane crossing's rules, read from the `.p1` TEXT and the design's words, and
 * nothing else.
 *
 * This is the independent reading phase D's lowering is held to (plan,
 * "Independent reading"). It imports nothing from the compiler, the parser or
 * the runtime, which `lanes-rules.test.ts` asserts by reading this file: a
 * model that took a lane's speed from the IR, or a bound from a constant the
 * lowering uses, would agree with the lowering by construction.
 *
 * Every number here is the design's, quoted where it is used
 * (docs/superpowers/specs/2026-12-19-lane-crossing-design.md, "What the new
 * forms mean"): x is 0 to 159 for traffic, a hop is 8 pixels, the crosser
 * stays within x 0 to 149.
 */

export type Direction = 'left' | 'right';

export interface ModelTraffic {
  readonly x: number;
  readonly direction: Direction;
  readonly speed: number;
}

export interface ModelLane {
  /** From 0 at the top, counting every lane. */
  readonly index: number;
  readonly name: string | null;
  readonly traffic: ModelTraffic | null;
}

const NUMBER = String.raw`\$[0-9A-Fa-f]+|\d+`;
const NAME = '[A-Za-z_][A-Za-z0-9_]*';

/**
 * One `lane` line, WHOLE: an optional name, an optional height, the lane's
 * colour, and optional traffic. Anchored at both ends, so a line with anything
 * this does not know is refused rather than half-read.
 */
const LANE = new RegExp(
  '^lane' +
    `(?: (?!height\\b|color\\b|with\\b)(?<name>${NAME}))?` +
    `(?: height (?:${NUMBER}))?` +
    ` color ${NAME}` +
    `(?: with ${NAME} at (?<x>${NUMBER}) color ${NAME}` +
    ` moving (?<direction>left|right) speed (?<speed>${NUMBER})` +
    `(?: copies (?:${NUMBER}) (?:close|medium|wide))?)?$`,
);

const number = (text: string): number =>
  text.startsWith('$') ? Number.parseInt(text.slice(1), 16) : Number.parseInt(text, 10);

/** The lines of the scene's one `lanes` block, trimmed, crosser included. */
function lanesBlock(text: string): string[] {
  const lines = text.split(/\r?\n/);
  const start = lines.findIndex((line) => /^ {2}lanes \w+:\s*$/.test(line));
  if (start < 0) throw new Error('the text has no lanes block');
  const block: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (line.trim() === '' || line.trim().startsWith('#')) continue;
    if (!line.startsWith('    ')) break;
    block.push(line.trim());
  }
  return block;
}

/**
 * Every `lane` line of the lanes block, top down. THROWS on a line that starts
 * with `lane` and does not match whole, naming it: a line this cannot read is
 * never skipped, or a misspelt speed would leave a lane with no traffic and a
 * test comparing nothing.
 */
export function readLanes(text: string): ModelLane[] {
  const lanes: ModelLane[] = [];
  for (const line of lanesBlock(text)) {
    if (!line.startsWith('lane')) continue;
    const match = LANE.exec(line);
    if (!match?.groups) throw new Error(`lane-model cannot read the lane line "${line}"`);
    const g = match.groups;
    lanes.push({
      index: lanes.length,
      name: g.name ?? null,
      traffic:
        g.x === undefined
          ? null
          : {
              x: number(g.x),
              direction: g.direction as Direction,
              speed: number(g.speed ?? ''),
            },
    });
  }
  return lanes;
}

/** The crosser's declared x and starting lane: where `returns` puts it. */
export function readCrosser(text: string): { readonly x: number; readonly lane: number } {
  const lanes = readLanes(text);
  const actors = lanesBlock(text).filter((line) => line.startsWith('actor '));
  if (actors.length !== 1) throw new Error(`expected one crosser, found ${actors.length}`);
  const match = new RegExp(
    `^actor ${NAME} uses ${NAME} at (?<x>${NUMBER}) in (?<lane>${NAME}) `,
  ).exec(actors[0] ?? '');
  if (!match?.groups) throw new Error(`lane-model cannot read the crosser "${actors[0]}"`);
  const lane = lanes.find((l) => l.name === match.groups?.lane);
  if (!lane) throw new Error(`the crosser starts in "${match.groups.lane}", which no lane is`);
  return { x: number(match.groups.x ?? ''), lane: lane.index };
}

/** "Traffic wraps: a car leaving one edge appears at the other." x is 0 to 159. */
const SCREEN = 160;

/** A car's x after `frames` frames from `x`: (x +- speed x frames) mod 160, never negative. */
export function carAfter(
  x: number,
  traffic: { readonly direction: Direction; readonly speed: number },
  frames: number,
): number {
  const step = traffic.direction === 'right' ? traffic.speed : -traffic.speed;
  return (((x + step * frames) % SCREEN) + SCREEN) % SCREEN;
}

/** Joystick 1, as the player holds it. Unset is released. */
export interface Stick {
  readonly up?: boolean;
  readonly down?: boolean;
  readonly left?: boolean;
  readonly right?: boolean;
}

/** Where the crosser is, and whether the stick has been held since its last hop. */
export interface HopState {
  readonly lane: number;
  readonly x: number;
  readonly held: 0 | 1;
}

/** "Left and right move 8 pixels, within x 0 to 149." */
const HOP_STEP = 8;
const HOP_X_MAX = 149;

/**
 * One frame of `hops`, from the design's five bullets ("What the new forms
 * mean") and nothing else:
 *
 * - "Up and down move one lane. Left and right move 8 pixels, within x 0 to
 *   149. One press is one hop."
 * - "After a hop, the stick must be fully centred before the next one."
 * - "A hop that would leave the lanes or the sides does nothing, and still
 *   uses up the press."
 * - "The game starts as if the stick were held" (the caller's starting
 *   `held: 1`).
 * - "If two directions are pressed together, up or down wins." Opposite
 *   directions together, which no joystick makes, resolve up over down and
 *   left over right (plan, Decision 7).
 *
 * `entered` is the lane a vertical hop moved the crosser into this frame, or
 * null: what `reaches` fires on.
 */
export function hop(
  state: HopState,
  stick: Stick,
  lastLane: number,
): { readonly state: HopState; readonly entered: number | null } {
  const pressed = Boolean(stick.up || stick.down || stick.left || stick.right);
  if (!pressed) return { state: { ...state, held: 0 }, entered: null };
  if (state.held === 1) return { state, entered: null };
  const used = { ...state, held: 1 as const };
  if (stick.up || stick.down) {
    const lane = stick.up ? state.lane - 1 : state.lane + 1;
    if (lane < 0 || lane > lastLane) return { state: used, entered: null };
    return { state: { ...used, lane }, entered: lane };
  }
  const x = stick.left ? state.x - HOP_STEP : state.x + HOP_STEP;
  if (x < 0 || x > HOP_X_MAX) return { state: used, entered: null };
  return { state: { ...used, x }, entered: null };
}
