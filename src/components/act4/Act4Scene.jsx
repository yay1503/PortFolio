import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import {
  galaxyTargetRef,
  journeyTimelineRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'
import { spaceAudio } from '../../utils/spaceAudio'
import { PORTFOLIO_STOPS } from '../act5/flightPath'
import HeroGalaxy from './HeroGalaxy'
import WarpTunnel from './WarpTunnel'

const ABOUT_STOP_LOOKAT = PORTFOLIO_STOPS[0].lookAtPos

const DEPARTURE_END = 1.0
const WARP_END = 3.0
const FOV_CALM_END = 3.4
const DRIFT_START = 4.5
const DRIFT_HOLD_START = 6.5
const ARRIVAL_END = 6.8
const DIVE_END = 8.8
const TOP_NAV_REVEAL_TIME = DIVE_END - 0.8
const ARRIVAL_FLASH_DURATION = 0.36

const BASE_FOV = 45
const PEAK_WARP_FOV = 85

const UP_VECTOR = new THREE.Vector3(0, 1, 0)
const ORIGIN_LOOK_AT = new THREE.Vector3(0, 0, 0)
const BASE_CAM_POS = new THREE.Vector3(0, 0, 6)
const DIVE_END_POS = new THREE.Vector3(5.2, 2.55, -8.8)
const DIVE_START_POS = new THREE.Vector3()
const DRIFT_CAM_POS = new THREE.Vector3()
const LOOK_AT_POS = new THREE.Vector3()
const START_QUAT = new THREE.Quaternion()
const TARGET_QUAT = new THREE.Quaternion()
const SCRATCH_MATRIX = new THREE.Matrix4()

const arrivalFlashVertexShader = /* glsl */ `
  void main() {
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`

const arrivalFlashFragmentShader = /* glsl */ `
  uniform float uIntensity;

  void main() {
    if (uIntensity <= 0.002) discard;
    vec3 whiteViolet = vec3(1.25, 1.08, 1.55);
    gl_FragColor = vec4(whiteViolet * uIntensity, uIntensity);
  }
`

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
}

function easeOutCubic(t) {
  return 1 - Math.pow(1 - t, 3)
}

