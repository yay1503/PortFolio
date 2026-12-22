import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { STOP_BY_ID } from '../config/flightStops'
import { portfolioData } from '../data/portfolioData'
import {
  educationMissionRef,
  educationScreenAnchorsRef,
  scrollProgressRef,
  usePortfolioStore,
} from '../store/usePortfolioStore'
import { spaceAudio } from '../utils/spaceAudio'

const UP_VEC = new THREE.Vector3(0, 1, 0)
const Z_AXIS = new THREE.Vector3(0, 0, 1)
const LOOK_MAT = new THREE.Matrix4()
const Q_TILT = new THREE.Quaternion()
const Q_SPIN = new THREE.Quaternion()
const EULER_TMP = new THREE.Euler(0, 0, 0, 'YXZ')
const NORMAL_TMP = new THREE.Vector3()
const AXIS_TMP = new THREE.Vector3()

const MIN_TILT_RAD = THREE.MathUtils.degToRad(24)
const MAX_TILT_RAD = THREE.MathUtils.degToRad(58)

const STAGE_IDS = ['school', 'junior-college', 'iit-jodhpur']

// Distinct opposing 3D diagonal gimbal planes (each clamped strictly within [24°, 58°] of camera view)
const RING_SPECS = [
  {
    id: 'school',
    idx: 0,
    radius: 2.35,
    tube: 0.056,
    scaleInner: 2.20,
    scaleOuter: 2.50,
    baseRx: 0.62,
    baseRy: -0.42,
    swayAmpX: 0.065,
    swayAmpY: 0.075,
    swayFreqX: 0.31,
    swayFreqY: 0.24,
    activeTiltBias: -0.10, // subtly faces camera slightly more when selected (still >= 24°)
    spinSpeed: 0.11,
    particleCountDesktop: 60,
    particleCountMobile: 24,
    pulseSpeed: 0.24,
    pulseSeed: 0.12,
    majorDiv: 12.0,
    minorDiv: 72.0,
  },
  {
    id: 'junior-college',
    idx: 1,
    radius: 1.72,
    tube: 0.048,
    scaleInner: 1.59,
    scaleOuter: 1.85,
    baseRx: -0.52,
    baseRy: 0.55,
    swayAmpX: 0.070,
    swayAmpY: 0.075,
    swayFreqX: 0.37,
    swayFreqY: 0.28,
    activeTiltBias: -0.09,
    spinSpeed: -0.145,
    particleCountDesktop: 50,
    particleCountMobile: 20,
    pulseSpeed: 0.31,
    pulseSeed: 0.47,
    majorDiv: 12.0,
    minorDiv: 60.0,
  },
  {
    id: 'iit-jodhpur',
    idx: 2,
    radius: 1.12,
    tube: 0.042,
    scaleInner: 1.00,
    scaleOuter: 1.24,
    baseRx: 0.44,
    baseRy: 0.28,
    swayAmpX: 0.055,
    swayAmpY: 0.065,
    swayFreqX: 0.43,
    swayFreqY: 0.33,
    activeTiltBias: -0.06,
    spinSpeed: 0.19,
    particleCountDesktop: 40,
    particleCountMobile: 16,
    pulseSpeed: 0.38,
    pulseSeed: 0.78,
    majorDiv: 8.0,
    minorDiv: 48.0,
  },
]

// Dark obsidian gravitational singularity core: jet-black center + shimmering Einstein Fresnel rim
const coreVertexShader = /* glsl */ `
  varying vec3 vNormalView;
  varying vec3 vViewPos;
  varying vec3 vLocalDir;

  void main() {
    vLocalDir = normalize(position);
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vViewPos = mvPos.xyz;
    vNormalView = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * mvPos;
  }
`

const coreFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uGlobalFade;
  uniform float uActiveBoost;

  varying vec3 vNormalView;
  varying vec3 vViewPos;
  varying vec3 vLocalDir;

  void main() {
    vec3 N = normalize(vNormalView);
    vec3 V = normalize(-vViewPos);
    float ndv = clamp(dot(N, V), 0.0, 1.0);

    // Razor-thin Einstein Fresnel rim along the dark silhouette
    float rim = pow(1.0 - ndv, 3.2);
    float innerRim = pow(1.0 - ndv, 6.5);

    // Subtle smooth azimuthal shimmer (no harsh flickering, zero sine hashes)
    float az = atan(vLocalDir.y, vLocalDir.x);
    float shimmer = 0.88 + 0.12 * cos(az * 3.0 - uTime * 1.15) * sin(vLocalDir.z * 2.5 + uTime * 0.65);

    vec3 obsidian = vec3(0.008, 0.012, 0.031); // #020308 pure absorption core
    vec3 champagne = vec3(0.902, 0.761, 0.502); // #E6C280
    vec3 starlight = vec3(1.000, 0.957, 0.839); // #FFF4D6

    float boost = mix(0.85, 1.28, uActiveBoost);
    vec3 col = obsidian + champagne * rim * 1.12 * shimmer * boost + starlight * innerRim * 1.65 * shimmer * boost;
    gl_FragColor = vec4(col, uGlobalFade);
  }
