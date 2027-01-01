/**
 * The game IR projected onto hardware.
 *
 * SPEC 5.1's asymmetry becomes concrete here: an actor's x becomes RESPx/HMPx
 * state, while its y becomes a constraint on the selected kernel's per-line
 * comparison, because there is no vertical position register.
 */

import { type Diagnostic, P1Error, type Span } from '@player1dsl/parser';
import {
  type BandRequirement,
  DIGIT_HEIGHT,
  LANE_BOUNDARY_LINES,
  LANES_AFTER_HUD_LINES,
  LANES_NO_HUD_ENTRY_LINES,
  type ObjectBinding,
  POSITIONABLE_X_MAX,
  type RowGroupKind,
  repositionLines,
  selectTemplate,
  type TemplateEntry,
  type TiaObject,
} from '@player1dsl/runtime';
import type { BandIr, LanesIr, PlayfieldIr, SceneIr, ScoreIr, SpriteIr } from './ir.ts';

/** The player objects, in the order bands claim them. */
const PLAYER_OBJECTS: readonly TiaObject[] = ['p0', 'p1'];

/**
 * What the author calls a holder. Lives are bound as the `score NAME` they are to the
 * layout, and a message or a report that said so would name something not in the source.
 */
export function holderName(scene: SceneIr, holder: string): string {
  const lives = scene.scores.find((s) => s.lives && `score ${s.name}` === holder);
  return lives ? `lives ${lives.name}` : holder;
}

/** `score "p0"` or `lives "frogs"`, for a message. */
function quoted(score: ScoreIr): string {
  return `${score.lives ? 'lives' : 'score'} "${score.name}"`;
}

/**
 * Bind each band's sprite-bearing declarations to TIA objects.
 *
 * Objects are claimed PER BAND and reused across bands, because that is what
 * the hardware forces: P0 and P1 are the only movable objects on the machine,
 * so a score band and a field band compete for the same two. That competition
 * is what makes a band boundary cost scanlines at all.
 */
export function bindObjects(scene: SceneIr): ObjectBinding[] {
  const bindings: ObjectBinding[] = [];
  const diagnostics: Diagnostic[] = [];

  for (const band of scene.bands) {
    // Scores before actors, so a band containing both claims objects in the
    // order the kernel draws them.
    const actors = scene.actors.filter((actor) => actor.band === band.name);

    // E511. Scores are drawn by the glyph kernel and actors by a field
    // kernel, and no kernel draws both. A band holding both used to take the
    // field path, where its scores were bound to P0/P1 and never drawn and
    // its actors were drawn through whichever GRP their index named: a wrong
    // picture at 262 lines, walled or not.
    const scores = scene.scores.filter((score) => score.band === band.name);
    const [firstActor] = actors;
    const [firstScore] = scores;
    if (firstActor && firstScore) {
      diagnostics.push({
        code: 'E511',
        message:
          `band "${band.name}" holds ${quoted(firstScore)} and actor "${firstActor.name}", ` +
          'and no kernel draws scores and actors in one band',
        span: firstActor.span,
        hint: firstScore.lives
          ? 'put the lives in a band of their own, as a HUD above the field'
          : 'put the scores in a band of their own, as a HUD above or below the field',
      });
      continue;
    }

    // E511 again. A band with a playfield is a field too, and its kernel draws no
    // glyphs. A SCORE there is not refused yet: it builds, and is never drawn.
    const lives = scores.find((score) => score.lives);
    if (lives && scene.playfields.some((p) => p.band === band.name)) {
      diagnostics.push({
        code: 'E511',
        message: `band "${band.name}" holds ${quoted(lives)} and a playfield, and no kernel draws both`,
        span: lives.span,
        hint: 'put the lives in a band of their own, as a HUD above the field',
      });
      continue;
    }

    // A block is drawn by the ball. One ball, so the band's second block has
    // no object left: E508, until missiles are emitted. Before phase C every
    // block got E508, because nothing bound the ball; before E508, a block was
    // bound to P1 as if it were a sprite.
    const blocks = actors.filter((actor) => actor.shape.kind === 'block');
    for (const extra of blocks.slice(1)) {
      diagnostics.push({
        code: 'E508',
        message:
          `block "${extra.name}" has no TIA object to be drawn with: band "${band.name}" ` +
          `already draws block "${blocks[0]?.name}" with the ball`,
        span: extra.span,
        hint: 'one block per band, until missiles are emitted. Move this one to another band.',
      });
    }

    const holders: { name: string; span: Span }[] = [
      ...scene.scores
        .filter((score) => score.band === band.name)
        .map((score) => ({ name: `score ${score.name}`, span: score.span })),
      ...actors
        .filter((actor) => actor.shape.kind === 'sprite')
        .map((actor) => ({ name: actor.name, span: actor.span })),
    ];

    holders.forEach((holder, index) => {
      const object = PLAYER_OBJECTS[index];
      if (!object) {
        diagnostics.push({
          code: 'E501',
          message:
            `band "${band.name}" needs ${holders.length} movable objects, ` +
            `but the TIA has ${PLAYER_OBJECTS.length} player objects`,
          span: holder.span,
          hint:
            'split the band, or render some of these with the playfield. ' +
            'Multiplexing one object across several actors is a separate kernel.',
        });
        return;
      }
      bindings.push({ holder: holder.name, object, band: band.name, span: holder.span });
    });

    const ball = blocks[0];
    if (ball)
      bindings.push({ holder: ball.name, object: 'ball', band: band.name, span: ball.span });
  }

  diagnostics.push(...ballStateConflicts(scene));
  diagnostics.push(...unplaceableX(scene));

  if (diagnostics.length > 0) throw new P1Error(diagnostics);
  return bindings;
}

