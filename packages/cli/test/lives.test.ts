import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { run } from '../src/index.ts';

const FROG = 'tests/fixtures/p1/lives/frog-lives.p1';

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

describe('p1, on a game with lives', () => {
  it('check accepts it, and reports the lives by the name the author gave them', async () => {
    const { code, out, errors } = await p1('check', FROG);
    expect([code, errors]).toEqual([0, '']);
    expect(out).toContain('192 of 192 visible scanlines');
    expect(out).toMatch(/frogs_lives +byte = 3\n/);
    expect(out).toContain('score p0 -> p0 (placed in vertical blank), lives frogs -> p1');
    expect(out).not.toContain('score frogs');
  });

  it('build writes its 4 KiB ROM, with rules and --static', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'p1-lives-'));
    try {
      const roms: Buffer[] = [];
      for (const [name, ...flags] of [['rom.bin'], ['static.bin', '--static']] as const) {
        const { code, errors } = await p1('build', FROG, ...flags, '-o', join(dir, name));
        expect([code, errors]).toEqual([0, '']);
        roms.push(readFileSync(join(dir, name)));
      }
      expect(readdirSync(dir).sort()).toEqual(['rom.bin', 'static.bin']);
      expect(roms.map((rom) => rom.length)).toEqual([4096, 4096]);
      expect(roms[0]?.equals(roms[1] ?? Buffer.alloc(0))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('LANG-3: fmt leaves it alone, and tidies a ragged one once', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'p1-lives-'));
    try {
      const file = join(dir, 'game.p1');
      const text = readFileSync(FROG, 'utf8');
      const ragged = text.replace(
        'start 3 icon frog color green',
        'color green  icon frog start 3',
      );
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
