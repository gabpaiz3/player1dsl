/**
 * AST to game IR, with diagnostics.
 *
 * Every diagnostic accumulates; one P1Error is thrown at the end. A checker that
 * stops at the first problem makes the author round-trip once per mistake, and
 * the second error is often the one that explains the first.
 */

import {
  type ActorDecl,
  type Assign,
  type BandDecl,
  type CrosserDecl,
  type Diagnostic,
  type Expr,
  type GameOverStmt,
  type LivesDecl,
  type LoseLifeStmt,
  type MemberRef,
  type MoveStmt,
  type NameRef,
  P1Error,
  type PaletteDecl,
  type PlayfieldDecl,
  type PlayStmt,
  type Program,
  type SceneDecl,
  type ScoreDecl,
  type SoundDecl,
  type SoundLine,
  type Span,
  type SpriteDecl,
  type Stmt,
  type TrafficDecl,
  type WhenHopsDecl,
  type WhenReachesDecl,
  type WhenRunOutDecl,
  type WhenTouchesDecl,
} from '@player1dsl/parser';
import { DIGIT_HEIGHT, NTSC_VISIBLE_LINES, POSITIONING_OFFSET } from '@player1dsl/runtime';
import {
  type ActorIr,
  type ActorShape,
  type AssignValue,
  type BandIr,
  type CrosserIr,
  type GameIr,
  ICON_SPACING,
  ICON_WIDTH,
  type LaneIr,
  type LanesIr,
  type PlayfieldIr,
  type PlayRule,
  type RuleAction,
  type SceneIr,
  type ScoreIr,
  type SoundIr,
  type SoundLineIr,
  type SpriteIr,
  scoreVariable,
  type TrafficIr,
  type Variable,
  type WhenHitsIr,
  type WhenHopsIr,
  type WhenReachesIr,
  type WhenRunOutIr,
  type WhenTouchesIr,
} from './ir.ts';

/**
 * The visible field, in pixels and scanlines. SPEC 3.
 *
 * The scanline count comes from the runtime, which owns every measured number.
 * A third copy of 192 -- one the checker bounds coordinates against, one the
 * ledger gates on, one the frame driver counts down -- is three places to
 * disagree, and the checker would be the one that accepts a y the ROM cannot
 * draw.
 */
const VISIBLE_WIDTH = 160;
const VISIBLE_HEIGHT = NTSC_VISIBLE_LINES;
const BYTE_MAX = 255;

/** The widths CTRLPF's D4-D5 can give the ball. SPEC 3. */
const BLOCK_WIDTHS: readonly number[] = [1, 2, 4, 8];

/** Every car of a lanes block. Reserved: no actor or crosser may be named it (E238). */
const TRAFFIC = 'traffic';
/** A car's speed, in pixels a frame (E234). */
const TRAFFIC_SPEEDS: readonly number[] = [1, 2, 3];
/** E231's hint: what may stand beside a lanes block. */
const BESIDE_LANES =
  'beside a lanes block, a scene has at most one band, above the lanes, holding only scores and lives';
/** What hops and returns are for, in E236's hints. */
const LANE_STATE_HINT =
  'the crosser moves only by `hops` and `returns`, and the cars only by `traffic moves within`';

/** The most lives a game can start with (E243): three copies of an object, or one digit. */
const MAX_ICONS = 3;
const MAX_LIVES_DIGIT = 9;
/** The controls whose fire button can start a new game (E702). */
const FIRE_CONTROLS = ['joystick1', 'joystick2'] as const;
/** What a band needs under the y of its glyphs: their eight rows and a line to clear them. */
const GLYPH_LINES = DIGIT_HEIGHT + 1;
/** What the console shows of a colour byte: bit 0 of a colour register is not connected. */
const SHOWN_COLOUR = 0xfe;
/** The last line of a `run out` rule, in E247's and E249's hints. */
const GAME_OVER_FORM = '`game over color C until joystickN fires`';

/**
 * What a sound's numbers can be (E254), and how many frames all the sounds of a game can have
 * together (E257): one byte counts them, and the rest of its values are the lowering's.
 */
const PITCHES = [0, 31] as const;
const VOLUMES = [1, 15] as const;
const LINE_FRAMES = [1, 60] as const;
const CHANNELS = [0, 1] as const;
export const SOUND_FRAMES = 240;
/** A sound's second line, in the hints that say how to describe one. */
const SOUND_EXAMPLE = '`tone pitch 12 volume 6 for 4 frames` indented below it';

/**
 * What a rule needs to know of the lanes block: its lanes by name, and the
 * crosser, if one was declared (E232 when not). `start` is the crosser's lane
 * when it named a lane that exists, so E240 is not raised against a lane E239
 * already refused.
 */
interface LanesScope {
  readonly name: string;
  readonly named: ReadonlyMap<string, number>;
  readonly lanes: readonly LaneIr[];
  readonly crosser: CrosserIr | null;
  readonly start: number | null;
}

/**
 * What a rule may see: every actor by name, every band, and every piece of
 * state with its type. `velocity` names the state that holds a velocity
 * component, which E707 holds to one step whichever statement writes it.
 */
interface Scope {
  readonly actors: ReadonlyMap<string, ActorIr>;
  readonly bands: ReadonlySet<string>;
  readonly variables: ReadonlyMap<string, Variable>;
  readonly velocity: ReadonlySet<string>;
  readonly scores: ReadonlySet<string>;
  /** Every counter of lives, by its state. More than one is E248. */
  readonly lives: ReadonlyMap<string, ScoreIr>;
  /** By name, in the order written. Of two with one name, the first (E260). */
  readonly sounds: ReadonlyMap<string, SoundIr>;
  /** Null in a scene without lanes, where every lanes form is E239. */
  readonly lanes: LanesScope | null;
  /**
   * The lanes block's state, allocated but out of every rule's reach (E236):
   * each name, with what it holds for the message.
   */
  readonly laneState: ReadonlyMap<string, string>;
}

/** A literal, through any number of unary minuses; null for anything else. */
function literalOf(expr: Expr): number | null {
  if (expr.kind === 'number') return expr.value;
  if (expr.kind === 'negate') {
    const inner = literalOf(expr.operand);
    return inner === null ? null : -inner;
  }
  return null;
}

/**
 * A declaration kind the checker has no case for is a compile error rather
 * than a rule silently left out of the IR.
 */
function unreachable(node: never): never {
  throw new Error(`the checker has no case for ${JSON.stringify(node)}`);
}

const inRange = (value: number, [least, most]: readonly [number, number]): boolean =>
  value >= least && value <= most;

class Checker {
  readonly diagnostics: Diagnostic[] = [];
  private lanes: LanesScope | null = null;

  private report(code: string, message: string, span: Span, hint?: string): void {
    this.diagnostics.push(hint ? { code, message, span, hint } : { code, message, span });
  }

