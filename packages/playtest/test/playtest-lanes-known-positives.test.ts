import type {
  GameIr,
  HopRule,
  LedgerRow,
  ReturnRule,
  Spacing,
  TrafficIr,
  WhenReachesIr,
} from '@player1dsl/compiler';
import { describe, expect, it } from 'vitest';
import {
  type Bindings,
  type Disagreement,
  type Failure,
  formatFailure,
  Interpreter,
  Picture,
  type PlayOptions,
  plan,
  play,
  type Stick,
  type Subject,
} from '../src/index.ts';
import { compileFile, edited, LANES, SOAK_FRAMES, SOAK_SEED } from './support/playtest-corpus.ts';

/**
 * The lanes cross-check, shown able to fail from both sides (testing.md, disciplines
 * 1 and 2).
 *
 * The ROM side: the surface fixture's emitted assembly edited into one bug at a time,
 * each caught by a run of CI's own plan, found by the start of its name. Every edit
 * asserts its text was found exactly once, so a change to the emitter breaks the edit
 * out loud instead of leaving a clean ROM, and every case says WHAT must be wrong,
 * because red for another reason proves nothing (discipline 3). The anchors were read
 * from the surface's emitted source after the interpreter's semantics were committed
 * (lane crossing phase F's plan, Task 5), never before.
 *
 * The interpreter side: the CLEAN ROM against an interpreter or a picture with one
 * meaning flipped, through `PlayOptions`. Each mutant must disagree with the ROM on
 * the run named, about the variable or object named.
 *
 * Each expected disagreement was a derivation in the plan. The values below were
 * measured on 2026-12-21, and every one of the 26 matched the plan's derivation: run,
 * variable, and both values where the plan gave them.
 */

type Edit = (source: string) => string;

const swap =
  (from: string, to: string): Edit =>
  (source) =>
    edited(source, from, to);

const lanes = (edit?: Edit): Subject => compileFile(LANES, edit);
const CLEAN = lanes();
const PLANNED = plan(CLEAN, SOAK_SEED, SOAK_FRAMES);

/** CI's run whose name starts `prefix`. The plan names runs as its table says. */
function runNamed(prefix: string, planned = PLANNED) {
  const run = planned.find(({ name }) => name.startsWith(prefix));
  if (!run) throw new Error(`CI plans no lanes run called "${prefix}"`);
  return run;
}

type Wanted = Partial<Disagreement>;

interface RomCase {
  readonly bug: string;
  readonly edit: Edit;
  readonly run: string;
  readonly wants: readonly Wanted[];
  readonly only?: readonly Disagreement['kind'][];
  /** For a picture fault: the lines it must be reported on, first and last. */
  readonly lines?: readonly [number, number];
}

const RETURN_TO_START = '    sta frog_lane\n    jmp .hit0Done';

