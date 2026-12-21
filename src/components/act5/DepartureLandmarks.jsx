import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import {
  departureProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'
import { getPrefersReducedMotion } from '../../utils/reducedMotion'
import { DEPARTURE_PHASES } from '../../utils/departureTimeline'
import {
  DEPARTURE_PHASE4_START,
  DEPARTURE_PHASE5_END,
  smoothstep,
} from './departurePath'

// ---------------------------------------------------------------------------
// Set-Piece Placement Constants (aligned directly to departurePath.js)
// ---------------------------------------------------------------------------
const GAS_GIANT_POS = new THREE.Vector3(232.0, 33.0, -196.0)
const GAS_GIANT_RADIUS = 26.0
const RING_INNER_R = 32.0
const RING_OUTER_R = 68.0
const GAS_GIANT_ROT = new THREE.Euler(0.48, -0.22, -0.26)
// Grazing upper-left/far-side sunlight yields dramatic crescent limb & ~60% moody night shadow
const SUN_DIR_WORLD = new THREE.Vector3(-0.22, 0.42, -0.88).normalize()

// Open Deep Space corridor (0.26 -> 0.38): sparse tumbling silhouetted ice/rock micro-asteroids
const ASTEROID_COUNT = 18
const OPEN_SPACE_WISPS = [
  { pos: [104, 24, -188], rot: [0.10, -1.16, 0.22], scale: [96, 62], seed: 2.3, tint: 0.22 },
  { pos: [126, 36, -158], rot: [-0.14, -1.28, -0.18], scale: [108, 68], seed: 6.1, tint: 0.52 },
  { pos: [148, 30, -194], rot: [0.18, -1.10, 0.30], scale: [118, 72], seed: 11.4, tint: 0.75 },
  { pos: [164, 48, -152], rot: [-0.08, -1.22, -0.26], scale: [126, 78], seed: 15.8, tint: 0.38 },
]

// Distant spinning pulsar off to the upper-left during open deep-space cruise (0.28 -> 0.36, hidden outside 0.26 -> 0.38)
const PULSAR_POS = new THREE.Vector3(218.0, 72.0, -288.0)

// Supernova remnant shockwave filaments right after REAR CAM leading into galaxy (0.56 -> 0.62, hidden outside 0.55 -> 0.64)
const SUPERNOVA_FILAMENTS = [
  { pos: [262, 81, -162], rot: [0.22, -1.08, 0.42], scale: [46, 30], seed: 3.1, phase: 0.0 },
  { pos: [266, 73, -148], rot: [-0.18, -1.24, -0.52], scale: [52, 34], seed: 7.4, phase: 0.35 },
  { pos: [272, 84, -155], rot: [0.14, -1.16, 0.78], scale: [58, 36], seed: 11.9, phase: 0.72 },
  { pos: [278, 75, -144], rot: [-0.26, -1.32, -0.28], scale: [62, 40], seed: 16.5, phase: 0.18 },
  { pos: [284, 83, -159], rot: [0.08, -1.12, 0.64], scale: [68, 42], seed: 21.2, phase: 0.58 },
  { pos: [290, 78, -146], rot: [-0.12, -1.28, -0.44], scale: [74, 46], seed: 27.8, phase: 0.88 },
]

// Post-Rear-Cam transit corridor (Probe at 0.63 ≈ [140.2, 45.8, -161.0], tangent ≈ [0.92, 0.38, 0.12])
const GALAXY_POS = new THREE.Vector3(326.0, 102.0, -140.0)
const GALAXY_ROT = new THREE.Euler(0.86, -0.36, -0.48)
const GALAXY_STAR_COUNT = 12000

const NEBULA_LAYERS = [
  { pos: [286, 85, -151], rot: [0.08, -1.18, 0.15], scale: [92, 62], seed: 1.7, tint: 0.18 },
  { pos: [298, 91, -159], rot: [-0.12, -1.32, -0.22], scale: [108, 72], seed: 4.3, tint: 0.45 },
  { pos: [307, 88, -135], rot: [0.16, -1.05, 0.38], scale: [116, 76], seed: 8.9, tint: 0.72 },
  { pos: [316, 104, -153], rot: [-0.08, -1.24, -0.18], scale: [128, 86], seed: 13.4, tint: 0.92 },
  { pos: [329, 94, -129], rot: [0.22, -1.12, 0.25], scale: [142, 92], seed: 19.2, tint: 0.58 },
  { pos: [342, 110, -146], rot: [-0.14, -1.26, -0.30], scale: [155, 102], seed: 25.8, tint: 0.34 },
  { pos: [358, 104, -137], rot: [0.05, -1.20, 0.12], scale: [172, 112], seed: 31.1, tint: 0.80 },
]

function createRng(seed) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

// ---------------------------------------------------------------------------
// 1. Colossal Ringed Gas Giant Shaders (Planet Surface, Atmosphere, Rings)
// ---------------------------------------------------------------------------
const sharedNoiseGLSL = /* glsl */ `
  // WebGL2-safe hash (zero sin precision artifacts)
  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float hash13(vec3 p3) {
    p3 = fract(p3 * 0.1031);
    p3 += dot(p3, p3.zyx + 31.32);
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

  float noise3D(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    vec3 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(
        mix(hash13(i + vec3(0.0, 0.0, 0.0)), hash13(i + vec3(1.0, 0.0, 0.0)), u.x),
        mix(hash13(i + vec3(0.0, 1.0, 0.0)), hash13(i + vec3(1.0, 1.0, 0.0)), u.x),
        u.y
      ),
      mix(
        mix(hash13(i + vec3(0.0, 0.0, 1.0)), hash13(i + vec3(1.0, 0.0, 1.0)), u.x),
        mix(hash13(i + vec3(0.0, 1.0, 1.0)), hash13(i + vec3(1.0, 1.0, 1.0)), u.x),
        u.y
      ),
      u.z
    );
  }

  float fbm3D(vec3 p) {
    float val = 0.0;
    float amp = 0.5;
    for (int i = 0; i < 4; i++) {
      val += amp * noise3D(p);
      p = p * 2.04 + vec3(1.7, 9.2, 4.3);
      amp *= 0.5;
    }
    return val;
  }

  float fbm2D(vec2 p) {
    float val = 0.0;
    float amp = 0.5;
    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
    for (int i = 0; i < 4; i++) {
      val += amp * noise2D(p);
      p = rot * p * 2.06 + vec2(3.1, 1.7);
      amp *= 0.5;
    }
    return val;
  }
`

const planetVertexShader = /* glsl */ `
  varying vec3 vLocalPos;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    vLocalPos = normalize(position);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`

const planetFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform vec3 uSunDir;

  varying vec3 vLocalPos;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  ${sharedNoiseGLSL}

  void main() {
    if (uOpacity <= 0.004) discard;

    vec3 n = normalize(vWorldNormal);
    vec3 v = normalize(cameraPosition - vWorldPos);

    // Multi-octave turbulent zonal gas-giant bands in planet local coords
    float lat = vLocalPos.y;
    float shear = uTime * 0.008;
    vec3 flowP = vec3(vLocalPos.x * 2.6 + shear, lat * 6.5, vLocalPos.z * 2.6 - shear * 0.6);
    float warp = fbm3D(flowP) - 0.5;
    float fine = fbm3D(flowP * 2.4 + vec3(warp * 1.9, warp * 0.7, 3.1));

    float bandCoord = lat * 15.0 + warp * 2.8 + fine * 0.65;
    float b1 = sin(bandCoord) * 0.5 + 0.5;
    float b2 = sin(bandCoord * 2.15 + 1.4 + warp * 1.8) * 0.5 + 0.5;
    float zonal = clamp(b1 * 0.68 + b2 * 0.32, 0.0, 1.0);

    // Subtle cream storm oval in upper-mid latitude
    vec3 stormCenter = normalize(vec3(-0.32, 0.44, 0.84));
    float stormDist = length((vLocalPos - stormCenter) * vec3(1.1, 2.6, 1.1));
    float storm = exp(-stormDist * stormDist * 18.0) * (0.65 + 0.35 * sin(stormDist * 38.0 - uTime * 0.3));

    vec3 colNavy = vec3(0.043, 0.075, 0.169);   // #0B132B
    vec3 colSlate = vec3(0.110, 0.180, 0.290);  // #1C2E4A
    vec3 colIce = vec3(0.561, 0.722, 0.871);    // #8FB8DE
    vec3 colCream = vec3(0.910, 0.875, 0.820);  // #E8DFD1

    vec3 albedo = mix(colNavy, colSlate, smoothstep(0.12, 0.58, zonal));
    albedo = mix(albedo, colIce, smoothstep(0.55, 0.90, zonal) * (0.65 + 0.35 * fine));
    albedo = mix(albedo, colCream, clamp(smoothstep(0.78, 0.97, zonal) * 0.35 + storm * 0.68, 0.0, 1.0));

    // Sharp moody day/night terminator leaving ~60% of the visible hemisphere in deep shadow
    float ndl = dot(n, normalize(uSunDir));
    float terminator = smoothstep(-0.04, 0.42, ndl);
    float limbDark = pow(clamp(dot(n, v), 0.0, 1.0), 0.42);

    // Faint blue sky scatter on terminator & rich deep-navy night side
    vec3 nightCol = vec3(0.002, 0.004, 0.011);
    vec3 scatterRim = vec3(0.09, 0.28, 0.58) * exp(-pow((ndl + 0.02) / 0.13, 2.0)) * (1.0 - clamp(dot(n, v), 0.0, 1.0)) * 0.48;
    vec3 dayCol = albedo * (0.10 + 0.96 * terminator) * limbDark;

    // Subtle Rayleigh edge glow hugging the lit crescent directly on the sphere
    float fresnel = pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 4.6);
    vec3 atmTint = mix(vec3(0.361, 0.784, 1.0), vec3(0.902, 0.969, 1.0), fresnel);
    vec3 atmGlow = atmTint * fresnel * smoothstep(-0.22, 0.28, ndl) * 0.62;

    vec3 finalCol = mix(nightCol, dayCol, terminator) + scatterRim + atmGlow;
    gl_FragColor = vec4(finalCol, uOpacity);
  }
