; ---------------------------------------------------------------------------
; HAPPY NEW YEAR 2027 -- a fireworks demo for the Atari 2600
;
; Hand-written 6502, not compiled from the Player1DSL. NTSC, 262 scanlines,
; 4 KiB, no bankswitching.
;
; Build:  sh tools/build-asm.sh examples/new-year-2027/new-year-2027.asm
;
; It runs by itself. Hold the joystick button for a finale: rockets launch
; with no pause between them.
;
; THE PICTURE, 208 lines: 16 more than the usual 192, so that the sky reaches
; the top of an emulator's window. A television hides most of the extra ones.
;   0         sky, with nothing in it
;   1-116     sky: two fireworks, one per player object, over a gradient
;   117       the players are switched off, the playfield set to mirror
;   118-130   the city, a mirrored playfield in black
;   131       black, the playfield set back to repeat
;   132-207   HAPPY / NEW YEAR / 2027, an asymmetric playfield: PF0, PF1 and
;             PF2 are each written twice a line, the second time after the
;             beam has drawn the left copy and before it reaches the right
; ---------------------------------------------------------------------------

    processor 6502

VSYNC   = $00
VBLANK  = $01
WSYNC   = $02
NUSIZ0  = $04
NUSIZ1  = $05
COLUP0  = $06
COLUPF  = $08
COLUBK  = $09
CTRLPF  = $0A
PF0     = $0D
PF1     = $0E
PF2     = $0F
RESP0   = $10
AUDC0   = $15
AUDF0   = $17
AUDV0   = $19
GRP0    = $1B
GRP1    = $1C
HMP0    = $20
HMOVE   = $2A
INPT4   = $3C
INTIM   = $0284
TIM64T  = $0296

SKYH    = 116           ; lines of sky
CITYH   = 13            ; lines of city
TEXTH   = 76            ; lines of text
BURSTH  = 48            ; lines in one frame of firework art
FTIME   = 8             ; television frames each burst frame is shown
LASTFR  = 6             ; the last burst frame

; --- RAM. Everything indexed by X has one byte per firework.
Frame   = $80
RndLo   = $81
RndHi   = $82
NextCol = $83
G0      = $84
G1      = $85
Ptr0    = $86           ; and $87
Ptr1    = $88           ; and $89
State   = $8A           ; 0 waiting, 1 rising, 2 bursting
PosX    = $8C
SkyY    = $8E           ; first sky line of the art; OFFSKY hides it
Timer   = $90
Hue     = $92
Fr      = $94           ; 0 the rocket, 1-6 the burst
Target  = $96
Temp    = $98
OFFSKY  = 200

    org $F000

Start
    sei
    cld
    ldx #0
    txa
Clear
    sta $00,x           ; the TIA, then RAM
    inx
    bne Clear
    ldx #$FF
    txs

    lda #$A7
    sta RndLo
    lda #$20
    sta RndHi
    lda #7              ; both players four times as wide
    sta NUSIZ0
    sta NUSIZ1
    lda #OFFSKY
    sta SkyY
    sta SkyY+1
    lda #10
    sta Timer
    lda #45
    sta Timer+1

; ===========================================================================
MainLoop
    lda #2
    sta WSYNC
    sta VSYNC
    sta WSYNC
    sta WSYNC
    lda #0
    sta WSYNC
    sta VSYNC
    lda #25
    sta TIM64T

    ; the art's address less its first line, so (Ptr),y needs no subtraction
    ldx Fr
    sec
    lda FrameLo,x
    sbc SkyY
    sta Ptr0
    lda FrameHi,x
    sbc #0
    sta Ptr0+1
    ldx Fr+1
    sec
    lda FrameLo,x
    sbc SkyY+1
    sta Ptr1
    lda FrameHi,x
    sbc #0
    sta Ptr1+1

    ldx #1
    lda PosX+1
    jsr Place
    dex
    lda PosX
    jsr Place
    sta WSYNC
    sta HMOVE

    lda #0
    sta G0
    sta G1
    sta CTRLPF
    ldy #0
WaitBlank
    lda INTIM
    bne WaitBlank
    ldx SkyCol          ; line 0 is sky too
    sta WSYNC
    sta VBLANK          ; A is 0
    stx COLUBK
    jmp SkyLoop

; ===========================================================================
; The kernel. It starts a page so that no branch in it crosses one.
    ALIGN 256