  check(program: Program): GameIr {
    let title = '';
    let target: 'ntsc' = 'ntsc';
    let cartridgeSpan: Span = program.span;
    const palette = new Map<string, number>();
    const sprites: SpriteIr[] = [];
    const soundDecls: SoundDecl[] = [];
    let scene: SceneDecl | null = null;
    const everyFrameStmts: Stmt[] = [];
    const whenHits: { decl: { a: string; b: string; span: Span }; body: readonly Stmt[] }[] = [];
    const whenTouches: WhenTouchesDecl[] = [];
    const whenHops: WhenHopsDecl[] = [];
    const whenReaches: WhenReachesDecl[] = [];
    const whenRunOut: WhenRunOutDecl[] = [];

    for (const decl of program.decls) {
      switch (decl.kind) {
        case 'game':
          title = decl.title;
          break;
        case 'target':
          if (decl.system !== 'ntsc') {
            this.report(
              'E210',
              `unsupported target "${decl.system}"`,
              decl.span,
              'phase 1 is NTSC only',
            );
          } else target = 'ntsc';
          break;
        case 'cartridge':
          cartridgeSpan = decl.span;
          if (decl.size !== '4k') {
            this.report(
              'E211',
              `unsupported cartridge size "${decl.size}"`,
              decl.span,
              'phase 1 targets unbanked 4k only; F8 banking is phase 2 (SPEC 3)',
            );
          }
          break;
        case 'palette':
          this.collectPalette(decl, palette);
          break;
        case 'sprite':
          sprites.push(this.collectSprite(decl));
          break;
        case 'sound':
          soundDecls.push(decl);
          break;
        case 'scene':
          if (scene) this.report('E212', 'a project declares one scene in phase 1', decl.span);
          else scene = decl;
          break;
        case 'everyFrame':
          everyFrameStmts.push(...decl.body);
          break;
        case 'whenHits':
          whenHits.push({ decl: { a: decl.a, b: decl.b, span: decl.span }, body: decl.body });
          break;
        case 'whenTouches':
          whenTouches.push(decl);
          break;
        case 'whenHops':
          whenHops.push(decl);
          break;
        case 'whenReaches':
          whenReaches.push(decl);
          break;
        case 'whenRunOut':
          whenRunOut.push(decl);
          break;
        default:
          unreachable(decl);
      }
    }

    if (!scene) {
      const span: Span = program.span;
      this.report('E213', 'a project needs a scene', span);
      throw new P1Error(this.diagnostics);
    }

    const sceneIr = this.collectScene(scene, palette, sprites);
    const sounds = this.collectSounds(soundDecls);
    const variables = this.collectVariables(sceneIr);
    const known = new Map(variables.map((v) => [v.name, v]));
    // Allocated after `known` is built, as the debounce flags are, so no rule
    // can write them: `hops`, `returns` and `traffic moves` are the only
    // writers. A rule that names one gets E236, which says so, not E208.
    const laneState = this.laneState(sceneIr.lanes, variables);
    const scope: Scope = {
      actors: new Map(sceneIr.actors.map((a) => [a.name, a])),
      bands: new Set(sceneIr.bands.map((b) => b.name)),
      variables: known,
      velocity: new Set(
        sceneIr.actors
          .filter((a) => a.velocity !== null)
          .flatMap((a) => [`${a.name}_vx`, `${a.name}_vy`]),
      ),
      scores: new Set(sceneIr.scores.filter((s) => !s.lives).map(scoreVariable)),
      lives: new Map(sceneIr.scores.filter((s) => s.lives).map((s) => [scoreVariable(s), s])),
      sounds: new Map(
        sounds
          .filter((sound, i) => sounds.findIndex(({ name }) => name === sound.name) === i)
          .map((sound) => [sound.name, sound]),
      ),
      lanes: this.lanes,
      laneState,
    };
    // A debounce flag is allocated but NOT put in `known`. It is the
    // compiler's, and a rule that could write it -- `puck_paddle_hit = 1` --
    // would defeat its own once-per-contact promise. Until the review of PR 15
    // it was in scope, and checked clean.
    const debounceFlag = (name: string) => {
      variables.push({ name, type: 'bool', initial: 0 });
    };

    const everyFrame = {
      actions: everyFrameStmts.flatMap((stmt) => {
        if (stmt.kind === 'play') return this.playEveryFrame(stmt, scope);
        const actions = this.lowerStmt(stmt, scope);
        // Here, and not E708 from the build as an add is: this is where the span is.
        if (stmt.kind === 'loseLife' && actions.length > 0) {
          this.report(
            'E246',
            `"${this.source(stmt.target)} -= 1" in "every frame" would take a life every frame`,
            stmt.span,
            'take it in the `when` rule for what costs one',
          );
        }
        return actions;
      }),
    };

    const collisions: WhenHitsIr[] = whenHits.map(({ decl, body }) => {
      // A rule about the crosser or the traffic takes its own branch, before
      // the actor lookup: neither is an actor, and the pair never shares a
      // band, so E204 and E223 would both be wrong about it.
      if (!this.checkLaneHits(decl, scope)) {
        for (const name of [decl.a, decl.b]) {
          if (!scope.actors.has(name)) this.noActor(name, decl.span, scope);
        }
        this.checkSameBand(decl, scope);
      }
      const debounce = `${decl.a}_${decl.b}_hit`;
      debounceFlag(debounce);
      return {
        a: decl.a,
        b: decl.b,
        debounce,
        actions: body.flatMap((stmt) => this.lowerStmt(stmt, scope)),
        span: decl.span,
      };
    });

    const touches: WhenTouchesIr[] = whenTouches.map((decl) => {
      const crosser = scope.lanes?.crosser;
      if (crosser && decl.actor === crosser.name) {
        this.report(
          'E236',
          `"${decl.actor}" is the crosser, which touches no edge`,
          decl.span,
          `${LANE_STATE_HINT}. A rule about where it got to is "when ${decl.actor} reaches LANE"`,
        );
      } else {
        this.checkTouches(decl, scope);
      }
      // Named from the actor and its SORTED edges, so `top or bottom` and
      // `bottom or top` are one rule to the allocator (E302 if both exist),
      // while `left` and `right` are two.
      const debounce = `${decl.actor}_${[...decl.edges].sort().join('_')}_touch`;
      debounceFlag(debounce);
      return {
        actor: decl.actor,
        band: decl.band,
        edges: decl.edges,
        debounce,
        actions: decl.body.flatMap((stmt) => this.lowerStmt(stmt, scope)),
      };
    });

    const hops = this.collectHops(whenHops, everyFrameStmts, scope);

    // No debounce: it fires on the frame a hop enters the lane, and a hop
    // cannot enter the lane it is already in.
    const reaches: WhenReachesIr[] = whenReaches.map((decl) => {
      let lane = 0;
      if (this.laneSubject(decl.actor, 'reaches', decl.span, scope)) {
        const index = scope.lanes?.named.get(decl.lane);
        if (index === undefined) this.noLane(decl.lane, decl.span, scope);
        else lane = index;
      }
      return {
        actor: decl.actor,
        lane,
        actions: decl.body.flatMap((stmt) => this.lowerStmt(stmt, scope)),
        span: decl.span,
      };
    });

    const taken = [
      ...everyFrameStmts,
      // One in a `hops` rule is refused there (E264), and is no reason to say nothing takes any.
      ...[...whenHits, ...whenTouches, ...whenHops, ...whenReaches].flatMap((rule) => rule.body),
    ].filter((stmt) => stmt.kind === 'loseLife');
    const runOut = this.collectRunOut(whenRunOut, taken, scope, palette, sceneIr);

    const whens = [...whenHits, ...whenTouches, ...whenHops, ...whenReaches, ...whenRunOut];
    const everyPlay = [...everyFrameStmts, ...whens.flatMap((rule) => rule.body)].flatMap((stmt) =>
      stmt.kind === 'play' ? [stmt.sound] : [],
    );
    this.checkUnplayed(everyPlay, scope);
    this.checkChannels(
      soundDecls,
      whens.map((rule) => this.playsIn(rule.body)),
      scope,
    );

    if (this.diagnostics.length > 0) throw new P1Error(this.diagnostics);
    return {
      title,
      target,
      cartridge: '4k',
      cartridgeSpan,
      sprites,
      scene: sceneIr,
      everyFrame,
      collisions,
      touches,
      reaches,
      sounds,
      hops,
      runOut,
      variables,
    };
  }

  /** Every sound, with the refusals that are about what it says: E254, E255, E257 and E260. */
  private collectSounds(decls: readonly SoundDecl[]): SoundIr[] {
    const names = new Set<string>();
    const sounds = decls.map((decl): SoundIr => {
      if (names.has(decl.name)) {
        this.report(
          'E260',
          `two sounds are named "${decl.name}"`,
          decl.span,
          'a `play` names one sound: give this one another name and play it by that, or remove it',
        );
      }
      names.add(decl.name);
      const channel = decl.channel ?? 0;
      if (!inRange(channel, CHANNELS)) {
        this.report(
          'E254',
          `sound "${decl.name}" is on channel ${channel}`,
          decl.span,
          'the chip has two channels, 0 or 1. A sound cuts off only what plays on its own',
        );
      }
      return {
        name: decl.name,
        channel: channel === 1 ? 1 : 0,
        lines: decl.lines.map((line) => this.soundLine(line)),
        span: decl.span,
      };
    });

    // A length that is refused has its own answer, and would make this total mean nothing.
    const lines = sounds.flatMap((sound) => sound.lines);
    if (lines.some((line) => !inRange(line.frames, LINE_FRAMES))) return sounds;
    const lasts = (sound: SoundIr) => sound.lines.reduce((sum, line) => sum + line.frames, 0);
    const total = sounds.reduce((sum, sound) => sum + lasts(sound), 0);
    if (total <= SOUND_FRAMES) return sounds;
    let sum = 0;
    const passes = sounds.find((sound) => {
      sum += lasts(sound);
      return sum > SOUND_FRAMES;
    });
    const [longest] = [...sounds].sort((a, b) => lasts(b) - lasts(a));
    const over = total - SOUND_FRAMES;
    if (passes && longest) {
      this.report(
        'E257',
        `the sounds of this game last ${total} frames together, and there is room for ` +
          `${SOUND_FRAMES}, which is four seconds`,
        passes.span,
        `shorten them by ${over} frame${over === 1 ? '' : 's'} between them, or remove some. ` +
          `The longest is "${longest.name}", at ${lasts(longest)}`,
      );
    }
    return sounds;
  }

  /**
   * One line of a sound: E254 for a number out of range, and E255 for a `to` or a `fading` that
   * can do nothing, where every number is one that could be heard. The line is kept as written:
   * its frames are worked out by each side that needs them (TRUTH-4).
   */
  private soundLine(line: SoundLine): SoundLineIr {
    const { kind, pitch, toPitch, volume, fading, frames, span } = line;
    const refused = this.diagnostics.length;
    for (const value of [pitch, ...(toPitch === null ? [] : [toPitch])]) {
      if (inRange(value, PITCHES)) continue;
      const hint = `a pitch is ${PITCHES.join(' to ')}, and a higher number is a higher sound`;
      this.report('E254', `a pitch of ${value}`, span, hint);
    }
    if (!inRange(volume, VOLUMES)) {
      const hint = `a volume is ${VOLUMES.join(' to ')}, and ${VOLUMES[1]} is the loudest`;
      this.report('E254', `a volume of ${volume}`, span, hint);
    }
    if (!inRange(frames, LINE_FRAMES)) {
      const [least, most] = LINE_FRAMES;
      const hint =
        `a line lasts ${least} to ${most} frames, and there are 60 in a second. A longer sound ` +
        'has more lines';
      this.report('E254', `a line of ${frames} frames`, span, hint);
    }
    if (this.diagnostics.length === refused) this.idleWords(line);
    return { kind, pitch, toPitch, volume, fading, frames, span };
  }

  /** E255: a `to` or a `fading` with nothing to do (LANG-1). */
  private idleWords({ pitch, toPitch, volume, fading, frames, span }: SoundLine): void {
    const flat = toPitch === pitch;
    const faint = fading && volume === 1;
    const words = [
      ...(toPitch === null ? [] : [`"to ${toPitch}"`]),
      ...(fading ? ['"fading"'] : []),
    ];
    if (frames === 1 && words.length > 0) {
      const one = words.length === 1;
      this.report(
        'E255',
        `${words.join(' and ')} ${one ? 'does' : 'do'} nothing on a line of one frame`,
        span,
        // More frames are no way out for a word that would do nothing in those either.
        `leave ${one ? 'it' : 'them'} out` +
          (flat || faint ? '' : ', or make the line 2 frames or more'),
      );
      return;
    }
    if (flat) {
      this.report(
        'E255',
        `"to ${toPitch}" does nothing on a line that starts at pitch ${pitch}`,
        span,
        'leave it out, or slide to another pitch',
      );
    }
    if (faint) {
      this.report(
        'E255',
        '"fading" does nothing to a volume of 1, the quietest there is',
        span,
        'leave it out, or start from a volume of 2 or more',
      );
    }
  }

