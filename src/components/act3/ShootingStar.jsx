import { useEffect, useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import * as THREE from 'three'

const STREAK_DURATION = 0.6
const MIN_INTERVAL = 8
const MAX_INTERVAL = 12

const shootingStarVertexShader = /* glsl */ `
  varying vec2 vUv;

  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`

const shootingStarFragmentShader = /* glsl */ `
  uniform float uProgress;
  uniform float uIntensity;
  uniform vec3 uHeadColor;
  uniform vec3 uTailColor;

  varying vec2 vUv;

  void main() {
    if (uIntensity <= 0.001) discard;

    // Taper from needle-thin tail (x = 0) to bright meteor head (x = 1)
    float along = clamp(vUv.x, 0.0, 1.0);
    float halfWidth = mix(0.04, 0.48, along * along);
    float perp = abs(vUv.y - 0.5) / halfWidth;
    if (perp > 1.0) discard;

    float core = exp(-perp * perp * 6.0);
    float dHead = (along - 0.94) / 0.09;
    float headGlow = exp(-dHead * dHead);
    float tailProfile = along * along * smoothstep(1.0, 0.92, along);

    // Smoothly fade in and burn out over the 0.6s streak
    float lifeEnvelope = sin(clamp(uProgress, 0.0, 1.0) * 3.14159265);
    vec3 color = mix(uTailColor, uHeadColor, smoothstep(0.45, 0.95, along));

    float alpha = core * (tailProfile * 0.85 + headGlow * 1.15) * lifeEnvelope * uIntensity;
    gl_FragColor = vec4(color * alpha, alpha);
  }
`

export default function ShootingStar() {
  const meshRef = useRef(null)
  const geoRef = useRef(null)
  const matRef = useRef(null)

  const warmedRef = useRef(false)
  const activeRef = useRef(false)
  const waitTimerRef = useRef(0)
  const nextIntervalRef = useRef(
    MIN_INTERVAL + Math.random() * (MAX_INTERVAL - MIN_INTERVAL),
  )
  const streakElapsedRef = useRef(0)

  const startPosRef = useRef(new THREE.Vector2())
  const endPosRef = useRef(new THREE.Vector2())

  const uniforms = useMemo(
    () => ({
      uProgress: { value: 0 },
      uIntensity: { value: 0 },
      uHeadColor: { value: new THREE.Color(2.0, 2.25, 2.6) },
      uTailColor: { value: new THREE.Color('#38bdf8') },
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

  useFrame((_, delta) => {
    if (!meshRef.current || !matRef.current) return

    const dt = Math.min(delta, 0.1)

    // Pre-compile shader cleanly on first frame before hiding
    if (!warmedRef.current) {
      warmedRef.current = true
      meshRef.current.visible = true
      matRef.current.uniforms.uIntensity.value = 0
      return
    }

    if (!activeRef.current) {
      meshRef.current.visible = false
      waitTimerRef.current += dt

      if (waitTimerRef.current >= nextIntervalRef.current) {
        activeRef.current = true
        streakElapsedRef.current = 0
        waitTimerRef.current = 0

        // Random background region at z = -8 with diagonal trajectory
        const sx = (Math.random() * 2 - 1) * 8.5
        const sy = (Math.random() * 2 - 1) * 3.8 + 1.2
        const dirSign = sx > 0 ? -1 : 1
        const angle =
          dirSign > 0
            ? -(0.38 + Math.random() * 0.45)
            : -Math.PI + (0.38 + Math.random() * 0.45)
        const travel = 5.5 + Math.random() * 3.5
        const trailLength = 1.6 + Math.random() * 0.9

        startPosRef.current.set(sx, sy)
        endPosRef.current.set(
          sx + Math.cos(angle) * travel,
          sy + Math.sin(angle) * travel,
        )

        meshRef.current.rotation.set(0, 0, angle)
        meshRef.current.scale.set(trailLength, 1, 1)
        meshRef.current.position.set(sx, sy, -8)
        meshRef.current.visible = true
        matRef.current.uniforms.uIntensity.value = 1
        matRef.current.uniforms.uProgress.value = 0
      }
      return
    }

    streakElapsedRef.current += dt
    const progress = Math.min(1, streakElapsedRef.current / STREAK_DURATION)

    const x = THREE.MathUtils.lerp(
      startPosRef.current.x,
      endPosRef.current.x,
      progress,
    )
    const y = THREE.MathUtils.lerp(
      startPosRef.current.y,
      endPosRef.current.y,
      progress,
    )

    meshRef.current.position.set(x, y, -8)
    matRef.current.uniforms.uProgress.value = progress
    matRef.current.uniforms.uIntensity.value = 1

    if (progress >= 1) {
      activeRef.current = false
      meshRef.current.visible = false
      matRef.current.uniforms.uIntensity.value = 0
      nextIntervalRef.current =
        MIN_INTERVAL + Math.random() * (MAX_INTERVAL - MIN_INTERVAL)
    }
  })

  return (
    <mesh ref={meshRef} position={[0, 0, -8]} frustumCulled={false} renderOrder={3}>
      <planeGeometry ref={geoRef} args={[1, 0.055]} />
      <shaderMaterial
        ref={matRef}
        uniforms={uniforms}
        vertexShader={shootingStarVertexShader}
        fragmentShader={shootingStarFragmentShader}
        transparent
        depthWrite={false}
        blending={THREE.AdditiveBlending}
        toneMapped={false}
      />
    </mesh>
  )
}
