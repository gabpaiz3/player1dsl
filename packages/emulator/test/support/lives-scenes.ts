import { edit, read, rules } from '../../../compiler/test/support/lane-scenes.ts';
import { SILENT_TANK } from '../../../compiler/test/support/silent.ts';

/**
 * The games with lives the behaviour tests play: the three committed fixtures,
 * and scenes each made for one thing that the fixtures cannot show.
 */
const LIVES = 'tests/fixtures/p1/lives';
export const FROG = read(`${LIVES}/frog-lives.p1`);
export const FROG_DIGIT = read(`${LIVES}/frog-lives-digit.p1`);
export const RALLY = read(`${LIVES}/rally-lives.p1`);

const END = 'when tries run out:\n  game over color red until joystick2 fires\n';

/**
 * S1. Both paddles in one place, so the puck meets them on one frame: two `hits`
 * rules each take a life, and only one is left. Paddles a pixel apart are met on
 * different frames, and with two lives a double hit lands on 0 either way.
 */
export const TWO_HITS = [
  ['uses paddle at (8, 90)', 'uses paddle at (24, 30)'],
  ['uses paddle at (133, 90)', 'uses paddle at (24, 30)'],
  ['start 2 color hud', 'start 1 color hud'],
  ['when puck hits paddle0:\n  puck.vx = -puck.vx', 'when puck hits paddle0:\n  lives tries -= 1'],
  ['when puck hits paddle1:\n  puck.vx = -puck.vx', 'when puck hits paddle1:\n  lives tries -= 1'],
].reduce((text, [from = '', to = '']) => edit(text, from, to), RALLY);

/** S2. A squash that leaves the frog under the car, so the contact outlasts the game. */
export const LASTING = edit(
  FROG,
  '  lives frogs -= 1\n  frog returns to start\n',
  '  lives frogs -= 1\n',
);

/**
 * S3. One `hits` rule and nothing else, between two paddles in one place for good:
 * vertical blank has no rule at all, and the one life goes on the first frame.
 */
export const ONE_RULE = rules(
  edit(edit(RALLY, 'at (133, 90)', 'at (8, 90)'), 'start 2 color hud', 'start 1 color hud'),
  `when paddle0 hits paddle1:\n  lives tries -= 1\n\n${END}`,
);

/**
 * rally whose first `hits` rule also moves paddle 1 `n` times, which is a fragment
 * as long as a line when `n` is as many as the compiler takes.
 */
export const longHits = (n: number): string =>
  edit(
    RALLY,
    'when puck hits paddle0:\n  puck.vx = -puck.vx\n',
    `when puck hits paddle0:\n  puck.vx = -puck.vx\n${'  paddle1.y = 90\n'.repeat(n)}`,
  );

/** rally with nothing in `every frame`, so the same rule opens vertical blank. */
export const longTouches = (n: number): string =>
  rules(
    RALLY,
    `when puck touches field left:\n  lives tries -= 1\n${'  paddle1.y = 90\n'.repeat(n)}\n${END}`,
  );

/** rally with a 24-line HUD: lines under the glyphs, so a counted loop ends the band. */
export const TALL_HUD = edit(RALLY, 'band hud height 12', 'band hud height 24');

/** rally with its glyphs as low as they go: clearing them falls on the line below the HUD. */
export const LOW_GLYPHS = edit(
  edit(RALLY, 'at (60, 2) digits', 'at (60, 3) digits'),
  'at (92, 2) start',
  'at (92, 3) start',
);

/** The same under lanes, whose first line has more to do. */
export const LOW_FROG = edit(
  edit(FROG, 'at (60, 2) digits', 'at (60, 3) digits'),
  'at (92, 2) start',
  'at (92, 3) start',
);

/** tank-arena with lives, its tanks level and near: a wall under the HUD, and eight moves. */
export const TANKS = edit(
  edit(
    edit(read(SILENT_TANK), 'at (40, 120)', 'at (80, 60)'),
    'score p1 at (92, 2) digits 1 start 5 color hud',
    'lives tanks at (92, 2) start 2 color hud',
  ),
  'when tank0 hits tank1:\n  score p0 += 1\n',
  'when tank0 hits tank1:\n  lives tanks -= 1\n\n' +
    'when tanks run out:\n  game over color red until joystick1 fires\n',
);

/** frog-lives with an icon of six rows. */
export const SHORT_ICON = edit(
  edit(
    FROG,
    '\nsprite car 8x6:',
    '\nsprite heart 8x6:\n  .XX..XX.\n  XXXXXXXX\n  XXXXXXXX\n  .XXXXXX.\n  ..XXXX..\n  ...XX...\n\nsprite car 8x6:',
  ),
  'icon frog',
  'icon heart',
);

/** And under a wall. */
export const LOW_TANKS = edit(
  edit(TANKS, 'at (60, 2) digits', 'at (60, 3) digits'),
  'at (92, 2) start',
  'at (92, 3) start',
);

/**
 * A background that is not black and a bar that is not red, over lanes and over an
 * open field. Every other scene is red on `$00`, where a build that ignored either
 * colour draws the same picture.
 */
export const BLUE_FROG = edit(
  edit(FROG, 'night = $00', 'night = $60'),
  'game over color red',
  'game over color blue',
);
export const BLUE_RALLY = edit(
  edit(RALLY, 'background = $00', 'background = $60'),
  'game over color red',
  'game over color blue',
);
