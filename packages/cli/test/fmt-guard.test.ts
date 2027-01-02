import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * `p1 fmt` reads back what it is about to write, and keeps its hands off the file when that is
 * another program. No source is known to make the formatter do it, so a broken one stands in.
 */

const broken = vi.hoisted(() => ({ with: (text: string) => text }));
vi.mock('@player1dsl/parser', async (original) => {
  const real = await original<typeof import('@player1dsl/parser')>();
  return { ...real, format: (p: Parameters<typeof real.format>[0]) => broken.with(real.format(p)) };
});

const { run } = await import('../src/index.ts');

const GAME = 'game   "T"\ntarget ntsc\ncartridge 4k\n\npalette p:\n  a = $0E\n';

async function fmt(...flags: string[]) {
  const dir = mkdtempSync(join(tmpdir(), 'p1-fmt-'));
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  try {
    const path = join(dir, 'game.p1');
    writeFileSync(path, GAME, 'utf8');
    const code = await run(['fmt', ...flags, path]);
    const errors = error.mock.calls.map((call) => call.join(' ')).join('\n');
    return { code, errors, text: readFileSync(path, 'utf8') };
  } finally {
    error.mockRestore();
    log.mockRestore();
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('p1 fmt, when what it would write is not the program it read', () => {
  afterEach(() => {
    broken.with = (text) => text;
  });

  it('writes the file while the two agree', async () => {
    expect(await fmt()).toEqual({ code: 0, errors: '', text: GAME.replace('   ', ' ') });
  });

  it.each([
    ['does not parse', (text: string) => text.replace('$0E', '$NAN')],
    ['is another program', (text: string) => text.replace('$0E', '$0F')],
    ['has lost a line', (text: string) => text.replace('target ntsc\n', '')],
  ])('leaves the file alone and says why, when it %s', async (_, fault) => {
    broken.with = fault;
    for (const flags of [[], ['--check']]) {
      const { code, errors, text } = await fmt(...flags);
      expect(code).toBe(1);
      expect(errors).toContain('game.p1 was left as it is');
      expect(errors).toContain('would not be the same game');
      expect(text).toBe(GAME);
    }
  });
});
