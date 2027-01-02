import { describe, expect, it } from 'vitest';
import {
  compareGolden,
  type Direction,
  expandInputs,
  type GoldenFrame,
  type InputScript,
  type ScriptPhase,
} from '../src/index.ts';
import { compileExample, playScript, scriptOf } from './support/compiled-golden.ts';
import { FROG_CROSSING } from './support/frog-golden.ts';
import { type LivesShown, START_LANE, shownLives } from './support/lanes-shown.ts';

/**
 * The input script of frog-crossing's golden reaches what it claims to.
 *
 * As in `rally-golden-coverage.test.ts`: a golden proves something about a rule
 * only if the rule ran while it was recorded, and a script's notes are not evidence
 * that it did. A hop that meets a car one frame sooner than its author thought
 * plays a different game. So everything here is read off the drawn frames of the
 * committed script, through `shownLives`, on the ROM the compiler makes today. No
 * RAM is read, and no note, and no trace: this runs before one may be recorded.
 *
 * EACH CASE IS ALSO SEEN TO FAIL. Its edit takes its item out of the script and
 * leaves every other frame its number, and the same reading must then not find it.
 * Where the item is said to do nothing, the edited script has to draw the very
 * same frames as well. An edit that changes how the game goes also takes out the
 * later presses that would do the item instead: with no game over, a stick pushed
 * during it is a hop.
 *
 * Frames count from the first after the two that settle, as the golden's do.
 */
const script = scriptOf(FROG_CROSSING);
const { rom } = compileExample(FROG_CROSSING);

/** One frame: what was pressed in it, and what it drew. */
interface Seen {
  /** Joystick 1, as its directions: '' centred, 'up', 'up right'. */
  readonly stick: string;
  readonly stick2: string;
  readonly fire: boolean;
  readonly fire2: boolean;
  readonly shown: LivesShown;
  readonly golden: GoldenFrame;
}
type Run = readonly Seen[];

const WAYS = ['up', 'down', 'left', 'right'] as const;
/** SWCHA's four bits for one joystick, active low, in `WAYS`' order from the lowest. */
const ways = (bits: number) => WAYS.filter((_, i) => (bits & (1 << i)) === 0).join(' ');

function play(played: InputScript): Run {
  const inputs = expandInputs(played);
  return [...playScript(rom, played)].map(({ frame, golden }, i) => {
    const input = inputs[i];
    if (!input) throw new Error(`frame ${i} has no input`);
    return {
      stick: ways(input.swcha >> 4),
      stick2: ways(input.swcha & 0x0f),
      fire: input.fire0,
      fire2: input.fire1,
      shown: shownLives(frame, `frame ${i}`),
      golden,
    };
  });
}
const run = play(script);

/** The frames for which `holds` is true of that frame and the one before it. */
const framesWhere = (seen: Run, holds: (now: Seen, before: Seen, i: number) => boolean) =>
  seen.flatMap((now, i) => {
    const before = seen[i - 1];
    return before && holds(now, before, i) ? [i] : [];
  });

/** Both frames are of a game that is on, and the first does not end in a squash. */
const playing = (now: Seen, before: Seen) =>
  !now.shown.over && !before.shown.over && !before.shown.contact;
/** Joystick 1 pressed this way from centred: a press that can hop. */
const fresh = (now: Seen, before: Seen, stick: string) =>
  playing(now, before) && now.stick === stick && before.stick === '';

const at = ({ shown: { frog } }: Seen) => `${frog.lane} ${frog.pixel}`;
const hud = ({ shown }: Seen) => `${shown.score.join()} ${shown.lives} ${shown.over}`;
const road = ({ shown }: Seen) => JSON.stringify([shown.frog, [...shown.cars]]);

/** A hop as the rules draw it: a lane, or 8 pixels. */
const BY: Readonly<Record<Direction, readonly [lane: number, pixel: number]>> = {
  up: [-1, 0],
  down: [1, 0],
  left: [0, -8],
  right: [0, 8],
};
/** Where a hop that way from `before` is drawn. */
const after = ({ shown: { frog } }: Seen, way: Direction) =>
  `${frog.lane + BY[way][0]} ${frog.pixel + BY[way][1]}`;

