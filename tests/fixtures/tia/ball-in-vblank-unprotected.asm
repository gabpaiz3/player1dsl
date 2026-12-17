; ---------------------------------------------------------------------------
; KNOWN-POSITIVE for ball-in-vblank.asm -- that ROM with PosObjectX's
; `sta HMCLR` deleted, and nothing else changed.
;
; Read ball-in-vblank.asm for the question, the setup and the prediction. This
; ROM is predicted BLACK at BL_X = 0 and 1, where that one is red: without
; HMCLR the ball's HMBL survives vertical blank, and the boundary's two HMOVEs
; apply it twice more (x = 0: left 6, twice, 2 -> 150; x = 1: left 5, twice,
; 3 -> 153). If this ROM paints red, the pair cannot see the mechanism.
;
; ---- the original header follows ----
;
; Diagnostic ROM -- does a visible band boundary move a ball that was placed in
; vertical blank?
;
; QUESTION: rally places its ball ONCE, in vertical blank, and repositions only
; the two paddles at the visible boundary below its HUD (n = 2 rather than 3,
; three visible lines saved). One HMOVE moves every object whose HMxx is set,
; measured 2026-08-30. The ball's own call leaves HMBL holding its fine
; adjustment, and the boundary strobes HMOVE twice. What protects the ball is
; the `sta HMCLR` that opens every PosObjectX call. Does it?
;
; THE SHAPE IS RALLY'S, call for call, as the compiler will emit it:
;
;   vertical blank   P0, WSYNC, P1, WSYNC, ball   x from immediates (the HUD
;                                                 glyphs, then the ball LAST,
;                                                 so HMBL is still set when
;                                                 vertical blank ends)
;   top band         12 lines, standing in for the HUD
;   boundary         P0, WSYNC, P1, WSYNC (comb)  x from zero page, like the
;                                                 paddles' RAM positions
;   bottom band      ball and the probe block lit
;
; SETUP: collide-ball.asm's probe, unchanged. PF0 D4 lights screen pixels 0-3,
; the ball is one pixel wide (CTRLPF size bits 0), CXBLPF D7 is read in
; overscan, red on contact. The ball and the block are lit ONLY below the
; boundary, so the latch cannot be set before the boundary has had its chance
; to move the ball. GRP0 and GRP1 stay 0: the paddles are positioned, never
; drawn, and cannot touch anything.
;
; PREDICTION, written before the run:
;
;   the boundary leaves the ball alone   ->  flip at BL_X = 2, exactly as
;                                            collide-ball.asm: red at 0 and 1
;                                            (lands at x + 2 = 2, 3), black at 2
;   the boundary moves the ball          ->  some other flip
;
; KNOWN-POSITIVE: ball-in-vblank-unprotected.asm is this ROM with PosObjectX's
; `sta HMCLR` deleted and nothing else. There HMBL survives into the boundary
; and both of its HMOVEs apply it again: x = 0 carries "left 6" and should land
; 2 - 12, wrapping to 150; x = 1 carries "left 5" and should land 3 - 10,
; wrapping to 153. Black at both. Without that ROM, red here would be equally
; what a fixture that cannot see the mechanism paints.
;
; SWEEP: BL_X is patched by packages/emulator/test/kernel-fixtures.test.ts.
; ---------------------------------------------------------------------------

    processor 6502
    include "vcs.h"

BL_X        = 0
P0_HUD_X    = 60            ; rally's score p0
P1_HUD_X    = 92            ; rally's score p1
TOP_LINES   = 12
RED         = $44
BLACK       = $00

paddle0X    = $80
paddle1X    = $81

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

    lda #16                 ; rally's paddle positions, held in RAM so the
    sta paddle0X            ; boundary loads them from zero page, which is the
    lda #140                ; 261-clock gap the compiler's transition has
    sta paddle1X

    lda #$0E                ; the ball takes the PLAYFIELD's colour
    sta COLUPF
    lda #BLACK
    sta COLUBK
    lda #0
    sta CTRLPF              ; no REF, ball width 1

MainLoop
    ; --- VSYNC: 3 WSYNCs ---
    lda #2
    sta VSYNC
    sta WSYNC
    sta WSYNC
    sta WSYNC
    lda #0
    sta VSYNC

    ; --- VBLANK: 37 WSYNCs, positionLines(3) = 8 of them positioning ---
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
    lda #BL_X
    ldx #4                  ; object index 4: HMBL and RESBL
    jsr PosObjectX          ; LAST, so HMBL is still set below

    ldx #29                 ; 37 - 8
.blank
    sta WSYNC
    dex
    bne .blank
    lda #0
    sta VBLANK

    ; --- top band: 12 lines, nothing lit ---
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
    sta WSYNC               ; absorb the comb

    ; --- bottom band: 174 lines, ball and block lit ---
    lda #$10
    sta PF0
    lda #$02
    sta ENABL               ; D1 enables the ball
    ldx #174                ; 192 - 12 - 6
.bottom
    sta WSYNC
    dex
    bne .bottom

    lda #0
    sta ENABL
    sta PF0

    ; --- OVERSCAN: 30 WSYNCs, and the answer ---
    lda #2
    sta VBLANK

    lda #BLACK
    bit CXBLPF              ; D7 is the ball/playfield pair
    bpl .noContact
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
; emits, align included, LESS its first instruction.
; ---------------------------------------------------------------------------
    align 16
PosObjectX subroutine
                            ; `sta HMCLR` DELETED: the known-positive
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
