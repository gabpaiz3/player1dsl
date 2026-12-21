import type { DeclaredWrite, TemplateEntry } from './catalog.ts';

/**
 * The registers each entry declares, read off `tests/goldens/tank-arena.trace`
 * frame 0 and cross-checked against `examples/tank-arena/reference/tank-arena.asm`.
 *
 * An entry declares the registers ITS OWN rendered lines depend on, not every
 * register the trace shows on its lines. Those differ, and the difference is
 * not sloppiness: setup code shares the line the next loop's first WSYNC ends,
 * so the top wall's first traced line (57) carries `COLUP0`/`COLUP1` written
 * for the FIELD, and the bottom wall's first traced line (224) carries the
 * `GRP0`/`GRP1` clears that end the field. Charging those to `solid-run` would
 * say a wall's appearance depends on the tank colours, which it does not.
 *
 * Timing classes are the hardware's, not a preference --
 * `packages/runtime/test/timing-agreement.test.ts` holds them to the emulator's
 * table.
 */
const PF0: DeclaredWrite = { register: 0x0d, timing: 'deadline' };
const PF1: DeclaredWrite = { register: 0x0e, timing: 'deadline' };
const PF2: DeclaredWrite = { register: 0x0f, timing: 'deadline' };
const COLUP0: DeclaredWrite = { register: 0x06, timing: 'deadline' };
const COLUP1: DeclaredWrite = { register: 0x07, timing: 'deadline' };
const GRP0: DeclaredWrite = { register: 0x1b, timing: 'deadline' };
const GRP1: DeclaredWrite = { register: 0x1c, timing: 'deadline' };
const ENABL: DeclaredWrite = { register: 0x1f, timing: 'deadline' };
const COLUBK: DeclaredWrite = { register: 0x09, timing: 'deadline' };
const NUSIZ1: DeclaredWrite = { register: 0x05, timing: 'deadline' };

/**
 * The three entries tank-arena's three row-group shapes need.
 *
 * "One catalog entry" in the step-3 design means one GENRE-DEFINING field
 * kernel. The other two are band kernels the same example needs. No fourth
 * entry is added speculatively.
 */
export const ENTRIES: readonly TemplateEntry[] = [
  {
    id: 'two-sprite-static-field',
    summary: 'two players over a playfield that is static within the band',
    applies: { kinds: ['loop'], objects: 2, copies: 'none', ball: false, playfield: true },
    // Primes gfx0/gfx1 one line ahead, then writes GRP0/GRP1 in horizontal
    // blank at the top of each iteration. Reference ROM: priming happens on
    // frame line 65, first rendered line is 66.
    cost: { entryLines: 1, exitLines: 0 },
    perLineData: true,
    // PF0/PF1/PF2 draw the side walls (line 65); COLUP0/COLUP1 are the tank
    // colours, written in the top wall's blank (line 57) because that is the
    // blank available; GRP0/GRP1 are the tanks themselves.
    writes: [PF0, PF1, PF2, COLUP0, COLUP1, GRP0, GRP1],
  },
  {
    id: 'two-sprite-ball-field',
    summary: 'two players and the ball, one line per pass, with no playfield',
    // Two PLAYER objects, plus the ball, matched exactly. A three-player
    // request has objects 3 and matches nothing here.
    applies: { kinds: ['loop'], objects: 2, copies: 'none', ball: true, playfield: false },
    // MEASURED 2026-12-17 (docs/kernel-measurements.md, "Rally's field kernel,
    // measured"): `paddles-and-ball-1line.asm`, grown into
    // examples/rally/reference/field.asm. The entry row primes the per-line
    // bytes as 0 and the loop's first pass writes them, so the line the entry
    // runs on renders the previous region: one entry line, observed at line
    // 58. The loop is 74 cycles on every line but the last (73), read from the
    // trace. cycles.ts's static worst case says 77 for the same line and would
    // refuse it, which is why this cost is the measurement's and the emitter
    // guarantees the placement it rests on.
    cost: { entryLines: 1, exitLines: 0 },
    perLineData: true,
    // COLUP0/COLUP1 are the players' colours, hoisted onto the line before the
    // entry row as the tank kernel's are. GRP0, GRP1 and ENABL are the three
    // hblank writes. The ball's colour is COLUPF and its width CTRLPF, written
    // once at reset, so neither is this entry's.
    writes: [COLUP0, COLUP1, GRP0, GRP1, ENABL],
  },
  {
    id: 'solid-run',
    summary: 'a run of identical lines with the playfield set once',
    applies: { kinds: ['run'], objects: 0, copies: 'none', ball: false, playfield: true },
    // PF0/PF1/PF2 are written before the loop and are valid from that same
    // line. Reference ROM: the bottom wall's writes and its first rendered
    // line are both frame line 224.
    cost: { entryLines: 0, exitLines: 0 },
    perLineData: false,
    writes: [PF0, PF1, PF2],
  },
  {
    id: 'bcd-score-band',
    summary: 'one BCD digit per player, drawn from a template font',
    applies: { kinds: ['glyphs'], objects: 2, copies: 'none', ball: false, playfield: false },
    // Blank rows, glyph rows and trailing blank rows are all inside the band's
    // authored height; nothing is charged outside it. That is why entryLines is
    // 0 despite perLineData being true -- see the note on TemplateEntry.
    cost: { entryLines: 0, exitLines: 0 },
    perLineData: true,
    // PF0/PF1/PF2 are cleared so no arena wall shows behind the score.
    writes: [PF0, PF1, PF2, COLUP0, COLUP1, GRP0, GRP1],
  },
  {
    id: 'lane-kernel',
    summary: "lane crossing's lanes, write for write examples/frog-crossing/reference/lanes.asm",
    // The crosser on P0 in every lane, and each lane's traffic on P1, its
    // copies the hardware's (NUSIZ1). The three kinds are separate row groups,
    // each charged its own lines, so nothing is charged as entry or exit.
    applies: {
      kinds: ['lane-entry', 'lane-boundary', 'lane'],
      objects: 2,
      copies: 'hardware-nusiz',
      ball: false,
      playfield: false,
    },
    cost: { entryLines: 0, exitLines: 0 },
    // Every lane line reads its art through `(ptr),y`, after the line's WSYNC.
    perLineData: true,
    // COLUBK is each lane's colour, every row; COLUP0 the crosser's, set after
    // the HUD; COLUP1 and NUSIZ1 each traffic lane's, on its boundary; GRP0 and
    // GRP1 the crosser and the traffic, every row.
    writes: [COLUBK, COLUP0, COLUP1, NUSIZ1, GRP0, GRP1],
  },
];

export function entryById(id: string): TemplateEntry | undefined {
  return ENTRIES.find((entry) => entry.id === id);
}
