/**
 * Tokens to AST, by recursive descent.
 *
 * Diagnostics accumulate and the parser resynchronises to the next line rather
 * than stopping at the first error, so one run reports everything wrong with a
 * file. A compiler that reports one error per run makes the author round-trip
 * once per mistake.
 */

import type {
  ActorDecl,
  BandDecl,
  BandItem,
  Commented,
  CrosserDecl,
  Decl,
  Direction,
  Edge,
  Expr,
  LaneDecl,
  LanesDecl,
  LanesItem,
  LivesDecl,
  MemberRef,
  MoveAxes,
  MoveBy,
  NameRef,
  PaletteEntry,
  PlayfieldDecl,
  Program,
  ScoreDecl,
  SoundKind,
  SoundLine,
  Spacing,
  SpriteDecl,
  Stmt,
  TrafficDecl,
  Velocity,
} from './ast.ts';
import { lex, type Token } from './lexer.ts';
import { type Diagnostic, P1Error, type Span } from './span.ts';

/** Thrown internally to unwind to the nearest resynchronisation point. */
class Bail extends Error {}

const PLAYFIELD_MODES = new Set(['reflect', 'repeat', 'asymmetric']);
const EDGES: ReadonlySet<string> = new Set<Edge>(['top', 'bottom', 'left', 'right']);
/**
 * A Map, not an object literal: the key is source text, and `ADVERBS['toString']`
 * on an object finds Object.prototype's function. That parsed `moves toString
 * with ...` with `axes` set to a function, and `p1 fmt` then overwrote the
 * author's file with `moves undefinedwith`.
 */
const ADVERBS: ReadonlyMap<string, MoveAxes> = new Map([
  ['vertically', 'vertical'],
  ['horizontally', 'horizontal'],
]);

/** Words that open a lane's attributes, so a lane is never named one of them. */
const LANE_KEYWORDS: ReadonlySet<string> = new Set(['height', 'color', 'with']);
const DIRECTIONS: ReadonlySet<string> = new Set<Direction>(['left', 'right']);
const SPACINGS: ReadonlySet<string> = new Set<Spacing>(['close', 'medium', 'wide']);
/**
 * E116's hints: the attribute every colourless line left out. `check` refused
 * one anyway (`E201 no colour named ""`), but `p1 fmt` reached it first and
 * wrote `color ` with nothing after it: at the end of a line that no longer
 * parsed, and before `controls joystick1` a colour named "controls".
 */
const ACTOR_FORM =
  'an actor reads `actor NAME uses ART at (X, Y) color C [controls J] [velocity (VX, VY)]`';
const BLOCK_FORM =
  'a block actor reads `actor NAME is block WxH at (X, Y) color C [controls J] [velocity (VX, VY)]`';
const CROSSER_FORM = 'a crosser reads `actor NAME uses ART at X in LANE color C [controls J]`';
const SCORE_FORM = 'a score reads `score NAME at (X, Y) [digits N] [start N] color C`';
/** E139's hints: lives, and the rule and the action that end a game. */
const LIVES_FORM = 'lives read `lives NAME at (X, Y) start N [icon SPRITE] color C`';
const GAME_OVER_FORM =
  'a game over reads `game over color C until joystickN fires`, and is the last line of a ' +
  '`when NAME run out:` rule';
const RUN_OUT_FORM =
  'the rule reads `when NAME run out:`, where NAME is the lives it is about, with ' +
  '`game over color C until joystickN fires` indented below it';
const LIFE_FORM = 'only lives are taken from, one at a time: `lives NAME -= 1`';
const LIVES_PLACE =
  'lives are declared in the first band of a scene, and taken in a `when` rule: `lives NAME -= 1`';
/** E140's hints: a sound, a line of one, and the two forms that play them. */
const SOUND_FORM =
  'a sound reads `sound NAME [channel 0 or 1]:`, with its lines indented below it, such as ' +
  '`tone pitch 12 volume 6 for 4 frames`';
const SOUND_LINE_FORM =
  'a line of a sound reads `KIND pitch P [to Q] volume V [fading] for N frames`, in whole ' +
  'numbers and in this order';
const PLAY_FORM = 'a rule plays a sound with `play NAME`, one sound to a line';
const HOPS_FORM =
  'the rule reads `when NAME hops:`, where NAME is the crosser, with `play NAME` indented below ' +
  'it. A rule about the lane it hops into is `when NAME reaches LANE:`';
const SOUND_PLACE =
  'a sound is described outside the scene and the rules, beside the sprites, and played from a ' +
  'rule with `play NAME`';
const PLAY_PLACE = 'a sound is played in a `when` rule: `play NAME`, indented below it';
/** What one word of a line may be. `low tone` is the one kind of two words. */
const SOUND_KINDS: ReadonlySet<string> = new Set<SoundKind>(['tone', 'buzz', 'noise', 'engine']);
/** E141's hint. */
const SOUND_KIND_WORDS = 'a line starts with tone, low tone, buzz, noise or engine';
/** The words that make a statement of whatever name comes before them, and what follows each. */
const VERBS: ReadonlyMap<string, readonly string[]> = new Map([
  ['moves', ['with', 'by', 'within', 'vertically', 'horizontally']],
  ['hops', ['with']],
  ['returns', ['to']],
]);
/** E138's hint: the one order a lane line is read in. */
const LANE_FORM =
  'a lane reads `lane [NAME] [height N] color C [with ART at X color C moving left|right ' +
  'speed N [copies N close|medium|wide]]`';

class Parser {
  private index = 0;
  private pending: string[] = [];
  readonly diagnostics: Diagnostic[] = [];

  constructor(private readonly tokens: readonly Token[]) {}

  // --- token access --------------------------------------------------------

  /**
   * Comments never reach the grammar. They are drained here into `pending` and
   * claimed by whichever construct starts next, which is what lets every rule
   * below stay unaware that comments exist.
   */
  private drain(): void {
    while (this.tokens[this.index]?.kind === 'comment') {
      this.pending.push(this.tokens[this.index]?.text ?? '');
      this.index += 1;
    }
  }

