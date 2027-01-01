import { readFileSync } from 'node:fs';
import type { GameIr } from '@player1dsl/compiler';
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

  // SPEC 4.4, as PR 69 is to have it: an icon shorter than 8 rows has its first row on the
  // line of a digit's first row, with the missing rows blank below it.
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
