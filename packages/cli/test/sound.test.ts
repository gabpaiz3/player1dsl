import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { run } from '../src/index.ts';

const GAMES = ['sounds', 'sounds-field'].map((name) => `tests/fixtures/p1/${name}.p1`);

async function p1(...args: string[]) {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const err = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const code = await run(args);
    const text = (calls: unknown[][]) => calls.map((c) => c.join(' ')).join('\n');
    return { code, out: text(log.mock.calls), errors: text(err.mock.calls) };
  } finally {
    log.mockRestore();
    err.mockRestore();
  }
}

describe('p1, on a game with sound', () => {
  it.each(GAMES)('check accepts %s', async (path) => {
    const { code, out, errors } = await p1('check', path);
    expect([code, errors]).toEqual([0, '']);
    expect(out).toContain('192 of 192 visible scanlines');
  });

  it.each(GAMES)('build refuses %s, --static too, and writes no ROM', async (path) => {
    const dir = mkdtempSync(join(tmpdir(), 'p1-sound-'));
    try {
      for (const flags of [[], ['--static']]) {
        const { code, errors } = await p1('build', path, ...flags, '-o', join(dir, 'rom.bin'));
        expect(code).toBe(1);
        expect(errors).toContain('E708 sounds are not built yet');
        expect(errors).toMatch(/\n {2}sound (?:hop|knock channel 1):\n {2}\^{5}\n/);
      }
      expect(readdirSync(dir)).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.each(GAMES)('LANG-3: fmt leaves %s alone, and tidies a ragged one once', async (path) => {
    const dir = mkdtempSync(join(tmpdir(), 'p1-sound-'));
    try {
      const file = join(dir, 'game.p1');
      const text = readFileSync(path, 'utf8');
      const ragged = text.replaceAll(' fading for ', '  fading   for ').replaceAll(':\n', ' :\n');
      expect(ragged).not.toBe(text);
      writeFileSync(file, ragged, 'utf8');
      expect((await p1('fmt', file)).out).toContain('formatted');
      expect(readFileSync(file, 'utf8')).toBe(text);
      expect((await p1('fmt', '--check', file)).code).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
