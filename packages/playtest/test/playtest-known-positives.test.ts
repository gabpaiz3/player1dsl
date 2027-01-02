import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SILENT_TANK } from '../../compiler/test/support/silent.ts';
import {
  compile,
  type Disagreement,
  type Failure,
  formatFailure,
  plan,
  play,
  type Subject,
  soak,
} from '../src/index.ts';
import {
  CLEARS_BETWEEN_BANDS,
  compileFile,
  compileRallyHeldLeft,
  compileRallyScoringThree,
  compileTankOneTread,
  compileTwoBands,
  edited,
  RALLY,
  SOAK_FRAMES,
  SOAK_SEED,
  TANK,
} from './support/playtest-corpus.ts';

/**
 * ROMs the playtester must reject.
 *
 * Each is a corpus game whose emitted assembly is edited into a bug this
 * project had, nearly had, or could have, and assembled again.
 * Each case names the planned run that stages it. Runs share nothing, so a bug
 * caught on one of them is caught by the soak CI plays, which plays them all.
 * Every edit asserts it found its text, so a change to the emitter breaks the
 * edit out loud instead of turning it into a clean ROM; and every case says
 * WHAT must be wrong, because red for another reason proves nothing.
 */

type Edit = (source: string) => string;

/** Replace `from`, which must be there exactly `count` times. */
function swap(from: string, to: string, count = 1): Edit {
  return (source) => edited(source, from, to, count);
}

/** The text from `from` up to `to`, which must both be there, in that order. */
function between(source: string, from: string, to: string): string {
  const start = source.indexOf(from);
  const end = source.indexOf(to, start);
  expect(start, from).toBeGreaterThan(-1);
  expect(end, to).toBeGreaterThan(start);
  return source.slice(start, end);
}

/** One velocity axis as an add and an unsigned clamp, which wraps at 0. */
const addThenUnsignedClamp: Edit = (source) => {
  const fragment = between(source, '    lda puck_vx\n    bmi .mv2XNeg', '\n.mv2XDone\n');
  expect(fragment).toContain('cpx #149');
  const lowered = [
    '    lda puck_x',
    '    clc',
    '    adc puck_vx',
    '    cmp #150',
    '    bcc .mv2XStore',
    '    lda #149',
    '.mv2XStore',
    '    sta puck_x',
  ].join('\n');
  return source.replace(fragment, lowered);
};

const edgeEventsBeforeMoves: Edit = (source) => {
  const moves = between(source, '; paddle0 moves', '; when puck touches');
  const edges = between(source, '; when puck touches', '    lda p0_score\n    asl');
  expect(moves).toContain('; puck moves by velocity');
  expect(edges.match(/; when puck touches/g)).toHaveLength(3);
  return source.replace(moves + edges, () => edges + moves);
};

type Wanted = Partial<Disagreement>;

interface Case {
  readonly bug: string;
  readonly subject: (edit?: Edit) => Subject;
  readonly edit: Edit;
  /** The run of CI's plan that must catch it, by the start of its name. */
  readonly run: string;
  /** What the failing frame must report, among whatever else it does. */
  readonly wants: readonly Wanted[];
  /** If given, the only kinds of disagreement the frame may have. */
  readonly only?: readonly Disagreement['kind'][];
}

const tank = (edit?: Edit) => compileFile(TANK, edit);
/** For an edit to where overscan ends, which moves with the lines that sound takes. */
const silentTank = (edit?: Edit) => compileFile(SILENT_TANK, edit);
const rally = (edit?: Edit) => compileFile(RALLY, edit);

/** Where rally puts the puck after a point on the left, as a disagreement shows it. */
const SERVE = (() => {
  const point = rally().game.touches.find(({ edges }) => edges.join() === 'left');
  const serve = point?.actions.find((a) => a.kind === 'assign' && a.variable === 'puck_x');
  if (serve?.kind !== 'assign' || serve.value.kind !== 'literal') throw new Error('no serve');
  return String(serve.value.value);
})();

