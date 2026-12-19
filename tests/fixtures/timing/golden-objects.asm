; ---------------------------------------------------------------------------
; Diagnostic ROM -- the object-deadline baseline.
;
; golden-base.asm's counterpart for GRP0, GRP1 and ENABL, whose deadline is not
; a fixed pixel: the beam reads each one where its OBJECT sits. All three are
; written on every visible line, in the visible region, each exactly one pixel
; before its object's first pixel. A bound that only asked "is this in blank"
; would call all three late; a position-aware one must call all three in time.
;
; Two things make a write late from here, and the tests use both:
;   - golden-objects-late.asm, the twin, moves one WRITE;
;   - the positions are in RAM, so a test moves one OBJECT a pixel left and
;     leaves every write exactly where it was.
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
    stx ENABL               ; pixel 25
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
