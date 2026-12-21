/**
 * Kernel templates as assembly.
 *
 * Every fragment here spends exactly the scanlines the LEDGER assigned it. The
 * line count arrives in `EmitContext` and is never recomputed: two places
 * computing the same number is two places to disagree, and the ledger is the
 * gate, so the emitter must be the side that obeys.
 *
 * The emitter also writes only the registers its catalog entry DECLARES.
 * `emit.test.ts` holds it to that, which is what keeps the catalog from being a
 * decorative table -- `timing-agreement.test.ts` checks fiction if the code
 * behind an entry writes something the entry never mentions.
 */

import type { ObjectBinding, RowGroupKind, TemplateEntry, TiaObject } from './catalog.ts';
import { registerMnemonic } from './registers.ts';

/** A value written to a TIA register or a RAM symbol, by name. */
export type Store = readonly [target: string, value: number];

/** One movable object drawn by a row group. */
export interface ObjectDraw {
  readonly object: TiaObject;
  readonly color: number;
  /**
   * Label of the graphics table this object's rows are read from. Absent for
   * the ball, which has no graphics: it is on or off for `height` lines.
   */
  readonly table?: string;
  /** Rows in that table. */
  readonly height: number;
  /** Zero-page symbol holding the object's top line, in loop-counter terms. */
  readonly y?: string;
  /** Zero-page symbol holding the next line's graphics byte. */
  readonly gfx?: string;
}

export interface RowGroupContent {
  /** PF0/PF1/PF2 across the lines this group renders. */
  readonly playfield: readonly [number, number, number];
  /** The objects this group draws, in binding order. */
  readonly objects: readonly ObjectDraw[];
  /** Blank lines above the first rendered glyph row. Glyph groups only. */
  readonly leading?: number;
  /** Zero-page symbol the field loop parks its counter in. Loop groups only. */
  readonly scratch?: string;
}

export interface EmitContext {
  /** The row group's kind, from the layout IR. */
  readonly kind: RowGroupKind;
  /** Line count for this row group, from the ledger. Never recomputed here. */
  readonly lines: number;
  /** Object bindings for this band, from the layout IR. */
  readonly bindings: readonly ObjectBinding[];
  /** What this row group draws. */
  readonly content: RowGroupContent;
  /** Prefix for this group's local labels, unique within the frame. */
  readonly label: string;
  /** One line of provenance, written above the fragment. */
  readonly note: string;
}

/**
 * A row group's code, in three parts.
 *
 * `hoist` is the part that does NOT belong on this group's own lines. It is
 * emitted onto the PREVIOUS group's setup line, and it exists because of a
 * measured hblank budget rather than a preference: this band's entry line
 * already spends its whole horizontal blank on PF0 (read at pixel 0), PF1 (16),
 * PF2 (48) and the two GRP clears -- the golden shows GRP0 landing at pixel 1,
 * which is already past the end of blank. Colour writes added there would land
 * around pixel 31. They happen to be safe only because that line clears GRP to
 * $00 by construction, so nothing reads COLUPx on it -- a write whose timing
 * nothing in the model constrains, one scene edit away from mattering. The
 * previous group's setup line has blank to spare, so they go there.
 *
 * The composer emits, for each group i: `setup[i]`, `hoist[i+1]`, `body[i]`. The
 * first group's hoist has no group before it and goes in vertical blank.
 */
export interface RowGroupCode {
  readonly hoist: readonly string[];
  readonly setup: readonly string[];
  readonly body: readonly string[];
}

function hex(value: number): string {
  return `$${value.toString(16).padStart(2, '0').toUpperCase()}`;
}

/**
 * `lda #v` then a run of `sta`, reloading only when the value changes.
 *
 * Not a cosmetic saving. The reference reaches COLUP1 on the first visible line
 * at colour clock 66, two cycles inside a 68-clock horizontal blank; a
 * reload before every store spends six more cycles and puts that write in the
 * visible region.
 */
