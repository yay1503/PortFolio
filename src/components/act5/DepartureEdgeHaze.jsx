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

  float fbm4(vec2 p) {
    float val = 0.0;
    float amp = 0.5;
    mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
    for (int i = 0; i < 4; i++) {
      val += amp * noise2D(p);
      p = rot * p * 2.07 + vec2(3.1, 1.7);
      amp *= 0.5;
    }
    return val;
  }

  void main() {
    if (uOpacity <= 0.002) discard;

    vec2 p = (vUv - 0.5) * vec2(uAspect, 1.0);
    vec2 drift = vec2(uTime * 0.012, -uTime * 0.008);

    // Multi-scale mottled cosmic microwave background noise
    float nCoarse = fbm4(p * 2.8 + drift);
    float nFine = fbm4(p * 8.5 - drift * 1.4 + vec2(nCoarse * 1.2));
    float mottling = clamp(nCoarse * 0.62 + nFine * 0.38, 0.0, 1.0);
    float patches = smoothstep(0.24, 0.82, mottling);

    // Deep-red CMB palette (#1A0603 base haze with subtle warmer hotspots and cold pockets)
    vec3 colCold = vec3(0.024, 0.005, 0.003);
    vec3 colBase = vec3(0.102, 0.024, 0.012); // #1A0603
    vec3 colHot = vec3(0.185, 0.042, 0.020);

    vec3 col = mix(colCold, colBase, smoothstep(0.12, 0.65, patches));
    col = mix(col, colHot, smoothstep(0.62, 0.96, patches));

    float vignette = 1.0 - smoothstep(0.45, 1.35, length(p));
    float alpha = clamp(uOpacity * mix(0.68, 1.0, patches) * mix(0.65, 1.0, vignette), 0.0, 1.0);

    gl_FragColor = vec4(col * uOpacity, alpha);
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

    // Swell in 0.73 -> 0.765, fade completely to #000000 by 0.80
    const swell = smoothstep(0.73, 0.765, dep)
    const fadeOut = 1.0 - smoothstep(0.765, 0.80, dep)
    const opacity =
      act === 5 && !getPrefersReducedMotion() && dep >= 0.73 && dep <= 0.80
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
