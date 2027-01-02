; ---------------------------------------------------------------------------
; A test card: every way the TIA combines its objects that `npm run look` draws.
;
; For packages/playtest/src/look-screen.ts, whose picture of it was compared with Stella's
; pixel by pixel (tools/look-stella.ts) before the test's rows were written. No game here
; uses missiles, reflected players, score mode or a playfield in front, so their
; stills say nothing about those.
;
; 16 bands of 12 lines fill the 192. The first 5 lines of a band are blanked, and everything
; is set there: VBLANK blanks the HMOVE comb with them. The other 7 show the band, each in a
; lighter background than the last, so that a line left out or drawn twice is seen.
;
; The ball is placed in each band. The other four are placed once a frame: P0 from pixel 45,
; P1 from 43, M0 from 39 and M1 from 49, and in the last eight bands again 64 pixels on. In
; those, objects and playfield cover each other in 19 of the ways that two things can, the two
; halves of the screen counted apart. The last is score mode with the ball on its own.
;
; BAND_0_P0, the first band's NUSIZ0, is patched to 5 or 7 for the wide players.
; ---------------------------------------------------------------------------

    processor 6502
    include "vcs.h"

BAND_0_P0   = $01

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
    lda #$1E                ; yellow
    sta COLUPF

MainLoop
    lda #2
    sta VSYNC
    sta VBLANK
    sta WSYNC
    sta WSYNC
    sta WSYNC
    lda #0
    sta VSYNC

    ldx #3                  ; P0, P1, M0, M1: two lines each
.place
    lda Placed,x
    jsr PosObjectX
    dex
    bpl .place
    ldx #29                 ; 37 less those eight
.blank
    sta WSYNC
    dex
    bne .blank
    stx Band

NextBand                    ; on the band's first line, at its start, blanked
    jsr AllOff
    ldy Band
    lda Ball,y
    ldx #4
    jsr PosObjectX          ; and now on its third
    ldy Band
    lda Size0,y
    sta NUSIZ0
    lda Size1,y
    sta NUSIZ1
    lda Control,y
    sta CTRLPF
    lda Flip,y
    sta REFP0
    asl                     ; D3 is player 0's, and D2 player 1's
    sta REFP1
    sta WSYNC               ; fourth
    lda Art0,y
    sta GRP0
    lda Art1,y
    sta GRP1
    lda On,y                ; D1 is M0, D2 is M1, D3 is the ball
    sta ENAM0
    lsr
    sta ENAM1
    lsr
    sta ENABL
    sta WSYNC               ; fifth
    lda Field0,y
    sta PF0
    lda Field1,y
    sta PF1
    lda Field2,y
    sta PF2
    lda #7
    sta Left
    ldx #$D0                ; green
    ldy #0
.show
    sta WSYNC
    stx COLUBK
    sty VBLANK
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

    jsr AllOff
    ldx #30
.overscan
    sta WSYNC
    dex
    bne .overscan
    jmp MainLoop

AllOff subroutine           ; before the beam gets to any of it
    lda #0
    sta PF0
    sta PF1
    sta PF2
    sta GRP0
    sta GRP1
    sta ENABL
    sta ENAM0
    sta ENAM1
    rts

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
Placed  .byte 42, 40, 37, 47

;             copies          missiles  ball      field     priority
;             -------------------     --------  --------  ------------------
Ball    .byte 10, 10, 10, 10, 10, 10, 10,140,   38,  95,  38,  95,  38,  95,  38,  84
Size0   .byte BAND_0_P0, $02, $04, $06, $03, $15, $20, $00,  $24, $24, $24, $24, $24, $24, $24, $24
Size1   .byte $00, $01, $00, $03, $00, $30, $04, $00,  $34, $34, $34, $34, $34, $34, $34, $34
Flip    .byte $00, $08, $04, $0C, $00, $00, $00, $00,  $00, $00, $00, $00, $00, $00, $00, $00
Art0    .byte $D3, $D3, $D3, $D3, $00, $00, $00, $00,  $D3, $D3, $D3, $D3, $D3, $D3, $D3, $D3
Art1    .byte $00, $E5, $00, $E5, $00, $00, $00, $00,  $E5, $E5, $E5, $E5, $E5, $E5, $E5, $E5
On      .byte $00, $00, $00, $00, $02, $06, $06, $08,  $0E, $0E, $0E, $0E, $0E, $0E, $0E, $0E
Control .byte $00, $00, $00, $00, $00, $00, $00, $11,  $20, $20, $24, $24, $22, $22, $26, $22
Field0  .byte $00, $00, $00, $00, $00, $00, $50, $50,  $00, $00, $00, $00, $00, $00, $00, $00
Field1  .byte $00, $00, $00, $00, $00, $00, $A7, $A7,  $D5, $D5, $D5, $D5, $D5, $D5, $D5, $D5
Field2  .byte $00, $00, $00, $00, $00, $00, $1D, $1D,  $6C, $6C, $6C, $6C, $6C, $6C, $6C, $6C

    org $FFFC
    .word Reset
    .word Reset
