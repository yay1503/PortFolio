import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import {
  departureLightRigRef,
  departureProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'
import { getPrefersReducedMotion } from '../../utils/reducedMotion'
import { DEPARTURE_PHASES } from '../../utils/departureTimeline'
import { smoothstep } from './departurePath'

const DEEP_FIELD_COUNT = 120

const SCRATCH_FWD = new THREE.Vector3()
const SCRATCH_RIGHT = new THREE.Vector3()
const SCRATCH_UP = new THREE.Vector3()
const SCRATCH_DUMMY = new THREE.Object3D()

function createRng(seed) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

// ---------------------------------------------------------------------------
// Shaders: GPU Star Particles, Core Glow & JWST Deep Field
// ---------------------------------------------------------------------------
const starVertexShader = /* glsl */ `
  attribute float aSize;
  attribute vec3 aColor;
  attribute float aAlpha;

  uniform float uOpacity;
  uniform float uPixelRatio;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    float dist = max(2.0, -mvPos.z);
    gl_PointSize = clamp(aSize * uPixelRatio * (310.0 / dist), 1.15, 16.0);
    gl_Position = projectionMatrix * mvPos;
    vColor = aColor;
    vAlpha = aAlpha * uOpacity;
  }
`

const starFragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    if (vAlpha <= 0.004) discard;
    vec2 d = (gl_PointCoord - 0.5) * 2.0;
    float r2 = dot(d, d);
    if (r2 >= 1.0) discard;
    float core = exp(-r2 * 13.0);
    float halo = exp(-r2 * 3.4) * 0.42;
    gl_FragColor = vec4(vColor * (1.06 + core * 0.88), clamp((core + halo) * vAlpha, 0.0, 1.0));
  }
`

const coreVertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const coreFragmentShader = /* glsl */ `
  uniform float uOpacity;
  uniform vec3 uInnerColor;
  uniform vec3 uOuterColor;
  varying vec2 vUv;

  void main() {
    if (uOpacity <= 0.004) discard;
    vec2 d = (vUv - 0.5) * 2.0;
    float r2 = dot(d, d);
    if (r2 >= 1.0) discard;
    float edgeKill = 1.0 - smoothstep(0.45, 0.98, r2);
    float core = exp(-r2 * 22.0);
    float bulge = exp(-r2 * 5.8) * 0.46;
    vec3 col = mix(uOuterColor, uInnerColor, clamp(core * 1.15, 0.0, 1.0));
    col = mix(col, vec3(1.0, 0.98, 0.94), smoothstep(0.58, 0.98, core));
    float alpha = clamp((core * 0.86 + bulge * 0.44) * edgeKill * uOpacity, 0.0, 0.90);
    if (alpha <= 0.003) discard;
    gl_FragColor = vec4(col * 1.18, alpha);
  }
`

// JWST Intergalactic Deep Field: ~120 crisp miniature tilted spirals & ellipticals
const deepFieldVertexShader = /* glsl */ `
  attribute float aSeed;
  attribute float aType;
  attribute float aTilt;
  attribute float aAngle;
  attribute vec3 aColorA;
  attribute vec3 aColorB;

  varying vec2 vUv;
  varying float vSeed;
  varying float vType;
  varying float vTilt;
  varying float vAngle;
  varying vec3 vColorA;
  varying vec3 vColorB;

  void main() {
    vUv = uv;
    vSeed = aSeed;
    vType = aType;
    vTilt = aTilt;
    vAngle = aAngle;
    vColorA = aColorA;
    vColorB = aColorB;

    vec4 mvPos = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPos;
  }
