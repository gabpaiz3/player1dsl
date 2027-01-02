/**
 * The playtester: plays a compiled ROM and, every frame, holds its RAM, its
 * sound, its picture and its length to an independent reading of the same game.
 */

import { assembleSource } from '@player1dsl/assembler';
import {
  build,
  check,
  type GameIr,
  type Ledger,
  type LedgerRow,
  layout,
} from '@player1dsl/compiler';
import { type FrameResult, Machine, Present } from '@player1dsl/emulator';
import { parse } from '@player1dsl/parser';
import { drawableLines } from './geometry.ts';
import { controls, gamesEnded, plan, type Run } from './input.ts';
import { IDLE, Interpreter, type Stick, type Sticks } from './interpreter.ts';
import { lanesBlockLines } from './lanes-geometry.ts';
import { FRAME_LINES, type Observed, overlaps, Recorder } from './observe.ts';
import { type Bindings, type Disagreement, Picture } from './picture.ts';
import { wrongSounds } from './sound.ts';

/** A compiled game, and what the playtester needs to hold it to. */
export interface Subject {
  readonly title: string;
  readonly game: GameIr;
  readonly ledger: Ledger;
  readonly bindings: Bindings;
  readonly rom: Uint8Array;
  /** The assembly the ROM was made from. */
  readonly source: string;
  readonly symbols: ReadonlyMap<string, number>;
}

const OBJECT_BITS: ReadonlyMap<string, number> = new Map([
  ['p0', Present.P0],
  ['p1', Present.P1],
  ['m0', Present.M0],
  ['m1', Present.M1],
  ['ball', Present.BL],
]);

/** Which TIA object the compiler says draws whom. See `Bindings`: a claim, not an answer. */
export function bindingsOf(game: GameIr): Bindings {
  return new Map(
    layout(game.scene, game.sprites).bindings.map(({ holder, object }) => {
      const bit = OBJECT_BITS.get(object);
      if (bit === undefined) throw new Error(`unknown TIA object "${object}"`);
      return [holder, bit] as const;
    }),
  );
}

/**
 * Compile a `.p1`. `mutate`, for known-positives, edits the emitted assembly
 * before it is assembled; nothing else about the subject changes, so the
 * interpreter still reads the game the author wrote.
 */
export function compile(
  text: string,
  file: string,
  mutate: (source: string) => string = (source) => source,
): Subject {
  const game = check(parse(text, file));
  const built = build(game);
  const source = mutate(built.source);
  const { rom, symbols } = assembleSource(source, `${game.title}.asm`);
  const bindings = bindingsOf(game);
  return { title: game.title, game, ledger: built.ledger, bindings, rom, source, symbols };
}

/** The frame a run went wrong on, and everything needed to see it again. */
export interface Failure {
  readonly title: string;
  readonly run: Run;
  /** Frames since reset, counting reset's own short frame as 0. */
  readonly frame: number;
  /** The input of the run's compared frames, up to and including this one. */
  readonly input: readonly Sticks[];
  readonly disagreements: readonly Disagreement[];
}

export interface RunResult {
  /** Frames compared. */
  readonly frames: number;
  readonly failure: Failure | null;
  /** What the interpreter saw happen, with counts. */
  readonly events: ReadonlyMap<string, number>;
}

/**
 * The first frame compared. Frame 0 is cut short by reset. Frame 1 started with
 * VBLANK off until 2027-01-01 and is still left out; its length and split are
 * held by `power-on-frame.test.ts`. The interpreter starts from the game's
 * declared initial values and plays frame 1 as well, so what reset stores is
 * checked too, one frame later.
 */
export const FIRST_COMPARED_FRAME = 2;

/** Where a variable is in the machine's 128 bytes of RAM. */
export interface Slot {
  readonly name: string;
  readonly at: number;
  readonly signed: boolean;
}