  /** The plays a rule can hold: in a `run out` rule one after the game over is E249's alone. */
  private playsIn(body: readonly Stmt[]): PlayStmt[] {
    const end = body.findIndex((stmt) => stmt.kind === 'gameOver');
    return (end < 0 ? body : body.slice(0, end)).filter((stmt) => stmt.kind === 'play');
  }

  /**
   * E259. `plays` is every `play` in the game, those refused for where they are included. One
   * that names no sound has its own refusal (E258), and is most likely a sound misspelt, so
   * nothing is said then of a sound that seems unplayed.
   */
  private checkUnplayed(plays: readonly string[], scope: Scope): void {
    if (plays.some((name) => !scope.sounds.has(name))) return;
    for (const sound of scope.sounds.values()) {
      if (plays.includes(sound.name)) continue;
      this.report(
        'E259',
        `nothing plays sound "${sound.name}"`,
        sound.span,
        `play it from a \`when\` rule with "play ${sound.name}", or remove it`,
      );
    }
  }

  /**
   * E256: a second sound on a channel in one rule, which would cut off the first before any of
   * it was heard. A sound whose channel is not known, because its `sound` was refused for it
   * (E254, E260), is left out.
   */
  private checkChannels(
    decls: readonly SoundDecl[],
    rules: readonly (readonly PlayStmt[])[],
    scope: Scope,
  ): void {
    const channels = new Map<string, number>();
    for (const { name, channel } of scope.sounds.values()) {
      const named = decls.filter((decl) => decl.name === name);
      if (named.length === 1 && inRange(named[0]?.channel ?? 0, CHANNELS)) {
        channels.set(name, channel);
      }
    }
    // What has been offered a move so far, and where to. A sound is offered only a channel that
    // no rule has it share once those moves are made, so the offers hold together. Each holds
    // alone as well: a sound that had to leave first could not have moved to where this one is.
    const moved = new Map<string, number>();
    const canMove = (name: string, to: number) =>
      rules.every(
        (plays) =>
          !plays.some((play) => play.sound === name) ||
          !plays.some(
            ({ sound }) => sound !== name && (moved.get(sound) ?? channels.get(sound)) === to,
          ),
      );
    for (const plays of rules) {
      const heard = new Map<number, string[]>();
      for (const { sound, span } of plays) {
        const channel = channels.get(sound);
        if (channel === undefined) continue;
        const before = heard.get(channel) ?? [];
        heard.set(channel, [...before, sound]);
        const last = before.at(-1);
        if (last === undefined) continue;
        if (before.includes(sound)) {
          this.report(
            'E256',
            `"${sound}" is played twice in one rule, and would only start again`,
            span,
            'play it once',
          );
          continue;
        }
        // Of those before it, one that no offer has parted from this yet. An offer made for
        // another line says nothing here unless it parts these two as well.
        const other = before.filter((name) => moved.get(name) === moved.get(sound)).at(-1);
        const cut = other ?? last;
        const to = 1 - channel;
        const mover = [sound, cut].find((name) =>
          other === undefined ? moved.has(name) : canMove(name, to),
        );
        if (mover !== undefined) moved.set(mover, to);
        this.report(
          'E256',
          `"${sound}" would cut off "${cut}", on the same channel in the same rule, ` +
            'before any of it is heard',
          span,
          'remove this one, and its `sound` too if no other rule plays it' +
            (mover === undefined
              ? ''
              : `, or use the other channel: "sound ${mover} channel ${to}:"`),
        );
      }
    }
  }

  /**
   * `when CROSSER hops:` and what it plays: E262 when nothing makes the crosser hop, E263 for a
   * second rule and E264 for anything in it but `play`.
   */
  private collectHops(
    rules: readonly WhenHopsDecl[],
    everyFrame: readonly Stmt[],
    scope: Scope,
  ): WhenHopsIr | null {
    let hops: WhenHopsIr | null = null;
    for (const rule of rules) {
      const { actor, span } = rule;
      const crosser = this.laneSubject(actor, 'hops', span, scope) ? scope.lanes?.crosser : null;
      if (crosser && hops) {
        this.report(
          'E263',
          `a second rule for when "${actor}" hops`,
          span,
          'put what both play in one rule, a sound for each channel',
        );
      } else if (crosser && !everyFrame.some((stmt) => stmt.kind === 'hop')) {
        // Only in `every frame`: nothing builds a hop in a `when` rule (E708). One that names
        // another actor or block has its own refusal, and is most likely this one misspelt.
        this.report(
          'E262',
          `"when ${actor} hops" never happens, because nothing makes "${actor}" hop`,
          span,
          `add ${this.hopForm(crosser, scope)} to "every frame"`,
        );
      }
      const plays = rule.body.flatMap((stmt) => this.hopsPlay(stmt, actor, scope));
      if (crosser) hops ??= { actor, plays, span };
    }
    return hops;
  }

  /** One line of a `hops` rule, which holds only `play`. */
  private hopsPlay(stmt: Stmt, actor: string, scope: Scope): PlayRule[] {
    if (stmt.kind === 'play') return this.lowerPlay(stmt, scope);
    if (stmt.kind === 'gameOver') {
      this.lowerStmt(stmt, scope); // E249, which says where it goes
      return [];
    }
    // Tried as any other rule would read it, and what that reports taken back: a line that no
    // rule can hold must not be sent to another one.
    const reported = this.diagnostics.length;
    this.lowerStmt(stmt, scope);
    const [refused] = this.diagnostics.splice(reported);
    this.report(
      'E264',
      `"when ${actor} hops" can only play sounds`,
      stmt.span,
      refused ? this.noRuleHolds(stmt, refused, actor, scope) : this.ruleFor(stmt, actor),
    );
    return [];
  }

  /** E264's hint for a statement that is right, and in the wrong rule. */
  private ruleFor(stmt: Stmt, actor: string): string {
    return stmt.kind === 'move' || stmt.kind === 'hop'
      ? 'what moves, moves in "every frame"'
      : `it holds \`play NAME\` and nothing else. What a hop into a lane does goes in "when ${actor} reaches LANE:"`;
  }

  /** E264's hint for a statement that is wrong in every rule: `why`, and what to write instead. */
  private noRuleHolds(stmt: Stmt, why: Diagnostic, actor: string, scope: Scope): string {
    const { lanes } = scope;
    const crosser = lanes?.crosser;
    if (crosser && stmt.kind === 'move' && stmt.actor === crosser.name) {
      return `"${crosser.name}" hops and does not move: ${this.hopForm(crosser, scope)}, in "every frame"`;
    }
    const start = lanes?.start == null ? undefined : lanes.lanes[lanes.start]?.name;
    const back =
      crosser && start && why.code === 'E236'
        ? `. "${crosser.name} returns to ${start}" puts it back where it began`
        : '';
    const moves = stmt.kind === 'move' || stmt.kind === 'hop';
    const place = moves ? '"every frame"' : `"when ${actor} reaches LANE:"`;
    return (
      `no rule can hold this: ${why.message}${why.hint ? `. ${why.hint}` : ''}${back}. ` +
      `Put right, it goes in ${place}`
    );
  }

  /** The statement that makes the crosser hop, quoted, with a joystick that can be read. */
  private hopForm(crosser: CrosserIr, scope: Scope): string {
    const control = FIRE_CONTROLS.find((known) => known === crosser.controls) ?? 'joystick1';
    return `"${crosser.name} hops with ${control} within ${scope.lanes?.name}"`;
  }

  /**
   * E261, whatever the play names. That there is no such sound is said in the hint: by itself
   * (E258) it would have the author describe one, only to be told this next.
   */
  private playEveryFrame({ sound, span }: PlayStmt, scope: Scope): RuleAction[] {
    this.report(
      'E261',
      `"play ${sound}" in "every frame" would start it again on each frame, and it would never ` +
        'get past its first frame',
      span,
      'play it in the `when` rule for what it marks: `hits`, `touches`, `reaches`, `hops` or ' +
        '`run out`' +
        (scope.sounds.has(sound)
          ? ''
          : `. And no sound is named "${sound}": ${this.noSoundHint(sound, scope)}`),
    );
    return [];
  }

  /** `play NAME`, or E258 for a name that is no sound. */
  private lowerPlay(stmt: PlayStmt, scope: Scope): PlayRule[] {
    if (scope.sounds.has(stmt.sound)) return [{ kind: 'play', sound: stmt.sound, span: stmt.span }];
    const hint = this.noSoundHint(stmt.sound, scope);
    this.report('E258', `no sound named "${stmt.sound}"`, stmt.span, hint);
    return [];
  }

  /** What to write for a name that is no sound: one of those there are, or a new one. */
  private noSoundHint(name: string, scope: Scope): string {
    const known = [...scope.sounds.keys()].join(', ');
    return (
      (known === '' ? '' : `the sounds are ${known}. To add this one, `) +
      `describe it beside the sprites: "sound ${name}:", with ${SOUND_EXAMPLE}`
    );
  }

