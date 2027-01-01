import { assembleSource } from '@player1dsl/assembler';
import { build, check } from '@player1dsl/compiler';
import { P1Error, parse } from '@player1dsl/parser';
import { describe, expect, it } from 'vitest';
import { ENDINGS, type Ending, mostThatFit } from '../../compiler/test/support/overscan-endings.ts';
import { Machine, SWCHA_IDLE } from '../src/index.ts';

/**
 * 262 lines on every frame, for each way a scene can end its picture, with the
 * longest first rule that shares the picture's last line and the longest the
 * compiler admits at all, which is given a line of its own.
 *
 * `build.test.ts` holds the lines charged to numbers worked out by hand. This runs
 * the ROMs. A frame only comes out long when the rule's ACTIONS run, so each
 * run also has to show the contact, and the last test lengthens the same rule
 * in the emitted assembly to show the run can see a long frame at all.
 */

/** Joystick 1 on one frame, active low. */
function stick(ending: Ending, frame: number): number {
  if (ending.stick === 'right') return SWCHA_IDLE & ~0x80;
  if (ending.stick === 'hop' && frame === 0) return SWCHA_IDLE & ~0x10;
  return SWCHA_IDLE;
}

/** The frames that are not 262 lines, and the frames whose rule ran its actions. */
function play(ending: Ending, source: string): { long: number[]; contacts: number[] } {
  const { rom, symbols } = assembleSource(source, 'ending.asm');
  const flag = symbols.get(ending.flag);
  if (flag === undefined) throw new Error(`no ${ending.flag} in the ROM for ${ending.name}`);
  const machine = new Machine(rom);
  machine.runFrame(); // reset's partial frame
  machine.runFrame();
  const long: number[] = [];
  const contacts: number[] = [];
  let before = machine.riot.ram[flag - 0x80];
  for (let frame = 0; frame < ending.frames; frame += 1) {
    if (machine.runFrame({ swcha: stick(ending, frame) }).scanlines !== 262) long.push(frame);
    const now = machine.riot.ram[flag - 0x80];
    if (now === 1 && before === 0) contacts.push(frame);
    before = now;
  }
  return { long, contacts };
}

/**
 * The longest rule the compiler admits, found by asking it rather than from the
 * table, so a compiler that admits too much is run on what it admitted.
 */
function longest(ending: Ending): string {
  let source: string | undefined;
  for (let actions = 1; ; actions += 1) {
    try {
      source = build(check(parse(ending.source(actions), 'ending.p1'))).source;
    } catch (error) {
      if (!(error instanceof P1Error) || error.diagnostics[0]?.code !== 'E706') throw error;
      if (source === undefined) throw new Error(`${ending.name} admits no action at all`);
      return source;
    }
  }
}

describe('FRAME-1: the first `hits` rule, after each way a picture can end', () => {
  it.each(ENDINGS)('$name: 262 lines with the longest rule that shares its line', (ending) => {
    const game = check(parse(ending.source(mostThatFit(ending)), 'ending.p1'));
    const { long, contacts } = play(ending, build(game).source);
    expect(contacts.length).toBeGreaterThan(0);
    expect(long).toEqual([]);
  });

  it.each(ENDINGS)('$name: 262 lines with the longest rule admitted', (ending) => {
    const { long, contacts } = play(ending, longest(ending));
    expect(contacts.length).toBeGreaterThan(0);
    expect(long).toEqual([]);
  });

  /**
   * The known positive: the same ROM with 40 more cycles of `nop` where the
   * rule's actions begin. Long on exactly the frames the actions ran.
   */
  it.each(ENDINGS)('$name: 40 cycles more, and the contact frames are long', (ending) => {
    const source = longest(ending);
    const skip = '    bne .hit0Done        ; already scored this contact\n';
    expect(source.split(skip)).toHaveLength(2);
    const longer = source.replace(skip, skip + '    nop\n'.repeat(20));
    const { long, contacts } = play(ending, longer);
    expect(contacts.length).toBeGreaterThan(0);
    expect(long).toEqual(contacts);
  });
});
