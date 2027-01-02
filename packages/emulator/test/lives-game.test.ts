import { build, check } from '@player1dsl/compiler';
import { P1Error, parse } from '@player1dsl/parser';
import { DIGIT_FONT } from '@player1dsl/runtime';
import { describe, expect, it } from 'vitest';
import { silent } from '../../compiler/test/support/silent.ts';
import {
  FIRST_VISIBLE,
  type Input,
  type Line,
  LivesPlay,
  linesOf,
  patch,
  sourceOf,
  torn,
} from './support/lives-play.ts';
import {
  BLUE_FROG,
  BLUE_RALLY,
  FROG,
  FROG_DIGIT,
  LASTING,
  LOW_FROG,
  LOW_GLYPHS,
  LOW_TANKS,
  longHits,
  longTouches,
  ONE_RULE,
  RALLY,
  SHORT_ICON,
  TALL_HUD,
  TANKS,
  TWO_HITS,
} from './support/lives-scenes.ts';

/**
 * Games with lives, played to the end and started again: lives and game over,
 * phase 3. What happens on which frame is SPEC 4.3's list; the numbers in the
 * test names and comments are its.
 *
 * Expected values come from the `.p1` and from SPEC 4.3, never from the
 * lowering. Each known positive patches the EMITTED source, and is held to the
 * same function the test itself uses, so what is seen to fail is that test.
 */

const RED = 0x46;
const NIGHT = 0x00;
const BLUE = 0x86;
const PURPLE = 0x60;

/** Every scene, with the button that starts its next game. */
interface Scene {
  readonly name: string;
  readonly text: string;
  readonly button: 'fire' | 'fire2';
  /** The HUD's lines, and what a game over turns them. */
  readonly hud: number;
  readonly color: number;
  /** The scene's own background. */
  readonly background: number;
}
const scene = (
  name: string,
  text: string,
  button: 'fire' | 'fire2',
  hud = 12,
  color = RED,
  background = NIGHT,
): Scene => ({ name, text, button, hud, color, background });

const FROG_SCENE = scene('frog-lives', FROG, 'fire');
const RALLY_SCENE = scene('rally-lives', RALLY, 'fire2');
const SCENES: readonly Scene[] = [
  FROG_SCENE,
  scene('frog-lives-digit', FROG_DIGIT, 'fire'),
  RALLY_SCENE,
  scene('S1, two hits at once', TWO_HITS, 'fire2'),
  scene('S2, a contact that lasts', LASTING, 'fire'),
  scene('S3, one rule', ONE_RULE, 'fire2'),
  scene('a 24-line HUD', TALL_HUD, 'fire2', 24),
  scene('a HUD with no line under its glyphs', LOW_GLYPHS, 'fire2'),
  scene('a walled field', TANKS, 'fire'),
  scene('glyphs as low as they go, over lanes', LOW_FROG, 'fire'),
  scene('glyphs as low as they go, over a wall', LOW_TANKS, 'fire'),
  scene('blue on purple, over lanes', BLUE_FROG, 'fire', 12, BLUE, PURPLE),
  scene('blue on purple, over a field', BLUE_RALLY, 'fire2', 12, BLUE, PURPLE),
];

type Patch = (source: string) => string;

/** Put the frog in the bottom traffic lane with that lane's car on it. */
const squash = (play: LivesPlay) => play.write({ frog_lane: 8, frog_x: 76, traffic_x_8: 78 });
/** Put the puck at the left edge, heading out. */
const miss = (play: LivesPlay) => play.write({ puck_x: 0, puck_vx: 0xff, puck_y: 100 });

/** Play until the game is over, one staged life at a time. The next frame is the first frozen. */
function lose(play: LivesPlay, input: Input = {}): void {
  for (let i = 0; i < 600 && play.over === 0; i += 1) {
    if (play.has('frog_lane')) i % 2 === 0 ? squash(play) : play.write({ frog_lane: 9 });
    else if (play.has('puck_left_touch') && i % 3 === 0) miss(play);
    else if (play.has('tank0_x')) play.write({ tank0_x: i % 2 === 0 ? 108 : 60 });
    play.frame(input);
  }
  if (play.over === 0) throw new Error(`the game did not end: gameOver is ${play.over}`);
}

