/**
 * A second reading of the same game, one frame at a time.
 *
 * Takes the checked game IR and the ledger's line ranges, and says what every
 * variable should hold. It shares no code with the compiler's lowering; the
 * semantics come from:
 *
 *   - docs/SPEC.md 4.3, "Rules and update timing";
 *   - docs/superpowers/specs/2026-12-14-joystick-pong-design.md: "Rule order is
 *     a semantic, not an accident" (moves, then edge events, then the picture,
 *     then `hits`), "Signed state", and "The conditional: edge events" (once per
 *     contact, at the place the clamp rests);
 *   - `ir.ts`, for what each field means, the debounce flags included;
 *   - for a lanes game, docs/superpowers/specs/2026-12-19-lane-crossing-design.md,
 *     "What the new forms mean", and SPEC 4.4, "A full build plays" (lane crossing
 *     phase D): traffic, hops, `reaches`, `returns` and `CROSSER hits traffic`.
 *     Never the compiler's lowering of them;
 *   - for a game with lives, SPEC 4.3, "What happens on which frame, exactly", items 1
 *     to 7, cited below by number, and
 *     docs/superpowers/specs/2026-12-31-lives-and-game-over-design.md;
 *   - for sound, docs/superpowers/specs/2027-01-01-sound-design.md and SPEC 4.3 and 4.5.
 *
 * A DISAGREEMENT WITH A ROM IS A FINDING. Settle it from those texts; never
 * edit this file until the two agree.
 *
 * Rules of one kind run in the order they are written, and each sees what the ones
 * before it stored (SPEC 4.3). Neither corpus game can tell that from any other order.
 */

import type {
  ActorIr,
  AssignRule,
  CrosserIr,
  Edge,
  GameIr,
  HopRule,
  LanesIr,
  LedgerRow,
  MoveRule,
  PlayRule,
  ReturnRule,
  RuleAction,
  SoundIr,
  TrafficIr,
  WhenReachesIr,
} from '@player1dsl/compiler';
import { type Rests, restsOf, topLine } from './geometry.ts';
import { type Channel, framesOf, type Heard } from './sound.ts';

/**
 * What one joystick is doing. No joystick holds two opposite directions, and a
 * `move` refuses them; a hop resolves them, because SPEC 4.4 says how.
 */
export interface Stick {
  readonly up: boolean;
  readonly down: boolean;
  readonly left: boolean;
  readonly right: boolean;
  /** Its fire button. It is not a direction: a stick with only this held is centred. */
  readonly fire: boolean;
}

export type Direction = 'up' | 'down' | 'left' | 'right';

/** Both joysticks for one frame, by the names a `.p1` gives them. */
export interface Sticks {
  readonly joystick1: Stick;
  readonly joystick2: Stick;
}

export const IDLE: Stick = {
  up: false,
  down: false,
  left: false,
  right: false,
  fire: false,
};

/** A one-digit score: adds wrap at ten (SPEC 7.1, and `digits` is always 1). */
const SCORE_MODULUS = 10;

/**
 * Traffic x wraps at 160 (design: "X is 0 to 159", "a car leaving one edge appears
 * at the other"; SPEC 4.4: "wrapping at 160").
 */
const TRAFFIC_MODULUS = 160;

/** A sideways hop's pixels (design: "Left and right move 8 pixels, within x 0 to 149"). */
const HOP_PIXELS = 8;
/** SPEC 4.4: "a left hop from x below 8 or a right hop from x above 141 moves nothing". */
const LEFT_HOP_FROM = 8;
const RIGHT_HOP_UNTIL = 141;

/** The joysticks a hop can read: any other control is `E702` (SPEC 4.4). */
const HOP_CONTROLS: readonly string[] = ['joystick1', 'joystick2'];

/** The name a `traffic` rule uses for every car in the block (design: "`traffic`"). */
const TRAFFIC = 'traffic';

/** Which of a stick's directions a hop takes, in the order SPEC 4.4 resolves them. */
const HOP_ORDER = ['up', 'down', 'left', 'right'] as const;

/**
 * The refusals SPEC 4.4 says `E708` keeps, and `E702`, checked once when the
 * interpreter is made, so that a bad IR never plays a frame. Each says "is not
 * supported" with the SPEC's reason, as the compiler's refusals do.
 */
