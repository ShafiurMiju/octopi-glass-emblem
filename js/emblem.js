import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { SVGLoader } from 'three/addons/loaders/SVGLoader.js';
import { EMBLEM, GLASS, TAU } from './config.js';
import { clamp } from './utils.js';

/* ------------------------------------------------------------------ spine */

/**
 * The hook centreline: a long leg out from the central hole, a 180° bend that
 * forms the petal, then a short leg curling back in. Built from named
 * parameters so the silhouette stays tunable — see dev/shape-preview.html.
 */
export function buildSpine(hook = EMBLEM.hook) {
  const { innerRadius, archRadius, apexRadius, lean, leanPower,
          spread, shortEnd, shortCurl, shortPower } = hook;
  const deg = THREE.MathUtils.degToRad;
  const points = [];
  const push = (r, a) => points.push(new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r, 0));

  /* `leanPower` back-loads the tangential lean: > 1 leaves the tip pointing
     straight at the centre and saves the swirl for the outer half, which is
     what keeps the central hole a clean circle rather than a spiral. */
  const span = archRadius - innerRadius;
  const legAngle = (r) =>
    deg(lean) * span * Math.pow(Math.max(0, r - innerRadius) / span, leanPower);

  const LEG = 6;
  for (let i = 0; i <= LEG; i++) {
    const r = innerRadius + (span * i) / LEG;
    push(r, legAngle(r));
  }

  // Arch — sweeps `spread` degrees while bulging out to the apex.
  const enter = legAngle(archRadius);
  const ARCH = 9;
  for (let i = 1; i < ARCH; i++) {
    const t = i / ARCH;
    push(archRadius + (apexRadius - archRadius) * Math.sin(Math.PI * t), enter + deg(spread) * t);
  }

  // Short leg — mirrors the lean on the way back in.
  const exit = enter + deg(spread);
  /* The short leg is the hook proper: `shortPower` < 1 makes it swing hard
     immediately out of the bend and then run straight inwards, which parks its
     tip midway between the two neighbouring long legs. A gradual curve instead
     drags it across the next hook — the two collide around r ≈ 0.6. */
  const SHORT = 8;
  for (let i = 0; i <= SHORT; i++) {
    const r = archRadius - ((archRadius - shortEnd) * i) / SHORT;
    push(r, exit - deg(lean * shortCurl) * span * Math.pow((archRadius - r) / span, shortPower));
  }

  return new THREE.CatmullRomCurve3(points, false, 'centripetal', 0.5);
}

/** Kept for the preview tool. */
export const armSpine = () => buildSpine();

/* -------------------------------------------------------- cross-section */

/**
 * Superellipse ring: a flat ribbon with softly bevelled edges — the profile of
 * a laser-cut acrylic piece, not a round tube. `bevel` 2 = ellipse, higher =
 * squarer with a tighter edge radius.
 */
function crossSection(count, halfWidth, halfThickness, bevel) {
  const e = 2 / bevel;
  const ring = [];

  for (let j = 0; j <= count; j++) {
    const v = (j / count) * TAU;
    const c = Math.cos(v);
    const s = Math.sin(v);
    const x = Math.sign(c) * Math.pow(Math.abs(c), e);
    const y = Math.sign(s) * Math.pow(Math.abs(s), e);

    // Exact normal from the implicit form |x|ⁿ + |y|ⁿ = 1.
    let nx = (Math.sign(x) * Math.pow(Math.abs(x), bevel - 1)) / halfWidth;
    let ny = (Math.sign(y) * Math.pow(Math.abs(y), bevel - 1)) / halfThickness;
    const len = Math.hypot(nx, ny) || 1;

    ring.push({ x: x * halfWidth, y: y * halfThickness, nx: nx / len, ny: ny / len });
  }
  return ring;
}

/** Circular ease used to dome the ribbon ends into round caps. */
const capEase = (x) => (x >= 1 ? 1 : Math.sqrt(1 - (1 - clamp(x)) ** 2));

/* ------------------------------------------------------------------ sweep */

/**
 * Sweeps the cross-section along a *planar* spine. Frenet frames are useless
 * here — a flat curve makes them flip at every inflection — so the frame is
 * pinned to world Z, which also guarantees the ribbon stays coplanar.
 */
