import { simulate } from './simulate-cli.ts';
import { playOnWorkers } from './simulate-worker.ts';

process.exitCode = await simulate(
  process.argv.slice(2),
  (line) => console.log(line),
  playOnWorkers,
);