`

// Etched degree-scale band shader sitting strictly in each gimbal ring's plane
const scaleVertexShader = /* glsl */ `
  varying vec3 vLocalPos;
  void main() {
    vLocalPos = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const scaleFragmentShader = /* glsl */ `
  uniform float uRadius;
  uniform float uMajorDiv;
  uniform float uMinorDiv;
  uniform float uActive;
  uniform float uGlobalFade;
  uniform float uPulsePhase;

  varying vec3 vLocalPos;

  void main() {
    float r = length(vLocalPos.xy);
    float ang = atan(vLocalPos.y, vLocalPos.x); // -PI..PI
    float ang01 = fract(ang / 6.2831853 + 0.5);

    // Normalized radial offset from machined ring centerline
    float dr = abs(r - uRadius);
    float dOuter = r - uRadius;

    // Fine radial tick marks (major every 30/45 deg, minor every 5/7.5 deg)
    float minorCell = abs(fract(ang01 * uMinorDiv) - 0.5);
    float minorTick = smoothstep(0.11, 0.03, minorCell) * step(0.048, dr) * step(dr, 0.092);

    float majorCell = abs(fract(ang01 * uMajorDiv) - 0.5);
    float majorTick = smoothstep(0.065, 0.015, majorCell) * step(0.042, dr) * step(dr, 0.128);

    // Four cardinal calibration hairlines
    float quadCell = abs(fract(ang01 * 4.0) - 0.5);
    float quadLine = smoothstep(0.022, 0.005, quadCell) * step(0.035, dOuter) * step(dOuter, 0.145);

    // Razor-thin concentric engraved hairline circles
    float trackIn = smoothstep(0.0085, 0.0015, abs(dr - 0.056));
    float trackOut = smoothstep(0.0075, 0.0015, abs(dr - 0.105)) * 0.45;

    float pattern = clamp(minorTick * 0.55 + majorTick * 0.95 + quadLine * 1.1 + trackIn * 0.45 + trackOut * 0.35, 0.0, 1.0);
    if (pattern <= 0.01) discard;

    // Traveling champagne-gold telemetry pulse around the active ring
    float dPulse = abs(ang01 - uPulsePhase);
    dPulse = min(dPulse, 1.0 - dPulse);
    float pulse = exp(-dPulse * dPulse * 140.0) * uActive;

    vec3 silver = vec3(0.580, 0.639, 0.722);    // #94A3B8
    vec3 champagne = vec3(0.902, 0.761, 0.502); // #E6C280
    vec3 starlight = vec3(1.000, 0.957, 0.839); // #FFF4D6

    vec3 baseCol = mix(silver, champagne, uActive * 0.92);
    vec3 col = baseCol * (0.72 + uActive * 0.55) + starlight * pulse * 1.45;
    float alpha = pattern * mix(0.32, 0.86, uActive) * uGlobalFade;
    alpha = clamp(alpha + pulse * trackIn * 0.9 * uGlobalFade, 0.0, 1.0);
    if (alpha <= 0.004) discard;
    gl_FragColor = vec4(col, alpha);
  }
`

// Luminous edge filament + traveling champagne-gold signal pulse hugging each titanium ring
const filamentVertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const filamentFragmentShader = /* glsl */ `
  uniform float uActive;
  uniform float uPulsePhase;
  uniform float uGlobalFade;

  varying vec2 vUv;

  void main() {
    float dPulse = abs(vUv.x - uPulsePhase);
    dPulse = min(dPulse, 1.0 - dPulse);
    float pulse = exp(-dPulse * dPulse * 95.0);
    float wakeDist = fract(uPulsePhase - vUv.x);
    float wake = exp(-wakeDist * wakeDist * 26.0) * step(wakeDist, 0.35) * 0.48;

    vec3 silver = vec3(0.58, 0.64, 0.72);
    vec3 champagne = vec3(0.902, 0.761, 0.502); // #E6C280
    vec3 starlight = vec3(1.000, 0.957, 0.839); // #FFF4D6

    vec3 base = mix(silver * 0.42, champagne * 1.32, uActive);
    vec3 col = base + starlight * (pulse * 1.65 + wake * 0.75) * (0.25 + 0.75 * uActive);
    float alpha = clamp((mix(0.18, 0.72, uActive) + (pulse * 0.85 + wake * 0.4) * uActive) * uGlobalFade, 0.0, 1.0);
    if (alpha <= 0.004) discard;
    gl_FragColor = vec4(col, alpha);
  }
`

// GPU orbital particle stream shader (core accretion halo + ring tracks)
const particleVertexShader = /* glsl */ `
  attribute float aAngle;
  attribute float aRadius;
  attribute float aZOffset;
  attribute float aSize;
  attribute float aAlpha;
  attribute float aMixGold;

  uniform float uOrbitAngle;
  uniform float uPixelRatio;

  varying float vAlpha;
  varying float vMixGold;

  void main() {
    vAlpha = aAlpha;
    vMixGold = aMixGold;
    float ang = aAngle + uOrbitAngle;
    vec3 pos = vec3(cos(ang) * aRadius, sin(ang) * aRadius, aZOffset);
    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    float dist = max(-mvPos.z, 2.0);
    gl_PointSize = clamp(aSize * uPixelRatio * (20.0 / dist), 1.4, 9.5);
    gl_Position = projectionMatrix * mvPos;
  }
`

const particleFragmentShader = /* glsl */ `
  uniform float uGlobalFade;
  uniform float uActiveBoost;
  uniform vec3 uColorA;
  uniform vec3 uColorB;

  varying float vAlpha;
  varying float vMixGold;

  void main() {
    vec2 c = gl_PointCoord - 0.5;
    float d = length(c) * 2.0;
    if (d > 1.0) discard;
    float soft = smoothstep(1.0, 0.0, d);
    soft = soft * soft;
    vec3 col = mix(uColorA, uColorB, vMixGold) * (0.92 + uActiveBoost * 0.52);
    float alpha = soft * vAlpha * (0.48 + uActiveBoost * 0.52) * uGlobalFade;
    if (alpha <= 0.004) discard;
    gl_FragColor = vec4(col, alpha);
  }
`

function mulberry32(seed) {
  let s = seed >>> 0
  return () => {
    s += 0x6d2b79f5
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function createSubtleMistTexture() {
  const size = 256
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)
  // Restraint: deep dark warm-amber center fading through #0E1326 midnight navy
  g.addColorStop(0.0, 'rgba(28, 21, 12, 1.0)')
  g.addColorStop(0.28, 'rgba(34, 26, 18, 0.72)')
  g.addColorStop(0.58, 'rgba(14, 19, 38, 0.42)')
  g.addColorStop(0.84, 'rgba(10, 14, 28, 0.12)')
  g.addColorStop(1.0, 'rgba(6, 9, 20, 0.0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, size, size)
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.needsUpdate = true
  return tex
}

function createCoreHaloTexture() {
  const size = 256
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2)
  g.addColorStop(0.0, 'rgba(0, 0, 0, 0.0)')
  g.addColorStop(0.32, 'rgba(230, 194, 128, 0.48)')
  g.addColorStop(0.52, 'rgba(255, 244, 214, 0.18)')
  g.addColorStop(0.78, 'rgba(148, 163, 184, 0.05)')
  g.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, size, size)
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.needsUpdate = true
  return tex
}

function createRingParticleGeometry(count, radius, seed) {
  const rand = mulberry32(seed)
  const positions = new Float32Array(count * 3)
  const angles = new Float32Array(count)
  const radii = new Float32Array(count)
  const zOffs = new Float32Array(count)
  const sizes = new Float32Array(count)
  const alphas = new Float32Array(count)
  const mixGold = new Float32Array(count)

  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + (rand() - 0.5) * 0.22
    const r = radius + (rand() - 0.5) * 0.16
    angles[i] = a
    radii[i] = r
    zOffs[i] = (rand() - 0.5) * 0.07
    positions[i * 3 + 0] = Math.cos(a) * r
    positions[i * 3 + 1] = Math.sin(a) * r
    positions[i * 3 + 2] = zOffs[i]
    sizes[i] = 1.8 + rand() * 3.2
    alphas[i] = 0.35 + rand() * 0.45
    mixGold[i] = rand()
  }

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geo.setAttribute('aAngle', new THREE.BufferAttribute(angles, 1))
  geo.setAttribute('aRadius', new THREE.BufferAttribute(radii, 1))
  geo.setAttribute('aZOffset', new THREE.BufferAttribute(zOffs, 1))
  geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1))
  geo.setAttribute('aAlpha', new THREE.BufferAttribute(alphas, 1))
  geo.setAttribute('aMixGold', new THREE.BufferAttribute(mixGold, 1))
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), radius + 0.5)
  return geo
}

