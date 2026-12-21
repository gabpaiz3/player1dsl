import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/**
 * The SPEC's `.p1` examples are sketches, and most do not parse. One thing in
 * them is not a sketch: an actor or a score with no `color` is refused
 * (`E116`), and the examples left it out, teaching a form that never worked.
 */
describe("the SPEC's examples", () => {
  it('give every actor and score declaration a colour', () => {
    const spec = readFileSync('docs/SPEC.md', 'utf8');
    const blocks = [...spec.matchAll(/```p1\n([\s\S]*?)```/g)].map((m) => m[1] ?? '');
    const declarations = blocks
      .flatMap((block) => block.split('\n'))
      .filter((line) => /^\s*(?:actor\s+\w+\s+(?:uses|is)\b|score(?:\s+\w+)?\s+at\b)/.test(line));
    // testing.md 3: an extraction that found nothing would pass the next line.
    expect(declarations.length).toBeGreaterThanOrEqual(7);
    expect(declarations.filter((line) => !/\bcolor\s+\w/.test(line))).toEqual([]);
  });
});
