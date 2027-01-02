/**
 * Layout plus catalog to a 4096-byte ROM.
 *
 * `buildStatic` runs layout -> selector -> ledger -> emitRowGroup per row ->
 * emitFrame -> assemble, and returns the assembly source alongside the bytes.
 * The source is returned deliberately: when a ROM is wrong, reading the text it
 * came from is the entire debugging story, and a build that threw the text away
 * would make every failure a hex dump.
 *
 * STATIC means nothing moves. No input, no collisions, no scoring -- the ROM
 * renders the scene's initial state forever. Everything a rule would change
 * lives in RAM and is written once at reset, which is the shape plan 4 needs
 * when the rules arrive.
 */

import { type AssembleResult, assembleSource, OverrunError } from '@player1dsl/assembler';
import { type Diagnostic, P1Error } from '@player1dsl/parser';
import {
  BALL_POSITIONING_OFFSET,
  ballLoopLabels,
  belowHud,
  CPU_CYCLES_PER_SCANLINE,
  collisionLatch,
  cycleCost,
  DIGIT_FONT,
  DIGIT_HEIGHT,
  digitPointers,
  emitFrame,
  emitRowGroup,
  emitTable,
  emitTransition,
  entryById,
  fragmentCosts,
  hudSetup,
  laneArtPage,
  laneCleanup,
  laneLinesRoutine,
  livesPointer,
  livesTables,
  type MovementBounds,
  movementBounds,
  NTSC_OVERSCAN_LINES,
  NTSC_VBLANK_LINES,
  type ObjectBinding,
  type ObjectDraw,
  overscanEnd,
  overscanStart,
  PLAYFIELD_BIT_PIXELS,
  POSITIONABLE_X_MAX,
  POSITIONING_OFFSET,
  paddedSpriteTable,
  positioningRoutine,
  positionLines,
  posLaneRoutine,
  type RowGroupCode,
  type Store,
  soundEquates,
  soundPlayer,
  soundTables,
  stores,
  type TiaObject,
  vblankFirstLine,
  vblankTail,
} from '@player1dsl/runtime';
import {
  frozenBlank,
  frozenOverscan,
  GAME_OVER,
  gameOverByte,
  linedRules,
  runOutCheck,
} from './gameover.ts';
import {
  type ActorIr,
  type AssignRule,
  type GameIr,
  type LanesIr,
  type PlayfieldIr,
  type PlayRule,
  type RuleAction,
  type SceneIr,
  type ScoreIr,
  type SpriteIr,
  scoreVariable,
  type Variable,
} from './ir.ts';
import { laneArt, laneContentFor, lanePlacementProblems, lanePointerEquates } from './lanes.ts';
import { sharedLatches } from './latches.ts';
import { type LayoutIr, laneSprites, layout, type RowGroup, undrawableLives } from './layout.ts';
import { buildLedger, type Ledger, type LedgerRow } from './ledger.ts';
import { allocateRam, kernelScratch, type RamMap } from './ram.ts';
import {
  lowerAdd,
  lowerAssign,
  lowerCollision,
  lowerHop,
  lowerHops,
  lowerLoseLife,
  lowerMove,
  lowerPlay,
  lowerReaches,
  lowerReturn,
  lowerTouches,
  lowerTraffic,
  unlowered,
} from './rules.ts';
import {
  channelByte,
  framesOfSound,
  hopMoved,
  refuseUnmatchedSounds,
  soundBytes,
  soundChannels,
  soundFrames,
  soundStarts,
} from './sound.ts';

export interface BuildResult {
  /** Exactly 4096 bytes: a 4 KiB unbanked cartridge image. */
  readonly rom: Uint8Array;
  /** The assembly the ROM was made from. */
  readonly source: string;
  readonly ledger: Ledger;
  readonly budget: CycleBudget;
  /**
   * Overscan's lines, as charged: one per collision rule's fragment (Decision 8),
   * one for a `run out` rule, one for the picture's closing code when the first
   * does not fit beside it, and one for each channel sounds use. A game that can end
   * spends the same while it is over.
   */
  readonly overscanLines: number;
}

/** Kept so nothing outside this file has to move. */
export type StaticBuild = BuildResult;

export interface BuildOptions {
  /**
   * Emit the scene's initial state and no rules.
   *
   * NAMED rather than default: `static-build.test.ts` compares this build
   * against golden frame 0, and a flag that silently started meaning "with
   * rules" would leave that test measuring something else while still passing.
   */
  readonly static?: boolean;
}

/**
 * CPU cycles vertical blank contains: 37 scanlines of 76.
 *
 * Positioning spends some of those lines; the rest is the rules'. An untracked
 * cost becomes an assumed zero the compiler will happily spend, which is the
 * property the line ledger exists to prevent, one region over.
 */
export const VBLANK_CYCLE_BUDGET = NTSC_VBLANK_LINES * CPU_CYCLES_PER_SCANLINE;

export interface CycleBudget {
  readonly available: number;
  readonly spent: number;
  readonly free: number;
  /**
   * Vertical blank's CHARGED lines: a lanes block's clean-up, positioning, the
   * rules' lines and the glyph-pointer block's. E705 holds them to 36 (lane
   * crossing phase D, Decision 8). Tests read the lines from here rather than
   * counting WSYNCs in the emitted text.
   */
  readonly lines: number;
}

/**
 * Hold the frame's rules to vertical blank's LINES, and report its cycles.
 *
 * `spent` is worst case, counted by READING the emitted assembly rather than by
 * modelling what the lowerer meant to produce. The zero-page set matters:
 * without it `cycleCost` charges every unindexed symbol as absolute, and the
 * allocator is the only thing that knows which are not.
 *
 * `setupLines` here is POSITIONING'S alone. The rules' lines (`ruleLines`) and
 * the glyph-pointer block's (`lineGlyphPointers`) are counted where that code
 * is emitted and gated here; subtracting them from `available` too would charge
 * the same code twice -- which it did, for rules, until 2026-09-08.
 *
 * `extra` is the part of `ruleScanlines` that is no rule's, for the hint alone.
 *
 * NO CYCLE GATE, and that is proved rather than assumed. There was one, E704
 * ("rules exceed vertical blank's cycles"), and it was deleted on 2026-12-14
 * because nothing can reach it. With P positioning lines, L rule lines and
 * K lines the glyph-pointer block was lined with:
 *
 *   - E705 below admits only P + L + K <= 36, so available = 76 * (37 - P)
 *     is at least 76 * (L + K + 1).
 *   - E706 caps every rule fragment, WSYNC included, at 76 cycles, and
 *     `ruleLines` asserts there is no trailing remainder, so the rules' cycles
 *     are at most 76 * L.
 *   - `lineGlyphPointers` reads back every line the glyph block touches and
 *     holds each to 76 cycles. The block touches K + 1 lines -- its last one
 *     shared with the code after it -- so its cycles are at most 76 * (K + 1).
 *   - So spent <= 76 * (L + K + 1) <= available, whatever the score count.
 *
 * The bound used to be "at most two scores a scene, so G <= 48". That rested
 * on a score in any later band crashing the assembler, and a third score did
 * not exhaust the region: it overran the ONE line the block shares with the
 * first positioning call, a 263-line frame while a region-wide sum reported
 * thousands of cycles free. The per-line reading is what closes that, and
 * docs/session-logs/2026-12-14.md has the measurement.
 */
function checkBudget(
  rules: readonly string[],
  setupLines: number,
  ram: RamMap,
  ruleScanlines: number,
  glyphScanlines: number,
  extra: { readonly opening: number; readonly hud: number; readonly hops: string | null },
): CycleBudget {
  if (setupLines + ruleScanlines + glyphScanlines >= NTSC_VBLANK_LINES) {
    const glyphs = glyphScanlines > 0 ? ` and the score glyph pointers' ${glyphScanlines}` : '';
    throw new P1Error([
      {
        code: 'E705',
        message:
          `the frame's rules need ${ruleScanlines} scanlines on top of positioning's ` +
          `${setupLines}${glyphs}, and vertical blank is only ${NTSC_VBLANK_LINES}`,
        span: { file: '<budget>', offset: 0, length: 0, line: 1, column: 1 },
        hint:
          'each movement direction and each collision rule ends on a WSYNC and so spends ' +
          'exactly one scanline -- E706 refuses any that would spend more. This is too ' +
          'many of them: fewer rules, or a kernel that gives vertical blank more lines.' +
          (extra.opening > 0
            ? ' One of the lines is there because the first rule does not fit beside the end of ' +
              'vertical sync, and fewer actions in it would give the line back.'
            : '') +
          (extra.hud > 0 ? ' One sets up the HUD, for the lives and the end of the game.' : '') +
          (extra.hops !== null
            ? ` One runs \`when ${extra.hops} hops\`: taking that rule out, and any sound that only ` +
              'it plays, would give the line back.'
            : ''),
      },
    ]);
  }
  const available = VBLANK_CYCLE_BUDGET - setupLines * CPU_CYCLES_PER_SCANLINE;
  const spent = cycleCost(rules, { zeroPage: new Set(ram.slots.keys()) });
  const lines = setupLines + ruleScanlines + glyphScanlines;
  return { available, spent, free: available - spent, lines };
}

/**
 * The cycles of the line vertical blank's last positioning call strobes HMOVE
 * on, worst case, read from the emitted text: the routine's `sta HMOVE / rts`,
 * then `lead`, then the vertical-blank tail up to its first WSYNC. Throws if
 * they overrun the line.
 *
 * `lead` spends no line of its own: it rides this one, which is charged as the
 * tail's first. That held without a check while `lead` was a few stores. Since
 * lane crossing's phase C2 it also carries a no-HUD scene's COLUP0 and lane 0's
 * pointers (24 cycles), so the line is now read back like the glyph-pointer
 * block's. MEASURED for no-hud.p1: the WSYNC completes on cycle 40 (clock 117)
 * with the crosser in lane 0, the longest path; this reads 42, charging the
 * branch taken across a page and the load it skips. An internal error, not a
 * diagnostic: nothing a game writes changes what `lead` holds.
 */
