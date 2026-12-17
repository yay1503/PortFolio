import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { STOP_BY_ID } from '../../config/flightStops'
import {
  blackHoleUniformsRef,
  departureProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'
import ProbeJP01, { createDefaultProbeState } from './ProbeJP01'

const ENTRY_START = 0.07
const SLINGSHOT_END = 0.31
const TRAIL_SAMPLES = 220

const SCRATCH_POS = new THREE.Vector3()
const SCRATCH_TAN = new THREE.Vector3()
const SCRATCH_TO_BH = new THREE.Vector3()
const SCRATCH_UP = new THREE.Vector3()
const SCRATCH_RIGHT = new THREE.Vector3()
const SCRATCH_MAT = new THREE.Matrix4()
const SCRATCH_QUAT = new THREE.Quaternion()
const ROLL_AXIS_Z = new THREE.Vector3(0, 0, 1)
const ROLL_QUAT = new THREE.Quaternion()

function smoothstep(edge0, edge1, x) {
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1)
  return t * t * (3 - 2 * t)
}

function getSpeedMultiplier(dep) {
  // Compress time progression to ~40% during closest pass (0.22 -> 0.26)
  const slowBump = smoothstep(0.20, 0.22, dep) * (1 - smoothstep(0.26, 0.28, dep))
  return 1.0 - 0.60 * slowBump
}

function buildWarpedCurveLut(startP, endP, steps = 256) {
  const lut = new Float32Array(steps + 1)
  let accum = 0
  let prevSpeed = getSpeedMultiplier(startP)
  for (let i = 1; i <= steps; i++) {
    const p = THREE.MathUtils.lerp(startP, endP, i / steps)
    const speed = getSpeedMultiplier(p)
    accum += 0.5 * (prevSpeed + speed)
    lut[i] = accum
    prevSpeed = speed
  }
  const total = Math.max(accum, 1e-6)
  for (let i = 0; i <= steps; i++) {
    lut[i] /= total
  }
  return lut
}

function sampleWarpedU(lut, dep) {
  if (dep <= ENTRY_START) return 0
  if (dep >= SLINGSHOT_END) return 1
  const norm = (dep - ENTRY_START) / (SLINGSHOT_END - ENTRY_START)
  const fIdx = norm * (lut.length - 1)
  const i0 = Math.floor(fIdx)
  const i1 = Math.min(lut.length - 1, i0 + 1)
  return THREE.MathUtils.lerp(lut[i0], lut[i1], fIdx - i0)
}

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

    // Trail exists strictly behind uHeadU and fades cleanly as age increases
    float deltaBehind = uHeadU - vPathU;
    if (deltaBehind < 0.0 || deltaBehind > uTrailSpan) discard;

    float ageNorm = clamp(deltaBehind / max(uTrailSpan, 0.0001), 0.0, 1.0);
    float crossDist = abs(vSide);

    // Crisp narrow luminous core with feathered glow halo
    float core = exp(-crossDist * crossDist * 26.0);
    float halo = exp(-crossDist * crossDist * 4.5) * 0.45;
    float headFade = smoothstep(0.0, 0.018, deltaBehind);
    float tailFade = pow(max(0.0001, 1.0 - ageNorm), mix(1.45, 2.1, 1.0 - uIgnitionBoost));

    // Faint orbital arc during cold coast -> bright white/ice-blue/amber exhaust during burn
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

