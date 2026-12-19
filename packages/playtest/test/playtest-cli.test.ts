import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { playtest } from '../src/index.ts';
import { edited, SOAK_TIMEOUT, TANK } from './support/playtest-corpus.ts';

function run(...args: string[]) {
  const lines: string[] = [];
  const code = playtest(args, (line) => lines.push(line));
  return { code, text: lines.join('\n') };
}

describe('the command line', () => {
  let folder = '';
  beforeAll(() => {
    folder = mkdtempSync(join(tmpdir(), 'playtest-'));
  });
  afterAll(() => rmSync(folder, { recursive: true }));

  it.each([
    [['--frames', '0']],
    [['--frames', '-5']],
    [['--frames', 'many']],
    [['--frames']],
    [['--seed', 'x']],
    [['--fast']],
  ])('refuses %j, and does not say anything agreed', (args) => {
    const { code, text } = run(...args, TANK);
    expect(code).toBe(2);
    expect(text).not.toContain('agree');
  });

  it(
    'says how many frames agreed, and exits 0, when they all did',
    () => {
      const { code, text } = run('--frames', '1', TANK);
      expect(code).toBe(0);
      const frames = /^Tank Arena: (\d+) frames agree, seeds 1 to 1$/.exec(text)?.[1];
      expect(Number(frames)).toBeGreaterThan(500); // every staged run, whatever was asked
    },
    SOAK_TIMEOUT,
  );

  it('prints the failure and nothing about agreeing, and exits 1, even for one frame', () => {
    // Wrong on its first frame, so as many frames were played as were asked for.
    const file = join(folder, 'known.p1');
    const text = readFileSync(TANK, 'utf8');
    writeFileSync(file, edited(text, 'score p1 at (92, 2)', 'score p1 at (64, 2)'));
    const result = run('--frames', '1', file);
    expect(result.code).toBe(1);
    expect(result.text).toContain('disagree on frame 2');
    expect(result.text).toContain('--seed 1 --frames 1 ');
    expect(result.text).not.toContain('frames agree');
  });
});