/** From the first frozen frame: the button up, then down. That second frame restarts. */
function restart(play: LivesPlay, button: 'fire' | 'fire2'): void {
  play.frame();
  play.frame({ [button]: true });
}

// --- taking lives -----------------------------------------------------------

describe('three squashes end the game', () => {
  it('takes one life a contact, and is over in the overscan that took the last', () => {
    const play = new LivesPlay(FROG);
    expect([play.lives, play.over]).toEqual([3, 0]);
    const seen: [number, number][] = [];
    for (let i = 0; i < 3; i += 1) {
      squash(play);
      play.frame();
      seen.push([play.lives, play.over]);
      // The frog is back at the start and the contact is over: no second life.
      if (i < 2) {
        play.frame();
        expect(play.lives).toBe(2 - i);
      }
    }
    expect(seen).toEqual([
      [2, 0],
      [1, 0],
      [0, 1],
    ]);
  });

  it('shows the life a `hits` rule took from the next picture, and red with it', () => {
    const play = new LivesPlay(FROG);
    play.write({ frogs_lives: 1 });
    squash(play);
    const last = play.picture().lines;
    expect(play.over).toBe(1);
    expect(icons(last)).toEqual([95]);
    expect(linesOf(last, RED)).toEqual([]);
    const next = play.picture().lines;
    expect(icons(next)).toEqual([]);
    expect(linesOf(next, RED)).toHaveLength(12);
  });

  it('shows the life a `touches` rule took in that same picture, and red from the next', () => {
    const play = new LivesPlay(RALLY);
    expect(digit(play.picture().lines)).toBe(2);
    for (const [shown, over] of [
      [1, 0],
      [0, 1],
    ]) {
      miss(play);
      play.write({ puck_left_touch: 0 });
      const { lines } = play.picture();
      expect([digit(lines), play.over]).toEqual([shown, over]);
      expect(linesOf(lines, RED)).toEqual([]);
    }
    const { lines } = play.picture();
    expect(digit(lines)).toBe(0);
    expect(linesOf(lines, RED)).toHaveLength(12);
  });
});

/** The digit player 1 draws in a 12-line HUD at y 2, read against the font. */
function digit(lines: readonly Line[]): number {
  const rows = lines.slice(3, 11).map(({ p1 }) => p1.reduce((b, x) => b | (0x80 >> (x - 95)), 0));
  return DIGIT_FONT.findIndex((glyph) => glyph.every((row, i) => row === rows[i]));
}

function twoHits(edit?: Patch): { lives: number; over: number; together: boolean } {
  const play = new LivesPlay(TWO_HITS, edit);
  const flags = () => [play.read('puck_paddle0_hit'), play.read('puck_paddle1_hit')].join('');
  for (let i = 0; i < 60; i += 1) {
    const before = flags();
    play.frame();
    if (flags() === before) continue;
    return { lives: play.lives, over: play.over, together: before === '00' && flags() === '11' };
  }
  throw new Error('the puck never met the paddles');
}

describe('two hits on the last life', () => {
  it('leaves 0 lives and one game over', () => {
    expect(twoHits()).toEqual({ lives: 0, over: 1, together: true });
  });

  it('known positive: a count that wraps at 0 has 255 lives, and no game over', () => {
    const wraps = (source: string) =>
      patch(source, '    beq .sc1_0None            ; none left to take\n', '');
    expect(twoHits(wraps)).toEqual({ lives: 255, over: 0, together: true });
  });
});

// --- while the game is over -------------------------------------------------

describe('nothing moves while over', () => {
  it.each(SCENES)('$name: 300 frames, and no state and no write of the picture changes', (s) => {
    // Silent: a sound that ended the game plays on. sound-behaviour.test.ts has that.
    const play = new LivesPlay(silent(s.text));
    lose(play);
    const state = JSON.stringify(play.state());
    const shown = play.trace();
    expect(shown.split('\n').length).toBeGreaterThan(192);
    const sticks = ['up', 'left', undefined, 'down', 'right'] as const;
    const moved: number[] = [];
    for (let i = 0; i < 300; i += 1) {
      const input = { stick: sticks[i % 5], stick2: sticks[(i + 2) % 5] };
      if (play.trace(input) !== shown || JSON.stringify(play.state()) !== state) moved.push(i);
    }
    expect(moved).toEqual([]);
    expect(play.long()).toEqual([]);
  });

  it.each(SCENES)('$name: and the picture is the last one played, but for the lives', (s) => {
    const play = new LivesPlay(s.text);
    lose(play);
    const first = play.picture().lines.slice(s.hud);
    play.frames(20, { stick: 'up', stick2: 'left' });
    expect(JSON.stringify(play.picture().lines.slice(s.hud))).toBe(JSON.stringify(first));
  });

  it('the same comparison sees a game that is being played move', () => {
    for (const { text } of [FROG_SCENE, RALLY_SCENE]) {
      const play = new LivesPlay(text);
      const first = play.trace();
      expect(play.trace()).not.toBe(first);
    }
  });
});

