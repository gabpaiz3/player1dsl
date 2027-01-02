/**
 * The AST.
 *
 * Types only. The parser and the formatter both depend on this module and
 * neither depends on the other, which is what keeps `p1 fmt` honest: it is
 * driven by the tree rather than by the token stream it came from.
 *
 * There is deliberately NO node for an unbounded loop, recursion, or an
 * indirect call. SPEC.md 4.3 requires the game layer to be statically bounded,
 * and the cheapest way to guarantee that is to make it unrepresentable rather
 * than to reject it downstream.
 *
 * On comments: every declaration and band item carries the comment lines that
 * preceded it. A formatter that deletes comments is not usable, and comments in
 * this language carry the reasoning -- which is most of what the project values.
 * Attaching them to nodes rather than keeping a line-keyed side table means they
 * survive any transformation that preserves nodes.
 */

import type { Span } from './span.ts';

export interface Node {
  readonly span: Span;
}

/** A construct's comments, without their `#`. */
export interface Commented {
  /** The comment lines immediately above it. */
  readonly leading: readonly string[];
  /** The comment at the end of its first line. Absent without one, and '' for a bare `#`. */
  readonly beside?: string;
}

// --- expressions -----------------------------------------------------------

export type Expr = NumberLit | NameRef | MemberRef | Binary | Negate | Call;

export interface NumberLit extends Node {
  readonly kind: 'number';
  readonly value: number;
  /** True when written as $XX, so the formatter can preserve the author's base. */
  readonly hex: boolean;
}
export interface NameRef extends Node {
  readonly kind: 'name';
  readonly name: string;
}
export interface MemberRef extends Node {
  readonly kind: 'member';
  readonly target: string;
  readonly member: string;
  /**
   * True for `a.b`, false for the space-separated `score p0`.
   *
   * Two surface forms reach this one node, and the formatter has to reproduce
   * the one the author wrote -- rendering `score p0` as `score.p0` produces a
   * file that no longer parses. Same reason NumberLit records its base.
   */
  readonly dotted: boolean;
}
export interface Binary extends Node {
  readonly kind: 'binary';
  readonly op: '+' | '-';
  readonly left: Expr;
  readonly right: Expr;
}
/**
 * Unary minus: `-puck.vx`, and `-1`.
 *
 * A negative literal stays a negation of a positive one rather than folding
 * into NumberLit here. The formatter then reproduces what was written, and the
 * checker -- which knows the target's type -- decides whether the result fits.
 */
export interface Negate extends Node {
  readonly kind: 'negate';
  readonly operand: Expr;
}
/** An intrinsic: joystick(...), random(...), and friends. */
export interface Call extends Node {
  readonly kind: 'call';
  readonly callee: string;
  readonly args: readonly Expr[];
}

// --- statements ------------------------------------------------------------

export type Stmt =
  | Assign
  | AddAssign
  | LoseLifeStmt
  | MoveStmt
  | IfStmt
  | HopStmt
  | ReturnStmt
  | GameOverStmt
  | PlayStmt;

export interface Assign extends Node, Commented {
  readonly kind: 'assign';
  readonly target: MemberRef | NameRef;
  readonly value: Expr;
}
export interface AddAssign extends Node, Commented {
  readonly kind: 'addAssign';
  readonly target: MemberRef | NameRef;
  readonly value: Expr;
}
/**
 * `lives frogs -= 1`, and every other `-=`. Taking one life is the only thing it
 * means, so the checker refuses any other target or amount (E246). The parser keeps
 * both as written, because `p1 fmt` runs before the checker.
 */
export interface LoseLifeStmt extends Node, Commented {
  readonly kind: 'loseLife';
  readonly target: MemberRef | NameRef;
  readonly value: Expr;
}
/**
 * Which axes a move may change. `vertically` and `horizontally` are adverbs on
 * the rule, next to `speed` and `within`; with neither, a move is free on both.
 */