export default function Act4Scene() {
  const camera = useThree((state) => state.camera)

  const flashMeshRef = useRef(null)
  const flashGeoRef = useRef(null)
  const flashMatRef = useRef(null)

  const elapsedRef = useRef(0)
  const phaseRef = useRef('departure')
  const startQuatCapturedRef = useRef(false)
  const warpAudioTriggeredRef = useRef(false)
  const topNavShownRef = useRef(false)
  const act5TriggeredRef = useRef(false)

  const flashUniforms = useMemo(
    () => ({
      uIntensity: { value: 0 },
    }),
    [],
  )

  useEffect(() => {
    journeyTimelineRef.current.phase = 'departure'
    journeyTimelineRef.current.time = 0

    const flashGeo = flashGeoRef.current
    const flashMat = flashMatRef.current

    return () => {
      flashGeo?.dispose()
      flashMat?.dispose()
      if (usePortfolioStore.getState().act < 5) {
        camera.position.set(0, 0, 6)
        camera.fov = BASE_FOV
        camera.updateProjectionMatrix()
        camera.lookAt(ORIGIN_LOOK_AT)
      }
    }
  }, [camera])

  useFrame((_, delta) => {
    const dt = Math.min(delta, 0.1)
    elapsedRef.current = Math.min(DIVE_END, elapsedRef.current + dt)
    const t = elapsedRef.current
    journeyTimelineRef.current.time = t

    if (!startQuatCapturedRef.current) {
      startQuatCapturedRef.current = true
      START_QUAT.copy(camera.quaternion)
    }

    let nextPhase = 'departure'
    if (t >= ARRIVAL_END) {
      nextPhase = 'dive'
    } else if (t >= WARP_END) {
      nextPhase = 'arrival'
    } else if (t >= DEPARTURE_END) {
      nextPhase = 'warp'
    }

    if (nextPhase !== phaseRef.current) {
      phaseRef.current = nextPhase
      journeyTimelineRef.current.phase = nextPhase
      usePortfolioStore.getState().setJourneyPhase(nextPhase)
    }

    // Departure (0-1.0s): smoothly turn camera toward the distant upper-right galaxy
    if (t <= DEPARTURE_END) {
      const progress = Math.min(1, t / DEPARTURE_END)
      const eased = easeInOutCubic(progress)

      SCRATCH_MATRIX.lookAt(camera.position, galaxyTargetRef.current, UP_VECTOR)
      TARGET_QUAT.setFromRotationMatrix(SCRATCH_MATRIX)

      camera.quaternion.slerpQuaternions(START_QUAT, TARGET_QUAT, eased)
      if (flashMeshRef.current) flashMeshRef.current.visible = false
      return
    }

    // Keep camera aimed at the target galaxy
    SCRATCH_MATRIX.lookAt(camera.position, galaxyTargetRef.current, UP_VECTOR)
    camera.quaternion.setFromRotationMatrix(SCRATCH_MATRIX)

    // Warp (1.0-3.0s): trigger warp rumble and widen camera FOV from 45 -> 85
    if (t < WARP_END) {
      if (!warpAudioTriggeredRef.current) {
        warpAudioTriggeredRef.current = true
        spaceAudio.startWarpRumble(2.0)
      }

      const warpProgress = Math.min(
        1,
        (t - DEPARTURE_END) / (WARP_END - DEPARTURE_END),
      )
      const fovEased = easeInOutCubic(warpProgress)
      const nextFov = THREE.MathUtils.lerp(BASE_FOV, PEAK_WARP_FOV, fovEased)
      if (Math.abs(camera.fov - nextFov) > 0.001) {
        camera.fov = nextFov
        camera.updateProjectionMatrix()
      }
      if (flashMeshRef.current) flashMeshRef.current.visible = false
      return
    }

    // 3.0s-3.4s: Arrival flash clears to darkness (#03050c) while FOV eases 85 -> 45
    const sinceArrival = t - WARP_END
    if (flashMeshRef.current && flashMatRef.current) {
      if (sinceArrival < ARRIVAL_FLASH_DURATION) {
        const norm = sinceArrival / ARRIVAL_FLASH_DURATION
        const flash = Math.exp(-6.5 * norm) * (1 - norm * norm)
        flashMeshRef.current.visible = true
        flashMatRef.current.uniforms.uIntensity.value = flash
      } else {
        flashMeshRef.current.visible = false
        flashMatRef.current.uniforms.uIntensity.value = 0
      }
    }

    if (t <= FOV_CALM_END) {
      const fovProgress = Math.min(
        1,
        sinceArrival / (FOV_CALM_END - WARP_END),
      )
      const fovCalm = easeOutCubic(fovProgress)
      const nextFov = THREE.MathUtils.lerp(PEAK_WARP_FOV, BASE_FOV, fovCalm)
      if (Math.abs(camera.fov - nextFov) > 0.001) {
        camera.fov = nextFov
        camera.updateProjectionMatrix()
      }
    } else if (Math.abs(camera.fov - BASE_FOV) > 0.001) {
      camera.fov = BASE_FOV
      camera.updateProjectionMatrix()
    }

    // 3.0s-4.0s: pull Arrival camera back ~25% from BASE_CAM_POS (-0.26 along sightline),
    // 4.5s-6.5s: drift slowly & weightily closer (-0.26 -> -0.15), then hold quietly until 6.8s,
    // 6.8s-8.8s: Dive forward and slightly downward into the outer spiral arm toward About planet.
    if (t < ARRIVAL_END) {
      let camFactor = 0
      if (t < DRIFT_START) {
        const pullbackProgress = Math.min(1, sinceArrival / 1.0)
        camFactor = -0.26 * easeOutCubic(pullbackProgress)
      } else {
        const driftProgress = Math.min(
          1,
          (t - DRIFT_START) / (DRIFT_HOLD_START - DRIFT_START),
        )
        const driftEased = easeInOutCubic(driftProgress)
        camFactor = THREE.MathUtils.lerp(-0.26, -0.15, driftEased)
      }
      DRIFT_CAM_POS.copy(BASE_CAM_POS).lerp(galaxyTargetRef.current, camFactor)
      camera.position.copy(DRIFT_CAM_POS)
      SCRATCH_MATRIX.lookAt(camera.position, galaxyTargetRef.current, UP_VECTOR)
      camera.quaternion.setFromRotationMatrix(SCRATCH_MATRIX)
      return
    }

    // Dive phase (6.8s-8.8s): glide forward & slightly downward into the outer arm
    const diveProgress = Math.min(
      1,
      (t - ARRIVAL_END) / (DIVE_END - ARRIVAL_END),
    )
    const diveEased = easeInOutCubic(diveProgress)

    DIVE_START_POS.copy(BASE_CAM_POS).lerp(galaxyTargetRef.current, -0.15)
    DRIFT_CAM_POS.lerpVectors(DIVE_START_POS, DIVE_END_POS, diveEased)
    // Gentle downward arc during the glide into the outer spiral arm
    DRIFT_CAM_POS.y -= Math.sin(diveProgress * Math.PI) * 0.95

    LOOK_AT_POS.lerpVectors(
      galaxyTargetRef.current,
      ABOUT_STOP_LOOKAT,
      diveEased,
    )
    camera.position.copy(DRIFT_CAM_POS)
    SCRATCH_MATRIX.lookAt(camera.position, LOOK_AT_POS, UP_VECTOR)
    camera.quaternion.setFromRotationMatrix(SCRATCH_MATRIX)

    // Fade in persistent TopNav during final 0.8s of the Dive
    if (!topNavShownRef.current && t >= TOP_NAV_REVEAL_TIME) {
      topNavShownRef.current = true
      usePortfolioStore.getState().setShowTopNav(true)
    }

    // Transition seamlessly into Part 3 (act = 5) at Dive completion
    if (!act5TriggeredRef.current && t >= DIVE_END - 0.001) {
      act5TriggeredRef.current = true
      usePortfolioStore.getState().setAct(5)
    }
  })

  return (
    <group name="act-4-scene">
      <WarpTunnel />
      <HeroGalaxy />

      {/* Soft white-violet arrival flash quad (0.35s decay at t = 3.0s) */}
      <mesh
        ref={flashMeshRef}
        visible={false}
        frustumCulled={false}
        renderOrder={999}
      >
        <planeGeometry ref={flashGeoRef} args={[2, 2]} />
        <shaderMaterial
          ref={flashMatRef}
          uniforms={flashUniforms}
          vertexShader={arrivalFlashVertexShader}
          fragmentShader={arrivalFlashFragmentShader}
          transparent
          depthTest={false}
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </mesh>
    </group>
  )
}
