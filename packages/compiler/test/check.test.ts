import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { NTSC_VISIBLE_LINES } from '@player1dsl/runtime';
import { describe, expect, it } from 'vitest';
import { P1Error, parse } from '../../parser/src/index.ts';
import { check } from '../src/index.ts';

const path = fileURLToPath(new URL('../../../examples/tank-arena/tank-arena.p1', import.meta.url));
const ir = () => check(parse(readFileSync(path, 'utf8'), 'tank-arena.p1'));

const HEADER =
  'game "T"\ntarget ntsc\ncartridge 4k\n\npalette pal:\n  c = $0E\n\nsprite s 8x1:\n  X.......\n';
const checkSource = (body: string) => check(parse(`${HEADER}\n${body}`, 't.p1'));

/** Every diagnostic code a source produces, in order; [] when it checks clean. */
function codes(body: string): string[] {
  try {
    checkSource(body);
  } catch (error) {
    if (error instanceof P1Error) return error.diagnostics.map((d) => d.code);
    throw error;
  }
  return [];
}

const PUCK = 'actor puck is block 2x4 at (80, 96) color c velocity (1, -1)';

/** A rally-shaped scene: a HUD score, a paddle, and a block with a velocity. */
function court(puck = PUCK): string {
  return (
    'scene sc:\n  background c\n\n' +
    '  band hud height 12:\n    score p0 at (60, 2) digits 1 start 0 color c\n\n' +
    '  band field:\n    actor paddle uses s at (16, 90) color c controls joystick1\n' +
    `    ${puck}\n\n`
  );
}

const rallyPath = fileURLToPath(
  new URL('../../../tests/fixtures/p1/rally-surface.p1', import.meta.url),
);
const rally = () => check(parse(readFileSync(rallyPath, 'utf8'), 'rally-surface.p1'));

describe('checker', () => {
  it('accepts tank-arena.p1', () => {
    expect(ir().title).toBe('Tank Arena');
  });

  it('declares a variable per mutable actor coordinate and per score', () => {
    const names = ir().variables.map((v) => v.name);
    expect(names).toEqual(
      expect.arrayContaining(['tank0_x', 'tank0_y', 'tank1_x', 'tank1_y', 'p0_score', 'p1_score']),
    );
  });

  it('carries the declared initial values into the IR', () => {
    const byName = new Map(ir().variables.map((v) => [v.name, v.initial]));
    expect(byName.get('tank0_x')).toBe(40);
    expect(byName.get('tank0_y')).toBe(120);
    expect(byName.get('p0_score')).toBe(3);
    expect(byName.get('p1_score')).toBe(5);
  });

  it('resolves colours to their palette values', () => {
    const actors = ir().scene.actors;
    expect(actors.map((a) => a.color)).toEqual([0x46, 0x86]);
  });

  it('rejects an unknown colour name', () => {
    expect(() =>
      checkSource(
        'scene sc:\n  background nope\n\n  band b height 4:\n    actor a uses s at (1, 2) color c\n',
      ),
    ).toThrow(/E20\d/);
  });

  it('rejects an actor referencing an undeclared sprite', () => {
    expect(() =>
      checkSource(
        'scene sc:\n  background c\n\n  band b height 8:\n    actor a uses nosuch at (1, 2) color c\n',
      ),
    ).toThrow(/E20\d/);
  });

  it('rejects a position outside the visible field', () => {
    expect(() =>
      checkSource(
        'scene sc:\n  background c\n\n  band b height 8:\n    actor a uses s at (200, 2) color c\n',
      ),
    ).toThrow(/E20\d/);
  });

  it('rejects a cartridge size phase 1 does not support', () => {
    expect(() => check(parse('game "T"\ntarget ntsc\ncartridge 8k\n', 't.p1'))).toThrow(/E2\d\d/);
  });

  it('rejects more than one band without an explicit height', () => {
    // The remainder can only be given to one band.
    expect(() =>
      checkSource(
        'scene sc:\n  background c\n\n  band a:\n    actor x uses s at (1, 2) color c\n\n  band b:\n    actor y uses s at (3, 4) color c\n',
      ),
    ).toThrow(/E2\d\d/);
  });

  it('rejects a rule naming an actor that does not exist', () => {
    expect(() =>
      checkSource(
        'scene sc:\n  background c\n\n  band b height 8:\n    actor a uses s at (1, 2) color c\n\nwhen a hits ghost:\n  score p0 += 1\n',
      ),
    ).toThrow(/E2\d\d/);
  });

  it('reports every diagnostic, not just the first', () => {
    try {
      checkSource(
        'scene sc:\n  background nope\n\n  band b height 4:\n    actor a uses nosuch at (1, 2) color alsonope\n',
      );
      throw new Error('should have thrown');
    } catch (error) {
      const diagnostics = (error as { diagnostics?: unknown[] }).diagnostics ?? [];
      expect(diagnostics.length).toBeGreaterThan(1);
    }
  });

  /**
   * The comment on `variableName` said `score p0` and `p0.score` name the same
   * state, and they did not: the dotted form resolved to `score_p0` and failed
   * with E208. Nothing wrote the dotted form until rally's `puck.vx`.
   */
  it('resolves the spaced and the dotted member forms to the same state', () => {
    const scene =
      'scene sc:\n  background c\n\n  band hud height 12:\n    score p0 at (60, 2) digits 1 start 0 color c\n\n' +
      '  band b:\n    actor a uses s at (1, 2) color c\n    actor z uses s at (9, 2) color c\n\n';
    const spaced = checkSource(`${scene}when a hits z:\n  score p0 += 1\n`);
    const dotted = checkSource(`${scene}when a hits z:\n  p0.score += 1\n`);
    expect(spaced.collisions[0]?.actions).toEqual([
      { kind: 'add', variable: 'p0_score', amount: 1 },
    ]);
    expect(dotted.collisions[0]?.actions).toEqual(spaced.collisions[0]?.actions);
  });

  it('keeps no hardware detail in the IR', () => {
    // The game IR is pure semantics. Scanlines, registers and cycle costs arrive
    // with the layout IR in plan 3; if any leak in here, the layering is broken.
    const serialised = JSON.stringify(ir());
    for (const leaked of ['scanline', 'GRP', 'RESP', 'WSYNC', 'cycles']) {
      expect(serialised).not.toContain(leaked);
    }
  });
});

