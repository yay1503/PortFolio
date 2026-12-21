import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import {
  departureProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'
import { getPrefersReducedMotion } from '../../utils/reducedMotion'
import { DEPARTURE_PHASES } from '../../utils/departureTimeline'
import { smoothstep } from './departurePath'

const DEEP_FIELD_COUNT = 120
const PRIMARY_OFFSET = new THREE.Vector3(-18.0, -4.0, 0.0)
const SECONDARY_OFFSET = new THREE.Vector3(24.0, 6.5, 8.0)

const SCRATCH_FWD = new THREE.Vector3()
const SCRATCH_RIGHT = new THREE.Vector3()
const SCRATCH_UP = new THREE.Vector3()
const SCRATCH_DUMMY = new THREE.Object3D()

function createRng(seed) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

// ---------------------------------------------------------------------------
// Shaders: GPU Star Particles, Core Glow, Tidal Gas Ribbon & JWST Deep Field
// ---------------------------------------------------------------------------
const starVertexShader = /* glsl */ `
  attribute float aSize;
  attribute vec3 aColor;
  attribute float aAlpha;

  uniform float uOpacity;
  uniform float uPixelRatio;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    float dist = max(2.0, -mvPos.z);
    gl_PointSize = clamp(aSize * uPixelRatio * (275.0 / dist), 1.2, 16.0);
    gl_Position = projectionMatrix * mvPos;
    vColor = aColor;
    vAlpha = aAlpha * uOpacity;
  }
`

const starFragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    if (vAlpha <= 0.004) discard;
    vec2 d = (gl_PointCoord - 0.5) * 2.0;
    float r2 = dot(d, d);
    if (r2 >= 1.0) discard;
    float core = exp(-r2 * 13.0);
    float halo = exp(-r2 * 3.4) * 0.42;
    gl_FragColor = vec4(vColor * (1.05 + core * 0.85), clamp((core + halo) * vAlpha, 0.0, 1.0));
  }
`

const coreVertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const coreFragmentShader = /* glsl */ `
  uniform float uOpacity;
  uniform vec3 uInnerColor;
  uniform vec3 uOuterColor;
  varying vec2 vUv;

  void main() {
    if (uOpacity <= 0.004) discard;
    vec2 d = (vUv - 0.5) * 2.0;
    float r2 = dot(d, d);
    if (r2 >= 1.0) discard;
    float edgeKill = 1.0 - smoothstep(0.45, 0.98, r2);
    float core = exp(-r2 * 22.0);
    float bulge = exp(-r2 * 5.8) * 0.45;
    vec3 col = mix(uOuterColor, uInnerColor, clamp(core * 1.15, 0.0, 1.0));
    col = mix(col, vec3(1.0, 0.98, 0.94), smoothstep(0.58, 0.98, core));
    float alpha = clamp((core * 0.82 + bulge * 0.42) * edgeKill * uOpacity, 0.0, 0.86);
    if (alpha <= 0.003) discard;
    gl_FragColor = vec4(col * 1.12, alpha);
  }
`

const tidalRibbonFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  varying vec2 vUv;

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

  void main() {
    if (uOpacity <= 0.004) discard;
    float along = clamp(vUv.x, 0.0, 1.0);
    float across = abs(vUv.y - 0.5) * 2.0;
    float latSoft = pow(max(0.0, 1.0 - across), 2.4) * exp(-across * across * 2.2);
    float endFade = smoothstep(0.0, 0.16, along) * smoothstep(1.0, 0.82, along);

    float n1 = noise2D(vec2(along * 6.5 - uTime * 0.14, vUv.y * 4.5));
    float n2 = noise2D(vec2(along * 14.0 + uTime * 0.1, vUv.y * 9.0 + 2.3));
    float wisps = mix(0.42, 1.35, n1 * 0.65 + n2 * 0.35);

    vec3 colGold = vec3(1.0, 0.88, 0.64);   // #FFE9B0 warm stream near primary
    vec3 colBlue = vec3(0.427, 0.722, 1.0); // #6DB8FF ionized bridge gas
    vec3 colViolet = vec3(0.357, 0.294, 0.620); // #5B4B9E

    vec3 col = mix(colGold, colBlue, smoothstep(0.18, 0.72, along));
    col = mix(col, colViolet, across * 0.45);
    float alpha = clamp(latSoft * endFade * wisps * 0.15 * uOpacity, 0.0, 0.22);
    if (alpha <= 0.003) discard;
    gl_FragColor = vec4(col * 0.95, alpha);
  }
`

