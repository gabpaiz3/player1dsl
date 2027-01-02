import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { type Diagnostic, format, P1Error, parse, type SoundDecl } from '../src/index.ts';

/**
 * `sound`, `play` and `when NAME hops:`: what parses, what is refused, and what `p1 fmt`
 * writes back (docs/superpowers/specs/2027-01-01-sound-design.md). Numbers out of range and
 * names that mean nothing are the checker's (`sound-check.test.ts`).
 */

const FIXTURES = ['sounds', 'sounds-field'].map((name) => `tests/fixtures/p1/${name}.p1`);
const round = (src: string) => format(parse(src, 't.p1'));

const HEAD = 'game "T"\ntarget ntsc\ncartridge 4k\n';
const HOP = 'tone pitch 12 volume 6 for 4 frames';
const sound = (...lines: string[]) =>
  `${HEAD}\nsound hop:\n${lines.map((l) => `  ${l}\n`).join('')}`;
const rule = (...lines: string[]) =>
  `${HEAD}\nwhen a hits b:\n${lines.map((l) => `  ${l}\n`).join('')}`;

/** Every diagnostic a source raises in the parser; [] when it parses. */
function refusals(src: string): readonly Diagnostic[] {
  try {
    parse(src, 't.p1');
    return [];
  } catch (error) {
    if (!(error instanceof P1Error)) throw error;
    return error.diagnostics;
  }
}

/** LANG-2: exactly one refusal, on the line that holds `line`, with a hint holding `hint`. */
function refused(src: string, code: string, line: string, hint: string): Diagnostic {
  const at = src.split('\n').findIndex((l) => l.trim() === line) + 1;
  expect(at, `"${line}" is a line of the source`).toBeGreaterThan(0);
  const found = refusals(src);
  expect(found.map((d) => `${d.code}@${d.span.line}`)).toEqual([`${code}@${at}`]);
  expect(found[0]?.hint).toContain(hint);
  return found[0] as Diagnostic;
}

const SOUND_HINT = '`sound NAME [channel 0 or 1]:`';
const LINE_HINT = '`KIND pitch P [to Q] volume V [fading] for N frames`';
const PLAY_HINT = '`play NAME`';
const HOPS_HINT = '`when NAME hops:`';

const decl = (src: string) => parse(src, 't.p1').decls.find((d) => d.kind === 'sound') as SoundDecl;

