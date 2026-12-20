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
 *   - `ir.ts`, for what each field means, the debounce flags included.
 *
 * A DISAGREEMENT WITH A ROM IS A FINDING. Settle it from those texts; never
 * edit this file until the two agree.
 *
 * INFERRED, not written anywhere: rules of one kind run in the order they are
 * declared, and each sees what the ones before it stored. Neither corpus game
 * can tell that from any other order.
 */

import type {
  ActorIr,
  AssignRule,
  Edge,
  GameIr,
  LedgerRow,
  MoveRule,
  RuleAction,
} from '@player1dsl/compiler';
import { type Rests, restsOf, topLine } from './geometry.ts';

/** What one joystick is doing. Opposite directions cannot be held at once. */
export interface Stick {
  readonly up: boolean;
  readonly down: boolean;
  readonly left: boolean;
  readonly right: boolean;
}

export type Direction = keyof Stick;

/** Both joysticks for one frame, by the names a `.p1` gives them. */
export interface Sticks {
  readonly joystick1: Stick;
  readonly joystick2: Stick;
}

export const IDLE: Stick = { up: false, down: false, left: false, right: false };

/** A one-digit score: adds wrap at ten (SPEC 7.1, and `digits` is always 1). */
const SCORE_MODULUS = 10;

function unsupported(action: never): never {
  throw new Error(`the playtester has no meaning for the action ${JSON.stringify(action)}`);
}

/** The variable an edge is an extreme of. */
export function coordinate(actor: string, edge: Edge): string {
  return `${actor}_${edge === 'left' || edge === 'right' ? 'x' : 'y'}`;
}

export class Interpreter {
  /** Every variable's value. An `int8` is held signed. */
  private readonly values = new Map<string, number>();
  private readonly rests = new Map<string, Rests>();
  /** What has happened so far, so a soak can prove it was not idle. */
  readonly events = new Map<string, number>();

  constructor(
    readonly game: GameIr,
    /** The ledger's rows: which scanlines each part of each band covers. */
    readonly rows: readonly LedgerRow[],
  ) {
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

  restsFor(actor: string): Rests {
    const known = this.rests.get(actor);
    if (known) return known;
    const rests = restsOf(this.game, this.rows, this.actor(actor));
    this.rests.set(actor, rests);
    return rests;
  }

  /** Vertical blank: the moves, then the edge events. The picture shows the result. */
  beforePicture(sticks: Sticks): void {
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
        case 'traffic':
        case 'hop':
        case 'return':
          throw new Error(`the playtester has no meaning yet for the lanes form "${action.kind}"`);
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
  }

  /**
   * Overscan: the collision rules, for the picture just drawn.
   *
   * SHARED INPUT. `overlap` comes from the EMULATOR's presence mask, not from
   * this interpreter: the playtester checks the RESPONSE to a collision, not
   * whether there was one. It is asked only about two actors of one band: a band
   * is a range of lines, so actors of different bands share none and never hit,
   * whatever else the same two TIA objects draw.
   */
  afterPicture(overlap: (a: string, b: string) => boolean): void {
    for (const rule of this.game.collisions) {
      const name = `${rule.a} hits ${rule.b}`;
      const together = this.actor(rule.a).band === this.actor(rule.b).band;
      this.oncePerContact(name, together && overlap(rule.a, rule.b), rule.debounce, rule.actions);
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
    for (const action of actions) {
      switch (action.kind) {
        case 'add':
          this.add(action.variable, action.amount);
          break;
        case 'assign':
          this.assign(action);
          break;
        case 'move':
          throw new Error('the playtester has no meaning for a move inside a "when" rule');
        case 'traffic':
        case 'hop':
        case 'return':
          throw new Error(`the playtester has no meaning yet for the lanes form "${action.kind}"`);
        default:
          unsupported(action);
      }
    }
    this.set(flag, 1);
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

  private note(event: string): void {
    this.events.set(event, (this.events.get(event) ?? 0) + 1);
  }
}
