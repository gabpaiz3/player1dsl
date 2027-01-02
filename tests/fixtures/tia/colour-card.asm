; ---------------------------------------------------------------------------
; The TIA's 128 colours, one a line, as the background of the whole line.
;
; What packages/playtest/src/look-palette.ts was measured from: lines 40 to 167 of the frame
; are $00, $02 ... $FE in order, and 168 to 231 are black. COLUBK is stored in horizontal
; blank, so nothing here depends on where on a line a store lands.
; ---------------------------------------------------------------------------

    processor 6502
    include "vcs.h"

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

    ldx #36                 ; 36 here and one below: 37 of vertical blank
.blank
    sta WSYNC
    dex
    bne .blank
    ldy #0
    sta WSYNC
    sty COLUBK
    sty VBLANK

.colours                    ; each pass ends its line and colours the next
    iny
    iny
    beq .rest
    sta WSYNC
    sty COLUBK
    jmp .colours

.rest
    ldx #64
    lda #0
.black
    sta WSYNC
    sta COLUBK
    dex
    bne .black

    sta WSYNC
    lda #2
    sta VBLANK
    ldx #30
.overscan
    sta WSYNC
    dex
    bne .overscan
    jmp MainLoop

    org $FFFC
    .word Reset
    .word Reset
