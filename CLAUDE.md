# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A browser animation of an endless fractal-snowstorm zoom: a storm of Koch snowflakes → camera locks onto one flake and zooms until it fills the screen → ~10 s zoom into fractal boundary detail → zoom into the empty space of a notch "between its arms", where a new storm is waiting → repeat forever. Vite + TypeScript, no framework, plain Canvas 2D, no runtime dependencies.

## Commands

- `npm run dev`: Vite dev server
- `npm run build`: `tsc` type check (strict-ish: `noUnusedLocals`, `erasableSyntaxOnly`, so no constructor parameter properties or enums), then the production build
- `npx tsc --noEmit`: type check only

Pushes to `master` deploy to GitHub Pages (https://ukslim.github.io/koch-snowstorm/) through `.github/workflows/pages.yml`. `vite.config.ts` sets `base: './'` because the site is served from a subpath, so keep asset URLs relative.

There are no tests and no linter. Check behaviour visually in the browser (Chrome MCP):
- `?speed=N` speeds up the clock, e.g. `http://localhost:5173/?speed=6` to watch whole cycles quickly.
- `window.snow` is the `Director`. Read `snow.phase`, `snow.phaseTime`, `snow.cycle`, `snow.zoom.T` to time screenshots to a particular moment in the cycle (e.g. await `snow.phase === 'zoom' && snow.phaseTime > snow.zoom.T - 3`).

## Architecture

**Similarity maps everywhere (`src/sim.ts`).** Every coordinate mapping is an orientation-preserving similarity `z → A·z + T` (complex form). There are three frames: flake-local (flake centred at the origin, base vertices on the unit circle), storm world (screen-sized device pixels), and screen. A flake is drawn by passing its single local→screen `Sim` to `Renderer.flake`.

**Rendering (`src/koch.ts`, `src/render.ts`).** The three base vertices are mapped to screen space first, then the Koch recursion runs *in screen space* (similarities commute with the construction). Recursion stops at 1 device pixel and replaces any sub-curve whose bounding circle (diameter = segment) misses the viewport with its chord. That is invisible because the chord lies inside the same circle, and it keeps vertex counts bounded at any zoom depth. When a flake is much larger than the screen, the polygon is clipped to the viewport in float64 (Sutherland–Hodgman) before reaching the canvas, because canvas paths are float32 internally. The bump direction `(dy, -dx)` is outward only because of the vertex order in `LOCAL_VERTS`.

**The cycle (`src/director.ts`).** A phase machine: `storm → approach → hold → zoom → (rebase) → storm`.
- `storm`: the camera is the identity (`cam === null`); storm world == screen.
- From `approach` onward, `cam` maps the *hero flake's local frame* to screen. Other storm flakes are drawn through `cam ∘ placement(hero)⁻¹`. The hero is marked `noWrap` so it can't teleport while followed.
- `zoom`: `chooseNotch` walks a random path a few levels down the Koch recursion, takes a point Q on the bisector of a notch just outside the curve, and computes Q's exact clearance from the whole flake (`distToFlake`, branch and bound). The final camera `camEnd` is chosen so the screen's half-diagonal is well inside that clearance. The next `Storm` lives in its own world frame and is drawn through `cam ∘ camEnd⁻¹`, which becomes exactly the identity at the end of the zoom. `rebase` then swaps it in with no visual jump.
- Because the hero's local frame is rebuilt every cycle, float64 precision never runs out. Don't accumulate camera state across cycles.
- Zoom speed in log-scale follows a trapezoidal velocity profile; rotation decays to 0 so `camEnd`'s angle is known in advance. Anything that changes the camera path during `zoom` must keep `camEnd` consistent with it, or the new storm will jump at the handoff.

**Storms (`src/storm.ts`).** Each `Storm` has its own clock `t`. Flake depth `z` drives size, fall speed, drift and alpha (parallax). The incoming storm is created with a larger square `halfExtent` field so it shows as a soft-edged disc, not a rectangle, while it is still small. The surplus flakes are dropped as they fall off the bottom until the count returns to `target`.

Resizing the window calls `director.reset()` and starts a fresh cycle, because the zoom plan depends on screen size.
