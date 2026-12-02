import { Html } from '@react-three/drei'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import githubActivity from '../../data/githubActivity.json'
import {
  distantGalaxyHoverRef,
  scrollProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'
import { spaceAudio } from '../../utils/spaceAudio'
import { createFlightCurves, PORTFOLIO_STOPS } from './flightPath'

const UP_VECTOR = new THREE.Vector3(0, 1, 0)
const GALAXY_STARS = 4500
const GALAXY_RADIUS = 2.45
const LOCAL_PT_SCRATCH = new THREE.Vector3()

const FEATURED_REPOS = [
  {
    name: 'Merismos',
    language: 'Python',
    description:
      'Experimental PyTorch language-modeling architecture exploring modular token decomposition.',
    url: 'https://github.com/yay1503/Merismos',
  },
  {
    name: 'Hybrid-UMamba-Diffusion',
    language: 'Python',
    description:
      'Hybrid U-Mamba and conditional diffusion architecture for high-fidelity biomedical imaging.',
    url: 'https://github.com/yay1503/Hybrid-UMamba-Diffusion',
  },
  {
    name: 'AST-Plagiarism-Detector',
    language: 'Python',
    description:
      'Structural source-code similarity analyzer built on Abstract Syntax Tree comparisons.',
    url: 'https://github.com/yay1503/AST-Plagiarism-Detector',
  },
  {
    name: 'ResearchGraph',
    language: 'JavaScript',
    description:
      'Interactive citation and concept-linking graph explorer for technical papers.',
    url: 'https://github.com/yay1503/ResearchGraph',
  },
  {
    name: 'PacmanIOI',
    language: 'C++',
    description:
      'Competitive heuristic pathfinding and adversarial search agent inspired by classic Pacman.',
    url: 'https://github.com/yay1503/PacmanIOI',
  },
  {
    name: 'IML_project',
    language: 'Jupyter Notebook',
    description:
      'End-to-end applied machine learning pipeline, feature engineering, and evaluation.',
    url: 'https://github.com/yay1503/IML_project',
  },
]

function buildRepoClusters() {
  const liveRepos = githubActivity.otherRepos ?? []
  const byName = new Map(liveRepos.map((r) => [r.name, r]))

  return FEATURED_REPOS.map((fallback, idx) => {
    const live = byName.get(fallback.name)
    const hasCustomDesc =
      live?.description &&
      live.description !== 'Public repository on GitHub.'

    // Place clusters alternating cleanly along the 2 logarithmic spiral arms
    const armIndex = idx % 2
    const radialStep = Math.floor(idx / 2) // 0, 1, 2
    const r = 0.88 + radialStep * 0.56
    const theta = armIndex * Math.PI + 2.85 * Math.log(1 + r * 3.1)

    return {
      idx,
      name: fallback.name,
      language:
        live?.language && live.language !== 'Code'
          ? live.language
          : fallback.language,
      description: hasCustomDesc ? live.description : fallback.description,
      url: live?.url || fallback.url,
      position: [Math.cos(theta) * r, 0.04, Math.sin(theta) * r],
    }
  })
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

const gasDiscVertexShader = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const gasDiscFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uHovered;
  uniform float uCoreHovered;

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
      p = rot * p * 2.03 + vec2(11.4, -7.8);
      amp *= 0.5;
    }
    return v;
  }

  void main() {
    if (uOpacity <= 0.004) discard;

    vec2 p = (vUv - vec2(0.5)) * 2.0;
    float r = length(p);
    if (r >= 1.0) discard;

    float theta = atan(p.y, p.x);
    float logSpiral = 2.85 * log(1.0 + r * 3.1);

    // 2-arm spiral density + fBm gas turbulence
    float armWave = 0.5 + 0.5 * cos(2.0 * (theta - logSpiral));
    float armMask = pow(armWave, 1.65);

    vec2 noiseUv = p * 3.6 + vec2(uTime * 0.015, -uTime * 0.012);
    float fbmGas = fbm4(noiseUv);
    float fbmFine = fbm4(noiseUv * 2.4 + vec2(4.2, -3.1));

    // Dark cosmic dust lanes carved slightly inside the leading edge of each arm
    float dustPhase = 0.5 + 0.5 * cos(2.0 * (theta - logSpiral + 0.42));
    float dustLane = smoothstep(0.52, 0.92, dustPhase) * smoothstep(0.32, 0.78, fbmFine) * smoothstep(0.12, 0.82, r);
    float dustAttenuation = 1.0 - dustLane * 0.72;

    float coreDecay = mix(15.0, 9.2, uCoreHovered);
    float coreGlow = exp(-r * r * coreDecay);
    float radialFade = exp(-r * r * 4.2) * (1.0 - smoothstep(0.42, 0.94, r));

    vec3 violet = vec3(0.486, 0.227, 0.929);       // #7c3aed
    vec3 electricBlue = vec3(0.220, 0.741, 0.973); // #38bdf8
    vec3 warmCore = vec3(1.15, 0.96, 0.84) * (1.0 + uCoreHovered * 0.45);

    vec3 armColor = mix(violet, electricBlue, smoothstep(0.25, 0.78, fbmGas) * (1.0 - r * 0.45));
    vec3 col = mix(armColor, warmCore, coreGlow * 0.88);

    float gasDensity = (coreGlow * (0.95 + uCoreHovered * 0.65) + armMask * fbmGas * 0.72 + fbmGas * 0.14) * radialFade * dustAttenuation;
    float alpha = clamp(gasDensity * (0.48 + uHovered * 0.16 + uCoreHovered * 0.18) * uOpacity, 0.0, 1.0);
    if (alpha <= 0.003) discard;

    gl_FragColor = vec4(col * (1.0 + uHovered * 0.22), alpha);
  }
