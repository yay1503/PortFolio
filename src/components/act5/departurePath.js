import * as THREE from 'three'
import { STOP_BY_ID } from '../../config/flightStops'

// 33-second reversible "The Departure" timeline boundaries (departureProgress 0.0 -> 1.0)
export const DEPARTURE_REST_END = 0.09         // 0.00 -> 0.09 (0-3s) Contact Rest
export const DEPARTURE_WAKE_START = 0.09       // 0.09 -> 0.15 (3-5s) Wake
export const DEPARTURE_ENTRY_START = 0.15      // 0.15 -> 0.23 (5-7.5s) Entry
export const DEPARTURE_SLINGSHOT_START = 0.23  // 0.23 -> 0.39 (7.5-13s, stretched 5.5s) Slingshot
export const DEPARTURE_PHASE4_START = 0.39     // 0.39 -> 0.52 (13-17s) Release
export const DEPARTURE_PHASE5_START = 0.52     // 0.52 -> 0.59 (17-19.5s) Rear Camera
export const DEPARTURE_PHASE5_END = 0.59
export const DEPARTURE_THINNING_START = 0.59   // 0.59 -> 0.73 (19.5-24s) Thinning
export const DEPARTURE_EDGE_START = 0.73       // 0.73 -> 0.80 (24-26.5s) Edge & Haze
export const DEPARTURE_LAST_LIGHT_START = 0.80 // 0.80 -> 0.88 (26.5-29s) Last Light
export const DEPARTURE_ENDING_START = 0.88     // 0.88 -> 1.00 (29-33s) Text & Contact
export const DEPARTURE_PATH_END = 0.67

export const DEPARTURE_PROBE_SCALE = 3.15
// Forward sightline along the held Release->LastLight chase camera (chaseLook(1) - chaseCam(1))
export const PHASE8_RECEDE_DIR = new THREE.Vector3(11.5, 3.0, -17.0).normalize()

// Distant spiral galaxy smudge beside the Black Hole representing the portfolio journey (visible in Rear Camera)
export const HOME_GALAXY_POS = new THREE.Vector3(42.5, 4.2, -193.0)

const SCRATCH_TO_BH = new THREE.Vector3()
const SCRATCH_RIGHT = new THREE.Vector3()
const SCRATCH_UP = new THREE.Vector3()
const SCRATCH_MAT = new THREE.Matrix4()
const ROLL_AXIS_Z = new THREE.Vector3(0, 0, 1)
const ROLL_QUAT = new THREE.Quaternion()

export function smoothstep(edge0, edge1, x) {
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1)
  return t * t * (3 - 2 * t)
}

export function getDepartureSpeedMultiplier(dep) {
  // Compress time progression to ~40% during closest pass in Slingshot (0.27 -> 0.34)
  const slowBump = smoothstep(0.255, 0.275, dep) * (1 - smoothstep(0.33, 0.355, dep))
  return 1.0 - 0.60 * slowBump
}

export function createDepartureCurve() {
  return new THREE.CatmullRomCurve3(
    [
      new THREE.Vector3(73.4, 8.0, -182.8),    // 0.15: closer Entry from upper-right edge (~6% height)
      new THREE.Vector3(66.8, 7.55, -177.2),   // 0.18-0.19: crisp ~8% height cleanly inside frame with dish & boom clear
      new THREE.Vector3(62.4, 6.85, -174.8),   // 0.23: accelerating inward into gravity well
      new THREE.Vector3(57.8, 6.18, -174.3),   // 0.305: closest pass (~2.4R in front of BH across disc)
      new THREE.Vector3(57.1, 7.45, -174.8),   // 0.335: sweeping up around left-front edge
      new THREE.Vector3(60.2, 8.75, -176.2),   // 0.355: whip upward-right & ignite main thruster
      new THREE.Vector3(67.8, 11.8, -182.2),   // 0.39: climbing out of Slingshot burn into Release
      new THREE.Vector3(82.5, 19.2, -181.5),   // 0.455: Release chase mid
      new THREE.Vector3(106.0, 31.0, -168.0),  // 0.52: Release end (BH ~50u back in lower-left)
      new THREE.Vector3(119.0, 36.8, -164.5),  // 0.555: Rear Camera Look Back (~68u from BH)
      new THREE.Vector3(132.5, 42.5, -162.0),  // 0.59: cut cleanly back to forward chase (Thinning start)
      new THREE.Vector3(148.0, 49.0, -160.0),  // 0.67: extended smoothly for Thinning -> Edge
    ],
    false,
    'centripetal',
    0.5,
  )
}

