; ---------------------------------------------------------------------------
; Known-positive -- the reference lane kernel with the SPIKE's centring, so an
; odd spare row goes ABOVE the art instead of below it.
;
; examples/frog-crossing/reference/lanes.asm with one line changed: ODD_ROW is
; 0 rather than 1. packages/emulator/test/lanes-reference.test.ts asserts that
; this is the only difference, once comments are set aside. Everything the
; reference's header says about the frame, the boundaries and the geometry is
; true here, except where the art sits in a lane whose spare rows are odd.
;
; WHY IT EXISTS. The design's picture puts the odd spare row BELOW, so the
; bottom row of every lane is blank. The TIA goes on drawing the last GRP0 and
; GRP1 it was given, and a boundary writes neither, so a lane whose last row
; is lit smears that row through both boundary lines below it. Review measured
; the consequence on the spike: the P0/P1 latch reported contacts that did not
; happen. Tests that hold the reference to the picture must reject this ROM,
; or they cannot tell the picture from the spike.
;
; PREDICTIONS, written before the run (2026-12-20):
;
;   17-line lanes  9 spare rows, 5 above and 4 below: art on lane lines 5-12,
;                  not 4-11. The last line is still blank, so nothing smears
;   lane 7         1 spare row, above: art on lines 1-8 (frame lines 147-154),
;                  so the lane's LAST line, 154, draws the art's bottom row
;   boundary       155 and 156 hold GRP1 = the car's row 7, $66, and, with the
;                  frog in lane 7, GRP0 = the frog's row 7, $C3
;   latch          the frog in lane 7 with lane 7's car away from it, and lane
;                  8's car at the frog's x: SET, because on line 156 P1 is
;                  already at lane 8's x and both smeared rows are lit there
;                  ($C3 and $66 share D6 and D1). The reference: clear
;   start lane     10 spare rows split evenly: lines 5-12 either way
;   frame          262 lines, 3/37/192/30: the centring moves no line
; ---------------------------------------------------------------------------

    processor 6502
    include "vcs.h"

; --- Layout ------------------------------------------------------------------
LANE_H       = 17           ; every unsized lane
LANE7_H      = 9            ; lane 7, `height 9`
START_H      = 18           ; the start takes the spare line
ART_H        = 8            ; frog and car alike
ODD_ROW      = 0            ; 1: an odd spare row goes BELOW the art (the
                            ; picture). 0 puts it above (the spike):
                            ; tests/fixtures/lanes/spare-above.asm
HUD0_X       = 60           ; the score digits' columns
HUD1_X       = 92

; --- Palette -----------------------------------------------------------------
BACKGROUND   = $00          ; night: the scene's background, behind the HUD
HUD_COLOUR   = $0E
GRASS        = $D2          ; goal and start
ASPHALT      = $04
TARMAC       = $06
VERGE        = $C4          ; lane 4, which has no traffic
FROG_COLOUR  = $C8
RED          = $46
YELLOW       = $1E
BLUE         = $86
HIT_COLOUR   = $44          ; the HUD's background after a contact, SHOW_HIT 1
SHOW_HIT     = 0            ; 0 in the reference. Stella's variants set 1

; --- Default case: the design's example --------------------------------------
FROG_X       = 76           ; 0-149: the frog is placed with PosObjectX
FROG_LANE    = 9            ; the start
CAR_X_1      = 0            ; 0-159: cars are placed with PosLaneX
CAR_X_2      = 20
CAR_X_3      = 40
CAR_X_5      = 80
CAR_X_6      = 100
CAR_X_7      = 120
CAR_X_8      = 140
P0_SCORE     = 0
P1_SCORE     = 0

; --- RAM ---------------------------------------------------------------------
    seg.u variables
    org $80
