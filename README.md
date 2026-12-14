# Koch Snowstorm

An endless zoom through a storm of [Koch snowflakes](https://en.wikipedia.org/wiki/Koch_snowflake), in the browser.

**Live:** https://john.hartnup.uk/koch-snowstorm/

## What you'll see

1. **A snowstorm.** Koch snowflakes at many sizes drift down and sway from side to side. Nearer (bigger) flakes fall faster and look brighter. Distant snow keeps falling in the background through every phase below.
2. **One flake.** The camera picks a flake and follows it down, zooming in until it fills the screen. The rest of the storm fades away.
3. **The detail.** For about ten seconds the zoom keeps going into the flake's edge, which shows new detail at every scale.
4. **Another storm.** A few specks of distant snow appear in the gaps around the flake, then more and more. The zoom drifts into the empty space in one of the edge's notches, the snow thickens into a full storm, and the whole cycle starts again, forever.

Every flake is drawn down to the resolution of your display, however far the camera has zoomed.

## Controls

Tap or click anywhere to show or hide the control panel. With a keyboard:

| Key | Action |
|---|---|
| Space or C | Show or hide the panel |
| Esc | Close the panel |
| F | Toggle fullscreen |
| R | Toggle random shapes |

- **Fullscreen** isn't available to web pages on iPhone. Instead, add the page to your home screen (Share, then Add to Home Screen); launched from there, it runs full screen.
- **Random shapes:** each snowflake edge is built by lifting the middle part of every segment into a triangular bump. Classic Koch uses a 60° bump on the middle third. Toggling the switch morphs the snowflakes on screen to a random shape (or back to classic) over a couple of seconds. While it's on, each new storm also gets its own bump angle and width. Shapes are checked so the flake never touches itself, the notches stay open for the zoom to dive through, and the detail stays affordable to draw.

## Running it

Requires Node.js (CI uses Node 24).

```sh
npm install
npm run dev       # dev server
npm run build     # type check and production build into dist/
npm run preview   # serve the production build
```

Add `?speed=N` to the URL to run the clock N times faster, e.g. `http://localhost:5173/?speed=6`. Pixel density is capped at 2× by default; add `?dpr=3` to force full density on a 3× screen.

## How it works

It's plain TypeScript and Canvas 2D, with no framework and no runtime dependencies.

- **Fast enough for phones.** Small flakes are stamped from pre-rendered bitmaps, at sizes √2 apart, so their detail still reaches the pixel. The followed flake is cached as a vector path while it fits on screen. Only the deep zoom traces the curve live.
- **Rendering to the pixel.** Each flake's three corners are placed on screen. The Koch construction then runs in screen space until each segment is one device pixel long. A sub-curve that falls entirely off-screen is replaced by a straight line, so the work stays bounded at any zoom depth.
- **Precision.** Deep in the zoom, coordinates are measured from the flake being followed, and that reference is rebuilt every cycle. Very large outlines are cut down to the screen (in double precision) before they're drawn. Together these mean the zoom never runs out of floating-point precision.
- **The handoff.** The target point is placed just outside the curve, in a notch a few levels down the fractal. Its exact distance from the curve is calculated, and the zoom stops once the whole screen fits inside that clear space. The next storm is placed so that, at that moment, it lines up exactly with the screen, so it takes over with no visible jump.
- **An endless storm.** Nearer snow wraps around a loop. One third of the flakes wrap at exactly the screen size, the rest on two larger loops whose sizes don't line up with it. Each loop tiles the plane seamlessly. While zooming in, the next storm is drawn across the whole view, with every tile copy showing its own random subset of flakes. That share grows as the camera closes in, so the snow thickens gradually from a few specks to the full storm. It shows through every gap in the big flake, as if the whole background were a storm all along.

The source is in `src/`. `director.ts` holds the cycle and camera, `koch.ts` the geometry, `storm.ts` the snowfall, `render.ts` the drawing and `sim.ts` the coordinate maps.

## Deployment

Every push to `master` is built and published to GitHub Pages by `.github/workflows/pages.yml`.

## License

Released into the public domain under [the Unlicense](UNLICENSE).
