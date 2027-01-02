import { Machine, registerName } from '@player1dsl/emulator';
import { type Diagnostic, P1Error, parse } from '@player1dsl/parser';
import { describe, expect, it } from 'vitest';
import {
  build,
  buildLedger,
  check,
  checkLayout,
  checkRomSize,
  type GameIr,
  layout,
  type PlayRule,
} from '../src/index.ts';
import { edit, read } from './support/lane-scenes.ts';

/**
 * Sound in the game IR, and every refusal (docs/superpowers/specs/2027-01-01-sound-design.md).
 * Each refusal is one edit of a fixture that checks clean, and its list of codes is exact, so a
 * mistake that is reported twice, or drags a second code in, fails too. Each way out a hint
 * offers is then followed, and must check clean (LANG-2).
 */

const LANES = read('tests/fixtures/p1/sounds.p1');
const FIELD = read('tests/fixtures/p1/sounds-field.p1');

/** The same game without a sound in it. */
const silent = (text: string) =>
  text
    .replace(/\nsound \w+[^\n]*:\n(?: {2}[^\n]*\n)+/g, '')
    .replace(/ {2}play \w+\n/g, '')
    .replace(/\nwhen \w+ hops:\n/g, '');
const QUIET = silent(LANES);

/** What `p1 check` runs, the size of the ROM included. */
function checked(text: string): GameIr {
  const game = check(parse(text, 'sound.p1'));
  const ir = layout(game.scene, game.sprites);
  checkLayout(game, ir, buildLedger(ir));
  checkRomSize(game);
  return game;
}

function refusals(run: () => unknown): readonly Diagnostic[] {
  try {
    run();
    return [];
  } catch (error) {
    if (!(error instanceof P1Error)) throw error;
    return error.diagnostics;
  }
}

const clean = (text: string) => expect(refusals(() => checked(text))).toEqual([]);

/** LANG-2: refused with these codes alone, each on the line given, each with its hint. */
function expectRefused(
  text: string,
  ...want: readonly [code: string, line: string, hint: string][]
) {
  const lines = text.split('\n');
  const found = refusals(() => checked(text));
  expect(found.map((d) => [d.code, lines[d.span.line - 1]?.trim(), d.span.file])).toEqual(
    want.map(([code, line]) => [code, line, 'sound.p1']),
  );
  want.forEach(([, , hint], i) => {
    expect(found[i]?.hint).toContain(hint);
  });
  return found;
}

const HOP_LINE = 'tone pitch 12 volume 6 for 4 frames';
const SPLAT_LINE = 'noise pitch 12 to 2 volume 10 fading for 14 frames';
const OVER = 'game over color red until joystick1 fires';
const HOPS_RULE = 'when frog hops:\n  play hop\n\n';
const HOPS = '  frog hops with joystick1 within road\n';
/** The lanes game with its `hop` sound's one line written another way. */
const line = (text: string) => edit(LANES, HOP_LINE, text);
/** One more sound in the lanes game, after `hop`. */
const extra = (head: string, ...lines: string[]) =>
  edit(
    LANES,
    `  ${HOP_LINE}\n`,
    `  ${HOP_LINE}\n\n${head}\n${lines.map((l) => `  ${l}\n`).join('')}`,
  );

