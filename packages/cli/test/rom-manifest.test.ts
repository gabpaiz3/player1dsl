/**
 * `npm run rom-manifest`, the CI gate holding every example ROM to itself and to
 * tests/goldens/roms.sha256. Its known-positives: a manifest with one digit
 * changed, a ROM that differs from one build to the next, and a report that
 * does. Each beside a case it must accept, so a gate that refused everything
 * would fail here too.
 */

import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  CASES,
  compareManifest,
  firstDifference,
  MANIFEST,
  parseManifest,
  type RomCase,
  runRomManifest,
  serialiseManifest,
} from '../../../tools/rom-manifest.ts';

const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);

describe('the manifest format', () => {
  it('reads the committed manifest, which names every ROM the gate builds', () => {
    const entries = parseManifest(readFileSync(MANIFEST, 'utf8'));
    // Without this, an empty manifest compared against nothing would agree.
    expect([...entries.keys()].sort()).toEqual(CASES.map((c) => c.name).sort());
    for (const hash of entries.values()) expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('writes what it reads, sorted, comments skipped', () => {
    const entries = new Map([
      ['z.bin', HASH_A],
      ['a.bin', HASH_B],
    ]);
    const text = serialiseManifest(entries);
    expect(text.indexOf('a.bin')).toBeLessThan(text.indexOf('z.bin'));
    expect(parseManifest(text)).toEqual(entries);
  });

  it('refuses a line that is not a hash and a name, and a name given twice', () => {
    expect(() => parseManifest(`${HASH_A} one-space.bin\n`)).toThrow(/line 1/);
    expect(() => parseManifest(`${HASH_A.slice(1)}  short.bin\n`)).toThrow(/line 1/);
    expect(() => parseManifest(`${HASH_A}  x.bin\n${HASH_B}  x.bin\n`)).toThrow(/twice/);
  });
});

describe('compareManifest', () => {
  const expected = new Map([
    ['a.bin', HASH_A],
    ['b.bin', HASH_B],
  ]);

  it('accepts the same hashes', () => {
    expect(compareManifest(expected, new Map(expected))).toEqual([]);
  });

  it('names a ROM whose hash changed, one missing, and one not recorded', () => {
    expect(
      compareManifest(
        expected,
        new Map([
          ['a.bin', HASH_B],
          ['c.bin', HASH_A],
        ]),
      ),
    ).toEqual([
      `a.bin: manifest ${HASH_A}, built ${HASH_B}`,
      'c.bin is built but not in the manifest',
      'b.bin is in the manifest but nothing builds it',
    ]);
  });

  it('finds the first byte two ROMs differ at', () => {
    expect(firstDifference(Uint8Array.of(1, 2, 3), Uint8Array.of(1, 2, 3))).toBeNull();
    expect(firstDifference(Uint8Array.of(1, 2, 3), Uint8Array.of(1, 9, 3))).toBe(1);
    expect(firstDifference(Uint8Array.of(1, 2), Uint8Array.of(1, 2, 3))).toBe(2);
  });
});

describe('npm run rom-manifest', () => {
  let dir: string;
  let said: string[];
  const log = (line: string) => said.push(line);
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'p1-rom-manifest-'));
    said = [];
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  /** A stand-in for the CLI, which writes `rom` and prints `report`, both JS expressions. */
  const fakeCli = (rom: string, report: string): string => {
    const path = join(dir, 'fake-p1.mjs');
    writeFileSync(
      path,
      [
        "import { writeFileSync } from 'node:fs';",
        `if (process.argv[2] === 'build') writeFileSync('rom.bin', Uint8Array.of(${rom}));`,
        `console.log(${report});`,
      ].join('\n'),
    );
    return path;
  };
  const ONE: readonly RomCase[] = [{ name: 'one.bin', example: 'examples/rally', static: true }];

  it('rejects the real build against a manifest with one digit changed', async () => {
    const rally = CASES.find((c) => c.name === 'rally.static.bin') as RomCase;
    const committed = parseManifest(readFileSync(MANIFEST, 'utf8')).get(rally.name);
    expect(committed).toMatch(/^[0-9a-f]{64}$/);
    const tampered = `${committed?.startsWith('0') ? '1' : '0'}${committed?.slice(1)}`;
    const manifest = join(dir, 'roms.sha256');
    writeFileSync(manifest, `${tampered}  ${rally.name}\n`);

    const code = await runRomManifest({ argv: ['--manifest', manifest], cases: [rally], log });
    expect(code).toBe(1);
    expect(said).toContain(`${rally.name}: manifest ${tampered}, built ${committed}`);

    // The same build against the untampered line passes, so it was the digit.
    writeFileSync(manifest, `${committed}  ${rally.name}\n`);
    said = [];
    expect(await runRomManifest({ argv: ['--manifest', manifest], cases: [rally], log })).toBe(0);
  }, 60_000);

  it('accepts a CLI that builds the same twice, and writes then checks its manifest', async () => {
    const cli = fakeCli('1, 2, 3', "'the same report'");
    const manifest = join(dir, 'roms.sha256');
    const argv = ['--manifest', manifest];
    expect(await runRomManifest({ argv: [...argv, '--write'], cli, cases: ONE, log })).toBe(0);
    expect(parseManifest(readFileSync(manifest, 'utf8')).size).toBe(1);
    expect(await runRomManifest({ argv, cli, cases: ONE, log })).toBe(0);
  }, 60_000);

  it('rejects a ROM that differs between two builds, and will not write it', async () => {
    // Two random bytes, so that both runs drawing the same is 1 in 65536.
    const random = 'Math.floor(Math.random() * 256)';
    const cli = fakeCli(`1, ${random}, ${random}`, "'the same report'");
    const manifest = join(dir, 'roms.sha256');
    const argv = ['--manifest', manifest, '--write'];
    const code = await runRomManifest({ argv, cli, cases: ONE, log });
    expect(code).toBe(1);
    expect(said.join('\n')).toMatch(/is not deterministic: the two ROMs differ first at byte [12]/);
    expect(said.join('\n')).toContain('manifest NOT written');
    expect(() => readFileSync(manifest)).toThrow();
  }, 60_000);

  // `--manifest=x` was not read, so `--write --manifest=x` wrote the committed
  // manifest. Checked on disk: what the log says is not what was written.
  it('writes --manifest=<path> there, and leaves the committed manifest as it was', async () => {
    const committed = readFileSync(MANIFEST);
    const cli = fakeCli('1, 2, 3', "'the same report'");
    const manifest = join(dir, 'roms.sha256');
    const argv = ['--write', `--manifest=${manifest}`];
    const code = await runRomManifest({ argv, cli, cases: ONE, log });
    expect(readFileSync(MANIFEST).equals(committed)).toBe(true);
    expect(code).toBe(0);
    expect(parseManifest(readFileSync(manifest, 'utf8'))).toEqual(
      new Map([['one.bin', expect.stringMatching(/^[0-9a-f]{64}$/)]]),
    );
  }, 60_000);

  it.each([
    [['--write', '--manifest='], '--manifest needs a path'],
    [['--write', '--manifest', '--write'], '--manifest needs a path'],
    [['--write=yes'], 'unknown argument --write=yes'],
    [['--write', '--manifets', 'x.sha256'], 'unknown argument --manifets'],
  ])('refuses %j before building anything', async (argv, why) => {
    const committed = readFileSync(MANIFEST);
    const ran = join(dir, 'ran');
    const cli = join(dir, 'marking-p1.mjs');
    writeFileSync(
      cli,
      `import { writeFileSync } from 'node:fs';\nwriteFileSync(${JSON.stringify(ran)}, 'ran');\n`,
    );
    const code = await runRomManifest({ argv, cli, cases: ONE, log });
    // On disk first: a build would have left `ran` behind.
    expect(existsSync(ran)).toBe(false);
    expect(readFileSync(MANIFEST).equals(committed)).toBe(true);
    expect(code).toBe(2);
    expect(said.join('\n')).toContain(why);
  });

  // Read once each, `--manifest d1 --manifest=d2` wrote d1, and
  // `--manifest=e1 --manifest e2` wrote e2. D1 and D2 stand for two paths.
  it.each([
    [['--write', '--manifest', 'D1', '--manifest=D2'], '--manifest'],
    [['--write', '--manifest=D1', '--manifest', 'D2'], '--manifest'],
    [['--write', '--manifest', 'D1', '--write'], '--write'],
  ])(
    'refuses %j, a flag given twice, and writes nothing',
    async (given, flag) => {
      const committed = readFileSync(MANIFEST);
      const [d1, d2] = [join(dir, 'd1.sha256'), join(dir, 'd2.sha256')];
      const argv = given.map((arg) => arg.replace('D1', d1).replace('D2', d2));
      const cli = fakeCli('1, 2, 3', "'the same report'");
      const code = await runRomManifest({ argv, cli, cases: ONE, log });
      expect([existsSync(d1), existsSync(d2)]).toEqual([false, false]);
      expect(readFileSync(MANIFEST).equals(committed)).toBe(true);
      expect(code).toBe(2);
      expect(said.join('\n')).toContain(`${flag} is given twice`);
    },
    60_000,
  );

  it('rejects a report that differs between two builds of the same bytes', async () => {
    const cli = fakeCli('1, 2, 3', 'Math.random()');
    // --manifest even here: were the gate to pass, --write would replace the committed one.
    const argv = ['--manifest', join(dir, 'roms.sha256'), '--write'];
    const code = await runRomManifest({ argv, cli, cases: ONE, log });
    expect(code).toBe(1);
    expect(said.join('\n')).toContain('printed a different report the second time, line 1');
  }, 60_000);
});
