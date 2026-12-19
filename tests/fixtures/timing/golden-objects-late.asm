; ---------------------------------------------------------------------------
; Diagnostic ROM -- golden-objects with ONE write moved past its deadline.
;
; Identical to golden-objects.asm except for one `nop` before the ENABL write,
; which moves it from pixel 25 to pixel 31. The ball's first pixel is 26, so
; every line draws the ball from the line before's value. ENABL is written with
; the same value on the same scanline, and GRP0 and GRP1 do not move at all.
;
; If the comparator passes this ROM it has no deadline for ENABL.
; ---------------------------------------------------------------------------

    processor 6502
    include "vcs.h"

    seg.u variables
    org $80
p0X         ds 1            ; $80 in RAM so a test can move an object and
p1X         ds 1            ; $81 nothing else: the writes stay where they are
ballX       ds 1            ; $82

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

    lda #5                  ; P0 is drawn at pixel 8, its write lands at 7
    sta p0X
    lda #14                 ; P1 at 17, its write at 16
    sta p1X
    lda #24                 ; the ball at 26, its write at 25
    sta ballX

MainLoop
    lda #2
    sta VSYNC
    sta WSYNC
    sta WSYNC
    sta WSYNC
    lda #0
    sta VSYNC

    lda #2
    sta VBLANK
    lda p0X
    ldx #0
    jsr PosObjectX
    sta WSYNC               ; one line BETWEEN the calls
    lda p1X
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

    ldx #192
.visible
    sta WSYNC
    nop                     ; 23 cycles, so all three writes land in the
    nop                     ; visible region and only an object's POSITION
    nop                     ; can say whether one is late
    nop
    nop
    nop
    nop
    nop
    nop
    nop
    bit p0X
    stx GRP0                ; pixel 7. X changes every line, so a late write
    stx GRP1                ; pixel 16. shows the wrong row rather than nothing
    nop                     ; THE ONE CHANGE
    stx ENABL               ; pixel 31: SAME line, SAME value, past the ball
    dex
    bne .visible

    sta WSYNC
    lda #2
    sta VBLANK
    ldx #29
.overscan
    sta WSYNC
    dex
    bne .overscan

    jmp MainLoop

; The compiler's positioning routine, positioningRoutine() in
; packages/runtime/src/emit.ts.
    align 16
PosObjectX subroutine
    sta HMCLR
    sta WSYNC
    sec
.divide
    sbc #15
    bcs .divide
    eor #7
    asl
    asl
    asl
    asl
    sta HMP0,x
    sta RESP0,x
    sta WSYNC
    sta HMOVE
    rts

    org $FFFC
    .word Reset
    .word Reset