function refuseLanesForms(game: GameIr): void {
  const lanesForms = (actions: readonly RuleAction[]) =>
    actions.filter((a) => a.kind === 'traffic' || a.kind === 'hop' || a.kind === 'return');
  const whens = [...game.collisions, ...game.touches, ...game.reaches];
  const every = game.everyFrame.actions;
  const refuse = (what: string, why: string) => {
    throw new Error(`${what} is not supported: ${why}`);
  };
  if (game.scene.lanes === null) {
    const found = [
      ...lanesForms(every).map((a) => `"${a.kind}"`),
      ...whens.flatMap((rule) => lanesForms(rule.actions).map((a) => `"${a.kind}"`)),
      ...game.reaches.map(() => '"reaches"'),
      ...game.collisions
        .filter(({ a, b }) => a === TRAFFIC || b === TRAFFIC)
        .map(() => '"hits traffic"'),
    ];
    if (found.length > 0) {
      refuse(
        `the lanes form ${found[0]}`,
        'SPEC 4.4: "Any lanes form in a game with no lanes block is `E708` too"',
      );
    }
    return;
  }
  for (const rule of whens) {
    for (const action of rule.actions) {
      if (action.kind === 'traffic' || action.kind === 'hop') {
        refuse(
          `"${action.kind}" in a "when" rule`,
          'SPEC 4.4: "`E708` still refuses...`hops` or `traffic moves` inside any `when` rule"',
        );
      }
    }
  }
  if (every.some((a) => a.kind === 'return')) {
    refuse(
      '"returns" in "every frame"',
      'SPEC 4.4: "`E708` still refuses...`returns` in `every frame`"',
    );
  }
  const hops = every.filter((a) => a.kind === 'hop');
  if (hops.length > 1) {
    refuse(
      'a second "hops"',
      'SPEC 4.4: "`E708` still refuses...a second `hops` rule for the crosser"',
    );
  }
  if (every.filter((a) => a.kind === 'traffic').length > 1) {
    refuse(
      'a second "traffic moves"',
      'SPEC 4.4: "`E708` still refuses...a second `traffic moves` rule, which would move each car twice a frame"',
    );
  }
  for (const hop of hops) {
    if (!HOP_CONTROLS.includes(hop.control)) {
      refuse(
        `a hop with "${hop.control}"`,
        'SPEC 4.4: "The hop reads the joystick its own rule names...; any other control is `E702`"',
      );
    }
  }
}

/** The scene's lives, or null. */
type Lives = NonNullable<GameIr['runOut']>;

/** The state that holds a game's lives (SPEC 4.4: "one `byte`, `<name>_lives`"). */
export function livesVariable(name: string): string {
  return `${name}_lives`;
}

/**
 * What SPEC 4.3 and 4.4 give no meaning about lives, and the checker refuses: refused
 * here too, once, so that an IR built by hand never plays a frame. An interpreter that
 * ignored such a form would agree with a ROM that ignored it.
 */
function refuseLivesForms(game: GameIr): void {
  const refuse = (what: string, why: string) => {
    throw new Error(`${what} is not supported: ${why}`);
  };
  const { runOut, scene } = game;
  const counters = scene.scores.filter((score) => score.lives !== null);
  if (counters.length > 1) {
    refuse('a second counter of lives', 'SPEC 4.4: "A scene has one counter of lives (`E248`)"');
  }
  const [counter] = counters;
  if (counter?.name !== runOut?.lives) {
    refuse(
      counter ? `"lives ${counter.name}" with no rule` : `"when ${runOut?.lives} run out"`,
      'SPEC 4.3: "Lives need the rule, and the rule needs something that takes them (`E247`)"',
    );
  }
  const variable = counter ? livesVariable(counter.name) : null;
  if (runOut !== null && runOut.variable !== variable) {
    refuse(`a run out rule about "${runOut.variable}"`, 'SPEC 4.4: the state is `<name>_lives`');
  }
  const only = 'SPEC 4.3: "Nothing else changes lives" than `lives NAME -= 1`, in a `when` rule';
  if (game.everyFrame.actions.some((a) => a.kind === 'loseLife')) {
    refuse('a life taken in "every frame"', only);
  }
  const actions = [game.everyFrame, ...game.touches, ...game.reaches, ...game.collisions].flatMap(
    (rule) => rule.actions,
  );
  for (const action of actions) {
    if (action.kind === 'loseLife') {
      if (action.variable !== variable) refuse(`a life taken from "${action.variable}"`, only);
    } else if (action.kind === 'add' || action.kind === 'assign') {
      if (action.variable === variable) refuse(`"${action.kind}" on "${variable}"`, only);
    }
  }
}