function createCoreAccretionGeometry(count) {
  const rand = mulberry32(990123)
  const positions = new Float32Array(count * 3)
  const angles = new Float32Array(count)
  const radii = new Float32Array(count)
  const zOffs = new Float32Array(count)
  const sizes = new Float32Array(count)
  const alphas = new Float32Array(count)
  const mixGold = new Float32Array(count)

  for (let i = 0; i < count; i++) {
    const a = rand() * Math.PI * 2
    // Concentrate delicately near the obsidian core's Einstein silhouette
    const t = Math.pow(rand(), 1.35)
    const r = 0.44 + t * 0.46
    angles[i] = a
    radii[i] = r
    zOffs[i] = (rand() - 0.5) * (0.08 + t * 0.22)
    positions[i * 3 + 0] = Math.cos(a) * r
    positions[i * 3 + 1] = Math.sin(a) * r
    positions[i * 3 + 2] = zOffs[i]
    sizes[i] = 1.6 + rand() * 3.0
    alphas[i] = 0.35 + rand() * 0.30
    mixGold[i] = rand()
  }

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geo.setAttribute('aAngle', new THREE.BufferAttribute(angles, 1))
  geo.setAttribute('aRadius', new THREE.BufferAttribute(radii, 1))
  geo.setAttribute('aZOffset', new THREE.BufferAttribute(zOffs, 1))
  geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1))
  geo.setAttribute('aAlpha', new THREE.BufferAttribute(alphas, 1))
  geo.setAttribute('aMixGold', new THREE.BufferAttribute(mixGold, 1))
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1.2)
  return geo
}

