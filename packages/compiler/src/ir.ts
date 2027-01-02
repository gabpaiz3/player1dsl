/**
 * The game IR: pure semantics.
 *
 * No scanlines, no TIA registers, no cycle costs. Those belong to the layout IR
 * (plan 3), and keeping them out is what makes this layer testable without any
 * hardware model at all. A test asserts the absence, because "no hardware detail
 * leaked in" is the kind of property that erodes one convenient field at a time.
 */

import type { Direction, Edge, MoveAxes, SoundKind, Spacing, Span } from '@player1dsl/parser';

export type { Direction, Edge, MoveAxes, SoundKind, Spacing } from '@player1dsl/parser';

/**
 * `int8` is two's complement in one byte, and its `initial` is the SIGNED value
 * the author wrote: -1, not 255. Turning it into a byte is code generation's
 * job, not the IR's.
 */
export type ValueType = 'byte' | 'bool' | 'int8';

/** A named piece of state. Addresses are assigned later, by the RAM allocator. */
export interface Variable {
  readonly name: string;
  readonly type: ValueType;
  readonly initial: number;
}

export interface SpriteIr {
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly rows: readonly number[];
  /** Where this was written. See the note on ActorIr.span. */
  readonly span: Span;
}

/**
 * Sprite art, or a solid block. Which TIA object draws a block is a layout
 * decision, so nothing here names one.
 */
export type ActorShape =
  | { readonly kind: 'sprite'; readonly sprite: string }
  | { readonly kind: 'block'; readonly width: number; readonly height: number };

export interface ActorIr {
  readonly name: string;
  readonly shape: ActorShape;
  /** Colour resolved from the palette to its literal value. */
  readonly color: number;
  readonly x: number;
  readonly y: number;
  readonly controls: string | null;
  /**
   * `velocity (vx, vy)`, each component ±1 (E707). The state that holds it is
   * the `int8` pair `<actor>_vx` and `<actor>_vy`.
   */
  readonly velocity: { readonly vx: number; readonly vy: number } | null;
  /** The band this actor is declared in. */
  readonly band: string;
  /**
   * Where this was written. Not hardware detail -- a source location, so the
   * layout layer can point a diagnostic at the construct that caused it.
   */
  readonly span: Span;
}

/**
 * A one-digit score, or the scene's lives, which are the same thing to the layout: one
 * object in a band, drawn from one glyph pointer.
 */
export interface ScoreIr {
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly digits: number;
  readonly start: number;
  readonly color: number;
  readonly band: string;
  /**
   * Null for a score. For lives, how they are shown: `icon` is the sprite drawn once
   * for each life left, 16 pixels apart, or null for a digit. `start` is then how many
   * lives a game begins with: 1 to 3 with an icon, 1 to 9 without (E243).
   */
  readonly lives: { readonly icon: string | null } | null;
  /** Where this was written. See the note on ActorIr.span. */
  readonly span: Span;
}

/** Pixels from the left of one life's icon to the left of the next. */
export const ICON_SPACING = 16;
/** An icon is a sprite, and a sprite is 8 pixels wide. */
export const ICON_WIDTH = 8;

/** The `byte` that holds a score, `<name>_score`, or a count of lives, `<name>_lives`. */
export function scoreVariable(score: Pick<ScoreIr, 'name' | 'lives'>): string {
  return `${score.name}_${score.lives ? 'lives' : 'score'}`;
}

export interface PlayfieldIr {
  readonly shape: 'border';
  /** Border thickness in scanlines, as authored. */
  readonly thickness: number;
  /** `asymmetric` parses and the checker refuses it (E224), so it never gets here. */
  readonly mode: 'reflect' | 'repeat';
  readonly color: number;
  readonly band: string;
  /** Where this was written. See the note on ActorIr.span. */
  readonly span: Span;
}

export interface BandIr {
  readonly name: string;
  /** Authored height, or null when this band takes the remainder. */
  readonly height: number | null;
  /** Where this was written. See the note on ActorIr.span. */
  readonly span: Span;
}

// --- lanes -----------------------------------------------------------------
//
// A lanes block is not a band, and its crosser and traffic are not actors:
// bindObjects, E510, E513, actorBounds and the playtester all assume an actor
// has an (x, y) in a band. Design:
// docs/superpowers/specs/2026-12-19-lane-crossing-design.md.
//
// The shared state below is named here, once, and phases C, D and F read the
// names from these fields rather than rebuilding them. A lane's index counts
// every lane, with or without traffic, from 0 at the top; up is `lane - 1`.

/**
 * One lane's cars. Copies are the hardware's, in the source's words: no
 * register is named, and the spacing stays `close`, `medium` or `wide`.
 */