`

const starFieldVertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uOpacity;
  uniform float uHovered;

  attribute vec3 aColor;
  attribute float aSize;
  attribute float aAlpha;
  attribute float aPhase;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    float depth = max(-mvPosition.z, 1.0);

    float twinkle = 0.86 + 0.14 * sin(uTime * 2.2 + aPhase);
    vColor = aColor * (1.0 + uHovered * 0.18);
    vAlpha = aAlpha * twinkle * uOpacity;

    gl_PointSize = clamp((aSize * 44.0 * uPixelRatio) / depth, 1.2, 6.5 * uPixelRatio);
    gl_Position = projectionMatrix * mvPosition;
  }
`

const starFieldFragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    if (vAlpha <= 0.004) discard;

    vec2 dxy = gl_PointCoord - vec2(0.5);
    float d2 = dot(dxy, dxy);
    if (d2 > 0.25) discard;

    float falloff = exp(-d2 * 26.0);
    gl_FragColor = vec4(vColor, clamp(falloff * vAlpha, 0.0, 1.0));
  }
`

const clusterBeaconVertexShader = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const clusterBeaconFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uHovered;
  uniform float uPhase;

  varying vec2 vUv;

  void main() {
    if (uOpacity <= 0.004) discard;

    vec2 p = (vUv - vec2(0.5)) * 2.0;
    float r = length(p);
    if (r >= 1.0) discard;

    float pulse = 0.92 + 0.08 * sin(uTime * 2.8 + uPhase);
    float core = exp(-r * r * 20.0);
    float spikeH = exp(-abs(p.y) * 22.0) * exp(-abs(p.x) * 3.2);
    float spikeV = exp(-abs(p.x) * 22.0) * exp(-abs(p.y) * 3.2);
    float halo = exp(-r * r * 5.2) * 0.42;

    float shape = (core + halo + (spikeH + spikeV) * (0.45 + uHovered * 0.75)) * pulse;
    float alpha = clamp(shape * (1.0 - smoothstep(0.65, 1.0, r)) * uOpacity, 0.0, 1.0);
    if (alpha <= 0.004) discard;

    vec3 baseCol = mix(vec3(0.22, 0.74, 0.97), vec3(1.55, 1.95, 2.5), core);
    vec3 highlightCol = mix(vec3(0.45, 0.92, 1.65), vec3(2.35, 1.85, 1.15), core);
    vec3 col = mix(baseCol, highlightCol, uHovered);

    gl_FragColor = vec4(col * (1.0 + uHovered * 0.65), alpha);
  }
`