  private peek(offset = 0): Token {
    this.drain();
    return this.tokens[this.index + offset] ?? (this.tokens.at(-1) as Token);
  }

  private next(): Token {
    this.drain();
    const token = this.peek();
    if (token.kind !== 'eof') this.index += 1;
    return token;
  }

  /** Take the comments accumulated above the construct starting here. */
  private takeComments(): string[] {
    this.drain();
    const taken = this.pending;
    this.pending = [];
    return taken;
  }

  /** The comments of the construct starting here: those above it, and the one that ends its line. */
  private takeNotes(): Commented {
    const leading = this.takeComments();
    // Walked and not copied: a copy for each line made a game with much art take seconds.
    let at = this.index;
    while (at < this.tokens.length && this.tokens[at]?.kind !== 'newline') at += 1;
    const end = this.tokens[at];
    return end?.comment === undefined ? { leading } : { leading, beside: end.comment };
  }

  private at(kind: Token['kind'], text?: string): boolean {
    const token = this.peek();
    return token.kind === kind && (text === undefined || token.text === text);
  }

  private error(message: string, code: string, span: Span, hint?: string): never {
    this.diagnostics.push(hint ? { code, message, span, hint } : { code, message, span });
    throw new Bail(message);
  }

  private expect(kind: Token['kind'], code: string, text?: string): Token {
    if (!this.at(kind, text)) {
      const token = this.peek();
      this.error(
        `expected ${text ?? kind}, found ${token.kind === 'newline' ? 'end of line' : `"${token.text || token.kind}"`}`,
        code,
        token.span,
      );
    }
    return this.next();
  }

  private name(code = 'E101'): string {
    return this.expect('name', code).text;
  }

  private number(code = 'E102'): { value: number; hex: boolean } {
    const token = this.peek();
    if (token.kind !== 'number' && token.kind !== 'hex') {
      this.error(`expected a number, found "${token.text || token.kind}"`, code, token.span);
    }
    if (Number.isNaN(token.value)) {
      const hint = 'hex digits follow the `$`, as in `$0E`; a number without one is decimal';
      this.error(`expected a number, found "${token.text}"`, code, token.span, hint);
    }
    this.next();
    return { value: token.value ?? 0, hex: token.kind === 'hex' };
  }

  private punct(text: string, code = 'E103'): Token {
    return this.expect('punct', code, text);
  }

  private endOfLine(code = 'E104'): void {
    this.expect('newline', code);
  }

  /** Skip forward to the start of the next line, for error recovery. */
  private resync(): void {
    while (!this.at('eof')) {
      const token = this.next();
      if (token.kind === 'newline') return;
    }
  }

  // --- blocks --------------------------------------------------------------

  /** `:` newline INDENT ... DEDENT */
  private openBlock(code = 'E105'): void {
    this.punct(':', code);
    this.endOfLine(code);
    this.expect('indent', code);
  }

  private atBlockEnd(): boolean {
    return this.at('dedent') || this.at('eof');
  }

  private closeBlock(): void {
    if (this.at('dedent')) this.next();
  }

  /** Past an indented block, and every block in it. */
  private skipBlock(): void {
    let depth = 0;
    do {
      const { kind } = this.next();
      if (kind === 'indent') depth += 1;
      if (kind === 'dedent') depth -= 1;
    } while (depth > 0 && !this.at('eof'));
  }

  // --- program -------------------------------------------------------------

  parseProgram(file: string): Program {
    const decls: Decl[] = [];
    const span: Span = { file, offset: 0, length: 0, line: 1, column: 1 };

    while (!this.at('eof')) {
      if (this.at('newline')) {
        this.next();
        continue;
      }
      if (this.at('dedent')) {
        this.next();
        continue;
      }
      try {
        decls.push(this.parseDecl());
      } catch (error) {
        if (!(error instanceof Bail)) throw error;
        this.pending = [];
        this.resync();
      }
    }

    // Anything still pending followed the last declaration.
    const trailing = this.takeComments();
    return { span, decls, trailing };
  }

  private parseDecl(): Decl {
    const notes = this.takeNotes();
    const token = this.peek();
    const span = token.span;

    if (token.kind !== 'name') {
      this.error(`expected a declaration, found "${token.text || token.kind}"`, 'E100', span);
    }

    switch (token.text) {
      case 'game': {
        this.next();
        if (this.at('name', 'over')) {
          this.error('a game over belongs to a rule', 'E139', span, GAME_OVER_FORM);
        }
        const title = this.expect('string', 'E101').text;
        this.endOfLine();
        return { kind: 'game', span, ...notes, title };
      }
      case 'target': {
        this.next();
        const system = this.name();
        this.endOfLine();
        return { kind: 'target', span, ...notes, system };
      }
      case 'cartridge': {
        this.next();
        // `4k` lexes as number(4) then name("k") -- the digit run stops at the
        // suffix. Rejoin them rather than teaching the lexer about sizes, which
        // would put a domain concept in the wrong layer.
        let size: string;
        if (this.at('name')) {
          size = this.name();
        } else {
          const digits = this.number().value;
          size = `${digits}${this.at('name') ? this.name() : ''}`;
        }
        this.endOfLine();
        return { kind: 'cartridge', span, ...notes, size };
      }
      case 'palette':
        return this.parsePalette(notes, span);
      case 'sprite':
        return this.parseSprite(notes, span);
      case 'sound':
        return this.parseSound(notes, span);
      case 'scene':
        return this.parseScene(notes, span);
      case 'every':
        return this.parseEveryFrame(notes, span);
      case 'when':
        return this.parseWhen(notes, span);
      default:
        this.error(
          `unknown declaration "${token.text}"`,
          'E100',
          span,
          token.text === 'lives' ? LIVES_PLACE : token.text === 'play' ? PLAY_PLACE : undefined,
        );
    }
  }

