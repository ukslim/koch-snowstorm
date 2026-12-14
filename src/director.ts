import { CLASSIC, baseEdges, children, distToFlake, lerpShape, randomShape, type Seg, type Shape } from './koch';
import type { Renderer } from './render';
import { compose, invert, pinned, type Sim } from './sim';
import { Storm, type Flake } from './storm';

// The endless cycle, as a phase machine:
//
//   storm    camera is the identity: storm world == screen.
//   approach camera locks onto a hero flake (in its local frame) and zooms
//            until it fills the screen; the rest of the storm fades out.
//   hold     the hero spins gently, centred.
//   zoom     one long exponential zoom toward a point Q just outside the curve,
//            in a deep notch "between the arms". For ~10 s the view is fractal
//            boundary; then the boundary slides off-screen and only the empty
//            notch remains. A new storm has been placed there so that, at the
//            final camera, its world frame coincides exactly with the screen.
//   (rebase) the new storm becomes current, camera back to identity: repeat.
//
// While locked, `cam` maps hero-local coordinates to screen. Hero-local coords
// are rebuilt from scratch every cycle, so float64 precision never runs out.

type Phase = 'storm' | 'approach' | 'hold' | 'zoom';

const STORM_TIME = 7;
const APPROACH_TIME = 6.5;
const HOLD_TIME = 2;
const ZOOM_RATE = 0.62; // e-folds of scale per second at cruise
const ZOOM_RAMP_IN = 0.1;
const ZOOM_RAMP_OUT = 0.2;
const HERO_FILL = 0.44; // hero circumradius / min(W, H) after approach
const NOTCH_OFFSET = 0.22; // Q distance from notch vertex, in units of the notch's sub-segment
const END_CLEAR = 0.7;
const MORPH_TIME = 2.5;
const MORPH_STEPS = 24; // in-between shapes, each with pre-built sprites // final view half-diagonal / clearance of Q from the curve

const smoothstep = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};
const easeInOut = (u: number) => smoothstep(0, 1, u);

/** Position along [0,1] for a trapezoidal velocity profile (ramps a and b). */
function trapezoid(u: number, a: number, b: number): number {
  const v = 1 / (1 - (a + b) / 2);
  if (u <= 0) return 0;
  if (u >= 1) return 1;
  if (u < a) return (v * u * u) / (2 * a);
  if (u <= 1 - b) return v * (a / 2 + (u - a));
  return 1 - (v * (1 - u) * (1 - u)) / (2 * b);
}

interface ZoomPlan {
  qx: number;
  qy: number;
  sx0: number; // Q's screen position when the zoom starts
  sy0: number;
  s0: number;
  sEnd: number;
  th0: number;
  spin: number;
  T: number;
  camEnd: Sim;
  next: Storm;
}

export class Director {
  phase: Phase = 'storm';
  phaseTime = 0;
  cycle = 0;
  storm!: Storm; // near layer: zoomed with the camera
  background!: Storm; // far layer: screen space, never zoomed, runs through every phase
  hero: Flake | null = null;
  cam: Sim | null = null;
  zoom: ZoomPlan | null = null;
  /** When on, each new storm gets a random flake shape; otherwise classic Koch. */
  randomShapes = false;
  private morph: { steps: Shape[]; t: number; ready: boolean } | null = null;
  private approachS1 = 0;
  private holdTh0 = 0;

  private r: Renderer;

  constructor(r: Renderer) {
    this.r = r;
    this.reset();
  }

  reset(): void {
    const shape = this.nextShape();
    this.r.warm(shape);
    this.storm = new Storm(this.r.W, this.r.H, this.r.dpr, 'near', shape);
    this.background = new Storm(this.r.W, this.r.H, this.r.dpr, 'far', shape);
    this.phase = 'storm';
    this.phaseTime = 0;
    this.hero = null;
    this.cam = null;
    this.zoom = null;
    this.morph = null;
  }

  /**
   * Turn random shapes on or off, and morph what's on screen to a new random
   * shape (or back to classic) right away, rather than waiting for the next storm.
   */
  setRandomShapes(on: boolean): void {
    this.randomShapes = on;
    const from = this.zoom ? this.zoom.next.shape : this.storm.shape;
    const to = on ? randomShape() : CLASSIC;
    const steps = [from];
    for (let i = 1; i < MORPH_STEPS; i++) steps.push(lerpShape(from, to, i / MORPH_STEPS));
    steps.push(to);
    if (this.morph) for (const s of this.morph.steps) if (s.transient && s !== from) this.r.drop(s);
    const morph = { steps, t: 0, ready: false };
    this.morph = morph;
    // Build every step's sprites first so the morph itself never stalls.
    this.r.warm(steps.slice(1), { spritesOnly: true, done: () => (morph.ready = true) });
  }