describe('sound in the game IR', () => {
  it('records each sound as written, in the order written', () => {
    const { sounds } = checked(LANES);
    expect(sounds.map((s) => [s.name, s.channel, s.lines.length])).toEqual([
      ['hop', 0, 1],
      ['splat', 1, 1],
      ['crossed', 1, 3],
      ['lost', 1, 2],
      ['thud', 0, 1],
    ]);
    const at = (text: string) => ({ file: 'sound.p1', line: LANES.split('\n').indexOf(text) + 1 });
    expect(at('sound splat channel 1:').line).toBeGreaterThan(0);
    expect(sounds[1]).toMatchObject({
      span: at('sound splat channel 1:'),
      lines: [
        {
          kind: 'noise',
          pitch: 12,
          toPitch: 2,
          volume: 10,
          fading: true,
          frames: 14,
          span: at(`  ${SPLAT_LINE}`),
        },
      ],
    });
    expect(sounds[0]?.lines[0]).toMatchObject({ toPitch: null, fading: false });
    expect(sounds[2]?.lines.map((l) => [l.kind, l.pitch, l.fading])).toEqual([
      ['low tone', 14, false],
      ['low tone', 19, false],
      ['low tone', 24, true],
    ]);
  });

  it('keeps a slide to pitch 0, which is not a line without one', () => {
    const { sounds } = checked(line('tone pitch 12 to 0 volume 6 for 4 frames'));
    expect(sounds[0]?.lines[0]).toMatchObject({ pitch: 12, toPitch: 0 });
  });

  /** The two sides each work the frames out for themselves, from nothing but what was written. */
  it('TRUTH-4: gives a line the fields of the contract and no others', () => {
    for (const { lines, ...sound } of checked(LANES).sounds) {
      expect(Object.keys(sound).sort()).toEqual(['channel', 'name', 'span']);
      for (const line of lines) {
        expect(Object.keys(line).sort()).toEqual(
          ['fading', 'frames', 'kind', 'pitch', 'span', 'toPitch', 'volume'].sort(),
        );
      }
    }
  });

  const played = (plays: readonly { kind: string }[] = []) =>
    plays.flatMap((a) => (a.kind === 'play' ? [(a as PlayRule).sound] : []));

  it('LANG-1: records the play in each kind of rule, where it stands among its actions', () => {
    const lanes = checked(LANES);
    expect(lanes.hops).toMatchObject({ actor: 'frog', plays: [{ kind: 'play', sound: 'hop' }] });
    expect(lanes.hops?.span.line).toBe(LANES.split('\n').indexOf('when frog hops:') + 1);
    expect(lanes.collisions[0]?.actions.map((a) => a.kind)).toEqual(['play', 'loseLife', 'return']);
    expect(played(lanes.collisions[0]?.actions)).toEqual(['splat']);
    expect(played(lanes.reaches[0]?.actions)).toEqual(['crossed']);
    expect(played(lanes.runOut?.plays)).toEqual(['lost', 'thud']);
    expect(lanes.runOut).toMatchObject({ color: 0x46, control: 'joystick1' });

    const field = checked(FIELD);
    expect(field.hops).toBeNull();
    expect(field.touches.map((rule) => played(rule.actions))).toEqual([
      ['wall'],
      ['miss'],
      ['miss'],
    ]);
    const last = edit(LANES, '  play splat\n  lives frogs -= 1\n', '  lives frogs -= 1\n');
    const moved = edit(
      last,
      'start\n\nwhen frogs run out',
      'start\n  play splat\n\nwhen frogs run out',
    );
    expect(checked(moved).collisions[0]?.actions.at(-1)).toMatchObject({
      kind: 'play',
      sound: 'splat',
      span: { line: moved.split('\n').indexOf('  play splat') + 1 },
    });
  });

  it('takes a game that uses only channel 1', () => {
    const { sounds } = checked(FIELD);
    expect(sounds.length).toBeGreaterThan(1);
    expect(sounds.filter((s) => s.channel !== 1)).toEqual([]);
  });

  it('gives a sound no state: what plays it is not the language’s', () => {
    const names = (text: string) => checked(text).variables.map((v) => v.name);
    expect(names(LANES)).toEqual(names(QUIET));
  });

  it('leaves a game without sound with none', () => {
    expect(checked(QUIET)).toMatchObject({ sounds: [], hops: null, runOut: { plays: [] } });
    expect(checked(silent(FIELD))).toMatchObject({ sounds: [], hops: null, runOut: null });
  });

  it('takes a sound with the name of a sprite, an actor, the lives or a lane', () => {
    for (const name of ['frog', 'car', 'frogs', 'goal', 'traffic', 'toString']) {
      const text = edit(edit(LANES, 'sound hop:', `sound ${name}:`), 'play hop', `play ${name}`);
      expect(checked(text).hops?.plays[0]?.sound).toBe(name);
    }
  });
});

describe('E254: numbers out of range', () => {
  it.each([
    ['tone pitch 0 volume 1 for 1 frames'],
    ['tone pitch 31 volume 15 for 60 frames'],
    ['tone pitch 0 to 31 volume 2 fading for 2 frames'],
  ])('accepts %s', (text) => clean(line(text)));

  it.each([
    ['tone pitch 32 volume 6 for 4 frames', 'a pitch of 32', '0 to 31', '31'],
    ['tone pitch 12 to 32 volume 6 for 4 frames', 'a pitch of 32', '0 to 31', '31'],
    ['tone pitch 12 volume 0 for 4 frames', 'a volume of 0', '1 to 15', '1'],
    ['tone pitch 12 volume 16 for 4 frames', 'a volume of 16', '1 to 15', '15'],
    ['tone pitch 12 volume 6 for 0 frames', '0 frames', '1 to 60', '1'],
    ['tone pitch 12 volume 6 for 61 frames', '61 frames', '1 to 60', '60'],
    // Past the 240 of a game by itself, which is a second thing to say about one number.
    ['tone pitch 12 volume 6 for 300 frames', '300 frames', '1 to 60', '60'],
  ])('refuses %s', (text, says, hint, instead) => {
    const [found] = expectRefused(line(text), ['E254', text, hint]);
    expect(found?.message).toContain(says);
    const wrong = says.match(/\d+/)?.[0] ?? '';
    clean(line(edit(text, ` ${wrong} `, ` ${instead} `)));
  });

  it('reports each number of a line, and nothing else about it', () => {
    const text = 'tone pitch 40 to 40 volume 99 fading for 0 frames';
    const both: [string, string, string] = ['E254', text, '0 to 31'];
    expectRefused(line(text), both, both, ['E254', text, '1 to 15'], ['E254', text, '1 to 60']);
  });

  it('refuses a channel there is not, and says nothing of what shares it', () => {
    const text = edit(LANES, 'sound thud channel 0:', 'sound thud channel 2:');
    const [found] = expectRefused(text, ['E254', 'sound thud channel 2:', '0 or 1']);
    expect(found?.message).toContain('channel 2');
    // `lost` is on channel 1. Were 2 taken for 1 or for 0, one of these would be E256 as well.
    for (const other of ['0', '1']) {
      const moved = edit(text, 'sound lost channel 1:', `sound lost channel ${other}:`);
      expectRefused(moved, ['E254', 'sound thud channel 2:', '0 or 1']);
    }
  });

  it('takes two lines for a sound longer than a line can be, as the hint says', () => {
    const long = 'tone pitch 12 volume 6 for 61 frames';
    expectRefused(line(long), ['E254', long, 'more lines']);
    clean(line('tone pitch 12 volume 6 for 60 frames\n  tone pitch 12 volume 6 for 1 frames'));
  });
});

