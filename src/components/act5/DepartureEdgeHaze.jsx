import { useEffect, useMemo, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import * as THREE from 'three'
import {
  departureProgressRef,
  usePortfolioStore,
} from '../../store/usePortfolioStore'
import { getPrefersReducedMotion } from '../../utils/reducedMotion'
import { smoothstep } from './departurePath'

const edgeHazeVertexShader = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.9999, 1.0);
  }
`

const edgeHazeFragmentShader = /* glsl */ `
  uniform float uTime;
  uniform float uOpacity;
  uniform float uAspect;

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

  float fbm3(vec2 p) {
    float val = 0.0;
    float amp = 0.55;
    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
    for (int i = 0; i < 3; i++) {
      val += amp * noise2D(p);
      p = rot * p * 1.92 + vec2(2.7, 1.4);
      amp *= 0.52;
    }
    return val;
  }

  void main() {
    if (uOpacity <= 0.002) discard;

    vec2 p = (vUv - 0.5) * vec2(uAspect, 1.0);
    vec2 drift = vec2(uTime * 0.005, -uTime * 0.0035);

    // Soft, large-scale 2-3 octave low-frequency cosmic microwave background undulations
    float nLarge = fbm3(p * 1.18 + drift);
    float nBroad = noise2D(p * 2.05 - drift * 0.7 + vec2(nLarge * 0.45));
    float mottling = clamp(nLarge * 0.72 + nBroad * 0.28, 0.0, 1.0);

    // Strict brightness cap in linear RGB: dark void #090201 -> peak #2A0A06, brightest ~10% crests to #4A1A0C
    vec3 colDeep = vec3(0.0025, 0.0004, 0.0002);
    vec3 colPeak = vec3(0.0230, 0.0030, 0.0018);   // #2A0A06 linear equivalent
    vec3 colCrest = vec3(0.0680, 0.0103, 0.0036);  // #4A1A0C linear equivalent

    float bodyMask = smoothstep(0.24, 0.78, mottling);
    float crestMask = smoothstep(0.82, 0.96, mottling);

    vec3 col = mix(colDeep, colPeak, bodyMask);
    col = mix(col, colCrest, crestMask);

    float vignette = 1.0 - smoothstep(0.32, 1.18, length(p));
    float alpha = clamp(uOpacity * mix(0.25, 0.92, bodyMask) * mix(0.35, 1.0, vignette), 0.0, 1.0);

    gl_FragColor = vec4(col, alpha);
  }
`

export default function DepartureEdgeHaze() {
  const size = useThree((state) => state.size)
  const meshRef = useRef(null)
  const matRef = useRef(null)

  const uniforms = useMemo(
    () => ({
      uTime: { value: 0 },
      uOpacity: { value: 0 },
      uAspect: { value: size.width / Math.max(1, size.height) },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  )

  useEffect(() => {
    const mat = matRef.current
    return () => {
      mat?.dispose()
    }
  }, [])

  useFrame((state) => {
    const act = usePortfolioStore.getState().act
    const dep = act === 5 ? departureProgressRef.current : 0

    // Cross-fade gently in over 0.71 -> 0.75 while final far stars fade out, hold softly 0.75 -> 0.78, fade to #000000 by 0.80
    const swell = smoothstep(0.71, 0.75, dep)
    const fadeOut = 1.0 - smoothstep(0.775, 0.80, dep)
    const opacity =
      act === 5 && !getPrefersReducedMotion() && dep >= 0.71 && dep <= 0.80
        ? swell * fadeOut
        : 0.0

    if (meshRef.current) {
      meshRef.current.visible = opacity > 0.002
    }
    if (matRef.current && opacity > 0.002) {
      const uni = matRef.current.uniforms
      uni.uTime.value = state.clock.elapsedTime
      uni.uOpacity.value = opacity
      uni.uAspect.value = state.size.width / Math.max(1, state.size.height)
    }
  })

  return (
    <mesh
      ref={meshRef}
      name="departure-edge-haze"
      frustumCulled={false}
      renderOrder={-2}
      visible={false}
    >
      <planeGeometry args={[2, 2]} />
      <shaderMaterial
        ref={matRef}
        vertexShader={edgeHazeVertexShader}
        fragmentShader={edgeHazeFragmentShader}
        uniforms={uniforms}
        transparent
        depthWrite={false}
        depthTest={false}
        toneMapped={false}
      />
    </mesh>
  )
}