/** A number the chip's bits can hold and SPEC 4.5 allows, both ends included. */
const within = (value: number, low: number, high: number) =>
  Number.isInteger(value) && value >= low && value <= high;

/**
 * What SPEC 4.3 and 4.5 give no meaning about sound, and the checker refuses: refused here
 * too, once, as the forms of lives are, and for the same reason.
 */
function refuseSoundForms(game: GameIr): void {
  const refuse = (what: string, why: string) => {
    throw new Error(`${what} is not supported: ${why}`);
  };
  const { sounds, hops, runOut, scene, everyFrame } = game;
  const channels = new Map<string, number>();
  for (const { name, channel, lines } of sounds) {
    if (channels.has(name)) {
      refuse(`a second sound "${name}"`, 'SPEC 4.5: "Each sound has a name of its own (`E260`)"');
    }
    if (!within(channel, 0, 1)) {
      refuse(
        `channel ${channel} of sound "${name}"`,
        'SPEC 4.5: "A number outside its range is `E254`"',
      );
    }
    channels.set(name, channel);
    if (lines.length === 0) {
      refuse(`sound "${name}" with no lines`, 'SPEC 4.5: a sound "holds one or more lines"');
    }
    for (const { pitch, toPitch, volume, frames } of lines) {
      const allowed =
        within(pitch, 0, 31) &&
        within(toPitch ?? pitch, 0, 31) &&
        within(volume, 1, 15) &&
        within(frames, 1, 60);
      if (!allowed) {
        refuse(`a number in sound "${name}"`, 'SPEC 4.5: "A number outside its range is `E254`"');
      }
      if (toPitch !== null && frames === 1) {
        refuse(
          `a slide of one frame in sound "${name}"`,
          'SPEC 4.5: "A `to`...that can do nothing is `E255`: on a line of one frame"',
        );
      }
    }
  }

  const always = everyFrame.actions.find((a) => a.kind === 'play');
  if (always) {
    refuse(`"play ${always.sound}" in "every frame"`, 'SPEC 4.3: "In `every frame` it is `E261`"');
  }
  const played = (actions: readonly RuleAction[]) => actions.filter((a) => a.kind === 'play');
  const rules = [
    ...[...game.touches, ...game.reaches, ...game.collisions].map((rule) => played(rule.actions)),
    hops?.plays ?? [],
    runOut?.plays ?? [],
  ];
  for (const plays of rules) {
    const used = new Set<number>();
    for (const { sound } of plays) {
      const channel = channels.get(sound);
      if (channel === undefined) {
        refuse(`"play ${sound}"`, 'SPEC 4.3: "with a name that is no sound `E258`"');
        continue;
      }
      if (used.has(channel)) {
        refuse(
          `"play ${sound}" after another on channel ${channel} in one rule`,
          'SPEC 4.3: "A rule plays at most one sound on each channel (`E256`)"',
        );
      }
      used.add(channel);
    }
  }

  if (hops === null) return;
  const hopper = everyFrame.actions.find((a) => a.kind === 'hop')?.actor;
  if (hops.actor !== scene.lanes?.crosser.name || hops.actor !== hopper) {
    refuse(
      `"when ${hops.actor} hops"`,
      'SPEC 4.3: "something in `every frame` must make the crosser hop (`E262`)"',
    );
  }
}

function unsupported(action: never): never {
  throw new Error(`the playtester has no meaning for the action ${JSON.stringify(action)}`);
}

/** The variable an edge is an extreme of. */
export function coordinate(actor: string, edge: Edge): string {
  return `${actor}_${edge === 'left' || edge === 'right' ? 'x' : 'y'}`;
}