/** Every way the red bar is not exactly the HUD, in a game's first frozen picture. */
function barProblems(s: Scene, edit?: Patch): string[] {
  const play = new LivesPlay(s.text, edit);
  lose(play);
  const { lines } = play.picture();
  const red = linesOf(lines, s.color);
  const problems: string[] = [];
  const wanted = Array.from({ length: s.hud }, (_, i) => i);
  if (red.join() !== wanted.join()) problems.push(`red on lines ${red.join()}`);
  if (torn(lines).length > 0) problems.push(`the background changes inside ${torn(lines).join()}`);
  return problems;
}

/**
 * In a played frame, the background of each HUD line and of the first line below it.
 * Lanes paint the lines under that one in their own colours.
 */
function playedBackgrounds(s: Scene): (number | null)[] {
  const play = new LivesPlay(s.text);
  if (play.over !== 0) throw new Error('the game is over already');
  return play
    .picture()
    .lines.slice(0, s.hud + 1)
    .map((line) => line.background);
}

const withoutRestore: Patch = (source) =>
  source.replace(
    /^; below the HUD, the scene's own background again\n {4}lda #\$00\n {4}sta COLUBK\n/m,
    '',
  );

describe('the bar is the HUD', () => {
  it.each(SCENES)('$name: exactly its $hud lines, from edge to edge', (s) => {
    expect(barProblems(s)).toEqual([]);
  });

  // S3 is over on its first frame, so it has no played one.
  it.each(SCENES.filter((s) => s.text !== ONE_RULE))(
    '$name: while a game is played, the HUD and the line below it have the scene’s background',
    (s) => {
      expect(playedBackgrounds(s)).toEqual(Array.from({ length: s.hud + 1 }, () => s.background));
    },
  );

  it('known positive: with no restore below the HUD, the red runs on', () => {
    expect(withoutRestore(sourceOf(FROG))).not.toBe(sourceOf(FROG));
    // The lanes' own black line ends it, two lines late: MEASURED by the plan's review.
    expect(barProblems(FROG_SCENE, withoutRestore)).toEqual([
      `red on lines ${Array.from({ length: 14 }, (_, i) => i).join()}`,
    ]);
    expect(barProblems(RALLY_SCENE, withoutRestore)).toEqual([
      `red on lines ${Array.from({ length: 192 }, (_, i) => i).join()}`,
    ]);
  });

  /** Predicted before it was built: docs/kernel-measurements.md. */
  it.each([
    ['frog-lives', FROG_SCENE, 12],
    ['rally-lives', RALLY_SCENE, 12],
    ['two or more lines under the glyphs', SCENES[6], 24],
    ['no line under the glyphs', SCENES[7], 36],
  ])('%s: the background is back by the first line below, at its clock', (_, s, clock) => {
    if (!s) throw new Error('no such scene');
    const { writes } = new LivesPlay(s.text).picture();
    const below = writes.filter((w) => w.name === 'COLUBK' && w.line === FIRST_VISIBLE + s.hud);
    expect(below.map((w) => [w.clock, w.value])).toEqual([[clock, NIGHT]]);
  });

  it("the lanes' entry line is 27 cycles with the restore on it", () => {
    const { writes } = new LivesPlay(FROG).picture();
    const wsync = writes.find((w) => w.name === 'WSYNC' && w.line === FIRST_VISIBLE + 12);
    expect(wsync?.clock).toBe((27 - 1) * 3);
  });

  it('the frog is drawn 3 pixels right of its x, from 0 to 149, as without lives', () => {
    const play = new LivesPlay(FROG);
    const wrong: string[] = [];
    for (let x = 0; x < 150; x += 1) {
      play.write({ frog_x: x });
      const left = play
        .picture()
        .lines.slice(-16)
        .flatMap((line) => line.p0);
      if (Math.min(...left) !== x + 3) wrong.push(`x ${x}: ${Math.min(...left)}`);
    }
    expect(wrong).toEqual([]);
  });
});

