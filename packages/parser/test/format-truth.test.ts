import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { format, lex, P1Error, type Program, parse, sameProgram } from '../src/index.ts';

/**
 * LANG-3: `p1 fmt` overwrites the author's file, so for every source the parser accepts, what
 * is written must parse, and to the same program. What cannot be written back is refused when
 * it is read, which leaves the file as it was.
 */

const HEAD = 'game "T"\ntarget ntsc\ncartridge 4k\n';
const SCENE = `${HEAD}\nscene s:\n  background b\n\n  lanes road:\n    lane goal color c\n`;
const LONG = '999999999999999999999999';

/** A program without its spans, which say where it was written and not what it is. */
const meaning = (program: Program) =>
  JSON.stringify(program, (key, value) => {
    if (/span$/i.test(key)) return undefined;
    if (value instanceof Map) return [...value];
    return typeof value === 'number' && !Number.isFinite(value) ? `${value}` : value;
  });

function refusals(src: string) {
  try {
    parse(src, 't.p1');
    return [];
  } catch (error) {
    if (!(error instanceof P1Error)) throw error;
    return error.diagnostics;
  }
}

/** Written back, it is the same program, and writing it again changes nothing. */
function truthful(src: string) {
  const program = parse(src, 't.p1');
  const text = format(program);
  expect(refusals(text), `${src}\n--- was written as\n${text}`).toEqual([]);
  expect(meaning(parse(text, 't.p1')), src).toBe(meaning(program));
  // And by the comparison that `p1 fmt` makes, which would leave this file unformatted.
  expect(sameProgram(parse(text, 't.p1'), program), src).toBe(true);
  expect(format(parse(text, 't.p1')), src).toBe(text);
  return text;
}

