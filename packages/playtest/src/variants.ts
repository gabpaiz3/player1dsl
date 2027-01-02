/**
 * Variants of a lanes game, for the fourth check: "a variant generator, where each
 * generated edit must either match or be refused with a `P1Error`. A plain `Error`
 * counts as a failure" (five-genres design). The edits are the lane-crossing design's
 * list ("When it counts as working": "fewer and more lanes, a lane with no traffic in
 * the middle, all traffic one way, taller art, other speeds and copies, and no
 * counters") and the semantics the playtester holds a lanes ROM to.
 *
 * An edit works on the `.p1` as text, the way an author would change it, and asserts
 * that what it edits is there: an edit that silently changed nothing would judge the
 * unedited game and call it a variant.
 */

import { P1Error } from '@player1dsl/parser';
import { Random } from './input.ts';
import { compile, formatFailure, type Subject, soak, unheardSounds } from './play.ts';

export interface Variant {
  readonly name: string;
  readonly text: string;
}

export interface LanesEdit {
  readonly name: string;
  apply(text: string, random: Random): string;
}

/** What an edit looks for is not in the text. Never a judgement of the game. */
export class AnchorMissing extends Error {
  constructor(what: string) {
    super(`a variant's edit found no ${what.replace(/^an? /, '')}`);
    this.name = 'AnchorMissing';
  }
}

/** `text` with `from`, which must be there exactly `count` times, replaced. */
function replaced(text: string, from: string, to: string, count = 1): string {
  const found = text.split(from).length - 1;
  if (found !== count) throw new AnchorMissing(`${JSON.stringify(from)} ${count} time(s)`);
  return text.replaceAll(from, to);
}

/** A lane line of the lanes block, and its lane's index: from 0 at the top. */
interface LaneLine {
  readonly index: number;
  /** Its line number in `text.split('\n')`. */
  readonly at: number;
  readonly line: string;
  readonly traffic: boolean;
}

const LANE = /^ {4}lane\b/;

function laneLines(text: string): LaneLine[] {
  const lines = text.split('\n');
  const found: LaneLine[] = [];
  lines.forEach((line, at) => {
    if (!LANE.test(line)) return;
    found.push({ index: found.length, at, line, traffic: line.includes(' with ') });
  });
  if (found.length === 0) throw new AnchorMissing('lane lines');
  return found;
}

function withLine(text: string, at: number, line: string | null): string {
  const lines = text.split('\n');
  if (line === null) lines.splice(at, 1);
  else lines[at] = line;
  return lines.join('\n');
}

function trafficLane(text: string, index: number): LaneLine {
  const lane = laneLines(text).find((l) => l.index === index && l.traffic);
  if (!lane) throw new AnchorMissing(`traffic in lane ${index}`);
  return lane;
}

/** The traffic lanes, and the middle ones: neither the first nor the last of them. */
function trafficIndices(text: string): number[] {
  const indices = laneLines(text)
    .filter((l) => l.traffic)
    .map((l) => l.index);
  if (indices.length === 0) throw new AnchorMissing('a lane with traffic');
  return indices;
}

function middleTraffic(text: string): number[] {
  const indices = trafficIndices(text);
  const middle = indices.slice(1, -1);
  if (middle.length === 0) throw new AnchorMissing('a middle lane with traffic');
  return middle;
}

/** Replace one attribute of a lane's traffic, which must be there. */
function trafficAttribute(text: string, index: number, pattern: RegExp, to: string): string {
  const lane = trafficLane(text, index);
  if (!pattern.test(lane.line)) throw new AnchorMissing(`${pattern} in lane ${index}`);
  return withLine(text, lane.at, lane.line.replace(pattern, to));
}

/** A sprite's rows, and where they are, by its name. */
function spriteRows(text: string, sprite: string): { header: number; rows: string[] } {
  const lines = text.split('\n');
  const header = lines.findIndex((line) => new RegExp(`^sprite ${sprite} \\d+x\\d+:$`).test(line));
  if (header < 0) throw new AnchorMissing(`sprite ${sprite}`);
  const rows: string[] = [];
  for (let at = header + 1; /^ {2}[.X]+$/.test(lines[at] ?? ''); at += 1)
    rows.push(lines[at] ?? '');
  return { header, rows };
}

