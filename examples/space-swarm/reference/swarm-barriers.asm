; ---------------------------------------------------------------------------
; space-swarm -- hand-written reference SWARM KERNEL, WITH BARRIERS
;
; Risk 8 of docs/superpowers/specs/2027-01-01-fixed-shooter-design.md. It is
; swarm.asm, whose header explains everything that is not explained here, and
; what barriers add to it. They are kept in a file of their own so that the
; first seven risks were decided without them. What was predicted and measured
; is in docs/kernel-measurements.md, "Barriers".
;
; Build:  sh tools/build-asm.sh examples/space-swarm/reference/swarm-barriers.asm
;
; WHERE THEY STAND. Lines 148 to 155 of the swarm's space. A shot appears on
; lines 156 to 159, just under them, and the ship is on 160. A barrier is 4
; blocks of 4 pixels wide, and 4 of 2 lines high. First pixels:
;
;   barriers 4 (this file)   24 56 88 120
;            3               36 72 108
;            2               48 96
;            1               72
;
; HOW THEY ARE DRAWN. The playfield is written twice a line, and each store has
; to fall between two reads. Cycles, as the store ends:
;
;   PF1 29, PF2 35, then the right half: THIRD 41, FOURTH 50, CLEAR1 55,
;   CLEAR2 58
;
; With 4 and 2 barriers the right half is mirrored (CTRLPF bit 0), THIRD is PF1
; and FOURTH is PF2, and nothing is left to clear. With 3 and 1 a barrier
; stands in the middle of the screen, so the right half repeats: THIRD is PF0,
; FOURTH PF1, and PF2 and PF0 are cleared before the beam is back to them. The
; code is the same. tests patch the five equates and the tables.
;
; The ball has the playfield's colour, so THE SHOT IS DRAWN IN THE BARRIERS'
; COLOUR on their lines.
;
; WHICH BLOCK GOES. The shot can touch three rows of blocks and two columns.
; The one that goes is the first it met: the lowest, and of two beside each
; other the left. The bomb's is the highest, and then the left. Both are found
; in the barriers as they were drawn, so if both touched one block, it goes and
; so do they.
;
; THE FRAME THE SWARM LANDS. The ship is placed on the 3 lines below the
; lowest living row. In play that is over by line 142. On the frame that lands
; it can be as late as 150, and no line can place the ship and draw a barrier.
; So the rows of blocks that those lines take are trampled: gone from RAM and
; not only from the picture, or they would come back when that frame's shot
; clears the row. Never more than two rows.
; ---------------------------------------------------------------------------

    processor 6502
    include "vcs.h"

; --- Layout ------------------------------------------------------------------
SHIP_LINE    = 160          ; the ship has the last 8 of the space's 168 lines
LAND_LINE    = 140          ; a row that ends below this has landed: 20 clear
NONE         = 200          ; the line of a shot or a bomb that is not there
SHOT_START   = 156          ; just above the ship
BOMB_END     = 165          ; a bomb on this line or later is partly outside
X_MIN        = 8
X_MAX        = 134
LIVES_X      = 60
BARRIER_LINE = 148          ; 8 lines, and a shot starts on the line after them
SCORE_X      = 72

; --- Speeds ------------------------------------------------------------------
SHOT_SPEED   = 4
BOMB_SPEED   = 2
BOMB_WAIT    = 32
MARCH_EVERY  = 16

; --- Palette -----------------------------------------------------------------
BACKGROUND   = $00
WHITE        = $0E
RED          = $46
YELLOW       = $1E
GREEN        = $C8
BLUE         = $86
ORANGE       = $38
BARRIERS     = GREEN

; --- The barriers' place -----------------------------------------------------
REFLECT      = 1            ; 4 and 2 barriers: 1. 3 and 1: 0
THIRD        = PF1          ;                   PF1          PF0
FOURTH       = PF2          ;                   PF2          PF1
CLEAR1       = PF0          ;                   PF0          PF2
CLEAR2       = PF0          ;                   PF0          PF0

; --- What a game starts from -------------------------------------------------
SWARM_X      = 31           ; the first column; 31 centres six between 8 and 134
SWARM_Y      = 8
ALIVE_0      = %111111      ; bit 0 is the first column
ALIVE_1      = %111111
ALIVE_2      = %111111
ALIVE_3      = %111111
LIVING       = 24
SHIP_X       = 76
SHIP_ART     = Cannon       ; or Blast, and
SHIP_COLOUR  = WHITE        ; ORANGE with it
SHOT_X       = 76
SHOT_Y       = NONE
BOMB_X       = 76
BOMB_Y       = NONE
LIVES        = 3
SCORE        = $00
OVER         = 0            ; 1: the game is over. $80: HOLD, no rule runs

; --- RAM ---------------------------------------------------------------------
    seg.u variables
    org $80
