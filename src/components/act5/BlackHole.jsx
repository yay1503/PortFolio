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

const EMBER_COUNT = 180
const DISC_TILT_RAD = THREE.MathUtils.degToRad(75)
const DISC_ROLL_RAD = THREE.MathUtils.degToRad(-7)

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
  varying vec2 vLocalPos;

  void main() {
    vLocalPos = position.xy;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const planeVertexShader = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

// Layer 1b: Camera-aligned Lensed Accretion Arch behind the #000000 shadow
// Far side of disc bends over top (bright gold + Doppler left) & under bottom (thinner & dimmer)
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
    if (uOpacity <= 0.004) discard;

    // Quad spans [-2.8R .. +2.8R], normalized in units of R
    vec2 p = (vUv - vec2(0.5)) * 5.6;
    float r = length(p);
    if (r < 0.96 || r > 2.65) discard;

    // Slight elliptical flattening on the lensed halo & stronger top arch vs thinner bottom arch
    float isTop = smoothstep(-0.08, 0.14, p.y);
    float absY = abs(p.y) / max(r, 0.001);
    // Fade gracefully as the bent arch meets the left/right equatorial plane
    float poleWeight = smoothstep(0.06, 0.42, absY);

    // Top arch extends 1.00R -> 1.72R; bottom arch is thinner (1.00R -> 1.36R) and dimmer
    float outerR = mix(1.36, 1.72, isTop);
    float archBand = smoothstep(0.985, 1.035, r) * (1.0 - smoothstep(1.06, outerR, r));
    if (archBand <= 0.004) discard;

    float ang = atan(p.y, p.x);
    float swirlPhase = uTime * (1.85 * uSpinSpeed * (1.0 + uDrainProgress * 0.7));
    vec2 flowDir = vec2(cos(ang - swirlPhase * sign(p.y + 0.001)), sin(ang - swirlPhase));
    float streaks = smoothstep(0.22, 0.88, fbm4(flowDir * 5.5 + vec2(r * 4.2, uTime * 0.12)));
    float rings = 0.72 + 0.28 * sin(r * 16.0 + streaks * 2.6);

    // Doppler asymmetry: approaching left side (-X) shifts whiter/brighter (#FFF1D0), right recedes dimmer
    float doppler = clamp(-p.x / max(r, 0.001), -1.0, 1.0);
    float leftBoost = smoothstep(-0.1, 0.92, doppler);
    float rightDim = smoothstep(-0.1, 0.92, -doppler);

    vec3 archGold = vec3(1.0, 0.761, 0.290);    // #FFC24A
    vec3 archAmber = vec3(0.95, 0.46, 0.09);
    vec3 archWhite = vec3(1.0, 0.945, 0.816);   // #FFF1D0

    vec3 baseCol = mix(archGold, archAmber, smoothstep(1.06, outerR * 0.9, r));
    baseCol = mix(baseCol, archWhite, leftBoost * 0.56);

    // Top arch HDR blooms cleanly on approaching left; bottom arch is thinner & ~32% dimmer
    float topPower = mix(0.32, 1.45, isTop) * mix(1.0, 1.35, leftBoost) * mix(1.0, 0.52, rightDim);
    vec3 col = baseCol * topPower * (0.78 + 0.48 * streaks) * rings * uDiscBrightness;
    col += uFlareColor * uFlareIntensity * archBand * 1.1;

    float alpha = clamp(archBand * poleWeight * mix(0.46, 0.92, isTop) * (0.68 + 0.32 * streaks) * uOpacity, 0.0, 1.0);
    if (alpha <= 0.004) discard;

    gl_FragColor = vec4(col, alpha);
  }
