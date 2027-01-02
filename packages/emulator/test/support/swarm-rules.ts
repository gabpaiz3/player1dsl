import { bottomOf, CANNON, NONE, ROWS, SHIP_LINE, START, type SwarmState } from './swarm.ts';

/**
 * The rules `swarm.asm` plays, written from the design and not from the ROM: what a game's state
 * is as each frame's picture begins. It is there so that the kernel is drawn from, and vertical
 * blank is measured with, rules that do what the design says.
 */

export interface Input {
  /** -1 left, 1 right. */
  readonly stick?: -1 | 0 | 1;
  readonly fire?: boolean;
}

const X_MIN = 8;
const X_MAX = 134;
const SPACE_LINES = 168;

export class SwarmRules {
  state: SwarmState = START;
  over = false;
  every = 16;
  private direction = 1;
  private marchCount = 0;
  private bombCount = 0;
  private random = 0xa5;
  private held = true;

  private living(): number {
    return this.columns().length;
  }

  /** The column of every living raider, row by row. */
  private columns(): number[] {
    return this.state.alive.flatMap((row) =>
      Array.from({ length: 6 }, (_, i) => i).filter((i) => (row & (1 << i)) !== 0),
    );
  }

  private set(change: Partial<SwarmState>): void {
    this.state = { ...this.state, ...change };
  }

  private shift(): void {
    const out = this.random & 0x80;
    this.random = (this.random << 1) & 0xff;
    if (out) this.random ^= 0x1d;
  }

  /** The rules before the picture. Returns what the picture is drawn from. */
  before({ stick = 0, fire = false }: Input): SwarmState {
    const pressed = fire && !this.held;
    this.held = fire;
    if (this.over) {
      if (pressed) {
        this.state = START;
        this.over = false;
        this.every = 16;
        this.random = 0xa5;
        this.newWave();
        this.held = true;
      }
      return this.state;
    }
    this.shift();

    // The march.
    this.marchCount += 1;
    const living = this.living();
    const halvings = living > 16 ? 0 : living > 8 ? 1 : living > 2 ? 2 : 3;
    let dropped = false;
    if (this.marchCount >= Math.max(1, this.every >> halvings)) {
      this.marchCount = 0;
      const xs = this.columns().map((i) => this.state.swarmX + 16 * i + 2 * this.direction);
      dropped = Math.min(...xs) < X_MIN || Math.max(...xs) > X_MAX;
      if (dropped) {
        this.direction = -this.direction;
        this.set({ swarmY: this.state.swarmY + 8 });
      } else this.set({ swarmX: this.state.swarmX + 2 * this.direction });
    }

    this.set({ shipX: Math.min(X_MAX, Math.max(X_MIN, this.state.shipX + stick)) });

    if (this.state.shotY !== NONE) {
      if (!dropped) this.set({ shotY: this.state.shotY < 4 ? NONE : this.state.shotY - 4 });
    } else if (pressed) {
      this.set({ shotX: this.state.shipX + 4, shotY: SHIP_LINE - 4 });
      this.shift();
    }

    const bottom = bottomOf(this.state);
    if (this.state.bombY === NONE) {
      this.bombCount += 1;
      if (this.bombCount >= 32) {
        this.bombCount = 0;
        const columns = this.columns();
        let column = this.random & 7;
        if (column >= 6) column -= 6;
        while (!columns.includes(column)) column = (column + 1) % 6;
        this.set({ bombX: this.state.swarmX + 16 * column + 4, bombY: bottom });
      }
    } else if (dropped && this.state.bombY < bottom) this.set({ bombY: bottom });
    else if (this.state.bombY + 2 + 4 > SPACE_LINES) this.set({ bombY: NONE });
    else this.set({ bombY: this.state.bombY + 2 });
    return this.state;
  }

  /** The rules after the picture. */
  after(): void {
    if (this.over) return;
    const { state } = this;
    const touches = (top: number, left: number, rows: readonly number[], y: number, x: number) =>
      y !== NONE &&
      rows.some((bits, i) => {
        if (top + i < y || top + i >= y + 4) return false;
        // The ball and a missile are drawn a pixel left of a player with the same x.
        return [x - 1, x].some((at) => at >= left && at < left + 8 && bits & (0x80 >> (at - left)));
      });
    const alive = [...state.alive] as [number, number, number, number];
    for (const [r, { rows }] of ROWS.entries()) {
      for (let i = 0; i < 6; i += 1) {
        if (((alive[r] ?? 0) & (1 << i)) === 0) continue;
        if (touches(state.swarmY + 14 * r, state.swarmX + 16 * i, rows, state.shotY, state.shotX)) {
          alive[r] = (alive[r] ?? 0) & ~(1 << i);
          this.set({ alive, shotY: NONE, score: (state.score + 1) % 100 });
        }
      }
    }
    if (touches(SHIP_LINE, state.shipX, CANNON, state.bombY, state.bombX)) {
      this.set({ lives: state.lives - 1, shipX: START.shipX, shotY: NONE, bombY: NONE });
      this.bombCount = 0;
    }
    if (this.living() === 0) {
      this.every = Math.max(8, this.every - 4);
      this.newWave();
    }
    if (SHIP_LINE - bottomOf(this.state) < 20 || this.state.lives === 0) this.over = true;
  }

  private newWave(): void {
    const { swarmX, swarmY, alive } = START;
    this.set({ swarmX, swarmY, alive, shotY: NONE, bombY: NONE });
    this.direction = 1;
    this.marchCount = 0;
    this.bombCount = 0;
  }
}
