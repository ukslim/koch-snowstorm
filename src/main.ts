import './style.css';
import { setupControls } from './controls';
import { Director } from './director';
import { Renderer } from './render';

const canvas = document.createElement('canvas');
document.body.appendChild(canvas);
const ctx = canvas.getContext('2d', { alpha: false })!;

// ?speed=4 runs the clock faster (handy for checking a whole cycle quickly).
// ?dpr=3 overrides the device pixel ratio. By default it is capped at 2: on 3x
// phones the extra resolution is hard to see but costs 2.25x the pixels.
const params = new URLSearchParams(location.search);
const speed = Number(params.get('speed') ?? 1) || 1;
const dprOverride = Number(params.get('dpr')) || 0;
const pixelRatio = () => dprOverride || Math.min(2, window.devicePixelRatio || 1);

const renderer = new Renderer(ctx, pixelRatio());

function fit(): void {
  const dpr = pixelRatio();
  const W = Math.round(window.innerWidth * dpr);
  const H = Math.round(window.innerHeight * dpr);
  canvas.width = W;
  canvas.height = H;
  renderer.resize(W, H, dpr);
}
fit();

const director = new Director(renderer);
(window as unknown as { snow: Director }).snow = director;
setupControls(director, canvas);

let resizeTimer = 0;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(() => {
    fit();
    director.reset(); // the zoom plan is tied to the screen size, so start a fresh cycle
  }, 150);
});

let last = performance.now();
function tick(now: number): void {
  // Advance by the real elapsed time, so a slow frame is skipped over rather than
  // slowing the animation down. The cap only stops a huge jump after the tab has
  // been in the background (animation frames pause there).
  const dt = Math.min(0.25, (now - last) / 1000) * speed;
  last = now;
  director.frame(dt);
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);
