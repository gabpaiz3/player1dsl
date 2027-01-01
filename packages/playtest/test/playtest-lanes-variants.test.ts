import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  CI_VARIANTS,
  compile,
  edit,
  judgeVariant,
  lanesEdits,
  lanesVariants,
  Random,
  REFUSED_VARIANTS,
  soak,
  tallerSprite,
  type Variant,
  type VariantVerdict,
  variants,
} from '../src/index.ts';
import { LANES, SOAK_SEED } from './support/playtest-corpus.ts';

/**
 * The variant generator for the fourth check: each variant of the design's example
 * either agrees with the interpreter or is refused with a `P1Error`, and a plain
 * `Error` is a failure (five-genres design). The codes below were measured while
 * planning lane crossing phase F, and again here.
 */

const SURFACE = readFileSync(LANES, 'utf8');

describe('the edits', () => {
  it.each(lanesEdits.map((e) => [e.name, e] as const))(
    '%s changes the text, and refuses a text without what it edits',
    (_, { apply }) => {
      const changed = apply(SURFACE, new Random(1));
      expect(changed).not.toBe(SURFACE);
      // A game with no lanes, no sprites and no rules: nothing any edit looks for.
      expect(() => apply('game "Empty"\ntarget ntsc\ncartridge 4k\n', new Random(1))).toThrow(
        'found no',
      );
    },
  );

  // The case above has neither, so whichever of the two is looked for first hides the other.
  const adding = lanesEdits.filter((e) => ['reaches-start', 'two-reaches-goal'].includes(e.name));

  it.each(adding.map((e) => [e.name, e] as const))(
    '%s refuses a game with scores and no reaches rule',
    (_, { apply }) => {
      const noRule = SURFACE.replaceAll(' reaches ', ' hits ');
      expect(noRule).toMatch(/^ {4}score /m);
      expect(() => apply(noRule, new Random(1))).toThrow('found no reaches rule');
    },
  );

  it.each(adding.map((e) => [e.name, e] as const))(
    '%s refuses a game with a reaches rule and no score',
    (_, { apply }) => {
      const noScore = SURFACE.replace(/^ {4}score .*\n/gm, '');
      expect(noScore).toMatch(/^when \w+ reaches /m);
      expect(() => apply(noScore, new Random(1))).toThrow('found no score');
    },
  );

  it.each(adding.map((e) => [e.name, e] as const))('%s adds to the last score', (_, { apply }) => {
    const scores = [...SURFACE.matchAll(/^ {4}score (\w+) at /gm)].map(([, name]) => name);
    expect(scores).toEqual(['p0', 'p1']);
    expect(apply(SURFACE, new Random(1))).toMatch(/:\n {2}score p1 \+= 1\n$/);
  });

  it('covers every edit of the plan`s table', () => {
    expect(lanesEdits.map((e) => e.name)).toEqual([
      'fewer-lanes',
      'more-lanes',
      'empty-middle',
      'one-way',
      'taller-car',
      'taller-frog',
      'one-sided-art',
      'speed',
      'copies',
      'traffic-x',
      'crosser-x',
      'no-counters',
      'one-counter',
      'heights',
      'hops-first',
      'joystick2',
      'start-middle',
      'hits-no-return',
      'reaches-no-return',
      'reaches-start',
      'two-reaches-goal',
    ]);
  });

  it('makes a sprite as tall as asked, keeping its first and last rows', () => {
    const tall = tallerSprite(SURFACE, 'car', 15);
    expect(tall).toContain('sprite car 8x15:\n  .XX..XX.\n  XXXXXXXX\n');
    const rows = tall.split('sprite car 8x15:\n')[1]?.split('\n\n')[0]?.split('\n') ?? [];
    expect(rows).toHaveLength(15);
    expect(rows.at(-1)).toBe('  .XX..XX.');
  });
});

describe('lanesVariants', () => {
  it('is the same from one seed, and another from another', () => {
    const one = lanesVariants(SURFACE, 1, 30);
    expect(lanesVariants(SURFACE, 1, 30)).toEqual(one);
    expect(lanesVariants(SURFACE, 2, 30)).not.toEqual(one);
    expect(one).toHaveLength(CI_VARIANTS.length + REFUSED_VARIANTS.length + 30);
  });

  /*
   * The named variants are written for the surface. On another lanes game an edit may
   * find nothing to edit (the reference has no traffic in lane 4, no-hud no scores):
   * that variant is left out, and said so, and the rest are still made. Until the
   * review of PR 61 this threw `AnchorMissing` out of `npm run variants`.
   */
  it.each([
    ['the reference', 'tests/fixtures/p1/frog-crossing-reference.p1', ['fewer-lanes (lane 4)']],
    ['no-hud', 'tests/fixtures/p1/lanes/no-hud.p1', ['fewer-lanes (lane 4)', 'no-counters']],
  ])('leaves out, and names, a named variant %s has nothing for', (_, file, absent) => {
    const skipped: string[] = [];
    const all = lanesVariants(readFileSync(file, 'utf8'), 1, 5, (name) => skipped.push(name));
    expect(skipped).toEqual(expect.arrayContaining(absent));
    const names = all.map((v) => v.name);
    for (const name of absent) expect(names).not.toContain(name);
    expect(names).toContain('joystick2');
    expect(all.length + skipped.length).toBe(CI_VARIANTS.length + REFUSED_VARIANTS.length + 5);
  });

  /*
   * An edit can undo another or change nothing: `one-sided-art` twice flips the same
   * pixels back, and `traffic-x` can draw the x a lane already has. Such a variant is
   * the base game again, judged as if it were a variant (review of PR 61: 10 of 2,000
   * pairs over seeds 1 to 50 before this).
   */
  it('never makes a pair that is the base game again', () => {
    for (let seed = 1; seed <= 50; seed += 1) {
      const pairs = lanesVariants(SURFACE, seed, 40).slice(-40);
      expect(pairs.filter((v) => v.text === SURFACE).map((v) => `${seed}: ${v.name}`)).toEqual([]);
    }
  });

  it('starts with the named variants, then pairs of edits', () => {
    const all = lanesVariants(SURFACE, 1, 3);
    expect(all.slice(0, CI_VARIANTS.length).map((v) => v.name)).toEqual(
      CI_VARIANTS.map((v) => v.name),
    );
    for (const pair of all.slice(-3)) expect(pair.name).toMatch(/^[\w-]+ \+ [\w-]+$/);
  });
});

