/**
 * The frame driver: one NTSC frame, forever.
 *
 * Counted WSYNCs, not the RIOT timer. `tests/fixtures/timing/wsync-only.asm` is
 * the ROM Stella validated at 262 lines, and every scanline this driver emits
 * is one `sta WSYNC` that provably executed -- a number the ledger can charge
 * and the frame driver can count.
 *
 * "Provably" rests on the compiler's E706, not on the WSYNC. A WSYNC aligns the
 * END of a fragment to a line boundary and says nothing about how many
 * boundaries the code crossed reaching it, so a fragment whose worst path
 * exceeds 76 cycles costs two lines on one branch and one on the other. This
 * sentence was false in exactly that way until 2026-09-08, when the compiler
 * began refusing such a fragment.
 *
 * NOT because the timer is unmeasured. `timer-only.asm`'s T is 37, validated
 * against Stella and asserted in `timing-fixtures.test.ts`; this comment used
 * to cite that measurement as pending, which it had not been since 2026-08-17.
 *
 * The reason that survives is the reference kernel's: its own two timer
 * constants were BOTH off by one until a measurement corrected them, so a
 * timer-bounded region hides an off-by-one that a counted one cannot. T being
 * measured makes TIM64T available, not required, and moving to it is a change
 * with no requirement forcing it -- see docs/session-logs/2026-09-07.md.
 */

import { registerEquates } from './registers.ts';

/**
 * SPEC 3: NTSC is 3 VSYNC + 37 VBLANK + 192 visible + 30 overscan.
 *
 * These live in the runtime because they are what the emitted ROM spends, and
 * the compiler's ledger imports them from here. Two copies of 192 -- one the
 * ledger gates on, one the ROM counts down -- is two places to disagree, and
 * the disagreement would be a frame that balances on paper and is short on the
 * screen. That is the exact defect the ledger exists to catch.
 */
export const NTSC_VSYNC_LINES = 3;
export const NTSC_VBLANK_LINES = 37;
export const NTSC_VISIBLE_LINES = 192;
export const NTSC_OVERSCAN_LINES = 30;

/** Frame-absolute number of the first visible scanline. */
export const NTSC_FIRST_VISIBLE_LINE = NTSC_VSYNC_LINES + NTSC_VBLANK_LINES;

export interface FrameOptions {
  /** Equates for registers only some games name, after the ones they all do. */
  readonly registers?: readonly string[];
  /**
   * Zero-page symbols, as `name = $XX` equates.
   *
   * Equates rather than `ds` reservations: `ds` would make the assembler decide
   * where each byte lands, and the compiler's RAM allocator has already decided.
   * Two things assigning addresses is two answers to which byte is free.
   */
  readonly ram: readonly string[];
  /**
   * Assembly lines run once at reset, after RAM and the TIA are cleared and with
   * blanking on. Any length: the driver ends their last line before the first
   * vertical sync.
   */
  readonly init: readonly string[];
  /** Assembly lines for per-frame setup, run inside vertical blank. */
  readonly setup: readonly string[];
  /**
   * Scanlines `setup` consumes.
   *
   * Passed in rather than counted here. The caller built `setup` out of
   * routines whose line costs the catalog declares, so it KNOWS this; a frame
   * driver that guessed would be deriving a number somebody already measured.
   * Getting it wrong is the most likely bug in this file -- all three kernel
   * fixtures hit it -- which is why it is a parameter with a gate rather than
   * an assumption.
   */
  readonly setupLines: number;
  /** Assembly lines for the visible region, in order. */
  readonly kernel: readonly string[];
  /**
   * Assembly run at the top of overscan, after the visible region.
   *
   * Where collision rules belong. The TIA's latches accumulate across the
   * WHOLE visible region and are cleared with CXCLR, so reading them here
   * reports contact that happened during THIS frame. Reading them in vertical
   * blank instead would report the previous frame's -- a delay the reference
   * kernel does not have, and one the golden would see.
   *
   * Starts partway through a line, not at cycle 0: the kernel's closing code
   * and `overscanStart()` have already run on it. A caller whose first fragment
   * does not fit beside them opens with a WSYNC, and counts it below.
   */
  readonly overscan?: readonly string[];