/** The eight bugs the playtester was commissioned to catch. */
const KNOWN_BUGS: readonly Case[] = [
  {
    bug: '1. velocity as an add and an unsigned clamp: x = 0 going left lands on the right edge',
    subject: rally,
    run: 'puck 0 from the left',
    edit: addThenUnsignedClamp,
    wants: [
      { kind: 'state', what: 'puck_left_touch', expected: '1', actual: '0' },
      { kind: 'state', what: 'puck_right_touch', expected: '0', actual: '1' },
      { kind: 'state', what: 'p0_score' },
      { kind: 'state', what: 'p1_score' },
    ],
  },
  {
    bug: '2a. the touches debounce never cleared',
    subject: rally,
    run: 'puck 1 from the left',
    edit: swap('.tc1NoContact\n    lda #0\n    sta puck_left_touch\n', '.tc1NoContact\n'),
    wants: [{ kind: 'state', what: 'puck_left_touch', expected: '0', actual: '1' }],
    only: ['state'],
  },
  {
    bug: '2b. the touches debounce never set',
    subject: rally,
    run: 'puck 0 from the left',
    edit: swap('    lda #1\n    sta puck_left_touch\n', ''),
    wants: [{ kind: 'state', what: 'puck_left_touch', expected: '1', actual: '0' }],
    only: ['state'],
  },
  {
    bug: '3. bpl for bmi in a velocity fragment: the puck goes the other way',
    subject: rally,
    run: 'paddle0 0 from the top',
    edit: swap('    bmi .mv2XNeg', '    bpl .mv2XNeg'),
    wants: [
      { kind: 'state', what: 'puck_x' },
      { kind: 'picture', what: 'ball (puck)' },
    ],
  },
  {
    // Only where the carry is set coming in: at the top edge, not the bottom.
    bug: '4. no clc in a negation: -1 comes out as 0',
    subject: rally,
    run: 'puck 0 from the top',
    edit: swap('    eor #$FF\n    clc\n', '    eor #$FF\n', 3),
    wants: [{ kind: 'state', expected: '-1', actual: '0' }],
    only: ['state'],
  },
  {
    bug: '5. edge events before the moves: the event is a frame late',
    subject: rally,
    run: 'puck 1 from the left',
    edit: edgeEventsBeforeMoves,
    wants: [
      { kind: 'state', what: 'puck_x', expected: SERVE, actual: '0' },
      { kind: 'state', what: 'puck_left_touch', expected: '1', actual: '0' },
    ],
  },
  {
    bug: '6. touches a step early: the constant is the clamp`s, not the rest`s',
    subject: rally,
    run: 'puck 2 from the left',
    edit: swap('    cmp #1               ; left', '    cmp #2               ; left'),
    wants: [
      { kind: 'state', what: 'puck_x', expected: '1', actual: SERVE },
      { kind: 'state', what: 'puck_left_touch', expected: '0', actual: '1' },
    ],
  },
  {
    // NOT caught on either corpus game: see `compileRallyScoringThree`.
    bug: '7. a score wrapping to zero rather than to what is left over',
    subject: compileRallyScoringThree,
    run: 'puck 0 from the left',
    edit: swap('    sbc #10                ;', '    lda #0 ;', 2),
    wants: [{ kind: 'state', actual: '0' }],
  },
  {
    bug: '8. a top bound one line too high, on the line that draws nothing (tank kernel)',
    subject: tank,
    run: 'tank0 0 from the top',
    edit: swap('    cpx #157\n', '    cpx #158\n', 2),
    wants: [
      { kind: 'state', what: 'tank0_y', expected: '157', actual: '158' },
      { kind: 'picture', what: 'P0 (tank0)' },
    ],
  },
  {
    bug: '8. the same for the ball kernel`s paddles',
    subject: rally,
    run: 'paddle0 0 from the top',
    edit: swap('    ldx paddle0_y\n    cpx #173\n', '    ldx paddle0_y\n    cpx #174\n'),
    wants: [
      { kind: 'state', what: 'paddle0_y', expected: '173', actual: '174' },
      { kind: 'picture', what: 'P0 (paddle0)' },
    ],
  },
];

