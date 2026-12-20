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
    expect(reviewLines(committed)).toEqual([
      '# behaviour tests passed, and the picture was reviewed in Stella.',
    ]);
    const none = ['# behaviour tests passed, but the picture is NOT YET REVIEWED in Stella.'];
    expect(reviewLines(rallyTraceText(changed, committed))).toEqual(none);
    expect(reviewLines(rallyTraceText(frames, null))).toEqual(none);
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

  it.each(['', '  ', '--record-rally', 'one\ntwo'])('refuses %j as the name of one', (review) => {
    expect(() => rallyTraceText(changed, committed, review)).toThrow(/name the review/);
  });
});