export interface TrafficIr {
  readonly sprite: string;
  /** The first copy's authored x, 0 to 159: traffic is E510's one exception. */
  readonly x: number;
  readonly color: number;
  readonly direction: Direction;
  /** Pixels a frame: 1, 2 or 3 (E234). */
  readonly speed: number;
  readonly copies: 1 | 2 | 3;
  /** Null for one copy. */
  readonly spacing: Spacing | null;
  /** The `byte` that holds the x its copies share: `traffic_x_<lane index>`. */
  readonly variable: string;
}

export interface LaneIr {
  /** Null for an unnamed lane: a name is needed only where something uses it. */
  readonly name: string | null;
  /** From 0 at the top, counting every lane. */
  readonly index: number;
  /** Authored height, or null to share what is left. */
  readonly height: number | null;
  readonly color: number;
  readonly traffic: TrafficIr | null;
  /** Where this was written. See the note on ActorIr.span. */
  readonly span: Span;
}

export interface CrosserIr {
  readonly name: string;
  readonly sprite: string;
  readonly color: number;
  /** Authored x. */
  readonly x: number;
  /** The starting lane's index. */
  readonly lane: number;
  readonly controls: string | null;
  /**
   * The state that holds where it is: `<crosser>_x` and `<crosser>_lane`
   * (bytes), and `<crosser>_held` (bool, starting at 1: the game starts as if
   * the stick were held). No rule may write them (E236).
   */
  readonly state: { readonly x: string; readonly lane: string; readonly held: string };
  /** Where this was written. See the note on ActorIr.span. */
  readonly span: Span;
}

export interface LanesIr {
  readonly name: string;
  /** From the top down. */
  readonly lanes: readonly LaneIr[];
  readonly crosser: CrosserIr;
  /** Where this was written. See the note on ActorIr.span. */
  readonly span: Span;
}

export interface SceneIr {
  readonly name: string;
  readonly background: number;
  readonly bands: readonly BandIr[];
  readonly actors: readonly ActorIr[];
  readonly scores: readonly ScoreIr[];
  readonly playfields: readonly PlayfieldIr[];
  /** The scene's lanes block, or null. At most one, beside at most one band of scores (E231). */
  readonly lanes: LanesIr | null;
}

/**
 * What drives a move.
 *
 * A velocity source names the state it reads rather than leaving the lowering
 * to rebuild `<actor>_vx` from a convention, so the two cannot drift apart.
 */
export type MoveSource =
  | { readonly kind: 'control'; readonly control: string; readonly speed: number }
  | { readonly kind: 'velocity'; readonly vx: string; readonly vy: string };

// --- sound -----------------------------------------------------------------

/** One line of a sound, as written. Both sides work its frames out for themselves (TRUTH-4). */
export interface SoundLineIr {
  readonly kind: SoundKind;
  /** 0 to 31, and higher is higher. The chip counts the other way: that is the lowering's job. */
  readonly pitch: number;
  /** Null without `to`. */
  readonly toPitch: number | null;
  /** 1 to 15. */
  readonly volume: number;
  readonly fading: boolean;
  /** 1 to 60. */
  readonly frames: number;
  /** Where this was written. See the note on ActorIr.span. */
  readonly span: Span;
}

/** `sound NAME [channel 0 or 1]:`. What its lines mean, frame by frame, is SPEC 4.5. */
export interface SoundIr {
  readonly name: string;
  /** 0 when the source does not say. */
  readonly channel: 0 | 1;
  /** In the order written, which is the order they are heard in. */
  readonly lines: readonly SoundLineIr[];
  /** Where this was written. See the note on ActorIr.span. */
  readonly span: Span;
}

/** A movement rule, resolved to the actor and bounds it names. */
export interface MoveRule {
  readonly kind: 'move';
  readonly actor: string;
  /** Which coordinates the rule may change. */
  readonly axes: MoveAxes;
  readonly source: MoveSource;
  /** The band whose extent bounds this actor. */
  readonly within: string;
}

export interface AddRule {
  readonly kind: 'add';
  readonly variable: string;
  readonly amount: number;
}

/**
 * `target = value`. Two values exist: a literal, range-checked against the
 * target when checked, and the negation of an `int8`. A negated literal is
 * folded into a signed literal.
 */
export type AssignValue =
  | { readonly kind: 'literal'; readonly value: number }
  | { readonly kind: 'negate'; readonly variable: string };

export interface AssignRule {
  readonly kind: 'assign';
  readonly variable: string;
  readonly value: AssignValue;
}

/** `traffic moves within road`: every car by its own speed, wrapping. */
export interface TrafficRule {
  readonly kind: 'traffic';
  /** The lanes block. */
  readonly within: string;
}

/** `frog hops with joystick1 within road`. */
export interface HopRule {
  readonly kind: 'hop';
  readonly actor: string;
  readonly control: string;
  /** The lanes block. */
  readonly within: string;
}

/**
 * `frog returns to start`: back to the lane and x the crosser was declared
 * with. It does not release the stick, and it ends a contact (design, "What
 * the new forms mean").
 */
