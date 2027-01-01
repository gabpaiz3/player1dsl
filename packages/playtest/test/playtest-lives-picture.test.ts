import { readFileSync } from 'node:fs';
import type { GameIr } from '@player1dsl/compiler';
import { Present } from '@player1dsl/emulator';
import { describe, expect, it } from 'vitest';
import {
  type Disagreement,
  IDLE,
  Interpreter,
  type Observed,
  Picture,
  type Plannable,
  type Sticks,
} from '../src/index.ts';
import { edited } from './support/playtest-corpus.ts';
import {
  FROG_DIGIT,
  FROG_LIVES,
  RALLY_LIVES,
  readFixture,
  readGame,
} from './support/playtest-lives.ts';

/**
 * The picture a game with lives should have, with no ROM: what `Picture` says it wanted,
 * held against an empty frame. Expected pixels and lines are worked out by hand from the
 * fixtures and SPEC: a score's first row is the band's line 1 + y (line 43 here), and a
 * player's first pixel is x + 3, so lives at x 92 start at pixel 95.
 */

const still: Sticks = { joystick1: IDLE, joystick2: IDLE };
const fire: Sticks = { joystick1: { ...IDLE, fire: true }, joystick2: { ...IDLE, fire: true } };

const LINES = 262;
const NOTHING: Observed = {
  result: 'no frame',
  presence: new Uint8Array(LINES * 160),
  colours: new Int16Array(LINES * 3).fill(-1),
  background: new Int16Array(LINES).fill(-1),
  playfieldModes: new Int16Array(LINES).fill(-1),
  unblanked: new Uint8Array(LINES),
};

const pictureOf = ({ game, ledger, bindings }: Plannable) =>
  new Picture(game, ledger.rows, bindings);

/** Everything the picture of this state should hold, as disagreements with nothing. */
function wanted(subject: Plannable, state: Interpreter): Disagreement[] {
  const picture = pictureOf(subject);
  picture.expect(state);
  return picture.compare(NOTHING);
}

function lives(subject: Plannable, left: number, ir: GameIr = subject.game): Interpreter {
  const state = new Interpreter(ir, subject.ledger.rows);
  state.set(ir.runOut?.variable ?? '', left);
  return state;
}

/** [line, pixels] for each line an object's label is on. */
const drawn = (found: readonly Disagreement[], what: string) =>
  found.filter((d) => d.what === what).map((d) => [d.line, d.expected]);

/** The background of every visible line, as runs: [first, last, colour]. */
function background(subject: Plannable, state: Interpreter): (readonly [number, number, string])[] {
  const runs: [number, number, string][] = [];
  for (const { what, line = -1, expected } of wanted(subject, state)) {
    if (what !== 'COLUBK') continue;
    const last = runs.at(-1);
    if (last && last[1] === line - 1 && last[2] === expected) last[1] = line;
    else runs.push([line, line, expected]);
  }
  return runs;
}

describe('lives as icons', () => {
  const frog = readFixture(FROG_LIVES);
  const WHO = 'P1 (lives frogs)';

  // SPEC 4.4: "the sprite is drawn once for each life left, 16 pixels apart, the first
  // where a score at `X` would be; at 0 lives, nothing is drawn."
  it('draws one frog for each life left, 16 pixels apart', () => {
    expect(drawn(wanted(frog, lives(frog, 1)), WHO)).toEqual([
      [43, 'pixels 95, 102'],
      [44, 'pixels 96, 98-99, 101'],
      [45, 'pixels 97-100'],
      [46, 'pixels 96-101'],
      [47, 'pixels 97-100'],
      [48, 'pixels 96, 98-99, 101'],
      [49, 'pixels 95, 102'],
    ]);
    expect(drawn(wanted(frog, lives(frog, 2)), WHO)[2]).toEqual([45, 'pixels 97-100, 113-116']);
    expect(drawn(wanted(frog, lives(frog, 3)), WHO)[0]).toEqual([
      43,
      'pixels 95, 102, 111, 118, 127, 134',
    ]);
    expect(drawn(wanted(frog, lives(frog, 0)), WHO)).toEqual([]);
  });

  // SPEC 4.4: "The sprite's first row is on the line of a digit's first row, and where it
  // has fewer than 8 rows, the missing ones are blank lines below it."
  it('starts a short icon on a digit`s first line', () => {
    const text = edited(
      edited(readFileSync(FROG_LIVES, 'utf8'), 'icon frog', 'icon dot'),
      '\nscene crossing:',
      '\nsprite dot 8x3:\n  XX......\n  X.......\n  ......XX\n\nscene crossing:',
    );
    const short = readGame(text, 'short.p1');
    expect(drawn(wanted(short, lives(short, 1)), WHO)).toEqual([
      [43, 'pixels 95-96'],
      [44, 'pixels 95'],
      [45, 'pixels 101-102'],
    ]);
  });
});