/** Every variable of the game, where the assembled ROM keeps it. */
export function slotsOf({ game, symbols }: Subject): Slot[] {
  return game.variables.map(({ name, type }) => {
    const address = symbols.get(name);
    if (address === undefined || address < 0x80 || address > 0xff) {
      throw new Error(`the ROM has no RAM symbol for "${name}"`);
    }
    return { name, at: address - 0x80, signed: type === 'int8' };
  });
}

export function valueIn(ram: Uint8Array, { at, signed }: Pick<Slot, 'at' | 'signed'>): number {
  const byte = ram[at] ?? 0;
  return signed && byte >= 0x80 ? byte - 0x100 : byte;
}

const IDLE_STICKS: Sticks = { joystick1: IDLE, joystick2: IDLE };

/**
 * How a run builds its two readings. A test hands in a subclass with one meaning
 * flipped, to show the cross-check can fail on the interpreter's side.
 */
export interface PlayOptions {
  readonly interpreter?: (game: GameIr, rows: readonly LedgerRow[]) => Interpreter;
  readonly picture?: (game: GameIr, rows: readonly LedgerRow[], bindings: Bindings) => Picture;
}

/**
 * Whether the crosser touched a car: P0 and P1 sharing a pixel on the lanes block's
 * lines only. SHARED INPUT: the overlap is the emulator's. INTERPRETATION: the HUD's
 * digits are drawn by the same two objects, and two digits touching are not a hit
 * (SPEC 4.3), so its lines do not count. The crosser is P0 and the traffic P1 (design,
 * "How it maps to the hardware"), which the picture holds the ROM to.
 */
export function crosserHit(presence: Uint8Array, rows: readonly LedgerRow[]): boolean {
  const { first, last } = lanesBlockLines(rows);
  return overlaps(presence, Present.P0, Present.P1, first, last);
}

/** A ROM and the interpreter, stepped together. */
class Pair {
  readonly interpreter: Interpreter;
  private readonly picture: Picture;
  private readonly recorder: Recorder;
  private readonly slots: readonly Slot[];

  constructor(
    private readonly subject: Subject,
    powerOn: Sticks = IDLE_STICKS,
    options: PlayOptions = {},
  ) {
    const { game, ledger, bindings } = subject;
    this.interpreter = (options.interpreter ?? ((g, r) => new Interpreter(g, r)))(
      game,
      ledger.rows,
    );
    this.picture = (options.picture ?? ((g, r, b) => new Picture(g, r, b)))(
      game,
      ledger.rows,
      bindings,
    );
    this.recorder = new Recorder(new Machine(subject.rom));
    this.slots = slotsOf(subject);
    this.frame(powerOn); // frame 0: reset. No rule runs.
    this.step(powerOn); // frame 1: played by both, not compared.
  }

  private frame(sticks: Sticks): Observed {
    const held = controls(sticks);
    return this.recorder.frame(held.swcha, held);
  }

  /** Write the same state into the ROM's RAM and the interpreter. */
  stage(start: ReadonlyMap<string, number>): void {
    // That a game is over is the lowering's own state, which cannot be staged away.
    if (this.interpreter.isOver) throw new Error('the game ended before it could be staged');
    for (const [name, value] of start) {
      const slot = this.slots.find((s) => s.name === name);
      if (!slot) throw new Error(`"${name}" is not in this game's RAM`);
      this.recorder.machine.riot.ram[slot.at] = value & 0xff;
      this.interpreter.set(name, value);
    }
  }

