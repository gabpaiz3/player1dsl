import { P1Error, parse } from '@player1dsl/parser';
import { cycleCost, fragmentCosts } from '@player1dsl/runtime';
import { describe, expect, it } from 'vitest';
import {
  allocateGameRam,
  build,
  check,
  checkRomSize,
  framesOfSound,
  type GameIr,
  type HopRule,
  kernelObjects,
  layout,
  lineFrames,
  lowerHop,
  lowerPlay,
  runOutCheck,
  type SoundLineIr,
  soundStarts,
} from '../src/index.ts';
import { edit, REFERENCE, read, rules, sprite } from './support/lane-scenes.ts';
import { readSilent } from './support/silent.ts';

/**
 * Sound, from the lines to the ROM (docs/superpowers/specs/2027-01-01-sound-design.md): every
 * line's frames, and what the code costs. Whether it is heard when it should be is
 * `sound-behaviour.test.ts`, in the emulator.
 *
 * Expected frames are worked by hand from the design's formulas, never by the code under test.
 */

const LANES = read('tests/fixtures/p1/sounds.p1');
const FIELD = read('tests/fixtures/p1/sounds-field.p1');
const game = (text: string): GameIr => check(parse(text, 'sound.p1'));

const { span } = game(LANES).sounds[0] ?? never('sounds.p1 has no sound');
function never(why: string): never {
  throw new Error(why);
}

const line = (given: Partial<SoundLineIr>): SoundLineIr => ({
  kind: 'tone',
  pitch: 12,
  toPitch: null,
  volume: 8,
  fading: false,
  frames: 4,
  span,
  ...given,
});
/** The pitches as the author numbers them: AUDF is 31 less. */
const pitches = (given: Partial<SoundLineIr>) =>
  lineFrames(line(given)).map(({ divider }) => 31 - divider);
const volumes = (given: Partial<SoundLineIr>) => lineFrames(line(given)).map((f) => f.volume);
const times = (n: number, value: number) => Array<number>(n).fill(value);