export function vblankHmoveLine(
  lead: readonly string[],
  blankRemaining: number,
  zeroPage: ReadonlySet<string>,
): number {
  const routine = positioningRoutine();
  const hmove = routine.slice(
    routine.map((l) => l.split(';')[0]?.trim()).lastIndexOf('sta WSYNC') + 1,
  );
  const tail = vblankTail(blankRemaining);
  const end = tail.findIndex((l) => (l.split(';')[0]?.trim() ?? '') === 'sta WSYNC');
  const cycles = cycleCost([...hmove, ...lead, ...tail.slice(0, end + 1)], { zeroPage });
  if (cycles > CPU_CYCLES_PER_SCANLINE) {
    throw new Error(
      `the line vertical blank's last HMOVE is strobed on runs ${cycles} cycles of ` +
        `${CPU_CYCLES_PER_SCANLINE}: the code placed after positioning no longer fits it`,
    );
  }
  return cycles;
}

/** The WSYNC `lineGlyphPointers` inserts, named so a listing says why it is there. */
const GLYPH_WSYNC =
  '    sta WSYNC               ; glyph pointers: the next would overrun this line';

/**
 * The glyph-pointer block, with a WSYNC wherever the next piece would not fit.
 *
 * `digitPointers` has no WSYNC of its own, so it shares a scanline with the
 * code before it (`before`: the VSYNC write, when no movement rule has ended
 * a line first) and the code after it (`after`: up to and including the first
 * WSYNC that follows). Two scores fit: 5 + 2 * 24 + 16 = 69 cycles with the
 * positioning preamble. Three did not, and a third score became buildable the
 * day a score in a later band stopped crashing the assembler --
 * 5 + 3 * 24 + 16 = 93, a 263-line frame, MEASURED in the emulator for three
 * and four scores, static and with rules. docs/session-logs/2026-12-14.md.
 *
 * A WSYNC goes in only where a line would overrun, so a scene that already fit
 * emits exactly the text it did -- tank-arena's ROM and goldens do not move.
 * Every WSYNC this adds is a line, returned so the caller can charge it.
 *
 * Gated by an INDEPENDENT reading. The packing decides from per-score costs;
 * `fragmentCosts` then re-reads the whole text, `before` through `after`, and
 * every fragment must fit a scanline. A packing that miscounted cannot pass
 * that, and nor can a `before` or `after` that grew past what a line can hold.
 */
function lineGlyphPointers(
  blocks: readonly (readonly string[])[],
  before: readonly string[],
  after: readonly string[],
  zeroPage: ReadonlySet<string>,
): { readonly code: string[]; readonly lines: number } {
  const cost = (lines: readonly string[]) => cycleCost(lines, { zeroPage });
  const wsync = cost([GLYPH_WSYNC]);
  const code: string[] = [];
  let used = cost(before);
  let lines = 0;

  const breakLine = () => {
    code.push(GLYPH_WSYNC);
    lines += 1;
    used = 0;
  };

  for (const block of blocks) {
    const cycles = cost(block);
    // Room for the block AND a WSYNC after it, because the next block may
    // need one and a line that only fits the block has nowhere to put it.
    if (used > 0 && used + cycles + wsync > CPU_CYCLES_PER_SCANLINE) breakLine();
    code.push(...block);
    used += cycles;
  }
  if (code.length > 0 && used + cost(after) > CPU_CYCLES_PER_SCANLINE) breakLine();

  const shared = fragmentCosts([...before, ...code, ...after], { zeroPage });
  const over = shared.fragments.find((f) => f.cycles > CPU_CYCLES_PER_SCANLINE);
  if (over || shared.remainder !== 0) {
    throw new Error(
      `the glyph-pointer block was lined into ${lines + 1} scanlines, but reading it back ` +
        (over
          ? `one of them runs ${over.cycles} cycles of ${CPU_CYCLES_PER_SCANLINE}`
          : `${shared.remainder} cycles follow the last WSYNC`) +
        '. Either a single score no longer fits a line, or the code around the block grew.',
    );
  }
  return { code, lines };
}

/** An emitted line without its comment. */
const bare = (line: string): string => line.split(';')[0]?.trim() ?? '';

/**
 * What runs of `code` before the line it starts on ends: through its first WSYNC.
 *
 * READ from what the emitters produce rather than restated. Where that WSYNC is
 * the positioning routine's, the `jsr` does not show the routine's text, so it
 * is spliced in. After the glyph pointers of a scene with nothing to position it
 * is the frame's own tail, which the caller gives at its longest form (the
 * counted loop's `ldx`); a shorter form only spends fewer cycles.
 *
 * An `align` is dropped: the ball kernel jumps over its padding.
 */
function throughNextWsync(code: readonly string[]): string[] {
  const lines = code.filter((l) => !bare(l).startsWith('align '));
  const throughWsync = (text: readonly string[]): string[] => {
    const end = text.findIndex((l) => bare(l) === 'sta WSYNC');
    return end < 0 ? [...text] : text.slice(0, end + 1);
  };

  const call = lines.findIndex((l) => bare(l) === 'jsr PosObjectX');
  if (call < 0) return throughWsync(lines);

  // The routine opens with `align 16` (since 2026-12-14, to keep its divide
  // loop off a page edge). Padding is never executed, so what runs after the
  // `jsr` is everything after the LABEL -- found, not assumed to be line 0.
  const routine = positioningRoutine();
  const label = routine.findIndex((l) => /^PosObjectX\b/.test(l));
  if (label < 0) {
    throw new Error('the positioning routine no longer carries its PosObjectX label');
  }
  return throughWsync([...lines.slice(0, call + 1), ...routine.slice(label + 1)]);
}

/** The code that runs after a block's last WSYNC, on the line of whatever follows. */
function afterLastWsync(code: readonly string[]): string[] {
  return code.slice(code.map(bare).lastIndexOf('sta WSYNC') + 1);
}

/**
 * Throw unless `code` reaches its first WSYNC within a line. For a line nothing a
 * game writes can lengthen, so it is an internal error and not a diagnostic.
 */
function holdToOneLine(what: string, code: readonly string[], zeroPage: ReadonlySet<string>): void {
  const cycles = cycleCost(throughNextWsync(code), { zeroPage });
  if (cycles > CPU_CYCLES_PER_SCANLINE) {
    throw new Error(`${what} runs ${cycles} cycles of ${CPU_CYCLES_PER_SCANLINE}`);
  }
}

/**
 * What runs on overscan's first line before the first rule: the kernel's code
 * after its last WSYNC, then the frame driver's `VBLANK` write.
 *
 * READ from the kernel rather than listed by how a scene can end, because they
 * differ: a field clears its GRPs there (and ENABL, with a ball), a wall falls
 * out of its counted loop, and a lane leaves nothing. The last WSYNC in the
 * text is the last one to run, since no kernel branches back past its end.
 */
export function beforeOverscanRules(kernel: readonly string[]): string[] {
  const end = kernel.map((l) => l.split(';')[0]?.trim()).lastIndexOf('sta WSYNC');
  if (end < 0) throw new Error('the kernel has no WSYNC, so nothing says where its picture ends');
  return [...kernel.slice(end + 1), ...overscanStart()];
}

/** No source span: the composer's own refusals are not about one token. */
const NO_SPAN = { file: '<build>', offset: 0, length: 0, line: 1, column: 1 };

/** 4 KiB unbanked, which is the only cartridge shape the language accepts. */
const CARTRIDGE_BYTES = 4096;

/**
 * Playfield bytes for one horizontal slice of a `border` playfield.
 *
 * The bit order is not left to right: PF0 uses only D4-D7 with D4 leftmost,
 * PF1 runs D7 to D0, and PF2 runs D0 to D7. A fully lit line is therefore
 * $F0/$FF/$FF, and the narrowest left edge is PF0 D4 alone, $10.
 *
 * Side-wall WIDTH is not authored: `border thickness 8` is a scanline count for
 * the top and bottom runs. One playfield block is the narrowest a border can
 * be, and is what the reference draws.
 */
const SOLID_ROW: readonly [number, number, number] = [0xf0, 0xff, 0xff];
const SIDE_ROW: readonly [number, number, number] = [0x10, 0x00, 0x00];

/** D0 of CTRLPF is REF: the right half mirrors the left. */
/**
 * Keyed by the IR's OWN union, not by `string`.
 *
 * A `Record<string, number>` needs a `?? 0` at the call site for a key the type
 * system cannot rule out -- and 0 is `repeat`, so a mode this table forgot
 * would silently render un-mirrored rather than fail. Typing the key makes the
 * lookup total, and the day the IR admits a third mode this stops compiling
 * instead of quietly picking one.
 */
const CTRLPF_MODE: Readonly<Record<PlayfieldIr['mode'], number>> = {
  reflect: 0x01,
  repeat: 0x00,
};

/**
 * The ball's width as CTRLPF D4-D5: 1, 2, 4 or 8 pixels. The checker's E220
 * admits only these four. A width this table lacks throws rather than reading
 * as 0, which `|` would turn into a 1-pixel ball.
 */
const CTRLPF_BALL: ReadonlyMap<number, number> = new Map([
  [1, 0x00],
  [2, 0x10],
  [4, 0x20],
  [8, 0x30],
]);

function ballSizeBits(width: number): number {
  const bits = CTRLPF_BALL.get(width);
  if (bits === undefined) throw new Error(`the ball cannot be ${width} pixels wide`);
  return bits;
}

/** A symbol the assembler will accept, built from an authored name. */
function symbol(name: string): string {
  return name.replace(/[^A-Za-z0-9]/g, '');
}

function spriteLabel(name: string): string {
  const clean = symbol(name);
  return `${clean.charAt(0).toUpperCase()}${clean.slice(1)}Sprite`;
}

/** The ball kernel's copy of a sprite: 256 bytes, page-aligned. See `paddedSpriteTable`. */
function paddedLabel(name: string): string {
  return `${spriteLabel(name)}Padded`;
}

/** The kernel that draws rally's field: two players and the ball, one line a pass. */
const BALL_FIELD = 'two-sprite-ball-field';

/** Zero-page names for one band's kernel scratch, by binding order. */
function gfxSymbol(index: number): string {
  return `gfx${index}`;
}

const SCRATCH = 'lineTmp';

