import { Html } from '@react-three/drei'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { portfolioData } from '../../data/portfolioData'
import {
  educationMissionRef,
  scrollProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'
import { spaceAudio } from '../../utils/spaceAudio'
import { createFlightCurves, PORTFOLIO_STOPS } from './flightPath'

const UP_VECTOR = new THREE.Vector3(0, 1, 0)
const FORWARD_X = new THREE.Vector3(1, 0, 0)
const MISSION_DURATION = 2.2
const STOP_TS = [0.16, 0.49, 0.84]
const DOCK_T = 0.895
const SHIP_POS_SCRATCH = new THREE.Vector3()
const SHIP_TAN_SCRATCH = new THREE.Vector3()
const DOCK_TARGET_QUAT = new THREE.Quaternion().setFromAxisAngle(UP_VECTOR, -0.35)

const SATELLITE_CONFIGS = [
  { radius: 1.56, speed: 0.68, tilt: [0.42, 0.2, 0.28], phase: 0.4, color: new THREE.Color(1.45, 1.25, 0.72) },
  { radius: 1.82, speed: -0.48, tilt: [-0.55, 0.1, -0.36], phase: 2.5, color: new THREE.Color(0.55, 1.35, 1.85) },
  { radius: 2.08, speed: 0.36, tilt: [0.22, -0.35, 0.62], phase: 4.4, color: new THREE.Color(1.6, 0.92, 0.45) },
]

// Monotonic curve parameter with subtle slowdown dips passing School & Junior College
function evaluateShipCurveT(norm) {
  const c = THREE.MathUtils.clamp(norm, 0, 1)
  const base = 0.02 + (DOCK_T - 0.02) * c
  const dip1 =
    -0.036 *
    Math.sin((c - 0.2) * 14.0) *
    Math.exp(-Math.pow((c - 0.2) / 0.08, 2))
  const dip2 =
    -0.036 *
    Math.sin((c - 0.56) * 14.0) *
    Math.exp(-Math.pow((c - 0.56) / 0.08, 2))
  return THREE.MathUtils.clamp(base + dip1 + dip2, 0.02, DOCK_T)
}

const GLSL_3D_NOISE = /* glsl */ `
  float hash13(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.zyx + 31.32);
    return fract((p.x + p.y) * p.z);
  }

  vec3 hash33(vec3 p) {
    p = fract(p * vec3(0.1031, 0.1030, 0.0973));
    p += dot(p, p.yxz + 33.33);
    return fract((p.xxy + p.yxx) * p.zyx);
  }

  float noise3(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    vec3 u = f * f * (3.0 - 2.0 * f);

    return mix(
      mix(
        mix(hash13(i + vec3(0, 0, 0)), hash13(i + vec3(1, 0, 0)), u.x),
        mix(hash13(i + vec3(0, 1, 0)), hash13(i + vec3(1, 1, 0)), u.x),
        u.y
      ),
      mix(
        mix(hash13(i + vec3(0, 0, 1)), hash13(i + vec3(1, 0, 1)), u.x),
        mix(hash13(i + vec3(0, 1, 1)), hash13(i + vec3(1, 1, 1)), u.x),
        u.y
      ),
      u.z
    );
  }

  float fbm4(vec3 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
      v += a * noise3(p);
      p = p * 2.04 + vec3(11.3, 7.1, 19.7);
      a *= 0.5;
    }
    return v;
  }

  float craterField(vec3 p) {
    vec3 n = floor(p);
    vec3 f = fract(p);
    float minDist = 1.0;
    for (int k = -1; k <= 1; k++) {
      for (int j = -1; j <= 1; j++) {
        for (int i = -1; i <= 1; i++) {
          vec3 g = vec3(float(i), float(j), float(k));
          vec3 o = hash33(n + g);
          vec3 r = g + o - f;
          minDist = min(minDist, dot(r, r));
        }
      }
    }
    return sqrt(max(0.0, minDist));
  }
`

const trajectoryVertexShader = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const trajectoryFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uDrawProgress;

  varying vec2 vUv;

  void main() {
    if (uOpacity <= 0.004 || uDrawProgress <= 0.002) discard;

    float t = clamp(vUv.x, 0.0, 1.0);
    float drawn = 1.0 - smoothstep(uDrawProgress - 0.02, uDrawProgress + 0.006, t);
    if (drawn <= 0.004) discard;

    float endFade = smoothstep(0.0, 0.08, t) * (1.0 - smoothstep(0.92, 1.0, t));
    float tubeCore = pow(max(0.0, sin(vUv.y * 3.14159265)), 0.75);

    vec3 schoolGrey = vec3(0.580, 0.639, 0.722); // #94a3b8
    vec3 teal = vec3(0.176, 0.831, 0.749);       // #2dd4bf
    vec3 violet = vec3(0.486, 0.227, 0.929);     // #7c3aed
    vec3 gold = vec3(0.961, 0.620, 0.043);       // #f59e0b
    vec3 warmWhiteGold = vec3(1.55, 1.24, 0.62); // HDR gold near IIT Jodhpur

    vec3 midTealViolet = mix(teal, violet, 0.42 + 0.16 * sin(t * 10.0 - uTime * 0.6));
    vec3 col = mix(schoolGrey, midTealViolet, smoothstep(0.08, 0.50, t));
    col = mix(col, gold, smoothstep(0.48, 0.84, t));
    col = mix(col, warmWhiteGold, smoothstep(0.76, 0.96, t));

    // Leading-tip comet highlight while drawing + calm travelling stream once drawn
    float tipFlare = exp(-pow((uDrawProgress - t) * 30.0, 2.0)) * step(uDrawProgress, 0.995) * 1.4;
    float pulseCoord = fract(t - uTime * 0.14);
    float pulse = exp(-pow((pulseCoord - 0.5) * 6.5, 2.0)) * 0.85;

    vec3 hdrCol = col * (0.85 + 0.35 * t + pulse + tipFlare);
    float alpha = clamp(drawn * endFade * (0.50 + 0.50 * tubeCore + pulse * 0.35 + tipFlare * 0.5) * uOpacity, 0.0, 1.0);
    if (alpha <= 0.004) discard;

    gl_FragColor = vec4(hdrCol, alpha);
  }
`

const flameVertexShader = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const flameFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uThrust;

  varying vec2 vUv;

  void main() {
    if (uOpacity <= 0.004) discard;

    float flicker = 0.78 + 0.22 * sin(uTime * 38.0) * cos(uTime * 23.0);
    float axial = pow(smoothstep(1.0, 0.05, vUv.y), 1.35);
    float edge = 1.0 - smoothstep(0.0, 0.5, abs(vUv.x - 0.5));
    float intensity = axial * pow(edge, 1.2) * flicker * uThrust;

    vec3 tailBlue = vec3(0.22, 0.74, 0.97);
    vec3 coreGold = vec3(2.15, 1.45, 0.65);
    vec3 col = mix(tailBlue, coreGold, axial);

    gl_FragColor = vec4(col * intensity * 1.35, clamp(intensity * uOpacity, 0.0, 1.0));
  }
`

const shockwaveFragmentShader = /* glsl */ `
  uniform float uOpacity;
  uniform float uWave;

  varying vec2 vUv;

  void main() {
    if (uOpacity <= 0.004 || uWave <= 0.002 || uWave >= 0.998) discard;

    vec2 p = (vUv - vec2(0.5)) * 2.0;
    float r = length(p);
    if (r >= 1.0) discard;

    float waveRadius = mix(0.20, 0.92, uWave);
    float ring = exp(-pow((r - waveRadius) * 14.0, 2.0));
    float innerWash = exp(-pow((r - waveRadius) * 5.0, 2.0)) * 0.26;
    float env = smoothstep(0.0, 0.12, uWave) * (1.0 - smoothstep(0.35, 1.0, uWave));

    float strength = (ring + innerWash) * env;
    if (strength <= 0.004) discard;

    vec3 col = mix(vec3(1.85, 0.72, 0.14), vec3(2.25, 1.65, 0.62), ring);
    gl_FragColor = vec4(col * strength, clamp(strength * uOpacity, 0.0, 1.0));
  }
`

const planetVertexShader = /* glsl */ `
  varying vec3 vLocalPos;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    vLocalPos = normalize(position);
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPos.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`

const craterMoonFragmentShader = /* glsl */ `
  uniform float uOpacity;
  uniform float uHover;
  uniform vec3 uLightDir;

  varying vec3 vLocalPos;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  ${GLSL_3D_NOISE}

  void main() {
    if (uOpacity <= 0.004) discard;

    vec3 n = normalize(vWorldNormal);
    vec3 v = normalize(cameraPosition - vWorldPos);
    vec3 p = normalize(vLocalPos);

    float regolith = fbm4(p * 4.5);
    float c1 = craterField(p * 3.8);
    float c2 = craterField(p * 7.6 + vec3(4.2, -1.7, 2.9));

    float basin1 = smoothstep(0.18, 0.44, c1);
    float rim1 = exp(-pow((c1 - 0.42) * 14.0, 2.0));
    float basin2 = smoothstep(0.15, 0.38, c2);

    float ndotl = dot(n, normalize(uLightDir));
    float lit = 0.22 + 0.78 * smoothstep(-0.22, 0.58, ndotl);

    vec3 darkBasin = vec3(0.24, 0.28, 0.36);
    vec3 paleRegolith = vec3(0.580, 0.639, 0.722);
    vec3 rimHighlight = vec3(0.80, 0.86, 0.94);

    vec3 albedo = mix(darkBasin, paleRegolith, 0.42 + 0.38 * regolith + 0.2 * basin1);
    albedo = mix(albedo, darkBasin * 0.85, (1.0 - basin2) * 0.28);
    albedo += rimHighlight * rim1 * 0.22;

    float fresnel = pow(clamp(1.0 - max(dot(n, v), 0.0), 0.0, 1.0), 3.0);
    vec3 quietHalo = vec3(0.580, 0.639, 0.722) * fresnel * (0.42 + uHover * 0.68);

    gl_FragColor = vec4(albedo * (lit + uHover * 0.22) + quietHalo, uOpacity);
  }
`

const tealVioletPlanetFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uHover;
  uniform vec3 uLightDir;

  varying vec3 vLocalPos;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  ${GLSL_3D_NOISE}

  void main() {
    if (uOpacity <= 0.004) discard;

    vec3 n = normalize(vWorldNormal);
    vec3 v = normalize(cameraPosition - vWorldPos);
    vec3 p = normalize(vLocalPos);

    vec3 warp = vec3(
      fbm4(p * 2.4 + vec3(uTime * 0.03, 0.0, 0.0)),
      fbm4(p * 2.4 + vec3(5.2, 1.3, -2.4)),
      fbm4(p * 2.4 + vec3(-3.1, 4.7, 2.1))
    );
    float bands = sin(p.y * 9.5 + warp.x * 4.2 + warp.y * 2.1) * 0.5 + 0.5;
    float fineCloud = fbm4(p * 5.2 + warp * 1.35);

    vec3 deepViolet = vec3(0.24, 0.11, 0.52);
    vec3 violet = vec3(0.486, 0.227, 0.929);
    vec3 teal = vec3(0.176, 0.831, 0.749);
    vec3 brightCyan = vec3(0.45, 0.96, 0.92);

    vec3 albedo = mix(deepViolet, violet, smoothstep(0.15, 0.75, bands));
    albedo = mix(albedo, teal, smoothstep(0.42, 0.88, fineCloud * 0.75 + bands * 0.35));
    albedo += brightCyan * smoothstep(0.76, 0.96, fineCloud) * 0.24;

    float ndotl = dot(n, normalize(uLightDir));
    float lit = 0.24 + 0.86 * smoothstep(-0.2, 0.55, ndotl);

    float fresnel = pow(clamp(1.0 - max(dot(n, v), 0.0), 0.0, 1.0), 2.7);
    vec3 atmo = mix(violet, teal, 0.65) * fresnel * (0.78 + uHover * 0.85);

    gl_FragColor = vec4(albedo * (lit + uHover * 0.24) + atmo, uOpacity);
  }
`

const ringVertexShader = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const collegeRingFragmentShader = /* glsl */ `
  uniform float uOpacity;
  uniform float uHover;

  varying vec2 vUv;

  void main() {
    if (uOpacity <= 0.004) discard;

    vec2 centered = (vUv - vec2(0.5)) * 2.0;
    float r = length(centered);
    if (r < 0.60 || r > 1.0) discard;

    float band = (r - 0.60) / 0.40;
    float edgeFade = smoothstep(0.0, 0.14, band) * (1.0 - smoothstep(0.84, 1.0, band));
    float ringlets = 0.58 + 0.42 * sin(band * 46.0);
    float gap = 1.0 - 0.58 * exp(-pow((band - 0.54) * 14.0, 2.0));

    vec3 teal = vec3(0.176, 0.831, 0.749);
    vec3 violet = vec3(0.486, 0.227, 0.929);
    vec3 col = mix(teal, violet, smoothstep(0.18, 0.86, band)) * (1.0 + uHover * 0.35);

    float alpha = clamp(edgeFade * ringlets * gap * (0.56 + uHover * 0.24) * uOpacity, 0.0, 1.0);
    if (alpha <= 0.004) discard;

    gl_FragColor = vec4(col, alpha);
  }
`

const goldStarFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uHover;

  varying vec3 vLocalPos;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  ${GLSL_3D_NOISE}

  void main() {
    if (uOpacity <= 0.004) discard;

    vec3 n = normalize(vWorldNormal);
    vec3 v = normalize(cameraPosition - vWorldPos);
    vec3 p = normalize(vLocalPos);

    float q = fbm4(p * 3.1 + vec3(uTime * 0.08, -uTime * 0.06, uTime * 0.05));
    float gran = fbm4(p * 6.8 + vec3(q * 1.4, -uTime * 0.12, 0.0));
    float heat = clamp(0.45 * q + 0.65 * gran, 0.0, 1.0);

    vec3 deepOrange = vec3(1.18, 0.36, 0.08);
    vec3 warmGold = vec3(1.62, 1.04, 0.16);
    vec3 whiteGold = vec3(2.25, 1.92, 1.05);

    vec3 col = mix(deepOrange, warmGold, smoothstep(0.18, 0.65, heat));
    col = mix(col, whiteGold, smoothstep(0.62, 0.96, heat));

    float ndotv = max(dot(n, v), 0.0);
    float limb = pow(1.0 - ndotv, 2.0);
    col += vec3(1.45, 0.72, 0.14) * limb * 0.65;
    col *= (1.0 + uHover * 0.28);

    gl_FragColor = vec4(col, uOpacity);
  }
`

const starCoronaFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uHover;

  varying vec3 vLocalPos;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;

  void main() {
    if (uOpacity <= 0.004) discard;

    vec3 n = normalize(vWorldNormal);
    vec3 v = normalize(cameraPosition - vWorldPos);
    float ndotv = max(dot(n, v), 0.0);

    float glow = pow(ndotv, 4.2) * smoothstep(0.0, 0.26, ndotv) * (0.94 + 0.06 * sin(uTime * 2.2));
    float alpha = clamp(glow * (0.62 + uHover * 0.26) * uOpacity, 0.0, 1.0);
    if (alpha <= 0.004) discard;

    vec3 coronaGold = mix(vec3(1.15, 0.52, 0.08), vec3(1.75, 1.28, 0.48), pow(ndotv, 1.4));
    gl_FragColor = vec4(coronaGold * (1.0 + uHover * 0.3), alpha);
  }
`

export default function EducationMission() {
  const selectedPlanet = usePortfolioStore((state) => state.selectedPlanet)

  const rootRef = useRef(null)
  const missionGroupRef = useRef(null)
  const trajMatRef = useRef(null)
  const shipGroupRef = useRef(null)
  const shipHullMatRef = useRef(null)
  const shipWingMatRef = useRef(null)
  const shipCanopyMatRef = useRef(null)
  const flameMeshRef = useRef(null)
  const flameMatRef = useRef(null)
  const shockwaveMatRef = useRef(null)
  const worldScaleRefs = useRef([])
  const worldSpinRefs = useRef([])
  const worldMatRefs = useRef([])
  const ringMatRef = useRef(null)
  const coronaMatRef = useRef(null)
  const satelliteOrbitRefs = useRef([])
  const satelliteMatRefs = useRef([])
  const labelDomRefs = useRef([])
  const launchMarkerRef = useRef(null)
  const hereMarkerRef = useRef(null)
  const cardCgpaRef = useRef(null)

  const missionTimeRef = useRef(0)
  const dockedRef = useRef(false)
  const shockwaveElapsedRef = useRef(0)
  const cgpaElapsedRef = useRef(0)
  const revealValuesRef = useRef([0, 0, 0])
  const hoverValuesRef = useRef([0, 0, 0])
  const hoveredIdxRef = useRef(null)
  const hoverOutTimerRef = useRef(null)

  const [labelsVisible, setLabelsVisible] = useState(false)
  const labelsVisibleRef = useRef(false)
  const [hoveredIdx, setHoveredIdx] = useState(null)

  const { stop4LookAt, rootQuaternion } = useMemo(() => {
    const { cameraCurve, lookCurve } = createFlightCurves()
    const tStop4 = PORTFOLIO_STOPS[4].progress
    const camPos = cameraCurve.getPointAt(tStop4)
    const lookPos = lookCurve.getPointAt(tStop4)
    const m = new THREE.Matrix4()
    m.lookAt(camPos, lookPos, UP_VECTOR)
    return {
      stop4LookAt: lookPos,
      rootQuaternion: new THREE.Quaternion().setFromRotationMatrix(m),
    }
  }, [])

  const resources = useMemo(() => {
    const curve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-6.9, -1.65, 0.35),
      new THREE.Vector3(-4.85, -1.08, 0.18),
      new THREE.Vector3(-2.15, -0.05, -0.1),
      new THREE.Vector3(-0.05, 0.25, -0.22),
      new THREE.Vector3(2.55, -0.18, -0.12),
      new THREE.Vector3(5.05, 0.65, 0.12),
      new THREE.Vector3(7.0, 1.32, 0.32),
    ])

    const tubeGeo = new THREE.TubeGeometry(curve, 128, 0.044, 12, false)
    const sphereGeo = new THREE.SphereGeometry(1, 56, 56)
    const hitGeo = new THREE.SphereGeometry(1.45, 16, 16)
    const ringGeo = new THREE.RingGeometry(1.38, 2.08, 72)
    const coronaGeo = new THREE.SphereGeometry(1.88, 36, 36)
    const satelliteGeo = new THREE.SphereGeometry(0.058, 12, 12)
    const shockwaveGeo = new THREE.PlaneGeometry(5.6, 5.6)

    // Sleek minimal delta starship geometries
    const shipHullGeo = new THREE.ConeGeometry(0.095, 0.42, 4)
    shipHullGeo.rotateZ(-Math.PI / 2)
    shipHullGeo.scale(1, 0.5, 1.25)

    const shipWingGeo = new THREE.ConeGeometry(0.16, 0.24, 3)
    shipWingGeo.rotateZ(-Math.PI / 2)
    shipWingGeo.scale(1, 0.14, 1.45)

    const shipCanopyGeo = new THREE.SphereGeometry(0.042, 12, 12)
    shipCanopyGeo.scale(1.65, 0.62, 0.72)

    const flameGeo = new THREE.ConeGeometry(0.068, 0.34, 8, 1, true)
    flameGeo.rotateZ(Math.PI / 2)
    flameGeo.translate(-0.17, 0, 0)

    const invisibleHitMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
    })

    const worldScales = [0.48, 0.74, 1.18]
    const labelOffsets = [-0.95, -1.48, -2.08]
    const hoverLabelOffsets = [-1.42, -2.1, -2.62]
    const worldTilts = [
      [0.12, 0.0, 0.08],
      [0.34, 0.0, -0.24],
      [0.08, 0.0, -0.06],
    ]

    const launchOrigin = curve.getPointAt(0.025)
    const starPos = curve.getPointAt(STOP_TS[2])

    const worlds = portfolioData.education.map((edu, idx) => {
      const pos = curve.getPointAt(STOP_TS[idx] ?? 0.5)
      const lightDir = new THREE.Vector3()
        .subVectors(starPos, pos)
        .normalize()
      if (lightDir.lengthSq() < 0.001) {
        lightDir.set(0.75, 0.35, 0.4).normalize()
      } else {
        lightDir.z += 0.38
        lightDir.normalize()
      }

      return {
        edu,
        idx,
        position: [pos.x, pos.y, pos.z],
        scale: worldScales[idx] ?? 0.7,
        labelOffsetY: labelOffsets[idx] ?? -1.3,
        hoverOffsetY: hoverLabelOffsets[idx] ?? -1.9,
        tilt: worldTilts[idx] ?? [0, 0, 0],
        uniforms: {
          uTime: { value: 0 },
          uOpacity: { value: 0 },
          uHover: { value: 0 },
          uLightDir: { value: lightDir },
        },
      }
    })

    return {
      curve,
      launchPos: [launchOrigin.x, launchOrigin.y + 0.32, launchOrigin.z],
      herePos: [starPos.x, starPos.y + 1.82, starPos.z],
      worlds,
      tubeGeo,
      sphereGeo,
      hitGeo,
      ringGeo,
      coronaGeo,
      satelliteGeo,
      shockwaveGeo,
      shipHullGeo,
      shipWingGeo,
      shipCanopyGeo,
      flameGeo,
      invisibleHitMat,
      trajUniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uDrawProgress: { value: 0 },
      },
      flameUniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uThrust: { value: 1 },
      },
      shockwaveUniforms: {
        uOpacity: { value: 0 },
        uWave: { value: 0 },
      },
      ringUniforms: { uOpacity: { value: 0 }, uHover: { value: 0 } },
      coronaUniforms: { uTime: { value: 0 }, uOpacity: { value: 0 }, uHover: { value: 0 } },
    }
  }, [])

  // Dispose all geometries, materials, and hover timers on unmount
  useEffect(() => {
    const {
      tubeGeo,
      sphereGeo,
      hitGeo,
      ringGeo,
      coronaGeo,
      satelliteGeo,
      shockwaveGeo,
      shipHullGeo,
      shipWingGeo,
      shipCanopyGeo,
      flameGeo,
      invisibleHitMat,
    } = resources
    const trajMat = trajMatRef.current
    const ringMat = ringMatRef.current
    const coronaMat = coronaMatRef.current
    const shipHullMat = shipHullMatRef.current
    const shipWingMat = shipWingMatRef.current
    const shipCanopyMat = shipCanopyMatRef.current
    const flameMat = flameMatRef.current
    const shockwaveMat = shockwaveMatRef.current
    const wMats = [...worldMatRefs.current]
    const sMats = [...satelliteMatRefs.current]

    return () => {
      if (hoverOutTimerRef.current) clearTimeout(hoverOutTimerRef.current)
      document.body.style.cursor = 'auto'
      tubeGeo.dispose()
      sphereGeo.dispose()
      hitGeo.dispose()
      ringGeo.dispose()
      coronaGeo.dispose()
      satelliteGeo.dispose()
      shockwaveGeo.dispose()
      shipHullGeo.dispose()
      shipWingGeo.dispose()
      shipCanopyGeo.dispose()
      flameGeo.dispose()
      invisibleHitMat.dispose()
      trajMat?.dispose()
      ringMat?.dispose()
      coronaMat?.dispose()
      shipHullMat?.dispose()
      shipWingMat?.dispose()
      shipCanopyMat?.dispose()
      flameMat?.dispose()
      shockwaveMat?.dispose()
      for (const m of wMats) m?.dispose()
      for (const m of sMats) m?.dispose()
    }
  }, [resources])

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.1)
    const time = state.clock.elapsedTime
    const { act, activeSection, selectedPlanet: openPlanet } =
      usePortfolioStore.getState()

    if (act < 5) {
      if (rootRef.current) rootRef.current.visible = false
      return
    }

    const u = scrollProgressRef.current
    const distFromStop4 = Math.abs(u - PORTFOLIO_STOPS[4].progress)
    const proximityOpacity =
      1 - THREE.MathUtils.smoothstep(distFromStop4, 0.08, 0.17)
    const shouldRender = proximityOpacity > 0.005

    const aspect = state.size.width / Math.max(1, state.size.height)
    const desktopMix = THREE.MathUtils.clamp((aspect - 0.55) / 0.55, 0, 1)

    if (rootRef.current) {
      rootRef.current.visible = shouldRender
    }

    if (missionGroupRef.current) {
      const responsiveScale = THREE.MathUtils.lerp(0.42, 1.0, desktopMix)
      missionGroupRef.current.scale.setScalar(responsiveScale)
    }

    const nextLabelsVisible = proximityOpacity > 0.08 && openPlanet === null
    if (nextLabelsVisible !== labelsVisibleRef.current) {
      labelsVisibleRef.current = nextLabelsVisible
      setLabelsVisible(nextLabelsVisible)
    }

    // Trigger mission choreography once when arriving at Stop 4 ('education')
    if (activeSection === 'education') {
      if (missionTimeRef.current < MISSION_DURATION) {
        missionTimeRef.current = Math.min(
          MISSION_DURATION,
          missionTimeRef.current + dt,
        )
      }
    } else if (distFromStop4 > 0.17) {
      missionTimeRef.current = 0
      dockedRef.current = false
      shockwaveElapsedRef.current = 0
      cgpaElapsedRef.current = 0
      revealValuesRef.current = [0, 0, 0]
      educationMissionRef.current.docked = false
      educationMissionRef.current.cgpa = 0
      if (hoveredIdxRef.current !== null) {
        hoveredIdxRef.current = null
        setHoveredIdx(null)
        document.body.style.cursor = 'auto'
      }
    }

    if (!shouldRender) return

    const missionNorm = THREE.MathUtils.clamp(
      missionTimeRef.current / MISSION_DURATION,
      0,
      1,
    )
    const drawProgress = THREE.MathUtils.clamp(missionNorm / 0.96, 0, 1)
    const shipT = evaluateShipCurveT(missionNorm)

    if (!dockedRef.current && missionNorm >= 0.995) {
      dockedRef.current = true
      shockwaveElapsedRef.current = 0.001
      cgpaElapsedRef.current = 0
      educationMissionRef.current.docked = true
    }

    if (dockedRef.current) {
      if (shockwaveElapsedRef.current < 1.35) {
        shockwaveElapsedRef.current = Math.min(
          1.35,
          shockwaveElapsedRef.current + dt,
        )
      }
      if (cgpaElapsedRef.current < 1.15) {
        cgpaElapsedRef.current = Math.min(1.15, cgpaElapsedRef.current + dt)
      }
      const cgpaNorm = 1 - Math.pow(1 - cgpaElapsedRef.current / 1.15, 3)
      const targetCgpa =
        portfolioData.education.find((e) => e.id === 'iit-jodhpur')?.cgpa ??
        8.85
      const liveCgpa = targetCgpa * cgpaNorm
      educationMissionRef.current.cgpa = liveCgpa
      if (cardCgpaRef.current) {
        cardCgpaRef.current.textContent = `${liveCgpa.toFixed(2)} / 10`
      }
    }

    if (trajMatRef.current) {
      trajMatRef.current.uniforms.uTime.value = time
      trajMatRef.current.uniforms.uOpacity.value = proximityOpacity
      trajMatRef.current.uniforms.uDrawProgress.value = drawProgress
    }

    // Animate minimal starship along curve & dock gently beside IIT Jodhpur
    if (shipGroupRef.current) {
      resources.curve.getPointAt(shipT, SHIP_POS_SCRATCH)
      if (dockedRef.current) {
        const idleBobY = Math.sin(time * 2.1) * 0.045
        const idleDriftX = Math.cos(time * 1.4) * 0.02
        SHIP_POS_SCRATCH.x += idleDriftX
        SHIP_POS_SCRATCH.y += idleBobY
        shipGroupRef.current.position.copy(SHIP_POS_SCRATCH)
        shipGroupRef.current.quaternion.slerp(
          DOCK_TARGET_QUAT,
          1 - Math.exp(-dt * 4.2),
        )
      } else {
        resources.curve.getTangentAt(shipT, SHIP_TAN_SCRATCH).normalize()
        shipGroupRef.current.position.copy(SHIP_POS_SCRATCH)
        shipGroupRef.current.quaternion.setFromUnitVectors(
          FORWARD_X,
          SHIP_TAN_SCRATCH,
        )
      }
    }

    const shipOpacity =
      proximityOpacity * THREE.MathUtils.smoothstep(missionNorm, 0.0, 0.07)
    if (shipHullMatRef.current) shipHullMatRef.current.opacity = shipOpacity
    if (shipWingMatRef.current) shipWingMatRef.current.opacity = shipOpacity
    if (shipCanopyMatRef.current) shipCanopyMatRef.current.opacity = shipOpacity

    if (flameMatRef.current) {
      flameMatRef.current.uniforms.uTime.value = time
      flameMatRef.current.uniforms.uOpacity.value = shipOpacity
      flameMatRef.current.uniforms.uThrust.value = dockedRef.current ? 0.55 : 1.15
    }
    if (flameMeshRef.current) {
      const fScale = dockedRef.current
        ? 0.55 + 0.1 * Math.sin(time * 18)
        : 0.95 + 0.18 * Math.sin(time * 28)
      flameMeshRef.current.scale.set(fScale, 1, 1)
    }

    if (shockwaveMatRef.current) {
      shockwaveMatRef.current.uniforms.uOpacity.value = proximityOpacity
      shockwaveMatRef.current.uniforms.uWave.value = dockedRef.current
        ? shockwaveElapsedRef.current / 1.35
        : 0
    }

    // Sequential planet reveals, gentle spins, hover glow & damped scale
    const spinRates = [0.09, 0.13, 0.075]
    const revealStarts = [0.10, 0.42, 0.76]
    const revealEnds = [0.21, 0.54, 0.87]

    for (let i = 0; i < resources.worlds.length; i++) {
      const targetRev = THREE.MathUtils.smoothstep(
        drawProgress,
        revealStarts[i],
        revealEnds[i],
      )
      revealValuesRef.current[i] = THREE.MathUtils.damp(
        revealValuesRef.current[i],
        targetRev,
        9,
        dt,
      )
      const rev = revealValuesRef.current[i]

      const isHovered = hoveredIdxRef.current === i ? 1 : 0
      hoverValuesRef.current[i] = THREE.MathUtils.damp(
        hoverValuesRef.current[i],
        isHovered,
        9,
        dt,
      )
      const hov = hoverValuesRef.current[i]

      const scaleGrp = worldScaleRefs.current[i]
      if (scaleGrp) {
        const baseScale = resources.worlds[i].scale
        scaleGrp.scale.setScalar(baseScale * (0.62 + 0.38 * rev) * (1 + hov * 0.15))
      }

      const spin = worldSpinRefs.current[i]
      if (spin) {
        spin.rotation.y += dt * (spinRates[i] ?? 0.1)
      }

      const worldAlpha = proximityOpacity * rev
      const mat = worldMatRefs.current[i]
      if (mat) {
        if (mat.uniforms.uTime) mat.uniforms.uTime.value = time
        mat.uniforms.uOpacity.value = worldAlpha
        mat.uniforms.uHover.value = hov
      }

      if (i === 1 && ringMatRef.current) {
        ringMatRef.current.uniforms.uOpacity.value = worldAlpha
        ringMatRef.current.uniforms.uHover.value = hov
      }

      if (i === 2 && coronaMatRef.current) {
        coronaMatRef.current.uniforms.uTime.value = time
        coronaMatRef.current.uniforms.uOpacity.value = worldAlpha
        coronaMatRef.current.uniforms.uHover.value = hov
      }

      const labelEl = labelDomRefs.current[i]
      if (labelEl) {
        labelEl.style.opacity = String(worldAlpha)
      }
    }

    // 3 tiny luminous satellites orbiting IIT Jodhpur
    const starAlpha = proximityOpacity * revealValuesRef.current[2]
    for (let i = 0; i < SATELLITE_CONFIGS.length; i++) {
      const cfg = SATELLITE_CONFIGS[i]
      const sat = satelliteOrbitRefs.current[i]
      if (sat) {
        const theta = cfg.phase + time * cfg.speed
        sat.position.set(
          Math.cos(theta) * cfg.radius,
          0,
          Math.sin(theta) * cfg.radius,
        )
      }
      const mat = satelliteMatRefs.current[i]
      if (mat) {
        mat.opacity = starAlpha
      }
    }

    if (launchMarkerRef.current) {
      launchMarkerRef.current.style.opacity = String(
        proximityOpacity * THREE.MathUtils.smoothstep(drawProgress, 0.01, 0.12),
      )
    }
    if (hereMarkerRef.current) {
      hereMarkerRef.current.style.opacity = String(starAlpha)
    }
  })

  const cancelHoverTimer = () => {
    if (hoverOutTimerRef.current) {
      clearTimeout(hoverOutTimerRef.current)
      hoverOutTimerRef.current = null
    }
  }

  const handleWorldOver = (event, idx) => {
    event.stopPropagation()
    if (revealValuesRef.current[idx] < 0.25) return
    cancelHoverTimer()
    document.body.style.cursor = 'pointer'
    if (hoveredIdxRef.current !== idx) {
      hoveredIdxRef.current = idx
      setHoveredIdx(idx)
      spaceAudio.playChime(620, 0.3)
    }
  }

  const handleWorldOut = (event, idx) => {
    event.stopPropagation()
    cancelHoverTimer()
    hoverOutTimerRef.current = setTimeout(() => {
      if (hoveredIdxRef.current === idx) {
        hoveredIdxRef.current = null
        setHoveredIdx(null)
        document.body.style.cursor = 'auto'
      }
    }, 180)
  }

  return (
    <group
      ref={rootRef}
      name="education-mission"
      position={stop4LookAt}
      quaternion={rootQuaternion}
      visible={false}
    >
      <group ref={missionGroupRef}>
        {/* Left-to-right glowing curved trajectory */}
        <mesh geometry={resources.tubeGeo} renderOrder={4}>
          <shaderMaterial
            ref={trajMatRef}
            uniforms={resources.trajUniforms}
            vertexShader={trajectoryVertexShader}
            fragmentShader={trajectoryFragmentShader}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            toneMapped={false}
          />
        </mesh>

        {/* Sleek minimal geometric starship + flickering engine flame */}
        <group ref={shipGroupRef} name="education-starship">
          <mesh geometry={resources.shipHullGeo} renderOrder={9}>
            <meshBasicMaterial
              ref={shipHullMatRef}
              color="#e2e8f0"
              transparent
              opacity={0}
            />
          </mesh>
          <mesh
            geometry={resources.shipWingGeo}
            position={[-0.06, 0, 0]}
            renderOrder={9}
          >
            <meshBasicMaterial
              ref={shipWingMatRef}
              color="#38bdf8"
              transparent
              opacity={0}
              toneMapped={false}
            />
          </mesh>
          <mesh
            geometry={resources.shipCanopyGeo}
            position={[0.04, 0.04, 0]}
            renderOrder={9}
          >
            <meshBasicMaterial
              ref={shipCanopyMatRef}
              color="#7dd3fc"
              transparent
              opacity={0}
              toneMapped={false}
            />
          </mesh>
          <mesh
            ref={flameMeshRef}
            geometry={resources.flameGeo}
            position={[-0.21, 0, 0]}
            renderOrder={8}
          >
            <shaderMaterial
              ref={flameMatRef}
              uniforms={resources.flameUniforms}
              vertexShader={flameVertexShader}
              fragmentShader={flameFragmentShader}
              transparent
              depthWrite={false}
              blending={THREE.AdditiveBlending}
              side={THREE.DoubleSide}
              toneMapped={false}
            />
          </mesh>
        </group>

        {/* Far-left LAUNCH stage marker */}
        {labelsVisible && selectedPlanet === null && (
          <Html
            position={resources.launchPos}
            center
            zIndexRange={[10, 0]}
            style={{ pointerEvents: 'none' }}
          >
            <span
              ref={launchMarkerRef}
              style={{ opacity: 0 }}
              className="pointer-events-none inline-flex select-none items-center gap-1.5 whitespace-nowrap rounded-full border border-slate-400/25 bg-[#03050c]/80 px-2.5 py-0.5 text-[9px] font-medium uppercase tracking-[0.24em] text-slate-300 backdrop-blur-md"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-[#94a3b8]" />
              LAUNCH
            </span>
          </Html>
        )}

        {/* YOU ARE HERE stage marker beside IIT Jodhpur */}
        {labelsVisible && selectedPlanet === null && (
          <Html
            position={resources.herePos}
            center
            zIndexRange={[15, 0]}
            style={{ pointerEvents: 'none' }}
          >
            <span
              ref={hereMarkerRef}
              style={{ opacity: 0 }}
              className="pointer-events-none inline-flex select-none items-center gap-1.5 whitespace-nowrap rounded-full border border-[#f59e0b]/45 bg-[#03050c]/85 px-2.5 py-0.5 text-[9px] font-semibold uppercase tracking-[0.22em] text-[#fde68a] shadow-[0_0_16px_rgba(245,158,11,0.35)] backdrop-blur-md"
            >
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#f59e0b]" />
              YOU ARE HERE
            </span>
          </Html>
        )}

        {/* Three progressively larger & brighter worlds along the trajectory */}
        {resources.worlds.map((w, idx) => {
          const {
            edu,
            position,
            scale,
            labelOffsetY,
            hoverOffsetY,
            tilt,
            uniforms,
          } = w
          const fragmentShader =
            edu.planetType === 'moon'
              ? craterMoonFragmentShader
              : edu.planetType === 'ringed'
                ? tealVioletPlanetFragmentShader
                : goldStarFragmentShader
          const isHovered = hoveredIdx === idx
          const bullets = edu.highlights ?? edu.details ?? []

          return (
            <group key={edu.id} position={position}>
              <group
                ref={(el) => {
                  worldScaleRefs.current[idx] = el
                }}
                scale={scale}
              >
                <group rotation={tilt}>
                  <mesh
                    ref={(el) => {
                      worldSpinRefs.current[idx] = el
                    }}
                    geometry={resources.sphereGeo}
                    renderOrder={7}
                  >
                    <shaderMaterial
                      ref={(el) => {
                        worldMatRefs.current[idx] = el
                      }}
                      uniforms={uniforms}
                      vertexShader={planetVertexShader}
                      fragmentShader={fragmentShader}
                      transparent
                      depthWrite
                      toneMapped={edu.planetType !== 'star'}
                    />
                  </mesh>

                  {/* Junior College thin tilted ring */}
                  {edu.planetType === 'ringed' && (
                    <mesh
                      geometry={resources.ringGeo}
                      rotation={[-Math.PI / 2, 0, 0]}
                      renderOrder={6}
                    >
                      <shaderMaterial
                        ref={ringMatRef}
                        uniforms={resources.ringUniforms}
                        vertexShader={ringVertexShader}
                        fragmentShader={collegeRingFragmentShader}
                        transparent
                        depthWrite={false}
                        side={THREE.DoubleSide}
                      />
                    </mesh>
                  )}

                  {/* IIT Jodhpur corona, docking shockwave & 3 orbiting luminous satellites */}
                  {edu.planetType === 'star' && (
                    <>
                      <mesh geometry={resources.coronaGeo} renderOrder={6}>
                        <shaderMaterial
                          ref={coronaMatRef}
                          uniforms={resources.coronaUniforms}
                          vertexShader={planetVertexShader}
                          fragmentShader={starCoronaFragmentShader}
                          transparent
                          depthWrite={false}
                          blending={THREE.AdditiveBlending}
                          toneMapped={false}
                        />
                      </mesh>

                      <mesh geometry={resources.shockwaveGeo} renderOrder={8}>
                        <shaderMaterial
                          ref={shockwaveMatRef}
                          uniforms={resources.shockwaveUniforms}
                          vertexShader={flameVertexShader}
                          fragmentShader={shockwaveFragmentShader}
                          transparent
                          depthWrite={false}
                          blending={THREE.AdditiveBlending}
                          side={THREE.DoubleSide}
                          toneMapped={false}
                        />
                      </mesh>

                      {SATELLITE_CONFIGS.map((sat, sIdx) => (
                        <group key={`sat-${sIdx}`} rotation={sat.tilt}>
                          <mesh
                            ref={(el) => {
                              satelliteOrbitRefs.current[sIdx] = el
                            }}
                            geometry={resources.satelliteGeo}
                            position={[
                              Math.cos(sat.phase) * sat.radius,
                              0,
                              Math.sin(sat.phase) * sat.radius,
                            ]}
                            renderOrder={8}
                          >
                            <meshBasicMaterial
                              ref={(el) => {
                                satelliteMatRefs.current[sIdx] = el
                              }}
                              color={sat.color}
                              transparent
                              opacity={0}
                              toneMapped={false}
                            />
                          </mesh>
                        </group>
                      ))}
                    </>
                  )}

                  {/* Invisible generous hover hitbox */}
                  <mesh
                    geometry={resources.hitGeo}
                    material={resources.invisibleHitMat}
                    renderOrder={9}
                    onPointerOver={(e) => handleWorldOver(e, idx)}
                    onPointerOut={(e) => handleWorldOut(e, idx)}
                  />
                </group>
              </group>

              {/* Compact label & expandable glass detail card on hover */}
              {labelsVisible && selectedPlanet === null && (
                <Html
                  position={[0, isHovered ? hoverOffsetY : labelOffsetY, 0]}
                  center
                  zIndexRange={isHovered ? [45, 0] : [12, 0]}
                  style={{ pointerEvents: 'auto' }}
                >
                  <div
                    ref={(el) => {
                      labelDomRefs.current[idx] = el
                    }}
                    style={{ opacity: 0 }}
                    onMouseEnter={(e) => handleWorldOver(e, idx)}
                    onMouseLeave={(e) => handleWorldOut(e, idx)}
                    className="pointer-events-auto select-none transition-all duration-200"
                  >
                    {isHovered ? (
                      <div className="w-[270px] rounded-xl border border-[#38bdf8]/40 bg-[#03050c]/92 p-3.5 text-left shadow-[0_12px_36px_rgba(3,5,12,0.92)] backdrop-blur-md">
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className="text-[9.5px] font-medium uppercase tracking-[0.22em]"
                            style={{ color: edu.accentColor || edu.color }}
                          >
                            {edu.years}
                          </span>
                          <span className="rounded-full border border-slate-200/15 bg-slate-800/70 px-2 py-0.5 text-[10px] font-semibold tabular-nums text-[#f8fafc]">
                            {edu.cgpa ? (
                              <span ref={cardCgpaRef}>
                                {edu.cgpa.toFixed(2)} / {edu.cgpaScale}
                              </span>
                            ) : (
                              edu.result
                            )}
                          </span>
                        </div>

                        <p className="mt-1.5 text-xs font-semibold tracking-[0.01em] text-[#f8fafc]">
                          {edu.institution}
                        </p>
                        <p className="mt-0.5 text-[10.5px] font-medium text-[#bae6fd]/85">
                          {edu.subtitle}
                        </p>
                        <p className="mt-1.5 text-[11px] leading-relaxed text-slate-300/90">
                          {edu.summary}
                        </p>

                        {bullets.length > 0 && (
                          <ul className="mt-2.5 space-y-1 border-t border-slate-800/80 pt-2 text-[10.5px] leading-snug text-slate-300/85">
                            {bullets.map((line) => (
                              <li key={line} className="flex gap-1.5">
                                <span
                                  aria-hidden="true"
                                  style={{ color: edu.accentColor || edu.color }}
                                >
                                  ·
                                </span>
                                <span>{line}</span>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                    ) : (
                      <button
                        type="button"
                        onMouseEnter={(e) => handleWorldOver(e, idx)}
                        className="cursor-pointer whitespace-nowrap text-center focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#38bdf8]"
                      >
                        <p
                          className="text-[9px] font-medium uppercase tracking-[0.24em]"
                          style={{ color: edu.accentColor || edu.color }}
                        >
                          {edu.years}
                        </p>
                        <p className="mt-0.5 text-[11.5px] font-medium tracking-[0.02em] text-[#f8fafc] drop-shadow-[0_2px_10px_rgba(3,5,12,0.98)] sm:text-xs">
                          {edu.institution}
                        </p>
                      </button>
                    )}
                  </div>
                </Html>
              )}
            </group>
          )
        })}
      </group>
    </group>
  )
}