class RibbonSweep {
  constructor(curve) {
    const { segments, width, thickness, bevel, radial } = EMBLEM.ribbon;

    this.curve = curve;
    this.segments = segments;
    this.radial = radial;
    this.section = crossSection(radial, width / 2, thickness / 2, bevel);
    this.spine = curve.getSpacedPoints(segments);

    // Round caps: the dome is as long as the ribbon is half-wide.
    this.capLength = Math.min(0.2, width / 2 / curve.getLength());

    const up = new THREE.Vector3(0, 0, 1);
    this.T = [];
    this.N = [];
    this.U = [];

    for (let i = 0; i <= segments; i++) {
      const t = curve.getTangentAt(i / segments).normalize();
      const n = new THREE.Vector3().crossVectors(up, t).normalize();
      this.T.push(t);
      this.N.push(n);
      this.U.push(new THREE.Vector3().crossVectors(t, n).normalize());
    }
  }

  /** Ribbon scale at arc position u — 1 through the body, 0 at each tip. */
  scaleAt(u) {
    return capEase(u / this.capLength) * capEase((1 - u) / this.capLength);
  }

  /** One vertex: position + normal for arc position i, ring position j. */
  vertex(i, j, position, normal) {
    const u = i / this.segments;
    const scale = this.scaleAt(u);
    const P = this.spine[i];
    const N = this.N[i];
    const U = this.U[i];
    const s = this.section[j];

    position.set(
      P.x + (N.x * s.x + U.x * s.y) * scale,
      P.y + (N.y * s.x + U.y * s.y) * scale,
      P.z + (N.z * s.x + U.z * s.y) * scale
    );

    if (!normal) return position;

    normal.set(
      N.x * s.nx + U.x * s.ny,
      N.y * s.nx + U.y * s.ny,
      N.z * s.nx + U.z * s.ny
    );

    // Inside a cap, tilt the normal toward the tip so the dome shades right.
    const inCap = Math.min(u / this.capLength, (1 - u) / this.capLength, 1);
    if (inCap < 1) {
      const axial = u < 0.5 ? -1 : 1;
      normal.multiplyScalar(inCap).addScaledVector(this.T[i], axial * (1 - inCap)).normalize();
    }
    return position;
  }

