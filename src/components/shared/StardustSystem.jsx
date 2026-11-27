import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import {
  supernovaTimelineRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'
import { sampleTextPoints } from '../../utils/sampleTextPoints'

const PARTICLE_COUNT = 4500
const DETONATE_START = 0.85
const SETTLE_TIME = 2.6
const BURST_SPAN = SETTLE_TIME - DETONATE_START // 1.75s
const DRAG_LAMBDA = 2.45
const TEXT_COALESCE_DURATION = 1.25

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
  uniform float uTextProgress;
  uniform float uPointScale;
  uniform float uOpacity;

  attribute vec3 aHotColor;
  attribute vec3 aCoolColor;
  attribute vec4 aSeed;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec3 pos = position;

    // Wide organic drift during suspended ember cloud, tightening to subtle shimmer on formed text
    if (uFloatBlend > 0.001) {
      float phase = aSeed.x + uTime * (0.28 + aSeed.y * 0.35);
      float driftAmp = mix(0.085, 0.014, uTextProgress);
      vec3 drift = vec3(
        sin(phase) * driftAmp,
        cos(phase * 0.87 + aSeed.w * 6.28318) * driftAmp * 0.9,
        sin(phase * 0.71 + aSeed.x) * driftAmp
      );
      pos += drift * uFloatBlend;
    }

    vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
    float depth = -mvPosition.z;

    // Softly fade particles right at or behind the camera lens
    float nearFade = smoothstep(0.2, 1.35, depth);

    // Subtle brightness twinkle once formed into stardust text
    float twinkle = 0.84 + 0.26 * sin(uTime * (2.0 + aSeed.y * 2.2) + aSeed.x * 3.0);
    float shimmer = mix(1.0, twinkle, uTextProgress);

    vec3 baseCol = mix(aHotColor, aCoolColor, clamp(uCoolProgress, 0.0, 1.0));
    vColor = baseCol * mix(1.0, 1.52, uTextProgress);
    float emberFade = mix(1.0, 0.78, uCoolProgress) * mix(1.0, 0.98, uTextProgress);
    vAlpha = uOpacity * nearFade * emberFade * shimmer * (0.7 + aSeed.w * 0.3);

    float sizeScale = mix(1.25, 0.85, uCoolProgress) * mix(1.0, 0.72, uTextProgress);
    float pointSize =
      aSeed.z * 24.0 * uPixelRatio * uPointScale * sizeScale / max(depth, 0.45);
    gl_PointSize = clamp(pointSize, 1.35, 22.0);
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
    float halo = smoothstep(1.0, 0.15, dist) * 0.32;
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
  const burstSettledRef = useRef(initialActRef.current === 3)
  const simElapsedRef = useRef(initialActRef.current === 3 ? BURST_SPAN : 0)
  const act3ElapsedRef = useRef(0)

  const textTargets = useMemo(
    () =>
      sampleTextPoints({
        text: 'JAY PATIL',
        count: PARTICLE_COUNT,
        targetWidth: 5.0,
        zRange: 0.15,
        seed: 150303,
      }),
    [],
  )

  const { positions, velocities, hotColors, coolColors, seeds } = useMemo(() => {
    const rand = createSeededRandom(20261127)
    const posArray = new Float32Array(PARTICLE_COUNT * 3)
    const velArray = new Float32Array(PARTICLE_COUNT * 3)
    const hotArray = new Float32Array(PARTICLE_COUNT * 3)
    const coolArray = new Float32Array(PARTICLE_COUNT * 3)
    const seedArray = new Float32Array(PARTICLE_COUNT * 4)

    const hotOrange = new THREE.Color('#ff5e1a').multiplyScalar(1.9)
    const whiteHot = new THREE.Color(2.35, 2.15, 1.85)
    const electricBlue = new THREE.Color('#38bdf8').multiplyScalar(1.12)
    const violet = new THREE.Color('#7c3aed').multiplyScalar(1.08)
    const starlightWhite = new THREE.Color('#e2ecff').multiplyScalar(1.05)

    const tempHot = new THREE.Color()
    const tempCool = new THREE.Color()
    const startInAct3 = initialActRef.current === 3

    for (let i = 0; i < PARTICLE_COUNT; i++) {
      // Uniform spherical direction
      const u = rand() * 2 - 1
      const theta = rand() * Math.PI * 2
      const sinPhi = Math.sqrt(Math.max(0, 1 - u * u))
      const dx = sinPhi * Math.cos(theta)
      const dy = sinPhi * Math.sin(theta) * 0.78
      const dz = u

      const speedRoll = rand()
      const speed =
        speedRoll < 0.72
          ? 2.8 + Math.pow(rand(), 1.1) * 10.5
          : 13.5 + rand() * 11.5

      const vx = dx * speed
      const vy = dy * speed
      const vz = dz * speed

      if (startInAct3) {
        // Skip-Intro entry: start dispersed in gentle 3D drift ready to coalesce
        const spread = 1.4 + rand() * 3.8
        posArray[i * 3] = dx * spread * 1.15
        posArray[i * 3 + 1] = dy * spread * 0.85
        posArray[i * 3 + 2] = dz * spread * 0.75
        velArray[i * 3] = dx * 0.12
        velArray[i * 3 + 1] = dy * 0.12
        velArray[i * 3 + 2] = dz * 0.12
      } else {
        posArray[i * 3] = 0
        posArray[i * 3 + 1] = 0
        posArray[i * 3 + 2] = 0
        velArray[i * 3] = vx
        velArray[i * 3 + 1] = vy
        velArray[i * 3 + 2] = vz
      }

      // Hot detonation palette: hot orange (#ff5e1a) & white-hot embers
      const hotMix = rand()
      tempHot.copy(hotOrange).lerp(whiteHot, hotMix * 0.75)
      hotArray[i * 3] = tempHot.r
      hotArray[i * 3 + 1] = tempHot.g
      hotArray[i * 3 + 2] = tempHot.b

      // Cooled cosmic palette: electric blue (#38bdf8), violet (#7c3aed), starlight white
      const coolRoll = rand()
      if (coolRoll < 0.42) {
        tempCool.copy(electricBlue)
      } else if (coolRoll < 0.68) {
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
      uTextProgress: { value: 0 },
      uPointScale: { value: 1 },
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

    // Fit "JAY PATIL" cleanly inside both desktop and mobile frustums
    const fovRad = THREE.MathUtils.degToRad(state.camera.fov)
    const visibleHeight = 2 * Math.tan(fovRad * 0.5) * state.camera.position.z
    const aspect = state.size.width / Math.max(1, state.size.height)
    const liveViewportWidth = visibleHeight * aspect
    const widthRatio = aspect < 1 ? 0.72 : 0.78
    const targetWorldWidth = Math.min(liveViewportWidth * widthRatio, 5.2)
    const textScale = targetWorldWidth / 5.0
    matRef.current.uniforms.uPointScale.value = THREE.MathUtils.clamp(
      liveViewportWidth / 4.6,
      0.5,
      1.05,
    )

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

    if (currentAct === 2 && !burstSettledRef.current) {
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
      matRef.current.uniforms.uTextProgress.value = 0

      if (timelineElapsed >= SETTLE_TIME || sinceDetonate >= BURST_SPAN) {
        burstSettledRef.current = true
        matRef.current.uniforms.uCoolProgress.value = 1
        matRef.current.uniforms.uFloatBlend.value = 1

        supernovaTimelineRef.current.phase = 'embers'
        storeState.setSupernovaPhase('embers')
        storeState.setAct(3)
      }
      return
    }

    if (currentAct === 3) {
      act3ElapsedRef.current += dt
      const t3 = act3ElapsedRef.current
      const textProgress = Math.min(1, t3 / TEXT_COALESCE_DURATION)

      matRef.current.uniforms.uCoolProgress.value = 1
      matRef.current.uniforms.uFloatBlend.value = 1
      matRef.current.uniforms.uTextProgress.value = THREE.MathUtils.smoothstep(
        textProgress,
        0.15,
        1.0,
      )

      // Organic critically-damped spring pull toward staggered "JAY PATIL" targets
      const subSteps = Math.min(8, Math.max(1, Math.ceil(dt / 0.018)))
      const subDt = dt / subSteps

      for (let i = 0; i < PARTICLE_COUNT; i++) {
        const i3 = i * 3
        const seedVal = seeds[i * 4 + 3]
        const stagger = seedVal * 0.18
        const localT = t3 - stagger

        if (localT <= 0) {
          positions[i3] += velocities[i3] * dt
          positions[i3 + 1] += velocities[i3 + 1] * dt
          positions[i3 + 2] += velocities[i3 + 2] * dt
          continue
        }

        const ramp = Math.min(1, localT / 0.15)
        const stiffness = (95 + seedVal * 35) * ramp
        const damping = 2 * Math.sqrt(stiffness)

        const tx = textTargets[i3] * textScale
        const ty = textTargets[i3 + 1] * textScale
        const tz = textTargets[i3 + 2]

        for (let s = 0; s < subSteps; s++) {
          const ax = (tx - positions[i3]) * stiffness - velocities[i3] * damping
          const ay =
            (ty - positions[i3 + 1]) * stiffness - velocities[i3 + 1] * damping
          const az =
            (tz - positions[i3 + 2]) * stiffness - velocities[i3 + 2] * damping

          velocities[i3] += ax * subDt
          velocities[i3 + 1] += ay * subDt
          velocities[i3 + 2] += az * subDt

          positions[i3] += velocities[i3] * subDt
          positions[i3 + 1] += velocities[i3 + 1] * subDt
          positions[i3 + 2] += velocities[i3 + 2] * subDt
        }
      }
      posAttrRef.current.needsUpdate = true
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