`

// Layer 2 & 3: Razor-thin primary photon ring (R..1.04R) + second photon echo ring (1.06R)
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
    if (r < 0.96 || r > 1.32) discard;

    float ang = atan(p.y, p.x);
    vec2 ringLoop = vec2(cos(ang - uTime * 0.28 * uSpinSpeed), sin(ang - uTime * 0.28 * uSpinSpeed));
    // Barely visible delicate shimmer along the photon circle
    float shimmer = 0.93 + 0.07 * noise2(ringLoop * 3.5 + vec2(uTime * 0.14));

    // Layer 2: Primary Photon Ring spanning R -> 1.04R (peak centered at 1.018R)
    float ring1 = exp(-pow((r - 1.018) / 0.015, 2.0));
    float radialMix1 = smoothstep(0.995, 1.042, r);
    vec3 warmWhite = vec3(1.0, 0.965, 0.894); // #FFF6E4
    vec3 ringGold = vec3(1.0, 0.851, 0.541);  // #FFD98A
    vec3 hdrRing1 = mix(warmWhite, ringGold, radialMix1) * (1.52 * uDiscBrightness);

    // Layer 3: Second Photon Ring echo at 1.06R (~30% brightness, #FFE7B8)
    float ring2 = exp(-pow((r - 1.06) / 0.012, 2.0)) * 0.30;
    vec3 ringEchoCol = vec3(1.0, 0.906, 0.722) * (1.20 * uDiscBrightness); // #FFE7B8

    vec3 combined = hdrRing1 * ring1 + ringEchoCol * ring2;
    combined *= shimmer * (1.0 + uDrainProgress * 0.45);
    combined += uFlareColor * (ring1 + ring2) * uFlareIntensity * 1.4;

    float alpha = clamp((ring1 * 0.98 + ring2 * 0.72) * uOpacity, 0.0, 1.0);
    if (alpha <= 0.004) discard;

    gl_FragColor = vec4(combined, alpha);
  }
`

// Layer 4, 5, 6: Tilted 75° Accretion Disc (1.2R -> 5.0R) with differential rotation & Doppler shift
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

  ${GLSL_NOISE}

  void main() {
    if (uOpacity <= 0.004) discard;

    float r = length(vLocalPos) / uRadius;
    if (r < 1.18 || r > 5.05) discard;

    float ang = atan(vLocalPos.y, vLocalPos.x);

    // Differential Keplerian rotation: inner gas rotates markedly faster than outer gas
    float omega = (2.6 / pow(max(r, 1.05), 1.38)) * uSpinSpeed * (1.0 + uDrainProgress * 0.85);
    float aRot = ang - uTime * omega;
    vec2 rotDir = vec2(cos(aRot), sin(aRot));

    // Seamless circular fBm coords tuned cleanly against 75° grazing-angle moiré
    float nMacro = fbm4(rotDir * 1.6 + vec2(r * 1.15, -uTime * 0.08));
    float nStreaks = fbm4(rotDir * 3.4 + vec2(r * 1.9, nMacro * 1.1));
    float fineStreaks = smoothstep(0.26, 0.84, fbm4(rotDir * 5.2 + vec2(r * 2.4, 0.0)));
    float bands = 0.76 + 0.24 * sin(r * 8.0 + nMacro * 3.0);

    // Layer 4: Inner Disc (1.2R -> 1.8R) fastest fine bright streaks (#EAF6FF -> #FFE9B0)
    float wInner = smoothstep(1.18, 1.34, r) * (1.0 - smoothstep(1.62, 1.92, r));
    vec3 innerBlueWhite = vec3(0.918, 0.965, 1.0); // #EAF6FF
    vec3 innerPaleGold = vec3(1.0, 0.914, 0.690);  // #FFE9B0
    vec3 colInner = mix(innerBlueWhite, innerPaleGold, smoothstep(1.24, 1.80, r))
      * (1.12 + 0.58 * fineStreaks);

    // Layer 5: Main Disc (1.8R -> 3.2R) thick glowing body (#FFC24A -> #FF9A1F -> #E8590C)
    float wMain = smoothstep(1.60, 1.92, r) * (1.0 - smoothstep(2.95, 3.35, r));
    vec3 mainGold = vec3(1.0, 0.761, 0.290);    // #FFC24A
    vec3 mainAmber = vec3(1.0, 0.604, 0.122);   // #FF9A1F
    vec3 mainBurnt = vec3(0.910, 0.349, 0.047); // #E8590C
    float tMain = smoothstep(1.80, 3.20, r);
    vec3 colMain = mix(mainGold, mainAmber, smoothstep(0.0, 0.52, tMain));
    colMain = mix(colMain, mainBurnt, smoothstep(0.45, 1.0, tMain));
    colMain *= (0.76 + 0.48 * nStreaks) * bands * 1.12;

    // Layer 6: Outer Disc (3.2R -> 5.0R) ragged wispy deep red (#8A1F0A -> #3B0D12 -> 0)
    float outerErosion = smoothstep(0.32, 0.78, nMacro * 0.6 + nStreaks * 0.4);
    float wOuter = smoothstep(2.90, 3.32, r) * (1.0 - smoothstep(3.85, 5.0, r + (0.5 - nStreaks) * 0.65));
    vec3 outerDeepRed = vec3(0.541, 0.122, 0.039); // #8A1F0A
    vec3 outerMaroon = vec3(0.231, 0.051, 0.071);  // #3B0D12
    vec3 colOuter = mix(outerDeepRed, outerMaroon, smoothstep(3.20, 4.75, r)) * (0.68 + 0.62 * outerErosion);

    float wSum = max(0.0001, wInner + wMain + wOuter);
    vec3 baseCol = (colInner * wInner + colMain * wMain + colOuter * wOuter) / wSum;

    // Relativistic Doppler Beaming: left side (-X) approaching brighter/whiter (#FFF1D0), right side (+X) receding dimmer/redder (#B83A0A)
    float doppler = clamp(-vLocalPos.x / max(r * uRadius, 0.001), -1.0, 1.0);
    float leftApproach = smoothstep(-0.05, 0.92, doppler);
    float rightRecede = smoothstep(-0.05, 0.92, -doppler);

    vec3 dopplerWhite = vec3(1.0, 0.945, 0.816); // #FFF1D0
    vec3 dopplerRed = vec3(0.722, 0.227, 0.039); // #B83A0A

    baseCol = mix(baseCol, max(baseCol, dopplerWhite), leftApproach * 0.48);
    baseCol = mix(baseCol, dopplerRed * 0.85, rightRecede * 0.55);

    float beamIntensity = mix(1.0, 1.44, leftApproach) * mix(1.0, 0.46, rightRecede);
    baseCol *= beamIntensity * uDiscBrightness * (1.0 + uDrainProgress * 0.35);
    baseCol += uFlareColor * uFlareIntensity * (wInner * 1.15 + wMain * 0.65);

    float alphaProfile = wInner * (0.82 + 0.18 * fineStreaks)
      + wMain * (0.84 + 0.16 * bands)
      + wOuter * outerErosion * 0.72;
    float alpha = clamp(alphaProfile * mix(0.82, 1.0, leftApproach) * uOpacity, 0.0, 1.0);
    if (alpha <= 0.004) discard;

    gl_FragColor = vec4(baseCol, alpha);
  }