  toGeometry() {
    const { segments, radial } = this;
    const count = (segments + 1) * (radial + 1);
    const position = new Float32Array(count * 3);
    const normal = new Float32Array(count * 3);
    const uv = new Float32Array(count * 2);
    const index = [];

    const p = new THREE.Vector3();
    const n = new THREE.Vector3();

    for (let i = 0; i <= segments; i++) {
      for (let j = 0; j <= radial; j++) {
        this.vertex(i, j, p, n);
        const o = (i * (radial + 1) + j) * 3;
        position[o] = p.x; position[o + 1] = p.y; position[o + 2] = p.z;
        normal[o] = n.x; normal[o + 1] = n.y; normal[o + 2] = n.z;
        const t = (i * (radial + 1) + j) * 2;
        uv[t] = i / segments; uv[t + 1] = j / radial;
      }
    }

    for (let i = 0; i < segments; i++) {
      for (let j = 0; j < radial; j++) {
        const a = i * (radial + 1) + j;
        const b = a + radial + 1;
        index.push(a, b, a + 1, b, b + 1, a + 1);
      }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
    geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geometry.setIndex(index);
    return geometry;
  }
}

/* -------------------------------------------------------------- from SVG */

/**
 * Builds the emblem from real logo artwork. An SVG is the ground truth for a
 * brand mark, so when assets/logo.svg exists it wins over the parametric hook
 * below — extruded with a bevel, which is exactly what a laser-cut acrylic
 * piece is. Fills become shapes; holes are honoured.
 */
export function shapesFromSVG(svgText, minAreaRatio = EMBLEM.svg.minAreaRatio, process = false) {
  const paths = new SVGLoader().parse(svgText).paths;
  let shapes = paths.flatMap((path) => SVGLoader.createShapes(path));

  /* Clean vector artwork needs none of the trace clean-up below — and would be
     damaged by it — so decide which kind of file this is up front. Auto-tracing
     a photo produces a path per shading gradient, hundreds of them; artwork
     drawn by hand has a handful. */
  const traced =
    EMBLEM.svg.mode === 'trace' ||
    (EMBLEM.svg.mode === 'auto' && paths.length > EMBLEM.svg.tracePathCount);
  shapesFromSVG.lastMode = traced ? 'trace' : 'vector';
  console.info(
    `[emblem] ${paths.length} path${paths.length === 1 ? '' : 's'} → treating as ` +
    `${traced ? 'a photo trace (clean-up on)' : 'clean vector artwork (clean-up off)'}`
  );
  if (!traced) minAreaRatio = 0;

  if (!shapes.length) {
    throw new Error(
      'no fillable paths — outline any strokes before exporting ' +
      '(Illustrator: Object ▸ Path ▸ Outline Stroke; Figma: Outline Stroke)'
    );
  }

  /* Artwork auto-traced from a photo carries hundreds of tiny shading paths on
     top of the real silhouette. Extruded, those become coplanar z-fighting
     confetti — so keep only shapes with a meaningful share of the largest
     one's area. Clean vector logos are unaffected: their parts are all large. */
  if (minAreaRatio > 0 && shapes.length > 1) {
    const areas = shapes.map((shape) => Math.abs(THREE.ShapeUtils.area(shape.getPoints(24))));
    const largest = Math.max(...areas);
    const kept = shapes.filter((_, i) => areas[i] >= largest * minAreaRatio);
    if (kept.length) {
      if (kept.length < shapes.length) {
        console.info(`[emblem] kept ${kept.length}/${shapes.length} paths above ${minAreaRatio * 100}% area`);
      }
      shapes = kept;
    }
  }

  /* Processing runs here, not at the extruder, so dev/shape-preview.html
     measures exactly the outline that gets built. */
  if (process && traced) {
    const { simplify, smooth, circularise, curveSegments } = EMBLEM.svg;

    if (simplify || smooth) {
      const box = new THREE.Box2();
      for (const shape of shapes) for (const p of shape.getPoints(24)) box.expandByPoint(p);
      const size = Math.max(box.max.x - box.min.x, box.max.y - box.min.y) / 2;
      shapes = shapes.map((shape) => refineShape(shape, size));
    }

    /* Symmetry subsumes circularising: averaging the rotations of an ellipse
       yields a circle, and it also removes the per-arm variation that a global
       affine correction cannot reach. */
    if (circularise) shapes = circulariseShapes(shapes, curveSegments);

    /* Undo the photograph's perspective. This is the part the eye reads as
       "round", and it subsumes circularising — a homography covers the affine
       stretch too. */
    if (EMBLEM.svg.unproject > 1) {
      shapes = unprojectShapes(shapes, EMBLEM.svg.unproject, curveSegments);
    }

    /* Run after circularising: with the global stretch already gone, the
       arc-length counterparts line up better and the averaging blurs less. */
    if (EMBLEM.svg.symmetry > 1) shapes = symmetriseShapes(shapes, EMBLEM.svg.symmetry);
  }

  return shapes;
}

/**
 * Auto-traced outlines are dense and visibly jagged — extruded, that
 * roughness shows up along every edge of the "acrylic". Drop points that are
 * closer together than the eye can resolve, then run a few closed-contour
 * smoothing passes.
 */
function refineContour(points, minDistance, passes) {
  const out = [];
  for (const p of points) {
    if (!out.length || p.distanceTo(out[out.length - 1]) >= minDistance) out.push(p.clone());
  }
  // The contour is closed, so drop a last point that doubles up on the first.
  if (out.length > 3 && out[0].distanceTo(out[out.length - 1]) < minDistance) out.pop();
  if (out.length < 4) return points;

  const n = out.length;
  for (let pass = 0; pass < passes; pass++) {
    const src = out.map((p) => p.clone());
    for (let i = 0; i < n; i++) {
      const a = src[(i - 1 + n) % n];
      const b = src[i];
      const c = src[(i + 1) % n];
      out[i].set((a.x + 2 * b.x + c.x) / 4, (a.y + 2 * b.y + c.y) / 4);
    }
  }
  return out;
}

/** Rebuild a shape (and its holes) from refined point loops. */
function refineShape(shape, size) {
  const { simplify, smooth, curveSegments } = EMBLEM.svg;
  if (!simplify && !smooth) return shape;

  const minDistance = size * simplify;
  const { shape: outer, holes } = shape.extractPoints(curveSegments);

  const refined = new THREE.Shape(refineContour(outer, minDistance, smooth));
  refined.holes = holes.map((hole) => new THREE.Path(refineContour(hole, minDistance, smooth)));
  return refined;
}

function geometryFromSVG(svgText) {
  const shapes = shapesFromSVG(svgText, EMBLEM.svg.minAreaRatio, true);

  // Normalise to the same footprint the parametric hook uses: outer radius 1,
  // centred on the origin. Measured before extruding so the bevel is not skewed.
  const box = new THREE.Box2();
  const v = new THREE.Vector2();
  for (const shape of shapes) {
    for (const p of shape.getPoints(24)) box.expandByPoint(p);
    for (const hole of shape.holes) for (const p of hole.getPoints(24)) box.expandByPoint(p);
  }
  const centre = box.getCenter(v.clone());
  const radius = Math.max(box.max.x - box.min.x, box.max.y - box.min.y) / 2;
  const scale = 1 / radius;

  const { thickness, bevelRatio, curveSegments } = EMBLEM.svg;
  const depth = thickness / scale;
  const bevel = depth * bevelRatio;

  const geometry = mergeGeometries(
    shapes.map((shape) =>
      new THREE.ExtrudeGeometry(shape, {
        depth: depth - bevel * 2,
        bevelEnabled: true,
        bevelThickness: bevel,
        bevelSize: bevel,
        /* Without this the bevel grows *outward* from the outline: every arm
           gets `bevelSize` fatter on each side and every gap that much
           narrower. Offsetting by -bevelSize puts the widest point of the
           bevel back on the artwork's own edge, so the silhouette is the logo
           rather than a dilated copy of it. */
        bevelOffset: -bevel,
        bevelSegments: 4,
        curveSegments,
      })
    ),
    false
  );

  /* SVG's Y axis points down. Rotating 180° about X flips it *without*
     mirroring, so face winding — and therefore the normals — stay correct. */
  /* Stash what the outline actually measures, so the debug panel can show
     whether the corrections above are live rather than merely configured. */
  geometry.userData.aspect = shapeMetrics(shapes, curveSegments).aspect;
  const envelope = envelopeMetrics(shapes, EMBLEM.arms, curveSegments);
  geometry.userData.spread = envelope.spread;
  geometry.userData.angleRms = envelope.angleRms;

  geometry.applyMatrix4(new THREE.Matrix4().makeRotationX(Math.PI));
  geometry.translate(-centre.x, centre.y, depth / 2);
  geometry.scale(scale, scale, scale);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

/** Resample a closed loop at `count` points of equal arc length. */
function resampleLoop(points, count) {
  const n = points.length;
  const cumulative = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) {
    cumulative[i + 1] = cumulative[i] + points[i].distanceTo(points[(i + 1) % n]);
  }
  const total = cumulative[n];

  const out = [];
  let edge = 0;
  for (let i = 0; i < count; i++) {
    const target = (i / count) * total;
    while (edge < n - 1 && cumulative[edge + 1] < target) edge++;
    const span = cumulative[edge + 1] - cumulative[edge];
    const t = span > 1e-12 ? (target - cumulative[edge]) / span : 0;
    out.push(points[edge].clone().lerp(points[(edge + 1) % n], t));
  }
  return out;
}

/**
 * Force exact n-fold rotational symmetry on a closed loop.
 *
 * Under a rotation of 360°/n the outline should map onto itself, which in an
 * arc-length parametrisation is a shift of 1/n of the perimeter. So each point
 * has n estimates — itself and the n-1 rotated-back copies of its counterparts
 * — and averaging them yields a contour that is symmetric by construction.
 *
 * Unlike sampling a radius per angle, this needs no assumption that the
 * outline is star-shaped about the centre, which this one is not: the hooks
 * curl back, so a ray from the middle crosses some contours several times.
 */
function symmetriseLoop(points, centre, folds, count) {
  const loop = resampleLoop(points, count);
  const shift = count / folds;

  const rotateBack = (q, k, sign) => {
    const a = (-sign * k * TAU) / folds;
    const dx = q.x - centre.x;
    const dy = q.y - centre.y;
    return new THREE.Vector2(
      centre.x + dx * Math.cos(a) - dy * Math.sin(a),
      centre.y + dx * Math.sin(a) + dy * Math.cos(a)
    );
  };

  /** Total mismatch when fold k is read at `offset` around the loop. */
  const cost = (k, offset, sign) => {
    let error = 0;
    for (let i = 0; i < count; i += 8) {
      const q = rotateBack(loop[(((i + offset) % count) + count) % count], k, sign);
      error += loop[i].distanceTo(q);
    }
    return error;
  };

  // Which way round the loop runs depends on its winding.
  const sign = cost(1, shift, 1) <= cost(1, shift, -1) ? 1 : -1;

  /* Distortion means arc length is not preserved, so the counterpart of point
     i is near — but not exactly at — i + k/n of the perimeter. Searching for
     the true offset is what stops the averaging from cutting corners and
     thinning the arms. */
  const window = Math.round(shift / 3);
  const offsets = [0];
  for (let k = 1; k < folds; k++) {
    let best = k * shift;
    let bestCost = Infinity;
    for (let o = k * shift - window; o <= k * shift + window; o++) {
      const c = cost(k, o, sign);
      if (c < bestCost) { bestCost = c; best = o; }
    }
    offsets.push(best);
  }

  const out = [];
  let residual = 0;
  for (let i = 0; i < count; i++) {
    let x = 0;
    let y = 0;
    for (let k = 0; k < folds; k++) {
      const idx = (((i + offsets[k]) % count) + count) % count;
      const q = rotateBack(loop[idx], k, sign);
      x += q.x;
      y += q.y;
    }
    const mean = new THREE.Vector2(x / folds, y / folds);
    residual += mean.distanceTo(loop[i]);
    out.push(mean);
  }

  return {
    points: out,
    residual: residual / count,
    drift: offsets.map((o, k) => o - k * shift).slice(1),
  };
}

/** Rebuild every contour with exact n-fold rotational symmetry. */
function symmetriseShapes(shapes, folds, count = 2048) {
  const step = count - (count % folds);
  const { centre } = shapeMetrics(shapes, EMBLEM.svg.curveSegments);

  let worst = 0;
  const out = shapes.map((shape) => {
    const { shape: outer, holes } = shape.extractPoints(EMBLEM.svg.curveSegments);

    const o = symmetriseLoop(outer, centre, folds, step);
    worst = Math.max(worst, o.residual);
    console.info(`[emblem] fold alignment drift (outline): ${o.drift.join(', ')} of ${step / folds}`);
    const fixed = new THREE.Shape(o.points);

    fixed.holes = holes.map((hole) => {
      const h = symmetriseLoop(hole, centre, folds, step);
      worst = Math.max(worst, h.residual);
      return new THREE.Path(h.points);
    });
    return fixed;
  });

  console.info(`[emblem] ${folds}-fold symmetry enforced · mean correction ${worst.toFixed(2)} units`);
  return out;
}

/**
 * Second-moment metrics of an outline. A shape with 8-fold rotational symmetry
 * has an isotropic covariance, so any anisotropy here is distortion from the
 * photograph the artwork was traced from — not part of the logo.
 */
export function shapeMetrics(shapes, curveSegments = EMBLEM.svg.curveSegments) {
  const outer = shapes.flatMap((shape) => shape.extractPoints(curveSegments).shape);

  let cx = 0;
  let cy = 0;
  for (const p of outer) { cx += p.x; cy += p.y; }
  cx /= outer.length;
  cy /= outer.length;

  let xx = 0;
  let yy = 0;
  let xy = 0;
  for (const p of outer) {
    const dx = p.x - cx;
    const dy = p.y - cy;
    xx += dx * dx; yy += dy * dy; xy += dx * dy;
  }
  xx /= outer.length; yy /= outer.length; xy /= outer.length;

  const trace = xx + yy;
  const spread = Math.sqrt(Math.max(0, (trace * trace) / 4 - (xx * yy - xy * xy)));
  const major = trace / 2 + spread;
  const minor = trace / 2 - spread;

  return {
    centre: new THREE.Vector2(cx, cy),
    angle: 0.5 * Math.atan2(2 * xy, xx - yy),   // direction of the major axis
    major,
    minor,
    aspect: Math.sqrt(major / Math.max(minor, 1e-12)),
  };
}

/** Farthest outline point in each of `bins` angular bins, gaps filled. */
function radialBins(points, centre, bins) {
  const r = new Float64Array(bins).fill(-1);

  for (const p of points) {
    const dx = p.x - centre.x;
    const dy = p.y - centre.y;
    let a = Math.atan2(dy, dx);
    if (a < 0) a += TAU;
    const i = Math.min(bins - 1, Math.floor((a / TAU) * bins));
    const rad = Math.hypot(dx, dy);
    if (rad > r[i]) r[i] = rad;
  }

  for (let i = 0; i < bins; i++) {
    if (r[i] >= 0) continue;
    for (let step = 1; step < bins; step++) {
      const a = r[(i - step + bins) % bins];
      const b = r[(i + step) % bins];
      if (a >= 0 || b >= 0) { r[i] = Math.max(a, b); break; }
    }
  }
  return r;
}

/**
 * Locate the n petal tips.
 *
 * The sectors have to be aligned to the petals, not to absolute zero, or a
 * petal straddling a boundary yields a boundary point instead of its tip —
 * which then corrupts every measurement built on it. The nth Fourier harmonic
 * of r(θ) gives the alignment directly: its phase is where the petals sit.
 */
function findTips(points, centre, folds, bins = 1440) {
  const r = radialBins(points, centre, bins);

  let re = 0;
  let im = 0;
  for (let i = 0; i < bins; i++) {
    const a = (i / bins) * TAU;
    re += r[i] * Math.cos(folds * a);
    im += r[i] * Math.sin(folds * a);
  }
  const phase = Math.atan2(im, re) / folds;

  const half = bins / folds / 2;
  return Array.from({ length: folds }, (_, k) => {
    const centreBin = ((phase + (k * TAU) / folds) / TAU) * bins;
    let best = { r: -1, a: 0 };
    for (let d = -half; d <= half; d++) {
      const i = (Math.round(centreBin + d) % bins + bins) % bins;
      if (r[i] > best.r) best = { r: r[i], a: (i / bins) * TAU };
    }
    return best;
  });
}

/**
 * How far the outline is from being rotationally regular: the spread of the
 * tip radii, and how far the tips sit from even angular spacing. `aspect`
 * only measures the second moment, which a visibly lopsided mark can still
 * pass — this is the figure that matches what the eye picks up.
 */
export function envelopeMetrics(shapes, folds = 8, curveSegments = EMBLEM.svg.curveSegments) {
  const { centre } = shapeMetrics(shapes, curveSegments);
  const outer = shapes[0].extractPoints(curveSegments).shape;
  const tips = findTips(outer, centre, folds);

  const radii = tips.map((t) => t.r);
  const mean = radii.reduce((a, b) => a + b, 0) / folds;
  const spread = (Math.max(...radii) - Math.min(...radii)) / mean;

  // Phase that best fits even spacing, then the residual angular error.
  let sx = 0;
  let sy = 0;
  tips.forEach((t, k) => {
    const off = t.a - (k * TAU) / folds;
    sx += Math.cos(off);
    sy += Math.sin(off);
  });
  const phase = Math.atan2(sy, sx);

  let angleError = 0;
  tips.forEach((t, k) => {
    let d = t.a - (phase + (k * TAU) / folds);
    d = Math.atan2(Math.sin(d), Math.cos(d));
    angleError += d * d;
  });

  return {
    centre,
    tips,
    mean,
    spread,                                                 // 0 = tips on one circle
    angleRms: Math.sqrt(angleError / folds) * (180 / Math.PI), // degrees
    phase,
  };
}

/** Gauss-Jordan solve of a small dense system, in place. Returns null if singular. */
function solve(A, b, n) {
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(A[row][col]) > Math.abs(A[pivot][col])) pivot = row;
    }
    if (Math.abs(A[pivot][col]) < 1e-12) return null;
    [A[col], A[pivot]] = [A[pivot], A[col]];
    [b[col], b[pivot]] = [b[pivot], b[col]];

    const d = A[col][col];
    for (let k = col; k < n; k++) A[col][k] /= d;
    b[col] /= d;

    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const f = A[row][col];
      if (!f) continue;
      for (let k = col; k < n; k++) A[row][k] -= f * A[col][k];
      b[row] -= f * b[col];
    }
  }
  return b;
}