describe('parsing a sound', () => {
  it('reads a line of each kind, in the order written', () => {
    const kinds = ['tone', 'low tone', 'buzz', 'noise', 'engine'];
    const found = decl(sound(...kinds.map((kind) => `${kind} pitch 1 volume 2 for 3 frames`)));
    expect(found.lines.map((line) => line.kind)).toEqual(kinds);
    expect(found.lines.map((line) => line.span.line)).toEqual([6, 7, 8, 9, 10]);
  });

  it('reads a plain line, with no slide and no fade', () => {
    const found = decl(sound(HOP));
    expect(found).toMatchObject({ name: 'hop', channel: null });
    expect(found.lines).toHaveLength(1);
    expect(found.lines[0]).toMatchObject({
      kind: 'tone',
      pitch: 12,
      toPitch: null,
      volume: 6,
      fading: false,
      frames: 4,
    });
  });

  it('reads a slide and a fade, each without the other and together', () => {
    const found = decl(
      sound(
        'noise pitch 12 to 2 volume 10 for 14 frames',
        'noise pitch 12 volume 10 fading for 14 frames',
        'noise pitch 12 to 0 volume 10 fading for 14 frames',
      ),
    );
    expect(found.lines.map((l) => [l.toPitch, l.fading])).toEqual([
      [2, false],
      [null, true],
      [0, true],
    ]);
  });

  it.each([
    ['', null],
    [' channel 0', 0],
    [' channel 1', 1],
    [' channel 2', 2], // the checker's to refuse, so p1 fmt can still be run
  ])('reads "sound hop%s:"', (channel, want) => {
    expect(decl(sound(HOP).replace('hop:', `hop${channel}:`)).channel).toBe(want);
  });

  it.each([
    ['no name', 'sound:'],
    ['no name before its channel', 'sound channel 1:'],
    ['no colon', 'sound hop'],
    ['a channel with no number', 'sound hop channel:'],
    ['a channel spelled as a name', 'sound hop channel one:'],
    ['a second channel', 'sound hop channel 0 channel 1:'],
    ['a line beside its name', 'sound hop: tone pitch 12 volume 6 for 4 frames'],
  ])('LANG-2: refuses a sound with %s once, and not its lines after it (E140)', (_, line) => {
    refused(sound(HOP, HOP).replace('sound hop:', line), 'E140', line, SOUND_HINT);
  });

  it.each([
    ['at the end of the file', ''],
    ['before a rule', '\nevery frame:\n  a moves by velocity within f\n'],
    ['with only a comment in it', '  # nothing yet\n'],
  ])('LANG-2: refuses a sound with no lines, %s, at the sound (E140)', (_, after) => {
    refused(`${HEAD}\nsound hop:\n${after}`, 'E140', 'sound hop:', LINE_HINT);
  });

  it.each([
    ['no pitch', 'tone volume 6 for 4 frames', 'expected "pitch"'],
    ['no volume', 'tone pitch 12 for 4 frames', 'expected "volume"'],
    ['no length', 'tone pitch 12 volume 6', 'expected "for"'],
    ['a length in nothing', 'tone pitch 12 volume 6 for 4', 'expected "frames"'],
    ['one frame', 'tone pitch 12 volume 6 for 1 frame', 'expected "frames", found "frame"'],
    ['a slide to nowhere', 'tone pitch 12 to volume 6 for 4 frames', 'found "volume"'],
    ['a pitch below 0', 'tone pitch -1 volume 6 for 4 frames', 'found "-"'],
    ['a pitch between two', 'tone pitch 1.5 volume 6 for 4 frames', 'found "."'],
    ['a pitch of no digits', 'tone pitch $ volume 6 for 4 frames', 'found "$"'],
    ['its volume first', 'tone volume 6 pitch 12 for 4 frames', 'expected "pitch"'],
    ['fading before its volume', 'tone pitch 12 fading volume 6 for 4 frames', 'found "fading"'],
    ['to after its volume', 'tone pitch 12 volume 6 to 4 for 4 frames', 'found "to"'],
    ['fading last', 'tone pitch 12 volume 6 for 4 frames fading', 'found "fading"'],
    ['two volumes', 'tone pitch 12 volume 6 volume 7 for 4 frames', 'expected "for"'],
    ['a loop', 'tone pitch 12 volume 6 for 4 frames loop', 'found "loop"'],
    ['"low" alone', 'low pitch 12 volume 6 for 4 frames', 'expected "tone", found "pitch"'],
  ])('LANG-2: refuses a line with %s (E140)', (_, line, says) => {
    expect(refused(sound(line), 'E140', line, LINE_HINT).message).toContain(says);
  });

  it.each(['beep', 'toString', 'pitch'])('LANG-2: refuses the kind "%s" (E141)', (kind) => {
    const line = `${kind} pitch 12 volume 6 for 4 frames`;
    const found = refused(sound(line), 'E141', line, 'tone, low tone, buzz, noise or engine');
    expect(found.message).toContain(`"${kind}"`);
  });

  /** The lexer calls it a block, and the line in it is a good one. */
  it('LANG-2: says it is the indentation of a line too far in, once, and reads on', () => {
    const far = sound(HOP, `  ${HOP.replace('12', '13')}`, `  ${HOP}`, 'beep', HOP);
    const src = `${far}\nevery frame:\n  a moves by velocity within f\n`;
    const found = refusals(src);
    expect(found.map((d) => `${d.code}@${d.span.line}`)).toEqual(['E140@7', 'E141@9']);
    expect(found[0]?.message).toContain('indented further');
    expect(found[0]?.hint).toContain('same column');
    expect(refusals(sound(HOP, HOP.replace('12', '13'), HOP))).toEqual([]);
  });

  /** Each was read as a declaration once the line above it had failed. */
  it('reports each bad line of a sound, and none of the good ones', () => {
    const src = sound('tone', HOP, 'beep pitch 1 volume 1 for 2 frames', HOP);
    const after = `${src}\nsound other:\n  ${HOP}\n\nsound last:\n`;
    expect(refusals(after).map((d) => `${d.code}@${d.span.line}`)).toEqual([
      'E140@6',
      'E141@8',
      'E140@14',
    ]);
  });

  it.each([
    ['in a scene', `${HEAD}\nscene s:\n  background b\n  LINE\n`, 'E106'],
    ['in a band', `${HEAD}\nscene s:\n  background b\n\n  band hud:\n    LINE\n`, 'E107'],
    ['in a lanes block', `${HEAD}\nscene s:\n  background b\n\n  lanes road:\n    LINE\n`, 'E137'],
  ])('LANG-2: says where a sound goes when it is written %s', (_, src, code) => {
    refused(src.replace('LINE', 'sound hop:'), code, 'sound hop:', 'beside the sprites');
  });

  it("reads the SPEC's own sounds", () => {
    const spec = readFileSync('docs/SPEC.md', 'utf8');
    const blocks = [...spec.matchAll(/```p1\n([\s\S]*?)```/g)].map((m) => m[1] ?? '');
    const sounds = blocks.filter((block) => /^sound /m.test(block));
    expect(sounds.length).toBeGreaterThan(0); // testing.md 3
    for (const block of sounds) expect(refusals(block)).toEqual([]);
  });
});