/** The sprite made `height` rows tall, by repeating its second row, or cut to it. */
export function tallerSprite(text: string, sprite: string, height: number): string {
  const { header, rows } = spriteRows(text, sprite);
  const lines = text.split('\n');
  const width = (lines[header] ?? '').match(/(\d+)x\d+:$/)?.[1] ?? '8';
  const middle = rows[1] ?? rows[0] ?? '';
  const made = [rows[0] ?? '', ...Array.from({ length: height - rows.length }, () => middle)];
  const grown = height >= rows.length ? [...made, ...rows.slice(1)] : rows.slice(0, height);
  lines.splice(header, rows.length + 1, `sprite ${sprite} ${width}x${height}:`, ...grown);
  return lines.join('\n');
}

/** One row of a sprite changed, so it is no longer its own mirror image either way. */
function oneSided(text: string, sprite: string): string {
  const { header, rows } = spriteRows(text, sprite);
  const row = rows[1] ?? '';
  // The second row's first pixel flipped: it was the mirror of its last pixel, and of
  // the same pixel in the second row from the bottom.
  const flipped = `  ${row[2] === 'X' ? '.' : 'X'}${row.slice(3)}`;
  if (row.length < 3) throw new AnchorMissing(`rows in sprite ${sprite}`);
  return withLine(text, header + 2, flipped);
}

/** The line that declares the scene's lives, in a game that has them. */
const LIVES = /^( {4}lives \w+ at \()(\d+)(, \d+\) start )(\d+)((?: icon \w+)?)( color )(\w+)$/m;
const GAME_OVER = /^( {2}game over color )(\w+)( until )(joystick[12])( fires)$/m;

const hasLives = (text: string) => LIVES.test(text);

function livesLine(text: string): RegExpMatchArray {
  const found = text.match(LIVES);
  if (!found) throw new AnchorMissing('a line that declares lives');
  return found;
}

function gameOver(text: string): RegExpMatchArray {
  const found = text.match(GAME_OVER);
  if (!found) throw new AnchorMissing('a game over');
  return found;
}

/** A sound's first line, and one of the lines it plays. */
const SOUND = /^sound (\w+)(?: channel ([01]))?:$/;
const SOUND_LINE =
  /^ {2}(tone|low tone|buzz|noise|engine) pitch (\d+)(?: to (\d+))? volume (\d+)( fading)? for (\d+) frames$/;
const KINDS = ['tone', 'low tone', 'buzz', 'noise', 'engine'] as const;

const hasSounds = (text: string) => text.split('\n').some((line) => SOUND.test(line));
const hasLanes = (text: string) => text.split('\n').some((line) => LANE.test(line));

/** A line of a sound as the author wrote it. */
interface Played {
  readonly kind: string;
  readonly pitch: number;
  readonly to: number | null;
  readonly volume: number;
  readonly fading: boolean;
  readonly frames: number;
}

interface SoundText {
  readonly name: string;
  readonly channel: 0 | 1;
  /** Its first line's number in `text.split('\n')`, and the number of the line after its last. */
  readonly header: number;
  readonly end: number;
  readonly lines: readonly (Played & { readonly at: number })[];
}

/** Every sound the text describes, each up to the blank line or the declaration after it. */
function soundTexts(text: string): SoundText[] {
  const lines = text.split('\n');
  const found = lines.flatMap((line, header): SoundText[] => {
    const [whole, name = '', channel] = line.match(SOUND) ?? [];
    if (whole === undefined) return [];
    let end = header + 1;
    while (/^ {2}/.test(lines[end] ?? '')) end += 1;
    const played = lines.slice(header + 1, end).flatMap((body, i) => {
      const [all, kind = '', pitch, to, volume, fading, frames] = body.match(SOUND_LINE) ?? [];
      if (all === undefined) return []; // a comment
      return {
        at: header + 1 + i,
        kind,
        pitch: Number(pitch),
        to: to === undefined ? null : Number(to),
        volume: Number(volume),
        fading: fading !== undefined,
        frames: Number(frames),
      };
    });
    return [{ name, channel: channel === '1' ? 1 : 0, header, end, lines: played }];
  });
  if (found.length === 0) throw new AnchorMissing('a sound');
  return found;
}

function soundText(text: string, name: string): SoundText {
  const sound = soundTexts(text).find((s) => s.name === name);
  if (!sound) throw new AnchorMissing(`sound ${name}`);
  return sound;
}

/** The last score declared, for a rule to add to: `p1` in the design's example. */
function lastScore(text: string): string {
  const name = [...text.matchAll(/^ {4}score (\w+) at /gm)].at(-1)?.[1];
  if (!name) throw new AnchorMissing('a score');
  return name;
}

