import { describe, expect, it } from 'vitest';
import { edit, read } from './support/lane-scenes.ts';
import { codeLines, SILENT_TANK, silent } from './support/silent.ts';

/**
 * The silent games the tests use, held to the games they are made from.
 *
 * `tank-arena-silent.p1` stands in for the example where a ROM is compared with the
 * hand-written one. If the two drifted apart, the example could change and nothing would
 * hold the change to that ROM.
 */
const EXAMPLE = read('examples/tank-arena/tank-arena.p1');
const FIXTURE = codeLines(read(SILENT_TANK));
const HIT = 'when tank0 hits tank1:\n';

/** The example with one more sound, on top of any it has. */
const louder = edit(
  edit(
    EXAMPLE,
    '\nscene arena:',
    '\n# A comment.\nsound extra channel 1:\n  # And one.\n  noise pitch 9 volume 9 for 9 frames\n\nscene arena:',
  ),
  HIT,
  `${HIT}  play extra\n`,
);

describe('tank-arena-silent.p1', () => {
  it('is the example with its sounds taken out, apart from comments', () => {
    expect(FIXTURE.length).toBeGreaterThan(30);
    expect(codeLines(silent(EXAMPLE))).toEqual(FIXTURE);
  });

  it('still is when the example has one more sound', () => {
    expect(codeLines(louder)).not.toEqual(FIXTURE);
    expect(codeLines(silent(louder))).toEqual(FIXTURE);
  });

  it.each([
    ['a tank starts a line higher', 'at (40, 120)', 'at (40, 121)'],
    ['a tank is another red', 'red = $46', 'red = $44'],
    ['a row of the art', '  XX....XX\n', '  XX...XXX\n'],
    ['the other player scores', '  score p0 += 1\n', '  score p1 += 1\n'],
    ['a rule is gone', '  tank1 moves with joystick2 speed 1 within field\n', ''],
    ['a rule is added', HIT, `when tank0 touches field left:\n  score p1 += 1\n\n${HIT}`],
  ])('known positive: %s in the example alone', (_, from, to) => {
    expect(codeLines(silent(edit(EXAMPLE, from, to)))).not.toEqual(FIXTURE);
  });
});

/** Each pair was written apart, so this is the helper held to something it did not make. */
describe('a game with its sounds taken out', () => {
  it.each([
    ['sounds.p1', 'lives/frog-lives.p1', 19],
    ['sounds-field.p1', 'rally-surface.p1', 12],
  ])('%s is %s', (loud, quiet, lines) => {
    const [with_, without] = [loud, quiet].map((name) => read(`tests/fixtures/p1/${name}`));
    const left = codeLines(silent(with_ ?? ''));
    expect(codeLines(with_ ?? '').length - left.length).toBe(lines);
    expect(left).toEqual(codeLines(silent(without ?? '')));
  });

  it.each([
    ['a sound', '\nsound a:\n\n  tone pitch 1 volume 1 for 1 frames\n', 'sound a:'],
    ['a play', 'when a hits b:\n  play c d\n', '  play c d'],
    ['a hops rule', 'when a hops:\n  play c\n', 'when a hops:'],
  ])('is never one that still has %s', (_, text, left) => {
    expect(() => silent(text)).toThrow(`a sound is left in the game: "${left}"`);
  });
});
