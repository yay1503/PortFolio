import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import {
  departureLightRigRef,
  departureProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'
import { getPrefersReducedMotion } from '../../utils/reducedMotion'
import { smoothstep } from './departurePath'

const SPHERE_UNIT_R = 1.0
const HALO_UNIT_R = 1.50

const SCRATCH_FWD = new THREE.Vector3()
const SCRATCH_RIGHT = new THREE.Vector3()
const SCRATCH_UP = new THREE.Vector3()
const SCRATCH_LIGHT_POS = new THREE.Vector3()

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
      p = rot * p * 2.04 + vec2(2.7, 3.9);
      a *= 0.48;
    }
    return v;
  }

  // Destination Universe preview seen through the wormhole crystal lens:
  // Pure #000000 outer darkness + a distant, jewel-like curved sliver of the Observable Universe
  // (razor-fine #FFE9B0 / #5CC8FF cosmic-web filaments inside deep dark space, thin #4A1A0C CMB rim)
  vec3 sampleDestinationPreview(vec2 uvDest, float t, float sliverScale) {
    vec3 colVoid = vec3(0.0, 0.0, 0.0);

    // Distant curved edge of the Observable Universe nestled cleanly on the left horizon
    vec2 cCenter = vec2(-1.14, -0.06) * sliverScale;
    float rShell = 0.72 * sliverScale;
    float dEdge = length(uvDest - cCenter);

    if (dEdge < rShell + 0.09 * sliverScale) {
      float rel = dEdge / max(0.001, rShell);
      float innerMask = 1.0 - smoothstep(0.955, 1.015, rel);
      float innerDepth = smoothstep(1.0, 0.56, rel);

      // Delicate cosmic-web filaments (low luminance so Bloom doesn't turn the preview into a white pancake)
      vec2 wuv = (uvDest - cCenter) / max(0.001, sliverScale);
      float w1 = fbm3(wuv * 11.5 + vec2(t * 0.012, -t * 0.008));
      float w2 = fbm3(wuv * 24.0 - vec2(w1 * 1.4, -t * 0.015));
      float filMain = pow(clamp(1.0 - abs(w1 * 2.0 - 1.0), 0.0, 1.0), 14.0);
      float filFine = pow(clamp(1.0 - abs(w2 * 2.0 - 1.0), 0.0, 1.0), 20.0);
      float nodes = pow(clamp(w1 * w2 * 2.05, 0.0, 1.0), 9.0);

      // Microscopic supercluster stars inside the web
      vec2 scCell = floor(wuv * 48.0);
      vec2 scF = fract(wuv * 48.0) - 0.5;
      float scH = hash12(scCell + 3.1);
      float scPt = step(0.915, scH) * exp(-dot(scF, scF) * 72.0) * (0.45 + 0.55 * fract(scH * 19.7));

      vec3 colDeep = vec3(0.004, 0.010, 0.028); // deep ink cosmos inside the sliver
      vec3 colGold = vec3(1.0, 0.78, 0.36);     // warm golden-amber filaments (not chalk white)
      vec3 colCyan = vec3(0.24, 0.68, 1.0);     // electric cyan-blue filaments
      vec3 colCmb  = vec3(0.290, 0.102, 0.047); // #4A1A0C red-shifted CMB rim
      vec3 colRimWarm = vec3(0.68, 0.32, 0.12);

      // Razor-thin red-shifted horizon rim
      float rimOuter = exp(-pow((rel - 1.0) / 0.024, 2.0));
      float rimInner = exp(-pow((rel - 0.980) / 0.009, 2.0));
      float rimTex = 0.62 + 0.38 * w1;

      vec3 filHue = mix(colCyan, colGold, clamp(0.28 + w1 * 0.90, 0.0, 1.0));
      vec3 interior =
        colDeep * innerDepth * 0.90 +
        filHue * (filMain * 0.42 + filFine * 0.22) +
        mix(colGold, vec3(1.0, 0.95, 0.85), 0.38) * (nodes * 0.28 + scPt * 0.62);

      // Jewel-like contrast: edge warms into deep CMB red, interior stays delicate dark cosmos + fine golden/cyan web
      float horizonFade = smoothstep(0.55, 0.98, rel);
      colVoid += interior * innerMask * (0.24 + 0.76 * innerDepth + 0.18 * horizonFade);
      colVoid += (colCmb * rimOuter * 0.95 + colRimWarm * rimInner * 0.36) * rimTex;
    }

    // Ultra-sparse microscopic distant star pinpoints in the outer pure darkness
    float pin = 0.0;
    pin += exp(-dot(uvDest - vec2(0.38,  0.24), uvDest - vec2(0.38,  0.24)) * 58000.0) * 0.52;
    pin += exp(-dot(uvDest - vec2(0.22, -0.34), uvDest - vec2(0.22, -0.34)) * 72000.0) * 0.40;
    pin += exp(-dot(uvDest - vec2(0.54, -0.06), uvDest - vec2(0.54, -0.06)) * 80000.0) * 0.34;
    return colVoid + vec3(0.86, 0.93, 1.0) * pin;
  }

  vec3 sampleBentStars(vec2 skyUv) {
    vec2 cell = floor(skyUv);
    vec2 f = fract(skyUv) - 0.5;
    float h = hash12(cell);
    vec2 off = (vec2(hash12(cell + 5.3), hash12(cell + 11.7)) - 0.5) * 0.62;
    float d2 = dot(f - off, f - off);
    float bright = step(0.905, h) * exp(-d2 * 40.0) * (0.45 + 0.55 * fract(h * 17.3));
    vec3 tint = mix(vec3(0.918, 0.957, 1.0), vec3(1.0, 0.914, 0.690), fract(h * 9.1));
    return tint * bright;
  }

  float ringBand(float x, float center, float width) {
    return exp(-pow((x - center) / max(0.001, width), 2.0));
  }