export default function EducationAstrolabe3D({ activeEducationId, onSelectStage }) {
  const size = useThree((state) => state.size)
  const dpr = useThree((state) => state.viewport.dpr)
  const isMobile = size.width < 768

  const hoveredStage = usePortfolioStore((state) => state.hoveredStage)
  const focusedEducationStage = usePortfolioStore((state) => state.focusedEducationStage)
  const setHoveredStage = usePortfolioStore((state) => state.setHoveredStage)
  const setFocusedEducationStage = usePortfolioStore((state) => state.setFocusedEducationStage)

  const rootRef = useRef(null)
  const astrolabeGroupRef = useRef(null)
  const coreHaloGroupRef = useRef(null)
  const ringPivotRefs = useRef([null, null, null])
  const ringBodyMatRefs = useRef([null, null, null])
  const scaleMatRefs = useRef([null, null, null])
  const filamentMatRefs = useRef([null, null, null])
  const particleMatRefs = useRef([null, null, null])
  const coreMatRef = useRef(null)
  const coreHaloMatRef = useRef(null)
  const coreParticlesMatRef = useRef(null)
  const mistMatRef = useRef(null)

  const activeWeightsRef = useRef([0, 0, 1])
  const ringSpinRef = useRef([0.2, 1.4, 2.6])
  const orbitAnglesRef = useRef([0, 0, 0])
  const pulsePhasesRef = useRef(RING_SPECS.map((s) => s.pulseSeed))
  const coreOrbitAngleRef = useRef(0)
  const parallaxRef = useRef({ rx: 0, ry: 0 })
  const fadeRef = useRef(0)
  const cgpaAnimRef = useRef(0)

  const eduStop = STOP_BY_ID.education
  const targetCgpa = portfolioData.education[2]?.cgpa ?? 8.85
  const targetCgpaScale = portfolioData.education[2]?.cgpaScale ?? 10
  const targetCgpaRatio = Math.max(0, Math.min(1, targetCgpa / targetCgpaScale))

  const focusedId =
    focusedEducationStage !== null && STAGE_IDS[focusedEducationStage]
      ? STAGE_IDS[focusedEducationStage]
      : null
  const activeId = activeEducationId ?? hoveredStage ?? focusedId ?? 'iit-jodhpur'

  const baseQuat = useMemo(() => {
    LOOK_MAT.lookAt(eduStop.cameraPos, eduStop.sectionPos, UP_VEC)
    return new THREE.Quaternion().setFromRotationMatrix(LOOK_MAT)
  }, [eduStop])

  const resources = useMemo(() => {
    const pixelRatio = Math.min(dpr || 1, 1.5)
    const mistTex = createSubtleMistTexture()
    const coreHaloTex = createCoreHaloTexture()
    const coreAccretionGeo = createCoreAccretionGeometry(isMobile ? 70 : 180)
    const coreUniforms = {
      uTime: { value: 0 },
      uGlobalFade: { value: 0 },
      uActiveBoost: { value: 1 },
    }
    const coreParticlesUniforms = {
      uOrbitAngle: { value: 0 },
      uPixelRatio: { value: pixelRatio },
      uGlobalFade: { value: 0 },
      uActiveBoost: { value: 0.85 },
      uColorA: { value: new THREE.Color('#FFF4D6') },
      uColorB: { value: new THREE.Color('#E6C280') },
    }

    const rings = RING_SPECS.map((spec, idx) => ({
      ...spec,
      particleGeo: createRingParticleGeometry(
        isMobile ? spec.particleCountMobile : spec.particleCountDesktop,
        spec.radius,
        4011 + idx * 719,
      ),
      scaleUniforms: {
        uRadius: { value: spec.radius },
        uMajorDiv: { value: spec.majorDiv },
        uMinorDiv: { value: spec.minorDiv },
        uActive: { value: spec.id === 'iit-jodhpur' ? 1 : 0 },
        uGlobalFade: { value: 0 },
        uPulsePhase: { value: spec.pulseSeed },
      },
      filamentUniforms: {
        uActive: { value: spec.id === 'iit-jodhpur' ? 1 : 0 },
        uPulsePhase: { value: spec.pulseSeed },
        uGlobalFade: { value: 0 },
      },
      particleUniforms: {
        uOrbitAngle: { value: 0 },
        uPixelRatio: { value: pixelRatio },
        uGlobalFade: { value: 0 },
        uActiveBoost: { value: spec.id === 'iit-jodhpur' ? 1 : 0 },
        uColorA: { value: new THREE.Color('#CBD5E1') },
        uColorB: { value: new THREE.Color('#E6C280') },
      },
    }))

    return { mistTex, coreHaloTex, coreAccretionGeo, coreUniforms, coreParticlesUniforms, rings }
  }, [isMobile, dpr])

  useEffect(() => {
    const sMats = scaleMatRefs.current.slice()
    const fMats = filamentMatRefs.current.slice()
    const pMats = particleMatRefs.current.slice()
    const cMat = coreMatRef.current
    const cpMat = coreParticlesMatRef.current
    return () => {
      resources.mistTex.dispose()
      resources.coreHaloTex.dispose()
      resources.coreAccretionGeo.dispose()
      resources.rings.forEach((r) => r.particleGeo.dispose())
      sMats.forEach((m) => m?.dispose())
      fMats.forEach((m) => m?.dispose())
      pMats.forEach((m) => m?.dispose())
      cMat?.dispose()
      cpMat?.dispose()
    }
  }, [resources])

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05)
    const act = usePortfolioStore.getState().act
    const dist = Math.abs(scrollProgressRef.current - 0.8)
    const show = !isMobile && act === 5 && dist <= 0.13

    if (rootRef.current) {
      rootRef.current.visible = show
    }
    if (!show) {
      fadeRef.current = 0
      cgpaAnimRef.current = 0
      return
    }

    // Keep old leader anchors hidden cleanly
    const anchors = educationScreenAnchorsRef.current
    anchors.nebula.visible = false
    anchors.protostar.visible = false
    anchors.star.visible = false
    anchors.launchTag.visible = false
    anchors.hereTag.visible = false

    educationMissionRef.current.docked = true
    educationMissionRef.current.cardOpacity = [1, 1, 1]
    if (cgpaAnimRef.current < 1) {
      cgpaAnimRef.current = Math.min(1, cgpaAnimRef.current + dt / 1.15)
      const eased = 1 - Math.pow(1 - cgpaAnimRef.current, 3)
      educationMissionRef.current.cgpaProgress = targetCgpaRatio * eased
      educationMissionRef.current.cgpa = targetCgpa * eased
    }

    const targetFade = dist <= 0.06 ? 1 : Math.max(0, 1 - (dist - 0.06) / 0.065)
    fadeRef.current = THREE.MathUtils.damp(fadeRef.current, targetFade, 6.5, dt)
    const gFade = fadeRef.current
    const elapsed = state.clock.elapsedTime

    // Subtle mouse-driven parallax (clamped so rings remain comfortably inside [18°, 58°])
    const px = state.pointer.x
    const py = state.pointer.y
    parallaxRef.current.rx = THREE.MathUtils.damp(parallaxRef.current.rx, -py * 0.08, 3.4, dt)
    parallaxRef.current.ry = THREE.MathUtils.damp(parallaxRef.current.ry, px * 0.08, 3.4, dt)

    if (astrolabeGroupRef.current) {
      astrolabeGroupRef.current.rotation.set(parallaxRef.current.rx, parallaxRef.current.ry, 0)
      astrolabeGroupRef.current.position.y = -0.05 + Math.sin(elapsed * 0.56) * 0.07
    }

    // Obsidian singularity core & accretion particle halo
    const isIitj = activeId === 'iit-jodhpur'
    coreOrbitAngleRef.current += (isIitj ? 0.24 : 0.14) * dt
    if (coreMatRef.current) {
      coreMatRef.current.uniforms.uTime.value = elapsed
      coreMatRef.current.uniforms.uGlobalFade.value = gFade
      coreMatRef.current.uniforms.uActiveBoost.value = THREE.MathUtils.damp(
        coreMatRef.current.uniforms.uActiveBoost.value,
        isIitj ? 1.0 : 0.35,
        5.0,
        dt,
      )
    }
    if (coreHaloMatRef.current) {
      coreHaloMatRef.current.opacity = THREE.MathUtils.damp(
        coreHaloMatRef.current.opacity,
        (isIitj ? 0.34 : 0.20) * gFade,
        5.0,
        dt,
      )
    }
    if (coreParticlesMatRef.current) {
      coreParticlesMatRef.current.uniforms.uOrbitAngle.value = coreOrbitAngleRef.current
      coreParticlesMatRef.current.uniforms.uGlobalFade.value = gFade
      coreParticlesMatRef.current.uniforms.uActiveBoost.value = THREE.MathUtils.damp(
        coreParticlesMatRef.current.uniforms.uActiveBoost.value,
        isIitj ? 1.0 : 0.45,
        5.0,
        dt,
      )
    }
    if (coreHaloGroupRef.current) {
      coreHaloGroupRef.current.rotation.set(0.54 + Math.sin(elapsed * 0.3) * 0.05, 0.22, elapsed * 0.04)
    }

    if (mistMatRef.current) {
      mistMatRef.current.opacity = 0.14 * gFade
    }

    // Update each precision-etched brushed-titanium gimbal ring
    for (let i = 0; i < RING_SPECS.length; i++) {
      const spec = RING_SPECS[i]
      const isActive = activeId === spec.id
      const w = THREE.MathUtils.damp(activeWeightsRef.current[i], isActive ? 1.0 : 0.0, 5.5, dt)
      activeWeightsRef.current[i] = w

      // Distinct opposing diagonal gimbal tilt with gentle clamped sway strictly within [24°, 58°]
      const swayX = Math.sin(elapsed * spec.swayFreqX + i * 1.9) * spec.swayAmpX
      const swayY = Math.cos(elapsed * spec.swayFreqY + i * 2.4) * spec.swayAmpY
      const scaleBias = 1.0 + w * spec.activeTiltBias
      const rx = (spec.baseRx + swayX) * scaleBias
      const ry = (spec.baseRy + swayY) * scaleBias

      EULER_TMP.set(rx, ry, 0)
      Q_TILT.setFromEuler(EULER_TMP)

      // Exact polar angle clamp of ring normal vs camera view axis (+Z) into [24°, 58°]
      NORMAL_TMP.set(0, 0, 1).applyQuaternion(Q_TILT).normalize()
      const theta = Math.acos(THREE.MathUtils.clamp(NORMAL_TMP.z, -1, 1))
      if (theta < MIN_TILT_RAD || theta > MAX_TILT_RAD) {
        const clamped = THREE.MathUtils.clamp(theta, MIN_TILT_RAD, MAX_TILT_RAD)
        AXIS_TMP.crossVectors(NORMAL_TMP, Z_AXIS)
        if (AXIS_TMP.lengthSq() > 1e-6) {
          AXIS_TMP.normalize()
          Q_SPIN.setFromAxisAngle(AXIS_TMP, theta - clamped)
          Q_TILT.premultiply(Q_SPIN)
        }
      }

      // Spin continuously around the ring's own tilted local Z orbital axis
      ringSpinRef.current[i] += spec.spinSpeed * (0.72 + w * 0.45) * dt
      Q_SPIN.setFromAxisAngle(Z_AXIS, ringSpinRef.current[i])

      const pivot = ringPivotRefs.current[i]
      if (pivot) {
        pivot.quaternion.copy(Q_TILT).multiply(Q_SPIN)
      }

      // Orbit particle streams & traveling champagne-gold signal pulse
      orbitAnglesRef.current[i] += spec.spinSpeed * (1.0 + w * 1.15) * dt
      pulsePhasesRef.current[i] = (pulsePhasesRef.current[i] + spec.pulseSpeed * (0.65 + w * 0.8) * dt) % 1.0

      // Dark anodized titanium body remains clearly readable when inactive (opacity 0.62 -> 1.0)
      const bodyMat = ringBodyMatRefs.current[i]
      if (bodyMat) {
        bodyMat.opacity = THREE.MathUtils.damp(
          bodyMat.opacity,
          THREE.MathUtils.lerp(0.62, 1.0, w) * gFade,
          6.0,
          dt,
        )
        bodyMat.emissiveIntensity = THREE.MathUtils.lerp(0.14, 0.36, w)
      }

      const scaleMat = scaleMatRefs.current[i]
      if (scaleMat) {
        scaleMat.uniforms.uActive.value = w
        scaleMat.uniforms.uGlobalFade.value = gFade
        scaleMat.uniforms.uPulsePhase.value = pulsePhasesRef.current[i]
      }

      const filMat = filamentMatRefs.current[i]
      if (filMat) {
        filMat.uniforms.uActive.value = w
        filMat.uniforms.uGlobalFade.value = gFade
        filMat.uniforms.uPulsePhase.value = pulsePhasesRef.current[i]
      }

      const pMat = particleMatRefs.current[i]
      if (pMat) {
        pMat.uniforms.uOrbitAngle.value = orbitAnglesRef.current[i]
        pMat.uniforms.uGlobalFade.value = gFade
        pMat.uniforms.uActiveBoost.value = w
      }
    }
  })

  const makeRingHandlers = (stageId, idx) => ({
    onPointerOver: (e) => {
      e.stopPropagation()
      document.body.style.cursor = 'pointer'
      setHoveredStage(stageId)
    },
    onPointerOut: (e) => {
      e.stopPropagation()
      document.body.style.cursor = ''
      if (usePortfolioStore.getState().hoveredStage === stageId) {
        setHoveredStage(null)
      }
    },
    onClick: (e) => {
      e.stopPropagation()
      spaceAudio.playStellarHum(idx)
      if (onSelectStage) {
        onSelectStage(stageId)
      } else {
        setFocusedEducationStage(idx)
      }
    },
  })

  return (
    <group
      ref={rootRef}
      name="education-astrolabe-3d"
      position={eduStop.sectionPos}
      quaternion={baseQuat}
      visible={false}
    >
      {/* Left ~45% split-screen centerpiece, vertically centered */}
      <group ref={astrolabeGroupRef} position={[-3.35, -0.05, 0]} scale={1.48}>
        {/* Local key/rim metallic light rig (physical decay keeps zero bleed to other stops) */}
        <pointLight position={[-4.6, 4.4, 5.2]} color="#E2ECFA" intensity={125} distance={16} decay={2} />
        <pointLight position={[4.8, -3.2, 3.0]} color="#E6C280" intensity={72} distance={14} decay={2} />
        <pointLight position={[0.0, 0.0, 0.6]} color="#E6C280" intensity={8} distance={6} decay={2} />

        {/* Ultra-feathered #0E1326 / #1C150C atmospheric mist anchor */}
        <sprite position={[0, 0, -2.2]} scale={[10.4, 10.4, 1]} renderOrder={-3}>
          <spriteMaterial
            ref={mistMatRef}
            map={resources.mistTex}
            transparent
            opacity={0.14}
            depthWrite={false}
          />
        </sprite>

        {/* 3 Precision-Etched Brushed-Titanium Gimbal Rings */}
        {resources.rings.map((ring, i) => {
          const handlers = makeRingHandlers(ring.id, ring.idx)
          return (
            <group
              key={ring.id}
              ref={(el) => {
                ringPivotRefs.current[i] = el
              }}
            >
              {/* Dark anodized titanium machined torus */}
              <mesh {...handlers}>
                <torusGeometry args={[ring.radius, ring.tube, 22, 112]} />
                <meshStandardMaterial
                  ref={(el) => {
                    ringBodyMatRefs.current[i] = el
                  }}
                  color="#141824"
                  emissive="#94A3B8"
                  emissiveIntensity={0.14}
                  metalness={0.85}
                  roughness={0.28}
                  transparent
                  opacity={ring.id === 'iit-jodhpur' ? 1.0 : 0.62}
                />
              </mesh>

              {/* Custom GLSL etched degree-scale band lying strictly in ring's face plane */}
              <mesh renderOrder={1}>
                <ringGeometry args={[ring.scaleInner, ring.scaleOuter, 128]} />
                <shaderMaterial
                  ref={(el) => {
                    scaleMatRefs.current[i] = el
                  }}
                  vertexShader={scaleVertexShader}
                  fragmentShader={scaleFragmentShader}
                  uniforms={ring.scaleUniforms}
                  transparent
                  depthWrite={false}
                  side={THREE.DoubleSide}
                  blending={THREE.AdditiveBlending}
                />
              </mesh>

              {/* Luminous champagne-gold outer-rim edge filament + traveling signal pulse */}
              <mesh renderOrder={2}>
                <torusGeometry args={[ring.radius + ring.tube * 0.96, 0.013, 10, 112]} />
                <shaderMaterial
                  ref={(el) => {
                    filamentMatRefs.current[i] = el
                  }}
                  vertexShader={filamentVertexShader}
                  fragmentShader={filamentFragmentShader}
                  uniforms={ring.filamentUniforms}
                  transparent
                  depthWrite={false}
                  blending={THREE.AdditiveBlending}
                  toneMapped={false}
                />
              </mesh>

              {/* Delicate orbital micro-particle stream along the ring track */}
              <points geometry={ring.particleGeo} renderOrder={3}>
                <shaderMaterial
                  ref={(el) => {
                    particleMatRefs.current[i] = el
                  }}
                  vertexShader={particleVertexShader}
                  fragmentShader={particleFragmentShader}
                  uniforms={ring.particleUniforms}
                  transparent
                  depthWrite={false}
                  blending={THREE.AdditiveBlending}
                />
              </points>
            </group>
          )
        })}

        {/* Obsidian Gravitational Singularity Core (r=0.36) with Einstein Fresnel Rim */}
        <mesh {...makeRingHandlers('iit-jodhpur', 2)} renderOrder={1}>
          <sphereGeometry args={[0.36, 48, 48]} />
          <shaderMaterial
            ref={coreMatRef}
            vertexShader={coreVertexShader}
            fragmentShader={coreFragmentShader}
            uniforms={resources.coreUniforms}
            transparent
            toneMapped={false}
          />
        </mesh>

        {/* Subtle golden-white corona graze strictly outside the obsidian silhouette */}
        <sprite scale={[1.65, 1.65, 1]} renderOrder={0}>
          <spriteMaterial
            ref={coreHaloMatRef}
            map={resources.coreHaloTex}
            transparent
            opacity={0.34}
            depthWrite={false}
            blending={THREE.AdditiveBlending}
          />
        </sprite>

        {/* Delicate slow-orbiting micro-particle accretion halo (180 desktop / 70 mobile) */}
        <group ref={coreHaloGroupRef} rotation={[0.54, 0.22, 0]}>
          <points geometry={resources.coreAccretionGeo} renderOrder={2}>
            <shaderMaterial
              ref={coreParticlesMatRef}
              vertexShader={particleVertexShader}
              fragmentShader={particleFragmentShader}
              uniforms={resources.coreParticlesUniforms}
              transparent
              depthWrite={false}
              blending={THREE.AdditiveBlending}
            />
          </points>
        </group>
      </group>
    </group>
  )
}
