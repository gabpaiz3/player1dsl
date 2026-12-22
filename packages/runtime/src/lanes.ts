import type { Spacing } from '@player1dsl/parser';
import { type EmitContext, hex, type RowGroupCode, stores } from './emit.ts';

/**
 * Lane crossing's lane kernel: the geometry its art page is laid out by.
 *
 * Held to examples/frog-crossing/reference/lanes.asm, whose header derives
 * each rule here. A lane of H lines is drawn by `LaneLines` with Y counting
 * down from H - 1 to 0, reading `(ptr),y`, and art is stored bottom row first.
 * So a lane's pointer is its art's label minus BELOW, the blank rows under the
 * art, and every Y from 0 to H - 1 reads a row or a padding zero.
 */

/**
 * The blank rows below art of `artHeight` rows centred in a lane of `height`
 * lines. An odd spare row goes BELOW (the design's "The picture"), so the
 * bottom row of every lane is blank: lanes.asm's `(SPARE + ODD_ROW) / 2`.
 */
export function laneBelow(height: number, artHeight: number): number {
  return Math.floor((height - artHeight + 1) / 2);
}

/**
 * One sprite's stretch of the art page: `below` zeros, its rows bottom row
 * first, then `above` zeros. `below` and `above` are the most any lane it is
 * drawn in needs, so every lane's pointer, plus that lane's largest Y, stays
 * inside it.
 */
export interface LaneArtRegion {
  readonly sprite: string;
  /** Top row first, as the sprite declares them. */
  readonly rows: readonly number[];
  readonly below: number;
  readonly above: number;
}

/**
 * Bytes the art page needs: `LaneBlank`, as many zeros as the tallest lane,
 * then each region's below, rows and above. One page holds it only if this is
 * 256 or less, so that no `(ptr),y` read crosses a page and the lane loop stays
 * at 19 cycles.
 */
export function laneArtBytes(tallest: number, regions: readonly LaneArtRegion[]): number {
  return regions.reduce((sum, r) => sum + r.below + r.rows.length + r.above, tallest);
}

/**
 * NUSIZ1 for a lane's traffic: the hardware's copies, so a lane of three cars
 * costs what a lane of one does (sprite-formation.asm). Three wide copies have
 * no mode, and the checker refuses them (E237); this throws rather than
 * drawing two.
 */
export function laneNusiz(copies: 1 | 2 | 3, spacing: Spacing | null): number {
  if (copies === 1) return 0;
  const modes: Readonly<Record<Spacing, readonly [number, number | null]>> = {
    close: [1, 3],
    medium: [2, 6],
    wide: [4, null],
  };
  const mode = modes[spacing ?? 'close'][copies - 2];
  if (mode === null || mode === undefined) {
    throw new Error(`no NUSIZ mode draws ${copies} ${spacing} copies`);
  }
  return mode;
}

/**
 * The lane loop: one lane of H lines, X its colour and Y = H - 1. 19 cycles of
 * horizontal-blank writes a line, then 5 of loop, so it returns on the lane's
 * last line with that line's writes done and time to spare on it. Sixteen
 * bytes, aligned to sixteen, so it cannot straddle a page.
 *
 * examples/frog-crossing/reference/lanes.asm's `LaneLines`, its pointers
 * renamed for the compiler's RAM: lanePtr0 is the crosser's art (GRP0) and
 * lanePtr1 the traffic's (GRP1). lanes.test.ts holds the two together.
 */
export function laneLinesRoutine(): string[] {
  return [
    '    align 16',
    'LaneLines subroutine',
    '.line',
    '    sta WSYNC               ;  3  ends the previous line',
    '    lda (lanePtr0),y        ;  5  never crosses: see the art page',
    '    sta GRP0                ;  3  cycle 8',
    '    lda (lanePtr1),y        ;  5',
    '    sta GRP1                ;  3  cycle 16',
    '    stx COLUBK              ;  3  cycle 19, every row edge to edge',
    '    dey                     ;  2',
    '    bpl .line               ;  3',
    '.done',
    '    rts',
  ];
}