  private stepMorph(dt: number): void {
    const m = this.morph;
    if (!m?.ready) return;
    m.t += dt;
    const u = Math.min(1, m.t / MORPH_TIME);
    const shape = m.steps[Math.round(easeInOut(u) * (m.steps.length - 1))];
    // Reshape whatever is on screen; spawns follow storm.shape. The hero keeps its
    // shape during the zoom (the dive target was computed for it), and fading
    // near flakes are left alone during the approach (they'd need big sprites).
    const setAll = (st: Storm) => {
      st.shape = shape;
      for (const f of st.flakes) f.shape = shape;
    };
    setAll(this.background);
    if (this.phase === 'storm') setAll(this.storm);
    else this.storm.shape = shape;
    if ((this.phase === 'approach' || this.phase === 'hold') && this.hero) this.hero.shape = shape;
    if (this.zoom) setAll(this.zoom.next);
    if (u >= 1) {
      for (const s of m.steps) if (s.transient) this.r.drop(s);
      this.r.warm(shape); // hero paths too, for the next approach
      this.morph = null;
    }
  }

  private nextShape(): Shape {
    return this.randomShapes ? randomShape() : CLASSIC;
  }

  private go(p: Phase): void {
    this.phase = p;
    this.phaseTime = 0;
  }

  frame(dt: number): void {
    this.phaseTime += dt;
    this.storm.update(dt);
    this.background.update(dt);
    this.zoom?.next.update(dt);
    this.stepMorph(dt);
    switch (this.phase) {
      case 'storm':
        if (this.phaseTime >= STORM_TIME) this.startApproach();
        break;
      case 'approach':
        if (this.phaseTime >= APPROACH_TIME) {
          this.holdTh0 = this.storm.rotation(this.hero!);
          this.go('hold');
        }
        break;
      case 'hold':
        if (this.phaseTime >= HOLD_TIME && !this.morph) this.startZoom(); // let a morph finish first
        break;
      case 'zoom':
        if (this.phaseTime >= this.zoom!.T) this.rebase();
        break;
    }
    this.updateCamera();
    this.draw();
  }

  private startApproach(): void {
    this.hero = this.storm.pickHero();
    this.approachS1 = (HERO_FILL * Math.min(this.r.W, this.r.H)) / this.hero.shape.extent;
    this.go('approach');
  }

  private startZoom(): void {
    const { W, H } = this.r;
    const cam = this.cam!;
    // Dive to a notch on a sub-segment of about classic depth 3..5 (log-uniform).
    const targetLen = Math.sqrt(3) / Math.pow(3, 3 + 2 * Math.random());
    const { qx, qy, clearance } = chooseNotch(this.hero!.shape, targetLen);
    const nextShape = this.nextShape();
    this.r.warm(nextShape); // in idle time, well before the new storm is big enough to see
    const s0 = Math.hypot(cam.a, cam.b);
    const halfDiag = Math.hypot(W, H) / 2;
    const sEnd = halfDiag / (END_CLEAR * clearance);
    const lnF = Math.log(sEnd / s0);
    const cruise = 1 / (1 - (ZOOM_RAMP_IN + ZOOM_RAMP_OUT) / 2);
    const T = (lnF * cruise) / ZOOM_RATE;
    const th0 = Math.atan2(cam.b, cam.a);
    const spin = this.hero!.spin;
    const thEnd = th0 + (spin * T) / 2;
    this.zoom = {
      qx,
      qy,
      sx0: cam.a * qx - cam.b * qy + cam.tx,
      sy0: cam.b * qx + cam.a * qy + cam.ty,
      s0,
      sEnd,
      th0,
      spin,
      T,
      camEnd: pinned(sEnd, thEnd, qx, qy, W / 2, H / 2),
      next: new Storm(W, H, this.r.dpr, 'near', nextShape, 1.25 * halfDiag),
    };
    this.go('zoom');
  }

  private rebase(): void {
    this.storm = this.zoom!.next;
    this.storm.settle();
    this.background.shape = this.storm.shape; // distant snow turns over to the new shape as it recycles
    this.zoom = null;
    this.hero = null;
    this.cam = null;
    this.cycle++;
    this.go('storm');
  }

  private updateCamera(): void {
    const { W, H } = this.r;
    const t = this.phaseTime;
    const hero = this.hero;
    switch (this.phase) {
      case 'storm':
        this.cam = null;
        return;
      case 'approach': {
        const u = easeInOut(t / APPROACH_TIME);
        const s0 = hero!.size;
        const s = s0 * Math.exp(Math.log(this.approachS1 / s0) * u);
        const wx = this.storm.worldX(hero!);
        const wy = hero!.y;
        this.cam = pinned(s, this.storm.rotation(hero!), 0, 0, wx + (W / 2 - wx) * u, wy + (H / 2 - wy) * u);
        return;
      }
      case 'hold':
        this.cam = pinned(this.approachS1, this.holdTh0 + hero!.spin * t, 0, 0, W / 2, H / 2);
        return;
      case 'zoom': {
        const z = this.zoom!;
        const u = Math.min(1, t / z.T);
        const s = z.s0 * Math.exp(Math.log(z.sEnd / z.s0) * trapezoid(u, ZOOM_RAMP_IN, ZOOM_RAMP_OUT));
        const th = z.th0 + z.spin * z.T * (u - (u * u) / 2); // spin decays to 0
        const c = easeInOut(Math.min(1, u / 0.55)); // bring Q to centre early
        this.cam = pinned(s, th, z.qx, z.qy, z.sx0 + (W / 2 - z.sx0) * c, z.sy0 + (H / 2 - z.sy0) * c);
        return;
      }
    }
  }

