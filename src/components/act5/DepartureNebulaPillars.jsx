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

const SLICES_PER_PILLAR = 3
const PROTOSTAR_COUNT = 60

// 3 towering staggered cosmic dust cliffs rising majestically from below the frame border
const PILLAR_CONFIGS = [
  {
    id: 'left-fg',
    xFracStart: -0.82,
    xFracEnd: -1.16,
    yFrac: -0.28,
    distStart: 68.0,
    distEnd: 28.0,
    width: 48.0,
    height: 98.0,
    lean: 0.18,
    seed: 2.4,
    tintMode: 0.0, // warm amber-gold ionized cloud crest
    lightDir: [0.85, 0.52],
  },
  {
    id: 'right-mg',
    xFracStart: 0.80,
    xFracEnd: 1.14,
    yFrac: -0.26,
    distStart: 88.0,
    distEnd: 38.0,
    width: 52.0,
    height: 104.0,
    lean: -0.16,
    seed: 7.9,
    tintMode: 1.0, // electric cyan-teal ionized cloud crest
    lightDir: [-0.82, 0.56],
  },
  {
    id: 'center-deep',
    xFracStart: -0.22,
    xFracEnd: -0.52,
    yFrac: -0.34,
    distStart: 124.0,
    distEnd: 60.0,
    width: 62.0,
    height: 112.0,
    lean: 0.12,
    seed: 14.3,
    tintMode: 0.45, // dual amber/cyan backlit crest
    lightDir: [0.65, 0.76],
  },
]

// Ultra-subtle wide atmospheric light shafts behind the center pillar crest
const GOD_RAYS = [
  { xFrac: -0.16, yFrac: 0.24, rotZ: -0.46, w: 32.0, h: 126.0, alpha: 0.070, tint: [1.0, 0.78, 0.44] },
  { xFrac: 0.08, yFrac: 0.18, rotZ: -0.56, w: 28.0, h: 118.0, alpha: 0.055, tint: [0.38, 0.84, 1.0] },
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

// Authentic backlit volumetric FBM molecular cloud shader (NO cookie-cutter outline ring!):
// Soft feathered wispy smoke edges dissolve seamlessly into #02030A while dense interior blocks stars
// and UV-lit upper crests catch rich golden-amber & cyan-teal single-scattering glow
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
      p = rot * p * 2.08 + vec2(2.7, 3.9);
      amp *= 0.49;
    }
    return val;
  }

  float evalDensity(vec2 p, vec2 warpOff) {
    float spineX = sin(p.y * 1.55 + uSeed) * 0.14 + uLean * p.y;
    // Broad grounded cliff tapering into wispy, organic dust fingers
    float halfW = mix(0.68, 0.22, smoothstep(-0.92, 0.84, p.y));
    halfW += sin(p.y * 4.2 + uSeed * 1.9) * 0.07;
    float colDist = abs(p.x - spineX) / max(0.10, halfW);

    vec2 q = p * vec2(2.2, 1.9) + vec2(uSeed * 1.37 + uSliceFrac * 0.65, -uSeed * 0.71) + warpOff;
    float billow = fbm5(q + vec2(uTime * 0.004, -uTime * 0.003));
    // Soft organic cloud erosion
    float raw = (1.0 - colDist) * 0.92 + (billow - 0.46) * 1.15;

    // Feather top & side borders gracefully (bottom runs cleanly off-screen)
    float vertEnv = 1.0 - smoothstep(0.42, 0.96, p.y);
    float horizEnv = 1.0 - smoothstep(0.48, 0.96, abs(p.x));
    return max(0.0, raw * vertEnv * horizEnv);
  }

  void main() {
    if (uOpacity <= 0.004) discard;
    vec2 p = (vUv - 0.5) * 2.0;

    vec2 drift = vec2(uTime * 0.0035, -uTime * 0.0025);
    vec2 w1 = vec2(
      fbm5(p * 1.65 + drift + vec2(uSeed, uSliceFrac * 0.9)) - 0.5,
      fbm5(p * 1.65 - drift + vec2(4.2, uSeed)) - 0.5
    );
    vec2 warp = w1 * 0.78;

    float d = evalDensity(p, warp);
    if (d <= 0.01) discard;

    // Directional single-scattering shadow term (light shining from upper crest side ONLY)
    vec2 lDir = normalize(uLightDir);
    float dLit = evalDensity(p + lDir * 0.10, warp);
    float dLitFar = evalDensity(p + lDir * 0.24, warp);
    float directLight = clamp(exp(-dLit * 2.4) * 0.65 + exp(-dLitFar * 1.5) * 0.35, 0.0, 1.0);
    // Bias illumination softly toward the upper ionized crests so base stays moody dark
    float crestBias = smoothstep(-0.35, 0.75, p.y);
    float scatter = directLight * (0.28 + 0.92 * crestBias);

    // Rich smoky cloud core texture (#050711 -> #151028 -> subtle dusky dust brown/indigo)
    float coreTex = fbm5(p * 4.4 + warp * 1.8);
    vec3 colAbyss = vec3(0.016, 0.020, 0.044);   // #050610 dense dust core
    vec3 colDusk  = vec3(0.068, 0.052, 0.125);   // #120E24 indigo molecular fold
    vec3 colUmber = vec3(0.145, 0.088, 0.058);   // dusty amber interior scatter
    vec3 darkDust = mix(colAbyss, colDusk, smoothstep(0.25, 0.78, coreTex));
    darkDust = mix(darkDust, colUmber, (1.0 - uTintMode) * smoothstep(0.42, 0.86, coreTex) * 0.55);

    // Ionized upper-edge gas palette (warm amber-gold & cool cyan-teal — zero white blow-out)
    vec3 colAmber = vec3(0.95, 0.54, 0.16);      // #FFB347
    vec3 colGold  = vec3(1.0, 0.80, 0.48);       // #FFE2A8
    vec3 colTeal  = vec3(0.15, 0.68, 0.62);      // #3DD9C4
    vec3 colCyan  = vec3(0.28, 0.68, 0.95);      // #5CC8FF

    float colorMix = clamp(uTintMode + w1.x * 0.6, 0.0, 1.0);
    vec3 litAmber = mix(colAmber, colGold, clamp(scatter * 0.75 + coreTex * 0.25, 0.0, 1.0));
    vec3 litCyan  = mix(colTeal, colCyan, clamp(scatter * 0.70 + coreTex * 0.30, 0.0, 1.0));
    vec3 glowHue  = mix(litAmber, litCyan, colorMix);

    // Blend seamlessly from dark dense interior -> soft backlit golden/cyan mist (ZERO hard rim ring!)
    float opticalDepth = smoothstep(0.02, 0.68, d);
    float thinMist = (1.0 - smoothstep(0.04, 0.52, d)) * smoothstep(0.01, 0.14, d);
    vec3 col = mix(darkDust, glowHue * 0.92, clamp(scatter * (0.62 + 0.58 * thinMist), 0.0, 0.92));

    // Soft smoky feather transparency (dense interior blocks stars, outer edges fade gently to 0)
    float sliceAlpha = mix(0.68, 0.34, uSliceFrac);
    float alpha = clamp(opticalDepth * sliceAlpha * uOpacity, 0.0, 0.90);
    if (alpha <= 0.004) discard;
    gl_FragColor = vec4(col, alpha);
  }
