; ---------------------------------------------------------------------------
; Kernel-shape fixture -- shape (b): a TWO-LINE field kernel drawing two
; paddles from table art and a full-resolution ball.
;
; Rally's design, open question 1, measured beside paddles-and-ball-1line.asm.
; Its rows above the field are that fixture's, unchanged: the same vertical
; blank, top band and boundary, so the two differ only in the field loop.
;
; QUESTION: in a two-line kernel, how many cycles does each line of the pair
; leave free once two paddles drawn from arbitrary table art and the ball are
; paid for? The design's case for (b) is reuse: the same entry would give
; tank-arena its missiles, which need roughly 24 cycles on a line. Each line is
; scored on its own, because 152 cycles in a pair is not a constraint any
; single line can spend.
;
; THE SHAPE. Line A writes GRP0, GRP1 and ENABL in its blank and computes paddle
; 0 for the next pair and the ball for line B. Line B writes ENABL alone and
; computes paddle 1 for the next pair and the ball for the next line A. So the
; paddles change every second line -- half resolution -- while the ball is
; recomputed every line and keeps full resolution, for 22 cycles a line that a
; half-resolution ball would not spend. The paddles use tank-arena's branching
; range test and an H-byte table: arbitrary art, H bytes of ROM.
;
; PREDICTION, written before the run. Worst case, both paddles inside their
; range on the same pair:
;
;   line A   sta WSYNC 3, three hblank writes 18, stx lineTmp 3, ball 16,
;            paddle 0 23 (17 outside it), dex 2                  = 65, 11 free
;   line B   sta WSYNC 3, ENABL 6, ball 16, paddle 1 24 (18 outside it),
;            dex 2, bne 3                                        = 54, 22 free
;
; Paddle 1 is one cycle dearer than paddle 0: it reads line A's counter back
; from lineTmp (lda zp, 3) where paddle 0 has it in X (txa, 2).
;
;   boundary (n = 2)      6 lines  = repositionLines(2)
;   entry                 1 line
;   field loop          172 lines  = 86 pairs. The ledger's 173 is ODD and a
;                                    pair cannot be split, so the loop rounds
;                                    DOWN to an even span and the odd line is
;                                    spent blank after the exit. A two-line
;                                    entry needs the ledger to give it an even
;                                    span, or to charge the remainder.
;   frame               262 lines, split 3/37/192/30
;
; THE VERTICAL MODEL. X still counts DOWN ONE PER LINE, so every y stays in
; lines and the compiler's single y model survives; X is even on line A. A
; paddle is computed only on line A, from that line's counter, and renders on
; the next pair: paddle 0 at y covers line-A counters y..y+15, and only the
; EVEN ones exist, so it renders on 8 pairs. y = 99 and y = 100 both render
; on counters 97..112; 101 and 102 both render one pair higher, on 99..114.
; Half resolution, in a full-resolution coordinate. Rows are sampled every
; second table entry, so 16 rows of art show 8 of them, each twice: art must
; be authored in row pairs. The ball is computed every line and renders on
; y-1..y+2, exactly as in shape (a).
;
; THE ANSWER, as a whole-screen colour: CXP0FB D6, red on contact.
;
;   ball at y touches paddle 0 at 100  iff  y-1..y+2 meets 97..112
;                                       iff  95 <= y <= 113
;   predicted: 94 black, 95 red, 113 red, 114 black
;
; Both edges sit two lines lower than shape (a)'s, which is the quantisation
; showing: at an even y the paddle renders from y-3 rather than y-1.
;
; SWEEP: BALL_Y is patched by packages/emulator/test/kernel-fixtures.test.ts.
; ---------------------------------------------------------------------------


    processor 6502
    include "vcs.h"

BALL_Y       = 105          ; default: on the same lines as both paddles
P0_X         = 16           ; rally's paddle0
P1_X         = 140          ; rally's paddle1
P0_Y         = 100
P1_Y         = 100          ; level with paddle 0, so every object is drawn
                            ; on some common lines
BALL_X       = 20           ; lands at 22-23, over paddle 0's lit columns:
                            ; P0 lands at 19, and $18 lights 22 and 23
P0_HUD_X     = 60           ; rally's score glyphs, positioned in vertical
P1_HUD_X     = 92           ; blank ahead of the ball as the compiler will
PADDLE_ART   = $18          ; ...XX...
PADDLE_H     = 16
BALL_H       = 4
TOP_LINES    = 12           ; stands in for rally's HUD band
FIELD_LINES  = 172          ; 192 - TOP_LINES - repositionLines(2) - 1 entry
                            ; is 173, rounded DOWN to a whole number of
                            ; pairs; the odd line is spent after the exit
RED          = $44
BLACK        = $00