describe('a line, frame by frame', () => {
  it.each([
    ['tone', 4],
    ['low tone', 12],
    ['buzz', 1],
    ['noise', 8],
    ['engine', 3],
  ] as const)('%s is AUDC %i, on every frame', (kind, control) => {
    expect(lineFrames(line({ kind })).map((f) => f.control)).toEqual(times(4, control));
  });

  it('turns the pitch over for the chip: AUDF is 31 less it', () => {
    const divider = (pitch: number) => lineFrames(line({ pitch, frames: 1 }))[0]?.divider;
    expect([0, 12, 31].map(divider)).toEqual([31, 19, 0]);
  });

  it('holds its pitch and volume, and lasts as long as it says', () => {
    expect([pitches({}), volumes({})]).toEqual([times(4, 12), times(4, 8)]);
    expect(pitches({ frames: 1 })).toEqual([12]);
  });

  it.each<[string, Partial<SoundLineIr>, number[]]>([
    // 12 - 10i/13: 12, 11.23, 10.46, 9.69, 8.92, 8.15, 7.38, 6.62, 5.85, 5.08, 4.31, 3.54, 2.77, 2
    [
      'the splat',
      { pitch: 12, toPitch: 2, frames: 14 },
      [12, 11, 10, 10, 9, 8, 7, 7, 6, 5, 4, 4, 3, 2],
    ],
    // 18 + 4i/3: 18, 19.33, 20.67, 22
    ['a slide up', { pitch: 18, toPitch: 22, frames: 4 }, [18, 19, 21, 22]],
    ['two frames', { pitch: 3, toPitch: 30, frames: 2 }, [3, 30]],
    // A half goes up, whichever way the slide goes: 1, 0.5, 0 and 0, 0.5, 1 and 5, 3.5, 2.
    ['a half on the way down', { pitch: 1, toPitch: 0, frames: 3 }, [1, 1, 0]],
    ['a half on the way up', { pitch: 0, toPitch: 1, frames: 3 }, [0, 1, 1]],
    ['a half in a longer step', { pitch: 5, toPitch: 2, frames: 3 }, [5, 4, 2]],
    // 1 - i/59 is at least a half while i is 29 or less.
    [
      'one pitch down over 60 frames',
      { pitch: 20, toPitch: 19, frames: 60 },
      [...times(30, 20), ...times(30, 19)],
    ],
    ['the whole range', { pitch: 31, toPitch: 0, frames: 32 }, times(32, 0).map((_, i) => 31 - i)],
  ])('slides: %s', (_, given, want) => {
    expect(pitches(given)).toEqual(want);
  });

  it.each<[string, Partial<SoundLineIr>, number[]]>([
    // 10(14 - i)/14: 10, 9.29, 8.57, 7.86, 7.14, 6.43, 5.71, 5, 4.29, 3.57, 2.86, 2.14, 1.43, 0.71
    ['the splat', { volume: 10, frames: 14 }, [10, 10, 9, 8, 8, 7, 6, 5, 5, 4, 3, 3, 2, 1]],
    // 2(60 - i)/60 is over 1 while i is under 30.
    ['from 2 over 60 frames', { volume: 2, frames: 60 }, [...times(30, 2), ...times(30, 1)]],
    ['faster than a step a frame', { volume: 15, frames: 2 }, [15, 8]],
  ])('fades: %s, and its last frame can still be heard', (_, given, want) => {
    expect(volumes({ ...given, fading: true })).toEqual(want);
  });

  /** The definition of each rounding, in whole numbers, for every line there can be. */
  it('rounds every slide to the nearest, halves up, and every fade up', () => {
    const wrong: string[] = [];
    let seen = 0;
    for (let frames = 2; frames <= 60; frames += 1) {
      const steps = frames - 1;
      for (let from = 0; from < 32; from += 1) {
        for (let to = 0; to < 32; to += 1) {
          pitches({ pitch: from, toPitch: to, frames }).forEach((pitch, i) => {
            const twice = 2 * (from * steps + (to - from) * i);
            seen += 1;
            if (2 * pitch * steps - steps <= twice && twice < 2 * pitch * steps + steps) return;
            wrong.push(`${from} to ${to} for ${frames}, frame ${i}: ${pitch}`);
          });
        }
      }
      for (let volume = 1; volume < 16; volume += 1) {
        volumes({ volume, fading: true, frames }).forEach((heard, i) => {
          const exact = volume * (frames - i);
          if ((heard - 1) * frames < exact && exact <= heard * frames) return;
          wrong.push(`${volume} fading for ${frames}, frame ${i}: ${heard}`);
        });
      }
    }
    expect(wrong).toEqual([]);
    expect(seen).toBe(32 * 32 * (1830 - 1));
  }, 30_000);
});

describe('the tables', () => {
  /** A table's bytes, as the ROM's own source has them. */
  const table = (source: string, label: string) => {
    const rows = source.split('\n').slice(source.split('\n').indexOf(label) + 1);
    const end = rows.findIndex((row) => !row.startsWith('    .byte'));
    return rows.slice(0, end).map((row) => Number.parseInt(row.split('$')[1] ?? '', 16));
  };

  it('hold silence, then every sound in the order written, its last frame marked', () => {
    const { source } = build(game(FIELD));
    const volume = table(source, 'SoundVolume');
    expect(framesOfSound(game(FIELD))).toBe(43);
    expect(volume).toHaveLength(44);
    expect(volume.slice(0, 20)).toEqual([0x80, 6, 6, 0x86, 5, 5, 5, 0x85, ...times(12, 8)]);
    // No mark between the two lines of `miss`, and one on its end.
    expect(volume.flatMap((byte, i) => (byte & 0x80 ? [i] : []))).toEqual([0, 3, 7, 43]);
    expect(table(source, 'SoundControl').slice(0, 9)).toEqual([0, 4, 4, 4, 12, 12, 12, 12, 1]);
    expect(table(source, 'SoundDivider').slice(0, 9)).toEqual([0, 23, 23, 23, 13, 12, 10, 9, 21]);
  });

  it('says where each sound starts, and on which channel', () => {
    expect([...soundStarts(game(LANES))]).toEqual([
      ['hop', { at: 'sound0At', entry: 1 }],
      ['splat', { at: 'sound1At', entry: 5 }],
      ['crossed', { at: 'sound1At', entry: 19 }],
      ['lost', { at: 'sound1At', entry: 39 }],
      ['thud', { at: 'sound0At', entry: 71 }],
    ]);
  });

  /** One byte numbers them all: the last of 240 is entry 240. */
  it('takes a game at the limit of 240 frames', () => {
    const long = edit(
      LANES,
      '  tone pitch 12 volume 6 for 4 frames\n',
      '  tone pitch 12 volume 6 for 60 frames\n'.repeat(2) +
        '  tone pitch 12 volume 6 for 44 frames\n',
    );
    expect(framesOfSound(game(long))).toBe(240);
    const volume = table(build(game(long)).source, 'SoundVolume');
    expect(volume).toHaveLength(241);
    expect(volume[240]).toBe(0x81);
  });
});

