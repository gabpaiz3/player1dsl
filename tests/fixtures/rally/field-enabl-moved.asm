; ---------------------------------------------------------------------------
; KNOWN-POSITIVE for the rally field-band comparison. NOT a reference.
;
; examples/rally/reference/field.asm with ONE instruction changed: the ball's
; `clc` is a `sec`. The subtraction then borrows one less, the ball is enabled
; for X - ballY in -4..-1 instead of -3..0, and every ENABL turn-on and
; turn-off lands ONE LINE LATER. Nothing else moves: the frame is still 262
; lines, every write still lands in blank, the cycle count is unchanged.
;
; The field-band comparison must reject this ROM in every case that draws the
; ball, and must name ENABL when it does. A comparison that accepted it could
; not see a ball a line out of place, which is the defect a moving ball makes
; most likely. A test asserts that this one instruction is the only difference
; from the reference.
;
; ---- the reference's own header follows ----
;
; rally -- hand-written reference FIELD KERNEL
;
; The known-good field band the Player1DSL compiler must reproduce, write for
; write, before rally's golden is recorded (design decision 2, provenance (b);
; test step 3 of docs/superpowers/specs/2026-12-14-joystick-pong-design.md).
; Written by hand, before the emitter, so the emitter is built to match it.
;
; Target: NTSC, 262 scanlines, 4 KiB unbanked.
; Build:  sh tools/build-asm.sh examples/rally/reference/field.asm
;
; WHERE IT CAME FROM. tests/fixtures/kernels/paddles-and-ball-1line.asm, shape
; (a), chosen by decision 1 on the criteria phase B wrote before its runs and
; measured on 2026-12-17: 74 of 76 cycles on every field line, every GRP0,
; GRP1 and ENABL write inside horizontal blank, entry 1 line, boundary 6. See
; docs/kernel-measurements.md, "Rally's field kernel, measured". Two things
; changed from that fixture, and neither changed a cycle:
;
;   - every position, x and y, lives in RAM, so a test sets a case by writing
;     RAM;
;   - y is TOP-REFERENCED, tank-arena's model and the compiler's (decided
;     2026-12-17, after review showed the reference row is a free constant
;     offset). The table is re-laid top row first, and the ball's range test
;     is `clc / sbc / cmp #256-BALL_H / lda #0 / adc #1`. Still 74 cycles.
;
; WHAT IS COMPARED, AND WHAT IS SCAFFOLDING.
;
;   lines   0-39   VSYNC and vertical blank     scaffolding
;   lines  40-51   top band, 12 lines           scaffolding: stands in for the
;                                               HUD, which the compiler draws
;                                               with tank-arena's proven kernel
;   lines  52-57   transition, n = 2, 3n = 6    scaffolding: tank-arena's
;                                               proven sequence
;   line   58      FIELD ENTRY ROW              COMPARED
;   lines  59-231  FIELD LOOP, 173 lines        COMPARED
;   lines 232-261  overscan                     scaffolding
;
; The scaffolding exists so the field band falls on exactly the scanlines
; rally's will. Its WRITES are not compared, but what it LEAVES is. On each of
; two consecutive frames, packages/emulator/test/support/field-band.ts compares:
;
;   - the frame's length and region split;
;   - every write in the band, record for record, VALUES exact;
;   - the value GRP0, GRP1 and ENABL hold on every band line;
;   - every GRP0, GRP1 and ENABL write in the band inside horizontal blank;
;   - the register state the band starts from (colours, CTRLPF, NUSIZ, REFP,
;     the playfield, ENAM, VDEL, RESMP), set by the scaffolding or at reset;
;   - where P0, P1 and the ball sit, as the scaffolding positioned them, with
;     no RESxx or HMOVE strobe allowed in or after the band.
;
; NOT compared: the scaffolding's writes themselves, sound, overscan writes,
; clocks inside horizontal blank beyond "inside it", and WHEN an HMOVE is
; strobed (the emulator applies the full move at any clock; tank-arena's
; golden checks the shared routine's HMOVE timing).
;
; THE GEOMETRY, which phase C's emitter must match rather than re-decide:
;
;   counter     X counts DOWN one per line. The first loop line has X = 173
;               (FIELD_LINES), the last X = 1. Counter k is frame line
;               232 - k, which is 59 + 173 - k.
;   one ahead   a value computed on the line whose counter is c is written in
;               the next line's blank, so it renders on counter c - 1. The line
;               with X = 173 renders the entry row's primed zeros, so counters
;               172 .. 1 are drawable.
;   y           is the counter at the object's TOP row, as in tank-arena: an
;               object at y with height H is computed on counters y-H+1 .. y
;               and renders on counters y - H .. y - 1.
;   paddles     X - y indexes a ZERO-PADDED, PAGE-ALIGNED 256-byte table. The
;               top row is at index 0 (X = y); the row k lines below it is at
;               256 - k, so rows 1..15 sit at 255 down to 241, and 1..240 are
;               zeros. Whatever the subtraction wraps to, the table answers,
;               so there is no range test.
;   ball        X - y - 1 is 256-BALL_H .. 255 inside the ball, so `cmp` sets
;               C there; `lda #0 / adc #1` then gives $02 inside (ENABL D1)
;               and $01 outside (D1 clear). The comparison is exact on these
;               VALUES: an emitter writing $FF and $00 would draw the same
;               picture and still fail it.
;   placement   the table is page-aligned and the field loop sits on one page.
;               Either crossing a page costs a cycle the loop does not have:
;               cycles.ts's page-blind worst case for this line is 77.
;
; THE CASES the comparison drives, by writing every x and y into RAM, are in
; packages/emulator/test/support/field-band.ts: the ball at each paddle's
; height, clear of both, the paddles clipped at the top and bottom of the
; field, and the ball at the top and at the bottom. The defaults below are
; the first case.
; ---------------------------------------------------------------------------

    processor 6502
    include "vcs.h"

; --- Layout ------------------------------------------------------------------
TOP_LINES    = 12           ; rally's HUD band height
FIELD_LINES  = 173          ; 192 - TOP_LINES - repositionLines(2) - 1 entry row
PADDLE_ART   = $18          ; ...XX..., every row
PADDLE_H     = 16
BALL_H       = 4
HUD0_X       = 60           ; rally's score glyph columns, positioned in
HUD1_X       = 92           ; vertical blank as the compiler will

; --- Default case: the ball at paddle 0's height -----------------------------
P0_X         = 16
P1_X         = 140
BALL_X       = 80
P0_Y         = 115          ; top row on counter 114, as tank-arena counts
P1_Y         = 55
BALL_Y       = 108

; --- RAM ---------------------------------------------------------------------
    seg.u variables
    org $80
gfx0        ds 1            ; $80 next line's GRP0, computed one line ahead
gfx1        ds 1            ; $81 next line's GRP1
enbl        ds 1            ; $82 next line's ENABL
paddle0X    ds 1            ; $83
paddle1X    ds 1            ; $84
ballX       ds 1            ; $85
paddle0Y    ds 1            ; $86 counter the paddle's top row is computed on
paddle1Y    ds 1            ; $87
ballY       ds 1            ; $88

    seg code
    org $F000

Reset
    sei
    cld
    ldx #$FF
    txs
    lda #0
.clear
    sta $00,x
    dex
    bne .clear
    sta $00

    lda #P0_X
    sta paddle0X
    lda #P1_X
    sta paddle1X
    lda #BALL_X
    sta ballX
    lda #P0_Y
    sta paddle0Y
    lda #P1_Y
    sta paddle1Y
    lda #BALL_Y
    sta ballY

    lda #$46                ; rally's palette: red, blue, white on black
    sta COLUP0
    lda #$86
    sta COLUP1
    lda #$0E
    sta COLUPF              ; the ball takes the PLAYFIELD's colour
    lda #$10
    sta CTRLPF              ; ball width 2 (D4-D5); no playfield is drawn
    lda #$00
    sta COLUBK

MainLoop
    ; --- VSYNC: 3 lines ---------------------------------------------------
    lda #2
    sta VSYNC
    sta WSYNC
    sta WSYNC
    sta WSYNC
    lda #0
    sta VSYNC

    ; --- VBLANK: 37 lines, positionLines(3) = 8 of them positioning --------
    ; The two HUD glyphs, then the ball, which no band above the field draws
    ; and so is placed once, here, where the comb is free. Measured safe: the
    ; transition's calls each open with HMCLR, so its HMOVEs cannot move the
    ; ball (tests/fixtures/tia/ball-in-vblank.asm and its control).
    lda #2
    sta VBLANK
    lda #HUD0_X
    ldx #0
    jsr PosObjectX
    sta WSYNC               ; one line BETWEEN the calls
    lda #HUD1_X
    ldx #1
    jsr PosObjectX
    sta WSYNC
    lda ballX
    ldx #4                  ; HMBL / RESBL
    jsr PosObjectX
    ldx #29                 ; 37 - 8
.vblank
    sta WSYNC
    dex
    bne .vblank
    lda #0
    sta VBLANK

    ; --- top band: 12 lines, standing in for the HUD -------------------------
    ldx #TOP_LINES
.top
    sta WSYNC
    dex
    bne .top

    ; --- transition: the paddles only, repositionLines(2) = 6 ----------------
    lda paddle0X
    ldx #0
    jsr PosObjectX
    sta WSYNC               ; one line BETWEEN the calls
    lda paddle1X
    ldx #1
    jsr PosObjectX
    sta WSYNC               ; absorb the comb on a line with nothing drawn

    ; === FIELD BAND: compared from here =====================================
    ; Entry row, line 58. Nothing renders here: the loop's first pass writes
    ; these primed zeros, and computes the first line that can show anything.
    lda #0
    sta gfx0
    sta gfx1
    sta enbl
    sta GRP0
    sta GRP1
    sta ENABL
    ldx #FIELD_LINES

    ; 74 of 76 cycles on every line, measured. Branch-free, so the same 74
    ; whatever is drawn.
Field
    sta WSYNC               ;  3  ends the previous line
    lda gfx0                ;  3
    sta GRP0                ;  3  three hblank writes, from values computed
    lda gfx1                ;  3  on the previous line: ENABL lands at
    sta GRP1                ;  3  colour clock 51, inside the 68 of blank
    lda enbl                ;  3
    sta ENABL               ;  3

    txa                     ;  2  paddle 0, for the next line
    sec                     ;  2
    sbc paddle0Y            ;  3
    tay                     ;  2
    lda PaddleGfx,y         ;  4  page-aligned: never crosses
    sta gfx0                ;  3

    txa                     ;  2  paddle 1
    sec                     ;  2
    sbc paddle1Y            ;  3
    tay                     ;  2
    lda PaddleGfx,y         ;  4
    sta gfx1                ;  3

    txa                     ;  2  ball: X - y - 1 is 256-BALL_H..255 inside
    sec                     ;  2  THE ONE CHANGE: was clc
    sbc ballY               ;  3  (ENABL D1). Outside, C clear: $01, and
    cmp #256-BALL_H         ;  2  D1 clear
    lda #0                  ;  2
    adc #1                  ;  2
    sta enbl                ;  3

    dex                     ;  2
    bne Field               ;  3  on one page
FieldEnd
    ; The last loop line is 231, the last visible line. A loop exit leaves no
    ; horizontal blank, so end that line before clearing.
    sta WSYNC
    ; === FIELD BAND: compared to here =======================================

    ; --- OVERSCAN: 30 lines --------------------------------------------------
    lda #2
    sta VBLANK
    lda #0
    sta GRP0
    sta GRP1
    sta ENABL
    ldx #30
.overscan
    sta WSYNC
    dex
    bne .overscan

    jmp MainLoop

; ---------------------------------------------------------------------------
; Byte for byte what positioningRoutine() in packages/runtime/src/emit.ts
; emits, align included.
; ---------------------------------------------------------------------------
    align 16
PosObjectX subroutine
    sta HMCLR               ; only THIS object may move when HMOVE strobes
    sta WSYNC               ; line 1: begin from a known beam position
    sec
.divide
    sbc #15                 ; each iteration advances the beam 15 colour clocks
    bcs .divide
    eor #7                  ; remainder -> fine-adjust nibble
    asl
    asl
    asl
    asl
    sta HMP0,x              ; fine adjustment
    sta RESP0,x             ; coarse: strobe at the current beam position
    sta WSYNC               ; line 2
    sta HMOVE               ; must be strobed in blank; costs the left 8 pixels
    rts

; ---------------------------------------------------------------------------
; The padded paddle table, TOP ROW FIRST: the top row at index 0, rows 1-15
; at 255 down to 241, zeros at 1-240.
; Page-aligned, so `lda PaddleGfx,y` costs 4 cycles
; for every y, and the zeros are what make a range test unnecessary.
; 256 bytes per distinct paddle image is this shape's price.
; ---------------------------------------------------------------------------
    align 256
PaddleGfx
    .byte PADDLE_ART                    ; index 0: the top row
    ds 256 - PADDLE_H                   ; 1-240: nothing drawn
    .byte PADDLE_ART, PADDLE_ART, PADDLE_ART ; 241-243: rows 15, 14, 13
    .byte PADDLE_ART, PADDLE_ART, PADDLE_ART ; 244-246: rows 12, 11, 10
    .byte PADDLE_ART, PADDLE_ART, PADDLE_ART ; 247-249: rows 9, 8, 7
    .byte PADDLE_ART, PADDLE_ART, PADDLE_ART ; 250-252: rows 6, 5, 4
    .byte PADDLE_ART, PADDLE_ART, PADDLE_ART ; 253-255: rows 3, 2, 1
PaddleGfxEnd

    org $FFFC
    .word Reset
    .word Reset