describe('parsing a play', () => {
  const statement = (line: string) => {
    const found = parse(rule(line), 't.p1').decls.at(-1);
    return found?.kind === 'whenHits' ? found.body[0] : undefined;
  };

  it('reads `play hop` in every kind of rule', () => {
    for (const head of [
      'every frame:',
      'when a hits b:',
      'when a touches b top:',
      'when a reaches b:',
      'when a hops:',
      'when a run out:',
    ]) {
      const found = parse(`${HEAD}\n${head}\n  play hop\n`, 't.p1').decls.at(-1);
      expect(found && 'body' in found ? found.body : head).toMatchObject([
        { kind: 'play', sound: 'hop', span: { line: 6 } },
      ]);
    }
  });

  it.each(['moves', 'hops', 'returns', 'play', 'sound', 'tone', 'channel'])(
    'plays a sound named "%s", whatever else the word means',
    (name) => {
      expect(statement(`play ${name}`)).toMatchObject({ kind: 'play', sound: name });
      expect(decl(`${HEAD}\nsound ${name} channel 1:\n  ${HOP}\n`)).toMatchObject({
        name,
        channel: 1,
      });
    },
  );

  /** LANG-6: each of these is about something named "play", and parsed before sound did. */
  it.each([
    ['play moves with joystick1 speed 1 within field', 'move'],
    ['play moves by velocity within field', 'move'],
    ['play moves within field', 'move'],
    ['play moves vertically with joystick1 speed 1 within field', 'move'],
    ['play moves horizontally by velocity within field', 'move'],
    ['play hops with joystick1 within road', 'hop'],
    ['play returns to start', 'return'],
    ['play.vx = -play.vx', 'assign'],
    ['play_score += 1', 'addAssign'],
    ['play = 1', 'assign'],
    ['play += 1', 'addAssign'],
    ['play x = 1', 'assign'],
    ['play x += 1', 'addAssign'],
    ['play x -= 1', 'loseLife'],
  ])('LANG-6: still reads `%s` as it did', (line, kind) => {
    expect(statement(line)?.kind).toBe(kind);
    expect(round(rule(line))).toBe(rule(line));
  });

  it.each([
    ['nothing', 'play'],
    ['a number', 'play 4'],
    ['a string', 'play "hop"'],
    ['two sounds', 'play hop splat'],
    ['two sounds and a comma', 'play hop, splat'],
    ['a channel', 'play hop channel 1'],
    ['a sum', 'play hop + 1'],
    ['a difference', 'play hop - 1'],
    ['a name with a hyphen', 'play hop-up'],
    ['a sound twice over', 'play hops twice'],
    ['a sound named like a verb, and a channel', 'play moves channel 1'],
  ])('LANG-2: refuses a play of %s (E140)', (_, line) => {
    refused(rule(line), 'E140', line, PLAY_HINT);
  });

  it('LANG-2: says where a play goes when it is written outside every rule', () => {
    refused(`${HEAD}\nplay hop\n`, 'E100', 'play hop', 'in a `when` rule');
  });

  it('LANG-2: says `play` to an author who writes `sound hop` in a rule', () => {
    refused(rule('sound hop'), 'E140', 'sound hop', '`play hop`');
  });

  it('LANG-2: says where a sound goes when one is described in a rule, and not its lines', () => {
    const src = `${rule('sound hop:', `  ${HOP}`, `  ${HOP}`, 'score p0 += 1')}\nevery frame:\n  a moves by velocity within f\n`;
    refused(src, 'E140', 'sound hop:', 'beside the sprites');
    refused(rule('sound hop channel 1:', `  ${HOP}`), 'E140', 'sound hop channel 1:', '`play hop`');
    refused(rule('sound:'), 'E140', 'sound:', 'beside the sprites');
    // A block in its block ends before the sound's does, and the rule goes on after both.
    const deep = rule('sound hop:', `  ${HOP}`, `    ${HOP}`, `  ${HOP}`, 'score p0 += 1');
    refused(
      `${deep}\nevery frame:\n  a moves by velocity within f\n`,
      'E140',
      'sound hop:',
      'rule',
    );
  });
});

