import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import {
  departureProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'
import { getPrefersReducedMotion } from '../../utils/reducedMotion'
import {
  buildDepartureWarpedLut,
  createDepartureCurve,
  sampleDepartureProbePose,
  smoothstep,
} from './departurePath'

const SCRATCH_POS = new THREE.Vector3()
const SCRATCH_QUAT = new THREE.Quaternion()
const SCRATCH_TAN = new THREE.Vector3()
const WORLD_UP = new THREE.Vector3(0, 1, 0)
const SPHERE_RADIUS = 10.6
const HALO_RADIUS = SPHERE_RADIUS * 1.45

const sharedNoiseGLSL = /* glsl */ `
  // WebGL2-safe hash (zero sin precision artifacts)
  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float noise2D(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash12(i);
    float b = hash12(i + vec2(1.0, 0.0));
    float c = hash12(i + vec2(0.0, 1.0));
    float d = hash12(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float fbm3(vec2 p) {
    float v = 0.0;
    float a = 0.54;
    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
    for (int i = 0; i < 3; i++) {
      v += a * noise2D(p);
      p = rot * p * 2.02 + vec2(2.7, 3.9);
      a *= 0.48;
    }
    return v;
  }

  // Stark destination universe: pitch-black #010205 void, faint #2A0A06 CMB glow, 7 dim distant pinpoints
  vec3 sampleDestinationVoid(vec2 uvDest, float t) {
    vec3 colVoid = vec3(0.0003, 0.0006, 0.0015); // linear #010205

    float cmbNoise = fbm3(uvDest * 1.9 + vec2(t * 0.005, -t * 0.004));
    float rDest = length(uvDest);
    float cmbMask = smoothstep(0.32, 0.90, cmbNoise) * (1.0 - smoothstep(0.55, 1.05, rDest));
    vec3 colCmb = vec3(0.020, 0.0028, 0.0016) * cmbMask; // subtle linear #2A0A06

    // Explicit sparse 7 ultra-distant microscopic pinpoints (never soft bokeh blobs)
    float stars = 0.0;
    stars += exp(-dot(uvDest - vec2(-0.34,  0.22), uvDest - vec2(-0.34,  0.22)) * 48000.0) * 0.72;
    stars += exp(-dot(uvDest - vec2( 0.41,  0.14), uvDest - vec2( 0.41,  0.14)) * 58000.0) * 0.56;
    stars += exp(-dot(uvDest - vec2(-0.18, -0.36), uvDest - vec2(-0.18, -0.36)) * 54000.0) * 0.62;
    stars += exp(-dot(uvDest - vec2( 0.24, -0.28), uvDest - vec2( 0.24, -0.28)) * 66000.0) * 0.50;
    stars += exp(-dot(uvDest - vec2( 0.05,  0.48), uvDest - vec2( 0.05,  0.48)) * 62000.0) * 0.46;
    stars += exp(-dot(uvDest - vec2(-0.52, -0.06), uvDest - vec2(-0.52, -0.06)) * 72000.0) * 0.44;
    stars += exp(-dot(uvDest - vec2( 0.55, -0.11), uvDest - vec2( 0.55, -0.11)) * 76000.0) * 0.40;

    return colVoid + colCmb + vec3(0.76, 0.85, 0.98) * stars;
  }

  // Crisp procedural source-universe stars sampled by warped polar coordinates
  vec3 sampleBentStars(vec2 skyUv) {
    vec2 cell = floor(skyUv);
    vec2 f = fract(skyUv) - 0.5;
    float h = hash12(cell);
    vec2 off = (vec2(hash12(cell + 5.3), hash12(cell + 11.7)) - 0.5) * 0.62;
    float d2 = dot(f - off, f - off);
    float bright = step(0.915, h) * exp(-d2 * 44.0) * (0.45 + 0.55 * fract(h * 17.3));
    vec3 tint = mix(vec3(0.918, 0.957, 1.0), vec3(1.0, 0.914, 0.690), fract(h * 9.1));
    return tint * bright;
  }

  float ringBand(float x, float center, float width) {
    return exp(-pow((x - center) / max(0.001, width), 2.0));
  }
`

// ---------------------------------------------------------------------------
// 1. Approach: True Dual-Sky Analytical Lensing Sphere (0.68 -> 0.735)
// ---------------------------------------------------------------------------
const sphereVertexShader = /* glsl */ `
  varying vec3 vWorldPos;
  varying vec3 vViewNormal;

  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vViewNormal = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`

// Maps incoming view ray V to impact parameter b = length(cross(ro, rd)) / R
const throatSphereFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform vec3 uCenterWorld;
  uniform float uSphereRadius;

  varying vec3 vWorldPos;
  varying vec3 vViewNormal;

  ${sharedNoiseGLSL}

  void main() {
    if (uOpacity <= 0.004) discard;

    vec3 ro = cameraPosition - uCenterWorld;
    vec3 rd = normalize(vWorldPos - cameraPosition);
    // Exact analytical impact parameter normalized to throat radius R
    float b = length(cross(ro, rd)) / max(0.001, uSphereRadius);

    // Fisheye destination coordinates inside the throat (b < 1.0)
    vec2 disc = vViewNormal.xy;
    float r = length(disc);
    float k = 2.5;
    float rFish = atan(r * k) / atan(k);
    vec2 dir = r > 1e-4 ? disc / r : vec2(0.0);
    vec2 uvDest = dir * rFish;

    vec3 colDest = sampleDestinationVoid(uvDest, uTime);

    // Organic gravitational distortion & broken azimuthal lensing arcs (NO solid bullseye circles)
    float az = atan(vViewNormal.y, vViewNormal.x);
    vec2 azVec = vec2(cos(az), sin(az));
    float warpLow = fbm3(azVec * 1.9 + vec2(uTime * 0.05, -uTime * 0.04)) - 0.5;
    float warpHi = fbm3(azVec * 4.4 - vec2(uTime * 0.08, uTime * 0.03)) - 0.5;
    float bWarped = b + warpLow * 0.030 + warpHi * 0.011;

    vec3 colIce = vec3(0.812, 0.902, 1.0);   // #CFE6FF
    vec3 colPale = vec3(0.918, 0.957, 1.0);  // #EAF4FF
    vec3 colGold = vec3(1.0, 0.914, 0.690);  // #FFE9B0
    vec3 colViolet = vec3(0.482, 0.380, 1.0); // #7B61FF

    // Delicate uneven photon-sphere horizon shimmer (broken brightness around azimuth, never a painted ring)
    float rimBreak = smoothstep(0.20, 0.85, fbm3(azVec * 3.1 + vec2(2.4, -uTime * 0.09)));
    float rimEdge = ringBand(bWarped, 0.992, 0.0046) * (0.28 + 0.92 * rimBreak);
    vec3 rimCol = mix(colIce, colPale, rimBreak) * rimEdge;

    // 4 broken, asymmetric curved starlight lensing arcs at staggered radii & angles
    float arc1Mask = smoothstep(0.42, 0.86, sin(az * 2.0 + 0.7 + warpLow * 2.6)) * smoothstep(0.30, 0.82, fbm3(azVec * 3.8 + 1.2));
    float arc2Mask = smoothstep(0.46, 0.90, sin(az * 3.0 - 1.4 - warpLow * 2.2)) * smoothstep(0.34, 0.85, fbm3(azVec * 4.7 - 3.1));
    float arc3Mask = smoothstep(0.50, 0.92, cos(az * 2.0 + 2.3 + warpHi * 2.4));
    float arc4Mask = smoothstep(0.54, 0.95, sin(az * 4.0 + 0.9 - warpHi * 3.0));

    float a1R = ringBand(bWarped, 0.972, 0.0055);
    float a1B = ringBand(bWarped, 0.966, 0.0055);
    vec3 arc1 = vec3(a1R * 0.94, ringBand(bWarped, 0.969, 0.0055) * 0.96, a1B) * arc1Mask * 0.95;

    vec3 arc2 = mix(colGold, colIce, 0.45 + 0.55 * sin(az + uTime * 0.2)) * ringBand(bWarped, 0.942, 0.0075) * arc2Mask * 0.82;
    vec3 arc3 = mix(colIce, colViolet, 0.28) * ringBand(bWarped, 0.912, 0.0105) * arc3Mask * 0.58;
    vec3 arc4 = colPale * ringBand(bWarped, 0.884, 0.0085) * arc4Mask * 0.42;

    // Subtle glass-like caustic shimmer hugging the lensing rim zone
    float rimZone = smoothstep(0.84, 0.995, b);
    float caustic = pow(clamp(0.5 + 0.5 * sin(az * 9.0 + warpLow * 10.0 + (b - 0.92) * 38.0 - uTime * 1.1), 0.0, 1.0), 4.0);
    vec3 causticCol = mix(colIce, colGold, 0.35 + 0.35 * warpHi) * caustic * rimZone * 0.34;

    // Stretched tangential bent starlight arcs inside the lens band
    vec2 bentUv = vec2(az * 7.5 + warpLow * 1.4 + uTime * 0.04, 1.0 / max(0.08, 1.04 - b));
    vec3 rimSmear = sampleBentStars(bentUv) * rimZone * 0.65;

    vec3 col = colDest + rimCol * 0.92 + arc1 + arc2 + arc3 + arc4 + causticCol + rimSmear;
    gl_FragColor = vec4(col, uOpacity);
  }
`

// Exterior gravitational lensing halo (1.0 < b < 1.45): bends background stars tangentially into double arcs
const exteriorHaloFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform vec3 uCenterWorld;
  uniform float uSphereRadius;

  varying vec3 vWorldPos;
  varying vec3 vViewNormal;

  ${sharedNoiseGLSL}

  void main() {
    if (uOpacity <= 0.004) discard;

    vec3 ro = cameraPosition - uCenterWorld;
    vec3 rd = normalize(vWorldPos - cameraPosition);
    float b = length(cross(ro, rd)) / max(0.001, uSphereRadius);
    if (b < 0.99 || b > 1.46) discard;

    float az = atan(vViewNormal.y, vViewNormal.x);
    float outsideFade = (1.0 - smoothstep(1.12, 1.45, b)) * smoothstep(0.99, 1.025, b);

    // Tangential gravitational deflection ∝ 1 / (b - 0.92) stretching stars into curved mirrored double arcs
    float deflect = 1.0 / max(0.09, b - 0.92);
    vec2 primaryArc = vec2(az * 4.2 + deflect * 0.18, b * 14.0 - deflect * 0.45);
    vec2 mirrorArc = vec2((az + 3.14159265) * 4.2 - deflect * 0.18, b * 16.0 - deflect * 0.45);

    vec3 s1 = sampleBentStars(primaryArc) * 1.15;
    vec3 s2 = sampleBentStars(mirrorArc) * 0.55;
    float tightRim = exp(-pow((b - 1.015) / 0.032, 2.0)) * 0.35;

    vec3 col = (s1 + s2) * outsideFade + mix(vec3(0.918, 0.957, 1.0), vec3(1.0, 0.914, 0.690), 0.45) * tightRim;
    float alpha = clamp((length(s1 + s2) * 0.85 + tightRim) * outsideFade * uOpacity, 0.0, 0.92);
    if (alpha <= 0.003) discard;

    gl_FragColor = vec4(col, alpha);
  }
`

// ---------------------------------------------------------------------------
// 2. Throat Transit: Peripheral Concentric Einstein-Ring Repeats (0.73 -> 0.79)
// ---------------------------------------------------------------------------
const transitQuadVertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

// Placed behind ProbeJP01: dead-ahead dark destination void expands to fill screen while
// old star-filled universe compresses into concentric circular Einstein-ring repeats around edges
const transitLensFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uTransit;
  uniform float uAspect;

  varying vec2 vUv;

  ${sharedNoiseGLSL}

  void main() {
    if (uOpacity <= 0.004) discard;

    vec2 p = (vUv - 0.5) * vec2(uAspect, 1.0) * 2.0;
    float r = length(p);
    float az = atan(p.y, p.x);
    vec2 azVec = vec2(cos(az), sin(az));

    // Organic gravitational warp breaks up rigid circular symmetry
    float warpA = fbm3(azVec * 2.2 + vec2(uTime * 0.08, -uTransit * 2.0)) - 0.5;
    float warpB = fbm3(azVec * 5.0 - vec2(uTime * 0.12, uTransit * 3.1)) - 0.5;
    float rWarp = r + warpA * 0.068 + warpB * 0.024;

    // Expanding aperture radius: destination void opens from center -> fills whole screen
    float voidR = mix(0.22, 1.55, pow(clamp(uTransit, 0.0, 1.0), 1.25));
    float inVoid = 1.0 - smoothstep(voidR - 0.045, voidR + 0.035, rWarp);

    // Inside center opening: stark dark destination universe (#010205 + faint #2A0A06 + 7 dim pinpoints)
    vec2 uvDest = p / max(0.25, voidR) * 0.72;
    vec3 colDest = sampleDestinationVoid(uvDest, uTime);

    // Outside voidR: broken azimuthal starlight lensing arcs & glass-like caustics (NO solid target circles)
    float dEdge = max(0.001, rWarp - voidR);
    float logRho = -log(max(0.020, dEdge + 0.030)) * 1.38 - uTransit * 5.4;

    float arcMask1 = smoothstep(0.36, 0.88, sin(az * 2.0 + logRho * 1.15 + warpA * 4.2));
    float arcMask2 = smoothstep(0.42, 0.90, cos(az * 3.0 - logRho * 0.92 + warpB * 3.8));
    float arcBreak = smoothstep(0.25, 0.80, fbm3(vec2(azVec.x * 3.6 + logRho * 0.5, azVec.y * 3.6 - uTime * 0.1)));

    float streak1 = pow(0.5 + 0.5 * sin(logRho * 7.8 + warpA * 3.5 + uTime * 0.45), 14.0) * arcMask1 * arcBreak;
    float streak2 = pow(0.5 + 0.5 * sin(logRho * 13.0 - 1.4 + warpB * 3.2 - uTime * 0.35), 20.0) * arcMask2;

    // Subtle shimmering glass caustic ripples in peripheral warped space
    float caustic = pow(clamp(0.5 + 0.5 * sin(az * 8.0 + logRho * 3.4 + warpA * 6.5 - uTime * 0.9), 0.0, 1.0), 5.0) *
      (1.0 - smoothstep(voidR, voidR + 0.65, rWarp)) * smoothstep(voidR - 0.03, voidR + 0.04, rWarp);

    // Uneven broken crescent shimmer hugging the throat boundary (never a solid uniform hoop)
    float edgeBreak = smoothstep(0.22, 0.85, fbm3(azVec * 3.2 - vec2(uTransit * 2.0, uTime * 0.14)));
    float boundaryR = ringBand(rWarp, voidR + 0.008, 0.011) * edgeBreak;
    float boundaryG = ringBand(rWarp, voidR + 0.002, 0.010) * edgeBreak;
    float boundaryB = ringBand(rWarp, voidR - 0.005, 0.011) * edgeBreak;

    // Tangentially stretched starlight arcs wrapping organically around the throat
    vec2 bentSky1 = vec2(az * 5.6 + logRho * 0.55 + warpA * 1.2, logRho * 2.0);
    vec2 bentSky2 = vec2(az * 9.5 - logRho * 0.42 + 2.3 + warpB * 1.1, logRho * 2.8);
    vec3 oldStars = sampleBentStars(bentSky1) * 1.10 + sampleBentStars(bentSky2) * 0.58;

    vec3 colIce = vec3(0.812, 0.902, 1.0);    // #CFE6FF
    vec3 colPale = vec3(0.918, 0.957, 1.0);   // #EAF4FF
    vec3 colGold = vec3(1.0, 0.914, 0.690);   // #FFE9B0
    vec3 colViolet = vec3(0.482, 0.380, 1.0); // #7B61FF
    vec3 ringTint = mix(colIce, colGold, 0.45 + 0.45 * sin(az * 2.0 + logRho + warpA * 2.0));
    ringTint = mix(ringTint, colViolet, 0.22 * (1.0 - arcBreak));

    vec3 basePeripheral = vec3(0.0005, 0.0010, 0.0028);
    vec3 boundaryCol = vec3(boundaryR * 0.90, boundaryG * 0.96, boundaryB * 1.0) * 1.05;
    vec3 colPeriph =
      basePeripheral +
      ringTint * (streak1 * 0.85 + streak2 * 0.52) +
      mix(colPale, colGold, 0.3) * caustic * 0.55 +
      oldStars * (0.48 + 0.52 * smoothstep(voidR, voidR + 0.35, rWarp));

    vec3 col = mix(colPeriph, colDest, inVoid) + boundaryCol * (1.0 - uTransit * 0.30);
    gl_FragColor = vec4(col, uOpacity);
  }
`

// ---------------------------------------------------------------------------
// 3. Clean Exit: Broken Final Einstein Arc & Pure Additive Ice-Blue/White Lens Bloom
// ---------------------------------------------------------------------------
const exitRingFragmentShader = /* glsl */ `
  uniform float uProgress;
  uniform float uOpacity;
  varying vec2 vUv;

  ${sharedNoiseGLSL}

  void main() {
    if (uOpacity <= 0.004) discard;
    vec2 d = (vUv - 0.5) * 2.0;
    float r = length(d);
    if (r >= 1.0) discard;

    float az = atan(d.y, d.x);
    float azBreak = smoothstep(0.28, 0.88, fbm3(vec2(cos(az) * 2.6 + uProgress * 1.4, sin(az) * 2.6)));
    float ringR = mix(0.26, 0.98, uProgress);
    float thick = mix(0.016, 0.009, uProgress);
    float bandR = exp(-pow((r - (ringR + 0.005)) / thick, 2.0));
    float bandG = exp(-pow((r - ringR) / thick, 2.0));
    float bandB = exp(-pow((r - (ringR - 0.005)) / thick, 2.0));
    vec3 col = vec3(bandR * 0.76, bandG * 0.91, bandB * 1.0) * (0.45 + 0.75 * azBreak) * 1.15;
    float alpha = clamp(max(bandR, max(bandG, bandB)) * (1.0 - smoothstep(0.86, 1.0, r)) * uOpacity * 0.78, 0.0, 1.0);
    if (alpha <= 0.003) discard;
    gl_FragColor = vec4(col, alpha);
  }
`

const exitBloomVertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`

// Pure additive pale-blue / white radial lens bloom (#CFE6FF -> #FFFFFF) peaking cleanly at 0.765
// Tight radial falloff leaves screen corners pure #02030A ink-black (zero grey washout)
const exitBloomFragmentShader = /* glsl */ `
  uniform float uFlash;
  uniform float uAspect;
  varying vec2 vUv;

  void main() {
    if (uFlash <= 0.002) discard;

    vec2 p = (vUv - 0.5) * vec2(uAspect, 1.0) * 2.0;
    float r2 = dot(p, p);
    float r = sqrt(r2);

    // Hot white core + saturated pale-blue #8EC8FF -> #CFE6FF radial glow + razor-thin anamorphic flare
    float core = exp(-r2 * 18.0);
    float innerGlow = exp(-r2 * 5.8);
    float blueHalo = exp(-r2 * 2.65) * 0.28;
    float anamorphic = exp(-p.x * p.x * 2.2) * exp(-p.y * p.y * 58.0) * 0.95;
    float vertGlint = exp(-p.y * p.y * 12.0) * exp(-p.x * p.x * 95.0) * 0.32;

    vec3 colDeepBlue = vec3(0.42, 0.70, 1.0);    // rich sky-blue edge scatter
    vec3 colIceBlue = vec3(0.812, 0.902, 1.0);   // #CFE6FF
    vec3 colWhite = vec3(1.0, 1.0, 1.0);         // #FFFFFF

    vec3 col = mix(colDeepBlue, colIceBlue, clamp(innerGlow * 1.3 + anamorphic * 0.55, 0.0, 1.0));
    col = mix(col, colWhite, clamp(core * 1.45, 0.0, 1.0));

    float edgeClear = 1.0 - smoothstep(0.55, 1.38, r);
    float energy = (core * 2.15 + innerGlow * 0.76 + blueHalo + anamorphic + vertGlint) * uFlash * edgeClear;
    if (energy <= 0.002) discard;
    gl_FragColor = vec4(col * energy, 1.0);
  }
`

export default function DepartureWormhole() {
  const apertureGroupRef = useRef(null)
  const throatSphereMatRef = useRef(null)
  const haloMatRef = useRef(null)
  const transitQuadRef = useRef(null)
  const transitMatRef = useRef(null)
  const lightSilverRef = useRef(null)
  const lightBlueRef = useRef(null)
  const exitRingMeshRef = useRef(null)
  const exitRingMatRef = useRef(null)
  const bloomMeshRef = useRef(null)
  const bloomMatRef = useRef(null)

  const departureCurve = useMemo(() => createDepartureCurve(), [])
  const warpedLut = useMemo(() => buildDepartureWarpedLut(512, departureCurve), [departureCurve])

  const throatSphereUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uOpacity: { value: 0 },
      uCenterWorld: { value: new THREE.Vector3() },
      uSphereRadius: { value: SPHERE_RADIUS },
    }),
    [],
  )
  const haloUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uOpacity: { value: 0 },
      uCenterWorld: { value: new THREE.Vector3() },
      uSphereRadius: { value: SPHERE_RADIUS },
    }),
    [],
  )
  const transitUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uOpacity: { value: 0 },
      uTransit: { value: 0 },
      uAspect: { value: 1.6 },
    }),
    [],
  )
  const exitRingUniforms = useMemo(
    () => ({ uProgress: { value: 0 }, uOpacity: { value: 0 } }),
    [],
  )
  const bloomUniforms = useMemo(() => ({ uFlash: { value: 0 }, uAspect: { value: 1.6 } }), [])

  useEffect(() => {
    const mats = [
      throatSphereMatRef.current,
      haloMatRef.current,
      transitMatRef.current,
      exitRingMatRef.current,
      bloomMatRef.current,
    ]
    return () => {
      mats.forEach((m) => m?.dispose())
    }
  }, [])

  useFrame((state) => {
    const act = usePortfolioStore.getState().act
    const dep = act === 5 ? departureProgressRef.current : 0
    const active = act === 5 && !getPrefersReducedMotion() && dep >= 0.672 && dep <= 0.806
    const t = state.clock.elapsedTime

    // 1. Dual-Sky Analytical Lensing Sphere (0.675 -> 0.735, hero check at 0.70)
    const apertureOp = active
      ? smoothstep(0.675, 0.690, dep) * (1.0 - smoothstep(0.725, 0.736, dep))
      : 0.0
    if (apertureGroupRef.current) {
      apertureGroupRef.current.visible = apertureOp > 0.004
      if (apertureOp > 0.004) {
        sampleDepartureProbePose(departureCurve, warpedLut, 0.73, t, SCRATCH_POS, SCRATCH_QUAT, SCRATCH_TAN)
        const approachT = smoothstep(0.68, 0.735, dep)
        const swell = THREE.MathUtils.lerp(0.86, 1.55, Math.pow(approachT, 1.45))
        const effRadius = SPHERE_RADIUS * swell
        // Keep sphere center past ProbeJP01 + effRadius so the crystal front shell never occludes the probe
        apertureGroupRef.current.position.copy(SCRATCH_POS).addScaledVector(SCRATCH_TAN, effRadius + 8.5)
        apertureGroupRef.current.scale.setScalar(swell)
        if (throatSphereMatRef.current) {
          throatSphereMatRef.current.uniforms.uTime.value = t
          throatSphereMatRef.current.uniforms.uOpacity.value = apertureOp
          throatSphereMatRef.current.uniforms.uCenterWorld.value.copy(apertureGroupRef.current.position)
          throatSphereMatRef.current.uniforms.uSphereRadius.value = effRadius
        }
        if (haloMatRef.current) {
          haloMatRef.current.uniforms.uTime.value = t
          haloMatRef.current.uniforms.uOpacity.value = apertureOp
          haloMatRef.current.uniforms.uCenterWorld.value.copy(apertureGroupRef.current.position)
          haloMatRef.current.uniforms.uSphereRadius.value = effRadius
        }
      }
    }

    // 2. Throat Transit: Organic Warped Lensing Arcs (0.715 -> 0.774, hero check at 0.72)
    const transitOp = active
      ? smoothstep(0.718, 0.734, dep) * (1.0 - smoothstep(0.780, 0.798, dep))
      : 0.0
    if (transitQuadRef.current && transitMatRef.current) {
      transitQuadRef.current.visible = transitOp > 0.004
      if (transitOp > 0.004) {
        // Place camera-aligned lensing quad ~32 units ahead (safely behind ProbeJP01 ~7 units ahead)
        const dist = 32.0
        const aspect = state.size.width / Math.max(1, state.size.height)
        const halfH = dist * Math.tan(THREE.MathUtils.degToRad(state.camera.fov) * 0.5) * 1.12
        const halfW = halfH * aspect
        SCRATCH_TAN.set(0, 0, -1).applyQuaternion(state.camera.quaternion)
        transitQuadRef.current.position.copy(state.camera.position).addScaledVector(SCRATCH_TAN, dist)
        transitQuadRef.current.quaternion.copy(state.camera.quaternion)
        transitQuadRef.current.scale.set(halfW * 2.0, halfH * 2.0, 1)

        const uni = transitMatRef.current.uniforms
        uni.uTime.value = t
        uni.uOpacity.value = transitOp
        uni.uTransit.value = THREE.MathUtils.clamp((dep - 0.712) / 0.056, 0, 1)
        uni.uAspect.value = aspect
      }
    }

    // Crisp shifting pale-blue & silver rim reflections illuminating ProbeJP01 inside the passing Einstein rings
    if (lightSilverRef.current && lightBlueRef.current) {
      const washEnv = active
        ? smoothstep(0.69, 0.725, dep) * (1.0 - smoothstep(0.762, 0.774, dep))
        : 0.0
      if (washEnv > 0.004) {
        sampleDepartureProbePose(departureCurve, warpedLut, Math.min(dep, 0.785), t, SCRATCH_POS, SCRATCH_QUAT, SCRATCH_TAN)
        const shift = Math.sin(t * 3.8 + dep * 42.0)
        lightSilverRef.current.position.copy(SCRATCH_POS).addScaledVector(WORLD_UP, 2.2 + shift * 0.6)
        lightBlueRef.current.position.copy(SCRATCH_POS).addScaledVector(SCRATCH_TAN, 2.8).addScaledVector(WORLD_UP, -1.6 - shift * 0.5)
        lightSilverRef.current.intensity = washEnv * 6.2 * (0.85 + 0.15 * shift)
        lightBlueRef.current.intensity = washEnv * 5.8 * (0.85 - 0.15 * shift)
      } else {
        lightSilverRef.current.intensity = 0
        lightBlueRef.current.intensity = 0
      }
    }

    // 3. Clean Exit: Final Einstein ring & pure additive radial lens bloom peaking at 0.765 (0.756 -> 0.774)
    const exitP = THREE.MathUtils.clamp((dep - 0.786) / 0.018, 0, 1)
    const exitRingOp = active && dep >= 0.786 && dep <= 0.804 ? Math.sin(THREE.MathUtils.clamp((dep - 0.786) / 0.018, 0, 1) * Math.PI) : 0.0
    if (exitRingMeshRef.current && exitRingMatRef.current) {
      exitRingMeshRef.current.visible = exitRingOp > 0.004
      if (exitRingOp > 0.004) {
        SCRATCH_TAN.set(0, 0, -1).applyQuaternion(state.camera.quaternion)
        exitRingMeshRef.current.position.copy(state.camera.position).addScaledVector(SCRATCH_TAN, 5.5)
        exitRingMeshRef.current.quaternion.copy(state.camera.quaternion)
        const s = THREE.MathUtils.lerp(4.4, 24.0, exitP)
        exitRingMeshRef.current.scale.set(s, s, 1)
        exitRingMatRef.current.uniforms.uProgress.value = exitP
        exitRingMatRef.current.uniforms.uOpacity.value = exitRingOp
      }
    }

    const flash =
      active && dep >= 0.786 && dep <= 0.805
        ? Math.pow(Math.sin(THREE.MathUtils.clamp((dep - 0.786) / 0.019, 0, 1) * Math.PI), 1.45)
        : 0.0
    if (bloomMeshRef.current && bloomMatRef.current) {
      bloomMeshRef.current.visible = flash > 0.002
      bloomMatRef.current.uniforms.uFlash.value = flash
      bloomMatRef.current.uniforms.uAspect.value = state.size.width / Math.max(1, state.size.height)
    }
  })

  return (
    <group name="departure-wormhole">
      {/* 1. Dual-Sky Analytical Lensing Sphere (64x64, render behind foreground ProbeJP01) */}
      <group ref={apertureGroupRef} visible={false}>
        <mesh renderOrder={0}>
          <sphereGeometry args={[SPHERE_RADIUS, 64, 64]} />
          <shaderMaterial
            ref={throatSphereMatRef}
            vertexShader={sphereVertexShader}
            fragmentShader={throatSphereFragmentShader}
            uniforms={throatSphereUniforms}
            transparent
            depthWrite={false}
            toneMapped={false}
          />
        </mesh>
        {/* Exterior gravitational lensing halo (1.0 < b < 1.45) */}
        <mesh renderOrder={2}>
          <sphereGeometry args={[HALO_RADIUS, 64, 48]} />
          <shaderMaterial
            ref={haloMatRef}
            vertexShader={sphereVertexShader}
            fragmentShader={exteriorHaloFragmentShader}
            uniforms={haloUniforms}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            side={THREE.BackSide}
            toneMapped={false}
          />
        </mesh>
      </group>

      {/* 2. Peripheral Concentric Einstein-Ring Transit Backdrop (behind ProbeJP01) */}
      <mesh ref={transitQuadRef} frustumCulled={false} renderOrder={-1} visible={false}>
        <planeGeometry args={[1, 1]} />
        <shaderMaterial
          ref={transitMatRef}
          vertexShader={transitQuadVertexShader}
          fragmentShader={transitLensFragmentShader}
          uniforms={transitUniforms}
          transparent
          depthWrite={false}
          depthTest
          toneMapped={false}
        />
      </mesh>

      {/* Crisp pale-blue & silver rim lights reflecting passing Einstein rings onto ProbeJP01 */}
      <pointLight ref={lightSilverRef} color="#EAF4FF" intensity={0} distance={24} decay={1.4} />
      <pointLight ref={lightBlueRef} color="#9FD0FF" intensity={0} distance={24} decay={1.4} />

      {/* 3. Final Expanding Einstein Ring */}
      <mesh ref={exitRingMeshRef} frustumCulled={false} renderOrder={25} visible={false}>
        <planeGeometry args={[1, 1]} />
        <shaderMaterial
          ref={exitRingMatRef}
          vertexShader={transitQuadVertexShader}
          fragmentShader={exitRingFragmentShader}
          uniforms={exitRingUniforms}
          transparent
          depthWrite={false}
          depthTest={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </mesh>

      {/* 4. Soft 0.2s Cool-White Optical Bloom (#EAF4FF) */}
      <mesh ref={bloomMeshRef} frustumCulled={false} renderOrder={99} visible={false}>
        <planeGeometry args={[2, 2]} />
        <shaderMaterial
          ref={bloomMatRef}
          vertexShader={exitBloomVertexShader}
          fragmentShader={exitBloomFragmentShader}
          uniforms={bloomUniforms}
          transparent
          depthWrite={false}
          depthTest={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </mesh>
    </group>
  )
}