/**
 * E509: state the ball shares, written once per scene, that two things disagree on.
 *
 * The ball has no colour register of its own. It draws in `COLUPF`, the
 * playfield's, and its width is `CTRLPF` D4-D5, beside the playfield's mode
 * bits. The kernel writes both once, at reset. So a block whose colour differs
 * from a playfield's, or two blocks (necessarily in different bands) that
 * differ in colour or width, would draw in whichever value was written, with a
 * balanced ledger and no diagnostic. Drawing them properly needs a per-band
 * write whose line cost nothing has measured.
 */
function ballStateConflicts(scene: SceneIr): Diagnostic[] {
  const blocks = scene.actors.flatMap((actor) =>
    actor.shape.kind === 'block' ? [{ actor, width: actor.shape.width }] : [],
  );
  const [first] = blocks;
  if (!first) return [];
  const diagnostics: Diagnostic[] = [];

  for (const playfield of scene.playfields) {
    for (const { actor } of blocks) {
      if (actor.color === playfield.color) continue;
      diagnostics.push({
        code: 'E509',
        message:
          `block "${actor.name}" is colour $${hex2(actor.color)} and the playfield in band ` +
          `"${playfield.band}" is $${hex2(playfield.color)}, but the ball draws in the ` +
          "playfield's colour register, COLUPF",
        span: actor.span,
        hint: 'give the block the playfield colour, or remove one of them from the scene',
      });
    }
  }

  for (const { actor, width } of blocks.slice(1)) {
    if (actor.color !== first.actor.color) {
      diagnostics.push({
        code: 'E509',
        message:
          `blocks "${first.actor.name}" and "${actor.name}" are both drawn by the ball, in ` +
          `colours $${hex2(first.actor.color)} and $${hex2(actor.color)}, and COLUPF is ` +
          'written once per scene',
        span: actor.span,
        hint: 'give every block in the scene the same colour',
      });
    }
    if (width !== first.width) {
      diagnostics.push({
        code: 'E509',
        message:
          `blocks "${first.actor.name}" and "${actor.name}" are both drawn by the ball, ` +
          `${first.width} and ${width} pixels wide, and the ball's width (CTRLPF) is ` +
          'written once per scene',
        span: actor.span,
        hint: 'give every block in the scene the same width',
      });
    }
  }
  return diagnostics;
}

/**
 * E510: an authored x the positioning routine cannot place in the lines it is
 * charged for. Past `POSITIONABLE_X_MAX` it spends a third line, and the frame
 * is 263 lines from the first frame. MEASURED in our emulator and Stella.
 */
