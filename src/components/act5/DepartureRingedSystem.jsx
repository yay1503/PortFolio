import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import {
  departureLightRigRef,
  departureProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'
import { getPrefersReducedMotion } from '../../utils/reducedMotion'
import { DEPARTURE_PHASES } from '../../utils/departureTimeline'
import { smoothstep } from './departurePath'

const PLANET_BASE_R = 26.0
const RING_INNER_R = 32.2
const RING_OUTER_R = 68.0
const RING_DUST_COUNT = 2400
const GAS_GIANT_ROT = new THREE.Euler(0.46, -0.22, -0.26)
const GAS_GIANT_QUAT = new THREE.Quaternion().setFromEuler(GAS_GIANT_ROT)

// Shared grazing sunlight vector illuminating BOTH the colossal gas giant and foreground icy moon identically
const SUN_DIR_WORLD = new THREE.Vector3(-0.34, 0.42, -0.84).normalize()

const SCRATCH_FWD = new THREE.Vector3()
const SCRATCH_RIGHT = new THREE.Vector3()
const SCRATCH_UP = new THREE.Vector3()
const SCRATCH_SUN_VIEW = new THREE.Vector3()
const SCRATCH_PLANET_WORLD = new THREE.Vector3()

function createRng(seed) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

// ---------------------------------------------------------------------------
// Shared WebGL2-Safe Noise & Voronoi GLSL (zero sin precision artifacts)
// ---------------------------------------------------------------------------
const sharedNoiseGLSL = /* glsl */ `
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

  vec3 hash33(vec3 p3) {
    p3 = fract(p3 * vec3(0.1031, 0.1030, 0.0973));
    p3 += dot(p3, p3.yxz + 33.33);
    return fract((p3.xxy + p3.yxx) * p3.zyx);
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

  float fbm3D_2(vec3 p) {
    float val = 0.56 * noise3D(p);
    p = p * 2.12 + vec3(3.1, 7.4, 2.3);
    val += 0.30 * noise3D(p);
    return val;
  }

  // Returns vec2(closestDist, edgeDist) for procedural craters & tectonic fracture plates
  vec2 voronoi3D(vec3 x) {
    vec3 n = floor(x);
    vec3 f = fract(x);
    float d1 = 8.0;
    float d2 = 8.0;
    for (int k = -1; k <= 1; k++) {
      for (int j = -1; j <= 1; j++) {
        for (int i = -1; i <= 1; i++) {
          vec3 g = vec3(float(i), float(j), float(k));
          vec3 o = hash33(n + g);
          vec3 r = g + o - f;
          float d = dot(r, r);
          if (d < d1) {
            d2 = d1;
            d1 = d;
          } else if (d < d2) {
            d2 = d;
          }
        }
      }
    }
    return vec2(sqrt(d1), sqrt(d2) - sqrt(d1));
  }
`

// ---------------------------------------------------------------------------
// 1. Turbulent Banded Gas Giant + Atmosphere + Shadowed Concentric Rings
// ---------------------------------------------------------------------------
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
    vec3 sun = normalize(uSunDir);

    float lat = vLocalPos.y;
    float shear = uTime * 0.008;
    vec3 flowP = vec3(vLocalPos.x * 2.6 + shear, lat * 6.5, vLocalPos.z * 2.6 - shear * 0.6);
    float warp = fbm3D(flowP) - 0.5;
    float fine = fbm3D(flowP * 2.4 + vec3(warp * 1.9, warp * 0.7, 3.1));

    float bandCoord = lat * 15.0 + warp * 2.8 + fine * 0.65;
    float zonal = clamp((sin(bandCoord) * 0.5 + 0.5) * 0.68 + (sin(bandCoord * 2.15 + 1.4 + warp * 1.8) * 0.5 + 0.5) * 0.32, 0.0, 1.0);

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

    float ndl = dot(n, sun);
    float terminator = smoothstep(-0.04, 0.42, ndl);
    float limbDark = pow(clamp(dot(n, v), 0.0, 1.0), 0.42);

    vec3 nightCol = vec3(0.002, 0.004, 0.011);
    vec3 scatterRim = vec3(0.09, 0.28, 0.58) * exp(-pow((ndl + 0.02) / 0.13, 2.0)) * (1.0 - clamp(dot(n, v), 0.0, 1.0)) * 0.52;
    vec3 dayCol = albedo * (0.10 + 0.98 * terminator) * limbDark;

    float fresnel = pow(1.0 - clamp(dot(n, v), 0.0, 1.0), 4.6);
    vec3 atmTint = mix(vec3(0.361, 0.784, 1.0), vec3(0.902, 0.969, 1.0), fresnel);
    vec3 atmGlow = atmTint * fresnel * smoothstep(-0.22, 0.28, ndl) * 0.68;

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

    float ndv = clamp(dot(-n, v), 0.0, 1.0);
    float shellGlow = pow(clamp(1.0 - ndv, 0.0, 1.0), 6.2);
    float limbSharp = exp(-pow((ndv - 0.085) / 0.068, 2.0));

    float ndl = dot(n, sun);
    float sunWrap = smoothstep(-0.26, 0.36, ndl);
    float mieForward = pow(clamp(dot(-v, sun), 0.0, 1.0), 5.0) * 0.38;

    vec3 colBlue = vec3(0.361, 0.784, 1.0);    // #5CC8FF
    vec3 colCyanIce = vec3(0.902, 0.969, 1.0); // #E6F7FF
    vec3 col = mix(colBlue, colCyanIce, clamp(limbSharp * 0.55 + mieForward * 0.35, 0.0, 1.0));

    float intensity = (limbSharp * 0.98 + shellGlow * 0.44) * (0.02 + 0.98 * sunWrap);
    float alpha = clamp(intensity * uOpacity * 0.78, 0.0, 0.88);
    if (alpha <= 0.003) discard;
    gl_FragColor = vec4(col * 1.05, alpha);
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

    float edgeMask = smoothstep(0.0, 0.06, rn) * (1.0 - smoothstep(0.90, 1.0, rn));
    float ring1 = sin(rn * 92.0) * 0.5 + 0.5;
    float ring2 = sin(rn * 238.0 + 1.3) * 0.5 + 0.5;
    float ring3 = noise2D(vec2(rn * 48.0, 2.7));
    float density = clamp(0.32 + ring1 * 0.34 + ring2 * 0.16 + ring3 * 0.24, 0.0, 1.0);

    // Distinct dark Cassini gap & narrower Encke division
    float cassini = 1.0 - exp(-pow((rn - 0.58) / 0.036, 2.0)) * 0.94;
    float encke = 1.0 - exp(-pow((rn - 0.84) / 0.011, 2.0)) * 0.78;
    density *= cassini * encke;

    vec3 sun = normalize(uSunDir);
    vec3 toFrag = vWorldPos - uPlanetCenter;
    float projAlongSun = dot(toFrag, sun);
    float shadow = 1.0;
    if (projAlongSun < 0.0) {
      vec3 perpVec = toFrag - sun * projAlongSun;
      float perpDist = length(perpVec);
      shadow = smoothstep(uPlanetR * 0.94, uPlanetR * 1.04, perpDist);
    }

    vec3 v = normalize(cameraPosition - vWorldPos);
    float forwardScatter = pow(clamp(dot(-v, sun), 0.0, 1.0), 3.0) * 0.34;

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
// 2. Ring-Dust Micro-Glitter Band (strictly inside ring plane, sparkles at 0.36 -> 0.40)
// ---------------------------------------------------------------------------
const dustGlitterVertexShader = /* glsl */ `
  attribute float aSize;
  attribute float aPhase;
  attribute vec3 aColor;

  uniform float uTime;
  uniform float uOpacity;
  uniform float uGlintBoost;
  uniform float uPixelRatio;
  uniform float uPlanetR;
  uniform vec3 uPlanetCenter;
  uniform vec3 uSunDir;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vec4 mvPos = viewMatrix * wp;
    float dist = max(1.0, -mvPos.z);

    // Mask out glitter inside the planet's analytical shadow cone
    vec3 sun = normalize(uSunDir);
    vec3 toFrag = wp.xyz - uPlanetCenter;
    float proj = dot(toFrag, sun);
    float shadow = 1.0;
    if (proj < 0.0) {
      float perpDist = length(toFrag - sun * proj);
      shadow = smoothstep(uPlanetR * 0.94, uPlanetR * 1.05, perpDist);
    }

    float twinkle = pow(clamp(0.5 + 0.5 * sin(uTime * 4.8 + aPhase * 42.0), 0.0, 1.0), 5.0);
    gl_PointSize = clamp(aSize * uPixelRatio * (135.0 / dist) * (0.7 + twinkle * 1.4), 1.0, 7.5);
    gl_Position = projectionMatrix * mvPos;
    vColor = mix(aColor, vec3(1.0, 0.98, 0.95), twinkle * 0.65);
    vAlpha = uOpacity * shadow * (0.22 + 0.78 * twinkle) * (0.35 + 0.95 * uGlintBoost);
  }
`

const dustGlitterFragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    if (vAlpha <= 0.004) discard;
    vec2 d = (gl_PointCoord - 0.5) * 2.0;
    float r2 = dot(d, d);
    if (r2 >= 1.0) discard;
    float core = exp(-r2 * 16.0);
    float glint = exp(-r2 * 4.5) * 0.35;
    gl_FragColor = vec4(vColor * (1.25 + core * 1.4), clamp((core + glint) * vAlpha, 0.0, 1.0));
  }
