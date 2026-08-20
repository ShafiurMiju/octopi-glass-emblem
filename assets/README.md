# assets

`logo.svg` is the emblem's source — the geometry and the particle field are
both built from it. Replace this file and reload; nothing else needs changing.

## Dropping in the real artwork

Export the mark on its own (no wordmark, no padding) and save it here as
`logo.svg`. The loader counts paths to tell hand-drawn artwork from an
auto-trace, and applies the trace clean-up only to the latter — so a real
vector file is used exactly as authored. Press `D` in the page to confirm:
the debug panel shows `svg · vector` and the outline's measured aspect.

Two requirements:

- **Filled paths, not strokes.** Outline strokes before exporting
  (Illustrator: Object ▸ Path ▸ Outline Stroke · Figma: Outline Stroke).
  A stroked path encloses no area, so there is nothing to extrude — the
  console will say so and fall back to the parametric hook.
- **Holes need `fill-rule="evenodd"`**, which is what every editor emits by
  default for counters and cut-outs.

Artwork is auto-centred and scaled to a radius of 1, so the viewBox, units and
position do not matter. Depth and edge bevel come from `EMBLEM.svg` in
`js/config.js`.

## What the current file is, and why it is corrected

This one was auto-traced from a photograph of the physical piece — 384 paths in
313 shades of grey. Perspective and lens distortion are baked into it, so the
mark measures **11% taller than wide**. `EMBLEM.svg` compensates:

| Setting | Does |
| --- | --- |
| `mode: 'auto'` | trace vs vector, by path count (`tracePathCount`) |
| `minAreaRatio` | drops the trace's shading paths, keeping the real silhouette |
| `circularise` | fits the outline's ellipse and scales it back to a circle |
| `symmetry` | exact n-fold symmetry — **off**, it cuts corners on this trace |
| `simplify` / `smooth` | decimate and even out a jagged outline — off |

None of this recovers geometry the photograph never captured. Real vector
artwork beats it at every zoom level, and switches all of it off automatically.

Delete this file and the emblem falls back to the parametric hook in
`EMBLEM.hook` — a close approximation, but not the real mark.