  private parsePalette(notes: Commented, span: Span): Decl {
    this.next();
    const name = this.name();
    this.openBlock();

    const entries: PaletteEntry[] = [];
    while (!this.atBlockEnd()) {
      if (this.at('newline')) {
        this.next();
        continue;
      }
      const entryNotes = this.takeNotes();
      const entrySpan = this.peek().span;
      const entryName = this.name();
      this.punct('=');
      const { value, hex } = this.number();
      this.endOfLine();
      entries.push({ span: entrySpan, ...entryNotes, name: entryName, value, hex });
    }
    this.closeBlock();
    return { kind: 'palette', span, ...notes, name, entries };
  }

  private parseSprite(notes: Commented, span: Span): SpriteDecl {
    this.next();
    const name = this.name();
    const width = this.number().value;
    this.punct('x');
    const height = this.number().value;
    // The checker refuses a narrower one. A wider one has pixels that a row's byte cannot
    // hold, so `p1 fmt` would write them back as dots.
    if (width > 8) {
      this.diagnostics.push({
        code: 'E215',
        message: `sprite "${name}" is ${width} pixels wide`,
        span,
        hint: 'a TIA player object is exactly 8 pixels wide',
      });
    }
    this.openBlock();

    const rows: number[] = [];
    const rowComments = new Map<number, Commented>();
    while (!this.atBlockEnd()) {
      if (this.at('newline')) {
        this.next();
        continue;
      }
      const rowNotes = this.takeNotes();
      if (rowNotes.leading.length > 0 || rowNotes.beside !== undefined)
        rowComments.set(rows.length, rowNotes);
      if (this.atBlockEnd()) break;

      // A pixel row lexes as a run of name and punct tokens (X and .), so it is
      // reassembled from the raw text rather than parsed as a grammar rule.
      const rowSpan = this.peek().span;
      let text = '';
      while (!this.at('newline') && !this.at('eof')) text += this.next().text;

      if (text.length !== width) {
        this.diagnostics.push({
          code: 'E120',
          message: `sprite row is ${text.length} pixels wide, but "${name}" declares ${width}`,
          span: rowSpan,
          hint: 'each row needs exactly one X or . per declared pixel',
        });
      } else {
        let byte = 0;
        for (let bit = 0; bit < width; bit += 1) {
          if (text[bit] === 'X') byte |= 0x80 >> bit;
          else if (text[bit] !== '.') {
            this.diagnostics.push({
              code: 'E121',
              message: `"${text[bit]}" is not a pixel; use X or .`,
              span: rowSpan,
            });
          }
        }
        rows.push(byte);
      }
      this.endOfLine();
    }
    this.closeBlock();

    if (rows.length !== height && this.diagnostics.length === 0) {
      this.diagnostics.push({
        code: 'E122',
        message: `sprite "${name}" declares ${height} rows but has ${rows.length}`,
        span,
      });
    }
    return { kind: 'sprite', span, ...notes, name, width, height, rows, rowComments };
  }

  /**
   * `sound splat channel 1:` and its lines. Whatever is wrong in it is reported where it is and
   * reading goes on at the next line, or every good line after a bad one would be reported too,
   * as a declaration nobody knows.
   */
  private parseSound(notes: Commented, span: Span): Decl {
    const code = 'E140';
    let name = '';
    let channel: number | null = null;
    const opened = this.recover(() => {
      this.next();
      name = this.formName('a name', SOUND_FORM, code);
      if (this.at('name', 'channel')) {
        this.next();
        channel = this.formNumber('a channel, 0 or 1', SOUND_FORM, code);
      }
      this.formToken('punct', ':', SOUND_FORM, code);
      this.formToken('newline', '', SOUND_FORM, code);
    });

    const lines: SoundLine[] = [];
    if (this.at('indent')) {
      this.next();
      // Blocks opened by a line too far in. Each is reported once, where it starts, and its
      // lines are read: they are good ones in the wrong column.
      let inner = 0;
      while (!this.at('eof') && (inner > 0 || !this.at('dedent'))) {
        if (this.at('indent')) {
          inner += 1;
          this.diagnostics.push({
            code,
            message: 'this line is indented further than the one above it',
            span: this.next().span,
            hint: 'start every line of a sound in the same column',
          });
        } else if (this.at('dedent')) {
          inner -= 1;
          this.next();
        } else {
          this.recover(() => {
            lines.push(this.parseSoundLine());
          });
        }
      }
      this.closeBlock();
    } else if (opened) {
      // At the sound: what comes next is not at fault, and none of it has been read.
      this.diagnostics.push({
        code,
        message: `sound "${name}" has no lines`,
        span,
        hint: SOUND_LINE_FORM,
      });
    }
    return { kind: 'sound', span, ...notes, name, channel, lines };
  }

  /** `noise pitch 12 to 2 volume 10 fading for 14 frames`, in that order and no other. */
  private parseSoundLine(): SoundLine {
    const [hint, code] = [SOUND_LINE_FORM, 'E140'];
    const notes = this.takeNotes();
    const span = this.peek().span;
    const word = this.formName('a kind of sound', hint, code);
    let kind: SoundKind;
    if (word === 'low') {
      this.formToken('name', 'tone', hint, code);
      kind = 'low tone';
    } else if (SOUND_KINDS.has(word)) kind = word as SoundKind;
    else this.error(`"${word}" is not a kind of sound`, 'E141', span, SOUND_KIND_WORDS);

    this.formToken('name', 'pitch', hint, code);
    const pitch = this.formNumber('a pitch', hint, code);
    let toPitch: number | null = null;
    if (this.at('name', 'to')) {
      this.next();
      toPitch = this.formNumber('the pitch it slides to', hint, code);
    }
    this.formToken('name', 'volume', hint, code);
    const volume = this.formNumber('a volume', hint, code);
    const fading = this.at('name', 'fading');
    if (fading) this.next();
    this.formToken('name', 'for', hint, code);
    const frames = this.formNumber('a number of frames', hint, code);
    this.formToken('name', 'frames', hint, code);
    this.formToken('newline', '', hint, code);
    return { span, ...notes, kind, pitch, toPitch, volume, fading, frames };
  }

