import { simulate } from './simulate-cli.ts';
import { playOnCores, playRoadsOnCores } from './simulate-cores.ts';

const print = (line: string) => console.log(line);
process.exitCode = await simulate(process.argv.slice(2), print, playOnCores, playRoadsOnCores);