describe('judgeVariant', () => {
  it.each(REFUSED_VARIANTS.map((v) => [v.name, v] as const))(
    'refuses %s with its code',
    (name, { code, make }) => {
      expect(judgeVariant({ name, text: make(SURFACE) }, SOAK_SEED, 0)).toEqual({
        kind: 'refused',
        code,
      });
    },
    60_000,
  );

  it('calls a plain Error a failure, never a refusal', () => {
    const verdict = judgeVariant({ name: 'x', text: SURFACE }, SOAK_SEED, 0, () => {
      throw new Error('the compiler fell over');
    });
    expect(verdict).toEqual({ kind: 'failed', reason: 'compiling: Error: the compiler fell over' });
  });

  it('calls a ROM that disagrees a failure', () => {
    // The entry line's black written as $02: the picture's COLUBK on line 54.
    const verdict = judgeVariant({ name: 'grey', text: SURFACE }, SOAK_SEED, 0, (text, file) =>
      compile(text, file, (asm) => {
        const from =
          '    lda #0\n    sta COLUBK              ; black: this line carries the HMOVE comb';
        expect(asm).toContain(from);
        return asm.replace(from, from.replace('#0', '#$02'));
      }),
    );
    expect(verdict.kind).toBe('failed');
    expect(verdict.kind === 'failed' && verdict.reason).toContain('colour COLUBK line 54');
  });

  /*
   * MEASURED 2026-12-21: 6 traffic lanes added (16 lanes) is the most that builds,
   * and 7 (17 lanes: 147 lines left, 8 each, under the 9 the art needs) is E515, as
   * the plan derived (161 - 2k lines for 10 + k lanes). 8 added, 18 lanes, is E515
   * too, among the refused variants.
   */
  it.each([
    [6, null],
    [7, 'E515'],
  ] as const)('with %i traffic lanes added: %s', (k, code) => {
    const text = edit.moreLanes(SURFACE, k);
    if (code === null) expect(() => compile(text, 'more.p1')).not.toThrow();
    else expect(() => compile(text, 'more.p1')).toThrow(code);
  });
});

describe('the variants CI plays', () => {
  it.each(CI_VARIANTS.map((v) => [v.name, v] as const))(
    '%s agrees over its staged runs, with a rule fired',
    (name, { make }) => {
      const verdict = judgeVariant({ name, text: make(SURFACE) }, SOAK_SEED, 0);
      expect(verdict).toEqual({ kind: 'agrees', frames: expect.any(Number), played: true });
    },
    180_000,
  );

  it('hits-no-return holds a contact and ends it', () => {
    // The corpus's hit rule returns the frog, so only this variant can show `held:`
    // and `ended:` for `frog hits traffic`.
    const subject = compile(edit.hitsNoReturn(SURFACE), 'hits-no-return.p1');
    const { failure, events } = soak(subject, SOAK_SEED, 0);
    expect(failure).toBeNull();
    expect([...events.keys()]).toEqual(
      expect.arrayContaining(['held: frog hits traffic', 'ended: frog hits traffic']),
    );
  }, 180_000);
});

describe('npm run variants', () => {
  const run = (args: readonly string[], judge: (v: Variant) => VariantVerdict) => {
    const lines: string[] = [];
    const code = variants(args, (line) => lines.push(line), judge);
    return { code, text: lines.join('\n') };
  };
  const agrees: VariantVerdict = { kind: 'agrees', frames: 10, played: true };

  it('exits 0 when every variant agrees or is refused', () => {
    const { code, text } = run(['--count', '2', LANES], (v) =>
      v.name.startsWith('speed (4') ? { kind: 'refused', code: 'E234' } : agrees,
    );
    expect(code).toBe(0);
    expect(text).toContain('speed (4 in lane 1): refused, E234');
    expect(text).toMatch(/19 variants, 18 agree \(18 with a rule fired\), 1 refused, 0 failed$/);
  });

  it('exits 1 for one failure, and for agreement in which nothing fired', () => {
    const failing = run(['--count', '0', LANES], (v) =>
      v.name === 'joystick2' ? { kind: 'failed', reason: 'frame 9' } : agrees,
    );
    expect(failing.code).toBe(1);
    expect(failing.text).toContain('joystick2: FAILED\nframe 9');
    const idle = run(['--count', '0', LANES], () => ({ ...agrees, played: false }));
    expect(idle.code).toBe(1);
  });

  it.each(['tests/fixtures/p1/frog-crossing-reference.p1', 'tests/fixtures/p1/lanes/no-hud.p1'])(
    'plays %s, naming the variants it leaves out',
    (file) => {
      const { code, text } = run(['--count', '1', file], () => agrees);
      expect(code).toBe(0);
      expect(text).toContain('fewer-lanes (lane 4): left out, a variant');
    },
  );

  it.each([[['--count', 'x']], [['--seed']], [['--fast']], [[LANES, LANES]]])(
    'exits 2 for %j',
    (args) => {
      expect(run(args, () => agrees).code).toBe(2);
    },
  );
});
