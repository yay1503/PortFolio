import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import {
  departureProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'
import { getPrefersReducedMotion } from '../../utils/reducedMotion'
import {
  buildDepartureWarpedLut,
  createDepartureCurve,
  DEPARTURE_PHASE4_START,
  DEPARTURE_PHASE5_END,
  DEPARTURE_PHASE5_START,
  sampleDepartureProbePose,
  smoothstep,
} from './departurePath'

const Z_SPAN = 220.0

const SCRATCH_CAM_FWD = new THREE.Vector3()
const SCRATCH_CAM_RIGHT = new THREE.Vector3()
const SCRATCH_CAM_UP = new THREE.Vector3()
const SCRATCH_PROBE_POS = new THREE.Vector3()
const SCRATCH_PROBE_QUAT = new THREE.Quaternion()
const SCRATCH_PROBE_TAN = new THREE.Vector3()
const SCRATCH_VANISH_WORLD = new THREE.Vector3()

function createSeededRandom(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const starStreakVertexShader = /* glsl */ `
  uniform float uSpeed;
  uniform float uTravel;
  uniform vec3 uLayerFade;
  uniform vec3 uCamPos;
  uniform vec3 uCamFwd;
  uniform vec3 uCamRight;
  uniform vec3 uCamUp;
  uniform vec3 uVanishWorld;
  uniform vec3 uProbeDir;
  uniform vec2 uResolution;
  uniform float uPixelRatio;

  attribute vec2 aRadial;
  attribute float aBaseZ;
  attribute float aLayer;
  attribute float aSize;
  attribute float aBrightness;
  attribute float aBrightNorm;
  attribute vec3 aColor;
  attribute float aSeed;

  varying vec2 vQuadUv;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vHeadGlow;

  void main() {
    vec2 aCorner = position.xy;
    float layerFade = aLayer < 0.5
      ? uLayerFade.x
      : (aLayer < 1.5 ? uLayerFade.y : uLayerFade.z);
    if (layerFade <= 0.002) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vAlpha = 0.0;
      return;
    }

    // Sequential brightness thinning without popping: dimmer stars vanish ahead of rare bright stars
    float brightFactor = smoothstep(0.0, 0.45, layerFade) * mix(layerFade, 1.0, aBrightNorm * 0.45);
    if (brightFactor <= 0.003) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vAlpha = 0.0;
      return;
    }

    // Far layer (aLayer=2) nearly static crisp pinpoints; Mid (1) moderate; Near (0) sparse, fast
    float layerSpeed = aLayer < 0.5 ? 1.95 : (aLayer < 1.5 ? 0.55 : 0.06);
    float camProj = dot(uCamPos, uCamFwd);
    float zRel = mod(aBaseZ - uTravel * layerSpeed - camProj, ${Z_SPAN.toFixed(1)}) - ${(Z_SPAN * 0.5).toFixed(1)};

    vec3 worldHead = uCamPos + uCamRight * aRadial.x + uCamUp * aRadial.y + uCamFwd * zRel;
    vec4 viewHead = viewMatrix * vec4(worldHead, 1.0);
    if (viewHead.z > -1.4) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vAlpha = 0.0;
      return;
    }

    vec4 clipHead = projectionMatrix * viewHead;
    vec2 ndcHead = clipHead.xy / max(abs(clipHead.w), 0.0001);

    // Project the probe's true forward vanishing point into NDC
    vec4 viewVanish = viewMatrix * vec4(uVanishWorld, 1.0);
    vec4 clipVanish = projectionMatrix * vec4(viewVanish.xyz, 1.0);
    vec2 ndcVanish = viewVanish.z < -0.5
      ? (clipVanish.xy / max(abs(clipVanish.w), 0.0001))
      : vec2(0.0, 0.0);

    float aspect = uResolution.x / max(uResolution.y, 1.0);
    vec2 radialAspect = (ndcHead - ndcVanish) * vec2(aspect, 1.0);
    float rScreen = length(radialAspect);
    vec2 dirAspect = rScreen > 0.0003 ? (radialAspect / rScreen) : vec2(1.0, 0.0);

    // Radial streak length strictly proportional to r^2 from the vanishing point
    // Far layer (aLayer=2) stays as crisp nearly-static pinpoints; Mid short; Near long & sparse
    float r2 = rScreen * rScreen;
    float streakBase = aLayer < 0.5
      ? r2 * (0.14 + 0.36 * uSpeed) * (0.65 + 0.70 * aSeed)
      : (aLayer < 1.5
          ? r2 * (0.04 + 0.11 * uSpeed) * (0.70 + 0.60 * aSeed)
          : 0.0);
    float maxCap = aLayer < 0.5 ? 0.32 : (aLayer < 1.5 ? 0.10 : 0.0);
    float streakLen = min(streakBase, min(maxCap, rScreen * 0.78));

    // Leading head sits at ndcHead; tail points strictly inward toward ndcVanish
    float minPinNdc = (aSize * 2.2 * uPixelRatio) / max(uResolution.y, 1.0);
    float effLen = max(streakLen, minPinNdc);
    vec2 ndcTail = ndcHead - (dirAspect * effLen) / vec2(aspect, 1.0);

    vec2 perpAspect = vec2(-dirAspect.y, dirAspect.x);
    float halfWidthPx = max(1.65, aSize * (aLayer < 0.5 ? 1.55 : 1.25)) * uPixelRatio;
    float halfWidthNdc = halfWidthPx / max(uResolution.y, 1.0);
    vec2 perpNdc = (perpAspect * halfWidthNdc) / vec2(aspect, 1.0);

    vec2 spineNdc = mix(ndcHead, ndcTail, aCorner.y);
    vec2 finalNdc = spineNdc + perpNdc * aCorner.x;

    // Gentle distance fade + ahead-of-travel pale blue tint (#CFE6FF), zero per-star RGB splitting
    float dist = length(viewHead.xyz);
    float edgeDistFade = 1.0 - smoothstep(82.0, 110.0, abs(zRel));
    float aheadDot = clamp(dot(normalize(worldHead - uCamPos), uProbeDir), 0.0, 1.0);

    vec3 paleBlue = vec3(0.812, 0.902, 1.0); // #CFE6FF
    vec3 starTint = mix(aColor, paleBlue, smoothstep(0.05, 0.85, aheadDot) * (0.35 + 0.65 * uSpeed));

    float layerAlpha = aLayer < 0.5 ? 0.95 : (aLayer < 1.5 ? 0.82 : 0.72);
    float distScale = clamp(82.0 / max(dist, 14.0), 0.48, 1.18);

    vQuadUv = vec2(aCorner.x, aCorner.y);
    vColor = starTint * aBrightness * (1.0 + uSpeed * 0.45);
    vAlpha = brightFactor * edgeDistFade * layerAlpha * distScale;
    vHeadGlow = clamp(streakLen / max(effLen, 0.0001), 0.0, 1.0);

    gl_Position = vec4(finalNdc * clipHead.w, clipHead.z, clipHead.w);
  }
`

const starStreakFragmentShader = /* glsl */ `
  uniform float uSpeed;
  varying vec2 vQuadUv;
  varying vec3 vColor;
  varying float vAlpha;
  varying float vHeadGlow;

  void main() {
    if (vAlpha <= 0.003) discard;

    float along = clamp(vQuadUv.y, 0.0, 1.0);
    // Tapering streak: crisp circular leading head fading smoothly along tail toward vanishing point
    float taperWidth = mix(0.58, 0.14, along);
    float crossNorm = abs(vQuadUv.x) / max(taperWidth, 0.14);
    float crossAlpha = exp(-crossNorm * crossNorm * 5.0);
    float headSpot = exp(-along * along * 28.0) * exp(-vQuadUv.x * vQuadUv.x * 5.0);
    float tailFalloff = pow(max(0.0001, 1.0 - along), mix(1.0, 1.9, vHeadGlow));

    float alpha = (crossAlpha * tailFalloff * 0.78 + headSpot * 0.95) * vAlpha;
    if (alpha <= 0.004) discard;

    vec3 finalCol = mix(vColor, vColor * 1.25 + vec3(0.08), headSpot * 0.45);
    gl_FragColor = vec4(finalCol, clamp(alpha, 0.0, 1.0));
  }
`

const distantGalaxyVertexShader = /* glsl */ `
  uniform float uFade;
  uniform float uTravel;
  uniform float uSpeed;
  uniform vec3 uCamPos;
  uniform vec3 uCamFwd;
  uniform vec3 uCamRight;
  uniform vec3 uCamUp;

  attribute vec2 aRadial;
  attribute float aBaseZ;
  attribute float aScale;
  attribute float aTilt;
  attribute vec3 aColor;

  varying vec2 vUv;
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec2 aCorner = position.xy;
    if (uFade <= 0.002) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vAlpha = 0.0;
      return;
    }

    float camProj = dot(uCamPos, uCamFwd);
    float zRel = mod(aBaseZ - uTravel * 0.08 - camProj, ${Z_SPAN.toFixed(1)}) - ${(Z_SPAN * 0.5).toFixed(1)};
    vec3 worldCenter = uCamPos + uCamRight * aRadial.x + uCamUp * aRadial.y + uCamFwd * zRel;
    if ((viewMatrix * vec4(worldCenter, 1.0)).z > -4.0) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      vAlpha = 0.0;
      return;
    }

    float edgeFade = 1.0 - smoothstep(82.0, 108.0, abs(zRel));
    float c = cos(aTilt);
    float s = sin(aTilt);
    vec2 rotCorner = vec2(aCorner.x * c - aCorner.y * s, (aCorner.x * s + aCorner.y * c) * 0.42);

    vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    vec3 worldPos = worldCenter + (camRight * rotCorner.x + camUp * rotCorner.y) * aScale;

    vUv = aCorner * 0.5 + 0.5;
    vColor = mix(aColor, vec3(0.812, 0.902, 1.0), 0.25 + 0.25 * uSpeed);
    vAlpha = uFade * edgeFade * 0.20;

    gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
  }
`

const distantGalaxyFragmentShader = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    if (vAlpha <= 0.002) discard;
    vec2 p = (vUv - 0.5) * 2.0;
    float r = length(p);
    if (r >= 1.0) discard;

    float core = exp(-r * r * 14.0);
    float disc = exp(-r * r * 4.2) * (1.0 - smoothstep(0.65, 1.0, r));
    float alpha = (core * 0.75 + disc * 0.42) * vAlpha;
    if (alpha <= 0.003) discard;

    vec3 col = mix(vColor, vec3(0.92, 0.96, 1.0), core * 0.55);
    gl_FragColor = vec4(col * 0.8, alpha);
  }
`

export default function DepartureStarfield() {
  const size = useThree((state) => state.size)
  const gl = useThree((state) => state.gl)
  const isMobile = size.width < 768

  const groupRef = useRef(null)
  const starMatRef = useRef(null)
  const galaxyMatRef = useRef(null)

  const departureCurve = useMemo(() => createDepartureCurve(), [])
  const warpedLut = useMemo(() => buildDepartureWarpedLut(512, departureCurve), [departureCurve])

  // Halved star counts: ~10,000 desktop / ~3,500 mobile across 3 distinct depth layers
  const starCounts = useMemo(
    () =>
      isMobile
        ? { near: 420, mid: 980, deep: 2100, galaxies: 10 }
        : { near: 1200, mid: 2800, deep: 6000, galaxies: 24 },
    [isMobile],
  )

  const starInstancedGeo = useMemo(() => {
    const total = starCounts.near + starCounts.mid + starCounts.deep
    const rand = createSeededRandom(733199)

    const quadPositions = new Float32Array([
      -1, 0, 0,
       1, 0, 0,
      -1, 1, 0,
       1, 1, 0,
    ])
    const quadIndices = new Uint16Array([0, 1, 2, 2, 1, 3])

    const radials = new Float32Array(total * 2)
    const baseZs = new Float32Array(total)
    const layers = new Float32Array(total)
    const sizes = new Float32Array(total)
    const brightnesses = new Float32Array(total)
    const brightNorms = new Float32Array(total)
    const colors = new Float32Array(total * 3)
    const seeds = new Float32Array(total)

    const palette = [
      new THREE.Color('#eef4ff'),
      new THREE.Color('#cfe6ff'),
      new THREE.Color('#dceaff'),
      new THREE.Color('#f7f9ff'),
    ]

    for (let i = 0; i < total; i++) {
      const layer =
        i < starCounts.near
          ? 0
          : i < starCounts.near + starCounts.mid
            ? 1
            : 2
      layers[i] = layer

      const rMin = layer === 0 ? 4.0 : layer === 1 ? 10.0 : 20.0
      const rMax = layer === 0 ? 78.0 : layer === 1 ? 128.0 : 185.0
      const r = rMin + Math.pow(rand(), 0.72) * (rMax - rMin)
      const ang = rand() * Math.PI * 2
      radials[i * 2] = Math.cos(ang) * r
      radials[i * 2 + 1] = Math.sin(ang) * r

      baseZs[i] = rand() * Z_SPAN
      sizes[i] = layer === 0 ? 1.0 + rand() * 0.65 : layer === 1 ? 0.78 + rand() * 0.45 : 0.62 + rand() * 0.40

      // Power-law brightness distribution (many dim stars, very few standout bright ones)
      const brightNorm = Math.pow(rand(), 4.2)
      brightNorms[i] = brightNorm
      brightnesses[i] = (0.16 + brightNorm * 1.65) * (layer === 0 ? 1.08 : layer === 1 ? 0.94 : 0.85)
      seeds[i] = rand()

      const col = palette[Math.floor(rand() * palette.length)]
      colors[i * 3] = col.r
      colors[i * 3 + 1] = col.g
      colors[i * 3 + 2] = col.b
    }

    const geo = new THREE.InstancedBufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(quadPositions, 3))
    geo.setIndex(new THREE.BufferAttribute(quadIndices, 1))
    geo.setAttribute('aRadial', new THREE.InstancedBufferAttribute(radials, 2))
    geo.setAttribute('aBaseZ', new THREE.InstancedBufferAttribute(baseZs, 1))
    geo.setAttribute('aLayer', new THREE.InstancedBufferAttribute(layers, 1))
    geo.setAttribute('aSize', new THREE.InstancedBufferAttribute(sizes, 1))
    geo.setAttribute('aBrightness', new THREE.InstancedBufferAttribute(brightnesses, 1))
    geo.setAttribute('aBrightNorm', new THREE.InstancedBufferAttribute(brightNorms, 1))
    geo.setAttribute('aColor', new THREE.InstancedBufferAttribute(colors, 3))
    geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 1))
    geo.instanceCount = total
    return geo
  }, [starCounts])

  const galaxyInstancedGeo = useMemo(() => {
    const count = starCounts.galaxies
    const rand = createSeededRandom(994417)

    const quadPositions = new Float32Array([
      -1, -1, 0,
       1, -1, 0,
      -1,  1, 0,
       1,  1, 0,
    ])
    const quadIndices = new Uint16Array([0, 1, 2, 2, 1, 3])

    const radials = new Float32Array(count * 2)
    const baseZs = new Float32Array(count)
    const scales = new Float32Array(count)
    const tilts = new Float32Array(count)
    const colors = new Float32Array(count * 3)

    const galColors = [
      new THREE.Color('#cfe6ff'),
      new THREE.Color('#e2ecff'),
      new THREE.Color('#b8ccff'),
    ]

    for (let i = 0; i < count; i++) {
      const r = 46.0 + rand() * 125.0
      const ang = rand() * Math.PI * 2
      radials[i * 2] = Math.cos(ang) * r
      radials[i * 2 + 1] = Math.sin(ang) * r
      baseZs[i] = rand() * Z_SPAN
      scales[i] = 0.65 + rand() * 1.15
      tilts[i] = rand() * Math.PI
      const c = galColors[i % galColors.length]
      colors[i * 3] = c.r
      colors[i * 3 + 1] = c.g
      colors[i * 3 + 2] = c.b
    }

    const geo = new THREE.InstancedBufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(quadPositions, 3))
    geo.setIndex(new THREE.BufferAttribute(quadIndices, 1))
    geo.setAttribute('aRadial', new THREE.InstancedBufferAttribute(radials, 2))
    geo.setAttribute('aBaseZ', new THREE.InstancedBufferAttribute(baseZs, 1))
    geo.setAttribute('aScale', new THREE.InstancedBufferAttribute(scales, 1))
    geo.setAttribute('aTilt', new THREE.InstancedBufferAttribute(tilts, 1))
    geo.setAttribute('aColor', new THREE.InstancedBufferAttribute(colors, 3))
    geo.instanceCount = count
    return geo
  }, [starCounts])

  const starUniforms = useMemo(
    () => ({
      uSpeed: { value: 0 },
      uTravel: { value: 0 },
      uLayerFade: { value: new THREE.Vector3(0, 0, 0) },
      uCamPos: { value: new THREE.Vector3() },
      uCamFwd: { value: new THREE.Vector3(0, 0, -1) },
      uCamRight: { value: new THREE.Vector3(1, 0, 0) },
      uCamUp: { value: new THREE.Vector3(0, 1, 0) },
      uVanishWorld: { value: new THREE.Vector3() },
      uProbeDir: { value: new THREE.Vector3(0, 0, -1) },
      uResolution: { value: new THREE.Vector2(1440, 900) },
      uPixelRatio: { value: Math.min(gl.getPixelRatio(), 1.5) },
    }),
    [gl],
  )

  const galaxyUniforms = useMemo(
    () => ({
      uFade: { value: 0 },
      uTravel: { value: 0 },
      uSpeed: { value: 0 },
      uCamPos: { value: new THREE.Vector3() },
      uCamFwd: { value: new THREE.Vector3(0, 0, -1) },
      uCamRight: { value: new THREE.Vector3(1, 0, 0) },
      uCamUp: { value: new THREE.Vector3(0, 1, 0) },
    }),
    [],
  )

  useEffect(() => {
    return () => {
      starInstancedGeo.dispose()
      galaxyInstancedGeo.dispose()
      starMatRef.current?.dispose()
      galaxyMatRef.current?.dispose()
    }
  }, [starInstancedGeo, galaxyInstancedGeo])

  useFrame((state) => {
    const act = usePortfolioStore.getState().act
    const dep = act === 5 ? departureProgressRef.current : 0
    const isRearCam = dep >= DEPARTURE_PHASE5_START && dep < DEPARTURE_PHASE5_END
    const active = act === 5 && !getPrefersReducedMotion() && dep >= DEPARTURE_PHASE4_START - 0.005 && dep <= 0.795

    if (groupRef.current) {
      groupRef.current.visible = active
    }
    if (!active) return

    // Crossfade smoothly during Open Deep Space (0.26 -> 0.36); thin cleanly by depth before Wormhole exit:
    // Near gone by 0.65 | Mid gone by 0.72 | Far + galaxies gone by 0.79
    // Smoothly attenuate radial star streak opacity down to ~18% inside major set-pieces
    // so streaks stay calm around landmarks and ramp back up in open deep-space gaps
    const dampZone = (start, end) =>
      smoothstep(start - 0.015, start + 0.018, dep) * (1.0 - smoothstep(end - 0.018, end + 0.015, dep))
    const landmarkMask = Math.max(
      dampZone(0.22, 0.31), // Solo Supergiant
      dampZone(0.31, 0.42), // Ringed Gas Giant + Moon
      dampZone(0.48, 0.58), // Diagonal Nebula Clouds
      dampZone(0.58, 0.68), // Grand-Design Spiral Galaxy
    )
    const landmarkAtten = isRearCam ? 1.0 : (1.0 - landmarkMask * 0.82)

    const fadeIn = smoothstep(DEPARTURE_PHASE4_START, 0.36, dep)
    const rearCamCalm = isRearCam ? 0.35 : 1.0
    const fadeNear = fadeIn * rearCamCalm * landmarkAtten * (1.0 - smoothstep(0.57, 0.65, dep))
    const fadeMid = fadeIn * rearCamCalm * landmarkAtten * (1.0 - smoothstep(0.64, 0.72, dep))
    const fadeFar = fadeIn * (isRearCam ? 0.55 : landmarkAtten) * (1.0 - smoothstep(0.70, 0.79, dep))

    const speed = isRearCam
      ? 0.0
      : smoothstep(DEPARTURE_PHASE4_START, DEPARTURE_PHASE5_START, dep) * 0.45 +
        smoothstep(DEPARTURE_PHASE5_END, 0.68, dep) * 0.55

    const normT = Math.max(0, (dep - DEPARTURE_PHASE4_START) / (0.79 - DEPARTURE_PHASE4_START))
    const travel = 120.0 * Math.pow(normT, 1.8)
    const pr = Math.min(state.gl.getPixelRatio(), 1.5)

    // Camera-space basis ensures even frustum fill across whole viewport
    SCRATCH_CAM_FWD.set(0, 0, -1).applyQuaternion(state.camera.quaternion).normalize()
    SCRATCH_CAM_RIGHT.set(1, 0, 0).applyQuaternion(state.camera.quaternion).normalize()
    SCRATCH_CAM_UP.set(0, 1, 0).applyQuaternion(state.camera.quaternion).normalize()

    // Compute forward vanishing point directly from camera through probe travel direction so
    // ndcVanish sits visibly inside the viewport ahead of ProbeJP01 (never off-screen parallel rain)
    sampleDepartureProbePose(
      departureCurve,
      warpedLut,
      dep,
      state.clock.elapsedTime,
      SCRATCH_PROBE_POS,
      SCRATCH_PROBE_QUAT,
      SCRATCH_PROBE_TAN,
    )
    SCRATCH_VANISH_WORLD.subVectors(SCRATCH_PROBE_POS, state.camera.position)
    if (SCRATCH_VANISH_WORLD.lengthSq() < 1e-5) {
      SCRATCH_VANISH_WORLD.copy(SCRATCH_CAM_FWD)
    } else {
      SCRATCH_VANISH_WORLD.normalize()
    }
    if (isRearCam) {
      SCRATCH_VANISH_WORLD.copy(SCRATCH_CAM_FWD)
    }
    SCRATCH_PROBE_TAN.copy(SCRATCH_VANISH_WORLD)
    SCRATCH_VANISH_WORLD.multiplyScalar(4000.0).add(state.camera.position)

    if (starMatRef.current) {
      const uni = starMatRef.current.uniforms
      uni.uSpeed.value = speed
      uni.uTravel.value = travel
      uni.uLayerFade.value.set(fadeNear, fadeMid, fadeFar)
      uni.uCamPos.value.copy(state.camera.position)
      uni.uCamFwd.value.copy(SCRATCH_CAM_FWD)
      uni.uCamRight.value.copy(SCRATCH_CAM_RIGHT)
      uni.uCamUp.value.copy(SCRATCH_CAM_UP)
      uni.uVanishWorld.value.copy(SCRATCH_VANISH_WORLD)
      uni.uProbeDir.value.copy(SCRATCH_PROBE_TAN)
      uni.uResolution.value.set(state.size.width, state.size.height)
      uni.uPixelRatio.value = pr
    }

    if (galaxyMatRef.current) {
      const uni = galaxyMatRef.current.uniforms
      uni.uFade.value = fadeFar
      uni.uTravel.value = travel
      uni.uSpeed.value = speed
      uni.uCamPos.value.copy(state.camera.position)
      uni.uCamFwd.value.copy(SCRATCH_CAM_FWD)
      uni.uCamRight.value.copy(SCRATCH_CAM_RIGHT)
      uni.uCamUp.value.copy(SCRATCH_CAM_UP)
    }
  })

  return (
    <group ref={groupRef} name="departure-starfield" visible={false}>
      <mesh
        geometry={galaxyInstancedGeo}
        frustumCulled={false}
        renderOrder={0}
      >
        <shaderMaterial
          ref={galaxyMatRef}
          vertexShader={distantGalaxyVertexShader}
          fragmentShader={distantGalaxyFragmentShader}
          uniforms={galaxyUniforms}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </mesh>

      <mesh
        geometry={starInstancedGeo}
        frustumCulled={false}
        renderOrder={1}
      >
        <shaderMaterial
          ref={starMatRef}
          vertexShader={starStreakVertexShader}
          fragmentShader={starStreakFragmentShader}
          uniforms={starUniforms}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          side={THREE.DoubleSide}
          toneMapped={false}
        />
      </mesh>
    </group>
  )
}