function unplaceableX(scene: SceneIr): Diagnostic[] {
  // The crosser is placed with PosObjectX, after the HUD or in vertical blank,
  // so it is held to the same limit. Traffic is placed with PosLaneX, which reaches 159: the
  // design's one exception.
  const crosser = scene.lanes?.crosser;
  const holders = [
    ...scene.scores.map((s) => ({
      name: holderName(scene, `score ${s.name}`),
      x: s.x,
      span: s.span,
    })),
    ...scene.actors.map((a) => ({ name: a.name, x: a.x, span: a.span })),
    ...(crosser ? [{ name: crosser.name, x: crosser.x, span: crosser.span }] : []),
  ];
  return holders
    .filter((h) => h.x > POSITIONABLE_X_MAX)
    .map((h) => ({
      code: 'E510',
      message:
        `${h.name} is at x ${h.x}, and the positioning routine places x up to ` +
        `${POSITIONABLE_X_MAX} in the scanlines it is charged for`,
      span: h.span,
      hint:
        `at x ${POSITIONABLE_X_MAX + 1} or more its divide loop runs past the end of a line and ` +
        `the frame is 263 lines. Use an x of ${POSITIONABLE_X_MAX} or less.`,
    }));
}

function hex2(value: number): string {
  return value.toString(16).padStart(2, '0').toUpperCase();
}

/**
 * Re-exported from the runtime, which owns it: `selectTemplate` matches on it,
 * and in 5b `emitRowGroup` switches on it. Kept exported here so the ledger and
 * the CLI keep importing it from the layer that produces row groups.
 */
export type { RowGroupKind } from '@player1dsl/runtime';

/** Where a row group's line count came from. Printed in the ledger report. */
export type LineSource = 'authored' | 'template' | 'derived' | 'solved';

export interface RowGroup {
  readonly kind: RowGroupKind;
  /** The catalog entry that draws it, or null for compiler-derived groups. */
  readonly template: string | null;
  /**
   * A line count; 'remainder' for the one group that absorbs the slack; or
   * 'shared' for a lane without a height, which shares what is left equally
   * with the others (the ledger solves both).
   */
  readonly lines: number | 'remainder' | 'shared';
  readonly band: string;
  readonly source: LineSource;
  readonly note: string;
  readonly span: Span;
  /**
   * The objects this row group repositions. Transitions only.
   *
   * Carried on the row group rather than re-derived by the emitter. Which
   * objects a boundary moves is exactly the number the transition's line cost
   * was computed from, and working it out a second time downstream is how the
   * cost and the code come to disagree.
   */
  readonly moves?: readonly ObjectBinding[];
  /** The lane's index, from 0 at the top. `lane` and `lane-boundary` groups only. */
  readonly lane?: number;
  /**
   * The fewest lines a `lane` group can have: its tallest art, plus the blank
   * row below it that "The picture" requires. The ledger refuses shared lanes
   * shorter than this (E515).
   */
  readonly minLines?: number;
}

export interface LayoutIr {
  readonly bands: readonly BandIr[];
  readonly rowGroups: readonly RowGroup[];
  readonly bindings: readonly ObjectBinding[];
  /**
   * The bindings positioned in vertical blank, in the order they are placed:
   * the first band's, then every object that no earlier band draws.
   *
   * Carried here for the reason `RowGroup.moves` is: it is exactly the list
   * whose length `positionLines` is charged for, and a second derivation in the
   * composer is how the cost and the code come to disagree.
   */
  readonly vblank: readonly ObjectBinding[];
}

/**
 * Ask the catalog for a template, or fail with its diagnostic.
 *
 * The selector is the only thing that names a template id. Before this the ids
 * were written here by hand, which meant the compiler and the catalog could
 * disagree about what a region needs and nothing would notice.
 */