describe('lives as a digit', () => {
  // SPEC 4.4: "the lives are one digit, in any game"; 4.3, item 3: "no lives shown or the
  // digit 0". The font's 5 and 0, at x 92 + 3.
  it.each([
    ['frog-lives-digit', FROG_DIGIT, 'P1 (lives frogs)'],
    ['rally-lives', RALLY_LIVES, 'P1 (lives tries)'],
  ])('draws the font`s digit where a score would be: %s', (_, file, who) => {
    const game = readFixture(file);
    // A score of the same value, whose digits the corpus games hold to ROMs every frame.
    for (const left of [0, 1, 5, 9]) {
      const state = lives(game, left);
      state.set('p0_score', left);
      const found = wanted(game, state);
      const digit = drawn(found, who);
      const score = drawn(found, 'P0 (score p0)');
      expect(score.length).toBeGreaterThan(5);
      const moved = score.map(([line, pixels]) => [
        line,
        String(pixels).replace(/\d+/g, (x) => String(Number(x) + 92 - 60)),
      ]);
      expect(digit).toEqual(moved);
    }
  });
});

/*
 * SPEC 4.3: "The lives' own colour is allowed...without [icons], the digit 0 cannot be
 * seen." So while the game is over in that colour, a ROM that draws the 0 and one that
 * draws nothing show the same picture, and both are right.
 */
describe('a digit 0 in the game over`s own colour', () => {
  const P1 = 0x02; // Present.P1, held to the emulator's own below
  const GREEN = 0xc8;
  const WHITE = 0x0e;
  /** The font's 0, at x 95, on lines 43 to 50. */
  const ZERO = Array.from({ length: 8 }, (_, row) =>
    (row === 0 || row === 7 ? [2, 3, 4, 5] : [1, 2, 5, 6]).map((x) => 95 + x),
  );

  /** The lives' band as a ROM might draw it: P1's pixels, their colour, and the background. */
  function band(pixels: readonly (readonly number[])[], colour: number, background: number) {
    const seen = {
      ...NOTHING,
      presence: new Uint8Array(LINES * 160),
      colours: new Int16Array(LINES * 3).fill(-1),
      background: new Int16Array(LINES).fill(-1),
    };
    seen.background.fill(background, 40, 52);
    pixels.forEach((row, i) => {
      for (const x of row) seen.presence[(43 + i) * 160 + x] = P1;
      if (row.length > 0) seen.colours[(43 + i) * 3 + 1] = colour;
    });
    return seen;
  }

  /** What is wrong with the lives in that band, when the game is over in `over`. */
  function wrong(
    over: 'green' | 'red',
    seen: Observed,
    left = 0,
    digit: 'green' | 'night' = 'green',
  ): string[] {
    const red = edited(readFileSync(FROG_DIGIT, 'utf8'), 'over color red', `over color ${over}`);
    const text = edited(red, 'start 5 color green', `start 5 color ${digit}`);
    const game = readGame(text, 'over.p1');
    const state = lives(game, left);
    state.afterPicture(() => false); // at 0, the game is over
    state.beforePicture(still);
    expect(state.kind).toBe(left === 0 ? 'over' : 'played');
    const picture = pictureOf(game);
    picture.expect(state);
    return picture
      .compare(seen)
      .filter(({ line = -1 }) => line >= 40 && line <= 51)
      .map(({ what }) => what)
      .filter((what) => ['P1 (lives frogs)', 'COLUP1', 'COLUBK'].includes(what));
  }

  it('is right drawn, and right left out', () => {
    expect(P1).toBe(Present.P1);
    expect(wrong('green', band(ZERO, GREEN, GREEN))).toEqual([]);
    expect(wrong('green', band([], GREEN, GREEN))).toEqual([]);
  });

  it('is wrong in any colour that can be seen', () => {
    expect(wrong('green', band(ZERO, WHITE, GREEN))).toEqual(Array(8).fill('COLUP1'));
    expect(wrong('green', band(ZERO, GREEN, 0))).toContain('COLUBK');
  });

  // The score's own 0, in white, is at x 63: on line 43, pixels 65 to 68.
  it('is no excuse where something that shows is at the same pixel', () => {
    const extra = (x: number) => ZERO.map((row, i) => (i === 0 ? [...row, x] : row));
    expect(wrong('green', band(extra(80), GREEN, GREEN))).toEqual([]);
    expect(wrong('green', band(extra(64), GREEN, GREEN))).toEqual([]);
    expect(wrong('green', band(extra(65), GREEN, GREEN))).toEqual(['P1 (lives frogs)']);
  });

  it('may not be left out where it can be seen', () => {
    expect(wrong('red', band(ZERO, GREEN, 0x46))).toEqual([]);
    expect(wrong('red', band([], GREEN, 0x46))).toHaveLength(8);
    // Nor drawn in the bar's colour, where the author's was another.
    expect(wrong('red', band(ZERO, 0x46, 0x46))).toHaveLength(8);
  });

  it('is an exception for a game that is over, and no other', () => {
    // A life left, on a green background that should be black: the digit is still asked for.
    expect(wrong('green', band([], GREEN, GREEN), 5)).toContain('P1 (lives frogs)');
    // A digit in the scene's own black, while a game is played: still held to the pixel.
    expect(wrong('green', band([], 0, 0), 5, 'night')).toContain('P1 (lives frogs)');
  });

  it('is an exception for the lives` band, and no other', () => {
    // A frog in its lane's own colour, in a game that is over: still held to the pixel.
    const text = edited(
      readFileSync(FROG_LIVES, 'utf8'),
      'in start color green',
      'in start color grass',
    );
    const game = readGame(text, 'grass.p1');
    const state = lives(game, 0);
    state.afterPicture(() => false);
    state.beforePicture(still);
    expect(state.kind).toBe('over');
    const seen = { ...NOTHING, background: new Int16Array(LINES).fill(0xd2) };
    const picture = pictureOf(game);
    picture.expect(state);
    expect(drawn(picture.compare(seen), 'P0 (frog)')).toHaveLength(7);
  });
});

