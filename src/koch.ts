// Koch snowflake geometry. A flake in local coordinates is centred on the origin
// with its three base vertices on the unit circle. Every edge A->B is replaced by
// A, P1, P2, P3, B with the bump P2 on the (dy, -dx) side, which is outward for
// the vertex order below. Rendering subdivides in *screen* space (a similarity map
// commutes with the construction), stopping at the pixel size and culling
// sub-curves whose bounding circle misses the viewport.

const KH = Math.sqrt(3) / 6; // bump height / segment length

export const LOCAL_VERTS: ReadonlyArray<readonly [number, number]> = [0, 1, 2].map((i) => {
  const ang = -Math.PI / 2 + (i * 2 * Math.PI) / 3;
  return [Math.cos(ang), Math.sin(ang)] as const;
});

export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export class PolyBuffer {
  data = new Float64Array(16384);
  n = 0; // floats used (2 per vertex)

  reset(): void {
    this.n = 0;
  }

  push(x: number, y: number): void {
    if (this.n + 2 > this.data.length) {
      const d = new Float64Array(this.data.length * 2);
      d.set(this.data);
      this.data = d;
    }
    this.data[this.n++] = x;
    this.data[this.n++] = y;
  }
}

// Module-level state for the hot recursive emitter (avoids closures per call).
let out: PolyBuffer;
let minLen2 = 1;
let vx0 = 0;
let vy0 = 0;
let vx1 = 0;
let vy1 = 0;

function seg(ax: number, ay: number, bx: number, by: number): void {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  if (len2 <= minLen2) {
    out.push(bx, by);
    return;
  }
  // The Koch curve on AB lies inside the circle on AB as diameter, and so does
  // the chord, so replacing an off-view sub-curve by its chord is invisible.
  const mx = (ax + bx) * 0.5;
  const my = (ay + by) * 0.5;
  const r = Math.sqrt(len2) * 0.5;
  if (mx + r < vx0 || mx - r > vx1 || my + r < vy0 || my - r > vy1) {
    out.push(bx, by);
    return;
  }
  const p1x = ax + dx / 3;
  const p1y = ay + dy / 3;
  const p3x = ax + (2 * dx) / 3;
  const p3y = ay + (2 * dy) / 3;
  const p2x = mx + dy * KH;
  const p2y = my - dx * KH;
  seg(ax, ay, p1x, p1y);
  seg(p1x, p1y, p2x, p2y);
  seg(p2x, p2y, p3x, p3y);
  seg(p3x, p3y, bx, by);
}

/** Emit the closed outline of a flake whose base vertices are already in screen space. */
export function emitSnowflake(
  buf: PolyBuffer,
  verts: ReadonlyArray<readonly [number, number]>,
  minSegment: number,
  view: Rect,
): void {
  out = buf;
  minLen2 = minSegment * minSegment;
  vx0 = view.x0;
  vy0 = view.y0;
  vx1 = view.x1;
  vy1 = view.y1;
  buf.reset();
  buf.push(verts[0][0], verts[0][1]);
  for (let i = 0; i < 3; i++) {
    const a = verts[i];
    const b = verts[(i + 1) % 3];
    seg(a[0], a[1], b[0], b[1]);
  }
}

function clipEdge(inp: PolyBuffer, o: PolyBuffer, axis: 0 | 1, bound: number, keepGreater: boolean): void {
  o.reset();
  const d = inp.data;
  const n = inp.n;
  if (n < 6) return;
  const inside = (v: number) => (keepGreater ? v >= bound : v <= bound);
  let px = d[n - 2];
  let py = d[n - 1];
  let pIn = inside(axis === 0 ? px : py);
  for (let i = 0; i < n; i += 2) {
    const cx = d[i];
    const cy = d[i + 1];
    const cIn = inside(axis === 0 ? cx : cy);
    if (cIn !== pIn) {
      const t = axis === 0 ? (bound - px) / (cx - px) : (bound - py) / (cy - py);
      o.push(px + (cx - px) * t, py + (cy - py) * t);
    }
    if (cIn) o.push(cx, cy);
    px = cx;
    py = cy;
    pIn = cIn;
  }
}

const tmpA = new PolyBuffer();
const tmpB = new PolyBuffer();

/**
 * Sutherland–Hodgman clip of a closed polygon to a rectangle, in float64.
 * Needed when zoomed deep: far-off vertices can have huge coordinates, which
 * canvas paths (float32 internally) would otherwise mangle.
 */
export function clipToRect(buf: PolyBuffer, r: Rect): PolyBuffer {
  clipEdge(buf, tmpA, 0, r.x0, true);
  clipEdge(tmpA, tmpB, 0, r.x1, false);
  clipEdge(tmpB, tmpA, 1, r.y0, true);
  clipEdge(tmpA, tmpB, 1, r.y1, false);
  return tmpB;
}

// ---------------------------------------------------------------------------
// Local-space queries used to pick zoom targets.

export type Seg = [number, number, number, number];

/** The four children of segment AB, in curve order. */
export function children(s: Seg): Seg[] {
  const [ax, ay, bx, by] = s;
  const dx = bx - ax;
  const dy = by - ay;
  const p1x = ax + dx / 3;
  const p1y = ay + dy / 3;
  const p3x = ax + (2 * dx) / 3;
  const p3y = ay + (2 * dy) / 3;
  const p2x = (ax + bx) / 2 + dy * KH;
  const p2y = (ay + by) / 2 - dx * KH;
  return [
    [ax, ay, p1x, p1y],
    [p1x, p1y, p2x, p2y],
    [p2x, p2y, p3x, p3y],
    [p3x, p3y, bx, by],
  ];
}

export function baseEdges(): Seg[] {
  return [0, 1, 2].map((i) => {
    const a = LOCAL_VERTS[i];
    const b = LOCAL_VERTS[(i + 1) % 3];
    return [a[0], a[1], b[0], b[1]];
  });
}

/** Distance from (qx,qy) to the limit Koch snowflake (local coords), to within tol. */
export function distToFlake(qx: number, qy: number, tol: number): number {
  let best = Infinity;
  const rec = (s: Seg): void => {
    const [ax, ay, bx, by] = s;
    const len = Math.hypot(bx - ax, by - ay);
    const lb = Math.hypot(qx - (ax + bx) / 2, qy - (ay + by) / 2) - len / 2;
    if (lb >= best) return;
    best = Math.min(best, Math.hypot(qx - ax, qy - ay), Math.hypot(qx - bx, qy - by));
    if (len < tol) return;
    for (const c of children(s)) rec(c);
  };
  for (const e of baseEdges()) rec(e);
  return best;
}
