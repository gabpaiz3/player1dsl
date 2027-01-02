import { readFileSync } from 'node:fs';
import { assembleSource } from '@player1dsl/assembler';
import { type BuildResult, build, check } from '@player1dsl/compiler';
import { parse } from '@player1dsl/parser';
import { describe, expect, it } from 'vitest';
import { silent } from '../../compiler/test/support/silent.ts';
import {
  expandInputs,
  type FrameResult,
  Machine,
  type ScriptPhase,
  TIA_WRITE_NAMES,
  type TiaWrite,
} from '../src/index.ts';
import { readLanes } from './support/lane-model.ts';
import { patchOnce } from './support/lane-play.ts';
import {
  contactIgnoringCopies,
  type LanesShown,
  type LivesShown,
  laneTop,
  type RoadShown,
  START_LANE,
  shownLanes,
  shownLives,
} from './support/lanes-shown.ts';

/**
 * examples/frog-crossing/frog-crossing.p1, played with joystick 1 and read off
 * the screen (lane crossing phase E; lives and game over, phase 5).
 *
 * TWO GAMES ARE PLAYED. The example ends after three squashes, so the long scripts
 * cannot run on it: T1 to T8 play tests/fixtures/p1/frog-crossing-surface.p1, which
 * is the example as it was until 2027-01-01, with a second counter and no end. L1 to
 * L5 play the example. The two are held to differ by the three edits that gave it
 * lives, so the road T1 to T8 measure is the example's.
 *
 * Nothing here pokes RAM and nothing reads it. Every event is reached by a
 * joystick script, and everything compared comes out of the TIA-write trace,
 * through `support/lanes-shown.ts`. `lanes-rules.test.ts` covers the same rules
 * the other way, staging and reading RAM; this covers what a player sees.
 *
 * EXPECTED VALUES come from the design's text and the example's own literals,
 * written into this file: never from the ledger, the IR, `p1 check` or the
 * emitted source. Known-positives patch the emitted source, as phase D's do.
 *
 * FRAME NUMBERING is rally's: two `runFrame()`s settle after power-on, and frame
 * i is the i-th traced frame after them, counted from 0. The first settle frame
 * runs only the reset (phase D, measured), so by frame i the rules have run
 * i + 2 times.
 *
 * Each test's check is a function of the run (`trafficProblems`,
 * `crossingProblems` ...) returning the problems it finds, each naming a frame.
 * The `it` asserts its pins on the unpatched run, then that the check finds
 * nothing. A known-positive calls the check ALONE on a patched run and asserts
 * the frame it names: the pins would trip first and the check never be shown
 * to fail.
 */

const EXAMPLE = 'examples/frog-crossing/frog-crossing.p1';
const LIVES = 'tests/fixtures/p1/lives/frog-lives.p1';
const SURFACE = 'tests/fixtures/p1/frog-crossing-surface.p1';
const EXAMPLE_TEXT = readFileSync(EXAMPLE, 'utf8');
/** The long game, which T1 to T8 play. */
const TEXT = readFileSync(SURFACE, 'utf8');

const builds = new Map<string, BuildResult>();
function compile(text: string, path = SURFACE): BuildResult {
  let found = builds.get(text);
  if (!found) {
    found = build(check(parse(text, path)));
    builds.set(text, found);
  }
  return found;
}

interface Run<Shown> {
  readonly shown: Shown[];
  /** The raw traces, which the edited-trace known-positives copy. */
  readonly frames: FrameResult[];
}

/**
 * Build a game, optionally patch its emitted source, assemble it, settle
 * two frames, and run every frame of the script traced. Every frame is held to
 * 262 lines, and the decoder's frog pixel to the machine's own beam model.
 */
function playGame<Shown extends RoadShown>(
  text: string,
  decode: (frame: FrameResult, what: string) => Shown,
  phases: readonly ScriptPhase[],
  patch?: (source: string) => string,
): Run<Shown> {
  const emitted = compile(text).source;
  const source = patch ? patch(emitted) : emitted;
  const { rom } = assembleSource(source, 'frog-crossing.asm');
  expect(rom.byteLength).toBe(4096);
  const machine = new Machine(rom);
  machine.runFrame();
  machine.runFrame();
  const shown: Shown[] = [];
  const frames: FrameResult[] = [];
  expandInputs({ rom: 'frog-crossing', settleFrames: 2, phases }).forEach((input, i) => {
    const frame = machine.runFrame({ ...input, trace: true });
    if (frame.scanlines !== 262) throw new Error(`frame ${i}: ${frame.scanlines} lines`);
    const now = decode(frame, `frame ${i}`);
    // The decoder against the machine's own beam model, on every frame.
    if (now.frog.pixel !== machine.tia.objects.p0) {
      throw new Error(
        `frame ${i}: the frog decoded at ${now.frog.pixel}, P0 is at ${machine.tia.objects.p0}`,
      );
    }
    shown.push(now);
    frames.push(frame);
  });
  return { shown, frames };
}

/** The long game, with two counters. */
const play = (phases: readonly ScriptPhase[], patch?: (source: string) => string) =>
  playGame<LanesShown>(TEXT, shownLanes, phases, patch);
/** The example, with lives. */
const playExample = (phases: readonly ScriptPhase[], patch?: (source: string) => string) =>
  playGame<LivesShown>(EXAMPLE_TEXT, shownLives, phases, patch);

/** One frame up, one centred: one hop every two frames, 500 frames. */
const ALT: readonly ScriptPhase[] = Array.from({ length: 250 }, () => [
  { frames: 1, p0: ['up'] as const, note: 'a fresh press: one hop up' },
  { frames: 1, note: 'centred, so the next press hops' },
]).flat();

const IDLE: readonly ScriptPhase[] = [{ frames: 600, note: 'nobody touches the stick' }];

const alt = play(ALT);
const idle = play(IDLE);