const hops = (way: Direction) => (seen: Run) =>
  framesWhere(seen, (now, before) => fresh(now, before, way) && at(now) === after(before, way));

/** The first and last places a hop along a lane can reach, drawn: x 4 and x 148. */
const LEFTMOST = 7;
const RIGHTMOST = 151;
const EDGES = {
  left: (s: Seen) => s.shown.frog.pixel === LEFTMOST,
  right: (s: Seen) => s.shown.frog.pixel === RIGHTMOST,
  down: (s: Seen) => s.shown.frog.lane === START_LANE,
} as const;
/** A press that could have hopped, had there been anywhere to go. */
const refused = (way: keyof typeof EDGES) => (seen: Run) =>
  framesWhere(
    seen,
    (now, before) => fresh(now, before, way) && EDGES[way](before) && at(now) === at(before),
  );

/** From each fresh up, the last frame it was held and the frog had hopped that once. */
const heldUp = (seen: Run) =>
  hops('up')(seen).flatMap((from) => {
    let to = from;
    while (!seen[to]?.shown.contact && seen[to + 1]?.stick === 'up') to += 1;
    const lanes = new Set(seen.slice(from, to + 1).map(at));
    return to - from >= 10 && lanes.size === 1 ? [[from, to]] : [];
  });

/** Up and a side together, where either alone would have hopped. */
const diagonals = (seen: Run) =>
  framesWhere(
    seen,
    (now, before) =>
      ((fresh(now, before, 'up right') && !EDGES.right(before)) ||
        (fresh(now, before, 'up left') && !EDGES.left(before))) &&
      at(now) === after(before, 'up'),
  );

/** The new game's first frame: fire pressed, after a game over that saw it up. */
const restarts = (seen: Run) =>
  framesWhere(
    seen,
    (now, before, i) =>
      before.shown.over &&
      armed(seen, i) &&
      now.fire &&
      !before.fire &&
      hud(now) === '0 3 false' &&
      at(now) === `${START_LANE} 79`,
  );
/** Frame `i` comes after a frame of the same game over in which fire was up. */
function armed(seen: Run, i: number): boolean {
  for (let j = i - 1; seen[j]?.shown.over; j -= 1) if (!seen[j]?.fire) return true;
  return false;
}
const firstGame = (seen: Run) => seen.slice(0, restarts(seen)[0] ?? seen.length);
const secondGame = (seen: Run) => restarts(seen)[0] ?? seen.length;

/** Up from lane 1: one more crossing, and the frog at the start. */
const crossings = (seen: Run) =>
  framesWhere(
    seen,
    (now, before) =>
      fresh(now, before, 'up') &&
      before.shown.frog.lane === 1 &&
      at(now) === `${START_LANE} 79` &&
      now.shown.score[0] === before.shown.score[0] + 1,
  );

/** Each contact drawn that takes a frog from the next picture: [frame, frogs left, over]. */
const squashes = (seen: Run) =>
  framesWhere(
    seen,
    (now, before) =>
      before.shown.contact &&
      now.shown.lives === before.shown.lives - 1 &&
      at(now) === `${START_LANE} 79`,
  ).map((i) => [i - 1, seen[i]?.shown.lives, seen[i]?.shown.over]);

/** Up held from before a squash to well after it, the frog staying at the start: [squash, last]. */
const heldThroughSquash = (seen: Run) =>
  squashes(seen).flatMap(([contact]) => {
    const from = Number(contact);
    let to = from;
    while (seen[to + 1]?.stick === 'up') to += 1;
    const home = seen.slice(from + 1, to + 1).every((s) => at(s) === `${START_LANE} 79`);
    return seen[from - 1]?.stick === 'up' && to - from >= 5 && home ? [[from, to]] : [];
  });

/** Nothing of the game's own changed but the cars, which drove on. */
const undisturbed = (now: Seen, before: Seen) =>
  playing(now, before) &&
  at(now) === at(before) &&
  hud(now) === hud(before) &&
  road(now) !== road(before);