describe('E255: `to` and `fading` where they do nothing', () => {
  it.each([
    ['tone pitch 12 to 2 volume 6 for 1 frames', '"to 2"', ' to 2'],
    ['tone pitch 12 volume 6 fading for 1 frames', '"fading"', ' fading'],
  ])('refuses %s, and accepts either way out', (text, says, out) => {
    const [found] = expectRefused(line(text), ['E255', text, '2 frames or more']);
    expect(found?.message).toContain(`${says} does nothing on a line of one frame`);
    clean(line(edit(text, out, '')));
    clean(line(edit(text, '1 frames', '2 frames')));
  });

  it('says it once of both on one line', () => {
    const text = 'tone pitch 12 to 2 volume 6 fading for 1 frames';
    const [found] = expectRefused(line(text), ['E255', text, 'leave them out']);
    expect(found?.message).toContain('"to 2" and "fading" do nothing');
    clean(line('tone pitch 12 volume 6 for 1 frames'));
    clean(line(edit(text, '1 frames', '2 frames')));
  });

  it('refuses a slide to the pitch it starts from', () => {
    const text = 'tone pitch 12 to 12 volume 6 for 4 frames';
    const [found] = expectRefused(line(text), ['E255', text, 'another pitch']);
    expect(found?.message).toContain('"to 12"');
    clean(line(edit(text, ' to 12', '')));
    clean(line(edit(text, 'to 12', 'to 13')));
  });

  it('refuses a fade from volume 1', () => {
    const text = 'tone pitch 12 volume 1 fading for 4 frames';
    const [found] = expectRefused(line(text), ['E255', text, 'a volume of 2 or more']);
    expect(found?.message).toContain('"fading"');
    clean(line(edit(text, ' fading', '')));
    clean(line(edit(text, 'volume 1', 'volume 2')));
  });

  it('says both of a line that does neither', () => {
    const text = 'tone pitch 12 to 12 volume 1 fading for 4 frames';
    expectRefused(line(text), ['E255', text, 'another pitch'], ['E255', text, '2 or more']);
  });

  /** Two frames would not help these: following that hint gave E255 again. */
  it.each([
    'tone pitch 12 to 12 volume 6 for 1 frames',
    'tone pitch 12 volume 1 fading for 1 frames',
  ])('does not offer more frames to %s', (text) => {
    const [found] = expectRefused(line(text), ['E255', text, 'leave it out']);
    expect(found?.hint).not.toContain('frames');
    clean(line(text.replace(/ to 12| fading/, '')));
  });
});

describe('E256: two sounds on one channel in one rule', () => {
  /** `lost` and `thud` start together when the game ends. */
  const same = edit(LANES, 'sound thud channel 0:', 'sound thud channel 1:');

  it('refuses the later, and accepts either way out', () => {
    const [found] = expectRefused(same, ['E256', 'play thud', '"sound thud channel 0:"']);
    expect(found?.message).toContain('"lost"');
    clean(LANES);
    const thud = 'sound thud channel 1:\n  low tone pitch 6 volume 9 fading for 10 frames\n\n';
    clean(edit(edit(same, '  play thud\n', ''), thud, ''));
    expect(found?.hint).toContain('if no other rule plays it');
  });

  it('refuses it on channel 0, and in each kind of rule', () => {
    for (const [play, head] of [
      ['play hop', 'when frog hops:'],
      ['play hop', 'when frog hits traffic:'],
      ['play hop', 'when frog reaches goal:'],
    ] as const) {
      const text = edit(LANES, `${head}\n`, `${head}\n  play thud\n  ${play}\n`);
      const once =
        head === 'when frog hops:' ? text.replace(`  ${play}\n  ${play}\n`, `  ${play}\n`) : text;
      expectRefused(once, ['E256', play, 'remove this one']);
    }
    const wall = edit(FIELD, '  play wall\n', '  play wall\n  play knock\n');
    expectRefused(wall, ['E256', 'play knock', '"sound knock channel 0:"']);
  });

  it('accepts one on each channel', () => {
    clean(edit(LANES, '  play splat\n', '  play splat\n  play hop\n'));
  });

  it('refuses one sound twice, and says to play it once', () => {
    const text = edit(LANES, '  play splat\n', '  play splat\n  play splat\n');
    const [found] = expectRefused(text, ['E256', 'play splat', 'play it once']);
    expect(found?.span.line).toBe(text.split('\n').lastIndexOf('  play splat') + 1);
  });

  /**
   * A hint to use the other channel must leave a game that checks. Here `thud` cannot move to
   * channel 0, where another rule plays it with `hop`, and `lost` can.
   */
  it('offers the other channel only to a sound that can go there', () => {
    const shared = edit(same, `${HOPS_RULE}`, 'when frog hops:\n  play hop\n  play thud\n\n');
    const [found] = expectRefused(shared, ['E256', 'play thud', '"sound lost channel 0:"']);
    expect(found?.hint).not.toContain('sound thud channel');
    clean(edit(shared, 'sound lost channel 1:', 'sound lost channel 0:'));
  });

  it('offers no other channel when a rule has used both', () => {
    const text = edit(LANES, '  play thud\n', '  play thud\n  play hop\n');
    const [found] = expectRefused(text, ['E256', 'play hop', 'remove this one']);
    expect(found?.hint).not.toContain('channel');
    clean(edit(text, '  play thud\n  play hop\n', '  play thud\n'));
  });

  it('guesses no channel for a sound described twice, on one channel and then the other', () => {
    const again = `\nsound thud channel 0:\n  ${HOP_LINE}\n\nscene `;
    const text = edit(same, '\nscene ', again);
    expectRefused(text, ['E260', 'sound thud channel 0:', 'another name']);
  });

  it('offers the other channel to one of three sounds on one, since it holds one', () => {
    const three = edit(same, '  play thud\n', '  play thud\n  play splat\n');
    const found = expectRefused(
      three,
      ['E256', 'play thud', '"sound thud channel 0:"'],
      ['E256', 'play splat', 'remove this one'],
    );
    expect(found[1]?.hint).not.toContain('channel 0');
    const moved = edit(three, 'sound thud channel 1:', 'sound thud channel 0:');
    clean(edit(moved, '  play thud\n  play splat\n', '  play thud\n'));
  });
});

