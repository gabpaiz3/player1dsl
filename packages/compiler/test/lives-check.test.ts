import { type Diagnostic, P1Error, parse } from '@player1dsl/parser';
import { describe, expect, it } from 'vitest';
import {
  build,
  buildLedger,
  check,
  checkLayout,
  type GameIr,
  layout,
  scoreVariable,
} from '../src/index.ts';
import { edit, read, resize } from './support/lane-scenes.ts';
import { readSilent } from './support/silent.ts';

/**
 * Lives, `run out` and `game over` in the game IR, and every refusal
 * (docs/superpowers/specs/2026-12-31-lives-and-game-over-design.md). Each refusal is
 * one edit of a fixture that checks clean, and its list of codes is exact, so a
 * mistake that is reported twice, or drags a second code in, fails too.
 */

/** Silent, so each rule holds what the lives design gives it. sound-check.test.ts has `play`. */
const FROG = readSilent('tests/fixtures/p1/lives/frog-lives.p1');
const DIGIT = read('tests/fixtures/p1/lives/frog-lives-digit.p1');
const RALLY = read('tests/fixtures/p1/lives/rally-lives.p1');
/** frog-crossing as it was before it had lives: two counters, and no end. */
const NO_LIVES = 'tests/fixtures/p1/frog-crossing-surface.p1';

