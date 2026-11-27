import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import {
  galaxyTargetRef,
  journeyTimelineRef,
} from '../../store/usePortfolioStore'

const STAR_COUNT = 16000
const OUTER_HALO_COUNT = 400
const CORE_COUNT = 2400
const INNER_DISC_COUNT = 2800
const GALAXY_RADIUS = 11.8

function createSeededRandom(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const heroGalaxyVertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uFade;
  uniform float uScaleAdjust;

  attribute vec3 aColor;
  attribute float aSize;
  attribute float aBrightness;
  attribute float aPhase;

  varying vec3 vColor;
  varying float vBrightness;
  varying float vAlpha;

  void main() {
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    float depth = max(-mvPosition.z, 1.0);

    float twinkle = 0.88 + 0.16 * sin(uTime * 1.9 + aPhase);
    vColor = aColor;
    vBrightness = aBrightness * twinkle;
    vAlpha = uFade;

    float ptSize = (aSize * 165.0 * uPixelRatio * uScaleAdjust) / depth;
    gl_PointSize = clamp(ptSize, 1.05, 16.0);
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
    float dist = length(centered) * 2.0;
    if (dist > 1.0) discard;

    // Crisp pinpoint star core with soft radial mist for lantern-in-fog glow
    float core = exp(-dist * dist * 7.4);
    float fog = exp(-dist * dist * 2.1) * 0.22 * (1.0 - smoothstep(0.65, 1.0, dist));
    float radial = core + fog;

    vec3 hdrColor = vColor * vBrightness;
    float alpha = clamp(radial * vAlpha, 0.0, 1.0);

    gl_FragColor = vec4(hdrColor, alpha);
  }
`

export default function HeroGalaxy() {
  const gl = useThree((state) => state.gl)

  const rootRef = useRef(null)
  const spinRef = useRef(null)
  const geoRef = useRef(null)
  const matRef = useRef(null)

  const fadeRef = useRef(0)
  const warmedRef = useRef(false)

  const { positions, colors, sizes, brightnesses, phases } = useMemo(() => {
    const rand = createSeededRandom(20261128)
    const posArray = new Float32Array(STAR_COUNT * 3)
    const colArray = new Float32Array(STAR_COUNT * 3)
    const sizeArray = new Float32Array(STAR_COUNT)
    const brightArray = new Float32Array(STAR_COUNT)
    const phaseArray = new Float32Array(STAR_COUNT)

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

      // Tiered size & base HDR multiplier: 90% pinpricks, 8% medium, 2% hero
      const tierRoll = rand()
      let tierSize = 0.38 + rand() * 0.34
      let tierBright = 0.55 + rand() * 0.45
      if (tierRoll < 0.02) {
        tierSize = 1.35 + rand() * 0.65
        tierBright = 1.55 + rand() * 0.55
      } else if (tierRoll < 0.1) {
        tierSize = 0.8 + rand() * 0.45
        tierBright = 1.1 + rand() * 0.5
      }

      if (i < coreEnd) {
        // 1. Core (Lantern in Fog): soft radial falloff warm-white -> gold -> amber melting into disc
        const r = Math.pow(rand(), 1.45) * 2.95
        const theta = rand() * Math.PI * 2
        x = Math.cos(theta) * r
        y = Math.sin(theta) * r
        z = (rand() + rand() - 1) * 0.9 * Math.exp(-r * 0.42)

        const coreT = Math.min(1, r / 2.6)
        if (coreT < 0.34) {
          temp.copy(coreWhite).lerp(coreGold, coreT / 0.34)
        } else if (coreT < 0.78) {
          temp.copy(coreGold).lerp(coreAmber, (coreT - 0.34) / 0.44)
        } else {
          temp.copy(coreAmber).lerp(discCream, (coreT - 0.78) / 0.22)
        }

        // Controlled HDR (1.3-1.85 on medium/hero grains, softer outer taper) so grains stay distinct
        const radialSoft = Math.exp(-r * 0.28)
        const coreBoost =
          tierRoll < 0.1
            ? (1.3 + rand() * 0.5) * (0.72 + 0.28 * radialSoft)
            : (0.58 + (1 - coreT) * 0.62) * radialSoft
        baseBrightness = Math.min(1.85, Math.max(0.42, coreBoost))
        tierSize *= 0.88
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
        // Emerge gently out of the inner disc, tight through mid-inner arm, widening & fraying toward tips
        const innerSpread = (1 - Math.min(1, armProgress / 0.14)) * 0.38
        const scatterWidth = 0.24 + innerSpread + Math.pow(armProgress, 1.35) * 1.2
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
    }

    return {
      positions: posArray,
      colors: colArray,
      sizes: sizeArray,
      brightnesses: brightArray,
      phases: phaseArray,
    }
  }, [])

  const uniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uPixelRatio: { value: gl.getPixelRatio() },
      uFade: { value: 0 },
      uScaleAdjust: { value: 1 },
    }),
    [gl],
  )

  useEffect(() => {
    const geo = geoRef.current
    const mat = matRef.current
    return () => {
      geo?.dispose()
      mat?.dispose()
    }
  }, [])

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.1)
    const time = state.clock.elapsedTime
    const jt = journeyTimelineRef.current.time

    if (!warmedRef.current) {
      warmedRef.current = true
      if (rootRef.current) rootRef.current.visible = true
      if (matRef.current) matRef.current.uniforms.uFade.value = 0
      return
    }

    if (jt < 3.0) {
      if (rootRef.current) rootRef.current.visible = false
      return
    }

    if (rootRef.current) {
      rootRef.current.visible = true
      rootRef.current.position.copy(galaxyTargetRef.current)

      const aspect = state.size.width / Math.max(1, state.size.height)
      const baseScale = aspect < 1 ? 0.52 : 1.05
      const arrivalZoom =
        jt < 4.5 ? THREE.MathUtils.lerp(0.86, 1.0, (jt - 3.0) / 1.5) : 1.0
      rootRef.current.scale.setScalar(baseScale * arrivalZoom)

      if (matRef.current) {
        matRef.current.uniforms.uScaleAdjust.value = aspect < 1 ? 0.72 : 1.0
      }
    }

    fadeRef.current = Math.min(1, (jt - 3.0) / 0.45)

    if (spinRef.current) {
      spinRef.current.rotation.z += dt * 0.032
    }

    if (matRef.current) {
      matRef.current.uniforms.uTime.value = time
      matRef.current.uniforms.uPixelRatio.value = state.gl.getPixelRatio()
      matRef.current.uniforms.uFade.value = fadeRef.current
    }
  })

  return (
    <group
      ref={rootRef}
      name="hero-galaxy"
      visible={false}
      rotation={[1.05, 0.22, -0.28]}
    >
      <group ref={spinRef}>
        <points frustumCulled={false} renderOrder={5}>
          <bufferGeometry ref={geoRef}>
            <bufferAttribute
              attach="attributes-position"
              args={[positions, 3]}
            />
            <bufferAttribute
              attach="attributes-aColor"
              args={[colors, 3]}
            />
            <bufferAttribute
              attach="attributes-aSize"
              args={[sizes, 1]}
            />
            <bufferAttribute
              attach="attributes-aBrightness"
              args={[brightnesses, 1]}
            />
            <bufferAttribute
              attach="attributes-aPhase"
              args={[phases, 1]}
            />
          </bufferGeometry>
          <shaderMaterial
            ref={matRef}
            uniforms={uniforms}
            vertexShader={heroGalaxyVertexShader}
            fragmentShader={heroGalaxyFragmentShader}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            toneMapped={false}
          />
        </points>
      </group>
    </group>
  )
}