swarm_x     ds 1            ; the first column's x, living or not: -72 to 134
swarm_y     ds 1            ; the first row's line
march_dir   ds 1            ; 2 or -2
march_count ds 1
march_every ds 1
living      ds 1
alive       ds 4            ; a row's living raiders, bit 0 the first column
ship_x      ds 1
shot_x      ds 1
shot_y      ds 1
bomb_x      ds 1
bomb_y      ds 1
bomb_count  ds 1
random      ds 1
button      ds 1            ; $80 if it was up
lives       ds 1
score       ds 1            ; two decimal digits
over        ds 1
; What the picture is drawn from, worked out in vertical blank.
dropped     ds 1            ; not 0 on a frame that the swarm drops
last_row    ds 1            ; the lowest living row, or 0
bottom      ds 1            ; the first line below it
pos0        ds 4            ; each row's two places, from Place
pos1        ds 4
copies0     ds 4            ; and NUSIZ, $80 for no raiders
copies1     ds 4
bomb_first  ds 1            ; ENAM1 on the first line below the swarm
bomb_line   ds 1            ; the bomb's index into Ball on the second
below_count ds 1
ship_pos    ds 1
ship_turns  ds 1
ship_art    ds 1            ; the low byte of what the ship is drawn as, on Art's page
ship_colour ds 1
row         ds 1
art0        ds 2
art1        ds 2
barriers    ds 16           ; a row of blocks after another: PF1, PF2, THIRD, FOURTH
first_row   ds 1            ; the first row of blocks that is drawn: 0, 1 or 2
RamEnd
; Overscan's, in bytes that only the picture needs.
bolt_bit    = pos0          ; the block that the shot touched, 0 for none
bolt_byte   = pos0+1
egg_bit     = pos0+2
egg_byte    = pos0+3
hit_left    = pos1          ; the columns of a shot's two pixels
hit_right   = pos1+1
hit_row     = pos1+2
hit_step    = pos1+3
hit_rows    = copies0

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
    lda #2
    sta VBLANK              ; on from here to the picture, as overscan leaves it
    lda #$10+REFLECT
    sta CTRLPF              ; the ball is 2 wide
    lda #WHITE
    sta COLUPF
    lda #>Art
    sta art0+1              ; everything drawn from art0 and art1 is on one page
    sta art1+1
    jsr NewGame

MainLoop
    ; --- VSYNC: 3 lines ------------------------------------------------------
    lda #2
    sta VSYNC
    sta WSYNC
    sta WSYNC
    sta WSYNC
    lda #0
    sta VSYNC

    ; --- VERTICAL BLANK: 37 lines, ended by the timer ------------------------
    lda #44
    sta TIM64T
    lda over
    beq Play
    bmi .still              ; HOLD
    lda INPT4               ; the game is over, until a new press
    and #$80
    tax
    eor #$80
    and button
    stx button
    beq .still
    jsr NewGame
.still
    jsr FindLowest          ; the frame that starts a game runs no rules
    jmp Prepare

Play
    lda random              ; before anything reads it
    asl
    bcc .shifted
    eor #$1D
.shifted
    sta random

    ; The march.
    lda #0
    sta dropped
    inc march_count
    lda march_every
    ldx living
    cpx #17
    bcs .pace
    lsr
    cpx #9
    bcs .pace
    lsr
    cpx #3
    bcs .pace
    lsr
.pace
    cmp march_count
    beq .step
    bcs Lowest
.step
    lda #0
    sta march_count
    lda alive
    ora alive+1
    ora alive+2
    ora alive+3
    tay
    lda march_dir
    bmi .toLeft
    lda swarm_x
    clc
    adc LastX,y             ; the last living column
    cmp #X_MAX-1
    bcs .drop
    bcc .move
.toLeft
    lda swarm_x
    clc
    adc FirstX,y            ; the first
    cmp #X_MIN+2
    bcc .drop
.move
    lda swarm_x
    clc
    adc march_dir
    sta swarm_x
    jmp Lowest
.drop
    lda #0
    sec
    sbc march_dir
    sta march_dir
    lda swarm_y
    clc
    adc #8
    sta swarm_y
    sta dropped

Lowest
    jsr FindLowest

    ; The ship.
    lda SWCHA
    asl                     ; D7 is right and D6 left, 0 when pushed
    bcs .notRight
    ldx ship_x
    cpx #X_MAX
    bcs .shipDone
    inx
    stx ship_x
    bne .shipDone
.notRight
    bmi .shipDone
    ldx ship_x
    cpx #X_MIN+1
    bcc .shipDone
    dex
    stx ship_x
.shipDone

    ; The button, then the shot.
    lda INPT4
    and #$80
    tay
    ldx shot_y
    cpx #NONE
    bne .shotFlies
    eor #$80
    and button              ; down now, and up before
    beq .shotDone
    lda ship_x
    clc
    adc #4
    sta shot_x
    lda #SHOT_START
    sta shot_y
    lda random              ; once more for a shot
    asl
    bcc .shiftedAgain
    eor #$1D
.shiftedAgain
    sta random
    jmp .shotDone
.shotFlies
    lda dropped
    bne .shotDone           ; it stands still while the swarm drops
    txa
    sec
    sbc #SHOT_SPEED
    bcs .shotKeeps
    lda #NONE
.shotKeeps
    sta shot_y
.shotDone
    sty button

    ; The bomb.
    lda bomb_y
    cmp #NONE
    bne .bombFalls
    inc bomb_count
    lda bomb_count
    cmp #BOMB_WAIT
    bcc .bombDone
    lda alive
    ora alive+1
    ora alive+2
    ora alive+3
    beq .bombDone           ; never, in play: an empty swarm comes back
    sta row                 ; the living columns. `row` is the picture's, and free here
    lda #0
    sta bomb_count
    lda random
    and #7
    cmp #6
    bcc .column
    sbc #6
.column
    tax
.tryColumn
    lda ColumnBit,x
    and row
    bne .found
    inx
    cpx #6
    bne .tryColumn
    ldx #0
    beq .tryColumn
.found
    txa
    asl
    asl
    asl
    asl
    clc
    adc swarm_x
    clc
    adc #4                  ; its middle
    sta bomb_x
    lda bottom
    bne .bombKeeps