  /** Run `read`; if it is refused, go on from the next line. Says whether it was not. */
  private recover(read: () => void): boolean {
    try {
      read();
      return true;
    } catch (error) {
      if (!(error instanceof Bail)) throw error;
      this.pending = [];
      this.resync();
      return false;
    }
  }

  private parseScene(notes: Commented, span: Span): Decl {
    this.next();
    const name = this.name();
    this.openBlock();

    let background = '';
    const aboveBackground: string[] = [];
    let besideBackground: string | undefined;
    const bands: BandDecl[] = [];
    const lanes: LanesDecl[] = [];
    while (!this.atBlockEnd()) {
      if (this.at('newline')) {
        this.next();
        continue;
      }
      const itemNotes = this.takeNotes();
      const itemSpan = this.peek().span;
      const keyword = this.name();
      if (keyword === 'background') {
        background = this.name();
        this.endOfLine();
        // Only the last `background` is kept, and the comments of any before it go above it.
        if (besideBackground !== undefined) aboveBackground.push(besideBackground);
        for (const text of itemNotes.leading) aboveBackground.push(text);
        besideBackground = itemNotes.beside;
        continue;
      }
      if (keyword === 'band') {
        bands.push(this.parseBand(itemNotes, itemSpan));
        continue;
      }
      if (keyword === 'lanes') {
        lanes.push(this.parseLanes(itemNotes, itemSpan, bands.length));
        continue;
      }
      this.error(
        `unexpected "${keyword}" in scene "${name}"`,
        'E106',
        itemSpan,
        keyword === 'lives' ? LIVES_PLACE : keyword === 'sound' ? SOUND_PLACE : undefined,
      );
    }
    this.closeBlock();
    return {
      kind: 'scene',
      span,
      ...notes,
      name,
      background,
      backgroundComments: {
        leading: aboveBackground,
        ...(besideBackground === undefined ? {} : { beside: besideBackground }),
      },
      bands,
      lanes,
    };
  }

  /**
   * `lanes road:` and its `lane` lines, then its crosser. Anything else in the
   * block is E137; the checker counts the crossers (E232).
   */
  private parseLanes(notes: Commented, span: Span, bandsAbove: number): LanesDecl {
    const name = this.name();
    this.openBlock();
    const items: LanesItem[] = [];
    while (!this.atBlockEnd()) {
      if (this.at('newline')) {
        this.next();
        continue;
      }
      const itemNotes = this.takeNotes();
      const itemSpan = this.peek().span;
      const keyword = this.name('E137');
      if (keyword === 'lane') items.push(this.parseLane(itemNotes, itemSpan));
      else if (keyword === 'actor') items.push(this.parseCrosser(itemNotes, itemSpan));
      else {
        this.error(
          `unexpected "${keyword}" in lanes block "${name}"`,
          'E137',
          itemSpan,
          keyword === 'lives'
            ? LIVES_PLACE
            : keyword === 'sound'
              ? SOUND_PLACE
              : 'a lanes block holds `lane` lines and one `actor`, the crosser. A playfield, a ' +
                'score or another band belongs outside it',
        );
      }
    }
    this.closeBlock();
    return { kind: 'lanes', span, ...notes, name, items, bandsAbove };
  }

  /** E138 at the token that broke a lane line. */
  private laneFail(what: string): never {
    const token = this.peek();
    const found = token.kind === 'newline' ? 'end of line' : `"${token.text || token.kind}"`;
    this.error(`expected ${what} in a lane, found ${found}`, 'E138', token.span, LANE_FORM);
  }

  private laneWord(word: string): void {
    if (!this.at('name', word)) this.laneFail(`"${word}"`);
    this.next();
  }

  private laneName(what: string): string {
    if (!this.at('name')) this.laneFail(what);
    return this.next().text;
  }

  private laneNumber(what: string): number {
    const { kind, value } = this.peek();
    if ((kind !== 'number' && kind !== 'hex') || Number.isNaN(value)) this.laneFail(what);
    return this.next().value ?? 0;
  }

  /** `lane [NAME] [height N] color C [with ...]`, in that order and no other. */
  private parseLane(notes: Commented, span: Span): LaneDecl {
    let name: string | null = null;
    if (this.at('name') && !LANE_KEYWORDS.has(this.peek().text)) name = this.next().text;
    let height: number | null = null;
    if (this.at('name', 'height')) {
      this.next();
      height = this.laneNumber('a height');
    }
    this.laneWord('color');
    const color = this.laneName("the lane's colour");
    const traffic = this.at('name', 'with') ? this.parseTraffic() : null;
    if (!this.at('newline') && !this.at('eof')) this.laneFail('the end of the line');
    this.endOfLine('E138');
    return { kind: 'lane', span, ...notes, name, height, color, traffic };
  }

  /** `with ART at X color C moving left|right speed N [copies N close|medium|wide]` */
  private parseTraffic(): TrafficDecl {
    const span = this.next().span; // `with`
    let shape: TrafficDecl['shape'];
    const after = this.peek(1);
    if (this.at('name', 'block') && (after.kind === 'number' || after.kind === 'hex')) {
      this.next();
      const width = this.laneNumber('a block width');
      if (!this.at('punct', 'x')) this.laneFail('"x"');
      this.next();
      const height = this.laneNumber('a block height');
      shape = { kind: 'block', width, height };
    } else {
      shape = { kind: 'sprite', sprite: this.laneName("the traffic's art") };
    }
    this.laneWord('at');
    const x = this.laneNumber('an x');
    this.laneWord('color');
    const color = this.laneName("the traffic's colour");
    this.laneWord('moving');
    if (!this.at('name') || !DIRECTIONS.has(this.peek().text)) this.laneFail('left or right');
    const direction = this.next().text as Direction;
    this.laneWord('speed');
    const speed = this.laneNumber('a speed');
    let copies: TrafficDecl['copies'] = null;
    if (this.at('name', 'copies')) {
      this.next();
      const count = this.laneNumber('a number of copies');
      if (!this.at('name') || !SPACINGS.has(this.peek().text)) {
        this.laneFail('close, medium or wide');
      }
      copies = { count, spacing: this.next().text as Spacing };
    }
    return { span, shape, x, color, direction, speed, copies };
  }