// JWST Intergalactic Deep Field: ~120 crisp miniature tilted spirals & glowing ellipticals (zero flat circles)
const deepFieldVertexShader = /* glsl */ `
  attribute float aSeed;
  attribute float aType;   // < 0.62 spiral, >= 0.62 elliptical
  attribute float aTilt;   // elliptical axis flattening
  attribute float aAngle;  // in-plane orientation
  attribute vec3 aColorA;
  attribute vec3 aColorB;

  varying vec2 vUv;
  varying float vSeed;
  varying float vType;
  varying float vTilt;
  varying float vAngle;
  varying vec3 vColorA;
  varying vec3 vColorB;

  void main() {
    vUv = uv;
    vSeed = aSeed;
    vType = aType;
    vTilt = aTilt;
    vAngle = aAngle;
    vColorA = aColorA;
    vColorB = aColorB;

    vec4 mvPos = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPos;
  }
`

const deepFieldFragmentShader = /* glsl */ `
  uniform float uOpacity;

  varying vec2 vUv;
  varying float vSeed;
  varying float vType;
  varying float vTilt;
  varying float vAngle;
  varying vec3 vColorA;
  varying vec3 vColorB;

  void main() {
    if (uOpacity <= 0.004) discard;
    vec2 raw = (vUv - 0.5) * 2.0;
    float cs = cos(vAngle);
    float sn = sin(vAngle);
    vec2 p = vec2(raw.x * cs - raw.y * sn, raw.x * sn + raw.y * cs);
    // Perspective tilt compression for realistic random galactic inclinations
    p.y /= max(0.24, vTilt);

    float r = length(p);
    if (r >= 0.98) discard;

    float edgeFade = 1.0 - smoothstep(0.62, 0.98, r);
    float core = exp(-r * r * 28.0);
    float intensity = 0.0;
    vec3 col = vColorA;

    if (vType < 0.62) {
      // Miniature 2-arm logarithmic spiral galaxy
      float ang = atan(p.y, p.x);
      float twist = ang * 2.0 - log(max(0.035, r)) * (4.2 + vSeed * 2.2) + vSeed * 6.283;
      float arms = pow(clamp(sin(twist) * 0.5 + 0.5, 0.0, 1.0), 2.8);
      float disc = exp(-r * r * 5.8) * (0.28 + 0.95 * arms);
      intensity = (core * 1.15 + disc * 0.85) * edgeFade;
      col = mix(vColorB, vColorA, clamp(core * 1.3 + (1.0 - r) * 0.3, 0.0, 1.0));
    } else {
      // Glowing elliptical / lenticular galaxy with Sersic-like radial falloff
      float ellip = exp(-pow(r * 2.4, 1.35));
      intensity = (core * 0.95 + ellip * 0.72) * edgeFade;
      col = mix(vColorB, vColorA, clamp(core * 1.15 + 0.35, 0.0, 1.0));
    }

    float alpha = clamp(intensity * uOpacity * 0.92, 0.0, 0.95);
    if (alpha <= 0.004) discard;
    gl_FragColor = vec4(col * (1.15 + core * 0.85), alpha);
  }
`

