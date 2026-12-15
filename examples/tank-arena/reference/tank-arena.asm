; ---------------------------------------------------------------------------
; tank-arena -- hand-written reference kernel
;
; This is the known-good artifact the Player1DSL compiler must eventually
; reproduce. It is written by hand, before any compiler code, so that the
; cycle costs the compiler will later claim are measured rather than assumed.
;
; Target: NTSC, 262 scanlines, 4 KiB unbanked.
; Build:  sh examples/tank-arena/reference/build.sh
; ---------------------------------------------------------------------------

    processor 6502
    include "vcs.h"

; --- Layout constants ------------------------------------------------------
HUD_DIGIT0_X    = 60        ; score band digit columns, symmetric about centre
HUD_DIGIT1_X    = 92
HUD_LINES       = 12        ; score band height (SPEC.md 4.4 band model)
FIELD_LINES     = 157       ; open field; pays for the 6-line band transition

; --- RAM map ($80-$FF, shared with the stack growing down from $FF) ---------
    seg.u variables
    org $80
tank0X      ds 1            ; $80 horizontal position, 0-159
tank0Y      ds 1            ; $81 visible-loop counter value at the sprite's top row
tank1X      ds 1            ; $82
tank1Y      ds 1            ; $83
gfx0        ds 1            ; $84 next line's GRP0 byte, computed one line ahead
gfx1        ds 1            ; $85 next line's GRP1 byte
lineTmp     ds 1            ; $86 current visible-loop counter, shared by both players
score0      ds 1            ; $87 BCD, one digit (0-9)
score1      ds 1            ; $88
digit0Ptr   ds 2            ; $89 pointer into DigitFont for score0's glyph
digit1Ptr   ds 2            ; $8B
hitFlag     ds 1            ; $8D debounce: latches accumulate while objects overlap
                            ; 14 bytes used; stack grows down from $FF

; --- Joystick masks (SWCHA, active LOW: a 0 bit means pressed) --------------
; High nibble is the left controller, low nibble the right.
J0_UP       = %00010000
J0_DOWN     = %00100000
J0_LEFT     = %01000000
J0_RIGHT    = %10000000
J1_UP       = %00000001
J1_DOWN     = %00000010
J1_LEFT     = %00000100
J1_RIGHT    = %00001000

; --- Arena bounds ----------------------------------------------------------
X_MIN       = 8
X_MAX       = 144
Y_MIN       = 12
Y_MAX       = 155

; --- Code ------------------------------------------------------------------
    seg code
    org $F000

Reset
    sei                     ; no interrupts (IRQ/NMI are not bonded out anyway)
    cld                     ; the 6507 HAS decimal mode; disable it until BCD scoring
    ldx #$FF
    txs                     ; stack starts at $FF and grows down into the same 128 bytes
    lda #0
.clearMem
    sta $00,x               ; clears TIA registers $00-$7F and RAM $80-$FF
    dex
    bne .clearMem
    sta $00                 ; x wrapped past 0; clear location $00 as well

    lda #$00
    sta COLUBK              ; black background
    lda #$0E
    sta COLUPF              ; white arena walls
    lda #$01
    sta CTRLPF              ; D0 = REF: the right half MIRRORS the left half.
                            ; There is one bit for this. SPEC.md 4.2 says
                            ; `mode mirror` and 4.4 says `mode reflect` for the
                            ; same thing -- one of the two spellings must go
                            ; (spec review 2.3).
    lda #$46
    sta COLUP0              ; tank 0 red
    lda #$86
    sta COLUP1              ; tank 1 blue

    ; starting positions
    lda #40
    sta tank0X
    lda #120
    sta tank0Y
    lda #110
    sta tank1X
    lda #60
    sta tank1Y

    lda #3
    sta score0              ; non-zero so both digits are visibly distinct
    lda #5
    sta score1

; ---------------------------------------------------------------------------
; Frame loop -- NTSC 262 lines: 3 VSYNC + 37 VBLANK + 192 visible + 30 overscan
;
; VBLANK and overscan are bounded by the RIOT timer rather than counted in
; WSYNCs. That is what makes "this work fits in non-visible time" enforceable
; at runtime instead of merely asserted -- the mechanism SPEC.md 3 names but
; never connects to the frame budget (spec review 3.2).
; ---------------------------------------------------------------------------
MainLoop