  /**
   * `actor frog uses frog at 76 in start color green controls joystick1`.
   *
   * Read like an actor, except that it is placed at an x in a lane. A block and
   * a velocity still parse, for the checker to refuse with its own codes.
   */
  private parseCrosser(notes: Commented, span: Span): CrosserDecl {
    const name = this.name();
    let shape: CrosserDecl['shape'];
    if (this.at('name', 'is')) {
      this.next();
      this.expect('name', 'E117', 'block');
      const width = this.number().value;
      this.punct('x');
      const height = this.number().value;
      shape = { kind: 'block', width, height };
    } else {
      this.expect('name', 'E117', 'uses');
      shape = { kind: 'sprite', sprite: this.name() };
    }
    this.expect('name', 'E117', 'at');
    const hint = 'a crosser has a lane, not a y: `at X in LANE`';
    if (this.at('punct', '(')) {
      this.error(
        `"${name}" is in a lanes block, so it is placed at an x in a lane`,
        'E117',
        this.peek().span,
        hint,
      );
    }
    const x = this.number().value;
    if (!this.at('name', 'in')) {
      this.error(`expected "in" and a lane after the crosser's x`, 'E117', this.peek().span, hint);
    }
    this.next();
    // No lane is named one of these (`parseLane`), so `in color green` has left
    // its lane out. Read as a name, `color` became the lane and `green` an
    // unknown attribute; `in height color green` parsed.
    if (this.at('name') && LANE_KEYWORDS.has(this.peek().text)) {
      this.error(
        `expected a lane after "in", found "${this.peek().text}", which opens a lane's attributes`,
        'E117',
        this.peek().span,
        hint,
      );
    }
    const lane = this.name();
    let color = '';
    let controls: string | null = null;
    let velocity: Velocity | null = null;
    const seen = new Set<string>();
    while (this.at('name')) {
      const keySpan = this.peek().span;
      const key = this.name();
      if (seen.has(key)) this.error(`actor attribute "${key}" is set twice`, 'E110', keySpan);
      seen.add(key);
      if (key === 'color') color = this.name();
      else if (key === 'controls') controls = this.name();
      else if (key === 'velocity') velocity = this.parseVelocity();
      else this.error(`unknown actor attribute "${key}"`, 'E118', span);
    }
    if (!seen.has('color')) this.error(`actor "${name}" needs a color`, 'E116', span, CROSSER_FORM);
    this.endOfLine();
    return { kind: 'crosser', span, ...notes, name, shape, x, lane, color, controls, velocity };
  }

  private parseBand(notes: Commented, span: Span): BandDecl {
    const name = this.name();
    let height: number | null = null;
    if (this.at('name', 'height')) {
      this.next();
      height = this.number().value;
    }
    this.openBlock();

    const items: BandItem[] = [];
    while (!this.atBlockEnd()) {
      if (this.at('newline')) {
        this.next();
        continue;
      }
      items.push(this.parseBandItem());
    }
    this.closeBlock();
    return { kind: 'band', span, ...notes, name, height, items };
  }

  private parseBandItem(): BandItem {
    const notes = this.takeNotes();
    const span = this.peek().span;
    const keyword = this.name();
    switch (keyword) {
      case 'score':
        return this.parseScore(notes, span);
      case 'lives':
        return this.parseLives(notes, span);
      case 'playfield':
        return this.parsePlayfield(notes, span);
      case 'actor':
        return this.parseActor(notes, span);
      default:
        this.error(
          `unexpected "${keyword}" in a band`,
          'E107',
          span,
          keyword === 'sound' ? SOUND_PLACE : undefined,
        );
    }
  }

  /** `score p0 at (60, 2) digits 1 start 3 color hud` */
  private parseScore(notes: Commented, span: Span): ScoreDecl {
    const name = this.name();
    this.expect('name', 'E108', 'at');
    const [x, y] = this.parsePoint();
    let digits = 1;
    let start = 0;
    let color = '';
    while (this.at('name')) {
      const key = this.name();
      if (key === 'digits') digits = this.number().value;
      else if (key === 'start') start = this.number().value;
      else if (key === 'color') color = this.name();
      else this.error(`unknown score attribute "${key}"`, 'E109', span);
    }
    if (color === '') this.error(`score "${name}" needs a color`, 'E116', span, SCORE_FORM);
    this.endOfLine();
    return { kind: 'score', span, ...notes, name, x, y, digits, start, color };
  }

  /** E139 at the token that broke one of the lives forms, or E140 a sound's, with the form as the hint. */
  private formFail(what: string, hint: string, code = 'E139'): never {
    const token = this.peek();
    const found = token.kind === 'newline' ? 'end of line' : `"${token.text || token.kind}"`;
    this.error(`expected ${what}, found ${found}`, code, token.span, hint);
  }

  private formToken(
    kind: 'name' | 'punct' | 'newline',
    text: string,
    hint: string,
    code?: string,
  ): void {
    if (!this.at(kind, text))
      this.formFail(text === '' ? 'the end of the line' : `"${text}"`, hint, code);
    this.next();
  }

  private formName(what: string, hint: string, code?: string): string {
    if (!this.at('name')) this.formFail(what, hint, code);
    return this.next().text;
  }

  private formNumber(what: string, hint: string, code?: string): number {
    const { kind, value } = this.peek();
    // A `$` with no digits after it is a `hex` token that holds no number.
    if ((kind !== 'number' && kind !== 'hex') || Number.isNaN(value))
      this.formFail(what, hint, code);
    return this.next().value ?? 0;
  }