/**
 * What a frame was (SPEC 4.3). `played`: every rule runs. `over`: it began with the game
 * over, and did not restart it. `restart`: it began a new game.
 */
export type FrameKind = 'played' | 'over' | 'restart';

/**
 * Where a game over has got to (SPEC 4.3, item 4): `waiting` for the button to be let go,
 * then `armed`. Null while a game is played.
 */
type Over = 'waiting' | 'armed' | null;

/** Everything a frame can change, to go back to. */
export interface Moment {
  readonly values: ReadonlyMap<string, number>;
  readonly over: Over;
  readonly channels: Channels;
}

/** A sound that is playing, and which of its frames the channel holds, from 0. */
export interface Playing {
  readonly frames: readonly Heard[];
  readonly at: number;
}

/** What each channel is playing, or null for silence. */
export type Channels = readonly [Playing | null, Playing | null];

const SILENT: Channels = [null, null];

export class Interpreter {
  /** Every variable's value. An `int8` is held signed. */
  private readonly values = new Map<string, number>();
  private readonly rests = new Map<string, Rests>();
  /** What has happened so far, so a soak can prove it was not idle. */
  readonly events = new Map<string, number>();
  /** The scene's lanes block, or null. */
  protected readonly lanes: LanesIr | null;
  /**
   * The lane a vertical hop entered this frame, or null. Fixed when the hop
   * happens and cleared at the start of every frame: nothing a rule does changes
   * it, so `reaches` reads the hop and not where the crosser stands (SPEC 4.4).
   */
  arrival: number | null = null;
  /**
   * What the frame being stepped is, from `beforePicture` on. The picture asks this, and
   * not whether any lives are left: the frame that loses the last one is `played`, and
   * its picture "is an ordinary one" (SPEC 4.3, item 2).
   */
  kind: FrameKind = 'played';
  private over: Over = null;
  /** The ROM's own state for this is not a variable, so nothing stages it. */
  private channels: Channels = SILENT;
  /**
   * Whether a hop moved the crosser this frame. Not `arrival`, which is null for a sideways
   * hop, and like it not changed by anything a rule does.
   */
  private hopped = false;

  constructor(
    readonly game: GameIr,
    /** The ledger's rows: which scanlines each part of each band covers. */
    readonly rows: readonly LedgerRow[],
  ) {
    refuseLivesForms(game);
    refuseSoundForms(game);
    refuseLanesForms(game);
    this.lanes = game.scene.lanes;
    // The crosser's held flag starts at its declared 1, as every variable starts at
    // its declared value (SPEC 4.4: "starting at 1: the game starts as if the stick
    // were held").
    for (const variable of game.variables) this.values.set(variable.name, variable.initial);
  }

  get(name: string): number {
    const value = this.values.get(name);
    if (value === undefined) throw new Error(`no variable "${name}" in the game's state`);
    return value;
  }

  set(name: string, value: number): void {
    if (!this.values.has(name)) throw new Error(`no variable "${name}" in the game's state`);
    this.values.set(name, value);
  }

  /** Whether the game is over now: the next frame begins with the game over. */
  get isOver(): boolean {
    return this.over !== null;
  }

  /**
   * What a channel should hold at the end of the frame just stepped, or null for silence. Once
   * `afterPicture` has run: a later rule of the frame may still cut a sound off.
   */
  heard(channel: Channel): Heard | null {
    const playing = this.channels[channel];
    return playing?.frames[playing.at] ?? null;
  }

  /** Where the game is between two frames, for a planner to try something and go back. */
  moment(): Moment {
    return { values: new Map(this.values), over: this.over, channels: this.channels };
  }

  goBack({ values, over, channels }: Moment): void {
    for (const [name, value] of values) this.values.set(name, value);
    this.over = over;
    this.channels = channels;
  }

  restsFor(actor: string): Rests {
    const known = this.rests.get(actor);
    if (known) return known;
    const rests = restsOf(this.game, this.rows, this.actor(actor));
    this.rests.set(actor, rests);
    return rests;
  }