`

// ---------------------------------------------------------------------------
// 1. Foreshadowed Crystal-Lens Sphere (0.66 -> 0.735)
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
    float b = length(cross(ro, rd)) / max(0.001, uSphereRadius);

    // Fisheye destination coordinates inside the throat (b < 1.0)
    vec2 disc = vViewNormal.xy;
    float r = length(disc);
    float k = 2.4;
    float rFish = atan(r * k) / atan(k);
    vec2 uvDest = (r > 1e-4 ? disc / r : vec2(0.0)) * rFish;
    vec3 colDest = sampleDestinationPreview(uvDest, uTime, 1.0);

    // Organic broken azimuthal Einstein-ring arcs (0.85 < b <= 1.0) — NO uniform target circles
    float az = atan(vViewNormal.y, vViewNormal.x);
    vec2 azVec = vec2(cos(az), sin(az));
    float warpLow = fbm3(azVec * 2.0 + vec2(uTime * 0.05, -uTime * 0.04)) - 0.5;
    float warpHi = fbm3(azVec * 4.6 - vec2(uTime * 0.09, uTime * 0.04)) - 0.5;
    float bW = b + warpLow * 0.028 + warpHi * 0.010;

    vec3 colPale = vec3(0.918, 0.957, 1.0);   // #EAF4FF
    vec3 colGold = vec3(1.0, 0.914, 0.690);   // #FFE9B0
    vec3 colIce  = vec3(0.624, 0.816, 1.0);   // #9FD0FF

    // Delicate uneven photon-sphere horizon shimmer
    float rimBreak = smoothstep(0.18, 0.85, fbm3(azVec * 3.0 + vec2(1.7, -uTime * 0.08)));
    float rimLine = ringBand(bW, 0.992, 0.0044) * (0.28 + 0.95 * rimBreak);
    vec3 rimCol = mix(colIce, colPale, rimBreak) * rimLine;

    // 4 asymmetric broken gravitational lensing arcs with subtle RGB glass dispersion
    float m1 = smoothstep(0.40, 0.86, sin(az * 2.0 + 0.8 + warpLow * 2.8)) * smoothstep(0.28, 0.80, fbm3(azVec * 3.7 + 1.4));
    float m2 = smoothstep(0.44, 0.90, cos(az * 3.0 - 1.2 - warpLow * 2.4)) * smoothstep(0.32, 0.84, fbm3(azVec * 4.5 - 2.6));
    float m3 = smoothstep(0.50, 0.92, sin(az * 2.0 + 2.4 + warpHi * 2.6));
    float m4 = smoothstep(0.56, 0.95, cos(az * 4.0 + 0.6 - warpHi * 3.0));

    float a1R = ringBand(bW, 0.971, 0.0052);
    float a1G = ringBand(bW, 0.968, 0.0050);
    float a1B = ringBand(bW, 0.965, 0.0052);
    vec3 arc1 = vec3(a1R * 0.95, a1G * 0.96, a1B * 1.0) * m1 * 1.05;
    vec3 arc2 = mix(colGold, colPale, 0.45 + 0.55 * sin(az + uTime * 0.18)) * ringBand(bW, 0.940, 0.0072) * m2 * 0.88;
    vec3 arc3 = mix(colIce, colGold, 0.35) * ringBand(bW, 0.908, 0.0095) * m3 * 0.60;
    vec3 arc4 = colPale * ringBand(bW, 0.878, 0.0082) * m4 * 0.44;

    // Stretched bent JWST galaxies/starlight smeared tangentially inside 0.85 -> 1.0
    float rimZone = smoothstep(0.85, 0.995, b);
    vec2 bentUv = vec2(az * 7.8 + warpLow * 1.5 + uTime * 0.04, 1.0 / max(0.08, 1.04 - b));
    vec3 rimSmear = sampleBentStars(bentUv) * rimZone * 0.72;

    vec3 col = colDest + rimCol + arc1 + arc2 + arc3 + arc4 + rimSmear;
    gl_FragColor = vec4(col, uOpacity);
  }
`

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
    if (b < 0.99 || b > 1.52) discard;

    float az = atan(vViewNormal.y, vViewNormal.x);
    float outsideFade = (1.0 - smoothstep(1.14, 1.50, b)) * smoothstep(0.99, 1.025, b);
    float deflect = 1.0 / max(0.09, b - 0.92);

    vec2 pArc = vec2(az * 4.4 + deflect * 0.18, b * 14.0 - deflect * 0.45);
    vec2 mArc = vec2((az + 3.14159265) * 4.4 - deflect * 0.18, b * 16.0 - deflect * 0.45);
    vec3 s1 = sampleBentStars(pArc) * 1.25;
    vec3 s2 = sampleBentStars(mArc) * 0.62;
    float tightRim = exp(-pow((b - 1.015) / 0.032, 2.0)) * 0.36;

    vec3 col = (s1 + s2) * outsideFade + mix(vec3(0.918, 0.957, 1.0), vec3(1.0, 0.914, 0.690), 0.42) * tightRim;
    float alpha = clamp((length(s1 + s2) * 0.85 + tightRim) * outsideFade * uOpacity, 0.0, 0.92);
    if (alpha <= 0.003) discard;
    gl_FragColor = vec4(col, alpha);
  }