/**
 * The zero page this build uses: declared variables and kernel scratch together.
 *
 * ONE allocator. The kernel's working bytes -- the graphics byte computed a line
 * ahead, the loop's parked counter -- are not declared by any source line, but
 * they compete for the same 128 bytes as the ones that are. A second allocator
 * would be a second answer to "which byte is free", and the symptom is a sprite
 * whose graphics change when a rule fires.
 *
 * Exported because `p1 check` prints a RAM map, and a map that omitted the
 * kernel's bytes would report free space the build has already spent.
 *
 * `scores` is REQUIRED rather than defaulted, and that is the whole guard. It
 * defaulted to 0 until 2026-09-08, and `p1 check` called this with two
 * arguments while `build` called it with three -- so the map omitted two bytes
 * per score and reported four more free than the build had left. Neither
 * caller was wrong on its face; the default made a missing argument look like
 * an answer. This is the disagreement the comment above says one allocator
 * exists to prevent, arriving through the parameter list instead.
 */
export function allocateGameRam(game: GameIr, objects: number, scores: number): RamMap {
  return allocateRam([
    ...game.variables,
    ...kernelScratch(objects, scores),
    ...(game.scene.lanes ? LANE_POINTERS : []),
    // APPENDED, so no existing address moves (lane crossing phase D,
    // Decision 3): the byte `reaches` reads, if the game has a `reaches` rule.
    ...arrivalByte(game),
    // And after it, the byte that says the game is over, if it can be.
    ...gameOverByte(game),
    // And sound's: what each channel plays, and whether the crosser hopped.
    ...soundBytes(game),
  ]);
}

/** `hopArrived`, as a byte the allocator places, when `hopArrived(game)` names it. */
function arrivalByte(game: GameIr): Variable[] {
  const name = hopArrived(game);
  return name ? [{ name, type: 'byte', initial: 0 }] : [];
}

/**
 * The lane kernel's two art pointers, `(lanePtr0),y` for the crosser and
 * `(lanePtr1),y` for the traffic, each low byte then high byte ADJACENT, as
 * the digit pointers are. The high bytes are `>LaneArt`, written once at reset.
 */
const LANE_POINTERS: readonly Variable[] = ['lanePtr0', 'lanePtr1'].flatMap((name) => [
  { name, type: 'byte', initial: 0 },
  { name: `${name}Hi`, type: 'byte', initial: 0 },
]);

/**
 * The widest band's object count: how many graphics bytes the kernel needs. A
 * lanes block counts as a band: its crosser and its traffic are two objects.
 * Never `Math.max()` of nothing, which is -Infinity: a scene with no band
 * either has a lanes block, which counts, or has nothing to draw.
 */
export function kernelObjects(ir: LayoutIr, scene: SceneIr): number {
  const regions = [
    ...scene.bands.map((band) => band.name),
    ...(scene.lanes ? [scene.lanes.name] : []),
  ];
  return Math.max(0, ...regions.map((name) => ir.bindings.filter((b) => b.band === name).length));
}

/**
 * Zero-page equates, from the one allocator that assigned them.
 *
 * Equates rather than `ds` reservations: `ds` makes the assembler the allocator,
 * and then two things assign addresses. The allocator decides, and the assembly
 * says what it decided.
 */
function ramEquates(map: RamMap): string[] {
  return [...map.slots].map(
    ([name, address]) => `${name.padEnd(16)}= $${address.toString(16).toUpperCase()}`,
  );
}

/**
 * The actor positions a static build writes once at reset.
 *
 * Only the actors. Scores are baked into the glyph pointers a static build
 * computes at assembly time, and the collision debounce has nothing to debounce
 * until rules exist -- writing either here would be initialising state no
 * emitted instruction reads.
 */
function initialState(game: GameIr): Store[] {
  // An int8's initial value is the signed one the author wrote; the byte it
  // means is its two's complement. Unmasked, -1 reached `lda #$-1`.
  return game.variables
    .filter((variable) => variable.initial !== 0)
    .map((variable): Store => [variable.name, variable.initial & 0xff]);
}

/**
 * The TIA object bound to one holder, BY NAME.
 *
 * `bindObjects` binds a band's scores before its actors, so an index into that
 * list means "the nth holder of this band" and not "the nth actor" -- and every
 * site here used to index it with an actor's or a score's own position in its
 * own list. The two coincide exactly when a band holds only one kind, which is
 * every band in the one example that existed.
 *
 * Throws rather than falling back to 'p0'. A fallback here draws two holders
 * with one object: the picture is wrong, the ledger balances, the frame is 262
 * lines and nothing reports anything.
 */
function objectFor(bindings: readonly ObjectBinding[], holder: string): TiaObject {
  const binding = bindings.find((b) => b.holder === holder);
  if (!binding) {
    throw new Error(
      `"${holder}" has no TIA object bound to it. Every holder the layout draws is bound ` +
        'by bindObjects, so this is a composer that built its list from somewhere else.',
    );
  }
  return binding.object;
}

/**
 * Where a holder starts the frame, from the holder ITSELF.
 *
 * Vertical-blank setup used to position the first band's objects at the first
 * band's SCORES' x, paired by index: `firstScores[i]?.x ?? 0`. That is right
 * only for a first band made entirely of scores, which is the one band the one
 * example had. Two scenes broke on it and broke differently -- a field-only
 * scene positioned every tank with `lda #0`, and a scene with one score and two
 * actors ran out of scores and never strobed the second object at all, leaving
 * it wherever the reset clear-loop's `sta $00,x` had put RESP1.
 */
function holderX(holder: string, scene: SceneIr): number {
  const score = holder.startsWith('score ')
    ? scene.scores.find((s) => `score ${s.name}` === holder)
    : undefined;
  if (score) return score.x;

  const actor = scene.actors.find((a) => a.name === holder);
  if (actor) return actor.x;

  throw new Error(
    `"${holder}" is bound to a TIA object but is neither a score nor an actor of this ` +
      'scene, so nothing knows where to position it.',
  );
}

/**
 * The zero-page glyph pointer one score's digit is drawn through.
 *
 * Numbered by the score's place in the SCENE, never in its band. `kernelScratch`
 * allocates `digit0Ptr..digitN-1Ptr` scene-wide and `digitPointers` fills them
 * in scene order, so a band-local index is right only for the first band: a
 * second score band numbered its pointers from 0 again and drew the FIRST
 * band's digits. Both sides name the pointer here so they cannot disagree.
 */
function digitPointer(scene: SceneIr, score: ScoreIr): string {
  const index = scene.scores.indexOf(score);
  if (index < 0) throw new Error(`score "${score.name}" is not one of this scene's scores`);
  return `digit${index}Ptr`;
}

/** The objects one glyph row group draws: one digit per score in the band. */
function glyphObjects(
  scene: SceneIr,
  scores: readonly ScoreIr[],
  bindings: readonly ObjectBinding[],
): ObjectDraw[] {
  return scores.map((score) => ({
    object: objectFor(bindings, `score ${score.name}`),
    color: score.color,
    table: digitPointer(scene, score),
    height: DIGIT_HEIGHT,
  }));
}

/**
 * The sprite an actor is drawn from. Only a sprite actor has one: a block is
 * drawn by the ball, whose shape is its own `width` and `height`.
 */
function spriteOf(
  actor: ActorIr & { readonly shape: { readonly kind: 'sprite' } },
  sprites: readonly SpriteIr[],
): SpriteIr {
  const name = actor.shape.sprite;
  const sprite = sprites.find((s) => s.name === name);
  if (!sprite) throw new Error(`actor "${actor.name}" uses sprite "${name}", which is gone`);
  return sprite;
}

/** An actor's drawn width and height, from its sprite or its block. */
function shapeOf(
  actor: ActorIr,
  sprites: readonly SpriteIr[],
): { readonly width: number; readonly height: number; readonly sprite: SpriteIr | null } {
  if (actor.shape.kind === 'block') {
    return { width: actor.shape.width, height: actor.shape.height, sprite: null };
  }
  const sprite = spriteOf({ ...actor, shape: actor.shape }, sprites);
  return { width: sprite.width, height: sprite.height, sprite };
}

/**
 * The objects one field row group draws: one per actor in the band.
 *
 * A sprite is read from a table; the ball has none, and draws `height` lines
 * of its own width. Which table a sprite is read from is the KERNEL's choice:
 * the tank kernel reads its rows from the sprite's own table, and the ball
 * kernel from a padded, page-aligned copy (`paddedLabel`).
 */
function fieldObjects(
  actors: readonly ActorIr[],
  sprites: readonly SpriteIr[],
  bindings: readonly ObjectBinding[],
  table: (sprite: SpriteIr) => string,
): ObjectDraw[] {
  return actors.map((actor, i) => {
    const { height, sprite } = shapeOf(actor, sprites);
    return {
      object: objectFor(bindings, actor.name),
      color: actor.color,
      ...(sprite ? { table: table(sprite) } : {}),
      height,
      y: `${actor.name}_y`,
      gfx: gfxSymbol(i),
    };
  });
}

/**
 * Blank lines above a glyph band's first rendered row.
 *
 * The authored y is the count of blank lines the kernel spends, which renders
 * the first glyph row at y + 1: the band's priming line sits INSIDE its
 * authored height. That is the qualification docs/kernel-measurements.md
 * records under "an entry line can hide inside an authored height", and it is
 * why `bcd-score-band` costs zero entry lines despite having the priming shape.
 */
function leadingLines(scores: readonly ScoreIr[]): number {
  const first = scores[0];
  if (!first) return 0;
  const disagree = scores.find((score) => score.y !== first.y);
  if (disagree) {
    throw new P1Error([
      {
        code: 'E506',
        message:
          `scores "${first.name}" and "${disagree.name}" share a glyph band but sit at ` +
          `y ${first.y} and ${disagree.y}`,
        span: disagree.span,
        hint:
          'a glyph band draws one row of every glyph per scanline, so they all start ' +
          'on the same line. Give them the same y, or put them in separate bands.',
      },
    ]);
  }
  return first.y;
}

/**
 * The playfield switched off, where the group before left a wall lit and this
 * one would show it.
 *
 * A wall run writes PF0-PF2 and leaves them. A walled field's own loop, a score
 * band and another wall each write all three before their first line is drawn. A
 * band boundary's repositioning lines do not, and drew six more lines of wall;
 * nor does the ball kernel, which writes no playfield at all and drew the wall
 * down the whole band. Both were silent until 2026-12-19.
 *
 * Whether a group writes its own is READ from its code, up to its first WSYNC,
 * so a kernel added later cannot be missed by a list here.
 *
 * Eleven cycles at the start of the line: PF2, the last, lands by cycle 15 of a
 * 22-cycle horizontal blank, after the wall loop's own fall-through.
 */