SkyLoop                 ; the art shown was fetched on the line before
    sta WSYNC
    lda G0              ; 3
    sta GRP0            ; 6
    lda G1              ; 9
    sta GRP1            ; 12
    lda SkyCol,y        ; 16
    sta COLUBK          ; 19
    tya                 ; 21
    sec                 ; 23
    sbc SkyY            ; 26
    cmp #BURSTH         ; 28  carry clear: this line is inside the art
    lda #0              ; 30
    bcs Sky0            ; 32
    lda (Ptr0),y        ; 38
Sky0
    sta G0              ; 41
    tya                 ; 43
    sec                 ; 45
    sbc SkyY+1          ; 48
    cmp #BURSTH         ; 50
    lda #0              ; 52
    bcs Sky1            ; 54
    lda (Ptr1),y        ; 60
Sky1
    sta G1              ; 63
    iny                 ; 65
    cpy #SKYH           ; 67
    bne SkyLoop         ; 70, and WSYNC lands on 73 of 76

    sta WSYNC
    lda #0
    sta GRP0
    sta GRP1
    sta COLUPF
    lda #1
    sta CTRLPF          ; mirror the right half
    ldy #0
CityLoop
    sta WSYNC
    lda City0,y         ; 4
    sta PF0             ; 7
    lda City1,y         ; 11
    sta PF1             ; 14
    lda City2,y         ; 18
    sta PF2             ; 21
    iny
    cpy #CITYH
    bne CityLoop

    sta WSYNC
    lda #0
    sta COLUBK
    sta PF0
    sta PF1
    sta PF2
    sta CTRLPF          ; repeat, for the two different halves
    ldx Frame
    lda Rainbow,x
    sta NextCol
    ldy #0
TextLoop
    sta WSYNC
    lda NextCol         ; 3
    sta COLUPF          ; 6
    lda TxtL0,y         ; 10
    sta PF0             ; 13  left PF0 is drawn from 22.7
    lda TxtL1,y         ; 17
    sta PF1             ; 20  from 28
    lda TxtL2,y         ; 24
    sta PF2             ; 27  from 38.7
    lda TxtR0,y         ; 31
    sta PF0             ; 34  between 28 and 49.3
    tya                 ; 36
    clc                 ; 38
    adc Frame           ; 41
    tax                 ; 43
    lda TxtR1,y         ; 47
    sta PF1             ; 50  between 38.7 and 54.7
    lda TxtR2,y         ; 54
    sta PF2             ; 57  between 49.3 and 65.3
    lda Rainbow,x       ; 61
    sta NextCol         ; 64
    iny                 ; 66
    cpy #TEXTH          ; 68
    bne TextLoop        ; 71, and WSYNC lands on 74

    lda #2
    sta WSYNC
    sta VBLANK
    lda #36
    sta TIM64T
    lda #0
    sta PF0
    sta PF1
    sta PF2

    inc Frame

    ldx #1
EachFirework
    jsr Update
    jsr Sound
    jsr Colour
    dex
    bpl EachFirework

WaitOver
    lda INTIM
    bne WaitOver
    jmp MainLoop

; ===========================================================================
; One firework's life, X = 0 or 1.
Update
    lda State,x
    beq Waiting
    cmp #1
    beq Rising

    dec Timer,x         ; bursting
    bne Done
    lda #FTIME
    sta Timer,x
    inc Fr,x
    lda Fr,x
    cmp #LASTFR+1
    bcc Done
    lda #0              ; burnt out
    sta Fr,x
    sta State,x
    lda #OFFSKY
    sta SkyY,x
    jsr Random
    and #31
    clc
    adc #6
    sta Timer,x
Done
    rts

Waiting
    lda INPT4           ; bit 7 is clear while the button is held
    bpl Launch
    dec Timer,x
    bne Done
Launch
    jsr Random
    and #127
    cmp #124
    bcc InSight
    sbc #64
InSight
    sta PosX,x
    jsr Random
    and #63
    cmp #53
    bcc LowEnough
    sbc #32
LowEnough
    clc
    adc #38             ; the spark bursts on line 38 to 90
    sta Target,x
    jsr Random
    and #7
    tay
    lda Hues,y
    sta Hue,x
    lda #SKYH
    sta SkyY,x
    inc State,x
    rts

Rising
    dec SkyY,x
    dec SkyY,x
    lda SkyY,x
    cmp Target,x
    bcs Done
    sbc #BURSTH/2-1     ; carry is clear: centre the burst on the spark
    sta SkyY,x
    inc State,x
    inc Fr,x
    lda #FTIME
    sta Timer,x
    rts

