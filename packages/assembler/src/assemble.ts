import { readFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { MODE_SIZE, type Mode, OPCODES } from './opcodes.ts';

export interface AssembleOptions {
  /** Directories searched by `include`, in order. */
  readonly includeDirs?: readonly string[];
}

export interface AssembleResult {
  /** Raw image from the lowest to the highest emitted address, DASM -f3 style. */
  readonly rom: Uint8Array;
  readonly symbols: ReadonlyMap<string, number>;
  readonly origin: number;
  /** Passes run, the last being the one in which nothing moved. */
  readonly passes: number;
}

export class AssemblyError extends Error {
  constructor(
    message: string,
    readonly file: string,
    readonly line: number,
  ) {
    super(`${file}:${line}: ${message}`);
    this.name = 'AssemblyError';
  }
}

/**
 * What one `org` begins runs into what another begins, or off the end of memory.
 *
 * The image cannot hold both, and nothing about its length shows it: a program a
 * byte too big for a 4 KiB cartridge is still 4096 bytes, with a byte of it lost
 * under the vectors. `end` is measured from the settled program, and counts on past
 * $FFFF, so `end - limit` is how many bytes have to go.
 */
export class OverrunError extends AssemblyError {
  constructor(
    /** Where the section that is too long begins. */
    readonly origin: number,
    /** The address after its last byte. */
    readonly end: number,
    /** Where it had to stop: the next section, or $10000. */
    readonly limit: number,
    file: string,
    line: number,
  ) {
    const over = end - limit;
    super(
      `what begins here, at ${show(origin)}, runs ${over} byte${over === 1 ? '' : 's'} past ` +
        (limit === MEMORY_END ? 'the end of memory' : `${show(limit)}, where another org begins`),
      file,
      line,
    );
    this.name = 'OverrunError';
  }
}

const MEMORY_END = 0x10000;

/** The bytes one `org` begins. `end` is not wrapped at $10000. */
interface Section {
  readonly source: SourceLine;
  readonly origin: number;
  end: number;
}

/** Refuses sections that do not fit beside each other, at the one that is too long. */
function checkSections(sections: readonly Section[]): void {
  for (const section of sections) {
    const next = sections
      .filter((other) => other !== section && other.origin >= section.origin)
      .reduce((least, other) => Math.min(least, other.origin), MEMORY_END);
    if (section.end <= next) continue;
    const { source, origin, end } = section;
    throw new OverrunError(origin, end, next, source.file, source.line);
  }
}

interface SourceLine {
  readonly file: string;
  readonly line: number;
  readonly text: string;
}

/** Expand `include` directives depth-first into one flat line list. */
function loadSource(
  path: string,
  includeDirs: readonly string[],
  seen: string[] = [],
): SourceLine[] {
  const resolved = resolve(path);
  if (seen.includes(resolved)) throw new Error(`circular include: ${resolved}`);
  return expandText(readFileSync(resolved, 'utf8'), resolved, includeDirs, seen);
}

/**
 * The same expansion, starting from text already in memory.
 *
 * `resolved` names where the text CAME from -- a real path for a file, a
 * synthetic one for generated source. It is what `include` paths resolve
 * relative to and what an AssemblyError reports, so generated assembly gets
 * failures that point somewhere rather than at an empty string.
 */
function expandText(
  source: string,
  resolved: string,
  includeDirs: readonly string[],
  seen: string[] = [],
): SourceLine[] {
  const out: SourceLine[] = [];
  const raw = source.split(/\r?\n/);

  raw.forEach((text, index) => {
    const include = /^\s*include\s+"([^"]+)"/i.exec(text);
    const name = include?.[1];
    if (name) {
      const candidates = [
        resolve(dirname(resolved), name),
        ...includeDirs.map((d) => resolve(d, name)),
      ];
      const found = candidates.find((candidate) => {
        try {
          readFileSync(candidate);
          return true;
        } catch {
          return false;
        }
      });
      if (!found) throw new AssemblyError(`include not found: ${name}`, resolved, index + 1);
      out.push(...loadSource(found, includeDirs, [...seen, resolved]));
      return;
    }
    out.push({ file: resolved, line: index + 1, text });
  });
  return out;
}

/** Strip comments. These sources contain no string literals, so this is safe. */
function stripComment(text: string): string {
  const semi = text.indexOf(';');
  return (semi === -1 ? text : text.slice(0, semi)).replace(/\s+$/, '');
}

type Symbols = Map<string, number>;