.bombFalls
    ldx dropped
    beq .fall
    cmp bottom
    bcs .fall
    lda bottom              ; the swarm came down onto it
    bne .bombKeeps
.fall
    clc
    adc #BOMB_SPEED
    cmp #BOMB_END
    bcc .bombKeeps
    lda #0
    sta bomb_count
    lda #NONE
.bombKeeps
    sta bomb_y
.bombDone

    ; --- The picture's preparation -------------------------------------------
Prepare
    ldx #3                  ; each row's two places and two NUSIZ
.prepare
    lda alive,x
    and #%010101
    tay
    lda Copies,y
    sta copies0,x
    bmi .parked0            ; $80 is a place too: no turns
    lda First0,y
    clc
    adc swarm_x
    tay
    lda Place-5,y
.parked0
    sta pos0,x
    lda alive,x
    lsr
    and #%010101
    tay
    lda Copies,y
    sta copies1,x
    bmi .parked1
    lda First1,y
    clc
    adc swarm_x
    tay
    lda Place-5,y
.parked1
    sta pos1,x
    dex
    bpl .prepare

    ldy ship_x
    lda Place-5,y
    sta ship_pos
    ; The plain lines above the barriers, 5 or more in play. A swarm that has
    ; landed can reach lower, and then tramples rows of blocks until there is one.
    ldx #0
    lda bottom
    cmp #BARRIER_LINE-3
    bcc .roomAbove
    inx
    cmp #BARRIER_LINE-1
    bcc .roomAbove
    inx
.roomAbove
    lda LinesAbove,x
    sec
    sbc bottom
    sta below_count
    stx first_row
    txa
    asl
    asl
    tay
    beq .noneTrampled
    lda #0
.trampleByte
    dey
    sta barriers,y
    bne .trampleByte
.noneTrampled
    lda bottom
    sec
    sbc bomb_y
    tay
    lda Ball,y
    sta bomb_first
    iny
    sty bomb_line

    ldx #BACKGROUND
    ldy over
    dey
    bne .playing            ; only 1 is red: HOLD shows a game
    ldx #RED
.playing
    stx COLUBK
    lda #WHITE
    sta COLUP0
    sta COLUP1
    ldy lives
    lda LivesCopies,y
    sta NUSIZ1
    lda #<Cannon
    cpy #0
    bne .icons
    lda #<Blank
.icons
    sta art1
    jmp PlaceThree

; ---------------------------------------------------------------------------
; The kernel, on pages of its own so that no wait for the beam crosses one.
; ---------------------------------------------------------------------------
    align 256
PlaceThree subroutine
    ; The shot, the bomb and the lives: a line each, and one HMOVE.
    sta WSYNC
    ldy shot_x              ;  3
    lda Place-5,y           ;  7
    sta HMBL                ; 10
    and #$0F                ; 12
    tay                     ; 14
    nop                     ; 16
    lda $80                 ; 19  five cycles of waiting, with the nop
.ballWait
    dey                     ;     2, and 3 or 2
    bpl .ballWait           ; 23 + 5 a turn
    sta RESBL               ; 26 + 5 a turn
    sta WSYNC
    ldy bomb_x
    lda Place-5,y
    sta HMM1
    and #$0F
    tay
    nop
    lda $80
.bombWait
    dey
    bpl .bombWait
    sta RESM1
    sta WSYNC
    ldy #LIVES_X
    lda Place-5,y           ;  6
    sta HMP1                ;  9
    and #$0F                ; 11
    tay                     ; 13
    lda $80                 ; 16
    lda $80                 ; 19
.livesWait
    dey
    bpl .livesWait
    sta RESP1               ; 26 + 5 a turn
    sta WSYNC
    sta HMOVE               ;  3
    sta WSYNC
    sta HMCLR               ;  3  a line later: HMBL and HMM1 stay 0 from here

VblankWait
    lda INTIM
    bne VblankWait
    sta WSYNC

    ; === The lives: visible lines 0-11 =======================================
    sta VBLANK              ;  3  A is 0
    ldy #7
    sta WSYNC               ; line 1
.icon
    sta WSYNC               ; lines 2-9
    lda (art1),y
    sta GRP1
    dey
    bpl .icon
    sta WSYNC               ; line 10
    lda #0
    sta GRP1
    sta row
    sta WSYNC               ; line 11
    sec
    sbc shot_y              ; A is 0
    tax                     ; the shot's index on the space's line 0
    lda swarm_y
    sec
    sbc #6
    tay                     ; the lines above the first gap: 2 or more

    ; === The swarm's space: visible lines 12-179 =============================
    sta WSYNC               ; line 0
    lda #BACKGROUND         ;  2
    sta COLUBK              ;  5
    lda Ball,x              ;  9
    sta ENABL               ; 12
    inx
    dey
.above
    sta WSYNC
    lda Ball,x              ;  4
    sta ENABL               ;  7
    inx
    dey
    bne .above

    ; --- The gap above a row: 6 lines ----------------------------------------
RowGap subroutine
    sta WSYNC               ; 1: the row above ends, and P0 is made ready
    lda #0                  ;  2
    sta GRP0                ;  5
    sta GRP1                ;  8
    lda Ball,x              ; 12
    sta ENABL               ; 15
    inx                     ; 17
    ldy row                 ; 20
    lda pos0,y              ; 24
    sta HMP0                ; 27
    and #$0F                ; 29
    tay                     ; 31
    sta WSYNC               ; 2: P0
    lda Ball,x              ;  4
    sta ENABL               ;  7
    inx                     ;  9
    nop                     ; 11
    nop                     ; 13
    nop                     ; 15
    nop                     ; 17
    nop                     ; 19
