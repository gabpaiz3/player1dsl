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
  type CrosserDecl,
  type Diagnostic,
  type Expr,
  type MemberRef,
  type MoveStmt,
  type NameRef,
  P1Error,
  type PaletteDecl,
  type PlayfieldDecl,
  type Program,
  type SceneDecl,
  type ScoreDecl,
  type Span,
  type SpriteDecl,
  type Stmt,
  type TrafficDecl,
  type WhenReachesDecl,
  type WhenTouchesDecl,
} from '@player1dsl/parser';
import { NTSC_VISIBLE_LINES } from '@player1dsl/runtime';
import type {
  ActorIr,
  ActorShape,
  AssignValue,
  BandIr,
  CrosserIr,
  GameIr,
  LaneIr,
  LanesIr,
  PlayfieldIr,
  RuleAction,
  ScoreIr,
  SpriteIr,
  TrafficIr,
  Variable,
  WhenHitsIr,
  WhenReachesIr,
  WhenTouchesIr,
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
  'beside a lanes block, a scene has at most one band, above the lanes, holding only scores';
/** What hops and returns are for, in E236's hints. */
const LANE_STATE_HINT =
  'the crosser moves only by `hops` and `returns`, and the cars only by `traffic moves within`';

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

class Checker {
  readonly diagnostics: Diagnostic[] = [];
  private lanes: LanesScope | null = null;

  private report(code: string, message: string, span: Span, hint?: string): void {
    this.diagnostics.push(hint ? { code, message, span, hint } : { code, message, span });
  }

  check(program: Program): GameIr {
    let title = '';
    let target: 'ntsc' = 'ntsc';
    const palette = new Map<string, number>();
    const sprites: SpriteIr[] = [];
    let scene: SceneDecl | null = null;
    const everyFrameStmts: Stmt[] = [];
    const whenHits: { decl: { a: string; b: string; span: Span }; body: readonly Stmt[] }[] = [];
    const whenTouches: WhenTouchesDecl[] = [];
    const whenReaches: WhenReachesDecl[] = [];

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
        case 'whenReaches':
          whenReaches.push(decl);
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

    const spriteNames = new Set(sprites.map((s) => s.name));
    const sceneIr = this.collectScene(scene, palette, spriteNames);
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
      scores: new Set(sceneIr.scores.map((s) => `${s.name}_score`)),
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
      actions: everyFrameStmts.flatMap((stmt) => this.lowerStmt(stmt, scope)),
    };

    const collisions: WhenHitsIr[] = whenHits.map(({ decl, body }) => {
      // A rule about the crosser or the traffic takes its own branch, before
      // the actor lookup: neither is an actor, and the pair never shares a
      // band, so E204 and E223 would both be wrong about it.
      if (!this.checkLaneHits(decl, scope)) {
        for (const name of [decl.a, decl.b]) {
          if (!scope.actors.has(name)) {
            this.report('E204', `no actor named "${name}"`, decl.span);
          }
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

    if (this.diagnostics.length > 0) throw new P1Error(this.diagnostics);
    return {
      title,
      target,
      cartridge: '4k',
      sprites,
      scene: sceneIr,
      everyFrame,
      collisions,
      touches,
      reaches,
      variables,
    };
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
      this.report('E204', `no actor named "${actor}"`, span);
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
    if (!actor) this.report('E204', `no actor named "${decl.actor}"`, decl.span);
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
    return { name: decl.name, width: decl.width, height: decl.height, rows: decl.rows };
  }

  private colour(name: string, palette: Map<string, number>, span: Span): number {
    const value = palette.get(name);
    if (value === undefined) {
      this.report('E201', `no colour named "${name}" in the palette`, span);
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
    spriteNames: Set<string>,
  ): GameIr['scene'] {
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
        else playfields.push(this.collectPlayfield(item, band.name, palette));
      }
    }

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
        const other = band.items.find((item) => item.kind !== 'score');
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
      span: decl.span,
    };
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
      variables.push({ name: `${score.name}_score`, type: 'byte', initial: score.start });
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
        if (!actor) {
          this.report('E204', `no actor named "${stmt.actor}"`, stmt.span);
        }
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
      case 'addAssign': {
        const name = this.variableName(stmt.target);
        if (this.writesLaneState(name, stmt.span, scope)) return [];
        if (!scope.variables.has(name)) {
          this.report('E208', `no state named "${name}"`, stmt.span);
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
        const target = scope.variables.get(name);
        if (!target) {
          this.report('E208', `no state named "${name}"`, stmt.span);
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