export const edit = {
  fewerLanes: (text: string, index: number) => withLine(text, trafficLane(text, index).at, null),
  /** `k` traffic lanes more, copies of one, just above the starting lane. */
  moreLanes: (text: string, k: number, from = trafficIndices(text)[0] ?? 1) => {
    const source = trafficLane(text, from);
    const lines = text.split('\n');
    const last = laneLines(text).at(-1);
    if (!last) throw new AnchorMissing('a last lane');
    const unnamed = source.line.replace(/^ {4}lane \w+ (?=(height|color))/, '    lane ');
    lines.splice(last.at, 0, ...Array.from({ length: k }, () => unnamed));
    return lines.join('\n');
  },
  emptyLane: (text: string, index: number) => {
    const lane = trafficLane(text, index);
    return withLine(text, lane.at, lane.line.replace(/ with .*$/, ''));
  },
  oneWay: (text: string, way: 'left' | 'right') => {
    const other = way === 'right' ? 'left' : 'right';
    const count = text.split(`moving ${other} `).length - 1;
    return replaced(text, `moving ${other} `, `moving ${way} `, count || 1);
  },
  speed: (text: string, index: number, speed: number) =>
    trafficAttribute(text, index, /speed \d+/, `speed ${speed}`),
  copies: (text: string, index: number, copies: 1 | 2 | 3, spacing: string) => {
    const lane = trafficLane(text, index);
    const bare = lane.line.replace(/ copies \d \w+$/, '');
    return withLine(text, lane.at, copies === 1 ? bare : `${bare} copies ${copies} ${spacing}`);
  },
  trafficX: (text: string, index: number, x: number) =>
    trafficAttribute(text, index, / at \d+ /, ` at ${x} `),
  crosserX: (text: string, x: number) => {
    const actor = /^( {4}actor \w+ uses \w+ at )\d+( in )/m;
    if (!actor.test(text)) throw new AnchorMissing('the crosser');
    return text.replace(actor, `$1${x}$2`);
  },
  noCounters: (text: string) => {
    // Its lives would be left behind with no band, and refused for that.
    if (hasLives(text)) throw new AnchorMissing('a band of nothing but scores');
    const hud = /\n {2}band \w+ height \d+:\n(?: {4}score .*\n)+/;
    if (!hud.test(text)) throw new AnchorMissing('a band of scores');
    const adds = /^ {2}score \w+ \+= \d+\n/gm;
    if ((text.match(adds) ?? []).length === 0) throw new AnchorMissing('a score add');
    return text.replace(hud, '\n').replace(adds, '');
  },
  oneCounter: (text: string) => {
    const declared = /^ {4}score p1 at .*\n/m;
    const adds = /^ {2}score p1 \+= \d+\n/gm;
    if (!declared.test(text)) throw new AnchorMissing('score p1');
    if ((text.match(adds) ?? []).length === 0) throw new AnchorMissing('an add to score p1');
    return text.replace(declared, '').replace(adds, '');
  },
  height: (text: string, index: number, height: number) => {
    const lane = laneLines(text).find((l) => l.index === index);
    if (!lane) throw new AnchorMissing(`lane ${index}`);
    const bare = lane.line.replace(/ height \d+/, '');
    return withLine(text, lane.at, bare.replace(/ color /, ` height ${height} color `));
  },
  hopsFirst: (text: string) => {
    const traffic = /^ {2}traffic moves within \w+\n/m;
    const hops = /^ {2}\w+ hops with \w+ within \w+\n/m;
    const [t, h] = [text.match(traffic)?.[0], text.match(hops)?.[0]];
    if (!t || !h || text.indexOf(t) > text.indexOf(h))
      throw new AnchorMissing('traffic, then hops');
    return text.replace(h, '').replace(t, `${h}${t}`);
  },
  joystick2: (text: string) =>
    replaced(
      replaced(text, ' controls joystick1', ' controls joystick2'),
      ' hops with joystick1 ',
      ' hops with joystick2 ',
    ),
  startMiddle: (text: string, index: number) => {
    const lane = trafficLane(text, index);
    const colour = lane.line.match(/ color (\w+)/)?.[1];
    if (!colour) throw new AnchorMissing(`a colour in lane ${index}`);
    const emptied = withLine(text, lane.at, `    lane mid color ${colour}`);
    const moved = replaced(emptied, ' in start color ', ' in mid color ');
    const returns = moved.split(' returns to start\n').length - 1;
    return replaced(moved, ' returns to start\n', ' returns to mid\n', returns || 1);
  },
  hitsNoReturn: (text: string) => {
    const rule = /(when \w+ hits traffic:\n(?: {2}.*\n)*?) {2}\w+ returns to \w+\n/;
    if (!rule.test(text)) throw new AnchorMissing('a return in the hits rule');
    return text.replace(rule, '$1');
  },
  reachesNoReturn: (text: string) => {
    const rule = /(when \w+ reaches \w+:\n(?: {2}.*\n)*?) {2}\w+ returns to \w+\n/;
    if (!rule.test(text)) throw new AnchorMissing('a return in a reaches rule');
    return text.replace(rule, '$1');
  },
  livesStart: (text: string, start: number) => {
    livesLine(text);
    return text.replace(LIVES, `$1$2$3${start}$5$6$7`);
  },
  livesX: (text: string, x: number) => {
    livesLine(text);
    return text.replace(LIVES, `$1${x}$3$4$5$6$7`);
  },
  livesDigit: (text: string) => {
    if (livesLine(text)[5] === '') throw new AnchorMissing('an icon');
    return text.replace(LIVES, '$1$2$3$4$6$7');
  },
  overColour: (text: string, colour: string) => {
    gameOver(text);
    return text.replace(GAME_OVER, `$1${colour}$3$4$5`);
  },
  overButton: (text: string, button: 'joystick1' | 'joystick2') => {
    gameOver(text);
    return text.replace(GAME_OVER, `$1$2$3${button}$5`);
  },
  /** One line of a sound, counted from 0, with some of it written another way. */
  soundLine: (text: string, name: string, index: number, change: Partial<Played>) => {
    const line = soundText(text, name).lines[index];
    if (!line) throw new AnchorMissing(`line ${index} of sound ${name}`);
    const { kind, pitch, to, volume, fading, frames } = { ...line, ...change };
    const slide = to === null ? '' : ` to ${to}`;
    const fade = fading ? ' fading' : '';
    const made = `  ${kind} pitch ${pitch}${slide} volume ${volume}${fade} for ${frames} frames`;
    return withLine(text, line.at, made);
  },
  soundChannel: (text: string, name: string, channel: 0 | 1) =>
    withLine(text, soundText(text, name).header, `sound ${name} channel ${channel}:`),
  /** A sound taken out, every `play` of it, and any rule that did nothing else. */
  soundOut: (text: string, name: string) => {
    const { header, end } = soundText(text, name);
    const lines = text.split('\n');
    lines.splice(header, end - header);
    const without = lines.join('\n');
    const play = new RegExp(`^ {2}play ${name}\\n`, 'gm');
    if (!play.test(without)) throw new AnchorMissing(`a play of ${name}`);
    return without.replace(play, '').replace(/^when [^\n]*:\n(?! )/gm, '');
  },
  addRule: (text: string, rule: string) => {
    if (!/\nwhen \w+ reaches /.test(text)) throw new AnchorMissing('a reaches rule');
    return `${text.replace(/\n*$/, '\n')}\n${rule}\n`;
  },
};

