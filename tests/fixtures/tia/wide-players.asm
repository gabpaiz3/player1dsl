; ---------------------------------------------------------------------------
; Where the TIA draws a player two or four times as wide (NUSIZ 5 and 7).
;
; QUESTION: the emulator drew both from the pixel a player one wide starts at. Stella drew
; them one further right. Is that so for both players and both sizes, reflected or not, and
; where a player goes round the right edge? Do the missiles, which take their width from the
; same register, move too?
;
; 16 bands of 12 lines fill the 192. The first 8 lines of a band are blanked, and the two
; players are placed and shaped there. The other 4 show them, each line in a lighter
; background than the last. Band 0 has both at their normal size, which is the control. Each
; player is placed while its register still holds the size from the band before.
;
; PREDICTION, written before the run: a wide player's leftmost pixel is the one after its
; position, in every band, modulo 160. The missiles of bands 1 to 4 do not move.
;
; docs/kernel-measurements.md, "A wide player starts one pixel late", has what was measured.
; ---------------------------------------------------------------------------

    processor 6502
    include "vcs.h"

    seg.u vars
    org $80
Band        ds 1
Left        ds 1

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

    lda #$46                ; red
    sta COLUP0
    lda #$86                ; blue
    sta COLUP1

MainLoop
    lda #2
    sta VSYNC
    sta VBLANK
    sta WSYNC
    sta WSYNC
    sta WSYNC
    lda #0
    sta VSYNC

    ldx #2                  ; the missiles, two lines each
    lda #18                 ; pixel 20
    jsr PosObjectX
    sta WSYNC               ; HMCLR may not follow an HMOVE too closely
    ldx #3
    lda #28                 ; pixel 30
    jsr PosObjectX
    ldx #32                 ; 37 less those five
.blank
    sta WSYNC
    dex
    bne .blank
    stx Band

NextBand                    ; on the band's first line, at its start, blanked
    lda #0                  ; before the beam gets to any of it
    sta GRP0
    sta GRP1
    sta ENAM0
    sta ENAM1
    lda #8                  ; it ends early on the band's seventh line, because
    sta TIM64T              ; PosObjectX takes two lines or three
    ldy Band
    lda X0,y
    ldx #0
    jsr PosObjectX
    nop                     ; and here there is no line to spare for that
    nop
    nop
    ldy Band
    lda X1,y
    ldx #1
    jsr PosObjectX
.wait
    lda INTIM
    bne .wait
    lda #4
    sta Left
    ldy Band
    lda Size0,y
    sta NUSIZ0
    lda Size1,y
    sta NUSIZ1
    lda Flip,y
    sta REFP0
    asl                     ; D3 is player 0's, and D2 player 1's
    sta REFP1
    ldx Dots,y
    sta WSYNC               ; eighth
    stx ENAM0
    stx ENAM1
    ldx #$D0                ; green
    ldy #0
.show
    sta WSYNC
    stx COLUBK
    sty VBLANK
    lda #$D3                ; not before: both shapes are new, and a line has gone by
    sta GRP0
    lda #$E5
    sta GRP1
    inx
    inx
    dec Left
    bne .show
    inc Band
    ldy #2
    lda Band
    cmp #16
    sta WSYNC
    sty VBLANK
    bne NextBand

    lda #0
    sta GRP0
    sta GRP1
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

; A player's position is 3 more than these: 42 is pixel 45, and 156 is 159.
;             control, both of each      player 0 at the right edge    player 1 there
;             -----------------------    --------------------------    -----------------------
X0      .byte  42, 42, 42, 42, 42,       140,141,125,124,156,156,      57, 57, 57, 57, 57
X1      .byte  97, 97, 97, 97, 97,        57, 57, 57, 57, 57, 57,     140,141,125,156,147
Size0   .byte $00,$05,$17,$25,$37,       $05,$05,$07,$07,$05,$07,     $05,$07,$05,$07,$00
Size1   .byte $00,$07,$35,$27,$15,       $05,$07,$00,$05,$07,$05,     $05,$05,$07,$05,$07
Flip    .byte $00,$00,$00,$0C,$0C,       $00,$08,$04,$08,$00,$04,     $00,$04,$08,$00,$0C
Dots    .byte   0,  2,  2,  2,  2,         0,  0,  0,  0,  0,  0,       0,  0,  0,  0,  0

    org $FFFC
    .word Reset
    .word Reset
