import { describe, expect, it } from 'vitest';
import { compile, playtest, unheardSounds } from '../src/index.ts';
import { edited, SOAK_TIMEOUT } from './support/playtest-corpus.ts';
import { readFixture } from './support/playtest-lives.ts';
import { SOUNDS, SOUNDS_FIELD } from './support/playtest-sound.ts';

/**
 * What an agreement about sound leaves out, said beside it. A sound that is cut off in every
 * run has a tail that nothing was held to, and "frames agree" alone hides that.
 */

const { game } = readFixture(SOUNDS);

describe('the sounds a comparison did not hear whole', () => {
  const every = game.sounds.flatMap(({ name }) => [`played: ${name}`, `finished: ${name}`]);
  const without = (...events: readonly string[]) =>
    unheardSounds(game, new Map(every.filter((e) => !events.includes(e)).map((e) => [e, 1])));

  it('are none where each was started and finished', () => {
    expect(without()).toBe('');
  });

  it('are named, those never started apart from those never finished', () => {
    expect(without('finished: lost')).toBe('never heard to its end: "lost"');
    expect(without('played: hop', 'finished: hop')).toBe('never started: "hop"');
    expect(without('played: hop', 'finished: hop', 'finished: lost', 'finished: thud')).toBe(
      'never started: "hop"; never heard to its end: "lost", "thud"',
    );
  });
});

describe('the command line', { timeout: SOAK_TIMEOUT }, () => {
  const say = (file: string, compileGame: typeof compile) => {
    const lines: string[] = [];
    const code = playtest(['--frames', '1', file], (line) => lines.push(line), compileGame);
    return { code, text: lines.join('\n') };
  };

  it('names a sound always cut off, and one that nothing starts', () => {
    // Three seconds of `wall`: the puck hits something sooner, wherever it is.
    const { code, text } = say(SOUNDS_FIELD, (source, file) => {
      const line = '  low tone pitch 18 to 22 volume 5 for 4 frames\n';
      const long = '  low tone pitch 18 volume 5 for 60 frames\n'.repeat(3);
      const subject = compile(edited(source, line, long), file);
      const [first] = subject.game.sounds;
      if (!first) throw new Error('no sounds');
      const sounds = [...subject.game.sounds, { ...first, name: 'honk' }];
      return { ...subject, game: { ...subject.game, sounds } };
    });
    expect(code).toBe(0);
    expect(text).toMatch(
      /^Rally: \d+ frames agree, seeds 1 to 1; never started: "honk"; never heard to its end: "wall"$/,
    );
  });

  it('says nothing more where every sound was heard whole', () => {
    const { text } = say(SOUNDS_FIELD, compile);
    expect(text).toMatch(/^Rally: \d+ frames agree, seeds 1 to 1$/);
  });
});
