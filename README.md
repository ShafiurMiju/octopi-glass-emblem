# Dotted Wave ▸ Vortex ▸ Glass Emblem

A seamless looping WebGL piece on a clean white background:

1. **Dotted wave grid** — a drifting sine-wave particle field in soft light grey.
2. **Particle transition** — the dots funnel into a central vortex/spiral.
3. **3D glass emblem** — the logo as a bevelled acrylic plate, shaded with a
   physical material and spinning in its own plane like a wheel on a fixed hub.
   Built from the contours in `js/mark.js`.
4. **Dissolve** — the emblem breaks back into the flowing dots, and the cycle
   cuts back to frame one with no visible seam.

## Run it

ES modules need a real origin, so open it through a server rather than `file://`:

```bash
npx serve .          # or: python3 -m http.server 8000
```

Then visit <http://localhost:8000>.

Three.js r169 is pulled from a CDN via the import map in `index.html`. To vendor
it instead, drop the build into `vendor/` and repoint the two import-map entries.

## Controls

| Input | Action |
| --- | --- |
| `Space` | pause / resume |
| `D` | debug panel (phase, progress, particle count, DPR) |
| `R` | restart the cycle |
| pointer | damped camera parallax |
| `?t=9.4` | jump to a moment in the cycle (seconds) |
| `?still=1` | freeze there — handy for grabbing stills |
| `?debug=1` | open the debug panel on load |

## Files

```
index.html          markup + import map
css/styles.css      page chrome, HUD, loader
js/config.js        every tunable — timings, geometry, material, budgets
js/utils.js         easing, deterministic PRNG, frame-rate-independent damping
js/timeline.js      the cycle as a pure function of progress p ∈ [0,1)
js/environment.js   procedural studio IBL, lights, contact shadow
js/emblem.js        SVG import, parametric fallback, glass material, sampler
assets/logo.svg     ← drop the real logo here (see assets/README.md)
dev/mark-preview.html   2D check of the mark contours — no WebGL, instant
js/particles.js     the GPU particle system (wave, vortex and morph shaders)
js/main.js          renderer, resize, input, render loop
```

## How the loop stays seamless

Everything is a pure function of loop progress, and every term returns to its
starting value at `p = 1`:

- **Wave.** Temporal frequencies are integer harmonics of `2π/LOOP`. The
  horizontal drift advances a whole number of grid columns per cycle, so the
  lattice maps exactly onto itself. Nothing in the wave phase depends on a
  particle's *index* — only on its wrapped position — which is what makes that
  self-mapping invisible.
- **Vortex.** The morph interpolates *polar* coordinates instead of XYZ, which
  is what bends a straight A→B tween into a spiral. Radius funnels to a throat
  at mid-path, then blooms onto the emblem. The extra winding rides on a
  `sin(π·k)` envelope, so however many turns a dot takes it still lands exactly
  on its wave node at `k = 0` and its emblem node at `k = 1`.
- **Emblem.** Whole revolutions per cycle, so the wheel is back at its starting
  angle at `p = 1`. The spinner sits at the emblem's centre, making it pure
  rotation — the hub never drifts.
- **Departure order** flips for the outbound leg (`timeline.reverse`), switched
  during the hold where every dot is clamped at `morph = 1` and the change
  cannot be seen.

## The emblem geometry

### Spin

The mark turns like a wheel: in its own plane, about Z, always facing the
camera, hub fixed. `EMBLEM.spinTurns` is revolutions across the spin window and
**need not be a whole number** — 1.15 here. That is safe because the window
(`TIMELINE.spin`, 3.30 s → 12.63 s) sits entirely inside the stretch where the
mark is on screen: the angle resets while nothing is visible to show a jump.
A quintic ease carries it, so the wheel picks up, holds the clip's rate, and
sets down again.

`EMBLEM.tilt` leans the whole assembly back slightly so the slab reads as
solid rather than flat.

