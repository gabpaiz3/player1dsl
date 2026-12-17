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
  type ObjectBinding,
  type RowGroupKind,
  repositionLines,
  selectTemplate,
  type TemplateEntry,
  type TiaObject,
} from '@player1dsl/runtime';
import type { BandIr, PlayfieldIr, SceneIr } from './ir.ts';

/** The player objects, in the order bands claim them. */
const PLAYER_OBJECTS: readonly TiaObject[] = ['p0', 'p1'];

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

    // E508. A block is drawn by the ball (and, later, a missile), never by a
    // player, and nothing binds or emits the ball until rally's phase C. Before
    // this a block was bound to P1 as if it were a sprite and `p1 check`
    // reported a frame for a scene the compiler cannot draw. When the ball is
    // bound, E508 narrows to the block that finds no object left: a second
    // block in one band, until missiles are emitted.
    for (const actor of actors) {
      if (actor.shape.kind !== 'block') continue;
      diagnostics.push({
        code: 'E508',
        message: `block "${actor.name}" has no TIA object to be drawn with`,
        span: actor.span,
        hint: 'a block is drawn by the ball, which the compiler does not bind yet',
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
  }

  if (diagnostics.length > 0) throw new P1Error(diagnostics);
  return bindings;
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
  /** A line count, or 'remainder' for the one group that absorbs the slack. */
  readonly lines: number | 'remainder';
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
}

export interface LayoutIr {
  readonly bands: readonly BandIr[];
  readonly rowGroups: readonly RowGroup[];
  readonly bindings: readonly ObjectBinding[];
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
function decompose(band: BandIr, playfield: PlayfieldIr | undefined, objects: number): RowGroup[] {
  // A band with an authored height and no playfield is a single glyph run.
  // `[wall][field][wall]` is what an ARENA game decomposes into; most genres
  // do not have it, and nothing below assumes a border exists.
  if (!playfield) {
    const glyphs = pick({
      band: band.name,
      kind: 'glyphs',
      objects,
      copies: 'none',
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

  // Two selections inside ONE band: the walls are runs and the interior is a
  // loop. Selection is per row group, not per band.
  const field = pick({ band: band.name, kind: 'loop', objects, copies: 'none', span: band.span });
  const run = pick({
    band: band.name,
    kind: 'run',
    objects: 0, // a wall draws no movable object; the tanks are the field's
    copies: 'none',
    span: playfield.span,
  });

  const wall = (): RowGroup => ({
    kind: 'run',
    template: run.id,
    lines: playfield.thickness,
    band: band.name,
    source: 'authored',
    note: `playfield border thickness ${playfield.thickness}`,
    span: playfield.span,
  });

  const groups: RowGroup[] = [wall()];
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
  groups.push(wall());
  return groups;
}

export function layout(scene: SceneIr): LayoutIr {
  const bindings = bindObjects(scene);
  const rowGroups: RowGroup[] = [];

  for (const [index, band] of scene.bands.entries()) {
    const mine = bindings.filter((b) => b.band === band.name);

    // EVERY object this band draws is placed at its boundary, not only the ones
    // the PREVIOUS band happened to place. The first band is the exception: it
    // positions everything in vertical blank, where the HMOVE comb falls on a
    // line nothing draws, so no transition is charged before it.
    //
    // Filtering against `previous` was the same index-shaped assumption as the
    // one in `build.ts`: with one score in the HUD and two actors in the field,
    // P1 belongs to the field and to no band before it, so it was never
    // positioned ANYWHERE -- and came to rest wherever the reset clear-loop's
    // `sta $00,x` happened to hit RESP1. An object this band draws and nothing
    // has placed is not free, it is unplaced.
    const moved = index === 0 ? [] : mine;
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
    rowGroups.push(...decompose(band, playfield, mine.length));
  }

  return { bands: scene.bands, rowGroups, bindings };
}