frog_x      ds 1            ; $80
frog_lane   ds 1            ; $81 0 at the top, 9 the start
traffic_x_1 ds 1            ; $82 one car x a traffic lane, by lane index
traffic_x_2 ds 1            ; $83
traffic_x_3 ds 1            ; $84
traffic_x_5 ds 1            ; $85 (lane 4 has no traffic)
traffic_x_6 ds 1            ; $86
traffic_x_7 ds 1            ; $87
traffic_x_8 ds 1            ; $88
p0_score    ds 1            ; $89 one digit, 0-9
p1_score    ds 1            ; $8A
hit         ds 1            ; $8B 1 if P0 and P1 overlapped last frame
frogPtr     ds 2            ; $8C GRP0's art for the lane being drawn
carPtr      ds 2            ; $8E GRP1's
digit0Ptr   ds 2            ; $90
digit1Ptr   ds 2            ; $92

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

    lda #FROG_X
    sta frog_x
    lda #FROG_LANE
    sta frog_lane
    lda #CAR_X_1
    sta traffic_x_1
    lda #CAR_X_2
    sta traffic_x_2
    lda #CAR_X_3
    sta traffic_x_3
    lda #CAR_X_5
    sta traffic_x_5
    lda #CAR_X_6
    sta traffic_x_6
    lda #CAR_X_7
    sta traffic_x_7
    lda #CAR_X_8
    sta traffic_x_8
    lda #P0_SCORE
    sta p0_score
    lda #P1_SCORE
    sta p1_score

MainLoop
    ; --- VSYNC: 3 lines ------------------------------------------------------
    lda #2
    sta VSYNC
    sta WSYNC
    sta WSYNC
    sta WSYNC
    lda #0
    sta VSYNC

    ; --- VBLANK: 37 lines ----------------------------------------------------
    ; Line 3. The lanes' leftovers, undone before the HUD: lane 8 left NUSIZ1
    ; at two wide copies, COLUBK at the start's grass, and P1 at lane 8's car.
    lda #2
    sta VBLANK
    lda #0
    sta GRP0                ; in this line's blank, as every GRP write is
    sta GRP1
    sta NUSIZ1              ; one copy, for the digit
    ldx hit
    lda HudBackground,x     ; the scene's background, or red after a contact
    sta COLUBK              ; when SHOW_HIT is 1
    lda #>Art
    sta frogPtr+1           ; every art pointer is on the art page
    sta carPtr+1
    sta WSYNC

    ; Line 4. Each score digit to a font pointer, as the compiler does it.
    lda p0_score
    asl
    asl
    asl                     ; digit * 8 bytes per glyph
    clc
    adc #<DigitFont
    sta digit0Ptr
    lda #>DigitFont
    adc #0
    sta digit0Ptr+1
    lda p1_score
    asl
    asl
    asl
    clc
    adc #<DigitFont
    sta digit1Ptr
    lda #>DigitFont
    adc #0
    sta digit1Ptr+1

    ; Lines 4-9. P0 and P1 at the digits' columns, one line between the calls.
    lda #HUD0_X
    ldx #0
    jsr PosObjectX
    sta WSYNC               ; keep HMCLR off the HMOVE line
    lda #HUD1_X
    ldx #1
    jsr PosObjectX
    lda #0                  ; survives the loop below; WSYNC does not touch A
    ldx #30                 ; 37 - 6 - the WSYNC below
.vblank
    sta WSYNC
    dex
    bne .vblank
    sta WSYNC
    sta VBLANK              ; blanking off; the visible region starts here

    ; === HUD: visible lines 0-11 =============================================
    ; The compiler's bcd-score-band, write for write: 2 blank lines, the 8
    ; glyph rows, a line to clear GRP0 and GRP1. Its last WSYNC ends line 11.
    lda #$00
    sta PF0
    sta PF1
    sta PF2
    lda #HUD_COLOUR
    sta COLUP0
    sta COLUP1
    ldx #2
.hudTop
    sta WSYNC
    dex
    bne .hudTop
    ldy #0