/** One for every other thing the comparison claims to check. */
const EVERY_CHECK: readonly Case[] = [
  {
    bug: 'a ROM that stops producing frames, mid-game',
    subject: rally,
    run: 'puck 0 from the left',
    edit: swap('\n.tc1Contact\n', '\n.tc1Contact\n    jmp .tc1Contact\n'),
    wants: [{ kind: 'frame', what: 'length', expected: '262 lines (3/37/192/30)' }],
    only: ['frame'],
  },
  {
    bug: 'a frame one line long',
    subject: silentTank,
    run: 'tank0 0',
    edit: swap('    ldx #29\n.overscan', '    ldx #30\n.overscan'),
    wants: [{ kind: 'frame', what: 'length', actual: '263 lines (3/37/192/31)' }],
    only: ['frame'],
  },
  {
    bug: 'a wrong initial value',
    subject: tank,
    run: 'open play from reset',
    edit: swap('    lda #$28\n    sta tank0_x', '    lda #$29\n    sta tank0_x'),
    wants: [{ kind: 'state', what: 'tank0_x' }],
  },
  {
    bug: 'a wrong row of art',
    subject: tank,
    run: 'tank0 0',
    edit: swap('TankSprite\n    .byte $18\n', 'TankSprite\n    .byte $3C\n'),
    wants: [
      { kind: 'picture', what: 'P0 (tank0)' },
      { kind: 'picture', what: 'P1 (tank1)' },
    ],
    only: ['picture'],
  },
  {
    bug: 'art drawn upside down',
    subject: tank,
    run: 'tank0 0',
    edit: swap('    lda TankSprite,y\n', '    tya\n    eor #7\n    tay\n    lda TankSprite,y\n', 2),
    wants: [{ kind: 'picture', what: 'P0 (tank0)' }],
  },
  {
    bug: 'an actor drawn at another`s x',
    subject: rally,
    run: 'paddle0 0',
    edit: swap(
      '    lda paddle0_x\n    ldx #0          ; p0',
      '    lda paddle1_x\n    ldx #0          ; p0',
    ),
    wants: [{ kind: 'picture', what: 'P0 (paddle0)' }],
    only: ['picture'],
  },
  {
    bug: 'a ball of the wrong width',
    subject: rally,
    run: 'paddle0 0',
    edit: swap('    lda #$10\n    sta CTRLPF\n', '    lda #$10\n    ldx #$20\n    stx CTRLPF\n'),
    wants: [{ kind: 'picture', what: 'ball (puck)' }],
    only: ['picture'],
  },
  {
    bug: 'an object nobody asked for',
    subject: tank,
    run: 'tank0 0',
    edit: swap('\nMainLoop\n', '\n    lda #2\n    sta $1D                 ; ENAM0\nMainLoop\n'),
    wants: [{ kind: 'picture', what: 'M0', expected: 'nothing' }],
    only: ['picture'],
  },
  {
    bug: 'a side wall twice as thick',
    subject: tank,
    run: 'tank0 0',
    edit: swap('    lda #$10\n    sta PF0', '    lda #$30\n    sta PF0'),
    wants: [{ kind: 'picture', what: 'playfield', expected: 'pixels 0-3, 156-159' }],
    only: ['picture'],
  },
  {
    bug: 'a wrong actor colour',
    subject: rally,
    run: 'paddle0 0',
    edit: swap('    lda #$86\n    sta COLUP1', '    lda #$88\n    sta COLUP1'),
    wants: [{ kind: 'colour', what: 'COLUP1', expected: '$86', actual: '$88' }],
    only: ['colour'],
  },
  {
    bug: 'a wrong ball colour',
    subject: rally,
    run: 'paddle0 0',
    edit: swap('    lda #$0E\n    sta COLUPF', '    lda #$0C\n    sta COLUPF'),
    wants: [{ kind: 'colour', what: 'COLUPF', expected: '$0E', actual: '$0C' }],
    only: ['colour'],
  },
  {
    bug: 'a wrong background',
    subject: rally,
    run: 'paddle0 0',
    edit: swap('    lda #$00\n    sta COLUBK', '    lda #$02\n    sta COLUBK'),
    wants: [{ kind: 'colour', what: 'COLUBK', expected: '$00', actual: '$02' }],
    only: ['colour'],
  },
  {
    // The delay also ends the last line late, so its picture is wrong as well.
    bug: 'a background that changes part way along a line',
    subject: tank,
    run: 'tank0 0',
    edit: swap(
      '.r5Line\n    sta WSYNC\n',
      '.r5Line\n    sta WSYNC\n    ldy #8\n.wait\n    dey\n    bne .wait\n' +
        '    lda #$02\n    sta COLUBK\n    sty COLUBK\n',
    ),
    wants: [{ kind: 'colour', what: 'COLUBK', expected: '$00', actual: 'a change mid-line' }],
  },
  {
    bug: 'one score`s digit drawn for the other',
    subject: tank,
    run: 'tank0 0',
    edit: swap('    lda (digit1Ptr),y', '    lda (digit0Ptr),y'),
    wants: [{ kind: 'picture', what: 'P1 (score p1)' }],
    only: ['picture'],
  },
  {
    bug: 'the other joystick`s bit',
    subject: tank,
    run: 'tank0 1 from the left',
    edit: swap('    and #$40\n', '    and #$04\n'),
    wants: [{ kind: 'state', what: 'tank0_x' }],
  },
  {
    bug: 'a point for every frame of contact, the flag never set',
    subject: tank,
    run: 'tank0 going left',
    edit: swap('    lda #1\n    sta tank0_tank1_hit\n', ''),
    wants: [{ kind: 'state', what: 'tank0_tank1_hit', expected: '1', actual: '0' }],
  },
  {
    bug: 'collision latches never cleared',
    subject: tank,
    run: 'tank0 going left',
    edit: swap('    sta CXCLR              ; clear the latches for next frame\n', ''),
    wants: [{ kind: 'state', what: 'tank0_tank1_hit', expected: '0', actual: '1' }],
  },
  {
    bug: 'the wrong half of a collision latch',
    subject: tank,
    run: 'tank0 going left',
    edit: swap('    bpl .hit0NoContact', '    bvc .hit0NoContact'),
    wants: [{ kind: 'state', what: 'tank0_tank1_hit', expected: '1', actual: '0' }],
  },
  {
    // The blanking comes and goes between two WSYNCs, so every line still counts as visible.
    bug: 'part of a visible line blanked',
    subject: tank,
    run: 'tank0 0',
    edit: swap(
      '.r0Top\n    sta WSYNC\n',
      '.r0Top\n    sta WSYNC\n    ldy #8\n.wait\n    dey\n    bne .wait\n' +
        '    lda #2\n    sta VBLANK\n    sty VBLANK\n',
    ),
    wants: [{ kind: 'frame', what: 'pixels not blanked', line: 41, expected: '160' }],
    only: ['frame'],
  },
  {
    // Only where both edges are reached on one frame. The lines it skips are waited for.
    bug: 'a contact with the top or bottom skips the left and right rules',
    subject: rally,
    run: 'puck into the top left corner',
    edit: swap(
      '    sta puck_bottom_top_touch\n    jmp .tc0Done\n',
      '    sta puck_bottom_top_touch\n    sta WSYNC\n    sta WSYNC\n    jmp .tc2Done\n',
    ),
    wants: [
      { kind: 'state', what: 'puck_x', expected: SERVE, actual: '0' },
      { kind: 'state', what: 'puck_left_touch', expected: '1', actual: '0' },
    ],
  },
  ...[0, 1].map((paddle) => ({
    // Open play never met it: the soak agreed on all four seeds tried.
    bug: `a hit on paddle${paddle} ignored while the puck is on the top or bottom edge`,
    subject: rally,
    run: `puck going ${paddle === 0 ? 'left' : 'right'} into paddle${paddle} at the top edge`,
    edit: swap(
      `    bit CXP${paddle}FB\n`,
      `    lda puck_y\n    cmp #173\n    bcs .hit${paddle}Done\n    cmp #6\n    bcc .hit${paddle}Done\n` +
        `    bit CXP${paddle}FB\n`,
    ),
    wants: [
      { kind: 'state' as const, what: `puck_paddle${paddle}_hit`, expected: '1', actual: '0' },
    ],
    only: ['state' as const],
  })),
  {
    // Found by open play on only some seeds until the pair was staged.
    bug: 'a rule about two actors fired by two of another band, drawn by the same objects',
    subject: compileTwoBands,
    run: 'a0 going left into a1',
    edit: swap(CLEARS_BETWEEN_BANDS, ''),
    wants: [
      { kind: 'state', what: 'b0_b1_hit', expected: '0', actual: '1' },
      { kind: 'state', what: 'a0_x', actual: '20' },
    ],
    only: ['state'],
  },
  ...(
    [
      ['in score mode, each half in a player`s colour', '$03', '011'],
      ['in front of the actors', '$05', '101'],
      ['repeated, not reflected', '$00', '000'],
    ] as const
  ).map(([how, value, bits]) => ({
    bug: `the playfield drawn ${how}`,
    subject: tank,
    run: 'tank0 0',
    edit: swap('    lda #$01\n    sta CTRLPF\n', `    lda #${value}\n    sta CTRLPF\n`),
    wants: [
      {
        kind: 'picture' as const,
        what: 'playfield mode',
        line: 58,
        expected: 'CTRLPF D2-D0 = 001',
        actual: `CTRLPF D2-D0 = ${bits}`,
      },
    ],
    only: ['picture' as const],
  })),
  {
    // NOT caught on either corpus game: see `compileRallyHeldLeft`.
    bug: 'an edge rule that fires on every frame of a contact',
    subject: compileRallyHeldLeft,
    run: 'puck 0 from the left',
    edit: swap(
      '    lda puck_left_touch\n    bne .tc1Done        ; already fired this contact\n',
      '',
    ),
    wants: [{ kind: 'state', what: 'p1_score' }],
  },
  {
    // NOT caught on either corpus game: see `compileTankOneTread`.
    bug: 'a sprite reflected in the field and not in the HUD',
    subject: compileTankOneTread,
    run: 'tank0 0',
    edit: (source) =>
      swap(
        '    lda #$46\n    sta COLUP0\n',
        '    lda #$46\n    sta COLUP0\n    lda #$08\n    sta $0B                 ; REFP0\n',
      )(swap('\nMainLoop\n', '\nMainLoop\n    lda #0\n    sta $0B\n')(source)),
    wants: [{ kind: 'picture', what: 'P0 (tank0)' }],
    only: ['picture'],
  },
];