  /**
   * Vertical blank: the `every frame` actions in the order written, then the edge
   * events, then the `hops` rule, then the `reaches` rules (SPEC 4.3's fixed order of
   * kinds). The picture shows the result.
   *
   * A frame that begins with the game over reads the button instead, and "runs no rule of
   * any kind" (SPEC 4.3, item 3); nor does the one that restarts the game, before its
   * picture (item 5).
   */
  beforePicture(sticks: Sticks): void {
    this.arrival = null;
    this.hopped = false;
    // Before anything asks whether the game is over: a sound that is playing is "the one
    // thing that goes on" (SPEC 4.3, item 3).
    this.channels = [this.advanced(0), this.advanced(1)];
    const { runOut } = this.game;
    if (this.over !== null && runOut !== null) {
      this.kind = this.readButton(runOut, sticks);
      if (this.kind === 'restart') this.restart(runOut);
      return;
    }
    this.kind = 'played';
    for (const action of this.game.everyFrame.actions) {
      switch (action.kind) {
        case 'move':
          this.move(action, sticks);
          break;
        case 'assign':
          this.assign(action);
          break;
        case 'add':
          throw new Error('the playtester has no meaning for an add in "every frame"');
        case 'loseLife':
          // Refused when the interpreter is made.
          throw new Error('a life taken in "every frame" is not supported');
        case 'play':
          // Refused when the interpreter is made.
          throw new Error(`"play ${action.sound}" in "every frame" is not supported`);
        case 'traffic':
          this.traffic();
          break;
        case 'hop':
          this.hop(action, this.stickFor(action, sticks));
          break;
        case 'return':
          // Refused when the interpreter is made.
          throw new Error('"returns" in "every frame" is not supported');
        default:
          unsupported(action);
      }
    }
    for (const rule of this.game.touches) {
      const rests = this.restsFor(rule.actor);
      const touching = rule.edges.some(
        (edge) => this.get(coordinate(rule.actor, edge)) === rests[edge],
      );
      const name = `${rule.actor} touches ${rule.edges.join(' or ')}`;
      this.oncePerContact(name, touching, rule.debounce, rule.actions);
    }
    if (this.hopFires()) this.playAll(this.game.hops?.plays ?? []);
    // Every rule whose lane is this frame's arrival, in the order written, with no
    // debounce: the arrival is the hop's, so a `returns` in one does not stop the next
    // (SPEC 4.4; open decision 4 of lane crossing phase F's plan, accepted).
    for (const rule of this.game.reaches) {
      if (!this.arrivalFires(rule)) continue;
      this.note(`fired: ${rule.actor} reaches ${this.laneName(rule.lane)}`);
      this.perform(rule.actions);
    }
  }

  /**
   * The button of a game that is over, read once a frame: "the first such frame that
   * finds the button up arms the restart, and does nothing more. On a later frame, once
   * armed, finding the button down restarts the game on that frame" (SPEC 4.3, item 4).
   * Only the joystick the rule names: "the other one does nothing".
   */
  protected readButton(runOut: Lives, sticks: Sticks): 'over' | 'restart' {
    const down = sticks[runOut.control].fire;
    if (this.over === 'armed') return down ? 'restart' : 'over';
    if (down) this.note(`button not let go: ${runOut.lives}`);
    else this.over = 'armed';
    return 'over';
  }

  /**
   * "All of the game's state goes back to what it is at power-on", which is what each
   * variable was declared with (SPEC 4.3, item 5): a contact flag's 0 and the held flag's
   * 1 as well, for both are declared so (SPEC 4.4, and `ir.ts`). "Both sound channels are
   * silenced too, before any rule of the frame".
   */
  protected restart(runOut: Lives): void {
    for (const { name, initial } of this.game.variables) this.set(name, initial);
    this.over = null;
    this.silence();
    this.note(`restarted: ${runOut.lives}`);
  }