  /**
   * `when NAME run out:` and its game over, with every refusal that is about the two
   * halves agreeing: E208 for a name that is no lives, E248 for a second rule, E249 for a
   * body that is not any plays and then one game over, and E247 for lives without the rule or a rule
   * whose lives nothing takes. `taken` is every `-=` outside a `run out` rule.
   */
  private collectRunOut(
    rules: readonly WhenRunOutDecl[],
    taken: readonly LoseLifeStmt[],
    scope: Scope,
    palette: ReadonlyMap<string, number>,
    scene: SceneIr,
  ): WhenRunOutIr | null {
    const counters = [...scope.lives.values()];
    let runOut: WhenRunOutIr | null = null;
    for (const rule of rules) {
      const lives = counters.find((counter) => counter.name === rule.lives);
      if (!lives) {
        const [known] = counters;
        this.report(
          'E208',
          `no lives named "${rule.lives}"`,
          rule.span,
          known
            ? `only lives run out: "when ${known.name} run out:"`
            : this.declareLives(rule.lives),
        );
      } else if (runOut) {
        this.report(
          'E248',
          `a second rule for when "${rule.lives}" run out`,
          rule.span,
          'a game ends once, in one way. Keep one of the two rules',
        );
      } else if (!taken.some((stmt) => this.mayTake(stmt, lives, scope))) {
        this.report(
          'E247',
          `"when ${rule.lives} run out" never happens, because no rule takes one`,
          rule.span,
          `take one in the \`when\` rule for what costs one: "lives ${rule.lives} -= 1"`,
        );
      }
      const end = this.gameOver(rule, palette, scope);
      if (lives && !runOut) {
        const over = rule.body.find((stmt) => stmt.kind === 'gameOver');
        if (over) this.hidingColour(over, end.color, lives, scene);
        runOut = { lives: lives.name, variable: scoreVariable(lives), ...end, span: rule.span };
      }
    }
    const [only, ...more] = counters;
    if (only && more.length === 0 && rules.length === 0) {
      this.report(
        'E247',
        `nothing happens when lives "${only.name}" run out`,
        only.span,
        `add a rule, "when ${only.name} run out:", with ${GAME_OVER_FORM} under it`,
      );
    }
    return runOut;
  }

  /**
   * Whether a `-=` counts as taking these lives, for E247. One that names nothing does
   * too: it has its own refusal (E208), and is most likely these lives misspelt.
   */
  private mayTake(stmt: LoseLifeStmt, lives: ScoreIr, scope: Scope): boolean {
    const name = this.variableName(stmt.target);
    return name === scoreVariable(lives) || !scope.variables.has(name);
  }

  /**
   * A `run out` rule's body: what it plays, and then its one game over, checked. Every other
   * statement in it is E249, and so is a rule that plays and never ends the game.
   */
  private gameOver(
    rule: WhenRunOutDecl,
    palette: ReadonlyMap<string, number>,
    scope: Scope,
  ): Pick<WhenRunOutIr, 'plays' | 'color' | 'control'> {
    const name = `"when ${rule.lives} run out"`;
    const plays: PlayRule[] = [];
    let end: Pick<WhenRunOutIr, 'color' | 'control'> | null = null;
    let refused = false;
    for (const stmt of rule.body) {
      if (stmt.kind === 'play' && !end) {
        plays.push(...this.lowerPlay(stmt, scope));
        continue;
      }
      if (stmt.kind !== 'gameOver' || end) {
        refused = true;
        this.report(
          'E249',
          stmt.kind === 'gameOver'
            ? `a second game over in ${name}`
            : stmt.kind === 'play'
              ? `"play ${stmt.sound}" comes after the game over in ${name}`
              : `${name} ends the game, and before that can only play sounds`,
          stmt.span,
          stmt.kind === 'play'
            ? 'put it above the `game over` line, which comes last'
            : `the rule holds any \`play NAME\` first, then one ${GAME_OVER_FORM}, and nothing ` +
                'else. What should happen each time a life goes belongs in the rule that takes it',
        );
        continue;
      }
      const control = FIRE_CONTROLS.find((known) => known === stmt.control);
      if (!control) {
        this.report(
          'E702',
          `the game over waits for "${stmt.control}" to fire, which is not a joystick`,
          stmt.span,
          `known controls: ${FIRE_CONTROLS.join(', ')}`,
        );
      }
      end = {
        color: this.colour(stmt.color, palette, stmt.span, this.palette(palette)),
        control: control ?? 'joystick1',
      };
    }
    // With nothing but plays in it, the rule would end the game in a colour nobody wrote.
    if (!end && !refused && rule.body.length > 0) {
      this.report(
        'E249',
        `${name} plays a sound, and never ends the game`,
        rule.span,
        `add ${GAME_OVER_FORM} below what it plays`,
      );
    }
    return { plays, ...(end ?? { color: 0, control: 'joystick1' }) };
  }

  /**
   * E252: a game over whose colour is the scene's background, so that nothing shows the
   * game has ended, or a score's in the lives' band, so that the final score vanishes.
   * Compared as shown, not by name. The lives' own colour is allowed: they are at 0.
   */
  private hidingColour(over: GameOverStmt, color: number, lives: ScoreIr, scene: SceneIr): void {
    // An unknown colour resolves to 0, which is black, and has its own refusal.
    if (this.diagnostics.some((d) => d.code === 'E201')) return;
    const same = (other: number) => (other & SHOWN_COLOUR) === (color & SHOWN_COLOUR);
    const score = scene.scores.find((s) => !s.lives && s.band === lives.band && same(s.color));
    if (same(scene.background)) {
      this.report(
        'E252',
        `a game over in "${over.color}" cannot be seen, and the game would look frozen`,
        over.colorSpan,
        `"${over.color}" looks the same as the scene's background: pick another colour`,
      );
    } else if (score) {
      this.report(
        'E252',
        `a game over in "${over.color}" hides the final score`,
        over.colorSpan,
        `"${over.color}" looks the same as score "${score.name}", drawn on it: pick another colour`,
      );
    }
  }

  private declareLives(name: string): string {
    return `declare them in the scene's first band: "lives ${name} at (X, Y) start N color C"`;
  }

  /** E201's hint on the lives forms: what the palette does have. */
  private palette(palette: ReadonlyMap<string, number>): string {
    return palette.size > 0
      ? `the palette has ${[...palette.keys()].join(', ')}`
      : 'add it to a palette: `NAME = $46`';
  }

  /** E204, which says what to write when the name is not an actor's but the lives'. */
  private noActor(name: string, span: Span, scope: Scope, hint?: string): void {
    const lives = [...scope.lives.values()].some((counter) => counter.name === name);
    this.report(
      'E204',
      `no actor named "${name}"`,
      span,
      lives ? `"${name}" are lives, and the one rule about them is "when ${name} run out:"` : hint,
    );
  }

  /**
   * `when CROSSER hits traffic`, and every other `hits` rule naming the crosser
   * or `traffic`. True when the rule is about the lanes, which then gets E241,
   * E239 or nothing, and never E204 or E223: the crosser and the cars are not
   * actors, and are not in a band.
   */
  private checkLaneHits(rule: { a: string; b: string; span: Span }, scope: Scope): boolean {
    const crosser = scope.lanes?.crosser?.name;
    const names = [rule.a, rule.b];
    if (!names.includes(TRAFFIC) && (crosser === undefined || !names.includes(crosser))) {
      return false;
    }
    const lanes = scope.lanes;
    if (!lanes) {
      this.report(
        'E239',
        `"when ${rule.a} hits ${rule.b}" names the traffic, and this scene has no lanes block`,
        rule.span,
        '`traffic` is every car of a lanes block',
      );
      return true;
    }
    // No crosser is E232's, said once at the block.
    if (!lanes.crosser || (rule.a === lanes.crosser.name && rule.b === TRAFFIC)) return true;
    this.report(
      'E241',
      `"when ${rule.a} hits ${rule.b}": only the crosser hits traffic`,
      rule.span,
      `write it "when ${lanes.crosser.name} hits traffic", the crosser first`,
    );
    return true;
  }

  /**
   * Whether `actor` may hop, reach or return: only the crosser does. Raises
   * E239 with no lanes block, E241 for the traffic or a band's actor, and E204
   * for a name that is neither. False also when the block has no crosser,
   * which E232 has already said.
   */
  private laneSubject(actor: string, verb: string, span: Span, scope: Scope): boolean {
    const lanes = scope.lanes;
    if (!lanes) {
      this.report(
        'E239',
        `"${actor} ${verb}" is a lanes form, and this scene has no lanes block`,
        span,
        'only the crosser of a lanes block hops, reaches and returns',
      );
      return false;
    }
    const crosser = lanes.crosser;
    if (!crosser) return false;
    if (actor === crosser.name) return true;
    if (actor === TRAFFIC || scope.actors.has(actor)) {
      this.report(
        'E241',
        `"${actor} ${verb}": only the crosser ${verb}`,
        span,
        `the crosser of lanes block "${lanes.name}" is "${crosser.name}"`,
      );
    } else {
      this.noActor(
        actor,
        span,
        scope,
        `the crosser of lanes block "${lanes.name}" is "${crosser.name}"`,
      );
    }
    return false;
  }

  private noLane(lane: string, span: Span, scope: Scope): void {
    this.report(
      'E239',
      `no lane named "${lane}" in lanes block "${scope.lanes?.name}"`,
      span,
      'a lane is named on its own line: `lane NAME color C`',
    );
  }

  /**
   * E223: two actors that can never meet. A band is a strip of scanlines and an
   * actor is drawn only on its own band's, so a pair in two bands shares none.
   * The rule used to build, and fired for whatever else its two TIA objects
   * drew: an actor and its own band-mate.
   */
  private checkSameBand(rule: { a: string; b: string; span: Span }, scope: Scope): void {
    const a = scope.actors.get(rule.a);
    const b = scope.actors.get(rule.b);
    if (!a || !b || a.band === b.band) return;
    this.report(
      'E223',
      `"${rule.a}" lives in band "${a.band}" and "${rule.b}" in band "${b.band}", so they never hit`,
      rule.span,
      'an actor is drawn only on the lines of its own band: put both in one band, or drop the rule',
    );
  }

  /**
   * An edge belongs to the movement bounds of the band that draws the actor,
   * so E219's rule applies as it does to `within`: an actor touches only the
   * edges of its own band.
   */
  private checkTouches(decl: WhenTouchesDecl, scope: Scope): void {
    const actor = scope.actors.get(decl.actor);
    if (!actor) this.noActor(decl.actor, decl.span, scope);
    if (!scope.bands.has(decl.band)) {
      this.report('E206', `no band named "${decl.band}" to touch`, decl.span);
    } else if (actor && actor.band !== decl.band) {
      this.report(
        'E219',
        `"${decl.actor}" lives in band "${actor.band}" but touches the edges of "${decl.band}"`,
        decl.span,
        `an actor is bounded only by the band that draws it: use "touches ${actor.band}"`,
      );
    }
  }