const ROM_CASES: readonly RomCase[] = [
  {
    // Phase D's own known-positive. Phase D measured that x 160 draws the car where
    // x 0 does, so only RAM names this fault.
    bug: 'a right wrap at 161, not 160',
    edit: swap('adc #1\n    cmp #160\n    bcc .tf0_1Ok', 'adc #1\n    cmp #161\n    bcc .tf0_1Ok'),
    run: 'lane 1 wrap from 159',
    wants: [{ kind: 'state', what: 'traffic_x_1', expected: '0', actual: '160' }],
    only: ['state'],
  },
  {
    bug: 'a right wrap to zero, not to what is left over',
    edit: swap('    sbc #160\n.tf0_5Ok', '    lda #0\n.tf0_5Ok'),
    run: 'lane 5 wrap from 159',
    wants: [{ kind: 'state', what: 'traffic_x_5', expected: '2', actual: '0' }],
  },
  {
    bug: 'a left wrap by 159, not 160',
    edit: swap('    adc #160\n.tf0_8Ok', '    adc #159\n.tf0_8Ok'),
    run: 'lane 8 wrap from 1',
    wants: [{ kind: 'state', what: 'traffic_x_8', expected: '159', actual: '158' }],
  },
  {
    bug: 'the held flag never cleared by a centred stick',
    edit: swap('    stx frog_held               ; centred: the next press hops\n', ''),
    run: 'power-on hold up',
    wants: [{ kind: 'state', what: 'frog_held', expected: '0', actual: '1' }],
  },
  {
    bug: 'a press not used up',
    edit: swap('    stx frog_held               ; the press is used, hop or not\n', ''),
    run: 'gate up from lane 5 held 0',
    wants: [{ kind: 'state', what: 'frog_held', expected: '1', actual: '0' }],
  },
  {
    // Frame 1 is played and not compared: a held flag starting at 0 hops there, so
    // frame 2 already shows the crosser one lane up.
    bug: 'the held flag starting at 0, so a stick held at power-on hops',
    edit: swap('    lda #$01\n    sta frog_held', '    lda #$00\n    sta frog_held'),
    run: 'power-on hold up',
    wants: [{ kind: 'state', what: 'frog_lane', expected: '9', actual: '8' }],
  },
  {
    bug: 'a sideways hop not suppressed by up or down',
    edit: swap('    ldy #$FF                ; up or down wins: no sideways hop\n', ''),
    run: 'gate up+right from lane 5 held 0',
    wants: [{ kind: 'state', what: 'frog_x', expected: '76', actual: '84' }],
  },
  {
    bug: 'the right bound one off: a hop right from 142',
    edit: swap('    cmp #142', '    cmp #143'),
    run: 'frog at x 142 going right',
    wants: [{ kind: 'state', what: 'frog_x', expected: '142', actual: '150' }],
  },
  {
    bug: 'the left bound one off: a hop left from 7',
    edit: swap('    cmp #8\n    bcc .hp1HDone', '    cmp #7\n    bcc .hp1HDone'),
    run: 'frog at x 7 going left',
    wants: [{ kind: 'state', what: 'frog_x', expected: '7', actual: '255' }],
  },
  {
    bug: 'a down hop out of the bottom lane',
    edit: swap(
      'cpx #9                  ; the last lane',
      'cpx #10                 ; the last lane',
    ),
    run: 'frog in lane 9 going down',
    wants: [{ kind: 'state', what: 'frog_lane', expected: '9', actual: '10' }],
  },
  {
    bug: '`reaches` reading the wrong lane',
    edit: swap('    lda hopArrived\n    cmp #1\n', '    lda hopArrived\n    cmp #2\n'),
    run: 'reach goal from lane 1',
    wants: [{ kind: 'state', what: 'frog_lane', expected: '9', actual: '0' }],
  },
  {
    bug: 'a returning hit keeping its contact flag',
    edit: swap(
      RETURN_TO_START,
      `    sta frog_lane\n    lda #1\n    sta frog_traffic_hit\n    jmp .hit0Done`,
    ),
    run: 're-squash',
    wants: [{ kind: 'state', what: 'frog_traffic_hit', expected: '0', actual: '1' }],
  },
  {
    bug: '`returns` releasing the stick',
    edit: swap(
      RETURN_TO_START,
      `    sta frog_lane\n    lda #0\n    sta frog_held\n    jmp .hit0Done`,
    ),
    run: 'holding through a squash',
    wants: [{ kind: 'state', what: 'frog_held', expected: '1', actual: '0' }],
  },
  {
    // Lane 5 is lines 145 to 160 on the surface (its ledger).
    bug: "lane 5's car art a row high",
    edit: swap('Lane5Traffic    = LaneArt_car - 5', 'Lane5Traffic    = LaneArt_car - 4'),
    run: 'open play from reset',
    wants: [{ kind: 'picture', what: 'P1 (traffic)' }],
    lines: [145, 160],
  },
  {
    bug: 'lane 2 drawing one copy of its two',
    edit: swap('    ldy #$01\n    lda traffic_x_2', '    ldy #$00\n    lda traffic_x_2'),
    run: 'open play from reset',
    wants: [{ kind: 'picture', what: 'P1 (traffic)' }],
    // Lane 2 is lines 91 to 106.
    lines: [91, 106],
  },
  {
    bug: 'the entry line after the HUD not black',
    edit: swap(
      '    lda #0\n    sta COLUBK              ; black: this line carries the HMOVE comb',
      '    lda #$02\n    sta COLUBK              ; black: this line carries the HMOVE comb',
    ),
    run: 'open play from reset',
    wants: [{ kind: 'colour', what: 'COLUBK', line: 54, expected: '$00', actual: '$02' }],
  },
  {
    bug: 'the crosser drawn in the wrong lane',
    edit: swap('    cpy #1\n    bne .r4Frog', '    cpy #2\n    bne .r4Frog'),
    run: 'hop up into lane 1 copy 0',
    wants: [{ kind: 'picture', what: 'P0 (frog)' }],
  },
];

