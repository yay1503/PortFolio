import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import {
  galaxyTargetRef,
  journeyTimelineRef,
} from '../../store/usePortfolioStore'

const STAR_COUNT = 32000
const OUTER_HALO_COUNT = 550
const CORE_COUNT = 4800
const INNER_DISC_COUNT = 5600
const NURSERY_COUNT = 22
const FOREGROUND_COUNT = 42
const GALAXY_RADIUS = 11.8
const BASE_TILT_X = 1.05
const BASE_TILT_Y = 0.22
const BASE_TILT_Z = -0.28

function createSeededRandom(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const GLSL_NOISE_HELPERS = /* glsl */ `
  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float valueNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash12(i);
    float b = hash12(i + vec2(1.0, 0.0));
    float c = hash12(i + vec2(0.0, 1.0));
    float d = hash12(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float fbm4(vec2 p) {
    float v = 0.0;
    float amp = 0.5;
    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
    for (int i = 0; i < 4; i++) {
      v += amp * valueNoise(p);
      p = rot * p * 2.03 + vec2(17.1, 31.7);
      amp *= 0.5;
    }
    return v;
  }
`

const heroGalaxyVertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uFade;
  uniform float uCoreAlpha;
  uniform float uUnfurl;
  uniform float uScaleAdjust;

  attribute vec3 aColor;
  attribute float aSize;
  attribute float aBrightness;
  attribute float aPhase;
  attribute float aTwinkle;
  attribute float aCoreMask;
  attribute float aNormRadius;
  attribute float aIsCore;

  varying vec3 vColor;
  varying float vBrightness;
  varying float vAlpha;

  void main() {
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    float depth = max(-mvPosition.z, 1.0);

    // Gently twinkle ~12% of stars (aTwinkle > 0) while keeping others steady
    float twinkle = 1.0 + aTwinkle * sin(uTime * (2.0 + aTwinkle * 1.4) + aPhase);
    // Slow, barely noticeable core breathing swell (~4.5s period)
    float coreBreath = 1.0 + aCoreMask * 0.09 * sin(uTime * 1.4);

    // Core blooms in smoothly at 3.4s-4.0s; outer disc/arms/halo unfurl radially at 4.0s-6.0s
    float revealEdge = mix(0.0, 1.34, uUnfurl);
    float armReveal = 1.0 - smoothstep(revealEdge - 0.16, revealEdge, aNormRadius);
    float arrivalAlpha = mix(armReveal, uCoreAlpha, aIsCore);

    vColor = aColor;
    vBrightness = aBrightness * twinkle * coreBreath;
    // Slightly attenuate per-star additive alpha in the dense core so golden-white grain stays intact
    float coreGrainAtten = 1.0 - 0.38 * aCoreMask;
    vAlpha = uFade * arrivalAlpha * coreGrainAtten;

    float ptSize = (aSize * 90.0 * uPixelRatio * uScaleAdjust) / depth;
    gl_PointSize = clamp(ptSize, 1.0, 12.0 * uPixelRatio);
    gl_Position = projectionMatrix * mvPosition;
  }
`

const heroGalaxyFragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vBrightness;
  varying float vAlpha;

  void main() {
    if (vAlpha <= 0.002) discard;

    vec2 centered = gl_PointCoord - vec2(0.5);
    float d = length(centered);
    if (d > 0.5) discard;

    float core = exp(-d * d * 36.0);
    float halo = exp(-d * d * 7.0) * 0.25;
    float alpha = (core + halo) * vAlpha;
    if (alpha < 0.01) discard;

    vec3 hdrColor = vColor * vBrightness;
    gl_FragColor = vec4(hdrColor, clamp(alpha, 0.0, 1.0));
  }
`

const discPlaneVertexShader = /* glsl */ `
  varying vec2 vLocalPos;

  void main() {
    vLocalPos = position.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const armGasFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uFade;
  uniform float uUnfurl;

  varying vec2 vLocalPos;

  ${GLSL_NOISE_HELPERS}

  void main() {
    if (uFade <= 0.002 || uUnfurl <= 0.002) discard;

    float r = length(vLocalPos);
    if (r > 13.5) discard;

    float revealEdge = mix(0.0, 1.32, uUnfurl);
    float unfurlMask = 1.0 - smoothstep(revealEdge - 0.18, revealEdge, r / 11.8);
    if (unfurlMask <= 0.002) discard;

    float theta = (r > 0.0001) ? atan(vLocalPos.y, vLocalPos.x) : 0.0;
    float logR = log(1.0 + r * 0.48);
    float expectedTheta = 3.15 * logR;

    // Warp spiral phase & position slightly with slow-drifting fBm for organic wispy gas
    vec2 flowUv = vLocalPos * 0.34 + vec2(uTime * 0.014, -uTime * 0.011);
    float n1 = fbm4(flowUv);
    float n2 = fbm4(vLocalPos * 0.72 - vec2(uTime * 0.009, uTime * 0.012));

    float spiralPhase = 2.0 * (theta - expectedTheta + (n1 - 0.5) * 0.65);
    float armBand = 0.5 + 0.5 * cos(spiralPhase);
    float armProgress = clamp((r - 1.1) / 10.6, 0.0, 1.0);
    float bandTightness = mix(2.2, 1.15, armProgress);
    float armDensity = pow(max(armBand, 0.0001), bandTightness);

    float radialIn = smoothstep(0.85, 2.35, r);
    float radialOut = 1.0 - smoothstep(6.2, 12.6, r);
    float clumping = smoothstep(0.24, 0.84, mix(n1, n2, 0.45));

    float gasStrength = armDensity * radialIn * radialOut * (0.45 + 0.55 * clumping);
    // Faint additive blue-violet mist connecting the arms (0.12-0.18 effective glow)
    float alpha = clamp(gasStrength * 0.24 * uFade * unfurlMask, 0.0, 0.24);

    vec3 electricBlue = vec3(0.231, 0.510, 0.965); // #3b82f6
    vec3 deepViolet = vec3(0.486, 0.227, 0.929);   // #7c3aed
    vec3 mistColor = mix(electricBlue, deepViolet, smoothstep(0.18, 0.78, armProgress));

    gl_FragColor = vec4(mistColor * alpha * 1.15, alpha);
  }
`

const dustLaneFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uFade;
  uniform float uUnfurl;

  varying vec2 vLocalPos;

  ${GLSL_NOISE_HELPERS}

  void main() {
    if (uFade <= 0.002 || uUnfurl <= 0.002) discard;

    float r = length(vLocalPos);
    if (r < 1.05 || r > 10.8) discard;

    float revealEdge = mix(0.0, 1.32, uUnfurl);
    float unfurlMask = 1.0 - smoothstep(revealEdge - 0.16, revealEdge, r / 11.8);
    if (unfurlMask <= 0.002) discard;

    float theta = (r > 0.0001) ? atan(vLocalPos.y, vLocalPos.x) : 0.0;
    float logR = log(1.0 + r * 0.48);
    float expectedTheta = 3.15 * logR;
    float armProgress = clamp((r - 1.25) / 9.2, 0.0, 1.0);

    // Hug the concave INNER edge of each spiral arm (+theta relative to arm spine)
    float innerEdgeOffset = mix(0.32, 0.16, armProgress);
    vec2 warpedCoord = vLocalPos * 0.52 + vec2(uTime * 0.006, -uTime * 0.005);
    float warpA = fbm4(warpedCoord);
    float warpB = fbm4(vLocalPos * 1.18 + vec2(9.3, -4.7));

    float dustPhase = 2.0 * (theta - expectedTheta - innerEdgeOffset + (warpA - 0.5) * 0.48);
    float primaryLane = 0.5 + 0.5 * cos(dustPhase);

    // Narrow filament profile along the inner edge plus delicate secondary spur wisps
    float filamentSharpness = mix(7.5, 4.2, armProgress);
    float laneCore = pow(max(primaryLane, 0.0001), filamentSharpness);

    float spurPhase = 2.0 * (theta - expectedTheta - innerEdgeOffset * 0.55 + (warpB - 0.5) * 0.85);
    float spurLane = pow(max(0.5 + 0.5 * cos(spurPhase), 0.0001), 5.0) * 0.42;

    // Break lanes into patchy, smoky fragments rather than solid continuous black lines
    float smokyBreak = smoothstep(0.36, 0.74, warpA * 0.65 + warpB * 0.35);
    float fineWisps = smoothstep(0.28, 0.82, warpB);

    float radialIn = smoothstep(1.15, 2.2, r);
    float radialOut = 1.0 - smoothstep(6.2, 9.8, r);

    float density = (laneCore + spurLane * fineWisps) * smokyBreak * radialIn * radialOut;
    float alpha = clamp(density * 0.9 * uFade * unfurlMask, 0.0, 0.82);
    if (alpha <= 0.004) discard;

    // Darker than both the gas and inner-arm stars so dust carves real dark rifts cleanly
    vec3 obsidian = vec3(0.014, 0.018, 0.038);      // #04050a
    vec3 charcoalBrown = vec3(0.036, 0.025, 0.028); // very dark charcoal-brown
    vec3 dustColor = mix(charcoalBrown, obsidian, smoothstep(0.18, 0.68, density));

    gl_FragColor = vec4(dustColor, alpha);
  }
`

const nurseryVertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uFade;
  uniform float uUnfurl;
  uniform float uScaleAdjust;

  attribute float aSize;
  attribute float aBrightness;
  attribute float aPhase;
  attribute float aNormRadius;

  varying float vBrightness;
  varying float vAlpha;
  varying float vPhase;

  void main() {
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    float depth = max(-mvPosition.z, 1.0);

    float revealEdge = mix(0.0, 1.32, uUnfurl);
    float unfurlMask = 1.0 - smoothstep(revealEdge - 0.16, revealEdge, aNormRadius);

    float pulse = 0.9 + 0.1 * sin(uTime * 1.15 + aPhase);
    vBrightness = aBrightness * pulse;
    vAlpha = uFade * unfurlMask;
    vPhase = aPhase;

    float ptSize = (aSize * 210.0 * uPixelRatio * uScaleAdjust) / depth;
    gl_PointSize = clamp(ptSize, 6.0, 44.0);
    gl_Position = projectionMatrix * mvPosition;
  }
`

const nurseryFragmentShader = /* glsl */ `
  varying float vBrightness;
  varying float vAlpha;
  varying float vPhase;

  ${GLSL_NOISE_HELPERS}

  void main() {
    if (vAlpha <= 0.002) discard;

    vec2 p = gl_PointCoord - vec2(0.5);
    float c = cos(vPhase);
    float s = sin(vPhase);
    vec2 rotP = mat2(c, -s, s, c) * p;
    // Irregular elliptical aspect + multi-lobed clump warp so nurseries never look like circular confetti
    vec2 warped = vec2(rotP.x * 1.35, rotP.y * 0.92);
    float n = valueNoise(warped * 4.5 + vec2(vPhase * 2.3, vPhase * 1.1));
    float dist = length(warped) * 2.0 + (n - 0.5) * 0.42;
    if (dist > 1.0) discard;

    float cloud = exp(-dist * dist * 3.4) * (0.62 + 0.5 * n);
    float knot = exp(-dist * dist * 10.5) * 0.55;
    float intensity = (cloud + knot) * vBrightness;

    vec3 pinkMagenta = vec3(0.957, 0.447, 0.714); // #f472b6
    vec3 deepRose = vec3(0.925, 0.282, 0.600);    // #ec4899
    vec3 warmCore = vec3(0.992, 0.780, 0.890);    // soft rose core
    vec3 baseCol = mix(deepRose, pinkMagenta, 0.55 + 0.45 * n);
    vec3 col = mix(baseCol, warmCore, clamp(knot * 1.4, 0.0, 0.55));
    float alpha = clamp((cloud * 0.78 + knot * 0.4) * vAlpha, 0.0, 0.85);

    gl_FragColor = vec4(col * intensity, alpha);
  }
`

const foregroundStarVertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uFade;
  uniform vec2 uPointer;

  attribute vec3 aColor;
  attribute float aSize;
  attribute float aDriftSpeed;
  attribute float aAlpha;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    // Continuously drift slowly closer toward the camera (+Z) without CPU updates
    float span = 15.0;
    float zPos = 3.0 + mod(position.z + uTime * aDriftSpeed, span);
    float depthNorm = (zPos - 3.0) / span;

    // Subtle closer-layer parallax shift
    vec3 drifted = vec3(
      position.x - uPointer.x * (0.25 + depthNorm * 0.55),
      position.y - uPointer.y * (0.18 + depthNorm * 0.40),
      zPos
    );

    vec4 mvPosition = modelViewMatrix * vec4(drifted, 1.0);
    float depth = max(-mvPosition.z, 1.0);

    float edgeFade = smoothstep(3.0, 5.8, zPos) * (1.0 - smoothstep(14.5, 18.0, zPos));
    vColor = aColor;
    vAlpha = aAlpha * edgeFade * uFade;

    float ptSize = (aSize * 68.0 * uPixelRatio) / depth;
    gl_PointSize = clamp(ptSize, 1.2, 5.5);
    gl_Position = projectionMatrix * mvPosition;
  }
