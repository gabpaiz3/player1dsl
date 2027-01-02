import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { type Diagnostic, format, P1Error, parse } from '../src/index.ts';

/**
 * Lives, `run out` and `game over`: what parses, what is refused, and what `p1 fmt`
 * writes back (docs/superpowers/specs/2026-12-31-lives-and-game-over-design.md).
 */

const FIXTURES = ['frog-lives', 'frog-lives-digit', 'rally-lives'].map(
  (name) => `tests/fixtures/p1/lives/${name}.p1`,
);
const round = (src: string) => format(parse(src, 't.p1'));

const HEAD = 'game "T"\ntarget ntsc\ncartridge 4k\n';
const band = (item: string) =>
  `${HEAD}\nscene s:\n  background b\n\n  band hud height 12:\n    ${item}\n`;
const rule = (body: string) => `${HEAD}\nwhen frogs run out:\n  ${body}\n`;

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

const LIVES_HINT = 'lives NAME at (X, Y) start N [icon SPRITE] color C';
const OVER_HINT = 'game over color C until joystickN fires';

describe('parsing lives', () => {
  const item = (src: string) => {
    const scene = parse(band(src), 't.p1').decls.find((d) => d.kind === 'scene');
    return scene?.kind === 'scene' ? scene.bands[0]?.items[0] : undefined;
  };

  it('reads a counter drawn as icons', () => {
    expect(item('lives frogs at (92, 2) start 3 icon frog color green')).toMatchObject({
      kind: 'lives',
      name: 'frogs',
      x: 92,
      y: 2,
      start: 3,
      icon: 'frog',
      color: 'green',
    });
  });

  it('reads a counter drawn as a digit, with no icon', () => {
    expect(item('lives tries at (92, 2) start 5 color hud')).toMatchObject({
      kind: 'lives',
      start: 5,
      icon: null,
    });
  });

  it.each([
    ['no start', 'lives frogs at (92, 2) color green', 'needs a start'],
    ['no color', 'lives frogs at (92, 2) start 3', 'needs a color'],
    ['no name', 'lives at (92, 2) start 3 color green', 'expected "at"'],
    ['no at', 'lives frogs (92, 2) start 3 color green', 'expected "at"'],
    ['no parentheses', 'lives frogs at 92, 2 start 3 color green', 'expected "("'],
    ['no y', 'lives frogs at (92) start 3 color green', 'expected ","'],
    ['a negative start', 'lives frogs at (92, 2) start -1 color green', 'found "-"'],
    ['a start that is not a number', 'lives frogs at (92, 2) start many color green', '"many"'],
    ['an icon with no sprite', 'lives frogs at (92, 2) start 3 color green icon', 'end of line'],
    ['a block as its icon', 'lives frogs at (92, 2) start 3 icon block 8x8 color green', '"8"'],
    ['digits', 'lives frogs at (92, 2) digits 1 start 3 color green', '"digits"'],
    ['a comma', 'lives frogs at (92, 2) start 3, color green', '","'],
  ])('LANG-2: refuses lives with %s (E139)', (_, line, says) => {
    expect(refused(band(line), 'E139', line, LIVES_HINT).message).toContain(says);
  });

  // `score` keeps the last of two and drops the first. These must not (LANG-1).
  it.each(['start 2', 'icon toad', 'color red'])('LANG-1: refuses a repeated "%s"', (again) => {
    const line = `lives frogs at (92, 2) start 3 icon frog color green ${again}`;
    refused(band(line), 'E110', line, LIVES_HINT);
  });

  it.each([
    ['outside a scene', `${HEAD}\nLINE\n`, 'E100'],
    ['in a scene, outside its bands', `${HEAD}\nscene s:\n  background b\n  LINE\n`, 'E106'],
    ['in a lanes block', `${HEAD}\nscene s:\n  background b\n\n  lanes road:\n    LINE\n`, 'E137'],
  ])('LANG-2: says where lives go when they are written %s', (_, src, code) => {
    const line = 'lives frogs at (92, 2) start 3 color green';
    refused(src.replace('LINE', line), code, line, 'in the first band');
  });
});

describe('parsing a life taken', () => {
  const statement = (src: string) => {
    const decl = parse(`${HEAD}\nwhen a hits b:\n  ${src}\n`, 't.p1').decls.at(-1);
    return decl?.kind === 'whenHits' ? decl.body[0] : undefined;
  };

  it('reads `lives frogs -= 1` as a statement of its own', () => {
    expect(statement('lives frogs -= 1')).toMatchObject({
      kind: 'loseLife',
      target: { kind: 'member', target: 'lives', member: 'frogs', dotted: false },
      value: { kind: 'number', value: 1 },
    });
  });

  // The checker refuses these (E246), so the parser must keep what was written.
  it.each(['score p0 -= 1', 'tank0.x -= 2', 'lives frogs -= -1', 'frogs -= 1'])(
    'keeps `%s` whole for the checker, and p1 fmt writes it back',
    (src) => {
      expect(statement(src)?.kind).toBe('loseLife');
      const text = `${HEAD}\nwhen a hits b:\n  ${src}\n`;
      expect(round(text)).toBe(text);
    },
  );

  it.each(['moves', 'hops', 'returns', 'run', 'over'])(
    'takes a life from a counter named "%s", a word other statements use',
    (name) => {
      const text = `${HEAD}\nwhen a hits b:\n  lives ${name} -= 1\n  lives ${name} += 1\n  lives ${name} = 1\n`;
      expect(statement(`lives ${name} -= 1`)?.kind).toBe('loseLife');
      expect(round(text)).toBe(text);
    },
  );

  it.each([
    ['no amount', 'lives frogs -='],
    ['no "="', 'lives frogs - 1'],
    ['no operator', 'lives frogs 1'],
    ['more after it', 'lives frogs -= 1 within hud'],
  ])('LANG-2: refuses a life taken with %s (E139)', (_, line) => {
    refused(`${HEAD}\nwhen a hits b:\n  ${line}\n`, 'E139', line, '`lives NAME -= 1`');
  });

  it('still reads an actor named "lives" as one that moves', () => {
    expect(statement('lives moves by velocity within field')?.kind).toBe('move');
  });
});