.wait0
    dey
    bpl .wait0              ; 23 + 5 a turn
    sta RESP0               ; 26 + 5 a turn, 66 at most
    sta WSYNC               ; 3: P1 is made ready
    lda Ball,x              ;  4
    sta ENABL               ;  7
    inx                     ;  9
    ldy row                 ; 12
    lda pos1,y              ; 16
    sta HMP1                ; 19
    and #$0F                ; 21
    tay                     ; 23
    sta WSYNC               ; 4: P1
    lda Ball,x              ;  4
    sta ENABL               ;  7
    inx                     ;  9
    nop
    nop
    nop
    nop
    nop                     ; 19
.wait1
    dey
    bpl .wait1
    sta RESP1               ; 26 + 5 a turn
    sta WSYNC               ; 5: both moved, and the row's copies and colour
    sta HMOVE               ;  3
    lda Ball,x              ;  7
    sta ENABL               ; 10
    inx                     ; 12
    ldy row                 ; 15
    lda copies0,y           ; 19
    sta NUSIZ0              ; 22
    lda copies1,y           ; 26
    sta NUSIZ1              ; 29
    lda RowColour,y         ; 33
    sta COLUP0              ; 36
    sta COLUP1              ; 39
    sta WSYNC               ; 6: the row's art, or none
    lda Ball,x              ;  4
    sta ENABL               ;  7
    inx                     ;  9
    ldy row                 ; 12
    lda RowArt,y            ; 16
    sta art0                ; 19
    sta art1                ; 22
    lda copies0,y           ; 26
    bpl .some0              ; 29
    lda #<Blank
    sta art0                ; 33 without the branch
.some0
    lda copies1,y           ; 37
    bpl .some1
    lda #<Blank
    sta art1                ; 44
.some1
    ldy #7                  ; 46

    ; --- The row: 8 lines ----------------------------------------------------
.line
    sta WSYNC
    lda (art0),y            ;  5
    sta GRP0                ;  8
    lda (art1),y            ; 13
    sta GRP1                ; 16
    lda Ball,x              ; 20
    sta ENABL               ; 23
    inx                     ; 25
    dey                     ; 27
    bpl .line               ; 30, and 29 on the last
    lda row                 ; 32
    cmp last_row            ; 35
    beq .below              ; 38
    inc row                 ; 42
    jmp RowGap              ; 45
.below
    ldy #$10                ; 40
    lda #0                  ; 42

    ; --- Below the lowest living row: the ship is placed, 3 lines ------------
    ;
    ; Line 1 turns P1 from the swarm's into the bomb's: one copy, and its
    ; colour. ENAM1 is written LAST, and that is load-bearing. NUSIZ1 held up
    ; to three copies, and a copy of M1 that would begin on the first pixels
    ; of this line began, inside the TIA, at the end of the line above. Our
    ; emulator does not model that. Written on cycle 27, ENAM1 comes on at
    ; pixel 10, after any such copy and before the bomb, which is never left
    ; of pixel 11.
    sta WSYNC               ; 1
    sta GRP0                ;  3
    sta GRP1                ;  6
    sty NUSIZ1              ;  9
    lda Ball,x              ; 13
    sta ENABL               ; 16
    lda #ORANGE             ; 18
    sta COLUP1              ; 21
    lda bomb_first          ; 24
    sta ENAM1               ; 27
    inx                     ; 29
    ldy bomb_line           ; 32
    lda ship_pos            ; 35
    sta HMP0                ; 38
    and #$0F                ; 40
    sta ship_turns          ; 43
    sta WSYNC               ; 2: P0, the ship. X and Y are busy, so A waits
    lda Ball,x              ;  4
    sta ENABL               ;  7
    lda Ball,y              ; 11
    sta ENAM1               ; 14
    lda ship_turns          ; 17
    sec                     ; 19
.waitShip
    sbc #1
    bcs .waitShip           ; 23 + 5 a turn
    sta RESP0               ; 26 + 5 a turn, 66 at most
    inx
    iny                     ; 70 at most
    sta WSYNC               ; 3
    sta HMOVE               ;  3  P1 moves too, and has no graphics
    lda Ball,x              ;  7
    sta ENABL               ; 10
    lda Ball,y              ; 14
    sta ENAM1               ; 17
    inx
    iny                     ; 21
    lda ship_colour         ; 24
    sta COLUP0              ; 27
    lda ship_art            ; 30
    sta art0                ; 33
    lda #0
    sta NUSIZ0              ; 38
.plain
    sta WSYNC               ; 9 lines or more
    lda Ball,x              ;  4
    sta ENABL               ;  7
    lda Ball,y              ; 11
    sta ENAM1               ; 14
    inx
    iny                     ; 18
    dec below_count         ; 23
    bne .plain              ; 26
    lda first_row           ; 28
    beq .blocks0            ; 31
    lsr
    bcs .blocks1            ; 35
    jmp .blocks2            ; 37

    ; --- The barriers: 8 lines, written out because X and Y are both busy ----
