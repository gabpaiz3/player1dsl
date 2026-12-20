/**
 * The game IR: pure semantics.
 *
 * No scanlines, no TIA registers, no cycle costs. Those belong to the layout IR
 * (plan 3), and keeping them out is what makes this layer testable without any
 * hardware model at all. A test asserts the absence, because "no hardware detail
 * leaked in" is the kind of property that erodes one convenient field at a time.
 */

import type { Edge, MoveAxes, Span } from '@player1dsl/parser';

export type { Edge, MoveAxes } from '@player1dsl/parser';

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

export interface ScoreIr {
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly digits: number;
  readonly start: number;
  readonly color: number;
  readonly band: string;
  /** Where this was written. See the note on ActorIr.span. */
  readonly span: Span;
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

export interface SceneIr {
  readonly name: string;
  readonly background: number;
  readonly bands: readonly BandIr[];
  readonly actors: readonly ActorIr[];
  readonly scores: readonly ScoreIr[];
  readonly playfields: readonly PlayfieldIr[];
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

export type RuleAction = MoveRule | AddRule | AssignRule;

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

export interface GameIr {
  readonly title: string;
  readonly target: 'ntsc';
  readonly cartridge: '4k';
  readonly sprites: readonly SpriteIr[];
  readonly scene: SceneIr;
  readonly everyFrame: EveryFrameIr;
  readonly collisions: readonly WhenHitsIr[];
  /** Edge events. They run in vertical blank after `everyFrame`'s moves. */
  readonly touches: readonly WhenTouchesIr[];
  readonly variables: readonly Variable[];
}
