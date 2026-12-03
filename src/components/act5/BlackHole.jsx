import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { STOP_BY_ID } from '../../config/flightStops'
import {
  blackHoleUniformsRef,
  scrollProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'

// Base event horizon radius (18% of shorter viewport side at Stop 5, D = 18, fov = 45deg)
export const R = 2.684

const EMBER_COUNT = 56
const DISC_TILT_RAD = THREE.MathUtils.degToRad(78)
const DISC_ROLL_RAD = THREE.MathUtils.degToRad(-7)
const DISC_INNER_PHYS = 1.01
const DISC_OUTER_PHYS = 2.65

// Builds a single-draw-call 5-layer volumetric tapered ring BufferGeometry
function createTaperedDiscGeometry(innerR, outerR, thetaSegs, radialSegs) {
  const layerVals = [-1.0, -0.5, 0.0, 0.5, 1.0]
  const ringCols = thetaSegs + 1
  const ringRows = radialSegs + 1
  const vertsPerLayer = ringCols * ringRows
  const trisPerLayer = thetaSegs * radialSegs * 2

  const totalVerts = vertsPerLayer * layerVals.length
  const totalIndices = trisPerLayer * 3 * layerVals.length

  const positions = new Float32Array(totalVerts * 3)
  const layers = new Float32Array(totalVerts)
  const indices = new Uint32Array(totalIndices)

  let vOffset = 0
  let iOffset = 0

  for (let l = 0; l < layerVals.length; l++) {
    const layerVal = layerVals[l]
    const baseVertex = l * vertsPerLayer

    for (let ir = 0; ir <= radialSegs; ir++) {
      const t = ir / radialSegs
      const rad = THREE.MathUtils.lerp(innerR, outerR, t)
      for (let it = 0; it <= thetaSegs; it++) {
        const theta = (it / thetaSegs) * Math.PI * 2
        positions[vOffset * 3] = Math.cos(theta) * rad
        positions[vOffset * 3 + 1] = Math.sin(theta) * rad
        positions[vOffset * 3 + 2] = 0
        layers[vOffset] = layerVal
        vOffset += 1
      }
    }

    for (let ir = 0; ir < radialSegs; ir++) {
      for (let it = 0; it < thetaSegs; it++) {
        const a = baseVertex + ir * ringCols + it
        const b = a + ringCols
        const c = a + ringCols + 1
        const d = a + 1

        indices[iOffset++] = a
        indices[iOffset++] = b
        indices[iOffset++] = d
        indices[iOffset++] = b
        indices[iOffset++] = c
        indices[iOffset++] = d
      }
    }
  }

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geo.setAttribute('aLayer', new THREE.BufferAttribute(layers, 1))
  geo.setIndex(new THREE.BufferAttribute(indices, 1))
  geo.computeBoundingSphere()
  return geo
}

// Non-sine deterministic Dave Hoskins hashes & fBm for WebGL2 compatibility
const GLSL_NOISE = /* glsl */ `
  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float noise2(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash12(i + vec2(0.0, 0.0)), hash12(i + vec2(1.0, 0.0)), u.x),
      mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float fbm4(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * noise2(p);
      p = p * 2.04 + vec2(13.1, 7.7);
      a *= 0.5;
    }
    return v;
  }
`

const discVertexShader = /* glsl */ `
  uniform float uRadius;

  attribute float aLayer;

  varying vec2 vLocalPos;
  varying float vLayer;

  void main() {
    vLocalPos = position.xy;
    vLayer = aLayer;
    float rPhys = length(position.xy) / uRadius;
    float rGrad = 1.0 + ((rPhys - 1.01) / 1.64) * 4.0;
    // Sleek volumetric profile (~0.05R inner tapering to ~0.014R outer edge, zero blurry smoke)
    float halfThick = mix(0.025, 0.007, smoothstep(1.05, 4.85, rGrad)) * uRadius;
    vec3 displaced = vec3(position.xy, position.z + aLayer * halfThick);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(displaced, 1.0);
  }
`

const planeVertexShader = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

// Layer 1: Pure flat #000000 circular shadow (0..R) with crisp 1px subpixel anti-aliased edge
const shadowFragmentShader = /* glsl */ `
  uniform float uOpacity;

  varying vec2 vUv;

  void main() {
    vec2 p = (vUv - vec2(0.5)) * 2.1;
    float r = length(p);
    float aa = max(fwidth(r), 0.0012);
    float edgeMask = 1.0 - smoothstep(1.0 - aa, 1.0 + aa * 0.6, r);
    float alpha = edgeMask * uOpacity;
    if (alpha <= 0.004) discard;
    gl_FragColor = vec4(0.0, 0.0, 0.0, alpha);
  }
`

// Layer 1b: ~0.3R Thick Symmetric Lensed Gas Bands (top dominant #FFC24A/#FF9A1F, bottom ~50% brightness)
// Hugs 1.0R..1.3R around shadow and merges seamlessly into left and right disc wings
const lensedArchFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uSpinSpeed;
  uniform float uDiscBrightness;
  uniform vec3 uFlareColor;
  uniform float uFlareIntensity;
  uniform float uDrainProgress;

  varying vec2 vUv;

  ${GLSL_NOISE}

  void main() {
    // Quad spans [-2.8R .. +2.8R], normalized in units of R
    vec2 p = (vUv - vec2(0.5)) * 5.6;
    float r = length(p);
    float ang = atan(p.y, p.x);

    // Uniform fwidth outside conditional discards for clean WebGL2 derivatives
    float fwR = fwidth(r);
    if (uOpacity <= 0.004 || r < 0.99 || r > 1.85) discard;

    // Symmetric ~0.30R curved band top & bottom flaring smoothly into the horizontal disc wings
    float isTop = smoothstep(-0.16, 0.16, p.y);
    float absY = abs(p.y) / max(r, 0.001);
    float eqBlend = pow(1.0 - smoothstep(0.0, 0.88, absY), 1.35);
    float outerR = mix(1.30, 1.62, eqBlend);

    // Subtle broad orbital gas streaks matching main disc motion (stretched along angle, fwidth AA)
    float flowClock = uTime * 0.16 * uSpinSpeed * (1.0 + uDrainProgress * 0.65);
    float ph0 = fract(flowClock);
    float ph1 = fract(flowClock + 0.5);
    float blend = abs(ph0 * 2.0 - 1.0);
    float dirSign = sign(p.y + 0.0001);
    float shear0 = ph0 * 0.65 * dirSign;
    float shear1 = ph1 * 0.65 * dirSign;

    vec2 fDir0 = vec2(cos(ang - shear0), sin(ang - shear0));
    vec2 fDir1 = vec2(cos(ang - shear1), sin(ang - shear1));

    // Low-frequency polar noise stretched tangentially along orbital arc (radial ~2.8x vs angular ~1.1x)
    float rWarp0 = fbm4(fDir0 * 1.10 + vec2(r * 2.6, 1.4));
    float rWarp1 = fbm4(fDir1 * 1.10 + vec2(r * 2.6, 1.4));
    float rWarp = mix(rWarp0, rWarp1, blend);

    float str0 = fbm4(fDir0 * 1.35 + vec2(r * 3.1 + rWarp0 * 0.6, 2.7));
    float str1 = fbm4(fDir1 * 1.35 + vec2(r * 3.1 + rWarp1 * 0.6, 2.7));
    float fStreak = smoothstep(0.28, 0.74, mix(str0, str1, blend));
    float aaStreak = 1.0 - smoothstep(0.08, 0.28, fwR * 3.1);
    float streaks = mix(1.0, 0.84 + 0.32 * fStreak, aaStreak); // subtle ±16% streak modulation

    float innerEdge = smoothstep(0.996, 1.024, r);
    float outerSoft = mix(1.05, 1.12, eqBlend) + (rWarp - 0.5) * 0.03;
    float outerEdge = 1.0 - smoothstep(outerSoft, outerR + (rWarp - 0.5) * 0.04, r);
    float archBand = innerEdge * outerEdge;
    if (archBand <= 0.004) discard;

    // Unmistakable smooth horizontal Doppler beaming (left ×1.6 -> #FFF1D0, right ×0.5 -> #B83A0A)
    float horizNorm = clamp(-p.x / max(r, 0.001), -1.0, 1.0);
    float tLeft = smoothstep(-0.04, 0.78, horizNorm);
    float tRight = smoothstep(-0.04, 0.78, -horizNorm);

    vec3 archGold = vec3(1.0, 0.761, 0.290);    // #FFC24A
    vec3 archAmber = vec3(1.0, 0.604, 0.122);   // #FF9A1F
    vec3 archWhite = vec3(1.0, 0.945, 0.816);   // #FFF1D0
    vec3 archRed = vec3(0.722, 0.227, 0.039);   // #B83A0A

    vec3 baseCol = mix(archGold, archAmber, smoothstep(1.03, outerR * 0.88, r));
    baseCol = mix(baseCol, archWhite, tLeft * 0.62);
    baseCol = mix(baseCol, archRed, tRight * 0.72);

    float dopplerPower = mix(1.0, 1.60, tLeft) * mix(1.0, 0.50, tRight);
    // Warmest/brightest at top-center, tapering slightly smoothly into disc sides; bottom identical at ~50%
    float topVsBottom = mix(0.50, 1.00, isTop);
    float poleCurve = mix(1.0, 0.78, eqBlend);

    vec3 col = baseCol * 0.88 * topVsBottom * poleCurve * dopplerPower * streaks * uDiscBrightness;
    col += uFlareColor * uFlareIntensity * archBand * 1.1;

    float alpha = clamp(archBand * mix(0.54, 0.92, isTop) * uOpacity, 0.0, 1.0);
    if (alpha <= 0.004) discard;

    gl_FragColor = vec4(col, alpha);
  }
`

// Layer 2 & 3: Razor-thin primary photon ring (R..1.04R) + second photon echo ring (1.06R)
// Brightest at the top (#FFF6E4) and fading softly toward the bottom, occluded behind front disc
const photonRingsFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uSpinSpeed;
  uniform float uDiscBrightness;
  uniform vec3 uFlareColor;
  uniform float uFlareIntensity;
  uniform float uDrainProgress;

  varying vec2 vUv;

  ${GLSL_NOISE}

  void main() {
    if (uOpacity <= 0.004) discard;

    // Quad spans [-1.35R .. +1.35R], normalized in units of R
    vec2 p = (vUv - vec2(0.5)) * 2.7;
    float r = length(p);
    if (r < 0.97 || r > 1.24) discard;

    float ang = atan(p.y, p.x);
    vec2 ringLoop = vec2(cos(ang - uTime * 0.28 * uSpinSpeed), sin(ang - uTime * 0.28 * uSpinSpeed));
    float shimmer = 0.93 + 0.07 * noise2(ringLoop * 3.5 + vec2(uTime * 0.14));

    // Circumferential asymmetry: brightest at top (+Y), fading softly toward bottom (-Y), stronger left/right Doppler
    float sinTheta = p.y / max(r, 0.001);
    float topBrightness = mix(0.28, 1.0, smoothstep(-0.82, 0.48, sinTheta));
    float leftBias = mix(0.54, 1.38, smoothstep(-0.78, 0.78, -p.x / max(r, 0.001)));

    // Layer 2: Primary Photon Ring spanning R -> 1.038R (1.5%-4% of R, peak centered at 1.018R)
    float ring1 = exp(-pow((r - 1.018) / 0.014, 2.0));
    float radialMix1 = smoothstep(0.996, 1.038, r);
    vec3 warmWhite = vec3(1.0, 0.965, 0.894); // #FFF6E4
    vec3 ringGold = vec3(1.0, 0.851, 0.541);  // #FFD98A
    vec3 hdrRing1 = mix(warmWhite, ringGold, radialMix1) * (1.48 * uDiscBrightness);

    // Layer 3: Second Photon Ring echo at 1.058R (~30% brightness, #FFE7B8)
    float ring2 = exp(-pow((r - 1.058) / 0.010, 2.0)) * 0.30;
    vec3 ringEchoCol = vec3(1.0, 0.906, 0.722) * (1.15 * uDiscBrightness); // #FFE7B8

    vec3 combined = (hdrRing1 * ring1 + ringEchoCol * ring2) * topBrightness * leftBias;
    combined *= shimmer * (1.0 + uDrainProgress * 0.45);
    combined += uFlareColor * (ring1 + ring2) * uFlareIntensity * 1.4;

    float alpha = clamp((ring1 * 0.96 + ring2 * 0.68) * topBrightness * uOpacity, 0.0, 1.0);
    if (alpha <= 0.004) discard;

    gl_FragColor = vec4(combined, alpha);
  }
`

// Volumetric 5-Band Tilted Accretion Disc (1.01R -> 5.0R)
// Pure white-hot contact at photon ring -> #FFF6E4 -> #FFD98A -> #FF9A1F -> #E8590C -> #8A1F0A -> 0
// Broad differential noise streaks (±20% variation, zero moiré via fwidth), ragged last-25% outer fade
const accretionDiscFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uRadius;
  uniform float uSpinSpeed;
  uniform float uDiscBrightness;
  uniform vec3 uFlareColor;
  uniform float uFlareIntensity;
  uniform float uDrainProgress;

  varying vec2 vLocalPos;
  varying float vLayer;

  ${GLSL_NOISE}

  void main() {
    float rPhys = length(vLocalPos) / uRadius;
    float ang = atan(vLocalPos.y, vLocalPos.x);
    // Map compact [1.01R..2.65R] world ring (~2.6 shadow-widths total) cleanly to 5-band scale [1.0..5.0]
    float r = 1.0 + ((rPhys - 1.01) / 1.64) * 4.0;

    // Uniform fwidth() outside conditional discards for clean WebGL2 derivatives
    float fwRadius = fwidth(r);
    if (uOpacity <= 0.004 || rPhys < 1.006 || rPhys > 2.68) discard;

    // Broad rotational polar fBm noise stretched along the orbital angle (±15%..±20% modulation, zero moiré)
    float kepler = 1.0 / pow(max(r, 1.02), 1.08);
    float flowClock = uTime * 0.17 * uSpinSpeed * (1.0 + uDrainProgress * 0.75);
    float ph0 = fract(flowClock);
    float ph1 = fract(flowClock + 0.5);
    float cycleBlend = abs(ph0 * 2.0 - 1.0);

    float twist0 = ph0 * (0.58 + 1.35 * kepler);
    float twist1 = ph1 * (0.58 + 1.35 * kepler);
    vec2 dir0 = vec2(cos(ang - twist0), sin(ang - twist0));
    vec2 dir1 = vec2(cos(ang - twist1), sin(ang - twist1));

    // Radial factor (~2.0..2.6) vs low angular factor (~1.0..1.6) stretches eddies cleanly into orbital streaks
    float nBroad0 = fbm4(dir0 * 0.95 + vec2(r * 1.15, 1.5));
    float nBroad1 = fbm4(dir1 * 0.95 + vec2(r * 1.15, 1.5));
    float nBroad = mix(nBroad0, nBroad1, cycleBlend);

    float nStreak0 = fbm4(dir0 * 1.55 + vec2(r * 2.25 + nBroad0 * 0.85, -nBroad0 * 0.55));
    float nStreak1 = fbm4(dir1 * 1.55 + vec2(r * 2.25 + nBroad1 * 0.85, -nBroad1 * 0.55));
    float nStreak = mix(nStreak0, nStreak1, cycleBlend);

    float streakMix = smoothstep(0.28, 0.74, nBroad * 0.42 + nStreak * 0.58);
    float aaStreak = 1.0 - smoothstep(0.28, 0.84, fwRadius * 2.2);
    // Modulate cleanly by ±18% (0.82 .. 1.18) with organic non-periodic breakup
    float streakMod = mix(1.0, 0.82 + 0.36 * streakMix, aaStreak);

    // High-contrast 5-band radial gradient (1.0R -> 5.0R) with pure white shadow contact
    vec3 cWhiteHot    = vec3(1.0, 0.965, 0.894); // #FFF6E4 (1.0R -> 1.8R)
    vec3 cGold        = vec3(1.0, 0.851, 0.541); // #FFD98A (1.8R -> 2.5R)
    vec3 cAmber       = vec3(1.0, 0.604, 0.122); // #FF9A1F (2.5R -> 3.5R)
    vec3 cBurntOrange = vec3(0.910, 0.349, 0.047); // #E8590C (3.5R -> 4.3R)
    vec3 cDeepRed     = vec3(0.541, 0.122, 0.039); // #8A1F0A (4.3R -> 5.0R)

    vec3 baseCol = mix(cWhiteHot, cGold, smoothstep(1.35, 2.05, r));
    baseCol = mix(baseCol, cAmber, smoothstep(2.15, 2.95, r));
    baseCol = mix(baseCol, cBurntOrange, smoothstep(3.10, 3.90, r));
    baseCol = mix(baseCol, cDeepRed, smoothstep(4.00, 4.75, r));

    // Darken the outer 40% (3.0R -> 5.0R) so white-gold core pops against rich darker red-orange rim
    float outerDarken = mix(1.0, 0.28, smoothstep(2.90, 4.70, r));
    baseCol *= streakMod * outerDarken;

    // Unmistakable smooth horizontal Doppler beaming (left ×1.6 -> #FFF1D0, right ×0.5 -> #B83A0A)
    float horizNorm = clamp(-vLocalPos.x / max(rPhys * uRadius, 0.001), -1.0, 1.0);
    float tLeft = smoothstep(-0.04, 0.78, horizNorm);
    float tRight = smoothstep(-0.04, 0.78, -horizNorm);

    vec3 cDopplerWhite = vec3(1.0, 0.945, 0.816); // #FFF1D0
    vec3 cDopplerRed   = vec3(0.722, 0.227, 0.039); // #B83A0A

    baseCol = mix(baseCol, max(baseCol, cDopplerWhite), tLeft * 0.62 * (1.0 - smoothstep(2.5, 4.6, r)));
    baseCol = mix(baseCol, cDopplerRed, tRight * 0.72);
    float beamIntensity = mix(1.0, 1.60, tLeft) * mix(1.0, 0.50, tRight);

    // Calibrated Bloom trigger strictly on inner white-hot crescent (1.0R -> 1.8R)
    float innerZone = smoothstep(1.88, 1.04, r);
    float discEnergy = mix(0.56, 1.15, innerZone);
    baseCol *= discEnergy * beamIntensity * uDiscBrightness * (1.0 + uDrainProgress * 0.35);
    baseCol += uFlareColor * uFlareIntensity * (0.35 + innerZone * 0.85);

    // Clean ragged outer fade over last 25% (3.75R -> 5.00R)
    float rRagged = r + (nBroad - 0.5) * 0.72 + (nStreak - 0.5) * 0.36;
    float outerFade = (1.0 - smoothstep(3.65, 4.92, rRagged)) * (1.0 - smoothstep(4.30, 5.00, r));
    float innerFade = smoothstep(1.006, 1.030, rPhys);
    float verticalSoft = exp(-vLayer * vLayer * 1.45);

    float coreOpacity = mix(0.92, 0.99, smoothstep(3.4, 1.1, r));
    float alpha = clamp(innerFade * outerFade * coreOpacity * verticalSoft * uOpacity, 0.0, 1.0);
    if (alpha <= 0.004) discard;

    gl_FragColor = vec4(baseCol, alpha);
  }
`

// Procedural deep-space stars behind 1.08R..3.35R warped radially outward (1 / r)
// and stretched tangentially into crisp curved Einstein-ring arcs around the shadow
const lensedStarsFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;

  varying vec2 vUv;

  vec2 hash22(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.xx + p3.yz) * p3.zy);
  }

  vec3 starArcOctave(float ang, float rObs, float rSrc, float nAngCells, float nRadCells, float arcStretch, float threshold, float seedOffset) {
    float uAng = fract(ang / 6.2831853 + 1.0);
    float aCoord = uAng * nAngCells;
    float rCoord = rSrc * nRadCells;
    float ia = floor(aCoord);
    float ir = floor(rCoord);

    vec3 acc = vec3(0.0);
    for (int dy = -1; dy <= 1; dy++) {
      float cellR = ir + float(dy);
      for (int dx = -1; dx <= 1; dx++) {
        float rawA = ia + float(dx);
        float wrapA = mod(rawA + nAngCells, nAngCells);
        vec2 rnd = hash22(vec2(wrapA + seedOffset, cellR + seedOffset * 1.7));
        if (rnd.x > threshold) {
          vec2 jitter = hash22(vec2(wrapA * 1.9 + 5.1, cellR * 2.3 + 9.7));
          float starU = (rawA + 0.14 + 0.72 * jitter.x) / nAngCells;
          float starR = (cellR + 0.16 + 0.68 * jitter.y) / nRadCells;

          // Delicate razor-thin radial stroke stretched smoothly along tangent arc near the horizon
          float dR = rSrc - starR;
          float dAng = (starU - uAng) * 6.2831853 * max(rObs, 1.0);
          float d = length(vec2(dR / 0.0078, dAng / (0.011 * arcStretch)));
          float glow = exp(-d * d * 2.9);

          float twinkle = 0.86 + 0.14 * sin(uTime * (1.1 + jitter.x * 1.4) + jitter.y * 6.28);
          float bright = (0.42 + 0.68 * rnd.y) * twinkle;

          vec3 starCol = mix(vec3(0.945, 0.961, 0.976), vec3(0.729, 0.902, 0.992), jitter.x);
          starCol = mix(starCol, vec3(0.220, 0.741, 0.973), smoothstep(0.65, 0.95, rnd.y));
          starCol = mix(starCol, vec3(0.769, 0.710, 0.992), smoothstep(0.78, 0.98, jitter.y) * 0.60);

          acc = max(acc, starCol * glow * bright);
        }
      }
    }
    return acc;
  }

  void main() {
    if (uOpacity <= 0.004) discard;

    // Quad spans [-3.6R .. +3.6R]
    vec2 p = (vUv - vec2(0.5)) * 7.2;
    float r = length(p);
    if (r <= 1.03 || r >= 3.35) discard;

    // Smooth entry/exit across 1.08R -> 3.2R Einstein zone (no confetti clutter)
    float zoneMask = smoothstep(1.04, 1.12, r) * (1.0 - smoothstep(2.65, 3.30, r));
    if (zoneMask <= 0.004) discard;

    // Radial 1 / r deflection + fewer, longer delicate curved arcs top & bottom thinning smoothly with distance
    float rSrc = r - (0.62 / max(r, 1.08)) * smoothstep(1.03, 1.24, r);
    float ang = atan(p.y, p.x);
    float arcStretch = 1.0 + 18.0 * pow(smoothstep(2.90, 1.08, r), 1.90);

    vec3 stars = vec3(0.0);
    stars = max(stars, starArcOctave(ang, r, rSrc, 8.0, 2.1, arcStretch, 0.64, 2.3));
    stars = max(stars, starArcOctave(ang, r, rSrc, 13.0, 3.0, arcStretch * 0.92, 0.72, 6.1));

    // Keep bent star arcs strictly below Bloom threshold (0.72) so they stay needle-sharp
    vec3 col = stars * 0.56 * zoneMask * uOpacity;
    float alpha = clamp(max(col.r, max(col.g, col.b)), 0.0, 1.0);
    if (alpha <= 0.004) discard;

    gl_FragColor = vec4(col, alpha);
  }
`

// Layer 7 & 8: ~15% Warm Amber Halo (to 7R, #FF8A2A) + faint ~6% Violet Haze beyond it (#2B1B6B)
// Strictly bounded inside 9R so surrounding sky remains pure #02030A
const outerHalosFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uDiscBrightness;
  uniform vec3 uFlareColor;
  uniform float uFlareIntensity;

  varying vec2 vUv;

  void main() {
    if (uOpacity <= 0.004) discard;

    // Quad spans [-9.0R .. +9.0R], normalized in units of R
    vec2 p = (vUv - vec2(0.5)) * 18.0;
    float r = length(p);
    if (r >= 8.95) discard;

    // Elliptical fit hugging the compact 2.65R disc out cleanly to ~5.5R (zero screen-wide haze)
    float rEllip = length(vec2(p.x * 1.25, p.y * 1.85));
    float rWarmNorm = clamp((rEllip - 1.15) / 4.25, 0.0, 1.0);

    // ~14% perceptual warm amber halo (#FF8A2A) decaying cleanly around the disc
    float innerMask = smoothstep(0.96, 1.30, r);
    float warmHalo = pow(1.0 - rWarmNorm, 3.2) * innerMask * 0.044;
    vec3 warmCol = vec3(1.0, 0.541, 0.165); // #FF8A2A

    // Very faint ~6% perceptual violet haze (#2B1B6B) just beyond warm halo (3.8R -> 6.8R)
    float violetMask = smoothstep(3.4, 4.6, rEllip) * (1.0 - smoothstep(5.4, 7.0, r));
    float violetHaze = violetMask * (0.015 + 0.002 * sin(uTime * 0.8));
    vec3 violetCol = vec3(0.169, 0.106, 0.420); // #2B1B6B

    vec3 col = warmCol * warmHalo * uDiscBrightness + violetCol * violetHaze;
    col += uFlareColor * (warmHalo * 0.85) * uFlareIntensity;

    float alpha = clamp((warmHalo + violetHaze) * uOpacity, 0.0, 1.0);
    if (alpha <= 0.001) discard;

    gl_FragColor = vec4(col, alpha);
  }
`

// 180 inward-spiraling embers along tilted disc plane: #FF9A1F -> #FFF6E4, vanishing cleanly at R
const emberPointsVertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uRadius;
  uniform float uPixelRatio;
  uniform float uSpinSpeed;
  uniform float uDrainProgress;

  attribute float aAngle0;
  attribute float aSeed;
  attribute float aSpeed;
  attribute float aHeight;
  attribute float aSize;

  varying float vHeat;
  varying float vAlpha;

  void main() {
    float life = fract(uTime * aSpeed * (1.0 + uDrainProgress * 0.8) + aSeed);
    bool isOuterSpark = aSeed > 0.70;

    // Tightly confined sparks near disc plane (outer sparks drift briefly at 2.45R -> 2.85R and vanish fast)
    float rNorm = isOuterSpark
      ? mix(2.45, 2.85, pow(life, 0.72))
      : mix(2.60, 1.02, pow(life, 0.82));
    float rad = rNorm * uRadius;

    float theta = isOuterSpark
      ? aAngle0 + uTime * (0.20 + aSeed * 0.10) * uSpinSpeed + life * 0.35
      : aAngle0 + uTime * (0.38 + aSeed * 0.25) * uSpinSpeed + 6.5 * (1.0 / rNorm);
    vec3 pos = vec3(
      cos(theta) * rad,
      sin(theta) * rad,
      aHeight * (1.0 - life * 0.75) * 0.028 * uRadius
    );

    vHeat = isOuterSpark ? 0.12 : smoothstep(0.30, 0.92, life);
    float spawnFade = smoothstep(0.0, 0.14, life);
    float vanishFade = isOuterSpark ? (1.0 - smoothstep(0.55, 0.92, life)) : (1.0 - smoothstep(0.88, 1.0, life));
    vAlpha = spawnFade * vanishFade * (isOuterSpark ? 0.78 : (0.50 + 0.40 * aSeed));

    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPos;
    float distAtten = 22.0 / max(1.0, -mvPos.z);
    gl_PointSize = clamp(aSize * (0.65 + vHeat * 0.25) * distAtten * uPixelRatio, 1.0, 4.4);
  }
`

const emberPointsFragmentShader = /* glsl */ `
  uniform float uOpacity;
  uniform float uDiscBrightness;
  uniform vec3 uFlareColor;
  uniform float uFlareIntensity;

  varying float vHeat;
  varying float vAlpha;

  void main() {
    if (uOpacity <= 0.004 || vAlpha <= 0.004) discard;
    vec2 p = gl_PointCoord - vec2(0.5);
    float d = length(p) * 2.0;
    if (d >= 1.0) discard;

    float core = exp(-d * d * 6.5);
    vec3 orange = vec3(1.0, 0.604, 0.122);  // #FF9A1F
    vec3 whiteHot = vec3(1.0, 0.965, 0.894); // #FFF6E4
    vec3 col = mix(orange * 1.15, whiteHot * 1.65, vHeat) * uDiscBrightness;
    col += uFlareColor * uFlareIntensity;

    float alpha = clamp(core * vAlpha * uOpacity, 0.0, 1.0);
    if (alpha <= 0.004) discard;

    gl_FragColor = vec4(col, alpha);
  }
`

export default function BlackHole() {
  const rootRef = useRef(null)
  const billboardRef = useRef(null)

  const shadowMatRef = useRef(null)
  const lensedStarsMatRef = useRef(null)
  const lensedArchMatRef = useRef(null)
  const photonRingsMatRef = useRef(null)
  const discMatRef = useRef(null)
  const halosMatRef = useRef(null)
  const embersMatRef = useRef(null)

  const contactPos = useMemo(() => STOP_BY_ID.contact.sectionPos, [])

  const resources = useMemo(() => {
    // Layer 1: Pure flat #000000 circular shadow with 1px crisp AA edge (0 -> R)
    const shadowGeo = new THREE.PlaneGeometry(R * 2.1, R * 2.1)
    // Layer 1b: Geometrically symmetric Lensed Accretion Arch behind the shadow
    const lensedArchGeo = new THREE.PlaneGeometry(R * 5.6, R * 5.6)
    // Layer 2 & 3: Camera-facing quad covering up to 1.35R cleanly
    const photonRingsGeo = new THREE.PlaneGeometry(R * 2.7, R * 2.7)
    // Sleek compact volumetric accretion disc spanning ~2.6 shadow-widths across (1.01R -> 2.65R radius = 5.3R full width)
    const discGeo = createTaperedDiscGeometry(DISC_INNER_PHYS * R, DISC_OUTER_PHYS * R, 128, 6)
    // Gravitational star-bending quad covering 1.04R -> 3.45R behind shadow & disc
    const lensedStarsGeo = new THREE.PlaneGeometry(R * 7.2, R * 7.2)
    // Layer 7 & 8: ~15% warm amber halo to 7R + faint ~6% violet haze beyond (9R)
    const halosGeo = new THREE.PlaneGeometry(R * 18.0, R * 18.0)

    // Deterministic 180 inward-spiraling embers
    const dummyPos = new Float32Array(EMBER_COUNT * 3)
    const angles = new Float32Array(EMBER_COUNT)
    const seeds = new Float32Array(EMBER_COUNT)
    const speeds = new Float32Array(EMBER_COUNT)
    const heights = new Float32Array(EMBER_COUNT)
    const sizes = new Float32Array(EMBER_COUNT)

    let rng = 9283741
    const nextRand = () => {
      rng = (rng * 1664525 + 1013904223) >>> 0
      return rng / 4294967296
    }

    for (let i = 0; i < EMBER_COUNT; i++) {
      angles[i] = nextRand() * Math.PI * 2
      seeds[i] = nextRand()
      speeds[i] = 0.11 + nextRand() * 0.12
      heights[i] = (nextRand() - 0.5) * 1.4
      sizes[i] = 0.9 + nextRand() * 1.0
    }

    const embersGeo = new THREE.BufferGeometry()
    embersGeo.setAttribute('position', new THREE.BufferAttribute(dummyPos, 3))
    embersGeo.setAttribute('aAngle0', new THREE.BufferAttribute(angles, 1))
    embersGeo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1))
    embersGeo.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1))
    embersGeo.setAttribute('aHeight', new THREE.BufferAttribute(heights, 1))
    embersGeo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1))
    // Keep frustum bounding sphere generous so rotated & outer GPU embers never frustum-cull prematurely
    embersGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), R * 6.5)

    const flareColorInit = new THREE.Color('#38bdf8')

    return {
      shadowGeo,
      lensedStarsGeo,
      lensedArchGeo,
      photonRingsGeo,
      discGeo,
      halosGeo,
      embersGeo,
      shadowUniforms: {
        uOpacity: { value: 0 },
      },
      lensedStarsUniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
      },
      lensedArchUniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uSpinSpeed: { value: 1.0 },
        uDiscBrightness: { value: 1.0 },
        uFlareColor: { value: flareColorInit.clone() },
        uFlareIntensity: { value: 0.0 },
        uDrainProgress: { value: 0.0 },
      },
      photonUniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uSpinSpeed: { value: 1.0 },
        uDiscBrightness: { value: 1.0 },
        uFlareColor: { value: flareColorInit.clone() },
        uFlareIntensity: { value: 0.0 },
        uDrainProgress: { value: 0.0 },
      },
      discUniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uRadius: { value: R },
        uSpinSpeed: { value: 1.0 },
        uDiscBrightness: { value: 1.0 },
        uFlareColor: { value: flareColorInit.clone() },
        uFlareIntensity: { value: 0.0 },
        uDrainProgress: { value: 0.0 },
      },
      halosUniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uDiscBrightness: { value: 1.0 },
        uFlareColor: { value: flareColorInit.clone() },
        uFlareIntensity: { value: 0.0 },
      },
      embersUniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uRadius: { value: R },
        uPixelRatio: { value: 1 },
        uSpinSpeed: { value: 1.0 },
        uDiscBrightness: { value: 1.0 },
        uFlareColor: { value: flareColorInit.clone() },
        uFlareIntensity: { value: 0.0 },
        uDrainProgress: { value: 0.0 },
      },
    }
  }, [])

  // Dispose all geometries & materials on unmount
  useEffect(() => {
    const sMat = shadowMatRef.current
    const lsMat = lensedStarsMatRef.current
    const laMat = lensedArchMatRef.current
    const pMat = photonRingsMatRef.current
    const dMat = discMatRef.current
    const hMat = halosMatRef.current
    const eMat = embersMatRef.current

    return () => {
      resources.shadowGeo.dispose()
      resources.lensedStarsGeo.dispose()
      resources.lensedArchGeo.dispose()
      resources.photonRingsGeo.dispose()
      resources.discGeo.dispose()
      resources.halosGeo.dispose()
      resources.embersGeo.dispose()

      sMat?.dispose()
      lsMat?.dispose()
      laMat?.dispose()
      pMat?.dispose()
      dMat?.dispose()
      hMat?.dispose()
      eMat?.dispose()
    }
  }, [resources])

  useFrame((state) => {
    const time = state.clock.elapsedTime
    const { act } = usePortfolioStore.getState()
    const isMobile = state.size.width < 768

    if (act < 5 || isMobile) {
      if (rootRef.current) rootRef.current.visible = false
      return
    }

    const u = scrollProgressRef.current
    const visibility = THREE.MathUtils.smoothstep(u, 0.85, 0.96)
    const shouldRender = visibility > 0.004

    if (rootRef.current) {
      rootRef.current.visible = shouldRender
    }

    if (!shouldRender) return

    if (billboardRef.current) {
      billboardRef.current.quaternion.copy(state.camera.quaternion)
    }

    const dpr = Math.min(state.viewport.dpr || 1, 1.5)
    const ctrl = blackHoleUniformsRef.current

    if (shadowMatRef.current) {
      shadowMatRef.current.uniforms.uOpacity.value = visibility
    }
    if (lensedStarsMatRef.current) {
      lensedStarsMatRef.current.uniforms.uTime.value = time
      lensedStarsMatRef.current.uniforms.uOpacity.value = visibility
    }
    if (lensedArchMatRef.current) {
      const uni = lensedArchMatRef.current.uniforms
      uni.uTime.value = time
      uni.uOpacity.value = visibility
      uni.uSpinSpeed.value = ctrl.spinSpeed
      uni.uDiscBrightness.value = ctrl.discBrightness
      uni.uFlareColor.value.copy(ctrl.flareColor)
      uni.uFlareIntensity.value = ctrl.flareIntensity
      uni.uDrainProgress.value = ctrl.drainProgress
    }
    if (photonRingsMatRef.current) {
      const uni = photonRingsMatRef.current.uniforms
      uni.uTime.value = time
      uni.uOpacity.value = visibility
      uni.uSpinSpeed.value = ctrl.spinSpeed
      uni.uDiscBrightness.value = ctrl.discBrightness
      uni.uFlareColor.value.copy(ctrl.flareColor)
      uni.uFlareIntensity.value = ctrl.flareIntensity
      uni.uDrainProgress.value = ctrl.drainProgress
    }
    if (discMatRef.current) {
      const uni = discMatRef.current.uniforms
      uni.uTime.value = time
      uni.uOpacity.value = visibility
      uni.uSpinSpeed.value = ctrl.spinSpeed
      uni.uDiscBrightness.value = ctrl.discBrightness
      uni.uFlareColor.value.copy(ctrl.flareColor)
      uni.uFlareIntensity.value = ctrl.flareIntensity
      uni.uDrainProgress.value = ctrl.drainProgress
    }
    if (halosMatRef.current) {
      const uni = halosMatRef.current.uniforms
      uni.uTime.value = time
      uni.uOpacity.value = visibility
      uni.uDiscBrightness.value = ctrl.discBrightness
      uni.uFlareColor.value.copy(ctrl.flareColor)
      uni.uFlareIntensity.value = ctrl.flareIntensity
    }
    if (embersMatRef.current) {
      const uni = embersMatRef.current.uniforms
      uni.uTime.value = time
      uni.uOpacity.value = visibility
      uni.uPixelRatio.value = dpr
      uni.uSpinSpeed.value = ctrl.spinSpeed
      uni.uDiscBrightness.value = ctrl.discBrightness
      uni.uFlareColor.value.copy(ctrl.flareColor)
      uni.uFlareIntensity.value = ctrl.flareIntensity
      uni.uDrainProgress.value = ctrl.drainProgress
    }
  })

  return (
    <group
      ref={rootRef}
      name="black-hole"
      position={contactPos}
      visible={false}
    >
      {/* Camera-aligned Shadow (0..R), Dual Photon Rings (R..1.06R) & Outer Halos (5.3R) */}
      <group ref={billboardRef}>
        {/* Gravitationally deflected & tangentially stretched Einstein-arc background stars (1.1R -> 3.2R) */}
        <mesh
          geometry={resources.lensedStarsGeo}
          position={[0, 0, -0.48]}
          renderOrder={0}
        >
          <shaderMaterial
            ref={lensedStarsMatRef}
            uniforms={resources.lensedStarsUniforms}
            vertexShader={planeVertexShader}
            fragmentShader={lensedStarsFragmentShader}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            toneMapped={false}
          />
        </mesh>

        {/* Layer 7: Tight Warm Halo hugging disc behind shadow */}
        <mesh
          geometry={resources.halosGeo}
          position={[0, 0, -0.35]}
          renderOrder={1}
        >
          <shaderMaterial
            ref={halosMatRef}
            uniforms={resources.halosUniforms}
            vertexShader={planeVertexShader}
            fragmentShader={outerHalosFragmentShader}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            toneMapped={false}
          />
        </mesh>

        {/* Layer 1b: Camera-aligned Lensed Accretion Arch behind the #000000 shadow */}
        <mesh
          geometry={resources.lensedArchGeo}
          position={[0, 0, -0.06]}
          rotation={[0, 0, DISC_ROLL_RAD]}
          renderOrder={1}
        >
          <shaderMaterial
            ref={lensedArchMatRef}
            uniforms={resources.lensedArchUniforms}
            vertexShader={planeVertexShader}
            fragmentShader={lensedArchFragmentShader}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            toneMapped={false}
          />
        </mesh>

        {/* Layer 1: Pure flat #000000 event horizon disc (0..R) with crisp 1px subpixel anti-alias edge */}
        <mesh geometry={resources.shadowGeo} position={[0, 0, 0]} renderOrder={2}>
          <shaderMaterial
            ref={shadowMatRef}
            uniforms={resources.shadowUniforms}
            vertexShader={planeVertexShader}
            fragmentShader={shadowFragmentShader}
            transparent
            depthWrite
            toneMapped={false}
          />
        </mesh>

        {/* Layer 2 & 3: Photon ring rendered BEFORE tilted front disc so front plasma overlaps cleanly */}
        <mesh
          geometry={resources.photonRingsGeo}
          position={[0, 0, 0.015]}
          renderOrder={3}
        >
          <shaderMaterial
            ref={photonRingsMatRef}
            uniforms={resources.photonUniforms}
            vertexShader={planeVertexShader}
            fragmentShader={photonRingsFragmentShader}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            toneMapped={false}
          />
        </mesh>
      </group>

      {/* Center-aligned ~78° Sleek Accretion Disc (~2.6 shadow-widths across) + ~56 Tight Sparks */}
      <group rotation={[0, 0, DISC_ROLL_RAD]} position={[0, R * 0.08, 0]}>
        <group rotation={[-DISC_TILT_RAD, 0, 0]} scale={[1, 0.74, 1]}>
          <mesh geometry={resources.discGeo} renderOrder={5}>
            <shaderMaterial
              ref={discMatRef}
              uniforms={resources.discUniforms}
              vertexShader={discVertexShader}
              fragmentShader={accretionDiscFragmentShader}
              transparent
              depthWrite={false}
              depthTest
              side={THREE.DoubleSide}
              toneMapped={false}
            />
          </mesh>

          <points geometry={resources.embersGeo} frustumCulled={false} renderOrder={6}>
            <shaderMaterial
              ref={embersMatRef}
              uniforms={resources.embersUniforms}
              vertexShader={emberPointsVertexShader}
              fragmentShader={emberPointsFragmentShader}
              transparent
              depthWrite={false}
              depthTest
              blending={THREE.AdditiveBlending}
              toneMapped={false}
            />
          </points>
        </group>
      </group>
    </group>
  )
}
