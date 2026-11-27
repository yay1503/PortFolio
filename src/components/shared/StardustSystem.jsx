import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import {
  supernovaTimelineRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'

const PARTICLE_COUNT = 4500
const DETONATE_START = 0.85
const SETTLE_TIME = 2.6
const BURST_SPAN = SETTLE_TIME - DETONATE_START // 1.75s
const DRAG_LAMBDA = 2.45

function createSeededRandom(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const stardustVertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uCoolProgress;
  uniform float uFloatBlend;
  uniform float uOpacity;

  attribute vec3 aHotColor;
  attribute vec3 aCoolColor;
  attribute vec4 aSeed;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec3 pos = position;

    // Gentle 3D floating motion once embers decelerate into Act 3
    if (uFloatBlend > 0.001) {
      float phase = aSeed.x + uTime * (0.22 + aSeed.y * 0.25);
      vec3 drift = vec3(
        sin(phase) * 0.09,
        cos(phase * 0.87 + aSeed.w * 6.28318) * 0.08,
        sin(phase * 0.71 + aSeed.x) * 0.09
      );
      pos += drift * uFloatBlend;
    }

    vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
    float depth = -mvPosition.z;

    // Softly fade particles right at or behind the camera lens
    float nearFade = smoothstep(0.2, 1.35, depth);

    vColor = mix(aHotColor, aCoolColor, clamp(uCoolProgress, 0.0, 1.0));
    float emberFade = mix(1.0, 0.78, uCoolProgress);
    vAlpha = uOpacity * nearFade * emberFade * (0.65 + aSeed.w * 0.35);

    float sizeScale = mix(1.25, 0.88, uCoolProgress);
    float pointSize = aSeed.z * 26.0 * uPixelRatio * sizeScale / max(depth, 0.45);
    gl_PointSize = clamp(pointSize, 1.4, 24.0);
    gl_Position = projectionMatrix * mvPosition;
  }
`

const stardustFragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    if (vAlpha <= 0.002) discard;

    vec2 centered = gl_PointCoord - vec2(0.5);
    float dist = length(centered) * 2.0;
    if (dist > 1.0) discard;

    float core = exp(-dist * dist * 5.2);
    float halo = smoothstep(1.0, 0.15, dist) * 0.35;
    float radial = core + halo;

    float alpha = radial * vAlpha;
    gl_FragColor = vec4(vColor * alpha, alpha);
  }
`

export default function StardustSystem() {
  const gl = useThree((state) => state.gl)

  const pointsRef = useRef(null)
  const geoRef = useRef(null)
  const posAttrRef = useRef(null)
  const matRef = useRef(null)

  const initialActRef = useRef(usePortfolioStore.getState().act)
  const launchedRef = useRef(initialActRef.current === 3)
  const settledRef = useRef(initialActRef.current === 3)
  const simElapsedRef = useRef(initialActRef.current === 3 ? BURST_SPAN : 0)

  const { positions, velocities, hotColors, coolColors, seeds } = useMemo(() => {
    const rand = createSeededRandom(20261127)
    const posArray = new Float32Array(PARTICLE_COUNT * 3)
    const velArray = new Float32Array(PARTICLE_COUNT * 3)
    const hotArray = new Float32Array(PARTICLE_COUNT * 3)
    const coolArray = new Float32Array(PARTICLE_COUNT * 3)
    const seedArray = new Float32Array(PARTICLE_COUNT * 4)

    const hotOrange = new THREE.Color('#ff5e1a').multiplyScalar(1.9)
    const whiteHot = new THREE.Color(2.35, 2.15, 1.85)
    const electricBlue = new THREE.Color('#38bdf8').multiplyScalar(1.18)
    const violet = new THREE.Color('#7c3aed').multiplyScalar(1.12)
    const starlightWhite = new THREE.Color('#e2ecff').multiplyScalar(1.05)

    const tempHot = new THREE.Color()
    const tempCool = new THREE.Color()
    const startAsField = initialActRef.current === 3

    for (let i = 0; i < PARTICLE_COUNT; i++) {
      // Uniform spherical direction
      const u = rand() * 2 - 1
      const theta = rand() * Math.PI * 2
      const sinPhi = Math.sqrt(Math.max(0, 1 - u * u))
      const dx = sinPhi * Math.cos(theta)
      const dy = sinPhi * Math.sin(theta) * 0.78
      const dz = u

      // Varied burst speeds: dense midrange cloud + fast embers flying past camera (z > 6)
      const speedRoll = rand()
      const speed =
        speedRoll < 0.72
          ? 2.8 + Math.pow(rand(), 1.1) * 10.5
          : 13.5 + rand() * 11.5

      const vx = dx * speed
      const vy = dy * speed
      const vz = dz * speed

      velArray[i * 3] = vx
      velArray[i * 3 + 1] = vy
      velArray[i * 3 + 2] = vz

      if (startAsField) {
        // Direct Skip-Intro landing state: settled spherical dispersion
        const settledDistFactor =
          (1 - Math.exp(-DRAG_LAMBDA * BURST_SPAN)) / DRAG_LAMBDA
        posArray[i * 3] = vx * settledDistFactor
        posArray[i * 3 + 1] = vy * settledDistFactor
        posArray[i * 3 + 2] = vz * settledDistFactor
      } else {
        posArray[i * 3] = 0
        posArray[i * 3 + 1] = 0
        posArray[i * 3 + 2] = 0
      }

      // Hot detonation palette: hot orange (#ff5e1a) & white-hot embers
      const hotMix = rand()
      tempHot.copy(hotOrange).lerp(whiteHot, hotMix * 0.75)
      hotArray[i * 3] = tempHot.r
      hotArray[i * 3 + 1] = tempHot.g
      hotArray[i * 3 + 2] = tempHot.b

      // Cooled cosmic palette: electric blue (#38bdf8), violet (#7c3aed), starlight white
      const coolRoll = rand()
      if (coolRoll < 0.44) {
        tempCool.copy(electricBlue)
      } else if (coolRoll < 0.74) {
        tempCool.copy(violet)
      } else {
        tempCool.copy(starlightWhite)
      }
      const shade = 0.78 + rand() * 0.36
      coolArray[i * 3] = tempCool.r * shade
      coolArray[i * 3 + 1] = tempCool.g * shade
      coolArray[i * 3 + 2] = tempCool.b * shade

      seedArray[i * 4] = rand() * Math.PI * 2
      seedArray[i * 4 + 1] = 0.4 + rand() * 0.9
      seedArray[i * 4 + 2] = 0.6 + rand() * 1.15
      seedArray[i * 4 + 3] = rand()
    }

    return {
      positions: posArray,
      velocities: velArray,
      hotColors: hotArray,
      coolColors: coolArray,
      seeds: seedArray,
    }
  }, [])

  const uniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uPixelRatio: { value: gl.getPixelRatio() },
      uCoolProgress: { value: initialActRef.current === 3 ? 1 : 0 },
      uFloatBlend: { value: initialActRef.current === 3 ? 1 : 0 },
      uOpacity: { value: initialActRef.current === 3 ? 1 : 0 },
    }),
    [gl],
  )

  useEffect(() => {
    if (posAttrRef.current) {
      posAttrRef.current.setUsage(THREE.DynamicDrawUsage)
    }

    const geo = geoRef.current
    const mat = matRef.current
    return () => {
      geo?.dispose()
      mat?.dispose()
    }
  }, [])

  useFrame((state, delta) => {
    if (!pointsRef.current || !matRef.current || !posAttrRef.current) return

    const dt = Math.min(delta, 0.12)
    const storeState = usePortfolioStore.getState()
    const currentAct = storeState.act
    const timelineElapsed = supernovaTimelineRef.current.elapsed

    matRef.current.uniforms.uTime.value = state.clock.elapsedTime
    matRef.current.uniforms.uPixelRatio.value = state.gl.getPixelRatio()

    if (currentAct === 2 && timelineElapsed < DETONATE_START) {
      pointsRef.current.visible = false
      matRef.current.uniforms.uOpacity.value = 0
      return
    }

    pointsRef.current.visible = true
    matRef.current.uniforms.uOpacity.value = 1

    if (!launchedRef.current) {
      launchedRef.current = true
      simElapsedRef.current = 0
    }

    if (!settledRef.current) {
      simElapsedRef.current += dt
      const sinceDetonate = simElapsedRef.current
      const dragFactor = Math.exp(-DRAG_LAMBDA * dt)

      for (let i = 0; i < PARTICLE_COUNT; i++) {
        const i3 = i * 3
        positions[i3] += velocities[i3] * dt
        positions[i3 + 1] += velocities[i3 + 1] * dt
        positions[i3 + 2] += velocities[i3 + 2] * dt

        velocities[i3] *= dragFactor
        velocities[i3 + 1] *= dragFactor
        velocities[i3 + 2] *= dragFactor
      }
      posAttrRef.current.needsUpdate = true

      const progress = Math.min(1, sinceDetonate / BURST_SPAN)
      const coolEased = 1 - Math.pow(1 - progress, 1.8)
      matRef.current.uniforms.uCoolProgress.value = coolEased
      matRef.current.uniforms.uFloatBlend.value = THREE.MathUtils.smoothstep(
        progress,
        0.55,
        1.0,
      )

      if (timelineElapsed >= SETTLE_TIME || sinceDetonate >= BURST_SPAN) {
        settledRef.current = true
        matRef.current.uniforms.uCoolProgress.value = 1
        matRef.current.uniforms.uFloatBlend.value = 1

        if (currentAct === 2) {
          supernovaTimelineRef.current.phase = 'embers'
          storeState.setSupernovaPhase('embers')
          storeState.setAct(3)
        }
      }
    }
  })

  return (
    <points
      ref={pointsRef}
      visible={initialActRef.current === 3}
      frustumCulled={false}
      renderOrder={5}
    >
      <bufferGeometry ref={geoRef}>
        <bufferAttribute
          ref={posAttrRef}
          attach="attributes-position"
          args={[positions, 3]}
        />
        <bufferAttribute
          attach="attributes-aHotColor"
          args={[hotColors, 3]}
        />
        <bufferAttribute
          attach="attributes-aCoolColor"
          args={[coolColors, 3]}
        />
        <bufferAttribute
          attach="attributes-aSeed"
          args={[seeds, 4]}
        />
      </bufferGeometry>
      <shaderMaterial
        ref={matRef}
        uniforms={uniforms}
        vertexShader={stardustVertexShader}
        fragmentShader={stardustFragmentShader}
        transparent
        depthWrite={false}
        blending={THREE.AdditiveBlending}
        toneMapped={false}
      />
    </points>
  )
}