export type MoveAxes = 'both' | 'vertical' | 'horizontal';

/**
 * What drives a move: a controller at a speed, the actor's own velocity, or,
 * for `traffic` alone, each car's own speed (`traffic moves within road`).
 */
export type MoveBy =
  | { readonly kind: 'control'; readonly control: string; readonly speed: Expr }
  | { readonly kind: 'velocity' }
  | { readonly kind: 'own' };

/**
 * `tank0 moves with joystick1 speed 1 within field`
 * `paddle0 moves vertically with joystick1 speed 1 within field`
 * `puck moves by velocity within field`
 */
export interface MoveStmt extends Node, Commented {
  readonly kind: 'move';
  readonly actor: string;
  readonly axes: MoveAxes;
  readonly by: MoveBy;
  readonly within: string;
}
/**
 * `frog hops with joystick1 within road`: one lane up or down, or 8 pixels
 * sideways, per press of the stick. Only a lanes block's crosser hops.
 */
export interface HopStmt extends Node, Commented {
  readonly kind: 'hop';
  readonly actor: string;
  readonly control: string;
  /** The lanes block. */
  readonly within: string;
}
/** `frog returns to start`: back to the lane and x the crosser was declared with. */
export interface ReturnStmt extends Node, Commented {
  readonly kind: 'return';
  readonly actor: string;
  readonly lane: string;
}
/**
 * `game over color red until joystick1 fires`. Only a `run out` rule may hold one
 * (E249); it parses in any, so that the checker can say so.
 */
export interface GameOverStmt extends Node, Commented {
  readonly kind: 'gameOver';
  readonly color: string;
  /** The colour's own span, for the refusal that is about it alone (E252). */
  readonly colorSpan: Span;
  readonly control: string;
}
/**
 * `play hop`: start that sound, on its own channel. It parses in any rule, `every frame`
 * included, so that the checker can say where it may not go (E249, E261).
 */
export interface PlayStmt extends Node, Commented {
  readonly kind: 'play';
  readonly sound: string;
}
export interface IfStmt extends Node, Commented {
  readonly kind: 'if';
  readonly condition: Expr;
  readonly then: readonly Stmt[];
  readonly otherwise: readonly Stmt[];
}

// --- declarations ----------------------------------------------------------

export type Decl =
  | GameDecl
  | TargetDecl
  | CartridgeDecl
  | PaletteDecl
  | SpriteDecl
  | SoundDecl
  | SceneDecl
  | EveryFrameDecl
  | WhenHitsDecl
  | WhenTouchesDecl
  | WhenHopsDecl
  | WhenReachesDecl
  | WhenRunOutDecl;

export interface GameDecl extends Node, Commented {
  readonly kind: 'game';
  readonly title: string;
}
export interface TargetDecl extends Node, Commented {
  readonly kind: 'target';
  readonly system: string;
}
export interface CartridgeDecl extends Node, Commented {
  readonly kind: 'cartridge';
  readonly size: string;
}
export interface PaletteEntry extends Node, Commented {
  readonly name: string;
  readonly value: number;
  readonly hex: boolean;
}
export interface PaletteDecl extends Node, Commented {
  readonly kind: 'palette';
  readonly name: string;
  readonly entries: readonly PaletteEntry[];
}
export interface SpriteDecl extends Node, Commented {
  readonly kind: 'sprite';
  readonly name: string;
  readonly width: number;
  readonly height: number;
  /** One byte per row, MSB leftmost. */
  readonly rows: readonly number[];
  /** The comments above and beside the pixel rows that have any, keyed by row index. */
  readonly rowComments: ReadonlyMap<number, Commented>;
}

/** The five of the chip's sounds that have a word. What each is like is SPEC 4.5. */
export type SoundKind = 'tone' | 'low tone' | 'buzz' | 'noise' | 'engine';

