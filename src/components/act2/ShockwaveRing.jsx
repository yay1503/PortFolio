import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'
import { supernovaTimelineRef } from '../../store/usePortfolioStore'

const DETONATE_START = 0.85
const SHOCKWAVE_DURATION = 1.4

const shockwaveVertexShader = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const shockwaveFragmentShader = /* glsl */ `
  uniform float uProgress;
  uniform float uTime;

  varying vec2 vUv;

  void main() {
    if (uProgress <= 0.0 || uProgress >= 1.0) {
      discard;
    }

    vec2 centered = (vUv - 0.5) * 2.0;
    float r = max(length(centered), 0.0001);
    float angle = atan(centered.y, centered.x);

    // Fast-out shock expansion across the frame
    float eased = 1.0 - pow(1.0 - uProgress, 2.35);
    float frontRadius = mix(0.015, 1.02, eased);

    // Subtle procedural angular ripples on the plasma wake
    float ripple =
      0.012 * sin(angle * 7.0 + uTime * 9.0) +
      0.007 * cos(angle * 13.0 - uTime * 14.0);
    float distFromFront = frontRadius + ripple - r;

    // Crisp white-hot leading shock edge
    float coreBand = exp(-pow((r - (frontRadius + ripple * 0.45)) / 0.013, 2.0));

    // Electric blue (#38bdf8) mid-rim immediately behind leading edge
    float blueInner = smoothstep(0.065, 0.0, max(distFromFront, 0.0)) *
      smoothstep(-0.012, 0.005, distFromFront);

    // Hot orange (#ff5e1a) trailing plasma wake behind the blue edge
    float trailMask = smoothstep(-0.005, 0.03, distFromFront) *
      exp(-max(distFromFront, 0.0) * 11.5);

    // Soft outer boundary fade and temporal fade-out
    float edgeFade = smoothstep(1.0, 0.82, r);
    float timeFade = smoothstep(1.0, 0.58, uProgress);

    vec3 whiteHot = vec3(2.4, 2.5, 2.8);
    vec3 electricBlue = vec3(0.22, 0.74, 0.97) * 1.55;
    vec3 hotOrange = vec3(1.0, 0.369, 0.102) * 1.45;

    vec3 color =
      whiteHot * coreBand +
      electricBlue * blueInner * 0.85 +
      hotOrange * trailMask * 0.95;

    float alpha = clamp(coreBand + blueInner * 0.75 + trailMask * 0.85, 0.0, 1.5);
    float fade = edgeFade * timeFade;

    gl_FragColor = vec4(color * fade, alpha * fade);
  }
`

export default function ShockwaveRing() {
  const meshRef = useRef(null)
  const geoRef = useRef(null)
  const matRef = useRef(null)

  const uniforms = useMemo(
    () => ({
      uProgress: { value: 0 },
      uTime: { value: 0 },
    }),
    [],
  )

  useEffect(() => {
    const geo = geoRef.current
    const mat = matRef.current
    return () => {
      geo?.dispose()
      mat?.dispose()
    }
  }, [])

  useFrame((state) => {
    if (!meshRef.current || !matRef.current) return

    const elapsed = supernovaTimelineRef.current.elapsed
    if (elapsed < DETONATE_START) {
      meshRef.current.visible = false
      matRef.current.uniforms.uProgress.value = 0
      return
    }

    const progress = (elapsed - DETONATE_START) / SHOCKWAVE_DURATION
    if (progress >= 1) {
      meshRef.current.visible = false
      matRef.current.uniforms.uProgress.value = 1
      return
    }

    meshRef.current.visible = true
    matRef.current.uniforms.uProgress.value = progress
    matRef.current.uniforms.uTime.value = state.clock.elapsedTime
  })

  return (
    <mesh ref={meshRef} position={[0, 0, 0]} visible={false} renderOrder={10}>
      <planeGeometry ref={geoRef} args={[16, 16]} />
      <shaderMaterial
        ref={matRef}
        uniforms={uniforms}
        vertexShader={shockwaveVertexShader}
        fragmentShader={shockwaveFragmentShader}
        transparent
        depthWrite={false}
        blending={THREE.AdditiveBlending}
        toneMapped={false}
      />
    </mesh>
  )
}