`

// ---------------------------------------------------------------------------
// 3. Foreground Cratered Icy Moon Shader (Europa / Enceladus inspired)
// ---------------------------------------------------------------------------
const moonVertexShader = /* glsl */ `
  varying vec3 vLocalDir;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    vLocalDir = normalize(position);
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`

const moonFragmentShader = /* glsl */ `
  uniform float uOpacity;
  uniform vec3 uSunDir;

  varying vec3 vLocalDir;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  ${sharedNoiseGLSL}

  void main() {
    if (uOpacity <= 0.004) discard;

    vec3 nBase = normalize(vWorldNormal);
    vec3 v = normalize(cameraPosition - vWorldPos);
    vec3 sun = normalize(uSunDir);

    float baseNdl = dot(nBase, sun);
    float crescentRim = pow(1.0 - clamp(dot(nBase, v), 0.0, 1.0), 3.6) * smoothstep(-0.18, 0.28, baseNdl);
    float terminatorGate = smoothstep(-0.08, 0.36, baseNdl);

    vec3 colFrost = vec3(0.847, 0.902, 0.949);    // #D8E6F2 pale frost
    vec3 colSubIce = vec3(0.490, 0.610, 0.720);   // cool shadowed ice basin
    vec3 colFracture = vec3(0.102, 0.141, 0.200); // #1A2433 dark tectonic lineae

    // Early-out on completely unlit nightside pixels before running Voronoi/FBM crater math
    if (terminatorGate <= 0.001) {
      vec3 darkCol = vec3(0.004, 0.006, 0.013) + colSubIce * 0.007 + vec3(0.70, 0.86, 1.0) * crescentRim * 0.62;
      gl_FragColor = vec4(darkCol, uOpacity);
      return;
    }

    // Primary procedural Voronoi craters + lightweight 2-octave micro-pitting mask (replaces 2nd 27-cell Voronoi)
    vec3 warp = vec3(
      fbm3D_2(vLocalDir * 3.8) - 0.5,
      fbm3D_2(vLocalDir * 3.8 + vec3(4.1, 1.9, 7.2)) - 0.5,
      fbm3D_2(vLocalDir * 3.8 + vec3(2.3, 6.7, 3.1)) - 0.5
    );
    vec2 crBig = voronoi3D(vLocalDir * 4.6 + warp * 0.14);
    float pitField = fbm3D_2(vLocalDir * 12.0 + warp * 0.18);
    float smallPit = 1.0 - smoothstep(0.18, 0.42, pitField);
    float smallRim = exp(-pow((pitField - 0.42) / 0.07, 2.0)) * 0.85;

    // Crater bowl depression + raised sunlit rim lip
    float bowlBig = 1.0 - smoothstep(0.18, 0.42, crBig.x);
    float rimBig = exp(-pow((crBig.x - 0.42) / 0.055, 2.0));

    // Europa-style intersecting dark tectonic ice fractures (lineae)
    float fracA = 1.0 - smoothstep(0.0, 0.048, crBig.y);
    float fracB = 1.0 - smoothstep(0.0, 0.036, abs(fbm3D_2(vLocalDir * 5.2 + warp * 1.4) - 0.5));
    float fractures = clamp(fracA * 0.85 + fracB * 0.65, 0.0, 1.0);

    // Reuse warp noise instead of evaluating an extra fbm3D for frost variation
    float frostVar = clamp(0.5 + (warp.x + warp.y) * 0.9, 0.0, 1.0);
    vec3 albedo = mix(colSubIce, colFrost, clamp(0.42 + frostVar * 0.58 + rimBig * 0.25 + smallRim * 0.15 - bowlBig * 0.38 - smallPit * 0.22, 0.0, 1.0));
    albedo = mix(albedo, colFracture, fractures * 0.84);

    // Perturb lighting term using crater/fracture height gradient so relief pops crisp along the terminator
    float reliefBoost = (rimBig - bowlBig * 0.8) * 0.28 + (smallRim - smallPit * 0.6) * 0.18 - fractures * 0.22;
    float ndl = baseNdl + reliefBoost * 0.45;
    // Exact same directional light as Gas Giant -> ~70% crisp dark shadow, blazing white-blue crescent edge
    float terminator = smoothstep(0.02, 0.36, ndl);

    vec3 halfV = normalize(sun + v);
    float iceSpec = pow(max(0.0, dot(nBase, halfV)), 18.0) * (1.0 - fractures * 0.75) * terminator;

    // Tone down albedo/emissive ~25% below selective bloom threshold (0.90) so craters & fractures stay razor crisp
    vec3 nightCol = vec3(0.004, 0.006, 0.013) + albedo * 0.014;
    vec3 dayCol = albedo * (0.10 + 0.72 * terminator) + vec3(0.84, 0.93, 1.0) * iceSpec * 0.24;
    vec3 col = mix(nightCol, dayCol, terminator) + vec3(0.70, 0.86, 1.0) * crescentRim * 0.62;

    gl_FragColor = vec4(col, uOpacity);
  }
