import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { heldOn, type Moves, readMoves, showHeld } from './look-moves.ts';
import { encodePng, enlarge, type Image, isOurs, type Shown, sheet } from './look-png.ts';
import { Screen } from './look-screen.ts';
import { FIRST_VISIBLE_LINE, FRAME_LINES, LAST_VISIBLE_LINE } from './observe.ts';
import { compile } from './play.ts';

const USAGE =
  'usage: npm run look -- game.p1 --moves moves.txt [--frames 60 | --frames 60-120 [--step 5]] [--out picture.png]';

/** NTSC draws 60 frames a second, near enough (SPEC 3). */
const FRAMES_A_SECOND = 60;
/**
 * The most pictures on a sheet. Four across and six down is 1,320 by 1,328, which whoever looks at it
 * is likely to be shown at its full size. A larger one is made smaller first, and details go.
 */
const MOST_PICTURES = 24;
/** The bit of a file's mode that is off when it is read-only, on Windows too. */
const OWNER_WRITES = 0o200;

/** How large the pictures are, in rows of the file for each line, and how many across. */
function layoutFor(pictures: number): { scale: number; columns: number } {
  if (pictures === 1) return { scale: 3, columns: 1 };
  return pictures <= 4 ? { scale: 2, columns: 2 } : { scale: 1, columns: 4 };
}

/**
 * `npm run look`: play a game from power-on through a file of moves, and save a picture of the
 * last frame, or of the frames asked for. For an agent that tests a game by looking at it:
 * docs/tester-agent.md.
 *
 * It says what a player could know, and nothing from the game's source. Returns the process's
 * exit code: 0 if there is a picture, and 2 if there is not.
 */
export function look(args: readonly string[], print: (line: string) => void): number {
  let removed = '';
  try {
    const { file, options, wrong } = read(args);
    const movesFile = options.get('--moves') ?? '';
    const out = options.get('--out') ?? defaultOut(file, movesFile, options);
    // First, so that a picture left from before is never taken for what this call saw.
    if (makeWay(out)) removed = `\nThe older picture at ${out} was removed`;
    if (wrong !== undefined) throw new Error(`${wrong}\n${USAGE}`);
    if (file === '' || movesFile === '') throw new Error(USAGE);
    const moves = readMoves(textOf(movesFile), movesFile);
    const wanted = framesWanted(options.get('--frames'), options.get('--step'), moves.frames);
    const { image, said } = pictureOf(romOf(file), moves, wanted);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, encodePng(image));
    print(`${out}: ${image.width} by ${image.height}`);
    for (const line of said) print(line);
    return 0;
  } catch (error) {
    print(`${error instanceof Error ? error.message : error}${removed}`);
    return 2;
  }
}

/**
 * A ROM's picture after moves, and what to say of it. Apart from the command, which takes only a
 * game the compiler built, because a ROM written by hand can do what nobody thought to refuse.
 */
export function pictureOf(
  rom: Uint8Array,
  moves: Moves,
  wanted: readonly number[],
): { image: Image; said: string[] } {
  const screen = new Screen(rom);
  const shown: Shown[] = [];
  const end = wanted[wanted.length - 1] ?? 0;
  for (let frame = 0; frame <= end; frame += 1) {
    const picture = screen.frame(heldOn(moves, frame));
    if (wanted.includes(frame)) shown.push({ frame, picture });
  }

  // The 192 lines a game draws on, and any other line that one of these frames drew on.
  const drawnOn = shown.filter(({ picture }) => picture.first >= 0);
  const from = Math.min(FIRST_VISIBLE_LINE, ...drawnOn.map(({ picture }) => picture.first));
  const to = Math.max(LAST_VISIBLE_LINE, ...drawnOn.map(({ picture }) => picture.last));
  const { scale, columns } = layoutFor(shown.length);
  const pictures = shown.map(({ frame, picture }) => ({
    frame,
    image: enlarge(picture, from, to, scale),
  }));
  const [only] = pictures;
  const image = pictures.length === 1 && only ? only.image : sheet(pictures, columns);

  const said = [`lines ${from} to ${to} of the screen`];
  if (pictures.length > 1) said.push(`${columns} across, in this order, each under its number:`);
  for (const { frame, picture } of shown) {
    const seconds = (frame / FRAMES_A_SECOND).toFixed(2);
    said.push(
      `frame ${frame}, ${seconds} s from power-on, held: ${showHeld(heldOn(moves, frame))}`,
    );
    if (picture.lines !== FRAME_LINES) {
      said.push(
        `  it is ${picture.lines} lines and not ${FRAME_LINES}: on a television the picture rolls`,
      );
    }
  }
  said.push(`the moves end on frame ${moves.frames}`);
  return { image, said };
}

