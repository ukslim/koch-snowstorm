// Generalised Koch snowflake geometry. A flake in local coordinates is centred on
// the origin with its three base vertices on the unit circle. Every edge A->B is
// replaced by A, P1, P2, P3, B: the middle `width` fraction P1..P3 is lifted into
// an isosceles bump with base angle `angle`, its apex P2 on the (dy, -dx) side,
// which is outward for the vertex order below. Classic Koch is 60° and 1/3.
// Rendering subdivides in *screen* space (a similarity map commutes with the
// construction), stopping at the pixel size and culling sub-curves whose
// bounding circle misses the viewport.

export const LOCAL_VERTS: ReadonlyArray<readonly [number, number]> = [0, 1, 2].map((i) => {
  const ang = -Math.PI / 2 + (i * 2 * Math.PI) / 3;
  return [Math.cos(ang), Math.sin(ang)] as const;
});

export interface Shape {
  angle: number; // bump base angle, radians
  width: number; // P1..P3 as a fraction of the segment
  r1: number; // A..P1 fraction = (1 - width) / 2
  h: number; // apex height / segment length = (width / 2) * tan(angle)
  rho: number; // the curve on a segment lies within rho * length of its midpoint
  dim: number; // similarity dimension
  extent: number; // furthest point of the flake from its centre (base vertices are at 1)
  transient?: boolean; // an in-between step of a morph: shown briefly, not worth caching big paths for
}

const DEG = Math.PI / 180;

export function makeShape(angleDeg: number, width: number): Shape {
  const angle = angleDeg * DEG;
  const r1 = (1 - width) / 2;
  const h = (width / 2) * Math.tan(angle);
  const r2 = width / (2 * Math.cos(angle)); // length of each bump side
  // Bounding radius: a fixed point of rho = max(1/2, max_i |c_i| + rho * l_i),
  // where c_i, l_i are the children's midpoints (relative to the parent's) and lengths.
  const kids: Array<[number, number]> = [
    [Math.hypot(0.5 - r1 / 2, 0), r1],
    [Math.hypot((r1 + 0.5) / 2 - 0.5, h / 2), r2],
  ];
  let rho = 0.5;
  for (let i = 0; i < 200; i++) rho = Math.max(0.5, ...kids.map(([c, l]) => c + rho * l));
  // Dimension D solves 2 r1^D + 2 r2^D = 1.
  let lo = 1;
  let hi = 2;
  for (let i = 0; i < 60; i++) {
    const mid = (lo + hi) / 2;
    if (2 * Math.pow(r1, mid) + 2 * Math.pow(r2, mid) > 1) lo = mid;
    else hi = mid;
  }
  const shape = { angle, width, r1, h, rho, dim: (lo + hi) / 2, extent: 1 };
  shape.extent = measureExtent(shape);
  return shape;
}

function measureExtent(s: Shape): number {
  let max = 1;
  const rec = (seg: Seg, depth: number): void => {
    max = Math.max(max, Math.hypot(seg[2], seg[3]));
    if (depth > 0) for (const c of children(seg, s)) rec(c, depth - 1);
  };
  for (const e of baseEdges()) rec(e, 5);
  return max * 1.01; // a little margin for the levels below the sample
}

export const CLASSIC = makeShape(60, 1 / 3);

/** The shape a fraction t of the way from a to b, for morphing. */
export function lerpShape(a: Shape, b: Shape, t: number): Shape {
  const deg = ((a.angle + (b.angle - a.angle) * t) * 180) / Math.PI;
  return { ...makeShape(deg, a.width + (b.width - a.width) * t), transient: true };
}

const MAX_DIM = 1.35; // vertex counts grow like (size/px)^dim: keep the frame budget sane
const MIN_DIM = 1.12; // flatter than this barely looks fractal

/** Random shape whose snowflake doesn't touch itself and whose detail stays affordable. */
export function randomShape(): Shape {
  for (let i = 0; i < 400; i++) {
    const s = makeShape(25 + Math.random() * 55, 0.15 + Math.random() * 0.45);
    if (isGood(s)) return s;
  }
  return CLASSIC;
}

function isGood(s: Shape): boolean {
  const r2 = s.width / (2 * Math.cos(s.angle));
  if (r2 >= 0.6 || s.r1 < 0.15 || s.dim > MAX_DIM || s.dim < MIN_DIM) return false;
  // Near each notch P1 the neighbouring sub-curves both bulge into the notch,
  // each within a cone of half-angle phi; they must leave the notch open, and
  // that gap is also where the zoom dives through to the next storm.
  const phi = envelopeAngle(s);
  if (2 * phi > Math.PI - s.angle - 15 * DEG) return false;
  return !selfIntersects(s);
}