`

// ---------------------------------------------------------------------------
// 2. Sharp Glass-Caustic Throat Transit (0.73 -> 0.795) — Dark Center, Crisp Edges
// ---------------------------------------------------------------------------
const transitQuadVertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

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

    // Gentle optical glass warp (~60% calmer swirl than prior spiral)
    float warpA = fbm3(azVec * 1.45 + vec2(uTime * 0.045, -uTransit * 1.1)) - 0.5;
    float warpB = fbm3(azVec * 2.6 - vec2(uTime * 0.06, uTransit * 1.4)) - 0.5;
    float rW = r + warpA * 0.024 + warpB * 0.009;

    // Expanding dark deep-space aperture dead ahead — NO premature Observable Universe sphere inside throat
    float voidR = mix(0.32, 1.56, pow(clamp(uTransit, 0.0, 1.0), 1.18));
    float inVoid = 1.0 - smoothstep(voidR - 0.028, voidR + 0.022, rW);

    vec3 colDeepVoid = vec3(0.008, 0.016, 0.047); // #02040C deep quiet void ahead
    // Subtle ultra-distant star pinpoints (only 3 quiet needles in the pure darkness)
    float pin = 0.0;
    vec2 uvD = p / max(0.38, voidR) * 0.72;
    pin += exp(-dot(uvD - vec2(0.34,  0.22), uvD - vec2(0.34,  0.22)) * 54000.0) * 0.42;
    pin += exp(-dot(uvD - vec2(-0.26, -0.28), uvD - vec2(-0.26, -0.28)) * 64000.0) * 0.34;
    pin += exp(-dot(uvD - vec2(0.18, -0.36), uvD - vec2(0.18, -0.36)) * 72000.0) * 0.28;
    vec3 colDest = colDeepVoid * (1.0 - uTransit * 0.5) + vec3(0.84, 0.92, 1.0) * pin;

    // Smooth, continuous glass-like refractive filaments (#9FD0FF + subtle #FFE9B0 caustics) — zero chunky dot noise
    float dEdge = max(0.001, rW - voidR);
    float logRho = -log(max(0.018, dEdge + 0.026)) * 1.15 - uTransit * 4.2;

    float m1 = smoothstep(0.24, 0.86, sin(az * 2.0 + logRho * 0.48 + warpA * 1.6));
    float m2 = smoothstep(0.30, 0.88, cos(az * 3.0 - logRho * 0.36 + warpB * 1.4));
    float flowSoft = smoothstep(0.22, 0.82, fbm3(vec2(azVec.x * 2.4 + logRho * 0.22, azVec.y * 2.4 - uTime * 0.08)));

    float fil1 = pow(0.5 + 0.5 * sin(logRho * 6.8 + warpA * 1.4 + uTime * 0.34), 34.0) * (0.45 + 0.55 * m1) * (0.55 + 0.45 * flowSoft);
    float fil2 = pow(0.5 + 0.5 * sin(logRho * 11.4 - 1.1 + warpB * 1.2 - uTime * 0.26), 46.0) * (0.40 + 0.60 * m2);
    float caustic = pow(clamp(0.5 + 0.5 * sin(az * 5.0 + logRho * 1.5 + warpA * 2.2 - uTime * 0.48), 0.0, 1.0), 18.0) *
      (1.0 - smoothstep(voidR, voidR + 0.62, rW)) * smoothstep(voidR - 0.01, voidR + 0.04, rW);

    // Subtle prism-dispersion rim hugging the throat edge (tightened ~65% to eliminate loud rainbow rings)
    float edgeBrk = 0.38 + 0.62 * smoothstep(0.26, 0.86, fbm3(azVec * 2.8 - vec2(uTransit * 1.4, uTime * 0.09)));
    float bR = ringBand(rW, voidR + 0.0022, 0.0038) * edgeBrk;
    float bG = ringBand(rW, voidR + 0.0007, 0.0035) * edgeBrk;
    float bB = ringBand(rW, voidR - 0.0008, 0.0038) * edgeBrk;

    vec3 colGlass = vec3(0.008, 0.016, 0.047); // #02040C deep glass-dark periphery
    vec3 colIce   = vec3(0.624, 0.816, 1.0);   // #9FD0FF
    vec3 colGold  = vec3(1.0, 0.914, 0.690);   // #FFE9B0
    vec3 tint = mix(colIce, colGold, 0.26 + 0.28 * sin(az * 2.0 + logRho * 0.5 + warpA));

    vec3 colPeriph =
      colGlass * (1.0 - smoothstep(voidR, voidR + 0.92, rW)) * 0.90 +
      tint * (fil1 * 0.86 + fil2 * 0.54) +
      mix(colIce, colGold, 0.30) * caustic * 0.42;

    vec3 bCol = vec3(bR * 0.84, bG * 0.94, bB * 1.0) * 0.95;
    vec3 col = mix(colPeriph, colDest, inVoid) + bCol * (1.0 - uTransit * 0.42);
    gl_FragColor = vec4(col, uOpacity);
  }
`

