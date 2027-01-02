/**
 * AST to canonical source.
 *
 * Driven by the tree rather than by the token stream it came from, which is what
 * makes the round-trip a real test of the parser: if the parser loses something,
 * the formatter cannot put it back.
 *
 * Comments are emitted from the nodes the parser attached them to: the lines above
 * a construct, and the one at the end of its first line, which goes back there two
 * spaces after the code. A formatter that deletes comments is not usable, and in
 * this project the comments carry the reasoning.
 *
 * KNOWN LIMIT: blank lines the author wrote are not preserved. The lexer drops
 * them, so nothing downstream can know one was there, and this formatter emits
 * its own spacing -- one blank line between top-level declarations, none inside
 * a block. A comment block therefore always sits flush against the declaration
 * it belongs to.
 *
 * That is a deliberate simplification, not an oversight. Preserving authored
 * blank lines means modelling them, which means deciding whether a comment
 * separated from a declaration by a blank line is a FILE header or a comment on
 * that declaration -- a real design question that the tank-arena subset does not
 * need answered. When a file wants a detached header block, that is the point to
 * answer it.
 */

import type {
  ActorDecl,
  ActorShape,
  BandDecl,
  BandItem,
  Commented,
  CrosserDecl,
  Decl,
  Expr,
  LaneDecl,
  LanesDecl,
  LanesItem,
  MoveAxes,
  Program,
  SoundDecl,
  SpriteDecl,
  Stmt,
} from './ast.ts';

const INDENT = '  ';

const ADVERBS: Readonly<Record<MoveAxes, string>> = {
  both: '',
  vertical: 'vertically ',
  horizontal: 'horizontally ',
};

function num(value: number, hex: boolean): string {
  return hex ? `$${value.toString(16).toUpperCase().padStart(2, '0')}` : `${value}`;
}

function expr(node: Expr): string {
  switch (node.kind) {
    case 'number':
      return num(node.value, node.hex);
    case 'name':
      return node.name;
    case 'member':
      return node.dotted ? `${node.target}.${node.member}` : `${node.target} ${node.member}`;
    case 'binary':
      return `${expr(node.left)} ${node.op} ${expr(node.right)}`;
    case 'negate':
      return `-${expr(node.operand)}`;
    case 'call':
      return `${node.callee}(${node.args.map(expr).join(', ')})`;
  }
}

function comments(leading: readonly string[], depth: number, out: string[]): void {
  for (const line of leading) out.push(`${INDENT.repeat(depth)}# ${line}`.trimEnd());
}

/** `text`, with the comment that ends its line. A bare `#` is '' here, and is kept. */
function beside(text: string, comment: string | undefined): string {
  return comment === undefined ? text : `${text}  # ${comment}`.trimEnd();
}

/** What `write` puts out for a construct, with its comments above and beside its first line. */
function commented(notes: Commented, depth: number, out: string[], write: () => void): void {
  comments(notes.leading, depth, out);
  const first = out.length;
  write();
  out[first] = beside(out[first] ?? '', notes.beside);
}

function statement(stmt: Stmt, depth: number, out: string[]): void {
  commented(stmt, depth, out, () => statementLines(stmt, depth, out));
}

function statementLines(stmt: Stmt, depth: number, out: string[]): void {
  const pad = INDENT.repeat(depth);
  switch (stmt.kind) {
    case 'move': {
      const adverb = ADVERBS[stmt.axes];
      // `traffic moves within road` has no source: each car moves by its own speed.
      const by =
        stmt.by.kind === 'velocity'
          ? 'by velocity '
          : stmt.by.kind === 'own'
            ? ''
            : `with ${stmt.by.control} speed ${expr(stmt.by.speed)} `;
      out.push(`${pad}${stmt.actor} moves ${adverb}${by}within ${stmt.within}`);
      return;
    }
    case 'hop':
      out.push(`${pad}${stmt.actor} hops with ${stmt.control} within ${stmt.within}`);
      return;
    case 'return':
      out.push(`${pad}${stmt.actor} returns to ${stmt.lane}`);
      return;
    case 'assign':
      out.push(`${pad}${expr(stmt.target)} = ${expr(stmt.value)}`);
      return;
    case 'addAssign':
      out.push(`${pad}${expr(stmt.target)} += ${expr(stmt.value)}`);
      return;
    case 'loseLife':
      out.push(`${pad}${expr(stmt.target)} -= ${expr(stmt.value)}`);
      return;
    case 'gameOver':
      out.push(`${pad}game over color ${stmt.color} until ${stmt.control} fires`);
      return;
    case 'play':
      out.push(`${pad}play ${stmt.sound}`);
      return;
    case 'if': {
      out.push(`${pad}if ${expr(stmt.condition)}:`);
      for (const inner of stmt.then) statement(inner, depth + 1, out);
      if (stmt.otherwise.length > 0) {
        out.push(`${pad}else:`);
        for (const inner of stmt.otherwise) statement(inner, depth + 1, out);
      }
      return;
    }
    // Until lane crossing's phase A this switch had no default, so a statement
    // kind it did not know was written as nothing, and `p1 fmt` deleted it.
    default:
      unreachable(stmt);
  }
}

