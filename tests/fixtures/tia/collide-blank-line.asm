; ---------------------------------------------------------------------------
; Where on a line do the collision latches stop, and start, when VBLANK changes?
;
; QUESTION: `collide-blank.asm` asks about whole lines. If VBLANK's D1 is set or cleared in the
; middle of one, does what the beam met before the store still count, and what it meets after?
;
; Player 0 is one pixel wide and the playfield is lit under it. 32 bands of 6 lines fill the
; 192, in eights, and each eight steps the player over pixels 56 to 63. The last line of a band
; is red if they touched on its fourth line, where VBLANK changes, and blue if not.
;
;   bands 0-15    shown, and then blanked by a store on cycle 42, and on cycle 43 from band 8
;   bands 16-31   blanked, and then shown by a store on the same cycles
;
; PREDICTION, written before the run, from Stella's source: red up to the store and blue after
; it, and in the second half the other way round. The first pixel changed is about 59 for cycle
; 42, and 62 for cycle 43.
;
; docs/kernel-measurements.md, "No collision in vertical blank", has what was measured.
; ---------------------------------------------------------------------------

    processor 6502
    include "vcs.h"

    seg.u vars
    org $80
Band        ds 1
Late        ds 1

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
    lda #2
    sta VSYNC
    sta VBLANK
    sta WSYNC
    sta WSYNC
    sta WSYNC
    lda #0
    sta VSYNC
    lda #53                 ; player 0 on pixels 56 to 63
    ldx #0
    jsr PosObjectX
    sta WSYNC
    ldx #34                 ; 37 less those three
.blank
    sta WSYNC
    dex
    bne .blank
    stx Band
    stx COLUP0              ; nothing is seen of the line where they touch
    stx COLUPF

NextBand                    ; on the band's first line, blanked
    sta WSYNC
    sta WSYNC               ; third
    lda #0
    sta COLUBK
    ldy Band
    lda Early,y
    sta Late
    lda Column,y
    sta GRP0
    lda #$FF
    sta PF2                 ; pixels 48 to 79
    lda First,y
    eor #2
    tax
    lda First,y
    sta WSYNC               ; fourth, where they touch
    sta CXCLR
    sta VBLANK
    lda Late
    beq .later              ; 3 cycles, and 2 if it is not taken
.later
    nop
    nop
    nop
    nop
    nop
    nop
    nop
    nop
    nop
    nop
    nop
    nop
    nop
    nop
    stx VBLANK              ; on cycle 42, or 43
    lda #2
    ldx #0
    sta WSYNC               ; fifth, blanked
    sta VBLANK
    stx GRP0
    stx PF2
    ldy #$86                ; blue
    lda CXP0FB              ; D7 is the player and the playfield
    bpl .apart
    ldy #$46                ; red
.apart
    sty COLUBK
    lda #0
    sta WSYNC               ; sixth, and the one that is seen
    sta VBLANK
    inc Band
    ldy #2
    lda Band
    cmp #32
    sta WSYNC
    sty VBLANK
    beq .over
    jmp NextBand
.over
    ldx #30
.overscan
    sta WSYNC
    dex
    bne .overscan
    jmp MainLoop

; The routine the compiler emits, as the other fixtures here have it.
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


; VBLANK at the start of the line, and the other value is stored in the middle of it.
First
    .byte $00,$00,$00,$00,$00,$00,$00,$00
    .byte $00,$00,$00,$00,$00,$00,$00,$00
    .byte $02,$02,$02,$02,$02,$02,$02,$02
    .byte $02,$02,$02,$02,$02,$02,$02,$02
Early                       ; 1 on cycle 42, and 0 on cycle 43
    .byte $01,$01,$01,$01,$01,$01,$01,$01
    .byte $00,$00,$00,$00,$00,$00,$00,$00
    .byte $01,$01,$01,$01,$01,$01,$01,$01
    .byte $00,$00,$00,$00,$00,$00,$00,$00
Column                      ; pixels 56 to 63 in each row
    .byte $80,$40,$20,$10,$08,$04,$02,$01
    .byte $80,$40,$20,$10,$08,$04,$02,$01
    .byte $80,$40,$20,$10,$08,$04,$02,$01
    .byte $80,$40,$20,$10,$08,$04,$02,$01

    org $FFFC
    .word Reset
    .word Reset