  /**
   * Scanlines `overscan` consumes, deducted from the 30-line loop below it.
   *
   * Same contract as `setupLines`: the caller built the fragment out of rules
   * whose line costs it knows, and a frame driver that guessed would be
   * deriving a number somebody already counted.
   */
  readonly overscanLines?: number;

  /** Subroutines and tables, placed after the frame loop. */
  readonly data: readonly string[];
}

/** A counted `sta WSYNC` loop, or nothing at all when the count is zero. */
function wsyncLoop(count: number, label: string): string[] {
  if (count === 0) return [];
  if (count === 1) return ['    sta WSYNC'];
  return [`    ldx #${count}`, label, '    sta WSYNC', '    dex', `    bne ${label}`];
}

/**
 * The code the frame driver EMITS after the VSYNC loop, before `setup`.
 *
 * Exported so the compiler can cost what is emitted rather than restate it.
 * Emission and costing must not share one list that includes the loop's
 * fall-through: that list would be emitted a second time outside the loop.
 */
export function vsyncEnd(): string[] {
  return ['    lda #0', '    sta VSYNC'];
}

/**
 * Everything that RUNS on vertical blank's first line before `setup`: the
 * VSYNC loop's fall-through, then `vsyncEnd()`. For costing only.
 *
 * After the loop's last WSYNC, `dex` and the untaken `bne` run on this line
 * before `lda #0`. Until 2026-12-17 the compiler costed only `vsyncEnd()`, 4
 * cycles short of the real line. Derived from `wsyncLoop` itself, so the
 * loop's shape and this cost cannot disagree.
 */
export function vblankFirstLine(): string[] {
  const loop = wsyncLoop(NTSC_VSYNC_LINES, '.vsync');
  return [...loop.slice(loop.lastIndexOf('    sta WSYNC') + 1), ...vsyncEnd()];
}

/**
 * The code vertical blank runs after `setup`, through the VBLANK write.
 *
 * Exported for the same reason as `vsyncEnd`: setup that ends without a WSYNC
 * shares a line with the start of this.
 */
export function vblankTail(blankRemaining: number): string[] {
  return [
    '    lda #0                  ; survives the loop below; WSYNC does not touch A',
    ...wsyncLoop(blankRemaining - 1, '.vblank'),
    // The last vertical-blank WSYNC is emitted OUTSIDE the loop, with nothing
    // between it and the VBLANK write. The visible kernel's first row group
    // writes PF0, whose deadline is pixel 0, and the two cycles a `dex`/`bne`
    // fall-through would spend here come straight out of that line's
    // horizontal blank. The reference reaches its last write on this line at
    // colour clock 66 of 68; there is no room to give away.
    '    sta WSYNC',
    '    sta VBLANK              ; blanking off; the visible region starts here',
  ];
}

/**
 * The code the frame driver emits between the kernel and the overscan rules.
 *
 * Exported for the reason `vsyncEnd` is: it has no WSYNC, so the kernel's
 * code after its own last WSYNC and this share a line with what follows. The
 * compiler costs them together and ends the line first when it must.
 */
export function overscanStart(): string[] {
  return ['    lda #2', '    sta VBLANK              ; blanking on'];
}

/**
 * The lines of overscan its rules do not spend. Exported because a game that can
 * end finishes its rules with a jump, which shares a line with the start of this.
 */
export function overscanEnd(overscanRemaining: number): string[] {
  return wsyncLoop(overscanRemaining, '.overscan');
}

/**
 * Wrap a visible-region kernel in a complete NTSC frame loop.
 *
 * Returns a whole assembler source: equates, reset, the frame loop, the
 * caller's data, and the vectors. "Frame" names what the emitted program's job
 * is, not how much of the file it covers.
 */