function caught(subject: Subject, run: string, options?: PlayOptions): Failure {
  const { failure } = play(subject, runNamed(run, plan(subject, SOAK_SEED, SOAK_FRAMES)), options);
  if (!failure) throw new Error(`the playtester agreed on "${run}"`);
  return failure;
}

function expectWants(failure: Failure, wants: readonly Wanted[]): void {
  for (const want of wants) {
    expect(failure.disagreements, formatFailure(failure)).toContainEqual(
      expect.objectContaining(want),
    );
  }
}

describe('ROMs it must reject: the surface, edited', () => {
  it.each(ROM_CASES.map((c) => [c.bug, c] as const))(
    '%s',
    (_, { edit, run, wants, only, lines }) => {
      const broken = lanes(edit);
      expect(Buffer.from(broken.rom).equals(Buffer.from(CLEAN.rom)), 'the same ROM').toBe(false);
      const failure = caught(broken, run);
      expectWants(failure, wants);
      if (only) expect([...new Set(failure.disagreements.map((d) => d.kind))]).toEqual(only);
      if (lines) {
        const [first, last] = lines;
        const where = failure.disagreements
          .filter((d) => d.kind === wants[0]?.kind && d.what === wants[0]?.what)
          .map((d) => d.line ?? -1);
        expect(where.length).toBeGreaterThan(0);
        for (const line of where) expect(line).toBeGreaterThanOrEqual(first);
        for (const line of where) expect(line).toBeLessThanOrEqual(last);
      }
    },
    60_000,
  );
});

/*
 * Interpreters and pictures with one meaning flipped, each played against the CLEAN
 * ROM. The semantics each flips are the plan's "The interpreter's lane semantics".
 */

class WrapsToZero extends Interpreter {
  protected override trafficStep(x: number, traffic: TrafficIr): number {
    const step = traffic.direction === 'right' ? x + traffic.speed : x - traffic.speed;
    return step < 0 || step >= 160 ? 0 : step;
  }
}

class NeverReleased extends Interpreter {
  protected override gate(stick: Stick): boolean {
    const pressed = stick.up || stick.down || stick.left || stick.right;
    return pressed && super.gate(stick);
  }
}

class DownOverUp extends Interpreter {
  protected override hop(rule: HopRule, stick: Stick): void {
    super.hop(rule, stick.up && stick.down ? { ...stick, up: false } : stick);
  }
}

/** The vertical hop, and then the sideways one too, as if up or down did not win. */
class NoSuppression extends Interpreter {
  protected override hop(rule: HopRule, stick: Stick): void {
    const vertical = stick.up || stick.down;
    const sideways = stick.left || stick.right;
    if (!(vertical && sideways)) {
      super.hop(rule, stick);
      return;
    }
    const crosser = this.lanes?.crosser;
    if (!crosser) throw new Error('no crosser');
    const x = this.get(crosser.state.x);
    super.hop(rule, { ...stick, left: false, right: false });
    if (this.get(crosser.state.held) !== 1) return;
    if (stick.left && x >= 8) this.set(crosser.state.x, x - 8);
    else if (stick.right && x <= 141) this.set(crosser.state.x, x + 8);
  }
}

class FiresWhereItStands extends Interpreter {
  protected override arrivalFires(rule: WhenReachesIr): boolean {
    const crosser = this.lanes?.crosser;
    return crosser !== undefined && this.get(crosser.state.lane) === rule.lane;
  }
}

class KeepsTheContact extends Interpreter {
  protected override afterHit(flag: string, _returned: boolean): void {
    this.set(flag, 1);
  }
}

class ReturnReleases extends Interpreter {
  protected override returnCrosser(rule: ReturnRule): void {
    super.returnCrosser(rule);
    const crosser = this.lanes?.crosser;
    if (crosser) this.set(crosser.state.held, 0);
  }
}

