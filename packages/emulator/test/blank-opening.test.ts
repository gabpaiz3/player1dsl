import { assembleSource } from '@player1dsl/assembler';
import { build, check } from '@player1dsl/compiler';
import { parse } from '@player1dsl/parser';
import { describe, expect, it } from 'vitest';
import { touching } from '../../compiler/test/support/blank-openings.ts';
import { Machine } from '../src/index.ts';

/**
 * 262 lines on every frame when vertical blank's first rule is as long as it can
 * be, sharing its line with the end of vertical sync or given the next one.
 *
 * The frame is only long when the rule's ACTIONS run, and no rule here can bring
 * the tank back to the wall: a move would be the first rule instead. So the test
 * moves the tank's byte between frames, to the wall and away, every other frame.
 */
const XMIN = 1;
const FRAMES = 60;

function play(source: string): { long: number[]; contacts: number[] } {
  const { rom, symbols } = assembleSource(source, 'opening.asm');
  const at = (name: string) => {
    const address = symbols.get(name);
    if (address === undefined) throw new Error(`no ${name} in the ROM`);
    return address - 0x80;
  };
  const [x, flag] = [at('tank0_x'), at('tank0_left_touch')];
  const machine = new Machine(rom);
  machine.runFrame(); // reset's partial frame
  const long: number[] = [];
  const contacts: number[] = [];
  for (let frame = 0; frame < FRAMES; frame += 1) {
    machine.riot.ram[x] = frame % 2 === 1 ? XMIN : 40;
    if (machine.runFrame().scanlines !== 262) long.push(frame);
    if (machine.riot.ram[flag] === 1) contacts.push(frame);
  }
  return { long, contacts };
}

const source = (stores: number) => build(check(parse(touching(stores), 'opening.p1'))).source;
const everyOther = Array.from({ length: FRAMES / 2 }, (_, i) => 2 * i + 1);

describe("FRAME-1: vertical blank's first rule, after the end of vertical sync", () => {
  it.each([
    [6, 'the longest that shares the line: 76 as charged'],
    [7, 'the shortest given a line of its own'],
    [8, 'the longest admitted'],
  ])('%i stores, %s: 262 lines', (stores) => {
    expect(play(source(stores))).toEqual({ long: [], contacts: everyOther });
  });

  // Worked out by hand, then run: 9 for the opening, 8 to the contact, 5 for its
  // flag, 30 for the stores, 5 to set it, 3 for the `jmp` and 3 for the WSYNC, so
  // the line ends on cycle 63. 12 cycles more fit and 14 do not.
  it.each([
    [6, []],
    [7, everyOther],
  ])('known positive: %i `nop`s more in the longest that shares the line', (nops, long) => {
    const skip = '    bne .tc0Done        ; already fired this contact\n';
    const text = source(6);
    expect(text.split(skip)).toHaveLength(2);
    expect(play(text.replace(skip, skip + '    nop\n'.repeat(nops)))).toEqual({
      long,
      contacts: everyOther,
    });
  });

  it('known positive: without the line it was given, every frame is a line short', () => {
    const text = source(8);
    const line = /^ {4}sta WSYNC +; the first rule would overrun this line\n/m;
    expect(text).toMatch(line);
    expect(play(text.replace(line, '')).long).toHaveLength(FRAMES);
  });
});
