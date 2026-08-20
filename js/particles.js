import * as THREE from 'three';
import { WAVE, PARTICLES, LOOP, TAU } from './config.js';
import { makeRandom } from './utils.js';

const vertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uMorph;
  uniform float uFade;
  uniform float uSize;
  uniform float uPixelRatio;
  uniform vec2  uOmega;       // temporal harmonics (1×, 2× the loop rate)
  uniform mat4  uEmblemMatrix;

  attribute vec3  aEmblem;    // target point inside the mark, mark-local
  attribute float aRand;
  attribute float aMember;    // 1 = this dot helps build the mark

  varying float vAlpha;

  void main() {
    vec3 g = position;        // lattice site, already in world X/Z

    /* ---- 1. the flowing field -----------------------------------------
       Three summed bands whose temporal terms are whole multiples of the
       loop rate, so the surface is exactly periodic over the cycle. Nothing
       depends on the particle index, so the cut back to t = 0 is invisible. */
    float y = 0.62 * sin(g.x * 0.34 + uTime * uOmega.x) * cos(g.z * 0.30 - uTime * uOmega.x)
            + 0.30 * sin(g.x * 0.72 - uTime * uOmega.y + g.z * 0.34)
            + 0.16 * sin(g.z * 0.85 + uTime * uOmega.x);

    vec3 wave = vec3(g.x, y + ${WAVE.baseY.toFixed(3)}, g.z);

    /* Halftone shading: crests read dark, troughs fade out, and the field
       falls away at the horizon and the two side edges. */
    float shade = smoothstep(-0.85, 0.75, y);
    float far   = smoothstep(-16.0, -9.0, g.z) * (1.0 - smoothstep(0.4, 3.6, g.z));
    float side  = 1.0 - smoothstep(7.0, 12.5, abs(g.x));
    float waveAlpha = (0.14 + 0.86 * shade * shade) * far * side * (0.55 + 0.45 * aRand);

    /* ---- 2. gather ----------------------------------------------------
       Dots nearest the eye of the vortex go first; the rest trail in. */
    float reach = clamp(length(vec2(g.x, g.z + 6.0)) / 15.0, 0.0, 1.0);
    float delay = ${PARTICLES.delayRadius.toFixed(2)} * reach + ${PARTICLES.delayRandom.toFixed(2)} * aRand;
    float m = clamp((uMorph - delay) / max(1.0 - delay, 0.001), 0.0, 1.0) * aMember;
    m = m * m * (3.0 - 2.0 * m);

    /* Each dot spirals into its slot rather than flying straight at it: it
       starts wide and rotated, and unwinds as it arrives. Both terms vanish
       at m = 1, so it lands exactly on target. */
    float swirl = (1.0 - m) * ${PARTICLES.swirl.toFixed(2)} * (0.35 + 0.9 * aRand);
    float cs = cos(swirl);
    float sn = sin(swirl);
    vec3 spun = vec3(aEmblem.x * cs - aEmblem.y * sn,
                     aEmblem.x * sn + aEmblem.y * cs,
                     aEmblem.z) * (1.0 + ${PARTICLES.bloom.toFixed(2)} * (1.0 - m));

    // The mark's own matrix carries the tilt, the wheel spin and the scale.
    vec3 target = (uEmblemMatrix * vec4(spun, 1.0)).xyz;

    vec3 pos = mix(wave, target, m);

    // A little breathing while in transit, nothing at either end.
    float puff = 1.0 - abs(m * 2.0 - 1.0);
    pos += puff * 0.10 * vec3(sin(aRand * 54.1 + uTime * 1.4),
                              cos(aRand * 31.7 + uTime * 1.1),
                              sin(aRand * 17.3 + uTime));

    vAlpha = mix(waveAlpha * (1.0 - 0.80 * uMorph),
                 (0.55 + 0.45 * aRand) * (1.0 - 0.30 * puff), m) * uFade;

    vec4 mv = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = uSize * uPixelRatio * (0.75 + 0.5 * aRand)
                 * (1.0 - 0.22 * m) * (7.0 / max(0.001, -mv.z));
  }
`;

const fragmentShader = /* glsl */ `
  uniform vec3 uColor;
  varying float vAlpha;

  void main() {
    vec2 d = gl_PointCoord - 0.5;
    float r = dot(d, d);
    if (r > 0.25) discard;

    float a = smoothstep(0.25, 0.06, r) * vAlpha;
    if (a < 0.004) discard;
    gl_FragColor = vec4(uColor, a);

    #include <colorspace_fragment>
  }
`;

export class ParticleField {
  /**
   * @param {Emblem} emblem     supplies target points inside the mark
   * @param {number} requested  particle budget
   */
  constructor(emblem, requested) {
    const rng = makeRandom(0x5eed17);

    const cols = WAVE.cols;
    const rows = Math.max(8, Math.round(requested / cols));
    const count = cols * rows;
    this.count = count;

    const sites = new Float32Array(count * 3);
    const marks = new Float32Array(count * 3);
    const rand = new Float32Array(count);
    const member = new Float32Array(count);

    const p = new THREE.Vector3();
    for (let i = 0; i < count; i++) {
      const col = i % cols;
      const row = (i - col) / cols;

      // Odd rows offset half a cell, so the lattice never reads as stripes.
      sites[i * 3]     = ((col + (row % 2) * 0.5) / (cols - 1) - 0.5) * WAVE.width;
      sites[i * 3 + 1] = 0;
      sites[i * 3 + 2] = WAVE.from + (row / (rows - 1)) * (WAVE.to - WAVE.from);

      emblem.sampleSurface(rng, p);
      marks[i * 3] = p.x; marks[i * 3 + 1] = p.y; marks[i * 3 + 2] = p.z;

      rand[i] = rng();
      // Only part of the field builds the mark; the rest keeps the wave alive.
      member[i] = rng() < PARTICLES.membership ? 1 : 0;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(sites, 3));
    geometry.setAttribute('aEmblem', new THREE.BufferAttribute(marks, 3));
    geometry.setAttribute('aRand', new THREE.BufferAttribute(rand, 1));
    geometry.setAttribute('aMember', new THREE.BufferAttribute(member, 1));
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 60);

    const w = TAU / LOOP;
    this.material = new THREE.ShaderMaterial({
      vertexShader,
      fragmentShader,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.NormalBlending,
      uniforms: {
        uTime:   { value: 0 },
        uMorph:  { value: 0 },
        uFade:   { value: 1 },
        uSize:   { value: PARTICLES.size },
        uPixelRatio: { value: 1 },
        uOmega:  { value: new THREE.Vector2(w, w * 2) },
        uColor:  { value: new THREE.Color(PARTICLES.color) },
        uEmblemMatrix: { value: new THREE.Matrix4() },
      },
    });

    this.points = new THREE.Points(geometry, this.material);
    this.points.frustumCulled = false;
  }

  /**
   * The lattice is a fixed 26 world units wide, which already overflows the
   * frustum at the far end of the field, so only the dot size needs to track
   * the display.
   */
  resize(_visibleWidth, pixelRatio) {
    const u = this.material.uniforms;
    u.uPixelRatio.value = pixelRatio;
    u.uSize.value = window.innerWidth < 760 ? PARTICLES.sizeMobile : PARTICLES.size;
  }

  update(time, state, emblemMatrix) {
    const u = this.material.uniforms;
    u.uTime.value = time;
    u.uMorph.value = state.morph;
    u.uFade.value = state.particleFade;
    u.uEmblemMatrix.value.copy(emblemMatrix);
  }

  dispose() {
    this.points.geometry.dispose();
    this.material.dispose();
  }
}
