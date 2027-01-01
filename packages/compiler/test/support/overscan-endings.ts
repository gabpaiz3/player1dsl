import { edit, REFERENCE, read, rules } from './lane-scenes.ts';

/**
 * Every way a scene can end its picture, each with one `hits` rule that holds
 * `actions` actions.
 *
 * What runs between the picture's last WSYNC and overscan's first rule differs
 * with the last row group, and the first rule shares a line with it, or is given
 * the next one when the two do not fit. `opening` is that
 * code's worst-case cycles with the `VBLANK` write (5), DERIVED BY HAND from
 * the emitters; it is the expectation, so it must not be computed from them.
 *
 * Shared by `build.test.ts`, which reads the lines charged, and by the
 * emulator's `overscan-opening.test.ts`, which runs the ROMs.
 */

const TANKS = 'examples/tank-arena/tank-arena.p1';
const RALLY = 'examples/rally/rally.p1';

export interface Ending {
  readonly name: string;
  readonly source: (actions: number) => string;
  /** Cycles on overscan's first line before the rule starts, worst case. */
  readonly opening: number;
  /** The rule's own worst case, its WSYNC included, with no actions. */
  readonly rule: number;
  /** Worst-case cycles each action adds. */
  readonly action: number;
  /** The rule's debounce flag, which goes from 0 to 1 when its actions run. */
  readonly flag: string;
  /**
   * What joystick 1 does to bring the two together: held right, one press up on
   * the first frame (a hop into a lane with a car), or nothing.
   */
  readonly stick: 'right' | 'hop' | 'none';
  /** Frames to run: enough for the contact, and 800 for the scene that overran. */
  readonly frames: number;
  /** How many `hits` rules the scene has. */
  readonly hits: number;
}

const PLAYFIELD = '    playfield border thickness 8, mode reflect, color walls\n';

/** tank-arena with the tanks level and 24 pixels apart, and `n` stores in its rule. */
function tanks(n: number, change: (source: string) => string = (s) => s): string {
  const near = edit(read(TANKS), 'at (40, 120) color red', 'at (86, 60) color red');
  return change(edit(near, '  score p0 += 1\n', '  tank1.x = 110\n'.repeat(n)));
}

/**
 * A band of two scores under the field. It is 12 lines: `y` blank ones, eight
 * glyph rows, the line that clears the glyphs, and 3 - y more.
 */
const scoresBelow = (y: number) => (source: string) =>
  edit(
    source,
    '\nevery frame:',
    `\n  band foot height 12:\n    score p2 at (60, ${y}) digits 1 start 0 color hud\n` +
      `    score p3 at (92, ${y}) digits 1 start 0 color hud\n\nevery frame:`,
  );

const TANK_RULE = {
  rule: 33,
  action: 5,
  flag: 'tank0_tank1_hit',
  stick: 'right',
  frames: 200,
  hits: 1,
} as const;

export const ENDINGS: readonly Ending[] = [
  // The counted loop's fall-through, `dex / bne`: 2 + 4.
  { name: 'a wall', source: (n) => tanks(n), opening: 11, ...TANK_RULE },
  {
    // One line is a bare WSYNC, with no loop to fall out of.
    name: 'a wall one line thick',
    source: (n) => tanks(n, (s) => edit(s, 'thickness 8', 'thickness 1')),
    opening: 5,
    ...TANK_RULE,
  },
  {
    // GRP0 and GRP1 cleared: 2 + 3 + 3.
    name: 'a field of two sprites',
    source: (n) => tanks(n, (s) => edit(s, PLAYFIELD, '')),
    opening: 13,
    ...TANK_RULE,
  },
  {
    // GRP0, GRP1 and ENABL cleared: 2 + 3 + 3 + 3. The rule also turns the puck.
    name: 'a field with a ball',
    source: (n) =>
      edit(
        read(RALLY),
        'when puck hits paddle0:\n  puck.vx = -puck.vx\n',
        `when puck hits paddle0:\n  puck.vx = -puck.vx\n${'  paddle1.x = 133\n'.repeat(n)}`,
      ),
    opening: 16,
    rule: 42,
    action: 5,
    flag: 'puck_paddle0_hit',
    stick: 'none',
    frames: 800,
    hits: 2,
  },
  {
    // The glyph clears are the last line's: 2 + 3 + 3.
    name: 'scores with no line under them',
    source: (n) => tanks(n, scoresBelow(3)),
    opening: 13,
    ...TANK_RULE,
  },
  {
    name: 'scores with one line under them',
    source: (n) => tanks(n, scoresBelow(2)),
    opening: 5,
    ...TANK_RULE,
  },
  {
    name: 'scores with two lines under them',
    source: (n) => tanks(n, scoresBelow(1)),
    opening: 11,
    ...TANK_RULE,
  },
  {
    // The last lane ends on a bare WSYNC.
    name: 'lanes',
    source: (n) =>
      rules(
        read(REFERENCE),
        'every frame:\n  traffic moves within road\n  frog hops with joystick1 within road\n\n' +
          `when frog hits traffic:\n${'  score p1 += 1\n'.repeat(n)}`,
      ),
    opening: 5,
    rule: 33,
    action: 18,
    flag: 'frog_traffic_hit',
    stick: 'hop',
    frames: 400,
    hits: 1,
  },
];

/** The most actions whose rule still shares the line the picture ends on. */
export const mostThatFit = (e: Ending): number => Math.floor((76 - e.opening - e.rule) / e.action);
