import * as THREE from 'three'
import { STOP_BY_ID } from '../../config/flightStops'

export const DEPARTURE_ENTRY_START = 0.07
export const DEPARTURE_PATH_END = 0.62
export const DEPARTURE_PHASE4_START = 0.31
export const DEPARTURE_PHASE5_START = 0.47
export const DEPARTURE_PHASE5_END = 0.54

export const DEPARTURE_PROBE_SCALE = 2.85
// Forward sightline along the held Phase 6->8 chase camera (chaseLook(1) - chaseCam(1))
export const PHASE8_RECEDE_DIR = new THREE.Vector3(11.5, 3.0, -17.0).normalize()

// Distant spiral galaxy smudge beside the Black Hole representing the portfolio journey (visible in Phase 5 Look Back)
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
  // Compress time progression to ~40% during closest pass (0.22 -> 0.26)
  const slowBump = smoothstep(0.20, 0.22, dep) * (1 - smoothstep(0.26, 0.28, dep))
  return 1.0 - 0.60 * slowBump
}

export function createDepartureCurve() {
  return new THREE.CatmullRomCurve3(
    [
      new THREE.Vector3(87.0, 3.8, -198.5),    // 0.07: tiny glint entering right edge
      new THREE.Vector3(74.8, 4.7, -189.5),    // 0.14: resolves to ~4% crisp silhouette
      new THREE.Vector3(64.5, 5.5, -177.8),    // 0.20: gravitational inward bend toward BH
      new THREE.Vector3(57.8, 6.18, -174.3),   // 0.24: closest pass (~2.4R in front of BH across disc)
      new THREE.Vector3(57.1, 7.45, -174.8),   // sweeping up around left-front edge
      new THREE.Vector3(60.2, 8.75, -176.2),   // 0.27: whip upward-right & ignite main thruster
      new THREE.Vector3(67.8, 11.8, -182.2),   // 0.31: climbing out of Phase 3 burn
      new THREE.Vector3(82.5, 19.2, -181.5),   // 0.38: Phase 4 release chase mid
      new THREE.Vector3(106.0, 31.0, -168.0),  // 0.47: Phase 4 end (BH ~50u back in lower-left)
      new THREE.Vector3(119.0, 36.8, -164.5),  // 0.50: Phase 5 Look Back (~68u from BH)
      new THREE.Vector3(132.5, 42.5, -162.0),  // 0.54->0.56+: cutting cleanly back to forward chase
      new THREE.Vector3(148.0, 49.0, -160.0),  // 0.62: extended smoothly for Phase 6
    ],
    false,
    'centripetal',
    0.5,
  )
}

export function buildDepartureWarpedLut(steps = 512) {
  // Warp speed over 0.07 -> 0.31 cleanly while mapping 0.31 -> 0.62 linearly onto the extended curve
  const phase3CurveFraction = 0.435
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
    const baseAdvance = (Math.min(dep, 0.72) - DEPARTURE_PATH_END) * 265.0
    outPos.addScaledVector(outTan, baseAdvance)
    if (dep > 0.72) {
      const deepPull = Math.pow((dep - 0.72) / 0.16, 1.55) * 240.0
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

  // Smooth orbital roll + 3/4 Golden Record glint tilt + gentle 6 deg/s release roll in Phase 4+
  const slowPassPeak = smoothstep(0.20, 0.235, dep) * (1 - smoothstep(0.25, 0.285, dep))
  const phase4RollWeight = smoothstep(0.31, 0.35, dep) * (1 - smoothstep(0.465, 0.472, dep)) + smoothstep(0.538, 0.55, dep)
  const continuous6DegRoll = elapsedSec * THREE.MathUtils.degToRad(6) * phase4RollWeight
  const coastBank =
    0.25 * smoothstep(DEPARTURE_ENTRY_START, 0.21, dep) +
    0.55 * slowPassPeak -
    0.18 * smoothstep(0.26, 0.31, dep) +
    continuous6DegRoll

  ROLL_QUAT.setFromAxisAngle(ROLL_AXIS_Z, coastBank)
  outQuat.multiply(ROLL_QUAT)
  return u
}