function playfieldClear(before: RowGroup | undefined, code: RowGroupCode): string[] {
  if (before?.kind !== 'run') return [];
  const lines = [...code.setup, ...code.body].map((line) => line.split(';')[0]?.trim() ?? '');
  const own = lines.indexOf('sta PF0');
  const end = lines.indexOf('sta WSYNC'); // -1 for an entry, which spends no line
  if (own >= 0 && (end < 0 || own < end)) return [];
  return stores([
    ['PF0', 0],
    ['PF1', 0],
    ['PF2', 0],
  ]);
}

/** One row group as code, with the ledger's line count and the scene's content. */
function codeFor(
  group: RowGroup,
  row: LedgerRow,
  scene: SceneIr,
  sprites: readonly SpriteIr[],
  ir: LayoutIr,
  index: number,
): RowGroupCode {
  const label = `.r${index}`;
  const bindings = ir.bindings.filter((b) => b.band === group.band);

  if (group.kind === 'transition') {
    // An actor's x is a RAM byte its movement rule writes; a score's is the
    // constant its declaration gives, and no `<holder>_x` byte exists for it.
    // Building every operand as `${holder}_x` emitted `lda score p2_x` for a
    // score in any band after the first, which the assembler refused as an
    // undefined symbol "score" -- an internal error where a ROM belonged.
    const moves = (group.moves ?? []).map((binding) => ({
      object: binding.object,
      x: binding.holder.startsWith('score ')
        ? `#${holderX(binding.holder, scene)}`
        : `${binding.holder}_x`,
    }));
    return { hoist: [], setup: [], body: emitTransition({ moves, visible: true }) };
  }

  const template = group.template ? entryById(group.template) : undefined;
  if (!template) {
    throw new Error(
      `row group ${index} names template "${group.template}", which is not in ENTRIES`,
    );
  }

  if (group.kind === 'lane-entry' || group.kind === 'lane-boundary' || group.kind === 'lane') {
    return emitRowGroup(template, {
      kind: group.kind,
      lines: row.lines,
      bindings,
      content: { playfield: [0, 0, 0], objects: [], lane: laneContentFor(scene, group) },
      label,
      note: row.note,
    });
  }

  const scores = scene.scores.filter((s) => s.band === group.band);
  const actors = scene.actors.filter((a) => a.band === group.band);

  const walled = scene.playfields.some((p) => p.band === group.band);
  const content =
    group.kind === 'glyphs'
      ? {
          playfield: [0, 0, 0] as const,
          objects: glyphObjects(scene, scores, bindings),
          leading: leadingLines(scores),
        }
      : group.kind === 'run'
        ? { playfield: SOLID_ROW, objects: [] }
        : {
            // A borderless field writes PF as 0 rather than drawing an arena's
            // side walls in a band that has none.
            playfield: walled ? SIDE_ROW : ([0, 0, 0] as const),
            objects: fieldObjects(actors, sprites, bindings, (sprite) =>
              template.id === BALL_FIELD ? paddedLabel(sprite.name) : spriteLabel(sprite.name),
            ),
            scratch: SCRATCH,
          };

  return emitRowGroup(template, {
    kind: group.kind,
    lines: row.lines,
    bindings,
    content,
    label,
    note: row.note,
  });
}

/**
 * Every rule the game declares, lowered.
 *
 * `play` is the same in every rule: see `lowerPlay`.
 *
 * Movement runs in VERTICAL BLANK, before positioning, because positioning
 * reads the bytes movement writes. Edge events run after the moves, in the
 * same region, so they see this frame's positions (design, "Rule order is a
 * semantic"). Collision runs in OVERSCAN, because the latches accumulate across
 * the whole visible region and reading them in blank would report the previous
 * frame's contact.
 *
 * EXHAUSTIVE, by the type checker. Both lists below once ended `: []`, which
 * dropped any action kind they had no case for without a word -- a `move`
 * inside `when` was never lowered and never reported, and `puck.vx = -puck.vx`
 * in a `hits` rule would have vanished. Each context is now a `switch` on the
 * action kind whose default takes `never`, so a new kind does not compile until
 * every context decides what it does with it. A form a context cannot run is
 * refused (E708), never dropped.
 */
function lowerRules(
  game: GameIr,
  boundsFor: (actor: string) => MovementBounds,
  bindingFor: (actor: string) => TiaObject,
  play: (rule: PlayRule) => string[],
): { readonly blank: string[]; readonly overscan: string[] } {
  refuseLanesForms(game);
  const counters = (lives: boolean) =>
    new Set(game.scene.scores.filter((s) => (s.lives !== null) === lives).map(scoreVariable));
  const [scoreVariables, livesVariables] = [counters(false), counters(true)];
  const assign = (action: AssignRule) => {
    checkAssignedPosition(action, game.scene, boundsFor);
    return lowerAssign(action);
  };

  // `every frame`: each action is its own fragment, ending on its own WSYNC,
  // so E706 and E705 see every one (a move's directions end on theirs).
  const moves = game.everyFrame.actions.flatMap((action, i): string[] => {
    switch (action.kind) {
      case 'move':
        return lowerMove(action, boundsFor(action.actor), `.mv${i}`);
      case 'assign':
        return [`; ${describe(action)}`, ...assign(action), '    sta WSYNC'];
      case 'traffic':
        // `refuseLanesForms` has held a lanes form to a scene with lanes.
        return lowerTraffic(lanesOf(game), `.tf${i}`);
      case 'hop': {
        const lanes = lanesOf(game);
        const [arrived, moved] = [hopArrived(game), hopMoved(game)];
        return lowerHop(action, lanes.crosser, lanes.lanes.length, arrived, `.hp${i}`, moved);
      }
      case 'add':
        throw unlowered(`${describe(action)} in "every frame"`, unloweredHint(action));
      case 'loseLife':
        // The checker refuses it here (E246), so only a hand-built IR arrives.
        throw unlowered(`${describe(action)} in "every frame"`, LIVES_HINT);
      case 'play':
        throw new Error('internal error: a play in "every frame" got past `refuseUnmatchedSounds`');
      case 'return':
        // Refused for good (Decision 5), not waiting on a lowering.
        throw refused(
          `${describe(action)} in "every frame" is not supported: it would undo every hop, every frame`,
          LANES_UNLOWERED,
        );
      default:
        return noLowering(action);
    }
  });

  // Inside a `when` rule: the actions run in the rule's one fragment, between
  // its test and its debounce, and the rule ends the line.
  const conditional = (action: RuleAction, rule: string, label: string): string[] => {
    switch (action.kind) {
      case 'add':
        // `lowerAdd` is a ONE-DIGIT SCORE add -- `adc / cmp #10 / bcc / sbc`
        // -- so it lowers an add to a score and nothing else. Until the review
        // of PR 15 every add went through it, and `tank0.x += 1` on a hit built
        // a ROM that sent the tank to x = 0.
        if (scoreVariables.has(action.variable)) return lowerAdd(action, SCORE_WRAP, label);
        throw unlowered(`${describe(action)} in ${rule}`, unloweredHint(action));
      case 'loseLife':
        // The checker holds it to lives (E246), so only a hand-built IR is refused.
        if (livesVariables.has(action.variable)) return lowerLoseLife(action, label);
        throw unlowered(`${describe(action)} in ${rule}`, LIVES_HINT);
      case 'play':
        return play(action);
      case 'assign':
        return assign(action);
      case 'return':
        return lowerReturn(action, lanesOf(game).crosser);
      case 'move':
        throw unlowered(`${describe(action)} in ${rule}`, unloweredHint(action));
      case 'traffic':
      case 'hop':
        // Refused for good (Decision 5), not waiting on a lowering.
        throw refused(
          `${describe(action)} in ${rule} is not supported: ${
            action.kind === 'hop'
              ? 'a hop reads the stick once a frame, in "every frame"'
              : 'traffic moves once a frame, in "every frame"'
          }`,
          LANES_UNLOWERED,
        );
      default:
        return noLowering(action);
    }
  };

  const edges = game.touches.flatMap((rule, i) => {
    const name = `"when ${rule.actor} touches ${rule.band} ${rule.edges.join(' or ')}"`;
    const actions = rule.actions.flatMap((action, j) => conditional(action, name, `.ts${i}_${j}`));
    return [...lowerTouches(rule, boundsFor(rule.actor), `.tc${i}`, actions), '    sta WSYNC'];
  });

  const overscan = game.collisions.flatMap((rule, i) => {
    const latch = collisionLatch(bindingFor(rule.a), bindingFor(rule.b));
    const name = `"when ${rule.a} hits ${rule.b}"`;
    const actions = rule.actions.flatMap((action, j) => conditional(action, name, `.sc${i}_${j}`));
    const last = i === game.collisions.length - 1;
    // A rule whose actions return the crosser leaves its flag clear (Decision 4).
    const endsContact = rule.actions.some((action) => action.kind === 'return');
    return [
      ...lowerCollision(rule, latch, `.hit${i}`, actions, { endsContact }),
      // CXCLR clears every latch at once, so it belongs to the frame rather
      // than to any one rule -- and it must come AFTER the last rule has read
      // what it needs, and BEFORE the WSYNC that ends the line. Strobing it
      // after the WSYNC put it a scanline later than the reference does, which
      // was the only divergence in all 90 golden frames.
      ...(last ? ['    sta CXCLR              ; clear the latches for next frame'] : []),
      // One line per rule, so the cost does not depend on whether contact
      // happened.
      '    sta WSYNC',
    ];
  });
  // After the moves and the edge events, and before `reaches` (SPEC 4.3).
  const moved = hopMoved(game);
  const hops =
    game.hops && moved
      ? [...lowerHops(game.hops.actor, moved, game.hops.plays.flatMap(play)), '    sta WSYNC']
      : [];
  // `reaches` after the moves and the edge events, in vertical blank, so it
  // sees this frame's hop: "traffic, then hops, then `reaches`, then the
  // picture, then `hits`" (design, "Order in a frame").
  const reaches = game.reaches.flatMap((rule, i) => {
    const lanes = lanesOf(game);
    const arrived = hopArrived(game);
    if (!arrived) throw new Error('a reaches rule with no arrival byte');
    const lane = lanes.lanes[rule.lane];
    const laneName = lane?.name ?? `lane ${rule.lane}`;
    const name = `"when ${rule.actor} reaches ${laneName}"`;
    const actions = rule.actions.flatMap((action, j) => conditional(action, name, `.ra${i}_${j}`));
    return [...lowerReaches(rule, arrived, `.rc${i}`, actions, laneName), '    sta WSYNC'];
  });
  return { blank: [...moves, ...edges, ...hops, ...reaches], overscan };
}