.hudRow
    sta WSYNC
    lda (digit0Ptr),y
    sta GRP0
    lda (digit1Ptr),y
    sta GRP1
    iny
    cpy #8
    bne .hudRow
    sta WSYNC               ; the row loop leaves no blank; clear on a fresh line
    lda #$00
    sta GRP0
    sta GRP1
    sta WSYNC

    ; === After the HUD: lines 12, 13 and 14 ==================================
    ; Line 12. The frog is placed ONCE, here, for every lane: P0 never moves
    ; down the screen. PosObjectX's first WSYNC spends this whole line.
    lda #FROG_COLOUR
    sta COLUP0
    lda frog_x
    ldx #0
    jsr PosObjectX          ; line 13 strobes RESP0; line 14 strobes HMOVE
    lda #0
    sta COLUBK              ; line 14 is black: it carries the HMOVE comb

    ; Lane 0 -- goal, no traffic. Set on line 14.
    lda #<Blank
    sta carPtr
    lda #<Blank
    ldy frog_lane
    cpy #0
    bne .frog0
    lda #<FROG_17
.frog0
    sta frogPtr
    ldx #GRASS
    ldy #LANE_H - 1
    jsr LaneLines           ; lines 15-31

    ; Lane 1 -- traffic, one copy. Boundary 32, 33.
    ldx #RED
    ldy #$00
    lda traffic_x_1
    jsr PosLaneX            ; line 32 strobes RESP1; line 33 strobes HMOVE
    lda #0
    sta COLUBK              ; boundary line 2: black, in blank
    stx COLUP1
    sty NUSIZ1
    lda #<CAR_17
    sta carPtr
    lda #<Blank
    ldy frog_lane
    cpy #1
    bne .frog1
    lda #<FROG_17
.frog1
    sta frogPtr
    ldx #ASPHALT
    ldy #LANE_H - 1
    jsr LaneLines           ; lines 34-50

    ; Lane 2 -- traffic, two copies close. Boundary 51, 52.
    ldx #YELLOW             ; lane 2's car colour
    ldy #$01
    lda traffic_x_2
    jsr PosLaneX
    lda #0
    sta COLUBK
    stx COLUP1
    sty NUSIZ1
    lda #<CAR_17
    sta carPtr
    lda #<Blank
    ldy frog_lane
    cpy #2
    bne .frog2
    lda #<FROG_17
.frog2
    sta frogPtr
    ldx #TARMAC
    ldy #LANE_H - 1
    jsr LaneLines           ; lines 53-69

    ; Lane 3 -- traffic, two copies medium. Boundary 70, 71.
    ldx #BLUE               ; lane 3's car colour
    ldy #$02
    lda traffic_x_3
    jsr PosLaneX
    lda #0
    sta COLUBK
    stx COLUP1
    sty NUSIZ1
    lda #<CAR_17
    sta carPtr
    lda #<Blank
    ldy frog_lane
    cpy #3
    bne .frog3
    lda #<FROG_17
.frog3
    sta frogPtr
    ldx #ASPHALT
    ldy #LANE_H - 1
    jsr LaneLines           ; lines 72-88

    ; Lane 4 -- NO traffic, so no boundary. Set on lane 3's last line, 88.
    lda #<Blank
    sta carPtr
    lda #<Blank
    ldy frog_lane
    cpy #4
    bne .frog4
    lda #<FROG_17