/** Joystick 2 pushed while joystick 1 could hop, from where no way is blocked. */
const stick2InPlay = (seen: Run) =>
  Object.fromEntries(
    WAYS.map((way) => [
      way,
      framesWhere(
        seen,
        (now, before) =>
          now.stick2 === way &&
          before.stick2 === '' &&
          now.stick === '' &&
          before.stick === '' &&
          before.shown.frog.lane < START_LANE &&
          !EDGES.left(before) &&
          !EDGES.right(before) &&
          undisturbed(now, before),
      ),
    ]),
  );
/** Joystick 2 pushed on the frame before a hop, which a press of its own would use up. */
const stick2BeforeHop = (seen: Run) =>
  Object.fromEntries(
    WAYS.map((way) => [
      way,
      framesWhere(
        seen,
        (now, before) =>
          before.stick2 === way &&
          now.stick2 === '' &&
          fresh(now, before, 'up') &&
          at(now) === after(before, 'up'),
      ),
    ]),
  );
const fire2InPlay = (seen: Run) =>
  framesWhere(seen, (now, before) => now.fire2 && undisturbed(now, before));
/** Presses of fire that were also let go before the game ended. */
const fireInPlay = (seen: Run) =>
  framesWhere(seen, (now, before, i) => {
    const up = seen.findIndex((s, j) => j > i && !s.fire);
    return now.fire && undisturbed(now, before) && up > 0 && seen[up]?.shown.over === false;
  });

/** Nothing at all changed: the game is over, and the road and the HUD stand still. */
const frozen = (now: Seen, before: Seen) =>
  now.shown.over && before.shown.over && road(now) === road(before) && hud(now) === hud(before);

/** Fire down from before the last squash to some way into the game over: [first, last]. */
const fireHeldThroughTheEnd = (seen: Run) =>
  squashes(seen).flatMap(([contact, , over]) => {
    const end = Number(contact);
    let [from, to] = [end, end];
    while (seen[from - 1]?.fire) from -= 1;
    while (seen[to + 1]?.fire) to += 1;
    const still = seen.slice(end + 2, to + 1).every((s, i) => frozen(s, seen[end + 1 + i] as Seen));
    return over && from < end && to - end >= 5 && still ? [[from, to]] : [];
  });

/** In a game over that fire, seen up, could already end. */
const inGameOver = (seen: Run, holds: (now: Seen, before: Seen) => boolean) =>
  framesWhere(
    seen,
    (now, before, i) => holds(now, before) && frozen(now, before) && armed(seen, i) && !now.fire,
  );
const sticksInGameOver = (which: 'stick' | 'stick2') => (seen: Run) =>
  Object.fromEntries(
    WAYS.map((way) => [
      way,
      inGameOver(seen, (now, before) => now[which] === way && before[which] === ''),
    ]),
  );
const fire2InGameOver = (seen: Run) => inGameOver(seen, (now) => now.fire2);

/** The same picture, whatever was pressed: SPEC 11.1's equivalence, on lines and writes. */
const sameFrame = ({ records, scanlines, regions }: GoldenFrame, b: GoldenFrame | undefined) =>
  b !== undefined && compareGolden([b], [{ ...b, records, scanlines, regions }]).length === 0;

/** `from` to `to`, every `by`. */
const range = (from: number, to: number, by = 1) =>
  Array.from({ length: (to - from) / by + 1 }, (_, i) => from + i * by);

type Key = 'p0' | 'p1' | 'fire0' | 'fire1';
/**
 * The committed script with something let go in these frames, or changed: every
 * frame keeps its number. Throws on a frame that did not hold it.
 */
function edited(frames: readonly number[], key: Key, to?: ScriptPhase[Key]): InputScript {
  const phases = script.phases.flatMap((p) =>
    Array.from({ length: p.frames }, (): ScriptPhase => ({ ...p, frames: 1 })),
  );
  for (const i of frames) {
    const phase = phases[i];
    if (!phase) throw new Error(`the script has no frame ${i}`);
    if (to === undefined && !phase[key]) throw new Error(`frame ${i} does not hold ${key}`);
    const { [key]: _gone, ...rest } = phase;
    phases[i] = to === undefined ? rest : { ...rest, [key]: to };
  }
  return { ...script, phases };
}

