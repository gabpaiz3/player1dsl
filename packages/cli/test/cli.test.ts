import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { allocateGameRam, check, kernelObjects, layout } from '@player1dsl/compiler';
import { parse } from '@player1dsl/parser';
import { describe, expect, it, vi } from 'vitest';
import { run } from '../src/index.ts';

const example = 'examples/tank-arena/tank-arena.p1';

function capture() {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const err = vi.spyOn(console, 'error').mockImplementation(() => {});
  return {
    out: () => log.mock.calls.map((c) => c.join(' ')).join('\n'),
    errors: () => err.mock.calls.map((c) => c.join(' ')).join('\n'),
    restore: () => {
      log.mockRestore();
      err.mockRestore();
    },
  };
}

describe('p1 check', () => {
  /**
   * Rally's surface checks, and its puck binds to the ball. Until phase C it
   * was refused at the layout (E508 at the block); with the ball kernel it
   * lays out, and the report says which object draws the block and that the
   * ball is placed in vertical blank, not at the field's boundary.
   */
  it('reports the rally surface fixture, with its puck drawn by the ball', async () => {
    const io = capture();
    const code = await run(['check', 'tests/fixtures/p1/rally-surface.p1']);
    const output = io.out();
    io.restore();

    expect(code).toBe(0);
    expect(output).toContain('192 of 192 visible scanlines');
    expect(output).toContain('puck -> ball (placed in vertical blank)');
    expect(output).toContain('paddle0 -> p0, paddle1 -> p1');
  });

  it('exits 0 and reports the RAM map for a valid project', async () => {
    const io = capture();
    const code = await run(['check', example]);
    const output = io.out();
    io.restore();

    expect(code).toBe(0);
    expect(output).toContain('RAM map');
    expect(output).toContain('reserved for the stack');
    expect(output).toContain('tank0_x');
  });

  /**
   * THE reason `allocateGameRam` is exported at all.
   *
   * `p1 check` printed a map four bytes freer than `p1 build` actually left,
   * because `allocateGameRam`'s `scores` parameter defaulted to 0 and only the
   * build passed it -- so the two digit pointers per score were missing from
   * the map and counted as free. The parameter is required now, which stops
   * the argument being OMITTED; this stops it being wrong.
   *
   * Asserting against the build's own numbers rather than against 4 and 62:
   * a literal here would have to be updated whenever the kernel's scratch
   * changes, and updating it is how the two drift apart again.
   */
  it('reports the same RAM the build actually spends', async () => {
    const ir = check(parse(readFileSync(example, 'utf8'), example));
    const built = allocateGameRam(
      ir,
      kernelObjects(layout(ir.scene), ir.scene),
      ir.scene.scores.length,
    );

    const io = capture();
    await run(['check', example]);
    const output = io.out();
    io.restore();

    expect(output).toContain(`${built.used} bytes used`);
    expect(output).toContain(`${built.free} free`);
    // Named, because "used" and "free" would still agree if BOTH were wrong.
    for (let i = 0; i < ir.scene.scores.length; i += 1) {
      expect(output).toContain(`digit${i}Ptr`);
    }
  });

  it('accepts a directory containing exactly one .p1', async () => {
    const io = capture();
    const code = await run(['check', 'examples/tank-arena']);
    io.restore();
    expect(code).toBe(0);
  });

  it('exits 1 and prints a diagnostic with its code for a bad file', async () => {
    const io = capture();
    const code = await run(['check', 'packages/cli/test/fixtures/bad.p1']);
    const errors = io.errors();
    io.restore();

    expect(code).toBe(1);
    expect(errors).toMatch(/E2\d\d/);
    // The diagnostic must point at the source line, not just name the problem.
    expect(errors).toContain('cartridge 8k');
  });

  it('exits 1 for a path that does not exist', async () => {
    const io = capture();
    const code = await run(['check', 'nope/nothing.p1']);
    io.restore();
    expect(code).toBe(1);
  });

  it('exits 2 on an unknown subcommand', async () => {
    const io = capture();
    const code = await run(['nonsense']);
    io.restore();
    expect(code).toBe(2);
  });
});