/** The scene's lanes block, which `refuseLanesForms` has held every lanes form to. */
function lanesOf(game: GameIr): LanesIr {
  const lanes = game.scene.lanes;
  if (!lanes) throw new Error('a lanes form reached its lowering in a scene with no lanes block');
  return lanes;
}

/**
 * The byte `reaches` reads, or null when the game has no `reaches` rule.
 *
 * ONE predicate, read by both `allocateGameRam` and the hop's lowering, so the
 * byte is allocated exactly when the gate writes it. Never in
 * `game.variables`: it is the lowering's, not the language's, and the
 * playtester compares every one of those.
 */
export function hopArrived(game: GameIr): string | null {
  return game.reaches.length > 0 ? HOP_ARRIVED : null;
}

const HOP_ARRIVED = 'hopArrived';

const LIVES_HINT = "a life is taken from the scene's lives, in a `when` rule: `lives NAME -= 1`";

/**
 * E708 for lives with no end, or an end with no lives. The checker holds the two together
 * (E247), so this is an IR made by hand: half of it would be dropped without a word.
 */
function refuseUnendingLives(game: GameIr): void {
  const lives = game.scene.scores.find((score) => score.lives);
  const ends = game.runOut?.variable;
  if (ends === (lives ? scoreVariable(lives) : undefined)) return;
  throw new P1Error([
    {
      code: 'E708',
      message: lives
        ? `lives "${lives.name}" have no \`run out\` rule to lower`
        : `"when ${game.runOut?.lives} run out" has no lives to read`,
      span: lives?.span ?? game.runOut?.span ?? NO_SPAN,
      hint:
        'lives and their `run out` rule come together: the checker refuses one without the ' +
        'other (E247), so this game IR was not made by `check`',
    } satisfies Diagnostic,
  ]);
}

/**
 * Whether the scene's lives are drawn as icons, after checking they can be.
 *
 * Icons are copies of player 1, and the HUD's background is the first band's, so
 * the checker refuses icons anywhere else (E245) and lives below the first band
 * (E251). Neither would show in a ledger or a frame's length, only in the
 * picture, so an IR that got past it stops here.
 */
function livesIcon(game: GameIr, ir: LayoutIr): SpriteIr | null {
  const lives = game.scene.scores.find((score) => score.lives);
  if (!lives) return null;
  if (ir.rowGroups[0]?.band !== lives.band) {
    throw new Error(`internal error: E251 should have refused lives in band "${lives.band}"`);
  }
  const name = lives.lives?.icon;
  if (!name) return null;
  const icon = game.sprites.find((sprite) => sprite.name === name);
  if (!icon || !game.scene.lanes || objectFor(ir.bindings, `score ${lives.name}`) !== 'p1') {
    throw new Error(`internal error: E244 or E245 should have refused the icon "${name}"`);
  }
  return icon;
}

/** Is this action one of the lanes forms? */
function isLanesForm(action: RuleAction): boolean {
  return action.kind === 'traffic' || action.kind === 'hop' || action.kind === 'return';
}

/**
 * E708 with a message of its own: a form refused for good, which no later
 * phase will lower, rather than one not lowered yet.
 */
function refused(message: string, hint: string): P1Error {
  return new P1Error([{ code: 'E708', message, span: NO_SPAN, hint } satisfies Diagnostic]);
}

/**
 * The lanes forms' refusals that hold in every context, raised before anything
 * is lowered (lane crossing phase D, Decision 5).
 *
 * - **A lanes form with no lanes block.** The checker never lets one through;
 *   a hand-built IR can, and `build.test.ts`'s tank-arena rows do exactly that.
 *   A lowering there has no lanes to read, and one that emitted nothing would
 *   be the silent drop E708 exists to refuse.
 * - **A second `hops` rule** for the crosser: one press is one hop, and two
 *   rules would read the stick twice.
 * - **A second `traffic moves` rule.** It would move every car twice a frame,
 *   an effective speed of up to 6, past E234's limit of 3 (the coordinator's
 *   ruling, 2026-12-21).
 */
function refuseLanesForms(game: GameIr): void {
  if (!game.scene.lanes) {
    const rules = [...game.collisions, ...game.touches, ...game.reaches];
    const form = [...game.everyFrame.actions, ...rules.flatMap((r) => r.actions)].find(isLanesForm);
    if (form) {
      throw refused(
        `${describe(form)} needs a lanes block, and this scene has none`,
        NO_LANES_HINT,
      );
    }
    const [reach] = game.reaches;
    if (reach) {
      throw refused(
        `"when ${reach.actor} reaches" lane ${reach.lane} needs a lanes block, and this scene has none`,
        NO_LANES_HINT,
      );
    }
  }
  const hops = game.everyFrame.actions.filter((a) => a.kind === 'hop');
  const secondHop = hops[1];
  if (secondHop) {
    throw refused(
      `a second "hops" rule for "${secondHop.actor}" is not supported: one press is one hop`,
      'one press is one hop, and two rules would read the stick twice a frame. One `hops` ' +
        'rule moves the crosser a lane or 8 pixels for each press.',
    );
  }
  const traffic = game.everyFrame.actions.filter((a) => a.kind === 'traffic');
  const second = traffic[1];
  if (second) {
    throw refused(
      `a second "traffic moves" rule for "${second.within}" is not supported: it would move ` +
        'each car twice a frame',
      'two would move each car twice a frame, an effective speed of up to 6, past the limit ' +
        'of 3 that E234 holds a lane to. One `traffic moves` rule moves every car by its own speed.',
    );
  }
}

const NO_LANES_HINT =
  'the lanes forms (`traffic moves`, `hops`, `returns` and `reaches`) act on a lanes block. ' +
  'The checker refuses them without one, so this game IR was not made by `check`.';

/**
 * The `never` default of every lowering switch. Unreachable while the IR's
 * union and the switches agree, which the type checker holds; it throws rather
 * than returning nothing in case they are made to disagree at run time (a cast,
 * an IR built by hand), because nothing is exactly the silent drop the switches
 * replaced.
 */
function noLowering(action: never): never {
  throw new Error(
    `no rule lowering has a case for the action ${JSON.stringify(action)}: it would have ` +
      'been dropped from the ROM',
  );
}

/**
 * E203 for an assigned position, against where the clamp lets the actor REST.
 *
 * The checker holds an assigned x or y to the visible field, 0 to 159 and
 * 0 to 191, because the movement bounds are a layout fact it does not have. That
 * passed x = 150 to 159, and at x >= 150 the positioning routine spends a third
 * line: a 263-line frame on every frame the actor is there
 * (rally-field-emitted.test.ts). The bounds the clamp uses already cap x at
 * POSITIONABLE_X_MAX, so an assignment held to them cannot reach it, and cannot
 * put an actor anywhere the clamp would not let it go. Raised here, where the
 * bounds exist; so `p1 check`, which lowers no rules, does not raise it, just as
 * it raises no E70x.
 */
function checkAssignedPosition(
  action: AssignRule,
  scene: SceneIr,
  boundsFor: (actor: string) => MovementBounds,
): void {
  if (action.value.kind !== 'literal') return;
  const value = action.value.value;
  for (const actor of scene.actors) {
    const axis =
      action.variable === `${actor.name}_x`
        ? 'x'
        : action.variable === `${actor.name}_y`
          ? 'y'
          : null;
    if (!axis) continue;
    const bounds = boundsFor(actor.name);
    const [min, max] = axis === 'x' ? [bounds.xMin, bounds.xMax] : [bounds.yMin, bounds.yMax];
    if (value >= min && value <= max) return;
    throw new P1Error([
      {
        code: 'E203',
        message:
          `${axis} position ${value} is outside where "${actor.name}" can move in band ` +
          `"${actor.band}"`,
        span: NO_SPAN,
        hint:
          `${min} to ${max}: the same bounds its movement is clamped to` +
          (axis === 'x' && value > max && max === POSITIONABLE_X_MAX
            ? `. Past ${POSITIONABLE_X_MAX} the positioning routine spends a third line and ` +
              'the frame is 263 lines'
            : ''),
      } satisfies Diagnostic,
    ]);
  }
}

/** A rule action as an E708 message names it. */
function describe(action: RuleAction): string {
  switch (action.kind) {
    case 'move':
      return `moving "${action.actor}"`;
    case 'add':
      return `adding to "${action.variable}"`;
    case 'loseLife':
      return `taking a life from "${action.variable}"`;
    case 'play':
      return `playing "${action.sound}"`;
    case 'assign':
      return `assigning "${action.variable}"`;
    case 'traffic':
      return `moving the traffic of "${action.within}"`;
    case 'hop':
      return `hopping "${action.actor}"`;
    case 'return':
      return `returning "${action.actor}" to lane ${action.lane}`;
  }
}

/**
 * E708's hint for a lanes form in a context nothing lowers it in (lane
 * crossing phase D, Decision 5): a hop or a traffic move inside a `when` rule,
 * and a return in `every frame`, which would undo every hop.
 */
const LANES_UNLOWERED =
  '`hops` and `traffic moves` run in `every frame`, and `returns` in a `when` rule';

function unloweredHint(action: RuleAction): string {
  if (action.kind === 'add') {
    return 'only a one-digit score add is lowered, and only in a `when` rule: `score p0 += 1`';
  }
  if (action.kind === 'traffic' || action.kind === 'hop' || action.kind === 'return') {
    return LANES_UNLOWERED;
  }
  return 'this context has no lowering for it; nothing was ever emitted for it here';
}

/** One BCD digit wraps modulo ten. SPEC 7.1: multi-digit scores need their own kernel. */
const SCORE_WRAP = 10;

