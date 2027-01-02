; ---------------------------------------------------------------------------
; Do the collision latches work on a line that VBLANK blanks?
;
; QUESTION: our emulator latched a collision wherever two objects met. Stella latched none in
; vertical blank. Is that so for every one of the fifteen latches?
;
; Every object is on pixel 48. 32 bands of 6 lines fill the 192. Each turns on two objects for
; its fourth line only, and its last line is red if their latch is set, and blue if it is not.
; That fourth line is all black, and in every odd band VBLANK's D1 is on for the whole of it.
;
;   bands 0-29    each latch in turn, shown and then blanked, in the order of CXM0P to CXPPMM
;   bands 30, 31  nothing on, shown and blanked
;
; PREDICTION, written before the run, from Stella's source: red and blue by turns to band 29,
; and blue in the last two.
;
; docs/kernel-measurements.md, "No collision in vertical blank", has what was measured.
; ---------------------------------------------------------------------------

    processor 6502
    include "vcs.h"

    seg.u vars
    org $80
Band        ds 1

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
    ldx #4                  ; every object on pixel 48, three lines each
.place
    lda At,x
    jsr PosObjectX
    sta WSYNC               ; HMCLR may not follow an HMOVE too closely
    dex
    bpl .place
    ldx #22                 ; 37 less those fifteen
.blank
    sta WSYNC
    dex
    bne .blank
    stx Band
    stx COLUP0              ; nothing is seen of the line where they touch
    stx COLUP1
    stx COLUPF

NextBand                    ; on the band's first line, blanked
    sta WSYNC
    sta WSYNC               ; third: what is on is put on here, and is cleared from the
    lda #0                  ; latches at the start of the next
    sta COLUBK
    ldy Band
    lda Player0,y
    sta GRP0
    lda Player1,y
    sta GRP1
    lda Missile0,y
    sta ENAM0
    lda Missile1,y
    sta ENAM1
    lda Ball,y
    sta ENABL
    lda Field,y
    sta PF2
    lda Blanked,y
    sta WSYNC               ; fourth, where they touch, blanked or not
    sta CXCLR
    sta VBLANK
    lda #2
    ldx #0
    sta WSYNC               ; fifth, blanked
    sta VBLANK
    stx GRP0
    stx GRP1
    stx ENAM0
    stx ENAM1
    stx ENABL
    stx PF2
    ldx Latch,y
    lda Bit,y
    ldy #$46                ; red: it is set
    and CXM0P,x
    bne .set
    ldy #$86                ; blue: it is not
.set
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

; A player lands 3 pixels right of these, and a missile or the ball 2.
At  .byte 45, 45, 46, 46, 46

; Two bands for each latch, the second of them blanked, and two with nothing on.
Player0
    .byte $00,$00,$80,$80,$80,$80,$00,$00
    .byte $80,$80,$80,$80,$00,$00,$00,$00
    .byte $00,$00,$00,$00,$00,$00,$00,$00
    .byte $00,$00,$80,$80,$00,$00,$00,$00
Player1
    .byte $80,$80,$00,$00,$00,$00,$80,$80
    .byte $00,$00,$00,$00,$80,$80,$80,$80
    .byte $00,$00,$00,$00,$00,$00,$00,$00
    .byte $00,$00,$80,$80,$00,$00,$00,$00
Missile0
    .byte $02,$02,$02,$02,$00,$00,$00,$00
    .byte $00,$00,$00,$00,$00,$00,$00,$00
    .byte $02,$02,$02,$02,$00,$00,$00,$00
    .byte $00,$00,$00,$00,$02,$02,$00,$00
Missile1
    .byte $00,$00,$00,$00,$02,$02,$02,$02
    .byte $00,$00,$00,$00,$00,$00,$00,$00
    .byte $00,$00,$00,$00,$02,$02,$02,$02
    .byte $00,$00,$00,$00,$02,$02,$00,$00
Ball
    .byte $00,$00,$00,$00,$00,$00,$00,$00
    .byte $00,$00,$02,$02,$00,$00,$02,$02
    .byte $00,$00,$02,$02,$00,$00,$02,$02
    .byte $02,$02,$00,$00,$00,$00,$00,$00
Field                       ; PF2, whose D0 is pixels 48 to 51
    .byte $00,$00,$00,$00,$00,$00,$00,$00
    .byte $01,$01,$00,$00,$01,$01,$00,$00
    .byte $01,$01,$00,$00,$01,$01,$00,$00
    .byte $01,$01,$00,$00,$00,$00,$00,$00
Latch                       ; which of the eight, from CXM0P
    .byte $00,$00,$00,$00,$01,$01,$01,$01
    .byte $02,$02,$02,$02,$03,$03,$03,$03
    .byte $04,$04,$04,$04,$05,$05,$05,$05
    .byte $06,$06,$07,$07,$07,$07,$07,$07
Bit
    .byte $80,$80,$40,$40,$80,$80,$40,$40
    .byte $80,$80,$40,$40,$80,$80,$40,$40
    .byte $80,$80,$40,$40,$80,$80,$40,$40
    .byte $80,$80,$80,$80,$40,$40,$80,$80
Blanked
    .byte $00,$02,$00,$02,$00,$02,$00,$02
    .byte $00,$02,$00,$02,$00,$02,$00,$02
    .byte $00,$02,$00,$02,$00,$02,$00,$02
    .byte $00,$02,$00,$02,$00,$02,$00,$02

    org $FFFC
    .word Reset
    .word Reset
