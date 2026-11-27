import { useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'

const IDLE_WARM_WHITE = new THREE.Color(1.0, 0.96, 0.9)
const CHARGE_WHITE = new THREE.Color(2.2, 2.2, 2.5)
const ELECTRIC_BLUE = new THREE.Color(0.6, 2.2, 4.5)
const HALO_IDLE_COLOR = new THREE.Color(1.0, 0.96, 0.9)
const HALO_BLUE_COLOR = new THREE.Color(0.22, 0.62, 1.0)

const SCRATCH_IDLE_COLOR = new THREE.Color()
const SCRATCH_CHARGE_COLOR = new THREE.Color()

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

export default function CentralStar({ holdProgressRef }) {
  const groupRef = useRef(null)
  const coreMeshRef = useRef(null)
  const coreMatRef = useRef(null)
  const haloMeshRef = useRef(null)
  const haloMatRef = useRef(null)

  const haloUniforms = useMemo(
    () => ({
      uPulse: { value: 0.72 },
      uColor: { value: HALO_IDLE_COLOR.clone() },
    }),
    [],
  )

  useFrame((state) => {
    const t = state.clock.elapsedTime
    const breath =
      0.5 + 0.38 * Math.sin(t * 0.9) + 0.12 * Math.sin(t * 1.45 + 0.8)
    const hold = holdProgressRef ? holdProgressRef.current : 0

    const idleIntensity = 1.4 + breath * 0.8
    const coreScale = 1.0 + breath * 0.12 + hold * 0.45
    const haloScale = 1.0 + breath * 0.18 + hold * 0.65

    if (groupRef.current) {
      const shakeAmp = hold * hold * 0.045
      if (shakeAmp > 0.00001) {
        const sx =
          Math.sin(t * 53.0) * 0.6 + Math.sin(t * 89.0 + 1.3) * 0.4
        const sy =
          Math.cos(t * 61.0 + 0.7) * 0.6 + Math.sin(t * 97.0 + 2.1) * 0.4
        groupRef.current.position.set(sx * shakeAmp, sy * shakeAmp, 0)
      } else {
        groupRef.current.position.set(0, 0, 0)
      }
    }

    if (coreMeshRef.current) {
      coreMeshRef.current.scale.setScalar(coreScale)
    }

    if (coreMatRef.current) {
      SCRATCH_IDLE_COLOR.copy(IDLE_WARM_WHITE).multiplyScalar(idleIntensity)
      SCRATCH_CHARGE_COLOR.copy(CHARGE_WHITE).lerp(ELECTRIC_BLUE, hold)

      const chargeBlend = Math.min(1, hold * 4.0)
      const bloomBoost = 1.0 + hold * 0.18
      coreMatRef.current.color
        .copy(SCRATCH_IDLE_COLOR)
        .lerp(SCRATCH_CHARGE_COLOR, chargeBlend)
        .multiplyScalar(bloomBoost)
    }

    if (haloMeshRef.current) {
      haloMeshRef.current.scale.setScalar(haloScale)
    }

    if (haloMatRef.current) {
      haloMatRef.current.uniforms.uPulse.value =
        0.62 + breath * 0.24 + hold * 0.5
      haloMatRef.current.uniforms.uColor.value
        .copy(HALO_IDLE_COLOR)
        .lerp(HALO_BLUE_COLOR, hold)
    }
  })

  return (
    <group ref={groupRef} position={[0, 0, 0]}>
      {/* Pure warm-white to electric-blue HDR star core */}
      <mesh ref={coreMeshRef}>
        <sphereGeometry args={[0.08, 32, 32]} />
        <meshBasicMaterial
          ref={coreMatRef}
          color={[1.8, 1.73, 1.62]}
          toneMapped={false}
        />
      </mesh>

      {/* Soft radial corona halo */}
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
