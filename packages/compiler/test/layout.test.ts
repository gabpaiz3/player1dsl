import { readFileSync } from 'node:fs';
import { type P1Error, parse } from '@player1dsl/parser';
import { describe, expect, it } from 'vitest';
import { check } from '../src/check.ts';
import { bindObjects, layout } from '../src/layout.ts';

const SOURCE = 'examples/tank-arena/tank-arena.p1';

function tankArena() {
  return check(parse(readFileSync(SOURCE, 'utf8'), SOURCE));
}

describe('bindObjects', () => {
  it('gives each band its own claim on the two player objects', () => {
    const bindings = bindObjects(tankArena().scene);

    // The HUD digits and the tanks are DIFFERENT logical holders competing for
    // the SAME two TIA objects -- that competition is exactly why the band
    // boundary costs 5 scanlines. A binding model that gave scores their own
    // objects would compute a boundary cost of zero and a 197-line frame.
    expect(bindings.filter((b) => b.band === 'hud').map((b) => [b.holder, b.object])).toEqual([
      ['score p0', 'p0'],
      ['score p1', 'p1'],
    ]);
    expect(bindings.filter((b) => b.band === 'field').map((b) => [b.holder, b.object])).toEqual([
      ['tank0', 'p0'],
      ['tank1', 'p1'],
    ]);
  });

  it('carries a span on every binding so a diagnostic can point at one', () => {
    const bindings = bindObjects(tankArena().scene);
    expect(bindings).toHaveLength(4); // the extraction found something (testing.md 3)
    for (const binding of bindings) {
      expect(binding.span.file).toBe(SOURCE);
      expect(binding.span.line).toBeGreaterThan(0);
    }
  });

  it('rejects a band needing more movable objects than the hardware has', () => {
    const scene = tankArena().scene;
    const [tank0] = scene.actors;
    if (!tank0) throw new Error('the example lost its actors; this test proves nothing');
    const crowded = { ...scene, actors: [...scene.actors, { ...tank0, name: 'tank2' }] };
    expect(() => bindObjects(crowded)).toThrow(/E501/);
  });

  /**
   * A block is drawn by the ball. Before E508 (phase A) a band with one tank
   * and one block bound the block to P1 as if it were a sprite; until phase C,
   * E508 refused every block, because nothing bound the ball.
   */
  it("binds a band's block to the ball, beside its players", () => {
    const { withBlock } = tankAndBlock();
    expect(bindObjects(withBlock).map((b) => [b.band, b.holder, b.object])).toEqual([
      ['hud', 'score p0', 'p0'],
      ['hud', 'score p1', 'p1'],
      ['field', 'tank0', 'p0'],
      ['field', 'puck', 'ball'],
    ]);
  });

  /** E508, narrowed: the ball is one object, so a band's second block has none. */
  it('refuses a second block in one band with E508, naming it', () => {
    const { withBlock, block } = tankAndBlock();
    const second = { ...block, name: 'puck2' };
    const crowded = { ...withBlock, actors: [...withBlock.actors, second] };
    expect(() => bindObjects(withBlock)).not.toThrow(); // the second block is what is refused
    expect(() => bindObjects(crowded)).toThrow(/E508.*puck2/s);
  });

  /**
   * E509. The ball draws in COLUPF and its width sits in CTRLPF, both written
   * once per scene. tank-arena's walls are $0E, so a white block agrees with
   * them and a red one does not.
   */
  it('refuses a block whose colour differs from the playfield, with E509', () => {
    const { withBlock, block } = tankAndBlock();
    const walls = withBlock.playfields[0]?.color;
    expect(walls).toBe(0x0e);
    const red = { ...withBlock, actors: [withBlock.actors[0], { ...block, color: 0x46 }] };
    expect(() => bindObjects(withBlock)).not.toThrow();
    expect(() => bindObjects(red as typeof withBlock)).toThrow(/E509.*COLUPF/s);
  });

  it('refuses two blocks in different bands that disagree on colour or width, with E509', () => {
    // In a third band of its own: beside the HUD's scores it would be E511.
    const { withBlock: base, block } = tankAndBlock();
    const court = { name: 'court', height: 20, span: block.span };
    const withBlock = { ...base, bands: [...base.bands, court] };
    const inHud = { ...block, name: 'puck2', band: 'court' };
    const agree = { ...withBlock, actors: [...withBlock.actors, inHud] };
    expect(() => bindObjects(agree)).not.toThrow(); // one block per band, alike: fine
    const recolour = {
      ...agree,
      playfields: [],
      actors: [...withBlock.actors, { ...inHud, color: 0x46 }],
    };
    expect(() => bindObjects(recolour)).toThrow(/E509.*colours/s);
    const widen = {
      ...agree,
      actors: [
        ...withBlock.actors,
        { ...inHud, shape: { kind: 'block', width: 4, height: 4 } } as const,
      ],
    };
    expect(() => bindObjects(widen)).toThrow(/E509.*wide/s);
  });

  /**
   * The ball kernel writes no playfield, so a walled band with a ball has no
   * kernel. Refused by the selector, rather than drawn without its side walls.
   */
  it('refuses a ball in a band with a playfield, with E601', () => {
    const { withBlock } = tankAndBlock();
    expect(() => layout(withBlock)).toThrow(/E601.*the ball and a playfield/s);
  });
});