`

const deepFieldFragmentShader = /* glsl */ `
  uniform float uOpacity;

  varying vec2 vUv;
  varying float vSeed;
  varying float vType;
  varying float vTilt;
  varying float vAngle;
  varying vec3 vColorA;
  varying vec3 vColorB;

  void main() {
    if (uOpacity <= 0.004) discard;
    vec2 raw = (vUv - 0.5) * 2.0;
    float cs = cos(vAngle);
    float sn = sin(vAngle);
    vec2 p = vec2(raw.x * cs - raw.y * sn, raw.x * sn + raw.y * cs);
    p.y /= max(0.24, vTilt);

    float r = length(p);
    if (r >= 0.98) discard;

    float edgeFade = 1.0 - smoothstep(0.62, 0.98, r);
    float core = exp(-r * r * 28.0);
    float intensity = 0.0;
    vec3 col = vColorA;

    if (vType < 0.62) {
      float ang = atan(p.y, p.x);
      float twist = ang * 2.0 - log(max(0.035, r)) * (4.2 + vSeed * 2.2) + vSeed * 6.283;
      float arms = pow(clamp(sin(twist) * 0.5 + 0.5, 0.0, 1.0), 2.8);
      float disc = exp(-r * r * 5.8) * (0.28 + 0.95 * arms);
      intensity = (core * 1.15 + disc * 0.85) * edgeFade;
      col = mix(vColorB, vColorA, clamp(core * 1.3 + (1.0 - r) * 0.3, 0.0, 1.0));
    } else {
      float ellip = exp(-pow(r * 2.4, 1.35));
      intensity = (core * 0.95 + ellip * 0.72) * edgeFade;
      col = mix(vColorB, vColorA, clamp(core * 1.15 + 0.35, 0.0, 1.0));
    }

    float alpha = clamp(intensity * uOpacity * 0.92, 0.0, 0.95);
    if (alpha <= 0.004) discard;
    gl_FragColor = vec4(col * (1.15 + core * 0.85), alpha);
  }