function sprite(decl: SpriteDecl, out: string[]): void {
  out.push(`sprite ${decl.name} ${decl.width}x${decl.height}:`);
  decl.rows.forEach((byte, index) => {
    let row = '';
    for (let bit = 0; bit < decl.width; bit += 1) {
      row += (byte & (0x80 >> bit)) !== 0 ? 'X' : '.';
    }
    commented(decl.rowComments.get(index) ?? { leading: [] }, 1, out, () => {
      out.push(`${INDENT}${row}`);
    });
  });
}

function sound(decl: SoundDecl, out: string[]): void {
  const channel = decl.channel === null ? '' : ` channel ${decl.channel}`;
  out.push(`sound ${decl.name}${channel}:`);
  for (const line of decl.lines) {
    const to = line.toPitch === null ? '' : ` to ${line.toPitch}`;
    const fading = line.fading ? ' fading' : '';
    commented(line, 1, out, () => {
      out.push(
        `${INDENT}${line.kind} pitch ${line.pitch}${to} volume ${line.volume}${fading} for ${line.frames} frames`,
      );
    });
  }
}

function bandItem(item: BandItem, out: string[]): void {
  commented(item, 2, out, () => bandItemLines(item, out));
}

function bandItemLines(item: BandItem, out: string[]): void {
  const pad = INDENT.repeat(2);
  switch (item.kind) {
    case 'score':
      out.push(
        `${pad}score ${item.name} at (${item.x}, ${item.y}) digits ${item.digits} start ${item.start} color ${item.color}`,
      );
      return;
    case 'lives': {
      const icon = item.icon === null ? '' : ` icon ${item.icon}`;
      out.push(
        `${pad}lives ${item.name} at (${item.x}, ${item.y}) start ${item.start}${icon} color ${item.color}`,
      );
      return;
    }
    case 'playfield':
      out.push(
        `${pad}playfield ${item.shape} thickness ${item.thickness}, mode ${item.mode}, color ${item.color}`,
      );
      return;
    case 'actor':
      out.push(`${pad}${actor(item)}`);
      return;
    default:
      unreachable(item);
  }
}

/** Canonical attribute order: color, controls, velocity. */
function actor(item: ActorDecl): string {
  const shape =
    item.shape.kind === 'block'
      ? `is block ${item.shape.width}x${item.shape.height}`
      : `uses ${item.shape.sprite}`;
  const controls = item.controls === null ? '' : ` controls ${item.controls}`;
  const velocity =
    item.velocity === null ? '' : ` velocity (${item.velocity.vx}, ${item.velocity.vy})`;
  return `actor ${item.name} ${shape} at (${item.x}, ${item.y}) color ${item.color}${controls}${velocity}`;
}

/** The art of a crosser or of traffic: `uses frog` and `is block 8x8`, or `car` and `block 8x6`. */
function art(shape: ActorShape): string {
  return shape.kind === 'block' ? `block ${shape.width}x${shape.height}` : shape.sprite;
}

/** The design's order: `lane [NAME] [height N] color C[ with ART at X color C moving DIR speed N[ copies N SPACING]]`. */
function lane(item: LaneDecl): string {
  const name = item.name === null ? '' : ` ${item.name}`;
  const height = item.height === null ? '' : ` height ${item.height}`;
  const t = item.traffic;
  const traffic =
    t === null
      ? ''
      : ` with ${art(t.shape)} at ${t.x} color ${t.color} moving ${t.direction} speed ${t.speed}` +
        (t.copies === null ? '' : ` copies ${t.copies.count} ${t.copies.spacing}`);
  return `lane${name}${height} color ${item.color}${traffic}`;
}

/** `actor NAME uses ART at X in LANE color C[ controls J][ velocity (vx, vy)]` */
function crosser(item: CrosserDecl): string {
  const shape = item.shape.kind === 'block' ? `is ${art(item.shape)}` : `uses ${art(item.shape)}`;
  const controls = item.controls === null ? '' : ` controls ${item.controls}`;
  const velocity =
    item.velocity === null ? '' : ` velocity (${item.velocity.vx}, ${item.velocity.vy})`;
  return `actor ${item.name} ${shape} at ${item.x} in ${item.lane} color ${item.color}${controls}${velocity}`;
}