/** Both games' traffic, written by hand from its lane lines (x0, way, speed, colour, NUSIZ1). */
const TRAFFIC = [
  { lane: 1, x: 0, way: 1, speed: 1, colour: 0x46, nusiz: 0 },
  { lane: 2, x: 20, way: -1, speed: 1, colour: 0x1e, nusiz: 1 },
  { lane: 3, x: 40, way: 1, speed: 2, colour: 0x86, nusiz: 2 },
  { lane: 4, x: 60, way: -1, speed: 2, colour: 0x46, nusiz: 0 },
  { lane: 5, x: 80, way: 1, speed: 3, colour: 0x1e, nusiz: 0 },
  { lane: 6, x: 100, way: -1, speed: 1, colour: 0x86, nusiz: 6 },
  { lane: 7, x: 120, way: 1, speed: 1, colour: 0x46, nusiz: 0 },
  { lane: 8, x: 140, way: -1, speed: 2, colour: 0x1e, nusiz: 4 },
] as const;

/** Objects are drawn at x + 3 (the design, "The picture"), wrapping at 160. */
const pixelOf = (x: number) => (x + 3) % 160;
/** The frog's declared x, 76: at the start it is drawn at pixel 79. */
const START_PIXEL = pixelOf(76);

/** Frames, by index, where `value` differs from the frame before. */
const changes = <T>(values: readonly T[]) =>
  values.flatMap((v, i) => (i > 0 && v !== values[i - 1] ? [i] : []));

describe('the example and its fixtures', () => {
  /**
   * Two sources say the same game: this example, and the fixture that the lives
   * tests measure (`lives-game.test.ts` above all). What those measured is true of
   * the example only while both compile to the same program. If this fails because
   * the example was changed on purpose, change the fixture with it.
   */
  it('the example and frog-lives.p1 compile to the same assembly', () => {
    const example = compile(EXAMPLE_TEXT).source;
    expect(example).toContain('; lane 8');
    expect(example).toContain('; when frogs run out');
    expect(example.split('\n')).toEqual(
      compile(readFileSync(LIVES, 'utf8'), LIVES).source.split('\n'),
    );
  });

  /**
   * T1 to T8 play the surface fixture, and phase D's tests measured it. That says
   * something about the example only while the two are one game but for its lives.
   */
  it("the example is the surface fixture with the lives design's three edits", () => {
    const body = (text: string) => text.slice(text.indexOf('\ngame "Frog Crossing"\n'));
    const edits = [
      [
        '    score p1 at (92, 2) digits 1 start 0 color hud\n',
        '    lives frogs at (92, 2) start 3 icon frog color green\n',
      ],
      ['  score p1 += 1\n', '  lives frogs -= 1\n'],
      [
        '\nwhen frog reaches goal:\n',
        '\nwhen frogs run out:\n  game over color red until joystick1 fires\n\nwhen frog reaches goal:\n',
      ],
    ] as const;
    const edited = edits.reduce((text, [from, to]) => patchOnce(text, from, to), body(TEXT));
    expect(edited).toContain('lanes road:');
    expect(body(silent(EXAMPLE_TEXT))).toBe(edited);
  });

  it('known-positive: lane 5 at speed 2 compiles to assembly that differs, at its traffic comment', () => {
    const text = silent(EXAMPLE_TEXT);
    expect(text.split('speed 3')).toHaveLength(2);
    const lines = compile(text.replace('speed 3', 'speed 2')).source.split('\n');
    const ours = compile(text).source.split('\n');
    const at = lines.findIndex((line, i) => line !== ours[i]);
    expect(at).toBe(187);
    expect([ours[at], lines[at]]).toEqual([
      "; lane 5's traffic, right at speed 3",
      "; lane 5's traffic, right at speed 2",
    ]);
  });
});

/**
 * The frog is 7 lit rows (`sprite frog 8x8`, its last row blank) and each car 6
 * (`sprite car 8x6`). "Art is centred in its lane. If the spare rows are odd
 * in number, the extra one goes below": 16 - 8 = 8 spare, 4 above the frog; 16
 * - 6 = 10 spare, 5 above a car. So the frog's top is 4 lines below its lane's
 * top (line 203 in lane 8, line 219 at the start) and a car's 5.
 */
function pictureProblems(shown: readonly RoadShown[]): string[] {
  return shown.flatMap((s, i) => {
    const found: string[] = [];
    if (s.frog.rows !== 7) found.push(`frame ${i}: the frog has ${s.frog.rows} rows`);
    if (s.frog.top !== laneTop(s.frog.lane) + 4) {
      found.push(`frame ${i}: the frog's top on line ${s.frog.top} in lane ${s.frog.lane}`);
    }
    for (const [lane, car] of s.cars) {
      if (car.rows !== 6) found.push(`frame ${i}: lane ${lane}'s car has ${car.rows} rows`);
      if (car.top !== laneTop(lane) + 5) {
        found.push(`frame ${i}: lane ${lane}'s car's top on line ${car.top}`);
      }
    }
    return found;
  });
}

/** A copy of a traced frame with its writes edited, kept in line order. */
function edited(frame: FrameResult, edit: (writes: TiaWrite[]) => TiaWrite[]): FrameResult {
  return { ...frame, writes: edit([...(frame.writes ?? [])]) };
}

const REGISTER: ReadonlyMap<string, number> = new Map(
  Object.entries(TIA_WRITE_NAMES).map(([code, name]) => [name, Number(code)]),
);
const register = (name: string) => {
  const code = REGISTER.get(name);
  if (code === undefined) throw new Error(`no TIA register ${name}`);
  return code;
};

/** The index of the one write to `name` on frame line `line`, asserted to exist once. */
function onlyWrite(writes: readonly TiaWrite[], line: number, name: string): number {
  const at = writes.flatMap((w, i) =>
    w.line === line && w.register === register(name) ? [i] : [],
  );
  expect(at, `${name} on line ${line}`).toHaveLength(1);
  return at[0] ?? -1;
}

