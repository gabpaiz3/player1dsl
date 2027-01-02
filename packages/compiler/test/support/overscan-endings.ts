import { edit, REFERENCE, read, rules } from './lane-scenes.ts';
import { readSilent, SILENT_TANK } from './silent.ts';

/**
 * Ways a scene can end its picture, each with a first `hits` rule that holds
 * `actions` actions. NOT known to be all of them: the first eight were listed
 * as if they were, and a review found four more.
 *
 * What runs between the picture's last WSYNC and overscan's first rule differs
 * with the last row group, and the first rule shares a line with it, or is given
 * the next one when the two do not fit. `opening` is that code's worst-case
 * cycles with the `VBLANK` write (5), DERIVED BY HAND from the emitters; it is
 * the expectation, so it must not be computed from them.
 *
 * Shared by `build.test.ts`, which reads the lines charged, and by the
 * emulator's `overscan-opening.test.ts`, which runs the ROMs.
 */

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
  /** Frames to run: enough for the contact, and 800 for rally's scenes. */
  readonly frames: number;
  /** How many `hits` rules the scene has. */
  readonly hits: number;
}

const PLAYFIELD = '    playfield border thickness 8, mode reflect, color walls\n';

/** tank-arena with the tanks level and 24 pixels apart, and `n` stores in its rule. */
function tanks(n: number, change: (source: string) => string = (s) => s): string {
  const near = edit(read(SILENT_TANK), 'at (40, 120) color red', 'at (86, 60) color red');
  return change(edit(near, '  score p0 += 1\n', '  tank1.x = 110\n'.repeat(n)));
}

/** The scene with a band under the field, holding `lines`. */
const bandBelow = (height: number, lines: readonly string[]) => (source: string) =>
  edit(
    source,
    '\nevery frame:',
    `\n  band foot height ${height}:\n${lines.map((l) => `    ${l}\n`).join('')}\nevery frame:`,
  );

/**
 * A band of two scores under the field, or of `count`. It is 12 lines: `y` blank
 * ones, eight glyph rows, the line that clears the glyphs, and 3 - y more.
 */
const scoresBelow = (y: number, count = 2) =>
  bandBelow(
    12,
    [
      `score p2 at (60, ${y}) digits 1 start 0 color hud`,
      `score p3 at (92, ${y}) digits 1 start 0 color hud`,
    ].slice(0, count),
  );

const RALLY_HIT = 'when puck hits paddle0:\n  puck.vx = -puck.vx\n';

/** rally with `n` more stores in the rule that turns the puck at paddle 0. */
const rally = (n: number, store: string): string =>
  edit(readSilent(RALLY), RALLY_HIT, RALLY_HIT + `  ${store}\n`.repeat(n));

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
    source: (n) => rally(n, 'paddle1.x = 133'),
    opening: 16,
    rule: 42,
    action: 5,
    flag: 'puck_paddle0_hit',
    stick: 'none',
    frames: 800,
    hits: 2,
  },
  {
    // GRP0 and ENABL cleared: 2 + 3 + 3. Rally without paddle 1, so its one
    // rule also strobes CXCLR.
    name: 'a field of one sprite and a ball',
    source: (n) =>
      [
        '    actor paddle1 uses paddle at (133, 90) color blue controls joystick2\n',
        '  paddle1 moves vertically with joystick2 speed 1 within field\n',
        'when puck hits paddle1:\n  puck.vx = -puck.vx\n',
      ].reduce(
        (source, gone) => edit(source, gone, ''),
        // With no paddle 1 to turn it, the puck must start towards paddle 0.
        edit(
          rally(n, 'paddle0.x = 8'),
          'at (14, 45) color white velocity (1, -1)',
          'at (40, 110) color white velocity (-1, -1)',
        ),
      ),
    opening: 13,
    rule: 45,
    action: 5,
    flag: 'puck_paddle0_hit',
    stick: 'none',
    frames: 800,
    hits: 1,
  },
  {
    // GRP0 cleared: 2 + 3.
    name: 'a field of one sprite',
    source: (n) => tanks(n, bandBelow(24, ['actor still uses tank at (20, 9) color red'])),
    opening: 10,
    ...TANK_RULE,
  },
  {
    // ENABL cleared: 2 + 3.
    name: 'a field of a ball alone',
    source: (n) => tanks(n, bandBelow(24, ['actor still is block 2x4 at (20, 9) color walls'])),
    opening: 10,
    ...TANK_RULE,
  },
  {
    // GRP0 cleared: 2 + 3.
    name: 'one score with no line under it',
    source: (n) => tanks(n, scoresBelow(3, 1)),
    opening: 10,
    ...TANK_RULE,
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