  private collectPalette(decl: PaletteDecl, into: Map<string, number>): void {
    for (const entry of decl.entries) {
      if (into.has(entry.name)) {
        this.report('E214', `colour "${entry.name}" is defined twice`, entry.span);
      }
      if (entry.value > BYTE_MAX) {
        this.report('E205', `colour value ${entry.value} does not fit in a byte`, entry.span);
      }
      into.set(entry.name, entry.value);
    }
  }

  private collectSprite(decl: SpriteDecl): SpriteIr {
    if (decl.width !== 8) {
      this.report(
        'E215',
        `sprite "${decl.name}" is ${decl.width} pixels wide`,
        decl.span,
        'a TIA player object is exactly 8 pixels wide',
      );
    }
    const { name, width, height, rows, span } = decl;
    return { name, width, height, rows, span };
  }

  private colour(
    name: string,
    palette: ReadonlyMap<string, number>,
    span: Span,
    hint?: string,
  ): number {
    const value = palette.get(name);
    if (value === undefined) {
      this.report('E201', `no colour named "${name}" in the palette`, span, hint);
      return 0;
    }
    return value;
  }

  private position(x: number, y: number, span: Span): void {
    if (x < 0 || x >= VISIBLE_WIDTH) {
      this.report(
        'E203',
        `x position ${x} is outside the visible field`,
        span,
        `0 to ${VISIBLE_WIDTH - 1}`,
      );
    }
    if (y < 0 || y >= VISIBLE_HEIGHT) {
      this.report(
        'E203',
        `y position ${y} is outside the visible field`,
        span,
        `0 to ${VISIBLE_HEIGHT - 1}`,
      );
    }
  }

  private collectScene(
    decl: SceneDecl,
    palette: Map<string, number>,
    sprites: readonly SpriteIr[],
  ): GameIr['scene'] {
    const spriteNames = new Set(sprites.map((s) => s.name));
    const bands: BandIr[] = [];
    const actors: ActorIr[] = [];
    const scores: ScoreIr[] = [];
    const playfields: PlayfieldIr[] = [];

    for (const band of decl.bands) {
      bands.push({ name: band.name, height: band.height, span: band.span });
      for (const item of band.items) {
        if (item.kind === 'actor' && item.name === TRAFFIC) this.reserved(item.span);
        if (item.kind === 'actor')
          actors.push(this.collectActor(item, band.name, palette, spriteNames));
        else if (item.kind === 'score') scores.push(this.collectScore(item, band.name, palette));
        else if (item.kind === 'lives')
          scores.push(this.collectLives(item, band, decl, palette, sprites));
        else playfields.push(this.collectPlayfield(item, band.name, palette));
      }
    }

    this.checkCounters(scores);
    this.livesHeight(decl);

    // The remainder can only be given to one band, so two open bands is not a
    // preference the compiler can resolve -- it is an ambiguity.
    const open = bands.filter((b) => b.height === null);
    if (open.length > 1) {
      this.report(
        'E216',
        `${open.length} bands have no height; only one can take the remainder`,
        decl.span,
        `give a height to all but one of: ${open.map((b) => b.name).join(', ')}`,
      );
    }

    return {
      name: decl.name,
      background: this.colour(decl.background, palette, decl.span),
      bands,
      actors,
      scores,
      playfields,
      lanes: this.collectLanes(decl, palette, spriteNames),
    };
  }

  /** E238: `traffic` means every car of a lanes block, so nothing else may be called it. */
  private reserved(span: Span): void {
    this.report(
      'E238',
      `"${TRAFFIC}" is reserved: it means every car of a lanes block`,
      span,
      'give this one another name',
    );
  }

  /**
   * The scene's lanes block, its lanes and its crosser, with every structural
   * refusal: E231 for what stands beside it, E232 for the crosser count, E233
   * for traffic where two objects would be placed at once, E242 for a lane
   * name used twice, and the per-lane codes. Null with no lanes block, and
   * also with no crosser, which is E232 and so never reaches the IR.
   */
  private collectLanes(
    decl: SceneDecl,
    palette: Map<string, number>,
    spriteNames: Set<string>,
  ): LanesIr | null {
    const [block, ...extra] = decl.lanes;
    if (!block) return null;

    for (const more of extra) {
      this.report(
        'E231',
        `scene "${decl.name}" has a second lanes block, "${more.name}"`,
        more.span,
        `${BESIDE_LANES}, and one lanes block`,
      );
    }
    decl.bands.forEach((band, index) => {
      if (index >= block.bandsAbove) {
        this.report('E231', `band "${band.name}" is below the lanes`, band.span, BESIDE_LANES);
      } else if (index > 0) {
        this.report(
          'E231',
          `band "${band.name}" is a second band beside lanes block "${block.name}"`,
          band.span,
          BESIDE_LANES,
        );
      } else {
        const other = band.items.find((item) => item.kind !== 'score' && item.kind !== 'lives');
        if (other) {
          this.report(
            'E231',
            `band "${band.name}" holds ${other.kind === 'actor' ? `actor "${other.name}"` : 'a playfield'}, beside lanes block "${block.name}"`,
            other.span,
            BESIDE_LANES,
          );
        }
      }
    });

    const lanes: LaneIr[] = [];
    const named = new Map<string, number>();
    const crossers: CrosserDecl[] = [];
    for (const item of block.items) {
      if (item.kind === 'crosser') {
        crossers.push(item);
        continue;
      }
      const index = lanes.length;
      if (item.name !== null) {
        if (named.has(item.name)) {
          this.report(
            'E242',
            `two lanes are named "${item.name}"`,
            item.span,
            'a rule or the crosser names a lane, so a name must mean one lane',
          );
        } else {
          named.set(item.name, index);
        }
      }
      lanes.push({
        name: item.name,
        index,
        height: item.height,
        color: this.colour(item.color, palette, item.span),
        traffic: item.traffic && this.collectTraffic(item.traffic, index, palette, spriteNames),
        span: item.span,
      });
    }

    if (crossers.length === 0) {
      this.report(
        'E232',
        `lanes block "${block.name}" has no crosser`,
        block.span,
        'add one: `actor NAME uses ART at X in LANE color C controls joystick1`',
      );
    }
    for (const more of crossers.slice(1)) {
      this.report(
        'E232',
        `lanes block "${block.name}" has a second crosser, "${more.name}"`,
        more.span,
        'a lanes block has exactly one crosser',
      );
    }
    const [first] = crossers;
    const start = first ? (named.get(first.lane) ?? null) : null;
    const crosser = first
      ? this.collectCrosser(first, block.name, start, palette, spriteNames)
      : null;

    for (const lane of lanes) {
      if (!lane.traffic) continue;
      if (lane.index === 0) {
        this.report(
          'E233',
          `the top lane of "${block.name}" has traffic`,
          lane.span,
          'the top lane takes no traffic: its car would be placed on the lines above it, where ' +
            'the crosser is placed or the lanes are entered, and no kernel for that has been ' +
            'measured',
        );
      } else if (start !== null && lane.index === start) {
        this.report(
          'E233',
          `the crosser's starting lane, "${lane.name}", has traffic`,
          lane.span,
          '`returns` puts the crosser back here, so it must be safe: the starting lane takes no ' +
            'traffic',
        );
      }
    }

    this.lanes = { name: block.name, named, lanes, crosser, start };
    return crosser ? { name: block.name, lanes, crosser, span: block.span } : null;
  }

  private collectTraffic(
    decl: TrafficDecl,
    index: number,
    palette: Map<string, number>,
    spriteNames: Set<string>,
  ): TrafficIr {
    let sprite = '';
    if (decl.shape.kind === 'block') {
      this.report(
        'E235',
        `lane ${index}'s traffic is a block`,
        decl.span,
        "a lane's cars are drawn by a player object from sprite art: `with car at X ...`",
      );
    } else {
      sprite = decl.shape.sprite;
      if (!spriteNames.has(sprite)) this.report('E202', `no sprite named "${sprite}"`, decl.span);
    }
    // 0 to 159, not E510's 149: a lane boundary has its own positioning path
    // for 150 to 159 (design, "Why x of 150 to 159 works").
    this.position(decl.x, 0, decl.span);
    if (!TRAFFIC_SPEEDS.includes(decl.speed)) {
      this.report(
        'E234',
        `lane ${index}'s traffic has speed ${decl.speed}`,
        decl.span,
        'a car moves 1, 2 or 3 pixels a frame',
      );
    }
    const copies = decl.copies;
    if (copies && copies.count !== 2 && copies.count !== 3) {
      this.report(
        'E237',
        `lane ${index}'s traffic asks for ${copies.count} copies`,
        decl.span,
        'the hardware draws 2 or 3 copies; for one car, leave `copies` out',
      );
    } else if (copies?.count === 3 && copies.spacing === 'wide') {
      this.report(
        'E237',
        `lane ${index}'s traffic asks for three wide copies`,
        decl.span,
        'the hardware has no three wide copies: three close or medium, or two wide',
      );
    }
    return {
      sprite,
      x: decl.x,
      color: this.colour(decl.color, palette, decl.span),
      direction: decl.direction,
      speed: decl.speed,
      copies: (copies?.count ?? 1) as TrafficIr['copies'],
      spacing: copies?.spacing ?? null,
      variable: `traffic_x_${index}`,
    };
  }