; --- VSYNC: exactly 3 lines ------------------------------------------------
    lda #2
    sta VSYNC
    sta WSYNC               ; VSYNC line 1
    sta WSYNC               ; VSYNC line 2
    sta WSYNC               ; VSYNC line 3
    lda #0
    sta VSYNC

; --- VBLANK: 37 lines ------------------------------------------------------
; MEASURED, not derived. The arithmetic says #43: 37 lines * 76 = 2812 cycles
; and 43*64 = 2752. Stella measured 261 scanlines with that value -- one short.
;
; The cause, isolated later by tests/fixtures/timing/timer-only.asm: a timer
; write's first decrement lands on the NEXT cycle, not after a full prescaler
; interval, so zero is reached at 1 + (N-1)*64 cycles rather than N*64. #43
; therefore gives 2689, not 2752 -- 35.4 lines, expiring inside line 36.
;
; #44 gives 1 + 43*64 = 2753 cycles = 36.2 lines, expiring inside line 37 for
; the trailing WSYNC to complete. Verified at 37 lines by the emulator.
    lda #44
    sta TIM64T

    ; -- read both joysticks and move the tanks --
    ; All of this runs in VBLANK, where there is real budget: 33 of the 37 lines
    ; are free once positioning takes its 4. That is the RIOT timer's purpose --
    ; it bounds this work so it cannot bleed into the visible frame.
    ;
    ; Note the Y sense is inverted: the field loop counts DOWN, so a larger
    ; tankY is higher up the screen. Joystick up therefore increments it.
    lda SWCHA
    and #J0_LEFT
    bne .noP0Left
    ldx tank0X
    cpx #X_MIN
    bcc .noP0Left
    dec tank0X
.noP0Left
    lda SWCHA
    and #J0_RIGHT
    bne .noP0Right
    ldx tank0X
    cpx #X_MAX
    bcs .noP0Right
    inc tank0X
.noP0Right
    lda SWCHA
    and #J0_UP
    bne .noP0Up
    ldx tank0Y
    cpx #Y_MAX
    bcs .noP0Up
    inc tank0Y
.noP0Up
    lda SWCHA
    and #J0_DOWN
    bne .noP0Down
    ldx tank0Y
    cpx #Y_MIN
    bcc .noP0Down
    dec tank0Y
.noP0Down

    lda SWCHA
    and #J1_LEFT
    bne .noP1Left
    ldx tank1X
    cpx #X_MIN
    bcc .noP1Left
    dec tank1X
.noP1Left
    lda SWCHA
    and #J1_RIGHT
    bne .noP1Right
    ldx tank1X
    cpx #X_MAX
    bcs .noP1Right
    inc tank1X
.noP1Right
    lda SWCHA
    and #J1_UP
    bne .noP1Up
    ldx tank1Y
    cpx #Y_MAX
    bcs .noP1Up
    inc tank1Y
.noP1Up
    lda SWCHA
    and #J1_DOWN
    bne .noP1Down
    ldx tank1Y
    cpx #Y_MIN
    bcc .noP1Down
    dec tank1Y
.noP1Down

    ; -- resolve each score digit to a font pointer --
    ; Done once per frame in VBLANK so the HUD kernel can use (zp),y and stay
    ; inside horizontal blank.
    lda score0
    asl
    asl
    asl                     ; digit * 8 bytes per glyph
    clc
    adc #<DigitFont
    sta digit0Ptr
    lda #>DigitFont
    adc #0
    sta digit0Ptr+1

    lda score1
    asl
    asl
    asl
    clc
    adc #<DigitFont
    sta digit1Ptr
    lda #>DigitFont
    adc #0
    sta digit1Ptr+1

    ; -- position both players at the HUD digit columns --
    ; P0 and P1 serve the score band first, then get repositioned for the tanks
    ; at the band boundary. Positioning here costs 5 of the 37 VBLANK lines, and
    ; puts the HMOVE comb on an invisible line (spec review 3.3).
    lda #HUD_DIGIT0_X
    ldx #0                  ; object 0 = player 0
    jsr PosObjectX
    ; One line BETWEEN the calls, so the second call's HMCLR does not land on
    ; the line the first call's HMOVE was strobed on. Back to back it landed 57
    ; colour clocks later, and Stella put the first digit 22 pixels left of
    ; HUD_DIGIT0_X -- 60 mod 15 is 0 -- while our emulator drew it where it
    ; belongs. See docs/kernel-measurements.md. The timer below absorbs the
    ; line, so no count changes.
    sta WSYNC
    lda #HUD_DIGIT1_X
    ldx #1                  ; object 1 = player 1
    jsr PosObjectX

