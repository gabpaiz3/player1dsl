import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { heldOn, readMoves, showHeld } from './look-moves.ts';
import { encodePng, enlarge, type Shown, sheet } from './look-png.ts';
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
  try {
    for (const line of picture(args)) print(line);
    return 0;
  } catch (error) {
    print(error instanceof Error ? error.message : String(error));
    return 2;
  }
}

function picture(args: readonly string[]): string[] {
  const { file, options } = read(args);
  const movesFile = options.get('--moves');
  if (!file || !movesFile) throw new Error(USAGE);
  const moves = readMoves(textOf(movesFile), movesFile);
  const wanted = framesWanted(options.get('--frames'), options.get('--step'), moves.frames);
  const out = options.get('--out') ?? defaultOut(file, wanted);
  if (!out.endsWith('.png')) throw new Error(`--out ${out}: the picture is a .png`);

  const screen = new Screen(romOf(file));
  const shown: Shown[] = [];
  const end = wanted[wanted.length - 1] ?? 0;
  for (let frame = 0; frame <= end; frame += 1) {
    const drawn = screen.frame(heldOn(moves, frame), wanted.includes(frame));
    if (drawn) shown.push({ frame, picture: drawn });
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
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, encodePng(image));

  const size = `${image.width} by ${image.height}`;
  const said = [`${out}: ${size}, lines ${from} to ${to} of the screen`];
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
  return said;
}

function read(args: readonly string[]): { file?: string; options: Map<string, string> } {
  const options = new Map<string, string>();
  let file: string | undefined;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? '';
    if (['--moves', '--frames', '--step', '--out'].includes(arg)) {
      i += 1;
      const value = args[i];
      if (value === undefined) throw new Error(`${arg} needs a value\n${USAGE}`);
      if (options.has(arg)) throw new Error(`${arg} twice\n${USAGE}`);
      options.set(arg, value);
    } else if (arg.startsWith('-') || file !== undefined) {
      throw new Error(`unknown argument ${arg}\n${USAGE}`);
    } else {
      file = arg;
    }
  }
  return file === undefined ? { options } : { file, options };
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

function defaultOut(file: string, frames: readonly number[]): string {
  const name = basename(file).replace(/\.\w+$/, '');
  const [first, second] = frames;
  if (second === undefined) return `build/look/${name}-${first}.png`;
  return `build/look/${name}-${first}-${frames[frames.length - 1]}-by-${second - (first ?? 0)}.png`;
}

function romOf(file: string): Uint8Array {
  if (file.endsWith('.p1')) return compile(textOf(file), file).rom;
  if (file.endsWith('.bin')) return new Uint8Array(bytesOf(file));
  throw new Error(`${file}: write a .p1 or a .bin`);
}

const textOf = (file: string) => bytesOf(file).toString('utf8');

function bytesOf(file: string): Buffer {
  try {
    return readFileSync(file);
  } catch (error) {
    // Node's own message says it all, and then the file again.
    throw new Error(`cannot read ${file}: ${(error as Error).message.split(',')[0]}`);
  }
}