`

// Ultra-subtle wide diagonal atmospheric god-rays (0.05 -> 0.07 max opacity)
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
          uSliceFrac: { value: sIdx / Math.max(1, SLICES_PER_PILLAR - 1) },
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
        const yNorm = -0.10 + Math.pow(rng(), 0.72) * 0.90
        const spineX = Math.sin(yNorm * 1.55 + cfg.seed) * 0.14 + cfg.lean * yNorm
        const halfW = THREE.MathUtils.lerp(0.56, 0.22, smoothstep(-0.92, 0.84, yNorm))
        const edgeSide = rng() < 0.5 ? -1 : 1
        const xNorm = spineX + edgeSide * halfW * (0.35 + rng() * 0.65)

        positions[i * 3 + 0] = xNorm * cfg.width * 0.5
        positions[i * 3 + 1] = yNorm * cfg.height * 0.5
        positions[i * 3 + 2] = 3.6 + rng() * 1.2

        const pick = rng()
        if (pick < 0.56) tmp.copy(colGold)
        else if (pick < 0.84) tmp.copy(colBlue)
        else tmp.copy(colCyan)
        colors[i * 3 + 0] = tmp.r
        colors[i * 3 + 1] = tmp.g
        colors[i * 3 + 2] = tmp.b

        sizes[i] = 2.0 + Math.pow(rng(), 2.0) * 3.4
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
      const grDist = 136.0
      const grHalfH = grDist * tanHalf
      const grHalfW = grHalfH * aspect
      godRayGroupRef.current.position
        .copy(state.camera.position)
        .addScaledVector(SCRATCH_FWD, grDist)
        .addScaledVector(SCRATCH_RIGHT, -0.14 * grHalfW)
        .addScaledVector(SCRATCH_UP, 0.24 * grHalfH)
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
          {/* Centered volumetric FBM cloud layers fuse seamlessly with ZERO onion-ring slice borders */}
          {Array.from({ length: SLICES_PER_PILLAR }, (_, sIdx) => {
            const frac = sIdx / Math.max(1, SLICES_PER_PILLAR - 1)
            const zOff = (0.5 - frac) * 3.0
            const scaleBoost = 1.0 + frac * 0.08
            return (
              <mesh
                key={`${cfg.id}-slice-${sIdx}`}
                position={[0, 0, zOff]}
                renderOrder={2 + (SLICES_PER_PILLAR - sIdx) * 0.05}
              >
                <planeGeometry args={[cfg.width * scaleBoost, cfg.height * scaleBoost]} />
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