.waitVBlank
    lda INTIM
    bne .waitVBlank
    sta WSYNC
    sta VBLANK              ; A is 0 after the loop: blanking off

; --- VISIBLE: 192 lines ----------------------------------------------------
; The arena is static per region, so the playfield registers are written once
; per region rather than once per line. That costs zero cycles inside the line
; loops and leaves the entire 76-cycle budget for the players added next.
;
; Playfield bit order is not left-to-right: PF0 uses only D4-D7 (D4 leftmost),
; PF1 runs D7->D0, PF2 runs D0->D7. $10 in PF0 is the leftmost 4-pixel block.

    ; ======================= HUD BAND: 12 lines =========================
    ; One BCD digit per player. P0 and P1 are the ONLY movable objects on this
    ; machine, so the score band and the tanks compete for the same two -- the
    ; band is reused vertically, then both objects are repositioned below.
    ;
    ; Deliberately one digit per side, not two. NUSIZ copies cannot help: copies
    ; share graphics, so three copies render the SAME digit three times. Real
    ; multi-digit scores require rewriting GRP0 mid-line between copies, at
    ; precise cycle offsets. That is a separate kernel, and its cost belongs in
    ; its own increment rather than being smuggled into this measurement.
    lda #0
    sta PF0                 ; no arena walls behind the score
    sta PF1
    sta PF2
    lda #$0E
    sta COLUP0              ; white digits
    sta COLUP1

    ldx #2                  ; 2 blank lines above the glyphs
.hudTop
    sta WSYNC
    dex
    bne .hudTop

    ldy #0
.hudDigit                   ; 8 glyph rows
    sta WSYNC
    lda (digit0Ptr),y
    sta GRP0                ; lands ~cycle 8, inside horizontal blank
    lda (digit1Ptr),y
    sta GRP1                ; lands ~cycle 16, still inside blank
    iny
    cpy #8
    bne .hudDigit

    ; Same hazard as the openField -> bottomWall transition: this loop falls
    ; through at cycle 22 with no horizontal blank left, so clearing GRP here
    ; would land at pixel 13 (GRP0) and pixel 22 (GRP1) -- blanking both
    ; players BEFORE the beam reaches the digit columns at x=60 and x=92.
    ; Measured symptom without this WSYNC: row 7 of both digits missing.
    sta WSYNC

    lda #0
    sta GRP0
    sta GRP1
    ldx #1                  ; 1 blank line below; the WSYNC above supplies the other
.hudBottom
    sta WSYNC
    dex
    bne .hudBottom
                            ; 2 + 8 + 2 = HUD_LINES

    ; ==================== BAND TRANSITION: the measurement ===============
    ; THE finding this increment exists to produce. The score band leaves P0/P1
    ; at the HUD digit columns; the field needs them at the tanks' gameplay
    ; columns. Repositioning is not free and cannot happen in VBLANK, because
    ; VBLANK is over -- the HUD has already been drawn.
    ;
    ; PosObjectX costs 2 scanlines per object, and one more separates the two
    ; calls, so this boundary costs 5 VISIBLE scanlines before the comb line.
    ; SPEC.md 4.4's band model budgets ZERO for it: 12 + 168 + 12
    ; sums to exactly 192 with nothing left for the transition.
    ;
    ; The HMOVE comb also lands on visible lines here, unlike the VBLANK case.
    lda tank0X
    ldx #0
    jsr PosObjectX
    ; One line BETWEEN the calls, as in vertical blank, and for the same reason.
    ; Back to back the second call's HMCLR landed 60 colour clocks after the
    ; first call's HMOVE -- 60 rather than 57 because this x is a zero-page
    ; load -- and Stella put tank 0 22 pixels left whenever tank0X mod 15 was 0.
    ; The tanks are repositioned here every frame, so driving tank 0 across the
    ; field made it jump. See docs/kernel-measurements.md.
    sta WSYNC
    lda tank1X
    ldx #1
    jsr PosObjectX

    ; Absorb the HMOVE comb on a black line.
    ;
    ; PosObjectX ends `sta WSYNC / sta HMOVE / rts`, so the second call strobes
    ; HMOVE at the start of the line the wall setup then runs on -- and HMOVE
    ; extends that line's horizontal blank by 8 pixels. Measured: an 8-pixel
    ; black notch down the left of the first white wall line.
    ;
    ; The comb cannot be suppressed; it can only be placed. This WSYNC spends
    ; one line so it falls on a line where the playfield is still 0 from the
    ; HUD band -- black comb on black background, invisible.
    ;
    ; So the band transition costs SIX visible scanlines: two per object to
    ; reposition, one between the two calls, and one to absorb the comb.
    sta WSYNC

    ; -- top wall: 8 solid lines --
    ; Writes are ordered by DEADLINE rather than readability: PF0 is read at
    ; pixel 0, PF1 at 16, PF2 at 48, and the colour registers are not read at
    ; all on this line since no player draws over the wall. The WSYNC above now
    ; provides a full blank, so this ordering is no longer load-bearing -- but
    ; it is the ordering a code generator must produce when a boundary does not
    ; get a WSYNC of its own.
    lda #$F0
    sta PF0                 ; deadline: pixel 0
    lda #$FF
    sta PF1                 ; deadline: pixel 16
    sta PF2                 ; deadline: pixel 48

    lda #$46
    sta COLUP0              ; back to tank colours; no deadline on this line
    lda #$86
    sta COLUP1

    ldx #8