/**
 * LANG-2, for hints that are read together: an author with several E256s takes every channel
 * they offer, and where one offers none, the other way out. What is left must check clean.
 */
describe('E256: every offer in a game, taken at once', () => {
  const offerOf = (d: Diagnostic) => /"sound (\w+) channel ([01]):"/.exec(d.hint ?? '');
  const rechannel = (text: string, name: string, channel: string) =>
    text.replace(new RegExp(`^sound ${name}\\b[^:]*:`, 'm'), `sound ${name} channel ${channel}:`);
  const take = (text: string, found: readonly Diagnostic[]) =>
    found.reduce((now, d) => {
      const [, name, channel] = offerOf(d) ?? [];
      return name && channel ? rechannel(now, name, channel) : now;
    }, text);
  const dropLines = (text: string, lines: readonly number[]) =>
    text
      .split('\n')
      .filter((_, i) => !lines.includes(i + 1))
      .join('\n');
  const codes = (text: string) => refusals(() => check(parse(text, 'sound.p1')));

  /** `splat` is played beside `crossed`, on channel 1, in another rule, so it must stay. */
  const sirens = edit(
    edit(
      edit(LANES, 'sound splat channel 1:', 'sound splat:'),
      '  play splat\n',
      '  play siren\n  play splat\n  play squeal\n',
    ),
    '  play crossed\n',
    '  play crossed\n  play splat\n',
  ).replace('\nscene ', `\nsound siren:\n  ${HOP_LINE}\n\nsound squeal:\n  ${HOP_LINE}\n\nscene `);

  it('offers a move only on the line that it parts', () => {
    const found = expectRefused(
      sirens,
      ['E256', 'play splat', '"sound siren channel 1:"'],
      ['E256', 'play squeal', 'remove this one'],
    );
    expect(found[1]?.hint).not.toContain('channel');
    // With `siren` moved, it is `splat` that `squeal` still cuts off.
    expect(found[1]?.message).toContain('would cut off "splat"');
    const moved = take(sirens, found);
    expectRefused(moved, ['E256', 'play squeal', 'remove this one']);
    clean(edit(edit(moved, '  play squeal\n', ''), `sound squeal:\n  ${HOP_LINE}\n\n`, ''));
  });

  /** Of three on one channel, "one of the two" on each line could leave two of them there. */
  it('leaves nothing refused when every sound it says to remove is removed', () => {
    const text = edit(
      edit(sirens, 'sound siren:', 'sound siren channel 0:'),
      '  play siren\n  play splat\n  play squeal\n',
      '  play splat\n  play siren\n  play squeal\n',
    );
    for (const game of [sirens, text]) {
      const found = codes(game);
      expect(found.map((d) => d.code)).toEqual(['E256', 'E256']);
      for (const d of found) expect(d.hint).toMatch(/^remove this one, and its `sound` too if/);
      const left = codes(
        dropLines(
          game,
          found.map((d) => d.span.line),
        ),
      );
      // What is left is a sound that nothing plays now, and the hint says to remove that too.
      expect(left.map((d) => d.code).filter((code) => code !== 'E259')).toEqual([]);
    }
  });

  it('offers one move again in another rule that it parts as well', () => {
    const text = edit(
      edit(LANES, 'sound thud channel 0:', 'sound thud channel 1:'),
      '  play splat\n',
      '  play splat\n  play thud\n',
    );
    const found = expectRefused(
      text,
      ['E256', 'play thud', '"sound thud channel 0:"'],
      ['E256', 'play thud', '"sound thud channel 0:"'],
    );
    clean(take(text, found));
  });

  /** The same for games nobody thought of: five sounds, and three rules that play some of them. */
  it('leaves nothing refused in 400 games, and no offer harms a game taken alone', () => {
    let seed = 1;
    const random = (n: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % n;
    };
    const names = ['aa', 'bb', 'cc', 'dd', 'ee'];
    let several = 0;
    let none = 0;
    for (let game = 0; game < 400; game += 1) {
      const some = () => {
        const left = [...names];
        return Array.from({ length: 1 + random(4) }, () => left.splice(random(left.length), 1)[0]);
      };
      const plays = () =>
        some()
          .map((name) => `  play ${name}\n`)
          .join('');
      const sounds = names.map((n) => `sound ${n} channel ${random(2)}:\n  ${HOP_LINE}\n\n`);
      const text = edit(
        edit(
          edit(
            edit(QUIET, '\nscene ', `\n${sounds.join('')}scene `),
            'when frog hits traffic:\n',
            `when frog hops:\n${plays()}\nwhen frog hits traffic:\n${plays()}`,
          ),
          'when frog reaches goal:\n',
          `when frog reaches goal:\n${plays()}`,
        ),
        `  ${OVER}\n`,
        `  play aa\n  ${OVER}\n`,
      );
      // A sound this game never plays is another matter (E259).
      const unplayed = (found: readonly Diagnostic[]) => found.filter((d) => d.code !== 'E259');
      const found = unplayed(codes(text));
      expect(new Set(found.map((d) => d.code)).size, text).toBeLessThan(2);
      const offers = found.filter(offerOf);
      if (offers.length > 1) several += 1;
      if (offers.length < found.length) none += 1;

      for (const offer of offers) {
        const left = unplayed(codes(take(text, [offer]))).map((d) => d.span.line);
        expect(left, `${offer.hint}\n${text}`).not.toContain(offer.span.line);
        expect(
          found.map((d) => d.span.line),
          `${offer.hint}\n${text}`,
        ).toEqual(expect.arrayContaining(left));
      }
      // The other way out, on every line.
      const fewer = dropLines(
        text,
        found.map((d) => d.span.line),
      );
      expect(unplayed(codes(fewer)), text).toEqual([]);
      const removed = found.filter((d) => !offerOf(d)).map((d) => d.span.line);
      const all = dropLines(take(text, offers), removed);
      expect(unplayed(codes(all)), text).toEqual([]);
    }
    // The games were ones where it could have gone wrong (TRUTH-5).
    expect(several).toBeGreaterThan(50);
    expect(none).toBeGreaterThan(50);
  });
});