// --- cost --------------------------------------------------------------------

/** The zero page a build of `ir` has, from the one allocator. */
function zeroPage(ir: GameIr): ReadonlySet<string> {
  const objects = kernelObjects(layout(ir.scene, ir.sprites), ir.scene);
  return new Set(allocateGameRam(ir, objects, ir.scene.scores.length).slots.keys());
}

/** The cycles of each line of emitted code from the comment `from` to its `lines`th WSYNC. */
function costOf(text: string, from: string, lines = 1): number[] {
  const ir = game(text);
  const source = build(ir).source.split('\n');
  const starts = source.flatMap((row, i) => (row === from ? [i] : []));
  expect(starts, from).toHaveLength(1);
  const code = source.slice(starts[0]);
  const ends = code.flatMap((row, i) => (row.startsWith('    sta WSYNC') ? [i] : []));
  const emitted = code.slice(0, (ends[lines - 1] ?? 0) + 1);
  return fragmentCosts(emitted, { zeroPage: zeroPage(ir) }).fragments.map(({ cycles }) => cycles);
}

/** Predicted in docs/kernel-measurements.md, "Sound", before any of it was written. */
describe('FRAME-2: what sound costs, read from the emitted code', () => {
  it('a channel is one line of 41 cycles', () => {
    const first = '; channel 0: this frame of its sound, or silence';
    expect(costOf(LANES, first, 2)).toEqual([41, 41]);
    expect(costOf(FIELD, first.replace('0', '1'))).toEqual([41]);
  });

  it('`play` is 5 cycles', () => {
    const code = lowerPlay('hop', 'sound0At', 1);
    expect(cycleCost(code, { zeroPage: new Set(['sound0At']) })).toBe(5);
  });

  it('a `hops` rule is a line of 15 cycles, and 20 with a sound on each channel', () => {
    expect(costOf(LANES, '; when frog hops')).toEqual([15]);
    const both = edit(LANES, '  play hop\n', '  play hop\n  play crossed\n');
    expect(costOf(both, '; when frog hops')).toEqual([20]);
  });

  it('a hop is 52, 66 and 56 with both its flags', () => {
    expect(costOf(LANES, '; frog hops with joystick1 within road', 3)).toEqual([52, 66, 56]);
  });

  it('and 49, 58 and 56 with no `reaches` rule, 44, 52 and 50 with neither flag', () => {
    const rule = game(LANES).everyFrame.actions.find((a) => a.kind === 'hop') as HopRule;
    const { crosser } = game(LANES).scene.lanes ?? never('sounds.p1 has no lanes');
    const named = new Set([...Object.values(crosser.state), 'hopMoved']);
    const cost = (moved: string | null) =>
      fragmentCosts(lowerHop(rule, crosser, 10, null, '.h', moved), {
        zeroPage: named,
      }).fragments.map(({ cycles }) => cycles);
    expect([cost('hopMoved'), cost(null)]).toEqual([
      [49, 58, 56],
      [44, 52, 50],
    ]);
  });

  it('a `run out` rule is 25 with two plays', () => {
    const { runOut } = game(LANES);
    if (!runOut) throw new Error('sounds.p1 never ends');
    const plays = [...lowerPlay('lost', 'sound1At', 39), ...lowerPlay('thud', 'sound0At', 71)];
    const names = new Set([runOut.variable, 'gameOver', 'sound0At', 'sound1At']);
    const code = runOutCheck(runOut, '.o', plays);
    expect(fragmentCosts(code, { zeroPage: names }).fragments.map((f) => f.cycles)).toEqual([25]);
  });

  it("a miss, sounds-field's longest rule, is 73", () => {
    expect(costOf(FIELD, '; when puck touches field left')).toEqual([73]);
  });

  it.each([
    ['sounds.p1', LANES, { overscan: 4, lines: 20, spent: 493 }],
    ['sounds-field.p1', FIELD, { overscan: 3, lines: 17, spent: 445 }],
  ])('%s: its lines and cycles, as predicted', (_, text, want) => {
    const { budget, overscanLines } = build(game(text));
    expect({ overscan: overscanLines, lines: budget.lines, spent: budget.spent }).toEqual(want);
  });

  it('a static build spends none of it', () => {
    for (const text of [LANES, FIELD]) {
      const { overscanLines, source } = build(game(text), { static: true });
      expect(overscanLines).toBe(0);
      expect(source).not.toMatch(/AUD|Sound[A-Z]/);
    }
  });

  /** Made in the IR: a pair of objects takes one rule in each order, so no source has so many. */
  it('FRAME-3: counts a line for each channel in the 29 overscan can give, or E705', () => {
    const withRules = (text: string, count: number): GameIr => {
      const ir = game(text);
      const [first = never('no hits rule')] = ir.collisions;
      return { ...ir, collisions: Array.from({ length: count }, () => first) };
    };
    const refusal = (ir: GameIr) => {
      try {
        build(ir);
        return null;
      } catch (error) {
        if (!(error instanceof P1Error)) throw error;
        return error.diagnostics[0];
      }
    };
    // sounds-field: one channel, and no `run out` rule. sounds.p1: two, and one.
    expect(build(withRules(FIELD, 28)).overscanLines).toBe(29);
    expect(build(withRules(LANES, 26)).overscanLines).toBe(29);
    for (const ir of [withRules(FIELD, 29), withRules(LANES, 27)]) {
      const found = refusal(ir);
      expect(found?.code).toBe('E705');
      expect(found?.message).toContain('collision rules and sounds need 30 scanlines');
      expect(found?.hint).toContain('and so does each channel that a sound uses');
    }
  });
});