function pick(requirement: BandRequirement): TemplateEntry {
  const result = selectTemplate(requirement);
  if (!result.ok) throw new P1Error([result.diagnostic]);

  // `exitLines` is real in the catalog and counts towards the selector's
  // tie-break, but `decompose` below emits no exit row group, so those lines
  // would never reach the ledger -- a non-zero one would change WHICH template
  // wins and quietly produce a 191-line frame. That is this plan's own
  // "an omitted cost becomes an assumed zero it will happily spend", turned on
  // the compiler. All three entries measure 0 today, so refusing costs nothing
  // now and fails loudly the day a fixture measures one.
  if (result.entry.cost.exitLines !== 0) {
    throw new P1Error([
      {
        code: 'E505',
        message:
          `template "${result.entry.id}" charges ${result.entry.cost.exitLines} exit ` +
          `line${result.entry.cost.exitLines === 1 ? '' : 's'}, ` +
          'which the ledger does not yet account for',
        span: requirement.span,
        hint: 'give decompose an exit row group before adding an entry that charges them',
      },
    ]);
  }
  return result.entry;
}

/** The row groups a band decomposes into, before the transition is prepended. */
function decompose(
  band: BandIr,
  playfield: PlayfieldIr | undefined,
  bindings: readonly ObjectBinding[],
  drawsActors: boolean,
): RowGroup[] {
  // A band with no playfield and no actors is a single glyph run, its lines
  // authored. A band that draws ACTORS is a field whether or not it has a
  // border: `[wall][field][wall]` is what an arena decomposes into, and a
  // borderless field is the same thing without the walls.
  //
  // Until rally's phase C, "no playfield" alone meant glyphs, so a borderless
  // band of actors was handed to the score kernel. Without a height the ledger
  // refused it (E503, 174 short); with one, the static build drew a 518-line
  // frame, because the glyph kernel counts rows from its glyphs' height and an
  // actor drawn as a glyph has none.
  if (!playfield && !drawsActors) {
    const glyphs = pick({
      band: band.name,
      kind: 'glyphs',
      objects: bindings.length,
      copies: 'none',
      ball: false,
      playfield: false,
      span: band.span,
    });
    return [
      {
        kind: 'glyphs',
        template: glyphs.id,
        lines: band.height ?? 0,
        band: band.name,
        source: 'authored',
        note: `band ${band.name} height ${band.height}`,
        span: band.span,
      },
    ];
  }

  // Selection is per row group, not per band: in an arena the walls are runs
  // and the interior is a loop.
  const field = pick({
    band: band.name,
    kind: 'loop',
    objects: bindings.filter((b) => b.object !== 'ball').length,
    copies: 'none',
    ball: bindings.some((b) => b.object === 'ball'),
    playfield: playfield !== undefined,
    span: band.span,
  });

  const groups: RowGroup[] = [];
  const wall = playfield ? wallRun(band, playfield) : undefined;
  if (wall) groups.push(wall);
  if (field.cost.entryLines > 0) {
    groups.push({
      kind: 'entry',
      template: field.id,
      lines: field.cost.entryLines,
      band: band.name,
      source: 'template',
      note: `${field.id} primes its per-line data one line ahead`,
      span: band.span,
    });
  }
  groups.push({
    kind: 'loop',
    template: field.id,
    lines: band.height ?? 'remainder',
    band: band.name,
    source: band.height === null ? 'solved' : 'authored',
    note: 'the open field',
    span: band.span,
  });
  if (wall) groups.push(wall);
  return groups;
}

/** One of an arena's top and bottom walls. */
function wallRun(band: BandIr, playfield: PlayfieldIr): RowGroup {
  const run = pick({
    band: band.name,
    kind: 'run',
    objects: 0, // a wall draws no movable object; the tanks are the field's
    copies: 'none',
    ball: false,
    playfield: true,
    span: playfield.span,
  });
  return {
    kind: 'run',
    template: run.id,
    lines: playfield.thickness,
    band: band.name,
    source: 'authored',
    note: `playfield border thickness ${playfield.thickness}`,
    span: playfield.span,
  };
}

/**
 * `sprites` is the game's, and only a lanes block reads it: a lane's fewest
 * lines are its tallest art's rows plus one, and the scene IR names a lane's
 * sprites without their heights.
 */
