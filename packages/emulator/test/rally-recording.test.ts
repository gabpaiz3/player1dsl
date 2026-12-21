import { describe, expect, it } from 'vitest';
import { type GoldenFrame, parseGolden } from '../src/index.ts';
import {
  missingFiles,
  RALLY_RESTS_ON,
  RALLY_TRACE,
  rallyTraceText,
  readRepo,
} from './support/rally-golden.ts';

/**
 * What guards the recording of rally's golden (`npm run golden -- --record-rally`).
 *
 * The recorder runs by hand and rarely, so nothing else would notice one of its
 * guards going missing.
 */
describe('the tests a recording rests on', () => {
  it('are all there, the HUD check among them', () => {
    expect(missingFiles(RALLY_RESTS_ON)).toEqual([]);
    expect(RALLY_RESTS_ON).toContain('packages/playtest/test/playtest-rally-soak.test.ts');
    expect(RALLY_RESTS_ON.length).toBeGreaterThanOrEqual(6);
  });

  /** Vitest would run the rest and pass: it ignores a filter that matches nothing. */
  it('are refused when one has been renamed', () => {
    const renamed = 'packages/emulator/test/rally-rules-renamed.test.ts';
    expect(missingFiles([...RALLY_RESTS_ON, renamed])).toEqual([renamed]);
  });
});

describe('what a recording says of the Stella review', () => {
  /**
   * What the committed trace says of the review. Its frames were recorded on
   * 2026-12-20 for rally's new serve, and nobody has looked at them in Stella
   * yet. When somebody has and names it, this line changes with it.
   */
  const COMMITTED_REVIEW =
    '# behaviour tests passed, but the picture is NOT YET REVIEWED in Stella.';
  const committed = readRepo(RALLY_TRACE);
  const frames = parseGolden(committed);
  const changed: GoldenFrame[] = frames.map((frame, i) =>
    i === 0 ? { ...frame, records: frame.records.slice(1) } : frame,
  );
  const reviewLines = (text: string) => text.split('\n').filter((l) => l.includes('Stella'));

  it('keeps the committed sentence for the committed frames, byte for byte', () => {
    expect(frames.length).toBeGreaterThan(300);
    expect(rallyTraceText(frames, committed)).toBe(committed);
  });

  it('claims none for frames nobody has seen', () => {
    expect(reviewLines(committed)).toEqual([COMMITTED_REVIEW]);
    const none = ['# behaviour tests passed, but the picture is NOT YET REVIEWED in Stella.'];
    expect(reviewLines(rallyTraceText(changed, committed))).toEqual(none);
    expect(reviewLines(rallyTraceText(frames, null))).toEqual(none);
    // Nor do new frames inherit a review the committed ones had.
    const reviewed = rallyTraceText(frames, committed, 'somebody, once, every frame');
    expect(reviewLines(reviewed)).toEqual([
      '# behaviour tests passed, and the picture was reviewed in Stella: somebody, once, every frame',
    ]);
    expect(reviewLines(rallyTraceText(changed, reviewed))).toEqual(none);
  });

  it('goes on saying so until a review is named, and then names it', () => {
    const unreviewed = rallyTraceText(changed, committed);
    expect(rallyTraceText(changed, unreviewed)).toBe(unreviewed);
    const named = rallyTraceText(changed, unreviewed, 'six captures on 2026-12-20');
    expect(reviewLines(named)).toEqual([
      '# behaviour tests passed, and the picture was reviewed in Stella: six captures on 2026-12-20',
    ]);
    expect(rallyTraceText(changed, named)).toBe(named);
    expect(parseGolden(named)).toEqual(changed);
  });

  /**
   * The committed text is kept whole for the committed frames, so the test above
   * no longer sees the header a NEW recording gets. These hold that template to
   * the committed one: everything down to the line about tank-arena is the same,
   * but for what it says of the Stella review.
   */
  const TANK_LINE = '# tank-arena.trace is different: that one records a hand-written ROM.';
  const headerOf = (text: string) => text.slice(0, text.indexOf('\nframe 0 ')).split('\n');
  const differing = (a: readonly string[], b: readonly string[]) =>
    a.flatMap((line, i) => (line === b[i] ? [] : [`${i}: ${line} -> ${b[i]}`]));

  it('gives new frames the committed provenance, all but the review', () => {
    const fresh = headerOf(rallyTraceText(changed, committed));
    expect(fresh).toContain('# rom: examples/rally/rally.p1, as the COMPILER builds it');
    expect(fresh.join('\n')).toContain("# NOT INDEPENDENT EVIDENCE. This is the compiler's own");
    const old = headerOf(committed);
    const end = old.indexOf(TANK_LINE);
    expect(end).toBeGreaterThan(5);
    // The committed header is itself unreviewed, so nothing differs, the review
    // line included; from a reviewed one, only that line would.
    expect(old[9]).toBe(COMMITTED_REVIEW);
    expect(differing(old.slice(0, end + 1), fresh)).toEqual([]);
    const reviewed = headerOf(rallyTraceText(frames, committed, 'somebody, once'));
    expect(differing(reviewed.slice(0, end + 1), fresh)).toEqual([
      '9: # behaviour tests passed, and the picture was reviewed in Stella: somebody, once -> ' +
        '# behaviour tests passed, but the picture is NOT YET REVIEWED in Stella.',
    ]);
  });

  it('changes nothing but the review line when a review is named', () => {
    const unreviewed = rallyTraceText(changed, committed);
    const review = 'six captures on 2026-12-20';
    const named =
      '# behaviour tests passed, and the picture was reviewed in Stella: six captures on 2026-12-20';
    // New frames, with the review named in the same run; and named later, on the same frames.
    for (const after of [
      rallyTraceText(changed, committed, review),
      rallyTraceText(changed, unreviewed, review),
    ]) {
      const before = headerOf(unreviewed);
      expect(headerOf(after)).toHaveLength(before.length);
      expect(differing(before, headerOf(after))).toEqual([
        `9: # behaviour tests passed, but the picture is NOT YET REVIEWED in Stella. -> ${named}`,
      ]);
      // And so, down to the tank-arena line, the committed provenance but for the review.
      const old = headerOf(committed);
      const end = old.indexOf(TANK_LINE);
      expect(end).toBeGreaterThan(5);
      expect(differing(old.slice(0, end + 1), headerOf(after))).toEqual([
        `9: ${COMMITTED_REVIEW} -> ${named}`,
      ]);
    }
    // The committed frames: the committed header, but for its review line.
    expect(
      differing(headerOf(committed), headerOf(rallyTraceText(frames, committed, review))),
    ).toEqual([`9: ${COMMITTED_REVIEW} -> ${named}`]);
  });

  it.each(['', '  ', '--record-rally', 'one\ntwo'])('refuses %j as the name of one', (review) => {
    expect(() => rallyTraceText(changed, committed, review)).toThrow(/name the review/);
  });
});