  /**
   * `lives frogs at (92, 2) start 3 icon frog color green`. Its attributes come in
   * any order, as a score's do, and each once: a second is E110, not an overwrite.
   */
  private parseLives(notes: Commented, span: Span): LivesDecl {
    const hint = LIVES_FORM;
    const name = this.formName('a name', hint);
    this.formToken('name', 'at', hint);
    this.formToken('punct', '(', hint);
    const x = this.formNumber('an x', hint);
    this.formToken('punct', ',', hint);
    const y = this.formNumber('a y', hint);
    this.formToken('punct', ')', hint);
    let start: number | null = null;
    let icon: string | null = null;
    let color: string | null = null;
    while (!this.at('newline')) {
      const keySpan = this.peek().span;
      const repeated = (key: string): never =>
        this.error(`lives attribute "${key}" is set twice`, 'E110', keySpan, hint);
      if (this.at('name', 'start')) {
        this.next();
        if (start !== null) repeated('start');
        start = this.formNumber('a number of lives', hint);
      } else if (this.at('name', 'icon')) {
        this.next();
        if (icon !== null) repeated('icon');
        icon = this.formName('a sprite', hint);
      } else if (this.at('name', 'color')) {
        this.next();
        if (color !== null) repeated('color');
        color = this.formName('a colour', hint);
      } else this.formFail('"start", "icon" or "color"', hint);
    }
    if (start === null) this.error(`lives "${name}" needs a start`, 'E139', span, hint);
    if (color === null) this.error(`lives "${name}" needs a color`, 'E139', span, hint);
    this.endOfLine();
    return { kind: 'lives', span, ...notes, name, x, y, start, icon, color };
  }

  /** `playfield border thickness 8, mode reflect, color walls` -- order-free. */
  private parsePlayfield(notes: Commented, span: Span): PlayfieldDecl {
    const shapeName = this.name();
    if (shapeName !== 'border') {
      this.error(`unknown playfield shape "${shapeName}"`, 'E111', span, 'phase 1 supports border');
    }
    let thickness: number | null = null;
    let mode: PlayfieldDecl['mode'] | null = null;
    let color: string | null = null;

    const seen = new Set<string>();
    while (this.at('name')) {
      const keySpan = this.peek().span;
      const key = this.name();
      if (seen.has(key)) {
        this.error(`playfield attribute "${key}" is set twice`, 'E110', keySpan);
      }
      seen.add(key);

      if (key === 'thickness') thickness = this.number().value;
      else if (key === 'mode') {
        const value = this.name();
        if (!PLAYFIELD_MODES.has(value)) {
          this.error(
            `unknown playfield mode "${value}"`,
            'E112',
            keySpan,
            'reflect, repeat or asymmetric',
          );
        }
        mode = value as PlayfieldDecl['mode'];
      } else if (key === 'color') color = this.name();
      else this.error(`unknown playfield attribute "${key}"`, 'E113', keySpan);

      if (this.at('punct', ',')) this.next();
    }
    this.endOfLine();

    if (thickness === null) this.error('playfield border needs a thickness', 'E114', span);
    if (mode === null) this.error('playfield needs a mode', 'E115', span);
    if (color === null) this.error('playfield needs a color', 'E116', span);
    return { kind: 'playfield', span, ...notes, shape: 'border', thickness, mode, color };
  }

  /**
   * `actor tank0 uses tank at (40, 120) color red controls joystick1`
   * `actor puck is block 2x4 at (80, 96) color white velocity (1, 1)`
   */
  private parseActor(notes: Commented, span: Span): ActorDecl {
    const name = this.name();
    let shape: ActorDecl['shape'];
    if (this.at('name', 'is')) {
      this.next();
      this.expect('name', 'E117', 'block');
      const width = this.number().value;
      this.punct('x');
      const height = this.number().value;
      shape = { kind: 'block', width, height };
    } else {
      this.expect('name', 'E117', 'uses');
      shape = { kind: 'sprite', sprite: this.name() };
    }
    this.expect('name', 'E117', 'at');
    const [x, y] = this.parsePoint();
    let color = '';
    let controls: string | null = null;
    let velocity: Velocity | null = null;
    // A repeated attribute is E110, as on a playfield: keeping the last one
    // silently meant `p1 fmt` deleted the first from the author's file.
    const seen = new Set<string>();
    while (this.at('name')) {
      const keySpan = this.peek().span;
      const key = this.name();
      if (seen.has(key)) this.error(`actor attribute "${key}" is set twice`, 'E110', keySpan);
      seen.add(key);
      if (key === 'color') color = this.name();
      else if (key === 'controls') controls = this.name();
      else if (key === 'velocity') velocity = this.parseVelocity();
      else this.error(`unknown actor attribute "${key}"`, 'E118', span);
    }
    if (!seen.has('color')) {
      const form = shape.kind === 'block' ? BLOCK_FORM : ACTOR_FORM;
      this.error(`actor "${name}" needs a color`, 'E116', span, form);
    }
    this.endOfLine();
    return { kind: 'actor', span, ...notes, name, shape, x, y, color, controls, velocity };
  }

  /**
   * `velocity (vx, vy)`. Signed, unlike `at (x, y)`, which stays unsigned: a
   * negative position is not a thing the author can mean, and a negative
   * velocity is half of them.
   */
  private parseVelocity(): Velocity {
    this.punct('(');
    const vx = this.signedNumber();
    this.punct(',');
    const vy = this.signedNumber();
    this.punct(')');
    return { vx, vy };
  }

  private signedNumber(): number {
    if (this.at('punct', '-')) {
      this.next();
      return 0 - this.number().value; // and not -0, which would be written back as 0
    }
    return this.number().value;
  }

  private parsePoint(): [number, number] {
    this.punct('(');
    const x = this.number().value;
    this.punct(',');
    const y = this.number().value;
    this.punct(')');
    return [x, y];
  }

  // --- rules ---------------------------------------------------------------

  private parseEveryFrame(notes: Commented, span: Span): Decl {
    this.next();
    this.expect('name', 'E130', 'frame');
    const body = this.parseStmtBlock();
    return { kind: 'everyFrame', span, ...notes, body };
  }

