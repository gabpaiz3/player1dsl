/**
 * The picture the interpreter's state should give, and the comparison with the
 * one the emulator drew: every visible pixel of every object, so an object
 * drawn where nothing should be is caught as well as one missing.
 */

import type { GameIr, LedgerRow, PlayfieldIr, Spacing } from '@player1dsl/compiler';
import { Present } from '@player1dsl/emulator';
import { DIGIT_FONT } from '@player1dsl/runtime/font';
import {
  PLAYER_DRAW_OFFSET,
  SCREEN_WIDTH,
  scoreX,
  shapeOf,
  topLine,
  wallPixels,
} from './geometry.ts';
import type { Interpreter } from './interpreter.ts';
import {
  laneArtTop as artTopIn,
  backgroundOf,
  copyStarts as copiesFrom,
  laneLines,
  wrongLaneSizes,
} from './lanes-geometry.ts';
import {
  COLOUR_BITS,
  COLOURS,
  FIRST_VISIBLE_LINE,
  FRAME_LINES,
  LAST_VISIBLE_LINE,
  MIXED,
  NOT_DRAWN,
  type Observed,
} from './observe.ts';

/** One way a frame was wrong. */
export interface Disagreement {
  readonly kind: 'frame' | 'state' | 'picture' | 'colour';
  /** The variable, or the object and who it stands for, or the register. */
  readonly what: string;
  readonly line?: number;
  readonly expected: string;
  readonly actual: string;
}

/**
 * Which TIA object draws each actor and each `score <name>`, as a `Present` bit.
 *
 * SHARED INPUT: the compiler's own binding. Any binding is right as long as the
 * ROM keeps to it, so this is the claim the picture is held to, not an answer
 * the playtester could derive.
 */
export type Bindings = ReadonlyMap<string, number>;

const OBJECT_NAMES: readonly (readonly [number, string])[] = [
  [Present.P0, 'P0'],
  [Present.P1, 'P1'],
  [Present.M0, 'M0'],
  [Present.M1, 'M1'],
  [Present.BL, 'ball'],
  [Present.PF, 'playfield'],
];

/** Presence per pixel and colour per line, in `Observed`'s layout. */
class Sheet {
  readonly presence = new Uint8Array(FRAME_LINES * SCREEN_WIDTH);
  readonly colours = new Int16Array(FRAME_LINES * COLOURS.length).fill(NOT_DRAWN);

  put(line: number, x: number, object: number, colour: number): void {
    const at = line * SCREEN_WIDTH + x;
    this.presence[at] = (this.presence[at] ?? 0) | object;
    const slot = COLOURS.findIndex((c) => (c.objects & object) !== 0);
    this.colours[line * COLOURS.length + slot] = colour & COLOUR_BITS;
  }

  /**
   * Rows of `width` bits, the leftmost pixel highest. With `wrap`, a pixel past the
   * right edge is drawn at the left of the same line, as the TIA draws a player that
   * straddles it, and never spills onto the next line.
   */
  draw(
    rows: readonly number[],
    width: number,
    x: number,
    top: number,
    object: number,
    colour: number,
    wrap = false,
  ): void {
    rows.forEach((row, i) => {
      for (let column = 0; column < width; column += 1) {
        if ((row & (1 << (width - 1 - column))) === 0) continue;
        const at = wrap ? (x + column) % SCREEN_WIDTH : x + column;
        this.put(top + i, at, object, colour);
      }
    });
  }
}

export class Picture {
  private readonly sheet = new Sheet();
  /** The playfield never moves, so it is laid out once. */
  private readonly walls = new Sheet();
  /** Per line, CTRLPF's mode bits where a playfield shows; `NOT_DRAWN` elsewhere. */
  private readonly modes = new Int16Array(FRAME_LINES).fill(NOT_DRAWN);
  /** Sizes the ledger does not have from the `.p1`. They are wrong on every frame. */
  private readonly sizes: readonly Disagreement[];
  /** COLUBK on every line: the scene's background, and in a lanes block each line's own. */
  private readonly background: Int16Array;

  constructor(
    private readonly game: GameIr,
    private readonly rows: readonly LedgerRow[],
    private readonly bindings: Bindings,
  ) {
    this.sizes = [...wrongSizes(game, rows), ...wrongLaneSizes(game, rows)];
    this.background = backgroundOf(game, rows);
    for (const playfield of game.scene.playfields) {
      const side = wallPixels(game, playfield.band);
      const own = rows.filter((r) => r.band === playfield.band && r.kind !== 'transition');
      const first = Math.min(...own.map((r) => r.firstLine));
      const last = Math.max(...own.map((r) => r.lastLine));
      for (let line = first; line <= last; line += 1) {
        // The AUTHORED thickness, not the lines the ledger gives the walls.
        const { thickness } = playfield;
        const solid = line < first + thickness || line > last - thickness;
        this.modes[line] = modeOf(playfield);
        for (let x = 0; x < SCREEN_WIDTH; x += 1) {
          if (!solid && x >= side && x < SCREEN_WIDTH - side) continue;
          this.walls.put(line, x, Present.PF, playfield.color);
        }
      }
    }
  }

