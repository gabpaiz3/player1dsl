import {
  compile,
  Interpreter,
  lanesTouching,
  type Sticks,
  type Subject,
  type World,
} from '../../src/index.ts';

/**
 * Roads for the simulated crosser, written for it. The number of games the command plays
 * was chosen on `DEVELOPMENT_ROAD`, before any player had been run on the lanes of
 * `examples/frog-crossing`, and no committed road would do for that: nearly all have most
 * of that game's lanes. No lane of these has the speed, direction and copies of any lane of
 * the example. Some are left-right mirrors of its lanes, in speed and copies: here the first
 * (of its lanes 1 and 7), the third (of 5) and the fifth (of 8), three of the seven with
 * traffic.
 */
export const DEVELOPMENT_ROAD = [
  'lane color tarmac with cart at 30 color yellow moving left speed 1',
  'lane color verge with cart at 90 color blue moving right speed 1 copies 3 close',
  'lane color tarmac with cart at 10 color red moving left speed 3',
  'lane color grass',
  'lane color verge with cart at 50 color yellow moving right speed 2 copies 2 wide',
  'lane color tarmac with cart at 130 color blue moving left speed 2 copies 2 close',
  'lane color verge with cart at 5 color red moving right speed 1 copies 2 medium',
  'lane color tarmac with cart at 110 color yellow moving left speed 1 copies 2 wide',
];

/**
 * Three lanes, so that an attempt is short. The first two are mirrors of the example's lanes 5
 * and 8, as above.
 */
export const SHORT_ROAD = [
  'lane color tarmac with cart at 30 color yellow moving left speed 3',
  'lane color verge with cart at 50 color blue moving right speed 2 copies 2 wide',
  'lane color tarmac with cart at 5 color red moving right speed 1 copies 3 close',
];

/** Three lanes, and no cars. */
export const EMPTY_ROAD = ['lane color tarmac', 'lane color verge', 'lane color tarmac'];

/** The same, with a lane that sends back whoever gets there: nobody can cross it. */
export const CLOSED_ROAD = [SHORT_ROAD[0] ?? '', 'lane closed color verge', ...SHORT_ROAD.slice(1)];
export const CLOSED_RULE = 'when hen reaches closed:\n  hen returns to start\n';

export const HIT_RULE = 'when hen hits traffic:\n  lives hens -= 1\n  hen returns to start\n';
export const GOAL_RULE = 'when hen reaches goal:\n  score p0 += 1\n  hen returns to start\n';
export const OVER_RULE = 'when hens run out:\n  game over color red until joystick1 fires\n';
export const EVERY_RULE =
  'every frame:\n  traffic moves within road\n  hen hops with joystick1 within road\n';
export const LIVES = '    lives hens at (92, 2) start 3 color green\n';

/** A game of its own on a road, with its lives shown as a digit. */
export function roadGame(
  road: readonly string[],
  rules: readonly string[] = [EVERY_RULE, HIT_RULE, OVER_RULE, GOAL_RULE],
  lives = LIVES,
): string {
  return `game "Hen Road"
target ntsc
cartridge 4k

palette yard:
  night = $00
  hud = $0E
  grass = $D2
  tarmac = $06
  verge = $C4
  green = $C8
  red = $46
  yellow = $1E
  blue = $86

sprite hen 8x7:
  ...XX...
  ..XXXX.X
  ..XXXXXX
  .XXXXXX.
  ..XXXX..
  ...XX...
  ..X..X..

sprite cart 8x6:
  XXXXXX..
  XXXXXXX.
  XXXXXXXX
  XXXXXXXX
  XXXXXXXX
  .XX..XX.

scene yard:
  background night

  band hud height 12:
    score p0 at (60, 2) digits 1 start 0 color hud
${lives}
  lanes road:
    lane goal color grass
${road.map((lane) => `    ${lane}\n`).join('')}    lane start color grass
    actor hen uses hen at 76 in start color green controls joystick1

${rules.join('\n')}`;
}

export const roadSubject = (...of: Parameters<typeof roadGame>): Subject =>
  compile(roadGame(...of), 'hen-road.p1');

/** A world that also says what happened in it, in the interpreter's words. */
export interface Followed extends World {
  readonly state: Interpreter;
  /** The sticks of every frame since the first, and the lane of every squash. */
  readonly input: readonly Sticks[];
  readonly squashedIn: readonly number[];
}

/**
 * The same game with no ROM: the playtester's interpreter, which the playtester holds to
 * the ROM frame for frame, and the overlap from its own picture. Far
 * faster, so the tests that need many games play them here; a few are played on both.
 */
export function interpreted({ game, ledger }: Pick<Subject, 'game' | 'ledger'>): Followed {
  const state = new Interpreter(game, ledger.rows);
  const input: Sticks[] = [];
  const squashedIn: number[] = [];
  const lane = game.scene.lanes?.crosser.state.lane ?? '';
  return {
    state,
    input,
    squashedIn,
    get: (variable) => state.get(variable),
    frame(sticks) {
      input.push(sticks);
      state.beforePicture(sticks);
      const at = state.get(lane);
      state.afterPicture(() => {
        const touching = lanesTouching(state, game, ledger.rows);
        if (touching) squashedIn.push(at);
        return touching;
      });
    },
  };
}