// ---------------------------------------------------------------------------
// 3. Clean Additive Exit (0.79 -> 0.80): Razor-Thin Refracted Ring + Tight Bloom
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
    vec2 azVec = vec2(cos(az), sin(az));
    float warp = (fbm3(azVec * 2.4 + vec2(uProgress * 1.6, -uProgress * 1.1)) - 0.5) * 0.032;
    // Genuinely broken refracted arcs with clean dark gaps (no solid unbroken hula-hoop)
    float arc1 = smoothstep(0.32, 0.78, sin(az * 2.0 + 0.7 + uProgress * 0.6));
    float arc2 = smoothstep(0.42, 0.86, cos(az * 3.0 - 1.1 - uProgress * 0.4));
    float azBreak = clamp(arc1 * 0.95 + arc2 * 0.65, 0.0, 1.0) *
      smoothstep(0.24, 0.78, fbm3(azVec * 3.8 + vec2(1.9, uProgress * 1.2)));
    float ringR = mix(0.24, 0.96, uProgress) + warp;
    float thick = mix(0.0046, 0.0024, uProgress);
    float bandR = exp(-pow((r - (ringR + 0.0038)) / thick, 2.0));
    float bandG = exp(-pow((r - ringR) / thick, 2.0));
    float bandB = exp(-pow((r - (ringR - 0.0038)) / thick, 2.0));
    vec3 col = vec3(bandR * 0.82, bandG * 0.94, bandB * 1.0) * azBreak * 1.15;
    float alpha = clamp(max(bandR, max(bandG, bandB)) * azBreak * (1.0 - smoothstep(0.88, 1.0, r)) * uOpacity, 0.0, 0.92);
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