/**
 * Fit the homography taking `from` onto `to` (≥ 4 correspondences), by DLT
 * with normal equations. Coordinates are expected pre-normalised to ~unit
 * scale about the origin, which is what keeps the system well conditioned.
 */
function fitHomography(from, to) {
  const rows = [];
  const rhs = [];

  for (let i = 0; i < from.length; i++) {
    const { x, y } = from[i];
    const { x: X, y: Y } = to[i];
    rows.push([x, y, 1, 0, 0, 0, -x * X, -y * X]); rhs.push(X);
    rows.push([0, 0, 0, x, y, 1, -x * Y, -y * Y]); rhs.push(Y);
  }

  // Normal equations: (AᵀA) h = Aᵀb — 8×8, well within a plain solver.
  const n = 8;
  const A = Array.from({ length: n }, () => new Array(n).fill(0));
  const b = new Array(n).fill(0);
  for (let r = 0; r < rows.length; r++) {
    for (let i = 0; i < n; i++) {
      b[i] += rows[r][i] * rhs[r];
      for (let j = 0; j < n; j++) A[i][j] += rows[r][i] * rows[r][j];
    }
  }

  const h = solve(A, b, n);
  return h && [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
}

/**
 * Undo the perspective in the trace.
 *
 * The artwork was photographed off-axis, so the mark carries a projective
 * distortion: one side is larger than the other and the tip spacing runs
 * 42°–53° instead of a constant 45°. Neither a uniform scale nor a radial
 * warp can invert that — only a homography can, and the n tips over-determine
 * its 8 degrees of freedom. Fit the transform that puts them on one circle at
 * exact 1/n spacing, then apply it to every point.
 */
function unprojectOnce(shapes, folds, curveSegments) {
  const { centre, tips, mean, phase } = envelopeMetrics(shapes, folds, curveSegments);

  // Work in units of the mean radius about the centre, for conditioning.
  const toLocal = (p) => ({ x: (p.x - centre.x) / mean, y: (p.y - centre.y) / mean });

  const from = tips.map((t) => ({
    x: (Math.cos(t.a) * t.r) / mean,
    y: (Math.sin(t.a) * t.r) / mean,
  }));
  const to = tips.map((_, k) => ({
    x: Math.cos(phase + (k * TAU) / folds),
    y: Math.sin(phase + (k * TAU) / folds),
  }));

  const H = fitHomography(from, to);
  if (!H) {
    console.warn('[emblem] perspective fit was singular — leaving the outline as traced');
    return shapes;
  }

  const apply = (points) =>
    points.map((p) => {
      const { x, y } = toLocal(p);
      const w = H[6] * x + H[7] * y + H[8];
      return new THREE.Vector2(
        centre.x + ((H[0] * x + H[1] * y + H[2]) / w) * mean,
        centre.y + ((H[3] * x + H[4] * y + H[5]) / w) * mean
      );
    });

  return shapes.map((shape) => {
    const { shape: outer, holes } = shape.extractPoints(curveSegments);
    const fixed = new THREE.Shape(apply(outer));
    fixed.holes = holes.map((hole) => new THREE.Path(apply(hole)));
    return fixed;
  });
}

/**
 * One pass is not enough: the fit places the tips on a circle about the
 * outline's centroid, but a homography does not preserve centroids, so the
 * next measurement is taken about a slightly shifted centre and the tips no
 * longer look equidistant. Iterating converges on the fixed point where the
 * two agree.
 */
function unprojectShapes(shapes, folds, curveSegments, passes = 8, tolerance = 0.002) {
  let current = shapes;
  const trail = [];

  for (let i = 0; i < passes; i++) {
    const { spread } = envelopeMetrics(current, folds, curveSegments);
    trail.push(`${(spread * 100).toFixed(2)}%`);
    if (spread < tolerance) break;
    current = unprojectOnce(current, folds, curveSegments);
  }

  const { spread, angleRms } = envelopeMetrics(current, folds, curveSegments);
  console.info(
    `[emblem] perspective removed over ${trail.length} pass(es): ` +
    `tip spread ${trail.join(' → ')} → ${(spread * 100).toFixed(2)}%, ` +
    `tip angle ${angleRms.toFixed(2)}°`
  );
  return current;
}

/**
 * Squash the fitted ellipse back to a circle: rotate into the axis frame,
 * scale both axes to their geometric mean (area preserved), rotate back.
 * Outline and holes move together, so the mark keeps its proportions and only
 * the photographic distortion comes out.
 */
function circulariseShapes(shapes, curveSegments) {
  const { centre, angle, major, minor } = shapeMetrics(shapes, curveSegments);
  const mean = Math.sqrt(Math.sqrt(major * minor));
  const sMajor = mean / Math.sqrt(major);
  const sMinor = mean / Math.sqrt(minor);

  const cos = Math.cos(angle);
  const sin = Math.sin(angle);

  const fix = (points) =>
    points.map((p) => {
      const dx = p.x - centre.x;
      const dy = p.y - centre.y;
      const u = (dx * cos + dy * sin) * sMajor;
      const v = (-dx * sin + dy * cos) * sMinor;
      return new THREE.Vector2(
        centre.x + u * cos - v * sin,
        centre.y + u * sin + v * cos
      );
    });

  return shapes.map((shape) => {
    const { shape: outer, holes } = shape.extractPoints(curveSegments);
    const fixed = new THREE.Shape(fix(outer));
    fixed.holes = holes.map((hole) => new THREE.Path(fix(hole)));
    return fixed;
  });
}

/* ---------------------------------------------------------------- sampler */

/**
 * Area-weighted point sampler over any geometry, driven by our seeded PRNG so
 * the particle field is identical on every reload (three's MeshSurfaceSampler
 * uses Math.random and cannot be seeded).
 */
class SurfaceSampler {
  constructor(geometry) {
    const g = geometry.index ? geometry.toNonIndexed() : geometry;
    this.position = g.attributes.position.array;

    const faces = this.position.length / 9;
    this.cdf = new Float32Array(faces);

    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const c = new THREE.Vector3();
    let total = 0;

    for (let f = 0; f < faces; f++) {
      const o = f * 9;
      a.fromArray(this.position, o);
      b.fromArray(this.position, o + 3);
      c.fromArray(this.position, o + 6);
      total += b.sub(a).cross(c.sub(a)).length() * 0.5;
      this.cdf[f] = total;
    }
    for (let f = 0; f < faces; f++) this.cdf[f] /= total;

    if (geometry.index) g.dispose();
  }

  sample(rng, target) {
    // Binary search the area CDF, then a uniform barycentric point.
    const x = rng();
    let lo = 0;
    let hi = this.cdf.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.cdf[mid] < x) lo = mid + 1;
      else hi = mid;
    }

    let u = rng();
    let v = rng();
    if (u + v > 1) { u = 1 - u; v = 1 - v; }

    const o = lo * 9;
    const p = this.position;
    return target.set(
      p[o] + u * (p[o + 3] - p[o]) + v * (p[o + 6] - p[o]),
      p[o + 1] + u * (p[o + 4] - p[o + 1]) + v * (p[o + 7] - p[o + 1]),
      p[o + 2] + u * (p[o + 5] - p[o + 2]) + v * (p[o + 8] - p[o + 2])
    );
  }
}