  private collectCrosser(
    decl: CrosserDecl,
    block: string,
    start: number | null,
    palette: Map<string, number>,
    spriteNames: Set<string>,
  ): CrosserIr {
    if (decl.name === TRAFFIC) this.reserved(decl.span);
    let sprite = '';
    if (decl.shape.kind === 'block') {
      this.report(
        'E235',
        `crosser "${decl.name}" is a block`,
        decl.span,
        'a crosser is drawn by a player object from sprite art: `actor NAME uses ART ...`',
      );
    } else {
      sprite = decl.shape.sprite;
      if (!spriteNames.has(sprite)) this.report('E202', `no sprite named "${sprite}"`, decl.span);
    }
    this.position(decl.x, 0, decl.span);
    if (start === null) {
      this.report(
        'E239',
        `no lane named "${decl.lane}" in lanes block "${block}"`,
        decl.span,
        'a lane is named on its own line: `lane NAME color C`',
      );
    }
    if (decl.velocity) {
      this.report(
        'E236',
        `crosser "${decl.name}" has a velocity`,
        decl.span,
        `${LANE_STATE_HINT}: drop \`velocity\``,
      );
    }
    return {
      name: decl.name,
      sprite,
      color: this.colour(decl.color, palette, decl.span),
      x: decl.x,
      lane: start ?? 0,
      controls: decl.controls,
      state: { x: `${decl.name}_x`, lane: `${decl.name}_lane`, held: `${decl.name}_held` },
      span: decl.span,
    };
  }

  /**
   * The lanes block's state, pushed onto `variables`, and its names with what
   * each holds. Lane i's cars share `traffic_x_<i>`; it ends in a digit, so it
   * cannot collide with a generated `_x`, `_y`, `_vx`, `_vy`, `_score`, `_hit`
   * or `_touch` name.
   */
  private laneState(lanes: LanesIr | null, variables: Variable[]): Map<string, string> {
    const state = new Map<string, string>();
    if (!lanes) return state;
    for (const lane of lanes.lanes) {
      if (!lane.traffic) continue;
      variables.push({ name: lane.traffic.variable, type: 'byte', initial: lane.traffic.x });
      state.set(lane.traffic.variable, `the x of lane ${lane.index}'s traffic`);
    }
    const { crosser } = lanes;
    variables.push(
      { name: crosser.state.x, type: 'byte', initial: crosser.x },
      { name: crosser.state.lane, type: 'byte', initial: crosser.lane },
      { name: crosser.state.held, type: 'bool', initial: 1 },
    );
    state.set(crosser.state.x, `the x of crosser "${crosser.name}"`);
    state.set(crosser.state.lane, `the lane of crosser "${crosser.name}"`);
    state.set(crosser.state.held, `whether crosser "${crosser.name}"'s stick is still held`);
    return state;
  }

  private collectActor(
    decl: ActorDecl,
    band: string,
    palette: Map<string, number>,
    spriteNames: Set<string>,
  ): ActorIr {
    this.shape(decl.name, decl.shape, spriteNames, decl.span);
    this.position(decl.x, decl.y, decl.span);
    if (decl.velocity) {
      this.step(`${decl.name}_vx`, decl.velocity.vx, decl.span);
      this.step(`${decl.name}_vy`, decl.velocity.vy, decl.span);
    }
    return {
      name: decl.name,
      shape: decl.shape,
      color: this.colour(decl.color, palette, decl.span),
      x: decl.x,
      y: decl.y,
      controls: decl.controls,
      velocity: decl.velocity && { vx: decl.velocity.vx, vy: decl.velocity.vy },
      band,
      span: decl.span,
    };
  }

  private shape(actor: string, shape: ActorShape, spriteNames: Set<string>, span: Span): void {
    if (shape.kind === 'sprite') {
      if (!spriteNames.has(shape.sprite)) {
        this.report('E202', `no sprite named "${shape.sprite}"`, span);
      }
      return;
    }
    // A block is drawn by a TIA object whose width is a register field, not a
    // bitmap: CTRLPF D4-D5 for the ball, NUSIZ for a missile. Both encode 1, 2,
    // 4 or 8 pixels and nothing else.
    if (!BLOCK_WIDTHS.includes(shape.width)) {
      this.report(
        'E220',
        `block "${actor}" is ${shape.width} pixels wide`,
        span,
        `a block is ${BLOCK_WIDTHS.join(', ')} pixels wide; the hardware has no other widths`,
      );
    }
    if (shape.height < 1 || shape.height > VISIBLE_HEIGHT) {
      this.report(
        'E220',
        `block "${actor}" is ${shape.height} lines tall`,
        span,
        `1 to ${VISIBLE_HEIGHT} lines`,
      );
    }
  }

  /**
   * One velocity component, held to ±1.
   *
   * Mirrors E701 for movement speed, and in E7xx for the same reason: a step
   * larger than one needs a clamp that cannot overshoot the bound, and nothing
   * has measured one. Zero is refused too. The lowering branches on the sign
   * and steps by one either way, so a zero component would move, not stand
   * still. Raised here rather than in the lowering because this is where the
   * span is.
   */
  private step(variable: string, value: number, span: Span): void {
    if (value === 1 || value === -1) return;
    this.report(
      'E707',
      `velocity component "${variable}" would be ${value}`,
      span,
      'a velocity component is 1 or -1: a larger step needs a clamp that cannot overshoot ' +
        'the bound, and nothing has measured one',
    );
  }

  private collectScore(decl: ScoreDecl, band: string, palette: Map<string, number>): ScoreIr {
    if (decl.digits !== 1) {
      this.report(
        'E217',
        `score "${decl.name}" asks for ${decl.digits} digits`,
        decl.span,
        'phase 1 renders one digit per score; NUSIZ copies share graphics, so extra digits need a mid-line GRP rewrite kernel (SPEC 7.1)',
      );
    }
    if (decl.start > 9) {
      this.report('E205', `a one-digit score cannot start at ${decl.start}`, decl.span);
    }
    return {
      name: decl.name,
      x: decl.x,
      y: decl.y,
      digits: decl.digits,
      start: decl.start,
      color: this.colour(decl.color, palette, decl.span),
      band,
      lives: null,
      span: decl.span,
    };
  }

  /**
   * `lives NAME at (X, Y) start N [icon SPRITE] color C`, with the refusals that are
   * about the declaration alone: E243 for how many, E244 for the icon, E245 for where an
   * icon can be drawn and E251 for the band.
   */
  private collectLives(
    decl: LivesDecl,
    band: BandDecl,
    scene: SceneDecl,
    palette: Map<string, number>,
    sprites: readonly SpriteIr[],
  ): ScoreIr {
    const [first] = scene.bands;
    if (first && band !== first) {
      this.report(
        'E251',
        `lives "${decl.name}" are in band "${band.name}", which is not the scene's first`,
        decl.span,
        `${this.firstBand(decl, first, scene)}: a game over turns their band's background ` +
          'its colour, and that can only start at the top of the picture',
      );
    }
    this.position(decl.x, decl.y, decl.span);

    if (decl.icon !== null && scene.lanes.length === 0) {
      // Nothing more about the icon or its count of 3: the answer is to leave it out.
      this.report(
        'E245',
        `lives "${decl.name}" have an icon, and this scene has no lanes block`,
        decl.span,
        'leave out `icon` and they are shown as a digit. Only the lanes put back the copies ' +
          'that icons are drawn with',
      );
      this.livesStart(decl, MAX_LIVES_DIGIT);
    } else if (decl.icon !== null) {
      const shown = band.items.filter((item) => item.kind === 'score' || item.kind === 'lives');
      if (shown[1] !== decl) {
        this.report(
          'E245',
          `lives "${decl.name}" have an icon, and are not the second item of band "${band.name}"`,
          decl.span,
          'icons are drawn by the second object of the band: write the lives after one score, or ' +
            'leave out `icon` and they are shown as a digit',
        );
      }
      if (this.livesStart(decl, MAX_ICONS)) this.icon(decl, decl.icon, sprites);
    } else this.livesStart(decl, MAX_LIVES_DIGIT);

    return {
      name: decl.name,
      x: decl.x,
      y: decl.y,
      digits: 1,
      start: decl.start,
      color: this.colour(decl.color, palette, decl.span, this.palette(palette)),
      band: band.name,
      lives: { icon: decl.icon },
      span: decl.span,
    };
  }

  /**
   * E251's way out: the scene's first band if the lives can go in it, and a new one above
   * it if not. Beside lanes there is no second band to add (E231).
   */
  private firstBand(decl: LivesDecl, first: BandDecl, scene: SceneDecl): string {
    const scores = first.items.filter((item) => item.kind === 'score' || item.kind === 'lives');
    const full = scores.length > 1;
    const [beside] = scores;
    const y = beside?.y ?? decl.y;
    const room = first.height !== null && first.height >= y + GLYPH_LINES;
    if (scene.lanes.length === 0 && (full || !room || scores.length < first.items.length)) {
      return (
        `put them in a band of scores with a height of at least ${decl.y + GLYPH_LINES}, ` +
        `above band "${first.name}"`
      );
    }
    return (
      `put them in band "${first.name}"` +
      (full ? ' in place of one of its scores' : '') +
      (y === decl.y ? '' : `, at y ${y}, level with what is there`)
    );
  }

  /**
   * E253: lives in a band with no height. Such a band of scores is given no lines, not the
   * ones left over. Beside lanes it is E502 whatever it holds. Anything else in the band is
   * E511's: a band with an actor or a playfield does take what is left.
   */
  private livesHeight(scene: SceneDecl): void {
    if (scene.lanes.length > 0) return;
    for (const band of scene.bands) {
      const lives = band.items.find((item) => item.kind === 'lives');
      if (!lives || band.height !== null) continue;
      if (band.items.some((item) => item.kind !== 'score' && item.kind !== 'lives')) continue;
      const others = scene.bands.filter((other) => other !== band);
      const field = others.find((other) => other.items.some((item) => item.kind === 'actor'));
      this.report(
        'E253',
        `lives "${lives.name}" are in band "${band.name}", which has no height and so no lines`,
        lives.span,
        `give band "${band.name}" a height of at least ${lives.y + GLYPH_LINES} lines` +
          (field && others.every((other) => other.height !== null)
            ? `, and leave the height out of band "${field.name}", which takes what is left`
            : ''),
      );
    }
  }