  step(sticks: Sticks): Observed {
    const { interpreter, picture } = this;
    const { game, ledger } = this.subject;
    interpreter.beforePicture(sticks);
    picture.expect(interpreter);
    const seen = this.frame(sticks);
    // SHARED INPUT: the overlap is the emulator's. INTERPRETATION: it counts only
    // on the lines of the actors' own band, which is one band: the interpreter asks
    // about no other pair. The same two TIA objects also draw the
    // score digits, and SPEC 4.3 has a latch stand for a pair of actors only while
    // they have those objects to themselves; digits touching are not a hit.
    const crosser = game.scene.lanes?.crosser.name;
    interpreter.afterPicture((a, b) => {
      if (a === crosser && b === 'traffic') return crosserHit(seen.presence, ledger.rows);
      const band = game.scene.actors.find((actor) => actor.name === a)?.band ?? '';
      const { first, last } = drawableLines(ledger.rows, band);
      return overlaps(seen.presence, picture.objectOf(a), picture.objectOf(b), first, last);
    });
    return seen;
  }

  /**
   * The frame just stepped: its length, its RAM, its sound, and then its picture, which can be
   * wrong in more places than `formatFailure` shows.
   */
  disagreements(seen: Observed): Disagreement[] {
    const found: Disagreement[] = [];
    const wanted = `${FRAME_LINES} lines (3/37/192/30)`;
    const { result } = seen;
    const length = typeof result === 'string' ? result : showLength(result);
    if (length !== wanted) {
      found.push({ kind: 'frame', what: 'length', expected: wanted, actual: length });
    }
    if (typeof result === 'string') return found; // no frame, so nothing else to compare
    // After every rule of the frame: see the observation point in `Recorder`.
    for (const { name, at, signed } of this.slots) {
      const actual = valueIn(this.recorder.machine.riot.ram, { at, signed });
      const expected = this.interpreter.get(name);
      if (actual === expected) continue;
      const pair = { expected: String(expected), actual: String(actual) };
      found.push({ kind: 'state', what: name, ...pair });
    }
    found.push(...wrongSounds(this.interpreter, this.recorder.sounds()));
    found.push(...this.picture.compare(seen));
    return found;
  }
}

function showLength(r: FrameResult): string {
  const split = [r.vsyncLines, r.vblankLines, r.visibleLines, r.overscanLines].join('/');
  return `${r.scanlines} lines (${split})`;
}

/** Play one run from reset, comparing every frame, up to the first that is wrong. */
export function play(subject: Subject, run: Run, options: PlayOptions = {}): RunResult {
  const pair = new Pair(subject, run.powerOn, options);
  const { events } = pair.interpreter;
  if (run.start) pair.stage(run.start);
  for (const [i, sticks] of run.input.entries()) {
    const disagreements = pair.disagreements(pair.step(sticks));
    if (disagreements.length === 0) continue;
    const input = run.input.slice(0, i + 1);
    const frame = FIRST_COMPARED_FRAME + i;
    const failure = { title: subject.title, run, frame, input, disagreements };
    return { frames: i + 1, failure, events };
  }
  endedAsPlanned(run, events);
  return { frames: run.input.length, failure: null, events };
}

/**
 * Throws if a run staged to end a game, or to start the next, agreed without doing so:
 * both sides played on, and neither end nor restart was compared.
 */
export function endedAsPlanned({ name, must }: Run, events: ReadonlyMap<string, number>): void {
  if (!must) return;
  const { over, restarted } = gamesEnded(events);
  if (over === must.over && restarted === must.restarted) return;
  throw new Error(
    `"${name}" agreed, but ${over} games ended and ${restarted} started again, where it was ` +
      `staged for ${must.over} and ${must.restarted}`,
  );
}

/** Throws if a game that can end was compared without a game ending and starting again. */
export function gamesCompared(game: GameIr, events: ReadonlyMap<string, number>): void {
  if (game.runOut === null) return;
  const { over, restarted } = gamesEnded(events);
  if (over > 0 && restarted > 0) return;
  throw new Error(
    `${game.title} has lives, and agreed over ${over} ends and ${restarted} restarts`,
  );
}

/** Throws if a game with sounds was compared in silence, which a ROM with none would agree to. */
export function soundsCompared(game: GameIr, events: ReadonlyMap<string, number>): void {
  if (game.sounds.length === 0) return;
  if ([...events.keys()].some((name) => name.startsWith('played: '))) return;
  throw new Error(`${game.title} has sounds, and agreed without one being played`);
}