export function build(game: GameIr, options: BuildOptions = {}): BuildResult {
  const scene = game.scene;
  const ir = layout(scene, game.sprites);
  const ledger = buildLedger(ir);

  // The ledger is built from these row groups in order, so the two lists line
  // up one to one. Asserting it rather than assuming it: if they ever stop
  // lining up, every row group below is emitted with another row's line count.
  if (ledger.rows.length !== ir.rowGroups.length) {
    throw new Error(
      `the ledger has ${ledger.rows.length} rows for ${ir.rowGroups.length} row groups`,
    );
  }

  checkLayout(game, ir, ledger);
  refuseUnendingLives(game);
  refuseUnmatchedSounds(game);
  const lives = scene.scores.find((score) => score.lives);
  const icon = livesIcon(game, ir);
  // How the game ends, for a build that runs rules. A static one never ends.
  const runOut = options.static ? null : game.runOut;

  const objects = kernelObjects(ir, scene);
  const ram = allocateGameRam(game, objects, scene.scores.length);

  const codes = ir.rowGroups.map((group, i) => {
    const row = ledger.rows[i];
    if (!row) throw new Error(`no ledger row for row group ${i}`);
    return { group, row, code: codeFor(group, row, scene, game.sprites, ir, i) };
  });

  // The wall still lit when group i starts, cleared. `at(-1)` is the LAST
  // group: the frame wraps, and the playfield registers outlive it.
  const clears = codes.map(({ code }, i) => playfieldClear(codes.at(i - 1)?.group, code));

  // A lanes scene with no HUD begins its visible region with lane 0's
  // `jsr LaneLines`, so lane 0's pointers are chosen in vertical blank: its
  // `setup` moves into `lead` below, and the kernel emits its body alone
  // (lane crossing phase C2, lanes-no-hud.asm). In `lead`, after the blank
  // rules and the crosser's placement, by the coordinator's ruling of
  // 2026-12-21: chosen before the rules, the crosser's pointer would be read
  // from last frame's lane once phase D's hops run there.
  const firstLane =
    scene.lanes && scene.bands.length === 0
      ? codes.findIndex(({ group }) => group.kind === 'lane')
      : -1;
  // Lane 0's setup can ride into vertical blank only if nothing comes between
  // the entry line and lane 0: a traffic boundary there would place a car no
  // setup prepared. Only the checker's E233 (no traffic in the top lane)
  // guarantees it, so a hand-built IR that slipped past it is refused here.
  if (
    firstLane >= 0 &&
    codes.slice(0, firstLane).some(({ group }) => group.kind === 'lane-boundary')
  ) {
    throw new Error(
      'internal error: E233 should have refused this scene, which has a boundary before lane 0: ' +
        "a lane-boundary row group precedes lane 0's setup in a scene with no HUD",
    );
  }

  // The first group has no group before it to ride on, so its hoist, and any
  // clear it needs, run in vertical blank. Until 2026-12-19 its hoist was
  // dropped, and a borderless field at the top of a scene never wrote COLUP0
  // or COLUP1.
  const lead = [
    ...(clears[0] ?? []),
    ...(codes[0]?.code.hoist ?? []),
    ...(firstLane >= 0 ? (codes[firstLane]?.code.setup ?? []) : []),
  ];

  // A game over turns the HUD's background, so the group below the HUD puts the
  // scene's own back before anything else. Written in every frame, since the
  // kernel has no time to ask, and only in a game that can end.
  const belowLives = runOut ? 1 : -1;

  // The composer: for each group, its own setup, then the NEXT group's hoist,
  // then its lines. The hoist rides this group's setup line because the next
  // group's first line has no horizontal blank left -- see RowGroupCode.
  const groups = codes.map(({ group, row, code }, i) => [
    '',
    `; ${group.band} ${group.kind}: ${row.lines} line${row.lines === 1 ? '' : 's'}, ` +
      `frame ${row.firstLine}-${row.lastLine}` +
      `${group.template ? ` (${group.template})` : ''}`,
    `;   ${row.note}`,
    ...(i === belowLives ? belowHud(scene.background) : []),
    ...(i > 0 ? (clears[i] ?? []) : []),
    ...(i === firstLane ? [] : code.setup),
    ...(codes[i + 1]?.code.hoist ?? []),
    ...code.body,
  ]);
  const kernel = groups.flat();

  // Vertical blank positions every object no earlier band draws -- the first
  // band's, and any a later band introduces, such as rally's ball. The HMOVE
  // comb falls there on a line nothing draws. That is why `positionLines` is
  // charged here and `repositionLines` -- one line more -- at a visible
  // boundary. Layout made the list; it is not re-derived here.
  const vblankBindings = ir.vblank;
  const pointerBlocks = scene.scores.map((score) => {
    const [variable, pointer] = [scoreVariable(score), digitPointer(scene, score)];
    return score.lives && icon
      ? livesPointer(variable, pointer)
      : digitPointers([{ variable, pointer }], 'DigitFont');
  });

  const boundsFor = (actor: string) => actorBounds(game, ir, ledger, actor);
  const bindingFor = (actor: string) => objectFor(ir.bindings, actor);
  // A static build plays nothing, so it has no player and no tables.
  const channels = options.static ? [] : soundChannels(game);
  const starts = soundStarts(game);
  const play = ({ sound }: PlayRule): string[] => {
    const start = starts.get(sound);
    if (!start) throw new Error(`no sound "${sound}" got past \`refuseUnmatchedSounds\``);
    return lowerPlay(sound, start.at, start.entry);
  };
  const rules = options.static
    ? { blank: [], overscan: [] }
    : lowerRules(game, boundsFor, bindingFor, play);

  // A score's x is a constant. An actor's is the RAM byte its rules move, so
  // it is loaded from there: with `#x`, a ball placed here would be drawn at
  // its starting x forever while its byte moved, with a 262-line frame.
  //
  // `lead` spends no line of its own. It follows the last positioning call's
  // `sta HMOVE / rts`, on the line `vblankTail` ends, and `vblankHmoveLine`
  // reads that line back and refuses one that overruns. With a HUD `lead` is
  // a few stores; with no HUD it also carries COLUP0 and lane 0's pointers,
  // 24 cycles measured and 26 worst case beside the line's own 16 (lane
  // crossing phase C2, kernel-measurements.md "Lane crossing with no HUD").
  const setup = [
    ...emitTransition({
      moves: vblankBindings.map((binding) => ({
        object: binding.object,
        x: binding.holder.startsWith('score ')
          ? `#${holderX(binding.holder, scene)}`
          : `${binding.holder}_x`,
      })),
      visible: false,
    }),
    ...lead,
  ];

  // ONE playfield, because `COLUPF` is written once in one-time setup below.
  // Layout already gives each band its own playfield and decomposes them
  // independently, so a second one in another colour would draw in the first
  // one's -- balanced ledger, no diagnostic, wrong picture. Drawing it properly
  // needs a per-band COLUPF write, whose line cost nothing has measured, and
  // inventing that cost is the assumed zero the ledger exists to prevent.
  if (scene.playfields.length > 1) {
    const extra = scene.playfields[1];
    throw new P1Error([
      {
        code: 'E507',
        message:
          `this scene has ${scene.playfields.length} playfields, and the kernel writes ` +
          'COLUPF once for all of them',
        span: extra?.span ?? scene.playfields[0]?.span ?? NO_SPAN,
        hint:
          'every playfield in the scene would render in the colour of the first. One ' +
          'playfield per scene until a kernel measures what a per-band COLUPF write costs.',
      } satisfies Diagnostic,
    ]);
  }
  const playfield = scene.playfields[0];
  // The ball draws in the playfield's colour and its width sits beside the
  // playfield's mode in CTRLPF, so both come from whichever the scene has.
  // E509 has refused every scene in which a block and a playfield, or two
  // blocks, disagree, so the first block speaks for all of them.
  const block = scene.actors.find((a) => a.shape.kind === 'block');
  const ballWidth = block?.shape.kind === 'block' ? block.shape.width : null;
  const init = [
    ...emitInit(
      scene,
      playfield?.color ?? block?.color ?? 0,
      (playfield ? CTRLPF_MODE[playfield.mode] : 0) |
        (ballWidth === null ? 0 : ballSizeBits(ballWidth)),
      initialState(game),
    ),
    // Every lane pointer is on the art page, so its high byte never changes.
    ...(scene.lanes ? ['    lda #>LaneArt', '    sta lanePtr0Hi', '    sta lanePtr1Hi'] : []),
  ];

  // The lane kernel's routines and its art page, after the font: the page is
  // aligned, and its pointers are equates on it.
  const art = scene.lanes ? laneArt(game, ledger) : null;
  const laneData = art
    ? [
        '',
        ...laneLinesRoutine(),
        '',
        ...posLaneRoutine(),
        '',
        ...laneArtPage(art.tallest, art.regions),
        ...lanePointerEquates(game, art),
      ]
    : [];

  const ballBands = new Set(
    ledger.rows.filter((r) => r.kind === 'loop' && r.template === BALL_FIELD).map((r) => r.band),
  );
  const ballKernelSprites = new Set(
    scene.actors.flatMap((a) =>
      ballBands.has(a.band) && a.shape.kind === 'sprite' ? [a.shape.sprite] : [],
    ),
  );

  const data = [
    '',
    ...positioningRoutine(),
    '',
    ...emitTable(
      'DigitFont',
      DIGIT_FONT.flatMap((glyph) => [...glyph]),
      256,
    ),
    ...(icon ? livesTables(icon.rows) : []),
    '',
    '',
    ...game.sprites.flatMap((sprite) => [
      '',
      ...emitTable(spriteLabel(sprite.name), sprite.rows, 8),
    ]),
    // Only the sprites a ball-kernel band draws, because each copy costs a
    // page: tank-arena's ROM does not move.
    ...game.sprites
      .filter((sprite) => ballKernelSprites.has(sprite.name))
      .flatMap((sprite) => ['', ...paddedSpriteTable(paddedLabel(sprite.name), sprite.rows)]),
    ...laneData,
    // Last, where nothing aligned comes after them: they cost their own bytes and no more.
    ...(channels.length > 0 ? ['', ...soundTables(game.sounds.map(soundFrames))] : []),
  ];

  // Rule lines are MEASURED from the emitted text, not multiplied out from a
  // per-rule constant. The frame driver counts WSYNCs, and a fragment spends
  // ceil(cycles / 76) of them -- so `moveRules * 4` was right only while every
  // fragment happened to fit inside one line, and a collision rule with three
  // actions produced a 263-line frame the moment one did not.
  const positioning = positionLines(vblankBindings.length);
  const zeroPage = new Set(ram.slots.keys());

  // Each block of a blanked region starts on the line the one before it ended
  // on, and is given what has already run there: `closing`. Vertical blank opens
  // with the end of vertical sync, and overscan with the end of the picture.
  //
  // A lanes block's leftovers are undone first, on vertical blank's first
  // line, which the clean-up ends and is charged (decision 3).
  const cleanup = linedRules(
    scene.lanes ? laneCleanup(scene.background) : [],
    null,
    'vertical-blank',
    ram,
    vblankFirstLine(),
  );
  const blank = linedRules(
    rules.blank,
    runOut ? frozenBlank(game, '.again') : null,
    'vertical-blank',
    ram,
    cleanup.closing,
  );
  const hud = linedRules(
    hudSetup({
      icons: icon && lives ? scoreVariable(lives) : null,
      end: runOut ? { over: GAME_OVER, playing: scene.background, color: runOut.color } : null,
    }),
    null,
    'vertical-blank',
    ram,
    blank.closing,
  );
  const overscan = linedRules(
    runOut
      ? [...rules.overscan, ...runOutCheck(runOut, '.out', runOut.plays.flatMap(play))]
      : rules.overscan,
    runOut ? frozenOverscan() : null,
    'overscan',
    ram,
    beforeOverscanRules(kernel),
  );
  // After the gate and outside it, so a sound goes on when the rules have stopped, and a
  // frame costs the same line for each channel whatever is played.
  const player = linedRules(
    channels.flatMap((channel) => soundPlayer(channel, channelByte(channel))),
    null,
    'overscan',
    ram,
    overscan.closing,
  );
  const overscanLines = overscan.lines + player.lines;
  const blankRuleLines = blank.lines + hud.lines;

  // With no block before them the glyph pointers share the line the VSYNC write
  // is on, and with one they start on a fresh line.
  const glyphs = lineGlyphPointers(
    pointerBlocks,
    hud.closing,
    throughNextWsync([...setup, ...vblankTail(NTSC_VBLANK_LINES)]),
    zeroPage,
  );
  const setupLines = cleanup.lines + positioning + blankRuleLines + glyphs.lines;
  if (runOut) {
    holdToOneLine(
      "the picture's first line below the HUD",
      [...afterLastWsync(codes[0]?.code.body ?? []), ...groups.slice(belowLives).flat()],
      zeroPage,
    );
  }

  // Overscan's rules are NOT in this sum. They spend overscan's lines, and
  // charging their cycles against vertical blank reported a region's pressure
  // using another region's code.
  const budget = checkBudget(
    [...cleanup.worst, ...blank.worst, ...hud.worst, ...glyphs.code, ...lead],
    cleanup.lines + positioning,
    ram,
    blankRuleLines,
    glyphs.lines,
    {
      opening: blank.opening,
      hud: hud.lines,
      hops: options.static ? null : (game.hops?.actor ?? null),
    },
  );
  if (vblankBindings.length > 0) {
    vblankHmoveLine(lead, NTSC_VBLANK_LINES - setupLines, zeroPage);
  }

  if (overscanLines >= NTSC_OVERSCAN_LINES) {
    throw new P1Error([
      {
        code: 'E705',
        message:
          `the frame's collision rules ${channels.length > 0 ? 'and sounds ' : ''}need ` +
          `${overscanLines} scanlines and overscan ` +
          `is only ${NTSC_OVERSCAN_LINES}`,
        span: { file: '<budget>', offset: 0, length: 0, line: 1, column: 1 },
        hint:
          'collision rules run in overscan, because a latch read in vertical blank would ' +
          "report the PREVIOUS frame's contact. Each rule spends one line, and the first " +
          'spends one more when it does not fit beside the code that ends the picture. A ' +
          '`run out` rule spends one as well' +
          (channels.length > 0 ? ', and so does each channel that a sound uses.' : '.'),
      },
    ]);
  }
  holdToOneLine(
    "the line overscan's rules end on",
    [...player.closing, ...overscanEnd(NTSC_OVERSCAN_LINES - overscanLines)],
    zeroPage,
  );

  const source = emitFrame({
    registers: channels.length > 0 ? soundEquates() : [],
    ram: ramEquates(ram),
    init,
    setup: [...cleanup.code, ...blank.code, ...hud.code, ...glyphs.code, ...setup],
    setupLines,
    overscan: [...overscan.code, ...player.code],
    overscanLines,
    kernel,
    data,
  }).join('\n');

  const { rom, symbols } = assembleGame(`${source}\n`, game, options.static ?? false);
  if (rom.byteLength !== CARTRIDGE_BYTES) {
    throw new Error(
      `the assembled image is ${rom.byteLength} bytes, not ${CARTRIDGE_BYTES}: ` +
        'a 4 KiB cartridge is defined by its vectors sitting at $FFFC',
    );
  }
  checkBallKernelPlacement(ir, symbols, [...ballKernelSprites].map(paddedLabel));
  if (scene.lanes) {
    const misplaced = lanePlacementProblems(symbols);
    if (misplaced.length > 0)
      throw new Error(`the lane kernel is misplaced: ${misplaced.join('; ')}`);
  }

  return { rom, source: `${source}\n`, ledger, budget, overscanLines };
}

