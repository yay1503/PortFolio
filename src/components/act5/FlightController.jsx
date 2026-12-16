import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import {
  activityFocusTargetRef,
  educationFocusTargetRef,
  educationMissionRef,
  plungeProgressRef,
  prefersReducedMotion,
  replayReturnActiveRef,
  scrollProgressRef,
  skillsFocusTargetRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'
import {
  createFlightCurves,
  FLIGHT_STOPS,
  SECTION_IDS,
  STOP_BY_ID,
} from '../../config/flightStops'

const BASE_FOV = 45
const WHIRLPOOL_FOV = 110
const PEAK_HORIZON_FOV = 118
const PLUNGE_SCROLL_SPAN = 1.0
const MAX_SCROLL = 1.0 + PLUNGE_SCROLL_SPAN
// D ~ 111 units -> diameter of horizon sphere = 3.22 / (111.15 * tan(22.5)) = ~7.0% of viewport height
const ENDING_A_CAM_POS = new THREE.Vector3(58.0, 8.8, -71.0)
const ENDING_A_LOOK_AT = new THREE.Vector3(58.0, 3.0, -182.0)

const UP_VECTOR = new THREE.Vector3(0, 1, 0)
const CAMERA_Z_AXIS = new THREE.Vector3(0, 0, -1)
const CAM_POS_SCRATCH = new THREE.Vector3()
const LOOK_AT_SCRATCH = new THREE.Vector3()
const FORWARD_SCRATCH = new THREE.Vector3()
const RIGHT_SCRATCH = new THREE.Vector3()
const UP_SCRATCH = new THREE.Vector3()
const SCRATCH_MATRIX = new THREE.Matrix4()
const ROLL_QUAT_SCRATCH = new THREE.Quaternion()
const ZERO_VEC = new THREE.Vector3(0, 0, 0)

export default function FlightController() {
  const camera = useThree((state) => state.camera)
  const targetScrollProgress = usePortfolioStore(
    (state) => state.targetScrollProgress,
  )

  const { cameraCurve, lookCurve } = useMemo(() => createFlightCurves(), [])
    const plungeCamCurve = useMemo(() => {
    const contactCam = STOP_BY_ID.contact.cameraPos
    return new THREE.CatmullRomCurve3(
      [
        contactCam.clone(),
        new THREE.Vector3(59.2, 7.8, -166.2),
        new THREE.Vector3(58.6, 10.6, -170.8),
        new THREE.Vector3(58.4, 12.1, -175.6),
        new THREE.Vector3(58.2, 10.9, -177.2),
        new THREE.Vector3(58.05, 8.9, -178.7),
      ],
      false,
      'centripetal',
      0.5,
    )
  }, [])

  const scrollTargetRef = useRef(0)
  const scrollCurrentRef = useRef(0)
  const lastTouchYRef = useRef(null)
  const parallaxXRef = useRef(0)
  const parallaxYRef = useRef(0)
  const focusCamOffsetRef = useRef(new THREE.Vector3())
  const focusLookOffsetRef = useRef(new THREE.Vector3())
  const lastSectionIdxRef = useRef(0)
  const reducedMotionRef = useRef(false)

  useEffect(() => {
    reducedMotionRef.current = prefersReducedMotion()
    if (typeof window === 'undefined' || !window.matchMedia) return undefined
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = (e) => {
      reducedMotionRef.current = e.matches
    }
    mq.addEventListener?.('change', onChange)
    return () => mq.removeEventListener?.('change', onChange)
  }, [])

  // Initialize camera smoothly at Stop 0 (About) without snapping
  useEffect(() => {
    scrollTargetRef.current = 0
    scrollCurrentRef.current = 0
    scrollProgressRef.current = 0
    plungeProgressRef.current = 0
    lastSectionIdxRef.current = 0

    cameraCurve.getPoint(0, CAM_POS_SCRATCH)
    lookCurve.getPoint(0, LOOK_AT_SCRATCH)
    camera.position.copy(CAM_POS_SCRATCH)
    SCRATCH_MATRIX.lookAt(camera.position, LOOK_AT_SCRATCH, UP_VECTOR)
    camera.quaternion.setFromRotationMatrix(SCRATCH_MATRIX)
  }, [camera, cameraCurve, lookCurve])

  // Sync TopNav section jump clicks & horizon trigger into target scroll ref
  useEffect(() => {
    if (targetScrollProgress === null) return
    scrollTargetRef.current = THREE.MathUtils.clamp(
      targetScrollProgress,
      0,
      MAX_SCROLL,
    )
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

    const handleWheel = (event) => {
      if (usePortfolioStore.getState().selectedPlanet !== null) return
      if (Math.abs(event.deltaY) > 0.5) interruptEducationIntro()
      const clampedDelta =
        Math.sign(event.deltaY) * Math.min(Math.abs(event.deltaY), 120)
      const next = THREE.MathUtils.clamp(
        scrollTargetRef.current + clampedDelta * 0.00048,
        0,
        MAX_SCROLL,
      )
      scrollTargetRef.current = next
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
      if (Math.abs(deltaY) > 1) interruptEducationIntro()
      scrollTargetRef.current = THREE.MathUtils.clamp(
        scrollTargetRef.current + deltaY * 0.0014,
        0,
        MAX_SCROLL,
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
      if (event.key === 'ArrowDown' || event.key === 'PageDown') step = 0.08
      else if (event.key === 'ArrowUp' || event.key === 'PageUp') step = -0.08
      if (step === 0) return

      interruptEducationIntro()
      scrollTargetRef.current = THREE.MathUtils.clamp(
        scrollTargetRef.current + step,
        0,
        MAX_SCROLL,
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

    const isReplayingBack = replayReturnActiveRef.current
    const dampSpeed = isReplayingBack ? 4.6 : 3.8

    // On prefers-reduced-motion: reduce, scrolling past Stop 5 skips dive & goes calmly to Ending A
    if (reducedMotionRef.current && scrollTargetRef.current > 1.02 && !isReplayingBack) {
      scrollTargetRef.current = MAX_SCROLL
    }

    scrollCurrentRef.current = THREE.MathUtils.damp(
      scrollCurrentRef.current,
      scrollTargetRef.current,
      dampSpeed,
      dt,
    )
    const rawU = THREE.MathUtils.clamp(scrollCurrentRef.current, 0, MAX_SCROLL)
    if (isReplayingBack && rawU <= 0.03) {
      replayReturnActiveRef.current = false
    }
    const u = Math.min(1, rawU)
    const p = isReplayingBack
      ? 0
      : THREE.MathUtils.clamp((rawU - 1.0) / PLUNGE_SCROLL_SPAN, 0, 1)
    scrollProgressRef.current = u
    plungeProgressRef.current = p

    const isMobile = state.size.width < 768
    const skipWarp = isReplayingBack || reducedMotionRef.current
    const isCutEndingA = !skipWarp && p >= 0.685
    const whirlT = skipWarp ? 0 : THREE.MathUtils.smoothstep(p, 0.10, 0.35)
    const crossT = skipWarp ? 0 : THREE.MathUtils.smoothstep(p, 0.60, 0.67)

    // Smoothly widen FOV (45 -> 110 -> 118 peak at 0.67), resetting instantly to 45 behind the 0.685 white-out peak
    if (act === 5) {
      const desiredFov = isCutEndingA || skipWarp
        ? BASE_FOV
        : p > 0
          ? BASE_FOV +
            (WHIRLPOOL_FOV - BASE_FOV) * whirlT +
            (PEAK_HORIZON_FOV - WHIRLPOOL_FOV) * crossT
          : BASE_FOV
      const nextFov =
        p > 0 && !skipWarp
          ? desiredFov
          : Math.abs(camera.fov - BASE_FOV) <= 0.01
            ? BASE_FOV
            : THREE.MathUtils.damp(camera.fov, BASE_FOV, 7, dt)
      if (Math.abs(camera.fov - nextFov) > 0.01) {
        camera.fov = nextFov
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
    // past Stop 5 (p > 0), dive over the disc (0..0.60), cross horizon (0.60..0.685), then frame Ending A at 0.685+.
    if (isCutEndingA || (reducedMotionRef.current && p > 0.05 && !isReplayingBack)) {
      CAM_POS_SCRATCH.copy(ENDING_A_CAM_POS)
      LOOK_AT_SCRATCH.copy(ENDING_A_LOOK_AT)
    } else if (p > 0.0001 && !isReplayingBack) {
      const approachT = THREE.MathUtils.clamp(p / 0.35, 0, 1) * 0.64
      const ringDiveT = THREE.MathUtils.clamp((p - 0.35) / 0.25, 0, 1) * 0.20
      const crossDiveT = THREE.MathUtils.clamp((p - 0.60) / 0.085, 0, 1) * 0.16
      plungeCamCurve.getPointAt(
        THREE.MathUtils.clamp(approachT + ringDiveT + crossDiveT, 0, 1),
        CAM_POS_SCRATCH,
      )

      const centerBlend = THREE.MathUtils.smoothstep(p, 0.0, 0.10)
      LOOK_AT_SCRATCH.lerpVectors(
        STOP_BY_ID.contact.lookAt,
        STOP_BY_ID.contact.sectionPos,
        centerBlend,
      )
    } else {
      cameraCurve.getPoint(u, CAM_POS_SCRATCH)
      lookCurve.getPoint(u, LOOK_AT_SCRATCH)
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

    // Subtle weighty pointer parallax along camera basis (disabled during plunge/Ending A & reduced motion)
    const parallaxWeight =
      p > 0 || reducedMotionRef.current
        ? Math.max(0, 1 - THREE.MathUtils.smoothstep(p, 0.0, 0.10)) *
          (reducedMotionRef.current ? 0 : 1)
        : 1
    parallaxXRef.current = THREE.MathUtils.damp(
      parallaxXRef.current,
      state.pointer.x * 0.28 * parallaxWeight,
      3.2,
      dt,
    )
    parallaxYRef.current = THREE.MathUtils.damp(
      parallaxYRef.current,
      state.pointer.y * 0.18 * parallaxWeight,
      3.2,
      dt,
    )

    FORWARD_SCRATCH.subVectors(LOOK_AT_SCRATCH, CAM_POS_SCRATCH).normalize()
    RIGHT_SCRATCH.crossVectors(FORWARD_SCRATCH, UP_VECTOR).normalize()
    UP_SCRATCH.crossVectors(RIGHT_SCRATCH, FORWARD_SCRATCH).normalize()

    CAM_POS_SCRATCH.addScaledVector(RIGHT_SCRATCH, parallaxXRef.current)
    CAM_POS_SCRATCH.addScaledVector(UP_SCRATCH, parallaxYRef.current)

    // Faint high-frequency gravitational micro-shake peaking at 0.67 (disabled on mobile, reduced motion, and Ending A)
    if (!isMobile && !skipWarp && !isCutEndingA && whirlT > 0.005) {
      const elapsed = state.clock.elapsedTime
      const shakeAmp = 0.022 * Math.pow(whirlT, 1.35) + 0.016 * crossT
      const shakeX =
        (Math.sin(elapsed * 37.3) * 0.6 + Math.cos(elapsed * 61.9) * 0.4) *
        shakeAmp
      const shakeY =
        (Math.cos(elapsed * 43.1) * 0.6 + Math.sin(elapsed * 71.7) * 0.4) *
        shakeAmp
      CAM_POS_SCRATCH.addScaledVector(RIGHT_SCRATCH, shakeX)
      CAM_POS_SCRATCH.addScaledVector(UP_SCRATCH, shakeY)
    }

    camera.position.copy(CAM_POS_SCRATCH)
    SCRATCH_MATRIX.lookAt(camera.position, LOOK_AT_SCRATCH, UP_VECTOR)
    camera.quaternion.setFromRotationMatrix(SCRATCH_MATRIX)

    // Slow growing camera roll (0 -> ~18 deg -> ~26 deg -> ~32 deg peak), disabled on reduced motion and cleared at 0.685 cut
    if (!skipWarp && !isCutEndingA && whirlT > 0.0001) {
      const ringRoll = THREE.MathUtils.smoothstep(p, 0.35, 0.60) * 8
      const crossRoll = crossT * 6
      const rollRad = THREE.MathUtils.degToRad(18 * whirlT + ringRoll + crossRoll)
      ROLL_QUAT_SCRATCH.setFromAxisAngle(CAMERA_Z_AXIS, rollRad)
      camera.quaternion.multiply(ROLL_QUAT_SCRATCH)
    }
  })

  return null
}