export function stores(pairs: readonly Store[]): string[] {
  const out: string[] = [];
  let loaded: number | null = null;
  for (const [target, value] of pairs) {
    if (loaded !== value) {
      out.push(`    lda #${hex(value)}`);
      loaded = value;
    }
    out.push(`    sta ${target}`);
  }
  return out;
}

/** A counted `sta WSYNC` loop, or nothing at all when the count is zero. */
function wsyncLoop(count: number, label: string): string[] {
  if (count < 0) throw new Error(`a row group cannot spend ${count} scanlines`);
  if (count === 0) return [];
  if (count === 1) return ['    sta WSYNC'];
  return [`    ldx #${count}`, label, '    sta WSYNC', '    dex', `    bne ${label}`];
}

/** The playfield stores for a row group, in deadline order: PF0, PF1, PF2. */
function playfieldStores(content: RowGroupContent): Store[] {
  const [pf0, pf1, pf2] = content.playfield;
  return [
    ['PF0', pf0],
    ['PF1', pf1],
    ['PF2', pf2],
  ];
}

/** `GRP0`/`GRP1` for the nth bound object. */
function grp(index: number): string {
  return registerMnemonic(index === 0 ? 0x1b : 0x1c);
}

function colup(index: number): string {
  return registerMnemonic(index === 0 ? 0x06 : 0x07);
}

/**
 * A glyph band: N blank lines, one indexed row per line, then a clear.
 *
 * The trailing `sta WSYNC` before the GRP clears is load-bearing and MEASURED.
 * The row loop falls through with no horizontal blank left, so clearing GRP
 * there lands at pixel 13 and pixel 22 -- blanking both players before the beam
 * reaches the digit columns. Symptom without it: row 7 of both digits missing.
 */
function emitGlyphs(ctx: EmitContext): RowGroupCode {
  const { content, label, lines } = ctx;
  const objects = content.objects;
  const height = objects[0]?.height ?? 0;
  const leading = content.leading ?? 0;
  const trailing = lines - leading - height - 1;

  if (trailing < 0) {
    throw new Error(
      `a ${lines}-line glyph band cannot hold ${leading} blank lines, ${height} glyph ` +
        'rows and the clear line that follows them',
    );
  }
  if (objects.some((object) => object.height !== height)) {
    throw new Error('a glyph band draws one row per line, so every glyph must be equally tall');
  }

  // `lda (ptr),y` rather than `lda table,y`: the glyph a CHANGING score points
  // at is not known until vertical blank, so the band reaches through a pointer
  // that `digitPointers` rebuilds each frame. It costs one cycle more per
  // object per line, which is why emit.test.ts asserts the GRP writes still
  // land inside horizontal blank rather than assuming the band still fits.
  const rows = objects.flatMap((object, i) => {
    if (!object.table) throw new Error(`glyph ${i} has no pointer to read its rows through`);
    return [`    lda (${object.table}),y`, `    sta ${grp(i)}`];
  });

  return {
    hoist: [],
    setup: stores([
      ...playfieldStores(content),
      ...objects.map((object, i): Store => [colup(i), object.color]),
    ]),
    body: [
      ...wsyncLoop(leading, `${label}Top`),
      '    ldy #0',
      `${label}Row`,
      '    sta WSYNC',
      ...rows,
      '    iny',
      `    cpy #${height}`,
      `    bne ${label}Row`,
      '    sta WSYNC               ; the row loop leaves no blank; clear on a fresh line',
      ...stores(objects.map((_, i): Store => [grp(i), 0])),
      ...wsyncLoop(trailing, `${label}Bottom`),
    ],
  };
}

/** A run of identical lines: write the playfield once, then spend the lines. */
function emitRun(ctx: EmitContext): RowGroupCode {
  return {
    hoist: [],
    setup: stores(playfieldStores(ctx.content)),
    body: wsyncLoop(ctx.lines, `${ctx.label}Line`),
  };
}

