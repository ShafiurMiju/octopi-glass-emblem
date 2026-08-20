/**
 * emblem.js — the mark as a bevelled slab of glass.
 *
 * Geometry comes from the contours in mark.js, which are 8-fold symmetric by
 * construction. Real vector artwork can override them (EMBLEM.svg.prefer).
 */

import * as THREE from 'three';
import { SVGLoader } from 'three/addons/loaders/SVGLoader.js';
import { EMBLEM, GLASS } from './config.js';
import { MARK_OUTER, MARK_HOLES } from './mark.js';

/* ------------------------------------------------------------------ shape */

const toPoints = (flat) => {
  const out = [];
  for (let i = 0; i < flat.length; i += 2) out.push(new THREE.Vector2(flat[i], flat[i + 1]));
  return out;
};

/** The mark as a THREE.Shape: one silhouette, one connected inner void. */
export function markShape() {
  const shape = new THREE.Shape(toPoints(MARK_OUTER));
  shape.holes = MARK_HOLES.map((hole) => new THREE.Path(toPoints(hole)));
  return shape;
}

/**
 * Shapes from an SVG file. Fills become shapes, holes are honoured.
 *
 * `minAreaRatio` drops paths below that share of the largest one's area —
 * an auto-trace emits a path per shading gradient, and extruded they become
 * coplanar z-fighting confetti on top of the real silhouette. Clean vector
 * artwork is unaffected: its parts are all large. Set 0 to keep everything.
 */
export function shapesFromSVG(svgText, minAreaRatio = EMBLEM.svg.minAreaRatio) {
  const paths = new SVGLoader().parse(svgText).paths;
  let shapes = paths.flatMap((path) => SVGLoader.createShapes(path));

  if (!shapes.length) {
    throw new Error(
      'no fillable paths — outline any strokes before exporting ' +
      '(Illustrator: Object ▸ Path ▸ Outline Stroke; Figma: Outline Stroke)'
    );
  }

  if (minAreaRatio > 0 && shapes.length > 1) {
    const areas = shapes.map((s) => Math.abs(THREE.ShapeUtils.area(s.getPoints(24))));
    const largest = Math.max(...areas);
    const kept = shapes.filter((_, i) => areas[i] >= largest * minAreaRatio);
    if (kept.length) {
      if (kept.length < shapes.length) {
        console.info(`[emblem] kept ${kept.length}/${shapes.length} paths above ${minAreaRatio * 100}% area`);
      }
      shapes = kept;
    }
  }
  return shapes;
}

/** Centre an SVG's shapes on the origin and scale them to an outer radius of 1. */
function normaliseSVG(shapes) {
  const box = new THREE.Box2();
  for (const s of shapes) for (const p of s.getPoints(EMBLEM.svg.curveSegments)) box.expandByPoint(p);
  const centre = box.getCenter(new THREE.Vector2());
  const radius = Math.max(box.max.x - box.min.x, box.max.y - box.min.y) / 2;

  /* SVG's Y axis points down. Negating Y (rather than mirroring X) flips it
     without turning the mark into its own reflection. */
  const fix = (points) =>
    points.map((p) => new THREE.Vector2((p.x - centre.x) / radius, -(p.y - centre.y) / radius));

  return shapes.map((shape) => {
    const { shape: outer, holes } = shape.extractPoints(EMBLEM.svg.curveSegments);
    const out = new THREE.Shape(fix(outer));
    out.holes = holes.map((h) => new THREE.Path(fix(h)));
    return out;
  });
}

/* -------------------------------------------------------------- geometry */

function extrude(shapes) {
  const { depth, bevel } = EMBLEM;
  const geometry = new THREE.ExtrudeGeometry(shapes, {
    depth,
    steps: 1,
    curveSegments: 1,        // the contours are already point loops
    bevelEnabled: true,
    bevelThickness: bevel.thickness,
    bevelSize: bevel.size,
    /* Negative offset keeps the bevel's widest point on the outline instead of
       outside it — otherwise every arm grows fatter and every gap narrows. */
    bevelOffset: bevel.offset,
    bevelSegments: bevel.segments,
  });
  geometry.center();
  geometry.computeVertexNormals();
  return geometry;
}

/* --------------------------------------------------------------- sampler */

/**
 * Uniform points over the mark's *area*, for the particle field.
 *
 * Scanline sampling, not rejection: each row of the mark is intersected with
 * every edge once up front, the crossings are sorted and paired into spans,
 * and a cumulative-length table turns "pick a random point inside" into a
 * binary search. Rejection sampling 33,000 dots against 1,240 edges means
 * ~90M point-in-polygon tests before the first frame ever renders; this is a
 * few hundred thousand, done once.
 *
 * Dots fill the mark like ink rather than clinging to its surface — a shell
 * sampler leaves the middle of every arm empty and the mark reads hollow.
 */
class AreaSampler {
  constructor(shapes, curveSegments, rows = 512) {
    const edges = [];
    const box = new THREE.Box2();

    for (const shape of shapes) {
      const { shape: outer, holes } = shape.extractPoints(curveSegments);
      for (const loop of [outer, ...holes]) {
        for (let i = 0, n = loop.length, j = n - 1; i < n; j = i++) {
          edges.push([loop[j], loop[i]]);
          box.expandByPoint(loop[i]);
        }
      }
    }

    this.min = box.min.clone();
    this.size = box.getSize(new THREE.Vector2());
    this.rowHeight = this.size.y / rows;
    this.spans = [];          // [y, x0, x1] per span
    this.cumulative = [];     // running total of span widths
    let total = 0;

    const crossings = [];
    for (let r = 0; r < rows; r++) {
      const y = this.min.y + (r + 0.5) * this.rowHeight;
      crossings.length = 0;

      for (const [a, b] of edges) {
        // Half-open test, so a vertex exactly on the row is counted once.
        if ((a.y > y) === (b.y > y)) continue;
        crossings.push(a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x));
      }
      if (crossings.length < 2) continue;
      crossings.sort((m, n) => m - n);

      // Even-odd: crossings pair up into inside spans.
      for (let i = 0; i + 1 < crossings.length; i += 2) {
        const x0 = crossings[i];
        const x1 = crossings[i + 1];
        if (x1 <= x0) continue;
        this.spans.push([y, x0, x1]);
        total += x1 - x0;
        this.cumulative.push(total);
      }
    }

