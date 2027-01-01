import { emitTable, hex, type Store, stores } from './emit.ts';
import { DIGIT_HEIGHT } from './font.ts';
import { laneNusiz } from './lanes.ts';

/**
 * Lives shown as icons, and the HUD's background when the game is over.
 *
 * One picture for each life left costs no kernel code: the console draws one,
 * two or three copies of an object by itself (NUSIZ1), 16 pixels apart, and the
 * glyph band draws whatever its pointer names. So a life is a value in a
 * register and a pointer, both set in vertical blank.
 */

/** The icon's rows, eight blank ones for no lives, and NUSIZ1 for each count. */
const ICON = 'LivesIcon';
const BLANK = 'LivesBlank';
const COPIES = 'LivesCopies';

/**
 * The icon's tables, to follow the digit font on its page.
 *
 * ON THE FONT'S PAGE, and that is load-bearing twice over: `(ptr),y` must not
 * cross a page inside the glyph band's horizontal blank, and `livesPointer`
 * writes one high byte for both tables. The font is 80 bytes from a page start,
 * so these end at 100.
 *
 * The glyph band reads eight rows whatever the icon's height, so a shorter icon
 * is followed by blank ones.
 */
export function livesTables(rows: readonly number[]): string[] {
  if (rows.length > DIGIT_HEIGHT) {
    throw new Error(`an icon of ${rows.length} rows: the glyph band draws ${DIGIT_HEIGHT}`);
  }
  const blank = Array.from({ length: DIGIT_HEIGHT }, () => 0);
  return [
    ...emitTable(ICON, [...rows, ...blank.slice(rows.length)], 8),
    ...emitTable(BLANK, blank, 8),
    ...emitTable(COPIES, [0, laneNusiz(1, null), laneNusiz(2, 'close'), laneNusiz(3, 'close')], 8),
  ];
}

/** Resolve the lives to the icon's rows, or to blank ones at 0. A digit's `digitPointers`. */
export function livesPointer(variable: string, pointer: string): string[] {
  return [
    `    lda #<${ICON}`,
    `    ldx ${variable}`,
    '    bne .livesShown',
    `    lda #<${BLANK}            ; no lives left: nothing to draw`,
    '.livesShown',
    `    sta ${pointer}`,
    `    lda #>${ICON}            ; both tables are on the font's page`,
    `    sta ${pointer}+1`,
  ];
}

export interface HudSetup {
  /** The byte that counts the lives, if they are drawn as icons. */
  readonly icons: string | null;
  /** The byte that is not 0 while the game is over, and the two backgrounds. */
  readonly end: { readonly over: string; readonly playing: number; readonly color: number } | null;
}

/**
 * The HUD's own line of vertical blank: how many icons, and the background.
 *
 * AFTER the rules, never in the lanes' clean-up: the frame that restarts a game
 * stores its lives and ends the game over in those rules, and set earlier this
 * drew that frame with the lives and the colour of the game before (MEASURED by
 * the plan's review: one frog on a red bar). Ends its line, which the caller
 * charges. Nothing at all for a game that needs neither.
 */
export function hudSetup({ icons, end }: HudSetup): string[] {
  if (!icons && !end) return [];
  return [
    "; the HUD's set-up, from the state the rules left",
    ...(icons
      ? [`    ldx ${icons}`, `    lda ${COPIES},x`, '    sta NUSIZ1              ; one copy a life']
      : []),
    ...(end
      ? [
          `    lda #${hex(end.playing)}`,
          `    ldx ${end.over}`,
          '    beq .hudPlaying',
          `    lda #${hex(end.color)}                ; the game is over`,
          '.hudPlaying',
          '    sta COLUBK',
        ]
      : []),
    '    sta WSYNC',
  ];
}

/**
 * The scene's background, put back at the start of the first line below the HUD.
 * Five cycles, in horizontal blank: at most after the two GRP clears that end a
 * glyph band, so it lands by clock 36 of 68.
 */
export function belowHud(background: number): string[] {
  const restore: Store[] = [['COLUBK', background]];
  return ["; below the HUD, the scene's own background again", ...stores(restore)];
}