`

// Layer 7 & 8: Warm Halo (to 7R, ~15% #FF8A2A) + Cold Outer Haze (to 10R, ~6% #2B1B6B)
const outerHalosFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uDiscBrightness;
  uniform vec3 uFlareColor;
  uniform float uFlareIntensity;

  varying vec2 vUv;

  void main() {
    if (uOpacity <= 0.004) discard;

    // Quad spans [-10.2R .. +10.2R], normalized in units of R
    vec2 p = (vUv - vec2(0.5)) * 20.4;
    float r = length(p);
    if (r >= 10.0) discard;

    // Slight gentle horizontal stretch echoing tilted disc glow
    float rEllip = length(vec2(p.x * 0.86, p.y * 1.12));

    // Layer 7: Warm Halo fading cleanly out to 7R at ~15% strength
    float warmMask = smoothstep(0.95, 1.35, r) * (1.0 - smoothstep(2.4, 7.0, rEllip));
    float warmFalloff = exp(-max(0.0, rEllip - 1.1) * 0.52) * warmMask * 0.15;
    vec3 warmCol = vec3(1.0, 0.541, 0.165); // #FF8A2A

    // Layer 8: Very faint Cold Haze fading seamlessly to 10R at ~6% strength
    float coldMask = smoothstep(2.2, 4.2, r) * (1.0 - smoothstep(5.5, 10.0, r));
    float coldFalloff = coldMask * (0.06 + 0.01 * sin(uTime * 0.9));
    vec3 coldCol = vec3(0.169, 0.106, 0.420); // #2B1B6B

    vec3 col = warmCol * warmFalloff * uDiscBrightness + coldCol * coldFalloff;
    col += uFlareColor * (warmFalloff * 0.85) * uFlareIntensity;

    float alpha = clamp((warmFalloff + coldFalloff) * uOpacity, 0.0, 1.0);
    if (alpha <= 0.002) discard;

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
    // Spiral from 5.0R accelerating inward toward photon ring R
    float rNorm = mix(5.0, 1.01, pow(life, 0.82));
    float rad = rNorm * uRadius;

    // Increasing angular velocity inward + differential twist
    float theta = aAngle0 + uTime * (0.35 + aSeed * 0.25) * uSpinSpeed + 9.2 * (1.0 / rNorm);
    vec3 pos = vec3(
      cos(theta) * rad,
      sin(theta) * rad,
      aHeight * (1.0 - life * 0.85) * 0.16 * uRadius
    );

    vHeat = smoothstep(0.25, 0.92, life);
    // Fade in softly at 5R edge, vanish cleanly before hitting R (1.02R -> 1.0R)
    float spawnFade = smoothstep(0.0, 0.10, life);
    float vanishFade = 1.0 - smoothstep(0.91, 1.0, life);
    vAlpha = spawnFade * vanishFade * (0.55 + 0.45 * aSeed);

    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPos;
    float distAtten = 22.0 / max(1.0, -mvPos.z);
    gl_PointSize = clamp(aSize * (1.0 + vHeat * 0.35) * distAtten * uPixelRatio, 1.5, 11.0);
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
  const lensedArchMatRef = useRef(null)
  const photonRingsMatRef = useRef(null)
  const discMatRef = useRef(null)
  const halosMatRef = useRef(null)
  const embersMatRef = useRef(null)

  const contactPos = useMemo(() => STOP_BY_ID.contact.sectionPos, [])

  const resources = useMemo(() => {
    // Layer 1: Pure flat #000000 circular shadow (0 -> R)
    const shadowGeo = new THREE.CircleGeometry(R, 128)
    // Layer 1b: Perpendicular camera-aligned Lensed Accretion Arch behind the shadow (up to 2.65R)
    const lensedArchGeo = new THREE.PlaneGeometry(R * 5.6, R * 5.6)
    // Layer 2 & 3: Camera-facing quad covering up to 1.35R cleanly
    const photonRingsGeo = new THREE.PlaneGeometry(R * 2.7, R * 2.7)
    // Layer 4, 5, 6: Tilted accretion disc geometry (1.16R -> 5.05R)
    const discGeo = new THREE.RingGeometry(1.16 * R, 5.05 * R, 128, 2)
    // Layer 7 & 8: Warm Halo (to 7R) + Cold Haze (to 10R)
    const halosGeo = new THREE.PlaneGeometry(R * 20.4, R * 20.4)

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
      speeds[i] = 0.08 + nextRand() * 0.09
      heights[i] = (nextRand() - 0.5) * 2.0
      sizes[i] = 1.9 + nextRand() * 2.1
    }

    const embersGeo = new THREE.BufferGeometry()
    embersGeo.setAttribute('position', new THREE.BufferAttribute(dummyPos, 3))
    embersGeo.setAttribute('aAngle0', new THREE.BufferAttribute(angles, 1))
    embersGeo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1))
    embersGeo.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1))
    embersGeo.setAttribute('aHeight', new THREE.BufferAttribute(heights, 1))
    embersGeo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1))
    // Keep frustum bounding sphere generous so rotated GPU embers never frustum-cull prematurely
    embersGeo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), R * 6.0)

    const flareColorInit = new THREE.Color('#38bdf8')

    return {
      shadowGeo,
      lensedArchGeo,
      photonRingsGeo,
      discGeo,
      halosGeo,
      embersGeo,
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
    const laMat = lensedArchMatRef.current
    const pMat = photonRingsMatRef.current
    const dMat = discMatRef.current
    const hMat = halosMatRef.current
    const eMat = embersMatRef.current

    return () => {
      resources.shadowGeo.dispose()
      resources.lensedArchGeo.dispose()
      resources.photonRingsGeo.dispose()
      resources.discGeo.dispose()
      resources.halosGeo.dispose()
      resources.embersGeo.dispose()

      sMat?.dispose()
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
      shadowMatRef.current.opacity = visibility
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
      {/* Camera-aligned Shadow (0..R), Dual Photon Rings (R..1.06R) & Outer Halos (7R..10R) */}
      <group ref={billboardRef}>
        {/* Layer 7 & 8: Warm Halo (7R) + Cold Haze (10R) behind disc/shadow */}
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
            toneMapped={false}
          />
        </mesh>

        {/* Layer 1: Pure flat #000000 event horizon disc (0..R) writing depth to occlude back disc */}
        <mesh geometry={resources.shadowGeo} position={[0, 0, 0]} renderOrder={2}>
          <meshBasicMaterial
            ref={shadowMatRef}
            color="#000000"
            transparent
            opacity={0}
            depthWrite
            toneMapped={false}
          />
        </mesh>

        {/* Layer 2 & 3: Razor-thin primary photon ring (R..1.04R) + second echo ring (1.06R) */}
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

      {/* Tilted 75° Accretion Disc (Layers 4, 5, 6) + 180 Inward-Spiraling Embers */}
      {/* -DISC_TILT_RAD brings front rim lower-front (+Z) so the top lensed arch rises clearly above */}
      <group rotation={[0, 0, DISC_ROLL_RAD]}>
        <group rotation={[-DISC_TILT_RAD, 0, 0]}>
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