/** What the count holds is named, and only when it is there. */
describe('LANG-2: E705 in a game with sound, and in one without', () => {
  const refusal = (ir: GameIr) => {
    try {
      build(ir);
      return null;
    } catch (error) {
      if (!(error instanceof P1Error)) throw error;
      const [{ code, message, hint = '' } = never('no diagnostic')] = error.diagnostics;
      return { code, message, hint };
    }
  };

  it('overscan: says nothing of sound in a game with none', () => {
    const ir = game(readSilent('examples/rally/rally.p1'));
    const [first = never('no hits rule')] = ir.collisions;
    const found = refusal({ ...ir, collisions: Array.from({ length: 30 }, () => first) });
    expect(found?.code).toBe('E705');
    expect(found?.message).toContain('collision rules need 30 scanlines');
    expect(found?.hint).not.toMatch(/sound|channel/);
  });

  /** A lanes game of 1-row sprites, whose vertical blank is 6 lines and one for each of `n` lanes. */
  const HOPS = 'when frog hops:\n  play hop\n';
  const SOUND = 'sound hop:\n  tone pitch 12 volume 6 for 4 frames\n\n';
  const road = (n: number, sound: string, hops: string) =>
    `game "Limit"
target ntsc
cartridge 4k

palette road:
  night = $00
  hud = $0E
  grass = $D2

sprite dot 8x1:
  XXXXXXXX

${sound}scene crossing:
  background night

  band hud height 12:
    score p0 at (60, 2) digits 1 start 0 color hud

  lanes road:
    lane goal color grass
${'    lane color night with dot at 0 color hud moving right speed 1\n'.repeat(n)}    lane start color grass
    actor frog uses dot at 76 in start color hud controls joystick1

every frame:
  traffic moves within road
  frog hops with joystick1 within road

${hops}`;

  it('vertical blank: names the `hops` line, and the game fits without it, as it says', () => {
    const found = refusal(game(road(30, SOUND, HOPS)));
    expect(found?.code).toBe('E705');
    expect(found?.message).toContain('vertical blank is only 37');
    expect(found?.hint).toContain(
      'One runs `when frog hops`: taking that rule out, and any sound that only it plays, ' +
        'would give the line back.',
    );
    expect(build(game(road(30, '', ''))).budget.lines).toBe(36);
  });

  it('vertical blank: does not name it in a game with no such rule', () => {
    const found = refusal(game(road(31, '', '')));
    expect(found?.code).toBe('E705');
    expect(found?.hint).not.toMatch(/hops|sound/);
  });
});

