import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import {
  departureProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'
import { getPrefersReducedMotion } from '../../utils/reducedMotion'
import { DEPARTURE_PHASES } from '../../utils/departureTimeline'
import { smoothstep } from './departurePath'

const SLICES_PER_PILLAR = 8
const PROTOSTAR_COUNT = 60

// 3 towering staggered cosmic dust cliffs framing the Ranger shuttle's glowing canyon
const PILLAR_CONFIGS = [
  {
    id: 'left-fg',
    xFracStart: -0.78,
    xFracEnd: -1.14,
    yFrac: -0.16,
    distStart: 64.0,
    distEnd: 24.0,
    width: 44.0,
    height: 76.0,
    lean: 0.22,
    seed: 2.4,
    tintMode: 0.0, // warm amber-gold dominant rim
    lightDir: [0.85, 0.52],
  },
  {
    id: 'right-mg',
    xFracStart: 0.78,
    xFracEnd: 1.12,
    yFrac: -0.18,
    distStart: 86.0,
    distEnd: 34.0,
    width: 48.0,
    height: 82.0,
    lean: -0.18,
    seed: 7.9,
    tintMode: 1.0, // electric cyan-teal dominant rim
    lightDir: [-0.82, 0.56],
  },
  {
    id: 'center-deep',
    xFracStart: -0.18,
    xFracEnd: -0.46,
    yFrac: -0.10,
    distStart: 122.0,
    distEnd: 56.0,
    width: 58.0,
    height: 92.0,
    lean: 0.14,
    seed: 14.3,
    tintMode: 0.45, // dual amber/cyan crest
    lightDir: [0.65, 0.76],
  },
]

// Soft wide atmospheric light shafts fanning gently behind the tallest pillar crest (zero stick lines)
const GOD_RAYS = [
  { xFrac: -0.16, yFrac: 0.18, rotZ: -0.48, w: 28.0, h: 120.0, alpha: 0.075, tint: [1.0, 0.78, 0.44] },
  { xFrac: 0.04, yFrac: 0.10, rotZ: -0.58, w: 24.0, h: 112.0, alpha: 0.065, tint: [0.38, 0.84, 1.0] },
  { xFrac: 0.22, yFrac: 0.24, rotZ: -0.40, w: 34.0, h: 128.0, alpha: 0.060, tint: [1.0, 0.86, 0.62] },
]

const SCRATCH_FWD = new THREE.Vector3()
const SCRATCH_RIGHT = new THREE.Vector3()
const SCRATCH_UP = new THREE.Vector3()

function createRng(seed) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

const quadVertexShader = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

// Sculpted JWST "Pillars of Creation" Domain-Warped Molecular Cloud Shader (NormalBlending):
// Deep dark charcoal-indigo dust interior blocks stars cleanly; thin LDR/soft-glow rims blaze amber & cyan
const pillarFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uSeed;
  uniform float uLean;
  uniform float uTintMode;
  uniform float uSliceFrac;
  uniform vec2 uLightDir;

  varying vec2 vUv;

  // WebGL2-safe hash (zero sin precision artifacts)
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

  float fbm5(vec2 p) {
    float val = 0.0;
    float amp = 0.50;
    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
    for (int i = 0; i < 5; i++) {
      val += amp * noise2D(p);
      p = rot * p * 2.06 + vec2(2.7, 3.9);
      amp *= 0.49;
    }
    return val;
  }

  float evalDensity(vec2 p, vec2 warpOff) {
    float spineX = sin(p.y * 1.65 + uSeed) * 0.16 + uLean * p.y;
    // Wide tapering base erupting into billowing finger-like nebula crests
    float halfW = mix(0.62, 0.24, smoothstep(-0.90, 0.82, p.y));
    halfW += sin(p.y * 4.4 + uSeed * 1.9) * 0.085 + cos(p.y * 7.8 + uSeed) * 0.04;
    float colDist = abs(p.x - spineX) / max(0.09, halfW);

    vec2 q = p * vec2(2.15, 1.95) + vec2(uSeed * 1.37 + uSliceFrac * 0.35, -uSeed * 0.71) + warpOff;
    float n = fbm5(q + vec2(uTime * 0.005, -uTime * 0.004));
    // Strong billowing erosion sculpts rich cauliflower molecular clouds
    float raw = (1.0 - colDist) + (n - 0.44) * 1.35;

    // Smooth vertical + horizontal feather guarantees zero rectangular plane borders
    float vertEnv = smoothstep(-0.98, -0.50, p.y) * (1.0 - smoothstep(0.48, 0.96, p.y));
    float horizEnv = 1.0 - smoothstep(0.55, 0.96, abs(p.x));
    return raw * vertEnv * horizEnv;
  }

  void main() {
    if (uOpacity <= 0.004) discard;
    vec2 p = (vUv - 0.5) * 2.0;

    // 2-stage organic domain warp for sculpted billowing dust cliffs (zero vertical slice stripes!)
    vec2 drift = vec2(uTime * 0.004, -uTime * 0.003);
    vec2 w1 = vec2(
      fbm5(p * 1.65 + drift + vec2(uSeed, 1.1)) - 0.5,
      fbm5(p * 1.65 - drift + vec2(4.2, uSeed)) - 0.5
    );
    vec2 warp = w1 * 0.88 + vec2(
      fbm5(p * 2.8 + w1 * 1.4 + uSliceFrac * 0.4) - 0.5,
      fbm5(p * 2.8 - w1 * 1.2 + uSeed) - 0.5
    ) * 0.36;

    float d = evalDensity(p, warp);
    if (d <= 0.02) discard;

    // Directional erosion gradient toward UV starlight -> crisp thin ionized rim
    vec2 lDir = normalize(uLightDir);
    float dLit = evalDensity(p + lDir * 0.055, warp);
    float gradLit = clamp((d - dLit) * 3.6, 0.0, 1.0);
    float thinEdge = smoothstep(0.02, 0.11, d) * (1.0 - smoothstep(0.11, 0.30, d));
    float ionizedRim = thinEdge * (0.42 + 1.05 * gradLit);

    // Rich internal dark dust striations (deep obsidian-indigo molecular cloud core)
    float coreMask = smoothstep(0.10, 0.48, d);
    float texDetail = fbm5(p * 4.8 + warp * 1.6 + uSliceFrac * 0.25);
    vec3 colCoreDeep = vec3(0.015, 0.019, 0.042); // #050610 dense dark charcoal-navy
    vec3 colCoreMid  = vec3(0.062, 0.048, 0.115); // #120F24 dusky violet cloud fold
    vec3 colCoreWarm = vec3(0.145, 0.088, 0.055); // faint internal dust warmth
    vec3 darkCore = mix(colCoreDeep, colCoreMid, smoothstep(0.28, 0.78, texDetail));
    darkCore = mix(darkCore, colCoreWarm, (1.0 - uTintMode) * smoothstep(0.58, 0.90, texDetail) * 0.55);

    // Controlled LDR ionized rim palette (never blows out into blinding white walls!)
    vec3 colAmber   = vec3(0.95, 0.56, 0.16);   // #FFB347 rich amber
    vec3 colGoldHot = vec3(1.0, 0.80, 0.46);    // #FFE2A8 soft gold crest
    vec3 colTeal    = vec3(0.16, 0.72, 0.65);   // #3DD9C4 deep teal
    vec3 colCyan    = vec3(0.28, 0.68, 0.94);   // #5CC8FF ionized cyan

    float heightCrest = smoothstep(-0.35, 0.65, p.y);
    float colorMix = clamp(uTintMode + (w1.x * 0.65) - heightCrest * 0.15, 0.0, 1.0);
    vec3 rimAmber = mix(colAmber, colGoldHot, clamp(gradLit * 0.75 + heightCrest * 0.3, 0.0, 1.0));
    vec3 rimCyan  = mix(colTeal, colCyan, clamp(heightCrest * 0.55 + w1.y * 0.6, 0.0, 1.0));
    vec3 rimColor = mix(rimAmber, rimCyan, colorMix);

    // Keep interior strictly dark so stars are occluded; ONLY the thin outer contour glows!
    vec3 col = mix(rimColor * 0.82, darkCore, coreMask) + rimColor * ionizedRim * (0.48 + 0.36 * heightCrest) * (1.0 - coreMask * 0.72);

    // Front slice provides crisp dark silhouette; rear slices gently thicken the base without stripe banding
    float sliceWeight = mix(0.88, 0.24, uSliceFrac);
    float alpha = clamp((smoothstep(0.02, 0.24, d) * sliceWeight + ionizedRim * 0.18) * uOpacity, 0.0, 0.96);
    if (alpha <= 0.004) discard;
    gl_FragColor = vec4(col, alpha);
  }
`

// Ultra-subtle wide diagonal volumetric light shafts (0.06 -> 0.08 max opacity)
const godRayFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uAlpha;
  uniform vec3 uColor;
  varying vec2 vUv;

  void main() {
    if (uOpacity <= 0.004) discard;
    float across = abs(vUv.x - 0.5) * 2.0;
    float latSoft = exp(-across * across * 1.9) * (1.0 - smoothstep(0.55, 1.0, across));
    float along = clamp(vUv.y, 0.0, 1.0);
    float lenFade = smoothstep(0.0, 0.24, along) * pow(max(0.0, 1.0 - along), 1.65);
    float shimmer = 0.86 + 0.14 * sin(vUv.x * 12.0 + uTime * 0.5 + along * 2.4);
    float alpha = latSoft * lenFade * shimmer * uAlpha * uOpacity;
    if (alpha <= 0.002) discard;
    gl_FragColor = vec4(uColor * 1.05, alpha);
  }
`

// Embedded newborn protostars with delicate 4-point diffraction spikes
const protostarVertexShader = /* glsl */ `
  attribute float aSize;
  attribute float aPhase;
  attribute vec3 aColor;

  uniform float uTime;
  uniform float uOpacity;
  uniform float uPixelRatio;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    float dist = max(1.5, -mvPos.z);
    float twinkle = 0.72 + 0.28 * sin(uTime * 3.1 + aPhase * 31.4);
    gl_PointSize = clamp(aSize * uPixelRatio * (215.0 / dist) * (0.85 + twinkle * 0.35), 5.0, 38.0);
    gl_Position = projectionMatrix * mvPos;
    vColor = aColor;
    vAlpha = uOpacity * twinkle;
  }
`

const protostarFragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    if (vAlpha <= 0.004) discard;
    vec2 d = (gl_PointCoord - 0.5) * 2.0;
    float r2 = dot(d, d);
    if (r2 >= 1.0) discard;

    float core = exp(-r2 * 48.0);
    float halo = exp(-r2 * 8.0) * 0.40;
    float spikeH = exp(-abs(d.y) * 28.0) * exp(-abs(d.x) * 3.4) * 0.75;
    float spikeV = exp(-abs(d.x) * 28.0) * exp(-abs(d.y) * 3.4) * 0.75;
    float glow = core + halo + spikeH + spikeV;
    float edgeKill = 1.0 - smoothstep(0.65, 1.0, r2);
    gl_FragColor = vec4(mix(vColor, vec3(1.0), core * 0.85) * 1.45, clamp(glow * edgeKill * vAlpha, 0.0, 1.0));
  }
