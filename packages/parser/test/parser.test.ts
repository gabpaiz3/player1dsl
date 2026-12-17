import { describe, expect, it } from 'vitest';
import { parse } from '../src/index.ts';

const header = 'game "Tank Arena"\ntarget ntsc\ncartridge 4k\n';

describe('parser', () => {
  it('parses the header declarations', () => {
    const program = parse(header, 't.p1');
    expect(program.decls.map((d) => d.kind)).toEqual(['game', 'target', 'cartridge']);
  });

  it('parses a palette block', () => {
    const program = parse(`${header}palette arena:\n  walls = $0E\n  tank0 = $46\n`, 't.p1');
    const palette = program.decls.find((d) => d.kind === 'palette');
    expect(palette?.kind === 'palette' && palette.entries.map((e) => [e.name, e.value])).toEqual([
      ['walls', 0x0e],
      ['tank0', 0x46],
    ]);
  });

  it('parses sprite pixel rows into bytes, MSB leftmost', () => {
    const src = `${header}sprite tank 8x2:\n  X.......\n  ..XX....\n`;
    const sprite = parse(src, 't.p1').decls.find((d) => d.kind === 'sprite');
    expect(sprite?.kind === 'sprite' && sprite.rows).toEqual([0b10000000, 0b00110000]);
  });

  it('rejects a sprite row whose width does not match the declaration', () => {
    expect(() => parse(`${header}sprite tank 8x1:\n  X..\n`, 't.p1')).toThrow(/E1\d\d/);
  });

  it('rejects a sprite whose row count does not match the declared height', () => {
    expect(() => parse(`${header}sprite tank 8x4:\n  X.......\n`, 't.p1')).toThrow(/E1\d\d/);
  });

  it('parses a band with a playfield, an actor and a score', () => {
    const src =
      `${header}scene arena:\n  background sky\n\n` +
      '  band hud height 12:\n    score p0 at (60, 2) digits 1 start 3 color hud\n\n' +
      '  band field:\n' +
      '    playfield border thickness 8, mode reflect, color walls\n' +
      '    actor tank0 uses tank at (40, 120) color red controls joystick1\n';
    const scene = parse(src, 't.p1').decls.find((d) => d.kind === 'scene');
    if (scene?.kind !== 'scene') throw new Error('no scene');
    expect(scene.bands.map((b) => [b.name, b.height])).toEqual([
      ['hud', 12],
      ['field', null],
    ]);
    expect(scene.bands[1]?.items.map((i) => i.kind)).toEqual(['playfield', 'actor']);
  });

  it('reads every playfield attribute regardless of order', () => {
    const src =
      `${header}scene s:\n  background sky\n\n  band f:\n` +
      '    playfield border color walls, mode reflect, thickness 8\n';
    const scene = parse(src, 't.p1').decls.find((d) => d.kind === 'scene');
    const pf = scene?.kind === 'scene' ? scene.bands[0]?.items[0] : undefined;
    expect(pf?.kind === 'playfield' && [pf.thickness, pf.mode, pf.color]).toEqual([
      8,
      'reflect',
      'walls',
    ]);
  });

  it('rejects a repeated attribute rather than silently taking the last', () => {
    const src =
      `${header}scene s:\n  background sky\n\n  band f:\n` +
      '    playfield border thickness 8, thickness 4, mode reflect, color walls\n';
    expect(() => parse(src, 't.p1')).toThrow(/E110/);
  });

  it('parses an actor without a controller', () => {
    const src = `${header}scene s:\n  background sky\n\n  band f:\n    actor rock uses r at (1, 2) color c\n`;
    const scene = parse(src, 't.p1').decls.find((d) => d.kind === 'scene');
    const actor = scene?.kind === 'scene' ? scene.bands[0]?.items[0] : undefined;
    expect(actor?.kind === 'actor' && actor.controls).toBeNull();
  });

  it('parses rules', () => {
    const src =
      `${header}every frame:\n  tank0 moves with joystick1 speed 1 within field\n\n` +
      'when tank0 hits tank1:\n  score p0 += 1\n';
    const kinds = parse(src, 't.p1').decls.map((d) => d.kind);
    expect(kinds).toContain('everyFrame');
    expect(kinds).toContain('whenHits');
  });

  it('parses a move statement into its parts', () => {
    const src = `${header}every frame:\n  tank0 moves with joystick1 speed 2 within field\n`;
    const rule = parse(src, 't.p1').decls.find((d) => d.kind === 'everyFrame');
    const stmt = rule?.kind === 'everyFrame' ? rule.body[0] : undefined;
    expect(stmt).toMatchObject({
      kind: 'move',
      actor: 'tank0',
      axes: 'both',
      by: { kind: 'control', control: 'joystick1', speed: { kind: 'number', value: 2 } },
      within: 'field',
    });
  });

  it('parses unary minus as a negation of its operand', () => {
    const src = `${header}every frame:\n  puck.vx = -puck.vx\n`;
    const rule = parse(src, 't.p1').decls.find((d) => d.kind === 'everyFrame');
    const stmt = rule?.kind === 'everyFrame' ? rule.body[0] : undefined;
    expect(stmt?.kind).toBe('assign');
    if (stmt?.kind !== 'assign') return;
    expect(stmt.target).toMatchObject({
      kind: 'member',
      target: 'puck',
      member: 'vx',
      dotted: true,
    });
    expect(stmt.value).toMatchObject({
      kind: 'negate',
      operand: { kind: 'member', target: 'puck', member: 'vx', dotted: true },
    });
  });

  /**
   * `puck.vx = 1` failed with E134 until phase A: after the first name the
   * statement parser knew only the spaced `score p0` form, so the `.` met the
   * `=` it expected.
   */
  it('parses a dotted assignment target', () => {
    const src = `${header}every frame:\n  puck.x = 80\n`;
    const rule = parse(src, 't.p1').decls.find((d) => d.kind === 'everyFrame');
    const stmt = rule?.kind === 'everyFrame' ? rule.body[0] : undefined;
    expect(stmt).toMatchObject({
      kind: 'assign',
      target: { kind: 'member', target: 'puck', member: 'x', dotted: true },
      value: { kind: 'number', value: 80 },
    });
  });

  it('parses a block actor with a velocity', () => {
    const src =
      `${header}scene s:\n  background b\n\n  band field:\n` +
      '    actor puck is block 2x4 at (80, 96) color white velocity (1, -1)\n';
    const scene = parse(src, 't.p1').decls.find((d) => d.kind === 'scene');
    const actor = scene?.kind === 'scene' ? scene.bands[0]?.items[0] : undefined;
    expect(actor).toMatchObject({
      kind: 'actor',
      name: 'puck',
      shape: { kind: 'block', width: 2, height: 4 },
      x: 80,
      y: 96,
      color: 'white',
      controls: null,
      velocity: { vx: 1, vy: -1 },
    });
  });

  it('gives a sprite actor a sprite shape and no velocity', () => {
    const src =
      `${header}scene s:\n  background b\n\n  band field:\n` +
      '    actor tank0 uses tank at (40, 120) color red controls joystick1\n';
    const scene = parse(src, 't.p1').decls.find((d) => d.kind === 'scene');
    const actor = scene?.kind === 'scene' ? scene.bands[0]?.items[0] : undefined;
    expect(actor).toMatchObject({
      shape: { kind: 'sprite', sprite: 'tank' },
      controls: 'joystick1',
      velocity: null,
    });
  });

  it('rejects an actor that is something other than a block', () => {
    const src = `${header}scene s:\n  background b\n\n  band f:\n    actor a is circle 2x4 at (1, 2)\n`;
    expect(() => parse(src, 't.p1')).toThrow(/E117/);
  });

  it('parses the vertical and horizontal adverbs on a move', () => {
    const src =
      `${header}every frame:\n` +
      '  paddle0 moves vertically with joystick1 speed 1 within field\n' +
      '  paddle1 moves horizontally with joystick2 speed 1 within field\n' +
      '  tank0 moves with joystick1 speed 1 within field\n';
    const rule = parse(src, 't.p1').decls.find((d) => d.kind === 'everyFrame');
    const body = rule?.kind === 'everyFrame' ? rule.body : [];
    expect(body).toHaveLength(3);
    expect(body.map((stmt) => stmt.kind === 'move' && stmt.axes)).toEqual([
      'vertical',
      'horizontal',
      'both',
    ]);
  });

  it('parses a move by velocity', () => {
    const src = `${header}every frame:\n  puck moves by velocity within field\n  puck moves vertically by velocity within field\n`;
    const rule = parse(src, 't.p1').decls.find((d) => d.kind === 'everyFrame');
    const body = rule?.kind === 'everyFrame' ? rule.body : [];
    expect(body).toHaveLength(2);
    expect(body[0]).toMatchObject({
      kind: 'move',
      actor: 'puck',
      axes: 'both',
      by: { kind: 'velocity' },
      within: 'field',
    });
    expect(body[1]).toMatchObject({ axes: 'vertical', by: { kind: 'velocity' } });
  });

  /**
   * The adverb was looked up in a plain object, so `toString` found
   * Object.prototype's function: the move parsed with `axes` set to it, and
   * `p1 fmt` rewrote the file as `moves undefinedwith`.
   */
  it('takes no adverb from Object.prototype', () => {
    expect(() =>
      parse(
        `${header}every frame:\n  tank0 moves toString with joystick1 speed 1 within field\n`,
        't.p1',
      ),
    ).toThrow(/E133/);
  });

  it.each([
    ['velocity', 'velocity (1, 1) velocity (1, -1)'],
    ['color', 'color red color blue'],
    ['controls', 'controls joystick1 controls joystick2'],
  ])('rejects an actor setting %s twice with E110', (_, attributes) => {
    const src = `${header}scene s:\n  background b\n\n  band f:\n    actor a uses t at (1, 2) ${attributes}\n`;
    expect(() => parse(src, 't.p1')).toThrow(/E110/);
  });

  it('rejects a move by anything but velocity', () => {
    expect(() =>
      parse(`${header}every frame:\n  puck moves by magic within field\n`, 't.p1'),
    ).toThrow(/E133/);
  });

  it('parses an edge event with one or more edges', () => {
    const src =
      `${header}when puck touches field top or bottom:\n  puck.vy = -puck.vy\n\n` +
      'when puck touches field left:\n  score p1 += 1\n';
    const rules = parse(src, 't.p1').decls.filter((d) => d.kind === 'whenTouches');
    expect(rules).toHaveLength(2);
    expect(rules[0]).toMatchObject({ actor: 'puck', band: 'field', edges: ['top', 'bottom'] });
    expect(rules[1]).toMatchObject({ actor: 'puck', band: 'field', edges: ['left'] });
    expect(rules[1]?.kind === 'whenTouches' && rules[1].body).toHaveLength(1);
  });

  it('rejects an edge that is not top, bottom, left or right', () => {
    expect(() =>
      parse(`${header}when puck touches field middle:\n  score p1 += 1\n`, 't.p1'),
    ).toThrow(/E136/);
  });

  it('rejects an edge named twice in one rule', () => {
    expect(() =>
      parse(`${header}when puck touches field top or top:\n  score p1 += 1\n`, 't.p1'),
    ).toThrow(/E110/);
  });

  it('rejects a when rule that neither hits nor touches', () => {
    expect(() => parse(`${header}when puck leaves field left:\n  score p1 += 1\n`, 't.p1')).toThrow(
      /E131/,
    );
  });

  it('attaches leading comments to the declaration below them', () => {
    const src = `# first line\n# second line\ngame "T"\ntarget ntsc\ncartridge 4k\n`;
    const game = parse(src, 't.p1').decls[0];
    expect(game?.leading).toEqual(['first line', 'second line']);
  });

  it('keeps comments that follow the last declaration', () => {
    expect(parse(`${header}# afterword\n`, 't.p1').trailing).toEqual(['afterword']);
  });

  it('points a diagnostic at the offending token', () => {
    try {
      parse(`${header}cartridge\n`, 't.p1');
      throw new Error('should have thrown');
    } catch (error) {
      const diagnostics = (error as { diagnostics?: { span: { line: number } }[] }).diagnostics;
      expect(diagnostics?.[0]?.span.line).toBe(4);
    }
  });

  it('reports more than one error in a single run', () => {
    try {
      parse('game\ntarget\n', 't.p1');
      throw new Error('should have thrown');
    } catch (error) {
      const diagnostics = (error as { diagnostics?: unknown[] }).diagnostics ?? [];
      expect(diagnostics.length).toBeGreaterThan(1);
    }
  });
});