export function emitFrame(options: FrameOptions): string[] {
  const { ram, init, setup, setupLines, kernel, data } = options;
  const overscan = options.overscan ?? [];
  const overscanLines = options.overscanLines ?? 0;
  const overscanRemaining = NTSC_OVERSCAN_LINES - overscanLines;
  if (overscanRemaining < 1) {
    throw new Error(
      `overscan rules spend ${overscanLines} of the ${NTSC_OVERSCAN_LINES}-line overscan, ` +
        'which leaves none for the region itself',
    );
  }

  const blankRemaining = NTSC_VBLANK_LINES - setupLines;
  if (blankRemaining < 1) {
    throw new Error(
      `setup spends ${setupLines} scanlines of the ${NTSC_VBLANK_LINES}-line vertical ` +
        'blank, which leaves none for the WSYNC that must immediately precede the ' +
        'VBLANK write',
    );
  }

  return [
    '; Generated by the Player1DSL compiler. Do not edit.',
    ';',
    '; NTSC frame structure is counted in WSYNCs rather than bounded by TIM64T:',
    '; every scanline below is one `sta WSYNC` that provably executed.',
    '',
    '    processor 6502',
    '',
    ...registerEquates(),
    ...(options.registers ?? []),
    '',
    "; Zero page, from the compiler's RAM allocator. The stack grows down into",
    '; the same 128 bytes, which is why the allocator reserves the top of them.',
    ...ram,
    '',
    '    seg code',
    '    org $F000',
    '',
    'Reset',
    '    sei                     ; IRQ and NMI are not bonded out on the 6507',
    '    cld                     ; decimal mode exists on this CPU; keep it off',
    '    ldx #$FF',
    '    txs                     ; the stack grows down from $FF',
    '    lda #0',
    '.clearMem',
    '    sta $00,x               ; clears TIA registers $00-$7F and RAM $80-$FF',
    '    dex',
    '    bne .clearMem',
    '    sta $00                 ; x wrapped past 0; clear location $00 too',
    // The clear turned VBLANK off, and the frame loop turns it on only in
    // overscan, so without this the first whole frame shows its 37 blank lines.
    // 2 is overscan's value: bits 6 and 7, the buttons' latch and the paddles'
    // dump, stay off as the clear left them.
    '    lda #2',
    '    sta VBLANK              ; blanking on, as overscan leaves it for every later frame',
    '',
    ...init,
    // `init` is as long as the game has values to set, so it ends at any cycle.
    // Without this, a VSYNC write completing on cycles 72 to 75 pushed the
    // WSYNC after it onto the next line, and the first whole frame was 263
    // lines (power-on-frame.test.ts). The line it ends is the power-on frame's.
    "    sta WSYNC               ; end the reset's line, so VSYNC always starts at the same cycle",
    '',
    'MainLoop',
    `; --- vertical sync: ${NTSC_VSYNC_LINES} lines ---`,
    '    lda #2',
    '    sta VSYNC',
    ...wsyncLoop(NTSC_VSYNC_LINES, '.vsync'),
    ...vsyncEnd(),
    '',
    `; --- vertical blank: ${NTSC_VBLANK_LINES} lines, ${setupLines} of them inside setup ---`,
    ...setup,
    ...vblankTail(blankRemaining),
    '',
    `; --- visible: ${NTSC_VISIBLE_LINES} lines ---`,
    ...kernel,
    '',
    `; --- overscan: ${NTSC_OVERSCAN_LINES} lines ---`,
    ...overscanStart(),
    ...overscan,
    ...overscanEnd(overscanRemaining),
    '    jmp MainLoop',
    '',
    ...data,
    '',
    '; The vectors sit in the top 6 bytes of the bank, which is also what makes',
    '; the emitted image exactly 4096 bytes.',
    '    org $FFFC',
    '    .word Reset',
    '    .word Reset',
  ];
}