describe('the bytes sound keeps', () => {
  const bytes = (text: string) => {
    const ir = game(text);
    return [...zeroPage(ir)].filter((name) => /^(sound|hopMoved)/.test(name));
  };

  it('are one for each channel used and one for `hops`, last in the map', () => {
    expect(bytes(LANES)).toEqual(['sound0At', 'sound1At', 'hopMoved']);
    expect([...zeroPage(game(LANES))].slice(-3)).toEqual(bytes(LANES));
    expect(bytes(FIELD)).toEqual(['sound1At']);
    expect(bytes(read(REFERENCE))).toEqual([]);
  });

  it('a game without sound says nothing of it at all', () => {
    for (const path of [REFERENCE, 'tests/fixtures/p1/lives/frog-lives.p1']) {
      expect(build(game(readSilent(path))).source).not.toMatch(/AUD|sound|hopMoved/i);
    }
  });
});

describe('LANG-1: sounds and plays that do not match, in an IR made by hand', () => {
  const messageOf = (ir: GameIr, still: boolean) => {
    try {
      build(ir, { static: still });
      return null;
    } catch (error) {
      if (!(error instanceof P1Error)) throw error;
      expect(error.diagnostics.map((d) => d.code)).toEqual(['E708']);
      return `${error.diagnostics[0]?.span.line}: ${error.diagnostics[0]?.message}`;
    }
  };
  const ir = game(LANES);
  const at = (text: string) => LANES.split('\n').lastIndexOf(text) + 1;
  const [play = never('no play')] = ir.hops?.plays ?? [];

  it.each<[string, GameIr, string]>([
    [
      'a play of no sound',
      { ...ir, sounds: ir.sounds.filter((s) => s.name !== 'thud') },
      `${at('  play thud')}: "play thud" has no sound to play`,
    ],
    [
      'a sound nothing plays',
      { ...ir, hops: null },
      `${at('sound hop:')}: no rule plays sound "hop"`,
    ],
    [
      'a play in every frame',
      { ...ir, everyFrame: { actions: [...ir.everyFrame.actions, play] } },
      `${at('  play hop')}: "play hop" in "every frame" would never be past its start`,
    ],
    [
      'a hops rule with no hop',
      { ...ir, everyFrame: { actions: ir.everyFrame.actions.filter((a) => a.kind !== 'hop') } },
      `${at('when frog hops:')}: "when frog hops" has no \`hops\` in "every frame" to see`,
    ],
  ])('refuses %s, where it was written, static or not', (_, made, want) => {
    expect([messageOf(made, false), messageOf(made, true)]).toEqual([want, want]);
  });

  it('says which refusals of the checker it stands in for', () => {
    expect(() => build({ ...ir, hops: null })).toThrow(
      expect.objectContaining({
        diagnostics: [
          expect.objectContaining({
            hint:
              'the checker refuses this (E258, E259, E261 or E262), so this game IR was not made ' +
              'by `check`',
          }),
        ],
      }),
    );
  });

  it('refuses more frames than one byte numbers, rather than wrapping', () => {
    const [first = never('no sound')] = ir.sounds;
    const long = { ...first, lines: Array.from({ length: 5 }, () => line({ frames: 60 })) };
    const made = { ...ir, sounds: [long, ...ir.sounds.slice(1)] };
    expect(() => build(made)).toThrow('376 frames of sound, and one byte numbers 255');
  });
});