.blocks0
    sta WSYNC
    lda Ball,x              ;  4
    sta ENABL               ;  7
    lda Ball,y              ; 11
    sta ENAM1               ; 14
    inx
    iny                     ; 18
    lda #BARRIERS
    sta COLUPF              ; 23
    lda barriers+0
    sta PF1                 ; 29
    lda barriers+1
    sta PF2                 ; 35
    lda barriers+2
    sta THIRD               ; 41
    lda barriers+3          ; 44
    bit $80                 ; 47
    sta FOURTH              ; 50
    lda #0
    sta CLEAR1              ; 55
    sta CLEAR2              ; 58
    sta WSYNC
    lda Ball,x              ;  4
    sta ENABL               ;  7
    lda Ball,y              ; 11
    sta ENAM1               ; 14
    inx
    iny                     ; 18
    lda #BARRIERS
    sta COLUPF              ; 23
    lda barriers+0
    sta PF1                 ; 29
    lda barriers+1
    sta PF2                 ; 35
    lda barriers+2
    sta THIRD               ; 41
    lda barriers+3          ; 44
    bit $80                 ; 47
    sta FOURTH              ; 50
    lda #0
    sta CLEAR1              ; 55
    sta CLEAR2              ; 58
.blocks1
    sta WSYNC
    lda Ball,x              ;  4
    sta ENABL               ;  7
    lda Ball,y              ; 11
    sta ENAM1               ; 14
    inx
    iny                     ; 18
    lda #BARRIERS
    sta COLUPF              ; 23
    lda barriers+4
    sta PF1                 ; 29
    lda barriers+5
    sta PF2                 ; 35
    lda barriers+6
    sta THIRD               ; 41
    lda barriers+7          ; 44
    bit $80                 ; 47
    sta FOURTH              ; 50
    lda #0
    sta CLEAR1              ; 55
    sta CLEAR2              ; 58
    sta WSYNC
    lda Ball,x              ;  4
    sta ENABL               ;  7
    lda Ball,y              ; 11
    sta ENAM1               ; 14
    inx
    iny                     ; 18
    lda #BARRIERS
    sta COLUPF              ; 23
    lda barriers+4
    sta PF1                 ; 29
    lda barriers+5
    sta PF2                 ; 35
    lda barriers+6
    sta THIRD               ; 41
    lda barriers+7          ; 44
    bit $80                 ; 47
    sta FOURTH              ; 50
    lda #0
    sta CLEAR1              ; 55
    sta CLEAR2              ; 58
.blocks2
    sta WSYNC
    lda Ball,x              ;  4
    sta ENABL               ;  7
    lda Ball,y              ; 11
    sta ENAM1               ; 14
    inx
    iny                     ; 18
    lda #BARRIERS
    sta COLUPF              ; 23
    lda barriers+8
    sta PF1                 ; 29
    lda barriers+9
    sta PF2                 ; 35
    lda barriers+10
    sta THIRD               ; 41
    lda barriers+11          ; 44
    bit $80                 ; 47
    sta FOURTH              ; 50
    lda #0
    sta CLEAR1              ; 55
    sta CLEAR2              ; 58
    sta WSYNC
    lda Ball,x              ;  4
    sta ENABL               ;  7
    lda Ball,y              ; 11
    sta ENAM1               ; 14
    inx
    iny                     ; 18
    lda #BARRIERS
    sta COLUPF              ; 23
    lda barriers+8
    sta PF1                 ; 29
    lda barriers+9
    sta PF2                 ; 35
    lda barriers+10
    sta THIRD               ; 41
    lda barriers+11          ; 44
    bit $80                 ; 47
    sta FOURTH              ; 50
    lda #0
    sta CLEAR1              ; 55
    sta CLEAR2              ; 58
.blocks3
    sta WSYNC
    lda Ball,x              ;  4
    sta ENABL               ;  7
    lda Ball,y              ; 11
    sta ENAM1               ; 14
    inx
    iny                     ; 18
    lda #BARRIERS
    sta COLUPF              ; 23
    lda barriers+12
    sta PF1                 ; 29
    lda barriers+13
    sta PF2                 ; 35
    lda barriers+14
    sta THIRD               ; 41
    lda barriers+15          ; 44
    bit $80                 ; 47
    sta FOURTH              ; 50
    lda #0
    sta CLEAR1              ; 55
    sta CLEAR2              ; 58
    sta WSYNC
    lda Ball,x              ;  4
    sta ENABL               ;  7
    lda Ball,y              ; 11
    sta ENAM1               ; 14
    inx
    iny                     ; 18
    lda #BARRIERS
    sta COLUPF              ; 23
    lda barriers+12
    sta PF1                 ; 29
    lda barriers+13
    sta PF2                 ; 35
    lda barriers+14
    sta THIRD               ; 41
    lda barriers+15          ; 44
    bit $80                 ; 47
    sta FOURTH              ; 50
    lda #0
    sta CLEAR1              ; 55
    sta CLEAR2              ; 58

    ; --- The 4 lines a shot starts on, and the playfield off -----------------
    sta WSYNC
    lda Ball,x              ;  4
    sta ENABL               ;  7
    lda Ball,y              ; 11
    sta ENAM1               ; 14
    lda #0
    sta PF1                 ; 19
    sta PF2                 ; 22
    lda #WHITE
    sta COLUPF              ; 27  pixel 10, and the shot is never left of 14
    inx
    iny
    lda #3
    sta below_count
.under
    sta WSYNC
    lda Ball,x
    sta ENABL
    lda Ball,y
    sta ENAM1
    inx
    iny
    dec below_count
    bne .under

    ; --- The ship: 8 lines, and the bomb ------------------------------------
    tya                     ; 27  the shot is never down here, so X is free
    tax
    ldy #7                  ; 31