describe('E257: how much sound a game can have', () => {
  const total = checked(LANES)
    .sounds.flatMap((s) => s.lines)
    .reduce((n, l) => n + l.frames, 0);
  /** The lanes game with `frames` frames of sound, in three lines more on `thud`. */
  const lasting = (frames: number) => {
    const more = frames - total;
    const lines = [60, 60, more - 120].map((n) => `  buzz pitch 1 volume 1 for ${n} frames\n`);
    return edit(LANES, 'sound thud channel 0:\n', `sound thud channel 0:\n${lines.join('')}`);
  };

  it('accepts 240 frames and refuses 241, with the count, where they pass it', () => {
    expect(total).toBe(80);
    clean(lasting(240));
    const [found] = expectRefused(lasting(241), ['E257', 'sound thud channel 0:', 'by 1 frame']);
    expect(found?.message).toContain('241 frames');
    expect(found?.message).toContain('240');
    expect(found?.hint).toContain('"thud"');
  });

  it('points at the sound that passes it, and names the longest', () => {
    const text = edit(
      LANES,
      `  ${HOP_LINE}\n`,
      `${`  ${HOP_LINE.replace('4 frames', '60 frames')}\n`.repeat(3)}`,
    );
    const [found] = expectRefused(text, ['E257', 'sound lost channel 1:', 'by 16 frames']);
    expect(found?.message).toContain('256 frames');
    expect(found?.hint).toContain('"hop"');
  });
});

describe('E258, E259 and E260: sounds and the rules that play them', () => {
  it('refuses a play of no sound, and names the sounds there are', () => {
    // `hop` is most likely what was meant, so nothing is said of it.
    const text = edit(LANES, 'play hop\n', 'play hopp\n');
    const [found] = expectRefused(text, ['E258', 'play hopp', 'hop, splat, crossed, lost, thud']);
    expect(found?.message).toContain('"hopp"');
    clean(edit(text, 'play hopp', 'play hop'));
  });

  it('says how to describe one in a game with none', () => {
    const text = edit(QUIET, '  lives frogs -= 1\n', '  play splat\n  lives frogs -= 1\n');
    const [found] = expectRefused(text, ['E258', 'play splat', '"sound splat:"']);
    expect(found?.hint).toContain(HOP_LINE);
    clean(edit(text, '\nscene crossing:\n', `\nsound splat:\n  ${HOP_LINE}\n\nscene crossing:\n`));
  });

  it.each(['frog', 'toString'])('refuses a play of "%s", which is no sound', (name) => {
    const text = edit(LANES, '  play hop\n', `  play hop\n  play ${name}\n`);
    expectRefused(text, ['E258', `play ${name}`, 'the sounds are']);
  });

  it('refuses it in a run out rule too', () => {
    expectRefused(edit(LANES, '  play lost\n', '  play lots\n'), ['E258', 'play lots', 'lost']);
  });

  it('refuses a sound nothing plays, and accepts either way out', () => {
    const text = extra('sound spare channel 1:', HOP_LINE);
    const [found] = expectRefused(text, ['E259', 'sound spare channel 1:', '"play spare"']);
    expect(found?.hint).toContain('remove it');
    clean(edit(text, '  play hop\n', '  play hop\n  play spare\n'));
    clean(edit(text, `sound spare channel 1:\n  ${HOP_LINE}\n\n`, ''));
  });

  it('names every sound that nothing plays', () => {
    const text = extra('sound spare channel 1:', HOP_LINE, '', 'X').replace(
      '  \n  X\n',
      `\nsound other channel 1:\n  ${HOP_LINE}\n`,
    );
    expectRefused(
      text,
      ['E259', 'sound spare channel 1:', '"play spare"'],
      ['E259', 'sound other channel 1:', '"play other"'],
    );
  });

  it('takes the first of two sounds with one name as the one that is meant', () => {
    const text = edit(
      LANES,
      '\nscene ',
      `\nsound spare:\n  ${HOP_LINE}\n\nsound spare channel 1:\n  ${HOP_LINE}\n\nscene `,
    );
    expectRefused(
      text,
      ['E260', 'sound spare channel 1:', 'another name'],
      ['E259', 'sound spare:', '"play spare"'],
    );
  });

  it('refuses two sounds with one name, at the second, and accepts either way out', () => {
    const text = extra('sound hop channel 1:', HOP_LINE);
    const [found] = expectRefused(text, ['E260', 'sound hop channel 1:', 'another name']);
    expect(found?.message).toContain('"hop"');
    const renamed = edit(text, 'sound hop channel 1:', 'sound step channel 1:');
    clean(edit(renamed, '  play hop\n', '  play hop\n  play step\n'));
    clean(edit(text, `sound hop channel 1:\n  ${HOP_LINE}\n\n`, ''));
  });
});

