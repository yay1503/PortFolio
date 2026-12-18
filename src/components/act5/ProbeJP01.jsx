import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { STOP_BY_ID } from '../../config/flightStops'

const SCRATCH_WORLD_POS = new THREE.Vector3()
const SCRATCH_LOCAL_BH = new THREE.Vector3()
const SCRATCH_INV_MAT = new THREE.Matrix4()
const SCRATCH_DIR = new THREE.Vector3()
const SCRATCH_AXIS_X = new THREE.Vector3(1, 0, 0)
const SCRATCH_AXIS_Y = new THREE.Vector3(0, 1, 0)
const SCRATCH_QUAT = new THREE.Quaternion()

// Quad positions at rear of main bus (~z = -0.26): NE, NW, SW, SE
const THRUSTER_QUADS = [
  { pos: [0.044, 0.032, -0.265], dir: [0.76, 0.65, 0] },
  { pos: [-0.044, 0.032, -0.265], dir: [-0.76, 0.65, 0] },
  { pos: [-0.044, -0.032, -0.265], dir: [-0.76, -0.65, 0] },
  { pos: [0.044, -0.032, -0.265], dir: [0.76, -0.65, 0] },
]

// Standoff offsets for 0.12-diameter Golden Record
const RECORD_STANDOFFS = [
  [0, 0.032, 0.032],
  [0, -0.032, 0.032],
  [0, -0.032, -0.032],
  [0, 0.032, -0.032],
]

// Swept radiator fin profile (0.22 tall blade at rear dorsal spine)
function createRadiatorGeometry() {
  const shape = new THREE.Shape()
  shape.moveTo(0.06, 0)
  shape.lineTo(-0.075, 0)
  shape.lineTo(-0.15, 0.22)
  shape.lineTo(-0.075, 0.22)
  shape.lineTo(0.025, 0.055)
  shape.closePath()

  const geom = new THREE.ExtrudeGeometry(shape, {
    depth: 0.0055,
    bevelEnabled: true,
    bevelThickness: 0.0012,
    bevelSize: 0.0012,
    bevelSegments: 2,
  })
  geom.translate(0, 0, -0.00275)
  // Extrude is in XY plane (X = Z_probe, Z = X_probe); rotate Y +90 deg so X->-Z or Y -90 so +X->+Z
  geom.rotateY(-Math.PI / 2)
  geom.computeVertexNormals()
  return geom
}

function createJp01LabelTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 128
  const ctx = canvas.getContext('2d')
  ctx.clearRect(0, 0, 512, 128)

  ctx.strokeStyle = 'rgba(184, 190, 201, 0.35)'
  ctx.lineWidth = 3
  ctx.strokeRect(18, 22, 476, 84)

  ctx.fillStyle = 'rgba(184, 190, 201, 0.60)'
  ctx.font = '600 64px "JetBrains Mono", "Consolas", monospace'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('JP-01', 256, 66)

  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 4
  tex.needsUpdate = true
  return tex
}

function createFoilCrinkleTexture() {
  const size = 128
  const data = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4
      const n1 = Math.sin(x * 0.45 + Math.cos(y * 0.38) * 2.1)
      const n2 = Math.cos(y * 0.52 - Math.sin(x * 0.41) * 1.9)
      const n3 = Math.sin((x + y) * 0.77) * 0.5
      const v = Math.max(0, Math.min(255, Math.round((0.5 + 0.2 * (n1 + n2 + n3)) * 255)))
      data[idx] = v
      data[idx + 1] = v
      data[idx + 2] = v
      data[idx + 3] = 255
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat)
  tex.wrapS = THREE.RepeatWrapping
  tex.wrapT = THREE.RepeatWrapping
  tex.repeat.set(3, 3)
  tex.needsUpdate = true
  return tex
}

function createSpaceEnvTexture() {
  const w = 64
  const h = 32
  const data = new Uint8Array(w * h * 4)
  for (let y = 0; y < h; y++) {
    const v = y / (h - 1) // 0 bottom -> 1 top
    const elev = (v - 0.5) * Math.PI
    for (let x = 0; x < w; x++) {
      const u = x / (w - 1)
      const az = u * Math.PI * 2
      const idx = (y * w + x) * 4

      // Deep navy cosmic fill (#111a33 upper hemisphere, #050814 lower)
      const skyMix = Math.max(0, Math.sin(elev) * 0.5 + 0.5)
      let r = 8 + skyMix * 24
      let g = 13 + skyMix * 38
      let b = 28 + skyMix * 74

      // Broad warm gold accretion horizon band on Black Hole hemisphere (az ~ 0..PI)
      const horizonBand = Math.exp(-Math.pow((elev - 0.08) / 0.24, 2))
      const frontAz = Math.max(0, Math.cos(az - 0.6))
      const goldBand = horizonBand * Math.pow(frontAz, 1.8)
      r += goldBand * 215
      g += goldBand * 165
      b += goldBand * 82

      // Sharp white-gold crescent highlight for crisp metallic specular rims & Golden Record glint
      const specAz = Math.pow(Math.max(0, Math.cos(az - 1.15)), 12)
      const specEl = Math.exp(-Math.pow((elev - 0.32) / 0.14, 2))
      const glint = specAz * specEl
      r += glint * 255
      g += glint * 238
      b += glint * 195

      data[idx] = Math.min(255, Math.round(r))
      data[idx + 1] = Math.min(255, Math.round(g))
      data[idx + 2] = Math.min(255, Math.round(b))
      data[idx + 3] = 255
    }
  }
  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat)
  tex.mapping = THREE.EquirectangularReflectionMapping
  tex.colorSpace = THREE.SRGBColorSpace
  tex.magFilter = THREE.LinearFilter
  tex.minFilter = THREE.LinearFilter
  tex.needsUpdate = true
  return tex
}

function createGoldenRecordTexture() {
  const size = 256
  const data = new Uint8Array(size * size * 4)
  const half = size * 0.5
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4
      const dx = (x - half) / half
      const dy = (y - half) / half
      const r = Math.hypot(dx, dy)
      const angle = Math.atan2(dy, dx)
      const grooves =
        r > 0.22 && r < 0.95
          ? 0.55 + 0.38 * Math.sin(r * 170.0) + 0.07 * Math.sin(angle * 4.0)
          : r <= 0.22
            ? 0.85
            : 0.45
      const v = Math.max(0, Math.min(255, Math.round(grooves * 255)))
      data[idx] = v
      data[idx + 1] = v
      data[idx + 2] = v
      data[idx + 3] = 255
    }
  }
  const tex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat)
  tex.needsUpdate = true
  return tex
}

