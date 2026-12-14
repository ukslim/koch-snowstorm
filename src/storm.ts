import type { Sim } from './sim';

// A snowstorm lives in its own "world" frame, which is screen-sized (device
// pixels, y down) and coincides with the screen while the storm is on show.
// Each flake's local->world placement is a similarity built from its state.

export interface Flake {
  x: number; // drift centre
  y: number;
  z: number; // depth 0 (far) .. 1 (near): drives size, speed, brightness
  size: number; // circumradius in world px
  vy: number;
  amp: number; // horizontal drift amplitude
  freq: number;
  phase: number;
  spin: number; // rad/s
  rot0: number;
  alpha: number;
  noWrap: boolean; // set on the flake the camera is following
}

const rand = (a: number, b: number) => a + Math.random() * (b - a);

export class Storm {
  t = 0;
  flakes: Flake[] = [];
  private maxSize: number;
  private target: number; // steady-state flake count

  readonly W: number;
  readonly H: number;
  readonly dpr: number;

  /**
   * `halfExtent`, if given, fills a square of that half-size around the screen
   * centre instead of just the screen, at the same density. The incoming storm
   * uses this so it has no visible edge while it is still small; the surplus
   * drains away as flakes fall off the bottom.
   */
  constructor(W: number, H: number, dpr: number, halfExtent?: number) {
    this.W = W;
    this.H = H;
    this.dpr = dpr;
    const cssArea = (W * H) / (dpr * dpr);
    this.target = Math.round(Math.min(220, Math.max(70, cssArea / 7000)));
    this.maxSize = 60 * dpr;
    if (halfExtent === undefined) {
      for (let i = 0; i < this.target; i++) this.flakes.push(this.spawn(rand(-this.maxSize, H + this.maxSize)));
    } else {
      const density = this.target / (1.16 * W * (H + 2 * this.maxSize));
      const n = Math.round(density * 4 * halfExtent * halfExtent);
      for (let i = 0; i < n; i++) {
        const f = this.spawn(H / 2 + rand(-halfExtent, halfExtent));
        f.x = W / 2 + rand(-halfExtent, halfExtent);
        this.flakes.push(f);
      }
    }
    this.flakes.sort((p, q) => p.z - q.z);
  }

  private spawn(y: number): Flake {
    const d = this.dpr;
    const z = Math.pow(Math.random(), 1.6);
    return {
      x: rand(-0.08, 1.08) * this.W,
      y,
      z,
      size: d * (2.5 + 57 * Math.pow(z, 1.7)),
      vy: d * (14 + 85 * z) * rand(0.85, 1.15),
      amp: d * (5 + 32 * z) * rand(0.6, 1.2),
      freq: rand(0.35, 1.1),
      phase: rand(0, Math.PI * 2),
      spin: (Math.random() < 0.5 ? -1 : 1) * rand(0.04, 0.3),
      rot0: rand(0, Math.PI * 2),
      alpha: 0.3 + 0.7 * z,
      noWrap: false,
    };
  }

  update(dt: number): void {
    this.t += dt;
    const dead = new Set<Flake>();
    for (const f of this.flakes) {
      f.y += f.vy * dt;
      if (!f.noWrap && f.y - f.size > this.H) {
        if (this.flakes.length - dead.size > this.target) {
          dead.add(f);
          continue;
        }
        Object.assign(f, this.spawn(-f.size), { z: f.z, size: f.size, alpha: f.alpha, vy: f.vy });
        f.y = -f.size;
      }
    }
    if (dead.size) this.flakes = this.flakes.filter((f) => !dead.has(f));
  }

  worldX(f: Flake): number {
    return f.x + f.amp * Math.sin(f.freq * this.t + f.phase);
  }

  rotation(f: Flake): number {
    return f.rot0 + f.spin * this.t;
  }

  /** local -> world map for a flake at the current time. */
  placement(f: Flake): Sim {
    const th = this.rotation(f);
    return { a: f.size * Math.cos(th), b: f.size * Math.sin(th), tx: this.worldX(f), ty: f.y };
  }

  /** A big, well-placed flake for the camera to follow. */
  pickHero(): Flake {
    const { W, H } = this;
    const ok = this.flakes.filter(
      (f) => f.z > 0.55 && f.y > 0.12 * H && f.y < 0.55 * H && f.x > 0.15 * W && f.x < 0.85 * W,
    );
    const pool = ok.length ? ok : [...this.flakes].sort((p, q) => q.z - p.z).slice(0, 5);
    const hero = pool[Math.floor(Math.random() * pool.length)];
    hero.noWrap = true;
    return hero;
  }
}