export default function DistantRepoGalaxy() {
  const gl = useThree((state) => state.gl)

  const rootRef = useRef(null)
  const anchorRef = useRef(null)
  const tiltRef = useRef(null)
  const spinRef = useRef(null)
  const gasMatRef = useRef(null)
  const starMatRef = useRef(null)
  const clusterMatRefs = useRef([])
  const clusterGroupRefs = useRef([])
  const coreHaloRef = useRef(null)
  const coreHaloMatRef = useRef(null)
  const closeTimerRef = useRef(null)
  const galaxyHoveredRef = useRef(false)
  const coreHoveredRef = useRef(false)
  const hoveredRepoIdxRef = useRef(null)

  const [labelsVisible, setLabelsVisible] = useState(false)
  const labelsVisibleRef = useRef(false)
  const [coreHovered, setCoreHovered] = useState(false)
  const setHoveredDistantRepo = usePortfolioStore(
    (state) => state.setHoveredDistantRepo,
  )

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

  const baseDistance = useMemo(
    () => stop3CamPos.distanceTo(stop3LookAt),
    [stop3CamPos, stop3LookAt],
  )

  const resources = useMemo(() => {
    const rand = createSeededRandom(20261130)
    const positions = new Float32Array(GALAXY_STARS * 3)
    const colors = new Float32Array(GALAXY_STARS * 3)
    const sizes = new Float32Array(GALAXY_STARS)
    const alphas = new Float32Array(GALAXY_STARS)
    const phases = new Float32Array(GALAXY_STARS)

    const warmCore = new THREE.Color('#fff1d6')
    const hotAccent = new THREE.Color('#ff5e1a')
    const electricBlue = new THREE.Color('#38bdf8')
    const violet = new THREE.Color('#7c3aed')
    const scratch = new THREE.Color()

    for (let i = 0; i < GALAXY_STARS; i++) {
      const isCore = rand() < 0.16
      let r
      let theta

      if (isCore) {
        r = Math.pow(rand(), 1.75) * 0.48
        theta = rand() * Math.PI * 2
      } else {
        const armIndex = i % 2
        const isSpur = rand() < 0.22
        r = 0.22 + Math.pow(rand(), 1.1) * (GALAXY_RADIUS - 0.22)
        const baseTheta =
          armIndex * Math.PI +
          2.85 * Math.log(1 + r * 3.1) +
          (isSpur ? 0.55 : 0)
        const scatter = (rand() + rand() - 1) * (isSpur ? 0.44 : 0.2 + r * 0.14)
        theta = baseTheta + scatter
      }

      const yThickness = (rand() - 0.5) * 0.16 * Math.exp(-r * 0.7)
      positions[i * 3] = Math.cos(theta) * r
      positions[i * 3 + 1] = yThickness
      positions[i * 3 + 2] = Math.sin(theta) * r

      const radialT = Math.min(1, r / GALAXY_RADIUS)
      if (radialT < 0.26) {
        scratch.copy(warmCore).lerp(electricBlue, radialT / 0.26)
        if (rand() < 0.12) scratch.lerp(hotAccent, 0.35)
      } else {
        scratch
          .copy(electricBlue)
          .lerp(violet, Math.min(1, (radialT - 0.26) / 0.74))
      }

      const bright = isCore
        ? 0.95 + rand() * 0.38
        : 0.52 + (1 - radialT) * 0.48 + (rand() > 0.95 ? 0.55 : 0)
      colors[i * 3] = scratch.r * bright
      colors[i * 3 + 1] = scratch.g * bright
      colors[i * 3 + 2] = scratch.b * bright

      sizes[i] = isCore ? 0.75 + rand() * 0.65 : 0.45 + rand() * 0.65
      alphas[i] = isCore
        ? 0.68 + rand() * 0.28
        : (0.36 + rand() * 0.46) * (1 - radialT * 0.45)
      phases[i] = rand() * Math.PI * 2
    }

    const starGeo = new THREE.BufferGeometry()
    starGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
    starGeo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3))
    starGeo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1))
    starGeo.setAttribute('aAlpha', new THREE.BufferAttribute(alphas, 1))
    starGeo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1))
    starGeo.computeBoundingSphere()

    const gasDiscGeo = new THREE.PlaneGeometry(5.6, 5.6)
    const galaxyHitGeo = new THREE.CircleGeometry(2.75, 36)
    const coreHitGeo = new THREE.SphereGeometry(0.46, 16, 16)
    const coreHaloGeo = new THREE.PlaneGeometry(1.1, 1.1)
    const clusterBeaconGeo = new THREE.PlaneGeometry(0.68, 0.68)
    const clusterHitGeo = new THREE.SphereGeometry(0.32, 12, 12)
    const invisibleHitMat = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0,
      depthWrite: false,
      side: THREE.DoubleSide,
    })

    const clusters = buildRepoClusters()
    const clusterUniforms = clusters.map((c) => ({
      uTime: { value: 0 },
      uOpacity: { value: 0 },
      uHovered: { value: 0 },
      uPhase: { value: c.idx * 1.15 },
    }))

    return {
      starGeo,
      gasDiscGeo,
      galaxyHitGeo,
      coreHitGeo,
      coreHaloGeo,
      clusterBeaconGeo,
      clusterHitGeo,
      invisibleHitMat,
      clusters,
      clusterUniforms,
      coreHaloUniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uHovered: { value: 0 },
        uPhase: { value: 0 },
      },
      gasUniforms: {
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uHovered: { value: 0 },
        uCoreHovered: { value: 0 },
      },
      starUniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: Math.min(gl.getPixelRatio(), 1.5) },
        uOpacity: { value: 0 },
        uHovered: { value: 0 },
      },
    }
  }, [gl])

  // Dispose all geometries, materials, and timers on unmount
  useEffect(() => {
    const {
      starGeo,
      gasDiscGeo,
      galaxyHitGeo,
      coreHitGeo,
      coreHaloGeo,
      clusterBeaconGeo,
      clusterHitGeo,
      invisibleHitMat,
    } = resources
    const gasMat = gasMatRef.current
    const starMat = starMatRef.current
    const coreHaloMat = coreHaloMatRef.current
    const clusterMats = [...clusterMatRefs.current]

    return () => {
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current)
      distantGalaxyHoverRef.current.cancelClose = null
      distantGalaxyHoverRef.current.scheduleClose = null
      setHoveredDistantRepo(null)
      document.body.style.cursor = 'auto'
      starGeo.dispose()
      gasDiscGeo.dispose()
      galaxyHitGeo.dispose()
      coreHitGeo.dispose()
      coreHaloGeo.dispose()
      clusterBeaconGeo.dispose()
      clusterHitGeo.dispose()
      invisibleHitMat.dispose()
      gasMat?.dispose()
      starMat?.dispose()
      coreHaloMat?.dispose()
      for (const m of clusterMats) {
        m?.dispose()
      }
    }
  }, [resources, setHoveredDistantRepo])

  useFrame((state, delta) => {
    const dt = Math.min(delta, 0.1)
    const time = state.clock.elapsedTime
    const pr = Math.min(state.gl.getPixelRatio(), 1.5)
    const { act, selectedPlanet } = usePortfolioStore.getState()
    const isMobile = state.size.width < 768

    if (act < 5 || isMobile) {
      if (rootRef.current) rootRef.current.visible = false
      if (labelsVisibleRef.current) {
        labelsVisibleRef.current = false
        setLabelsVisible(false)
      }
      if (coreHoveredRef.current) {
        coreHoveredRef.current = false
        setCoreHovered(false)
      }
      if (hoveredRepoIdxRef.current !== null) {
        hoveredRepoIdxRef.current = null
        setHoveredDistantRepo(null)
      }
      return
    }

    const u = scrollProgressRef.current
    const distFromStop3 = Math.abs(u - PORTFOLIO_STOPS[3].progress)
    const proximityOpacity = 1 - THREE.MathUtils.smoothstep(distFromStop3, 0.08, 0.17)
    const shouldRender = proximityOpacity > 0.005

    if (rootRef.current) {
      rootRef.current.visible = shouldRender
    }

    const nextLabelsVisible = proximityOpacity > 0.15 && selectedPlanet === null
    if (nextLabelsVisible !== labelsVisibleRef.current) {
      labelsVisibleRef.current = nextLabelsVisible
      setLabelsVisible(nextLabelsVisible)
    }

    if (!shouldRender) {
      if (coreHoveredRef.current) {
        coreHoveredRef.current = false
        setCoreHovered(false)
      }
      if (hoveredRepoIdxRef.current !== null) {
        hoveredRepoIdxRef.current = null
        setHoveredDistantRepo(null)
      }
      return
    }

    // Position cleanly in the upper-right sky clear of TopNav and OrbitOfWork
    if (anchorRef.current) {
      const fovRad = THREE.MathUtils.degToRad(state.camera.fov)
      const zOffset = -4.2
      const dist = baseDistance - zOffset
      const halfH = Math.tan(fovRad * 0.5) * dist
      const aspect = state.size.width / Math.max(1, state.size.height)
      const halfW = halfH * aspect
      const posX = Math.min(7.1, halfW * 0.5)
      const posY = Math.min(3.35, halfH * 0.38)
      anchorRef.current.position.set(posX, posY, zOffset)
    }

    // Slow majestic rotation (slows cleanly when hovering so clusters/core stay easy to click)
    const isCoreHovering = coreHoveredRef.current
    const isHovering =
      isCoreHovering ||
      hoveredRepoIdxRef.current !== null ||
      galaxyHoveredRef.current
    if (spinRef.current) {
      spinRef.current.rotation.y += dt * (isHovering ? 0.014 : 0.075)
    }

    const hoverTarget = isHovering ? 1 : 0
    const coreTarget = isCoreHovering ? 1 : 0
    if (gasMatRef.current) {
      gasMatRef.current.uniforms.uTime.value = time
      gasMatRef.current.uniforms.uOpacity.value = proximityOpacity
      gasMatRef.current.uniforms.uHovered.value = THREE.MathUtils.damp(
        gasMatRef.current.uniforms.uHovered.value,
        hoverTarget,
        7,
        dt,
      )
      gasMatRef.current.uniforms.uCoreHovered.value = THREE.MathUtils.damp(
        gasMatRef.current.uniforms.uCoreHovered.value,
        coreTarget,
        8,
        dt,
      )
    }

    if (coreHaloMatRef.current) {
      coreHaloMatRef.current.uniforms.uTime.value = time
      coreHaloMatRef.current.uniforms.uOpacity.value = THREE.MathUtils.damp(
        coreHaloMatRef.current.uniforms.uOpacity.value,
        proximityOpacity * (isCoreHovering ? 0.92 : 0.25),
        8,
        dt,
      )
      coreHaloMatRef.current.uniforms.uHovered.value = THREE.MathUtils.damp(
        coreHaloMatRef.current.uniforms.uHovered.value,
        coreTarget,
        8,
        dt,
      )
    }
    if (coreHaloRef.current) {
      const coreScale = THREE.MathUtils.damp(
        coreHaloRef.current.scale.x,
        isCoreHovering ? 1.28 : 1.0,
        8,
        dt,
      )
      coreHaloRef.current.scale.setScalar(coreScale)
    }

    if (starMatRef.current) {
      starMatRef.current.uniforms.uTime.value = time
      starMatRef.current.uniforms.uPixelRatio.value = pr
      starMatRef.current.uniforms.uOpacity.value = proximityOpacity
      starMatRef.current.uniforms.uHovered.value = THREE.MathUtils.damp(
        starMatRef.current.uniforms.uHovered.value,
        hoverTarget,
        7,
        dt,
      )
    }

    for (let i = 0; i < resources.clusters.length; i++) {
      const mat = clusterMatRefs.current[i]
      const grp = clusterGroupRefs.current[i]
      const activeClusterIdx =
        usePortfolioStore.getState().hoveredDistantRepo?.activeIdx ??
        hoveredRepoIdxRef.current
      const isClusterActive = activeClusterIdx === i ? 1 : 0
      if (mat) {
        mat.uniforms.uTime.value = time
        mat.uniforms.uOpacity.value = proximityOpacity
        mat.uniforms.uHovered.value = THREE.MathUtils.damp(
          mat.uniforms.uHovered.value,
          isClusterActive,
          8,
          dt,
        )
      }
      if (grp) {
        const s = THREE.MathUtils.damp(
          grp.scale.x,
          isClusterActive ? 1.42 : 1.0,
          9,
          dt,
        )
        grp.scale.setScalar(s)
      }
    }
  })

  const cancelCloseTimer = () => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current)
      closeTimerRef.current = null
    }
  }

  const scheduleClose = () => {
    cancelCloseTimer()
    closeTimerRef.current = setTimeout(() => {
      galaxyHoveredRef.current = false
      if (hoveredRepoIdxRef.current !== null) {
        hoveredRepoIdxRef.current = null
        setHoveredDistantRepo(null)
      }
      document.body.style.cursor = 'auto'
    }, 550)
  }

  const handleCoreHover = (event) => {
    const { activeSection, selectedPlanet } = usePortfolioStore.getState()
    if (activeSection !== 'activity' || selectedPlanet !== null) return

    event.stopPropagation()
    cancelCloseTimer()
    if (!coreHoveredRef.current) {
      coreHoveredRef.current = true
      setCoreHovered(true)
      spaceAudio.playChime(720, 0.25)
    }
    if (hoveredRepoIdxRef.current !== null) {
      hoveredRepoIdxRef.current = null
      setHoveredDistantRepo(null)
    }
    document.body.style.cursor = 'pointer'
  }

  const handleCoreOut = (event) => {
    event?.stopPropagation?.()
    if (coreHoveredRef.current) {
      coreHoveredRef.current = false
      setCoreHovered(false)
    }
    document.body.style.cursor = 'auto'
  }

  const handleCoreClick = (event) => {
    const { activeSection, selectedPlanet } = usePortfolioStore.getState()
    if (activeSection !== 'activity' || selectedPlanet !== null) return

    event.stopPropagation()
    spaceAudio.playChime(720, 0.25)
    window.open(
      'https://github.com/yay1503?tab=repositories',
      '_blank',
      'noopener,noreferrer',
    )
  }

  const selectCluster = (idx) => {
    cancelCloseTimer()
    galaxyHoveredRef.current = true
    if (hoveredRepoIdxRef.current !== idx) {
      hoveredRepoIdxRef.current = idx
      const repo = resources.clusters[idx]
      setHoveredDistantRepo({
        activeIdx: idx,
        repo,
        clusters: resources.clusters,
        repoCountLabel: `${Math.max(21, (githubActivity.otherRepos?.length ?? 18) + 3)}+`,
      })
      spaceAudio.playChime(660, 0.3)
    }
  }

  useEffect(() => {
    distantGalaxyHoverRef.current.cancelClose = cancelCloseTimer
    distantGalaxyHoverRef.current.scheduleClose = scheduleClose
  })

  const handleGalaxyPointerMove = (event) => {
    const { activeSection, selectedPlanet } = usePortfolioStore.getState()
    if (activeSection !== 'activity' || selectedPlanet !== null) return

    event.stopPropagation()
    cancelCloseTimer()
    if (!spinRef.current) return

    LOCAL_PT_SCRATCH.copy(event.point)
    spinRef.current.worldToLocal(LOCAL_PT_SCRATCH)

    let bestIdx = 0
    let bestDistSq = Infinity
    for (let i = 0; i < resources.clusters.length; i++) {
      const [cx, , cz] = resources.clusters[i].position
      const dx = cx - LOCAL_PT_SCRATCH.x
      const dz = cz - LOCAL_PT_SCRATCH.z
      const dSq = dx * dx + dz * dz
      if (dSq < bestDistSq) {
        bestDistSq = dSq
        bestIdx = i
      }
    }

    selectCluster(bestIdx)
    document.body.style.cursor = 'pointer'
  }

  const handleClusterHover = (event, idx) => {
    const { activeSection, selectedPlanet } = usePortfolioStore.getState()
    if (activeSection !== 'activity' || selectedPlanet !== null) return

    event.stopPropagation()
    selectCluster(idx)
    document.body.style.cursor = 'pointer'
  }

  const handleClusterClick = (event, repo) => {
    const { activeSection, selectedPlanet } = usePortfolioStore.getState()
    if (activeSection !== 'activity' || selectedPlanet !== null) return

    event.stopPropagation()
    spaceAudio.playChime(660, 0.3)
    window.open(repo.url, '_blank', 'noopener,noreferrer')
  }

  const repoCountLabel = `${Math.max(21, (githubActivity.otherRepos?.length ?? 18) + 3)}+`

  return (
    <group
      ref={rootRef}
      name="distant-repo-galaxy"
      position={stop3LookAt}
      quaternion={rootQuaternion}
      visible={false}
    >
      <group ref={anchorRef} position={[6.9, 3.2, -4.2]}>
        {/* Tilted miniature spiral galaxy */}
        <group ref={tiltRef} rotation={[0.88, -0.18, 0.34]}>
          <group ref={spinRef}>
            {/* Soft procedural fBm gas disc + dark dust lanes */}
            <mesh
              geometry={resources.gasDiscGeo}
              rotation={[-Math.PI / 2, 0, 0]}
              renderOrder={2}
            >
              <shaderMaterial
                ref={gasMatRef}
                uniforms={resources.gasUniforms}
                vertexShader={gasDiscVertexShader}
                fragmentShader={gasDiscFragmentShader}
                transparent
                depthWrite={false}
                blending={THREE.AdditiveBlending}
                side={THREE.DoubleSide}
                toneMapped={false}
              />
            </mesh>

            {/* ~4,500 pinpoint spiral arm & core stars */}
            <points geometry={resources.starGeo} renderOrder={4}>
              <shaderMaterial
                ref={starMatRef}
                uniforms={resources.starUniforms}
                vertexShader={starFieldVertexShader}
                fragmentShader={starFieldFragmentShader}
                transparent
                depthWrite={false}
                blending={THREE.AdditiveBlending}
                toneMapped={false}
              />
            </points>

            {/* Central luminous core glow & interactive spherical core hitbox */}
            <mesh
              ref={coreHaloRef}
              geometry={resources.coreHaloGeo}
              rotation={[-0.88, 0, 0]}
              renderOrder={5}
            >
              <shaderMaterial
                ref={coreHaloMatRef}
                uniforms={resources.coreHaloUniforms}
                vertexShader={clusterBeaconVertexShader}
                fragmentShader={clusterBeaconFragmentShader}
                transparent
                depthWrite={false}
                blending={THREE.AdditiveBlending}
                side={THREE.DoubleSide}
                toneMapped={false}
              />
            </mesh>

            <mesh
              geometry={resources.coreHitGeo}
              material={resources.invisibleHitMat}
              onPointerOver={handleCoreHover}
              onPointerMove={handleCoreHover}
              onPointerOut={handleCoreOut}
              onClick={handleCoreClick}
              renderOrder={8}
            />

            {/* Broad galaxy hit proxy for hovering anywhere on the spiral arms */}
            <mesh
              geometry={resources.galaxyHitGeo}
              material={resources.invisibleHitMat}
              rotation={[-Math.PI / 2, 0, 0]}
              onPointerOver={handleGalaxyPointerMove}
              onPointerMove={handleGalaxyPointerMove}
              onPointerOut={scheduleClose}
              onClick={(e) => {
                const idx = hoveredRepoIdxRef.current ?? 0
                handleClusterClick(e, resources.clusters[idx])
              }}
              renderOrder={1}
            />

            {/* 6 luminous star-cluster beacons for Jay's additional repositories */}
            {resources.clusters.map((cluster, idx) => (
              <group
                key={cluster.name}
                ref={(el) => {
                  clusterGroupRefs.current[idx] = el
                }}
                position={cluster.position}
              >
                <mesh
                  geometry={resources.clusterBeaconGeo}
                  rotation={[-0.88, 0, 0]}
                  renderOrder={6}
                >
                  <shaderMaterial
                    ref={(el) => {
                      clusterMatRefs.current[idx] = el
                    }}
                    uniforms={resources.clusterUniforms[idx]}
                    vertexShader={clusterBeaconVertexShader}
                    fragmentShader={clusterBeaconFragmentShader}
                    transparent
                    depthWrite={false}
                    blending={THREE.AdditiveBlending}
                    side={THREE.DoubleSide}
                    toneMapped={false}
                  />
                </mesh>

                {/* Invisible sphere hit proxy for crisp direct cluster selection */}
                <mesh
                  geometry={resources.clusterHitGeo}
                  material={resources.invisibleHitMat}
                  onPointerOver={(e) => handleClusterHover(e, idx)}
                  onPointerOut={scheduleClose}
                  onClick={(e) => handleClusterClick(e, cluster)}
                  renderOrder={7}
                />
              </group>
            ))}
          </group>
        </group>

        {/* Crisp floating core tooltip when hovering galaxy core */}
        {labelsVisible && coreHovered && (
          <Html
            position={[0, 0.85, 0]}
            center
            zIndexRange={[35, 0]}
            style={{ pointerEvents: 'none' }}
          >
            <div className="pointer-events-none select-none whitespace-nowrap rounded-lg border border-[#38bdf8]/45 bg-[#03050c]/92 px-3 py-1.5 text-[11px] font-medium tracking-[0.04em] text-[#bae6fd] shadow-[0_6px_24px_rgba(3,5,12,0.9)] backdrop-blur-md">
              All Public Repositories ({repoCountLabel}) ↗
            </div>
          </Html>
        )}

        {/* Subtle label anchoring the distant galaxy in the upper-right sky */}
        {labelsVisible && (
          <Html
            position={[0, -2.05, 0]}
            center
            zIndexRange={[15, 0]}
            style={{ pointerEvents: 'auto' }}
          >
            <button
              type="button"
              onMouseEnter={() => {
                if (!coreHoveredRef.current) {
                  selectCluster(hoveredRepoIdxRef.current ?? 0)
                }
              }}
              onMouseLeave={scheduleClose}
              onClick={() => {
                if (coreHoveredRef.current) {
                  handleCoreClick({ stopPropagation: () => {} })
                } else {
                  selectCluster(hoveredRepoIdxRef.current ?? 0)
                }
              }}
              className={`cursor-pointer select-none whitespace-nowrap rounded-full border bg-[#03050c]/75 px-2.5 py-0.5 text-[9.5px] font-medium uppercase tracking-[0.22em] backdrop-blur-md transition-colors ${
                coreHovered
                  ? 'border-[#38bdf8]/60 text-[#bae6fd]'
                  : 'border-slate-200/15 text-slate-300/85 hover:border-[#38bdf8]/50 hover:text-[#38bdf8]'
              }`}
            >
              {coreHovered
                ? 'CLICK CORE FOR ALL PUBLIC REPOS ↗'
                : `More Repos Galaxy · ${resources.clusters.length} Clusters`}
            </button>
          </Html>
        )}
      </group>
    </group>
  )
}