// --- the button -------------------------------------------------------------

/** Hold the button from before the end, for 120 frames after it. */
function heldFire(s: Scene, edit?: Patch): { held: number[]; released: number; pressed: number } {
  const play = new LivesPlay(s.text, edit);
  lose(play, { [s.button]: true });
  const held: number[] = [];
  for (let i = 0; i < 120; i += 1) {
    play.frame({ [s.button]: true });
    held.push(play.over);
  }
  play.frame();
  const released = play.over;
  play.frame({ [s.button]: true });
  return { held: [...new Set(held)], released, pressed: play.over };
}

/** `gameOver` starting armed rather than waiting for a release. */
const startsArmed: Patch = (source) =>
  patch(
    source,
    '    lda #1                  ; over, and waiting for the button to be up\n',
    '    lda #2\n',
  );

describe('the button', () => {
  it.each([FROG_SCENE, RALLY_SCENE])('$name: held fire does not restart', (s) => {
    expect(heldFire(s)).toEqual({ held: [1], released: 2, pressed: 0 });
  });

  it('known positive: a game over that starts armed is gone at once', () => {
    expect(heldFire(FROG_SCENE, startsArmed).held).toContain(0);
  });

  it.each([FROG_SCENE, RALLY_SCENE])('$name: fire restarts, once released and pressed', (s) => {
    const play = new LivesPlay(s.text);
    lose(play);
    const seen: number[] = [];
    // Armed by the first frame that finds it up, and for as long as it stays up.
    for (const down of [false, false, false, true]) {
      play.frame({ [s.button]: down });
      seen.push(play.over);
    }
    expect(seen).toEqual([2, 2, 2, 0]);
    expect(play.state()).toEqual(play.declared());
  });

  it.each([FROG_SCENE, RALLY_SCENE])('$name: the other joystick does not restart', (s) => {
    const play = new LivesPlay(s.text);
    lose(play);
    const other = s.button === 'fire' ? 'fire2' : 'fire';
    for (let i = 0; i < 20; i += 1) play.frame({ [other]: i % 2 === 1 });
    expect(play.over).toBe(2);
  });

  it('restart holds the stick: the frog hops only once it has been centred', () => {
    const play = new LivesPlay(FROG);
    lose(play);
    play.frame({ stick: 'up' });
    play.frame({ stick: 'up', fire: true });
    expect(play.over).toBe(0);
    play.frames(5, { stick: 'up' });
    expect(play.read('frog_lane')).toBe(9);
    play.frame();
    play.frame({ stick: 'up' });
    expect(play.read('frog_lane')).toBe(8);
  });
});

// --- the restart ------------------------------------------------------------

/** The flags `hits` rules keep, which a restart frame's own overscan writes again. */
const hitFlags = (play: LivesPlay) => play.game.collisions.map((rule) => rule.debounce);

/** What a restart leaves different from the values declared, with all of it spoilt before. */
function notReset(s: Scene, edit?: Patch): string[] {
  const play = new LivesPlay(s.text, edit);
  lose(play);
  play.frame();
  const declared = play.declared();
  const spoilt = Object.fromEntries(Object.entries(declared).map(([n, v]) => [n, v === 7 ? 9 : 7]));
  play.write(spoilt);
  play.frame({ [s.button]: true });
  if (play.over !== 0) throw new Error('the game did not restart');
  const flags = hitFlags(play);
  return Object.entries(play.state()).flatMap(([name, value]) =>
    value === declared[name] || flags.includes(name) ? [] : [name],
  );
}

/** One restart store taken out: the one between the restart's comment and the arm's end. */
const withoutStore =
  (name: string): Patch =>
  (source) => {
    const from = source.indexOf('; a new game: everything the game declares');
    const to = source.indexOf('\n.blankDone\n') + 1;
    if (from < 0 || to < from) throw new Error('no restart in the source');
    const arm = patch(source.slice(from, to), `    sta ${name}\n`, '');
    return source.slice(0, from) + arm + source.slice(to);
  };