  /**
   * `when A hits B:`, `when A touches band edge [or edge ...]:`, `when A reaches LANE:`,
   * `when A hops:` and `when NAME run out:`
   */
  private parseWhen(notes: Commented, span: Span): Decl {
    this.next();
    const a = this.name();
    // `runs out` and a missing name, the two slips this rule invites, read on as
    // the rule they meant rather than failing for want of `hits`.
    if (
      this.at('name', 'run') ||
      this.at('name', 'runs') ||
      (a === 'run' && this.at('name', 'out'))
    ) {
      return this.parseRunOut(notes, span, a);
    }
    if (this.at('name', 'touches')) {
      this.next();
      const band = this.name();
      const edges = [this.parseEdge([])];
      while (this.at('name', 'or')) {
        this.next();
        edges.push(this.parseEdge(edges));
      }
      const body = this.parseStmtBlock();
      return { kind: 'whenTouches', span, ...notes, actor: a, band, edges, body };
    }
    if (this.at('name', 'reaches')) {
      this.next();
      const lane = this.name();
      const body = this.parseStmtBlock();
      return { kind: 'whenReaches', span, ...notes, actor: a, lane, body };
    }
    // `when hops:` has left out its name, as `when run out:` has.
    if (this.at('name', 'hops') || (a === 'hops' && this.at('punct', ':'))) {
      return this.parseHopsRule(notes, span, a);
    }
    this.expect('name', 'E131', 'hits');
    const b = this.name();
    const body = this.parseStmtBlock();
    return { kind: 'whenHits', span, ...notes, a, b, body };
  }

  private parseHopsRule(notes: Commented, span: Span, actor: string): Decl {
    const code = 'E140';
    if (!this.at('name', 'hops')) this.formFail('the name of the crosser', HOPS_FORM, code);
    this.next();
    this.formToken('punct', ':', HOPS_FORM, code);
    this.formToken('newline', '', HOPS_FORM, code);
    if (!this.at('indent')) {
      // At the rule, as an empty `run out` rule is.
      this.diagnostics.push({
        code,
        message: `"when ${actor} hops" plays nothing`,
        span,
        hint: PLAY_FORM,
      });
      return { kind: 'whenHops', span, ...notes, actor, body: [] };
    }
    this.next();
    return { kind: 'whenHops', span, ...notes, actor, body: this.parseStmts() };
  }

  private parseRunOut(notes: Commented, span: Span, lives: string): Decl {
    if (lives === 'run' && this.at('name', 'out'))
      this.formFail('the name of some lives', RUN_OUT_FORM);
    this.formToken('name', 'run', RUN_OUT_FORM);
    this.formToken('name', 'out', RUN_OUT_FORM);
    this.formToken('punct', ':', RUN_OUT_FORM);
    this.formToken('newline', '', RUN_OUT_FORM);
    if (!this.at('indent')) {
      // Reported at the rule. `openBlock` would point at whatever comes next, and
      // nothing has been consumed of that, so parsing carries on from it.
      this.diagnostics.push({
        code: 'E139',
        message: `"when ${lives} run out" has no action`,
        span,
        hint: GAME_OVER_FORM,
      });
      return { kind: 'whenRunOut', span, ...notes, lives, body: [] };
    }
    this.next();
    return { kind: 'whenRunOut', span, ...notes, lives, body: this.parseStmts() };
  }

  private parseEdge(seen: readonly Edge[]): Edge {
    const token = this.peek();
    const edge = this.name('E136');
    if (!EDGES.has(edge)) {
      this.error(`"${edge}" is not an edge`, 'E136', token.span, 'top, bottom, left or right');
    }
    if (seen.includes(edge as Edge)) {
      this.error(`edge "${edge}" is named twice`, 'E110', token.span);
    }
    return edge as Edge;
  }

  private parseStmtBlock(): Stmt[] {
    this.openBlock();
    return this.parseStmts();
  }

  /** The statements of a block already opened, and its end. */
  private parseStmts(): Stmt[] {
    const body: Stmt[] = [];
    while (!this.atBlockEnd()) {
      if (this.at('newline')) {
        this.next();
        continue;
      }
      body.push(this.parseStmt());
    }
    this.closeBlock();
    return body;
  }

  private parseStmt(): Stmt {
    const notes = this.takeNotes();
    const span = this.peek().span;
    const first = this.name('E132');

    // `game over color red until joystick1 fires`
    if (first === 'game' && this.at('name', 'over')) {
      this.next();
      this.formToken('name', 'color', GAME_OVER_FORM);
      const colorSpan = this.peek().span;
      const color = this.formName('a colour', GAME_OVER_FORM);
      this.formToken('name', 'until', GAME_OVER_FORM);
      const control = this.formName('a joystick', GAME_OVER_FORM);
      this.formToken('name', 'fires', GAME_OVER_FORM);
      this.formToken('newline', '', GAME_OVER_FORM);
      return { kind: 'gameOver', span, ...notes, color, colorSpan, control };
    }

    if (first === 'play' && !this.aboutPlay()) {
      const sound = this.formName('the name of a sound', PLAY_FORM, 'E140');
      this.formToken('newline', '', PLAY_FORM, 'E140');
      return { kind: 'play', span, ...notes, sound };
    }

    // `lives moves -= 1` takes a life from lives named "moves": after `lives`, a name
    // with an operator behind it is a target, whatever verb it is spelled like.
    if (first === 'lives' && this.at('name') && this.operatorAt(1)) {
      return this.parseChange(notes, span, first);
    }

    // `tank0 moves [vertically|horizontally] with joystick1 speed 1 within field`
    // `puck moves [vertically|horizontally] by velocity within field`
    if (this.at('name', 'moves')) {
      this.next();
      let axes: MoveAxes = 'both';
      const adverb = ADVERBS.get(this.peek().text);
      if (this.at('name') && adverb) {
        this.next();
        axes = adverb;
      }
      let by: MoveBy;
      if (this.at('name', 'by')) {
        this.next();
        this.expect('name', 'E133', 'velocity');
        by = { kind: 'velocity' };
      } else if (this.at('name', 'within')) {
        // `traffic moves within road`: each car by its own speed. Parsed for
        // any subject, so the checker can say which subject is wrong (E241).
        by = { kind: 'own' };
      } else {
        this.expect('name', 'E133', 'with');
        const control = this.name();
        this.expect('name', 'E133', 'speed');
        by = { kind: 'control', control, speed: this.parseExpr() };
      }
      this.expect('name', 'E133', 'within');
      const within = this.name();
      this.endOfLine();
      return { kind: 'move', span, ...notes, actor: first, axes, by, within };
    }

    // `frog hops with joystick1 within road`
    if (this.at('name', 'hops')) {
      this.next();
      this.expect('name', 'E133', 'with');
      const control = this.name();
      this.expect('name', 'E133', 'within');
      const within = this.name();
      this.endOfLine();
      return { kind: 'hop', span, ...notes, actor: first, control, within };
    }

    // `frog returns to start`
    if (this.at('name', 'returns')) {
      this.next();
      this.expect('name', 'E133', 'to');
      const lane = this.name();
      this.endOfLine();
      return { kind: 'return', span, ...notes, actor: first, lane };
    }

    return this.parseChange(notes, span, first);
  }