  objectOf(holder: string): number {
    const object = this.bindings.get(holder);
    if (object === undefined) throw new Error(`"${holder}" has no TIA object`);
    return object;
  }

  /** Lay out the picture this state gives. Call between the two halves of a frame. */
  expect(state: Interpreter): void {
    const { game, rows } = this;
    const sheet = this.sheet;
    sheet.presence.set(this.walls.presence);
    sheet.colours.set(this.walls.colours);
    for (const actor of game.scene.actors) {
      const shape = shapeOf(game, actor);
      const x = state.get(`${actor.name}_x`) + shape.drawOffset;
      const y = state.get(`${actor.name}_y`);
      const top = topLine(rows, { band: actor.band, is: 'actor' }, y);
      sheet.draw(shape.rows, shape.width, x, top, this.objectOf(actor.name), actor.color);
    }
    for (const score of game.scene.scores) {
      const glyph = DIGIT_FONT[state.get(`${score.name}_score`)];
      if (!glyph) throw new Error(`score "${score.name}" is not one digit`);
      const top = topLine(rows, { band: score.band, is: 'score' }, score.y);
      sheet.draw(glyph, 8, scoreX(score), top, this.objectOf(`score ${score.name}`), score.color);
    }
    this.expectLanes(state);
  }

  /**
   * A lanes block (lane-crossing design, "The picture"): the crosser in its own lane
   * only, and every copy of every lane's cars, each art centred in its lane and drawn
   * at x + 3, a car wrapping at 160. Nothing on the entry or boundary lines.
   */
  private expectLanes(state: Interpreter): void {
    const block = this.game.scene.lanes;
    if (block === null) return;
    const lines = laneLines(this.rows);
    const sprite = (name: string) => {
      const found = this.game.sprites.find((s) => s.name === name);
      if (!found) throw new Error(`no sprite "${name}" in the IR`);
      return found;
    };
    const place = (lane: number, artRows: number) => {
      const own = lines.find((l) => l.lane === lane);
      if (!own) throw new Error(`the ledger has no lane ${lane}`);
      return this.laneArtTop(own.first, own.last - own.first + 1, artRows);
    };
    const { crosser } = block;
    const frog = sprite(crosser.sprite);
    const x = state.get(crosser.state.x) + PLAYER_DRAW_OFFSET;
    const top = place(state.get(crosser.state.lane), frog.rows.length);
    const frogObject = this.objectOf(crosser.name);
    this.sheet.draw(frog.rows, frog.width, x, top, frogObject, crosser.color, true);
    const trafficObject = this.objectOf('traffic');
    for (const { index, traffic } of block.lanes) {
      if (traffic === null) continue;
      const car = sprite(traffic.sprite);
      const carTop = place(index, car.rows.length);
      const starts = this.copyStarts(state.get(traffic.variable), traffic.copies, traffic.spacing);
      for (const start of starts) {
        this.sheet.draw(car.rows, car.width, start, carTop, trafficObject, traffic.color, true);
      }
    }
  }

  /** Where art starts in a lane. A seam, so a test can plant a mutant. */
  protected laneArtTop(first: number, height: number, artRows: number): number {
    return artTopIn(first, height, artRows);
  }

  /** Where each copy of a lane's cars starts. A seam, so a test can plant a mutant. */
  protected copyStarts(x: number, copies: 1 | 2 | 3, spacing: Spacing | null): number[] {
    return copiesFrom(x, copies, spacing);
  }

  /** Every way the frame drawn differs from the picture last laid out. */
  compare(seen: Observed): Disagreement[] {
    const sheet = this.sheet;
    const found: Disagreement[] = [...this.sizes];
    const colour = (what: string, line: number, expected: number, actual: number) => {
      if (expected === actual) return;
      const pair = { expected: showColour(expected), actual: showColour(actual) };
      found.push({ kind: 'colour', what, line, ...pair });
    };

    for (let line = 0; line < FRAME_LINES; line += 1) {
      const visible = line >= FIRST_VISIBLE_LINE && line <= LAST_VISIBLE_LINE;
      const unblanked = seen.unblanked[line] ?? 0;
      if (unblanked !== (visible ? SCREEN_WIDTH : 0)) {
        const expected = String(visible ? SCREEN_WIDTH : 0);
        const what = 'pixels not blanked';
        found.push({ kind: 'frame', what, line, expected, actual: String(unblanked) });
      }
      const start = line * SCREEN_WIDTH;
      const end = start + SCREEN_WIDTH;
      let wrong = 0;
      for (let i = start; i < end; i += 1) {
        wrong |= (sheet.presence[i] ?? 0) ^ (seen.presence[i] ?? 0);
      }
      for (const [object, name] of OBJECT_NAMES) {
        if ((wrong & object) === 0) continue;
        found.push({
          kind: 'picture',
          what: this.label(object, name, line),
          line,
          expected: showPixels(sheet.presence, start, object),
          actual: showPixels(seen.presence, start, object),
        });
      }

      COLOURS.forEach(({ name, objects }, i) => {
        // Where the object itself is wrong, that has already been said.
        if ((wrong & objects) !== 0) return;
        const at = line * COLOURS.length + i;
        colour(name, line, sheet.colours[at] ?? NOT_DRAWN, seen.colours[at] ?? NOT_DRAWN);
      });
      const [mode, held] = [this.modes[line] ?? NOT_DRAWN, seen.playfieldModes[line] ?? NOT_DRAWN];
      // Where the playfield itself is missing or extra, that has already been said.
      if ((wrong & Present.PF) === 0 && mode !== held) {
        const pair = { expected: showMode(mode), actual: showMode(held) };
        found.push({ kind: 'picture', what: 'playfield mode', line, ...pair });
      }
      if (!visible) continue;
      colour(
        'COLUBK',
        line,
        this.background[line] ?? NOT_DRAWN,
        seen.background[line] ?? NOT_DRAWN,
      );
    }
    return found;
  }