/** Max angle, seen from A, of the curve on the unit segment A=(0,0) -> B=(1,0). */
function envelopeAngle(s: Shape): number {
  let max = 0;
  const rec = (seg: Seg, depth: number): void => {
    const [, , bx, by] = seg;
    if (bx > 1e-9) max = Math.max(max, Math.atan2(-by, bx));
    if (depth > 0) for (const c of children(seg, s)) rec(c, depth - 1);
  };
  rec([0, 0, 1, 0], 6);
  return max;
}

function selfIntersects(s: Shape): boolean {
  const pts: Array<[number, number]> = [];
  const rec = (seg: Seg, depth: number): void => {
    if (depth === 0) {
      pts.push([seg[2], seg[3]]);
      return;
    }
    for (const c of children(seg, s)) rec(c, depth - 1);
  };
  for (const e of baseEdges()) rec(e, 4);
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue; // neighbours across the wrap
      if (segmentsCross(pts[i], pts[(i + 1) % n], pts[j], pts[(j + 1) % n])) return true;
    }
  }
  return false;
}

type P = [number, number];
const EPS = 1e-12;
const cross = (a: P, b: P, c: P) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);

/** Proper crossing, or collinear overlap (sibling segments are often collinear but disjoint). */
function segmentsCross(a: P, b: P, c: P, d: P): boolean {
  const d1 = cross(a, b, c);
  const d2 = cross(a, b, d);
  const d3 = cross(c, d, a);
  const d4 = cross(c, d, b);
  if (Math.abs(d1) < EPS && Math.abs(d2) < EPS) {
    const ax = Math.abs(b[0] - a[0]) > Math.abs(b[1] - a[1]) ? 0 : 1;
    const [lo1, hi1] = [Math.min(a[ax], b[ax]), Math.max(a[ax], b[ax])];
    const [lo2, hi2] = [Math.min(c[ax], d[ax]), Math.max(c[ax], d[ax])];
    return Math.min(hi1, hi2) - Math.max(lo1, lo2) > 1e-9;
  }
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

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
let kR1 = CLASSIC.r1;
let kH = CLASSIC.h;
let kRho = CLASSIC.rho;

function seg(ax: number, ay: number, bx: number, by: number): void {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  if (len2 <= minLen2) {
    out.push(bx, by);
    return;
  }
  // The curve on AB lies within rho*|AB| of its midpoint, and so does the chord
  // (rho >= 1/2), so replacing an off-view sub-curve by its chord is invisible.
  const mx = (ax + bx) * 0.5;
  const my = (ay + by) * 0.5;
  const r = Math.sqrt(len2) * kRho;
  if (mx + r < vx0 || mx - r > vx1 || my + r < vy0 || my - r > vy1) {
    out.push(bx, by);
    return;
  }
  const p1x = ax + dx * kR1;
  const p1y = ay + dy * kR1;
  const p3x = bx - dx * kR1;
  const p3y = by - dy * kR1;
  const p2x = mx + dy * kH;
  const p2y = my - dx * kH;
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
  shape: Shape,
): void {
  out = buf;
  minLen2 = minSegment * minSegment;
  vx0 = view.x0;
  vy0 = view.y0;
  vx1 = view.x1;
  vy1 = view.y1;
  kR1 = shape.r1;
  kH = shape.h;
  kRho = shape.rho;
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
export function children(s: Seg, shape: Shape): Seg[] {
  const [ax, ay, bx, by] = s;
  const dx = bx - ax;
  const dy = by - ay;
  const { r1, h } = shape;
  const p1x = ax + dx * r1;
  const p1y = ay + dy * r1;
  const p3x = bx - dx * r1;
  const p3y = by - dy * r1;
  const p2x = (ax + bx) / 2 + dy * h;
  const p2y = (ay + by) / 2 - dx * h;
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

/** Distance from (qx,qy) to the limit snowflake (local coords), to within tol. */
export function distToFlake(qx: number, qy: number, tol: number, shape: Shape): number {
  let best = Infinity;
  const rec = (s: Seg): void => {
    const [ax, ay, bx, by] = s;
    const len = Math.hypot(bx - ax, by - ay);
    const lb = Math.hypot(qx - (ax + bx) / 2, qy - (ay + by) / 2) - shape.rho * len;
    if (lb >= best) return;
    best = Math.min(best, Math.hypot(qx - ax, qy - ay), Math.hypot(qx - bx, qy - by));
    if (len < tol) return;
    for (const c of children(s, shape)) rec(c);
  };
  for (const e of baseEdges()) rec(e);
  return best;
}
