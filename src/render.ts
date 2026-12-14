import { LOCAL_VERTS, PolyBuffer, clipToRect, emitSnowflake, type Rect, type Shape } from './koch';
import { applyX, applyY, scaleOf, type Sim } from './sim';

// Subdivision stops at this segment length (device px). The live path uses a
// slightly coarser limit: the bumps it omits are < 0.45 px tall, and it roughly
// halves the vertex count of the full-screen hero. Sprites are drawn once, so
// they go all the way down to 1 px.
const SPRITE_MIN_SEGMENT = 1;
const PATH_MIN_SEGMENT = 1.5;

// Small flakes are stamped from pre-rendered sprites instead of re-tracing their
// outline every frame. Sprite radii are spaced by sqrt(2) and we always use the
// next size up, so a sprite is never shrunk by more than sqrt(2) and its detail
// still reaches the pixel. Anything bigger (and the hero) is drawn as a path.
// All caches are per flake shape (see ShapeCache).
const SPRITE_R0 = 2;
const SPRITE_STEP = Math.SQRT2;
const SPRITE_COUNT = 17; // largest radius = 2 * sqrt2^16 = 512 device px
const FLAKE_FILL = '#dfeaff';
const FLAKE_EDGE = '#ffffff';

// Next sqrt(2) step at or above radius r: never shrink a cached shape by more than sqrt(2).
const bucket = (r: number) => Math.max(0, Math.ceil(Math.log(r / SPRITE_R0) / Math.log(SPRITE_STEP) - 1e-9));
const bucketRadius = (k: number) => SPRITE_R0 * Math.pow(SPRITE_STEP, k);

const HERO_FILL = '#e9f2ff';
const HERO_EDGE = '#9cc3ff';

interface Sprite {
  canvas: HTMLCanvasElement;
  r: number; // flake circumradius in sprite px
  c: number; // centre offset
}

const idle: (cb: (deadline?: IdleDeadline) => void) => void =
  'requestIdleCallback' in window ? (cb) => requestIdleCallback(cb, { timeout: 300 }) : (cb) => setTimeout(cb, 16);

/** Everything cached for one flake shape. */
class ShapeCache {
  sprites: Array<Sprite | undefined> = [];
  // The hero's outline as vector paths in its own frame, centred on the origin,
  // one per size bucket; used whenever the hero is not much bigger than the screen.
  heroPaths = new Map<number, Path2D>();
}

const MAX_CACHED_SHAPES = 40; // a morph's in-between steps, plus the current and next storms

export class Renderer {
  W = 0;
  H = 0;
  private buf = new PolyBuffer();
  private view: Rect = { x0: 0, y0: 0, x1: 0, y1: 0 };
  private clip: Rect = { x0: 0, y0: 0, x1: 0, y1: 0 };
  private bg!: CanvasGradient;
  private caches = new Map<Shape, ShapeCache>(); // insertion order = recency

  readonly ctx: CanvasRenderingContext2D;
  dpr: number;

  constructor(ctx: CanvasRenderingContext2D, dpr: number) {
    this.ctx = ctx;
    this.dpr = dpr;
  }