export function layout(scene: SceneIr, sprites: readonly SpriteIr[] = []): LayoutIr {
  if (scene.lanes) return layoutLanes(scene, scene.lanes, sprites);
  const bindings = bindObjects(scene);
  const rowGroups: RowGroup[] = [];
  const vblank: ObjectBinding[] = [];
  const drawnEarlier = new Set<TiaObject>();

  for (const band of scene.bands) {
    const mine = bindings.filter((b) => b.band === band.name);

    // An object that no earlier band draws is placed in VERTICAL BLANK, where
    // the HMOVE comb falls on a line nothing draws. Every other object this
    // band draws is repositioned at its boundary -- every one, not only those
    // the previous band happened to place: an object this band draws and
    // nothing has placed is not free, it is unplaced.
    //
    // The first band is the case where nothing is drawn earlier, so all of its
    // objects go to vertical blank and no transition is charged before it.
    // Rally's ball is the case that made the rule general (design decision 3):
    // the HUD draws P0 and P1 and not the ball, so the field's boundary moves
    // two objects and the ball is placed once, above the frame. MEASURED safe:
    // each call at the boundary opens with HMCLR, so its HMOVE cannot move the
    // ball (tests/fixtures/tia/ball-in-vblank.asm and its control).
    const moved = mine.filter((b) => drawnEarlier.has(b.object));
    vblank.push(...mine.filter((b) => !drawnEarlier.has(b.object)));
    for (const b of mine) drawnEarlier.add(b.object);

    const lines = repositionLines(moved.length);
    if (lines > 0) {
      rowGroups.push({
        kind: 'transition',
        template: null,
        lines,
        band: band.name,
        source: 'derived',
        note: `repositioning ${moved.length} object${moved.length === 1 ? '' : 's'} entering ${band.name}`,
        span: band.span,
        moves: moved,
      });
    }

    const playfield = scene.playfields.find((p) => p.band === band.name);
    const drawsActors = scene.actors.some((a) => a.band === band.name);
    rowGroups.push(...decompose(band, playfield, mine, drawsActors));
  }

  return { bands: scene.bands, rowGroups, bindings, vblank };
}

/** A glyph band's lines besides the blank ones above its glyphs: eight rows and a clear. */
const GLYPH_LINES = DIGIT_HEIGHT + 1;

/**
 * E513 and E506 for lives: a y at which their band would not draw all of them, or one
 * that differs from the score beside them. Here, where `p1 check` sees both. For a score
 * the first still reaches the emitter, which throws, and the second only `p1 build`.
 */
export function undrawableLives(scene: SceneIr): Diagnostic[] {
  return scene.scores
    .filter((score) => score.lives)
    .flatMap((lives): Diagnostic[] => {
      const beside = scene.scores.find((s) => s.band === lives.band && s.y !== lives.y);
      if (beside) {
        return [
          {
            code: 'E506',
            message: `${quoted(lives)} are at y ${lives.y}, and ${quoted(beside)} beside them at y ${beside.y}`,
            span: lives.span,
            hint: 'a band of scores draws one row of each on every line, so give them the same y',
          },
        ];
      }
      const height = scene.bands.find((band) => band.name === lives.band)?.height ?? null;
      // No height is refused before this: E253 by the checker, and E502 above lanes.
      if (height === null) return [];
      const last = height - GLYPH_LINES;
      if (lives.y <= last) return [];
      const score = scene.scores.find((s) => s.band === lives.band && !s.lives);
      const taller = `make the band at least ${lives.y + GLYPH_LINES} lines tall`;
      return [
        {
          code: 'E513',
          message:
            `${quoted(lives)} are at y ${lives.y}, where band "${lives.band}", ${height} lines ` +
            'tall, does not draw all of them',
          span: lives.span,
          hint:
            last < 0
              ? taller
              : `use a y of 0 to ${last}${score ? ` for both the lives and ${quoted(score)}` : ''}, or ${taller}`,
        },
      ];
    });
}

/** Every sprite a lane draws, by name: the crosser's in every lane, and its traffic's. */
export function laneSprites(lanes: LanesIr, index: number): string[] {
  const traffic = lanes.lanes[index]?.traffic;
  return [lanes.crosser.sprite, ...(traffic ? [traffic.sprite] : [])];
}