/** The spike's centring: an odd spare row above the art (design, "Phase B"). */
class SpareAbove extends Picture {
  protected override laneArtTop(first: number, height: number, artRows: number): number {
    return first + Math.ceil((height - artRows) / 2);
  }
}

class MediumAs16 extends Picture {
  protected override copyStarts(x: number, copies: 1 | 2 | 3, spacing: Spacing | null): number[] {
    return super.copyStarts(x, copies, spacing === 'medium' ? 'close' : spacing);
  }
}

const interpreter = (
  Kind: new (game: GameIr, rows: readonly LedgerRow[]) => Interpreter,
): PlayOptions => ({
  interpreter: (game, rows) => new Kind(game, rows),
});
const picture = (
  Kind: new (game: GameIr, rows: readonly LedgerRow[], bindings: Bindings) => Picture,
): PlayOptions => ({
  picture: (game, rows, bindings) => new Kind(game, rows, bindings),
});

const MUTANTS: readonly {
  readonly bug: string;
  readonly options: PlayOptions;
  readonly run: string;
  readonly wants: readonly Wanted[];
}[] = [
  {
    bug: '`trafficStep` wrapping to 0',
    options: interpreter(WrapsToZero),
    run: 'lane 5 wrap from 159',
    wants: [{ kind: 'state', what: 'traffic_x_5', expected: '0', actual: '2' }],
  },
  {
    bug: '`gate` never releasing the stick',
    options: interpreter(NeverReleased),
    run: 'power-on hold up',
    wants: [{ kind: 'state', what: 'frog_held', expected: '1', actual: '0' }],
  },
  {
    // The mutant hops down from lane 5 to 6; the ROM resolves up over down, to 4.
    bug: 'opposite bits resolved down over up',
    options: interpreter(DownOverUp),
    run: 'gate up+down from lane 5 held 0',
    wants: [{ kind: 'state', what: 'frog_lane', expected: '6', actual: '4' }],
  },
  {
    bug: 'a hop without the vertical suppression',
    options: interpreter(NoSuppression),
    run: 'gate up+right from lane 5 held 0',
    wants: [{ kind: 'state', what: 'frog_x', expected: '84', actual: '76' }],
  },
  {
    bug: '`reaches` firing where the crosser stands, not on the arrival',
    options: interpreter(FiresWhereItStands),
    run: 'in goal going right',
    wants: [{ kind: 'state', what: 'p0_score', expected: '1', actual: '0' }],
  },
  {
    bug: 'a returning hit keeping its contact flag',
    options: interpreter(KeepsTheContact),
    run: 're-squash',
    wants: [{ kind: 'state', what: 'frog_traffic_hit', expected: '1', actual: '0' }],
  },
  {
    bug: '`returns` releasing the stick',
    options: interpreter(ReturnReleases),
    run: 'holding through a squash',
    wants: [{ kind: 'state', what: 'frog_held', expected: '0', actual: '1' }],
  },
  {
    // Every car lane of the surface has an even spare, so only the start's 17 lines
    // (215 to 231) show it.
    bug: 'art centred with the odd spare row above',
    options: picture(SpareAbove),
    run: 'open play from reset',
    wants: [{ kind: 'picture', what: 'P0 (frog)' }],
  },
  {
    bug: 'medium copies 16 pixels apart',
    options: picture(MediumAs16),
    run: 'open play from reset',
    wants: [{ kind: 'picture', what: 'P1 (traffic)' }],
  },
];

describe('interpreters it must reject: one meaning flipped, against the clean ROM', () => {
  it.each(MUTANTS.map((c) => [c.bug, c] as const))(
    '%s',
    (_, { options, run, wants }) => expectWants(caught(CLEAN, run, options), wants),
    60_000,
  );
});

describe('the clean pair', () => {
  // Each case's redness is its edit's or its mutant's only if the clean ROM, with the
  // interpreter as written, agrees on the same run.
  const runs = [...new Set([...ROM_CASES, ...MUTANTS].map(({ run }) => run))];

  it('names sixteen distinct runs', () => expect(runs).toHaveLength(16));

  it.each(runs)(
    'agrees on "%s"',
    (run) => {
      const { failure, frames } = play(CLEAN, runNamed(run));
      expect(failure ? formatFailure(failure) : 'agreed').toBe('agreed');
      expect(frames).toBeGreaterThan(0);
    },
    60_000,
  );
});