// Pure additive cool-white radial lens bloom — zero opaque white or muddy grey fullscreen quad
const exitBloomFragmentShader = /* glsl */ `
  uniform float uFlash;
  uniform float uAspect;
  varying vec2 vUv;

  void main() {
    if (uFlash <= 0.002) discard;
    vec2 p = (vUv - 0.5) * vec2(uAspect, 1.0) * 2.0;
    float r2 = dot(p, p);
    float r = sqrt(r2);

    float core = exp(-r2 * 44.0);
    float inner = exp(-r2 * 10.5);
    float anamorphic = exp(-p.x * p.x * 2.4) * exp(-p.y * p.y * 160.0) * 0.62;
    float anamorphicSoft = exp(-p.x * p.x * 4.2) * exp(-p.y * p.y * 36.0) * 0.16;

    vec3 col = mix(vec3(0.56, 0.82, 1.0), vec3(1.0, 1.0, 1.0), clamp(core * 1.3, 0.0, 1.0));
    float edgeClear = 1.0 - smoothstep(0.42, 1.12, r);
    float energy = (core * 0.82 + inner * 0.20 + anamorphic + anamorphicSoft) * uFlash * edgeClear;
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
  const lightGoldRef = useRef(null)
  const exitRingMeshRef = useRef(null)
  const exitRingMatRef = useRef(null)
  const bloomMeshRef = useRef(null)
  const bloomMatRef = useRef(null)

  const throatSphereUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uOpacity: { value: 0 },
      uCenterWorld: { value: new THREE.Vector3() },
      uSphereRadius: { value: SPHERE_UNIT_R },
    }),
    [],
  )
  const haloUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uOpacity: { value: 0 },
      uCenterWorld: { value: new THREE.Vector3() },
      uSphereRadius: { value: SPHERE_UNIT_R },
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
  const exitRingUniforms = useMemo(() => ({ uProgress: { value: 0 }, uOpacity: { value: 0 } }), [])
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
    const active = act === 5 && !getPrefersReducedMotion() && dep >= 0.65 && dep <= 0.81
    const t = state.clock.elapsedTime

    SCRATCH_FWD.set(0, 0, -1).applyQuaternion(state.camera.quaternion).normalize()
    SCRATCH_RIGHT.set(1, 0, 0).applyQuaternion(state.camera.quaternion).normalize()
    SCRATCH_UP.set(0, 1, 0).applyQuaternion(state.camera.quaternion).normalize()
    const aspect = state.size.width / Math.max(1, state.size.height)
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(state.camera.fov) * 0.5)

    // 1. Foreshadowed Anomaly (0.66 -> 0.69: ~3-5% marble) & Deliberate Approach (0.69 -> 0.735: ~45% crystal sphere)
    const apertureOp = active
      ? smoothstep(0.655, 0.668, dep) * (1.0 - smoothstep(0.728, 0.740, dep))
      : 0.0

    if (apertureGroupRef.current) {
      apertureGroupRef.current.visible = apertureOp > 0.004
      if (apertureOp > 0.004) {
        const marbleT = THREE.MathUtils.clamp((dep - 0.66) / 0.072, 0, 1)
        const easeApp = Math.pow(marbleT, 1.55)
        // Always keep crystal front shell strictly past ProbeJP01 (~4.5 units ahead) so shuttle never clips behind it
        const targetScreenHeightFrac = THREE.MathUtils.lerp(0.036, 0.52, easeApp)
        const dist = THREE.MathUtils.lerp(72.0, 26.0, easeApp)
        const halfH = dist * tanHalf
        const effRadius = Math.max(0.5, targetScreenHeightFrac * halfH)

        // Subtle off-center drift early (0.66) clear of wing, aligning dead-center by 0.70
        const alignT = smoothstep(0.665, 0.702, dep)
        const xOff = THREE.MathUtils.lerp(0.20, 0.0, alignT) * halfH * aspect
        const yOff = THREE.MathUtils.lerp(0.11, 0.0, alignT) * halfH

        apertureGroupRef.current.position
          .copy(state.camera.position)
          .addScaledVector(SCRATCH_FWD, dist + effRadius)
          .addScaledVector(SCRATCH_RIGHT, xOff)
          .addScaledVector(SCRATCH_UP, yOff)
        apertureGroupRef.current.scale.setScalar(effRadius)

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

    // 2. Sharp Glass-Caustic Throat Transit (0.728 -> 0.794, hero check at 0.76)
    const transitOp = active
      ? smoothstep(0.725, 0.738, dep) * (1.0 - smoothstep(0.785, 0.796, dep))
      : 0.0
    if (transitQuadRef.current && transitMatRef.current) {
      transitQuadRef.current.visible = transitOp > 0.004
      if (transitOp > 0.004) {
        const dist = 32.0
        const halfH = dist * tanHalf * 1.12
        const halfW = halfH * aspect
        transitQuadRef.current.position.copy(state.camera.position).addScaledVector(SCRATCH_FWD, dist)
        transitQuadRef.current.quaternion.copy(state.camera.quaternion)
        transitQuadRef.current.scale.set(halfW * 2.0, halfH * 2.0, 1)

        const uni = transitMatRef.current.uniforms
        uni.uTime.value = t
        uni.uOpacity.value = transitOp
        uni.uTransit.value = THREE.MathUtils.clamp((dep - 0.728) / 0.062, 0, 1)
        uni.uAspect.value = aspect
      }
    }

    // Oscillating silver-blue & pale-gold rim reflections via fixed Act 5 rig
    const washEnv = active
      ? smoothstep(0.70, 0.735, dep) * (1.0 - smoothstep(0.788, 0.798, dep))
      : 0.0
    const rig = departureLightRigRef.current
    if (washEnv > 0.004) {
      const osc = Math.sin(t * 4.2 + dep * 46.0)
      SCRATCH_LIGHT_POS.copy(state.camera.position).addScaledVector(SCRATCH_FWD, 5.2)
      rig.activePhase = 'wormhole'
      rig.key.x = SCRATCH_LIGHT_POS.x + SCRATCH_UP.x * (2.2 + osc * 0.7) - SCRATCH_RIGHT.x * 2.6
      rig.key.y = SCRATCH_LIGHT_POS.y + SCRATCH_UP.y * (2.2 + osc * 0.7) - SCRATCH_RIGHT.y * 2.6
      rig.key.z = SCRATCH_LIGHT_POS.z + SCRATCH_UP.z * (2.2 + osc * 0.7) - SCRATCH_RIGHT.z * 2.6
      rig.key.color = '#EAF4FF'
      rig.key.intensity = washEnv * 5.6 * (0.85 + 0.15 * osc)
      rig.key.distance = 24
      rig.key.decay = 1.4
      rig.fill.x = SCRATCH_LIGHT_POS.x - SCRATCH_UP.x * (1.8 + osc * 0.6) + SCRATCH_RIGHT.x * 2.8
      rig.fill.y = SCRATCH_LIGHT_POS.y - SCRATCH_UP.y * (1.8 + osc * 0.6) + SCRATCH_RIGHT.y * 2.8
      rig.fill.z = SCRATCH_LIGHT_POS.z - SCRATCH_UP.z * (1.8 + osc * 0.6) + SCRATCH_RIGHT.z * 2.8
      rig.fill.color = '#FFE9B0'
      rig.fill.intensity = washEnv * 4.8 * (0.85 - 0.15 * osc)
      rig.fill.distance = 24
      rig.fill.decay = 1.4
    } else if (rig.activePhase === 'wormhole') {
      rig.key.intensity = 0
      rig.fill.intensity = 0
      rig.activePhase = ''
    }

    // 3. Clean Additive Exit (0.788 -> 0.804, peaking sharply at 0.795 with zero grey washout)
    const exitP = THREE.MathUtils.clamp((dep - 0.788) / 0.016, 0, 1)
    const exitRingOp = active && dep >= 0.788 && dep <= 0.804 ? Math.sin(exitP * Math.PI) : 0.0
    if (exitRingMeshRef.current && exitRingMatRef.current) {
      exitRingMeshRef.current.visible = exitRingOp > 0.004
      if (exitRingOp > 0.004) {
        exitRingMeshRef.current.position.copy(state.camera.position).addScaledVector(SCRATCH_FWD, 5.5)
        exitRingMeshRef.current.quaternion.copy(state.camera.quaternion)
        const s = THREE.MathUtils.lerp(4.0, 26.0, Math.pow(exitP, 0.88))
        exitRingMeshRef.current.scale.set(s, s, 1)
        exitRingMatRef.current.uniforms.uProgress.value = exitP
        exitRingMatRef.current.uniforms.uOpacity.value = exitRingOp
      }
    }

    const flash =
      active && dep >= 0.788 && dep <= 0.802
        ? Math.pow(Math.sin(THREE.MathUtils.clamp((dep - 0.788) / 0.014, 0, 1) * Math.PI), 1.65)
        : 0.0
    if (bloomMeshRef.current && bloomMatRef.current) {
      bloomMeshRef.current.visible = flash > 0.002
      bloomMatRef.current.uniforms.uFlash.value = flash
      bloomMatRef.current.uniforms.uAspect.value = aspect
    }
  })

  return (
    <group name="departure-wormhole">
      {/* 1. Ellis / Kip Thorne Crystal-Lens Sphere (always positioned past ProbeJP01) */}
      <group ref={apertureGroupRef} visible={false}>
        <mesh renderOrder={0}>
          <sphereGeometry args={[SPHERE_UNIT_R, 64, 64]} />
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
        <mesh renderOrder={-1}>
          <sphereGeometry args={[HALO_UNIT_R, 64, 48]} />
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

      {/* 2. Sharp Glass-Caustic Throat Transit Backdrop (behind ProbeJP01) */}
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

      {/* 3. Final Razor-Thin Broken Exit Arc */}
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

      {/* 4. Pure Additive Cool-White Radial Lens Bloom (zero opaque grey/white washout) */}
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