describe('checker: the forms rally adds', () => {
  it('accepts the rally surface fixture', () => {
    expect(rally().title).toBe('Rally');
  });

  it('carries a block shape and a velocity into the IR', () => {
    const puck = checkSource(court()).scene.actors.find((a) => a.name === 'puck');
    expect(puck).toMatchObject({
      shape: { kind: 'block', width: 2, height: 4 },
      velocity: { vx: 1, vy: -1 },
    });
  });

  it('gives a sprite actor a sprite shape and no velocity', () => {
    const paddle = checkSource(court()).scene.actors.find((a) => a.name === 'paddle');
    expect(paddle).toMatchObject({ shape: { kind: 'sprite', sprite: 's' }, velocity: null });
  });

  it('declares an int8 per velocity component, signed, after the position', () => {
    const variables = checkSource(court()).variables;
    const names = variables.map((v) => v.name);
    expect(names.slice(names.indexOf('puck_x'), names.indexOf('puck_x') + 4)).toEqual([
      'puck_x',
      'puck_y',
      'puck_vx',
      'puck_vy',
    ]);
    expect(variables.find((v) => v.name === 'puck_vx')).toEqual({
      name: 'puck_vx',
      type: 'int8',
      initial: 1,
    });
    expect(variables.find((v) => v.name === 'puck_vy')).toEqual({
      name: 'puck_vy',
      type: 'int8',
      initial: -1,
    });
    // No velocity, no velocity state: the paddle declares none.
    expect(names).not.toContain('paddle_vx');
  });

  it.each([
    ['a width the ball cannot be', 'actor puck is block 3x4 at (80, 96) color c'],
    ['a zero height', 'actor puck is block 2x0 at (80, 96) color c'],
    [
      'a height taller than the screen',
      `actor puck is block 2x${NTSC_VISIBLE_LINES + 1} at (80, 96) color c`,
    ],
  ])('rejects %s with E220', (_, puck) => {
    expect(codes(court(puck))).toEqual(['E220']);
  });

  it.each([1, 2, 4, 8])('accepts a block %i pixels wide', (width) => {
    expect(codes(court(`actor puck is block ${width}x4 at (80, 96) color c`))).toEqual([]);
  });

  it.each([
    ['a step of two', '(2, 1)'],
    ['a step of zero', '(1, 0)'],
  ])('rejects a velocity with %s with E707', (_, velocity) => {
    expect(
      codes(court(`actor puck is block 2x4 at (80, 96) color c velocity ${velocity}`)),
    ).toEqual(['E707']);
  });

  it('lowers an assignment of a negated int8 to a negate rule', () => {
    const ir = checkSource(`${court()}every frame:\n  puck.vx = -puck.vx\n`);
    expect(ir.everyFrame.actions).toEqual([
      { kind: 'assign', variable: 'puck_vx', value: { kind: 'negate', variable: 'puck_vx' } },
    ]);
  });

  it('folds a negated literal into a signed literal', () => {
    const ir = checkSource(`${court()}every frame:\n  puck.vy = -1\n  puck.x = 80\n`);
    expect(ir.everyFrame.actions).toEqual([
      { kind: 'assign', variable: 'puck_vy', value: { kind: 'literal', value: -1 } },
      { kind: 'assign', variable: 'puck_x', value: { kind: 'literal', value: 80 } },
    ]);
  });

  it.each([
    ['a byte', 'puck.x = -puck.x'],
    ['an int8 into a byte', 'puck.x = -puck.vx'],
  ])('rejects negating %s with E221', (_, stmt) => {
    expect(codes(`${court()}every frame:\n  ${stmt}\n`)).toEqual(['E221']);
  });

  it.each([
    ['assigning two', 'puck.vx = 2'],
    ['assigning zero', 'puck.vx = 0'],
    ['adding to it', 'puck.vx += 1'],
  ])('holds a velocity component to one step by rejecting %s with E707', (_, stmt) => {
    expect(codes(`${court()}every frame:\n  ${stmt}\n`)).toEqual(['E707']);
  });

  it('rejects an assigned position outside the visible field with E203', () => {
    expect(codes(`${court()}every frame:\n  puck.x = 200\n`)).toEqual(['E203']);
  });

  it('rejects a one-digit score assigned more than nine with E205', () => {
    expect(codes(`${court()}every frame:\n  score p0 = 12\n`)).toEqual(['E205']);
  });

  it('rejects assigning one state to another with E207', () => {
    expect(codes(`${court()}every frame:\n  puck.x = puck.y\n`)).toEqual(['E207']);
  });

  it('rejects assigning to state that does not exist with E208', () => {
    expect(codes(`${court()}every frame:\n  puck.vz = 1\n`)).toEqual(['E208']);
  });

  it('carries the axes and the source of a move into the IR', () => {
    const ir = checkSource(
      `${court()}every frame:\n` +
        '  paddle moves vertically with joystick1 speed 1 within field\n' +
        '  puck moves by velocity within field\n',
    );
    expect(ir.everyFrame.actions).toEqual([
      {
        kind: 'move',
        actor: 'paddle',
        axes: 'vertical',
        source: { kind: 'control', control: 'joystick1', speed: 1 },
        within: 'field',
      },
      {
        kind: 'move',
        actor: 'puck',
        axes: 'both',
        source: { kind: 'velocity', vx: 'puck_vx', vy: 'puck_vy' },
        within: 'field',
      },
    ]);
  });

  it('rejects a move by velocity on an actor with none with E222', () => {
    expect(codes(`${court()}every frame:\n  paddle moves by velocity within field\n`)).toEqual([
      'E222',
    ]);
  });

  it("bounds a move by velocity by the actor's own band, E219", () => {
    expect(codes(`${court()}every frame:\n  puck moves by velocity within hud\n`)).toEqual([
      'E219',
    ]);
  });

  /**
   * The amount was never range-checked, though `=` was: `score p0 += 200`
   * checked clean and lowered to a one-digit add. A negative amount read
   * "must be a literal number", which stopped being true when `-1` became one.
   */
  it.each([
    ['more than one digit', 'score p0 += 200'],
    ['a negative amount', 'score p0 += -1'],
  ])('rejects adding %s to a one-digit score with E205', (_, stmt) => {
    expect(codes(`${court()}every frame:\n  ${stmt}\n`)).toEqual(['E205']);
  });

  /**
   * A debounce flag is the compiler's, not the author's. While it sat in the
   * scope a rule reads and writes, `puck_paddle_hit = 1` checked clean and a
   * rule could defeat its own once-per-contact promise.
   */
  it.each([
    [
      'writing a hits flag',
      'when puck hits paddle:\n  score p0 += 1\n\nevery frame:\n  puck_paddle_hit = 1\n',
    ],
    ['adding to a hits flag', 'when puck hits paddle:\n  puck_paddle_hit += 1\n'],
    ['writing a touches flag', 'when puck touches field left:\n  puck_left_touch = 0\n'],
    ['reading a touches flag', 'when puck touches field left:\n  puck.vx = -puck_left_touch\n'],
  ])("keeps generated flags out of a rule's reach: %s is E208", (_, rules) => {
    expect(codes(`${court()}${rules}`)).toEqual(['E208']);
  });

  it('lowers an edge event with its own debounce flag', () => {
    const ir = checkSource(
      `${court()}when puck touches field top or bottom:\n  puck.vy = -puck.vy\n`,
    );
    expect(ir.touches).toEqual([
      {
        actor: 'puck',
        band: 'field',
        edges: ['top', 'bottom'],
        debounce: 'puck_bottom_top_touch',
        actions: [
          { kind: 'assign', variable: 'puck_vy', value: { kind: 'negate', variable: 'puck_vy' } },
        ],
      },
    ]);
    expect(ir.variables.find((v) => v.name === 'puck_bottom_top_touch')).toEqual({
      name: 'puck_bottom_top_touch',
      type: 'bool',
      initial: 0,
    });
  });

  it('gives the left and the right edge rules different flags', () => {
    const ir = checkSource(
      `${court()}when puck touches field left:\n  score p0 += 1\n\n` +
        'when puck touches field right:\n  score p0 += 1\n',
    );
    expect(ir.touches.map((rule) => rule.debounce)).toEqual([
      'puck_left_touch',
      'puck_right_touch',
    ]);
  });

  it.each([
    ['an actor that does not exist', 'when ghost touches field left:', 'E204'],
    ['a band that does not exist', 'when puck touches court left:', 'E206'],
    ['a band the actor does not live in', 'when puck touches hud left:', 'E219'],
  ])('rejects an edge event on %s', (_, rule, code) => {
    expect(codes(`${court()}${rule}\n  score p0 += 1\n`)).toEqual([code]);
  });

  it('keeps no hardware detail in the rally IR either', () => {
    const serialised = JSON.stringify(rally());
    expect(serialised).toContain('puck_vx'); // the IR is the rally one (testing.md 3)
    for (const leaked of [
      'scanline',
      'GRP',
      'RESP',
      'WSYNC',
      'cycles',
      'ball',
      'ENABL',
      'CTRLPF',
      'COLUPF',
    ]) {
      expect(serialised).not.toContain(leaked);
    }
  });
});

