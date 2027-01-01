import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { P1Error, parse } from '../src/index.ts';

const header = 'game "Sketch"\ntarget ntsc\ncartridge 4k\n';

/** The codes `parse` reports for `line` alone in a band; none if it parses. */
function codes(line: string): string[] {
  try {
    parse(`${header}scene s:\n  background b\n\n  band f:\n    ${line.trim()}\n`, 'spec.p1');
    return [];
  } catch (error) {
    if (!(error instanceof P1Error)) throw error;
    return error.diagnostics.map((d) => d.code);
  }
}

/**
 * The SPEC's `.p1` examples are sketches, and most do not parse. One thing in
 * them is not a sketch: an actor or a score with no `color` is refused
 * (`E116`), and the examples left it out, teaching a form that never worked.
 */
describe("the SPEC's examples", () => {
  it('give every actor, score and lives declaration a colour', () => {
    const spec = readFileSync('docs/SPEC.md', 'utf8');
    const blocks = [...spec.matchAll(/```p1\n([\s\S]*?)```/g)].map((m) => m[1] ?? '');
    const declarations = blocks
      .flatMap((block) => block.split('\n'))
      .filter((line) =>
        /^\s*(?:actor\s+\w+\s+(?:uses|is)\b|score(?:\s+\w+)?\s+at\b|lives\s+\w+\s+at\b)/.test(line),
      );
    // testing.md 3: an extraction that found nothing would pass the next line.
    expect(declarations.length).toBeGreaterThanOrEqual(11);
    expect(declarations.filter((line) => !/\bcolor\s+\w/.test(line))).toEqual([]);
  });

  // §4.4's note named what is not built and left out that its `score at (124, 2)`
  // has no name, which the parser refuses (`E108`); §4.2's and §7.1's said so.
  it('say, in the note above an example, that a nameless score is refused', () => {
    const spec = readFileSync('docs/SPEC.md', 'utf8');
    const sketches = [...spec.matchAll(/^(\*A sketch of where[^\n]*\*)\n\n```p1\n([\s\S]*?)```/gm)];
    const nameless = sketches.flatMap(([, note = '', block = '']) =>
      block
        .split('\n')
        .filter((line) => /^\s*score\s+at\b/.test(line))
        .map((line) => ({ note, line: line.trim() })),
    );
    // testing.md 3: §4.2, §4.4 and §7.1 each hold one today.
    expect(nameless.length).toBeGreaterThanOrEqual(3);
    for (const { line } of nameless) expect(codes(line), line).toContain('E108');
    const unsaid = nameless.filter(({ note }) => !/`score (?:at|NAME)\b/.test(note));
    expect(unsaid.map(({ line }) => line)).toEqual([]);
  });
});