describe('what p1 fmt writes is the program it read', () => {
  it('writes no background line for a scene without one', () => {
    for (const rest of [
      '  band f:\n    score p at (1, 2) color c\n',
      '  lanes r:\n    lane color c\n',
    ]) {
      const text = truthful(`${HEAD}\nscene s:\n${rest}`);
      expect(text).not.toContain('background');
    }
  });

  it.each([
    ['a colour', `${HEAD}\npalette p:\n  a = $\n`, 'E102'],
    ['a position', `${HEAD}\nevery frame:\n  a.x = $\n`, 'E102'],
    ['a lane', SCENE.replace('goal color', 'goal height $ color'), 'E138'],
    ['a sound', `${HEAD}\nsound s:\n  tone pitch $ volume 1 for 2 frames\n`, 'E140'],
  ])('LANG-2: refuses a `$` with no digits after it in %s', (_, src, code) => {
    const [found, ...more] = refusals(src);
    expect(more).toEqual([]);
    expect(found?.code).toBe(code);
    expect(found?.message).toContain('"$"');
    expect(found?.span.line).toBe(src.slice(0, src.indexOf('$')).split('\n').length);
    expect(found?.hint).toBeDefined();
    truthful(src.replace('$', '$0E'));
  });

  it.each([LONG, `$${'F'.repeat(20)}`, '9007199254740993', '9'.repeat(400)])(
    'LANG-2: refuses %s, which cannot be written back digit for digit (E005)',
    (digits) => {
      for (const src of [
        `${HEAD}\npalette p:\n  a = ${digits}\n`,
        SCENE.replace('goal color', `goal height ${digits} color`),
        `${HEAD}\nsound s:\n  tone pitch ${digits} volume 1 for 2 frames\n`,
      ]) {
        const [found, ...more] = refusals(src);
        expect(more).toEqual([]);
        expect(found).toMatchObject({ code: 'E005', span: { length: digits.length } });
        expect(found?.hint).toContain('255');
        truthful(src.replace(digits, '255'));
      }
    },
  );

  it('keeps the longest number that can be written back', () => {
    const src = `${HEAD}\npalette p:\n  a = 9007199254740991\n  b = $1FFFFFFFFFFFFF\n`;
    expect(truthful(src)).toBe(src);
  });

  it('takes a velocity of -0 as 0', () => {
    const src = `${HEAD}\nscene s:\n  background b\n\n  band f:\n    actor a uses t at (1, 2) color c velocity (-0, -1)\n`;
    expect(truthful(src)).toBe(src.replace('-0', '0'));
  });

  /** A row was read into one byte, so the right half of this was written back as dots. */
  it('LANG-2: refuses a sprite wider than the byte its rows are read into (E215)', () => {
    const src = `${HEAD}\nsprite s 16x1:\n  X.X.X.X.X.X.X.X.\n`;
    const found = refusals(src);
    expect(found.map((d) => [d.code, d.span.line])).toEqual([['E215', 5]]);
    expect(found[0]?.hint).toContain('8 pixels');
    const eight = `${HEAD}\nsprite s 8x1:\n  X.X.X.X.\n`;
    expect(truthful(eight)).toBe(eight);
    const four = `${HEAD}\nsprite s 4x1:\n  X.XX\n`; // the checker's to refuse, and kept as it is
    expect(truthful(four)).toBe(four);
  });

  /**
   * Sources nobody thought of: a line of a game here with a word of it taken out, put in,
   * changed or doubled, or the whole line taken out or doubled. Those that parse must come back
   * the same, and with every word the author wrote.
   */
  it('holds for every game here with a line of it changed', { timeout: 120_000 }, () => {
    const games = ['examples', 'tests/fixtures/p1']
      .flatMap((dir) =>
        readdirSync(dir, { recursive: true, encoding: 'utf8' })
          .filter((name) => name.endsWith('.p1'))
          .sort()
          .map((name) => join(dir, name)),
      )
      .map((path) =>
        readFileSync(path, 'utf8')
          .replace(/^\s*#.*\n/gm, '')
          .split('\n'),
      );
    const put =
      `$ $FF 0 007 ${LONG} - = . , ( ) : + x at moves hops play sound lane block within band 8x8 16x2 "a#b" # XX`
        .split(' ')
        .concat('# c', 'color q', 'height 3', 'a.b', 'f(1, 2)', '- -3', 'velocity (-0, 1)');
    const words = (src: string) =>
      lex(src, 't.p1')
        .filter((t) => ['name', 'string', 'number', 'hex'].includes(t.kind))
        .map((t) => `${t.value ?? t.text}`)
        .sort();
    let seed = 1;
    const random = (n: number) => {
      seed = (seed * 48271) % 2147483647;
      return seed % n;
    };
    let accepted = 0;
    for (let n = 0; n < 4000; n += 1) {
      const lines = games[random(games.length)] ?? [];
      const at = random(lines.length);
      const line = lines[at] ?? '';
      const parts = line.match(/[A-Za-z_]\w*|\$\w*|\d+x\d+|\d+|"[^"]*"|[^ ]/g) ?? [];
      const part = random(parts.length || 1);
      const word = put[random(put.length)] ?? '';
      const how = random(6);
      if (how === 0) parts.splice(part, 1);
      if (how === 1) parts.splice(part, 0, word);
      if (how === 2) parts[part] = word;
      if (how === 3) parts.splice(part, 0, parts[part] ?? '');
      const changed = `${/^ */.exec(line)?.[0]}${parts.join(' ')}`;
      const now = how === 4 ? [] : how === 5 ? [line, line] : [changed];
      const src = [...lines.slice(0, at), ...now, ...lines.slice(at + 1)].join('\n');
      if (refusals(src).length > 0) continue;
      accepted += 1;
      const text = truthful(src);
      // Known to be lost: a `background` or a score's attribute, when a later one replaces it.
      const twice =
        /^ *background \w[\s\S]*^ *background \w|^ *score .*\b(digits|start|color)\b.*\b\1\b/m;
      if (!twice.test(src)) {
        const left = words(text);
        const lost = words(src).filter((w) => {
          const found = left.indexOf(w);
          if (found >= 0) left.splice(found, 1);
          return found < 0;
        });
        expect(lost, changed).toEqual([]);
      }
    }
    expect(accepted).toBeGreaterThan(500); // the changes are not all refused (testing.md 3)
  });
});

describe('sameProgram', () => {
  const base = `${HEAD}\n# above\nsprite s 8x1:\n  X.......  # row\n`;
  const same = (a: string, b: string) => sameProgram(parse(a, 'a.p1'), parse(b, 'b.p1'));

  it('does not mind where things are written', () => {
    expect(same(base, base.replace('\n\n', '\n\n\n').replace('  X', '     X'))).toBe(true);
  });

  it.each([
    ['a pixel', 'X.......', '.X......'],
    ['a name', 'sprite s', 'sprite t'],
    ['a comment above', '# above', '# below'],
    ['a comment beside a row', '# row', '# other'],
    ['a comment beside a line from none', 'X.......  # row', 'X.......'],
    ['a declaration', `${HEAD}\n`, `${HEAD.replace('target ntsc\n', '')}\n`],
  ])('tells %s from another', (_, from, to) => {
    expect(base).toContain(from);
    expect(same(base, base.replace(from, to))).toBe(false);
    expect(same(base.replace(from, to), base)).toBe(false);
  });
});