; A rising whistle, then a burst of noise that dies away.
Sound
    lda State,x
    beq Silent
    cmp #1
    beq Whistle
    ldy Fr,x
    lda BoomVol,y
    sta AUDV0,x
    lda #8
    sta AUDC0,x
    lda BoomPitch,y
    sta AUDF0,x
    rts
Whistle
    lda #4
    sta AUDC0,x
    lda SkyY,x          ; higher in the sky, higher in pitch
    lsr
    lsr
    sta AUDF0,x
    lda #2
Silent
    sta AUDV0,x
    rts

; Bright at the burst, fading, then the last sparks glitter.
Colour
    ldy Fr,x
    beq Spark
    lda Bright,y
    cpy #5
    bcc Steady
    sta Temp
    lda Frame
    and #4
    beq Glitter
    lda Temp
Steady
    ora Hue,x
    sta COLUP0,x
    rts
Glitter
    lda #$0E
    sta COLUP0,x
    rts
Spark
    lda #$1E            ; the rocket is always gold
    sta COLUP0,x
    rts

; Put player X at pixel A: count 15-pixel steps, then trim with HMOVE.
Place
    sta WSYNC
    sec
Divide
    sbc #15
    bcs Divide
    eor #7
    asl
    asl
    asl
    asl
    sta HMP0,x
    sta RESP0,x
    rts

; A 16-bit shift register, stepped eight times. Keeps X.
Random
    ldy #8
Step
    lsr RndHi
    ror RndLo
    bcc NoTap
    lda RndHi
    eor #$B4
    sta RndHi
NoTap
    dey
    bne Step
    lda RndLo
    rts

Hues
    .byte $10,$30,$40,$50,$A0,$C0,$D0,$20
Bright                  ; by art frame
    .byte $0E,$0E,$0E,$0C,$0A,$08,$06
BoomVol
    .byte 0,10,8,6,4,2,1
BoomPitch
    .byte 0,10,14,18,22,26,30

    ALIGN 256

; Text, one byte per scanline per playfield register. The letters:
;   .........X.X..X..XXX.XXX.X...X..........
;   .........X.X.X.X.X.X.X.X..X.X...........
;   .........XXX.XXX.XXX.XXX...X............
;   .........X.X.X.X.X...X.....X............
;   .........X.X.X.X.X...X.....X............
;   
;   ..X...X.XXX.X...X...X...X.XXX..X..XXX...
;   ..XX..X.X...X...X....X.X..X...X.X.X.X...
;   ..X.X.X.XX..X.X.X.....X...XX..XXX.XX....
;   ..X..XX.X...X.X.X.....X...X...X.X.X.X...
;   ..X...X.XXX..X.X......X...XXX.X.X.X.X...
;   
;   ............XXX.XXX.XXX.XXX.............
;   ..............X.X.X...X...X.............
;   ............XXX.X.X.XXX..X..............
;   ............X...X.X.X....X..............
;   ............XXX.XXX.XXX..X..............
;   

TxtL0
    .byte $00,$00,$00,$00,$00,$00,$00,$00,$00,$00,$00,$00,$00,$00,$00,$00
    .byte $00,$00,$00,$00,$00,$00,$00,$00,$00,$00,$00,$00,$40,$40,$40,$40
    .byte $C0,$C0,$C0,$C0,$40,$40,$40,$40,$40,$40,$40,$40,$40,$40,$40,$40
    .byte $00,$00,$00,$00,$00,$00,$00,$00,$00,$00,$00,$00,$00,$00,$00,$00
    .byte $00,$00,$00,$00,$00,$00,$00,$00,$00,$00,$00,$00

TxtL1
    .byte $00,$00,$00,$00,$05,$05,$05,$05,$05,$05,$05,$05,$07,$07,$07,$07
    .byte $05,$05,$05,$05,$05,$05,$05,$05,$00,$00,$00,$00,$2E,$2E,$2E,$2E
    .byte $28,$28,$28,$28,$AC,$AC,$AC,$AC,$68,$68,$68,$68,$2E,$2E,$2E,$2E
    .byte $00,$00,$00,$00,$00,$00,$00,$00,$00,$00,$00,$00,$00,$00,$00,$00
    .byte $00,$00,$00,$00,$00,$00,$00,$00,$00,$00,$00,$00

