; ---------------------------------------------------------------------------
; Diagnostic ROM -- what does a lane boundary cost, and where does it put the
; car, for every x from 0 to 159?
;
; QUESTION: the lane-crossing design puts every car on P1, placed again at each
; lane that has traffic, and lets a car stand anywhere from x = 0 to 159.
; PosObjectX spends a THIRD line for any x of 150 or more (measured 2026-12-17,
; docs/kernel-measurements.md, "PosObjectX spends three lines"), so a car
; driving off the right edge would make a 263-line frame. PosLaneX, below, is
; the lane routine the design proposes. Does it hold the boundary to two lines
; at every x, and does it land the car where PosObjectX would have?
;
; ONE MECHANISM: one boundary, nothing else. Two flat lanes of colour, A above
; and B below, and the boundary between them exactly as the lane kernel has it:
;
;   lines   0-95   lane A, COLUBK only. Its LAST line, 95, has spare time and
;                  loads the car's x, then calls PosLaneX, whose HMCLR and path
;                  choice are on that line
;   line   96      boundary line 1: the divide loop and the RESP1 strobe
;   line   97      boundary line 2: HMOVE at cycle 3, then COLUBK = $00 (black),
;                  COLUP1 and NUSIZ1, all in this line's blank
;   lines  98-191  lane B: GRP0 = GRP1 = $80, so drawn() sees both players
;
; P0 stands in for the frog. It is placed ONCE, in vertical blank, at FROG_X,
; with PosObjectX, and drawn only in lane B. PosLaneX opens with HMCLR, so line
; 97's HMOVE must not move it: ball-in-vblank.asm's mechanism, for P0.
;
; PREDICTIONS, written before the run (2026-12-20). Derived from PosObjectX's
; measured cycle schedule; the spike that motivated this was a throwaway ROM
; and is not the evidence.
;
;   frame          262 lines, 3/37/192/30, for EVERY x from 0 to 159
;   strobe         RESP1 on visible line 96, at colour clock 3 * (5k + 18),
;                  k = floor(x / 15) + 1: clock 204 at x = 149, 219 at 150-159
;   HMOVE          visible line 97, colour clock 6 (cycle 3), at x = 149 and
;                  at x = 150 alike; the same clock PosObjectX's HMOVE has
;   boundary       2 lines: lane A's last line is 95, lane B's first is 98
;   car            P1's first pixel (x + 3) mod 160 for every x: 0..156 land at
;                  3..159, and 157, 158, 159 land at 0, 1, 2
;   frog           P0 at FROG_X + 3 = 79 on every line of lane B, every x
;
; KNOWN-POSITIVES, which the tests build from this source with fixtureSource:
;
;   - PosObjectX in PosLaneX's place, at x = 150: 263 lines (visible 193),
;     the measured three-line case. At x = 149 the same swap gives 262, so the
;     swap alone adds nothing.
;   - PosLaneX without the `nop` ahead of RESP1: the strobe 2 cycles early, the
;     car 6 pixels left of x + 3.
;   - PosLaneX without its HMCLR: HMP0 still holds FROG_X's fine move, "left
;     5" for 76, so line 97's HMOVE moves P0 to 74.
;   - the far path with a second `nop`: HMOVE at clock 12, not 6.
;
; SWEEP: CAR_X is patched by packages/emulator/test/positioning-gap.test.ts.
; ---------------------------------------------------------------------------

    processor 6502
    include "vcs.h"

CAR_X        = 0
FROG_X       = 76           ; the design's frog, at its starting x
TOP_LINES    = 96           ; lane A: lines 0-95
BOTTOM_LINES = 94           ; lane B: lines 98-191. 96 + 2 + 94 = 192
LANE_A       = $04
LANE_B       = $06
CAR_COLOUR   = $46
FROG_COLOUR  = $C8
CAR_NUSIZ    = $00          ; one copy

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
    ; --- VSYNC: 3 lines ------------------------------------------------------
    lda #2
    sta VSYNC
    sta WSYNC
    sta WSYNC
    sta WSYNC
    lda #0
    sta VSYNC

    ; --- VBLANK: 37 lines, 2 of them placing the frog -------------------------
    lda #2
    sta VBLANK
    lda #0
    sta GRP0                ; in blank: drawn() refuses a mid-line GRP write
    sta GRP1
    lda #LANE_A
    sta COLUBK
    lda #FROG_COLOUR
    sta COLUP0
    lda #FROG_X
    ldx #0
    jsr PosObjectX          ; leaves HMP0 holding FROG_X's fine move
    lda #0                  ; survives the loop; WSYNC does not touch A
    ldx #34                 ; 37 - 2 - the WSYNC below