`

const atmosphereVertexShader = /* glsl */ `
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`

// Razor-thin Rayleigh/Mie Fresnel atmosphere shell blazing electric-blue -> icy white along lit limb
const atmosphereFragmentShader = /* glsl */ `
  uniform float uOpacity;
  uniform vec3 uSunDir;

  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    if (uOpacity <= 0.004) discard;

    vec3 n = normalize(vWorldNormal);
    vec3 v = normalize(cameraPosition - vWorldPos);
    vec3 sun = normalize(uSunDir);

    // BackSide outer shell yields razor-thin luminous crescent fading softly to #02030A (no neon bloom ring)
    float ndv = clamp(dot(-n, v), 0.0, 1.0);
    float shellGlow = pow(clamp(1.0 - ndv, 0.0, 1.0), 6.2);
    float limbSharp = exp(-pow((ndv - 0.085) / 0.068, 2.0));

    float ndl = dot(n, sun);
    float sunWrap = smoothstep(-0.26, 0.36, ndl);
    float mieForward = pow(clamp(dot(-v, sun), 0.0, 1.0), 5.0) * 0.38;

    vec3 colBlue = vec3(0.361, 0.784, 1.0);    // #5CC8FF
    vec3 colCyanIce = vec3(0.902, 0.969, 1.0); // #E6F7FF
    vec3 col = mix(colBlue, colCyanIce, clamp(limbSharp * 0.52 + mieForward * 0.35, 0.0, 1.0));

    float intensity = (limbSharp * 0.95 + shellGlow * 0.42) * (0.02 + 0.98 * sunWrap);
    float alpha = clamp(intensity * uOpacity * 0.72, 0.0, 0.85);
    if (alpha <= 0.003) discard;

    gl_FragColor = vec4(col * 0.95, alpha);
  }