/**
 * The field loop's entry line: the setup its first rendered line depends on.
 *
 * Spends no WSYNC of its own. The line exists because the loop's per-line
 * writes follow its WSYNC, so the line this setup runs on renders the previous
 * region -- which is exactly what `cost.entryLines` measures, and why the
 * ledger charges it separately from the loop.
 */
function emitEntry(ctx: EmitContext): RowGroupCode {
  const { content } = ctx;
  return {
    hoist: stores(content.objects.map((object, i): Store => [colup(i), object.color])),
    setup: [],
    // Order matters and is MEASURED. The scratch bytes go before the GRP
    // clears so the two GRP writes land where the golden records them, at
    // pixels 1 and 10. Interleaving them costs GRP0 nothing visible today and
    // moves it, which is the sort of drift a golden exists to notice.
    body: stores([
      ...playfieldStores(content),
      ...content.objects.flatMap((object): Store[] => (object.gfx ? [[object.gfx, 0]] : [])),
      ...content.objects.map((_, i): Store => [grp(i), 0]),
    ]),
  };
}

/**
 * The open field: one line per iteration, graphics computed a line ahead.
 *
 * Computing ahead is what keeps both GRP writes inside horizontal blank. Doing
 * it inline pushes the second write into the visible region and tears whichever
 * sprite sits left of the beam. The cost is the entry line above, and the
 * consequence recorded in the reference: a sprite whose top row is computed at
 * counter N appears on line N-1.
 *
 * The trailing `sta WSYNC` is the loop's exit, not an extra line -- it ends the
 * loop's LAST rendered line, which is why `cost.exitLines` is 0. Without it the
 * region-change writes below land in the visible part of that line: measured as
 * a 16-pixel white sliver at the bottom right.
 */
function emitLoop(ctx: EmitContext): RowGroupCode {
  const { content, label, lines } = ctx;
  const scratch = content.scratch;
  if (!scratch) throw new Error('a field loop needs a zero-page symbol to park its counter in');

  const perObject = content.objects.flatMap((object, i): string[] => {
    const { gfx, y, table, height } = object;
    if (!gfx || !y || !table) {
      throw new Error(
        `object ${object.object} is drawn by a scanning loop but has no gfx, y or table`,
      );
    }
    const blank = `${label}Blank${i}`;
    const store = `${label}Store${i}`;
    return [
      `    lda ${y}`,
      '    sec',
      `    sbc ${scratch}`,
      `    cmp #${height}          ; unsigned: an underflow lands well above ${height}`,
      `    bcs ${blank}`,
      '    tay',
      `    lda ${table},y`,
      `    jmp ${store}`,
      blank,
      '    lda #0',
      store,
      `    sta ${gfx}`,
    ];
  });

  return {
    hoist: [],
    setup: [],
    body: [
      `    ldx #${lines}`,
      `${label}Line`,
      '    sta WSYNC',
      ...content.objects.flatMap((object, i): string[] =>
        object.gfx ? [`    lda ${object.gfx}`, `    sta ${grp(i)}`] : [],
      ),
      `    stx ${scratch}`,
      ...perObject,
      '    dex',
      `    bne ${label}Line`,
      '    sta WSYNC               ; ends the last rendered line; the exit costs none',
      ...stores(content.objects.map((_, i): Store => [grp(i), 0])),
    ],
  };
}

/** The register an object is drawn through on the ball kernel's lines. */
const DRAW_REGISTER: Readonly<Partial<Record<TiaObject, string>>> = {
  p0: 'GRP0',
  p1: 'GRP1',
  ball: 'ENABL',
};

const DRAW_COLOUR: Readonly<Partial<Record<TiaObject, string>>> = {
  p0: 'COLUP0',
  p1: 'COLUP1',
};

/**
 * The ball kernel's objects in drawing order -- P0, P1, the ball -- whatever
 * order the band declares them in. That is the reference's order, and it puts
 * ENABL, the latest of the three hblank writes, last.
 */