/**
 * The assembled game, or `E519` when it does not fit beside the cartridge's vectors.
 *
 * The size is the assembled program's own, never a sum made here: page alignment and
 * the two sizes of an operand both move it.
 */
function assembleGame(source: string, game: GameIr, still: boolean): AssembleResult {
  try {
    return assembleSource(source, `${game.title}.asm`);
  } catch (error) {
    if (!(error instanceof OverrunError)) throw error;
    throw new P1Error([tooBig(game, error, still)]);
  }
}

/**
 * `E519`, at the first sprite nothing draws: the one thing that can go without changing
 * the game. Exported for its test of a game that draws them all.
 */
export function tooBig(
  game: GameIr,
  { origin, end, limit }: OverrunError,
  still: boolean,
): Diagnostic {
  const drawn = drawnSprites(game.scene);
  const spare = game.sprites.filter((sprite) => !drawn.has(sprite.name));
  const over = end - limit;
  const less = waysToShrink(game, drawn, still);
  const names = spare.slice(0, 3).map((sprite) => `"${sprite.name}"`);
  const more = spare.length - names.length;
  const list = [names.join(', '), ...(more > 0 ? [`${more} more`] : [])].join(' and ');
  const bytes = spare.reduce((sum, sprite) => sum + sprite.rows.length, 0);
  return {
    code: 'E519',
    message:
      `the game is ${over} byte${over === 1 ? '' : 's'} too big for the cartridge: it takes ` +
      `${end - origin} bytes, and 4 KiB leaves ${limit - origin} beside the reset vectors`,
    span: spare[0]?.span ?? game.cartridgeSpan,
    hint:
      spare.length > 0
        ? `every sprite is put in the ROM, a byte for each row, and nothing draws ` +
          `sprite${spare.length === 1 ? '' : 's'} ${list} (${bytes} bytes): remove ` +
          `${spare.length === 1 ? 'it' : 'them'}. If that is not enough, ${less}`
        : `${less}. Some tables start on a 256-byte page, so the size can move by more or ` +
          'less than what you remove',
  };
}

/**
 * What can make this game smaller, for `E519`: only what it has. Beside a ball each sprite
 * has a table of 256 bytes whatever its height (`paddedSpriteTable`), and a byte a row
 * beside it, so there shortening comes last, and only for a tall sprite. A lanes game's art
 * is padded too.
 */
function waysToShrink(game: GameIr, drawn: ReadonlySet<string>, still: boolean): string {
  const { scene, everyFrame, collisions, touches, reaches, runOut, sounds } = game;
  const padded = scene.lanes !== null || scene.actors.some(({ shape }) => shape.kind === 'block');
  const tall = game.sprites.some(({ name, rows }) => drawn.has(name) && rows.length > 8);
  const rules =
    everyFrame.actions.length + collisions.length + touches.length + reaches.length > 0 ||
    runOut !== null;
  // One frame a sound is the least there is: with no more than that, none can be shortened.
  const shortens = framesOfSound(game) > sounds.length;
  const ways = [
    ...(drawn.size > 1 ? [`let ${scene.lanes ? 'the cars' : 'actors'} share a sprite`] : []),
    ...(scene.lanes ? ['use fewer lanes'] : []),
    ...(!scene.lanes && scene.bands.length > 1 ? ['use fewer bands'] : []),
    ...(rules && !still ? ['remove rules or actions'] : []),
    ...(shortens && !still ? ['shorten a sound, which takes 3 bytes a frame'] : []),
    ...(padded && !tall ? [] : ['shorten a sprite']),
  ];
  return ways.join(', or ') || 'shorten a sprite';
}

/** Every sprite the scene shows: an actor's, a lane's crosser or traffic, or a life's icon. */
function drawnSprites({ actors, lanes, scores }: SceneIr): ReadonlySet<string> {
  return new Set([
    ...actors.flatMap(({ shape }) => (shape.kind === 'sprite' ? [shape.sprite] : [])),
    ...(lanes ? lanes.lanes.flatMap((_, index) => laneSprites(lanes, index)) : []),
    ...scores.flatMap(({ lives }) => (lives?.icon ? [lives.icon] : [])),
  ]);
}

/**
 * Refuses a game too big for the cartridge, for `p1 check`, which writes no ROM.
 *
 * Only assembling it gives its size, so this is the whole build. What else the build
 * refuses is left to it: `p1 check` has never reported those (SPEC 13), and a game
 * with one of them has no size yet.
 */
export function checkRomSize(game: GameIr): void {
  try {
    build(game);
  } catch (error) {
    if (!(error instanceof P1Error)) throw error;
    if (error.diagnostics.some(({ code }) => code === 'E519')) throw error;
  }
}

/**
 * One actor's movement bounds, from ITS sprite and ITS band.
 *
 * Both halves were global until 2026-09-12. The sprite came from
 * `game.sprites[0]`, so an actor drawn from a taller one was clamped by a
 * shorter one's geometry and could be driven that many rows into the wall;
 * the band came from whichever ledger row carried the note 'the open field',
 * a human-readable string that the note changing would have quietly broken
 * and that no second band could ever match.
 *
 * The band is the ACTOR'S, not the rule's: E219 makes those the same thing.
 */
