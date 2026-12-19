import { describe, expect, it } from 'vitest';
import { compile, playtest } from '../src/index.ts';
import { edited, TANK } from './support/playtest-corpus.ts';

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
      return compile(source.slice(0, rules), file);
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
});