describe('the background of the lives` band', () => {
  const BLACK = '$00';
  const RED = '$46';

  /** Loses the last life, and gives the state between the halves of each frame after. */
  function ending(subject: Plannable, state: Interpreter, inputs: readonly Sticks[]) {
    return inputs.map((sticks, i) => {
      state.beforePicture(sticks);
      const seen = { kind: state.kind, runs: background(subject, state) };
      state.afterPicture(() => i === 0);
      return seen;
    });
  }

  // 4.3, item 3: "The background of the band that holds the lives is `C` on every line of
  // that band, and on no other line." Item 2: "The frame's own picture is an ordinary
  // one". Item 5: "with the scene's own background behind the lives."
  it('is red on lines 40 to 51 of a frog game that is over, and nowhere else', () => {
    const frog = readFixture(FROG_LIVES);
    const seen = ending(frog, lives(frog, 1), [still, still, still, fire, still]);
    expect(seen.map(({ kind }) => kind)).toEqual(['played', 'over', 'over', 'restart', 'played']);
    const [last, over, still2, restart, next] = seen.map(({ runs }) => runs);
    // Two lines of the scene's background follow the HUD, and one black: all $00 here.
    expect(last?.[0]).toEqual([40, 54, BLACK]);
    expect(over?.slice(0, 2)).toEqual([
      [40, 51, RED],
      [52, 54, BLACK],
    ]);
    expect(over?.slice(2)).toEqual(last?.slice(1));
    expect(last?.length).toBeGreaterThan(10); // the lanes' own colours were there
    expect(still2).toEqual(over);
    expect(restart).toEqual(last);
    expect(next).toEqual(last);
  });

  it('is black in the picture of a frame whose touches rule took the last try', () => {
    const rally = readFixture(RALLY_LIVES);
    const state = lives(rally, 1);
    state.set('puck_x', 1);
    state.set('puck_vx', -1);
    const seen = ending(rally, state, [still, still, fire]);
    expect(seen).toEqual([
      { kind: 'played', runs: [[40, 231, BLACK]] },
      {
        kind: 'over',
        runs: [
          [40, 51, RED],
          [52, 231, BLACK],
        ],
      },
      { kind: 'restart', runs: [[40, 231, BLACK]] },
    ]);
  });

  // 4.3: "without bit 0, which it ignores".
  it('is the colour as the console shows it', () => {
    const rally = readFixture(RALLY_LIVES);
    const { runOut } = rally.game;
    if (!runOut) throw new Error('rally-lives has no run out rule');
    const odd = { ...rally, game: { ...rally.game, runOut: { ...runOut, color: 0x47 } } };
    const state = lives(odd, 0);
    state.afterPicture(() => false);
    state.beforePicture(still);
    expect(background(odd, state)[0]).toEqual([40, 51, RED]);
  });
});