describe('p1 fmt', () => {
  it('reports the committed example as already formatted', async () => {
    const io = capture();
    const code = await run(['fmt', '--check', example]);
    const output = io.out();
    io.restore();

    expect(code).toBe(0);
    expect(output).toContain('already formatted');
  });

  /**
   * An actor or score with no colour was refused only by `check`, so `fmt`
   * rewrote it first, as `color ` with nothing after it: a line that no longer
   * parsed, or, before `controls joystick1`, a colour named "controls". The
   * parser requires the colour now, so `fmt` refuses and touches nothing.
   */
  it.each([
    ['a band actor', example, ' color red controls joystick1', ' controls joystick1'],
    ['a score', example, ' start 3 color hud', ' start 3'],
    ['a crosser', 'tests/fixtures/p1/frog-crossing-surface.p1', 'in start color green', 'in start'],
  ])('refuses %s with no colour, and leaves the file as it was', async (_, from, had, edit) => {
    const original = readFileSync(from, 'utf8');
    expect(original, 'the substitution found nothing').toContain(had);
    const source = original.replace(had, edit);
    const path = join(mkdtempSync(join(tmpdir(), 'p1-')), 'colourless.p1');
    writeFileSync(path, source, 'utf8');

    const io = capture();
    const code = await run(['fmt', path]);
    const errors = io.errors();
    io.restore();

    expect(code).toBe(1);
    expect(errors).toContain('E116');
    expect(errors).toContain('needs a color');
    expect(readFileSync(path, 'utf8')).toBe(source);
  });
});

/** Each was overwritten with a file that no longer parsed, or that had lost half its art. */
describe('p1 fmt: LANG-3, a file it cannot write back', () => {
  async function fmt(had: string, edit: string) {
    const original = readFileSync(example, 'utf8');
    expect(original, 'the substitution found nothing').toContain(had);
    const source = original.replace(had, edit);
    const path = join(mkdtempSync(join(tmpdir(), 'p1-')), 'game.p1');
    writeFileSync(path, source, 'utf8');
    const io = capture();
    const code = await run(['fmt', path]);
    const errors = io.errors();
    io.restore();
    return { code, errors, path, source, text: readFileSync(path, 'utf8') };
  }

  it.each([
    ['a colour of `$`', /= \$\w+/, '= $', 'E102'],
    ['a number too long to keep', /= \$\w+/, '= 999999999999999999999999', 'E005'],
    [
      'a sprite 16 pixels wide',
      /sprite \w+ 8x8:\n(?: {2}.*\n)+/,
      'sprite s 16x1:\n  X.X.X.X.X.X.X.X.\n',
      'E215',
    ],
  ])('refuses %s, and leaves the file as it was', async (_, pattern, edit, says) => {
    const had = pattern.exec(readFileSync(example, 'utf8'))?.[0] ?? 'nothing like it';
    const { code, errors, source, text } = await fmt(had, edit);
    expect(code).toBe(1);
    expect(errors).toContain(says);
    expect(text).toBe(source);
  });

  it('leaves a scene with no background without one', async () => {
    const had = /^ {2}background \w+\n/m.exec(readFileSync(example, 'utf8'))?.[0] ?? 'none';
    const { code, path, text } = await fmt(had, '');
    expect(code).toBe(0);
    expect(text).not.toMatch(/^ *background \w/m);
    const io = capture();
    const again = await run(['fmt', '--check', path]);
    io.restore();
    expect(again).toBe(0);
  });
});

describe('p1 check: the line ledger', () => {
  it('prints a balanced ledger for the example', async () => {
    const io = capture();
    const code = await run(['check', example]);
    const output = io.out();
    io.restore();

    expect(code).toBe(0);
    expect(output).toContain('192 of 192 visible scanlines');
    // The field's 158 is the number the compiler had to earn; the source never
    // states it. Seeing it in the report is the point of printing the ledger.
    expect(output).toContain('157');
    expect(output).toContain('solved');
  });

  // The gate, reached through the CLI rather than through buildLedger directly.
  // A gate that only fires in a unit test is not known to reach the user.
  it('exits 1 with E503 when the frame does not balance', async () => {
    // One short of the balanced 157 (192 - 12 - 6 - 8 - 1 - 8).
    const source = readFileSync(example, 'utf8').replace('band field:', 'band field height 156:');
    expect(source, 'the substitution found nothing').toContain('band field height 156');
    const path = join(mkdtempSync(join(tmpdir(), 'p1-')), 'short.p1');
    writeFileSync(path, source, 'utf8');

    const io = capture();
    const code = await run(['check', path]);
    const errors = io.errors();
    io.restore();

    expect(code).toBe(1);
    expect(errors).toContain('E503');
    expect(errors).toContain('1 short');
  });
});

