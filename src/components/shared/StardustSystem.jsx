import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import {
  journeyTimelineRef,
  supernovaTimelineRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'
import { sampleTextPoints } from '../../utils/sampleTextPoints'

const PARTICLE_COUNT = 9000
const DETONATE_START = 0.85
const SETTLE_TIME = 2.6
const BURST_SPAN = SETTLE_TIME - DETONATE_START // 1.75s
const DRAG_LAMBDA = 2.45
const TEXT_COALESCE_DURATION = 1.25
const BASE_TEXT_WIDTH = 5.6

const REPULSION_RADIUS = 0.9
const REPULSION_RADIUS_SQ = REPULSION_RADIUS * REPULSION_RADIUS
const REPULSION_STRENGTH = 46

const SCRATCH_NDC = new THREE.Vector3()
const SCRATCH_DIR = new THREE.Vector3()
const SCRATCH_CURSOR_WORLD = new THREE.Vector3()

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
  attribute float aSize;
  attribute float aBrightness;
  attribute vec4 aSeed;

  varying vec3 vColor;
  varying float vBrightness;
  varying float vAlpha;
  varying float vPhase;
  varying float vTextProgress;

  void main() {
    vec3 pos = position;

    // Gentle continuous micro-drift in suspended cloud and formed stardust text
    if (uFloatBlend > 0.001) {
      float phase = aSeed.x + uTime * (0.28 + aSeed.y * 0.36);
      float driftAmp = mix(0.085, 0.012, uTextProgress);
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

    vColor = mix(aHotColor, aCoolColor, clamp(uCoolProgress, 0.0, 1.0));
    vBrightness = mix(1.0, aBrightness, uTextProgress);
    vAlpha = uOpacity * nearFade * mix(1.0, 0.85, uCoolProgress * (1.0 - uTextProgress));
    vPhase = aSeed.x + aSeed.y * 2.5;
    vTextProgress = uTextProgress;

    float sizeScale = mix(1.15, 0.85, uCoolProgress) * mix(1.0, 0.88, uTextProgress);
    float pointSize =
      aSize * 20.0 * uPixelRatio * uPointScale * sizeScale / max(depth, 0.45);
    gl_PointSize = clamp(pointSize, 1.25, 22.0);
    gl_Position = projectionMatrix * mvPosition;
  }
`

const stardustFragmentShader = /* glsl */ `
  uniform float uTime;

  varying vec3 vColor;
  varying float vBrightness;
  varying float vAlpha;
  varying float vPhase;
  varying float vTextProgress;

  void main() {
    if (vAlpha <= 0.002) discard;

    vec2 centered = gl_PointCoord - vec2(0.5);
    float dist = length(centered) * 2.0;
    if (dist > 1.0) discard;

    // Crisp pinpoint star core with soft outer radial falloff
    float core = exp(-dist * dist * 6.2);
    float halo = smoothstep(1.0, 0.12, dist) * 0.24;
    float radial = core + halo;

    // Continuous organic twinkle once formed into "JAY PATIL"
    float twinkleWave = 0.86 + 0.18 * sin(uTime * 2.4 + vPhase * 3.1);
    float twinkle = mix(1.0, twinkleWave, vTextProgress);

    // Output HDR color (> 1.3 base, 2.0-2.8 hero) so selective bloom (> 1.1) catches peaks cleanly
    vec3 hdrColor = vColor * vBrightness * twinkle;
    float alpha = clamp(radial * vAlpha, 0.0, 1.0);

    gl_FragColor = vec4(hdrColor, alpha);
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
  const lastTextScaleRef = useRef(-1)
  const textSettledRef = useRef(false)
  const dissolveInitializedRef = useRef(false)

  // Track pointer NDC for both mouse hover and touch drag without React state updates
  const pointerRef = useRef({ ndcX: 0, ndcY: 0, active: false })

  const textTargets = useMemo(
    () =>
      sampleTextPoints({
        text: 'JAY PATIL',
        count: PARTICLE_COUNT,
        targetWidth: BASE_TEXT_WIDTH,
        zRange: 0.15,
        seed: 150303,
      }),
    [],
  )

  const {
    positions,
    velocities,
    hotColors,
    coolColors,
    sizes,
    brightnesses,
    seeds,
  } = useMemo(() => {
    const rand = createSeededRandom(20261127)
    const posArray = new Float32Array(PARTICLE_COUNT * 3)
    const velArray = new Float32Array(PARTICLE_COUNT * 3)
    const hotArray = new Float32Array(PARTICLE_COUNT * 3)
    const coolArray = new Float32Array(PARTICLE_COUNT * 3)
    const sizeArray = new Float32Array(PARTICLE_COUNT)
    const brightnessArray = new Float32Array(PARTICLE_COUNT)
    const seedArray = new Float32Array(PARTICLE_COUNT * 4)

    const hotOrange = new THREE.Color('#ff5e1a').multiplyScalar(1.85)
    const whiteHot = new THREE.Color(2.25, 2.05, 1.75)
    const electricBlue = new THREE.Color('#38bdf8')
    const violet = new THREE.Color('#7c3aed')
    const starlightWhite = new THREE.Color('#eef4ff')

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

      // Tiered particle classification: ~12% hero stars, ~88% fine stardust
      const isHero = rand() < 0.12
      if (isHero) {
        sizeArray[i] = 1.45 + rand() * 0.75
        brightnessArray[i] = 2.0 + rand() * 0.8
        if (rand() < 0.58) {
          tempCool.copy(electricBlue)
        } else {
          tempCool.copy(starlightWhite)
        }
      } else {
        sizeArray[i] = 0.52 + rand() * 0.48
        brightnessArray[i] = 1.32 + rand() * 0.34
        const coolRoll = rand()
        if (coolRoll < 0.44) {
          tempCool.copy(electricBlue)
        } else if (coolRoll < 0.68) {
          tempCool.copy(violet)
        } else {
          tempCool.copy(starlightWhite)
        }
      }

      coolArray[i * 3] = tempCool.r
      coolArray[i * 3 + 1] = tempCool.g
      coolArray[i * 3 + 2] = tempCool.b

      seedArray[i * 4] = rand() * Math.PI * 2
      seedArray[i * 4 + 1] = 0.4 + rand() * 0.9
      seedArray[i * 4 + 2] = 0.6 + rand() * 1.1
      seedArray[i * 4 + 3] = rand()
    }

    return {
      positions: posArray,
      velocities: velArray,
      hotColors: hotArray,
      coolColors: coolArray,
      sizes: sizeArray,
      brightnesses: brightnessArray,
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
    const domElement = gl.domElement

    const updateNdcFromClient = (clientX, clientY) => {
      const rect = domElement.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return
      pointerRef.current.ndcX = ((clientX - rect.left) / rect.width) * 2 - 1
      pointerRef.current.ndcY = -((clientY - rect.top) / rect.height) * 2 + 1
    }

    const onPointerMove = (event) => {
      updateNdcFromClient(event.clientX, event.clientY)
      pointerRef.current.active = true
    }

    const onPointerDown = (event) => {
      updateNdcFromClient(event.clientX, event.clientY)
      pointerRef.current.active = true
    }

    const onPointerEnd = (event) => {
      if (event.pointerType !== 'mouse') {
        pointerRef.current.active = false
      }
    }

    const onPointerLeave = () => {
      pointerRef.current.active = false
    }

    window.addEventListener('pointermove', onPointerMove, { passive: true })
    window.addEventListener('pointerdown', onPointerDown, { passive: true })
    window.addEventListener('pointerup', onPointerEnd, { passive: true })
    window.addEventListener('pointercancel', onPointerEnd, { passive: true })
    document.addEventListener('pointerleave', onPointerLeave, { passive: true })
    window.addEventListener('blur', onPointerLeave)

    return () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('pointerup', onPointerEnd)
      window.removeEventListener('pointercancel', onPointerEnd)
      document.removeEventListener('pointerleave', onPointerLeave)
      window.removeEventListener('blur', onPointerLeave)
    }
  }, [gl])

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

    // Span ~70% of desktop viewport width and scale cleanly on mobile
    const fovRad = THREE.MathUtils.degToRad(state.camera.fov)
    const visibleHeight = 2 * Math.tan(fovRad * 0.5) * state.camera.position.z
    const aspect = state.size.width / Math.max(1, state.size.height)
    const liveViewportWidth = visibleHeight * aspect
    const widthRatio = aspect < 1 ? 0.78 : 0.7
    const targetWorldWidth = Math.min(liveViewportWidth * widthRatio, 6.4)
    const textScale = targetWorldWidth / BASE_TEXT_WIDTH

    matRef.current.uniforms.uPointScale.value = THREE.MathUtils.clamp(
      liveViewportWidth / 5.6,
      0.46,
      1.08,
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

      if (Math.abs(textScale - lastTextScaleRef.current) > 0.001) {
        lastTextScaleRef.current = textScale
        textSettledRef.current = false
      }

      // Project cursor onto z = 0 plane without allocations
      let cursorActive = pointerRef.current.active && t3 > 0.35
      let cursorX = 0
      let cursorY = 0
      if (cursorActive) {
        SCRATCH_NDC.set(
          pointerRef.current.ndcX,
          pointerRef.current.ndcY,
          0.5,
        ).unproject(state.camera)
        SCRATCH_DIR.copy(SCRATCH_NDC).sub(state.camera.position).normalize()
        const tPlane =
          Math.abs(SCRATCH_DIR.z) > 0.0001
            ? -state.camera.position.z / SCRATCH_DIR.z
            : 0
        SCRATCH_CURSOR_WORLD.copy(state.camera.position).addScaledVector(
          SCRATCH_DIR,
          tPlane,
        )
        cursorX = SCRATCH_CURSOR_WORLD.x
        cursorY = SCRATCH_CURSOR_WORLD.y

        // Only wake particle simulation when cursor is near the name bounding region
        if (
          Math.abs(cursorX) <= targetWorldWidth * 0.58 + REPULSION_RADIUS &&
          Math.abs(cursorY) <= 1.2 + REPULSION_RADIUS
        ) {
          textSettledRef.current = false
        } else {
          cursorActive = false
        }
      }

      if (textSettledRef.current) {
        return
      }

      const subSteps = Math.min(6, Math.max(1, Math.ceil(dt / 0.02)))
      const subDt = dt / subSteps
      const isInitialCoalesce = t3 < 1.5
      let maxDeltaSq = 0

      for (let i = 0; i < PARTICLE_COUNT; i++) {
        const i3 = i * 3
        const seedVal = seeds[i * 4 + 3]
        const stagger = seedVal * 0.18
        const localT = t3 - stagger

        if (localT <= 0) {
          positions[i3] += velocities[i3] * dt
          positions[i3 + 1] += velocities[i3 + 1] * dt
          positions[i3 + 2] += velocities[i3 + 2] * dt
          maxDeltaSq = 1
          continue
        }

        // Smooth radial repulsion impulse near cursor on z = 0 plane
        if (cursorActive) {
          const dxC = positions[i3] - cursorX
          const dyC = positions[i3 + 1] - cursorY
          const dSqC = dxC * dxC + dyC * dyC
          if (dSqC < REPULSION_RADIUS_SQ) {
            const distC = Math.sqrt(Math.max(dSqC, 0.0001))
            const falloff = 1 - distC / REPULSION_RADIUS
            const impulse = falloff * falloff * REPULSION_STRENGTH * dt
            const invDist = 1 / distC
            velocities[i3] += dxC * invDist * impulse
            velocities[i3 + 1] += dyC * invDist * impulse
            velocities[i3 + 2] += (seedVal - 0.5) * 0.65 * impulse
          }
        }

        const ramp = Math.min(1, localT / 0.15)
        const baseStiffness = isInitialCoalesce
          ? 95 + seedVal * 35
          : 44 + seedVal * 18
        const stiffness = baseStiffness * ramp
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

        const dx = tx - positions[i3]
        const dy = ty - positions[i3 + 1]
        const dz = tz - positions[i3 + 2]
        const dSq = dx * dx + dy * dy + dz * dz
        if (dSq > maxDeltaSq) maxDeltaSq = dSq
      }
      posAttrRef.current.needsUpdate = true

      if (
        !cursorActive &&
        t3 >= TEXT_COALESCE_DURATION &&
        maxDeltaSq < 0.000004
      ) {
        textSettledRef.current = true
      }
      return
    }

    if (currentAct === 4) {
      const jt = journeyTimelineRef.current.time

      // Release "JAY PATIL" particles with +Z velocity & radial spread on departure
      if (!dissolveInitializedRef.current) {
        dissolveInitializedRef.current = true
        textSettledRef.current = false
        for (let i = 0; i < PARTICLE_COUNT; i++) {
          const i3 = i * 3
          const seedVal = seeds[i * 4 + 3]
          const phase = seeds[i * 4]
          const radialSpread = 0.55 + seedVal * 1.35
          velocities[i3] = positions[i3] * radialSpread + Math.cos(phase) * 0.45
          velocities[i3 + 1] =
            positions[i3 + 1] * radialSpread + Math.sin(phase) * 0.45
          velocities[i3 + 2] = 5.5 + seedVal * 9.5
        }
      }

      if (jt > 1.35) {
        pointsRef.current.visible = false
        matRef.current.uniforms.uOpacity.value = 0
        return
      }

      const fade = jt < 0.7 ? 1 : Math.max(0, 1 - (jt - 0.7) / 0.6)
      matRef.current.uniforms.uCoolProgress.value = 1
      matRef.current.uniforms.uFloatBlend.value = Math.max(0, 1 - jt * 2.4)
      matRef.current.uniforms.uTextProgress.value = Math.max(0, 1 - jt * 1.6)
      matRef.current.uniforms.uOpacity.value = fade

      for (let i = 0; i < PARTICLE_COUNT; i++) {
        const i3 = i * 3
        const seedVal = seeds[i * 4 + 3]

        // Accelerate particles toward & past camera (+Z)
        velocities[i3 + 2] += (10 + seedVal * 16) * dt
        positions[i3] += velocities[i3] * dt
        positions[i3 + 1] += velocities[i3 + 1] * dt
        positions[i3 + 2] += velocities[i3 + 2] * dt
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
          attach="attributes-aSize"
          args={[sizes, 1]}
        />
        <bufferAttribute
          attach="attributes-aBrightness"
          args={[brightnesses, 1]}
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