function caught({ subject, edit, run, wants, only }: Case): Failure {
  const broken = subject(edit);
  expect(Buffer.from(broken.rom).equals(Buffer.from(subject().rom)), 'the same ROM').toBe(false);
  const planned = plan(broken, SOAK_SEED, SOAK_FRAMES);
  const staged = planned.find(({ name }) => name.startsWith(run));
  if (!staged) throw new Error(`CI plans no run called "${run}"`);
  const { failure } = play(broken, staged);
  if (!failure) throw new Error('the playtester agreed with a broken ROM');
  for (const want of wants)
    expect(failure.disagreements).toContainEqual(expect.objectContaining(want));
  if (only) {
    expect([...new Set(failure.disagreements.map((d) => d.kind))]).toEqual(only);
  }
  return failure;
}

describe('the bugs it was built to catch', () => {
  it.each(KNOWN_BUGS.map((c) => [c.bug, c] as const))('%s', (_, c) => void caught(c));

  /** A game must be clean before its edit, or the edit proves nothing. */
  it.each([
    [
      'rally scoring three at a time',
      compileRallyScoringThree,
      /^puck \d from the (left|right) bound/,
      ['wrapped: p0_score', 'wrapped: p1_score'],
    ],
    [
      'rally with a held edge',
      compileRallyHeldLeft,
      /^puck (\d from the left bound|into the (top|bottom) left corner)/,
      ['held: puck touches left', 'wrapped: p1_score'],
    ],
    ['tank-arena with one tread', compileTankOneTread, /^tank0 \d from the (left|top) bound/, []],
    // Nothing fires: the rule's own two never meet, and the pair that does is another.
    ['two bands of tanks', compileTwoBands, /^a[01] (\d from the left|going .* into)/, []],
  ] as const)('agrees with %s when it is not broken', (_, compileGame, runs, happened) => {
    const subject = compileGame();
    const planned = plan(subject, SOAK_SEED, SOAK_FRAMES).filter(({ name }) => runs.test(name));
    expect(planned.length).toBeGreaterThan(4);
    const seen = new Set<string>();
    for (const run of planned) {
      const { failure, events } = play(subject, run);
      expect(failure ? formatFailure(failure) : 'agreed').toBe('agreed');
      for (const event of events.keys()) seen.add(event);
    }
    expect([...seen]).toEqual(expect.arrayContaining([...happened]));
  });
});