const pick = <T>(random: Random, from: readonly T[]) => random.pick(from);

/** Each edit with its parameters drawn from a seed. */
export const lanesEdits: readonly LanesEdit[] = [
  { name: 'fewer-lanes', apply: (t, r) => edit.fewerLanes(t, pick(r, trafficIndices(t))) },
  { name: 'more-lanes', apply: (t, r) => edit.moreLanes(t, r.between(1, 7)) },
  { name: 'empty-middle', apply: (t, r) => edit.emptyLane(t, pick(r, middleTraffic(t))) },
  { name: 'one-way', apply: (t, r) => edit.oneWay(t, pick(r, ['left', 'right'] as const)) },
  { name: 'taller-car', apply: (t, r) => tallerSprite(t, 'car', r.between(7, 16)) },
  { name: 'taller-frog', apply: (t, r) => tallerSprite(t, 'frog', r.between(9, 15)) },
  { name: 'one-sided-art', apply: (t) => oneSided(oneSided(t, 'car'), 'frog') },
  {
    // Another speed than the lane has: an edit that draws the same one changes nothing.
    name: 'speed',
    apply: (t, r) => {
      const index = pick(r, trafficIndices(t));
      const now = trafficLane(t, index).line.match(/speed (\d+)/)?.[1];
      return edit.speed(
        t,
        index,
        pick(
          r,
          [1, 2, 3, 4].filter((s) => String(s) !== now),
        ),
      );
    },
  },
  {
    // Other copies than the lane has, for the same reason.
    name: 'copies',
    apply: (t, r) => {
      const index = pick(r, trafficIndices(t));
      const now = trafficLane(t, index).line.match(/copies (\d \w+)$/)?.[1] ?? '1';
      const counts = [2, 3] as const;
      const choices: (readonly [1 | 2 | 3, string])[] = [
        [1, ''],
        ...counts.flatMap((n) => ['close', 'medium', 'wide'].map((w) => [n, w] as const)),
      ];
      const [copies, spacing] = pick(
        r,
        choices.filter(([n, w]) => (n === 1 ? '1' : `${n} ${w}`) !== now),
      );
      return edit.copies(t, index, copies, spacing);
    },
  },
  {
    name: 'traffic-x',
    apply: (t, r) => edit.trafficX(t, pick(r, trafficIndices(t)), pick(r, [0, 149, 150, 159, 77])),
  },
  {
    name: 'crosser-x',
    apply: (t, r) => edit.crosserX(t, pick(r, [0, 7, 8, 141, 142, 149, 150])),
  },
  { name: 'no-counters', apply: (t) => edit.noCounters(t) },
  { name: 'one-counter', apply: (t) => edit.oneCounter(t) },
  {
    name: 'heights',
    apply: (t, r) => edit.height(t, pick(r, laneLines(t)).index, r.between(9, 30)),
  },
  { name: 'hops-first', apply: (t) => edit.hopsFirst(t) },
  { name: 'joystick2', apply: (t) => edit.joystick2(t) },
  { name: 'start-middle', apply: (t, r) => edit.startMiddle(t, pick(r, middleTraffic(t))) },
  { name: 'hits-no-return', apply: (t) => edit.hitsNoReturn(t) },
  { name: 'reaches-no-return', apply: (t) => edit.reachesNoReturn(t) },
  {
    name: 'reaches-start',
    apply: (t) => edit.addRule(t, `when frog reaches start:\n  score ${lastScore(t)} += 1`),
  },
  {
    name: 'two-reaches-goal',
    apply: (t) => edit.addRule(t, `when frog reaches goal:\n  score ${lastScore(t)} += 1`),
  },
];