  private draw(): void {
    const r = this.r;
    r.background();
    // Distant snow is effectively at infinity: it doesn't grow as the camera
    // dives, so it keeps falling, unchanged, behind everything in every phase.
    for (const f of this.background.flakes) r.flake(this.background.placement(f), f.alpha, f.shape);
    const storm = this.storm;

    if (this.phase === 'storm') {
      for (const f of storm.flakes) r.flake(storm.placement(f), f.alpha, f.shape);
      return;
    }

    const cam = this.cam!;
    const hero = this.hero!;
    if (this.phase === 'approach') {
      // world -> screen while locked = cam ∘ placement(hero)^-1
      const u = this.phaseTime / APPROACH_TIME;
      const worldToScreen = compose(cam, invert(storm.placement(hero)));
      const fade = 1 - smoothstep(0, 0.75, u);
      for (const f of storm.flakes) {
        if (f === hero) continue;
        r.flake(compose(worldToScreen, storm.placement(f)), f.alpha * fade, f.shape);
      }
    }

    let heroAlpha = 1;
    if (this.phase === 'approach') heroAlpha = hero.alpha + (1 - hero.alpha) * easeInOut(this.phaseTime / APPROACH_TIME);
    r.flake(cam, heroAlpha, hero.shape, true);

    if (this.phase === 'zoom') this.drawNextStorm();
  }

  /** The next storm, seen through cam ∘ camEnd^-1 (== identity at the end of the zoom). */
  private drawNextStorm(): void {
    const z = this.zoom!;
    const r = this.r;
    const m = compose(this.cam!, invert(z.camEnd));
    const k = Math.hypot(m.a, m.b); // < 1 until arrival
    const appear = smoothstep(Math.log(1 / 80), Math.log(1 / 5), Math.log(k));
    if (appear <= 0) return;
    const cx = r.W / 2;
    const cy = r.H / 2;
    // Soft circular edge so the incoming storm doesn't show as a rectangle.
    const halfDiag = Math.hypot(r.W, r.H) / 2;
    const radius = 1.2 * halfDiag; // inside the 1.25 * halfDiag field
    for (const f of z.next.flakes) {
      const p = z.next.placement(f);
      const d = Math.hypot(p.tx - cx, p.ty - cy) / radius;
      const mask = 1 - smoothstep(0.84, 1, d); // full strength out to the corners
      r.flake(compose(m, p), f.alpha * appear * mask, f.shape);
    }
  }
}

/**
 * Walk a random path down the recursion until the segment is at most
 * `targetLen` long, and return a point Q on the bisector of a notch there (just
 * outside the curve), with its exact clearance from the whole flake. Best of a
 * few tries.
 */
function chooseNotch(shape: Shape, targetLen: number): { qx: number; qy: number; clearance: number } {
  let best = { qx: 0, qy: 0, clearance: -1, score: -1 };
  for (let attempt = 0; attempt < 16; attempt++) {
    let s: Seg = baseEdges()[Math.floor(Math.random() * 3)];
    while (Math.hypot(s[2] - s[0], s[3] - s[1]) > targetLen) s = children(s, shape)[Math.floor(Math.random() * 4)];
    const [ax, ay, bx, by] = s;
    const len = Math.hypot(bx - ax, by - ay);
    const kids = children(s, shape);
    // Notch at P1 (between A->P1 and P1->P2) or at P3 (between P2->P3 and P3->B).
    const atP1 = Math.random() < 0.5;
    const [nx, ny] = atP1 ? [kids[0][2], kids[0][3]] : [kids[2][2], kids[2][3]];
    const [ox, oy] = atP1 ? [ax, ay] : [bx, by];
    const [px, py] = [kids[1][2], kids[1][3]]; // P2, the bump's peak
    const l1 = Math.hypot(ox - nx, oy - ny);
    const l2 = Math.hypot(px - nx, py - ny);
    const u1x = (ox - nx) / l1;
    const u1y = (oy - ny) / l1;
    const u2x = (px - nx) / l2;
    const u2y = (py - ny) / l2;
    const bl = Math.hypot(u1x + u2x, u1y + u2y);
    const off = NOTCH_OFFSET * Math.min(l1, l2);
    const qx = nx + ((u1x + u2x) / bl) * off;
    const qy = ny + ((u1y + u2y) / bl) * off;
    const clearance = distToFlake(qx, qy, len * 1e-3, shape);
    const score = clearance / len;
    if (score > best.score) best = { qx, qy, clearance, score };
    if (score > 0.035) break;
  }
  return best;
}