function ballKernelObjects(content: RowGroupContent): ObjectDraw[] {
  const objects = [...content.objects].sort(
    (a, b) => OBJECT_INDEX[a.object] - OBJECT_INDEX[b.object],
  );
  for (const object of objects) {
    if (!DRAW_REGISTER[object.object]) {
      throw new Error(`the ball kernel draws P0, P1 and the ball, not ${object.object}`);
    }
    if (!object.gfx || !object.y) {
      throw new Error(`object ${object.object} is drawn by the ball kernel but has no gfx or y`);
    }
  }
  return objects;
}

function drawRegister(object: ObjectDraw): string {
  const register = DRAW_REGISTER[object.object];
  if (!register) throw new Error(`no register draws ${object.object} on a kernel line`);
  return register;
}

function gfxOf(object: ObjectDraw): string {
  if (!object.gfx) throw new Error(`object ${object.object} has no byte computed a line ahead`);
  return object.gfx;
}

/**
 * The ball kernel's entry row: the bytes the loop's first pass writes, primed
 * as 0, and the three drawing registers cleared.
 *
 * The reference's entry row, examples/rally/reference/field.asm, write for
 * write. Nothing on this line renders: the loop's first pass writes these
 * zeros on the line after it, which is the measured entry line.
 */
function emitBallEntry(ctx: EmitContext): RowGroupCode {
  const objects = ballKernelObjects(ctx.content);
  return {
    hoist: stores(
      objects.flatMap((object): Store[] => {
        const colour = DRAW_COLOUR[object.object];
        return colour ? [[colour, object.color]] : [];
      }),
    ),
    setup: [],
    body: stores([
      ...objects.map((object): Store => [gfxOf(object), 0]),
      ...objects.map((object): Store => [drawRegister(object), 0]),
    ]),
  };
}

/**
 * The block the ball kernel's loop is aligned to. The loop is 49 bytes with
 * two players and the ball, so a block this size always holds it whole.
 */
export const BALL_LOOP_ALIGN = 64;

/**
 * A ball-kernel loop's labels: its first instruction, and the address after
 * its branch. GLOBAL, so `build.ts` can read both back from the assembler's
 * symbols and check the page; a taken branch pays by the address after it.
 */
export function ballLoopLabels(label: string): { readonly loop: string; readonly end: string } {
  const name = `Field${label.replace(/[^A-Za-z0-9]/g, '')}`;
  return { loop: name, end: `${name}End` };
}

/**
 * Rally's field loop: two players and the ball, one line per pass.
 *
 * The reference's loop, instruction for instruction: shape (a), measured on
 * 2026-12-17, with y top-referenced. The row group's y is the counter at the
 * object's top row, as in the tank kernel.
 *
 *   - Three hblank writes first, from bytes computed on the previous line.
 *   - Each player: `X - y` indexes a 256-byte, page-aligned, zero-padded table,
 *     whose index 0 is the top row and whose rows 1.. sit at 255 downward
 *     (`paddedSpriteTable`). Whatever the subtraction wraps to, the table
 *     answers, so there is no range test: 16 cycles for any art.
 *   - The ball: `X - y - 1 >= 256 - H` sets carry inside the ball, and
 *     `lda #0 / adc #1` turns it into $02 (ENABL reads D1) or $01.
 *
 * Its cycle count holds ONLY by placement, and the emitter guarantees both
 * halves. Every table is page-aligned (`paddedSpriteTable`). The loop is
 * reached by a `jmp` over an `align`, so it never spans a page. The `jmp` runs
 * on the entry line, which has the cycles. The padding is $00, which is BRK,
 * so no code may run into it. `build.ts` reads the assembled labels back and
 * refuses a loop whose taken branch crosses a page, because no static bound
 * sees it: `cycleCost` charges this line 77.
 *
 * Every operand is zero page. One absolute operand costs a cycle of the two
 * this line has free.
 */
