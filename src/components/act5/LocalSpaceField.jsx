import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { STOP_BY_ID } from '../../config/flightStops'
import {
  journeyTimelineRef,
  plungeProgressRef,
  replayReturnActiveRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'
import { createFlightCurves } from './flightPath'

const BASE_CORRIDOR_STARS = 4600
const STOP5_BACKDROP_STARS = 1350
const STOP5_LENS_FIELD_STARS = 220
const LOCAL_STAR_COUNT = BASE_CORRIDOR_STARS + STOP5_BACKDROP_STARS + STOP5_LENS_FIELD_STARS

function createSeededRandom(seed) {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const localStarVertexShader = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uFade;
  uniform float uPlungeProgress;
  uniform vec3 uBlackHolePos;

  attribute vec3 aColor;
  attribute float aSize;
  attribute float aBrightness;
  attribute float aPhase;
  attribute float aTwinkle;

  varying vec3 vColor;
  varying float vBrightness;
  varying float vAlpha;

  void main() {
    vec3 starPos = position;
    float pullT = smoothstep(0.08, 0.35, uPlungeProgress);
    if (pullT > 0.001) {
      vec3 fromHole = starPos - uBlackHolePos;
      float radialDist = length(fromHole);
      float outerMask = smoothstep(8.0, 95.0, radialDist);
      float compress = mix(1.0, 0.62, pullT * outerMask);
      starPos = uBlackHolePos + fromHole * compress;
    }

    vec4 mvPosition = modelViewMatrix * vec4(starPos, 1.0);
    float depth = max(-mvPosition.z, 1.0);

    float twinkle = 1.0 + aTwinkle * sin(uTime * (1.8 + aTwinkle * 1.2) + aPhase);
    // Gentle distance fade so deep Stop 5 backdrop stars stay crisp against #02030A
    float distFade = 1.0 - smoothstep(145.0, 290.0, depth);

    vColor = aColor;
    vBrightness = aBrightness * twinkle * (1.0 + pullT * 0.25);
    vAlpha = uFade * distFade;

    float ptSize = (aSize * 138.0 * uPixelRatio) / depth;
    gl_PointSize = clamp(ptSize, 1.2, 6.5 * uPixelRatio);
    gl_Position = projectionMatrix * mvPosition;
  }
`

const localStarFragmentShader = /* glsl */ `
  varying vec3 vColor;
  varying float vBrightness;
  varying float vAlpha;

  void main() {
    if (vAlpha <= 0.004) discard;

    vec2 centered = gl_PointCoord - vec2(0.5);
    float d = length(centered);
    if (d > 0.5) discard;

    float core = exp(-d * d * 36.0);
    float halo = exp(-d * d * 7.0) * 0.25;
    float alpha = (core + halo) * vAlpha;
    if (alpha < 0.01) discard;

    gl_FragColor = vec4(vColor * vBrightness, clamp(alpha, 0.0, 1.0));
  }
`

const nebulaWispVertexShader = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const nebulaWispFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uFade;
  uniform float uSeed;
  uniform vec3 uColorA;
  uniform vec3 uColorB;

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

  float fbm3(vec2 p) {
    float v = 0.0;
    float amp = 0.5;
    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
    for (int i = 0; i < 3; i++) {
      v += amp * valueNoise(p);
      p = rot * p * 2.05 + vec2(11.3, 19.7);
      amp *= 0.5;
    }
    return v;
  }

  void main() {
    if (uFade <= 0.002) discard;

    vec2 p = vUv - vec2(0.5);
    float r = length(p) * 2.0;
    if (r >= 1.0) discard;

    float radial = exp(-r * r * 4.2) * (1.0 - smoothstep(0.6, 1.0, r));
    vec2 flow = p * 3.1 + vec2(uSeed * 4.7 + uTime * 0.01, -uSeed * 2.9 - uTime * 0.008);
    float n1 = fbm3(flow);
    float n2 = fbm3(flow * 1.9 + vec2(3.4, -2.1));

    float wisp = smoothstep(0.28, 0.85, mix(n1, n2, 0.45));
    // Very faint violet/blue nebula wisps so #03050c depth stays crisp
    float alpha = radial * radial * wisp * 0.085 * uFade;
    if (alpha <= 0.001) discard;

    vec3 col = mix(uColorA, uColorB, n2);
    gl_FragColor = vec4(col * alpha, alpha);
  }
`

const NEBULA_WISPS = [
  { pos: [-46, 18, -58], rot: [0.1, 0.45, 0.3], size: 58, seed: 1.1, a: '#3b82f6', b: '#7c3aed' },
  { pos: [64, -14, -76], rot: [-0.15, -0.5, -0.2], size: 64, seed: 2.4, a: '#7c3aed', b: '#38bdf8' },
  { pos: [-38, -20, -118], rot: [0.2, 0.35, -0.4], size: 68, seed: 3.7, a: '#7c3aed', b: '#3b82f6' },
  { pos: [58, 22, -142], rot: [-0.1, -0.35, 0.25], size: 62, seed: 4.9, a: '#38bdf8', b: '#7c3aed' },
  { pos: [14, 28, -186], rot: [0.25, 0.0, 0.15], size: 78, seed: 6.2, a: '#7c3aed', b: '#3b82f6' },
  { pos: [-26, -8, -172], rot: [0.1, 0.25, -0.3], size: 66, seed: 7.5, a: '#3b82f6', b: '#7c3aed' },
]

export default function LocalSpaceField() {
  const gl = useThree((state) => state.gl)

  const groupRef = useRef(null)
  const starGeoRef = useRef(null)
  const starMatRef = useRef(null)
  const wispGeoRefs = useRef([])
  const wispMatRefs = useRef([])

  const starData = useMemo(() => {
    const rand = createSeededRandom(20261129)
    const { cameraCurve } = createFlightCurves()
    const pathSamples = Array.from({ length: 40 }, (_, idx) =>
      cameraCurve.getPointAt(idx / 39),
    )

    const posArray = new Float32Array(LOCAL_STAR_COUNT * 3)
    const colArray = new Float32Array(LOCAL_STAR_COUNT * 3)
    const sizeArray = new Float32Array(LOCAL_STAR_COUNT)
    const brightArray = new Float32Array(LOCAL_STAR_COUNT)
    const phaseArray = new Float32Array(LOCAL_STAR_COUNT)
    const twinkleArray = new Float32Array(LOCAL_STAR_COUNT)

    const coolWhite = new THREE.Color('#f1f5f9')
    const icyBlue = new THREE.Color('#bae6fd')
    const electricBlue = new THREE.Color('#38bdf8')
    const softViolet = new THREE.Color('#c4b5fd')
    const temp = new THREE.Color()
    const candidate = new THREE.Vector3()
    const pushDir = new THREE.Vector3()

    for (let i = 0; i < LOCAL_STAR_COUNT; i++) {
      if (i < BASE_CORRIDOR_STARS) {
        // Wide 3D box surrounding the 0.0 -> 1.0 flight corridor
        candidate.set(
          -52 + rand() * 170,
          -42 + rand() * 94,
          24 - rand() * 235,
        )
        // Prevent random corridor stars from drifting directly in front of Stop 5's Black Hole
        if (
          candidate.z < -158 &&
          candidate.z > -186 &&
          Math.hypot(candidate.x - 58.0, candidate.y - 7.2) < 9.5
        ) {
          candidate.z = -194 - rand() * 65
        }
      } else if (i < BASE_CORRIDOR_STARS + STOP5_BACKDROP_STARS) {
        // Dense crisp deep-space background starfield behind Stop 5 (Black Hole + Contact UI)
        candidate.set(
          16 + rand() * 92,
          -26 + rand() * 68,
          -196 - rand() * 78,
        )
      } else {
        // Outer pinpoint stars smoothly transitioning outward past the curved Einstein zone (> 2.3R)
        const theta = rand() * Math.PI * 2
        const rad = 6.2 + Math.sqrt(rand()) * 13.5
        candidate.set(
          58.0 + Math.cos(theta) * rad,
          7.2 + Math.sin(theta) * rad,
          -208 - rand() * 58,
        )
      }

      // Keep stars comfortably outside the immediate camera lens corridor
      for (let s = 0; s < pathSamples.length; s++) {
        const sample = pathSamples[s]
        const distSq = candidate.distanceToSquared(sample)
        if (distSq < 16) {
          pushDir.subVectors(candidate, sample)
          if (pushDir.lengthSq() < 0.001) pushDir.set(1, 0.5, 0)
          pushDir.normalize().multiplyScalar(4.2 + rand() * 3.5)
          candidate.copy(sample).add(pushDir)
        }
      }

      posArray[i * 3] = candidate.x
      posArray[i * 3 + 1] = candidate.y
      posArray[i * 3 + 2] = candidate.z

      const colorRoll = rand()
      if (colorRoll < 0.54) {
        temp.copy(coolWhite)
      } else if (colorRoll < 0.8) {
        temp.copy(icyBlue)
      } else if (colorRoll < 0.92) {
        temp.copy(electricBlue)
      } else {
        temp.copy(softViolet)
      }
      colArray[i * 3] = temp.r
      colArray[i * 3 + 1] = temp.g
      colArray[i * 3 + 2] = temp.b

      const tierRoll = rand()
      if (i >= BASE_CORRIDOR_STARS + STOP5_BACKDROP_STARS) {
        sizeArray[i] = 0.55 + rand() * 0.55
        brightArray[i] = 0.85 + rand() * 0.65
      } else if (tierRoll < 0.03) {
        sizeArray[i] = 1.05 + rand() * 0.45
        brightArray[i] = 1.3 + rand() * 0.45
      } else if (tierRoll < 0.14) {
        sizeArray[i] = 0.65 + rand() * 0.3
        brightArray[i] = 0.85 + rand() * 0.35
      } else {
        sizeArray[i] = 0.28 + rand() * 0.28
        brightArray[i] = 0.42 + rand() * 0.42
      }

      phaseArray[i] = rand() * Math.PI * 2
      twinkleArray[i] = rand() < 0.1 ? 0.25 + rand() * 0.3 : 0
    }

    return {
      positions: posArray,
      colors: colArray,
      sizes: sizeArray,
      brightnesses: brightArray,
      phases: phaseArray,
      twinkles: twinkleArray,
    }
  }, [])

  const starUniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uPixelRatio: { value: Math.min(gl.getPixelRatio(), 1.5) },
      uFade: { value: 0 },
      uPlungeProgress: { value: 0 },
      uBlackHolePos: { value: STOP_BY_ID.contact.sectionPos.clone() },
    }),
    [gl],
  )

  const wispUniformsList = useMemo(
    () =>
      NEBULA_WISPS.map((wisp) => ({
        uTime: { value: 0 },
        uFade: { value: 0 },
        uSeed: { value: wisp.seed },
        uColorA: { value: new THREE.Color(wisp.a) },
        uColorB: { value: new THREE.Color(wisp.b) },
      })),
    [],
  )

  useEffect(() => {
    const starGeo = starGeoRef.current
    const starMat = starMatRef.current
    const wispGeos = [...wispGeoRefs.current]
    const wispMats = [...wispMatRefs.current]

    return () => {
      starGeo?.dispose()
      starMat?.dispose()
      wispGeos.forEach((geo) => geo?.dispose())
      wispMats.forEach((mat) => mat?.dispose())
    }
  }, [])

  useFrame((state) => {
    const time = state.clock.elapsedTime
    const pr = Math.min(state.gl.getPixelRatio(), 1.5)
    const act = usePortfolioStore.getState().act
    const jt = journeyTimelineRef.current.time

    // Cross-fade into local space at Dive end; dim smoothly to 0% during Ending A (0.70 -> 1.00) for pitch-black void
    const baseFade =
      act >= 5
        ? 1
        : THREE.MathUtils.clamp((jt - 7.6) / 1.2, 0, 1)
    const p = plungeProgressRef.current
    const endingDim =
      act >= 5 && !replayReturnActiveRef.current && p >= 0.695
        ? 1 - THREE.MathUtils.smoothstep(p, 0.695, 0.74)
        : 1
    const fade = baseFade * endingDim

    if (groupRef.current) {
      groupRef.current.visible = fade > 0.002
    }

    if (starMatRef.current) {
      starMatRef.current.uniforms.uTime.value = time
      starMatRef.current.uniforms.uPixelRatio.value = pr
      starMatRef.current.uniforms.uFade.value = fade
      starMatRef.current.uniforms.uPlungeProgress.value =
        act >= 5 && p < 0.685 && !replayReturnActiveRef.current ? p : 0
    }

    for (let i = 0; i < wispMatRefs.current.length; i++) {
      const mat = wispMatRefs.current[i]
      if (mat) {
        mat.uniforms.uTime.value = time
        mat.uniforms.uFade.value = fade
      }
    }
  })

  return (
    <group ref={groupRef} name="local-space-field" visible={false}>
      {/* Wide 3D corridor field of ~4,000 crisp pinpoint stars */}
      <points frustumCulled={false} renderOrder={1}>
        <bufferGeometry ref={starGeoRef}>
          <bufferAttribute
            attach="attributes-position"
            args={[starData.positions, 3]}
          />
          <bufferAttribute
            attach="attributes-aColor"
            args={[starData.colors, 3]}
          />
          <bufferAttribute
            attach="attributes-aSize"
            args={[starData.sizes, 1]}
          />
          <bufferAttribute
            attach="attributes-aBrightness"
            args={[starData.brightnesses, 1]}
          />
          <bufferAttribute
            attach="attributes-aPhase"
            args={[starData.phases, 1]}
          />
          <bufferAttribute
            attach="attributes-aTwinkle"
            args={[starData.twinkles, 1]}
          />
        </bufferGeometry>
        <shaderMaterial
          ref={starMatRef}
          uniforms={starUniforms}
          vertexShader={localStarVertexShader}
          fragmentShader={localStarFragmentShader}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </points>

      {/* Subtle distant violet/blue nebula wisps in the far background */}
      {NEBULA_WISPS.map((wisp, idx) => (
        <mesh
          key={wisp.seed}
          position={wisp.pos}
          rotation={wisp.rot}
          frustumCulled={false}
          renderOrder={0}
        >
          <planeGeometry
            ref={(el) => {
              wispGeoRefs.current[idx] = el
            }}
            args={[wisp.size, wisp.size]}
          />
          <shaderMaterial
            ref={(el) => {
              wispMatRefs.current[idx] = el
            }}
            uniforms={wispUniformsList[idx]}
            vertexShader={nebulaWispVertexShader}
            fragmentShader={nebulaWispFragmentShader}
            transparent
            depthWrite={false}
            blending={THREE.AdditiveBlending}
            side={THREE.DoubleSide}
            toneMapped={false}
          />
        </mesh>
      ))}
    </group>
  )
}
