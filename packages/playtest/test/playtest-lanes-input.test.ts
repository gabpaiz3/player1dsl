import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { hop, IDLE, plan, type Subject, soak } from '../src/index.ts';
import {
  compileFile,
  RALLY,
  SOAK_FRAMES,
  SOAK_SEED,
  SOAK_TIMEOUT,
  TANK,
} from './support/playtest-corpus.ts';

const sha256 = (text: string) => createHash('sha256').update(text).digest('hex');

/** A plan as text. A `Map` stringifies as `{}`, so each start is spread into pairs first. */
const planned = (subject: Subject) =>
  JSON.stringify(
    plan(subject, SOAK_SEED, SOAK_FRAMES).map((run) => ({
      ...run,
      start: run.start && [...run.start],
    })),
  );

/**
 * Lanes must change nothing for the two games that came before them (lane-crossing
 * design, "The work, in phases": tank-arena and rally stay byte-identical, and so
 * do their playtest plans). These digests were printed by running this file on the
 * unmodified playtester, at `d962eb7` (whose `packages/` are `20e68ae`'s), before lane crossing phase F changed any of
 * `packages/playtest/src`: the same runs from the same seed, and the same events.
 */
describe('tank-arena and rally play as they did before lanes', () => {
  it.each([
    [
      'tank-arena',
      TANK,
      '3fdf7988377d4a14621d5592258593eb873c93d441a6fd746c09fc3b7cb94525',
      'a068033e9df8c418e14111eba9611df25427ecfca48b7abeca8928ef200e221e',
    ],
    [
      'rally',
      RALLY,
      'bb748dc38d95d137bda4e815f8eba175921889e2f2e6e4a7aa1c78ab49f49086',
      '17ed0050a365a185133711e3aaf1ec3ee600d9f44304a5e4bccef2e99818e7c0',
    ],
  ])(
    '%s: the same plan and the same events from seed 1',
    (_, file, plannedDigest, eventsDigest) => {
      const subject = compileFile(file);
      const result = soak(subject, SOAK_SEED, SOAK_FRAMES);
      expect(result.failure).toBeNull();
      const events = JSON.stringify([...result.events].sort());
      expect([sha256(planned(subject)), sha256(events)]).toEqual([plannedDigest, eventsDigest]);
    },
    SOAK_TIMEOUT,
  );
});

describe('one hop, as input', () => {
  // A ROM run cannot catch a malformed `hop`: both sides are given the same input.
  const UP = { ...IDLE, up: true };
  it('is the press for its frames, then the stick centred for its own', () => {
    expect(hop('up', 2, 3)).toEqual([UP, UP, IDLE, IDLE, IDLE]);
  });

  it('presses every direction it is given together, for one frame each by default', () => {
    expect(hop(['up', 'right'])).toEqual([{ ...UP, right: true }, IDLE]);
  });
});
