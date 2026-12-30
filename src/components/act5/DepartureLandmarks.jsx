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

// Open Deep Space corridor (0.21 -> 0.31): subtle volumetric backdrop wisps
const OPEN_SPACE_WISPS = [
  { pos: [104, 24, -188], rot: [0.10, -1.16, 0.22], scale: [96, 62], seed: 2.3, tint: 0.22 },
  { pos: [126, 36, -158], rot: [-0.14, -1.28, -0.18], scale: [108, 68], seed: 6.1, tint: 0.52 },
  { pos: [148, 30, -194], rot: [0.18, -1.10, 0.30], scale: [118, 72], seed: 11.4, tint: 0.75 },
  { pos: [164, 48, -152], rot: [-0.08, -1.22, -0.26], scale: [126, 78], seed: 15.8, tint: 0.38 },
]

const sharedNoiseGLSL = /* glsl */ `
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

  float fbm2D(vec2 p) {
    float val = 0.0;
    float amp = 0.5;
    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
    for (int i = 0; i < 4; i++) {
      val += amp * noise2D(p);
      p = rot * p * 2.06 + vec2(3.1, 1.7);
      amp *= 0.5;
    }
    return val;
  }
`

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
  uniform float uSeed;
  uniform float uTintMix;

  varying vec2 vUv;

  ${sharedNoiseGLSL}

  void main() {
    if (uOpacity <= 0.003) discard;

    vec2 centered = (vUv - 0.5) * 2.0;
    float r = length(centered);
    if (r >= 0.99) discard;

    // Soft super-Gaussian radial falloff guarantees zero visible quad edges
    float edgeMask = pow(max(0.0, 1.0 - r), 2.35) * smoothstep(1.0, 0.25, r);

    vec2 p = centered * 2.15 + vec2(uSeed * 1.73, -uSeed * 0.91);
    vec2 drift = vec2(uTime * 0.008, -uTime * 0.005);

    // 2-stage domain warping for rich volumetric billowing filaments
    vec2 q = vec2(
      fbm2D(p + drift + vec2(0.0, 0.0)),
      fbm2D(p - drift * 0.7 + vec2(5.2, 1.3))
    );
    vec2 rWarp = vec2(
      fbm2D(p + 2.4 * q + vec2(1.7, 9.2)),
      fbm2D(p + 2.4 * q + vec2(8.3, 2.8))
    );
    float f = fbm2D(p + 2.2 * rWarp);

    // Noise-eroded silhouette with deeper cosmic contrast dissolving organically into #02030A
    float cloud = smoothstep(0.34, 0.88, f) * edgeMask;
    float ridge = smoothstep(0.60, 0.94, f) * edgeMask;
    float coreHot = smoothstep(0.76, 0.99, f * (1.0 - r * 0.55)) * edgeMask;

    vec3 colDeepNavy = vec3(0.032, 0.072, 0.175);   // deep #0D1B3E
    vec3 colViolet = vec3(0.145, 0.078, 0.255);     // deep #2D1B4E
    vec3 colBlueRidge = vec3(0.302, 0.651, 1.0);    // #4DA6FF
    vec3 colCoreGold = vec3(1.0, 0.702, 0.278);     // #FFB347

    vec3 baseCol = mix(colDeepNavy, colViolet, clamp(uTintMix * 0.75 + q.y * 0.35, 0.0, 1.0));
    vec3 col = mix(baseCol, colBlueRidge, ridge * (0.52 + 0.28 * (1.0 - uTintMix)));
    col = mix(col, colCoreGold, coreHot * (0.34 + 0.54 * uTintMix));

    float alpha = clamp((cloud * 0.38 + ridge * 0.28 + coreHot * 0.20) * uOpacity, 0.0, 0.62);
    if (alpha <= 0.003) discard;

    gl_FragColor = vec4(col * 1.05, alpha);
  }
`

export default function DepartureLandmarks() {
  const openSpaceGroupRef = useRef(null)
  const openWispMatRefs = useRef([])

  const openWispUniformsList = useMemo(
    () =>
      OPEN_SPACE_WISPS.map((layer) => ({
        uTime: { value: 0 },
        uOpacity: { value: 0 },
        uSeed: { value: layer.seed },
        uTintMix: { value: layer.tint },
      })),
    [],
  )

  useEffect(() => {
    const wMats = openWispMatRefs.current.slice()
    return () => {
      wMats.forEach((m) => m?.dispose())
    }
  }, [])

  useFrame((state) => {
    const act = usePortfolioStore.getState().act
    const dep = act === 5 ? departureProgressRef.current : 0
    const reduced = getPrefersReducedMotion()
    const t = state.clock.elapsedTime

    // Open Deep-Space Drift wisps (BINARY_STAR: 0.21 -> 0.31)
    const openOp =
      act === 5 && !reduced
        ? smoothstep(DEPARTURE_PHASES.BINARY_STAR[0] - 0.015, DEPARTURE_PHASES.BINARY_STAR[0] + 0.015, dep) *
          (1.0 - smoothstep(DEPARTURE_PHASES.BINARY_STAR[1] - 0.025, DEPARTURE_PHASES.BINARY_STAR[1] + 0.005, dep))
        : 0.0
    if (openSpaceGroupRef.current) {
      openSpaceGroupRef.current.visible = openOp > 0.004
    }
    if (openOp > 0.004) {
      for (let i = 0; i < OPEN_SPACE_WISPS.length; i++) {
        const mat = openWispMatRefs.current[i]
        if (mat) {
          mat.uniforms.uTime.value = t
          mat.uniforms.uOpacity.value = openOp * 0.48
        }
      }
    }
  })

  return (
    <group name="departure-landmarks">
      {/* Open Deep-Space Drift wisps (0.21 -> 0.31) */}
      <group ref={openSpaceGroupRef} name="departure-open-space" visible={false}>
        {OPEN_SPACE_WISPS.map((layer, idx) => (
          <mesh
            key={`open-wisp-${idx}`}
            position={layer.pos}
            rotation={layer.rot}
            renderOrder={0}
          >
            <planeGeometry args={[layer.scale[0], layer.scale[1]]} />
            <shaderMaterial
              ref={(el) => {
                openWispMatRefs.current[idx] = el
              }}
              vertexShader={nebulaVertexShader}
              fragmentShader={nebulaFragmentShader}
              uniforms={openWispUniformsList[idx]}
              transparent
              depthWrite={false}
              blending={THREE.AdditiveBlending}
              side={THREE.DoubleSide}
              toneMapped={false}
            />
          </mesh>
        ))}
      </group>
    </group>
  )
}