// ---------------------------------------------------------------------------
// Deterministic Geometry Builders
// ---------------------------------------------------------------------------
function buildSpiralGalaxyGeo(count, maxR, armCount, seed, palette) {
  const rng = createRng(seed)
  const positions = new Float32Array(count * 3)
  const colors = new Float32Array(count * 3)
  const sizes = new Float32Array(count)
  const alphas = new Float32Array(count)

  const colCore = new THREE.Color(palette.core)
  const colWarm = new THREE.Color(palette.warm)
  const colRidge = new THREE.Color(palette.ridge)
  const colIce = new THREE.Color(palette.ice)
  const colHalo = new THREE.Color(palette.halo)
  const tmp = new THREE.Color()

  for (let i = 0; i < count; i++) {
    const isBulge = i < count * 0.22
    let x = 0
    let y = 0
    let z = 0
    let alpha = 0.75

    if (isBulge) {
      const u = Math.pow(rng(), 1.9)
      const r = u * maxR * 0.24
      const theta = rng() * Math.PI * 2
      const phi = Math.acos(2 * rng() - 1)
      x = r * Math.sin(phi) * Math.cos(theta)
      y = r * Math.cos(phi) * 0.38
      z = r * Math.sin(phi) * Math.sin(theta)
      tmp.copy(colCore).lerp(colWarm, u * 0.65)
      sizes[i] = 0.65 + Math.pow(rng(), 2.2) * 2.1
      alpha = 0.45 + (1 - u) * 0.55
    } else {
      const arm = i % armCount
      const t = Math.pow(rng(), 0.76)
      const r = maxR * 0.08 + t * (maxR * 0.92)
      const spinAngle = r * (0.145 * (28 / maxR))
      const armBase = (arm / armCount) * Math.PI * 2
      const scatter = (rng() + rng() + rng() - 1.5) * (0.24 + t * 0.62)
      const angle = armBase + spinAngle + scatter

      // Dark dust-lane contrast hugging inner edge of spiral arms
      const dustBias = scatter < -0.06 && scatter > -0.22 && t < 0.74 ? 0.30 : 1.0
      const thick = (0.7 + (1 - t) * 1.45) * (rng() - 0.5) * 1.8

      x = Math.cos(angle) * r
      y = thick
      z = Math.sin(angle) * r

      const cPick = rng()
      if (t < 0.28) {
        tmp.copy(colCore).lerp(colRidge, t / 0.28)
      } else if (cPick < 0.52) {
        tmp.copy(colRidge).lerp(colIce, rng() * 0.7)
      } else if (cPick < 0.78) {
        tmp.copy(colCore).lerp(colWarm, rng() * 0.45)
      } else {
        tmp.copy(colHalo).lerp(colRidge, rng() * 0.45)
      }

      sizes[i] = 0.48 + Math.pow(rng(), 2.5) * 1.95
      alpha = (0.34 + (1 - t) * 0.48) * dustBias * (0.65 + rng() * 0.35)
    }

    positions[i * 3 + 0] = x
    positions[i * 3 + 1] = y
    positions[i * 3 + 2] = z
    colors[i * 3 + 0] = tmp.r
    colors[i * 3 + 1] = tmp.g
    colors[i * 3 + 2] = tmp.b
    alphas[i] = alpha
  }

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3))
  geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1))
  geo.setAttribute('aAlpha', new THREE.BufferAttribute(alphas, 1))
  return geo
}