/**
 * A lanes block, below its band of scores (lane crossing, phase C) or with no
 * band at all (phase C2).
 *
 * The band is the HUD, its objects placed in vertical blank as a first band's
 * are. Then the lane kernel's row groups, top down: the lines before the first
 * lane (`lane-entry`); and for each lane, two boundary lines if it has
 * traffic, then its own lines. The checker has already refused every other
 * shape beside a lanes block (E231): a second band, a band below the lanes, or
 * a band holding anything but scores.
 *
 * After a HUD the entry is three lines, and the crosser is placed on them.
 * With no HUD it is one line, visible line 0, which LaneLines' first WSYNC
 * ends; the crosser is then the first object drawn, so it goes in `vblank`
 * like a first band's (examples/frog-crossing/reference/lanes-no-hud.asm).
 *
 * The crosser is bound to P0 and `traffic` to P1, with the lanes block's name
 * as their band, even when no lane has traffic: `when frog hits traffic` is
 * accepted there, and `sharedLatches` needs every holder bound (decision 7).
 * Each car is placed at its boundary, never in `vblank`.
 */
function layoutLanes(scene: SceneIr, lanes: LanesIr, sprites: readonly SpriteIr[]): LayoutIr {
  const [band] = scene.bands;
  if (band && band.height === null) {
    throw new P1Error([
      {
        code: 'E502',
        message:
          `band "${band.name}" has no height, and lanes block "${lanes.name}" already takes ` +
          'the lines the band would leave',
        span: band.span,
        hint: 'give the band a height: the lanes share whatever it leaves',
      },
    ]);
  }

  const hud = bindObjects(scene);
  const crosser: ObjectBinding = {
    holder: lanes.crosser.name,
    object: 'p0',
    band: lanes.name,
    span: lanes.crosser.span,
  };
  const bindings: ObjectBinding[] = [
    ...hud,
    crosser,
    { holder: 'traffic', object: 'p1', band: lanes.name, span: lanes.span },
  ];

  const rows = (name: string): number => {
    const sprite = sprites.find((s) => s.name === name);
    // The checker refused an unknown sprite (E210); this is a caller that did
    // not pass the game's sprites.
    if (!sprite)
      throw new Error(`layout() needs the game's sprites to lay out lanes: no "${name}"`);
    return sprite.height;
  };

  const kernel = (kind: RowGroupKind) =>
    pick({
      band: lanes.name,
      kind,
      objects: 2,
      copies: 'hardware-nusiz',
      ball: false,
      playfield: false,
      span: lanes.span,
    }).id;

  const rowGroups: RowGroup[] = [
    ...(band ? decompose(band, undefined, hud, false) : []),
    band
      ? {
          kind: 'lane-entry',
          template: kernel('lane-entry'),
          lines: LANES_AFTER_HUD_LINES,
          band: lanes.name,
          source: 'template',
          note: `after the HUD: two background lines, then black; ${lanes.crosser.name} placed`,
          span: lanes.span,
        }
      : {
          kind: 'lane-entry',
          template: kernel('lane-entry'),
          lines: LANES_NO_HUD_ENTRY_LINES,
          band: lanes.name,
          source: 'template',
          note: `no HUD: one background line, entering the first lane; ${lanes.crosser.name} placed in vertical blank`,
          span: lanes.span,
        },
  ];
  for (const lane of lanes.lanes) {
    const named = lane.name === null ? '' : ` (${lane.name})`;
    if (lane.traffic) {
      rowGroups.push({
        kind: 'lane-boundary',
        template: kernel('lane-boundary'),
        lines: LANE_BOUNDARY_LINES,
        band: lanes.name,
        source: 'template',
        note: `above lane ${lane.index}: the lane above's colour, then black; its traffic placed`,
        span: lane.span,
        lane: lane.index,
      });
    }
    rowGroups.push({
      kind: 'lane',
      template: kernel('lane'),
      lines: lane.height ?? 'shared',
      band: lanes.name,
      source: lane.height === null ? 'solved' : 'authored',
      note: `lane ${lane.index}${named}, colour $${hex2(lane.color)}${lane.traffic ? ', traffic' : ''}`,
      span: lane.span,
      lane: lane.index,
      minLines: Math.max(...laneSprites(lanes, lane.index).map(rows)) + 1,
    });
  }

  return { bands: scene.bands, rowGroups, bindings, vblank: band ? hud : [crosser] };
}