const plumeVertexShader = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewPos;

  void main() {
    vUv = uv;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    vViewPos = -mvPos.xyz;
    vNormalView = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * mvPos;
  }
`

const plumeFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uThrottle;
  uniform float uIgnitionFlash;
  uniform float uIsOuter;

  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewPos;

  // WebGL-safe hash without sin artifacts
  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float noise2D(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash12(i);
    float b = hash12(i + vec2(1.0, 0.0));
    float c = hash12(i + vec2(0.0, 1.0));
    float d = hash12(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  void main() {
    // Plume cone base (vUv.y = 0.0) sits at nozzle exit; apex tip (vUv.y = 1.0) trails along -Z
    float axial = clamp(vUv.y, 0.0, 1.0);
    vec3 viewDir = normalize(vViewPos);
    float ndv = abs(dot(normalize(vNormalView), viewDir));
    float rimSoft = pow(clamp(ndv, 0.0, 1.0), mix(1.5, 2.2, uIsOuter));

    // Rapid scrolling exhaust turbulence
    float flow = uTime * (12.0 + uThrottle * 14.0);
    float n1 = noise2D(vec2(vUv.x * 10.0, axial * 8.0 - flow));
    float n2 = noise2D(vec2(vUv.x * 20.0 + 4.3, axial * 16.0 - flow * 1.45));
    float streakNoise = mix(0.74, 1.26, n1 * 0.65 + n2 * 0.35);

    float headFade = smoothstep(0.0, 0.035, axial);
    float tailFade = pow(max(0.0, 1.0 - axial), mix(1.45, 2.05, uIsOuter));

    // Longitudinal shock-diamond standing nodes clearly legible even at 0.3 cruise
    float diamondFreq = mix(20.0, 28.0, uThrottle);
    float diamondWave = max(0.0, cos(axial * diamondFreq));
    float shockDiamonds = pow(diamondWave, 5.0) * (1.0 - smoothstep(0.15, 0.82, axial));

    float activeWeight = smoothstep(0.01, 0.08, uThrottle + uIgnitionFlash);
    float intensity = (0.52 + 1.15 * uThrottle + 1.85 * uIgnitionFlash) * headFade * tailFade * rimSoft * streakNoise;
    intensity += shockDiamonds * (0.75 + 1.35 * uThrottle + 1.6 * uIgnitionFlash) * rimSoft;

    vec3 coreWhite = vec3(1.0, 1.0, 1.0);
    vec3 innerIceBlue = vec3(0.812, 0.902, 1.0);
    vec3 outerViolet = vec3(0.482, 0.380, 1.0);

    vec3 col;
    float alpha;
    if (uIsOuter > 0.5) {
      col = mix(outerViolet, innerIceBlue, 0.25 + 0.5 * uIgnitionFlash);
      alpha = clamp(intensity * 0.24, 0.0, 0.40);
    } else {
      float coreMask = exp(-axial * 4.2) + shockDiamonds * 0.85 + uIgnitionFlash * 0.7;
      col = mix(innerIceBlue, coreWhite, clamp(coreMask, 0.0, 1.0));
      alpha = clamp(intensity * 0.95, 0.0, 1.0);
    }

    // HDR multiplier for selective Bloom on active core & shock diamonds
    float bloomBoost = uIsOuter > 0.5 ? 1.25 : (1.55 + uThrottle * 1.05 + uIgnitionFlash * 1.75);
    gl_FragColor = vec4(col * bloomBoost, alpha * activeWeight);
  }
`

const shockRingFragmentShader = /* glsl */ `
  uniform float uProgress;
  varying vec2 vUv;

  void main() {
    vec2 centered = (vUv - 0.5) * 2.0;
    float r = length(centered);
    float ringRadius = mix(0.18, 0.92, uProgress);
    float thickness = mix(0.12, 0.03, uProgress);
    float band = exp(-pow((r - ringRadius) / max(thickness, 0.01), 2.0));
    float fade = (1.0 - smoothstep(0.15, 1.0, uProgress)) * (1.0 - smoothstep(0.85, 1.0, r));
    float alpha = band * fade;
    vec3 col = mix(vec3(0.812, 0.902, 1.0), vec3(1.0), 1.0 - uProgress);
    gl_FragColor = vec4(col * 2.4, alpha);
  }
`

const streakFragmentShader = /* glsl */ `
  uniform float uIntensity;
  varying vec2 vUv;

  void main() {
    vec2 d = abs(vUv - 0.5) * 2.0;
    float horiz = exp(-d.x * d.x * 4.5);
    float vert = exp(-d.y * d.y * 22.0);
    float core = exp(-(d.x * d.x * 16.0 + d.y * d.y * 42.0));
    float alpha = (horiz * vert * 0.45 + core * 0.75) * clamp(uIntensity, 0.0, 1.0);
    vec3 col = mix(vec3(0.482, 0.380, 1.0), vec3(0.812, 0.902, 1.0), horiz * 0.75);
    col = mix(col, vec3(1.0), core * 0.75);
    gl_FragColor = vec4(col * 1.65, alpha);
  }
`

const puffFragmentShader = /* glsl */ `
  uniform float uLife;
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewPos;

  void main() {
    // Attitude jet cylinder has nozzle at -Y (vUv.y = 0.0) and flared exit at +Y (vUv.y = 1.0)
    float axial = clamp(vUv.y, 0.0, 1.0);
    float ndv = abs(dot(normalize(vNormalView), normalize(vViewPos)));
    float edge = pow(clamp(ndv, 0.0, 1.0), 1.4);
    float axialMask = smoothstep(0.0, 0.08, axial) * pow(max(0.0, 1.0 - axial), 1.65);
    float env = sin(clamp(uLife, 0.0, 1.0) * 3.14159265);
    float alpha = axialMask * edge * env * 0.9;
    vec3 col = mix(vec3(0.48, 0.78, 1.0), vec3(0.95, 0.98, 1.0), 1.0 - axial * 0.7);
    gl_FragColor = vec4(col * 1.8, alpha);
  }
`

const sharedQuadVertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

export function createDefaultProbeState() {
  return {
    throttle: 0.3, // 0.0 = off, 1.0 = full burn (1.5-2.5u plume), 0.3 = cruise
    timeScale: 1.0, // slows beacon/plume/servos during time dilation
    trackBlackHole: true,
    dishTargetAngle: null, // optional radians override for gimbal azimuth
    recordGlint: 0.0, // 0..1 specular crescent glint + thin blue anamorphic streak on Golden Record
    triggerIgnition: false,
    triggerPuffMask: 0, // 4-bit mask (1|2|4|8) firing attitude thruster quads
  }
}