The mark ships as **contours**, in [js/mark.js](js/mark.js): an outer
silhouette of 480 points and one connected inner void of 760. They were traced
from the artwork, then 8-fold symmetrised — rotate and majority-vote, which
also repairs the cropped edge — and normalised so the outer radius is exactly 1.

Measured on the data: the outer contour is **8-fold symmetric to 0.0008**, its
centroid is (0, 0), its covariance **aspect is 1.0000**, and its petal tips sit
exactly on the unit circle. It is a true circle by construction, not by
correction.

That supersedes `assets/logo.svg`, which was an auto-trace of a *photograph* of
the physical piece — projectively distorted, one side 24% larger than the other,
tips 42°–53° apart instead of 45°. Six corrections were implemented and measured
against it and none converged; the geometry simply was not in the file. Real
vector artwork can still override the contours: drop it in and set
`EMBLEM.svg.prefer` to `'svg'`.

`EMBLEM.depth` and `EMBLEM.bevel` set the slab thickness and edge, and
`bevel.offset` being **negative** is what keeps the silhouette honest: `ExtrudeGeometry`'s bevel grows *outward* from the outline
by default, fattening every arm by `bevelSize` on each side and narrowing every
gap by the same amount. The negative offset puts the widest point of the bevel
back on the artwork's own edge.

`thickness` and `bevelRatio` set the plate depth and edge radius.

**If you have the original vector artwork, drop it in instead** — it is cleaner
than a trace at every zoom level, and `mode: 'auto'` detects it by path count
and switches the whole clean-up off by itself. No config change needed; the
debug panel shows `svg · vector` when it has. Requirements: filled paths, not
strokes (outline strokes before exporting — a stroked path has no fill area to
extrude), and `fill-rule="evenodd"` for holes. See
[assets/README.md](assets/README.md).

### Checking the mark

`dev/mark-preview.html` draws the contours in 2D canvas — no WebGL, so it is
instant — as a filled mark, as outlines against the unit circle, and with the
eight sector boundaries drawn over it:

```
/dev/mark-preview.html?px=340
```

The numbers behind it (symmetry residual, centroid, aspect) are recomputed by
the checks in the commit message for `js/mark.js`; the data is static, so they
only need rerunning if the contours change.

## Performance notes

- One `THREE.Points` draw call. All wave, vortex and morph maths runs in the
  vertex shader — the CPU only updates a handful of uniforms per frame.
- The ribbon is swept with frames pinned to world Z rather than Frenet frames,
  which would flip at every inflection of a planar curve.
- Particle targets come from a seeded area-weighted sampler over the emblem
  geometry, so the field is identical on every reload and works with any shape
  — parametric or imported.
- The glass is **not** a transmission material. Transmission costs a whole
  extra scene render per frame, and against a white page it mostly refracts
  white anyway — so the slab leans on an environment map, a clearcoat and a low
  opacity, plus a thin fresnel shell for the grey edge line real glass shows.
- Emblem targets for the dots are drawn by **scanline area sampling**: each row
  of the mark is intersected with every edge once, crossings are paired into
  spans, and a cumulative-length table makes each sample a binary search.
  Rejection sampling 33,000 dots against 1,240 edges would mean ~90M
  point-in-polygon tests before the first frame; this is a few hundred thousand,
  done once, and it is exactly uniform over area.
  (an extra scene render) runs once, not eight times.
- Particle budget scales with viewport area and pointer type — a 300 × 110
  lattice, 33,000 on a full desktop window. Most of them are faded by design:
  the shading only shows dots inside roughly x ±7 and z −9…0.4, so about a
  quarter read at full strength and the rest carry the halftone gradient. To
  thin the field, lower `WAVE.cols` and `WAVE.rows` together — dropping the
  count alone strips rows and turns the dots into stripes. `D` shows the live
  count. `#autoQuality` steps the device pixel ratio down (never below
  1×) if frame time slips.
- `prefers-reduced-motion` slows the cycle and disables parallax.
