// Orientation-preserving similarity transforms of the plane, written as complex
// affine maps: z -> A*z + T with A = a + ib (scale+rotation) and T = tx + i*ty.
// Every frame-to-frame mapping in the app (flake-local -> world -> screen) is one
// of these, so they compose exactly and the Koch construction commutes with them.

export interface Sim {
  a: number;
  b: number;
  tx: number;
  ty: number;
}

export const IDENTITY: Sim = { a: 1, b: 0, tx: 0, ty: 0 };

export function applyX(m: Sim, x: number, y: number): number {
  return m.a * x - m.b * y + m.tx;
}

export function applyY(m: Sim, x: number, y: number): number {
  return m.b * x + m.a * y + m.ty;
}

/** m2 ∘ m1 (apply m1 first). */
export function compose(m2: Sim, m1: Sim): Sim {
  return {
    a: m2.a * m1.a - m2.b * m1.b,
    b: m2.a * m1.b + m2.b * m1.a,
    tx: m2.a * m1.tx - m2.b * m1.ty + m2.tx,
    ty: m2.b * m1.tx + m2.a * m1.ty + m2.ty,
  };
}

export function invert(m: Sim): Sim {
  const d = m.a * m.a + m.b * m.b;
  const ia = m.a / d;
  const ib = -m.b / d;
  return {
    a: ia,
    b: ib,
    tx: -(ia * m.tx - ib * m.ty),
    ty: -(ib * m.tx + ia * m.ty),
  };
}

export function scaleOf(m: Sim): number {
  return Math.hypot(m.a, m.b);
}

/** Map with local point (px,py) landing on screen point (sx,sy), at scale s and rotation th. */
export function pinned(s: number, th: number, px: number, py: number, sx: number, sy: number): Sim {
  const a = s * Math.cos(th);
  const b = s * Math.sin(th);
  return { a, b, tx: sx - (a * px - b * py), ty: sy - (b * px + a * py) };
}