function buildTidalBridgeAndTail(count) {
  const rng = createRng(6180339)
  const positions = new Float32Array(count * 3)
  const colors = new Float32Array(count * 3)
  const sizes = new Float32Array(count)
  const alphas = new Float32Array(count)

  // S-shaped gravitational stream directly linking primary core -> secondary core
  const bridgeCurve = new THREE.CatmullRomCurve3([
    PRIMARY_OFFSET.clone().add(new THREE.Vector3(4.0, -0.5, 1.5)),
    new THREE.Vector3(-4.0, 5.2, 6.8),
    new THREE.Vector3(9.5, -1.8, 3.0),
    SECONDARY_OFFSET.clone().add(new THREE.Vector3(-2.5, 0.5, -1.0)),
  ])

  // Long faint flung tidal tail arching outward from the companion into deep space
  const tailCurve = new THREE.CatmullRomCurve3([
    SECONDARY_OFFSET.clone(),
    new THREE.Vector3(34.0, 12.0, 14.0),
    new THREE.Vector3(46.0, 16.5, 22.0),
    new THREE.Vector3(60.0, 14.0, 32.0),
  ])

  const colGold = new THREE.Color('#FFE9B0')
  const colCyan = new THREE.Color('#6DB8FF')
  const colPale = new THREE.Color('#CFE6FF')
  const colViolet = new THREE.Color('#5B4B9E')
  const tmp = new THREE.Color()
  const pt = new THREE.Vector3()

  const bridgeCount = Math.floor(count * 0.65)
  for (let i = 0; i < count; i++) {
    const isBridge = i < bridgeCount
    const t = rng()
    if (isBridge) bridgeCurve.getPointAt(t, pt)
    else tailCurve.getPointAt(t, pt)

    const spread = isBridge
      ? (1.6 + Math.sin(t * Math.PI) * 3.6)
      : (1.2 + t * 6.2)
    positions[i * 3 + 0] = pt.x + (rng() + rng() - 1.0) * spread
    positions[i * 3 + 1] = pt.y + (rng() + rng() - 1.0) * spread * 0.55
    positions[i * 3 + 2] = pt.z + (rng() + rng() - 1.0) * spread

    if (isBridge) {
      tmp.copy(colGold).lerp(colCyan, t * 0.72).lerp(colPale, rng() * 0.25)
      alphas[i] = (0.36 + Math.sin(t * Math.PI) * 0.42) * (0.65 + rng() * 0.35)
    } else {
      tmp.copy(colCyan).lerp(colViolet, t * 0.85)
      alphas[i] = (1.0 - t * 0.82) * 0.42 * (0.55 + rng() * 0.45)
    }

    colors[i * 3 + 0] = tmp.r
    colors[i * 3 + 1] = tmp.g
    colors[i * 3 + 2] = tmp.b
    sizes[i] = 0.52 + Math.pow(rng(), 2.4) * 1.65
  }

  const starGeo = new THREE.BufferGeometry()
  starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  starGeo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3))
  starGeo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1))
  starGeo.setAttribute('aAlpha', new THREE.BufferAttribute(alphas, 1))

  const ribbonGeo = new THREE.TubeGeometry(bridgeCurve, 48, 3.4, 12, false)
  return { tidalStarGeo: starGeo, tidalRibbonGeo: ribbonGeo }
}

