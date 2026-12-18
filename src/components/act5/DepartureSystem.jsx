import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { STOP_BY_ID } from '../../config/flightStops'
import {
  blackHoleUniformsRef,
  departureProgressRef,
  homeGalaxyScreenRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'
import {
  getPrefersReducedMotion,
} from '../../utils/reducedMotion'
import {
  buildDepartureWarpedLut,
  createDepartureCurve,
  DEPARTURE_ENTRY_START,
  DEPARTURE_PHASE4_START,
  DEPARTURE_PHASE5_END,
  DEPARTURE_PHASE5_START,
  DEPARTURE_PROBE_SCALE,
  DEPARTURE_WAKE_START,
  getDepartureSpeedMultiplier,
  HOME_GALAXY_POS,
  PHASE8_RECEDE_DIR,
  sampleDepartureProbePose,
  smoothstep,
} from './departurePath'
import ProbeJP01, { createDefaultProbeState } from './ProbeJP01'

const TRAIL_SAMPLES = 360

const SCRATCH_POS = new THREE.Vector3()
const SCRATCH_TAN = new THREE.Vector3()
const SCRATCH_QUAT = new THREE.Quaternion()
const SCRATCH_PROJ = new THREE.Vector3()
const SCRATCH_FORWARD = new THREE.Vector3()

const trailVertexShader = /* glsl */ `
  attribute float aPathU;
  attribute float aSide;

  varying float vPathU;
  varying float vSide;

  void main() {
    vPathU = aPathU;
    vSide = aSide;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const trailFragmentShader = /* glsl */ `
  uniform float uHeadU;
  uniform float uTrailSpan;
  uniform float uIgnitionBoost;
  uniform float uOpacity;

  varying float vPathU;
  varying float vSide;

  void main() {
    if (uOpacity <= 0.002) discard;

    float deltaBehind = uHeadU - vPathU;
    if (deltaBehind < 0.0 || deltaBehind > uTrailSpan) discard;

    float ageNorm = clamp(deltaBehind / max(uTrailSpan, 0.0001), 0.0, 1.0);
    float crossDist = abs(vSide);

    float core = exp(-crossDist * crossDist * 26.0);
    float halo = exp(-crossDist * crossDist * 4.5) * 0.45;
    float headFade = smoothstep(0.0, 0.015, deltaBehind);
    float tailFade = pow(max(0.0001, 1.0 - ageNorm), mix(1.45, 2.1, 1.0 - uIgnitionBoost));

    vec3 coastCol = mix(vec3(0.45, 0.68, 1.0), vec3(1.0, 0.72, 0.30), 1.0 - ageNorm * 0.6);
    vec3 burnCore = mix(vec3(0.76, 0.90, 1.0), vec3(1.0, 0.98, 0.94), exp(-ageNorm * 4.5));
    vec3 burnTail = mix(vec3(1.0, 0.68, 0.28), vec3(0.48, 0.38, 1.0), smoothstep(0.25, 0.9, ageNorm));
    vec3 burnCol = mix(burnTail, burnCore, clamp(core * 0.8 + (1.0 - ageNorm) * 0.45, 0.0, 1.0));

    vec3 col = mix(coastCol, burnCol, uIgnitionBoost);
    float intensity = mix(0.65, 1.95, uIgnitionBoost);
    float alpha = clamp((core + halo) * headFade * tailFade * uOpacity * mix(0.52, 0.96, uIgnitionBoost), 0.0, 1.0);

    gl_FragColor = vec4(col * intensity, alpha);
  }
`

const galaxySmudgeVertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const galaxySmudgeFragmentShader = /* glsl */ `
  uniform float uOpacity;
  varying vec2 vUv;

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
    if (uOpacity <= 0.002) discard;

    // Slight elliptical inclination for faint distant spiral smudge
    vec2 centered = (vUv - 0.5) * 2.0;
    vec2 p = vec2(centered.x * 0.85, centered.y * 1.65);
    float r = length(p);
    if (r >= 1.0) discard;

    float ang = atan(p.y, p.x);
    float logR = log(max(r, 0.025));
    float spiralPhase = sin(ang * 2.0 - logR * 4.8 + 0.6);
    float armMask = pow(clamp(spiralPhase * 0.5 + 0.5, 0.0, 1.0), 2.2);

    float n = noise2D(p * 6.5 + vec2(1.7, 3.1)) * 0.55 + noise2D(p * 13.0) * 0.45;
    float radialEnv = exp(-r * r * 5.2) * (1.0 - smoothstep(0.65, 1.0, r));
    float coreGlow = exp(-r * r * 36.0);

    vec3 coreCol = vec3(1.0, 0.90, 0.72);
    vec3 armCol = mix(vec3(0.45, 0.68, 0.98), vec3(0.65, 0.52, 0.95), r);
    vec3 col = mix(armCol * (0.35 + 0.75 * armMask) * (0.7 + 0.5 * n), coreCol, clamp(coreGlow * 1.4, 0.0, 1.0));

    float alpha = clamp((coreGlow * 0.75 + radialEnv * (0.18 + 0.45 * armMask)) * uOpacity, 0.0, 1.0);
    if (alpha <= 0.004) discard;

    gl_FragColor = vec4(col * 0.78, alpha);
  }