describe('restart resets everything', () => {
  it.each(SCENES.slice(0, 5))('$name: every value the game declares', (s) => {
    expect(notReset(s)).toEqual([]);
  });

  it.each([FROG_SCENE, RALLY_SCENE])('$name, known positive: each store in turn', (s) => {
    const play = new LivesPlay(s.text);
    const names = Object.keys(play.state()).filter((name) => !hitFlags(play).includes(name));
    expect(names.length).toBeGreaterThan(10);
    for (const name of names) expect(notReset(s, withoutStore(name))).toEqual([name]);
  });
});

/** The first pixel of each icon in the HUD, from rows that all agree. */
function icons(lines: readonly Line[], hud = 12): number[] {
  const starts = lines.slice(0, hud).flatMap(({ p1 }) => {
    const first = p1.filter((x) => p1.includes(x + 7) && !p1.includes(x - 1));
    return first.length > 0 ? [first.join()] : [];
  });
  const [one = '', ...rest] = new Set(starts);
  if (rest.length > 0) throw new Error(`the icons' rows disagree: ${starts.join(' / ')}`);
  return one === '' ? [] : one.split(',').map(Number);
}

function restartFrame(edit?: Patch): { icons: number[]; red: number[]; frog: number } {
  const play = new LivesPlay(FROG, edit);
  play.write({ p0_score: 5 });
  lose(play);
  play.frame();
  const { lines } = play.picture({ fire: true });
  return {
    icons: icons(lines),
    red: linesOf(lines, RED),
    frog: Math.min(...lines.slice(-16).flatMap((line) => line.p0)),
  };
}

/** The HUD's set-up, moved from after the gate to before it. */
const setUpFirst: Patch = (source) => {
  const from = source.indexOf("; the HUD's set-up, from the state the rules left");
  const gate = source.indexOf('; vertical-blank: the rules, or what runs instead');
  const end = source.indexOf('    sta WSYNC\n', from) + '    sta WSYNC\n'.length;
  if (from < 0 || gate < 0 || gate > from) throw new Error('no set-up after the gate');
  const line = source.slice(from, end);
  return source.slice(0, gate) + line + source.slice(gate, from) + source.slice(end);
};

describe('FRAME-4: the restart frame draws the new game', () => {
  it('three icons, no red, and the frog where it is declared', () => {
    expect(restartFrame()).toEqual({ icons: [95, 111, 127], red: [], frog: 79 });
  });

  it('known positive: set up before the rules, it has the last game’s lives and bar', () => {
    const { icons: shown, red } = restartFrame(setUpFirst);
    // No copies but the first: NUSIZ1 was chosen for 0 lives.
    expect(shown).toEqual([95]);
    expect(red).toHaveLength(12);
  });

  it('draws the declared positions, and the next frame runs every rule', () => {
    const play = new LivesPlay(RALLY);
    lose(play);
    restart(play, 'fire2');
    expect(play.state()).toEqual(play.declared());
    play.frame();
    expect([play.read('puck_x'), play.read('puck_y')]).toEqual([15, 44]);
  });
});

/** S2: the lives a game restarts with after a contact that outlasted the last one. */
function afterLasting(edit?: Patch): { touching: boolean; lives: number; flag: number } {
  const play = new LivesPlay(LASTING, edit);
  play.write({ frogs_lives: 1 });
  squash(play);
  play.frame();
  if (play.over !== 1) throw new Error('the contact did not end the game');
  const { lines } = play.picture();
  const touching = lines.some((line) => line.p0.some((x) => line.p1.includes(x)));
  play.frame({ fire: true });
  return { touching, lives: play.lives, flag: play.read('frog_traffic_hit') };
}

describe('a contact at the end is not scored in the next game', () => {
  it('S2: three lives after the restart, and no contact', () => {
    expect(afterLasting()).toEqual({ touching: true, lives: 3, flag: 0 });
  });

  it('known positive: contacts kept while over take a life from the new game', () => {
    const kept: Patch = (source) =>
      patch(source, "    sta CXCLR              ; the frozen picture's contacts never count\n", '');
    expect(afterLasting(kept)).toEqual({ touching: true, lives: 2, flag: 1 });
  });
});