TxtL2
    .byte $00,$00,$00,$00,$E4,$E4,$E4,$E4,$AA,$AA,$AA,$AA,$EE,$EE,$EE,$EE
    .byte $2A,$2A,$2A,$2A,$2A,$2A,$2A,$2A,$00,$00,$00,$00,$11,$11,$11,$11
    .byte $11,$11,$11,$11,$15,$15,$15,$15,$15,$15,$15,$15,$0A,$0A,$0A,$0A
    .byte $00,$00,$00,$00,$77,$77,$77,$77,$54,$54,$54,$54,$57,$57,$57,$57
    .byte $51,$51,$51,$51,$77,$77,$77,$77,$00,$00,$00,$00

    ALIGN 256

TxtR0
    .byte $00,$00,$00,$00,$E0,$E0,$E0,$E0,$A0,$A0,$A0,$A0,$E0,$E0,$E0,$E0
    .byte $20,$20,$20,$20,$20,$20,$20,$20,$00,$00,$00,$00,$10,$10,$10,$10
    .byte $A0,$A0,$A0,$A0,$40,$40,$40,$40,$40,$40,$40,$40,$40,$40,$40,$40
    .byte $00,$00,$00,$00,$70,$70,$70,$70,$40,$40,$40,$40,$70,$70,$70,$70
    .byte $10,$10,$10,$10,$70,$70,$70,$70,$00,$00,$00,$00

TxtR1
    .byte $00,$00,$00,$00,$44,$44,$44,$44,$28,$28,$28,$28,$10,$10,$10,$10
    .byte $10,$10,$10,$10,$10,$10,$10,$10,$00,$00,$00,$00,$B9,$B9,$B9,$B9
    .byte $22,$22,$22,$22,$33,$33,$33,$33,$22,$22,$22,$22,$3A,$3A,$3A,$3A
    .byte $00,$00,$00,$00,$E0,$E0,$E0,$E0,$20,$20,$20,$20,$40,$40,$40,$40
    .byte $40,$40,$40,$40,$40,$40,$40,$40,$00,$00,$00,$00

TxtR2
    .byte $00,$00,$00,$00,$00,$00,$00,$00,$00,$00,$00,$00,$00,$00,$00,$00
    .byte $00,$00,$00,$00,$00,$00,$00,$00,$00,$00,$00,$00,$1C,$1C,$1C,$1C
    .byte $15,$15,$15,$15,$0D,$0D,$0D,$0D,$15,$15,$15,$15,$15,$15,$15,$15
    .byte $00,$00,$00,$00,$00,$00,$00,$00,$00,$00,$00,$00,$00,$00,$00,$00
    .byte $00,$00,$00,$00,$00,$00,$00,$00,$00,$00,$00,$00

    ALIGN 256

Rainbow  ; scrolled through the letters by Frame
    .byte $0E,$0E,$0E,$0E,$1C,$1C,$1C,$1C,$2C,$2C,$2C,$2C,$3C,$3C,$3C,$3C
    .byte $4C,$4C,$4C,$4C,$5C,$5C,$5C,$5C,$6C,$6C,$6C,$6C,$7C,$7C,$7C,$7C
    .byte $8C,$8C,$8C,$8C,$9C,$9C,$9C,$9C,$AC,$AC,$AC,$AC,$BC,$BC,$BC,$BC
    .byte $CC,$CC,$CC,$CC,$DC,$DC,$DC,$DC,$EC,$EC,$EC,$EC,$FC,$FC,$FC,$FC
    .byte $0E,$0E,$0E,$0E,$1C,$1C,$1C,$1C,$2C,$2C,$2C,$2C,$3C,$3C,$3C,$3C
    .byte $4C,$4C,$4C,$4C,$5C,$5C,$5C,$5C,$6C,$6C,$6C,$6C,$7C,$7C,$7C,$7C
    .byte $8C,$8C,$8C,$8C,$9C,$9C,$9C,$9C,$AC,$AC,$AC,$AC,$BC,$BC,$BC,$BC
    .byte $CC,$CC,$CC,$CC,$DC,$DC,$DC,$DC,$EC,$EC,$EC,$EC,$FC,$FC,$FC,$FC
    .byte $0E,$0E,$0E,$0E,$1C,$1C,$1C,$1C,$2C,$2C,$2C,$2C,$3C,$3C,$3C,$3C
    .byte $4C,$4C,$4C,$4C,$5C,$5C,$5C,$5C,$6C,$6C,$6C,$6C,$7C,$7C,$7C,$7C
    .byte $8C,$8C,$8C,$8C,$9C,$9C,$9C,$9C,$AC,$AC,$AC,$AC,$BC,$BC,$BC,$BC
    .byte $CC,$CC,$CC,$CC,$DC,$DC,$DC,$DC,$EC,$EC,$EC,$EC,$FC,$FC,$FC,$FC
    .byte $0E,$0E,$0E,$0E,$1C,$1C,$1C,$1C,$2C,$2C,$2C,$2C,$3C,$3C,$3C,$3C
    .byte $4C,$4C,$4C,$4C,$5C,$5C,$5C,$5C,$6C,$6C,$6C,$6C,$7C,$7C,$7C,$7C
    .byte $8C,$8C,$8C,$8C,$9C,$9C,$9C,$9C,$AC,$AC,$AC,$AC,$BC,$BC,$BC,$BC
    .byte $CC,$CC,$CC,$CC,$DC,$DC,$DC,$DC,$EC,$EC,$EC,$EC,$FC,$FC,$FC,$FC