describe('T1: the picture', () => {
  it('draws the frog whole, in exactly one lane, at the pixel the machine holds, on every frame, and every car whole in its own lane', () => {
    // play() has already decoded every frame: one lane, no boundary, no tear,
    // and the frog's pixel equal to P0's. It reached every lane.
    expect(alt.shown).toHaveLength(500);
    expect(new Set(alt.shown.map((s) => s.frog.lane))).toEqual(
      new Set([1, 2, 3, 4, 5, 6, 7, 8, 9]),
    );
    expect(idle.shown[0]?.frog.top).toBe(219); // ALT has hopped into lane 8 by frame 0
    expect(alt.shown.find((s) => s.frog.lane === 8)?.frog.top).toBe(203);
    expect(pictureProblems(alt.shown)).toEqual([]);
  });

  it('known-positive: the picture check names a frog a line low', () => {
    const moved = alt.shown.map((s, i) =>
      i === 7 ? { ...s, frog: { ...s.frog, top: s.frog.top + 1 } } : s,
    );
    expect(pictureProblems(moved)[0]).toMatch(/^frame 7: the frog's top/);
  });

  /** Each edits frame 0 of the idle run, where the frog is at the start. */
  describe('known-positives: the decoder refuses an edited trace', () => {
    const base = idle.frames[0] as FrameResult;

    it('decodes the unedited frame', () => {
      expect(shownLanes(base, 'unedited').frog.lane).toBe(START_LANE);
    });

    it('a GRP0 of $FF after the kernel own on line 130: frog rows in lanes 4 and 9', () => {
      // Placed BEFORE the kernel's own write it would be overwritten, and
      // nothing would fail.
      const frame = edited(base, (writes) => {
        const at = onlyWrite(writes, 130, 'GRP0');
        writes.splice(at + 1, 0, { ...(writes[at] as TiaWrite), value: 0xff });
        return writes;
      });
      expect(() => shownLanes(frame, 'edited')).toThrow('edited: frog rows in lanes 4 and 9');
    });

    it('a GRP1 of $FF at the start of line 71: a car row on a boundary line', () => {
      const frame = edited(base, (writes) => {
        const at = writes.findIndex((w) => w.line === 71);
        expect(at).toBeGreaterThan(0);
        writes.splice(at, 0, {
          line: 71,
          clock: 0,
          pixel: -1,
          register: register('GRP1'),
          value: 0xff,
        });
        return writes;
      });
      expect(() => shownLanes(frame, 'edited')).toThrow(
        'edited: a car row on frame line 71, a boundary line',
      );
    });

    it('an RESP1 at clock 3 on line 116: lane 3 car torn', () => {
      const frame = edited(base, (writes) => {
        const at = onlyWrite(writes, 116, 'GRP1');
        expect(writes[at]?.clock).toBeGreaterThan(3);
        writes.splice(at, 0, {
          line: 116,
          clock: 3,
          pixel: -1,
          register: register('RESP1'),
          value: 0,
        });
        return writes;
      });
      expect(() => shownLanes(frame, 'edited')).toThrow("edited: lane 3's car is torn");
    });

    it("every GRP1 in lane 3 set to 0: lane 3's car is not drawn", () => {
      const top = laneTop(3);
      let zeroed = 0;
      const frame = edited(base, (writes) =>
        writes.map((w) => {
          if (w.register !== register('GRP1') || w.line < top || w.line >= top + 16) return w;
          zeroed += 1;
          return { ...w, value: 0 };
        }),
      );
      expect(zeroed).toBe(16);
      expect(() => shownLanes(frame, 'edited')).toThrow("edited: lane 3's car is not drawn");
    });
  });
});

/**
 * "Traffic wraps: a car leaving one edge appears at the other." In frame i a
 * car's x is x0 +- speed x (i + 2), mod 160, drawn at (x + 3) mod 160.
 */
function trafficProblems(shown: readonly RoadShown[]): string[] {
  return shown.flatMap((s, i) =>
    TRAFFIC.flatMap((t) => {
      const car = s.cars.get(t.lane);
      const x = (((t.x + t.way * t.speed * (i + 2)) % 160) + 160) % 160;
      const want = { pixel: pixelOf(x), colour: t.colour, nusiz: t.nusiz };
      const got = { pixel: car?.pixel, colour: car?.colour, nusiz: car?.nusiz };
      return JSON.stringify(got) === JSON.stringify(want)
        ? []
        : [
            `frame ${i}: lane ${t.lane} drawn ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`,
          ];
    }),
  );
}

describe('T2: the traffic', () => {
  it('every car steps by its own speed, its own way, wrapping at 160, in its colour and copies', () => {
    // The extraction guard: the hand-written table is the game's.
    const lanes = readLanes(TEXT);
    expect(lanes).toHaveLength(10);
    const traffic = lanes.flatMap((l) => (l.traffic ? [{ lane: l.index, ...l.traffic }] : []));
    expect(traffic).toHaveLength(8);
    expect(traffic).toEqual(
      TRAFFIC.map((t) => ({
        lane: t.lane,
        x: t.x,
        direction: t.way === 1 ? 'right' : 'left',
        speed: t.speed,
      })),
    );

    // Every lane wraps in 500 frames: a jump of more than 100 pixels.
    for (const t of TRAFFIC) {
      const pixels = alt.shown.map((s) => s.cars.get(t.lane)?.pixel ?? -1);
      const wraps = pixels.filter((p, i) => i > 0 && Math.abs(p - (pixels[i - 1] ?? p)) > 100);
      expect(wraps.length, `lane ${t.lane}`).toBeGreaterThan(0);
    }
    expect([1, 3, 5].map((lane) => alt.shown[0]?.cars.get(lane)?.pixel)).toEqual([5, 47, 89]);
    expect(trafficProblems(alt.shown)).toEqual([]);
  });

  it("known-positive: lane 5's adc #3 as adc #2 is named on frame 0, at 87 where 89 is expected", () => {
    const run = play(ALT, (source) =>
      patchOnce(
        source,
        "; lane 5's traffic, right at speed 3\n    lda traffic_x_5\n    clc\n    adc #3",
        "; lane 5's traffic, right at speed 3\n    lda traffic_x_5\n    clc\n    adc #2",
      ),
    );
    expect(trafficProblems(run.shown)[0]).toBe(
      'frame 0: lane 5 drawn {"pixel":87,"colour":30,"nusiz":0}, expected {"pixel":89,"colour":30,"nusiz":0}',
    );
  });
});

/**
 * "`reaches LANE` runs once, on the frame a hop takes the crosser into that
 * lane, before the picture is drawn. So a frog that reaches the goal is seen
 * back at the start, never in the goal."
 */
function crossingProblems(
  shown: readonly (RoadShown & { readonly score: readonly [number, number?] })[],
): string[] {
  return shown.flatMap((s, i) => {
    const found: string[] = [];
    if (s.frog.lane === 0) found.push(`frame ${i}: the frog is drawn in lane 0, the goal`);
    const before = shown[i - 1];
    if (before && s.score[0] !== before.score[0]) {
      if (s.score[0] !== (before.score[0] + 1) % 10) {
        found.push(`frame ${i}: the left digit went ${before.score[0]} to ${s.score[0]}`);
      }
      if (before.frog.lane !== 1 || s.frog.lane !== START_LANE || s.frog.pixel !== START_PIXEL) {
        found.push(
          `frame ${i}: a crossing from lane ${before.frog.lane} to lane ${s.frog.lane} at ${s.frog.pixel}`,
        );
      }
    }
    return found;
  });
}

describe('T3: crossing', () => {
  it('a fresh up from lane 1 crosses: the left digit rises and the frog is drawn at the start, never in the goal', () => {
    expect(changes(alt.shown.map((s) => s.score[0]))).toEqual([
      16, 50, 138, 174, 210, 298, 334, 370, 458, 494,
    ]);
    expect(crossingProblems(alt.shown)).toEqual([]);
  });

  /**
   * On the patched run the left digit changes only on frame 16, and the frog
   * stays in the goal for 484 frames (measured by the planner): the pin above
   * would fail first, so the check is called alone.
   */
  it("known-positive: the goal rule's return removed, the frog is named in lane 0 on frame 16", () => {
    const run = play(ALT, (source) =>
      patchOnce(
        source,
        '    sta p0_score\n    lda #76\n    sta frog_x\n    lda #9\n    sta frog_lane\n.rc0Done',
        '    sta p0_score\n.rc0Done',
      ),
    );
    expect(crossingProblems(run.shown)[0]).toBe('frame 16: the frog is drawn in lane 0, the goal');
  });
});

/**
 * "`frog hits traffic` fires once per contact", read in overscan after the
 * picture that set the latch, so a contact drawn on frame i is scored on frame
 * i + 1. And "`returns` ends the contact": a squash on the very next frame is
 * scored too.
 */
function contactProblems(
  shown: readonly LanesShown[],
  contact: (i: number) => boolean = (i) => shown[i]?.contact ?? false,
): string[] {
  return shown.flatMap((s, i) => {
    const before = shown[i - 1];
    if (!before) return [];
    const rise = (s.score[1] - before.score[1] + 10) % 10;
    const want = contact(i - 1) ? 1 : 0;
    return rise === want
      ? []
      : [
          `frame ${i}: the right digit rose by ${rise}, after ${want ? 'a contact' : 'no contact'} on frame ${i - 1}`,
        ];
  });
}

/**
 * Up, centre, left, centre, right, centre, up, centre, down, centre, repeated.
 * It only ever reaches lanes 5 to 8 and the start, and never crosses: it
 * supports only "the score agrees with the decoder's contact", there.
 */
const MIXED: readonly ScriptPhase[] = Array.from({ length: 200 }, () =>
  (['up', 'left', 'right', 'up', 'down'] as const).flatMap((d) => [
    { frames: 1, p0: [d], note: `a fresh ${d}` },
    { frames: 1, note: 'centred' },
  ]),
).flat();

describe('T4: squashes', () => {
  it('every contact drawn is scored once, on the next frame, and nothing else is', () => {
    const contacts = alt.shown.flatMap((s, i) => (s.contact ? [i] : []));
    // The first squash is scored on frame 23, so its contact is drawn on 22.
    expect(changes(alt.shown.map((s) => s.score[1]))[0]).toBe(23);
    expect(contacts[0]).toBe(22);
    expect(contacts).toHaveLength(59);
    // The squash straight after a return (Review Focus 1).
    expect(contacts).toEqual(expect.arrayContaining([59, 60]));
    expect(changes(alt.shown.map((s) => s.score[1]))).toEqual(expect.arrayContaining([60, 61]));
    expect(contactProblems(alt.shown)).toEqual([]);
  });

  it('agrees with the score over 2000 frames of the mixed script, which reaches lanes 5 to 8 only', () => {
    const run = play(MIXED);
    expect(run.shown).toHaveLength(2000);
    expect(new Set(run.shown.map((s) => s.frog.lane))).toEqual(new Set([5, 6, 7, 8, 9]));
    expect(run.shown.filter((s) => s.contact).length).toBeGreaterThan(0);
    expect(contactProblems(run.shown)).toEqual([]);
  });

  /**
   * On the patched run there are 68 contact frames and 62 rises (measured by
   * the planner), so the pins would fail first.
   */
  it('known-positive: the flag set after the return, the squash after it is named on frame 61', () => {
    const run = play(ALT, (source) =>
      patchOnce(
        source,
        '    sta frog_lane\n    jmp .hit0Done',
        '    sta frog_lane\n    lda #1\n    sta frog_traffic_hit\n    jmp .hit0Done',
      ),
    );
    expect(contactProblems(run.shown)[0]).toMatch(/^frame 61: /);
  });

  /**
   * The decoder's own check (Review Focus 2): with every car drawn as its first
   * copy alone, it disagrees with the score. This proves the copies path is
   * exercised; it says nothing about the ROM.
   */
  it('decoder check: ignoring copies disagrees with the score, first on frame 57', () => {
    const ignoring = alt.frames.map((f) => contactIgnoringCopies(f));
    expect(contactProblems(alt.shown, (i) => ignoring[i] ?? false)[0]).toMatch(/^frame 57: /);
  });
});

describe('T5: the digits', () => {
  it('both counters wrap from 9 to 0 on screen', () => {
    expect([77, 78].map((i) => alt.shown[i]?.score[1])).toEqual([9, 0]);
    expect([493, 494].map((i) => alt.shown[i]?.score[0])).toEqual([9, 0]);
  });

  it("known-positive: the goal rule's wrap at cmp #11 draws no digit on frame 494", () => {
    expect(() =>
      play(ALT, (source) =>
        patchOnce(source, '    cmp #10\n    bcc .ra0_0Ok', '    cmp #11\n    bcc .ra0_0Ok'),
      ),
    ).toThrow('frame 494, the left digit: no digit is drawn');
  });
});

/**
 * "`returns to LANE` ... does not release the stick, so holding up through a
 * squash does not hop." Up held from frame 0 hops into lane 8 on frame 0, is
 * squashed there, and is drawn at the start from frame 28.
 */
const HELD_UP: readonly ScriptPhase[] = [
  { frames: 60, p0: ['up'], note: 'up held through a squash' },
];
function heldProblems(shown: readonly LanesShown[]): string[] {
  return shown.flatMap((s, i) => {
    const lane = i < 28 ? 8 : START_LANE;
    const squashes = i < 28 ? 0 : 1;
    return s.frog.lane === lane && s.score[1] === squashes
      ? []
      : [`frame ${i}: the frog in lane ${s.frog.lane} with ${s.score[1]} squashes`];
  });
}

describe('T6: holding the stick', () => {
  it('a stick held up from frame 0 hops once, and holding it through the squash does not hop again', () => {
    const run = play(HELD_UP);
    expect(run.shown).toHaveLength(60);
    expect(heldProblems(run.shown)).toEqual([]);
  });

  it('known-positive: the stick released by the hits rule, the frog is named in lane 8 on frame 28', () => {
    const run = play(HELD_UP, (source) =>
      patchOnce(
        source,
        '    sta frog_lane\n    jmp .hit0Done',
        '    sta frog_lane\n    lda #0\n    sta frog_held\n    jmp .hit0Done',
      ),
    );
    expect(heldProblems(run.shown)[0]).toBe('frame 28: the frog in lane 8 with 1 squashes');
  });
});

/**
 * "Left and right move 8 pixels, within x 0 to 149. One press is one hop."
 * From x 76 the last hop left lands on x 4, pixel 7; the last right on 148,
 * pixel 151. A hop past either does nothing.
 */
const SIDEWAYS: readonly ScriptPhase[] = [
  { frames: 20, p0: ['left'], note: 'left held: one hop' },
  { frames: 1, note: 'centred' },
  ...Array.from({ length: 10 }, () => [
    { frames: 1, p0: ['left'] as const, note: 'a fresh left' },
    { frames: 1, note: 'centred' },
  ]).flat(),
  ...Array.from({ length: 20 }, () => [
    { frames: 1, p0: ['right'] as const, note: 'a fresh right' },
    { frames: 1, note: 'centred' },
  ]).flat(),
];
const LEFTS = [63, 55, 47, 39, 31, 23, 15, 7, 7, 7];
const RIGHTS = [
  15, 23, 31, 39, 47, 55, 63, 71, 79, 87, 95, 103, 111, 119, 127, 135, 143, 151, 151, 151,
];
const SIDEWAYS_PIXELS = [
  ...new Array(21).fill(71),
  ...[...LEFTS, ...RIGHTS].flatMap((p) => [p, p]),
];
function sidewaysProblems(shown: readonly RoadShown[]): string[] {
  return shown.flatMap((s, i) =>
    s.frog.lane === START_LANE && s.frog.pixel === SIDEWAYS_PIXELS[i]
      ? []
      : [`frame ${i}: the frog in lane ${s.frog.lane} at ${s.frog.pixel}`],
  );
}

describe('T7: sideways', () => {
  it('sideways in the start lane: one hop a press, 8 pixels, stopping at 7 and 151', () => {
    const run = play(SIDEWAYS);
    expect(run.shown).toHaveLength(SIDEWAYS_PIXELS.length);
    expect(sidewaysProblems(run.shown)).toEqual([]);
  });

  it('known-positive: the debounce skipped, held left is named on frame 1 at 63', () => {
    const run = play(SIDEWAYS, (source) =>
      patchOnce(source, '.hp1Pressed\n    ldx frog_held', '.hp1Pressed\n    ldx #0'),
    );
    expect(sidewaysProblems(run.shown)[0]).toBe('frame 1: the frog in lane 9 at 63');
  });
});

function idleProblems(shown: readonly LanesShown[]): string[] {
  return shown.flatMap((s, i) =>
    s.score.join() === '0,0' && s.frog.lane === START_LANE && s.frog.pixel === START_PIXEL
      ? []
      : [
          `frame ${i}: score ${s.score.join(' ')}, the frog in lane ${s.frog.lane} at ${s.frog.pixel}`,
        ],
  );
}

describe('T8: idle', () => {
  it('an idle player scores nothing, and the frog stays at the start', () => {
    expect(idle.shown).toHaveLength(600);
    expect(idleProblems(idle.shown)).toEqual([]);
  });

  /**
   * Predicted by the planner: frame 1. Measured: frame 0, because the second
   * settle frame's overscan has already scored.
   */
  it('known-positive: the latch read inverted, a squash is named on frame 0', () => {
    const run = play(IDLE, (source) =>
      patchOnce(
        source,
        '    bit CXPPMM\n    bpl .hit0NoContact',
        '    bit CXPPMM\n    bmi .hit0NoContact',
      ),
    );
    expect(idleProblems(run.shown)[0]).toBe('frame 0: score 0 1, the frog in lane 9 at 79');
  });
});

// --- the example itself, with its three lives -------------------------------

/** Frames 0 to 30 of ALT: a crossing, then contacts drawn on 22, 28 and 30. */
const LOSING = ALT.slice(0, 31);

/** What the HUD shows from frame `from` on. */
interface Hud {
  readonly from: number;
  readonly crossings: number;
  readonly lives: number;
  readonly over: boolean;
}
const hud = (from: number, crossings: number, lives: number, over = false): Hud => ({
  from,
  crossings,
  lives,
  over,
});

/**
 * SPEC 4.3: "A life taken by a `hits` rule shows from the next frame's picture",
 * and the game over's colour "starts with the next frame's picture" too. T3 and T4
 * have this script's events on the long game: a crossing on 16, and contacts drawn
 * on 22, 28 and 30. So a frog goes on 23, 29 and 31, and 31 is red.
 */
const FIRST_GAME = [hud(0, 0, 3), hud(16, 1, 3), hud(23, 1, 2), hud(29, 1, 1), hud(31, 1, 0, true)];

function hudProblems(shown: readonly LivesShown[], expected: readonly Hud[]): string[] {
  const spell = (crossings: number, lives: number, over: boolean) =>
    `${crossings}, ${lives} frogs${over ? ', red' : ''}`;
  return shown.flatMap((s, i) => {
    const want = expected.filter((e) => e.from <= i).at(-1);
    if (!want) throw new Error(`nothing is expected of frame ${i}`);
    const wanted = spell(want.crossings, want.lives, want.over);
    const got = spell(s.score[0], s.lives, s.over);
    return got === wanted ? [] : [`frame ${i}: the HUD shows ${got}, expected ${wanted}`];
  });
}

/** While the game is on, a contact drawn takes one frog from the next picture, and nothing else does. */
function takenProblems(shown: readonly LivesShown[]): string[] {
  return shown.flatMap((s, i) => {
    const before = shown[i - 1];
    if (!before || before.over) return [];
    const want = before.lives - (before.contact ? 1 : 0);
    return s.lives === want ? [] : [`frame ${i}: ${s.lives} frogs, expected ${want}`];
  });
}

/**
 * Two whole games. The first ends on frame 30, and frames 31 to 90 are the game
 * over, with the stick pushed every way and fire let alone. Fire goes down on 91,
 * which draws the new game. It is up again on 92, and the same script follows.
 *
 * Frame i of the first game has run the rules i + 2 times. The restart frame runs
 * no `every frame` rule (SPEC 4.3, item 5), so frame 92 has run them once and 93
 * twice: frame 93 + i is frame i again.
 */
const RESTART = 91;
const SECOND = 93;
const TWO_GAMES: readonly ScriptPhase[] = [
  ...LOSING,
  ...Array.from({ length: 12 }, () => [
    { frames: 1, note: 'centred' },
    ...(['up', 'left', 'down', 'right'] as const).map((d) => ({
      frames: 1,
      p0: [d],
      note: `${d}, which does nothing while the game is over`,
    })),
  ]).flat(),
  { frames: 1, fire0: true, note: 'fire, which had been up since the end: a new game' },
  { frames: 1, note: 'fire let go' },
  ...LOSING,
  { frames: 20, note: 'the second game over' },
];
const BOTH_GAMES = [
  ...FIRST_GAME,
  hud(RESTART, 0, 3),
  ...FIRST_GAME.slice(1).map((e) => ({ ...e, from: e.from + SECOND })),
];
let twoGames: Run<LivesShown> | undefined;
/** Played by the first test that asks, so a broken example fails these tests and not the file. */
const two = (): Run<LivesShown> => {
  twoGames ??= playExample(TWO_GAMES);
  return twoGames;
};

/** The road of a frame, as text: the frog and every car. */
const roadOf = (s: RoadShown | undefined) =>
  JSON.stringify(s ? [s.frog, ...s.cars.entries()] : null);

/** Frame 31 draws what frame 30 left: its cars, and the frog sent back. Then nothing moves. */
function frozenProblems(shown: readonly LivesShown[]): string[] {
  const last = shown[30];
  const home = { lane: START_LANE, pixel: START_PIXEL, top: laneTop(START_LANE) + 4, rows: 7 };
  const want = roadOf(last && { ...last, frog: home });
  return shown
    .slice(31, RESTART)
    .flatMap((s, i) => (roadOf(s) === want ? [] : [`frame ${i + 31}: the road moved`]));
}

/** "So this picture shows the declared positions themselves" (SPEC 4.3, item 5). */
function restartProblems(s: LivesShown | undefined): string[] {
  const found = TRAFFIC.flatMap((t) => {
    const pixel = s?.cars.get(t.lane)?.pixel;
    return pixel === pixelOf(t.x) ? [] : [`lane ${t.lane}'s car at ${pixel}`];
  });
  if (s?.frog.lane !== START_LANE || s.frog.pixel !== START_PIXEL) found.push('the frog is away');
  return found;
}

/** Of an emitted source, the part that restarts the game, with one store taken out. */
const withoutRestart = (name: string) => (source: string) => {
  const from = source.indexOf('; a new game: everything the game declares');
  const to = source.indexOf('\n.blankDone\n');
  expect(from).toBeGreaterThan(0);
  expect(to).toBeGreaterThan(from);
  const arm = patchOnce(source.slice(from, to), `    sta ${name}\n`, '');
  return source.slice(0, from) + arm + source.slice(to);
};

describe('L1: three lives', () => {
  it('three squashes show 2, 1 and 0 frogs, and the third turns the top bar red', () => {
    expect(two().shown).toHaveLength(SECOND + 31 + 20);
    const contacts = two()
      .shown.slice(0, 31)
      .flatMap((s, i) => (s.contact ? [i] : []));
    expect(contacts).toEqual([22, 28, 30]);
    expect([0, 23, 29, 31].map((i) => two().shown[i]?.lives)).toEqual([3, 2, 1, 0]);
    expect([30, 31].map((i) => two().shown[i]?.over)).toEqual([false, true]);
    expect(hudProblems(two().shown.slice(0, 32), FIRST_GAME)).toEqual([]);
    expect(takenProblems(two().shown.slice(0, 32))).toEqual([]);
  });

  /**
   * T4 has this on the long game. The `hits` rule is where the two games differ, so
   * the example needs its own: 20 idle frames first put contacts on 27 and 28.
   */
  const IN_A_ROW: readonly ScriptPhase[] = [
    { frames: 20, note: 'the traffic moves on' },
    ...ALT.slice(0, 12),
  ];

  it('two squashes on frames in a row take two frogs', () => {
    const { shown } = playExample(IN_A_ROW);
    expect(shown.flatMap((s, i) => (s.contact ? [i] : []))).toEqual([24, 27, 28]);
    expect([24, 25, 27, 28, 29].map((i) => shown[i]?.lives)).toEqual([3, 2, 2, 1, 0]);
    expect([28, 29].map((i) => shown[i]?.over)).toEqual([false, true]);
    expect(takenProblems(shown)).toEqual([]);
  });

  it('known-positive: the flag set after the return, the second of two in a row is named on frame 29', () => {
    const run = playExample(IN_A_ROW, (source) =>
      patchOnce(
        source,
        '    sta frog_lane\n    jmp .hit0Done',
        '    sta frog_lane\n    lda #1\n    sta frog_traffic_hit\n    jmp .hit0Done',
      ),
    );
    expect(takenProblems(run.shown)[0]).toBe('frame 29: 1 frogs, expected 0');
  });

  it('known-positive: the life not taken, 3 frogs are named on frame 23', () => {
    const run = playExample(LOSING, (source) => patchOnce(source, '    dec frogs_lives\n', ''));
    expect(takenProblems(run.shown)[0]).toBe('frame 23: 3 frogs, expected 2');
    expect(hudProblems(run.shown, FIRST_GAME)[0]).toBe(
      'frame 23: the HUD shows 1, 3 frogs, expected 1, 2 frogs',
    );
  });

  it('known-positive: a game over that draws no red is named on frame 31', () => {
    const run = playExample(ALT.slice(0, 32), (source) =>
      patchOnce(source, '    lda #$46                ; the game is over\n', '    lda #$00\n'),
    );
    expect(hudProblems(run.shown, FIRST_GAME)).toEqual([
      'frame 31: the HUD shows 1, 0 frogs, expected 1, 0 frogs, red',
    ]);
  });
});

describe('L2: the game over', () => {
  it('the crossings stay and nothing moves until fire, whatever the stick does', () => {
    expect(two().shown[RESTART - 1]?.score).toEqual([1]);
    expect(hudProblems(two().shown.slice(0, RESTART), FIRST_GAME)).toEqual([]);
    expect(frozenProblems(two().shown)).toEqual([]);
  });

  it('known-positive: crossings cleared at the end, not at the restart, are named on frame 31', () => {
    const run = playExample(TWO_GAMES, (source) =>
      patchOnce(
        source,
        '; over, and waiting for the button to be up\n    sta gameOver\n',
        '; over, and waiting for the button to be up\n    sta gameOver\n    lda #0\n    sta p0_score\n',
      ),
    );
    expect(hudProblems(run.shown, BOTH_GAMES)[0]).toBe(
      'frame 31: the HUD shows 0, 0 frogs, red, expected 1, 0 frogs, red',
    );
  });

  it('known-positive: a car that drives on is named on frame 31', () => {
    const run = playExample(TWO_GAMES, (source) =>
      patchOnce(source, '\n.blankFrozen\n', '\n.blankFrozen\n    inc traffic_x_1\n'),
    );
    expect(frozenProblems(run.shown)[0]).toBe('frame 31: the road moved');
  });

  it('fire held through the last squash does nothing: it must be let go and pressed again', () => {
    expect(hudProblems(playExample(HELD_FIRE).shown, HELD_GAME)).toEqual([]);
  });

  it('known-positive: a game over that does not wait for the release is gone on frame 31', () => {
    const run = playExample(HELD_FIRE, (source) =>
      patchOnce(
        source,
        '    lda #1                  ; over, and waiting for the button to be up\n',
        '    lda #2\n',
      ),
    );
    expect(hudProblems(run.shown, HELD_GAME)[0]).toBe(
      'frame 31: the HUD shows 0, 3 frogs, expected 1, 0 frogs, red',
    );
  });
});

/** The same losing game with fire down from frame 25, up on 61 alone, and down on 62. */
const HELD_FIRE: readonly ScriptPhase[] = [
  ...LOSING.slice(0, 25),
  ...LOSING.slice(25).map((phase) => ({ ...phase, fire0: true })),
  { frames: 30, fire0: true, note: 'fire still held since before the end' },
  { frames: 1, note: 'let go' },
  { frames: 1, fire0: true, note: 'and pressed: a new game' },
];
const HELD_GAME = [...FIRST_GAME, hud(62, 0, 3)];

describe('L3: a new game', () => {
  it('fire brings back a 0, three frogs, and every car where it is declared', () => {
    expect(hudProblems(two().shown, BOTH_GAMES)).toEqual([]);
    expect(restartProblems(two().shown[RESTART])).toEqual([]);
  });

  it('and the same hops then play the same game again, to its end', () => {
    const again = (i: number) => two().shown[SECOND + i];
    expect(again(31)?.over).toBe(true);
    for (let i = 0; i <= 31; i += 1) {
      expect([i, roadOf(again(i))]).toEqual([i, roadOf(two().shown[i])]);
    }
  });

  it('known-positive: crossings not put back are named on the restart frame', () => {
    const run = playExample(TWO_GAMES, withoutRestart('p0_score'));
    expect(hudProblems(run.shown, BOTH_GAMES)[0]).toBe(
      'frame 91: the HUD shows 1, 3 frogs, expected 0, 3 frogs',
    );
  });

  it("known-positive: a car not put back is named, and it is that lane's", () => {
    const run = playExample(TWO_GAMES, withoutRestart('traffic_x_5'));
    expect(restartProblems(run.shown[RESTART])).toEqual([
      `lane 5's car at ${two().shown[30]?.cars.get(5)?.pixel}`,
    ]);
  });
});

/** The checks the long game gets, on the example, for as long as each can last. */
describe('L4: the road is the long game’s', () => {
  it('the frog and every car are whole and in place, in both games and both game overs', () => {
    expect(new Set(two().shown.map((s) => s.frog.lane))).toEqual(
      new Set([1, 2, 3, 4, 5, 6, 7, 8, 9]),
    );
    expect(pictureProblems(two().shown)).toEqual([]);
  });

  it('every car keeps its speed, and a hop from lane 1 crosses, as in T2 and T3', () => {
    expect(trafficProblems(two().shown.slice(0, 31))).toEqual([]);
    const played = two().shown.slice(0, RESTART);
    expect(changes(played.map((s) => s.score[0]))).toEqual([16]);
    expect(crossingProblems(played)).toEqual([]);
  });

  it('a stick held up hops once, and the squash it ends in takes one frog', () => {
    const { shown } = playExample(HELD_UP);
    expect(shown).toHaveLength(60);
    expect(hudProblems(shown, [hud(0, 0, 3), hud(28, 0, 2)])).toEqual([]);
    expect(shown.map((s) => s.frog.lane)).toEqual(shown.map((_, i) => (i < 28 ? 8 : START_LANE)));
  });

  it('sideways hops stop at 7 and 151, as in T7', () => {
    const { shown } = playExample(SIDEWAYS);
    expect(shown).toHaveLength(SIDEWAYS_PIXELS.length);
    expect(sidewaysProblems(shown)).toEqual([]);
  });

  it('an idle player scores nothing and loses nothing, and the traffic never stops', () => {
    const { shown } = playExample(IDLE);
    expect(shown).toHaveLength(600);
    expect(hudProblems(shown, [hud(0, 0, 3)])).toEqual([]);
    expect(new Set(shown.map((s) => `${s.frog.lane} ${s.frog.pixel}`))).toEqual(
      new Set([`${START_LANE} ${START_PIXEL}`]),
    );
    expect(trafficProblems(shown)).toEqual([]);
  });
});

/** Each edits one frame of the example: 0, with three frogs, or 31, the game over. */
describe('L5: the decoder refuses a HUD that is not the example’s', () => {
  const playing = () => two().frames[0] as FrameResult;
  const over = () => two().frames[31] as FrameResult;
  /** `frame` with every write of `name` up to frame line `last` given `value`. */
  const rewritten = (frame: FrameResult, name: string, last: number, value: number) => {
    let count = 0;
    const result = edited(frame, (writes) =>
      writes.map((w) => {
        if (w.register !== register(name) || w.line > last) return w;
        count += 1;
        return { ...w, value };
      }),
    );
    expect(count, `${name} up to line ${last}`).toBeGreaterThan(0);
    return result;
  };

  it('decodes the unedited frames', () => {
    const [a, b] = [shownLives(playing(), 'playing'), shownLives(over(), 'over')];
    expect([a.lives, a.over, b.lives, b.over]).toEqual([3, false, 0, true]);
  });

  it.each([
    ['copies 32 apart', 'NUSIZ1', 2, 'no number of green icons has NUSIZ1 2, COLUP1 200'],
    ['red icons', 'COLUP1', 0x46, 'no number of green icons has NUSIZ1 3, COLUP1 70'],
    ['a grey HUD', 'COLUBK', 0x04, "the HUD's background is 4, and 0 lines are red"],
  ])('%s', (_, name, value, message) => {
    expect(() => shownLives(rewritten(playing(), name, 51, value), 'edited')).toThrow(message);
  });

  it('a frog with its top row missing', () => {
    const frame = edited(playing(), (writes) => {
      const at = onlyWrite(writes, 43, 'GRP1');
      return writes.map((w, i) => (i === at ? { ...w, value: 0 } : w));
    });
    expect(() => shownLives(frame, 'edited')).toThrow('edited: the icon is at 95 on line 44');
  });

  it('a frog with a row wrong', () => {
    const frame = edited(playing(), (writes) => {
      const at = onlyWrite(writes, 45, 'GRP1');
      return writes.map((w, i) => (i === at ? { ...w, value: 0xff } : w));
    });
    expect(() => shownLives(frame, 'edited')).toThrow('edited: the icon is not the frog');
  });

  it('red that runs on below the HUD', () => {
    const frame = rewritten(over(), 'COLUBK', 52, 0x46);
    expect(() => shownLives(frame, 'edited')).toThrow("the HUD's background is 70, and 14 lines");
  });

  it('red that starts inside a line', () => {
    const frame = edited(playing(), (writes) => {
      const at = writes.findIndex((w) => w.line === 46);
      expect(at).toBeGreaterThan(0);
      const write = { line: 46, clock: 100, pixel: 32, register: register('COLUBK'), value: 0x46 };
      writes.splice(at, 0, write);
      return writes;
    });
    expect(() => shownLives(frame, 'edited')).toThrow('the background changes inside line 46');
  });

  it('a digit where the frogs should be', () => {
    expect(() => shownLives(alt.frames[0] as FrameResult, 'the long game')).toThrow(
      'the long game: the icon is not the frog',
    );
  });

  /** No lives left and a missing digit draw the same nothing, so neither reader may guess. */
  it('and the long game’s reader still refuses a right digit that is missing', () => {
    const blank = edited(alt.frames[0] as FrameResult, (writes) =>
      writes.map((w) => (w.register === register('GRP1') && w.line < 52 ? { ...w, value: 0 } : w)),
    );
    expect(() => shownLanes(blank, 'edited')).toThrow('edited, the right digit: no digit is drawn');
  });
});