/** The arguments, and the first thing wrong with them: what can be read still names a picture. */
function read(args: readonly string[]) {
  const options = new Map<string, string>();
  let file = '';
  let wrong: string | undefined;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? '';
    if (['--moves', '--frames', '--step', '--out'].includes(arg)) {
      i += 1;
      const value = args[i];
      if (value === undefined) wrong ??= `${arg} needs a value`;
      else if (options.has(arg)) wrong ??= `${arg} twice`;
      else options.set(arg, value);
    } else if (arg.startsWith('-') || file !== '') {
      wrong ??= `unknown argument ${arg}`;
    } else {
      file = arg;
    }
  }
  return { file, options, wrong };
}

/** The frames to draw, in order: the last of the moves, one, or a range and a step. */
function framesWanted(range: string | undefined, step: string | undefined, last: number): number[] {
  const [, one, other] = /^(\d+)(?:-(\d+))?$/.exec(range ?? String(last)) ?? [];
  const from = Number(one);
  const to = Number(other ?? one);
  if (one === undefined || from < 1 || to < from) {
    throw new Error(
      `--frames ${range}: write a frame from 1, such as 60, or a range, such as 60-120`,
    );
  }
  if (to > last) throw new Error(`--frames ${range}: the moves end on frame ${last}`);
  if (step !== undefined && !/^[1-9]\d*$/.test(step)) {
    throw new Error(`--step ${step}: write a whole number, 1 or more`);
  }
  if (step !== undefined && other === undefined)
    throw new Error('--step needs a range of --frames');
  const by = Number(step ?? 1);
  const frames = Math.floor((to - from) / by) + 1;
  if (frames > MOST_PICTURES) {
    throw new Error(
      `that is ${frames} pictures, and a sheet holds ${MOST_PICTURES}: --step ${Math.ceil((to - from + 1) / MOST_PICTURES)} fits`,
    );
  }
  return Array.from({ length: frames }, (_, i) => from + i * by);
}

/**
 * Named for the game, the moves and what was asked for, so that two runs do not share a picture.
 * From the arguments alone, so that it is known before anything can be refused.
 */
function defaultOut(file: string, movesFile: string, options: ReadonlyMap<string, string>): string {
  const [game, moves] = [file, movesFile].map((path) => basename(path).replace(/\.\w+$/, ''));
  const step = options.get('--step');
  const which = `${options.get('--frames') ?? 'last'}${step === undefined ? '' : `-by-${step}`}`;
  return `build/look/${game}-${moves}-${which.replace(/[^\w-]/g, '_')}.png`;
}

/**
 * Takes away the picture an earlier call left at a path, and says if there was one. Anything else
 * there is somebody's own and is kept, for `--out *.png` names every picture in a folder.
 */
function makeWay(out: string): boolean {
  if (!out.endsWith('.png')) throw new Error(`--out ${out}: the picture is a .png`);
  let old: Buffer;
  try {
    old = readFileSync(out);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw new Error(`cannot write ${out}: ${(error as Error).message.split(',')[0]}`);
  }
  const why = !isOurs(old)
    ? 'was not made by npm run look'
    : (statSync(out).mode & OWNER_WRITES) === 0
      ? 'is read-only'
      : '';
  if (why !== '') throw new Error(`${out} ${why}, and is kept: give another name with --out`);
  rmSync(out);
  return true;
}

function romOf(file: string): Uint8Array {
  if (!file.endsWith('.p1')) {
    throw new Error(
      `${file}: only a .p1 game can be looked at, and not a .bin or a .asm. The emulator does not ` +
        'model everything that a hand-written ROM can do, and would draw some of it wrongly',
    );
  }
  return compile(textOf(file), file).rom;
}

function textOf(file: string): string {
  let bytes: Buffer;
  try {
    bytes = readFileSync(file);
  } catch (error) {
    // Node's own message says it all, and then the file again.
    throw new Error(`cannot read ${file}: ${(error as Error).message.split(',')[0]}`);
  }
  // English in UTF-16 is every other byte a 0, and UTF-8 text never holds one.
  if (bytes.includes(0)) {
    throw new Error(
      `${file} has UTF-16 text in it, and must be UTF-8. Windows PowerShell writes UTF-16 with > ` +
        'and >>: use Out-File -Encoding utf8, with -Append to add to a file',
    );
  }
  return bytes.toString('utf8');
}
