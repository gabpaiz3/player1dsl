/**
 * Everything the simulated players know about rally, and about any game with its
 * actors: two paddles that go up and down and a puck to be met. `simulate.ts` has
 * the rest, and knows none of these names.
 */

import type { Players } from './simulate.ts';

export const RALLY_PLAYERS: Players = {
  seats: [
    {
      name: 'left',
      stick: 'joystick1',
      moves: 'paddle0_y',
      more: 'up',
      less: 'down',
      score: 'p0_score',
      returned: 'puck_paddle0_hit',
    },
    {
      name: 'right',
      stick: 'joystick2',
      moves: 'paddle1_y',
      more: 'up',
      less: 'down',
      score: 'p1_score',
      returned: 'puck_paddle1_hit',
    },
  ],
  reads: ['puck_y', 'puck_vx', 'puck_vy'],

  /**
   * Meet the puck with the middle of the paddle. It is carried forward in a straight
   * line from where it was seen: a player that chases where it WAS returns almost
   * nothing. A bounce it has not seen yet still fools it, as it might a person.
   */
  intercept(seen, ahead, seat, court) {
    const paddle = seat === 0 ? 'paddle0' : 'paddle1';
    const coming = seen('puck_vx') === (seat === 0 ? -1 : 1);
    if (!coming) {
      const { top, bottom } = court.rests(paddle);
      return { coming, at: Math.round((top + bottom) / 2) };
    }
    const { top, bottom } = court.rests('puck');
    const y = seen('puck_y') + ahead * seen('puck_vy');
    const inside = Math.min(Math.max(y, Math.min(top, bottom)), Math.max(top, bottom));
    // Both are placed by their top row, and a larger y is higher.
    return { coming, at: inside + ((court.height(paddle) - court.height('puck')) >> 1) };
  },
};
