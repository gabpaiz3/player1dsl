import { variants } from './variants-cli.ts';

process.exitCode = variants(process.argv.slice(2), (line) => console.log(line));
