; ---------------------------------------------------------------------------
; Kernel-shape fixture -- shape (a): a ONE-LINE field kernel drawing two
; paddles and the ball at independent heights.
;
; Rally's design, open question 1. This fixture and paddles-and-ball-2line.asm
; measure the two candidate shapes, and the numbers decide. Whichever is chosen
; grows into the hand-written field kernel rally's golden is checked against,
; so this is written as that kernel, in rally's frame, and not as a probe.
;
; QUESTION: does a one-line kernel fit GRP0, GRP1 and ENABL, each written in
; horizontal blank from a value computed a line ahead, plus the three range
; tests that compute them, inside 76 cycles on every line?
;
; THE DESIGN SAID ONLY WITH SOLID PADDLES. That derivation assumed a paddle's
; art needs tank-arena's branching range test (`cmp #H / bcs / tay / lda
; table,y / jmp`, 23 cycles). It does not. A ZERO-PADDED, PAGE-ALIGNED table of
; 256 bytes -- the art, then zeros -- turns the range test into the lookup
; itself: whatever `X - paddleY` wraps to, the table answers it, art inside the
; paddle and 0 outside. 16 cycles, the same on every line, for ANY art. Its
; price is ROM: 256 bytes per distinct paddle image, rather than a condition
; on what the paddle looks like.
;
; The solid alternative was costed and rejected: `cmp #H / lda #0 / adc #$FF`
; is also 16 cycles but can only make $FF, an 8-pixel-wide paddle. Rally's
; paddle is `...XX...` ($18), and masking it costs `and #$18` per paddle: 78
; cycles, which does not fit. The ball keeps that carry trick, because ENABL
; only reads D1 and $FF has it.
;
; PREDICTION, written before the run. Cycles per field line, by instruction:
;
;   sta WSYNC (ends the previous line)               3
;   lda gfx0 / sta GRP0, gfx1 / GRP1, enbl / ENABL  18   all three in blank:
;                                                        ENABL lands at cycle
;                                                        17, clock 51 < 68
;   paddle 0: txa sec sbc tay lda,y sta             16
;   paddle 1: the same                              16
;   ball:     txa sec sbc cmp lda adc sta           16
;   dex / bne                                        5
;                                                   --
;                                                   74 of 76, 2 free
;
; Branch-free, so 74 on EVERY line, drawn or not. The field loop and the
; padded table are each asserted to sit on one page, because a page crossing
; would change the count being measured.
;
;   boundary (n = 2)      6 lines  = repositionLines(2) = 3n
;   entry                 1 line   the per-line-data loop shape
;   field loop          173 lines  = 192 - 12 - 6 - 1
;   frame               262 lines, split 3/37/192/30
;
; THE VERTICAL MODEL. X counts DOWN, one per line. A value computed on the line
; whose counter is c is written in the NEXT line's blank, so it renders on the
; line whose counter is c - 1. An object at y covers computing counters
; y .. y+H-1, so it renders on counters y-1 .. y+H-2: paddle 0 at 100 renders
; on 99..114, a ball at y on y-1..y+2. The table is indexed upward, so its
; first byte is the paddle's BOTTOM row (rally's paddle is uniform, so it
; cannot show here).
;
; CORRECTED 2026-12-17: bottom-referenced y is how THIS fixture is written, not
; something the shape forces. Re-laying the table top row first (index 0, then
; 255 down to 241) and computing the ball as clc / sbc / cmp #256-H / lda #0 /
; adc #1 gives top-referenced y, tank-arena's model, at the same 74 cycles.
; Rally uses that: examples/rally/reference/field.asm. See
; docs/kernel-measurements.md, "CORRECTED: (a) is not forced to a
; bottom-referenced y".
;
; THE ANSWER, as a whole-screen colour for Stella: CXP0FB D6 (ball | P0) is
; read in overscan and the background painted red on contact. BALL_X is placed
; over paddle 0's two lit columns, so contact is decided by height alone.
; BALL_Y is patched across paddle 0's top and bottom edges:
;
;   ball at y touches paddle 0 at 100  iff  y-1..y+2 meets 99..114
;                                       iff  97 <= y <= 115
;   predicted: 96 black, 97 red, 115 red, 116 black
;
; SWEEP: BALL_Y is patched by packages/emulator/test/kernel-fixtures.test.ts.
; ---------------------------------------------------------------------------

    processor 6502
    include "vcs.h"

BALL_Y       = 105          ; default: on the same lines as both paddles
P0_X         = 16           ; rally's paddle0
P1_X         = 140          ; rally's paddle1
P0_Y         = 100
P1_Y         = 100          ; level with paddle 0, so every object is drawn
                            ; on some common lines
BALL_X       = 20           ; lands at 22-23, over paddle 0's lit columns:
                            ; P0 lands at 19, and $18 lights 22 and 23
P0_HUD_X     = 60           ; rally's score glyphs, positioned in vertical
P1_HUD_X     = 92           ; blank ahead of the ball as the compiler will
PADDLE_ART   = $18          ; ...XX...
PADDLE_H     = 16
BALL_H       = 4
TOP_LINES    = 12           ; stands in for rally's HUD band
FIELD_LINES  = 173          ; 192 - TOP_LINES - repositionLines(2) - 1 entry
RED          = $44
BLACK        = $00