.ship
    sta WSYNC
    lda (art0),y            ;  5
    sta GRP0                ;  8
    lda Ball,x              ; 12
    sta ENAM1               ; 15
    lda #0                  ; 17
    sta ENABL               ; 20
    inx
    dey
    bpl .ship               ; 27, and 26 on the last
    lda #HM_TENS            ; 28
    sta HMP0                ; 31
    lda #HM_ONES
    sta HMP1                ; 36
    ldy #SCORE_TURNS+2      ; 38
    ldx #WHITE              ; 40
    lda #0                  ; 42

    ; === The score: visible lines 180-191 ====================================
    sta WSYNC               ; line 0: both digits' strobes
    sta GRP0                ;  3
    sta ENAM1               ;  6
    stx COLUP1              ;  9
.waitDigits
    dey
    bpl .waitDigits         ; 13 + 5 a turn
    sta RESP0               ; 26 + 5 * SCORE_TURNS
    sta RESP1               ; 29 + 5 * SCORE_TURNS
    sta WSYNC               ; line 1
    sta HMOVE               ;  3
    stx COLUP0              ;  6  the tens, and the ship had a colour of its own
    lda score               ;  9
    and #$F0                ; 11
    lsr                     ; 13  the tens, times 8
    sta art0                ; 16  the font is at the start of its page
    lda score               ; 19
    asl                     ; 21
    asl                     ; 23
    asl                     ; 25
    and #$78                ; 27  the ones, times 8
    sta art1                ; 30
    ldy #0                  ; 32
.digits
    sta WSYNC               ; lines 2-9
    lda (art0),y            ;  5
    sta GRP0                ;  8
    lda (art1),y            ; 13
    sta GRP1                ; 16
    iny                     ; 18
    cpy #8                  ; 20
    bne .digits             ; 23
    sta WSYNC               ; line 10
    lda #0
    sta GRP0
    sta GRP1
    sta WSYNC               ; line 11
    sta WSYNC

    ; --- OVERSCAN: 30 lines, ended by the timer ------------------------------
    lda #2
    sta VBLANK
    lda #36
    sta TIM64T
    lda over
    beq .rules
    jmp .rulesDone
.rules

    ; The shot hits a raider. The latch says that it did, and the shot's line
    ; and x say which: it is shorter than a gap and narrower than a space.
    lda CXP0FB
    ora CXP1FB
    and #$40
    beq .noHit
    lda shot_y
    clc
    adc #3
    sec
    sbc swarm_y
    ldx #0
.findRow
    cmp #14
    bcc .rowFound
    sbc #14
    inx
    bne .findRow
.rowFound
    lda shot_x
    sec
    sbc swarm_x
    lsr
    lsr
    lsr
    lsr
    tay
    lda ColumnBit,y
    eor #$3F
    and alive,x
    sta alive,x
    dec living
    lda #NONE
    sta shot_y
    sed
    lda score
    clc
    adc #1
    sta score
    cld
.noHit
    ; The shot and the bomb hit the barriers.
    lda #0
    sta bolt_bit
    sta egg_bit
    bit CXBLPF
    bpl .noBolt
    lda shot_y              ; up from the lowest row it touches
    sec
    sbc #BARRIER_LINE-3
    and #$0E
    asl                     ; 4 bytes a row
    cmp #13
    bcc .boltRow
    lda #12
.boltRow
    sta hit_row
    lda #<(0-4)
    sta hit_step
    ldy shot_x
    jsr FindBlock
    sta bolt_bit
    stx bolt_byte
    lda #NONE
    sta shot_y
.noBolt
    bit CXM1FB
    bpl .noEggBlock
    lda bomb_y              ; down from the highest
    sec
    sbc #BARRIER_LINE
    bcs .eggRow
    lda #0
.eggRow
    and #$0E
    asl
    sta hit_row
    lda #4
    sta hit_step
    ldy bomb_x
    jsr FindBlock
    sta egg_bit
    stx egg_byte
    lda #NONE
    sta bomb_y
    lda #0
    sta bomb_count
.noEggBlock
    lda bolt_bit
    beq .boltGone
    ldx bolt_byte
    eor #$FF
    and barriers,x
    sta barriers,x
.boltGone
    lda egg_bit
    beq .eggGone
    ldx egg_byte
    eor #$FF
    and barriers,x
    sta barriers,x
.eggGone
    ; The bomb hits the ship.
    bit CXM1P
    bpl .noEgg
    dec lives
    lda #SHIP_X
    sta ship_x
    lda #NONE
    sta shot_y
    sta bomb_y
    lda #0
    sta bomb_count
.noEgg
    ; The swarm is gone: a whole one comes, 4 frames faster, down to 8.
    lda living
    bne .someLeft
    lda march_every
    sec
    sbc #4
    cmp #8
    bcs .faster
    lda #8
.faster
    sta march_every
    jsr NewWave
.someLeft
    ; It has landed, or the lives have run out.
    jsr FindLowest
    lda bottom
    cmp #LAND_LINE+1
    bcs .end
    lda lives
    bne .rulesDone
.end
    lda #1
    sta over
.rulesDone
    sta CXCLR
OverscanWait
    lda INTIM
    bne OverscanWait
    sta WSYNC
    jmp MainLoop

; ---------------------------------------------------------------------------
; The lowest living row and the first line below it, from alive and swarm_y.
; A swarm with nobody in it counts as its first row, so that the picture of a
; game that ended on the last raider has somewhere to go.
; ---------------------------------------------------------------------------
FindLowest subroutine
    ldx #3
.up
    lda alive,x
    bne .found
    dex
    bne .up