function lanes(decl: LanesDecl, out: string[]): void {
  commented(decl, 1, out, () => out.push(`${INDENT}lanes ${decl.name}:`));
  for (const item of decl.items) commented(item, 2, out, () => lanesItem(item, out));
}

function lanesItem(item: LanesItem, out: string[]): void {
  const pad = INDENT.repeat(2);
  switch (item.kind) {
    case 'lane':
      out.push(`${pad}${lane(item)}`);
      return;
    case 'crosser':
      out.push(`${pad}${crosser(item)}`);
      return;
    default:
      unreachable(item);
  }
}

function band(decl: BandDecl, out: string[]): void {
  const height = decl.height === null ? '' : ` height ${decl.height}`;
  commented(decl, 1, out, () => out.push(`${INDENT}band ${decl.name}${height}:`));
  for (const item of decl.items) bandItem(item, out);
}

function declaration(decl: Decl, out: string[]): void {
  commented(decl, 0, out, () => declarationLines(decl, out));
}

function declarationLines(decl: Decl, out: string[]): void {
  switch (decl.kind) {
    case 'game':
      out.push(`game "${decl.title}"`);
      return;
    case 'target':
      out.push(`target ${decl.system}`);
      return;
    case 'cartridge':
      out.push(`cartridge ${decl.size}`);
      return;
    case 'palette': {
      out.push(`palette ${decl.name}:`);
      for (const entry of decl.entries) {
        commented(entry, 1, out, () => {
          out.push(`${INDENT}${entry.name} = ${num(entry.value, entry.hex)}`);
        });
      }
      return;
    }
    case 'sprite':
      sprite(decl, out);
      return;
    case 'sound':
      sound(decl, out);
      return;
    case 'scene': {
      out.push(`scene ${decl.name}:`);
      if (decl.background !== '') {
        commented(decl.backgroundComments, 1, out, () => {
          out.push(`${INDENT}background ${decl.background}`);
        });
      }
      // Each lanes block goes back where it was written, between the bands, so
      // a band below the lanes stays below them for the checker to refuse.
      const lanesAfter = (count: number) =>
        decl.lanes.filter((block) => block.bandsAbove === count);
      for (const block of lanesAfter(0)) {
        out.push('');
        lanes(block, out);
      }
      decl.bands.forEach((b, index) => {
        out.push('');
        band(b, out);
        for (const block of lanesAfter(index + 1)) {
          out.push('');
          lanes(block, out);
        }
      });
      return;
    }
    case 'everyFrame': {
      out.push('every frame:');
      for (const stmt of decl.body) statement(stmt, 1, out);
      return;
    }
    case 'whenHits': {
      out.push(`when ${decl.a} hits ${decl.b}:`);
      for (const stmt of decl.body) statement(stmt, 1, out);
      return;
    }
    case 'whenTouches': {
      out.push(`when ${decl.actor} touches ${decl.band} ${decl.edges.join(' or ')}:`);
      for (const stmt of decl.body) statement(stmt, 1, out);
      return;
    }
    case 'whenHops': {
      out.push(`when ${decl.actor} hops:`);
      for (const stmt of decl.body) statement(stmt, 1, out);
      return;
    }
    case 'whenReaches': {
      out.push(`when ${decl.actor} reaches ${decl.lane}:`);
      for (const stmt of decl.body) statement(stmt, 1, out);
      return;
    }
    case 'whenRunOut': {
      out.push(`when ${decl.lives} run out:`);
      for (const stmt of decl.body) statement(stmt, 1, out);
      return;
    }
    default:
      unreachable(decl);
  }
}

/**
 * A declaration kind this file does not know is a compile error, not a
 * declaration silently left out of the output. `p1 fmt` rewrites the author's
 * file in place, so a dropped kind would delete their code.
 */
function unreachable(node: never): never {
  throw new Error(`the formatter has no case for ${JSON.stringify(node)}`);
}

/**
 * Blank lines between top-level declarations.
 *
 * The three header declarations form one run; everything else stands alone.
 * Grouping them is not cosmetic -- `game`, `target` and `cartridge` are one
 * statement of what is being built, and splitting them reads as three unrelated
 * facts.
 */
const HEADER_KINDS = new Set(['game', 'target', 'cartridge']);

export function format(program: Program): string {
  const out: string[] = [];

  program.decls.forEach((decl, index) => {
    const previous = program.decls[index - 1];
    if (previous) {
      const runsOn = HEADER_KINDS.has(previous.kind) && HEADER_KINDS.has(decl.kind);
      if (!runsOn) out.push('');
    }
    declaration(decl, out);
  });

  if (program.trailing.length > 0) {
    if (out.length > 0) out.push('');
    comments(program.trailing, 0, out);
  }

  return `${out.join('\n')}\n`;
}
