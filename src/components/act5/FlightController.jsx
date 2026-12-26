import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import {
  activityFocusTargetRef,
  departureAutoPlayRef,
  departureProgressRef,
  educationFocusTargetRef,
  educationMissionRef,
  scrollProgressRef,
  skillsFocusTargetRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'
import {
  buildDepartureWarpedLut,
  createDepartureCurve,
  DEPARTURE_PHASE4_START,
  DEPARTURE_PHASE5_END,
  DEPARTURE_PHASE5_START,
  DEPARTURE_PHASES,
  HOME_GALAXY_POS,
  sampleDepartureProbePose,
  smoothstep,
} from './departurePath'
import {
  DEPARTURE_AUTOPLAY_RATE,
  DEPARTURE_TOUCH_SENSITIVITY,
  DEPARTURE_WHEEL_SENSITIVITY,
} from '../../utils/departureTimeline'
import {
  createFlightCurves,
  FLIGHT_STOPS,
  SECTION_IDS,
  STOP_BY_ID,
} from '../../config/flightStops'
import { getPrefersReducedMotion } from '../../utils/reducedMotion'

const BASE_FOV = 45
const SLINGSHOT_BURN_FOV = 60
const RELEASE_CHASE_FOV = 75
const WORMHOLE_PEAK_FOV = 94
const EXIT_SIDE_FOV = 54
const REAR_CAM_FOV = 52
const MAX_SCROLL = 2.0
// Contact rest framing offsets (dead-center on BH x=58.0 with open bottom corners; eased back to 0 before Departure slingshot)
const CONTACT_REST_X_OFFSET = -3.48  // 61.48 - 3.48 = 58.00 -> dead center on Black Hole sectionPos.x
const CONTACT_REST_Y_OFFSET = -0.85  // Gentle upward framing lift leaving bottom ~220px corner zones dark & clear
const CONTACT_REST_Z_OFFSET = 4.5    // D = 18.5 + 4.5 = 23.0 -> symmetrical ~56% width commanding center frame
const PHASE3_FOLLOW_CAM = new THREE.Vector3(62.8, 10.1, -168.5)
const PHASE3_FOLLOW_LOOK = new THREE.Vector3(63.4, 11.2, -180.6)
const REAR_CAM_LOOK = STOP_BY_ID.contact.sectionPos.clone().lerp(HOME_GALAXY_POS, 0.36)
const PROBE_POS_SCRATCH = new THREE.Vector3()
const PROBE_QUAT_SCRATCH = new THREE.Quaternion()
const PROBE_TAN_SCRATCH = new THREE.Vector3()
const TO_BH_SCRATCH = new THREE.Vector3()
const BH_RIGHT_SCRATCH = new THREE.Vector3()
const BH_UP_SCRATCH = new THREE.Vector3()
const PROBE_LOCAL_UP_SCRATCH = new THREE.Vector3()
const PROBE_LOCAL_RIGHT_SCRATCH = new THREE.Vector3()
const CHASE_POS_SCRATCH = new THREE.Vector3()
const CHASE_LOOK_SCRATCH = new THREE.Vector3()
const EXIT_ANCHOR_POS = new THREE.Vector3()
const EXIT_ANCHOR_TAN = new THREE.Vector3()
const EXIT_SIDE_RIGHT = new THREE.Vector3()
const EXIT_SIDE_CAM = new THREE.Vector3()
const EXIT_SIDE_LOOK = new THREE.Vector3()

// Unconditionally stable semi-implicit critically-damped spring step (omega ~ 16.5 => ~0.12s lag)
function stepSpringScalar(state, target, omega, dt) {
  const wdt = omega * dt
  const w2dt = omega * wdt
  const detInv = 1.0 / (1.0 + 2.0 * wdt + w2dt * dt)
  const newV = (state.vel + w2dt * (target - state.val)) * detInv
  const newX = state.val + dt * newV
  state.val = newX
  state.vel = newV
  return newX
}

function stepSpringVec3(pos, vel, target, omega, dt) {
  const wdt = omega * dt
  const w2dt = omega * wdt
  const detInv = 1.0 / (1.0 + 2.0 * wdt + w2dt * dt)

  vel.x = (vel.x + w2dt * (target.x - pos.x)) * detInv
  vel.y = (vel.y + w2dt * (target.y - pos.y)) * detInv
  vel.z = (vel.z + w2dt * (target.z - pos.z)) * detInv

  pos.x += dt * vel.x
  pos.y += dt * vel.y
  pos.z += dt * vel.z
}

const UP_VECTOR = new THREE.Vector3(0, 1, 0)
const CAM_POS_SCRATCH = new THREE.Vector3()
const LOOK_AT_SCRATCH = new THREE.Vector3()
const FORWARD_SCRATCH = new THREE.Vector3()
const RIGHT_SCRATCH = new THREE.Vector3()
const UP_SCRATCH = new THREE.Vector3()
const SCRATCH_MATRIX = new THREE.Matrix4()
const ZERO_VEC = new THREE.Vector3(0, 0, 0)

export default function FlightController() {
  const camera = useThree((state) => state.camera)
  const targetScrollProgress = usePortfolioStore(
    (state) => state.targetScrollProgress,
  )

  const { cameraCurve, lookCurve } = useMemo(() => createFlightCurves(), [])
  const departureCurve = useMemo(() => createDepartureCurve(), [])
  const warpedLut = useMemo(() => buildDepartureWarpedLut(512, departureCurve), [departureCurve])

  // Phase 4 -> Phase 6 chase camera spline (positions camera on +Z side so BH stays cleanly lower-left)
  const chaseCamCurve = useMemo(
    () =>
      new THREE.CatmullRomCurve3(
        [
          PHASE3_FOLLOW_CAM.clone(),              // 0.39
          new THREE.Vector3(73.0, 17.5, -155.5),  // 0.45: Release mid
          new THREE.Vector3(94.5, 27.5, -148.0),  // 0.52: Release end
          new THREE.Vector3(121.0, 39.5, -145.0), // 0.61+
        ],
        false,
        'centripetal',
        0.5,
      ),
    [],
  )

  const chaseLookCurve = useMemo(
    () =>
      new THREE.CatmullRomCurve3(
        [
          PHASE3_FOLLOW_LOOK.clone(),             // 0.31
          new THREE.Vector3(67.6, 12.0, -186.0),  // 0.38 (BH cleanly framed lower-left, Probe upper-right)
          new THREE.Vector3(84.2, 20.4, -180.0),  // 0.47 (BH ~50u back lower-left, Probe upper-right)
          new THREE.Vector3(132.5, 42.5, -162.0), // 0.56+ (cut back to forward chase)
        ],
        false,
        'centripetal',
        0.5,
      ),
    [],
  )

  const scrollTargetRef = useRef(0)
  const scrollCurrentRef = useRef(0)
  const detentLockUntilRef = useRef(0)
  const lastTouchYRef = useRef(null)
  const parallaxXRef = useRef(0)
  const parallaxYRef = useRef(0)
  const focusCamOffsetRef = useRef(new THREE.Vector3())
  const focusLookOffsetRef = useRef(new THREE.Vector3())
  const lastSectionIdxRef = useRef(0)

  // Critically-damped cinema chase camera spring state (~0.12s trail lag, zero React re-renders)
  const springCamPosRef = useRef(new THREE.Vector3())
  const springCamVelRef = useRef(new THREE.Vector3())
  const springLookPosRef = useRef(new THREE.Vector3())
  const springLookVelRef = useRef(new THREE.Vector3())
  const springRollRef = useRef({ val: 0, vel: 0 })
  const springActiveRef = useRef(false)
  const prevDepForSpringRef = useRef(0)
  const prevLookBackRef = useRef(false)

  // Initialize camera smoothly at Stop 0 (About) without snapping
  useEffect(() => {
    scrollTargetRef.current = 0
    scrollCurrentRef.current = 0
    scrollProgressRef.current = 0
    departureProgressRef.current = 0
    departureAutoPlayRef.current = false
    lastSectionIdxRef.current = 0

    cameraCurve.getPoint(0, CAM_POS_SCRATCH)
    lookCurve.getPoint(0, LOOK_AT_SCRATCH)
    camera.position.copy(CAM_POS_SCRATCH)
    SCRATCH_MATRIX.lookAt(camera.position, LOOK_AT_SCRATCH, UP_VECTOR)
    camera.quaternion.setFromRotationMatrix(SCRATCH_MATRIX)
  }, [camera, cameraCurve, lookCurve])

  // Sync TopNav section jump clicks & departure triggers into target scroll ref
  useEffect(() => {
    if (targetScrollProgress === null) return
    const clamped = THREE.MathUtils.clamp(
      targetScrollProgress,
      0,
      MAX_SCROLL,
    )
    if (getPrefersReducedMotion()) {
      if (clamped > 1.01) {
        scrollTargetRef.current = 1.96
        scrollCurrentRef.current = 1.96
      } else if (scrollCurrentRef.current > 1.05 && clamped <= 1.0) {
        scrollTargetRef.current = clamped
        scrollCurrentRef.current = clamped
      } else {
        scrollTargetRef.current = clamped
      }
    } else {
      scrollTargetRef.current = clamped
    }
    usePortfolioStore.getState().setTargetScrollProgress(null)
  }, [targetScrollProgress])

  // Wheel, touch drag, and keyboard scroll controls with Modal Scroll Lock
  useEffect(() => {
    const interruptEducationIntro = () => {
      if (educationMissionRef.current.introActive) {
        educationMissionRef.current.introActive = false
        educationMissionRef.current.introInterrupted = true
        educationMissionRef.current.introStageIdx = null
        educationMissionRef.current.docked = true
        educationMissionRef.current.cardOpacity = [1, 1, 1]
      }
    }

    const computeNextScroll = (prev, rawDelta, direction) => {
      let next = THREE.MathUtils.clamp(prev + rawDelta, 0, MAX_SCROLL)
      if (getPrefersReducedMotion()) {
        if (prev <= 1.005 && next > 1.005) {
          scrollCurrentRef.current = 1.96
          return 1.96
        }
        if (prev >= 1.90 && direction < 0) {
          scrollCurrentRef.current = 1.0
          detentLockUntilRef.current = performance.now() + 450
          return 1.0
        }
      }
      const now = performance.now()
      if (prev > 1.0005 && next <= 1.0) {
        next = 1.0
        detentLockUntilRef.current = now + 450
      } else if (prev <= 1.0 && direction < 0 && now < detentLockUntilRef.current) {
        next = 1.0
      }
      return next
    }

    const handleWheel = (event) => {
      if (usePortfolioStore.getState().selectedPlanet !== null) return
      if (Math.abs(event.deltaY) > 0.5) {
        interruptEducationIntro()
        departureAutoPlayRef.current = false
      }
      const clampedDelta =
        Math.sign(event.deltaY) * Math.min(Math.abs(event.deltaY), 120)
      // ~55s relaxed cinematic scroll pacing inside The Departure (normal Stops 0-5 speed unchanged)
      const sensitivity = scrollTargetRef.current >= 1.0 ? DEPARTURE_WHEEL_SENSITIVITY : 0.00048
      scrollTargetRef.current = computeNextScroll(
        scrollTargetRef.current,
        clampedDelta * sensitivity,
        event.deltaY,
      )
    }

    const handleTouchStart = (event) => {
      if (event.touches.length !== 1) return
      lastTouchYRef.current = event.touches[0].clientY
    }

    const handleTouchMove = (event) => {
      if (usePortfolioStore.getState().selectedPlanet !== null) return
      if (event.touches.length !== 1 || lastTouchYRef.current === null) return
      const currentY = event.touches[0].clientY
      const deltaY = lastTouchYRef.current - currentY
      lastTouchYRef.current = currentY
      if (Math.abs(deltaY) > 1) {
        interruptEducationIntro()
        departureAutoPlayRef.current = false
      }
      const touchSensitivity = scrollTargetRef.current >= 1.0 ? DEPARTURE_TOUCH_SENSITIVITY : 0.0014
      scrollTargetRef.current = computeNextScroll(
        scrollTargetRef.current,
        deltaY * touchSensitivity,
        deltaY,
      )
    }

    const handleTouchEnd = () => {
      lastTouchYRef.current = null
    }

    const handleKeyDown = (event) => {
      if (usePortfolioStore.getState().selectedPlanet !== null) return
      const tag = event.target?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return

      let step = 0
      if (event.key === 'ArrowDown' || event.key === 'PageDown') step = 0.06
      else if (event.key === 'ArrowUp' || event.key === 'PageUp') step = -0.06
      if (step === 0) return

      interruptEducationIntro()
      departureAutoPlayRef.current = false
      scrollTargetRef.current = computeNextScroll(
        scrollTargetRef.current,
        step,
        step,
      )
    }

    window.addEventListener('wheel', handleWheel, { passive: true })
    window.addEventListener('touchstart', handleTouchStart, { passive: true })
    window.addEventListener('touchmove', handleTouchMove, { passive: true })
    window.addEventListener('touchend', handleTouchEnd, { passive: true })
    window.addEventListener('touchcancel', handleTouchEnd, { passive: true })
    window.addEventListener('keydown', handleKeyDown)

    return () => {
      window.removeEventListener('wheel', handleWheel)
      window.removeEventListener('touchstart', handleTouchStart)
      window.removeEventListener('touchmove', handleTouchMove)
      window.removeEventListener('touchend', handleTouchEnd)
      window.removeEventListener('touchcancel', handleTouchEnd)
      window.removeEventListener('keydown', handleKeyDown)
    }
  }, [])

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.1)
    const {
      act,
      selectedPlanet,
      focusedConstellation,
      focusedActivityMonth,
      focusedEducationStage,
    } = usePortfolioStore.getState()

    // Pause camera flight updates when a project modal is open
    if (selectedPlanet !== null) return

    // Gentle auto-scroll when "Begin departure ↓" is active (~55s pace; stops on manual scroll or Slingshot end)
    if (departureAutoPlayRef.current && act === 5) {
      scrollTargetRef.current = Math.min(1 + DEPARTURE_PHASES.SLINGSHOT[1], scrollTargetRef.current + dt * DEPARTURE_AUTOPLAY_RATE)
      if (scrollTargetRef.current >= 1 + DEPARTURE_PHASES.SLINGSHOT[1]) {
        departureAutoPlayRef.current = false
      }
    }

    scrollCurrentRef.current = THREE.MathUtils.damp(
      scrollCurrentRef.current,
      scrollTargetRef.current,
      4.2,
      dt,
    )
    const rawU = THREE.MathUtils.clamp(scrollCurrentRef.current, 0, MAX_SCROLL)
    const u = Math.min(1, rawU)
    const dep = THREE.MathUtils.clamp(rawU - 1.0, 0, 1)
    scrollProgressRef.current = u
    departureProgressRef.current = dep

    const reducedMotion = getPrefersReducedMotion()

    // Slingshot burn FOV (45 -> 60 across 0.18..0.21), Release/Planet (60 -> 72 across 0.21..0.42),
    // Rear Camera cut (52 deg across 0.42..0.48), Wormhole (72 -> 98 across 0.68..0.80)
    const burnCamT = reducedMotion ? 0 : smoothstep(0.155, DEPARTURE_PHASE4_START, dep)
    const releaseT = reducedMotion
      ? 0
      : THREE.MathUtils.clamp(
        (dep - DEPARTURE_PHASE4_START) / (DEPARTURE_PHASE5_START - DEPARTURE_PHASE4_START),
        0,
        1,
      )
    const isLookBack = !reducedMotion && dep >= DEPARTURE_PHASE5_START && dep < DEPARTURE_PHASE5_END

    if (act === 5) {
      let targetFov = BASE_FOV
      if (!reducedMotion) {
        if (isLookBack) {
          targetFov = REAR_CAM_FOV
        } else if (dep >= DEPARTURE_PHASES.UNIVERSE_EDGE[0]) {
          // Settle from wormhole exit FOV smoothly into crisp wide 3/4 side shot (54 deg)
        const exitFovT = smoothstep(DEPARTURE_PHASES.UNIVERSE_EDGE[0], 0.822, dep)
        targetFov = THREE.MathUtils.lerp(RELEASE_CHASE_FOV, EXIT_SIDE_FOV, exitFovT)
        } else if (dep >= DEPARTURE_PHASES.WORMHOLE[0]) {
          const whIn = smoothstep(DEPARTURE_PHASES.WORMHOLE[0], 0.72, dep)
          const whOut = 1.0 - smoothstep(0.775, DEPARTURE_PHASES.WORMHOLE[1], dep)
          targetFov = RELEASE_CHASE_FOV + (WORMHOLE_PEAK_FOV - RELEASE_CHASE_FOV) * (whIn * whOut)
        } else if (dep >= DEPARTURE_PHASE5_END) {
          targetFov = RELEASE_CHASE_FOV
        } else if (dep >= DEPARTURE_PHASE4_START) {
          const chaseFovT = smoothstep(DEPARTURE_PHASE4_START, 0.36, dep)
          targetFov = SLINGSHOT_BURN_FOV + (RELEASE_CHASE_FOV - SLINGSHOT_BURN_FOV) * chaseFovT
        } else if (dep > 0.18) {
          targetFov = BASE_FOV + (SLINGSHOT_BURN_FOV - BASE_FOV) * burnCamT
        }
      }
      if (Math.abs(camera.fov - targetFov) > 0.01) {
        camera.fov = targetFov
        camera.updateProjectionMatrix()
      }
    }

    const skillsT = FLIGHT_STOPS[1].t
    const activityT = FLIGHT_STOPS[3].t
    const educationT = FLIGHT_STOPS[4].t

    // Auto-clear constellation zoom when user scrolls away from Stop 1
    if (focusedConstellation !== null && Math.abs(u - skillsT) > 0.08) {
      usePortfolioStore.getState().setFocusedConstellation(null)
    }

    // Auto-clear Orbit of Work month zoom when user scrolls away from Stop 3
    if (focusedActivityMonth !== null && Math.abs(u - activityT) > 0.08) {
      usePortfolioStore.getState().setFocusedActivityMonth(null)
    }

    // Auto-clear Stellar Nursery focus/intro when user scrolls away from Stop 4
    if (Math.abs(u - educationT) > 0.08) {
      if (focusedEducationStage !== null) {
        usePortfolioStore.getState().setFocusedEducationStage(null)
      }
      if (educationMissionRef.current.introActive) {
        educationMissionRef.current.introActive = false
        educationMissionRef.current.introStageIdx = null
        educationMissionRef.current.cardOpacity = [1, 1, 1]
      }
      educationFocusTargetRef.current.camOffset.set(0, 0, 0)
      educationFocusTargetRef.current.lookOffset.set(0, 0, 0)
    }

    // Update activeSection ONLY when the nearest stop index changes
    const nearestIdx = Math.min(
      SECTION_IDS.length - 1,
      Math.max(0, Math.round(u * (SECTION_IDS.length - 1))),
    )
    if (nearestIdx !== lastSectionIdxRef.current) {
      lastSectionIdxRef.current = nearestIdx
      usePortfolioStore.getState().setActiveSection(SECTION_IDS[nearestIdx])
    }

    // Uniform curve sampling guarantees t = 0.0, 0.2, 0.4, 0.6, 0.8, 1.0 hits exact stop coordinates;
    // past Stop 5: Phase 3 ignition follow (0.26..0.31), Phase 4 release chase (0.31..0.47 & 0.54+),
    // and Phase 5 Voyager Look Back cut behind ProbeJP01's dish (0.47..0.54)
    cameraCurve.getPoint(u, CAM_POS_SCRATCH)
    lookCurve.getPoint(u, LOOK_AT_SCRATCH)
    // Center Black Hole + accretion disc symmetrically at CONTACT rest (with open bottom corners),
    // and smoothly return offsets to 0 before the Act 5 / Departure slingshot.
    if (!isLookBack && u > 0.84 && dep < 0.095) {
      const restEnter = smoothstep(0.84, 0.995, u)
      const restExit = 1.0 - smoothstep(0.008, 0.095, dep)
      const restWeight = restEnter * restExit
      const dx = CONTACT_REST_X_OFFSET * restWeight
      CAM_POS_SCRATCH.x += dx
      LOOK_AT_SCRATCH.x += dx
      if (state.size.width >= 768) {
        const dy = CONTACT_REST_Y_OFFSET * restWeight
        const dz = CONTACT_REST_Z_OFFSET * restWeight
        CAM_POS_SCRATCH.y += dy
        LOOK_AT_SCRATCH.y += dy
        CAM_POS_SCRATCH.z += dz
      }
    }
    if (isLookBack) {
      sampleDepartureProbePose(
        departureCurve,
        warpedLut,
        dep,
        state.clock.elapsedTime,
        PROBE_POS_SCRATCH,
        PROBE_QUAT_SCRATCH,
        PROBE_TAN_SCRATCH,
      )
      TO_BH_SCRATCH.subVectors(STOP_BY_ID.contact.sectionPos, PROBE_POS_SCRATCH).normalize()
      BH_RIGHT_SCRATCH.crossVectors(TO_BH_SCRATCH, UP_VECTOR).normalize()
      BH_UP_SCRATCH.crossVectors(BH_RIGHT_SCRATCH, TO_BH_SCRATCH).normalize()

      // Dish center in Probe world space (scaled 1.98)
      FORWARD_SCRATCH.set(0, 0.317, 0.327).applyQuaternion(PROBE_QUAT_SCRATCH).add(PROBE_POS_SCRATCH)

      // Place Rear Camera ahead & up-right of the High-Gain Dish so concave dish sits lower-left,
      // main bus stays mostly cropped behind/below bottom-left edge, and Science Boom crosses diagonally
      CAM_POS_SCRATCH.copy(FORWARD_SCRATCH)
        .addScaledVector(TO_BH_SCRATCH, -1.15)
        .addScaledVector(BH_RIGHT_SCRATCH, 0.78)
        .addScaledVector(BH_UP_SCRATCH, 0.42)
      LOOK_AT_SCRATCH.copy(REAR_CAM_LOOK)
    } else if (!reducedMotion && dep >= DEPARTURE_PHASE4_START) {
      sampleDepartureProbePose(
        departureCurve,
        warpedLut,
        dep,
        state.clock.elapsedTime,
        PROBE_POS_SCRATCH,
        PROBE_QUAT_SCRATCH,
        PROBE_TAN_SCRATCH,
      )
      const camDep = Math.min(dep, 0.785)
      if (dep > 0.785) {
        // Hold camera sightline locked along 0.785 during Phase 8 Last Light recession so probe shrinks to a pinpoint
        sampleDepartureProbePose(
          departureCurve,
          warpedLut,
          0.785,
          state.clock.elapsedTime,
          PROBE_POS_SCRATCH,
          PROBE_QUAT_SCRATCH,
          PROBE_TAN_SCRATCH,
        )
      }

      // Commanding cinema chase distance so sculpted Ranger shuttle spans ~18-24% viewport height
      // throughout the cosmic voyage (showing faceted hull, swept delta wings, and twin blue-white plumes)
      const fovRad = THREE.MathUtils.degToRad(camera.fov)
      const tanHalfFov = Math.tan(fovRad * 0.5)
      const closeUpT = smoothstep(DEPARTURE_PHASE4_START, 0.26, camDep)
      const chaseDist = THREE.MathUtils.lerp(4.9, 4.0, closeUpT)

      // Subtle thruster/bank swing-wide lag offset
      PROBE_LOCAL_UP_SCRATCH.set(0, 1, 0).applyQuaternion(PROBE_QUAT_SCRATCH)
      PROBE_LOCAL_RIGHT_SCRATCH.set(1, 0, 0).applyQuaternion(PROBE_QUAT_SCRATCH)
      const bankSin = THREE.MathUtils.clamp(PROBE_LOCAL_UP_SCRATCH.x, -0.35, 0.35)
      const burnBoost = smoothstep(0.145, 0.175, dep) * (1.0 - smoothstep(0.215, 0.255, dep))
      const swingBack = burnBoost * 0.72 + Math.abs(bankSin) * 0.72
      const swingSide = -bankSin * 0.52

      TO_BH_SCRATCH.subVectors(STOP_BY_ID.contact.sectionPos, PROBE_POS_SCRATCH).normalize()
      BH_RIGHT_SCRATCH.crossVectors(PROBE_TAN_SCRATCH, UP_VECTOR)
      if (BH_RIGHT_SCRATCH.lengthSq() < 1e-5) BH_RIGHT_SCRATCH.set(1, 0, 0)
      else BH_RIGHT_SCRATCH.normalize()
      BH_UP_SCRATCH.crossVectors(BH_RIGHT_SCRATCH, PROBE_TAN_SCRATCH).normalize()

      const bhFrameWeight = 1.0 - smoothstep(0.38, 0.48, camDep)
      CHASE_POS_SCRATCH.copy(PROBE_POS_SCRATCH)
        .addScaledVector(PROBE_TAN_SCRATCH, -(chaseDist + swingBack))
        .addScaledVector(BH_RIGHT_SCRATCH, (1.35 * bhFrameWeight + 0.92 * (1 - bhFrameWeight)) + swingSide)
        .addScaledVector(BH_UP_SCRATCH, 1.48 * bhFrameWeight + 1.05 * (1 - bhFrameWeight))

      // Center shuttle cleanly inside wormhole throat (0.68 -> 0.80)
      const thirdsWeight = 1.0 - smoothstep(DEPARTURE_PHASE5_END, 0.56, dep)
      const whCenterFade = 1.0 - smoothstep(0.675, 0.705, dep)
      const ndcTargetX = (0.16 * thirdsWeight + 0.03 * (1.0 - thirdsWeight)) * whCenterFade
      const ndcTargetY = (0.08 * thirdsWeight + 0.01 * (1.0 - thirdsWeight)) * whCenterFade

      FORWARD_SCRATCH.subVectors(PROBE_POS_SCRATCH, CHASE_POS_SCRATCH)
      const distP = Math.max(1.0, FORWARD_SCRATCH.length())
      FORWARD_SCRATCH.divideScalar(distP)
      RIGHT_SCRATCH.crossVectors(FORWARD_SCRATCH, UP_VECTOR).normalize()
      UP_SCRATCH.crossVectors(RIGHT_SCRATCH, FORWARD_SCRATCH).normalize()

      const halfH = distP * tanHalfFov
      const aspect = state.size.width / Math.max(1, state.size.height)
      const halfW = halfH * aspect

      CHASE_LOOK_SCRATCH.copy(PROBE_POS_SCRATCH)
        .addScaledVector(RIGHT_SCRATCH, -ndcTargetX * halfW)
        .addScaledVector(UP_SCRATCH, -ndcTargetY * halfH)

      const handoff = smoothstep(DEPARTURE_PHASE4_START, 0.29, dep)
      if (handoff < 0.999) {
        chaseCamCurve.getPointAt(releaseT, CAM_POS_SCRATCH)
        CAM_POS_SCRATCH.lerp(CHASE_POS_SCRATCH, handoff)
        LOOK_AT_SCRATCH.copy(CHASE_LOOK_SCRATCH)
      } else {
        CAM_POS_SCRATCH.copy(CHASE_POS_SCRATCH)
        LOOK_AT_SCRATCH.copy(CHASE_LOOK_SCRATCH)
      }

      // Wide cinematic 3/4 side swing on wormhole exit (0.80 -> 0.86), then frozen hold (0.86 -> 1.00)
      if (dep >= DEPARTURE_PHASES.UNIVERSE_EDGE[0]) {
        sampleDepartureProbePose(
          departureCurve,
          warpedLut,
          DEPARTURE_PHASES.UNIVERSE_EDGE[0],
          state.clock.elapsedTime,
          EXIT_ANCHOR_POS,
          PROBE_QUAT_SCRATCH,
          EXIT_ANCHOR_TAN,
        )
        EXIT_SIDE_RIGHT.crossVectors(EXIT_ANCHOR_TAN, UP_VECTOR)
        if (EXIT_SIDE_RIGHT.lengthSq() < 1e-5) EXIT_SIDE_RIGHT.set(0, 0, 1)
        else EXIT_SIDE_RIGHT.normalize()

        const centerX = EXIT_ANCHOR_POS.x
        const centerY = EXIT_ANCHOR_POS.y
        const centerZ = EXIT_ANCHOR_POS.z
        // True 3/4 rear-side vantage: ProbeJP01 crosses glowing left limb (~0.82) and recedes cleanly into right void
        EXIT_SIDE_CAM.set(centerX, centerY, centerZ)
          .addScaledVector(EXIT_SIDE_RIGHT, 11.2)
          .addScaledVector(EXIT_ANCHOR_TAN, -3.8)
          .addScaledVector(UP_VECTOR, 2.4)
        EXIT_SIDE_LOOK.set(centerX, centerY, centerZ)
          .addScaledVector(EXIT_ANCHOR_TAN, 9.5)

        const swingT = smoothstep(DEPARTURE_PHASES.UNIVERSE_EDGE[0], 0.822, dep)
        CAM_POS_SCRATCH.lerp(EXIT_SIDE_CAM, swingT)
        LOOK_AT_SCRATCH.lerp(EXIT_SIDE_LOOK, swingT)
      }
    } else if (burnCamT > 0.0001) {
      // Smoothly blend Slingshot end into Release's commanding chase frame for seamless 0.39 handoff
      CAM_POS_SCRATCH.lerp(PHASE3_FOLLOW_CAM, burnCamT)
      sampleDepartureProbePose(
        departureCurve,
        warpedLut,
        dep,
        state.clock.elapsedTime,
        PROBE_POS_SCRATCH,
        PROBE_QUAT_SCRATCH,
        PROBE_TAN_SCRATCH,
      )
      FORWARD_SCRATCH.subVectors(PROBE_POS_SCRATCH, PHASE3_FOLLOW_CAM)
      const distP = Math.max(1.0, FORWARD_SCRATCH.length())
      FORWARD_SCRATCH.divideScalar(distP)
      RIGHT_SCRATCH.crossVectors(FORWARD_SCRATCH, UP_VECTOR).normalize()
      UP_SCRATCH.crossVectors(RIGHT_SCRATCH, FORWARD_SCRATCH).normalize()
      const halfH = distP * Math.tan(THREE.MathUtils.degToRad(camera.fov) * 0.5)
      const halfW = halfH * (state.size.width / Math.max(1, state.size.height))
      TO_BH_SCRATCH.copy(PROBE_POS_SCRATCH)
        .addScaledVector(RIGHT_SCRATCH, -0.22 * halfW)
        .addScaledVector(UP_SCRATCH, -0.12 * halfH)
      LOOK_AT_SCRATCH.lerp(TO_BH_SCRATCH, burnCamT)
    }

    // Smoothly apply local camera offsets for Skills, Activity, or Education without corrupting global stops
    const isSkillsFocus =
      focusedConstellation !== null && Math.abs(u - skillsT) <= 0.08
    const isActivityFocus =
      focusedActivityMonth !== null && Math.abs(u - activityT) <= 0.08
    const isEducationFocus =
      Math.abs(u - educationT) <= 0.08 &&
      (focusedEducationStage !== null || educationMissionRef.current.introActive)
    const targetCamOff = isSkillsFocus
      ? skillsFocusTargetRef.current.camOffset
      : isActivityFocus
        ? activityFocusTargetRef.current.camOffset
        : isEducationFocus
          ? educationFocusTargetRef.current.camOffset
          : ZERO_VEC
    const targetLookOff = isSkillsFocus
      ? skillsFocusTargetRef.current.lookOffset
      : isActivityFocus
        ? activityFocusTargetRef.current.lookOffset
        : isEducationFocus
          ? educationFocusTargetRef.current.lookOffset
          : ZERO_VEC

    focusCamOffsetRef.current.x = THREE.MathUtils.damp(
      focusCamOffsetRef.current.x,
      targetCamOff.x,
      5.2,
      dt,
    )
    focusCamOffsetRef.current.y = THREE.MathUtils.damp(
      focusCamOffsetRef.current.y,
      targetCamOff.y,
      5.2,
      dt,
    )
    focusCamOffsetRef.current.z = THREE.MathUtils.damp(
      focusCamOffsetRef.current.z,
      targetCamOff.z,
      5.2,
      dt,
    )
    focusLookOffsetRef.current.x = THREE.MathUtils.damp(
      focusLookOffsetRef.current.x,
      targetLookOff.x,
      5.2,
      dt,
    )
    focusLookOffsetRef.current.y = THREE.MathUtils.damp(
      focusLookOffsetRef.current.y,
      targetLookOff.y,
      5.2,
      dt,
    )
    focusLookOffsetRef.current.z = THREE.MathUtils.damp(
      focusLookOffsetRef.current.z,
      targetLookOff.z,
      5.2,
      dt,
    )

    CAM_POS_SCRATCH.add(focusCamOffsetRef.current)
    LOOK_AT_SCRATCH.add(focusLookOffsetRef.current)

    // Subtle weighty pointer parallax along camera basis (settles cleanly at rest and softens out across Wake)
    const parallaxFade = 1 - THREE.MathUtils.smoothstep(dep, 0.04, 0.14)
    parallaxXRef.current = THREE.MathUtils.damp(
      parallaxXRef.current,
      state.pointer.x * 0.28 * parallaxFade,
      3.2,
      dt,
    )
    parallaxYRef.current = THREE.MathUtils.damp(
      parallaxYRef.current,
      state.pointer.y * 0.18 * parallaxFade,
      3.2,
      dt,
    )

    FORWARD_SCRATCH.subVectors(LOOK_AT_SCRATCH, CAM_POS_SCRATCH).normalize()
    RIGHT_SCRATCH.crossVectors(FORWARD_SCRATCH, UP_VECTOR).normalize()
    UP_SCRATCH.crossVectors(RIGHT_SCRATCH, FORWARD_SCRATCH).normalize()

    CAM_POS_SCRATCH.addScaledVector(RIGHT_SCRATCH, parallaxXRef.current)
    CAM_POS_SCRATCH.addScaledVector(UP_SCRATCH, parallaxYRef.current)

    // Maximum Overthrust Escape Burn camera shake (0.145 -> 0.245) & rising wormhole transit shake (0.68 -> 0.80)
    if (!reducedMotion && state.size.width >= 768) {
      const elapsed = state.clock.elapsedTime
      let shakeEnv = 0
      if (dep >= 0.145 && dep <= 0.245) {
        const up = smoothstep(0.145, 0.165, dep)
        const down = 1.0 - smoothstep(0.212, 0.245, dep)
        shakeEnv = up * down * 0.072
      } else if (dep >= DEPARTURE_PHASES.WORMHOLE[0] && dep <= DEPARTURE_PHASES.WORMHOLE[1]) {
        const whShakeIn = smoothstep(DEPARTURE_PHASES.WORMHOLE[0], 0.725, dep)
        const whShakeOut = 1.0 - smoothstep(0.772, DEPARTURE_PHASES.WORMHOLE[1], dep)
        shakeEnv = whShakeIn * whShakeOut * 0.068
      }
      if (shakeEnv > 0.0005) {
        const sx = (Math.sin(elapsed * 47.3) * 0.62 + Math.cos(elapsed * 89.1) * 0.38) * shakeEnv
        const sy = (Math.cos(elapsed * 59.7) * 0.62 + Math.sin(elapsed * 83.9) * 0.38) * shakeEnv
        CAM_POS_SCRATCH.addScaledVector(RIGHT_SCRATCH, sx)
        CAM_POS_SCRATCH.addScaledVector(UP_SCRATCH, sy)
      }
    }

    // Apply critically-damped cinema spring lag (~0.12s trail) during chase & ignition burn;
    // cut crisply into/out of Rear Cam (isLookBack), hold rock-steady past 0.83, and normal Stop 0-5 scrolling
    const useChaseSpring = !reducedMotion && !isLookBack && dep < 0.845 && (burnCamT > 0.001 || dep >= DEPARTURE_PHASE4_START)
    const depJump = Math.abs(dep - prevDepForSpringRef.current) > 0.06
    const lookBackEdge = isLookBack !== prevLookBackRef.current
    prevDepForSpringRef.current = dep
    prevLookBackRef.current = isLookBack

    if (useChaseSpring) {
      if (!springActiveRef.current || lookBackEdge || depJump) {
        springCamPosRef.current.copy(CAM_POS_SCRATCH)
        springCamVelRef.current.set(0, 0, 0)
        springLookPosRef.current.copy(LOOK_AT_SCRATCH)
        springLookVelRef.current.set(0, 0, 0)
        springRollRef.current.val = 0
        springRollRef.current.vel = 0
        springActiveRef.current = true
      } else {
        // omega = 16.5 => critically-damped ~0.12s lag behind probe banking and ignition thrust
        stepSpringVec3(springCamPosRef.current, springCamVelRef.current, CAM_POS_SCRATCH, 16.5, dt)
        stepSpringVec3(springLookPosRef.current, springLookVelRef.current, LOOK_AT_SCRATCH, 18.0, dt)
      }
      camera.position.copy(springCamPosRef.current)
      SCRATCH_MATRIX.lookAt(camera.position, springLookPosRef.current, UP_VECTOR)
      camera.quaternion.setFromRotationMatrix(SCRATCH_MATRIX)

      // Subtle trailing bank roll echoing ProbeJP01's roll (±15°) without tilting the Rear Cam horizon
      PROBE_LOCAL_UP_SCRATCH.set(0, 1, 0).applyQuaternion(PROBE_QUAT_SCRATCH)
      const targetBankRoll = THREE.MathUtils.clamp(-PROBE_LOCAL_UP_SCRATCH.x * 0.14, -0.09, 0.09)
      const rollAngle = stepSpringScalar(springRollRef.current, targetBankRoll, 13.5, dt)
      if (Math.abs(rollAngle) > 0.0005) {
        FORWARD_SCRATCH.set(0, 0, -1).applyQuaternion(camera.quaternion)
        PROBE_QUAT_SCRATCH.setFromAxisAngle(FORWARD_SCRATCH, rollAngle)
        camera.quaternion.premultiply(PROBE_QUAT_SCRATCH)
      }
    } else {
      springActiveRef.current = false
      camera.position.copy(CAM_POS_SCRATCH)
      SCRATCH_MATRIX.lookAt(camera.position, LOOK_AT_SCRATCH, UP_VECTOR)
      camera.quaternion.setFromRotationMatrix(SCRATCH_MATRIX)
    }
  })

  return null
}
