import { describe, expect, it } from 'vitest';
import { expandScript } from '../src/index.ts';
import { compileRally, playRally, rallyScript } from './support/rally-golden.ts';
import {
  FIELD_TOP,
  overlaps,
  PADDLE_LOWEST,
  PUCK_LOWEST,
  type Shown,
  shown,
  steps,
} from './support/rally-shown.ts';

/**
 * The input script of rally's golden reaches what it claims to.
 *
 * A golden proves something about a rule only if the rule ran while it was being
 * recorded, and a script's notes are not evidence that it did. Everything here
 * is read off the drawn frames of the committed script, played on the ROM the
 * compiler makes today. The frame numbers are pinned because the docs quote
 * them; they count from the first frame after the two that settle, as the
 * golden's own do.
 *
 * Nothing is compared with the golden here, so shortening the script and
 * recording again turns THIS file red, not the comparison.
 */
const script = rallyScript();
const pressed = expandScript(script);
const frames: Shown[] = [...playRally(compileRally().rom, script)].map(({ frame }, i) =>
  shown(frame, `frame ${i}`),
);

const x = frames.map((f) => f.puck.pixel);
const top = frames.map((f) => f.puck.top);
const dx = steps(x);
const dy = steps(top);
const UP = { paddle0: 0x10, paddle1: 0x01 } as const;
const DOWN = { paddle0: 0x20, paddle1: 0x02 } as const;

/** Frames whose picture has the puck and this paddle lighting a pixel in common. */
const contact = (paddle: 'paddle0' | 'paddle1') =>
  frames.flatMap((f, i) => (overlaps(f.puck, f[paddle]) ? [i] : []));

describe("the script behind rally's golden", () => {
  it('moves the puck and both paddles, so nothing below is a still picture', () => {
    expect(dx.slice(0, 30)).toEqual(Array.from({ length: 30 }, () => 1));
    expect(dy.slice(0, 30)).toEqual(Array.from({ length: 30 }, () => -1));
    expect(steps(frames.slice(0, 31).map((f) => f.paddle0.top))).toEqual(
      Array.from({ length: 30 }, () => 1),
    );
    expect(steps(frames.slice(0, 31).map((f) => f.paddle1.top))).toEqual(
      Array.from({ length: 30 }, () => -1),
    );
  });

  /**
   * AT a bound is not enough: a paddle that arrived on the last frame it was
   * pushed has not been stopped by anything. So a bound counts only from frames
   * where the joystick still pushed past it, and the paddle was there already.
   */
  it.each([
    ['paddle0', 'bottom', DOWN.paddle0, PADDLE_LOWEST, 73, 87],
    ['paddle1', 'top', UP.paddle1, FIELD_TOP, 83, 87],
    ['paddle0', 'top', UP.paddle0, FIELD_TOP, 244, 255],
    ['paddle1', 'bottom', DOWN.paddle1, PADDLE_LOWEST, 244, 255],
  ] as const)(
    'holds %s against the %s bound with the joystick still pushing',
    (paddle, _edge, bit, line, from, to) => {
      const held = frames.flatMap((f, i) =>
        i > 0 &&
        ((pressed[i] ?? 0xff) & bit) === 0 &&
        f[paddle].top === line &&
        frames[i - 1]?.[paddle].top === line
          ? [i]
          : [],
      );
      expect(held.length).toBeGreaterThanOrEqual(4);
      expect([held[0], held.at(-1)]).toEqual([from, to]);
    },
  );

  it('holds left and right on both joysticks, and neither paddle moves sideways', () => {
    for (const bit of [0x40, 0x80, 0x04, 0x08]) {
      expect(pressed.filter((swcha) => (swcha & bit) === 0).length).toBeGreaterThan(80);
    }
    expect(new Set(frames.map((f) => `${f.paddle0.pixel},${f.paddle1.pixel}`))).toEqual(
      new Set(['11,136']),
    );
  });

  it.each([
    ['top', FIELD_TOP, 75, -1],
    ['bottom', PUCK_LOWEST, 243, 1],
  ] as const)('bounces the puck off the %s edge', (_edge, line, frame, way) => {
    expect(top.indexOf(line)).toBe(frame);
    expect(dy.slice(frame - 3, frame + 3)).toEqual([way, way, way, -way, -way, -way]);
  });

  it('returns the puck from paddle 1, on a contact of one frame', () => {
    expect(contact('paddle1')).toEqual([133]);
    expect(dx.slice(130, 136)).toEqual([1, 1, 1, -1, -1, -1]);
  });

  /**
   * The long contact. Three frames of overlap and ONE reversal: a rule without
   * its debounce would turn the puck round again on the second.
   */
  it('returns it from paddle 0 once, over a contact held for three frames', () => {
    expect(contact('paddle0')).toEqual([333, 334, 335]);
    expect(dx.slice(330)).toEqual([-1, -1, -1, 1, 1, 1, 1, 1, 1]);
  });

  it.each([
    ['right', 72, 150, [0, 0], [1, 0]],
    ['left', 269, 3, [1, 0], [1, 1]],
  ] as const)('misses on the %s, scores it and serves', (_side, frame, last, before, after) => {
    expect([x[frame - 1], x[frame]]).toEqual([last, 77]);
    expect(frames[frame - 1]?.score).toEqual(before);
    expect(frames[frame]?.score).toEqual(after);
  });

  it('does all of that and no more: two serves, and one score each', () => {
    expect(dx.flatMap((d, i) => (Math.abs(d) > 1 ? [i + 1] : []))).toEqual([72, 269]);
    expect(frames.at(-1)?.score).toEqual([1, 1]);
  });
});
