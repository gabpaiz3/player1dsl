; ---------------------------------------------------------------------------
; Kernel-shape fixture -- the n = 3 band boundary in the SEPARATED shape.
;
; QUESTION: with one `sta WSYNC` between consecutive positioning calls, which
; is what the compiler has emitted since 2026-12-14, does repositioning three
; objects at a visible band boundary cost 3n = 9 scanlines?
;
; This is ball-and-paddles.asm with the compiler's current sequence. FOUR
; things changed, not one:
;
;   1. one `sta WSYNC` between consecutive calls, in both regions
;   2. PosObjectX opens with `sta HMCLR`, as positioningRoutine() does
;   3. PosObjectX is preceded by `align 16`, as positioningRoutine() is
;   4. the line budget that follows from 1: the vblank loop is 29, not 31,
;      BOUNDARY is 9, not 7, and BOTTOM_LINES is 159, not 161
;
; Everything else is the same: the three objects, the COLUBK band marks and
; the bandGap extraction. Review (2026-12-17) ran ball-and-paddles.asm with
; only 2 and 3 added and it still measured 7, re-measured here the same day,
; so the two extra lines are
; change 1 alone. ball-and-paddles.asm is left exactly as it was, because its
; 7 is the measured record of the OLD back-to-back shape (2n + 1).
;
; PREDICTION, written before the run:
;
;   boundary (bandGap)  9   two lines per call, one between each pair of
;                           calls, and one to absorb the HMOVE comb:
;                           3 * 2 + 2 + 1 = 3n. Rally's design charges this
;                           for a ball placed at the boundary; it had never
;                           been measured at n = 3 in this shape.
;   vertical blank      positionLines(3) = 3n - 1 = 8 lines of positioning,
;                           so the vblank loop runs 37 - 8 = 29.
;   frame               262 lines, split 3/37/192/30.
;
; The visible region is 24 + 9 + 159 = 192 counted WSYNCs.
;
; PosObjectX is the routine `positioningRoutine()` in
; packages/runtime/src/emit.ts emits, INCLUDING its `align 16`: without it the
; divide loop can straddle a page and every object lands three pixels right
; per divide step. x = 4 reaches HMBL/RESBL, so the ball uses the same routine.
; ---------------------------------------------------------------------------

    processor 6502
    include "vcs.h"

TOP_LINES    = 24
BOUNDARY     = 9
BOTTOM_LINES = 159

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

MainLoop
    ; --- VSYNC: 3 lines ---
    lda #2
    sta VSYNC
    sta WSYNC
    sta WSYNC
    sta WSYNC
    lda #0
    sta VSYNC

    ; --- VBLANK: 37 lines ---
    lda #2
    sta VBLANK
    lda #$10                    ; CTRLPF: ball size 2 (D4-D5), REF off (D0)
    sta CTRLPF
    lda #$FF
    sta GRP0
    sta GRP1
    lda #$46
    sta COLUP0
    lda #$86
    sta COLUP1
    lda #$0E
    sta COLUPF
    lda #2
    sta ENABL                   ; ball on

    lda #20
    ldx #0
    jsr PosObjectX
    sta WSYNC                   ; one line BETWEEN the calls
    lda #120
    ldx #1
    jsr PosObjectX
    sta WSYNC
    lda #70
    ldx #4
    jsr PosObjectX

    ldx #29                     ; 37 - positionLines(3) = 37 - 8
.vblank
    sta WSYNC
    dex
    bne .vblank
    lda #0
    sta VBLANK

    ; --- top band: 24 lines ---
    lda #$C4                    ; marks this band's first line in the trace
    sta COLUBK
    ldx #TOP_LINES
.top
    sta WSYNC
    dex
    bne .top

    ; --- boundary: reposition all three, on VISIBLE lines ---
    lda #60
    ldx #0
    jsr PosObjectX
    sta WSYNC                   ; one line BETWEEN the calls
    lda #90
    ldx #1
    jsr PosObjectX
    sta WSYNC
    lda #40
    ldx #4
    jsr PosObjectX
    sta WSYNC                   ; absorb the comb

    ; --- bottom band: 159 lines ---
    lda #$04                    ; marks this band's first line in the trace
    sta COLUBK
    ldx #BOTTOM_LINES
.bottom
    sta WSYNC
    dex
    bne .bottom

    ; --- overscan: 30 lines ---
    lda #2
    sta VBLANK
    ldx #30
.overscan
    sta WSYNC
    dex
    bne .overscan

    jmp MainLoop

; ---------------------------------------------------------------------------
; Byte for byte what positioningRoutine() emits, align included.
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

    org $FFFC
    .word Reset
    .word Reset