export interface ReturnRule {
  readonly kind: 'return';
  readonly actor: string;
  /** The lane's index, which is always the crosser's own starting lane (E240). */
  readonly lane: number;
}

/**
 * `lives frogs -= 1`: one life fewer, or nothing at 0. It never wraps. The checker holds it
 * to a `when` rule (E246).
 */
export interface LoseLifeRule {
  readonly kind: 'loseLife';
  /** `<name>_lives`. */
  readonly variable: string;
}

/** `play hop`. Never in `every frame` (E261), and never two on one channel in one rule (E256). */
export interface PlayRule {
  readonly kind: 'play';
  /** The name of one of the game's `sounds`. */
  readonly sound: string;
  /** Where this was written. See the note on ActorIr.span. */
  readonly span: Span;
}

export type RuleAction =
  MoveRule | AddRule | LoseLifeRule | AssignRule | TrafficRule | HopRule | ReturnRule | PlayRule;

export interface EveryFrameIr {
  readonly actions: readonly RuleAction[];
}

/**
 * `when A hits B`.
 *
 * The latches are LEVEL, not edge, so scoring once per contact needs a debounce
 * flag in RAM that the compiler generates. `debounce` names the variable that
 * holds it; nothing in the source asked for it.
 */
export interface WhenHitsIr {
  readonly a: string;
  readonly b: string;
  readonly debounce: string;
  readonly actions: readonly RuleAction[];
  /** Where this was written. See the note on ActorIr.span. */
  readonly span: Span;
}

/**
 * `when A touches band edge [or edge]`.
 *
 * Fires once per contact, like `hits`: once when the actor comes to rest on a
 * named edge of its band's movement bounds, and again only after it has left.
 * That needs the same compiler-generated flag `hits` uses. The edge constants
 * are not here -- they come from the same bounds the clamp uses, which are a
 * layout fact -- so the two cannot disagree.
 */
export interface WhenTouchesIr {
  readonly actor: string;
  readonly band: string;
  /** In the order written. */
  readonly edges: readonly Edge[];
  readonly debounce: string;
  readonly actions: readonly RuleAction[];
}

/**
 * `when frog reaches goal`. Fires on the frame a hop takes the crosser into
 * the lane, so it needs no debounce flag; `returns` never fires it.
 */
export interface WhenReachesIr {
  readonly actor: string;
  /** The lane's index. */
  readonly lane: number;
  readonly actions: readonly RuleAction[];
  /** Where this was written. See the note on ActorIr.span. */
  readonly span: Span;
}

/**
 * `when frog hops:`. Fires on each frame a hop moves the crosser, up, down or sideways, after
 * `every frame` and before `reaches`. It holds only `play` (E264).
 */
export interface WhenHopsIr {
  /** The crosser. */
  readonly actor: string;
  readonly plays: readonly PlayRule[];
  /** Where this was written. See the note on ActorIr.span. */
  readonly span: Span;
}

/**
 * `when frogs run out:`, the sounds it plays, and then `game over color red until joystick1
 * fires` (E249). The game over is no `RuleAction`: nothing else may end a game. When it fires
 * and what a game over does, frame by frame, is SPEC 4.3.
 */
export interface WhenRunOutIr {
  /** The name the lives were declared with. */
  readonly lives: string;
  /** The state that holds them: `<name>_lives`. */
  readonly variable: string;
  /** The sounds of the end, in the order written. Most games have none. */
  readonly plays: readonly PlayRule[];
  /** What the background of the lives' band turns, resolved from the palette. */
  readonly color: number;
  /** Whose fire button starts the next game (E702 for any other control). */
  readonly control: 'joystick1' | 'joystick2';
  /** Where the rule was written. See the note on ActorIr.span. */
  readonly span: Span;
}

export interface GameIr {
  readonly title: string;
  readonly target: 'ntsc';
  readonly cartridge: '4k';
  /** The `cartridge` line, or the start of the file when there is none. */
  readonly cartridgeSpan: Span;
  readonly sprites: readonly SpriteIr[];
  readonly scene: SceneIr;
  readonly everyFrame: EveryFrameIr;
  readonly collisions: readonly WhenHitsIr[];
  /** Edge events. They run in vertical blank after `everyFrame`'s moves. */
  readonly touches: readonly WhenTouchesIr[];
  /** Lane events: `when CROSSER reaches LANE`. */
  readonly reaches: readonly WhenReachesIr[];
  /** In the order written. Some rule plays each of them (E259). */
  readonly sounds: readonly SoundIr[];
  /** `when CROSSER hops`, or null. At most one (E263). */
  readonly hops: WhenHopsIr | null;
  /** How the game ends, or null. Not null exactly when the scene has lives (E247). */
  readonly runOut: WhenRunOutIr | null;
  readonly variables: readonly Variable[];
}