/* ----------------------------------------------------------------- emblem */

/** Eight parametric hooks at 45°, merged into a single geometry. */
function geometryFromHooks() {
  const base = new RibbonSweep(buildSpine()).toGeometry();
  const parts = [];
  for (let i = 0; i < EMBLEM.arms; i++) {
    const g = base.clone();
    g.applyMatrix4(new THREE.Matrix4().makeRotationZ((i / EMBLEM.arms) * TAU));
    parts.push(g);
  }
  base.dispose();

  const geometry = mergeGeometries(parts, false);
  geometry.computeBoundingSphere();
  parts.forEach((g) => g.dispose());
  return geometry;
}

export class Emblem {
  /**
   * Prefers real artwork at assets/logo.svg and falls back to the parametric
   * hook. Async because the artwork has to be fetched.
   * @returns {Promise<Emblem>}
   */
  static async load(envMap) {
    let geometry = null;
    let source = 'hooks';
    let mode = '';

    try {
      const response = await fetch(EMBLEM.svg.url, { cache: 'no-cache' });
      if (response.ok) {
        geometry = geometryFromSVG(await response.text());
        source = 'svg';
        mode = shapesFromSVG.lastMode;
      }
    } catch (error) {
      console.warn(`[emblem] ${EMBLEM.svg.url} unusable — falling back to the parametric hook.\n`, error);
      geometry = null;
    }

    return new Emblem(envMap, geometry ?? geometryFromHooks(), source, mode);
  }