/**
 * The sounds an agreement says too little about, or "". One cut off in every run has a tail
 * that no ROM was held to, and the frames agreed all the same.
 */
export function unheardSounds(game: GameIr, events: ReadonlyMap<string, number>): string {
  const names = game.sounds.map(({ name }) => name);
  const silent = names.filter((name) => !events.has(`played: ${name}`));
  const cut = names.filter((name) => !silent.includes(name) && !events.has(`finished: ${name}`));
  const list = (what: string, which: readonly string[]) =>
    which.length > 0 ? [`${what}: ${which.map((name) => `"${name}"`).join(', ')}`] : [];
  return [...list('never started', silent), ...list('never heard to its end', cut)].join('; ');
}

export interface SoakResult extends RunResult {
  readonly runs: number;
}

/** Play `frames` frames planned from `seed`, stopping at the first failure. */
export function soak(
  subject: Subject,
  seed: number,
  frames: number,
  options: PlayOptions = {},
): SoakResult {
  const events = new Map<string, number>();
  let played = 0;
  let runs = 0;
  for (const run of plan(subject, seed, frames)) {
    const result = play(subject, run, options);
    played += result.frames;
    runs += 1;
    for (const [name, count] of result.events) events.set(name, (events.get(name) ?? 0) + count);
    if (result.failure) return { frames: played, runs, failure: result.failure, events };
  }
  gamesCompared(subject.game, events);
  soundsCompared(subject.game, events);
  return { frames: played, runs, failure: null, events };
}

const SHOWN = 12;

/** A failure as text: enough to replay it and to see what was wrong. */
export function formatFailure(failure: Failure): string {
  const { run, disagreements } = failure;
  const start = run.start
    ? [...run.start].map(([name, value]) => `${name}=${value}`).join(' ')
    : 'reset';
  const shown = disagreements.slice(0, SHOWN).map(({ kind, what, line, expected, actual }) => {
    const where = line === undefined ? '' : ` line ${line}`;
    return `  ${kind} ${what}${where}: expected ${expected}, got ${actual}`;
  });
  const rest = disagreements.length - shown.length;
  return [
    `${failure.title}: the ROM and the interpreter disagree on frame ${failure.frame}`,
    `  run:   ${run.name}, from seed ${run.seed} planned for ${run.budget} frames`,
    // `npm run variants` plans for 0 frames, which this command refuses. 1 plans the same runs.
    `  again: npm run playtest -- --seed ${run.seed} --frames ${run.budget || 1} <the game's .p1>`,
    `  start: ${start}`,
    ...(run.powerOn ? [`  power-on: ${formatSticks(run.powerOn)}`] : []),
    `  input: ${formatInput(failure.input)}`,
    ...shown,
    ...(rest > 0 ? [`  ... and ${rest} more`] : []),
  ].join('\n');
}

/** Both sticks of one frame: "[1:up 2:-]", or "[1:up+fire 2:-]" with a button down. */
function formatSticks({ joystick1, joystick2 }: Sticks): string {
  const stick = (s: Stick) =>
    (['up', 'down', 'left', 'right', 'fire'] as const).filter((d) => s[d]).join('+') || '-';
  return `[1:${stick(joystick1)} 2:${stick(joystick2)}]`;
}

/** Input as runs of frames: "5x[1:up 2:-] 3x[1:down 2:left]". */
function formatInput(input: readonly Sticks[]): string {
  const runs: { text: string; count: number }[] = [];
  for (const sticks of input) {
    const text = formatSticks(sticks);
    const last = runs[runs.length - 1];
    if (last?.text === text) last.count += 1;
    else runs.push({ text, count: 1 });
  }
  return runs.map(({ text, count }) => `${count}x${text}`).join(' ');
}