interface Case {
  readonly name: string;
  readonly find: (seen: Run) => unknown;
  /** What the committed script's frames show. */
  readonly found: unknown;
  /** The script without the item, and what the same reading finds then. */
  readonly without: InputScript;
  readonly left: unknown;
  /** The item does nothing, so without it every frame is drawn the same. */
  readonly nothing?: true;
}
const none = { up: [], down: [], left: [], right: [] };
const LEFTS = range(35, 51, 2);
const RIGHTS = [59, ...range(92, 108, 2)];
const UPS = [...range(2, 12, 2), 15, 57, ...range(74, 86, 2), 112, 114, ...range(117, 127, 2), 131];
const SECOND_UPS = [...range(169, 183, 2), 187, 191, 193, 195];

const CASES: readonly Case[] = [
  {
    name: 'hops left',
    find: hops('left'),
    found: LEFTS,
    without: edited([...LEFTS, 53, 163], 'p0'),
    left: [],
  },
  {
    name: 'is refused a hop left at the left edge',
    find: refused('left'),
    found: [53],
    without: edited([53], 'p0'),
    left: [],
    nothing: true,
  },
  {
    name: 'hops right',
    find: hops('right'),
    found: RIGHTS,
    without: edited([...RIGHTS, 110, 165], 'p0'),
    left: [],
  },
  {
    name: 'is refused a hop right at the right edge',
    find: refused('right'),
    found: [110],
    without: edited([110], 'p0'),
    left: [],
    nothing: true,
  },
  {
    name: 'hops down',
    find: hops('down'),
    found: [72, 189],
    without: edited([72, 90, 161, 189], 'p0'),
    left: [],
  },
  {
    name: 'hops down from the last lane of the road to the start',
    find: (seen) => hops('down')(seen).filter((i) => seen[i]?.shown.frog.lane === START_LANE),
    found: [189],
    without: edited([189], 'p0'),
    left: [],
  },
  {
    name: 'is refused a hop down at the start',
    find: refused('down'),
    found: [90],
    without: edited([90], 'p0'),
    left: [],
    nothing: true,
  },
  {
    name: 'hops up',
    find: hops('up'),
    found: [...UPS, ...SECOND_UPS],
    without: edited([...UPS, ...range(16, 33), 88, 129, 159, ...SECOND_UPS, 185], 'p0'),
    left: [],
  },
  {
    name: 'holds up for many frames, and the frog hops once',
    find: heldUp,
    found: [[15, 27]],
    without: edited(range(16, 33), 'p0'),
    left: [],
    nothing: true,
  },
  {
    name: 'pushes up and right together, and up wins',
    find: diagonals,
    found: [55],
    without: edited([55], 'p0', ['up']),
    left: [],
    nothing: true,
  },
  {
    name: 'crosses twice in the first game',
    find: (seen) => crossings(firstGame(seen)),
    found: [88, 129],
    without: edited([112, 114, ...range(117, 129, 2)], 'p0'),
    left: [88],
  },
  {
    name: 'is squashed three times, and the third ends the game',
    find: (seen) => squashes(firstGame(seen)),
    found: [
      [13, 2, false],
      [27, 1, false],
      [139, 0, true],
    ],
    without: edited([131, ...SECOND_UPS, 185], 'p0'),
    left: [
      [13, 2, false],
      [27, 1, false],
    ],
  },
  {
    name: 'holds up through a squash, and the frog stays at the start',
    find: heldThroughSquash,
    found: [[27, 33]],
    without: edited(range(28, 33), 'p0'),
    left: [],
    nothing: true,
  },
  {
    name: 'pushes joystick 2 every way in play, which does nothing',
    find: stick2InPlay,
    found: { up: [61], left: [63], right: [65], down: [67] },
    without: edited([61, 63, 65, 67], 'p1'),
    left: none,
    nothing: true,
  },
  {
    name: "pushes joystick 2 just before hops, which does not use up joystick 1's press",
    find: stick2BeforeHop,
    found: { up: [74], down: [76], left: [78], right: [80] },
    without: edited([73, 75, 77, 79], 'p1'),
    left: none,
    nothing: true,
  },
  {
    name: "presses joystick 2's button in play, which does nothing",
    find: fire2InPlay,
    found: [68, 69],
    without: edited([68, 69], 'fire1'),
    left: [],
    nothing: true,
  },
  {
    name: 'presses fire in play, and lets it go, which does nothing',
    find: fireInPlay,
    found: [70, 71],
    without: edited([70, 71], 'fire0'),
    left: [],
    nothing: true,
  },
  {
    name: 'holds fire through the last squash and on, which does nothing',
    find: fireHeldThroughTheEnd,
    found: [[130, 145]],
    without: edited(range(130, 145), 'fire0'),
    left: [],
    nothing: true,
  },
  {
    name: 'pushes the stick every way in the game over, which does nothing',
    find: sticksInGameOver('stick'),
    found: { up: [159], down: [161], left: [163], right: [165] },
    without: edited([159, 161, 163, 165], 'p0'),
    left: none,
    nothing: true,
  },
  {
    name: 'pushes joystick 2 every way in the game over, which does nothing',
    find: sticksInGameOver('stick2'),
    found: { up: [148], down: [150], left: [152], right: [154] },
    without: edited([148, 150, 152, 154], 'p1'),
    left: none,
    nothing: true,
  },
  {
    name: "presses joystick 2's button in the game over, which does nothing",
    find: fire2InGameOver,
    found: [156, 157],
    without: edited([156, 157], 'fire1'),
    left: [],
    nothing: true,
  },
  {
    name: 'presses fire for a new game, once it has been let go',
    find: restarts,
    found: [167],
    without: edited([167], 'fire0'),
    left: [],
  },
  {
    name: 'lets fire go first, without which there is no new game',
    find: restarts,
    found: [167],
    without: edited(range(146, 166), 'fire0', true),
    left: [],
  },
  {
    name: 'crosses in the new game',
    find: (seen) => crossings(seen).filter((i) => i > secondGame(seen)),
    found: [185],
    without: edited([...range(169, 185, 2)], 'p0'),
    left: [],
  },
  {
    name: 'is squashed in the new game',
    find: (seen) => squashes(seen).filter(([i]) => Number(i) > secondGame(seen)),
    found: [[195, 2, false]],
    without: edited([195], 'p0'),
    left: [],
  },
];

