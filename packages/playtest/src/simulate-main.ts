import { simulate } from './simulate-cli.ts';
import { playOnCores } from './simulate-cores.ts';

process.exitCode = await simulate(process.argv.slice(2), (line) => console.log(line), playOnCores);
