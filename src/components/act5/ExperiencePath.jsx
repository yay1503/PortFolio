import { Html } from '@react-three/drei'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { portfolioData } from '../../data/portfolioData'
import {
  scrollProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'
import { spaceAudio } from '../../utils/spaceAudio'
import { createFlightCurves, PORTFOLIO_STOPS } from './flightPath'

const UP_VECTOR = new THREE.Vector3(0, 1, 0)
const SHIP_POS_SCRATCH = new THREE.Vector3()
const SHIP_TAN_SCRATCH = new THREE.Vector3()
const SHIP_LOOK_TARGET = new THREE.Vector3()
const SHIP_MATRIX_SCRATCH = new THREE.Matrix4()
const SHIP_QUAT_SCRATCH = new THREE.Quaternion()

// Curve parameters where the 4 milestones sit along [0..1]
const BEACON_TS = [0.16, 0.39, 0.62, 0.84]

// Alternating card placement (below / above / below / above) prevents overlap
const BEACON_CARD_OFFSETS = [
  [0, -1.25, 0],
  [0, 1.32, 0],
  [0, -1.25, 0],
  [0, 1.32, 0],
]

function buildStarshipBodyGeometry() {
  // Sleek sharp delta-wing silhouette pointing along +Z
  const verts = new Float32Array([
    // Top left wing
    0, 0.08, 0.48,
    -0.34, -0.02, -0.28,
    0, 0.02, -0.18,
    // Top right wing
    0, 0.08, 0.48,
    0, 0.02, -0.18,
    0.34, -0.02, -0.28,
    // Bottom hull left
    0, -0.05, 0.42,
    0, -0.04, -0.2,
    -0.34, -0.02, -0.28,
    // Bottom hull right
    0, -0.05, 0.42,
    0.34, -0.02, -0.28,
    0, -0.04, -0.2,
    // Dorsal fin left
    0, 0.08, 0.14,
    -0.02, 0.02, -0.24,
    0, 0.22, -0.26,
    // Dorsal fin right
    0, 0.08, 0.14,
    0, 0.22, -0.26,
    0.02, 0.02, -0.24,
    // Rear transom left
    0, 0.02, -0.18,
    -0.34, -0.02, -0.28,
    0, -0.04, -0.2,
    // Rear transom right
    0, 0.02, -0.18,
    0, -0.04, -0.2,
    0.34, -0.02, -0.28,
  ])

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(verts, 3))
  geo.computeVertexNormals()
  geo.computeBoundingSphere()
  return geo
}

const trailVertexShader = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const trailFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uShipT;

  varying vec2 vUv;

  void main() {
    if (uOpacity <= 0.004) discard;

    float t = clamp(vUv.x, 0.0, 1.0);
    float edgeFade = smoothstep(0.0, 0.05, t) * (1.0 - smoothstep(0.95, 1.0, t));

    vec3 electricBlue = vec3(0.22, 0.74, 0.97); // #38bdf8
    vec3 cosmicViolet = vec3(0.49, 0.23, 0.93); // #7c3aed
    vec3 baseCol = mix(electricBlue, cosmicViolet, smoothstep(0.05, 0.95, t));

    // Traversed wake behind the ship glows HDR (> 1.25) for subtle selective bloom
    float traversed = 1.0 - smoothstep(uShipT - 0.02, uShipT + 0.04, t);
    float shipSurge = exp(-pow((t - uShipT) * 16.0, 2.0));
    float flowWave = 0.88 + 0.12 * sin(t * 26.0 - uTime * 3.2);

    float hdrGain = mix(0.65, 1.55, traversed) * flowWave + shipSurge * 1.45;
    vec3 finalCol = mix(baseCol, vec3(0.82, 0.95, 1.0), shipSurge * 0.55) * hdrGain;
    float alpha = edgeFade * mix(0.32, 0.88, traversed) * uOpacity;

    gl_FragColor = vec4(finalCol, clamp(alpha, 0.0, 1.0));
  }
`

const shipBodyVertexShader = /* glsl */ `
  varying vec3 vNormalWorld;
  varying vec3 vViewDir;

  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vNormalWorld = normalize(mat3(modelMatrix) * normal);
    vViewDir = normalize(cameraPosition - wp.xyz);
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`

const shipBodyFragmentShader = /* glsl */ `
  uniform float uOpacity;

  varying vec3 vNormalWorld;
  varying vec3 vViewDir;

  void main() {
    if (uOpacity <= 0.004) discard;

    vec3 n = normalize(vNormalWorld);
    vec3 v = normalize(vViewDir);
    float ndotl = smoothstep(-0.3, 0.9, dot(n, normalize(vec3(0.4, 0.8, 0.5))));
    float rim = pow(max(1.0 - clamp(dot(n, v), 0.0, 1.0), 0.0001), 2.8);

    vec3 hull = mix(vec3(0.08, 0.11, 0.2), vec3(0.36, 0.45, 0.62), ndotl);
    vec3 rimTint = vec3(0.35, 0.88, 1.35) * rim * 0.9;
    gl_FragColor = vec4(hull + rimTint, uOpacity);
  }