`

const ringVertexShader = /* glsl */ `
  varying vec3 vLocalPos;
  varying vec3 vWorldPos;

  void main() {
    vLocalPos = position;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`

// Concentric ice ringlets + dark Cassini division + forward scatter + analytical planet shadow cutout
const ringFragmentShader = /* glsl */ `
  uniform float uOpacity;
  uniform float uInnerR;
  uniform float uOuterR;
  uniform float uPlanetR;
  uniform vec3 uPlanetCenter;
  uniform vec3 uSunDir;

  varying vec3 vLocalPos;
  varying vec3 vWorldPos;

  ${sharedNoiseGLSL}

  void main() {
    if (uOpacity <= 0.004) discard;

    float r = length(vLocalPos.xy);
    float rn = (r - uInnerR) / max(0.001, uOuterR - uInnerR);
    if (rn <= 0.0 || rn >= 1.0) discard;

    // Soft inner & outer feathered edges
    float edgeMask = smoothstep(0.0, 0.06, rn) * (1.0 - smoothstep(0.90, 1.0, rn));

    // Multi-frequency concentric ringlets
    float ring1 = sin(rn * 92.0) * 0.5 + 0.5;
    float ring2 = sin(rn * 238.0 + 1.3) * 0.5 + 0.5;
    float ring3 = noise2D(vec2(rn * 48.0, 2.7));
    float density = clamp(0.32 + ring1 * 0.34 + ring2 * 0.16 + ring3 * 0.24, 0.0, 1.0);

    // Distinct dark Cassini-style division & narrower Encke gap
    float cassini = 1.0 - exp(-pow((rn - 0.58) / 0.036, 2.0)) * 0.94;
    float encke = 1.0 - exp(-pow((rn - 0.84) / 0.011, 2.0)) * 0.78;
    density *= cassini * encke;

    // Analytical ray-sphere shadow cast by the planet onto the back side of its own rings
    vec3 sun = normalize(uSunDir);
    vec3 toFrag = vWorldPos - uPlanetCenter;
    float projAlongSun = dot(toFrag, sun);
    float shadow = 1.0;
    if (projAlongSun < 0.0) {
      vec3 perpVec = toFrag - sun * projAlongSun;
      float perpDist = length(perpVec);
      // Crisp penumbra shadow edge matching planet sphere radius
      shadow = smoothstep(uPlanetR * 0.94, uPlanetR * 1.04, perpDist);
    }

    // Subtle forward-scattering ice shimmer when viewed opposite the sun
    vec3 v = normalize(cameraPosition - vWorldPos);
    float forwardScatter = pow(clamp(dot(-v, sun), 0.0, 1.0), 3.0) * 0.32;

    vec3 colDarkIce = vec3(0.145, 0.196, 0.302);
    vec3 colPaleIce = vec3(0.640, 0.760, 0.895);
    vec3 colWarmDust = vec3(0.820, 0.760, 0.650);
    vec3 col = mix(colDarkIce, colPaleIce, smoothstep(0.18, 0.85, density));
    col = mix(col, colWarmDust, smoothstep(0.18, 0.52, rn) * ring2 * 0.28);

    float lit = 0.04 + 0.96 * shadow;
    vec3 finalCol = col * (0.95 + forwardScatter) * lit;
    float alpha = clamp(edgeMask * density * (0.28 + 0.68 * shadow) * uOpacity * 0.88, 0.0, 1.0);
    if (alpha <= 0.004) discard;

    gl_FragColor = vec4(finalCol, alpha);
  }
`

// ---------------------------------------------------------------------------
// 2. Volumetric FBM Nebula Clouds & Deep 3D Spiral Galaxy Shaders
// ---------------------------------------------------------------------------
const nebulaVertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const nebulaFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uSeed;
  uniform float uTintMix;

  varying vec2 vUv;

  ${sharedNoiseGLSL}

  void main() {
    if (uOpacity <= 0.003) discard;

    vec2 centered = (vUv - 0.5) * 2.0;
    float r = length(centered);
    if (r >= 0.99) discard;

    // Soft super-Gaussian radial falloff guarantees zero visible quad edges
    float edgeMask = pow(max(0.0, 1.0 - r), 2.35) * smoothstep(1.0, 0.25, r);

    vec2 p = centered * 2.15 + vec2(uSeed * 1.73, -uSeed * 0.91);
    vec2 drift = vec2(uTime * 0.008, -uTime * 0.005);

    // 2-stage domain warping for rich volumetric billowing filaments
    vec2 q = vec2(
      fbm2D(p + drift + vec2(0.0, 0.0)),
      fbm2D(p - drift * 0.7 + vec2(5.2, 1.3))
    );
    vec2 rWarp = vec2(
      fbm2D(p + 2.4 * q + vec2(1.7, 9.2)),
      fbm2D(p + 2.4 * q + vec2(8.3, 2.8))
    );
    float f = fbm2D(p + 2.2 * rWarp);

    // Noise-eroded silhouette with deeper cosmic contrast dissolving organically into #02030A
    float cloud = smoothstep(0.34, 0.88, f) * edgeMask;
    float ridge = smoothstep(0.60, 0.94, f) * edgeMask;
    float coreHot = smoothstep(0.76, 0.99, f * (1.0 - r * 0.55)) * edgeMask;

    vec3 colDeepNavy = vec3(0.032, 0.072, 0.175);   // deep #0D1B3E
    vec3 colViolet = vec3(0.145, 0.078, 0.255);     // deep #2D1B4E
    vec3 colBlueRidge = vec3(0.302, 0.651, 1.0);    // #4DA6FF
    vec3 colCoreGold = vec3(1.0, 0.702, 0.278);     // #FFB347

    vec3 baseCol = mix(colDeepNavy, colViolet, clamp(uTintMix * 0.75 + q.y * 0.35, 0.0, 1.0));
    vec3 col = mix(baseCol, colBlueRidge, ridge * (0.52 + 0.28 * (1.0 - uTintMix)));
    col = mix(col, colCoreGold, coreHot * (0.34 + 0.54 * uTintMix));

    float alpha = clamp((cloud * 0.38 + ridge * 0.28 + coreHot * 0.20) * uOpacity, 0.0, 0.62);
    if (alpha <= 0.003) discard;

    gl_FragColor = vec4(col * 1.05, alpha);
  }
`

const galaxyStarVertexShader = /* glsl */ `
  attribute float aSize;
  attribute vec3 aColor;
  attribute float aAlpha;

  uniform float uOpacity;
  uniform float uPixelRatio;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    float dist = max(1.5, -mvPos.z);
    float pSize = aSize * uPixelRatio * (195.0 / dist);
    gl_PointSize = clamp(pSize, 1.2, 22.0);
    gl_Position = projectionMatrix * mvPos;
    vColor = aColor;
    vAlpha = aAlpha * uOpacity;
  }
`

const galaxyStarFragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    if (vAlpha <= 0.004) discard;
    vec2 d = (gl_PointCoord - 0.5) * 2.0;
    float r2 = dot(d, d);
    if (r2 >= 1.0) discard;

    float core = exp(-r2 * 10.5);
    float halo = exp(-r2 * 3.0) * 0.45;
    float glow = core + halo;
    gl_FragColor = vec4(vColor * (1.0 + core * 0.6), clamp(glow * vAlpha, 0.0, 1.0));
  }
`

const galaxyCoreFragmentShader = /* glsl */ `
  uniform float uOpacity;
  varying vec2 vUv;

  void main() {
    if (uOpacity <= 0.004) discard;
    vec2 d = (vUv - 0.5) * 2.0;
    float r2 = dot(d, d);
    if (r2 >= 1.0) discard;

    float edgeKill = 1.0 - smoothstep(0.42, 0.96, r2);
    float core = exp(-r2 * 16.0);
    float bulge = exp(-r2 * 5.2) * 0.38;
    vec3 col = mix(vec3(0.95, 0.62, 0.24), vec3(1.0, 0.914, 0.690), clamp(core * 1.1, 0.0, 1.0)); // #FFE9B0
    col = mix(col, vec3(1.0, 0.97, 0.90), smoothstep(0.60, 0.98, core));
    float alpha = clamp((core * 0.68 + bulge * 0.32) * edgeKill * uOpacity, 0.0, 0.78);
    if (alpha <= 0.003) discard;
    gl_FragColor = vec4(col * 0.88, alpha);
  }
`

// Silhouetted jagged ice/rock micro-asteroid shader with razor-thin gold-to-blue Fresnel rim
const asteroidVertexShader = /* glsl */ `
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * mat3(instanceMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`

const asteroidFragmentShader = /* glsl */ `
  uniform float uOpacity;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    if (uOpacity <= 0.004) discard;
    vec3 n = normalize(vWorldNormal);
    vec3 v = normalize(cameraPosition - vWorldPos);
    vec3 goldDir = normalize(vec3(-0.92, -0.25, -0.28)); // Back toward distant Black Hole
    vec3 blueDir = normalize(vec3(0.75, 0.45, 0.48));   // Deep space cool fill

    float fresnel = pow(1.0 - clamp(abs(dot(n, v)), 0.0, 1.0), 4.2);
    float goldRim = max(0.0, dot(n, goldDir));
    float blueRim = max(0.0, dot(n, blueDir));
    float litFace = max(0.0, dot(n, goldDir)) * 0.04 + max(0.0, dot(n, blueDir)) * 0.025;

    vec3 darkCore = vec3(0.002, 0.003, 0.006);
    vec3 rockTint = vec3(0.04, 0.05, 0.075) * litFace;
    vec3 colGold = vec3(1.0, 0.80, 0.44);
    vec3 colBlue = vec3(0.52, 0.76, 1.0);

    vec3 col = darkCore + rockTint + colGold * (fresnel * (0.14 + 0.95 * goldRim)) + colBlue * (fresnel * (0.10 + 0.65 * blueRim));
    gl_FragColor = vec4(col, uOpacity);
  }
`

// ---------------------------------------------------------------------------
// 3. Spinning Pulsar Shaders (Relativistic Ice-Blue / Violet Jets & Lens Flare)
// ---------------------------------------------------------------------------
const pulsarJetVertexShader = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewPos;

  void main() {
    vUv = uv;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vViewPos = -mvPos.xyz;
    vNormalView = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * mvPos;
  }
`

const pulsarJetFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uCoreMode; // 0.0 = #7B61FF violet outer sheath, 1.0 = #CFE6FF blazing core

  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewPos;

  ${sharedNoiseGLSL}

  void main() {
    if (uOpacity <= 0.003) discard;

    // axial: 0.0 at neutron star pole -> 1.0 at distant tapered tip
    float axial = clamp(vUv.y, 0.0, 1.0);
    if (axial >= 0.996) discard;

    vec3 viewDir = normalize(vViewPos);
    float ndv = abs(dot(normalize(vNormalView), viewDir));
    float radialSoft = pow(clamp(ndv, 0.0, 1.0), uCoreMode > 0.5 ? 1.8 : 2.6);

    float flow = uTime * (3.2 + uCoreMode * 1.4);
    float n1 = noise2D(vec2(vUv.x * 5.0, axial * 8.0 - flow));
    float n2 = noise2D(vec2(vUv.x * 11.0 + 3.1, axial * 16.0 - flow * 1.55));
    float plasma = mix(0.66, 1.32, n1 * 0.6 + n2 * 0.4);

    float launch = smoothstep(0.0, 0.03, axial);
    float tipFade = pow(max(0.0, 1.0 - axial), uCoreMode > 0.5 ? 1.35 : 1.75) * (1.0 - smoothstep(0.75, 1.0, axial));

    vec3 colWhite = vec3(1.0, 1.0, 1.0);
    vec3 colIceBlue = vec3(0.812, 0.902, 1.0); // #CFE6FF
    vec3 colViolet = vec3(0.482, 0.380, 1.0);  // #7B61FF

    vec3 col = uCoreMode > 0.5
      ? mix(colIceBlue, colWhite, exp(-axial * 3.8) * 0.82)
      : mix(colViolet, colIceBlue, exp(-axial * 4.5) * 0.42);

    float hdr = uCoreMode > 0.5 ? 1.55 : 1.05;
    float density = uCoreMode > 0.5 ? 0.66 : 0.34;
    float alpha = clamp(density * radialSoft * launch * tipFade * plasma * uOpacity, 0.0, 0.92);
    if (alpha <= 0.003) discard;

    gl_FragColor = vec4(col * hdr, alpha);
  }
`

const pulsarFlareFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uPulse;
  varying vec2 vUv;

  void main() {
    if (uOpacity <= 0.003) discard;

    vec2 p = (vUv - 0.5) * 2.0;
    float r = length(p);
    if (r >= 0.99) discard;

    float edgeKill = 1.0 - smoothstep(0.48, 0.98, r);

    // Hot blazing ice-blue core + tight halo
    float core = exp(-r * r * 110.0);
    float innerHalo = exp(-r * r * 18.0) * 0.62;
    float outerHalo = exp(-r * r * 4.5) * 0.18;

    // Subtle volumetric lens flare: thin horizontal anamorphic streak + delicate vertical glint
    float hStreak = exp(-p.x * p.x * 3.6) * exp(-p.y * p.y * 92.0) * 0.55;
    float vStreak = exp(-p.y * p.y * 10.5) * exp(-p.x * p.x * 135.0) * 0.24;

    float pulseBoost = 0.85 + 0.35 * uPulse + 0.06 * sin(uTime * 14.0);

    vec3 colWhite = vec3(1.0, 1.0, 1.0);
    vec3 colIceBlue = vec3(0.624, 0.816, 1.0); // #9FD0FF
    vec3 colPaleBlue = vec3(0.812, 0.902, 1.0); // #CFE6FF
    vec3 colViolet = vec3(0.482, 0.380, 1.0);  // #7B61FF

    vec3 col = mix(colViolet, colIceBlue, clamp(innerHalo * 1.4 + hStreak, 0.0, 1.0));
    col = mix(col, colPaleBlue, clamp(core * 1.15 + hStreak * 0.65, 0.0, 1.0));
    col = mix(col, colWhite, clamp(core * 1.35, 0.0, 1.0));

    float intensity = (core * 1.45 + innerHalo + outerHalo + hStreak + vStreak) * pulseBoost * edgeKill;
    float alpha = clamp(intensity * uOpacity, 0.0, 1.0);
    if (alpha <= 0.003) discard;

    gl_FragColor = vec4(col * (1.25 + core * 1.45), alpha);
  }
`

// ---------------------------------------------------------------------------
// 4. Supernova Remnant Shockwave Filaments (0.56 -> 0.62, Teal / Violet / Gold)
// ---------------------------------------------------------------------------
const filamentFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uSeed;
  uniform float uPhase;

  varying vec2 vUv;

  ${sharedNoiseGLSL}

  void main() {
    if (uOpacity <= 0.003) discard;

    vec2 p = (vUv - 0.5) * 2.0;
    float r = length(p);
    if (r >= 0.99) discard;

    // Soft super-Gaussian radial mask guarantees zero hard quad edges or top-edge clipping
    float edgeMask = pow(max(0.0, 1.0 - r), 2.8) * smoothstep(0.95, 0.28, r);

    vec2 q = p * vec2(1.85, 2.35) + vec2(uSeed * 1.43, -uSeed * 0.87);
    vec2 drift = vec2(uTime * 0.010, -uTime * 0.007);

    // Domain-warped ridge FBM yields delicate lacy shockwave arcs leaving #02030A deeply dark
    vec2 warp = vec2(
      fbm2D(q + drift),
      fbm2D(q - drift * 0.8 + vec2(4.2, 2.1))
    );
    float f1 = fbm2D(q + warp * 2.15 + vec2(0.0, 1.7));
    float f2 = fbm2D(q * 1.75 - warp * 1.4 + vec2(6.3, 3.8));

    // Crisp thin shockwave ridges: 1.0 - abs(2*f - 1) creates bright filaments separated by dark void
    float ridge1 = pow(clamp(1.0 - abs(f1 * 2.0 - 1.0), 0.0, 1.0), 5.4);
    float ridge2 = pow(clamp(1.0 - abs(f2 * 2.0 - 1.0), 0.0, 1.0), 6.6);
    float fineVeil = smoothstep(0.55, 0.90, f1) * 0.05;

    // Subtle arc sweep shaping so filaments read as curving supernova shock shells
    float arcEnv = exp(-pow((p.x * 0.65 + sin(p.y * 1.8 + uSeed) * 0.35), 2.0) * 3.8);
    float strands = (ridge1 * 0.88 + ridge2 * 0.68 + fineVeil) * mix(0.28, 1.0, arcEnv) * edgeMask;

    vec3 colTeal = vec3(0.239, 0.851, 0.769);   // #3DD9C4
    vec3 colViolet = vec3(0.353, 0.243, 0.620); // #5A3E9E
    vec3 colGold = vec3(0.898, 0.710, 0.404);   // #E5B567

    float colorMix = fract(uPhase + warp.x * 0.55);
    vec3 col = mix(colViolet, colTeal, smoothstep(0.18, 0.78, colorMix));
    col = mix(col, colGold, clamp(ridge2 * 0.72 * smoothstep(0.45, 0.92, f2), 0.0, 0.78));

    float alpha = clamp(strands * 0.26 * uOpacity, 0.0, 0.26);
    if (alpha <= 0.003) discard;

    gl_FragColor = vec4(col * 0.92, alpha);
  }