describe("the script behind frog-crossing's golden", () => {
  /** What "draws the same" rests on, below. */
  it('tells a frame from one with another length, split or write', () => {
    const golden = run[2]?.golden;
    if (!golden) throw new Error('no frame 2');
    expect(sameFrame({ ...golden, swcha: 0, fire0: true }, golden)).toBe(true);
    expect(sameFrame({ ...golden, scanlines: 263 }, golden)).toBe(false);
    expect(sameFrame({ ...golden, regions: [3, 36, 193, 30] }, golden)).toBe(false);
    expect(sameFrame({ ...golden, records: golden.records.slice(1) }, golden)).toBe(false);
  });

  it('is 199 frames, in which the frog is seen in every lane but the goal', () => {
    expect(run).toHaveLength(199);
    expect([...new Set(run.map((s) => s.shown.frog.lane))].sort()).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9,
    ]);
  });

  describe.each(CASES)('$name', ({ find, found, without, left, nothing }) => {
    it('on the frames pinned here', () => {
      expect(find(run)).toEqual(found);
    });

    it(`and a script without it is caught${nothing ? ', though it draws the same' : ''}`, () => {
      const other = play(without);
      expect(other).toHaveLength(run.length);
      expect(left).not.toEqual(found);
      expect(find(other)).toEqual(left);
      const same = other.every((s, i) => sameFrame(s.golden, run[i]?.golden));
      expect(same).toBe(nothing ?? false);
    });
  });
});
