import type { Shape } from './koch';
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
  shape: Shape;
  period: number; // near layer: index into Storm.periods (which torus this flake wraps on)
  u: number; // uniform random: decides when each of its tile copies appears in a zoom
}

const rand = (a: number, b: number) => a + Math.random() * (b - a);

// Depth is z = u^1.6 for uniform u. Flakes with z < Z_SPLIT form the persistent
// screen-space background layer; the rest form the zoomable near layer.
const Z_POW = 1.6;
const Z_SPLIT = 0.3;
const U_SPLIT = Math.pow(Z_SPLIT, 1 / Z_POW); // share of flakes in the far layer (~0.47)

export type Layer = 'far' | 'near';

// Near flakes are split between tori of these sizes (in screens). One is exactly
// the screen; the others are larger and incommensurate with it, so the field
// seen from far away during the zoom doesn't look like a repeating wallpaper.
const PERIODS: ReadonlyArray<readonly [number, number]> = [
  [1, 1],
  [1.3107, 1.1713],
  [1.6180, 1.4142],
];

/**
 * A storm of one layer.
 *
 * The *near* layer lives on tori: each flake wraps in both directions on one of
 * `periods` (a flake leaving one edge is also drawn entering the opposite one,
 * see `forEachCopy`), so each group tiles the plane seamlessly. That lets the
 * incoming storm be drawn as an infinite field (one repeating pattern per
 * period) while we zoom toward it.
 *
 * The *far* layer is ordinary snowfall: flakes fall off the bottom and respawn
 * at the top somewhere new.
 */
export class Storm {
  t = 0;
  flakes: Flake[] = [];
  readonly torus: boolean;
  /** Torus sizes in world px, for the near layer. */
  readonly periods: ReadonlyArray<readonly [number, number]>;
  /** Near flakes of each torus, sorted by `u`. */
  readonly byU: Flake[][] = [];
  /** How far (world px) a flake can reach from its tile: size, extent and drift. */
  readonly reach: number;
  private uMin: number;
  private uMax: number;
  /** Shape given to newly spawned flakes; existing flakes keep theirs. */
  shape: Shape;

  readonly W: number;
  readonly H: number;
  readonly dpr: number;

  constructor(W: number, H: number, dpr: number, layer: Layer, shape: Shape) {
    this.shape = shape;
    this.W = W;
    this.H = H;
    this.dpr = dpr;
    this.torus = layer === 'near';
    this.periods = this.torus ? PERIODS.map(([a, b]) => [a * W, b * H] as const) : [];
    [this.uMin, this.uMax] = layer === 'far' ? [0, U_SPLIT] : [U_SPLIT, 1];
    const cssArea = (W * H) / (dpr * dpr);
    const total = Math.min(220, Math.max(70, cssArea / 7000));
    const margin = 60 * dpr;
    if (this.torus) {
      // Same density as the far layer's spawn area, split evenly between the tori.
      const density = (total * (this.uMax - this.uMin)) / (1.16 * W * (H + 2 * margin));
      this.periods.forEach(([pw, ph], i) => {
        const n = Math.round((density * pw * ph) / this.periods.length);
        for (let j = 0; j < n; j++) {
          const f = this.spawn(rand(0, ph));
          f.x = rand(0, pw);
          f.period = i;
          this.flakes.push(f);
        }
      });
    } else {
      const count = Math.round(total * (this.uMax - this.uMin));
      for (let i = 0; i < count; i++) this.flakes.push(this.spawn(rand(-margin, H + margin)));
    }
    this.flakes.sort((p, q) => p.z - q.z);
    this.byU = this.periods.map((_, i) => this.flakes.filter((f) => f.period === i).sort((p, q) => p.u - q.u));
    this.reach = 60 * dpr * 1.5 + 40 * dpr;
  }

  private spawn(y: number): Flake {
    const d = this.dpr;
    const z = Math.pow(rand(this.uMin, this.uMax), Z_POW);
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
      shape: this.shape,
      period: 0,
      u: Math.random(),
    };
  }

  update(dt: number): void {
    this.t += dt;
    for (const f of this.flakes) {
      f.y += f.vy * dt;
      if (f.noWrap) continue;
      if (this.torus) {
        const ph = this.periods[f.period][1];
        if (f.y >= ph) f.y -= ph;
      } else if (f.y - f.size > this.H) {
        Object.assign(f, this.spawn(-f.size), { z: f.z, size: f.size, alpha: f.alpha, vy: f.vy });
      }
    }
  }

  /**
   * Call `draw` with the flake's local -> world map, plus a translated copy for
   * each torus edge it overlaps, so the storm is seamless when tiled.
   */
  forEachCopy(f: Flake, draw: (m: Sim) => void): void {
    const m = this.placement(f);
    draw(m);
    if (!this.torus || f.noWrap) return;
    const e = f.size * f.shape.extent;
    const [pw, ph] = this.periods[f.period];
    const ox = m.tx - e < 0 ? pw : m.tx + e > pw ? -pw : 0;
    const oy = m.ty - e < 0 ? ph : m.ty + e > ph ? -ph : 0;
    if (ox) draw({ ...m, tx: m.tx + ox });
    if (oy) draw({ ...m, ty: m.ty + oy });
    if (ox && oy) draw({ ...m, tx: m.tx + ox, ty: m.ty + oy });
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
    const onScreen = this.flakes.filter((f) => f.x > 0 && f.x < W && f.y > 0 && f.y < H);
    const pool = ok.length ? ok : [...onScreen].sort((p, q) => q.z - p.z).slice(0, 5);
    const hero = pool[Math.floor(Math.random() * pool.length)];
    hero.noWrap = true;
    return hero;
  }
}