.frog4
    sta frogPtr
    ldx #VERGE              ; lane 4's colour
    ldy #LANE_H - 1
    jsr LaneLines           ; lines 89-105

    ; Lane 5 -- traffic, one copy. Boundary 106 (in lane 4's colour), 107.
    ldx #YELLOW
    ldy #$00
    lda traffic_x_5
    jsr PosLaneX
    lda #0
    sta COLUBK
    stx COLUP1
    sty NUSIZ1
    lda #<CAR_17
    sta carPtr
    lda #<Blank
    ldy frog_lane
    cpy #5
    bne .frog5
    lda #<FROG_17
.frog5
    sta frogPtr
    ldx #TARMAC
    ldy #LANE_H - 1
    jsr LaneLines           ; lines 108-124

    ; Lane 6 -- traffic, three copies medium. Boundary 125, 126.
    ldx #BLUE
    ldy #$06
    lda traffic_x_6
    jsr PosLaneX
    lda #0
    sta COLUBK
    stx COLUP1
    sty NUSIZ1
    lda #<CAR_17
    sta carPtr
    lda #<Blank
    ldy frog_lane
    cpy #6
    bne .frog6
    lda #<FROG_17
.frog6
    sta frogPtr
    ldx #ASPHALT
    ldy #LANE_H - 1
    jsr LaneLines           ; lines 127-143

    ; Lane 7 -- traffic, one copy, height 9. Boundary 144, 145.
    ldx #RED
    ldy #$00
    lda traffic_x_7
    jsr PosLaneX
    lda #0
    sta COLUBK
    stx COLUP1
    sty NUSIZ1
    lda #<CAR_9
    sta carPtr
    lda #<Blank
    ldy frog_lane
    cpy #7
    bne .frog7
    lda #<FROG_9
.frog7
    sta frogPtr
    ldx #TARMAC
    ldy #LANE7_H - 1
    jsr LaneLines           ; lines 146-154

    ; Lane 8 -- traffic, two copies wide. Boundary 155, 156.
    ldx #YELLOW
    ldy #$04
    lda traffic_x_8
    jsr PosLaneX
    lda #0
    sta COLUBK
    stx COLUP1
    sty NUSIZ1
    lda #<CAR_17
    sta carPtr
    lda #<Blank
    ldy frog_lane
    cpy #8
    bne .frog8
    lda #<FROG_17
.frog8
    sta frogPtr
    ldx #ASPHALT
    ldy #LANE_H - 1
    jsr LaneLines           ; lines 157-173

    ; Lane 9 -- start, no traffic, so no boundary. Set on line 173.
    lda #<Blank
    sta carPtr
    lda #<Blank
    ldy frog_lane
    cpy #9
    bne .frog9
    lda #<FROG_18
.frog9
    sta frogPtr
    ldx #GRASS
    ldy #START_H - 1
    jsr LaneLines           ; lines 174-191

    ; The last lane line is 191, the last visible line. A loop exit leaves no
    ; horizontal blank, so end that line first.
    sta WSYNC

    ; --- OVERSCAN: 30 lines --------------------------------------------------
    lda #2
    sta VBLANK
    lda #0
    sta GRP0
    sta GRP1
    lda CXPPMM              ; D7: P0 and P1 overlapped this frame
    asl                     ; D7 into C
    lda #0
    rol                     ; 1 on contact, else 0
    sta hit
    sta CXCLR
    ldx #30
.overscan
    sta WSYNC
    dex
    bne .overscan

    jmp MainLoop

; ---------------------------------------------------------------------------
; The lane loop: H lines of one lane, X = its colour, Y = H - 1.
; 19 cycles of horizontal-blank writes a line, then 5 of loop. Returns on the
; lane's last line, with that line's writes done and time to spare on it.
; Sixteen bytes, aligned to sixteen, so it cannot straddle a page.
; ---------------------------------------------------------------------------
    align 16
LaneLines subroutine
.line
    sta WSYNC               ;  3  ends the previous line
    lda (frogPtr),y         ;  5  never crosses: see the art page
    sta GRP0                ;  3  cycle 8
    lda (carPtr),y          ;  5
    sta GRP1                ;  3  cycle 16
    stx COLUBK              ;  3  cycle 19, every row edge to edge
    dey                     ;  2
    bpl .line               ;  3
.done
    rts

; ---------------------------------------------------------------------------
; Byte for byte what positioningRoutine() in packages/runtime/src/emit.ts
; emits, align included. The HUD's digits in vertical blank, and the frog.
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
; tests/fixtures/tia/lane-position.asm measures it alone; this is that copy.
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

; ---------------------------------------------------------------------------
; The HUD's background, indexed by `hit`: the scene's, or red after a contact
; when SHOW_HIT is 1. Read in vertical blank only.
; ---------------------------------------------------------------------------
HIT_DELTA    = HIT_COLOUR - BACKGROUND
HudBackground
    .byte BACKGROUND
    .byte BACKGROUND + SHOW_HIT * HIT_DELTA

; ---------------------------------------------------------------------------
; The art page. Every pointer a lane uses, plus that lane's largest Y, stays
; on it. Art is stored BOTTOM ROW FIRST, because Y counts down.
; ---------------------------------------------------------------------------
    align 256
Art
Blank
    ds 18                   ; any lane without the frog, or without traffic
FrogArt
    .byte %11000011         ; row 7: XX....XX
    .byte %01100110         ; row 6: .XX..XX.
    .byte %00111100         ; row 5: ..XXXX..
    .byte %01111110         ; row 4: .XXXXXX.
    .byte %11111111         ; row 3: XXXXXXXX
    .byte %00111100         ; row 2: ..XXXX..
    .byte %01111110         ; row 1: .XXXXXX.
    .byte %10011001         ; row 0: X..XX..X, the top
    ds 5                    ; the rows above a frog, and below a car
CarArt
    .byte %01100110         ; row 7: .XX..XX.
    .byte %11000011         ; row 6: XX....XX
    .byte %11111111         ; row 5: XXXXXXXX
    .byte %11111111         ; row 4
    .byte %11111111         ; row 3
    .byte %11111111         ; row 2
    .byte %01111110         ; row 1: .XXXXXX.
    .byte %00111100         ; row 0: ..XXXX.., the top
    ds 5                    ; the rows above a car
ArtEnd

; The rows below the art in each lane height, and the pointers that put them
; there. BELOW = (SPARE + ODD_ROW) / 2, rounded down.
SPARE_17     = LANE_H - ART_H + ODD_ROW
BELOW_17     = SPARE_17 / 2         ; 5 (ODD_ROW 0: 4)
SPARE_9      = LANE7_H - ART_H + ODD_ROW
BELOW_9      = SPARE_9 / 2          ; 1 (ODD_ROW 0: 0)
SPARE_18     = START_H - ART_H + ODD_ROW
BELOW_18     = SPARE_18 / 2         ; 5 either way: 10 spare rows split evenly
FROG_17      = FrogArt - BELOW_17
FROG_9       = FrogArt - BELOW_9
FROG_18      = FrogArt - BELOW_18
CAR_17       = CarArt - BELOW_17
CAR_9        = CarArt - BELOW_9

; ---------------------------------------------------------------------------
; Digit font: ten 8-row glyphs, top row first, copied from tank-arena's
; reference, the same bytes the compiler emits. Page-aligned so
; `lda (digitPtr),y` never crosses a page.
; ---------------------------------------------------------------------------
    align 256
DigitFont
    .byte %00111100         ; 0
    .byte %01100110
    .byte %01100110
    .byte %01100110
    .byte %01100110
    .byte %01100110
    .byte %01100110
    .byte %00111100
    .byte %00011000         ; 1
    .byte %00111000
    .byte %00011000
    .byte %00011000
    .byte %00011000
    .byte %00011000
    .byte %00011000
    .byte %01111110
    .byte %00111100         ; 2
    .byte %01100110
    .byte %00000110
    .byte %00001100
    .byte %00011000
    .byte %00110000
    .byte %01100000
    .byte %01111110
    .byte %00111100         ; 3
    .byte %01100110
    .byte %00000110
    .byte %00011100
    .byte %00000110
    .byte %00000110
    .byte %01100110
    .byte %00111100
    .byte %00001100         ; 4
    .byte %00011100
    .byte %00111100
    .byte %01101100
    .byte %01111110
    .byte %00001100
    .byte %00001100
    .byte %00001100
    .byte %01111110         ; 5
    .byte %01100000
    .byte %01100000
    .byte %01111100
    .byte %00000110
    .byte %00000110
    .byte %01100110
    .byte %00111100
    .byte %00111100         ; 6
    .byte %01100110
    .byte %01100000
    .byte %01111100
    .byte %01100110
    .byte %01100110
    .byte %01100110
    .byte %00111100
    .byte %01111110         ; 7
    .byte %00000110
    .byte %00001100
    .byte %00011000
    .byte %00110000
    .byte %00110000
    .byte %00110000
    .byte %00110000
    .byte %00111100         ; 8
    .byte %01100110
    .byte %01100110
    .byte %00111100
    .byte %01100110
    .byte %01100110
    .byte %01100110
    .byte %00111100
    .byte %00111100         ; 9
    .byte %01100110
    .byte %01100110
    .byte %00111110
    .byte %00000110
    .byte %00000110
    .byte %01100110
    .byte %00111100

    org $FFFC
    .word Reset
    .word Reset