describe('checker: forms that used to build something else', () => {
  const pair = (second: string) =>
    'scene sc:\n  background c\n\n  band upper height 80:\n    actor a uses s at (1, 2) color c\n' +
    `${second}    actor b uses s at (9, 2) color c\n\n`;
  const ONE_BAND = pair('');
  const TWO_BANDS = pair('\n  band lower:\n');

  /**
   * The latch a pair is read from belongs to two TIA objects, and every band
   * reuses them: `a hits b` across two bands fired when `a` met its band-mate.
   */
  it('refuses a hit between actors of two bands with E223, at the rule', () => {
    const rule = 'when a hits b:\n  a.x = 20\n';
    expect(codes(ONE_BAND + rule)).toEqual([]);
    try {
      checkSource(TWO_BANDS + rule);
      throw new Error('should have thrown');
    } catch (error) {
      const found = (error as P1Error).diagnostics;
      expect(found.map((d) => d.code)).toEqual(['E223']);
      expect(found[0]?.message).toContain('"a" lives in band "upper" and "b" in band "lower"');
      const line = `${HEADER}\n${TWO_BANDS}${rule}`.split('\n').indexOf('when a hits b:') + 1;
      expect(found[0]?.span.line).toBe(line);
    }
  });

  it('says only that an actor is missing when one is', () => {
    expect(codes(`${TWO_BANDS}when a hits ghost:\n  a.x = 20\n`)).toEqual(['E204']);
  });

  it('carries where a hits rule was written into the IR, for the layout to point at', () => {
    const [rule] = ir().collisions;
    const line = readFileSync(path, 'utf8').split(/\r?\n/).indexOf('when tank0 hits tank1:') + 1;
    expect(line).toBeGreaterThan(0);
    expect(rule?.span.line).toBe(line);
  });

  /** It was mapped to the same CTRLPF bit as `repeat`, and built the same ROM. */
  it('refuses an asymmetric playfield with E224, and still takes the other two modes', () => {
    const walled = (mode: string) =>
      ONE_BAND.replace(
        'height 80:\n',
        `height 80:\n    playfield border thickness 8, mode ${mode}, color c\n`,
      );
    expect(walled('reflect')).toContain('mode reflect');
    expect(['reflect', 'repeat', 'asymmetric'].map((mode) => codes(walled(mode)))).toEqual([
      [],
      [],
      ['E224'],
    ]);
  });
});
