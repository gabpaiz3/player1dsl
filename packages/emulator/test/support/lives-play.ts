import { assembleSource } from '@player1dsl/assembler';
import { type BuildResult, build, check, type GameIr } from '@player1dsl/compiler';
import { parse } from '@player1dsl/parser';
import {
  Machine,
  Objects,
  Present,
  registerName,
  SWCHA_IDLE,
  VISIBLE_PIXELS,
} from '../../src/index.ts';

/**
 * A full build of a game with lives, played a frame at a time, with either
 * joystick and either fire button, and its picture read pixel by pixel from the
 * frame's writes.
 *
 * FRAME NUMBERING, as `lane-play.ts` has it: the constructor runs the reset's
 * partial frame and the first whole one, whose lengths `settled` keeps, and every
 * `frame()` after that is recorded in `lengths`. RAM read after `frame()` is what
 * that frame's overscan left.
 */

export const FIRST_VISIBLE = 40;
export const VISIBLE_LINES = 192;

/** One joystick's bits in its nibble of SWCHA, active LOW: the hardware's own. */
const DIRECTIONS = { up: 1, down: 2, left: 4, right: 8 } as const;
export type Direction = keyof typeof DIRECTIONS;

export interface Input {
  /** Joystick 1's direction, and joystick 2's. */
  readonly stick?: Direction | undefined;
  readonly stick2?: Direction | undefined;
  /** The fire buttons, held for the whole frame. */
  readonly fire?: boolean;
  readonly fire2?: boolean;
}

/** One line as the beam draws it. */
export interface Line {
  /** Each pixel's colour: player 0 over player 1 over the ball and playfield. */
  readonly colors: readonly number[];
  /** The background's colour, or null if it changed while the line was drawn. */
  readonly background: number | null;
  /** The pixels player 0 and player 1 light. */
  readonly p0: readonly number[];
  readonly p1: readonly number[];
}

/** `source` with `from`, which must occur exactly once, replaced. */
export function patch(source: string, from: string, to: string): string {
  const count = source.split(from).length - 1;
  if (count !== 1) throw new Error(`the patch "${from}" matched ${count} times, not once`);
  return source.replace(from, () => to);
}

const builds = new Map<string, { readonly game: GameIr; readonly built: BuildResult }>();

function compiled(text: string, isStatic = false) {
  const key = `${isStatic} ${text}`;
  let found = builds.get(key);
  if (!found) {
    const game = check(parse(text, 'lives-play.p1'));
    found = { game, built: build(game, { static: isStatic }) };
    builds.set(key, found);
  }
  return found;
}

/** The ROM's own code, as it was emitted. */
export const sourceOf = (text: string): string => compiled(text).built.source;

const COLOURS = new Map([
  ['COLUP0', 'p0'],
  ['COLUP1', 'p1'],
  ['COLUPF', 'pf'],
  ['COLUBK', 'bk'],
] as const);
const COLOUR_AT = { p0: 0x06, p1: 0x07, pf: 0x08, bk: 0x09 } as const;

export class LivesPlay {
  readonly game: GameIr;
  readonly machine: Machine;
  /** The reset's partial frame, and the first whole one after power-on. */
  readonly settled: number[] = [];
  readonly lengths: number[] = [];
  private readonly symbols: ReadonlyMap<string, number>;

  constructor(
    text: string,
    edit: (source: string) => string = (source) => source,
    isStatic = false,
  ) {
    const { game, built } = compiled(text, isStatic);
    this.game = game;
    const { rom, symbols } = assembleSource(edit(built.source), 'lives-play.asm');
    this.symbols = symbols;
    this.machine = new Machine(rom);
    for (let i = 0; i < 2; i += 1) this.settled.push(this.machine.runFrame().scanlines);
  }

  private address(name: string): number {
    const address = this.symbols.get(name);
    if (address === undefined) throw new Error(`the ROM has no symbol ${name}`);
    return address - 0x80;
  }

  has(name: string): boolean {
    return this.symbols.has(name);
  }

  read(name: string): number {
    return this.machine.riot.ram[this.address(name)] ?? -1;
  }

  write(values: Readonly<Record<string, number>>): void {
    for (const [name, value] of Object.entries(values)) {
      this.machine.riot.ram[this.address(name)] = value & 0xff;
    }
  }

  /** Every value the game declares, by name. */
  state(): Record<string, number> {
    return Object.fromEntries(this.game.variables.map((v) => [v.name, this.read(v.name)]));
  }

  /** What `state()` is at power-on and after a restart. */
  declared(): Record<string, number> {
    return Object.fromEntries(this.game.variables.map((v) => [v.name, v.initial & 0xff]));
  }