function emitBallLoop(ctx: EmitContext): RowGroupCode {
  const { lines } = ctx;
  const objects = ballKernelObjects(ctx.content);
  const { loop, end } = ballLoopLabels(ctx.label);

  // Rows 1..H-1 sit at 256 - H + 1 .. 255. A counter minus y can reach
  // `lines`, and must land on the zeros between, or the object reappears
  // `256 - lines` rows away from itself.
  for (const object of objects) {
    if (object.height + lines > 256) {
      throw new Error(
        `a ${object.height}-line ${object.object} in a ${lines}-line ball-kernel loop wraps ` +
          'the 256-entry table back onto its own rows',
      );
    }
  }

  const compute = objects.flatMap((object): string[] => {
    if (object.object === 'ball') {
      return [
        '    txa',
        '    clc                     ; X - y - 1: carry set only inside the ball',
        `    sbc ${object.y}`,
        `    cmp #${256 - object.height}`,
        '    lda #0',
        '    adc #1                  ; $02 inside (ENABL reads D1), $01 outside',
        `    sta ${gfxOf(object)}`,
      ];
    }
    if (!object.table) throw new Error(`player ${object.object} has no table to read rows from`);
    return [
      '    txa',
      '    sec',
      `    sbc ${object.y}`,
      '    tay',
      `    lda ${object.table},y       ; page-aligned and zero-padded: no range test`,
      `    sta ${gfxOf(object)}`,
    ];
  });

  return {
    hoist: [],
    setup: [],
    body: [
      `    ldx #${lines}`,
      `    jmp ${loop}               ; over the alignment, which is $00 (BRK)`,
      `    align ${BALL_LOOP_ALIGN}`,
      loop,
      '    sta WSYNC',
      ...objects.flatMap((object) => [
        `    lda ${gfxOf(object)}`,
        `    sta ${drawRegister(object)}`,
      ]),
      ...compute,
      '    dex',
      `    bne ${loop}`,
      end,
      '    sta WSYNC               ; ends the last rendered line; the exit costs none',
      ...stores(objects.map((object): Store => [drawRegister(object), 0])),
    ],
  };
}

/**
 * A sprite's rows as the ball kernel reads them: 256 bytes, the top row at
 * index 0, rows 1..H-1 at 255 down to 256 - H + 1, and zeros between.
 *
 * `X - y` is 0 on the top row's counter and wraps to 255, 254, ... below it,
 * so the table answers every index with a row or with 0. Page-aligned, so
 * `lda table,y` is four cycles for every y. 256 bytes per distinct sprite is
 * the shape's price (docs/kernel-measurements.md).
 */
export function paddedSpriteTable(label: string, rows: readonly number[]): string[] {
  const [top, ...rest] = rows;
  if (top === undefined) throw new Error(`sprite table ${label} has no rows`);
  const byte = (b: number) => `    .byte $${b.toString(16).padStart(2, '0').toUpperCase()}`;
  return [
    '    align 256',
    label,
    byte(top),
    `    ds ${256 - rows.length}`,
    ...[...rest].reverse().map(byte),
  ];
}

/**
 * Which code draws each catalog entry, BY ID.
 *
 * The selector's whole job is choosing a template id, and until 2026-09-12 that
 * id reached `emitRowGroup` and was used only inside an error message: the
 * dispatch was on `ctx.kind`. Three entries hid it, because each kind had
 * exactly one entry -- so switching on the kind and switching on the id were
 * the same function, and the catalog's central claim that the entry decides the
 * code was true by coincidence.
 *
 * A second `loop` kernel broke the coincidence: rally's ball field,
 * `two-sprite-ball-field`. Dispatched on the kind, it would have been drawn by
 * `emitLoop` -- the tank kernel -- with a ledger, a budget and a frame length
 * that all agree with a kernel it is not running.
 *
 * An entry maps to SEVERAL kinds, because one field kernel draws both the
 * priming line and the loop that follows it. Adding an entry means adding a row
 * here, and forgetting to is a build that fails by name rather than a ROM that
 * draws the wrong thing.
 */
