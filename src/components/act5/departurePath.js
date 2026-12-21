import * as THREE from 'three'
import { STOP_BY_ID } from '../../config/flightStops'
import {
  DEPARTURE_PHASES,
  DEPARTURE_REST_END as TL_REST_END,
  DEPARTURE_WAKE_START as TL_WAKE_START,
  DEPARTURE_ENTRY_START as TL_ENTRY_START,
  DEPARTURE_SLINGSHOT_START as TL_SLINGSHOT_START,
  DEPARTURE_BINARY_START as TL_BINARY_START,
  DEPARTURE_PLANET_START as TL_PLANET_START,
  DEPARTURE_REAR_CAM_START as TL_REAR_CAM_START,
  DEPARTURE_REAR_CAM_END as TL_REAR_CAM_END,
  DEPARTURE_NEBULA_START as TL_NEBULA_START,
  DEPARTURE_WORMHOLE_START as TL_WORMHOLE_START,
  DEPARTURE_EDGE_START as TL_EDGE_START,
  DEPARTURE_ENDING_START as TL_ENDING_START,
} from '../../utils/departureTimeline'

// 55-second reversible "The Departure" timeline boundaries (sourced from src/utils/departureTimeline.js)
export { DEPARTURE_PHASES }
export const DEPARTURE_REST_END = TL_REST_END
export const DEPARTURE_WAKE_START = TL_WAKE_START
export const DEPARTURE_ENTRY_START = TL_ENTRY_START
export const DEPARTURE_SLINGSHOT_START = TL_SLINGSHOT_START
export const DEPARTURE_PHASE4_START = TL_BINARY_START
export const DEPARTURE_PLANET_START = TL_PLANET_START
export const DEPARTURE_PHASE5_START = TL_REAR_CAM_START
export const DEPARTURE_PHASE5_END = TL_REAR_CAM_END
export const DEPARTURE_THINNING_START = TL_NEBULA_START
export const DEPARTURE_WORMHOLE_START = TL_WORMHOLE_START
export const DEPARTURE_EDGE_START = TL_EDGE_START
export const DEPARTURE_LAST_LIGHT_START = 0.855
export const DEPARTURE_ENDING_START = TL_ENDING_START
export const DEPARTURE_PATH_END = TL_WORMHOLE_START

// Sized so Ranger-class shuttle reads ~16-20% slingshot & ~20-24% chase view cleanly unclipped
export const DEPARTURE_PROBE_SCALE = 1.62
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

// Paired control points & target departureProgress checkpoints along the 55s curve
// Inclined 3D gravitational slingshot clears the Black Hole disc lip (z_front = -175.83, R_outer = 8.53)
// by dipping below & in front of the near lip (0.11 -> 0.155) then whipping up & over the photon ring (0.175 -> 0.21)
const CURVE_CHECKPOINTS = [
  { dep: 0.05, pos: [73.6, 8.8, -179.8] },    // Entry from upper-right edge, clear of outer right disc wing
  { dep: 0.08, pos: [68.4, 7.1, -174.8] },    // Coasting cleanly forward & down in front of right wing
  { dep: 0.11, pos: [64.6, 5.45, -173.6] },   // Slingshot start: >2.2u in front of near plasma lip
  { dep: 0.135, pos: [60.8, 4.35, -173.4] },  // Deep foreground dip cleanly above bottom bar & clear of disc
  { dep: 0.155, pos: [56.8, 4.65, -173.2] },  // Lowest clear foreground pass as Max Overthrust ignites (0.145)
  { dep: 0.175, pos: [55.8, 8.55, -173.8] },  // Whip steeply UP in front of bright left Doppler rim, plumes fully framed
  { dep: 0.195, pos: [59.2, 11.65, -176.0] }, // Blazing over top photon ring (y_top~10.42) with clean margin
  { dep: 0.21, pos: [64.8, 12.2, -180.5] },   // BINARY_STAR start (0.21 -> 0.31)
  { dep: 0.25, pos: [86.0, 20.5, -176.5] },   // Chase view hero (0.25)
  { dep: 0.29, pos: [112.0, 30.0, -172.0] },  // Deep space cruise
  { dep: 0.31, pos: [136.0, 38.5, -169.5] },  // RINGED_PLANET approach start (0.31 -> 0.42)
  { dep: 0.35, pos: [166.0, 48.0, -168.0] },  // Ringed Gas Giant approach
  { dep: 0.385, pos: [195.0, 56.5, -166.5] }, // Close flyby skimming upper rings
  { dep: 0.42, pos: [228.0, 66.0, -162.0] },  // REAR_CAM start (0.42 -> 0.48)
  { dep: 0.45, pos: [242.0, 70.5, -159.0] },  // Rear Camera Look Back (HOME)
  { dep: 0.48, pos: [256.0, 75.0, -156.0] },  // NEBULA_PILLARS start (0.48 -> 0.58)
  { dep: 0.58, pos: [274.0, 81.5, -152.0] },  // COLLIDING_GALAXIES start (0.58 -> 0.68)
  { dep: 0.68, pos: [292.0, 88.0, -148.0] },  // WORMHOLE approach throat (0.68 -> 0.80)
]