`

const foregroundStarFragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    if (vAlpha <= 0.002) discard;

    vec2 centered = gl_PointCoord - vec2(0.5);
    float dist = length(centered) * 2.0;
    if (dist > 1.0) discard;

    float radial = exp(-dist * dist * 5.2);
    gl_FragColor = vec4(vColor, clamp(radial * vAlpha, 0.0, 1.0));
  }
`

export default function HeroGalaxy() {
  const gl = useThree((state) => state.gl)

  const rootRef = useRef(null)
  const tiltRef = useRef(null)
  const spinRef = useRef(null)
  const fgGroupRef = useRef(null)

  const starGeoRef = useRef(null)
  const starMatRef = useRef(null)
  const gasGeoRef = useRef(null)
  const gasMatRef = useRef(null)
  const dustGeoRef = useRef(null)
  const dustMatRef = useRef(null)
  const nurseryGeoRef = useRef(null)
  const nurseryMatRef = useRef(null)
  const fgGeoRef = useRef(null)
  const fgMatRef = useRef(null)

  const fadeRef = useRef(0)
  const warmedRef = useRef(false)
  const tiltXRef = useRef(0)
  const tiltYRef = useRef(0)

  const {
    positions,
    colors,
    sizes,
    brightnesses,
    phases,
    twinkles,
    coreMasks,
    normRadii,
    isCoreFlags,
  } = useMemo(() => {
    const rand = createSeededRandom(20261128)
    const posArray = new Float32Array(STAR_COUNT * 3)
    const colArray = new Float32Array(STAR_COUNT * 3)
    const sizeArray = new Float32Array(STAR_COUNT)
    const brightArray = new Float32Array(STAR_COUNT)
    const phaseArray = new Float32Array(STAR_COUNT)
    const twinkleArray = new Float32Array(STAR_COUNT)
    const coreMaskArray = new Float32Array(STAR_COUNT)
    const normRadiusArray = new Float32Array(STAR_COUNT)
    const isCoreArray = new Float32Array(STAR_COUNT)

    const coreWhite = new THREE.Color('#fffdf5')
    const coreGold = new THREE.Color('#fde68a')
    const coreAmber = new THREE.Color('#f59e0b')
    const discCream = new THREE.Color('#fef3c7')
    const icyBlue = new THREE.Color('#bae6fd')
    const electricBlue = new THREE.Color('#38bdf8')
    const deepViolet = new THREE.Color('#7c3aed')
    const haloCoolWhite = new THREE.Color('#dbeafe')
    const temp = new THREE.Color()

    const coreEnd = CORE_COUNT
    const innerEnd = coreEnd + INNER_DISC_COUNT
    const haloStart = STAR_COUNT - OUTER_HALO_COUNT

    for (let i = 0; i < STAR_COUNT; i++) {
      let x = 0
      let y = 0
      let z = 0
      let baseBrightness = 1.0

      // Tiered size & base HDR multiplier: 92% crisp pinpricks, 6% medium, 2% hero
      const tierRoll = rand()
      let tierSize = 0.26 + rand() * 0.22
      let tierBright = 0.52 + rand() * 0.42
      if (tierRoll < 0.02) {
        tierSize = 1.15 + rand() * 0.5
        tierBright = 1.55 + rand() * 0.55
      } else if (tierRoll < 0.08) {
        tierSize = 0.68 + rand() * 0.32
        tierBright = 1.08 + rand() * 0.44
      }

      if (i < coreEnd) {
        // 1. Core (Lantern in Fog): soft radial falloff warm-white -> gold -> amber melting into disc
        const r = Math.pow(rand(), 1.38) * 2.95
        const theta = rand() * Math.PI * 2
        x = Math.cos(theta) * r
        y = Math.sin(theta) * r
        z = (rand() + rand() - 1) * 0.9 * Math.exp(-r * 0.42)

        coreMaskArray[i] = Math.exp(-r * 0.72)
        isCoreArray[i] = 1

        const coreT = Math.min(1, r / 2.6)
        if (coreT < 0.34) {
          temp.copy(coreWhite).lerp(coreGold, coreT / 0.34)
        } else if (coreT < 0.78) {
          temp.copy(coreGold).lerp(coreAmber, (coreT - 0.34) / 0.44)
        } else {
          temp.copy(coreAmber).lerp(discCream, (coreT - 0.78) / 0.22)
        }

        // Controlled HDR in dense core so doubled 4.8k grains keep warm golden-white texture
        const radialSoft = Math.exp(-r * 0.32)
        const coreBoost =
          tierRoll < 0.08
            ? (1.2 + rand() * 0.45) * (0.7 + 0.3 * radialSoft)
            : (0.42 + (1 - coreT) * 0.52) * radialSoft
        baseBrightness = Math.min(1.65, Math.max(0.32, coreBoost))
        tierSize *= 0.85
      } else if (i < innerEnd) {
        // 2a. Inner Disc: overlapping cream & pale icy blue where 2 arms emerge smoothly
        const r = 0.75 + Math.pow(rand(), 1.15) * 3.85
        const armIdx = i % 2
        const armTheta = armIdx * Math.PI + 3.15 * Math.log(1 + r * 0.48)
        const discBlend = rand()
        const armPull = 0.35 + 0.35 * Math.min(1, (r - 0.75) / 2.5)
        const theta =
          discBlend < armPull
            ? armTheta + (rand() + rand() - 1) * 0.72
            : rand() * Math.PI * 2

        x = Math.cos(theta) * r
        y = Math.sin(theta) * r
        z = (rand() + rand() - 1) * 0.36 * Math.exp(-r * 0.18)

        const innerT = (r - 0.75) / 3.85
        if (innerT < 0.22) {
          temp.copy(coreGold).lerp(discCream, innerT / 0.22)
        } else {
          temp.copy(discCream).lerp(icyBlue, (innerT - 0.22) / 0.78)
        }
        baseBrightness = tierBright * (0.85 - innerT * 0.16)
      } else if (i < haloStart) {
        // 2b. 2 Broad Sweeping Logarithmic Spiral Arms: cream/icy blue -> deep violet, fraying at tips
        const armIdx = i % 2
        const u = rand()
        const r = 1.25 + Math.pow(u, 0.9) * (GALAXY_RADIUS - 1.25)
        const armProgress = (r - 1.25) / (GALAXY_RADIUS - 1.25)

        const baseTheta =
          armIdx * Math.PI + 3.15 * Math.log(1 + r * 0.48)
        const innerSpread = (1 - Math.min(1, armProgress / 0.14)) * 0.38
        const scatterWidth =
          0.24 + innerSpread + Math.pow(armProgress, 1.35) * 1.2
        const fray =
          (rand() + rand() + rand() - 1.5) * 0.68 * scatterWidth
        const theta = baseTheta + fray

        x = Math.cos(theta) * r
        y = Math.sin(theta) * r
        z = (rand() + rand() - 1) * (0.24 + armProgress * 0.34)

        if (armProgress < 0.12) {
          temp.copy(discCream).lerp(icyBlue, armProgress / 0.12)
        } else if (armProgress < 0.32) {
          temp.copy(icyBlue).lerp(electricBlue, (armProgress - 0.12) / 0.2)
        } else {
          temp
            .copy(electricBlue)
            .lerp(deepViolet, (armProgress - 0.32) / 0.68)
        }

        const tipThinning = 1 - Math.pow(armProgress, 1.9) * 0.68
        baseBrightness = tierBright * (0.98 - armProgress * 0.22) * tipThinning
      } else {
        // 3. Outer Halo: ~400 lonely dim cool-white stars drifting beyond galaxy edge
        const haloT = rand()
        const r = GALAXY_RADIUS * (1.02 + Math.pow(haloT, 0.85) * 0.56)
        const theta = rand() * Math.PI * 2
        x = Math.cos(theta) * r
        y = Math.sin(theta) * r
        z = (rand() + rand() - 1) * 3.4

        temp.copy(haloCoolWhite)
        tierSize = 0.34 + rand() * 0.36
        baseBrightness = (0.16 + rand() * 0.26) * (1 - haloT * 0.65)
      }

      posArray[i * 3] = x
      posArray[i * 3 + 1] = y
      posArray[i * 3 + 2] = z

      colArray[i * 3] = temp.r
      colArray[i * 3 + 1] = temp.g
      colArray[i * 3 + 2] = temp.b

      sizeArray[i] = tierSize
      brightArray[i] = baseBrightness
      phaseArray[i] = rand() * Math.PI * 2
      twinkleArray[i] = rand() < 0.12 ? 0.28 + rand() * 0.34 : 0
      normRadiusArray[i] = Math.min(1.16, Math.hypot(x, y) / GALAXY_RADIUS)
    }

    return {
      positions: posArray,
      colors: colArray,
      sizes: sizeArray,
      brightnesses: brightArray,
      phases: phaseArray,
      twinkles: twinkleArray,
      coreMasks: coreMaskArray,
      normRadii: normRadiusArray,
      isCoreFlags: isCoreArray,
    }
  }, [])

  // ~40 tiny subtle foreground stars drifting slowly closer toward the camera
  const fgData = useMemo(() => {
    const rand = createSeededRandom(510293)
    const posArray = new Float32Array(FOREGROUND_COUNT * 3)
    const colArray = new Float32Array(FOREGROUND_COUNT * 3)
    const sizeArray = new Float32Array(FOREGROUND_COUNT)
    const speedArray = new Float32Array(FOREGROUND_COUNT)
    const alphaArray = new Float32Array(FOREGROUND_COUNT)

    const white = new THREE.Color('#f8fafc')
    const paleBlue = new THREE.Color('#bae6fd')
    const paleViolet = new THREE.Color('#ddd6fe')
    const temp = new THREE.Color()

    for (let i = 0; i < FOREGROUND_COUNT; i++) {
      posArray[i * 3] = (rand() - 0.5) * 20
      posArray[i * 3 + 1] = (rand() - 0.5) * 13
      posArray[i * 3 + 2] = rand() * 15

      const tintRoll = rand()
      if (tintRoll < 0.5) {
        temp.copy(white)
      } else if (tintRoll < 0.85) {
        temp.copy(paleBlue)
      } else {
        temp.copy(paleViolet)
      }
      colArray[i * 3] = temp.r
      colArray[i * 3 + 1] = temp.g
      colArray[i * 3 + 2] = temp.b

      sizeArray[i] = 0.22 + rand() * 0.26
      speedArray[i] = 0.24 + rand() * 0.34
      alphaArray[i] = 0.22 + rand() * 0.26
    }

    return {
      positions: posArray,
      colors: colArray,
      sizes: sizeArray,
      speeds: speedArray,
      alphas: alphaArray,
    }
  }, [])

  // Sparse Pink Star Nurseries (~22 uneven embers tucked along the 2 arms)
  const nurseryData = useMemo(() => {
    const rand = createSeededRandom(990421)
    const posArray = new Float32Array(NURSERY_COUNT * 3)
    const sizeArray = new Float32Array(NURSERY_COUNT)
    const brightArray = new Float32Array(NURSERY_COUNT)
    const phaseArray = new Float32Array(NURSERY_COUNT)
    const normRadiusArray = new Float32Array(NURSERY_COUNT)

    for (let i = 0; i < NURSERY_COUNT; i++) {
      // Irregular clustering along the bright outer edge of the 2 spiral arms
      const armIdx = rand() < 0.5 ? 0 : 1
      const r = 2.35 + Math.pow(rand(), 0.92) * 6.85
      const baseTheta = armIdx * Math.PI + 3.15 * Math.log(1 + r * 0.48)
      // Bias slightly toward outer bright ridge (-0.18..+0.08) so embers sit outside dust lanes
      const thetaOffset = (rand() - 0.62) * 0.34

      posArray[i * 3] = Math.cos(baseTheta + thetaOffset) * r
      posArray[i * 3 + 1] = Math.sin(baseTheta + thetaOffset) * r
      posArray[i * 3 + 2] = (rand() - 0.5) * 0.16

      sizeArray[i] = 0.7 + Math.pow(rand(), 1.3) * 1.15
      brightArray[i] = 0.85 + rand() * 0.65
      phaseArray[i] = rand() * Math.PI * 2
      normRadiusArray[i] = r / GALAXY_RADIUS
    }

    return {
      positions: posArray,
      sizes: sizeArray,
      brightnesses: brightArray,
      phases: phaseArray,
      normRadii: normRadiusArray,
    }
  }, [])

  const starUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uPixelRatio: { value: gl.getPixelRatio() },
      uFade: { value: 0 },
      uCoreAlpha: { value: 0 },
      uUnfurl: { value: 0 },
      uScaleAdjust: { value: 1 },
    }),
    [gl],
  )

  const gasUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uFade: { value: 0 },
      uUnfurl: { value: 0 },
    }),
    [],
  )

  const dustUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uFade: { value: 0 },
      uUnfurl: { value: 0 },
    }),
    [],
  )

  const nurseryUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uPixelRatio: { value: gl.getPixelRatio() },
      uFade: { value: 0 },
      uUnfurl: { value: 0 },
      uScaleAdjust: { value: 1 },
    }),
    [gl],
  )

  const fgUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uPixelRatio: { value: gl.getPixelRatio() },
      uFade: { value: 0 },
      uPointer: { value: new THREE.Vector2(0, 0) },
    }),
    [gl],
  )

  useEffect(() => {
    const starGeo = starGeoRef.current
    const starMat = starMatRef.current
    const gasGeo = gasGeoRef.current
    const gasMat = gasMatRef.current
    const dustGeo = dustGeoRef.current
    const dustMat = dustMatRef.current
    const nurseryGeo = nurseryGeoRef.current
    const nurseryMat = nurseryMatRef.current
    const fgGeo = fgGeoRef.current
    const fgMat = fgMatRef.current

    return () => {
      starGeo?.dispose()
      starMat?.dispose()
      gasGeo?.dispose()
      gasMat?.dispose()
      dustGeo?.dispose()
      dustMat?.dispose()
      nurseryGeo?.dispose()
      nurseryMat?.dispose()
      fgGeo?.dispose()
      fgMat?.dispose()
    }
  }, [])

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.1)
    const time = state.clock.elapsedTime
    const jt = journeyTimelineRef.current.time

    if (!warmedRef.current) {
      warmedRef.current = true
      if (rootRef.current) rootRef.current.visible = true
      if (starMatRef.current) starMatRef.current.uniforms.uFade.value = 0
      if (gasMatRef.current) gasMatRef.current.uniforms.uFade.value = 0
      if (dustMatRef.current) dustMatRef.current.uniforms.uFade.value = 0
      if (nurseryMatRef.current) nurseryMatRef.current.uniforms.uFade.value = 0
      if (fgMatRef.current) fgMatRef.current.uniforms.uFade.value = 0
      return
    }

    if (jt < 3.0) {
      if (rootRef.current) rootRef.current.visible = false
      return
    }

    const aspect = state.size.width / Math.max(1, state.size.height)
    const scaleAdjust = aspect < 1 ? 0.72 : 1.0
    const pr = Math.min(state.gl.getPixelRatio(), 1.5)

    if (rootRef.current) {
      rootRef.current.visible = true
      rootRef.current.position.copy(galaxyTargetRef.current)

      const baseScale = aspect < 1 ? 0.52 : 1.05
      rootRef.current.scale.setScalar(baseScale)
    }

    // 3.0s-3.4s: near-total darkness as flash fades; 3.4s-4.0s: core blooms; 4.0s-6.0s: radial unfurl
    const coreLinear = THREE.MathUtils.clamp((jt - 3.4) / 0.6, 0, 1)
    const coreAlpha = 1 - Math.pow(1 - coreLinear, 3)

    const unfurlLinear = THREE.MathUtils.clamp((jt - 4.0) / 2.0, 0, 1)
    const unfurl = unfurlLinear * unfurlLinear * (3 - 2 * unfurlLinear)

    const fgFade = THREE.MathUtils.clamp((jt - 3.6) / 1.0, 0, 1)
    fadeRef.current = jt >= 3.4 ? 1 : 0

    // Smooth mouse tilt parallax (+-0.06 rad on X/Y)
    const targetTiltX = -state.pointer.y * 0.06
    const targetTiltY = state.pointer.x * 0.06
    tiltXRef.current = THREE.MathUtils.damp(tiltXRef.current, targetTiltX, 3.2, dt)
    tiltYRef.current = THREE.MathUtils.damp(tiltYRef.current, targetTiltY, 3.2, dt)
    if (tiltRef.current) {
      tiltRef.current.rotation.x = BASE_TILT_X + tiltXRef.current
      tiltRef.current.rotation.y = BASE_TILT_Y + tiltYRef.current
      tiltRef.current.rotation.z = BASE_TILT_Z
    }

    // Whole-galaxy majestic rotation around its local Y-axis (~0.025 rad/s)
    if (spinRef.current) {
      spinRef.current.rotation.y += dt * 0.025
    }

    // Keep foreground void stars oriented toward the camera
    if (fgGroupRef.current) {
      fgGroupRef.current.quaternion.copy(state.camera.quaternion)
    }

    if (starMatRef.current) {
      starMatRef.current.uniforms.uTime.value = time
      starMatRef.current.uniforms.uPixelRatio.value = pr
      starMatRef.current.uniforms.uFade.value = fadeRef.current
      starMatRef.current.uniforms.uCoreAlpha.value = coreAlpha
      starMatRef.current.uniforms.uUnfurl.value = unfurl
      starMatRef.current.uniforms.uScaleAdjust.value = scaleAdjust
    }
    if (gasMatRef.current) {
      gasMatRef.current.uniforms.uTime.value = time
      gasMatRef.current.uniforms.uFade.value = fadeRef.current
      gasMatRef.current.uniforms.uUnfurl.value = unfurl
    }
    if (dustMatRef.current) {
      dustMatRef.current.uniforms.uTime.value = time
      dustMatRef.current.uniforms.uFade.value = fadeRef.current
      dustMatRef.current.uniforms.uUnfurl.value = unfurl
    }
    if (nurseryMatRef.current) {
      nurseryMatRef.current.uniforms.uTime.value = time
      nurseryMatRef.current.uniforms.uPixelRatio.value = pr
      nurseryMatRef.current.uniforms.uFade.value = fadeRef.current
      nurseryMatRef.current.uniforms.uUnfurl.value = unfurl
      nurseryMatRef.current.uniforms.uScaleAdjust.value = scaleAdjust
    }
    if (fgMatRef.current) {
      fgMatRef.current.uniforms.uTime.value = time
      fgMatRef.current.uniforms.uPixelRatio.value = pr
      fgMatRef.current.uniforms.uFade.value = fgFade
      fgMatRef.current.uniforms.uPointer.value.set(
        tiltYRef.current / 0.06,
        -tiltXRef.current / 0.06,
      )
    }
  })

  return (
    <group ref={rootRef} name="hero-galaxy" visible={false}>
      <group
        ref={tiltRef}
        rotation={[BASE_TILT_X, BASE_TILT_Y, BASE_TILT_Z]}
      >
        <group rotation={[Math.PI / 2, 0, 0]}>
          <group ref={spinRef}>
            <group rotation={[-Math.PI / 2, 0, 0]}>
        {/* 1. Blue-violet arm gas mist */}
        <mesh position={[0, 0, -0.06]} frustumCulled={false} renderOrder={2}>
          <planeGeometry ref={gasGeoRef} args={[28, 28]} />
          <shaderMaterial
            ref={gasMatRef}
            uniforms={gasUniforms}
            vertexShader={discPlaneVertexShader}
            fragmentShader={armGasFragmentShader}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            side={THREE.DoubleSide}
            toneMapped={false}
          />
        </mesh>

        {/* Main 16k star particle system */}
        <points frustumCulled={false} renderOrder={3}>
          <bufferGeometry ref={starGeoRef}>
            <bufferAttribute
              attach="attributes-position"
              args={[positions, 3]}
            />
            <bufferAttribute attach="attributes-aColor" args={[colors, 3]} />
            <bufferAttribute attach="attributes-aSize" args={[sizes, 1]} />
            <bufferAttribute
              attach="attributes-aBrightness"
              args={[brightnesses, 1]}
            />
            <bufferAttribute attach="attributes-aPhase" args={[phases, 1]} />
            <bufferAttribute
              attach="attributes-aTwinkle"
              args={[twinkles, 1]}
            />
            <bufferAttribute
              attach="attributes-aCoreMask"
              args={[coreMasks, 1]}
            />
            <bufferAttribute
              attach="attributes-aNormRadius"
              args={[normRadii, 1]}
            />
            <bufferAttribute
              attach="attributes-aIsCore"
              args={[isCoreFlags, 1]}
            />
          </bufferGeometry>
          <shaderMaterial
            ref={starMatRef}
            uniforms={starUniforms}
            vertexShader={heroGalaxyVertexShader}
            fragmentShader={heroGalaxyFragmentShader}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            toneMapped={false}
          />
        </points>

        {/* 2. Dark smoky dust lanes hugging the inner edge of each arm */}
        <mesh position={[0, 0, 0.03]} frustumCulled={false} renderOrder={4}>
          <planeGeometry ref={dustGeoRef} args={[24, 24]} />
          <shaderMaterial
            ref={dustMatRef}
            uniforms={dustUniforms}
            vertexShader={discPlaneVertexShader}
            fragmentShader={dustLaneFragmentShader}
            transparent
            depthWrite={false}
            blending={THREE.NormalBlending}
            side={THREE.DoubleSide}
          />
        </mesh>

        {/* 3. Sparse pink/magenta star nurseries tucked along the arms */}
        <points frustumCulled={false} renderOrder={5}>
          <bufferGeometry ref={nurseryGeoRef}>
            <bufferAttribute
              attach="attributes-position"
              args={[nurseryData.positions, 3]}
            />
            <bufferAttribute
              attach="attributes-aSize"
              args={[nurseryData.sizes, 1]}
            />
            <bufferAttribute
              attach="attributes-aBrightness"
              args={[nurseryData.brightnesses, 1]}
            />
            <bufferAttribute
              attach="attributes-aPhase"
              args={[nurseryData.phases, 1]}
            />
            <bufferAttribute
              attach="attributes-aNormRadius"
              args={[nurseryData.normRadii, 1]}
            />
          </bufferGeometry>
          <shaderMaterial
            ref={nurseryMatRef}
            uniforms={nurseryUniforms}
            vertexShader={nurseryVertexShader}
            fragmentShader={nurseryFragmentShader}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            toneMapped={false}
          />
        </points>
            </group>
          </group>
        </group>
      </group>

      {/* 4. Subtle foreground depth stars drifting closer toward the camera */}
      <group ref={fgGroupRef}>
        <points frustumCulled={false} renderOrder={6}>
          <bufferGeometry ref={fgGeoRef}>
            <bufferAttribute
              attach="attributes-position"
              args={[fgData.positions, 3]}
            />
            <bufferAttribute
              attach="attributes-aColor"
              args={[fgData.colors, 3]}
            />
            <bufferAttribute
              attach="attributes-aSize"
              args={[fgData.sizes, 1]}
            />
            <bufferAttribute
              attach="attributes-aDriftSpeed"
              args={[fgData.speeds, 1]}
            />
            <bufferAttribute
              attach="attributes-aAlpha"
              args={[fgData.alphas, 1]}
            />
          </bufferGeometry>
          <shaderMaterial
            ref={fgMatRef}
            uniforms={fgUniforms}
            vertexShader={foregroundStarVertexShader}
            fragmentShader={foregroundStarFragmentShader}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
          />
        </points>
      </group>
    </group>
  )
}