`

// Deterministic craggy asteroid geometry (irregular rocky facets, never round bubbles)
function createCraggyAsteroidGeometry() {
  const geo = new THREE.IcosahedronGeometry(1, 2)
  const pos = geo.getAttribute('position')
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i)
    const y = pos.getY(i)
    const z = pos.getZ(i)
    const n1 = Math.sin(x * 3.1 + y * 2.4) * Math.cos(z * 2.8 + x * 1.3)
    const n2 = Math.cos(x * 5.7 - z * 4.9 + y * 3.2) * 0.5
    const n3 = Math.sin(y * 7.3 + z * 6.1 - x * 4.4) * 0.25
    const disp = 0.78 + (n1 * 0.24 + n2 * 0.14 + n3 * 0.08)
    pos.setXYZ(i, x * disp, y * disp * 0.86, z * disp * 0.94)
  }
  geo.computeVertexNormals()
  return geo
}

const ASTEROID_DUMMY = new THREE.Object3D()

export default function DepartureLandmarks() {
  const openSpaceGroupRef = useRef(null)
  const asteroidMeshRef = useRef(null)
  const asteroidMatRef = useRef(null)
  const openWispMatRefs = useRef([])
  const pulsarGroupRef = useRef(null)
  const pulsarPrecessRef = useRef(null)
  const pulsarFlareMeshRef = useRef(null)
  const pulsarFlareMatRef = useRef(null)
  const pulsarJetOuterAMatRef = useRef(null)
  const pulsarJetCoreAMatRef = useRef(null)
  const pulsarJetOuterBMatRef = useRef(null)
  const pulsarJetCoreBMatRef = useRef(null)
  const planetGroupRef = useRef(null)
  const planetMatRef = useRef(null)
  const atmMatRef = useRef(null)
  const ringMatRef = useRef(null)
  const transitGroupRef = useRef(null)
  const filamentGroupRef = useRef(null)
  const filamentMatRefs = useRef([])
  const nebulaMatRefs = useRef([])
  const galaxyStarMatRef = useRef(null)
  const galaxyCoreMatRef = useRef(null)
  const galaxyCoreMeshRef = useRef(null)

  const planetUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uOpacity: { value: 0 },
      uSunDir: { value: SUN_DIR_WORLD.clone() },
    }),
    [],
  )

  const atmUniforms = useMemo(
    () => ({
      uOpacity: { value: 0 },
      uSunDir: { value: SUN_DIR_WORLD.clone() },
    }),
    [],
  )

  const ringUniforms = useMemo(
    () => ({
      uOpacity: { value: 0 },
      uInnerR: { value: RING_INNER_R },
      uOuterR: { value: RING_OUTER_R },
      uPlanetR: { value: GAS_GIANT_RADIUS },
      uPlanetCenter: { value: GAS_GIANT_POS.clone() },
      uSunDir: { value: SUN_DIR_WORLD.clone() },
    }),
    [],
  )

  const nebulaUniformsList = useMemo(
    () =>
      NEBULA_LAYERS.map((layer) => ({
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uSeed: { value: layer.seed },
        uTintMix: { value: layer.tint },
      })),
    [],
  )

  const openWispUniformsList = useMemo(
    () =>
      OPEN_SPACE_WISPS.map((layer) => ({
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uSeed: { value: layer.seed },
        uTintMix: { value: layer.tint },
      })),
    [],
  )

  const filamentUniformsList = useMemo(
    () =>
      SUPERNOVA_FILAMENTS.map((f) => ({
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uSeed: { value: f.seed },
        uPhase: { value: f.phase },
      })),
    [],
  )

  const asteroidUniforms = useMemo(() => ({ uOpacity: { value: 0 } }), [])
  const asteroidGeo = useMemo(() => createCraggyAsteroidGeometry(), [])

  const pulsarFlareUniforms = useMemo(
    () => ({ uTime: { value: 0 }, uOpacity: { value: 0 }, uPulse: { value: 0 } }),
    [],
  )
  const pulsarJetOuterAUniforms = useMemo(
    () => ({ uTime: { value: 0 }, uOpacity: { value: 0 }, uCoreMode: { value: 0 } }),
    [],
  )
  const pulsarJetCoreAUniforms = useMemo(
    () => ({ uTime: { value: 0 }, uOpacity: { value: 0 }, uCoreMode: { value: 1 } }),
    [],
  )
  const pulsarJetOuterBUniforms = useMemo(
    () => ({ uTime: { value: 0 }, uOpacity: { value: 0 }, uCoreMode: { value: 0 } }),
    [],
  )
  const pulsarJetCoreBUniforms = useMemo(
    () => ({ uTime: { value: 0 }, uOpacity: { value: 0 }, uCoreMode: { value: 1 } }),
    [],
  )

  // Deterministic silhouetted micro-asteroid field along 0.26 -> 0.365 open deep-space corridor
  const asteroidMeta = useMemo(() => {
    const rng = createRng(884211)
    return Array.from({ length: ASTEROID_COUNT }, (_, i) => {
      const t = i / (ASTEROID_COUNT - 1)
      const cx = THREE.MathUtils.lerp(76, 134, t)
      const cy = THREE.MathUtils.lerp(17, 37, t)
      const cz = THREE.MathUtils.lerp(-178, -170, t)
      const side = rng() < 0.5 ? -1 : 1
      const radOffset = 5.8 + rng() * 14.0
      const angle = rng() * Math.PI * 2
      const base = 0.16 + Math.pow(rng(), 2.0) * 0.44
      return {
        pos: [
          cx + (rng() - 0.5) * 7.5,
          cy + Math.sin(angle) * radOffset * 0.72,
          cz + side * (3.2 + Math.abs(Math.cos(angle)) * radOffset),
        ],
        scale: [
          base * (0.72 + rng() * 0.78),
          base * (0.58 + rng() * 0.65),
          base * (0.68 + rng() * 0.82),
        ],
        rot: [rng() * Math.PI, rng() * Math.PI, rng() * Math.PI],
        spin: [(rng() - 0.5) * 0.36, (rng() - 0.5) * 0.36, (rng() - 0.5) * 0.26],
      }
    })
  }, [])

  const galaxyCoreUniforms = useMemo(() => ({ uOpacity: { value: 0 } }), [])

  // Build 12,000-star logarithmic spiral galaxy with warm-gold bulge & dark dust-lane modulation
  const { galaxyGeo, galaxyUniforms } = useMemo(() => {
    const rng = createRng(31415926)
    const positions = new Float32Array(GALAXY_STAR_COUNT * 3)
    const colors = new Float32Array(GALAXY_STAR_COUNT * 3)
    const sizes = new Float32Array(GALAXY_STAR_COUNT)
    const alphas = new Float32Array(GALAXY_STAR_COUNT)

    const armCount = 4
    const maxR = 62.0

    const colCore = new THREE.Color('#FFE9B0')
    const colWarm = new THREE.Color('#FFB347')
    const colBlue = new THREE.Color('#8FB8DE')
    const colCyan = new THREE.Color('#4DA6FF')
    const colViolet = new THREE.Color('#7B61FF')
    const tmpCol = new THREE.Color()

    for (let i = 0; i < GALAXY_STAR_COUNT; i++) {
      const isBulge = i < GALAXY_STAR_COUNT * 0.24
      let x = 0
      let y = 0
      let z = 0
      let alpha = 0.7

      if (isBulge) {
        const u = Math.pow(rng(), 1.85)
        const r = u * 16.5
        const theta = rng() * Math.PI * 2
        const phi = Math.acos(2 * rng() - 1)
        x = r * Math.sin(phi) * Math.cos(theta)
        y = r * Math.cos(phi) * 0.42
        z = r * Math.sin(phi) * Math.sin(theta)
        tmpCol.copy(colCore).lerp(colWarm, u * 0.55)
        sizes[i] = 0.65 + Math.pow(rng(), 2.2) * 2.2
        alpha = 0.45 + (1 - u) * 0.5
      } else {
        const arm = i % armCount
        const t = Math.pow(rng(), 0.78)
        const r = 4.5 + t * (maxR - 4.5)
        const spinAngle = r * 0.088
        const armBase = (arm / armCount) * Math.PI * 2
        const scatter = (rng() + rng() + rng() - 1.5) * (0.28 + t * 0.62)
        const angle = armBase + spinAngle + scatter

        // Carve subtle dark dust-lane contrast along inner edge of spiral arms
        const dustBias = scatter < -0.08 && scatter > -0.26 && t < 0.78 ? 0.35 : 1.0
        const thickness = (1.6 + (1 - t) * 2.8) * (rng() - 0.5) * 2.0

        x = Math.cos(angle) * r
        y = thickness
        z = Math.sin(angle) * r

        const cPick = rng()
        if (t < 0.28) {
          tmpCol.copy(colCore).lerp(colBlue, t / 0.28)
        } else if (cPick < 0.55) {
          tmpCol.copy(colBlue).lerp(colCyan, rng() * 0.65)
        } else if (cPick < 0.82) {
          tmpCol.copy(colCore).lerp(colWarm, rng() * 0.4)
        } else {
          tmpCol.copy(colViolet).lerp(colCyan, rng() * 0.5)
        }

        sizes[i] = 0.48 + Math.pow(rng(), 2.6) * 2.15
        alpha = (0.32 + (1 - t) * 0.48) * dustBias * (0.65 + rng() * 0.35)
      }

      positions[i * 3 + 0] = x
      positions[i * 3 + 1] = y
      positions[i * 3 + 2] = z

      colors[i * 3 + 0] = tmpCol.r
      colors[i * 3 + 1] = tmpCol.g
      colors[i * 3 + 2] = tmpCol.b
      alphas[i] = alpha
    }

    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3))
    geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1))
    geo.setAttribute('aAlpha', new THREE.BufferAttribute(alphas, 1))

    const uni = {
      uOpacity: { value: 0 },
      uPixelRatio: { value: 1 },
    }
    return { galaxyGeo: geo, galaxyUniforms: uni }
  }, [])

  useEffect(() => {
    const pMat = planetMatRef.current
    const aMat = atmMatRef.current
    const rMat = ringMatRef.current
    const astMat = asteroidMatRef.current
    const gMat = galaxyStarMatRef.current
    const cMat = galaxyCoreMatRef.current
    const nMats = nebulaMatRefs.current.slice()
    const wMats = openWispMatRefs.current.slice()
    const fMats = filamentMatRefs.current.slice()
    const pfMat = pulsarFlareMatRef.current
    const pjOA = pulsarJetOuterAMatRef.current
    const pjCA = pulsarJetCoreAMatRef.current
    const pjOB = pulsarJetOuterBMatRef.current
    const pjCB = pulsarJetCoreBMatRef.current
    return () => {
      galaxyGeo.dispose()
      asteroidGeo.dispose()
      pMat?.dispose()
      aMat?.dispose()
      rMat?.dispose()
      astMat?.dispose()
      gMat?.dispose()
      cMat?.dispose()
      pfMat?.dispose()
      pjOA?.dispose()
      pjCA?.dispose()
      pjOB?.dispose()
      pjCB?.dispose()
      nMats.forEach((m) => m?.dispose())
      wMats.forEach((m) => m?.dispose())
      fMats.forEach((m) => m?.dispose())
    }
  }, [galaxyGeo, asteroidGeo])

  useFrame((state) => {
    const act = usePortfolioStore.getState().act
    const dep = act === 5 ? departureProgressRef.current : 0
    const reduced = getPrefersReducedMotion()
    const t = state.clock.elapsedTime

    // 0. Open Deep-Space Drift (BINARY_STAR: 0.21 -> 0.31)
    const openOp =
      act === 5 && !reduced
        ? smoothstep(DEPARTURE_PHASES.BINARY_STAR[0] - 0.015, DEPARTURE_PHASES.BINARY_STAR[0] + 0.015, dep) *
          (1.0 - smoothstep(DEPARTURE_PHASES.BINARY_STAR[1] - 0.025, DEPARTURE_PHASES.BINARY_STAR[1] + 0.005, dep))
        : 0.0
    if (openSpaceGroupRef.current) {
      openSpaceGroupRef.current.visible = openOp > 0.004
    }
    if (openOp > 0.004) {
      for (let i = 0; i < OPEN_SPACE_WISPS.length; i++) {
        const mat = openWispMatRefs.current[i]
        if (mat) {
          mat.uniforms.uTime.value = t
          mat.uniforms.uOpacity.value = openOp * 0.48
        }
      }
      if (asteroidMatRef.current) {
        asteroidMatRef.current.uniforms.uOpacity.value = openOp
      }
      if (asteroidMeshRef.current) {
        for (let i = 0; i < asteroidMeta.length; i++) {
          const m = asteroidMeta[i]
          ASTEROID_DUMMY.position.set(m.pos[0], m.pos[1], m.pos[2])
          ASTEROID_DUMMY.rotation.set(
            m.rot[0] + t * m.spin[0],
            m.rot[1] + t * m.spin[1],
            m.rot[2] + t * m.spin[2],
          )
          ASTEROID_DUMMY.scale.set(m.scale[0], m.scale[1], m.scale[2])
          ASTEROID_DUMMY.updateMatrix()
          asteroidMeshRef.current.setMatrixAt(i, ASTEROID_DUMMY.matrix)
        }
        asteroidMeshRef.current.instanceMatrix.needsUpdate = true
      }
    }

    // 0b. Spinning Pulsar (BINARY_STAR window, strictly hidden outside 0.21 -> 0.31)
    const pulsarWindow = act === 5 && !reduced && dep >= DEPARTURE_PHASES.BINARY_STAR[0] && dep <= DEPARTURE_PHASES.BINARY_STAR[1]
    if (pulsarGroupRef.current) {
      pulsarGroupRef.current.visible = pulsarWindow
    }
    if (pulsarWindow) {
      const pulsarOp =
        smoothstep(DEPARTURE_PHASES.BINARY_STAR[0] + 0.005, DEPARTURE_PHASES.BINARY_STAR[0] + 0.025, dep) *
        (1.0 - smoothstep(DEPARTURE_PHASES.BINARY_STAR[1] - 0.025, DEPARTURE_PHASES.BINARY_STAR[1] - 0.004, dep))
      // Precess slowly across the dark asteroid field with dramatic sweeping diagonal angle
      const sweepYaw = t * 0.52 + (dep - 0.26) * 14.0
      if (pulsarPrecessRef.current) {
        pulsarPrecessRef.current.rotation.set(0.38 + Math.sin(t * 0.35) * 0.14, sweepYaw, -0.68)
      }
      const pulse = Math.pow(Math.max(0, Math.cos(sweepYaw * 2.0)), 6.0)
      if (pulsarFlareMeshRef.current && pulsarFlareMatRef.current) {
        pulsarFlareMeshRef.current.quaternion.copy(state.camera.quaternion)
        pulsarFlareMatRef.current.uniforms.uTime.value = t
        pulsarFlareMatRef.current.uniforms.uOpacity.value = pulsarOp
        pulsarFlareMatRef.current.uniforms.uPulse.value = pulse
      }
      const syncJet = (mat) => {
        if (!mat) return
        mat.uniforms.uTime.value = t
        mat.uniforms.uOpacity.value = pulsarOp
      }
      syncJet(pulsarJetOuterAMatRef.current)
      syncJet(pulsarJetCoreAMatRef.current)
      syncJet(pulsarJetOuterBMatRef.current)
      syncJet(pulsarJetCoreBMatRef.current)
    }

    // 1. Colossal Ringed Gas Giant (RINGED_PLANET: 0.31 -> 0.42)
    const planetOp =
      act === 5 && !reduced
        ? smoothstep(DEPARTURE_PHASES.RINGED_PLANET[0] - 0.012, DEPARTURE_PHASES.RINGED_PLANET[0] + 0.018, dep) *
          (1.0 - smoothstep(DEPARTURE_PHASES.RINGED_PLANET[1] - 0.008, DEPARTURE_PHASES.RINGED_PLANET[1] + 0.002, dep))
        : 0.0
    if (planetGroupRef.current) {
      planetGroupRef.current.visible = planetOp > 0.004
    }
    if (planetOp > 0.004) {
      if (planetMatRef.current) {
        planetMatRef.current.uniforms.uTime.value = t
        planetMatRef.current.uniforms.uOpacity.value = planetOp
      }
      if (atmMatRef.current) {
        atmMatRef.current.uniforms.uOpacity.value = planetOp
      }
      if (ringMatRef.current) {
        ringMatRef.current.uniforms.uOpacity.value = planetOp
      }
    }

    // 1b. Supernova Remnant Filaments (NEBULA_PILLARS: 0.48 -> 0.58)
    const filamentWindow = act === 5 && !reduced && dep >= DEPARTURE_PHASES.NEBULA_PILLARS[0] - 0.005 && dep <= DEPARTURE_PHASES.NEBULA_PILLARS[1] + 0.02
    if (filamentGroupRef.current) {
      filamentGroupRef.current.visible = filamentWindow
    }
    if (filamentWindow) {
      const filOp =
        smoothstep(DEPARTURE_PHASES.NEBULA_PILLARS[0] - 0.004, DEPARTURE_PHASES.NEBULA_PILLARS[0] + 0.022, dep) *
        (1.0 - smoothstep(DEPARTURE_PHASES.NEBULA_PILLARS[1] - 0.015, DEPARTURE_PHASES.NEBULA_PILLARS[1] + 0.015, dep))
      for (let i = 0; i < SUPERNOVA_FILAMENTS.length; i++) {
        const mat = filamentMatRefs.current[i]
        if (mat) {
          mat.uniforms.uTime.value = t
          mat.uniforms.uOpacity.value = filOp
        }
      }
    }

    // 2. Volumetric FBM Nebula + Deep 3D Spiral Galaxy (clears completely before WORMHOLE at 0.68)
    const transitOp =
      act === 5 && !reduced
        ? smoothstep(DEPARTURE_PHASE5_END - 0.004, DEPARTURE_PHASES.NEBULA_PILLARS[0] + 0.035, dep) *
          (1.0 - smoothstep(DEPARTURE_PHASES.COLLIDING_GALAXIES[1] - 0.055, DEPARTURE_PHASES.COLLIDING_GALAXIES[1] - 0.022, dep))
        : 0.0
    if (transitGroupRef.current) {
      transitGroupRef.current.visible = transitOp > 0.004
    }
    if (transitOp > 0.004) {
      for (let i = 0; i < NEBULA_LAYERS.length; i++) {
        const mat = nebulaMatRefs.current[i]
        if (mat) {
          mat.uniforms.uTime.value = t
          mat.uniforms.uOpacity.value = transitOp
        }
      }
      if (galaxyStarMatRef.current) {
        galaxyStarMatRef.current.uniforms.uOpacity.value = transitOp
        galaxyStarMatRef.current.uniforms.uPixelRatio.value = Math.min(state.gl.getPixelRatio(), 1.5)
      }
      if (galaxyCoreMatRef.current) {
        galaxyCoreMatRef.current.uniforms.uOpacity.value = transitOp
      }
      if (galaxyCoreMeshRef.current) {
        galaxyCoreMeshRef.current.quaternion.copy(state.camera.quaternion)
      }
    }
  })

  return (
    <group name="departure-landmarks">
      {/* ============================================================
          0. OPEN DEEP-SPACE DRIFT (0.26 -> 0.38): Wisps & Micro-Asteroids
         ============================================================ */}
      <group ref={openSpaceGroupRef} name="departure-open-space" visible={false}>
        {OPEN_SPACE_WISPS.map((layer, idx) => (
          <mesh
            key={`open-wisp-${idx}`}
            position={layer.pos}
            rotation={layer.rot}
            renderOrder={0}
          >
            <planeGeometry args={[layer.scale[0], layer.scale[1]]} />
            <shaderMaterial
              ref={(el) => {
                openWispMatRefs.current[idx] = el
              }}
              vertexShader={nebulaVertexShader}
              fragmentShader={nebulaFragmentShader}
              uniforms={openWispUniformsList[idx]}
              transparent
              depthWrite={false}
              blending={THREE.AdditiveBlending}
              side={THREE.DoubleSide}
              toneMapped={false}
            />
          </mesh>
        ))}

        <instancedMesh
          ref={asteroidMeshRef}
          geometry={asteroidGeo}
          args={[null, null, ASTEROID_COUNT]}
          frustumCulled={false}
          renderOrder={3}
        >
          <shaderMaterial
            ref={asteroidMatRef}
            vertexShader={asteroidVertexShader}
            fragmentShader={asteroidFragmentShader}
            uniforms={asteroidUniforms}
            transparent
            depthWrite
            toneMapped={false}
          />
        </instancedMesh>
      </group>

      {/* ============================================================
          0b. SPINNING PULSAR (0.28 -> 0.36, hidden outside 0.26 -> 0.38)
         ============================================================ */}
      <group
        ref={pulsarGroupRef}
        name="departure-spinning-pulsar"
        position={PULSAR_POS}
        visible={false}
      >
        {/* Blazing ice-blue neutron star core */}
        <mesh renderOrder={3}>
          <sphereGeometry args={[0.78, 24, 24]} />
          <meshBasicMaterial color={[1.55, 1.95, 2.5]} toneMapped={false} />
        </mesh>

        {/* Slowly precessing relativistic magnetic axis + opposing jet beams */}
        <group ref={pulsarPrecessRef} rotation={[0.38, 0, -0.68]}>
          {/* +Y relativistic jet (violet outer sheath + ice-blue blazing core) */}
          <mesh position={[0, 62, 0]} renderOrder={2}>
            <cylinderGeometry args={[2.9, 0.34, 124, 18, 1, true]} />
            <shaderMaterial
              ref={pulsarJetOuterAMatRef}
              vertexShader={pulsarJetVertexShader}
              fragmentShader={pulsarJetFragmentShader}
              uniforms={pulsarJetOuterAUniforms}
              transparent
              depthWrite={false}
              blending={THREE.AdditiveBlending}
              side={THREE.DoubleSide}
              toneMapped={false}
            />
          </mesh>
          <mesh position={[0, 60, 0]} renderOrder={3}>
            <cylinderGeometry args={[1.05, 0.13, 120, 14, 1, true]} />
            <shaderMaterial
              ref={pulsarJetCoreAMatRef}
              vertexShader={pulsarJetVertexShader}
              fragmentShader={pulsarJetFragmentShader}
              uniforms={pulsarJetCoreAUniforms}
              transparent
              depthWrite={false}
              blending={THREE.AdditiveBlending}
              side={THREE.DoubleSide}
              toneMapped={false}
            />
          </mesh>

          {/* -Y opposing relativistic jet */}
          <group rotation={[Math.PI, 0, 0]}>
            <mesh position={[0, 62, 0]} renderOrder={2}>
              <cylinderGeometry args={[2.9, 0.34, 124, 18, 1, true]} />
              <shaderMaterial
                ref={pulsarJetOuterBMatRef}
                vertexShader={pulsarJetVertexShader}
                fragmentShader={pulsarJetFragmentShader}
                uniforms={pulsarJetOuterBUniforms}
                transparent
                depthWrite={false}
                blending={THREE.AdditiveBlending}
                side={THREE.DoubleSide}
                toneMapped={false}
              />
            </mesh>
            <mesh position={[0, 60, 0]} renderOrder={3}>
              <cylinderGeometry args={[1.05, 0.13, 120, 14, 1, true]} />
              <shaderMaterial
                ref={pulsarJetCoreBMatRef}
                vertexShader={pulsarJetVertexShader}
                fragmentShader={pulsarJetFragmentShader}
                uniforms={pulsarJetCoreBUniforms}
                transparent
                depthWrite={false}
                blending={THREE.AdditiveBlending}
                side={THREE.DoubleSide}
                toneMapped={false}
              />
            </mesh>
          </group>
        </group>

        {/* Subtle volumetric core lens flare billboard */}
        <mesh ref={pulsarFlareMeshRef} renderOrder={4}>
          <planeGeometry args={[38, 38]} />
          <shaderMaterial
            ref={pulsarFlareMatRef}
            vertexShader={nebulaVertexShader}
            fragmentShader={pulsarFlareFragmentShader}
            uniforms={pulsarFlareUniforms}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            toneMapped={false}
          />
        </mesh>
      </group>

      {/* ============================================================
          1. COLOSSAL RINGED GAS GIANT (0.36 -> 0.50 Approach & Close Flyby)
         ============================================================ */}
      <group
        ref={planetGroupRef}
        name="departure-ringed-gas-giant"
        position={GAS_GIANT_POS}
        rotation={GAS_GIANT_ROT}
        visible={false}
      >
        {/* Turbulent banded gas giant sphere */}
        <mesh renderOrder={1}>
          <sphereGeometry args={[GAS_GIANT_RADIUS, 72, 48]} />
          <shaderMaterial
            ref={planetMatRef}
            vertexShader={planetVertexShader}
            fragmentShader={planetFragmentShader}
            uniforms={planetUniforms}
            transparent
            depthWrite
            toneMapped={false}
          />
        </mesh>

        {/* Outer Rayleigh/Mie Fresnel atmosphere limb shell */}
        <mesh renderOrder={2}>
          <sphereGeometry args={[GAS_GIANT_RADIUS * 1.045, 64, 42]} />
          <shaderMaterial
            ref={atmMatRef}
            vertexShader={atmosphereVertexShader}
            fragmentShader={atmosphereFragmentShader}
            uniforms={atmUniforms}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            side={THREE.BackSide}
            toneMapped={false}
          />
        </mesh>

        {/* High-res shadowed concentric ice rings with Cassini division */}
        <mesh rotation={[-Math.PI / 2, 0, 0]} renderOrder={2}>
          <ringGeometry args={[RING_INNER_R, RING_OUTER_R, 128, 2]} />
          <shaderMaterial
            ref={ringMatRef}
            vertexShader={ringVertexShader}
            fragmentShader={ringFragmentShader}
            uniforms={ringUniforms}
            transparent
            depthWrite={false}
            side={THREE.DoubleSide}
            toneMapped={false}
          />
        </mesh>
      </group>

      {/* ============================================================
          1b. SUPERNOVA REMNANT FILAMENTS (0.56 -> 0.62, hidden outside 0.55 -> 0.64)
         ============================================================ */}
      <group ref={filamentGroupRef} name="departure-supernova-filaments" visible={false}>
        {SUPERNOVA_FILAMENTS.map((fil, idx) => (
          <mesh
            key={`filament-${idx}`}
            position={fil.pos}
            rotation={fil.rot}
            renderOrder={1}
          >
            <planeGeometry args={[fil.scale[0], fil.scale[1]]} />
            <shaderMaterial
              ref={(el) => {
                filamentMatRefs.current[idx] = el
              }}
              vertexShader={nebulaVertexShader}
              fragmentShader={filamentFragmentShader}
              uniforms={filamentUniformsList[idx]}
              transparent
              depthWrite={false}
              blending={THREE.AdditiveBlending}
              side={THREE.DoubleSide}
              toneMapped={false}
            />
          </mesh>
        ))}
      </group>

      {/* ============================================================
          2. VOLUMETRIC FBM NEBULA & 3D SPIRAL GALAXY (0.59 -> 0.67)
         ============================================================ */}
      <group ref={transitGroupRef} name="departure-nebula-galaxy" visible={false}>
        {/* 7 staggered domain-warped FBM volumetric nebula layers (zero hard quad edges) */}
        {NEBULA_LAYERS.map((layer, idx) => (
          <mesh
            key={`nebula-${idx}`}
            position={layer.pos}
            rotation={layer.rot}
            renderOrder={1}
          >
            <planeGeometry args={[layer.scale[0], layer.scale[1]]} />
            <shaderMaterial
              ref={(el) => {
                nebulaMatRefs.current[idx] = el
              }}
              vertexShader={nebulaVertexShader}
              fragmentShader={nebulaFragmentShader}
              uniforms={nebulaUniformsList[idx]}
              transparent
              depthWrite={false}
              blending={THREE.AdditiveBlending}
              side={THREE.DoubleSide}
              toneMapped={false}
            />
          </mesh>
        ))}

        {/* Deep 12,000-star logarithmic 3D spiral galaxy */}
        <group position={GALAXY_POS} rotation={GALAXY_ROT}>
          <points geometry={galaxyGeo} frustumCulled={false} renderOrder={2}>
            <shaderMaterial
              ref={galaxyStarMatRef}
              vertexShader={galaxyStarVertexShader}
              fragmentShader={galaxyStarFragmentShader}
              uniforms={galaxyUniforms}
              transparent
              depthWrite={false}
              blending={THREE.AdditiveBlending}
              toneMapped={false}
            />
          </points>
        </group>

        {/* Warm-gold galactic core billboard */}
        <mesh ref={galaxyCoreMeshRef} position={GALAXY_POS} renderOrder={2}>
          <planeGeometry args={[38, 38]} />
          <shaderMaterial
            ref={galaxyCoreMatRef}
            vertexShader={nebulaVertexShader}
            fragmentShader={galaxyCoreFragmentShader}
            uniforms={galaxyCoreUniforms}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            toneMapped={false}
          />
        </mesh>
      </group>
    </group>
  )
}