/**
 * Evaluate a DASM-flavoured expression: $hex, %binary, decimal, symbols,
 * `*` for the current address, `<`/`>` byte selectors, + - * / & | and parens.
 */
function evaluate(expr: string, symbols: Symbols, pc: number, scope: string): number {
  const s = expr.trim();
  let i = 0;

  const peek = (): string => s[i] ?? '';
  const skipSpace = (): void => {
    while (i < s.length && /\s/.test(s[i] ?? '')) i += 1;
  };

  function primary(): number {
    skipSpace();
    const c = peek();
    if (c === '(') {
      i += 1;
      const v = additive();
      skipSpace();
      if (peek() === ')') i += 1;
      return v;
    }
    if (c === '<') {
      i += 1;
      return primary() & 0xff;
    }
    if (c === '>') {
      i += 1;
      return (primary() >> 8) & 0xff;
    }
    if (c === '-') {
      i += 1;
      return -primary();
    }
    if (c === '~') {
      i += 1;
      return ~primary();
    }
    if (c === '$') {
      i += 1;
      const m = /^[0-9a-fA-F]+/.exec(s.slice(i));
      if (!m) throw new Error(`bad hex in "${expr}"`);
      i += m[0].length;
      return parseInt(m[0], 16);
    }
    if (c === '%') {
      i += 1;
      const m = /^[01]+/.exec(s.slice(i));
      if (!m) throw new Error(`bad binary in "${expr}"`);
      i += m[0].length;
      return parseInt(m[0], 2);
    }
    if (c === '*') {
      i += 1;
      return pc;
    }
    if (/[0-9]/.test(c)) {
      const m = /^[0-9]+/.exec(s.slice(i));
      if (!m) throw new Error(`bad number in "${expr}"`);
      i += m[0].length;
      return parseInt(m[0], 10);
    }
    const m = /^[.A-Za-z_][A-Za-z0-9_]*/.exec(s.slice(i));
    if (!m) throw new Error(`unexpected "${s.slice(i)}" in "${expr}"`);
    i += m[0].length;
    const scoped = m[0].startsWith('.') ? `${scope}${m[0]}` : m[0];
    const value = symbols.has(scoped) ? symbols.get(scoped) : symbols.get(m[0]);
    if (value === undefined) throw new Error(`undefined symbol "${m[0]}"`);
    return value;
  }

  function multiplicative(): number {
    let v = primary();
    for (;;) {
      skipSpace();
      const c = peek();
      if (c === '*') {
        i += 1;
        v *= primary();
      } else if (c === '/') {
        i += 1;
        const d = primary();
        v = d === 0 ? 0 : Math.floor(v / d);
      } else if (c === '&') {
        i += 1;
        v &= primary();
      } else if (c === '|') {
        i += 1;
        v |= primary();
      } else {
        return v;
      }
    }
  }

  function additive(): number {
    let v = multiplicative();
    for (;;) {
      skipSpace();
      const c = peek();
      if (c === '+') {
        i += 1;
        v += multiplicative();
      } else if (c === '-') {
        i += 1;
        v -= multiplicative();
      } else {
        return v;
      }
    }
  }

  const result = additive();
  skipSpace();
  if (i < s.length) throw new Error(`trailing "${s.slice(i)}" in "${expr}"`);
  return result;
}

interface Operand {
  readonly mode: Mode | 'auto';
  readonly expr: string;
  readonly indexed?: 'x' | 'y';
}

/** Classify an operand's addressing mode from its syntax alone. */
function parseOperand(raw: string): Operand {
  const text = raw.trim();
  if (text === '') return { mode: 'imp', expr: '' };
  if (/^[Aa]$/.test(text)) return { mode: 'acc', expr: '' };
  if (text.startsWith('#')) return { mode: 'imm', expr: text.slice(1) };

  const izx = /^\(\s*(.+?)\s*,\s*[Xx]\s*\)$/.exec(text);
  if (izx?.[1]) return { mode: 'izx', expr: izx[1] };
  const izy = /^\(\s*(.+?)\s*\)\s*,\s*[Yy]$/.exec(text);
  if (izy?.[1]) return { mode: 'izy', expr: izy[1] };
  const ind = /^\(\s*(.+?)\s*\)$/.exec(text);
  if (ind?.[1]) return { mode: 'ind', expr: ind[1] };
  const idxX = /^(.+?)\s*,\s*[Xx]$/.exec(text);
  if (idxX?.[1]) return { mode: 'auto', expr: idxX[1], indexed: 'x' };
  const idxY = /^(.+?)\s*,\s*[Yy]$/.exec(text);
  if (idxY?.[1]) return { mode: 'auto', expr: idxY[1], indexed: 'y' };
  return { mode: 'auto', expr: text };
}