/** S3: 40 frames frozen and a restart, and how each ended. */
function oneRule(edit?: Patch): { long: string[]; lives: number; over: number; flag: number } {
  const play = new LivesPlay(ONE_RULE, edit);
  if (play.over === 0) throw new Error('the paddles should touch from the first frame');
  play.frames(40);
  play.frame({ fire2: true });
  const flag = play.read('paddle0_paddle1_hit');
  return { long: play.long(), lives: play.lives, over: play.over, flag };
}

describe('FRAME-1: a one-rule game freezes at 262', () => {
  it('S3: and the restart frame takes the life again, so that game ends too', () => {
    expect(oneRule()).toEqual({ long: [], lives: 0, over: 1, flag: 1 });
  });

  it('known positive: the frozen overscan arm one line short', () => {
    const short: Patch = (source) => {
      const from = source.indexOf('\n.overFrozen\n') + 1;
      const to = source.indexOf('\n.overDone\n') + 1;
      const arm = source.slice(from, to);
      const waits = arm.split('    sta WSYNC\n').length - 1;
      if (from < 0 || waits !== 2) throw new Error(`${waits} lines in the frozen overscan arm`);
      return source.slice(0, to - '    sta WSYNC\n'.length) + source.slice(to);
    };
    expect(oneRule(short).long).toHaveLength(40);
  });

  it("known positive: a `hits` rule's flag not reset, and the contact is not a new one", () => {
    const { lives, over } = oneRule(withoutStore('paddle0_paddle1_hit'));
    expect([lives, over]).toEqual([1, 0]);
  });
});

// --- drawing ----------------------------------------------------------------

describe('icons', () => {
  const FROG_ART = [
    'X......X',
    '.X.XX.X.',
    '..XXXX..',
    '.XXXXXX.',
    '..XXXX..',
    '.X.XX.X.',
    'X......X',
  ];
  const HEART = ['.XX..XX.', 'XXXXXXXX', 'XXXXXXXX', '.XXXXXX.', '..XXXX..', '...XX...'];

  it.each([
    ['eight rows', FROG, [...FROG_ART, '........']],
    ['six rows, and two blank', SHORT_ICON, [...HEART, '........', '........']],
  ])('%s: 3, 2, 1 and 0 of them, 16 pixels apart from x + 3', (_, text, art) => {
    const play = new LivesPlay(text);
    for (const count of [3, 2, 1, 0]) {
      play.write({ frogs_lives: count });
      const { lines } = play.picture();
      const row = (text: string) =>
        [95, 111, 127]
          .slice(0, count)
          .flatMap((x) => [...text].flatMap((c, i) => (c === 'X' ? [x + i] : [])));
      const blank = Array.from({ length: 12 }, () => [] as number[]);
      const wanted = blank.map((none, i) => (i >= 3 && i < 11 ? row(art[i - 3] ?? '') : none));
      expect([count, lines.slice(0, 12).map((line) => line.p1)]).toEqual([count, wanted]);
      // In the lives' own colour, on the scene's background.
      const colours = new Set(lines.slice(0, 12).flatMap((l) => l.p1.map((x) => l.colors[x])));
      expect([...colours]).toEqual(count > 0 ? [0xc8] : []);
    }
  });
});

describe('--static', () => {
  it.each([
    ['frog-lives', FROG, [95, 111, 127]],
    ['frog-lives-digit', FROG_DIGIT, null],
    ['rally-lives', RALLY, null],
  ])('%s: the HUD is the full build’s first, and never red', (_, text, first) => {
    const still = new LivesPlay(text, undefined, true);
    const hud = still.picture().lines.slice(0, 12);
    if (first) expect(icons(hud)).toEqual(first);
    else expect(digit(hud)).toBe(still.game.scene.scores.find((s) => s.lives)?.start);
    expect(hud).toEqual(new LivesPlay(text).picture().lines.slice(0, 12));
    still.frames(50, { fire: true, fire2: true });
    expect(still.picture().lines.slice(0, 12)).toEqual(hud);
    expect(still.long()).toEqual([]);
  });
});

// --- every frame ------------------------------------------------------------

/**
 * What the players do on frame `n`: push about, and press fire now and then. The
 * tanks drive together until they touch, then apart. Rally's puck is put near the left edge every
 * 15 frames, because a try there takes 130 of its own accord.
 */
