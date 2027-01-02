import { readFileSync } from 'node:fs';
import { compile, edit, type Interpreter, type Subject } from '../../src/index.ts';
import { edited } from './playtest-corpus.ts';
import { readGame } from './playtest-lives.ts';

/** The two games with sound: one with lanes and an end, and one with neither. */
export const SOUNDS = 'tests/fixtures/p1/sounds.p1';
export const SOUNDS_FIELD = 'tests/fixtures/p1/sounds-field.p1';

/** One frame of a sound, as the tests write it: "noise 12/10" is pitch 12 at volume 10. */
const spell = (kind: string, entries: string) => entries.split(' ').map((e) => `${kind} ${e}`);

/**
 * Every frame of the two games' sounds, worked out by hand from the design's "What each form
 * means" and the fixtures' own lines. Nothing that is tested made any of it.
 */
export const WORKED = {
  hop: spell('tone', '12/6 12/6 12/6 12/6'),
  // 12 to 2 over 14 frames, fading from 10: 12 - 10i/13, and 10(14 - i)/14.
  splat: spell('noise', '12/10 11/10 10/9 10/8 9/8 8/7 7/6 7/5 6/5 5/4 4/3 4/3 3/2 2/1'),
  crossed: [
    ...spell('low tone', '14/8 14/8 14/8 14/8 14/8 19/8 19/8 19/8 19/8 19/8'),
    ...spell('low tone', '24/8 24/8 24/7 24/6 24/5 24/4 24/4 24/3 24/2 24/1'),
  ],
  // 20 to 8 over 12 frames: 20 - 12i/11. Then a fade from 8 over 20: 8(20 - i)/20.
  lost: [
    ...spell('buzz', '20/12 19/12 18/12 17/12 16/12 15/12 13/12 12/12 11/12 10/12 9/12 8/12'),
    ...spell('engine', '6/8 6/8 6/8 6/7 6/7 6/6 6/6 6/6 6/5 6/5'),
    ...spell('engine', '6/4 6/4 6/4 6/3 6/3 6/2 6/2 6/2 6/1 6/1'),
  ],
  thud: spell('low tone', '6/9 6/9 6/8 6/7 6/6 6/5 6/4 6/3 6/2 6/1'),
  knock: spell('tone', '8/6 8/6 8/6'),
  wall: spell('low tone', '18/5 19/5 21/5 22/5'),
  // 10 to 1 over 12 frames: 10 - 9i/11. Then a fade from 8 over 24: (24 - i)/3.
  miss: [
    ...spell('buzz', '10/8 9/8 8/8 8/8 7/8 6/8 5/8 4/8 3/8 3/8 2/8 1/8'),
    ...spell('engine', '9/8 9/8 9/8 9/7 9/7 9/7 9/6 9/6 9/6 9/5 9/5 9/5'),
    ...spell('engine', '9/4 9/4 9/4 9/3 9/3 9/3 9/2 9/2 9/2 9/1 9/1 9/1'),
  ],
} as const satisfies Record<string, readonly string[]>;

/**
 * `sounds.p1` with 120 frames more, played on reaching a lane with a car in it. Nobody can
 * stand there for so long: the frog is squashed, and `splat` cuts the sound off.
 */
export function soundsMidRoad(): string {
  const road = edited(
    readFileSync(SOUNDS, 'utf8'),
    'lane color asphalt with car at 60',
    'lane mid color asphalt with car at 60',
  );
  const sound =
    'sound half channel 1:\n  engine pitch 4 to 27 volume 6 for 60 frames\n' +
    '  buzz pitch 27 volume 9 fading for 60 frames\n\nscene crossing:';
  return `${edited(road, 'scene crossing:', sound)}\nwhen frog reaches mid:\n  play half\n`;
}

/** What one channel holds, spelt as `WORKED` is, and "-" for silence. */
export function channel(state: Pick<Interpreter, 'heard'>, number: 0 | 1): string {
  const heard = state.heard(number);
  return heard ? `${heard.kind} ${heard.pitch}/${heard.volume}` : '-';
}

/*
 * `sounds.p1` with its sounds played by assembly written here by hand, from the design, before
 * the compiler could play any: a second player beside its own. The compiler builds the game with
 * its sounds taken out, and what is below is added to that. The interpreter reads the game whole.
 */

