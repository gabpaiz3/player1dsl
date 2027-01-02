; ---------------------------------------------------------------------------
; Which pixels a player two or four times as wide collides on.
;
; QUESTION: `wide-players.asm` asks where one is drawn. Is it there for the collision
; latches too, for both players and both sizes, reflected or not?
;
; The player has one column lit, 2 or 4 pixels wide, beside one playfield block, 4 pixels wide.
; The latch says whether they touch, and the last line of the band is then red, or blue if
; they did not. 32 bands of 6 lines fill the 192, in eights. Each four step the player over
; the block from the left: the last position that misses it, the first that touches, the last
; that touches, and the first that misses on the other side.
;
;   bands 0-15    the block is pixels 48-51, and the lit column the player's leftmost
;   bands 16-31   the block is pixels 0-3, and the lit column its rightmost, past the right edge
;
; PREDICTION, written before the run, if a wide player starts at the pixel after its position:
; blue, red, red, blue in every four. If it starts at its position, blue, blue, red, red.
;
; docs/kernel-measurements.md, "A wide player starts one pixel late", has what was measured.
; ---------------------------------------------------------------------------

    processor 6502
    include "vcs.h"

    seg.u vars
    org $80
Band        ds 1
Field0      ds 1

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
    ldx #37
.blank
    sta WSYNC
    dex
    bne .blank
    stx Band

NextBand                    ; on the band's first line, blanked
    lda Band
    lsr
    lsr
    lsr
    and #1                  ; eight bands of player 0, then eight of player 1
    tax
    ldy Band
    lda Position,y
    jsr PosObjectX          ; and now on its third
    ldy Band
    lda Size,y
    sta NUSIZ0,x
    lda Flip,y
    sta REFP0,x
    lda #0
    sta COLUBK
    lda Edge,y
    sta Field0
    lda Middle,y
    pha
    lda Art,y
    sta CXCLR
    tay
    pla
    sta WSYNC               ; fourth, where they touch or do not
    sty GRP0,x
    sta PF2
    lda Field0
    sta PF0
    lda #0
    sta VBLANK              ; off, because Stella latches nothing in vertical blank.
    sta WSYNC               ; All of the line is black. And now the fifth
    lda #2
    sta VBLANK
    lda #0
    sta GRP0,x
    sta PF0
    sta PF2
    ldy #$86                ; blue
    lda CXP0FB,x            ; D7 is the player and the playfield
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
    bne NextBand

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

; A player's position is 3 more than these. Two wide, then four wide, in each row: first
; player 0's row and then player 1's, and the same two again for the right edge.
Position
    .byte  42, 43, 47, 48,   40, 41, 47, 48
    .byte  42, 43, 47, 48,   40, 41, 47, 48
    .byte 140,141,145,146,  124,125,131,132
    .byte 140,141,145,146,  124,125,131,132
Size
    .byte   5,  5,  5,  5,    7,  7,  7,  7
    .byte   5,  5,  5,  5,    7,  7,  7,  7
    .byte   5,  5,  5,  5,    7,  7,  7,  7
    .byte   5,  5,  5,  5,    7,  7,  7,  7
Flip
    .byte   0,  0,  0,  0,    8,  8,  8,  8
    .byte   8,  8,  8,  8,    0,  0,  0,  0
    .byte   8,  8,  8,  8,    0,  0,  0,  0
    .byte   0,  0,  0,  0,    8,  8,  8,  8
Art                         ; the leftmost column, and then the rightmost
    .byte $80,$80,$80,$80,  $01,$01,$01,$01
    .byte $01,$01,$01,$01,  $80,$80,$80,$80
    .byte $80,$80,$80,$80,  $01,$01,$01,$01
    .byte $01,$01,$01,$01,  $80,$80,$80,$80
Middle                      ; PF2, whose D0 is pixels 48 to 51
    .byte   1,  1,  1,  1,    1,  1,  1,  1
    .byte   1,  1,  1,  1,    1,  1,  1,  1
    .byte   0,  0,  0,  0,    0,  0,  0,  0
    .byte   0,  0,  0,  0,    0,  0,  0,  0
Edge                        ; PF0, whose D4 is pixels 0 to 3
    .byte   0,  0,  0,  0,    0,  0,  0,  0
    .byte   0,  0,  0,  0,    0,  0,  0,  0
    .byte $10,$10,$10,$10,  $10,$10,$10,$10
    .byte $10,$10,$10,$10,  $10,$10,$10,$10

    org $FFFC
    .word Reset
    .word Reset