.found
    stx last_row
    lda RowEnd,x
    clc
    adc swarm_y
    sta bottom
    rts

; ---------------------------------------------------------------------------
; The block that something 2 wide at Y touched first: its bit in A, and its
; byte in X. From hit_row, a row at a time by hit_step, and never more than the
; three rows that 4 lines can touch. A is 0 if there is none, which a latch that
; is set rules out.
; ---------------------------------------------------------------------------
FindBlock subroutine
    lda #3
    sta hit_rows
    tya
    clc
    adc #2                  ; its left pixel
    lsr
    lsr
    sta hit_left
    tya
    clc
    adc #3
    lsr
    lsr
    sta hit_right
.row
    ldy hit_left
    lda hit_row
    ora BlockByte,y
    tax
    lda barriers,x
    and BlockBit,y
    bne .found
    ldy hit_right
    lda hit_row
    ora BlockByte,y
    tax
    lda barriers,x
    and BlockBit,y
    bne .found
    lda hit_row
    clc
    adc hit_step
    and #$0F
    sta hit_row
    dec hit_rows
    bne .row
    lda #0
.found
    rts

NewGame subroutine
    lda #MARCH_EVERY
    sta march_every
    lda #SHIP_X
    sta ship_x
    lda #<SHIP_ART
    sta ship_art
    lda #SHIP_COLOUR
    sta ship_colour
    lda #SHOT_X
    sta shot_x
    lda #BOMB_X
    sta bomb_x
    lda #LIVES
    sta lives
    lda #SCORE
    sta score
    lda #$A5
    sta random
    lda #OVER
    sta over
    lda #0
    sta button              ; as if it were held
    sta dropped
NewWave
    lda #SWARM_X
    sta swarm_x
    lda #SWARM_Y
    sta swarm_y
    lda #2
    sta march_dir
    lda #ALIVE_0
    sta alive
    lda #ALIVE_1
    sta alive+1
    lda #ALIVE_2
    sta alive+2
    lda #ALIVE_3
    sta alive+3
    lda #LIVING
    sta living
    lda #SHOT_Y
    sta shot_y
    lda #BOMB_Y
    sta bomb_y
    lda #0
    sta march_count
    sta bomb_count
    ldx #15                 ; the barriers return
.whole
    lda Whole,x
    sta barriers,x
    dex
    bpl .whole
    rts
CodeEnd

; ---------------------------------------------------------------------------
; The digits' place. A player strobed on cycle c lands on pixel 3c - 63, and
; HMOVE moves it from 8 right to 7 left. The ones are strobed 3 cycles after
; the tens, 9 pixels further right, and are wanted 8. So the tens' move runs
; from 6 left to 8 right, and the ones' is one more to the left.
; For SCORE_X 6 to 140. For 0 to 5 the strobe ends 2 cycles earlier, by one turn
; and 3 cycles; LEFT_DIGITS in the tests' support/swarm.ts is that.
; ---------------------------------------------------------------------------
SCORE_PIXEL  = SCORE_X + 3
SCORE_TURNS  = (SCORE_PIXEL - 9) / 15
SCORE_LEFT   = 15 + (15 * SCORE_TURNS) - SCORE_PIXEL    ; the tens' move, left
HM_TENS      = ((SCORE_LEFT + 16) & 15) * 16
HM_ONES      = ((SCORE_LEFT + 17) & 15) * 16

; ---------------------------------------------------------------------------
; The shot and the bomb: on for four lines in 256.
; ---------------------------------------------------------------------------
    align 256
Ball
    .byte 2,2,2,2
    ds 252

; ---------------------------------------------------------------------------
; Everything drawn from art0 and art1, on one page. The digits are top row
; first, at the start of it, and are the same bytes the compiler emits. All
; the rest is BOTTOM ROW FIRST, because Y counts down. Shorter art stands at
; the top of its 8 lines.
; ---------------------------------------------------------------------------
Art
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
Blank
    ds 8
Moth                        ; 7 tall: its last line is blank
    .byte %00000000
    .byte %01000001         ; .X.....X
    .byte %01100110         ; .XX..XX.
    .byte %11011011         ; XX.XX.XX
    .byte %11111111         ; XXXXXXXX
    .byte %10111101         ; X.XXXX.X
    .byte %10011001         ; X..XX..X
    .byte %10000001         ; X......X
Crab
    .byte %00110011         ; ..XX..XX
    .byte %01000010         ; .X....X.
    .byte %01111110         ; .XXXXXX.
    .byte %11111111         ; XXXXXXXX
    .byte %11011011         ; XX.XX.XX
    .byte %01111110         ; .XXXXXX.
    .byte %10000001         ; X......X
    .byte %11000001         ; XX.....X
Beetle                      ; 6 tall: its last two lines are blank
    .byte %00000000
    .byte %00000000
    .byte %10100101         ; X.X..X.X
    .byte %01111110         ; .XXXXXX.
    .byte %11101111         ; XXX.XXXX
    .byte %11101111         ; XXX.XXXX
    .byte %01111110         ; .XXXXXX.
    .byte %00100100         ; ..X..X..
Cannon
    .byte %11111111         ; XXXXXXXX
    .byte %11111111         ; XXXXXXXX
    .byte %11011111         ; XX.XXXXX
    .byte %01111110         ; .XXXXXX.
    .byte %00111100         ; ..XXXX..
    .byte %00011000         ; ...XX...
    .byte %00011000         ; ...XX...
    .byte %00011000         ; ...XX...