describe('E261: a play in every frame', () => {
  it('refuses it, and does not say as well that nothing plays the sound', () => {
    const text = edit(edit(LANES, HOPS_RULE, ''), 'every frame:\n', 'every frame:\n  play hop\n');
    const [found] = expectRefused(text, ['E261', 'play hop', 'in the `when` rule']);
    expect(found?.message).toContain('never get past its first frame');
    clean(edit(edit(text, '  play hop\n', ''), 'when frog hits', `${HOPS_RULE}when frog hits`));
  });
});

describe('E261: whatever else is true of the play', () => {
  it('refuses it when a `when` rule plays the sound too, and accepts it without', () => {
    const text = edit(LANES, 'every frame:\n', 'every frame:\n  play splat\n');
    const [found] = expectRefused(text, ['E261', 'play splat', 'in the `when` rule']);
    expect(found?.span.line).toBe(text.split('\n').indexOf('every frame:') + 2);
    clean(LANES);
  });

  /** Describing the sound, which is all E258 would say, only brings the author to E261. */
  it('says so of a name that is no sound, and that it is none', () => {
    const text = edit(LANES, 'every frame:\n', 'every frame:\n  play siren\n');
    const [found] = expectRefused(text, ['E261', 'play siren', 'in the `when` rule']);
    expect(found?.hint).toContain('"sound siren:"');
    expect(found?.hint).toContain('the sounds are hop, splat, crossed, lost, thud');
    const moved = edit(
      edit(text, '  play siren\n', ''),
      '  play splat\n',
      '  play splat\n  play siren\n',
    );
    clean(edit(moved, '\nscene ', `\nsound siren:\n  ${HOP_LINE}\n\nscene `));
  });

  it('lists no sounds in a game that has none', () => {
    const text = edit(QUIET, 'every frame:\n', 'every frame:\n  play siren\n');
    const [found] = expectRefused(text, ['E261', 'play siren', '"sound siren:"']);
    expect(found?.hint).not.toContain('the sounds are');
  });
});

