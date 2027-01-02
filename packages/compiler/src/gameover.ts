/**
 * The end of a game, and the next one: SPEC 4.3, "Lives and the end of a game".
 *
 * A game with a `run out` rule runs each blanked region's rules in two ARMS.
 * The live arm is the rules. The frozen arm runs instead while the game is over:
 * it waits for the button in vertical blank, and forgets the picture's contacts
 * in overscan. Both spend the same scanlines, which is what keeps a frozen frame
 * 262 lines long, and is the one real danger of stopping a game.
 *
 * A game without one has no gate, no byte and no write from here.
 */

import {
  CPU_CYCLES_PER_SCANLINE,
  cycleCost,
  fragmentCosts,
  type Store,
  stores,
} from '@player1dsl/runtime';
import type { GameIr, Variable, WhenRunOutIr } from './ir.ts';
import type { RamMap } from './ram.ts';
import { openingLineBreak, type Region, ruleLines } from './rule-lines.ts';
import { channelByte, soundChannels } from './sound.ts';

/**
 * 0 while a game is played. 1 once it is over, until the button is found up, and
 * then 2: armed, so the next frame that finds it down starts a new game.
 */
export const GAME_OVER = 'gameOver';
const WAITING = 1;
const ARMED = 2;

/**
 * `gameOver`, as a byte the allocator places, for a game that can end. Never in
 * `game.variables`: it is the lowering's, not the language's, as `hopArrived` is.
 */
export function gameOverByte(game: GameIr): Variable[] {
  return game.runOut ? [{ name: GAME_OVER, type: 'byte', initial: 0 }] : [];
}

const WSYNC = '    sta WSYNC';

/** Each region's prefix for the gate's labels. */
const LABELS: Readonly<Record<Region, string>> = {
  'vertical-blank': '.blank',
  overscan: '.over',
};

export interface Gated {
  /** The test, both arms padded alike, and the jump over the frozen one. */
  readonly code: string[];
  /** Scanlines either arm spends. */
  readonly lines: number;
  /** How many of them are there only because the first rule does not fit beside the opening. */
  readonly opening: number;
  /** The dearer arm as it runs, test and all, for a budget that must not add the two. */
  readonly worst: string[];
  /**
   * What the live arm still runs after its last WSYNC: its jump over the frozen
   * arm, on the line of whatever follows the gate. The caller charges it there.
   */
  readonly closing: string[];
}

/**
 * Run `live` while a game is played and `frozen` while it is over.
 *
 * Each arm is costed ALONE and the shorter is padded with lines: costing the
 * joined text would charge both. `before` is what has already run on the line
 * the gate starts on. It, the test and the jump to the arm are costed with that
 * arm's own first rule, and where they do not fit one line the rule starts on
 * the next. So the gate never makes a rule too long that was not.
 */
export function gate(
  live: readonly string[],
  frozen: readonly string[],
  region: Region,
  ram: RamMap,
  before: readonly string[],
): Gated {
  const zeroPage = new Set(ram.slots.keys());
  const label = LABELS[region];
  const test = [`    lda ${GAME_OVER}`, `    beq ${label}Live`];
  const toFrozen = [`    jmp ${label}Frozen          ; too far for a branch`];
  const closing = [`    jmp ${label}Done`];

  const arm = (way: readonly string[], rules: readonly string[]) => {
    const code = [...openingLineBreak([...before, ...way], rules, zeroPage), ...rules];
    return { way, code, lines: ruleLines(code, ram, region) };
  };
  const arms = [arm(test, live), arm([...test, ...toFrozen], frozen)] as const;
  const lines = Math.max(...arms.map((a) => a.lines));
  const opening = lines - Math.max(ruleLines(live, ram, region), ruleLines(frozen, ram, region));
  const pad = (a: (typeof arms)[number]): string[] => [
    ...a.code,
    ...Array.from({ length: lines - a.lines }, () => WSYNC),
  ];
  const [liveCode, frozenCode] = [pad(arms[0]), pad(arms[1])];

  // Read both back as they run, opening included: the padding was worked out
  // from each arm's own lines, and a miscount is a frame of the wrong length.
  const paths = [
    [...arms[0].way, ...liveCode],
    [...arms[1].way, ...frozenCode],
  ] as const;
  for (const path of paths) {
    const { fragments, remainder } = fragmentCosts([...before, ...path], { zeroPage });
    const over = fragments.find((f) => f.cycles > CPU_CYCLES_PER_SCANLINE);
    if (fragments.length !== lines || remainder !== 0 || over) {
      throw new Error(
        `an arm of the ${region} gate was lined into ${lines} scanlines, but reading it back ` +
          (over
            ? `one of them runs ${over.cycles} cycles of ${CPU_CYCLES_PER_SCANLINE}`
            : `finds ${fragments.length}, and ${remainder} cycles after them`),
      );
    }
  }

  const livePath = [...paths[0], ...closing];
  const cost = (path: readonly string[]) => cycleCost(path, { zeroPage });
  return {
    code: [
      `; ${region}: the rules, or what runs instead while the game is over`,
      ...test,
      ...toFrozen,
      `${label}Live`,
      ...liveCode,
      ...closing,
      `${label}Frozen`,
      ...frozenCode,
      `${label}Done`,
    ],
    lines,
    opening,
    worst: cost(livePath) >= cost(paths[1]) ? livePath : [...paths[1]],
    closing,
  };
}