/**
 * A game `p1 check` passes and `p1 build` refuses is a false green. Two of these
 * are the checker's, and two need the layout, so `check` has to ask for them.
 */
describe('p1 check and p1 build refuse the same games', () => {
  it.each([
    ['E224', 'mode reflect', 'mode asymmetric'],
    ['E513', 'at (40, 120)', 'at (40, 185)'],
    ['E514', 'at (92, 2)', 'at (64, 2)'],
    [
      'E223',
      '  # No height',
      '  band top height 20:\n    actor lone uses tank at (40, 9) color red\n\n  # No height',
    ],
  ])('%s, at the line that caused it', async (code, from, to) => {
    const text = readFileSync(example, 'utf8');
    expect(text).toContain(from);
    const folder = mkdtempSync(join(tmpdir(), 'p1-'));
    const path = join(folder, 'refused.p1');
    const source = text.replace(from, to);
    const rule = 'when tank0 hits tank1';
    writeFileSync(path, code === 'E223' ? source.replace(rule, 'when tank0 hits lone') : source);

    for (const command of [['check'], ['build', '-o', join(folder, 'out.bin')]]) {
      const io = capture();
      const exit = await run([command[0] ?? '', path, ...command.slice(1)]);
      const errors = io.errors();
      io.restore();
      expect(exit).toBe(1);
      expect(errors).toContain(code);
      // Its own source line is quoted, so the span is a real one.
      expect(errors).toContain(
        { E224: 'mode asymmetric', E513: 'at (40, 185)', E514: rule }[code] ?? 'tank0 hits lone',
      );
      expect(errors).toContain('1 error');
    }
  });
});

/**
 * A game's size is known only once it is assembled, which `check` did not do: it
 * said nothing of a game `build` then refused, or built with its last bytes lost.
 */
describe('p1 check and p1 build refuse a game too big for the cartridge', () => {
  it('with E519, at the sprite nothing draws, and no ROM written', async () => {
    const text = readFileSync(example, 'utf8');
    const art = Array.from(
      { length: 40 },
      (_, i) => `sprite spare${i} 8x96:\n${'  X......X\n'.repeat(96)}\n`,
    ).join('');
    const folder = mkdtempSync(join(tmpdir(), 'p1-'));
    const path = join(folder, 'big.p1');
    const out = join(folder, 'out.bin');
    writeFileSync(path, text.replace('\nscene ', `\n${art}scene `));

    for (const args of [
      ['check', path],
      ['build', path, '-o', out],
      ['build', path, '--static', '-o', out],
    ]) {
      const io = capture();
      const exit = await run(args);
      const errors = io.errors();
      io.restore();
      expect(exit).toBe(1);
      expect(errors).toContain('E519');
      expect(errors).toContain('\n  sprite spare0 8x96:\n');
      expect(errors).toContain('1 error');
      expect(existsSync(out)).toBe(false);
    }
  });
});

/**
 * Lane crossing: the design's example parses and checks. Phase A refused it at
 * the layout with E515 in all three commands. Phase C lays it out and emits the
 * lane kernel, so `p1 check` and `p1 build --static` accept it. Phase D lowers
 * its rules, so a full build writes its ROM: until then it was refused with
 * E708, naming the reaches rule.
 */