Blast                       ; the ship when it is hit
    .byte %01000010         ; .X....X.
    .byte %10011001         ; X..XX..X
    .byte %00111100         ; ..XXXX..
    .byte %11101110         ; XXX.XXX.
    .byte %01110111         ; .XXX.XXX
    .byte %00111100         ; ..XXXX..
    .byte %10010010         ; X..X..X.
    .byte %01001001         ; .X..X..X

; ---------------------------------------------------------------------------
; Small tables, and Place on the same page as Place-5, which is what is read.
; ---------------------------------------------------------------------------
    align 256
LivesCopies
    .byte $00,$00,$01,$03   ; 0 to 3 lives
    ds 1
; For an authored x from 5 to 139: HMxx's nibble, and the turns to wait.
Place
    .byte $70,$60,$50,$40,$30,$20,$10,$00,$F0,$E0,$D0,$C0,$B0,$A0,$90
    .byte $71,$61,$51,$41,$31,$21,$11,$01,$F1,$E1,$D1,$C1,$B1,$A1,$91
    .byte $72,$62,$52,$42,$32,$22,$12,$02,$F2,$E2,$D2,$C2,$B2,$A2,$92
    .byte $73,$63,$53,$43,$33,$23,$13,$03,$F3,$E3,$D3,$C3,$B3,$A3,$93
    .byte $74,$64,$54,$44,$34,$24,$14,$04,$F4,$E4,$D4,$C4,$B4,$A4,$94
    .byte $75,$65,$55,$45,$35,$25,$15,$05,$F5,$E5,$D5,$C5,$B5,$A5,$95
    .byte $76,$66,$56,$46,$36,$26,$16,$06,$F6,$E6,$D6,$C6,$B6,$A6,$96
    .byte $77,$67,$57,$47,$37,$27,$17,$07,$F7,$E7,$D7,$C7,$B7,$A7,$97
    .byte $78,$68,$58,$48,$38,$28,$18,$08,$F8,$E8,$D8,$C8,$B8,$A8,$98
RowColour
    .byte RED,YELLOW,GREEN,BLUE
RowArt
    .byte <Moth,<Crab,<Crab,<Beetle
RowEnd
    .byte 8,22,36,50        ; the first line below each row, from the first row
ColumnBit
    .byte 1,2,4,8,16,32
; NUSIZ for three raiders 32 apart, as bits 0, 2 and 4: one copy, two 32 apart
; ($02), two 64 apart ($04), three ($06), or $80 for none. And the first of
; them that lives, as pixels from the swarm's x, for P0 and for P1.
Copies
    .byte $80,$00,$80,$80,$00,$02,$80,$80,$80,$80,$80
    .byte $80,$80,$80,$80,$80,$00,$04,$80,$80,$02,$06
First0
    .byte $00,$00,$00,$00,$20,$00,$00,$00,$00,$00,$00
    .byte $00,$00,$00,$00,$00,$40,$00,$00,$00,$20,$00
First1
    .byte $00,$10,$00,$00,$30,$10,$00,$00,$00,$00,$00
    .byte $00,$00,$00,$00,$00,$50,$10,$00,$00,$30,$10
; The first and the last living column of the swarm, as pixels from its x, for
; the 64 sets of columns that can have somebody in them.
    align 256
FirstX
    .byte $00,$00,$10,$00,$20,$00,$10,$00
    .byte $30,$00,$10,$00,$20,$00,$10,$00
    .byte $40,$00,$10,$00,$20,$00,$10,$00
    .byte $30,$00,$10,$00,$20,$00,$10,$00
    .byte $50,$00,$10,$00,$20,$00,$10,$00
    .byte $30,$00,$10,$00,$20,$00,$10,$00
    .byte $40,$00,$10,$00,$20,$00,$10,$00
    .byte $30,$00,$10,$00,$20,$00,$10,$00
LastX
    .byte $00,$00,$10,$10,$20,$20,$20,$20
    .byte $30,$30,$30,$30,$30,$30,$30,$30
    .byte $40,$40,$40,$40,$40,$40,$40,$40
    .byte $40,$40,$40,$40,$40,$40,$40,$40
    .byte $50,$50,$50,$50,$50,$50,$50,$50
    .byte $50,$50,$50,$50,$50,$50,$50,$50
    .byte $50,$50,$50,$50,$50,$50,$50,$50
    .byte $50,$50,$50,$50,$50,$50,$50,$50
; The barriers when they are whole, and for each column of 4 pixels its byte in
; a row of blocks and its bit.
Whole
    .byte $3C,$3C,$3C,$3C
    .byte $3C,$3C,$3C,$3C
    .byte $3C,$3C,$3C,$3C
    .byte $3C,$3C,$3C,$3C
BlockByte
    .byte 0,0,0,0,0,0,0,0
    .byte 0,0,0,0,1,1,1,1
    .byte 1,1,1,1,3,3,3,3
    .byte 3,3,3,3,2,2,2,2
    .byte 2,2,2,2,0,0,0,0
BlockBit
    .byte $00,$00,$00,$00,$80,$40,$20,$10
    .byte $08,$04,$02,$01,$01,$02,$04,$08
    .byte $10,$20,$40,$80,$80,$40,$20,$10
    .byte $08,$04,$02,$01,$01,$02,$04,$08
    .byte $10,$20,$40,$80,$00,$00,$00,$00
LinesAbove
    .byte BARRIER_LINE-3,BARRIER_LINE-1,BARRIER_LINE+1
TablesEnd

    org $FFFC
    .word Reset
    .word Reset