  resize(W: number, H: number, dpr: number): void {
    this.W = W;
    this.H = H;
    this.dpr = dpr;
    const m = 2; // cull margin so strokes at the edge are complete
    this.view = { x0: -m, y0: -m, x1: W + m, y1: H + m };
    this.clip = { x0: -8, y0: -8, x1: W + 8, y1: H + 8 };
    const g = this.ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, '#060b1d');
    g.addColorStop(0.6, '#0f1d3d');
    g.addColorStop(1, '#1b2d55');
    this.bg = g;
    this.caches.clear(); // sizes and stroke widths depend on W, H and dpr
  }



  private cache(shape: Shape): ShapeCache {
    let c = this.caches.get(shape);
    if (c) {
      this.caches.delete(shape); // refresh recency
    } else {
      c = new ShapeCache();
      if (this.caches.size >= MAX_CACHED_SHAPES) this.caches.delete(this.caches.keys().next().value!);
    }
    this.caches.set(shape, c);
    return c;
  }

  /**
   * Cached paths are drawn whole, so they only pay off while the flake roughly
   * fits on screen (the hold size is 0.44 * min(W, H)). Bigger than this, the
   * live path wins because it culls everything off-screen.
   */
  private heroPathMaxRadius(): number {
    return 0.6 * Math.min(this.W, this.H);
  }

  private heroPath(shape: Shape, k: number): Path2D {
    const cache = this.cache(shape);
    let path = cache.heroPaths.get(k);
    if (!path) {
      const r = bucketRadius(k);
      const verts = LOCAL_VERTS.map(([x, y]) => [r * x, r * y] as const);
      emitSnowflake(this.buf, verts, PATH_MIN_SEGMENT, { x0: -2 * r, y0: -2 * r, x1: 2 * r, y1: 2 * r }, shape);
      path = new Path2D();
      const d = this.buf.data;
      path.moveTo(d[0], d[1]);
      for (let i = 2; i < this.buf.n; i += 2) path.lineTo(d[i], d[i + 1]);
      path.closePath();
      cache.heroPaths.set(k, path);
    }
    return path;
  }

  private sprite(shape: Shape, k: number): Sprite {
    const cache = this.cache(shape);
    let sp = cache.sprites[k];
    if (!sp) {
      const r = bucketRadius(k);
      const c = Math.ceil(r * shape.extent + 2 + this.dpr);
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 2 * c;
      const sctx = canvas.getContext('2d')!;
      const verts = LOCAL_VERTS.map(([x, y]) => [c + r * x, c + r * y] as const);
      emitSnowflake(this.buf, verts, SPRITE_MIN_SEGMENT, { x0: -1, y0: -1, x1: 2 * c + 1, y1: 2 * c + 1 }, shape);
      this.tracePath(sctx, this.buf);
      sctx.fillStyle = FLAKE_FILL;
      sctx.fill();
      if (r > 12 * this.dpr) {
        sctx.lineJoin = 'round';
        sctx.lineWidth = 0.75 * this.dpr;
        sctx.strokeStyle = FLAKE_EDGE;
        sctx.stroke();
      }
      sp = { canvas, r, c };
      cache.sprites[k] = sp;
    }
    return sp;
  }

  /**
   * Build shapes' storm sprites (and, unless `spritesOnly`, hero paths) in idle
   * time, smallest first, a few milliseconds per callback, so introducing a
   * shape never stalls a frame. `done` runs once everything is built.
   */
  warm(shapes: Shape | Shape[], opts: { spritesOnly?: boolean; done?: () => void } = {}): void {
    const list = Array.isArray(shapes) ? shapes : [shapes];
    const jobs: Array<() => void> = [];
    for (const shape of list) {
      for (let k = 0; k <= bucket(60 * this.dpr); k++) jobs.push(() => this.sprite(shape, k));
      if (!opts.spritesOnly) {
        for (let k = bucket(8 * this.dpr); k <= bucket(this.heroPathMaxRadius()); k++) jobs.push(() => this.heroPath(shape, k));
      }
    }
    const { W, H, dpr } = this;
    const step = (deadline?: IdleDeadline) => {
      if (W !== this.W || H !== this.H || dpr !== this.dpr) return; // resized: caches were dropped
      const until = performance.now() + Math.max(4, deadline?.timeRemaining() ?? 0);
      do jobs.shift()?.();
      while (jobs.length && performance.now() < until);
      if (jobs.length) idle(step);
      else opts.done?.();
    };
    idle(step);
  }

  /** Forget a shape's caches (e.g. a finished morph's in-between steps). */
  drop(shape: Shape): void {
    this.caches.delete(shape);
  }

  private tracePath(ctx: CanvasRenderingContext2D, poly: PolyBuffer): void {
    const d = poly.data;
    const n = poly.n;
    ctx.beginPath();
    ctx.moveTo(d[0], d[1]);
    for (let i = 2; i < n; i += 2) ctx.lineTo(d[i], d[i + 1]);
    ctx.closePath();
  }

  background(): void {
    const { ctx } = this;
    ctx.globalAlpha = 1;
    ctx.fillStyle = this.bg;
    ctx.fillRect(0, 0, this.W, this.H);
  }

  /** Draw a flake given its local->screen map. */
  flake(m: Sim, alpha: number, shape: Shape, hero = false): void {
    if (alpha <= 0.003) return;
    const r = scaleOf(m);
    const { ctx, W, H } = this;
    // Whole-flake cull on its circumcircle.
    const e = r * shape.extent;
    if (m.tx + e < 0 || m.tx - e > W || m.ty + e < 0 || m.ty - e > H) return;
    if (r < 0.15) return;

    ctx.globalAlpha = alpha;
    if (r < 1.2) {
      // Sub-pixel flake: a dot with matching coverage.
      const s = Math.max(1, 2 * r);
      ctx.globalAlpha = alpha * Math.min(1, r * 1.3);
      ctx.fillStyle = '#eef5ff';
      ctx.fillRect(m.tx - s / 2, m.ty - s / 2, s, s);
      return;
    }

    if (hero && !shape.transient && r <= this.heroPathMaxRadius()) {
      const k = bucket(r);
      const path = this.heroPath(shape, k);
      const inv = 1 / bucketRadius(k);
      ctx.setTransform(m.a * inv, m.b * inv, -m.b * inv, m.a * inv, m.tx, m.ty);
      ctx.fillStyle = HERO_FILL;
      ctx.fill(path);
      ctx.lineJoin = 'bevel';
      ctx.lineWidth = (1.25 * this.dpr) / (r * inv); // in path units, so it is 1.25 css px on screen
      ctx.strokeStyle = HERO_EDGE;
      ctx.stroke(path);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      return;
    }

    if (!hero) {
      const k = bucket(r);
      if (k < SPRITE_COUNT) {
        const sp = this.sprite(shape, k);
        const inv = 1 / sp.r;
        ctx.setTransform(m.a * inv, m.b * inv, -m.b * inv, m.a * inv, m.tx, m.ty);
        ctx.drawImage(sp.canvas, -sp.c, -sp.c);
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        return;
      }
    }

    const verts = LOCAL_VERTS.map(([x, y]) => [applyX(m, x, y), applyY(m, x, y)] as const);
    emitSnowflake(this.buf, verts, PATH_MIN_SEGMENT, this.view, shape);
    const poly = r > 2 * Math.max(W, H) ? clipToRect(this.buf, this.clip) : this.buf;
    if (poly.n < 6) return;

    this.tracePath(ctx, poly);
    ctx.fillStyle = hero ? HERO_FILL : FLAKE_FILL;
    ctx.fill();
    if (hero || r > 12 * this.dpr) {
      ctx.lineJoin = 'bevel'; // round joins on thousands of tiny segments are costly
      ctx.lineWidth = hero ? 1.25 * this.dpr : 0.75 * this.dpr;
      ctx.strokeStyle = hero ? HERO_EDGE : FLAKE_EDGE;
      ctx.stroke();
    }
  }
}
