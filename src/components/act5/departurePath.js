import * as THREE from 'three'
import { STOP_BY_ID } from '../../config/flightStops'

// ~49-second (~1.45x slower) reversible "The Departure" timeline boundaries (departureProgress 0.0 -> 1.0)
export const DEPARTURE_REST_END = 0.04         // 0.00 -> 0.04 Contact Rest
export const DEPARTURE_WAKE_START = 0.04       // 0.04 -> 0.07 Wake
export const DEPARTURE_ENTRY_START = 0.07      // 0.07 -> 0.14 Entry
export const DEPARTURE_SLINGSHOT_START = 0.14  // 0.14 -> 0.26 Slingshot around Black Hole
export const DEPARTURE_PHASE4_START = 0.26     // 0.26 -> 0.38 Open Deep-Space Acceleration & Asteroids
export const DEPARTURE_PLANET_START = 0.38     // 0.38 -> 0.50 Ringed Gas Giant Approach & Close Flyby
export const DEPARTURE_PHASE5_START = 0.50     // 0.50 -> 0.57 Rear Camera Look Back (HOME)
export const DEPARTURE_PHASE5_END = 0.57
export const DEPARTURE_THINNING_START = 0.57   // 0.57 -> 0.68 3D Spiral Galaxy & Volumetric Nebula
export const DEPARTURE_WORMHOLE_START = 0.68   // 0.68 -> 0.80 Wormhole Approach & Throat Transit
export const DEPARTURE_EDGE_START = 0.80       // 0.80 -> 0.86 46.5 Gly CMB Edge Haze
export const DEPARTURE_LAST_LIGHT_START = 0.86 // 0.86 -> 0.92 Last Light (SIGNAL LOST)
export const DEPARTURE_ENDING_START = 0.92     // 0.92 -> 1.00 TRANSMISSION ENDED
export const DEPARTURE_PATH_END = 0.68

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

// Paired control points & target departureProgress checkpoints along the ~49s curve
const CURVE_CHECKPOINTS = [
  { dep: 0.07, pos: [73.2, 8.1, -182.2] },    // Entry from upper-right edge
  { dep: 0.10, pos: [66.8, 7.35, -177.2] },   // ~8% height cleanly inside frame
  { dep: 0.14, pos: [62.8, 6.05, -175.4] },   // Slingshot start (entering right disc wing)
  { dep: 0.17, pos: [61.55, 4.90, -174.8] },  // lower-right front disc outside shadow
  { dep: 0.20, pos: [58.6, 4.65, -174.6] },   // closest approach (~12% height along lower crescent)
  { dep: 0.22, pos: [54.9, 6.90, -175.6] },   // sweeping turn past Doppler bright left disc limb
  { dep: 0.24, pos: [57.8, 9.95, -177.2] },   // clearing top rim above shadow + ignition burn
  { dep: 0.26, pos: [64.8, 12.2, -180.5] },   // Open deep-space acceleration start
  { dep: 0.30, pos: [86.0, 20.5, -176.5] },   // Open deep space mid (asteroids & wisps, NO planet yet)
  { dep: 0.34, pos: [112.0, 30.0, -172.0] },  // Deep open space cruise
  { dep: 0.37, pos: [136.0, 38.5, -169.5] },  // Small planet crescent appears far ahead
  { dep: 0.41, pos: [166.0, 48.0, -168.0] },  // Ringed Gas Giant approach
  { dep: 0.45, pos: [195.0, 56.5, -166.5] },  // Close flyby skimming upper rings
  { dep: 0.50, pos: [228.0, 66.0, -162.0] },  // Past planet -> Rear Camera start
  { dep: 0.535, pos: [242.0, 70.5, -159.0] }, // Rear Camera Look Back (HOME)
  { dep: 0.57, pos: [256.0, 75.0, -156.0] },  // 3D Spiral Galaxy & Volumetric Nebula start
  { dep: 0.63, pos: [274.0, 81.5, -152.0] },  // Inside nebula & outer spiral arm
  { dep: 0.68, pos: [292.0, 88.0, -148.0] },  // Wormhole approach throat
]

export function smoothstep(edge0, edge1, x) {
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1)
  return t * t * (3 - 2 * t)
}

export function getDepartureSpeedMultiplier(dep) {
  // Hold true ~40% slow-motion beat right at closest approach (0.185 -> 0.215)
  const slowBump = smoothstep(0.17, 0.185, dep) * (1 - smoothstep(0.215, 0.232, dep))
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
    // Subtle 40% slow-motion stretch right across closest-approach pass (0.185 -> 0.215)
    const speedWarp =
      dep >= 0.16 && dep <= 0.24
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
    if (dep <= 0.77) {
      const baseAdvance = (dep - DEPARTURE_PATH_END) * 195.0
      outPos.addScaledVector(outTan, baseAdvance)
    } else {
      // Smooth continuous glide out across the 46.5 Gly horizon (0.80) into pure #000000 void (0.83 -> 0.89)
      const exitBase = (0.77 - DEPARTURE_PATH_END) * 195.0
      const exitT = THREE.MathUtils.clamp((dep - 0.77) / 0.11, 0, 1)
      const glide = 22.8 * exitT + 13.2 * Math.pow(exitT, 2.15)
      outPos.addScaledVector(outTan, exitBase + glide)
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

  // Tilt +X flank slightly toward camera at closest approach (0.18..0.22) so Golden Record catches the light cleanly
  const slowPassPeak = smoothstep(0.17, 0.185, dep) * (1 - smoothstep(0.215, 0.238, dep))
  const phase4RollWeight =
    smoothstep(DEPARTURE_PHASE4_START, 0.30, dep) * (1 - smoothstep(0.495, 0.502, dep)) +
    smoothstep(0.568, 0.58, dep)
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