/** LANG-2: the hint's way out is offered only where it can help, and followed, it does. */
describe('E519 in a game with sound', () => {
  const hintOf = (text: string) => {
    try {
      checkRomSize(game(text));
      return null;
    } catch (error) {
      if (!(error instanceof P1Error)) throw error;
      return [error.diagnostics[0]?.code, error.diagnostics[0]?.hint ?? ''].join(' ');
    }
  };
  const OFFER = 'shorten a sound, which takes 3 bytes a frame';
  /** One more second of `hop`, in a game padded with art nothing draws. */
  const SECOND = '  tone pitch 12 volume 6 for 60 frames\n';
  const padded = (text: string, rows: number) =>
    edit(
      text,
      '\nscene crossing:\n',
      `\n${Array.from({ length: rows }, (_, i) => sprite(`pad${i}`, 96)).join('\n')}\nscene crossing:\n`,
    );

  it('offers to shorten one, and a shorter one fits', () => {
    const long = edit(LANES, 'sound hop:\n', `sound hop:\n${SECOND.repeat(2)}`);
    const rows = Array.from({ length: 40 }, (_, i) => i).find(
      (n) => hintOf(padded(long, n)) !== null,
    );
    if (!rows) throw new Error('no amount of art was too much');
    expect(hintOf(padded(long, rows))).toMatch(/^E519 /);
    expect(hintOf(padded(long, rows))).toContain(OFFER);
    expect(hintOf(padded(LANES, rows))).toBeNull();
  });

  /** Every sound of `text` cut to one line of one frame, which is as short as a sound can be. */
  const shortest = (text: string) =>
    text.replace(/^(sound .*:\n)(?: {2}.*\n)+/gm, '$1  tone pitch 12 volume 6 for 1 frames\n');

  it('LANG-2: is offered only while some sound can be shorter', () => {
    const least = shortest(LANES);
    expect(framesOfSound(game(least))).toBe(game(least).sounds.length);
    expect(hintOf(padded(least, 40))).toMatch(/^E519 /);
    expect(hintOf(padded(least, 40))).not.toContain('sound');
    const one = 'tone pitch 12 volume 6 for 1 frames\n';
    for (const more of [one.replace('1 frames', '2 frames'), `${one}  ${one}`]) {
      const longer = edit(
        least,
        `sound thud channel 0:\n  ${one}`,
        `sound thud channel 0:\n  ${more}`,
      );
      expect(hintOf(padded(longer, 40))).toContain(OFFER);
    }
  });

  it('LANG-2: is not offered to a `--static` build, which has no sound in it', () => {
    const big = game(padded(LANES, 40));
    const refused = (still: boolean) => {
      try {
        build(big, { static: still });
        return null;
      } catch (error) {
        if (!(error instanceof P1Error)) throw error;
        return `${error.diagnostics[0]?.code} ${error.diagnostics[0]?.hint}`;
      }
    };
    expect(refused(false)).toContain(OFFER);
    expect(refused(true)).toMatch(/^E519 /);
    expect(refused(true)).not.toContain('sound');
  });

  it('is not offered to a game with none', () => {
    const quiet = rules(read(REFERENCE), 'every frame:\n  traffic moves within road\n');
    const hint = hintOf(padded(quiet, 40));
    expect(hint).toMatch(/^E519 /);
    expect(hint).not.toContain('sound');
  });
});