  /** E243. True when the count is one that can be shown. */
  private livesStart(decl: LivesDecl, most: number): boolean {
    if (decl.start >= 1 && decl.start <= most) return true;
    const icons = most === MAX_ICONS;
    this.report(
      'E243',
      `lives "${decl.name}" start at ${decl.start}`,
      decl.span,
      `start them at 1 to ${most}` +
        (icons ? `, or leave out \`icon\` and a digit shows up to ${MAX_LIVES_DIGIT}` : ''),
    );
    return false;
  }

  /** E244: an icon that is not one player object's worth of art, or whose last copy is off the screen. */
  private icon(decl: LivesDecl, name: string, sprites: readonly SpriteIr[]): void {
    const refuse = (message: string, hint: string) => this.report('E244', message, decl.span, hint);
    const sprite = sprites.find((s) => s.name === name);
    if (!sprite) {
      const known = sprites.map((s) => s.name).join(', ');
      refuse(
        `no sprite named "${name}" for the icon of lives "${decl.name}"`,
        known === '' ? 'declare one, 8 pixels wide and up to 8 rows' : `the sprites are ${known}`,
      );
      return;
    }
    if (sprite.width !== ICON_WIDTH) {
      refuse(`icon "${name}" is ${sprite.width} pixels wide`, 'an icon is 8 pixels wide');
    }
    if (sprite.rows.every((row) => row === 0)) {
      refuse(
        `icon "${name}" has nothing drawn in it, so no life would show`,
        'draw at least one pixel of it, with an X',
      );
    }
    if (sprite.height > DIGIT_HEIGHT) {
      refuse(
        `icon "${name}" is ${sprite.height} rows tall`,
        `an icon has at most ${DIGIT_HEIGHT} rows, the height of the digits beside it: give ` +
          'the lives a smaller sprite',
      );
    }
    // Off the screen altogether is E203's, and said already.
    const last = VISIBLE_WIDTH - ICON_WIDTH - POSITIONING_OFFSET - ICON_SPACING * (decl.start - 1);
    if (decl.x > last && decl.x < VISIBLE_WIDTH) {
      refuse(
        `at x ${decl.x}, the last of ${decl.start} icons passes the right edge of the screen`,
        `use an x of ${last} or less: icons are drawn ${ICON_SPACING} pixels apart`,
      );
    }
  }

  /** E248 for a second counter of lives, and E250 for lives and a score of one name. */
  private checkCounters(scores: readonly ScoreIr[]): void {
    const [, ...more] = scores.filter((s) => s.lives);
    for (const extra of more) {
      this.report(
        'E248',
        `lives "${extra.name}" are a second counter of lives`,
        extra.span,
        'a scene has one counter of lives, because one game over ends it. Make the other a score',
      );
    }
    scores.forEach((score, i) => {
      const same = (other: ScoreIr) =>
        other.name === score.name && (other.lives === null) !== (score.lives === null);
      if (!scores.slice(0, i).some(same)) return;
      this.report(
        'E250',
        `"${score.name}" is the name of a score and of the lives`,
        score.span,
        'give one of them another name',
      );
    });
  }

  private collectPlayfield(
    decl: PlayfieldDecl,
    band: string,
    palette: Map<string, number>,
  ): PlayfieldIr {
    if (decl.thickness <= 0) {
      this.report('E218', 'playfield border thickness must be at least 1 scanline', decl.span);
    }
    let mode: PlayfieldIr['mode'] = 'reflect';
    if (decl.mode === 'asymmetric') {
      // It built until now, as `repeat`: the same bytes, and not a word about it.
      this.report(
        'E224',
        'playfield mode "asymmetric" is not supported yet',
        decl.span,
        'the right half of each line would need its own playfield writes while the beam is ' +
          'drawing it, and no kernel does that. Use "mode reflect".',
      );
    } else {
      mode = decl.mode;
    }
    return {
      shape: decl.shape,
      thickness: decl.thickness,
      mode,
      color: this.colour(decl.color, palette, decl.span),
      band,
      span: decl.span,
    };
  }

  private collectVariables(scene: GameIr['scene']): Variable[] {
    const variables: Variable[] = [];
    for (const actor of scene.actors) {
      variables.push({ name: `${actor.name}_x`, type: 'byte', initial: actor.x });
      variables.push({ name: `${actor.name}_y`, type: 'byte', initial: actor.y });
      if (actor.velocity) {
        variables.push({ name: `${actor.name}_vx`, type: 'int8', initial: actor.velocity.vx });
        variables.push({ name: `${actor.name}_vy`, type: 'int8', initial: actor.velocity.vy });
      }
    }
    for (const score of scene.scores) {
      variables.push({ name: scoreVariable(score), type: 'byte', initial: score.start });
    }
    return variables;
  }

  private lowerStmt(stmt: Stmt, scope: Scope): RuleAction[] {
    switch (stmt.kind) {
      case 'move': {
        const lanes = scope.lanes;
        if (lanes?.crosser && stmt.actor === lanes.crosser.name) {
          this.report(
            'E236',
            `"${stmt.actor}" is the crosser, which hops and does not move`,
            stmt.span,
            `write "${stmt.actor} hops with ${lanes.crosser.controls ?? 'joystick1'} within ${lanes.name}"`,
          );
          return [];
        }
        if (stmt.by.kind === 'own' || stmt.actor === TRAFFIC) return this.lowerTraffic(stmt, scope);
        const actor = scope.actors.get(stmt.actor);
        if (!actor) this.noActor(stmt.actor, stmt.span, scope);
        if (!scope.bands.has(stmt.within)) {
          this.report('E206', `no band named "${stmt.within}" to bound movement`, stmt.span);
        } else if (actor && actor.band !== stmt.within) {
          // A band is a horizontal strip drawn by its own kernel, and an actor
          // is drawn by the kernel of the band it lives in. Clamping it to
          // another band's scanlines confines it to lines nothing draws it on,
          // so there is no picture to emit and the compiler refuses rather than
          // choosing one.
          //
          // `within` was accepted and then IGNORED until 2026-09-12: the bounds
          // came from whichever ledger row carried the note 'the open field',
          // so `within hud` and `within field` compiled to identical clamps.
          this.report(
            'E219',
            `"${stmt.actor}" lives in band "${actor.band}" but is bounded by ` + `"${stmt.within}"`,
            stmt.span,
            `movement is bounded by the band that draws the actor: use "within ${actor.band}"`,
          );
        }
        if (stmt.by.kind === 'velocity') {
          if (actor && actor.velocity === null) {
            this.report(
              'E222',
              `"${stmt.actor}" moves by velocity but declares none`,
              stmt.span,
              `give it one: "actor ${stmt.actor} ... velocity (1, 1)"`,
            );
          }
          return [
            {
              kind: 'move',
              actor: stmt.actor,
              axes: stmt.axes,
              source: { kind: 'velocity', vx: `${stmt.actor}_vx`, vy: `${stmt.actor}_vy` },
              within: stmt.within,
            },
          ];
        }
        const speed = stmt.by.speed.kind === 'number' ? stmt.by.speed.value : 0;
        if (stmt.by.speed.kind !== 'number') {
          this.report('E207', 'movement speed must be a literal number', stmt.span);
        }
        return [
          {
            kind: 'move',
            actor: stmt.actor,
            axes: stmt.axes,
            source: { kind: 'control', control: stmt.by.control, speed },
            within: stmt.within,
          },
        ];
      }
      case 'hop': {
        if (!this.laneSubject(stmt.actor, 'hops', stmt.span, scope)) return [];
        if (stmt.within !== scope.lanes?.name) {
          this.noLanes(stmt.within, stmt.span, scope);
          return [];
        }
        return [{ kind: 'hop', actor: stmt.actor, control: stmt.control, within: stmt.within }];
      }
      case 'return': {
        if (!this.laneSubject(stmt.actor, 'returns', stmt.span, scope)) return [];
        const index = scope.lanes?.named.get(stmt.lane);
        if (index === undefined) {
          this.noLane(stmt.lane, stmt.span, scope);
          return [];
        }
        const start = scope.lanes?.start ?? null;
        if (start === null) return [];
        if (index !== start) {
          const name = scope.lanes?.lanes[start]?.name;
          this.report(
            'E240',
            `"${stmt.actor}" can return only to its starting lane, "${name}"`,
            stmt.span,
            '`returns` puts the crosser back where it was declared, the one lane that is ' +
              `kept free of traffic: "${stmt.actor} returns to ${name}"`,
          );
          return [];
        }
        return [{ kind: 'return', actor: stmt.actor, lane: index }];
      }
      case 'loseLife':
        return this.loseLife(stmt, scope);
      case 'play':
        return this.lowerPlay(stmt, scope);
      case 'gameOver':
        // A `run out` rule's body never comes through here.
        this.report(
          'E249',
          'a game over outside a `run out` rule',
          stmt.span,
          'a game ends when lives run out: put it under "when NAME run out:", as the last line',
        );
        return [];
      case 'addAssign': {
        const name = this.variableName(stmt.target);
        if (this.writesLaneState(name, stmt.span, scope)) return [];
        if (this.writesLives(stmt.target, '+=', stmt.span, scope)) return [];
        if (!scope.variables.has(name)) {
          this.report(
            'E208',
            `no state named "${name}"`,
            stmt.span,
            this.meantLives(stmt.target, scope),
          );
        }
        const literal = literalOf(stmt.value);
        const amount = literal ?? 0;
        if (literal === null) {
          this.report('E207', 'the amount added must be a literal number', stmt.span);
        }
        const target = scope.variables.get(name);
        if (literal !== null && target && !scope.velocity.has(name)) {
          // An amount the target could not hold is no amount to add. A one-digit
          // score takes 0 to 9, so `+= 200` and `+= -1` are both E205; until
          // the review of PR 15 neither was checked, though `=` was.
          const [min, max] = this.range(target, scope);
          if (literal < 0 || literal > max - min) {
            this.report(
              'E205',
              `${literal} cannot be added to "${name}"`,
              stmt.span,
              `"${name}" holds ${min} to ${max}, so an amount is 0 to ${max - min}`,
            );
          }
        }
        if (scope.velocity.has(name)) {
          this.report(
            'E707',
            `velocity component "${name}" cannot be added to`,
            stmt.span,
            `a velocity component is 1 or -1: assign one, or negate it with "${this.source(stmt.target)} = -${this.source(stmt.target)}"`,
          );
        }
        return [{ kind: 'add', variable: name, amount }];
      }
      case 'assign': {
        const name = this.variableName(stmt.target);
        if (this.writesLaneState(name, stmt.span, scope)) return [];
        if (this.writesLives(stmt.target, '=', stmt.span, scope)) return [];
        const target = scope.variables.get(name);
        if (!target) {
          this.report(
            'E208',
            `no state named "${name}"`,
            stmt.span,
            this.meantLives(stmt.target, scope),
          );
          return [];
        }
        const value = this.assignValue(stmt, target, scope);
        return value ? [{ kind: 'assign', variable: name, value }] : [];
      }
      default:
        this.report('E209', `"${stmt.kind}" is not supported in phase 1 rules`, stmt.span);
        return [];
    }
  }

