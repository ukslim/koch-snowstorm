import { LOCAL_VERTS, PolyBuffer, clipToRect, emitSnowflake, type Rect } from './koch';
import { applyX, applyY, scaleOf, type Sim } from './sim';

const MIN_SEGMENT = 1; // device px: "down to the resolution of the display"

export class Renderer {
  W = 0;
  H = 0;
  private buf = new PolyBuffer();
  private view: Rect = { x0: 0, y0: 0, x1: 0, y1: 0 };
  private clip: Rect = { x0: 0, y0: 0, x1: 0, y1: 0 };
  private bg!: CanvasGradient;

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
  }

  background(): void {
    const { ctx } = this;
    ctx.globalAlpha = 1;
    ctx.fillStyle = this.bg;
    ctx.fillRect(0, 0, this.W, this.H);
  }

  /** Draw a flake given its local->screen map. */
  flake(m: Sim, alpha: number, hero = false): void {
    if (alpha <= 0.003) return;
    const r = scaleOf(m);
    const { ctx, W, H } = this;
    // Whole-flake cull on its circumcircle.
    if (m.tx + r < 0 || m.tx - r > W || m.ty + r < 0 || m.ty - r > H) return;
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

    const verts = LOCAL_VERTS.map(([x, y]) => [applyX(m, x, y), applyY(m, x, y)] as const);
    emitSnowflake(this.buf, verts, MIN_SEGMENT, this.view);
    const poly = r > 2 * Math.max(W, H) ? clipToRect(this.buf, this.clip) : this.buf;
    const d = poly.data;
    const n = poly.n;
    if (n < 6) return;

    ctx.beginPath();
    ctx.moveTo(d[0], d[1]);
    for (let i = 2; i < n; i += 2) ctx.lineTo(d[i], d[i + 1]);
    ctx.closePath();
    ctx.fillStyle = hero ? '#e9f2ff' : '#dfeaff';
    ctx.fill();
    if (hero || r > 12 * this.dpr) {
      ctx.lineJoin = 'round';
      ctx.lineWidth = hero ? 1.25 * this.dpr : 0.75 * this.dpr;
      ctx.strokeStyle = hero ? '#9cc3ff' : '#ffffff';
      ctx.stroke();
    }
  }
}