/**
 * P1 at A, for ANY x from 0 to 159, in exactly two lines: lanes.asm's
 * `PosLaneX`, instruction for instruction, measured alone by
 * tests/fixtures/tia/lane-position.asm.
 *
 * Called on a lane's last line, which has spare time. X and Y are not
 * touched, so the caller preloads them with COLUP1 and NUSIZ1 for line 2's
 * blank. At x 150 to 159 the divide loop runs eleven times and RESP1 completes
 * on cycle 74, so the far path leaves the line-1 WSYNC out, and HMOVE is still
 * strobed on cycle 3 of line 2 (decision 4). HMCLR first, so the HMOVE moves
 * P1 alone: the crosser's P0, placed once, stays where it is.
 */
export function posLaneRoutine(): string[] {
  return [
    '    align 16',
    'PosLaneX subroutine',
    "    sta HMCLR               ; on the lane's last line, never an HMOVE line",
    '    cmp #150',
    '    bcs .far                ; chosen here, where there is time to choose',
    '    sta WSYNC               ; line 1',
    '    sec',
    '.divide',
    '    sbc #15',
    '    bcs .divide',
    '    eor #7',
    '    asl',
    '    asl',
    '    asl',
    '    asl',
    '    sta HMP1                ; 3',
    "    nop                     ; 2: RESP1 completes on PosObjectX's cycle",
    '    sta RESP1               ; 3',
    '    sta WSYNC               ; line 2',
    '    sta HMOVE               ; cycle 3',
    '    rts',
    '.far',
    '    sta WSYNC               ; line 1',
    '    sec',
    '.farDivide',
    '    sbc #15',
    '    bcs .farDivide          ; eleven passes for every x from 150 to 159',
    '    eor #7',
    '    asl',
    '    asl',
    '    asl',
    '    asl',
    '    sta HMP1',
    '    nop',
    '    sta RESP1               ; completes on cycle 74',
    '    nop                     ; cycles 75 and 76: the end of line 1',
    '    sta HMOVE               ; cycle 3 of line 2, with no WSYNC',
    '    rts',
  ];
}

/** A run of zeros, or nothing. */
const zeros = (count: number): string[] => (count > 0 ? [`    ds ${count}`] : []);

/**
 * The art page: `LaneBlank`, as many zeros as the tallest lane, for any lane
 * without the crosser or without traffic; then each region's zeros below, its
 * rows BOTTOM ROW FIRST (Y counts down), and its zeros above. Every pointer a
 * lane uses, plus that lane's largest Y, stays on this one page (E517 refused
 * any that would not), so no `(ptr),y` read crosses and LaneLines stays at 19
 * cycles. `lanePlacementProblems` confirms where the assembler put it.
 */
export function laneArtPage(tallest: number, regions: readonly LaneArtRegion[]): string[] {
  return [
    '    align 256',
    'LaneArt',
    'LaneBlank',
    ...zeros(tallest),
    ...regions.flatMap((region) => [
      ...zeros(region.below),
      `LaneArt_${region.sprite}`,
      ...[...region.rows].reverse().map((row) => `    .byte %${row.toString(2).padStart(8, '0')}`),
      ...zeros(region.above),
    ]),
    'LaneArtEnd',
  ];
}

/**
 * Vertical blank's first line, before anything else in setup: the lanes'
 * leftovers undone before the HUD, or before visible line 0 with none
 * (decision 3). The last lane left GRP0 and
 * GRP1 on its art, NUSIZ1 at its copies and COLUBK at its colour; the HUD is
 * drawn on the scene's background with one copy of each digit. Ends its line,
 * and is charged one.
 */
export function laneCleanup(background: number): string[] {
  return [
    "; the lanes' leftovers, undone before the HUD, or before visible line 0 with none",
    ...stores([
      ['GRP0', 0],
      ['GRP1', 0],
      ['NUSIZ1', 0],
      ['COLUBK', background],
    ]),
    '    sta WSYNC',
  ];
}

