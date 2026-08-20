import { TIMELINE, EMBLEM, TAU } from './config.js';
import { smootherstep, clamp } from './utils.js';

/**
 * The whole animation is a pure function of loop progress `p` ∈ [0, 1).
 * Every value returned is identical at p = 0 and p = 1, so the cycle cuts back
 * to the top with no visible seam.
 */
export function evaluate(p) {
  const [g0, g1] = TIMELINE.gather;
  const [r0, r1] = TIMELINE.reveal;
  const [c0, c1] = TIMELINE.conceal;
  const [d0, d1] = TIMELINE.dissolve;
  const [s0, s1] = TIMELINE.spin;

  /* Rise minus fall. Safe as a subtraction rather than a min() because the
     in- and out-windows are disjoint: gather ends at 3.30 s and dissolve
     starts at 12.90 s; reveal ends at 3.75 s and conceal starts at 12.63 s. */
  const morph  = smootherstep(g0, g1, p) - smootherstep(d0, d1, p);
  const reveal = smootherstep(r0, r1, p) - smootherstep(c0, c1, p);

  /* Quintic ease across the spin window: the wheel picks up, holds the clip's
     rate through the middle, and sets down again — all while the mark is on
     screen, so `spinTurns` needn't be a whole number. */
  const u = clamp((p - s0) / (s1 - s0), 0, 1);
  const spin = TAU * EMBLEM.spinTurns * (u * u * u * (u * (u * 6 - 15) + 10));

  return {
    /** 0 = dots live in the wave, 1 = dots sit on the mark. */
    morph: clamp(morph, 0, 1),
    /** 0 = no glass, 1 = fully materialised glass. */
    reveal: clamp(reveal, 0, 1),
    spin,
    /** Dots clear the frame a little ahead of the glass reaching full. */
    particleFade: Math.max(0, 1 - reveal * 1.35),
    /** A touch of scale-pop on materialise. */
    scale: 1 - EMBLEM.scalePop + EMBLEM.scalePop * reveal,
    /** Fake contact shadow tracks the glass. */
    shadow: reveal * 0.5,
  };
}

/** Wrap elapsed seconds into loop progress. */
export const progressOf = (elapsed, loop) => (elapsed % loop) / loop;