export function smoothstep(edge0, edge1, x) {
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1)
  return t * t * (3 - 2 * t)
}

export function getDepartureSpeedMultiplier(dep) {
  // Hold true ~40% slow-motion beat right at closest approach (0.145 -> 0.175)
  const slowBump = smoothstep(0.132, 0.146, dep) * (1 - smoothstep(0.172, 0.188, dep))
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
    // Subtle 40% slow-motion stretch right across closest-approach pass (0.145 -> 0.175)
    const speedWarp =
      dep >= 0.125 && dep <= 0.195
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
    if (dep <= 0.80) {
      const baseAdvance = (dep - DEPARTURE_PATH_END) * 165.0
      outPos.addScaledVector(outTan, baseAdvance)
    } else {
      // Smooth continuous glide across the 46.5 Gly limb (~0.82) deep into pure #000000 void (0.85 -> 0.91)
      const exitBase = (0.80 - DEPARTURE_PATH_END) * 165.0
      const exitT = THREE.MathUtils.clamp((dep - 0.80) / 0.10, 0, 1)
      const glide = 26.0 * exitT + 46.0 * Math.pow(exitT, 2.35)
      outPos.addScaledVector(outTan, exitBase + glide)
    }
  }

  const blackHolePos = STOP_BY_ID.contact.sectionPos

  // Keep Slingshot (0.05 -> 0.21) orientation intact; transition cleanly to stable world-up basis
  // across 0.21 -> 0.90 so the wide delta-wing silhouette never rolls knife-edge vertical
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

  const stableWeight = smoothstep(0.20, 0.235, dep)
  if (stableWeight > 0.0001) {
    STAB_RIGHT.crossVectors(WORLD_UP_REF, outTan)
    if (STAB_RIGHT.lengthSq() < 1e-6) {
      STAB_RIGHT.set(1, 0, 0)
    } else {
      STAB_RIGHT.normalize()
    }
    STAB_UP.crossVectors(outTan, STAB_RIGHT).normalize()
    SCRATCH_MAT.makeBasis(STAB_RIGHT, STAB_UP, outTan)
    TARGET_QUAT.setFromRotationMatrix(SCRATCH_MAT)
    outQuat.slerp(TARGET_QUAT, stableWeight)
  }

  // Strictly clamp banking roll to [-22°, +22°] (no continuous unbounded spin)
  const MAX_ROLL_RAD = THREE.MathUtils.degToRad(22)
  const slowPassPeak = smoothstep(0.132, 0.146, dep) * (1 - smoothstep(0.172, 0.192, dep))
  const canyonEnv =
    smoothstep(DEPARTURE_PHASES.NEBULA_PILLARS[0], DEPARTURE_PHASES.NEBULA_PILLARS[0] + 0.02, dep) *
    (1 - smoothstep(DEPARTURE_PHASES.NEBULA_PILLARS[1] - 0.02, DEPARTURE_PHASES.NEBULA_PILLARS[1], dep))
  const canyonWeave =
    canyonEnv *
    THREE.MathUtils.degToRad(10) *
    Math.sin(((dep - DEPARTURE_PHASES.NEBULA_PILLARS[0]) / 0.10) * Math.PI * 2.0)

  const gentleCruiseBank =
    Math.sin(elapsedSec * 0.45 + dep * 6.0) * THREE.MathUtils.degToRad(5.5) * stableWeight
  const rawBank =
    0.20 * smoothstep(DEPARTURE_ENTRY_START, 0.20, dep) * (1 - stableWeight) +
    0.28 * slowPassPeak * (1 - stableWeight) +
    canyonWeave +
    gentleCruiseBank
  const clampedBank = THREE.MathUtils.clamp(rawBank, -MAX_ROLL_RAD, MAX_ROLL_RAD)

  ROLL_QUAT.setFromAxisAngle(ROLL_AXIS_Z, clampedBank)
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