  /**
   * Overscan: the collision rules, for the picture just drawn, and then the `run out`
   * rule (SPEC 4.3: "after all of its `hits` rules"). Neither runs while the game is over,
   * when a contact is forgotten; both do on the frame that restarts it (items 3 and 5).
   *
   * SHARED INPUT. `overlap` comes from the EMULATOR's presence mask, not from
   * this interpreter: the playtester checks the RESPONSE to a collision, not
   * whether there was one. It is asked only about two actors of one band: a band
   * is a range of lines, so actors of different bands share none and never hit,
   * whatever else the same two TIA objects draw.
   */
  afterPicture(overlap: (a: string, b: string) => boolean): void {
    if (this.kind === 'over') return;
    for (const rule of this.game.collisions) {
      const name = `${rule.a} hits ${rule.b}`;
      if (this.lanes !== null && rule.a === this.lanes.crosser.name && rule.b === TRAFFIC) {
        // The crosser and every car share the lanes block, which is one band, so the
        // pair is always asked about. One contact while it touches any car (design,
        // "`frog hits traffic`"): the flag is not about which car.
        this.oncePerContact(name, overlap(rule.a, TRAFFIC), rule.debounce, rule.actions);
        continue;
      }
      const together = this.actor(rule.a).band === this.actor(rule.b).band;
      this.oncePerContact(name, together && overlap(rule.a, rule.b), rule.debounce, rule.actions);
    }
    const { runOut } = this.game;
    if (runOut !== null && this.get(runOut.variable) === 0) {
      // "Only `play NAME` may come before" the game over (SPEC 4.3).
      this.playAll(runOut.plays);
      this.over = 'waiting';
      this.note(`game over: ${runOut.lives}`);
    }
  }

  /** Fires when the condition becomes true, and again only after it was false. */
  private oncePerContact(
    name: string,
    condition: boolean,
    flag: string,
    actions: readonly RuleAction[],
  ): void {
    if (!condition) {
      if (this.get(flag) !== 0) this.note(`ended: ${name}`);
      this.set(flag, 0);
      return;
    }
    if (this.get(flag) !== 0) {
      this.note(`held: ${name}`);
      return;
    }
    this.note(`fired: ${name}`);
    this.afterHit(flag, this.perform(actions));
  }

  /**
   * The contact flag after a firing: set, so the contact counts once, unless the
   * firing returned the crosser. Design, "`returns` ends the contact": "A `hits`
   * rule that returns the crosser leaves its contact flag clear"; SPEC 4.4, the same.
   */
  protected afterHit(flag: string, returned: boolean): void {
    this.set(flag, returned ? 0 : 1);
  }

  /** A `when` rule's actions, in order. Says whether one of them returned the crosser. */
  private perform(actions: readonly RuleAction[]): boolean {
    let returned = false;
    for (const action of actions) {
      switch (action.kind) {
        case 'add':
          this.add(action.variable, action.amount);
          break;
        case 'loseLife':
          this.loseLife(action.variable);
          break;
        case 'play':
          this.play(action);
          break;
        case 'assign':
          this.assign(action);
          break;
        case 'move':
          throw new Error('the playtester has no meaning for a move inside a "when" rule');
        case 'return':
          this.returnCrosser(action);
          returned = true;
          break;
        case 'traffic':
        case 'hop':
          // Refused when the interpreter is made.
          throw new Error(`"${action.kind}" in a "when" rule is not supported`);
        default:
          unsupported(action);
      }
    }
    return returned;
  }

  // --- sound -----------------------------------------------------------------

  /** One frame on from the last: the sound's next frame, or silence after its last. */
  protected advanced(channel: Channel): Playing | null {
    const playing = this.channels[channel];
    if (playing === null) return null;
    const at = playing.at + 1;
    if (at < playing.frames.length) return { ...playing, at };
    this.note(`finished: ${playing.frames[0]?.sound}`);
    return null;
  }

  protected silence(): void {
    this.channels = SILENT;
  }

  /**
   * `play NAME`. "The frame in which it runs is the sound's first", and "It cuts off whatever
   * its channel is playing, the same sound included, which starts again. The other channel
   * plays on" (design).
   */
  protected play({ sound: name }: PlayRule): void {
    const sound = this.game.sounds.find((s) => s.name === name);
    if (!sound) throw new Error(`no sound "${name}"`);
    const cut = this.heard(sound.channel);
    if (cut) this.note(`cut off: ${cut.sound}`);
    this.start(sound.channel, sound);
    this.note(`played: ${name}`);
  }

  protected start(channel: Channel, sound: SoundIr): void {
    const playing: Playing = { frames: framesOf(sound), at: 0 };
    const [zero, one] = this.channels;
    this.channels = channel === 0 ? [playing, one] : [zero, playing];
  }