gfx0         = $80          ; per-line values, computed one line ahead
gfx1         = $81
enbl         = $82
paddle0X     = $83
paddle1X     = $84
paddle0Y     = $85
paddle1Y     = $86
ballY        = $87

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

    lda #P0_X               ; RAM, so the boundary loads x from zero page: the
    sta paddle0X            ; 261-clock gap the compiler's transition has
    lda #P1_X
    sta paddle1X
    lda #P0_Y
    sta paddle0Y
    lda #P1_Y
    sta paddle1Y
    lda #BALL_Y
    sta ballY

    lda #$46
    sta COLUP0
    lda #$86
    sta COLUP1
    lda #$0E
    sta COLUPF              ; the ball takes the PLAYFIELD's colour
    lda #$10
    sta CTRLPF              ; ball size 2 (D4-D5), no playfield
    lda #BLACK
    sta COLUBK

MainLoop
    ; --- VSYNC: 3 lines ---
    lda #2
    sta VSYNC
    sta WSYNC
    sta WSYNC
    sta WSYNC
    lda #0
    sta VSYNC

    ; --- VBLANK: 37 lines, positionLines(3) = 8 of them positioning ---
    ; The HUD glyphs, then the ball, which no band above the field draws and
    ; so is placed once, here, where the comb costs nothing.
    lda #2
    sta VBLANK
    lda #P0_HUD_X
    ldx #0
    jsr PosObjectX
    sta WSYNC               ; one line BETWEEN the calls
    lda #P1_HUD_X
    ldx #1
    jsr PosObjectX
    sta WSYNC
    lda #BALL_X
    ldx #4                  ; HMBL / RESBL
    jsr PosObjectX
    ldx #29                 ; 37 - 8
.vblank
    sta WSYNC
    dex
    bne .vblank
    lda #0
    sta VBLANK              ; marks the top band's first line in the trace

    ; --- top band: 12 lines, standing in for the HUD ---
    ldx #TOP_LINES
.top
    sta WSYNC
    dex
    bne .top

    ; --- boundary: the paddles only, repositionLines(2) = 6 ---
    lda paddle0X
    ldx #0
    jsr PosObjectX
    sta WSYNC               ; one line BETWEEN the calls
    lda paddle1X
    ldx #1
    jsr PosObjectX
    sta WSYNC               ; absorb the comb on a line with nothing drawn

    ; --- field: the entry line ---
    ; Nothing is drawn on this line: the loop's first pass writes what is
    ; primed here, and computes the first line that can show anything.
    lda #0
    sta gfx0
    sta gfx1
    sta enbl
    sta GRP0                ; marks the entry line in the trace
    sta GRP1
    sta ENABL
    ldx #FIELD_LINES

Field
    sta WSYNC
    lda gfx0                ; three hblank writes, from values computed on
    sta GRP0                ; the previous line
    lda gfx1
    sta GRP1
    lda enbl
    sta ENABL

    txa                     ; paddle 0, for the next line: the padded table
    sec                     ; answers 0 for every index outside the paddle
    sbc paddle0Y
    tay
    lda PaddleGfx,y
    sta gfx0

    txa                     ; paddle 1
    sec
    sbc paddle1Y
    tay
    lda PaddleGfx,y
    sta gfx1

    txa                     ; ball: C clear inside it, so 0 + $FF + 0 = $FF
    sec                     ; and outside it 0 + $FF + 1 = 0
    sbc ballY
    cmp #BALL_H
    lda #0
    adc #$FF
    sta enbl

    dex
    bne Field
FieldEnd

    ; A loop exit leaves no horizontal blank, so end the line before clearing.
    ; The field is the last band: this WSYNC ends the visible region.
    sta WSYNC

    ; --- OVERSCAN: 30 lines, and the answer ---
    lda #2
    sta VBLANK
    lda #0
    sta GRP0
    sta GRP1
    sta ENABL

    lda #BLACK
    bit CXP0FB              ; D6 is the ball / P0 pair
    bvc .noContact
    lda #RED
.noContact
    sta COLUBK
    sta CXCLR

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
; The padded table. Page-aligned, so `lda PaddleGfx,y` never crosses a page
; and costs 4 cycles for every y. Its first PADDLE_H bytes are the paddle,
; bottom row first; the other 240 are what makes the range test unnecessary.
; ---------------------------------------------------------------------------
    align 256
PaddleGfx
    .byte PADDLE_ART, PADDLE_ART, PADDLE_ART, PADDLE_ART
    .byte PADDLE_ART, PADDLE_ART, PADDLE_ART, PADDLE_ART
    .byte PADDLE_ART, PADDLE_ART, PADDLE_ART, PADDLE_ART
    .byte PADDLE_ART, PADDLE_ART, PADDLE_ART, PADDLE_ART
    ds 256 - PADDLE_H
PaddleGfxEnd

    org $FFFC
    .word Reset
    .word Reset