  /**
   * `traffic moves within road`, and every other move that is a lanes form:
   * one whose subject is `traffic`, or that has no control or velocity. Only
   * the traffic moves by its own speed, and only that way (E241).
   */
  private lowerTraffic(stmt: MoveStmt, scope: Scope): RuleAction[] {
    const lanes = scope.lanes;
    if (!lanes) {
      this.report(
        'E239',
        `"${stmt.actor} moves within ${stmt.within}" is a lanes form, and this scene has no lanes block`,
        stmt.span,
        'only the traffic of a lanes block moves by its own speed; an actor moves with a ' +
          'control or by velocity',
      );
      return [];
    }
    if (stmt.actor !== TRAFFIC) {
      this.report(
        'E241',
        `"${stmt.actor}" has no speed of its own: only the traffic moves without a control`,
        stmt.span,
        `"traffic moves within ${lanes.name}" moves every car by its own speed`,
      );
      return [];
    }
    if (stmt.by.kind !== 'own' || stmt.axes !== 'both') {
      this.report(
        'E241',
        "the traffic moves by each car's own speed, with no control, velocity or adverb",
        stmt.span,
        `write "traffic moves within ${lanes.name}"`,
      );
      return [];
    }
    if (stmt.within !== lanes.name) {
      this.noLanes(stmt.within, stmt.span, scope);
      return [];
    }
    return [{ kind: 'traffic', within: stmt.within }];
  }

  private noLanes(name: string, span: Span, scope: Scope): void {
    this.report(
      'E239',
      `no lanes block named "${name}"`,
      span,
      `this scene's lanes block is "${scope.lanes?.name}"`,
    );
  }

  /**
   * `lives NAME -= 1`, and every other `-=`, which is refused: E246 for state that is not
   * lives or an amount that is not 1, and E208 for a name that is nothing.
   */
  private loseLife(stmt: LoseLifeStmt, scope: Scope): RuleAction[] {
    const name = this.variableName(stmt.target);
    if (this.writesLaneState(name, stmt.span, scope)) return [];
    const lives = scope.lives.get(name);
    const [known] = scope.lives.values();
    const example = `"lives ${known?.name ?? 'NAME'} -= 1"`;
    if (!lives && !scope.variables.has(name)) {
      const meant =
        stmt.target.kind === 'member' && !stmt.target.dotted ? stmt.target.member : 'NAME';
      this.report(
        'E208',
        `"${this.source(stmt.target)}" names no lives`,
        stmt.span,
        known ? `a life is taken with ${example}` : this.declareLives(meant),
      );
      return [];
    }
    if (!lives) {
      this.report(
        'E246',
        `"${this.source(stmt.target)}" cannot be taken from`,
        stmt.span,
        `only lives go down, one at a time, as in ${example}. A score is added to with "+=", ` +
          'and a position is set with "="',
      );
      return [];
    }
    if (literalOf(stmt.value) !== 1) {
      this.report(
        'E246',
        `lives "${lives.name}" go down by 1 and nothing else`,
        stmt.span,
        `write "lives ${lives.name} -= 1"`,
      );
      return [];
    }
    return [{ kind: 'loseLife', variable: name }];
  }

  /** E246 for a rule that adds to lives or sets them. */
  private writesLives(target: MemberRef | NameRef, op: string, span: Span, scope: Scope): boolean {
    const lives = scope.lives.get(this.variableName(target));
    if (!lives) return false;
    this.report(
      'E246',
      `"${this.source(target)} ${op}": lives only go down`,
      span,
      `"lives ${lives.name} -= 1" takes one, and a new game gives them all back`,
    );
    return true;
  }

  /** E208's hint when a target names the lives, or something else as if it were lives. */
  private meantLives(target: MemberRef | NameRef, scope: Scope): string | undefined {
    const words = target.kind === 'name' ? [target.name] : [target.target, target.member];
    const [known] = scope.lives.values();
    if (!known || !(words.includes(known.name) || words.includes('lives'))) return undefined;
    return `the lives are "${known.name}", and only go down: "lives ${known.name} -= 1"`;
  }

  /** E236 for a rule that writes the lanes block's state, which is the compiler's. */
  private writesLaneState(name: string, span: Span, scope: Scope): boolean {
    const what = scope.laneState.get(name);
    if (what === undefined) return false;
    this.report('E236', `"${name}" is ${what}, and no rule may write it`, span, LANE_STATE_HINT);
    return true;
  }

  /**
   * The right-hand side of `target = value`, checked against the target.
   *
   * A literal must fit what the target holds: an actor's position the visible
   * field (E203), a one-digit score 0 to 9 and anything else its type (E205),
   * and a velocity component one step (E707). A negation is of an `int8` into
   * an `int8` (E221): negating a byte has no meaning the author could want, and
   * negating a velocity is the only reason the form exists.
   */
  private assignValue(stmt: Assign, target: Variable, scope: Scope): AssignValue | null {
    const literal = literalOf(stmt.value);
    if (literal !== null) {
      this.checkLiteral(target, literal, scope, stmt.span);
      return { kind: 'literal', value: literal };
    }
    if (
      stmt.value.kind === 'negate' &&
      (stmt.value.operand.kind === 'member' || stmt.value.operand.kind === 'name')
    ) {
      const operandName = this.variableName(stmt.value.operand);
      const operand = scope.variables.get(operandName);
      if (!operand) {
        this.report('E208', `no state named "${operandName}"`, stmt.span);
        return null;
      }
      if (operand.type !== 'int8' || target.type !== 'int8') {
        const culprit = operand.type !== 'int8' ? operand : target;
        this.report(
          'E221',
          `"${culprit.name}" is a ${culprit.type}, and negation is only defined on int8`,
          stmt.span,
          'negation flips the sign of a signed value, such as a velocity component',
        );
        return null;
      }
      return { kind: 'negate', variable: operandName };
    }
    this.report(
      'E207',
      'an assigned value must be a literal number or the negation of an int8',
      stmt.span,
    );
    return null;
  }

  private checkLiteral(target: Variable, value: number, scope: Scope, span: Span): void {
    if (scope.velocity.has(target.name)) {
      this.step(target.name, value, span);
      return;
    }
    for (const actor of scope.actors.values()) {
      if (target.name === `${actor.name}_x` && (value < 0 || value >= VISIBLE_WIDTH)) {
        this.report(
          'E203',
          `x position ${value} is outside the visible field`,
          span,
          `0 to ${VISIBLE_WIDTH - 1}`,
        );
        return;
      }
      if (target.name === `${actor.name}_y` && (value < 0 || value >= VISIBLE_HEIGHT)) {
        this.report(
          'E203',
          `y position ${value} is outside the visible field`,
          span,
          `0 to ${VISIBLE_HEIGHT - 1}`,
        );
        return;
      }
    }
    const [min, max] = this.range(target, scope);
    if (value < min || value > max) {
      this.report(
        'E205',
        `${value} does not fit "${target.name}"`,
        span,
        `"${target.name}" holds ${min} to ${max}`,
      );
    }
  }

  /** What a piece of state holds: a one-digit score 0-9, otherwise its type's range. */
  private range(target: Variable, scope: Scope): readonly [number, number] {
    if (scope.scores.has(target.name)) return [0, 9];
    if (target.type === 'bool') return [0, 1];
    if (target.type === 'int8') return [-128, 127];
    return [0, BYTE_MAX];
  }

  /** How the author wrote a target, for a hint that quotes it back. */
  private source(target: MemberRef | NameRef): string {
    if (target.kind === 'name') return target.name;
    return target.dotted
      ? `${target.target}.${target.member}`
      : `${target.target} ${target.member}`;
  }

  /**
   * `score p0` and `p0.score` both name `p0_score`, and `puck.vx` names
   * `puck_vx`: the spaced form reads kind-then-owner, the dotted one
   * owner-then-member.
   *
   * Until rally's phase A both forms were joined member-first, so `p0.score`
   * named `score_p0` -- contradicting this comment -- and `puck.vx` would have
   * named `vx_puck`. Nothing wrote the dotted form before rally.
   */
  private variableName(target: MemberRef | NameRef): string {
    if (target.kind === 'name') return target.name;
    return target.dotted
      ? `${target.target}_${target.member}`
      : `${target.member}_${target.target}`;
  }
}

export function check(program: Program): GameIr {
  return new Checker().check(program);
}
