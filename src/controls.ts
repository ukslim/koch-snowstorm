import type { Director } from './director';

// The control panel: tap/click anywhere on the animation (or press Space or C)
// to toggle it. Keys: F fullscreen, R random shapes, Esc closes the panel.

type FsDocument = Document & {
  webkitFullscreenEnabled?: boolean;
  webkitFullscreenElement?: Element | null;
  webkitExitFullscreen?: () => Promise<void> | void;
};
type FsElement = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void };

const doc = document as FsDocument;
const root = document.documentElement as FsElement;

const fullscreenSupported = () => Boolean(doc.fullscreenEnabled ?? doc.webkitFullscreenEnabled);
const isFullscreen = () => Boolean(doc.fullscreenElement ?? doc.webkitFullscreenElement);

function toggleFullscreen(): void {
  if (!fullscreenSupported()) return;
  if (isFullscreen()) void (doc.exitFullscreen?.() ?? doc.webkitExitFullscreen?.());
  else void (root.requestFullscreen?.() ?? root.webkitRequestFullscreen?.());
}

// iPhone Safari has no Fullscreen API for pages; a home-screen web app runs full screen.
const isIPhone = /iPhone|iPod/.test(navigator.userAgent);
const isStandalone =
  (navigator as Navigator & { standalone?: boolean }).standalone === true ||
  matchMedia('(display-mode: standalone), (display-mode: fullscreen)').matches;

const hasKeyboard = matchMedia('(hover: hover) and (pointer: fine)').matches;

export function setupControls(director: Director, canvas: HTMLCanvasElement): void {
  const panel = document.createElement('div');
  panel.className = 'panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Controls');
  panel.innerHTML = `
    <h1>Koch Snowstorm</h1>
    <button type="button" class="row" data-action="fullscreen">
      <span class="label">Fullscreen</span><kbd>F</kbd>
    </button>
    <p class="note ios-note">For full screen on iPhone: Share, then Add to Home Screen.</p>
    <button type="button" class="row" role="switch" aria-checked="false" data-action="random">
      <span class="label">Random shapes</span><span class="switch" aria-hidden="true"></span><kbd>R</kbd>
    </button>
    <p class="note shape"></p>
    <p class="note keys">Space or C shows and hides this panel. Esc closes it.</p>
  `;
  document.body.appendChild(panel);

  const hint = document.createElement('div');
  hint.className = 'hint';
  hint.textContent = hasKeyboard ? 'Click or press Space for controls' : 'Tap for controls';
  document.body.appendChild(hint);
  setTimeout(() => hint.classList.add('gone'), 4000);

  const fsButton = panel.querySelector<HTMLButtonElement>('[data-action="fullscreen"]')!;
  const fsLabel = fsButton.querySelector('.label')!;
  const randomButton = panel.querySelector<HTMLButtonElement>('[data-action="random"]')!;
  const shapeNote = panel.querySelector<HTMLElement>('.shape')!;
  fsButton.hidden = !fullscreenSupported();
  panel.querySelector<HTMLElement>('.ios-note')!.hidden = !(isIPhone && !isStandalone && !fullscreenSupported());
  panel.querySelector<HTMLElement>('.keys')!.hidden = !hasKeyboard;
  panel.querySelectorAll('kbd').forEach((k) => (k.hidden = !hasKeyboard));

  const render = () => {
    fsLabel.textContent = isFullscreen() ? 'Exit fullscreen' : 'Fullscreen';
    randomButton.setAttribute('aria-checked', String(director.randomShapes));
    const s = director.storm.shape;
    const deg = (s.angle * 180) / Math.PI;
    shapeNote.textContent =
      `This storm: angle ${deg.toFixed(1)}°, width ${s.width.toFixed(3)}.` +
      (director.randomShapes ? ' Each new storm gets a new shape too.' : '');
  };

  let open = false;
  let refresh = 0;
  const setOpen = (v: boolean) => {
    open = v;
    hint.classList.add('gone');
    panel.classList.toggle('open', v);
    clearInterval(refresh);
    if (v) {
      render();
      refresh = window.setInterval(render, 500); // the storm (and its shape) changes under us
    } else if (panel.contains(document.activeElement)) {
      (document.activeElement as HTMLElement).blur();
    }
  };
  const toggleRandom = () => {
    director.setRandomShapes(!director.randomShapes);
    render();
  };

  canvas.addEventListener('click', () => setOpen(!open));
  fsButton.addEventListener('click', toggleFullscreen);
  randomButton.addEventListener('click', toggleRandom);
  document.addEventListener('fullscreenchange', render);
  document.addEventListener('webkitfullscreenchange', render);

  window.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) return;
    const onControl = e.target instanceof HTMLButtonElement;
    switch (e.key) {
      case ' ':
        if (onControl) return; // let Space press the focused button
        e.preventDefault();
        setOpen(!open);
        break;
      case 'c':
      case 'C':
        setOpen(!open);
        break;
      case 'Escape':
        setOpen(false);
        break;
      case 'f':
      case 'F':
        toggleFullscreen();
        break;
      case 'r':
      case 'R':
        toggleRandom();
        break;
    }
  });
}
