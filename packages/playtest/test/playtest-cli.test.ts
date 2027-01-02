import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { SILENT_TANK, silent } from '../../compiler/test/support/silent.ts';
import { compile, playtest } from '../src/index.ts';
import { edited, TANK } from './support/playtest-corpus.ts';
import { FROG_LIVES } from './support/playtest-lives.ts';

function run(args: readonly string[], compileGame?: typeof compile) {
  const lines: string[] = [];
  const code = playtest(args, (line) => lines.push(line), compileGame);
  return { code, text: lines.join('\n') };
}

describe('the command line', () => {
  it.each([
    [['--frames', '0']],
    [['--frames', '-5']],
    [['--frames', 'many']],
    [['--frames']],
    [['--seed', 'x']],
    [['--fast']],
  ])('refuses %j, and does not say anything agreed', (args) => {
    const { code, text } = run([...args, TANK]);
    expect(code).toBe(2);
    expect(text).not.toContain('agree');
  });

  it('says how many frames agreed, and exits 0, when they all did', () => {
    // With nothing moving there is nothing to stage, so one frame is one frame.
    const { code, text } = run(['--frames', '1', TANK], (source, file) => {
      const rules = source.indexOf('every frame:');
      expect(rules).toBeGreaterThan(0);
      return compile(silent(source.slice(0, rules)), file);
    });
    expect([code, text]).toEqual([0, 'Tank Arena: 1 frames agree, seeds 1 to 1']);
  });

  it('prints the failure and nothing about agreeing, and exits 1, even for one frame', () => {
    // Wrong on its first frame, so as many frames were played as were asked for.
    const { code, text } = run(['--frames', '1', TANK], (source, file) =>
      compile(source, file, (asm) =>
        edited(asm, 'lda #$00\n    sta COLUBK', 'lda #$02\n    sta COLUBK'),
      ),
    );
    expect(code).toBe(1);
    expect(text).toContain('disagree on frame 2');
    expect(text).toContain('--seed 1 --frames 1 ');
    expect(text).not.toContain('frames agree');
  });

  it('plays the whole corpus when no file is named', () => {
    // One frame of a still tank for each: the soaks play the games themselves.
    const named: string[] = [];
    const tank = readFileSync(SILENT_TANK, 'utf8');
    const still = compile(tank.slice(0, tank.indexOf('every frame:')), TANK);
    const { code, text } = run(['--frames', '1'], (source, file) => {
      expect(source).toBe(readFileSync(file, 'utf8'));
      named.push(file);
      return still;
    });
    expect(named).toEqual([
      'examples/tank-arena/tank-arena.p1',
      'tests/fixtures/p1/rally-surface.p1',
      'tests/fixtures/p1/frog-crossing-surface.p1',
      'tests/fixtures/p1/lives/frog-lives.p1',
      'tests/fixtures/p1/lives/frog-lives-digit.p1',
      'tests/fixtures/p1/lives/rally-lives.p1',
    ]);
    expect(code).toBe(0);
    expect(text.split('\n')).toEqual(named.map(() => 'Tank Arena: 1 frames agree, seeds 1 to 1'));
  });

  it('says how many games ended and started again, and gives a seed 3,000 frames', () => {
    // One more frame than a seed of a game without lives gets, and still one seed.
    const { code, text } = run(['--frames', '2001', FROG_LIVES]);
    expect([code, text]).toEqual([
      0,
      'Frog Crossing: 2001 frames agree, seeds 1 to 1, 14 games over and 12 started again',
    ]);
  });
});