.topWall
    sta WSYNC
    dex
    bne .topWall

    ; -- open field: 176 lines, side walls only --
    lda #$10                ; leftmost block only; REF mirrors it to the right
    sta PF0
    lda #0
    sta PF1
    sta PF2
    sta gfx0
    sta gfx1
    sta GRP0
    sta GRP1

    ; Graphics for each line are computed one line AHEAD and written straight
    ; after WSYNC, so both GRP writes land inside horizontal blank. Computing
    ; them inline instead would push the second write into the visible region
    ; and tear whichever tank sits left of the beam at that moment.
    ; Consequence of computing ahead: a sprite whose top row is computed at
    ; counter N is displayed on line N-1, so tankY is the counter value one
    ; line above the visible top row.
    ldx #FIELD_LINES
.openField
    sta WSYNC
    lda gfx0
    sta GRP0
    lda gfx1
    sta GRP1
    stx lineTmp

    lda tank0Y              ; --- player 0, next line ---
    sec
    sbc lineTmp
    cmp #8                  ; unsigned: underflow lands well above 8
    bcs .p0blank
    tay
    lda TankSprite,y
    jmp .p0store
.p0blank
    lda #0
.p0store
    sta gfx0

    lda tank1Y              ; --- player 1, next line ---
    sec
    sbc lineTmp
    cmp #8
    bcs .p1blank
    tay
    lda TankSprite,y
    jmp .p1store
.p1blank
    lda #0
.p1store
    sta gfx1

    dex
    bne .openField          ; worst case ~73 of the 76 cycles in a line

    ; A loop exit leaves no horizontal blank: the last iteration falls through
    ; at roughly cycle 55, so the region-transition writes below would land in
    ; the VISIBLE part of that line. Measured symptom without this WSYNC:
    ; `sta PF0` completed at cycle 68 = colour clock 204 = pixel 136, and under
    ; REF the mirrored right half runs PF2, PF1, then PF0 at pixels 144-159 --
    ; so pixels 144-159 turned white for one line, a ~16-pixel sliver at the
    ; bottom right. WSYNC first so every write lands in blank.
    ;
    ; The topWall -> openField transition above needs no such WSYNC because it
    ; already runs immediately after one.
    sta WSYNC

    lda #0
    sta GRP0
    sta GRP1                ; no sprite bleed into the bottom wall

    ; -- bottom wall: 8 solid lines --
    lda #$F0
    sta PF0
    lda #$FF
    sta PF1
    sta PF2
    ldx #8
.bottomWall
    sta WSYNC
    dex
    bne .bottomWall
                            ; 8 + 176 + 8 = 192

