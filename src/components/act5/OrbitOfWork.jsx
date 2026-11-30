import { Html } from '@react-three/drei'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import githubActivity from '../../data/githubActivity.json'
import {
  activityCounterRef,
  scrollProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'
import { createFlightCurves, PORTFOLIO_STOPS } from './flightPath'

const UP_VECTOR = new THREE.Vector3(0, 1, 0)
const SPIRAL_TURNS = 3.0
const R_OUTER = 6.2
const R_INNER = 0.52
const REPLAY_DURATION = 2.2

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

    float alpha = vignette * cloud * 0.16 * uOpacity;
    if (alpha <= 0.001) discard;

    gl_FragColor = vec4(col * alpha, alpha);
  }
`

const spiralStarVertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uReplayIndex;

  attribute float aCount;
  attribute float aDayIndex;
  attribute float aSize;
  attribute float aPhase;

  varying float vCount;
  varying float vLit;
  varying float vFlash;
  varying float vTwinkle;

  void main() {
    float lit = smoothstep(aDayIndex - 2.5, aDayIndex + 0.5, uReplayIndex);
    float flash = exp(-pow((uReplayIndex - aDayIndex) * 0.42, 2.0)) * step(0.5, aCount);

    vCount = aCount;
    vLit = lit;
    vFlash = flash;
    vTwinkle = 0.9 + 0.1 * sin(uTime * 2.1 + aPhase);

    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    float depth = max(-mvPosition.z, 1.0);

    float popScale = 1.0 + flash * 0.85;
    float ptSize = (aSize * 98.0 * uPixelRatio * popScale) / depth;
    gl_PointSize = clamp(ptSize, 2.0, 20.0 * uPixelRatio);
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

  void main() {
    float alphaBase = vLit * uOpacity;
    if (alphaBase <= 0.004) discard;

    vec2 dxy = gl_PointCoord - vec2(0.5);
    float d2 = dot(dxy, dxy);
    if (d2 > 0.25) discard;

    if (vCount < 0.5) {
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

    float gain = mix(0.95, 1.65, norm) * vTwinkle + vFlash * 0.85;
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

    // 4-point crisp supernova diffraction spikes + soft radial core
    float spikeH = exp(-abs(p.y) * 14.0) * exp(-abs(p.x) * 2.8);
    float spikeV = exp(-abs(p.x) * 14.0) * exp(-abs(p.y) * 2.8);
    float diagA = exp(-abs(p.x + p.y) * 16.0) * exp(-r * 3.8) * 0.45;
    float diagB = exp(-abs(p.x - p.y) * 16.0) * exp(-r * 3.8) * 0.45;
    float core = exp(-r * r * 14.0);

    float intensity = (core + spikeH + spikeV + diagA + diagB) * (0.75 + 1.45 * uBurst);
    vec3 col = mix(vec3(0.35, 0.92, 1.65), vec3(2.45, 2.15, 1.65), core);
    float alpha = clamp(intensity * (1.0 - smoothstep(0.65, 1.0, r)), 0.0, 1.0) * uOpacity;
    if (alpha <= 0.004) discard;

    gl_FragColor = vec4(col * (1.0 + uBurst * 0.9), alpha);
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
  const todayCoreRef = useRef(null)
  const todayCoreMatRef = useRef(null)
  const todayHaloMatRef = useRef(null)
  const burstGroupRef = useRef(null)
  const burstRayMatRef = useRef(null)
  const burstCoreMatRef = useRef(null)
  const burstRingRef = useRef(null)
  const burstRingMatRef = useRef(null)
  const monthDomRefs = useRef([])

  const proximityOpacityRef = useRef(0)
  const replayIndexRef = useRef(0)
  const burstAnimRef = useRef({ triggered: false, progress: 0 })
  const [labelsVisible, setLabelsVisible] = useState(false)
  const labelsVisibleRef = useRef(false)

  // Exact Stop 3 camera target & orientation along the arc-length flight spline
  const { stop3LookAt, rootQuaternion } = useMemo(() => {
    const { cameraCurve, lookCurve } = createFlightCurves()
    const tStop3 = PORTFOLIO_STOPS[3].progress
    const camPos = cameraCurve.getPointAt(tStop3)
    const lookPos = lookCurve.getPointAt(tStop3)
    const m = new THREE.Matrix4()
    m.lookAt(camPos, lookPos, UP_VECTOR)
    return {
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

    // Extract the 12 month labels along the outer spiral perimeter
    const seenMonths = []
    const monthSet = new Set()
    for (let i = 0; i < totalDays; i++) {
      const m = days[i].monthLabel?.toUpperCase()
      if (m && !monthSet.has(m)) {
        monthSet.add(m)
        seenMonths.push(m)
      }
    }
    const monthAnchors = seenMonths.slice(0, 12).map((label, mIdx, arr) => {
      const a = (mIdx / arr.length) * Math.PI * 2
      const rMonth = R_OUTER + 0.68
      return {
        label,
        position: [Math.cos(a) * rMonth, 0.08, Math.sin(a) * rMonth],
      }
    })

    const nebulaGeo = new THREE.PlaneGeometry(20, 17.5)
    const todayCoreGeo = new THREE.SphereGeometry(0.18, 24, 24)
    const todayHaloGeo = new THREE.SphereGeometry(0.46, 24, 24)
    const burstCoreGeo = new THREE.SphereGeometry(0.105, 16, 16)
    const burstRayGeo = new THREE.PlaneGeometry(1.15, 1.15)
    const burstRingGeo = new THREE.RingGeometry(0.16, 0.21, 48)

    const busiestPos =
      dayWorldCoords[busiestIdx] ?? new THREE.Vector3(0, 0, 0)

    return {
      totalDays,
      maxCount,
      busiestIdx,
      busiestPos,
      cumulativeCounts,
      monthAnchors,
      starGeo,
      streakGeo,
      nebulaGeo,
      todayCoreGeo,
      todayHaloGeo,
      burstCoreGeo,
      burstRayGeo,
      burstRingGeo,
      nebulaUniforms: { uTime: { value: 0 }, uOpacity: { value: 0 } },
      starUniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: Math.min(gl.getPixelRatio(), 1.5) },
        uReplayIndex: { value: 0 },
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
      todayCoreColor: new THREE.Color(1.45, 1.85, 2.35),
      todayHaloColor: new THREE.Color(0.38, 0.88, 1.45),
      burstCoreColor: new THREE.Color(2.4, 1.95, 1.25),
      burstRingColor: new THREE.Color(0.65, 1.65, 2.45),
    }
  }, [gl])

  // Dispose all geometries and materials on unmount
  useEffect(() => {
    const {
      starGeo,
      streakGeo,
      nebulaGeo,
      todayCoreGeo,
      todayHaloGeo,
      burstCoreGeo,
      burstRayGeo,
      burstRingGeo,
    } = resources
    const nebulaMat = nebulaMatRef.current
    const starMat = starMatRef.current
    const streakMat = streakMatRef.current
    const todayCoreMat = todayCoreMatRef.current
    const todayHaloMat = todayHaloMatRef.current
    const burstRayMat = burstRayMatRef.current
    const burstCoreMat = burstCoreMatRef.current
    const burstRingMat = burstRingMatRef.current

    return () => {
      starGeo.dispose()
      streakGeo.dispose()
      nebulaGeo.dispose()
      todayCoreGeo.dispose()
      todayHaloGeo.dispose()
      burstCoreGeo.dispose()
      burstRayGeo.dispose()
      burstRingGeo.dispose()
      nebulaMat?.dispose()
      starMat?.dispose()
      streakMat?.dispose()
      todayCoreMat?.dispose()
      todayHaloMat?.dispose()
      burstRayMat?.dispose()
      burstCoreMat?.dispose()
      burstRingMat?.dispose()
    }
  }, [resources])

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.1)
    const time = state.clock.elapsedTime
    const pr = Math.min(state.gl.getPixelRatio(), 1.5)
    const { act, activeSection, selectedPlanet } = usePortfolioStore.getState()

    if (act < 5) {
      if (rootRef.current) rootRef.current.visible = false
      return
    }

    const u = scrollProgressRef.current
    const distFromStop3 = Math.abs(u - PORTFOLIO_STOPS[3].progress)
    const proximityOpacity = 1 - THREE.MathUtils.smoothstep(distFromStop3, 0.1, 0.22)
    proximityOpacityRef.current = proximityOpacity

    const shouldRender = proximityOpacity > 0.005
    const aspect = state.size.width / Math.max(1, state.size.height)
    const desktopMix = THREE.MathUtils.clamp((aspect - 0.55) / 0.55, 0, 1)

    if (rootRef.current) {
      rootRef.current.visible = shouldRender
    }

    if (spiralTiltRef.current) {
      const responsiveScale = THREE.MathUtils.lerp(0.42, 1.0, desktopMix)
      spiralTiltRef.current.scale.setScalar(responsiveScale)
    }

    const nextLabelsVisible = proximityOpacity > 0.08 && selectedPlanet === null
    if (nextLabelsVisible !== labelsVisibleRef.current) {
      labelsVisibleRef.current = nextLabelsVisible
      setLabelsVisible(nextLabelsVisible)
    }

    // Entrance replay choreography: ignite 365 days in date order over ~2.2s
    const maxReplay = resources.totalDays + 3
    if (activeSection === 'activity') {
      if (replayIndexRef.current < maxReplay) {
        replayIndexRef.current = Math.min(
          maxReplay,
          replayIndexRef.current + (dt / REPLAY_DURATION) * maxReplay,
        )
      }
    } else if (distFromStop3 > 0.21) {
      replayIndexRef.current = 0
      burstAnimRef.current.triggered = false
      burstAnimRef.current.progress = 0
      if (spiralSpinRef.current) spiralSpinRef.current.rotation.y = 0
      activityCounterRef.current.count = 0
      activityCounterRef.current.replaying = false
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
        : replayIdx >= resources.totalDays
          ? githubActivity.totalContributions
          : resources.cumulativeCounts[clampedDay] ?? 0

    activityCounterRef.current.count = runningContribs
    activityCounterRef.current.replaying =
      activeSection === 'activity' && replayIdx < resources.totalDays

    // Gentle majestic rotation after ignition settles
    if (spiralSpinRef.current && replayIdx >= resources.totalDays * 0.85) {
      spiralSpinRef.current.rotation.y += dt * 0.028
    }

    if (nebulaMatRef.current) {
      nebulaMatRef.current.uniforms.uTime.value = time
      nebulaMatRef.current.uniforms.uOpacity.value = proximityOpacity
    }

    if (starMatRef.current) {
      starMatRef.current.uniforms.uTime.value = time
      starMatRef.current.uniforms.uPixelRatio.value = pr
      starMatRef.current.uniforms.uReplayIndex.value = replayIdx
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
      todayHaloMatRef.current.opacity =
        proximityOpacity * todayIgnition * (0.28 + 0.08 * Math.sin(time * 2.6))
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

    // Expanding ring: bursts once on ignition, then pulses subtly every ~3.8s
    const ambientRingCycle =
      burst.progress >= 1 ? (time * 0.26) % 1 : burst.progress
    const ringAlpha =
      busiestIgnited *
      (1 - THREE.MathUtils.smoothstep(ambientRingCycle, 0.2, 1.0)) *
      (burst.progress < 1 ? 0.95 : 0.42)
    if (burstRingRef.current) {
      burstRingRef.current.scale.setScalar(0.85 + ambientRingCycle * 3.4)
    }
    if (burstRingMatRef.current) {
      burstRingMatRef.current.opacity = proximityOpacity * ringAlpha
    }

    // Fade outer month labels smoothly into place
    const labelsFade = THREE.MathUtils.clamp(replayIdx / 90, 0, 1)
    for (let i = 0; i < monthDomRefs.current.length; i++) {
      const el = monthDomRefs.current[i]
      if (el) {
        el.style.opacity = String(proximityOpacity * labelsFade * 0.72)
      }
    }
  })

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
      <group ref={spiralTiltRef} rotation={[0.56, 0.08, -0.05]}>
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

          {/* Busiest Day mini-supernova starburst + expanding ring */}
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
            <mesh
              ref={burstRingRef}
              geometry={resources.burstRingGeo}
              rotation={[-Math.PI / 2, 0, 0]}
              renderOrder={8}
            >
              <meshBasicMaterial
                ref={burstRingMatRef}
                color={resources.burstRingColor}
                transparent
                opacity={0}
                depthWrite={false}
                blending={THREE.AdditiveBlending}
                side={THREE.DoubleSide}
                toneMapped={false}
              />
            </mesh>
          </group>

          {/* Today (Center Core): warm-white / electric-blue pulsing core */}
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
            <mesh geometry={resources.todayHaloGeo} renderOrder={8}>
              <meshBasicMaterial
                ref={todayHaloMatRef}
                color={resources.todayHaloColor}
                transparent
                opacity={0}
                depthWrite={false}
                blending={THREE.AdditiveBlending}
                toneMapped={false}
              />
            </mesh>
            {labelsVisible && (
              <Html
                position={[0, -0.48, 0]}
                center
                zIndexRange={[10, 0]}
                style={{ pointerEvents: 'none' }}
              >
                <span className="pointer-events-none select-none text-[9.5px] font-semibold uppercase tracking-[0.26em] text-[#bae6fd]/90 drop-shadow-[0_1px_6px_rgba(3,5,12,0.98)]">
                  TODAY
                </span>
              </Html>
            )}
          </group>

          {/* Month labels along the outer spiral turn */}
          {labelsVisible &&
            resources.monthAnchors.map((m, idx) => (
              <Html
                key={m.label}
                position={m.position}
                center
                zIndexRange={[5, 0]}
                style={{ pointerEvents: 'none' }}
              >
                <span
                  ref={(el) => {
                    monthDomRefs.current[idx] = el
                  }}
                  style={{ opacity: 0 }}
                  className="pointer-events-none select-none text-[10px] font-medium uppercase tracking-[0.22em] text-slate-300/85 drop-shadow-[0_1px_6px_rgba(3,5,12,0.98)]"
                >
                  {m.label}
                </span>
              </Html>
            ))}
        </group>
      </group>
    </group>
  )
}