`

const pinpointFragmentShader = /* glsl */ `
  uniform float uIntensity;
  varying vec2 vUv;

  void main() {
    if (uIntensity <= 0.004) discard;
    vec2 p = (vUv - 0.5) * 2.0;
    float d = length(p);
    if (d >= 1.0) discard;

    float core = exp(-d * d * 18.0);
    float halo = exp(-d * d * 4.2) * 0.55;
    vec3 col = mix(vec3(0.56, 0.78, 1.0), vec3(1.0, 0.99, 0.97), core);
    float alpha = clamp((core + halo) * uIntensity, 0.0, 1.0);
    gl_FragColor = vec4(col * (1.75 + uIntensity * 1.4), alpha);
  }
`

const lightShaftFragmentShader = /* glsl */ `
  uniform float uOpacity;
  varying vec2 vUv;

  void main() {
    if (uOpacity <= 0.002) discard;

    vec2 p = (vUv - 0.5) * 2.0;
    // Soft diagonal Voyager lens scatter beam (top-left toward bottom-right)
    float diag = (p.x * 0.62 + p.y * 0.78 - 0.06);
    float along = (p.x * 0.78 - p.y * 0.62);

    float beamCore = exp(-diag * diag * 16.0);
    float beamHalo = exp(-diag * diag * 3.8) * 0.42;
    float endFade = exp(-along * along * 0.85) * (1.0 - smoothstep(0.75, 1.0, length(p)));

    float alpha = clamp((beamCore * 0.65 + beamHalo) * endFade * uOpacity, 0.0, 1.0);
    vec3 col = mix(vec3(0.72, 0.82, 0.98), vec3(1.0, 0.90, 0.68), beamCore);

    gl_FragColor = vec4(col * 0.85, alpha);
  }