export default function DepartureCollidingGalaxies() {
  const size = useThree((state) => state.size)
  const isMobile = size.width < 768

  const rootGroupRef = useRef(null)
  const pairGroupRef = useRef(null)
  const primaryGroupRef = useRef(null)
  const secondaryGroupRef = useRef(null)
  const primaryCoreRef = useRef(null)
  const secondaryCoreRef = useRef(null)
  const primaryStarMatRef = useRef(null)
  const secondaryStarMatRef = useRef(null)
  const tidalStarMatRef = useRef(null)
  const tidalRibbonMatRef = useRef(null)
  const primaryCoreMatRef = useRef(null)
  const secondaryCoreMatRef = useRef(null)
  const deepFieldMeshRef = useRef(null)
  const deepFieldMatRef = useRef(null)
  const warmLightRef = useRef(null)
  const coolLightRef = useRef(null)

  // Adaptive particle budgets (12k/7k/4k desktop, 4.5k/2.5k/1.8k mobile)
  const { primaryGeo, secondaryGeo, tidalStarGeo, tidalRibbonGeo } = useMemo(() => {
    const pCount = isMobile ? 4500 : 12000
    const sCount = isMobile ? 2500 : 7000
    const tCount = isMobile ? 1800 : 4000

    const pGeo = buildSpiralGalaxyGeo(pCount, 30.0, 4, 314159, {
      core: '#FFE9B0',
      warm: '#FFB347',
      ridge: '#6DB8FF',
      ice: '#CFE6FF',
      halo: '#5B4B9E',
    })
    const sGeo = buildSpiralGalaxyGeo(sCount, 21.0, 2, 271828, {
      core: '#E6F4FF',
      warm: '#FFE2A8',
      ridge: '#7EC4FF',
      ice: '#FFFFFF',
      halo: '#5B4B9E',
    })
    const { tidalStarGeo: tsGeo, tidalRibbonGeo: trGeo } = buildTidalBridgeAndTail(tCount)
    return { primaryGeo: pGeo, secondaryGeo: sGeo, tidalStarGeo: tsGeo, tidalRibbonGeo: trGeo }
  }, [isMobile])

  // Instanced JWST Deep Field geometry (~120 differently tilted distant spirals & ellipticals)
  const { deepFieldGeo, deepFieldUniforms, deepFieldMeta } = useMemo(() => {
    const rng = createRng(424291)
    const plane = new THREE.PlaneGeometry(1, 1)
    const seeds = new Float32Array(DEEP_FIELD_COUNT)
    const types = new Float32Array(DEEP_FIELD_COUNT)
    const tilts = new Float32Array(DEEP_FIELD_COUNT)
    const angles = new Float32Array(DEEP_FIELD_COUNT)
    const colorsA = new Float32Array(DEEP_FIELD_COUNT * 3)
    const colorsB = new Float32Array(DEEP_FIELD_COUNT * 3)

    const colGold = new THREE.Color('#FFE9B0')
    const colIce = new THREE.Color('#9FD0FF')
    const colAmberRed = new THREE.Color('#D98245')
    const colViolet = new THREE.Color('#7C69C4')
    const tmpA = new THREE.Color()
    const tmpB = new THREE.Color()

    const meta = []
    for (let i = 0; i < DEEP_FIELD_COUNT; i++) {
      seeds[i] = rng()
      types[i] = rng()
      tilts[i] = 0.28 + rng() * 0.72
      angles[i] = rng() * Math.PI * 2

      const cPick = rng()
      if (cPick < 0.42) {
        tmpA.copy(colGold)
        tmpB.copy(colAmberRed)
      } else if (cPick < 0.80) {
        tmpA.copy(colIce)
        tmpB.copy(colViolet)
      } else {
        tmpA.copy(colAmberRed)
        tmpB.copy(colGold)
      }
      colorsA[i * 3 + 0] = tmpA.r
      colorsA[i * 3 + 1] = tmpA.g
      colorsA[i * 3 + 2] = tmpA.b
      colorsB[i * 3 + 0] = tmpB.r
      colorsB[i * 3 + 1] = tmpB.g
      colorsB[i * 3 + 2] = tmpB.b

      meta.push({
        xFrac: (rng() - 0.5) * 2.15,
        yFrac: (rng() - 0.5) * 1.92,
        dist: 145.0 + rng() * 140.0,
        size: 1.8 + Math.pow(rng(), 2.2) * 5.8,
      })
    }

    plane.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 1))
    plane.setAttribute('aType', new THREE.InstancedBufferAttribute(types, 1))
    plane.setAttribute('aTilt', new THREE.InstancedBufferAttribute(tilts, 1))
    plane.setAttribute('aAngle', new THREE.InstancedBufferAttribute(angles, 1))
    plane.setAttribute('aColorA', new THREE.InstancedBufferAttribute(colorsA, 3))
    plane.setAttribute('aColorB', new THREE.InstancedBufferAttribute(colorsB, 3))

    return {
      deepFieldGeo: plane,
      deepFieldUniforms: { uOpacity: { value: 0 } },
      deepFieldMeta: meta,
    }
  }, [])

  const starUniforms = useMemo(() => ({ uOpacity: { value: 0 }, uPixelRatio: { value: 1 } }), [])
  const secStarUniforms = useMemo(() => ({ uOpacity: { value: 0 }, uPixelRatio: { value: 1 } }), [])
  const tidalStarUniforms = useMemo(() => ({ uOpacity: { value: 0 }, uPixelRatio: { value: 1 } }), [])
  const tidalRibbonUniforms = useMemo(() => ({ uTime: { value: 0 }, uOpacity: { value: 0 } }), [])
  const primaryCoreUniforms = useMemo(
    () => ({
      uOpacity: { value: 0 },
      uInnerColor: { value: new THREE.Color('#FFE9B0') },
      uOuterColor: { value: new THREE.Color('#FFB347') },
    }),
    [],
  )
  const secondaryCoreUniforms = useMemo(
    () => ({
      uOpacity: { value: 0 },
      uInnerColor: { value: new THREE.Color('#E6F4FF') },
      uOuterColor: { value: new THREE.Color('#FFE2A8') },
    }),
    [],
  )

  useEffect(() => {
    const mats = [
      primaryStarMatRef.current,
      secondaryStarMatRef.current,
      tidalStarMatRef.current,
      tidalRibbonMatRef.current,
      primaryCoreMatRef.current,
      secondaryCoreMatRef.current,
      deepFieldMatRef.current,
    ]
    return () => {
      primaryGeo.dispose()
      secondaryGeo.dispose()
      tidalStarGeo.dispose()
      tidalRibbonGeo.dispose()
      deepFieldGeo.dispose()
      mats.forEach((m) => m?.dispose())
    }
  }, [primaryGeo, secondaryGeo, tidalStarGeo, tidalRibbonGeo, deepFieldGeo])

  useFrame((state) => {
    const act = usePortfolioStore.getState().act
    const dep = act === 5 ? departureProgressRef.current : 0
    const reduced = getPrefersReducedMotion()
    const inWindow = act === 5 && !reduced && dep >= 0.57 && dep <= 0.73
    const t = state.clock.elapsedTime

    if (rootGroupRef.current) {
      rootGroupRef.current.visible = inWindow
    }
    if (!inWindow) {
      if (warmLightRef.current) warmLightRef.current.intensity = 0
      if (coolLightRef.current) coolLightRef.current.intensity = 0
      return
    }

    SCRATCH_FWD.set(0, 0, -1).applyQuaternion(state.camera.quaternion).normalize()
    SCRATCH_RIGHT.set(1, 0, 0).applyQuaternion(state.camera.quaternion).normalize()
    SCRATCH_UP.set(0, 1, 0).applyQuaternion(state.camera.quaternion).normalize()
    const aspect = state.size.width / Math.max(1, state.size.height)
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(state.camera.fov) * 0.5)
    const pr = Math.min(state.gl.getPixelRatio(), 1.5)

    // 1. Colliding Spiral Galaxies (0.58 -> 0.674, strictly cleared before Wormhole at 0.68!)
    const colOp =
      smoothstep(DEPARTURE_PHASES.COLLIDING_GALAXIES[0] - 0.008, DEPARTURE_PHASES.COLLIDING_GALAXIES[0] + 0.018, dep) *
      (1.0 - smoothstep(0.642, 0.670, dep))

    if (pairGroupRef.current) {
      pairGroupRef.current.visible = colOp > 0.004 && dep < 0.674
      if (pairGroupRef.current.visible) {
        const pNorm = THREE.MathUtils.clamp((dep - 0.58) / 0.09, 0, 1)
        const dist = THREE.MathUtils.lerp(122.0, 168.0, Math.pow(pNorm, 1.35))
        const halfH = dist * tanHalf
        const halfW = halfH * aspect
        // Camera climbs above the galactic plane so both spinning cores & S-shaped tidal bridge sweep beneath ProbeJP01
        const downOff = THREE.MathUtils.lerp(-0.18, -0.58, pNorm) * halfH
        const sideOff = THREE.MathUtils.lerp(0.02, -0.14, pNorm) * halfW

        pairGroupRef.current.position
          .copy(state.camera.position)
          .addScaledVector(SCRATCH_FWD, dist)
          .addScaledVector(SCRATCH_RIGHT, sideOff)
          .addScaledVector(SCRATCH_UP, downOff)
        pairGroupRef.current.quaternion.copy(state.camera.quaternion)
        // Tilt forward so we gaze down across the dramatic interacting galactic plane
        pairGroupRef.current.rotateX(THREE.MathUtils.lerp(0.76, 0.92, pNorm))
        pairGroupRef.current.rotateZ(-0.22 + pNorm * 0.14)
        pairGroupRef.current.scale.setScalar(THREE.MathUtils.lerp(1.62, 0.82, pNorm))

        if (primaryGroupRef.current) primaryGroupRef.current.rotation.y = t * 0.07
        if (secondaryGroupRef.current) {
          secondaryGroupRef.current.rotation.set(THREE.MathUtils.degToRad(42), -t * 0.09, 0.18)
        }
        if (primaryCoreRef.current) primaryCoreRef.current.quaternion.copy(state.camera.quaternion)
        if (secondaryCoreRef.current) secondaryCoreRef.current.quaternion.copy(state.camera.quaternion)

        if (primaryStarMatRef.current) {
          primaryStarMatRef.current.uniforms.uOpacity.value = colOp
          primaryStarMatRef.current.uniforms.uPixelRatio.value = pr
        }
        if (secondaryStarMatRef.current) {
          secondaryStarMatRef.current.uniforms.uOpacity.value = colOp
          secondaryStarMatRef.current.uniforms.uPixelRatio.value = pr
        }
        if (tidalStarMatRef.current) {
          tidalStarMatRef.current.uniforms.uOpacity.value = colOp
          tidalStarMatRef.current.uniforms.uPixelRatio.value = pr
        }
        if (tidalRibbonMatRef.current) {
          tidalRibbonMatRef.current.uniforms.uTime.value = t
          tidalRibbonMatRef.current.uniforms.uOpacity.value = colOp
        }
        if (primaryCoreMatRef.current) primaryCoreMatRef.current.uniforms.uOpacity.value = colOp
        if (secondaryCoreMatRef.current) secondaryCoreMatRef.current.uniforms.uOpacity.value = colOp
      }
    }

    // Cast warm-gold & blue galactic core light onto ProbeJP01's underside
    if (warmLightRef.current && coolLightRef.current) {
      warmLightRef.current.intensity = colOp * 4.2
      coolLightRef.current.intensity = colOp * 3.8
      warmLightRef.current.position
        .copy(state.camera.position)
        .addScaledVector(SCRATCH_FWD, 6.0)
        .addScaledVector(SCRATCH_RIGHT, -3.5)
        .addScaledVector(SCRATCH_UP, -5.0)
      coolLightRef.current.position
        .copy(state.camera.position)
        .addScaledVector(SCRATCH_FWD, 6.5)
        .addScaledVector(SCRATCH_RIGHT, 4.2)
        .addScaledVector(SCRATCH_UP, -4.2)
    }

    // 2. JWST Intergalactic Deep Field (~120 distant tilted galaxies bridging into Wormhole, 0.625 -> 0.728)
    const dfOp = smoothstep(0.625, 0.655, dep) * (1.0 - smoothstep(0.695, 0.726, dep))
    if (deepFieldMeshRef.current && deepFieldMatRef.current) {
      deepFieldMeshRef.current.visible = dfOp > 0.004
      if (dfOp > 0.004) {
        deepFieldMatRef.current.uniforms.uOpacity.value = dfOp
        for (let i = 0; i < DEEP_FIELD_COUNT; i++) {
          const m = deepFieldMeta[i]
          const hH = m.dist * tanHalf
          const hW = hH * aspect
          SCRATCH_DUMMY.position
            .copy(state.camera.position)
            .addScaledVector(SCRATCH_FWD, m.dist)
            .addScaledVector(SCRATCH_RIGHT, m.xFrac * hW)
            .addScaledVector(SCRATCH_UP, m.yFrac * hH)
          SCRATCH_DUMMY.quaternion.copy(state.camera.quaternion)
          SCRATCH_DUMMY.scale.setScalar(m.size)
          SCRATCH_DUMMY.updateMatrix()
          deepFieldMeshRef.current.setMatrixAt(i, SCRATCH_DUMMY.matrix)
        }
        deepFieldMeshRef.current.instanceMatrix.needsUpdate = true
      }
    }
  })

  return (
    <group ref={rootGroupRef} name="departure-colliding-galaxies" visible={false}>
      <pointLight ref={warmLightRef} color="#FFD98A" intensity={0} distance={48} decay={1.2} />
      <pointLight ref={coolLightRef} color="#78B8FF" intensity={0} distance={48} decay={1.2} />

      {/* 1. Interacting Spiral Galaxy Pair + S-Shaped Tidal Bridge & Flung Tail */}
      <group ref={pairGroupRef} visible={false}>
        {/* Primary Grand-Design Spiral */}
        <group ref={primaryGroupRef} position={PRIMARY_OFFSET}>
          <points geometry={primaryGeo} frustumCulled={false} renderOrder={0}>
            <shaderMaterial
              ref={primaryStarMatRef}
              vertexShader={starVertexShader}
              fragmentShader={starFragmentShader}
              uniforms={starUniforms}
              transparent
              depthWrite={false}
              blending={THREE.AdditiveBlending}
              toneMapped={false}
            />
          </points>
          <mesh ref={primaryCoreRef} renderOrder={0}>
            <planeGeometry args={[38, 38]} />
            <shaderMaterial
              ref={primaryCoreMatRef}
              vertexShader={coreVertexShader}
              fragmentShader={coreFragmentShader}
              uniforms={primaryCoreUniforms}
              transparent
              depthWrite={false}
              blending={THREE.AdditiveBlending}
              toneMapped={false}
            />
          </mesh>
        </group>

        {/* Secondary Companion Spiral tilted ~42° off primary plane */}
        <group ref={secondaryGroupRef} position={SECONDARY_OFFSET}>
          <points geometry={secondaryGeo} frustumCulled={false} renderOrder={0}>
            <shaderMaterial
              ref={secondaryStarMatRef}
              vertexShader={starVertexShader}
              fragmentShader={starFragmentShader}
              uniforms={secStarUniforms}
              transparent
              depthWrite={false}
              blending={THREE.AdditiveBlending}
              toneMapped={false}
            />
          </points>
          <mesh ref={secondaryCoreRef} renderOrder={0}>
            <planeGeometry args={[28, 28]} />
            <shaderMaterial
              ref={secondaryCoreMatRef}
              vertexShader={coreVertexShader}
              fragmentShader={coreFragmentShader}
              uniforms={secondaryCoreUniforms}
              transparent
              depthWrite={false}
              blending={THREE.AdditiveBlending}
              toneMapped={false}
            />
          </mesh>
        </group>

        {/* Luminous S-shaped Tidal Bridge & Flung Tail */}
        <points geometry={tidalStarGeo} frustumCulled={false} renderOrder={0}>
          <shaderMaterial
            ref={tidalStarMatRef}
            vertexShader={starVertexShader}
            fragmentShader={starFragmentShader}
            uniforms={tidalStarUniforms}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            toneMapped={false}
          />
        </points>
        <mesh geometry={tidalRibbonGeo} renderOrder={0}>
          <shaderMaterial
            ref={tidalRibbonMatRef}
            vertexShader={coreVertexShader}
            fragmentShader={tidalRibbonFragmentShader}
            uniforms={tidalRibbonUniforms}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            side={THREE.DoubleSide}
            toneMapped={false}
          />
        </mesh>
      </group>

      {/* 2. JWST Intergalactic Deep Field (~120 instanced miniature tilted spirals & ellipticals) */}
      <instancedMesh
        ref={deepFieldMeshRef}
        geometry={deepFieldGeo}
        args={[null, null, DEEP_FIELD_COUNT]}
        frustumCulled={false}
        renderOrder={-1}
        visible={false}
      >
        <shaderMaterial
          ref={deepFieldMatRef}
          vertexShader={deepFieldVertexShader}
          fragmentShader={deepFieldFragmentShader}
          uniforms={deepFieldUniforms}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </instancedMesh>
    </group>
  )
}