/** tank-arena with tank1 replaced by a white 2x4 block, in the walls' colour. */
function tankAndBlock() {
  const scene = tankArena().scene;
  const [tank0, tank1] = scene.actors;
  if (!tank0 || !tank1) throw new Error('the example lost its actors; this test proves nothing');
  const block = {
    ...tank1,
    name: 'puck',
    color: 0x0e,
    shape: { kind: 'block', width: 2, height: 4 },
  } as const;
  return { withBlock: { ...scene, actors: [tank0, block] }, block };
}

describe('layout', () => {
  // The decomposition the ledger consumes. Every line count here comes from
  // template data or from the source; none is arithmetic done in the compiler.
  it('decomposes tank-arena into the row groups the reference kernel has', () => {
    const groups = layout(tankArena().scene).rowGroups;
    expect(groups.map((g) => [g.band, g.kind, g.template, g.lines])).toEqual([
      ['hud', 'glyphs', 'bcd-score-band', 12],
      ['field', 'transition', null, 6],
      ['field', 'run', 'solid-run', 8],
      ['field', 'entry', 'two-sprite-static-field', 1],
      ['field', 'loop', 'two-sprite-static-field', 'remainder'],
      ['field', 'run', 'solid-run', 8],
    ]);
  });

  // The transition is charged to the band being ENTERED, and only when the
  // objects actually have to move. A scene whose first band is also its only
  // band must not be charged one.
  it('charges no transition before the first band', () => {
    const groups = layout(tankArena().scene).rowGroups;
    expect(groups.filter((g) => g.band === 'hud' && g.kind === 'transition')).toEqual([]);
  });

  it('marks exactly one row group as taking the remainder', () => {
    const groups = layout(tankArena().scene).rowGroups;
    expect(groups.filter((g) => g.lines === 'remainder')).toHaveLength(1);
  });

  it('records where each line count came from', () => {
    const byKind = new Map(layout(tankArena().scene).rowGroups.map((g) => [g.kind, g.source]));
    expect(byKind.get('glyphs')).toBe('authored'); // band hud height 12
    expect(byKind.get('run')).toBe('authored'); // playfield border thickness 8
    expect(byKind.get('transition')).toBe('derived'); // repositionLines(2)
    expect(byKind.get('entry')).toBe('template'); // two-sprite-static-field
    expect(byKind.get('loop')).toBe('solved'); // the remainder
  });
});

/**
 * E511. A band's scores and its actors are drawn by different kernels, and
 * nothing draws both. Before this, a borderless band holding both took the
 * field path: its scores were bound to P0/P1 and never drawn, and its actors
 * were drawn through whichever GRP their index named -- a 262-line frame with
 * no diagnostic. A walled band holding both was wrong the same way on main.
 */
describe('a band holding both scores and actors', () => {
  it('refuses a block beside the HUD scores', () => {
    const { withBlock, block } = tankAndBlock();
    const inHud = { ...block, name: 'puck', band: 'hud' };
    const tank0 = withBlock.actors[0];
    if (!tank0) throw new Error('the example lost its actors; this test proves nothing');
    const scene = { ...withBlock, playfields: [], actors: [tank0, inHud] };
    expect(() => bindObjects(scene)).toThrow(/E511.*"hud"/s);
  });

  it('refuses a score in a walled field beside its tanks', () => {
    const scene = tankArena().scene;
    const [p0, p1] = scene.scores;
    const [tank0] = scene.actors;
    if (!p0 || !p1 || !tank0)
      throw new Error('the example lost its holders; this test proves nothing');
    // One tank, so the field binds two objects and E501 cannot be what fires.
    const mixed = { ...scene, scores: [p0, { ...p1, band: 'field' }], actors: [tank0] };
    expect(() => bindObjects(scene)).not.toThrow(); // the move is what is refused
    expect(() => bindObjects(mixed)).toThrow(/E511.*"field"/s);
  });
});

/**
 * Lane crossing, phase A: no kernel draws a lanes block yet, so the layout
 * refuses every one, as E508 refused every block until rally's phase C. Phase
 * C narrows E515 to "more lanes than fit".
 */
describe('layout: a lanes block', () => {
  const FROG = 'tests/fixtures/p1/frog-crossing-surface.p1';

  it("E515 from layout() for the fixture's lanes block, at the block", () => {
    const text = readFileSync(FROG, 'utf8');
    const game = check(parse(text, FROG));
    expect(game.scene.lanes?.name).toBe('road'); // the checker let it through to here
    try {
      layout(game.scene);
      throw new Error('should have thrown');
    } catch (error) {
      const found = (error as P1Error).diagnostics;
      expect(found?.map((d) => d.code)).toEqual(['E515']);
      expect(found?.[0]?.message).toContain('"road"');
      const line = text.split(/\r?\n/).indexOf('  lanes road:') + 1;
      expect(line).toBeGreaterThan(0);
      expect(found?.[0]?.span).toMatchObject({ file: FROG, line });
    }
  });

  it('lays out a scene without lanes as before', () => {
    expect(tankArena().scene.lanes).toBeNull();
    expect(layout(tankArena().scene).rowGroups.length).toBeGreaterThan(0);
  });
});
