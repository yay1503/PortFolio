import * as THREE from 'three'

export const PORTFOLIO_STOPS = [
  {
    id: 'about',
    label: 'About',
    progress: 0.0,
    cameraPos: new THREE.Vector3(5.2, 2.55, -8.8),
    lookAtPos: new THREE.Vector3(10.2, 3.6, -18.2),
  },
  {
    id: 'skills',
    label: 'Skills',
    progress: 0.25,
    cameraPos: new THREE.Vector3(22.0, 7.5, -34.0),
    lookAtPos: new THREE.Vector3(30.0, 9.2, -48.0),
  },
  {
    id: 'projects',
    label: 'Projects',
    progress: 0.5,
    cameraPos: new THREE.Vector3(10.0, 3.0, -64.0),
    lookAtPos: new THREE.Vector3(4.0, 2.0, -80.0),
  },
  {
    id: 'experience',
    label: 'Experience',
    progress: 0.75,
    cameraPos: new THREE.Vector3(26.0, -1.5, -94.0),
    lookAtPos: new THREE.Vector3(32.0, 0.5, -110.0),
  },
  {
    id: 'contact',
    label: 'Contact',
    progress: 1.0,
    cameraPos: new THREE.Vector3(14.0, 2.0, -124.0),
    lookAtPos: new THREE.Vector3(14.0, 2.5, -142.0),
  },
]

export const SECTION_IDS = PORTFOLIO_STOPS.map((stop) => stop.id)

export function createFlightCurves() {
  const cameraPoints = PORTFOLIO_STOPS.map((stop) => stop.cameraPos.clone())
  const lookAtPoints = PORTFOLIO_STOPS.map((stop) => stop.lookAtPos.clone())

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