/** The same for a game with lives, beside those above. */
export const livesEdits: readonly LanesEdit[] = [
  {
    // Another number than the game has. Four icons are refused, and four as a digit are not.
    name: 'lives-start',
    apply: (t, r) => {
      const now = Number(livesLine(t)[4]);
      return edit.livesStart(
        t,
        pick(
          r,
          [1, 2, 3, 4, 9].filter((n) => n !== now),
        ),
      );
    },
  },
  { name: 'lives-digit', apply: (t) => edit.livesDigit(t) },
  { name: 'lives-x', apply: (t, r) => edit.livesX(t, pick(r, [84, 101, 117, 118])) },
  {
    name: 'over-colour',
    apply: (t, r) => {
      const now = gameOver(t)[2];
      const colours = ['yellow', 'blue', 'green', 'night'].filter((c) => c !== now);
      return edit.overColour(t, pick(r, colours));
    },
  },
  {
    name: 'over-button',
    apply: (t) => edit.overButton(t, gameOver(t)[4] === 'joystick1' ? 'joystick2' : 'joystick1'),
  },
];

/** One line of one sound, drawn, and its place in the sound. */
function drawnLine(text: string, random: Random) {
  const { name, lines } = pick(random, soundTexts(text));
  const index = random.between(0, lines.length - 1);
  const line = lines[index];
  if (!line) throw new AnchorMissing(`a line in sound ${name}`);
  return { name, index, line };
}

/** A whole number from `low` to `high` that is none of `but`. */
function another(random: Random, low: number, high: number, ...but: readonly unknown[]): number {
  const all = Array.from({ length: high - low + 1 }, (_, i) => low + i);
  return pick(
    random,
    all.filter((n) => !but.includes(n)),
  );
}

/**
 * The same for a game with sound, lanes or none (sound design, "When it counts as working", 2:
 * "Changing a kind, pitch, volume, length or channel in the source changes the sound as
 * written"). None draws what the line has now, or what would make a `to` or a `fading` do
 * nothing, which is `E255`. A channel can still be refused, where a rule plays on both.
 */