/** What `p1 check` runs: the checker, the layout, the ledger and the layout's refusals. */
function checked(text: string): GameIr {
  const game = check(parse(text, 'lives.p1'));
  const ir = layout(game.scene, game.sprites);
  checkLayout(game, ir, buildLedger(ir));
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

/** LANG-2: refused with these codes alone, each on the line given, each with its hint. */
function expectRefused(
  text: string,
  ...want: readonly [code: string, line: string, hint: string][]
) {
  const lines = text.split('\n');
  const found = refusals(() => checked(text));
  expect(found.map((d) => [d.code, lines[d.span.line - 1]?.trim(), d.span.file])).toEqual(
    want.map(([code, line]) => [code, line, 'lives.p1']),
  );
  want.forEach(([, , hint], i) => {
    expect(found[i]?.hint).toContain(hint);
  });
  return found;
}

const ICONS = 'lives frogs at (92, 2) start 3 icon frog color green';
const TRIES = 'lives tries at (92, 2) start 2 color hud';
const TAKE = '  lives frogs -= 1\n';
const FROG_OVER = 'game over color red until joystick1 fires';
const RUN_OUT = `when frogs run out:\n  ${FROG_OVER}\n`;
const P0 = 'score p0 at (60, 2) digits 1 start 0 color hud';

/** The frog game with its lives declared another way. */
const frog = (lives: string) => edit(FROG, ICONS, lives);
/** The rally with its lives declared another way. */
const rally = (lives: string) => edit(RALLY, TRIES, lives);

describe('lives in the game IR', () => {
  it('records icons, the life taken and the end of the game', () => {
    const game = checked(FROG);
    expect(game.scene.scores.map((s) => [s.name, s.lives])).toEqual([
      ['p0', null],
      ['frogs', { icon: 'frog' }],
    ]);
    const lives = game.scene.scores[1];
    expect(lives).toMatchObject({ x: 92, y: 2, digits: 1, start: 3, color: 0xc8, band: 'hud' });
    expect(game.collisions[0]?.actions).toEqual([
      { kind: 'loseLife', variable: 'frogs_lives' },
      { kind: 'return', actor: 'frog', lane: 9 },
    ]);
    const line = FROG.split('\n').indexOf('when frogs run out:') + 1;
    expect(line).toBeGreaterThan(0);
    expect(game.runOut).toMatchObject({
      lives: 'frogs',
      variable: 'frogs_lives',
      color: 0x46,
      control: 'joystick1',
      span: { file: 'lives.p1', line },
    });
  });

  it('records a digit as no icon', () => {
    const game = checked(DIGIT);
    expect(game.scene.scores[1]).toMatchObject({ name: 'frogs', start: 5, lives: { icon: null } });
  });

  it('records lives in a game with no lanes block, and the button the rule names', () => {
    const game = checked(RALLY);
    expect(game.scene.scores[1]).toMatchObject({ name: 'tries', start: 2, lives: { icon: null } });
    expect(game.runOut).toMatchObject({ variable: 'tries_lives', control: 'joystick2' });
    expect(game.touches[1]?.actions[0]).toEqual({ kind: 'loseLife', variable: 'tries_lives' });
  });

  it("holds the count in a byte of its own, where a score's would be, starting at `start`", () => {
    const before = check(parse(read('examples/rally/rally.p1'), 'rally.p1')).variables;
    const after = checked(RALLY).variables;
    expect(before.map((v) => v.name)).toContain('p1_score');
    expect(after).toEqual(
      before.map((v) =>
        v.name === 'p1_score' ? { name: 'tries_lives', type: 'byte', initial: 2 } : v,
      ),
    );
    expect(checked(RALLY).scene.scores.map(scoreVariable)).toEqual(['p0_score', 'tries_lives']);
  });

  it('takes a life by any name the state has, and two in one rule as two', () => {
    for (const name of ['frogs.lives', 'frogs_lives']) {
      const game = checked(edit(FROG, TAKE, `  ${name} -= 1\n`));
      expect(game.collisions).toEqual(
        checked(FROG).collisions.map((rule) => ({ ...rule, span: expect.anything() })),
      );
    }
    const twice = checked(edit(FROG, TAKE, TAKE + TAKE));
    expect(twice.collisions[0]?.actions.slice(0, 2)).toEqual([
      { kind: 'loseLife', variable: 'frogs_lives' },
      { kind: 'loseLife', variable: 'frogs_lives' },
    ]);
  });

  it('takes a life in each kind of `when` rule that can add to a score', () => {
    const reach = checked(edit(edit(FROG, TAKE, ''), '  score p0 += 1\n', TAKE));
    expect(reach.reaches[0]?.actions[0]?.kind).toBe('loseLife');
    const hit = checked(
      edit(
        edit(RALLY, '  lives tries -= 1\n', ''),
        'when puck hits paddle0:\n',
        'when puck hits paddle0:\n  lives tries -= 1\n',
      ),
    );
    expect(hit.collisions[0]?.actions[0]?.kind).toBe('loseLife');
  });

  it('leaves every game without lives as it was', () => {
    for (const path of ['examples/tank-arena/tank-arena.p1', 'examples/rally/rally.p1', NO_LIVES]) {
      const game = checked(read(path));
      expect(game.scene.scores.length).toBeGreaterThan(0);
      expect(game.scene.scores.map((s) => s.lives)).toEqual(game.scene.scores.map(() => null));
      expect(game.runOut).toBeNull();
    }
  });
});

describe('E243: how many lives', () => {
  it.each([
    [ICONS.replace('3', '1'), []],
    [ICONS, []],
    [ICONS.replace('3', '4'), ['E243']],
    [ICONS.replace('3', '0'), ['E243']],
  ])('%s', (lives, codes) => {
    const text = frog(lives);
    expect(refusals(() => checked(text)).map((d) => d.code)).toEqual(codes);
    if (codes.length > 0) expectRefused(text, ['E243', lives, '1 to 3']);
  });

  it.each([
    ['1', []],
    ['9', []],
    ['10', ['E243']],
    ['0', ['E243']],
  ])('a digit that starts at %s', (start, codes) => {
    const lives = TRIES.replace('start 2', `start ${start}`);
    const text = rally(lives);
    expect(refusals(() => checked(text)).map((d) => d.code)).toEqual(codes);
    if (codes.length > 0) expectRefused(text, ['E243', lives, '1 to 9']);
  });

  it('says that leaving out the icon allows more', () => {
    const lives = ICONS.replace('3', '4');
    expectRefused(frog(lives), ['E243', lives, 'leave out `icon`']);
  });
});

describe('E244: what an icon can be', () => {
  it('refuses a name that is no sprite', () => {
    const lives = ICONS.replace('icon frog', 'icon toad');
    expectRefused(frog(lives), ['E244', lives, 'frog, car']);
  });

  it('refuses a sprite taller than 8 rows, and accepts one of 8 or fewer', () => {
    // `car` is the traffic's too, and 9 rows still fit a lane.
    const lives = ICONS.replace('icon frog', 'icon car');
    expect(refusals(() => checked(resize(frog(lives), 'car', 8)))).toEqual([]);
    expect(refusals(() => checked(frog(lives)))).toEqual([]); // 6 rows
    expectRefused(resize(frog(lives), 'car', 9), ['E244', lives, '8 rows']);
  });

  it('refuses a sprite with nothing drawn in it, which would show no life', () => {
    const art = (rows: readonly string[]) =>
      edit(
        frog(ICONS.replace('icon frog', 'icon ghost')),
        '\nscene crossing:',
        [
          '',
          `sprite ghost 8x${rows.length}:`,
          ...rows.map((row) => `  ${row}`),
          '',
          'scene crossing:',
        ].join('\n'),
      );
    const lives = ICONS.replace('icon frog', 'icon ghost');
    expectRefused(art(['........', '........']), ['E244', lives, 'at least one pixel']);
    expect(refusals(() => checked(art(['........', '.......X'])))).toEqual([]);
  });

  it('refuses a sprite that is not 8 wide, beside what is said of the sprite itself', () => {
    const narrow = edit(FROG, 'scene crossing:', 'sprite dot 4x1:\n  XXXX\n\nscene crossing:');
    const lives = ICONS.replace('icon frog', 'icon dot');
    const found = refusals(() => checked(edit(narrow, ICONS, lives)));
    expect(found.map((d) => d.code)).toEqual(['E215', 'E244']);
    expect(found[1]?.hint).toContain('8 pixels wide');
  });

  /** Drawn from x + 3: 117 + 3 + 32 + 7 is 159, the last pixel. */
  it.each([
    [3, 117],
    [2, 133],
    [1, 149],
  ])('refuses %i icons whose last passes the right edge, one past x %i', (start, x) => {
    const at = (left: number) => `lives frogs at (${left}, 2) start ${start} icon frog color green`;
    expect(refusals(() => checked(frog(at(x))))).toEqual([]);
    expectRefused(frog(at(x + 1)), ['E244', at(x + 1), `an x of ${x} or less`]);
  });
});

describe('E245: where icons can be drawn', () => {
  it('refuses an icon in a scene with no lanes block, and suggests the digit alone', () => {
    // `start 5` would be E243 with an icon: what to do is leave the icon out, where 5 is right.
    const lives = 'lives tries at (92, 2) start 5 icon paddle color hud';
    expectRefused(rally(lives), ['E245', lives, 'leave out `icon`']);
  });

  it('refuses an icon that is not the second item of the HUD', () => {
    const alone = edit(edit(FROG, `    ${P0}\n`, ''), '  score p0 += 1\n', '');
    expectRefused(alone, ['E245', ICONS, 'after one score']);
    const first = edit(FROG, `    ${P0}\n    ${ICONS}\n`, `    ${ICONS}\n    ${P0}\n`);
    expectRefused(first, ['E245', ICONS, 'after one score']);
  });

  it('accepts a digit in either place, and alone', () => {
    const digit = 'lives frogs at (92, 2) start 5 color green';
    const first = edit(DIGIT, `    ${P0}\n    ${digit}\n`, `    ${digit}\n    ${P0}\n`);
    expect(checked(first).scene.scores.map((s) => s.name)).toEqual(['frogs', 'p0']);
    const alone = edit(edit(DIGIT, `    ${P0}\n`, ''), '  score p0 += 1\n', '');
    expect(checked(alone).scene.scores.map((s) => s.name)).toEqual(['frogs']);
  });
});

describe('E246: taking lives', () => {
  it.each([
    'lives frogs -= 2',
    'lives frogs -= 0',
    'lives frogs -= -1',
    'lives frogs -= 1 + 1',
    'lives frogs -= frog.x',
    'lives frogs += 1',
    'lives frogs = 3',
    'frogs.lives += 1',
    'frogs_lives = 1',
    'score p0 -= 1',
  ])('refuses `%s`', (line) => {
    expectRefused(edit(FROG, TAKE, `${TAKE}  ${line}\n`), ['E246', line, 'lives frogs -= 1']);
  });

  it("refuses taking from an actor's position", () => {
    const line = 'puck.x -= 1';
    const text = edit(RALLY, '  lives tries -= 1\n', `  lives tries -= 1\n  ${line}\n`);
    expectRefused(text, ['E246', line, 'lives tries -= 1']);
  });

  it('refuses a life taken every frame', () => {
    const text = edit(FROG, 'every frame:\n', `every frame:\n${TAKE}`);
    const [found] = expectRefused(text, ['E246', 'lives frogs -= 1', '`when` rule']);
    expect(found?.span.line).toBe(text.split('\n').indexOf('every frame:') + 2);
  });

  it("still says the crosser's state is the compiler's (E236)", () => {
    const line = 'frog.x -= 1';
    expectRefused(edit(FROG, TAKE, `${TAKE}  ${line}\n`), ['E236', line, 'hops']);
  });
});

describe('E208 and E204: names that are not the lives they seem', () => {
  it.each(['lives toads -= 1', 'frogs -= 1', 'score frogs -= 1', 'lives p0 -= 1'])(
    'refuses `%s`, and names the lives there are',
    (line) => {
      expectRefused(edit(FROG, TAKE, `${TAKE}  ${line}\n`), ['E208', line, 'lives frogs -= 1']);
    },
  );

  it.each(['score frogs += 1', 'lives frog += 1', 'frogs = 3'])(
    'refuses `%s`, and says what lives do',
    (line) => {
      expectRefused(edit(FROG, TAKE, `${TAKE}  ${line}\n`), ['E208', line, 'lives frogs -= 1']);
    },
  );

  it('says how to declare lives in a scene that has none', () => {
    const plain = read(NO_LIVES);
    const taken = edit(plain, '  score p1 += 1\n', TAKE);
    expectRefused(taken, ['E208', 'lives frogs -= 1', 'lives frogs at (X, Y) start N color C']);
    expectRefused(`${plain}\n${RUN_OUT}`, [
      'E208',
      'when frogs run out:',
      'lives frogs at (X, Y) start N color C',
    ]);
  });

  it.each(['toads', 'p0', 'frog', 'traffic'])('refuses a run out rule for "%s"', (name) => {
    const text = edit(FROG, 'when frogs run out:', `when ${name} run out:`);
    expectRefused(text, ['E208', `when ${name} run out:`, 'when frogs run out:']);
  });

  it('says what the rule about lives is when an older one names them', () => {
    const hint = 'when tries run out:';
    for (const line of ['when tries hits paddle0:', 'when tries touches field top:']) {
      expectRefused(`${RALLY}\n${line}\n  score p0 += 1\n`, ['E204', line, hint]);
    }
    const move = 'tries moves by velocity within field';
    expectRefused(edit(RALLY, 'every frame:\n', `every frame:\n  ${move}\n`), ['E204', move, hint]);
    const reaches = 'when frogs reaches goal:';
    expectRefused(`${FROG}\n${reaches}\n  score p0 += 1\n`, [
      'E204',
      reaches,
      'when frogs run out:',
    ]);
  });
});

describe('E247: lives and their rule go together', () => {
  it('refuses lives with no run out rule', () => {
    expectRefused(edit(FROG, `${RUN_OUT}\n`, ''), ['E247', ICONS, 'when frogs run out:']);
  });

  it('refuses a run out rule for lives nothing takes', () => {
    expectRefused(edit(FROG, TAKE, ''), ['E247', 'when frogs run out:', 'lives frogs -= 1']);
  });

  it('refuses lives with neither once', () => {
    const neither = edit(edit(FROG, `${RUN_OUT}\n`, ''), TAKE, '');
    expectRefused(neither, ['E247', ICONS, 'when frogs run out:']);
  });

  it('does not count a life taken in the run out rule itself', () => {
    const inside = edit(edit(FROG, TAKE, ''), `  ${FROG_OVER}\n`, `${TAKE}  ${FROG_OVER}\n`);
    expectRefused(
      inside,
      ['E247', 'when frogs run out:', 'lives frogs -= 1'],
      ['E249', 'lives frogs -= 1', FROG_OVER.replace('red', 'C').replace('joystick1', 'joystickN')],
    );
  });
});

describe('E248 and E250: one of each', () => {
  it('refuses a second lives counter, whatever the rules say of it', () => {
    const second = 'lives toads at (20, 2) start 2 color green';
    const text = edit(FROG, P0, second);
    const clean = edit(text, '  score p0 += 1\n', '  lives toads -= 1\n');
    expectRefused(edit(FROG, P0, second).replace('  score p0 += 1\n', ''), [
      'E248',
      ICONS,
      'one counter',
    ]);
    expectRefused(clean, ['E248', ICONS, 'one counter']);
  });

  it('refuses the same lives declared twice once', () => {
    const again = 'lives frogs at (20, 2) start 2 color green';
    const text = edit(edit(FROG, P0, again), '  score p0 += 1\n', '');
    expectRefused(text, ['E248', ICONS, 'one counter']);
  });

  it('says only that there are two, when neither has a run out rule', () => {
    const second = 'lives toads at (20, 2) start 2 color green';
    const text = edit(edit(FROG, P0, second), `${RUN_OUT}\n`, '');
    expectRefused(edit(text, '  score p0 += 1\n', ''), ['E248', ICONS, 'one counter']);
  });

  it('refuses a second run out rule', () => {
    const other = 'when frogs run out:\n  game over color blue until joystick2 fires\n';
    const text = `${FROG}\n${other}`;
    const [found] = expectRefused(text, ['E248', 'when frogs run out:', 'Keep one']);
    expect(found?.span.line).toBe(text.split('\n').lastIndexOf('when frogs run out:') + 1);
  });

  it('refuses lives and a score of one name, at whichever comes second', () => {
    const lives = ICONS.replace('frogs', 'p0');
    const named = edit(edit(frog(lives), TAKE, '  lives p0 -= 1\n'), 'when frogs', 'when p0');
    expectRefused(named, ['E250', lives, 'another name']);
    const score = P0.replace('p0', 'tries');
    const swapped = edit(
      edit(RALLY, `    ${P0}\n    ${TRIES}\n`, `    ${TRIES}\n    ${score}\n`),
      'score p0 += 1',
      'score tries += 1',
    );
    expectRefused(swapped, ['E250', score, 'another name']);
  });
});

describe('E249: where a game over goes', () => {
  it.each([
    ['every frame:', FROG],
    ['when frog hits traffic:', FROG],
    ['when frog reaches goal:', FROG],
    ['when puck touches field left:', RALLY],
  ])('refuses one under `%s`', (rule, game) => {
    const line = 'game over color blue until joystick1 fires';
    expectRefused(edit(game, `${rule}\n`, `${rule}\n  ${line}\n`), ['E249', line, 'run out:']);
  });

  it.each(['score p0 += 1', 'frog returns to start', 'lives frogs -= 1'])(
    'refuses `%s` in a run out rule, before or after the game over',
    (line) => {
      const before = edit(FROG, `  ${FROG_OVER}\n`, `  ${line}\n  ${FROG_OVER}\n`);
      const after = edit(FROG, `  ${FROG_OVER}\n`, `  ${FROG_OVER}\n  ${line}\n`);
      for (const text of [before, after]) expectRefused(text, ['E249', line, 'nothing else']);
      const at = before.split('\n').indexOf('when frogs run out:') + 2;
      expect(refusals(() => checked(before))[0]?.span.line).toBe(at);
    },
  );

  it('refuses a run out rule with no game over, at what it has instead', () => {
    const text = edit(FROG, `  ${FROG_OVER}\n`, '  frog returns to start\n');
    expectRefused(text, ['E249', 'frog returns to start', 'nothing else']);
  });

  it('refuses a second game over in the rule', () => {
    const second = 'game over color blue until joystick2 fires';
    const text = edit(FROG, `  ${FROG_OVER}\n`, `  ${FROG_OVER}\n  ${second}\n`);
    expectRefused(text, ['E249', second, 'nothing else']);
  });
});

describe('E251: lives go in the first band', () => {
  it('refuses lives in a later band, and names the first', () => {
    const top = '  band top height 12:\n    score p2 at (60, 2) digits 1 start 0 color hud\n\n';
    const text = edit(RALLY, '  band hud height 12:\n', `${top}  band hud height 12:\n`);
    expectRefused(text, ['E251', TRIES, 'band "top"']);
  });

  /** The rally with its HUD below the field, and the field given another way. */
  const HUD = `  band hud height 12:\n    ${P0}\n    ${TRIES}\n\n`;
  const below = (text = RALLY) =>
    edit(edit(text, HUD, ''), '\nevery frame:\n', `\n${HUD}\nevery frame:\n`);

  it('asks for a band of scores on top when the first holds an actor or a playfield', () => {
    const want: [string, string, string] = [
      'E251',
      TRIES,
      'height of at least 11, above band "field"',
    ];
    const [found] = expectRefused(below(), want);
    expect(found?.hint).not.toContain('put them in band "field"');
    const wall = '    playfield border thickness 8, mode reflect, color white\n';
    const walled = edit(
      RALLY,
      '  band field:\n',
      `  band wall height 20:\n${wall}\n  band field:\n`,
    );
    const text = edit(edit(walled, HUD, ''), '\n  # No playfield,', `\n  # No playfield,`);
    const under = edit(text, '\nevery frame:\n', `\n${HUD}\nevery frame:\n`);
    expectRefused(under, ['E251', TRIES, 'above band "wall"']);
  });

  it('asks for the same when the first holds two scores, has no height, or is too low', () => {
    const top = (height: string, ...items: string[]) =>
      edit(
        height === '' ? edit(RALLY, '  band field:\n', '  band field height 150:\n') : RALLY,
        '  band hud height 12:\n',
        `  band top${height}:\n${items.map((i) => `    ${i}\n`).join('')}\n  band hud height 12:\n`,
      );
    const two = P0.replace('p0', 'p2');
    const three = TRIES.replace('lives tries', 'score p3').replace('start', 'digits 1 start');
    const want: [string, string, string] = [
      'E251',
      TRIES,
      'height of at least 11, above band "top"',
    ];
    expectRefused(top(' height 12', two, three), want);
    expectRefused(top('', two), want);
    expectRefused(top(' height 10', two), want);
  });

  it('gives the y of the score it would stand beside', () => {
    const top = (item: string) =>
      `  band top height 12:\n    ${P0.replace('p0', 'p2').replace(', 2)', ', 3)')}\n${item}\n`;
    const hud = '  band hud height 12:\n';
    expectRefused(edit(RALLY, hud, top('') + hud), ['E251', TRIES, 'band "top", at y 3']);
    const moved = `    ${TRIES.replace(', 2)', ', 3)')}\n`;
    const text = edit(edit(RALLY, `    ${TRIES}\n`, ''), hud, top(moved) + hud);
    expect(refusals(() => checked(text))).toEqual([]);
  });

  it('gives a band on top that checks clean', () => {
    const moved = `  band lives height 11:\n    ${TRIES}\n\n`;
    const rest = `  band hud height 12:\n    ${P0}\n`;
    const text = edit(edit(RALLY, HUD, moved), '\nevery frame:\n', `\n${rest}\nevery frame:\n`);
    expect(refusals(() => checked(text))).toEqual([]);
  });

  it('beside lanes, where there is one band, says to replace a score', () => {
    const three = P0.replace('p0', 'p3').replace('60', '100');
    const two = `    ${P0}\n    ${three}\n\n  band more height 12:\n    ${ICONS}\n`;
    const text = edit(FROG, `    ${P0}\n    ${ICONS}\n`, two);
    const found = refusals(() => checked(text)).find((d) => d.code === 'E251');
    expect(found?.hint).toContain('band "hud" in place of one of its scores');
  });

  it('accepts a later band of scores under the lives', () => {
    const foot = '\n  band foot height 12:\n    score p2 at (60, 2) digits 1 start 0 color hud\n';
    expect(
      refusals(() => checked(edit(RALLY, '\nevery frame:\n', `${foot}\nevery frame:\n`))),
    ).toEqual([]);
  });
});

/**
 * A band of scores never takes the lines that are left: the ledger gives one with no height
 * none at all, so where the other bands happen to fill the screen, the lives were accepted
 * and would not have been drawn.
 */
describe('E253: the band the lives are in has a height', () => {
  const open = edit(RALLY, 'band hud height 12:', 'band hud:');
  const fixed = (height: number) => edit(open, 'band field:', `band field height ${height}:`);

  it.each([100, 185])('refuses one with no height above a field of %i lines', (height) => {
    const [found] = expectRefused(fixed(height), ['E253', TRIES, 'at least 11 lines']);
    expect(found?.hint).toContain('leave the height out of band "field"');
  });

  it('says which of two bands with no height needs one', () => {
    const [found] = expectRefused(
      open,
      ['E253', TRIES, 'at least 11 lines'],
      ['E216', 'scene court:', 'hud, field'],
    );
    expect(found?.hint).not.toContain('leave the height out');
  });

  it('accepts what the hint asks for', () => {
    expect(
      refusals(() => checked(edit(RALLY, 'band hud height 12:', 'band hud height 11:'))),
    ).toEqual([]);
  });

  /** A band with an actor takes what is left, so a height would not help: following E253 gave E511. */
  it('leaves lives among actors to E511, which says where they go', () => {
    const noHud = [`  band hud height 12:\n`, `    ${P0}\n`, `    ${TRIES}\n`, '  score p0 += 1\n'];
    const text = edit(
      noHud.reduce((source, gone) => edit(source, gone, ''), RALLY),
      '  band field:\n',
      `  band field:\n    ${TRIES}\n`,
    );
    const found = refusals(() => checked(text));
    expect(found.map((d) => d.code)).toEqual(['E511']);
    expect(found[0]?.hint).toContain('a band of their own');
  });

  it('leaves a band over lanes to E502, which says the same', () => {
    const text = edit(FROG, 'band hud height 12:', 'band hud:');
    expectRefused(text, ['E502', 'band hud:', 'give the band a height']);
  });
});

describe('E252: a game over in a colour that hides it', () => {
  /** The frog game with its game over in `name`, and `name` added to the palette as `value`. */
  const over = (name: string) => FROG_OVER.replace('red', name);
  const inColor = (name: string, text = FROG) => edit(text, FROG_OVER, over(name));
  const named = (value: string) =>
    edit(inColor('other'), '  night = $00\n', `  night = $00\n  other = ${value}\n`);

  it.each([
    ['the same name', inColor('night'), 'night'],
    ['another name for one value', named('$00'), 'other'],
    ['a value that differs only in bit 0, which the console ignores', named('$01'), 'other'],
  ])("refuses the scene's background: %s", (_, text, name) => {
    const found = expectRefused(text, ['E252', over(name), "the scene's background"]);
    expect(found[0]?.message).toContain('cannot be seen');
    expect(found[0]?.hint).toContain('another colour');
  });

  it.each([
    ['the same name', inColor('hud'), 'hud'],
    ['another name for one value', named('$0E'), 'other'],
    ['a value that differs only in bit 0', named('$0F'), 'other'],
  ])('refuses the colour of a score beside the lives: %s', (_, text, name) => {
    const found = expectRefused(text, ['E252', over(name), 'score "p0"']);
    expect(found[0]?.message).toContain('final score');
    expect(found[0]?.hint).toContain('another colour');
  });

  it('points at the colour, not at the start of the line', () => {
    const text = inColor('night');
    const [found] = refusals(() => checked(text));
    const line = text.split('\n')[(found?.span.line ?? 0) - 1] ?? '';
    const from = (found?.span.column ?? 0) - 1;
    expect(line.slice(from, from + (found?.span.length ?? 0))).toBe('night');
  });

  it('refuses it in a game with no lanes block, where the lives are a digit', () => {
    const rallyOver = 'game over color red until joystick2 fires';
    const white = rallyOver.replace('red', 'white');
    expectRefused(edit(RALLY, rallyOver, white), ['E252', white, 'score "p0"']);
  });

  it("accepts the lives' own colour, and the next shade of either colour it refuses", () => {
    const accepted = [inColor('green'), inColor('green', DIGIT), named('$02'), named('$0C')];
    for (const text of accepted) expect(refusals(() => checked(text))).toEqual([]);
  });

  it('accepts the colour of a score in another band, which stays on the background', () => {
    const foot = '\n  band foot height 12:\n    score p2 at (60, 2) digits 1 start 0 color red\n';
    const text = edit(RALLY, '\nevery frame:\n', `${foot}\nevery frame:\n`);
    expect(refusals(() => checked(text))).toEqual([]);
  });

  it('says only that a colour is unknown, which resolves to black as the background does', () => {
    expectRefused(inColor('crimson'), ['E201', over('crimson'), 'night, hud, grass']);
    const unknown = refusals(() =>
      checked(edit(inColor('night'), 'background night', 'background x')),
    );
    expect(unknown.map((d) => d.code)).toEqual(['E201']);
  });
});

describe('the older codes, on the new forms', () => {
  it('E201: a colour the palette does not have, naming the ones it has', () => {
    const lives = ICONS.replace('green', 'lime');
    expectRefused(frog(lives), ['E201', lives, 'night, hud, grass']);
    const over = FROG_OVER.replace('red', 'crimson');
    expectRefused(edit(FROG, FROG_OVER, over), ['E201', over, 'night, hud, grass']);
  });

  it.each(['joystick3', 'paddle1', 'button1', 'toString'])('E702: fire on "%s"', (control) => {
    const over = FROG_OVER.replace('joystick1', control);
    expectRefused(edit(FROG, FROG_OVER, over), ['E702', over, 'joystick1, joystick2']);
  });

  it('E203: a position off the screen, and not E244 as well', () => {
    const lives = ICONS.replace('92', '160');
    expectRefused(frog(lives), ['E203', lives, '0 to 159']);
  });

  it('E510: a digit past the positioning limit, by the name the author gave it', () => {
    const lives = TRIES.replace('92', '150');
    const [found] = expectRefused(rally(lives), ['E510', lives, '149 or less']);
    expect(found?.message).toContain('lives tries is at x 150');
  });

  it('E501: a third item in the HUD', () => {
    const p2 = 'score p2 at (20, 2) digits 1 start 0 color hud';
    const text = edit(FROG, `    ${ICONS}\n`, `    ${ICONS}\n    ${p2}\n`);
    expectRefused(text, ['E501', p2, 'split the band']);
  });

  it('E511: lives in a band with an actor', () => {
    const alone = edit(edit(RALLY, `    ${P0}\n`, ''), '  score p0 += 1\n', '');
    const actor = 'actor wall uses paddle at (8, 2) color red';
    const text = edit(alone, `    ${TRIES}\n`, `    ${TRIES}\n    ${actor}\n`);
    const [found] = expectRefused(text, ['E511', actor, 'a band of their own']);
    expect(found?.message).toContain('lives "tries"');
  });

  /** A score beside a playfield builds and is never drawn. Lives must not (LANG-1). */
  it('E511: lives in a band with a playfield, which no kernel draws', () => {
    const wall = 'playfield border thickness 2, mode reflect, color hud';
    const text = edit(RALLY, `    ${TRIES}\n`, `    ${TRIES}\n    ${wall}\n`);
    expectRefused(text, ['E511', TRIES, 'a band of their own']);
  });

  it('E513: lives too low for their band to draw', () => {
    const at = (y: number) =>
      edit(edit(FROG, P0, P0.replace(', 2)', `, ${y})`)), ICONS, ICONS.replace(', 2)', `, ${y})`));
    expect(refusals(() => checked(at(3)))).toEqual([]);
    expectRefused(at(4), ['E513', ICONS.replace(', 2)', ', 4)'), 'a y of 0 to 3']);
    const short = edit(at(0), 'band hud height 12:', 'band hud height 8:');
    expectRefused(short, ['E513', ICONS.replace(', 2)', ', 0)'), 'at least 9 lines']);
    // The height that draws them where they are, so that following the hint is enough.
    const low = edit(FROG, 'band hud height 12:', 'band hud height 8:');
    expectRefused(low, ['E513', ICONS, 'at least 11 lines']);
    expect(refusals(() => checked(edit(low, 'height 8:', 'height 11:')))).toEqual([]);
  });

  it('E513: says to move the score beside them too, and alone when there is none', () => {
    const at = (text: string, y: number) =>
      text.replaceAll('(60, 2)', `(60, ${y})`).replaceAll('(92, 2)', `(92, ${y})`);
    const [found] = expectRefused(at(FROG, 5), [
      'E513',
      ICONS.replace(', 2)', ', 5)'),
      'a y of 0 to 3 for both the lives and score "p0"',
    ]);
    expect(found?.hint).toContain('at least 14 lines');
    for (const y of [0, 3]) expect(refusals(() => checked(at(FROG, y)))).toEqual([]);
    const taller = edit(at(FROG, 5), 'band hud height 12:', 'band hud height 14:');
    expect(refusals(() => checked(taller))).toEqual([]);

    const alone = edit(edit(DIGIT, `    ${P0}\n`, ''), '  score p0 += 1\n', '');
    const [one] = expectRefused(at(alone, 5), [
      'E513',
      'lives frogs at (92, 5) start 5 color green',
      'a y of 0 to 3,',
    ]);
    expect(one?.hint).not.toContain('both');
  });

  it('E511 and E506 look only at the band the lives are in', () => {
    const tank = read('examples/tank-arena/tank-arena.p1');
    const lives = 'lives tries at (92, 2) start 5 color hud';
    const text = edit(
      edit(tank, 'score p1 at (92, 2) digits 1 start 5 color hud', lives),
      '  score p0 += 1',
      '  score p0 += 1\n  lives tries -= 1\n\nwhen tries run out:\n  game over color red until joystick1 fires',
    );
    expect(checked(text).scene.playfields.map((p) => p.band)).toEqual(['field']);

    const foot = '\n  band foot height 12:\n    score p2 at (60, 3) digits 1 start 0 color hud\n';
    const lower = edit(RALLY, '\nevery frame:\n', `${foot}\nevery frame:\n`);
    expect(refusals(() => checked(lower))).toEqual([]);
  });

  it('E506: lives that are not level with the score beside them', () => {
    const lives = ICONS.replace(', 2)', ', 3)');
    expectRefused(frog(lives), ['E506', lives, 'the same y']);
  });

  it('E231: still lets only scores and lives stand above the lanes', () => {
    const actor = 'actor toad uses frog at (20, 2) color green';
    const text = edit(DIGIT, `    ${P0}\n`, `    ${actor}\n`).replace('  score p0 += 1\n', '');
    const found = refusals(() => checked(text));
    expect(found.map((d) => d.code)).toEqual(['E231']);
    expect(found[0]?.message).toContain('holds actor "toad"');
  });
});

/**
 * E514. A `hits` rule in a lanes game reads the latch of the HUD's two objects as well,
 * so the score must clear everything the lives draw: 8 pixels for each icon, 16 apart.
 */
describe('E514: a score the lives can touch', () => {
  const score = (x: number) => P0.replace('60', `${x}`);
  const hit = 'when frog hits traffic:';

  it.each([
    [3, 84, 132],
    [2, 84, 116],
    [1, 84, 100],
  ])('with %i icons at x 92: clear up to x %i and from x %i', (start, left, right) => {
    const game = frog(ICONS.replace('start 3', `start ${start}`));
    for (const x of [left, right]) {
      expect(refusals(() => checked(edit(game, P0, score(x))))).toEqual([]);
    }
    for (const x of [left + 1, 92, right - 1]) {
      const [found] = expectRefused(edit(game, P0, score(x)), [
        'E514',
        hit,
        `x ${left} or less, or ${right} or more`,
      ]);
      expect(found?.message).toContain('"score p0" and "lives frogs" touch in band "hud"');
    }
  });

  it('offers only an x a score can have, and each one it offers checks clean', () => {
    let followed = 0;
    for (const [start, last] of [
      [1, 149],
      [2, 133],
      [3, 117],
    ] as const) {
      for (const x of [0, 4, 7, 8, 92, 109, 110, 117, 133, 134, 149].filter((x) => x <= last)) {
        const lives = ICONS.replace('92', `${x}`).replace('start 3', `start ${start}`);
        const [found] = refusals(() => checked(edit(frog(lives), P0, score(x))));
        expect(found?.code).toBe('E514');
        const offered = [...(found?.hint ?? '').matchAll(/(-?\d+) or (?:less|more)/g)].map((m) =>
          Number(m[1]),
        );
        const width = 16 * (start - 1) + 8;
        expect(offered).toEqual([x - 8, x + width].filter((to) => to >= 0 && to <= 149));
        expect(offered.length).toBeGreaterThan(0);
        for (const to of offered) {
          expect(refusals(() => checked(edit(frog(lives), P0, score(to))))).toEqual([]);
          followed += 1;
        }
      }
    }
    expect(followed).toBeGreaterThan(30);
  });

  it('with a digit: as two scores, 6 pixels apart', () => {
    for (const x of [86, 98]) {
      expect(refusals(() => checked(edit(DIGIT, P0, score(x))))).toEqual([]);
    }
    for (const x of [87, 97]) {
      expectRefused(edit(DIGIT, P0, score(x)), ['E514', hit, 'at least 6 pixels apart']);
    }
  });
});

describe('lowered', () => {
  it.each([
    ['frog-lives', FROG],
    ['frog-lives-digit', DIGIT],
    ['rally-lives', RALLY],
  ])('build accepts %s, --static too', (_, text) => {
    const game = checked(text);
    for (const options of [{}, { static: true }]) {
      expect(refusals(() => build(game, options))).toEqual([]);
    }
  });

  it('E708: build refuses an IR with a life taken or a game over and no lives', () => {
    const plain = checked(read('examples/rally/rally.p1'));
    expect(refusals(() => build(plain))).toEqual([]);
    const { runOut } = checked(RALLY);
    expect(runOut).not.toBeNull();
    expect(refusals(() => build({ ...plain, runOut })).map((d) => d.code)).toEqual(['E708']);
    const taken = { kind: 'loseLife', variable: 'p0_score' } as const;
    const every = { actions: [...plain.everyFrame.actions, taken] };
    expect(refusals(() => build({ ...plain, everyFrame: every })).map((d) => d.code)).toEqual([
      'E708',
    ]);
    const touches = plain.touches.map((rule) => ({ ...rule, actions: [taken] }));
    expect(refusals(() => build({ ...plain, touches })).map((d) => d.code)).toEqual(['E708']);
  });

  it.each([
    ['a full build', {}],
    ['--static', { static: true }],
  ])('E708: %s refuses lives with no `run out`, and a `run out` with no lives', (_, options) => {
    const lives = checked(RALLY);
    const found = refusals(() => build({ ...lives, runOut: null }, options));
    expect(found.map((d) => [d.code, d.message])).toEqual([
      ['E708', 'lives "tries" have no `run out` rule to lower'],
    ]);
    expect(RALLY.split('\n')[(found[0]?.span.line ?? 0) - 1]?.trim()).toBe(TRIES);

    const plain = checked(read('examples/rally/rally.p1'));
    const ended = refusals(() => build({ ...plain, runOut: lives.runOut }, options));
    expect(ended.map((d) => [d.code, d.message])).toEqual([
      ['E708', '"when tries run out" has no lives to read'],
    ]);
  });

  /** What `check` refuses before `build` sees it, so each of these IRs is made by hand. */
  describe('an IR that got past the checker stops with an internal error, not a wrong picture', () => {
    const withIcon = (game: GameIr, icon: string): GameIr => ({
      ...game,
      scene: {
        ...game.scene,
        scores: game.scene.scores.map((s) => (s.lives ? { ...s, lives: { ...s.lives, icon } } : s)),
      },
    });
    const reversed = (game: GameIr, key: 'bands' | 'scores'): GameIr => ({
      ...game,
      scene: { ...game.scene, [key]: game.scene[key].toReversed() },
    });

    it.each([
      [
        'lives below the first band',
        () => reversed(checked(RALLY), 'bands'),
        'E251 should have refused lives in band "hud"',
      ],
      [
        'an icon in a game without lanes',
        () => withIcon(checked(RALLY), 'paddle'),
        'E244 or E245 should have refused the icon "paddle"',
      ],
      [
        'an icon that is no sprite',
        () => withIcon(checked(FROG), 'nothing'),
        'E244 or E245 should have refused the icon "nothing"',
      ],
      [
        'an icon drawn by player 0',
        () => reversed(checked(FROG), 'scores'),
        'E244 or E245 should have refused the icon "frog"',
      ],
    ])('%s', (_, game, message) => {
      for (const options of [{}, { static: true }]) {
        expect(() => build(game(), options)).toThrow(`internal error: ${message}`);
      }
    });
  });
});