describe('parsing run out and game over', () => {
  it('reads the rule and its action', () => {
    const decl = parse(rule('game over color red until joystick1 fires'), 't.p1').decls.at(-1);
    expect(decl).toMatchObject({
      kind: 'whenRunOut',
      lives: 'frogs',
      body: [{ kind: 'gameOver', color: 'red', control: 'joystick1' }],
    });
  });

  it.each([
    ['nothing after it', 'game over', '"color"'],
    ['no color', 'game over until joystick1 fires', '"color"'],
    ['no button', 'game over color red', '"until"'],
    ['no "fires"', 'game over color red until joystick1', '"fires"'],
    ['"is pressed"', 'game over color red until joystick1 is pressed', '"fires"'],
    ['a second button', 'game over color red until joystick1 fires or joystick2 fires', '"or"'],
    ['its parts the other way round', 'game over until joystick1 fires color red', '"color"'],
    ['two colours', 'game over color red color blue until joystick1 fires', '"until"'],
    ['a number for its colour', 'game over color $46 until joystick1 fires', '"$46"'],
  ])('LANG-2: refuses a game over with %s (E139)', (_, line, says) => {
    expect(refused(rule(line), 'E139', line, OVER_HINT).message).toContain(says);
  });

  it('LANG-2: says where a game over goes when it is written outside every rule', () => {
    const line = 'game over color red until joystick1 fires';
    refused(`${HEAD}\n${line}\n`, 'E139', line, 'when NAME run out:');
  });

  it.each([
    ['no "out"', 'when frogs run:'],
    ['"runs out"', 'when frogs runs out:'],
    ['no name', 'when run out:'],
    ['no colon', 'when frogs run out'],
    [
      'its action on the same line',
      'when frogs run out: game over color red until joystick1 fires',
    ],
  ])('LANG-2: refuses a run out rule with %s (E139)', (_, line) => {
    refused(`${HEAD}\n${line}\n`, 'E139', line, 'when NAME run out:');
  });

  it.each([
    ['at the end of the file', ''],
    ['before another rule', '\nevery frame:\n  a moves by velocity within f\n'],
    ['with only a comment in it', '  # nothing yet\n'],
  ])('LANG-2: refuses a run out rule with no action, %s, at the rule', (_, after) => {
    const line = 'when frogs run out:';
    refused(`${HEAD}\n${line}\n${after}`, 'E139', line, OVER_HINT);
  });
});

describe('formatting lives, run out and game over', () => {
  it.each(FIXTURES)('LANG-3: reproduces %s byte for byte', (path) => {
    const text = readFileSync(path, 'utf8');
    expect(text).toMatch(/\n {4}lives \w+ at .*\n/); // the file is the one meant (testing.md 3)
    expect(text).toMatch(/ run out:\n(?: {2}play \w+\n)* {2}game over color /);
    expect(round(text)).toBe(text);
  });

  it('LANG-3: keeps a comment above every new form, and is stable', () => {
    const src = [
      HEAD,
      'scene s:',
      '  background b',
      '',
      '  band hud height 12:',
      '    # three to start with',
      '    lives frogs at (92, 2) start 3 icon frog color green',
      '    # and the score',
      '    score p0 at (60, 2) digits 1 start 0 color hud',
      '',
      'when frog hits traffic:',
      '  # squashed',
      '  # again',
      '  lives frogs -= 1',
      '',
      '# the end',
      'when frogs run out:',
      '  # red, so nobody thinks it crashed',
      '  game over color red until joystick1 fires',
      '',
      '# after everything',
      '',
    ].join('\n');
    expect(round(src)).toBe(src);
    expect(round(round(src))).toBe(round(src));
  });

  it('writes the attributes in the one order, whatever order they came in', () => {
    const line = 'lives frogs at (92, 2) start 3 icon frog color green';
    for (const order of ['color green icon frog start 3', 'icon frog start $03 color green']) {
      const once = round(band(`lives   frogs at ( 92,2 ) ${order}`));
      expect(once).toBe(band(line));
      expect(round(once)).toBe(once);
    }
  });

  // `p1 fmt` runs before the checker, so a form it will refuse must come back as written.
  it('LANG-3: writes back the forms the checker refuses, without moving or joining them', () => {
    const src = [
      HEAD,
      'scene s:',
      '  background b',
      '',
      '  band top height 12:',
      '    lives a at (200, 2) start 0 color c',
      '    lives a at (92, 2) start 12 icon frog color c',
      '',
      'every frame:',
      '  game over color red until paddle1 fires',
      '  lives a -= 1',
      '',
      'when a run out:',
      '  score p0 += 1',
      '  game over color red until joystick1 fires',
      '  frogs.lives -= $02',
      '',
      'when a run out:',
      '  game over color blue until joystick2 fires',
      '',
    ].join('\n');
    expect(round(src)).toBe(src);
  });
});
