import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { format, parse } from '../src/index.ts';

/**
 * A comment at the end of a line, through `p1 fmt`. Until 2027-01-01 the lexer dropped it, so
 * the command rewrote an author's file without what they had written, and said nothing.
 */

const round = (src: string) => format(parse(src, 't.p1'));
const HEAD = 'game "T"\ntarget ntsc\ncartridge 4k\n';

/** Every `.p1` in the repository's examples and fixtures that `p1 fmt` leaves alone. */
const CANONICAL = ['examples', 'tests/fixtures/p1']
  .flatMap((dir) =>
    readdirSync(dir, { recursive: true, encoding: 'utf8' })
      .filter((name) => name.endsWith('.p1'))
      .map((name) => join(dir, name).replaceAll('\\', '/')),
  )
  .filter((path) => {
    const text = readFileSync(path, 'utf8');
    try {
      return round(text) === text;
    } catch {
      return false; // one that the parser refuses
    }
  });

const isCode = (line: string) => line.trim() !== '' && !line.trim().startsWith('#');
/** The text with a comment of its own at the end of every line of code. */
const annotated = (text: string) =>
  text
    .split('\n')
    .map((line, i) => (isCode(line) ? `${line}  # note ${i + 1}` : line))
    .join('\n');

/** Each kind of line the language has, and a pattern that finds one. */
const KINDS: readonly [string, RegExp][] = [
  ['game', /^game "/],
  ['target', /^target /],
  ['cartridge', /^cartridge /],
  ['palette', /^palette \w+:/],
  ['palette entry', /^ {2}\w+ = \$/],
  ['sprite', /^sprite /],
  ['sprite row', /^ {2}[X.]+ /],
  ['sound', /^sound \w+/],
  ['line of a sound', /^ {2}(low )?tone pitch /],
  ['scene', /^scene /],
  ['background', /^ {2}background /],
  ['band', /^ {2}band /],
  ['lanes', /^ {2}lanes /],
  ['score', /^ {4}score /],
  ['lives', /^ {4}lives /],
  ['playfield', /^ {4}playfield /],
  ['actor', /^ {4}actor \w+ .* at \(/],
  ['lane', /^ {4}lane .*color/],
  ['lane with traffic', /^ {4}lane .* with /],
  ['crosser', /^ {4}actor \w+ .* in \w+ color/],
  ['every frame', /^every frame:/],
  ['hits rule', /^when \w+ hits /],
  ['touches rule', /^when \w+ touches /],
  ['reaches rule', /^when \w+ reaches /],
  ['hops rule', /^when \w+ hops:/],
  ['run out rule', /^when \w+ run out:/],
  ['move', /^ {2}\w+ moves .*(with|by) /],
  ['traffic', /^ {2}traffic moves within /],
  ['hop', /^ {2}\w+ hops with /],
  ['return', /^ {2}\w+ returns to /],
  ['assignment', /^ {2}\w+\.\w+ = /],
  ['addition', /^ {2}score \w+ \+= /],
  ['life taken', /^ {2}lives \w+ -= /],
  ['play', /^ {2}play /],
  ['game over', /^ {2}game over /],
];

describe('a comment at the end of a line', () => {
  it('has a game to be tried on for each kind of line', () => {
    const lines = CANONICAL.flatMap((path) => annotated(readFileSync(path, 'utf8')).split('\n'));
    const missing = KINDS.filter(([, pattern]) => !lines.some((line) => pattern.test(line)));
    expect(missing.map(([kind]) => kind)).toEqual([]);
  });

  it.each(CANONICAL)('LANG-3: stays at the end of every line of %s', (path) => {
    const text = annotated(readFileSync(path, 'utf8'));
    expect(text.match(/# note \d+$/gm)?.length).toBeGreaterThan(5);
    expect(round(text)).toBe(text);
  });

  it('is written two spaces after the line, wherever the author put it', () => {
    const src = `${HEAD.replace('ntsc', 'ntsc# close')}\npalette p:\n    a  =  $0E      #far   \n`;
    const once = round(src);
    expect(once).toBe(`${HEAD.replace('ntsc', 'ntsc  # close')}\npalette p:\n  a = $0E  # far\n`);
    expect(round(once)).toBe(once);
  });

  it('is kept whatever is in it, an empty one too', () => {
    const src = `${HEAD}\npalette p:\n  a = $0E  # "b = 1" # and: more\n  b = $00  #\n`;
    expect(round(src)).toBe(src);
  });

  it('is not begun by a # in a title', () => {
    const src = HEAD.replace('"T"', '"Rally #2"');
    expect(round(src)).toBe(src);
    const noted = src.replace('#2"', '#2"  # the second');
    expect(round(noted)).toBe(noted);
    expect(parse(noted, 't.p1').decls[0]).toMatchObject({
      title: 'Rally #2',
      beside: 'the second',
    });
  });

  it('stays with its own line, beside comments above it and below it', () => {
    const src = [
      HEAD,
      '# above the sprite',
      'sprite s 8x2:  # the sprite',
      '  # above the row',
      '  X.......  # the row',
      '  ......XX',
      '',
      '# above the rule',
      'every frame:  # the rule',
      '  # above the move',
      '  a moves by velocity within f  # the move',
      '',
      '# after everything',
      '',
    ].join('\n');
    expect(round(src)).toBe(src);
  });

  /** The last of two is the one that is used, and `p1 fmt` writes only that one. */
  it('is not lost with the first of two backgrounds', () => {
    const src = `${HEAD}\nscene s:\n  # above one\n  background a  # one\n  # above two\n  background b  # two\n\n  band f:\n    score p0 at (1, 2) digits 1 start 0 color c\n`;
    const once = round(src);
    expect(once).toBe(src.replace('  background a  # one\n', '  # one\n'));
    // A bare `#` beside the first is a comment too.
    const bare = src.replace('a  # one', 'a  #');
    expect(round(bare)).toBe(bare.replace('  background a  #\n', '  #\n'));
    const kept = once.replace('b  # two', 'b  #');
    expect(round(kept)).toBe(kept);
    expect(round(once)).toBe(once);
  });

  /** Found beside the first loss: this one was on a line of its own, and was deleted too. */
  it('is kept above the background as well, the one line that lost those', () => {
    const src = `${HEAD}\nscene s:\n  # night falls\n  background a  # black\n`;
    expect(round(src)).toBe(src);
  });

  it('is kept above every line of every game', () => {
    for (const path of CANONICAL) {
      const text = readFileSync(path, 'utf8');
      const above = text
        .split('\n')
        .flatMap((line, i) =>
          isCode(line) ? [`${/^ */.exec(line)?.[0]}# above ${i + 1}`, line] : [line],
        )
        .join('\n');
      expect(round(above), path).toBe(above);
    }
  });
});
