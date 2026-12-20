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

/**
 * Lane crossing, phase A: the design's whole example reaches the game IR, and
 * each structural refusal has its code. Every refusal is one edit of the
 * fixture, which checks clean, so a code below is the edit's and nothing else's.
 */
describe('checker: the lanes block', () => {
  const FROG_PATH = fileURLToPath(
    new URL('../../../tests/fixtures/p1/frog-crossing-surface.p1', import.meta.url),
  );
  const FROG = readFileSync(FROG_PATH, 'utf8');
  const frog = () => check(parse(FROG, 'frog-crossing-surface.p1'));

  /** Every code the fixture raises with `from` replaced by `to`, after asserting `from` is there. */
  function laneCodes(from: string, to: string, text = FROG): string[] {
    expect(text).toContain(from); // testing.md 3: a missed edit would check the fixture
    return diagnosticsOf(text.replace(from, to)).map((d) => d.code);
  }

  function diagnosticsOf(text: string): P1Error['diagnostics'] {
    try {
      check(parse(text, 'frog.p1'));
    } catch (error) {
      if (error instanceof P1Error) return error.diagnostics;
      throw error;
    }
    return [];
  }

  const CROSSER = 'actor frog uses frog at 76 in start color green controls joystick1';
  /** The fixture with `line` added as the last action of the `reaches` rule. */
  const inReaches = (line: string) =>
    laneCodes('when frog reaches goal:\n', `when frog reaches goal:\n  ${line}\n`);

  it('checks the fixture clean: frog hits traffic gets neither E204 nor E223', () => {
    expect(diagnosticsOf(FROG)).toEqual([]);
  });

  it('puts the lanes in the IR', () => {
    const { scene } = frog();
    const road = scene.lanes;
    expect(road?.name).toBe('road');
    expect(road?.lanes).toHaveLength(10);
    expect(road?.lanes.map((l) => l.index)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(road?.lanes.map((l) => l.name)).toEqual(['goal', ...Array(8).fill(null), 'start']);
    expect(road?.lanes[9]?.height).toBeNull();
    expect(road?.lanes[0]).toMatchObject({ color: 0xd2, traffic: null });
    expect(road?.lanes[2]?.traffic).toEqual({
      sprite: 'car',
      x: 20,
      color: 0x1e,
      direction: 'left',
      speed: 1,
      copies: 2,
      spacing: 'close',
      variable: 'traffic_x_2',
    });
    expect(road?.lanes[1]?.traffic).toMatchObject({ copies: 1, spacing: null });
    expect(road?.crosser).toMatchObject({
      name: 'frog',
      sprite: 'frog',
      color: 0xc8,
      x: 76,
      lane: 9,
      controls: 'joystick1',
    });
    // The crosser and the traffic are not actors: five places assume an actor
    // has an (x, y) in a band.
    expect(scene.actors).toEqual([]);
    expect(scene.bands.map((b) => b.name)).toEqual(['hud']);
  });

  it('gives a scene without lanes no lanes and no reaches rules', () => {
    expect(ir().scene.lanes).toBeNull();
    expect(ir().reaches).toEqual([]);
    expect(rally().scene.lanes).toBeNull();
  });

  it('allocates the shared state, with the names C, D and F use', () => {
    const game = frog();
    const state = (name: string) => game.variables.find((v) => v.name === name);
    const cars = [1, 2, 3, 4, 5, 6, 7, 8].map((i) => state(`traffic_x_${i}`));
    expect(cars.map((v) => [v?.type, v?.initial])).toEqual(
      [0, 20, 40, 60, 80, 100, 120, 140].map((x) => ['byte', x]),
    );
    // Lanes without traffic have no car.
    expect(state('traffic_x_0')).toBeUndefined();
    expect(state('traffic_x_9')).toBeUndefined();
    expect(state('frog_x')).toEqual({ name: 'frog_x', type: 'byte', initial: 76 });
    expect(state('frog_lane')).toEqual({ name: 'frog_lane', type: 'byte', initial: 9 });
    // The game starts as if the stick were held, so a stick held at power-on does not hop.
    expect(state('frog_held')).toEqual({ name: 'frog_held', type: 'bool', initial: 1 });
    expect(state('frog_traffic_hit')).toEqual({
      name: 'frog_traffic_hit',
      type: 'bool',
      initial: 0,
    });
    expect(game.scene.lanes?.crosser.state).toEqual({
      x: 'frog_x',
      lane: 'frog_lane',
      held: 'frog_held',
    });
    expect(game.scene.lanes?.lanes.flatMap((l) => (l.traffic ? [l.traffic.variable] : []))).toEqual(
      [1, 2, 3, 4, 5, 6, 7, 8].map((i) => `traffic_x_${i}`),
    );
  });

  it('keeps the shared state out of every rule: E236, and E208 for the contact flag', () => {
    for (const name of ['frog_x', 'frog_lane', 'frog_held', 'traffic_x_1', 'traffic_x_8']) {
      expect([name, inReaches(`${name} = 0`)]).toEqual([name, ['E236']]);
    }
    expect(inReaches('frog_traffic_hit = 0')).toEqual(['E208']);
  });

  it('lowers the rule forms', () => {
    const game = frog();
    expect(game.everyFrame.actions).toEqual([
      { kind: 'traffic', within: 'road' },
      { kind: 'hop', actor: 'frog', control: 'joystick1', within: 'road' },
    ]);
    expect(game.reaches).toHaveLength(1);
    expect(game.reaches[0]).toMatchObject({ actor: 'frog', lane: 0 });
    expect(game.reaches[0]?.actions).toEqual([
      { kind: 'add', variable: 'p0_score', amount: 1 },
      { kind: 'return', actor: 'frog', lane: 9 },
    ]);
    expect(game.collisions).toHaveLength(1);
    expect(game.collisions[0]).toMatchObject({
      a: 'frog',
      b: 'traffic',
      debounce: 'frog_traffic_hit',
    });
    expect(game.collisions[0]?.actions.at(-1)).toEqual({ kind: 'return', actor: 'frog', lane: 9 });
  });

  it('keeps no hardware detail in the lanes IR', () => {
    const serialised = JSON.stringify(frog());
    expect(serialised).toContain('traffic_x_2'); // the lanes are in what is searched
    for (const leaked of ['NUSIZ', 'COLUBK', 'GRP', 'RESP', 'HMOVE', 'P0', 'P1', 'scanline']) {
      expect(serialised).not.toContain(leaked);
    }
  });

  const HUD =
    '  band hud height 12:\n' +
    '    score p0 at (60, 2) digits 1 start 0 color hud\n' +
    '    score p1 at (92, 2) digits 1 start 0 color hud\n';

  it.each([
    [
      'a second band',
      '\n  # Top to bottom',
      '\n  band more height 4:\n    score p2 at (20, 2) digits 1 start 0 color hud\n\n  # Top to bottom',
    ],
    [
      'a HUD holding an actor',
      '    score p1 at (92, 2) digits 1 start 0 color hud\n',
      '    score p1 at (92, 2) digits 1 start 0 color hud\n    actor bug uses car at (9, 2) color red\n',
    ],
    ['a band below the lanes', `${HUD}\n`, ''],
    [
      'two lanes blocks',
      `${CROSSER}\n`,
      `${CROSSER}\n\n  lanes river:\n    lane bank color grass\n    actor toad uses frog at 9 in bank color green\n`,
    ],
  ])('E231 for %s', (what, from, to) => {
    // The band below: the HUD moved under the lanes, so it is the only band.
    const text =
      what === 'a band below the lanes'
        ? FROG.replace(`${CROSSER}\n`, `${CROSSER}\n\n${HUD}`)
        : FROG;
    expect(laneCodes(from, to, text)).toEqual(['E231']);
  });

  it('E231 says where the band is', () => {
    expect(FROG).toContain(HUD);
    const below = FROG.replace(`${HUD}\n`, '').replace(`${CROSSER}\n`, `${CROSSER}\n\n${HUD}`);
    const [found] = diagnosticsOf(below);
    expect(found?.message).toContain('"hud" is below the lanes');
  });

  it('E232 for no crosser, and for two', () => {
    expect(laneCodes(`    ${CROSSER}\n`, '')).toEqual(['E232']);
    expect(
      laneCodes(`${CROSSER}\n`, `${CROSSER}\n    actor toad uses frog at 9 in start color green\n`),
    ).toEqual(['E232']);
  });

  it("E233 for traffic in the top lane, and in the crosser's starting lane", () => {
    const car = 'with car at 0 color red moving right speed 1';
    expect(laneCodes('lane goal color grass', `lane goal color grass ${car}`)).toEqual(['E233']);
    expect(laneCodes('lane start color grass', `lane start color grass ${car}`)).toEqual(['E233']);
  });

  it('E234 for speed 0 and speed 4, and speed 3 checks clean', () => {
    const lane = 'at 0 color red moving right speed 1';
    expect(laneCodes(lane, lane.replace('speed 1', 'speed 0'))).toEqual(['E234']);
    expect(laneCodes(lane, lane.replace('speed 1', 'speed 4'))).toEqual(['E234']);
    expect(laneCodes(lane, lane.replace('speed 1', 'speed 3'))).toEqual([]);
  });

  it('E235 for a block as crosser, and as traffic', () => {
    expect(laneCodes('actor frog uses frog', 'actor frog is block 8x8')).toEqual(['E235']);
    expect(laneCodes('with car at 0', 'with block 8x6 at 0')).toEqual(['E235']);
  });

  it.each([
    [
      'a move',
      'frog hops with joystick1 within road',
      'frog moves with joystick1 speed 1 within road',
    ],
    [
      'an edge event',
      'when frog reaches goal:',
      'when frog touches road top:\n  score p0 += 1\n\nwhen frog reaches goal:',
    ],
    ['a velocity', 'controls joystick1\n', 'controls joystick1 velocity (1, 1)\n'],
  ])('E236 for %s on the crosser', (_, from, to) => {
    expect(laneCodes(from, to)).toEqual(['E236']);
  });

  it.each(['frog.x = 5', 'frog.x += 8', 'frog.lane = 0', 'frog_held = 0', 'traffic_x_1 = 3'])(
    'E236, not E208, for %s',
    (line) => {
      expect(inReaches(line)).toEqual(['E236']);
    },
  );

  it('E237 for copies 1, copies 4 and copies 3 wide, and copies 3 medium checks clean', () => {
    expect(laneCodes('copies 2 close', 'copies 1 close')).toEqual(['E237']);
    expect(laneCodes('copies 2 close', 'copies 4 close')).toEqual(['E237']);
    expect(laneCodes('copies 2 wide', 'copies 3 wide')).toEqual(['E237']);
    expect(laneCodes('copies 2 medium', 'copies 3 medium')).toEqual([]);
  });

  it('E238 for traffic as the name of the crosser, or of an actor', () => {
    // The rules still name `frog`, so they add their own codes; E238 is the one
    // that says why.
    const crosser = diagnosticsOf(FROG.replace('actor frog uses', 'actor traffic uses'));
    expect(crosser[0]?.code).toBe('E238');
    expect(crosser[0]?.message).toContain('"traffic" is reserved');
    const tank = TANK_ARENA();
    expect(tank).toContain('actor tank1 uses');
    expect(codesOfSource(tank.replace('actor tank1 uses', 'actor traffic uses'))).toContain('E238');
  });

  it.each([
    ['the crosser in no such lane', 'at 76 in start', 'at 76 in river'],
    ['reaching no such lane', 'when frog reaches goal:', 'when frog reaches river:'],
    ['returning to no such lane', 'frog returns to start\n\nwhen', 'frog returns to river\n\nwhen'],
    ['hopping within no such lanes block', 'joystick1 within road', 'joystick1 within field'],
    [
      'traffic moving within no such lanes block',
      'traffic moves within road',
      'traffic moves within field',
    ],
  ])('E239 for %s', (_, from, to) => {
    expect(laneCodes(from, to)).toEqual(['E239']);
  });

  it('E239 for a lanes form in a scene without lanes', () => {
    const MOVE = 'tank0 moves with joystick1 speed 1 within field';
    const tank = TANK_ARENA();
    expect(tank).toContain(MOVE);
    for (const line of ['traffic moves within road', 'tank0 hops with joystick1 within field']) {
      expect([line, codesOfSource(tank.replace(MOVE, `${MOVE}\n  ${line}`))]).toEqual([
        line,
        ['E239'],
      ]);
    }
    expect(codesOfSource(tank.replace('when tank0 hits tank1', 'when tank0 hits traffic'))).toEqual(
      ['E239'],
    );
  });

  it("E240 for returns to a lane other than the crosser's start", () => {
    expect(laneCodes('frog returns to start\n\nwhen', 'frog returns to goal\n\nwhen')).toEqual([
      'E240',
    ]);
  });

  it('E241 for when traffic hits frog, with the right order in the hint, and no E204', () => {
    const found = diagnosticsOf(FROG.replace('when frog hits traffic', 'when traffic hits frog'));
    expect(found.map((d) => d.code)).toEqual(['E241']);
    expect(found[0]?.hint).toContain('when frog hits traffic');
  });

  it.each([
    [
      'traffic moved by a joystick',
      'traffic moves within road',
      'traffic moves with joystick1 speed 1 within road',
    ],
    [
      'traffic moved by velocity',
      'traffic moves within road',
      'traffic moves by velocity within road',
    ],
    [
      'traffic moved with an adverb',
      'traffic moves within road',
      'traffic moves vertically within road',
    ],
    ['traffic hopping', 'frog hops with', 'traffic hops with'],
    ['traffic reaching a lane', 'when frog reaches goal:', 'when traffic reaches goal:'],
    ['traffic returning', 'frog returns to start\n\nwhen', 'traffic returns to start\n\nwhen'],
  ])('E241 for %s', (_, from, to) => {
    expect(laneCodes(from, to)).toEqual(['E241']);
  });

  it('E242 for two lanes named goal', () => {
    expect(
      laneCodes('lane color asphalt with car at 0', 'lane goal color asphalt with car at 0'),
    ).toEqual(['E242']);
  });

  it('E203 for a car, or the crosser, at x 160; traffic may stand at 159', () => {
    expect(laneCodes('at 140 color yellow', 'at 160 color yellow')).toEqual(['E203']);
    expect(laneCodes('at 140 color yellow', 'at 159 color yellow')).toEqual([]);
    expect(laneCodes('at 76 in start', 'at 160 in start')).toEqual(['E203']);
  });

  it('E201 and E202 for a lane colour, a car and its colour, and the crosser art', () => {
    expect(laneCodes('lane goal color grass', 'lane goal color sand')).toEqual(['E201']);
    expect(laneCodes('with car at 0 color red', 'with truck at 0 color red')).toEqual(['E202']);
    expect(laneCodes('with car at 0 color red', 'with car at 0 color pink')).toEqual(['E201']);
    expect(laneCodes('actor frog uses frog', 'actor frog uses toad')).toEqual(['E202']);
  });
});

const TANK_ARENA = () => readFileSync(path, 'utf8');
function codesOfSource(text: string): string[] {
  try {
    check(parse(text, 'edited.p1'));
  } catch (error) {
    if (error instanceof P1Error) return error.diagnostics.map((d) => d.code);
    throw error;
  }
  return [];
}