describe('p1 check, p1 build --static and p1 build accept a lanes block and its rules', () => {
  const FROG = 'tests/fixtures/p1/frog-crossing-surface.p1';

  it("p1 check accepts the design's example and prints every lane's height", async () => {
    const io = capture();
    const exit = await run(['check', FROG]);
    const out = io.out();
    const errors = io.errors();
    io.restore();
    expect(errors).toBe('');
    expect(exit).toBe(0);
    const lanes = out.split('\n').filter((line) => /^road\s+lane\s/.test(line));
    expect(lanes).toHaveLength(10);
    expect(lanes.map((line) => Number(line.split(/\s+/)[2]))).toEqual([
      16, 16, 16, 16, 16, 16, 16, 16, 16, 17,
    ]);
    expect(out).toContain('192 of 192 visible scanlines');
    // The logical/physical split, printed: the crosser and the traffic are
    // TIA objects too, placed where the lane kernel places them.
    expect(out).toContain(
      '  road     frog -> p0 (placed after the HUD), traffic -> p1 (placed at each traffic boundary)',
    );
  });

  // Phase C2: a lanes scene with no band of scores. Phase C refused it (E518).
  it('p1 check accepts a lanes scene with no HUD, its crosser placed in vertical blank', async () => {
    const io = capture();
    const exit = await run(['check', 'tests/fixtures/p1/lanes/no-hud.p1']);
    const out = io.out();
    const errors = io.errors();
    io.restore();
    expect(errors).toBe('');
    expect(exit).toBe(0);
    const entry = out.split('\n').filter((line) => /^road\s+lane-entry\s/.test(line));
    expect(entry).toHaveLength(1);
    expect(entry[0]?.split(/\s+/)[2]).toBe('1');
    expect(out).toContain('192 of 192 visible scanlines');
    expect(out).toContain(
      '  road     frog -> p0 (placed in vertical blank), traffic -> p1 (placed at each traffic boundary)',
    );
  });

  it('p1 check gives E515 with the line count for 20 lanes', async () => {
    const text = readFileSync(FROG, 'utf8');
    const all = text.split('\n');
    const start = all.indexOf('  lanes road:');
    const crosser = all.findIndex((line) => line.startsWith('    actor frog '));
    const rules = all.indexOf('every frame:');
    expect([start, crosser, rules].every((i) => i > 0)).toBe(true);
    // 20 lanes and no traffic, so no boundaries: 192 - 12 - 3 = 177 lines,
    // 8 each, and 8-row art needs 9.
    const twenty = [
      ...all.slice(0, start + 1),
      '    lane goal color grass',
      ...new Array(18).fill('    lane color asphalt'),
      '    lane start color grass',
      ...all.slice(crosser, rules),
    ].join('\n');
    const path = join(mkdtempSync(join(tmpdir(), 'p1-')), 'twenty.p1');
    writeFileSync(path, twenty);
    const io = capture();
    const exit = await run(['check', path]);
    const errors = io.errors();
    io.restore();
    expect(exit).toBe(1);
    // The whole first line: the file and the lanes block's line, and the
    // message with its share (8) and need (9), which `toContain` on single
    // numbers did not pin.
    expect(errors.split('\n')[0]).toBe(
      `${path}:${start + 1}:3: E515 lanes block "road" has 177 lines left for 20 lanes: 8 each, and its art needs 9`,
    );
    expect(errors).toContain('1 error');
  });

  it("p1 build --static writes a 4096-byte ROM for the design's example", async () => {
    const out = join(mkdtempSync(join(tmpdir(), 'p1-')), 'frog.bin');
    const io = capture();
    const exit = await run(['build', FROG, '--static', '-o', out]);
    const errors = io.errors();
    io.restore();
    expect(errors).toBe('');
    expect(exit).toBe(0);
    expect(readFileSync(out).byteLength).toBe(4096);
  });

  // Phase D: every rule of the example is lowered. lanes-rules.test.ts holds
  // what each one does; this holds that the command writes THE ROM: the bytes
  // the manifest records for the example's full build. A ROM of the right size
  // with a rule silently dropped is a different ROM, and fails here.
  it("p1 build writes the design's example's ROM, the manifest's frog-crossing-surface.bin", async () => {
    const out = join(mkdtempSync(join(tmpdir(), 'p1-')), 'frog.bin');
    const io = capture();
    const exit = await run(['build', FROG, '-o', out]);
    const errors = io.errors();
    io.restore();
    expect(errors).toBe('');
    expect(exit).toBe(0);
    const rom = readFileSync(out);
    expect(rom.byteLength).toBe(4096);
    const line = readFileSync('tests/goldens/roms.sha256', 'utf8')
      .split('\n')
      .find((l) => /^[0-9a-f]{64} {2}frog-crossing-surface\.bin$/.test(l.trim()));
    expect(line).toBeDefined(); // testing.md 3: the manifest's line was found
    const recorded = line?.trim().slice(0, 64);
    expect(createHash('sha256').update(rom).digest('hex')).toBe(recorded);
  });

  // Phase E: examples/frog-crossing's README gives these two commands. Since it
  // has lives, its bytes are frog-lives.bin's and not the fixture's above; the
  // manifest's frog-crossing.bin line is what CI holds the example to.
  it("the README's commands: p1 check examples/frog-crossing, and p1 build examples/frog-crossing writes the manifest's frog-crossing.bin", async () => {
    const io = capture();
    const checked = await run(['check', 'examples/frog-crossing']);
    const out = io.out();
    io.restore();
    expect(checked).toBe(0);
    expect(out).toContain('192 of 192 visible scanlines');
    expect(out).toContain('lane 9 (start)');

    const rom = join(mkdtempSync(join(tmpdir(), 'p1-')), 'frog-crossing.bin');
    const built = capture();
    const exit = await run(['build', 'examples/frog-crossing', '-o', rom]);
    const errors = built.errors();
    built.restore();
    expect(errors).toBe('');
    expect(exit).toBe(0);
    const bytes = readFileSync(rom);
    expect(bytes.byteLength).toBe(4096);
    const manifest = readFileSync('tests/goldens/roms.sha256', 'utf8').split('\n');
    const recorded = (name: string) => {
      const line = manifest.find((l) => l.trim().endsWith(`  ${name}`));
      expect(line, name).toBeDefined(); // testing.md 3: the manifest's line was found
      return line?.trim().slice(0, 64);
    };
    const hash = createHash('sha256').update(bytes).digest('hex');
    expect(hash).toBe(recorded('frog-crossing.bin'));
    // Known-positive: the comparison can fail. The reference .p1 is another game.
    expect(hash).not.toBe(recorded('frog-crossing-reference.bin'));
  });

  // The README quotes what `p1 check` says of two mistakes. Each block is held to
  // what it really says, after the file, line and column that open its first line.
  it.each([
    ['E243', 'start 3 icon frog', 'start 4 icon frog'],
    [
      'E515',
      '    lane start color grass\n',
      `${'    lane color asphalt with car at 0 color red moving right speed 1\n'.repeat(7)}    lane start color grass\n`,
    ],
  ])("the README's mistakes: %s is quoted as p1 check prints it", async (code, from, to) => {
    const readme = readFileSync('examples/frog-crossing/README.md', 'utf8');
    const quoted = readme
      .split(/^ *```.*$/m)
      .filter((_, i) => i % 2 === 1)
      .filter((block) => block.trim().startsWith(code));
    expect(quoted).toHaveLength(1);
    const text = readFileSync('examples/frog-crossing/frog-crossing.p1', 'utf8');
    expect(text.split(from)).toHaveLength(2);
    const file = join(mkdtempSync(join(tmpdir(), 'p1-')), 'mistake.p1');
    writeFileSync(file, text.replace(from, to), 'utf8');
    const io = capture();
    const exit = await run(['check', file]);
    const errors = io.errors();
    io.restore();
    expect(exit).toBe(1);
    expect(errors).toContain(quoted[0]?.trim());
  });

  it("p1 check's RAM map lists hopArrived for the example's reaches rule", async () => {
    const io = capture();
    const exit = await run(['check', FROG]);
    const out = io.out();
    io.restore();
    expect(exit).toBe(0);
    expect(out).toContain('RAM map');
    expect(out).toContain('hopArrived');
  });
});

/**
 * A flag of another command was ignored: `check ... -o x` exited 0 having
 * written nothing, and `build --check` built a ROM. Each runs in an empty
 * working directory, which is where a default `build/<name>.bin`, or an `-o x`,
 * would land.
 */
describe('a flag the command does not take', () => {
  it.each([
    [['check', '-o', 'x'], '-o'],
    [['check', '--output=x'], '--output'],
    [['check', '--static'], '--static'],
    [['build', '--check'], '--check'],
    [['fmt', '--static'], '--static'],
    [['fmt', '-o', 'x'], '-o'],
  ])('refuses %j with exit 2, and writes nothing', async ([command = '', ...flags], flag) => {
    const home = process.cwd();
    const empty = mkdtempSync(join(tmpdir(), 'p1-flags-'));
    const io = capture();
    let code: number;
    let left: string[];
    let errors = '';
    try {
      process.chdir(empty);
      code = await run([command, resolve(home, example), ...flags]);
    } finally {
      process.chdir(home);
      errors = io.errors();
      io.restore();
      left = readdirSync(empty);
      rmSync(empty, { recursive: true, force: true });
    }
    expect(left).toEqual([]);
    expect(code).toBe(2);
    expect(errors).toContain(`p1 ${command} does not take ${flag}`);
  });

  // Decided, not inherited: no path a project uses starts with `-`, so a `--`
  // that ends the options protects nothing, and is refused like any other.
  it('refuses a bare --', async () => {
    const io = capture();
    const code = await run(['check', '--', example]);
    const errors = io.errors();
    io.restore();
    expect(code).toBe(2);
    expect(errors).toContain('unknown option --');
  });
});