`

const rearStarFlareVertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

// Distant brilliant Blue-White Supergiant star-point with delicate 4-point cross flare for REAR CAM
const rearStarFlareFragmentShader = /* glsl */ `
  uniform float uOpacity;
  varying vec2 vUv;

  void main() {
    if (uOpacity <= 0.004) discard;
    vec2 p = (vUv - 0.5) * 2.0;
    float r = length(p);
    if (r >= 1.0) discard;

    float core = exp(-r * r * 110.0);
    float halo = exp(-r * r * 14.0) * 0.42;
    float spikeX = exp(-abs(p.y) * 52.0) * exp(-p.x * p.x * 6.5);
    float spikeY = exp(-abs(p.x) * 52.0) * exp(-p.y * p.y * 6.5);
    float spikes = (spikeX + spikeY) * 0.72;

    vec3 colWhite = vec3(1.0, 1.0, 1.0);
    vec3 colCyan  = vec3(0.45, 0.80, 1.0);
    vec3 col = mix(colCyan, colWhite, clamp(core * 1.4 + spikes * 0.45, 0.0, 1.0));
    float alpha = clamp((core * 1.15 + halo + spikes) * uOpacity, 0.0, 1.0);
    gl_FragColor = vec4(col * 1.65, alpha);
  }
`

export default function DepartureRingedSystem() {
  const rootGroupRef = useRef(null)
  const planetGroupRef = useRef(null)
  const planetMatRef = useRef(null)
  const atmMatRef = useRef(null)
  const ringMatRef = useRef(null)
  const dustMatRef = useRef(null)
  const bounceLightRef = useRef(null)
  const moonGroupRef = useRef(null)
  const moonMatRef = useRef(null)
  const rearStarRef = useRef(null)
  const rearStarMatRef = useRef(null)

  const planetUniforms = useMemo(
    () => ({ uTime: { value: 0 }, uOpacity: { value: 0 }, uSunDir: { value: SUN_DIR_WORLD.clone() } }),
    [],
  )
  const atmUniforms = useMemo(
    () => ({ uOpacity: { value: 0 }, uSunDir: { value: SUN_DIR_WORLD.clone() } }),
    [],
  )
  const ringUniforms = useMemo(
    () => ({
      uOpacity: { value: 0 },
      uInnerR: { value: RING_INNER_R },
      uOuterR: { value: RING_OUTER_R },
      uPlanetR: { value: PLANET_BASE_R },
      uPlanetCenter: { value: new THREE.Vector3() },
      uSunDir: { value: SUN_DIR_WORLD.clone() },
    }),
    [],
  )
  const moonUniforms = useMemo(
    () => ({ uOpacity: { value: 0 }, uSunDir: { value: SUN_DIR_WORLD.clone() } }),
    [],
  )
  const rearStarUniforms = useMemo(() => ({ uOpacity: { value: 0 } }), [])

  // Deterministic micro-glitter dust particles lying strictly inside the ring plane
  const { dustGeo, dustUniforms } = useMemo(() => {
    const rng = createRng(772291)
    const positions = new Float32Array(RING_DUST_COUNT * 3)
    const colors = new Float32Array(RING_DUST_COUNT * 3)
    const sizes = new Float32Array(RING_DUST_COUNT)
    const phases = new Float32Array(RING_DUST_COUNT)

    const colIce = new THREE.Color('#DCEBFF')
    const colGold = new THREE.Color('#F5E6CC')
    const tmp = new THREE.Color()

    for (let i = 0; i < RING_DUST_COUNT; i++) {
      let rn = rng()
      // Avoid populating densely inside the Cassini division (rn ~ 0.58)
      if (Math.abs(rn - 0.58) < 0.036) rn += 0.08
      rn = Math.min(0.98, Math.max(0.02, rn))
      const r = RING_INNER_R + rn * (RING_OUTER_R - RING_INNER_R)
      const angle = rng() * Math.PI * 2

      positions[i * 3 + 0] = Math.cos(angle) * r
      positions[i * 3 + 1] = Math.sin(angle) * r
      positions[i * 3 + 2] = (rng() - 0.5) * 0.45

      tmp.copy(colIce).lerp(colGold, rng() * 0.35)
      colors[i * 3 + 0] = tmp.r
      colors[i * 3 + 1] = tmp.g
      colors[i * 3 + 2] = tmp.b
      sizes[i] = 0.75 + Math.pow(rng(), 2.2) * 1.9
      phases[i] = rng()
    }

    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3))
    geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1))
    geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1))

    return {
      dustGeo: geo,
      dustUniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uGlintBoost: { value: 0 },
        uPixelRatio: { value: 1 },
        uPlanetR: { value: PLANET_BASE_R },
        uPlanetCenter: { value: new THREE.Vector3() },
        uSunDir: { value: SUN_DIR_WORLD.clone() },
      },
    }
  }, [])

  useEffect(() => {
    const mats = [planetMatRef.current, atmMatRef.current, ringMatRef.current, dustMatRef.current, moonMatRef.current, rearStarMatRef.current]
    return () => {
      dustGeo.dispose()
      mats.forEach((m) => m?.dispose())
    }
  }, [dustGeo])

  useFrame((state) => {
    const act = usePortfolioStore.getState().act
    const dep = act === 5 ? departureProgressRef.current : 0
    const reduced = getPrefersReducedMotion()
    // Stay mounted across both RINGED_PLANET (0.30->0.42) and REAR_CAM (0.42->0.48) for receding landmark continuity
    const inWindow = act === 5 && !reduced && dep >= 0.30 && dep <= 0.486
    const isRearCam = dep >= DEPARTURE_PHASES.REAR_CAM[0] && dep < DEPARTURE_PHASES.REAR_CAM[1]
    const t = state.clock.elapsedTime

    if (rootGroupRef.current) {
      rootGroupRef.current.visible = inWindow
    }
    if (!inWindow) {
      if (bounceLightRef.current) bounceLightRef.current.intensity = 0
      return
    }

    // Smooth camera basis
    SCRATCH_FWD.set(0, 0, -1).applyQuaternion(state.camera.quaternion).normalize()
    SCRATCH_RIGHT.set(1, 0, 0).applyQuaternion(state.camera.quaternion).normalize()
    SCRATCH_UP.set(0, 1, 0).applyQuaternion(state.camera.quaternion).normalize()
    const aspect = state.size.width / Math.max(1, state.size.height)
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(state.camera.fov) * 0.5)

    // In REAR_CAM (0.42->0.48), render receding 3D line of sight:
    // Ringed Gas Giant crescent (~14% screen height, mid-right) + distant Blue Supergiant star-point (closer to HOME)
    if (isRearCam) {
      const rearT = THREE.MathUtils.clamp(
        (dep - DEPARTURE_PHASES.REAR_CAM[0]) / (DEPARTURE_PHASES.REAR_CAM[1] - DEPARTURE_PHASES.REAR_CAM[0]),
        0,
        1,
      )
      // Dramatic side-backlit crescent sun vector
      SCRATCH_SUN_VIEW.copy(SCRATCH_RIGHT).multiplyScalar(-0.78)
        .addScaledVector(SCRATCH_UP, 0.30)
        .addScaledVector(SCRATCH_FWD, 0.54)
        .normalize()

      const pDist = THREE.MathUtils.lerp(76.0, 96.0, rearT)
      const pHalfH = pDist * tanHalf
      const pHalfW = pHalfH * aspect
      const rearPlanetScale = (pHalfH * THREE.MathUtils.lerp(0.16, 0.125, rearT)) / PLANET_BASE_R

      if (planetGroupRef.current) {
        planetGroupRef.current.visible = true
        planetGroupRef.current.position
          .copy(state.camera.position)
          .addScaledVector(SCRATCH_FWD, pDist)
          .addScaledVector(SCRATCH_RIGHT, pHalfW * THREE.MathUtils.lerp(0.46, 0.54, rearT))
          .addScaledVector(SCRATCH_UP, pHalfH * THREE.MathUtils.lerp(0.16, 0.12, rearT))
        planetGroupRef.current.scale.setScalar(rearPlanetScale)
        planetGroupRef.current.quaternion.copy(state.camera.quaternion).multiply(GAS_GIANT_QUAT)
        SCRATCH_PLANET_WORLD.copy(planetGroupRef.current.position)
      }
      if (planetMatRef.current) {
        planetMatRef.current.uniforms.uTime.value = t
        planetMatRef.current.uniforms.uOpacity.value = 0.96
        planetMatRef.current.uniforms.uSunDir.value.copy(SCRATCH_SUN_VIEW)
      }
      if (atmMatRef.current) {
        atmMatRef.current.uniforms.uOpacity.value = 0.96
        atmMatRef.current.uniforms.uSunDir.value.copy(SCRATCH_SUN_VIEW)
      }
      if (ringMatRef.current) {
        ringMatRef.current.uniforms.uOpacity.value = 0.92
        ringMatRef.current.uniforms.uPlanetR.value = PLANET_BASE_R * rearPlanetScale
        ringMatRef.current.uniforms.uPlanetCenter.value.copy(SCRATCH_PLANET_WORLD)
        ringMatRef.current.uniforms.uSunDir.value.copy(SCRATCH_SUN_VIEW)
      }
      if (dustMatRef.current) dustMatRef.current.uniforms.uOpacity.value = 0
      if (bounceLightRef.current) bounceLightRef.current.intensity = 0
      if (moonGroupRef.current) moonGroupRef.current.visible = false

      if (rearStarRef.current && rearStarMatRef.current) {
        const sDist = 112.0
        const sHalfH = sDist * tanHalf
        const sHalfW = sHalfH * aspect
        rearStarRef.current.visible = true
        rearStarRef.current.position
          .copy(state.camera.position)
          .addScaledVector(SCRATCH_FWD, sDist)
          .addScaledVector(SCRATCH_RIGHT, sHalfW * 0.21)
          .addScaledVector(SCRATCH_UP, sHalfH * 0.08)
        rearStarRef.current.quaternion.copy(state.camera.quaternion)
        const sSize = sHalfH * 0.14
        rearStarRef.current.scale.set(sSize, sSize, 1)
        rearStarMatRef.current.uniforms.uOpacity.value = 0.95
      }
      return
    }

    if (rearStarRef.current) rearStarRef.current.visible = false

    // Single physical upper-left side grazing sun vector: lights ~40% of gas giant zonal bands
    // AND carves dramatic half-lit craters + ~70% moody shadow on the foreground icy moon
    SCRATCH_SUN_VIEW.copy(SCRATCH_RIGHT).multiplyScalar(-0.88)
      .addScaledVector(SCRATCH_UP, 0.34)
      .addScaledVector(SCRATCH_FWD, 0.32)
      .normalize()

    // 1. Long-range approach (0.31 -> 0.39) -> clean exit behind shuttle by 0.42
    const approachT = THREE.MathUtils.clamp((dep - 0.308) / 0.082, 0, 1)
    const easeApp = Math.pow(approachT, 1.38)
    const passT = smoothstep(0.388, 0.422, dep)

    const planetOp =
      smoothstep(DEPARTURE_PHASES.RINGED_PLANET[0] - 0.008, DEPARTURE_PHASES.RINGED_PLANET[0] + 0.012, dep) *
      (1.0 - smoothstep(0.408, 0.422, dep))

    const pDist = THREE.MathUtils.lerp(148.0, 62.0, easeApp) - passT * 24.0
    const pHalfH = pDist * tanHalf
    const pHalfW = pHalfH * aspect
    // Small razor-sharp crescent at 0.32 (~7% screen height) -> colossal 65-80% lower-left frame at 0.38
    const targetScreenRadiusFrac = THREE.MathUtils.lerp(0.068, 0.56, easeApp) + passT * 0.14
    const planetScale = (targetScreenRadiusFrac * pHalfH) / PLANET_BASE_R
    const leftOff = THREE.MathUtils.lerp(-0.28, -0.58, easeApp) - passT * 0.42
    const downOff = THREE.MathUtils.lerp(0.04, -0.34, easeApp) - passT * 0.25

    if (planetGroupRef.current) {
      planetGroupRef.current.visible = planetOp > 0.004
      planetGroupRef.current.position
        .copy(state.camera.position)
        .addScaledVector(SCRATCH_FWD, pDist)
        .addScaledVector(SCRATCH_RIGHT, leftOff * pHalfW)
        .addScaledVector(SCRATCH_UP, downOff * pHalfH)
      planetGroupRef.current.scale.setScalar(planetScale)
      planetGroupRef.current.quaternion.copy(state.camera.quaternion).multiply(GAS_GIANT_QUAT)
      SCRATCH_PLANET_WORLD.copy(planetGroupRef.current.position)
    }

    if (planetMatRef.current) {
      planetMatRef.current.uniforms.uTime.value = t
      planetMatRef.current.uniforms.uOpacity.value = planetOp
      planetMatRef.current.uniforms.uSunDir.value.copy(SCRATCH_SUN_VIEW)
    }
    if (atmMatRef.current) {
      atmMatRef.current.uniforms.uOpacity.value = planetOp
      atmMatRef.current.uniforms.uSunDir.value.copy(SCRATCH_SUN_VIEW)
    }
    if (ringMatRef.current) {
      ringMatRef.current.uniforms.uOpacity.value = planetOp
      ringMatRef.current.uniforms.uPlanetR.value = PLANET_BASE_R * planetScale
      ringMatRef.current.uniforms.uPlanetCenter.value.copy(SCRATCH_PLANET_WORLD)
      ringMatRef.current.uniforms.uSunDir.value.copy(SCRATCH_SUN_VIEW)
    }
    if (dustMatRef.current) {
      const glintBoost = smoothstep(0.354, 0.372, dep) * (1.0 - smoothstep(0.398, 0.415, dep))
      dustMatRef.current.uniforms.uTime.value = t
      dustMatRef.current.uniforms.uOpacity.value = planetOp * glintBoost
      dustMatRef.current.uniforms.uGlintBoost.value = glintBoost
      dustMatRef.current.uniforms.uPixelRatio.value = Math.min(state.gl.getPixelRatio(), 1.5)
      dustMatRef.current.uniforms.uPlanetR.value = PLANET_BASE_R * planetScale
      dustMatRef.current.uniforms.uPlanetCenter.value.copy(SCRATCH_PLANET_WORLD)
      dustMatRef.current.uniforms.uSunDir.value.copy(SCRATCH_SUN_VIEW)
    }

    // Subtle cool-blue bounce light from sunlit upper clouds via fixed Act 5 rig
    const bounceEnv = smoothstep(0.34, 0.375, dep) * (1.0 - smoothstep(0.405, 0.422, dep))
    const rig = departureLightRigRef.current
    if (bounceEnv > 0.001) {
      rig.activePhase = 'ringed'
      rig.key.intensity = 0
      rig.fill.x = state.camera.position.x + SCRATCH_FWD.x * 6.0 - SCRATCH_RIGHT.x * 3.5 - SCRATCH_UP.x * 4.5
      rig.fill.y = state.camera.position.y + SCRATCH_FWD.y * 6.0 - SCRATCH_RIGHT.y * 3.5 - SCRATCH_UP.y * 4.5
      rig.fill.z = state.camera.position.z + SCRATCH_FWD.z * 6.0 - SCRATCH_RIGHT.z * 3.5 - SCRATCH_UP.z * 4.5
      rig.fill.color = '#72B8FF'
      rig.fill.intensity = bounceEnv * 3.8
      rig.fill.distance = 48
      rig.fill.decay = 1.2
    } else if (rig.activePhase === 'ringed') {
      rig.fill.intensity = 0
      rig.activePhase = ''
    }

    // 2. Foreground Cratered Icy Moon Graze (0.36 -> 0.41, strong 3D parallax lower-right/right)
    const moonOp = smoothstep(0.352, 0.368, dep) * (1.0 - smoothstep(0.404, 0.420, dep))
    if (moonGroupRef.current && moonMatRef.current) {
      moonGroupRef.current.visible = moonOp > 0.004
      if (moonOp > 0.004) {
        const mt = THREE.MathUtils.clamp((dep - 0.354) / 0.064, 0, 1)
        const mDist = THREE.MathUtils.lerp(22.0, 12.2, mt)
        const mHalfH = mDist * tanHalf
        const mHalfW = mHalfH * aspect
        const mx = THREE.MathUtils.lerp(0.92, 0.62, mt) * mHalfW
        const my = THREE.MathUtils.lerp(-0.18, -0.52, mt) * mHalfH
        const mRadius = mHalfH * THREE.MathUtils.lerp(0.14, 0.25, Math.sin(mt * Math.PI * 0.68))

        moonGroupRef.current.position
          .copy(state.camera.position)
          .addScaledVector(SCRATCH_FWD, mDist)
          .addScaledVector(SCRATCH_RIGHT, mx)
          .addScaledVector(SCRATCH_UP, my)
        moonGroupRef.current.scale.setScalar(mRadius)
        moonGroupRef.current.rotation.set(0.18, t * 0.08 + mt * 0.65, -0.14)

        moonMatRef.current.uniforms.uOpacity.value = moonOp
        moonMatRef.current.uniforms.uSunDir.value.copy(SCRATCH_SUN_VIEW)
      }
    }
  })

  return (
    <group ref={rootGroupRef} name="departure-ringed-system" visible={false}>
      {/* 1. Colossal Ringed Gas Giant + Atmosphere + Shadowed Concentric Rings + Dust Glitter */}
      <group ref={planetGroupRef} visible={false}>
        <mesh renderOrder={1}>
          <sphereGeometry args={[PLANET_BASE_R, 72, 48]} />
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

        <mesh renderOrder={2}>
          <sphereGeometry args={[PLANET_BASE_R * 1.045, 64, 42]} />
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

        {/* Ring-dust micro-glitter band strictly inside ring plane */}
        <points rotation={[-Math.PI / 2, 0, 0]} geometry={dustGeo} frustumCulled={false} renderOrder={2}>
          <shaderMaterial
            ref={dustMatRef}
            vertexShader={dustGlitterVertexShader}
            fragmentShader={dustGlitterFragmentShader}
            uniforms={dustUniforms}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            toneMapped={false}
          />
        </points>
      </group>

      {/* 2. Foreground Cratered Icy Moon Graze (Europa / Enceladus inspired, 0.36 -> 0.41) */}
      <mesh ref={moonGroupRef} renderOrder={4} visible={false}>
        <sphereGeometry args={[1.0, 64, 48]} />
        <shaderMaterial
          ref={moonMatRef}
          vertexShader={moonVertexShader}
          fragmentShader={moonFragmentShader}
          uniforms={moonUniforms}
          transparent
          depthWrite
          toneMapped={false}
        />
      </mesh>

      {/* 3. Distant Blue-White Supergiant star-point with cross flare (visible only in REAR CAM) */}
      <mesh ref={rearStarRef} renderOrder={2} visible={false}>
        <planeGeometry args={[1, 1]} />
        <shaderMaterial
          ref={rearStarMatRef}
          vertexShader={rearStarFlareVertexShader}
          fragmentShader={rearStarFlareFragmentShader}
          uniforms={rearStarUniforms}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </mesh>
    </group>
  )
}