export const soundEdits: readonly LanesEdit[] = [
  {
    name: 'sound-kind',
    apply: (t, r) => {
      const { name, index, line } = drawnLine(t, r);
      const kind = pick(
        r,
        KINDS.filter((k) => k !== line.kind),
      );
      return edit.soundLine(t, name, index, { kind });
    },
  },
  {
    name: 'sound-pitch',
    apply: (t, r) => {
      const { name, index, line } = drawnLine(t, r);
      return edit.soundLine(t, name, index, { pitch: another(r, 0, 31, line.pitch, line.to) });
    },
  },
  {
    name: 'sound-slide',
    apply: (t, r) => {
      const { name, index, line } = drawnLine(t, r);
      if (line.frames === 1) throw new AnchorMissing('a line long enough to slide');
      return edit.soundLine(t, name, index, { to: another(r, 0, 31, line.pitch, line.to) });
    },
  },
  {
    name: 'sound-volume',
    apply: (t, r) => {
      const { name, index, line } = drawnLine(t, r);
      const volume = another(r, line.fading ? 2 : 1, 15, line.volume);
      return edit.soundLine(t, name, index, { volume });
    },
  },
  {
    name: 'sound-length',
    apply: (t, r) => {
      const { name, index, line } = drawnLine(t, r);
      const least = line.fading || line.to !== null ? 2 : 1;
      return edit.soundLine(t, name, index, { frames: another(r, least, 60, line.frames) });
    },
  },
  {
    name: 'sound-channel',
    apply: (t, r) => {
      const { name, channel } = pick(r, soundTexts(t));
      return edit.soundChannel(t, name, channel === 0 ? 1 : 0);
    },
  },
  { name: 'sound-out', apply: (t, r) => edit.soundOut(t, pick(r, soundTexts(t)).name) },
];

/**
 * The variants CI plays, each expected to agree with a rule that scores, hits or
 * reaches firing (the plan's open decision 5): one of each kind of change the design
 * lists, and the semantics a ROM could most easily get wrong. Written for the surface.
 */
export const CI_VARIANTS: readonly { readonly name: string; make(text: string): string }[] = [
  { name: 'fewer-lanes (lane 4)', make: (t) => edit.fewerLanes(t, 4) },
  { name: 'more-lanes (6)', make: (t) => edit.moreLanes(t, 6) },
  { name: 'empty-middle (lane 4)', make: (t) => edit.emptyLane(t, 4) },
  { name: 'one-way (right)', make: (t) => edit.oneWay(t, 'right') },
  { name: 'taller-car (15)', make: (t) => tallerSprite(t, 'car', 15) },
  { name: 'one-sided-art', make: (t) => oneSided(oneSided(t, 'car'), 'frog') },
  { name: 'speed (3 in lane 1)', make: (t) => edit.speed(t, 1, 3) },
  { name: 'copies (3 close in lane 1)', make: (t) => edit.copies(t, 1, 3, 'close') },
  { name: 'crosser-x (142)', make: (t) => edit.crosserX(t, 142) },
  { name: 'no-counters', make: (t) => edit.noCounters(t) },
  { name: 'hits-no-return', make: (t) => edit.hitsNoReturn(t) },
  { name: 'joystick2', make: (t) => edit.joystick2(t) },
];

/** Variants that must be refused, each with the code measured for it. */
export const REFUSED_VARIANTS: readonly {
  readonly name: string;
  readonly code: string;
  make(text: string): string;
}[] = [
  { name: 'speed (4 in lane 1)', code: 'E234', make: (t) => edit.speed(t, 1, 4) },
  { name: 'copies (3 wide in lane 1)', code: 'E237', make: (t) => edit.copies(t, 1, 3, 'wide') },
  { name: 'taller-car (16)', code: 'E515', make: (t) => tallerSprite(t, 'car', 16) },
  { name: 'crosser-x (150)', code: 'E510', make: (t) => edit.crosserX(t, 150) },
  { name: 'more-lanes (8): 18 lanes', code: 'E515', make: (t) => edit.moreLanes(t, 8) },
];

/**
 * And of a game with lives: how many, how they are shown, and how the game ends. Written for
 * `tests/fixtures/p1/lives/frog-lives.p1`. Each must agree with a game ended and started again.
 */
export const LIVES_VARIANTS: readonly { readonly name: string; make(text: string): string }[] = [
  { name: 'lives-start (1)', make: (t) => edit.livesStart(t, 1) },
  { name: 'lives-start (2)', make: (t) => edit.livesStart(t, 2) },
  { name: 'lives-digit', make: (t) => edit.livesDigit(t) },
  { name: 'lives-digit (9)', make: (t) => edit.livesStart(edit.livesDigit(t), 9) },
  {
    // The digit 0 is green on a green bar, and cannot be seen.
    name: 'lives-digit, over-colour (green)',
    make: (t) => edit.overColour(edit.livesDigit(t), 'green'),
  },
  { name: 'lives-x (117)', make: (t) => edit.livesX(t, 117) },
  { name: 'over-colour (blue)', make: (t) => edit.overColour(t, 'blue') },
  { name: 'over-button (joystick2)', make: (t) => edit.overButton(t, 'joystick2') },
  {
    name: 'joystick2, hop and button',
    make: (t) => edit.overButton(edit.joystick2(t), 'joystick2'),
  },
];

