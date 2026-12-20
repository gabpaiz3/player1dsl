; ---------------------------------------------------------------------------
; frog-crossing -- hand-written reference LANE KERNEL
;
; The lane kernel the Player1DSL compiler must reproduce (phase C of
; docs/superpowers/specs/2026-12-19-lane-crossing-design.md, held to this file
; as rally's emitter was held to examples/rally/reference/field.asm). Written
; by hand, before the emitter, and before it was first assembled: its
; predictions are the frame table below and the plan's, committed first.
;
; Target: NTSC, 262 scanlines, 4 KiB unbanked.
; Build:  sh tools/build-asm.sh examples/frog-crossing/reference/lanes.asm
;
; WHERE IT CAME FROM. The design's section "The picture" is the authority on
; what every line shows, and this file follows it. It does NOT follow the
; 2026-12-19 spike, which put an odd spare row ABOVE the art; the picture puts
; it BELOW, so the bottom row of every lane is blank and nothing smears through
; a boundary. tests/fixtures/lanes/spare-above.asm is this file with the
; spike's centring, kept as the known-positive.
;
; WHAT IS COMPARED, AND WHAT IS SCAFFOLDING.
;
;   lines   0-39   VSYNC and vertical blank       scaffolding, but what it
;                                                 LEAVES is compared: NUSIZ1
;                                                 one copy, COLUBK the scene's
;                                                 background, GRP0 = GRP1 = 0,
;                                                 P0 and P1 at the digits' x
;   visible 0-11   HUD, 12 lines                  COMPARED: the compiler's own
;                                                 bcd-score-band, copied write
;                                                 for write, on the background
;   visible 12-191 the frog's placement, the      COMPARED: phase C's emitted
;                  lanes and their boundaries     lane kernel
;   overscan       30 lines                       scaffolding, except the
;                                                 P0/P1 latch, read into RAM
;                                                 `hit`, then CXCLR
;
; `hit` and SHOW_HIT are the reference's own. The compiler's contact flag is
; frog_traffic_hit (phase A), which a rule sets; this file has no rules, so a
; test or a Stella capture can read the latch itself. SHOW_HIT = 1 paints the
; HUD's background red on the frame after a contact. It changes one byte of a
; table read in vertical blank, so every SHOW_HIT ROM has the visible timing
; of SHOW_HIT = 0. It exists only for Stella.
;
; THE FRAME, visible lines (frame lines 40-231). Predicted before the first run
; in docs/superpowers/plans/2026-12-20-lane-crossing-phase-b.md:
;
;   lines            what                                          height
;   0-11             HUD: p0 at x 60, p1 at x 92, one digit each,     12
;                    on the background
;   12-13, 14        after the HUD: background, then black            3
;                    (P0 placed: HMOVE on 14)
;   15-31            lane 0, goal, no traffic                         17
;   32 (goal), 33    boundary / lane 1                             2 + 17
;     / 34-50
;   51, 52 / 53-69   boundary / lane 2                             2 + 17
;   70, 71 / 72-88   boundary / lane 3                             2 + 17
;   89-105           lane 4, NO TRAFFIC AND NO BOUNDARY               17
;   106 (lane 4's    boundary / lane 5                             2 + 17
;     colour), 107
;     / 108-124
;   125, 126         boundary / lane 6                             2 + 17
;     / 127-143
;   144, 145         boundary / lane 7, height 9                    2 + 9
;     / 146-154
;   155, 156         boundary / lane 8                             2 + 17
;     / 157-173
;   174-191          lane 9, start, no traffic                        18
;
; The unsized lanes share 192 - 15 - 14 - 9 = 154 lines: 17 each, and the spare
; line goes to the start. A boundary's first line keeps the lane above's
; colour; its second is black, because it carries the HMOVE comb.
;
; THE GEOMETRY, which phase C's emitter must match rather than re-decide:
;
;   lane loop   LaneLines, one line a pass. Y counts DOWN from H - 1 on the
;               lane's first line to 0 on its last, so lane line L has
;               Y = H - 1 - L. Each pass writes GRP0 from (frogPtr),y, GRP1
;               from (carPtr),y and COLUBK from X, in horizontal blank: 19
;               cycles, the last write completing on cycle 19.
;   art         stored BOTTOM ROW FIRST: FrogArt+0 is row 7, FrogArt+7 is
;               row 0. A lane's pointer is Art - BELOW, so lane line L reads
;               row L - ABOVE, and every other line reads padding zeros.
;   centring    the art is centred in its lane. SPARE = H - ART_H rows are
;               blank. BELOW = (SPARE + ODD_ROW) / 2, rounded down, and
;               ABOVE = SPARE - BELOW. With ODD_ROW = 1 an odd spare row goes
;               BELOW, so the bottom row of every lane is blank:
;                 H = 17: 4 above, art on lane lines 4-11, 5 below
;                 H = 9:  0 above, art on lines 0-7, line 8 blank
;                 H = 18: 5 above, art on lines 5-12, 5 below
;               (The spike's way, ODD_ROW = 0: 5-12, 1-8 and 5-12.)
;   blank       a lane without the frog, or without traffic, points at Blank,
;               18 zeros.
;   boundary    the lane above's LAST line has spare time: it loads the car's
;               x, preloads COLUP1 in X and NUSIZ1 in Y, and calls PosLaneX,
;               whose HMCLR and path choice are on that line.
;                 line 1  the divide loop and RESP1, at PosObjectX's cycle.
;                         COLUBK is not written, so the line keeps the lane
;                         above's colour; GRP0 and GRP1 hold the lane above's
;                         blank bottom row.
;                 line 2  HMOVE at cycle 3, then COLUBK = $00, COLUP1, NUSIZ1,
;                         all in blank. Then the lane's pointers, its colour
;                         and its count, and LaneLines.
;               HMCLR cleared HMP0, so line 2's HMOVE moves P1 alone: the frog
;               is placed ONCE, after the HUD, and stays put.
;   no traffic  no boundary: the lane above's last line sets this lane's
;               pointers, colour and count, and LaneLines' WSYNC ends it.
;   after HUD   the HUD band ends on a WSYNC, so PosObjectX's first WSYNC
;               spends a whole line (12), strobes on 13 and HMOVEs on 14,
;               which is black, as a boundary's line 2 is.
;   placement   LaneLines is aligned to 16 bytes and is 16 long, so it sits
;               on one page. Every art pointer plus its lane's largest Y stays
;               on the art page, so no (ptr),y read pays a page crossing:
;               19 cycles, not 21.
;
; THE CASES are set by writing RAM: frog_x, frog_lane, traffic_x_<lane> and
; the two scores, named as phase A names them. The equates below are the
; values reset writes; tools/lanes-stella.ts patches them for Stella.
;
; THE EQUIVALENT .p1, for phase C to compile. It is the design's example with
; three changes -- lane 4 has no traffic, lane 7 is `height 9`, and the art is
; replaced -- and with the lane colours chosen so that the tests can fail:
; neighbouring lanes, and lanes 3, 4 and 5, all differ.
;
;   game "Frog Crossing"
;   target ntsc
;   cartridge 4k
;
;   palette road:
;     night = $00
;     hud = $0E
;     grass = $D2
;     asphalt = $04
;     tarmac = $06
;     verge = $C4
;     green = $C8
;     red = $46
;     yellow = $1E
;     blue = $86
;
;   sprite frog 8x8:
;     X..XX..X
;     .XXXXXX.
;     ..XXXX..
;     XXXXXXXX
;     .XXXXXX.
;     ..XXXX..
;     .XX..XX.
;     XX....XX
;
;   sprite car 8x8:
;     ..XXXX..
;     .XXXXXX.
;     XXXXXXXX
;     XXXXXXXX
;     XXXXXXXX
;     XXXXXXXX
;     XX....XX
;     .XX..XX.
;
;   scene crossing:
;     background night
;
;     band hud height 12:
;       score p0 at (60, 2) digits 1 start 0 color hud
;       score p1 at (92, 2) digits 1 start 0 color hud
;
;     lanes road:
;       lane goal color grass
;       lane color asphalt with car at 0 color red moving right speed 1
;       lane color tarmac with car at 20 color yellow moving left speed 1 copies 2 close
;       lane color asphalt with car at 40 color blue moving right speed 2 copies 2 medium
;       lane color verge
;       lane color tarmac with car at 80 color yellow moving right speed 3
;       lane color asphalt with car at 100 color blue moving left speed 1 copies 3 medium
;       lane height 9 color tarmac with car at 120 color red moving right speed 1
;       lane color asphalt with car at 140 color yellow moving left speed 2 copies 2 wide
;       lane start color grass
;       actor frog uses frog at 76 in start color green controls joystick1
;
;   every frame:
;     traffic moves within road
;     frog hops with joystick1 within road
;
;   when frog hits traffic:
;     score p1 += 1
;     frog returns to start
;
;   when frog reaches goal:
;     score p0 += 1
;     frog returns to start
; ---------------------------------------------------------------------------

    processor 6502
    include "vcs.h"

; --- Layout ------------------------------------------------------------------
LANE_H       = 17           ; every unsized lane
LANE7_H      = 9            ; lane 7, `height 9`
START_H      = 18           ; the start takes the spare line
ART_H        = 8            ; frog and car alike
ODD_ROW      = 1            ; 1: an odd spare row goes BELOW the art (the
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
