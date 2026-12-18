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

// Sized so ProbeJP01 reads ~8% height in Entry and peaks continuously at ~12% at closest approach (0.31)
export const DEPARTURE_PROBE_SCALE = 1.98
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
const WORLD_UP_REF = new THREE.Vector3(0, 1, 0)
const STAB_RIGHT = new THREE.Vector3()
const STAB_UP = new THREE.Vector3()
const TARGET_X = new THREE.Vector3()
const TARGET_Y = new THREE.Vector3()
const TARGET_QUAT = new THREE.Quaternion()

// Paired control points & target departureProgress checkpoints along the 33s curve
const CURVE_CHECKPOINTS = [
  { dep: 0.15, pos: [73.2, 8.1, -182.2] },    // Entry from upper-right edge
  { dep: 0.18, pos: [66.8, 7.35, -177.2] },   // ~8% height cleanly inside frame
  { dep: 0.23, pos: [62.8, 6.05, -175.4] },   // Slingshot start (entering right disc wing)
  { dep: 0.26, pos: [61.55, 4.90, -174.8] },  // lower-right front disc outside shadow
  { dep: 0.31, pos: [58.6, 4.65, -174.6] },   // closest approach (~12% height along lower crescent)
  { dep: 0.335, pos: [54.9, 6.90, -175.6] },  // smooth sweeping turn past Doppler bright left disc limb
  { dep: 0.36, pos: [57.8, 9.95, -177.2] },   // clearing top rim above shadow + ignition burn
  { dep: 0.39, pos: [64.8, 12.2, -180.5] },   // Release climb toward upper-right
  { dep: 0.455, pos: [82.5, 19.2, -181.5] },  // Release chase mid
  { dep: 0.52, pos: [106.0, 31.0, -168.0] },  // Release end
  { dep: 0.555, pos: [119.0, 36.8, -164.5] }, // Rear Camera Look Back
  { dep: 0.59, pos: [132.5, 42.5, -162.0] },  // forward chase resume (Thinning start)
  { dep: 0.67, pos: [148.0, 49.0, -160.0] },  // extended forward for Thinning -> Edge
]

export function smoothstep(edge0, edge1, x) {
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1)
  return t * t * (3 - 2 * t)
}

export function getDepartureSpeedMultiplier(dep) {
  // Hold true ~40% slow-motion beat for ~1s right at closest approach (0.29 -> 0.33)
  const slowBump = smoothstep(0.275, 0.29, dep) * (1 - smoothstep(0.33, 0.348, dep))
  return 1.0 - 0.60 * slowBump
}

export function createDepartureCurve() {
  return new THREE.CatmullRomCurve3(
    CURVE_CHECKPOINTS.map((cp) => new THREE.Vector3(cp.pos[0], cp.pos[1], cp.pos[2])),
    false,
    'centripetal',
    0.5,
  )
}

// Compute exact arc-length u for every checkpoint and warp speeds seamlessly with 40% slow-mo across 0.29..0.33
export function buildDepartureWarpedLut(steps = 512, curve = createDepartureCurve()) {
  const cpCount = CURVE_CHECKPOINTS.length
  const fineSteps = 1200
  const cumLen = new Float32Array(fineSteps + 1)
  const prevPt = curve.getPoint(0)
  const curPt = new THREE.Vector3()
  for (let i = 1; i <= fineSteps; i++) {
    curve.getPoint(i / fineSteps, curPt)
    cumLen[i] = cumLen[i - 1] + prevPt.distanceTo(curPt)
    prevPt.copy(curPt)
  }
  const totalLen = Math.max(cumLen[fineSteps], 1e-6)
  const cpUs = CURVE_CHECKPOINTS.map((_, idx) => {
    const fIdx = Math.round((idx / (cpCount - 1)) * fineSteps)
    return cumLen[fIdx] / totalLen
  })

  const lut = new Float32Array(steps + 1)
  for (let i = 0; i <= steps; i++) {
    const dep = THREE.MathUtils.lerp(DEPARTURE_ENTRY_START, DEPARTURE_PATH_END, i / steps)
    // Locate segment [seg, seg + 1]
    let seg = 0
    while (seg < cpCount - 2 && dep > CURVE_CHECKPOINTS[seg + 1].dep) {
      seg++
    }
    const d0 = CURVE_CHECKPOINTS[seg].dep
    const d1 = CURVE_CHECKPOINTS[seg + 1].dep
    const localT = THREE.MathUtils.clamp((dep - d0) / Math.max(1e-6, d1 - d0), 0, 1)
    // Subtle 40% slow-motion stretch right across closest-approach pass (0.29 -> 0.33)
    const speedWarp =
      dep >= 0.26 && dep <= 0.36
        ? localT - 0.14 * Math.sin(localT * Math.PI) * (1 - getDepartureSpeedMultiplier(dep)) / 0.6
        : localT
    lut[i] = THREE.MathUtils.lerp(cpUs[seg], cpUs[seg + 1], THREE.MathUtils.clamp(speedWarp, 0, 1))
  }
  lut[0] = 0
  lut[steps] = 1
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

  // Tilt +X flank slightly toward camera at closest approach (0.29..0.33) so Golden Record catches the light cleanly
  const slowPassPeak = smoothstep(0.275, 0.295, dep) * (1 - smoothstep(0.328, 0.355, dep))
  const phase4RollWeight =
    smoothstep(DEPARTURE_PHASE4_START, 0.43, dep) * (1 - smoothstep(0.515, 0.522, dep)) +
    smoothstep(0.588, 0.60, dep)
  const continuous6DegRoll = elapsedSec * THREE.MathUtils.degToRad(6) * phase4RollWeight
  const coastBank =
    0.24 * smoothstep(DEPARTURE_ENTRY_START, 0.27, dep) +
    0.42 * slowPassPeak -
    0.16 * smoothstep(0.34, DEPARTURE_PHASE4_START, dep) +
    continuous6DegRoll

  ROLL_QUAT.setFromAxisAngle(ROLL_AXIS_Z, coastBank)
  outQuat.multiply(ROLL_QUAT)

  // During the Rear Camera cut (0.52 -> 0.59), align probe roll so High-Gain Dish (+Y) points UP-RIGHT
  // cleanly into lower-left foreground while Science Boom (-X) crosses diagonally & main bus crops below
  const lookBackStabilize =
    smoothstep(DEPARTURE_PHASE5_START - 0.003, DEPARTURE_PHASE5_START + 0.001, dep) *
    (1 - smoothstep(DEPARTURE_PHASE5_END - 0.001, DEPARTURE_PHASE5_END + 0.003, dep))
  if (lookBackStabilize > 0.0001) {
    STAB_RIGHT.crossVectors(WORLD_UP_REF, outTan)
    if (STAB_RIGHT.lengthSq() < 1e-6) {
      STAB_RIGHT.set(1, 0, 0)
    } else {
      STAB_RIGHT.normalize()
    }
    STAB_UP.crossVectors(outTan, STAB_RIGHT).normalize()
    TARGET_X.copy(STAB_RIGHT).multiplyScalar(0.45).addScaledVector(STAB_UP, -0.89).normalize()
    TARGET_Y.copy(STAB_RIGHT).multiplyScalar(0.89).addScaledVector(STAB_UP, 0.45).normalize()
    SCRATCH_MAT.makeBasis(TARGET_X, TARGET_Y, outTan)
    TARGET_QUAT.setFromRotationMatrix(SCRATCH_MAT)
    outQuat.slerp(TARGET_QUAT, lookBackStabilize)
  }
  return u
}