  private playAll(plays: readonly PlayRule[]): void {
    for (const rule of plays) this.play(rule);
  }

  /**
   * Whether the `hops` rule fires: "on each frame that a hop moves the crosser". No event is
   * noted for it, because `fired: ` says that a rule which changes the game has run.
   */
  protected hopFires(): boolean {
    return this.hopped;
  }

  /** The lanes block. Only a lanes form asks, and the constructor refused one without. */
  private block(): LanesIr {
    if (this.lanes === null) throw new Error('this game has no lanes block');
    return this.lanes;
  }

  private crosser(): CrosserIr {
    return this.block().crosser;
  }

  /** "goal", or "lane 3" for a lane with no name. */
  private laneName(index: number): string {
    return this.block().lanes[index]?.name ?? `lane ${index}`;
  }

  /** `traffic moves`: every traffic lane, in lane order. */
  private traffic(): void {
    for (const lane of this.block().lanes) {
      const { traffic } = lane;
      if (traffic === null) continue;
      const x = this.get(traffic.variable);
      const next = this.trafficStep(x, traffic);
      const step = traffic.direction === 'right' ? x + traffic.speed : x - traffic.speed;
      if (step !== next) this.note(`wrapped: ${traffic.variable}`);
      this.set(traffic.variable, next);
    }
  }

  /** One lane's x after a frame: its speed, either way, wrapping at 160. */
  protected trafficStep(x: number, traffic: TrafficIr): number {
    const step = traffic.direction === 'right' ? traffic.speed : -traffic.speed;
    return (x + step + TRAFFIC_MODULUS) % TRAFFIC_MODULUS;
  }

  /** The joystick the hop's own rule names, not the crosser's `controls` (SPEC 4.4). */
  private stickFor(rule: HopRule, sticks: Sticks): Stick {
    if (rule.control !== 'joystick1' && rule.control !== 'joystick2') {
      throw new Error(`a hop with "${rule.control}" is not supported`);
    }
    return sticks[rule.control];
  }

  /**
   * One press is one hop (design): centred releases the stick; a press while it is
   * held does nothing; a press while released holds it and is tried, and is used
   * whether or not anything moves. Says whether a hop is to be tried.
   */
  protected gate(stick: Stick): boolean {
    const { held } = this.crosser().state;
    const pressed = stick.up || stick.down || stick.left || stick.right;
    if (!pressed) {
      this.set(held, 0);
      return false;
    }
    if (this.get(held) !== 0) return false;
    this.set(held, 1);
    return true;
  }

  /**
   * `CROSSER hops with joystickN`. Vertical first: up over down, and either one
   * suppresses the sideways hop even when it moves nothing; then left over right
   * (SPEC 4.4). A hop that would leave the lanes or the sides moves nothing.
   */
  protected hop(rule: HopRule, stick: Stick): void {
    if (rule.actor !== this.crosser().name) {
      throw new Error(`"${rule.actor}" is not the crosser of the lanes block`);
    }
    if (!this.gate(stick)) return;
    const { state } = this.crosser();
    const direction = HOP_ORDER.find((d) => stick[d]);
    const lane = this.get(state.lane);
    const x = this.get(state.x);
    const last = this.block().lanes.length - 1;
    let moved = false;
    if (direction === 'up' && lane > 0) {
      this.set(state.lane, lane - 1);
      this.arrival = lane - 1;
      moved = true;
    } else if (direction === 'down' && lane < last) {
      this.set(state.lane, lane + 1);
      this.arrival = lane + 1;
      moved = true;
    } else if (direction === 'left' && x >= LEFT_HOP_FROM) {
      this.set(state.x, x - HOP_PIXELS);
      moved = true;
    } else if (direction === 'right' && x <= RIGHT_HOP_UNTIL) {
      this.set(state.x, x + HOP_PIXELS);
      moved = true;
    }
    this.hopped = moved;
    this.note(`${moved ? 'hopped' : 'blocked'}: ${direction}`);
  }

  /** Whether a `reaches` rule fires: its lane is the one this frame's hop entered. */
  protected arrivalFires(rule: WhenReachesIr): boolean {
    return this.arrival !== null && this.arrival === rule.lane;
  }