`

// Deterministic logarithmic spiral galaxy with dark inner dust lanes
function buildSpiralGalaxyGeo(count, maxR, armCount, seed, palette) {
  const rng = createRng(seed)
  const positions = new Float32Array(count * 3)
  const colors = new Float32Array(count * 3)
  const sizes = new Float32Array(count)
  const alphas = new Float32Array(count)

  const colCore = new THREE.Color(palette.core)
  const colWarm = new THREE.Color(palette.warm)
  const colRidge = new THREE.Color(palette.ridge)
  const colIce = new THREE.Color(palette.ice)
  const colHalo = new THREE.Color(palette.halo)
  const tmp = new THREE.Color()

  for (let i = 0; i < count; i++) {
    const isBulge = i < count * 0.22
    let x = 0
    let y = 0
    let z = 0
    let alpha = 0.78

    if (isBulge) {
      const u = Math.pow(rng(), 1.9)
      const r = u * maxR * 0.24
      const theta = rng() * Math.PI * 2
      const phi = Math.acos(2 * rng() - 1)
      x = r * Math.sin(phi) * Math.cos(theta)
      y = r * Math.cos(phi) * 0.36
      z = r * Math.sin(phi) * Math.sin(theta)
      tmp.copy(colCore).lerp(colWarm, u * 0.65)
      sizes[i] = 0.65 + Math.pow(rng(), 2.2) * 2.15
      alpha = 0.48 + (1 - u) * 0.52
    } else {
      const arm = i % armCount
      const t = Math.pow(rng(), 0.74)
      const r = maxR * (0.10 + t * 0.90)
      const spin = r * (2.65 / maxR) * 1.48
      const armBase = (arm / armCount) * Math.PI * 2
      const scatter = (rng() + rng() + rng() - 1.5) * (0.28 + t * 0.62)
      const ang = armBase + spin + scatter

      // Carve pronounced dark dust lanes along trailing inner edge of each spiral arm
      const dustBias = scatter < -0.05 && scatter > -0.25 && t < 0.76 ? 0.14 : 1.0
      const thick = (1.1 + (1 - t) * 1.9) * (rng() - 0.5) * (maxR / 26.0)

      x = Math.cos(ang) * r
      y = thick
      z = Math.sin(ang) * r

      const cPick = rng()
      if (t < 0.28) {
        tmp.copy(colCore).lerp(colWarm, t * 1.4)
      } else if (cPick < 0.58) {
        tmp.copy(colRidge).lerp(colIce, rng() * 0.68)
      } else if (cPick < 0.80) {
        tmp.copy(colCore).lerp(colWarm, rng() * 0.5)
      } else {
        tmp.copy(colHalo).lerp(colRidge, rng() * 0.55)
      }
      sizes[i] = 0.46 + Math.pow(rng(), 2.5) * 1.95
      alpha = (0.34 + (1 - t) * 0.50) * dustBias * (0.65 + rng() * 0.35)
    }

    positions[i * 3 + 0] = x
    positions[i * 3 + 1] = y
    positions[i * 3 + 2] = z
    colors[i * 3 + 0] = tmp.r
    colors[i * 3 + 1] = tmp.g
    colors[i * 3 + 2] = tmp.b
    alphas[i] = alpha
  }

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3))
  geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1))
  geo.setAttribute('aAlpha', new THREE.BufferAttribute(alphas, 1))
  return geo
}

export default function DepartureCollidingGalaxies() {
  const size = useThree((state) => state.size)
  const isMobile = size.width < 768

  const rootGroupRef = useRef(null)
  const primaryGroupRef = useRef(null)
  const companionGroupRef = useRef(null)
  const primaryCoreRef = useRef(null)
  const companionCoreRef = useRef(null)
  const primaryStarMatRef = useRef(null)
  const companionStarMatRef = useRef(null)
  const primaryCoreMatRef = useRef(null)
  const companionCoreMatRef = useRef(null)
  const deepFieldMeshRef = useRef(null)
  const deepFieldMatRef = useRef(null)

  // Colossal solo grand-design spiral (~15k desktop / ~5k mobile) + separate distant companion (~3.5k / ~1.4k)
  const { primaryGeo, companionGeo } = useMemo(() => {
    const pCount = isMobile ? 5000 : 15000
    const cCount = isMobile ? 1400 : 3500

    const pGeo = buildSpiralGalaxyGeo(pCount, 54.0, 4, 314159, {
      core: '#FFE9B0',
      warm: '#FFB347',
      ridge: '#6DB8FF',
      ice: '#CFE6FF',
      halo: '#5B4B9E',
    })
    const cGeo = buildSpiralGalaxyGeo(cCount, 18.0, 2, 271828, {
      core: '#E6F4FF',
      warm: '#FFE2A8',
      ridge: '#7EC4FF',
      ice: '#FFFFFF',
      halo: '#5B4B9E',
    })
    return { primaryGeo: pGeo, companionGeo: cGeo }
  }, [isMobile])

  // Instanced JWST Deep Field geometry (~120 differently tilted distant spirals & ellipticals)
  const { deepFieldGeo, deepFieldUniforms, deepFieldMeta } = useMemo(() => {
    const rng = createRng(424291)
    const plane = new THREE.PlaneGeometry(1, 1)
    const seeds = new Float32Array(DEEP_FIELD_COUNT)
    const types = new Float32Array(DEEP_FIELD_COUNT)
    const tilts = new Float32Array(DEEP_FIELD_COUNT)
    const angles = new Float32Array(DEEP_FIELD_COUNT)
    const colorsA = new Float32Array(DEEP_FIELD_COUNT * 3)
    const colorsB = new Float32Array(DEEP_FIELD_COUNT * 3)

    const colGold = new THREE.Color('#FFE9B0')
    const colIce = new THREE.Color('#9FD0FF')
    const colAmberRed = new THREE.Color('#D98245')
    const colViolet = new THREE.Color('#7C69C4')
    const tmpA = new THREE.Color()
    const tmpB = new THREE.Color()

    const meta = []
    for (let i = 0; i < DEEP_FIELD_COUNT; i++) {
      seeds[i] = rng()
      types[i] = rng()
      tilts[i] = 0.28 + rng() * 0.72
      angles[i] = rng() * Math.PI * 2

      const cPick = rng()
      if (cPick < 0.42) {
        tmpA.copy(colGold)
        tmpB.copy(colAmberRed)
      } else if (cPick < 0.80) {
        tmpA.copy(colIce)
        tmpB.copy(colViolet)
      } else {
        tmpA.copy(colAmberRed)
        tmpB.copy(colGold)
      }
      colorsA[i * 3 + 0] = tmpA.r
      colorsA[i * 3 + 1] = tmpA.g
      colorsA[i * 3 + 2] = tmpA.b
      colorsB[i * 3 + 0] = tmpB.r
      colorsB[i * 3 + 1] = tmpB.g
      colorsB[i * 3 + 2] = tmpB.b

      meta.push({
        xFrac: (rng() - 0.5) * 2.15,
        yFrac: (rng() - 0.5) * 1.92,
        dist: 145.0 + rng() * 140.0,
        size: 1.8 + Math.pow(rng(), 2.2) * 5.8,
      })
    }

    plane.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 1))
    plane.setAttribute('aType', new THREE.InstancedBufferAttribute(types, 1))
    plane.setAttribute('aTilt', new THREE.InstancedBufferAttribute(tilts, 1))
    plane.setAttribute('aAngle', new THREE.InstancedBufferAttribute(angles, 1))
    plane.setAttribute('aColorA', new THREE.InstancedBufferAttribute(colorsA, 3))
    plane.setAttribute('aColorB', new THREE.InstancedBufferAttribute(colorsB, 3))

    return {
      deepFieldGeo: plane,
      deepFieldUniforms: { uOpacity: { value: 0 } },
      deepFieldMeta: meta,
    }
  }, [])

  const primaryStarUniforms = useMemo(() => ({ uOpacity: { value: 0 }, uPixelRatio: { value: 1 } }), [])
  const companionStarUniforms = useMemo(() => ({ uOpacity: { value: 0 }, uPixelRatio: { value: 1 } }), [])
  const primaryCoreUniforms = useMemo(
    () => ({
      uOpacity: { value: 0 },
      uInnerColor: { value: new THREE.Color('#FFE9B0') },
      uOuterColor: { value: new THREE.Color('#FFB347') },
    }),
    [],
  )
  const companionCoreUniforms = useMemo(
    () => ({
      uOpacity: { value: 0 },
      uInnerColor: { value: new THREE.Color('#E6F4FF') },
      uOuterColor: { value: new THREE.Color('#FFE2A8') },
    }),
    [],
  )

  useEffect(() => {
    const mats = [
      primaryStarMatRef.current,
      companionStarMatRef.current,
      primaryCoreMatRef.current,
      companionCoreMatRef.current,
      deepFieldMatRef.current,
    ]
    return () => {
      primaryGeo.dispose()
      companionGeo.dispose()
      deepFieldGeo.dispose()
      mats.forEach((m) => m?.dispose())
    }
  }, [primaryGeo, companionGeo, deepFieldGeo])

  useFrame((state) => {
    const act = usePortfolioStore.getState().act
    const dep = act === 5 ? departureProgressRef.current : 0
    const reduced = getPrefersReducedMotion()
    const inWindow = act === 5 && !reduced && dep >= 0.57 && dep <= 0.73
    const t = state.clock.elapsedTime

    if (rootGroupRef.current) {
      rootGroupRef.current.visible = inWindow
    }
    if (!inWindow) {
      if (departureLightRigRef.current.activePhase === 'galaxies') {
        departureLightRigRef.current.key.intensity = 0
        departureLightRigRef.current.fill.intensity = 0
        departureLightRigRef.current.activePhase = ''
      }
      return
    }

    SCRATCH_FWD.set(0, 0, -1).applyQuaternion(state.camera.quaternion).normalize()
    SCRATCH_RIGHT.set(1, 0, 0).applyQuaternion(state.camera.quaternion).normalize()
    SCRATCH_UP.set(0, 1, 0).applyQuaternion(state.camera.quaternion).normalize()
    const aspect = state.size.width / Math.max(1, state.size.height)
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(state.camera.fov) * 0.5)
    const pr = Math.min(state.gl.getPixelRatio(), 1.5)

    // 1. Unlinked Massive Grand-Design Spiral + Separate Distant Companion (0.58 -> 0.674, cleared before Wormhole!)
    const galOp =
      smoothstep(DEPARTURE_PHASES.COLLIDING_GALAXIES[0] - 0.008, DEPARTURE_PHASES.COLLIDING_GALAXIES[0] + 0.018, dep) *
      (1.0 - smoothstep(0.642, 0.670, dep))

    const showGalaxies = galOp > 0.004 && dep < 0.674
    if (primaryGroupRef.current) {
      primaryGroupRef.current.visible = showGalaxies
      if (showGalaxies) {
        const pNorm = THREE.MathUtils.clamp((dep - 0.58) / 0.09, 0, 1)
        const dist = THREE.MathUtils.lerp(116.0, 152.0, Math.pow(pNorm, 1.35))
        const halfH = dist * tanHalf
        const halfW = halfH * aspect

        // Massive spiral tilted ~28° beneath ProbeJP01 spanning ~85-110% viewport width
        primaryGroupRef.current.position
          .copy(state.camera.position)
          .addScaledVector(SCRATCH_FWD, dist)
          .addScaledVector(SCRATCH_RIGHT, THREE.MathUtils.lerp(-0.08, -0.18, pNorm) * halfW)
          .addScaledVector(SCRATCH_UP, THREE.MathUtils.lerp(-0.32, -0.62, pNorm) * halfH)
        primaryGroupRef.current.quaternion.copy(state.camera.quaternion)
        primaryGroupRef.current.rotateX(THREE.MathUtils.degToRad(28 + pNorm * 8))
        primaryGroupRef.current.rotateZ(-0.14 + pNorm * 0.08)
        primaryGroupRef.current.rotateY(t * 0.045)
        primaryGroupRef.current.scale.setScalar(THREE.MathUtils.lerp(1.42, 0.92, pNorm))

        if (primaryCoreRef.current) primaryCoreRef.current.quaternion.copy(state.camera.quaternion)
        if (primaryStarMatRef.current) {
          primaryStarMatRef.current.uniforms.uOpacity.value = galOp
          primaryStarMatRef.current.uniforms.uPixelRatio.value = pr
        }
        if (primaryCoreMatRef.current) primaryCoreMatRef.current.uniforms.uOpacity.value = galOp
      }
    }

    if (companionGroupRef.current) {
      companionGroupRef.current.visible = showGalaxies
      if (showGalaxies) {
        const pNorm = THREE.MathUtils.clamp((dep - 0.58) / 0.09, 0, 1)
        const cDist = THREE.MathUtils.lerp(205.0, 238.0, pNorm)
        const cHalfH = cDist * tanHalf
        const cHalfW = cHalfH * aspect

        // Separate distant companion galaxy off in upper-right distance at contrasting ~65° tilt
        companionGroupRef.current.position
          .copy(state.camera.position)
          .addScaledVector(SCRATCH_FWD, cDist)
          .addScaledVector(SCRATCH_RIGHT, THREE.MathUtils.lerp(0.62, 0.72, pNorm) * cHalfW)
          .addScaledVector(SCRATCH_UP, THREE.MathUtils.lerp(0.44, 0.52, pNorm) * cHalfH)
        companionGroupRef.current.quaternion.copy(state.camera.quaternion)
        companionGroupRef.current.rotateX(THREE.MathUtils.degToRad(65))
        companionGroupRef.current.rotateZ(0.48)
        companionGroupRef.current.rotateY(-t * 0.06)
        companionGroupRef.current.scale.setScalar(1.0)

        if (companionCoreRef.current) companionCoreRef.current.quaternion.copy(state.camera.quaternion)
        if (companionStarMatRef.current) {
          companionStarMatRef.current.uniforms.uOpacity.value = galOp * 0.90
          companionStarMatRef.current.uniforms.uPixelRatio.value = pr
        }
        if (companionCoreMatRef.current) companionCoreMatRef.current.uniforms.uOpacity.value = galOp * 0.85
      }
    }

    // Cast warm-gold & blue galactic core light onto ProbeJP01's underside via fixed Act 5 rig
    const rig = departureLightRigRef.current
    if (galOp > 0.001) {
      rig.activePhase = 'galaxies'
      rig.key.x = state.camera.position.x + SCRATCH_FWD.x * 6.0 - SCRATCH_RIGHT.x * 3.5 - SCRATCH_UP.x * 5.0
      rig.key.y = state.camera.position.y + SCRATCH_FWD.y * 6.0 - SCRATCH_RIGHT.y * 3.5 - SCRATCH_UP.y * 5.0
      rig.key.z = state.camera.position.z + SCRATCH_FWD.z * 6.0 - SCRATCH_RIGHT.z * 3.5 - SCRATCH_UP.z * 5.0
      rig.key.color = '#FFD98A'
      rig.key.intensity = galOp * 4.4
      rig.key.distance = 48
      rig.key.decay = 1.2
      rig.fill.x = state.camera.position.x + SCRATCH_FWD.x * 6.5 + SCRATCH_RIGHT.x * 4.2 - SCRATCH_UP.x * 4.2
      rig.fill.y = state.camera.position.y + SCRATCH_FWD.y * 6.5 + SCRATCH_RIGHT.y * 4.2 - SCRATCH_UP.y * 4.2
      rig.fill.z = state.camera.position.z + SCRATCH_FWD.z * 6.5 + SCRATCH_RIGHT.z * 4.2 - SCRATCH_UP.z * 4.2
      rig.fill.color = '#78B8FF'
      rig.fill.intensity = galOp * 3.8
      rig.fill.distance = 48
      rig.fill.decay = 1.2
    } else if (rig.activePhase === 'galaxies') {
      rig.key.intensity = 0
      rig.fill.intensity = 0
      rig.activePhase = ''
    }

    // 2. JWST Intergalactic Deep Field (~120 distant tilted galaxies bridging into Wormhole, 0.625 -> 0.728)
    const dfOp = smoothstep(0.625, 0.655, dep) * (1.0 - smoothstep(0.695, 0.726, dep))
    if (deepFieldMeshRef.current && deepFieldMatRef.current) {
      deepFieldMeshRef.current.visible = dfOp > 0.004
      if (dfOp > 0.004) {
        deepFieldMatRef.current.uniforms.uOpacity.value = dfOp
        for (let i = 0; i < DEEP_FIELD_COUNT; i++) {
          const m = deepFieldMeta[i]
          const hH = m.dist * tanHalf
          const hW = hH * aspect
          SCRATCH_DUMMY.position
            .copy(state.camera.position)
            .addScaledVector(SCRATCH_FWD, m.dist)
            .addScaledVector(SCRATCH_RIGHT, m.xFrac * hW)
            .addScaledVector(SCRATCH_UP, m.yFrac * hH)
          SCRATCH_DUMMY.quaternion.copy(state.camera.quaternion)
          SCRATCH_DUMMY.scale.setScalar(m.size)
          SCRATCH_DUMMY.updateMatrix()
          deepFieldMeshRef.current.setMatrixAt(i, SCRATCH_DUMMY.matrix)
        }
        deepFieldMeshRef.current.instanceMatrix.needsUpdate = true
      }
    }
  })

  return (
    <group ref={rootGroupRef} name="departure-grand-spiral" visible={false}>
      {/* 1. Primary Colossal Grand-Design Spiral Galaxy (zero connecting bridge!) */}
      <group ref={primaryGroupRef} visible={false}>
        <points geometry={primaryGeo} frustumCulled={false} renderOrder={0}>
          <shaderMaterial
            ref={primaryStarMatRef}
            vertexShader={starVertexShader}
            fragmentShader={starFragmentShader}
            uniforms={primaryStarUniforms}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            toneMapped={false}
          />
        </points>
        <mesh ref={primaryCoreRef} renderOrder={0}>
          <planeGeometry args={[52, 52]} />
          <shaderMaterial
            ref={primaryCoreMatRef}
            vertexShader={coreVertexShader}
            fragmentShader={coreFragmentShader}
            uniforms={primaryCoreUniforms}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            toneMapped={false}
          />
        </mesh>
      </group>

      {/* 2. Separate Distant Background Companion Galaxy (upper-right, contrasting ~65° tilt) */}
      <group ref={companionGroupRef} visible={false}>
        <points geometry={companionGeo} frustumCulled={false} renderOrder={-1}>
          <shaderMaterial
            ref={companionStarMatRef}
            vertexShader={starVertexShader}
            fragmentShader={starFragmentShader}
            uniforms={companionStarUniforms}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            toneMapped={false}
          />
        </points>
        <mesh ref={companionCoreRef} renderOrder={-1}>
          <planeGeometry args={[20, 20]} />
          <shaderMaterial
            ref={companionCoreMatRef}
            vertexShader={coreVertexShader}
            fragmentShader={coreFragmentShader}
            uniforms={companionCoreUniforms}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            toneMapped={false}
          />
        </mesh>
      </group>

      {/* 3. JWST Intergalactic Deep Field (~120 instanced miniature tilted spirals & ellipticals) */}
      <instancedMesh
        ref={deepFieldMeshRef}
        geometry={deepFieldGeo}
        args={[null, null, DEEP_FIELD_COUNT]}
        frustumCulled={false}
        renderOrder={-1}
        visible={false}
      >
        <shaderMaterial
          ref={deepFieldMatRef}
          vertexShader={deepFieldVertexShader}
          fragmentShader={deepFieldFragmentShader}
          uniforms={deepFieldUniforms}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </instancedMesh>
    </group>
  )
}
