# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A browser animation of an endless fractal-snowstorm zoom: a storm of Koch snowflakes → camera locks onto one flake and zooms until it fills the screen → ~10 s zoom into fractal boundary detail → zoom into the empty space of a notch "between its arms", where a new storm is waiting → repeat forever. Vite + TypeScript, no framework, plain Canvas 2D, no runtime dependencies.

## Commands

- `npm run dev`: Vite dev server
- `npm run build`: `tsc` type check (strict-ish: `noUnusedLocals`, `erasableSyntaxOnly`, so no constructor parameter properties or enums), then the production build
- `npx tsc --noEmit`: type check only

Pushes to `master` deploy to GitHub Pages (https://john.hartnup.uk/koch-snowstorm/) through `.github/workflows/pages.yml`. `vite.config.ts` sets `base: './'` because the site is served from a subpath, so keep asset URLs relative.

There are no tests and no linter. Check behaviour visually in the browser (Chrome MCP):
- `?speed=N` speeds up the clock, e.g. `http://localhost:5173/?speed=6` to watch whole cycles quickly.
- `?dpr=N` overrides the pixel ratio (default `min(2, devicePixelRatio)`); `?dpr=3` simulates a phone when profiling.
- Profile by wrapping `snow.frame` (and `snow.r.flake`) with `performance.now()` and bucketing by `snow.phase`. To include the GPU raster cost of a draw, call `ctx.getImageData(0,0,1,1)` to force a flush.
- `window.snow` is the `Director`. Read `snow.phase`, `snow.phaseTime`, `snow.cycle`, `snow.zoom.T` to time screenshots to a particular moment in the cycle (e.g. await `snow.phase === 'zoom' && snow.phaseTime > snow.zoom.T - 3`).

## Architecture

**Shapes (`src/koch.ts`).** The flake is a generalised Koch curve: `Shape` holds the bump base `angle` and middle `width` (classic is 60° and ⅓), plus derived values:
- `r1` and `h`, the subdivision ratios.
- `rho`, the bounding radius of a segment's curve about its midpoint. Culling and `distToFlake` depend on it.
- `dim`, the fractal dimension. Vertex counts scale with it, so it's capped.
- `extent`, the furthest point of the flake from its centre. Sprite size, culling and hero framing depend on it.

`randomShape()` only returns shapes that pass `isGood`: no self-intersection at depth 4, notches left open by the endpoint envelope cones, and dimension within limits. Each `Storm` has a `shape` for flakes it spawns, and every `Flake` carries its own, so the background layer can hold mixed shapes as it turns over. New storms get `Director.nextShape()` at zoom start. Toggling random shapes calls `Director.setRandomShapes()`, which morphs what's on screen through `MORPH_STEPS` in-between shapes (`lerpShape`, marked `transient`). All their sprites are warmed before the morph starts, so it never stalls. The hero keeps its shape during `zoom`, because the dive target was computed for it, and `hold` waits for a morph to finish before starting the zoom.

**Similarity maps everywhere (`src/sim.ts`).** Every coordinate mapping is an orientation-preserving similarity `z → A·z + T` (complex form). There are three frames: flake-local (flake centred at the origin, base vertices on the unit circle), storm world (screen-sized device pixels), and screen. A flake is drawn by passing its single local→screen `Sim` to `Renderer.flake`.

**Rendering (`src/koch.ts`, `src/render.ts`).** Three paths, chosen per flake in `Renderer.flake`, all keyed by √2 size buckets (`bucket()`), always taking the next size up so nothing is shrunk by more than √2:
- Caches are per `Shape`, LRU-limited (`MAX_CACHED_SHAPES`), and filled in idle time by `Renderer.warm(shape)` when a shape is introduced.
- *Sprites:* non-hero flakes up to 512 device px are stamped from pre-rendered bitmaps with `setTransform` + `drawImage`. This is what makes the storms cheap.
- *Cached `Path2D`:* the hero while it's at most 0.6·min(W,H). It's the same unit flake every cycle, so the paths are shared across cycles and warmed in idle callbacks. Cached paths are drawn whole, so they must not be used once the flake is much bigger than the screen.
- *Live path:* everything else, mainly the deep zoom.

The live path works like this. The three base vertices are mapped to screen space first, then the Koch recursion runs *in screen space* (similarities commute with the construction). Recursion stops at 1 device pixel and replaces any sub-curve whose bounding circle (diameter = segment) misses the viewport with its chord. That is invisible because the chord lies inside the same circle, and it keeps vertex counts bounded at any zoom depth. When a flake is much larger than the screen, the polygon is clipped to the viewport in float64 (Sutherland–Hodgman) before reaching the canvas, because canvas paths are float32 internally. The bump direction `(dy, -dx)` is outward only because of the vertex order in `LOCAL_VERTS`.

**The cycle (`src/director.ts`).** A phase machine: `storm → approach → hold → zoom → (rebase) → storm`.
- `storm`: the camera is the identity (`cam === null`); storm world == screen.
- From `approach` onward, `cam` maps the *hero flake's local frame* to screen. Other storm flakes are drawn through `cam ∘ placement(hero)⁻¹`. The hero is marked `noWrap` so it can't teleport while followed.
- `zoom`: `chooseNotch` walks a random path a few levels down the Koch recursion, takes a point Q on the bisector of a notch just outside the curve, and computes Q's exact clearance from the whole flake (`distToFlake`, branch and bound). The final camera `camEnd` is chosen so the screen's half-diagonal is well inside that clearance. The next `Storm` lives in its own world frame and is drawn through `cam ∘ camEnd⁻¹`, which becomes exactly the identity at the end of the zoom. `rebase` then swaps it in with no visual jump.
- Because the hero's local frame is rebuilt every cycle, float64 precision never runs out. Don't accumulate camera state across cycles.
- Zoom speed in log-scale follows a trapezoidal velocity profile; rotation decays to 0 so `camEnd`'s angle is known in advance. Anything that changes the camera path during `zoom` must keep `camEnd` consistent with it, or the new storm will jump at the handoff.

**Storms (`src/storm.ts`).** Flakes are split by depth into two layers (`Z_SPLIT`):
- The *far* layer is one persistent `Director.background` storm. It's drawn in screen space in every phase and never zoomed (it's effectively at infinity), so it carries the snowfall through the approach, hold and zoom unchanged.
- The *near* layer is `Director.storm`, which the camera zooms. The incoming storm is near-only, so at the handoff, near + far is a normal full storm.