describe('one known-positive for each check', () => {
  it.each(EVERY_CHECK.map((c) => [c.bug, c] as const))('%s', (_, c) => void caught(c));
});

/**
 * A compiler that lays out sizes the `.p1` did not ask for, and a ROM that
 * follows it faithfully. `layout.ts` cannot be edited from a test, so this
 * builds the ROM and the ledger from the wrong size and reads the game from the
 * right one, which is what such a bug gives the playtester.
 */
it.each([
  {
    bug: 'a border a line thicker than its thickness',
    from: 'border thickness 8',
    to: 'border thickness 9',
    want: { kind: 'picture', what: 'playfield', line: 66, expected: 'pixels 0-3, 156-159' },
  },
  {
    bug: 'a border a line thinner, where the field shows through',
    from: 'border thickness 8',
    to: 'border thickness 7',
    want: { kind: 'picture', what: 'playfield', line: 224, expected: 'pixels 0-159' },
  },
  {
    bug: 'a HUD a line taller than its height',
    from: 'band hud height 12',
    to: 'band hud height 13',
    want: { kind: 'frame', what: 'height of band hud', expected: '12 lines', actual: '13 lines' },
  },
] as const)('catches $bug', ({ from, to, want }) => {
  const text = readFileSync(TANK, 'utf8');
  const right = compile(text, TANK);
  const wrong = { ...compile(edited(text, from, to), TANK), game: right.game };
  const { failure } = soak(wrong, SOAK_SEED, SOAK_FRAMES);
  expect(failure?.disagreements).toContainEqual(expect.objectContaining(want));
});

/** A failure nobody can replay is a rumour. */
it('reports the seed, the plan, the frame, the start, the input so far and both values', () => {
  const broken = KNOWN_BUGS[0];
  if (!broken) throw new Error('no case');
  const failure = caught(broken);
  const text = formatFailure(failure);
  expect(failure.input).toHaveLength(failure.frame - 1);
  expect(text).toContain(`disagree on frame ${failure.frame}`);
  expect(text).toContain(`seed ${SOAK_SEED} planned for ${SOAK_FRAMES} frames`);
  expect(text).toContain(`--seed ${SOAK_SEED} --frames ${SOAK_FRAMES} `);
  expect(text).toContain('puck_x=0');
  expect(text).toMatch(/input: \d+x\[1:/);
  expect(text).toContain('state puck_left_touch: expected 1, got 0');
});