/**
 * `noise pitch 12 to 2 volume 10 fading for 14 frames`
 *
 * The numbers are as written, in range or not: `p1 fmt` runs before the checker, which
 * is what refuses them (E254).
 */
export interface SoundLine extends Node, Commented {
  readonly kind: SoundKind;
  readonly pitch: number;
  /** The pitch it slides to, or null without `to`. */
  readonly toPitch: number | null;
  readonly volume: number;
  readonly fading: boolean;
  readonly frames: number;
}
/** `sound splat channel 1:` and its lines, heard one after another. */
export interface SoundDecl extends Node, Commented {
  readonly kind: 'sound';
  readonly name: string;
  /** Null when the source leaves it out, so `p1 fmt` does not put one in. It is then 0. */
  readonly channel: number | null;
  readonly lines: readonly SoundLine[];
}

export interface ScoreDecl extends Node, Commented {
  readonly kind: 'score';
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly digits: number;
  readonly start: number;
  readonly color: string;
}
/** `lives frogs at (92, 2) start 3 icon frog color green` */
export interface LivesDecl extends Node, Commented {
  readonly kind: 'lives';
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly start: number;
  /** The sprite drawn once for each life left, or null to show them as a digit. */
  readonly icon: string | null;
  readonly color: string;
}
export interface PlayfieldDecl extends Node, Commented {
  readonly kind: 'playfield';
  readonly shape: 'border';
  /** Border thickness in SCANLINES, for the top and bottom runs. */
  readonly thickness: number;
  readonly mode: 'reflect' | 'repeat' | 'asymmetric';
  readonly color: string;
}
/**
 * What an actor looks like: sprite art, or a solid block.
 *
 * `is block WxH` says what the author wants drawn and nothing about which TIA
 * object draws it. The compiler chooses the object and the build report says
 * which, so the logical/physical split AGENTS.md requires stays visible without
 * a register name entering the source.
 */
export type ActorShape =
  | { readonly kind: 'sprite'; readonly sprite: string }
  | { readonly kind: 'block'; readonly width: number; readonly height: number };

/** `velocity (vx, vy)`: signed, per axis, as authored. */
export interface Velocity {
  readonly vx: number;
  readonly vy: number;
}

/**
 * `actor tank0 uses tank at (40, 120) color red controls joystick1`
 * `actor puck is block 2x4 at (80, 96) color white velocity (1, 1)`
 */
export interface ActorDecl extends Node, Commented {
  readonly kind: 'actor';
  readonly name: string;
  readonly shape: ActorShape;
  readonly x: number;
  readonly y: number;
  readonly color: string;
  readonly controls: string | null;
  readonly velocity: Velocity | null;
}
export type BandItem = ScoreDecl | LivesDecl | PlayfieldDecl | ActorDecl;

export interface BandDecl extends Node, Commented {
  readonly kind: 'band';
  readonly name: string;
  /** Explicit height in scanlines, or null to take the remainder. */
  readonly height: number | null;
  readonly items: readonly BandItem[];
}
// --- lanes ---------------------------------------------------------------
//
// A `lanes` block is a scene section beside the bands, not a band: its lanes
// share P1 for traffic and P0 for the crosser, and the crosser has a lane
// rather than a y. Design: docs/superpowers/specs/2026-12-19-lane-crossing-design.md.

export type Direction = 'left' | 'right';
/** The hardware's copy spacings, in the source's words: 16, 32 or 64 pixels apart. */
export type Spacing = 'close' | 'medium' | 'wide';

/**
 * `with car at 20 color yellow moving left speed 1 copies 2 close`.
 *
 * The art is `with NAME`, or `with block WxH`. The design names no block
 * spelling; this one exists so the checker can refuse it (E235).
 */
export interface TrafficDecl extends Node {
  readonly shape: ActorShape;
  readonly x: number;
  readonly color: string;
  readonly direction: Direction;
  readonly speed: number;
  readonly copies: { readonly count: number; readonly spacing: Spacing } | null;
}

