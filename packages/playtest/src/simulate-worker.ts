/**
 * A long run on several cores. Each worker compiles the same text and plays the
 * fixtures it is handed, and they come back in the order asked for, so the result
 * is the same on one core or twelve. Only the command uses this.
 */

import { availableParallelism } from 'node:os';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { compile } from './play.ts';
import { type Fixture, type Players, playFixture, type Score } from './simulate.ts';
import { RALLY_PLAYERS } from './simulate-rally.ts';

/** Every game somebody has written players for. */
export const PLAYERS: Readonly<Record<string, Players>> = { rally: RALLY_PLAYERS };

/** The game and whose players play it, in a form that can be sent to a worker. */
export interface Job {
  readonly text: string;
  readonly file: string;
  readonly players: string;
}

/** Marks a worker's data as a job, and so the worker as one of these. */
const OURS = 'player1dsl-simulate';

export type PlayAll = (job: Job, fixtures: readonly Fixture[]) => Promise<Score[]>;

function playerOf({ text, file, players }: Job): (fixture: Fixture) => Score {
  const who = PLAYERS[players];
  if (!who) throw new Error(`no players called "${players}"`);
  const subject = compile(text, file);
  return (fixture) => playFixture(subject, who, fixture);
}

/** All of them here, one after another. */
export const playHere: PlayAll = async (job, fixtures) => fixtures.map(playerOf(job));

/** Shared out, one fixture at a time, over all but two of the cores. */
export const playOnWorkers: PlayAll = async (job, fixtures) => {
  const scores: Score[] = [];
  let next = 0;
  const run = () =>
    new Promise<void>((resolve, reject) => {
      const worker = new Worker(new URL(import.meta.url), {
        workerData: { [OURS]: job },
        execArgv: ['--import', 'tsx'],
      });
      const give = (): void => {
        const at = next;
        next += 1;
        const fixture = fixtures[at];
        if (!fixture) {
          worker.terminate().then(() => resolve(), reject);
          return;
        }
        worker.once('message', (score: Score) => {
          scores[at] = score;
          give();
        });
        worker.postMessage(fixture);
      };
      worker.once('error', reject);
      give();
    });
  const workers = Math.min(Math.max(1, availableParallelism() - 2), fixtures.length);
  await Promise.all(Array.from({ length: workers }, run));
  return scores;
};

// Only in a worker started above: a test runner may load this file in one of its own.
const ours: Job | undefined = isMainThread ? undefined : workerData?.[OURS];
if (ours && parentPort) {
  const port = parentPort;
  const play = playerOf(ours);
  port.on('message', (fixture: Fixture) => port.postMessage(play(fixture)));
}
