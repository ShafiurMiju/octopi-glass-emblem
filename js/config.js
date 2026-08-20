/**
 * config.js — every tunable in one place.
 * Nothing here touches three.js, so it is safe to import anywhere.
 */

export const TAU = Math.PI * 2;

/** Full cycle length in seconds. Everything below is phase-locked to it. */
export const LOOP = 16;

/**
 * Timeline, as fractions of LOOP.
 *
 * These are the reference clip's cue points measured frame-by-frame (dark-pixel
 * count, blob count, largest-blob size over 480 frames) and divided by 16 s:
 *
 *   gather   0.93 s ▸ 3.30 s     dots leave the wave and build the mark
 *   reveal   3.30 s ▸ 3.75 s     dots hand over to solid glass
 *   conceal 12.63 s ▸ 13.10 s    glass hands back to dots
 *   dissolve 12.90 s ▸ 15.03 s   dots return to the wave
 *
 * The overlaps are deliberate: the glass is already fading up while the last
 * dots land, and starts fading out before they leave.
 */
export const TIMELINE = {
  gather:   [0.93 / 16, 3.30 / 16],
  reveal:   [3.30 / 16, 3.75 / 16],
  conceal:  [12.63 / 16, 13.10 / 16],
  dissolve: [12.90 / 16, 15.03 / 16],
  /** Spin window — the mark is invisible outside it, so it can ease freely. */
  spin:     [3.30 / 16, 12.63 / 16],
};

export const CAMERA = {
  fov: 34,
  near: 0.1,
  far: 120,
  position: [0, 0.32, 6.4],
  target: [0, 0, 0],
  parallax: 0.30,   // world units of pointer-driven sway
  damping: 0.045,
};

export const WAVE = {
  /* Lattice. The field is a plain grid in X/Z — the motion lives entirely in
     the sine phases, so there is no drift to keep in step with the columns. */
  cols: 300,
  rows: 110,
  width: 26,          // world units along X
  from: -16,          // near/far Z extent
  to: 4,
  baseY: -1.15,

  /* Three summed bands: [amplitude, xFreq, zFreq, temporal harmonic].
     Harmonics are whole multiples of TAU/LOOP, so the field is periodic over
     the cycle and the loop cuts with no seam. */
  bands: [
    [0.62, 0.34, 0.30, 1],
    [0.30, 0.72, 0.34, 2],
    [0.16, 0.00, 0.85, 1],
  ],

  /* Halftone shading: crests read dark, troughs fade out, and the field falls
     away at the horizon and the side edges. */
  shade: [-0.85, 0.75],
  fadeZ: [-16, -9, 3.6, 0.4],
  fadeX: [12.5, 7.0],
};

export const PARTICLES = {
  /* The lattice is 300 × 110. That sounds like a lot, but the shading below
     fades most of it: only dots inside roughly x ±7 and z −9…0.4 read at full
     strength, so about a quarter are visible at any moment and the rest just
     carry the halftone gradient. Thin it by lowering WAVE.cols and WAVE.rows
     together — dropping the count alone strips rows and turns dots to stripes. */
  countDesktop: 33000,   // WAVE.cols × WAVE.rows
  countMobile: 13680,
  size: 3.1,          // px at 1× DPR, scaled by distance
  sizeMobile: 2.5,
  color: 0x71767f,

  /** Share of the field that builds the mark; the rest stays in the wave. */
  membership: 0.58,
  /** Dots nearest the vortex eye leave first — this spreads the departures. */
  delayRadius: 0.34,
  delayRandom: 0.22,
  /** Radians of spiral a dot takes on its way in, and how far out it starts. */
  swirl: 2.6,
  bloom: 0.55,
};

export const EMBLEM = {
  arms: 8,
  scale: 1.80,        // outer radius 1 ⇒ the mark spans ~92% of the frame
  tilt: 0.05,         // fixed X tilt, just enough to read as a solid slab

  /**
   * Revolutions across the spin window. Need not be a whole number: the mark
   * is invisible outside TIMELINE.spin, so the loop still cuts cleanly — and
   * the dots carry the same angle, but only while they are gathered.
   */
  spinTurns: 1.15,

  depth: 0.24,        // slab thickness, in emblem units (outer radius = 1)
  bevel: {
    thickness: 0.055,
    size: 0.042,
    /* Negative, so the bevel's widest point sits on the outline rather than
       outside it. Without this every arm grows `size` fatter on each side and
       every gap narrows by the same amount. */
    offset: -0.042,
    segments: 6,
  },
  scalePop: 0.045,    // scale runs 0.955 → 1 as the glass materialises

  /**
   * The mark ships as contours in js/mark.js — 8-fold symmetric by
   * construction. Real vector artwork can still override it: drop a file here
   * and set `prefer: 'svg'`. It needs filled paths, not strokes.
   */
  svg: {
    url: 'assets/logo.svg',
    prefer: 'mark',     // 'mark' | 'svg'
    minAreaRatio: 0.15, // drop a photo trace's shading paths
    curveSegments: 12,
  },
};

export const GLASS = {
  /**
   * Not a transmission material. A transmissive mesh needs a full extra scene
   * render per frame, and on a white page it mostly refracts white anyway —
   * so this leans on envMap reflection, a clearcoat, and a low opacity, which
   * is what actually reads as thick acrylic here.
   */
  color: 0xeef2f7,
  roughness: 0.07,
  thickness: 0.6,
  ior: 1.5,
  clearcoat: 1.0,
  clearcoatRoughness: 0.03,
  reflectivity: 0.7,
  envMapIntensity: 1.15,
  attenuationColor: 0xe8eef7,
  attenuationDistance: 3.0,
  opacity: 0.44,

  /** Fresnel shell: the soft grey edge lines real glass shows at grazing angles. */
  edgeColor: 0x828d9d,
};

/** Derived helpers ------------------------------------------------------ */

export const isCoarsePointer = () =>
  typeof window !== 'undefined' &&
  window.matchMedia('(pointer: coarse)').matches;

export const prefersReducedMotion = () =>
  typeof window !== 'undefined' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

export function particleCount() {
  const base = isCoarsePointer() ? PARTICLES.countMobile : PARTICLES.countDesktop;
  const area = window.innerWidth * window.innerHeight;
  const scale = Math.min(1, Math.max(0.45, area / (1600 * 900)));
  return Math.round(base * scale);
}
