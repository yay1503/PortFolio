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
    cameraPos: new THREE.Vector3(14.0, 2.0, -154.0),
    lookAt: new THREE.Vector3(14.0, 2.5, -172.0),
    sectionPos: new THREE.Vector3(14.0, 2.5, -172.0),
  },
]

export const SECTION_IDS = FLIGHT_STOPS.map((stop) => stop.id)

export const STOP_BY_ID = Object.fromEntries(
  FLIGHT_STOPS.map((stop) => [stop.id, stop]),
)

export function createFlightCurves() {
  const cameraPoints = FLIGHT_STOPS.map((stop) => stop.cameraPos.clone())
  const lookAtPoints = FLIGHT_STOPS.map((stop) => stop.lookAt.clone())

  return {
    cameraCurve: new THREE.CatmullRomCurve3(
      cameraPoints,
      false,
      'centripetal',
      0.5,
    ),
    lookCurve: new THREE.CatmullRomCurve3(
      lookAtPoints,
      false,
      'centripetal',
      0.5,
    ),
  }
}
