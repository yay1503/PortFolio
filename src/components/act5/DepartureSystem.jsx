import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { STOP_BY_ID } from '../../config/flightStops'
import {
  blackHoleScreenRef,
  blackHoleUniformsRef,
  departureProgressRef,
  homeGalaxyScreenRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'
import { getPrefersReducedMotion } from '../../utils/reducedMotion'
import {
  buildDepartureWarpedLut,
  createDepartureCurve,
  DEPARTURE_ENTRY_START,
  DEPARTURE_PHASE4_START,
  DEPARTURE_PHASE5_END,
  DEPARTURE_PHASE5_START,
  DEPARTURE_PROBE_SCALE,
  DEPARTURE_WAKE_START,
  getDepartureSpeedMultiplier,
  HOME_GALAXY_POS,
  PHASE8_RECEDE_DIR,
  sampleDepartureProbePose,
  smoothstep,
} from './departurePath'
import ProbeJP01, { createDefaultProbeState } from './ProbeJP01'

const TRAIL_SAMPLES = 360

const SCRATCH_POS = new THREE.Vector3()
const SCRATCH_TAN = new THREE.Vector3()
const SCRATCH_QUAT = new THREE.Quaternion()
const SCRATCH_PROJ = new THREE.Vector3()
const SCRATCH_TAIL_PROJ = new THREE.Vector3()
const SCRATCH_FORWARD = new THREE.Vector3()

// Screen-space tapered light ribbon: ~6px at probe tail tapering smoothly to 0px at end
const trailVertexShader = /* glsl */ `
  uniform float uHeadU;
  uniform float uTrailSpan;
  uniform vec2 uResolution;
  uniform float uPixelRatio;

  attribute float aPathU;
  attribute float aSide;
  attribute vec3 aTangent;

  varying float vPathU;
  varying float vSide;

  void main() {
    vPathU = aPathU;
    vSide = aSide;

    float deltaBehind = uHeadU - aPathU;
    if (deltaBehind < 0.0 || deltaBehind > uTrailSpan) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }

    vec4 clipPt = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    if (clipPt.w <= 0.001) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }

    vec4 clipNext = projectionMatrix * modelViewMatrix * vec4(position + aTangent * 0.25, 1.0);
    vec2 ndcPt = clipPt.xy / clipPt.w;
    vec2 ndcNext = clipNext.xy / max(abs(clipNext.w), 0.001);

    float aspect = uResolution.x / max(uResolution.y, 1.0);
    vec2 dirAspect = (ndcNext - ndcPt) * vec2(aspect, 1.0);
    float dLen = length(dirAspect);
    vec2 dirUnit = dLen > 0.0001 ? (dirAspect / dLen) : vec2(1.0, 0.0);
    vec2 perpAspect = vec2(-dirUnit.y, dirUnit.x);

    float ageNorm = clamp(deltaBehind / max(uTrailSpan, 0.0001), 0.0, 1.0);
    // ~6px total width (+/- 3px) at probe tail tapering smoothly to 0px at trail tail
    float taper = pow(max(0.0, 1.0 - ageNorm), 0.9);
    float halfWidthPx = 3.0 * taper * uPixelRatio;
    float halfWidthNdc = halfWidthPx / max(uResolution.y * 0.5, 1.0);
    vec2 finalNdc = ndcPt + (perpAspect * halfWidthNdc * aSide) / vec2(aspect, 1.0);

    gl_Position = vec4(finalNdc * clipPt.w, clipPt.z, clipPt.w);
  }
`

// Age color fade: #FFFFFF -> #CFE6FF -> #7B61FF -> transparent, bloom > 1.0, and Black Hole shadow occlusion
const trailFragmentShader = /* glsl */ `
  uniform float uHeadU;
  uniform float uTrailSpan;
  uniform float uIgnitionBoost;
  uniform float uOpacity;
  uniform vec2 uResolution;
  uniform float uPixelRatio;
  uniform vec3 uHoleScreen; // (centerPxX, centerPxY from bottom-left, radiusPx)
  uniform float uHoleOccActive;

  varying float vPathU;
  varying float vSide;

  void main() {
    if (uOpacity <= 0.002) discard;

    float deltaBehind = uHeadU - vPathU;
    if (deltaBehind < 0.0 || deltaBehind > uTrailSpan) discard;

    // Explicit screen-space Black Hole shadow occlusion so ribbon never cuts across #000000 shadow
    float shadowMask = 1.0;
    if (uHoleOccActive > 0.5 && uHoleScreen.z > 1.0) {
      vec2 fragCss = gl_FragCoord.xy / max(uPixelRatio, 0.5);
      float holeDist = length(fragCss - uHoleScreen.xy);
      shadowMask = smoothstep(uHoleScreen.z * 0.98, uHoleScreen.z * 1.08, holeDist);
      if (shadowMask <= 0.004) discard;
    }

    float ageNorm = clamp(deltaBehind / max(uTrailSpan, 0.0001), 0.0, 1.0);
    float crossDist = abs(vSide);

    // Soft Gaussian cross-section (soft bloomed ribbon, never a 1px wire)
    float core = exp(-crossDist * crossDist * 4.5);
    float glowHalo = exp(-crossDist * crossDist * 1.6) * 0.45;
    float headFade = smoothstep(0.0, 0.012, deltaBehind);
    float ageAlpha = pow(max(0.0, 1.0 - ageNorm), 1.35);

    vec3 colWhite = vec3(1.0, 1.0, 1.0);      // #FFFFFF
    vec3 colPaleBlue = vec3(0.812, 0.902, 1.0); // #CFE6FF
    vec3 colViolet = vec3(0.482, 0.380, 1.0); // #7B61FF

    vec3 ramp = mix(colWhite, colPaleBlue, smoothstep(0.0, 0.28, ageNorm));
    ramp = mix(ramp, colViolet, smoothstep(0.28, 0.78, ageNorm));

    // HDR intensity > 1.0 so selective Bloom softens the ribbon into glowing light
    float hdrGlow = (1.35 + (1.0 - ageNorm) * 1.15 + uIgnitionBoost * 0.75);
    float alpha = clamp((core + glowHalo) * headFade * ageAlpha * uOpacity * shadowMask * (0.72 + 0.28 * uIgnitionBoost), 0.0, 1.0);
    if (alpha <= 0.003) discard;

    gl_FragColor = vec4(ramp * hdrGlow, alpha);
  }
`

const galaxySmudgeVertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const galaxySmudgeFragmentShader = /* glsl */ `
  uniform float uOpacity;
  varying vec2 vUv;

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
    if (uOpacity <= 0.002) discard;

    vec2 centered = (vUv - 0.5) * 2.0;
    vec2 p = vec2(centered.x * 0.85, centered.y * 1.65);
    float r = length(p);
    if (r >= 1.0) discard;

    float ang = atan(p.y, p.x);
    float logR = log(max(r, 0.025));
    float spiralPhase = sin(ang * 2.0 - logR * 4.8 + 0.6);
    float armMask = pow(clamp(spiralPhase * 0.5 + 0.5, 0.0, 1.0), 2.2);

    float n = noise2D(p * 6.5 + vec2(1.7, 3.1)) * 0.55 + noise2D(p * 13.0) * 0.45;
    float radialEnv = exp(-r * r * 5.2) * (1.0 - smoothstep(0.65, 1.0, r));
    float coreGlow = exp(-r * r * 36.0);

    vec3 coreCol = vec3(1.0, 0.90, 0.72);
    vec3 armCol = mix(vec3(0.45, 0.68, 0.98), vec3(0.65, 0.52, 0.95), r);
    vec3 col = mix(armCol * (0.35 + 0.75 * armMask) * (0.7 + 0.5 * n), coreCol, clamp(coreGlow * 1.4, 0.0, 1.0));

    float alpha = clamp((coreGlow * 0.75 + radialEnv * (0.18 + 0.45 * armMask)) * uOpacity, 0.0, 1.0);
    if (alpha <= 0.004) discard;

    gl_FragColor = vec4(col * 0.78, alpha);
  }
`

const pinpointFragmentShader = /* glsl */ `
  uniform float uIntensity;
  varying vec2 vUv;

  void main() {
    if (uIntensity <= 0.004) discard;
    vec2 p = (vUv - 0.5) * 2.0;
    float d = length(p);
    if (d >= 1.0) discard;

    float core = exp(-d * d * 18.0);
    float halo = exp(-d * d * 4.2) * 0.55;
    vec3 col = mix(vec3(0.56, 0.78, 1.0), vec3(1.0, 0.99, 0.97), core);
    float alpha = clamp((core + halo) * uIntensity, 0.0, 1.0);
    gl_FragColor = vec4(col * (1.75 + uIntensity * 1.4), alpha);
  }
`

const lightShaftFragmentShader = /* glsl */ `
  uniform float uOpacity;
  varying vec2 vUv;

  void main() {
    if (uOpacity <= 0.002) discard;

    vec2 p = (vUv - 0.5) * 2.0;
    float diag = (p.x * 0.62 + p.y * 0.78 - 0.06);
    float along = (p.x * 0.78 - p.y * 0.62);

    float beamCore = exp(-diag * diag * 16.0);
    float beamHalo = exp(-diag * diag * 3.8) * 0.42;
    float endFade = exp(-along * along * 0.85) * (1.0 - smoothstep(0.75, 1.0, length(p)));

    float alpha = clamp((beamCore * 0.65 + beamHalo) * endFade * uOpacity, 0.0, 1.0);
    vec3 col = mix(vec3(0.72, 0.82, 0.98), vec3(1.0, 0.90, 0.68), beamCore);

    gl_FragColor = vec4(col * 0.85, alpha);
  }
`

export default function DepartureSystem() {
  const size = useThree((state) => state.size)
  const gl = useThree((state) => state.gl)
  const probeGroupRef = useRef(null)
  const dishRef = useRef(null)
  const scienceBoomRef = useRef(null)
  const probeStateRef = useRef(createDefaultProbeState())
  const trailMatRef = useRef(null)
  const trailMeshRef = useRef(null)
  const galaxyMeshRef = useRef(null)
  const galaxyMatRef = useRef(null)
  const shaftMeshRef = useRef(null)
  const shaftMatRef = useRef(null)
  const pinpointMeshRef = useRef(null)
  const pinpointMatRef = useRef(null)
  const vanishTrailMeshRef = useRef(null)
  const vanishTrailMatRef = useRef(null)
  const prevDepRef = useRef(0)

  const blackHolePos = STOP_BY_ID.contact.sectionPos

  const departureCurve = useMemo(() => createDepartureCurve(), [])
  const warpedLut = useMemo(() => buildDepartureWarpedLut(512, departureCurve), [departureCurve])

  // Pre-build center spine + tangent geometry so the vertex shader tapers 6px -> 0px dynamically in screen space
  const trailGeometry = useMemo(() => {
    const vertCount = (TRAIL_SAMPLES + 1) * 2
    const positions = new Float32Array(vertCount * 3)
    const tangents = new Float32Array(vertCount * 3)
    const pathUs = new Float32Array(vertCount)
    const sides = new Float32Array(vertCount)
    const indices = []

    const pt = new THREE.Vector3()
    const tan = new THREE.Vector3()

    for (let i = 0; i <= TRAIL_SAMPLES; i++) {
      const u = i / TRAIL_SAMPLES
      departureCurve.getPointAt(u, pt)
      departureCurve.getTangentAt(u, tan).normalize()

      const v0 = i * 2
      const v1 = v0 + 1

      positions[v0 * 3] = pt.x
      positions[v0 * 3 + 1] = pt.y
      positions[v0 * 3 + 2] = pt.z
      positions[v1 * 3] = pt.x
      positions[v1 * 3 + 1] = pt.y
      positions[v1 * 3 + 2] = pt.z

      tangents[v0 * 3] = tan.x
      tangents[v0 * 3 + 1] = tan.y
      tangents[v0 * 3 + 2] = tan.z
      tangents[v1 * 3] = tan.x
      tangents[v1 * 3 + 1] = tan.y
      tangents[v1 * 3 + 2] = tan.z

      pathUs[v0] = u
      pathUs[v1] = u
      sides[v0] = -1
      sides[v1] = 1

      if (i < TRAIL_SAMPLES) {
        indices.push(v0, v0 + 2, v1)
        indices.push(v1, v0 + 2, v1 + 2)
      }
    }

    const geom = new THREE.BufferGeometry()
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    geom.setAttribute('aTangent', new THREE.BufferAttribute(tangents, 3))
    geom.setAttribute('aPathU', new THREE.BufferAttribute(pathUs, 1))
    geom.setAttribute('aSide', new THREE.BufferAttribute(sides, 1))
    geom.setIndex(indices)
    geom.computeBoundingSphere()
    return geom
  }, [departureCurve])

  const trailUniforms = useMemo(
    () => ({
      uHeadU: { value: 0 },
      uTrailSpan: { value: 0.08 },
      uIgnitionBoost: { value: 0 },
      uOpacity: { value: 0 },
      uResolution: { value: new THREE.Vector2(1440, 900) },
      uPixelRatio: { value: Math.min(gl.getPixelRatio(), 1.5) },
      uHoleScreen: { value: new THREE.Vector3(547, 450, 189) },
      uHoleOccActive: { value: 1 },
    }),
    [gl],
  )

  const galaxyUniforms = useMemo(() => ({ uOpacity: { value: 0 } }), [])
  const shaftUniforms = useMemo(() => ({ uOpacity: { value: 0 } }), [])
  const pinpointUniforms = useMemo(() => ({ uIntensity: { value: 0 } }), [])

  const vanishTrailGeo = useMemo(() => {
    const geom = new THREE.BufferGeometry()
    const pos = new Float32Array(6)
    geom.setAttribute('position', new THREE.BufferAttribute(pos, 3))
    return geom
  }, [])

  useEffect(() => {
    return () => {
      trailGeometry.dispose()
      vanishTrailGeo.dispose()
      trailMatRef.current?.dispose()
      galaxyMatRef.current?.dispose()
      shaftMatRef.current?.dispose()
      pinpointMatRef.current?.dispose()
      vanishTrailMatRef.current?.dispose()
      blackHoleUniformsRef.current.spinSpeed = 1.0
      homeGalaxyScreenRef.current.visible = false
    }
  }, [trailGeometry, vanishTrailGeo])

  useFrame((state) => {
    const act = usePortfolioStore.getState().act
    const reduced = getPrefersReducedMotion()
    const dep = act === 5 && !reduced ? departureProgressRef.current : 0
    const prevDep = prevDepRef.current
    prevDepRef.current = dep

    // Wake (0.09 -> 0.15): Black Hole disc spin speeds up +10% cleanly & reversibly
    const wakeT = smoothstep(DEPARTURE_WAKE_START, DEPARTURE_ENTRY_START, dep)
    blackHoleUniformsRef.current.spinSpeed = 1.0 + 0.10 * wakeT

    const isProbeVisible = !reduced && dep >= DEPARTURE_ENTRY_START - 0.004 && dep < 0.882
    if (probeGroupRef.current) {
      probeGroupRef.current.visible = isProbeVisible
    }

    const isLookBack = dep >= DEPARTURE_PHASE5_START && dep < DEPARTURE_PHASE5_END
    if (trailMeshRef.current) {
      trailMeshRef.current.visible = !reduced && dep > DEPARTURE_ENTRY_START + 0.002 && !isLookBack && dep < 0.725
    }

    const lookBackActive = !reduced && dep >= DEPARTURE_PHASE5_START && dep < DEPARTURE_PHASE5_END
    if (galaxyMeshRef.current && galaxyMatRef.current) {
      galaxyMeshRef.current.visible = lookBackActive
      if (lookBackActive) {
        galaxyMatRef.current.uniforms.uOpacity.value = 0.85
        galaxyMeshRef.current.quaternion.copy(state.camera.quaternion)
      }
    }

    if (shaftMeshRef.current && shaftMatRef.current) {
      shaftMeshRef.current.visible = lookBackActive
      if (lookBackActive) {
        SCRATCH_FORWARD.set(0, 0, -1).applyQuaternion(state.camera.quaternion)
        shaftMeshRef.current.position
          .copy(state.camera.position)
          .addScaledVector(SCRATCH_FORWARD, 12)
        shaftMeshRef.current.quaternion.copy(state.camera.quaternion)
        shaftMatRef.current.uniforms.uOpacity.value = 0.13
      }
    }

    if (lookBackActive && act === 5) {
      SCRATCH_PROJ.copy(HOME_GALAXY_POS).project(state.camera)
      homeGalaxyScreenRef.current.x = (SCRATCH_PROJ.x * 0.5 + 0.5) * size.width
      homeGalaxyScreenRef.current.y = (-SCRATCH_PROJ.y * 0.5 + 0.5) * size.height
      homeGalaxyScreenRef.current.visible = SCRATCH_PROJ.z < 1
    } else {
      homeGalaxyScreenRef.current.visible = false
    }

    if (!isProbeVisible) {
      probeStateRef.current.throttle = 0
      probeStateRef.current.recordGlint = 0
      probeStateRef.current.timeScale = 1.0
      if (pinpointMeshRef.current) pinpointMeshRef.current.visible = false
      if (vanishTrailMeshRef.current) vanishTrailMeshRef.current.visible = false
      return
    }

    const u = sampleDepartureProbePose(
      departureCurve,
      warpedLut,
      dep,
      state.clock.elapsedTime,
      SCRATCH_POS,
      SCRATCH_QUAT,
      SCRATCH_TAN,
    )

    if (probeGroupRef.current) {
      probeGroupRef.current.position.copy(SCRATCH_POS)
      probeGroupRef.current.quaternion.copy(SCRATCH_QUAT)
    }

    probeStateRef.current.timeScale = getDepartureSpeedMultiplier(dep)

    // Golden Record glint + horizontal pale-blue anamorphic streak right at closest pass (~0.29 -> 0.33)
    const glintBell = smoothstep(0.285, 0.30, dep) * (1 - smoothstep(0.324, 0.342, dep))
    probeStateRef.current.recordGlint = glintBell * 1.35

    // Entry (0.15 -> 0.23): 2 crisp attitude puffs (0.175 & 0.210)
    if (prevDep < 0.175 && dep >= 0.175) {
      probeStateRef.current.triggerPuffMask |= 1
    }
    if (prevDep < 0.210 && dep >= 0.210) {
      probeStateRef.current.triggerPuffMask |= 4
    }

    // Slingshot (0.23 -> 0.39): 4 attitude puffs at 0.338, then ignition flash + full burn across 0.345 -> 0.39
    if (prevDep < 0.338 && dep >= 0.338) {
      probeStateRef.current.triggerPuffMask |= 15
    }
    if (prevDep < 0.345 && dep >= 0.345) {
      probeStateRef.current.triggerIgnition = true
    }

    // Release (0.39 -> 0.52): 2 post-burn attitude puffs right after 0.39 (0.402 & 0.432)
    if (prevDep < 0.402 && dep >= 0.402) {
      probeStateRef.current.triggerPuffMask |= 2
    }
    if (prevDep < 0.432 && dep >= 0.432) {
      probeStateRef.current.triggerPuffMask |= 8
    }

    let liveThrottle = 0.0
    if (dep >= 0.345 && dep < DEPARTURE_PHASE4_START) {
      liveThrottle = smoothstep(0.345, 0.362, dep)
    } else if (dep >= DEPARTURE_PHASE4_START && dep < 0.80) {
      const releaseEase = smoothstep(DEPARTURE_PHASE4_START, 0.46, dep)
      liveThrottle = THREE.MathUtils.lerp(1.0, 0.35, releaseEase)
    } else if (dep >= 0.80) {
      liveThrottle = 0.35 * (1.0 - smoothstep(0.81, 0.875, dep))
    }
    probeStateRef.current.throttle = liveThrottle

    // Last Light (0.80 -> 0.88): blue-white pinpoint + subtle flicker before full extinction at 0.88
    if (pinpointMeshRef.current && pinpointMatRef.current) {
      const pinFadeIn = smoothstep(0.77, 0.81, dep)
      const pinDim = 1.0 - smoothstep(0.815, 0.878, dep) * 0.82
      const pinCut = 1.0 - smoothstep(0.872, 0.880, dep)
      const flickerDip = Math.exp(-Math.pow((dep - 0.858) / 0.0045, 2))
      const flickerRebound = Math.exp(-Math.pow((dep - 0.867) / 0.0035, 2))
      const flickerMult = 1.0 - 0.76 * flickerDip + 0.38 * flickerRebound
      const pinIntensity = Math.max(0, pinFadeIn * pinDim * pinCut * flickerMult)

      pinpointMeshRef.current.visible = pinIntensity > 0.005
      if (pinpointMeshRef.current.visible) {
        const dist = SCRATCH_POS.distanceTo(state.camera.position)
        const baseScale = dist * 0.022 * (0.45 + 0.55 * pinCut)
        pinpointMeshRef.current.position.copy(SCRATCH_POS)
        pinpointMeshRef.current.quaternion.copy(state.camera.quaternion)
        pinpointMeshRef.current.scale.set(baseScale, baseScale, 1)
        pinpointMatRef.current.uniforms.uIntensity.value = pinIntensity
      }
    }

    // Faint short vanishing trail behind the Last Light pinpoint
    if (vanishTrailMeshRef.current && vanishTrailMatRef.current) {
      const vtFade = smoothstep(0.79, 0.815, dep) * (1.0 - smoothstep(0.84, 0.872, dep))
      vanishTrailMeshRef.current.visible = vtFade > 0.005
      if (vanishTrailMeshRef.current.visible) {
        const posAttr = vanishTrailGeo.getAttribute('position')
        const tailLen = 22.0 * (1.0 - smoothstep(0.81, 0.87, dep))
        const dirMix = smoothstep(0.74, 0.80, dep)
        SCRATCH_FORWARD.copy(SCRATCH_TAN).lerp(PHASE8_RECEDE_DIR, dirMix).normalize()
        posAttr.setXYZ(0, SCRATCH_POS.x, SCRATCH_POS.y, SCRATCH_POS.z)
        posAttr.setXYZ(
          1,
          SCRATCH_POS.x - SCRATCH_FORWARD.x * tailLen,
          SCRATCH_POS.y - SCRATCH_FORWARD.y * tailLen,
          SCRATCH_POS.z - SCRATCH_FORWARD.z * tailLen,
        )
        posAttr.needsUpdate = true
        vanishTrailMatRef.current.opacity = vtFade * 0.62
      }
    }

    // Anchor head right at engine nozzle tail (-Z = -0.45 * scale) & cap trail length to ~25% screen width (~2s)
    if (trailMatRef.current) {
      const headU = Math.max(0, u - 0.003)
      // ~2s travel span (0.062 -> 0.095 depending on burn) capped cleanly by 0.50 NDC (25% screen width)
      let spanU = THREE.MathUtils.lerp(0.062, 0.098, Math.min(1, liveThrottle))
      departureCurve.getPointAt(headU, SCRATCH_PROJ).project(state.camera)
      const tailU = Math.max(0, headU - spanU)
      departureCurve.getPointAt(tailU, SCRATCH_TAIL_PROJ).project(state.camera)
      if (SCRATCH_PROJ.z < 1 && SCRATCH_TAIL_PROJ.z < 1) {
        const screenNdcDist = Math.hypot(
          SCRATCH_PROJ.x - SCRATCH_TAIL_PROJ.x,
          (SCRATCH_PROJ.y - SCRATCH_TAIL_PROJ.y) * (state.size.height / Math.max(1, state.size.width)),
        )
        if (screenNdcDist > 0.48) {
          spanU *= 0.48 / screenNdcDist
        }
      }

      const pr = Math.min(state.gl.getPixelRatio(), 1.5)
      const bh = blackHoleScreenRef.current
      const holeBottomY = state.size.height - bh.y
      const uni = trailMatRef.current.uniforms
      uni.uHeadU.value = headU
      uni.uTrailSpan.value = Math.max(0.01, spanU)
      uni.uIgnitionBoost.value = Math.min(1, liveThrottle * 1.15)
      const releaseFade = (1 - smoothstep(0.45, 0.52, dep) * 0.35) * (1 - smoothstep(0.62, 0.72, dep))
      uni.uOpacity.value = smoothstep(DEPARTURE_ENTRY_START, 0.18, dep) * releaseFade
      uni.uResolution.value.set(state.size.width, state.size.height)
      uni.uPixelRatio.value = pr
      uni.uHoleScreen.value.set(bh.x, holeBottomY, bh.radiusPx)
      uni.uHoleOccActive.value = bh.visible ? 1.0 : 0.0
    }
  })

  return (
    <group name="departure-system">
      {/* Tapered, shadow-occluded luminous light ribbon (~6px -> 0px) */}
      <mesh
        ref={trailMeshRef}
        geometry={trailGeometry}
        frustumCulled={false}
        renderOrder={7}
        visible={false}
      >
        <shaderMaterial
          ref={trailMatRef}
          vertexShader={trailVertexShader}
          fragmentShader={trailFragmentShader}
          uniforms={trailUniforms}
          transparent
          depthWrite={false}
          depthTest
          blending={THREE.AdditiveBlending}
          side={THREE.DoubleSide}
          toneMapped={false}
        />
      </mesh>

      <mesh
        ref={galaxyMeshRef}
        position={HOME_GALAXY_POS}
        frustumCulled={false}
        renderOrder={1}
        visible={false}
      >
        <planeGeometry args={[15, 15]} />
        <shaderMaterial
          ref={galaxyMatRef}
          vertexShader={galaxySmudgeVertexShader}
          fragmentShader={galaxySmudgeFragmentShader}
          uniforms={galaxyUniforms}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </mesh>

      <mesh
        ref={shaftMeshRef}
        frustumCulled={false}
        renderOrder={9}
        visible={false}
      >
        <planeGeometry args={[28, 28]} />
        <shaderMaterial
          ref={shaftMatRef}
          vertexShader={galaxySmudgeVertexShader}
          fragmentShader={lightShaftFragmentShader}
          uniforms={shaftUniforms}
          transparent
          depthWrite={false}
          depthTest={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </mesh>

      <mesh ref={pinpointMeshRef} frustumCulled={false} renderOrder={8} visible={false}>
        <planeGeometry args={[1, 1]} />
        <shaderMaterial
          ref={pinpointMatRef}
          vertexShader={galaxySmudgeVertexShader}
          fragmentShader={pinpointFragmentShader}
          uniforms={pinpointUniforms}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </mesh>
      <line ref={vanishTrailMeshRef} geometry={vanishTrailGeo} frustumCulled={false} renderOrder={7} visible={false}>
        <lineBasicMaterial
          ref={vanishTrailMatRef}
          color="#9FD0FF"
          transparent
          opacity={0}
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </line>

      <group ref={probeGroupRef} scale={DEPARTURE_PROBE_SCALE} visible={false}>
        <ProbeJP01
          probeStateRef={probeStateRef}
          dishRef={dishRef}
          scienceBoomRef={scienceBoomRef}
          blackHolePosition={blackHolePos}
        />
      </group>
    </group>
  )
}