describe('E262, E263, E264 and older codes: `when CROSSER hops`', () => {
  it('refuses it when nothing makes the crosser hop, and accepts what the hint adds', () => {
    const text = edit(LANES, HOPS, '');
    const [found] = expectRefused(text, ['E262', 'when frog hops:', HOPS.trim()]);
    expect(found?.hint).toContain('"every frame"');
    clean(edit(text, 'every frame:\n', `every frame:\n${HOPS}`));
  });

  /** `p1 check` accepts a hop in a `when` rule, and `p1 build` never can (E708). */
  it('does not count a hop in a `when` rule, which never builds', () => {
    const text = edit(edit(LANES, HOPS, ''), '  play splat\n', `  play splat\n${HOPS}`);
    expectRefused(text, ['E262', 'when frog hops:', 'every frame']);
  });

  it('says only what is wrong with the hop there is', () => {
    const text = edit(LANES, HOPS, HOPS.replace('frog', 'toad'));
    expectRefused(text, ['E204', 'toad hops with joystick1 within road', '"frog"']);
  });

  it('gives a joystick to a crosser controlled by something else', () => {
    const text = edit(edit(LANES, HOPS, ''), 'controls joystick1', 'controls paddle1');
    expectRefused(text, ['E262', 'when frog hops:', 'hops with joystick1']);
    clean(edit(text, 'every frame:\n', `every frame:\n${HOPS}`));
  });

  it('offers the joystick the crosser is controlled by', () => {
    const text = edit(edit(LANES, HOPS, ''), 'controls joystick1', 'controls joystick2');
    expectRefused(text, ['E262', 'when frog hops:', '"frog hops with joystick2 within road"']);
    clean(edit(text, 'every frame:\n', `every frame:\n${HOPS.replace('joystick1', 'joystick2')}`));
  });

  it('finds the hop wherever it stands in every frame', () => {
    const last = `  score p0 = 1\n  score p0 = 2\n  score p0 = 3\n${HOPS}`;
    clean(edit(LANES, HOPS, last));
  });

  it('refuses a second rule, and accepts one', () => {
    const text = `${LANES}\n${HOPS_RULE.trimEnd()}\n`;
    const [found] = expectRefused(text, ['E263', 'when frog hops:', 'one rule']);
    expect(found?.span.line).toBe(text.split('\n').lastIndexOf('when frog hops:') + 1);
  });

  it.each([
    ['traffic', 'E241'],
    ['toad', 'E204'],
  ])('refuses `when %s hops`, and names the crosser', (name, code) => {
    const text = edit(LANES, 'when frog hops:', `when ${name} hops:`);
    const [found] = expectRefused(text, [code, `when ${name} hops:`, '"frog"']);
    if (code === 'E241') expect(found?.message).toBe('"traffic hops": only the crosser hops');
  });

  it('refuses it about the lives, and says what the rule about them is', () => {
    const text = edit(LANES, 'when frog hops:', 'when frogs hops:');
    expectRefused(text, ['E204', 'when frogs hops:', 'when frogs run out:']);
  });

  it('refuses it in a game with no lanes', () => {
    const text = `${FIELD}\nwhen puck hops:\n  play knock\n`;
    const [found] = expectRefused(text, ['E239', 'when puck hops:', 'lanes block']);
    expect(found?.message).toContain('"puck hops" is a lanes form');
  });

  it.each([
    ['score p0 += 1', 'when frog reaches LANE:'],
    ['score p0 = 0', 'when frog reaches LANE:'],
    ['frog returns to start', 'when frog reaches LANE:'],
    ['lives frogs -= 1', 'when frog reaches LANE:'],
    ['traffic moves within road', 'every frame'],
    ['frog hops with joystick1 within road', 'every frame'],
  ])('refuses `%s` in it', (statement, hint) => {
    const text = edit(LANES, HOPS_RULE, `when frog hops:\n  play hop\n  ${statement}\n\n`);
    const [found] = expectRefused(text, ['E264', statement, hint]);
    expect(found?.span.line).toBe(text.split('\n').indexOf('when frog hops:') + 3);
  });

  it('accepts what it refuses in the rule it names', () => {
    clean(edit(LANES, '  play crossed\n', '  play crossed\n  score p0 += 1\n'));
  });

  /** LANG-2: each of these was sent to a rule that refuses it as well. */
  it.each([
    ['frog.x = 4', '"frog returns to start"', 'play crossed', 'frog returns to start'],
    [
      'frog moves with joystick1 speed 1 within road',
      '"frog hops with joystick1 within road"',
      '',
      '',
    ],
    ['lives frogs -= 2', '"lives frogs -= 1"', 'play splat', 'lives frogs -= 1'],
    ['lives frogs += 1', '"lives frogs -= 1"', 'play splat', 'lives frogs -= 1'],
    ['score p9 += 1', 'no state named', '', ''],
  ])('says what works instead of `%s`, which no rule takes', (statement, says, beside, works) => {
    const text = edit(LANES, HOPS_RULE, `when frog hops:\n  play hop\n  ${statement}\n\n`);
    const [found] = expectRefused(text, ['E264', statement, says]);
    expect(found?.hint).not.toContain('What a hop into a lane does');
    // It is an answer to setting where the crosser is, and to nothing else.
    expect(found?.hint?.includes('"frog returns to start"')).toBe(statement === 'frog.x = 4');
    // Where the older rules send it, it is refused: that is why it is not sent there.
    const elsewhere = edit(LANES, '  play crossed\n', `  play crossed\n  ${statement}\n`);
    expect(refusals(() => checked(elsewhere)).length).toBeGreaterThan(0);
    if (works) {
      const without = LANES.replace(
        new RegExp(`(  ${beside}\\n(?:  .*\\n)*?)  ${works}(\\n|$)`),
        '$1',
      );
      expect(without).not.toBe(LANES);
      clean(without.replace(`  ${beside}\n`, `  ${beside}\n  ${works}\n`));
    }
  });

  it('does not say as well that nothing takes a life, when the only one is taken there', () => {
    const none = edit(LANES, '  lives frogs -= 1\n', '');
    const text = edit(none, '  play hop\n', '  play hop\n  lives frogs -= 1\n');
    expectRefused(text, ['E264', 'lives frogs -= 1', 'reaches']);
  });

  it('leaves a game over in it to E249, which says where one goes', () => {
    const text = edit(LANES, '  play hop\n', `  play hop\n  ${OVER.replace('red', 'blue')}\n`);
    expectRefused(text, ['E249', OVER.replace('red', 'blue'), 'run out:']);
  });
});

describe('E249: sound in a run out rule', () => {
  it('refuses a play after the game over, and accepts it before', () => {
    const text = edit(LANES, `  play thud\n  ${OVER}\n`, `  ${OVER}\n  play thud\n`);
    const [found] = expectRefused(text, ['E249', 'play thud', 'above the `game over`']);
    expect(found?.message).toContain('after the game over');
  });

  /** It is never played, so it cuts nothing off: one line has one thing wrong with it. */
  it('counts no channel for a play after the game over', () => {
    const text = edit(LANES, `  ${OVER}\n`, `  ${OVER}\n  play splat\n`);
    const lines = text.split('\n');
    const found = refusals(() => checked(text));
    expect(found.map((d) => [d.code, d.span.line])).toEqual([
      ['E249', lines.indexOf(`  ${OVER}`) + 2],
    ]);
  });

  /** LANG-1: until this was asked, it checked clean and ended the game in black. */
  it('refuses a rule that plays and never ends the game, at the rule', () => {
    const text = edit(LANES, `  ${OVER}\n`, '');
    const [found] = expectRefused(text, ['E249', 'when frogs run out:', 'game over color C until']);
    expect(found?.message).toContain('never ends the game');
    clean(edit(text, '  play thud\n', `  play thud\n  ${OVER}\n`));
  });

  it('says of anything else that only sounds may come before the end', () => {
    const text = edit(LANES, '  play thud\n', '  play thud\n  score p0 += 1\n');
    const [found] = expectRefused(text, ['E249', 'score p0 += 1', 'any `play NAME` first']);
    expect(found?.message).toContain('only play sounds');
    expect(found?.message).not.toContain('nothing besides');
  });

  it('does not say a game over goes in the rule alone', () => {
    const over = OVER.replace('red', 'blue');
    const text = edit(LANES, '  play splat\n', `  play splat\n  ${over}\n`);
    const [found] = expectRefused(text, ['E249', over, 'run out:']);
    expect(found?.hint).not.toContain('alone');
  });
});

