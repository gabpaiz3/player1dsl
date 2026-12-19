import { describe, expect, it } from 'vitest';
import { IDLE, Interpreter, type Stick, type Sticks } from '../src/index.ts';
import { compileFile, compileRallyScoringThree, RALLY, TANK } from './support/playtest-corpus.ts';

/**
 * The interpreter against the written semantics, with no ROM in sight.
 *
 * It is the oracle, so its own answers are pinned to the text they come from:
 * the joystick-pong design unless a test says otherwise.
 */

const still: Sticks = { joystick1: IDLE, joystick2: IDLE };
const one = (stick: Partial<Stick>): Sticks => ({ ...still, joystick1: { ...IDLE, ...stick } });
const never = () => false;

function game(file: string, state: Readonly<Record<string, number>>): Interpreter {
  const { game: ir, ledger } = compileFile(file);
  const interpreter = new Interpreter(ir, ledger.rows);
  for (const [name, value] of Object.entries(state)) interpreter.set(name, value);
  return interpreter;
}

/** Where the court puts paddle0, and where a point puts the puck, as the game says. */
const { game: court } = compileFile(RALLY);
function placed(name: string) {
  const actor = court.scene.actors.find((a) => a.name === name);
  if (!actor) throw new Error(`rally has no "${name}"`);
  return actor;
}
const serveX = placed('puck').x;

const puck = { puck_x: 80, puck_y: 90, puck_vx: 1, puck_vy: 1 };

describe('moves', () => {
  it('holds x = 0 against vx = -1 and never wraps', () => {
    // The design's own case, with the edge rule that would reset x held off by its flag.
    const rally = game(RALLY, { ...puck, puck_x: 0, puck_vx: -1, puck_left_touch: 1 });
    rally.beforePicture(still);
    expect([rally.get('puck_x'), rally.get('puck_left_touch')]).toEqual([0, 1]);
  });

  it('moves a paddle vertically only, whatever the stick says', () => {
    const rally = game(RALLY, puck);
    rally.beforePicture(one({ up: true, right: true }));
    // Up is a larger y: "larger is higher".
    expect([rally.get('paddle0_x'), rally.get('paddle0_y')]).toEqual([
      placed('paddle0').x,
      placed('paddle0').y + 1,
    ]);
    expect(rally.get('paddle1_y')).toBe(placed('paddle1').y);
  });

  it('steps a tank on both axes and stops it at each bound', () => {
    const tank = game(TANK, { tank0_x: 2, tank0_y: 156 });
    const seen = [1, 2, 3].map(() => {
      tank.beforePicture(one({ up: true, left: true }));
      return [tank.get('tank0_x'), tank.get('tank0_y')];
    });
    expect(seen).toEqual([
      [1, 157],
      [1, 157],
      [1, 157],
    ]);
  });

  it('refuses two opposite directions, which no joystick can hold', () => {
    expect(() => game(TANK, {}).beforePicture(one({ left: true, right: true }))).toThrow(
      'opposite directions',
    );
  });
});

describe('edge events', () => {
  it('run after the moves, on the frame the puck first reaches the edge', () => {
    const rally = game(RALLY, { ...puck, puck_x: 148 });
    rally.beforePicture(still);
    expect(rally.get('puck_x')).toBe(serveX); // reached 149, scored, and reset, all in one frame
    expect([rally.get('p0_score'), rally.get('p1_score')]).toEqual([1, 0]);
    expect(rally.get('puck_right_touch')).toBe(1);
  });

  it('fire once per contact, and again only after the contact ends', () => {
    const rally = game(RALLY, { ...puck, puck_y: 173, puck_bottom_top_touch: 1 });
    rally.beforePicture(still);
    expect(rally.get('puck_vy')).toBe(1); // still on the edge: not again
    rally.set('puck_y', 100);
    rally.beforePicture(still);
    expect(rally.get('puck_bottom_top_touch')).toBe(0);
    rally.set('puck_y', 172);
    rally.beforePicture(still);
    expect([rally.get('puck_y'), rally.get('puck_vy')]).toEqual([173, -1]);
  });
});

describe('collision rules', () => {
  it('fire once while contact lasts, after the picture, and again after it ends', () => {
    const rally = game(RALLY, puck);
    const vx = [true, true, false, true].map((contact) => {
      rally.afterPicture((a, b) => contact && a === 'puck' && b === 'paddle0');
      return rally.get('puck_vx');
    });
    expect(vx).toEqual([-1, -1, -1, 1]);
    expect(rally.get('puck_paddle1_hit')).toBe(0);
  });

  it('never fire for two actors of different bands, whatever their TIA objects touch', () => {
    const { game: ir, ledger } = compileFile(TANK);
    const apart = {
      ...ir,
      scene: {
        ...ir.scene,
        actors: ir.scene.actors.map((a) => (a.name === 'tank1' ? { ...a, band: 'hud' } : a)),
      },
    };
    const flags = [ir, apart].map((scene) => {
      const tank = new Interpreter(scene, ledger.rows);
      tank.afterPicture(() => true);
      return tank.get('tank0_tank1_hit');
    });
    expect(flags).toEqual([1, 0]);
  });
});

describe('a score', () => {
  it('wraps to what is left over, not to zero', () => {
    const { game: ir, ledger } = compileRallyScoringThree();
    const rally = new Interpreter(ir, ledger.rows);
    for (const [name, value] of Object.entries({ ...puck, puck_x: 148, p0_score: 9 })) {
      rally.set(name, value);
    }
    rally.beforePicture(still);
    rally.afterPicture(never);
    expect(rally.get('p0_score')).toBe(2);
  });
});