/** Each refused with the code SPEC 4.3 or 4.4 gives it. */
export const REFUSED_LIVES_VARIANTS: typeof REFUSED_VARIANTS = [
  { name: 'lives-start (0)', code: 'E243', make: (t) => edit.livesStart(t, 0) },
  { name: 'lives-start (4 icons)', code: 'E243', make: (t) => edit.livesStart(t, 4) },
  { name: 'lives-x (118)', code: 'E244', make: (t) => edit.livesX(t, 118) },
  { name: 'over-colour (night)', code: 'E252', make: (t) => edit.overColour(t, 'night') },
  { name: 'over-colour (hud)', code: 'E252', make: (t) => edit.overColour(t, 'hud') },
];

/**
 * And of a game with sound: each thing a line of it can say, said otherwise, a sound moved to the
 * other channel, and a sound taken out. Written for `tests/fixtures/p1/sounds.p1`.
 */
export const SOUND_VARIANTS: readonly { readonly name: string; make(text: string): string }[] = [
  { name: 'sound-kind (hop engine)', make: (t) => edit.soundLine(t, 'hop', 0, { kind: 'engine' }) },
  { name: 'sound-pitch (hop 31)', make: (t) => edit.soundLine(t, 'hop', 0, { pitch: 31 }) },
  { name: 'sound-pitch (hop 0)', make: (t) => edit.soundLine(t, 'hop', 0, { pitch: 0 }) },
  {
    // The longest line there is, and a slide that changes once, half way along it.
    name: 'sound-slide (hop 12 to 11 for 60)',
    make: (t) => edit.soundLine(t, 'hop', 0, { to: 11, frames: 60 }),
  },
  {
    // Half way is half a pitch, and no slide of the fixtures' lands on one.
    name: 'sound-slide (hop 10 to 11 for 3)',
    make: (t) => edit.soundLine(t, 'hop', 0, { pitch: 10, to: 11, frames: 3 }),
  },
  {
    name: 'sound-slide (hop 11 to 10 for 3)',
    make: (t) => edit.soundLine(t, 'hop', 0, { pitch: 11, to: 10, frames: 3 }),
  },
  { name: 'sound-volume (hop 15)', make: (t) => edit.soundLine(t, 'hop', 0, { volume: 15 }) },
  { name: 'sound-volume (splat 2)', make: (t) => edit.soundLine(t, 'splat', 0, { volume: 2 }) },
  { name: 'sound-length (hop 1)', make: (t) => edit.soundLine(t, 'hop', 0, { frames: 1 }) },
  {
    // `crossed` cuts off the hop that gets the frog there.
    name: 'sound-channel (hop 1)',
    make: (t) => edit.soundChannel(t, 'hop', 1),
  },
  {
    // All 240 frames a game may have. Two sounds start past entry 127 of the ROM's tables, a fade
    // has sums over 255, and a line after the first slides from a pitch that is not the first's.
    name: 'sound-long (crossed for 180)',
    make: (t) =>
      [{ frames: 60 }, { to: 30, frames: 60 }, { volume: 15, frames: 60 }].reduce(
        (text, change, line) => edit.soundLine(text, 'crossed', line, change),
        t,
      ),
  },
  { name: 'sound-out (hop)', make: (t) => edit.soundOut(t, 'hop') },
  {
    // What is left is all on channel 1.
    name: 'sound-out (hop and thud)',
    make: (t) => edit.soundOut(edit.soundOut(t, 'hop'), 'thud'),
  },
];

/** Each refused with the code SPEC 4.3 or 4.5 gives it. */
export const REFUSED_SOUND_VARIANTS: typeof REFUSED_VARIANTS = [
  {
    name: 'sound-pitch (hop 32)',
    code: 'E254',
    make: (t) => edit.soundLine(t, 'hop', 0, { pitch: 32 }),
  },
  {
    name: 'sound-volume (hop 0)',
    code: 'E254',
    make: (t) => edit.soundLine(t, 'hop', 0, { volume: 0 }),
  },
  {
    name: 'sound-length (hop 61)',
    code: 'E254',
    make: (t) => edit.soundLine(t, 'hop', 0, { frames: 61 }),
  },
  {
    name: 'sound-slide (hop 12 to 12)',
    code: 'E255',
    make: (t) => edit.soundLine(t, 'hop', 0, { to: 12 }),
  },
  {
    name: 'sound-length (splat 1)',
    code: 'E255',
    make: (t) => edit.soundLine(t, 'splat', 0, { frames: 1 }),
  },
  // The `run out` rule plays `lost` there.
  { name: 'sound-channel (thud 1)', code: 'E256', make: (t) => edit.soundChannel(t, 'thud', 1) },
];

