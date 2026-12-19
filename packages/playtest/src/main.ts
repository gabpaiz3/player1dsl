import { playtest } from './cli.ts';

process.exitCode = playtest(process.argv.slice(2), (line) => console.log(line));
