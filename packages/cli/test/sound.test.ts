import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Machine, registerName } from '@player1dsl/emulator';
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

  /** The registers written in 20 frames after the reset, which clears them all. */
  const soundWrites = (rom: Uint8Array) => {
    const machine = new Machine(rom);
    machine.runFrame();
    const frames = Array.from({ length: 20 }, () => machine.runFrame({ trace: true }));
    const names = frames.flatMap((f) => (f.writes ?? []).map((w) => registerName(w.register)));
    return [...new Set(names.filter((name) => name.startsWith('AUD')))].sort();
  };
  const ONE = ['AUDC1', 'AUDF1', 'AUDV1'];
  const BOTH = ['AUDC0', 'AUDC1', 'AUDF0', 'AUDF1', 'AUDV0', 'AUDV1'];

  it.each(GAMES)('build writes the ROM of %s, --static too, which is silent', async (path) => {
    const [frames, registers] = path.includes('field') ? [43, ONE] : [80, BOTH];
    const dir = mkdtempSync(join(tmpdir(), 'p1-sound-'));
    try {
      for (const flags of [[], ['--static']]) {
        const still = flags.length > 0;
        const file = join(dir, `rom${flags.join()}.bin`);
        const { code, out, errors } = await p1('build', path, ...flags, '-o', file);
        expect([code, errors]).toEqual([0, '']);
        expect(out.includes(`sound: ${frames} of 240 frames`)).toBe(!still);
        const rom = new Uint8Array(readFileSync(file));
        expect(rom).toHaveLength(4096);
        expect(soundWrites(rom)).toEqual(still ? [] : registers);
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('check says how much of the sound there is room for is used, and nothing without any', async () => {
    const used = async (path: string) => /sound: .*/.exec((await p1('check', path)).out)?.[0];
    expect(await used('tests/fixtures/p1/sounds.p1')).toBe('sound: 80 of 240 frames');
    expect(await used('tests/fixtures/p1/sounds-field.p1')).toBe('sound: 43 of 240 frames');
    expect(await used('tests/fixtures/p1/tank-arena-silent.p1')).toBeUndefined();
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
