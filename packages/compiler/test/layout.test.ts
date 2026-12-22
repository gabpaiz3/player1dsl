import { readFileSync } from 'node:fs';
import { type Diagnostic, P1Error, parse } from '@player1dsl/parser';
import { LANES_NO_HUD_ENTRY_LINES } from '@player1dsl/runtime';
import { describe, expect, it } from 'vitest';
import { checkLayout, kernelObjects } from '../src/build.ts';
import { check } from '../src/check.ts';
import { laneArt } from '../src/lanes.ts';
import { sharedLatches } from '../src/latches.ts';
import { bindObjects, layout } from '../src/layout.ts';
import { buildLedger } from '../src/ledger.ts';
import {
  addSprite,
  edit,
  lanes,
  NO_HUD,
  ONE_LANE,
  REFERENCE,
  read,
  resize,
  rules,
} from './support/lane-scenes.ts';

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
 * Lane crossing, phase C: a lanes block is laid out below its band of scores.
 * Phase A refused every one with E515 here; phase C narrows E515 to shared
 * lanes shorter than their art (the ledger's), and adds the refusals below. A
 * test for one code uses a scene that passes every earlier stage: layout()
 * raises E502 (phase C raised E518 for a scene with no band; C2 draws it and retired the code), buildLedger E503, E504 and E515, and checkLayout E516
 * and E517 together.
 */
describe('layout: a lanes block', () => {
  const game = (text: string) => check(parse(text, 'lanes.p1'));
  /** layout, the ledger and checkLayout, as p1 check runs them. */
  const accepted = (text: string) => {
    const g = game(text);
    const ir = layout(g.scene, g.sprites);
    const ledger = buildLedger(ir);
    checkLayout(g, ir, ledger);
    return { game: g, ir, ledger };
  };
  /** The diagnostics a stage refuses with, or [] if nothing does. */
  const refused = (run: () => unknown): Diagnostic[] => {
    try {
      run();
      return [];
    } catch (error) {
      if (error instanceof P1Error) return [...error.diagnostics];
      throw error;
    }
  };

  // Phase C refused this scene with E518; phase C2 draws it. Without a HUD,
  // visible line 0 is one entry line (LaneLines' first WSYNC ends it), and the
  // crosser is placed in vertical blank, as a first band's objects are.
  it('lays out a scene with no band: one entry line, the crosser in vertical blank', () => {
    expect(LANES_NO_HUD_ENTRY_LINES).toBe(1);
    const { game: g, ir, ledger } = accepted(read(NO_HUD));
    expect(ir.rowGroups[0]).toMatchObject({ kind: 'lane-entry', lines: LANES_NO_HUD_ENTRY_LINES });
    expect(ir.vblank.map((b) => [b.holder, b.object, b.band])).toEqual([['frog', 'p0', 'road']]);
    expect(ir.bindings.map((b) => [b.holder, b.object, b.band])).toEqual([
      ['frog', 'p0', 'road'],
      ['traffic', 'p1', 'road'],
    ]);
    expect(kernelObjects(ir, g.scene)).toBe(2);
    // The predicted frame, in frame lines: 1 entry line, lanes of 18, lane 7
    // of 9, the start of 24 (lanes-no-hud.asm's header).
    expect(ledger.rows.map((r) => [r.kind, r.lane ?? null, r.lines, r.firstLine])).toEqual([
      ['lane-entry', null, 1, 40],
      ['lane', 0, 18, 41],
      ['lane-boundary', 1, 2, 59],
      ['lane', 1, 18, 61],
      ['lane-boundary', 2, 2, 79],
      ['lane', 2, 18, 81],
      ['lane-boundary', 3, 2, 99],
      ['lane', 3, 18, 101],
      ['lane', 4, 18, 119],
      ['lane-boundary', 5, 2, 137],
      ['lane', 5, 18, 139],
      ['lane-boundary', 6, 2, 157],
      ['lane', 6, 18, 159],
      ['lane-boundary', 7, 2, 177],
      ['lane', 7, 9, 179],
      ['lane-boundary', 8, 2, 188],
      ['lane', 8, 18, 190],
      ['lane', 9, 24, 208],
    ]);
  });

  it('E502 for a HUD with no height beside lanes, naming the lanes block', () => {
    const found = refused(() =>
      layout(game(edit(read(REFERENCE), 'band hud height 12:', 'band hud:')).scene),
    );
    expect(found.map((d) => d.code)).toEqual(['E502']);
    expect(found[0]?.message).toContain('"road"');
    expect(found[0]?.message).toContain('"hud"');
    // The known-positive: the same scene with its height.
    expect(() => accepted(read(REFERENCE))).not.toThrow();
  });

  // Lane 7 at height 16 holds a 16-row truck; every other lane keeps the 8-row
  // car. The shared lanes are (192 - 12 - 3 - 14 - 16) / 9 = 16 lines and the
  // start 19, so E515 does not fire first.
  const truck = (rows: number) =>
    addSprite(
      edit(
        read(REFERENCE),
        'lane height 9 color tarmac with car at 120',
        'lane height 16 color tarmac with truck at 120',
      ),
      'truck',
      rows,
    );

  it('E516 for art as tall as its authored lane', () => {
    const found = refused(() => accepted(truck(16)));
    expect(found.map((d) => d.code)).toEqual(['E516']);
    expect(found[0]?.message).toBe(
      'sprite "truck" is 16 rows, and lane 7 is 16 lines; art must be shorter than its lane',
    );
    expect(found[0]?.hint).toBe(
      'art is centred with at least one blank row below it, so a lane of H lines holds art of at most H - 1 rows',
    );
    expect(() => accepted(truck(15))).not.toThrow();
    // A 15-row crosser too: the shortest lane is 16 lines.
    expect(() => accepted(resize(truck(15), 'frog', 15))).not.toThrow();
  });

  it('E516 for a crosser as tall as the shortest lane', () => {
    const found = refused(() => accepted(resize(read(REFERENCE), 'frog', 9)));
    expect(found.map((d) => d.code)).toEqual(['E516']);
    expect(found[0]?.message).toBe(
      'sprite "frog" is 9 rows, and lane 7 is 9 lines; art must be shorter than its lane',
    );
    expect(() => accepted(resize(read(REFERENCE), 'frog', 8))).not.toThrow();
  });

  it('names a named lane in E516', () => {
    const found = refused(() =>
      accepted(
        resize(
          edit(read(REFERENCE), 'lane start color grass', 'lane start height 10 color grass'),
          'frog',
          10,
        ),
      ),
    );
    expect(found.map((d) => d.message)).toContain(
      'sprite "frog" is 10 rows, and lane 9 ("start") is 10 lines; art must be shorter than its lane',
    );
  });

  it('E510 for a crosser at x 150, and traffic at 159 accepted', () => {
    const found = refused(() =>
      layout(
        game(edit(read(REFERENCE), 'actor frog uses frog at 76', 'actor frog uses frog at 150'))
          .scene,
      ),
    );
    expect(found.map((d) => d.code)).toEqual(['E510']);
    expect(found[0]?.message).toContain('frog');
    expect(() =>
      accepted(edit(read(REFERENCE), 'with car at 140', 'with car at 159')),
    ).not.toThrow();
  });

  // With no HUD the crosser is placed in vertical blank by the same
  // PosObjectX, so x 150 would cost a third line there: a 263-line frame.
  it('E510 for a crosser at x 150 with no HUD', () => {
    const found = refused(() =>
      layout(
        game(edit(read(NO_HUD), 'actor frog uses frog at 76', 'actor frog uses frog at 150')).scene,
      ),
    );
    expect(found.map((d) => d.code)).toEqual(['E510']);
    expect(found[0]?.message).toContain('frog is at x 150');
    expect(() =>
      accepted(edit(read(NO_HUD), 'actor frog uses frog at 76', 'actor frog uses frog at 149')),
    ).not.toThrow();
  });

  it("binds the crosser to P0 and traffic to P1, in the lanes block's band", () => {
    const { ir } = accepted(read(REFERENCE));
    expect(ir.bindings.map((b) => [b.holder, b.object, b.band])).toEqual([
      ['score p0', 'p0', 'hud'],
      ['score p1', 'p1', 'hud'],
      ['frog', 'p0', 'road'],
      ['traffic', 'p1', 'road'],
    ]);
    // The crosser is placed after the HUD, not in vertical blank.
    expect(ir.vblank.map((b) => b.holder)).toEqual(['score p0', 'score p1']);
    expect(kernelObjects(ir, game(read(REFERENCE)).scene)).toBe(2);
  });

  const twoLanes = rules(
    lanes(read(REFERENCE), ['lane goal color grass', 'lane start color grass']),
    'when frog hits traffic:\n  score p1 += 1\n',
  );

  it('binds traffic to P1 when no lane has traffic', () => {
    const { game: g, ir } = accepted(twoLanes);
    expect(ir.bindings.find((b) => b.holder === 'traffic')?.object).toBe('p1');
    expect(sharedLatches(g, ir)).toEqual([]);
  });

  // Blank 120; the frog 56 + 8 + 56; the car, in the 20-line lane, 6 + 8 + 6.
  // 12 + 3 + 120 + 2 + 20 + 35 = 192, so E503 does not fire first.
  const threeLanes = (car: number) =>
    resize(
      rules(
        lanes(read(REFERENCE), [
          'lane goal height 120 color grass',
          'lane height 20 color asphalt with car at 0 color red moving right speed 1',
          'lane start height 35 color grass',
        ]),
      ),
      'car',
      car,
    );

  it('E516 and E517 are reported together', () => {
    const found = refused(() => accepted(threeLanes(20)));
    expect(found.map((d) => d.code)).toEqual(['E516', 'E517']);
    expect(found[0]?.message).toContain('sprite "car" is 20 rows, and lane 1 is 20 lines');
    expect(found[1]?.message).toContain('260');
  });

  // Review Focus 4.
  it('E517 for one lane after a HUD', () => {
    const found = refused(() => accepted(read(ONE_LANE)));
    expect(found.map((d) => d.code)).toEqual(['E517']);
    expect(found[0]?.message).toContain('354');
    expect(found[0]?.message).toContain('"road"');
    const one = game(read(ONE_LANE));
    expect(buildLedger(layout(one.scene, one.sprites)).rows.at(-1)?.lines).toBe(177);
  });

  it('accepts two lanes, of 88 and 89 lines, in 178 bytes of art', () => {
    const { game: g, ledger } = accepted(twoLanes);
    expect(ledger.rows.filter((r) => r.kind === 'lane').map((r) => r.lines)).toEqual([88, 89]);
    expect(laneArt(g, ledger).bytes).toBe(178);
    expect(laneArt(accepted(read(REFERENCE)).game, accepted(read(REFERENCE)).ledger).bytes).toBe(
      53,
    );
  });

  it('E517 for authored heights whose art outgrows the page while every lane is under 128', () => {
    const found = refused(() => accepted(threeLanes(8)));
    expect(found.map((d) => d.code)).toEqual(['E517']);
    expect(found[0]?.message).toContain('260');
  });

  it('lays out a scene without lanes as before', () => {
    expect(tankArena().scene.lanes).toBeNull();
    expect(layout(tankArena().scene).rowGroups.length).toBeGreaterThan(0);
  });
});