    this.total = total;
    if (!this.spans.length) throw new Error('[emblem] the outline encloses no area');
  }

  sample(rng, target = new THREE.Vector3()) {
    // Pick a span with probability proportional to its width — uniform in area.
    const pick = rng() * this.total;
    let lo = 0;
    let hi = this.cumulative.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.cumulative[mid] < pick) lo = mid + 1;
      else hi = mid;
    }

    const [y, x0, x1] = this.spans[lo];
    return target.set(
      x0 + rng() * (x1 - x0),
      y + (rng() - 0.5) * this.rowHeight,   // spread across the row's own height
      (rng() * 2 - 1) * EMBLEM.depth * 0.5
    );
  }
}

/* ---------------------------------------------------------------- shells */

/**
 * A thin fresnel shell over the slab. Real glass shows a soft grey line
 * wherever the surface turns away from the eye; a physical material alone
 * gives the faces but not that edge.
 */
function edgeMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: true,
    side: THREE.DoubleSide,
    uniforms: {
      uOpacity: { value: 0 },
      uColor: { value: new THREE.Color(GLASS.edgeColor) },
    },
    vertexShader: `
      varying vec3 vNormal;
      varying vec3 vView;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vNormal = normalize(normalMatrix * normal);
        vView = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform float uOpacity;
      uniform vec3  uColor;
      varying vec3 vNormal;
      varying vec3 vView;
      void main() {
        float f = 1.0 - abs(dot(normalize(vNormal), normalize(vView)));
        // A broad term for the body, a tight one for the bright rim itself.
        float a = (pow(f, 2.6) * 0.55 + pow(f, 8.0) * 0.45) * uOpacity;
        if (a < 0.004) discard;
        gl_FragColor = vec4(uColor, a);
      }`,
  });
}

/* ----------------------------------------------------------------- class */

export class Emblem {
  /**
   * Builds from mark.js unless EMBLEM.svg.prefer is 'svg' and the file loads.
   * Async only because the artwork override has to be fetched.
   * @returns {Promise<Emblem>}
   */
  static async load(envMap) {
    let shapes = [markShape()];
    let source = 'mark';

    if (EMBLEM.svg.prefer === 'svg') {
      try {
        const response = await fetch(EMBLEM.svg.url, { cache: 'no-cache' });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        shapes = normaliseSVG(shapesFromSVG(await response.text()));
        source = 'svg';
      } catch (error) {
        console.warn(
          `[emblem] ${EMBLEM.svg.url} unusable — using the built-in contours.\n`,
          error
        );
      }
    }

    console.info(`[emblem] geometry from ${source}`);
    return new Emblem(envMap, extrude(shapes), source, shapes);
  }

  constructor(envMap, geometry, source, shapes) {
    this.source = source;
    this.mode = '';
    this.sampler = new AreaSampler(shapes, EMBLEM.svg.curveSegments);

    this.material = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color(GLASS.color),
      metalness: 0,
      roughness: GLASS.roughness,
      thickness: GLASS.thickness,
      ior: GLASS.ior,
      clearcoat: GLASS.clearcoat,
      clearcoatRoughness: GLASS.clearcoatRoughness,
      reflectivity: GLASS.reflectivity,
      attenuationColor: new THREE.Color(GLASS.attenuationColor),
      attenuationDistance: GLASS.attenuationDistance,
      envMap,
      envMapIntensity: GLASS.envMapIntensity,
      transparent: true,
      opacity: 0,
      /* Depth-write off: the slab is see-through, so its own far face must not
         be culled by its near one. */
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.edge = edgeMaterial();

    this.mesh = new THREE.Mesh(geometry, this.material);
    this.mesh.frustumCulled = false;
    this.edgeMesh = new THREE.Mesh(geometry, this.edge);
    this.edgeMesh.frustumCulled = false;
    this.edgeMesh.renderOrder = 1;

    // spinner (in-plane wheel rotation) ▸ tilt ▸ meshes
    this.spinner = new THREE.Group();
    this.spinner.add(this.mesh, this.edgeMesh);

    this.group = new THREE.Group();
    this.group.rotation.x = EMBLEM.tilt;
    this.group.add(this.spinner);
    this.group.scale.setScalar(EMBLEM.scale);
  }

  /** Drive from the timeline. */
  update({ spin, reveal, scale }) {
    // The spinner sits at the mark's centre, so this is pure rotation about
    // Z — a wheel on a fixed hub. The hub never drifts.
    this.spinner.rotation.z = spin;

    this.material.opacity = reveal * GLASS.opacity;
    this.edge.uniforms.uOpacity.value = reveal;

    const visible = reveal > 0.004;
    this.mesh.visible = visible;
    this.edgeMesh.visible = visible;

    this.group.scale.setScalar(EMBLEM.scale * scale);
    this.group.updateMatrixWorld(true);
  }

  /** Random point inside the mark, in emblem-local space. */
  sampleSurface(rng, target = new THREE.Vector3()) {
    return this.sampler.sample(rng, target);
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.edge.dispose();
  }
}