SkyCol  ; dark blue overhead, lighter at the horizon
    .byte $80,$80,$80,$80,$80,$80,$80,$80,$80,$80,$80,$80,$80,$80,$80,$80
    .byte $80,$80,$80,$80,$80,$80,$80,$80,$80,$80,$80,$80,$80,$80,$80,$80
    .byte $80,$80,$80,$80,$80,$80,$80,$80,$80,$80,$80,$80,$80,$80,$80,$80
    .byte $80,$80,$80,$80,$80,$80,$80,$80,$80,$80,$82,$82,$82,$82,$82,$82
    .byte $82,$82,$82,$82,$82,$82,$82,$82,$82,$82,$82,$82,$82,$82,$82,$82
    .byte $82,$82,$82,$82,$82,$82,$82,$82,$82,$82,$82,$82,$84,$84,$84,$84
    .byte $84,$84,$84,$84,$84,$84,$84,$84,$84,$84,$84,$84,$84,$84,$84,$84
    .byte $84,$84,$84,$84

City0
    .byte $00,$00,$00,$00,$00,$00,$C0,$C0,$C0,$F0,$F0,$F0,$F0

City1
    .byte $00,$00,$01,$01,$31,$31,$B1,$B7,$F7,$F7,$FF,$FF,$FF

City2
    .byte $80,$82,$83,$E3,$E3,$EF,$EF,$EF,$FF,$FF,$FF,$FF,$FF

; offset of each animation frame in BurstGfx

FrameLo
    .byte <(BurstGfx+0),<(BurstGfx+48),<(BurstGfx+96),<(BurstGfx+144),<(BurstGfx+192),<(BurstGfx+240),<(BurstGfx+288)

FrameHi
    .byte >(BurstGfx+0),>(BurstGfx+48),>(BurstGfx+96),>(BurstGfx+144),>(BurstGfx+192),>(BurstGfx+240),>(BurstGfx+288)