; --- OVERSCAN: 30 lines ----------------------------------------------------
; MEASURED. A timer write's first decrement lands on the NEXT cycle, so zero
; is reached at 1 + (N-1)*64 cycles, not N*64. #35 therefore gives 2177 cycles
; = 28.6 lines and produced only 29 -- one short of the 30 this comment used to
; claim. #36 gives 2241 = 29.5 lines, expiring inside line 30 for the trailing
; WSYNC to complete.
    lda #2
    sta VBLANK              ; blanking on
    lda #36
    sta TIM64T

    ; -- collisions --
    ; Read AFTER the visible region and cleared here, in blank: the latches
    ; accumulate across the whole frame rather than reporting an instant.
    ;
    ; CXPPMM D7 is the P0/P1 pair. That is usable directly ONLY because each
    ; logical actor owns a whole TIA object this frame. The moment a player
    ; object is multiplexed across several actors, the latch still reports "a
    ; collision happened" and can no longer say WHICH actor -- so any rule
    ; needing actor identity falls back to software (spec review 3.6).
    ;
    ; The latch is also level, not edge: it stays set for every frame the tanks
    ; overlap. Scoring needs its own edge detection, which is game semantics the
    ; hardware does not provide.
    bit CXPPMM
    bpl .noContact
    lda hitFlag
    bne .contactDone        ; already scored this contact
    lda score0
    clc
    adc #1
    cmp #10
    bcc .scoreOk
    lda #0                  ; single digit wraps 9 -> 0
.scoreOk
    sta score0
    lda #1
    sta hitFlag
    jmp .contactDone
.noContact
    lda #0
    sta hitFlag
.contactDone
    sta CXCLR               ; strobe: clear all latches for the next frame

.waitOverscan
    lda INTIM
    bne .waitOverscan
    sta WSYNC

    jmp MainLoop

; ---------------------------------------------------------------------------
; PosObjectX -- set one object's horizontal position.
;   A = target x, 0..159
;   X = object index: 0 = P0, 1 = P1, 2 = M0, 3 = M1, 4 = ball
;
; Costs 2 scanlines, so it belongs in VBLANK. Coarse placement comes from
; strobing RESPx wherever the beam happens to be; the loop body is 5 CPU
; cycles = 15 colour clocks, which is the only reason "15" appears here. The
; HARDWARE granularity is 3 colour clocks -- one CPU cycle. HMPx then trims
; by -8..+7 and HMOVE applies it.
;
; HMP0+x covers $20-$24 and RESP0+x covers $10-$14, so one routine serves all
; five movable objects.
; ---------------------------------------------------------------------------
    ; Sixteen-byte alignment keeps `.divide` and the instruction after its `bcs`
    ; on one page. Measured 2026-12-14: four bytes inserted ahead of this routine
    ; put `bcs` at $F1FE and its fall-through at $F200, a taken branch across a
    ; page costs a cycle more per iteration, and every tank rendered 12 to 15
    ; pixels right. This kernel had been two bytes from that since step 1.
    align 16
PosObjectX subroutine
    ; HMCLR first, and BEFORE the WSYNC. One HMOVE strobe moves every object
    ; whose HMxx is set, not just the one this call positioned -- so without
    ; this, the next call's HMOVE applied THIS object's adjustment a second
    ; time and left it displaced. Measured, and confirmed in Stella against a
    ; fixture pair: docs/kernel-measurements.md, "One HMOVE moves every object".
    ;
    ; Before the WSYNC because every cycle after it moves the beam the divide
    ; loop counts against; an instruction added there shifts every object nine
    ; pixels right. Here the WSYNC absorbs the cost.
    sta HMCLR
    sta WSYNC               ; line 1: begin from a known beam position
    sec
.divide
    sbc #15
    bcs .divide             ; each iteration advances the beam 15 colour clocks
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

; --- Sprite data -----------------------------------------------------------
; Aligned so the 8-byte table cannot straddle a page boundary, which would add
; an unpredictable cycle to `lda TankSprite,y` inside the visible kernel.
; --- Digit font ------------------------------------------------------------
; Ten 8-row glyphs. Page-aligned so `lda (digitPtr),y` never crosses a page
; boundary inside a glyph, keeping the HUD kernel's timing fixed.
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

    align 8
TankSprite
    .byte %00011000         ; row 0 -- barrel
    .byte %00011000
    .byte %01111110
    .byte %11111111
    .byte %11111111
    .byte %11111111
    .byte %01111110
    .byte %11000011         ; row 7 -- treads

; --- Vectors ---------------------------------------------------------------
; Top 6 bytes of the 4 KiB bank. Placing data at $FFFC-$FFFF is also what
; makes the emitted binary exactly 4096 bytes.
    org $FFFC
    .word Reset             ; reset vector
    .word Reset             ; IRQ/BRK vector