/**
 * DASM's limit: v2.20.17's src/main.c declares `int nMaxPasses = 10` (line
 * 132), starts at `pass = 1` (399) and gives up `if (pass > nMaxPasses)` (717).
 * Each pass can settle one more operand whose size depends on an address the
 * previous pass's shrink moved, so a chain of n of them needs n + 2 passes
 * (test/assemble.test.ts). At 8, chains DASM accepts were refused.
 */
const MAX_PASSES = 10;

/**
 * The values DASM v2.20.17 accepts for one byte, and emits as `value & $FF`.
 * An immediate is refused below -$FF (src/ops.c:314) and above $FF (ops.c:321,
 * no wider form, error at 358); `dc.b` outside -$FF to $FF (ops.c:839). So
 * `and #~$80`, -129, is $7F, as it is in DASM.
 *
 * `(zp),Y` and `(zp,X)` have no lower bound there: the negative check
 * (ops.c:309-318) lists neither mode, and a negative value sizes as one byte
 * (ops.c:180-183), so it never enters the loop at 321 that refuses above $FF.
 */
const fitsByte = (value: number): boolean => value >= -0xff && value <= 0xff;
const fitsPointer = (value: number): boolean => value <= 0xff;

const show = (value: number): string =>
  value < 0 ? String(value) : `$${value.toString(16).toUpperCase()}`;

/**
 * Assemble source text that is already in memory.
 *
 * `name` is the path the text is treated as living at: `include` resolves
 * relative to its directory, and diagnostics quote it. Generated assembly has
 * no file of its own, so the caller supplies a name saying where it came from.
 *
 * This exists because `buildStatic` emits assembly and has to assemble it
 * without a round trip through the filesystem. A temp file would make the
 * compiler's output depend on a writable directory, and would leave the source
 * a failure refers to somewhere the failure cannot show you.
 */
export function assembleSource(
  source: string,
  name: string,
  options: AssembleOptions = {},
): AssembleResult {
  return assembleLines(expandText(source, resolve(name), options.includeDirs ?? []));
}

export function assemble(path: string, options: AssembleOptions = {}): AssembleResult {
  return assembleLines(loadSource(path, options.includeDirs ?? []));
}