gfx0         = $80          ; per-line values, computed one line ahead
gfx1         = $81
enbl         = $82
paddle0X     = $83
paddle1X     = $84
paddle0Y     = $85
paddle1Y     = $86
ballY        = $87
lineTmp      = $88          ; line A's counter, kept for line B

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

    lda #P0_X               ; RAM, so the boundary loads x from zero page: the
    sta paddle0X            ; 261-clock gap the compiler's transition has
    lda #P1_X
    sta paddle1X
    lda #P0_Y
    sta paddle0Y
    lda #P1_Y
    sta paddle1Y
    lda #BALL_Y
    sta ballY

    lda #$46
    sta COLUP0
    lda #$86
    sta COLUP1
    lda #$0E
    sta COLUPF              ; the ball takes the PLAYFIELD's colour
    lda #$10
    sta CTRLPF              ; ball size 2 (D4-D5), no playfield
    lda #BLACK
    sta COLUBK

MainLoop
    ; --- VSYNC: 3 lines ---
    lda #2
    sta VSYNC
    sta WSYNC
    sta WSYNC
    sta WSYNC
    lda #0
    sta VSYNC

    ; --- VBLANK: 37 lines, positionLines(3) = 8 of them positioning ---
    ; The HUD glyphs, then the ball, which no band above the field draws and
    ; so is placed once, here, where the comb costs nothing.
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
    lda #BALL_X
    ldx #4                  ; HMBL / RESBL
    jsr PosObjectX
    ldx #29                 ; 37 - 8
.vblank
    sta WSYNC
    dex
    bne .vblank
    lda #0
    sta VBLANK              ; marks the top band's first line in the trace

    ; --- top band: 12 lines, standing in for the HUD ---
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
    sta WSYNC               ; absorb the comb on a line with nothing drawn

    ; --- field: the entry line ---
    ; Nothing is drawn on this line: the loop's first pass writes what is
    ; primed here, and computes the first pair that can show anything.
    lda #0
    sta gfx0
    sta gfx1
    sta enbl
    sta GRP0                ; marks the entry line in the trace
    sta GRP1
    sta ENABL
    ldx #FIELD_LINES

Field
    sta WSYNC               ; ---- line A: X is even ----
    lda gfx0                ; three hblank writes, from values computed on
    sta GRP0                ; the previous pair (paddles) and line (ball)
    lda gfx1
    sta GRP1
    lda enbl
    sta ENABL
    stx lineTmp             ; line A's counter, for paddle 1 on line B

    txa                     ; ball, for line B
    sec
    sbc ballY
    cmp #BALL_H
    lda #0
    adc #$FF
    sta enbl

    txa                     ; paddle 0, for the next pair
    sec
    sbc paddle0Y
    cmp #PADDLE_H
    bcs .p0blank
    tay
    lda PaddleGfx,y
    jmp .p0store
.p0blank
    lda #0
.p0store
    sta gfx0
    dex

    sta WSYNC               ; ---- line B ----
    lda enbl
    sta ENABL

    txa                     ; ball, for the next line A
    sec
    sbc ballY
    cmp #BALL_H
    lda #0
    adc #$FF
    sta enbl

    lda lineTmp             ; paddle 1, for the next pair, from line A's
    sec                     ; counter so both paddles share one quantisation
    sbc paddle1Y
    cmp #PADDLE_H
    bcs .p1blank
    tay
    lda PaddleGfx,y
    jmp .p1store
.p1blank
    lda #0
.p1store
    sta gfx1

    dex
    bne Field
FieldEnd

    ; A loop exit leaves no horizontal blank, so end the line before clearing.
    sta WSYNC

    ; The odd line the ledger's 173 leaves over: drawn blank, inside the
    ; visible region, and the last line of it.
    lda #0
    sta GRP0
    sta GRP1
    sta ENABL
    sta WSYNC

    ; --- OVERSCAN: 30 lines, and the answer ---
    lda #2
    sta VBLANK

    lda #BLACK
    bit CXP0FB              ; D6 is the ball / P0 pair
    bvc .noContact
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
; emits, align included.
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


; ---------------------------------------------------------------------------
; The paddle's art, bottom row first, H bytes. Aligned so the 16 bytes never
; straddle a page and `lda PaddleGfx,y` costs 4 cycles for every row.
; ---------------------------------------------------------------------------
    align 16
PaddleGfx
    .byte PADDLE_ART, PADDLE_ART, PADDLE_ART, PADDLE_ART
    .byte PADDLE_ART, PADDLE_ART, PADDLE_ART, PADDLE_ART
    .byte PADDLE_ART, PADDLE_ART, PADDLE_ART, PADDLE_ART
    .byte PADDLE_ART, PADDLE_ART, PADDLE_ART, PADDLE_ART
PaddleGfxEnd

    org $FFFC
    .word Reset
    .word Reset