  get over(): number {
    return this.read('gameOver');
  }

  get lives(): number {
    return this.read(this.game.runOut?.variable ?? '');
  }

  /** One frame's visible writes, each with its line, clock and value: what it drew, as text. */
  trace(input: Input = {}): string {
    const frame = this.machine.runFrame({ trace: true, ...this.options(input) });
    this.lengths.push(frame.scanlines);
    return (frame.writes ?? [])
      .filter((w) => w.line >= FIRST_VISIBLE)
      .map((w) => `${w.line} ${w.clock} ${registerName(w.register)} ${w.value}`)
      .join('\n');
  }

  private options({ stick, stick2, fire, fire2 }: Input) {
    const held = (stick ? DIRECTIONS[stick] << 4 : 0) | (stick2 ? DIRECTIONS[stick2] : 0);
    return { swcha: SWCHA_IDLE & ~held, fire0: fire ?? false, fire1: fire2 ?? false };
  }

  frame(input: Input = {}): void {
    this.lengths.push(this.machine.runFrame(this.options(input)).scanlines);
  }

  frames(count: number, input: Input = {}): void {
    for (let i = 0; i < count; i += 1) this.frame(input);
  }

  /** Frames, numbered from 0, that were not 262 lines. */
  long(): string[] {
    return this.lengths.flatMap((lines, i) => (lines === 262 ? [] : [`frame ${i}: ${lines}`]));
  }

  /**
   * One frame, and its visible lines, drawn by replaying the frame's writes into
   * the emulator's own model of its objects from where they stood before it.
   */
  picture(input: Input = {}): { readonly lines: readonly Line[]; readonly writes: Writes } {
    const { tia } = this.machine;
    const objects = Object.assign(new Objects(), tia.objects);
    const colours = {
      p0: tia.registers[COLOUR_AT.p0] ?? 0,
      p1: tia.registers[COLOUR_AT.p1] ?? 0,
      pf: tia.registers[COLOUR_AT.pf] ?? 0,
      bk: tia.registers[COLOUR_AT.bk] ?? 0,
    };
    const frame = this.machine.runFrame({ trace: true, ...this.options(input) });
    this.lengths.push(frame.scanlines);
    const writes = (frame.writes ?? []).map((w) => ({ ...w, name: registerName(w.register) }));

    const lines: Line[] = [];
    let next = 0;
    for (let line = 0; line < FIRST_VISIBLE + VISIBLE_LINES; line += 1) {
      const drawn = { colors: [] as number[], p0: [] as number[], p1: [] as number[] };
      const backgrounds = new Set<number>();
      const draw = (to: number) => {
        if (line < FIRST_VISIBLE) return;
        for (let pixel = drawn.colors.length; pixel < to; pixel += 1) {
          const there = objects.presenceAt(pixel);
          backgrounds.add(colours.bk);
          if (there & Present.P0) drawn.p0.push(pixel);
          if (there & Present.P1) drawn.p1.push(pixel);
          drawn.colors.push(
            there & Present.P0
              ? colours.p0
              : there & Present.P1
                ? colours.p1
                : there & (Present.BL | Present.PF)
                  ? colours.pf
                  : colours.bk,
          );
        }
      };
      for (let w = writes[next]; w && w.line === line; w = writes[++next]) {
        draw(w.pixel);
        const colour = COLOURS.get(w.name as 'COLUBK');
        const field = w.name.toLowerCase();
        if (colour) colours[colour] = w.value;
        else if (w.name === 'HMOVE') objects.applyHmove();
        else if (w.name === 'HMCLR') objects.clearHmove();
        else if (w.name === 'RESP0') objects.strobe('p0', w.clock);
        else if (w.name === 'RESP1') objects.strobe('p1', w.clock);
        else if (w.name === 'RESBL') objects.strobe('bl', w.clock);
        else if (field in objects) (objects as unknown as Record<string, number>)[field] = w.value;
      }
      draw(VISIBLE_PIXELS);
      if (line < FIRST_VISIBLE) continue;
      const [background] = backgrounds;
      lines.push({ ...drawn, background: backgrounds.size === 1 ? (background ?? null) : null });
    }
    return { lines, writes };
  }
}

export type Writes = readonly {
  readonly name: string;
  readonly line: number;
  readonly clock: number;
  readonly value: number;
}[];

/** The visible lines whose background is `color` from edge to edge. */
export const linesOf = (lines: readonly Line[], color: number): number[] =>
  lines.flatMap((line, i) => (line.background === color ? [i] : []));

/** The visible lines on which the background changed while they were drawn. */
export const torn = (lines: readonly Line[]): number[] =>
  lines.flatMap((line, i) => (line.background === null ? [i] : []));