/** Every write of a sound register in 20 frames, after the reset, which clears them all. */
function soundWrites(rom: Uint8Array): number {
  const machine = new Machine(rom);
  machine.runFrame();
  return Array.from({ length: 20 }, () => machine.runFrame({ trace: true }))
    .flatMap((frame) => frame.writes ?? [])
    .filter(({ register }) => registerName(register).startsWith('AUD')).length;
}

/**
 * Whether a channel is ever louder than 0 in 300 frames, with both sticks up for every other ten:
 * the frog hops, and the puck is missed. The writes alone do not say, as a silent channel makes them too.
 */
function isHeard(rom: Uint8Array): boolean {
  const machine = new Machine(rom);
  machine.runFrame();
  const sticks = (i: number) => (i % 20 < 10 ? 0xff : 0xee);
  return Array.from({ length: 300 }, (_, i) => machine.runFrame({ trace: true, swcha: sticks(i) }))
    .flatMap((frame) => frame.writes ?? [])
    .some(({ register, value }) => /^AUDV/.test(registerName(register)) && (value & 0x0f) > 0);
}

describe('sound is built, and E708 if its forms do not match', () => {
  const builds = (text: string, still: boolean) =>
    refusals(() => build(checked(text), { static: still }));

  it.each([
    // Both channels' three registers a frame, and one channel's.
    ['sounds.p1', LANES, 6],
    ['sounds-field.p1', FIELD, 3],
  ])('builds %s full and --static, and only the full build plays', (_, text, each) => {
    for (const still of [false, true]) {
      expect(builds(text, still)).toEqual([]);
      const { rom } = build(checked(text), { static: still });
      expect(rom).toHaveLength(4096);
      expect(soundWrites(rom)).toBe(still ? 0 : 20 * each);
      expect(isHeard(rom)).toBe(!still);
    }
  });

  it.each([
    ['sounds.p1', LANES],
    ['sounds-field.p1', FIELD],
  ])('builds %s with its sounds taken out', (_, text) => {
    const quiet = silent(text);
    expect(quiet).not.toMatch(/^sound |^ +play |hops:/m);
    expect(builds(quiet, false)).toEqual([]);
    expect(builds(quiet, true)).toEqual([]);
  });

  /** LANG-1, in an IR made by hand: each form alone is refused, where it was written. */
  it('refuses each form without the others, and a game with none of them builds', () => {
    const quiet = { ...checked(LANES), sounds: [], hops: null };
    const without = (actions: GameIr['everyFrame']['actions']) =>
      actions.filter((a) => a.kind !== 'play');
    const base: GameIr = {
      ...quiet,
      collisions: quiet.collisions.map((r) => ({ ...r, actions: without(r.actions) })),
      reaches: quiet.reaches.map((r) => ({ ...r, actions: without(r.actions) })),
      runOut: quiet.runOut && { ...quiet.runOut, plays: [] },
    };
    expect(refusals(() => build(base))).toEqual([]);
    const game = checked(LANES);
    const field = checked(FIELD);
    const { cartridgeSpan: span } = game;
    const play: PlayRule = { kind: 'play', sound: 'hop', span };
    const alone: GameIr[] = [
      { ...base, sounds: game.sounds },
      { ...base, hops: game.hops },
      { ...base, runOut: game.runOut },
      { ...base, collisions: game.collisions },
      { ...base, reaches: game.reaches },
      { ...base, everyFrame: { actions: [...base.everyFrame.actions, play] } },
      { ...field, sounds: [], collisions: [] },
    ];
    for (const ir of alone) {
      for (const still of [false, true]) {
        const found = refusals(() => build(ir, { static: still }));
        expect(found.map((d) => [d.code, d.span.file])).toEqual([['E708', 'sound.p1']]);
      }
    }
  });
});

/**
 * LANG-6: the words sound adds were ordinary names before it. The ROM holds no names, so a game
 * that renames something to one of them must build to the bytes it has under the old name.
 */
describe('LANG-6: the new words are still names', () => {
  const WORDS = [
    'sound',
    'play',
    'tone',
    'low',
    'buzz',
    'noise',
    'engine',
    'channel',
    'pitch',
    'volume',
    'fading',
    'frames',
    'hops',
  ];
  const rename = (text: string, from: string, to: string) => {
    const renamed = text.replace(new RegExp(`\\b${from}\\b`, 'g'), to);
    expect(renamed).not.toBe(text);
    return renamed;
  };
  const rom = (text: string) => build(check(parse(text, 'names.p1'))).rom;
  const bare = (text: string) => silent(text).replace(/^\s*#.*\n/gm, '');
  const [PLAIN, LIVES] = [bare(FIELD), bare(LANES)];

  it.each(WORDS)('an actor, a sprite, a score and a band named "%s"', (word) => {
    for (const name of ['puck', 'paddle', 'p0', 'field', 'white']) {
      // `score hops += 1` has read as a hop, and been refused, since there were lanes.
      if (word === 'hops' && name === 'p0') continue;
      const renamed = rename(PLAIN, name, word);
      expect(rom(renamed), name).toEqual(rom(PLAIN));
    }
  });

  it.each(WORDS)('a crosser, traffic art, lives, a lane and a lanes block named "%s"', (word) => {
    for (const name of ['frog', 'car', 'frogs', 'goal', 'road', 'asphalt']) {
      const renamed = rename(LIVES, name, word);
      expect(rom(renamed), name).toEqual(rom(LIVES));
    }
  });
});
