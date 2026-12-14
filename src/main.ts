import './style.css';
import { Director } from './director';
import { Renderer } from './render';

const canvas = document.createElement('canvas');
document.body.appendChild(canvas);
const ctx = canvas.getContext('2d', { alpha: false })!;

// ?speed=4 runs the clock faster (handy for checking a whole cycle quickly).
const params = new URLSearchParams(location.search);
const speed = Number(params.get('speed') ?? 1) || 1;

const renderer = new Renderer(ctx, window.devicePixelRatio || 1);

function fit(): void {
  const dpr = window.devicePixelRatio || 1;
  const W = Math.round(window.innerWidth * dpr);
  const H = Math.round(window.innerHeight * dpr);
  canvas.width = W;
  canvas.height = H;
  renderer.resize(W, H, dpr);
}
fit();

const director = new Director(renderer);
(window as unknown as { snow: Director }).snow = director;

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
  const dt = Math.min(0.05, (now - last) / 1000) * speed;
  last = now;
  director.frame(dt);
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);
