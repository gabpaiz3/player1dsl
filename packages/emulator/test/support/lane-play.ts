import { assembleSource } from '@player1dsl/assembler';
import { type BuildResult, build, check } from '@player1dsl/compiler';
import { parse } from '@player1dsl/parser';
import { Machine, TIA_WRITE_NAMES } from '../../src/index.ts';
import { LANE_FIRST_VISIBLE, type LaneFrame, START_REGISTERS } from './lane-cases.ts';
import type { Stick } from './lane-model.ts';

/**
 * A FULL build of a lanes `.p1`, played a frame at a time: lane crossing's
 * phase D rules, run in the emulator.
 *
 * Like `rally-rules.test.ts`'s `Run`, it reads and writes RAM by the ROM's own
 * symbols, because the subject is the rules' arithmetic. Every frame is traced
 * and its length recorded, so a test can hold every frame it ran to 262 lines.
 *
 * FRAME NUMBERING. The constructor runs `settle` idle frames (default 2: frame
 * 0 is cut short by reset, frame 1 starts with VBLANK never set). The rules RUN
 * during those frames, so a test stages the RAM it counts from after
 * settling. Frame 1 is the first `frame()` after that. With `settle: 0` it is
 * the first `runFrame` after power-on, which ends at the first VSYNC having run
 * the reset and no rule: MEASURED, frame 2 is the first the rules run in, and
 * it runs with VBLANK never set (3/0/229/30). RAM read "after frame n" is read once
 * `runFrame` returns, so it includes that frame's overscan.
 */

const SOURCE = 'lane-play.p1';

/** SWCHA's joystick-1 bits, active LOW: the hardware's, not the compiler's. */
const JOYSTICK1 = { up: 0x10, down: 0x20, left: 0x40, right: 0x80 } as const;

/** The SWCHA byte for joystick 1 held as `stick`, joystick 2 released. */
export function swcha(stick: Stick = {}): number {
  let value = 0xff;
  for (const [direction, bit] of Object.entries(JOYSTICK1)) {
    if (stick[direction as keyof Stick]) value &= ~bit;
  }
  return value;
}

const ADDRESS: ReadonlyMap<string, number> = new Map(
  Object.entries(TIA_WRITE_NAMES).map(([code, name]) => [name, Number(code)]),
);

/** The text with everything from `\nevery frame:` on replaced, after asserting it is there. */
export function withRules(text: string, rules: string): string {
  const at = text.indexOf('\nevery frame:');
  if (at < 0) throw new Error('the text has no "every frame:" section to replace');
  return `${text.slice(0, at + 1)}${rules}`;
}

/**
 * `source` with `from` replaced by `to`, after asserting `from` occurs ONCE.
 *
 * Every known-positive patches the emitted source through this. `from` runs
 * from an anchor line that is unique (a fragment's comment, a label, a branch)
 * through the target, so a target that occurs in several fragments
 * (`cmp #160`, `ldy #$FF`, `ldy frog_lane`) is patched in exactly one, and a
 * patch that silently missed cannot leave a test running the unpatched ROM.
 */
export function patchOnce(source: string, from: string, to: string): string {
  const count = source.split(from).length - 1;
  if (count !== 1) throw new Error(`the patch "${from}" matched ${count} times, not once`);
  return source.replace(from, to);
}

/** Builds and assemblies, by text: many tests play one ROM from a fresh machine. */
const builds = new Map<string, BuildResult>();
const assemblies = new Map<string, ReturnType<typeof assembleSource>>();

function built(text: string): BuildResult {
  let found = builds.get(text);
  if (!found) {
    found = build(check(parse(text, SOURCE)));
    builds.set(text, found);
  }
  return found;
}

function assembledFrom(source: string): ReturnType<typeof assembleSource> {
  let found = assemblies.get(source);
  if (!found) {
    found = assembleSource(source, 'lane-play.asm');
    if (found.rom.byteLength !== 4096) throw new Error('the ROM is not 4096 bytes');
    assemblies.set(source, found);
  }
  return found;
}

export interface LanePlayOptions {
  /** Idle frames run before frame 1. Default 2. */
  readonly settle?: number;
  /** Applied to the emitted source before it is assembled: a known-positive. */
  readonly patch?: (source: string) => string;
}

export class LanePlay {
  readonly result: BuildResult;
  /** The assembly that was run: the build's, or its patched copy. */
  readonly source: string;
  readonly symbols: ReadonlyMap<string, number>;
  readonly machine: Machine;
  /** The length of every frame run by `frame()`, in order. */
  readonly lengths: number[] = [];
  /** Each of those frames' split, as `vsync/vblank/visible/overscan`. */
  readonly splits: string[] = [];
  /** The last frame `frame()` ran. */
  last: LaneFrame | null = null;

  constructor(text: string, options: LanePlayOptions = {}) {
    this.result = built(text);
    this.source = options.patch ? options.patch(this.result.source) : this.result.source;
    const assembled = assembledFrom(this.source);
    this.symbols = assembled.symbols;
    this.machine = new Machine(assembled.rom);
    for (let i = 0; i < (options.settle ?? 2); i += 1) this.machine.runFrame();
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

  /**
   * One traced frame with joystick 1 held as `stick`, and the state its
   * visible region starts from, reconstructed as `runLaneCase` does it, so
   * `compareLaneFrames` can read it.
   */
  frame(stick: Stick = {}): LaneFrame {
    const latched = Uint8Array.from(this.machine.tia.registers);
    const frame = this.machine.runFrame({ trace: true, swcha: swcha(stick) });
    for (const w of frame.writes ?? []) {
      if (w.line < LANE_FIRST_VISIBLE) latched[w.register] = w.value;
    }
    const start: Record<string, number> = {};
    for (const name of START_REGISTERS) start[name] = latched[ADDRESS.get(name) ?? -1] ?? -1;
    this.lengths.push(frame.scanlines);
    this.splits.push(
      [frame.vsyncLines, frame.vblankLines, frame.visibleLines, frame.overscanLines].join('/'),
    );
    this.last = { frame, start };
    return this.last;
  }

  /** Frames, numbered from 1, that were not 262 lines split 3/37/192/30. */
  long(): string[] {
    return this.lengths.flatMap((lines, i) =>
      lines === 262 && this.splits[i] === '3/37/192/30'
        ? []
        : [`frame ${i + 1}: ${lines} (${this.splits[i]})`],
    );
  }
}
