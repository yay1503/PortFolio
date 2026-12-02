import { Html } from '@react-three/drei'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import githubActivity from '../../data/githubActivity.json'
import {
  activityCounterRef,
  activityFocusTargetRef,
  activityScrubRef,
  scrollProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'
import { spaceAudio } from '../../utils/spaceAudio'
import { createFlightCurves, PORTFOLIO_STOPS } from './flightPath'

const UP_VECTOR = new THREE.Vector3(0, 1, 0)
const SPIRAL_TURNS = 3.0
const R_OUTER = 6.2
const R_INNER = 0.52
const REPLAY_DURATION = 2.2
const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
]
const LOCAL_PT_SCRATCH = new THREE.Vector3()
const WORLD_PT_SCRATCH = new THREE.Vector3()
const DELTA_SCRATCH = new THREE.Vector3()
const VIEW_DIR_SCRATCH = new THREE.Vector3()

function formatActivityDate(isoDate) {
  if (!isoDate) return ''
  const [y, m, d] = isoDate.split('-').map(Number)
  const mon = SHORT_MONTHS[(m || 1) - 1] ?? ''
  return `${mon} ${d}, ${y}`
}

function createSeededRandom(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const nebulaVertexShader = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const nebulaFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;

  varying vec2 vUv;

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  float valueNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
      mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float fbm4(vec2 p) {
    float v = 0.0;
    float amp = 0.5;
    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
    for (int i = 0; i < 4; i++) {
      v += amp * valueNoise(p);
      p = rot * p * 2.04 + vec2(13.7, -9.1);
      amp *= 0.5;
    }
    return v;
  }

  void main() {
    if (uOpacity <= 0.004) discard;

    vec2 p = vUv - vec2(0.5);
    float r = length(p) * 2.0;
    if (r >= 0.99) discard;

    float vignette = pow(max(0.0, 1.0 - smoothstep(0.15, 0.96, r)), 1.65);
    vec2 uv = p * 3.2 + vec2(uTime * 0.01, -uTime * 0.008);
    vec2 warp = vec2(fbm4(uv), fbm4(uv + vec2(3.4, -2.1)));
    float cloud = smoothstep(0.24, 0.84, fbm4(uv * 1.35 + (warp - 0.5) * 1.1));

    vec3 violet = vec3(0.486, 0.227, 0.929);       // #7c3aed
    vec3 electricBlue = vec3(0.220, 0.741, 0.973); // #38bdf8
    vec3 col = mix(violet, electricBlue, smoothstep(0.25, 0.82, warp.x));

    float alpha = vignette * cloud * 0.24 * uOpacity;
    if (alpha <= 0.001) discard;

    gl_FragColor = vec4(col * alpha, alpha);
  }
`

const spiralStarVertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uReplayIndex;
  uniform float uHoveredIndex;

  attribute float aCount;
  attribute float aDayIndex;
  attribute float aSize;
  attribute float aPhase;

  varying float vCount;
  varying float vLit;
  varying float vFlash;
  varying float vTwinkle;
  varying float vHovered;

  void main() {
    float lit = smoothstep(aDayIndex - 2.5, aDayIndex + 0.5, uReplayIndex);
    float flash = exp(-pow((uReplayIndex - aDayIndex) * 0.42, 2.0)) * step(0.5, aCount);
    float hovered = uHoveredIndex >= -0.5 ? 1.0 - step(0.5, abs(aDayIndex - uHoveredIndex)) : 0.0;

    vCount = aCount;
    vLit = lit;
    vFlash = flash;
    vHovered = hovered;
    vTwinkle = 0.9 + 0.1 * sin(uTime * 2.1 + aPhase);

    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    float depth = max(-mvPosition.z, 1.0);

    float popScale = 1.0 + flash * 0.85 + hovered * 1.15;
    float ptSize = (aSize * 98.0 * uPixelRatio * popScale) / depth;
    gl_PointSize = clamp(ptSize, 2.0, 26.0 * uPixelRatio);
    gl_Position = projectionMatrix * mvPosition;
  }
`

const spiralStarFragmentShader = /* glsl */ `
  uniform float uOpacity;
  uniform float uMaxCount;

  varying float vCount;
  varying float vLit;
  varying float vFlash;
  varying float vTwinkle;
  varying float vHovered;

  void main() {
    float alphaBase = vLit * uOpacity;
    if (alphaBase <= 0.004) discard;

    vec2 dxy = gl_PointCoord - vec2(0.5);
    float d2 = dot(dxy, dxy);
    if (d2 > 0.25) discard;

    if (vCount < 0.5 && vHovered < 0.5) {
      // Quiet days: tiny faint #1e1b4b cosmic dust
      float dustFalloff = exp(-d2 * 32.0);
      vec3 dustCol = vec3(0.118, 0.106, 0.294);
      gl_FragColor = vec4(dustCol, clamp(dustFalloff * 0.28 * alphaBase, 0.0, 1.0));
      return;
    }

    float core = exp(-d2 * 40.0);
    float halo = exp(-d2 * 9.5) * 0.42;
    float shape = core + halo;
    if (shape <= 0.008) discard;

    // Color & HDR gain scale with contribution count: dim violet -> electric blue -> HDR white-hot
    float norm = clamp(vCount / max(1.0, uMaxCount * 0.62), 0.0, 1.0);
    vec3 dimViolet = vec3(0.486, 0.227, 0.929);    // #7c3aed
    vec3 electricBlue = vec3(0.220, 0.741, 0.973); // #38bdf8
    vec3 hotWhite = vec3(1.68, 2.02, 2.55);        // HDR > 1.5 for selective bloom

    vec3 col = mix(dimViolet, electricBlue, smoothstep(0.05, 0.48, norm));
    col = mix(col, hotWhite, smoothstep(0.45, 0.98, norm));
    col += vec3(0.9, 1.25, 1.6) * vFlash;
    col = mix(col, vec3(1.85, 2.28, 2.85), vHovered * 0.8);

    float gain = mix(0.95, 1.65, norm) * vTwinkle + vFlash * 0.85 + vHovered * 1.15;
    gl_FragColor = vec4(col * gain, clamp(shape * alphaBase, 0.0, 1.0));
  }
`

const streakVertexShader = /* glsl */ `
  attribute float aDayIndex;
  attribute float aIntensity;

  varying float vDayIndex;
  varying float vIntensity;

  void main() {
    vDayIndex = aDayIndex;
    vIntensity = aIntensity;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const streakFragmentShader = /* glsl */ `
  uniform float uOpacity;
  uniform float uReplayIndex;

  varying float vDayIndex;
  varying float vIntensity;

  void main() {
    float lit = smoothstep(vDayIndex - 1.5, vDayIndex + 0.5, uReplayIndex);
    float alpha = lit * mix(0.28, 0.72, vIntensity) * uOpacity;
    if (alpha <= 0.004) discard;

    vec3 violet = vec3(0.486, 0.227, 0.929);
    vec3 blue = vec3(0.220, 0.741, 0.973);
    vec3 col = mix(violet, blue, vIntensity) * (1.05 + 0.45 * vIntensity);

    gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
  }
`

const starburstVertexShader = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const starburstFragmentShader = /* glsl */ `
  uniform float uOpacity;
  uniform float uBurst;

  varying vec2 vUv;

  void main() {
    if (uOpacity <= 0.004) discard;

    vec2 p = (vUv - vec2(0.5)) * 2.0;
    float r = length(p);
    if (r >= 1.0) discard;

    // Sharp, delicate 4-point star flare without thick halos
    float spikeH = exp(-abs(p.y) * 26.0) * exp(-abs(p.x) * 3.0);
    float spikeV = exp(-abs(p.x) * 26.0) * exp(-abs(p.y) * 3.0);
    float diagA = exp(-abs(p.x + p.y) * 30.0) * exp(-r * 5.2) * 0.28;
    float diagB = exp(-abs(p.x - p.y) * 30.0) * exp(-r * 5.2) * 0.28;
    float core = exp(-r * r * 26.0);

    float intensity = (core * 0.9 + spikeH + spikeV + diagA + diagB) * (0.72 + 1.25 * uBurst);
    vec3 col = mix(vec3(0.32, 0.96, 1.85), vec3(2.35, 2.22, 1.85), core);
    float alpha = clamp(intensity * (1.0 - smoothstep(0.68, 1.0, r)), 0.0, 1.0) * uOpacity;
    if (alpha <= 0.004) discard;

    gl_FragColor = vec4(col * (1.0 + uBurst * 0.75), alpha);
  }
`

const todayHaloFragmentShader = /* glsl */ `
  uniform float uOpacity;
  uniform float uPulse;

  varying vec2 vUv;

  void main() {
    if (uOpacity <= 0.004) discard;

    vec2 p = (vUv - vec2(0.5)) * 2.0;
    float r = length(p);
    if (r >= 1.0) discard;

    float inner = exp(-r * r * 18.0);
    float outer = exp(-r * r * 6.5) * 0.45;
    float falloff = (inner + outer) * (1.0 - smoothstep(0.52, 1.0, r));
    if (falloff <= 0.004) discard;

    vec3 coreTint = vec3(0.85, 1.55, 2.15);
    vec3 electricHalo = vec3(0.22, 0.74, 1.25);
    vec3 col = mix(electricHalo, coreTint, clamp(inner * 1.1, 0.0, 1.0));

    gl_FragColor = vec4(col * uPulse, clamp(falloff * uOpacity * 0.68, 0.0, 1.0));
  }
`

export default function OrbitOfWork() {
  const gl = useThree((state) => state.gl)

  const rootRef = useRef(null)
  const spiralTiltRef = useRef(null)
  const spiralSpinRef = useRef(null)
  const nebulaMatRef = useRef(null)
  const starMatRef = useRef(null)
  const streakMatRef = useRef(null)
  const tickMatRef = useRef(null)
  const todayCoreRef = useRef(null)
  const todayCoreMatRef = useRef(null)
  const todayHaloMatRef = useRef(null)
  const burstGroupRef = useRef(null)
  const burstRayMatRef = useRef(null)
  const burstCoreMatRef = useRef(null)
  const burstTickMatRef = useRef(null)
  const peakLabelRef = useRef(null)
  const monthDomRefs = useRef([])

  const focusedActivityMonth = usePortfolioStore(
    (state) => state.focusedActivityMonth,
  )

  const proximityOpacityRef = useRef(0)
  const replayIndexRef = useRef(0)
  const burstAnimRef = useRef({ triggered: false, progress: 0 })
  const [labelsVisible, setLabelsVisible] = useState(false)
  const labelsVisibleRef = useRef(false)
  const [hoveredStar, setHoveredStar] = useState(null)
  const hoveredIdxRef = useRef(-1)
  const dragStateRef = useRef({
    dragging: false,
    lastX: 0,
    lastY: 0,
    targetPitch: 0.56,
    currentPitch: 0.56,
    targetYaw: 0,
    currentYaw: 0,
    velPitch: 0,
    velYaw: 0,
  })

  // Exact Stop 3 camera target & orientation along the arc-length flight spline
  const { stop3CamPos, stop3LookAt, rootQuaternion } = useMemo(() => {
    const { cameraCurve, lookCurve } = createFlightCurves()
    const tStop3 = PORTFOLIO_STOPS[3].progress
    const camPos = cameraCurve.getPointAt(tStop3)
    const lookPos = lookCurve.getPointAt(tStop3)
    const m = new THREE.Matrix4()
    m.lookAt(camPos, lookPos, UP_VECTOR)
    return {
      stop3CamPos: camPos,
      stop3LookAt: lookPos,
      rootQuaternion: new THREE.Quaternion().setFromRotationMatrix(m),
    }
  }, [])

  // Build 365-day spiral geometry, streak lines, busiest day & month label anchors
  const resources = useMemo(() => {
    const days = githubActivity.days ?? []
    const totalDays = days.length
    const rand = createSeededRandom(150311)

    const positions = new Float32Array(totalDays * 3)
    const counts = new Float32Array(totalDays)
    const dayIndices = new Float32Array(totalDays)
    const sizes = new Float32Array(totalDays)
    const phases = new Float32Array(totalDays)

    const dayWorldCoords = []
    const cumulativeCounts = new Array(totalDays)
    let runningSum = 0
    let maxCount = 1
    let busiestIdx = 0

    for (let i = 0; i < totalDays; i++) {
      const c = days[i].count ?? 0
      if (c > maxCount) maxCount = c
      if (
        days[i].date === githubActivity.busiestDay?.date ||
        c >= (days[busiestIdx]?.count ?? 0)
      ) {
        busiestIdx = i
      }
    }

    const streakVerts = []
    const streakDayIdx = []
    const streakIntensity = []

    for (let i = 0; i < totalDays; i++) {
      const day = days[i]
      const count = day.count ?? 0
      runningSum += count
      cumulativeCounts[i] = runningSum

      const progress = totalDays > 1 ? i / (totalDays - 1) : 1
      const angle = progress * Math.PI * 2 * SPIRAL_TURNS
      const radius = R_INNER + (R_OUTER - R_INNER) * Math.pow(1 - progress, 0.85)
      const jitterR = count === 0 ? (rand() - 0.5) * 0.24 : (rand() - 0.5) * 0.09
      const r = Math.max(0.25, radius + jitterR)

      const x = Math.cos(angle) * r
      const z = Math.sin(angle) * r
      const y = (rand() - 0.5) * 0.14 + Math.sin(angle * 2.0) * 0.06

      positions[i * 3] = x
      positions[i * 3 + 1] = y
      positions[i * 3 + 2] = z
      dayWorldCoords.push(new THREE.Vector3(x, y, z))

      counts[i] = count
      dayIndices[i] = i
      phases[i] = rand() * Math.PI * 2

      if (count === 0) {
        sizes[i] = 0.42
      } else {
        const norm = Math.min(1, count / Math.max(1, maxCount * 0.62))
        sizes[i] = 0.72 + norm * 1.15
      }

      // Connect consecutive active days (streaks) with glowing line segments
      if (i > 0 && count > 0 && (days[i - 1].count ?? 0) > 0) {
        const prev = dayWorldCoords[i - 1]
        streakVerts.push(prev.x, prev.y, prev.z, x, y, z)
        streakDayIdx.push(i, i)
        const pairNorm = Math.min(
          1,
          ((count + days[i - 1].count) * 0.5) / Math.max(1, maxCount * 0.55),
        )
        streakIntensity.push(pairNorm, pairNorm)
      }
    }

    const starGeo = new THREE.BufferGeometry()
    starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    starGeo.setAttribute('aCount', new THREE.BufferAttribute(counts, 1))
    starGeo.setAttribute('aDayIndex', new THREE.BufferAttribute(dayIndices, 1))
    starGeo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1))
    starGeo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1))
    starGeo.computeBoundingSphere()

    const streakGeo = new THREE.BufferGeometry()
    streakGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(streakVerts, 3),
    )
    streakGeo.setAttribute(
      'aDayIndex',
      new THREE.Float32BufferAttribute(streakDayIdx, 1),
    )
    streakGeo.setAttribute(
      'aIntensity',
      new THREE.Float32BufferAttribute(streakIntensity, 1),
    )
    streakGeo.computeBoundingSphere()

    // Anchor each month label directly next to the first day of that month on the spiral + subtle leader ticks
    const seenMonthDays = []
    const monthSet = new Set()
    for (let i = 0; i < totalDays; i++) {
      const m = days[i].monthLabel?.toUpperCase()
      if (m && !monthSet.has(m)) {
        monthSet.add(m)
        seenMonthDays.push({ label: m, dayIdx: i })
      }
    }

    const busiestPos =
      dayWorldCoords[busiestIdx] ?? new THREE.Vector3(0, 0, 0)
    const busiestAngle =
      (totalDays > 1 ? busiestIdx / (totalDays - 1) : 0) *
      Math.PI *
      2 *
      SPIRAL_TURNS

    const tickVerts = []
    const monthAnchors = seenMonthDays.slice(0, 12).map(({ label, dayIdx }) => {
      const progress = totalDays > 1 ? dayIdx / (totalDays - 1) : 0
      const baseAngle = progress * Math.PI * 2 * SPIRAL_TURNS
      // Offset the tick angle clockwise when a month start sits beside the busiest peak
      const nearPeak = dayWorldCoords[dayIdx].distanceTo(busiestPos) < 0.75
      const tickAngle = nearPeak ? baseAngle + 0.62 : baseAngle
      const tickOuter = nearPeak ? 0.42 : 0.34
      const labelDist = nearPeak ? 0.64 : 0.52
      const dirX = Math.cos(tickAngle)
      const dirZ = Math.sin(tickAngle)
      const pt = dayWorldCoords[dayIdx]

      tickVerts.push(
        pt.x + dirX * 0.13,
        pt.y,
        pt.z + dirZ * 0.13,
        pt.x + dirX * tickOuter,
        pt.y + 0.02,
        pt.z + dirZ * tickOuter,
      )

      return {
        label,
        position: [
          pt.x + dirX * labelDist,
          pt.y + 0.04,
          pt.z + dirZ * labelDist,
        ],
      }
    })

    const tickGeo = new THREE.BufferGeometry()
    tickGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(tickVerts, 3),
    )
    tickGeo.computeBoundingSphere()

    // Offset PEAK callout slightly outward & counter-clockwise from center glow and NOV
    const peakAngle = busiestAngle - 0.56
    const peakDirX = Math.cos(peakAngle)
    const peakDirZ = Math.sin(peakAngle)
    const peakLabelOffset = [
      peakDirX * 0.66,
      0.24,
      peakDirZ * 0.66,
    ]
    const burstTickGeo = new THREE.BufferGeometry()
    burstTickGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute(
        [
          peakDirX * 0.12,
          0.02,
          peakDirZ * 0.12,
          peakDirX * 0.38,
          0.14,
          peakDirZ * 0.38,
        ],
        3,
      ),
    )
    burstTickGeo.computeBoundingSphere()

    const nebulaGeo = new THREE.PlaneGeometry(18, 15.5)
    const todayCoreGeo = new THREE.SphereGeometry(0.13, 24, 24)
    const todayHaloGeo = new THREE.PlaneGeometry(1.32, 1.32)
    const burstCoreGeo = new THREE.SphereGeometry(0.075, 16, 16)
    const burstRayGeo = new THREE.PlaneGeometry(0.92, 0.92)
    const hitDiscGeo = new THREE.CircleGeometry(7.35, 48)

    return {
      days,
      dayWorldCoords,
      totalDays,
      maxCount,
      busiestIdx,
      busiestPos,
      peakLabelOffset,
      cumulativeCounts,
      monthAnchors,
      starGeo,
      streakGeo,
      tickGeo,
      nebulaGeo,
      todayCoreGeo,
      todayHaloGeo,
      burstCoreGeo,
      burstRayGeo,
      burstTickGeo,
      hitDiscGeo,
      nebulaUniforms: { uTime: { value: 0 }, uOpacity: { value: 0 } },
      starUniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: Math.min(gl.getPixelRatio(), 1.5) },
        uReplayIndex: { value: 0 },
        uHoveredIndex: { value: -1 },
        uOpacity: { value: 0 },
        uMaxCount: { value: maxCount },
      },
      streakUniforms: {
        uOpacity: { value: 0 },
        uReplayIndex: { value: 0 },
      },
      burstRayUniforms: {
        uOpacity: { value: 0 },
        uBurst: { value: 0 },
      },
      todayHaloUniforms: {
        uOpacity: { value: 0 },
        uPulse: { value: 1 },
      },
      todayCoreColor: new THREE.Color(0.88, 1.62, 2.28),
      burstCoreColor: new THREE.Color(2.25, 2.05, 1.45),
    }
  }, [gl])

  const hitMatRef = useRef(null)

  // Dispose all geometries and materials on unmount
  useEffect(() => {
    const {
      starGeo,
      streakGeo,
      tickGeo,
      nebulaGeo,
      todayCoreGeo,
      todayHaloGeo,
      burstCoreGeo,
      burstRayGeo,
      burstTickGeo,
      hitDiscGeo,
    } = resources
    const nebulaMat = nebulaMatRef.current
    const starMat = starMatRef.current
    const streakMat = streakMatRef.current
    const tickMat = tickMatRef.current
    const todayCoreMat = todayCoreMatRef.current
    const todayHaloMat = todayHaloMatRef.current
    const burstRayMat = burstRayMatRef.current
    const burstCoreMat = burstCoreMatRef.current
    const burstTickMat = burstTickMatRef.current
    const hitMat = hitMatRef.current

    return () => {
      document.body.style.cursor = ''
      starGeo.dispose()
      streakGeo.dispose()
      tickGeo.dispose()
      nebulaGeo.dispose()
      todayCoreGeo.dispose()
      todayHaloGeo.dispose()
      burstCoreGeo.dispose()
      burstRayGeo.dispose()
      burstTickGeo.dispose()
      hitDiscGeo.dispose()
      nebulaMat?.dispose()
      starMat?.dispose()
      streakMat?.dispose()
      tickMat?.dispose()
      todayCoreMat?.dispose()
      todayHaloMat?.dispose()
      burstRayMat?.dispose()
      burstCoreMat?.dispose()
      burstTickMat?.dispose()
      hitMat?.dispose()
    }
  }, [resources])

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.1)
    const time = state.clock.elapsedTime
    const pr = Math.min(state.gl.getPixelRatio(), 1.5)
    const { act, activeSection, selectedPlanet } = usePortfolioStore.getState()
    const isMobile = state.size.width < 768

    if (act < 5 || isMobile) {
      if (rootRef.current) rootRef.current.visible = false
      if (labelsVisibleRef.current) {
        labelsVisibleRef.current = false
        setLabelsVisible(false)
      }
      if (hoveredIdxRef.current !== -1) {
        hoveredIdxRef.current = -1
        setHoveredStar(null)
      }
      return
    }

    const u = scrollProgressRef.current
    const distFromStop3 = Math.abs(u - PORTFOLIO_STOPS[3].progress)
    const proximityOpacity = 1 - THREE.MathUtils.smoothstep(distFromStop3, 0.08, 0.17)
    proximityOpacityRef.current = proximityOpacity

    const shouldRender = proximityOpacity > 0.005
    const aspect = state.size.width / Math.max(1, state.size.height)
    const desktopMix = THREE.MathUtils.clamp((aspect - 0.55) / 0.55, 0, 1)

    if (rootRef.current) {
      rootRef.current.visible = shouldRender
    }

    if (spiralTiltRef.current) {
      const responsiveScale = THREE.MathUtils.lerp(0.38, 0.82, desktopMix)
      spiralTiltRef.current.scale.setScalar(responsiveScale)
    }

    const nextLabelsVisible = proximityOpacity > 0.08 && selectedPlanet === null
    if (nextLabelsVisible !== labelsVisibleRef.current) {
      labelsVisibleRef.current = nextLabelsVisible
      setLabelsVisible(nextLabelsVisible)
    }

    // Entrance replay or manual Time Scrubber control
    const maxReplay = resources.totalDays + 3
    if (activityScrubRef.current.active) {
      const targetIdx = activityScrubRef.current.progress * (resources.totalDays - 1)
      replayIndexRef.current = THREE.MathUtils.damp(
        replayIndexRef.current,
        targetIdx,
        14,
        dt,
      )
      if (Math.abs(replayIndexRef.current - targetIdx) < 0.05) {
        replayIndexRef.current = targetIdx
      }
    } else if (activeSection === 'activity') {
      if (replayIndexRef.current < maxReplay) {
        replayIndexRef.current = Math.min(
          maxReplay,
          replayIndexRef.current + (dt / REPLAY_DURATION) * maxReplay,
        )
      }
      activityScrubRef.current.progress = Math.min(
        1,
        replayIndexRef.current / Math.max(1, resources.totalDays - 1),
      )
    } else if (distFromStop3 > 0.17) {
      replayIndexRef.current = 0
      activityScrubRef.current.active = false
      activityScrubRef.current.progress = 0
      burstAnimRef.current.triggered = false
      burstAnimRef.current.progress = 0
      dragStateRef.current.targetPitch = 0.56
      dragStateRef.current.targetYaw = 0
      dragStateRef.current.velPitch = 0
      dragStateRef.current.velYaw = 0
      if (spiralSpinRef.current) spiralSpinRef.current.rotation.y = 0
      activityCounterRef.current.count = 0
      activityCounterRef.current.replaying = false
      activityCounterRef.current.currentDate = ''
    }

    if (!shouldRender) return

    const replayIdx = replayIndexRef.current
    const clampedDay = Math.min(
      resources.totalDays - 1,
      Math.max(0, Math.floor(replayIdx)),
    )
    const runningContribs =
      replayIdx <= 0.05
        ? 0
        : replayIdx >= resources.totalDays - 0.5
          ? githubActivity.totalContributions
          : resources.cumulativeCounts[clampedDay] ?? 0

    activityCounterRef.current.count = runningContribs
    activityCounterRef.current.replaying =
      !activityScrubRef.current.active &&
      activeSection === 'activity' &&
      replayIdx < resources.totalDays
    activityCounterRef.current.currentDate =
      resources.days[clampedDay]?.date ?? ''

    // Drag tilt & turn with damped inertia + gentle ambient drift
    const drag = dragStateRef.current
    if (!drag.dragging) {
      drag.targetYaw += drag.velYaw * dt
      drag.targetPitch = THREE.MathUtils.clamp(
        drag.targetPitch + drag.velPitch * dt,
        0.12,
        1.15,
      )
      const decay = Math.exp(-dt * 4.5)
      drag.velYaw *= decay
      drag.velPitch *= decay

      if (
        replayIdx >= resources.totalDays * 0.85 &&
        hoveredIdxRef.current === -1 &&
        !activityScrubRef.current.active &&
        usePortfolioStore.getState().focusedActivityMonth === null
      ) {
        drag.targetYaw += dt * 0.022
      }
    }

    drag.currentPitch = THREE.MathUtils.damp(
      drag.currentPitch,
      drag.targetPitch,
      9,
      dt,
    )
    drag.currentYaw = THREE.MathUtils.damp(
      drag.currentYaw,
      drag.targetYaw,
      9,
      dt,
    )

    if (spiralTiltRef.current) {
      spiralTiltRef.current.rotation.x = drag.currentPitch
    }
    if (spiralSpinRef.current) {
      spiralSpinRef.current.rotation.y = drag.currentYaw
    }

    if (nebulaMatRef.current) {
      nebulaMatRef.current.uniforms.uTime.value = time
      nebulaMatRef.current.uniforms.uOpacity.value = proximityOpacity
    }

    if (starMatRef.current) {
      starMatRef.current.uniforms.uTime.value = time
      starMatRef.current.uniforms.uPixelRatio.value = pr
      starMatRef.current.uniforms.uReplayIndex.value = replayIdx
      starMatRef.current.uniforms.uHoveredIndex.value = hoveredIdxRef.current
      starMatRef.current.uniforms.uOpacity.value = proximityOpacity
    }

    if (streakMatRef.current) {
      streakMatRef.current.uniforms.uOpacity.value = proximityOpacity
      streakMatRef.current.uniforms.uReplayIndex.value = replayIdx
    }

    // Center "Today" core ignites smoothly as the spiral reaches the center (day 364)
    const todayIgnition = THREE.MathUtils.smoothstep(
      replayIdx,
      resources.totalDays - 18,
      resources.totalDays,
    )
    const todayPulse = 1.0 + 0.14 * Math.sin(time * 2.6)
    if (todayCoreRef.current) {
      todayCoreRef.current.scale.setScalar(
        (0.25 + 0.75 * todayIgnition) * todayPulse,
      )
    }
    if (todayCoreMatRef.current) {
      todayCoreMatRef.current.opacity = proximityOpacity * todayIgnition
    }
    if (todayHaloMatRef.current) {
      todayHaloMatRef.current.uniforms.uOpacity.value =
        proximityOpacity * todayIgnition
      todayHaloMatRef.current.uniforms.uPulse.value =
        0.92 + 0.16 * Math.sin(time * 2.6)
    }

    // Busiest day mini-supernova burst + expanding ring when ignition wave passes
    const burst = burstAnimRef.current
    if (!burst.triggered && replayIdx >= resources.busiestIdx) {
      burst.triggered = true
      burst.progress = 0.001
    }
    if (burst.triggered && burst.progress < 1) {
      burst.progress = Math.min(1, burst.progress + dt / 1.15)
    }

    const busiestIgnited = THREE.MathUtils.smoothstep(
      replayIdx,
      resources.busiestIdx - 3,
      resources.busiestIdx + 1,
    )
    const burstEnv =
      burst.triggered && burst.progress < 1
        ? Math.sin(burst.progress * Math.PI)
        : 0

    if (burstGroupRef.current) {
      burstGroupRef.current.visible = busiestIgnited > 0.01
    }
    if (burstRayMatRef.current) {
      burstRayMatRef.current.uniforms.uOpacity.value =
        proximityOpacity * busiestIgnited
      burstRayMatRef.current.uniforms.uBurst.value = burstEnv
    }
    if (burstCoreMatRef.current) {
      burstCoreMatRef.current.opacity = proximityOpacity * busiestIgnited
    }
    if (burstTickMatRef.current) {
      burstTickMatRef.current.opacity = proximityOpacity * busiestIgnited * 0.48
    }
    if (peakLabelRef.current) {
      peakLabelRef.current.style.opacity = String(
        proximityOpacity * busiestIgnited * 0.92,
      )
    }

    // Fade month ticks and labels smoothly into place
    const labelsFade = THREE.MathUtils.clamp(replayIdx / 90, 0, 1)
    if (tickMatRef.current) {
      tickMatRef.current.opacity = proximityOpacity * labelsFade * 0.34
    }
    for (let i = 0; i < monthDomRefs.current.length; i++) {
      const el = monthDomRefs.current[i]
      if (el) {
        el.style.opacity = String(proximityOpacity * labelsFade * 0.88)
      }
    }
  })

  const clearHover = () => {
    if (hoveredIdxRef.current !== -1) {
      hoveredIdxRef.current = -1
      setHoveredStar(null)
    }
    if (!dragStateRef.current.dragging) {
      document.body.style.cursor = ''
    }
  }

  const handlePointerDown = (event) => {
    const { activeSection, selectedPlanet } = usePortfolioStore.getState()
    if (activeSection !== 'activity' || selectedPlanet !== null) return

    event.stopPropagation()
    event.target?.setPointerCapture?.(event.pointerId)
    const drag = dragStateRef.current
    drag.dragging = true
    drag.lastX = event.clientX
    drag.lastY = event.clientY
    drag.velPitch = 0
    drag.velYaw = 0
    clearHover()
    document.body.style.cursor = 'grabbing'
  }

  const handlePointerMove = (event) => {
    const { activeSection, selectedPlanet } = usePortfolioStore.getState()
    if (activeSection !== 'activity' || selectedPlanet !== null) return

    event.stopPropagation()
    const drag = dragStateRef.current

    if (drag.dragging) {
      const dx = event.clientX - drag.lastX
      const dy = event.clientY - drag.lastY
      drag.lastX = event.clientX
      drag.lastY = event.clientY

      drag.targetYaw += dx * 0.0055
      drag.targetPitch = THREE.MathUtils.clamp(
        drag.targetPitch + dy * 0.0045,
        0.12,
        1.15,
      )
      drag.velYaw = dx * 0.22
      drag.velPitch = dy * 0.16
      return
    }

    if (!spiralSpinRef.current) return
    LOCAL_PT_SCRATCH.copy(event.point)
    spiralSpinRef.current.worldToLocal(LOCAL_PT_SCRATCH)

    const maxIdx = Math.min(
      resources.totalDays - 1,
      Math.floor(replayIndexRef.current),
    )
    let bestIdx = -1
    let bestDistSq = 0.42 * 0.42

    for (let i = 0; i <= maxIdx; i++) {
      const pt = resources.dayWorldCoords[i]
      const dx = pt.x - LOCAL_PT_SCRATCH.x
      const dz = pt.z - LOCAL_PT_SCRATCH.z
      const distSq = dx * dx + dz * dz
      if (distSq < bestDistSq) {
        bestDistSq = distSq
        bestIdx = i
      }
    }

    if (bestIdx !== hoveredIdxRef.current) {
      hoveredIdxRef.current = bestIdx
      if (bestIdx === -1) {
        setHoveredStar(null)
        document.body.style.cursor = 'grab'
      } else {
        const day = resources.days[bestIdx]
        const pt = resources.dayWorldCoords[bestIdx]
        if ((day.count ?? 0) > 0) {
          spaceAudio.playChime(660, 0.12)
        }
        setHoveredStar({
          idx: bestIdx,
          date: formatActivityDate(day.date),
          count: day.count ?? 0,
          position: [pt.x, pt.y + 0.34, pt.z],
        })
        document.body.style.cursor = 'pointer'
      }
    } else if (bestIdx === -1) {
      document.body.style.cursor = 'grab'
    }
  }

  const endDrag = (event) => {
    const drag = dragStateRef.current
    if (!drag.dragging) return
    drag.dragging = false
    event?.target?.releasePointerCapture?.(event.pointerId)
    document.body.style.cursor = 'grab'
  }

  const handleMonthClick = (event, monthAnchor) => {
    event.stopPropagation()
    if (!spiralSpinRef.current) return

    WORLD_PT_SCRATCH.set(...monthAnchor.position)
    spiralSpinRef.current.localToWorld(WORLD_PT_SCRATCH)

    DELTA_SCRATCH.subVectors(WORLD_PT_SCRATCH, stop3LookAt)
    VIEW_DIR_SCRATCH.subVectors(stop3CamPos, stop3LookAt).normalize()

    activityFocusTargetRef.current.lookOffset
      .copy(DELTA_SCRATCH)
      .multiplyScalar(0.75)
    activityFocusTargetRef.current.camOffset
      .copy(DELTA_SCRATCH)
      .multiplyScalar(0.68)
      .addScaledVector(VIEW_DIR_SCRATCH, -5.0)

    spaceAudio.playChime(587, 0.3)
    usePortfolioStore.getState().setFocusedActivityMonth(monthAnchor.label)
  }

  return (
    <group
      ref={rootRef}
      name="orbit-of-work"
      position={stop3LookAt}
      quaternion={rootQuaternion}
      visible={false}
    >
      {/* Faint violet-blue procedural nebula behind the spiral galaxy */}
      <mesh
        position={[0, -0.2, -3.5]}
        geometry={resources.nebulaGeo}
        renderOrder={2}
      >
        <shaderMaterial
          ref={nebulaMatRef}
          uniforms={resources.nebulaUniforms}
          vertexShader={nebulaVertexShader}
          fragmentShader={nebulaFragmentShader}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </mesh>

      {/* Tilted 365-Day Logarithmic Spiral Galaxy */}
      <group
        ref={spiralTiltRef}
        position={[0, -0.35, 0]}
        rotation={[0.56, 0.08, -0.05]}
      >
        <group ref={spiralSpinRef}>
          {/* 365 daily stars (quiet indigo dust + scaled active HDR stars) */}
          <points geometry={resources.starGeo} renderOrder={7}>
            <shaderMaterial
              ref={starMatRef}
              uniforms={resources.starUniforms}
              vertexShader={spiralStarVertexShader}
              fragmentShader={spiralStarFragmentShader}
              transparent
              depthWrite={false}
              blending={THREE.AdditiveBlending}
              toneMapped={false}
            />
          </points>

          {/* Glowing streak lines connecting consecutive active days */}
          <lineSegments geometry={resources.streakGeo} renderOrder={6}>
            <shaderMaterial
              ref={streakMatRef}
              uniforms={resources.streakUniforms}
              vertexShader={streakVertexShader}
              fragmentShader={streakFragmentShader}
              transparent
              depthWrite={false}
              blending={THREE.AdditiveBlending}
              toneMapped={false}
            />
          </lineSegments>

          {/* Faint radial leader ticks connecting each month label to its first spiral day */}
          <lineSegments geometry={resources.tickGeo} renderOrder={5}>
            <lineBasicMaterial
              ref={tickMatRef}
              color="#94a3b8"
              transparent
              opacity={0}
              depthWrite={false}
            />
          </lineSegments>

          {/* Busiest Day delicate 4-point star flare + offset PEAK callout */}
          <group
            ref={burstGroupRef}
            position={resources.busiestPos}
            visible={false}
          >
            <mesh geometry={resources.burstCoreGeo} renderOrder={9}>
              <meshBasicMaterial
                ref={burstCoreMatRef}
                color={resources.burstCoreColor}
                transparent
                opacity={0}
                toneMapped={false}
              />
            </mesh>
            <mesh
              geometry={resources.burstRayGeo}
              rotation={[-0.56, 0, 0]}
              renderOrder={9}
            >
              <shaderMaterial
                ref={burstRayMatRef}
                uniforms={resources.burstRayUniforms}
                vertexShader={starburstVertexShader}
                fragmentShader={starburstFragmentShader}
                transparent
                depthWrite={false}
                blending={THREE.AdditiveBlending}
                side={THREE.DoubleSide}
                toneMapped={false}
              />
            </mesh>
            <lineSegments geometry={resources.burstTickGeo} renderOrder={8}>
              <lineBasicMaterial
                ref={burstTickMatRef}
                color="#bae6fd"
                transparent
                opacity={0}
                depthWrite={false}
              />
            </lineSegments>
            {labelsVisible && (
              <Html
                position={resources.peakLabelOffset}
                center
                zIndexRange={[10, 0]}
                style={{ pointerEvents: 'none' }}
              >
                <span
                  ref={peakLabelRef}
                  style={{ opacity: 0 }}
                  className="pointer-events-none select-none whitespace-nowrap text-[9.5px] font-semibold uppercase tracking-[0.2em] text-[#bae6fd] drop-shadow-[0_1px_6px_rgba(3,5,12,0.98)]"
                >
                  PEAK: {githubActivity.busiestDay.count}
                </span>
              </Html>
            )}
          </group>

          {/* Today (Center Core): crisp electric-blue pulsing core */}
          <group ref={todayCoreRef} position={[0, 0, 0]}>
            <mesh geometry={resources.todayCoreGeo} renderOrder={9}>
              <meshBasicMaterial
                ref={todayCoreMatRef}
                color={resources.todayCoreColor}
                transparent
                opacity={0}
                toneMapped={false}
              />
            </mesh>
            <mesh
              geometry={resources.todayHaloGeo}
              rotation={[-0.56, 0, 0]}
              renderOrder={8}
            >
              <shaderMaterial
                ref={todayHaloMatRef}
                uniforms={resources.todayHaloUniforms}
                vertexShader={starburstVertexShader}
                fragmentShader={todayHaloFragmentShader}
                transparent
                depthWrite={false}
                blending={THREE.AdditiveBlending}
                side={THREE.DoubleSide}
                toneMapped={false}
              />
            </mesh>
            {labelsVisible && (
              <Html
                position={[0, -0.44, 0]}
                center
                zIndexRange={[10, 0]}
                style={{ pointerEvents: 'none' }}
              >
                <span className="pointer-events-none select-none text-[9.5px] font-semibold uppercase tracking-[0.26em] text-[#38bdf8] drop-shadow-[0_1px_6px_rgba(3,5,12,0.98)]">
                  TODAY
                </span>
              </Html>
            )}
          </group>

          {/* Invisible raycast hit disc for star hover picking and drag-to-tilt */}
          <mesh
            geometry={resources.hitDiscGeo}
            rotation={[-Math.PI / 2, 0, 0]}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
            onLostPointerCapture={endDrag}
            onPointerOut={clearHover}
            renderOrder={1}
          >
            <meshBasicMaterial
              ref={hitMatRef}
              transparent
              opacity={0}
              depthWrite={false}
              side={THREE.DoubleSide}
            />
          </mesh>

          {/* Hovered star tooltip anchored directly above the active star */}
          {labelsVisible && hoveredStar !== null && (
            <Html
              position={hoveredStar.position}
              center
              zIndexRange={[30, 0]}
              style={{ pointerEvents: 'none' }}
            >
              <div className="pointer-events-none select-none whitespace-nowrap rounded-lg border border-[#38bdf8]/40 bg-[#03050c]/92 px-3 py-1.5 text-[11px] font-medium tracking-[0.04em] text-slate-100 shadow-[0_6px_24px_rgba(3,5,12,0.85)] backdrop-blur-md">
                {hoveredStar.date} · {hoveredStar.count}{' '}
                {hoveredStar.count === 1 ? 'contribution' : 'contributions'}
              </div>
            </Html>
          )}

          {/* Month labels along the spiral — clickable to zoom/pan to that month */}
          {labelsVisible &&
            resources.monthAnchors.map((m, idx) => {
              const isFocused = focusedActivityMonth === m.label
              return (
                <Html
                  key={m.label}
                  position={m.position}
                  center
                  zIndexRange={[15, 0]}
                  style={{ pointerEvents: 'auto' }}
                >
                  <button
                    type="button"
                    ref={(el) => {
                      monthDomRefs.current[idx] = el
                    }}
                    onClick={(event) => handleMonthClick(event, m)}
                    style={{ opacity: 0 }}
                    aria-label={`Focus ${m.label} contributions`}
                    className={`cursor-pointer select-none rounded px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-[0.22em] drop-shadow-[0_1px_6px_rgba(3,5,12,0.98)] transition-colors duration-200 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#38bdf8] ${
                      isFocused
                        ? 'bg-[#38bdf8]/15 text-[#38bdf8]'
                        : 'text-slate-300/85 hover:text-[#38bdf8]'
                    }`}
                  >
                    {m.label}
                  </button>
                </Html>
              )
            })}
        </group>
      </group>
    </group>
  )
}