`

export default function DepartureSystem() {
  const size = useThree((state) => state.size)
  const probeGroupRef = useRef(null)
  const dishRef = useRef(null)
  const scienceBoomRef = useRef(null)
  const probeStateRef = useRef(createDefaultProbeState())
  const trailMatRef = useRef(null)
  const trailMeshRef = useRef(null)
  const galaxyMeshRef = useRef(null)
  const galaxyMatRef = useRef(null)
  const shaftMeshRef = useRef(null)
  const shaftMatRef = useRef(null)
  const pinpointMeshRef = useRef(null)
  const pinpointMatRef = useRef(null)
  const vanishTrailMeshRef = useRef(null)
  const vanishTrailMatRef = useRef(null)
  const prevDepRef = useRef(0)

  const blackHolePos = STOP_BY_ID.contact.sectionPos

  const departureCurve = useMemo(() => createDepartureCurve(), [])
  const warpedLut = useMemo(() => buildDepartureWarpedLut(512), [])

  // Pre-build thin ribbon geometry along the full extended departureCurve (never emitted particles)
  const trailGeometry = useMemo(() => {
    const vertCount = (TRAIL_SAMPLES + 1) * 2
    const positions = new Float32Array(vertCount * 3)
    const pathUs = new Float32Array(vertCount)
    const sides = new Float32Array(vertCount)
    const indices = []

    const camPos = STOP_BY_ID.contact.cameraPos
    const pt = new THREE.Vector3()
    const tan = new THREE.Vector3()
    const toCam = new THREE.Vector3()
    const sideDir = new THREE.Vector3()
    const halfWidth = 0.036

    for (let i = 0; i <= TRAIL_SAMPLES; i++) {
      const u = i / TRAIL_SAMPLES
      departureCurve.getPointAt(u, pt)
      departureCurve.getTangentAt(u, tan)
      toCam.subVectors(camPos, pt).normalize()
      sideDir.crossVectors(tan, toCam)
      if (sideDir.lengthSq() < 1e-6) {
        sideDir.set(0, 1, 0)
      } else {
        sideDir.normalize()
      }

      const v0 = i * 2
      const v1 = v0 + 1

      positions[v0 * 3] = pt.x - sideDir.x * halfWidth
      positions[v0 * 3 + 1] = pt.y - sideDir.y * halfWidth
      positions[v0 * 3 + 2] = pt.z - sideDir.z * halfWidth

      positions[v1 * 3] = pt.x + sideDir.x * halfWidth
      positions[v1 * 3 + 1] = pt.y + sideDir.y * halfWidth
      positions[v1 * 3 + 2] = pt.z + sideDir.z * halfWidth

      pathUs[v0] = u
      pathUs[v1] = u
      sides[v0] = -1
      sides[v1] = 1

      if (i < TRAIL_SAMPLES) {
        indices.push(v0, v0 + 2, v1)
        indices.push(v1, v0 + 2, v1 + 2)
      }
    }

    const geom = new THREE.BufferGeometry()
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    geom.setAttribute('aPathU', new THREE.BufferAttribute(pathUs, 1))
    geom.setAttribute('aSide', new THREE.BufferAttribute(sides, 1))
    geom.setIndex(indices)
    geom.computeBoundingSphere()
    return geom
  }, [departureCurve])

  const trailUniforms = useMemo(
    () => ({
      uHeadU: { value: 0 },
      uTrailSpan: { value: 0.25 },
      uIgnitionBoost: { value: 0 },
      uOpacity: { value: 0 },
    }),
    [],
  )

  const galaxyUniforms = useMemo(
    () => ({
      uOpacity: { value: 0 },
    }),
    [],
  )

  const shaftUniforms = useMemo(
    () => ({
      uOpacity: { value: 0 },
    }),
    [],
  )

  const pinpointUniforms = useMemo(
    () => ({
      uIntensity: { value: 0 },
    }),
    [],
  )

  const vanishTrailGeo = useMemo(() => {
    const geom = new THREE.BufferGeometry()
    const pos = new Float32Array(6)
    geom.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    return geom
  }, [])

  useEffect(() => {
    return () => {
      trailGeometry.dispose()
      vanishTrailGeo.dispose()
      trailMatRef.current?.dispose()
      galaxyMatRef.current?.dispose()
      shaftMatRef.current?.dispose()
      pinpointMatRef.current?.dispose()
      vanishTrailMatRef.current?.dispose()
      blackHoleUniformsRef.current.spinSpeed = 1.0
      homeGalaxyScreenRef.current.visible = false
    }
  }, [trailGeometry, vanishTrailGeo])

  useFrame((state) => {
    const act = usePortfolioStore.getState().act
    const reduced = getPrefersReducedMotion()
    const dep = act === 5 && !reduced ? departureProgressRef.current : 0
    const prevDep = prevDepRef.current
    prevDepRef.current = dep

    // Wake (0.09 -> 0.15): Black Hole disc spin speeds up +10% cleanly & reversibly (zero jump at 0.00..0.09)
    const wakeT = smoothstep(DEPARTURE_WAKE_START, DEPARTURE_ENTRY_START, dep)
    blackHoleUniformsRef.current.spinSpeed = 1.0 + 0.10 * wakeT

    const isProbeVisible = !reduced && dep >= DEPARTURE_ENTRY_START - 0.004 && dep < 0.882
    if (probeGroupRef.current) {
      probeGroupRef.current.visible = isProbeVisible
    }

    const isLookBack = dep >= DEPARTURE_PHASE5_START && dep < DEPARTURE_PHASE5_END
    if (trailMeshRef.current) {
      trailMeshRef.current.visible = dep > DEPARTURE_ENTRY_START + 0.002 && !isLookBack && dep < 0.725
    }

    // Update distant spiral galaxy smudge & diagonal lens scatter shaft during Phase 5 Look Back (0.47 -> 0.54)
    const lookBackActive = dep >= DEPARTURE_PHASE5_START && dep < DEPARTURE_PHASE5_END
    if (galaxyMeshRef.current && galaxyMatRef.current) {
      galaxyMeshRef.current.visible = lookBackActive
      if (lookBackActive) {
        galaxyMatRef.current.uniforms.uOpacity.value = 0.85
        galaxyMeshRef.current.quaternion.copy(state.camera.quaternion)
      }
    }

    if (shaftMeshRef.current && shaftMatRef.current) {
      shaftMeshRef.current.visible = lookBackActive
      if (lookBackActive) {
        SCRATCH_FORWARD.set(0, 0, -1).applyQuaternion(state.camera.quaternion)
        shaftMeshRef.current.position
          .copy(state.camera.position)
          .addScaledVector(SCRATCH_FORWARD, 12)
        shaftMeshRef.current.quaternion.copy(state.camera.quaternion)
        shaftMatRef.current.uniforms.uOpacity.value = 0.13
      }
    }

    // Project HOME spiral galaxy coordinates for DepartureRearCamOverlay hairline callout
    if (lookBackActive && act === 5) {
      SCRATCH_PROJ.copy(HOME_GALAXY_POS).project(state.camera)
      homeGalaxyScreenRef.current.x = (SCRATCH_PROJ.x * 0.5 + 0.5) * size.width
      homeGalaxyScreenRef.current.y = (-SCRATCH_PROJ.y * 0.5 + 0.5) * size.height
      homeGalaxyScreenRef.current.visible = SCRATCH_PROJ.z < 1
    } else {
      homeGalaxyScreenRef.current.visible = false
    }

    if (!isProbeVisible) {
      probeStateRef.current.throttle = 0
      probeStateRef.current.recordGlint = 0
      probeStateRef.current.timeScale = 1.0
      if (pinpointMeshRef.current) pinpointMeshRef.current.visible = false
      if (vanishTrailMeshRef.current) vanishTrailMeshRef.current.visible = false
      return
    }

    // Sample shared trajectory & orientation (including 6 deg/s gentle roll in Phase 4+)
    const u = sampleDepartureProbePose(
      departureCurve,
      warpedLut,
      dep,
      state.clock.elapsedTime,
      SCRATCH_POS,
      SCRATCH_QUAT,
      SCRATCH_TAN,
    )

    if (probeGroupRef.current) {
      probeGroupRef.current.position.copy(SCRATCH_POS)
      probeGroupRef.current.quaternion.copy(SCRATCH_QUAT)
    }

    // Slow amber beacon & plume turbulence proportionally during 40% slow-mo pass
    probeStateRef.current.timeScale = getDepartureSpeedMultiplier(dep)

    // Golden Record specular glint + thin blue anamorphic streak at closest approach (Slingshot ~0.27 -> 0.34)
    const glintBell = smoothstep(0.265, 0.285, dep) * (1 - smoothstep(0.325, 0.345, dep))
    probeStateRef.current.recordGlint = glintBell * 1.25

    // Entry (0.15 -> 0.23): 2 crisp attitude puffs during inward curve (0.175 & 0.210)
    if (prevDep < 0.175 && dep >= 0.175) {
      probeStateRef.current.triggerPuffMask |= 1
    }
    if (prevDep < 0.210 && dep >= 0.210) {
      probeStateRef.current.triggerPuffMask |= 4
    }

    // Slingshot (0.23 -> 0.39): 4 attitude puffs at 0.338, then ignition flash + full burn across 0.345 -> 0.39
    if (prevDep < 0.338 && dep >= 0.338) {
      probeStateRef.current.triggerPuffMask |= 15
    }
    if (prevDep < 0.345 && dep >= 0.345) {
      probeStateRef.current.triggerIgnition = true
    }

    // Release (0.39 -> 0.52): 2 post-burn attitude puffs right after 0.39 (0.402 & 0.432)
    if (prevDep < 0.402 && dep >= 0.402) {
      probeStateRef.current.triggerPuffMask |= 2
    }
    if (prevDep < 0.432 && dep >= 0.432) {
      probeStateRef.current.triggerPuffMask |= 8
    }

    // Thruster plume: 0.0 coast -> 1.0 full burn (0.345..0.39) -> 0.35 cruise (0.46..0.80) -> shrink to zero (0.81..0.875)
    let liveThrottle = 0.0
    if (dep >= 0.345 && dep < DEPARTURE_PHASE4_START) {
      liveThrottle = smoothstep(0.345, 0.362, dep)
    } else if (dep >= DEPARTURE_PHASE4_START && dep < 0.80) {
      const releaseEase = smoothstep(DEPARTURE_PHASE4_START, 0.46, dep)
      liveThrottle = THREE.MathUtils.lerp(1.0, 0.35, releaseEase)
    } else if (dep >= 0.80) {
      liveThrottle = 0.35 * (1.0 - smoothstep(0.81, 0.875, dep))
    }
    probeStateRef.current.throttle = liveThrottle

    // Last Light (0.80 -> 0.88): blue-white pinpoint with one subtle flicker before full extinction at 0.88
    if (pinpointMeshRef.current && pinpointMatRef.current) {
      const pinFadeIn = smoothstep(0.77, 0.81, dep)
      const pinDim = 1.0 - smoothstep(0.815, 0.878, dep) * 0.82
      const pinCut = 1.0 - smoothstep(0.872, 0.880, dep)
      const flickerDip = Math.exp(-Math.pow((dep - 0.858) / 0.0045, 2))
      const flickerRebound = Math.exp(-Math.pow((dep - 0.867) / 0.0035, 2))
      const flickerMult = 1.0 - 0.76 * flickerDip + 0.38 * flickerRebound
      const pinIntensity = Math.max(0, pinFadeIn * pinDim * pinCut * flickerMult)

      pinpointMeshRef.current.visible = pinIntensity > 0.005
      if (pinpointMeshRef.current.visible) {
        const dist = SCRATCH_POS.distanceTo(state.camera.position)
        const baseScale = dist * 0.022 * (0.45 + 0.55 * pinCut)
        pinpointMeshRef.current.position.copy(SCRATCH_POS)
        pinpointMeshRef.current.quaternion.copy(state.camera.quaternion)
        pinpointMeshRef.current.scale.set(baseScale, baseScale, 1)
        pinpointMatRef.current.uniforms.uIntensity.value = pinIntensity
      }
    }

    // Faint short vanishing trail behind the Last Light pinpoint (0.79 -> 0.872)
    if (vanishTrailMeshRef.current && vanishTrailMatRef.current) {
      const vtFade = smoothstep(0.79, 0.815, dep) * (1.0 - smoothstep(0.84, 0.872, dep))
      vanishTrailMeshRef.current.visible = vtFade > 0.005
      if (vanishTrailMeshRef.current.visible) {
        const posAttr = vanishTrailGeo.getAttribute('position')
        const tailLen = 22.0 * (1.0 - smoothstep(0.81, 0.87, dep))
        const dirMix = smoothstep(0.74, 0.80, dep)
        SCRATCH_FORWARD.copy(SCRATCH_TAN).lerp(PHASE8_RECEDE_DIR, dirMix).normalize()
        posAttr.setXYZ(0, SCRATCH_POS.x, SCRATCH_POS.y, SCRATCH_POS.z)
        posAttr.setXYZ(
          1,
          SCRATCH_POS.x - SCRATCH_FORWARD.x * tailLen,
          SCRATCH_POS.y - SCRATCH_FORWARD.y * tailLen,
          SCRATCH_POS.z - SCRATCH_FORWARD.z * tailLen,
        )
        posAttr.needsUpdate = true
        vanishTrailMatRef.current.opacity = vtFade * 0.62
      }
    }

    // Reversible spline light trail updated cleanly via uniform up to current probe u
    if (trailMatRef.current) {
      const headOffset = Math.max(0, u - 0.002)
      trailMatRef.current.uniforms.uHeadU.value = headOffset
      trailMatRef.current.uniforms.uTrailSpan.value = THREE.MathUtils.lerp(0.14, 0.28, liveThrottle)
      trailMatRef.current.uniforms.uIgnitionBoost.value = Math.min(1, liveThrottle * 1.15)
      const phase4Fade = (1 - smoothstep(0.45, 0.52, dep) * 0.45) * (1 - smoothstep(0.62, 0.72, dep))
      trailMatRef.current.uniforms.uOpacity.value = smoothstep(DEPARTURE_ENTRY_START, 0.18, dep) * phase4Fade
    }
  })

  return (
    <group name="departure-system">
      {/* Thin glowing reversible spline path computed directly along the curve */}
      <mesh
        ref={trailMeshRef}
        geometry={trailGeometry}
        frustumCulled={false}
        renderOrder={7}
        visible={false}
      >
        <shaderMaterial
          ref={trailMatRef}
          vertexShader={trailVertexShader}
          fragmentShader={trailFragmentShader}
          uniforms={trailUniforms}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          side={THREE.DoubleSide}
          toneMapped={false}
        />
      </mesh>

      {/* Distant spiral galaxy smudge beside Black Hole (Phase 5 Look Back: 0.47 -> 0.54) */}
      <mesh
        ref={galaxyMeshRef}
        position={HOME_GALAXY_POS}
        frustumCulled={false}
        renderOrder={1}
        visible={false}
      >
        <planeGeometry args={[15, 15]} />
        <shaderMaterial
          ref={galaxyMatRef}
          vertexShader={galaxySmudgeVertexShader}
          fragmentShader={galaxySmudgeFragmentShader}
          uniforms={galaxyUniforms}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </mesh>

      {/* Soft diagonal lens scatter light shaft (Phase 5 Look Back: 0.47 -> 0.54) */}
      <mesh
        ref={shaftMeshRef}
        frustumCulled={false}
        renderOrder={9}
        visible={false}
      >
        <planeGeometry args={[28, 28]} />
        <shaderMaterial
          ref={shaftMatRef}
          vertexShader={galaxySmudgeVertexShader}
          fragmentShader={lightShaftFragmentShader}
          uniforms={shaftUniforms}
          transparent
          depthWrite={false}
          depthTest={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </mesh>

      {/* Phase 8 Last Light pinpoint & faint vanishing trail (0.76 -> 0.88) */}
      <mesh ref={pinpointMeshRef} frustumCulled={false} renderOrder={8} visible={false}>
        <planeGeometry args={[1, 1]} />
        <shaderMaterial
          ref={pinpointMatRef}
          vertexShader={galaxySmudgeVertexShader}
          fragmentShader={pinpointFragmentShader}
          uniforms={pinpointUniforms}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </mesh>
      <line ref={vanishTrailMeshRef} geometry={vanishTrailGeo} frustumCulled={false} renderOrder={7} visible={false}>
        <lineBasicMaterial
          ref={vanishTrailMatRef}
          color="#9FD0FF"
          transparent
          opacity={0}
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </line>

      {/* Hero ProbeJP01 positioned and oriented in useFrame (~4% at Entry -> ~12% at 2.4R closest pass) */}
      <group ref={probeGroupRef} scale={DEPARTURE_PROBE_SCALE} visible={false}>
        <ProbeJP01
          probeStateRef={probeStateRef}
          dishRef={dishRef}
          scienceBoomRef={scienceBoomRef}
          blackHolePosition={blackHolePos}
        />
      </group>
    </group>
  )
}
