; ---------------------------------------------------------------------------
; frog-crossing -- hand-written reference LANE KERNEL WITH NO HUD
;
; The lanes scene with no band of scores above it, which lane crossing's phase
; C2 compiles (docs/superpowers/plans/2026-12-20-lane-crossing-phase-c2.md),
; held to this file as phase C's emitter was held to lanes.asm. Written by
; hand from lanes.asm, before the emitter, and committed before it was first
; assembled: the frame table below is a PREDICTION, and where a measurement
; contradicts it both are recorded (docs/kernel-measurements.md).
;
; Target: NTSC, 262 scanlines, 4 KiB unbanked.
; Build:  sh tools/build-asm.sh examples/frog-crossing/reference/lanes-no-hud.asm
;
; WHAT CHANGES FROM lanes.asm. Everything a lane draws is lanes.asm's, write
; for write: LaneLines, PosLaneX, each boundary and each lane's setup. Only
; what the HUD did moves:
;
;   - The frog is placed in VERTICAL BLANK with PosObjectX, as a first band's
;     objects are, and COLUP0 is the frog's colour from there on. Nothing else
;     writes P0's colour or position, so it is never written in the visible
;     region.
;   - Vertical blank still undoes the lanes' leftovers (decision 3): GRP0 =
;     GRP1 = 0, NUSIZ1 one copy, COLUBK the scene's background.
;   - Lane 0's pointers are chosen in vertical blank too, AFTER the frog is
;     placed (the coordinator's ruling of 2026-12-21): with phase D's hops in
;     vertical blank, a pointer chosen before them would read last frame's
;     frog_lane.
;   - Visible line 0 cannot be a lane line. LaneLines opens with a WSYNC, so
;     the line the VBLANK write begins is spent entering the loop: ONE entry
;     line, in the scene's background, with GRP0 = GRP1 = 0. Then the lanes.
;   - No scores, so no digit pointers and no P1 placed in vertical blank. P1
;     is first strobed at lane 1's boundary, and first drawn in lane 1; COLUP1
;     is first written there too.
;
; WHAT IS COMPARED, AND WHAT IS SCAFFOLDING.
;
;   lines   0-39   VSYNC and vertical blank       scaffolding, but what it
;                                                 LEAVES is compared: NUSIZ1
;                                                 one copy, COLUBK the scene's
;                                                 background, GRP0 = GRP1 = 0,
;                                                 P0 at the frog's x, COLUP0
;   visible 0-191  the entry line, the lanes      COMPARED: phase C2's emitted
;                  and their boundaries           lane kernel
;   overscan       30 lines                       scaffolding, except the
;                                                 P0/P1 latch, read into RAM
;                                                 `hit`, then CXCLR
;
; `hit` and SHOW_HIT are lanes.asm's. SHOW_HIT = 1 paints the entry line red
; on the frame after a contact, for Stella; it changes one byte of a table read
; in vertical blank, so the visible timing is SHOW_HIT = 0's.
;
; THE FRAME, visible lines (frame lines 40-231). PREDICTED, from the C2 plan:
; 1 entry line, 7 boundaries of 2 lines and lane 7's 9 lines leave 168 lines
; for 9 unsized lanes: 18 each, and the start gets 18 + 6 = 24.
;
;   lines            what                                          height
;   0                entry: the background (/usr/bin/bash0), GRP0 = GRP1 = 0     1
;   1-18             lane 0, goal, no traffic                         18
;   19 (goal), 20    boundary / lane 1                             2 + 18
;     / 21-38
;   39, 40 / 41-58   boundary / lane 2                             2 + 18
;   59, 60 / 61-78   boundary / lane 3                             2 + 18
;   79-96            lane 4, NO TRAFFIC AND NO BOUNDARY               18
;   97 (lane 4's     boundary / lane 5                             2 + 18
;     colour), 98
;     / 99-116
;   117, 118         boundary / lane 6                             2 + 18
;     / 119-136
;   137, 138         boundary / lane 7, height 9                    2 + 9
;     / 139-147
;   148, 149         boundary / lane 8                             2 + 18
;     / 150-167
;   168-191          lane 9, start, no traffic                        24
;
; Art of 8 rows sits on lane lines 5-12 of an 18-line lane (BELOW 5, ABOVE 5),
; 0-7 of lane 7 (BELOW 1, ABOVE 0), and 8-15 of the start (BELOW 8, ABOVE 8).
; HMOVE: the frog's on frame line 6, in vertical blank, at clock 6; then one on
; each boundary's second line, 20, 40, 60, 98, 118, 138 and 149, at clock 6.
; HMCLR: 8 a frame, one for the frog and one per traffic lane.
;
; THE GEOMETRY is lanes.asm's; see its header. The art page differs only in
; its sizes: Blank is 24 zeros, the tallest lane; 8 zeros above the frog,
; which the start's 8 rows above its art read, and which are also the rows
; below the car.
;
; THE CASES are set by writing RAM: frog_x, frog_lane and traffic_x_<lane>,
; named as phase A names them. There are no scores.
;
; THE EQUIVALENT .p1, for phase C2 to compile: tests/fixtures/p1/lanes/no-hud.p1,
; the reference .p1 with `band hud` and both `score ... += 1` actions removed.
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
;     frog returns to start
;
;   when frog reaches goal:
;     frog returns to start
; ---------------------------------------------------------------------------

    processor 6502
    include "vcs.h"

; --- Layout ------------------------------------------------------------------
LANE_H       = 18           ; every unsized lane
LANE7_H      = 9            ; lane 7, `height 9`
START_H      = 24           ; the start takes the 6 spare lines
ART_H        = 8            ; frog and car alike
ODD_ROW      = 1            ; an odd spare row goes BELOW the art (the picture)

; --- Palette -----------------------------------------------------------------
BACKGROUND   = $00          ; night: the scene's background, on the entry line
GRASS        = $D2          ; goal and start
ASPHALT      = $04
TARMAC       = $06
VERGE        = $C4          ; lane 4, which has no traffic
FROG_COLOUR  = $C8
RED          = $46
YELLOW       = $1E
BLUE         = $86
HIT_COLOUR   = $44          ; the entry line after a contact, SHOW_HIT 1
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
hit         ds 1            ; $89 1 if P0 and P1 overlapped last frame
frogPtr     ds 2            ; $8A GRP0's art for the lane being drawn
carPtr      ds 2            ; $8C GRP1's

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
    ; Line 3. The lanes' leftovers, undone: lane 8 left NUSIZ1 at two wide
    ; copies, COLUBK at the start's grass, and GRP0/GRP1 at its last row.
    lda #2
    sta VBLANK
    lda #0
    sta GRP0                ; in this line's blank, as every GRP write is
    sta GRP1
    sta NUSIZ1              ; one copy
    ldx hit
    lda EntryBackground,x   ; the scene's background, or red after a contact
    sta COLUBK              ; when SHOW_HIT is 1: the entry line shows it
    lda #FROG_COLOUR
    sta COLUP0              ; P0 is only ever the frog
    lda #>Art
    sta frogPtr+1           ; every art pointer is on the art page
    sta carPtr+1
    sta WSYNC

    ; Lines 4-5. The frog, placed ONCE, here, for every lane: P0 never moves
    ; down the screen. Line 4 is spent by PosObjectX's first WSYNC, line 5
    ; strobes RESP0, and line 6 strobes HMOVE.
    lda frog_x
    ldx #0
    jsr PosObjectX

    ; Line 6. Lane 0 -- goal, no traffic: its pointers, after the frog is
    ; placed (and after any rule that moves it, once there are rules).
    lda #<Blank
    sta carPtr
    lda #<Blank
    ldy frog_lane
    cpy #0
    bne .frog0
    lda #<FROG_18
.frog0
    sta frogPtr

    lda #0                  ; survives the loop below; WSYNC does not touch A
    ldx #33                 ; 37 - 3 (lines 3, 4, 5) - the WSYNC below
.vblank
    sta WSYNC
    dex
    bne .vblank
    sta WSYNC
    sta VBLANK              ; blanking off; the visible region starts here

    ; === Line 0, the entry line, and lane 0 ===================================
    ; The VBLANK write began line 0; LaneLines' first WSYNC ends it, so it
    ; shows the background the clean-up wrote, with GRP0 = GRP1 = 0.
    ldx #GRASS
    ldy #LANE_H - 1
    jsr LaneLines           ; lines 1-18

    ; Lane 1 -- traffic, one copy. Boundary 19, 20.
    ldx #RED
    ldy #$00
    lda traffic_x_1
    jsr PosLaneX            ; line 19 strobes RESP1; line 20 strobes HMOVE
    lda #0
    sta COLUBK              ; boundary line 2: black, in blank
    stx COLUP1
    sty NUSIZ1
    lda #<CAR_18
    sta carPtr
    lda #<Blank
    ldy frog_lane
    cpy #1
    bne .frog1
    lda #<FROG_18
.frog1
    sta frogPtr
    ldx #ASPHALT
    ldy #LANE_H - 1
    jsr LaneLines           ; lines 21-38

    ; Lane 2 -- traffic, two copies close. Boundary 39, 40.
    ldx #YELLOW             ; lane 2's car colour
    ldy #$01
    lda traffic_x_2
    jsr PosLaneX
    lda #0
    sta COLUBK
    stx COLUP1
    sty NUSIZ1
    lda #<CAR_18
    sta carPtr
    lda #<Blank
    ldy frog_lane
    cpy #2
    bne .frog2
    lda #<FROG_18
.frog2
    sta frogPtr
    ldx #TARMAC
    ldy #LANE_H - 1
    jsr LaneLines           ; lines 41-58

    ; Lane 3 -- traffic, two copies medium. Boundary 59, 60.
    ldx #BLUE               ; lane 3's car colour
    ldy #$02
    lda traffic_x_3
    jsr PosLaneX
    lda #0
    sta COLUBK
    stx COLUP1
    sty NUSIZ1
    lda #<CAR_18
    sta carPtr
    lda #<Blank
    ldy frog_lane
    cpy #3
    bne .frog3
    lda #<FROG_18
.frog3
    sta frogPtr
    ldx #ASPHALT
    ldy #LANE_H - 1
    jsr LaneLines           ; lines 61-78

    ; Lane 4 -- NO traffic, so no boundary. Set on lane 3's last line, 78.
    lda #<Blank
    sta carPtr
    lda #<Blank
    ldy frog_lane
    cpy #4
    bne .frog4
    lda #<FROG_18
.frog4
    sta frogPtr
    ldx #VERGE              ; lane 4's colour
    ldy #LANE_H - 1
    jsr LaneLines           ; lines 79-96

    ; Lane 5 -- traffic, one copy. Boundary 97 (in lane 4's colour), 98.
    ldx #YELLOW
    ldy #$00
    lda traffic_x_5
    jsr PosLaneX
    lda #0
    sta COLUBK
    stx COLUP1
    sty NUSIZ1
    lda #<CAR_18
    sta carPtr
    lda #<Blank
    ldy frog_lane
    cpy #5
    bne .frog5
    lda #<FROG_18
.frog5
    sta frogPtr
    ldx #TARMAC
    ldy #LANE_H - 1
    jsr LaneLines           ; lines 99-116

    ; Lane 6 -- traffic, three copies medium. Boundary 117, 118.
    ldx #BLUE
    ldy #$06
    lda traffic_x_6
    jsr PosLaneX
    lda #0
    sta COLUBK
    stx COLUP1
    sty NUSIZ1
    lda #<CAR_18
    sta carPtr
    lda #<Blank
    ldy frog_lane
    cpy #6
    bne .frog6
    lda #<FROG_18
.frog6
    sta frogPtr
    ldx #ASPHALT
    ldy #LANE_H - 1
    jsr LaneLines           ; lines 119-136

    ; Lane 7 -- traffic, one copy, height 9. Boundary 137, 138.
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
    jsr LaneLines           ; lines 139-147

    ; Lane 8 -- traffic, two copies wide. Boundary 148, 149.
    ldx #YELLOW
    ldy #$04
    lda traffic_x_8
    jsr PosLaneX
    lda #0
    sta COLUBK
    stx COLUP1
    sty NUSIZ1
    lda #<CAR_18
    sta carPtr
    lda #<Blank
    ldy frog_lane
    cpy #8
    bne .frog8
    lda #<FROG_18
.frog8
    sta frogPtr
    ldx #ASPHALT
    ldy #LANE_H - 1
    jsr LaneLines           ; lines 150-167

    ; Lane 9 -- start, no traffic, so no boundary. Set on line 167.
    lda #<Blank
    sta carPtr
    lda #<Blank
    ldy frog_lane
    cpy #9
    bne .frog9
    lda #<FROG_24
.frog9
    sta frogPtr
    ldx #GRASS
    ldy #START_H - 1
    jsr LaneLines           ; lines 168-191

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
; The lane loop: H lines of one lane, X = its colour, Y = H - 1. lanes.asm's.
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
; emits, align included. The frog, in vertical blank.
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
; lanes.asm's, instruction for instruction; see its comment there.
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
; The entry line's background, indexed by `hit`: the scene's, or red after a
; contact when SHOW_HIT is 1. Read in vertical blank only.
; ---------------------------------------------------------------------------
HIT_DELTA    = HIT_COLOUR - BACKGROUND
EntryBackground
    .byte BACKGROUND
    .byte BACKGROUND + SHOW_HIT * HIT_DELTA

; ---------------------------------------------------------------------------
; The art page. Every pointer a lane uses, plus that lane's largest Y, stays
; on it. Art is stored BOTTOM ROW FIRST, because Y counts down.
; ---------------------------------------------------------------------------
    align 256
Art
Blank
    ds 24                   ; any lane without the frog, or without traffic:
                            ; the tallest lane, the start
FrogArt
    .byte %11000011         ; row 7: XX....XX
    .byte %01100110         ; row 6: .XX..XX.
    .byte %00111100         ; row 5: ..XXXX..
    .byte %01111110         ; row 4: .XXXXXX.
    .byte %11111111         ; row 3: XXXXXXXX
    .byte %00111100         ; row 2: ..XXXX..
    .byte %01111110         ; row 1: .XXXXXX.
    .byte %10011001         ; row 0: X..XX..X, the top
    ds 8                    ; the rows above a frog in the start, and below a car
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
SPARE_18     = LANE_H - ART_H + ODD_ROW
BELOW_18     = SPARE_18 / 2         ; 5
SPARE_9      = LANE7_H - ART_H + ODD_ROW
BELOW_9      = SPARE_9 / 2          ; 1
SPARE_24     = START_H - ART_H + ODD_ROW
BELOW_24     = SPARE_24 / 2         ; 8
FROG_18      = FrogArt - BELOW_18
FROG_9       = FrogArt - BELOW_9
FROG_24      = FrogArt - BELOW_24
CAR_18       = CarArt - BELOW_18
CAR_9        = CarArt - BELOW_9

    org $FFFC
    .word Reset
    .word Reset