`

export default function DepartureNebulaPillars() {
  const rootGroupRef = useRef(null)
  const pillarGroupRefs = useRef([])
  const sliceMatRefs = useRef(PILLAR_CONFIGS.map(() => []))
  const godRayGroupRef = useRef(null)
  const godRayMatRefs = useRef([])
  const protostarMatRefs = useRef([])
  const warmLightRef = useRef(null)
  const coolLightRef = useRef(null)

  const sliceUniforms = useMemo(
    () =>
      PILLAR_CONFIGS.map((cfg) =>
        Array.from({ length: SLICES_PER_PILLAR }, (_, sIdx) => ({
          uTime: { value: 0 },
          uOpacity: { value: 0 },
          uSeed: { value: cfg.seed },
          uLean: { value: cfg.lean },
          uTintMode: { value: cfg.tintMode },
          uSliceFrac: { value: sIdx / (SLICES_PER_PILLAR - 1) },
          uLightDir: { value: new THREE.Vector2(cfg.lightDir[0], cfg.lightDir[1]) },
        })),
      ),
    [],
  )

  const godRayUniforms = useMemo(
    () =>
      GOD_RAYS.map((r) => ({
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uAlpha: { value: r.alpha },
        uColor: { value: new THREE.Color(r.tint[0], r.tint[1], r.tint[2]) },
      })),
    [],
  )

  const { protostarGeos, protostarUniforms } = useMemo(() => {
    const perPillar = PROTOSTAR_COUNT / PILLAR_CONFIGS.length
    const colGold = new THREE.Color('#FFF6E4')
    const colBlue = new THREE.Color('#CFE6FF')
    const colCyan = new THREE.Color('#8EE8E0')
    const tmp = new THREE.Color()

    const geos = PILLAR_CONFIGS.map((cfg, pIdx) => {
      const rng = createRng(551100 + pIdx * 997)
      const positions = new Float32Array(perPillar * 3)
      const colors = new Float32Array(perPillar * 3)
      const sizes = new Float32Array(perPillar)
      const phases = new Float32Array(perPillar)

      for (let i = 0; i < perPillar; i++) {
        const yNorm = -0.35 + Math.pow(rng(), 0.72) * 1.12
        const spineX = Math.sin(yNorm * 1.65 + cfg.seed) * 0.16 + cfg.lean * yNorm
        const halfW = THREE.MathUtils.lerp(0.54, 0.20, smoothstep(-0.88, 0.82, yNorm))
        const edgeSide = rng() < 0.5 ? -1 : 1
        const xNorm = spineX + edgeSide * halfW * (0.45 + rng() * 0.55)

        positions[i * 3 + 0] = xNorm * cfg.width * 0.5
        positions[i * 3 + 1] = yNorm * cfg.height * 0.5
        positions[i * 3 + 2] = 3.2 + rng() * 1.6 // cleanly in front of dark core slices

        const pick = rng()
        if (pick < 0.56) tmp.copy(colGold)
        else if (pick < 0.84) tmp.copy(colBlue)
        else tmp.copy(colCyan)
        colors[i * 3 + 0] = tmp.r
        colors[i * 3 + 1] = tmp.g
        colors[i * 3 + 2] = tmp.b

        sizes[i] = 1.9 + Math.pow(rng(), 2.0) * 3.2
        phases[i] = rng()
      }

      const geo = new THREE.BufferGeometry()
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
      geo.setAttribute('aColor', new THREE.BufferAttribute(colors, 3))
      geo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1))
      geo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1))
      return geo
    })

    const uniforms = PILLAR_CONFIGS.map(() => ({
      uTime: { value: 0 },
      uOpacity: { value: 0 },
      uPixelRatio: { value: 1 },
    }))
    return { protostarGeos: geos, protostarUniforms: uniforms }
  }, [])

  // Small deterministic lateral offsets per slice so they blend organically instead of stacking straight
  const sliceOffsets = useMemo(
    () =>
      PILLAR_CONFIGS.map((_, pIdx) => {
        const rng = createRng(882211 + pIdx * 131)
        return Array.from({ length: SLICES_PER_PILLAR }, (__, sIdx) => ({
          x: sIdx === 0 ? 0 : (rng() - 0.5) * 3.2,
          y: sIdx === 0 ? 0 : (rng() - 0.5) * 2.6,
          scale: 1.0 + (sIdx / SLICES_PER_PILLAR) * 0.08,
        }))
      }),
    [],
  )

  useEffect(() => {
    const pSlices = sliceMatRefs.current.map((arr) => arr.slice())
    const grMats = godRayMatRefs.current.slice()
    const psMats = protostarMatRefs.current.slice()
    return () => {
      protostarGeos.forEach((g) => g.dispose())
      pSlices.forEach((arr) => arr.forEach((m) => m?.dispose()))
      grMats.forEach((m) => m?.dispose())
      psMats.forEach((m) => m?.dispose())
    }
  }, [protostarGeos])

  useFrame((state) => {
    const act = usePortfolioStore.getState().act
    const dep = act === 5 ? departureProgressRef.current : 0
    const reduced = getPrefersReducedMotion()
    const inWindow = act === 5 && !reduced && dep >= 0.47 && dep <= 0.60
    const t = state.clock.elapsedTime

    if (rootGroupRef.current) {
      rootGroupRef.current.visible = inWindow
    }
    if (!inWindow) {
      if (warmLightRef.current) warmLightRef.current.intensity = 0
      if (coolLightRef.current) coolLightRef.current.intensity = 0
      return
    }

    const phaseOp =
      smoothstep(DEPARTURE_PHASES.NEBULA_PILLARS[0] - 0.008, DEPARTURE_PHASES.NEBULA_PILLARS[0] + 0.018, dep) *
      (1.0 - smoothstep(DEPARTURE_PHASES.NEBULA_PILLARS[1] - 0.014, DEPARTURE_PHASES.NEBULA_PILLARS[1] + 0.016, dep))

    const pNorm = THREE.MathUtils.clamp(
      (dep - DEPARTURE_PHASES.NEBULA_PILLARS[0]) /
        (DEPARTURE_PHASES.NEBULA_PILLARS[1] - DEPARTURE_PHASES.NEBULA_PILLARS[0]),
      0,
      1,
    )

    SCRATCH_FWD.set(0, 0, -1).applyQuaternion(state.camera.quaternion).normalize()
    SCRATCH_RIGHT.set(1, 0, 0).applyQuaternion(state.camera.quaternion).normalize()
    SCRATCH_UP.set(0, 1, 0).applyQuaternion(state.camera.quaternion).normalize()
    const aspect = state.size.width / Math.max(1, state.size.height)
    const tanHalf = Math.tan(THREE.MathUtils.degToRad(state.camera.fov) * 0.5)
    const pr = Math.min(state.gl.getPixelRatio(), 1.5)

    for (let i = 0; i < PILLAR_CONFIGS.length; i++) {
      const cfg = PILLAR_CONFIGS[i]
      const grp = pillarGroupRefs.current[i]
      const dist = THREE.MathUtils.lerp(cfg.distStart, cfg.distEnd, pNorm)
      const halfH = dist * tanHalf
      const halfW = halfH * aspect
      const xFrac = THREE.MathUtils.lerp(cfg.xFracStart, cfg.xFracEnd, pNorm)

      if (grp) {
        grp.position
          .copy(state.camera.position)
          .addScaledVector(SCRATCH_FWD, dist)
          .addScaledVector(SCRATCH_RIGHT, xFrac * halfW)
          .addScaledVector(SCRATCH_UP, cfg.yFrac * halfH)
        grp.quaternion.copy(state.camera.quaternion)
      }

      const slices = sliceMatRefs.current[i]
      for (let s = 0; s < slices.length; s++) {
        const mat = slices[s]
        if (mat) {
          mat.uniforms.uTime.value = t
          mat.uniforms.uOpacity.value = phaseOp
        }
      }

      const pMat = protostarMatRefs.current[i]
      if (pMat) {
        pMat.uniforms.uTime.value = t
        pMat.uniforms.uOpacity.value = phaseOp
        pMat.uniforms.uPixelRatio.value = pr
      }
    }

    if (godRayGroupRef.current) {
      const grDist = 132.0
      const grHalfH = grDist * tanHalf
      const grHalfW = grHalfH * aspect
      godRayGroupRef.current.position
        .copy(state.camera.position)
        .addScaledVector(SCRATCH_FWD, grDist)
        .addScaledVector(SCRATCH_RIGHT, -0.14 * grHalfW)
        .addScaledVector(SCRATCH_UP, 0.22 * grHalfH)
      godRayGroupRef.current.quaternion.copy(state.camera.quaternion)
      for (let i = 0; i < GOD_RAYS.length; i++) {
        const mat = godRayMatRefs.current[i]
        if (mat) {
          mat.uniforms.uTime.value = t
          mat.uniforms.uOpacity.value = phaseOp
        }
      }
    }

    if (warmLightRef.current && coolLightRef.current) {
      warmLightRef.current.intensity = phaseOp * 3.8
      coolLightRef.current.intensity = phaseOp * 3.6
      warmLightRef.current.position
        .copy(state.camera.position)
        .addScaledVector(SCRATCH_FWD, 6.0)
        .addScaledVector(SCRATCH_RIGHT, -7.5)
        .addScaledVector(SCRATCH_UP, 3.5)
      coolLightRef.current.position
        .copy(state.camera.position)
        .addScaledVector(SCRATCH_FWD, 6.5)
        .addScaledVector(SCRATCH_RIGHT, 7.5)
        .addScaledVector(SCRATCH_UP, -1.5)
    }
  })

  return (
    <group ref={rootGroupRef} name="departure-nebula-pillars" visible={false}>
      <pointLight ref={warmLightRef} color="#FFB347" intensity={0} distance={45} decay={1.2} />
      <pointLight ref={coolLightRef} color="#4DA6FF" intensity={0} distance={45} decay={1.2} />

      {/* Ultra-subtle wide diagonal atmospheric god-rays behind tallest pillar crest */}
      <group ref={godRayGroupRef}>
        {GOD_RAYS.map((ray, idx) => (
          <mesh
            key={`godray-${idx}`}
            position={[ray.xFrac * 90, ray.yFrac * 40, -idx * 2]}
            rotation={[0, 0, ray.rotZ]}
            renderOrder={0}
          >
            <planeGeometry args={[ray.w, ray.h]} />
            <shaderMaterial
              ref={(el) => {
                godRayMatRefs.current[idx] = el
              }}
              vertexShader={quadVertexShader}
              fragmentShader={godRayFragmentShader}
              uniforms={godRayUniforms[idx]}
              transparent
              depthWrite={false}
              blending={THREE.AdditiveBlending}
              side={THREE.DoubleSide}
              toneMapped={false}
            />
          </mesh>
        ))}
      </group>

      {PILLAR_CONFIGS.map((cfg, pIdx) => (
        <group
          key={cfg.id}
          ref={(el) => {
            pillarGroupRefs.current[pIdx] = el
          }}
        >
          {/* Tightly packed organic slices fuse seamlessly into 3D towering dark molecular clouds */}
          {Array.from({ length: SLICES_PER_PILLAR }, (_, sIdx) => {
            const frac = sIdx / (SLICES_PER_PILLAR - 1)
            const zOff = (0.5 - frac) * 4.5
            const off = sliceOffsets[pIdx][sIdx]
            return (
              <mesh
                key={`${cfg.id}-slice-${sIdx}`}
                position={[off.x, off.y, zOff]}
                renderOrder={2 + (SLICES_PER_PILLAR - sIdx) * 0.04}
              >
                <planeGeometry args={[cfg.width * off.scale, cfg.height * off.scale]} />
                <shaderMaterial
                  ref={(el) => {
                    sliceMatRefs.current[pIdx][sIdx] = el
                  }}
                  vertexShader={quadVertexShader}
                  fragmentShader={pillarFragmentShader}
                  uniforms={sliceUniforms[pIdx][sIdx]}
                  transparent
                  depthWrite={false}
                  side={THREE.DoubleSide}
                  toneMapped={false}
                />
              </mesh>
            )
          })}

          {/* 20 embedded newborn protostars per pillar (60 total) rendered crisp over the dark core */}
          <points geometry={protostarGeos[pIdx]} frustumCulled={false} renderOrder={5}>
            <shaderMaterial
              ref={(el) => {
                protostarMatRefs.current[pIdx] = el
              }}
              vertexShader={protostarVertexShader}
              fragmentShader={protostarFragmentShader}
              uniforms={protostarUniforms[pIdx]}
              transparent
              depthWrite={false}
              blending={THREE.AdditiveBlending}
              toneMapped={false}
            />
          </points>
        </group>
      ))}
    </group>
  )
}