function playing(play: LivesPlay, n: number): Input {
  const fire = { fire: n % 9 === 0, fire2: n % 11 === 0 };
  if (play.has('tank0_x')) {
    return play.read('tank0_tank1_hit') === 0
      ? { stick: 'right', stick2: 'left', ...fire }
      : { stick: 'left', stick2: 'right', ...fire };
  }
  if (play.has('puck_left_touch') && play.over === 0 && n % 15 === 0) {
    play.write({ puck_x: 4, puck_vx: 0xff });
  }
  const stick = (['up', undefined, 'up', undefined, 'left', undefined, 'right'] as const)[n % 7];
  return { stick, stick2: n % 50 < 25 ? 'left' : 'down', ...fire };
}

describe('FRAME-1: frame length', () => {
  it.each(SCENES)('$name: 262 lines on every frame of 20 whole games', ({ text }) => {
    const play = new LivesPlay(text);
    let [ended, started, before] = [0, 0, play.over];
    for (let n = 0; n < 5_000 && started < 20; n += 1) {
      play.frame(playing(play, n));
      const now = play.over;
      if (now === 1 && before !== 1) ended += 1;
      // S3 is over again by the end of the frame that restarts it.
      if (before === 2 && now !== 2) started += 1;
      before = now;
    }
    expect(started).toBe(20);
    expect(ended).toBeGreaterThanOrEqual(19); // S3's first game is over before frame 0
    expect(play.long()).toEqual([]);
  });

  it('rally-lives with no help: 262 lines on every frame of a game lost at the left edge', () => {
    const play = new LivesPlay(RALLY);
    // Player 2 follows the puck, and player 1 keeps out of its way.
    for (let n = 0; n < 800 && play.over === 0; n += 1) {
      const above = (paddle: string) => play.read('puck_y') > play.read(paddle) - 8;
      play.frame({
        stick: above('paddle0_y') ? 'down' : 'up',
        stick2: above('paddle1_y') ? 'up' : 'down',
      });
    }
    expect([play.lives, play.over]).toEqual([0, 1]);
    restart(play, 'fire2');
    play.frames(5);
    expect([play.lives, play.over]).toEqual([2, 0]);
    expect(play.long()).toEqual([]);
  });

  /** The scene with the longest first rule the compiler takes, asked of the compiler. */
  const longest = (scene: (n: number) => string): number => {
    for (let n = 0; n < 20; n += 1) {
      try {
        build(check(parse(scene(n + 1), 'longest.p1')));
      } catch (error) {
        if (!(error instanceof P1Error)) throw error;
        expect(error.diagnostics.map((d) => d.code)).toEqual(['E706']);
        return n;
      }
    }
    throw new Error('no rule was too long');
  };

  // A first rule as long as a line cannot share one with the region's opening
  // and the test, so its arm takes a line more, and the frozen one is padded to it.
  it.each([
    ['overscan', longHits, '.overLive'],
    ['vertical blank', longTouches, '.blankLive'],
  ])(
    'the longest first rule in %s: 262 lines through play, the end and a restart',
    (_, scene, arm) => {
      const n = longest(scene);
      expect(n).toBeGreaterThan(2);
      const broken = (k: number) => sourceOf(scene(k)).includes(`\n${arm}\n    sta WSYNC `);
      expect([broken(0), broken(n)]).toEqual([false, true]);

      const play = new LivesPlay(scene(n));
      let [restarts, contacts, before] = [0, 0, play.over];
      for (let i = 0; i < 400; i += 1) {
        if (play.over === 0) {
          // Against the left edge and off it; and on paddle 0, for the `hits` rule.
          const at = i % 4;
          play.write(
            at < 2 ? { puck_x: at === 0 ? 0 : 60, puck_vx: 255 } : { puck_x: 12, puck_y: 92 },
          );
        }
        const hit = () => play.has('puck_paddle0_hit') && play.read('puck_paddle0_hit') === 1;
        const apart = !hit();
        play.frame({ fire2: i % 5 === 0 });
        if (apart && hit()) contacts += 1;
        if (before === 2 && play.over === 0) restarts += 1;
        before = play.over;
      }
      expect(restarts).toBeGreaterThan(20);
      // The long `hits` rule really ran: its scene has the rule, the other has none.
      if (scene === longHits) expect(contacts).toBeGreaterThan(20);
      expect(play.long()).toEqual([]);
    },
  );

  it.each(SCENES)('$name: the first whole frame after power-on', ({ text }) => {
    expect(new LivesPlay(text).settled[1]).toBe(262);
  });
});
