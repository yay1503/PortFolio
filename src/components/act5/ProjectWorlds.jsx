import { Html } from '@react-three/drei'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { portfolioData } from '../../data/portfolioData'
import {
  scrollProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'
import { spaceAudio } from '../../utils/spaceAudio'
import { createFlightCurves, PORTFOLIO_STOPS } from './flightPath'

const UP_VECTOR = new THREE.Vector3(0, 1, 0)

// Staggered 3D orbital arc facing Stop 2 camera (zero overlap, clear margins)
const DESKTOP_PLANET_SLOTS = [
  { pos: [-7.1, 0.9, 0.55], tilt: [0.18, 0.0, 0.22], radius: 1.02 }, // GPT From Scratch (lava)
  { pos: [-2.45, 2.0, -0.85], tilt: [-0.14, 0.0, 0.16], radius: 1.04 }, // Sentiment-Predictor (ice)
  { pos: [2.55, 1.95, -0.75], tilt: [0.38, 0.0, -0.28], radius: 0.96 }, // GENESIS (ringed)
  { pos: [7.2, 0.85, 0.6], tilt: [0.15, 0.0, -0.18], radius: 1.04 }, // BackendBase (ocean)
  { pos: [-4.35, -2.45, 1.35], tilt: [0.42, 0.0, 0.24], radius: 0.96 }, // CHEIRON (ringed)
  { pos: [4.4, -2.45, 1.3], tilt: [-0.16, 0.0, -0.2], radius: 1.02 }, // My_Notes (ocean)
]

// Clean 2x3 staggered grid for narrow portrait screens (390x844)
const MOBILE_PLANET_SLOTS = [
  { pos: [-1.7, 2.55, 0.2] },
  { pos: [1.7, 2.35, -0.2] },
  { pos: [-1.7, -0.1, 0.2] },
  { pos: [1.7, -0.25, -0.2] },
  { pos: [-1.7, -2.8, 0.2] },
  { pos: [1.7, -2.95, -0.2] },
]

const GLSL_3D_NOISE = /* glsl */ `
  float hash13(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.zyx + 31.32);
    return fract((p.x + p.y) * p.z);
  }

  float noise3(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    vec3 u = f * f * (3.0 - 2.0 * f);
    float n000 = hash13(i + vec3(0.0, 0.0, 0.0));
    float n100 = hash13(i + vec3(1.0, 0.0, 0.0));
    float n010 = hash13(i + vec3(0.0, 1.0, 0.0));
    float n110 = hash13(i + vec3(1.0, 1.0, 0.0));
    float n001 = hash13(i + vec3(0.0, 0.0, 1.0));
    float n101 = hash13(i + vec3(1.0, 0.0, 1.0));
    float n011 = hash13(i + vec3(0.0, 1.0, 1.0));
    float n111 = hash13(i + vec3(1.0, 1.0, 1.0));
    return mix(
      mix(mix(n000, n100, u.x), mix(n010, n110, u.x), u.y),
      mix(mix(n001, n101, u.x), mix(n011, n111, u.x), u.y),
      u.z
    );
  }

  float fbm4(vec3 p) {
    float v = 0.0;
    float amp = 0.5;
    for (int i = 0; i < 4; i++) {
      v += amp * noise3(p);
      p = p * 2.03 + vec3(11.3, -8.7, 6.4);
      amp *= 0.5;
    }
    return v;
  }
`

const planetVertexShader = /* glsl */ `
  varying vec3 vNormalWorld;
  varying vec3 vViewDir;
  varying vec3 vLocalDir;

  void main() {
    vLocalDir = normalize(position);
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vNormalWorld = normalize(mat3(modelMatrix) * normal);
    vViewDir = normalize(cameraPosition - worldPos.xyz);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`

// 1. LAVA SHADER: Dark obsidian crust + pulsing HDR magma veins (#ff5e1a)
const lavaFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uHover;

  varying vec3 vNormalWorld;
  varying vec3 vViewDir;
  varying vec3 vLocalDir;

  ${GLSL_3D_NOISE}

  void main() {
    if (uOpacity <= 0.004) discard;

    vec3 n = normalize(vNormalWorld);
    vec3 v = normalize(vViewDir);
    vec3 p = normalize(vLocalDir);

    vec3 warp = vec3(
      fbm4(p * 2.2 + vec3(1.2, -1.7, 0.5)),
      fbm4(p * 2.2 + vec3(-2.4, 1.3, 2.1)),
      fbm4(p * 2.2 + vec3(0.8, 2.7, -1.9))
    );
    float ridgePrimary = 1.0 - abs(noise3(p * 4.4 + (warp - 0.5) * 1.6) * 2.0 - 1.0);
    float ridgeFine = 1.0 - abs(noise3(p * 9.8 - warp * 1.1) * 2.0 - 1.0);

    float crustTex = fbm4(p * 7.2 + warp * 0.6);
    float mainVein = smoothstep(0.75, 0.94, ridgePrimary);
    float fineVein = smoothstep(0.84, 0.97, ridgeFine) * 0.65;
    float magmaMask = clamp(mainVein + fineVein, 0.0, 1.0);
    float emberGlow = smoothstep(0.56, 0.8, ridgePrimary);

    float pulse = 0.8 + 0.2 * sin(uTime * 1.55 + crustTex * 6.0);
    float ndotl = clamp(dot(n, normalize(vec3(0.6, 0.55, 0.58))), 0.0, 1.0);
    float ndotv = clamp(dot(n, v), 0.0, 1.0);
    float fresnel = pow(max(1.0 - ndotv, 0.0001), 3.4);

    vec3 obsidian = mix(vec3(0.011, 0.01, 0.016), vec3(0.036, 0.032, 0.048), crustTex) * (0.55 + 0.65 * ndotl);
    vec3 crustHeat = vec3(0.28, 0.035, 0.006) * emberGlow;

    // HDR hot orange > 1.3 so magma fissures & core trigger selective bloom
    vec3 magmaOuter = vec3(1.65, 0.28, 0.025);
    vec3 magmaCore = vec3(2.85, 0.95, 0.16);
    vec3 magmaCol = mix(magmaOuter, magmaCore, smoothstep(0.45, 0.95, magmaMask)) * pulse * (1.0 + 0.35 * uHover);

    vec3 rimCol = vec3(1.55, 0.38, 0.06) * fresnel * (0.48 + 0.75 * uHover);
    vec3 col = mix(obsidian + crustHeat, magmaCol, magmaMask) + rimCol;

    gl_FragColor = vec4(col, uOpacity);
  }
`

// 2. ICE SHADER: Crystalline pale-blue/white fractured ice + crisp Fresnel rim
const iceFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uHover;

  varying vec3 vNormalWorld;
  varying vec3 vViewDir;
  varying vec3 vLocalDir;

  ${GLSL_3D_NOISE}

  void main() {
    if (uOpacity <= 0.004) discard;

    vec3 n = normalize(vNormalWorld);
    vec3 v = normalize(vViewDir);
    vec3 p = normalize(vLocalDir);

    vec3 warp = vec3(
      fbm4(p * 2.5 + vec3(2.1, 0.8, -1.4)),
      fbm4(p * 2.5 + vec3(-1.3, 2.4, 0.9)),
      fbm4(p * 2.5 + vec3(0.7, -2.2, 1.8))
    );
    float facets = fbm4(p * 3.8 + (warp - 0.5) * 0.9);
    float fracture = 1.0 - abs(noise3(p * 6.8 + warp * 1.2) * 2.0 - 1.0);
    float frost = noise3(p * 15.5);

    float ridgeMask = smoothstep(0.77, 0.96, fracture);
    vec3 lightDir = normalize(vec3(0.65, 0.58, 0.49));
    float ndotl = smoothstep(-0.18, 0.82, dot(n, lightDir));
    float ndotv = clamp(dot(n, v), 0.0, 1.0);
    float fresnel = pow(max(1.0 - ndotv, 0.0001), 3.1);

    vec3 halfVec = normalize(lightDir + v);
    float spec = pow(max(dot(n, halfVec), 0.0), 36.0) * (0.45 + 0.55 * frost);

    vec3 deepGlacier = vec3(0.025, 0.13, 0.34);
    vec3 paleIce = vec3(0.32, 0.66, 0.94);
    vec3 frostWhite = vec3(0.76, 0.91, 1.0);

    vec3 albedo = mix(deepGlacier, paleIce, smoothstep(0.28, 0.72, facets));
    albedo = mix(albedo, frostWhite, ridgeMask * 0.75 + frost * 0.14);

    vec3 lit = albedo * (0.28 + 0.95 * ndotl);
    lit += vec3(0.75, 0.95, 1.2) * spec * 0.7;

    // Crisp icy HDR Fresnel rim (#bae6fd / #38bdf8)
    float shimmer = 0.94 + 0.06 * sin(uTime * 1.4 + facets * 4.0);
    vec3 rimCol = mix(vec3(0.22, 0.78, 1.32), vec3(0.95, 1.35, 1.65), ridgeMask * 0.4 + uHover * 0.4);
    vec3 col = lit + rimCol * fresnel * (0.85 + 0.95 * uHover) * shimmer;

    gl_FragColor = vec4(col, uOpacity);
  }
`

// 3. RINGED GAS / MINERAL SHADER: Zonal bands & eddies (uVariant 0 = violet-blue, 1 = indigo-amber)
const ringedPlanetFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uHover;
  uniform float uVariant;

  varying vec3 vNormalWorld;
  varying vec3 vViewDir;
  varying vec3 vLocalDir;

  ${GLSL_3D_NOISE}

  void main() {
    if (uOpacity <= 0.004) discard;

    vec3 n = normalize(vNormalWorld);
    vec3 v = normalize(vViewDir);
    vec3 p = normalize(vLocalDir);

    float swirl = fbm4(p * 3.4 + vec3(uTime * 0.018, 0.0, -uTime * 0.012));
    float detail = fbm4(p * 7.8 + vec3(swirl * 1.1));
    float bandCoord = p.y * 7.6 + (swirl - 0.5) * 2.1 + (detail - 0.5) * 0.65;
    float bands = 0.5 + 0.5 * sin(bandCoord * 3.14159);
    float fineBand = 0.5 + 0.5 * cos(bandCoord * 6.8 + swirl * 3.0);

    // Palette 0: Violet-Blue (GENESIS) | Palette 1: Deep Indigo-Amber (CHEIRON)
    vec3 baseA = mix(vec3(0.032, 0.055, 0.22), vec3(0.035, 0.03, 0.16), uVariant);
    vec3 midA = mix(vec3(0.24, 0.14, 0.62), vec3(0.18, 0.11, 0.36), uVariant);
    vec3 highlightA = mix(vec3(0.22, 0.64, 1.02), vec3(0.92, 0.38, 0.08), uVariant);

    vec3 albedo = mix(baseA, midA, bands);
    albedo = mix(albedo, highlightA, smoothstep(0.56, 0.94, fineBand * (0.65 + 0.35 * swirl)));

    vec3 lightDir = normalize(vec3(0.62, 0.52, 0.58));
    float ndotl = smoothstep(-0.22, 0.8, dot(n, lightDir));
    float ndotv = clamp(dot(n, v), 0.0, 1.0);
    float fresnel = pow(max(1.0 - ndotv, 0.0001), 3.3);

    vec3 rimCol = mix(vec3(0.45, 0.58, 1.48), vec3(1.32, 0.56, 0.28), uVariant);
    vec3 col = albedo * (0.24 + 0.95 * ndotl) + rimCol * fresnel * (0.62 + 0.85 * uHover);

    gl_FragColor = vec4(col, uOpacity);
  }
`

const ringVertexShader = /* glsl */ `
  varying vec3 vLocalPos;

  void main() {
    vLocalPos = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const ringFragmentShader = /* glsl */ `
  uniform float uOpacity;
  uniform float uHover;
  uniform float uVariant;

  varying vec3 vLocalPos;

  void main() {
    if (uOpacity <= 0.004) discard;

    float r = length(vLocalPos.xy);
    float normR = clamp((r - 1.38) / (2.26 - 1.38), 0.0, 1.0);

    float edgeFade = smoothstep(0.0, 0.14, normR) * (1.0 - smoothstep(0.82, 1.0, normR));
    float grooves = 0.55 + 0.45 * sin(normR * 38.0 + sin(normR * 11.0) * 1.5);
    float cassiniGap = 1.0 - exp(-pow((normR - 0.58) * 18.0, 2.0)) * 0.82;

    vec3 innerCol = mix(vec3(0.32, 0.68, 1.05), vec3(0.95, 0.46, 0.14), uVariant);
    vec3 outerCol = mix(vec3(0.55, 0.34, 0.98), vec3(0.36, 0.28, 0.78), uVariant);
    vec3 col = mix(innerCol, outerCol, normR) * (0.9 + 0.55 * uHover);

    float alpha = edgeFade * grooves * cassiniGap * (0.48 + 0.26 * uHover) * uOpacity;
    if (alpha <= 0.004) discard;

    gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.85));
  }
`

// 4. OCEAN SHADER: Sapphire oceans, subtle continents, drifting clouds, electric-blue rim
const oceanFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uHover;
  uniform float uVariant;

  varying vec3 vNormalWorld;
  varying vec3 vViewDir;
  varying vec3 vLocalDir;

  ${GLSL_3D_NOISE}

  void main() {
    if (uOpacity <= 0.004) discard;

    vec3 n = normalize(vNormalWorld);
    vec3 v = normalize(vViewDir);
    vec3 p = normalize(vLocalDir);

    vec3 seedShift = vec3(uVariant * 3.7, -uVariant * 2.1, uVariant * 1.4);
    vec3 warp = vec3(
      fbm4(p * 2.1 + seedShift),
      fbm4(p * 2.1 - seedShift + vec3(2.7, -1.4, 0.9)),
      0.0
    );
    float elev = fbm4(p * 2.7 + (warp - 0.5) * 0.9 + seedShift);
    float landMask = smoothstep(0.51, 0.57, elev);

    // Drifting cloud wisps
    float cloudNoise = fbm4(p * 3.8 + vec3(uTime * 0.022, 0.0, -uTime * 0.016) + warp * 0.55);
    float clouds = smoothstep(0.53, 0.8, cloudNoise) * 0.62;

    vec3 deepSapphire = mix(vec3(0.012, 0.055, 0.22), vec3(0.018, 0.085, 0.30), uVariant);
    vec3 shallowBlue = vec3(0.032, 0.22, 0.52);
    vec3 continent = mix(vec3(0.04, 0.09, 0.14), vec3(0.06, 0.14, 0.2), smoothstep(0.55, 0.78, elev));

    vec3 oceanCol = mix(deepSapphire, shallowBlue, smoothstep(0.32, 0.52, elev));
    vec3 surface = mix(oceanCol, continent, landMask);
    surface = mix(surface, vec3(0.72, 0.88, 1.0), clouds);

    vec3 lightDir = normalize(vec3(0.64, 0.54, 0.55));
    float ndotl = smoothstep(-0.2, 0.82, dot(n, lightDir));
    float ndotv = clamp(dot(n, v), 0.0, 1.0);
    float fresnel = pow(max(1.0 - ndotv, 0.0001), 3.4);

    vec3 halfVec = normalize(lightDir + v);
    float spec = pow(max(dot(n, halfVec), 0.0), 42.0) * (1.0 - landMask) * (1.0 - clouds * 0.8);

    vec3 lit = surface * (0.24 + 0.98 * ndotl) + vec3(0.45, 0.82, 1.15) * spec * 0.85;
    vec3 atmoRim = vec3(0.22, 0.76, 1.48) * fresnel * (0.78 + 0.9 * uHover);
    vec3 col = lit + atmoRim;

    gl_FragColor = vec4(col, uOpacity);
  }
`

const FRAGMENT_BY_TYPE = {
  lava: lavaFragmentShader,
  ice: iceFragmentShader,
  ringed: ringedPlanetFragmentShader,
  ocean: oceanFragmentShader,
}

export default function ProjectWorlds() {
  const selectedPlanet = usePortfolioStore((state) => state.selectedPlanet)
  const setSelectedPlanet = usePortfolioStore(
    (state) => state.setSelectedPlanet,
  )
  const pendingPlanetId = usePortfolioStore((state) => state.pendingPlanetId)
  const setPendingPlanetId = usePortfolioStore(
    (state) => state.setPendingPlanetId,
  )

  const rootRef = useRef(null)
  const planetGroupRefs = useRef([])
  const planetSpinRefs = useRef([])
  const planetMatRefs = useRef([])
  const ringMatRefs = useRef([])
  const labelDomRefs = useRef([])

  const proximityOpacityRef = useRef(0)
  const scaleRefs = useRef(portfolioData.projects.map(() => 1))
  const hoverLerpRefs = useRef(portfolioData.projects.map(() => 0))

  const [hoveredIdx, setHoveredIdx] = useState(null)
  const [labelsVisible, setLabelsVisible] = useState(false)
  const hoveredIdxRef = useRef(null)
  const labelsVisibleRef = useRef(false)

  useEffect(() => {
    hoveredIdxRef.current = hoveredIdx
  }, [hoveredIdx])

  // Exact Stop 2 camera target & orientation along the arc-length spline
  const { stop2LookAt, rootQuaternion } = useMemo(() => {
    const { cameraCurve, lookCurve } = createFlightCurves()
    const tStop2 = PORTFOLIO_STOPS[2].progress
    const camPos = cameraCurve.getPointAt(tStop2)
    const lookPos = lookCurve.getPointAt(tStop2)
    const m = new THREE.Matrix4()
    m.lookAt(camPos, lookPos, UP_VECTOR)
    return {
      stop2LookAt: lookPos,
      rootQuaternion: new THREE.Quaternion().setFromRotationMatrix(m),
    }
  }, [])

  // Shared geometries & per-planet procedural shader resources
  const resources = useMemo(() => {
    const sphereGeo = new THREE.SphereGeometry(1, 56, 56)
    const hitGeo = new THREE.SphereGeometry(1.42, 16, 16)
    const ringGeo = new THREE.RingGeometry(1.38, 2.26, 72)
    const hitMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
    })

    let ringedCount = 0
    let oceanCount = 0

    const worlds = portfolioData.projects.map((project, idx) => {
      const slot = DESKTOP_PLANET_SLOTS[idx % DESKTOP_PLANET_SLOTS.length]
      const mobileSlot = MOBILE_PLANET_SLOTS[idx % MOBILE_PLANET_SLOTS.length]

      let variant = 0
      if (project.planetType === 'ringed') {
        variant = ringedCount++
      } else if (project.planetType === 'ocean') {
        variant = oceanCount++
      }

      const fragmentShader =
        FRAGMENT_BY_TYPE[project.planetType] ?? oceanFragmentShader

      const planetUniforms = {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uHover: { value: 0 },
        uVariant: { value: variant },
      }

      const ringUniforms =
        project.planetType === 'ringed'
          ? {
              uOpacity: { value: 0 },
              uHover: { value: 0 },
              uVariant: { value: variant },
            }
          : null

      return {
        project,
        slot,
        mobileSlot,
        fragmentShader,
        planetUniforms,
        ringUniforms,
        spinSpeed: 0.14 + (idx % 3) * 0.035,
      }
    })

    return { sphereGeo, hitGeo, ringGeo, hitMat, worlds }
  }, [])

  // Dispose every geometry and material on unmount
  useEffect(() => {
    const { sphereGeo, hitGeo, ringGeo, hitMat } = resources
    const pMats = [...planetMatRefs.current]
    const rMats = [...ringMatRefs.current]

    return () => {
      document.body.style.cursor = 'auto'
      sphereGeo.dispose()
      hitGeo.dispose()
      ringGeo.dispose()
      hitMat.dispose()
      pMats.forEach((m) => m?.dispose())
      rMats.forEach((m) => m?.dispose())
    }
  }, [resources])

  // Highlight project planet automatically when arriving via Skills -> flyToProject(id)
  useEffect(() => {
    if (!pendingPlanetId || !labelsVisible) return
    const idx = resources.worlds.findIndex(
      (w) => w.project.id === pendingPlanetId,
    )
    if (idx !== -1) {
      setHoveredIdx(idx)
      setPendingPlanetId(null)
    }
  }, [pendingPlanetId, labelsVisible, resources.worlds, setPendingPlanetId])

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.1)
    const time = state.clock.elapsedTime
    const { act, selectedPlanet: openPlanet } = usePortfolioStore.getState()

    if (act < 5) {
      if (rootRef.current) rootRef.current.visible = false
      return
    }

    const u = scrollProgressRef.current
    const distFromStop2 = Math.abs(u - PORTFOLIO_STOPS[2].progress)
    const proximityOpacity = 1 - THREE.MathUtils.smoothstep(distFromStop2, 0.1, 0.22)
    proximityOpacityRef.current = proximityOpacity

    const shouldRender = proximityOpacity > 0.005
    const aspect = state.size.width / Math.max(1, state.size.height)
    const desktopMix = THREE.MathUtils.clamp((aspect - 0.55) / 0.55, 0, 1)

    if (rootRef.current) {
      rootRef.current.visible = shouldRender
    }

    const nextLabelsVisible = proximityOpacity > 0.08 && openPlanet === null
    if (nextLabelsVisible !== labelsVisibleRef.current) {
      labelsVisibleRef.current = nextLabelsVisible
      setLabelsVisible(nextLabelsVisible)
      if (!nextLabelsVisible && hoveredIdxRef.current !== null) {
        document.body.style.cursor = 'auto'
        setHoveredIdx(null)
      }
    }

    if (!shouldRender) return

    const activeHover = hoveredIdxRef.current
    const responsiveRadiusScale = THREE.MathUtils.lerp(0.64, 1.0, desktopMix)

    for (let i = 0; i < resources.worlds.length; i++) {
      const world = resources.worlds[i]
      const isHovered = activeHover === i

      // Smooth hover scale & rim brighten
      const targetScale =
        world.slot.radius * responsiveRadiusScale * (isHovered ? 1.15 : 1.0)
      scaleRefs.current[i] = THREE.MathUtils.damp(
        scaleRefs.current[i],
        targetScale,
        9,
        dt,
      )
      hoverLerpRefs.current[i] = THREE.MathUtils.damp(
        hoverLerpRefs.current[i],
        isHovered ? 1 : 0,
        9,
        dt,
      )

      const group = planetGroupRefs.current[i]
      if (group) {
        const px = THREE.MathUtils.lerp(
          world.mobileSlot.pos[0],
          world.slot.pos[0],
          desktopMix,
        )
        const py = THREE.MathUtils.lerp(
          world.mobileSlot.pos[1],
          world.slot.pos[1],
          desktopMix,
        )
        const pz = THREE.MathUtils.lerp(
          world.mobileSlot.pos[2],
          world.slot.pos[2],
          desktopMix,
        )
        const floatY = Math.sin(time * 0.48 + i * 1.45) * 0.08
        group.position.set(px, py + floatY, pz)
        group.scale.setScalar(scaleRefs.current[i])
      }

      const spinMesh = planetSpinRefs.current[i]
      if (spinMesh) {
        spinMesh.rotation.y += dt * world.spinSpeed
      }

      const pMat = planetMatRefs.current[i]
      if (pMat) {
        pMat.uniforms.uTime.value = time
        pMat.uniforms.uOpacity.value = proximityOpacity
        pMat.uniforms.uHover.value = hoverLerpRefs.current[i]
      }

      const rMat = ringMatRefs.current[i]
      if (rMat) {
        rMat.uniforms.uOpacity.value = proximityOpacity
        rMat.uniforms.uHover.value = hoverLerpRefs.current[i]
      }

      const labelEl = labelDomRefs.current[i]
      if (labelEl) {
        labelEl.style.opacity = String(
          proximityOpacity * (isHovered ? 1 : 0.85),
        )
      }
    }
  })

  const handlePointerOver = (e, idx) => {
    e.stopPropagation()
    if (proximityOpacityRef.current <= 0.25) return
    if (usePortfolioStore.getState().selectedPlanet !== null) return

    if (hoveredIdxRef.current !== idx) {
      document.body.style.cursor = 'pointer'
      spaceAudio.playChime(580, 0.3)
      setHoveredIdx(idx)
    }
  }

  const handlePointerOut = (e, idx) => {
    e.stopPropagation()
    setHoveredIdx((prev) => {
      if (prev === idx) {
        document.body.style.cursor = 'auto'
        return null
      }
      return prev
    })
  }

  const handleClick = (e, projectId) => {
    e.stopPropagation()
    if (proximityOpacityRef.current <= 0.25) return
    if (usePortfolioStore.getState().selectedPlanet !== null) return

    spaceAudio.playChime(528, 0.45)
    setSelectedPlanet(projectId)
  }

  return (
    <group
      ref={rootRef}
      name="project-worlds"
      position={stop2LookAt}
      quaternion={rootQuaternion}
      visible={false}
    >
      {resources.worlds.map((world, idx) => {
        const { project, slot, fragmentShader, planetUniforms, ringUniforms } =
          world
        const isHovered = hoveredIdx === idx

        return (
          <group
            key={project.id}
            ref={(el) => {
              planetGroupRefs.current[idx] = el
            }}
            position={slot.pos}
            scale={slot.radius}
          >
            {/* Tilted axial planet group */}
            <group rotation={slot.tilt}>
              <mesh
                ref={(el) => {
                  planetSpinRefs.current[idx] = el
                }}
                geometry={resources.sphereGeo}
                renderOrder={7}
              >
                <shaderMaterial
                  ref={(el) => {
                    planetMatRefs.current[idx] = el
                  }}
                  uniforms={planetUniforms}
                  vertexShader={planetVertexShader}
                  fragmentShader={fragmentShader}
                  transparent
                  depthWrite
                  toneMapped={false}
                />
              </mesh>

              {/* Translucent procedural ring disc for ringed worlds */}
              {ringUniforms && (
                <mesh
                  geometry={resources.ringGeo}
                  rotation={[-Math.PI / 2 + 0.22, 0.08, 0]}
                  renderOrder={8}
                >
                  <shaderMaterial
                    ref={(el) => {
                      ringMatRefs.current[idx] = el
                    }}
                    uniforms={ringUniforms}
                    vertexShader={ringVertexShader}
                    fragmentShader={ringFragmentShader}
                    transparent
                    depthWrite={false}
                    side={THREE.DoubleSide}
                    toneMapped={false}
                  />
                </mesh>
              )}
            </group>

            {/* Invisible generous pointer hitbox */}
            <mesh
              geometry={resources.hitGeo}
              material={resources.hitMat}
              onPointerOver={(e) => handlePointerOver(e, idx)}
              onPointerOut={(e) => handlePointerOut(e, idx)}
              onClick={(e) => handleClick(e, project.id)}
            />

            {/* Floating planet label: subtle resting name, rich title + tagline on hover */}
            {labelsVisible && selectedPlanet === null && (
              <Html
                position={[0, isHovered ? 1.55 : -1.45, 0]}
                center
                zIndexRange={isHovered ? [45, 0] : [5, 0]}
                style={{ pointerEvents: 'none' }}
              >
                <div
                  ref={(el) => {
                    labelDomRefs.current[idx] = el
                  }}
                  style={{ opacity: 0 }}
                  className="pointer-events-none select-none transition-opacity duration-200"
                >
                  {isHovered ? (
                    <div className="w-max max-w-[260px] -translate-y-2 rounded-xl border border-[#38bdf8]/45 bg-[#03050c]/94 px-3.5 py-2.5 text-center shadow-2xl backdrop-blur-md">
                      <div className="text-xs font-semibold tracking-[0.03em] text-[#f8fafc] sm:text-[13px]">
                        {project.title}
                      </div>
                      <p className="mt-1 text-[11px] leading-snug text-slate-300">
                        {project.tagline}
                      </p>
                    </div>
                  ) : (
                    <div className="whitespace-nowrap rounded-full bg-[#03050c]/60 px-2.5 py-0.5 text-[11px] font-medium tracking-[0.06em] text-slate-200/90 drop-shadow-[0_2px_8px_rgba(3,5,12,0.98)]">
                      {project.title}
                    </div>
                  )}
                </div>
              </Html>
            )}
          </group>
        )
      })}
    </group>
  )
}