  /** "P0 (tank0)": who the object stands for in this line's band. */
  private label(object: number, name: string, line: number): string {
    const band = this.rows.find((r) => line >= r.firstLine && line <= r.lastLine)?.band;
    const { actors, scores, lanes } = this.game.scene;
    const holder = [
      ...actors.filter((a) => a.band === band).map((a) => a.name),
      ...scores.filter((s) => s.band === band).map((s) => `score ${s.name}`),
      ...(lanes !== null && lanes.name === band ? [lanes.crosser.name, 'traffic'] : []),
    ].find((h) => this.bindings.get(h) === object);
    return holder ? `${name} (${holder})` : name;
  }
}

/**
 * CTRLPF's mode bits for a playfield. D0 is the `.p1`'s `mode` (SPEC 4.4). D1
 * would draw each half in a player's colour, and a playfield is given its own.
 *
 * INTERPRETATION: D2 is 0. Nothing in a `.p1` asks for a playfield in front of
 * the actors and no document says which is in front, so a ROM that sets it does
 * something its source did not say.
 */
function modeOf({ mode }: PlayfieldIr): number {
  return mode === 'reflect' ? 0x01 : 0x00;
}

/**
 * Where the ledger's line counts are not the ones the `.p1` gives.
 *
 * The picture is laid out from the ledger's ranges, so a ROM that follows a
 * wrong ledger would agree with it. An authored height is the glyph rows of a
 * band of scores and the open field of a band of actors, walls not included
 * (`ledger.test.ts`, "accepts the field height that balances the frame"). The
 * rows must also cover the visible lines once each, which pins a band with no
 * height. A border's thickness is held against the picture itself.
 */
function wrongSizes(game: GameIr, rows: readonly LedgerRow[]): Disagreement[] {
  const found: Disagreement[] = [];
  const size = (what: string, expected: string, actual: string) => {
    if (expected !== actual) found.push({ kind: 'frame', what, expected, actual });
  };
  for (const { name, height } of game.scene.bands) {
    if (height === null) continue;
    const sized = rows.filter((r) => r.band === name && (r.kind === 'glyphs' || r.kind === 'loop'));
    const lines = sized.reduce((n, r) => n + r.lastLine - r.firstLine + 1, 0);
    size(`height of band ${name}`, `${height} lines`, `${lines} lines`);
  }
  let next = FIRST_VISIBLE_LINE;
  for (const row of rows) {
    size(`first line of ${row.band} ${row.kind}`, String(next), String(row.firstLine));
    next = row.lastLine + 1;
  }
  size('last line of the ledger', String(LAST_VISIBLE_LINE), String(next - 1));
  return found;
}

function showMode(mode: number): string {
  if (mode === NOT_DRAWN) return 'no playfield';
  if (mode === MIXED) return 'a change mid-line';
  return `CTRLPF D2-D0 = ${mode.toString(2).padStart(3, '0')}`;
}

function showColour(colour: number): string {
  if (colour === NOT_DRAWN) return 'not drawn';
  if (colour === MIXED) return 'a change mid-line';
  return `$${colour.toString(16).toUpperCase().padStart(2, '0')}`;
}

/** The pixels one object covers on a line, as ranges: "pixels 43-44, 47". */
function showPixels(presence: Uint8Array, start: number, object: number): string {
  const ranges: string[] = [];
  let from = -1;
  for (let x = 0; x <= SCREEN_WIDTH; x += 1) {
    const on = x < SCREEN_WIDTH && ((presence[start + x] ?? 0) & object) !== 0;
    if (on && from < 0) from = x;
    if (!on && from >= 0) {
      ranges.push(from === x - 1 ? `${from}` : `${from}-${x - 1}`);
      from = -1;
    }
  }
  return ranges.length > 0 ? `pixels ${ranges.join(', ')}` : 'nothing';
}