export default function DepartureSystem() {
  const probeGroupRef = useRef(null)
  const dishRef = useRef(null)
  const scienceBoomRef = useRef(null)
  const probeStateRef = useRef(createDefaultProbeState())
  const trailMatRef = useRef(null)
  const trailMeshRef = useRef(null)
  const prevDepRef = useRef(0)

  const blackHolePos = STOP_BY_ID.contact.sectionPos

  // Curved hyperbolic entry & 2.4R slingshot spline (Phases 2-3: 0.07 -> 0.31)
  const departureCurve = useMemo(() => {
    return new THREE.CatmullRomCurve3(
      [
        new THREE.Vector3(87.0, 3.8, -198.5),   // 0.07: tiny glint entering right edge (~65% down)
        new THREE.Vector3(74.8, 4.7, -189.5),   // 0.14: resolves to ~4% crisp silhouette
        new THREE.Vector3(64.5, 5.5, -177.8),   // 0.20: gravitational inward bend toward BH
        new THREE.Vector3(57.8, 6.18, -174.3),  // 0.24: closest pass (~2.4R in front of BH across bright disc, ~12% height)
        new THREE.Vector3(57.1, 7.45, -174.8),  // smooth sweeping turn up around left-front edge
        new THREE.Vector3(60.2, 8.75, -176.2),  // 0.27: whip upward-right & ignite main thruster
        new THREE.Vector3(67.2, 11.4, -182.5),  // 0.31: climbing away into upper-right deep space
      ],
      false,
      'centripetal',
      0.5,
    )
  }, [])

  const warpedLut = useMemo(() => buildWarpedCurveLut(ENTRY_START, SLINGSHOT_END, 256), [])

  // Pre-build thin ribbon geometry directly along departureCurve (never emitted particles)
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
      uTrailSpan: { value: 0.42 },
      uIgnitionBoost: { value: 0 },
      uOpacity: { value: 0 },
    }),
    [],
  )

  useEffect(() => {
    return () => {
      trailGeometry.dispose()
      trailMatRef.current?.dispose()
      blackHoleUniformsRef.current.spinSpeed = 1.0
    }
  }, [trailGeometry])

  useFrame(() => {
    const act = usePortfolioStore.getState().act
    const dep = act === 5 ? departureProgressRef.current : 0
    const prevDep = prevDepRef.current
    prevDepRef.current = dep

    // Phase 1 Wake (0.00 -> 0.07): Black Hole disc spin speeds up +10% cleanly & reversibly
    const wakeT = smoothstep(0.0, ENTRY_START, dep)
    blackHoleUniformsRef.current.spinSpeed = 1.0 + 0.10 * wakeT

    const isProbeVisible = dep >= ENTRY_START - 0.005
    if (probeGroupRef.current) {
      probeGroupRef.current.visible = isProbeVisible
    }
    if (trailMeshRef.current) {
      trailMeshRef.current.visible = dep > ENTRY_START + 0.002
    }
    if (!isProbeVisible) {
      probeStateRef.current.throttle = 0
      probeStateRef.current.recordGlint = 0
      probeStateRef.current.timeScale = 1.0
      return
    }

    // Warped curve parameter (40% time dilation across 0.22 -> 0.26)
    const u = sampleWarpedU(warpedLut, dep)
    departureCurve.getPointAt(u, SCRATCH_POS)
    departureCurve.getTangentAt(u, SCRATCH_TAN).normalize()

    if (probeGroupRef.current) {
      probeGroupRef.current.position.copy(SCRATCH_POS)

      // Keep probe top (+Y) oriented cleanly toward Black Hole inward gravity vector (det = +1 right-handed basis: Z x X = +Y)
      SCRATCH_TO_BH.subVectors(blackHolePos, SCRATCH_POS).normalize()
      SCRATCH_RIGHT.crossVectors(SCRATCH_TO_BH, SCRATCH_TAN)
      if (SCRATCH_RIGHT.lengthSq() < 1e-6) {
        SCRATCH_RIGHT.set(1, 0, 0)
      } else {
        SCRATCH_RIGHT.normalize()
      }
      SCRATCH_UP.crossVectors(SCRATCH_TAN, SCRATCH_RIGHT).normalize()

      // Orthonormal right-handed basis where local +Z = tangent forward, +Y = toward Black Hole
      SCRATCH_MAT.makeBasis(SCRATCH_RIGHT, SCRATCH_UP, SCRATCH_TAN)
      SCRATCH_QUAT.setFromRotationMatrix(SCRATCH_MAT)

      // Smooth orbital roll + 3/4 tilt during closest pass (0.22 -> 0.26) so +X Golden Record catches white crescent
      const slowPassPeak = smoothstep(0.20, 0.235, dep) * (1 - smoothstep(0.25, 0.285, dep))
      const coastBank = 0.25 * smoothstep(ENTRY_START, 0.21, dep) + 0.55 * slowPassPeak - 0.18 * smoothstep(0.26, 0.31, dep)
      ROLL_QUAT.setFromAxisAngle(ROLL_AXIS_Z, coastBank)
      SCRATCH_QUAT.multiply(ROLL_QUAT)

      probeGroupRef.current.quaternion.copy(SCRATCH_QUAT)
    }

    // Slow amber beacon & plume turbulence proportionally during 40% slow-mo pass
    const speedMult = getSpeedMultiplier(dep)
    probeStateRef.current.timeScale = speedMult

    // Golden Record specular glint + thin blue anamorphic streak at closest approach (~0.22 -> 0.26)
    const glintBell = smoothstep(0.21, 0.225, dep) * (1 - smoothstep(0.255, 0.272, dep))
    probeStateRef.current.recordGlint = glintBell * 1.25

    // Phase 2: 2 attitude puffs during coast (0.115 & 0.155)
    if (prevDep < 0.115 && dep >= 0.115) {
      probeStateRef.current.triggerPuffMask |= 1
    }
    if (prevDep < 0.155 && dep >= 0.155) {
      probeStateRef.current.triggerPuffMask |= 4
    }

    // Phase 3: 4 attitude puffs at 0.260, then ignition flash + full burn at 0.267 -> 0.31
    if (prevDep < 0.260 && dep >= 0.260) {
      probeStateRef.current.triggerPuffMask |= 15
    }
    if (prevDep < 0.267 && dep >= 0.267) {
      probeStateRef.current.triggerIgnition = true
    }

    const burnThrottle = dep >= 0.267 ? smoothstep(0.267, 0.282, dep) : 0.0
    probeStateRef.current.throttle = burnThrottle

    // Reversible spline light trail updated cleanly via uniform up to current probe u
    if (trailMatRef.current) {
      const headOffset = Math.max(0, u - 0.004)
      trailMatRef.current.uniforms.uHeadU.value = headOffset
      trailMatRef.current.uniforms.uTrailSpan.value = THREE.MathUtils.lerp(0.28, 0.52, burnThrottle)
      trailMatRef.current.uniforms.uIgnitionBoost.value = burnThrottle
      trailMatRef.current.uniforms.uOpacity.value = smoothstep(ENTRY_START, 0.10, dep)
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

      {/* Hero ProbeJP01 positioned and oriented in useFrame (~4% at Entry -> ~12% at 2.4R closest pass) */}
      <group ref={probeGroupRef} scale={2.85} visible={false}>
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