.vblank
    sta WSYNC
    dex
    bne .vblank
    sta WSYNC
    sta VBLANK              ; blanking off: visible line 0

    ; --- lane A: lines 0-95 --------------------------------------------------
    ldx #LANE_A
    ldy #TOP_LINES - 2      ; the WSYNCs end lines 0-94; the last pass's
.laneA                      ; writes are on line 95
    sta WSYNC
    stx COLUBK
    dey
    bpl .laneA

    ; --- the boundary: lines 96 and 97 ---------------------------------------
    ; Still on line 95, the lane's last, with time to spare.
    ldx #CAR_COLOUR         ; preloaded for line 97's blank: PosLaneX keeps
    ldy #CAR_NUSIZ          ; X and Y
    lda #CAR_X
    jsr PosLaneX            ; line 96 strobes, line 97 strobes HMOVE at cycle 3
    lda #0
    sta COLUBK              ; boundary line 2 is black: it hides the HMOVE comb
    stx COLUP1
    sty NUSIZ1

    ; --- lane B: lines 98-191 ------------------------------------------------
    ldy #BOTTOM_LINES - 1
.laneB
    sta WSYNC
    lda #$80
    sta GRP0
    sta GRP1
    lda #LANE_B
    sta COLUBK
    dey
    bpl .laneB
    sta WSYNC               ; a loop exit leaves no blank: end line 191 first

    ; --- OVERSCAN: 30 lines --------------------------------------------------
    lda #2
    sta VBLANK
    lda #0
    sta GRP0
    sta GRP1
    ldx #30
.overscan
    sta WSYNC
    dex
    bne .overscan

    jmp MainLoop

; ---------------------------------------------------------------------------
; Byte for byte what positioningRoutine() in packages/runtime/src/emit.ts
; emits, align included. Used in vertical blank only.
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
; PosLaneX -- P1 at A, for ANY x from 0 to 159, in exactly two lines.
;
; Called on a lane's LAST line, which has spare time. A holds x. X and Y are
; not touched, so the caller preloads them with COLUP1 and NUSIZ1 for line 2's
; blank.
;
;   the calling line   HMCLR, then the path is chosen: x < 150, or x >= 150
;   line 1             the divide loop, then RESP1
;   line 2             HMOVE at cycle 3
;
; PosObjectX's divide loop step for step, so the strobe lands on PosObjectX's
; cycle and P1 lands at x + 3. PosObjectX stores with `sta HMP0,x / sta
; RESP0,x`, 4 cycles each. Here `sta HMP1 / nop / sta RESP1` is 3 + 2 + 3, so
; RESP1 completes on the same cycle, 5k + 19, and X stays free.
;
; At x >= 150 the divide loop runs eleven times and RESP1 completes on cycle
; 74. A `sta WSYNC` after it would land on cycle 76, which is the NEXT line, and
; halt to the end of that one: PosObjectX's third line. The far path leaves the
; WSYNC out. One `nop` is the two cycles to the line's end, and HMOVE is
; strobed on cycle 3 of line 2, where the near path strobes it.
;
; HMCLR clears every motion register, so the HMOVE on line 2 moves P1 alone:
; the frog's P0, placed once, stays where it is.
; ---------------------------------------------------------------------------
    align 16
PosLaneX subroutine
    sta HMCLR               ; on the lane's last line, never an HMOVE line
    cmp #150
    bcs .far                ; chosen here, where there is time to choose
    sta WSYNC               ; line 1
    sec
.divide
    sbc #15
    bcs .divide
    eor #7
    asl
    asl
    asl
    asl
    sta HMP1                ; 3
    nop                     ; 2: RESP1 completes on PosObjectX's cycle
    sta RESP1               ; 3
    sta WSYNC               ; line 2
    sta HMOVE               ; cycle 3
    rts
.far
    sta WSYNC               ; line 1
    sec
.farDivide
    sbc #15
    bcs .farDivide          ; eleven passes for every x from 150 to 159
    eor #7
    asl
    asl
    asl
    asl
    sta HMP1
    nop
    sta RESP1               ; completes on cycle 74
    nop                     ; cycles 75 and 76: the end of line 1
    sta HMOVE               ; cycle 3 of line 2, with no WSYNC
    rts

    org $FFFC
    .word Reset
    .word Reset
