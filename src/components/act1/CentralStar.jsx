import { useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'

const WARM_WHITE = new THREE.Color(1.0, 0.96, 0.9)

const haloVertexShader = /* glsl */ `
  varying vec3 vNormalView;
  varying vec3 vViewPos;

  void main() {
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    vViewPos = -mvPosition.xyz;
    vNormalView = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * mvPosition;
  }
`

const haloFragmentShader = /* glsl */ `
  uniform float uPulse;
  uniform vec3 uColor;

  varying vec3 vNormalView;
  varying vec3 vViewPos;

  void main() {
    vec3 N = normalize(vNormalView);
    vec3 V = normalize(vViewPos);
    float ndotv = max(dot(N, V), 0.0);

    float innerGlow = pow(ndotv, 3.5) * 0.42;
    float outerMist = pow(ndotv, 8.0) * 0.38;
    float alpha = (innerGlow + outerMist) * uPulse;

    gl_FragColor = vec4(uColor * alpha, alpha);
  }
`

export default function CentralStar() {
  const coreMeshRef = useRef(null)
  const coreMatRef = useRef(null)
  const haloMeshRef = useRef(null)
  const haloMatRef = useRef(null)

  const haloUniforms = useMemo(
    () => ({
      uPulse: { value: 0.72 },
      uColor: { value: new THREE.Color(1.0, 0.96, 0.9) },
    }),
    [],
  )

  useFrame((state) => {
    const t = state.clock.elapsedTime
    const breath =
      0.5 + 0.38 * Math.sin(t * 0.9) + 0.12 * Math.sin(t * 1.45 + 0.8)

    const coreIntensity = 1.4 + breath * 0.8
    const coreScale = 1.0 + breath * 0.12
    const haloScale = 1.0 + breath * 0.18

    if (coreMeshRef.current) {
      coreMeshRef.current.scale.setScalar(coreScale)
    }

    if (coreMatRef.current) {
      coreMatRef.current.color.copy(WARM_WHITE).multiplyScalar(coreIntensity)
    }

    if (haloMeshRef.current) {
      haloMeshRef.current.scale.setScalar(haloScale)
    }

    if (haloMatRef.current) {
      haloMatRef.current.uniforms.uPulse.value = 0.62 + breath * 0.24
    }
  })

  return (
    <group position={[0, 0, 0]}>
      {/* Pure warm-white HDR star core (1.4 - 2.2) */}
      <mesh ref={coreMeshRef}>
        <sphereGeometry args={[0.08, 32, 32]} />
        <meshBasicMaterial
          ref={coreMatRef}
          color={[1.8, 1.73, 1.62]}
          toneMapped={false}
        />
      </mesh>

      {/* Soft radial corona halo below bloom threshold */}
      <mesh ref={haloMeshRef}>
        <sphereGeometry args={[0.45, 32, 32]} />
        <shaderMaterial
          ref={haloMatRef}
          uniforms={haloUniforms}
          vertexShader={haloVertexShader}
          fragmentShader={haloFragmentShader}
          transparent
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </mesh>
    </group>
  )
}