`

const beaconPillarVertexShader = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const beaconPillarFragmentShader = /* glsl */ `
  uniform vec3 uColor;
  uniform float uOpacity;
  uniform float uActive;

  varying vec2 vUv;

  void main() {
    if (uOpacity <= 0.004) discard;

    float vFade = sin(vUv.y * 3.14159265);
    float hdrGain = mix(0.65, 1.85, uActive);
    float alpha = pow(max(0.0, vFade), 1.4) * mix(0.35, 0.85, uActive) * uOpacity;

    gl_FragColor = vec4(uColor * hdrGain, clamp(alpha, 0.0, 1.0));
  }
`

export default function ExperiencePath() {
  const rootRef = useRef(null)
  const shipGroupRef = useRef(null)
  const shipRollGroupRef = useRef(null)
  const trailMatRef = useRef(null)
  const shipBodyMatRef = useRef(null)
  const shipEngineMatRef = useRef(null)
  const crystalRefs = useRef([])
  const crystalMatRefs = useRef([])
  const pillarMatRefs = useRef([])
  const cardDomRefs = useRef([])

  const proximityOpacityRef = useRef(0)
  const shipTRef = useRef(0.5)
  const prevShipTRef = useRef(0.5)
  const beaconActiveRefs = useRef(portfolioData.milestones.map(() => 0))

  const [hoveredBeacon, setHoveredBeacon] = useState(null)
  const [labelsVisible, setLabelsVisible] = useState(false)
  const [isDesktopViewport, setIsDesktopViewport] = useState(true)
  const hoveredBeaconRef = useRef(null)
  const labelsVisibleRef = useRef(false)
  const isDesktopRef = useRef(true)

  useEffect(() => {
    hoveredBeaconRef.current = hoveredBeacon
  }, [hoveredBeacon])

  // Exact Stop 3 camera target & orientation along the arc-length flight spline
  const { stop3LookAt, rootQuaternion } = useMemo(() => {
    const { cameraCurve, lookCurve } = createFlightCurves()
    const tStop3 = PORTFOLIO_STOPS[3].progress
    const camPos = cameraCurve.getPointAt(tStop3)
    const lookPos = lookCurve.getPointAt(tStop3)
    const m = new THREE.Matrix4()
    m.lookAt(camPos, lookPos, UP_VECTOR)
    return {
      stop3LookAt: lookPos,
      rootQuaternion: new THREE.Quaternion().setFromRotationMatrix(m),
    }
  }, [])

  // Sweeping 3D curve, geometries, and shader uniforms
  const resources = useMemo(() => {
    const trailCurve = new THREE.CatmullRomCurve3(
      [
        new THREE.Vector3(-6.8, -2.05, 1.4),
        new THREE.Vector3(-4.35, -1.25, 0.85),
        new THREE.Vector3(-1.45, 0.45, -0.35),
        new THREE.Vector3(1.55, -0.35, 0.45),
        new THREE.Vector3(4.35, 1.35, -0.85),
        new THREE.Vector3(6.8, 2.1, -1.8),
      ],
      false,
      'centripetal',
      0.5,
    )

    const trailGeo = new THREE.TubeGeometry(trailCurve, 128, 0.052, 12, false)
    const shipBodyGeo = buildStarshipBodyGeometry()
    const shipEngineGeo = new THREE.SphereGeometry(0.085, 16, 16)
    const beaconCrystalGeo = new THREE.OctahedronGeometry(0.19, 0)
    const beaconPillarGeo = new THREE.CylinderGeometry(0.015, 0.015, 1.18, 8)
    const beaconHitGeo = new THREE.SphereGeometry(0.55, 12, 12)
    const hitMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
    })

    const trailUniforms = {
      uTime: { value: 0 },
      uOpacity: { value: 0 },
      uShipT: { value: 0.5 },
    }

    const shipBodyUniforms = {
      uOpacity: { value: 0 },
    }

    const shipEngineColor = new THREE.Color(0.45, 1.65, 2.55)

    const milestones = portfolioData.milestones.map((milestone, idx) => {
      const t = BEACON_TS[idx % BEACON_TS.length]
      const pos = trailCurve.getPointAt(t)
      const cardOffset = BEACON_CARD_OFFSETS[idx % BEACON_CARD_OFFSETS.length]
      const tint = idx % 2 === 0 ? '#38bdf8' : '#a78bfa'
      const baseColor = new THREE.Color(tint)

      return {
        milestone,
        t,
        pos,
        cardOffset,
        tint,
        baseColor,
        pillarUniforms: {
          uColor: { value: baseColor.clone() },
          uOpacity: { value: 0 },
          uActive: { value: 0 },
        },
      }
    })

    return {
      trailCurve,
      trailGeo,
      shipBodyGeo,
      shipEngineGeo,
      beaconCrystalGeo,
      beaconPillarGeo,
      beaconHitGeo,
      hitMat,
      trailUniforms,
      shipBodyUniforms,
      shipEngineColor,
      milestones,
    }
  }, [])

  // Dispose every geometry and material on unmount
  useEffect(() => {
    const {
      trailGeo,
      shipBodyGeo,
      shipEngineGeo,
      beaconCrystalGeo,
      beaconPillarGeo,
      beaconHitGeo,
      hitMat,
    } = resources
    const trailMat = trailMatRef.current
    const shipBodyMat = shipBodyMatRef.current
    const shipEngineMat = shipEngineMatRef.current
    const cMats = [...crystalMatRefs.current]
    const pMats = [...pillarMatRefs.current]

    return () => {
      document.body.style.cursor = 'auto'
      trailGeo.dispose()
      shipBodyGeo.dispose()
      shipEngineGeo.dispose()
      beaconCrystalGeo.dispose()
      beaconPillarGeo.dispose()
      beaconHitGeo.dispose()
      hitMat.dispose()
      trailMat?.dispose()
      shipBodyMat?.dispose()
      shipEngineMat?.dispose()
      cMats.forEach((m) => m?.dispose())
      pMats.forEach((m) => m?.dispose())
    }
  }, [resources])

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.1)
    const time = state.clock.elapsedTime
    const { act, selectedPlanet } = usePortfolioStore.getState()

    if (act < 5) {
      if (rootRef.current) rootRef.current.visible = false
      return
    }

    const u = scrollProgressRef.current
    const distFromStop3 = Math.abs(u - PORTFOLIO_STOPS[3].progress)
    const proximityOpacity = 1 - THREE.MathUtils.smoothstep(distFromStop3, 0.1, 0.22)
    proximityOpacityRef.current = proximityOpacity

    const shouldRender = proximityOpacity > 0.005
    const aspect = state.size.width / Math.max(1, state.size.height)
    const desktopMix = THREE.MathUtils.clamp((aspect - 0.55) / 0.55, 0, 1)
    const nextIsDesktop = state.size.width >= 768

    if (nextIsDesktop !== isDesktopRef.current) {
      isDesktopRef.current = nextIsDesktop
      setIsDesktopViewport(nextIsDesktop)
    }

    if (rootRef.current) {
      rootRef.current.visible = shouldRender
      const responsiveScale = THREE.MathUtils.lerp(0.45, 1.0, desktopMix)
      rootRef.current.scale.setScalar(responsiveScale)
    }

    const nextLabelsVisible = proximityOpacity > 0.08 && selectedPlanet === null
    if (nextLabelsVisible !== labelsVisibleRef.current) {
      labelsVisibleRef.current = nextLabelsVisible
      setLabelsVisible(nextLabelsVisible)
      if (!nextLabelsVisible && hoveredBeaconRef.current !== null) {
        document.body.style.cursor = 'auto'
        setHoveredBeacon(null)
      }
    }

    if (!shouldRender) return

    // Map scroll progress across Stop 3 (~0.68 -> 0.81) smoothly to ship travel [0 -> 1]
    const rawShipT = THREE.MathUtils.clamp((u - 0.68) / 0.13, 0, 1)
    prevShipTRef.current = shipTRef.current
    shipTRef.current = THREE.MathUtils.damp(shipTRef.current, rawShipT, 6.5, dt)
    const shipT = shipTRef.current
    const velocityT = (shipT - prevShipTRef.current) / Math.max(dt, 0.001)

    // Update curved trail shader
    if (trailMatRef.current) {
      trailMatRef.current.uniforms.uTime.value = time
      trailMatRef.current.uniforms.uOpacity.value = proximityOpacity
      trailMatRef.current.uniforms.uShipT.value = shipT
    }

    // Move and orient the geometric starship along trailCurve
    resources.trailCurve.getPointAt(shipT, SHIP_POS_SCRATCH)
    resources.trailCurve.getTangentAt(shipT, SHIP_TAN_SCRATCH)

    if (shipGroupRef.current) {
      shipGroupRef.current.position.copy(SHIP_POS_SCRATCH)
      SHIP_LOOK_TARGET.copy(SHIP_POS_SCRATCH).sub(SHIP_TAN_SCRATCH)
      SHIP_MATRIX_SCRATCH.lookAt(
        SHIP_POS_SCRATCH,
        SHIP_LOOK_TARGET,
        UP_VECTOR,
      )
      SHIP_QUAT_SCRATCH.setFromRotationMatrix(SHIP_MATRIX_SCRATCH)
      shipGroupRef.current.quaternion.copy(SHIP_QUAT_SCRATCH)
    }

    if (shipRollGroupRef.current) {
      const targetBank = THREE.MathUtils.clamp(-velocityT * 0.45, -0.45, 0.45)
      shipRollGroupRef.current.rotation.z = THREE.MathUtils.damp(
        shipRollGroupRef.current.rotation.z,
        targetBank + Math.sin(time * 1.4) * 0.05,
        6,
        dt,
      )
    }

    if (shipBodyMatRef.current) {
      shipBodyMatRef.current.uniforms.uOpacity.value = proximityOpacity
    }
    if (shipEngineMatRef.current) {
      shipEngineMatRef.current.opacity =
        proximityOpacity * (0.85 + 0.15 * Math.sin(time * 9.0))
    }

    // Update 4 milestone beacons & editorial card reveal states
    const activeHover = hoveredBeaconRef.current
    for (let i = 0; i < resources.milestones.length; i++) {
      const mData = resources.milestones[i]
      const isHovered = activeHover === i
      // Beacon activates smoothly as the ship approaches within 0.16 or passes it
      const approachedOrPassed = THREE.MathUtils.smoothstep(
        shipT,
        mData.t - 0.16,
        mData.t - 0.03,
      )
      const targetActive = isHovered ? 1.0 : approachedOrPassed

      beaconActiveRefs.current[i] = THREE.MathUtils.damp(
        beaconActiveRefs.current[i],
        targetActive,
        7.5,
        dt,
      )
      const active = beaconActiveRefs.current[i]

      const crystal = crystalRefs.current[i]
      if (crystal) {
        crystal.rotation.y += dt * (0.75 + active * 0.85)
        crystal.scale.setScalar(0.92 + active * 0.34)
      }

      const cMat = crystalMatRefs.current[i]
      if (cMat) {
        const gain = THREE.MathUtils.lerp(0.65, 2.35, active)
        cMat.color.copy(mData.baseColor).multiplyScalar(gain)
        cMat.opacity = proximityOpacity * (0.55 + 0.45 * active)
      }

      const pMat = pillarMatRefs.current[i]
      if (pMat) {
        pMat.uniforms.uOpacity.value = proximityOpacity
        pMat.uniforms.uActive.value = active
      }

      const cardEl = cardDomRefs.current[i]
      if (cardEl) {
        // Reveal card cleanly once approached/passed (or hovered)
        const cardOpacity =
          proximityOpacity *
          THREE.MathUtils.clamp((active - 0.18) / 0.52, 0, 1)
        cardEl.style.opacity = String(cardOpacity)
      }
    }
  })

  const handleBeaconOver = (e, idx) => {
    e.stopPropagation()
    if (proximityOpacityRef.current <= 0.25) return
    if (usePortfolioStore.getState().selectedPlanet !== null) return

    if (hoveredBeaconRef.current !== idx) {
      document.body.style.cursor = 'pointer'
      spaceAudio.playChime(620, 0.28)
      setHoveredBeacon(idx)
    }
  }

  const handleBeaconOut = (e, idx) => {
    e.stopPropagation()
    setHoveredBeacon((prev) => {
      if (prev === idx) {
        document.body.style.cursor = 'auto'
        return null
      }
      return prev
    })
  }

  const handleBeaconClick = (e, beaconT) => {
    e.stopPropagation()
    if (proximityOpacityRef.current <= 0.25) return
    if (usePortfolioStore.getState().selectedPlanet !== null) return

    // Jump scroll smoothly to align ship right onto the clicked milestone beacon
    const targetProgress = 0.68 + beaconT * 0.13
    spaceAudio.playChime(587, 0.35)
    usePortfolioStore.getState().setTargetScrollProgress(targetProgress)
  }

  return (
    <group
      ref={rootRef}
      name="experience-path"
      position={stop3LookAt}
      quaternion={rootQuaternion}
      visible={false}
    >
      {/* 1. Glowing Curved CatmullRomCurve3 Trail (#38bdf8 -> #7c3aed) */}
      <mesh geometry={resources.trailGeo} renderOrder={6}>
        <shaderMaterial
          ref={trailMatRef}
          uniforms={resources.trailUniforms}
          vertexShader={trailVertexShader}
          fragmentShader={trailFragmentShader}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </mesh>

      {/* 2. Sleek Geometric Starship gliding along the scroll curve */}
      <group ref={shipGroupRef} name="experience-starship">
        <group ref={shipRollGroupRef}>
          <mesh geometry={resources.shipBodyGeo} renderOrder={9}>
            <shaderMaterial
              ref={shipBodyMatRef}
              uniforms={resources.shipBodyUniforms}
              vertexShader={shipBodyVertexShader}
              fragmentShader={shipBodyFragmentShader}
              transparent
              depthWrite
            />
          </mesh>
          <mesh
            position={[0, 0, -0.24]}
            geometry={resources.shipEngineGeo}
            renderOrder={10}
          >
            <meshBasicMaterial
              ref={shipEngineMatRef}
              color={resources.shipEngineColor}
              transparent
              opacity={0}
              toneMapped={false}
            />
          </mesh>
        </group>
      </group>

      {/* 3. 4 Milestone Beacons along the curved trail */}
      {resources.milestones.map((mData, idx) => {
        const { milestone, t, pos, cardOffset, tint, baseColor, pillarUniforms } =
          mData
        const isHovered = hoveredBeacon === idx

        return (
          <group key={milestone.title} position={pos}>
            {/* Luminous vertical beacon pillar */}
            <mesh geometry={resources.beaconPillarGeo} renderOrder={7}>
              <shaderMaterial
                ref={(el) => {
                  pillarMatRefs.current[idx] = el
                }}
                uniforms={pillarUniforms}
                vertexShader={beaconPillarVertexShader}
                fragmentShader={beaconPillarFragmentShader}
                transparent
                depthWrite={false}
                blending={THREE.AdditiveBlending}
                toneMapped={false}
              />
            </mesh>

            {/* Spinning octahedral HDR crystal node */}
            <mesh
              ref={(el) => {
                crystalRefs.current[idx] = el
              }}
              geometry={resources.beaconCrystalGeo}
              renderOrder={8}
            >
              <meshBasicMaterial
                ref={(el) => {
                  crystalMatRefs.current[idx] = el
                }}
                color={baseColor}
                transparent
                opacity={0}
                toneMapped={false}
              />
            </mesh>

            {/* Interactive hover/click beacon hitbox */}
            <mesh
              geometry={resources.beaconHitGeo}
              material={resources.hitMat}
              onPointerOver={(e) => handleBeaconOver(e, idx)}
              onPointerOut={(e) => handleBeaconOut(e, idx)}
              onClick={(e) => handleBeaconClick(e, t)}
            />

            {/* Clean alternating editorial milestone cards on desktop */}
            {labelsVisible && isDesktopViewport && (
              <Html
                position={cardOffset}
                center
                zIndexRange={isHovered ? [45, 0] : [12, 0]}
                style={{ pointerEvents: 'none' }}
              >
                <article
                  ref={(el) => {
                    cardDomRefs.current[idx] = el
                  }}
                  style={{
                    opacity: 0,
                    borderColor: isHovered ? `${tint}88` : 'rgba(226, 232, 240, 0.1)',
                  }}
                  className="pointer-events-none w-[245px] select-none rounded-xl border bg-[#03050c]/90 px-4 py-3 text-left shadow-2xl backdrop-blur-md transition-colors duration-200"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="shrink-0 whitespace-nowrap text-[10px] font-semibold uppercase tracking-[0.18em]"
                      style={{ color: tint }}
                    >
                      {milestone.date}
                    </span>
                    <span className="truncate text-[10px] tracking-[0.04em] text-slate-400">
                      {milestone.role}
                    </span>
                  </div>
                  <h3 className="mt-1.5 text-[13px] font-semibold leading-snug text-[#f8fafc]">
                    {milestone.title}
                  </h3>
                  <p className="mt-1 text-[11px] leading-relaxed text-slate-300">
                    {milestone.achievement}
                  </p>
                </article>
              </Html>
            )}
          </group>
        )
      })}
    </group>
  )
}