function assembleLines(lines: SourceLine[]): AssembleResult {
  const symbols: Symbols = new Map();
  /** Instruction sizes by source index, refined across passes. */
  const sizes = new Map<number, number>();
  let emittedFinal = new Map<number, number>();
  let sectionsFinal: readonly Section[] = [];
  let passes = 0;

  // Multi-pass: an operand can shrink from absolute to zero page once its
  // symbol is known, which shifts every later address. Iterate to a fixed point.
  //
  // So nothing measured from an address is final until a pass changes no
  // label, equate or instruction size. A check that depends on one -- a branch's
  // reach, whether an operand fits zero page where only zero page exists, or
  // fits the one byte an immediate or `.byte` has, and whether an equate given
  // twice agrees -- is recorded as `pending` and raised, the first of them,
  // only from a pass that settled. Raised earlier, it judged addresses that a
  // later pass moved: a scene whose branch settles 7 bytes away was refused at
  // 142 (test/assemble.test.ts).
  for (let pass = 0; pass < MAX_PASSES; pass += 1) {
    const emitted = new Map<number, number>();
    const lastPass = pass === MAX_PASSES - 1;
    let pc = 0;
    let scope = '';
    let emitting = true; // false inside `seg.u`
    const state: {
      /** The first line whose label, value or size differs from the last pass. */
      unsettled: SourceLine | null;
      /** The first address-dependent error, raised only if this pass settles. */
      pending: AssemblyError | null;
    } = { unsettled: null, pending: null };
    /** Where and as what each symbol was first defined in this pass. */
    const defined = new Map<string, { source: SourceLine; value: number }>();

    /** What each `org` has begun that holds a byte, in the order they are written. */
    const sections: Section[] = [];
    /** The last `org`, until something is emitted after it. */
    let begun: SourceLine | null = lines[0] ?? null;

    // `pc` counts on past $FFFF. Wrapped to 0, it moved a program too big for
    // memory into zero page, and what was then refused was a branch.
    const emit = (byte: number): void => {
      if (emitting) {
        if (begun) sections.push({ source: begun, origin: pc, end: pc });
        begun = null;
        emitted.set(pc, byte & 0xff);
        const section = sections.at(-1);
        if (section) section.end = pc + 1;
      }
      pc += 1;
    };

    lines.forEach((source, index) => {
      const text = stripComment(source.text);
      if (text.trim() === '') return;

      const fail = (message: string): never => {
        throw new AssemblyError(message, source.file, source.line);
      };
      const unsettle = (): void => {
        state.unsettled ??= source;
      };
      const defer = (message: string): void => {
        state.pending ??= new AssemblyError(message, source.file, source.line);
      };
      /** A byte operand, judged once addresses settle: it may still be moving. */
      const byte = (value: number, fits = fitsByte): number => {
        if (!fits(value)) defer(`value ${show(value)} does not fit in one byte`);
        return value;
      };
      // A name defined again, by a label or `=`, is accepted when the values
      // agree and refused at the second definition when they do not, as DASM
      // does (symbols.c:190 for a label, ops.c:1072 for `=`). Values can differ
      // only on a pass that has not settled, so the first is kept and the two
      // are judged once nothing moves. Overwriting each other every pass, they
      // used to surface as "did not settle", at the first.
      const define = (name: string, value: number): boolean => {
        const first = defined.get(name);
        if (!first) {
          defined.set(name, { source, value });
          return true;
        }
        if (first.value !== value) {
          const where =
            first.source.file === source.file
              ? `line ${first.source.line}`
              : `${basename(first.source.file)}:${first.source.line}`;
          defer(
            `"${name}" is already defined, at ${where}, as ${show(first.value)}, not ${show(value)}`,
          );
        }
        return false;
      };
      const start = pc;

      // A label must start in column 0; anything indented is an instruction.
      let rest = text;
      let label: string | null = null;
      if (!/^\s/.test(text)) {
        const labelMatch = /^([.A-Za-z_][A-Za-z0-9_]*)(.*)$/.exec(text);
        if (labelMatch?.[1]) {
          label = labelMatch[1];
          rest = labelMatch[2] ?? '';
        }
      }

      const words = rest.trim();
      const equate = label ? /^=\s*(.+)$/.exec(words) : null;

      if (label && !equate) {
        const full = label.startsWith('.') ? `${scope}${label}` : label;
        if (!label.startsWith('.')) scope = label;
        if (define(full, pc)) {
          if (symbols.get(full) !== pc) unsettle();
          symbols.set(full, pc);
        }
      }

      if (words === '') return;

      const [head = '', ...tailParts] = words.split(/\s+/);
      const tail = tailParts.join(' ').trim();
      const directive = head.toLowerCase();

      try {
        const equateExpr = equate?.[1];
        if (equateExpr && label) {
          const value = evaluate(equateExpr, symbols, pc, scope);
          if (define(label, value)) {
            if (symbols.get(label) !== value) unsettle();
            symbols.set(label, value);
          }
          return;
        }

        switch (directive) {
          case 'processor':
            return;
          case 'subroutine':
            if (label) scope = label;
            return;
          case 'seg':
            emitting = true;
            return;
          case 'seg.u':
            emitting = false;
            return;
          case 'org':
            pc = evaluate(tail, symbols, pc, scope) & 0xffff;
            begun = source;
            return;
          case 'align': {
            const n = evaluate(tail, symbols, pc, scope);
            while (n > 0 && pc % n !== 0) emit(0);
            return;
          }
          case 'ds': {
            const n = evaluate(tail, symbols, pc, scope);
            sizes.set(index, n);
            for (let k = 0; k < n; k += 1) emit(0);
            return;
          }
          case '.byte':
          case 'byte':
          case 'dc':
          case 'dc.b': {
            const parts = tail.split(',');
            sizes.set(index, parts.length);
            for (const part of parts) emit(byte(evaluate(part, symbols, pc, scope)));
            return;
          }
          case '.word':
          case 'word':
          case 'dc.w': {
            const parts = tail.split(',');
            sizes.set(index, 2 * parts.length);
            for (const part of parts) {
              const v = evaluate(part, symbols, pc, scope) & 0xffff;
              emit(v & 0xff);
              emit((v >> 8) & 0xff);
            }
            return;
          }
          default:
            break;
        }

        const mnemonic = head.toUpperCase();
        const table = OPCODES[mnemonic];
        if (!table) {
          throw new AssemblyError(
            `unknown instruction or directive "${head}"`,
            source.file,
            source.line,
          );
        }

        const operand = parseOperand(tail);
        let mode: Mode;

        if (operand.mode === 'imp' && table.acc && !table.imp) {
          mode = 'acc';
        } else if (operand.mode !== 'auto') {
          mode = operand.mode;
        } else if (table.rel) {
          mode = 'rel';
        } else {
          // Prefer zero page when the value is known to fit and a zp form
          // exists. This is the rule DASM applies, and byte parity requires it.
          let value: number | null = null;
          try {
            value = evaluate(operand.expr, symbols, pc, scope);
          } catch {
            value = null;
          }
          const zpMode: Mode =
            operand.indexed === 'x' ? 'zpx' : operand.indexed === 'y' ? 'zpy' : 'zp';
          const absMode: Mode =
            operand.indexed === 'x' ? 'abx' : operand.indexed === 'y' ? 'aby' : 'abs';
          const fits = value !== null && value >= 0 && value <= 0xff;
          if (table[absMode] === undefined && table[zpMode] !== undefined) {
            // Only the zero-page form exists (STX zp,Y and STY zp,X). A value
            // not known yet, or known only from a pass that has not settled,
            // is no reason to refuse: size it as zero page and judge the
            // value once addresses stop moving.
            if (value !== null && !fits)
              defer(`${mnemonic} does not support ${absMode} addressing`);
            mode = zpMode;
          } else {
            mode = fits && table[zpMode] !== undefined ? zpMode : absMode;
          }
        }

        const opcode = table[mode];
        if (opcode === undefined) {
          throw new AssemblyError(
            `${mnemonic} does not support ${mode} addressing`,
            source.file,
            source.line,
          );
        }

        const size = MODE_SIZE[mode];
        if (sizes.get(index) !== size) {
          sizes.set(index, size);
          unsettle();
        }

        const instructionPc = pc;
        emit(opcode);
        if (size === 1) return;

        const value = evaluate(operand.expr, symbols, instructionPc, scope);
        if (mode === 'rel') {
          // Measured from this pass's addresses, which a later pass may move.
          const offset = value - (instructionPc + 2);
          if (offset < -128 || offset > 127) defer(`branch out of range (${offset} bytes)`);
          emit(offset & 0xff);
        } else if (mode === 'imm') {
          emit(byte(value));
        } else if (mode === 'izx' || mode === 'izy') {
          emit(byte(value, fitsPointer));
        } else if (size === 2) {
          emit(value & 0xff);
        } else {
          emit(value & 0xff);
          emit((value >> 8) & 0xff);
        }
      } catch (error) {
        if (error instanceof AssemblyError) throw error;
        // Forward references are expected to be unresolved on early passes.
        if (lastPass) fail((error as Error).message);
        unsettle();
        // Hold the line's place at its own size, counting what it already
        // emitted: an instruction is sized before its operand is read, and data
        // by its count. An equate, `org` or `align` takes no room, and a `ds`
        // keeps last pass's count, or none before it has one.
        const assumed = sizes.get(index) ?? 0;
        while (pc - start < assumed) emit(0);
      }
    });

    emittedFinal = emitted;
    sectionsFinal = sections;
    const moved = state.unsettled;
    if (moved === null && pass > 0) {
      if (state.pending) throw state.pending;
      passes = pass + 1;
      break;
    }
    // Returning this pass's bytes would encode addresses its own symbols no
    // longer agree with, so a source that never settles is refused, at the
    // first line that was still moving.
    if (lastPass && moved) {
      throw new AssemblyError(
        `addresses did not settle in ${MAX_PASSES} passes`,
        moved.file,
        moved.line,
      );
    }
  }

  checkSections(sectionsFinal);

  const addresses = [...emittedFinal.keys()].sort((a, b) => a - b);
  const first = addresses[0];
  const last = addresses[addresses.length - 1];
  if (first === undefined || last === undefined) throw new Error('assembled nothing');

  // DASM pads unwritten bytes inside the image with $FF, not $00. Byte parity
  // depends on matching that: a 4 KiB cartridge is mostly gap, and $00 would
  // disassemble as BRK where $FF is an unused opcode.
  const image = new Uint8Array(last - first + 1).fill(0xff);
  for (const [address, byte] of emittedFinal) image[address - first] = byte;

  return { rom: image, symbols, origin: first, passes };
}