export default function ProbeJP01({
  position = [0, 0, 0],
  rotation = [0, 0, 0],
  scale = 1,
  blackHolePosition = STOP_BY_ID.contact.sectionPos,
  probeStateRef: externalStateRef,
  dishRef: externalDishRef,
  scienceBoomRef: externalScienceBoomRef,
  includeKeyLights = true,
  visible = true,
  children,
}) {
  const rootGroupRef = useRef(null)
  const internalDishRef = useRef(null)
  const internalBoomRef = useRef(null)
  const internalStateRef = useRef(createDefaultProbeState())

  const stateRef = externalStateRef || internalStateRef

  const beaconMatRef = useRef(null)
  const beaconLightRef = useRef(null)
  const plumeGroupRef = useRef(null)
  const plumeInnerMatRef = useRef(null)
  const plumeOuterMatRef = useRef(null)
  const plumeLightRef = useRef(null)
  const shockRingMeshRef = useRef(null)
  const shockRingMatRef = useRef(null)
  const streakMatRef = useRef(null)
  const streakMeshRef = useRef(null)
  const recordGlintMeshRef = useRef(null)
  const recordGlintMatRef = useRef(null)
  const trussBracingRef = useRef(null)
  const rimLightRef = useRef(null)
  const rimLightTarget = useMemo(() => new THREE.Object3D(), [])

  const puffMeshRefs = useRef([null, null, null, null])
  const puffMatRefs = useRef([null, null, null, null])

  const animClockRef = useRef({
    beaconElapsed: 0,
    plumeElapsed: 0,
    prevThrottle: 0.3,
    ignitionElapsed: 99,
    puffElapsed: [99, 99, 99, 99],
    dishAngle: 0,
    dishPitch: 0,
    servoJitterPhase: 0,
  })

  // Procedural geometries & textures (explicitly disposed on unmount)
  const assets = useMemo(() => {
    const radiatorGeo = createRadiatorGeometry()
    const jp01Tex = createJp01LabelTexture()
    const foilBumpTex = createFoilCrinkleTexture()
    const recordBumpTex = createGoldenRecordTexture()
    const envTex = createSpaceEnvTexture()

    const busMat = new THREE.MeshPhysicalMaterial({
      color: '#0E1117',
      metalness: 0.9,
      roughness: 0.38,
      clearcoat: 0.3,
      clearcoatRoughness: 0.32,
      envMap: envTex,
      envMapIntensity: 1.45,
    })

    const trimMat = new THREE.MeshStandardMaterial({
      color: '#2A3140',
      metalness: 0.85,
      roughness: 0.32,
      envMap: envTex,
      envMapIntensity: 1.5,
    })

    const dishMat = new THREE.MeshPhysicalMaterial({
      color: '#3A4252',
      metalness: 0.84,
      roughness: 0.24,
      clearcoat: 0.55,
      clearcoatRoughness: 0.22,
      envMap: envTex,
      envMapIntensity: 1.5,
      side: THREE.DoubleSide,
    })

    const starWindowMat = new THREE.MeshPhysicalMaterial({
      color: '#05070B',
      metalness: 0.25,
      roughness: 0.04,
      clearcoat: 1.0,
      clearcoatRoughness: 0.03,
      envMap: envTex,
      envMapIntensity: 1.4,
    })

    const foilMat = new THREE.MeshStandardMaterial({
      color: '#C9A24A',
      metalness: 0.92,
      roughness: 0.28,
      bumpMap: foilBumpTex,
      bumpScale: 0.008,
      envMap: envTex,
      envMapIntensity: 1.35,
    })

    const rtgBodyMat = new THREE.MeshStandardMaterial({
      color: '#1A1F29',
      metalness: 0.76,
      roughness: 0.42,
      envMap: envTex,
      envMapIntensity: 1.0,
    })

    const bellMat = new THREE.MeshStandardMaterial({
      color: '#030406',
      metalness: 0.35,
      roughness: 0.85,
      side: THREE.DoubleSide,
    })

    const goldenRecordMat = new THREE.MeshPhysicalMaterial({
      color: '#D4AF37',
      metalness: 1.0,
      roughness: 0.12,
      bumpMap: recordBumpTex,
      bumpScale: 0.004,
      clearcoat: 0.4,
      clearcoatRoughness: 0.08,
      envMap: envTex,
      envMapIntensity: 1.85,
      side: THREE.DoubleSide,
    })

    const jp01DecalMat = new THREE.MeshBasicMaterial({
      map: jp01Tex,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    })

    return {
      radiatorGeo,
      jp01Tex,
      foilBumpTex,
      recordBumpTex,
      envTex,
      busMat,
      trimMat,
      dishMat,
      starWindowMat,
      foilMat,
      rtgBodyMat,
      bellMat,
      goldenRecordMat,
      jp01DecalMat,
    }
  }, [])

  // Pre-build cross-strut instance transforms along 1.2-unit triangular Science Boom (+Z local boom axis)
  const trussTransforms = useMemo(() => {
    const bays = 12
    const boomLen = 1.2
    const bayLen = boomLen / bays
    const r = 0.013
    const vertices = [
      new THREE.Vector3(0, r, 0),
      new THREE.Vector3(-r * 0.866, -r * 0.5, 0),
      new THREE.Vector3(r * 0.866, -r * 0.5, 0),
    ]
    const list = []
    const up = new THREE.Vector3(0, 1, 0)
    const pA = new THREE.Vector3()
    const pB = new THREE.Vector3()
    const mid = new THREE.Vector3()
    const dir = new THREE.Vector3()
    const quat = new THREE.Quaternion()
    const scl = new THREE.Vector3()

    for (let i = 0; i < bays; i++) {
      const z0 = i * bayLen
      const z1 = (i + 1) * bayLen
      for (let face = 0; face < 3; face++) {
        const va = vertices[face]
        const vb = vertices[(face + 1) % 3]
        const even = (i + face) % 2 === 0
        pA.set(va.x, va.y, even ? z0 : z1)
        pB.set(vb.x, vb.y, even ? z1 : z0)
        mid.addVectors(pA, pB).multiplyScalar(0.5)
        dir.subVectors(pB, pA)
        const len = dir.length()
        dir.normalize()
        quat.setFromUnitVectors(up, dir)
        scl.set(1, len, 1)
        const mat = new THREE.Matrix4().compose(mid, quat, scl)
        list.push(mat)
      }
    }
    return list
  }, [])

  useEffect(() => {
    if (!trussBracingRef.current) return
    trussTransforms.forEach((mat, i) => {
      trussBracingRef.current.setMatrixAt(i, mat)
    })
    trussBracingRef.current.instanceMatrix.needsUpdate = true
  }, [trussTransforms])

  useEffect(() => {
    return () => {
      assets.radiatorGeo.dispose()
      assets.jp01Tex.dispose()
      assets.foilBumpTex.dispose()
      assets.recordBumpTex.dispose()
      assets.envTex.dispose()
      assets.busMat.dispose()
      assets.trimMat.dispose()
      assets.dishMat.dispose()
      assets.starWindowMat.dispose()
      assets.foilMat.dispose()
      assets.rtgBodyMat.dispose()
      assets.bellMat.dispose()
      assets.goldenRecordMat.dispose()
      assets.jp01DecalMat.dispose()
    }
  }, [assets])

  const plumeInnerUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uThrottle: { value: 0.3 },
      uIgnitionFlash: { value: 0 },
      uIsOuter: { value: 0 },
    }),
    [],
  )

  const plumeOuterUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uThrottle: { value: 0.3 },
      uIgnitionFlash: { value: 0 },
      uIsOuter: { value: 1 },
    }),
    [],
  )

  const shockRingUniforms = useMemo(
    () => ({
      uProgress: { value: 1 },
    }),
    [],
  )

  const streakUniforms = useMemo(
    () => ({
      uIntensity: { value: 0.2 },
    }),
    [],
  )

  const recordGlintUniforms = useMemo(
    () => ({
      uIntensity: { value: 0.0 },
    }),
    [],
  )

  const puffUniformsList = useMemo(
    () =>
      THRUSTER_QUADS.map(() => ({
        uLife: { value: 0 },
      })),
    [],
  )

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.05)
    const ctrl = stateRef.current
    const clocks = animClockRef.current
    const timeScale = THREE.MathUtils.clamp(ctrl.timeScale ?? 1.0, 0.02, 4.0)
    const scaledDt = dt * timeScale
    const throttle = THREE.MathUtils.clamp(ctrl.throttle ?? 0.3, 0, 1.5)

    // Detect ignition pulse either by explicit flag or throttle step up
    if (ctrl.triggerIgnition || (clocks.prevThrottle < 0.12 && throttle >= 0.65)) {
      ctrl.triggerIgnition = false
      clocks.ignitionElapsed = 0
    }
    clocks.prevThrottle = throttle
    clocks.ignitionElapsed += scaledDt
    clocks.beaconElapsed += scaledDt
    clocks.plumeElapsed += scaledDt

    // Trigger attitude thruster quad puffs via bitmask
    if (ctrl.triggerPuffMask) {
      for (let i = 0; i < 4; i++) {
        if ((ctrl.triggerPuffMask & (1 << i)) !== 0) {
          clocks.puffElapsed[i] = 0
        }
      }
      ctrl.triggerPuffMask = 0
    }

    // 1. Blinking #FFB347 amber beacon (30% bloom/radius so it never glares as a yellow blob)
    const beaconMod = clocks.beaconElapsed % 5.0
    const beaconRise = THREE.MathUtils.smoothstep(beaconMod, 0.0, 0.06)
    const beaconFall = 1.0 - THREE.MathUtils.smoothstep(beaconMod, 1.10, 1.24)
    const beaconOn = beaconMod < 1.26 ? beaconRise * beaconFall : 0.0
    if (beaconMatRef.current) {
      beaconMatRef.current.emissiveIntensity = 0.024 + beaconOn * 1.14
    }
    if (beaconLightRef.current) {
      beaconLightRef.current.intensity = beaconOn * 0.135
    }

    // 2. Science Boom damped spring flex (+/- 0.01 rad over 1.5s on ignition)
    const boomEl = externalScienceBoomRef?.current || internalBoomRef.current
    if (boomEl) {
      const tIgn = clocks.ignitionElapsed
      const flex =
        tIgn < 1.5
          ? Math.sin(tIgn * 18.5) * Math.exp(-tIgn * 2.8) * 0.01 * (1 - tIgn / 1.5)
          : 0
      boomEl.rotation.x = flex
    }

    // 3. High-Gain Dish tracking (full 360 gimbal with YXZ order so concave dish aims cleanly at Black Hole even from rear)
    const dishEl = externalDishRef?.current || internalDishRef.current
    if (dishEl && rootGroupRef.current) {
      if (dishEl.rotation.order !== 'YXZ') {
        dishEl.rotation.order = 'YXZ'
      }
      let targetYaw = ctrl.dishTargetAngle ?? 0
      let targetPitch = 0.25

      if (ctrl.dishTargetAngle === null && ctrl.trackBlackHole && blackHolePosition) {
        rootGroupRef.current.updateWorldMatrix(true, false)
        SCRATCH_INV_MAT.copy(rootGroupRef.current.matrixWorld).invert()
        SCRATCH_LOCAL_BH.copy(blackHolePosition).applyMatrix4(SCRATCH_INV_MAT)
        const maxSweep = ctrl.dishMaxSweep ?? Math.PI
        targetYaw = THREE.MathUtils.clamp(
          Math.atan2(SCRATCH_LOCAL_BH.x, SCRATCH_LOCAL_BH.z),
          -maxSweep,
          maxSweep,
        )
        const horiz = Math.max(0.001, Math.hypot(SCRATCH_LOCAL_BH.x, SCRATCH_LOCAL_BH.z))
        targetPitch = THREE.MathUtils.clamp(
          Math.atan2(SCRATCH_LOCAL_BH.y, horiz),
          -0.65,
          0.95,
        )
      }

      clocks.servoJitterPhase += scaledDt * 29.0
      const jitter =
        Math.sin(clocks.servoJitterPhase) * 0.0045 *
        THREE.MathUtils.smoothstep(Math.sin(clocks.servoJitterPhase * 0.17), 0.3, 0.9)

      const deltaYaw = Math.atan2(Math.sin(targetYaw - clocks.dishAngle), Math.cos(targetYaw - clocks.dishAngle))
      const alpha = 1 - Math.exp(-5.0 * timeScale * dt)
      clocks.dishAngle += deltaYaw * alpha
      clocks.dishPitch = THREE.MathUtils.damp(clocks.dishPitch, targetPitch, 5.0 * timeScale, dt)
      dishEl.rotation.y = clocks.dishAngle + jitter
      dishEl.rotation.x = -clocks.dishPitch + jitter * 0.5
    }

    // 4. Keep sharp gold rim light aligned from the Black Hole side in probe local space
    if (rimLightRef.current && rootGroupRef.current && blackHolePosition) {
      rootGroupRef.current.getWorldPosition(SCRATCH_WORLD_POS)
      SCRATCH_INV_MAT.copy(rootGroupRef.current.matrixWorld).invert()
      SCRATCH_LOCAL_BH.copy(blackHolePosition).applyMatrix4(SCRATCH_INV_MAT)
      SCRATCH_DIR.copy(SCRATCH_LOCAL_BH).normalize()
      // Place rim directional source slightly behind & toward Black Hole edge for dramatic gold rim
      rimLightRef.current.position.set(
        SCRATCH_DIR.x * 3.5 - 0.6,
        SCRATCH_DIR.y * 2.2 + 1.4,
        SCRATCH_DIR.z * 3.5 - 1.2,
      )
      rimLightRef.current.target = rimLightTarget
      rimLightTarget.updateMatrixWorld()
    }

    // 5. Main Thruster Plume + 0.15s white ignition flash + shock ring + anamorphic streak
    const ignFlash =
      clocks.ignitionElapsed < 0.15
        ? Math.sin((clocks.ignitionElapsed / 0.15) * Math.PI)
        : 0
    // Throttle 0 -> off; 0.3 cruise -> compact; 1.0 full burn -> sleek 1.5-2.5 world-unit fiery plume
    const burnEase = Math.pow(Math.min(1.2, throttle), 1.35)
    const plumeScaleZ = THREE.MathUtils.lerp(0.05, 1.85, burnEase) + ignFlash * 0.65
    const plumeScaleR = THREE.MathUtils.lerp(0.45, 0.96, Math.min(1.2, throttle)) + ignFlash * 0.35

    if (plumeGroupRef.current) {
      const active = throttle > 0.01 || ignFlash > 0.01
      plumeGroupRef.current.visible = active
      plumeGroupRef.current.scale.set(plumeScaleR, plumeScaleR, plumeScaleZ)
    }

    if (plumeInnerMatRef.current) {
      plumeInnerMatRef.current.uniforms.uTime.value = clocks.plumeElapsed
      plumeInnerMatRef.current.uniforms.uThrottle.value = throttle
      plumeInnerMatRef.current.uniforms.uIgnitionFlash.value = ignFlash
    }
    if (plumeOuterMatRef.current) {
      plumeOuterMatRef.current.uniforms.uTime.value = clocks.plumeElapsed
      plumeOuterMatRef.current.uniforms.uThrottle.value = throttle
      plumeOuterMatRef.current.uniforms.uIgnitionFlash.value = ignFlash
    }
    if (plumeLightRef.current) {
      plumeLightRef.current.intensity = (throttle * 1.4 + ignFlash * 3.2)
    }

    if (shockRingMeshRef.current && shockRingMatRef.current) {
      const ringActive = clocks.ignitionElapsed < 0.22
      shockRingMeshRef.current.visible = ringActive
      if (ringActive) {
        const p = clocks.ignitionElapsed / 0.22
        shockRingMatRef.current.uniforms.uProgress.value = p
        const s = THREE.MathUtils.lerp(0.14, 0.52, p)
        shockRingMeshRef.current.scale.set(s, s, 1)
      }
    }

    if (streakMeshRef.current && streakMatRef.current) {
      const streakInt = throttle * 0.42 + ignFlash * 0.9
      streakMeshRef.current.visible = streakInt > 0.015
      streakMatRef.current.uniforms.uIntensity.value = streakInt
      streakMeshRef.current.quaternion.copy(state.camera.quaternion)
      if (rootGroupRef.current) {
        rootGroupRef.current.getWorldQuaternion(SCRATCH_QUAT).invert()
        streakMeshRef.current.quaternion.premultiply(SCRATCH_QUAT)
      }
      const wScale = 0.55 + throttle * 0.45 + ignFlash * 0.85
      streakMeshRef.current.scale.set(wScale, 1 + ignFlash * 0.6, 1)
    }

    // Golden Record crescent glint + thin blue anamorphic streak during closest pass
    if (recordGlintMeshRef.current && recordGlintMatRef.current) {
      const rg = THREE.MathUtils.clamp(ctrl.recordGlint ?? 0, 0, 1.5)
      recordGlintMeshRef.current.visible = rg > 0.01
      if (rg > 0.01) {
        recordGlintMatRef.current.uniforms.uIntensity.value = rg * 1.15
        recordGlintMeshRef.current.quaternion.copy(state.camera.quaternion)
        if (rootGroupRef.current) {
          rootGroupRef.current.getWorldQuaternion(SCRATCH_QUAT).invert()
          recordGlintMeshRef.current.quaternion.premultiply(SCRATCH_QUAT)
        }
        recordGlintMeshRef.current.scale.set(0.65 + rg * 0.85, 0.75 + rg * 0.45, 1)
      }
    }

    // 6. Attitude Thruster Quad Puffs (0.12s white-blue additive jet sprites)
    for (let i = 0; i < 4; i++) {
      clocks.puffElapsed[i] += scaledDt
      const active = clocks.puffElapsed[i] < 0.12
      const mesh = puffMeshRefs.current[i]
      const mat = puffMatRefs.current[i]
      if (mesh && mat) {
        mesh.visible = active
        if (active) {
          const life = clocks.puffElapsed[i] / 0.12
          mat.uniforms.uLife.value = life
          const stretch = 0.5 + Math.sin(life * Math.PI) * 0.75
          mesh.scale.set(1, stretch, 1)
        }
      }
    }
  })

  // Precompute oriented transforms for Science Boom & Power Boom so tips never collide
  const bhCenter = useMemo(
    () => (Array.isArray(blackHolePosition) ? blackHolePosition : [blackHolePosition.x, blackHolePosition.y, blackHolePosition.z]),
    [blackHolePosition],
  )

  return (
    <>
      {/* Key gold light & brighter white-crescent accent at the Black Hole center */}
      {includeKeyLights && (
        <>
          <pointLight
            position={bhCenter}
            color="#FFD98A"
            intensity={4.2}
            distance={140}
            decay={0}
          />
          <pointLight
            position={[bhCenter[0] - 1.6, bhCenter[1] + 2.4, bhCenter[2] + 0.8]}
            color="#FFF6E4"
            intensity={3.0}
            distance={140}
            decay={0}
          />
        </>
      )}

      <group
        ref={rootGroupRef}
        name="probe-jp01"
        position={position}
        rotation={rotation}
        scale={scale}
        visible={visible}
      >
        {/* Dim space fill + dynamic gold disc rim light */}
        <hemisphereLight args={['#2B3A67', '#050814', 1.15]} />
        <primitive object={rimLightTarget} position={[0, 0, 0]} />
        <directionalLight
          ref={rimLightRef}
          color="#FFE3A2"
          intensity={3.2}
          position={[-2.4, 1.4, 2.2]}
        />

        {/* ============================================================
            1. MAIN BUS (0.55 long: z = -0.25 .. +0.30, 8-sided tapered)
            0.16 wide at front -> 0.11 wide at rear, 0.11 tall
           ============================================================ */}
        <group position={[0, 0, 0.025]} scale={[1.0, 0.688, 1.0]}>
          <group rotation={[Math.PI / 2, 0, 0]}>
            <mesh material={assets.busMat} rotation={[0, Math.PI / 8, 0]}>
              <cylinderGeometry args={[0.0865, 0.0595, 0.55, 8, 1]} />
            </mesh>
            {/* Amber stripe (#FFB347) near nose end */}
            <mesh position={[0, 0.215, 0]} rotation={[0, Math.PI / 8, 0]}>
              <cylinderGeometry args={[0.0842, 0.0828, 0.012, 8, 1]} />
              <meshStandardMaterial
                color="#FFB347"
                emissive="#FFB347"
                emissiveIntensity={0.42}
                metalness={0.5}
                roughness={0.35}
              />
            </mesh>
            {/* Gunmetal structural seam collar at bus mid-frame */}
            <mesh material={assets.trimMat} position={[0, -0.05, 0]} rotation={[0, Math.PI / 8, 0]}>
              <cylinderGeometry args={[0.0725, 0.0705, 0.018, 8, 1]} />
            </mesh>
          </group>
        </group>

        {/* Raised dorsal top ridge */}
        <mesh material={assets.trimMat} position={[0, 0.053, 0.01]} rotation={[-0.032, 0, 0]}>
          <boxGeometry args={[0.044, 0.022, 0.42]} />
        </mesh>

        {/* Subtle "JP-01" technical hull decals (#B8BEC9 at 60% opacity) on both flanks */}
        <mesh
          material={assets.jp01DecalMat}
          position={[0.075, 0.01, 0.14]}
          rotation={[0, Math.PI / 2 - 0.05, 0]}
        >
          <planeGeometry args={[0.14, 0.035]} />
        </mesh>
        <mesh
          material={assets.jp01DecalMat}
          position={[-0.075, 0.01, 0.14]}
          rotation={[0, -Math.PI / 2 + 0.05, 0]}
        >
          <planeGeometry args={[0.14, 0.035]} />
        </mesh>

        {/* ============================================================
            2. NOSE & SENSOR CAP (0.10 long: z = +0.30 .. +0.40 + probe tip +0.54)
           ============================================================ */}
        <group position={[0, 0, 0.35]}>
          <group scale={[1.0, 0.688, 1.0]} rotation={[Math.PI / 2, 0, 0]}>
            <mesh material={assets.busMat} rotation={[0, Math.PI / 8, 0]}>
              <cylinderGeometry args={[0.022, 0.086, 0.10, 8, 1]} />
            </mesh>
          </group>
          {/* Optical sensor hood + forward magnetometer tip reaching +0.54 */}
          <mesh material={assets.trimMat} position={[0, 0, 0.068]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.004, 0.014, 0.05, 12]} />
          </mesh>
          <mesh material={assets.trimMat} position={[0, 0, 0.12]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.0016, 0.0032, 0.12, 8]} />
          </mesh>
          {/* Glossy black star-tracker window (#05070B) + tiny constant cyan glint */}
          <group position={[0, 0.024, 0.004]} rotation={[-0.45, 0, 0]}>
            <mesh material={assets.trimMat}>
              <boxGeometry args={[0.044, 0.012, 0.036]} />
            </mesh>
            <mesh material={assets.starWindowMat} position={[0, 0.004, 0]}>
              <boxGeometry args={[0.036, 0.008, 0.028]} />
            </mesh>
            <mesh position={[0.009, 0.009, 0.005]}>
              <sphereGeometry args={[0.0032, 10, 10]} />
              <meshBasicMaterial color={[0.45, 1.45, 1.85]} toneMapped={false} />
            </mesh>
          </group>
        </group>

        {/* ============================================================
            3. HIGH-GAIN DISH (0.34 dia, 0.07 deep) on top-front motorized stalk
           ============================================================ */}
        <group position={[0, 0.062, 0.165]}>
          {/* Motorized pedestal stalk */}
          <mesh material={assets.trimMat} position={[0, 0.04, 0]}>
            <cylinderGeometry args={[0.016, 0.022, 0.082, 12]} />
          </mesh>
          <mesh material={assets.trimMat} position={[0, 0.082, 0]} rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[0.014, 0.014, 0.042, 12]} />
          </mesh>

          {/* Gimbaled dish pivot (exposed via dishRef for ~110 deg sweep + servo jitter) */}
          <group
            ref={(node) => {
              internalDishRef.current = node
              if (externalDishRef) externalDishRef.current = node
            }}
            position={[0, 0.084, 0]}
          >
            {/* Dish face aimed along +Z of gimbal local space */}
            <group rotation={[Math.PI / 2, 0, 0]}>
              {/* Concave spherical cap (R_s = 0.2414, south pole: apex y=0, rim y=+0.07 -> dia 0.34, depth 0.07) */}
              <mesh material={assets.dishMat} position={[0, 0.2414, 0]}>
                <sphereGeometry
                  args={[0.2414, 36, 12, 0, Math.PI * 2, Math.PI - 0.781, 0.781]}
                />
              </mesh>
              {/* Dish perimeter rim lip */}
              <mesh material={assets.trimMat} position={[0, 0.07, 0]} rotation={[Math.PI / 2, 0, 0]}>
                <torusGeometry args={[0.17, 0.0032, 8, 40]} />
              </mesh>
              {/* 6 thin rear structural ribs along convex back */}
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <group key={`rib-${i}`} rotation={[0, (i * Math.PI) / 3, 0]}>
                  <mesh material={assets.trimMat} position={[0.085, 0.032, 0]} rotation={[0, 0, 0.38]}>
                    <boxGeometry args={[0.165, 0.004, 0.005]} />
                  </mesh>
                </group>
              ))}
              {/* 3-strut tripod supporting center feed horn */}
              {[0, 1, 2].map((i) => (
                <group key={`strut-${i}`} rotation={[0, (i * Math.PI * 2) / 3, 0]}>
                  <mesh material={assets.trimMat} position={[0.082, 0.125, 0]} rotation={[0, 0, 0.68]}>
                    <cylinderGeometry args={[0.0022, 0.0026, 0.19, 6]} />
                  </mesh>
                </group>
              ))}
              {/* Central feed horn housing */}
              <mesh material={assets.trimMat} position={[0, 0.185, 0]}>
                <cylinderGeometry args={[0.015, 0.011, 0.036, 14]} />
              </mesh>
              <mesh material={assets.foilMat} position={[0, 0.205, 0]}>
                <cylinderGeometry args={[0.017, 0.014, 0.008, 14]} />
              </mesh>
            </group>
          </group>
        </group>

        {/* ============================================================
            4. SCIENCE BOOM (1.2 long triangular truss @ ~35 deg + gold pods)
           ============================================================ */}
        <group
          ref={(node) => {
            internalBoomRef.current = node
            if (externalScienceBoomRef) externalScienceBoomRef.current = node
          }}
          position={[-0.07, 0.022, 0.02]}
          rotation={[0.06, -Math.PI / 2, 0.61]} // ~35 deg upward-outward along port (-X)
        >
          {/* Three longitudinal longerons aligned along local +Z (0 .. 1.2) */}
          <group rotation={[Math.PI / 2, 0, 0]}>
            <mesh material={assets.trimMat} position={[0, 0.6, 0.013]}>
              <cylinderGeometry args={[0.0026, 0.0032, 1.2, 6]} />
            </mesh>
            <mesh material={assets.trimMat} position={[-0.0112, 0.6, -0.0065]}>
              <cylinderGeometry args={[0.0026, 0.0032, 1.2, 6]} />
            </mesh>
            <mesh material={assets.trimMat} position={[0.0112, 0.6, -0.0065]}>
              <cylinderGeometry args={[0.0026, 0.0032, 1.2, 6]} />
            </mesh>
          </group>
          {/* Instanced diagonal truss bracing */}
          <instancedMesh
            ref={trussBracingRef}
            args={[null, null, trussTransforms.length]}
            material={assets.trimMat}
          >
            <cylinderGeometry args={[0.0014, 0.0014, 1, 5]} />
          </instancedMesh>
          {/* Tip instrument pods wrapped in crinkled gold foil (#C9A24A) */}
          <group position={[0, 0, 1.2]}>
            <mesh material={assets.foilMat}>
              <icosahedronGeometry args={[0.03, 1]} />
            </mesh>
            <mesh material={assets.foilMat} position={[0.018, 0.014, -0.036]}>
              <boxGeometry args={[0.026, 0.022, 0.038]} />
            </mesh>
            <mesh material={assets.trimMat} position={[-0.012, 0, 0.034]} rotation={[Math.PI / 2, 0, 0]}>
              <cylinderGeometry args={[0.005, 0.008, 0.032, 8]} />
            </mesh>
          </group>
        </group>

        {/* ============================================================
            5. POWER BOOM (0.6 long angled down & back) + 3 RTG units (#1A1F29)
           ============================================================ */}
        <group position={[0.056, -0.024, -0.10]} rotation={[-0.54, Math.PI * 0.72, 0.48]}>
          {/* Main power boom mast along +Z (0 .. 0.6) */}
          <mesh material={assets.trimMat} position={[0, 0, 0.30]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.007, 0.01, 0.60, 10]} />
          </mesh>
          {/* 3 stacked cylindrical RTG power units with fine radial cooling fins + ember glow */}
          {[0.32, 0.44, 0.56].map((zOff, idx) => (
            <group key={`rtg-${idx}`} position={[0, 0, zOff]}>
              <mesh material={assets.rtgBodyMat} rotation={[Math.PI / 2, 0, 0]}>
                <cylinderGeometry args={[0.028, 0.028, 0.095, 14]} />
              </mesh>
              {/* 6 radial cooling fins */}
              {[0, 1, 2, 3, 4, 5].map((finIdx) => (
                <group key={`fin-${finIdx}`} rotation={[0, 0, (finIdx * Math.PI) / 3]}>
                  <mesh material={assets.trimMat} position={[0.032, 0, 0]}>
                    <boxGeometry args={[0.014, 0.0025, 0.086]} />
                  </mesh>
                </group>
              ))}
              {/* Barely visible warm ember glow (#5A1A08) from recessed core band */}
              <mesh rotation={[Math.PI / 2, 0, 0]}>
                <cylinderGeometry args={[0.0286, 0.0286, 0.012, 14, 1, true]} />
                <meshStandardMaterial
                  color="#5A1A08"
                  emissive="#5A1A08"
                  emissiveIntensity={1.1}
                  roughness={0.6}
                />
              </mesh>
            </group>
          ))}
        </group>

        {/* ============================================================
            6. RADIATOR FIN (0.22 tall swept tail fin on rear top)
           ============================================================ */}
        <group position={[0, 0.036, -0.25]}>
          <mesh geometry={assets.radiatorGeo} material={assets.busMat} />
          {/* Gunmetal leading-edge spine trim along swept blade */}
          <mesh material={assets.trimMat} position={[0, 0.11, -0.008]} rotation={[-0.55, 0, 0]}>
            <boxGeometry args={[0.0085, 0.255, 0.008]} />
          </mesh>
        </group>

        {/* ============================================================
            7. GOLDEN RECORD (0.12 across, 0.004 thick) on 4 standoffs (+X flank)
           ============================================================ */}
        <group position={[0.094, 0.004, 0.05]} rotation={[0, 0.045, 0]}>
          <mesh material={assets.goldenRecordMat} rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[0.06, 0.06, 0.004, 36]} />
          </mesh>
          <mesh material={assets.trimMat} position={[0.0022, 0, 0]} rotation={[0, 0, Math.PI / 2]}>
            <cylinderGeometry args={[0.008, 0.008, 0.002, 16]} />
          </mesh>
          {RECORD_STANDOFFS.map((st, idx) => (
            <mesh
              key={`standoff-${idx}`}
              material={assets.trimMat}
              position={[-0.010, st[1], st[2]]}
              rotation={[0, 0, Math.PI / 2]}
            >
              <cylinderGeometry args={[0.0022, 0.0022, 0.020, 8]} />
            </mesh>
          ))}
          {/* Golden Record specular glint + thin blue anamorphic streak */}
          <mesh ref={recordGlintMeshRef} position={[0.006, 0, 0]} visible={false}>
            <planeGeometry args={[0.92, 0.044]} />
            <shaderMaterial
              ref={recordGlintMatRef}
              vertexShader={sharedQuadVertexShader}
              fragmentShader={streakFragmentShader}
              uniforms={recordGlintUniforms}
              transparent
              depthWrite={false}
              blending={THREE.AdditiveBlending}
              side={THREE.DoubleSide}
              toneMapped={false}
            />
          </mesh>
        </group>

        {/* ============================================================
            8. AFT PROPULSION DECK, ENGINE BELL (0.09 x 0.06) & THRUSTER QUADS
           ============================================================ */}
        <group position={[0, 0, -0.325]}>
          {/* Aft propulsion adapter collar (-0.25 .. -0.40) */}
          <group position={[0, 0, 0.0]} scale={[1.0, 0.688, 1.0]} rotation={[Math.PI / 2, 0, 0]}>
            <mesh material={assets.trimMat} rotation={[0, Math.PI / 8, 0]}>
              <cylinderGeometry args={[0.059, 0.042, 0.15, 8, 1]} />
            </mesh>
          </group>

          {/* Engine Bell (-0.40 .. -0.46 = 0.06 long, 0.09 wide exit) */}
          <group position={[0, 0, -0.105]}>
            <mesh material={assets.bellMat} rotation={[Math.PI / 2, 0, 0]}>
              <cylinderGeometry args={[0.023, 0.045, 0.06, 24, 1, true]} />
            </mesh>
            {/* Bright metallic engine lip ring */}
            <mesh position={[0, 0, -0.03]}>
              <torusGeometry args={[0.045, 0.0024, 8, 28]} />
              <meshStandardMaterial color="#8A96AA" metalness={0.95} roughness={0.2} />
            </mesh>

            {/* Layered Additive Thruster Plume + Shock Diamonds + Flash + Streak */}
            <group ref={plumeGroupRef} position={[0, 0, -0.032]}>
              {/* Core white/ice-blue inner plume cone (apex toward -Z) */}
              <mesh position={[0, 0, -0.22]} rotation={[-Math.PI / 2, 0, 0]}>
                <coneGeometry args={[0.046, 0.44, 24, 1, true]} />
                <shaderMaterial
                  ref={plumeInnerMatRef}
                  vertexShader={plumeVertexShader}
                  fragmentShader={plumeFragmentShader}
                  uniforms={plumeInnerUniforms}
                  transparent
                  depthWrite={false}
                  blending={THREE.AdditiveBlending}
                  side={THREE.DoubleSide}
                  toneMapped={false}
                />
              </mesh>
              {/* Soft #7B61FF violet outer sheath at ~20% opacity */}
              <mesh position={[0, 0, -0.27]} rotation={[-Math.PI / 2, 0, 0]}>
                <coneGeometry args={[0.072, 0.54, 24, 1, true]} />
                <shaderMaterial
                  ref={plumeOuterMatRef}
                  vertexShader={plumeVertexShader}
                  fragmentShader={plumeFragmentShader}
                  uniforms={plumeOuterUniforms}
                  transparent
                  depthWrite={false}
                  blending={THREE.AdditiveBlending}
                  side={THREE.DoubleSide}
                  toneMapped={false}
                />
              </mesh>
              {/* Blue rear engine point light */}
              <pointLight
                ref={plumeLightRef}
                color="#9FD0FF"
                intensity={0.45}
                distance={6}
                decay={1.5}
                position={[0, 0, -0.08]}
              />
            </group>

            {/* 0.15s radial ignition shock ring */}
            <mesh ref={shockRingMeshRef} position={[0, 0, -0.034]} visible={false}>
              <planeGeometry args={[1, 1]} />
              <shaderMaterial
                ref={shockRingMatRef}
                vertexShader={sharedQuadVertexShader}
                fragmentShader={shockRingFragmentShader}
                uniforms={shockRingUniforms}
                transparent
                depthWrite={false}
                blending={THREE.AdditiveBlending}
                side={THREE.DoubleSide}
                toneMapped={false}
              />
            </mesh>

            {/* Subtle horizontal anamorphic optical streak flare */}
            <mesh ref={streakMeshRef} position={[0, 0, -0.04]} visible={false}>
              <planeGeometry args={[0.62, 0.042]} />
              <shaderMaterial
                ref={streakMatRef}
                vertexShader={sharedQuadVertexShader}
                fragmentShader={streakFragmentShader}
                uniforms={streakUniforms}
                transparent
                depthWrite={false}
                blending={THREE.AdditiveBlending}
                side={THREE.DoubleSide}
                toneMapped={false}
              />
            </mesh>
          </group>

          {/* Faint blue aft status LED */}
          <mesh position={[0.036, 0.024, -0.04]}>
            <sphereGeometry args={[0.004, 8, 8]} />
            <meshBasicMaterial color={[0.35, 1.15, 1.85]} toneMapped={false} />
          </mesh>
        </group>

        {/* 4 tiny attitude-thruster quad clusters & 0.12s white-blue additive jet puffs */}
        {THRUSTER_QUADS.map((quad, i) => {
          SCRATCH_DIR.set(quad.dir[0], quad.dir[1], quad.dir[2]).normalize()
          SCRATCH_QUAT.setFromUnitVectors(SCRATCH_AXIS_Y, SCRATCH_DIR)
          const qRot = new THREE.Euler().setFromQuaternion(SCRATCH_QUAT)
          const qAngle = Math.atan2(quad.pos[1], quad.pos[0])
          return (
            <group key={`quad-${i}`} position={quad.pos}>
              {/* Thruster quad block */}
              <mesh material={assets.trimMat} rotation={[0, 0, qAngle]}>
                <boxGeometry args={[0.016, 0.012, 0.018]} />
              </mesh>
              {/* Two orthogonal micro-nozzles */}
              <mesh material={assets.trimMat} position={[quad.dir[0] * 0.009, quad.dir[1] * 0.009, 0]} rotation={qRot}>
                <cylinderGeometry args={[0.0018, 0.003, 0.007, 6]} />
              </mesh>
              {/* 0.12s white-blue additive attitude puff jet flaring outward from nozzle */}
              <mesh
                ref={(el) => {
                  puffMeshRefs.current[i] = el
                }}
                visible={false}
                position={[quad.dir[0] * 0.048, quad.dir[1] * 0.048, 0]}
                rotation={qRot}
              >
                <cylinderGeometry args={[0.015, 0.0022, 0.085, 10, 1, true]} />
                <shaderMaterial
                  ref={(el) => {
                    puffMatRefs.current[i] = el
                  }}
                  vertexShader={plumeVertexShader}
                  fragmentShader={puffFragmentShader}
                  uniforms={puffUniformsList[i]}
                  transparent
                  depthWrite={false}
                  blending={THREE.AdditiveBlending}
                  side={THREE.DoubleSide}
                  toneMapped={false}
                />
              </mesh>
            </group>
          )
        })}

        {/* ============================================================
            9. AMBER BEACON (#FFB347 blinking 1.2s ON every 5.0s, crisp 30% size)
           ============================================================ */}
        <group position={[0, 0.068, -0.08]}>
          <mesh>
            <sphereGeometry args={[0.002, 10, 10]} />
            <meshStandardMaterial
              ref={beaconMatRef}
              color="#FFB347"
              emissive="#FFB347"
              emissiveIntensity={0.03}
              toneMapped={false}
            />
          </mesh>
          <pointLight
            ref={beaconLightRef}
            color="#FFB347"
            intensity={0}
            distance={0.5}
            decay={2}
          />
        </group>

        {children}
      </group>
    </>
  )
}