/** `lane [NAME] [height N] color C [with ...]` */
export interface LaneDecl extends Node, Commented {
  readonly kind: 'lane';
  readonly name: string | null;
  readonly height: number | null;
  readonly color: string;
  readonly traffic: TrafficDecl | null;
}

/**
 * `actor frog uses frog at 76 in start color green controls joystick1`.
 *
 * It has an x and a lane, and no y. `velocity` parses so the checker can
 * refuse it on a crosser (E236) rather than the parser saying less.
 */
export interface CrosserDecl extends Node, Commented {
  readonly kind: 'crosser';
  readonly name: string;
  readonly shape: ActorShape;
  readonly x: number;
  readonly lane: string;
  readonly color: string;
  readonly controls: string | null;
  readonly velocity: Velocity | null;
}

export type LanesItem = LaneDecl | CrosserDecl;

export interface LanesDecl extends Node, Commented {
  readonly kind: 'lanes';
  readonly name: string;
  /** In the order written: lanes from the top down, and the crosser. */
  readonly items: readonly LanesItem[];
  /**
   * How many of the scene's bands were written before this block, so `p1 fmt`
   * puts it back where it was. The formatter runs before the checker, which is
   * what refuses a band below the lanes (E231).
   */
  readonly bandsAbove: number;
}

export interface SceneDecl extends Node, Commented {
  readonly kind: 'scene';
  readonly name: string;
  /** Empty when the scene has no `background` line, which the checker refuses. */
  readonly background: string;
  /** The comments of the `background` line, which has no node of its own. */
  readonly backgroundComments: Commented;
  readonly bands: readonly BandDecl[];
  /** Every `lanes` block, in the order written. More than one is E231. */
  readonly lanes: readonly LanesDecl[];
}
export interface EveryFrameDecl extends Node, Commented {
  readonly kind: 'everyFrame';
  readonly body: readonly Stmt[];
}
export interface WhenHitsDecl extends Node, Commented {
  readonly kind: 'whenHits';
  readonly a: string;
  readonly b: string;
  readonly body: readonly Stmt[];
}

/** The four sides of a band, as `when ... touches` names them. */
export type Edge = 'top' | 'bottom' | 'left' | 'right';

/**
 * `when puck touches field top or bottom:`
 *
 * An edge event: it fires once when the actor comes to rest on one of the
 * named edges of the band's movement bounds, and again only after it has left
 * them -- once per contact, like `hits`. Edges stay in the order written, so
 * the formatter can reproduce them.
 */
export interface WhenTouchesDecl extends Node, Commented {
  readonly kind: 'whenTouches';
  readonly actor: string;
  readonly band: string;
  readonly edges: readonly Edge[];
  readonly body: readonly Stmt[];
}

/** `when frog hops:`. Runs on each frame that a hop moves the crosser. */
export interface WhenHopsDecl extends Node, Commented {
  readonly kind: 'whenHops';
  readonly actor: string;
  readonly body: readonly Stmt[];
}

/**
 * `when frog reaches goal:`. Runs once, on the frame a hop takes the crosser
 * into that lane. Being put there by `returns` is not reaching it.
 */
export interface WhenReachesDecl extends Node, Commented {
  readonly kind: 'whenReaches';
  readonly actor: string;
  readonly lane: string;
  readonly body: readonly Stmt[];
}

/** `when frogs run out:`. Runs once, in the frame the last life goes. */
export interface WhenRunOutDecl extends Node, Commented {
  readonly kind: 'whenRunOut';
  /** The name the lives were declared with. */
  readonly lives: string;
  readonly body: readonly Stmt[];
}

export interface Program extends Node {
  readonly decls: readonly Decl[];
  /** Comments after the last declaration, which no node could otherwise carry. */
  readonly trailing: readonly string[];
}