/** What a lane-kernel row group draws, from the scene and the ledger. */
export type LaneContent =
  | {
      /**
       * The lines before the first lane: after a HUD, the three where the
       * crosser is placed once; with no HUD, visible line 0, the crosser
       * having been placed in vertical blank.
       */
      readonly part: 'entry';
      readonly crosserColor: number;
      /** The crosser's x, a RAM byte. */
      readonly crosserX: string;
      /** False for a scene with no band of scores above the lanes (phase C2). */
      readonly hud: boolean;
    }
  | {
      /** The two lines before a lane with traffic, where its car is placed. */
      readonly part: 'boundary';
      readonly trafficColor: number;
      readonly nusiz: number;
      /** The car's x, a RAM byte. */
      readonly trafficX: string;
    }
  | {
      readonly part: 'lane';
      readonly index: number;
      readonly color: number;
      /** The crosser's lane, a RAM byte. */
      readonly crosserLane: string;
      /** The crosser's pointer in this lane, an equate on the art page. */
      readonly crosserArt: string;
      /** The traffic's pointer, or `LaneBlank` for a lane without traffic. */
      readonly trafficArt: string;
      /** The bottom lane, whose last line must be ended before overscan. */
      readonly last: boolean;
    };

function laneContent<P extends LaneContent['part']>(
  ctx: EmitContext,
  part: P,
): Extract<LaneContent, { part: P }> {
  const lane = ctx.content.lane;
  if (lane?.part !== part) {
    throw new Error(`a ${ctx.kind} row group needs its lane content, and was given none`);
  }
  return lane as Extract<LaneContent, { part: P }>;
}

/**
 * After a HUD, lanes.asm lines 391-397: the crosser's colour and position,
 * then black.
 *
 * With no HUD (lanes-no-hud.asm), the crosser is placed in vertical blank, and
 * this line draws nothing of its own: lane 0's `jsr LaneLines` opens with the
 * WSYNC that ends it. Its one job is COLUP0, set in `hoist`, which for the
 * first row group runs in vertical blank (the composer's `lead`), after the
 * crosser's placement.
 */
export function emitLaneEntry(ctx: EmitContext): RowGroupCode {
  const entry = laneContent(ctx, 'entry');
  if (!entry.hud) {
    return {
      hoist: [
        `    lda #${hex(entry.crosserColor)}`,
        '    sta COLUP0              ; P0 is only ever the crosser',
      ],
      setup: [],
      body: [],
    };
  }
  return {
    hoist: [],
    setup: [],
    body: [
      `    lda #${hex(entry.crosserColor)}`,
      '    sta COLUP0',
      `    lda ${entry.crosserX}`,
      '    ldx #0',
      '    jsr PosObjectX          ; the next line strobes RESP0, the one after HMOVE',
      '    lda #0',
      '    sta COLUBK              ; black: this line carries the HMOVE comb',
    ],
  };
}

/**
 * lanes.asm lines 414-421: the car placed on the lane above's last line and
 * the boundary's first, then line 2 black, with the car's colour and copies.
 */
export function emitLaneBoundary(ctx: EmitContext): RowGroupCode {
  const boundary = laneContent(ctx, 'boundary');
  return {
    hoist: [],
    setup: [],
    body: [
      `    ldx #${hex(boundary.trafficColor)}`,
      `    ldy #${hex(boundary.nusiz)}`,
      `    lda ${boundary.trafficX}`,
      '    jsr PosLaneX            ; line 1 strobes RESP1; line 2 strobes HMOVE',
      '    lda #0',
      '    sta COLUBK              ; boundary line 2: black, in blank',
      '    stx COLUP1',
      '    sty NUSIZ1',
    ],
  };
}

/**
 * One lane. Its pointers are set in `setup`, on the boundary's second line or,
 * for a lane without traffic, on the lane above's last line after LaneLines
 * returns (lanes.asm lines 422-432 and 480-490). The crosser's pointer is
 * LaneBlank unless it is in this lane. Then LaneLines draws the lane.
 */
export function emitLane(ctx: EmitContext): RowGroupCode {
  const lane = laneContent(ctx, 'lane');
  const skip = `${ctx.label}Frog`;
  return {
    hoist: [],
    setup: [
      `    lda #<${lane.trafficArt}`,
      '    sta lanePtr1',
      '    lda #<LaneBlank',
      `    ldy ${lane.crosserLane}`,
      `    cpy #${lane.index}`,
      `    bne ${skip}`,
      `    lda #<${lane.crosserArt}`,
      skip,
      '    sta lanePtr0',
    ],
    body: [
      `    ldx #${hex(lane.color)}`,
      `    ldy #${ctx.lines - 1}`,
      `    jsr LaneLines           ; ${ctx.lines} lines`,
      ...(lane.last
        ? ['    sta WSYNC               ; the last lane line ends: a loop exit leaves no blank']
        : []),
    ],
  };
}