export function buildDepartureWarpedLut(steps = 512) {
  // Warp speed over Entry+Slingshot (0.15 -> 0.39) cleanly, mapping 0.39 -> 0.67 linearly
  const phase3CurveFraction = 0.515
  const lut = new Float32Array(steps + 1)
  const p3NormEnd = (DEPARTURE_PHASE4_START - DEPARTURE_ENTRY_START) / (DEPARTURE_PATH_END - DEPARTURE_ENTRY_START)

  let accumP3 = 0
  let prevS = getDepartureSpeedMultiplier(DEPARTURE_ENTRY_START)
  const p3Steps = Math.max(16, Math.round(steps * p3NormEnd))

  for (let i = 1; i <= p3Steps; i++) {
    const t = i / p3Steps
    const dep = THREE.MathUtils.lerp(DEPARTURE_ENTRY_START, DEPARTURE_PHASE4_START, t)
    const s = getDepartureSpeedMultiplier(dep)
    accumP3 += 0.5 * (prevS + s)
    lut[i] = accumP3
    prevS = s
  }
  const totalP3 = Math.max(accumP3, 1e-6)
  for (let i = 0; i <= p3Steps; i++) {
    lut[i] = (lut[i] / totalP3) * phase3CurveFraction
  }

  for (let i = p3Steps + 1; i <= steps; i++) {
    const tPost = (i - p3Steps) / Math.max(1, steps - p3Steps)
    lut[i] = phase3CurveFraction + (1 - phase3CurveFraction) * tPost
  }
  return lut
}

export function sampleDepartureWarpedU(lut, dep) {
  if (dep <= DEPARTURE_ENTRY_START) return 0
  if (dep >= DEPARTURE_PATH_END) return 1
  const norm = (dep - DEPARTURE_ENTRY_START) / (DEPARTURE_PATH_END - DEPARTURE_ENTRY_START)
  const fIdx = norm * (lut.length - 1)
  const i0 = Math.floor(fIdx)
  const i1 = Math.min(lut.length - 1, i0 + 1)
  return THREE.MathUtils.lerp(lut[i0], lut[i1], fIdx - i0)
}

export function sampleDepartureProbePose(curve, lut, dep, elapsedSec, outPos, outQuat, outTan) {
  const u = sampleDepartureWarpedU(lut, dep)
  curve.getPointAt(u, outPos)
  curve.getTangentAt(u, outTan).normalize()
  if (dep > DEPARTURE_PATH_END) {
    const baseAdvance = (Math.min(dep, 0.74) - DEPARTURE_PATH_END) * 265.0
    outPos.addScaledVector(outTan, baseAdvance)
    if (dep > 0.74) {
      const deepPull = Math.pow((dep - 0.74) / 0.14, 1.55) * 240.0
      outPos.addScaledVector(PHASE8_RECEDE_DIR, deepPull)
    }
  }

  const blackHolePos = STOP_BY_ID.contact.sectionPos

  // Keep probe +Y cleanly aligned toward BH inward vector (det = +1 right-handed basis)
  SCRATCH_TO_BH.subVectors(blackHolePos, outPos).normalize()
  SCRATCH_RIGHT.crossVectors(SCRATCH_TO_BH, outTan)
  if (SCRATCH_RIGHT.lengthSq() < 1e-6) {
    SCRATCH_RIGHT.set(1, 0, 0)
  } else {
    SCRATCH_RIGHT.normalize()
  }
  SCRATCH_UP.crossVectors(outTan, SCRATCH_RIGHT).normalize()

  SCRATCH_MAT.makeBasis(SCRATCH_RIGHT, SCRATCH_UP, outTan)
  outQuat.setFromRotationMatrix(SCRATCH_MAT)

  // Smooth orbital roll + 3/4 Golden Record glint tilt during closest pass + gentle 6 deg/s release roll
  const slowPassPeak = smoothstep(0.265, 0.30, dep) * (1 - smoothstep(0.325, 0.365, dep))
  const phase4RollWeight =
    smoothstep(DEPARTURE_PHASE4_START, 0.43, dep) * (1 - smoothstep(0.515, 0.522, dep)) +
    smoothstep(0.588, 0.60, dep)
  const continuous6DegRoll = elapsedSec * THREE.MathUtils.degToRad(6) * phase4RollWeight
  const coastBank =
    0.25 * smoothstep(DEPARTURE_ENTRY_START, 0.27, dep) +
    0.55 * slowPassPeak -
    0.18 * smoothstep(0.34, DEPARTURE_PHASE4_START, dep) +
    continuous6DegRoll

  ROLL_QUAT.setFromAxisAngle(ROLL_AXIS_Z, coastBank)
  outQuat.multiply(ROLL_QUAT)
  return u
}