const EMITTERS: Readonly<
  Record<string, Partial<Record<RowGroupKind, (ctx: EmitContext) => RowGroupCode>>>
> = {
  'two-sprite-static-field': { entry: emitEntry, loop: emitLoop },
  'two-sprite-ball-field': { entry: emitBallEntry, loop: emitBallLoop },
  'solid-run': { run: emitRun },
  'bcd-score-band': { glyphs: emitGlyphs },
  'lane-kernel': {
    'lane-entry': laneKernelPending,
    'lane-boundary': laneKernelPending,
    lane: laneKernelPending,
  },
};

/**
 * Lane crossing's phase C lays lanes out (Task 3) before it emits them
 * (Task 4). `build()` refuses a lanes block with E515 before any row group is
 * emitted, so nothing reaches this; it throws rather than drawing nothing.
 */
function laneKernelPending(ctx: EmitContext): RowGroupCode {
  throw new Error(`the lane kernel's ${ctx.kind} code is not written yet`);
}

export function emitRowGroup(entry: TemplateEntry, ctx: EmitContext): RowGroupCode {
  const byKind = EMITTERS[entry.id];
  if (!byKind) {
    throw new Error(
      `no emitter draws template "${entry.id}". The selector may choose it and the ledger ` +
        'may charge for it, but nothing here renders it -- add it to EMITTERS.',
    );
  }

  const emit = byKind[ctx.kind];
  if (!emit) {
    throw new Error(
      `template "${entry.id}" does not draw a "${ctx.kind}" row group; it draws ` +
        `${Object.keys(byKind).join(' and ')}. Transitions are compiler-derived and ` +
        'emitted by emitTransition.',
    );
  }
  return emit(ctx);
}

/** The TIA object index PosObjectX takes: 0 = P0, 1 = P1, 2..4 = M0, M1, ball. */
const OBJECT_INDEX: Readonly<Record<TiaObject, number>> = {
  p0: 0,
  p1: 1,
  m0: 2,
  m1: 3,
  ball: 4,
};

export interface TransitionContext {
  /** The objects to reposition, with the zero-page symbol holding each x. */
  readonly moves: readonly { readonly object: TiaObject; readonly x: string }[];
  /**
   * True when this boundary is inside the visible region.
   *
   * A visible boundary pays one extra line to absorb the HMOVE comb, which
   * cannot be suppressed and can only be placed. In vertical blank nothing is
   * drawn, so the comb costs nothing and the line is not spent. That is the
   * difference between `repositionLines` and `positionLines`.
   */
  readonly visible: boolean;
}

/** Reposition movable objects at a band boundary, or in vertical blank. */
export function emitTransition(ctx: TransitionContext): string[] {
  const calls = ctx.moves.flatMap(({ object, x }, i) => [
    // Not on the line the previous call's HMOVE was strobed on. Back to back,
    // this call's HMCLR lands 57 colour clocks after that HMOVE when x is an
    // immediate (a score's), 60 when it is a zero-page load (an actor's, at a
    // band transition), and Stella displaced the
    // previous object by 22 or 23 pixels. `positionLines` charges for this line.
    ...(i > 0 ? ['    sta WSYNC               ; keep HMCLR off the HMOVE line'] : []),
    `    lda ${x}`,
    `    ldx #${OBJECT_INDEX[object]}          ; ${object}`,
    '    jsr PosObjectX',
  ]);
  if (!ctx.visible) return calls;
  return [
    ...calls,
    '    sta WSYNC               ; absorb the HMOVE comb on a line still drawn black',
  ];
}

