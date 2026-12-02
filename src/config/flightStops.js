import * as THREE from 'three'

export const FLIGHT_STOPS = [
  {
    id: 'about',
    label: 'About',
    t: 0.0,
    cameraPos: new THREE.Vector3(5.2, 2.55, -8.8),
    lookAt: new THREE.Vector3(10.2, 3.6, -18.2),
    sectionPos: new THREE.Vector3(10.2, 3.6, -18.2),
  },
  {
    id: 'skills',
    label: 'Skills',
    t: 0.2,
    cameraPos: new THREE.Vector3(19.5, 6.8, -29.0),
    lookAt: new THREE.Vector3(30.0, 9.4, -48.0),
    sectionPos: new THREE.Vector3(30.0, 9.4, -48.0),
  },
  {
    id: 'projects',
    label: 'Projects',
    t: 0.4,
    cameraPos: new THREE.Vector3(11.5, 5.2, -61.5),
    lookAt: new THREE.Vector3(4.0, 2.0, -80.0),
    sectionPos: new THREE.Vector3(4.0, 2.0, -80.0),
  },
  {
    id: 'activity',
    label: 'Activity',
    t: 0.6,
    cameraPos: new THREE.Vector3(26.0, -1.5, -94.0),
    lookAt: new THREE.Vector3(32.0, 0.5, -110.0),
    sectionPos: new THREE.Vector3(32.0, 0.5, -110.0),
  },
  {
    id: 'education',
    label: 'Education',
    t: 0.8,
    cameraPos: new THREE.Vector3(5.5, 3.5, -121.5),
    lookAt: new THREE.Vector3(10.0, 3.5, -141.0),
    sectionPos: new THREE.Vector3(10.0, 3.5, -141.0),
  },
  {
    id: 'contact',
    label: 'Contact',
    t: 1.0,
    // Positioned rightward of Education along its far-right line of sight (~90% right in Stop 4),
    // and framed at D=18, X=+2.863 so center sits at 38% left with horizon R = 18% shorter side.
    cameraPos: new THREE.Vector3(60.863, 7.2, -164.0),
    lookAt: new THREE.Vector3(60.863, 7.2, -182.0),
    sectionPos: new THREE.Vector3(58.0, 7.2, -182.0),
  },
]

export const SECTION_IDS = FLIGHT_STOPS.map((stop) => stop.id)

export const STOP_BY_ID = Object.fromEntries(
  FLIGHT_STOPS.map((stop) => [stop.id, stop]),
)

export function createFlightCurves() {
  const preContactCam = new THREE.CatmullRomCurve3(
    FLIGHT_STOPS.slice(0, 5).map((stop) => stop.cameraPos.clone()),
    false,
    'centripetal',
    0.5,
  )
  const preContactLook = new THREE.CatmullRomCurve3(
    FLIGHT_STOPS.slice(0, 5).map((stop) => stop.lookAt.clone()),
    false,
    'centripetal',
    0.5,
  )

  // Rightward S-curve clearance sweep from Education (0.8) into Contact (1.0)
  const eduStop = FLIGHT_STOPS[4]
  const contactStop = FLIGHT_STOPS[5]
  const rightSweepCam = new THREE.CubicBezierCurve3(
    eduStop.cameraPos.clone(),
    new THREE.Vector3(eduStop.cameraPos.x + 29, THREE.MathUtils.lerp(eduStop.cameraPos.y, contactStop.cameraPos.y, 0.35), eduStop.cameraPos.z + 2.5),
    new THREE.Vector3(contactStop.cameraPos.x - 16, THREE.MathUtils.lerp(eduStop.cameraPos.y, contactStop.cameraPos.y, 0.68), contactStop.cameraPos.z + 11.0),
    contactStop.cameraPos.clone(),
  )
  const rightSweepLook = new THREE.CubicBezierCurve3(
    eduStop.lookAt.clone(),
    new THREE.Vector3(THREE.MathUtils.lerp(eduStop.lookAt.x, contactStop.lookAt.x, 0.38), THREE.MathUtils.lerp(eduStop.lookAt.y, contactStop.lookAt.y, 0.35), eduStop.lookAt.z - 4.0),
    new THREE.Vector3(THREE.MathUtils.lerp(eduStop.lookAt.x, contactStop.lookAt.x, 0.72), THREE.MathUtils.lerp(eduStop.lookAt.y, contactStop.lookAt.y, 0.68), contactStop.lookAt.z + 12.0),
    contactStop.lookAt.clone(),
  )

  const sampleCombined = (spline04, bezier45, u, target = new THREE.Vector3()) => {
    const clamped = THREE.MathUtils.clamp(u, 0, 1)
    if (clamped <= 0.8) {
      return spline04.getPoint(clamped / 0.8, target)
    }
    return bezier45.getPoint((clamped - 0.8) / 0.2, target)
  }

  return {
    cameraCurve: {
      getPoint: (u, target) => sampleCombined(preContactCam, rightSweepCam, u, target),
      getPointAt: (u, target) => sampleCombined(preContactCam, rightSweepCam, u, target),
    },
    lookCurve: {
      getPoint: (u, target) => sampleCombined(preContactLook, rightSweepLook, u, target),
      getPointAt: (u, target) => sampleCombined(preContactLook, rightSweepLook, u, target),
    },
  }
}