/** The sounds in the order they are in the table. */
const TABLE = ['hop', 'splat', 'crossed', 'lost', 'thud'] as const;
/** The design's column "The chip's number". */
const AUDC: Readonly<Record<string, number>> = {
  tone: 4,
  'low tone': 12,
  buzz: 1,
  noise: 8,
  engine: 3,
};
/** Two bytes the game leaves alone. Each holds 1 more than its channel's entry, 0 for none. */
const PLAYING = ['$F0', '$F1'] as const;
const CONTROL = ['$15', '$16'] as const;
const FREQUENCY = ['$17', '$18'] as const;
const VOLUME = ['$19', '$1A'] as const;
/** The bits of `AUDC` and `AUDF` that go nowhere, all set: the chip does not read them. */
const NOT_READ = [0xf0, 0xe0] as const;
/** In a volume, one of the bits it does not read, which here marks a sound's last frame. */
const LAST = 0x80;

/** `play`: a store, as the first thing in its rule. */
export function starts(sound: (typeof TABLE)[number], channel: 0 | 1): string {
  const before = TABLE.slice(0, TABLE.indexOf(sound));
  const entry = before.reduce((n, name) => n + WORKED[name].length, 1);
  return `    lda #${entry}            ; play ${sound}\n    sta ${PLAYING[channel]}\n`;
}

/** One line of overscan that writes a channel's registers, playing or not. */
export const plays = (channel: 0 | 1): string => `    ldx ${PLAYING[channel]}
    beq .off${channel}
    lda SoundC-1,x
    sta ${CONTROL[channel]}
    lda SoundF-1,x
    sta ${FREQUENCY[channel]}
    lda SoundV-1,x
    sta ${VOLUME[channel]}
    bmi .last${channel}
    inc ${PLAYING[channel]}
    bne .done${channel}
.last${channel}
    lda #0
    sta ${PLAYING[channel]}
    beq .done${channel}
.off${channel}
    stx ${VOLUME[channel]}
.done${channel}
    sta WSYNC
`;

function table(): string {
  const entries = TABLE.flatMap((name) =>
    WORKED[name].map((entry, i) => {
      const [, kind = '', pitch, volume] = /^(.+) (\d+)\/(\d+)$/.exec(entry) ?? [];
      const control = AUDC[kind];
      if (control === undefined) throw new Error(`no kind in "${entry}"`);
      const last = i === WORKED[name].length - 1 ? LAST : 0;
      return [control | NOT_READ[0], (31 - Number(pitch)) | NOT_READ[1], Number(volume) | last];
    }),
  );
  return ['SoundC', 'SoundF', 'SoundV']
    .map((label, i) => `${label}\n${entries.map((e) => `    .byte ${e[i]}\n`).join('')}`)
    .join('');
}

const SOUNDS_TEXT = readFileSync(SOUNDS, 'utf8');
/** The game with its sounds, every `play` and the `hops` rule taken out. */
export const SILENCED = TABLE.reduce((text, name) => edit.soundOut(text, name), SOUNDS_TEXT);

/** Each `play` put where its rule runs, the player after every rule, and the table. */
function withPlays(source: string): string {
  const after = (text: string, from: string, added: string) => edited(text, from, from + added);
  let text = source;
  // A hop that moves the frog, in each of the four ways.
  text = after(text, '    dex\n    stx frog_lane\n', starts('hop', 0));
  text = after(text, '    inx\n    stx frog_lane\n', starts('hop', 0));
  text = after(text, '; carry is set\n    sta frog_x\n', starts('hop', 0));
  text = after(text, '; carry is clear\n    sta frog_x\n', starts('hop', 0));
  text = after(text, '    cmp #1\n    bne .rc0Done\n', starts('crossed', 1));
  text = after(
    text,
    '    bne .hit0Done        ; already scored this contact\n',
    starts('splat', 1),
  );
  const ends = starts('lost', 1) + starts('thud', 0);
  text = after(text, '    lda frogs_lives\n    bne .outDone\n', ends);
  // The restart, where the button has just been found down. Its stores have no cycles to spare.
  const restarts = '; held since the game was played\n    ldx #0\n';
  text = after(text, restarts, `    stx ${PLAYING[0]}\n    stx ${PLAYING[1]}\n`);
  // After every rule, and on the frames that run none.
  text = edited(text, '.overDone\n    ldx #28\n', `.overDone\n${plays(0)}${plays(1)}    ldx #26\n`);
  const vectors = '; The vectors sit in the top 6 bytes';
  return edited(text, vectors, `${table()}\n${vectors}`);
}

/** The game and its ROM. `mutate` edits the assembly with the sounds in it. */
export function soundingByHand(mutate: (source: string) => string = (source) => source): Subject {
  const silent = compile(SILENCED, 'sounds-by-hand.p1', (source) => mutate(withPlays(source)));
  return { ...silent, game: readGame(SOUNDS_TEXT, SOUNDS).game };
}

/** The same game on a ROM that plays none of it, as if its sounds had been dropped. */
export function compileSilenced(): Subject {
  return { ...compile(SILENCED, 'silenced.p1'), game: readGame(SOUNDS_TEXT, SOUNDS).game };
}
