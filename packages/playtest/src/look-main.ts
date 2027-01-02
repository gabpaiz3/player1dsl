import { look } from './look-cli.ts';

process.exitCode = look(process.argv.slice(2), (line) => console.log(line));