  /**
   * Whether a line that starts with `play` is about something of that name, which a game could
   * have before it could have sounds (LANG-6): `play moves by velocity within field`,
   * `play.vx = 1` and `play += 1`. Anything else is a `play`, right or wrong, so that
   * `play hops twice` and `play hop-up` are told what one looks like.
   */
  private aboutPlay(): boolean {
    const sets = (offset: number) =>
      this.operatorAt(offset) &&
      (this.peek(offset).text === '=' || this.peek(offset + 1).text === '=');
    if (this.at('punct', '.') || sets(0) || sets(1)) return true;
    return VERBS.get(this.peek().text)?.includes(this.peek(1).text) ?? false;
  }

  private operatorAt(offset: number): boolean {
    const token = this.peek(offset);
    return token.kind === 'punct' && ['+', '-', '='].includes(token.text);
  }

  /** `TARGET += V`, `TARGET -= V` and `TARGET = V`, after the target's first word. */
  private parseChange(notes: Commented, span: Span, first: string): Stmt {
    // `score p0 += 1`, and the dotted `puck.vx = 1`. The dotted form failed with
    // E134 until rally's phase A: the `.` met the `=` this expected.
    let target: MemberRef | NameRef;
    if (this.at('punct', '.')) {
      this.next();
      target = { kind: 'member', span, target: first, member: this.name(), dotted: true };
    } else if (this.at('name')) {
      target = { kind: 'member', span, target: first, member: this.name(), dotted: false };
    } else {
      target = { kind: 'name', span, name: first };
    }

    if (this.at('punct', '+')) {
      this.next();
      this.punct('=');
      const value = this.parseExpr();
      this.endOfLine();
      return { kind: 'addAssign', span, ...notes, target, value };
    }
    if (this.at('punct', '-')) {
      this.next();
      this.formToken('punct', '=', LIFE_FORM);
      if (this.at('newline')) this.formFail('1', LIFE_FORM);
      const value = this.parseExpr();
      this.formToken('newline', '', LIFE_FORM);
      return { kind: 'loseLife', span, ...notes, target, value };
    }
    if (first === 'lives' && !this.at('punct', '=')) this.formFail('"-="', LIFE_FORM);
    const dotted = target.kind === 'member' && target.dotted;
    if (first === 'sound' && !dotted && !this.at('punct', '=')) {
      const name = target.kind === 'member' ? target.member : null;
      this.diagnostics.push({
        code: 'E140',
        message: 'a sound is not described in a rule',
        span,
        hint: `${name === null ? '' : `to play it, write \`play ${name}\`. `}${SOUND_PLACE}`,
      });
      // Its lines are good ones, so they are passed over, and the rule goes on after them.
      // What it is returned as is never used: the source is refused.
      this.resync();
      if (this.at('indent')) this.skipBlock();
      return { kind: 'play', span, ...notes, sound: name ?? '' };
    }
    this.punct('=', 'E134');
    const value = this.parseExpr();
    this.endOfLine();
    return { kind: 'assign', span, ...notes, target, value };
  }

  // --- expressions ---------------------------------------------------------

  private parseExpr(): Expr {
    let left = this.parsePrimary();
    while (this.at('punct', '+') || this.at('punct', '-')) {
      const op = this.next().text as '+' | '-';
      const right = this.parsePrimary();
      left = { kind: 'binary', span: left.span, op, left, right };
    }
    return left;
  }

  private parsePrimary(): Expr {
    const token = this.peek();
    // Binds tighter than the binary operators: `a - -b` is `a - (-b)`.
    if (this.at('punct', '-')) {
      this.next();
      return { kind: 'negate', span: token.span, operand: this.parsePrimary() };
    }
    if (token.kind === 'number' || token.kind === 'hex') {
      const { value, hex } = this.number();
      return { kind: 'number', span: token.span, value, hex };
    }
    const name = this.name('E135');
    if (this.at('punct', '(')) {
      this.next();
      const args: Expr[] = [];
      while (!this.at('punct', ')')) {
        args.push(this.parseExpr());
        if (this.at('punct', ',')) this.next();
      }
      this.punct(')');
      return { kind: 'call', span: token.span, callee: name, args };
    }
    if (this.at('punct', '.')) {
      this.next();
      return { kind: 'member', span: token.span, target: name, member: this.name(), dotted: true };
    }
    return { kind: 'name', span: token.span, name };
  }
}

export function parse(source: string, file: string): Program {
  const parser = new Parser(lex(source, file));
  const program = parser.parseProgram(file);
  if (parser.diagnostics.length > 0) throw new P1Error(parser.diagnostics);
  return program;
}