  /**
   * Back to the x and lane the crosser was declared with, and nothing else: not
   * the held flag, and not the arrival (design: "It does not release the stick";
   * SPEC 4.4: "writes the crosser's x and lane, and nothing else").
   */
  protected returnCrosser(rule: ReturnRule): void {
    const crosser = this.crosser();
    if (rule.actor !== crosser.name) {
      throw new Error(`"${rule.actor}" is not the crosser of the lanes block`);
    }
    this.set(crosser.state.x, crosser.x);
    this.set(crosser.state.lane, crosser.lane);
    this.note(`returned: ${crosser.name}`);
  }

  /** One life fewer; "at 0 it does nothing" (SPEC 4.3, item 1). */
  protected loseLife(variable: string): void {
    const left = this.get(variable);
    const name = this.game.runOut?.lives;
    this.note(`${left > 0 ? 'life taken' : 'no life left to take'}: ${name}`);
    if (left > 0) this.set(variable, left - 1);
  }

  private add(variable: string, amount: number): void {
    if (!this.game.scene.scores.some((score) => `${score.name}_score` === variable)) {
      throw new Error(`the playtester has no meaning for adding to "${variable}"`);
    }
    const sum = this.get(variable) + amount;
    if (sum >= SCORE_MODULUS) this.note(`wrapped: ${variable}`);
    this.set(variable, sum % SCORE_MODULUS);
  }

  private assign(rule: AssignRule): void {
    const { value } = rule;
    this.set(rule.variable, value.kind === 'literal' ? value.value : 0 - this.get(value.variable));
  }

  private move(rule: MoveRule, sticks: Sticks): void {
    const { source } = rule;
    let dx = 0;
    let dy = 0;
    if (source.kind === 'velocity') {
      // Velocity is in the coordinates' own units: y grows by vy.
      dx = this.component(source.vx);
      dy = this.component(source.vy);
    } else {
      if (source.control !== 'joystick1' && source.control !== 'joystick2') {
        throw new Error(`the playtester has no controller "${source.control}"`);
      }
      const stick = sticks[source.control];
      if ((stick.up && stick.down) || (stick.left && stick.right)) {
        throw new Error('a joystick cannot hold two opposite directions');
      }
      dx = source.speed * (Number(stick.right) - Number(stick.left));
      dy = source.speed * this.upward(rule.actor) * (Number(stick.up) - Number(stick.down));
    }

    const { left, right, top, bottom } = this.restsFor(rule.actor);
    if (rule.axes !== 'vertical') this.step(`${rule.actor}_x`, dx, { left, right });
    if (rule.axes !== 'horizontal') this.step(`${rule.actor}_y`, dy, { bottom, top });
  }

  /** E707 holds a component to one step. Anything else here is a broken state. */
  private component(name: string): number {
    const value = this.get(name);
    if (value !== 1 && value !== -1) throw new Error(`${name} is ${value}; a component is 1 or -1`);
    return value;
  }

  /** `within`: the step is taken as far as the bound, and no further. */
  private step(variable: string, delta: number, edges: Readonly<Record<string, number>>): void {
    if (delta === 0) return;
    const wanted = this.get(variable) + delta;
    const ends = Object.values(edges);
    const allowed = Math.min(Math.max(wanted, Math.min(...ends)), Math.max(...ends));
    if (allowed !== wanted) {
      const edge = Object.keys(edges).find((name) => edges[name] === allowed);
      this.note(`stopped: ${variable} ${edge}`);
    }
    this.set(variable, allowed);
  }

  /** +1 if a larger y is higher on the screen, else -1. Asked of the one mapping. */
  private upward(name: string): 1 | -1 {
    const at = (y: number) => topLine(this.rows, { band: this.actor(name).band, is: 'actor' }, y);
    return at(1) < at(0) ? 1 : -1;
  }

  private actor(name: string): ActorIr {
    const actor = this.game.scene.actors.find((a) => a.name === name);
    if (!actor) throw new Error(`no actor "${name}"`);
    return actor;
  }

  protected note(event: string): void {
    this.events.set(event, (this.events.get(event) ?? 0) + 1);
  }
}