describe('parsing a rule about hops', () => {
  it('reads the rule', () => {
    const found = parse(`${HEAD}\nwhen frog hops:\n  play hop\n`, 't.p1').decls.at(-1);
    expect(found).toMatchObject({ kind: 'whenHops', actor: 'frog', span: { line: 5 } });
  });

  it('LANG-6: leaves the older rules about something named "hops"', () => {
    const kinds = ['hits b:', 'touches b top:', 'reaches b:', 'run out:', 'hops:'].map(
      (rest) => parse(`${HEAD}\nwhen hops ${rest}\n  play hop\n`, 't.p1').decls.at(-1)?.kind,
    );
    expect(kinds).toEqual(['whenHits', 'whenTouches', 'whenReaches', 'whenRunOut', 'whenHops']);
  });

  it.each([
    ['no name', 'when hops:'],
    ['no colon', 'when frog hops'],
    ['a lane', 'when frog hops to goal:'],
    ['a joystick', 'when frog hops with joystick1:'],
    ['its play on the same line', 'when frog hops: play hop'],
  ])('LANG-2: refuses one with %s (E140)', (_, line) => {
    refused(`${HEAD}\n${line}\n`, 'E140', line, HOPS_HINT);
  });

  it.each([
    ['at the end of the file', ''],
    ['before another rule', '\nevery frame:\n  a moves by velocity within f\n'],
  ])('LANG-2: refuses one with nothing in it, %s, at the rule (E140)', (_, after) => {
    refused(`${HEAD}\nwhen frog hops:\n${after}`, 'E140', 'when frog hops:', PLAY_HINT);
  });
});

describe('formatting sound', () => {
  it.each(FIXTURES)('LANG-3: reproduces %s byte for byte', (path) => {
    const text = readFileSync(path, 'utf8');
    expect(text).toMatch(/\nsound \w+ channel 1:\n/); // the file is the one meant (testing.md 3)
    expect(text).toMatch(/\n {2}play \w+\n/);
    expect(round(text)).toBe(text);
  });

  it('LANG-3: keeps a comment above every new form, and is stable', () => {
    const src = [
      HEAD,
      '# a short blip',
      'sound hop:',
      '  # the whole of it',
      '  # in one line',
      `  ${HOP}`,
      '',
      '# across the road',
      'sound crossed channel 1:',
      '  low tone pitch 14 volume 8 for 5 frames',
      '  # up',
      '  low tone pitch 14 to 24 volume 8 fading for 10 frames',
      '',
      '# off it goes',
      'when frog hops:',
      '  # quietly',
      '  play hop',
      '',
      '# after everything',
      '',
    ].join('\n');
    expect(round(src)).toBe(src);
    expect(round(round(src))).toBe(round(src));
  });

  it('tidies a ragged one once, and leaves the numbers in decimal', () => {
    const src = sound('low   tone  pitch $0C to  2 volume 06 fading   for 4 frames');
    const once = round(src.replace('hop:', 'hop  channel $01 :'));
    expect(once).toBe(
      sound('low tone pitch 12 to 2 volume 6 fading for 4 frames').replace(
        'hop:',
        'hop channel 1:',
      ),
    );
    expect(round(once)).toBe(once);
  });

  it('LANG-3: writes back a slide to pitch 0', () => {
    const src = sound('tone pitch 12 to 0 volume 6 for 4 frames');
    expect(round(src)).toBe(src);
  });

  it('puts in no channel that was not written, and takes out none that was', () => {
    for (const head of ['sound hop:', 'sound hop channel 0:', 'sound hop channel 1:']) {
      const src = sound(HOP).replace('sound hop:', head);
      expect(round(src)).toBe(src);
    }
  });

  // `p1 fmt` runs before the checker, so a form it will refuse must come back as written.
  it('LANG-3: writes back the forms the checker refuses, without moving or joining them', () => {
    const src = [
      HEAD,
      'sound hop channel 2:',
      '  tone pitch 32 to 99 volume 0 fading for 1 frames',
      '  tone pitch 12 to 12 volume 16 for 0 frames',
      '',
      'sound hop:',
      `  ${HOP}`,
      '',
      'every frame:',
      '  play hop',
      '',
      'when frog hops:',
      '  score p0 += 1',
      '  play nothing',
      '  play hop',
      '',
      'when frog hops:',
      '  play hop',
      '',
      'when frogs run out:',
      '  play hop',
      '  game over color red until joystick1 fires',
      '  play hop',
      '',
    ].join('\n');
    expect(round(src)).toBe(src);
  });
});
