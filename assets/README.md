# assets

`logo.svg` is **no longer the emblem's source.** The mark now ships as contours
in [`js/mark.js`](../js/mark.js) — 8-fold symmetric by construction, normalised
to an outer radius of 1, and verified: symmetry residual 0.0008, centroid
(0, 0), covariance aspect 1.0000, petal tips exactly on the unit circle.

This file is kept as the record of where the mark came from: an auto-trace of a
photograph of the physical piece, 384 paths in 313 greys. It carries a real
projective distortion — one side of the mark 24% larger than the other, tips
42°–53° apart instead of 45° — because the camera was off-axis. Six corrections
were implemented and measured against it (uniform scale to isotropic second
moment, radial warp onto the tip circle, n-fold symmetry averaging along arc
length, and an iterated homography fit to the tips). None converged. The
geometry was not in the file to recover.

## Using real vector artwork instead

Export the mark on its own — no wordmark, no padding — save it here as
`logo.svg`, and set `EMBLEM.svg.prefer` to `'svg'` in `js/config.js`. It is
auto-centred and scaled to a radius of 1, so viewBox, units and position do not
matter.

Two requirements:

- **Filled paths, not strokes.** Outline any strokes before exporting
  (Illustrator: Object ▸ Path ▸ Outline Stroke · Figma: Outline Stroke). A
  stroked path encloses no area, so there is nothing to extrude — the console
  says so and the built-in contours are used instead.
- **Holes need `fill-rule="evenodd"`**, which is what every editor emits by
  default for counters and cut-outs.

`EMBLEM.svg.minAreaRatio` drops paths below that share of the largest one's
area, which is what removes a trace's shading confetti. Clean artwork is
unaffected — its parts are all large. Set it to 0 to keep every path.
