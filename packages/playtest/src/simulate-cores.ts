/**
 * A long run on several cores. Each process compiles the same text and plays the
 * fixtures it is handed, and they come back in the order asked for, so the result is
 * the same on one core or twelve. Only the command uses this.
 *
 * Processes and not worker threads, because when this was written CI ran Node 20,
 * where a thread could not be started from a TypeScript file. CI now runs Node 24.
 * There, Node's own type stripping still cannot start one: the packages use
 * parameter properties, which it refuses (ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX). A
 * thread whose parent runs under tsx can, as `npm run simulate` does.
 */

import { fork } from 'node:child_process';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { compile } from './play.ts';
import { type Fixture, type Players, playFixture, type Score } from './simulate.ts';
import { RALLY_PLAYERS } from './simulate-rally.ts';

/** Every game somebody has written players for. */
export const PLAYERS: Readonly<Record<string, Players>> = { rally: RALLY_PLAYERS };

/** The game and whose players play it, in a form that can be sent to a process. */
export interface Job {
  readonly text: string;
  readonly file: string;
  readonly players: string;
}

export type PlayAll = (job: Job, fixtures: readonly Fixture[]) => Promise<Score[]>;

function playerOf({ text, file, players }: Job): (fixture: Fixture) => Score {
  const who = PLAYERS[players];
  if (!who) throw new Error(`no players called "${players}"`);
  const subject = compile(text, file);
  return (fixture) => playFixture(subject, who, fixture);
}

/** All of them here, one after another. */
export const playHere: PlayAll = async (job, fixtures) => fixtures.map(playerOf(job));

/** The argument that says this file was started by `playOnCores`, and not imported. */
const OURS = 'play-fixtures';

/**
 * Shared out, one fixture at a time, over all but two of the cores, or over `most`
 * processes where that is fewer. The order the scores come back in is the order asked.
 */
export const playOnCores = async (
  job: Job,
  fixtures: readonly Fixture[],
  most = Number.POSITIVE_INFINITY,
): Promise<Score[]> => {
  const scores: Score[] = [];
  let next = 0;
  const run = () =>
    new Promise<void>((resolve, reject) => {
      const child = fork(fileURLToPath(import.meta.url), [OURS], { execArgv: ['--import=tsx'] });
      let at = -1;
      const give = (): void => {
        at = next;
        next += 1;
        const fixture = fixtures[at];
        if (fixture) child.send(fixture);
        else child.disconnect(); // and with nobody to listen to, it ends
      };
      child.on('message', (score) => {
        scores[at] = score as Score;
        give();
      });
      child.once('error', reject);
      child.once('exit', (code) => {
        if (code === 0 && at >= fixtures.length) resolve();
        else reject(new Error(`a process playing games stopped with code ${code}`));
      });
      child.send(job);
      give();
    });
  const processes = Math.min(Math.max(1, availableParallelism() - 2), most, fixtures.length);
  await Promise.all(Array.from({ length: processes }, run));
  return scores;
};

if (process.argv[2] === OURS) {
  // The job first, and then fixtures.
  let play: ((fixture: Fixture) => Score) | null = null;
  process.on('message', (message) => {
    if (play) process.send?.(play(message as Fixture));
    else play = playerOf(message as Job);
  });
}