/**
 * A block of a blanked region's rules, lined: gated when the game can end, and as
 * it stands when `frozen` is null. `before` is what has already run on the line it
 * starts on, and `closing` what has on the line it ends on, for the next block.
 */
export function linedRules(
  live: readonly string[],
  frozen: readonly string[] | null,
  region: Region,
  ram: RamMap,
  before: readonly string[],
): Gated {
  if (frozen) return gate(live, frozen, region, ram, before);
  if (live.length === 0) return { code: [], lines: 0, opening: 0, worst: [], closing: [...before] };
  const given = openingLineBreak(before, live, new Set(ram.slots.keys()));
  const code = [...given, ...live];
  return {
    code,
    lines: ruleLines(code, ram, region),
    opening: given.length,
    worst: code,
    closing: [],
  };
}

/** Each joystick's fire button: bit 7 of its register is 0 while it is held. */
const BUTTONS: Readonly<Record<WhenRunOutIr['control'], string>> = {
  joystick1: 'INPT4',
  joystick2: 'INPT5',
};

/**
 * Vertical blank while the game is over: read the button once, and on the frame
 * that restarts, put back EVERY value the game declares, zeros included, and
 * silence every channel it uses: what plays on them is not a declared value.
 *
 * One fragment reads the button. Up arms the restart. Down restarts once armed,
 * and before that is a button held since the game was played, which does not
 * count. Restarting clears `gameOver`, and each fragment of stores runs only if
 * it finds it clear, so a frame that restarts and one that waits spend the same
 * lines. Overscan reads the cleared byte too and runs its live arm.
 *
 * The stores are split where a line would overrun, from what they cost as
 * emitted. They are straight-line code: their worst case is what they take.
 */
export function frozenBlank(game: GameIr, label: string): string[] {
  const rule = game.runOut;
  if (!rule) throw new Error('a game that never ends has no frozen arm');
  const declared = [
    ...game.variables.map((variable): Store => [variable.name, variable.initial & 0xff]),
    ...soundChannels(game).map((channel): Store => [channelByte(channel), 0]),
  ];
  const zeroPage = new Set([GAME_OVER, ...declared.map(([name]) => name)]);

  const restart = (values: readonly Store[], i: number): string[] => [
    `    lda ${GAME_OVER}`,
    `    bne ${label}Wait${i}`,
    ...stores(values),
    `${label}Wait${i}`,
    WSYNC,
  ];
  const lines: Store[][] = [[]];
  for (const value of declared) {
    const line = lines.at(-1) ?? [];
    const cycles = cycleCost(restart([...line, value], 0), { zeroPage });
    if (cycles <= CPU_CYCLES_PER_SCANLINE) line.push(value);
    else lines.push([value]);
  }

  return [
    `; the game is over: ${rule.control}'s button, up and then down, starts the next`,
    `    ldx #${ARMED}`,
    `    bit ${BUTTONS[rule.control]}               ; bit 7 is 0 while it is held`,
    `    bmi ${label}Set            ; up: the next press restarts`,
    `    lda ${GAME_OVER}`,
    `    cmp #${ARMED}`,
    `    bne ${label}Read           ; held since the game was played`,
    '    ldx #0',
    `${label}Set`,
    `    stx ${GAME_OVER}`,
    `${label}Read`,
    WSYNC,
    '; a new game: everything the game declares, as it was declared',
    ...lines.flatMap(restart),
  ];
}

/**
 * Overscan while the game is over: forget this picture's contacts, so that none
 * of them is found by a `hits` rule in the next game.
 */
export function frozenOverscan(): string[] {
  return ["    sta CXCLR              ; the frozen picture's contacts never count", WSYNC];
}

/**
 * `when NAME run out`: after every `hits` rule, the game is over at 0 lives. One
 * fragment. It runs only in the live arm, so it ends a game once. `plays` is its
 * sounds, lowered: the player runs after this, so they are heard from this frame.
 */
export function runOutCheck(
  rule: WhenRunOutIr,
  label: string,
  plays: readonly string[] = [],
): string[] {
  return [
    `; when ${rule.lives} run out`,
    `    lda ${rule.variable}`,
    `    bne ${label}Done`,
    ...plays,
    `    lda #${WAITING}                  ; over, and waiting for the button to be up`,
    `    sta ${GAME_OVER}`,
    `${label}Done`,
    WSYNC,
  ];
}