/** How many times a pair is drawn again when one of its edits finds nothing to edit. */
const DRAWS = 20;

/**
 * The named variants first (CI's, then the refused ones), then `count` pairs of edits
 * with their parameters drawn from `seed`.
 *
 * The named variants are written for the design's example. On another lanes game one
 * may find nothing to edit, such as lane 4's traffic in a game whose lane 4 has none:
 * it is left out, and `skipped` is told, and the rest are still made. A pair is drawn
 * again when one of its edits finds nothing to edit after the other (no counters, then
 * one counter), or changes nothing, or the two together give the base game back (the
 * same art flipped twice): a variant that is the base game would be judged as if it
 * were one. A game with lives has the lives variants and edits beside the others, and a game
 * with sound has the sound ones, which are all that a game with no lanes is given.
 */
export function lanesVariants(
  text: string,
  seed: number,
  count: number,
  skipped: (name: string, reason: string) => void = () => {},
): Variant[] {
  const named: Variant[] = [];
  const lives = hasLives(text);
  const sounds = hasSounds(text);
  const edits = [
    ...(hasLanes(text) || !sounds ? [...lanesEdits, ...(lives ? livesEdits : [])] : []),
    ...(sounds ? soundEdits : []),
  ];
  for (const { name, make } of [
    ...CI_VARIANTS,
    ...REFUSED_VARIANTS,
    ...(lives ? [...LIVES_VARIANTS, ...REFUSED_LIVES_VARIANTS] : []),
    ...(sounds ? [...SOUND_VARIANTS, ...REFUSED_SOUND_VARIANTS] : []),
  ]) {
    try {
      named.push({ name, text: make(text) });
    } catch (error) {
      if (!(error instanceof AnchorMissing)) throw error;
      skipped(name, error.message);
    }
  }
  const random = new Random(seed);
  const pairs: Variant[] = [];
  for (let i = 0; i < count; i += 1) {
    for (let draw = 0; ; draw += 1) {
      const [first, second] = [random.pick(edits), random.pick(edits)];
      try {
        const once = first.apply(text, random);
        const twice = second.apply(once, random);
        if (once === text || twice === once || twice === text) {
          throw new AnchorMissing(`change in ${first.name} + ${second.name}`);
        }
        pairs.push({ name: `${first.name} + ${second.name}`, text: twice });
        break;
      } catch (error) {
        if (!(error instanceof AnchorMissing) || draw >= DRAWS) throw error;
      }
    }
  }
  return [...named, ...pairs];
}

export type VariantVerdict =
  | {
      readonly kind: 'agrees';
      readonly frames: number;
      readonly played: boolean;
      /** The sounds not heard whole, as `unheardSounds` names them, where there are any. */
      readonly unheard?: string;
    }
  | { readonly kind: 'refused'; readonly code: string }
  | { readonly kind: 'failed'; readonly reason: string };

/**
 * Compile a variant and play it: agreement, a refusal with a `P1Error`, or a failure,
 * which is any other error, compiling or playing, or a frame on which the ROM and the
 * interpreter disagree. `frames` 0 plays the staged runs only: a plan always holds
 * every staged run, and adds open play only while fewer than `frames` are planned.
 * `played` says a rule that scores, hits or reaches fired, so the agreement was about
 * a game in which something happened. In a game with lives, agreeing also takes a game that
 * ended and one started after it: `soak` throws without them.
 */
export function judgeVariant(
  variant: Variant,
  seed: number,
  frames: number,
  compileGame: (text: string, file: string) => Subject = compile,
): VariantVerdict {
  let subject: Subject;
  try {
    subject = compileGame(variant.text, `${variant.name}.p1`);
  } catch (error) {
    if (error instanceof P1Error) {
      return { kind: 'refused', code: error.diagnostics[0]?.code ?? 'no code' };
    }
    return { kind: 'failed', reason: `compiling: ${String(error)}` };
  }
  try {
    const result = soak(subject, seed, frames);
    if (result.failure) return { kind: 'failed', reason: formatFailure(result.failure) };
    const played = [...result.events.keys()].some((event) => event.startsWith('fired: '));
    const unheard = unheardSounds(subject.game, result.events);
    return { kind: 'agrees', frames: result.frames, played, ...(unheard && { unheard }) };
  } catch (error) {
    return { kind: 'failed', reason: `playing: ${String(error)}` };
  }
}