/**
 * The positioning routine, shared with the reference kernel.
 *
 * Two scanlines per call. `positionLines` charges those plus the one line
 * `emitTransition` puts BETWEEN consecutive calls -- `3n - 1` for n -- because
 * back to back the next call strobed HMCLR on this call's HMOVE line and Stella
 * displaced the object this call placed.
 *
 * The loop body is 5 CPU cycles = 15 colour clocks, which is the only reason 15
 * appears here; the hardware granularity is 3 colour clocks. HMPx then trims by
 * -8..+7 and HMOVE applies it.
 *
 * HMP0+x covers $20-$24 and RESP0+x covers $10-$14, so one routine serves all
 * five movable objects.
 *
 * The leading HMCLR is load-bearing and was MEASURED into existence. One HMOVE
 * strobe moves every object whose HMxx is set, not just the object this call
 * positioned -- so without it, calling this routine once per object left each
 * earlier object's fine adjustment in place to be applied a second time by the
 * next call's HMOVE. Stella confirmed the displacement against our emulator on
 * a fixture pair; see docs/kernel-measurements.md, "One HMOVE moves every
 * object".
 *
 * It sits BEFORE the WSYNC on purpose. Every cycle after that WSYNC moves the
 * beam the divide loop is counting against, so an instruction added there would
 * shift every object nine pixels right. Before it, the WSYNC absorbs the cost.
 */
export function positioningRoutine(): string[] {
  return [
    // Sixteen-byte alignment keeps `.divide` and the instruction after its
    // `bcs` on one page. A taken branch across a page costs a cycle more, and
    // per iteration that is three pixels: a routine landing 247-250 bytes into
    // a page put every object 3 pixels right per divide step. Where it lands is
    // a function of how much code each game emits ahead of it, so it is fixed
    // here rather than hoped for. Costs at most 15 bytes.
    '    align 16',
    'PosObjectX subroutine',
    '    sta HMCLR               ; only THIS object may move when HMOVE strobes',
    '    sta WSYNC               ; line 1: begin from a known beam position',
    '    sec',
    '.divide',
    '    sbc #15                 ; each iteration advances the beam 15 colour clocks',
    '    bcs .divide',
    '    eor #7                  ; remainder -> fine-adjust nibble',
    '    asl',
    '    asl',
    '    asl',
    '    asl',
    '    sta HMP0,x              ; fine adjustment',
    '    sta RESP0,x             ; coarse: strobe at the current beam position',
    '    sta WSYNC               ; line 2',
    '    sta HMOVE               ; must be strobed in blank; costs the left 8 pixels',
    '    rts',
  ];
}

/** One score's glyph pointer: which variable holds the digit, where it lands. */
export interface DigitPointer {
  readonly variable: string;
  /** Two-byte zero-page symbol. `pointer+1` is the high byte. */
  readonly pointer: string;
}

/**
 * Resolve each score digit to a font pointer, in vertical blank.
 *
 * A static build baked `Glyph = Font + digit * 8` at assembly time. A digit
 * that CHANGES cannot, so the glyph band reads `lda (ptr),y` and this rebuilds
 * `ptr` each frame.
 *
 * Three shifts because a glyph is eight bytes; two would index the wrong glyph
 * and the HUD would draw a slice of its neighbour. The `adc #0` on the high
 * byte is what keeps a font that crosses a page boundary resolving.
 */
export function digitPointers(pointers: readonly DigitPointer[], font: string): string[] {
  return pointers.flatMap((entry) => [
    `    lda ${entry.variable}`,
    '    asl',
    '    asl',
    '    asl                     ; digit * 8 bytes per glyph',
    '    clc',
    `    adc #<${font}`,
    `    sta ${entry.pointer}`,
    `    lda #>${font}`,
    '    adc #0                  ; carry, so a font across a page still resolves',
    `    sta ${entry.pointer}+1`,
  ]);
}

/**
 * A byte table, as assembly.
 *
 * `align` is not decoration. An indexed load that crosses a page boundary
 * costs an extra cycle, and a kernel whose per-line cost depends on where the
 * assembler happened to place a table has a timing nobody can reason about.
 * Aligning makes `lda Table,y` a fixed four cycles.
 */
export function emitTable(label: string, rows: readonly number[], align: number): string[] {
  return [
    `    align ${align}`,
    label,
    ...rows.map((byte) => `    .byte $${byte.toString(16).padStart(2, '0').toUpperCase()}`),
  ];
}