function actorBounds(
  game: GameIr,
  ir: LayoutIr,
  ledger: Ledger,
  actorName: string,
): MovementBounds {
  const { scene } = game;
  const actor = scene.actors.find((a) => a.name === actorName);
  if (!actor) throw new Error(`no actor named "${actorName}" to bound`);
  const shape = shapeOf(actor, game.sprites);
  const row = ledger.rows.find((r) => r.band === actor.band && r.kind === 'loop');
  if (!row) {
    throw new Error(
      `band "${actor.band}" draws actor "${actorName}" but has no loop row, so nothing ` +
        'knows which scanlines the actor may move between.',
    );
  }
  // No playfield, no wall: the bound is the screen's edge. The ball lands at
  // x + 2 and a player at x + 3, both measured against Stella.
  const walled = scene.playfields.some((p) => p.band === actor.band);
  const ball = objectFor(ir.bindings, actorName) === 'ball';
  // Both field kernels prime one line ahead, so their first loop line renders
  // the entry row's zeros and the first line they can draw an object on is
  // the one after. Read from the trace for each: at the yMax this gives, an
  // object draws all its rows, and one step higher loses its top row
  // (rally-field-emitted.test.ts for the ball kernel, tank-arena-rows.test.ts
  // for the tank kernel).
  //
  // The tank kernel was uncorrected until 2026-12-17: tank-arena's yMax was
  // 158, where a tank drew 7 rows of 8. It is 157 now.
  const firstDrawn = row.firstLine + 1;
  return movementBounds({
    wallPixels: walled ? PLAYFIELD_BIT_PIXELS : 0,
    positioningOffset: ball ? BALL_POSITIONING_OFFSET : POSITIONING_OFFSET,
    spriteWidth: shape.width,
    spriteHeight: shape.height,
    fieldFirstLine: firstDrawn,
    fieldLastLine: row.lastLine,
    counterOrigin: row.lastLine + 2,
  });
}

/**
 * E512: an object too tall for the ball kernel's padded table.
 *
 * The table holds an object's rows at index 0 and at 256 - H + 1 .. 255, and
 * `X - y` reaches up to the loop's line count. Past `height + lines > 256` the
 * subtraction lands on the object's own rows again, and it would draw a second
 * time further down the field. The emitter's guard throws on it; this raises it
 * as a diagnostic first, where `p1 check` sees it too.
 */
function ballKernelHeights(game: GameIr, ledger: Ledger): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  for (const row of ledger.rows) {
    if (row.kind !== 'loop' || row.template !== BALL_FIELD) continue;
    for (const actor of game.scene.actors.filter((a) => a.band === row.band)) {
      const { height } = shapeOf(actor, game.sprites);
      if (height + row.lines <= 256) continue;
      diagnostics.push({
        code: 'E512',
        message:
          `actor "${actor.name}" is ${height} lines tall in band "${row.band}", whose ` +
          `${row.lines}-line loop leaves room for ${256 - row.lines}`,
        span: actor.span,
        hint:
          'the ball kernel reads each object through a 256-entry table indexed by the line ' +
          'counter, so a taller one would be drawn twice. Make it shorter, or the band shorter.',
      });
    }
  }
  return diagnostics;
}

/**
 * E513: an actor placed where its field cannot draw all of it.
 *
 * The checker admits any y on the screen, 0 to 191, because which lines a band
 * draws is a layout fact it does not have. At a y above the band's range an
 * actor's top rows, or all of them, are never drawn, and below it its bottom
 * rows are not: tank-arena's tank0 at (40, 185) was not on the screen at all.
 * The range is the one its movement is clamped to, from the same function, so
 * an actor may start anywhere it could have moved to. E510 does this for x.
 */
function undrawableY(game: GameIr, ir: LayoutIr, ledger: Ledger): Diagnostic[] {
  return game.scene.actors.flatMap((actor): Diagnostic[] => {
    const loop = ledger.rows.find((r) => r.band === actor.band && r.kind === 'loop');
    const { height } = shapeOf(actor, game.sprites);
    // The loop's first line draws no object: see `actorBounds`, which throws
    // for an actor that fits nowhere, so that is answered first.
    const drawable = (loop?.lines ?? 0) - 1;
    if (height > drawable) {
      return [
        {
          code: 'E513',
          message:
            `actor "${actor.name}" is ${height} lines tall, and band "${actor.band}" draws ` +
            `actors on ${drawable} of its lines`,
          span: actor.span,
          hint: 'no y shows all of it. Make the band taller, or the actor shorter.',
        },
      ];
    }
    const { yMin, yMax } = actorBounds(game, ir, ledger, actor.name);
    if (actor.y >= yMin && actor.y <= yMax) return [];
    return [
      {
        code: 'E513',
        message:
          `actor "${actor.name}" is at y ${actor.y}, where band "${actor.band}" does not draw ` +
          'all of it',
        span: actor.span,
        hint:
          `use a y of ${yMin} to ${yMax}: the same bounds its movement is clamped to. ` +
          `A larger y is higher, so ${yMin} is the bottom of the band.`,
      },
    ];
  });
}

/** One 6502 page: the most the lane art may span (E517). */
const PAGE_BYTES = 256;

/**
 * E516 and E517, reported together: a lanes block the lane kernel would draw
 * wrong.
 *
 * E516: art not shorter than a lane it is drawn in. "The picture" centres art
 * with at least one blank row below it, so a lane of H lines holds at most
 * H - 1 rows. Only an AUTHORED height can fail here: the ledger refused shared
 * lanes too short for their art already (E515). One diagnostic per lane and
 * sprite, the crosser first, each at its lane.
 *
 * E517: art that does not fit on one page. Every `(ptr),y` read must stay on
 * its page or the lane loop is 20 cycles, and `LaneLines` counts Y down with
 * `bpl`, which no lane over 128 lines survives. `LaneBlank` and the crosser's
 * region are each at least the tallest lane, so one page check covers both.
 */
function lanesUndrawable(game: GameIr, ledger: Ledger): Diagnostic[] {
  const lanes = game.scene.lanes;
  if (!lanes) return [];
  const art = laneArt(game, ledger);
  const tooTall = lanes.lanes.flatMap((lane): Diagnostic[] => {
    const lines = art.heights[lane.index] ?? 0;
    return laneSprites(lanes, lane.index).flatMap((name): Diagnostic[] => {
      const rows = game.sprites.find((s) => s.name === name)?.height ?? 0;
      if (rows < lines) return [];
      const named = lane.name === null ? '' : ` ("${lane.name}")`;
      return [
        {
          code: 'E516',
          message:
            `sprite "${name}" is ${rows} rows, and lane ${lane.index}${named} is ${lines} lines; ` +
            'art must be shorter than its lane',
          span: lane.span,
          hint:
            'art is centred with at least one blank row below it, so a lane of H lines holds ' +
            'art of at most H - 1 rows',
        },
      ];
    });
  });
  const overPage: Diagnostic[] =
    art.bytes <= PAGE_BYTES
      ? []
      : [
          {
            code: 'E517',
            message:
              `lanes block "${lanes.name}" needs ${art.bytes} bytes of art, and one page holds ` +
              `${PAGE_BYTES}`,
            span: lanes.span,
            hint:
              `the page holds ${art.tallest} blank rows for the tallest lane, then each sprite ` +
              'padded to the tallest lane it is drawn in. Use more lanes, shorter ones, or fewer ' +
              'distinct traffic sprites.',
          },
        ];
  return [...tooTall, ...overPage];
}

/**
 * Every refusal that needs the layout and the ledger but no rule lowered.
 *
 * One function, called by `build` and by `p1 check`, so the two cannot differ
 * on what a game may ask for.
 */
export function checkLayout(game: GameIr, ir: LayoutIr, ledger: Ledger): void {
  const diagnostics = [
    ...ballKernelHeights(game, ledger),
    ...undrawableY(game, ir, ledger),
    ...lanesUndrawable(game, ledger),
    ...undrawableLives(game.scene),
    ...sharedLatches(game, ir),
  ];
  if (diagnostics.length > 0) throw new P1Error(diagnostics);
}

/**
 * Whether a loop from `start` whose branch is followed by `after` pays a
 * page-crossing cycle on its taken branch. The 6502 charges by the page of the
 * address AFTER the branch, so a loop whose last byte is $F0FF and whose
 * branch target is on page $F0 still crosses: `after` is $F100. Comparing the
 * last byte instead read that loop as safe, and it ran 75 cycles a line (PR
 * 16's review).
 */
export function crossesPage(start: number, after: number): boolean {
  return start >> 8 !== after >> 8;
}

/**
 * The placement the ball kernel's 74 cycles rest on, read back from the
 * assembled symbols.
 *
 * The emitter aligns both halves -- the padded tables to a page, the loop to a
 * block it fits in -- and this confirms the assembler put them there. It is
 * the only check that can: `cycleCost` charges every indexed read and branch
 * as crossing a page, 77 on this line, so no static bound distinguishes a loop
 * that crosses from one that does not. A taken `bne` pays by the address
 * AFTER it, so the loop's end label is that address, not its last byte.
 */
function checkBallKernelPlacement(
  ir: LayoutIr,
  symbols: ReadonlyMap<string, number>,
  tables: readonly string[],
): void {
  const at = (name: string) => {
    const address = symbols.get(name);
    if (address === undefined) throw new Error(`the assembled ROM has no label ${name}`);
    return address;
  };
  ir.rowGroups.forEach((group, index) => {
    if (group.kind !== 'loop' || group.template !== BALL_FIELD) return;
    const { loop, end } = ballLoopLabels(`.r${index}`);
    if (crossesPage(at(loop), at(end))) {
      throw new Error(
        `the ball kernel's loop runs $${at(loop).toString(16)}-$${at(end).toString(16)}, ` +
          'across a page: its branch would cost a cycle the line does not have',
      );
    }
  });
  for (const table of tables) {
    if ((at(table) & 0xff) !== 0) {
      throw new Error(
        `the padded table ${table} is at $${at(table).toString(16)}, not a page start`,
      );
    }
  }
}

/**
 * The static build, by name.
 *
 * Kept as its own function so a caller cannot get one by accident, and so
 * `static-build.test.ts` names what it is comparing against golden frame 0.
 */
export function buildStatic(game: GameIr): BuildResult {
  return build(game, { static: true });
}

/** One-time TIA state and the scene's starting positions. */
function emitInit(
  scene: SceneIr,
  colupf: number,
  ctrlpf: number,
  positions: readonly Store[],
): string[] {
  return [
    '; --- one-time setup ---',
    ...stores([['COLUBK', scene.background], ['COLUPF', colupf], ['CTRLPF', ctrlpf], ...positions]),
  ];
}
