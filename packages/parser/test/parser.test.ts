import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { P1Error, parse } from '../src/index.ts';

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

  // `check` refused these as `E201 no colour named ""`, after `p1 fmt` had
  // already rewritten them into a different error (cli.test.ts).
  it.each([
    [
      'an actor',
      'actor a uses t at (1, 2) controls joystick1',
      'actor "a"',
      '`actor NAME uses ART',
    ],
    ['a block actor', 'actor a is block 2x4 at (1, 2) velocity (1, 1)', 'actor "a"', 'color C'],
    ['a score', 'score p0 at (60, 2) digits 1 start 3', 'score "p0"', '`score NAME at (X, Y)'],
  ])('refuses %s with no colour, with E116 and the form', (_, line, who, form) => {
    const src = `${header}scene s:\n  background b\n\n  band f:\n    ${line}\n`;
    try {
      parse(src, 't.p1');
      throw new Error('should have thrown');
    } catch (error) {
      if (!(error instanceof P1Error)) throw error;
      expect(error.diagnostics.map((d) => d.code)).toEqual(['E116']);
      expect(error.diagnostics[0]?.message).toBe(`${who} needs a color`);
      expect(error.diagnostics[0]?.hint).toContain(form);
    }
  });

  // The colour's hint gave a block actor the sprite form, `uses ART`.
  it('gives a colourless block actor the block form, not the sprite form', () => {
    const src = `${header}scene s:\n  background b\n\n  band f:\n    actor a is block 2x4 at (1, 2)\n`;
    try {
      parse(src, 't.p1');
      throw new Error('should have thrown');
    } catch (error) {
      if (!(error instanceof P1Error)) throw error;
      const [found] = error.diagnostics;
      expect(found?.code).toBe('E116');
      expect(found?.hint).toContain('`actor NAME is block WxH at (X, Y) color C');
      expect(found?.hint).not.toContain('uses ART');
    }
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

/**
 * Lane crossing, phase A: the `lanes` block and its rule forms
 * (docs/superpowers/specs/2026-12-19-lane-crossing-design.md).
 */
describe('parser: the lanes block', () => {
  const FROG = readFileSync(
    fileURLToPath(new URL('../../../tests/fixtures/p1/frog-crossing-surface.p1', import.meta.url)),
    'utf8',
  );

  /** The design's example with one edit, after asserting the text it edits is there. */
  function edited(from: string, to: string): string {
    expect(FROG).toContain(from); // testing.md 3: a missed edit would test the fixture
    return FROG.replace(from, to);
  }

  /** Every diagnostic code the parser raises, in order; [] when it parses. */
  function parseCodes(src: string): string[] {
    try {
      parse(src, 't.p1');
    } catch (error) {
      if (error instanceof P1Error) return error.diagnostics.map((d) => d.code);
      throw error;
    }
    return [];
  }

  function sceneOf(src: string) {
    const scene = parse(src, 't.p1').decls.find((d) => d.kind === 'scene');
    if (scene?.kind !== 'scene') throw new Error('no scene');
    return scene;
  }

  /** A scene whose only lanes block holds `lines`, each at the lanes block's indent. */
  const lanes = (...lines: string[]) =>
    `${header}\nscene s:\n  background b\n\n  lanes road:\n${lines.map((l) => `    ${l}\n`).join('')}`;

  it('parses a lanes block', () => {
    const scene = sceneOf(FROG);
    expect(scene.bands.map((b) => b.name)).toEqual(['hud']);
    expect(scene.lanes).toHaveLength(1);
    const [road] = scene.lanes;
    expect(road?.name).toBe('road');
    expect(road?.bandsAbove).toBe(1);
    expect(road?.items).toHaveLength(11);
    expect(road?.items.map((i) => i.kind)).toEqual([...Array(10).fill('lane'), 'crosser']);
    expect(road?.items[0]).toMatchObject({
      kind: 'lane',
      name: 'goal',
      height: null,
      color: 'grass',
      traffic: null,
    });
    expect(road?.items[2]).toMatchObject({
      kind: 'lane',
      name: null,
      color: 'asphalt',
      traffic: {
        shape: { kind: 'sprite', sprite: 'car' },
        x: 20,
        color: 'yellow',
        direction: 'left',
        speed: 1,
        copies: { count: 2, spacing: 'close' },
      },
    });
    expect(road?.items[1]).toMatchObject({ traffic: { direction: 'right', copies: null } });
    expect(road?.leading).toEqual([
      'Top to bottom, as they are drawn. No heights: the lanes share what the HUD leaves.',
    ]);
  });

  it('reads height, color and with as keywords, never as a lane name', () => {
    const [road] = sceneOf(lanes('lane height 20 color grass', 'lane color asphalt')).lanes;
    expect(road?.items[0]).toMatchObject({ kind: 'lane', name: null, height: 20 });
    expect(road?.items[1]).toMatchObject({ kind: 'lane', name: null, height: null });
    const [named] = sceneOf(lanes('lane top height 16 color grass')).lanes;
    expect(named?.items[0]).toMatchObject({ name: 'top', height: 16, color: 'grass' });
  });

  it('reads `with block WxH` as block traffic, for the checker to refuse', () => {
    const [road] = sceneOf(
      lanes('lane color asphalt with block 8x6 at 4 color red moving left speed 1'),
    ).lanes;
    expect(road?.items[0]).toMatchObject({
      traffic: { shape: { kind: 'block', width: 8, height: 6 } },
    });
  });

  it('parses the crosser', () => {
    const [road] = sceneOf(FROG).lanes;
    expect(road?.items.at(-1)).toMatchObject({
      kind: 'crosser',
      name: 'frog',
      shape: { kind: 'sprite', sprite: 'frog' },
      x: 76,
      lane: 'start',
      color: 'green',
      controls: 'joystick1',
      velocity: null,
    });
  });

  it('parses the rule forms', () => {
    const decls = parse(FROG, 't.p1').decls;
    const every = decls.find((d) => d.kind === 'everyFrame');
    if (every?.kind !== 'everyFrame') throw new Error('no every frame');
    expect(every.body[0]).toMatchObject({
      kind: 'move',
      actor: 'traffic',
      axes: 'both',
      by: { kind: 'own' },
      within: 'road',
    });
    expect(every.body[1]).toMatchObject({
      kind: 'hop',
      actor: 'frog',
      control: 'joystick1',
      within: 'road',
    });
    const hits = decls.find((d) => d.kind === 'whenHits');
    expect(hits).toMatchObject({ a: 'frog', b: 'traffic' });
    expect(hits?.kind === 'whenHits' && hits.body[1]).toMatchObject({
      kind: 'return',
      actor: 'frog',
      lane: 'start',
    });
    const reaches = decls.find((d) => d.kind === 'whenReaches');
    expect(reaches).toMatchObject({ kind: 'whenReaches', actor: 'frog', lane: 'goal' });
    expect(reaches?.kind === 'whenReaches' && reaches.body.map((s) => s.kind)).toEqual([
      'addAssign',
      'return',
    ]);
  });

  it('E137 for a playfield, or anything else but a lane or the crosser, in a lanes block', () => {
    expect(parseCodes(lanes('lane color grass'))).toEqual([]);
    expect(
      parseCodes(lanes('lane color grass', 'playfield border thickness 8, mode reflect, color c')),
    ).toContain('E137');
    expect(parseCodes(lanes('lane color grass', 'score p0 at (60, 2) color c'))).toContain('E137');
  });

  it.each([
    ['moving up', 'moving right', 'moving up'],
    ['copies 2 sideways', 'copies 2 close', 'copies 2 sideways'],
    ['a lane without color', 'lane goal color grass', 'lane goal'],
    ['a lane with only a height', 'lane goal color grass', 'lane goal height 16'],
    ['traffic without a speed', 'moving right speed 1\n', 'moving right\n'],
  ])('E138 for %s', (_, from, to) => {
    expect(parseCodes(FROG)).toEqual([]);
    expect(parseCodes(edited(from, to))).toContain('E138');
  });

  it('E117 for a crosser at (76, 100), with a hint that a crosser has a lane', () => {
    try {
      parse(edited('at 76 in start', 'at (76, 100)'), 't.p1');
      throw new Error('should have thrown');
    } catch (error) {
      const [found] = (error as P1Error).diagnostics;
      expect(found?.code).toBe('E117');
      expect(found?.hint).toContain('a crosser has a lane, not a y: `at X in LANE`');
    }
  });

  // `in color green` read `color` as the lane and refused `green` as an unknown
  // attribute (E118); `in height color green` and `in with color green` parsed.
  it.each(['color', 'height', 'with'])(
    'E117 for a crosser "in %s", a word that opens a lane, not a lane',
    (word) => {
      const src = edited(
        'in start color green',
        `in ${word === 'color' ? '' : `${word} `}color green`,
      );
      try {
        parse(src, 't.p1');
        throw new Error('should have thrown');
      } catch (error) {
        if (!(error instanceof P1Error)) throw error;
        expect(error.diagnostics.map((d) => d.code)).toEqual(['E117']);
        const [found] = error.diagnostics;
        expect(found?.message).toBe(
          `expected a lane after "in", found "${word}", which opens a lane's attributes`,
        );
        expect(found?.hint).toContain('`at X in LANE`');
      }
    },
  );

  it('E116 for a crosser with no colour, naming the crosser form', () => {
    try {
      parse(edited('in start color green', 'in start'), 't.p1');
      throw new Error('should have thrown');
    } catch (error) {
      if (!(error instanceof P1Error)) throw error;
      expect(error.diagnostics.map((d) => d.code)).toEqual(['E116']);
      expect(error.diagnostics[0]?.message).toBe('actor "frog" needs a color');
      expect(error.diagnostics[0]?.hint).toContain('`actor NAME uses ART at X in LANE color C');
    }
  });

  it('E110 for color twice on the crosser', () => {
    expect(parseCodes(edited('color green', 'color green color red'))).toEqual(['E110']);
  });

  it('still parses a block crosser and a crosser velocity, for the checker to refuse', () => {
    const src = edited('actor frog uses frog at 76', 'actor frog is block 8x8 at 76');
    expect(sceneOf(src).lanes[0]?.items.at(-1)).toMatchObject({
      kind: 'crosser',
      shape: { kind: 'block', width: 8, height: 8 },
    });
    const fast = edited('controls joystick1\n', 'controls joystick1 velocity (1, 1)\n');
    expect(sceneOf(fast).lanes[0]?.items.at(-1)).toMatchObject({ velocity: { vx: 1, vy: 1 } });
  });

  it('E133 for hops or returns missing with, within or to', () => {
    // The fixture parses clean, so the E133 is the edit's. Before the lanes
    // forms existed, `traffic moves within road` raised E133 by itself.
    expect(parseCodes(FROG)).toEqual([]);
    const first = (from: string, to: string) => parseCodes(edited(from, to))[0];
    expect(first('frog hops with joystick1', 'frog hops joystick1')).toBe('E133');
    expect(first('joystick1 within road', 'joystick1 road')).toBe('E133');
    expect(first('frog returns to start\n\nwhen', 'frog returns start\n\nwhen')).toBe('E133');
  });
});