Each `Storm` has its own clock `t`. Flake depth `z` drives size, fall speed, drift and alpha (parallax).

The near layer lives on tori: each flake wraps in x and y on one of `PERIODS`. One period is exactly the screen; the others are larger and incommensurate with it. Near flakes must always be drawn through `Storm.forEachCopy`, which adds the wrap-around copies. The far layer is plain respawning snowfall.

During `zoom`, `Director.drawNextStorm` draws the incoming storm across the whole view: every visible tile copy (cell) of every torus, through `cam ∘ camEnd⁻¹`. Each (cell, flake) pair is shown once `frac(u + cellHash) < rho`. Here `rho = APPEAR_FULL · v(k) · k²`, which keeps the on-screen count rising smoothly from zero to the full storm and never above it, and the per-cell hash means neighbouring copies differ, so no lattice shows. Flakes in each torus are kept sorted by `u` (`Storm.byU`), so a cell's shown flakes are a contiguous range found by binary search. The incoming storm is drawn *before* the hero, so the hero occludes it. On arrival every pair is fully visible (`APPEAR_FULL > e^APPEAR_FADE`) and the map is the identity, so the handoff is seamless.

**Controls (`src/controls.ts`).** A DOM overlay. Clicks on the canvas toggle the panel, and key handling lives here too. It reads and writes `director.randomShapes` and shows `director.storm.shape`. The fullscreen button is hidden where the Fullscreen API is missing (iPhone), and a home-screen note is shown instead; `index.html` and `public/manifest.webmanifest` make the home-screen app run full screen.

Resizing the window (including entering or leaving fullscreen) calls `director.reset()` and starts a fresh cycle, because the zoom plan depends on screen size.