BurstGfx
    ; rocket: 16 rows, each drawn on 3 scanlines
    .byte $10,$10,$10  ; ...X....
    .byte $10,$10,$10  ; ...X....
    .byte $00,$00,$00  ; ........
    .byte $08,$08,$08  ; ....X...
    .byte $00,$00,$00  ; ........
    .byte $10,$10,$10  ; ...X....
    .byte $00,$00,$00  ; ........
    .byte $00,$00,$00  ; ........
    .byte $08,$08,$08  ; ....X...
    .byte $00,$00,$00  ; ........
    .byte $00,$00,$00  ; ........
    .byte $00,$00,$00  ; ........
    .byte $10,$10,$10  ; ...X....
    .byte $00,$00,$00  ; ........
    .byte $00,$00,$00  ; ........
    .byte $00,$00,$00  ; ........
    ; flash: 16 rows, each drawn on 3 scanlines
    .byte $00,$00,$00  ; ........
    .byte $00,$00,$00  ; ........
    .byte $00,$00,$00  ; ........
    .byte $00,$00,$00  ; ........
    .byte $00,$00,$00  ; ........
    .byte $00,$00,$00  ; ........
    .byte $18,$18,$18  ; ...XX...
    .byte $3C,$3C,$3C  ; ..XXXX..
    .byte $3C,$3C,$3C  ; ..XXXX..
    .byte $18,$18,$18  ; ...XX...
    .byte $00,$00,$00  ; ........
    .byte $00,$00,$00  ; ........
    .byte $00,$00,$00  ; ........
    .byte $00,$00,$00  ; ........
    .byte $00,$00,$00  ; ........
    .byte $00,$00,$00  ; ........
    ; opening: 16 rows, each drawn on 3 scanlines
    .byte $00,$00,$00  ; ........
    .byte $00,$00,$00  ; ........
    .byte $00,$00,$00  ; ........
    .byte $18,$18,$18  ; ...XX...
    .byte $00,$00,$00  ; ........
    .byte $24,$24,$24  ; ..X..X..
    .byte $18,$18,$18  ; ...XX...
    .byte $7E,$7E,$7E  ; .XXXXXX.
    .byte $7E,$7E,$7E  ; .XXXXXX.
    .byte $18,$18,$18  ; ...XX...
    .byte $24,$24,$24  ; ..X..X..
    .byte $00,$00,$00  ; ........
    .byte $18,$18,$18  ; ...XX...
    .byte $00,$00,$00  ; ........
    .byte $00,$00,$00  ; ........
    .byte $00,$00,$00  ; ........
    ; spokes: 16 rows, each drawn on 3 scanlines
    .byte $00,$00,$00  ; ........
    .byte $18,$18,$18  ; ...XX...
    .byte $18,$18,$18  ; ...XX...
    .byte $42,$42,$42  ; .X....X.
    .byte $24,$24,$24  ; ..X..X..
    .byte $18,$18,$18  ; ...XX...
    .byte $00,$00,$00  ; ........
    .byte $E7,$E7,$E7  ; XXX..XXX
    .byte $E7,$E7,$E7  ; XXX..XXX
    .byte $00,$00,$00  ; ........
    .byte $18,$18,$18  ; ...XX...
    .byte $24,$24,$24  ; ..X..X..
    .byte $42,$42,$42  ; .X....X.
    .byte $18,$18,$18  ; ...XX...
    .byte $18,$18,$18  ; ...XX...
    .byte $00,$00,$00  ; ........
    ; ring: 16 rows, each drawn on 3 scanlines
    .byte $18,$18,$18  ; ...XX...
    .byte $18,$18,$18  ; ...XX...
    .byte $42,$42,$42  ; .X....X.
    .byte $42,$42,$42  ; .X....X.
    .byte $24,$24,$24  ; ..X..X..
    .byte $00,$00,$00  ; ........
    .byte $81,$81,$81  ; X......X
    .byte $C3,$C3,$C3  ; XX....XX
    .byte $C3,$C3,$C3  ; XX....XX
    .byte $81,$81,$81  ; X......X
    .byte $00,$00,$00  ; ........
    .byte $24,$24,$24  ; ..X..X..
    .byte $42,$42,$42  ; .X....X.
    .byte $42,$42,$42  ; .X....X.
    .byte $18,$18,$18  ; ...XX...
    .byte $18,$18,$18  ; ...XX...
    ; sparks: 16 rows, each drawn on 3 scanlines
    .byte $18,$18,$18  ; ...XX...
    .byte $00,$00,$00  ; ........
    .byte $42,$42,$42  ; .X....X.
    .byte $00,$00,$00  ; ........
    .byte $81,$81,$81  ; X......X
    .byte $00,$00,$00  ; ........
    .byte $00,$00,$00  ; ........
    .byte $81,$81,$81  ; X......X
    .byte $81,$81,$81  ; X......X
    .byte $00,$00,$00  ; ........
    .byte $00,$00,$00  ; ........
    .byte $81,$81,$81  ; X......X
    .byte $00,$00,$00  ; ........
    .byte $42,$42,$42  ; .X....X.
    .byte $00,$00,$00  ; ........
    .byte $18,$18,$18  ; ...XX...
    ; embers: 16 rows, each drawn on 3 scanlines
    .byte $00,$00,$00  ; ........
    .byte $10,$10,$10  ; ...X....
    .byte $00,$00,$00  ; ........
    .byte $42,$42,$42  ; .X....X.
    .byte $00,$00,$00  ; ........
    .byte $00,$00,$00  ; ........
    .byte $80,$80,$80  ; X.......
    .byte $00,$00,$00  ; ........
    .byte $01,$01,$01  ; .......X
    .byte $00,$00,$00  ; ........
    .byte $80,$80,$80  ; X.......
    .byte $00,$00,$00  ; ........
    .byte $02,$02,$02  ; ......X.
    .byte $40,$40,$40  ; .X......
    .byte $00,$00,$00  ; ........
    .byte $14,$14,$14  ; ...X.X..

    org $FFFC
    .word Start
    .word Start
