import { buildStatic } from '@player1dsl/compiler';
import { Machine } from '@player1dsl/emulator';
import { describe, expect, it } from 'vitest';
import { drawableLines, Recorder, restsOf, SCREEN_WIDTH, shapeOf, topLine } from '../src/index.ts';
import { compileFile, RALLY, TANK } from './support/playtest-corpus.ts';

const IDLE_PORT = 0xff;

/**
 * The bounds the search finds, against numbers published elsewhere.
 *
 * docs/kernel-measurements.md, "Where a movement bound comes from", measured
 * tank-arena's y at 157 and 9; x 1 and 145 are its 4-pixel wall and the x + 3
 * offset. Rally's ball at 0 to 149 is the joystick-pong design's floor and the
 * positioning limit. field.asm's counters 172 down to 1 put a 16-line paddle's
 * y at 17 to 173 and the 4-line ball's at 5 to 173.
 */
describe('where an actor comes to rest', () => {
  it.each([
    [TANK, 'tank0', { left: 1, right: 145, top: 157, bottom: 9 }],
    [RALLY, 'paddle0', { left: 0, right: 149, top: 173, bottom: 17 }],
    [RALLY, 'puck', { left: 0, right: 149, top: 173, bottom: 5 }],
  ])('%s: %s', (file, name, rests) => {
    const { game, ledger } = compileFile(file);
    const actor = game.scene.actors.find((a) => a.name === name);
    if (!actor) throw new Error(`no ${name}`);
    expect(restsOf(game, ledger.rows, actor)).toEqual(rests);
  });
});

/**
 * The drawable lines are a pinned kernel fact, so MEASURE them: on the static
 * ROM, an actor at each vertical rest draws all its rows between the lines
 * claimed, and one step further loses exactly one row.
 */
describe('the lines an actor can be drawn on', () => {
  it.each([
    [TANK, 'tank0'],
    [TANK, 'tank1'],
    [RALLY, 'paddle0'],
    [RALLY, 'paddle1'],
    [RALLY, 'puck'],
  ])('%s: %s is whole at each rest and a row short past it', (file, name) => {
    const { game, ledger, symbols, bindings } = compileFile(file);
    const actor = game.scene.actors.find((a) => a.name === name);
    const address = symbols.get(`${name}_y`);
    if (!actor || address === undefined) throw new Error(`no ${name}`);
    const object = bindings.get(name) ?? 0;
    const { rom } = buildStatic(game);
    const drawnAt = (y: number): number[] => {
      const recorder = new Recorder(new Machine(rom));
      recorder.frame(IDLE_PORT);
      recorder.machine.riot.ram[address - 0x80] = y;
      recorder.frame(IDLE_PORT);
      const { presence } = recorder.frame(IDLE_PORT);
      const band = ledger.rows.filter((r) => r.band === actor.band);
      const lines: number[] = [];
      for (const row of band) {
        for (let line = row.firstLine; line <= row.lastLine; line += 1) {
          const start = line * SCREEN_WIDTH;
          const pixels = presence.subarray(start, start + SCREEN_WIDTH);
          if (pixels.some((mask) => (mask & object) !== 0)) lines.push(line);
        }
      }
      return lines;
    };

    const height = shapeOf(game, actor).rows.length;
    const { top, bottom } = restsOf(game, ledger.rows, actor);
    const { first, last } = drawableLines(ledger.rows, actor.band);
    const up = Math.sign(top - bottom);
    expect(height).toBeGreaterThan(1);

    const highest = drawnAt(top);
    expect(highest).toHaveLength(height);
    expect(highest[0]).toBe(first);
    expect(highest[0]).toBe(topLine(ledger.rows, { band: actor.band, is: 'actor' }, top));
    const lowest = drawnAt(bottom);
    expect(lowest).toHaveLength(height);
    expect(lowest[height - 1]).toBe(last);

    expect(drawnAt(top + up)).toHaveLength(height - 1);
    expect(drawnAt(bottom - up)).toHaveLength(height - 1);
  });
});

it('refuses to compare a picture the emulator never reported', () => {
  const recorder = new Recorder(new Machine(compileFile(TANK).rom));
  recorder.frame(IDLE_PORT);
  recorder.machine.tia.objects.presenceAt = () => 0;
  expect(() => recorder.frame(IDLE_PORT)).toThrow('drew no visible pixel');
});