  constructor(envMap, geometry, source = 'hooks', mode = '') {
    this.source = source;
    this.mode = mode;
    this.sampler = new SurfaceSampler(geometry);

    this.material = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(GLASS.color),
      metalness: 0,
      roughness: GLASS.roughness,
      transmission: GLASS.transmission,
      thickness: GLASS.thickness,
      ior: GLASS.ior,
      clearcoat: GLASS.clearcoat,
      clearcoatRoughness: GLASS.clearcoatRoughness,
      iridescence: GLASS.iridescence,
      iridescenceIOR: GLASS.iridescenceIOR,
      attenuationColor: new THREE.Color(GLASS.attenuationColor),
      attenuationDistance: GLASS.attenuationDistance,
      specularIntensity: GLASS.specularIntensity,
      envMap,
      envMapIntensity: GLASS.envMapIntensity,
      transparent: true,
      opacity: 0,
      depthWrite: true,
      side: THREE.FrontSide,
    });

    /* Lite mode (?lite=1): drops the transmission pass — a whole extra scene
       render per frame — in favour of a plain frosted look. Worth wiring to a
       "low power" toggle on older mobile GPUs. */
    if (new URLSearchParams(location.search).get('lite') === '1') {
      this.material.transmission = 0;
      this.material.iridescence = 0;
      this.material.roughness = 0.28;
      this.material.color.set(0xdde3ec);
    }

    this.mesh = new THREE.Mesh(geometry, this.material);
    this.mesh.frustumCulled = false;

    // spinner (rotates about EMBLEM.spinAxis) ▸ tilt ▸ mesh
    this.spinner = new THREE.Group();
    this.spinner.add(this.mesh);

    this.group = new THREE.Group();
    this.group.rotation.x = EMBLEM.tilt;
    this.group.scale.setScalar(EMBLEM.scale);
    this.group.add(this.spinner);
  }

  /** Drive from the timeline. */
  update({ spin, reveal, scale }) {
    // The spinner sits at the emblem's centre, so this is pure rotation —
    // the hub never moves, whichever axis it turns about.
    this.spinner.rotation.set(0, 0, 0);
    this.spinner.rotation[EMBLEM.spinAxis] = spin;
    this.material.opacity = reveal;
    this.mesh.visible = reveal > 0.002;
    this.group.scale.setScalar(EMBLEM.scale * scale);
    this.group.updateMatrixWorld(true);
  }

  /** Random point on the emblem surface, in emblem-local space. */
  sampleSurface(rng, target = new THREE.Vector3()) {
    return this.sampler.sample(rng, target);
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}
